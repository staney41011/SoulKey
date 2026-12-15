"""Audio-bound VAD QA: no synthetic timestamps and no text-correctness claim."""
import math
import hashlib
import json

METHOD="silero-v6-fw1.2.1-v1"
MIN_SPEECH_COVERAGE=.95
MAX_UNCOVERED_SPEECH_SECONDS=5.0
BOUNDARY_TOLERANCE_SECONDS=.25

def merge(spans):
    result=[]
    for a,b in sorted(spans):
        if result and a<=result[-1][1]:
            result[-1][1]=max(b,result[-1][1])
        else:
            result.append([a,b])
    return result

def difference(speech,covered):
    missing=[]
    j=0
    for a,b in speech:
        cur=a
        while j<len(covered) and covered[j][1]<=a:
            j+=1
        k=j
        while k<len(covered) and covered[k][0]<b:
            x,y=covered[k]
            if x>cur:missing.append((cur,min(x,b)))
            cur=max(cur,y)
            if cur>=b:break
            k+=1
        if cur<b:missing.append((cur,b))
    return missing

def measure(rows,duration,evidence):
    if not isinstance(evidence,dict) or evidence.get("method")!=METHOD or evidence.get("sample_rate")!=16000:
        raise RuntimeError("vad_evidence_invalid")
    n=evidence.get("sample_count")
    if type(n) is not int or n<=0 or abs(n/16000-duration)>.1:
        raise RuntimeError("vad_evidence_duration_mismatch")
    spans=evidence.get("intervals")
    if not isinstance(spans,list) or not spans:
        raise RuntimeError("vad_no_verified_speech")
    speech=[]
    prev=0
    for span in spans:
        if not isinstance(span,list) or len(span)!=2 or any(type(v) is not int for v in span):
            raise RuntimeError("vad_evidence_invalid_interval")
        a,b=span
        if not prev<=a<b<=n:
            raise RuntimeError("vad_evidence_invalid_interval")
        speech.append((a/16000,b/16000))
        prev=b
    total=sum(b-a for a,b in speech)
    if total<max(30,duration*.10):
        raise RuntimeError("vad_insufficient_detected_speech_requires_review")
    exact=merge([(max(0,float(r["start"])),min(duration,float(r["end"]))) for r in rows])
    padded=merge([(max(0,a-BOUNDARY_TOLERANCE_SECONDS),min(duration,b+BOUNDARY_TOLERANCE_SECONDS)) for a,b in exact])
    raw_missing=difference(speech,exact)
    missing=difference(speech,padded)
    raw_ratio=max(0,1-sum(b-a for a,b in raw_missing)/total)
    ratio=max(0,1-sum(b-a for a,b in missing)/total)
    longest=max((b-a for a,b in missing),default=0)
    failed=[]
    if ratio<MIN_SPEECH_COVERAGE:failed.append("speech_coverage")
    if longest>MAX_UNCOVERED_SPEECH_SECONDS:failed.append("continuous_uncovered_speech")
    result={"vad_method":METHOD,"vad_interval_count":len(speech),
      "vad_evidence_sha256":hashlib.sha256(json.dumps(evidence,sort_keys=True,separators=(",",":")).encode()).hexdigest(),
      "speech_seconds":round(total,3),"speech_coverage":round(raw_ratio,6),
      "speech_coverage_with_tolerance":round(ratio,6),
      "boundary_tolerance_seconds":BOUNDARY_TOLERANCE_SECONDS,
      "min_speech_coverage":MIN_SPEECH_COVERAGE,
      "max_uncovered_speech_seconds":round(longest,3),
      "max_allowed_uncovered_speech_seconds":MAX_UNCOVERED_SPEECH_SECONDS,
      "uncovered_speech_seconds":round(sum(b-a for a,b in missing),3),
      "longest_uncovered_intervals":[[round(a,3),round(b,3)] for a,b in sorted(missing,key=lambda x:x[1]-x[0],reverse=True)[:10]],
      "failed_checks":failed}
    return result
