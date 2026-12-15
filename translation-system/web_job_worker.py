import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path


REQUIRED_BRIDGE_PROTOCOL = 9


MACHINE_STAGES = {
    "zh",
    "metadata",
    "asr",
    "polish",
    "vernacular",
    "en",
    "multi",
    "tts",
    "pilot_tts",
    "sheet_qa",
    "finish",
    "cc",
    "batch",
}


def fetch_runtime(bridge_url: str, nonce: str):
    # Apps Script can occasionally cold-start or take longer than 30 seconds.
    # A transient Bridge timeout must not fail an otherwise valid Kaggle job
    # before YouTube/ASR has even started.
    waits = [0, 5, 15, 30]
    last_exc = None

    for attempt, wait_seconds in enumerate(waits, start=1):
        if wait_seconds:
            print(
                f"[BRIDGE] runtime retry {attempt}/{len(waits)} "
                f"after {wait_seconds}s",
                flush=True,
            )
            time.sleep(wait_seconds)

        query = urllib.parse.urlencode({
            "action": "worker_runtime",
            "nonce": nonce,
            "_t": str(int(time.time())),
        })
        url = bridge_url + ("&" if "?" in bridge_url else "?") + query

        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except Exception as exc:
            last_exc = exc
            print(
                f"[BRIDGE] runtime request {attempt}/{len(waits)} failed: "
                f"{type(exc).__name__}: {exc}",
                flush=True,
            )
            continue

        if not payload.get("ok"):
            # An explicit Bridge rejection (expired/invalid nonce, etc.) is not
            # a transient network condition and should fail immediately.
            raise RuntimeError(
                "SoulKey runtime credential request failed: "
                + str(payload.get("message") or payload.get("error") or payload)
            )

        protocol = int(payload.get("bridge_protocol") or 0)
        if protocol < REQUIRED_BRIDGE_PROTOCOL:
            raise RuntimeError(
                "Apps Script Bridge 版本過舊：live="
                + str(protocol)
                + "，required="
                + str(REQUIRED_BRIDGE_PROTOCOL)
                + "。請重新部署 bridge/apps-script/Code.gs 後再執行。"
            )

        if attempt > 1:
            print("[BRIDGE] runtime credential retry succeeded", flush=True)
        return payload

    raise RuntimeError(
        "SoulKey runtime credential request exhausted retries: "
        + (f"{type(last_exc).__name__}: {last_exc}" if last_exc else "unknown error")
    )


def seed_english_review_cache(bridge_url: str, nonce: str, task_id: str):
    """Fast-publish English/Chinese layout after a CC or AI English stage.

    A cache failure must never mark the successfully uploaded Drive transcript
    as failed. It can be seeded again on the next review opening.
    """
    data = urllib.parse.urlencode({
        "action": "worker_english_cache_seed",
        "nonce": nonce,
        "task_id": task_id,
    }).encode("utf-8")
    try:
        request = urllib.request.Request(bridge_url, data=data, method="POST")
        with urllib.request.urlopen(request, timeout=90) as response:
            result = json.loads(response.read().decode("utf-8"))
        if result.get("ok"):
            print("[EN-ALIGN] 1:1 Chinese Final / English review cache published", flush=True)
        else:
            print("[EN-ALIGN] cache deferred: " +
                  str(result.get("error") or result.get("message") or "unknown"),
                  flush=True)
    except Exception as exc:
        print("[EN-ALIGN] cache deferred: " +
              f"{type(exc).__name__}: {exc}", flush=True)


def report(bridge_url: str, nonce: str, status: str, message: str):
    data = urllib.parse.urlencode({
        "action": "worker_report",
        "nonce": nonce,
        "status": status,
        "message": message[:1200],
    }).encode("utf-8")
    try:
        urllib.request.urlopen(
            urllib.request.Request(bridge_url, data=data, method="POST"),
            timeout=20,
        ).read()
    except Exception as exc:
        print(f"[WEB-WORKER] 狀態回報失敗：{type(exc).__name__}: {exc}")


def run(cmd, cwd=None):
    cmd = list(map(str, cmd))
    if cmd and Path(cmd[0]).name.startswith("python") and "-u" not in cmd[1:2]:
        cmd.insert(1, "-u")
    print("$", " ".join(cmd), flush=True)
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    subprocess.run(cmd, cwd=cwd, env=env, check=True)


def run_english_cc_attempts(cmd, run_fn, prepare_fn, refresh_fn):
    """Only caption absence permits another retrieval route, not a write failure."""
    try:
        run_fn(cmd + ["--transcript-only"])
        return True
    except subprocess.CalledProcessError as exc:
        if exc.returncode != 42:
            raise
    refresh_fn()
    prepare_fn()
    refresh_fn()
    try:
        run_fn(cmd)
        return True
    except subprocess.CalledProcessError as exc:
        if exc.returncode != 42:
            raise
        return False


def run_verified_tts_job(cmd, retry_waits=(10,30),
                         refresh_credentials=None):
    """Fail closed: selected-language Drive MP3 verification is mandatory.

    tts_runner.py --strict-delivery:
      0: every selected language has a verified approved MP3;
      2: at least one language missing (resume just the missing languages);
      3: every language has audio, but >=1 is preview-only pending timing QA.
    Completed voices are skipped from their Drive manifests on subsequent runs.
    """
    for attempt in range(len(retry_waits)+1):
        try:
            if refresh_credentials is not None:
                refresh_credentials()
            run(cmd)
            print("[FINISH:AUDIO-VERIFIED] all selected Drive MP3 files present",
                  flush=True)
            return "done"
        except subprocess.CalledProcessError as exc:
            if exc.returncode==3:
                print("[FINISH:AUDIO-REVIEW] full natural MP3 available; "
                      "one or more languages need timing review",flush=True)
                return "needs_review"
            if attempt==len(retry_waits):
                raise RuntimeError(
                    "One or more selected MP3 files are still missing after "
                    f"{attempt+1} delivery attempts; check per-language "
                    "tts:<lang> status and Drive files"
                ) from exc
            wait_seconds=retry_waits[attempt]
            print("[FINISH:AUDIO-RETRY] incomplete audio delivery, "
                  f"attempt {attempt+2}/{len(retry_waits)+1}; "
                  f"resuming only missing files after {wait_seconds}s",
                  flush=True)
            time.sleep(wait_seconds)
    raise AssertionError("unreachable")


