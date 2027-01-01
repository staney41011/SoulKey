"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const source=fs.readFileSync(__dirname+"/Code.gs","utf8");
const dName="原始影片來源",cName="CC字幕來源";
const dHead=["課程唯一編號","期數／堂次","YouTube 影片 ID","Google Drive 原始影片網址（貼在此欄）"];
const cHead=["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"];
let failCc=false,failDrive=false,denyDrive=false,failAppend=false,locked=false;
const events=[],markers=new Map();
function mockSheet(name,rows){
 return {rows,getDataRange:()=>({getValues:()=>rows.map(r=>r.slice()),getDisplayValues:()=>rows.map(r=>r.map(String))}),
 getLastRow:()=>rows.length,getMaxRows:()=>1000,
 getRange:(i,j,n=1,k=4)=>({
 getValues:()=>[(rows[i-1]||Array(k).fill("")).slice(j-1,j-1+k)],
 getDisplayValues:()=>[(rows[i-1]||Array(k).fill("")).slice(j-1,j-1+k).map(String)],
 setValues:([v])=>{if((name===cName&&failCc)||(name===dName&&failDrive))throw Error("registry_write_failed");rows[i-1]=Array.from(v);events.push(name);},
 clearContent:()=>{rows[i-1]=Array(4).fill("");events.push("rollback-"+name);}
 }),
 appendRow:r=>{if(failAppend)throw Error("append_failed");rows.push(Array.from(r));events.push("queue");}
 };
}
const drive=mockSheet(dName,[dHead]),cc=mockSheet(cName,[cHead]),queue=mockSheet("queue",[Array(27).fill("")]);
const ctx=vm.createContext({LockService:{getScriptLock:()=>({waitLock(){assert(!locked);locked=true;},releaseLock(){locked=false;}})},
 PropertiesService:{getScriptProperties:()=>({setProperty:(k,v)=>{assert(locked);markers.set(k,v);events.push("dispatch-marker");}})},
 SpreadsheetApp:{flush(){}},DriveApp:{getFileById:id=>{if(denyDrive)throw Error("denied");return {getMimeType:()=>"video/mp4",getSize:()=>1000,isTrashed:()=>false};}}});
vm.runInContext(source,ctx);
Object.assign(ctx,{ensureTaskIdentitySchema_:()=>queue,getSheetByName_:n=>n===dName?drive:n===cName?cc:queue,ensurePeriodStructure_(){events.push("folders");},nowText_:()=>"test"});
const course=i=>({id:"P999-L0"+i,period:999,lesson:"第"+i+"堂",url:"https://youtu.be/abcdefghijk",english_source:"youtube_cc",cc_source_url:"https://youtu.be/12345678901",drive_source_url:"https://drive.google.com/file/d/abcdef123456/view"});
assert.throws(()=>ctx.upsertTasks_([course(1),{...course(2),cc_source_url:"bad"}]),/invalid_cc_youtube_url/);
assert.equal(queue.rows.length,1);assert.equal(events.length,0);
denyDrive=true;assert.throws(()=>ctx.upsertTasks_([course(1)]),/drive_file_access_denied/);denyDrive=false;
assert.equal(queue.rows.length,1);assert.equal(markers.size,0);
failCc=true;assert.throws(()=>ctx.upsertTasks_([course(1)]),/registry_write_failed/);failCc=false;
assert.equal(queue.rows.length,1);assert.equal(drive.rows[1][0],"");assert.equal(markers.size,0);
failAppend=true;assert.throws(()=>ctx.upsertTasks_([course(1)]),/append_failed/);failAppend=false;
assert.equal(markers.size,0);assert.equal(cc.rows[1][0],"");
events.length=0;
const [saved]=ctx.upsertTasks_([course(1)]);
assert(saved.created&&saved.drive_source_configured&&saved.cc_source_configured);
const uid=queue.rows[1][20];
assert.equal(drive.rows.at(-1)[0],uid);assert.equal(cc.rows.at(-1)[0],uid);
assert.equal(drive.rows.at(-1)[2],"abcdefghijk");
assert.equal(cc.rows.at(-1)[3],"https://youtu.be/12345678901");
assert.deepEqual(events,["folders",dName,cName,"queue","dispatch-marker","dispatch-marker"]);
assert.throws(()=>ctx.upsertTasks_([course(1)]),/course_already_registered_refresh/);
assert.equal(markers.size,2);assert(markers.has("SOULKEY_AUTO_ZH_PENDING_V1_"+saved.id));assert(markers.has("SOULKEY_CC_PREFETCH_PENDING_V1_"+saved.id));
const [plain]=ctx.upsertTasks_([{...course(2),drive_source_url:"",cc_source_url:""}]);
assert(plain.created&&!plain.sources_saved);
assert.equal(queue.rows.length,3);
console.log("PASS bundled sources validate before creation, both readback before dispatch, rollback, existing protection, optional sources");
