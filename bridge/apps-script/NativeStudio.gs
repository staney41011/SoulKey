/**
 * SoulKey Studio P261+ authoritative read API.
 * Uses central Google Sheets + revision-checked Gemma QA + verified private TTS
 * receipts. Readonly calls must never dispatch duplicate generation.
 */
function soulkeyStudioCurrentPeriod_(){
  const rows=getSheetByName_("期數設定").getDataRange().getDisplayValues();
  let newest=0;
  rows.slice(1).forEach(function(row){
    if(String(row[2]||"").trim()!=="啟用")return;
    const match=String(row[0]||"").match(/^P(\d+)$/i);
    if(match)newest=Math.max(newest,Number(match[1]));
  });
  return {source:"soulkey-bridge",type:"period_latest",ok:newest>0,
    period:newest,production_period:soulkeyNextActivePeriod_(readTasks_()),server_time:new Date().toISOString()};
}

function soulkeyStudioTermRow_(row){
  const note=String(row[9]||"");
  const aliases=note.match(/(?:^|\n)別名：([^\n]*)/);
  return {name:String(row[0]||"").trim(),category:String(row[1]||""),
    description:String(row[2]||""),en:String(row[3]||"").trim(),
    locked:String(row[8]||"").toUpperCase()==="TRUE",note:note,
    aliases:aliases?aliases[1].trim():"",
    targets:{th:String(row[4]||""),es:String(row[5]||""),id:String(row[6]||""),vi:String(row[7]||""),km:String(row[14]||"")}};
}
function soulkeyStudioGlossaryRows_(){
  const sheet=getSheetByName_("專有名詞庫");
  return sheet.getDataRange().getDisplayValues().slice(1).map(soulkeyStudioTermRow_)
    .filter(function(x){return !!x.name;}).slice(0,800);
}
// Candidates are evidence, NOT vocabulary. Neither the ASR nor translation
// paths read this tab. A reviewer may handle them later, independently.
const SK_TERM_CANDIDATE_TAB="專有名詞候選";
const SK_TERM_CANDIDATE_HEADERS=["候選ID","建議詞","任務ID","來源版本","段落ID",
  "起始秒","原文短摘","同版出現次數","狀態","更新時間","確認標準詞"];

