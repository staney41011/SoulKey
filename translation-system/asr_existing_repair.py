"""Recover a previously saved, unreviewed Taiwan-Breeze raw draft.

Only a currently authorized zh worker with exact source hash can replace the
localized defective portion. Preserve all original artifact bytes in an immutable
plan before any canonical update. JSON is the last commit marker; retries resume
only exact old/candidate hashes. No human draft, Final or QA result is replaced.
"""
import base64
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path

from asr_segment_quality import diagnose, ensure_clear, repair, sha, plan
from zh_source_quality import validate_coverage

NAMES = ("zh-TW.txt","zh-TW.srt","segments.json")
BLOCK_ZH = ("zh-TW.final.json","zh-TW.review.manifest.json",
            "zh-TW.modal-review-draft.json","polish_report.json")
BLOCK_EN = ("en.json","en.final.json","en.review.draft.json",
            "en.review.edits.json","en.translation_checkpoint.json")


def md5(data):
    return hashlib.md5(data).hexdigest()


def b64(data):
    return base64.b64encode(data).decode("ascii")


def unb64(value):
    return base64.b64decode(value,validate=True)


def candidates(raw, rows, quality, work):
    # Identical canonical TXT/SRT formatting to gemini_source_runner.save_outputs,
    # with no cloud/API imports in the validation contract.
    def srt_time(seconds):
        ms=max(0,int(round(float(seconds)*1000)))
        h,rem=divmod(ms,3600000)
        m,rem=divmod(rem,60000)
        s,milli=divmod(rem,1000)
        return f"{h:02d}:{m:02d}:{s:02d},{milli:03d}"
    new={**raw,"segments":rows,"quality":quality}
    blocks=[f"{i}\n{srt_time(r['start'])} --> {srt_time(r['end'])}\n{r['text']}" for i,r in enumerate(rows,1)]
    return {"segments.json":json.dumps(new,ensure_ascii=False,indent=2).encode("utf-8"),
            "zh-TW.txt":("\n".join(r["text"] for r in rows)+"\n").encode("utf-8"),
            "zh-TW.srt":("\n\n".join(blocks)+"\n").encode("utf-8")}


def validate_plan(record, task, original, source_hash):
    if (record.get("task")!=task or record.get("source_hash")!=source_hash or
        record.get("version")!="local-repair-plan-v1" or set(record.get("files",{}))!=set(NAMES)):
        raise RuntimeError("local_repair_plan_identity_invalid")
    old=json.loads(unb64(record["files"]["segments.json"]["before"]))
    new=json.loads(unb64(record["files"]["segments.json"]["after"]))
    if old!=original or {k:v for k,v in old.items() if k not in ("segments","quality")}!={k:v for k,v in new.items() if k not in ("segments","quality")}:
        raise RuntimeError("local_repair_plan_raw_changed")
    q=new["quality"]
    qa=q.get("local_segment_repair") or {}
    if qa.get("original_segments_sha256")!=sha(old["segments"]) or qa.get("candidate_segments_sha256")!=sha(new["segments"]):
        raise RuntimeError("local_repair_plan_receipt_invalid")
    proof=old["quality"]["vad_proof"]
    duration=proof["sample_count"]/16000
    windows=plan(old["segments"],duration,diagnose(old["segments"]))
    if qa.get("windows")!=[[a,b] for _,_,a,b in windows]:
        raise RuntimeError("local_repair_plan_windows_changed")
    outside=lambda rows:[(r["start"],r["end"],r["text"]) for r in rows
        if not any(min(float(r["end"]),b/16000)-max(float(r["start"]),a/16000)>1e-6
                   for _,_,a,b in windows)]
    if outside(old["segments"])!=outside(new["segments"]):
        raise RuntimeError("local_repair_plan_unaffected_content_changed")
    if any(q.get(k)!=old["quality"].get(k) for k in ("source_sha256","video_id","model_revision","drive_file_fingerprint","vad_proof")):
        raise RuntimeError("local_repair_plan_provenance_changed")
    ensure_clear(new["segments"])
    validate_coverage(new["segments"],duration,proof)
    for name,x in record["files"].items():
        for key in ("before","after"):
            if md5(unb64(x[key]))!=x[key+"_md5"]:
                raise RuntimeError("local_repair_plan_file_digest_invalid:"+name)
    # Verify text/subtitles really correspond to the candidate JSON.
    with tempfile.TemporaryDirectory(prefix="soulkey-repair-plan-check-") as tmp:
        expected=candidates(old,new["segments"],q,Path(tmp))
        for name in NAMES:
            if expected[name]!=unb64(record["files"][name]["after"]):
                raise RuntimeError("local_repair_plan_candidate_artifact_invalid:"+name)
    return new


