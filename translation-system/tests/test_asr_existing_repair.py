import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from asr_existing_repair import candidates,validate_plan,b64,md5,NAMES
from asr_segment_quality import repair
from test_asr_segment_quality import fixture,Audio,Model,DURATION
from zh_source_quality import validate_coverage

class ExistingRepairTest(unittest.TestCase):
    def setUp(self):
        rows,proof=fixture()
        self.task={"task_id":"P268-L01","period":268,"lesson":"1","course_uid":"synthetic",
                   "youtube_url":"https://youtu.be/synthetic00"}
        q=validate_coverage(rows,DURATION,proof)
        q.update(vad_proof=proof,source_sha256=proof["source_sha256"],video_id="synthetic00",model_revision="test")
        self.raw={"task_id":"P268-L01","youtube_url":self.task["youtube_url"],
                  "language":"zh-TW","model":"test","transcript_source":"modal_taiwan_breeze",
                  "segments":rows,"quality":q}
        newrows,newq=repair(rows,DURATION,proof,Audio(),Model(),"",q)
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)
            old=candidates(self.raw,rows,q,p/"old")
            new=candidates(self.raw,newrows,newq,p/"new")
        self.record={"task":self.task,"version":"local-repair-plan-v1","source_hash":proof["source_sha256"],
            "files":{name:{"meta":{"id":name},"before":b64(old[name]),"before_md5":md5(old[name]),
                           "after":b64(new[name]),"after_md5":md5(new[name])} for name in NAMES}}
        self.new=newrows
    def test_valid_plan_preserves_original_and_checks_candidate(self):
        actual=validate_plan(self.record,self.task,self.raw,self.record["source_hash"])
        self.assertEqual(actual["segments"],self.new)
        self.assertEqual(self.raw["segments"][2]["text"],"B"*45+"C"*54)
    def test_wrong_task_or_original_revision_rejected(self):
        for task,raw in (({**self.task,"course_uid":"other"},self.raw),
                         (self.task,{**self.raw,"model":"wrong"})):
            with self.assertRaises(RuntimeError):
                validate_plan(self.record,task,raw,self.record["source_hash"])
    def test_tampered_text_or_subtitle_rejected_even_with_updated_md5(self):
        copy_record=copy.deepcopy(self.record)
        copy_record["files"]["zh-TW.txt"]["after"]=b64(b"edited")
        copy_record["files"]["zh-TW.txt"]["after_md5"]=md5(b"edited")
        with self.assertRaisesRegex(RuntimeError,"candidate_artifact_invalid"):
            validate_plan(copy_record,self.task,self.raw,copy_record["source_hash"])

if __name__=="__main__": unittest.main()
