import sys, unittest
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from asr_segment_quality import diagnose,plan,repair,ensure_clear
from speech_coverage import METHOD
from zh_source_quality import validate_coverage
DURATION=600
RATE=16000

def fixture():
    rows=[
        {"id":0,"start":0.0,"end":60.0,"text":"X"*90},
        {"id":1,"start":240.0,"end":271.0,"text":"A"*91},
        {"id":2,"start":271.0,"end":271.4,"text":"B"*45+"C"*54},
        {"id":3,"start":271.4,"end":301.4,"text":"B"*45+"D"*43},
        {"id":4,"start":301.4,"end":331.4,"text":"E"*90}]
    proof={"method":METHOD,"sample_rate":RATE,"sample_count":DURATION*RATE,
        "task_id":"P268-L01","source_sha256":"a"*64,"intervals":[[0,60*RATE],[240*RATE,round(331.4*RATE)]]}
    return rows,proof

class Audio:
    def __len__(self):return DURATION*RATE
    def __getitem__(self,s):
        assert s.start==240*RATE and s.stop==round(301.4*RATE)
        return "verified_local_waveform"

class Model:
    def __init__(self,output=None):self.calls=0;self.output=output
    def transcribe(self,s,**kwargs):
        assert s=="verified_local_waveform"
        assert kwargs["condition_on_previous_text"] is False
        self.calls+=1
        cues=self.output or [(0,30,"F"*105),(30,61.4,"G"*105)]
        return iter(SimpleNamespace(start=a,end=b,text=c) for a,b,c in cues),None

class TestLocalRepair(unittest.TestCase):
    def test_reproduces_p268_and_redecodes_only_bad_window(self):
        rows,proof=fixture()
        issues=diagnose(rows)
        self.assertEqual([x["kind"] for x in issues],["implausible_density","adjacent_long_repeat"])
        self.assertEqual(issues[0]["chars"],99)
        self.assertEqual(issues[1]["matched_chars"],45)
        self.assertEqual(plan(rows,DURATION,issues),[(1,3,240*RATE,round(301.4*RATE))])
        q=validate_coverage(rows,DURATION,proof)
        model=Model()
        result,verified=repair(rows,DURATION,proof,Audio(),model,"",q)
        self.assertEqual(model.calls,1)
        self.assertEqual(diagnose(result),[])
        self.assertEqual(result[0],rows[0])
        self.assertEqual(result[-1]["text"],rows[-1]["text"])
        self.assertEqual(result[-1]["start"],rows[-1]["start"])
        self.assertEqual(verified["local_segment_repair"]["window_seconds"],61.4)
        self.assertEqual([r["id"] for r in result],list(range(len(result))))
        repaired_again,q2=repair(result,DURATION,proof,Audio(),model,"",verified)
        self.assertEqual(repaired_again,result)
        self.assertEqual(q2,verified)
        self.assertEqual(model.calls,1)
    def test_existing_coverage_gate_did_not_catch_density(self):
        rows,proof=fixture()
        self.assertEqual(validate_coverage(rows,DURATION,proof)["failed_checks"],[])
        with self.assertRaisesRegex(RuntimeError,"local_segment_review_required"):ensure_clear(rows)
    def test_invalid_candidate_not_approved(self):
        rows,proof=fixture()
        q=validate_coverage(rows,DURATION,proof)
        with self.assertRaisesRegex(RuntimeError,"local_repair_text_loss_suspect"):
            repair(rows,DURATION,proof,Audio(),Model([(0,61.4,"A")]),"",q)
        with self.assertRaisesRegex(RuntimeError,"local_segment_review_required"):
            repair(rows,DURATION,proof,Audio(),Model([(0,30,"B"*100),(30,61.4,"B"*100)]),"",q)
    def test_actual_repeat_not_deleted_by_text_matching(self):
        rows,proof=fixture()
        # The model may independently reconfirm repeated words; do not discard.
        q=validate_coverage(rows,DURATION,proof)
        model=Model([(0,30,"R"*100),(30,61.4,"R"*100)])
        before=[dict(x) for x in rows]
        with self.assertRaises(RuntimeError):repair(rows,DURATION,proof,Audio(),model,"",q)
        self.assertEqual(rows,before)
    def test_bounds_and_waveform_verified(self):
        rows,proof=fixture()
        q=validate_coverage(rows,DURATION,proof)
        class WrongAudio(Audio):
            def __len__(self):return 1000
        with self.assertRaisesRegex(RuntimeError,"waveform_mismatch"):
            repair(rows,DURATION,proof,WrongAudio(),Model(),"",q)
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):
            plan(rows,180,diagnose(rows))
    def test_compact_preserves_all_suspects_and_bounds(self):
        rows=[
            {"id":0,"start":0,"end":45,"text":"A"*90},
            {"id":1,"start":45,"end":75,"text":"B"*70},
            {"id":2,"start":75,"end":75.4,"text":"B"*45+"C"*54},
            {"id":3,"start":75.4,"end":140.4,"text":"D"*90},
            {"id":4,"start":140.4,"end":170.4,"text":"E"*90}]
        issues=diagnose(rows)
        windows=plan(rows,900,issues)
        self.assertEqual(windows,[(1,2,45*RATE,round(75.4*RATE))])
        self.assertTrue(all(any(l<=i<=r for l,r,_,_ in windows)
                            for x in issues for i in x["indices"]))

    def test_compact_keeps_independent_adjacent_windows_separate(self):
        rows=[{"id":i,"start":i*30,"end":(i+1)*30,"text":c*80}
              for i,c in enumerate("AABB")]
        windows=plan(rows,1000,diagnose(rows))
        self.assertEqual(windows,[(0,1,0,60*RATE),(2,3,60*RATE,120*RATE)])

    def test_compact_refuses_overbound_required_repeats(self):
        rows=[{"id":i,"start":i*30,"end":(i+1)*30,"text":"A"*80}
              for i in range(6)]
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):
            plan(rows,1500,diagnose(rows))

    def test_multiple_disjoint_cpu_windows_remain_bounded(self):
        def rows_for(n):
            result=[]
            for i in range(n):
                start=60*i
                token=chr(65+i)*70
                result.extend([
                    {"id":3*i,"start":start,"end":start+.4,"text":token},
                    {"id":3*i+1,"start":start+.4,"end":start+30,"text":token},
                    {"id":3*i+2,"start":start+30,"end":start+60,"text":str(i)*70}])
            return result
        rows=rows_for(7)
        issues=diagnose(rows)
        win=plan(rows,1825,issues)
        self.assertEqual(len(win),7)
        self.assertEqual(sum(b-a for _,_,a,b in win)/RATE,210)
        self.assertTrue(all(any(l<=i<=r for l,r,_,_ in win) for x in issues for i in x["indices"]))
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):
            plan(rows_for(9),1825,diagnose(rows_for(9)))
        with self.assertRaisesRegex(RuntimeError,"not_bounded"):
            plan(rows,1200,issues)

    def test_no_anomaly_no_model_call(self):
        rows,proof=fixture()
        rows=[rows[0],rows[-1]]
        model=Model()
        result,_=repair(rows,DURATION,proof,Audio(),model,"",{})
        self.assertEqual(result,rows)
        self.assertEqual(model.calls,0)

if __name__=="__main__":unittest.main()
