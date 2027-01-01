"""Authorized English-only native caption handoff. Preserve all approved work."""
import json
import tempfile
from pathlib import Path
from supadata_native_cc import canonical_video_id,fetch_native_english,fetch_video_duration,validate_rows,NativeCCError

def prefetch_name(task,cc_url):
    return "youtube.en.prefetch."+canonical_video_id(task["youtube_url"])+"."+canonical_video_id(cc_url)+".json"


def verify_prefetch(task,cc_url,record):
    from supadata_native_cc import validate_prefetch_rows
    if (not isinstance(record,dict) or record.get("prefetch_only") is not True or
        record.get("mode")!="native" or record.get("language")!="en" or
        record.get("course_uid")!=task.get("course_uid") or
        record.get("playback_video_id")!=canonical_video_id(task["youtube_url"]) or
        record.get("video_id")!=canonical_video_id(cc_url) or record.get("duration") is not None):
        raise NativeCCError("prefetch_source_identity_mismatch")
    validate_prefetch_rows(record.get("segments"))
    return record


def prefetch_native_cc(drive,task,folders,authorize,cc_url,fetch_track=None):
    from google_io import find_file
    from source_revision import _read_json
    from authorized_audio_asr import create_once
    from supadata_native_cc import fetch_youtube_english
    def protect():
        authorize()
        if any(find_file(drive,folders["translation"],n) for n in
               ("en.final.json","en.review.draft.json","en.review.edits.json","en.json","en.translation_checkpoint.json")):
            raise NativeCCError("existing_english_manuscript_protected")
        if find_file(drive,folders["source"],"youtube.en.json"):
            raise NativeCCError("existing_aligned_cc_protected")
    protect()
    name=prefetch_name(task,cc_url)
    with tempfile.TemporaryDirectory(prefix="soulkey-cc-prefetch-") as tmp:
        work=Path(tmp)
        existing=_read_json(drive,folders["source"],name,work)
        if existing is not None:
            return verify_prefetch(task,cc_url,existing)
        record=(fetch_track or fetch_youtube_english)(cc_url,None)
        record.update(prefetch_only=True,course_uid=task["course_uid"],
                      playback_video_id=canonical_video_id(task["youtube_url"]))
        verify_prefetch(task,cc_url,record)
        protect()
        path=work/name
        path.write_text(json.dumps(record,ensure_ascii=False),encoding="utf8")
        create_once(drive,folders["source"],path,name)
        with tempfile.TemporaryDirectory(prefix="soulkey-cc-prefetch-readback-") as verify:
            saved=_read_json(drive,folders["source"],name,Path(verify))
        if saved!=record:
            raise NativeCCError("caption_prefetch_readback_failed")
        return saved


def prepare_native_cc(drive,sheets,task,folders,authorize,*,cc_url=None,fetch_track=None):
    from google_io import find_file,download_drive_file
    from source_revision import _read_json
    from source_video_duration import verified_original_duration
    from authorized_audio_asr import create_once
    from youtube_io import write_cc_readable_files_from_json
    source=folders["source"]
    translation=folders["translation"]
    transcript=folders["transcript"]
    vid=canonical_video_id(task["youtube_url"])
    cc_url=cc_url or task["youtube_url"]
    cc_vid=canonical_video_id(cc_url)
    def protect():
        authorize()
        if any(find_file(drive,translation,n) for n in ("en.final.json","en.review.draft.json","en.review.edits.json","en.json","en.translation_checkpoint.json")):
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
        audio_duration=quality.get("duration_seconds")
        if audio_duration and abs(float(audio_duration)-float(duration))>3:
            raise NativeCCError("approved_audio_duration_mismatch")
        existing=_read_json(drive,source,"youtube.en.json",work)
        if existing is not None:
            if fetch_track is not None and existing.get("mode") != "native":
                raise NativeCCError("existing_cc_native_source_unverified")
            if existing.get("video_id")!=cc_vid or not str(existing.get("language","")).lower().startswith("en"):
                raise NativeCCError("existing_cc_source_mismatch_protected")
            if cc_vid!=vid and (existing.get("playback_video_id")!=vid or
                    existing.get("course_uid")!=task.get("course_uid") or
                    existing.get("alignment_status")!="cross_source_manual_review_required"):
                raise NativeCCError("existing_cc_cross_source_proof_missing")
            payload=existing
            qa=validate_rows(payload.get("segments"),duration)
        else:
            cc_duration=duration
            if cc_vid!=vid:
                cc_duration=fetch_video_duration(cc_url)
                if abs(cc_duration-float(duration))>3:
                    raise NativeCCError("registered_cc_duration_mismatch")
            prefetched=_read_json(drive,source,prefetch_name(task,cc_url),work)
            if prefetched is not None:
                payload=dict(verify_prefetch(task,cc_url,prefetched))
                payload.pop("prefetch_only")
                payload["duration"]=cc_duration
            else:
                payload=(fetch_track or fetch_native_english)(cc_url,cc_duration)
            qa=validate_rows(payload["segments"],duration)
            payload["qa"]=qa
            payload["playback_video_id"]=vid
            payload["cc_source_video_id"]=cc_vid
            payload["course_uid"]=task.get("course_uid","")
            payload["cc_video_duration_seconds"]=cc_duration
            payload["playback_duration_seconds"]=duration
            payload["alignment_status"]=("cross_source_manual_review_required" if cc_vid!=vid else "same_video_manual_review_required")
            payload["content_equivalence_verified"]=False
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
        if existing is None:
            payload["qa"]["chinese_segment_overlap_count"]=matched
            payload["qa"]["chinese_segment_count"]=len(chinese)
            payload["qa"]["content_equivalence_verified"]=False
        protect()
        # Recheck source/final after network request; never overwrite changed
        # artifacts, and never publish a result from a different lesson.
        if _read_json(drive,transcript,"zh-TW.final.json",work)!=final or _read_json(drive,transcript,"segments.json",work)!=raw:
            raise NativeCCError("source_or_final_changed")
        path=work/"youtube.en.json"
        path.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf8")
        write_cc_readable_files_from_json(path,workdir=work,target="en")
        if existing is None:
            protect()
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
