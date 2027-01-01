"""Authorized create-only Modal Chinese handoff, no Google generative AI calls."""
import json
import os
import tempfile
from pathlib import Path
from decimal import Decimal
from modal_polish_contract import validate_input, verified_report, MODEL, REVISION
from modal_polish_resume import digest


def explicit_paid_zh_scope(task_id, now=None):
    """Only the three registered P268 Chinese jobs, January 2027 Taiwan time."""
    from datetime import datetime, timezone, timedelta
    now=now or datetime.now(timezone(timedelta(hours=8)))
    return (task_id in ("P268-L01","P268-L03","P268-L04") and
            now.strftime("%Y-%m")=="2027-01" and
            os.environ.get("SOULKEY_MODAL_ZH_PAID_AUTHORIZATION")=="P268:2027-01:6")


def budget(modal, reserve, task_id=None):
    from modal_client import check_budget
    if explicit_paid_zh_scope(task_id):
        # Owner approved up to $6 net for this period, not an account hard cap.
        # Chinese jobs are globally serial. Reserve the bounded CPU+H200
        # function runtime including startup, metering lag and storage margin.
        # Never use the paid authorization to enable full ASR or other periods.
        try:
            summary=modal.Workspace.from_context().billing.summary()
            used,billed,margin=Decimal(str(summary.metered_cost)),Decimal(str(summary.billed_cost)),Decimal(str(reserve))
            if (not all(x.is_finite() for x in (used,billed,margin)) or
                used<0 or billed<0 or billed>used or margin not in (Decimal("4"),Decimal("5")) or
                billed+margin>Decimal("6") or used+margin>Decimal("34")):
                raise ValueError()
        except Exception:
            raise RuntimeError("modal_budget_guard_stop") from None
        print("MODAL_ZH_APPROVED_PAID_PERIOD_BUDGET guard_passed",flush=True)
        return
    check_budget(modal, reserve=str(reserve))
    # The standard zero-net-spend mode is unchanged.
    summary = modal.Workspace.from_context().billing.summary()
    used = Decimal(str(summary.metered_cost))
    billed = Decimal(str(summary.billed_cost))
    if (not used.is_finite() or not billed.is_finite() or used < 0 or billed != 0
            or used + Decimal(str(reserve)) + Decimal("2") > Decimal("20")):
        raise RuntimeError("modal_budget_guard_stop")


def bounded_prepare(prepare, wait_seconds=960):
    # Function execution timeout does not include cold-start/scheduling time.
    # Do not let a crash-loop keep the runner alive until its outer deadline.
    call = prepare.spawn()
    try:
        return call.get(timeout=wait_seconds)
    except TimeoutError as exc:
        try:
            call.cancel()
        except Exception as cancel_error:
            raise RuntimeError("modal_prepare_cancel_unconfirmed") from cancel_error
        raise RuntimeError("modal_prepare_wait_timeout") from exc


def run_compute(data):
    validate_input(data)
    import modal
    from modal_auth import configure
    configure()
    budget(modal, "5", data["task_id"])
    from modal_polish_compute import app, prepare_app, prepare, polish
    with prepare_app.run():
        budget(modal, "5", data["task_id"])
        bounded_prepare(prepare)
    budget(modal, "4", data["task_id"])
    with app.run():
        budget(modal, "4", data["task_id"])
        # Time-bound the call as well as the server-side function. Preserve
        # the existing checkpoints if a deadline is hit; no blind retry.
        call=polish.spawn(data)
        try:
            return call.get(timeout=1950)
        except TimeoutError:
            call.cancel()
            raise RuntimeError("bounded_polish_wait_timeout_checkpoint_saved") from None


def input_from_raw(task, raw, metadata, glossary):
    quality = raw.get("quality") or {}
    if (raw.get("task_id") != task["task_id"] or raw.get("youtube_url") != task["youtube_url"]
            or raw.get("language") != "zh-TW"
            or raw.get("transcript_source") not in ("modal_taiwan_breeze", "github_cpu_taiwan_breeze")
            or not quality.get("vad_method") or quality.get("failed_checks") != []
            or quality.get("speech_coverage_with_tolerance",0) < max(.95, quality.get("min_speech_coverage",.95))
            or quality.get("max_uncovered_speech_seconds",999) > 5):
        raise RuntimeError("polish_requires_verified_asr")
    rows=raw.get("segments") or []
    # Match the engine's canonical numeric/text fields and preserve every row.
    data={"task_id":task["task_id"],"course_uid":task["course_uid"],
          "youtube_url":task["youtube_url"],"source_file_id":metadata["id"],
          "source_modified":metadata["modifiedTime"],"source_audio_sha256":quality.get("source_sha256"),
          "segments":[{"id":x["id"],"start":float(x["start"]),"end":float(x["end"]),"text":x["text"]}
                      for x in rows],"glossary":glossary}
    validate_input(data)
    return data


