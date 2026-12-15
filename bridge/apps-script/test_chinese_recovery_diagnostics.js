const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const s=fs.readFileSync(__dirname+"/Code.gs","utf8");
const start=s.indexOf("function soulkeyRecoveryErrorCategory_(");
assert(start>=0);
const code=s.slice(start);
const id="P265-L04",url="https://youtu.be/dOz0wc1Ej6g";
let rows=[[],[id,"265","第4堂","",url,"","","錯誤","",""]],period=[[],["P265","第265期","","","","folder123456789"]],props={GITHUB_TOKEN:"test"},draft=false,missing=false,dispatched=0,receipts=0,receiptError=false,dispatchError=false;
const folder={getFoldersByName(name){let used=false;return{hasNext(){return !used&&!missing},next(){used=true;return folder}}}};
let latestStatus="error",raw=null,reviewExists=false;
const ctx=vm.createContext({readLatestStatuses_:ids=>Object.fromEntries(ids.map(id=>[id,{stages:{zh:{status:latestStatus}}}])),TASK_SHEET_NAME:"task",PERIOD_SHEET_NAME:"period",
 getSheetByName_:n=>({getDataRange:()=>({getDisplayValues:()=>n==="task"?rows:period})}),
 PropertiesService:{getScriptProperties:()=>({getProperties:()=>props,getProperty:k=>props[k]||null,deleteProperty:k=>delete props[k]})},
 LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
 OWNER:"test",REPO:"test",WORKFLOW_WEB_JOB:"test.yml",
 UrlFetchApp:{fetch:()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify({workflow_runs:[{id:48350092788,status:"completed"}]})})},
 dispatchLeaseKey_:()=>"lease",
 DriveApp:{getFolderById:()=>folder},
 cachedFileId_:(f,n)=>draft||(raw&&n==="segments.json")||(reviewExists&&n==="zh-TW.review.manifest.json")?"exists":null,
 readJsonFile_:()=>raw,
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
const created="2026-12-09T17:05:20Z";
props.JOB_orphan=JSON.stringify({task_id:id,stage:"zh",created_at:created,activated_at:created,expires_at:new Date(Date.now()+100000).toISOString()});
assert.equal(ctx.soulkeyRecoverChineseAudio_(id,false,true).reason,"orphan_not_eligible");
props.JOB_orphan=JSON.stringify({task_id:id,stage:"zh",created_at:created,expires_at:new Date(Date.now()+100000).toISOString()});
assert.equal(ctx.soulkeyRecoverChineseAudio_(id,false,true).reason,"orphan_retired");
assert(!props.JOB_orphan);
assert.equal(ctx.soulkeyRecoverChineseAudio_(id,false,true).reason,"no_orphan_to_retire");
// The new source must match the official lesson exactly; do not clear leases.
receiptError=false;dispatchError=false;
rows=[[],["P265-L01","265","\u7b2c1\u5802","","https://youtu.be/opp0r819AMo","","","","",""]];
assert.equal(ctx.soulkeyRecoverChineseAudio_("P265-L01",false).reason,"ready_for_dispatch");
rows[1][4]="https://youtu.be/4UKZH-C0Cq4";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P265-L01",true).reason,"source_or_manuscript_state_changed");
rows[1][4]="https://youtu.be/opp0r819AMo"; rows[1][7]="\u5b8c\u6210";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P265-L01",true).reason,"source_or_manuscript_state_changed");
rows=[[],["P266-L04","266","第4堂","","https://youtu.be/XxQOCQsUx_k","","","","",""]];
period=[[],["P266","第266期","","","","folder123456789"]];
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",false).reason,"ready_for_dispatch");
latestStatus="running";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",true).reason,"confirmed_zh_error_required");
latestStatus="error";
rows[1][4]="https://youtu.be/GoYsxQtQwa";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",true).reason,"invalid_youtube_video_id");
rows[1][4]="https://youtu.be/XxQOCQsUx_k";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",true,true).reason,"orphan_retirement_not_permitted");
draft=true;
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",true).reason,"existing_manuscript_protected");
draft=false;
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L04",true).reason,"recovery_dispatched");
rows=[[],["P267-L01","267","第1堂","","https://youtu.be/XxQOCQsUx_k","","","","",""]];
period=[[],["P267","第267期","","","","folder123456789"]];
assert.equal(ctx.soulkeyRecoverChineseAudio_("P267-L01",false).reason,"ready_for_dispatch");
rows=[[],["P266-L03","266","第3堂","","https://youtu.be/GoYsxQtQwaI","","","完成","",""]];
period=[[],["P266","第266期","","","","folder123456789"]];
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",false).reason,"existing_asr_not_verified");
raw={task_id:"P266-L03",youtube_url:rows[1][4],transcript_source:"modal_taiwan_breeze",
 quality:{video_id:"GoYsxQtQwaI",source_sha256:"a".repeat(64),model_revision:"model"},segments:[{id:0,text:"test"}]};
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",false).reason,"ready_for_dispatch");
reviewExists=true;
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",true).reason,"existing_manuscript_protected");
reviewExists=false;
raw.quality.source_sha256="bad";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",true).reason,"existing_asr_not_verified");
raw.quality.source_sha256="a".repeat(64);
latestStatus="running";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",true).reason,"confirmed_zh_error_required");
latestStatus="error";
assert.equal(ctx.soulkeyRecoverChineseAudio_("P266-L03",true).reason,"recovery_dispatched");
console.log("CHINESE_RECOVERY_DIAGNOSTICS_OK");
