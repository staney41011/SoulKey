"""Authorized English-only native caption handoff. Preserve all approved work."""
import json
import tempfile
from pathlib import Path
from supadata_native_cc import canonical_video_id,fetch_native_english,validate_rows,NativeCCError

def prepare_native_cc(drive,sheets,task,folders,authorize):
    from google_io import find_file,download_drive_file
    from source_revision import _read_json
    from source_video_duration import verified_original_duration
    from authorized_audio_asr import create_once
    from youtube_io import write_cc_readable_files_from_json
    source=folders["source"]
    translation=folders["translation"]
    transcript=folders["transcript"]
    vid=canonical_video_id(task["youtube_url"])
    def protect():
        authorize()
        if any(find_file(drive,translation,n) for n in ("en.final.json","en.review.draft.json","en.json")):
            raise NativeCCError("existing_english_manuscript_protected")
        if not find_file(drive,transcript,"zh-TW.final.json"):
            raise NativeCCError("approved_chinese_final_required")
    protect()
    with tempfile.TemporaryDirectory(prefix="soulkey-native-cc-") as tmp:
        work=Path(tmp)
        final=_read_json(drive,transcript,"zh-TW.final.json",work)
        if not isinstance(final,dict) or not final.get("segments"):
            raise NativeCCError("approved_chinese_final_missing_segments")
        metadata=_read_json(drive,source,"source_info.json",work)
        duration,basis=verified_original_duration(task["youtube_url"],metadata)
        raw=_read_json(drive,transcript,"segments.json",work)
        if not isinstance(raw,dict) or raw.get("task_id")!=task["task_id"]:
            raise NativeCCError("source_task_not_verified")
        quality=raw.get("quality") or {}
        if quality.get("video_id")!=vid:
            # Legacy ASR source proof is accepted only via the verified
            # source metadata and explicit raw video ID.
            if raw.get("video_id")!=vid:
                raise NativeCCError("source_video_not_verified")
        if not duration:
            duration=quality.get("duration_seconds")
        if not duration:
            raise NativeCCError("verified_duration_required")
        existing=_read_json(drive,source,"youtube.en.json",work)
        if existing is not None:
            if existing.get("video_id")!=vid or not str(existing.get("language","")).lower().startswith("en"):
                raise NativeCCError("existing_cc_source_mismatch_protected")
            payload=existing
            qa=validate_rows(payload.get("segments"),duration)
        else:
            payload=fetch_native_english(task["youtube_url"],duration)
            qa=payload["qa"]
        # Check actual temporal overlap with the approved Chinese manuscript
        # before any cloud caption file is written.
        chinese=final["segments"]
        matched=0
        for row in chinese:
            start,end=float(row["start"]),float(row["end"])
            if any(c["start"]<end and c["end"]>start for c in payload["segments"]):
                matched+=1
        if matched<max(1,int(len(chinese)*.80)):
            raise NativeCCError("caption_chinese_alignment_insufficient")
        protect()
        # Recheck source/final after network request; never overwrite changed
        # artifacts, and never publish a result from a different lesson.
        if _read_json(drive,transcript,"zh-TW.final.json",work)!=final or _read_json(drive,transcript,"segments.json",work)!=raw:
            raise NativeCCError("source_or_final_changed")
        path=work/"youtube.en.json"
        path.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf8")
        write_cc_readable_files_from_json(path,workdir=work,target="en")
        if existing is None:
            create_once(drive,source,path,"youtube.en.json")
        with tempfile.TemporaryDirectory(prefix="soulkey-native-cc-verify-") as verify:
            saved=_read_json(drive,source,"youtube.en.json",verify)
        if saved!=payload:
            raise NativeCCError("caption_readback_failed")
        # Companions are optional for Studio, never overwrite preexisting files.
        for suffix in ("txt","srt","transcript.txt"):
            companion=path.with_suffix("."+suffix)
            if companion.exists() and not find_file(drive,source,companion.name):
                protect()
                create_once(drive,source,companion,companion.name)
        return qa,matched,len(chinese)
