const fs=require("fs"),vm=require("vm"),assert=require("assert"),crypto=require("crypto");
const props={},files={},rows=[],calls=[];
const fixtureNow=Date.parse("2027-01-02T20:00:00+08:00");
class FixtureDate extends Date {static now(){return fixtureNow;}}
const p={getProperty:k=>props[k]||null,setProperty:(k,v)=>props[k]=v,deleteProperty:k=>delete props[k]};
const c=vm.createContext({console,Date:FixtureDate,PropertiesService:{getScriptProperties:()=>p},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
 Utilities:{DigestAlgorithm:{SHA_256:"sha"},Charset:{UTF_8:"utf"},computeDigest:(a,v)=>[...crypto.createHash("sha256").update(String(v)).digest()],newBlob:v=>({getBytes:()=>Buffer.from(v)}),getUuid:()=>crypto.randomUUID()},
 readJsonFile_:(folder,name)=>files[name]?JSON.parse(files[name]):null,writeTextFile_:(folder,name,value)=>files[name]=value,
 dispatchWorkflow_:(token,w,inputs)=>{calls.push(inputs);return {ok:true}},
 skModalQAReady_:()=>true,skNQTerms_:()=>[],skNQLaneTerms_:()=>[],skModalQACandidateValid_:(item,target)=>target.length>1,
 soulkeyNextSelectedCodes_:()=>["es"],soulkeyNextCurrentRows_:()=>rows,
 soulkeyNextWake_:()=>{}, SpreadsheetApp:{flush:()=>{}},Logger:{log:()=>{}}});
