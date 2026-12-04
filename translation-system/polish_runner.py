import argparse
import json
import re
import sys
import traceback
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from config import COL, SPREADSHEET_ID, TASK_SHEET_RANGE, TIMEZONE, POLISH_MODEL
from drive_naming import formal_drive_name
from google_io import (
    build_google_services,
    download_drive_file,
    find_file,
    read_values,
    update_cells,
    upload_or_replace_file,
)
from github_review_cache import publish_review_cache
from status_io import new_run_id, mark_running, mark_done, mark_error


def now_text():
    return datetime.now(ZoneInfo(TIMEZONE)).strftime("%Y-%m-%d %H:%M:%S")


def pad_row(row, length=20):
    return list(row) + [""] * max(0, length - len(row))


def digits(value):
    match = re.search(r"(\d+)", str(value or ""))
    return int(match.group(1)) if match else None


def row_to_task(raw, sheet_row):
    row = pad_row(raw, 20)
    return {
        "sheet_row": sheet_row,
        "task_id": str(row[COL["task_id"]] or "").strip(),
        "period": digits(row[COL["period"]]),
        "lesson": str(row[COL["lesson"]] or "").strip(),
        "title": str(row[COL["title"]] or "").strip(),
        "lecturer": str(row[COL["lecturer"]] or "").strip(),
        "asr": str(row[COL["asr"]] or "").strip(),
        "zh_review": str(row[COL["zh_review"]] or "").strip(),
    }


def _english_overlap_key(token: str):
    return re.sub(r"^[^a-z0-9]+|[^a-z0-9]+$", "", str(token or "").lower())


def _english_leading_overlap_count(previous_text: str, next_text: str):
    previous = re.sub(r"\s+", " ", str(previous_text or "")).strip().split()
    next_tokens = re.sub(r"\s+", " ", str(next_text or "")).strip().split()
    maximum = min(len(previous), len(next_tokens), 40)

    for size in range(maximum, 2, -1):
        left = [_english_overlap_key(x) for x in previous[-size:]]
        right = [_english_overlap_key(x) for x in next_tokens[:size]]
        if not all(left) or not all(right):
            continue
        phrase = " ".join(left)
        if len(phrase) < 12:
            continue
        if left == right:
            return size
    return 0


def _trim_english_leading_overlap(previous_text: str, next_text: str):
    text = re.sub(r"\s+", " ", str(next_text or "")).strip()
    if not text:
        return ""
    tokens = text.split()
    overlap = _english_leading_overlap_count(previous_text, text)
    if overlap:
        return " ".join(tokens[overlap:]).strip()
    return text


def _merge_english_rolling_parts(parts):
    merged = ""
    for part in parts or []:
        cleaned = _trim_english_leading_overlap(merged, part)
        if not cleaned:
            continue
        merged = (merged + " " + cleaned).strip()
    return re.sub(r"\s+([,.;:!?])", r"\1", merged).strip()


def attach_english_cc(review_cache_path: Path, english_cc_path: Path | None):
    payload = json.loads(Path(review_cache_path).read_text(encoding="utf-8"))
    review_segments = payload.get("segments") or []

    cc_segments = []
    cc_language = ""
    if english_cc_path and Path(english_cc_path).exists():
        try:
            cc_payload = json.loads(
                Path(english_cc_path).read_text(encoding="utf-8")
            )
            cc_segments = cc_payload.get("segments") or []
            cc_language = str(cc_payload.get("language") or "en")
        except Exception as exc:
            print(
                f"[CC ALIGN] English CC 讀取失敗：{type(exc).__name__}: {exc}",
                flush=True,
            )

    english_history = ""
    for item in review_segments:
        start = float(item.get("start") or 0)
        end = float(item.get("end") or start)
        matched = []
        seen = set()

        for cue in cc_segments:
            cue_start = float(cue.get("start") or 0)
            cue_end = float(cue.get("end") or cue_start)
            if cue_end <= start or cue_start >= end:
                continue
            text = re.sub(
                r"\s+",
                " ",
                str(cue.get("text") or ""),
            ).strip()
            if text and text not in seen:
                seen.add(text)
                matched.append(text)

        merged_matched = _merge_english_rolling_parts(matched)
        source_en = _trim_english_leading_overlap(
            english_history,
            merged_matched,
        )
        if source_en:
            english_history = _merge_english_rolling_parts(
                [english_history, source_en]
            )

        item["source_en"] = source_en
        item["en_text"] = source_en
        item["en_confirmed"] = False

    payload["version"] = max(5, int(payload.get("version") or 0))
    payload["english_cc_available"] = bool(cc_segments)
    payload["english_cc_language"] = cc_language or "en"
    payload["english_cc_source"] = (
        "youtube_auto_generated" if cc_segments else ""
    )

    Path(review_cache_path).write_text(
        json.dumps(payload, ensure_ascii=False),
        encoding="utf-8",
    )
    print(
        f"[CC ALIGN] English CC={'有' if cc_segments else '無'}；"
        f"已對齊到 {len(review_segments)} 個中文 segments。",
        flush=True,
    )


def update_status(sheets, row, status, note):
    update_cells(
        sheets,
        SPREADSHEET_ID,
        {
            f"任務佇列!I{row}": status,
            f"任務佇列!S{row}": now_text(),
            f"任務佇列!T{row}": note[:450],
        },
    )