function skTermCandidateSheet_(create){
  const book=SpreadsheetApp.openById(CONTROL_SHEET_ID);
  let sheet=book.getSheetByName(SK_TERM_CANDIDATE_TAB);
  if(!sheet&&create){
    sheet=book.insertSheet(SK_TERM_CANDIDATE_TAB);
    sheet.getRange(1,1,1,SK_TERM_CANDIDATE_HEADERS.length).setValues([SK_TERM_CANDIDATE_HEADERS]);
    sheet.setFrozenRows(1);
  }
  if(sheet&&JSON.stringify(sheet.getRange(1,1,1,SK_TERM_CANDIDATE_HEADERS.length).getDisplayValues()[0])
      !==JSON.stringify(SK_TERM_CANDIDATE_HEADERS))throw Error("candidate_schema_conflict");
  return sheet;
}
function skTermCandidatesFromReport_(task,report,known){
  if(!report||report.task_id!==task||report.ai_polish_status!=="completed"||
     !/^[a-f0-9]{64}$/.test(String(report.source_sha256||""))||
     !Array.isArray(report.segments))return [];
  const map=new Map();
  const existing=new Set(known||[]);
  for(const seg of report.segments){
    if(!Number.isInteger(seg.id)||!Number.isFinite(seg.start)||
       typeof seg.source_text!=="string"||!Array.isArray(seg.term_candidates))continue;
    const seen=new Set();
    for(const item of seg.term_candidates){
      const term=typeof item==="string"?item.trim().normalize("NFC"):"";
      // The model can hallucinate a term; only short Chinese phrases are
      // eligible for human review. The context is the original ASR, not proof.
      if(!/^[\p{Script=Han}]{2,30}$/u.test(term)||existing.has(term)||seen.has(term))continue;
      seen.add(term);
      if(map.has(term)){map.get(term).count++;continue;}
      if(map.size>=80)continue;
      map.set(term,{term,task,revision:report.source_sha256,segment:seg.id,
         start:seg.start,context:seg.source_text.slice(0,120),count:1});
    }
  }
  return Array.from(map.values()).map(x=>Object.assign(x,{
    id:soulkeyNextSha_(JSON.stringify([x.task,x.revision,x.term]))}));
}
// Called under the native scheduler's existing lock. Failure is logged and
// does not modify transcription, Final, English handoff or publication.
function skTermCollectReport_(task,report){
  const known=soulkeyStudioGlossaryRows_().map(x=>x.name);
  const candidates=skTermCandidatesFromReport_(task,report,known);
  if(!candidates.length)return 0;
  const sheet=skTermCandidateSheet_(true);
  const ids=new Set(sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,1)
    .getDisplayValues().map(x=>x[0]):[]);
  const values=candidates.filter(x=>!ids.has(x.id)).map(x=>[x.id,x.term,x.task,x.revision,
    x.segment,x.start,soulkeyNextSheetLiteral_(x.context),x.count,"待確認",soulkeyNextNow_(),""]);
  if(values.length){
    const needed=sheet.getLastRow()+values.length-sheet.getMaxRows();
    if(needed>0)sheet.insertRowsAfter(sheet.getMaxRows(),needed);
    sheet.getRange(sheet.getLastRow()+1,1,values.length,11).setValues(values);
  }
  return values.length;
}
function skTermCandidateList_(){
  const sheet=skTermCandidateSheet_(false);
  if(!sheet||sheet.getLastRow()<2)return [];
  // Source excerpt stays in the same authenticated Studio boundary.
  return sheet.getRange(2,1,sheet.getLastRow()-1,11).getValues().filter(r=>r[8]==="待確認")
    .slice(-300).reverse().map(r=>({id:String(r[0]),term:String(r[1]),task:String(r[2]),
      segment:Number(r[4]),start:Number(r[5]),context:String(r[6]),count:Number(r[7])}));
}
function skTermCandidateIndex_(sheet,id){
  if(!sheet||!(/^[a-f0-9]{64}$/.test(id)))return 0;
  const matches=sheet.getRange(2,1,Math.max(1,sheet.getLastRow()-1),1)
    .getDisplayValues().map((r,i)=>r[0]===id?i+2:0).filter(Boolean);
  return matches.length===1?matches[0]:0;
}
function skTermCandidateDismiss_(id){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return {ok:false,error:"busy"};
  try{
    const sheet=skTermCandidateSheet_(false),index=skTermCandidateIndex_(sheet,id);
    if(!index)return {ok:false,error:"candidate_not_found"};
    const cur=sheet.getRange(index,9).getValue();
    if(cur==="忽略")return {ok:true};
    if(cur!=="待確認")return {ok:false,error:"candidate_already_reviewed"};
    sheet.getRange(index,9,1,3).setValues([["忽略",soulkeyNextNow_(),""]]);
    SpreadsheetApp.flush();
    return {ok:sheet.getRange(index,9).getValue()==="忽略"};
  }finally{lock.releaseLock();}
}
function soulkeyStudioGlossaryUpsert_(request){
  const name=String(request.name||"").trim(),en=String(request.en||"").trim();
  const category=String(request.category||"宗教術語").trim();
  const desc=String(request.description||"").trim();
  const aliases=String(request.aliases||"").trim();
  const confirm=request.confirm_english===true;
  const candidateId=String(request.candidate_id||"");
  const edit=request.edit_existing===true;
  let expected=null,targets={};
  try{expected=request.expected?JSON.parse(request.expected):null;targets=request.targets?JSON.parse(request.targets):{};}catch(_){return {source:"soulkey-bridge",type:"glossary_saved",ok:false,name,request_id:String(request.request_id||""),error:"invalid_glossary_term"};}
  const targetCols={th:5,es:6,id:7,vi:8,km:15};
  const reply={source:"soulkey-bridge",type:"glossary_saved",ok:false,name:name,
    request_id:String(request.request_id||"").slice(0,100)};
  function reject(error){return Object.assign(reply,{error:error});}
  if(!name||name.length>80||en.length>180||desc.length>500||category.length>70||
     aliases.length>300||/[\r\n]/.test(aliases)||confirm&&!en||!targets||typeof targets!=="object"||Array.isArray(targets)||
     Object.keys(targets).some(k=>!Object.prototype.hasOwnProperty.call(targetCols,k)||typeof targets[k]!=="string"||targets[k].length>180))return reject("invalid_glossary_term");
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return reject("busy");
  try{
    const sheet=getSheetByName_("專有名詞庫");
    const candidateSheet=candidateId?skTermCandidateSheet_(false):null;
    const candidateIndex=candidateId?skTermCandidateIndex_(candidateSheet,candidateId):0;
    if(candidateId&&!candidateIndex)return reject("candidate_not_found");
    if(candidateIndex){
      const state=candidateSheet.getRange(candidateIndex,9,1,3).getValues()[0];
      if(state[0]!=="待確認"&&!(state[0]==="已確認"&&state[2]===name))return reject("candidate_already_reviewed");
    }
    const rows=sheet.getDataRange().getValues(),matches=[];
    for(let i=1;i<rows.length;i++){
      if(String(rows[i][0]||"").trim()===name)matches.push(i+1);
    }
    if(matches.length>1)return reject("duplicate_glossary_term");
    let index=matches[0],mode="existing";
    const prev=soulkeyStudioTermRow_(index?rows[index-1]:[]);
    if(edit&&(!index||!expected||expected.name!==prev.name||expected.category!==prev.category||
      expected.en!==prev.en||expected.description!==prev.description||expected.aliases!==prev.aliases||
      expected.locked!==prev.locked||Object.keys(targetCols).some(k=>expected.targets?.[k]!==prev.targets[k])))
      return reject("glossary_changed_reload");
    if(!edit&&en&&prev.en&&prev.en!==en)return reject("existing_translation_conflict_requires_review");
    if(!edit&&(aliases&&prev.aliases&&aliases!==prev.aliases||desc&&prev.description&&desc!==prev.description))
      return reject("existing_metadata_conflict");
    if(!edit&&index&&Object.keys(targets).some(k=>targets[k]&&prev.targets[k]&&targets[k]!==prev.targets[k]))
      return reject("existing_translation_conflict_requires_review");
    let note=prev.note;
    if(edit){note=note.replace(/(?:^|\n)別名：[^\n]*/g,"").trim();if(aliases)note+=(note?"\n":"")+"別名："+aliases;}
    else if(aliases&&!prev.aliases)note+=(note?"\n":"")+"別名："+aliases;
    if(edit||en&&(!prev.en||confirm&&!prev.locked)||Object.keys(targets).some(k=>targets[k]))skNQPreserveLegacyTerms_(rows);
    if(index){
      const changes=[];
      if(edit&&category!==prev.category)changes.push([2,category]);
      if(edit?en!==prev.en:en&&!prev.en)changes.push([4,en]);
      if(edit?desc!==prev.description:desc&&!prev.description)changes.push([3,desc]);
      if(edit?aliases!==prev.aliases:aliases&&!prev.aliases)changes.push([10,note]);
      if(confirm&&!prev.locked)changes.push([9,true]);
      Object.keys(targets).forEach(k=>{if(edit?targets[k]!==prev.targets[k]:targets[k]&&!prev.targets[k])changes.push([targetCols[k],targets[k]]);});
      changes.forEach(function(x){
        sheet.getRange(index,x[0]).setValue(typeof x[1]==="string"?soulkeyNextSheetLiteral_(x[1]):x[1]);
      });
      if(changes.length)mode="updated";
    }else{
      const row=new Array(Math.max(sheet.getLastColumn(),21)).fill("");
      row[0]=name;row[1]=category;row[2]=desc;row[3]=en;row[8]=confirm;
      Object.keys(targets).forEach(k=>row[targetCols[k]-1]=targets[k]);
      row[9]=note||(confirm?"由人工確認詞庫":"SoulKey Studio 中央同步");
      sheet.appendRow(row.map(function(v){return typeof v==="string"?soulkeyNextSheetLiteral_(v):v;}));
      index=sheet.getLastRow();mode="created";
    }
    if(mode!=="existing")SpreadsheetApp.flush();
    const saved=soulkeyStudioTermRow_(sheet.getRange(index,1,1,Math.max(15,sheet.getLastColumn())).getDisplayValues()[0]);
    if(saved.name!==name||(edit||en)&&saved.en!==en||confirm&&!saved.locked||
       (edit||aliases)&&saved.aliases!==aliases||(edit||desc)&&saved.description!==desc||
       edit&&saved.category!==category||
       Object.keys(targets).some(k=>(edit||targets[k])&&saved.targets[k]!==targets[k]))
      return reject("glossary_write_unconfirmed");
    if(candidateIndex){
      candidateSheet.getRange(candidateIndex,9,1,3).setValues([["已確認",soulkeyNextNow_(),soulkeyNextSheetLiteral_(name)]]);
      SpreadsheetApp.flush();
      if(candidateSheet.getRange(candidateIndex,9).getValue()!=="已確認")return reject("candidate_write_unconfirmed");
    }
    return Object.assign(reply,{ok:true,mode:mode,term:saved,candidate_id:candidateId});
  }catch(e){return reject("glossary_write_unconfirmed");}
  finally{lock.releaseLock();}
}

