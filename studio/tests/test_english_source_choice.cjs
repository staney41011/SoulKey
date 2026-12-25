"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(__dirname+"/../index.html","utf8");
const app=fs.readFileSync(__dirname+"/../app-20260923-48.js","utf8");
const fields={};
for(let i=1;i<=4;i++){
  const key="english-source-"+i;
  const box=html.split('id="'+key+'"')[1].split("</select>")[0];
  assert.ok(box.includes('value="youtube_cc" selected'));
  assert.ok(box.includes('value="zh_translate"'));
  fields[key]={dataset:{}};
  fields["english-source-hint-"+i]={};
}
let confirmed=false;
const ctx=vm.createContext({document:{getElementById:id=>fields[id]},bridgeEnglishSourceChoice:true,
  confirm:()=>confirmed,alert:()=>{}});
vm.runInContext(app.slice(app.indexOf("function englishSourceLabel("),app.indexOf("function updateTaskCodes("))+
 app.slice(app.indexOf("function englishSourceRequest("),app.indexOf("function dispatchEnglishCcRefresh(")),ctx);
const source=fields["english-source-1"];
const task={id:"P999-L01",course_uid:"test",url:"https://example.invalid",english_source:"youtube_cc"};
ctx.syncEnglishSourceField(1,999,null);
assert.equal(source.value,"youtube_cc");
source.value="zh_translate";source.onchange();
ctx.syncEnglishSourceField(1,999,null);
assert.equal(source.value,"zh_translate");
ctx.syncEnglishSourceField(2,999,null);
assert.equal(fields["english-source-2"].value,"youtube_cc");
ctx.syncEnglishSourceField(1,998,null);
assert.equal(source.value,"youtube_cc");
ctx.syncEnglishSourceField(1,999,task);
assert.equal(source.disabled,true);
assert.equal(ctx.englishSourceRequest(task,"zh_translate"),null);
assert.equal(ctx.englishSourceRequest(task,"youtube_cc").confirm_source_change,"no");
confirmed=true;
const req=ctx.englishSourceRequest(task,"zh_translate");
assert.equal(req.english_source,"zh_translate");
assert.equal(req.expected_english_source,"youtube_cc");
assert.equal(req.confirm_source_change,"yes");
console.log("PASS per-lesson default, registration lock and explicit confirmation");
