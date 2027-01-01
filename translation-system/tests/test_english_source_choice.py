import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import supadata_native_cc as cc


class Captions(list):
    video_id = "abcdefghijk"
    language_code = "en"


class EnglishTrackTest(unittest.TestCase):
    url = "https://youtu.be/abcdefghijk"

    def setUp(self):
        self.client = Mock()
        self.en = Mock(language_code="en", video_id="abcdefghijk", is_generated=True)
        self.zh = Mock(language_code="zh", video_id="abcdefghijk", is_generated=False)
        self.en.fetch.return_value = Captions([
            SimpleNamespace(text="Exact English caption.", start=i, duration=10)
            for i in range(0, 120, 10)])
        self.client.list.return_value = [self.zh, self.en]

    def test_original_generated_track(self):
        data = cc.fetch_youtube_english(self.url, 120, client=self.client)
        self.assertEqual(data["source"], "youtube_auto_generated")
        self.assertEqual(data["segment_count"], 12)
        self.assertEqual(data["segments"][1]["text"], "Exact English caption.")
        self.zh.translate.assert_not_called()
        self.zh.fetch.assert_not_called()

    def test_prefetch_is_not_duration_or_alignment_approval(self):
        data=cc.fetch_youtube_english(self.url,None,client=self.client)
        self.assertIsNone(data["duration"])
        self.assertFalse(data["qa"]["duration_verified"])
        self.assertFalse(data["qa"]["alignment_verified"])
        self.assertEqual(data["segment_count"],12)
        with self.assertRaises(cc.NativeCCError):
            cc.validate_rows(data["segments"],240)

    def test_manual_first(self):
        manual = Mock(language_code="en", video_id="abcdefghijk", is_generated=False)
        manual.fetch.return_value = self.en.fetch.return_value
        self.client.list.return_value.append(manual)
        self.assertEqual(cc.fetch_youtube_english(self.url, 120, client=self.client)["source"], "youtube_manual")
        self.en.fetch.assert_not_called()

    @patch.dict(os.environ, SOULKEY_SUPADATA_ENABLED="false")
    def test_missing_english_pauses(self):
        self.client.list.return_value = [self.zh]
        with self.assertRaisesRegex(cc.NativeCCError, "unavailable"):
            cc.fetch_youtube_english(self.url, 120, client=self.client)
        self.zh.translate.assert_not_called()

    @patch.dict(os.environ, SOULKEY_SUPADATA_ENABLED="true")
    def test_same_video_native_only(self):
        self.client.list.side_effect = RuntimeError("unavailable")
        with patch.object(cc, "fetch_native_english", side_effect=cc.NativeCCError("absent")) as native:
            with self.assertRaisesRegex(cc.NativeCCError, "absent"):
                cc.fetch_youtube_english(self.url, 120, client=self.client)
            native.assert_called_once_with(self.url, 120)

    def test_reject_other_video_or_incomplete_track(self):
        self.en.fetch.return_value.video_id = "other"
        with self.assertRaisesRegex(cc.NativeCCError, "identity"):
            cc.fetch_youtube_english(self.url, 120, client=self.client)
        self.en.fetch.return_value = Captions(self.en.fetch.return_value[:4])
        with self.assertRaisesRegex(cc.NativeCCError, "incomplete"):
            cc.fetch_youtube_english(self.url, 120, client=self.client)

    def test_translation_requires_chosen_final(self):
        import ast
        source = Path(__file__).resolve().parents[1] / "gemini_text_production_runner.py"
        node = next(n for n in ast.parse(source.read_text("utf8")).body
                    if isinstance(n, ast.FunctionDef) and n.name == "stage_en")
        fetch = Mock(return_value=False)
        scope = {"os": os, "download_json": fetch}
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(source), "exec"), scope)
        folders = {"transcript": "zh", "translation": "tr"}
        with patch.dict(os.environ, SOULKEY_ENGLISH_SOURCE="youtube_cc"):
            with self.assertRaisesRegex(RuntimeError, "translation_not_selected"):
                scope["stage_en"](None, None, None, {}, folders, [], Path("."))
            fetch.assert_not_called()
        with patch.dict(os.environ, SOULKEY_ENGLISH_SOURCE="zh_translate"):
            with self.assertRaisesRegex(RuntimeError, "中文定稿"):
                scope["stage_en"](None, None, None, {}, folders, [], Path("."))
            fetch.assert_called_once_with(None, "zh", "zh-TW.final.json", Path("zh-TW.final.json"))
