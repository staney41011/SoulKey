"""Segment-quality diagnosis and bounded waveform-only local repair.

Never delete suspected repeats by text matching; re-decode exact source audio
and fail closed if the resulting transcript is still suspicious.
"""
import difflib
import hashlib
import json
import math

RATE = 16000
MAX_WINDOWS = 5
MAX_WINDOW_SECONDS = 90
MAX_TOTAL_SECONDS = 150
CPU_RECOVERY_MAX_WINDOWS = 8
CPU_RECOVERY_MAX_TOTAL_SECONDS = 240
MAX_FRACTION = .15
VERSION = "local-segment-v1"


def norm(text):
    return "".join(c.casefold() for c in str(text) if c.isalnum())


def sha(rows):
    return hashlib.sha256(json.dumps(rows, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode("utf-8")).hexdigest()


def diagnose(rows):
    """Return numerical evidence only; do not log transcript content."""
    issues = []
    texts = [norm(r["text"]) for r in rows]
    for i, (r, t) in enumerate(zip(rows, texts)):
        seconds = float(r["end"]) - float(r["start"])
        if (seconds < 1 and len(t) > 15) or (len(t) >= 30 and len(t)/max(seconds, .01) > 18):
            issues.append({"kind": "implausible_density", "indices": [i],
                           "start": r["start"], "end": r["end"], "chars": len(t)})
    bad = {x["indices"][0] for x in issues}
    for i in range(len(rows)-1):
        a, b = texts[i:i+2]
        if min(len(a), len(b)) < 40 or float(rows[i+1]["start"])-float(rows[i]["end"]) > 2:
            continue
        count = difflib.SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0,len(a),0,len(b)).size
        if count >= 40 and (count/min(len(a),len(b)) >= .60 or i in bad or i+1 in bad):
            issues.append({"kind":"adjacent_long_repeat","indices":[i,i+1],
                           "start":rows[i]["start"],"end":rows[i+1]["end"],"matched_chars":count})
    return issues


def _plan(rows, duration, issues, compact=False, *, max_windows=MAX_WINDOWS, max_total_seconds=MAX_TOTAL_SECONDS):
    if not issues:
        return []
    groups = []
    for issue in issues:
        left, right = min(issue["indices"]), max(issue["indices"])
        # A short misaligned cue may actually describe either adjacent
        # interval. Include full neighboring cues, not fabricated boundaries.
        if issue["kind"] == "implausible_density":
            neighbors = []
            if left and float(rows[left]["start"])-float(rows[left-1]["end"]) <= 2:
                neighbors.append((left-1,right))
            if right+1<len(rows) and float(rows[right+1]["start"])-float(rows[right]["end"]) <= 2:
                neighbors.append((left,right+1))
            if compact:
                # A density defect needs context. Prefer a neighbor already
                # implicated by a repeat, otherwise the shortest real cue.
                implicated = {i for x in issues for i in x["indices"]}
                feasible = [w for w in neighbors if
                    float(rows[w[1]]["end"])-float(rows[w[0]]["start"]) <= MAX_WINDOW_SECONDS]
                if feasible:
                    left,right = min(feasible, key=lambda w: (
                        sum(i not in implicated for i in range(w[0],w[1]+1)),
                        float(rows[w[1]]["end"])-float(rows[w[0]]["start"])))
                elif neighbors:
                    raise RuntimeError("local_repair_window_not_bounded")
            elif neighbors:
                left=min(w[0] for w in neighbors)
                right=max(w[1] for w in neighbors)
        groups.append((left,right))
    merged=[]
    for l,r in sorted(groups):
        if merged and l <= merged[-1][1]+(0 if compact else 1):
            merged[-1]=(merged[-1][0],max(r,merged[-1][1]))
        else:
            merged.append((l,r))
    windows=[]
    for l,r in merged:
        start=float(rows[l]["start"])
        end=max(float(x["end"]) for x in rows[l:r+1])
        # Never truncate or overlap unaffected neighboring cues.
        if l and float(rows[l-1]["end"]) > start+1e-6:
            raise RuntimeError("local_repair_neighbor_overlap")
        if r+1<len(rows) and float(rows[r+1]["start"]) < end-1e-6:
            raise RuntimeError("local_repair_neighbor_overlap")
        a,b=math.ceil(start*RATE-1e-5),math.floor(end*RATE+1e-5)
        if b<=a or (b-a)/RATE > MAX_WINDOW_SECONDS or a<0 or b>duration*RATE+1:
            raise RuntimeError("local_repair_window_not_bounded")
        windows.append((l,r,a,b))
    seconds=sum(b-a for _,_,a,b in windows)/RATE
    if len(windows)>max_windows or seconds>min(max_total_seconds,duration*MAX_FRACTION):
        raise RuntimeError("local_repair_not_bounded")
    return windows


