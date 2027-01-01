"""Strict, native-only Supadata English CC client. No AI generation or retries."""
import json
import math
import re
import os
import urllib.parse
import urllib.request
import urllib.error

ENDPOINT="https://api.supadata.ai/v1/transcript"

class NativeCCError(RuntimeError):
    pass

def canonical_video_id(url):
    try:
        p=urllib.parse.urlsplit(str(url).strip())
        if p.scheme!="https" or p.username or p.password or p.port not in (None,443):
            raise ValueError
        if p.hostname in {"youtu.be","www.youtu.be"}:
            vid=p.path.strip("/")
        elif p.hostname in {"youtube.com","www.youtube.com","m.youtube.com"} and p.path=="/watch":
            values=urllib.parse.parse_qs(p.query).get("v",[])
            vid=values[0] if len(values)==1 else ""
        else:
            raise ValueError
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}",vid):
            raise ValueError
        return vid
    except (ValueError,TypeError):
        raise NativeCCError("invalid_public_youtube_url") from None

def _english(value):
    return isinstance(value,str) and re.fullmatch(r"en(?:-[A-Za-z]{2,8})?",value,re.I) is not None

def _number(value):
    if type(value) not in (int,float) or not math.isfinite(value):
        raise NativeCCError("invalid_caption_timestamp")
    return float(value)

def validate_rows(rows,duration):
    duration=_number(duration)
    if not 60<=duration<=14400 or not isinstance(rows,list) or not rows:
        raise NativeCCError("missing_caption_or_verified_duration")
    cursor=0.0
    covered=0.0
    last_start=-1
    max_gap=0.0
    chars=0
    for row in rows:
        if not isinstance(row,dict):
            raise NativeCCError("invalid_caption_row")
        start,end=_number(row.get("start")),_number(row.get("end"))
        text=row.get("text")
        if (not isinstance(text,str) or not text.strip() or start<0 or
                end<=start or start<last_start or end>duration+3):
            raise NativeCCError("invalid_caption_timeline_or_text")
        max_gap=max(max_gap,max(0,start-cursor))
        covered+=max(0,end-max(cursor,start))
        cursor=max(cursor,end)
        last_start=start
        chars+=len(text.strip())
    max_gap=max(max_gap,max(0,duration-cursor))
    if (rows[0]["start"]>min(60,duration*.1) or cursor<duration*.90 or
            max_gap>120 or covered<duration*.60 or chars<duration*.75):
        raise NativeCCError("caption_incomplete_or_timeline_mismatch")
    return {"first_seconds":rows[0]["start"],"last_seconds":cursor,"segment_count":len(rows),
            "covered_seconds":round(covered,3),"max_gap_seconds":round(max_gap,3),
            "duration_seconds":duration,"characters":chars}

def validate_prefetch_rows(rows):
    """Intrinsic checks only: source duration/Chinese overlap is deferred."""
    if not isinstance(rows,list) or not rows or len(rows)>50000:
        raise NativeCCError("missing_timestamped_native_caption")
    last=-1
    for row in rows:
        if not isinstance(row,dict):
            raise NativeCCError("invalid_caption_row")
        start,end=_number(row.get("start")),_number(row.get("end"))
        if not 0<=start<end<=14403 or start<last or not isinstance(row.get("text"),str) or not row["text"].strip():
            raise NativeCCError("invalid_caption_timeline_or_text")
        last=start
    return {"segment_count":len(rows),"duration_verified":False,"alignment_verified":False}


