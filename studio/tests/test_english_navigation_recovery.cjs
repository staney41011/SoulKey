const assert=require("node:assert/strict"),fs=require("fs"),vm=require("vm"),path=require("path");
const app=fs.readFileSync(path.resolve(__dirname,"../app-20260923-48.js"),"utf8");
const extract=(name)=>{const start=app.indexOf("function "+name+"(");assert(start>=0);return app.slice(start,app.indexOf("\nfunction ",start+9));};
const owner="P264-L01",next="P264-L02";
const ctx={englishReviewOwner:owner,selectedTaskId:next,englishFinalizePendingTaskId:owner,
 englishFinalizePriorFinishedAt:"",englishFinalizeSubmittedSegments:new Map([[1,"saved"],[2,"old"]]),
 englishReviewDirtyIds:new Set([1,2]),currentEnglishReview:[{id:1,en:"saved"},{id:2,en:"new edit"}],
 englishFinalizedThisSession:new Set(),englishFinalizeWatchdog:null,currentView:"task-detail",
 tasks:[{id:owner}],document:{getElementById:()=>null},
 window:{clearTimeout(){},setTimeout(){}},syncEnglishFinalizeButton(){}};
vm.createContext(ctx);vm.runInContext(extract("completeEnglishFinalizeUi"),ctx);
ctx.completeEnglishFinalizeUi(owner,"reply");
assert.equal(ctx.englishReviewDirtyIds.has(1),false);
assert.equal(ctx.englishReviewDirtyIds.has(2),true);
ctx.englishFinalizePendingTaskId=owner;ctx.englishFinalizeSubmittedSegments=new Map([[2,"new edit"]]);
ctx.completeEnglishFinalizeUi(owner,"status");
assert.equal(ctx.englishReviewDirtyIds.has(2),true,"status from another device cannot clear unsaved text");
const start=app.indexOf("async function openEnglishReview(taskId)");
const end=app.indexOf("  const shareState=",start);
const alerts=[];
const nav={bridgeAuthenticated:true,englishReviewOwner:owner,selectedTaskId:next,
 currentEnglishReview:[{en:"old lesson edit"}],englishReviewDirtyIds:new Set([1]),
 englishDraftSavePendingId:null,englishDraftSaveQueuedIds:new Set(),englishFinalizePendingTaskId:"",
 tasks:[],alert:x=>alerts.push(x),confirm:()=>false,setDashboardBridgeState(){},showView(){}};
vm.createContext(nav);vm.runInContext(app.slice(start,end)+"}",nav);
(async()=>{
 await nav.openEnglishReview(next);
 assert.equal(nav.selectedTaskId,owner);assert.equal(nav.currentEnglishReview[0].en,"old lesson edit");
 nav.confirm=()=>true;
 await nav.openEnglishReview(next);
 assert.equal(nav.englishReviewOwner,next);assert.equal(nav.currentEnglishReview.length,0);
 assert.equal(nav.englishReviewDirtyIds.size,0);
 assert(app.includes('const currentId=String(englishReviewOwner||"");'));
 assert(app.includes('taskId===englishReviewOwner &&'));
 console.log("ENGLISH_NAVIGATION_OWNER_AND_FINAL_RECEIPT_OK");
})().catch(e=>{console.error(e);process.exitCode=1;});
