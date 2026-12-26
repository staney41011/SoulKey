import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from modal_polish_contract import MODEL,REVISION,ENGINE,validate_input,verified_report
from modal_polish_resume import digest,identity,load_checkpoint,save_batch,collect
from gemini_engine import GeminiClient,GeminiAPIError
from modal_qa_worker import budgeted_model

class ProductionPolish(unittest.TestCase):
    def setUp(self):
        self.rows=[{"id":i,"start":float(i*2),"end":float(i*2+1),"text":"前賢好"} for i in range(25)]
        self.data={"task_id":"P268-L03","course_uid":"SKC-test","youtube_url":"https://youtu.be/example0000",
                   "source_file_id":"file","source_modified":"2026-12-26T00:00:00Z",
                   "source_audio_sha256":"a"*64,"segments":self.rows,"glossary":[]}
    def result(self):
        return {"task_id":self.data["task_id"],"source_file_id":"file","source_modified":self.data["source_modified"],
                "source_audio_sha256":"a"*64,"model":MODEL,"revision":REVISION,"engine_commit":ENGINE,
                "status":"candidate_pending_verification","source_rows_sha256":digest(self.rows),
                "glossary_rows_sha256":digest([]),"usage":dict.fromkeys(("input_tokens","output_tokens","thought_tokens","total_tokens"),0),
                "structural_qa":[{"ids_verified":True} for _ in range(3)],"changed_count":25,
                "segments":[{**r,"source_text":r["text"],"text":"各位前賢好","changed":True,"notes":"","term_candidates":[]} for r in self.rows]}
    def test_report_only_same_revision(self):
        r=verified_report(self.data,self.result())
        self.assertEqual(r["engine"],"modal_gemma4")
        self.assertEqual(r["ai_polish_status"],"completed")
        self.assertEqual(r["segments"][0]["source_text"],"前賢好")
        bad=self.result();bad["segments"][0]["start"]=1.0
        with self.assertRaisesRegex(RuntimeError,"alignment"):verified_report(self.data,bad)
        bad=self.result();bad["source_rows_sha256"]="stale"
        with self.assertRaisesRegex(ValueError,"revision"):verified_report(self.data,bad)
    def test_impossible_timing_stops_auto_but_is_flagged_for_review(self):
        self.rows[0].update(end=.2,text="異常重複辨識文字"*8)
        with self.assertRaisesRegex(ValueError,"timing_suspect"):validate_input(self.data)
        self.data["mode"]="review_only"
        r=verified_report(self.data,self.result())
        self.assertEqual(r["source_timing_suspects"],[0])
        self.assertEqual(r["ai_polish_status"],"review_only")
    def test_checkpoint_resumes_only_current_revision(self):
        ident=identity(self.data,MODEL,REVISION,ENGINE)
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"checkpoint.json"; state=load_checkpoint(p,ident,self.rows)
            candidate=self.result()
            for off in (0,12,24):
                if off:state=load_checkpoint(p,ident,self.rows)
                batch={"segments":candidate["segments"][off:off+12],"usage":candidate["usage"],"structural_qa":{"ids_verified":True}}
                save_batch(p,state,batch,self.rows[off:off+12],lambda:None)
            self.assertEqual(len(collect(load_checkpoint(p,ident,self.rows))[0]),25)
            with self.assertRaisesRegex(RuntimeError,"identity_mismatch"):
                load_checkpoint(p,identity({**self.data,"source_modified":"updated"},MODEL,REVISION,ENGINE),self.rows)
    def test_google_api_and_unverified_modal_budget_fail_closed(self):
        with patch.dict(os.environ,{"SOULKEY_NO_GOOGLE_AI":"1","SOULKEY_MODAL_ZERO_SPEND_CONFIRMED":""}):
            c=GeminiClient(api_key="fake",transport=lambda *_: self.fail("network must never be called"))
            with self.assertRaisesRegex(GeminiAPIError,"google_ai_api_disabled"):c._request({})
            with patch("modal_qa_worker.free_gemma_batch",side_effect=AssertionError("no Google fallback")):
                with self.assertRaisesRegex(RuntimeError,"modal_budget_guard_stop"):budgeted_model({})

if __name__=="__main__":unittest.main()