def normalize_response(payload,video_id,duration):
    if not isinstance(payload,dict) or not _english(payload.get("lang")):
        raise NativeCCError("english_caption_unavailable")
    content=payload.get("content")
    if not isinstance(content,list) or not content or len(content)>50000:
        raise NativeCCError("missing_timestamped_native_caption")
    rows=[]
    for item in content:
        if not isinstance(item,dict) or not _english(item.get("lang")):
            raise NativeCCError("non_english_caption_row")
        start=_number(item.get("offset"))/1000
        end=start+_number(item.get("duration"))/1000
        rows.append({"start":round(start,3),"end":round(end,3),"text":item.get("text")})
    qa=validate_prefetch_rows(rows) if duration is None else validate_rows(rows,duration)
    return {"source":"supadata_native_youtube_cc","model":"youtube-native-caption",
            "language":"en","youtube_language":payload["lang"],"video_id":video_id,
            "duration":duration,"segment_count":len(rows),"segments":rows,
            "mode":"native","qa":qa}

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def _get_json(endpoint,params,api_key=None,open_request=None):
    key=str(api_key if api_key is not None else os.getenv("SUPADATA_API_KEY","")).strip()
    if not key:
        raise NativeCCError("supadata_api_key_missing")
    request=urllib.request.Request(endpoint+"?"+urllib.parse.urlencode(params),headers={"x-api-key":key,"Accept":"application/json"})
    opener=open_request or urllib.request.build_opener(_NoRedirect()).open
    try:
        with opener(request,timeout=40) as response:
            status=response.getcode()
            if status!=200:
                raise NativeCCError("supadata_http_"+str(status))
            raw=response.read(8*1024*1024+1)
            if len(raw)>8*1024*1024:
                raise NativeCCError("supadata_response_too_large")
    except urllib.error.HTTPError as exc:
        raise NativeCCError("supadata_http_"+str(exc.code)) from None
    except (urllib.error.URLError,TimeoutError,OSError):
        raise NativeCCError("supadata_network_unavailable") from None
    try:
        payload=json.loads(raw)
    except (UnicodeError,ValueError):
        raise NativeCCError("supadata_invalid_json") from None
    return payload

def fetch_native_english(url,duration,api_key=None,open_request=None):
    vid=canonical_video_id(url)
    if duration is not None and not 60<=_number(duration)<=14400:
        raise NativeCCError("verified_duration_required")
    payload=_get_json(ENDPOINT,{"url":"https://www.youtube.com/watch?v="+vid,
        "lang":"en","text":"false","mode":"native"},api_key,open_request)
    return normalize_response(payload,vid,duration)

def fetch_youtube_english(url, duration, *, client=None):
    """Use a listed English track only. Never request YouTube translation."""
    vid = canonical_video_id(url)
    if duration is not None and not 60 <= _number(duration) <= 14400:
        raise NativeCCError("verified_duration_required")
    try:
        if client is None:
            from youtube_transcript_api import YouTubeTranscriptApi
            client = YouTubeTranscriptApi()
        tracks = [t for t in client.list(vid) if _english(t.language_code)]
        tracks.sort(key=lambda t: (t.is_generated, t.language_code.lower() != "en"))
        for track in tracks:
            if track.video_id != vid:
                raise NativeCCError("caption_video_identity_mismatch")
            data = track.fetch()
            if data.video_id != vid or data.language_code != track.language_code:
                raise NativeCCError("caption_track_identity_mismatch")
            rows = [{"start": round(_number(c.start), 3),
                     "end": round(c.start + _number(c.duration), 3),
                     "text": c.text.strip()} for c in data if c.text.strip()]
            qa = validate_prefetch_rows(rows) if duration is None else validate_rows(rows, duration)
            return {"source": "youtube_auto_generated" if track.is_generated else "youtube_manual",
                    "model": "youtube-native-caption", "language": "en",
                    "youtube_language": track.language_code, "video_id": vid,
                    "duration": duration, "segment_count": len(rows), "segments": rows,
                    "mode": "native", "qa": qa}
    except NativeCCError:
        raise
    except Exception:
        # Network or availability problems can use the same registered video
        # via the existing native-only provider. Never log signed caption URLs.
        pass
    if os.getenv("SOULKEY_SUPADATA_ENABLED", "false").lower() == "true":
        return fetch_native_english(url, duration)
    raise NativeCCError("english_caption_unavailable")


def fetch_video_duration(url,api_key=None,open_request=None):
    vid=canonical_video_id(url)
    payload=_get_json("https://api.supadata.ai/v1/metadata",{
        "url":"https://www.youtube.com/watch?v="+vid},api_key,open_request)
    if (not isinstance(payload,dict) or payload.get("id")!=vid or
        payload.get("platform")!="youtube" or payload.get("type")!="video"):
        raise NativeCCError("caption_video_metadata_identity_mismatch")
    media=payload.get("media")
    if not isinstance(media,dict):
        raise NativeCCError("caption_video_metadata_missing")
    duration=_number(media.get("duration"))
    if not 60<=duration<=14400:
        raise NativeCCError("caption_video_duration_invalid")
    return duration
