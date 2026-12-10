"""Resolve the explicitly registered CC source by stable course UID."""
from supadata_native_cc import canonical_video_id,NativeCCError
from config import SPREADSHEET_ID
from google_io import read_values
RANGE="'CC字幕來源'!A1:D1000"
HEADERS=["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"]

def resolve_cc_source(sheets,task):
    uid=str(task.get("course_uid") or "").strip()
    if not uid:
        raise NativeCCError("course_uid_missing")
    vid=canonical_video_id(task["youtube_url"])
    rows=read_values(sheets,SPREADSHEET_ID,RANGE)
    if not rows or list(rows[0][:4])!=HEADERS:
        raise NativeCCError("cc_source_registry_schema_invalid")
    matches=[list(x)+[""]*max(0,4-len(x)) for x in rows[1:] if x and str(x[0]).strip()==uid]
    if len(matches)>1:
        raise NativeCCError("duplicate_cc_source_registration")
    if not matches or not str(matches[0][3]).strip():
        return "https://youtu.be/"+vid
    row=matches[0]
    if str(row[2]).strip()!=vid:
        raise NativeCCError("cc_source_registration_playback_changed")
    return "https://youtu.be/"+canonical_video_id(row[3])
