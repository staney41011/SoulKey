"""Internal trial of a whole 70-segment synthetic spiritual lecture. Never course material."""
import os,json,time,urllib.request,urllib.error,re,unicodedata,hashlib
KEY=os.getenv("NVIDIA_API_KEY","")
LANG=os.getenv("EVAL_LANG","")
if not KEY or not LANG:raise SystemExit("CONFIG_MISSING")
LANGS={
"es":("Spanish","nvidia/nemotron-3.5-super-vl-120b-a12b",10000),
"th":("Thai","nvidia/nemotron-3.5-super-vl-120b-a12b",14000),
"id":("Indonesian","qwen/qwen4-35b-a3b",10000),
"vi":("Vietnamese","qwen/qwen4-35b-a3b",12000),
"km":("Khmer","qwen/qwen4-35b-a3b",20000)}
name,model,cap=LANGS[LANG]
themes=[("honesty","Lin","a missing receipt","explain the mistake"),("patience","Meilin","a delayed class","listen before answering"),("generosity","Minghe","a family in need","offer help without expecting praise"),("humility","Yun","a difficult disagreement","admit uncertainty"),("diligence","Jian","a neglected task","return to the responsibility"),("gratitude","An","a shared meal","thank the people who prepared it"),("compassion","Wei","a lonely visitor","welcome the person")]
templates=[
"Let us consider {theme}. When we cultivate the Dao, we are not trying to appear more spiritual than other people. Rather, we look carefully at our own daily actions. A respectful fellow practitioner remembers that a simple act can be more useful than a long speech.",
"For instance, suppose {person} encounters {case}. The first response should be neither accusation nor a rush to defend oneself. Take a moment to understand what happened, acknowledge the facts, and then {action}. This is not a test of cleverness; it is a chance to practice sincerity.",
"Imagine that {n} volunteers help {m} families in this example. They distribute {dollars:,} dollars in total, not {more:,}. The numbers matter because truthfulness is part of the lesson. If someone later says a different amount, we should verify the record instead of passing on the rumor.",
"A respected senior fellow practitioner once explained this principle in ordinary language. If our mind is unsettled, we may interpret a neighbor's question as an insult, even when the neighbor intended no harm. Before we give advice to others, we should examine whether our own reaction was fair.",
"Some people hear the word heart and imagine only the physical organ that pumps blood. In this teaching, however, the word refers to conscience, sincere intentions, and the willingness to recognize an error. This distinction is important; we should not turn the teaching into a claim about physical health.",
"The teacher asks us to consider how {theme} applies when nobody is watching. Helping only when another person can praise us is different from quietly doing what is needed. Neither wealth nor status is a substitute for character, and we should never mistake praise for proof of virtue.",
"Another fellow practitioner might disagree about what {person} should do. Respect does not require agreement with every opinion, and disagreement does not require hostility. Listen carefully before responding. If we learn a new fact, it is reasonable to change our understanding, but we should not change facts merely to win an argument.",
"The example of {case} is only an illustration, not a historical event. Do not confuse the invented person with a real lecturer. Notice the difference between describing a mistake and condemning a person. We can take responsibility for our own conduct without forcing every other person to act exactly as we do.",
"Sometimes the simplest instruction is the most difficult to practice. The teacher repeats deliberately: listen carefully, listen carefully. The repetition is intentional, not a transcription mistake. When we return to the same thought, we can ask whether our behavior has changed, rather than assuming we understand simply because the words are familiar.",
"To conclude this part on {theme}, remember that studying a teaching and living it are not identical. We can review a lesson, reflect on its meaning, discuss it with another person, and practice one concrete action during the week. The goal is not to promise everything, but to do responsibly what we can."
]
SRC=[]
for i,(theme,person,case,action) in enumerate(themes):
    for template in templates:
        SRC.append({"id":len(SRC)+1,"text":template.format(theme=theme,person=person,case=case,action=action,n=12+i,m=3+i,dollars=1250+100*i,more=10*(1250+100*i))})
