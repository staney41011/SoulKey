"use strict";
const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),crypto=require("node:crypto");
let now=1730000000000,locked=false,busy=true,wakes=0;
const data=new Map([["SOULKEY_NEXT_ENABLED","yes"]]);
const p={getProperty:k=>data.get(k),setProperty:(k,v)=>data.set(k,v),
  deleteProperty:k=>data.delete(k),getProperties:()=>Object.fromEntries(data)};
const ctx=vm.createContext({Date:class extends Date{static now(){return now;}},
  Logger:{log(){}},PropertiesService:{getScriptProperties:()=>p},
  Utilities:{getUuid:()=>crypto.randomUUID()},LockService:{getUserLock:()=>({
    tryLock(){assert.equal(locked,false);locked=true;return true;},releaseLock(){locked=false;}})},
  soulkeyNextWake_(){assert.equal(locked,false);wakes++;}});
vm.runInContext(fs.readFileSync(__dirname+"/NativeAudio.gs","utf8"),ctx);
const tick=ctx.soulkeyNextAudioTick;
ctx.soulkeyNextNormalizeTask_=s=>s;
assert.equal(tick("P267-L01","zz",null,"tag").reason,"invalid_import_scope");
const copied=new Set(),validTags=new Set();
ctx.soulkeyNextAudioTick=(task,lang,revision,tag)=>{
  assert.equal(locked,false);assert.equal(revision,null);assert.ok(validTags.has(tag));
  if(busy)return {ok:false,reason:"busy"};
  assert.ok(!copied.has(tag),"already completed version was imported twice");
  copied.add(tag);
  return {ok:true,status:"done",imported:1,share_ready:true,classroom_playback:"copied"};
};
function enqueue(task,lang,sha){
  const tag=task+"-"+lang+"-"+sha.repeat(16);
  validTags.add(tag);
  ctx.skAudioRecoveryEnqueue_(task,lang,tag);
  return [task,lang,tag,ctx.skAudioNewCallback_(task,lang,tag)];
}
const all=[];
for(const task of ["P267-L01","P267-L02","P267-L04"]){
  for(const lang of ["es","id","km","vi","th"])all.push(enqueue(task,lang,"a"));
}
for(const args of all.slice(0,10)){
  assert.equal(ctx.skAudioCompletion_(...args).recovery_queued,true);
}
assert.equal(wakes,10);
const newer=enqueue("P267-L04","th","b");
assert.equal(ctx.skAudioCompletion_(...all[14]).reason,"source_revision_changed");
assert.equal(ctx.skAudioRecoveryRows_().length,15);
busy=false;
for(const n of [4,4,2]){
  const batch=ctx.skAudioRecoveryBatch_();
  assert.equal(batch.attempted,n);assert.equal(batch.finished,n);
}
assert.equal(ctx.skAudioRecoveryBatch_(),null,"allow releases without callbacks to finish");
now+=240000;
assert.equal(ctx.skAudioRecoveryBatch_().finished,4);
assert.equal(ctx.skAudioRecoveryBatch_().finished,1);
assert.equal(copied.size,15);assert.ok(copied.has(newer[2]));assert.ok(!copied.has(all[14][2]));
assert.equal(ctx.skAudioRecoveryBatch_(),null);
for(const [result,state] of [[{ok:true,status:"needs_review"},"needs_review"],
  [{ok:true,status:"done",classroom_playback:"copied",draft_delivery:true},"draft_copied"]]){
  const x=enqueue("P266-L01","es","c");
  ctx.skAudioRecoveryFinish_(...x.slice(0,3),result,true);
  assert.equal(JSON.parse(p.getProperty("SOULKEY_AUDIO_RECOVERY_LAST")).state,state);
}
console.log("PASS 15 releases, 10 callbacks under contention, 5 missing callbacks, superseded tag and delivery labels");
