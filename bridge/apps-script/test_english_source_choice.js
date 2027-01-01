"use strict";
// Offline integration of registration, central routing and worker callbacks.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const rows=[Array(27).fill("")];
const sheet={
  getDataRange:()=>({getValues:()=>rows,getDisplayValues:()=>rows}),
  getRange:(i,j)=>({
    getValues:()=>[rows[i-1].slice()],getDisplayValues:()=>[rows[i-1].slice()],
    getValue:()=>rows[i-1][j-1],setValue:x=>rows[i-1][j-1]=x,
    setValues:([row])=>rows[i-1]=row
  }),
  appendRow:r=>rows.push(r),getLastRow:()=>rows.length
};
const properties=new Map(),status={},calls=[],nativeCalls=[],files=new Set(),jobs=new Map();
const props={getProperty:k=>properties.get(k),setProperty:(k,v)=>properties.set(k,v),
  deleteProperty:k=>properties.delete(k)};
let locked=false;
const ctx=vm.createContext({
  LockService:{getScriptLock:()=>({waitLock(){assert(!locked);locked=true;},releaseLock(){locked=false;}})},
  PropertiesService:{getScriptProperties:()=>props},SpreadsheetApp:{flush(){}},
  ScriptApp:{getService:()=>({getUrl:()=>"test"})}
});
for(const file of ["Code.gs","NativeNext.gs"])vm.runInContext(fs.readFileSync(__dirname+"/"+file,"utf8"),ctx);
Object.assign(ctx,{
  getSheetByName_:()=>sheet,ensureTaskIdentitySchema_:()=>sheet,ensurePeriodStructure_(){},
  taskInfo_:id=>({row:rows.findIndex(r=>r[0]===id)+1}),nowText_:()=>"test",
  lessonFolders_:()=>({transcript:"zh",translation:"tr",source:"src"}),
  readJsonFile_:(f,n)=>n==="zh-TW.final.json"?{segments:[{}]}:null,
  cachedFileId_:(f,n)=>files.has(n),soulkeyNextActivePeriod_:()=>999,soulkeyNextSha_:()=>"abc",
  readLatestStatuses_:()=>status,appendExecutionStatus_:(id,stage,state,run,progress,message)=>{
    status[id]={stages:{[stage]:{status:state,message}}};
  },
  dispatchLeaseKey_:(id,stage,lang)=>[id,stage,lang].join("/"),
  createRuntimeJob_:(task_id,stage,lang,langs)=>{
    assert(locked);const id="job-"+jobs.size;jobs.set(id,{task_id,stage,lang,langs});return id;
  },
  getRuntimeJob_:nonce=>jobs.get(nonce),
  dispatchWorkflow_:(token,w,p)=>{calls.push(p);return {ok:true};},
  skNativeEnglishQueue_:id=>{assert(locked);nativeCalls.push(id);return {ok:true,nonce:"native-"+id,english_source:"zh_translate"};}
});
const course=i=>({id:"P999-L0"+i,period:999,lesson:"第"+i+"堂",url:"https://example.invalid/"+i});
assert.throws(()=>ctx.upsertTasks_([course(1),{...course(2),english_source:"auto"}]));
assert.equal(rows.length,1);
const result=ctx.upsertTasks_([course(1),{...course(2),english_source:"zh_translate"}]);
const [cc,ai]=ctx.readTasks_();
assert.equal(cc.english_source,"youtube_cc");
assert.equal(result[1].english_source,"zh_translate");
assert.equal(ai.english_source,"zh_translate");
assert.throws(()=>ctx.upsertTasks_([{...course(2),english_source:"youtube_cc"}]));
ctx.upsertTasks_([course(2)]);
assert.equal(rows[2][26],"zh_translate");
const send=(t,sha,req,lang="")=>ctx.dispatchWorkflowIdempotently_("test",t.id,"en",lang,"","test",sha,req);
const first=send(cc,"abc");
assert.ok(first.ok);
assert.equal(calls[0].lang,"cc-refresh");
assert.equal(calls[0].stage,"en");
const change={course_uid:cc.course_uid,expected_url:cc.url,expected_english_source:"youtube_cc",
  english_source:"zh_translate",confirm_source_change:"yes"};
assert.equal(send(cc,"",change).ok,false,"live lease protects both paths");
assert.equal(ctx.workerReport_(first.nonce,"error","no track").ok,true);
assert.match(status[cc.id].stages.en.message,/未使用中文翻譯/);
assert.equal(send(cc,"abc").ok,false,"no automatic work after CC failed");
assert.equal(send(cc,"",{...change,confirm_source_change:"no"}).ok,false);
assert.equal(send(cc,"",{...change,course_uid:ai.course_uid}).ok,false);
assert.equal(send(cc,"",{...change,expected_url:"different"}).ok,false);
assert.equal(send(cc,"",{}).ok,false,"old browser cannot request implicit translation");
assert.equal(calls.length,1);
const retry=send(cc,"",undefined,"cc-refresh");
assert.equal(calls[1].lang,"cc-refresh");
ctx.workerReport_(retry.nonce,"error","no track");
for(const file of ["en.review.edits.json","en.review.draft.json","en.json","en.final.json","youtube.en.json"]){
  files.add(file);
  assert.equal(send(cc,"",change).ok,false);
  assert.equal(rows[1][26],"youtube_cc");
  files.delete(file);
}
assert.equal(send(cc,"",change).ok,true);
assert.equal(rows[1][26],"zh_translate");
assert.deepEqual(nativeCalls,[cc.id]);
assert.equal(calls.length,2);
assert.ok(send(ai,"abc").ok);
assert.deepEqual(nativeCalls,[cc.id,ai.id]);
rows[2][26]="";
rows[2][9]="完成";
ctx.upsertTasks_([course(2)]);
assert.equal(rows[2][26],"");
assert.equal(rows[2][9],"完成");
assert.equal(calls.length,2);
// A valid new CC course can cache original captions before Chinese Final.
const pCourse={id:"P999-L03",period:999,lesson:"第3堂",url:"https://youtu.be/abcdefghijk"};
ctx.SpreadsheetApp.openById=()=>({getSheetByName:()=>({getDataRange:()=>({getDisplayValues:()=>[
  ["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"]
]})})});
ctx.readJsonFile_=()=>null;
ctx.upsertTasks_([pCourse]);
const pre=ctx.dispatchWorkflowIdempotently_("test",pCourse.id,"en","cc-prefetch","","test");
assert.ok(pre.ok,JSON.stringify(pre));
assert.equal(calls.at(-1).lang,"cc-prefetch");
assert.equal(jobs.get(pre.nonce).cc_identity.cc_url,"https://youtu.be/abcdefghijk");
assert.equal(ctx.dispatchWorkflowIdempotently_("test",pCourse.id,"en","cc-refresh","","test").ok,false);
assert.equal(ctx.dispatchWorkflowIdempotently_("test",pCourse.id,"en","cc-prefetch","","test").ok,false);
jobs.get(pre.nonce).activated_at="now";
assert.ok(ctx.workerReport_(pre.nonce,"done","cached only").ok);
assert.equal(status[pCourse.id].stages["cc-prefetch"].status,"done");
assert.equal(status[pCourse.id].stages.en,undefined);
assert.equal(ctx.dispatchWorkflowIdempotently_("test",pCourse.id,"en","cc-refresh","","test").ok,false,
  "alignment still requires Chinese Final");
console.log("PASS English choice, CC pause, explicit switch, existing manuscripts and duplicate protection");
