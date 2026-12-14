const fs=require("fs"),vm=require("vm"),assert=require("assert");
const path=require("path");
const src=fs.readFileSync(path.join(__dirname,"NativeStudio.gs"),"utf8");
const emptyList=()=>({hasNext:()=>false});
const source={task:"P261-L01",period:261,folder:{
  getFoldersByName:()=>emptyList(),
  getFilesByName:()=>emptyList()
},segments:[
  {id:0,start:0,end:60,text:"Fifty temples",source_hash:"en-hash"}]};
const draft={draft:{segments:[
  {id:0,start:0,end:60,text:"Cincuenta templos",source_hash:"en-hash"}]}};
let qaState="approved_risk_based",audioStale=false,audioMissing=false,audioReview=false;
const ctx=vm.createContext({
  JSON,Number,String,Array,Object,Math,Date,Set,encodeURIComponent,
  SK_NEXT_LANGS:["es"],
  PropertiesService:{getScriptProperties:()=>({getProperty:()=>null,getProperties:()=>({})})},
  skShareModern_:()=>false,
  DriveApp:{getFileById:id=>({
    getName:()=>("P261-L01-"+id.split("_").pop()+"-sha-"+id.split("_").pop()+
      (audioReview?".preview.mp3":".mp3")),
    getSize:()=>audioMissing?0:1000000,
    getUrl:()=>id,
    isTrashed:()=>false
  })},
  Logger:{log:()=>{}},
  soulkeyNextActivePeriod_:rows=>Math.max(...rows.map(t=>Number(t.period))),
  readTasks_:()=>[{id:"P261-L01",period:261}],
  soulkeyNextSelectedCodes_:(_,kind)=>kind==="audio"?["en","es"]:["es"],
  soulkeyNextSources_:()=>[source],
  getSheetByName_:name=>({
    getDataRange:()=>({getDisplayValues:()=>name==="期數設定"?
      [["期數代碼","期數名稱","狀態"],["P260","第260期","啟用"],
       ["P261","第261期","啟用"]]:[["header"]]}),
    getLastRow:()=>1
  }),
  skNQDraft_:()=>draft,
  skNQTerms_:()=>[],
  soulkeyNextSha_:()=> "revision-accepted",
  readJsonFile_:(_folder,name)=>name.includes("sheets.qa.native.")?
      {state:qaState,revision_key:"revision-accepted",
       summary:{model_reviewed_pass:1,model_review_required:1,blocked_segment_ids:[]},
       decisions:{}}:null,
  skAudioPayload_:(_lesson,lang)=>({sha:"sha-"+lang,tag:"tag-"+lang}),
  skAudioReceipt_:(_lesson,lang)=>({
    status:audioReview?"needs_review":"done",mp3_drive_id:"fake_drive_"+lang,
    source_sha256:audioStale?"OLD":"sha-"+lang,release_tag:"tag-"+lang
  })
});
new vm.Script(src,{filename:"NativeStudio.gs"}).runInContext(ctx);
assert.equal(ctx.soulkeyStudioCurrentPeriod_().period,261);
const quality=fs.readFileSync(__dirname+"/NativeQuality.gs","utf8");
vm.runInContext(quality.slice(quality.indexOf("function skNQFullReview_("),quality.indexOf("function skNQRisks_(")),ctx);
let v=ctx.soulkeyStudioNativeStatus_("P261-L01");
assert.equal(v.can_publish,true);
assert.equal(v.qa_done,1);
assert.equal(v.audio_done,2);
assert.equal(v.semantic_review_scope,"risk_based_not_full_semantic_review");
qaState="needs_review";
v=ctx.soulkeyStudioNativeStatus_("P261-L01");
assert.equal(v.can_publish,false);
assert.equal(v.qa_done,0);
qaState="approved_risk_based";audioStale=true;
v=ctx.soulkeyStudioNativeStatus_("P261-L01");
assert.equal(v.can_publish,false);
assert.equal(v.audio_done,0);
assert(v.languages.some(x=>x.audio_state==="stale_audio"));
audioStale=false;audioMissing=true;
v=ctx.soulkeyStudioNativeStatus_("P261-L01");
assert.equal(v.can_publish,false);
assert.equal(v.audio_done,0);
assert(v.languages.some(x=>x.audio_state==="missing_or_invalid_file"));
audioMissing=false;audioReview=true;
v=ctx.soulkeyStudioNativeStatus_("P261-L01");
assert.equal(v.can_publish,false);
assert.equal(v.audio_done,0);
assert(v.languages.some(x=>x.preview_audio_url.includes("fake_drive_")));
assert.equal(ctx.soulkeyStudioNativeStatus_("P260-L01").ok,false);
console.log("PASS P261 backend refuses stale QA, revised audio and legacy tasks");

// A technically complete original alone cannot pass the modern release gate.
audioReview=false;
source.period=265;source.task="P265-L01";
ctx.readTasks_=()=>[{id:source.task,period:265}];
ctx.skShareModern_=()=>true;
ctx.skAudioVerifiedSource_=()=>"manuscript";
ctx.skShareReadEntry_=()=>null;
ctx.skPlaybackReceipt_=()=>null;
ctx.DriveApp={getFileById:fid=>({getName:()=>source.task+"-"+fid.split("_").pop()+"-sha-"+fid.split("_").pop()+".mp3",
  getUrl:()=>fid,getSize:()=>1000,isTrashed:()=>false})};
v=ctx.soulkeyStudioNativeStatus_(source.task);
assert.equal(v.audio_done,2);
assert.equal(v.can_publish,false);
assert(v.blockers.some(b=>b.includes("分享連結")));
