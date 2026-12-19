"use strict";
const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const app=fs.readFileSync(__dirname+"/../app-20260923-48.js","utf8");
const render=app.slice(app.indexOf("function p266CopyGrace("),app.indexOf("function ttsShareLinksFailed("));
const nodes={};
for(const suffix of ["panel","text","copy","count","note","copy-state","toggle","refresh"]){
  nodes["tts-share-"+suffix]={dataset:{},value:"",setAttribute(){},focus(){},select(){this.selected=true},setSelectionRange(){}};
}
const cache={}, gets={}, errors={}, selected="P266-L01";
const store=new Map();let copied=0;
const ctx={window:{SoulKeyTTSShare:require("../tts-share-message.js"),isSecureContext:false},
  navigator:{},document:{getElementById:k=>nodes[k],execCommand:()=>{copied++;return true}},
  courseFilesCache:{},ttsShareLinksCache:cache,ttsShareLinkErrors:errors,ttsShareLoadingTask:selected,
  bridgeAuthenticated:true,bridgeEndpointValue:()=>"https://example.invalid/bridge",
  sessionStorage:{getItem:k=>store.get(k)},setTtsShareCollapsed(){},requestTtsShareLinks(){}};
vm.createContext(ctx);vm.runInContext(render,ctx);
const id="test_real_readonly_id";const url="https://drive.google.com/file/d/"+id+"/view";
const data={ok:true,central_index:true,total_files:1,task_id:selected,groups:[{key:"audio",files:[{
  id,url,viewer_verified:true,canonical_name:"es.mp3",audio_kind:"draft_unverified",native_verified:false,size:500}]}]};
const task={id:selected,period:266};
ctx.renderTtsShare(task);
assert.equal(nodes["tts-share-copy"].disabled,true);
assert.equal(nodes["tts-share-text"].hidden,true);
store.set(ctx.shareSessionKey(selected),JSON.stringify({time:Date.now(),data}));
ctx.renderTtsShare(task);
assert.equal(nodes["tts-share-text"].hidden,false);
assert.equal(nodes["tts-share-copy"].disabled,false);
assert.match(nodes["tts-share-note"].textContent,/仍可複製/);
ctx.ttsShareLoadingTask="";errors[selected]="timeout";
ctx.renderTtsShare(task);
assert.equal(nodes["tts-share-copy"].disabled,false);
assert.match(nodes["tts-share-note"].textContent,/更新未完成/);
nodes["tts-share-text"].value=nodes["tts-share-text"].value.replace(url,"https://example.invalid/unverified");
nodes["tts-share-copy"].onclick();
assert.equal(copied,1); assert.ok(nodes["tts-share-text"].value.includes(url));
assert.ok(nodes["tts-share-text"].selected);
ctx.renderTtsShare({id:"P266-L03",period:266});
assert.equal(nodes["tts-share-copy"].disabled,true);
assert.equal(nodes["tts-share-text"].value,"");
ctx.bridgeAuthenticated=false;
ctx.renderTtsShare(task);
assert.equal(nodes["tts-share-copy"].disabled,true);
console.log("P266_MOBILE_COPY_RETAINED_ON_TIMEOUT");
