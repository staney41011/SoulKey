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
vm.runInContext(audio.slice(audio.indexOf("function skAudioRecoveryKey_"),audio.indexOf("function soulkeyNextAudioTick(")),ctx);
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
// Reject legacy blanket learning, ambiguous choices and conflicting translations.
const termRows=[["header"],["term","","","Dao",null,null,null,null,true,"note"]];
let edits=0;
const sheet={
 getDataRange:()=>({getValues:()=>termRows.map(x=>x.slice())}),
 getRange:(r,c)=>({setValue(v){edits++;termRows[r-1][c-1]=v;},getDisplayValues:()=>[termRows[r-1].map(String)]}),
 appendRow(r){edits++;termRows.push(r);},getLastRow:()=>termRows.length,getLastColumn:()=>21
};
const terms=vm.createContext({getSheetByName_:()=>sheet,LockService:ctx.LockService,
 SpreadsheetApp:{flush(){}},PropertiesService:ctx.PropertiesService,
 Utilities:{newBlob:s=>({getBytes:()=>Buffer.from(s)})}});
for(const path of ["NativeNext","NativeQuality","NativeStudio","NativeAudio"])
 vm.runInContext(fs.readFileSync(__dirname+"/"+path+".gs","utf8"),terms);
vm.runInContext(code.slice(code.indexOf("function learnEnglishTerms_("),code.indexOf("function bridgeClientHtml_(")),terms);
store.set("SOULKEY_SHARE_TERMS_EPOCH","legacy-epoch");
const term={zh:"term",en:"Dao",confirmed:true};
assert.equal(terms.learnEnglishTerms_([{zh:"other",en:"auto"}]).length,0);
assert.equal(terms.learnEnglishTerms_([term,term])[0].ok,true);
assert.equal(terms.learnEnglishTerms_([{...term,en:"conflict"}])[0].ok,false);
assert.equal(terms.learnEnglishTerms_([term,{...term,en:"other"}])[0].error,"ambiguous_translation");
assert.equal(edits,0);assert.equal(termRows[1][3],"Dao");
const prior=terms.skNQLegacyTerms_(terms.skNQParseTerms_(termRows));
assert.equal(terms.learnEnglishTerms_([{zh:"test",en:"Practice",confirmed:true}])[0].ok,true);
assert.equal(edits,1);assert.equal(termRows.at(-1)[8],true);
assert.equal(store.get("SOULKEY_SHARE_TERMS_EPOCH"),"legacy-epoch");
assert.equal(store.get("SOULKEY_QA_LEGACY_TERMS_V154"),JSON.stringify(prior));
const result=terms.soulkeyStudioGlossaryUpsert_({name:"new",en:"Word",aliases:"alias",request_id:"abc"});
assert(result.ok&&result.request_id==="abc"&&result.term.aliases==="alias"&&!result.term.locked);
assert.equal(terms.soulkeyStudioGlossaryUpsert_({name:"new",en:"Word",confirm_english:true}).term.locked,true);
assert.equal(store.get("SOULKEY_QA_LEGACY_TERMS_V154"),JSON.stringify(prior));
assert.equal(store.get("SOULKEY_SHARE_TERMS_EPOCH"),"legacy-epoch");
console.log("PASS bounded continuation, scoped completion, confirmed glossary writes and history protection");
