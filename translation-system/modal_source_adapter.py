"""Cloud I/O adapter for the existing, authenticated Modal GPU node.
No CPU speech recognition, no public endpoints, no delegated Google credentials.
Only the verified lesson waveform goes to Modal.
"""
import json
import os
import subprocess
import tempfile
import wave
from pathlib import Path

from authorized_audio_asr import acquire
from modal_client import stage_and_transcribe, REV
from source_revision import video_id
from zh_source_quality import validate_coverage

class SourceUnavailable(RuntimeError):
    """Only an unavailable source permits the video API alternative."""

def modal_enabled(task_id):
    return os.getenv("SOULKEY_MODAL_ENABLED") == "1" and task_id in {
        "P265-L01","P265-L02","P265-L03","P265-L04"}

def transcribe_verified(drive, folders, task, duration, glossary):
    if not modal_enabled(task["task_id"]):
        raise RuntimeError("modal_route_not_enabled")
    from modal_auth import configure
    try:
        configure()
    except ValueError:
        raise RuntimeError("modal_credentials_not_configured") from None
    ident=video_id(task["youtube_url"])
    if not ident:
        raise RuntimeError("invalid_source_video_id")
    with tempfile.TemporaryDirectory(prefix="soulkey-modal-") as tmp:
        work=Path(tmp)
        try:
            original,kind,_=acquire(drive,folders["source"],task["youtube_url"],work)
        except RuntimeError as exc:
            if str(exc).startswith("source_audio_required:"):
                raise SourceUnavailable("authorized_source_audio_unavailable") from None
            raise
        wav=work/"source.wav"
        subprocess.run(["ffmpeg","-nostdin","-v","error","-y","-i",str(original),
                        "-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(wav)],
                       check=True,timeout=240)
        with wave.open(str(wav),"rb") as f:
            actual=f.getnframes()/f.getframerate()
        if abs(actual-float(duration))>3:
            raise RuntimeError("modal_source_duration_mismatch")
        # No Google tokens, cookies or external URLs are transmitted to Modal.
        receipt=stage_and_transcribe(task["task_id"],wav,glossary,work/"result")
        if receipt["task_id"]!=task["task_id"] or abs(receipt["duration"]-actual)>1:
            raise RuntimeError("modal_source_receipt_mismatch")
        data=json.loads((work/"result/segments.json").read_text(encoding="utf-8"))
        rows=data.get("segments") or []
        quality=validate_coverage(rows,duration)
        for i,row in enumerate(rows):
            row["id"]=i
        quality.update(source_sha256=receipt["source_sha256"],
                       model_revision=REV,source_type=kind,video_id=ident)
        print("[MODAL ASR] verified GPU result: "+str(len(rows))+" segments",flush=True)
        return rows,quality
