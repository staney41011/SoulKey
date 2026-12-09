const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const s=fs.readFileSync(__dirname+"/Code.gs","utf8"),props=new Map([["GITHUB_TOKEN","test"]]);
const task="P265-L04",url="https://youtu.be/dOz0wc1Ej6g";
let activated=false,source=url,hasDraft=false,dispatched=0,rows=[];
const key=(id,stage)=>"lease_"+id+"_"+stage,lease=key(task,"zh");
const p={getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k),getProperties:()=>Object.fromEntries(props)};
const ctx=vm.createContext({
 PropertiesService:{getScriptProperties:()=>p},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
 ACTIVE_RUNTIME_TTL_MS:21600000,readTasks_:()=>[{id:task,url:source,asr:"",zh_review:"",en:""}],
 lessonFolders_:()=>({transcript:{}}),readJsonFile_:()=>hasDraft?{}:null,
 getRuntimeJob_:nonce=>{const j=JSON.parse(props.get("JOB_"+nonce)||"null");return j&&new Date(j.expires_at).getTime()>Date.now()?j:null},
 dispatchLeaseKey_:key,releaseDispatchLease_:(j,n)=>{if(JSON.parse(props.get(lease)||"null")?.nonce===n)props.delete(lease);},
 appendExecutionStatus_:(...args)=>rows.push(args),nowText_:()=>"now",
 dispatchWorkflowIdempotently_:()=>{dispatched++;return {ok:true,nonce:"new-job",workflow_run_id:12}}
});
vm.runInContext(s.slice(s.indexOf("function activateRuntimeJob_("),s.indexOf("function workerRuntime_(")),ctx);
vm.runInContext(s.slice(s.indexOf("function soulkeyChineseReport_("),s.indexOf("function reviewShareTokenKey_(")),ctx);
const job=n=>({task_id:task,stage:"zh",expires_at:new Date(Date.now()+3600000).toISOString(),...(n?{activated_at:new Date().toISOString()}:{})});
props.set("JOB_old",JSON.stringify(job(false)));props.set("JOB_current",JSON.stringify(job(false)));
props.set(lease,JSON.stringify({nonce:"current",expires_at_ms:Date.now()+1}));
assert.equal(ctx.activateRuntimeJob_("old"),null);
assert.equal(ctx.soulkeyRecoverUnstartedChinese_(task,false).retired_candidates,2);
hasDraft=true;assert.equal(ctx.soulkeyRecoverUnstartedChinese_(task,true).ok,false);hasDraft=false;
assert(ctx.activateRuntimeJob_("current").activated_at);
assert.equal(ctx.soulkeyRecoverUnstartedChinese_(task,true).reason,"activated_worker_present");
assert.equal(ctx.soulkeyChineseReport_("current","error","Kaggle Kernel 執行失敗").status,"worker_state_unconfirmed");
assert(props.has("JOB_current"));
assert.equal(ctx.soulkeyChineseReport_("current","error","actual worker error").ok,true);
assert(!props.has("JOB_current"));assert(!props.has(lease));
assert.equal(ctx.soulkeyRecoverUnstartedChinese_(task,true).reason,"recovery_dispatched");
assert(!props.has("JOB_old"));assert.equal(dispatched,1);
assert.equal(ctx.soulkeyRecoverUnstartedChinese_(task,true).reason,"recovery_already_requested");assert.equal(dispatched,1);
console.log("CHINESE_LIFECYCLE_SUPERSEDED_NONCE_ACTIVE_WORKER_AND_ONCE_ONLY_RECOVERY_OK");
