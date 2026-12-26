"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
const ctx=vm.createContext({});
for(const f of ["NativeNext","NativeStudio"])vm.runInContext(fs.readFileSync(__dirname+"/"+f+".gs","utf8"),ctx);
ctx.soulkeyNextSha_=s=>crypto.createHash("sha256").update(s).digest("hex");
const task="P999-L01",rev="a".repeat(64);
const report={task_id:task,source_sha256:rev,ai_polish_status:"completed",segments:[
  {id:0,start:1,source_text:"示例不是真實內容",term_candidates:["前賢","天恩師德","天恩師德","=formula","A",null]},
  {id:1,start:3,source_text:"第二個示例",term_candidates:["天恩師德"]}
]};
const results=ctx.skTermCandidatesFromReport_(task,report,["前賢"]);
assert.equal(results.length,1);
assert.equal(results[0].term,"天恩師德");assert.equal(results[0].count,2);assert.equal(results[0].start,1);
assert.equal(results[0].id,ctx.skTermCandidatesFromReport_(task,report,["前賢"])[0].id);
assert.equal(ctx.skTermCandidatesFromReport_("P999-L02",report,[]).length,0);
assert.equal(ctx.skTermCandidatesFromReport_(task,{...report,ai_polish_status:"review_only"},[]).length,0);
assert.notEqual(ctx.skTermCandidatesFromReport_(task,{...report,source_sha256:"b".repeat(64)},["前賢"])[0].id,results[0].id);
const vocab=[{english:"Dao",target:{es:"Tao"},locked:true},{english:"Dao cultivation",target:{es:"cultivo del Tao"},locked:true},{english:"Wisdom",target:{es:"no"},locked:false}];
const m=ctx.skTermMaskTranslation_("Dao cultivation, Dao; Daos Wisdom.","es",vocab,"ZXQTEST");
assert.equal(m.replacements.length,2);
assert.match(m.text,/Daos Wisdom/);
assert.equal(ctx.skTermRestoreTranslation_("A "+m.replacements[0].marker+" B "+m.replacements[1].marker,m),"A cultivo del Tao B Tao");
assert.equal(ctx.skTermRestoreTranslation_("A "+m.replacements[0].marker,m),null);
assert.equal(ctx.skTermRestoreTranslation_(m.text+m.replacements[0].marker,m),null);
assert.equal(ctx.skTermMaskTranslation_("Daos Wisdom","es",vocab,"ZXQTEST"),null);
assert.equal(ctx.skTermMaskTranslation_("Dao","es",[...vocab,{english:"Dao",target:{es:"conflict"},locked:true}],"ZXQTEST"),null);
console.log("PASS independent candidate identity, deduplication and confirmed translation marker contracts");
// Fake spreadsheet end-to-end: a model candidate never enters the confirmed
// bank until an authenticated explicit upsert, ignored candidates stay out.
const sheets=new Map(),properties=new Map();
function fakeSheet(initial){
  const rows=initial.map(x=>x.slice());
  const cell=(r,c)=>rows[r-1]?.[c-1]??"";
  const put=(r,c,v)=>{while(rows.length<r)rows.push([]);rows[r-1][c-1]=v;};
  return {rows,getMaxRows:()=>1000,insertRowsAfter(){},getLastRow:()=>rows.length,getLastColumn:()=>21,setFrozenRows(){},
    appendRow(r){rows.push(r.slice());},getDataRange(){return {getValues:()=>rows.map(x=>x.slice()),getDisplayValues:()=>rows.map(x=>x.map(String))};},
    getRange(r,c,h=1,w=1){
      const read=()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>cell(r+i,c+j)));
      return {getValues:read,getDisplayValues:()=>read().map(row=>row.map(String)),getValue:()=>cell(r,c),
        setValue:v=>put(r,c,v),setValues:v=>v.forEach((row,i)=>row.forEach((x,j)=>put(r+i,c+j,x)))};
    }};
}
const sheet=fakeSheet([["中文原詞"],["前賢","稱謂","","senior","","","","",true,""]]);
sheets.set("專有名詞庫",sheet);
ctx.CONTROL_SHEET_ID="mock";
ctx.SpreadsheetApp={openById:()=>({getSheetByName:n=>sheets.get(n)||null,insertSheet:n=>{const x=fakeSheet([]);sheets.set(n,x);return x;}}),flush(){}};
ctx.getSheetByName_=n=>sheets.get(n);
ctx.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
ctx.PropertiesService={getScriptProperties:()=>({getProperty:k=>properties.get(k),setProperty:(k,v)=>properties.set(k,v)})};
ctx.Utilities={newBlob:s=>({getBytes:()=>Buffer.from(s)})};
ctx.soulkeyNextNow_=()=>"mock-clock";
vm.runInContext(fs.readFileSync(__dirname+"/NativeQuality.gs","utf8"),ctx);
assert.equal(ctx.skTermCollectReport_(task,report),1);
assert.equal(ctx.skTermCollectReport_(task,report),0);
assert.equal(sheet.rows.length,2);
let list=ctx.skTermCandidateList_();assert.equal(list.length,1);
const cid=list[0].id;
assert.equal(ctx.soulkeyStudioGlossaryUpsert_({name:"天恩師德",candidate_id:"f".repeat(64)}).ok,false);
assert.equal(ctx.soulkeyStudioGlossaryUpsert_({name:"天恩師德",candidate_id:cid,aliases:"天恩十德",
  en:"gratitude",confirm_english:true,targets:JSON.stringify({es:"gratitud"})}).ok,true);
assert.equal(sheet.rows.length,3);assert.equal(sheet.rows[2][5],"gratitud");
assert.equal(ctx.skTermCandidateList_().length,0);
assert.equal(ctx.skTermCandidateDismiss_(cid).ok,false);
const old=ctx.soulkeyStudioGlossaryRows_().find(x=>x.name==="天恩師德");
assert.equal(ctx.soulkeyStudioGlossaryUpsert_({name:old.name,edit_existing:true,expected:JSON.stringify({...old,description:"stale"}),description:"new"}).ok,false);
assert.equal(ctx.soulkeyStudioGlossaryUpsert_({name:old.name,edit_existing:true,expected:JSON.stringify(old),category:old.category,
  en:old.en,confirm_english:true,description:"confirmed context",aliases:old.aliases,targets:JSON.stringify(old.targets)}).ok,true);
assert.equal(ctx.soulkeyStudioGlossaryRows_().find(x=>x.name===old.name).description,"confirmed context");
console.log("PASS candidate collection, explicit approval, stale edit guard, optional multilingual mapping");
