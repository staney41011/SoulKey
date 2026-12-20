"""Policy-controlled no-AI handoff; preserve original and approved artifacts."""
import hashlib
import json
from pathlib import Path
from zh_source_quality import validate_coverage
from modal_client import valid_task_id

def manual_only(task_id, stage, enabled="false"):
    return stage=="zh" and valid_task_id(task_id) and str(enabled).strip().lower()!="true"

def source_fingerprint(rows):
    canonical=[{"id":int(x["id"]),"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]} for x in rows]
    return hashlib.sha256(json.dumps(canonical,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode("utf8")).hexdigest()

def build_manual_draft(payload,task_id,speech_evidence=None):
    if payload.get("task_id")!=task_id or payload.get("transcript_source") not in ("modal_taiwan_breeze","github_cpu_taiwan_breeze"):
        raise RuntimeError("manual_handoff_requires_verified_modal_source")
    quality=payload.get("quality") or {}
    if not quality.get("source_sha256") or not quality.get("video_id") or not quality.get("model_revision"):
        raise RuntimeError("manual_handoff_source_provenance_missing")
    if payload.get("transcript_source")=="github_cpu_taiwan_breeze":
        if not speech_evidence or not quality.get("vad_evidence_sha256"):
            raise RuntimeError("cpu_vad_evidence_required")
    if speech_evidence and quality.get("vad_evidence_sha256"):
        digest=hashlib.sha256(json.dumps(speech_evidence,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        if digest!=quality["vad_evidence_sha256"]:raise RuntimeError("manual_handoff_vad_digest_mismatch")
    rows=payload.get("segments")
    if not isinstance(rows,list) or not rows:
        raise RuntimeError("manual_handoff_source_missing")
    for i,row in enumerate(rows):
        if (not isinstance(row,dict) or type(row.get("id")) is not int or row["id"]!=i
                or not isinstance(row.get("text"),str) or not row["text"].strip()):
            raise RuntimeError("manual_handoff_invalid_source_id_or_text")
        if i and float(row["start"])<float(rows[i-1]["start"]):
            raise RuntimeError("manual_handoff_nonmonotonic_source")
    if speech_evidence is not None:
        if (speech_evidence.get("task_id")!=task_id or
                speech_evidence.get("source_sha256")!=quality["source_sha256"]):
            raise RuntimeError("manual_handoff_vad_source_mismatch")
    if quality.get("vad_method") and speech_evidence is None:
        raise RuntimeError("manual_handoff_vad_evidence_required")
    validate_coverage(rows,quality.get("duration_seconds",0),speech_evidence)
    draft=[{"id":x["id"],"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]} for x in rows]
    return {"engine":"none","model":None,"ai_polish_status":"skipped",
            "review_status":"pending_human_review","source":"segments.json",
            "source_sha256":source_fingerprint(draft),"changed_count":0,
            "term_candidates":[],"segments":draft}

def prepare_manual_review(drive,folder,task_id,work,authorize,vad_provider=None):
    from source_revision import _read_json
    from google_io import find_file
    from authorized_audio_asr import create_once
    if find_file(drive,folder,"zh-TW.final.json"):
        raise RuntimeError("existing_human_final_protected")
    raw=_read_json(drive,folder,"segments.json",work)
    if not isinstance(raw,dict):
        raise RuntimeError("manual_handoff_source_missing")
    speech_evidence=vad_provider(raw,task_id) if vad_provider else None
    try:
        draft=build_manual_draft(raw,task_id,speech_evidence)
    except RuntimeError as exc:
        if raw.get("transcript_source")=="github_cpu_taiwan_breeze" or str(exc)!="transcript_coverage_or_repetition_failed" or speech_evidence is None:
            raise
        from gap_repair import repair
        from transcript_qa import prepare_asr_segments
        from google_io import upload_or_replace_file,download_drive_file
        from copy import deepcopy
        # Do not repair any manuscript already opened for human review.
        def protect():
            authorize()
            for name in ("zh-TW.final.json","zh-TW.review.manifest.json","polish_report.json"):
                if find_file(drive,folder,name):raise RuntimeError("existing_human_review_protected")
            if _read_json(drive,folder,"segments.json",work)!=raw:
                raise RuntimeError("gap_repair_original_changed")
        protect()
        q=raw["quality"]
        # Existing persisted rows were structurally verified before publication.
        rows,quality=repair(raw["segments"],float(q["duration_seconds"]),speech_evidence,task_id,q["source_sha256"])
        candidate=deepcopy(raw)
        candidate["segments"]=rows
        candidate["quality"]={**q,**quality,"asr_profile":"gap-v1",
                             "qa":{"version":"asr-gap-v1","approval":"structural_and_vad_checks_only",
                                   "speech_coverage":quality["speech_coverage"],
                                   "speech_coverage_with_tolerance":quality["speech_coverage_with_tolerance"]}}
        draft=build_manual_draft(candidate,task_id,speech_evidence)
        protect()
        # Archive exact bytes of all three existing source artifacts before mutation.
        # Deterministic archive names make an interrupted repair resumable.
        backup_key=source_fingerprint(raw["segments"])[:20]
        paths={}
        for name in ("segments.json","zh-TW.txt","zh-TW.srt"):
            item=find_file(drive,folder,name)
            if not item:raise RuntimeError("gap_repair_original_artifact_missing")
            local=Path(work)/("original-"+name)
            download_drive_file(drive,item["id"],local)
            if name=="segments.json" and json.loads(local.read_text(encoding="utf8"))!=raw:
                raise RuntimeError("gap_repair_original_changed")
            backup="asr-before-gap-"+backup_key+"-"+name
            old=find_file(drive,folder,backup)
            if old:
                saved=Path(work)/("backup-"+name)
                download_drive_file(drive,old["id"],saved)
                # On retry sidecars may already contain repaired content.
                if name=="segments.json" and saved.read_bytes()!=local.read_bytes():
                    raise RuntimeError("gap_repair_backup_mismatch")
            else:create_once(drive,folder,local,backup)
            paths[name]=item
        from gemini_source_runner import save_outputs
        outputs=save_outputs(Path(work)/"repaired",task_id,raw["youtube_url"],rows,
                             model=raw.get("model"),source=raw["transcript_source"],quality=candidate["quality"])
        # Canonical JSON commits last; the old raw is preserved even on interrupted sidecar writes.
        for key,name in (("txt","zh-TW.txt"),("srt","zh-TW.srt"),("json","segments.json")):
            protect()
            upload_or_replace_file(drive,folder,outputs[key],name,display_name=paths[name]["name"])
        verified=_read_json(drive,folder,"segments.json",work)
        if not isinstance(verified,dict) or verified.get("segments")!=rows or verified.get("quality")!=candidate["quality"]:
            raise RuntimeError("gap_repair_readback_failed")
        raw=verified
        draft=build_manual_draft(raw,task_id,speech_evidence)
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
