import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

class ModalRouteTest(unittest.TestCase):
    def test_enable_guard(self):
        from modal_source_adapter import modal_enabled
        with patch.dict(os.environ,{"SOULKEY_MODAL_ENABLED":"0"}):
            self.assertFalse(modal_enabled("P265-L01"))
        with patch.dict(os.environ,{"SOULKEY_MODAL_ENABLED":"1"}):
            self.assertTrue(modal_enabled("P265-L01"))
            for task in ("P266-L03","P266-L04","P267-L01","P999-L12","P264-L01"):
                self.assertTrue(modal_enabled(task))
            for task in ("P0-L01","P266-L00","P266-L01/../P265-L01","not-a-task"):
                self.assertFalse(modal_enabled(task))
    def test_verified_clean_checkpoint_skips_model_and_full_decode(self):
        from modal_source_adapter import cpu_verified
        from speech_coverage import METHOD
        raw=[{"start":0,"end":60,"text":"A"*100},{"start":60,"end":120,"text":"B"*100}]
        proof={"method":METHOD,"sample_rate":16000,"sample_count":120*16000,
               "task_id":"P268-L01","source_sha256":"a"*64,"intervals":[[0,120*16000]]}
        with patch("modal_client.validate_input",return_value=(120,"a"*64)):
            with patch("modal_source_adapter.load_cpu_asr",side_effect=AssertionError("no model reloading")) as load:
                rows,q=cpu_verified(None,"P268-L01","fake","registered_drive_file",None,[],
                    cached={"raw":raw,"vad_proof":proof,"mode":"github_cpu_int8"})
                self.assertEqual(len(rows),2)
                self.assertEqual(q["speech_coverage"],1.0)
                self.assertEqual(q["asr_profile"],"github_cpu_int8")
                load.assert_not_called()
    def test_credentials_fail_closed(self):
        from modal_source_adapter import transcribe_verified
        with patch.dict(os.environ,{"SOULKEY_MODAL_ENABLED":"1","MODAL_TOKEN_ID":"","MODAL_TOKEN_SECRET":""}):
            with self.assertRaisesRegex(RuntimeError,"modal_credentials_not_configured"):
                transcribe_verified(None,{},{"task_id":"P265-L01"},1832,[])
    def test_source_missing_stops_before_gpu(self):
        from modal_source_adapter import transcribe_verified,SourceUnavailable
        with patch.dict(os.environ,{"SOULKEY_MODAL_ENABLED":"1","MODAL_TOKEN_ID":"mock","MODAL_TOKEN_SECRET":"mock"}):
            with patch("modal_source_adapter.acquire",side_effect=RuntimeError("source_audio_required: missing")):
                with patch("modal_source_adapter.stage_and_transcribe") as gpu:
                    with self.assertRaises(SourceUnavailable):
                        transcribe_verified(None,{"source":"mock"},{"task_id":"P265-L01","youtube_url":"https://youtu.be/opp0r819AMo"},1832,[])
                    gpu.assert_not_called()
