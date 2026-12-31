"""Cloud I/O adapter for the existing, authenticated Modal GPU node.
Free-only mode may run the same pinned model on the GitHub hosted CPU.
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

def use_free_cpu():
    # Select before starting any GPU work. An ambiguous in-flight GPU error
    # must not automatically launch a duplicate transcription.
    if os.environ.get("SOULKEY_FREE_ONLY")!="1":return False
    if os.getenv("SOULKEY_MODAL_ZERO_SPEND_CONFIRMED")!="true":return True
    try:
        import modal
        from modal_auth import configure
        from modal_client import check_budget
        configure()
        check_budget(modal)
        return False
    except Exception:
        return True

def load_cpu_asr(wav, glossary):
    import sys
    subprocess.run([sys.executable,"-m","pip","install","--disable-pip-version-check","-q",
                    "faster-whisper==1.2.1","av>=11,<19"],check=True,timeout=600)
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    from huggingface_hub import snapshot_download
    model_path=snapshot_download(repo_id="shooding/taiwan-breeze-asr-26",revision=REV,
        allow_patterns=["model.bin","config.json","tokenizer.json","vocabulary.*","preprocessor_config.json"])
    audio=decode_audio(str(wav),sampling_rate=16000)
    model=WhisperModel(model_path,device="cpu",compute_type="int8",
        cpu_threads=min(4,os.cpu_count() or 2),local_files_only=True)
    prompt="以下是臺灣繁體中文講課逐字稿。"+"、".join(str(x) for x in list(glossary)[:60])[:320]
    return audio,model,prompt


def cpu_verified(wav,task_id,ident,kind,linked,glossary,checkpoint=None,cached=None):
    from modal_client import validate_input
    from speech_coverage import METHOD
    duration,digest=validate_input(task_id,wav)
    cpu_runtime=None
    if cached:
        raw,proof=cached["raw"],cached["vad_proof"]
        profile=cached["mode"]
        if proof["sample_count"]!=round(duration*16000):
            raise RuntimeError("asr_checkpoint_waveform_mismatch")
    else:
        cpu_runtime=load_cpu_asr(wav,glossary)
        audio,model,prompt=cpu_runtime
        from faster_whisper.vad import get_speech_timestamps,VadOptions
        stamps=get_speech_timestamps(audio,VadOptions())
        proof={"method":METHOD,"sample_rate":16000,"sample_count":int(len(audio)),
               "task_id":task_id,"source_sha256":digest,
               "intervals":[[int(x["start"]),int(x["end"])] for x in stamps]}
        stream,_=model.transcribe(audio,language="zh",beam_size=3,condition_on_previous_text=False,
                                  initial_prompt=prompt,vad_filter=True)
        raw=[{"start":float(x.start),"end":float(x.end),"text":x.text.strip()} for x in stream if x.text.strip()]
        profile="github_cpu_int8"
        if checkpoint:
            checkpoint.save(profile,raw,proof)
    try:
        rows,q=prepare_asr_segments(raw,duration,proof)
    except RuntimeError as exc:
        if str(exc)!="transcript_coverage_or_repetition_failed":
            raise
        from gap_repair import repair_cpu
        rows,_=prepare_asr_segments(raw,duration,proof,diagnostic_only=True)
        cpu_runtime=cpu_runtime or load_cpu_asr(wav,glossary)
        audio,model,prompt=cpu_runtime
        rows,q=repair_cpu(rows,duration,proof,task_id,digest,REV,audio,model,prompt)
        profile="github_cpu_int8_gap-v1" if profile=="github_cpu_int8" else "modal_raw_cpu_gap-v1"
        q["qa"]={"version":"asr-cpu-gap-v1","speech_coverage":q["speech_coverage"],
                 "speech_coverage_with_tolerance":q["speech_coverage_with_tolerance"],
                 "approval":"structural_and_vad_checks_only"}
    from asr_segment_quality import diagnose, repair as repair_local
    if diagnose(rows):
        audio,model,prompt=cpu_runtime or load_cpu_asr(wav,glossary)
        rows,q=repair_local(rows,duration,proof,audio,model,prompt,q)
    q.update(source_sha256=digest,model_revision=REV,source_type=kind,video_id=ident,
             asr_profile=profile,vad_proof=proof)
    if linked:
        from drive_source_registry import link_fingerprint
        q["drive_file_fingerprint"]=link_fingerprint(linked)
    print("[ASR] verified hosted CPU segments="+str(len(rows)),flush=True)
    return rows,q

def transcribe_verified(drive, folders, task, duration, glossary):
    if not modal_enabled(task["task_id"]):
        raise RuntimeError("modal_route_not_enabled")
    from modal_auth import configure
    cpu=use_free_cpu()
    try:
        if not cpu:configure()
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
        from modal_client import validate_input
        from asr_raw_checkpoint import RawCheckpoint,identity
        from drive_source_registry import link_fingerprint
        exact_duration,source_sha=validate_input(task["task_id"],wav)
        checkpoint=RawCheckpoint(drive,folders["log"],identity(
            task,source_sha,REV,glossary,exact_duration,ident,link_fingerprint(linked) if linked else ""))
        cached=checkpoint.load()
        if cpu or cached:
            # Previously saved raw recognition takes precedence over a new GPU
            # run, even if the budget later changes.
            return cpu_verified(wav,task["task_id"],ident,kind,linked,glossary,checkpoint,cached)
        # No Google tokens, cookies or external URLs are transmitted to Modal.
        receipt=stage_and_transcribe(task["task_id"],wav,glossary,work/"result")
        if receipt["task_id"]!=task["task_id"] or abs(receipt["duration"]-actual)>1:
            raise RuntimeError("modal_source_receipt_mismatch")
        data=json.loads((work/"result/segments.json").read_text(encoding="utf-8"))
        speech_evidence=measure_verified_speech(task["task_id"],wav,receipt)
        # The verified WAV, not rounded video metadata, defines the timeline.
        duration=actual
        profile="primary"
        checkpoint.save(profile,data.get("segments") or [],speech_evidence)
        cpu_runtime=None
        try:
            rows,quality=prepare_asr_segments(data.get("segments") or [],duration,speech_evidence)
        except RuntimeError as exc:
            if str(exc)!="transcript_coverage_or_repetition_failed":
                raise
            from gap_repair import repair_cpu
            # Reuse the verified raw result; locally repair only missing
            # waveform, without requesting another paid Modal operation.
            rows,_=prepare_asr_segments(data.get("segments") or [],duration,speech_evidence,diagnostic_only=True)
            cpu_runtime=load_cpu_asr(wav,glossary)
            audio,model,prompt=cpu_runtime
            rows,quality=repair_cpu(rows,duration,speech_evidence,task["task_id"],receipt["source_sha256"],REV,audio,model,prompt)
            profile="modal_raw_cpu_gap-v1"
            quality["qa"]={"version":"asr-gap-v1","speech_coverage":quality["speech_coverage"],
                           "speech_coverage_with_tolerance":quality["speech_coverage_with_tolerance"],
                           "approval":"structural_and_vad_checks_only"}
        from asr_segment_quality import diagnose, repair as repair_local
        if diagnose(rows):
            # No extra paid GPU request. Use the existing verified waveform and
            # pinned CPU model only when a local segment is suspect.
            audio,model,prompt=cpu_runtime or load_cpu_asr(wav,glossary)
            rows,quality=repair_local(rows,duration,speech_evidence,audio,model,prompt,quality)
        print("[TRANSCRIPT QA] "+json.dumps(quality["qa"],ensure_ascii=False),flush=True)
        quality.update(source_sha256=receipt["source_sha256"],vad_proof=speech_evidence,
                       model_revision=REV,source_type=kind,video_id=ident,asr_profile=profile)
        if linked:
            from drive_source_registry import link_fingerprint
            quality["drive_file_fingerprint"]=link_fingerprint(linked)
        print("[MODAL ASR] verified GPU result: "+str(len(rows))+" segments",flush=True)
        return rows,quality