assert len(SRC)==70
source_json=json.dumps(SRC,ensure_ascii=False)
word_count=sum(len(x["text"].split()) for x in SRC)
system=("Translate this entire invented Taiwanese spiritual education lecture into "+name+". Preserve all 70 IDs in order. Return ONLY a JSON array of objects with integer id and text. Do not summarize, omit, duplicate, or invent sentences. Keep all factual values, negative statements, deliberate repetitions, and names; natural local language is required. 'Dao' is a religious practice, 'fellow practitioner' is a fellow religious practitioner, 'conscience' is moral conscience, not a physical organ.")
body={"model":model,"messages":[{"role":"system","content":system},{"role":"user","content":source_json}],"temperature":0.05,"stream":True,"max_tokens":cap,"chat_template_kwargs":{"enable_thinking":False}}
req=urllib.request.Request("https://integrate.api.nvidia.com/v1/chat/completions",data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+KEY,"Content-Type":"application/json","Accept":"text/event-stream"},method="POST")
t=time.monotonic();r={"model":model,"lang":LANG,"source_segments":len(SRC),"source_words":word_count,"source_chars":sum(len(x["text"]) for x in SRC),"source_hash":hashlib.sha256(source_json.encode()).hexdigest(),"max_tokens":cap}
chunks=[];finish=None;first=None
try:
    with urllib.request.urlopen(req,timeout=55) as response:
        r["http"]=response.status
        if response.status!=200:raise RuntimeError("HTTP_"+str(response.status))
        for line in response:
            if time.monotonic()-t>220:
                r["error"]="OVERALL_TIME_LIMIT";break
            if not line.startswith(b"data:"):continue
            payload=line[5:].strip()
            if payload==b"[DONE]":r["stream_done"]=True;break
            try:p=json.loads(payload)
            except Exception:continue
            for ch in p.get("choices") or []:
                delta=ch.get("delta") or {}
                content=delta.get("content")
                if isinstance(content,str) and content:
                    if first is None:first=time.monotonic()-t
                    chunks.append(content)
                if ch.get("finish_reason"):finish=ch["finish_reason"]
            if p.get("usage"):r["usage"]={k:v for k,v in p["usage"].items() if k in ("prompt_tokens","completion_tokens","total_tokens")}
except urllib.error.HTTPError as e:r["error"]="HTTP_"+str(e.code);r["http"]=e.code
except Exception as e:r["error"]=type(e).__name__
out="".join(chunks);r["seconds"]=round(time.monotonic()-t,2);r["first_token_s"]=round(first,2) if first is not None else None;r["finish"]=finish;r["output_chars"]=len(out)
fenced=re.fullmatch(r"\s*"+chr(96)*3+r"(?:json)?\s*(.*?)\s*"+chr(96)*3+r"\s*",out,re.S|re.I)
try:
    decoded=json.loads(fenced.group(1) if fenced else out)
    rows=decoded if isinstance(decoded,list) and all(isinstance(x,dict) and type(x.get("id")) is int and isinstance(x.get("text"),str) for x in decoded) else []
except Exception:rows=[]
def nums(s):
    s="".join(str(unicodedata.digit(c)) if c.isdecimal() else c for c in s)
    s=re.sub(r"(?<=\d)[,.](?=\d{3}(?:\D|$))","",s)
    return sorted(re.findall(r"\d+",s))
ids=[x["id"] for x in rows];r["parsed_segments"]=len(rows);r["estimated_ids_in_partial"]=len(set(re.findall(r'"id"\s*:\s*(\d+)',out)))
r["missing_ids"]=[i for i in range(1,71) if i not in ids]
r["duplicate_ids"]=len(ids)-len(set(ids));r["empty_ids"]=[x["id"] for x in rows if not x["text"].strip()]
r["aligned"]=ids==list(range(1,71)) and not r["empty_ids"]
r["numbers_mismatch_ids"]=[x["id"] for x in rows if 1<=x["id"]<=70 and nums(x["text"])!=nums(SRC[x["id"]-1]["text"])]
r["duplicate_texts"]=len(rows)-len({x["text"].strip() for x in rows})
r["sample"]=[{"id":x["id"],"text":x["text"][:600]} for x in rows if x["id"] in (1,35,70)]
r["complete"]=bool(r["aligned"] and finish=="stop" and not r.get("error"))
print("WHOLE_ARTICLE_RESULT "+json.dumps(r,ensure_ascii=False),flush=True)
with open("whole_article_result.json","w",encoding="utf-8") as f:json.dump({"metrics":r,"source":SRC,"output":out},f,ensure_ascii=False,indent=2)
