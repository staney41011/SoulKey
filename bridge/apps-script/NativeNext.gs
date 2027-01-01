/**
 * SoulKey period 261+ Google Sheets-first translation recovery.
 *
 * Runs entirely INSIDE the authorized Apps Script project via an installable
 * clock trigger, not the currently blocked public /exec webhook.
 * Never overwrites P260 or its existing official outputs.
 * Independent Gemma 4 QA and official audio remain separate stages.
 */
const SK_NEXT_SHEET_ID = "1AwPqTqZSzW7Q-gLW4J5d-28dQZwVksyDnvsxNRF2uu8";
// Physical AppsScript初譯 column order. NEVER reorder existing G:U values.
const SK_NEXT_LANGS = ["th","es","id","vi","hi","ta","ja","ko",
  "km","bn","ne","lo","my","it","pt"];
// User-configured execution priority, independent of physical sheet columns.
const SK_NEXT_PRIORITY_LANGS = ["es","id","km","vi","th","ja","ko",
  "ta","hi","bn","ne","lo","my","it","pt"];
const SK_NEXT_TAB = "AppsScript初譯";
const SK_NEXT_JOBS_TAB = "AppsScript初譯任務";
const SK_NEXT_LIMIT_PER_TICK = 85;
const SK_NEXT_MAX_MS = 190000;
const SK_NEXT_DAILY_LIMIT = 4500;
// Scheduled triggers skip abandoned historical recovery, manual focus still works.
const SK_NEXT_AUTO_MIN_PERIOD = 262;