for(const file of ["NativeNext.gs","NativeNvidiaP268.gs"])new vm.Script(fs.readFileSync(__dirname+"/"+file,"utf8")).runInContext(c);
c.skNQTerms_=()=>[];c.skNQLaneTerms_=()=>[];c.soulkeyNextSelectedCodes_=()=>["es"];c.soulkeyNextCurrentRows_=()=>rows;
const src={task:"P268-L01",period:268,source_file_id:"english-final",folder:{getId:()=>"lesson"},segments:[{id:1,source_hash:"abc",text:"Hello, cultivate peace.",start:0,end:5},{id:2,source_hash:"def",text:"Thank you, everyone.",start:5,end:8}]};
src.segments.forEach(s=>rows.push([src.task,s.id,s.start,s.end,s.text,s.source_hash,...Array(19).fill("")]));
c.soulkeyNextSources_=()=>[src];
assert.equal(c.skNvP268Tick_([src],rows,{},null).reason,"nvidia_p268_not_enabled");
props.SOULKEY_ACTIVE_PRODUCTION_PERIOD="268";props.SOULKEY_NVIDIA_P268_MODE="enabled";props.GITHUB_TOKEN="mock";
assert.equal(c.skNvP268Tick_([src],rows,{},null).reason,"nvidia_p268_billing_evidence_or_reserve_missing");
const now=fixtureNow;
props.SOULKEY_NVIDIA_P268_BILLING_V1=JSON.stringify({period:"P268",entitlement:"production_verified",evidence_ref:"synthetic fixture",valid_until_ms:now+3600000,checked_at_ms:now,remaining_microusd:6000000,owner_authorized_microusd:6000000,models:{"nvidia/nemotron-3.5-super-vl-120b-a12b":{input_microusd_per_token:1,output_microusd_per_token:1,context_tokens:100000}}});
// Old but still-valid account evidence must not expire on a daily timer.
const baseline=JSON.parse(props.SOULKEY_NVIDIA_P268_BILLING_V1);
const writePlan=b=>props.SOULKEY_NVIDIA_P268_BILLING_V1=JSON.stringify(b);
const reserve=()=>c.skNvP268Billing_(p,"es",4096,10000,now);
writePlan({...baseline,checked_at_ms:now-7*86400000});assert(reserve());
writePlan({...baseline,checked_at_ms:now-7*86400000,valid_until_ms:now-1});assert(!reserve());
writePlan({...baseline,checked_at_ms:undefined});assert(!reserve());
writePlan({...baseline,checked_at_ms:now+1});assert(!reserve());
writePlan({...baseline,remaining_microusd:1});assert(!reserve());
writePlan({...baseline,owner_authorized_microusd:1});assert(!reserve());
const durable={...baseline,schema:2,endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",pricing_evidence_ref:"synthetic provider contract",checked_at_ms:now-7*86400000,valid_until_ms:null,validity:"until_provider_change",provider_bound_cap_verified:true};
delete durable.entitlement;
writePlan(durable);assert(reserve());
writePlan({...durable,provider_bound_cap_verified:false});assert(!reserve());
writePlan({...durable,endpoint:"https://other.invalid"});assert(!reserve());
writePlan(durable);
props.SOULKEY_NVIDIA_P268_ENTITLEMENT_STATE="revoked";assert(!reserve());
delete props.SOULKEY_NVIDIA_P268_ENTITLEMENT_STATE;assert(reserve());
props.SOULKEY_NVIDIA_P268_INVALID_BILLING_V1=JSON.stringify({evidence_ref:durable.evidence_ref,reason:"provider_payment_required"});assert(!reserve());
writePlan({...durable,evidence_ref:"synthetic revised verified plan"});assert(reserve());
delete props.SOULKEY_NVIDIA_P268_INVALID_BILLING_V1;
props.SOULKEY_NVIDIA_P268_LEDGER_V1=JSON.stringify({period:"P268",reserved_microusd:5999999});assert(!reserve());
delete props.SOULKEY_NVIDIA_P268_LEDGER_V1;
writePlan(baseline);
const status=c.skNvP268Worker_("nvidia_p268_status",{});
assert.equal(status.owner_entitlement_confirmed,true);
const dispatch=c.skNvP268Tick_([src],rows,{},null);assert.equal(dispatch.reason,"nvidia_p268_dispatched");assert.equal(calls.length,1);
const job=calls[0].job_id;
writePlan({...baseline,remaining_microusd:baseline.remaining_microusd-1});
assert.equal(c.skNvP268Worker_("nvidia_p268_claim",{job_id:job}).reason,"billing_plan_or_reservation_changed");
writePlan(baseline);
const claim=c.skNvP268Worker_("nvidia_p268_claim",{job_id:job});assert.equal(claim.ok,true);
assert.equal(c.skNvP268Worker_("nvidia_p268_claim",{job_id:job}).reason,"already_claimed_no_duplicate_provider_call");
const req=claim.request,result={};for(const k of ["job_id","task_id","language","model","revision_key","terms_hash"]) result[k]=req[k];
result.items=[{id:1,text:"Hola, cultiva la paz."}];
assert.equal(c.skNvP268Worker_("nvidia_p268_submit",{job_id:job,result:JSON.stringify(result)}).state,"partial");
assert.equal(c.skNvP268Tick_([src],rows,{},null).reason,"nvidia_p268_dispatched");
const repair=c.skNvP268Worker_("nvidia_p268_claim",{job_id:calls[1].job_id}).request;
assert.equal(repair.items.length,1);assert.equal(repair.items[0].id,2);assert.equal(repair.strategy,"repair");
assert.equal(c.skNvP268ItemValid_("Hello everyone","hola 世界","es"),false);
assert.equal(c.skNvP268DateNormalize_("January 19, 2026","19 มกราคม พ.ศ. 2569","th").target,"DATE");
assert.equal(c.skNvP268DateNormalize_("January 19, 2026","19 มกราคม พ.ศ. 2570","th").target,"19 มกราคม พ.ศ. 2570");
// The new route is never implicit. Only the signed exact owner scope can
// use request bounds in place of missing monetary evidence.
delete props.SOULKEY_NVIDIA_P268_BILLING_V1;
delete props.SOULKEY_NVIDIA_P268_JOB_V1;
delete files["nvidia.p268.es.json"];
assert.equal(c.skNvP268RequestReserve_(p,"P268-L01","es",4096,10000,now),null);
assert.equal(c.skNvP268Worker_("nvidia_p268_enable",{native_sheets_task:"P268"}).ok,false);
assert.equal(c.skNvP268Worker_("nvidia_p268_enable",{native_sheets_task:"P268",owner_scope:"P268-2027-01-02-owner-bounded"}).ok,true);
assert.equal(c.skNvP268RequestReserve_(p,"P268-L02","es",4096,10000,now),null);
assert.equal(c.skNvP268RequestReserve_(p,"P268-L01","es",4096,10000,Date.parse("2027-01-04T00:00:00+08:00")),null);
props.SOULKEY_NVIDIA_P268_REQUEST_LEDGER_V1=JSON.stringify({scope:"P268-2027-01-02-owner-bounded",calls:80,input_bytes:0,output_tokens:0,lanes:{}});
assert.equal(c.skNvP268RequestReserve_(p,"P268-L01","es",4096,10000,now),null);
delete props.SOULKEY_NVIDIA_P268_REQUEST_LEDGER_V1;
const n=calls.length;
assert.equal(c.skNvP268Tick_([src],rows,{},null).reason,"nvidia_p268_dispatched");
assert.equal(calls.length,n+1);
const scopeJob=calls[n].job_id;
const scopedReq=c.skNvP268Worker_("nvidia_p268_claim",{job_id:scopeJob});
assert.equal(scopedReq.ok,true);
assert.equal(scopedReq.request.reservation_kind,"owner_bounded_requests");
assert.equal(scopedReq.request.billing_reserved,false);
assert.equal(scopedReq.request.request_reserved,true);
assert.equal(c.skNvP268Worker_("nvidia_p268_claim",{job_id:scopeJob}).ok,false);
assert.equal(c.skNvP268Worker_("nvidia_p268_fail",{job_id:scopeJob,error:"provider_rate_or_quota"}).state,"blocked");
assert.equal(c.skNvP268ScopeReady_(p,now),false);
assert.equal(JSON.parse(props.SOULKEY_NVIDIA_P268_REQUEST_LEDGER_V1).calls,1);
console.log("PASS P268 pending/period/billing/claim/partial/recovery/calendar safeguards");
