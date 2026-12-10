import sys
import unittest
from pathlib import Path
from copy import deepcopy
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from transcript_qa import prepare_asr_segments
from gemini_engine import semantic_polish_zh, GeminiAPIError, GeminiUsage

def source_rows():
    return [{"start":n,"end":n+9.8,"text":"原始課程文字內容必須忠實保留"+str(i)} for i,n in enumerate(range(0,120,10))]

class SourceQA(unittest.TestCase):
    def test_zero_time_previous_preserves_words_and_original(self):
        raw=source_rows()
        raw.insert(6,{"start":59.99,"end":59.99,"text":"是的"})
        original=deepcopy(raw)
        result,quality=prepare_asr_segments(raw,120)
        self.assertEqual(raw,original)
        self.assertEqual(len(result),12)
        self.assertEqual(result[5]["end"],59.99)
        self.assertTrue(result[5]["text"].endswith("是的"))
        self.assertEqual("".join(x["text"] for x in result),"".join(x["text"] for x in raw))
        self.assertEqual(quality["qa"]["repairs"][0]["index"],6)
        self.assertIsNone(quality["qa"]["speech_coverage"])
        self.assertEqual([x["id"] for x in result],list(range(12)))
    def test_end_fragment(self):
        raw=source_rows()+[{"start":120,"end":120,"text":"謝謝"}]
        result,quality=prepare_asr_segments(raw,120)
        self.assertEqual(result[-1]["end"],120)
        self.assertTrue(result[-1]["text"].endswith("謝謝"))
    def test_start_fragment(self):
        raw=[{"start":0,"end":0,"text":"您好"}]+source_rows()
        result,_=prepare_asr_segments(raw,120)
        self.assertTrue(result[0]["text"].startswith("您好"))
    def test_valid_source_unmodified(self):
        raw=source_rows()
        result,q=prepare_asr_segments(raw,120)
        self.assertEqual(q["qa"]["repairs"],[])
        self.assertEqual([{k:v for k,v in r.items() if k!="id"} for r in result],raw)
    def test_empty_fragment_and_boundary(self):
        raw=source_rows()
        raw[0]["start"]=-.02
        result,q=prepare_asr_segments(raw,120)
        self.assertEqual(result[0]["start"],0)
        self.assertEqual(q["qa"]["repairs"][0]["action"],"clip_audio_boundary")
    def test_reject_bad_timing_or_coverage(self):
        for changed in ({"start":float("nan")},{"end":-2},{"end":123},{"start":11,"end":11},
                        {"end":-0.2}):
            raw=source_rows()
            raw[0].update(changed)
            with self.subTest(changed=changed):
                with self.assertRaises(RuntimeError):prepare_asr_segments(raw,120)
        with self.assertRaises(RuntimeError):prepare_asr_segments(source_rows()[:1],120)

class FakeClient:
    text_model="gemma-4-test"
    def __init__(self,mode):
        self.mode=mode
        self.calls=[]
    def structured(self,prompt,schema,**kwargs):
        import json
        rows=json.loads(prompt[prompt.rindex('[{"id"'):])
        ids=[x["id"] for x in rows]
        self.calls.append(ids)
        returned=[dict(id=x["id"],text=x["text"],changed=False,notes="",term_candidates=[]) for x in rows]
        if self.mode=="http":
            raise GeminiAPIError("HTTP 503 unavailable")
        if self.mode=="permanent":
            returned[0]["id"]=999
        if self.mode=="retry" and len(self.calls)==1:
            returned[1]["id"]=returned[0]["id"]
        if self.mode=="split" and len(rows)>2:
            returned[1]["id"]=returned[0]["id"]
        return {"segments":returned},GeminiUsage(input_tokens=1,total_tokens=1)

class PolishQA(unittest.TestCase):
    def rows(self):
        return [dict(id=i,start=i,end=i+1,text="原始課程內容"+str(i)) for i in range(4)]
    def test_retry_duplicate_ids(self):
        client=FakeClient("retry")
        result=semantic_polish_zh(client,self.rows(),chunk_size=4)
        self.assertEqual([x["id"] for x in result["segments"]],[0,1,2,3])
        self.assertEqual(result["structural_qa"]["extra_requests"],1)
        self.assertEqual(result["usage"]["input_tokens"],2)
    def test_split_after_failed_retry(self):
        client=FakeClient("split")
        result=semantic_polish_zh(client,self.rows(),chunk_size=4)
        self.assertEqual([x["id"] for x in result["segments"]],[0,1,2,3])
        self.assertEqual(client.calls,[[0,1,2,3],[0,1,2,3],[0,1],[2,3]])
    def test_no_silent_mapping_or_http_fanout(self):
        for mode in ("permanent","http"):
            c=FakeClient(mode)
            with self.assertRaises(GeminiAPIError):semantic_polish_zh(c,self.rows(),chunk_size=4)
            if mode=="http":self.assertEqual(len(c.calls),1)

if __name__=="__main__":unittest.main()
