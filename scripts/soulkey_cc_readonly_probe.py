"""Read-only public caption probe. Do not publish course content or retry blocked access."""
import json
import math
from importlib.metadata import version
from youtube_transcript_api import YouTubeTranscriptApi

VIDEO_ID="4UKZH-C0Cq4"
print("CC_PROBE",json.dumps({"video_id":VIDEO_ID,"client_version":version("youtube-transcript-api")}),flush=True)
try:
    tracks=YouTubeTranscriptApi().list(VIDEO_ID)
    info=[{"language":t.language_code,"generated":bool(t.is_generated)} for t in tracks]
    print("VISIBLE_TRACKS",json.dumps(info),flush=True)
    english=tracks.find_transcript(["en","en-US","en-GB"])
    cues=english.fetch()
    rows=[(float(c.start),float(c.start+c.duration),str(c.text).strip()) for c in cues if str(c.text).strip()]
except Exception as exc:
    # No raw exception dump (may contain request/session details).
    print("CC_UNAVAILABLE",type(exc).__name__,flush=True)
    raise SystemExit(2)
if not rows or any(not math.isfinite(a) or not math.isfinite(b) or a<0 or b<a for a,b,t in rows):
    print("CC_INVALID",flush=True)
    raise SystemExit(3)
last=max(b for a,b,t in rows)
first=min(a for a,b,t in rows)
if last-first<60 or sum(len(t) for a,b,t in rows)<100:
    print("CC_INCOMPLETE",flush=True)
    raise SystemExit(3)
print("CC_VERIFIED",json.dumps({"video_id":VIDEO_ID,"language":english.language_code,"generated":english.is_generated,"cues":len(rows),"first_seconds":first,"last_seconds":last,"characters":sum(len(t) for a,b,t in rows)}),flush=True)
