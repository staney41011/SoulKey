const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const src=fs.readFileSync(__dirname+"/Code.gs","utf8");
const headers=["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"];
const uid="SKC-000051",id="P265-L01",video="opp0r819AMo",url="https://youtu.be/4UKZH-C0Cq4";
let task,rows,sheetExists,writes,active,protectedFile,duplicate,denyRead;
function reset(){task={id,course_uid:uid,period:265,lesson:"第1堂",url:"https://youtu.be/"+video,zh_review:"完成",asr:"完成"};rows=[headers.slice()];sheetExists=false;writes=0;active=false;protectedFile=false;duplicate=false;denyRead=false;}
reset();
const sheet={getDataRange:()=>({getDisplayValues:()=>{if(denyRead)throw Error("403");return rows.map(x=>x.slice());}}),
getLastRow:()=>rows.length,setFrozenRows(){},
getRange:(r,c,h,w)=>({setValues:v=>{writes++;rows[r-1]=v[0].slice()},getDisplayValues:()=>[rows[r-1].slice()]})};
const ctx=vm.createContext({CONTROL_SHEET_ID:"test",
 LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
 readTasks_:()=>duplicate?[task,task]:[task],
 PropertiesService:{getScriptProperties:()=>({getProperties:()=>active?{"JOB_x":JSON.stringify({task_id:id,expires_at:new Date(Date.now()+60000).toISOString()})}:{}})},
 lessonFolders_:()=>({translation:{getFilesByName:()=>({hasNext:()=>protectedFile})},source:{getFilesByName:()=>({hasNext:()=>false})}}),
 SpreadsheetApp:{openById:()=>({getSheetByName:()=>sheetExists?sheet:null,insertSheet:()=>{sheetExists=true;return sheet}}),flush(){}}
});
vm.runInContext(src.slice(src.indexOf("function soulkeyDriveSourceVideoId_")),ctx);
const get=()=>ctx.soulkeyCcSourceRequest_("cc_source_get",{task_id:id,request_id:"get"});
const save=(value=url,old="",v=video)=>ctx.soulkeyCcSourceRequest_("cc_source_save",{task_id:id,request_id:"save",course_uid:uid,youtube_id:v,expected_url:old,cc_source_url:value});
assert.equal(get().url,"");assert.equal(writes,0);
assert.equal(save(url+"?si=sample").ok,true);assert.equal(get().url,url);assert.equal(writes,2);assert.equal(task.url,"https://youtu.be/"+video);
assert.equal(save(url,url).ok,true);assert.equal(writes,2);
assert.equal(save("",url).ok,true);assert.equal(get().url,"");
reset();assert.equal(save("https://youtube.com.evil.example/watch?v=4UKZH-C0Cq4").ok,false);assert.equal(writes,0);
reset();assert.equal(save("https://www.youtube.com/watch?v=4UKZH-C0Cq4&v=opp0r819AMo").ok,false);assert.equal(writes,0);
reset();active=true;assert.equal(save().error,"active_worker_present");assert.equal(writes,0);
reset();protectedFile=true;assert.equal(save().error,"existing_english_manuscript_protected");assert.equal(writes,0);
reset();task.en="完成";assert.equal(save().error,"existing_english_manuscript_protected");assert.equal(writes,0);
reset();assert.equal(save(url,"","different").error,"source_changed_refresh");assert.equal(writes,0);
reset();duplicate=true;assert.equal(save().error,"task_not_unique");assert.equal(writes,0);
reset();sheetExists=true;denyRead=true;assert.equal(save().ok,false);assert.equal(writes,0);
reset();sheetExists=true;rows.push([uid,"第265期 第1堂","OLDVIDEO001",url]);assert.equal(get().stale,true);assert.equal(save(url,url).ok,true);assert.equal(get().stale,false);
reset();task.period=266;assert.equal(save().ok,true);assert.equal(get().url,url);
console.log("CC_SOURCE_REGISTRY_VERIFIED");