// These artifacts are deliberately independent of the publish gate.
// A draft or preview remains downloadable even when QA/timing is blocked.
function soulkeyStudioArtifactFile_(folder,name){
  const files=folder.getFilesByName(name);
  if(!files.hasNext())return "";
  const file=files.next();
  if(file.isTrashed() || Number(file.getSize())<=0)return "";
  return file.getUrl();
}
function soulkeyStudioDraftArtifact_(lesson,lang,kind){
  const dirs=lesson.folder.getFoldersByName("AppsScript初譯-待QA");
  if(!dirs.hasNext())return {json:"",text:""};
  const folder=dirs.next(),base=lesson.task+"-"+lang+
    "-google-translate-"+kind;
  const jsonName=base+".json",files=folder.getFilesByName(jsonName);
  if(!files.hasNext())return {json:"",text:""};
  const f=files.next();
  if(f.isTrashed() || Number(f.getSize())<=0)return {json:"",text:""};
  try{
    const obj=JSON.parse(f.getBlob().getDataAsString("UTF-8"));
    if(obj.task_id!==lesson.task || obj.language!==lang)return {json:"",text:""};
    // Historical files may be accessed but must never masquerade as current.
    const current=String(obj.source_sha256||"")===
      soulkeyNextSha_(JSON.stringify(lesson.segments));
    const fileTxt=soulkeyStudioArtifactFile_(folder,base+".txt");
    return {json:f.getUrl(),text:fileTxt,current:current,
      count:Number(obj.translated_segments||obj.segments&&obj.segments.length||0),
      total:Number(obj.total_segments||lesson.segments.length)};
  }catch(e){
    Logger.log("[NATIVE-ARTIFACT] "+lang+": "+String(e).slice(0,130));
    return {json:f.getUrl(),text:"",current:false};
  }
}
function soulkeyStudioReceiptAudio_(lesson,lang,receipt){
  if(!receipt || !receipt.mp3_drive_id)return null;
  try{
    const file=DriveApp.getFileById(receipt.mp3_drive_id);
    const preview=receipt.status==="needs_review";
    const suffix=preview?".preview.mp3":".mp3";
    const name=lesson.task+"-"+lang+"-"+
      String(receipt.source_sha256||"").slice(0,16)+suffix;
    if(file.getName()!==name || file.isTrashed() ||
       Number(file.getSize())<=0)return null;
    return {url:file.getUrl(),kind:preview?"preview":"mp3"};
  }catch(_){return null;}
}

