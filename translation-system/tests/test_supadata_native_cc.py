import sys
import json
import io
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest.mock import Mock,patch
import types
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from supadata_native_cc import *

def payload():
    return {"lang":"en","availableLangs":["en"],"content":[
        {"lang":"en","offset":i*10000,"duration":10000,"text":"The source caption is preserved."}
        for i in range(12)]}

class Response(io.BytesIO):
    def getcode(self): return 200

class NativeCCTest(unittest.TestCase):
    def test_native_only_request(self):
        opener=Mock(return_value=Response(json.dumps(payload()).encode()))
        data=fetch_native_english("https://youtu.be/4UKZH-C0Cq4?si=x",120,"test-key",opener)
        self.assertEqual(data["segment_count"],12)
        self.assertEqual(data["segments"][1],{"start":10.0,"end":20.0,"text":"The source caption is preserved."})
        req=opener.call_args.args[0]
        self.assertEqual(urllib.parse.parse_qs(urllib.parse.urlsplit(req.full_url).query),
             {"url":["https://www.youtube.com/watch?v=4UKZH-C0Cq4"],"lang":["en"],"text":["false"],"mode":["native"]})
        self.assertEqual(data["qa"]["covered_seconds"],120)
        self.assertEqual(opener.call_count,1)
    def test_metadata_independent_duration_and_identity(self):
        meta={"id":"4UKZH-C0Cq4","platform":"youtube","type":"video","media":{"duration":1832}}
        opener=Mock(return_value=Response(json.dumps(meta).encode()))
        self.assertEqual(fetch_video_duration("https://youtu.be/4UKZH-C0Cq4","key",opener),1832)
        meta["id"]="opp0r819AMo"
        with self.assertRaisesRegex(NativeCCError,"identity_mismatch"):
            fetch_video_duration("https://youtu.be/4UKZH-C0Cq4","key",Mock(return_value=Response(json.dumps(meta).encode())))
    def test_invalid_url_no_request(self):
        for url in ["https://evil.example/4UKZH-C0Cq4","https://example.com/video.mp4",
                    "https://youtube.com.evil.example/watch?v=4UKZH-C0Cq4","http://youtu.be/4UKZH-C0Cq4"]:
            opener=Mock()
            with self.assertRaises(NativeCCError): fetch_native_english(url,120,"key",opener)
            opener.assert_not_called()
    def test_no_key_no_request(self):
        opener=Mock()
        with self.assertRaisesRegex(NativeCCError,"key_missing"):
            fetch_native_english("https://youtu.be/4UKZH-C0Cq4",120,"",opener)
        opener.assert_not_called()
    def test_failure_no_retry(self):
        for status in (206,202,401,403,404,429,503):
            opener=Mock(side_effect=urllib.error.HTTPError("https://api.supadata.ai",status,"SECRET",{},None))
            with self.assertRaisesRegex(NativeCCError,"supadata_http_"+str(status)):
                fetch_native_english("https://youtu.be/4UKZH-C0Cq4",120,"key",opener)
            opener.assert_called_once()
    def test_reject_incorrect_or_partial_response(self):
        for mutate in (lambda d:d.update(lang="zh"),lambda d:d.update(content=[]),
            lambda d:d.update(content=d["content"][:2]),lambda d:d["content"][0].update(duration=0),
            lambda d:d["content"][0].update(offset=float("nan")),
            lambda d:d["content"][3].update(lang="zh"),lambda d:d["content"][3].update(text=""),
            lambda d:d["content"][3].update(offset=0)):
            d=payload();mutate(d)
            with self.assertRaises(NativeCCError): normalize_response(d,"4UKZH-C0Cq4",120)
    def test_reject_async_or_partial_http(self):
        for status in (202,206):
            class Partial(Response):
                def getcode(self): return status
            opener=Mock(return_value=Partial(b'{"jobId":"unexpected"}'))
            with self.assertRaisesRegex(NativeCCError,"supadata_http_"+str(status)):
                fetch_native_english("https://youtu.be/4UKZH-C0Cq4",120,"key",opener)
            opener.assert_called_once()

