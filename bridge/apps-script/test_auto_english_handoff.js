"use strict";
const fs=require("node:fs"),assert=require("node:assert/strict"),vm=require("node:vm");
const t={id:"P267-L04",period:267,asr:"完成",schedule_status:"已排定",url:"https://example.invalid/4",lecturer:"teacher",course_uid:"SKC-mock"};
const seg=[{id:0,start:0,end:2,text:"範例"}];
const quality={source_sha256:"a".repeat(64),model_revision:"rev",video_id:"v",duration_seconds:3,
  failed_checks:[],vad_method:"v",speech_coverage_with_tolerance:.98,max_uncovered_speech_seconds:.3};
const raw={task_id:t.id,language:"zh-TW",youtube_url:t.url,transcript_source:"modal_taiwan_breeze",segments:seg,quality};
const report={source:"segments.json",task_id:t.id,course_uid:t.course_uid,youtube_url:t.url,engine:"modal_gemma4",model:"google/gemma-4-26B-A4B-it",model_revision:"47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301",ai_polish_status:"completed",source_audio_sha256:quality.source_sha256,source_sha256:"b".repeat(64),source_file_id:"raw-id",structural_qa:[{ids_verified:true}],segments:seg.map(x=>({...x,source_text:x.text,text:"範例修正",changed:true}))};
const data={"segments.json":raw,"polish_report.json":report},files={};
const p={SOULKEY_ACTIVE_PRODUCTION_PERIOD:"267",SOULKEY_NEXT_ENABLED:"yes",GITHUB_TOKEN:"mock",GEMINI_API_KEY:"mock"};
const props={getProperty:k=>p[k],setProperty:(k,v)=>p[k]=v};
let locked=false;
const jobs=[];
const f={createFile:(n,s)=>{assert.ok(!data[n]);data[n]=JSON.parse(s);}};
const context=vm.createContext({PropertiesService:{getScriptProperties:()=>props},TASK_SHEET_NAME:"test",
  LockService:{getScriptLock:()=>({tryLock(){locked=true;return true;},releaseLock(){locked=false;}})},
  readTasks_:()=>[t],lessonFolders_:()=>({translation:files,transcript:f}),
  readJsonFile_:(folder,n)=>(folder===f?data:files)[n],
  cachedFileId_:(folder,n)=>(folder===f?data:files)[n]?(n==="segments.json"?"raw-id":n):null,
  skTermCollectReport_:()=>{throw Error("candidate storage unavailable");},Logger:{log(){}},
  soulkeyHasActiveEnglish_:()=>false,taskInfo_:()=>({row:2}),nowText_:()=>"now",
  chineseReviewCacheRevisionKey_:()=>"rev",getSheetByName_:()=>({getRange:(_,n)=>({
    getValue:()=>n===1?t.id:t.zh_review,setValue:v=>t.zh_review=v,setValues:()=>{}})}),
  dispatchWorkflowIdempotently_:(token,id,stage,l,ls,url,sha)=>{
    assert.equal(locked,false);assert.equal(stage,"en");assert.equal(id,t.id);
    assert.ok(url.endsWith("/exec"));assert.ok(sha);jobs.push(id);return {ok:true};}});
vm.runInContext(fs.readFileSync(__dirname+"/NativeNext.gs","utf8"),context);
context.soulkeyNextSha_=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
for(const x of [{...raw,task_id:"P267-L01"},{...raw,youtube_url:"different"},
   {...raw,quality:{...quality,failed_checks:["time"]}},{...raw,quality:{...quality,speech_coverage_with_tolerance:.7}},
   {...raw,segments:[{...seg[0],id:3}]},{...raw,segments:[{...seg[0],text:"other"}]}])
  assert.equal(context.skAutoChineseSource_(t,x,report),null);
assert.equal(context.skAutoChineseSource_(t,raw,{source:"segments.json",segments:seg}),null);
assert.equal(context.skAutoChineseSource_(t,raw,{...report,source_audio_sha256:"bad"}),null);
assert.equal(context.skAutoChineseSource_(t,raw,{...report,structural_qa:[{ids_verified:false}]}),null);
assert.equal(context.skAutoChineseSource_(t,raw,{...report,segments:[{...report.segments[0],source_text:"wrong"}]}),null);
p["SOULKEY_ZH_EDIT_STARTED_"+t.id]="yes";
assert.equal(context.skAutoEnglishTick_(t.id),null);
delete p["SOULKEY_ZH_EDIT_STARTED_"+t.id];
files["en.review.edits.json"]={};
assert.equal(context.skAutoEnglishTick_(t.id),null);
delete files["en.review.edits.json"];
assert.equal(context.skAutoEnglishTick_(t.id).queued,1);
assert.equal(data["zh-TW.final.json"].human_reviewed,false);
assert.equal(data["zh-TW.final.json"].segments[0].text,"範例修正");
assert.equal(data["zh-TW.final.json"].provenance,"automatic_modal_gemma4_polished");
assert.equal(context.skAutoEnglishTick_(t.id),null);
assert.deepEqual(jobs,[t.id]);assert.equal(files["en.final.json"],undefined);
delete p["SOULKEY_EN_AUTO_"+t.id];
const manual={segments:seg,finalized_at:"manual"};
data["zh-TW.final.json"]=manual;
assert.equal(context.skAutoEnglishTick_(t.id).queued,1);
assert.equal(data["zh-TW.final.json"],manual);
p.SOULKEY_ACTIVE_PRODUCTION_PERIOD="266";
assert.equal(context.skAutoEnglishTick_(t.id),null);
console.log("PASS auto handoff protects edits, source identity, timestamps, VAD and human English gate");