def plan(rows, duration, issues):
    """Prefer complete neighboring context; compact only if that exceeds the
    original preferred bounds. A bounded CPU-only multi-window fallback is available. Every suspect cue is still re-decoded from its audio;
    adjacent independent repairs need not be merged into an oversized window.
    """
    try:
        return _plan(rows,duration,issues)
    except RuntimeError as exc:
        if str(exc) not in ("local_repair_window_not_bounded","local_repair_not_bounded"):
            raise
        try:
            return _plan(rows,duration,issues,compact=True)
        except RuntimeError as compact_exc:
            if str(compact_exc)!="local_repair_not_bounded":
                raise
            # Multiple independent short anomalies can exceed the preferred
            # budget despite remaining a small fraction of the actual audio.
            # This repair function uses only the pinned CPU model. Do not
            # expand single-window or final acceptance limits.
            return _plan(rows,duration,issues,compact=True,
                         max_windows=CPU_RECOVERY_MAX_WINDOWS,
                         max_total_seconds=CPU_RECOVERY_MAX_TOTAL_SECONDS)


def decode_window(audio, model, prompt, a, b):
    if not 0<=a<b<=len(audio):
        raise RuntimeError("local_repair_waveform_mismatch")
    stream,_=model.transcribe(audio[a:b],language="zh",beam_size=5,
        condition_on_previous_text=False,initial_prompt=prompt,vad_filter=False)
    out=[]
    for cue in stream:
        text=str(cue.text).strip()
        if not text:
            continue
        x,y=float(cue.start),float(cue.end)
        if not all(map(math.isfinite,(x,y))) or x<0 or y<=x or y>(b-a)/RATE+.1:
            raise RuntimeError("local_repair_invalid_timestamp")
        s,e=a/RATE+x,min(b/RATE,a/RATE+y)
        if s>=e or (out and s<out[-1]["end"]-1e-6):
            raise RuntimeError("local_repair_overlapping_timestamp")
        out.append({"start":s,"end":e,"text":text})
    if not out:
        raise RuntimeError("local_repair_empty")
    return out


def ensure_clear(rows):
    issues=diagnose(rows)
    if issues:
        # Log only numerical positions and counts.
        print("[ASR SEGMENT QA BLOCKED] "+json.dumps(issues,ensure_ascii=False),flush=True)
        raise RuntimeError("asr_local_segment_review_required")


def repair(rows, duration, proof, audio, model, prompt, previous_quality):
    from zh_source_quality import validate_coverage
    issues=diagnose(rows)
    if not issues:
        return rows,previous_quality
    if not proof or int(proof["sample_count"])!=len(audio):
        raise RuntimeError("local_repair_waveform_mismatch")
    print("[ASR LOCAL REPAIR DIAGNOSIS] "+json.dumps(issues,ensure_ascii=False),flush=True)
    windows=plan(rows,duration,issues)
    print("[ASR LOCAL REPAIR] "+json.dumps({"issues":issues,"windows":[[a,b] for _,_,a,b in windows]},ensure_ascii=False),flush=True)
    canonical=[{"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]} for x in rows]
    candidate=[]
    p=0
    for l,r,a,b in windows:
        candidate.extend(canonical[p:l])
        replacement=decode_window(audio,model,prompt,a,b)
        # An apparently clean but tiny candidate could silently drop speech.
        # Compare local waveform VAD via the final global coverage gate as well.
        old_chars=sum(len(norm(x["text"])) for x in canonical[l:r+1])
        if sum(len(norm(x["text"])) for x in replacement)<max(1,old_chars*.45):
            raise RuntimeError("local_repair_text_loss_suspect")
        candidate.extend(replacement)
        p=r+1
    candidate.extend(canonical[p:])
    candidate=[{"id":i,**x} for i,x in enumerate(candidate)]
    ensure_clear(candidate)
    q=validate_coverage(candidate,duration,proof)
    # Keep every previously verified proof/receipt, while replacing coverage
    # statistics with candidate measurements.
    if q["speech_coverage_with_tolerance"]+0.001 < previous_quality.get("speech_coverage_with_tolerance",0):
        raise RuntimeError("local_repair_coverage_regressed")
    audit={"version":VERSION,"original_segments_sha256":sha(rows),
           "candidate_segments_sha256":sha(candidate),"issues":issues,
           "windows":[[a,b] for _,_,a,b in windows],
           "original_segments":len(rows),"accepted_segments":len(candidate),
           "window_seconds":sum(b-a for _,_,a,b in windows)/RATE}
    quality={**previous_quality,**q,"local_segment_repair":audit}
    transport=previous_quality.get("qa") or {}
    quality["qa"]={"version":VERSION,"transport_qa":transport,
                   "accepted_segments":len(candidate),"localized_redecode":True,
                   "speech_coverage":q["speech_coverage"],
                   "speech_coverage_with_tolerance":q["speech_coverage_with_tolerance"],
                   "approval":"structural_and_vad_checks_only"}
    print("[ASR LOCAL REPAIR VERIFIED] "+json.dumps(audit,ensure_ascii=False),flush=True)
    return candidate,quality
