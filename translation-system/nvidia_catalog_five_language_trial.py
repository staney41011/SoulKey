"""Bounded internal NVIDIA multilingual evaluation. Synthetic only, not production."""
import os,sys,json,time,urllib.request,urllib.error,re,unicodedata
KEY=os.environ.get("NVIDIA_API_KEY","")
MODEL=os.environ.get("EVAL_MODEL","")
if not KEY or not MODEL:raise SystemExit("MISSING_TEST_CONFIGURATION")
SRC=[
"Fellow practitioners, cultivating the Dao is not about asking for blessings for ourselves.",
"A senior fellow practitioner named Minghe said that the temple donated 60,000 dollars in 2025, not 6,000 dollars.",
"We should help others without expecting anything in return. First correct our own thoughts; do not force others to change.",
"When we speak about the mind, we mean our intentions and conscience, not the physical heart."
]
LANGS={"es":"Spanish","th":"Thai","id":"Indonesian","vi":"Vietnamese","km":"Khmer"}
def parse(text):
    s=text.strip()
    fenced=re.fullmatch(r"\s*"+chr(96)*3+r"(?:json)?\s*(.*?)\s*"+chr(96)*3+r"\s*",s,re.S|re.I)
    if fenced:s=fenced.group(1)
    try:
        rows=json.loads(s)
        valid=isinstance(rows,list) and [x["id"] for x in rows]==[1,2,3,4] and all(isinstance(x["text"],str) and x["text"].strip() for x in rows)
        return (rows if valid else []),bool(valid and not fenced)
    except Exception:return [],False
def nums(s):
    s="".join(str(unicodedata.digit(ch)) if ch.isdecimal() else ch for ch in s)
    s=re.sub(r"(?<=\d)[,.](?=\d{3}(?:\D|$))","",s)
    return re.findall(r"\d+",s)
def request(lang):
    system="Faithfully translate a fictional Taiwanese spiritual education lesson. Retain negations, all numeric values, people, and meaning. 'Dao' is a religious practice; 'senior fellow practitioner' refers to a respected experienced fellow practitioner, not a priest or senior citizen. Retain Minghe or faithfully transliterate it. Do not add teachings. Return ONLY a JSON array of four objects with integer id (1-4) and text in the requested language."
    body={"model":MODEL,"messages":[{"role":"system","content":system},{"role":"user","content":"Translate to "+LANGS[lang]+": "+json.dumps([{"id":i+1,"text":x} for i,x in enumerate(SRC)],ensure_ascii=False)}],"temperature":0.1,"max_tokens":2048,"stream":False}
    if MODEL.startswith("qwen/") or "nemotron-3.5" in MODEL:body["chat_template_kwargs"]={"enable_thinking":False}
    req=urllib.request.Request("https://integrate.api.nvidia.com/v1/chat/completions",data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json","Accept":"application/json"},method="POST")
    with urllib.request.urlopen(req,timeout=45) as response:
        if response.status!=200:raise RuntimeError("HTTP "+str(response.status))
        p=json.loads(response.read())
    a=p["choices"][0];text=str(a.get("message",{}).get("content") or "").strip()
    rows,strict=parse(text)
    script_ok=None
    if rows:
        text_only=" ".join(x["text"] for x in rows)
        if lang=="km":script_ok=all(any("\u1780"<=ch<="\u17ff" for ch in x["text"]) for x in rows)
        if lang=="th":script_ok=all(any("\u0e00"<=ch<="\u0e7f" for ch in x["text"]) for x in rows)
    return {"text":text[:8000],"format_ok":strict,"aligned":len(rows)==4,"numbers_ok":bool(rows and sorted(nums(rows[1]["text"]))==["2025","6000","60000"]),"cjk_contamination":bool(rows and re.search(r"[\u4e00-\u9fff]",text_only)),"target_script_ok":script_ok,"finish":a.get("finish_reason"),"usage":{k:v for k,v in (p.get("usage") or {}).items() if k in ("prompt_tokens","completion_tokens","total_tokens")}}
def run(lang):
    t=time.monotonic();r={"model":MODEL,"lang":lang}
    try:
        r.update(request(lang));r["ok"]=bool(r.get("text"))
    except urllib.error.HTTPError as e:r.update(ok=False,error="HTTP_"+str(e.code))
    except Exception as e:
        m=re.search(r"HTTP (\d{3})",str(e));r.update(ok=False,error="HTTP_"+m.group(1) if m else type(e).__name__)
    r["seconds"]=round(time.monotonic()-t,2);return r
stop="";timeouts=0
for lang in LANGS:
    if stop:r={"model":MODEL,"lang":lang,"ok":False,"not_attempted":True,"error":"BLOCKED_AFTER_"+stop}
    else:
        r=run(lang)
        if r.get("error") in {"HTTP_401","HTTP_403","HTTP_404","HTTP_410","HTTP_429"}:stop=r["error"]
        if r.get("error") in {"TimeoutError","URLError"}:timeouts+=1
        if timeouts>=2:stop="TWO_TIMEOUTS"
        time.sleep(2.8)
    print("NVIDIA_EVAL "+json.dumps(r,ensure_ascii=False),flush=True)