class HandoffTests(unittest.TestCase):
    def setUp(self):
        import supadata_cc_handoff as handoff
        self.handoff=handoff
        self.task={"task_id":"P265-L01","youtube_url":"https://youtu.be/4UKZH-C0Cq4"}
        self.folders={"source":"src","transcript":"zh","translation":"en"}
        self.final={"segments":[{"id":i,"start":i*10,"end":(i+1)*10,"text":"中文"} for i in range(12)]}
        self.raw={"task_id":"P265-L01","quality":{"video_id":"4UKZH-C0Cq4","duration_seconds":120}}
        self.saved={("zh","zh-TW.final.json"):self.final,("zh","segments.json"):self.raw}
        self.modules={}
        def mockmod(name,**attrs):
            m=types.ModuleType(name)
            for k,v in attrs.items(): setattr(m,k,v)
            self.modules[name]=m
        def read(drive,folder,name,tmp):
            return self.saved.get((folder,name))
        def exists(drive,folder,name):
            return {"id":"file"} if (folder,name) in self.saved else None
        def create(drive,folder,path,name):
            if (folder,name) in self.saved: raise RuntimeError("overwrite")
            self.saved[(folder,name)]=json.loads(Path(path).read_text(encoding="utf8"))
        self.create=Mock(side_effect=create)
        mockmod("google_io",find_file=Mock(side_effect=exists),download_drive_file=Mock())
        mockmod("source_revision",_read_json=Mock(side_effect=read))
        mockmod("source_video_duration",verified_original_duration=Mock(return_value=(120,"mock")))
        mockmod("authorized_audio_asr",create_once=self.create)
        mockmod("youtube_io",write_cc_readable_files_from_json=Mock())
        guard=patch.dict(sys.modules,self.modules)
        guard.start()
        self.addCleanup(guard.stop)
    def test_write_only_verified_caption_then_reuse(self):
        valid=normalize_response(payload(),"4UKZH-C0Cq4",120)
        with patch.object(self.handoff,"fetch_native_english",return_value=valid) as fetch:
            qa,matched,total=self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock())
            self.assertEqual((matched,total),(12,12))
            self.assertEqual(qa["segment_count"],12)
            self.assertEqual(self.saved[("src","youtube.en.json")],valid)
            self.create.assert_called_once()
            self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock())
            fetch.assert_called_once()
            self.create.assert_called_once()
    def test_cross_source_only_with_matching_metadata(self):
        self.task["course_uid"]="SKC-000051"
        url="https://youtu.be/opp0r819AMo"
        valid=normalize_response(payload(),"opp0r819AMo",120)
        with patch.object(self.handoff,"fetch_video_duration",return_value=120) as meta,patch.object(self.handoff,"fetch_native_english",return_value=valid) as fetch:
            self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock(),cc_url=url)
            meta.assert_called_once_with(url);fetch.assert_called_once_with(url,120)
            stored=self.saved[("src","youtube.en.json")]
            self.assertEqual(stored["playback_video_id"],"4UKZH-C0Cq4")
            self.assertEqual(stored["video_id"],"opp0r819AMo")
            self.assertEqual(stored["alignment_status"],"cross_source_manual_review_required")
            self.assertFalse(stored["content_equivalence_verified"])
    def test_cross_source_mismatch_no_write(self):
        with patch.object(self.handoff,"fetch_video_duration",return_value=180),patch.object(self.handoff,"fetch_native_english") as fetch:
            with self.assertRaisesRegex(NativeCCError,"duration_mismatch"):
                self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock(),cc_url="https://youtu.be/opp0r819AMo")
            fetch.assert_not_called();self.create.assert_not_called()
    def test_http403_or_503_or_partial_no_write(self):
        for failure in ("supadata_http_403","supadata_http_503","caption_incomplete_or_timeline_mismatch"):
            with patch.object(self.handoff,"fetch_native_english",side_effect=NativeCCError(failure)):
                with self.assertRaisesRegex(NativeCCError,failure):
                    self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock())
                self.create.assert_not_called()
    def test_protect_existing_draft(self):
        self.saved[("en","en.review.draft.json")]={"segments":[{"text":"human"}]}
        with patch.object(self.handoff,"fetch_native_english") as fetch:
            with self.assertRaisesRegex(NativeCCError,"existing_english_manuscript_protected"):
                self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock())
            fetch.assert_not_called()
            self.create.assert_not_called()
    def test_source_mismatch_no_request(self):
        self.raw["quality"]["video_id"]="different"
        with patch.object(self.handoff,"fetch_native_english") as fetch:
            with self.assertRaisesRegex(NativeCCError,"source_video_not_verified"):
                self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock())
            fetch.assert_not_called()
            self.create.assert_not_called()
    def test_changed_authorization_no_write(self):
        valid=normalize_response(payload(),"4UKZH-C0Cq4",120)
        with patch.object(self.handoff,"fetch_native_english",return_value=valid):
            with self.assertRaisesRegex(RuntimeError,"revoked"):
                self.handoff.prepare_native_cc(None,None,self.task,self.folders,Mock(side_effect=[None,RuntimeError("revoked")]))
            self.create.assert_not_called()
