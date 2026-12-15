"""Conservative, auditable ASR transport QA. Never invent transcript words."""
import hashlib
import json
import math
from zh_source_quality import validate_coverage

QA_VERSION = "asr-qa-v1"
MAX_NEIGHBOR_GAP = 1.5

def prepare_asr_segments(raw_rows, duration, speech_evidence=None, *, diagnostic_only=False):
    """Preserve text order and use only existing timestamp anchors.

    Zero-length/inverted tiny fragments may join a neighboring cue. Empty
    fragments contribute no speech; larger defects require investigation.
    Existing audio-duration/coverage/repetition thresholds remain unchanged.
    """
    duration=float(duration)
    if not math.isfinite(duration) or duration<60 or not raw_rows:
        raise RuntimeError("missing_verified_video_duration_or_transcript")
    raw_digest=hashlib.sha256(json.dumps(raw_rows,ensure_ascii=False,sort_keys=True,
                                        separators=(",",":")).encode("utf8")).hexdigest()
    rows=[]
    repairs=[]
    input_text=[]
    max_repairs=max(1,min(8,math.ceil(len(raw_rows)*.02)))
    previous_start=-1.0
    for index, raw in enumerate(raw_rows):
        if not isinstance(raw,dict) or not isinstance(raw.get("text"),str):
            raise RuntimeError("invalid_transcript_row_shape")
        text=raw["text"].strip()
        input_text.append(text)
        try:
            start,end=float(raw["start"]),float(raw["end"])
        except (KeyError,TypeError,ValueError):
            raise RuntimeError("invalid_transcript_timestamp_or_text") from None
        if not math.isfinite(start) or not math.isfinite(end):
            raise RuntimeError("invalid_transcript_timestamp_or_text")
        if start<-.1 or end>duration+.1 or start>duration or end<-.1:
            raise RuntimeError("timestamp_out_of_safe_repair_range")
        if start<previous_start:
            raise RuntimeError("nonmonotonic_transcript_timestamp")
        previous_start=start
        before=[start,end]
        start=max(0.0,start)
        end=min(duration,max(0.0,end))
        if [start,end]!=before:
            repairs.append({"index":index,"action":"clip_audio_boundary","before":before,"after":[start,end]})
        if not text:
            repairs.append({"index":index,"action":"remove_empty_fragment","before":before})
            continue
        if end<start-.10:
            raise RuntimeError("timestamp_inversion_requires_review")
        rows.append({"start":start,"end":end,"text":text,"raw_indices":[index]})
    i=0
    while i<len(rows):
        row=rows[i]
        if row["end"]>row["start"]:
            i+=1
            continue
        anchor=row["start"]
        prev=rows[i-1] if i else None
        nxt=rows[i+1] if i+1<len(rows) else None
        before=[row["start"],row["end"]]
        # Use an existing timestamp anchor, not a fabricated duration.
        if (prev and prev["end"]>prev["start"] and prev["start"]<=anchor
                and anchor-prev["end"]<=MAX_NEIGHBOR_GAP
                and (not nxt or anchor<=nxt["start"])):
            prev["end"]=max(prev["end"],anchor)
            prev["text"]+=row["text"]
            prev["raw_indices"].extend(row["raw_indices"])
            repairs.append({"index":row["raw_indices"][0],"action":"merge_zero_duration_previous",
                            "before":before,"after":[prev["start"],prev["end"]]})
            rows.pop(i)
        elif (nxt and nxt["end"]>nxt["start"] and 0<=nxt["start"]-anchor<=MAX_NEIGHBOR_GAP):
            nxt["start"]=anchor
            nxt["text"]=row["text"]+nxt["text"]
            nxt["raw_indices"]=row["raw_indices"]+nxt["raw_indices"]
            repairs.append({"index":row["raw_indices"][0],"action":"merge_zero_duration_next",
                            "before":before,"after":[nxt["start"],nxt["end"]]})
            rows.pop(i)
        else:
            raise RuntimeError("zero_duration_fragment_requires_review")
    if len(repairs)>max_repairs:
        raise RuntimeError("too_many_transcript_repairs")
    if "".join(input_text)!="".join(x["text"] for x in rows):
        raise RuntimeError("repair_text_preservation_failed")
    if any(rows[i]["start"]<rows[i-1]["start"] for i in range(1,len(rows))):
        raise RuntimeError("nonmonotonic_transcript_timestamp")
    if diagnostic_only:
        # Not publishable; only for bounded repair planning, after all structural checks.
        if speech_evidence is None:raise RuntimeError("diagnostic_requires_vad")
        from speech_coverage import measure
        quality=measure(rows,duration,speech_evidence)
        quality["covered_seconds"]=sum(b-a for a,b in __import__("speech_coverage").merge([(x["start"],x["end"]) for x in rows]))
    else:
        quality=validate_coverage(rows,duration,speech_evidence)
    quality["qa"]={
        "version":QA_VERSION,"raw_segments":len(raw_rows),"accepted_segments":len(rows),
        "raw_segments_sha256":raw_digest,"repairs":repairs,"text_preserved":True,
        "audio_timeline_coverage":round(quality["covered_seconds"]/duration,6),
        "speech_coverage":quality.get("speech_coverage"),
        "speech_coverage_with_tolerance":quality.get("speech_coverage_with_tolerance"),
        "speech_coverage_status":"measured_vad" if speech_evidence is not None else "not_measured_no_vad_evidence",
        "approval":"structural_and_vad_checks_only" if speech_evidence is not None else "structural_and_audio_timeline_checks_only"
    }
    result=[{"id":i,"start":x["start"],"end":x["end"],"text":x["text"]} for i,x in enumerate(rows)]
    return result,quality