function soulkeyNextSha_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      String(value),Utilities.Charset.UTF_8)
    .map(function(b){return ("0"+(b&255).toString(16)).slice(-2);}).join("");
}
// SpreadsheetApp.setValues interprets leading apostrophes as quote prefixes.
// Prefix text-only source/translation cells once so the literal content
// (including an initial ') survives round-trip and never invalidates again.
function soulkeyNextSheetLiteral_(value){
  const text=String(value||"");
  return /^[=+\-@']/.test(text)?"'"+text:text;
}
function soulkeyNextNow_() {
  return Utilities.formatDate(new Date(),"Asia/Taipei","yyyy-MM-dd HH:mm:ss");
}
/**
 * Installable time-driven triggers pass an EVENT OBJECT to the handler.
 * Only explicit, validated string task IDs may act as focused requests.
 * Treat all trigger event objects as "all active tasks", never as a filter.
 */
function soulkeyNextNormalizeTask_(value){
  const task=typeof value==="string"?value.trim():"";
  return /^P\d+-L\d+(?:-R\d+)?$/.test(task)?task:"";
}
function soulkeyNextHeartbeat_(stage,phase,mode,detail){
  // A small diagnostic checkpoint, no tokens / transcript content.
  try{
    PropertiesService.getScriptProperties().setProperty(
      "SOULKEY_NEXT_HEALTH_"+String(stage).toUpperCase(),
      JSON.stringify({at:soulkeyNextNow_(),phase:phase,mode:mode,
        detail:String(detail||"").slice(0,160)}));
  }catch(error){Logger.log("[NEXT-HEALTH] "+String(error).slice(0,90));}
}
function soulkeyNextHealthRead_(stage){
  try{
    const text=PropertiesService.getScriptProperties().getProperty(
      "SOULKEY_NEXT_HEALTH_"+String(stage).toUpperCase());
    return text?JSON.parse(text):null;
  }catch(error){return null;}
}

// A central language plan is authoritative. Unconfigured lessons default to
// six audio languages (English, Spanish, Indonesian, Khmer, Vietnamese, Thai)
// and five translations. Explicit saved plans may select any 16 languages.
function soulkeyNextSelectedCodes_(taskId,kind,planRows){
  const all=kind==="audio"?["en"].concat(SK_NEXT_PRIORITY_LANGS):SK_NEXT_PRIORITY_LANGS.slice();
  const plan=readLanguagePlan_(taskId,planRows);
  if(!plan.length){
    const defaults=["en","es","id","km","vi","th"];
    return all.filter(function(code){
      return defaults.indexOf(code)>=0;
    });
  }
  const picked=plan.filter(function(x){
    if(kind==="audio")return x.audio_enabled&&x.audio_source==="tts";
    return (x.transcript_enabled&&x.transcript_source==="ai")||
      (x.audio_enabled&&x.audio_source==="tts"&&x.language_code!=="en");
  }).map(function(x){return x.language_code;});
  return all.filter(function(code){return picked.indexOf(code)>=0;});
}

function soulkeyNextActivePeriod_(registered){
  const rows=registered.filter(function(t){
    return /^P\d+-L\d+(?:-R\d+)?$/.test(String(t.id||"")) &&
      Number.isFinite(Number(t.period));
  });
  const pin=Number(PropertiesService.getScriptProperties().getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD")||0);
  if(pin)return rows.some(function(t){return Number(t.period)===pin;})?pin:0;
  // Migration anchor: 2026-12-06 current period, not a moving latest-period rule.
  if(rows.some(function(t){return Number(t.period)===264;}))return 264;
  return rows.length?Math.max.apply(null,rows.map(function(t){return Number(t.period);})):0;
}
function soulkeyNextSources_(){
  // Optional task-scoped mode for the sharing panel. Avoid Drive reads for
  // dozens of unrelated lessons whenever one student opens section 06.
  const focusTask=String(arguments[0]||"").trim();
  const registered=readTasks_();
  // Scheduled work must never fall back to an old period, even if the
  // latest period has no English Final yet. Read-only and explicit manual
  // calls retain historical access.
  const scheduledOnly=arguments[1]===true && !focusTask;
  const newest=scheduledOnly?soulkeyNextActivePeriod_(registered):0;
  const tasks=registered.filter(function(t){
    return (!scheduledOnly || Number(t.period)===newest) &&
      (!focusTask || t.id===focusTask ||
      (focusTask==="P262" && /^P262-L0[1-4]$/.test(t.id))) &&
      Number(t.period)>=261 && t.en==="完成" &&
      /^P\d+-L\d+$/.test(t.id);
  }).sort(function(a,b){
    // New periods must never be starved behind unfinished older lessons.
    return Number(b.period)-Number(a.period) || a.id.localeCompare(b.id);
  }).slice(0,24);
  const sources=[];
  tasks.forEach(function(task){
    try{
      const folders=lessonFolders_(task.id);
      const enId=cachedFileId_(folders.translation,"en.final.json");
      if(!enId) return;
      const en=readJsonFile_(folders.translation,"en.final.json");
      if(!en || !Array.isArray(en.segments) || !en.segments.length)
        return;
      // P262-L02 has four independently confirmed imports from L01. Do not
      // propagate contaminated human-Final to 5 languages while awaiting the
      // signed, exact-match and fully backed-up correction.
      if(task.id==="P262-L02"){
        const wrong=["But when she was fleeing and reached Xi'an",
          "too much information on mobile phones nowadays",
          "I stood there for a long time, wondering",
          "Some are very beautiful but have unhappy class"];
        const tainted=en.segments.some(function(s){
          return wrong.some(function(part){
            return String(s.text||"").indexOf(part)>=0;
          });
        });
        if(tainted){
          Logger.log("[NEXT-SHEETS] P262-L02: quarantined_cross_lesson_en_final");
          return;
        }
      }
      const seen={};
      const segments=en.segments.map(function(x){
        const id=Number(x.id),start=Number(x.start),end=Number(x.end);
        const text=String(x.text||"").trim();
        if(!Number.isInteger(id)||seen[id]||!Number.isFinite(start)||
           !Number.isFinite(end)||end<=start||!text)
          throw new Error("invalid_en_segment:"+x.id);
        seen[id]=true;
        return {id:id,start:start,end:end,text:text,
          source_hash:soulkeyNextSha_(text)};
      });
      segments.sort(function(a,b){return a.id-b.id;});
      if(Number(task.period)>=266){
        const zh=readJsonFile_(folders.transcript,"zh-TW.final.json");
        soulkeyNextAttachChinese_(en,zh,segments);
      }
      sources.push({task:task.id,period:task.period,lesson:task.lesson,
        source_file_id:enId,folder:folders.translation,segments:segments});
    }catch(e){
      Logger.log("[NEXT-SHEETS] "+task.id+" "+String(e&&e.message||e));
    }
  });
  return sources;
}
// Include only time-aligned Chinese Final in the QA revision. Never use a
// coincidentally equal segment ID from another cut, or send Chinese to TTS.
function soulkeyNextAttachChinese_(en,zh,segments){
  if(!zh||!Array.isArray(zh.segments)||!zh.segments.length)
    throw new Error("chinese_final_missing");
  const zhAt=Date.parse(zh.finalized_at||zh.central_finalized_at||"");
  const enAt=Date.parse(en.finalized_at||en.central_finalized_at||"");
  if(!Number.isFinite(zhAt)||!Number.isFinite(enAt)||enAt<zhAt)
    throw new Error("english_final_needs_confirmation");
  const rows=zh.segments.filter(function(x){
    return Number.isFinite(Number(x.start))&&Number.isFinite(Number(x.end))&&
      Number(x.end)>Number(x.start)&&String(x.text||"").trim();
  }).sort(function(a,b){return Number(a.start)-Number(b.start);});
  if(!rows.length)throw new Error("chinese_final_invalid");
  segments.forEach(function(s){
    s.chinese_reference=rows.filter(function(x){
      return Number(x.start)<s.end&&Number(x.end)>s.start;
    }).map(function(x){return String(x.text).trim();}).join("");
    if(!s.chinese_reference)throw new Error("missing_chinese_alignment:"+s.id);
  });
}
function soulkeyNextEnsureRows_(sources,focusLang){
  const spreadsheet=SpreadsheetApp.openById(SK_NEXT_SHEET_ID);
  const tab=spreadsheet.getSheetByName(SK_NEXT_TAB);
  if(!tab) throw new Error("missing AppsScript initial translation worksheet");
  const width=25;
  const all=tab.getLastRow()>1?
    tab.getRange(2,1,tab.getLastRow()-1,width).getValues():[];
  const index={};
  all.forEach(function(r,i){
    const task=String(r[0]||""),id=Number(r[1]);
    if(/^P\d+-L\d+$/.test(task)&&Number.isInteger(id))
      index[task+":"+id]={row:i+2,data:r};
  });
  let added=0,invalidated=0;
  const append=[];
  sources.forEach(function(source){
    source.segments.forEach(function(seg){
      const key=source.task+":"+seg.id;
      const saved=index[key];
      const data=[source.task,seg.id,seg.start,seg.end,seg.text,
          seg.source_hash].concat(Array(15).fill(""),
          [0,"待Gemma QA",soulkeyNextNow_(),""]);
      if(!saved){
        append.push(data); added++;
      }else if(String(saved.data[5]||"")!==seg.source_hash ||
          String(saved.data[4]||"")!==seg.text ||
          Number(saved.data[2])!==seg.start ||
          Number(saved.data[3])!==seg.end){
        if(focusLang)throw new Error("source_rows_changed_requires_normal_sync");
        // English was edited. Only invalidate this segment's 15 languages;
        // the previously approved English revision must never be mixed in.
        const literal=data.slice();
        literal[4]=soulkeyNextSheetLiteral_(literal[4]);
        tab.getRange(saved.row,1,1,width).setValues([literal]);
        invalidated++;
      }
    });
  });
  if(append.length){
    const safe=append.map(function(data){
      const literal=data.slice();
      literal[4]=soulkeyNextSheetLiteral_(literal[4]);
      return literal;
    });
    // The initial translation tab was provisioned with only 1,000 rows.
    // Without an explicit grow, P262's four complete English Finals cannot
    // be seeded after P261's 656 existing source segments.
    const firstNewRow=tab.getLastRow()+1;
    const requiredLastRow=firstNewRow+safe.length-1;
    const availableRows=tab.getMaxRows();
    if(requiredLastRow>availableRows){
      tab.insertRowsAfter(availableRows,
        requiredLastRow-availableRows+Math.max(100,safe.length));
    }
    tab.getRange(firstNewRow,1,safe.length,width).setValues(safe);
  }
  return {added:added,invalidated:invalidated};
}
function soulkeyNextQuota_(){
  const p=PropertiesService.getScriptProperties();
  const day=Utilities.formatDate(new Date(),"Asia/Taipei","yyyy-MM-dd");
  const prev=String(p.getProperty("SOULKEY_NEXT_SHEETS_DAY")||"");
  if(prev!==day){
    p.setProperty("SOULKEY_NEXT_SHEETS_DAY",day);
    p.setProperty("SOULKEY_NEXT_SHEETS_USED","0");
  }
  return {props:p,used:Number(p.getProperty("SOULKEY_NEXT_SHEETS_USED")||0)};
}
/**
 * Save an actual Drive file even when translation is only partially complete.
 * PARTIAL is never consumed by Gemma QA or formal TTS. Completed DRAFT remains
 * the separate strictly revision-checked input used by those jobs.
 */
function soulkeyNextExport_(sources,allRows,focusLang){
  const files=[];
  let partialExports=0;
  sources.forEach(function(source){
    const lessonRows=soulkeyNextCurrentRows_(source,allRows);
    if(lessonRows.length!==source.segments.length)return;
    const byId={};
    lessonRows.forEach(function(row){byId[String(row[1])]=row;});
    let folder=null;
    const selected=soulkeyNextSelectedCodes_(source.task,"translation");
    SK_NEXT_PRIORITY_LANGS.forEach(function(lang){
      const index=SK_NEXT_LANGS.indexOf(lang);
      if(index<0 || selected.indexOf(lang)<0 || (focusLang&&lang!==focusLang))return;
      const segments=[];
      source.segments.forEach(function(seg){
        const row=byId[String(seg.id)];
        if(!row || String(row[5]||"")!==seg.source_hash)return;
        const text=String(row[6+index]||"").trim();
        if(!text)return;
        segments.push({id:seg.id,start:seg.start,end:seg.end,
          text:text,source_hash:seg.source_hash});
      });
      if(!segments.length)return;
      const complete=segments.length===source.segments.length;
      // Only six CHANGED snapshots per tick. Unchanged snapshots do not
      // consume the limit, so later languages are never starved.
      if(!folder){
        const iter=source.folder.getFoldersByName("AppsScript初譯-待QA");
        folder=iter.hasNext()?iter.next():
          source.folder.createFolder("AppsScript初譯-待QA");
      }
      const kind=complete?"DRAFT":"PARTIAL";
      const base=source.task+"-"+lang+"-google-translate-"+kind;
      const payload={
        task_id:source.task,language:lang,
        engine:typeof skNvP268DraftEngine_==="function"?skNvP268DraftEngine_(source,lang,segments):"LanguageApp.translate",
        status:complete?"pending_Gemma4_QA":"partial_unverified",
        complete:complete,unverified:true,
        translated_segments:segments.length,
        total_segments:source.segments.length,
        source:"approved English human final",
        source_file_id:source.source_file_id,
        source_sha256:soulkeyNextSha_(JSON.stringify(source.segments)),
        updated_at:soulkeyNextNow_(),
        segments:segments
      };
      const json=JSON.stringify(payload,null,2);
      const existing=folder.getFilesByName(base+".json");
      const priorFile=existing.hasNext()?existing.next():null;
      let changed=!priorFile;
      if(priorFile){
        try{
          const prior=JSON.parse(priorFile.getBlob().getDataAsString("UTF-8"));
          changed=prior.engine!==payload.engine || prior.source_file_id!==payload.source_file_id ||
            prior.source_sha256!==payload.source_sha256 ||
            JSON.stringify(prior.segments)!==JSON.stringify(segments);
        }catch(_){changed=true;}
      }
      const txtIter=folder.getFilesByName(base+".txt");
      const txtFile=txtIter.hasNext()?txtIter.next():null;
      const writeText=changed || !txtFile;
      if(!complete && writeText && partialExports>=6)return;
      if(changed){
        if(complete && typeof skShareInvalidate_==="function")skShareInvalidate_(source.task,lang);
        if(priorFile)priorFile.setContent(json);
        else folder.createFile(base+".json",json,MimeType.PLAIN_TEXT);
      }
      if(writeText){
        const text=[
          "SoulKey "+source.task+" / "+lang+" / "+kind,
          "UNVERIFIED - NOT READY FOR PUBLICATION",
          "Translated "+segments.length+"/"+source.segments.length+" segments",
          ""
        ].concat(segments.map(function(x){
          return "["+x.start.toFixed(2)+" --> "+x.end.toFixed(2)+"] "+
            x.text;
        })).join("\n");
        if(txtFile)txtFile.setContent(text);
        else folder.createFile(base+".txt",text,MimeType.PLAIN_TEXT);
      }
      if(!complete && writeText)partialExports++;
      files.push({task:source.task,lang:lang,complete:complete,
        // An unchanged DRAFT must never be re-QA'd solely by a clock tick.
        qa_new_complete:complete && changed,
        segments:segments.length});
    });
  });
  return files;
}
function soulkeyNextUpdateJobs_(sources,rows){
  const tab=SpreadsheetApp.openById(SK_NEXT_SHEET_ID)
    .getSheetByName(SK_NEXT_JOBS_TAB);
  if(!tab) return;
  const existing=tab.getLastRow()>1?
    tab.getRange(2,1,tab.getLastRow()-1,12).getValues():[];
  const index={};
  existing.forEach(function(x,i){index[String(x[0])]=i+2;});
  sources.forEach(function(s){
    const items=soulkeyNextCurrentRows_(s,rows);
    // Only selected output languages are translation work. Counting all 15
    // physical columns kept six-language lessons permanently "in progress".
    const selected=soulkeyNextSelectedCodes_(s.task,"translation");
    const langIndices=selected.map(function(code){
      return SK_NEXT_LANGS.indexOf(code);
    }).filter(function(i){return i>=0;});
    let count=0;
    items.forEach(function(r){
      langIndices.forEach(function(i){
        if(String(r[6+i]||"").trim())count++;
      });
    });
    const expected=s.segments.length*langIndices.length;
    const finished=expected>0 && count===expected;
    const delivered=(finished||!expected)&&Number(s.period)>=263&&
      soulkeyNextDeliveryEntries_(s.task,PropertiesService.getScriptProperties().getProperties())!==null;
    const row=[s.task,soulkeyNextSha_(JSON.stringify(
      s.segments.map(function(x){return [x.id,x.start,x.end,x.text];}))),
      s.segments.length,count,expected,
      delivered?"已交付":finished?"待Gemma QA":count?"翻譯中":"待翻譯",
      soulkeyNextNow_(),"",s.source_file_id,
      "full",delivered?"已交付":finished?"待QA":"翻譯中",
      "P261+ Sheets-first automatic job; not a semantic QA approval"];
    const pos=index[s.task]||tab.getLastRow()+1;
    const prior=existing[pos-2];
    if(prior&&row.every(function(v,i){return i===6||String(prior[i])===String(v);}))return;
    tab.getRange(pos,1,1,12).setValues([row]);
  });
}
// Removed segments remain in history. Ambiguous duplicate IDs cannot satisfy
// completeness by compensating for a missing current segment.
function soulkeyNextCurrentRows_(source,rows){
  const allowed=new Map(source.segments.map(function(s){return [String(s.id),s];}));
  const current=new Map();
  rows.forEach(function(row){
    if(String(row[0]||"")!==source.task)return;
    const key=String(row[1]),seg=allowed.get(key);
    if(!seg||String(row[5]||"")!==String(seg.source_hash||""))return;
    current.set(key,current.has(key)?null:row);
  });
  return Array.from(current.values()).filter(Boolean);
}
// A reversible marker-framed translation batch. If the translator drops,
// reorders, mutates or duplicates markers, discard the whole batch and use
// individual requests. No guessed segment associations are ever published.
// Owner's 2026-12-19 deadline exception: initial-draft audio only this
// week. Never changes semantic approval or affects a subsequent period.
function skP266DraftAudioSprint_(task){
  return /^P266-L(?:01|03|04)$/.test(String(task||""));
}
// Only confirmed glossary translations are eligible for an exact marker
// substitution. No guessing, aliases, partial-word match, or unresolved conflict.
// A provider that changes markers produces no usable masked result.
// Explicit one-period user exception: directly voice complete translations.
function skP267DirectAudio_(task){
  return /^P267-L0[1-4]$/.test(String(task||""))&&
    PropertiesService.getScriptProperties().getProperty("SOULKEY_P267_DIRECT_AUDIO")==="yes";
}
function skDirectAudioSprint_(task){
  return skP266DraftAudioSprint_(task)||skP267DirectAudio_(task);
}
function soulkeyEnableP267DirectAudio_(scope){
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(scope!=="P267")return {ok:false,stage:"native_sheets",reason:"invalid_period"};
  if(!lock.tryLock(5000))return {ok:false,stage:"native_sheets",reason:"busy"};
  try{
    if(soulkeyNextActivePeriod_(readTasks_())!==267)
      return {ok:false,stage:"native_sheets",reason:"period_not_active"};
    props.setProperty("SOULKEY_P267_DIRECT_AUDIO","yes");
    // No new semantic QA; existing published results remain untouched.
    props.setProperty("SOULKEY_NEXT_COORDINATOR_PHASE","audio");
    return {ok:true,stage:"native_sheets",mode:"p267_direct_audio_enable",reason:"p267_direct_audio_enabled"};
  }finally{lock.releaseLock();}
}
function skTermMaskTranslation_(source,language,terms,tag){
  const mappings=new Map();
  for(const t of terms||[]){
    const en=String(t.english||"").trim(),target=String((t.target||{})[language]||"").trim();
    if(!t.locked||en.length<3||!target)continue;
    const key=en.toLowerCase();
    if(mappings.has(key)&&mappings.get(key)!==target)mappings.set(key,null);
    else if(!mappings.has(key))mappings.set(key,target);
  }
  const keys=Array.from(mappings).filter(x=>x[1]).map(x=>x[0]).sort((a,b)=>b.length-a.length);
  if(!keys.length||String(source).includes(tag))return null;
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const patterns=keys.map(escape);
  const rx=new RegExp("(?<![\\p{L}\\p{N}])(?:"+patterns.join("|")+")(?![\\p{L}\\p{N}])","giu");
  const replacements=[];
  const text=String(source).replace(rx,hit=>{
    const target=mappings.get(hit.toLowerCase());
    if(!target)return hit;
    const marker="["+tag+String(replacements.length).padStart(4,"0")+"]";
    replacements.push({marker,target});
    return marker;
  });
  return replacements.length?{text,replacements,tag}:null;
}
function skTermRestoreTranslation_(result,masked){
  let text=String(result||"");
  for(const x of masked.replacements){
    if(text.split(x.marker).length!==2)return null;
  }
  // No provider-added or mutated opaque marker can appear in the result.
  const leftover=masked.replacements.reduce((v,x)=>v.replace(x.marker,""),text);
  if(leftover.includes(masked.tag))return null;
  for(const x of masked.replacements)text=text.replace(x.marker,()=>x.target);
  return text.trim();
}
function soulkeyNextTranslateGroup_(texts,lang){
  if(texts.length===1)return [String(LanguageApp.translate(texts[0],"en",lang)||"").trim()];
  const tag="ZXQ"+Utilities.getUuid().replace(/-/g,"").slice(0,10).toUpperCase()+"QXZ";
  if(texts.some(function(x){return String(x).indexOf(tag)>=0;}))return null;
  const marks=texts.map(function(_,i){return "["+tag+("00"+i).slice(-2)+"]";});
  const tail="["+tag+"END]";
  const body=texts.map(function(v,i){return marks[i]+"\n"+v;}).join("\n\n")+"\n"+tail;
  const translated=String(LanguageApp.translate(body,"en",lang)||"").trim();
  if(!translated.startsWith(marks[0])||!translated.endsWith(tail))return null;
  const out=[];
  for(let i=0;i<marks.length;i++){
    const start=translated.indexOf(marks[i]),end=translated.indexOf(i+1<marks.length?marks[i+1]:tail);
    if(start<0||end<=start||translated.indexOf(marks[i],start+marks[i].length)>=0)return null;
    const part=translated.slice(start+marks[i].length,end).trim();
    if(part.length<2||part.indexOf(tag)>=0)return null;
    out.push(part);
  }
  return out;
}
// Same verified marker framing as the prior sprint, while preserving locked terms.
function skTermTranslateGroup_(texts,lang,terms){
  const masked=texts.map(function(text,i){
    const tag="ZXQG"+Utilities.getUuid().replace(/-/g,"").slice(0,12).toUpperCase()+i+"QXZ";
    return skTermMaskTranslation_(text,lang,terms,tag);
  });
  const values=soulkeyNextTranslateGroup_(texts.map(function(text,i){return masked[i]?masked[i].text:text;}),lang);
  if(!values||values.length!==texts.length)return null;
  const restored=values.map(function(text,i){return masked[i]?skTermRestoreTranslation_(text,masked[i]):text;});
  return restored.every(function(text){return typeof text==="string"&&text.trim().length>=2;})?restored:null;
}
function soulkeyNextTick(focusTask,focusLang,expectedRevision){
  const tickStarted=Date.now();
  const invocationMode=typeof focusTask==="string"?"manual":"scheduled";
  focusTask=soulkeyNextNormalizeTask_(focusTask);
  soulkeyNextHeartbeat_("translation","started",invocationMode,focusTask);
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")
    return {ok:false,reason:"native_next_not_enabled"};
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000)){
    soulkeyNextHeartbeat_("translation","busy",invocationMode,focusTask);
    return {ok:false,reason:"busy"};
  }
  let completed=null;
  try{
    const start=Date.now();
    let sources=soulkeyNextSources_(focusTask,true).filter(function(item){
      return focusTask?item.task===focusTask:
        Number(item.period)>=SK_NEXT_AUTO_MIN_PERIOD;
    });
    if(!focusTask&&Number(props.getProperty("SOULKEY_NEXT_SEQUENTIAL_FROM_PERIOD")||0)>0){
      const order=soulkeyNextSequentialFocus_(sources,props);
      if(order){
        sources=sources.filter(x=>x.task===order.task);
        if(!sources.length)return {ok:true,lessons:0,translated:0,reason:order.reason};
      }
    }
    if(!sources.length)return {ok:true,lessons:0,note:"Awaiting P261+ English Final"};
    if(focusLang && (!focusTask||SK_NEXT_LANGS.indexOf(focusLang)<0))
      return {ok:false,reason:"invalid_focused_translation"};
    if(expectedRevision && (sources.length!==1 ||
       soulkeyNextSha_(JSON.stringify(sources[0].segments))!==expectedRevision))
      return {ok:false,reason:"source_revision_changed"};
    const seeded=soulkeyNextEnsureRows_(sources,focusLang);
    const active={};
    sources.forEach(function(s){active[s.task]=s;});
    const book=SpreadsheetApp.openById(SK_NEXT_SHEET_ID);
    const tab=book.getSheetByName(SK_NEXT_TAB);
    const quota=soulkeyNextQuota_();
    const rows=tab.getLastRow()>1?
      tab.getRange(2,1,tab.getLastRow()-1,25).getValues():[];
    if(sources.some(s=>Number(s.period)===268) && typeof skNvP268Mode_==="function" && skNvP268Mode_(props)!=="rollback"){
      if(sources.some(s=>Number(s.period)!==268))return {ok:false,reason:"nvidia_p268_mixed_period"};
      return skNvP268Tick_(sources,rows,tab,focusLang);
    }
    let translated=0,failed=0,requests=0;
    // Snapshot once per tick, never alter existing translated segments.
    let confirmedTerms=[];try{confirmedTerms=skNQTerms_();}catch(_){/* QA remains the exact glossary gate. */}
    // Finish one language across all segments before moving to the next.
    // Previous row-first traversal translated ~half of ALL 15 languages but
    // produced ZERO complete DRAFT files, blocking every official MP3.
    // Language-first ordering delivers verified language outputs incrementally
    // while preserving all existing translations and daily request limits.
    const selectedByTask={};
    const rowIndicesByTask={};
    sources.forEach(function(source){
      selectedByTask[source.task]=soulkeyNextSelectedCodes_(source.task,"translation");
      const known={};
      source.segments.forEach(function(seg){known[String(seg.id)]=seg;});
      rowIndicesByTask[source.task]=[];
      rows.forEach(function(row,i){
        if(String(row[0]||"")!==source.task)return;
        const original=known[String(row[1])];
        if(original && String(row[5]||"")===original.source_hash)
          rowIndicesByTask[source.task].push(i);
      });
    });
    const workItems=[];
    sources.forEach(function(source){
      const selected=selectedByTask[source.task];
      SK_NEXT_PRIORITY_LANGS.forEach(function(lang){
        const langIndex=SK_NEXT_LANGS.indexOf(lang);
        if(langIndex<0 || selected.indexOf(lang)<0 || (focusLang&&lang!==focusLang))return;
        rowIndicesByTask[source.task].forEach(function(i){
          if(!String(rows[i][6+langIndex]||"").trim())
            workItems.push({rowIndex:i,languageIndex:langIndex});
        });
      });
    });
    let batchItems=workItems;
    if(!focusTask && workItems.length){
      const pending=new Set(workItems.map(function(w){return String(rows[w.rowIndex][0]);}));
      const newest=Math.max.apply(null,sources.filter(function(x){return pending.has(x.task);}).map(function(x){return Number(x.period);}));
      const candidates=sources.filter(function(x){return Number(x.period)===newest && pending.has(x.task);})
        .map(function(x){return x.task;}).sort();
      const previous=String(quota.props.getProperty("SOULKEY_NEXT_LAST_TASK")||"");
      const chosen=newest===266&&candidates.indexOf("P266-L01")>=0?"P266-L01":
        candidates[(candidates.indexOf(previous)+1)%candidates.length];
      batchItems=workItems.filter(function(w){return String(rows[w.rowIndex][0])===chosen;});
      if(chosen)quota.props.setProperty("SOULKEY_NEXT_LAST_TASK",chosen);
    }
    const sprint=batchItems.length>0&&/^P266-L\d+$/.test(String(rows[batchItems[0].rowIndex][0]));
    const fast=batchItems.length>0&&/^P267-L0[1-4]$/.test(String(rows[batchItems[0].rowIndex][0]));
    const limit=(sprint||fast)?340:SK_NEXT_LIMIT_PER_TICK;
    const grouped={};
    for(let k=0;k<batchItems.length;k++){
      if(requests>=limit||
         quota.used>=SK_NEXT_DAILY_LIMIT||
         Date.now()-start>SK_NEXT_MAX_MS)break;
      const item=batchItems[k],i=item.rowIndex,langIndex=item.languageIndex;
      const row=rows[i],task=String(row[0]||"");
      const lang=SK_NEXT_LANGS[langIndex];
      // Source hashes were checked when workItems were assembled.
      requests++;quota.used++;
      // Reserve quota before the external request, including failed calls.
      quota.props.setProperty("SOULKEY_NEXT_SHEETS_USED",String(quota.used));
      let changed=false,issue="";
      try{
        // Within this week's sprint, translate contiguous missing segments
        // together; count each segment against the existing daily quota.
        // Markers are verified before any text is associated with a row.
        if((sprint||fast)&&!Object.prototype.hasOwnProperty.call(grouped,k)){
          const texts=[String(row[4])];let length=texts[0].length;
          for(let j=k+1;j<batchItems.length&&j<k+8&&requests+(j-k)<limit&&quota.used+(j-k)<SK_NEXT_DAILY_LIMIT;j++){
            const next=batchItems[j],r=rows[next.rowIndex];
            if(next.languageIndex!==langIndex||String(r[0])!==task||length+String(r[4]).length>2800)break;
            texts.push(String(r[4]));length+=String(r[4]).length;
          }
          if(texts.length>1){
            let values=null;try{values=fast?skTermTranslateGroup_(texts,lang,confirmedTerms):soulkeyNextTranslateGroup_(texts,lang);}catch(_){}
            if(values&&values.length===texts.length)values.forEach(function(v,j){grouped[k+j]=v;});
            else{
              texts.forEach(function(_,j){grouped[k+j]=null;});
              if(quota.used>=SK_NEXT_DAILY_LIMIT)throw new Error("translation_quota_reached");
              quota.used++;quota.props.setProperty("SOULKEY_NEXT_SHEETS_USED",String(quota.used));
            }
          }
        }
        let result=grouped[k]||"";
        if(!result&&!sprint&&confirmedTerms.length&&Number((task.match(/^P(\d+)-/)||[])[1])>=267){
          const tag="ZXQG"+Utilities.getUuid().replace(/-/g,"").slice(0,12).toUpperCase()+"QXZ";
          const masked=skTermMaskTranslation_(String(row[4]),lang,confirmedTerms,tag);
          if(masked){
            result=skTermRestoreTranslation_(LanguageApp.translate(masked.text,"en",lang),masked)||"";
            if(!result){
              // Fallback consumes a separately recorded request. End this
              // tick instead of exceeding the quota. Semantic QA still validates.
              if(quota.used>=SK_NEXT_DAILY_LIMIT)throw new Error("translation_quota_reached");
              requests++;quota.used++;quota.props.setProperty("SOULKEY_NEXT_SHEETS_USED",String(quota.used));
            }
          }
        }
        result=String(result||LanguageApp.translate(String(row[4]),"en",lang)||"").trim();
        if(result.length<2)throw new Error("empty_translation");
        row[6+langIndex]=result;
        translated++;changed=true;
      }catch(e){
        failed++;
        issue=lang+":"+String(e&&e.message||e).slice(0,140);
      }
      if(changed||issue){
        row[21]=SK_NEXT_LANGS.reduce(function(n,l,j){
          return n+(String(row[6+j]||"").trim()?1:0);
        },0);
        row[22]=Number(row[21])===selectedByTask[task].length?
          "待Gemma QA":"翻譯中";
        row[23]=soulkeyNextNow_();row[24]=issue;
        const safe=row.slice(6,25).map(function(value,k){
          return k<15 && typeof value==="string"?
            soulkeyNextSheetLiteral_(value):value;
        });
        tab.getRange(i+2,7,1,19).setValues([safe]);
      }
      if(failed>=6)break;
    }
    SpreadsheetApp.flush();
    const refreshed=tab.getLastRow()>1?
      tab.getRange(2,1,tab.getLastRow()-1,25).getValues():[];
    const exported=soulkeyNextExport_(sources,refreshed,focusLang);
    soulkeyNextUpdateJobs_(sources,refreshed);
    completed={ok:failed===0,active_lessons:sources.map(function(x){return x.task;}),
      seeded:seeded,requests:requests,translated:translated,failed:failed,
      exported_languages:exported,quota_used:quota.used};
  }catch(error){
    soulkeyNextHeartbeat_("translation","error",invocationMode,
      String(error&&error.message||error));
    throw error;
  }finally{lock.releaseLock();}
  // A complete DRAFT is now durably stored on Drive. Start native Gemma4 QA
  // after releasing the Sheets lock: QA takes its own script lock, otherwise
  // the previous implementation would silently report "busy".
  // Only changed complete revisions trigger this; scheduled QA is the retry.
  const newDrafts=(completed.exported_languages||[]).filter(function(x){
    return x.complete && x.qa_new_complete;
  });
  const qaStarts=[], started=Date.now();
  for(let i=0;i<newDrafts.length;i++){
    // Keep headroom for Google's 6-minute Apps Script runtime limit.
    if(focusLang || i>=1 || Date.now()-tickStarted>120000)break;
    const item=newDrafts[i];
    try{
      const qa=soulkeyNextQAOneBatch_(item.task,item.lang);
      qaStarts.push({task:item.task,lang:item.lang,
        ok:!!qa.ok,reviewed:Number(qa.reviewed||0),
        reason:qa.reason||qa.error||""});
      if(!qa.ok && qa.reason==="busy")break;
    }catch(e){
      qaStarts.push({task:item.task,lang:item.lang,ok:false,
        reason:String(e&&e.message||e).slice(0,150)});
      Logger.log("[NEXT-IMMEDIATE-QA] "+item.task+"/"+item.lang+": "+
        String(e&&e.message||e).slice(0,150));
    }
  }
  completed.immediate_qa=qaStarts;
  completed.immediate_qa_deferred=Math.max(0,newDrafts.length-qaStarts.length);
  soulkeyNextHeartbeat_("translation","completed",invocationMode,
    "requests="+completed.requests+",translated="+completed.translated+
    ",failed="+completed.failed);
  return completed;
}
// One scheduler, three serialized stages. Avoid three 15-minute triggers
// fighting for the same script lock at the same instant.
// Persist the next phase BEFORE running a potentially time-limited stage.
// A killed execution cannot trap the next invocation in the same phase.
// P265 postmortem: bounded, work-conserving continuation. Keep the five-minute
// watchdog; never create a second recurring scheduler or bypass stage locks.
// Owner's ordered lesson delivery mode. A later lesson may not receive NEW
// scheduled translation/QA/TTS work until every selected audio in the previous
// lesson has a current verified formal share. Exact import callbacks remain
// allowed for already-started assets. Never disable intake or human review.
function soulkeyNextSequentialFocus_(sources,props){
  const start=Number(props.getProperty("SOULKEY_NEXT_SEQUENTIAL_FROM_PERIOD")||0);
  if(!start)return null;
  const tasks=readTasks_(),period=soulkeyNextActivePeriod_(tasks);
  if(period<start)return null;
  const ordered=tasks.filter(t=>Number(t.period)===period&&/^P\d+-L\d+$/.test(String(t.id||"")))
    .sort((a,b)=>Number(a.id.split("-L")[1])-Number(b.id.split("-L")[1]));
  const snapshot=props.getProperties();
  const plans=getSheetByName_(LANGUAGE_PLAN_SHEET_NAME).getDataRange().getDisplayValues();
  const ready=new Set(sources.map(x=>x.task));
  for(const t of ordered){
    if(!ready.has(t.id))return {task:t.id,reason:"awaiting_earlier_english_final"};
    let entries=soulkeyNextDeliveryEntries_(t.id,snapshot,plans);
    if(!entries&&skP267DirectAudio_(t.id))
      entries=skP267DirectDeliveryEntries_(sources.find(x=>x.task===t.id),snapshot,plans);
    if(!entries)return {task:t.id,reason:"sequential_lesson_pending"};
    // Verify the actual formal files once per exact share/revision snapshot
    // before advancing. Old or missing files never unlock the next lesson.
    const key="SOULKEY_NEXT_SEQUENTIAL_VERIFIED_"+t.id;
    const digest=soulkeyNextSha_(JSON.stringify(entries.map(e=>[e.language,e.sha,e.epoch,e.review,e.file.id,e.file.size,e.file.name])));
    if(props.getProperty(key)!==digest){
      for(const e of entries){
        try{
          const f=DriveApp.getFileById(e.file.id),m=skPlaybackOwned_(f);
          if(!skPlaybackFileValid_(f)||!m||m.task!==t.id||m.lang!==e.language||
             m.sha!==e.sha||m.review!==e.review||m.tier!==(e.review==="not_approved"?"unverified":"formal")||!m.source_mp3_id||
             f.getName()!==e.file.name||Number(f.getSize())!==Number(e.file.size)){
            skShareInvalidate_(t.id,e.language);
            return {task:t.id,reason:"sequential_formal_file_missing"};
          }
        }catch(_){return {task:t.id,reason:"sequential_file_verification_deferred"};}
      }
      props.setProperty(key,digest);
    }
  }
  return {task:"",reason:"all_lessons_delivered"};
}
function soulkeyNextEnableSequential_(scope){
  const props=PropertiesService.getScriptProperties(),lock=LockService.getScriptLock();
  if(scope!=="P267")return {ok:false,stage:"native_sheets",reason:"invalid_period"};
  if(!lock.tryLock(5000))return {ok:false,stage:"native_sheets",reason:"busy"};
  try{
    if(soulkeyNextActivePeriod_(readTasks_())!==267)
      return {ok:false,stage:"native_sheets",reason:"period_not_active"};
    props.setProperty("SOULKEY_NEXT_SEQUENTIAL_FROM_PERIOD","267");
    return {ok:true,stage:"native_sheets",mode:"lesson_order_enable",reason:"sequential_enabled"};
  }finally{lock.releaseLock();}
}
function soulkeyNextDeliveryEntries_(id,snapshot,planRows){
  const audio=soulkeyNextSelectedCodes_(id,"audio",planRows);
  const texts=soulkeyNextSelectedCodes_(id,"translation",planRows);
  if(!audio.length||texts.some(function(l){return audio.indexOf(l)<0;}))return null;
  const entries=audio.map(function(l){return skShareReadEntry_(id,l,snapshot);});
  return entries.every(Boolean)?entries:null;
}
// Keep the task tab current between full translation sweeps. Only flip the
// two system-owned statuses on an unambiguous, fully translated job. Never
// rewrite source identities, timestamps, counts, historical rows or notes.
function soulkeyNextSyncDeliveryJobs_(active,plans,snapshot,props){
  const candidates=new Map();
  active.forEach(function(t){
    const id=t.id;
    if(!/^P\d+-L\d+$/.test(id)||t.en!=="完成")return;
    const entries=soulkeyNextDeliveryEntries_(id,snapshot,plans);
    if(!entries||candidates.has(id)){candidates.set(id,null);return;}
    candidates.set(id,{entries:entries,count:soulkeyNextSelectedCodes_(id,"translation",plans).length});
  });
  if(!Array.from(candidates.values()).some(Boolean))return 0;
  const tab=getSheetByName_(SK_NEXT_JOBS_TAB);
  const rows=tab.getDataRange().getValues(),changes=[];
  const counts=new Map();
  rows.slice(1).forEach(function(r){counts.set(r[0],(counts.get(r[0])||0)+1);});
  rows.forEach(function(row,i){
    const job=candidates.get(row[0]);
    if(!i||!job||counts.get(row[0])!==1||!row[1]||!row[8]||row[7]||
      !(Number(row[2])>0)||Number(row[3])!==Number(row[4])||
      Number(row[4])!==Number(row[2])*job.count)return;
    if(row[5]==="待Gemma QA"&&row[10]==="待QA")changes.push({row:i+1,id:row[0],values:row,job:job});
  });
  if(!changes.length)return 0;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return 0;
  try{
    const ranges=[];
    const todo=changes.filter(function(c){
      const source=soulkeyNextSources_(c.id).find(function(x){return x.task===c.id;});
      return source&&source.source_file_id===c.values[8]&&source.segments.length===Number(c.values[2])&&
        soulkeyNextSha_(JSON.stringify(source.segments.map(function(x){return [x.id,x.start,x.end,x.text];})))===c.values[1];
    });
    const latest=props.getProperties();
    if(latest.SOULKEY_ACTIVE_PRODUCTION_PERIOD!==snapshot.SOULKEY_ACTIVE_PRODUCTION_PERIOD)return 0;
    todo.forEach(function(c){
      if(!c.job.entries.every(function(e){
        const k=skShareKey_(c.id,e.language);
        return latest[k]===snapshot[k]&&!!skShareReadEntry_(c.id,e.language,latest);
      }))return;
      const row=tab.getRange(c.row,1,1,11).getValues()[0];
      if(![0,1,2,3,4,5,7,8,10].every(function(k){return row[k]===c.values[k];}))return;
      ranges.push("F"+c.row,"K"+c.row);
    });
    if(ranges.length){
      tab.getRangeList(ranges).setValue("已交付");
      SpreadsheetApp.flush();
    }
    return ranges.length/2;
  }finally{lock.releaseLock();}
}
// On a completed period, check every index and rotate one real file per tick.
// Continue the full stage rotation at least hourly, and resume immediately for
// missing/expired entries. Manual requests have priority over this fast path.
function soulkeyNextIdleCheck_(props){
  const tasks=readTasks_(),period=soulkeyNextActivePeriod_(tasks);
  if(period<263)return null;
  const active=tasks.filter(function(t){return Number(t.period)===period;});
  if(!active.length)return null;
  const plans=getSheetByName_(LANGUAGE_PLAN_SHEET_NAME).getDataRange().getDisplayValues();
  const snapshot=props.getProperties();
  if(!snapshot.SOULKEY_QA_LEGACY_TERMS_V154&&period<=265){
    const lock=LockService.getScriptLock();
    if(lock.tryLock(1000)){
      try{skNQPreserveLegacyTerms_(getSheetByName_("專有名詞庫").getDataRange().getValues());}
      catch(e){Logger.log("[QA] legacy glossary snapshot deferred");}
      finally{lock.releaseLock();}
    }
  }
  let all=[],complete=true;
  for(let i=0;i<active.length;i++){
    const t=active[i];
    const entries=t.en==="完成"&&/^P\d+-L\d+$/.test(t.id)&&soulkeyNextDeliveryEntries_(t.id,snapshot,plans);
    if(!entries)complete=false;
    else all=all.concat(entries);
  }
  if(!complete){
    if(all.length)soulkeyNextSyncDeliveryJobs_(active,plans,snapshot,props);
    return null;
  }
  const cursor="SOULKEY_NEXT_DELIVERY_CURSOR";
  const index=(Number(snapshot[cursor])||0)%all.length;
  const item=all[index],lang=item.language,id=item.task_id,key=skShareKey_(id,lang);
  props.setProperty(cursor,String((index+1)%all.length));
  try{
    const file=DriveApp.getFileById(item.file.id);
    const m=skPlaybackOwned_(file);
    if(!skPlaybackFileValid_(file)||!m||m.task!==id||m.lang!==lang||m.sha!==item.sha||
       m.review!==item.review||m.tier!=="formal"||!m.source_mp3_id||
       file.getName()!==item.file.name||Number(file.getSize())!==Number(item.file.size)){
      // Invalidate only the unchanged, positively disproved snapshot.
      const lock=LockService.getScriptLock();
      if(lock.tryLock(1000)){
        try{if(props.getProperty(key)===snapshot[key])props.deleteProperty(key);}
        finally{lock.releaseLock();}
      }
      return null;
    }
  }catch(e){return null;}
  const updated=soulkeyNextSyncDeliveryJobs_(active,plans,snapshot,props);
  return {period:period,total:all.length,checked:id+"/"+lang,updated:updated};
}
function soulkeyNextWorkCount_(r){
  return ["translated","reviewed","queued","imported","repaired"].reduce(function(n,k){return n+Math.max(0,Number(r&&r[k])||0);},0);
}
function soulkeyNextExplicitIdle_(r){
  return !!r&&r.ok===true&&["translated","reviewed","queued","imported","repaired"].some(function(k){return typeof r[k]==="number";})&&soulkeyNextWorkCount_(r)===0;
}
function soulkeyNextWake_(reason){
  if(typeof ScriptApp==="undefined")return false;
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return false;
  // Allow a completion to request one wake while Drive holds the script lock.
  const lock=LockService.getUserLock?LockService.getUserLock():LockService.getScriptLock();
  if(!lock.tryLock(1000))return false;
  try{
    const existing=ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()==="soulkeyNextContinuation";});
    const created=Number(props.getProperty("SOULKEY_NEXT_WAKE_AT")||0);
    if(existing.length&&created&&Date.now()-created<600000)return true;
    existing.forEach(function(t){ScriptApp.deleteTrigger(t);});
    const today=soulkeyNextNow_().slice(0,10);
    let budget={};try{budget=JSON.parse(props.getProperty("SOULKEY_NEXT_WAKE_BUDGET")||"{}");}catch(_){}
    if(budget.day!==today)budget={day:today,count:0};
    // Extra triggers are bounded; the existing five-minute watchdog stays active.
    if(Number(budget.count||0)>=60)return false;
    let runtime={};try{runtime=JSON.parse(props.getProperty("SOULKEY_NEXT_COORDINATOR_RUNTIME")||"{}");}catch(_){}
    // Conservative guard for extra wakeups; the baseline scheduler is unaffected.
    if(runtime.day===today&&Number(runtime.observed_ms||0)+Number(runtime.estimated_timeout_ms||0)>=60*60*1000)return false;
    ScriptApp.newTrigger("soulkeyNextContinuation").timeBased().after(60000).create();
    budget.count=Number(budget.count||0)+1;
    props.setProperty("SOULKEY_NEXT_WAKE_AT",String(Date.now()));
    props.setProperty("SOULKEY_NEXT_WAKE_REASON",String(reason||"").slice(0,60));
    props.setProperty("SOULKEY_NEXT_WAKE_BUDGET",JSON.stringify(budget));
    return true;
  }catch(e){Logger.log("[NEXT-WAKE] "+String(e&&e.message||e).slice(0,120));return false;}finally{lock.releaseLock();}
}
function soulkeyNextContinuation(e){
  const uid=String(e&&e.triggerUid||"");
  if(!uid)return {ok:false,reason:"trigger_event_required"};
  ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()==="soulkeyNextContinuation"&&t.getUniqueId()===uid;}).forEach(function(t){ScriptApp.deleteTrigger(t);});
  return soulkeyNextCoordinator();
}
function soulkeyNextCoordinator(){
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return {ok:false,reason:"disabled"};
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return {ok:false,reason:"busy"};
  const leaseKey="SOULKEY_NEXT_COORDINATOR_LEASE";
  const phaseKey="SOULKEY_NEXT_COORDINATOR_PHASE";
  const checkpointKey="SOULKEY_NEXT_COORDINATOR_CHECKPOINT";
  const runtimeKey="SOULKEY_NEXT_COORDINATOR_RUNTIME";
  const stages=["translation","qa","audio"];
  let phase,lease,started,checkpoint,wakeAfter=false;
  function read(key){
    try{return JSON.parse(props.getProperty(key)||"{}")||{};}catch(_){return {};}
  }
  function account(ms,day){
    const prior=read(runtimeKey);
    const state=prior.day===day?prior:{day:day,observed_ms:0,estimated_timeout_ms:0};
    state.observed_ms=Number(state.observed_ms||0)+ms;
    props.setProperty(runtimeKey,JSON.stringify(state));
    return state;
  }
  try{
    const until=Number(props.getProperty(leaseKey)||0);
    if(until>Date.now())return {ok:false,reason:"coordinator_busy"};
    const previous=read(checkpointKey);
    // Recover only an expired scheduler lease, never delete a live lock.
    if(previous.state==="running"){
      const runtime=account(0,previous.day||soulkeyNextNow_().slice(0,10));
      runtime.estimated_timeout_ms=Number(runtime.estimated_timeout_ms||0)+360000;
      props.setProperty(runtimeKey,JSON.stringify(runtime));
      soulkeyNextHeartbeat_(previous.phase,"interrupted","scheduled","Previous execution did not return; next stage may continue");
    }
    started=Date.now();
    lease=String(started+420000);
    phase=stages.indexOf(props.getProperty(phaseKey));
    if(phase<0)phase=0;
    // Upgrade recovery: if the legacy scheduler left a nonzero expired lease
    // without a checkpoint, rotate away from its possibly interrupted stage.
    if(until && !previous.state)phase=(phase+1)%stages.length;
    checkpoint={phase:stages[phase],state:"running",started_at:soulkeyNextNow_(),
      day:soulkeyNextNow_().slice(0,10),started_ms:started};
    props.setProperty(phaseKey,stages[(phase+1)%stages.length]);
    props.setProperty(checkpointKey,JSON.stringify(checkpoint));
    props.setProperty(leaseKey,lease);
  }finally{lock.releaseLock();}
  try{
    // Alternate explicit recovery with ordinary current-period processing.
    // A single failing manual lane must not starve the current period.
    let result=null;
    if(typeof soulkeyStudioRecoveryTick_==="function" &&
       props.getProperty("SOULKEY_RECOVERY_LAST_TURN")!=="manual"){
      if(typeof soulkeyRecoveryInboxTick_==="function")result=soulkeyRecoveryInboxTick_();
      if(!result)result=soulkeyStudioRecoveryTick_();
    }
    if(result){
      // A completed manual attempt did not run the scheduled phase. Keep it
      // for the next tick. The precommitted rotation still covers timeouts.
      props.setProperty("SOULKEY_RECOVERY_LAST_TURN","manual");
      props.setProperty(phaseKey,stages[phase]);
      checkpoint.phase="manual_recovery";
    }
    else{
      props.setProperty("SOULKEY_RECOVERY_LAST_TURN","normal");
      // Drain ready releases before expensive Drive scans, even if the formal
      // delivery index for a different period is current. Keep the next regular
      // phase intact and allow it through after two back-to-back batches.
      const turns=Number(props.getProperty("SOULKEY_AUDIO_RECOVERY_TURNS")||0);
      if(turns<2&&typeof skAudioRecoveryBatch_==="function"){
        let batch=null;
        try{batch=skAudioRecoveryBatch_();}catch(_){Logger.log("[AUDIO-RECOVERY] batch deferred");}
        if(batch){
          props.setProperty("SOULKEY_AUDIO_RECOVERY_TURNS",String(turns+1));
          props.setProperty(phaseKey,stages[phase]);
          checkpoint.phase="audio";
          checkpoint.state="returned";
          checkpoint.reason=batch.reason;
          checkpoint.attempted=batch.attempted;
          checkpoint.finished=batch.finished;
          checkpoint.pending=batch.pending_audio;
          wakeAfter=batch.wake_soon;
          return batch;
        }
      }
      if(turns)props.deleteProperty("SOULKEY_AUDIO_RECOVERY_TURNS");
      const auditKey="SOULKEY_NEXT_LAST_DELIVERY_AUDIT";
      let verified=null;
      try{verified=soulkeyNextIdleCheck_(props);}catch(e){
        // A missing/unstable snapshot always falls back to normal processing.
        verified=null;
      }
      const lastAudit=read(auditKey),age=Date.now()-Number(lastAudit.at||0);
      if(verified&&lastAudit.period===verified.period&&age>=0&&age<60*60*1000){
        props.setProperty(phaseKey,stages[phase]);
        checkpoint.phase="delivery";
        checkpoint.checked=verified.checked;
        checkpoint.entries=verified.total;
        checkpoint.jobs_updated=verified.updated;
        checkpoint.glossary_baseline_ready=!!props.getProperty("SOULKEY_QA_LEGACY_TERMS_V154");
        checkpoint.reason="delivery_index_current";
        checkpoint.state="returned";
        return {ok:true,reason:checkpoint.reason,entries:verified.total};
      }
      if(!verified&&lastAudit.at)props.deleteProperty(auditKey);
      // Skip truly idle phases only when there is ample remaining runtime.
      // Each actual processing stage retains its own execution and quota limits.
      for(let scan=0;scan<3;scan++){
        // Translation may be reached from idle audio or QA. Check for a
        // resumable English draft on that path as well as the first phase.
        if(phase===0&&typeof skAutoEnglishTick_==="function"){
          const next=skAutoEnglishTick_("");
          if(next){
            checkpoint.state=next.ok?"returned":"deferred";
            checkpoint.reason=next.reason;
            wakeAfter=!!next.queued;
            return next;
          }
        }
        result=phase===0?soulkeyNextTick():phase===1?soulkeyNextQATick():soulkeyNextAudioTick();
        if(!soulkeyNextExplicitIdle_(result)||Number(result.pending_audio||0)>0||Date.now()-started>20000||scan===2)break;
        phase=(phase+1)%stages.length;
        checkpoint.phase=stages[phase];
        props.setProperty(phaseKey,stages[(phase+1)%stages.length]);
        props.setProperty(checkpointKey,JSON.stringify(checkpoint));
      }
      const productive=soulkeyNextWorkCount_(result)>0;
      if(verified&&result&&result.ok===true&&!productive&&!result.pending_audio&&!(result.blockers||[]).length)
        props.setProperty(auditKey,JSON.stringify({period:verified.period,at:Date.now()}));
      let idlePolls=Number(props.getProperty("SOULKEY_NEXT_AUDIO_IDLE_POLLS")||0);
      if(productive){idlePolls=0;wakeAfter=true;
        if(phase===0&&result&&Array.isArray(result.active_lessons)&&result.active_lessons.some(skDirectAudioSprint_))props.setProperty(phaseKey,"audio");
      }
      else if(result&&result.ok===true&&Number(result.pending_audio||0)>0&&idlePolls<3){idlePolls++;wakeAfter=true;}
      props.setProperty("SOULKEY_NEXT_AUDIO_IDLE_POLLS",String(idlePolls));
      // Prioritize draining already published audio, without repeated dispatch.
      if(result&&Number(result.imported||0)>0&&Number(result.pending_audio||0)>0)props.setProperty(phaseKey,"audio");
    }
    checkpoint.state=result&&result.ok===false?"deferred":"returned";
    checkpoint.reason=String(result&&(result.reason||result.error||(result.last&&result.last.reason))||"").slice(0,160);
    return result;
  }catch(e){
    checkpoint.state="error";
    checkpoint.reason=String(e&&e.message||e).slice(0,160);
    soulkeyNextHeartbeat_(stages[phase],"error","scheduled",checkpoint.reason);
    throw e;
  }finally{
    if(props.getProperty(leaseKey)===lease){
      checkpoint.finished_at=soulkeyNextNow_();
      checkpoint.elapsed_ms=Date.now()-started;
      account(checkpoint.elapsed_ms,checkpoint.day);
      props.setProperty(checkpointKey,JSON.stringify(checkpoint));
      props.deleteProperty(leaseKey);
      if(wakeAfter)soulkeyNextWake_("productive");
    }
  }
}
function soulkeyNextInstall(){
  const props=PropertiesService.getScriptProperties();
  const existing=ScriptApp.getProjectTriggers();
  const coordinator=existing.filter(function(t){return t.getHandlerFunction()==="soulkeyNextCoordinator";});
  // Create before deleting old triggers so a failed install cannot stop all work.
  if(!coordinator.length)ScriptApp.newTrigger("soulkeyNextCoordinator").timeBased().everyMinutes(5).create();
  coordinator.slice(1).forEach(function(t){ScriptApp.deleteTrigger(t);});
  existing.filter(function(t){return ["soulkeyNextTick","soulkeyNextQATick","soulkeyNextAudioTick"]
    .indexOf(t.getHandlerFunction())>=0;}).forEach(function(t){ScriptApp.deleteTrigger(t);});
  props.setProperty("SOULKEY_NEXT_ENABLED","yes");
  return {ok:true,trigger:"serialized coordinator every_5_min",
    mode:"Google internal only; no public webhook",
    lessons:soulkeyNextSources_().map(function(x){return x.task;})};
}
function soulkeyNextStop(){
  PropertiesService.getScriptProperties()
    .setProperty("SOULKEY_NEXT_ENABLED","no");
  ScriptApp.getProjectTriggers().filter(function(x){
    return ["soulkeyNextTick","soulkeyNextQATick","soulkeyNextAudioTick","soulkeyNextCoordinator","soulkeyNextContinuation"]
      .indexOf(x.getHandlerFunction())>=0;
  }).forEach(function(x){ScriptApp.deleteTrigger(x);});
  return {ok:true,enabled:false};
}
function soulkeyNextStatus(sources){
  const p=PropertiesService.getScriptProperties();
  const src=sources||soulkeyNextSources_("",true);
  const rows=SpreadsheetApp.openById(SK_NEXT_SHEET_ID)
    .getSheetByName(SK_NEXT_JOBS_TAB).getDataRange().getDisplayValues();
  return {enabled:p.getProperty("SOULKEY_NEXT_ENABLED")==="yes",
    coordinator_trigger_count:ScriptApp.getProjectTriggers().filter(function(x){
      return x.getHandlerFunction()==="soulkeyNextCoordinator";
    }).length,
    coordinator_phase:p.getProperty("SOULKEY_NEXT_COORDINATOR_PHASE")||"translation",
    audio_recovery_last:(function(){try{return JSON.parse(p.getProperty("SOULKEY_AUDIO_RECOVERY_LAST")||"null");}catch(_){return null;}})(),
    continuation_pending:ScriptApp.getProjectTriggers().some(function(x){return x.getHandlerFunction()==="soulkeyNextContinuation";}),
    continuation_reason:p.getProperty("SOULKEY_NEXT_WAKE_REASON")||"",
    continuation_budget:(function(){try{return JSON.parse(p.getProperty("SOULKEY_NEXT_WAKE_BUDGET")||"null");}catch(_){return null;}})(),
    coordinator_checkpoint:(function(){try{return JSON.parse(p.getProperty("SOULKEY_NEXT_COORDINATOR_CHECKPOINT")||"null");}catch(_){return null;}})(),
    coordinator_runtime:(function(){try{return JSON.parse(p.getProperty("SOULKEY_NEXT_COORDINATOR_RUNTIME")||"null");}catch(_){return null;}})(),
    translation_request_usage:{day:p.getProperty("SOULKEY_NEXT_SHEETS_DAY")||"",used:Number(p.getProperty("SOULKEY_NEXT_SHEETS_USED")||0),limit:SK_NEXT_DAILY_LIMIT},
    trigger_count:ScriptApp.getProjectTriggers().filter(function(x){
      return x.getHandlerFunction()==="soulkeyNextTick";
    }).length,
    qa_trigger_count:ScriptApp.getProjectTriggers().filter(function(x){
      return x.getHandlerFunction()==="soulkeyNextQATick";
    }).length,
    audio_trigger_count:ScriptApp.getProjectTriggers().filter(function(x){
      return x.getHandlerFunction()==="soulkeyNextAudioTick";
    }).length,
    registered_lessons:src.map(function(x){return x.task;}),
    health:{
      translation:soulkeyNextHealthRead_("translation"),
      qa:soulkeyNextHealthRead_("qa"),
      audio:soulkeyNextHealthRead_("audio")
    },
    jobs:rows.slice(1).filter(function(x){
      return /^P\d+-L\d+$/.test(String(x[0])) &&
        Number((String(x[0]).match(/^P(\d+)/)||[])[1])>=261;
    }).map(function(x){return {task:x[0],translated:x[3],total:x[4],
      state:x[5],updated:x[6]};})};
}

