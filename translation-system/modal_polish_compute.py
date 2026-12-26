"""Private bounded Modal Chinese semantic polishing; no Google AI API or Drive writes."""
import hashlib
import json
import os
import time
from pathlib import Path
import modal

MODEL="google/gemma-4-26B-A4B-it"
REV="47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301"
ENGINE_COMMIT="modal-polish-production-v1"
ROOT=Path(__file__).resolve().parent
CACHE=Path("/polish-model")
MODEL_DIR=CACHE/REV
prepare_app=modal.App("soulkey-zh-polish-cache")
app=modal.App("soulkey-zh-polish-ephemeral")
volume=modal.Volume.from_name("soulkey-polish-models",create_if_missing=False)
download_image=modal.Image.debian_slim(python_version="3.12").pip_install("huggingface-hub[hf_xet]")
image=(modal.Image.from_registry("nvidia/cuda:12.9.0-devel-ubuntu22.04",add_python="3.12")
       .entrypoint([]).pip_install("vllm==0.21.0","transformers==5.8.1")
       .env({"VLLM_LOGGING_LEVEL":"WARNING","HF_XET_HIGH_PERFORMANCE":"1"})
       .add_local_file(ROOT/"gemini_engine.py","/opt/soulkey/gemini_engine.py")
       .add_local_file(ROOT/"translation_text_safety.py","/opt/soulkey/translation_text_safety.py")
       .add_local_file(ROOT/"modal_polish_resume.py","/opt/soulkey/modal_polish_resume.py")
       .add_local_file(ROOT/"modal_polish_contract.py","/opt/soulkey/modal_polish_contract.py"))

# Keep auxiliary modules local to polish(); the standalone CPU prepare
# container does not mount GPU-only code.

@prepare_app.function(image=download_image,volumes={str(CACHE):volume},cpu=2,memory=4096,
              timeout=900,retries=0,max_containers=1,scaledown_window=2)
def prepare(check_only=False):
    print("POLISH_PREPARE_ENTERED",flush=True)
    from huggingface_hub import snapshot_download
    volume.reload()
    marker=MODEL_DIR/"_soulkey_ready.json"
    if not marker.exists():
        if check_only:
            raise RuntimeError("model_cache_not_ready_readonly_probe")
        snapshot_download(repo_id=MODEL,revision=REV,local_dir=str(MODEL_DIR),
                          allow_patterns=["*.json","*.safetensors","*.jinja","*.model","*.txt","*.py"])
        if not (MODEL_DIR/"config.json").is_file() or not list(MODEL_DIR.glob("*.safetensors")):
            raise RuntimeError("model_snapshot_incomplete")
        marker.write_text(json.dumps({"model":MODEL,"revision":REV}))
        volume.commit()
    if json.loads(marker.read_text())!={"model":MODEL,"revision":REV}:
        raise RuntimeError("model_revision_mismatch")
    if not (MODEL_DIR/"config.json").is_file() or not list(MODEL_DIR.glob("*.safetensors")):
        raise RuntimeError("model_snapshot_incomplete")
    print("POLISH_MODEL_READY",REV,flush=True)
    return {"ready":True,"model":MODEL,"revision":REV}

@app.function(image=image,volumes={str(CACHE):volume},gpu="H200",cpu=4,memory=32768,
              timeout=1800,retries=0,max_containers=1,scaledown_window=2)
