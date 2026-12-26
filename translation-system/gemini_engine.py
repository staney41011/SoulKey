import base64
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from translation_text_safety import has_spoken_content


GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
DEFAULT_TEXT_MODEL = os.getenv("SOULKEY_TEXT_MODEL", "gemma-4-26b-a4b-it")
DEFAULT_TTS_MODEL = os.getenv("GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts")
DEFAULT_VIDEO_MODEL = os.getenv("GEMINI_VIDEO_MODEL", "gemini-3.8-flash")

LANGUAGE_NAMES = {
    "en": "English",
    "th": "Thai",
    "es": "Spanish",
    "id": "Indonesian",
    "vi": "Vietnamese",
    "hi": "Hindi",
    "ta": "Tamil",
    "ja": "Japanese",
    "ko": "Korean",
    "km": "Khmer",
    "bn": "Bengali",
    "ne": "Nepali",
    "lo": "Lao",
    "my": "Burmese",
    "it": "Italian",
    "pt": "Portuguese (Brazil)",
}

TARGET_SCRIPT_PATTERNS = {
    "th": re.compile(r"[\u0E00-\u0E7F]"),
    "hi": re.compile(r"[\u0900-\u097F]"),
    "ta": re.compile(r"[\u0B80-\u0BFF]"),
    "ja": re.compile(r"[\u3040-\u30FF]"),
    "ko": re.compile(r"[\uAC00-\uD7AF\u1100-\u11FF]"),
    "km": re.compile(r"[\u1780-\u17FF\u19E0-\u19FF]"),
    "bn": re.compile(r"[\u0980-\u09FF]"),
    "ne": re.compile(r"[\u0900-\u097F]"),
    "lo": re.compile(r"[\u0E80-\u0EFF]"),
    "my": re.compile(r"[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]"),
}

TRANSLATION_SCHEMA = {
    "type": "object",
    "properties": {
        "segments": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "text": {"type": "string"},
                    "notes": {"type": "string"},
                },
                "required": ["id", "text", "notes"],
            },
        }
    },
    "required": ["segments"],
}

QA_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "pass": {"type": "boolean"},
                    "meaning_preserved": {"type": "boolean"},
                    "missing_content": {"type": "boolean"},
                    "added_content": {"type": "boolean"},
                    "wrong_language": {"type": "boolean"},
                    "glossary_violation": {"type": "boolean"},
                    "tts_ready": {"type": "boolean"},
                    "issues": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                    "repair_instruction": {"type": "string"},
                },
                "required": [
                    "id",
                    "pass",
                    "meaning_preserved",
                    "missing_content",
                    "added_content",
                    "wrong_language",
                    "glossary_violation",
                    "tts_ready",
                    "issues",
                    "repair_instruction",
                ],
            },
        }
    },
    "required": ["items"],
}

POLISH_SCHEMA = {
    "type": "object",
    "properties": {
        "segments": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "text": {"type": "string"},
                    "changed": {"type": "boolean"},
                    "notes": {"type": "string"},
                    "term_candidates": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                },
                "required": [
                    "id",
                    "text",
                    "changed",
                    "notes",
                    "term_candidates",
                ],
            },
        }
    },
    "required": ["segments"],
}


class GeminiAPIError(RuntimeError):
    pass


def parse_concatenated_structured_json(content, schema):
    """Recover only unambiguous concatenated segment JSON objects.

    Some Gemma 4 responses contain two top-level JSON objects despite
    responseSchema. Merge distinct segment IDs only when their content does
    not conflict. Malformed/truncated or other schema types still fail closed.
    """
    try:
        return json.loads(content)
    except json.JSONDecodeError as original:
        if "Extra data" not in str(original):
            raise
        required = schema.get("required") or []
        if required != ["segments"]:
            raise
        decoder = json.JSONDecoder()
        remaining = content.strip()
        objects = []
        while remaining:
            if len(objects) >= 8:
                raise original
            value, index = decoder.raw_decode(remaining)
            if not isinstance(value, dict) or not isinstance(value.get("segments"), list):
                raise original
            if set(value) != {"segments"}:
                raise original
            objects.append(value)
            remaining = remaining[index:].strip()
        if len(objects) < 2:
            raise original
        merged = {}
        order = []
        for obj in objects:
            for seg in obj["segments"]:
                if not isinstance(seg, dict):
                    raise original
                key = seg.get("segment_id", seg.get("id"))
                if not isinstance(key, int):
                    raise original
                if key in merged and merged[key] != seg:
                    raise original
                if key not in merged:
                    order.append(key)
                    merged[key] = seg
        if not order:
            raise original
        return {"segments": [merged[key] for key in order]}


