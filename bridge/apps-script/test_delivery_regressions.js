"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const read=f=>fs.readFileSync(__dirname+"/"+f,"utf8");
const id="P265-L01",sha="a".repeat(64),calls=[];
const state={SOULKEY_NEXT_ENABLED:"yes",SOULKEY_ACTIVE_PRODUCTION_PERIOD:"265"};
const props={getProperty:k=>state[k],setProperty:(k,v)=>state[k]=v,
  deleteProperty:k=>delete state[k],getProperties:()=>({...state})};
let missing=false,broken=false,textOnly=false,changed=false;
const language=code=>({language_code:code,audio_source:"tts",audio_enabled:true});
const ctx=vm.createContext({
  PropertiesService:{getScriptProperties:()=>props},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
  Utilities:{formatDate:()=>new Date().toISOString()},Logger:{log(){}},
  LANGUAGE_PLAN_SHEET_NAME:"plan",getSheetByName_:()=>({getDataRange:()=>({getDisplayValues:()=>[],getValues:()=>[]})}),
  readTasks_:()=>[{id,period:265,en:"完成"},{id:"P266-L01",period:266,en:"待確認"}],
  readLanguagePlan_:()=>[language("en"),language("th"),...(textOnly?[{language_code:"km",transcript_enabled:true,transcript_source:"ai"}]:[])],
  DriveApp:{getFileById:fid=>{
    if(missing)throw Error("transient");
    const lang=fid.slice(-2);
    if(changed)state[ctx.skShareKey_(id,lang)]="concurrent";
    return {getName:()=>lang+".mp3",getSize:()=>broken?1:22,lang};
  }},
  skPlaybackFileValid_:()=>true,
  skPlaybackOwned_:f=>({task:id,lang:f.lang,sha,tier:"formal",source_mp3_id:"src",review:review(f.lang)})
});
for(const name of ["NativeNext.gs","NativeAudio.gs","NativeQuality.gs"])vm.runInContext(read(name),ctx);
const review=l=>l==="en"?"approved_english_final":"approved_risk_based_not_full";
function seed(){
  for(const l of ["en","th"]){
    const fid="fake_drive_file_"+l;
    state[ctx.skShareKey_(id,l)]=JSON.stringify({
      task_id:id,language:l,epoch:"|",sha,review:review(l),
      file:{id:fid,name:l+".mp3",canonical_name:l+".mp3",native_verified:true,
        audio_kind:"formal_aligned",needs_timing_review:false,size:22,url:"https://drive.google.com/file/d/"+fid+"/view"}
    });
  }
}
seed();
for(const [stage,fn] of [["translation","soulkeyNextTick"],["qa","soulkeyNextQATick"],["audio","soulkeyNextAudioTick"]])
  ctx[fn]=()=>{calls.push(stage);return {ok:true};};
const tick=()=>ctx.soulkeyNextCoordinator();
tick();
assert.equal(tick().reason,"delivery_index_current");
assert.equal(tick().reason,"delivery_index_current");
assert.deepEqual(calls,["translation"]);
assert.equal(state.SOULKEY_NEXT_COORDINATOR_PHASE,"qa");
const audit="SOULKEY_NEXT_LAST_DELIVERY_AUDIT";
state[audit]=JSON.stringify({period:265,at:Date.now()-3600010});
tick();assert.deepEqual(calls,["translation","qa"]);
ctx.soulkeyStudioRecoveryTick_=()=>({ok:true,reason:"manual_recovery"});
assert.equal(tick().reason,"manual_recovery");
ctx.soulkeyStudioRecoveryTick_=()=>null;
assert.equal(tick().reason,"delivery_index_current");
const key=ctx.skShareKey_(id,"th");
delete state[key];tick();assert.equal(calls.length,3);
seed();textOnly=true;assert.equal(ctx.soulkeyNextIdleCheck_(props),null);
textOnly=false;missing=true;assert.equal(ctx.soulkeyNextIdleCheck_(props),null);assert(state[key]);
missing=false;broken=true;state.SOULKEY_NEXT_DELIVERY_CURSOR="1";
assert.equal(ctx.soulkeyNextIdleCheck_(props),null);assert(!state[key]);
seed();changed=true;state.SOULKEY_NEXT_DELIVERY_CURSOR="1";
ctx.soulkeyNextIdleCheck_(props);assert.equal(state[key],"concurrent");
seed();broken=false;changed=false;
state.SOULKEY_SHARE_TERMS_EPOCH="later";
assert.equal(ctx.soulkeyNextIdleCheck_(props),null);
assert(ctx.skShareReadEntry_(id,"en"));assert(!ctx.skShareReadEntry_(id,"th"));
delete state.SOULKEY_SHARE_TERMS_EPOCH;
const en={finalized_at:"2026-12-13T06:00:00Z"},zh={finalized_at:"2026-12-13T05:00:00Z",segments:[
  {id:3,start:0,end:3,text:"甲"},{id:9,start:3,end:7,text:"乙"},{id:1,start:7,end:9,text:"丙"}]};
