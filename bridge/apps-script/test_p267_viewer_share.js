const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const states=new Map(),files={},copies=[],langs=["en","es","id","km","vi","th"];
let complete=false, originalWrites=0, counter=0, valid=true;
const values={},props={getProperty:k=>values[k]||null,setProperty:(k,v)=>values[k]=v,getProperties:()=>({...values})};
const id="P267-L01", entries=Object.fromEntries(langs.map(lang=>[lang,{language:lang,sha:"sha"+lang,epoch:"epoch",review:"approved",file:{id:"source"+lang,name:lang+".mp3",size:10}}]));
const f=(id,name,lang,original=false)=>({getId:()=>id,getName:()=>name,getSize:()=>10,getDescription:()=>states.get(id)?.marker||"",getSharingAccess:()=>states.get(id)?.access||"PUBLIC",getSharingPermission:()=>states.get(id)?.role||"WRITER",setDescription:v=>{if(original)originalWrites++;states.set(id,{...states.get(id),marker:v})},setSharing:(access,role)=>{if(original)originalWrites++;states.set(id,{...states.get(id),access,role})},makeCopy:(name,folder)=>{const newid="copy"+(++counter);const c=f(newid,name,lang);files[newid]=c;copies.push(c);return c},lang});
langs.forEach(l=>files["source"+l]=f("source"+l,l+".mp3",l,true));
const folder={getId:()=>"folder",getName:()=>"SoulKey P267 official viewer audio",getSharingAccess:()=>"PRIVATE",getFilesByName:name=>{const match=copies.filter(c=>c.getName()===name);let i=0;return {hasNext:()=>i<match.length,next:()=>match[i++]}}};
const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>props},LockService:{getUserLock:()=>({tryLock:()=>true,releaseLock(){}})},DriveApp:{Access:{PRIVATE:"PRIVATE",ANYONE_WITH_LINK:"PUBLIC"},Permission:{VIEW:"VIEW"},getFolderById:()=>folder,createFolder:()=>folder,getFileById:i=>files[i]},
 soulkeyNextSelectedCodes_:()=>langs,skShareReadEntry_:(task,lang)=>complete?entries[lang]:null,
 skPlaybackOwned_:file=>({task:id,lang:file.lang,sha:"sha"+file.lang,review:"approved",tier:"formal"}),
 skPlaybackFileValid_:()=>valid});
const raw=fs.readFileSync(__dirname+"/NativeAudio.gs","utf8");
vm.runInContext(raw.slice(raw.indexOf("function skPrepareP267ViewerShare_("),raw.indexOf("function skShareRepairLesson_(")),ctx);
assert.equal(ctx.skPrepareP267ViewerShare_("P267-L05").ok,false);
assert.equal(ctx.skPrepareP267ViewerShare_("P268-L01").ok,false);
assert.equal(ctx.skPrepareP267ViewerShare_("P267-L03").reason,"formal_lesson_not_complete");
assert.equal(ctx.skPrepareP267ViewerShare_("P267-L04").reason,"formal_lesson_not_complete");
assert.equal(ctx.skPrepareP267ViewerShare_(id).reason,"formal_lesson_not_complete");
assert.equal(copies.length,0);
complete=true;assert.equal(ctx.skPrepareP267ViewerShare_(id).reason,"viewer_links_ready");
assert.equal(copies.length,6);assert.equal(originalWrites,0);
assert.ok(copies.every(c=>c.getSharingPermission()==="VIEW"));
assert.equal(ctx.skPrepareP267ViewerShare_(id).reason,"viewer_links_ready");
assert.equal(copies.length,6);assert.equal(originalWrites,0);
valid=false;assert.equal(ctx.skPrepareP267ViewerShare_(id).ok,false);assert.equal(originalWrites,0);
console.log("PASS formal complete lesson viewer-only copies, idempotent retry, no original changes");
