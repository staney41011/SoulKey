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
assert.equal(ctx.skP266DraftAudioSprint_(lesson.task),true);
assert.equal(ctx.skP266DraftAudioSprint_("P267-L04"),false);
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"p266_draft_audio_sprint");
// Exercise the ordinary QA path under a future/restored QA configuration.
ctx.skP266DraftAudioSprint_=()=>false;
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
 items:[{id:8,grade:"B",reason:"Restored negation",corrected_text:"No añadas agua.",draft_score:40,candidate_score:100}]};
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
const first=ctx.skModalQADecision_({},item,{grade:"C",reason:"ambiguous",corrected_text:"Hay dos hechos 2",draft_score:45,candidate_score:72},0);
assert.equal(first.grade,"C");
assert.equal(first.c_reviews.length,1);
assert.equal(first.next_retry_ms,5*60*1000);
assert.equal(ctx.skNQDecisionApproved_(first,true),false);
const second=ctx.skModalQADecision_(first,item,{grade:"C",reason:"still ambiguous",corrected_text:"Existen dos hechos 2",draft_score:45,candidate_score:62},300000);
assert.equal(second.grade,"C_fallback");
assert.equal(second.corrected_text,"Hay dos hechos 2");
assert.equal(second.fallback_score,72);
assert.equal(second.c_reviews.length,2);
assert.equal(second.next_retry_ms,0);
assert.equal(ctx.skNQDecisionApproved_(second,true),true);
const higher=ctx.skModalQADecision_(first,item,{grade:"C",reason:"still ambiguous",corrected_text:"Existen dos hechos 2",draft_score:45,candidate_score:78},300000);
assert.equal(higher.corrected_text,"Existen dos hechos 2");
const tampered={...higher,corrected_text:"forged"};
assert.equal(ctx.skNQDecisionApproved_(tampered,true),false);
// If the draft receives the higher score, the exact draft is selected.
const draftBest=ctx.skModalQADecision_(first,item,{grade:"C",reason:"still ambiguous",corrected_text:"Existen dos hechos 2",draft_score:85,candidate_score:40},300000);
assert.equal(draftBest.corrected_text,item.target);
const firstBad=ctx.skModalQADecision_({},item,{grade:"B",reason:"wrong number",corrected_text:"Dos hechos 3",draft_score:50,candidate_score:95},0);
assert.equal(firstBad.grade,"C");assert.equal(firstBad.c_reviews[0].best.text,item.target);
const badItem={...item,target:"Dos hechos 3"};
const bad1=ctx.skModalQADecision_({},badItem,{grade:"C",reason:"wrong number",corrected_text:"Dos hechos 3",draft_score:50,candidate_score:95},0);
const bad2=ctx.skModalQADecision_(bad1,badItem,{grade:"C",reason:"wrong number",corrected_text:"Dos hechos 4",draft_score:60,candidate_score:96},300000);
assert.equal(bad2.grade,"C");assert.equal(bad2.next_retry_ms,300000+60*60000);
assert.equal(ctx.skNQDecisionApproved_(bad2,true),false);
assert.equal(ctx.skNQDecisionApproved_({grade:"B_auto",review_model:"other",corrected_text:"no"},true),false);
assert.equal(ctx.skModalQACandidateValid_({...item,glossary:[{locked:true,target:"Dao"}]},"Dos hechos 2"),false);
// End-to-end C fallback report and separate semantic pass counts.
files[reportName]={task_id:lesson.task,lang:"es",source_file_id:"source",draft_file_id:"draft",revision_key:"a".repeat(64),decisions:{1:oldA},state:"needs_review"};
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
const c1={...result,items:[{id:8,grade:"C",reason:"ambiguous",corrected_text:"Por favor, no añadas agua.",draft_score:30,candidate_score:75}]};
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap({...c1,items:[{...c1.items[0],candidate_score:101}]})).ok,false);
assert.equal(files[reportName].decisions[8],undefined);
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(c1)).ok,true);
assert.equal(files[reportName].decisions[8].grade,"C");
files[reportName].decisions[8].next_retry_ms=0;
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
// A failed infrastructure call neither adds a C review nor selects a candidate.
assert.equal(ctx.skModalQAWorker_("modal_qa_fail",{job_id:id,error:"model_timeout"}).ok,true);
assert.equal(files[reportName].decisions[8].c_reviews.length,1);
delete properties.SOULKEY_MODAL_QA_PAUSE_UNTIL_V1;
files[reportName].modal_job.retry_after_ms=0;
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
const c2={...result,items:[{id:8,grade:"C",reason:"ambiguous",corrected_text:"No agregues agua.",draft_score:30,candidate_score:70}]};
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(c2)).ok,true);
const fallbackReport=files[reportName];
assert.equal(fallbackReport.decisions[8].grade,"C_fallback");
assert.equal(fallbackReport.decisions[8].corrected_text,c1.items[0].corrected_text);
assert.equal(fallbackReport.summary.c_fallback_count,1);
assert.equal(fallbackReport.summary.model_reviewed_complete,2);
assert.equal(fallbackReport.summary.model_reviewed_pass,1);
assert.equal(fallbackReport.summary.review_scope,"all_segments_structural_plus_semantic_review_with_c_fallback");
assert.equal(ctx.skNQReportApproved_(lesson,fallbackReport),true);
assert.equal(ctx.skNQReportApproved_(lesson,{...fallbackReport,summary:{...fallbackReport.summary,review_scope:"all_segments_structural_plus_full_semantic_review"}}),false);
// A newly staged job cannot write a different current English revision.
files[reportName]={task_id:lesson.task,lang:"es",source_file_id:"source",draft_file_id:"draft",revision_key:"a".repeat(64),decisions:{1:oldA},state:"needs_review"};
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
changed=true;
assert.equal(ctx.skModalQAWorker_("modal_qa_submit",wrap(result)).reason,"source_revision_changed");
assert.equal(files[reportName].decisions[8],undefined);
// Different P266 lanes can run in parallel, yet a result can only modify
// the job's own lane. A failed lane must not delete a surviving lease.
changed=false;
files[reportName]={task_id:lesson.task,lang:"es",source_file_id:"source",draft_file_id:"draft",
 revision_key:"a".repeat(64),decisions:{1:oldA},state:"needs_review"};
