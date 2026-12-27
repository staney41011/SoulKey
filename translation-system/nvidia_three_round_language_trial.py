"""Backfill round two and independent third fixture for all responsive candidates. Trial-only."""
import os,json,time,urllib.request,urllib.error,re,unicodedata
KEY=os.getenv("NVIDIA_API_KEY","");LANG=os.getenv("EVAL_LANG",""); MODE=os.getenv("EVAL_MODE","")
if not KEY or not LANG:raise SystemExit("CONFIG_MISSING")
F={
"es":("Spanish",["cultivar el Dao","compañero de práctica","conciencia","intenciones sinceras"],["qwen/qwen4-35b-a3b","nvidia/nemotron-3.5-super-vl-120b-a12b","thinkingmachines/inkling-2-mini"]),
"th":("Thai",["บำเพ็ญเต๋า","เพื่อนผู้ปฏิบัติธรรม","มโนธรรม","เจตนาที่จริงใจ"],["qwen/qwen4-35b-a3b","nvidia/nemotron-3.5-super-vl-120b-a12b","thinkingmachines/inkling-2-mini"]),
"id":("Indonesian",["membina Dao","sesama praktisi","hati nurani","niat yang tulus"],["qwen/qwen4-35b-a3b","nvidia/nemotron-3.5-super-vl-120b-a12b","poolside/laguna-xs-2.1"]),
"vi":("Vietnamese",["tu Đạo","đồng tu","lương tâm","tâm ý chân thành"],["qwen/qwen4-35b-a3b","nvidia/nemotron-3.5-super-vl-120b-a12b","thinkingmachines/inkling-2-mini"]),
"km":("Khmer",["ប្រតិបត្តិតាមមាគ៌ា Dao","អ្នករួមបដិបត្តិ","មនសិការ","ចេតនាដ៏ស្មោះត្រង់"],["qwen/qwen4-35b-a3b","poolside/laguna-xs-2.1","thinkingmachines/inkling-2-mini","nvidia/nemotron-3.5-super-vl-120b-a12b"])
}
# Synthetic test glossary, never the owner's official glossary.
SRC=[
"A fellow practitioner who has served for many years is not necessarily wiser than a newcomer. Treat both with respect.",
"When we say cultivate the Dao, we mean improving our character through daily actions; we do not mean seeking material rewards.",
"Minghe explained that 12 volunteers helped 3 families. They spent 1,250 dollars in total, not 12,500.",
"The heart in this teaching refers to conscience and sincere intentions; it does not refer to the organ that pumps blood.",
"The teacher deliberately repeated: help people, help people, but do not do good merely to earn praise."
]
EN=["cultivate the Dao","fellow practitioner","conscience","sincere intentions"]
name,terms,models=F[LANG]
ALL_MODELS=["qwen/qwen4-35b-a3b","nvidia/nemotron-3.5-lightning-30b-a3b","nvidia/nemotron-3.5-super-vl-120b-a12b","nvidia/nemotron-3-nano-omni-30b-a3b-reasoning","poolside/laguna-xs-2.1","thinkingmachines/inkling-2-mini"]
if MODE=="backfill2":
    models=[x for x in ALL_MODELS if x not in models]
elif MODE=="round3":
    models=ALL_MODELS
    SRC=[
      "A fellow practitioner may disagree with us. Respect does not mean agreeing with every opinion, and disagreement does not mean hostility.",
      "We cultivate the Dao by admitting our own mistakes and making amends, not by judging how others live.",
      "Minghe reported that only 18 of the 24 volunteers attended on December 26, 2026. The group raised 2,400 dollars, not 24,000.",
      "When the teacher says conscience and sincere intentions, the emphasis is on the reason for an action even when nobody can see it.",
      "The teacher said deliberately: listen carefully, listen carefully. Do not promise something you cannot do."
    ]
else:raise SystemExit("INVALID_TEST_ROUND")
EXPECTED_NUMS=["12","3","1250","12500"] if MODE=="backfill2" else ["18","24","26","2026","2400","24000"]

def norm_num(s):
    s="".join(str(unicodedata.digit(c)) if c.isdecimal() else c for c in s)
    s=re.sub(r"(?<=\d)[,.](?=\d{3}(?:\D|$))","",s)
    return re.findall(r"\d+",s)
def run(model):
    t=time.monotonic();r={"model":model,"lang":LANG,"round":MODE}
    prompt="Translate faithfully into the target language. Preserve facts, negation, names, the deliberate repetition in sentence 5, and these fixed test glossary terms. Do not add or omit meanings. Return only JSON array of five {id:int,text:str} objects, retaining IDs 1-5. Numbers may use equivalent localized formatting. No text in other languages except proper names or locked terms. Fixed test glossary: "+json.dumps(dict(zip(EN,terms)),ensure_ascii=False)
    body={"model":model,"messages":[{"role":"system","content":prompt},{"role":"user","content":"Target "+name+": "+json.dumps([{"id":i+1,"text":x} for i,x in enumerate(SRC)],ensure_ascii=False)}],"temperature":0.05,"max_tokens":4096,"stream":False}
    if model.startswith("qwen/") or "nemotron-3.5" in model:body["chat_template_kwargs"]={"enable_thinking":False}
    try:
        req=urllib.request.Request("https://integrate.api.nvidia.com/v1/chat/completions",data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json","Accept":"application/json"},method="POST")
        with urllib.request.urlopen(req,timeout=55) as res:
            if res.status!=200:raise RuntimeError("HTTP "+str(res.status))
            p=json.loads(res.read())
        a=p["choices"][0];text=str(a.get("message",{}).get("content") or "").strip()
        fenced=re.fullmatch(r"\s*"+chr(96)*3+r"(?:json)?\s*(.*?)\s*"+chr(96)*3+r"\s*",text,re.S|re.I)
        try:
            rows=json.loads(fenced.group(1) if fenced else text)
            valid=isinstance(rows,list) and [x["id"] for x in rows]==[1,2,3,4,5] and all(isinstance(x["text"],str) and x["text"].strip() for x in rows)
        except Exception:valid=False
        joined=" ".join(x["text"] for x in rows) if valid else ""
        r.update(ok=bool(text),text=text[:16000],aligned=bool(valid),strict_json=bool(valid and not fenced),numbers_ok=bool(valid and sorted(norm_num(rows[2]["text"]))==sorted(EXPECTED_NUMS)),glossary_hits=sum(term.casefold() in joined.casefold() for term in terms),cjk_contamination=bool(re.search(r"[\u4e00-\u9fff]",joined)),finish=a.get("finish_reason"),usage={k:v for k,v in (p.get("usage") or {}).items() if k in ("prompt_tokens","completion_tokens","total_tokens")})
    except urllib.error.HTTPError as e:r.update(ok=False,error="HTTP_"+str(e.code))
    except Exception as e:r.update(ok=False,error=type(e).__name__)
    r["seconds"]=round(time.monotonic()-t,2)
    return r
print("FINALIST_TEST_GLOSSARY "+json.dumps(dict(zip(EN,terms)),ensure_ascii=False),flush=True)
print("FINALIST_TEST_SOURCE "+json.dumps(SRC,ensure_ascii=False),flush=True)
for model in models:
    r=run(model);print("NVIDIA_FINALIST "+json.dumps(r,ensure_ascii=False),flush=True);time.sleep(3)
