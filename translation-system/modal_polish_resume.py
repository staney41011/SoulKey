"""Revision-bound durable checkpoint helpers; no external services."""
import hashlib,json,os
from pathlib import Path

USAGE_KEYS=("input_tokens","output_tokens","thought_tokens","total_tokens")
def digest(x):
    return hashlib.sha256(json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()).hexdigest()
def identity(data,model,revision,engine):
    return {"version":"modal-polish-production-v1","task_id":data["task_id"],"model":model,
            "revision":revision,"engine_commit":engine,"input_sha256":digest(data)}
def validate_batch(batch,source):
    rows=batch.get("segments")
    if not isinstance(rows,list) or len(rows)!=len(source):
        raise RuntimeError("checkpoint_batch_length_mismatch")
    for r,s in zip(rows,source):
        if (r.get("id"),r.get("start"),r.get("end"),r.get("source_text"))!=(s["id"],s["start"],s["end"],s["text"]):
            raise RuntimeError("checkpoint_source_alignment_mismatch")
        if not isinstance(r.get("text"),str) or not r["text"].strip() or not isinstance(r.get("notes"),str) or not isinstance(r.get("term_candidates"),list):
            raise RuntimeError("checkpoint_invalid_row")
        if r.get("changed")!=(r["text"]!=s["text"]):
            raise RuntimeError("checkpoint_invalid_changed_flag")
    usage=batch.get("usage",{})
    if any(type(usage.get(k)) is not int or usage[k]<0 for k in USAGE_KEYS):
        raise RuntimeError("checkpoint_invalid_usage")
    if batch.get("structural_qa",{}).get("ids_verified") is not True:
        raise RuntimeError("checkpoint_qa_missing")
def load_checkpoint(path,ident,rows):
    if not path.exists():return {"identity":ident,"batches":[]}
    s=json.loads(path.read_text(encoding="utf8"))
    if s.get("identity")!=ident or not isinstance(s.get("batches"),list):
        raise RuntimeError("checkpoint_identity_mismatch")
    offset=0
    for b in s["batches"]:
        if offset>=len(rows):raise RuntimeError("checkpoint_extra_batch")
        source=rows[offset:offset+12]
        validate_batch(b,source)
        offset+=len(source)
    return s
def save_batch(path,state,batch,source,commit):
    validate_batch(batch,source)
    new={**state,"batches":state["batches"]+[batch]}
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(".tmp")
    with tmp.open("w",encoding="utf8") as f:
        json.dump(new,f,ensure_ascii=False,separators=(",",":"))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp,path)
    commit()
    state["batches"].append(batch)
def collect(state):
    rows=[];qa=[];usage=dict.fromkeys(USAGE_KEYS,0)
    for b in state["batches"]:
        rows.extend(b["segments"]);qa.append(b["structural_qa"])
        for k in usage:usage[k]+=b["usage"][k]
    return rows,qa,usage

