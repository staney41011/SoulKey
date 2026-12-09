const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const s=fs.readFileSync(__dirname+"/Code.gs","utf8");
const start=s.indexOf("function soulkeyRecoveryErrorCategory_(");
assert(start>=0);
const code=s.slice(start);
const id="P265-L04",url="https://youtu.be/dOz0wc1Ej6g";
let rows=[[],[id,"265","第4堂","",url,"","","錯誤","",""]],period=[[],["P265","第265期","","","","folder123456789"]],props={GITHUB_TOKEN:"test"},draft=false,missing=false,dispatched=0,receipts=0,receiptError=false,dispatchError=false;
const folder={getFoldersByName(name){let used=false;return{hasNext(){return !used&&!missing},next(){used=true;return folder}}}};
const ctx=vm.createContext({TASK_SHEET_NAME:"task",PERIOD_SHEET_NAME:"period",
 getSheetByName_:n=>({getDataRange:()=>({getDisplayValues:()=>n==="task"?rows:period})}),
 PropertiesService:{getScriptProperties:()=>({getProperties:()=>props})},
 dispatchLeaseKey_:()=>"lease",
 DriveApp:{getFolderById:()=>folder},
 cachedFileId_:()=>draft?"exists":null,
 dispatchWorkflowIdempotently_:()=>{dispatched++;if(dispatchError)throw new Error("timeout");return{ok:true,workflow_run_id:123,nonce:"nonce"}},
 appendExecutionStatus_:()=>{if(receiptError)throw new Error("permission denied");receipts++}
});
vm.runInContext(code,ctx);
const run=apply=>ctx.soulkeyRecoverChineseAudio_(id,apply);
assert.equal(run(false).reason,"ready_for_dispatch");
assert.equal(dispatched,0);
draft=true;assert.equal(run(true).reason,"existing_manuscript_protected");draft=false;
props.JOB_old=JSON.stringify({task_id:id,stage:"zh",expires_at:new Date(Date.now()+100000).toISOString()});
assert.equal(run(true).reason,"active_worker_present");delete props.JOB_old;
props.lease=JSON.stringify({expires_at_ms:Date.now()+100000});
assert.equal(run(true).reason,"unexpired_dispatch_lease");delete props.lease;
missing=true;assert.equal(run(false).note,"resolve_lesson_folders:missing_resource");missing=false;
assert.equal(dispatched,0);
assert.equal(run(true).reason,"recovery_dispatched");
assert.equal(dispatched,1);assert.equal(receipts,1);
receiptError=true;assert.equal(run(true).reason,"dispatched_receipt_write_unconfirmed");
dispatchError=true;assert.equal(run(true).reason,"dispatch_unconfirmed");
assert.equal(ctx.soulkeyRecoverChineseAudio_("P264-L04",true).reason,"outside_incident_scope");
console.log("CHINESE_RECOVERY_DIAGNOSTICS_OK");
