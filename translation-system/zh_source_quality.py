"""Fail-closed source validation for the API-only Chinese transcription lane."""
import math
import json
import re
from collections import Counter

def validate_coverage(segments, duration, speech_evidence=None):
    duration=float(duration)
    if not math.isfinite(duration) or duration < 60 or not segments:
        raise RuntimeError("missing_verified_video_duration_or_transcript")
    cursor=0.0
    covered=0.0
    max_gap=0.0
    texts=[]
    for row in segments:
        start,end=float(row["start"]),float(row["end"])
        text=str(row.get("text") or "").strip()
        if not text or not all(map(math.isfinite,(start,end))) or not 0<=start<end<=duration+3:
            raise RuntimeError("invalid_transcript_timestamp_or_text")
        max_gap=max(max_gap,start-cursor)
        covered+=max(0.0,min(duration,end)-max(start,cursor))
        cursor=max(cursor,end)
        texts.append(re.sub(r"[^\w]","",text))
    max_gap=max(max_gap,duration-cursor)
    chars=sum(len(x) for x in texts)
    repeats=sum((n-1)*len(t) for t,n in Counter(texts).items() if t and n>1)
    result={"duration_seconds":duration,"covered_seconds":round(covered,2),"max_gap_seconds":round(max_gap,2),"character_count":chars,"repeated_characters":repeats}
    if speech_evidence is None:
        # Legacy/no waveform routes retain the old fail-closed checks.
        if covered/duration<.75 or cursor<duration*.90 or max_gap>120 or chars<duration*.75 or repeats>chars*.15:
            raise RuntimeError("transcript_coverage_or_repetition_failed")
    else:
        from speech_coverage import measure
        vad=measure(segments,duration,speech_evidence)
        if chars<vad["speech_seconds"]*.75:vad["failed_checks"].append("text_density")
        if repeats>chars*.15:vad["failed_checks"].append("repetition")
        result.update(vad)
        # Only numerical quality evidence, no source URLs or transcript content.
        print("[VAD QA] "+json.dumps(result,ensure_ascii=False),flush=True)
        if vad["failed_checks"]:
            raise RuntimeError("transcript_coverage_or_repetition_failed")
    return result

def native_cc(video_id):
    # Do not translate another language or infer subtitles from a model.
    from youtube_transcript_api import YouTubeTranscriptApi
    try:
        tracks=list(YouTubeTranscriptApi().list(video_id))
        candidates=[t for t in tracks if str(t.language_code).lower().startswith("zh")]
        for track in sorted(candidates,key=lambda t:(t.is_generated,t.language_code not in ("zh-TW","zh-Hant"))):
            try:
                rows=[{"start":x.start,"end":x.start+x.duration,"text":x.text} for x in track.fetch()]
                if rows:
                    return rows, str(track.language_code), bool(track.is_generated)
            except Exception as exc:
                print("[CC] native track unavailable: "+type(exc).__name__,flush=True)
    except Exception as exc:
        print("[CC] native track lookup unavailable: "+type(exc).__name__,flush=True)
    return [],"",False
