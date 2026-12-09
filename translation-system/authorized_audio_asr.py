"""CPU ASR recovery from owner-supplied Drive audio or ordinary authorized YouTube access.

No public sharing changes, no new cloud account, no workaround for denied source
access, no draft writes when central auth is unavailable. Never overwrites an
existing manuscript. The parent verifies the stored source before polishing.
"""
import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

from config import SPREADSHEET_ID, TASK_SHEET_RANGE
from google_io import (build_google_services, read_values, find_file,
                       download_drive_file, update_cells)
from gemini_source_runner import get_glossary_terms, now_text
from lesson_paths import resolve_lesson_folders
from source_revision import video_id
from web_job_worker import fetch_runtime

def fresh(task_id):
    # Only the existing nonce-bound worker is authorized. No new token issuance.
    value=fetch_runtime(os.environ["SOULKEY_BRIDGE_URL"],os.environ["SOULKEY_RUNTIME_NONCE"])
    if value.get("task_id")!=task_id or value.get("stage")!="zh" or not value.get("google_access_token"):
        raise RuntimeError("central_authorization_mismatch")
    os.environ["GOOGLE_ACCESS_TOKEN"]=value["google_access_token"]
    drive,sheets=build_google_services()
    rows=[(i,r) for i,r in enumerate(read_values(sheets,SPREADSHEET_ID,TASK_SHEET_RANGE),2)
          if r and str(r[0]).strip()==task_id]
    if len(rows)!=1:
        raise RuntimeError("central_task_missing_or_duplicate")
    i,row=rows[0]
    row=list(row)+[""]*max(0,20-len(row))
    if str(row[8] or "").strip() or str(row[9] or "").strip() or str(row[7] or "").strip()=="完成":
        raise RuntimeError("existing_human_or_completed_manuscript_protected")
    url=str(row[4] or "").strip()
    if not video_id(url):
        raise RuntimeError("invalid_source_url")
    folders=resolve_lesson_folders(drive,sheets,int(row[1]),str(row[2]))
    for name in ("segments.json","zh-TW.final.json","polish_report.json"):
        if find_file(drive,folders["transcript"],name):
            raise RuntimeError("existing_manuscript_protected")
    return drive,sheets,i,url,folders

def same(task_id,url,folders):
    result=fresh(task_id)
    if result[3]!=url or result[4]["transcript"]!=folders["transcript"] or result[4]["source"]!=folders["source"]:
        raise RuntimeError("central_source_changed")
    return result

def acquire(drive,folder,url,work):
    # The existing, owner-supplied canonical source file is an independent
    # input. Don't modify its sharing permissions or replace it.
    for ext in ("m4a","mp3","wav","webm","mp4"):
        name="source_audio."+ext
        item=find_file(drive,folder,name)
        if item:
            path=work/name
            download_drive_file(drive,item["id"],path)
            print("[SOURCE] owner-supplied Drive audio",flush=True)
            return path,"drive_owner_audio",False
    from yt_dlp import YoutubeDL
    from youtube_io import _cookie_file
    # Use the preconfigured authorized session if present. One normal
    # download attempt; permission restrictions are respected, not bypassed.
    cookie=_cookie_file(work)
    options={"format":"bestaudio/best","outtmpl":str(work/"original.%(ext)s"),
             "quiet":True,"no_warnings":True,"noplaylist":True,"socket_timeout":25,
             "retries":0,"fragment_retries":0,"extractor_retries":0}
    if cookie: options["cookiefile"]=cookie
    node=shutil.which("node")
    if node: options["js_runtimes"]={"node":{"path":node}}
    try:
        with YoutubeDL(options) as ydl:
            info=ydl.extract_info(url,download=True)
        if info.get("id")!=video_id(url):
            raise RuntimeError("source_video_id_mismatch")
        if info.get("is_live") or info.get("live_status") in ("is_live","is_upcoming"):
            raise RuntimeError("source_not_finalized")
    except Exception as exc:
        raise RuntimeError("source_audio_required: authorized YouTube retrieval unavailable; provide original audio in Drive") from None
    finally:
        if cookie: Path(cookie).unlink(missing_ok=True)
    paths=[p for p in work.glob("original.*") if p.is_file() and p.suffix not in (".part",".ytdl")]
    if len(paths)!=1: raise RuntimeError("source_audio_required: no complete source file")
    return paths[0],"authorized_youtube_audio",True

