import json
import argparse
import math
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"translation-system"))
from supadata_native_cc import fetch_native_english,NativeCCError
parser=argparse.ArgumentParser()
parser.add_argument("--url",default="https://youtu.be/4UKZH-C0Cq4")
parser.add_argument("--duration",type=float,default=1832)
args=parser.parse_args()
if not math.isfinite(args.duration) or not 60<=args.duration<=3600:
    raise SystemExit("invalid_duration")
try:
    payload=fetch_native_english(args.url,args.duration)
except NativeCCError as exc:
    print("SUPADATA_PROBE_FAILED",str(exc),flush=True)
    raise SystemExit(1)
print("SUPADATA_NATIVE_VERIFIED",json.dumps({"video_id":payload["video_id"],
    "language":payload["language"],"mode":payload["mode"],**payload["qa"]}),flush=True)
