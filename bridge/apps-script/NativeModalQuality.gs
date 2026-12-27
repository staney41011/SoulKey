/**
 * P266+ single-model, asynchronous Modal QA. Existing approved decisions and
 * historical deliveries remain valid; B_auto never claims independent review.
 * The existing authenticated audio_reconcile route carries scoped work only.
 */
const SK_MODAL_QA_MODEL="google/gemma-4-26B-A4B-it";
const SK_MODAL_QA_POLICY="modal_single_model_structural_v1";
const SK_MODAL_QA_ACTIVE="SOULKEY_MODAL_QA_ACTIVE_V1";
const SK_MODAL_QA_PAUSE="SOULKEY_MODAL_QA_PAUSE_UNTIL_V1";
const SK_MODAL_QA_MAX_ITEMS=96;
const SK_MODAL_QA_LEASE_MS=45*60*1000;
const SK_MODAL_P266_PARALLEL=6;
const SK_MODAL_QA_WORKFLOW="soulkey_modal_qa.yml";

function skModalQAReady_(){
  return PropertiesService.getScriptProperties().getProperty("SOULKEY_MODAL_QA_ENABLED")==="yes";
}
function soulkeyModalQAEnable(){
  const props=PropertiesService.getScriptProperties();
  props.setProperty("SOULKEY_MODAL_QA_ENABLED","yes");
  if(typeof soulkeyNextWake_==="function")soulkeyNextWake_("modal_qa_enabled");
  return {ok:true,mode:"modal_single_model_c_best_of_two_v1",enabled:true};
}
// Authenticated one-time budget-resume recovery. Clear only the verified
// P267 budget stop, never remove an active lease or reopen unrelated history.
function soulkeyModalQAResumeBudget_(scope){
  if(scope!=="P267")return {ok:false,stage:"native_sheets",reason:"invalid_period"};
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return {ok:false,stage:"native_sheets",reason:"busy"};
  try{
    if(!skModalQAReady_()||Number(props.getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD"))!==267)
      return {ok:false,stage:"native_sheets",reason:"period_not_active"};
    const paused=Number(props.getProperty(SK_MODAL_QA_PAUSE)||0);
    if(paused<=Date.now())return {ok:true,stage:"native_sheets",mode:"modal_qa_resume_budget",reason:"not_paused"};
    if(skModalQAReadJobs_(props).some(x=>Number(x.expires_ms)>Date.now()))
      return {ok:false,stage:"native_sheets",reason:"active_qa_job"};
    const source=soulkeyNextSources_("P267-L01",true).find(x=>x.task==="P267-L01");
    const report=source&&readJsonFile_(source.folder,skModalQAReportName_("es"));
    if(!report||report.task_id!=="P267-L01"||report.lang!=="es"||
       report.source_file_id!==source.source_file_id||report.last_error!=="modal_budget_guard_stop"||
       !report.modal_job||report.modal_job.state!=="deferred")
      return {ok:false,stage:"native_sheets",reason:"budget_pause_not_verified"};
    props.deleteProperty(SK_MODAL_QA_PAUSE);
    soulkeyNextWake_("authorized_p267_budget_resume");
    return {ok:true,stage:"native_sheets",mode:"modal_qa_resume_budget",reason:"budget_pause_resumed"};
  }finally{lock.releaseLock();}
}
// A second, specifically owner-approved restart for the verified 23:36
// P267-L01 Indonesian budget stop. Never clear an unrelated or future pause.
function soulkeyModalQAResumePaidP267_(scope){
  if(scope!=="P267"||soulkeyNextNow_().slice(0,7)!=="2026-12")
    return {ok:false,stage:"native_sheets",reason:"outside_paid_scope"};
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return {ok:false,stage:"native_sheets",reason:"busy"};
  try{
    if(!skModalQAReady_()||Number(props.getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD"))!==267)
      return {ok:false,stage:"native_sheets",reason:"period_not_active"};
    if(Number(props.getProperty(SK_MODAL_QA_PAUSE)||0)<=Date.now())
      return {ok:true,stage:"native_sheets",mode:"modal_qa_resume_paid_p267",reason:"not_paused"};
    if(skModalQAReadJobs_(props).some(x=>Number(x.expires_ms)>Date.now()))
      return {ok:false,stage:"native_sheets",reason:"active_qa_job"};
    const source=soulkeyNextSources_("P267-L01",true).find(x=>x.task==="P267-L01");
    const report=source&&readJsonFile_(source.folder,skModalQAReportName_("id"));
    if(!report||report.task_id!=="P267-L01"||report.lang!=="id"||
       report.source_file_id!==source.source_file_id||report.last_error!=="modal_budget_guard_stop"||
       !report.modal_job||report.modal_job.state!=="deferred"||
       report.modal_job.id!=="55f09e30-c2ec-47d7-9d0a-b541d4229113")
      return {ok:false,stage:"native_sheets",reason:"budget_pause_not_verified"};
    props.deleteProperty(SK_MODAL_QA_PAUSE);
    soulkeyNextWake_("authorized_p267_paid_budget_resume");
    return {ok:true,stage:"native_sheets",mode:"modal_qa_resume_paid_p267",reason:"budget_pause_resumed"};
  }finally{lock.releaseLock();}
}
function skModalQAReadJobs_(props){
  try{
    const value=JSON.parse(props.getProperty(SK_MODAL_QA_ACTIVE)||"null");
    // Preserve an in-flight V1 single-job lease during deployment.
    return Array.isArray(value)?value.filter(function(x){return x&&x.job_id;}):value&&value.job_id?[value]:[];
  }catch(_){return [];}
}
function skModalQAWriteJobs_(props,jobs){
  if(jobs.length)props.setProperty(SK_MODAL_QA_ACTIVE,JSON.stringify(jobs));
  else props.deleteProperty(SK_MODAL_QA_ACTIVE);
}
function skModalQARemoveJob_(props,id){
  skModalQAWriteJobs_(props,skModalQAReadJobs_(props).filter(function(x){return x.job_id!==id;}));
}
function skModalQAReadActive_(props){return skModalQAReadJobs_(props)[0]||null;}
function skModalQAValidJob_(p,id){
  return !!(p&&String(p.job_id)===String(id)&&/^[-a-f0-9]{36}$/.test(String(id))&&
    Number(p.expires_ms)>Date.now()&&/^P[0-9]+-L[0-9]+$/.test(p.task)&&
    SK_NEXT_LANGS.indexOf(p.lang)>=0);
}
function skModalQAReportName_(lang){return "sheets.qa.native."+lang+".json";}
function skModalQARequestName_(lang){return "sheets.modal_qa.request."+lang+".json";}
function skModalQACandidateValid_(item,text){
  if(!skNQCandidateValid_(item,text))return false;
  // Numeric comparisons are conservative: retain every explicit Arabic
  // numeral from the authoritative source; do not silently add others.
  const nums=function(s){return (String(s||"").match(/[0-9]+(?:[.,][0-9]+)*/g)||[]).map(String).sort();};
  const lang=String(item.language||"");
  let local=String(text||"");
  // Decimal digit glyphs are the same values, not added or removed numbers.
  if(lang==="km")local=local.replace(/[\u17e0-\u17e9]/g,c=>String(c.charCodeAt(0)-0x17e0));
  if(lang==="th"){
    local=local.replace(/[\u0e50-\u0e59]/g,c=>String(c.charCodeAt(0)-0x0e50));
    // The local name of this specific brand represents the same source 7.
    // Only normalize it when the source contains that brand.
    if(/\b7[- ]?Eleven\b/i.test(String(item.source||"")))
      local=local.replace(/\u0e40\u0e0b\u0e40\u0e27\u0e48\u0e19\s*\u0e2d\u0e35\u0e40\u0e25\u0e1f\u0e40\u0e27\u0e48\u0e19/g,"7-Eleven");
  }
  const source=nums(item.source),target=nums(local);
  // Exact matches remain valid. Only well-formed English integer grouping
  // can map to the corresponding dot grouping in explicitly known locales.
  // Never strip arbitrary punctuation or convert decimal/date fragments.
  const rest=target.slice(),missing=[];
  for(const n of source){
    const i=rest.indexOf(n);
    if(i>=0)rest.splice(i,1);else missing.push(n);
  }
  if(missing.length&&!["es","id","vi"].includes(String(item.language||"")))return false;
  for(const n of missing){
    if(!/^[1-9][0-9]{0,2}(?:,[0-9]{3})+$/.test(n))return false;
    const i=rest.indexOf(n.replace(/,/g,"."));
    if(i<0)return false;
    rest.splice(i,1);
  }
  // A Thai rendering can express a standalone English "ten" as 10.
  // Count exact occurrences; do not guess compound numbers or allow extra digits.
  if(rest.length&&lang==="th"&&rest.every(n=>n==="10")){
    const standalone=String(item.source||"").match(/(?<![A-Za-z-])ten(?![A-Za-z-]|\s+(?:hundred|thousand|million|billion)\b)/gi)||[];
    if(rest.length===standalone.length)return true;
  }
  return rest.length===0;
}
// Scores belong to the exact translation scored by this same model.
function skModalQAScoreValid_(v){return Number.isInteger(v)&&v>=0&&v<=100;}
function skModalQABest_(rows){
  return rows.reduce(function(best,row){
    return row&&skModalQAScoreValid_(row.score)&&String(row.text||"").trim()&&
      (!best||row.score>best.score)?row:best;
  },null);
}
function skModalQAFallbackValid_(d){
  if(!d||d.grade!=="C_fallback"||!["modal","google_ai_studio"].includes(d.review_provider)||
     d.review_model!==SK_MODAL_QA_MODEL||d.approval_policy!=="modal_single_model_c_best_of_two_v1"||
     !Array.isArray(d.c_reviews)||d.c_reviews.length!==2||
     d.c_reviews.some(function(r){return !r||r.grade!=="C"||!Number.isInteger(r.attempt)||r.attempt<1||
       (r.best!==null&&(!r.best||!skModalQAScoreValid_(r.best.score)||!String(r.best.text||"").trim()));})||d.c_reviews[0].attempt>=d.c_reviews[1].attempt)return false;
  const best=skModalQABest_(d.c_reviews.map(function(r){return r.best;}));
  return !!best&&d.fallback_score===best.score&&d.corrected_text===best.text;
}
function skModalQADecision_(prior,item,answer,now){
  prior=prior||{};
  const attempts=Number(prior.repair_attempts||0)+1;
  const base={review_model:SK_MODAL_QA_MODEL,review_provider:"modal",
    approval_policy:SK_MODAL_QA_POLICY,reason:String(answer.reason||"").slice(0,500),
    repair_attempts:attempts,next_retry_ms:0};
  if(answer.grade==="A"&&skModalQACandidateValid_(item,item.target)){
    return Object.assign(base,{grade:"A",corrected_text:""});
  }
  if(answer.grade==="B"&&skModalQACandidateValid_(item,answer.corrected_text)){
    return Object.assign(base,{grade:"B_auto",corrected_text:String(answer.corrected_text).trim(),
      candidate_model:SK_MODAL_QA_MODEL});
  }
  // Count only complete, scored model replies. HTTP errors/malformed results never
  // get here. If an A/B fails structural checks it is treated as non-passing.
  let reviews=prior.approval_policy==="modal_single_model_c_best_of_two_v1"&&
    Array.isArray(prior.c_reviews)?prior.c_reviews.slice(-1):[];
  if(skModalQAScoreValid_(answer.draft_score)&&skModalQAScoreValid_(answer.candidate_score)){
    const draft=skModalQACandidateValid_(item,item.target)?{
      text:String(item.target).trim(),score:answer.draft_score,kind:"draft"}:null;
    const candidate=skModalQACandidateValid_(item,answer.corrected_text)?{
      text:String(answer.corrected_text).trim(),score:answer.candidate_score,kind:"candidate"}:null;
    reviews.push({grade:"C",model_grade:answer.grade,reason:base.reason,
      best:skModalQABest_([candidate,draft]),attempt:attempts});
  }
  const best=skModalQABest_(reviews.map(function(r){return r.best;}));
  const policy={approval_policy:"modal_single_model_c_best_of_two_v1",c_reviews:reviews};
  if(reviews.length===2&&best){
    // This is explicitly best-effort release, NOT a semantic A/B pass.
    return Object.assign(base,policy,{grade:"C_fallback",corrected_text:best.text,
      fallback_score:best.score,candidate_model:SK_MODAL_QA_MODEL,
      reason:"兩次未達驗收標準，依同模型評分擇優交付；"+base.reason});
  }
  // If both results are structurally unusable (e.g. wrong locked term or missing
  // number), never publish a corrupt result. Remain fully automatic, with cooldown.
  const wait=reviews.length===2?60:5;
  return Object.assign(base,policy,{grade:"C",corrected_text:"",
    last_candidate:best?best.text:String(answer.corrected_text||prior.last_candidate||"").slice(0,12000),
    next_retry_ms:now+wait*60000});
}
// Retry the five positively identified formatting false positives once under
// the corrected rules, without changing any approval or unrelated cooldown.
function skModalLocaleRetry_(lesson,lang,a,d,source,target){
  if(!source||!target||lesson.task!=="P267-L01"||!({th:[109,140,145],km:[30,39]}[lang]||[]).includes(a.id)||
     !d||d.grade!=="C"||d.repair_attempts!==2||d.locale_retry_v186||
     d.review_provider!=="modal"||d.review_model!==SK_MODAL_QA_MODEL)return false;
  const item={source:source.text,target:target.text,glossary:a.glossary,language:lang};
  return skModalQACandidateValid_(item,item.target)||
    (!!d.last_candidate&&skModalQACandidateValid_(item,d.last_candidate));
}
function skModalQASelect_(lesson,lang,draft,audits,decisions,now){
  const en={},target={},pos={};
  lesson.segments.forEach(function(s,i){en[String(s.id)]=s;pos[String(s.id)]=i;});
  draft.segments.forEach(function(s){target[String(s.id)]=s;});
  const eligible=audits.filter(function(a){
    const d=decisions[String(a.id)]||{};
    return a.selected_for_ai&&!a.hard_errors.length&&!skNQDecisionApproved_(d,true)&&
      (Number(d.next_retry_ms||0)<=now||skModalLocaleRetry_(lesson,lang,a,d,en[String(a.id)],target[String(a.id)]));
  });
  // First pass before repeated repairs. One difficult segment cannot starve
  // as-yet unreviewed segments of the same language.
  eligible.sort(function(a,b){
    const x=decisions[String(a.id)],y=decisions[String(b.id)];
    return Number(!!x)-Number(!!y)||Number(x&&x.repair_attempts||0)-Number(y&&y.repair_attempts||0)||
      pos[String(a.id)]-pos[String(b.id)];
  });
  return eligible.slice(0,Number(lesson.period)>=266?SK_MODAL_QA_MAX_ITEMS:48).map(function(a){
    const key=String(a.id),d=decisions[key]||{},ix=pos[key];
    const context=[ix-1,ix+1].filter(function(i){return i>=0&&i<lesson.segments.length;}).map(function(i){
      const neighbor=lesson.segments[i];
      return {side:i<ix?"previous":"next",source:String(neighbor.text||"").slice(0,400),
        target:String((target[String(neighbor.id)]||{}).text||"").slice(0,400)};
    });
    // Prior Gemini proposals are only information; Modal re-evaluates the actual
    // draft against English and aligned Chinese. No unreviewed proposal is imported.
    return {id:a.id,source:en[key].text,target:target[key].text,
      chinese_reference:en[key].chinese_reference,context:context,
      risk_flags:a.risk_flags,glossary:a.glossary,
      previous_feedback:String(d.reason||"").slice(0,500),
      previous_candidate:String(d.corrected_text||d.last_candidate||"").slice(0,12000)};
  });
}
// Current-period only; worker independently verifies scoped billing and reserves
// headroom for both active containers. No change to approval or revision gates.
function skModalP267Parallel_(lesson,jobs){
  return /^P267-L0[1-4]$/.test(String(lesson.task||""))&&
    soulkeyNextNow_().slice(0,7)==="2026-12"&&
    jobs.every(function(x){return /^P267-L0[1-4]$/.test(x.task);});
}
function skModalQADispatch_(lesson,lang,draft,old,review,audits){
  const props=PropertiesService.getScriptProperties(),now=Date.now();
  if(typeof skP267DirectAudio_==="function"&&skP267DirectAudio_(lesson.task))return {ok:true,reviewed:0,reason:"p267_direct_audio_no_ai_qa"};
  if(!skModalQAReady_())return {ok:true,reviewed:0,reason:"modal_qa_waiting_activation"};
  const sprint=Number(lesson.period)===266;
  if(Number(props.getProperty(SK_MODAL_QA_PAUSE)||0)>now)return {ok:true,reviewed:0,reason:"modal_qa_budget_or_retry_cooldown"};
  const jobs=skModalQAReadJobs_(props).filter(function(x){return Number(x.expires_ms)>now;});
  skModalQAWriteJobs_(props,jobs);
  if(jobs.some(function(x){return x.task===lesson.task&&x.lang===lang;}))
    return {ok:true,reviewed:0,reason:"modal_qa_job_active"};
  const parallel=skModalP267Parallel_(lesson,jobs);
  const capacity=parallel?2:sprint&&jobs.every(function(x){return /^P266-L\d+$/.test(x.task);})?SK_MODAL_P266_PARALLEL:1;
  if(jobs.length>=capacity)return {ok:true,reviewed:0,reason:"modal_qa_capacity_full"};
  if(Number((old.modal_job||{}).retry_after_ms||0)>now)return null;
  const decisions=old.decisions||{};
  const items=skModalQASelect_(lesson,lang,draft.draft,audits,decisions,now);
  if(!items.length)return null;
  // Count the scoped exception once, prior to dispatch. Existing leases keep
  // the retry idempotent even if notification or transport is ambiguous.
  items.forEach(function(item){
    const d=decisions[String(item.id)];
    if(d&&Number(d.next_retry_ms||0)>now)
      d.locale_retry_v186=true;
  });
  const job={job_id:Utilities.getUuid(),task:lesson.task,lang:lang,
    revision_key:review.key,source_file_id:lesson.source_file_id,draft_file_id:draft.id,
    folder_id:lesson.folder.getId(),expires_ms:now+SK_MODAL_QA_LEASE_MS};
  const request={job_id:job.job_id,task_id:lesson.task,language:lang,
    revision_key:review.key,model:SK_MODAL_QA_MODEL,items:items};
  writeTextFile_(lesson.folder,skModalQARequestName_(lang),JSON.stringify(request),"application/json");
  // Store only nonsecret identity in properties. The worker uses the existing
  // secret-authenticated route, never a public workflow input as a credential.
  skModalQAWriteJobs_(props,jobs.concat([job]));
  old.decisions=decisions;old.audits=audits;old.glossary_snapshot=review.terms;
  old.last_error="";old.modal_job={id:job.job_id,items:items.length,state:"queued"};
  old.updated_at=soulkeyNextNow_();
  old.summary=skNQSummary_(audits,decisions,true);old.state=old.summary.state;
  writeTextFile_(lesson.folder,skModalQAReportName_(lang),JSON.stringify(old,null,2),"application/json");
  let sent;
  try{
    const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
    if(!token)throw Error("github_token_missing");
    sent=dispatchWorkflow_(token,SK_MODAL_QA_WORKFLOW,{mode:parallel?"period_job":"job",job_id:job.job_id});
    // A network failure may be ambiguous: preserve lease until expiration to
    // avoid a duplicate GPU dispatch. Definitive rejection is safe to retry later.
    if(!sent.ok){
      // A definite HTTP rejection (4xx) did not start a run. Release only
      // this lane's lease, preserving other parallel jobs.
      if(Number(sent.github_status)>=400&&Number(sent.github_status)<500){
        skModalQARemoveJob_(props,job.job_id);
        old.last_error="modal_qa_dispatch_failed";old.modal_job.state="deferred";
        old.modal_job.retry_after_ms=now+2*60000;
        writeTextFile_(lesson.folder,skModalQAReportName_(lang),JSON.stringify(old,null,2),"application/json");
        return {ok:false,reviewed:0,error:"modal_qa_dispatch_failed"};
      }
      throw Error("modal_qa_dispatch_rejected");
    }
  }catch(e){
    old.last_error="modal_qa_dispatch_failed";
    old.modal_job.state="dispatch_unconfirmed";
    writeTextFile_(lesson.folder,skModalQAReportName_(lang),JSON.stringify(old,null,2),"application/json");
    return {ok:false,reviewed:0,error:"modal_qa_dispatch_failed"};
  }
  return {ok:true,reviewed:0,queued:1,task:lesson.task,lang:lang,reason:"modal_qa_dispatched"};
}
// Called ONLY after the existing audio_reconcile secret has been verified.
// A successful scoped worker can refill one free slot without consuming the
// extra Apps Script trigger allowance. The ordinary scheduler remains fallback.
function skModalQARefillPeriod_(scope){
  const props=PropertiesService.getScriptProperties();
  const match=String(scope||"").match(/^P([0-9]+)$/);
  const period=match?Number(match[1]):0;
  if(period<267||String(scope)!=="P"+period||
     Number(props.getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD"))!==period||
     (period===267&&soulkeyNextNow_().slice(0,7)!=="2026-12")||!skModalQAReady_())
    return {ok:false,stage:"native_sheets",reason:"outside_active_period"};
  if(period===267&&typeof skP267DirectAudio_==="function"&&skP267DirectAudio_("P267-L01"))return {ok:true,stage:"native_sheets",reason:"p267_direct_audio_no_ai_qa"};
  if(Number(props.getProperty(SK_MODAL_QA_PAUSE)||0)>Date.now())
    return {ok:true,stage:"native_sheets",reason:"modal_qa_budget_or_retry_cooldown"};
  // The normal batch path takes the script lock, checks the exact source,
  // active same-lane leases, total capacity, cooldown, and current revision.
  const r=soulkeyNextQAOneBatch_(null,null,null,period);
  return {ok:!!r.ok,stage:"native_sheets",mode:"modal_qa_refill_period",reason:r.reason||r.error||"",
    result:{ok:!!r.ok,reason:r.reason||r.error||"",queued:Number(r.queued||0),task:r.task||"",lang:r.lang||""}};
}
function skModalQAWorker_(action,p){
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return {ok:false,reason:"busy"};
  let wake=false;
  try{
    const jobs=skModalQAReadJobs_(props);
    const job=action==="modal_qa_status"?jobs[0]:jobs.find(function(x){return x.job_id===p.job_id;});
    if(action==="modal_qa_status")return {ok:true,enabled:skModalQAReady_(),policy:"modal_single_model_c_best_of_two_v1",
      active:job?{task:job.task,lang:job.lang,expires_ms:job.expires_ms}:null,active_count:jobs.length,
      pause_until_ms:Number(props.getProperty(SK_MODAL_QA_PAUSE)||0)};
    if(!skModalQAReady_()||!skModalQAValidJob_(job,p.job_id))return {ok:false,reason:"job_not_current"};
    const folder=DriveApp.getFolderById(job.folder_id);
    const req=readJsonFile_(folder,skModalQARequestName_(job.lang));
    if(!req||req.job_id!==job.job_id||req.revision_key!==job.revision_key||
       req.task_id!==job.task||req.language!==job.lang||req.model!==SK_MODAL_QA_MODEL||
       !Array.isArray(req.items)||req.items.length>SK_MODAL_QA_MAX_ITEMS)return {ok:false,reason:"request_mismatch"};
    if(action==="modal_qa_claim")return {ok:true,request:req};
    const old=readJsonFile_(folder,skModalQAReportName_(job.lang));
    if(!old||old.revision_key!==job.revision_key||old.task_id!==job.task||
       old.lang!==job.lang||old.source_file_id!==job.source_file_id||
       !old.modal_job||old.modal_job.id!==job.job_id)return {ok:false,reason:"report_mismatch"};
    if(action==="modal_qa_fail"){
      const error=String(p.error||"modal_qa_worker_failed");
      const safe=/^(modal_budget_guard_stop|free_gemma_unavailable|modal_api_missing|modal_credentials_not_configured|modal_qa_worker_failed|modal_qa_no_valid_results|model_unavailable|model_timeout)$/.test(error)?error:"modal_qa_worker_failed";
      old.last_error=safe;old.updated_at=soulkeyNextNow_();old.modal_job.state="deferred";
      if(/^P266-L\d+$/.test(job.task)&&safe!=="modal_budget_guard_stop"&&safe!=="free_gemma_unavailable"){
        old.modal_job.retry_after_ms=Date.now()+2*60000;
        wake=true;
      }else props.setProperty(SK_MODAL_QA_PAUSE,String(Date.now()+(safe==="modal_budget_guard_stop"?24*60:10)*60000));
      writeTextFile_(folder,skModalQAReportName_(job.lang),JSON.stringify(old,null,2),"application/json");
      skModalQARemoveJob_(props,job.job_id);
      return {ok:true,reason:"retry_scheduled"};
    }
    let result;
    try{result=JSON.parse(String(p.result||""));}catch(_){return {ok:false,reason:"invalid_result"};}
    if(!result||result.job_id!==job.job_id||result.revision_key!==job.revision_key||
       result.model!==SK_MODAL_QA_MODEL||!["modal","google_ai_studio"].includes(result.provider||"modal")||!Array.isArray(result.items)||
       !result.items.length||result.items.length>req.items.length)return {ok:false,reason:"result_mismatch"};
    const input=Object.fromEntries(req.items.map(function(x){return [String(x.id),x];})),seen={};
    for(const x of result.items){
      const id=String(x.id);
      if(!Number.isInteger(x.id)||!input[id]||seen[id]||!["A","B","C"].includes(x.grade)||
         typeof x.reason!=="string"||typeof x.corrected_text!=="string"||
         x.reason.length>2000||x.corrected_text.length>12000||
         !skModalQAScoreValid_(x.draft_score)||!skModalQAScoreValid_(x.candidate_score)||
         (x.grade!=="A"&&!x.corrected_text.trim())||
         (x.grade==="A"&&(x.corrected_text.trim()||x.draft_score!==x.candidate_score)))return {ok:false,reason:"invalid_result_item"};
      seen[id]=true;
    }
    // Re-read authoritative current English/draft/glossary; no stale-result
    // overwrite, no trust in the request digest alone.
    const lesson=soulkeyNextSources_(job.task,true).find(function(x){return x.task===job.task;});
    if(!lesson||lesson.source_file_id!==job.source_file_id){skModalQARemoveJob_(props,job.job_id);return {ok:false,reason:"source_revision_changed"};}
    const draft=skNQDraft_(lesson,job.lang);
    if(!draft||draft.id!==job.draft_file_id){skModalQARemoveJob_(props,job.job_id);return {ok:false,reason:"source_revision_changed"};}
    const review=skNQRevision_(lesson,job.lang,draft.draft,skNQTerms_(),old);
    if(!review.current||review.key!==job.revision_key){skModalQARemoveJob_(props,job.job_id);return {ok:false,reason:"source_revision_changed"};}
    const audits=skNQRisks_(lesson,draft.draft,job.lang,review.terms),decisions=old.decisions||{};
    const auditBy=Object.fromEntries(audits.map(function(x){return [String(x.id),x];}));
    let processed=0;
    result.items.forEach(function(answer){
      const id=String(answer.id),a=auditBy[id];
      if(!a||a.hard_errors.length||skNQDecisionApproved_(decisions[id],true))return;
      decisions[id]=skModalQADecision_(decisions[id],Object.assign({},input[id],{language:job.lang}),answer,Date.now());
      decisions[id].review_provider=result.provider||"modal";
      processed++;
    });
    old.decisions=decisions;old.audits=audits;old.glossary_snapshot=review.terms;
    old.summary=skNQSummary_(audits,decisions,true);old.state=old.summary.state;
    old.review_scope=old.summary.review_scope;old.version="native-modal-single-model-qa-v2";
    old.review_models=Array.from(new Set(Object.values(decisions).map(function(d){return d.review_model;}).filter(Boolean)));
    old.last_error="";old.updated_at=soulkeyNextNow_();old.modal_job.state="applied";old.modal_job.processed=processed;
    writeTextFile_(folder,skModalQAReportName_(job.lang),JSON.stringify(old,null,2),"application/json");
    skModalQARemoveJob_(props,job.job_id);wake=true;
    return {ok:true,processed:processed,
      approved:skNQReportApproved_(lesson,old),
      progress:old.summary.model_reviewed_complete+"/"+old.summary.model_review_required};
  }finally{
    lock.releaseLock();
    if(wake&&typeof soulkeyNextWake_==="function")soulkeyNextWake_("modal_qa_result");
  }
}