def refresh_worker_drive_credentials(bridge_url,nonce):
    # Google access tokens can expire during translation or 10-language TTS.
    # Each attempt gets a fresh Drive credential; never persist the token.
    fresh=fetch_runtime(bridge_url,nonce)
    token=str(fresh.get("google_access_token") or "").strip()
    if not token:
        raise RuntimeError("Bridge runtime failed to refresh Drive access token")
    os.environ["GOOGLE_ACCESS_TOKEN"]=token
    print("[FINISH:DRIVE] refreshed short-lived Google token",flush=True)


def run_checkpointed_multi(cmd, retry_waits=(15,40), refresh_credentials=None):
    """Resume checkpointed translation, refreshing Google credentials on retry."""
    for attempt in range(len(retry_waits)+1):
        try:
            if attempt and refresh_credentials:
                refresh_credentials()
            run(cmd)
            return
        except subprocess.CalledProcessError as exc:
            # The runner uses exit 75 for daily quota exhaustion.
            # Seconds-long replays cannot reset requests-per-day limits;
            # preserve the checkpoint and return a clear failure instead.
            if exc.returncode in {75, 76}:
                print(
                    "[FINISH:MULTI-PAUSE] translation halted or partially "
                    "completed; keep checkpoints and do not restart "
                    f"(exit={exc.returncode})",
                    flush=True,
                )
                raise
            if attempt==len(retry_waits):
                raise
            delay=retry_waits[attempt]
            print(f"[FINISH:MULTI-RETRY] pass {attempt+2}/"
                  f"{len(retry_waits)+1} after {delay}s; "
                  "resume source-matched Gemini checkpoint",flush=True)
            time.sleep(delay)


def require_gpu_runtime(stage: str):
    """Formal Kaggle jobs must use a real CUDA GPU; never silently fall back to CPU."""
    os.environ["SOULKEY_REQUIRE_GPU"] = "1"
    os.environ.setdefault("CUDA_DEVICE_ORDER", "PCI_BUS_ID")

    print("[GPU] 正式工作要求真實 CUDA GPU；開始硬體檢查。", flush=True)

    smi = subprocess.run(
        [
            "nvidia-smi",
            "--query-gpu=name,memory.total",
            "--format=csv,noheader",
        ],
        text=True,
        capture_output=True,
    )
    if smi.returncode == 0:
        gpu_lines = [x.strip() for x in smi.stdout.splitlines() if x.strip()]
        print(f"[GPU] nvidia-smi: {gpu_lines}", flush=True)
    else:
        gpu_lines = []
        print(f"[GPU] nvidia-smi 不可用：{smi.stderr.strip()}", flush=True)

    import torch
    import ctranslate2

    torch_ok = bool(torch.cuda.is_available())
    torch_count = int(torch.cuda.device_count()) if torch_ok else 0
    torch_names = [
        torch.cuda.get_device_name(i)
        for i in range(torch_count)
    ] if torch_ok else []

    try:
        ct2_count = int(ctranslate2.get_cuda_device_count())
    except Exception as exc:
        print(
            f"[GPU] CTranslate2 CUDA 偵測失敗：{type(exc).__name__}: {exc}",
            flush=True,
        )
        ct2_count = 0

    print(
        f"[GPU] torch={torch.__version__}; "
        f"torch.cuda.is_available={torch_ok}; "
        f"torch_devices={torch_names}; "
        f"ctranslate2_cuda_devices={ct2_count}",
        flush=True,
    )

    needs_ct2 = stage in {"zh", "metadata", "asr", "batch"}
    needs_torch = stage in {
        "zh", "metadata", "polish", "vernacular", "en", "multi", "tts", "finish", "batch"
    }

    failures = []
    if not gpu_lines:
        failures.append("nvidia-smi 看不到 GPU")
    if needs_ct2 and ct2_count < 1:
        failures.append("CTranslate2 看不到 CUDA GPU")
    if needs_torch and not torch_ok:
        failures.append("PyTorch 看不到 CUDA GPU")

    if failures:
        raise RuntimeError(
            "GPU_REQUIRED_BUT_UNAVAILABLE: "
            + "；".join(failures)
            + "。本次工作直接停止，避免用 CPU 浪費 1~2 小時。"
        )

    print("[GPU] GPU 驗證通過，後續禁止 CPU fallback。", flush=True)


def prepare_asr_runtime():
    root = Path("/kaggle/input")
    matches = []
    if root.exists():
        try:
            matches = list(root.rglob("taiwan-breeze-asr-26/model.bin"))
        except Exception as exc:
            print(f"[ASR-PREFLIGHT] 掃描 /kaggle/input 失敗：{type(exc).__name__}: {exc}", flush=True)

    if matches:
        model_dir = matches[0].parent
        os.environ["ASR_MODEL_PATH"] = str(model_dir)
        print(f"[ASR-PREFLIGHT] 使用永久 ASR 模型：{model_dir}", flush=True)
        return str(model_dir)

    print("[ASR-PREFLIGHT] /kaggle/input 找不到永久 ASR 模型。", flush=True)
    try:
        top = sorted(str(p) for p in root.glob("*"))[:40] if root.exists() else []
        print("[ASR-PREFLIGHT] input roots:", top, flush=True)
    except Exception:
        pass

    # 明確準備到 working，避免 WhisperModel 在載入期間隱式下載造成難以診斷的 Kernel ERROR。
    run([sys.executable, str(Path("/kaggle/working/SoulKey/translation-system/prepare_model.py"))])
    model_dir = Path("/kaggle/working/persistent-model/taiwan-breeze-asr-26")
    if not (model_dir / "model.bin").exists():
        raise RuntimeError("ASR 模型準備完成後仍找不到 model.bin")
    os.environ["ASR_MODEL_PATH"] = str(model_dir)
    print(f"[ASR-PREFLIGHT] 使用本次下載 ASR 模型：{model_dir}", flush=True)
    return str(model_dir)