@dataclass
class GeminiUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    thought_tokens: int = 0
    total_tokens: int = 0


def _default_transport(url, headers, payload, timeout):
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def _quota_delay(body):
    """Honor a short provider cooldown. Let the checkpoint handle long waits."""
    if re.search(r"per[ _-]*day|daily quota|limit:\s*0\b", body, re.I):
        return None
    match = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', body)
    if not match:
        match = re.search(r"retry in\s+(\d+(?:\.\d+)?)s\b", body, re.I)
    if not match:
        return 65
    delay = float(match.group(1))
    if delay > 120:
        return None
    return max(5, math.ceil(delay) + 2)


class GeminiClient:
    def __init__(
        self,
        api_key=None,
        text_model=DEFAULT_TEXT_MODEL,
        tts_model=DEFAULT_TTS_MODEL,
        transport: Callable | None = None,
        sleeper: Callable | None = None,
        max_attempts=4,
        timeout=120,
    ):
        self.api_key = str(api_key or os.getenv("GEMINI_API_KEY", "")).strip()
        self.text_model = text_model
        self.tts_model = tts_model
        self.transport = transport or _default_transport
        self.sleeper = sleeper or time.sleep
        self.max_attempts = max(1, int(max_attempts))
        self.timeout = int(timeout)

    def require_key(self):
        if not self.api_key:
            raise GeminiAPIError(
                "找不到 GEMINI_API_KEY。Shadow 版不會自動讀取或提交任何 API key。"
            )

    def _request(self, payload, *, url=GEMINI_API_URL):
        if os.getenv("SOULKEY_NO_GOOGLE_AI") == "1":
            raise GeminiAPIError("google_ai_api_disabled")
        self.require_key()
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.api_key,
        }
        last = None

        for attempt in range(1, self.max_attempts + 1):
            try:
                status, raw = self.transport(
                    url,
                    headers,
                    payload,
                    self.timeout,
                )
            except (TimeoutError, urllib.error.URLError) as exc:
                last = f"{type(exc).__name__}: {exc}"
                if attempt >= self.max_attempts:
                    break
                wait = min(2 ** (attempt - 1), 8)
                print(
                    f"[GEMINI] transport timeout/error；{wait}s 後重試 "
                    f"({attempt}/{self.max_attempts})",
                    flush=True,
                )
                self.sleeper(wait)
                continue

            body_text = raw.decode("utf-8", errors="replace")
            if 200 <= int(status) < 300:
                try:
                    return json.loads(body_text)
                except json.JSONDecodeError as exc:
                    raise GeminiAPIError(
                        f"Gemini 回傳不是合法 JSON：{exc}"
                    ) from exc

            last = f"HTTP {status}: {body_text[:800]}"
            retryable = int(status) in {408, 409, 429, 500, 502, 503, 504}
            if not retryable or attempt >= self.max_attempts:
                break

            wait = (_quota_delay(body_text) if int(status) == 429
                    else min(2 ** (attempt - 1), 8))
            if wait is None:
                break
            print(
                f"[GEMINI] {status}；{wait}s 後重試 "
                f"({attempt}/{self.max_attempts})",
                flush=True,
            )
            self.sleeper(wait)

        raise GeminiAPIError(last or "Gemini API request failed")

    @staticmethod
    def _last_content(response, wanted_type):
        found = None
        for step in response.get("steps") or []:
            if step.get("type") != "model_output":
                continue
            for content in step.get("content") or []:
                if content.get("type") == wanted_type:
                    found = content
        return found

    @staticmethod
    def usage(response):
        raw = response.get("usage") or {}
        return GeminiUsage(
            input_tokens=int(raw.get("total_input_tokens") or 0),
            output_tokens=int(raw.get("total_output_tokens") or 0),
            thought_tokens=int(raw.get("total_thought_tokens") or 0),
            total_tokens=int(raw.get("total_tokens") or 0),
        )

    def structured(
        self,
        prompt,
        schema,
        *,
        system_instruction="",
        model=None,
        thinking_level="low",
    ):
        selected_model = model or self.text_model
        if selected_model.startswith("gemma-4-") or selected_model in {
            "gemini-3.5-flash-lite", "gemini-3.8-flash",
        }:
            # Gemma 4 and failover Gemini models share the Developer API
            # generateContent endpoint. No GCP/Vertex AI infrastructure.
            if not re.fullmatch(r"[A-Za-z0-9._-]+", selected_model):
                raise GeminiAPIError("Invalid Gemma 4 model identifier")
            endpoint = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                + selected_model + ":generateContent"
            )
            payload = {
                "contents": [{
                    "role": "user",
                    "parts": [{"text": str(prompt)}],
                }],
                "generationConfig": {
                    "responseMimeType": "application/json",
                    "responseSchema": schema,
                    "thinkingConfig": {
                        "thinkingLevel": (
                            ("high" if thinking_level == "high" else "minimal")
                            if selected_model.startswith("gemma-4-")
                            else ("high" if thinking_level == "high" else "low")
                        ),
                    },
                },
            }
            if selected_model.startswith("gemma-4-"):
                payload["generationConfig"]["temperature"] = 0.1
            if system_instruction:
                payload["systemInstruction"] = {
                    "parts": [{"text": str(system_instruction)}],
                }
            try:
                response = self._request(payload, url=endpoint)
            except GeminiAPIError as exc:
                # Some hosted configurations accept JSON mode but reject
                # responseSchema. Keep the same requested shape in the prompt
                # and fail closed on invalid/unparseable output below.
                message = str(exc).lower()
                if not (
                    "http 400" in message
                    and ("schema" in message or "responsemime" in message)
                ):
                    raise
                payload["generationConfig"].pop("responseSchema")
                payload["contents"][0]["parts"][0]["text"] += (
                    "\nReturn ONLY a complete JSON object matching this schema:\n"
                    + json.dumps(schema, ensure_ascii=False)
                )
                response = self._request(payload, url=endpoint)

            candidates = response.get("candidates") or []
            first = candidates[0] if candidates else {}
            parts = (first.get("content") or {}).get("parts") or []
            content_text = "".join(
                str(part.get("text") or "")
                for part in parts
                if not part.get("thought")
            ).strip()
            if not content_text:
                raise GeminiAPIError(
                    "Gemma 4 Structured Output empty: "
                    + str(first.get("finishReason") or "no candidate")
                )
            if content_text.startswith("```"):
                content_text = re.sub(
                    r"^\s*```(?:json)?\s*|\s*```\s*$",
                    "", content_text, flags=re.IGNORECASE,
                ).strip()
            try:
                parsed = parse_concatenated_structured_json(
                    content_text, schema
                )
            except (json.JSONDecodeError, ValueError) as exc:
                raise GeminiAPIError(
                    f"Gemma 4 Structured Output invalid JSON: {exc}"
                ) from exc
            if not isinstance(parsed, dict):
                raise GeminiAPIError(
                    "Gemma 4 Structured Output must be a JSON object"
                )
            usage = response.get("usageMetadata") or {}
            return parsed, GeminiUsage(
                input_tokens=int(usage.get("promptTokenCount") or 0),
                output_tokens=int(usage.get("candidatesTokenCount") or 0),
                thought_tokens=int(usage.get("thoughtsTokenCount") or 0),
                total_tokens=int(usage.get("totalTokenCount") or 0),
            )

        # Legacy Gemini Interactions API remains only for distinct
        # video/TTS operations; translation defaults to Gemma 4 above.
        payload = {
            "model": selected_model,
            "input": str(prompt),
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": schema,
            },
            "generation_config": {
                "thinking_level": thinking_level,
            },
        }
        if system_instruction:
            payload["system_instruction"] = str(system_instruction)

        response = self._request(payload)
        content = self._last_content(response, "text")
        if not content or not str(content.get("text") or "").strip():
            raise GeminiAPIError("Gemini Structured Output 沒有文字輸出")

        try:
            parsed = json.loads(content["text"])
        except json.JSONDecodeError as exc:
            raise GeminiAPIError(
                f"Gemini Structured Output 無法解析：{exc}"
            ) from exc

        return parsed, self.usage(response)

    def structured_video(
        self,
        youtube_url,
        prompt,
        schema,
        *,
        model=None,
        thinking_level="low",
        processing=None,
    ):
        """Structured Gemini response over a public YouTube URL.

        Used only as a content-understanding/transcription engine. Whether a
        real YouTube caption track exists is still determined by YouTube I/O,
        not inferred by Gemini.
        """
        video = {
            "type": "video",
            "uri": str(youtube_url),
        }
        if processing:
            video["processing"] = str(processing)

        payload = {
            "model": model or DEFAULT_VIDEO_MODEL,
            "input": [
                video,
                {"type": "text", "text": str(prompt)},
            ],
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": schema,
            },
            "generation_config": {
                "thinking_level": thinking_level,
                "max_output_tokens": 32768,
            },
        }

        response = self._request(payload)
        usage = self.usage(response)
        status = str(response.get("status") or "")
        print("[GEMINI VIDEO RESPONSE] status="+(status or "unspecified")+
              " output_tokens="+str(usage.output_tokens)+
              " thought_tokens="+str(usage.thought_tokens),flush=True)
        if status and status != "completed":
            raise GeminiAPIError("Gemini Video Structured Output status="+status)
        # The response can contain several text parts in the final model output.
        # Never salvage a truncated JSON or fabricate missing transcript segments.
        parts = []
        for step in response.get("steps") or []:
            if step.get("type") == "model_output":
                current = [str(x.get("text") or "") for x in step.get("content") or []
                           if x.get("type") == "text"]
                if current:
                    parts = current
        if not parts or not any(x.strip() for x in parts):
            raise GeminiAPIError("Gemini Video Structured Output empty")
        try:
            parsed = json.loads(parts[-1])
        except json.JSONDecodeError as first:
            try:
                if len(parts) == 1:
                    raise first
                parsed = json.loads("".join(parts))
            except json.JSONDecodeError as exc:
                raise GeminiAPIError("Gemini Video Structured Output invalid JSON: "+str(exc)) from exc
        return parsed, usage

    def tts(
        self,
        text,
        *,
        voice="Kore",
        style="calm, clear, natural teaching narration",
        model=None,
    ):
        payload = {
            "model": model or self.tts_model,
            "input": [{
                "type": "user_input",
                "content": [{
                    "type": "text",
                    "text": str(text),
                    "annotations": [{
                        "type": "speech_metadata",
                        "style": str(style),
                    }],
                }],
            }],
            "response_format": {
                "type": "audio",
                "mime_type": "audio/wav",
            },
            "generation_config": {
                "speech_config": [{"voice": str(voice)}],
            },
        }
        response = self._request(payload)
        content = self._last_content(response, "audio")
        if not content or not content.get("data"):
            raise GeminiAPIError("Gemini TTS 沒有 audio output")
        try:
            audio = base64.b64decode(content["data"])
        except Exception as exc:
            raise GeminiAPIError("Gemini TTS base64 解碼失敗") from exc
        if not audio.startswith(b"RIFF"):
            raise GeminiAPIError("Gemini TTS 回傳不是完整 WAV")
        return audio, str(content.get("mime_type") or "audio/wav"), self.usage(response)


