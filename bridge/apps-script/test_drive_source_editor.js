const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const src=fs.readFileSync(__dirname+"/Code.gs","utf8");
const code=src.slice(src.indexOf("function soulkeyDriveSourceVideoId_"));
const url="https://drive.google.com/file/d/abcdefghijklmnop/view";
let rows, task, active, protectedFile, canAccess, writes;
const reset=()=>{
 rows=[["課程唯一編號","期數／堂次","YouTube 影片 ID","Google Drive 原始影片網址（貼在此欄）"],["SKC-000051","第265期 第1堂","opp0r819AMo",""]];
 task={id:"P265-L01",course_uid:"SKC-000051",period:265,lesson:"第1堂",url:"https://youtu.be/opp0r819AMo"};
 active=false;protectedFile=false;canAccess=true;writes=0;
};
reset();
const sheet={
 getDataRange:()=>({getDisplayValues:()=>rows.map(x=>x.slice())}),
 getLastRow:()=>rows.length,
 getRange:(r,c,h,w)=>({setValues:(v)=>{writes++;rows[r-1]=v[0].slice()},getDisplayValues:()=>[rows[r-1].slice()]})
};
const ctx=vm.createContext({
 LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
 readTasks_:()=>[task],
 getSheetByName_:()=>sheet,
 PropertiesService:{getScriptProperties:()=>({getProperties:()=>active?{"JOB_example":JSON.stringify({task_id:task.id,expires_at:new Date(Date.now()+60000).toISOString()})}:{}})},
 lessonFolders_:()=>({transcript:{getFilesByName:()=>({hasNext:()=>protectedFile})}}),
 DriveApp:{getFileById:()=>{if(!canAccess)throw Error("permission");return {getMimeType:()=>"video/mp4",getSize:()=>1000,isTrashed:()=>false}}},
 SpreadsheetApp:{flush(){}}
});
vm.runInContext(code,ctx);
const get=()=>ctx.soulkeyDriveSourceRequest_("drive_source_get",{task_id:task.id,request_id:"test"});
const save=(value=url,old="")=>ctx.soulkeyDriveSourceRequest_("drive_source_save",{task_id:task.id,request_id:"test",course_uid:task.course_uid,youtube_id:"opp0r819AMo",expected_url:old,drive_source_url:value});
assert.equal(get().ok,true);
assert.equal(get().url,"");
assert.equal(save().ok,true);
assert.equal(writes,1);
assert.equal(get().url,url);
assert.equal(save(url,url).ok,true);
assert.equal(writes,1);
assert.equal(save("",url).ok,true);
assert.equal(get().url,"");
reset();assert.equal(save("https://evil.example/file/d/abcdefghijklmnop/view").ok,false);assert.equal(writes,0);
reset();assert.equal(save("https://drive.google.com/drive/folders/abcdefghijklmnop").ok,false);assert.equal(writes,0);
reset();canAccess=false;assert.equal(save().error,"drive_file_access_denied");assert.equal(writes,0);
reset();active=true;assert.equal(save().error,"active_worker_present");assert.equal(writes,0);
reset();protectedFile=true;assert.equal(save().error,"existing_manuscript_protected");assert.equal(writes,0);
reset();task.asr="完成";assert.equal(save().error,"existing_manuscript_protected");assert.equal(writes,0);
reset();rows[1][3]=url;assert.equal(save("").error,"source_changed_refresh");assert.equal(writes,0);
reset();rows.push(rows[1].slice());assert.equal(get().error,"duplicate_source_registration");
assert.equal(ctx.soulkeyDriveSourceParse_("https://drive.google.com/open?id=abcdefghijklmnop").url,url);
for(const period of [266,267,999]){
 reset();task.id="P"+period+"-L03";task.period=period;task.lesson="第3堂";
 assert.equal(get().ok,true);assert.equal(save().ok,true);
 active=true;assert.equal(save("",url).error,"active_worker_present");
}
reset();task.url="https://youtu.be/GoYsxQtQwa";assert.equal(get().error,"course_identity_invalid");
console.log("native drive source editor tests passed");
