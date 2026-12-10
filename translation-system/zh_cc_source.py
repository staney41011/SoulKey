"""Read-only native Chinese CC retrieval; never accepts auto-translated tracks."""
import argparse
import json
import math
import re
import tempfile
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ZH = re.compile(r"^(zh|cmn|yue)([-_].*)?$", re.I)

def select_native_tracks(info):
    tracks = []
    for auto, key in ((False, "subtitles"), (True, "automatic_captions")):
        for lang, formats in (info.get(key) or {}).items():
            if not ZH.fullmatch(lang) or lang.lower().startswith("yue"):
                continue
            for item in formats:
                url = str(item.get("url") or "")
                q = parse_qs(urlparse(url).query)
                if not url.startswith("https://") or "tlang" in q:
                    continue
                source_lang = (q.get("lang") or [lang])[0]
                if not ZH.fullmatch(source_lang) or source_lang.lower().startswith("yue"):
                    continue
                if item.get("ext") != "json3":
                    continue
                tracks.append((auto, lang, url))
    return sorted(tracks, key=lambda x: (x[0], not x[1].endswith("-orig"), x[1]))

def validate(segments, duration):
    if not math.isfinite(duration) or duration < 60 or len(segments) < 10:
        raise ValueError("insufficient_cc")
    clean = []
    for s in segments:
        start, end = float(s["start"]), float(s["end"])
        t = str(s.get("text") or "").strip()
        if not t or not math.isfinite(start+end) or not 0 <= start < end <= duration+2:
            raise ValueError("invalid_cc_cue")
        if clean and start < clean[-1]["start"]:
            raise ValueError("unordered_cc")
        if clean and t == clean[-1]["text"] and start <= clean[-1]["end"]+1:
            clean[-1]["end"] = max(end, clean[-1]["end"])
            continue
        clean.append({"id":len(clean), "start":start, "end":end, "text":t})
    if not clean or clean[0]["start"] > min(120,duration*.10) or clean[-1]["end"] < duration*.85:
        raise ValueError("incomplete_cc_timeline")
    if sum(len(re.findall(r"[\u3400-\u9fff]",s["text"])) for s in clean) < duration*.5:
        raise ValueError("insufficient_chinese_text")
    # Avoid misleading rolling duplicate captions, unusually large internal holes.
    if any(b["start"]-a["end"] > max(120,duration*.15) for a,b in zip(clean,clean[1:])):
        raise ValueError("large_cc_gap")
    return clean

def probe(url):
    from yt_dlp import YoutubeDL
    from youtube_io import _cookie_file, _segments_from_json3_bytes, _video_id_from_url
    expected = _video_id_from_url(url)
    with tempfile.TemporaryDirectory(prefix="soulkey-zh-cc-") as d:
        work = Path(d)
        cookie = _cookie_file(work)
        opts = {"quiet":True,"no_warnings":True,"noplaylist":True,"skip_download":True,
                "socket_timeout":20,"retries":0,"extractor_retries":0}
        if cookie: opts["cookiefile"] = cookie
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url,download=False)
            if info.get("id") != expected or info.get("is_live") or info.get("live_status") in ("is_live","is_upcoming"):
                raise RuntimeError("source_identity_or_live_state_unverified")
            duration = float(info.get("duration") or 0)
            tracks = select_native_tracks(info)
            if not tracks:
                return {"result":"no_native_cc_exposed","video_id":expected,"duration":duration}
            auto,lang,track_url = tracks[0]
            with ydl.urlopen(track_url) as response:
                raw = response.read()
            segments = validate(_segments_from_json3_bytes(raw),duration)
            return {"result":"native_cc_candidate","video_id":expected,"duration":duration,
                    "generated":auto,"language":lang,"segments":segments}

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("urls",nargs="+")
    for url in ap.parse_args().urls:
        try:
            out=probe(url)
            segments=out.pop("segments",[])
            out["segment_count"]=len(segments)
            print("ZH_CC_PREFLIGHT "+json.dumps(out),flush=True)
        except Exception as exc:
            # Not a verified absence: network/auth/invalid captions do not authorize a write.
            print("ZH_CC_PREFLIGHT "+json.dumps({"result":"unverified","url":url,"error_type":type(exc).__name__}),flush=True)

if __name__=="__main__":
    main()
