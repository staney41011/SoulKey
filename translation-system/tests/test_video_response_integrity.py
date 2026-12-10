import sys,json,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from gemini_engine import GeminiClient,GeminiAPIError,DEFAULT_VIDEO_MODEL

class VideoResponseIntegrity(unittest.TestCase):
    def invoke(self,parts,status="completed"):
        calls=[]
        def transport(url,headers,payload,timeout):
            calls.append(payload)
            data={"status":status,"steps":[{"type":"model_output","content":[{"type":"text","text":x} for x in parts]}]}
            return 200,json.dumps(data).encode()
        client=GeminiClient(api_key="test",transport=transport)
        value,_=client.structured_video("https://youtu.be/example","p",{})
        self.assertEqual(calls[0]["generation_config"]["max_output_tokens"],32768)
        return value
    def test_split_valid_json(self):
        self.assertEqual(self.invoke(['{"segments":','[1]}']),{"segments":[1]})
    def test_reject_incomplete(self):
        with self.assertRaises(GeminiAPIError):
            self.invoke(['{"segments":[1]}'],"incomplete")
    def test_reject_truncated(self):
        with self.assertRaises(GeminiAPIError):
            self.invoke(['{"segments":['])
    def test_primary(self):
        self.assertEqual(DEFAULT_VIDEO_MODEL,"gemini-3.8-flash")
