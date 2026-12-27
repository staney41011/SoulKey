"use strict";
const fs=require("fs"),vm=require("vm"),assert=require("assert/strict");
let propsMap=new Map([["SOULKEY_MODAL_QA_ENABLED","yes"],["SOULKEY_ACTIVE_PRODUCTION_PERIOD","267"],["SOULKEY_MODAL_QA_PAUSE_UNTIL_V1",String(Date.now()+600000)]]);
const props={getProperty:k=>propsMap.get(k),deleteProperty:k=>propsMap.delete(k)};
let report={task_id:"P267-L01",lang:"es",source_file_id:"source",last_error:"modal_budget_guard_stop",modal_job:{state:"deferred"}},wakes=0;
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>props},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 soulkeyNextSources_:()=>[{task:"P267-L01",source_file_id:"source",folder:"translation"}],
 readJsonFile_:()=>report,soulkeyNextWake_:()=>{wakes++;return true;}});
vm.runInContext(fs.readFileSync(__dirname+"/NativeModalQuality.gs","utf8"),ctx);
assert.equal(ctx.soulkeyModalQAResumeBudget_("P266").ok,false);
report.last_error="unrelated";
assert.equal(ctx.soulkeyModalQAResumeBudget_("P267").ok,false);
assert.ok(propsMap.has("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1"));
report.last_error="modal_budget_guard_stop";
propsMap.set("SOULKEY_MODAL_QA_ACTIVE_V1",JSON.stringify([{job_id:"active",expires_ms:Date.now()+100000}]));
assert.equal(ctx.soulkeyModalQAResumeBudget_("P267").reason,"active_qa_job");
propsMap.delete("SOULKEY_MODAL_QA_ACTIVE_V1");
assert.equal(ctx.soulkeyModalQAResumeBudget_("P267").reason,"budget_pause_resumed");
assert.equal(wakes,1);
assert.equal(ctx.soulkeyModalQAResumeBudget_("P267").reason,"not_paused");
console.log("PASS scoped QA budget pause resume, active leases protected");

ctx.soulkeyNextNow_=()=>"2026-12-26 21:00:00";
assert.equal(ctx.skModalP267Parallel_({task:"P267-L01"},[]),true);
assert.equal(ctx.skModalP267Parallel_({task:"P267-L02"},[{task:"P267-L01"}]),true);
assert.equal(ctx.skModalP267Parallel_({task:"P267-L02"},[{task:"P266-L01"}]),false);
assert.equal(ctx.skModalP267Parallel_({task:"P268-L01"},[]),false);
ctx.soulkeyNextNow_=()=>"2027-01-01 00:00:00";
assert.equal(ctx.skModalP267Parallel_({task:"P267-L01"},[]),false);
console.log("PASS exact period and month parallel scope");

ctx.soulkeyNextNow_=()=>"2026-12-26 23:00:00";
let refillCalls=0;
ctx.soulkeyNextQAOneBatch_=(task,lang,revision,period)=>{assert.equal(period,267);refillCalls++;return {ok:true,reason:"modal_qa_dispatched",queued:1}};
assert.equal(ctx.skModalQARefillPeriod_("P266").ok,false);
propsMap.set("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1",String(Date.now()+600000));
assert.equal(ctx.skModalQARefillPeriod_("P267").reason,"modal_qa_budget_or_retry_cooldown");
assert.equal(refillCalls,0);
propsMap.delete("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1");
assert.equal(ctx.skModalQARefillPeriod_("P267").reason,"modal_qa_dispatched");
assert.equal(refillCalls,1);
console.log("PASS scoped refill respects active period and budget cooldown");
propsMap.set("SOULKEY_ACTIVE_PRODUCTION_PERIOD","268");
ctx.soulkeyNextQAOneBatch_=(task,lang,revision,period)=>{assert.equal(period,268);refillCalls++;return {ok:true,reason:"modal_qa_dispatched",queued:1}};
assert.equal(ctx.skModalQARefillPeriod_("P267").ok,false);
assert.equal(ctx.skModalQARefillPeriod_("P269").ok,false);
assert.equal(ctx.skModalQARefillPeriod_("P0268").ok,false);
propsMap.set("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1",String(Date.now()+600000));
assert.equal(ctx.skModalQARefillPeriod_("P268").reason,"modal_qa_budget_or_retry_cooldown");
assert.equal(refillCalls,1);
propsMap.delete("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1");
assert.equal(ctx.skModalQARefillPeriod_("P268").reason,"modal_qa_dispatched");
assert.equal(refillCalls,2);
propsMap.set("SOULKEY_ACTIVE_PRODUCTION_PERIOD","267");
console.log("PASS future exact active-period bounded refill");

propsMap.set("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1",String(Date.now()+86400000));
report={task_id:"P267-L01",lang:"id",source_file_id:"source",last_error:"modal_budget_guard_stop",
 modal_job:{state:"deferred",id:"wrong"}};
assert.equal(ctx.soulkeyModalQAResumePaidP267_("P267").reason,"budget_pause_not_verified");
assert.ok(propsMap.has("SOULKEY_MODAL_QA_PAUSE_UNTIL_V1"));
report.modal_job.id="55f09e30-c2ec-47d7-9d0a-b541d4229113";
propsMap.set("SOULKEY_MODAL_QA_ACTIVE_V1",JSON.stringify([{job_id:"active",expires_ms:Date.now()+100000}]));
assert.equal(ctx.soulkeyModalQAResumePaidP267_("P267").reason,"active_qa_job");
propsMap.delete("SOULKEY_MODAL_QA_ACTIVE_V1");
assert.equal(ctx.soulkeyModalQAResumePaidP267_("P267").reason,"budget_pause_resumed");
assert.equal(ctx.soulkeyModalQAResumePaidP267_("P267").reason,"not_paused");
console.log("PASS paid scope resume clears only exact verified paused incident");
