/**
 * SoulKey next-period TTS delivery without public Apps Script webhook.
 *
 * Runs inside Apps Script installable trigger with existing Studio Script
 * Properties GITHUB_TOKEN. Sends only approved/human-final transcript text
 * to a PRIVATE repo. Never sends any Google access/refresh tokens or cookies.
 * Release binary assets are downloaded back into Google Drive, with per-asset
 * digest checks. Existing official MP3/WAV files are never overwritten.
 */
const SK_AUDIO_REPO="staney41011/SoulKey-Private-Runner";
const SK_AUDIO_WORKFLOW="soulkey_private_tts.yml";
// App Script may initialize NativeAudio before NativeNext. Keep globals independent.
const SK_AUDIO_LANGUAGES=["en","es","id","km","vi","th","ja","ko",
  "ta","hi","bn","ne","lo","my","it","pt"];

function skAudioHash_(text){
  return soulkeyNextSha_(text);
}
function skAudioFloat_(v){
  const n=Number(v);
  if(!Number.isFinite(n))throw new Error("invalid_audio_timing");
  return Number.isInteger(n)?n.toFixed(1):String(n);
}
function skAudioFingerprint_(segments){
  // Exactly matches translation-system/tts_fingerprint.py:
  // json.dumps(canonical,sort_keys=True,ensure_ascii=False,separators=(",",":")).
  const encoded="["+segments.map(function(row){
    return '{"end":'+skAudioFloat_(row.end)+
      ',"id":'+String(Number(row.id))+
      ',"start":'+skAudioFloat_(row.start)+
      ',"text":'+JSON.stringify(String(row.text||"").trim())+'}';
  }).join(",")+"]";
  return skAudioHash_(encoded);
}
function skAudioGithub_(path,method,body,additionalHeaders){
  // The public worker and private TTS runner use separate credentials.
  const props=PropertiesService.getScriptProperties();
  const token=String(props.getProperty("SOULKEY_PRIVATE_GITHUB_TOKEN")||
    props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token)throw new Error("private_github_token_missing");
  const headers={
    Authorization:"Bearer "+token,
    Accept:"application/vnd.github+json",
    "X-GitHub-Api-Version":"2022-11-28"
  };
  Object.keys(additionalHeaders||{}).forEach(function(k){
    headers[k]=additionalHeaders[k];
  });
  const options={method:method||"get",headers:headers,
    muteHttpExceptions:true,followRedirects:false};
  if(body!==undefined && body!==null){
    options.contentType="application/json";
    options.payload=JSON.stringify(body);
  }
  const response=UrlFetchApp.fetch("https://api.github.com/repos/"+
    SK_AUDIO_REPO+path,options);
  return response;
}
function skAudioGithubJson_(path,method,body,allow404){
  const response=skAudioGithub_(path,method,body);
  const code=response.getResponseCode();
  if(code===404 && allow404)return null;
  if(code<200||code>=300)throw new Error(
    "private_github_http_"+code+"_"+path.slice(0,70));
  if(code===204)return {ok:true};
  return JSON.parse(response.getContentText());
}
function skAudioRelease_(tag){
  return skAudioGithubJson_("/releases/tags/"+encodeURIComponent(tag),
    "get",null,true);
}
function skAudioAsset_(asset){
  if(!asset || !asset.id || !Number(asset.size))
    throw new Error("github_release_asset_missing");
  const r=skAudioGithub_("/releases/assets/"+asset.id,"get",null,{
    Accept:"application/octet-stream"
  });
  const status=r.getResponseCode();
  let body;
  if(status===302||status===301||status===307){
    const loc=(r.getAllHeaders()||{}).Location||
      (r.getAllHeaders()||{}).location;
    if(!loc || !/^https:\/\/[A-Za-z0-9.-]+\//.test(loc))
      throw new Error("unsigned_release_redirect");
    const redirected=UrlFetchApp.fetch(loc,{method:"get",
      muteHttpExceptions:true,followRedirects:false});
    if(redirected.getResponseCode()!==200)
      throw new Error("asset_redirect_http_"+redirected.getResponseCode());
    body=redirected.getBlob().getBytes();
  }else if(status===200){
    body=r.getBlob().getBytes();
  }else{
    throw new Error("release_asset_http_"+status);
  }
  if(body.length!==Number(asset.size))
    throw new Error("release_asset_bytes_mismatch:"+asset.name);
  return body;
}
function skAudioDigestBytes_(bytes){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes)
    .map(function(b){return ("0"+(b&255).toString(16)).slice(-2);})
    .join("");
}
function skAudioAssetChecked_(asset,receipt){
  const bytes=skAudioAsset_(asset);
  if(!receipt || Number(receipt.bytes)!==bytes.length ||
     skAudioDigestBytes_(bytes)!==String(receipt.sha256||""))
    throw new Error("private_release_digest_mismatch:"+asset.name);
  return bytes;
}
function skAudioAssetByName_(release,name){
  const matching=(release.assets||[]).filter(function(x){return x.name===name;});
  if(matching.length!==1)throw new Error("release_missing_asset:"+name);
  return matching[0];
}
function skAudioCanonicalFile_(folder,name,blob,description){
  const existing=folder.getFilesByName(name);
  if(existing.hasNext()){
    const file=existing.next();
    if(existing.hasNext())throw new Error("duplicate_audio_revision_filename");
    // A manually transferred MP3 can be reused only after exact byte
    // verification against the authenticated, checksum-checked release.
    // Never overwrite a different or ambiguous file.
    const bytes=blob.getBytes();
    if(file.isTrashed() || Number(file.getSize())!==bytes.length ||
       skAudioDigestBytes_(file.getBlob().getBytes())!==skAudioDigestBytes_(bytes))
      throw new Error("refusing_to_overwrite_existing_audio_revision");
    if(String(file.getDescription()||"")!==description)file.setDescription(description);
    return file;
  }
  const file=folder.createFile(blob.setName(name));
  file.setDescription(description);
  return file;
}
function skAudioUploadWav_(folder,name,parts,totalBytes,revision){
  // Google Drive REST resumable upload. The Google OAuth token remains
  // exclusively inside Google UrlFetchApp; GitHub never sees it.
  const previous=folder.getFilesByName(name);
  if(previous.hasNext()){
    const same=previous.next();
    if(String(same.getDescription()||"").indexOf(revision)>=0 &&
       same.getSize()===totalBytes)return same;
    throw new Error("refusing_to_overwrite_existing_wav");
  }
  const auth="Bearer "+ScriptApp.getOAuthToken();
  const description="SoulKey private Edge TTS WAV "+revision;
  const start=UrlFetchApp.fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable",{
      method:"post",headers:{
        Authorization:auth,
        "X-Upload-Content-Type":"audio/wav",
        "X-Upload-Content-Length":String(totalBytes)
      },contentType:"application/json",muteHttpExceptions:true,
      payload:JSON.stringify({
        name:name,description:description,
        mimeType:"audio/wav",parents:[folder.getId()]
      })
    });
  if(start.getResponseCode()!==200 && start.getResponseCode()!==201)
    throw new Error("wav_upload_session_http_"+start.getResponseCode());
  const headers=start.getAllHeaders();
  const location=headers.Location||headers.location;
  if(!location || !String(location).startsWith("https://"))
    throw new Error("wav_upload_session_url_missing");
  let offset=0,driveResult=null;
  for(let i=0;i<parts.length;i++){
    const item=parts[i];
    const bytes=item.bytes;
    const ending=offset+bytes.length-1;
    const upload=UrlFetchApp.fetch(location,{
      method:"put",contentType:"audio/wav",
      headers:{Authorization:auth,
        "Content-Range":"bytes "+offset+"-"+ending+"/"+totalBytes},
      payload:bytes,muteHttpExceptions:true
    });
    const code=upload.getResponseCode();
    if(i<parts.length-1 && code!==308)
      throw new Error("wav_upload_chunk_http_"+code);
    if(i===parts.length-1){
      if(code!==200 && code!==201)
        throw new Error("wav_upload_final_http_"+code);
      driveResult=JSON.parse(upload.getContentText());
    }
    offset+=bytes.length;
  }
  if(offset!==totalBytes || !driveResult || !driveResult.id)
    throw new Error("wav_upload_incomplete");
  const uploaded=DriveApp.getFileById(driveResult.id);
  if(uploaded.getSize()!==totalBytes)
    throw new Error("wav_drive_size_mismatch");
  return uploaded;
}
function skAudioPayload_(lesson,lang,terms){
  let rows,draftId=null,review="not_approved";
  if(lang==="en"){
    rows=lesson.segments.map(function(s){
      return {id:s.id,start:s.start,end:s.end,text:s.text};
    });
    review="approved_english_final";
  }else{
    const draft=skNQDraft_(lesson,lang);
    if(!draft)return null;
    draftId=draft.id;
    const enBy={};
    lesson.segments.forEach(function(s){enBy[String(s.id)]=s;});
    const seen={};
    if(draft.draft.segments.some(function(s){
      const key=String(s.id),en=enBy[key];
      const duplicate=!!seen[key];seen[key]=true;
      return duplicate || !en || en.source_hash!==s.source_hash ||
        !Number.isFinite(Number(s.start)) || !Number.isFinite(Number(s.end)) ||
        Number(s.end)<=Number(s.start) ||
        Math.abs(Number(s.start)-en.start)>.06 ||
        Math.abs(Number(s.end)-en.end)>.06 ||
        !String(s.text||"").trim();
    }))throw new Error("draft_not_current_english_final");
    rows=draft.draft.segments.map(function(s){
      return {id:Number(s.id),start:Number(s.start),
        end:Number(s.end),text:String(s.text||"").trim()};
    });
    // Never confuse the risk-based QA with exhaustive semantic approval.
    const report=readJsonFile_(lesson.folder,"sheets.qa.native."+lang+".json");
    const revision=skNQRevision_(lesson,lang,draft.draft,terms,report);
    if(revision.current&&
       report.state==="approved_risk_based"&&
       (Number(lesson.period)<266||skNQReportApproved_(lesson,report))){
      const decisions=report.decisions||{};
      rows.forEach(function(s){
        const decision=decisions[String(s.id)]||{};
        if(["B_verified","B_editorial","B_auto","C_fallback"].indexOf(decision.grade)>=0 &&
          String(decision.corrected_text||"").trim())
          s.text=String(decision.corrected_text).trim();
      });
      review=Number(lesson.period)>=266?
        (Number(report.summary&&report.summary.c_fallback_count||0)>0?
          "approved_modal_best_effort":"approved_full_semantic"):"approved_risk_based_not_full";
    }
  }
  const maxEnd=rows.reduce(function(n,x){return Math.max(n,Number(x.end));},0);
  if(!(maxEnd>=60 && maxEnd<21600))return null;
  const fingerprint=skAudioFingerprint_(rows);
  const tag=lesson.task+"-"+lang+"-"+fingerprint.slice(0,16);
  const payload={
    task_id:lesson.task,language:lang,segments:rows,
    source_duration:Math.ceil(maxEnd+6),
    source_sha256:fingerprint,release_tag:tag
  };
  const bytes=Utilities.gzip(Utilities.newBlob(
    JSON.stringify(payload,null,0),"application/json")).getBytes();
  const b64=Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,"");
  if(b64.length>56000)throw new Error("github_dispatch_payload_too_large");
  return {payload:payload,encoded:b64,tag:tag,sha:fingerprint,
    review:review,draft_file_id:draftId};
}
// Always keep a downloadable TTS source document; failed synthesis must
// not erase the text that can be reviewed and submitted again.
function skAudioSaveSource_(lesson,lang,requested){
  const name="sheets.native_tts."+lang+".source.json";
  const files=lesson.folder.getFilesByName(name);
  const text=JSON.stringify({
    task_id:lesson.task,language:lang,
    status:"not_a_release",
    review_scope:requested.review,
    source_sha256:requested.sha,release_tag:requested.tag,
    segments:requested.payload.segments
  },null,2);
  const file=files.hasNext()?files.next():null;
  // Text may be unchanged while QA status transitions from pending to approved.
  // Include semantic review scope in the write marker; legacy markers migrate.
  const marker=requested.tag+"|"+requested.review;
  if(file){
    if(String(file.getDescription()||"")!==marker){
      file.setContent(text);
      file.setDescription(marker);
    }
    return file;
  }
  const created=lesson.folder.createFile(name,text,MimeType.PLAIN_TEXT);
  created.setDescription(marker);
  return created;
}
// Only expose a current, approved manuscript paired to the exact TTS input.
function skAudioVerifiedSource_(lesson,lang,requested,allowDirect){
  if(!requested || (["approved_english_final","approved_risk_based_not_full","approved_full_semantic","approved_modal_best_effort"]
      .indexOf(requested.review)<0&&!(allowDirect===true&&requested.review==="not_approved"&&skP267DirectAudio_(lesson.task))))return "";
  try{
    const files=lesson.folder.getFilesByName("sheets.native_tts."+lang+".source.json");
    if(!files.hasNext())return "";
    const file=files.next();
    if(file.isTrashed() || Number(file.getSize())<=0)return "";
    const obj=JSON.parse(file.getBlob().getDataAsString("UTF-8"));
    if(obj.task_id!==lesson.task || obj.language!==lang ||
       obj.source_sha256!==requested.sha || obj.release_tag!==requested.tag ||
       obj.review_scope!==requested.review ||
       !Array.isArray(obj.segments) || !obj.segments.length ||
       skAudioFingerprint_(obj.segments)!==requested.sha)return "";
    return file.getUrl();
  }catch(e){return "";}
}
function skShareSaveManuscript_(lesson,lang,requested){
  if(["approved_english_final","approved_risk_based_not_full","approved_full_semantic","approved_modal_best_effort"].indexOf(requested.review)<0)return;
  const base=lesson.task+"-"+lang+"-"+requested.sha.slice(0,16)+"-approved";
  const rows=requested.payload.segments;
  [[".txt",function(){return buildTxt_(rows);}],[".srt",function(){return buildSrt_(rows);}]].forEach(function(item){
    const name=base+item[0],files=lesson.folder.getFilesByName(name);
    if(!files.hasNext())lesson.folder.createFile(name,item[1](),MimeType.PLAIN_TEXT);
  });
}
function skShareModern_(id){
  return Number((String(id).match(/^P(\d+)-/)||[])[1]||0)>=263;
}
function skShareKey_(id,lang){return "SOULKEY_SHARE_V1_"+id+"_"+lang;}
function skShareEpoch_(id,lang){
  const p=PropertiesService.getScriptProperties();
  return [p.getProperty("SOULKEY_SHARE_EPOCH_"+id)||"",
    lang==="en"?"":p.getProperty("SOULKEY_SHARE_TERMS_EPOCH")||""].join("|");
}
function skShareInvalidate_(id,lang){
  if(!skShareModern_(id))return;
  const p=PropertiesService.getScriptProperties();
  if(lang){p.deleteProperty(skShareKey_(id,lang));return;}
  p.setProperty("SOULKEY_SHARE_EPOCH_"+id,String(Date.now())+"-"+Math.random());
  SK_AUDIO_LANGUAGES.forEach(function(code){p.deleteProperty(skShareKey_(id,code));});
}
// Retain the v154 epoch as a compatibility fence. Glossary writes no longer
// revoke all lessons. QA, draft and Final changes invalidate their own entries.
function skShareApprovedReview_(id,lang,review){
  if(lang==="en")return review==="approved_english_final";
  const period=Number((String(id).match(/^P(\d+)-/)||[])[1]);
  return review==="approved_full_semantic" ||
    (period>=266&&review==="approved_modal_best_effort") ||
    (period<266 && review==="approved_risk_based_not_full");
}
// Read one consistent snapshot for the site, status and scheduler. Never scan Drive here.
function skShareReadEntry_(id,lang,snapshot){
  try{
    const key=skShareKey_(id,lang);
    const raw=snapshot?snapshot[key]:PropertiesService.getScriptProperties().getProperty(key);
    if(!raw)return null;
    const epoch=snapshot?(snapshot["SOULKEY_SHARE_EPOCH_"+id]||"")+"|"+
      (lang==="en"?"":snapshot.SOULKEY_SHARE_TERMS_EPOCH||""):skShareEpoch_(id,lang);
    const r=JSON.parse(raw);
    return skShareEntryValid_(id,lang,r,epoch)?r:null;
  }catch(_){return null;}
}
function skShareEntryValid_(id,lang,r,epoch){
    const f=r&&r.file;
    return !!(r&&r.task_id===id&&r.language===lang&&r.epoch===epoch&&
      /^[a-f0-9]{64}$/.test(r.sha)&&skShareApprovedReview_(id,lang,r.review)&&
      f&&f.native_verified===true&&f.audio_kind==="formal_aligned"&&f.needs_timing_review===false&&
      f.canonical_name===lang+".mp3"&&/\.mp3$/i.test(f.name)&&!/\.preview\.mp3$/i.test(f.name)&&
      /^[A-Za-z0-9_-]{12,}$/.test(f.id)&&Number.isSafeInteger(Number(f.size))&&Number(f.size)>0&&
      String(f.url||"").split(/[?#]/)[0]==="https://drive.google.com/file/d/"+f.id+"/view");
}
function skShareRead_(id){
  const selected=soulkeyNextSelectedCodes_(id,"audio");
  const snapshot=PropertiesService.getScriptProperties().getProperties();
  const files=/^P266-L(?:01|03|04)$/.test(id)?
    skP266ShareFiles_(id,selected,snapshot):
    selected.map(function(lang){return skShareReadEntry_(id,lang,snapshot);})
      .filter(Boolean).map(function(r){return r.file;});
  const result={ok:true,task_id:id,groups:[{key:"audio",label:"音檔",files:files}],
    total_files:files.length,server_time:new Date().toISOString(),central_index:true};
  if(/^P266-L(?:01|03|04)$/.test(id)&&files.length){
    const p=PropertiesService.getScriptProperties();
    const key="SOULKEY_P266_SHARE_SNAPSHOT_"+id;
    const stamp=String(snapshot["SOULKEY_SHARE_EPOCH_"+id]||"")+"|"+String(snapshot.SOULKEY_SHARE_TERMS_EPOCH||"");
    const existing=skP266FastShare_(id);
    const merged={};
    existing.groups[0].files.forEach(function(f){merged[f.canonical_name]=f;});
    files.forEach(function(f){merged[f.canonical_name]=f;});
    p.setProperty(key,JSON.stringify({stamp:stamp,files:Object.values(merged),time:result.server_time}));
    return skP266FastShare_(id);
  }
  return result;
}
// Authenticated Studio read: no Drive, Sheets, copies, or translation work.
function skP266FastShare_(id){
  const p=PropertiesService.getScriptProperties();
  let files=[],time="";
  try{
    const cached=JSON.parse(p.getProperty("SOULKEY_P266_SHARE_SNAPSHOT_"+id)||"null");
    const stamp=String(p.getProperty("SOULKEY_SHARE_EPOCH_"+id)||"")+"|"+
      String(p.getProperty("SOULKEY_SHARE_TERMS_EPOCH")||"");
    if(cached&&cached.stamp===stamp&&Array.isArray(cached.files)){
      time=String(cached.time||"");
      files=cached.files.filter(function(f){
        return f&&f.viewer_verified===true&&/^(en|es|th|id|km|vi)\.mp3$/.test(f.canonical_name)&&
          Number(f.size)>0&&f.url==="https://drive.google.com/file/d/"+f.id+"/view"&&
          (f.audio_kind==="draft_unverified"||f.audio_kind==="formal_aligned");
      });
    }
  }catch(_){}
  return {ok:true,task_id:id,groups:[{key:"audio",label:"音檔",files:files}],
    total_files:files.length,server_time:time,central_index:true,share_snapshot_ready:!!time};
}
// The owner authorized sharing finished draft audio for these three lessons.
// Use distinct view-only copies. The older classroom directories may grant
// editor access by inheritance; do not change those directories or their files.
function skP266ShareFiles_(id,selected,snapshot){
  const properties=PropertiesService.getScriptProperties();
  let source=null,terms=null;
  function draftFile(lang){
    if(lang==="en")return null;
    if(source===null)source=soulkeyNextSources_(id).find(function(s){return s.task===id;})||false;
    if(!source)return null;
    if(terms===null)terms=skNQTerms_();
    const requested=skAudioPayload_(source,lang,terms);
    const receipt=skAudioReceipt_(source,lang);
    if(!requested||!receipt||receipt.status!=="done"||
       !/^[a-f0-9]{64}$/.test(requested.sha)||
       receipt.source_sha256!==requested.sha||receipt.release_tag!==requested.tag||
       !receipt.mp3_drive_id)return null;
    const f=DriveApp.getFileById(receipt.mp3_drive_id);
    const filename=id+"-"+lang+"-"+requested.sha.slice(0,16)+".mp3";
    if(!skPlaybackFileValid_(f)||f.getName()!==filename||
       f.getSize()!==Number(receipt.mp3_bytes))return null;
    return {id:f.getId(),name:id+"-"+lang+"-初譯配音_未驗收.mp3",size:f.getSize(),
      canonical_name:lang+".mp3",audio_kind:"draft_unverified",
      native_verified:false,needs_timing_review:false};
  }
  function publicViewer(f){
    return f.getSharingAccess()===DriveApp.Access.ANYONE_WITH_LINK&&
      f.getSharingPermission()===DriveApp.Permission.VIEW;
  }
  function viewOnly(row,lang){
    const marker="SoulKey-P266-READONLY:"+id+":"+lang+":"+row.id;
    const key="SOULKEY_P266_READONLY_"+id+"_"+lang;
    const folderKey="SOULKEY_P266_READONLY_FOLDER";
    function valid(f){
      return skPlaybackFileValid_(f)&&f.getDescription()===marker&&
        f.getSize()===Number(row.size)&&publicViewer(f);
    }
    function fromCache(){
      try{
        const cached=properties.getProperty(key);
        if(!cached)return null;
        const f=DriveApp.getFileById(cached);
        return valid(f)?f:null;
      }catch(_){return null;}
    }
    let copy=fromCache();
    if(!copy){
      const lock=LockService.getUserLock();
      if(!lock.tryLock(1500))return null;
      try{
        copy=fromCache();
        if(!copy){
          const original=DriveApp.getFileById(row.id);
          if(!skPlaybackFileValid_(original)||original.getSize()!==Number(row.size))return null;
          const folderId=properties.getProperty(folderKey);
          const folder=folderId?DriveApp.getFolderById(folderId):
            DriveApp.createFolder("SoulKey 第266期｜唯讀分享音檔");
          if(folder.getSharingAccess()!==DriveApp.Access.PRIVATE)return null;
          if(!folderId)properties.setProperty(folderKey,folder.getId());
          copy=original.makeCopy(row.name,folder);
          copy.setDescription(marker);
          copy.setSharing(DriveApp.Access.ANYONE_WITH_LINK,DriveApp.Permission.VIEW);
          if(!valid(copy))return null;
          properties.setProperty(key,copy.getId());
        }
      }finally{lock.releaseLock();}
    }
    const fileId=copy.getId();
    return Object.assign({},row,{id:fileId,url:"https://drive.google.com/file/d/"+fileId+"/view",
      viewer_verified:true});
  }
  const files=[];
  selected.forEach(function(lang){
    try{
      const formal=skShareReadEntry_(id,lang,snapshot);
      const row=formal?formal.file:draftFile(lang);
      const verified=row?viewOnly(row,lang):null;
      if(verified)files.push(verified);
    }catch(e){Logger.log("[P266-SHARE] "+id+"/"+lang+" "+String(e.message||e).slice(0,100));}
  });
  // If a newer approved edition displaced one while copying, do not return a
  // stale formal link. The next request will recheck the same exact revision.
  return files.filter(function(f){
    if(f.audio_kind!=="formal_aligned")return true;
    const lang=f.canonical_name.slice(0,2);
    const previous=skShareReadEntry_(id,lang,snapshot);
    const current=skShareReadEntry_(id,lang);
    return previous&&current&&previous.file.id===current.file.id;
  });
}
// Owner-only Apps Script Execution API verification; not a public bridge action.
function soulkeyP266ShareReadback(id){
  if(!/^P266-L(?:01|03|04)$/.test(String(id||"")))return {ok:false};
  return skShareRead_(id);
}
// Data-free diagnostics and publication use exactly the same checks. A read error
// may defer repair, but must never remove an unrelated or newer delivery.
function skShareProof_(lesson,lang,receipt,requested,out,allowDirect){
  const id=lesson.task;
  const direct=allowDirect===true&&lang!=="en"&&requested&&requested.review==="not_approved"&&skP267DirectAudio_(id);
  const tier=direct?"unverified":"formal";
  out.review=requested?requested.review:"missing";
  out.current_receipt=!!(requested&&(direct||skShareApprovedReview_(id,lang,requested.review))&&receipt&&
    receipt.status==="done"&&receipt.release_tag===requested.tag&&
    receipt.source_sha256===requested.sha&&receipt.mp3_drive_id);
  out.state=out.current_receipt?"done":requested?"no_current_receipt":"waiting_draft";
  out.manuscript=!!(out.current_receipt&&skAudioVerifiedSource_(lesson,lang,requested,direct));
  if(!out.manuscript)return null;
  const proof=skPlaybackReceipt_(lesson,lang);
  out.playback=!!(proof&&proof.status==="copied"&&proof.tier===tier&&
    proof.source_status==="done"&&proof.sha===requested.sha&&proof.release_tag===requested.tag&&
    proof.review===requested.review&&proof.source_mp3_id===receipt.mp3_drive_id&&
    proof.dest_mp3_id&&proof.dest_mp3_id!==receipt.mp3_drive_id);
  if(!out.playback)return null;
  const source=DriveApp.getFileById(receipt.mp3_drive_id);
  const file=DriveApp.getFileById(proof.dest_mp3_id);
  const marker=skPlaybackOwned_(file),parents=file.getParents();
  const size=Number(source.getSize()),copySize=Number(file.getSize());
  out.source_mp3=!!(skPlaybackFileValid_(source)&&source.getName()===requested.tag+".mp3"&&
    (!receipt.mp3_bytes||size===Number(receipt.mp3_bytes)));
  out.classroom=!!(skPlaybackFileValid_(file)&&size===copySize&&marker&&marker.task===id&&
    marker.lang===lang&&marker.tag===requested.tag&&marker.sha===requested.sha&&
    marker.review===requested.review&&marker.tier===tier&&
    marker.source_mp3_id===receipt.mp3_drive_id&&file.getName()===proof.dest_filename&&
    parents.hasNext()&&parents.next().getId()===proof.classroom_folder_id);
  out.files_valid=out.source_mp3&&out.classroom;
  if(!out.files_valid)return null;
  return {task_id:id,language:lang,epoch:requested.share_epoch,sha:requested.sha,review:requested.review,
    file:{id:file.getId(),name:file.getName(),canonical_name:lang+".mp3",
      needs_timing_review:false,audio_kind:direct?"draft_unverified":"formal_aligned",native_verified:!direct,
      url:file.getUrl(),size:copySize,group_key:"audio",group_label:"音檔"}};
}
// A distinct delivery proof for the explicit P267 direct-draft exception.
 // This never creates a formal share-index entry or approves the translation.
function skP267DirectEntry_(lesson,lang,terms,snapshot){
  if(!lesson||!skP267DirectAudio_(lesson.task))return null;
  const formal=skShareReadEntry_(lesson.task,lang,snapshot);
  if(formal)return formal;
  if(lang==="en")return null;
  try{
    const requested=skAudioPayload_(lesson,lang,terms);
    if(!requested||requested.review!=="not_approved")return null;
    requested.share_epoch=skShareEpoch_(lesson.task,lang);
    return skShareProof_(lesson,lang,skAudioReceipt_(lesson,lang),requested,{},true);
  }catch(_){return null;}
}
function skP267DirectDeliveryEntries_(lesson,snapshot,plans){
  if(!lesson||!skP267DirectAudio_(lesson.task))return null;
  const langs=soulkeyNextSelectedCodes_(lesson.task,"audio",plans),terms=skNQTerms_(),entries=[];
  for(const lang of langs){
    const e=skP267DirectEntry_(lesson,lang,terms,snapshot);
    if(!e)return null;
    entries.push(e);
  }
  return entries.length?entries:null;
}
function skSharePublish_(lesson,lang,receipt,requested){
  const id=lesson.task;
  if(!skShareModern_(id)||!requested||requested.share_epoch!==skShareEpoch_(id,lang))return false;
  const value=skShareProof_(lesson,lang,receipt,requested,{});
  if(!skShareEntryValid_(id,lang,value,skShareEpoch_(id,lang)))return false;
  const p=PropertiesService.getScriptProperties(),key=skShareKey_(id,lang);
  const json=JSON.stringify(value);
  if(p.getProperty(key)!==json)p.setProperty(key,json);
  return true;
}
// An authenticated inspection writes nothing. Repairs restore only the derived
// index. They never dispatch translation, synthesis or a fresh classroom copy.
// Owner-requested share message: make separate viewer-only copies of an
// already fully delivered lesson. Never change original/classroom permissions.
// Signed route only, no course text or links in workflow log results.
function skPrepareP267ViewerShare_(id){
  if(!/^P267-L0[1-4]$/.test(String(id||"")))
    return {ok:false,stage:"native_sheets",reason:"outside_share_scope"};
  const props=PropertiesService.getScriptProperties(),lock=LockService.getUserLock();
  if(!lock.tryLock(1500))return {ok:false,stage:"native_sheets",reason:"busy"};
  try{
    const selected=soulkeyNextSelectedCodes_(id,"audio");
    if(selected.length!==6||!["en","es","id","km","vi","th"].every(x=>selected.indexOf(x)>=0))
      return {ok:false,stage:"native_sheets",reason:"six_language_plan_required"};
    const snapshot=props.getProperties();
    const direct=typeof skP267DirectAudio_==="function"&&skP267DirectAudio_(id);
    const lesson=direct?soulkeyNextSources_(id,true).find(x=>x.task===id):null;
    const terms=direct?skNQTerms_():null;
    const entries=selected.map(lang=>direct?skP267DirectEntry_(lesson,lang,terms,snapshot):skShareReadEntry_(id,lang,snapshot));
    if(entries.some(x=>!x))return {ok:true,stage:"native_sheets",mode:"prepare_lesson_share",reason:"formal_lesson_not_complete",result:{ok:true,ready:false}};
    const folderKey="SOULKEY_P267_VIEWER_SHARE_FOLDER";
    const folderName="SoulKey P267 official viewer audio";
    const folderId=props.getProperty(folderKey);
    let folder=folderId?DriveApp.getFolderById(folderId):DriveApp.createFolder(folderName);
    if(!folder||folder.getSharingAccess()!==DriveApp.Access.PRIVATE||folder.getName()!==folderName)
      return {ok:false,stage:"native_sheets",reason:"viewer_folder_not_private"};
    if(!folderId)props.setProperty(folderKey,folder.getId());
    let verified=0;
    for(const e of entries){
      const lang=e.language,row=e.file,original=DriveApp.getFileById(row.id);
      const own=skPlaybackOwned_(original);
      if(!skPlaybackFileValid_(original)||!own||own.task!==id||own.lang!==lang||
         own.sha!==e.sha||own.review!==e.review||own.tier!==(e.review==="not_approved"?"unverified":"formal")||
         original.getName()!==row.name||Number(original.getSize())!==Number(row.size))
        return {ok:false,stage:"native_sheets",reason:"formal_source_verification_failed"};
      const key="SOULKEY_P267_VIEWER_SHARE_"+id+"_"+lang;
      const marker="SoulKey-P267-VIEWER:"+id+":"+lang+":"+row.id+":"+e.sha;
      let copy=null;
      const cached=props.getProperty(key);
      if(cached){
        try{
          const found=DriveApp.getFileById(cached);
          if(skPlaybackFileValid_(found)&&found.getDescription()===marker&&
             Number(found.getSize())===Number(row.size)&&found.getName()===row.name)copy=found;
        }catch(_){}
      }
      if(!copy){
        const existing=folder.getFilesByName(row.name);
        while(existing.hasNext()){
          const found=existing.next();
          if(skPlaybackFileValid_(found)&&found.getDescription()===marker&&
             Number(found.getSize())===Number(row.size)){copy=found;break;}
        }
      }
      if(!copy){copy=original.makeCopy(row.name,folder);copy.setDescription(marker);}
      // Remember the exact copy before making it public, so safe retries reuse it.
      props.setProperty(key,copy.getId());
      if(copy.getSharingAccess()!==DriveApp.Access.ANYONE_WITH_LINK||
         copy.getSharingPermission()!==DriveApp.Permission.VIEW)
         copy.setSharing(DriveApp.Access.ANYONE_WITH_LINK,DriveApp.Permission.VIEW);
      const current=direct?skP267DirectEntry_(lesson,lang,terms,null):skShareReadEntry_(id,lang);
      if(!current||current.sha!==e.sha||current.file.id!==row.id||current.epoch!==e.epoch||
         !skPlaybackFileValid_(copy)||copy.getDescription()!==marker||
         Number(copy.getSize())!==Number(row.size)||
         copy.getSharingAccess()!==DriveApp.Access.ANYONE_WITH_LINK||
         copy.getSharingPermission()!==DriveApp.Permission.VIEW)
        return {ok:false,stage:"native_sheets",reason:"viewer_copy_unverified"};
      verified++;
    }
    return {ok:true,stage:"native_sheets",mode:"prepare_lesson_share",reason:verified===6?"viewer_links_ready":"viewer_copy_partial",result:{ok:verified===6,ready:verified===6}};
  }catch(_){return {ok:false,stage:"native_sheets",reason:"viewer_copy_deferred"};}
  finally{lock.releaseLock();}
}
function skShareRepairLesson_(id,apply){
  if(!/^P\d+-L\d+$/.test(id)||!skShareModern_(id)||
    !readTasks_().some(function(t){return t.id===id&&t.en==="完成";}))
    return {ok:false,reason:"registered_english_final_required",rows:[]};
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return {ok:false,reason:"busy",rows:[]};
  try{
    const source=soulkeyNextSources_(id).find(function(x){return x.task===id;});
    if(!source)return {ok:false,reason:"english_final_missing",rows:[]};
    const terms=skNQTerms_(),rows=[];
    soulkeyNextSelectedCodes_(id,"audio").forEach(function(lang){
      const current=skShareReadEntry_(id,lang);
      const out={task:id,lang:lang,language:lang,indexed:!!current,repaired:false,share_ready:false};
      try{
        const epoch=skShareEpoch_(id,lang),requested=skAudioPayload_(source,lang,terms);
        if(requested)requested.share_epoch=epoch;
        const receipt=skAudioReceipt_(source,lang);
        const value=skShareProof_(source,lang,receipt,requested,out);
        function matches(r){
          return !!(r&&value&&value.epoch===r.epoch&&value.sha===r.sha&&value.review===r.review&&
            value.file.id===r.file.id&&value.file.name===r.file.name&&Number(value.file.size)===Number(r.file.size));
        }
        if(apply===true&&value&&!matches(current)&&epoch===skShareEpoch_(id,lang))
          out.repaired=skSharePublish_(source,lang,receipt,requested);
        const latest=skShareReadEntry_(id,lang);
        out.indexed_after=!!latest;
        out.share_ready=matches(latest);
      }catch(e){out.error="verification_unavailable";}
      rows.push(out);
    });
    const ready=rows.length>0&&rows.every(function(r){return r.share_ready;});
    return {ok:true,task:id,apply:apply===true,ready:ready,rows:rows};
  }finally{lock.releaseLock();}
}
// Preserve the narrow manual entry point from the v153 production snapshot.
function soulkeyRepair265ShareIndex(taskId,apply){
  if(!/^P265-L0[123]$/.test(String(taskId)))throw new Error("only_existing_p265_l01_l03");
  return skShareRepairLesson_(taskId,apply===true);
}
function skAudioReceipt_(lesson,lang){
  return readJsonFile_(lesson.folder,"sheets.native_tts."+lang+".json");
}
function skAudioSaveReceipt_(lesson,lang,record){
  const name="sheets.native_tts."+lang+".json";
  writeTextFile_(lesson.folder,name,JSON.stringify(record,null,2),
    "application/json");
}
function skAudioImport_(lesson,lang,requested,release){
  const meta=skAudioAssetByName_(release,"voice.result.json");
  const raw=skAudioAsset_(meta);
  const result=JSON.parse(Utilities.newBlob(raw).getDataAsString("UTF-8"));
  if(result.task_id!==lesson.task || result.language!==lang ||
     result.release_tag!==requested.tag ||
     result.source_sha256!==requested.sha ||
     !result.files || !["done","needs_review"].includes(result.status))
    throw new Error("private_tts_source_or_result_mismatch");
  const audioFolder=cachedChildFolder_(
    lessonFolders_(lesson.task).lesson,"04_音檔");
  const base=lesson.task+"-"+lang+"-"+requested.sha.slice(0,16);
  const extension=result.status==="done"?"mp3":"preview.mp3";
  const mp3Name="voice."+extension;
  const mp3Bytes=skAudioAssetChecked_(
    skAudioAssetByName_(release,mp3Name),result.files[mp3Name]);
  const description="SoulKey Sheets-first Edge TTS private release; "+
    requested.tag+"; semanticQA="+requested.review;
  const mp3=skAudioCanonicalFile_(audioFolder,base+"."+extension,
    Utilities.newBlob(mp3Bytes,"audio/mpeg"),description);
  // Make the verified MP3 a first-class deliverable. The original synchronous
  // path fetched and uploaded all WAV chunks (often >60 MB) BEFORE writing
  // the MP3 receipt, which exceeded the signed bridge's 300-second limit and
  // prevented the automatic "所有口譯檔案" copy despite successful synthesis.
  // WAV remains archived, immutable and recoverable from the private release.
  let audioStatus=result.status,issue="",savedMp3=mp3;
  let archivedWavParts=0;
  if(result.status==="done"){
    try{
      const chunks=result.wav_chunks||[];
      if(!Array.isArray(chunks)||!chunks.length||chunks.length>30)
        throw new Error("invalid_voice_wav_chunks");
      let observed=0;
      chunks.forEach(function(name){
        const asset=skAudioAssetByName_(release,name);
        const proof=result.files&&result.files[name];
        if(!proof || !Number.isFinite(Number(proof.bytes)) ||
           Number(proof.bytes)<=0 || Number(asset.size)!==Number(proof.bytes))
          throw new Error("wav_release_manifest_mismatch");
        observed+=Number(proof.bytes);
      });
      if(observed!==Number(result.wav_bytes))
        throw new Error("wav_parts_total_mismatch");
      archivedWavParts=chunks.length;
    }catch(e){
      // A missing or corrupt WAV *release* is still a review issue. Retain
      // the valid MP3 as explicitly unverified, never silently publish it.
      audioStatus="needs_review";
      issue="wav_import_failed:"+String(e&&e.message||e).slice(0,140);
      savedMp3=skAudioCanonicalFile_(audioFolder,base+".preview.mp3",
        Utilities.newBlob(mp3Bytes,"audio/mpeg"),description);
    }
  }
  const output={
    task_id:lesson.task,language:lang,status:audioStatus,
    issue:issue,source_sha256:requested.sha,release_tag:requested.tag,
    semantic_review_scope:requested.review,
    mp3_drive_id:savedMp3.getId(),mp3_bytes:mp3Bytes.length,wav_drive_id:null,
    wav_archived_release_tag:archivedWavParts?requested.tag:null,
    wav_archived_parts:archivedWavParts,
    source_duration_seconds:Number(result.source_duration_seconds),
    timing:result.timing,
    imported_at:soulkeyNextNow_()
  };
  skAudioSaveReceipt_(lesson,lang,output);
  return output;
}
// GH Actions may finish with "failure" long before the former two-hour
// missing-release timeout. Detect only the LATEST run for the exact source
// revision; never relaunch a queued/in-progress run or a stale old failure.
function skAudioLatestRun_(lesson,lang,requested,receipt,runs){
  const dispatched=Date.parse(
    String(receipt&&receipt.dispatched_at||"").replace(" ","T")+"+08:00");
  if(!Number.isFinite(dispatched))return null;
  const label="SoulKey TTS "+lesson.task+"-"+lang+"-"+
    requested.sha.slice(0,8);
  const candidates=(runs||[]).filter(function(run){
    const created=Date.parse(String(run.created_at||""));
    return run.display_title===label && Number.isFinite(created) &&
      created+15000>=dispatched;
  }).sort(function(a,b){
    return Date.parse(b.created_at)-Date.parse(a.created_at);
  });
  return candidates[0]||null;
}
function skAudioLatestRunFailed_(lesson,lang,requested,receipt,runs){
  const latest=skAudioLatestRun_(lesson,lang,requested,receipt,runs);
  return !!latest && latest.status==="completed" &&
    ["failure","cancelled","timed_out","startup_failure"]
      .indexOf(String(latest.conclusion||""))>=0;
}

function skAudioHasActiveRun_(lesson,lang,requested,runs){
  const label="SoulKey TTS "+lesson.task+"-"+lang+"-"+requested.sha.slice(0,8);
  return (runs||[]).some(function(r){
    return r.display_title===label && r.status!=="completed";
  });
}

// Durable, exact-release recovery. Queued at dispatch, not at callback,
// so a missing callback cannot make a completed artifact invisible forever.
function skAudioRecoveryKey_(task,lang){return "SOULKEY_AUDIO_RECOVERY_"+task+"_"+lang;}
function skAudioRecoveryRead_(raw){
  try{const x=JSON.parse(raw||"null");return x&&typeof x==="object"?x:null;}catch(_){return null;}
}
function skAudioRecoveryValid_(x){
  return !!(x&&/^P\d+-L\d+(?:-R\d+)?$/.test(x.task)&&
    SK_AUDIO_LANGUAGES.indexOf(x.lang)>=0&&typeof x.tag==="string"&&
    x.tag.indexOf(x.task+"-"+x.lang+"-")===0&&/^[a-f0-9]{16}$/.test(x.tag.slice(-16))&&
    x.tag.length===x.task.length+x.lang.length+18&&
    Number.isFinite(x.first_at)&&Number.isFinite(x.next_at)&&
    Number.isSafeInteger(x.attempts)&&x.attempts>=0);
}
// Serialize the small journal independently of the long Drive/translation lock.
// Never perform an import, create a trigger or take a ScriptLock inside this lock.
function skAudioJournal_(change){
  const lock=typeof LockService!=="undefined"&&LockService.getUserLock?LockService.getUserLock():null;
  if(lock&&!lock.tryLock(3000))throw Error("audio_journal_busy");
  try{return change();}finally{if(lock)lock.releaseLock();}
}
function skAudioRecoveryEnqueue_(task,lang,tag,completion){
  return skAudioJournal_(function(){
  const p=PropertiesService.getScriptProperties(),key=skAudioRecoveryKey_(task,lang);
  const previous=skAudioRecoveryRead_(p.getProperty(key));
  const now=Date.now();
  if(skAudioRecoveryValid_(previous)){
    if(completion&&previous.tag!==tag)return false;
    if(previous.tag===tag){
      if(completion&&previous.reason==="awaiting_release"){
        previous.next_at=now;
        previous.reason="release_reported";
        p.setProperty(key,JSON.stringify(previous));
      }
      return true;
    }
  }
  const row={task:task,lang:lang,tag:tag,first_at:now,next_at:now+4*60000,attempts:0,reason:"awaiting_release"};
  if(!skAudioRecoveryValid_(row))return false;
  if(completion){row.next_at=now;row.reason="release_reported";}
  p.setProperty(key,JSON.stringify(row));
  return true;
  });
}
function skAudioRecoveryDone_(task,result){
  return !!(result&&result.ok&&
    (result.status==="needs_review"||
      (result.status==="done"&&result.classroom_playback==="copied"&&
        (!skShareModern_(task)||result.share_ready||result.draft_delivery))));
}
function skAudioRecoveryFinish_(task,lang,tag,result,fromWatchdog){
  return skAudioJournal_(function(){
  const p=PropertiesService.getScriptProperties(),key=skAudioRecoveryKey_(task,lang);
  const row=skAudioRecoveryRead_(p.getProperty(key));
  if(!skAudioRecoveryValid_(row)||row.tag!==tag)return;
  const now=Date.now();
  const reason=String(result&&result.reason||"import_or_copy_not_confirmed");
  if(skAudioRecoveryDone_(task,result)||["source_revision_changed","lane_no_longer_selected"].indexOf(reason)>=0){
    p.deleteProperty(key);
    const state=!skAudioRecoveryDone_(task,result)?"superseded":
      result.status==="needs_review"?"needs_review":result.draft_delivery?"draft_copied":"complete";
    p.setProperty("SOULKEY_AUDIO_RECOVERY_LAST",JSON.stringify({task:task,lang:lang,
      state:state,at:now,reason:state==="complete"?"verified_delivery":state==="superseded"?reason:state}));
    return;
  }
  if(fromWatchdog){
    row.attempts++;
    const mins=reason==="busy"?2:Math.min(20,Math.pow(2,Math.min(row.attempts,5)));
    row.next_at=now+mins*60000;
  }
  // Only retain operational codes; errors may contain provider URLs or data.
  row.reason=/^[a-z0-9_]{1,120}$/.test(reason)?reason:"import_exception";
  p.setProperty(key,JSON.stringify(row));
  p.setProperty("SOULKEY_AUDIO_RECOVERY_LAST",JSON.stringify({task:task,lang:lang,state:"deferred",at:now,reason:row.reason}));
  return true;
  });
}
function skAudioRecoveryRows_(){
  return skAudioJournal_(function(){
  const p=PropertiesService.getScriptProperties();
  if(p.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return [];
  const props=p.getProperties(),now=Date.now(),candidates=[];
  Object.keys(props).filter(function(k){return /^SOULKEY_AUDIO_RECOVERY_P\d+-L\d+(?:-R\d+)?_[a-z]+$/.test(k);}).forEach(function(k){
    const x=skAudioRecoveryRead_(props[k]);
    if(!skAudioRecoveryValid_(x)||k!==skAudioRecoveryKey_(x.task,x.lang))return;
    if(now-x.first_at>12*60*60000){
      // Bounded state; retain a diagnostic instead of retrying indefinitely.
      p.deleteProperty(k);
      p.setProperty("SOULKEY_AUDIO_RECOVERY_LAST",JSON.stringify({task:x.task,lang:x.lang,state:"expired",at:now,reason:x.reason}));
    }else candidates.push(x);
  });
  candidates.sort(function(a,b){return a.next_at-b.next_at||a.first_at-b.first_at;});
  return candidates;
  });
}
function soulkeyNextAudioRecoveryTick_(){
  const x=skAudioRecoveryRows_()[0];
  if(!x||x.next_at>Date.now())return null;
  let result;
  // expectedTag is mandatory. NativeAudioTick's exact-tag path cannot enter
  // synthesis dispatch. A changed source/plan never imports an older release.
  try{result=soulkeyNextAudioTick(x.task,x.lang,null,x.tag);}
  catch(_){result={ok:false,reason:"import_exception"};}
  skAudioRecoveryFinish_(x.task,x.lang,x.tag,result,true);
  return Object.assign({},result,{recovery_attempted:true,recovery_task:x.task,recovery_language:x.lang});
}
// The coordinator lease permits only one drain. Yield the script lock between
// files. A lost callback only ever causes an exact-tag import, never dispatch.
function skAudioRecoveryBatch_(){
  const started=Date.now();
  const out={ok:true,attempted:0,imported:0,repaired:0,finished:0,reason:"audio_recovery_batch"};
  while(out.attempted<4&&Date.now()-started<75000){
    const r=soulkeyNextAudioRecoveryTick_();
    if(!r)break;
    out.attempted++;
    out.imported+=Number(r.imported||0);
    out.repaired+=Number(r.repaired||0);
    if(skAudioRecoveryDone_(r.recovery_task,r))out.finished++;
    if(r.reason==="busy")break;
  }
  if(!out.attempted)return null;
  const rows=skAudioRecoveryRows_();
  out.pending_audio=rows.length;
  out.wake_soon=!!rows.length&&rows[0].next_at<=Date.now()+60000;
  return out;
}
function skAudioRotateAfter_(lanes,previous){
  const next=lanes.findIndex(function(x){return x.key===previous;})+1;
  return lanes.slice(next).concat(lanes.slice(0,next));
}

// Per-dispatch, scoped, short-lived completion capability. It authorizes only
// importing an existing exact revision, never synthesis or general control.
function skAudioCallbackKey_(nonce){return "SOULKEY_AUDIO_CALLBACK_"+nonce;}
function skAudioNewCallback_(task,lang,tag){
  const nonce=(Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,"").toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(nonce))throw Error("callback_nonce_generation_failed");
  PropertiesService.getScriptProperties().setProperty(skAudioCallbackKey_(nonce),JSON.stringify({task:task,lang:lang,tag:tag,expires:Date.now()+6*60*60*1000}));
  return nonce;
}
function skAudioCallbackCleanup_(props){
  const now=Date.now(),last=Number(props.getProperty("SOULKEY_AUDIO_CALLBACK_CLEANUP_AT")||0);
  if(now-last<6*60*60*1000)return;
  const all=props.getProperties();
  Object.keys(all).filter(function(k){return /^SOULKEY_AUDIO_CALLBACK_[a-f0-9]{64}$/.test(k);}).forEach(function(k){
    try{if(Number(JSON.parse(all[k]).expires)<=now)props.deleteProperty(k);}catch(_){props.deleteProperty(k);}
  });
  props.setProperty("SOULKEY_AUDIO_CALLBACK_CLEANUP_AT",String(now));
}
function skAudioCompletion_(task,lang,tag,nonce){
  task=String(task||"");lang=String(lang||"");tag=String(tag||"");nonce=String(nonce||"");
  const denied={ok:false,reason:"invalid_or_expired_callback"};
  if(!/^P\d+-L\d+(?:-R\d+)?$/.test(task)||SK_AUDIO_LANGUAGES.indexOf(lang)<0||!/^[a-f0-9]{64}$/.test(nonce)||tag.length>100)return denied;
  const props=PropertiesService.getScriptProperties(),key=skAudioCallbackKey_(nonce);
  let grant;try{grant=JSON.parse(props.getProperty(key)||"null");}catch(_){return denied;}
  if(!grant||grant.task!==task||grant.lang!==lang||grant.tag!==tag||!Number.isFinite(Number(grant.expires))||Number(grant.expires)<=Date.now())return denied;
  if(grant.result)return grant.result;
  try{
    if(!skAudioRecoveryEnqueue_(task,lang,tag,true)){
      props.deleteProperty(key);
      return {ok:false,reason:"source_revision_changed"};
    }
  }catch(_){Logger.log("[AUDIO-RECOVERY] journal write deferred");}
  // A second callback or watchdog may be running: the existing script lock
  // makes import idempotent, and an obsolete source is always rejected.
  let r;try{r=soulkeyNextAudioTick(task,lang,null,tag);}catch(_){r={ok:false,reason:"import_exception"};}
  const result={ok:!!r.ok,status:String(r.status||""),imported:Number(r.imported||0),classroom_playback:String(r.classroom_playback||""),share_ready:!!r.share_ready,draft_delivery:!!r.draft_delivery,reason:String(r.reason||"").slice(0,150)};
  const done=skAudioRecoveryDone_(task,result);
  try{
    if(skAudioRecoveryFinish_(task,lang,tag,result,false)&&props.getProperty("SOULKEY_NEXT_ENABLED")==="yes")
      result.recovery_queued=true;
  }catch(_){Logger.log("[AUDIO-RECOVERY] result journal deferred");}
  if(done){grant.result=result;grant.expires=Math.min(Number(grant.expires),Date.now()+60*60*1000);props.setProperty(key,JSON.stringify(grant));}
  else if(result.reason==="source_revision_changed")props.deleteProperty(key);
  if(result.recovery_queued)soulkeyNextWake_("audio_completion");
  return result;
}
// A valid preview is not terminal if its exact missing WAV asset has since arrived.
function skAudioMissingWavReady_(receipt,requested){
  if(!receipt||receipt.status!=="needs_review"||receipt.release_tag!==requested.tag||
     receipt.source_sha256!==requested.sha)return false;
  const missing=String(receipt.issue||"").match(/^wav_import_failed:release_missing_asset:(voice\.wav\.part[0-9]{3})$/);
  if(!missing)return false;
  try{
    const release=skAudioRelease_(requested.tag);
    return !!(release&&skAudioAssetByName_(release,missing[1]));
  }catch(_){return false;}
}
function soulkeyNextAudioTick(focusTask,focusLanguage,expectedRevision,expectedTag){
  const invocationMode=typeof focusTask==="string"?"manual":"scheduled";
  focusTask=soulkeyNextNormalizeTask_(focusTask);
  focusLanguage=(typeof focusLanguage==="string" &&
    SK_AUDIO_LANGUAGES.indexOf(focusLanguage)>=0)?focusLanguage:"";
  if(expectedTag&&(!focusTask||!focusLanguage))
    return {ok:false,reason:"invalid_import_scope"};
  soulkeyNextHeartbeat_("audio","started",invocationMode,
    focusTask+"/"+focusLanguage);
  if(PropertiesService.getScriptProperties()
      .getProperty("SOULKEY_NEXT_ENABLED")!=="yes")
    return {ok:false,reason:"native_next_not_enabled"};
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000)){
    soulkeyNextHeartbeat_("audio","busy",invocationMode,
      focusTask+"/"+focusLanguage);
    return {ok:false,reason:"busy"};
  }
  let runError=null;
  try{
    let sources=soulkeyNextSources_(focusTask,true).filter(function(source){
      return focusTask?source.task===focusTask:
        Number(source.period)>=SK_NEXT_AUTO_MIN_PERIOD;
    }).sort(function(a,b){
      const newer=Number(b.period)-Number(a.period);
      if(newer)return newer;
      if(a.task==="P261-L02" && b.task!=="P261-L02")return -1;
      if(b.task==="P261-L02" && a.task!=="P261-L02")return 1;
      return a.task.localeCompare(b.task);
    });
    if(!focusTask&&!expectedTag&&Number(PropertiesService.getScriptProperties().getProperty("SOULKEY_NEXT_SEQUENTIAL_FROM_PERIOD")||0)>0){
      const order=soulkeyNextSequentialFocus_(sources,PropertiesService.getScriptProperties());
      if(order){
        sources=sources.filter(x=>x.task===order.task);
        if(!sources.length)return {ok:true,queued:0,imported:0,reason:order.reason};
      }
    }
    if(!sources.length)
      return {ok:true,queued:0,imported:0,reason:"no_p261_english_final"};
    if(expectedRevision && (sources.length!==1 ||
       soulkeyNextSha_(JSON.stringify(sources[0].segments))!==expectedRevision))
      return {ok:false,reason:"source_revision_changed"};
    const terms=skNQTerms_();
    const byTask={};
    readTasks_().forEach(function(row){byTask[row.id]=row;});
    let dispatched=0,playbackAttempts=0,periodicPlaybackChecks=0,repaired=0,pendingAudio=0;
    let privateRuns=null;
    const started=Date.now();
    const props=PropertiesService.getScriptProperties();
    const cursorKey="SOULKEY_NEXT_AUDIO_LAST_LANE";
    try{skAudioCallbackCleanup_(props);}catch(_){Logger.log("[NEXT-AUDIO] callback cleanup deferred");}
    let lanes=[];
    sources.forEach(function(lesson){
      const selected=soulkeyNextSelectedCodes_(lesson.task,"audio");
      SK_AUDIO_LANGUAGES.forEach(function(lang){
        if((!focusLanguage||lang===focusLanguage)&&selected.indexOf(lang)>=0)
          lanes.push({lesson:lesson,lang:lang,key:lesson.task+"/"+lang});
      });
    });
    if(expectedTag&&!lanes.length)return {ok:false,reason:"lane_no_longer_selected"};
    if(!focusTask&&!focusLanguage&&lanes.length){
      const previous=String(props.getProperty(cursorKey)||"");
      lanes=skAudioRotateAfter_(lanes,previous);
    }
    for(let i=0;i<lanes.length;i++){
        if(i>0 && Date.now()-started>90000)
          return {ok:true,queued:dispatched,imported:0,repaired:repaired,pending_audio:pendingAudio,reason:"audio_budget_yield"};
        const lesson=lanes[i].lesson,lang=lanes[i].lang;
        if(!focusTask&&!focusLanguage)props.setProperty(cursorKey,lanes[i].key);
        let requested;
        const shareEpoch=skShareModern_(lesson.task)?skShareEpoch_(lesson.task,lang):"";
        try{
          requested=skAudioPayload_(lesson,lang,terms);
          if(requested)requested.share_epoch=shareEpoch;
        }catch(e){
          Logger.log("[NEXT-AUDIO] "+lesson.task+"/"+lang+" "+
            String(e&&e.message||e).slice(0,150));
          if(expectedTag)return {ok:false,reason:"source_verification_failed"};
          // A transient Drive outage does not establish a source revision change.
          continue;
        }
        if(expectedTag&&!requested)return {ok:false,reason:"current_source_not_ready"};
        if(expectedTag&&requested.tag!==expectedTag)return {ok:false,reason:"source_revision_changed"};
        if(!requested){
          skShareInvalidate_(lesson.task,lang);
          if(focusTask&&focusLanguage)return {ok:false,task:lesson.task,lang:lang,reason:"current_source_not_ready"};
          continue;
        }
        // Explicit current-week exception: complete current DRAFTs may be
        // synthesized as unverified audio. Formal share index remains gated.
        const draftSprint=skDirectAudioSprint_(lesson.task)&&lang!=="en"&&requested.review==="not_approved";
        if(Number(lesson.period)>=262 && lang!=="en" && !draftSprint &&
           ["approved_risk_based_not_full","approved_full_semantic","approved_modal_best_effort"].indexOf(requested.review)<0){
          Logger.log("[NEXT-AUDIO] "+lesson.task+"/"+lang+
            " awaiting current Gemma4 QA; not publishable");
          skShareInvalidate_(lesson.task,lang);
          if(focusTask&&focusLanguage)return {ok:false,task:lesson.task,lang:lang,reason:"awaiting_current_qa"};
          continue;
        }
        try{
          skAudioSaveSource_(lesson,lang,requested);
          if(!draftSprint&&skShareModern_(lesson.task)&&!skShareReadEntry_(lesson.task,lang))
            skShareSaveManuscript_(lesson,lang,requested);
        }catch(e){
          Logger.log("[NEXT-AUDIO] source archive "+lesson.task+" "+lang+": "+
            String(e).slice(0,120));
        }
        const receipt=skAudioReceipt_(lesson,lang);
        const indexed=skShareModern_(lesson.task)?skShareReadEntry_(lesson.task,lang):null;
        if(indexed&&indexed.sha!==requested.sha)skShareInvalidate_(lesson.task,lang);
        if(receipt && receipt.release_tag===requested.tag && receipt.source_sha256===requested.sha &&
           ["done","needs_review"].includes(receipt.status) &&
           receipt.mp3_drive_id){
          // A completed receipt alone is not proof that the Drive output
          // still exists. Resume import/rebuild when a file is gone/stale.
          let verified=false;
          try{
            const file=DriveApp.getFileById(receipt.mp3_drive_id);
            const expectedName=lesson.task+"-"+lang+"-"+
              requested.sha.slice(0,16)+
              (receipt.status==="done"?".mp3":".preview.mp3");
            verified=file.getName()===expectedName &&
              Number(file.getSize())>0 && !file.isTrashed() &&
              (!receipt.mp3_bytes||Number(file.getSize())===Number(receipt.mp3_bytes));
          }catch(e){Logger.log("[NEXT-AUDIO] output needs restore: "+lang);}
          if(verified&&skAudioMissingWavReady_(receipt,requested))verified=false;
          if(verified){
            // Classroom copy is a separate deliverable. Never block
            // SoulKey's original audio from being marked as generated.
            // Missing classroom copies take precedence over daily rechecks
            // of copies that were already verified. Repair at most eight
            // missing copies plus one periodic recheck per audio tick.
            // Rebuild the derived index directly if current proofs already exist.
            if(!draftSprint&&receipt.status==="done"&&skShareModern_(lesson.task)&&!skShareReadEntry_(lesson.task,lang)){
              try{if(skSharePublish_(lesson,lang,receipt,requested)){repaired++;if(focusTask&&focusLanguage)return {ok:true,task:lesson.task,lang:lang,status:"done",imported:0,queued:0,repaired:1,classroom_playback:"copied",share_ready:true};continue;}}catch(e){Logger.log("[SHARE-REPAIR] "+String(e&&e.message||e).slice(0,100));}
            }
            if(playbackAttempts<9){
              const proof=skPlaybackReceipt_(lesson,lang);
              const same=proof && proof.status==="copied" &&
                proof.sha===requested.sha &&
                proof.release_tag===requested.tag &&
                proof.source_status===receipt.status &&
                proof.review===requested.review &&
                proof.tier===((receipt.status==="done" &&
                  ["approved_english_final","approved_risk_based_not_full","approved_full_semantic","approved_modal_best_effort"]
                    .indexOf(requested.review)>=0)?"formal":"unverified") &&
                proof.source_mp3_id===receipt.mp3_drive_id;
              const verifiedAt=Date.parse(String(proof&&proof.last_verified_at||""));
              // Focused, signed repair must verify the current destination
              // even when an old receipt (e.g. legacy 柬文/西班牙 folder)
              // was checked recently. The copy helper remains idempotent.
              const due=!!(focusTask && focusLanguage) ||
                (!draftSprint&&skShareModern_(lesson.task)&&!skShareReadEntry_(lesson.task,lang)) || !same ||
                !Number.isFinite(verifiedAt) ||
                Date.now()-verifiedAt>24*60*60*1000;
              const missingIndex=!draftSprint&&skShareModern_(lesson.task)&&!skShareReadEntry_(lesson.task,lang);
              if(due && (!same || missingIndex || periodicPlaybackChecks<1)){
                playbackAttempts++;
                if(same&&!missingIndex)periodicPlaybackChecks++;
                try{
                  const copy=skPlaybackEnsure_(lesson,lang,receipt,requested,
                    byTask[lesson.task]);
                  if(!draftSprint&&copy.ok&&skShareModern_(lesson.task)&&skSharePublish_(lesson,lang,receipt,requested)&&missingIndex)repaired++;
                  if(focusTask&&focusLanguage)return {ok:!!copy.ok,task:lesson.task,lang:lang,
                    status:receipt.status,imported:0,queued:0,
                    classroom_playback:copy.ok?"copied":"pending",draft_delivery:draftSprint&&!!copy.ok,share_ready:!!(copy.ok&&skShareReadEntry_(lesson.task,lang)),reason:copy.reason||""};
                }catch(error){
                  Logger.log("[PLAYBACK] retry next tick "+
                    lesson.task+"/"+lang+" "+
                    String(error&&error.message||error).slice(0,160));
                  if(focusTask&&focusLanguage)return {ok:false,task:lesson.task,lang:lang,
                    status:receipt.status,classroom_playback:"retry",
                    reason:String(error&&error.message||error).slice(0,150)};
                }
              }
            }
            continue;
          }
        }
        try{
          const release=skAudioRelease_(requested.tag);
          if(release){
            const imported=skAudioImport_(lesson,lang,requested,release);
            let playback="pending";
            try{
              const mirrored=skPlaybackEnsure_(lesson,lang,imported,
                requested,byTask[lesson.task]);
              playback=mirrored.ok?"copied":"pending";
              if(!draftSprint&&mirrored.ok&&skShareModern_(lesson.task))skSharePublish_(lesson,lang,imported,requested);
            }catch(error){
              // Important: a copy permission or naming failure may not
              // reclassify an otherwise valid SoulKey original MP3/WAV.
              playback="retry";
              Logger.log("[PLAYBACK] source kept, copy deferred "+
                lesson.task+"/"+lang+" "+
                String(error&&error.message||error).slice(0,160));
            }
            return {ok:true,imported:1,queued:dispatched,repaired:repaired,pending_audio:pendingAudio,
              task:lesson.task,lang:lang,status:imported.status,
              classroom_playback:playback,draft_delivery:draftSprint&&playback==="copied",share_ready:!!skShareReadEntry_(lesson.task,lang)};
          }
           // A completion callback may only import the existing exact release.
           // In particular, never use it to dispatch or re-dispatch TTS.
           if(expectedTag)return {ok:false,reason:"release_not_ready"};
           // Do not wait two hours after an already-failed private TTS run.
           // Read at most one private workflow run list per audio tick.
           // A still-running or queued run is never duplicated.
           let attempts=0;
           if(receipt && receipt.release_tag===requested.tag &&
              receipt.status==="queued"){
             attempts=Number(receipt.attempts||1);
             if(attempts>=3){
               Logger.log("[NEXT-AUDIO] manual review required after retries: "+
                 lesson.task+"/"+lang);
               continue;
             }
             const when=Date.parse(
               String(receipt.dispatched_at||"").replace(" ","T")+"+08:00");
             if(!Number.isFinite(when))continue;
             if(Date.now()-when<2*60*60*1000){
               if(privateRuns===null){
                 try{
                   const response=skAudioGithubJson_(
                     "/actions/workflows/"+SK_AUDIO_WORKFLOW+
                     "/runs?event=workflow_dispatch&per_page=100","get");
                   privateRuns=(response&&response.workflow_runs)||[];
                 }catch(e){
                   Logger.log("[NEXT-AUDIO] private run status deferred: "+
                     String(e&&e.message||e).slice(0,130));
                   return {ok:false,reason:"private_run_status_unavailable",task:lesson.task,lang:lang};
                 }
               }
               if(!skAudioLatestRunFailed_(lesson,lang,requested,receipt,
                    privateRuns)){pendingAudio++;continue;}
               Logger.log("[NEXT-AUDIO] private TTS failed; safe immediate retry "+
                 lesson.task+"/"+lang+" attempt="+(attempts+1));
             }
           }
          // Always check active runs, including when a receipt is missing or old.
          // A failed status read is not evidence that a run does not exist.
          if(privateRuns===null){
            try{
              const response=skAudioGithubJson_(
                "/actions/workflows/"+SK_AUDIO_WORKFLOW+
                "/runs?event=workflow_dispatch&per_page=100","get");
              if(!response||!Array.isArray(response.workflow_runs))
                throw new Error("private_run_list_unavailable");
              privateRuns=response.workflow_runs;
            }catch(e){
              return {ok:false,reason:"private_run_status_unavailable",task:lesson.task,lang:lang};
            }
          }
          const latest=skAudioLatestRun_(lesson,lang,requested,receipt,privateRuns);
          if(latest&&latest.status==="completed"&&latest.conclusion==="success"){
            // Do not turn a missing release or failed import into paid duplicate TTS.
            try{skAudioRecoveryEnqueue_(lesson.task,lang,requested.tag);}catch(_){}
            pendingAudio++;
            if(focusTask&&focusLanguage)return {ok:true,queued:0,imported:0,
              task:lesson.task,lang:lang,reason:"worker_complete_waiting_for_import"};
            continue;
          }
          if(skAudioHasActiveRun_(lesson,lang,requested,privateRuns)){
            pendingAudio++;
            if(focusTask&&focusLanguage)return {ok:true,queued:0,imported:0,
              task:lesson.task,lang:lang,reason:"existing_run_active"};
            continue;
          }
          // Drive checkpoint is written ONLY on successful dispatch.
          let callbackNonce="";
          try{callbackNonce=skAudioNewCallback_(lesson.task,lang,requested.tag);}catch(_){Logger.log("[NEXT-AUDIO] completion notification unavailable; watchdog retained");}
          const response=skAudioGithub_("/actions/workflows/"+
            SK_AUDIO_WORKFLOW+"/dispatches","post",{
              ref:"main",inputs:{
                request_label:lesson.task+"-"+lang+"-"+requested.sha.slice(0,8),
                payload_b64:requested.encoded,
                callback_nonce:callbackNonce
              }
            });
          if(response.getResponseCode()!==204)
            throw new Error("github_private_dispatch_http_"+
              response.getResponseCode());
          try{skAudioRecoveryEnqueue_(lesson.task,lang,requested.tag);}catch(_){Logger.log("[AUDIO-RECOVERY] dispatch journal deferred");}
          skAudioSaveReceipt_(lesson,lang,{
            task_id:lesson.task,language:lang,status:"queued",
            source_sha256:requested.sha,release_tag:requested.tag,
            semantic_review_scope:requested.review,
            dispatched_at:soulkeyNextNow_(),
            attempts:attempts+1
          });
          dispatched++;
          if(dispatched>=(skDirectAudioSprint_(lesson.task)?8:2))return {ok:true,queued:dispatched,
            imported:0,repaired:repaired,pending_audio:pendingAudio,task:lesson.task,lang:lang};
        }catch(e){
          Logger.log("[NEXT-AUDIO] dispatch/import "+
            lesson.task+"/"+lang+" "+
            String(e&&e.message||e).slice(0,160));
          const reason=String(e&&e.message||e).slice(0,150);
          soulkeyNextHeartbeat_("audio","error",invocationMode,lesson.task+"/"+lang+" "+reason);
          if(focusTask&&focusLanguage)return {ok:false,task:lesson.task,lang:lang,reason:reason};
          continue;
        }
    }
    return {ok:true,queued:dispatched,imported:0,repaired:repaired,pending_audio:pendingAudio,
      reason:"ready_or_jobs_in_progress"};
  }catch(error){
    runError=error;
    throw error;
  }finally{
    soulkeyNextHeartbeat_("audio",runError?"error":"returned",
      invocationMode,runError?String(runError&&runError.message||runError):
      focusTask+"/"+focusLanguage);
    lock.releaseLock();
  }
}