def preflight_source_lesson_folders(task_ids):
    """Check registered task + full Drive layout *before* spending Kaggle GPU.

    This is read-only: folder creation belongs to Studio / Apps Script Bridge.
    """
    from config import SPREADSHEET_ID, TASK_SHEET_RANGE
    from google_io import build_google_services, read_values
    from lesson_paths import resolve_lesson_folders

    drive, sheets = build_google_services()
    rows = read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
    registered = {
        str(row[0]).strip(): row
        for row in rows if row and str(row[0]).strip()
    }
    for task_id in task_ids:
        row = registered.get(task_id)
        if not row:
            raise RuntimeError(
                f"[PREFLIGHT] {task_id} 未登錄於中央任務佇列；"
                "請先在 SoulKey Studio 儲存課程。"
            )
        try:
            period = int(str(row[1]).strip())
            lesson_label = str(row[2]).strip()
            if not lesson_label:
                raise ValueError("missing lesson number")
            resolve_lesson_folders(drive, sheets, period, lesson_label)
        except (ValueError, TypeError, RuntimeError) as exc:
            raise RuntimeError(
                f"[PREFLIGHT] {task_id} 雲端課程資料夾尚未就緒；"
                f"請先在 SoulKey Studio 建立該期資料夾、"
                f"確認「期數設定」有對應的 Drive URL，"
                f"再啟動 Kaggle。原始錯誤：{exc}"
            ) from exc
        print(f"[PREFLIGHT] {task_id} registered + Drive folders OK", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--task-id", required=True)
    parser.add_argument("--stage", required=True, choices=sorted(MACHINE_STAGES))
    parser.add_argument("--lang", default="")
    parser.add_argument("--langs", default="")
    parser.add_argument("--bridge-url", required=True)
    parser.add_argument("--runtime-nonce", required=True)
    args = parser.parse_args()

    # Kaggle loads the repo at /kaggle/working; GitHub Actions checks it out locally.
    repo = Path(os.environ.get("SOULKEY_REPO_DIR") or "/kaggle/working/SoulKey")
    system_dir = repo / "translation-system"

    try:
        runtime = fetch_runtime(args.bridge_url, args.runtime_nonce)

        if args.stage == "en" and (runtime.get("task_id") != args.task_id or runtime.get("stage") != "en"):
            raise RuntimeError("中央英文任務識別不符，停止執行")
        zh_api_only = args.stage == "zh" and os.getenv("SOULKEY_ZH_API_ONLY") == "1"
        from manual_zh_handoff import manual_only
        skip_zh_ai_polish = manual_only(args.task_id,args.stage,
                                        os.getenv("SOULKEY_ZH_AI_POLISH_ENABLED","false"))
        if args.stage=="zh":
            print("[ZH POLICY] AI polish "+("disabled; manual review" if skip_zh_ai_polish else "enabled"),flush=True)
        if zh_api_only and (runtime.get("task_id") != args.task_id or runtime.get("stage") != "zh"):
            raise RuntimeError("中央中文任務識別不符，停止執行")
        google_token = str(runtime.get("google_access_token") or "").strip()
        if not google_token:
            raise RuntimeError("Bridge 沒有提供 Google access token")

        os.environ["GOOGLE_ACCESS_TOKEN"] = google_token
        os.environ["SOULKEY_BRIDGE_URL"] = args.bridge_url
        os.environ["SOULKEY_RUNTIME_NONCE"] = args.runtime_nonce

        gemini_api_key = str(runtime.get("gemini_api_key") or "").strip()
        needs_gemini = (
            args.stage in {
                "zh", "polish", "vernacular", "en", "multi", "tts", "batch", "sheet_qa"
            }
            or (
                args.stage == "finish"
                and bool(args.langs.strip())
            )
        )
        if gemini_api_key:
            os.environ["GEMINI_API_KEY"] = gemini_api_key
            print("[RUNTIME] Google AI Studio API Key (Gemma 4)：Apps Script 已提供", flush=True)
        elif needs_gemini and not skip_zh_ai_polish and not (
            args.stage == "en" and args.lang == "cc-refresh"
        ):
            raise RuntimeError(
                "Apps Script 尚未設定 GEMINI_API_KEY；"
                "請在 Script Properties 新增後重新部署 Web App。"
            )

        nvidia_api_key = str(runtime.get("nvidia_api_key") or "").strip()
        if nvidia_api_key:
            os.environ["NVIDIA_API_KEY"] = nvidia_api_key
            print(
                "[RUNTIME] NVIDIA API Key：Apps Script 已提供；"
                "僅用於翻譯 QA 第二意見/備援。",
                flush=True,
            )
        else:
            print(
                "[RUNTIME] NVIDIA API Key：未設定；"
                "維持 Gemma 4 API 翻譯 QA，不影響主流程。",
                flush=True,
            )

        cookies = str(runtime.get("youtube_cookies_b64") or "").strip()
        if cookies:
            os.environ["YOUTUBE_COOKIES_B64"] = cookies
            print("[RUNTIME] YouTube Cookies：Apps Script 已提供", flush=True)
        else:
            print(
                "[RUNTIME] YouTube Cookies：未設定；"
                "使用 guest PO token / anonymous clients，必要時再走 Gemini source fallback。",
                flush=True,
            )

        report(
            args.bridge_url,
            args.runtime_nonce,
            "running",
            f"SoulKey Worker 開始執行 {args.stage}",
        )

        if not repo.exists():
            run([
                "git", "clone", "--depth", "1",
                "https://github.com/staney41011/SoulKey.git",
                str(repo),
            ])
        else:
            print("[BOOT] SoulKey 已由 Kaggle bootstrap 同步，略過第二次 git pull。", flush=True)

        gemini_only_stages = {
            "polish", "vernacular", "en", "multi", "sheet_qa"
        }
        finish_needs_audio = (
            args.stage == "finish"
            and bool(args.lang.strip())
        )
        requirements_file = (
            system_dir / "requirements-gemini.txt"
            if (
                (args.stage in gemini_only_stages or args.stage == "tts" or zh_api_only)
            )
            or (
                args.stage == "finish"
                and not finish_needs_audio
            )
            else system_dir / "requirements.txt"
        )
        run([
            sys.executable, "-m", "pip", "install",
            "--disable-pip-version-check", "-q",
            "-r", str(requirements_file),
        ])

        # Fail early on missing period/lesson folders, before GPU/ASR setup.
        if args.stage in {"zh", "asr", "batch"}:
            requested_ids = (
                [x.strip() for x in args.langs.split(",") if x.strip()]
                if args.stage == "batch" and args.langs.strip()
                else [args.task_id]
            )
            preflight_source_lesson_folders(requested_ids)

        def prepare_youtube_runtime():
            print(
                "[YouTube] 準備 Deno + EJS + bgutil Subs POT + WPC runtime。",
                flush=True,
            )
            run([sys.executable, str(system_dir / "setup_js_runtime.py")])
            run([sys.executable, str(system_dir / "prepare_youtube_js.py")])
            run([sys.executable, str(system_dir / "setup_youtube_runtime.py")])
            run([sys.executable, str(system_dir / "setup_wpc_provider.py")])

        def run_taiwan_breeze_asr():
            print(
                "[ASR] Taiwan-Breeze 為正式主 ASR；"
                "使用本地 Kaggle GPU 產生繁中逐字稿。",
                flush=True,
            )
            require_gpu_runtime("asr")
            prepare_youtube_runtime()
            prepare_asr_runtime()
            run([
                sys.executable, str(system_dir / "runner.py"),
                "--task-id", args.task_id,
                "--stage", "asr",
                "--max-tasks", "1",
                "--force-asr",
            ])

        def run_gemini_source_fallback():
            if not gemini_api_key and not zh_api_only:
                raise RuntimeError(
                    "Taiwan-Breeze ASR 失敗，且沒有 GEMINI_API_KEY 可作來源備援。"
                )
            print(
                "[ASR] 驗證來源並依正式路由選擇 Modal GPU 或影片 API。",
                flush=True,
            )
            run([
                sys.executable, str(system_dir / "gemini_source_runner.py"),
                "--task-id", args.task_id,
                "--force",
            ])

        def run_polish_with_local_fallback():
            try:
                run([
                    sys.executable,
                    str(system_dir / "gemini_text_production_runner.py"),
                    "--task-id", args.task_id,
                    "--stage", "polish",
                ])
                return "Gemini"
            except subprocess.CalledProcessError as exc:
                if zh_api_only:
                    raise RuntimeError("Gemini 中文校稿失敗；CPU 路徑不會啟動本地 GPU 校稿") from exc
                print(
                    "[POLISH] Gemini 校稿失敗；"
                    "改用 Kaggle 本地 Qwen3-4B 校稿，不等待 API 額度。"
                    f" 原因={type(exc).__name__}: {exc}",
                    flush=True,
                )
                run([
                    sys.executable,
                    str(system_dir / "polish_runner.py"),
                    "--task-id", args.task_id,
                    "--max-tasks", "1",
                    "--force",
                ])
                return "Qwen3-4B local"

        def verify_asr_source_revision():
            """Require audio provenance before reusing an existing transcript."""
            from config import SPREADSHEET_ID, TASK_SHEET_RANGE
            from google_io import build_google_services, read_values
            from lesson_paths import resolve_lesson_folders
            from source_revision import verify_existing_asr
            from youtube_io import download_audio

            drive, sheets = build_google_services()
            rows = read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
            matching = [row for row in rows if row and str(row[0]).strip() == args.task_id]
            if not matching:
                raise RuntimeError("Control sheet task missing: " + args.task_id)
            row = matching[0]
            url = str(row[4] if len(row) > 4 else "").strip()
            if not url:
                raise RuntimeError("Control sheet task has no YouTube URL")

            folders = resolve_lesson_folders(drive, sheets, int(row[1]), str(row[2]))
            # Registered sources are bound to stable course identity and exact
            # video ID. Do not reuse a manuscript if its registered source changes.
            from modal_client import valid_task_id
            if valid_task_id(args.task_id):
                from tempfile import TemporaryDirectory
                from drive_source_registry import resolve_registered_link, link_fingerprint
                from source_revision import _read_json
                link=resolve_registered_link(sheets,{"course_uid":row[20] if len(row)>20 else "",
                                                    "youtube_url":url})
                with TemporaryDirectory(prefix="soulkey-drive-revision-") as tmp:
                    artifact=_read_json(drive,folders["transcript"],"segments.json",tmp) or {}
                stored=(artifact.get("quality") or {}).get("drive_file_fingerprint","")
                if stored or link:
                    if not stored or not link or stored!=link_fingerprint(link):
                        raise RuntimeError("registered_drive_source_changed; existing manuscript protected")
            prepared = [False]

            def comparison_download(source_url, destination):
                if not prepared[0]:
                    prepare_youtube_runtime()
                    prepared[0] = True
                return download_audio(source_url, destination)

            reusable, reason = verify_existing_asr(
                drive, folders, url,
                Path("/kaggle/working/soulkey-source-verify") / args.task_id,
                comparison_download, task_id=args.task_id,
            )
            print("[SOURCE-REVISION] " + args.task_id +
                  " reusable=" + str(reusable) + " reason=" + reason, flush=True)
            if not reusable:
                raise RuntimeError("Source changed or cannot be verified: " + reason)

        def verify_zh_review_outputs(require_polish=True):
            """Treat success as real only if Drive has nonempty ASR and polish JSON.

            Earlier workers could announce needs_review after runners silently
            skipped a task absent from the sheet, leaving four blank editors.
            """
            from tempfile import TemporaryDirectory
            if str(system_dir) not in sys.path:
                sys.path.insert(0, str(system_dir))
            from config import SPREADSHEET_ID, TASK_SHEET_RANGE
            from google_io import (
                build_google_services, read_values, find_file, download_drive_file,
            )
            from lesson_paths import resolve_lesson_folders
            drive, sheets = build_google_services()
            raw_rows = read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
            matches = [
                row for row in raw_rows
                if row and str(row[0]).strip() == args.task_id
            ]
            if not matches:
                raise RuntimeError(
                    f"中文定稿前置驗收失敗：中央控制表不存在任務 {args.task_id}"
                )
            row = matches[0]
            if len(row) < 5 or not str(row[4]).strip():
                raise RuntimeError(
                    f"中文定稿前置驗收失敗：{args.task_id} 缺少 YouTube 網址"
                )
            folders = resolve_lesson_folders(
                drive, sheets, int(row[1]), str(row[2])
            )
            with TemporaryDirectory(prefix="soulkey-zh-review-qa-") as temp:
                counts = {}
                files_to_check = (
                    ("segments.json", "polish_report.json")
                    if require_polish else ("segments.json",)
                )
                for filename in files_to_check:
                    item = find_file(drive, folders["transcript"], filename)
                    if not item:
                        raise RuntimeError(
                            f"{args.task_id} 尚未產生 01_中文逐字稿/{filename}；"
                            "禁止回報人工定稿已就緒"
                        )
                    local = Path(temp) / filename
                    download_drive_file(drive, item["id"], local)
                    data = json.loads(local.read_text(encoding="utf-8"))
                    segments = data.get("segments") or []
                    nonempty = [
                        row for row in segments
                        if str(row.get("text") or "").strip()
                    ]
                    if not nonempty:
                        raise RuntimeError(
                            f"{args.task_id}/{filename} 不含有效逐字稿；"
                            "禁止回報人工定稿已就緒"
                        )
                    counts[filename] = len(nonempty)
                print(
                    f"[ZH-REVIEW VERIFIED] {args.task_id} "
                    f"ASR={counts['segments.json']} "
                    + (f"polished={counts['polish_report.json']}" if require_polish else "polish=pending"),
                    flush=True,
                )

        # Human-approved English Final does not depend on the Chinese ASR
        # reuse cache. A P261+ English-only TTS job must validate its own
        # English Final, task approval and original-video duration instead.
        english_final_only = (
            args.stage == "tts"
            and [x.strip() for x in args.langs.split(",") if x.strip()] == ["en"]
            and bool(re.fullmatch(r"P(\d+)-L\d+", args.task_id))
            and int(args.task_id.split("-")[0][1:]) >= 261
        )
        if english_final_only:
            from config import SPREADSHEET_ID, TASK_SHEET_RANGE
            from google_io import build_google_services, read_values, find_file
            from lesson_paths import resolve_lesson_folders
            from tts_runner import load_source_duration_limit

            drive, sheets = build_google_services()
            matches = [r for r in read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
                       if r and str(r[0]).strip() == args.task_id]
            if len(matches) != 1 or len(matches[0]) <= 9:
                raise RuntimeError("English TTS task is not uniquely registered")
            task_row = matches[0]
            if str(task_row[9]).strip() != "完成":
                raise RuntimeError("English Final has not been approved")
            folders = resolve_lesson_folders(
                drive, sheets, int(task_row[1]), str(task_row[2]))
            if not find_file(drive, folders["translation"], "en.final.json"):
                raise RuntimeError("English TTS requires human-approved en.final.json")
            source_work = Path("/tmp/soulkey-en-tts-source") / args.task_id
            source_work.mkdir(parents=True, exist_ok=True)
            video_length, evidence = load_source_duration_limit(
                drive, folders["source"], source_work,
                youtube_url=str(task_row[4]).strip())
            if not video_length:
                raise RuntimeError(
                    "Missing original-video runtime for approved English Final")
            print(f"[SOURCE-REVISION:ENGLISH-FINAL] {args.task_id} "
                  f"approved video={video_length:.1f}s basis={evidence}; "
                  "no dependency on legacy Chinese ASR reuse metadata",
                  flush=True)
        elif args.stage in {"polish", "vernacular", "en", "multi", "tts", "finish"} and not (
            args.stage == "en" and args.lang == "cc-refresh"
        ):
            try:
                verify_asr_source_revision()
            except RuntimeError as exc:
                raise RuntimeError(
                    "目前影片來源與中文逐字稿尚未驗證為相同；"
                    "請先重新執行中文定稿（zh）以比對音訊，"
                    "必要時重做 ASR。原人工定稿不會刪除。"
                ) from exc

        if args.stage == "cc":
            prepare_youtube_runtime()
        elif args.stage == "en" and args.lang == "cc-refresh":
            # CC-only jobs use the lightweight caption paths first. A dedicated
            # CPU runner does not need CUDA, Whisper, or the local polish model.
            # The caption downloader can use already provisioned providers.
            print("[CC] Lightweight English caption retrieval", flush=True)

        if args.stage == "cc" and args.lang == "multi-audio":
            langs = ",".join(
                x.strip() for x in args.langs.split(",") if x.strip()
            ) or "all"
            cmd = [
                sys.executable,
                str(system_dir / "youtube_multiaudio_runner.py"),
                "--task-id", args.task_id,
                "--langs", langs,
            ]

        elif args.stage == "zh":
            # URL updates keep the same task ID and Drive folder. Old ASR can
            # only be reused after validating actual source provenance.
            try:
                verify_zh_review_outputs(require_polish=False)
                verify_asr_source_revision()
                print(
                    "[ASR] Drive 既有 segments.json 驗收通過；"
                    "這次沿用原逐字稿，不重跑 ASR。",
                    flush=True,
                )
            except RuntimeError as missing_asr:
                print(f"[ASR] 既有逐字稿缺失：{missing_asr}", flush=True)
                def source_backup():
                    fresh = fetch_runtime(args.bridge_url, args.runtime_nonce)
                    if fresh.get("task_id") != args.task_id or fresh.get("stage") != "zh" or not fresh.get("google_access_token"):
                        raise RuntimeError("Central authorization changed; refuse ASR fallback")
                    os.environ["GOOGLE_ACCESS_TOKEN"] = fresh["google_access_token"]
                    # This lane is an API client only. Never run CPU ASR or
                    # silently submit a GPU job after a provider failure.
                    run_gemini_source_fallback()
                if zh_api_only:
                    source_backup()
                else:
                    try:
                        run_taiwan_breeze_asr()
                    except Exception as exc:
                        print(
                            f"[ASR] Taiwan-Breeze 主流程失敗："
                            f"{type(exc).__name__}: {exc}",
                            flush=True,
                        )
                        # A formal GPU job must not silently move to a slower
                        # CPU or alternate source transcription path.
                        raise

            verify_asr_source_revision()
            fresh_runtime = fetch_runtime(args.bridge_url, args.runtime_nonce)
            if fresh_runtime.get("task_id") != args.task_id or fresh_runtime.get("stage") != "zh":
                raise RuntimeError("中央中文任務已變更，停止校稿")
            if skip_zh_ai_polish:
                from tempfile import TemporaryDirectory
                from config import SPREADSHEET_ID,TASK_SHEET_RANGE
                from google_io import build_google_services,read_values
                from lesson_paths import resolve_lesson_folders
                from manual_zh_handoff import prepare_manual_review
                from modal_client import measure_saved_speech,REV
                from modal_source_adapter import modal_enabled
                def handoff_vad(raw,task_id):
                    q=raw.get("quality") or {}
                    if (raw.get("task_id")!=task_id or raw.get("transcript_source")!="modal_taiwan_breeze"
                            or q.get("model_revision")!=REV):
                        raise RuntimeError("manual_handoff_requires_verified_modal_source")
                    return measure_saved_speech(task_id,q.get("source_sha256"),float(q.get("duration_seconds",0)))
                def authorize_manual_handoff():
                    fresh=fetch_runtime(args.bridge_url,args.runtime_nonce)
                    if fresh.get("task_id")!=args.task_id or fresh.get("stage")!="zh" or not fresh.get("google_access_token"):
                        raise RuntimeError("Central authorization changed; refuse manual handoff")
                    os.environ["GOOGLE_ACCESS_TOKEN"]=fresh["google_access_token"]
                    verify_asr_source_revision()
                authorize_manual_handoff()
                drive,sheets=build_google_services()
                matches=[r for r in read_values(sheets,SPREADSHEET_ID,TASK_SHEET_RANGE)
                         if r and str(r[0]).strip()==args.task_id]
                if len(matches)!=1:
                    raise RuntimeError("manual_handoff_task_not_unique")
                row=matches[0]
                folders=resolve_lesson_folders(drive,sheets,int(row[1]),str(row[2]))
                with TemporaryDirectory(prefix="soulkey-manual-zh-") as temp:
                    draft,created=prepare_manual_review(drive,folders["transcript"],args.task_id,
                                                       temp,authorize_manual_handoff,
                                                       vad_provider=handoff_vad if modal_enabled(args.task_id) else None)
                verify_zh_review_outputs()
                print("[ZH MANUAL HANDOFF] "+str(len(draft["segments"]))+
                      " segments; AI polish bypassed; draft_created="+str(created),flush=True)
                report(args.bridge_url,args.runtime_nonce,"needs_review",
                       "中文逐字稿驗收通過；暫停 AI 校稿，待人工中文定稿")
            else:
                polish_engine = run_polish_with_local_fallback()
                verify_zh_review_outputs()
                report(
                    args.bridge_url,
                    args.runtime_nonce,
                    "needs_review",
                    "中文逐字稿 + " + polish_engine +
                    " 校稿完成，待人工中文定稿",
                )
            cmd = None

        elif args.stage == "metadata":
            cmd = [
                sys.executable, str(system_dir / "runner.py"),
                "--task-id", args.task_id,
                "--stage", "metadata",
                "--max-tasks", "1",
                "--force-metadata",
            ]

        elif args.stage == "asr":
            try:
                run_taiwan_breeze_asr()
            except subprocess.CalledProcessError:
                run_gemini_source_fallback()
            cmd = None

        elif args.stage == "polish":
            run_polish_with_local_fallback()
            cmd = None

        elif args.stage == "vernacular":
            cmd = [
                sys.executable,
                str(system_dir / "gemini_text_production_runner.py"),
                "--task-id", args.task_id,
                "--stage", "vernacular",
            ]

        elif args.stage == "cc":
            cmd = [
                sys.executable, str(system_dir / "cc_runner.py"),
                "--task-id", args.task_id,
            ]

        elif args.stage == "en" and args.lang == "cc-refresh":
            print("[CC] 使用 English review refresh 模式", flush=True)
            cmd = [
                sys.executable, str(system_dir / "cc_runner.py"),
                "--task-id", args.task_id,
                "--refresh-english-review",
            ]

        elif args.stage == "en":
            cmd = [
                sys.executable,
                str(system_dir / "gemini_text_production_runner.py"),
                "--task-id", args.task_id,
                "--stage", "en",
            ]

        elif args.stage == "multi":
            translate_langs = ",".join(
                x.strip() for x in args.langs.split(",") if x.strip()
            )
            if not translate_langs:
                raise RuntimeError("各國語言翻譯沒有指定任何 AI 語言")
            cmd = [
                sys.executable,
                str(system_dir / "gemini_multi_production_runner.py"),
                "--task-id", args.task_id,
                "--langs", translate_langs,
            ]

        elif args.stage == "tts":
            requested_audio_langs = [
                x.strip() for x in args.langs.split(",") if x.strip()
            ]
            langs = ",".join(requested_audio_langs)
            if not langs:
                raise RuntimeError("TTS 沒有指定任何語言")

            # Per-language QA+current-English revision are enforced by tts_runner.
            # Never repeat all Gemma 4 translations before speaking one language.
            print("[TTS] Direct verified language handoff; no full-lesson retranslation",
                  flush=True)
            cmd = [
                sys.executable,
                str(system_dir / "tts_runner.py"),
                "--task-id", args.task_id,
                "--langs", langs,
                "--max-tasks", "1",
                "--smart-fit-pilot",
                "--strict-delivery",
            ]

        elif args.stage == "sheet_qa":
            selected=[x.strip() for x in args.langs.split(",") if x.strip()]
            allowed={"th","es","id","vi","hi","ta","ja","ko","km",
                     "bn","ne","lo","my","it","pt"}
            if not selected or len(selected)>15 or any(x not in allowed for x in selected):
                raise RuntimeError("Sheet QA requires valid requested language codes")
            print("[SHEETS-QA] Independent semantic audit; audio is not blocked by QA",
                  flush=True)
            cmd=[
                sys.executable,str(system_dir/"sheets_quality_runner.py"),
                "--task-id",args.task_id,
                "--langs",",".join(dict.fromkeys(selected)),
                "--max-model-calls",os.getenv("SOULKEY_QA_API_BUDGET","24")
            ]

        elif args.stage == "pilot_tts":
            task_match=re.fullmatch(r"P(\d+)-L(\d+)",args.task_id)
            if not task_match or int(task_match.group(1))<260:
                raise RuntimeError("Sheets-sourced TTS requires a P260+ registered lesson")
            allowed={"th","es","id","vi","hi","ta","ja","ko","km",
                     "bn","ne","lo","my","it","pt"}
            selection=[x.strip() for x in args.langs.split(",") if x.strip()]
            if not selection or len(set(selection))!=len(selection) or any(x not in allowed for x in selection):
                raise RuntimeError("Invalid pilot language selection")
            print("[SHEETS-FORMAL-TTS] user-authorized official audio from Google Sheets; Gemma4 semantic QA not claimed",
                  flush=True)
            cmd=[sys.executable,
                 str(system_dir/"google_sheet_pilot_tts_runner.py"),
                 "--task-id",args.task_id,
                 "--langs",",".join(selection)]

        elif args.stage == "batch":
            task_ids = ",".join(
                x.strip() for x in args.langs.split(",") if x.strip()
            )
            if not task_ids:
                task_ids = args.task_id
            print(
                "[BATCH] 使用 Studio Bridge runtime 執行：" + task_ids,
                flush=True,
            )
            require_gpu_runtime("batch")

            # Batch can reach the audio stage inside this same worker.
            # Prepare YouTube auto-dub discovery before batch execution.
            try:
                prepare_youtube_runtime()
            except Exception as youtube_runtime_exc:
                print(
                    "[YouTube] Batch 音軌 runtime 準備失敗；"
                    "後續仍可使用本地 TTS fallback。原因="
                    f"{type(youtube_runtime_exc).__name__}: "
                    f"{youtube_runtime_exc}",
                    flush=True,
                )

            # The full batch is checkpoint-safe. If one top-level pass exits
            # non-zero (Gemini/TTS/Drive transient issue), restart the batch
            # inside the SAME Kaggle kernel so completed stages are skipped and
            # the user does not need to press Run again.
            batch_cmd = [
                sys.executable,
                str(system_dir / "batch_full_runner.py"),
                "--task-ids", task_ids,
            ]
            batch_retry_waits = [30, 120]
            for batch_attempt in range(1, len(batch_retry_waits) + 2):
                try:
                    print(
                        f"[BATCH AUTO-RESUME] pass {batch_attempt}/"
                        f"{len(batch_retry_waits) + 1}",
                        flush=True,
                    )
                    run(batch_cmd)
                    break
                except subprocess.CalledProcessError:
                    if batch_attempt > len(batch_retry_waits):
                        raise
                    wait_seconds = batch_retry_waits[batch_attempt - 1]
                    print(
                        "[BATCH AUTO-RESUME] batch returned non-zero; "
                        f"wait {wait_seconds}s then resume from checkpoints.",
                        flush=True,
                    )
                    time.sleep(wait_seconds)

            report(
                args.bridge_url,
                args.runtime_nonce,
                "done",
                "批次全流程完成：" + task_ids,
            )
            cmd = None

        elif args.stage == "finish":
            translate_langs = ",".join(
                x.strip() for x in args.langs.split(",") if x.strip()
            )
            audio_langs = ",".join(
                x.strip() for x in args.lang.split(",") if x.strip()
            )

            if translate_langs:
                run_checkpointed_multi([
                    sys.executable,
                    str(system_dir / "gemini_multi_production_runner.py"),
                    "--task-id", args.task_id,
                    "--langs", translate_langs,
                ])

            audio_result="done"
            if audio_langs:
                print(
                    "[FINISH:TTS] Natural TTS v2 使用 CPU + Internet；"
                    "逐語言驗證 Drive MP3；若失敗自動補跑。",
                    flush=True,
                )
                audio_result=run_verified_tts_job([
                    sys.executable,
                    str(system_dir / "tts_runner.py"),
                    "--task-id", args.task_id,
                    "--langs", audio_langs,
                    "--max-tasks", "1",
                    "--smart-fit-pilot",
                    "--strict-delivery",
                ],refresh_credentials=lambda:refresh_worker_drive_credentials(
                    args.bridge_url,args.runtime_nonce
                ))

            if not translate_langs and not audio_langs:
                print("[FINISH] 沒有額外翻譯或音檔；中英 Final 已完成。", flush=True)

            report(
                args.bridge_url,
                args.runtime_nonce,
                "needs_review" if audio_result=="needs_review" else "done",
                ("部分語言超過原片時長；已保留智慧精簡審核報告，未發布超時 MP3"
                 if audio_result=="needs_review"
                 else "所有勾選語言智慧配音 MP3 已通過時長與 Drive 驗證")
                + "；Gemma4翻譯=" + (translate_langs or "無")
                + "；音檔=" + (audio_langs or "無"),
            )
            cmd = None

        if cmd and args.stage=="tts":
            audio_result=run_verified_tts_job(
                cmd,refresh_credentials=lambda:refresh_worker_drive_credentials(
                    args.bridge_url,args.runtime_nonce
                )
            )
            report(
                args.bridge_url,args.runtime_nonce,
                "needs_review" if audio_result=="needs_review" else "done",
                "部分語言未達原片時長要求，未交付超時 MP3；保留精簡報告"
                if audio_result=="needs_review"
                else "所有指定語言智慧配音 MP3 已完成時長與 Drive 驗證",
            )
            cmd=None
        if cmd and args.stage=="multi":
            try:
                run_checkpointed_multi(
                    cmd,
                    refresh_credentials=lambda:refresh_worker_drive_credentials(
                        args.bridge_url, args.runtime_nonce
                    ),
                )
                report(
                    args.bridge_url, args.runtime_nonce, "done",
                    "Gemma 4 multilingual text QA completed; auto TTS handoff ready",
                )
            except subprocess.CalledProcessError as exc:
                if exc.returncode != 76:
                    raise
                print(
                    "[WEB-WORKER:MULTI-NEEDS-REVIEW] Some language QA "
                    "remains pending; other fully verified languages "
                    "were preserved and published",
                    flush=True,
                )
                report(
                    args.bridge_url, args.runtime_nonce, "needs_review",
                    "部分語言暫緩、其餘語言已繼續；詳見各語言 QA 檢查點",
                )
            cmd=None
        sheet_qa_partial=False
        if cmd and args.stage=="sheet_qa":
            try:
                run(cmd)
            except subprocess.CalledProcessError as exc:
                if exc.returncode != 3:
                    raise
                sheet_qa_partial=True
                report(args.bridge_url,args.runtime_nonce,"needs_review",
                       "Sheets risk-based Gemma4 QA saved checkpoint; "
                       "unreviewed/high-risk sections require continuation")
            cmd=None
        if args.stage=="sheet_qa" and not sheet_qa_partial:
            report(args.bridge_url,args.runtime_nonce,"done",
                   "Requested Sheets translations passed risk-based Gemma4 QA; "
                   "publication gate separately checks all languages and audio revisions")
        pilot_partial=False
        if cmd and args.stage=="pilot_tts":
            try:
                run(cmd)
            except subprocess.CalledProcessError as exc:
                if exc.returncode != 3:
                    raise
                pilot_partial=True
                report(args.bridge_url,args.runtime_nonce,"needs_review",
                       "Google Sheets formal audio partly complete; "
                       "timing review or per-language retry required")
            cmd=None
        if cmd and args.stage == "en" and args.lang == "cc-refresh":
            def refresh_cc_runtime():
                refreshed = fetch_runtime(args.bridge_url, args.runtime_nonce)
                if (refreshed.get("task_id") != args.task_id or
                        refreshed.get("stage") != "en" or
                        not refreshed.get("google_access_token")):
                    raise RuntimeError("中央未確認本堂英文任務；停止補抓")
                os.environ["GOOGLE_ACCESS_TOKEN"] = str(refreshed["google_access_token"])
                if refreshed.get("gemini_api_key"):
                    os.environ["GEMINI_API_KEY"] = str(refreshed["gemini_api_key"])

            def prepare_cc_providers():
                # First try the light transcript API. Only a failed retrieval
                # needs the original yt-dlp/PO provider stack.
                try:
                    subprocess.run(
                        [sys.executable, "-u", str(system_dir / "setup_wpc_provider.py")],
                        check=True, timeout=180,
                    )
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
                    print("[CC] Optional provider setup incomplete; trying direct caption paths: "
                          + type(exc).__name__, flush=True)

            if os.getenv("SOULKEY_SUPADATA_ENABLED","false").lower()=="true":
                refresh_cc_runtime()
                run(cmd)
                cmd=None
                cc_obtained=True
            else:
                cc_obtained = run_english_cc_attempts(
                    cmd, run, prepare_cc_providers, refresh_cc_runtime)
            if not cc_obtained:
                # Only the explicit caption-unavailable exit can trigger AI.
                # No fallback on a network/Drive write failure or a killed worker.
                from config import SPREADSHEET_ID, TASK_SHEET_RANGE
                from google_io import build_google_services, read_values, find_file
                from lesson_paths import resolve_lesson_folders
                refreshed = fetch_runtime(args.bridge_url, args.runtime_nonce)
                if (refreshed.get("task_id") != args.task_id or refreshed.get("stage") != "en" or
                        not refreshed.get("google_access_token") or not refreshed.get("gemini_api_key")):
                    raise RuntimeError("中央未確認有效授權；停止 AI 備援")
                os.environ["GOOGLE_ACCESS_TOKEN"] = str(refreshed["google_access_token"])
                os.environ["GEMINI_API_KEY"] = str(refreshed["gemini_api_key"])
                drive, sheets = build_google_services()
                matching = [r for r in read_values(sheets, SPREADSHEET_ID, TASK_SHEET_RANGE)
                            if r and str(r[0]).strip() == args.task_id]
                if len(matching) != 1:
                    raise RuntimeError("中央任務不唯一；停止 AI 備援")
                row = matching[0]
                if len(row) < 9 or str(row[8]).strip() != "完成":
                    raise RuntimeError("尚未完成中文人工定稿；停止 AI 備援")
                folders = resolve_lesson_folders(drive, sheets, int(row[1]), str(row[2]))
                if any(find_file(drive, folders["translation"], name) for name in
                       ("en.final.json", "en.review.draft.json")):
                    raise RuntimeError("已有英文人工修改；保留現有版本，不自動覆寫")
                if not find_file(drive, folders["transcript"], "zh-TW.final.json"):
                    raise RuntimeError("找不到中文人工定稿；停止 AI 備援")
                verify_asr_source_revision()
                report(args.bridge_url, args.runtime_nonce, "running",
                       "本次未取得英文 CC；改用已核對的中文 Final 產生英文 AI 草稿，仍需人工校正")
                run([sys.executable, str(system_dir / "gemini_text_production_runner.py"),
                     "--task-id", args.task_id, "--stage", "en"])
            cmd = None
        if cmd:
            run(cmd)
        if args.stage == "pilot_tts" and not pilot_partial:
            report(args.bridge_url,args.runtime_nonce,"done",
                   "All requested Google Sheets sourced formal audio "
                   "completed and passed Drive technical checks")
        if args.stage in {"en", "cc"}:
            seed_english_review_cache(
                args.bridge_url, args.runtime_nonce, args.task_id
            )
        if args.stage == "en":
            report(args.bridge_url, args.runtime_nonce, "needs_review",
                   "英文校正稿已產生；請人工確認，尚未英文定稿")
        print("[WEB-WORKER] 正式 Stage 執行完成。")

    except Exception as exc:
        message = f"{type(exc).__name__}: {exc}"
        print("[WEB-WORKER ERROR]", message, file=sys.stderr)
        report(args.bridge_url, args.runtime_nonce, "error", message)
        raise

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
