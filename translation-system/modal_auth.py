"""Read Modal credentials from the existing protected environment only.
Never display, persist, or transmit credentials outside the official SDK.
"""
import json
import os
import re
import shlex
import tomllib

def parse_bundle(raw):
    raw=str(raw or "").strip()
    if not raw:
        raise ValueError("modal_api_missing")
    pairs=[]
    for loader in (json.loads,tomllib.loads):
        try: obj=loader(raw)
        except (ValueError,TypeError): continue
        if isinstance(obj,dict):
            pairs.append(obj)
            pairs.extend(v for v in obj.values() if isinstance(v,dict))
    # Accept a copied official 'modal token set' command as text, not shell code.
    try: words=shlex.split(raw)
    except ValueError: words=[]
    for i,word in enumerate(words[:-1]):
        if word=="--token-id" and "--token-secret" in words:
            j=words.index("--token-secret")
            if j+1<len(words): pairs.append({"token_id":words[i+1],"token_secret":words[j+1]})
    if len(words)==2: pairs.append({"token_id":words[0],"token_secret":words[1]})
    # Support env-style bundles, without evaluating shell syntax.
    env={}
    for line in raw.splitlines():
        if "=" in line:
            k,v=line.split("=",1)
            if k.strip() in ("MODAL_TOKEN_ID","MODAL_TOKEN_SECRET","token_id","token_secret"):
                env[k.strip()]=v.strip().strip(chr(34)).strip(chr(39))
    pairs.append(env)
    candidates=set()
    for pair in pairs:
        ident=str(pair.get("MODAL_TOKEN_ID") or pair.get("token_id") or "").strip()
        secret=str(pair.get("MODAL_TOKEN_SECRET") or pair.get("token_secret") or "").strip()
        if re.fullmatch(r"ak-[A-Za-z0-9_-]+",ident) and re.fullmatch(r"as-[A-Za-z0-9_-]+",secret):
            candidates.add((ident,secret))
    if len(candidates)==1: return candidates.pop()
    if len(candidates)>1: raise ValueError("modal_api_ambiguous_pair")
    raise ValueError("modal_api_requires_token_id_and_token_secret")

def configure():
    if os.getenv("MODAL_TOKEN_ID") and os.getenv("MODAL_TOKEN_SECRET"):
        os.environ.pop("MODAL_API",None)
        return
    ident,secret=parse_bundle(os.environ.pop("MODAL_API",""))
    os.environ["MODAL_TOKEN_ID"]=ident
    os.environ["MODAL_TOKEN_SECRET"]=secret