// Run ONCE in the Google Apps Script editor by the project owner.
// This renews Google OAuth consent, installs all three internal triggers,
// and validates the next-period control tabs without exposing any secret.
function soulkeyRecoveryAuthorize(){
  const book=SpreadsheetApp.openById(SK_NEXT_SHEET_ID);
  if(!book.getSheetByName(SK_NEXT_TAB) ||
     !book.getSheetByName(SK_NEXT_JOBS_TAB))
    throw new Error("SoulKey translation control tabs missing");
  const props=PropertiesService.getScriptProperties();
  const installed=soulkeyNextInstall();
  const status=soulkeyNextStatus();
  let privateRunnerAccessible=false;
  if(props.getProperty("GITHUB_TOKEN")){
    try{
      const response=skAudioGithub_("/actions/workflows/"+
        SK_AUDIO_WORKFLOW,"get");
      privateRunnerAccessible=response.getResponseCode()===200;
    }catch(e){Logger.log("[SOULKEY-RECOVERY] private runner: "+
      String(e&&e.message||e).slice(0,100));}
  }
  const ready={
    ok:true,oauth_renewed:true,
    google_sheets_access:true,
    github_token_configured:!!props.getProperty("GITHUB_TOKEN"),
    gemma_api_key_configured:!!props.getProperty("GEMINI_API_KEY"),
    private_runner_accessible:privateRunnerAccessible,
    translation_trigger_count:status.trigger_count,
    qa_trigger_count:status.qa_trigger_count,
    audio_trigger_count:status.audio_trigger_count,
    registered_lessons:status.registered_lessons,
    next_period_waiting_for_english:status.registered_lessons.length===0,
    installed:installed.ok
  };
  Logger.log("[SOULKEY-RECOVERY] "+JSON.stringify(ready));
  return ready;
}