def normalize_segments(payload):
    rows = payload.get("segments") if isinstance(payload, dict) else payload
    out = []
    for idx, item in enumerate(rows or []):
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        out.append({
            "id": int(item.get("id", idx)),
            "start": float(item.get("start", 0) or 0),
            "end": float(item.get("end", 0) or 0),
            "text": text,
        })
    if not out:
        raise ValueError("沒有可處理的 segments")
    return out


def parse_glossary_rows(rows):
    result = []
    for raw in rows or []:
        row = list(raw) + [""] * max(0, 21 - len(raw))
        zh = str(row[0] or "").strip()
        if not zh:
            continue
        note = str(row[9] or "").strip()
        alias_line = re.search(r"(?:^|\n)別名：([^\n]*)", note)
        aliases = [x.strip() for x in re.split(r"[,，、；;]", alias_line.group(1))
                   if len(x.strip()) >= 2][:20] if alias_line else []
        result.append({
            "zh": zh,
            "aliases": aliases,
            "category": str(row[1] or "").strip(),
            "description": str(row[2] or "").strip(),
            "en": str(row[3] or "").strip(),
            "th": str(row[4] or "").strip(),
            "es": str(row[5] or "").strip(),
            "id": str(row[6] or "").strip(),
            "vi": str(row[7] or "").strip(),
            "hi": str(row[10] or "").strip(),
            "ta": str(row[11] or "").strip(),
            "ja": str(row[12] or "").strip(),
            "ko": str(row[13] or "").strip(),
            "km": str(row[14] or "").strip(),
            "bn": str(row[15] or "").strip(),
            "ne": str(row[16] or "").strip(),
            "lo": str(row[17] or "").strip(),
            "my": str(row[18] or "").strip(),
            "it": str(row[19] or "").strip(),
            "pt": str(row[20] or "").strip(),
            "locked": str(row[8] or "").strip().lower()
                in {"true", "1", "yes", "y", "是"},
            "note": str(row[9] or "").strip(),
        })
    return result


