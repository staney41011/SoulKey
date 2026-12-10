"""Temporary P265 no-AI handoff; preserve original and approved artifacts."""
import hashlib
import json
from pathlib import Path
from zh_source_quality import validate_coverage

def manual_only(task_id, stage, enabled="false"):
    return stage=="zh" and task_id in {"P265-L01","P265-L02","P265-L03","P265-L04"} and str(enabled).lower()!="true"

def source_fingerprint(rows):
    canonical=[{"id":int(x["id"]),"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]} for x in rows]
    return hashlib.sha256(json.dumps(canonical,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode("utf8")).hexdigest()

def build_manual_draft(payload,task_id):
    if payload.get("task_id")!=task_id or payload.get("transcript_source")!="modal_taiwan_breeze":
        raise RuntimeError("manual_handoff_requires_verified_modal_source")
    quality=payload.get("quality") or {}
    if not quality.get("source_sha256") or not quality.get("video_id") or not quality.get("model_revision"):
        raise RuntimeError("manual_handoff_source_provenance_missing")
    rows=payload.get("segments")
    if not isinstance(rows,list) or not rows:
        raise RuntimeError("manual_handoff_source_missing")
    for i,row in enumerate(rows):
        if (not isinstance(row,dict) or type(row.get("id")) is not int or row["id"]!=i
                or not isinstance(row.get("text"),str) or not row["text"].strip()):
            raise RuntimeError("manual_handoff_invalid_source_id_or_text")
        if i and float(row["start"])<float(rows[i-1]["start"]):
            raise RuntimeError("manual_handoff_nonmonotonic_source")
    validate_coverage(rows,quality.get("duration_seconds",0))
    draft=[{"id":x["id"],"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]} for x in rows]
    return {"engine":"none","model":None,"ai_polish_status":"skipped",
            "review_status":"pending_human_review","source":"segments.json",
            "source_sha256":source_fingerprint(draft),"changed_count":0,
            "term_candidates":[],"segments":draft}

def prepare_manual_review(drive,folder,task_id,work,authorize):
    from source_revision import _read_json
    from google_io import find_file
    from authorized_audio_asr import create_once
    if find_file(drive,folder,"zh-TW.final.json"):
        raise RuntimeError("existing_human_final_protected")
    raw=_read_json(drive,folder,"segments.json",work)
    if not isinstance(raw,dict):
        raise RuntimeError("manual_handoff_source_missing")
    draft=build_manual_draft(raw,task_id)
    existing=_read_json(drive,folder,"polish_report.json",work)
    if existing is not None:
        if not isinstance(existing,dict) or existing.get("source_sha256")!=draft["source_sha256"]:
            raise RuntimeError("existing_review_draft_source_mismatch_protected")
        rows=existing.get("segments")
        if not isinstance(rows,list) or len(rows)!=len(draft["segments"]):
            raise RuntimeError("existing_review_draft_incomplete_protected")
        for before,after in zip(draft["segments"],rows):
            if (after.get("id")!=before["id"] or float(after["start"])!=before["start"]
                    or float(after["end"])!=before["end"] or not str(after.get("text") or "").strip()):
                raise RuntimeError("existing_review_draft_invalid_protected")
        return existing,False
    authorize()
    if find_file(drive,folder,"zh-TW.final.json") or find_file(drive,folder,"zh-TW.review.manifest.json"):
        raise RuntimeError("existing_human_review_protected")
    path=Path(work)/"manual-review-handoff.json"
    path.write_text(json.dumps(draft,ensure_ascii=False,indent=2),encoding="utf8")
    # The deployed Bridge expects this filename. The content explicitly
    # identifies an unpolished draft, not an AI result.
    create_once(drive,folder,path,"polish_report.json")
    verified=_read_json(drive,folder,"polish_report.json",work)
    if verified!=draft:
        raise RuntimeError("manual_review_readback_failed")
    return verified,True
