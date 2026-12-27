"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const app=fs.readFileSync(__dirname+"/../app-20260923-48.js","utf8");
const fields={period:{value:"268"},"task-note":{value:""}};
for(let i=1;i<=4;i++){
 fields["youtube-url-"+i]={value:""};
 fields["english-source-"+i]={value:"youtube_cc"};
 for(const k of ["drive","cc"]){
  fields[k+"-source-url-"+i]={value:"",dataset:{},disabled:true};
  fields[k+"-source-save-"+i]={};
  fields[k+"-source-status-"+i]={};
 }
}
let handler,posts=[],alerts=[],existing=null;
const button={};
fields["task-form"]={addEventListener:(_,fn)=>handler=fn,querySelector:()=>button};
const ctx=vm.createContext({URL,document:{getElementById:k=>fields[k]},window:{setTimeout:()=>1,clearTimeout(){}},
 bridgeAuthenticated:true,bridgeProtocolVersion:9,REQUIRED_BRIDGE_PROTOCOL:9,bridgeEnglishSourceChoice:true,bridgeCourseBundleSources:true,
 taskAtSchedulePosition:(p,i)=>i===1?existing:null,availableLegacyTaskId:()=>"P268-L01",alert:x=>alerts.push(x),showView(){},submitBridgePost:p=>{posts.push(p);return true;}});
vm.runInContext(app.slice(app.indexOf("function resetCreationSourceField("),app.indexOf("function resetDriveSourceEditor("))+
 app.slice(app.indexOf("let courseSavePending=null;"),app.indexOf("\nfunction renderTermCandidates(")),ctx);
ctx.resetCreationSourceField(1,"drive");ctx.resetCreationSourceField(1,"cc");
assert(!fields["drive-source-url-1"].disabled&&!fields["cc-source-url-1"].disabled);
assert(fields["drive-source-save-1"].hidden);
fields["drive-source-url-1"].value="https://drive.google.com/file/d/abcdef123456/view";
fields["cc-source-url-1"].value="https://youtu.be/12345678901";
ctx.resetCreationSourceField(1,"drive");assert(fields["drive-source-url-1"].value);
(async()=>{
 await handler({preventDefault(){}});assert.equal(posts.length,0,"must supply playback URL");
 fields["youtube-url-1"].value="https://youtu.be/abcdefghijk";
 ctx.bridgeCourseBundleSources=false;await handler({preventDefault(){}});assert.equal(posts.length,0,"old bridge cannot drop sources");
 ctx.bridgeCourseBundleSources=true;await handler({preventDefault(){}});assert.equal(posts.length,1);
 const row=JSON.parse(posts[0].tasks_json)[0];
 assert.equal(row.url,fields["youtube-url-1"].value);assert.equal(row.cc_source_url,fields["cc-source-url-1"].value);assert.equal(row.drive_source_url,fields["drive-source-url-1"].value);
 assert.equal(row.english_source,"youtube_cc");
 existing={id:"P268-L01",url:row.url};ctx.resetCreationSourceField(1,"drive");
 assert(fields["drive-source-url-1"].disabled&&!fields["drive-source-save-1"].hidden);
 console.log("PASS new-course fields, all three bundled once, incomplete or old bridge blocked, existing edit protected");
})().catch(e=>{console.error(e);process.exitCode=1;});
