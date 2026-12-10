import json
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"translation-system"))
from supadata_native_cc import fetch_native_english,NativeCCError
try:
    payload=fetch_native_english("https://youtu.be/4UKZH-C0Cq4",1832)
except NativeCCError as exc:
    print("SUPADATA_PROBE_FAILED",str(exc),flush=True)
    raise SystemExit(1)
print("SUPADATA_NATIVE_VERIFIED",json.dumps({"video_id":payload["video_id"],
    "language":payload["language"],"mode":payload["mode"],**payload["qa"]}),flush=True)
