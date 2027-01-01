import argparse
import os
import json
import re
import sys
import urllib.request
from pathlib import Path

from config import COL, SPREADSHEET_ID, TASK_SHEET_RANGE
from drive_naming import formal_drive_name, rename_existing_outputs
from google_io import (
    build_google_services,
    download_drive_file,
    find_file,
    read_values,
    update_cells,
    upload_or_replace_file,
)
from lesson_paths import resolve_lesson_folders
from polish_runner import attach_english_cc
from github_review_cache import publish_review_cache
from status_io import new_run_id, mark_running, mark_done, mark_error
from youtube_io import (
    AUTO_CC_TARGETS,
    download_multilingual_cc,
    download_english_cc,
    extract_metadata,
    write_cc_readable_files_from_json,
)


RAW_REVIEW_BASE = (
    "https://raw.githubusercontent.com/"
    "staney41011/SoulKey/main/studio-review-cache"
)


def digits(value):
    match = re.search(r"(\d+)", str(value or ""))
    return int(match.group(1)) if match else None


def pad_row(row, length=20):
    return list(row) + [""] * max(0, length - len(row))


def find_task(sheets, task_id):
    rows = read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
    for index, raw in enumerate(rows, start=2):
        row = pad_row(raw, 26)
        current = str(row[COL["task_id"]] or "").strip()
        if current != task_id:
            continue
        return {
            "sheet_row": index,
            "course_uid": str(row[COL["course_uid"]] or "").strip(),
            "task_id": current,
            "period": digits(row[COL["period"]]),
            "lesson": str(row[COL["lesson"]] or "").strip(),
            "title": str(row[COL["title"]] or "").strip(),
            "youtube_url": str(row[COL["youtube_url"]] or "").strip(),
            "lecturer": str(row[COL["lecturer"]] or "").strip(),
        }
    return None


def download_review_cache(task_id, destination):
    url = f"{RAW_REVIEW_BASE}/{task_id}/zh.json?_cc_refresh=1"
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "SoulKey-CC-Refresh",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        destination.write_bytes(response.read())
    payload = json.loads(destination.read_text(encoding="utf-8"))
    if not isinstance(payload.get("segments"), list) or not payload["segments"]:
        raise RuntimeError("GitHub review cache 沒有中文 segments")
    return payload


