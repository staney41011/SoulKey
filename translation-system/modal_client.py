"""Private authenticated Modal client for registered SoulKey lessons.
This is a staging/compute adapter, not a formal Drive publisher."""
from decimal import Decimal
from pathlib import Path
import hashlib
import os
import json
import re
import tempfile
import wave

APP="soulkey-gpu-worker"
VOLUME="soulkey-models"
REV="4fa41c69d0df5ff82a9b38851908ce4123ddc8df"

def valid_task_id(task_id):
    return isinstance(task_id,str) and re.fullmatch(r"P[1-9][0-9]{0,8}-L(?:0[1-9]|[1-9][0-9]{0,2})",task_id) is not None

def validate_input(task_id,wav):
    if not valid_task_id(task_id):
        raise ValueError("task_outside_authorized_scope")
    wav=Path(wav)
    with wave.open(str(wav),"rb") as f:
        if f.getnchannels()!=1 or f.getframerate()!=16000 or f.getsampwidth()!=2:
            raise ValueError("source_must_be_16khz_mono_pcm")
        duration=f.getnframes()/f.getframerate()
    if not 60<=duration<=3600:
        raise ValueError("source_duration_out_of_bounds")
    return duration,hashlib.sha256(wav.read_bytes()).hexdigest()

def check_budget(modal, *, reserve="2.00"):
    """Require a verified workspace $0 net spend limit, with a second local ceiling.

    Never infer a workspace cap from a zero invoice. Never print balances or
    accept an exception for a particular lesson. Only SDK compute is allowed.
    """
    if os.environ.get("SOULKEY_MODAL_ZERO_SPEND_CONFIRMED") != "true":
        raise RuntimeError("modal_budget_guard_stop")
    try:
        summary=modal.Workspace.from_context().billing.summary()
        billed=Decimal(str(summary.billed_cost))
        used=Decimal(str(summary.metered_cost))
        margin=Decimal(str(reserve))
        if (not all(x.is_finite() for x in (used,billed,margin)) or billed!=0 or
                used<0 or margin<=0 or used+margin>Decimal("27.00")):
            raise ValueError()
    except Exception:
        raise RuntimeError("modal_budget_guard_stop") from None
    print("MODAL_BUDGET guard_passed",flush=True)

def measure_verified_speech(task_id,wav,receipt):
    import modal
    duration,digest=validate_input(task_id,wav)
    if receipt.get("task_id")!=task_id or receipt.get("source_sha256")!=digest:
        raise RuntimeError("vad_source_receipt_mismatch")
    return measure_saved_speech(task_id,digest,duration)

def measure_saved_speech(task_id,digest,duration):
    import modal
    from modal_auth import configure
    if not valid_task_id(task_id) or not re.fullmatch(r"[a-f0-9]{64}",str(digest)):
        raise RuntimeError("vad_source_receipt_mismatch")
    configure()
    check_budget(modal)
    proof=modal.Function.from_name(APP,"measure_staged_speech").remote(task_id,digest)
    if (not isinstance(proof,dict) or proof.get("task_id")!=task_id or proof.get("source_sha256")!=digest
            or proof.get("sample_rate")!=16000 or type(proof.get("sample_count")) is not int
            or abs(proof["sample_count"]/16000-duration)>.01):
        raise RuntimeError("vad_source_receipt_mismatch")
    return proof

def transcribe_saved_gaps(task_id,digest,windows):
    import modal
    from modal_auth import configure
    if not valid_task_id(task_id) or not re.fullmatch(r"[a-f0-9]{64}",str(digest)):
        raise RuntimeError("gap_source_identity_invalid")
    configure()
    check_budget(modal)
    return modal.Function.from_name(APP,"transcribe_staged_gaps").remote(task_id,digest,windows)

def stage_and_transcribe(task_id,wav,glossary,output_dir,profile="primary"):
    if profile not in ("primary","independent-v1"):
        raise ValueError("invalid_asr_profile")
    import modal
    wav=Path(wav)
    duration,digest=validate_input(task_id,wav)
    check_budget(modal)
    v=modal.Volume.from_name(VOLUME)
    rel=f"/pilot-input/{task_id}/{digest}.wav"
    directory="pilot-output" if profile=="primary" else "repair-output-v1"
    expected=f"/models/{directory}/{task_id}/{digest}"
    prefix=expected.removeprefix("/models")
    from modal.exception import NotFoundError
    try:
        saved_meta=json.loads(b"".join(v.read_file(prefix+"/provenance.json")))
    except (NotFoundError, FileNotFoundError):
        # Only a verified absent directory permits compute. Partial existing
        # output is protected, not re-created or overwritten.
        try:
            existing_outputs=v.listdir(prefix)
        except (NotFoundError, FileNotFoundError):
            existing_outputs=[]
        if existing_outputs:
            raise RuntimeError("incomplete_pilot_output_protected")
        saved_meta=None
    if saved_meta is not None:
        if (saved_meta.get("source_sha256")!=digest or saved_meta.get("task_id")!=task_id
                or saved_meta.get("model_revision")!=REV
                or saved_meta.get("profile","primary")!=profile):
            raise RuntimeError("modal_provenance_mismatch")
        print("[MODAL CACHE] verified source digest; reuse saved output without GPU invocation",flush=True)
    else:
        try:
            with v.batch_upload(force=False) as batch:
                batch.put_file(wav,rel)
        except FileExistsError:
            existing=b"".join(v.read_file(rel))
            if hashlib.sha256(existing).hexdigest()!=digest:
                raise RuntimeError("existing_staged_source_digest_mismatch")
        check_budget(modal)
        f=modal.Function.from_name(APP,"transcribe_staged_audio")
        result=(f.remote(task_id,digest,list(glossary)[:80]) if profile=="primary"
                else f.remote(task_id,digest,list(glossary)[:80],profile))
        if not result.get("ok") or result.get("task_id")!=task_id or result.get("path")!=expected:
            raise RuntimeError("modal_result_identity_mismatch")
    out=Path(output_dir)
    out.mkdir(parents=True,exist_ok=True)
    for name in ("segments.json","zh-TW.txt","zh-TW.transcript.txt","zh-TW.srt","provenance.json"):
        dest=out/name
        if dest.exists(): raise RuntimeError("existing_local_output_protected")
        data=b"".join(v.read_file(expected.removeprefix("/models")+"/"+name))
        if not data: raise RuntimeError("modal_empty_artifact")
        dest.write_bytes(data)
    meta=json.loads((out/"provenance.json").read_text())
    if (meta.get("source_sha256")!=digest or meta.get("task_id")!=task_id or meta.get("model_revision")!=REV
            or meta.get("profile","primary")!=profile):
        raise RuntimeError("modal_provenance_mismatch")
    data=json.loads((out/"segments.json").read_text())
    if abs(float(data.get("duration") or 0)-duration)>1:
        raise RuntimeError("modal_duration_mismatch")
    return {"task_id":task_id,"source_sha256":digest,"duration":duration,"segments":len(data.get("segments") or [])}
