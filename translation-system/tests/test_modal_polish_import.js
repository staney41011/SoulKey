const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const code=fs.readFileSync("bridge/apps-script/Code.gs","utf8");
const start=code.indexOf("function soulkeyArchiveCanonical_");
assert(start>=0);
const ctx={console,Date,JSON,Array,Set,Map};
vm.createContext(ctx);
vm.runInContext(code.slice(start),ctx);
const rows=Array.from({length:405},(_,id)=>({id,start:id,end:id+0.5,text:"原稿"+id}));
const raw={segments:rows,quality:{source_sha256:"audio-sha"}};
const old={finalized_at:"2026-12-15T13:48:40.651Z",segments:rows};
const oldReport={source_sha256:"raw-sha",segments:rows};
const candidate={task_id:"P266-L03",status:"candidate_pending_human_review",
model:"google/gemma-4-26B-A4B-it",revision:"47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301",
source_audio_sha256:"audio-sha",source_file_id:"raw-id",
segments:rows.map(x=>({...x,source_text:x.text,text:x.id<67?"校稿"+x.id:x.text,changed:x.id<67,notes:"",term_candidates:[]}))};
function harness(input,active=false){
 const props=new Map(),calls=[],docs=new Map([["segments.json",raw],["zh-TW.final.json",old],["polish_report.json",oldReport]]);
 const transcript={createFolder:()=>({getId:()=>"backup-id"})}, translation={};
 Object.assign(ctx,{
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>calls.push("unlock")})},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)})},
 Utilities:{base64Decode:()=>[],newBlob:()=>({getDataAsString:()=>JSON.stringify(input)})},
 TASK_SHEET_NAME:"tasks",taskInfo_:()=>({course_uid:"SKC-000052",row:53}),
 lessonFolders_:()=>({transcript,translation}),soulkeyHasActiveEnglish_:()=>active,
 readJsonFile_:(f,n)=>docs.get(n)||null,cachedFileId_:()=> "raw-id",
 soulkeyInvalidateEnglishSource_:()=>{calls.push("invalidate");return 4},
 soulkeyArchiveCanonical_:(f,n)=>{calls.push("archive");n.forEach(k=>docs.delete(k));return n.length},
 writeTextFile_:(f,n,data)=>{calls.push("write");docs.set(n,JSON.parse(data))},
 buildZhReviewManifest_:()=>calls.push("manifest"),
 chineseReviewCacheRevisionKey_:(id,k)=>id+k,
 getSheetByName_:()=>({getRange:()=>({setValue:()=>calls.push("sheet")})}),
 nowText_:()=> "now",appendExecutionStatus_:()=>calls.push("status"),
 seedReviewCache_:()=>({ok:true})
 });
 return {props,calls,docs,invoke:()=>ctx.soulkeyImportModalPolishP266L03_({native_sheets_task:"P266-L03",candidate_b64:"mock"})};
}
let a=harness(candidate);
let result=a.invoke();
assert.equal(result.ok,true);assert.equal(result.changed,67);assert.equal(a.docs.get("polish_report.json").segments.length,405);
assert.equal(a.docs.has("zh-TW.final.json"),false);assert(a.calls.indexOf("archive")<a.calls.indexOf("write"));
assert.equal(a.invoke().duplicate,true);
a=harness({...candidate,segments:candidate.segments.map((x,i)=>i===0?{...x,source_text:"bad"}:x)});
assert.equal(a.invoke().reason,"source_or_candidate_mismatch");assert(!a.calls.includes("archive"));
a=harness(candidate,true);assert.equal(a.invoke().reason,"active_downstream_work");assert(!a.calls.includes("archive"));
console.log("PASS scoped Modal candidate import, mismatch and active-job protection, duplicate safety");
