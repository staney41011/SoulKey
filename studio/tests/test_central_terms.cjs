const fs=require("node:fs"),assert=require("node:assert/strict"),vm=require("node:vm");
const app=fs.readFileSync(__dirname+"/../app-20260923-48.js","utf8");
const posts=[],alerts=[],button={textContent:"確認並學習"};
let learned=0,timer;
const ctx=vm.createContext({alert:s=>alerts.push(s),bridgeAuthenticated:false,glossarySeq:0,centralTermsLoaded:true,
  terms:[],pendingTerms:new Map(),seedTerms:[],submitBridgePost:r=>{posts.push(r);return true;},
  window:{setTimeout:f=>{timer=f;return 1;},clearTimeout(){}},
  document:{getElementById:()=>({value:""})},renderTerms(){}});
vm.runInContext(app.slice(app.indexOf("function displayCentralTerm("),app.indexOf('document.getElementById("term-search").addEventListener')),ctx);
const submit=()=>ctx.saveCentralTerm({name:"term",en:"Dao",confirm_english:true},button,()=>learned++);
assert.equal(submit(),false);assert.equal(posts.length,0);assert.equal(ctx.terms.length,0);
ctx.bridgeAuthenticated=true;assert.equal(submit(),true);assert.equal(button.disabled,true);
assert.equal(submit(),false);assert.equal(posts.length,1);
let reply={request_id:posts[0].request_id,name:"term",ok:true,term:{name:"term",en:"Dao",locked:true}};
ctx.finishCentralTerm({...reply,request_id:"old"});assert.equal(button.disabled,true);
ctx.finishCentralTerm({...reply,term:{...reply.term,locked:false}});assert.equal(learned,0);
assert.equal(submit(),true);timer();assert.equal(button.disabled,false);
ctx.finishCentralTerm({...reply,request_id:posts[1].request_id});assert.equal(learned,0);
assert.equal(submit(),true);reply.request_id=posts[2].request_id;
ctx.finishCentralTerm(reply);ctx.finishCentralTerm(reply);
assert.equal(learned,1);assert.equal(ctx.terms.length,1);assert.equal(ctx.terms[0].en,"Dao");
assert.equal(submit(),true);
ctx.bridgeAuthenticated=false;ctx.clearCentralTerms();
assert.equal(button.disabled,false);assert.equal(ctx.pendingTerms.size,0);
assert.equal(ctx.centralTermsLoaded,false);assert.equal(ctx.terms.length,0);
ctx.bridgeAuthenticated=true;
ctx.finishCentralTerm({...reply,request_id:posts[3].request_id});
assert.equal(ctx.terms.length,0);assert.equal(learned,1);
assert(!app.includes("save(STORE.terms,"));assert(!app.includes("terms_json:JSON.stringify("));
assert(!app.includes("skShareInvalidateTerms_"));
console.log("PASS central-only glossary, stale response, timeout and exact confirmation");
