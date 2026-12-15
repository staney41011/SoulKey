import sys
import unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/"translation-system"))
from zh_source_quality import validate_coverage

class P265ApiSource(unittest.TestCase):
    def test_complete(self):
        data=[{"start":n,"end":n+20,"text":"source text segment with distinct content and number "+str(n)} for n in range(0,120,20)]
        self.assertEqual(validate_coverage(data,120)["covered_seconds"],120)
    def test_short_and_repeat_rejected(self):
        for data in ([{"start":0,"end":5,"text":"short"}],
                     [{"start":n,"end":n+20,"text":"same repeated text many times"} for n in range(0,120,20)]):
            with self.assertRaises(RuntimeError): validate_coverage(data,120)
    def test_route_no_cpu_asr(self):
        workflow=(ROOT/".github/workflows/kaggle_web_job.yml").read_text(encoding="utf-8")
        worker=(ROOT/"translation-system/web_job_worker.py").read_text(encoding="utf-8")
        self.assertIn("!(inputs.stage == 'zh' && vars.SOULKEY_MODAL_ENABLED == 'true' && vars.SOULKEY_CPU_WORKER_ENABLED != 'false')",workflow)
        self.assertIn("soulkey-modal-primary-zh",workflow)
        self.assertNotIn("startsWith(inputs.task_id, 'P265-L')",workflow)
        self.assertIn("from modal_client import valid_task_id",worker)
        self.assertIn("if valid_task_id(args.task_id):",worker)
        self.assertNotIn('authorized_audio_asr.py',worker)
