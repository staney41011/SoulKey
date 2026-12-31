"""Bounded gap-only ASR recovery. No text/timestamp invention or replacement of original cues."""
import hashlib
import json
import math
from speech_coverage import measure,merge,difference,MAX_UNCOVERED_SPEECH_SECONDS
from zh_source_quality import validate_coverage

RATE=16000
MAX_WINDOWS=5
MAX_TOTAL_SECONDS=90
MAX_WINDOW_SECONDS=45
MIN_MISSING_SECONDS=1.0

def plan_windows(rows,duration,evidence,*,max_total_seconds=MAX_TOTAL_SECONDS,max_windows=MAX_WINDOWS):
    if not MAX_TOTAL_SECONDS<=max_total_seconds<=300 or not MAX_WINDOWS<=max_windows<=10:
        raise ValueError('gap_repair_budget_out_of_range')
    q=measure(rows,duration,evidence)
    if not q["failed_checks"]:
        return []
    # Select gaps between actual ASR intervals, not arbitrary speech slices.
    # Include short nearby silence inside the gap as context.
    gaps=difference([(0,duration)],merge([(float(r["start"]),float(r["end"])) for r in rows]))
    targets=q["longest_uncovered_intervals"]
    chosen=[]
    for a,b in gaps:
        relevant=[(x,y) for x,y in targets if min(b,y)>max(a,x) and y-x>=MIN_MISSING_SECONDS]
        if not relevant:continue
        start=max(a,min(x for x,y in relevant)-1.5)
        end=min(b,max(y for x,y in relevant)+1.5)
        # Integer samples round inward to avoid touching existing cues.
        w=[math.ceil(start*RATE),math.floor(end*RATE)]
        if w[1]-w[0]>MAX_WINDOW_SECONDS*RATE:
            raise RuntimeError("gap_repair_window_too_long")
        if w[1]-w[0]>=1600:chosen.append(w)
    if not chosen or len(chosen)>max_windows or sum(b-a for a,b in chosen)>min(max_total_seconds,duration*.15)*RATE:
        raise RuntimeError("gap_repair_not_bounded")
    return chosen

def merge_receipt(rows,duration,evidence,windows,receipt,task_id,digest,revision):
    if any(receipt.get(k)!=v for k,v in {"task_id":task_id,"source_sha256":digest,
            "model_revision":revision,"profile":"gap-v1","windows":windows}.items()):
        raise RuntimeError("gap_receipt_identity_mismatch")
    originals=[{"start":float(r["start"]),"end":float(r["end"]),"text":r["text"]} for r in rows]
    incoming=receipt.get("segments")
    if not isinstance(incoming,list) or not incoming or len(incoming)>150:
        raise RuntimeError("gap_repair_no_valid_segments")
    added=[]
    for r in incoming:
        if not isinstance(r,dict) or not isinstance(r.get("text"),str) or not r["text"].strip():
            raise RuntimeError("invalid_gap_segment")
        a,b=float(r["start"]),float(r["end"])
        if not math.isfinite(a) or not math.isfinite(b) or not 0<=a<b<=duration:
            raise RuntimeError("invalid_gap_segment")
        if not any(a>=x/RATE-1e-6 and b<=y/RATE+1e-6 for x,y in windows):
            raise RuntimeError("gap_segment_outside_window")
        if any(min(b,x["end"])-max(a,x["start"])>1e-6 for x in originals+added):
            raise RuntimeError("gap_segment_overlaps_existing")
        added.append({"start":a,"end":b,"text":r["text"].strip()})
    before=measure(originals,duration,evidence)
    combined=sorted(originals+added,key=lambda r:(r["start"],r["end"]))
    combined=[{"id":i,**r} for i,r in enumerate(combined)]
    quality=validate_coverage(combined,duration,evidence)
    if quality["speech_coverage_with_tolerance"]<=before["speech_coverage_with_tolerance"]:
        raise RuntimeError("gap_repair_no_measurable_improvement")
    audit={"version":"gap-v1","original_segments":len(rows),"added_segments":len(added),
           "windows_samples":windows,"window_seconds":round(sum(b-a for a,b in windows)/RATE,3),
           "before_speech_coverage":before["speech_coverage_with_tolerance"],
           "before_max_uncovered_speech_seconds":before["max_uncovered_speech_seconds"],
           "receipt_sha256":hashlib.sha256(json.dumps(receipt,sort_keys=True,ensure_ascii=False).encode()).hexdigest()}
    quality["gap_repair"]=audit
    print("[GAP REPAIR VERIFIED] "+json.dumps(audit),flush=True)
    return combined,quality

def repair(rows,duration,evidence,task_id,digest):
    from modal_client import REV,transcribe_saved_gaps
    windows=plan_windows(rows,duration,evidence)
    if not windows:raise RuntimeError("gap_repair_not_required")
    print("[GAP REPAIR] "+json.dumps({"windows":len(windows),"seconds":sum(b-a for a,b in windows)/RATE}),flush=True)
    receipt=transcribe_saved_gaps(task_id,digest,windows)
    return merge_receipt(rows,duration,evidence,windows,receipt,task_id,digest,REV)

def repair_cpu(rows,duration,evidence,task_id,digest,revision,audio,model,prompt):
    """Re-decode bounded missing windows on the existing CPU (max 300s/15%).
    At most ten 45-second windows; no GPU/API spend, no edits to accepted cues.
    """
    windows=plan_windows(rows,duration,evidence,max_total_seconds=300,max_windows=10)
    if not windows:raise RuntimeError("gap_repair_not_required")
    print("[CPU GAP REPAIR] "+json.dumps({"windows":len(windows),"seconds":sum(b-a for a,b in windows)/RATE}),flush=True)
    added=[]
    for a,b in windows:
        if not 0<=a<b<=len(audio):raise RuntimeError("gap_window_outside_waveform")
        stream,_=model.transcribe(audio[a:b],language="zh",beam_size=5,
            condition_on_previous_text=False,initial_prompt=prompt,vad_filter=False)
        for cue in stream:
            text=cue.text.strip()
            if not text:continue
            x,y=float(cue.start),float(cue.end)
            if not math.isfinite(x) or not math.isfinite(y) or x<0 or y>(b-a)/RATE+.1 or y<=x:
                raise RuntimeError("invalid_cpu_gap_timestamp")
            # Clip rounding only to the existing waveform boundary.
            start=a/RATE+x
            end=min(b/RATE,a/RATE+y)
            if end<=start:raise RuntimeError("invalid_cpu_gap_timestamp")
            added.append({"start":start,"end":end,"text":text})
    receipt={"task_id":task_id,"source_sha256":digest,"model_revision":revision,
             "profile":"gap-v1","windows":windows,"segments":added}
    return merge_receipt(rows,duration,evidence,windows,receipt,task_id,digest,revision)
