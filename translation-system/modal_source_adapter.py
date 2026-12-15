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
from modal_client import stage_and_transcribe, measure_verified_speech, REV, valid_task_id
from source_revision import video_id
from transcript_qa import prepare_asr_segments

class SourceUnavailable(RuntimeError):
    """Only an unavailable source permits the video API alternative."""

def modal_enabled(task_id):
    return os.getenv("SOULKEY_MODAL_ENABLED") == "1" and valid_task_id(task_id)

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
        linked=task.get("drive_source_url")
        if linked:
            from drive_source_registry import download_registered_file
            try:
                original=download_registered_file(drive,linked,work)
            except Exception as exc:
                # The public workflow log must not expose a private Drive file ID,
                # resource key, download URL or raw API error body.
                code=getattr(getattr(exc,"resp",None),"status",None)
                if isinstance(code,int):
                    raise RuntimeError("registered_drive_source_http_"+str(code)) from None
                raise RuntimeError("registered_drive_source_failed_"+type(exc).__name__) from None
            kind="registered_drive_file"
            print("[SOURCE] authenticated registered Drive video",flush=True)
        else:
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
        if duration is not None and abs(actual-float(duration))>3:
            raise RuntimeError("modal_source_duration_mismatch")
        if not 60<=actual<=3600:
            raise RuntimeError("modal_source_duration_out_of_bounds")
        duration=actual if duration is None else duration
        # No Google tokens, cookies or external URLs are transmitted to Modal.
        receipt=stage_and_transcribe(task["task_id"],wav,glossary,work/"result")
        if receipt["task_id"]!=task["task_id"] or abs(receipt["duration"]-actual)>1:
            raise RuntimeError("modal_source_receipt_mismatch")
        data=json.loads((work/"result/segments.json").read_text(encoding="utf-8"))
        speech_evidence=measure_verified_speech(task["task_id"],wav,receipt)
        # The verified WAV, not rounded video metadata, defines the timeline.
        duration=actual
        profile="primary"
        try:
            rows,quality=prepare_asr_segments(data.get("segments") or [],duration,speech_evidence)
        except RuntimeError as exc:
            if str(exc)!="transcript_coverage_or_repetition_failed":
                raise
            from gap_repair import repair
            # Normalize transport defects under the existing timestamp checks.
            # Use the same QA repair routine without the gate, then run VAD on
            # the candidate. No full retry for a localized failure.
            rows,_=prepare_asr_segments(data.get("segments") or [],duration,speech_evidence,diagnostic_only=True)
            rows,quality=repair(rows,duration,speech_evidence,task["task_id"],receipt["source_sha256"])
            profile="gap-v1"
            quality["qa"]={"version":"asr-gap-v1","speech_coverage":quality["speech_coverage"],
                           "speech_coverage_with_tolerance":quality["speech_coverage_with_tolerance"],
                           "approval":"structural_and_vad_checks_only"}
        print("[TRANSCRIPT QA] "+json.dumps(quality["qa"],ensure_ascii=False),flush=True)
        quality.update(source_sha256=receipt["source_sha256"],
                       model_revision=REV,source_type=kind,video_id=ident,asr_profile=profile)
        if linked:
            from drive_source_registry import link_fingerprint
            quality["drive_file_fingerprint"]=link_fingerprint(linked)
        print("[MODAL ASR] verified GPU result: "+str(len(rows))+" segments",flush=True)
        return rows,quality