ctx.soulkeyNextSelectedCodes_=()=>["es","id"];
let uid=10;
ctx.Utilities.getUuid=()=>"00000000-0000-0000-0000-"+String(uid++).padStart(12,"0");
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_dispatched");
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"id").reason,"modal_qa_dispatched");
let active=ctx.skModalQAReadJobs_(props);
assert.equal(active.length,2);
assert.notEqual(active[0].job_id,active[1].job_id);
assert.equal(ctx.soulkeyNextQAOneBatch_(lesson.task,"es").reason,"modal_qa_job_active");
assert.equal(ctx.skModalQAWorker_("modal_qa_claim",{job_id:active[0].job_id}).request.language,"es");
assert.equal(ctx.skModalQAWorker_("modal_qa_claim",{job_id:active[1].job_id}).request.language,"id");
assert.equal(ctx.skModalQAWorker_("modal_qa_fail",{job_id:active[0].job_id,error:"model_timeout"}).ok,true);
assert.equal(ctx.skModalQAWorker_("modal_qa_claim",{job_id:active[1].job_id}).ok,true);
assert.equal(ctx.skModalQAReadJobs_(props).length,1);
console.log("PASS isolated Modal QA, bounded parallel lanes, legacy approval preservation, no second review, C best of two, distinct fallback scope, stale rejection");

// P267 December urgency uses at most two jobs, each with its own lease.
delete properties.SOULKEY_MODAL_QA_ACTIVE_V1;
delete properties.SOULKEY_MODAL_QA_PAUSE_UNTIL_V1;
ctx.soulkeyNextNow_=()=>"2026-12-26 21:00:00";
const p267={...lesson,task:"P267-L01",period:267};
const review267={key:"k",terms:[]},a267=ctx.skNQRisks_(p267,draft.draft,"es",[]);
const modes=[];
ctx.dispatchWorkflow_=(_,workflow,inputs)=>{modes.push(inputs.mode);return {ok:true};};
const queue267=lang=>ctx.skModalQADispatch_(p267,lang,draft,{decisions:{}},review267,a267);
assert.equal(queue267("es").reason,"modal_qa_dispatched");
assert.equal(queue267("id").reason,"modal_qa_dispatched");
assert.equal(queue267("km").reason,"modal_qa_capacity_full");
assert.equal(queue267("es").reason,"modal_qa_job_active");
assert.deepEqual(modes,["period_job","period_job"]);
assert.equal(ctx.skModalQAReadJobs_(props).length,2);
console.log("PASS P267 two-lane deadline cap and same-lane duplicate protection");

const groupedNumber={source:"The period lasted 60,000 years.",language:"es",glossary:[]};
assert.equal(ctx.skModalQACandidateValid_(groupedNumber,"El periodo duro 60.000 anos."),true);
assert.equal(ctx.skModalQACandidateValid_(groupedNumber,"El periodo duro 60.001 anos."),false);
assert.equal(ctx.skModalQACandidateValid_(groupedNumber,"El periodo duro 60.00 anos."),false);
assert.equal(ctx.skModalQACandidateValid_(groupedNumber,"El periodo duro 60.000 anos y 1 dia."),false);
assert.equal(ctx.skModalQACandidateValid_({...groupedNumber,language:"th"},"El periodo duro 60.000 anos."),false);
assert.equal(ctx.skModalQACandidateValid_({...groupedNumber,source:"The value is 6.000."},"El valor es 6,000."),false);
const groupedDecision=ctx.skModalQADecision_({}, {...groupedNumber,target:"El periodo duro 60.000 anos."},
 {grade:"A",reason:"Same value",corrected_text:"",draft_score:98,candidate_score:98},0);
assert.equal(groupedDecision.grade,"A");
console.log("PASS locale-aware exact integer grouping, wrong/extra numbers remain rejected");