def load_review_base_from_final_or_cache(task_id, folders, drive, workdir):
    """Use current, approved Chinese Final for CC alignment if available.

    A new lesson may not yet have a GitHub zh.json cache. Missing that
    optional preview must not block real YouTube English subtitles.
    """
    review_path = workdir / "zh-TW.review-cache.json"
    item = find_file(drive, folders["transcript"], "zh-TW.final.json")
    if not item:
        return download_review_cache(task_id, review_path)

    final_path = workdir / "zh-TW.final.json"
    download_drive_file(drive, item["id"], final_path)
    approved = json.loads(final_path.read_text(encoding="utf-8"))
    segments = approved.get("segments") if isinstance(approved, dict) else None
    if not isinstance(segments, list) or not segments:
        raise RuntimeError("Current Chinese Final has no usable transcript segments")
    review_segments = []
    for index, row in enumerate(segments):
        original = str(row.get("text") or "").strip()
        start = float(row.get("start") or 0)
        end = float(row.get("end") or start)
        if not original or end < start:
            raise RuntimeError("Chinese Final invalid at segment "+str(index))
        review_segments.append({
            "id": int(row.get("id", index)),
            "start": start, "end": end,
            "text": original, "raw": str(row.get("raw") or original),
            "source_en": "", "en_text": "", "en_confirmed": False,
            "confirmed": True,
        })
    payload = {
        "version": 5, "task_id": task_id,
        "source": "zh-TW.final.json",
        "segments": review_segments,
    }
    review_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"[CC] Aligning {len(review_segments)} English windows with approved Chinese Final", flush=True)
    return payload


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--task-id", required=True)
    parser.add_argument(
        "--refresh-english-review",
        action="store_true",
        help="English 定稿頁專用：抓完 CC 後同步更新中文 review cache 的 source_en",
    )
    parser.add_argument("--transcript-only", action="store_true")
    parser.add_argument("--prefetch-only", action="store_true")
    args = parser.parse_args()

    drive, sheets = build_google_services()
    task = find_task(sheets, args.task_id)
    if not task:
        raise RuntimeError(f"找不到任務：{args.task_id}")
    if not task["period"] or not task["lesson"]:
        raise RuntimeError("任務缺少期數或堂次")
    if not task["youtube_url"]:
        raise RuntimeError("任務缺少 YouTube URL")

    strict_cc = os.getenv("SOULKEY_ENGLISH_SOURCE") == "youtube_cc"
    if (args.refresh_english_review or args.prefetch_only) and (strict_cc or os.getenv("SOULKEY_SUPADATA_ENABLED","false").lower()=="true"):
        from supadata_cc_handoff import prepare_native_cc
        from supadata_native_cc import fetch_youtube_english
        from cc_source_registry import resolve_cc_source
        from web_job_worker import fetch_runtime
        cc_url=resolve_cc_source(sheets,task)
        def authorize():
            fresh=fetch_runtime(os.environ["SOULKEY_BRIDGE_URL"],os.environ["SOULKEY_RUNTIME_NONCE"])
            if fresh.get("task_id")!=args.task_id or fresh.get("stage")!="en" or not fresh.get("google_access_token"):
                raise RuntimeError("central_english_authorization_changed")
            if strict_cc and fresh.get("english_source")!="youtube_cc":
                raise RuntimeError("central_english_source_changed")
            os.environ["GOOGLE_ACCESS_TOKEN"]=fresh["google_access_token"]
            central_range=TASK_SHEET_RANGE.rsplit(":",1)[0]+":AA" if args.prefetch_only else TASK_SHEET_RANGE
            matching=[row for row in read_values(sheets,SPREADSHEET_ID,central_range)
                      if row and str(row[0]).strip()==args.task_id]
            if len(matching)!=1 or len(matching[0])<21:
                raise RuntimeError("central_caption_task_not_unique")
            row=matching[0]
            if (str(row[4]).strip()!=task["youtube_url"] or (not args.prefetch_only and str(row[8]).strip()!="完成") or
                    str(row[9]).strip()=="完成" or str(row[20]).strip()!=task["course_uid"] or digits(row[1])!=task["period"] or
                    str(row[2]).strip()!=task["lesson"]):
                raise RuntimeError("central_caption_source_or_approval_changed")
            if args.prefetch_only and (fresh.get("lang")!="cc-prefetch" or
                    len(row)<27 or str(row[26]).strip()!="youtube_cc" or
                    fresh.get("cc_identity")!={"course_uid":task["course_uid"],"url":task["youtube_url"],"cc_url":cc_url}):
                raise RuntimeError("central_prefetch_identity_changed")
            if resolve_cc_source(sheets,task)!=cc_url:
                raise RuntimeError("central_cc_registration_changed")
        folders=resolve_lesson_folders(drive,sheets,task["period"],task["lesson"])
        if args.prefetch_only:
            from supadata_cc_handoff import prefetch_native_cc
            result=prefetch_native_cc(drive,task,folders,authorize,cc_url)
            print("[CC PREFETCH VERIFIED] segments="+str(len(result["segments"]))+"; alignment pending",flush=True)
            return 0
        qa,matched,total=prepare_native_cc(drive,sheets,task,folders,authorize,cc_url=cc_url,
            fetch_track=fetch_youtube_english if strict_cc else None)
        # English review reads the verified Drive youtube.en.json directly.
        print("[YOUTUBE NATIVE CC] "+json.dumps(qa)+" aligned="+str(matched)+"/"+str(total),flush=True)
        return 0

    if args.prefetch_only:
        raise RuntimeError("native_cc_prefetch_requires_selected_source")
    run_id = new_run_id(args.task_id, "cc")
    mark_running(
        args.task_id,
        "cc",
        sheets=sheets,
        run_id=run_id,
        message=(
            "補抓 YouTube English CC 並更新人工校稿"
            if args.refresh_english_review
            else "抓取 YouTube 多語自動 CC"
        ),
        progress=5,
    )

    try:
        workdir = Path("/kaggle/working/soulkey-cc-refresh") / args.task_id
        workdir.mkdir(parents=True, exist_ok=True)

        print(f"[CC] 任務：{args.task_id}")
        print(f"[CC] URL：{task['youtube_url']}")

        if not task.get("title"):
            try:
                meta = extract_metadata(
                    task["youtube_url"],
                    workdir / "metadata",
                )
                task["title"] = str(meta.get("title") or "").strip()
                task["lecturer"] = str(meta.get("lecturer") or "").strip()
                if task["title"]:
                    update_cells(
                        sheets,
                        SPREADSHEET_ID,
                        {
                            f"任務佇列!D{task['sheet_row']}": task["title"],
                            f"任務佇列!F{task['sheet_row']}": task["lecturer"],
                        },
                    )
                    print(
                        f"[CC] 已補齊 metadata：{task['title']}",
                        flush=True,
                    )
            except Exception as exc:
                print(
                    f"[CC] metadata 補抓失敗，先沿用控制中心資料："
                    f"{type(exc).__name__}: {exc}",
                    flush=True,
                )

        folders = resolve_lesson_folders(
            drive,
            sheets,
            task["period"],
            task["lesson"],
        )
        rename_result = rename_existing_outputs(
            drive,
            folders["source"],
            task,
        )
        if rename_result["renamed"]:
            print(
                f"[CC] 既有來源檔重新命名："
                f"{rename_result['renamed']} 個",
                flush=True,
            )

        # First repair legacy CC JSON already stored on Drive.  This avoids
        # re-downloading captions just to create TXT/SRT companions.
        existing_languages = []
        stored_english_path = None
        for lang in (("en",) if args.refresh_english_review else AUTO_CC_TARGETS):
            canonical_json = f"youtube.{lang}.json"
            item = find_file(drive, folders["source"], canonical_json)
            if not item:
                continue

            local_json = workdir / canonical_json
            download_drive_file(drive, item["id"], local_json)
            # A task can be reassigned to another YouTube video. Never
            # reuse stale CC JSON from the old video even when names match.
            try:
                match = re.search(
                    r"(?:youtu\.be/|[?&]v=)([A-Za-z0-9_-]{11})",
                    task["youtube_url"],
                )
                existing = json.loads(local_json.read_text(encoding="utf-8"))
                valid_for_video = (
                    isinstance(existing, dict)
                    and match is not None
                    and str(existing.get("video_id") or "") == match.group(1)
                    and isinstance(existing.get("segments"), list)
                    and bool(existing["segments"])
                )
            except (OSError, ValueError, TypeError, AttributeError) as exc:
                print("[CC] Existing subtitle integrity error: "+str(exc)[:120], flush=True)
                valid_for_video = False
            if not valid_for_video:
                print("[CC] Saved caption is stale/missing video proof; fetch current video",flush=True)
                continue
            if lang == "en":
                stored_english_path = local_json
            try:
                write_cc_readable_files_from_json(
                    local_json,
                    workdir=workdir,
                    target=lang,
                )
            except Exception as exc:
                print(
                    f"[CC] 舊 JSON 可讀檔回填失敗 {lang}: "
                    f"{type(exc).__name__}: {exc}",
                    flush=True,
                )
                continue

            for suffix in ("txt", "srt", "transcript.txt"):
                local_path = local_json.with_suffix("." + suffix)
                if not local_path.exists():
                    continue
                canonical_name = f"youtube.{lang}.{suffix}"
                upload_or_replace_file(
                    drive,
                    folders["source"],
                    local_path,
                    canonical_name,
                    display_name=formal_drive_name(task, canonical_name),
                )
                print(
                    f"[CC] 既有 JSON 回填：{canonical_name}",
                    flush=True,
                )
            existing_languages.append(lang)

        # English-review recovery must NOT download all 16 languages.
        # Keep the already saved English track as a safe fallback when the
        # platform temporarily stops serving live caption bytes.
        if args.refresh_english_review:
            refreshed = stored_english_path or download_english_cc(
                task["youtube_url"], workdir, transcript_only=args.transcript_only,
                max_bgutil_rounds=2,
            )
            cc_paths = {"en": Path(refreshed)} if refreshed else {}
        else:
            cc_paths = download_multilingual_cc(task["youtube_url"], workdir)
        if not cc_paths and not existing_languages and args.refresh_english_review:
            if not args.transcript_only:
                mark_error(args.task_id,"cc",sheets=sheets,run_id=run_id,
                           message="本次未取得英文字幕；不能判定影片沒有 CC")
            return 42
        if not cc_paths and not existing_languages:
            raise RuntimeError(
                "YouTube 字幕取得失敗或目前無可取得字幕。"
                "無法依此判定影片沒有 CC；請稍後重試或從影片頁面檢查字幕。"
            )
        uploaded_languages = list(existing_languages)
        for lang, cc_path in cc_paths.items():
            # Chinese is never accepted from YouTube auto-translation.
            if str(lang).lower().startswith("zh"):
                print(
                    f"[CC] skip YouTube Chinese caption: {lang}; "
                    "中文一律使用 Taiwan-Breeze ASR。",
                    flush=True,
                )
                continue

            cc_path = Path(cc_path)
            if not cc_path.exists():
                continue

            uploaded_any = False
            for suffix in ("json", "txt", "srt", "transcript.txt"):
                local_path = cc_path.with_suffix("." + suffix)
                if not local_path.exists():
                    continue
                drive_name = f"youtube.{lang}.{suffix}"
                upload_or_replace_file(
                    drive,
                    folders["source"],
                    local_path,
                    drive_name,
                    display_name=formal_drive_name(task, drive_name),
                )
                uploaded_any = True
                print(f"[CC] {drive_name} 已更新到 Drive 來源資料夾")

            if uploaded_any and lang not in uploaded_languages:
                uploaded_languages.append(lang)

        if not uploaded_languages:
            raise RuntimeError("CC 已取得，但沒有任何字幕檔成功上傳到 Drive。")

        # Standalone YouTube capture must be independent from Studio review cache.
        # Uploading available captions is already a successful job.
        if not args.refresh_english_review:
            completed = [
                lang for lang in AUTO_CC_TARGETS
                if lang in set(uploaded_languages)
            ]
            missing = [
                lang for lang in AUTO_CC_TARGETS
                if lang not in set(uploaded_languages)
            ]
            completeness = (
                f"{len(completed)}/{len(AUTO_CC_TARGETS)}"
            )
            message = (
                f"YouTube CC {completeness} 語言完成："
                f"{','.join(completed)}"
            )
            if missing:
                message += f"；缺少={','.join(missing)}"
            mark_done(
                args.task_id,
                "cc",
                sheets=sheets,
                run_id=run_id,
                message=message,
            )
            print(
                f"[CC] {message}；已上傳 00_來源資訊，"
                "不要求人工校稿快取。",
                flush=True,
            )
            return 0

        # English-review refresh keeps the previous stricter contract.
        english_cc = cc_paths.get("en") or stored_english_path
        if not english_cc or not Path(english_cc).exists():
            raise RuntimeError(
                "English CC 補抓模式需要 English auto-generated CC，"
                "但本次 YouTube 沒有取得英文字幕。"
            )

        review_path = workdir / "zh-TW.review-cache.json"
        load_review_base_from_final_or_cache(args.task_id, folders, drive, workdir)
        attach_english_cc(review_path, Path(english_cc))

        payload = json.loads(review_path.read_text(encoding="utf-8"))
        available = sum(
            1 for x in payload.get("segments", [])
            if str(x.get("source_en") or "").strip()
        )
        if available < 1:
            raise RuntimeError("English CC 已下載，但沒有任何 cue 對齊到中文段落")

        publish_review_cache(args.task_id, review_path)

        mark_done(
            args.task_id,
            "cc",
            sheets=sheets,
            run_id=run_id,
            message=f"English CC 補抓完成；已對齊 {available} 段",
        )
        print(
            f"[CC] English review refresh 完成："
            f"{available}/{len(payload.get('segments', []))} 段有 English CC"
        )
        return 0
    except Exception as exc:
        mark_error(
            args.task_id,
            "cc",
            sheets=sheets,
            run_id=run_id,
            message=f"{type(exc).__name__}: {exc}",
        )
        raise


if __name__ == "__main__":
    raise SystemExit(main())
