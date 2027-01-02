/**
 * Exact-period NVIDIA trial. Uses the existing signed bridge/worker architecture.
 * Do not turn a production entitlement into unlimited fee authorization.
 * The scoped billing record must be separately verified from provider evidence.
 */
const SK_NV_P268_MODE="SOULKEY_NVIDIA_P268_MODE";
const SK_NV_P268_BILLING="SOULKEY_NVIDIA_P268_BILLING_V1";
const SK_NV_P268_LEDGER="SOULKEY_NVIDIA_P268_LEDGER_V1";
const SK_NV_P268_JOB="SOULKEY_NVIDIA_P268_JOB_V1";
// Owner confirmed this exact production route on 2026-12-27 and requested
// persistent entitlement on 2027-01-02. This is not proof of a price or balance.
const SK_NV_P268_ENDPOINT="https://integrate.api.nvidia.com/v1/chat/completions";
const SK_NV_P268_OWNER_ENTITLEMENT="SOULKEY_NVIDIA_P268_ENTITLEMENT_STATE";
const SK_NV_P268_INVALID_BILLING="SOULKEY_NVIDIA_P268_INVALID_BILLING_V1";
// Owner explicitly authorized running the existing NVIDIA production API for
// these three lessons despite missing account pricing (2027-01-02 Taiwan).
// This narrow, expiring request budget is NOT a verified dollar cap.
const SK_NV_P268_REQUEST_SCOPE="SOULKEY_NVIDIA_P268_OWNER_REQUEST_SCOPE_V1";
const SK_NV_P268_REQUEST_LEDGER="SOULKEY_NVIDIA_P268_REQUEST_LEDGER_V1";
const SK_NV_P268_REQUEST_STOP="SOULKEY_NVIDIA_P268_REQUEST_STOP_V1";
const SK_NV_P268_SCOPE_ID="P268-2027-01-02-owner-bounded";
const SK_NV_P268_SCOPE_TASKS=["P268-L01","P268-L03","P268-L04"];
const SK_NV_P268_SCOPE_UNTIL=Date.parse("2027-01-04T00:00:00+08:00");
const SK_NV_P268_REQUEST_LIMITS={calls:80,input_bytes:3000000,output_tokens:900000,per_lane:12};
function skNvP268ScopeReady_(props,now){
  return skNvP268EntitlementReady_(props)&&skNvP268IsActive_(props)&&
    now<SK_NV_P268_SCOPE_UNTIL&&props.getProperty(SK_NV_P268_REQUEST_SCOPE)===SK_NV_P268_SCOPE_ID&&
    !props.getProperty(SK_NV_P268_REQUEST_STOP)&&
    skNvP268BillingEvidence_(props,now).reason==="account_billing_evidence_missing";
}
function skNvP268RequestReserve_(props,task,lang,bytes,tokens,now){
  if(!skNvP268ScopeReady_(props,now)||!SK_NV_P268_SCOPE_TASKS.includes(task)||
      !SK_NV_P268_MODEL[lang]||!Number.isInteger(bytes)||bytes<=0||tokens!==SK_NV_P268_CAP[lang])return null;
  const lane=task+":"+lang;
  const raw=props.getProperty(SK_NV_P268_REQUEST_LEDGER);
  const previous=skNvP268Read_(props,SK_NV_P268_REQUEST_LEDGER);
  if(raw&&!previous)return null;
  const old=previous||{scope:SK_NV_P268_SCOPE_ID,calls:0,input_bytes:0,output_tokens:0,lanes:{}};
  if(old.scope!==SK_NV_P268_SCOPE_ID||!old.lanes||
    ![old.calls,old.input_bytes,old.output_tokens,old.lanes[lane]||0].every(x=>Number.isInteger(x)&&x>=0))return null;
  const next={scope:SK_NV_P268_SCOPE_ID,calls:old.calls+1,input_bytes:old.input_bytes+bytes,
    output_tokens:old.output_tokens+tokens,lanes:Object.assign({},old.lanes)};
  next.lanes[lane]=(next.lanes[lane]||0)+1;
  if(next.calls>SK_NV_P268_REQUEST_LIMITS.calls||next.input_bytes>SK_NV_P268_REQUEST_LIMITS.input_bytes||
      next.output_tokens>SK_NV_P268_REQUEST_LIMITS.output_tokens||next.lanes[lane]>SK_NV_P268_REQUEST_LIMITS.per_lane)return null;
  return {kind:"owner_bounded_requests",ledger:next,identity:soulkeyNextSha_(JSON.stringify(next))};
}