const kmNum={source:"There are 40 people.",language:"km",glossary:[]};
assert.equal(ctx.skModalQACandidateValid_(kmNum,"\u1798\u17b6\u1793\u1798\u1793\u17bb\u179f\u17d2\u179f \u17e4\u17e0 \u1793\u17b6\u1780\u17cb\u17d4"),true);
assert.equal(ctx.skModalQACandidateValid_(kmNum,"\u1798\u17b6\u1793\u1798\u1793\u17bb\u179f\u17d2\u179f \u17e4\u17e1 \u1793\u17b6\u1780\u17cb\u17d4"),false);
const thNum={source:"The store is 7-Eleven.",language:"th",glossary:[]};
assert.equal(ctx.skModalQACandidateValid_(thNum,"\u0e23\u0e49\u0e32\u0e19\u0e40\u0e0b\u0e40\u0e27\u0e48\u0e19\u0e2d\u0e35\u0e40\u0e25\u0e1f\u0e40\u0e27\u0e48\u0e19"),true);
assert.equal(ctx.skModalQACandidateValid_(thNum,"\u0e23\u0e49\u0e32\u0e19\u0e40\u0e0b\u0e40\u0e27\u0e48\u0e19\u0e2d\u0e35\u0e40\u0e25\u0e1f\u0e40\u0e27\u0e48\u0e19 8"),false);
assert.equal(ctx.skModalQACandidateValid_({...thNum,source:"The store closes at 7."},"\u0e23\u0e49\u0e32\u0e19\u0e40\u0e0b\u0e40\u0e27\u0e48\u0e19\u0e2d\u0e35\u0e40\u0e25\u0e1f\u0e40\u0e27\u0e48\u0e19"),false);
const ten={source:"There are ten features and ten examples.",language:"th",glossary:[]};
assert.equal(ctx.skModalQACandidateValid_(ten,"\u0e21\u0e35 10 \u0e1b\u0e23\u0e30\u0e01\u0e32\u0e23 \u0e41\u0e25\u0e30 \u0e51\u0e50 \u0e15\u0e31\u0e27\u0e2d\u0e22\u0e48\u0e32\u0e07"),true);
assert.equal(ctx.skModalQACandidateValid_(ten,"\u0e21\u0e35 11 \u0e1b\u0e23\u0e30\u0e01\u0e32\u0e23 \u0e41\u0e25\u0e30 10 \u0e15\u0e31\u0e27\u0e2d\u0e22\u0e48\u0e32\u0e07"),false);
assert.equal(ctx.skModalQACandidateValid_({...ten,source:"There are ten thousand examples."},"\u0e21\u0e35 10 \u0e15\u0e31\u0e27\u0e2d\u0e22\u0e48\u0e32\u0e07"),false);
const oldFormat={grade:"C",review_provider:"modal",review_model:"google/gemma-4-26B-A4B-it",repair_attempts:2};
assert.equal(ctx.skModalLocaleRetry_({task:"P267-L01"},"km",{id:39,glossary:[]},oldFormat,{text:kmNum.source},{text:"\u1798\u17b6\u1793\u1798\u1793\u17bb\u179f\u17d2\u179f \u17e4\u17e0 \u1793\u17b6\u1780\u17cb\u17d4"}),true);
assert.equal(ctx.skModalLocaleRetry_({task:"P267-L02"},"km",{id:39,glossary:[]},oldFormat,{text:kmNum.source},{text:"\u1798\u17b6\u1793\u1798\u1793\u17bb\u179f\u17d2\u179f \u17e4\u17e0 \u1793\u17b6\u1780\u17cb\u17d4"}),false);
assert.equal(ctx.skModalLocaleRetry_({task:"P267-L01"},"km",{id:39,glossary:[]},{...oldFormat,locale_retry_v186:true},{text:kmNum.source},{text:"\u1798\u17b6\u1793\u1798\u1793\u17bb\u179f\u17d2\u179f \u17e4\u17e0 \u1793\u17b6\u1780\u17cb\u17d4"}),false);
console.log("PASS Khmer/Thai digits, exact brand, standalone ten and one-time scoped retry");

const futureSegments=Array.from({length:110},(_,i)=>({id:i+1,text:"English "+(i+1),chinese_reference:"reference"}));
const futureDraft={segments:futureSegments.map(s=>({id:s.id,text:"Target "+s.id}))};
const futureAudits=futureSegments.map(s=>({id:s.id,selected_for_ai:true,hard_errors:[],glossary:[],risk_flags:[]}));
const futureLesson={task:"P268-L01",period:268,segments:futureSegments};
assert.equal(ctx.skModalQASelect_(futureLesson,"es",futureDraft,futureAudits,{},Date.now()).length,96);
const retryLimited={decisions:{},modal_job:{retry_after_ms:Date.now()+600000}};
delete properties.SOULKEY_MODAL_QA_ACTIVE_V1;
assert.equal(ctx.skModalQADispatch_(futureLesson,"es",draft,retryLimited,review267,futureAudits),null);
console.log("PASS future 96-item batch ceiling and cooldown");
