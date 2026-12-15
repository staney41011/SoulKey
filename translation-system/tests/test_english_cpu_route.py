import ast
import subprocess
import pathlib
import unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
class EnglishCpuRoute(unittest.TestCase):
    def test_cpu_queue_and_exclusion(self):
        y=(ROOT/".github/workflows/kaggle_web_job.yml").read_text(encoding="utf-8")
        self.assertIn("format('soulkey-github-en-{0}', inputs.task_id)",y)
        self.assertIn("inputs.stage != 'en' && inputs.stage != 'multi'",y)
        self.assertIn("inputs.stage == 'en' || inputs.stage == 'multi'",y)
    def test_lightweight_imports(self):
        for name in ("cc_runner.py","polish_runner.py"):
            mod=ast.parse((ROOT/"translation-system"/name).read_text(encoding="utf-8"))
            imports=[n.module for n in mod.body if isinstance(n,ast.ImportFrom)]
            self.assertNotIn("runner",imports)
            self.assertNotIn("polish",imports)
    def test_cc_fallback_is_restricted(self):
        cc=(ROOT/"translation-system/cc_runner.py").read_text(encoding="utf-8")
        w=(ROOT/"translation-system/web_job_worker.py").read_text(encoding="utf-8")
        self.assertIn("return 42",cc)
        self.assertIn('if cmd and args.stage == "en" and args.lang == "cc-refresh":',w)
        self.assertIn('if exc.returncode != 42:',w)
        branch=w.split("        if cmd and args.stage == \"en\" and args.lang == \"cc-refresh\":",1)[1].split("        if cmd:",1)[0]
        self.assertIn("if not cc_obtained:",branch)
        self.assertIn("請重新抓取或手動選擇 AI 英文草稿",branch)
        self.assertNotIn("gemini_text_production_runner.py",branch)
        self.assertNotIn("GEMINI_API_KEY",branch.split("if not cc_obtained:",1)[1])
        self.assertIn('refreshed = fetch_runtime(args.bridge_url, args.runtime_nonce)',w)
        self.assertIn('verify_asr_source_revision()',w)
    def test_cc_attempts_fail_closed(self):
        mod=ast.parse((ROOT/"translation-system/web_job_worker.py").read_text(encoding="utf-8"))
        fn=next(n for n in mod.body if isinstance(n,ast.FunctionDef) and n.name=="run_english_cc_attempts")
        env={"subprocess":subprocess}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),"<test>","exec"),env)
        calls=[]
        def run(cmd):
            calls.append(cmd[-1])
            if cmd[-1]=="--transcript-only":
                raise subprocess.CalledProcessError(42,cmd)
        self.assertTrue(env["run_english_cc_attempts"](["cc"],run,lambda:calls.append("prep"),lambda:calls.append("auth")))
        self.assertEqual(calls,["--transcript-only","auth","prep","auth","cc"])
        calls.clear()
        def bad(cmd):
            raise subprocess.CalledProcessError(1,cmd)
        with self.assertRaises(subprocess.CalledProcessError):
            env["run_english_cc_attempts"](["cc"],bad,lambda:calls.append("prep"),lambda:calls.append("auth"))
        self.assertEqual(calls,[])
if __name__=="__main__": unittest.main()
