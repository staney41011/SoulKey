import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gemini_engine import GeminiAPIError, GeminiClient


class QuotaTests(unittest.TestCase):
    def run_sequence(self, *records):
        self.waits = []
        self.calls = []
        replies = iter(records)

        def send(url, headers, payload, timeout):
            self.calls.append((url, payload))
            status, body = next(replies)
            return status, json.dumps(body).encode()

        client = GeminiClient(api_key="stub", transport=send, sleeper=self.waits.append)
        return client._request({"contents": ["example"]})

    def test_minute_limit_with_retry_info(self):
        error = {"error": {"details": [{"retryDelay": "41.2s"}]}}
        self.assertEqual(self.run_sequence((429, error), (200, {"ok": True})), {"ok": True})
        self.assertEqual(self.waits, [44])
        self.assertEqual(self.calls[0], self.calls[1])

    def test_fallback_and_retry_hint(self):
        self.run_sequence((429, {}), (429, {"error": {"message": "Please retry in 53.18s."}}), (200, {}))
        self.assertEqual(self.waits, [65, 56])

    def test_long_or_daily_quota_does_not_loop(self):
        for message in ("requests per day", "RequestsPerDayPerProject", "limit: 0,", "retry in 999s"):
            with self.assertRaises(GeminiAPIError):
                self.run_sequence((429, {"error": {"message": message}}))
            self.assertEqual(self.waits, [])

    def test_exhausted_free_quota_and_short_transient(self):
        with self.assertRaises(GeminiAPIError):
            self.run_sequence(*([(429, {})] * 4))
        self.assertEqual(self.waits, [65, 65, 65])
        self.run_sequence((503, {}), (200, {}))
        self.assertEqual(self.waits, [1])
        with self.assertRaises(GeminiAPIError):
            self.run_sequence((403, {}))
        self.assertEqual(self.waits, [])


if __name__ == "__main__":
    unittest.main()
