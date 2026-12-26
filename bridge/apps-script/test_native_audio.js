const fs=require("fs"),vm=require("vm"),crypto=require("crypto"),
  zlib=require("zlib"),assert=require("assert");
const sha=s=>crypto.createHash("sha256").update(String(s),"utf8").digest("hex");
const ctx=vm.createContext({
  console,Math,Date,JSON,Number,String,Array,Object,Set,
  Utilities:{
    DigestAlgorithm:{SHA_256:"SHA_256"},Charset:{UTF_8:"UTF_8"},
    computeDigest:(a,s)=>Array.from(crypto.createHash("sha256")
      .update(String(s)).digest()).map(x=>x>127?x-256:x),
    gzip:b=>({getBytes:()=>Array.from(zlib.gzipSync(Buffer.from(b.text)))}),
    newBlob:(text)=>({text:String(text)}),
    base64EncodeWebSafe:b=>Buffer.from(b).toString("base64url"),
    formatDate:()=>"2026-11-07 14:00:00"
  },
  Logger:{log:()=>{}},
  PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}
});
for(const file of ["NativeNext.gs","NativeQuality.gs","NativeModalQuality.gs","NativeAudio.gs"])
  new vm.Script(fs.readFileSync(__dirname+"/"+file,"utf8"),
    {filename:file}).runInContext(ctx);
const segments=[
  {id:0,start:0,end:61.5,text:"Peace to every family.",source_hash:"a"},
  {id:1,start:61.5,end:120,text:"Cultivate kindness.",source_hash:"b"}
];
const lesson={task:"P261-L01",segments,source_file_id:"EN-ID",folder:{}};
const en=ctx.skAudioPayload_(lesson,"en",[]);
assert(en);
const raw=zlib.gunzipSync(Buffer.from(en.encoded,"base64url"));
const payload=JSON.parse(raw.toString("utf8"));
assert.equal(payload.task_id,"P261-L01");
assert.equal(payload.language,"en");
assert.equal(payload.segments.length,2);
// Golden SHA from Python tts_fingerprint.segments_fingerprint:
// Python serializes integral timestamps as 0.0 / 120.0, not 0 / 120.
const expected="1cc95c64bfe77a86fdd3b49e127385d61f2f56e5288be5e6a2fdd57a8f8c1fd3";
assert.equal(en.sha,expected);
assert.equal(en.review,"approved_english_final");
assert(!raw.toString().includes("GITHUB_TOKEN"));
const translated=segments.map((x,i)=>({
  id:x.id,start:x.start,end:x.end,source_hash:x.source_hash,
  text:i?"Cultiva la bondad.":"Paz para cada familia."
}));
const draft={task_id:"P261-L01",language:"es",source_file_id:"EN-ID",
  segments:translated};
ctx.skNQDraft_=()=>({draft,id:"DRAFT-ID"});
const revision=ctx.soulkeyNextSha_(JSON.stringify({
  task:lesson.task,language:"es",draft:translated,english:segments,terms:[]
}));
ctx.readJsonFile_=()=>({revision_key:revision,state:"approved_risk_based",
  decisions:{"0":{grade:"B_verified",
    corrected_text:"Que la paz llegue a todas las familias."}}});
const es=ctx.skAudioPayload_(lesson,"es",[]);
assert(es);
assert.equal(es.review,"approved_risk_based_not_full");
assert.equal(es.payload.segments[0].text,
  "Que la paz llegue a todas las familias.");
assert.notEqual(es.sha,ctx.skAudioFingerprint_(translated));
assert(es.tag.startsWith("P261-L01-es-"));
console.log("PASS next-period English + revised Sheets/Gemma4 private TTS payload");

// The v154 digest covered all terms. Only an approved report with an exact
// historical hash and unchanged sources may remain valid across a glossary edit.
const now={...lesson,period:265,task:"P265-L02"};
const legacy=[{english:"peace",target:{es:"paz",km:""},locked:true}];
const added=[...legacy,{english:"hope",target:{es:"esperanza"},locked:true,chinese:"希望"}];
const oldKey=sha(JSON.stringify({task:now.task,language:"es",draft:translated,english:segments,terms:legacy}));
const old={task_id:now.task,lang:"es",source_file_id:now.source_file_id,state:"approved_risk_based",
  revision_key:oldKey,decisions:{}};
