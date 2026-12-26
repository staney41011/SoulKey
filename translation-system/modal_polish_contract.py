"""No-network contracts for the Modal Chinese gate and receipt."""
import math
import re
from modal_polish_resume import digest, validate_batch

MODEL = "google/gemma-4-26B-A4B-it"
REVISION = "47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301"
ENGINE = "modal-polish-production-v1"


def validate_input(data):
    if not isinstance(data, dict) or not re.fullmatch(r"P[1-9]\d{0,8}-L(?:0[1-9]|[1-9]\d{0,2})", str(data.get("task_id", ""))):
        raise ValueError("polish_task_identity_invalid")
    for field in ("source_file_id", "source_modified", "course_uid", "youtube_url"):
        if not isinstance(data.get(field), str) or not data[field]:
            raise ValueError("polish_source_identity_missing")
    if not re.fullmatch(r"[a-f0-9]{64}", str(data.get("source_audio_sha256", ""))):
        raise ValueError("polish_audio_identity_missing")
    rows = data.get("segments")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 4000:
        raise ValueError("polish_source_rows_invalid")
    if not isinstance(data.get("glossary"), list):
        raise ValueError("polish_glossary_invalid")
    previous = -1
    for i, row in enumerate(rows):
        if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] != i:
            raise ValueError("polish_source_ids_invalid")
        start, end, text = row.get("start"), row.get("end"), row.get("text")
        if (type(start) not in (float, int) or type(end) not in (float, int)
                or not math.isfinite(start) or not math.isfinite(end)
                or start < previous or not 0 <= start < end or not isinstance(text, str) or not text.strip()):
            raise ValueError("polish_source_timeline_invalid")
        previous = start
        # Text-only proofreading cannot establish the real words in these
        # physically impossible ASR boundaries. Keep the raw source and stop.
        if (data.get("mode")!="review_only" and end - start < 1.0 and sum(ch.isalnum() for ch in text) > 15):
            raise ValueError("chinese_asr_timing_suspect")


def verified_report(data, candidate):
    validate_input(data)
    if not isinstance(candidate, dict):
        raise ValueError("polish_candidate_missing")
    for key in ("task_id", "source_file_id", "source_modified", "source_audio_sha256"):
        if candidate.get(key) != data[key]:
            raise ValueError("polish_candidate_source_changed")
    if (candidate.get("model") != MODEL or candidate.get("revision") != REVISION
            or candidate.get("engine_commit") != ENGINE
            or candidate.get("status") != "candidate_pending_verification"
            or candidate.get("source_rows_sha256") != digest(data["segments"])
            or candidate.get("glossary_rows_sha256") != digest(data["glossary"])):
        raise ValueError("polish_candidate_revision_invalid")
    rows = candidate.get("segments")
    checks = candidate.get("structural_qa")
    if (not isinstance(rows, list) or len(rows) != len(data["segments"])
            or not isinstance(checks, list) or len(checks) != (len(rows)+11)//12
            or not all(x.get("ids_verified") is True for x in checks if isinstance(x, dict))
            or not all(isinstance(x, dict) for x in checks)):
        raise ValueError("polish_candidate_incomplete")
    # validate_batch validates ids, exact original text, timing and output type.
    # Re-use it on each portion, using aggregate usage only as structural proof.
    for i in range(0,len(rows),12):
        validate_batch({"segments":rows[i:i+12], "usage":candidate["usage"],
                        "structural_qa":checks[i//12]},data["segments"][i:i+12])
    changed=sum(x["text"] != x["source_text"] for x in rows)
    if candidate.get("changed_count") != changed:
        raise ValueError("polish_candidate_changed_count_invalid")
    return {"engine":"modal_gemma4","model":MODEL,"model_revision":REVISION,
            "engine_commit":ENGINE,"task_id":data["task_id"],"course_uid":data["course_uid"],
            "youtube_url":data["youtube_url"],"source":"segments.json",
            "source_file_id":data["source_file_id"],"source_modified":data["source_modified"],
            "source_sha256":candidate["source_rows_sha256"],
            "source_audio_sha256":data["source_audio_sha256"],
            "glossary_rows_sha256":candidate["glossary_rows_sha256"],
            "ai_polish_status":"completed" if data.get("mode")!="review_only" else "review_only",
            "review_status":"automatic_polished_not_human_reviewed" if data.get("mode")!="review_only" else "candidate_pending_human_review",
            "source_timing_suspects":[x["id"] for x in data["segments"] if
                 x["end"]-x["start"]<1 and sum(ch.isalnum() for ch in x["text"])>15],
            "structural_qa":checks,"changed_count":changed,
            "term_candidates":sorted({str(t) for x in rows for t in x["term_candidates"]}),
            "segments":rows}
