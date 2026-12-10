import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch,Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from manual_zh_handoff import build_manual_draft,manual_only,prepare_manual_review

def source():
    return {"task_id":"P265-L01","transcript_source":"modal_taiwan_breeze",
            "quality":{"duration_seconds":120,"source_sha256":"a"*64,"video_id":"test","model_revision":"model"},
            "segments":[{"id":i,"start":i*10,"end":(i+1)*10,"text":"原始講課內容保留逐字稿文字"+str(i)} for i in range(12)]}

class ManualHandoff(unittest.TestCase):
    def setUp(self):
        # Explicit dependency doubles: CI's pipeline-contract job has no
        # Google SDK and must never connect to Drive in these tests.
        modules={}
        for name,attributes in {
            "source_revision":("_read_json",),
            "google_io":("find_file",),
            "authorized_audio_asr":("create_once",),
        }.items():
            module=types.ModuleType(name)
            for attr in attributes:
                setattr(module,attr,Mock())
            modules[name]=module
        guard=patch.dict(sys.modules,modules)
        guard.start()
        self.addCleanup(guard.stop)
    def test_scope_and_restore(self):
        self.assertTrue(manual_only("P265-L01","zh"))
        self.assertFalse(manual_only("P265-L01","zh","true"))
        self.assertFalse(manual_only("P264-L01","zh"))
        self.assertFalse(manual_only("P265-L01","en"))
    def test_raw_not_claimed_polished_or_final(self):
        raw=source()
        draft=build_manual_draft(raw,"P265-L01")
        self.assertEqual(draft["segments"],raw["segments"])
        self.assertEqual(draft["ai_polish_status"],"skipped")
        self.assertEqual(draft["review_status"],"pending_human_review")
        self.assertEqual(draft["engine"],"none")
    def test_invalid_source_fails(self):
        for mutator in (lambda x:x["segments"][0].update(end=0),
                        lambda x:x["segments"][1].update(id=0),
                        lambda x:x["quality"].pop("source_sha256"),
                        lambda x:x.update(task_id="P265-L02"),
                        lambda x:x["segments"][1].update(text="")):
            raw=source()
            mutator(raw)
            with self.assertRaises(RuntimeError):
                build_manual_draft(raw,"P265-L01")
    def test_create_once_and_verify(self):
        raw=source()
        draft=build_manual_draft(raw,"P265-L01")
        auth=Mock()
        with tempfile.TemporaryDirectory() as d,patch("source_revision._read_json",side_effect=[raw,None,draft]),patch("google_io.find_file",return_value=None),patch("authorized_audio_asr.create_once") as create:
            result,created=prepare_manual_review(None,"folder","P265-L01",d,auth)
            self.assertEqual(result,draft)
            self.assertTrue(created)
            auth.assert_called_once()
            self.assertEqual(create.call_args.args[-1],"polish_report.json")
    def test_preserve_existing_or_final(self):
        raw=source()
        draft=build_manual_draft(raw,"P265-L01")
        auth=Mock()
        with tempfile.TemporaryDirectory() as d,patch("source_revision._read_json",side_effect=[raw,draft]),patch("google_io.find_file",return_value=None),patch("authorized_audio_asr.create_once") as create:
            result,created=prepare_manual_review(None,"folder","P265-L01",d,auth)
            self.assertFalse(created)
            create.assert_not_called()
        with tempfile.TemporaryDirectory() as d,patch("google_io.find_file",return_value={"id":"final"}),patch("authorized_audio_asr.create_once") as create:
            with self.assertRaisesRegex(RuntimeError,"existing_human_final_protected"):
                prepare_manual_review(None,"folder","P265-L01",d,auth)
            create.assert_not_called()
    def test_auth_failure_no_write(self):
        raw=source()
        auth=Mock(side_effect=RuntimeError("403"))
        with tempfile.TemporaryDirectory() as d,patch("source_revision._read_json",side_effect=[raw,None]),patch("google_io.find_file",return_value=None),patch("authorized_audio_asr.create_once") as create:
            with self.assertRaisesRegex(RuntimeError,"403"):
                prepare_manual_review(None,"folder","P265-L01",d,auth)
            create.assert_not_called()
if __name__=="__main__":unittest.main()