// Registered lessons only. Automatic ASR verification is never a human edit.
// A human Chinese Final always wins. Only the English reviewer can publish en.final.
function skAutoSegmentsValid_(rows){
  return Array.isArray(rows)&&rows.length>0&&rows.every(function(x,i){
    return x&&Number.isSafeInteger(x.id)&&x.id===i&&Number.isFinite(x.start)&&
      Number.isFinite(x.end)&&x.start>=0&&x.end>x.start&&(!i||x.start>=rows[i-1].start)&&
      typeof x.text==="string"&&!!x.text.trim();
  });
}
function skAutoChineseSource_(t,raw,report){
  if(!raw||raw.task_id!==t.id||!t.url||raw.youtube_url!==t.url||
     raw.language!=="zh-TW"||!["modal_taiwan_breeze","github_cpu_taiwan_breeze"].includes(raw.transcript_source)||
     !skAutoSegmentsValid_(raw.segments))return null;
  const q=raw.quality||{};
  if(!/^[a-f0-9]{64}$/.test(q.source_sha256||"")||!q.model_revision||!q.video_id||
     !Array.isArray(q.failed_checks)||q.failed_checks.length||!q.vad_method||
     !Number.isFinite(q.duration_seconds)||q.duration_seconds<=0||
     raw.segments[raw.segments.length-1].end>q.duration_seconds+1||
     !Number.isFinite(q.speech_coverage_with_tolerance)||q.speech_coverage_with_tolerance>1||
     q.speech_coverage_with_tolerance<Math.max(0.95,Number(q.min_speech_coverage)||0)||
     !Number.isFinite(q.max_uncovered_speech_seconds)||q.max_uncovered_speech_seconds<0||
     q.max_uncovered_speech_seconds>Math.min(5,Number(q.max_allowed_uncovered_speech_seconds)||5))return null;
  // Structural ASR coverage is necessary but cannot substitute for a
  // completed, identity-bound Modal semantic proofreading receipt.
  if(!report||report.engine!=="modal_gemma4"||report.model!=="google/gemma-4-26B-A4B-it"||
     report.model_revision!=="47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301"||
     report.ai_polish_status!=="completed"||report.task_id!==t.id||
     report.course_uid!==t.course_uid||report.youtube_url!==t.url||
     report.source!=="segments.json"||report.source_audio_sha256!==q.source_sha256||
     !/^[a-f0-9]{64}$/.test(report.source_sha256||"")||
     !Array.isArray(report.structural_qa)||report.structural_qa.length!==Math.ceil(raw.segments.length/12)||
     !report.structural_qa.every(x=>x&&x.ids_verified===true)||
     !skAutoSegmentsValid_(report.segments)||
     report.segments.length!==raw.segments.length||!report.segments.every(function(x,i){
       const r=raw.segments[i];
       return x.id===r.id&&x.start===r.start&&x.end===r.end&&x.source_text===r.text&&
         x.changed===(x.text!==r.text)&&
         !(r.end-r.start<1&&String(r.text).replace(/[^\p{L}\p{N}]/gu,"").length>15);
     }))return null;
  const segments=report.segments.map(x=>({id:x.id,start:x.start,end:x.end,text:x.text}));
  return {language:"Traditional Chinese",task_id:t.id,finalized_at:new Date().toISOString(),
    provenance:"automatic_modal_gemma4_polished",human_reviewed:false,
    source_revision:soulkeyNextSha_(JSON.stringify(raw.segments)),
    polished_revision:soulkeyNextSha_(JSON.stringify(segments)),segments:segments};
}
function skAutoEnglishProtected_(f){
  return ["en.final.json","en.review.draft.json","en.review.edits.json","en.json",
    "zh-TW.vernacular.final.json"].some(function(name){return !!cachedFileId_(f.translation,name);}) ||
    !!(f.source && cachedFileId_(f.source,"youtube.en.json"));
}
function skAutoEnglishLane_(t,props){
  const key="SOULKEY_EN_AUTO_"+t.id;
  let prev={};try{prev=JSON.parse(props.getProperty(key)||"{}")||{};}catch(_){}
  if(Number(prev.after||0)>Date.now())return null;
  const f=lessonFolders_(t.id);
  if(skAutoEnglishProtected_(f)||soulkeyHasActiveEnglish_(t.id,t.english_source!=="zh_translate"))return null;
  if(t.english_source!=="zh_translate"&&cachedFileId_(f.translation,"en.translation_checkpoint.json"))return null;
  let zh=readJsonFile_(f.transcript,"zh-TW.final.json");
  if(!zh){
    if(t.zh_review||props.getProperty("SOULKEY_ZH_EDIT_STARTED_"+t.id)||
        ["zh-TW.review.manifest.json","zh-TW.final.txt","zh-TW.final.srt"].some(
          function(n){return !!cachedFileId_(f.transcript,n);}))return null;
    zh=skAutoChineseSource_(t,readJsonFile_(f.transcript,"segments.json"),
      readJsonFile_(f.transcript,"polish_report.json"));
    if(!zh)return {ok:false,reason:"chinese_modal_polish_not_verified",task:t.id};
    const report=readJsonFile_(f.transcript,"polish_report.json");
    if(!report||report.source_file_id!==cachedFileId_(f.transcript,"segments.json"))
      return {ok:false,reason:"chinese_modal_source_file_changed",task:t.id};
    // Create-only, never use the human save path, never replace a newer file.
    const fresh=readTasks_().filter(function(r){return r.id===t.id;});
    if(fresh.length!==1||fresh[0].url!==t.url||fresh[0].zh_review||fresh[0].en||
       props.getProperty("SOULKEY_ZH_EDIT_STARTED_"+t.id)||skAutoEnglishProtected_(f)||
       cachedFileId_(f.transcript,"zh-TW.final.json"))return null;
    f.transcript.createFile("zh-TW.final.json",JSON.stringify(zh),"application/json");
    const saved=readJsonFile_(f.transcript,"zh-TW.final.json");
    if(!saved||JSON.stringify(saved)!==JSON.stringify(zh))throw Error("automatic_source_readback_failed");
  }
  if(!skAutoSegmentsValid_(zh.segments)||!zh.finalized_at)return null;
  const sha=soulkeyNextSha_(JSON.stringify(zh.segments));
  if(zh.provenance==="automatic_asr_structural_vad")return null;
  if(zh.provenance==="automatic_modal_gemma4_polished"){
    const raw=readJsonFile_(f.transcript,"segments.json");
    const receipt=readJsonFile_(f.transcript,"polish_report.json");
    const proof=skAutoChineseSource_(t,raw,receipt);
    if(!proof||receipt.source_file_id!==cachedFileId_(f.transcript,"segments.json")||
       zh.source_revision!==proof.source_revision||sha!==proof.polished_revision||
       zh.polished_revision!==sha)return null;
    try{skTermCollectReport_(t.id,receipt);}catch(e){Logger.log("[GLOSSARY] candidate collection deferred");}
    if(!t.zh_review){
      const sheet=getSheetByName_(TASK_SHEET_NAME),row=taskInfo_(t.id).row;
      if(sheet.getRange(row,1).getValue()!==t.id||sheet.getRange(row,9).getValue())return null;
      sheet.getRange(row,9).setValue("完成");
      sheet.getRange(row,19,1,2).setValues([[nowText_(),"Modal Gemma 4 中文校稿完成，未經人工校稿"]]);
      props.setProperty(chineseReviewCacheRevisionKey_(t.id,"FINAL"),zh.finalized_at);
    }
  }
  if(t.english_source==="youtube_cc"){
    const pref=((readLatestStatuses_([t.id])[t.id]||{}).stages||{})["cc-prefetch"];
    if(pref&&["queued","running","error"].includes(pref.status))return null;
  }
  return {task:t.id,key:key,sha:sha,attempts:prev.sha===sha?Number(prev.attempts||0):0};
}
// A timed-out Modal invocation has a committed checkpoint. Only that
// explicit, recoverable failure may automatically re-dispatch the same zh
// job, at most twice; budget stops, invalid speech timing and user edits
// stay visible rather than spinning the scheduler.
function skModalPolishRetry_(t,props){
  if(t.zh_review||t.en||props.getProperty("SOULKEY_ZH_EDIT_STARTED_"+t.id)||
     typeof readLatestStatuses_!=="function")return null;
  const f=lessonFolders_(t.id);
  if(skAutoEnglishProtected_(f)||cachedFileId_(f.transcript,"zh-TW.final.json")||
     cachedFileId_(f.transcript,"zh-TW.review.manifest.json")||
     cachedFileId_(f.transcript,"polish_report.json"))return null;
  const raw=readJsonFile_(f.transcript,"segments.json");
  if(!raw||raw.task_id!==t.id||raw.youtube_url!==t.url||!skAutoSegmentsValid_(raw.segments))return null;
  const latest=((readLatestStatuses_([t.id])[t.id]||{}).stages||{}).zh;
  if(!latest||latest.status!=="error"||
     !/bounded_polish_time_limit_checkpoint_saved/.test(String(latest.error_message||latest.message||"")))return null;
  const key="SOULKEY_ZH_POLISH_RETRY_"+t.id,sha=soulkeyNextSha_(JSON.stringify(raw.segments));
  let old={};try{old=JSON.parse(props.getProperty(key)||"{}")||{}}catch(_){}
  const attempts=old.sha===sha?Number(old.attempts||0):0;
  if(attempts>=2||(old.sha===sha&&Number(old.after||0)>Date.now()))return null;
  return {task:t.id,key:key,sha:sha,attempts:attempts,stage:"zh"};
}