ctx.PropertiesService={getScriptProperties:()=>({getProperty:k=>k==="SOULKEY_QA_LEGACY_TERMS_V154"?JSON.stringify(legacy):null})};
ctx.readJsonFile_=()=>old;
assert.equal(ctx.skNQRevision_(now,"es",draft,added,old).pinned,true);
assert.equal(ctx.skAudioPayload_(now,"es",added).review,"approved_risk_based_not_full");
assert.equal(ctx.skNQRevision_(now,"es",draft,added,{...old,state:"needs_review"}).current,false);
assert.equal(ctx.skNQRevision_(now,"es",draft,added,{...old,source_file_id:"different"}).current,false);
const edited={...draft,segments:translated.map(t=>({...t,text:"edited"}))};
assert.equal(ctx.skNQRevision_(now,"es",edited,added,old).current,false);
const future={...now,period:266,task:"P266-L01",segments:segments.map(s=>({...s,chinese_reference:"希望"}))};
const expectedTerms=ctx.skNQRevision_(future,"es",draft,added,null);
assert.equal(expectedTerms.terms.length,2);
assert.equal(expectedTerms.terms[1].chinese,"希望");
const isolated=[{english:"peace",target:{es:"paz",km:"other"},locked:true},added[1],
 {english:"unrelated",target:{es:"extra"},locked:true}];
assert.equal(ctx.skNQRevision_(future,"es",draft,isolated,null).key,expectedTerms.key);
const current={...old,task_id:future.task,revision_key:expectedTerms.key,glossary_snapshot:expectedTerms.terms};
assert.equal(ctx.skNQRevision_(future,"es",draft,[],current).pinned,true);
assert.equal(ctx.skNQRevision_(future,"es",edited,[],current).current,false);
assert.equal(ctx.skNQRevision_({...future,segments:future.segments.map(s=>({...s,chinese_reference:"新稿"}))},"es",draft,[],current).current,false);
ctx.readJsonFile_=()=>current;
assert.equal(ctx.skAudioPayload_(future,"es",[]).review,"not_approved","glossary pin cannot bypass full QA");
console.log("PASS legacy and new glossary isolation with intact source and QA gates");


// Best-effort C release is a different review scope, but publishes the actual selected text.
const candidate1={text:"Paz y esperanza para todas las familias.",score:75,kind:"candidate"};
const candidate2={text:"Paz y esperanza para todos los hogares.",score:60,kind:"candidate"};
const fallback={grade:"C_fallback",review_provider:"modal",review_model:"google/gemma-4-26B-A4B-it",
  approval_policy:"modal_single_model_c_best_of_two_v1",c_reviews:[{grade:"C",best:candidate1,attempt:1},{grade:"C",best:candidate2,attempt:2}],
  corrected_text:candidate1.text,fallback_score:75};
const decisions={"0":fallback,"1":{grade:"A",review_model:"gemma"}};
const audits=ctx.skNQRisks_(future,draft,"es",expectedTerms.terms);
const summary=ctx.skNQSummary_(audits,decisions,true);
const fallbackReport={...current,decisions,audits,summary,state:"approved_risk_based"};
ctx.readJsonFile_=()=>fallbackReport;
const best=ctx.skAudioPayload_(future,"es",added);
assert.equal(best.review,"approved_modal_best_effort");
assert.equal(best.payload.segments[0].text,candidate1.text);
assert.equal(ctx.skShareApprovedReview_(future.task,"es",best.review),true);
assert.equal(ctx.skShareApprovedReview_(now.task,"es",best.review),false);
console.log("PASS C fallback exact selected manuscript and TTS release, distinct scope");

// Current-week initial drafts stay unapproved, even when approved to synthesize.
const sprintLesson={...lesson,task:"P266-L01",period:266};
ctx.readJsonFile_=()=>null;
const sprintAudio=ctx.skAudioPayload_(sprintLesson,"es",[]);
assert(sprintAudio);
assert.equal(sprintAudio.review,"not_approved");
assert.equal(ctx.skP266DraftAudioSprint_(sprintLesson.task),true);
assert.equal(ctx.skP266DraftAudioSprint_("P267-L01"),false);
assert.equal(sprintAudio.payload.segments[0].text,translated[0].text);
console.log("PASS draft audio keeps semantic review unapproved");

const waveReceipt={status:"needs_review",release_tag:"tag",source_sha256:"sha",issue:"wav_import_failed:release_missing_asset:voice.wav.part003"};
const waveRequest={tag:"tag",sha:"sha"};
ctx.skAudioRelease_=()=>({assets:[{name:"voice.wav.part003",size:123}]});
assert.equal(ctx.skAudioMissingWavReady_(waveReceipt,waveRequest),true);
assert.equal(ctx.skAudioMissingWavReady_(waveReceipt,{...waveRequest,sha:"changed"}),false);
ctx.skAudioRelease_=()=>({assets:[]});
assert.equal(ctx.skAudioMissingWavReady_(waveReceipt,waveRequest),false);
console.log("PASS import-only WAV arrival recovery, exact revision");
