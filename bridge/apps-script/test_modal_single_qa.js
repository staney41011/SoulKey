const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const properties={SOULKEY_NEXT_ENABLED:"yes",SOULKEY_MODAL_QA_ENABLED:"yes",GITHUB_TOKEN:"mock"};
const props={getProperty:k=>properties[k]||null,setProperty:(k,v)=>properties[k]=v,deleteProperty:k=>delete properties[k]};
const files={};let dispatches=0,wakes=0,changed=false;
const folder={getId:()=>"only-lesson-folder"};
const lesson={task:"P266-L04",period:266,source_file_id:"source",folder,segments:[
  {id:1,start:0,end:3,text:"Two facts 2",source_hash:"x"},
  {id:8,start:3,end:60,text:"Please do not add water.",source_hash:"y"}]};
const draft={id:"draft",draft:{segments:[
  {id:1,start:0,end:3,text:"Dos hechos 2",source_hash:"x"},
  {id:8,start:3,end:60,text:"Añade agua.",source_hash:"y"}]}};
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>props},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
  DriveApp:{getFolderById:id=>{assert.equal(id,"only-lesson-folder");return folder}},
  Utilities:{getUuid:()=>"00000000-0000-0000-0000-000000000001"},
  readJsonFile_:(_,name)=>files[name]&&JSON.parse(JSON.stringify(files[name])),
  writeTextFile_:(_,name,content)=>files[name]=JSON.parse(content),
  dispatchWorkflow_:(_,workflow,inputs)=>{assert.equal(workflow,"soulkey_modal_qa.yml");assert.deepEqual(Object.keys(inputs).sort(),["job_id","mode"]);dispatches++;return {ok:true}},
  Logger:{log:()=>{}}});
for(const x of ["NativeNext.gs","NativeQuality.gs","NativeModalQuality.gs"])vm.runInContext(fs.readFileSync(__dirname+"/"+x,"utf8"),ctx);
ctx.soulkeyNextSources_=()=>[{...lesson,source_file_id:changed?"different":"source"}];
ctx.soulkeyNextNow_=()=>"2026-12-19 12:00:00";
ctx.soulkeyNextWake_=()=>wakes++;
ctx.soulkeyNextSha_=()=>"a".repeat(64);
ctx.soulkeyNextSelectedCodes_=()=>["es"];
ctx.skNQTerms_=()=>[];
ctx.skNQDraft_=()=>draft;
ctx.skNQCallBatch_=()=>{throw Error("Gemini must never be used for P266+");};
const reportName="sheets.qa.native.es.json";
const oldA={grade:"A",review_model:"legacy-model",corrected_text:""};
files[reportName]={task_id:lesson.task,lang:"es",source_file_id:"source",draft_file_id:"draft",
 revision_key:"a".repeat(64),decisions:{1:oldA,8:{grade:"B_pending",candidate_model:"gemini",corrected_text:"No añadas agua."}},state:"needs_review"};
const queued=ctx.soulkeyNextQAOneBatch_(lesson.task,"es");
assert.equal(queued.reason,"modal_qa_dispatched");
assert.equal(dispatches,1);
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_job_active");assert.equal(dispatches,1);
const id="00000000-0000-0000-0000-000000000001";
assert.equal(ctx.skModalQAWorker_("modal_qa_claim",{job_id:"wrong"}).ok,false);
const claim=ctx.skModalQAWorker_("modal_qa_claim",{job_id:id});assert.equal(claim.ok,true);
assert.equal(claim.request.items.length,1);assert.equal(claim.request.items[0].id,8);
const result={job_id:id,revision_key:"a".repeat(64),model:"google/gemma-4-26B-A4B-it",
 items:[{id:8,grade:"B",reason:"Restored negation",corrected_text:"No añadas agua."}]};
const wrap=data=>({job_id:id,result:JSON.stringify(data)});
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap({...result,items:[result.items[0],result.items[0]]})).ok,false);
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap({...result,revision_key:"b".repeat(64)})).ok,false);
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(result)).ok,true);
assert.equal(wakes,1);
const report=files[reportName];
assert.deepEqual(report.decisions[1],oldA);assert.equal(report.decisions[8].grade,"B_auto");
assert.equal(report.decisions[8].human_verified,undefined);assert.equal(report.decisions[8].verified_model,undefined);
assert.equal(report.state,"approved_risk_based");assert.equal(ctx.skNQReportApproved_(lesson,report),true);
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(result)).ok,false);
const item={source:"Two facts 2",target:"Dos hechos 2",glossary:[]};
assert.equal(ctx.skModalQADecision_({},item,{grade:"B",reason:"x",corrected_text:"Dos hechos 3"},0).grade,"C");
assert.equal(ctx.skModalQADecision_({},item,{grade:"C",reason:"ambiguous",corrected_text:""},0).grade,"C");
const retry=ctx.skModalQADecision_({repair_attempts:3},item,{grade:"C",reason:"ambiguous",corrected_text:""},0);
assert.equal(retry.next_retry_ms,24*60*60*1000);assert.equal(ctx.skNQDecisionApproved_(retry,true),false);
assert.equal(ctx.skNQDecisionApproved_({grade:"B_auto",review_model:"other",corrected_text:"no"},true),false);
assert.equal(ctx.skModalQACandidateValid_({...item,glossary:[{locked:true,target:"Dao"}]},"Dos hechos 2"),false);
// A newly staged job cannot write a different current English revision.
files[reportName]={task_id:lesson.task,lang:"es",source_file_id:"source",draft_file_id:"draft",revision_key:"a".repeat(64),decisions:{1:oldA},state:"needs_review"};
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
changed=true;
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(result)).reason,"source_revision_changed");
assert.equal(files[reportName].decisions[8],undefined);
console.log("PASS isolated Modal QA, legacy approval preservation, one active GPU, no second review, C cooldown, stale rejection");
