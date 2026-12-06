const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict"),crypto=require("crypto");
const src=fs.readFileSync(__dirname+"/NativeStudio.gs","utf8");
const props=new Map([["SOULKEY_NEXT_ENABLED","yes"]]);
const rev="a".repeat(64),req={task_id:"P264-L04",lang:"th",source_revision:rev,request_id:"request-unique-000001"};
let locked=true,source=rev,work=0,connected=true;
const ctx=vm.createContext({
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),getProperties:()=>Object.fromEntries(props),setProperty:(k,v)=>props.set(k,v)})},
 LockService:{getScriptLock:()=>({tryLock:()=>!locked,releaseLock(){}})},
 SK_AUDIO_LANGUAGES:["th"],soulkeyNextSha_:v=>crypto.createHash("sha256").update(v).digest("hex"),
 readTasks_:()=>{if(!connected)throw Error("central unavailable");return [{id:req.task_id,en:"完成"}]},
 soulkeyNextSelectedCodes_:()=>["th"],
 soulkeyStudioNativeStatus_:()=>({ok:true,english_final_ready:true,source_revision:source,languages:[{lang:"th",audio_selected:true,translation_ready:true,qa_state:"pending_qa"}]}),
 soulkeyNextQAOneBatch_:()=>{work++;return {ok:true}}
});
vm.runInContext(src.slice(src.indexOf("function soulkeyStudioRecoveryKey_("),src.indexOf("function soulkeyStudioActivatePeriod_(")),ctx);
let r=ctx.soulkeyRecoverySubmit_(req);assert(r.ok);assert.equal(r.receipt_state,"received");
assert.equal(ctx.soulkeyStudioRecoveryRead_(req.task_id,req.lang),null);
assert.equal(ctx.soulkeyRecoveryInboxTick_().reason,"inbox_waiting_worker_lock");
assert.equal(ctx.soulkeyRecoveryReceipt_(req).receipt_state,"received");
assert.equal(ctx.soulkeyRecoverySubmit_(req).received_at,r.received_at);
assert.equal(ctx.soulkeyStudioRecoveryView_(req.task_id,req.lang).state,"received");
locked=false;assert(ctx.soulkeyRecoveryInboxTick_().ok);
r=ctx.soulkeyRecoveryReceipt_(req);assert.equal(r.receipt_state,"registered");assert.equal(r.job.state,"pending");
assert.equal(ctx.soulkeyRecoveryInboxTick_(),null);assert.equal(work,0);
const another={...req,request_id:"request-unique-000002"};
ctx.soulkeyRecoverySubmit_(another);assert.equal(ctx.soulkeyRecoveryInboxTick_().reason,"already_registered");
assert.equal(ctx.soulkeyRecoveryReceipt_(another).job.created_at,r.job.created_at);
const stale={...req,source_revision:"b".repeat(64),request_id:"request-unique-000003"};
ctx.soulkeyRecoverySubmit_(stale);assert.equal(ctx.soulkeyRecoveryInboxTick_().ok,false);
assert.equal(ctx.soulkeyRecoveryReceipt_(stale).receipt_state,"rejected");
connected=false;const unavailable={...req,request_id:"request-unique-000004"};
assert.equal(ctx.soulkeyRecoverySubmit_(unavailable).ok,false);
assert.equal(ctx.soulkeyRecoveryReceipt_(unavailable).receipt_state,"not_found");
assert.equal(work,0,"inbox acknowledgment never dispatches");
console.log("RECOVERY_DURABLE_RECEIPT_BUSY_DEDUP_REVISION_AND_CENTRAL_FAILURE_OK");
