const fs=require("fs"),vm=require("vm"),assert=require("assert"),crypto=require("crypto");
const props={},files={},rows=[],calls=[];
const p={getProperty:k=>props[k]||null,setProperty:(k,v)=>props[k]=v,deleteProperty:k=>delete props[k]};
const c=vm.createContext({console,PropertiesService:{getScriptProperties:()=>p},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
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
const now=Date.now();
props.SOULKEY_NVIDIA_P268_BILLING_V1=JSON.stringify({period:"P268",entitlement:"production_verified",evidence_ref:"synthetic fixture",valid_until_ms:now+3600000,checked_at_ms:now,remaining_microusd:6000000,owner_authorized_microusd:6000000,models:{"nvidia/nemotron-3.5-super-vl-120b-a12b":{input_microusd_per_token:1,output_microusd_per_token:1,context_tokens:100000}}});
const dispatch=c.skNvP268Tick_([src],rows,{},null);assert.equal(dispatch.reason,"nvidia_p268_dispatched");assert.equal(calls.length,1);
const job=calls[0].job_id;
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
console.log("PASS P268 pending/period/billing/claim/partial/recovery/calendar safeguards");
