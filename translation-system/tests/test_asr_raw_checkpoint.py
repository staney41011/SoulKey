import copy,sys,unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from asr_raw_checkpoint import identity,name_for,make_record,validated,RawCheckpoint as Store
from test_asr_segment_quality import fixture,DURATION

class RawCheckpoint(unittest.TestCase):
    def setUp(self):
        self.rows,self.proof=fixture()
        self.task={"task_id":"P268-L01","course_uid":"synthetic"}
        self.ident=identity(self.task,self.proof["source_sha256"],"test revision",["temple term"],DURATION,"synthetic","drive-fingerprint")
        self.record=make_record(self.ident,"github_cpu_int8",self.rows,self.proof)
    def test_bad_segment_is_retained_as_raw_checkpoint_not_promoted(self):
        self.assertEqual(validated(self.record,self.ident)["raw"],self.rows)
        self.assertAlmostEqual(self.record["raw"][2]["end"]-self.record["raw"][2]["start"],.4)
        self.assertTrue(name_for(self.ident).startswith("asr-raw-checkpoint-"))
    def test_scope_and_prompt_change_checkpoint_key(self):
        for new in ({**self.ident,"source_sha256":"b"*64},{**self.ident,"course_uid":"other"},
                    {**self.ident,"glossary_sha256":"other"},{**self.ident,"model_revision":"new"}):
            self.assertNotEqual(name_for(new),name_for(self.ident))
            with self.assertRaisesRegex(RuntimeError,"identity_mismatch"):validated(self.record,new)
    def test_create_once_then_reuse_exact_checkpoint(self):
        files={}
        writes=[]
        def find(drive,folder,name):
            return {"id":name} if name in files else None
        def download(drive,ident,path):
            Path(path).write_bytes(files[ident])
        def create(drive,folder,path,name):
            writes.append(name)
            files[name]=Path(path).read_bytes()
        fake_google=SimpleNamespace(find_file=find,download_drive_file=download)
        fake_creator=SimpleNamespace(create_once=create)
        with patch.dict(sys.modules,{"google_io":fake_google,"authorized_audio_asr":fake_creator}):
            store=Store(None,"private-log",self.ident)
            self.assertIsNone(store.load())
            self.assertEqual(store.save("github_cpu_int8",self.rows,self.proof),self.record)
            self.assertEqual(store.load(),self.record)
            self.assertEqual(store.save("github_cpu_int8",self.rows,self.proof),self.record)
            self.assertEqual(len(writes),1)

    def test_no_raw_or_proof_tampering(self):
        for key in ("raw","vad_proof"):
            changed=copy.deepcopy(self.record)
            if key=="raw":changed[key][0]["text"]="changed"
            else:changed[key]["sample_count"]=1
            with self.assertRaisesRegex(RuntimeError,"digest_mismatch"):validated(changed,self.ident)

if __name__=="__main__":unittest.main()
