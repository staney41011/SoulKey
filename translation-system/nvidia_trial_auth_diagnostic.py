import os,json,urllib.request,urllib.error,re
key=os.environ.get("NVIDIA_API_KEY","")
if not key: raise SystemExit("NVIDIA_KEY_MISSING")
def check(name,path,body=None):
    req=urllib.request.Request("https://integrate.api.nvidia.com"+path,
       data=json.dumps(body).encode() if body else None,method="POST" if body else "GET",
       headers={"Authorization":"Bearer "+key,"Content-Type":"application/json","Accept":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=20) as res:
            obj=json.loads(res.read());print("NVIDIA_DIAGNOSTIC",name,res.status,"OK",flush=True)
            if name=="models":print("MODELS_VISIBLE",len(obj.get("data") or []),flush=True)
            return res.status
    except urllib.error.HTTPError as e:
        raw=e.read(4096).decode("utf-8","replace").replace(key,"[REDACTED]")
        # Report only public error categories; no whole response/credentials or account identifiers.
        text=raw.lower()
        categories=[s for s in ("expired","revoked","invalid api key","invalid key","invalid token","unauthorized","forbidden","entitlement","subscription","quota","rate limit","access denied","permission","not authorized","not found","deprecated","gone","blocked","cloudflare") if s in text]
        print("NVIDIA_DIAGNOSTIC",name,e.code,"categories="+",".join(categories),flush=True)
        return e.code
    except Exception as e:print("NVIDIA_DIAGNOSTIC",name,type(e).__name__,flush=True);return 0
status=check("models","/v1/models")
# If catalog access was successful, make only one minimal synthetic auth/endpoint check.
if status==200:
    check("qwen_auth","/v1/chat/completions",{"model":"qwen/qwen4-35b-a3b","messages":[{"role":"user","content":"Reply only OK."}],"max_tokens":16,"stream":False,"chat_template_kwargs":{"enable_thinking":False}})
