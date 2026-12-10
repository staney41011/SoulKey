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
if __name__=="__main__": unittest.main()
