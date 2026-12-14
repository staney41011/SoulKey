const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const src=fs.readFileSync(__dirname+"/NativeStudio.gs","utf8");
const props={"SOULKEY_SHARE_EPOCH_P264-L01":"r1","SOULKEY_SHARE_TERMS_EPOCH":"t1"};
const id="P264-L01",lang="en",key=(id,lang)=>"share_"+id+"_"+lang;
let exists=true,loads=0,full=0,mutate=false;
const review=l=>l==="en"?"approved_english_final":"approved_risk_based_not_full";
const hash=l=>(l==="en"?"1":"2").repeat(64);
function index(l){
 props[key(id,l)]=JSON.stringify({task_id:id,language:l,epoch:"r1|"+(l==="en"?"":"t1"),sha:hash(l),review:review(l),file:{id:"drive_file_id_"+l,name:l+".mp3",size:100,canonical_name:l+".mp3",needs_timing_review:false,url:"https://drive.google.com/file/d/drive_file_id_"+l+"/view",native_verified:true,audio_kind:"formal_aligned"}});
}
index("en");index("th");
const ctx=vm.createContext({
 readTasks_:()=>[{id,period:264,en:"完成"}],skShareModern_:()=>true,
 soulkeyNextSelectedCodes_:()=>["en","th"],skShareKey_:key,
 PropertiesService:{getScriptProperties:()=>({getProperties:()=>({...props})})},
 DriveApp:{getFileById:fileId=>{const l=fileId.slice(-2);if(mutate)props["SOULKEY_SHARE_EPOCH_P264-L01"]="r2";
 return {lang:l,isTrashed:()=>!exists,getName:()=>l+".mp3",getSize:()=>100,getUrl:()=>l};}},
 skPlaybackOwned_:f=>({task:id,lang:f.lang,sha:hash(f.lang),review:review(f.lang),tier:"formal",source_mp3_id:"source"}),
 skPlaybackFileValid_:f=>!f.isTrashed()&&f.getSize()>0,
 soulkeyStudioRecoveryRead_:()=>null,soulkeyStudioRecoveryView_:()=>null,
 soulkeyStudioNativeStatus_:()=>{full++;throw Error("full scan not expected")},
 soulkeyNextSources_:()=>{loads++;return [{task:id,segments:[{id:1,text:"source"}],folder:{}}]},
 soulkeyNextSha_:()=> "rev",skNQDraft_:()=>({draft:{segments:[{id:1,text:"target"}]}}),
 skNQTerms_:()=>[],readJsonFile_:()=>({revision_key:"rev",state:"approved_risk_based"}),
 skAudioReceipt_:()=>({status:"done"})
});
const audio=fs.readFileSync(__dirname+"/NativeAudio.gs","utf8");
vm.runInContext(audio.slice(audio.indexOf("function skShareApprovedReview_"),audio.indexOf("function skShareRead_(")),ctx);
vm.runInContext(src.slice(src.indexOf("function soulkeyStudioOverview_(")),ctx);
const quality=fs.readFileSync(__dirname+"/NativeQuality.gs","utf8");
vm.runInContext(quality.slice(quality.indexOf("function skNQFullReview_("),quality.indexOf("function skNQRisks_(")),ctx);
let v=ctx.soulkeyStudioOverview_(id);assert(v.ok);assert.equal(v.languages.filter(x=>x.share_ready).length,2);assert.equal(loads,0);assert.equal(full,0);
delete props[key(id,"th")];v=ctx.soulkeyStudioOverview_(id);assert.equal(loads,1);assert.equal(v.source_revision,"rev");assert.equal(v.languages.find(x=>x.lang==="th").audio_state,"pending_delivery_check");assert.equal(v.languages.filter(x=>x.share_ready).length,1);
index("th");exists=false;v=ctx.soulkeyStudioOverview_(id);assert.equal(v.languages.filter(x=>x.share_ready).length,0);
exists=true;mutate=true;v=ctx.soulkeyStudioOverview_(id);assert.equal(v.ok,false,"concurrent epoch change cannot be certified");
console.log("FAST_OVERVIEW_INDEX_ACTUAL_FILE_MISSING_AND_EPOCH_GUARDS_OK");
