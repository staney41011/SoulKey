import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from modal_auth import parse_bundle
class ModalAuthTest(unittest.TestCase):
    def test_formats(self):
        for value in ('{"token_id":"ak-test","token_secret":"as-test"}',
                      '[default]\ntoken_id="ak-test"\ntoken_secret="as-test"',
                      'modal token set --token-id ak-test --token-secret as-test',
                      'MODAL_TOKEN_ID=ak-test\nMODAL_TOKEN_SECRET=as-test',
                      'ak-test as-test'):
            self.assertEqual(parse_bundle(value),("ak-test","as-test"))
    def test_single_value(self):
        for value in ("","ak-test","as-test"):
            with self.assertRaises(ValueError): parse_bundle(value)
