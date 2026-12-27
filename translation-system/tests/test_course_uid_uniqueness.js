// Exercise real Apps Script UID allocator with a minimal in-memory spreadsheet.
// No Google credentials, Drive files, or running course records are modified.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("bridge/apps-script/Code.gs", "utf8");

function pickFunction(name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "Missing Apps Script function: " + name);
  const next = source.indexOf("\nfunction ", start + 9);
  return source.slice(start, next < 0 ? undefined : next);
}

class Sheet {
  constructor(rows) { this.rows = rows.map(x => x.slice()); }
  getLastRow() { return this.rows.length; }
  getMaxColumns() { return this.rows[0].length; }
  insertColumnsAfter(col, count) {
    assert.equal(col, this.getMaxColumns());
    for (const row of this.rows) row.push(...Array(count).fill(""));
  }
  getDataRange() { return {getValues: () => this.rows.map(x => x.slice()), getDisplayValues: () => this.rows.map(x => x.map(String))}; }
  getRange(row, col, height, width) {
    const sheet = this;
    height ||= 1;
    width ||= 1;
    return {
      getValue() { return this.getValues()[0][0]; },
      getValues() {
        return Array.from({length:height}, (_, i) =>
          Array.from({length:width}, (_, j) => sheet.rows[row-1+i]?.[col-1+j] ?? ""));
      },
      getDisplayValues() {
        return this.getValues().map(a => a.map(String));
      },
      setValues(values) {
        values.forEach((vals, i) => {
          const target = sheet.rows[row-1+i] ||= Array(26).fill("");
          vals.forEach((value, j) => {target[col-1+j] = value;});
        });
      }
    };
  }
  appendRow(row) { this.rows.push(row.slice()); }
}

function task(id, uid, lesson) {
  const a = Array(26).fill("");
  a[0] = id; a[1] = 257; a[2] = lesson; a[4] = "https://youtu.be/" + id;
  a[20] = uid;
  return a;
}
const sheet = new Sheet([
  Array(26).fill(""),
  task("P257-L01", "SKC-000016", "第1堂"),
  task("P257-L02", "SKC-000017", "第2堂"),
  task("P257-L03", "SKC-000017", "第3堂"),
  task("P257-L04", "SKC-000017", "第4堂"),
]);
const driveRegistry = new Sheet([
  ["課程唯一編號","期數／堂次","YouTube 影片 ID","Google Drive 原始影片網址（貼在此欄）"],
  ["SKC-000023","orphaned test reservation","abcdefghijk","https://drive.google.com/file/d/abcdef123456/view"]
]);
const ccRegistry = new Sheet([["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"]]);
let locked = false, lockedCalls = 0, unlockCalls = 0;
const cache = new Map();
const sandbox = {
  Set, Number, String, Math,
  TASK_SHEET_NAME:"任務佇列",
  getSheetByName_:name=>name==="原始影片來源"?driveRegistry:name==="CC字幕來源"?ccRegistry:sheet,
  CacheService:{getScriptCache:()=>({
    get:(k)=>cache.get(k),
    put:(k,v)=>cache.set(k,v)
  })},
  LockService:{getScriptLock:()=>({
    waitLock:()=>{assert.equal(locked,false);locked=true;lockedCalls++;},
    releaseLock:()=>{assert.equal(locked,true);locked=false;unlockCalls++;}
  })},
  SpreadsheetApp:{flush(){}},
  PropertiesService:{getScriptProperties:()=>({
    setProperty:(k,v)=>cache.set(k,v)
  })},
  ensurePeriodStructure_:()=>{},
  nowText_:()=> "2026-10-08 23:00:00",
  appendStaleIfDone_:()=>{throw new Error("unexpected reset")},
  allocateTaskId_:(base,byId)=>{let n=2;while(byId[base+"-R"+n]) n++;return base+"-R"+n;}
};
vm.createContext(sandbox);
vm.runInContext(
  source.slice(source.indexOf("const TASK_TOTAL_COLUMNS ="),source.indexOf("const MACHINE_STAGES =")) +
  pickFunction("ensureTaskIdentitySchema_") + "\n" +
  pickFunction("soulkeyPrepareCourseSources_") + "\n" +
  pickFunction("soulkeyCourseSourceRegistry_") + "\n" +
  pickFunction("soulkeyCourseSourceUids_") + "\n" +
  pickFunction("soulkeyWriteNewCourseSources_") + "\n" +
  pickFunction("upsertTasks_"),
  sandbox, {filename:"Code.gs"}
);
sandbox.ensureTaskIdentitySchema_();
assert.deepEqual(sheet.rows.slice(1).map(x=>x[20]),
  ["SKC-000016","SKC-000017","SKC-000018","SKC-000019"]);
assert.equal(cache.get("task-identity-schema-v3"),"ok");
assert.equal(sheet.getMaxColumns(),27);
assert.equal(sheet.rows[0][26],"英文來源");
assert.ok(sheet.rows.slice(1).every(row=>row[26]===""),"legacy lessons retain their original state");

