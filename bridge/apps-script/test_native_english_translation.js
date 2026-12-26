"use strict";
const fs=require("fs"),vm=require("vm"),assert=require("assert/strict"),crypto=require("crypto");
const id="P267-L03",task={id,course_uid:"uid",url:"https://example.invalid/video",english_source:"zh_translate"};
const zh={finalized_at:"source-rev",segments:Array.from({length:70},(_,i)=>({id:i,start:i*2,end:i*2+1,text:i===22?"":"Test source "+i}))};
const props=new Map(),files={},statuses=[];let source=zh,locked=false,translations=0;
const pp={getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)};
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>pp},LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true},releaseLock(){locked=false}})},Utilities:{getUuid:()=>crypto.randomUUID()},LanguageApp:{translate:(v,src,dst)=>{assert.equal(src,"zh-TW");assert.equal(dst,"en");translations++;return v.replace("Test source","English example");}},
 readTasks_:()=>[task],lessonFolders_:()=>({transcript:"zh",translation:"tr",source:"src"}),
 readJsonFile_:(f,n)=>f==="zh"&&n==="zh-TW.final.json"?source:files[n]||null,cachedFileId_:(f,n)=>f==="zh"&&n==="zh-TW.final.json"?"source-id":files[n]?n:null,
 appendExecutionStatus_:(...r)=>statuses.push(r),nowText_:()=>"time",skNQTerms_:()=>[],
 writeTextFile_:(f,n,v)=>{assert.equal(f,"tr");files[n]=JSON.parse(v);}});
vm.runInContext(fs.readFileSync(__dirname+"/NativeNext.gs","utf8"),ctx);
Object.assign(ctx,{soulkeyNextSha_:s=>crypto.createHash("sha256").update(s).digest("hex"),soulkeyNextWake_:()=>true,soulkeyNextQuota_:()=>({props:pp,used:0})});
props.set("SOULKEY_NEXT_ENABLED","yes");
assert.equal(ctx.skNativeEnglishQueue_(id).ok,true);
assert.equal(ctx.skNativeEnglishQueue_(id).duplicate,true);
assert.equal(ctx.skNativeEnglishTick_(id).translated,64);
assert.equal(files["en.json"],undefined);
assert.equal(ctx.skNativeEnglishTick_(id).reason,"native_english_ready");
assert.equal(files["en.json"].segments.length,70);
assert.equal(statuses.at(-1)[2],"needs_review");
assert.equal(translations,69); assert.equal(files["en.json"].segments[22].text,""); assert.equal(source,zh);
assert.equal(ctx.skNativeEnglishQueue_(id).ok,false);
delete files["en.json"];
assert.ok(ctx.skNativeEnglishQueue_(id).ok);
source={...zh,finalized_at:"new-rev"};
assert.equal(ctx.skNativeEnglishTick_(id).reason,"native_english_source_changed");
assert.equal(files["en.json"],undefined);
source=zh;task.english_source="youtube_cc";
assert.equal(ctx.skNativeEnglishQueue_(id).ok,false);
task.english_source="zh_translate";
assert.equal(ctx.skNativeEnglishTranslate_("Test source and term",[{chinese:"term",english:"locked term",locked:true}],{props:pp,used:0}),"English example and locked term");
console.log("PASS native English explicit mode, exact source, checkpoints, glossary, human final, no overwrite");
