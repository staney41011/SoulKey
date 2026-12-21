const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const path=require("path"),read=n=>fs.readFileSync(path.join(__dirname,n),"utf8");
const next=read("NativeNext.gs"),studio=read("NativeStudio.gs"),quality=read("NativeQuality.gs");
const props=new Map([["SOULKEY_NEXT_ENABLED","yes"]]),calls=[];
const rows=[{id:"P264-L01",period:264},{id:"P265-L01",period:265}];
let sourceRevision="rev-a",item={lang:"th",audio_selected:true,translation_ready:false,qa_state:"pending_translation"};
const ctx=vm.createContext({
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),getProperties:()=>Object.fromEntries(props),setProperty:(k,v)=>props.set(k,v)})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 SK_AUDIO_LANGUAGES:["en","th","km"],
 readTasks_:()=>rows,
 soulkeyStudioNativeStatus_:(id,lang)=>{assert.equal(id,"P264-L01");assert.equal(lang,"th");return {ok:true,english_final_ready:true,source_revision:sourceRevision,languages:[item]};},
 soulkeyNextTick:(...a)=>{calls.push(["translation",...a]);item={...item,translation_ready:true,qa_state:"pending_qa"};return {ok:true};},
 soulkeyNextQAOneBatch_:(...a)=>{calls.push(["qa",...a]);item={...item,qa_state:"approved_risk_based"};return {ok:true};},
 soulkeyNextAudioTick:(...a)=>{calls.push(["audio",...a]);item={...item,share_ready:true};return {ok:true};}
});
vm.runInContext(next.slice(next.indexOf("function soulkeyNextActivePeriod_("),next.indexOf("function soulkeyNextSources_(")),ctx);
vm.runInContext(studio.slice(studio.indexOf("function soulkeyStudioRecoveryKey_(")),ctx);
assert.equal(ctx.soulkeyNextActivePeriod_(rows),264,"precreating next period cannot switch active production");
assert.equal(ctx.soulkeyStudioActivatePeriod_({period:265,expected_period:264}).ok,true);
assert.equal(ctx.soulkeyNextActivePeriod_(rows),265);
assert.equal(ctx.soulkeyStudioActivatePeriod_({period:264,expected_period:265}).ok,false,"cannot reactivate old period automatically");
assert.equal(ctx.soulkeyStudioRecoveryRegister_({task_id:"P264-L01",lang:"th",source_revision:"old"}).ok,false);
const req={task_id:"P264-L01",lang:"th",source_revision:"rev-a"};
assert.equal(ctx.soulkeyStudioRecoveryRegister_(req).reason,"registered");
assert.equal(ctx.soulkeyStudioRecoveryRegister_(req).reason,"already_registered");
const key=ctx.soulkeyStudioRecoveryKey_("P264-L01","th");
function due(){const j=JSON.parse(props.get(key));j.due_ms=0;props.set(key,JSON.stringify(j));}
for(let i=0;i<4;i++){due();ctx.soulkeyStudioRecoveryTick_();}
assert.deepEqual(calls,[["translation","P264-L01","th","rev-a"],["qa","P264-L01","th","rev-a"],["audio","P264-L01","th","rev-a"]]);
assert.equal(ctx.soulkeyStudioRecoveryRead_("P264-L01","th").state,"done");
assert.equal(ctx.soulkeyStudioRecoveryRegister_(req).reason,"already_delivered");
assert.equal(ctx.soulkeyStudioRecoveryTick_(),null);
item={...item,share_ready:false};ctx.soulkeyStudioRecoveryRegister_(req);
sourceRevision="rev-b";due();ctx.soulkeyStudioRecoveryTick_();
assert.equal(ctx.soulkeyStudioRecoveryRead_("P264-L01","th").state,"blocked");
assert.equal(calls.length,3,"changed source cannot dispatch any new work");
// A historical draft-only episode can neither receive a false approval nor
// consume one recovery turn every minute while the current period is waiting.
props.set("SOULKEY_ACTIVE_PRODUCTION_PERIOD","267");
const prior={task_id:"P266-L04",lang:"th",source_revision:"older"};
ctx.soulkeyStudioNativeStatus_=()=>({ok:true,english_final_ready:true,source_revision:"older",
  languages:[{lang:"th",audio_selected:true,translation_ready:true,qa_state:"pending_qa"}]});
ctx.soulkeyNextQAOneBatch_=()=>({ok:true,reviewed:0,reason:"p266_draft_audio_sprint"});
assert.equal(ctx.soulkeyStudioRecoveryRegister_(prior).reason,"registered");
const before=Date.now();
ctx.soulkeyStudioRecoveryTick_();
const pending=ctx.soulkeyStudioRecoveryRead_("P266-L04","th");
assert.equal(pending.state,"pending");
assert.equal(pending.phase,"qa");
assert(pending.due_ms>=before+6*3600000);
assert.equal(ctx.soulkeyStudioRecoveryTick_(),null);
const endpoints=[],modelAnswers=[503,200];
const modelCtx=vm.createContext({
 SK_NEXT_QA_MODEL:"gemma-test",
 PropertiesService:{getScriptProperties:()=>({getProperty:()=>"test-key"})},
 UrlFetchApp:{fetch:(url,options)=>{endpoints.push(url);const code=modelAnswers.shift();return {
 getResponseCode:()=>code,getContentText:()=>JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({items:[{id:1,grade:"A",reason:"faithful",corrected_text:""}]})}]}}]})};}}
});
vm.runInContext(quality.slice(quality.indexOf("function skNQCall_("),quality.indexOf("function skNQSummary_(")),modelCtx);
const result=modelCtx.skNQCall_("th",[{id:1,source:"Source",target:"Target"}]);
assert.equal(result[0].review_model,"gemini-3.1-flash-lite");assert.equal(endpoints.length,2);
modelAnswers.push(503,503);assert.throws(()=>modelCtx.skNQCall_("th",[{id:1}]),/qa_fallback_http_503/);
assert.equal(endpoints.length,4);
console.log("SINGLE_FILE_RECOVERY_REVISION_PERIOD_AND_FALLBACK_OK");