def relevant_glossary(glossary, source_text, target_code, limit=80):
    haystack = str(source_text or "").lower()
    scored = []
    for item in glossary:
        zh = str(item.get("zh") or "")
        en = str(item.get("en") or "")
        target = str(item.get(target_code) or "")
        score = 0
        if zh and zh.lower() in haystack:
            score += 4
        if en and en.lower() in haystack:
            score += 4
        # Confirmed contextual aliases are evidence for proofreading only;
        # they are never global replacements or triggers for foreign-language QA.
        if target_code is None and any(a.lower() in haystack for a in item.get("aliases", [])):
            score += 3
        if score:
            if item.get("locked"):
                score += 1
            scored.append((score, item, target))
    scored.sort(key=lambda x: -x[0])
    return [x[1] for x in scored[:limit]]


def glossary_prompt(items, target_code=None):
    lines = []
    for item in items:
        lock = "LOCKED" if item.get("locked") else "preferred"
        if target_code:
            target = str(item.get(target_code) or "").strip()
            source = str(item.get("en") or item.get("zh") or "").strip()
            if target:
                lines.append(f"- {source} => {target} [{lock}]")
            else:
                lines.append(
                    f"- {item.get('zh','')} / {item.get('en','')} [{lock}]"
                    " (target translation not stored yet; preserve concept consistently)"
                )
        else:
            lines.append(
                f"- {item.get('zh','')} [{lock}]"
                + (f"｜{item.get('description','')}" if item.get("description") else "")
                + (f"｜常見英文：{item.get('en','')}" if item.get("en") else "")
                + ("｜可能誤辨／別名（須依語境判斷，不可無條件替換）：" + "、".join(item["aliases"])
                   if item.get("aliases") else "")
            )
    return "\n".join(lines) or "(no matching glossary entries)"


