"""Bounded Hy-MT3 trial; encrypted results only; no production writes."""
import os,json,pathlib,subprocess,time,urllib.request
from native_ab_trial import source_rows,LANGS,SAMPLE_IDS,cipher
import modal
app=modal.App("soulkey-native-ab-hymt3")
image=modal.Image.from_registry("ghcr.io/ggml-org/llama.cpp:server-cuda",add_python="3.11").entrypoint([]).pip_install("huggingface_hub","gdown","cryptography")
vol=modal.Volume.from_name("soulkey-hymt3-research-weights",create_if_missing=True)
@app.function(image=image,gpu="L4",cpu=2,memory=8192,volumes={"/weights":vol},timeout=780,max_containers=1,scaledown_window=2)
def translate(rows):
    from huggingface_hub import hf_hub_download
    import shutil
    print("HY_MT3_DOWNLOAD_START",flush=True)
    p=hf_hub_download("tencent/Hy-MT3-7B-GGUF","Hy-MT3-7B-Q4_K_M.gguf",revision="4447cb3fa166b0a9b7219fe942a7fa979ac46423",cache_dir="/weights/hf",etag_timeout=20)
    vol.commit()
    print("HY_MT3_WEIGHTS_READY",flush=True)
    binary=shutil.which("llama-server") or "/app/llama-server"
    if not os.path.isfile(binary):raise RuntimeError("LLAMA_SERVER_MISSING")
    srv=subprocess.Popen([binary,"-m",p,"-c","4096","-ngl","99","--host","127.0.0.1","--port","8080","--jinja"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for i in range(100):
            if srv.poll() is not None:raise RuntimeError("LLAMA_START_FAILED")
            try:
                with urllib.request.urlopen("http://127.0.0.1:8080/health",timeout=2) as r:
                    if r.status==200:break
            except Exception:time.sleep(1)
        else:raise RuntimeError("LLAMA_HEALTH_TIMEOUT")
        print("HY_MT3_MODEL_READY",flush=True)
        out={}
        for lang,group in rows.items():
            out[lang]={}
            for row in group:
                msg="Please translate the following text into "+LANGS[lang]+". Note that the translation style must strictly conform to [natural respectful spoken I-Kuan Tao lecture; preserve all distinct facts, classical references and religious referents; output only translation].\n\n"+row["zh"]
                req=urllib.request.Request("http://127.0.0.1:8080/v1/chat/completions",data=json.dumps({"messages":[{"role":"user","content":msg}],"temperature":0.2,"top_p":0.9,"max_tokens":1024}).encode(),headers={"Content-Type":"application/json"})
                with urllib.request.urlopen(req,timeout=35) as r:d=json.load(r)["choices"][0]
                if d.get("finish_reason")=="stop" and d["message"]["content"].strip():out[lang][str(row["id"])]=d["message"]["content"].strip()
            print("HY_MT3_LANG_DONE",lang,len(out[lang]),flush=True)
        return out
    finally:
        srv.terminate()
        try:srv.wait(timeout=5)
        except subprocess.TimeoutExpired:srv.kill()
if __name__=="__main__":
    from modal_auth import configure
    from decimal import Decimal
    configure()
    def budget():
        s=modal.Workspace.from_context().billing.summary()
        print("MODAL_AB_BUDGET",s.metered_cost,s.billed_cost,flush=True)
        if s.billed_cost>Decimal("0") or s.metered_cost>Decimal("1.3179"):raise RuntimeError("BUDGET_STOP")
    budget()
    rows={k:[{x:y for x,y in row.items() if x in ("id","zh")} for row in source_rows(k) if row["id"] in SAMPLE_IDS] for k in LANGS}
    with modal.enable_output(),app.run():
        call=translate.spawn(rows)
        try:result=call.get(timeout=820)
        except BaseException:
            call.cancel()
            raise
    budget()
    p=pathlib.Path("candidate");p.mkdir(exist_ok=True)
    (p/"hy-mt3.enc").write_bytes(cipher().encrypt(json.dumps(result,ensure_ascii=False).encode()))
