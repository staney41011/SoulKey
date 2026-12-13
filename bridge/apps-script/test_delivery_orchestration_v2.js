"use strict";
const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const raw=fs.readFileSync(__dirname+"/NativeNext.gs","utf8");
const audio=fs.readFileSync(__dirname+"/NativeAudio.gs","utf8");
const code=fs.readFileSync(__dirname+"/Code.gs","utf8");
const store=new Map([["SOULKEY_NEXT_ENABLED","yes"]]);
const prop={getProperty:k=>store.get(k)||null,setProperty:(k,v)=>{store.set(k,v);return prop;},deleteProperty:k=>store.delete(k),getProperties:()=>Object.fromEntries(store)};
const lock={tryLock:()=>true,releaseLock(){}};
const triggers=[];let serial=0;
const ctx=vm.createContext({Date,JSON,Number,String,Logger:{log(){}},
  Utilities:{getUuid:()=>crypto.randomUUID()},
  PropertiesService:{getScriptProperties:()=>prop},LockService:{getScriptLock:()=>lock},
  soulkeyNextNow_:()=>new Date().toISOString(),
  soulkeyNextHeartbeat_:()=>{},
  ScriptApp:{getProjectTriggers:()=>triggers.slice(),deleteTrigger:t=>{const i=triggers.indexOf(t);if(i>=0)triggers.splice(i,1);},
    newTrigger:name=>({timeBased:()=>({after:ms=>({create:()=>{assert.equal(ms,60000);const id=String(++serial);const t={getHandlerFunction:()=>name,getUniqueId:()=>id};triggers.push(t);return t;}})})})}
});
vm.runInContext(raw.slice(raw.indexOf("function soulkeyNextWorkCount_"),raw.indexOf("function soulkeyNextInstall()")),ctx);
assert.equal(ctx.soulkeyNextWake_("english_final"),true);
assert.equal(ctx.soulkeyNextWake_("duplicate"),true);
assert.equal(triggers.length,1,"one one-shot continuation maximum");
let calls=[];
ctx.soulkeyNextTick=()=>{calls.push("translation");return {ok:true,translated:0};};
ctx.soulkeyNextQATick=()=>{calls.push("qa");return {ok:true,reviewed:0};};
ctx.soulkeyNextAudioTick=()=>{calls.push("audio");return {ok:true,queued:0,imported:1};};
ctx.soulkeyNextContinuation({triggerUid:triggers[0].getUniqueId()});
assert.deepEqual(calls,["translation","qa","audio"],"skip idle stages within bounded runtime");
assert.equal(triggers.length,1,"productive import schedules continuation");
const today=ctx.soulkeyNextNow_().slice(0,10);
triggers.splice(0);
store.set("SOULKEY_NEXT_WAKE_BUDGET",JSON.stringify({day:today,count:60}));
assert.equal(ctx.soulkeyNextWake_("limit"),false);
assert.equal(triggers.length,0,"daily continuation cap");
store.set("SOULKEY_NEXT_WAKE_BUDGET",JSON.stringify({day:today,count:1}));
store.set("SOULKEY_NEXT_COORDINATOR_RUNTIME",JSON.stringify({day:today,observed_ms:3600000}));
assert.equal(ctx.soulkeyNextWake_("runtime"),false);
store.delete("SOULKEY_NEXT_COORDINATOR_RUNTIME");
ctx.SK_AUDIO_LANGUAGES=["en","es"];
ctx.skShareModern_=()=>true;
let invoked=0,mode="busy";
ctx.soulkeyNextAudioTick=(task,lang,rev,tag)=>{
  assert.equal(task,"P999-L01");assert.equal(lang,"es");assert.equal(tag,"P999-L01-es-1234567890123456");invoked++;
  return mode==="busy"?{ok:false,reason:"busy"}:mode==="stale"?{ok:false,reason:"source_revision_changed"}:{ok:true,status:"done",imported:1,classroom_playback:"copied",share_ready:true};
};
vm.runInContext(audio.slice(audio.indexOf("function skAudioCallbackKey_"),audio.indexOf("function soulkeyNextAudioTick(")),ctx);
const tag="P999-L01-es-1234567890123456",nonce=ctx.skAudioNewCallback_("P999-L01","es",tag);
assert.equal(nonce.length,64);
assert.equal(ctx.skAudioCompletion_("P999-L02","es",tag,nonce).reason,"invalid_or_expired_callback");
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,"b".repeat(64)).reason,"invalid_or_expired_callback");
assert.equal(invoked,0);
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,nonce).reason,"busy");
mode="done";
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,nonce).share_ready,true);
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,nonce).share_ready,true);
assert.equal(invoked,2,"completed receipt replay must not import twice");
const stale=ctx.skAudioNewCallback_("P999-L01","es",tag);mode="stale";
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,stale).reason,"source_revision_changed");
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,stale).reason,"invalid_or_expired_callback");
const expired=ctx.skAudioNewCallback_("P999-L01","es",tag);
const k=ctx.skAudioCallbackKey_(expired),v=JSON.parse(store.get(k));v.expires=Date.now()-1;store.set(k,JSON.stringify(v));
assert.equal(ctx.skAudioCompletion_("P999-L01","es",tag,expired).reason,"invalid_or_expired_callback");
ctx.skAudioCallbackCleanup_(prop);assert.equal(store.has(k),false);
// Confirm an identical learned glossary term cannot invalidate other lessons.
let invalidations=0;
const termRows=[["header"],["term","","","Dao",null,null,null,null,true,"note"]];
const sheet={getDataRange:()=>({getValues:()=>termRows}),getRange:()=>({setValue(){}}),appendRow(){},getLastRow:()=>2};
const terms=vm.createContext({getSheetByName_:()=>sheet,skShareInvalidateTerms_:()=>invalidations++});
vm.runInContext(code.slice(code.indexOf("function learnEnglishTerms_("),code.indexOf("function bridgeClientHtml_(")),terms);
terms.learnEnglishTerms_([{zh:"term",en:"Dao"}]);assert.equal(invalidations,0);
terms.learnEnglishTerms_([{zh:"term",en:"Dao cultivation"}]);assert.equal(invalidations,1);
console.log("PASS bounded continuation, idle skipping, scoped completion/replay/expiry, and no-op glossary protection");