def run_for_task(task_id, authorize, compute=run_compute):
    from config import SPREADSHEET_ID, TASK_SHEET_RANGE, GLOSSARY_FULL_RANGE
    from google_io import build_google_services, read_values, find_file, download_drive_file
    from lesson_paths import resolve_lesson_folders, digits
    from authorized_audio_asr import create_once
    from drive_source_registry import resolve_registered_link, link_fingerprint

    def context():
        authorize()
        drive,sheets=build_google_services()
        matches=[r for r in read_values(sheets,SPREADSHEET_ID,TASK_SHEET_RANGE)
                 if r and str(r[0]).strip()==task_id]
        if len(matches)!=1 or len(matches[0])<21:raise RuntimeError("polish_task_not_unique")
        row=matches[0]
        task={"task_id":task_id,"period":digits(row[1]),"lesson":str(row[2]).strip(),
              "youtube_url":str(row[4]).strip(),"course_uid":str(row[20]).strip()}
        if (not task["course_uid"] or not task["youtube_url"] or str(row[7]).strip()!="完成"
                or str(row[8]).strip() or str(row[9]).strip()):
            raise RuntimeError("existing_or_unready_course_protected")
        folders=resolve_lesson_folders(drive,sheets,task["period"],task["lesson"])
        for name in ("zh-TW.final.json","zh-TW.review.manifest.json","zh-TW.modal-review-draft.json"):
            if find_file(drive,folders["transcript"],name):raise RuntimeError("existing_chinese_review_protected")
        for name in ("en.json","en.final.json","en.review.draft.json","en.review.edits.json","en.translation_checkpoint.json"):
            if find_file(drive,folders["translation"],name):raise RuntimeError("existing_english_review_protected")
        if find_file(drive,folders["source"],"youtube.en.json"):
            raise RuntimeError("existing_english_cc_protected")
        return drive,sheets,task,folders

    def snapshot(work):
        drive,sheets,task,folders=context()
        item=find_file(drive,folders["transcript"],"segments.json")
        if not item:raise RuntimeError("polish_source_missing")
        info=drive.files().get(fileId=item["id"],fields="id,modifiedTime,md5Checksum",supportsAllDrives=True).execute(num_retries=0)
        path=work/"raw.json";download_drive_file(drive,item["id"],path)
        raw=json.loads(path.read_text(encoding="utf8"))
        link=resolve_registered_link(sheets,task)
        stored=(raw.get("quality") or {}).get("drive_file_fingerprint")
        if (link or stored) and (not link or not stored or stored!=link_fingerprint(link)):
            raise RuntimeError("polish_registered_audio_revision_changed")
        from source_video_duration import youtube_video_id
        if (raw.get("quality") or {}).get("video_id")!=youtube_video_id(task["youtube_url"]):
            raise RuntimeError("polish_source_video_mismatch")
        glossary=read_values(sheets,SPREADSHEET_ID,GLOSSARY_FULL_RANGE)
        data=input_from_raw(task,raw,info,glossary)
        prior=find_file(drive,folders["transcript"],"polish_report.json")
        existing=None
        if prior:
            p=work/"prior.json";download_drive_file(drive,prior["id"],p)
            existing=json.loads(p.read_text(encoding="utf8"))
        return drive,task,folders,data,existing

    def matches_report(report,data):
        if not isinstance(report,dict) or not (report.get("engine")=="modal_gemma4"
                and report.get("model")==MODEL and report.get("model_revision")==REVISION
                and report.get("task_id")==task_id and report.get("source_sha256")==digest(data["segments"])
                and report.get("source_audio_sha256")==data["source_audio_sha256"]
                and report.get("glossary_rows_sha256")==digest(data["glossary"])
                and report.get("ai_polish_status")=="completed"):
            return False
        rows=report.get("segments")
        return isinstance(rows,list) and len(rows)==len(data["segments"]) and all(
            isinstance(x,dict) and (x.get("id"),x.get("start"),x.get("end"),x.get("source_text"))==
            (y["id"],y["start"],y["end"],y["text"]) and isinstance(x.get("text"),str) and x["text"].strip()
            for x,y in zip(rows,data["segments"]))

    with tempfile.TemporaryDirectory(prefix="soulkey-modal-zh-polish-") as tmp:
        work=Path(tmp)
        drive,task,folders,data,existing=snapshot(work)
        if existing is not None:
            if not matches_report(existing,data):raise RuntimeError("existing_polish_artifact_protected")
            return existing
        candidate=compute(data)
        receipt=verified_report(data,candidate)
        drive,task2,folders2,data2,existing=snapshot(work)
        if task2!=task or folders2!=folders or data2!=data:
            raise RuntimeError("polish_source_or_review_changed")
        if existing is not None:
            if existing!=receipt:raise RuntimeError("existing_polish_artifact_protected")
            return existing
        # One canonical report; finalization is separately gated by the bridge.
        path=work/"polish_report.json"
        path.write_text(json.dumps(receipt,ensure_ascii=False,indent=2),encoding="utf8")
        create_once(drive,folders["transcript"],path,"polish_report.json")
        check=find_file(drive,folders["transcript"],"polish_report.json")
        download_drive_file(drive,check["id"],work/"readback.json")
        if json.loads((work/"readback.json").read_text(encoding="utf8"))!=receipt:
            raise RuntimeError("polish_report_readback_failed")
        print("MODAL_ZH_POLISH_VERIFIED",len(receipt["segments"]),receipt["changed_count"],flush=True)
        return receipt