class RegistryTests(unittest.TestCase):
    def test_registry_exact_uid_and_playback(self):
        google_io=types.ModuleType("google_io")
        google_io.read_values=Mock()
        with patch.dict(sys.modules,{"google_io":google_io}):
            import cc_source_registry as reg
            from importlib import reload
            reload(reg)
            task={"course_uid":"SKC-000051","youtube_url":"https://youtu.be/opp0r819AMo"}
            row=["SKC-000051","第265期 第1堂","opp0r819AMo","https://youtu.be/4UKZH-C0Cq4?si=x"]
            with patch.object(reg,"read_values",return_value=[reg.HEADERS,row]):
                self.assertEqual(reg.resolve_cc_source(None,task),"https://youtu.be/4UKZH-C0Cq4")
            with patch.object(reg,"read_values",return_value=[reg.HEADERS,row,row]):
                with self.assertRaisesRegex(NativeCCError,"duplicate"):
                    reg.resolve_cc_source(None,task)
            row[2]="4UKZH-C0Cq4"
            with patch.object(reg,"read_values",return_value=[reg.HEADERS,row]):
                with self.assertRaisesRegex(NativeCCError,"playback_changed"):
                    reg.resolve_cc_source(None,task)
            with patch.object(reg,"read_values",side_effect=RuntimeError("403")):
                with self.assertRaisesRegex(RuntimeError,"403"):
                    reg.resolve_cc_source(None,task)

class ProductionRoutingTests(unittest.TestCase):
    def test_all_registered_periods_use_native_cc_route_when_enabled(self):
        root=Path(__file__).resolve().parents[2]
        workflow=(root/".github/workflows/kaggle_web_job.yml").read_text(encoding="utf8")
        for line in workflow.splitlines():
            if "SOULKEY_SUPADATA_ENABLED:" in line or "SUPADATA_API_KEY:" in line:
                self.assertIn("inputs.stage == 'en' && (inputs.lang == 'cc-refresh' || inputs.lang == 'cc-prefetch')",line)
                self.assertIn("vars.SOULKEY_SUPADATA_ENABLED == 'true'",line)
                self.assertNotIn("P265",line)
        self.assertIn("SOULKEY_SUPADATA_ENABLED:",workflow)
        worker=(root/"translation-system/web_job_worker.py").read_text(encoding="utf8")
        self.assertIn('if os.getenv("SOULKEY_SUPADATA_ENABLED","false").lower()=="true":',worker)
        runner=(root/"translation-system/gemini_text_production_runner.py").read_text(encoding="utf8")
        self.assertNotIn('message=f"Gemini {args.stage} 執行中"',runner)
        self.assertIn('DEFAULT_TEXT_MODEL + "）處理中',runner)

if __name__=="__main__": unittest.main()
