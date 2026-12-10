"""Owner-maintained source registry. No public sharing or arbitrary URL downloads."""
import hashlib
import re
from urllib.parse import urlparse, parse_qs
from google_io import read_values
from config import SPREADSHEET_ID
from source_revision import video_id

RANGE = "'原始影片來源'!A2:D500"

def parse_drive_file_link(value):
    u=urlparse(str(value or "").strip())
    if u.scheme!="https" or u.netloc!="drive.google.com":
        raise ValueError("invalid_google_drive_file_link")
    q=parse_qs(u.query)
    m=re.fullmatch(r"/file/d/([A-Za-z0-9_-]+)(?:/view|/preview)?/?",u.path)
    ident=m.group(1) if m else (q.get("id",[""])[0] if u.path in ("/open","/uc") else "")
    key=q.get("resourcekey",[""])[0]
    if not re.fullmatch(r"[A-Za-z0-9_-]{10,200}",ident):
        raise ValueError("invalid_google_drive_file_id")
    if key and not re.fullmatch(r"[A-Za-z0-9_-]{1,200}",key):
        raise ValueError("invalid_google_drive_resource_key")
    return ident,key

def link_fingerprint(link):
    return hashlib.sha256(parse_drive_file_link(link)[0].encode()).hexdigest()

def resolve_registered_link(sheets,task):
    uid=str(task.get("course_uid") or "").strip()
    if not uid:
        return ""
    rows=read_values(sheets,SPREADSHEET_ID,RANGE)
    matches=[list(r)+[""]*max(0,4-len(r)) for r in rows if r and str(r[0]).strip()==uid]
    if len(matches)>1:
        raise RuntimeError("duplicate_drive_source_registration")
    if not matches:
        return ""
    row=matches[0]
    link=str(row[3] or "").strip()
    if not link:
        return ""
    if str(row[2] or "").strip()!=video_id(task["youtube_url"]):
        raise RuntimeError("drive_source_registration_youtube_changed")
    parse_drive_file_link(link)
    return link

def download_registered_file(drive,link,work):
    from googleapiclient.http import MediaIoBaseDownload
    ident,key=parse_drive_file_link(link)
    request=drive.files().get(fileId=ident,fields="id,mimeType,size,md5Checksum,trashed,capabilities(canDownload)",supportsAllDrives=True)
    if key:
        request.headers["X-Goog-Drive-Resource-Keys"]=ident+"/"+key
    meta=request.execute(num_retries=0)
    mime=str(meta.get("mimeType") or "")
    size=int(meta.get("size") or 0)
    if meta.get("id")!=ident or meta.get("trashed") or not meta.get("capabilities",{}).get("canDownload") or not mime.startswith(("video/","audio/")) or not 0<size<=3*1024**3:
        raise RuntimeError("registered_drive_source_not_downloadable_audio_or_video")
    media=drive.files().get_media(fileId=ident,supportsAllDrives=True)
    if key:
        media.headers["X-Goog-Drive-Resource-Keys"]=ident+"/"+key
    path=work/"registered_source.media"
    with path.open("wb") as f:
        downloader=MediaIoBaseDownload(f,media,chunksize=16*1024*1024)
        done=False
        while not done:
            _,done=downloader.next_chunk(num_retries=0)
    if path.stat().st_size!=size:
        raise RuntimeError("registered_drive_source_size_mismatch")
    md5=meta.get("md5Checksum")
    if md5:
        h=hashlib.md5()
        with path.open("rb") as f:
            for chunk in iter(lambda:f.read(1024*1024),b""):
                h.update(chunk)
        if h.hexdigest()!=md5:
            raise RuntimeError("registered_drive_source_checksum_mismatch")
    return path