def validate_returned_ids(source_batch, returned, key):
    expected = [int(x["id"]) for x in source_batch]
    got = [int(x.get("id")) for x in returned or [] if "id" in x]
    if sorted(expected) != sorted(got):
        raise GeminiAPIError(
            f"{key} segment id 不完整：expected={expected}, got={got}"
        )


def local_language_issue(text, source, target_code):
    text = str(text or "").strip()
    source = str(source or "").strip()
    if not text:
        return "empty_translation"
    # A real English sentence must never turn into only "." or punctuation.
    # Genuine source punctuation-only fragments may remain structurally
    # neutral in Gemini checkpoints, and are omitted on final publication.
    if has_spoken_content(source) and not has_spoken_content(text):
        return "translation_has_no_spoken_content"
    if text == source and len(source) >= 20:
        return "source_text_copied"

    # Structural subtitle fragments such as "7.", "2026", timestamps, or
    # punctuation are language-neutral. Requiring target-language script for
    # them creates an impossible QA loop even when the translation is exactly
    # correct.
    if not re.search(r"[A-Za-z]", source):
        return ""

    pattern = TARGET_SCRIPT_PATTERNS.get(target_code)
    if pattern:
        target_chars = len(pattern.findall(text))
        latin = len(re.findall(r"[A-Za-z]", text))

        # A standalone romanized proper name (for example "Qianxian") may
        # legitimately stay in Latin script in any translated language. Do not force
        # the model to invent filler words just to satisfy a script counter.
        source_core = source.strip(" .,:;!?()[]{}")
        text_core = text.strip(" .,:;!?()[]{}")
        standalone_romanized_name = (
            bool(re.fullmatch(r"[A-Z][A-Za-z'’\-]{1,40}", source_core))
            and text_core.casefold() == source_core.casefold()
        )

        if target_chars < 4 and not standalone_romanized_name:
            return "missing_target_script"
        if latin > 20 and target_chars / max(1, target_chars + latin) < 0.65:
            return "target_script_ratio_too_low"
    return ""