// A browser may send another lesson's stale UID; it is never authoritative.
const res = sandbox.upsertTasks_([
  {id:"P258-L01",period:258,lesson:"第1堂",url:"https://youtu.be/new1",course_uid:"SKC-000017"},
  {id:"P258-L02",period:258,lesson:"第2堂",url:"https://youtu.be/new2",english_source:"zh_translate",course_uid:"SKC-000017"}
]);
assert.deepEqual(Array.from(res, x=>x.course_uid),["SKC-000020","SKC-000021"]);
assert.deepEqual(sheet.rows.slice(-2).map(row=>row[26]),["youtube_cc","zh_translate"]);
assert.equal(lockedCalls,1);
assert.equal(unlockCalls,1);

// Existing lesson keeps its unique UID, even if stale localStorage says 000017.
const update = sandbox.upsertTasks_([
  {id:"P257-L03",period:257,lesson:"第3堂",url:"https://youtu.be/P257-L03",course_uid:"SKC-000017"}
]);
assert.equal(update[0].course_uid,"SKC-000018");

// Collision on task ID in a different slot must not overwrite the old lesson.
const reused = sandbox.upsertTasks_([
  {id:"P257-L02",period:259,lesson:"第1堂",url:"https://youtu.be/something",course_uid:"SKC-000017"}
]);
assert.equal(reused[0].id,"P257-L02-R2");
assert.equal(reused[0].course_uid,"SKC-000022");
assert.equal(sheet.rows[2][2],"第2堂");
assert.equal(new Set(sheet.rows.slice(1).map(x=>x[20])).size,sheet.rows.length-1);
// A pre-registered source with an orphaned UID must never bind to a new course.
const afterOrphan = sandbox.upsertTasks_([{id:"P259-L02",period:259,lesson:"第2堂",url:"https://youtu.be/new4"}]);
assert.equal(afterOrphan[0].course_uid,"SKC-000024");

// English Final uses long grouped paragraphs while Chinese Final has many
// short utterances. IDs can coincide yet must not be matched 1-to-1.
vm.runInContext(pickFunction("chineseFinalForEnglishTimeRange_"),sandbox);
const sourceChinese=[
  {id:0,start:0,end:2.48,text:"各位前賢、各位家人，大家好。"},
  {id:1,start:3.48,end:7.26,text:"後學首先感謝天恩師德。"},
  {id:2,start:7.86,end:12.08,text:"感謝老師們的苦心栽培。"},
  {id:3,start:12.6,end:24.5,text:"心態是最好的風水。"},
  {id:4,start:25,end:41.2,text:"人生忙碌是為了什麼？"},
  {id:5,start:42.2,end:56.9,text:"有人希望家庭幸福。"}
];
const aligned=vm.runInContext(
  "chineseFinalForEnglishTimeRange_",
  sandbox
)(sourceChinese,0,41.41,0);
assert.equal(
  aligned,
  sourceChinese.slice(0,5).map(x=>x.text).join(""),
  "A long English paragraph must display all overlapping Chinese sentences"
);
assert.equal(vm.runInContext("chineseFinalForEnglishTimeRange_",sandbox)(
  sourceChinese,42.05,57.39,1
),"有人希望家庭幸福。");
assert.equal(vm.runInContext("chineseFinalForEnglishTimeRange_",sandbox)(
  sourceChinese,0,0,4
),"人生忙碌是為了什麼？");
console.log("PASS: English grouped paragraphs show all Chinese Final sentences by time");

// English cache must be a separate en.json built from the FULL Chinese Final.
let publishedEnglishCache=null;
sandbox.lessonFolders_=()=>({transcript:"transcript",translation:"translation"});
sandbox.readJsonFile_=(folder,name)=>{
  if(folder==="transcript" && name==="zh-TW.final.json"){
    return {finalized_at:"2026-10-08T10:40:38Z",segments:sourceChinese};
  }
  if(folder==="translation" && name==="en.final.json"){
    return {finalized_at:"2026-10-08T15:44:20Z",segments:[
      {id:0,start:0,end:41.41,text:"English paragraph 1"},
      {id:1,start:42.05,end:57.39,text:"English paragraph 2"}
    ]};
  }
  return null;
};
sandbox.formatPlainTime_=(seconds)=>"00:"+String(Math.floor(seconds));
sandbox.publishEnglishReviewCachePayload_=(taskId,payload)=>{
  publishedEnglishCache={taskId,payload};return {ok:true};
};
vm.runInContext(pickFunction("seedEnglishReviewCache_"),sandbox);
const seeded=vm.runInContext("seedEnglishReviewCache_",sandbox)("P257-L02");
assert.equal(seeded.ok,true);
assert.equal(publishedEnglishCache.taskId,"P257-L02");
assert.equal(publishedEnglishCache.payload.segments.length,2);
assert.equal(publishedEnglishCache.payload.segments[0].text,
  sourceChinese.slice(0,5).map(x=>x.text).join(""));
assert.equal(publishedEnglishCache.payload.segments[0].en_text,"English paragraph 1");
assert.equal(publishedEnglishCache.payload.en_finalized_at,"2026-10-08T15:44:20Z");
assert.ok(source.includes('"studio-review-cache/" + taskId + "/en.json"'),
  "English snapshots must use separate en.json instead of replacing zh.json");
console.log("PASS: English cache seeds two complete bilingual paragraphs without corrupting zh.json");

console.log("PASS: duplicated historical UIDs repaired");
console.log("PASS: two new tasks with stale local UID receive different server IDs");
console.log("PASS: existing task UID stable and reused legacy IDs cannot overwrite it");
console.log("PASS: UID upserts acquire and release script lock");
