"""Private ephemeral Modal SDK functions. No network-exposed endpoint."""
import modal
from modal_qa_worker import MODEL, REVISION, SCHEMA, prompt, parse_result

prepare_app=modal.App("soulkey-modal-quality-cache")
app=modal.App("soulkey-modal-quality-ephemeral")
vol=modal.Volume.from_name("soulkey-models")
download_image=modal.Image.debian_slim(python_version="3.12").pip_install("huggingface_hub").add_local_python_source("modal_qa_worker")
gpu_image=(modal.Image.from_registry("nvidia/cuda:12.9.0-devel-ubuntu22.04",add_python="3.12")
           .entrypoint([]).uv_pip_install("vllm==0.21.0","transformers==5.8.1")
           .add_local_python_source("modal_qa_worker"))
model_path="/models/quality-cache/gemma4-"+REVISION

@prepare_app.function(image=download_image,volumes={"/models":vol},timeout=600,cpu=2,memory=8192)
def prepare():
    from huggingface_hub import snapshot_download
    from pathlib import Path
    path=Path(model_path)
    marker=path/".soulkey-complete"
    if marker.is_file() and marker.read_text()==REVISION and (path/"config.json").is_file():
        return True
    snapshot_download(repo_id=MODEL,revision=REVISION,local_dir=model_path,
                      ignore_patterns=["*.gguf","*.h5","*.ot"])
    if not (path/"config.json").is_file():
        raise RuntimeError("model_unavailable")
    marker.write_text(REVISION)
    vol.commit()
    return True

@app.function(image=gpu_image,volumes={"/models":vol},gpu="H200",timeout=600,
              cpu=4,memory=32768,max_containers=1)
def evaluate(request):
    from vllm import LLM, SamplingParams
    from vllm.sampling_params import StructuredOutputsParams
    from pathlib import Path
    if not Path(model_path,"config.json").is_file():
        raise RuntimeError("model_unavailable")
    llm=LLM(model=model_path,trust_remote_code=False,max_model_len=8192,
            max_num_seqs=12,gpu_memory_utilization=.82,enforce_eager=True,
            limit_mm_per_prompt={"image":0,"video":0,"audio":0},disable_log_stats=True)
    params=SamplingParams(temperature=0.0,max_tokens=1024,
                          structured_outputs=StructuredOutputsParams(json=SCHEMA))
    valid=[]
    for i in range(0,len(request["items"]),6):
        chunk=request["items"][i:i+6]
        messages=[[{"role":"user","content":prompt(request["language"],x)}] for x in chunk]
        outputs=llm.chat(messages,sampling_params=params,use_tqdm=False)
        for x,out in zip(chunk,outputs):
            if not out.outputs:continue
            row=parse_result(out.outputs[0].text,x["id"])
            if row is not None:valid.append(row)
    return valid