function soulkeyStudioNativeStatus_(taskId,focusLang){
  const id=String(taskId||"").trim();
  if(!/^P\d+-L\d+$/.test(id) || Number(id.match(/^P(\d+)/)[1])<261)
    return {source:"soulkey-bridge",type:"native_pipeline_status",
      ok:false,error:"not_next_period",task_id:id};
  const registered=readTasks_().find(function(x){return x.id===id;});
  if(!registered)
    return {source:"soulkey-bridge",type:"native_pipeline_status",
      ok:false,error:"task_not_registered",task_id:id};
  const selectedTexts=soulkeyNextSelectedCodes_(id,"translation");
  const selectedAudio=soulkeyNextSelectedCodes_(id,"audio");
  const source=soulkeyNextSources_(id).find(function(x){return x.task===id;});
  const common={source:"soulkey-bridge",type:"native_pipeline_status",
    ok:true,task_id:id,mode:"sheets_gemma4_independent",
    selected_text_languages:selectedTexts,
    selected_audio_languages:selectedAudio,
    semantic_review_scope:Number(registered.period)>=266?"full_semantic_review":"risk_based_not_full_semantic_review",
    english_final_ready:!!source,source_revision:source?soulkeyNextSha_(JSON.stringify(source.segments)):"",server_time:new Date().toISOString()};
  if(!source)return Object.assign(common,{
    state:"awaiting_english_final",can_publish:false,
    blockers:["英文人工定稿尚未完成或來源不符合版本條件"],
    languages:[],translation_done:0,qa_done:0,audio_done:0});
  let sheetRows=[];
  try{
    const tab=getSheetByName_("AppsScript初譯");
    if(tab.getLastRow()>1)sheetRows=tab.getRange(
      2,1,tab.getLastRow()-1,25).getDisplayValues()
      .filter(function(row){return String(row[0])===id;});
  }catch(e){
    Logger.log("[NATIVE-STUDIO] sheet progress: "+String(e).slice(0,150));
  }
  const total=source.segments.length;
  const validHash={};
  source.segments.forEach(function(seg){validHash[String(seg.id)]=seg.source_hash;});
  let terms=[];
  try{terms=skNQTerms_();}catch(e){
    return Object.assign(common,{ok:false,can_publish:false,error:"glossary_unavailable",
      blockers:["中央詞庫暫時無法讀取，請稍後重試"],languages:[]});
  }
  const results=[],blockers=[];
  const recoveryProperties=PropertiesService.getScriptProperties().getProperties();
  let translationDone=0,qaDone=0,audioDone=0;
  ["en"].concat(SK_NEXT_LANGS).forEach(function(lang,ix){
    const textSelected=lang!=="en" && selectedTexts.indexOf(lang)>=0;
    const audioSelected=selectedAudio.indexOf(lang)>=0;
    if((!textSelected && !audioSelected)||(focusLang&&focusLang!==lang))return;
    let count=lang==="en"?total:0;
    if(lang!=="en"){
      sheetRows.forEach(function(row){
        if(String(row[5])===String(validHash[String(row[1])]||"") &&
           String(row[6+SK_NEXT_LANGS.indexOf(lang)]||"").trim())count++;
      });
    }
    const item={lang:lang,translation_count:count,
      translation_total:total,translation_ready:lang==="en",
      qa_state:lang==="en"?"english_final":"pending_translation",
      qa_reviewed:0,qa_required:0,blocked_segments:[],
      audio_state:audioSelected?"pending":"not_selected",
      audio_url:"",preview_audio_url:"",preview_audio_label:"",
      classroom_copy_url:"",classroom_copy_state:"pending",
      classroom_copy_tier:"",
      draft_file_url:"",draft_text_url:"",
      qa_report_url:"",draft_file_label:"",tts_source_url:"",
      text_selected:textSelected,audio_selected:audioSelected};
    let draft=null,report=null,currentQA=false;
    if(lang!=="en"){
      try{draft=skNQDraft_(source,lang);}catch(e){
        item.qa_state="draft_revision_error";
      }
      item.translation_ready=!!draft;
      const full=soulkeyStudioDraftArtifact_(source,lang,"DRAFT");
      const partial=soulkeyStudioDraftArtifact_(source,lang,"PARTIAL");
      const artifact=draft?full:(partial.json?partial:full);
      if(artifact.json){
        item.draft_file_url=artifact.json;
        item.draft_text_url=artifact.text||"";
        item.draft_file_label=draft?"初譯草稿（未驗收）":
          (artifact.current?"部分初譯（未完成）":"歷史草稿（原文已變更）");
      }
      item.qa_report_url=soulkeyStudioArtifactFile_(source.folder,
        "sheets.qa.native."+lang+".json");
      if(draft){
        translationDone++;
        report=readJsonFile_(source.folder,"sheets.qa.native."+lang+".json");
        const review=skNQRevision_(source,lang,draft.draft,terms,report);
        const revision=review.key;
        currentQA=review.current;
        item.glossary_pinned=review.pinned;
        item.qa_state=!report?"pending_qa":
          currentQA?String(report.state||"needs_review"):"stale_qa";
        item.qa_revision=currentQA?revision:"";
        item.qa_error=currentQA?String(report.last_error||""):"";
        item.qa_models=currentQA?(report.review_models||[]):[];
        item.qa_repair_exhausted=currentQA&&Number(source.period)<266?Object.values(report.decisions||{}).filter(function(x){
          return x.grade==="C"&&Number(x.repair_attempts||0)>=4;
        }).length:0;
        if(currentQA){
          if(Number(source.period)>=266){
            item.qa_policy="modal_single_model_c_best_of_two_v1";
            item.qa_c_fallback_count=Number(report.summary&&report.summary.c_fallback_count||0);
            item.qa_job_state=String((report.modal_job||{}).state||"");
            item.qa_auto_retry_count=Object.values(report.decisions||{}).filter(function(d){return d.grade==="C";}).length;
          }
          item.qa_reviewed=Number(report.summary&&(report.summary.model_reviewed_complete||report.summary.model_reviewed_pass)||0);
          item.qa_required=Number(report.summary&&report.summary.model_review_required||0);
          item.blocked_segments=(report.summary&&report.summary.blocked_segment_ids||[]).slice(0,15);
          item.qa_issue=item.blocked_segments.map(function(sid){
            const v=(report.decisions||{})[String(sid)]||{};
            return String(v.reason||"待進一步審核").slice(0,100);
          }).slice(0,3).join("；");
          item.review_items=item.blocked_segments.slice(0,5).map(function(sid){
            const en=source.segments.find(function(x){return x.id===sid;})||{};
            const translated=draft.draft.segments.find(function(x){return x.id===sid;})||{};
            const decision=(report.decisions||{})[String(sid)]||{};
            return {id:sid,english:String(en.text||""),
              translation:String(translated.text||""),
              reason:String(decision.reason||(Number(source.period)>=266?"尚待 Modal 自動驗收":"尚待模型審核")).slice(0,200),
              grade:String(decision.grade||"pending")};
          });
        }
        if(item.qa_state==="approved_risk_based"&&Number(source.period)>=266&&!skNQReportApproved_(source,report))item.qa_state="needs_review";
        if(item.qa_state==="approved_risk_based")qaDone++;
        else if(textSelected)blockers.push(lang+": 翻譯 QA 未通過");
      }else if(textSelected)blockers.push(lang+": 初譯尚未完成");
    }
    if(audioSelected){
      item.tts_source_url=soulkeyStudioArtifactFile_(source.folder,
        "sheets.native_tts."+lang+".source.json");
      let requested=null,receipt=null;
      try{
        requested=skAudioPayload_(source,lang,terms);
        receipt=skAudioReceipt_(source,lang);
        const strictPair=Number(source.period)>=263;
        const approvedManuscript=strictPair?skAudioVerifiedSource_(source,lang,requested):"";
        item.verified_manuscript_url=approvedManuscript;
        const saved=soulkeyStudioReceiptAudio_(source,lang,receipt);
        if(saved){
          // An MP3 may be downloaded without being approved for publication.
          const same=!!requested && receipt.release_tag===requested.tag &&
            receipt.source_sha256===requested.sha;
          if(saved.kind==="preview" || !same){
            item.preview_audio_url=saved.url;
            item.preview_audio_label=same?"配音試聽檔（未驗收）":
              "舊版音檔（已過期，僅供參考）";
          }
        }
        if(!requested){
          item.audio_state="pending_source";
        }else if(receipt && receipt.release_tag===requested.tag &&
          receipt.source_sha256===requested.sha){
          item.audio_state=String(receipt.status||"pending");
          if(item.audio_state==="done" && !receipt.mp3_drive_id){
            item.audio_state="missing_or_invalid_file";
            item.audio_issue="驗收紀錄缺少正式 MP3 的 Drive 檔案 ID";
          }else if(item.audio_state==="done" && strictPair && !approvedManuscript){
            item.audio_state="pending_manuscript_verification";
            item.audio_issue="音檔已存在，但尚未核對同版本已驗收配音文稿；禁止正式分享";
            if(saved){item.preview_audio_url=saved.url;item.preview_audio_label="尚未驗證文稿版本的音檔";}
          }else if(item.audio_state==="done" && receipt.mp3_drive_id){
            // Verifying the canonical filename and nonempty actual Drive
            // object keeps stale/deleted MP3s out of the release gate.
            const f=DriveApp.getFileById(receipt.mp3_drive_id);
            const expectedName=source.task+"-"+lang+"-"+
              requested.sha.slice(0,16)+".mp3";
            if(f.getName()!==expectedName || Number(f.getSize())<=0 ||
               f.isTrashed()){
              item.audio_state="missing_or_invalid_file";
              item.audio_issue="正式音檔不存在或版本檔名不一致，需重製";
            }else{
              item.audio_url="https://drive.google.com/file/d/"+
                encodeURIComponent(receipt.mp3_drive_id)+"/view";
              item.source_mp3_bytes=Number(f.getSize());
              audioDone++;
            }
          }else if(item.audio_state==="needs_review"){
            item.audio_issue=String(receipt.issue||"Voice timing needs review; playable preview available");
          }
        }else if(receipt){
          item.audio_state="stale_audio";
        }
      }catch(e){
        item.audio_state="missing_or_invalid_file";
        item.audio_issue="Drive 音檔驗證失敗："+String(e&&e.message||e).slice(0,120);
      }
      // Classroom audio is a separate Drive copy, not part of the
      // quality/publish gate. It may lag behind without hiding the original.
      try{
        const sourceReceipt=receipt;
        const playback=skPlaybackReceipt_(source,lang);
        const current=requested;
        const semanticReady=current && (
          current.review==="approved_english_final" ||
          current.review==="approved_risk_based_not_full"||current.review==="approved_full_semantic"||current.review==="approved_modal_best_effort");
        const currentTier=sourceReceipt && sourceReceipt.status==="done" &&
          semanticReady?"formal":"unverified";
        if(playback && sourceReceipt && current &&
           (Number(source.period)<263 || (currentTier==="formal" && item.verified_manuscript_url && item.audio_state==="done")) &&
           playback.status==="copied" &&
           playback.source_mp3_id===sourceReceipt.mp3_drive_id &&
           playback.sha===current.sha &&
           playback.release_tag===current.tag &&
           playback.source_status===sourceReceipt.status &&
           playback.review===current.review &&
           playback.tier===currentTier){
          const target=DriveApp.getFileById(playback.dest_mp3_id);
          const tag=skPlaybackOwned_(target);
          if(skPlaybackFileValid_(target) &&
             tag && tag.tag===playback.release_tag &&
             (!skShareModern_(id)||(tag.task===id&&tag.lang===lang&&tag.sha===current.sha&&
             tag.review===current.review&&tag.tier==="formal"&&tag.source_mp3_id===sourceReceipt.mp3_drive_id&&
             target.getId()!==sourceReceipt.mp3_drive_id&&Number(target.getSize())===item.source_mp3_bytes&&
             (!sourceReceipt.mp3_bytes||Number(sourceReceipt.mp3_bytes)===item.source_mp3_bytes)&&
             target.getParents().hasNext()&&target.getParents().next().getId()===playback.classroom_folder_id))&&
             target.getName()===playback.dest_filename){
            item.classroom_copy_sha=current.sha;
            item.classroom_copy_review=current.review;
            item.classroom_copy_url=target.getUrl();
            item.classroom_copy_id=target.getId();
            item.classroom_copy_state="copied";
            item.classroom_copy_tier=currentTier;
          }else item.classroom_copy_state="retry";
        }else item.classroom_copy_state=playback?"stale":"pending";
      }catch(copyError){
        item.classroom_copy_state="retry";
        Logger.log("[NATIVE-STUDIO] classroom copy "+
          String(copyError&&copyError.message||copyError).slice(0,125));
      }
      if(item.audio_state!=="done")blockers.push(lang+": 正式音檔未通過");
    }
    if(typeof soulkeyStudioRecoveryRead_==="function")item.recovery=soulkeyStudioRecoveryView_(id,lang,recoveryProperties);
    const share=skShareModern_(id)?skShareReadEntry_(id,lang):null;
    item.share_ready=!!(item.audio_state==="done" && item.classroom_copy_tier==="formal" &&
      item.classroom_copy_url && (!skShareModern_(id) || (share&&share.file&&
      share.file.id===item.classroom_copy_id&&share.sha===item.classroom_copy_sha&&
      share.review===item.classroom_copy_review&&Number(share.file.size)===item.source_mp3_bytes)));
    if(skShareModern_(id)&&audioSelected&&item.audio_state==="done"&&!item.share_ready)
      blockers.push(lang+": 課堂副本或分享連結尚未通過驗證");
    results.push(item);
  });
  const release=blockers.length===0 &&
    selectedAudio.every(function(lang){
      return results.some(function(item){return item.lang===lang && item.audio_state==="done" && (!skShareModern_(id)||item.share_ready);});
    });
  return Object.assign(common,{
    state:release?"ready_risk_based":"processing_or_needs_review",
    can_publish:release,blockers:blockers,
    translation_done:translationDone,translation_required:selectedTexts.length,
    qa_done:qaDone,qa_required:selectedTexts.length,
    audio_done:audioDone,audio_required:selectedAudio.length,
    languages:results});
}

