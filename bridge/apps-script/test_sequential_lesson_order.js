const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
let registered=[{id:"P267-L02",period:267},{id:"P267-L10",period:267},{id:"P267-L01",period:267}];
const values={SOULKEY_ACTIVE_PRODUCTION_PERIOD:"267"}, props={getProperty:k=>values[k]||null,setProperty:(k,v)=>values[k]=v,getProperties:()=>({...values})};
const folder={getDataRange:()=>({getDisplayValues:()=>[]})};
let valid=true, checks=0,invalidated=[], complete=new Set();
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>props},readTasks_:()=>registered,
 getSheetByName_:()=>folder,LANGUAGE_PLAN_SHEET_NAME:"plans",
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 DriveApp:{getFileById:id=>{checks++;return {getName:()=>id+".mp3",getSize:()=>valid?1:0}}},
 skPlaybackOwned_:f=>({task:f.getName().split("/")[0],lang:"en",sha:"s",review:"approved_english_final",tier:"formal",source_mp3_id:"src"}),
 skPlaybackFileValid_:f=>f.getSize()===1,skShareInvalidate_:(id,lang)=>invalidated.push([id,lang])});
vm.runInContext(fs.readFileSync(__dirname+"/NativeNext.gs","utf8"),ctx);
ctx.soulkeyNextSha_=x=>x;
ctx.soulkeyNextDeliveryEntries_=(id)=>complete.has(id)?[{language:"en",sha:"s",epoch:"e",review:"approved_english_final",file:{id:id+"/en",size:1,name:id+"/en.mp3"}}]:null;
const sources=registered.map(x=>({task:x.id}));
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props),null);
assert.equal(ctx.soulkeyNextEnableSequential_("P266").ok,false);
assert.equal(ctx.soulkeyNextEnableSequential_("P267").reason,"sequential_enabled");
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).task,"P267-L01");
assert.equal(ctx.soulkeyNextSequentialFocus_(sources.filter(x=>x.task!=="P267-L01"),props).reason,"awaiting_earlier_english_final");
complete.add("P267-L01"); valid=false;
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).reason,"sequential_formal_file_missing");
assert.deepEqual(invalidated,[["P267-L01","en"]]);
valid=true;
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).task,"P267-L02");
const count=checks;
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).task,"P267-L02");
assert.equal(checks,count);
complete.add("P267-L02");
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).task,"P267-L10");
complete.add("P267-L10");
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).reason,"all_lessons_delivered");
complete.delete("P267-L01");
assert.equal(ctx.soulkeyNextSequentialFocus_(sources,props).task,"P267-L01");
console.log("PASS persistent lesson order, current formal proof, missing file, no skipped lesson and numeric ordering");