function skNvP268EntitlementReady_(props){
  const state=props.getProperty(SK_NV_P268_OWNER_ENTITLEMENT);
  return !state||state==="owner_confirmed";
}
function skNvP268BillingEvidence_(props,now){
  if(!skNvP268EntitlementReady_(props))return {reason:"owner_entitlement_attention"};
  const b=skNvP268Read_(props,SK_NV_P268_BILLING);
  if(!b||b.period!=="P268"||typeof b.evidence_ref!=="string"||!b.evidence_ref.trim())
    return {reason:"account_billing_evidence_missing"};
  // Legacy evidence remains valid for its actual stated expiry. New evidence
  // binds pricing/account proof to the exact existing NVIDIA endpoint.
  const v2=b.schema===2;
  if(v2?(b.endpoint!==SK_NV_P268_ENDPOINT||typeof b.pricing_evidence_ref!=="string"||!b.pricing_evidence_ref.trim()):
    b.entitlement!=="production_verified")return {reason:"account_plan_unverified"};
  if(!Number.isFinite(b.checked_at_ms)||b.checked_at_ms<0||b.checked_at_ms>now)
    return {reason:"account_evidence_time_invalid"};
  // Never expire an otherwise valid plan simply because it is older than 24h.
  // A genuinely non-expiring plan is acceptable only with provider-verified
  // bounded exposure; otherwise require the real provider validity end.
  const indefinite=v2&&b.valid_until_ms===null&&b.validity==="until_provider_change"&&b.provider_bound_cap_verified===true;
  if(!indefinite&&(!Number.isFinite(b.valid_until_ms)||b.valid_until_ms<=now||b.valid_until_ms<=b.checked_at_ms))
    return {reason:"account_plan_expired_or_unverified"};
  const invalid=skNvP268Read_(props,SK_NV_P268_INVALID_BILLING);
  if(invalid&&invalid.evidence_ref===b.evidence_ref)return {reason:"provider_account_attention"};
  return {billing:b,reason:"verified"};
}
const SK_NV_P268_MODEL={es:"nvidia/nemotron-3.5-super-vl-120b-a12b",th:"nvidia/nemotron-3.5-super-vl-120b-a12b",id:"qwen/qwen4-35b-a3b",vi:"qwen/qwen4-35b-a3b",km:"qwen/qwen4-35b-a3b"};
const SK_NV_P268_CAP={es:10000,th:14000,id:10000,vi:12000,km:4096};
function skNvP268Read_(props,k){try{return JSON.parse(props.getProperty(k)||"null");}catch(_){return null;}}
function skNvP268Mode_(props){return props.getProperty(SK_NV_P268_MODE)||"pending";}
function skNvP268IsActive_(props){return Number(props.getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD"))===268;}
function skNvP268StateName_(lang){return "nvidia.p268."+lang+".json";}
function skNvP268Identity_(source,lang){
  const terms=skNQLaneTerms_(source,lang,skNQTerms_());
  return {revision_key:soulkeyNextSha_(JSON.stringify({task:source.task,source:source.source_file_id,segments:source.segments,lang:lang,model:SK_NV_P268_MODEL[lang],terms:terms})),terms:terms,terms_hash:soulkeyNextSha_(JSON.stringify(terms))};
}
function skNvP268PlanIdentity_(b,lang){
  const rate=b.models&&b.models[SK_NV_P268_MODEL[lang]];
  return soulkeyNextSha_(JSON.stringify({period:b.period,evidence_ref:b.evidence_ref,
    endpoint:b.endpoint||SK_NV_P268_ENDPOINT,pricing_evidence_ref:b.pricing_evidence_ref||b.evidence_ref,
    validity:b.validity||"",valid_until_ms:b.valid_until_ms,provider_bound_cap_verified:b.provider_bound_cap_verified===true,
    remaining_microusd:b.remaining_microusd,owner_authorized_microusd:b.owner_authorized_microusd,
    model:SK_NV_P268_MODEL[lang],rate:rate||null}));
}
function skNvP268Billing_(props,lang,inputBytes,outputTokens,now){
  const b=skNvP268BillingEvidence_(props,now).billing;
  const l=skNvP268Read_(props,SK_NV_P268_LEDGER)||{period:"P268",reserved_microusd:0};
  if(!b||l.period!=="P268"||!Number.isFinite(inputBytes)||inputBytes<0||
      !Number.isFinite(outputTokens)||outputTokens<0)return null;
  const r=b.models&&b.models[SK_NV_P268_MODEL[lang]];
  // Bytes + margin conservatively bound tokenizer input; output capped on wire.
  if(!r||![r.input_microusd_per_token,r.output_microusd_per_token,b.remaining_microusd,b.owner_authorized_microusd,l.reserved_microusd].every(x=>Number.isFinite(x)&&x>=0)||
      !Number.isFinite(r.context_tokens)||inputBytes+outputTokens>r.context_tokens)return null;
  const reserve=Math.ceil(inputBytes*r.input_microusd_per_token+outputTokens*r.output_microusd_per_token);
  if(reserve+l.reserved_microusd>Math.min(6000000,b.remaining_microusd,b.owner_authorized_microusd))return null;
  return {reserve:reserve,total:reserve+l.reserved_microusd,plan_identity:skNvP268PlanIdentity_(b,lang)};
}
function skNvP268ItemValid_(source,text,lang){
  if(typeof text!=="string"||!text.trim()||text.length>12000)return false;
  if(source.length>22&&source.toLowerCase()===text.trim().toLowerCase())return false;
  // Existing numeric evaluator conservatively handles localized decimal glyphs
  // and grouping. Explicit Buddhist-era dates are delegated to full semantic QA;
  // reject unrecognized forms rather than silently accept changed facts.
  const localized=skNvP268DateNormalize_(source,text,lang);
  if(!skModalQACandidateValid_({source:localized.source,language:lang,glossary:[]},localized.target))return false;
  const paragraphs=text.split(/\n+/).map(x=>x.trim()).filter(x=>x.length>30);
  if(new Set(paragraphs).size<paragraphs.length && new Set(source.split(/\n+/).map(x=>x.trim())).size===source.split(/\n+/).length)return false;
  if(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text))return false;
  if(lang!=="th"&&/[\u0e00-\u0e7f]/.test(text))return false;
  if(lang!=="km"&&/[\u1780-\u17ff]/.test(text))return false;
  if(lang==="th"&&source.length>30&&!/[\u0e01-\u0e4e]/.test(text))return false;
  if(lang==="km"&&source.length>30&&!/[\u1780-\u17b3]/.test(text))return false;
  return true;
}
function skNvP268Tick_(sources,rows,tab,focusLang){
  const props=PropertiesService.getScriptProperties(),now=Date.now();
  if(!skNvP268IsActive_(props)||skNvP268Mode_(props)!=="enabled")return {ok:false,reason:"nvidia_p268_not_enabled"};
  if(!skModalQAReady_())return {ok:false,reason:"nvidia_p268_semantic_qa_unavailable"};
  const job=skNvP268Read_(props,SK_NV_P268_JOB);
  if(job)return {ok:true,reason:job.expires_ms>now?"nvidia_p268_job_active":"nvidia_p268_lease_expired_reconciliation_required"};
  for(const source of sources){
    if(!/^P268-L\d+$/.test(source.task))continue;
    const selected=soulkeyNextSelectedCodes_(source.task,"translation");
    for(const lang of SK_NEXT_PRIORITY_LANGS){
      if(!SK_NV_P268_MODEL[lang]||!selected.includes(lang)||(focusLang&&lang!==focusLang))continue;
      const index=SK_NEXT_LANGS.indexOf(lang);
      const old=readJsonFile_(source.folder,skNvP268StateName_(lang));
      const identity=skNvP268Identity_(source,lang);
      const currentRows=soulkeyNextCurrentRows_(source,rows);
      if(currentRows.length!==source.segments.length)return {ok:false,reason:"nvidia_sheet_source_rows_missing"};
      if(currentRows.every(r=>String(r[index+6]||"").trim()))continue;
      if(old&&old.revision_key!==identity.revision_key)return {ok:false,reason:"nvidia_revision_changed_reconcile"};
      if(currentRows.some(r=>String(r[index+6]||"").trim()&&(!old||String(r[index+6]).trim()!==String((old.items||{})[String(r[1])]||"").trim())))
        return {ok:false,reason:"nvidia_existing_partial_requires_reconcile"};
      const translated=old&&old.items||{};
      let missing=source.segments.filter(s=>!translated[String(s.id)]);
      if(!missing.length){
        // Commit only after all IDs were structurally verified and current
        // English+glossary identity re-read. QA still determines formal output.
        const live=skNvP268Identity_(source,lang);
        if(live.revision_key!==identity.revision_key)return {ok:false,reason:"nvidia_revision_changed"};
        const values=rows.map((r,i)=>({r:r,i:i})).filter(x=>x.r[0]===source.task&&source.segments.some(s=>s.id===Number(x.r[1])&&s.source_hash===x.r[5]));
        if(values.length!==source.segments.length)return {ok:false,reason:"nvidia_row_mismatch"};
        // Idempotent receipt; no overwrite. Write one cell per verified row.
        values.forEach(x=>{if(!String(x.r[6+index]||"").trim())tab.getRange(x.i+2,7+index).setValue(soulkeyNextSheetLiteral_(translated[String(x.r[1])]));});
        SpreadsheetApp.flush();
        const refreshed=tab.getRange(2,1,tab.getLastRow()-1,25).getValues();
        soulkeyNextExport_(sources,refreshed,lang);soulkeyNextUpdateJobs_(sources,refreshed);
        return {ok:true,reason:"nvidia_p268_draft_pending_semantic_qa",task:source.task,lang:lang};
      }
      if(old&&old.state==="blocked")return {ok:false,reason:"nvidia_p268_reconciliation_required"};
      const repair=!!old;
      let batch=missing;
      if(lang==="km"||repair){
        batch=[missing[0]];
        for(let n=1;n<missing.length&&n<8;n++){
          const prev=source.segments.indexOf(batch[batch.length-1]);
          if(source.segments.indexOf(missing[n])!==prev+1)break;
          batch.push(missing[n]);
        }
      }
      const ids=new Set(batch.map(s=>s.id));
      const first=source.segments.indexOf(batch[0]),last=source.segments.indexOf(batch[batch.length-1]);
      const context=source.segments.slice(Math.max(0,first-2),last+3).filter(s=>!ids.has(s.id)).map(s=>({id:s.id,source:s.text}));
      const request={period:"P268",job_id:Utilities.getUuid(),task_id:source.task,language:lang,model:SK_NV_P268_MODEL[lang],
        revision_key:identity.revision_key,terms_hash:identity.terms_hash,terms:identity.terms,strategy:repair?"repair":lang==="km"?"batch":"full",
        items:batch.map(s=>({id:s.id,source:s.text})),context:context,max_tokens:SK_NV_P268_CAP[lang],billing_reserved:true};
      const bytes=Utilities.newBlob(JSON.stringify(request)).getBytes().length+4096;
      const billing=skNvP268Billing_(props,lang,bytes,request.max_tokens,now);
      const scoped=billing?null:skNvP268RequestReserve_(props,source.task,lang,bytes,request.max_tokens,now);
      if(!billing&&!scoped)return {ok:false,reason:"nvidia_p268_billing_evidence_or_reserve_missing",
        detail:skNvP268BillingEvidence_(props,now).billing?"model_price_context_or_reserved_budget":
          skNvP268ScopeReady_(props,now)?"owner_request_bounds_exhausted_or_scope_mismatch":skNvP268BillingEvidence_(props,now).reason};
      request.reservation_kind=scoped?"owner_bounded_requests":"verified_billing";
      request.billing_reserved=!!billing;
      request.request_reserved=!!scoped;
      const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
      if(!token)return {ok:false,reason:"nvidia_p268_dispatch_token_missing"};
      const j={job_id:request.job_id,task:source.task,lang:lang,folder_id:source.folder.getId(),revision_key:identity.revision_key,
        expires_ms:now+25*60000,claimed:false,reservation_kind:request.reservation_kind};
      if(scoped){j.request_ledger_identity=scoped.identity;}
      else{j.billing_plan_identity=billing.plan_identity;j.reserved_total=billing.total;}
      writeTextFile_(source.folder,"nvidia.p268.request."+lang+".json",JSON.stringify(request),"application/json");
      if(scoped)props.setProperty(SK_NV_P268_REQUEST_LEDGER,JSON.stringify(scoped.ledger));
      else props.setProperty(SK_NV_P268_LEDGER,JSON.stringify({period:"P268",reserved_microusd:billing.total}));
      props.setProperty(SK_NV_P268_JOB,JSON.stringify(j));
      const dispatched=dispatchWorkflow_(token,"soulkey_nvidia_p268.yml",{job_id:j.job_id});
      return {ok:!!dispatched.ok,reason:dispatched.ok?"nvidia_p268_dispatched":"nvidia_p268_dispatch_unconfirmed",task:j.task,lang:lang};
    }
  }
  // A crash after saving all rows but before export must still recover the
  // same draft without resynthesizing upstream translations.
  soulkeyNextExport_(sources,rows,focusLang);soulkeyNextUpdateJobs_(sources,rows);
  return {ok:true,reason:"nvidia_p268_no_pending_translation"};
}
function skNvP268Worker_(action,p){
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return {ok:false,reason:"busy"};
  let wake=false;
  try{
    const j=skNvP268Read_(props,SK_NV_P268_JOB);
    if(action==="nvidia_p268_status"){
      const plan=skNvP268BillingEvidence_(props,Date.now());
      const ready=Object.keys(SK_NV_P268_MODEL).every(lang=>skNvP268Billing_(props,lang,4096,SK_NV_P268_CAP[lang],Date.now()));
      return {ok:true,mode:skNvP268Mode_(props),active:skNvP268IsActive_(props),
        owner_entitlement_confirmed:skNvP268EntitlementReady_(props),billing_ready:ready,
        billing_reason:plan.billing?(ready?"verified":"model_price_context_or_reserved_budget"):plan.reason,
        semantic_qa_enabled:skModalQAReady_(),
        owner_request_scope_ready:skNvP268ScopeReady_(props,Date.now()),
        request_scope_stopped:!!props.getProperty(SK_NV_P268_REQUEST_STOP),
        request_calls_reserved:(skNvP268Read_(props,SK_NV_P268_REQUEST_LEDGER)||{}).calls||0,
        job:j?{task:j.task,lang:j.lang,claimed:j.claimed,expires_ms:j.expires_ms}:null};
    }
    if(action==="nvidia_p268_enable"){
      if(String(p.native_sheets_task)!=="P268"||!skNvP268IsActive_(props)||j||!skModalQAReady_())
        return {ok:false,reason:"scope_job_or_semantic_qa_unavailable"};
      if(p.owner_scope===SK_NV_P268_SCOPE_ID){
        if(!skNvP268EntitlementReady_(props)||Date.now()>=SK_NV_P268_SCOPE_UNTIL||
            props.getProperty(SK_NV_P268_REQUEST_STOP)||
            skNvP268BillingEvidence_(props,Date.now()).reason!=="account_billing_evidence_missing")
          return {ok:false,reason:"owner_request_scope_not_ready"};
        props.setProperty(SK_NV_P268_REQUEST_SCOPE,SK_NV_P268_SCOPE_ID);
      }else if(!Object.keys(SK_NV_P268_MODEL).every(lang=>skNvP268Billing_(props,lang,4096,SK_NV_P268_CAP[lang],Date.now())))
        return {ok:false,reason:"scope_or_unverified_billing"};
      props.setProperty(SK_NV_P268_MODE,"enabled");wake=true;
      return {ok:true,reason:"nvidia_p268_enabled",reservation_mode:p.owner_scope===SK_NV_P268_SCOPE_ID?"owner_bounded_requests":"verified_billing"};
    }
    if(action==="nvidia_p268_rollback"){
      if(String(p.native_sheets_task)!=="P268"||!skNvP268IsActive_(props)||j)return {ok:false,reason:"scope_or_job_active"};
      props.setProperty(SK_NV_P268_MODE,"rollback_preparing");
      const restored=skNvP268Rollback_();
      props.setProperty(SK_NV_P268_MODE,"rollback");wake=true;
      return {ok:true,reason:"nvidia_disabled_preserve_approved",cleared:restored};
    }
    if(!j||j.job_id!==p.job_id||!skNvP268IsActive_(props)||skNvP268Mode_(props)!=="enabled"||j.expires_ms<=Date.now())return {ok:false,reason:"job_not_current"};
    const source=soulkeyNextSources_(j.task,true).find(x=>x.task===j.task);
    if(!source||source.folder.getId()!==j.folder_id||!soulkeyNextSelectedCodes_(j.task,"translation").includes(j.lang))return {ok:false,reason:"source_not_current"};
    const identity=skNvP268Identity_(source,j.lang);
    const request=readJsonFile_(source.folder,"nvidia.p268.request."+j.lang+".json");
    if(!request||request.job_id!==j.job_id||identity.revision_key!==j.revision_key||request.terms_hash!==identity.terms_hash||request.model!==SK_NV_P268_MODEL[j.lang]||request.revision_key!==j.revision_key)return {ok:false,reason:"request_not_current"};
    if(action==="nvidia_p268_claim"){
      if(j.claimed)return {ok:false,reason:"already_claimed_no_duplicate_provider_call"};
      if(j.reservation_kind==="owner_bounded_requests"){
        const ledger=skNvP268Read_(props,SK_NV_P268_REQUEST_LEDGER);
        if(!skNvP268ScopeReady_(props,Date.now())||!SK_NV_P268_SCOPE_TASKS.includes(j.task)||!ledger||
            ledger.scope!==SK_NV_P268_SCOPE_ID||j.request_ledger_identity!==soulkeyNextSha_(JSON.stringify(ledger))||
            request.reservation_kind!=="owner_bounded_requests"||request.request_reserved!==true||request.billing_reserved!==false)
          return {ok:false,reason:"owner_request_scope_or_reservation_changed"};
      }else{
        const plan=skNvP268BillingEvidence_(props,Date.now());
        if(!plan.billing)return {ok:false,reason:plan.reason};
        const ledger=skNvP268Read_(props,SK_NV_P268_LEDGER);
        if(j.billing_plan_identity!==skNvP268PlanIdentity_(plan.billing,j.lang)||!ledger||ledger.period!=="P268"||
            !Number.isFinite(j.reserved_total)||ledger.reserved_microusd!==j.reserved_total||
            j.reserved_total>Math.min(6000000,plan.billing.remaining_microusd,plan.billing.owner_authorized_microusd))
          return {ok:false,reason:"billing_plan_or_reservation_changed"};
      }
      j.claimed=true;props.setProperty(SK_NV_P268_JOB,JSON.stringify(j));return {ok:true,request:request};
    }
    if(!j.claimed)return {ok:false,reason:"not_claimed"};
    const old=readJsonFile_(source.folder,skNvP268StateName_(j.lang))||{revision_key:j.revision_key,terms_hash:identity.terms_hash,model:request.model,items:{},receipts:[]};
    if(old.revision_key!==j.revision_key)return {ok:false,reason:"stale_state"};
    if(action==="nvidia_p268_fail"){
      const category=["provider_auth_denied","provider_payment_required","provider_rate_or_quota"].includes(p.error)?p.error:"provider_or_response_failure";
      old.state="blocked";old.receipts.push({job_id:j.job_id,state:"provider_failed",category:category});
      // Only a real auth/payment rejection invalidates the stored plan.
      // HTTP 429 may be throttling, not exhausted credits; keep it distinct.
      if(j.reservation_kind==="owner_bounded_requests")
        props.setProperty(SK_NV_P268_REQUEST_STOP,category);
      if(category==="provider_auth_denied"||category==="provider_payment_required"){
        const plan=skNvP268Read_(props,SK_NV_P268_BILLING);
        if(plan&&plan.evidence_ref)props.setProperty(SK_NV_P268_INVALID_BILLING,JSON.stringify({evidence_ref:plan.evidence_ref,reason:category}));
      }
    }else if(action==="nvidia_p268_submit"){
      const result=JSON.parse(String(p.result||""));
      if(["job_id","task_id","language","model","revision_key","terms_hash"].some(k=>result[k]!==request[k])||!Array.isArray(result.items))return {ok:false,reason:"result_identity"};
      const expected=Object.fromEntries(request.items.map(x=>[String(x.id),x.source]));
      const seen=new Set(),candidate={};
      for(const item of result.items){
        const id=String(item.id);
        if(!Number.isInteger(item.id)||!expected[id]||seen.has(id))return {ok:false,reason:"result_ids"};
        seen.add(id);
        if(!skNvP268ItemValid_(expected[id],item.text,j.lang))continue;
        const duplicate=source.segments.some(other=>other.id!==item.id&&
          (candidate[String(other.id)]||old.items[String(other.id)])===item.text.trim()&&other.text!==expected[id]);
        if(!duplicate)candidate[id]=item.text.trim();
      }
      Object.keys(candidate).forEach(id=>{if(!old.items[id])old.items[id]=candidate[id];});
      old.state=Object.keys(old.items).length===source.segments.length?"complete":Object.keys(candidate).length?"partial":old.receipts.length?"blocked":"partial";
      old.receipts.push({job_id:j.job_id,state:old.state,accepted:Object.keys(candidate).length});
    }else return {ok:false,reason:"unknown_action"};
    writeTextFile_(source.folder,skNvP268StateName_(j.lang),JSON.stringify(old),"application/json");
    props.deleteProperty(SK_NV_P268_JOB);wake=true;
    return {ok:true,state:old.state};
  }finally{lock.releaseLock();if(wake&&typeof soulkeyNextWake_==="function")soulkeyNextWake_("nvidia_p268_receipt");}
}

function skNvP268DraftEngine_(source,lang,segments){
  if(Number(source.period)!==268||!SK_NV_P268_MODEL[lang])return "LanguageApp.translate";
  const old=readJsonFile_(source.folder,skNvP268StateName_(lang));
  if(!old||old.state!=="complete"||!segments.every(s=>old.items[String(s.id)]===s.text))return "LanguageApp.translate";
  return "NVIDIA/"+old.model;
}

// Convert only explicit full dates. For Thai Buddhist Era, subtract 543
// solely when the text explicitly contains พ.ศ. (not arbitrary large numbers).
function skNvP268DateNormalize_(source,target,lang){
  if(lang!=="th")return {source:source,target:target};
  const english=["January","February","March","April","May","June","July","August","September","October","November","December"];
  const thai=["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
  let a=String(source),b=String(target).replace(/[\u0e50-\u0e59]/g,c=>String(c.charCodeAt(0)-0x0e50));
  for(let i=0;i<12;i++){
    const re=new RegExp("\\b"+english[i]+"\\s+(\\d{1,2}),?\\s+(\\d{4})\\b","ig");
    const hits=Array.from(a.matchAll(re));
    for(const hit of hits){
      const day=Number(hit[1]),year=Number(hit[2]);
      if(day<1||day>31||year<1900||year>2200)continue;
      const local=new RegExp("(^|[^0-9])"+day+"\\s*"+thai[i]+"\\s*พ\\.\\s*ศ\\.\\s*"+(year+543)+"(?![0-9])");
      if(local.test(b)){a=a.replace(hit[0],"DATE");b=b.replace(local,"$1DATE");}
    }
  }
  return {source:a,target:b};
}

function skNvP268Rollback_(){
  const tab=SpreadsheetApp.openById(SK_NEXT_SHEET_ID).getSheetByName(SK_NEXT_TAB);
  const rows=tab.getLastRow()>1?tab.getRange(2,1,tab.getLastRow()-1,25).getValues():[];
  let cleared=0;
  for(const source of soulkeyNextSources_("",true).filter(x=>Number(x.period)===268)){
    for(const lang of Object.keys(SK_NV_P268_MODEL)){
      const state=readJsonFile_(source.folder,skNvP268StateName_(lang));
      if(!state||state.state==="rolled_back")continue;
      const draft=skNQDraft_(source,lang),report=readJsonFile_(source.folder,"sheets.qa.native."+lang+".json");
      if(draft&&report&&skNQRevision_(source,lang,draft.draft,skNQTerms_(),report).current&&skNQReportApproved_(source,report))continue;
      // Preserve original verified provider material for diagnosis and rollback.
      // Only receipt-owned exact cells, current source hash and unapproved
      // language are cleared. Unrelated/manual rows and approved finals stay.
      if(draft&&String(draft.draft.engine||"").startsWith("NVIDIA/"))
        writeTextFile_(source.folder,"nvidia.p268.rollback.draft."+lang+".json",JSON.stringify(draft.draft),"application/json");
      if(report)writeTextFile_(source.folder,"nvidia.p268.rollback.qa."+lang+".json",JSON.stringify(report),"application/json");
      const index=SK_NEXT_LANGS.indexOf(lang);
      rows.forEach((r,i)=>{
        if(String(r[0])!==source.task||!source.segments.some(s=>s.id===Number(r[1])&&s.source_hash===r[5]))return;
        const expected=String((state.items||{})[String(r[1])]||"");
        if(expected&&String(r[6+index]||"")===expected){
          tab.getRange(i+2,7+index).clearContent();cleared++;
        }
      });
      state.state="rolled_back";
      writeTextFile_(source.folder,skNvP268StateName_(lang),JSON.stringify(state),"application/json");
    }
  }
  return cleared;
}