def polish(data):
    import sys
    sys.path.insert(0,"/opt/soulkey")
    from gemini_engine import semantic_polish_zh,GeminiUsage,GeminiAPIError
    from modal_polish_resume import identity,load_checkpoint,save_batch,collect
    from vllm import LLM,SamplingParams
    from vllm.sampling_params import StructuredOutputsParams
    from modal_polish_contract import validate_input
    validate_input(data)
    volume.reload()
    if not (MODEL_DIR/"_soulkey_ready.json").is_file():
        raise RuntimeError("model_not_prepared")
    t=time.monotonic()
    rows=data["segments"]
    ident=identity(data,MODEL,REV,ENGINE_COMMIT)
    checkpoint=CACHE/"production-checkpoints-v1"/data["task_id"]/(ident["input_sha256"]+".json")
    state=load_checkpoint(checkpoint,ident,rows)
    result,qa,usage=collect(state)
    print("POLISH_RESUMED_SEGMENTS",len(result),len(rows),flush=True)
    if len(result)<len(rows):
        llm=LLM(model=str(MODEL_DIR),dtype="bfloat16",max_model_len=8192,
                gpu_memory_utilization=.85,enforce_eager=True,disable_log_stats=True,
                max_num_seqs=4,limit_mm_per_prompt={"image":0,"video":0,"audio":0})
        class Capture(Exception):
            pass
        class CaptureClient:
            text_model="gemma-4-26b-a4b-it"
            def structured(self,prompt,schema,system_instruction="",**kwargs):
                raise Capture(prompt,schema,system_instruction)
        class ModalTextClient:
            text_model="gemma-4-26b-a4b-it"
            def __init__(self):self.prefetched={}
            def generate(self,requests):
                if time.monotonic()-t>1590:raise RuntimeError("bounded_polish_time_limit_checkpoint_saved")
                if not requests:return []
                messages=[[{"role":"user","content":system+"\n\n"+prompt}] for prompt,schema,system in requests]
                params=[SamplingParams(temperature=.1,max_tokens=3072,
                         structured_outputs=StructuredOutputsParams(json=schema)) for prompt,schema,system in requests]
                outputs=llm.chat(messages,sampling_params=params,use_tqdm=False,
                                 chat_template_kwargs={"enable_thinking":False})
                if len(outputs)!=len(requests):raise RuntimeError("parallel_output_count_mismatch")
                results=[]
                for out in outputs:
                    try:
                        parsed=json.loads(out.outputs[0].text)
                        ni=len(out.prompt_token_ids or []);no=len(out.outputs[0].token_ids)
                        results.append((parsed,GeminiUsage(input_tokens=ni,output_tokens=no,total_tokens=ni+no)))
                    except (ValueError,IndexError):
                        results.append(GeminiAPIError("Structured Output invalid JSON"))
                return results
            def key(self,prompt,schema,system):
                return json.dumps([prompt,schema,system],sort_keys=True,ensure_ascii=False)
            def structured(self,prompt,schema,system_instruction="",**kwargs):
                k=self.key(prompt,schema,system_instruction)
                value=self.prefetched.pop(k) if k in self.prefetched else self.generate([(prompt,schema,system_instruction)])[0]
                if isinstance(value,Exception):raise value
                return value
        client=ModalTextClient()
        for offset in range(len(result),len(rows),48):
            batches=[rows[i:i+12] for i in range(offset,min(offset+48,len(rows)),12)]
            requests=[]
            for batch in batches:
                try:semantic_polish_zh(CaptureClient(),batch,data["glossary"],chunk_size=12)
                except Capture as exc:requests.append(exc.args)
                else:raise RuntimeError("parallel_prompt_capture_failed")
            for req,value in zip(requests,client.generate(requests)):
                client.prefetched[client.key(*req)]=value
            for batch in batches:
                r=semantic_polish_zh(client,batch,data["glossary"],chunk_size=12)
                for x,src in zip(r["segments"],batch):
                    if (x["id"],x["start"],x["end"],x["source_text"])!=(src["id"],src["start"],src["end"],src["text"]):
                        raise RuntimeError("polish_source_alignment_failed")
                    x["changed"]=x["text"]!=src["text"]
                save_batch(checkpoint,state,r,batch,volume.commit)
                result,qa,usage=collect(state)
                print("POLISH_CHECKPOINT_SAVED",len(result),len(rows),flush=True)
            if client.prefetched:raise RuntimeError("parallel_prompt_identity_mismatch")
    if len(result)!=len(rows) or [r["id"] for r in result]!=list(range(len(rows))):
        raise RuntimeError("polish_incomplete")
    return {"task_id":data["task_id"],"model":MODEL,"revision":REV,"engine_commit":ENGINE_COMMIT,
            "source_file_id":data["source_file_id"],"source_modified":data["source_modified"],
            "source_audio_sha256":data["source_audio_sha256"],
            "source_rows_sha256":hashlib.sha256(json.dumps(rows,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()).hexdigest(),
            "glossary_rows_sha256":hashlib.sha256(json.dumps(data["glossary"],ensure_ascii=False,sort_keys=True,separators=(",",":")).encode()).hexdigest(),
            "status":"candidate_pending_verification","structural_qa":qa,"usage":usage,
            "changed_count":sum(r["changed"] for r in result),"segments":result,"elapsed_seconds":round(time.monotonic()-t,2)}


