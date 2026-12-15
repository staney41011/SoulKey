import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch,Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import modal_client

class Missing(Exception):pass

class CacheReuse(unittest.TestCase):
    def test_cached_output_does_not_call_gpu(self):
        digest="a"*64
        task="P265-L01"
        prefix="/pilot-output/"+task+"/"+digest
        metadata={"task_id":task,"source_sha256":digest,"model_revision":modal_client.REV}
        files={
            prefix+"/provenance.json":json.dumps(metadata).encode(),
            prefix+"/segments.json":json.dumps({"duration":120,"segments":[{"start":0,"end":10,"text":"原稿"}]}).encode(),
            prefix+"/zh-TW.txt":b"transcript",
            prefix+"/zh-TW.transcript.txt":b"transcript",
            prefix+"/zh-TW.srt":b"subtitle",
        }
        volume=Mock()
        volume.read_file.side_effect=lambda path:[files[path]]
        module=types.ModuleType("modal")
        module.Volume=Mock()
        module.Volume.from_name.return_value=volume
        module.Function=Mock()
        error_module=types.ModuleType("modal.exception")
        error_module.NotFoundError=Missing
        with tempfile.TemporaryDirectory() as d,patch.dict(sys.modules,{"modal":module,"modal.exception":error_module}),patch.object(modal_client,"validate_input",return_value=(120,digest)),patch.object(modal_client,"check_budget"):
            result=modal_client.stage_and_transcribe(task,Path(d)/"unused.wav",[],Path(d)/"out")
            self.assertEqual(result["segments"],1)
            module.Function.from_name.assert_not_called()
            volume.batch_upload.assert_not_called()
    def test_incomplete_cache_stops_before_gpu(self):
        digest="a"*64
        task="P265-L01"
        volume=Mock()
        volume.read_file.side_effect=Missing()
        volume.listdir.return_value=[object()]
        module=types.ModuleType("modal")
        module.Volume=Mock()
        module.Volume.from_name.return_value=volume
        module.Function=Mock()
        error_module=types.ModuleType("modal.exception")
        error_module.NotFoundError=Missing
        with tempfile.TemporaryDirectory() as d,patch.dict(sys.modules,{"modal":module,"modal.exception":error_module}),patch.object(modal_client,"validate_input",return_value=(120,digest)),patch.object(modal_client,"check_budget"):
            with self.assertRaisesRegex(RuntimeError,"incomplete_pilot_output_protected"):
                modal_client.stage_and_transcribe(task,Path(d)/"unused.wav",[],Path(d)/"out")
            module.Function.from_name.assert_not_called()
            volume.batch_upload.assert_not_called()

    def test_recovery_cache_isolated_and_provenance_checked(self):
        digest="b"*64
        task="P266-L04"
        prefix="/repair-output-v1/"+task+"/"+digest
        metadata={"task_id":task,"source_sha256":digest,"model_revision":modal_client.REV,"profile":"independent-v1"}
        files={prefix+"/provenance.json":json.dumps(metadata).encode(),
               prefix+"/segments.json":json.dumps({"duration":120,"segments":[{"start":0,"end":10,"text":"review"}]}).encode(),
               **{prefix+"/"+n:b"verified" for n in ("zh-TW.txt","zh-TW.transcript.txt","zh-TW.srt")}}
        volume=Mock()
        volume.read_file.side_effect=lambda path:[files[path]]
        module=types.ModuleType("modal")
        module.Volume=Mock()
        module.Volume.from_name.return_value=volume
        module.Function=Mock()
        error_module=types.ModuleType("modal.exception")
        error_module.NotFoundError=Missing
        with tempfile.TemporaryDirectory() as d,patch.dict(sys.modules,{"modal":module,"modal.exception":error_module}),patch.object(modal_client,"validate_input",return_value=(120,digest)),patch.object(modal_client,"check_budget"):
            result=modal_client.stage_and_transcribe(task,Path(d)/"unused.wav",[],Path(d)/"out",profile="independent-v1")
            self.assertEqual(result["segments"],1)
            module.Function.from_name.assert_not_called()
            metadata["profile"]="primary"
            files[prefix+"/provenance.json"]=json.dumps(metadata).encode()
            with self.assertRaisesRegex(RuntimeError,"modal_provenance_mismatch"):
                modal_client.stage_and_transcribe(task,Path(d)/"unused.wav",[],Path(d)/"bad",profile="independent-v1")