def main():
    # Local-model imports belong only to the actual Chinese polish job.
    from polish import polish_segments
    from runner import get_glossary_terms, resolve_lesson_folders
    parser = argparse.ArgumentParser()
    parser.add_argument("--period", type=int, default=None)
    parser.add_argument("--task-id", default=None)
    parser.add_argument("--max-tasks", type=int, default=1)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    print("=" * 72)
    print("打開心靈的鎖匙｜AI 中文校稿")
    print(f"Model: {POLISH_MODEL}")
    print("=" * 72)

    drive, sheets = build_google_services()
    glossary = get_glossary_terms(sheets)
    rows = read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)

    tasks = []
    for index, raw in enumerate(rows, start=2):
        task = row_to_task(raw, index)
        if not task["task_id"] or task["period"] is None or not task["lesson"]:
            continue
        if args.period is not None and task["period"] != args.period:
            continue
        if args.task_id and task["task_id"] != args.task_id:
            continue
        tasks.append(task)

    if not tasks:
        message = ("找不到任務：" + str(args.task_id)) if args.task_id else "沒有符合條件的任務。"
        print("[ERROR] " + message)
        if args.task_id:
            raise RuntimeError(message)
        return 0

    processed = 0
    failed = 0
    for task in tasks:
        if processed >= args.max_tasks:
            break

        print("")
        print("-" * 72)
        print(f"[TASK] {task['task_id']} / 第{task['period']}期 / {task['lesson']}")

        run_id = new_run_id(task["task_id"], "polish")

        if task["zh_review"] == "完成" and not args.force:
            print("[POLISH] 已完成；如要重跑請加 --force")
            mark_done(
                task["task_id"],
                "polish",
                sheets=sheets,
                run_id=run_id,
                message="AI 中文校稿先前已完成，本次略過",
            )
            processed += 1
            continue

        mark_running(
            task["task_id"],
            "polish",
            sheets=sheets,
            run_id=run_id,
            message="AI 中文校稿執行中",
            progress=0,
        )

        try:
            if task["asr"] != "完成":
                raise RuntimeError("ASR 尚未完成，不能進行 AI 校稿。")

            update_status(
                sheets,
                task["sheet_row"],
                "處理中",
                "AI 中文校稿中：專有名詞、同音錯字、標點與斷句",
            )

            folders = resolve_lesson_folders(
                drive,
                sheets,
                task["period"],
                task["lesson"],
            )
            source = find_file(drive, folders["transcript"], "segments.json")
            if not source:
                raise RuntimeError("Google Drive 找不到 segments.json")

            workdir = Path("/kaggle/working/translate-system-polish") / task["task_id"]
            workdir.mkdir(parents=True, exist_ok=True)
            segments_path = workdir / "segments.json"
            download_drive_file(drive, source["id"], segments_path)

            english_cc_path = None
            english_cc = find_file(
                drive,
                folders["source"],
                "youtube.en.json",
            )
            if english_cc:
                english_cc_path = workdir / "youtube.en.json"
                download_drive_file(
                    drive,
                    english_cc["id"],
                    english_cc_path,
                )

            result = polish_segments(
                segments_json_path=segments_path,
                output_dir=workdir / "output",
                model_name=POLISH_MODEL,
                glossary_terms=glossary,
                chunk_size=12,
                second_pass=False,
            )
            attach_english_cc(
                result["review_cache"],
                english_cc_path,
            )

            upload_or_replace_file(
                drive,
                folders["transcript"],
                result["txt"],
                "zh-TW.polished.txt",
                display_name=formal_drive_name(task, "zh-TW.polished.txt"),
            )
            upload_or_replace_file(
                drive,
                folders["transcript"],
                result["srt"],
                "zh-TW.polished.srt",
                display_name=formal_drive_name(task, "zh-TW.polished.srt"),
            )
            upload_or_replace_file(
                drive,
                folders["transcript"],
                result["readable"],
                "zh-TW.readable.txt",
                display_name=formal_drive_name(task, "zh-TW.readable.txt"),
            )
            upload_or_replace_file(
                drive,
                folders["transcript"],
                result["report"],
                "polish_report.json",
                display_name=formal_drive_name(task, "polish_report.json"),
            )

            # 人工中文定稿讀取不再走 Drive。
            # 直接把完整校稿資料發佈到固定 GitHub 路徑：
            # studio-review-cache/<task_id>/zh.json
            publish_review_cache(task["task_id"], result["review_cache"])

            preserved_batches = result.get("fallback_batches", 0)
            degraded_note = (
                f"；{preserved_batches}批因AI JSON格式錯誤保留原始逐字稿，"
                "需人工逐段核對"
                if preserved_batches else ""
            )
            update_status(
                sheets,
                task["sheet_row"],
                "完成",
                (
                    f"AI校稿資料已產生；{result['segment_count']}段；"
                    f"修改{result['changed_count']}段；"
                    f"待確認{result['uncertain_count']}處"
                    + degraded_note
                ),
            )
            done_message = (
                f"AI校稿資料已產生：修改 {result['changed_count']} 段；"
                f"待人工確認 {result['uncertain_count']} 處"
                + degraded_note
            )
            print("[DONE] " + done_message)
            mark_done(
                task["task_id"],
                "polish",
                sheets=sheets,
                run_id=run_id,
                message=done_message,
            )
            processed += 1

        except Exception as exc:
            failed += 1
            message = f"{type(exc).__name__}: {exc}"
            print(f"[ERROR] {message}", file=sys.stderr)
            traceback.print_exc()
            update_status(sheets, task["sheet_row"], "錯誤", message)
            mark_error(
                task["task_id"],
                "polish",
                sheets=sheets,
                run_id=run_id,
                exc=exc,
            )
            processed += 1

    print("")
    if failed:
        print(f"AI 中文校稿完成，但有 {failed} 個任務失敗。", file=sys.stderr)
        return 1
    print("AI 中文校稿本次處理完成。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