const aligned=[{id:1,start:0,end:7}];
ctx.soulkeyNextAttachChinese_(en,zh,aligned);assert.equal(aligned[0].chinese_reference,"甲乙");
assert.throws(()=>ctx.soulkeyNextAttachChinese_(en,zh,[{id:3,start:9,end:20}]),/missing_chinese_alignment/);
assert.throws(()=>ctx.soulkeyNextAttachChinese_({finalized_at:"2026-12-12T01:00:00Z"},zh,aligned),/needs_confirmation/);
const source={task:id,period:265,segments:[{id:1,source_hash:"h"}]};
const row=[id,1,0,2,"hello","h","研"];
const rows=[row,[id,2,1,2,"obsolete","unused","old"]];
assert.deepEqual(Array.from(ctx.soulkeyNextCurrentRows_(source,rows)),[row]);
assert.equal(ctx.soulkeyNextCurrentRows_(source,[...rows,row]).length,0);
const saved=[];
const jobs={getLastRow:()=>saved.length+1,getRange:()=>({getValues:()=>saved,setValues:r=>saved.push(...r)})};
ctx.SpreadsheetApp={openById:()=>({getSheetByName:()=>jobs})};
ctx.soulkeyNextSha_=()=>"rev";
ctx.soulkeyNextUpdateJobs_([source],rows);
ctx.soulkeyNextUpdateJobs_([source],rows);
assert.equal(saved.length,1);assert.equal(saved[0][5],"已交付");
const auditRow=[{id:1,selected_for_ai:true,hard_errors:[]}];
for(const d of [{grade:"A"},{grade:"B_editorial",review_model:"reviewer"},
  {grade:"B_verified",review_model:"one",corrected_text:"x",candidate_model:"one",verified_model:"one"}])
{
  assert.equal(ctx.skNQSummary_(auditRow,{1:d},true).state,"needs_review");
  assert(ctx.skNQInitialNeeded_(d,true));
  assert(!ctx.skNQInitialNeeded_(d,false));
}
assert(ctx.skNQInitialNeeded_({grade:"A",review_model:"   "},true));
assert(!ctx.skNQInitialNeeded_({grade:"A",review_model:"reviewer"},true));
assert(!ctx.skNQInitialNeeded_({grade:"C",repair_attempts:4},true));
assert(!ctx.skNQInitialNeeded_({grade:"B_pending",candidate_model:"one",corrected_text:"candidate"},true));
assert(ctx.skNQInitialNeeded_({grade:"B_pending",candidate_model:"one"},true));
console.log("PASS active period, idle rotation, missing copies, source alignment, jobs, QA gates");

// A stale status can be fixed without a translation sweep. Verify exact
// identity, counts, version and selection again inside the lock.
const active=ctx.readTasks_().slice(0,1),updates=[];
source.source_file_id="en-file";
const completed=[id,"rev",1,1,1,"待Gemma QA","time","","en-file","full","待QA","memo"];
const data=[["header"],["ARCHIVED_"+id,...completed.slice(1)],completed.slice()];
const tab={getDataRange:()=>({getValues:()=>data.map(r=>r.slice())}),
  getRange:i=>({getValues:()=>[data[i-1].slice()]}),
  getRangeList:r=>({setValue:v=>{updates.push([Array.from(r),v]);data[2][5]=data[2][10]=v;}})};
ctx.getSheetByName_=()=>tab;ctx.SpreadsheetApp.flush=()=>{};
ctx.soulkeyNextSources_=()=>[source];
const sync=()=>ctx.soulkeyNextSyncDeliveryJobs_(active,[],props.getProperties(),props);
assert.equal(sync(),1);assert.deepEqual(updates,[[["F3","K3"],"已交付"]]);
assert.equal(sync(),0);assert.equal(data[1][5],"待Gemma QA");
for(const [col,value] of [[1,"stale"],[2,2],[3,0],[4,2],[5,"待人工確認"],[7,"blocked"],[8,"other"],[10,"pending"]]){
  data[2]=completed.slice();data[2][col]=value;assert.equal(sync(),0);
}
data[2]=completed.slice();data.push(completed.slice());assert.equal(sync(),0);data.pop();
ctx.soulkeyNextSources_=()=>{delete state[key];return [source];};assert.equal(sync(),0);
assert.equal(updates.length,1);
console.log("PASS verified job tab catch-up and concurrency guards");
