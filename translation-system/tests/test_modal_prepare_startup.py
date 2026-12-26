"""No compute: recreate Modal 1.x standalone CPU module loading boundary."""
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from modal_polish_production import bounded_prepare

SOURCE=Path(__file__).resolve().parents[1]/"modal_polish_compute.py"
STARTUP=r"""
import importlib.util, os, sys, types
# Modal 1.x mounts this standalone module but not sibling GPU dependencies.
# Run under -I -S to keep the repository and site packages out of sys.path.
assert not any(x.endswith('translation-system') for x in sys.path)
modal=types.ModuleType("modal")
class Fluent:
    def __getattr__(self,name): return lambda *a,**kw:self
class App:
    def __init__(self,name): pass
    def function(self,**kwargs): return lambda f:f
modal.App=App
modal.Image=Fluent()
modal.Volume=Fluent()
sys.modules["modal"]=modal
spec=importlib.util.spec_from_file_location("modal_polish_compute",sys.argv[1])
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
assert callable(module.prepare) and callable(module.polish)
assert "modal_polish_contract" not in sys.modules
# In check-only mode even a missing snapshot must not try a download.
hf=types.ModuleType("huggingface_hub")
hf.snapshot_download=lambda **kw: (_ for _ in ()).throw(AssertionError("download prohibited"))
sys.modules["huggingface_hub"]=hf
import tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as d:
    module.MODEL_DIR=Path(d)
    try:
        module.prepare(check_only=True)
    except RuntimeError as exc:
        assert str(exc)=="model_cache_not_ready_readonly_probe"
    else:
        raise AssertionError("empty cache falsely marked ready")
    (module.MODEL_DIR/"config.json").write_text("{}")
    (module.MODEL_DIR/"example.safetensors").write_text("synthetic")
    (module.MODEL_DIR/"_soulkey_ready.json").write_text(module.json.dumps({"model":module.MODEL,"revision":module.REV}))
    assert module.prepare(check_only=True)["ready"] is True
print("CPU_IMPORT_OK")
"""

class PrepareStartup(unittest.TestCase):
    def test_cpu_module_import_without_gpu_siblings(self):
        p=subprocess.run([sys.executable,"-I","-S","-c",STARTUP,str(SOURCE)],
                         capture_output=True,text=True,timeout=15)
        self.assertEqual(p.returncode,0,p.stderr)
        self.assertIn("CPU_IMPORT_OK",p.stdout)
    def test_bounded_wait_cancels_exact_call(self):
        prepare=Mock()
        call=prepare.spawn.return_value
        call.get.side_effect=TimeoutError("startup")
        with self.assertRaisesRegex(RuntimeError,"modal_prepare_wait_timeout"):
            bounded_prepare(prepare,wait_seconds=5)
        prepare.spawn.assert_called_once_with()
        call.get.assert_called_once_with(timeout=5)
        call.cancel.assert_called_once_with()
    def test_cancel_failure_distinguished(self):
        prepare=Mock()
        prepare.spawn.return_value.get.side_effect=TimeoutError()
        prepare.spawn.return_value.cancel.side_effect=OSError()
        with self.assertRaisesRegex(RuntimeError,"modal_prepare_cancel_unconfirmed"):
            bounded_prepare(prepare,wait_seconds=5)
    def test_success_no_cancel(self):
        prepare=Mock()
        prepare.spawn.return_value.get.return_value="ready"
        self.assertEqual(bounded_prepare(prepare,wait_seconds=5),"ready")
        prepare.spawn.return_value.cancel.assert_not_called()
if __name__=="__main__":
    unittest.main()
