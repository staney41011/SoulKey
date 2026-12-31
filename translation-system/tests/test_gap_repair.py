import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gap_repair import plan_windows, merge_receipt, repair_cpu
from speech_coverage import METHOD
TASK="P266-L03"
DIGEST="a"*64
REV="model"
def fixture():
    rows=[{"id":i,"start":a,"end":b,"text":"保留原本完整課程的逐字稿內容"+str(i)*10} for i,(a,b) in enumerate([(0,20),(40,60),(70,90),(100,120)])]
    e={"method":METHOD,"sample_rate":16000,"sample_count":120*16000,
       "task_id":TASK,"source_sha256":DIGEST,"intervals":[[a*16000,b*16000] for a,b in [(0,20),(40,90),(100,120)]]}
    return rows,e
class GapRepair(unittest.TestCase):
    def setUp(self):
        self.rows,self.e=fixture()
        self.w=plan_windows(self.rows,120,self.e)
        self.receipt={"task_id":TASK,"source_sha256":DIGEST,"model_revision":REV,"profile":"gap-v1","windows":self.w,
                      "segments":[{"start":60,"end":70,"text":"這是模型補辨識取得的真實課程內容"}]}
    def merge(self):
        return merge_receipt(self.rows,120,self.e,self.w,self.receipt,TASK,DIGEST,REV)
    def test_preserve_and_improve(self):
        rows,q=self.merge()
        self.assertEqual(len(rows),5)
        self.assertEqual(q["max_uncovered_speech_seconds"],0)
        self.assertEqual(q["gap_repair"]["added_segments"],1)
        self.assertEqual([r["text"] for r in rows if r["start"]!=60],[r["text"] for r in self.rows])
        self.assertEqual([r["id"] for r in rows],list(range(5)))
        self.assertEqual(self.w,[[60*16000,70*16000]])
    def test_cpu_gap_only(self):
        from types import SimpleNamespace
        class FakeAudio:
            def __len__(self):return 120*16000
            def __getitem__(self,x):
                assert x.start==60*16000 and x.stop==70*16000
                return "actual_slice"
        class FakeModel:
            def transcribe(self,a,**kw):
                assert a=="actual_slice" and not kw["vad_filter"]
                return iter([SimpleNamespace(start=0,end=10,text="Complete actual spoken content")]),None
        rows,q=repair_cpu(self.rows,120,self.e,TASK,DIGEST,REV,FakeAudio(),FakeModel(),"prompt")
        self.assertEqual(len(rows),5)
        self.assertEqual(q["max_uncovered_speech_seconds"],0)
        self.assertEqual(q["gap_repair"]["added_segments"],1)
    def test_cpu_budget_150_seconds_explicit(self):
        duration=1600
        missing=[(480,510),(990,1020),(1350,1380),(1500,1530)]
        bounds=[(0,480),(510,990),(1020,1350),(1380,1500),(1530,1600)]
        rows=[{"start":a,"end":b,"text":"word"} for a,b in bounds]
        e={**self.e,"sample_count":duration*16000,"intervals":[[0,duration*16000]]}
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):plan_windows(rows,duration,e)
        self.assertEqual(len(plan_windows(rows,duration,e,max_total_seconds=150)),4)
    def test_cpu_extended_gap_budget_remains_bounded(self):
        duration=1826
        holes=[(302,332),(362,392),(815,845),(1025,1055),(1175,1205),(1206,1235),(1356,1385),(1777,1807)]
        from speech_coverage import difference
        bounds=difference([(0,duration)],holes)
        rows=[{"start":a,"end":b,"text":"source"} for a,b in bounds]
        e={**self.e,"sample_count":duration*16000,"intervals":[[0,duration*16000]]}
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):
            plan_windows(rows,duration,e,max_total_seconds=150)
        windows=plan_windows(rows,duration,e,max_total_seconds=300,max_windows=10)
        self.assertEqual(len(windows),8)
        self.assertLessEqual(sum(b-a for a,b in windows)/16000,duration*.15)
        with self.assertRaisesRegex(ValueError,"out_of_range"):
            plan_windows(rows,duration,e,max_total_seconds=301,max_windows=10)

    def test_wrong_identity(self):
        self.receipt["source_sha256"]="b"*64
        with self.assertRaisesRegex(RuntimeError,"identity_mismatch"):self.merge()
    def test_overlap_rejected(self):
        self.receipt["segments"][0]["start"]=59
        with self.assertRaisesRegex(RuntimeError,"outside_window|overlaps"):self.merge()
    def test_no_fabricated_coverage(self):
        self.receipt["segments"][0]["end"]=61
        with self.assertRaisesRegex(RuntimeError,"transcript_coverage_or_repetition_failed"):self.merge()
    def test_no_repair_when_passed(self):
        self.rows.append({"id":4,"start":60,"end":70,"text":"完整的補充內容"})
        self.assertEqual(plan_windows(self.rows,120,self.e),[])
    def test_large_gap_rejected(self):
        with self.assertRaisesRegex(RuntimeError,"gap_repair_"):
            plan_windows([{"start":0,"end":10,"text":"原始內容"}],120,{**self.e,"intervals":[[0,120*16000]]})
if __name__=="__main__":unittest.main()