/**
 * Manual review requires a deliberate correction and matching text revision;
 * it never silently upgrades grade C, and never mutates the Sheets draft.
 */
function soulkeyStudioManualCorrection_(req){
  const taskId=String(req.task_id||"").trim();
  const lang=String(req.lang||"").trim();
  const segmentId=Number(req.segment_id);
  const corrected=String(req.corrected_text||"").trim();
  const expected=String(req.revision_key||"").trim();
  if(!/^P\d+-L\d+$/.test(taskId) || !SK_NEXT_LANGS.includes(lang) ||
     !Number.isInteger(segmentId) || corrected.length<4 ||
     corrected.length>12000 || !expected){
    return {source:"soulkey-bridge",type:"native_manual_review_result",
      ok:false,error:"invalid_manual_review_input",task_id:taskId,lang:lang};
  }
  const lock=LockService.getScriptLock();
  lock.waitLock(20000);
  try{
    const source=soulkeyNextSources_(taskId).find(function(x){return x.task===taskId;});
    if(!source)throw new Error("english_final_missing_or_stale");
    if(Number(source.period)>=266)throw new Error("modal_qa_automatic_only");
    const draft=skNQDraft_(source,lang);
    if(!draft)throw new Error("draft_missing");
    const name="sheets.qa.native."+lang+".json";
    const report=readJsonFile_(source.folder,name);
    const review=skNQRevision_(source,lang,draft.draft,skNQTerms_(),report);
    if(!review.current||review.key!==expected)
      throw new Error("qa_revision_changed_refresh_before_review");
    const audit=(report.audits||[]).find(function(x){return Number(x.id)===segmentId;});
    if(!audit || !audit.selected_for_ai || (audit.hard_errors||[]).length)
      throw new Error("segment_requires_structure_fix_not_manual_approval");
    const textSource=draft.draft.segments.find(function(x){
      return Number(x.id)===segmentId;
    });
    if(!textSource)throw new Error("segment_not_found");
    // Required fixed terminology cannot be removed by a human approval.
    const invalidLocked=(audit.glossary||[]).some(function(hit){
      return hit.locked && hit.target &&
        corrected.toLowerCase().indexOf(String(hit.target).toLowerCase())<0;
    });
    if(invalidLocked)throw new Error("locked_glossary_term_missing");
    const decisions=report.decisions||{};
    const previous=decisions[String(segmentId)]||{};
    if(Number(source.period)>=266&&!previous.review_model)throw new Error("full_qa_requires_ai_review_before_human_override");
    decisions[String(segmentId)]={
      grade:"B_verified",human_verified:true,review_model:previous.review_model||"",
      reason:"人工在 SoulKey Studio 逐段確認／修正",
      corrected_text:corrected,
      verified_at:new Date().toISOString()
    };
    report.decisions=decisions;
    report.summary=skNQSummary_(report.audits,decisions,Number(source.period)>=266);
    report.state=report.summary.state;
    report.updated_at=soulkeyNextNow_();
    report.last_error="";
    skShareInvalidate_(taskId,lang);
    writeTextFile_(source.folder,name,JSON.stringify(report,null,2),
      "application/json");
    return {source:"soulkey-bridge",type:"native_manual_review_result",
      ok:true,task_id:taskId,lang:lang,id:segmentId,
      qa_state:report.state};
  }catch(error){
    return {source:"soulkey-bridge",type:"native_manual_review_result",
      ok:false,task_id:taskId,lang:lang,id:segmentId,
      error:String(error&&error.message||error).slice(0,230)};
  }finally{lock.releaseLock();}
}


