import pathlib
import sys
import unittest
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import nvidia_p268_worker as w

class TestWorker(unittest.TestCase):
    def fixture(self):
        return {"period":"P268","task_id":"P268-L01","job_id":"11111111-1111-1111-1111-111111111111","language":"km","model":w.MODELS["km"],"revision_key":"a"*64,"terms_hash":"b"*64,"max_tokens":4096,"billing_reserved":True,"strategy":"batch","items":[{"id":2,"source":"Hello."},{"id":3,"source":"Thank you."}],"terms":[],"context":[]}
    def test_contract(self):
        req=self.fixture();self.assertEqual(w.validate(req),req)
        for k,v in [("period","P267"),("billing_reserved",False),("model","other")]:
            bad=dict(req);bad[k]=v
            with self.assertRaises(ValueError): w.validate(bad)
    def test_owner_request_bounds(self):
        req=self.fixture();req.update(billing_reserved=False,reservation_kind="owner_bounded_requests",request_reserved=True)
        self.assertEqual(w.validate(req),req)
        for k,v in [("task_id","P268-L02"),("request_reserved",False),("reservation_kind","unknown")]:
            bad=dict(req);bad[k]=v
            with self.assertRaises(ValueError):w.validate(bad)
    def test_closed_json_only(self):
        req=self.fixture()
        self.assertEqual(w.parse('[{"id":2,"text":"សួស្តី"}]',req,True)[0]["id"],2)
        self.assertEqual(w.parse('[{"id":2,"text":"សួស្តី"}',req,False),[])
        for raw in ['[{"id":4,"text":"x"}]','[{"id":2,"text":"x"},{"id":2,"text":"x"}]']:
            with self.assertRaises(ValueError): w.parse(raw,req,True)
    def test_no_call_without_claim(self):
        with patch.object(w,"bridge",side_effect=RuntimeError), patch.object(w,"stream") as stream, patch.dict("os.environ",{"JOB_ID":self.fixture()["job_id"]}):
            self.assertEqual(w.main(),1);stream.assert_not_called()
if __name__=="__main__": unittest.main()