def translate_and_qa(
    client: GeminiClient,
    source_segments,
    target_code,
    glossary_rows=None,
    chunk_size=12,
    repair_attempts=2,
):
    if target_code not in LANGUAGE_NAMES or target_code == "en":
        raise ValueError("Shadow 多語翻譯目前僅接受非英文目標語言")

    source_segments = normalize_segments(source_segments)
    glossary = parse_glossary_rows(glossary_rows)
    target_language = LANGUAGE_NAMES[target_code]
    translated = []
    qa_items = []
    total_usage = GeminiUsage()

    system = (
        "You are the production translation engine for a religious education course. "
        "Translate from approved English Final only. Preserve every idea, number, name, "
        "example and logical relationship. Never summarize or add doctrine. "
        "LOCKED glossary mappings are mandatory. Output only the requested schema."
    )

    for offset in range(0, len(source_segments), chunk_size):
        batch = source_segments[offset:offset + chunk_size]
        batch_text = "\n".join(x["text"] for x in batch)
        terms = relevant_glossary(glossary, batch_text, target_code)
        prompt = (
            f"Target language: {target_language} ({target_code})\n"
            f"Glossary:\n{glossary_prompt(terms, target_code)}\n\n"
            "Translate every segment. Keep each id exactly and do not merge/reorder.\n"
            + json.dumps(
                [{"id": x["id"], "text": x["text"]} for x in batch],
                ensure_ascii=False,
            )
        )
        parsed, usage = client.structured(
            prompt,
            TRANSLATION_SCHEMA,
            system_instruction=system,
            thinking_level="low",
        )
        returned = parsed.get("segments") or []
        validate_returned_ids(batch, returned, "translation")
        by_id = {int(x["id"]): x for x in returned}
        total_usage.input_tokens += usage.input_tokens
        total_usage.output_tokens += usage.output_tokens
        total_usage.thought_tokens += usage.thought_tokens
        total_usage.total_tokens += usage.total_tokens

        candidate_batch = []
        for src in batch:
            row = by_id[src["id"]]
            candidate_batch.append({
                "id": src["id"],
                "start": src["start"],
                "end": src["end"],
                "source_text": src["text"],
                "text": str(row["text"]).strip(),
                "notes": str(row.get("notes") or "").strip(),
            })

        qa_prompt = (
            f"Target language: {target_language}.\n"
            "Audit each translation against its English source. A pass requires: complete "
            "meaning, no invented content, correct target language, glossary compliance, "
            "and text suitable for direct TTS. Be strict but do not fail proper nouns merely "
            "because they remain in Latin script.\nGlossary:\n"
            f"{glossary_prompt(terms, target_code)}\n\nPAIRS:\n"
            + json.dumps([
                {
                    "id": x["id"],
                    "source": x["source_text"],
                    "translation": x["text"],
                }
                for x in candidate_batch
            ], ensure_ascii=False)
        )
        qa, qa_usage = client.structured(
            qa_prompt,
            QA_SCHEMA,
            system_instruction="You are an exacting bilingual translation QA engine.",
            thinking_level="low",
        )
        qa_returned = qa.get("items") or []
        validate_returned_ids(batch, qa_returned, "qa")
        qa_by_id = {int(x["id"]): x for x in qa_returned}
        total_usage.input_tokens += qa_usage.input_tokens
        total_usage.output_tokens += qa_usage.output_tokens
        total_usage.thought_tokens += qa_usage.thought_tokens
        total_usage.total_tokens += qa_usage.total_tokens

        for item in candidate_batch:
            verdict = qa_by_id[item["id"]]
            local_issue = local_language_issue(
                item["text"], item["source_text"], target_code
            )
            passed = (
                bool(verdict.get("pass"))
                and bool(verdict.get("tts_ready"))
                and not local_issue
            )
            last_issue = local_issue or "; ".join(verdict.get("issues") or [])
            repairs_used = 0

            for repair_no in range(1, int(repair_attempts) + 1):
                if passed:
                    break
                repair_prompt = (
                    f"Repair this translation into {target_language}.\n"
                    f"QA problem: {last_issue or verdict.get('repair_instruction','')}\n"
                    f"Glossary:\n{glossary_prompt(terms, target_code)}\n"
                    "Return exactly this one segment id. Do not explain.\n"
                    + json.dumps({
                        "id": item["id"],
                        "source": item["source_text"],
                        "current_translation": item["text"],
                    }, ensure_ascii=False)
                )
                repairs_used = repair_no
                repaired, rep_usage = client.structured(
                    repair_prompt,
                    TRANSLATION_SCHEMA,
                    system_instruction=(
                        f"You are a strict {target_language} translation repair engine. "
                        "Write the main body in the target language."
                    ),
                    thinking_level="low",
                )
                rep_rows = repaired.get("segments") or []
                validate_returned_ids([item], rep_rows, "repair")
                item["text"] = str(rep_rows[0]["text"]).strip()
                total_usage.input_tokens += rep_usage.input_tokens
                total_usage.output_tokens += rep_usage.output_tokens
                total_usage.thought_tokens += rep_usage.thought_tokens
                total_usage.total_tokens += rep_usage.total_tokens

                local_issue = local_language_issue(
                    item["text"], item["source_text"], target_code
                )
                single_qa_prompt = (
                    f"Target language: {target_language}. Audit this pair.\n"
                    + json.dumps({
                        "id": item["id"],
                        "source": item["source_text"],
                        "translation": item["text"],
                    }, ensure_ascii=False)
                )
                check, check_usage = client.structured(
                    single_qa_prompt,
                    QA_SCHEMA,
                    system_instruction="Return strict translation QA only.",
                    thinking_level="low",
                )
                check_rows = check.get("items") or []
                validate_returned_ids([item], check_rows, "repair-qa")
                verdict = check_rows[0]
                total_usage.input_tokens += check_usage.input_tokens
                total_usage.output_tokens += check_usage.output_tokens
                total_usage.thought_tokens += check_usage.thought_tokens
                total_usage.total_tokens += check_usage.total_tokens
                passed = (
                    bool(verdict.get("pass"))
                    and bool(verdict.get("tts_ready"))
                    and not local_issue
                )
                last_issue = local_issue or "; ".join(verdict.get("issues") or [])

            item["qa_pass"] = passed
            item["qa_issues"] = [] if passed else (
                [last_issue] if last_issue else list(verdict.get("issues") or [])
            )
            item["repair_attempts"] = repairs_used
            translated.append(item)
            qa_items.append({
                "id": item["id"],
                "pass": passed,
                "issues": item["qa_issues"],
            })

    return {
        "engine": "gemma4" if client.text_model.startswith("gemma-4-") else "gemini",
        "model": client.text_model,
        "target_code": target_code,
        "target_language": target_language,
        "segments": translated,
        "qa": qa_items,
        "qa_pass_count": sum(1 for x in qa_items if x["pass"]),
        "qa_fail_count": sum(1 for x in qa_items if not x["pass"]),
        "usage": total_usage.__dict__,
    }


