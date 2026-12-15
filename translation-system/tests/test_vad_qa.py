import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from transcript_qa import prepare_asr_segments
from speech_coverage import METHOD,measure

def evidence(spans):
    return {"method":METHOD,"sample_rate":16000,"sample_count":120*16000,
            "intervals":[[int(a*16000),int(b*16000)] for a,b in spans]}
def rows(spans):
    return [{"start":a,"end":b,"text":"如實保留原音的課程逐字稿內容"+str(i)*10} for i,(a,b) in enumerate(spans)]

class VADQA(unittest.TestCase):
    def test_silence_is_not_missing_speech(self):
        r=rows([(0,20),(40,60),(80,100)])
        with self.assertRaises(RuntimeError):prepare_asr_segments(r,120)
        _,q=prepare_asr_segments(r,120,evidence([(0,20),(40,60),(80,100)]))
        self.assertEqual(q["qa"]["audio_timeline_coverage"],.5)
        self.assertEqual(q["speech_coverage"],1)
    def test_real_missing_speech_fails(self):
        with self.assertRaisesRegex(RuntimeError,"transcript_coverage_or_repetition_failed"):
            prepare_asr_segments(rows([(0,20),(40,60),(80,100)]),120,evidence([(0,60),(80,100)]))
    def test_tolerance_reports_both_metrics(self):
        r=rows([(0.2,19.8),(40.2,59.8),(80.2,99.8)])
        _,q=prepare_asr_segments(r,120,evidence([(0,20),(40,60),(80,100)]))
        self.assertLess(q["speech_coverage"],1)
        self.assertEqual(q["speech_coverage_with_tolerance"],1)
    def test_overlap_does_not_double_count(self):
        q=measure(rows([(0,20),(10,30)]),120,evidence([(0,40)]))
        self.assertAlmostEqual(q["speech_coverage"],.75)
        self.assertIn("continuous_uncovered_speech",q["failed_checks"])
    def test_invalid_evidence_is_not_legacy_fallback(self):
        for e in ({},evidence([]),evidence([(0,10)]),evidence([(0,50),(40,70)])):
            with self.assertRaises(RuntimeError):prepare_asr_segments(rows([(0,60),(60,119)]),120,e)
    def test_repetition_still_blocks(self):
        r=rows([(i,i+10) for i in range(0,120,10)])
        for x in r:x["text"]="相同文字反覆出現內容內容內容"
        with self.assertRaises(RuntimeError):prepare_asr_segments(r,120,evidence([(0,120)]))