// Authenticated, task-scoped continuation. Never rerun human Finals.
// The existing per-stage locks, quota limits and revision guards remain authoritative.
function soulkeyStudioResume_(taskId){
  const id=String(taskId||"").trim();
  const reply={source:"soulkey-bridge",type:"native_pipeline_resume_result",task_id:id};
  if(!/^P\d+-L\d+$/.test(id) || Number(id.match(/^P(\d+)/)[1])<261)
    return Object.assign(reply,{ok:false,reason:"invalid_task"});
  const source=soulkeyNextSources_(id).find(function(x){return x.task===id;});
  if(!source)return Object.assign(reply,{ok:false,reason:"english_final_missing"});
  // A focused translation tick is harmless for an already-complete draft,
  // but QA and audio should be allowed to continue without a redundant tick.
  const selected=soulkeyNextSelectedCodes_(id,"translation");
  let missing=false;
  selected.forEach(function(lang){if(!skNQDraft_(source,lang))missing=true;});
  let phase,result;
  if(missing){
    phase="translation";result=soulkeyNextTick(id);
  }else{
    phase="qa";result=soulkeyNextQAOneBatch_(id,null);
    if(result.ok && !result.reviewed && !["blocked_requires_review","qa_recovery_pending_or_exhausted"].includes(result.reason)){
      phase="audio";result=soulkeyNextAudioTick(id,"");
    }
  }
  return Object.assign(reply,{ok:!!result.ok,phase:phase,
    reason:String(result.reason||result.error||""),translated:Number(result.translated||0),
    reviewed:Number(result.reviewed||0),queued:Number(result.queued||0),imported:Number(result.imported||0)});
}