def semantic_polish_zh(
    client: GeminiClient,
    source_segments,
    glossary_rows=None,
    chunk_size=12,
):
    source_segments = normalize_segments(source_segments)
    glossary = parse_glossary_rows(glossary_rows)
    out = []
    total_usage = GeminiUsage()

    system = (
        "你是「打開心靈的鎖匙」繁體中文第二層語意校稿器。"
        "只修正明顯 ASR 同音錯字、專有名詞、斷句與會改變原意的錯誤。"
        "不可文學改寫、不可摘要、不可增加教義。LOCKED 詞不可改寫。"
        "若疑似出現資料庫沒有的新專有詞，只放入 term_candidates，不可自行鎖定。"
    )

    if len({x["id"] for x in source_segments})!=len(source_segments):
        raise GeminiAPIError("zh-semantic-polish duplicate source ids")
    qa_attempts=[]
    max_extra_requests=max(8,min(48,2*((len(source_segments)+chunk_size-1)//chunk_size)))
    extra_requests=0

    def request_polish_batch(batch, retry=False):
        nonlocal extra_requests
        if retry:
            extra_requests+=1
            if extra_requests>max_extra_requests:
                raise GeminiAPIError("zh-semantic-polish structural retry budget exhausted")
        batch_text = "\n".join(x["text"] for x in batch)
        terms = relevant_glossary(glossary, batch_text, None)
        prompt = (
            "相關專有名詞庫：\n"
            f"{glossary_prompt(terms)}\n\n"
            "逐段校稿並保留 id，不合併、不刪除、不重新排序。\n"
            + ("前次格式不符。每個 id 僅出現一次，逐一核對原始編號。\n" if retry else "")
            + json.dumps(
                [{"id": x["id"], "text": x["text"]} for x in batch],
                ensure_ascii=False,
            )
        )
        try:
            parsed, usage = client.structured(
                prompt, POLISH_SCHEMA, system_instruction=system,
                thinking_level="medium",
            )
        except GeminiAPIError as exc:
            # Do not transform auth, quota, server failures into split requests.
            if "Structured Output" not in str(exc):
                raise
            return None,"structured_output"
        total_usage.input_tokens += usage.input_tokens
        total_usage.output_tokens += usage.output_tokens
        total_usage.thought_tokens += usage.thought_tokens
        total_usage.total_tokens += usage.total_tokens
        returned=parsed.get("segments") if isinstance(parsed,dict) else None
        if not isinstance(returned,list):
            return None,"invalid_segment_array"
        expected=[x["id"] for x in batch]
        got=[]
        for row in returned:
            if (not isinstance(row,dict) or type(row.get("id")) is not int
                    or not isinstance(row.get("text"),str) or not row["text"].strip()
                    or not isinstance(row.get("term_candidates"),list)
                    or type(row.get("changed")) is not bool
                    or not isinstance(row.get("notes"),str)):
                return None,"invalid_segment_row"
            if not all(isinstance(x,str) for x in row["term_candidates"]):
                return None,"invalid_term_candidates"
            got.append(row["id"])
        if sorted(expected)!=sorted(got):
            return None,"missing_or_duplicate_ids"
        source_by_id={x["id"]:x for x in batch}
        if any(has_spoken_content(source_by_id[row["id"]]["text"])
               and not has_spoken_content(row["text"]) for row in returned):
            return None,"missing_spoken_content"
        return returned,""

    def checked_batch(batch, nested=False):
        returned,issue=request_polish_batch(batch,retry=nested)
        if returned is not None:
            return returned
        qa_attempts.append({"ids":[x["id"] for x in batch],"issue":issue,"action":"retry"})
        returned,issue=request_polish_batch(batch,retry=True)
        if returned is not None:
            return returned
        if len(batch)==1:
            raise GeminiAPIError("zh-semantic-polish unrepaired segment "+str(batch[0]["id"])+": "+issue)
        qa_attempts.append({"ids":[x["id"] for x in batch],"issue":issue,"action":"split"})
        middle=len(batch)//2
        return checked_batch(batch[:middle],True)+checked_batch(batch[middle:],True)

    for offset in range(0, len(source_segments), chunk_size):
        batch = source_segments[offset:offset + chunk_size]
        returned=checked_batch(batch)
        validate_returned_ids(batch,returned,"zh-semantic-polish")
        by_id={int(x["id"]):x for x in returned}

        for src in batch:
            row = by_id[src["id"]]
            polished_text = str(row["text"]).strip()
            notes = str(row.get("notes") or "").strip()
            changed = bool(row.get("changed"))

            required_locked = [
                item["zh"]
                for item in glossary
                if item.get("locked")
                and item.get("zh")
                and item["zh"] in src["text"]
            ]
            missing_locked = [
                term for term in required_locked
                if term not in polished_text
            ]
            if missing_locked:
                polished_text = src["text"]
                changed = False
                guard_note = (
                    "locked_term_guard:"
                    + ",".join(missing_locked)
                )
                notes = (notes + "；" + guard_note).strip("；")

            out.append({
                "id": src["id"],
                "start": src["start"],
                "end": src["end"],
                "source_text": src["text"],
                "text": polished_text,
                "changed": changed,
                "notes": notes,
                "term_candidates": [
                    str(x).strip()
                    for x in (row.get("term_candidates") or [])
                    if str(x).strip()
                ],
            })

    return {
        "engine": "gemma4" if client.text_model.startswith("gemma-4-") else "gemini",
        "model": client.text_model,
        "segments": out,
        "changed_count": sum(1 for x in out if x["changed"]),
        "term_candidates": sorted({
            term for x in out for term in x["term_candidates"]
        }),
        "usage": total_usage.__dict__,
        "structural_qa": {"version":"polish-qa-v1","extra_requests":extra_requests,
                          "repairs":qa_attempts,"ids_verified":True},
    }


def save_json(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return path
