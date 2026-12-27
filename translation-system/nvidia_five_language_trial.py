"""One-off internal evaluation; invented fixtures, never published as course material."""
import os,sys,json,time,urllib.request,urllib.error,re,concurrent.futures
sys.path.insert(0,"translation-system")
from nvidia_translate import NvidiaTranslateClient
KEY=os.environ.get("NVIDIA_API_KEY","")
if not KEY: raise SystemExit("NVIDIA_KEY_MISSING")
SRC=[
"Fellow practitioners, cultivating the Dao is not about asking for blessings for ourselves.",
"A senior fellow practitioner named Minghe said that the temple donated 60,000 dollars in 2025, not 6,000 dollars.",
"We should help others without expecting anything in return. First correct our own thoughts; do not force others to change.",
"When we speak about the mind, we mean our intentions and conscience, not the physical heart."
]
LANGS={"es":"Spanish","th":"Thai","id":"Indonesian","vi":"Vietnamese","km":"Khmer"}
def safe_error(e):
    if isinstance(e,urllib.error.HTTPError):return "HTTP_"+str(e.code)
    m=re.search(r"HTTP (\d{3})",str(e))
    return "HTTP_"+m.group(1) if m else type(e).__name__
def request(model,lang):
    system="Faithfully translate a fictional Taiwanese spiritual education lesson. Retain negations, all numeric values, people, and meaning. 'Dao' is a religious practice; 'senior fellow practitioner' refers to a respected experienced fellow practitioner, not a priest or senior citizen. Retain Minghe or faithfully transliterate it. Do not add teachings. Return ONLY a JSON array of four objects with integer id (1-4) and text in the requested language."
    body={"model":model,"messages":[{"role":"system","content":system},{"role":"user","content":"Translate to "+LANGS[lang]+": "+json.dumps([{"id":i+1,"text":x} for i,x in enumerate(SRC)],ensure_ascii=False)}],"temperature":0.1,"max_tokens":2048,"stream":False}
    if model.startswith("qwen/"):body["chat_template_kwargs"]={"enable_thinking":False}
    req=urllib.request.Request("https://integrate.api.nvidia.com/v1/chat/completions",data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.urlopen(req,timeout=45) as response:
        if response.status!=200:raise RuntimeError("HTTP "+str(response.status))
        p=json.loads(response.read())
    a=p["choices"][0];text=str(a.get("message",{}).get("content") or "").strip()
    try:
        d=json.loads(text)
        valid=isinstance(d,list) and [r["id"] for r in d]==[1,2,3,4] and all(isinstance(r["text"],str) and r["text"].strip() for r in d)
    except Exception:valid=False
    return {"text":text[:8000],"format_ok":bool(valid),"finish":a.get("finish_reason"),"usage":{k:v for k,v in (p.get("usage") or {}).items() if k in ("prompt_tokens","completion_tokens","total_tokens")}}
def run(job):
    model,lang=job;t=time.monotonic();rec={"model":model,"lang":lang}
    try:
        if model.startswith("nvidia/riva"):
            c=NvidiaTranslateClient(api_key=KEY,timeout=35,max_attempts=1)
            rec.update(text=c.translate("\n".join(SRC),lang),format_ok=None)
        else:rec.update(request(model,lang))
        rec["ok"]=bool(rec.get("text"))
    except Exception as e:rec.update(ok=False,error=safe_error(e))
    rec["seconds"]=round(time.monotonic()-t,2)
    return rec
# Exactly fourteen calls maximum, no retries; Riva does not support Khmer.
jobs=[("nvidia/riva-translate-4b-instruct-v2",l) for l in ("es","th","id","vi")]
jobs += [("qwen/qwen4-35b-a3b",l) for l in LANGS]
jobs += [("deepseek-ai/deepseek-v4.1-flash",l) for l in LANGS]
print("INTERNAL_TRIAL_INPUT_EN="+json.dumps(SRC,ensure_ascii=False),flush=True)
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    results=[]
    for r in pool.map(run,jobs):
        results.append(r);print("NVIDIA_EVAL "+json.dumps(r,ensure_ascii=False),flush=True)
print("NVIDIA_EVAL_SUMMARY "+json.dumps({"attempts":len(results),"nonempty":sum(r["ok"] for r in results)}),flush=True)
if not any(r["ok"] for r in results):raise SystemExit("NO_SUCCESSFUL_TRIAL")
