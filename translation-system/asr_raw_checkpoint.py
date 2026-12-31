"""Private create-only ASR checkpoint, keyed by exact waveform and prompt.

A failed coverage/local-quality gate must not discard a whole source decode.
No canonical draft or human status can be changed by this cache.
"""
import hashlib
import json
import tempfile
from pathlib import Path
from asr_segment_quality import sha

VERSION="raw-asr-checkpoint-v1"


def identity(task,source_sha,revision,glossary,duration,video,link_fingerprint):
    return {"version":VERSION,"task_id":task["task_id"],"course_uid":task["course_uid"],
            "source_sha256":source_sha,"model_revision":revision,"glossary_sha256":sha(list(glossary)),
            "duration":duration,"video_id":video,"drive_file_fingerprint":link_fingerprint}


def name_for(identity):
    return "asr-raw-checkpoint-"+sha(identity)[:28]+".json"


def validated(record, ident):
    if record.get("identity")!=ident or record.get("mode") not in ("github_cpu_int8","primary"):
        raise RuntimeError("asr_checkpoint_identity_mismatch")
    rows,proof=record.get("raw"),record.get("vad_proof")
    if not isinstance(rows,list) or not rows or not isinstance(proof,dict) or record.get("raw_sha256")!=sha(rows) or record.get("proof_sha256")!=sha(proof):
        raise RuntimeError("asr_checkpoint_digest_mismatch")
    if (proof.get("source_sha256")!=ident["source_sha256"] or proof.get("task_id")!=ident["task_id"]
            or abs(proof.get("sample_count",0)/16000-ident["duration"])>1e-6):
        raise RuntimeError("asr_checkpoint_waveform_mismatch")
    # Verify speech evidence + all structural timestamp constraints in the
    # same diagnostic path used to plan bounded gap recovery.
    from transcript_qa import prepare_asr_segments
    prepare_asr_segments(rows,ident["duration"],proof,diagnostic_only=True)
    return record


def make_record(ident,mode,raw,proof):
    return validated({"identity":ident,"mode":mode,"raw":raw,"vad_proof":proof,
                      "raw_sha256":sha(raw),"proof_sha256":sha(proof)},ident)


class RawCheckpoint:
    def __init__(self,drive,folder,ident):
        self.drive,self.folder,self.ident=drive,folder,ident
        self.name=name_for(ident)

    def load(self):
        from google_io import find_file,download_drive_file
        item=find_file(self.drive,self.folder,self.name)
        if not item:return None
        with tempfile.TemporaryDirectory(prefix="soulkey-asr-checkpoint-") as tmp:
            p=Path(tmp)/"checkpoint.json"
            download_drive_file(self.drive,item["id"],p)
            result=validated(json.loads(p.read_text(encoding="utf8")),self.ident)
        print("[ASR RAW CHECKPOINT] verified existing decode; skip full recognition",flush=True)
        return result

    def save(self,mode,raw,proof):
        from authorized_audio_asr import create_once
        record=make_record(self.ident,mode,raw,proof)
        existing=self.load()
        if existing:
            if existing!=record:raise RuntimeError("asr_checkpoint_concurrent_decode")
            return existing
        with tempfile.TemporaryDirectory(prefix="soulkey-asr-checkpoint-") as tmp:
            p=Path(tmp)/"checkpoint.json"
            p.write_text(json.dumps(record,ensure_ascii=False),encoding="utf8")
            create_once(self.drive,self.folder,p,self.name)
        actual=self.load()
        if actual!=record:raise RuntimeError("asr_checkpoint_readback_mismatch")
        print("[ASR RAW CHECKPOINT] persisted verified initial decode before quality gate",flush=True)
        return actual