// Explicit Chinese Final -> English, using the existing Apps Script LanguageApp
// service (not Gemini/Google AI Studio or a paid model API). The human English
// Final gate remains unchanged. Only the selected task and exact source revision
// may be processed; never overwrite a Chinese or human English manuscript.
function skNativeEnglishKey_(id){return "SOULKEY_NATIVE_EN_"+id;}
function skNativeEnglishSnapshot_(id){
  const tasks=readTasks_().filter(t=>t.id===id);
  if(tasks.length!==1||tasks[0].english_source!=="zh_translate"||!tasks[0].course_uid)
    throw Error("native_english_source_not_selected");
  const t=tasks[0],f=lessonFolders_(id),zh=readJsonFile_(f.transcript,"zh-TW.final.json");
  const fid=cachedFileId_(f.transcript,"zh-TW.final.json");
  // Human editors can deliberately remove speech by leaving an empty row.
  // Keep its ID/timing, but never send it to the translator or invent text.
  const valid=zh&&Array.isArray(zh.segments)&&zh.segments.some(v=>String(v.text||"").trim())&&
    zh.segments.every((v,i)=>v&&v.id===i&&Number.isFinite(v.start)&&Number.isFinite(v.end)&&
      v.start>=0&&v.end>=v.start&&(!i||v.start>=zh.segments[i-1].start)&&typeof v.text==="string");
  if(!fid||!zh||!zh.finalized_at||!valid)
    throw Error("native_english_final_invalid");
  return {t,f,zh,fid,sha:soulkeyNextSha_(JSON.stringify(zh.segments))};
}
function skNativeEnglishProtected_(s){
  return ["en.final.json","en.review.draft.json","en.review.edits.json","en.json"]
    .some(n=>!!cachedFileId_(s.f.translation,n))||
    !!cachedFileId_(s.f.source,"youtube.en.json");
}
function skNativeEnglishQueue_(id){
  try{
    const p=PropertiesService.getScriptProperties();
    if(p.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return {ok:false,error:"native_next_not_enabled"};
    const s=skNativeEnglishSnapshot_(id),key=skNativeEnglishKey_(id);
    if(skNativeEnglishProtected_(s))return {ok:false,error:"protected_english_review_exists"};
    const old=p.getProperty(key);
    if(old){
      const q=JSON.parse(old);
      if(q.sha===s.sha&&q.file===s.fid&&q.uid===s.t.course_uid&&q.url===s.t.url)
        return {ok:true,duplicate:true,nonce:q.run,english_source:"zh_translate"};
      return {ok:false,error:"native_english_pending_source_changed"};
    }
    const q={task:id,uid:s.t.course_uid,url:s.t.url,file:s.fid,sha:s.sha,rev:s.zh.finalized_at,
      run:"native-en-"+Utilities.getUuid(),created:Date.now(),failures:0};
    p.setProperty(key,JSON.stringify(q));
    soulkeyNextWake_("explicit_native_english");
    return {ok:true,nonce:q.run,workflow_run_id:q.run,english_source:"zh_translate",native_english:true};
  }catch(e){return {ok:false,error:String(e.message||e).slice(0,120)};}
}
function skNativeEnglishMasked_(source,terms,tag){
  const m=new Map();
  for(const t of terms){
    const zh=String(t.chinese||"").trim(),en=String(t.english||"").trim();
    if(!t.locked||!zh||!en)continue;
    if(m.has(zh)&&m.get(zh)!==en)m.set(zh,null);else if(!m.has(zh))m.set(zh,en);
  }
  const keys=Array.from(m.keys()).filter(k=>m.get(k)).sort((a,b)=>b.length-a.length);
  if(!keys.length||source.includes(tag))return null;
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const rx=new RegExp(keys.map(escape).join("|"),"g"),replacements=[];
  const text=source.replace(rx,x=>{
    const marker="["+tag+String(replacements.length).padStart(4,"0")+"]";
    replacements.push({marker,target:m.get(x)});return marker;
  });
  return replacements.length?{text,replacements,tag}:null;
}
function skNativeEnglishTranslate_(text,terms,quota){
  function call(v){
    if(quota.used>=SK_NEXT_DAILY_LIMIT)throw Error("translation_quota_reached");
    quota.props.setProperty("SOULKEY_NEXT_SHEETS_USED",String(++quota.used));
    return String(LanguageApp.translate(v,"zh-TW","en")||"").trim();
  }
  const tag="ZXQEN"+Utilities.getUuid().replace(/-/g,"").slice(0,12).toUpperCase()+"QXZ";
  const masked=skNativeEnglishMasked_(String(text),terms,tag);
  let output=masked?skTermRestoreTranslation_(call(masked.text),masked):call(text);
  // The provider may corrupt a glossary placeholder. Never emit broken tags;
  // stop visibly rather than silently violating a locked terminology entry.
  if(!output||output.includes(tag))throw Error("native_english_empty_or_marker_mismatch");
  return output;
}
function skNativeEnglishMatch_(q,s){
  return q.task===s.t.id&&q.uid===s.t.course_uid&&q.url===s.t.url&&q.file===s.fid&&
    q.rev===s.zh.finalized_at&&q.sha===s.sha;
}
function skNativeEnglishTick_(focus){
  const p=PropertiesService.getScriptProperties();
  if(p.getProperty("SOULKEY_NEXT_ENABLED")!=="yes")return null;
  const id=focus||readTasks_().map(t=>t.id).find(id=>p.getProperty(skNativeEnglishKey_(id)));
  if(!id||!p.getProperty(skNativeEnglishKey_(id)))return null;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return {ok:false,task:id,reason:"busy"};
  const key=skNativeEnglishKey_(id);
  let q,rows=[],s;
  try{
    const raw=p.getProperty(key);if(!raw)return null;q=JSON.parse(raw);
    s=skNativeEnglishSnapshot_(id);
    if(!skNativeEnglishMatch_(q,s))throw Error("native_english_source_changed");
    const existing=readJsonFile_(s.f.translation,"en.json");
    // A previously committed exact draft can finish its status receipt after timeout.
    const recovered=existing&&existing.engine==="apps_script_languageapp"&&
      existing.native_run===q.run&&existing.source_sha256===q.sha&&
      existing.source_file_id===q.file&&Array.isArray(existing.segments)&&
      existing.segments.length===s.zh.segments.length;
    if(skNativeEnglishProtected_(s)&&!recovered)throw Error("protected_english_review_exists");
    if(recovered&&["en.final.json","en.review.draft.json","en.review.edits.json"].some(n=>!!cachedFileId_(s.f.translation,n)))
      throw Error("protected_english_review_exists");
    const cpName="en.native.translation_checkpoint.json",cp=readJsonFile_(s.f.translation,cpName);
    const terms=skNQTerms_(),termSha=soulkeyNextSha_(JSON.stringify(terms));
    function validRows(a){return Array.isArray(a)&&a.length<=s.zh.segments.length&&a.every((v,i)=>{
      const src=s.zh.segments[i];return v.id===src.id&&v.start===src.start&&v.end===src.end&&
        typeof v.text==="string"&&Boolean(v.text.trim())===Boolean(src.text.trim());
    });}
    if(recovered){
      if(!validRows(existing.segments))throw Error("native_english_draft_readback_invalid");
      rows=existing.segments;
    }else if(cp&&cp.task_id===id&&cp.source_sha256===q.sha&&cp.source_file_id===q.file&&
      cp.glossary_sha256===termSha&&validRows(cp.segments))rows=cp.segments;
    const total=s.zh.segments.length;
    const quota=soulkeyNextQuota_(),started=Date.now();
    function persist(){
      const snapshot={task_id:id,source_file_id:q.file,source_sha256:q.sha,glossary_sha256:termSha,
        segments:rows,language:"en",engine:"apps_script_languageapp"};
      writeTextFile_(s.f.translation,cpName,JSON.stringify(snapshot),"application/json",id);
      const saved=readJsonFile_(s.f.translation,cpName);
      if(!saved||JSON.stringify(saved)!==JSON.stringify(snapshot))throw Error("native_english_checkpoint_readback_failed");
    }
    let count=0;
    while(rows.length<total&&count<64&&Date.now()-started<40000){
      const v=s.zh.segments[rows.length];
      const text=v.text.trim()?skNativeEnglishTranslate_(v.text,terms,quota):"";
      rows.push({id:v.id,start:v.start,end:v.end,text});count++;
      if(count%8===0)persist();
    }
    if(count%8!==0)persist();
    if(rows.length<total){
      q.failures=0;p.setProperty(key,JSON.stringify(q));
      appendExecutionStatus_(id,"en","running",q.run,Math.floor(100*rows.length/total),
        "Native English draft "+rows.length+"/"+total,"","","","",q.sha,"");
      return {ok:true,task:id,queued:1,reason:"native_english_checkpoint",translated:rows.length,total};
    }
    const fresh=skNativeEnglishSnapshot_(id);
    if(!skNativeEnglishMatch_(q,fresh))throw Error("native_english_source_changed");
    if(!recovered){
      if(skNativeEnglishProtected_(fresh))throw Error("protected_english_review_exists");
      const payload={task_id:id,language:"en",engine:"apps_script_languageapp",
        source:"zh-TW.final.json",source_file_id:q.file,source_sha256:q.sha,zh_finalized_at:q.rev,
        native_run:q.run,glossary_sha256:termSha,review_status:"pending_human_review",segments:rows};
      writeTextFile_(fresh.f.translation,"en.json",JSON.stringify(payload),"application/json",id);
      const saved=readJsonFile_(fresh.f.translation,"en.json");
      if(!saved||JSON.stringify(saved)!==JSON.stringify(payload))throw Error("native_english_draft_readback_invalid");
    }
    // Do not mark human English Final. The normal bilingual editor reads en.json.
    appendExecutionStatus_(id,"en","needs_review",q.run,100,
      "English draft ready; human English Final required ("+total+"/"+total+")","",nowText_(),"","",q.sha,q.sha);
    p.deleteProperty(key);
    return {ok:true,task:id,queued:0,translated:rows.length,total,reason:"native_english_ready"};
  }catch(e){
    const rawReason=String(e.message||e);
    const reason=/^(native_english_[a-z_]+|protected_english_review_exists|translation_quota_reached)$/.test(rawReason)?rawReason:"native_english_provider_or_storage_error";
    if(q){
      q.failures=Number(q.failures||0)+1;
      const terminal=/source_changed|source_not_selected|final_invalid|protected_english|quota_reached/.test(reason)||q.failures>=2;
      if(terminal){
        appendExecutionStatus_(id,"en","error",q.run,"","Native English paused: "+reason,"",nowText_(),reason,reason,q.sha,"");
        p.deleteProperty(key);
      }else p.setProperty(key,JSON.stringify(q));
      return {ok:false,task:id,reason,queued:terminal?0:1};
    }
    return {ok:false,task:id,reason};
  }finally{lock.releaseLock();}
}
function skNativeEnglishProbe_(){
  const quota=soulkeyNextQuota_();
  const a=skNativeEnglishTranslate_("今天我們一起學習。",[],quota);
  const b=skNativeEnglishTranslate_("我們學習仁義。",[{chinese:"仁義",english:"benevolence and righteousness",locked:true}],quota);
  return {ok:/learn|study/i.test(a)&&/benevolence and righteousness/i.test(b),
    stage:"native_sheets",mode:"english_native_probe",reason:"synthetic_only"};
}

function skAutoEnglishTick_(focus){
  const explicit=skNativeEnglishTick_(focus);
  if(explicit)return explicit;
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty("SOULKEY_NEXT_ENABLED")!=="yes"||
     Number(props.getProperty("SOULKEY_ACTIVE_PRODUCTION_PERIOD"))<267)return null;
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token)return null;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return null;
  let job=null,problem=null;
  try{
    const rows=readTasks_(),period=soulkeyNextActivePeriod_(rows);
    const pending=rows.filter(function(t){
      return period>=267&&Number(t.period)===period&&/^P\d+-L\d+$/.test(t.id)&&
        (!focus||focus===t.id)&&t.schedule_status==="已排定"&&t.asr==="完成"&&
        (!t.en||t.en==="未開始"||t.en==="錯誤")&&!!t.url;
    }).sort(function(a,b){return a.id.localeCompare(b.id);});
    for(const t of pending){
      if(rows.filter(function(x){return x.id===t.id;}).length!==1)continue;
      try{
        const lane=skAutoEnglishLane_(t,props);
        if(!lane)continue;
        if(!lane.sha){
          problem=lane;
          const retry=skModalPolishRetry_(t,props);
          if(retry){job=retry;props.setProperty(job.key,JSON.stringify({
            sha:job.sha,attempts:job.attempts+1,after:Date.now()+50*60000}));break;}
          continue;
        }
        // Preserve Chinese automatic final even for explicitly selected AI
        // English. Until a no-Google-AI route is validated, do not dispatch it.
        if(t.english_source==="zh_translate"){problem={ok:false,task:t.id,reason:"english_modal_route_pending"};continue;}
        job=lane;
        // Reserve before releasing the lock, including ambiguous network failures.
        const tries=job.attempts+1;
        props.setProperty(job.key,JSON.stringify({sha:job.sha,attempts:tries,
          after:Date.now()+(tries<3?50:360)*60000}));
        break;
      }catch(_){problem={ok:false,task:t.id,reason:"source_preflight_deferred"};}
    }
  }finally{lock.releaseLock();}
  if(!job)return focus?problem:null;
  const stage=job.stage||"en";
  const result=dispatchWorkflowIdempotently_(token,job.task,stage,"","",
    "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec",stage==="en"?job.sha:null);
  return {ok:!!result.ok,task:job.task,queued:result.ok&&!result.duplicate?1:0,
    reason:stage==="zh"?(result.ok?"modal_zh_checkpoint_resume":"modal_zh_retry_deferred"):
      !result.ok?"english_dispatch_deferred":result.duplicate?"english_in_progress":"english_draft_requested"};
}
// Signed controller. A new registration alone cannot switch the live period.
function skDeliveryControl_(mode,scope){
  const props=PropertiesService.getScriptProperties();
  const rows=readTasks_(),current=soulkeyNextActivePeriod_(rows);
  const period=mode==="activate_next"&&/^P[1-9]\d+$/.test(scope)?Number(scope.slice(1)):current;
  const tasks=rows.filter(function(t){return Number(t.period)===period;});
  let answer={ok:true,stage:"native_sheets",mode:mode};
  if(mode==="activate_next"){
    if(!/^P[1-9]\d+$/.test(scope)||period<267||period!==current+1||!tasks.length||
       props.getProperty("SOULKEY_NEXT_ENABLED")!=="yes"||
       tasks.some(function(t){return !t.id.startsWith("P"+period+"-L")||!t.url||!t.lecturer||
           t.schedule_status!=="已排定"||t.asr!=="完成";})||
       new Set(tasks.map(function(t){return t.id;})).size!==tasks.length)
      return Object.assign(answer,{ok:false,reason:"period_not_ready_or_changed"});
    for(const t of tasks){
      const raw=readJsonFile_(lessonFolders_(t.id).transcript,"segments.json");
      if(!raw||raw.task_id!==t.id||raw.youtube_url!==t.url||!skAutoSegmentsValid_(raw.segments))
        return Object.assign(answer,{ok:false,reason:"registered_source_mismatch"});
    }
    const a=soulkeyStudioActivatePeriod_({period:period,expected_period:current});
    if(!a.ok)return Object.assign(answer,{ok:false,reason:a.reason});
    if(current!==period)soulkeyNextWake_("period_activated");
  }else if(mode==="prepare_english"){
    if(!tasks.some(function(t){return t.id===scope;}))
      return Object.assign(answer,{ok:false,reason:"outside_active_period"});
    const r=skAutoEnglishTick_(scope);
    answer.reason=r?r.reason:"no_new_work";
    answer.ok=!r||r.ok;
  }
  const pending=skAudioRecoveryRows_();
  answer.status={enabled:props.getProperty("SOULKEY_NEXT_ENABLED")==="yes",
    registered_lessons:tasks.map(function(t){return t.id;}),
    coordinator_trigger_count:ScriptApp.getProjectTriggers().filter(function(t){
      return t.getHandlerFunction()==="soulkeyNextCoordinator";}).length};
  answer.diagnostics=tasks.map(function(t){
    const f=lessonFolders_(t.id),zh=readJsonFile_(f.transcript,"zh-TW.final.json");
    const draft=readJsonFile_(f.translation,"en.json"),en=readJsonFile_(f.translation,"en.final.json");
    const count=function(x){return x&&Array.isArray(x.segments)?x.segments.length:0;};
    return {task:t.id,period:period,zh_source:count(zh),zh_auto:!!(zh&&zh.human_reviewed===false),
      en_draft:count(draft),en_final:count(en),audio_expected:soulkeyNextSelectedCodes_(t.id,"audio").length,
      pending_import:pending.filter(function(x){return x.task===t.id;}).length};
  });
  return answer;
}
