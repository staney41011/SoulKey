const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const src=fs.readFileSync(__dirname+"/Code.gs","utf8");
const code=src.slice(src.indexOf("function readStatusesWithCancelledCcRecovery_"));
const prefix="job_uScb-4Rk",nonce=prefix+"abc",key="lease";
let state,rows,events,dispatched,response,existing,newer;
function reset(){
 state={"GITHUB_TOKEN":"test",["JOB_"+nonce]:JSON.stringify({task_id:"P265-L01",stage:"en",lang:"cc-refresh",expires_at:new Date(Date.now()+60000).toISOString()}),[key]:JSON.stringify({nonce})};
 rows=[["P265-L01","en","queued","48675194097"],["P265-L01","en","running","web-"+prefix]];
 events=[];dispatched=0;response=200;existing=false;newer=false;
}
reset();
const ctx=vm.createContext({OWNER:"owner",REPO:"repo",
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>state[k],getProperties:()=>({...state}),deleteProperty:k=>delete state[k],setProperty:(k,v)=>state[k]=v})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 getStatusSheet_:()=>({getLastRow:()=>rows.length+1,getRange:()=>({getDisplayValues:()=>rows})}),
 UrlFetchApp:{fetch:()=>({getResponseCode:()=>response,getContentText:()=>JSON.stringify({id:48675194097,status:"completed",conclusion:"cancelled",path:".github/workflows/kaggle_web_job.yml"})})},
 dispatchLeaseKey_:()=>key,
 readTasks_:()=>[{id:"P265-L01",course_uid:"SKC-000051",url:"https://youtu.be/opp0r819AMo",en:""}],
 soulkeyDriveSourceVideoId_:()=>"opp0r819AMo",
 lessonFolders_:()=>({transcript:"zh",translation:"en",source:"src"}),
 cachedFileId_:(folder,name)=>folder==="zh"?"final":existing?"already":"",
 appendExecutionStatus_:(...args)=>events.push(args),
 dispatchWorkflowIdempotently_:(token,id,stage,lang)=>{assert.equal(id,"P265-L01");assert.equal(lang,"cc-refresh");dispatched++;return {ok:true,workflow_run_id:123}},
 Logger:{log(){}},readLatestStatuses_:()=>({})
});
vm.runInContext(code,ctx);
ctx.soulkeyRecoverCancelledCc265_();assert.equal(dispatched,1);assert.equal(events.length,2);assert.equal(state["JOB_"+nonce],undefined);assert.equal(state[key],undefined);
ctx.soulkeyRecoverCancelledCc265_();assert.equal(dispatched,1);
for(const status of [403,503]){reset();response=status;ctx.soulkeyRecoverCancelledCc265_();assert.equal(dispatched,0);assert.equal(events.length,0);assert.ok(state[key]);}
reset();rows.push(["P265-L01","en","queued","999"]);ctx.soulkeyRecoverCancelledCc265_();assert.equal(events.length,0);assert.ok(state[key]);
reset();state["JOB_job_new"]=JSON.stringify({task_id:"P265-L01",stage:"en",expires_at:new Date(Date.now()+60000).toISOString()});ctx.soulkeyRecoverCancelledCc265_();assert.equal(events.length,0);assert.ok(state[key]);
reset();existing=true;ctx.soulkeyRecoverCancelledCc265_();assert.equal(dispatched,0);assert.equal(events.length,1);
reset();ctx.readStatusesWithCancelledCcRecovery_(["P265-L02"]);assert.equal(dispatched,0);assert.equal(events.length,0);
console.log("CANCELLED_CC_RECOVERY_VERIFIED");