def create_once(drive,folder,path,name):
    # Never retry a failed cloud mutation, and never overwrite an existing file.
    from googleapiclient.http import MediaFileUpload
    from google_io import canonical_marker
    import mimetypes
    if find_file(drive,folder,name):
        raise RuntimeError("existing_artifact_protected:"+name)
    result=drive.files().create(
        body={"name":name,"parents":[folder],"description":canonical_marker(name)},
        media_body=MediaFileUpload(str(path),mimetype=mimetypes.guess_type(name)[0] or "application/octet-stream",resumable=False),
        fields="id,size,md5Checksum",supportsAllDrives=True).execute(num_retries=0)
    actual=drive.files().get(fileId=result["id"],fields="id,size,md5Checksum",supportsAllDrives=True).execute(num_retries=0)
    md5=hashlib.md5(path.read_bytes()).hexdigest()
    if actual.get("md5Checksum")!=md5 or int(actual.get("size",0))!=path.stat().st_size:
        raise RuntimeError("central_file_verification_failed:"+name)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--task-id",required=True)
    task_id=parser.parse_args().task_id
    drive,sheets,row,url,folders=fresh(task_id)
    with tempfile.TemporaryDirectory(prefix="soulkey-authorized-audio-") as temp:
        work=Path(temp)
        original,kind,cache=acquire(drive,folders["source"],url,work)
        wav=work/"audio_16k_mono.wav"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(original),
                        "-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(wav)],check=True,timeout=240)
        with wave.open(str(wav),"rb") as f: duration=f.getnframes()/f.getframerate()
        if duration<60: raise RuntimeError("source_audio_too_short")
        print("[SOURCE] verified readable audio, duration_seconds="+str(round(duration,1)),flush=True)
        # Install ASR dependencies only after the source has really been obtained.
        subprocess.run([sys.executable,"-m","pip","install","--disable-pip-version-check","-q",
                        "faster-whisper","av>=11,<19","numpy>=1.26","scipy>=1.13"],check=True,timeout=600)
        os.environ["SOULKEY_REQUIRE_GPU"]="0"
        os.environ["SOULKEY_ASR_LOG_TEXT"]="0"
        os.environ["SOULKEY_ASR_CACHE"]=str(work/"model-cache")
        from asr import transcribe_audio
        from source_revision import audio_signature
        model=os.getenv("SOULKEY_CPU_ASR_MODEL","medium")
        drive,sheets,row,_,_=same(task_id,url,folders)
        result=transcribe_audio(str(wav),work/"asr",model,get_glossary_terms(sheets))
        data=json.loads(result["json"].read_text(encoding="utf-8"))
        segments=data.get("segments") or []
        if not segments or not all(str(x.get("text") or "").strip() and
            math.isfinite(float(x["start"])) and math.isfinite(float(x["end"])) and
            0<=float(x["start"])<float(x["end"])<=duration+1 for x in segments):
            raise RuntimeError("invalid_or_empty_cpu_asr")
        if float(segments[-1]["end"])<duration*0.80:
            raise RuntimeError("cpu_asr_incomplete_coverage")
        for i,x in enumerate(segments): x["id"]=i
        data.update(task_id=task_id,youtube_url=url,transcript_source="authorized_audio_cpu",model=model)
        result["json"].write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding="utf-8")
        sig=audio_signature(wav)
        manifest=work/"source_info.json"
        manifest.write_text(json.dumps({"task_id":task_id,"youtube_url":url,"id":video_id(url),
              "source_type":kind,"duration":duration,"audio_signature":sig},ensure_ascii=False),encoding="utf-8")
        drive,sheets,row,_,_=same(task_id,url,folders)
        if cache:
            # Keep one reusable private source copy in the existing lesson folder.
            audio=work/"source_audio.mp3"
            subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(wav),"-b:a","64k",str(audio)],check=True,timeout=180)
            create_once(drive,folders["source"],audio,audio.name)
        drive,sheets,row,_,_=same(task_id,url,folders)
        create_once(drive,folders["source"],manifest,manifest.name)
        for name,key in (("zh-TW.txt","txt"),("zh-TW.transcript.txt","transcript"),("zh-TW.srt","srt"),("segments.json","json")):
            drive,sheets,row,_,_=same(task_id,url,folders)
            create_once(drive,folders["transcript"],Path(result[key]),name)
        # Source and file verification precede the completion flag. Re-read
        # authorization and exact sheet identity (the manuscript now exists).
        value=fetch_runtime(os.environ["SOULKEY_BRIDGE_URL"],os.environ["SOULKEY_RUNTIME_NONCE"])
        if value.get("task_id")!=task_id or value.get("stage")!="zh":
            raise RuntimeError("central_authorization_mismatch_after_publish")
        latest=read_values(sheets,SPREADSHEET_ID,TASK_SHEET_RANGE)
        match=[(i,r) for i,r in enumerate(latest,2) if r and str(r[0]).strip()==task_id]
        if len(match)!=1 or match[0][0]!=row or str(match[0][1][4]).strip()!=url:
            raise RuntimeError("central_source_changed_after_publish")
        # Exactly one Sheets mutation, no automatic resubmit.
        updates={f"任務佇列!H{row}":"完成",f"任務佇列!S{row}":now_text(),
                 f"任務佇列!T{row}":f"CPU Whisper 音訊辨識完成；{len(segments)}段；待中文校稿"}
        sheets.spreadsheets().values().batchUpdate(spreadsheetId=SPREADSHEET_ID,
              body={"valueInputOption":"USER_ENTERED","data":[{"range":k,"values":[[v]]} for k,v in updates.items()]}).execute(num_retries=0)
        print("[ASR] CPU source audio manuscript published and verified; segments="+str(len(segments)),flush=True)

if __name__=="__main__":
    main()
