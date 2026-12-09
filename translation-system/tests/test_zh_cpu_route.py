import ast
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

class ChineseCPURoute(unittest.TestCase):
    def test_cpu_route_uses_gemini_and_validates_source(self):
        worker = (ROOT / "translation-system/web_job_worker.py").read_text(encoding="utf-8")
        workflow = (ROOT / ".github/workflows/kaggle_web_job.yml").read_text(encoding="utf-8")
        ast.parse(worker)
        self.assertIn("soulkey-github-zh-{0}", workflow)
        self.assertIn("inputs.stage != 'zh' && inputs.stage != 'en'", workflow)
        self.assertIn("inputs.stage == 'zh' && vars.SOULKEY_ZH_CPU_OVERRIDE == 'true'", workflow)
        self.assertIn("inputs.stage == 'zh' && vars.SOULKEY_ZH_CPU_OVERRIDE != 'true'", workflow)
        self.assertIn("source_backup()", worker)
        self.assertIn("SOULKEY_ZH_API_ONLY", workflow)
        self.assertIn("if zh_api_only:", worker)
        self.assertIn("or zh_api_only", worker)
        self.assertIn('fresh_runtime.get("stage") != "zh"', worker)
        self.assertIn("CPU 路徑不會啟動本地 GPU 校稿", worker)
        self.assertIn("maximum batch GPU session count", workflow)
        self.assertLess(workflow.index("Kaggle launch rejected"), workflow.index('STATUS="$(timeout 45s kaggle kernels status'))
        self.assertLess(workflow.index("Kaggle worker not idle"), workflow.index("kaggle kernels push -p"))
        self.assertIn("QUEUE_STALLED", workflow)
        self.assertIn('$KAGGLE_KERNEL/$VERSION', workflow)
        source = (ROOT / "translation-system/gemini_source_runner.py").read_text(encoding="utf-8")
        self.assertLess(source.index("latest = find_task"), source.index("for key, name in ["))
if __name__ == "__main__":
    unittest.main()
