"use strict";
const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const raw=fs.readFileSync(__dirname+"/NativeAudio.gs","utf8");
const store=new Map();
const p={getProperties:()=>Object.fromEntries(store),getProperty:k=>store.get(k),setProperty:(k,v)=>store.set(k,v),deleteProperty:k=>store.delete(k)};
const ctx={PropertiesService:{getScriptProperties:()=>p},SK_AUDIO_LANGUAGES:["en","es"],soulkeyNextSelectedCodes_:()=>["en","es"]};
vm.createContext(ctx);
vm.runInContext(raw.slice(raw.indexOf("function skShareModern_("),raw.indexOf("function skAudioReceipt_(")),ctx);
const id="P263-L04",sha="1234567890abcdef".repeat(4),tag=id+"-en-"+sha.slice(0,16);
const request={tag,sha,review:"approved_english_final",share_epoch:ctx.skShareEpoch_(id,"en")};
const receipt={status:"done",release_tag:tag,source_sha256:sha,mp3_drive_id:"source"};
const proof={source_status:"done",status:"copied",tier:"formal",sha,release_tag:tag,review:request.review,source_mp3_id:"source",dest_mp3_id:"test_drive_dest_id",dest_filename:"ready.mp3",classroom_folder_id:"folder"};
ctx.skAudioVerifiedSource_=()=>true;
ctx.skPlaybackReceipt_=()=>proof;
ctx.skPlaybackFileValid_=()=>true;
ctx.skPlaybackOwned_=()=>({task:id,lang:"en",tag,sha,review:request.review,tier:"formal",source_mp3_id:"source"});
let sourceBytes=10;
ctx.DriveApp={getFileById:fid=>fid==="source"?{getSize:()=>sourceBytes,getName:()=>id+"-en-"+sha.slice(0,16)+".mp3"}:{getId:()=>"test_drive_dest_id",getName:()=>"ready.mp3",getUrl:()=>"https://drive.google.com/file/d/test_drive_dest_id/view",getSize:()=>10,getParents:()=>({hasNext:()=>true,next:()=>({getId:()=>"folder"})})}};
assert.equal(ctx.skSharePublish_({task:id},"en",receipt,request),true);
const key=ctx.skShareKey_(id,"en"),valid=store.get(key);
const updates=[
  r=>r.file.size=0,r=>r.file.native_verified=false,r=>r.file.audio_kind="standalone_preview",
  r=>r.file.url+="_wrong",r=>r.file.needs_timing_review=true,r=>r.file.canonical_name="es.mp3",
  r=>r.review="not_approved",r=>r.sha="short",r=>r.epoch="old",r=>delete r.file
];
for(const change of updates){
  const r=JSON.parse(valid);change(r);store.set(key,JSON.stringify(r));
  assert.equal(ctx.skShareRead_(id).total_files,0);
}
store.set(key,valid);
sourceBytes=11;
assert.equal(ctx.skSharePublish_({task:id},"en",receipt,request),false);
assert.equal(store.get(key),valid);
sourceBytes=10;
ctx.readTasks_=()=>[{id,en:"完成"}];
ctx.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
ctx.soulkeyNextSources_=()=>[{task:id}];ctx.skNQTerms_=()=>[];
ctx.soulkeyNextSelectedCodes_=()=>["en"];ctx.skAudioPayload_=()=>({...request});
ctx.skAudioReceipt_=()=>receipt;
assert.equal(ctx.skShareRepairLesson_(id,false).ready,true);
store.delete(key);
assert.equal(ctx.skShareRepairLesson_(id,false).ready,false);
assert.equal(store.has(key),false);
sourceBytes=9;
assert.equal(ctx.skShareRepairLesson_(id,true).ready,false);
assert.equal(store.has(key),false);
sourceBytes=10;
assert.equal(ctx.skShareRepairLesson_(id,true).rows[0].repaired,true);
assert.equal(ctx.skShareRepairLesson_(id,true).rows[0].repaired,false);
assert.equal(ctx.skShareApprovedReview_("P266-L01","es","approved_risk_based_not_full"),false);
ctx.DriveApp={getFileById:()=>{throw Error("website must not access Drive")}};
assert.equal(ctx.skShareRead_(id).total_files,1);
assert.equal(ctx.skShareRead_(id).groups[0].files[0].url,"https://drive.google.com/file/d/test_drive_dest_id/view");
ctx.skShareInvalidate_(id);
assert.equal(ctx.skShareRead_(id).total_files,0);
assert.equal(ctx.skSharePublish_({task:id},"en",receipt,request),false);
console.log("CENTRAL_SHARE_INDEX_OK");