// Explicit one-file recovery queue, stored only in the central control project.
// It is never inferred from a missing historical file.
function soulkeyStudioRecoveryKey_(id,lang){return "SOULKEY_RECOVERY_V1_"+id+"_"+lang;}
function soulkeyStudioRecoveryRead_(id,lang){
  const raw=PropertiesService.getScriptProperties().getProperty(soulkeyStudioRecoveryKey_(id,lang));
  try{return JSON.parse(raw||"null");}catch(_){return null;}
}
// Immutable, request-bound central inbox. Only the existing serialized
// coordinator may promote an inbox entry to a revision-validated job.
// No long-running worker lock is required to acknowledge an explicit request.
function soulkeyRecoveryInboxKey_(r){
  return "SOULKEY_RECOVERY_INBOX_V2_"+soulkeyNextSha_(JSON.stringify([r.task_id,r.lang,r.source_revision,r.request_id]));
}
function soulkeyRecoveryRequest_(req){
  return {task_id:String(req.task_id||""),lang:String(req.lang||""),
    source_revision:String(req.source_revision||""),request_id:String(req.request_id||"")};
}
function soulkeyRecoveryValid_(r){
  return /^P\d+-L\d+$/.test(r.task_id)&&SK_AUDIO_LANGUAGES.includes(r.lang)&&
    /^[a-f0-9]{64}$/i.test(r.source_revision)&&/^[a-zA-Z0-9_-]{16,90}$/.test(r.request_id);
}
function soulkeyRecoveryReceipt_(req){
  const r=soulkeyRecoveryRequest_(req),reply=Object.assign({source:"soulkey-bridge",type:"native_recovery_receipt"},r);
  if(!soulkeyRecoveryValid_(r))return Object.assign(reply,{ok:false,reason:"invalid_recovery_request"});
  const p=PropertiesService.getScriptProperties(),key=soulkeyRecoveryInboxKey_(r);
  const raw=p.getProperty(key);
  if(!raw)return Object.assign(reply,{ok:true,receipt_state:"not_found"});
  const record=JSON.parse(raw);
  const outcome=JSON.parse(p.getProperty(key+"_RESULT")||"null");
  const job=soulkeyStudioRecoveryRead_(r.task_id,r.lang);
  return Object.assign(reply,{ok:true,receipt_state:outcome?outcome.state:"received",
    received_at:record.received_at,reason:outcome?outcome.reason:"",
    job:job&&job.source_revision===r.source_revision?job:null});
}
function soulkeyRecoverySubmit_(req){
  const r=soulkeyRecoveryRequest_(req),reply=Object.assign({source:"soulkey-bridge",type:"native_recovery_result"},r);
  if(!soulkeyRecoveryValid_(r))return Object.assign(reply,{ok:false,reason:"invalid_recovery_request"});
  const p=PropertiesService.getScriptProperties(),key=soulkeyRecoveryInboxKey_(r);
  try{
    if(p.getProperty(key))return Object.assign(soulkeyRecoveryReceipt_(r),{type:"native_recovery_result"});
    if(p.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return Object.assign(reply,{ok:false,reason:"native_next_not_enabled"});
    // Verify the central Sheet is reachable and the lane is actually selected.
    // The full source revision and delivery proofs are checked on promotion.
    const row=readTasks_().find(function(t){return t.id===r.task_id;});
    if(!row||row.en!=="完成"||!soulkeyNextSelectedCodes_(r.task_id,"audio").includes(r.lang))
      return Object.assign(reply,{ok:false,reason:"source_changed_or_language_not_selected"});
    const record=Object.assign({},r,{received_at:new Date().toISOString()});
    p.setProperty(key,JSON.stringify(record));
    // Read back the exact identity, not an optimistic browser flag.
    const saved=JSON.parse(p.getProperty(key)||"null");
    if(!saved||saved.request_id!==r.request_id||saved.source_revision!==r.source_revision)
      return Object.assign(reply,{ok:false,reason:"receipt_unconfirmed"});
    return Object.assign(soulkeyRecoveryReceipt_(r),{type:"native_recovery_result"});
  }catch(e){return Object.assign(reply,{ok:false,reason:"receipt_unconfirmed"});}
}
function soulkeyRecoveryInboxTick_(){
  const p=PropertiesService.getScriptProperties(),all=p.getProperties();
  const entries=Object.keys(all).filter(function(k){
    return k.indexOf("SOULKEY_RECOVERY_INBOX_V2_")===0&&!k.endsWith("_RESULT")&&!all[k+"_RESULT"];
  }).map(function(k){try{return {key:k,request:JSON.parse(all[k])};}catch(_){return null;}})
    .filter(Boolean).sort(function(a,b){return String(a.request.received_at).localeCompare(String(b.request.received_at));});
  if(!entries.length)return null;
  const e=entries[0],r=e.request;
  if(!soulkeyRecoveryValid_(r)||soulkeyRecoveryInboxKey_(r)!==e.key)return {ok:false,reason:"invalid_inbox_record"};
  // The ordinary registration function holds the global lock, validates source
  // and checks existing work. A busy worker cannot cause loss of the inbox.
  const result=soulkeyStudioRecoveryRegister_(r);
  if(result.reason==="busy")return {ok:false,reason:"inbox_waiting_worker_lock"};
  const outcome={state:result.ok?(result.reason==="already_delivered"?"delivered":"registered"):"rejected",
    reason:result.reason,updated_at:new Date().toISOString()};
  p.setProperty(e.key+"_RESULT",JSON.stringify(outcome));
  return {ok:!!result.ok,reason:result.reason,task:r.task_id,lang:r.lang};
}
function soulkeyStudioRecoveryView_(id,lang,properties){
  const all=properties||PropertiesService.getScriptProperties().getProperties();
  let current=null,latest=null;
  try{current=JSON.parse(all[soulkeyStudioRecoveryKey_(id,lang)]||"null");}catch(_){}
  Object.keys(all).filter(function(k){return k.indexOf("SOULKEY_RECOVERY_INBOX_V2_")===0&&!k.endsWith("_RESULT");})
    .forEach(function(k){
      try{
        const r=JSON.parse(all[k]);
        if(r.task_id!==id||r.lang!==lang)return;
        const o=JSON.parse(all[k+"_RESULT"]||"null");
        if(!latest||String(r.received_at)>String(latest.received_at))
          latest=Object.assign({},r,{receipt_state:o?o.state:"received",receipt_reason:o?o.reason:""});
      }catch(_){}
    });
  if(latest&&(!current||String(latest.received_at)>=String(current.created_at)||current.source_revision===latest.source_revision)){
    if(latest.receipt_state==="received")return Object.assign({},latest,{state:"received"});
    if(latest.receipt_state==="rejected"&&(!current||current.state!=="pending"))
      return Object.assign({},latest,{state:"rejected",reason:latest.receipt_reason});
    if(current&&current.source_revision===latest.source_revision)
      return Object.assign({},current,{request_id:latest.request_id,received_at:latest.received_at});
  }
  return current;
}
function soulkeyStudioRecoveryState_(item){
  if(!item)return "not_selected";
  if(item.share_ready)return "done";
  if(item.lang!=="en"&&!item.translation_ready)return "translation";
  if(item.lang!=="en"&&item.qa_state!=="approved_risk_based")return "qa";
  if(item.audio_state==="needs_review")return "timing_review";
  return "audio";
}
function soulkeyStudioRecoveryRegister_(req){
  const id=String(req.task_id||""),lang=String(req.lang||""),rev=String(req.source_revision||"");
  const reply={source:"soulkey-bridge",type:"native_recovery_result",task_id:id,lang:lang};
  if(!/^P\d+-L\d+$/.test(id)||!SK_AUDIO_LANGUAGES.includes(lang)||!rev)
    return Object.assign(reply,{ok:false,reason:"invalid_recovery_request"});
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return Object.assign(reply,{ok:false,reason:"busy"});
  try{
    const p=PropertiesService.getScriptProperties();
    if(p.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")
      return Object.assign(reply,{ok:false,reason:"native_next_not_enabled"});
    const status=soulkeyStudioNativeStatus_(id,lang);
    const item=(status.languages||[]).find(function(x){return x.lang===lang;});
    if(!status.ok||!status.english_final_ready||status.source_revision!==rev||!item||!item.audio_selected)
      return Object.assign(reply,{ok:false,reason:"source_changed_or_language_not_selected"});
    const existing=soulkeyStudioRecoveryRead_(id,lang);
    if(existing&&existing.source_revision===rev&&existing.state==="pending")
      return Object.assign(reply,{ok:true,reason:"already_registered",job:existing});
    const phase=soulkeyStudioRecoveryState_(item);
    if(phase==="done")return Object.assign(reply,{ok:true,reason:"already_delivered"});
    const job={task_id:id,lang:lang,source_revision:rev,phase:phase,
      state:"pending",request_id:String(req.request_id||""),created_at:new Date().toISOString(),updated_at:new Date().toISOString(),
      due_ms:0,attempts:0};
    p.setProperty(soulkeyStudioRecoveryKey_(id,lang),JSON.stringify(job));
    return Object.assign(reply,{ok:true,reason:"registered",job:job});
  }finally{lock.releaseLock();}
}
function soulkeyStudioRecoveryTick_(){
  const p=PropertiesService.getScriptProperties(),all=p.getProperties();
  const jobs=Object.keys(all).filter(function(k){return k.indexOf("SOULKEY_RECOVERY_V1_")===0;})
    .map(function(k){try{return JSON.parse(all[k]);}catch(_){return null;}})
    .filter(function(j){return j&&j.state==="pending"&&Number(j.due_ms||0)<=Date.now();})
    .sort(function(a,b){return String(a.updated_at).localeCompare(String(b.updated_at));});
  if(!jobs.length)return null;
  const j=jobs[0],key=soulkeyStudioRecoveryKey_(j.task_id,j.lang);
  let result={ok:false,reason:"unprocessed"};
  try{
    const status=soulkeyStudioNativeStatus_(j.task_id,j.lang);
    const item=(status.languages||[]).find(function(x){return x.lang===j.lang;});
    if(!status.ok||!status.english_final_ready||status.source_revision!==j.source_revision||
       !item||!item.audio_selected){
      j.state="blocked";j.reason="source_changed_or_language_not_selected";
    }else{
      j.phase=soulkeyStudioRecoveryState_(item);
      if(j.phase==="done"){j.state="done";j.reason="verified_delivery";result={ok:true};}
      else if(j.phase==="timing_review"){j.state="blocked";j.reason="audio_timing_requires_review";}
      else{
        result=j.phase==="translation"?soulkeyNextTick(j.task_id,j.lang,j.source_revision):
          j.phase==="qa"?soulkeyNextQAOneBatch_(j.task_id,j.lang,j.source_revision):
          soulkeyNextAudioTick(j.task_id,j.lang,j.source_revision);
        j.reason=String(result.reason||result.error||"").slice(0,180);
        if(["blocked_requires_review","source_revision_changed","source_rows_changed_requires_normal_sync"].includes(j.reason))j.state="blocked";
        j.attempts=Number(j.attempts||0)+1;
        // Bounded central retries only. An explicit re-registration can resume a blocked lane.
        if(j.attempts>=72){j.state="blocked";j.reason="recovery_retry_limit";}
      }
    }
  }catch(e){j.reason=String(e&&e.message||e).slice(0,180);j.attempts=Number(j.attempts||0)+1;
    if(j.attempts>=72||j.reason==="source_rows_changed_requires_normal_sync")j.state="blocked";}
  j.updated_at=new Date().toISOString();
  // Older, explicitly draft-only courses cannot pass formal QA while that
  // exception is in effect. Preserve the request without polling each minute.
  const historicalDraft=j.reason==="p266_draft_audio_sprint"&&
    Number(all.SOULKEY_ACTIVE_PRODUCTION_PERIOD)>266&&/^P266-L/.test(j.task_id);
  j.due_ms=Date.now()+(historicalDraft?6*3600000:result.ok?60000:300000);
  // Only replace the exact registered revision; never clobber a newer request.
  const current=soulkeyStudioRecoveryRead_(j.task_id,j.lang);
  if(current&&current.created_at===j.created_at&&current.source_revision===j.source_revision)
    p.setProperty(key,JSON.stringify(j));
  return {ok:result.ok,task:j.task_id,lang:j.lang,phase:j.phase,state:j.state,reason:j.reason};
}

function soulkeyStudioActivatePeriod_(req){
  const period=Number(req.period),expected=Number(req.expected_period);
  const reply={source:"soulkey-bridge",type:"native_period_activation_result",period:period};
  if(!Number.isInteger(period)||period<264||!Number.isInteger(expected))
    return Object.assign(reply,{ok:false,reason:"invalid_period"});
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return Object.assign(reply,{ok:false,reason:"busy"});
  try{
    const rows=readTasks_(),current=soulkeyNextActivePeriod_(rows);
    if(expected!==current||period<current||!rows.some(function(t){return Number(t.period)===period;}))
      return Object.assign(reply,{ok:false,reason:"period_changed_or_not_registered",production_period:current});
    PropertiesService.getScriptProperties().setProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD",String(period));
    return Object.assign(reply,{ok:true,production_period:period});
  }finally{lock.releaseLock();}
}

// Dashboard-only read: avoid re-running full per-language draft/QA/audio
// verification for each already-published file. The central index is written
// only after the formal source + playback proof passes. Validate the current
// epoch AND the actual published Drive object; a missing index is never a pass.
// Recovery registration still uses the full strict NativeStatus check.
function soulkeyStudioOverview_(taskId){
  const id=String(taskId||"").trim();
  const base={source:"soulkey-bridge",type:"native_overview_status",task_id:id,server_time:new Date().toISOString()};
  if(!/^P\d+-L\d+$/.test(id)||Number(id.match(/^P(\d+)/)[1])<261)
    return Object.assign(base,{ok:false,error:"invalid_task"});
  const registered=readTasks_().find(function(t){return t.id===id;});
  if(!registered)return Object.assign(base,{ok:false,error:"task_not_registered"});
  if(!skShareModern_(id)){
    const detail=soulkeyStudioNativeStatus_(id);
    return Object.assign(detail,base);
  }
  const selected=soulkeyNextSelectedCodes_(id,"audio");
  const items=[],missing=[];
  const properties=PropertiesService.getScriptProperties().getProperties();
  const epoch=String(properties["SOULKEY_SHARE_EPOCH_"+id]||"");
  const termsEpoch=String(properties["SOULKEY_SHARE_TERMS_EPOCH"]||"");
  function indexItem(lang){
    try{
      const r=skShareReadEntry_(id,lang,properties);
      if(!r)return null;
      const f=DriveApp.getFileById(r.file.id),meta=skPlaybackOwned_(f);
      if(!skPlaybackFileValid_(f)||!meta||meta.task!==id||meta.lang!==lang||
         meta.sha!==r.sha||meta.review!==r.review||meta.tier!=="formal"||!meta.source_mp3_id||
         (lang!=="en"&&Number(registered.period)>=266&&!["approved_full_semantic","approved_modal_best_effort"].includes(meta.review))||
         f.getName()!==r.file.name||Number(f.getSize())!==Number(r.file.size))return null;
      return {lang:lang,audio_selected:true,translation_ready:true,
        qa_state:lang==="en"?"english_final":"approved_risk_based",
        qa_best_effort:meta.review==="approved_modal_best_effort",
        audio_state:"done",classroom_copy_state:"copied",classroom_copy_tier:"formal",
        classroom_copy_url:f.getUrl(),share_ready:true,
        recovery:soulkeyStudioRecoveryView_(id,lang,properties)};
    }catch(e){return null;}
  }
  // Central plan + final stage are read before accepting the index.
  // The full source hash is needed only if a lane is eligible for recovery.
  const ready=String(registered.en||"")==="完成";
  if(!ready)return Object.assign(base,{ok:true,selected_audio_languages:selected,
    english_final_ready:false,source_revision:"",languages:[]});
  selected.forEach(function(lang){
    const item=indexItem(lang);
    if(item)items.push(item);else missing.push(lang);
  });
  function unchanged(){
    const p=PropertiesService.getScriptProperties().getProperties();
    if(String(p["SOULKEY_SHARE_EPOCH_"+id]||"")!==epoch||
       String(p["SOULKEY_SHARE_TERMS_EPOCH"]||"")!==termsEpoch)return false;
    return items.filter(function(i){return i.share_ready;}).every(function(i){
      return p[skShareKey_(id,i.lang)]===properties[skShareKey_(id,i.lang)];
    });
  }
  if(!missing.length)return unchanged()?Object.assign(base,{ok:true,selected_audio_languages:selected,
    english_final_ready:true,source_revision:"",languages:items}):Object.assign(base,{ok:false,error:"source_or_index_changed_retry"});
  const source=soulkeyNextSources_(id).find(function(x){return x.task===id;});
  if(!source)return Object.assign(base,{ok:false,error:"english_source_unavailable"});
  const revision=soulkeyNextSha_(JSON.stringify(source.segments));
  let terms=null;
  missing.forEach(function(lang){
    const item={lang:lang,audio_selected:true,translation_ready:lang==="en",
      qa_state:lang==="en"?"english_final":"pending_translation",audio_state:"pending_source",
      classroom_copy_state:"pending",share_ready:false,recovery:soulkeyStudioRecoveryView_(id,lang,properties)};
    try{
      if(lang!=="en"){
        const draft=skNQDraft_(source,lang);
        item.translation_ready=!!draft;
        if(draft){
          if(terms===null)terms=skNQTerms_();
          const report=readJsonFile_(source.folder,"sheets.qa.native."+lang+".json");
          const matched=skNQRevision_(source,lang,draft.draft,terms,report).current;
          item.qa_state=!report?"pending_qa":matched?String(report.state||"needs_review"):"stale_qa";
          if(matched){
            if(item.qa_state==="approved_risk_based"&&Number(source.period)>=266&&!skNQReportApproved_(source,report))item.qa_state="needs_review";
            item.qa_error=String(report.last_error||"");
            item.qa_repair_exhausted=Number(source.period)<266?Object.values(report.decisions||{}).filter(function(x){
              return x.grade==="C"&&Number(x.repair_attempts||0)>=4;
            }).length:0;
            if(Number(source.period)>=266){
              item.qa_policy="modal_single_model_c_best_of_two_v1";
            item.qa_c_fallback_count=Number(report.summary&&report.summary.c_fallback_count||0);
              item.qa_job_state=String((report.modal_job||{}).state||"");
              item.qa_auto_retry_count=Object.values(report.decisions||{}).filter(function(d){return d.grade==="C";}).length;
            }
            item.qa_reviewed=Number(report.summary&&(report.summary.model_reviewed_complete||report.summary.model_reviewed_pass)||0);
            item.qa_required=Number(report.summary&&report.summary.model_review_required||0);
          }
        }
      }
      if(lang==="en"||item.qa_state==="approved_risk_based"){
        // A receipt alone cannot certify publication. Treat it as a hint until
        // the detailed gate or the central publisher validates the actual file.
        const receipt=skAudioReceipt_(source,lang);
        item.audio_state="pending_delivery_check";
        item.audio_issue=receipt&&receipt.status==="done"?
          "已有配音紀錄，待中央核對播放副本及索引":"待中央核對配音及交付";
      }
    }catch(e){item.qa_state="draft_revision_error";item.qa_error="待中央核對："+String(e&&e.message||e).slice(0,120);}
    items.push(item);
  });
  if(!unchanged())return Object.assign(base,{ok:false,error:"source_or_index_changed_retry"});
  return Object.assign(base,{ok:true,selected_audio_languages:selected,
    english_final_ready:true,source_revision:revision,languages:items});
}