def run_for_task(task_id, authorize):
    from config import SPREADSHEET_ID,TASK_SHEET_RANGE
    from google_io import build_google_services, read_values, find_file, download_drive_file, update_cells
    from lesson_paths import resolve_lesson_folders
    from drive_source_registry import resolve_registered_link, link_fingerprint, download_registered_file
    from modal_client import REV,validate_input
    from modal_source_adapter import load_cpu_asr
    from source_revision import video_id
    from gemini_source_runner import get_glossary_terms,now_text
    from authorized_audio_asr import acquire,create_once
    from googleapiclient.http import MediaFileUpload

    def context(protect=False):
        authorize()
        drive,sheets=build_google_services()
        match=[(i,r) for i,r in enumerate(read_values(sheets,SPREADSHEET_ID,TASK_SHEET_RANGE),2)
               if r and str(r[0]).strip()==task_id]
        if len(match)!=1 or len(match[0][1])<21:
            raise RuntimeError("local_repair_task_not_unique")
        i,row=match[0]
        task={"task_id":task_id,"period":int(row[1]),"lesson":str(row[2]),"youtube_url":str(row[4]),
              "course_uid":str(row[20])}
        if not task["course_uid"] or not video_id(task["youtube_url"]):
            raise RuntimeError("local_repair_task_identity_missing")
        folders=resolve_lesson_folders(drive,sheets,task["period"],task["lesson"])
        if protect:
            if str(row[7]).strip()!="\u5b8c\u6210" or str(row[8]).strip() or str(row[9]).strip():
                raise RuntimeError("local_repair_human_or_downstream_status_protected")
            for folder,names in ((folders["transcript"],BLOCK_ZH),(folders["translation"],BLOCK_EN),
                                 (folders["source"],("youtube.en.json",))):
                if any(find_file(drive,folder,name) for name in names):
                    raise RuntimeError("local_repair_existing_review_protected")
        link=resolve_registered_link(sheets,task)
        return drive,sheets,task,folders,link,i

    def read_artifact(drive, folder, name, work):
        found=find_file(drive,folder,name)
        if not found:
            raise RuntimeError("local_repair_missing_artifact:"+name)
        meta=drive.files().get(fileId=found["id"],fields="id,modifiedTime,md5Checksum,version",supportsAllDrives=True).execute(num_retries=0)
        p=work/name
        download_drive_file(drive,found["id"],p)
        data=p.read_bytes()
        if meta.get("md5Checksum")!=md5(data):
            raise RuntimeError("local_repair_artifact_digest_mismatch:"+name)
        return meta,data

    with tempfile.TemporaryDirectory(prefix="soulkey-local-asr-repair-") as tmp:
        work=Path(tmp)
        drive,sheets,task,folders,link,index=context()
        meta,raw_bytes=read_artifact(drive,folders["transcript"],"segments.json",work)
        raw=json.loads(raw_bytes)
        rows=raw.get("segments") or []
        if not diagnose(rows):
            return False
        if raw.get("transcript_source") not in ("modal_taiwan_breeze","github_cpu_taiwan_breeze"):
            raise RuntimeError("local_repair_unapproved_source_engine")
        if raw.get("task_id")!=task_id or raw.get("youtube_url")!=task["youtube_url"]:
            raise RuntimeError("local_repair_raw_identity_changed")
        oldq=raw["quality"]
        digest=oldq["source_sha256"]
        proof=oldq["vad_proof"]
        if oldq.get("model_revision")!=REV or proof.get("source_sha256")!=digest or proof.get("task_id")!=task_id:
            raise RuntimeError("local_repair_source_proof_invalid")
        if oldq.get("video_id")!=video_id(task["youtube_url"]) or (link and oldq.get("drive_file_fingerprint")!=link_fingerprint(link)) or (not link and oldq.get("drive_file_fingerprint")):
            raise RuntimeError("local_repair_source_provenance_changed")
        plan_name="asr-local-repair-"+hashlib.sha256(raw_bytes).hexdigest()[:24]+".json"

        def same():
            d,s,t,f,l,i=context(True)
            if (t,f,l,i)!=(task,folders,link,index):
                raise RuntimeError("local_repair_course_changed")
            return d,s

        drive,sheets=same()
        prior=find_file(drive,folders["log"],plan_name)
        if prior:
            _,blob=read_artifact(drive,folders["log"],plan_name,work)
            record=json.loads(blob)
        else:
            original={name:read_artifact(drive,folders["transcript"],name,work) for name in NAMES}
            if original["segments.json"]!=(meta,raw_bytes):
                raise RuntimeError("local_repair_raw_revision_changed")
            rendered=candidates(raw,rows,oldq,work/"expected")
            for name in ("zh-TW.txt","zh-TW.srt"):
                if original[name][1]!=rendered[name]:
                    raise RuntimeError("local_repair_existing_text_or_subtitle_modified")
            if link:
                media=download_registered_file(drive,link,work)
            else:
                media,_,_=acquire(drive,folders["source"],task["youtube_url"],work)
            wav=work/"source.wav"
            subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(media),
                "-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(wav)],check=True,timeout=240)
            duration,actual=validate_input(task_id,wav)
            if actual!=digest or abs(duration-proof["sample_count"]/16000)>1e-6:
                raise RuntimeError("local_repair_exact_waveform_changed")
            audio,model,prompt=load_cpu_asr(wav,get_glossary_terms(sheets))
            newrows,newq=repair(rows,duration,proof,audio,model,prompt,oldq)
            output=candidates(raw,newrows,newq,work/"candidate")
            record={"version":"local-repair-plan-v1","task":task,"source_hash":digest,
                "files":{name:{"meta":info,"before":b64(data),"before_md5":md5(data),
                               "after":b64(output[name]),"after_md5":md5(output[name])}
                         for name,(info,data) in original.items()}}
            validate_plan(record,task,raw,digest)
            drive,sheets=same()
            for name,(info,data) in original.items():
                if read_artifact(drive,folders["transcript"],name,work)!=(info,data):
                    raise RuntimeError("local_repair_raw_revision_changed_before_backup")
            saved=work/"plan.json"
            saved.write_text(json.dumps(record,ensure_ascii=False),encoding="utf-8")
            create_once(drive,folders["log"],saved,plan_name)
            _,check=read_artifact(drive,folders["log"],plan_name,work)
            if json.loads(check)!=record:
                raise RuntimeError("local_repair_backup_readback_failed")

        new=validate_plan(record,task,raw,digest)
        for name in NAMES:  # JSON last; exact prior/candidate hash or stop.
            drive,sheets=same()
            expected=record["files"][name]
            current,data=read_artifact(drive,folders["transcript"],name,work)
            if current["id"]!=expected["meta"]["id"]:
                raise RuntimeError("local_repair_artifact_identity_changed")
            if md5(data)==expected["after_md5"]:
                continue
            if current!=expected["meta"] or md5(data)!=expected["before_md5"]:
                raise RuntimeError("local_repair_concurrent_artifact_edit")
            path=work/("candidate-"+name)
            path.write_bytes(unb64(expected["after"]))
            mime="application/json" if name.endswith(".json") else "text/plain"
            drive.files().update(fileId=current["id"],media_body=MediaFileUpload(str(path),mimetype=mime,resumable=False),
                fields="id,md5Checksum",supportsAllDrives=True).execute(num_retries=0)
            actual,data=read_artifact(drive,folders["transcript"],name,work)
            if actual["id"]!=current["id"] or md5(data)!=expected["after_md5"]:
                raise RuntimeError("local_repair_commit_readback_failed")
        drive,sheets=same()
        for name in NAMES:
            _,data=read_artifact(drive,folders["transcript"],name,work)
            if md5(data)!=record["files"][name]["after_md5"]:
                raise RuntimeError("local_repair_final_readback_failed")
        update_cells(sheets,SPREADSHEET_ID,{f"任務佇列!S{index}":now_text(),
            f"任務佇列!T{index}":"ASR local segment repair verified; original backed up; Chinese polish pending"})
        print("[ASR LOCAL REPAIR COMMITTED] "+task_id+" segments="+str(len(new["segments"])),flush=True)
        return True
