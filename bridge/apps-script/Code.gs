const OWNER = "staney41011";
const REPO = "SoulKey";
const REF = "main";

const WORKFLOW = "kaggle_run_bridge_test.yml";
const WORKFLOW_WEB_WORKER_SETUP = "kaggle_web_worker_setup.yml";
const WORKFLOW_WEB_WORKER_SECRET_TEST = "kaggle_web_worker_secret_test.yml";
const WORKFLOW_WEB_JOB = "kaggle_web_job.yml";

const CONTROL_SHEET_ID = "1AwPqTqZSzW7Q-gLW4J5d-28dQZwVksyDnvsxNRF2uu8";
const ROOT_DRIVE_FOLDER_ID = "1lw-B6c4zZFVMDr01iMOQR2ijH4oEXrTO";

const TASK_SHEET_NAME = "任務佇列";
const PERIOD_SHEET_NAME = "期數設定";
const STATUS_SHEET_NAME = "執行狀態";
const LANGUAGE_SHEET_NAME = "語言設定";
const LANGUAGE_PLAN_SHEET_NAME = "語言任務設定";

const TASK_BASE_COLUMNS = 20;
const TASK_TOTAL_COLUMNS = 27;
const TASK_COL = {
  course_uid: 20,
  schedule_status: 21,
  original_period: 22,
  original_lesson: 23,
  rescheduled_at: 24,
  schedule_note: 25,
  english_source: 26
};

const MACHINE_STAGES = [
  "zh", "metadata", "asr", "polish", "vernacular", "en", "multi", "tts", "pilot_tts", "sheet_qa", "finish", "cc", "batch"
];
const RUNTIME_TTL_MS = 8 * 60 * 60 * 1000;
// The Actions queue and the running worker have separate time limits.
// The longest existing worker job is capped at 350 minutes.
const ACTIVE_RUNTIME_TTL_MS = 6 * 60 * 60 * 1000;
const BRIDGE_PROTOCOL_VERSION = 9;

function doGet(e) {
  const view = String((e && e.parameter && e.parameter.view) || "").trim();
  if (view === "client") return bridgeClientHtml_();

  const action = String((e && e.parameter && e.parameter.action) || "").trim();

  if (action === "worker_runtime") {
    const nonce = String((e && e.parameter && e.parameter.nonce) || "").trim();
    return json_(workerRuntime_(nonce));
  }

  const callback = String((e && e.parameter && e.parameter.callback) || "").trim();
  const jsonpActions = [
    "status_health",
    "status",
    "status_batch",
    "language_settings",
    "language_plan_get",
    "tasks_get",
    "review_load",
    "review_cache_status",
    "review_en_draft_status",
    "youtube_capture_files",
    "course_files",
    "tts_share_links",
    "native_pipeline_get",
    "native_overview_get",
    "native_recovery_receipt",
    "period_latest",
    "glossary_list"
  ];

  if (callback && jsonpActions.indexOf(action) >= 0) {
    const request = {
      action: action,
      bridge_key: String((e && e.parameter && e.parameter.bridge_key) || "").trim(),
      task_id: String((e && e.parameter && e.parameter.task_id) || "").trim(),
      task_ids: String((e && e.parameter && e.parameter.task_ids) || "").trim(),
      kind: String((e && e.parameter && e.parameter.kind) || "").trim(),
      chunk_index: String((e && e.parameter && e.parameter.chunk_index) || "0").trim(),
      request_id: String((e && e.parameter && e.parameter.request_id) || "").trim(),
      lang: String((e && e.parameter && e.parameter.lang) || "").trim(),
      source_revision: String((e && e.parameter && e.parameter.source_revision) || "").trim(),
      include_edits: String((e && e.parameter && e.parameter.include_edits) || "").trim(),
      refresh_share: String((e && e.parameter && e.parameter.refresh_share) || "").trim()
    };
    return jsonp_(callback, bridgeRequest(request));
  }

  return json_({
    ok: true,
    service: "SoulKey Studio Bridge",
    message: "bridge-ready",
    audio_recovery_policy: "exact-tag-v1",
    audio_delivery_policy: "bounded-exact-batch-v2",
    status_sheet: STATUS_SHEET_NAME,
    web_job_workflow: WORKFLOW_WEB_JOB,
    bridge_protocol: BRIDGE_PROTOCOL_VERSION, bridge_client_transport: "top-postmessage-v1", bridge_review_final_transport: "drive-authoritative-v1", drive_source_editor: true, cc_source_editor: true, english_source_choice: true, course_bundle_sources: true
  });
}

function doPost(e) {
  try {
    const action = String((e && e.parameter && e.parameter.action) || "").trim();

    if(action==="native_audio_completion"){
      const p=e&&e.parameter||{};
      return json_(skAudioCompletion_(p.task_id,p.lang,p.release_tag,p.callback_nonce));
    }
    if (action === "audio_reconcile") {
      const props = PropertiesService.getScriptProperties();
      const expected = String(props.getProperty("SOULKEY_AUDIO_RECONCILE_KEY") || "");
      const supplied = String((e && e.parameter && e.parameter.audio_key) || "");
      if (!expected || !supplied || supplied !== expected) {
        return json_({ok:false,error:"unauthorized"});
      }
      // Signed native Google Sheets recovery, using the existing private
      // reconciliation key. Never expose the ScriptApp trigger controls publicly.
      const nativeSheetsAction=String((e&&e.parameter&&
        e.parameter.native_sheets_action)||"").trim();
      if(nativeSheetsAction==="english_native_probe")return json_(skNativeEnglishProbe_());
      if(nativeSheetsAction==="english_native_tick"){
        const id=String(e.parameter.native_sheets_task||"").trim();
        if(!/^P[0-9]+-L[0-9]+$/.test(id))return json_({ok:false,stage:"native_sheets",reason:"invalid_task"});
        const r=skNativeEnglishTick_(id);
        return json_({ok:!r||r.ok,stage:"native_sheets",mode:"english_native_tick",
          reason:r?r.reason:"no_pending_native_english",result:r||{}});
      }
      if(["activate_next","prepare_english","delivery_health"].includes(nativeSheetsAction)){
        return json_(skDeliveryControl_(nativeSheetsAction,String(e.parameter.native_sheets_task||"").trim()));
      }
      if(nativeSheetsAction==="p266_draft_audio_batch"){
        const task=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
        if(!skP266DraftAudioSprint_(task)||!readTasks_().some(function(t){return t.id===task;}))
          return json_({ok:false,reason:"outside_current_sprint"});
        const output=soulkeyNextAudioTick(task);
        return json_(Object.assign({stage:"p266_draft_audio_batch",task_id:task},output));
      }
      if(["nvidia_p268_status","nvidia_p268_enable","nvidia_p268_claim","nvidia_p268_submit","nvidia_p268_fail","nvidia_p268_rollback"].includes(nativeSheetsAction)) return json_(skNvP268Worker_(nativeSheetsAction,e.parameter||{}));
      if(nativeSheetsAction==="modal_qa_enable")return json_(soulkeyModalQAEnable());
      if(nativeSheetsAction==="prepare_lesson_share")return json_(skPrepareP267ViewerShare_(String(e.parameter.native_sheets_task||"")));
      if(nativeSheetsAction==="lesson_order_enable")return json_(soulkeyNextEnableSequential_(String(e.parameter.native_sheets_task||"")));
      if(nativeSheetsAction==="p267_direct_audio_enable")return json_(soulkeyEnableP267DirectAudio_(String(e.parameter.native_sheets_task||"")));
      if(nativeSheetsAction==="p267_direct_audio_batch"){
        if(String(e.parameter.native_sheets_task||"")!=="P267"||!skP267DirectAudio_("P267-L01")||soulkeyNextActivePeriod_(readTasks_())!==267)
          return json_({ok:false,stage:"native_sheets",reason:"outside_direct_audio_scope"});
        const r=soulkeyNextAudioTick();
        return json_({ok:!!r.ok,stage:"native_sheets",mode:"p267_direct_audio_batch",reason:r.reason||"",result:r});
      }
      if(nativeSheetsAction==="modal_qa_refill_period")return json_(skModalQARefillPeriod_(String(e.parameter.native_sheets_task||"")));
      if(nativeSheetsAction==="modal_qa_resume_budget")return json_(soulkeyModalQAResumeBudget_(String(e.parameter.native_sheets_task||"")));
      if(nativeSheetsAction==="modal_qa_resume_paid_p267")return json_(soulkeyModalQAResumePaidP267_(String(e.parameter.native_sheets_task||"")));
      if(["modal_qa_claim","modal_qa_submit","modal_qa_fail","modal_qa_status"].indexOf(nativeSheetsAction)>=0){
        return json_(skModalQAWorker_(nativeSheetsAction,e.parameter||{}));
      }
      if(nativeSheetsAction==="import_modal_polish_p266l03"){
        return json_(soulkeyImportModalPolishP266L03_(e.parameter||{}));
      }
      if(nativeSheetsAction==="source_repair_p265l04"){
        if(String(e.parameter.native_sheets_task||"")!=="P265-L04")return json_({ok:false,reason:"outside_incident_scope"});
        const mode=String(e.parameter.repair_mode||"");
        if(mode!=="inspect"&&mode!=="apply")return json_({ok:false,reason:"invalid_repair_mode"});
        return json_(soulkeyRepairP265L04_(mode==="apply"));
      }
      if(nativeSheetsAction){
        if(nativeSheetsAction==="cc_prefetch"){
          const id=String(e.parameter.native_sheets_task||"").trim();
          if(!/^P268-L(01|03|04)$/.test(id))return json_({ok:false,reason:"outside_incident_scope"});
          const r=skAutoCcPrefetch_([id],true);
          return json_({ok:r.ok,stage:"native_sheets",mode:"cc_prefetch",reason:r.results[0]&&r.results[0].reason||"",result:r});
        }
        if(nativeSheetsAction==="zh_pending"){
          const task=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
          const result=soulkeyPendingChineseRequest_(task);
          if(!task){try{skAutoCcPrefetch_(null,false);}catch(err){Logger.log("[AUTO-CC] "+String(err).slice(0,100));}}
          return json_({ok:result.ok,stage:"native_sheets",mode:"zh_pending",reason:result.reason||"",result:result});
        }
        if(["status","install","tick","qa_tick","qa_repair_p262","qa_editorial_finalize_p262","p262_progress","share_status","delivery_status","delivery_batch","delivery_index","repair_p262_l02","zh_recovery_status","zh_recovery","gemini_video_probe","zh_audio_recovery","zh_audio_recovery_status","zh_audio_recovery_retire_unstarted"].indexOf(nativeSheetsAction)<0)
          return json_({ok:false,stage:"native_sheets",reason:"invalid_action"});
        if(nativeSheetsAction==="zh_audio_recovery"||nativeSheetsAction==="zh_audio_recovery_status"||nativeSheetsAction==="zh_audio_recovery_retire_unstarted"){
          const id=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
          const result=soulkeyRecoverChineseAudio_(id,nativeSheetsAction==="zh_audio_recovery",nativeSheetsAction==="zh_audio_recovery_retire_unstarted");
          return json_({ok:result.ok,stage:"native_sheets",mode:nativeSheetsAction,result:result,reason:result.reason});
        }
        if(nativeSheetsAction==="gemini_video_probe"){
          return json_(soulkeyGeminiVideoProbe_());
        }
        if(nativeSheetsAction==="zh_recovery_status"||nativeSheetsAction==="zh_recovery"){
          const id=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
          const result=soulkeyRecoverUnstartedChinese_(id,nativeSheetsAction==="zh_recovery");
          return json_({ok:result.ok,stage:"native_sheets",mode:nativeSheetsAction,result:result,reason:result.reason});
        }
        if(nativeSheetsAction==="status"){
            const eligible=readTasks_().filter(function(t){return Number(t.period)>=262;});
            const newest=soulkeyNextActivePeriod_(eligible);
            const tasks=eligible.filter(function(t){return Number(t.period)===newest;});
          const sources=soulkeyNextSources_("",true);
          const diagnostic=tasks.map(function(t){
            let id="",segments=0,error="";
            try{
              const folders=lessonFolders_(t.id);
              id=cachedFileId_(folders.translation,"en.final.json")||"";
              if(id){
                const en=readJsonFile_(folders.translation,"en.final.json");
                segments=Array.isArray(en&&en.segments)?en.segments.length:0;
              }
            }catch(ex){error=String(ex&&ex.message||ex).slice(0,140);}
            return {task:t.id,en_status:t.en,drive_final:!!id,
                segments:segments,share_ready:skShareModern_(t.id)?skShareRead_(t.id).total_files:null,
                share_required:soulkeyNextSelectedCodes_(t.id,"audio").length,
                in_native_sources:sources.some(function(x){
                return x.task===t.id;
              }),error:error};
          });
          const result=soulkeyNextStatus(sources);
          return json_({ok:true,stage:"native_sheets",mode:"status",
            status:result,diagnostics:diagnostic});
        }
        // Authenticated, read-only probe: verify section 06 link output
        // without logging private Drive URLs or transcript text.
        if(nativeSheetsAction==="share_status"){
          const lesson=String((e&&e.parameter&&
            e.parameter.native_sheets_task)||"").trim();
          if(!/^P262-L0[1-4]$/.test(lesson)&&!(skShareModern_(lesson)&&readTasks_().some(function(t){return t.id===lesson;})))
            return json_({ok:false,stage:"native_sheets",
              mode:"share_status",reason:"current_period_only"});
          const started=Date.now();
          const share=ttsShareLinks_(lesson,true);
          const available=(share.groups||[]).reduce(function(out,g){
            return out.concat(g.files||[]);
          },[]).map(function(f){
            return {language:String(f.canonical_name||""),
              current_revision:!!f.native_verified,
              verified_mp3:!!f.id&&Number(f.size)>0};
          });
          return json_({ok:!!share.ok,stage:"native_sheets",
            mode:"share_status",task_id:lesson,
            elapsed_ms:Date.now()-started,diagnostics:available});
        }
        if(nativeSheetsAction==="delivery_index"||nativeSheetsAction==="delivery_status"){
          const id=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
          const result=skShareRepairLesson_(id,nativeSheetsAction==="delivery_index");
          return json_({ok:result.ok,stage:"native_sheets",mode:nativeSheetsAction,
            ready:result.ready,reason:result.reason,diagnostics:result.rows||[]});
        }
        if(nativeSheetsAction==="delivery_batch"){
          const id=String((e&&e.parameter&&e.parameter.native_sheets_task)||"").trim();
          if(!/^P26[34]-L0[1-4]$/.test(id))
            return json_({ok:false,stage:"native_sheets",reason:"current_period_only"});
          const source=soulkeyNextSources_(id)[0];
          if(!source)return json_({ok:false,stage:"native_sheets",reason:"english_final_missing"});
          const started=Date.now(), results=[];
          const codes=soulkeyNextSelectedCodes_(id,"audio");
          for(let i=0;i<codes.length;i++){
            if(Date.now()-started>185000)break;
            const lang=codes[i];
            try{
              const result=soulkeyNextAudioTick(id,lang);
              results.push({task:id,lang:lang,ok:!!result.ok,status:result.status||"",
                classroom:result.classroom_playback||"",imported:result.imported||0,
                queued:result.queued||0,reason:result.reason||""});
              if(result.reason==="busy")break;
            }catch(error){results.push({task:id,lang:lang,ok:false,reason:String(error&&error.message||error).slice(0,150)});}
          }
          return json_({ok:true,stage:"native_sheets",mode:"delivery_batch",diagnostics:results});
        }
        // Read-only progress for the four current lessons only. Return
        // checkpoint states, never draft text, private keys or transcript.
        if(nativeSheetsAction==="p262_progress"){
          const sources=soulkeyNextSources_("P262");
          const terms=skNQTerms_();
          const lessons=sources.filter(function(s){
            return /^P262-L0[1-4]$/.test(s.task);
          }).map(function(source){
            const langs=soulkeyNextSelectedCodes_(source.task,"translation");
            const results={};
            langs.forEach(function(lang){
              const qa=readJsonFile_(source.folder,
                "sheets.qa.native."+lang+".json")||{};
              const tts=readJsonFile_(source.folder,
                "sheets.native_tts."+lang+".json")||{};
              const copy=readJsonFile_(source.folder,
                "sheets.native_playback."+lang+".json")||{};
              let requested=null,sourceError="";
              try{requested=skAudioPayload_(source,lang,terms);}
              catch(error){sourceError=String(error&&error.message||error).slice(0,110);}
              const approved=!!requested &&
                requested.review==="approved_risk_based_not_full";
              results[lang]={
                // Never accept an old QA or audio receipt merely because
                // its Drive file ID stayed constant after English Final edits.
                qa:approved?"approved_risk_based":
                  qa.state==="blocked"?"blocked":"pending",
                qa_error:sourceError||
                  String(qa.last_error||"").slice(0,110),
                tts:String(tts.status||"not_started"),
                playback:String(copy.status||"not_started"),
                formal_copied:approved && tts.status==="done" &&
                  copy.status==="copied" &&
                  tts.source_sha256===requested.sha &&
                  copy.sha===requested.sha &&
                  copy.review==="approved_risk_based_not_full" &&
                  copy.tier==="formal"
              };
            });
            // English Final has its own formal TTS gate and is the sixth
            // requested classroom language; no Gemma4 translation needed.
            const enTTS=readJsonFile_(source.folder,
              "sheets.native_tts.en.json")||{};
            const enCopy=readJsonFile_(source.folder,
              "sheets.native_playback.en.json")||{};
            let enCurrent=null;
            try{enCurrent=skAudioPayload_(source,"en",terms);}
            catch(error){Logger.log("[P262-PROGRESS] "+source.task+
              " en fingerprint: "+String(error&&error.message||error).slice(0,100));}
            results.en={
              qa:"approved_english_final",
              tts:String(enTTS.status||"not_started"),
              playback:String(enCopy.status||"not_started"),
              formal_copied:!!enCurrent &&
                enTTS.status==="done" &&
                enCopy.status==="copied" &&
                enTTS.source_sha256===enCurrent.sha &&
                enCopy.sha===enCurrent.sha &&
                enCopy.review==="approved_english_final" &&
                enCopy.tier==="formal"
            };
            return {task:source.task,langs:results};
          });
          return json_({ok:true,stage:"native_sheets",
            mode:"p262_progress",lessons:lessons,
            status:soulkeyNextStatus()});
        }
        // Repair ONLY four proven cross-lesson English sentences from P262-L02.
        // Back up the full original Final first. Never rewrite unaffected
        // human-reviewed segments, other lessons or Chinese transcriptions.
        if(nativeSheetsAction==="repair_p262_l02"){
          const taskId="P262-L02";
          const folders=lessonFolders_(taskId);
          const before=readJsonFile_(folders.translation,"en.final.json");
          if(!before||!Array.isArray(before.segments))
            return json_({ok:false,stage:"native_sheets",
              reason:"english_final_missing"});
          const repairs=[
            {id:47,needle:"But when she was fleeing and reached Xi'an",
              text:"Yes, we can change our mindset."},
            {id:232,needle:"too much information on mobile phones nowadays",
              text:"That setback became the beginning of a new career."},
            {id:263,needle:"I stood there for a long time, wondering",
              text:"We are constantly using our daily experiences to refine our hearts and minds."},
            {id:300,needle:"Some are very beautiful but have unhappy class",
              text:"On the day the class began, the fellow practitioner came, and the class went very smoothly."}
          ];
          const lookup={};
          before.segments.forEach(function(x){lookup[String(x.id)]=x;});
          if(repairs.some(function(r){
            return !lookup[String(r.id)] ||
              String(lookup[String(r.id)].text||"").indexOf(r.needle)<0;
          }))return json_({ok:false,stage:"native_sheets",
            reason:"english_final_changed_check_manually"});
          const backupName="p262-l02.en.final.before-20261120-cross-lesson-repair.json";
          // Abort if the backup is already present: prevents repeated writes.
          if(cachedFileId_(folders.translation,backupName))
            return json_({ok:false,stage:"native_sheets",
              reason:"repair_backup_already_exists"});
          writeTextFile_(folders.translation,backupName,
            JSON.stringify(before,null,2),"application/json",taskId);
          const next=before.segments.map(function(x){
            const replacement=repairs.find(function(r){return Number(x.id)===r.id;});
            return replacement?Object.assign({},x,{text:replacement.text}):x;
          });
          const saved=saveReview_(taskId,"en",next,[]);
          return json_({ok:!!saved.ok,stage:"native_sheets",
            mode:"repair_p262_l02",task_id:taskId,changed:repairs.length,
            total_preserved:before.segments.length-repairs.length,
            original_backup:backupName,
            reason:saved.error||""});
        }
        if(nativeSheetsAction==="install"){
          return json_({ok:true,stage:"native_sheets",mode:"install",
            result:soulkeyNextInstall(),status:soulkeyNextStatus()});
        }
        const nativeSheetsTask=String((e&&e.parameter&&
          e.parameter.native_sheets_task)||"").trim();
        if(!/^P\d+-L\d+$/.test(nativeSheetsTask) ||
           Number((nativeSheetsTask.match(/^P(\d+)/)||[])[1])<261 ||
           !readTasks_().some(function(t){return t.id===nativeSheetsTask;}))
          return json_({ok:false,stage:"native_sheets",
            reason:"invalid_task"});
        if(nativeSheetsAction==="qa_editorial_finalize_p262"){
          // Explicit one-segment fallback, permanently recorded in QA.
          const editorialLang=String((e&&e.parameter&&e.parameter.native_audio_lang)||"");
          if(!((nativeSheetsTask==="P262-L01"&&editorialLang==="km")||
               (nativeSheetsTask==="P263-L02"&&editorialLang==="es")))
            return json_({ok:false,stage:"native_sheets",
              reason:"editorial_target_not_allowed"});
          const repair=skNQRepairLastThree_(nativeSheetsTask,editorialLang,true);
          return json_({ok:!!repair.ok,stage:"native_sheets",
            mode:"qa_editorial_finalize_p262",result:repair,
            reason:repair.reason||""});
        }
        if(nativeSheetsAction==="qa_repair_p262"){
          const lang=String((e&&e.parameter&&
            e.parameter.native_audio_lang)||"").trim();
          const repair=skNQRepairLastThree_(nativeSheetsTask,lang);
          return json_({ok:!!repair.ok,stage:"native_sheets",
            mode:"qa_repair_p262",result:repair,
            reason:repair.reason||""});
        }
        if(nativeSheetsAction==="qa_tick"){
          if(!/^P26[234]-L0[1-4]$/.test(nativeSheetsTask))
            return json_({ok:false,stage:"native_sheets",
              reason:"current_period_only"});
          const lang=String((e&&e.parameter&&
            (e.parameter.native_sheets_lang||e.parameter.native_audio_lang))||"").trim();
          if(lang && soulkeyNextSelectedCodes_(nativeSheetsTask,
              "translation").indexOf(lang)<0)
            return json_({ok:false,stage:"native_sheets",
              reason:"language_not_selected"});
          const reviewed=[],started=Date.now();
          for(let i=0;i<(/^P26[34]-/.test(nativeSheetsTask)?1:4)&&Date.now()-started<125000;i++){
            const batch=soulkeyNextQAOneBatch_(nativeSheetsTask,lang||null);
            reviewed.push({ok:!!batch.ok,
              lang:batch.lang||"",count:Number(batch.reviewed||0),
              state:batch.state||"",reason:batch.reason||batch.error||""});
            if(!batch.ok||!batch.reviewed)break;
          }
          return json_({ok:reviewed.every(function(x){return x.ok;}),
            stage:"native_sheets",mode:"qa_tick",
            task_id:nativeSheetsTask,reviewed:reviewed,diagnostics:reviewed});
        }
        const result=soulkeyNextTick(nativeSheetsTask);
        return json_({ok:!!result.ok,stage:"native_sheets",mode:"tick",
          task_id:nativeSheetsTask,result:result,
          reason:result.reason||""});
      }

      // Signed fast path for a single 261+ lesson/language. Retains the
      // native revision/QA gate, script lock and Drive-copy idempotence.
      const nativeAudioTask=String((e&&e.parameter&&
        e.parameter.native_audio_task)||"").trim();
      if(nativeAudioTask){
        const nativeAudioLang=String((e&&e.parameter&&
          e.parameter.native_audio_lang)||"").trim();
        if(!/^P\d+-L\d+(?:-R\d+)?$/.test(nativeAudioTask) ||
           Number(nativeAudioTask.match(/^P(\d+)/)[1])<261 ||
           !readTasks_().some(function(t){return t.id===nativeAudioTask;}))
          return json_({ok:false,stage:"native_audio",reason:"invalid_task"});
        if(SK_AUDIO_LANGUAGES.indexOf(nativeAudioLang)<0)
          return json_({ok:false,stage:"native_audio",reason:"invalid_language"});
        const output=soulkeyNextAudioTick(nativeAudioTask,nativeAudioLang);
        return json_(Object.assign({
          stage:"native_audio",task_id:nativeAudioTask,
          language:nativeAudioLang
        },output));
      }
      // Urgent signed, lesson-scoped continuation for incomplete P261-L02
      // Sheets translations. Preserve source hashes, daily quotas, and
      // script locks. Do not bypass the full-DRAFT gate for formal speech.
      const urgentSheetTask=String((e&&e.parameter&&e.parameter.sheet_translate_task)||"").trim();
      if(urgentSheetTask){
        if(urgentSheetTask!=="P261-L02")
          return json_({ok:false,error:"urgent_translation_task_not_allowed"});
        const batch=soulkeyNextTick(urgentSheetTask);
        let audio={ok:true,queued:false,reason:"not_checked"};
        if(batch.ok && Number(batch.translated||0)>0){
          try{audio=soulkeyAutoSheetsInitialAudioReconcile_();}
          catch(err){audio={ok:false,error:String(err&&err.message||err).slice(0,160)};}
        }
        return json_({ok:!!batch.ok,task_id:urgentSheetTask,
          stage:"sheets_translation",batch:batch,audio:audio,
          reason:batch.reason||""});
      }
      // Direct, signed, idempotent English Final -> formal MP3 dispatch.
      // This bypasses unrelated multi-language queue scanning (not security);
      // the normal TTS worker still checks source revision and video duration.
      const englishAudioTask=String((e&&e.parameter&&e.parameter.english_audio_task)||"").trim();
      if(englishAudioTask){
        const m=englishAudioTask.match(/^P(\d+)-L(\d+)$/);
        if(!m || Number(m[1])<261)
          return json_({ok:false,error:"invalid_english_audio_task"});
        const task=readTasks_().find(function(item){return item.id===englishAudioTask;});
        if(!task || String(task.en||"").trim()!=="完成")
          return json_({ok:false,error:"english_final_not_approved"});
        const folders=lessonFolders_(englishAudioTask);
        if(!cachedFileId_(folders.translation,"en.final.json"))
          return json_({ok:false,error:"english_final_drive_file_missing"});
        const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
        if(!token) return json_({ok:false,error:"github_token_missing"});
        const dispatch=dispatchWorkflowIdempotently_(
          token,englishAudioTask,"tts","","en",
          "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
        );
        if(!dispatch.ok) return json_({ok:false,error:dispatch.error||"english_audio_dispatch_failed"});
        if(!dispatch.duplicate){
          appendExecutionStatus_(englishAudioTask,"tts","queued",
            String(dispatch.workflow_run_id||(dispatch.nonce||"").slice(0,12)),0,
            "英文人工 Final 配音，原片時長驗證：en",
            "","","","","","");
        }
        return json_({ok:true,task_id:englishAudioTask,stage:"tts",
          langs:"en",queued:!dispatch.duplicate,duplicate:!!dispatch.duplicate,
          workflow_run_id:dispatch.workflow_run_id||null});
      }
      // Signed retry for the registered Chinese Final -> English stage.
      // Uses the existing private workflow secret only to enqueue a nonce-
      // scoped worker; neither the Gemini nor Google credentials are exposed.
      const sheetEnTask=String((e&&e.parameter&&e.parameter.sheet_en_task)||"").trim();
      if(sheetEnTask){
        const m=sheetEnTask.match(/^P(\d+)-L(\d+)$/);
        if(!m || Number(m[1])<260 || !readTasks_().some(function(t){return t.id===sheetEnTask;}))
          return json_({ok:false,error:"english_task_not_registered"});
        const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
        if(!token) return json_({ok:false,error:"github_token_missing"});
        const dispatch=dispatchWorkflowIdempotently_(
          token,sheetEnTask,"en","","",
          "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
        );
        if(!dispatch.ok) return json_({ok:false,error:dispatch.error||"english_dispatch_failed"});
        if(!dispatch.duplicate){
          appendExecutionStatus_(sheetEnTask,"en","queued",
            String(dispatch.workflow_run_id||dispatch.nonce.slice(0,12)),0,
            dispatch.english_source==="youtube_cc"?"正在擷取 YouTube 英文 CC":"正在使用中文定稿翻譯英文",
            "","","","","","");
        }
        return json_({ok:true,stage:"en",task_id:sheetEnTask,
          queued:!dispatch.duplicate,duplicate:!!dispatch.duplicate,
          workflow_run_id:dispatch.workflow_run_id||null});
      }
      // Sheets-first Gemma4 QA is independent from translation and TTS CPU.
      const sheetQATask=String((e&&e.parameter&&e.parameter.sheet_quality_task)||"").trim();
      const sheetQALangs=String((e&&e.parameter&&e.parameter.sheet_quality_langs)||"").trim();
      if(sheetQATask){
        const permitted=["th","es","id","vi","hi","ta","ja","ko",
          "km","bn","ne","lo","my","it","pt"];
        const selected=(sheetQALangs||permitted.join(","))
          .split(",").map(function(x){return x.trim();}).filter(Boolean);
        if(!selected.length||selected.length>15||
           new Set(selected).size!==selected.length||
           selected.some(function(x){return permitted.indexOf(x)<0;})){
          return json_({ok:false,error:"invalid_sheet_quality_languages"});
        }
        if(sheetQATask==="auto"){
          return json_(soulkeyAutoSheetQualityReconcile_(selected));
        }
        if(!/^P\d+-L\d+$/.test(sheetQATask) ||
           Number((sheetQATask.match(/^P(\d+)-/)||[])[1]||0)<260){
          return json_({ok:false,error:"invalid_sheet_quality_task"});
        }
        if(Number((sheetQATask.match(/^P(\d+)-/)||[])[1])>=266){
          const selectedNative=selected.filter(function(l){return soulkeyNextSelectedCodes_(sheetQATask,"translation").indexOf(l)>=0;});
          if(!selectedNative.length)return json_({ok:false,stage:"sheet_qa",reason:"language_not_selected"});
          const result=soulkeyNextQAOneBatch_(sheetQATask,selectedNative[0]);
          return json_({ok:!!result.ok,stage:"sheet_qa",task_id:sheetQATask,
            queued:!!result.queued,reason:result.reason||result.error||""});
        }
        const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
        if(!token) return json_({ok:false,error:"github_token_missing"});
        const dispatched=dispatchWorkflowIdempotently_(
          token,sheetQATask,"sheet_qa","",selected.join(","),
          "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
        );
        if(!dispatched.ok) return json_({ok:false,error:dispatched.error||"quality_dispatch_failed"});
        if(!dispatched.duplicate){
          appendExecutionStatus_(sheetQATask,"sheet_qa","queued",
            String(dispatched.workflow_run_id||dispatched.nonce.slice(0,12)),0,
            "Sheets-first Gemma4 independent QA: "+selected.join(","),
            "","","","","","");
        }
        return json_({ok:true,stage:"sheet_qa",task_id:sheetQATask,
          langs:selected.join(","),queued:!dispatched.duplicate,
          duplicate:!!dispatched.duplicate});
      }
      // Explicit user-authorized experiment only; not run by scheduled cron.
      const pilotLangs=String((e&&e.parameter&&e.parameter.pilot_l04_langs)||"").trim();
      const pilotTask=String((e&&e.parameter&&e.parameter.sheet_formal_task)||"P260-L04").trim();
      if(pilotLangs){
        const m=pilotTask.match(/^P(\d+)-L(\d+)$/);
        if(!m||Number(m[1])<260)
          return json_({ok:false,error:"task_not_authorized_for_sheets_tts"});
        const permitted=["th","es","id","vi","hi","ta","ja","ko",
          "km","bn","ne","lo","my","it","pt"];
        const requested=pilotLangs.split(",").map(function(x){return x.trim();})
          .filter(Boolean);
        if(!requested.length||requested.length>15||
           new Set(requested).size!==requested.length||
           requested.some(function(x){return permitted.indexOf(x)<0;})){
          return json_({ok:false,error:"invalid_pilot_language_list"});
        }
        const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
        if(!token) return json_({ok:false,error:"github_token_missing"});
        const dispatch=dispatchWorkflowIdempotently_(
          token,pilotTask,"pilot_tts","",requested.join(","),
          "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
        );
        if(!dispatch.ok) return json_({ok:false,error:dispatch.error||"pilot_dispatch_failed"});
        if(!dispatch.duplicate){
          appendExecutionStatus_(pilotTask,"pilot_tts","queued",
            String(dispatch.workflow_run_id||dispatch.nonce.slice(0,12)),0,
            "Google Sheets 初譯正式配音（保留未做 Gemma4 文字QA註記）："+requested.join(","),
            "","","","","","");
        }
        return json_({ok:true,task_id:pilotTask,stage:"pilot_tts",
          langs:requested.join(","),duplicate:!!dispatch.duplicate,
          queued:!dispatch.duplicate});
      }
      // Recovery control is only for already CANCELLED queued jobs;
      // used manually with the private webhook secret, never by cron.
      const resetTask = String((e && e.parameter && e.parameter.reset_task) || "");
      if (/^P260-L0[1-4]$/.test(resetTask)) {
        const leaseKey="AUTO_AUDIO_V2_"+resetTask;
        let lease={};
        try{lease=JSON.parse(props.getProperty(leaseKey)||"{}");}catch(_){}
        if(lease.signature){
          props.deleteProperty(dispatchLeaseKey_(
            resetTask,"tts","",lease.signature));
        }
        props.deleteProperty(leaseKey);
      }
      // Retry new-lesson Chinese starts that failed at registration time.
      // A successful dispatch removes its pending marker, so no old lesson
      // is restarted by the periodic reconciliation.
      let autoZh={ok:true,started:0,pending:0};
      try{autoZh=soulkeyAutoStartChineseReconcile_();}
      catch(e){autoZh={ok:false,error:String(e&&e.message||e).slice(0,160)};}
      // Prioritize native 261+ imports and classroom-copy recovery so
      // independent legacy reconcile stages cannot delay the missing MP3.
      // The internal 15-minute trigger and this signed 20-minute fallback
      // are serialized by soulkeyNextAudioTick's script lock.
      let nativeAudio={ok:true,reason:"not_checked"};
      try{nativeAudio=soulkeyNextAudioTick();}
      catch(e){nativeAudio={ok:false,error:String(e&&e.message||e).slice(0,160)};}
      const audio=soulkeyAutoAudioReconcile_();
      let multi={ok:true,queued:false};
      try {multi=soulkeyAutoMultiReconcile_();}
      catch(e){multi={ok:false,error:String(e&&e.message||e)};}
      let sheetSync={ok:true,queued:false};
      try {sheetSync=soulkeyAutoSheetAudioRefresh_();}
      catch(e){sheetSync={ok:false,error:String(e&&e.message||e)};}
      let initialSheetAudio={ok:true,queued:false};
      try {initialSheetAudio=soulkeyAutoSheetsInitialAudioReconcile_();}
      catch(e){initialSheetAudio={ok:false,error:String(e&&e.message||e)};}
      return json_(Object.assign({},audio,{
        multi_reconcile:multi,sheets_audio_refresh:sheetSync,
        sheets_initial_audio:initialSheetAudio,auto_zh:autoZh,
        native_audio:nativeAudio}));
    }

    if (action === "worker_report") {
      const nonce = String((e && e.parameter && e.parameter.nonce) || "").trim();
      const status = String((e && e.parameter && e.parameter.status) || "").trim();
      const message = String((e && e.parameter && e.parameter.message) || "").trim();
      return json_(workerReport_(nonce, status, message));
    }

    if (action === "worker_review_publish") {
      const nonce = String((e && e.parameter && e.parameter.nonce) || "").trim();
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const contentB64 = String((e && e.parameter && e.parameter.content_b64) || "").trim();
      return json_(workerReviewPublish_(nonce, taskId, contentB64));
    }

    if (action === "worker_english_cache_seed") {
      const nonce = String((e && e.parameter && e.parameter.nonce) || "").trim();
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      return json_(workerEnglishCacheSeed_(nonce, taskId));
    }

    if (action === "worker_translation_checkpoint_publish") {
      const nonce = String((e && e.parameter && e.parameter.nonce) || "").trim();
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const contentB64 = String((e && e.parameter && e.parameter.content_b64) || "").trim();
      return json_(workerTranslationCheckpointPublish_(nonce, taskId, contentB64));
    }

    const props = PropertiesService.getScriptProperties();
    const expectedKey = String(props.getProperty("BRIDGE_KEY") || "").trim();
    const githubToken = String(props.getProperty("GITHUB_TOKEN") || "").trim();

    const bridgeKey = String((e && e.parameter && e.parameter.bridge_key) || "").trim();

    if (!expectedKey) {
      return responseForAction_(action, {
        ok: false,
        error: "server_not_configured",
        message: "BRIDGE_KEY 尚未設定"
      });
    }

    if (!bridgeKey || bridgeKey !== expectedKey) {
      return responseForAction_(action, {
        ok: false,
        error: "unauthorized",
        message: "Bridge Key 不正確"
      });
    }

    if (action === "native_period_activate") {
      return postMessage_(soulkeyStudioActivatePeriod_(e.parameter||{}));
    }
    if (action === "native_recovery_register") {
      const req=e.parameter||{};
      return postMessage_(req.request_id?soulkeyRecoverySubmit_(req):soulkeyStudioRecoveryRegister_(req));
    }
    if (action === "native_pipeline_resume") {
      const taskId=String((e&&e.parameter&&e.parameter.task_id)||"").trim();
      try{return postMessage_(soulkeyStudioResume_(taskId));}
      catch(error){return postMessage_({source:"soulkey-bridge",type:"native_pipeline_resume_result",
        task_id:taskId,ok:false,reason:String(error&&error.message||error).slice(0,200)});}
    }

    if (action === "review_share_draft_save") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const payloadJson = String((e && e.parameter && e.parameter.payload_json) || "").trim();
      return postMessage_(reviewShareDraftSave_(taskId, payloadJson));
    }

    if (action === "review_en_draft_save") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const payloadJson = String((e && e.parameter && e.parameter.payload_json) || "").trim();
      return postMessage_(reviewEnglishDraftSave_(taskId, payloadJson));
    }

    if (action === "review_share_finalize") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const segmentsJson = String((e && e.parameter && e.parameter.segments_json) || "").trim();
      const payloadJson = String((e && e.parameter && e.parameter.payload_json) || "").trim();
      return postMessage_(
        reviewShareFinalize_(taskId, segmentsJson, payloadJson)
      );
    }

    if (action === "review_share_finalize_en") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const segmentsJson = String((e && e.parameter && e.parameter.segments_json) || "").trim();
      const payloadJson = String((e && e.parameter && e.parameter.payload_json) || "").trim();
      return postMessage_(
        reviewShareFinalizeEnglish_(taskId, segmentsJson, payloadJson)
      );
    }

    if (action === "review_finish") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const planJson = String((e && e.parameter && e.parameter.plan_json) || "").trim();
      return postMessage_(reviewFinish_(taskId, planJson));
    }

    if (action === "smoke") {
      if (!githubToken) {
        return json_({
          ok: false,
          error: "server_not_configured",
          message: "GITHUB_TOKEN 尚未設定"
        });
      }
      return dispatchSmoke_(githubToken);
    }

    if (action === "worker_setup") {
      return postMessage_(
        workflowDispatchResponse_(githubToken, WORKFLOW_WEB_WORKER_SETUP, {}, "worker_setup")
      );
    }

    if (action === "worker_secret_test") {
      return postMessage_(
        workflowDispatchResponse_(githubToken, WORKFLOW_WEB_WORKER_SECRET_TEST, {}, "worker_secret_test")
      );
    }

    if (action === "run_stage") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const stage = String((e && e.parameter && e.parameter.stage) || "").trim();
      const lang = String((e && e.parameter && e.parameter.lang) || "").trim();
      const langs = String((e && e.parameter && e.parameter.langs) || "").trim();

      if (!taskId || MACHINE_STAGES.indexOf(stage) < 0) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "run_stage",
          ok: false,
          error: "invalid_job",
          message: "task_id 或 stage 不正確"
        });
      }

      if (!readTasks_().some(function(item) { return item.id === taskId; })) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "run_stage",
          ok: false,
          error: "task_not_registered",
          message: "此課程尚未成功建立在 Google Sheets 中央任務佇列。請先重新儲存課程，確認同步後再執行。"
        });
      }

      const registeredTask=readTasks_().find(function(x){return x.id===taskId;});
      if(stage==="en" && registeredTask && Number(registeredTask.period)>=266 &&
         !readJsonFile_(lessonFolders_(taskId).transcript,"zh-TW.final.json")){
        return postMessage_({source:"soulkey-bridge",type:"run_stage",ok:false,
          error:"chinese_final_missing",task_id:taskId,stage:stage,message:"請先完成中文人工定稿。"});
      }

      if(registeredTask && Number(registeredTask.period)>=261 &&
         ["multi","tts","sheet_qa","pilot_tts","finish"].indexOf(stage)>=0){
        return postMessage_({
          source:"soulkey-bridge",type:"run_stage",ok:false,
          error:"p261_native_pipeline_only",task_id:taskId,
          message:"第261期起由內部 Sheets／Gemma4／私人配音排程接手，禁止重複派送舊版任務"
        });
      }

      if (!githubToken) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "run_stage",
          ok: false,
          error: "server_not_configured",
          message: "GITHUB_TOKEN 尚未設定"
        });
      }

      // Ensure folders before dispatch; older saved tasks may lack a period folder.
      if (stage === "zh" || stage === "asr" || stage === "metadata") {
        try {
          const registered = taskInfo_(taskId);
          const period = Number(registered.period || 0);
          const lesson = Number(
            (String(registered.lesson || "").match(/\d+/) || [])[0] || 0
          );
          if (!period || lesson < 1 || lesson > 4) {
            throw new Error("Invalid lesson number or period");
          }
          ensurePeriodStructure_(period, lesson);
        } catch (folderError) {
          return postMessage_({
            source: "soulkey-bridge", type: "run_stage", ok: false,
            error: "period_folder_unavailable",
            message: "Cloud lesson folder unavailable. Job not dispatched: "
              + String(folderError && folderError.message || folderError).slice(0, 240)
          });
        }
      }

      const dispatch = dispatchWorkflowIdempotently_(
        githubToken, taskId, stage, lang, langs, "", "", stage==="en"?e.parameter:null
      );
      if (dispatch.duplicate) {
        return postMessage_({
          source: "soulkey-bridge", type: "run_stage", ok: true,
          duplicate: true, task_id: taskId, stage: stage,
          message: "相同課程、階段與語言已送出，略過重複派工"
        });
      }
      if (!dispatch.ok) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "run_stage",
          ok: false,
          error: dispatch.error || "dispatch_failed",
          message: dispatch.message || "GitHub Actions 工作送出失敗",
          task_id: taskId, stage: stage,
          github_status: dispatch.github_status || null
        });
      }

      appendExecutionStatus_(
        taskId,
        stage,
        "queued",
        String(dispatch.workflow_run_id || dispatch.nonce.slice(0, 12)),
        0,
        dispatch.english_source==="youtube_cc" ? "正在擷取 YouTube 英文 CC" :
          dispatch.english_source==="zh_translate" ? "正在使用中文定稿翻譯英文" : "已送出 GitHub Actions，等待 Worker",
        "",
        "",
        "",
        "",
        "",
        ""
      );

      return postMessage_({
        source: "soulkey-bridge",
        type: "run_stage",
        ok: true,
        task_id: taskId,
        stage: stage,
        workflow_run_id: dispatch.workflow_run_id || null,
        english_source: dispatch.english_source || "",
        html_url: dispatch.html_url || null,
        message: dispatch.native_english ? "已送出免費原生中翻英，完成後請進行英文校稿" : "已送出 Kaggle Web Job"
      });
    }

    if (action === "review_cache_seed") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const result = seedReviewCache_(taskId, githubToken);
      result.source = "soulkey-bridge";
      result.type = "review_cache_seeded";
      return postMessage_(result);
    }

    if (action === "review_cache_seed_en") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const result = seedEnglishReviewCache_(taskId);
      result.source = "soulkey-bridge";
      result.type = "english_cache_seeded";
      return postMessage_(result);
    }

    if (action === "native_manual_review_save") {
      return postMessage_({source:"soulkey-bridge",type:"native_manual_review_result",
        ok:false,error:"foreign_language_review_is_automated"});
    }
    if(action==="glossary_candidate_dismiss"){
      const id=String(e.parameter.candidate_id||"");
      return postMessage_(Object.assign({source:"soulkey-bridge",type:"glossary_candidate_dismissed",candidate_id:id},skTermCandidateDismiss_(id)));
    }
    if (action === "glossary_upsert") {
      const term=soulkeyStudioGlossaryUpsert_({
        request_id:String(e.parameter.request_id||""),
        confirm_english:String(e.parameter.confirm_english||"")==="true",
        candidate_id:String(e.parameter.candidate_id||""),
        edit_existing:String(e.parameter.edit_existing||"")==="true",
        expected:String(e.parameter.expected||""),targets:String(e.parameter.targets||""),
        aliases:String(e.parameter.aliases||""),
        name:String((e&&e.parameter&&e.parameter.name)||""),
        en:String((e&&e.parameter&&e.parameter.en)||""),
        category:String((e&&e.parameter&&e.parameter.category)||""),
        description:String((e&&e.parameter&&e.parameter.description)||"")
      });
      return postMessage_(term);
    }

    if (action === "cc_source_get" || action === "cc_source_save") {
      return postMessage_(soulkeyCcSourceRequest_(action,e.parameter||{}));
    }

    if (action === "drive_source_get" || action === "drive_source_save") {
      const req=e.parameter||{};
      return postMessage_(soulkeyDriveSourceRequest_(action,req));
    }

    if (action === "tasks_upsert") {
      const raw = String((e && e.parameter && e.parameter.tasks_json) || "").trim();
      let items = [];
      try {
        items = JSON.parse(raw);
      } catch (_) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "tasks_saved",
          ok: false,
          error: "invalid_tasks_json"
        });
      }

      const saved = upsertTasks_(items);
      let autoCc={ok:false,results:[]};
      try{autoCc=skAutoCcPrefetch_(saved.filter(x=>x.created).map(x=>x.id),false);}
      catch(e){Logger.log("[AUTO-CC] pending "+String(e).slice(0,100));}

      // Registering a brand-new lesson also starts its Chinese source stage.
      // upsertTasks_ has released the Sheets lock before this dispatch.
      // Failed starts remain queued for the authenticated 20-minute retry.
      let autoZh={ok:true,started:0,pending:0,results:[]};
      try{
        autoZh=soulkeyAutoStartChineseReconcile_(
          saved.filter(function(x){return x.created;}).map(function(x){return x.id;})
        );
      }catch(e){
        // Course creation already succeeded. The saved pending marker allows
        // the authenticated cron to retry even if dispatch throws here.
        autoZh={ok:false,started:0,pending:saved.filter(function(x){
          return x.created;
        }).length,reason:String(e&&e.message||e).slice(0,120)};
      }
      return postMessage_({
        source: "soulkey-bridge",
        type: "tasks_saved",
        ok: true,
        tasks: saved,
        auto_zh: autoZh,auto_cc: autoCc
      });
    }

    if (action === "review_save") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const kind = String((e && e.parameter && e.parameter.kind) || "").trim();
      const segmentsJson = String((e && e.parameter && e.parameter.segments_json) || "").trim();
      const termsJson = String((e && e.parameter && e.parameter.terms_json) || "[]").trim();

      let segments = [];
      let learnedTerms = [];
      try {
        segments = JSON.parse(segmentsJson);
        learnedTerms = JSON.parse(termsJson);
      } catch (_) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "review_saved",
          ok: false,
          error: "invalid_review_json"
        });
      }

      if(taskId==="P266-L03"&&kind==="zh"&&
         props.getProperty("SOULKEY_MODAL_POLISH_IMPORT_49745660494")==="done"&&
         String(e.parameter.modal_review_revision||"")!=="49745660494")
        return postMessage_({source:"soulkey-bridge",type:"review_saved",ok:false,task_id:taskId,kind:kind,request_id:String(e.parameter.request_id||""),error:"review_revision_required",message:"請從新版 Studio 重新載入中文稿。"});
      let result;
      try {
        result = saveReview_(taskId, kind, segments, learnedTerms);
      } catch (err) {
        result = {ok:false,error:"review_save_exception",message:String(err&&err.message||err)};
      }
      result.source = "soulkey-bridge";
      result.type = "review_saved";
      result.task_id = taskId;
      result.kind = kind;
      result.request_id = String(e.parameter.request_id||"");
      return postMessage_(result);
    }

    if (action === "language_plan_save") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const planJson = String((e && e.parameter && e.parameter.plan_json) || "").trim();

      let plan = [];
      try {
        plan = JSON.parse(planJson);
      } catch (_) {
        return postMessage_({
          source: "soulkey-bridge",
          type: "language_plan_saved",
          ok: false,
          error: "invalid_plan_json"
        });
      }

      const planChanges = saveLanguagePlan_(taskId, plan);
      return postMessage_({
        source: "soulkey-bridge",
        type: "language_plan_saved",
        ok: true,
        task_id: taskId,
        plan: readLanguagePlan_(taskId),
        translation_changed: !!planChanges.translation_changed,
        audio_changed: !!planChanges.audio_changed,
        server_time: new Date().toISOString()
      });
    }

    if (action === "period_reorder") {
      const period = Number((e && e.parameter && e.parameter.period) || 0);
      const rawOrder = String((e && e.parameter && e.parameter.ordered_task_ids) || "").trim();
      const orderedTaskIds = rawOrder.split(",").map(function(x) {
        return String(x || "").trim();
      }).filter(Boolean);
      const result = reorderPeriodTasks_(period, orderedTaskIds);
      result.source = "soulkey-bridge";
      result.type = "period_reordered";
      return postMessage_(result);
    }

    if (action === "task_reschedule") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const newPeriod = Number((e && e.parameter && e.parameter.new_period) || 0);
      const newLesson = Number(
        String((e && e.parameter && e.parameter.new_lesson) || "")
          .replace(/[^0-9]/g, "")
      );
      const result = rescheduleTask_(taskId, newPeriod, newLesson);
      result.source = "soulkey-bridge";
      result.type = "task_rescheduled";
      return postMessage_(result);
    }

    if (action === "drive_names_migrate") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      const result = migrateFormalDriveNames_(taskId);
      result.source = "soulkey-bridge";
      result.type = "drive_names_migrated";
      return postMessage_(result);
    }

    if (action === "status_health") {
      const sheet = getStatusSheet_();
      return postMessage_({
        source: "soulkey-bridge",
        type: "status_health",
        ok: true,
        sheet: STATUS_SHEET_NAME,
        rows: Math.max(0, sheet.getLastRow() - 1),
        youtube_cookies_configured: !!props.getProperty("YOUTUBE_COOKIES_B64"),
        bridge_protocol: BRIDGE_PROTOCOL_VERSION, bridge_client_transport: "top-postmessage-v1", bridge_review_final_transport: "drive-authoritative-v1", drive_source_editor: true, cc_source_editor: true, english_source_choice: true, course_bundle_sources: true,
        server_time: new Date().toISOString()
      });
    }

    if (action === "language_settings") {
      return postMessage_({
        source: "soulkey-bridge",
        type: "language_settings",
        ok: true,
        languages: readLanguageSettings_(),
        server_time: new Date().toISOString()
      });
    }

    if (action === "language_plan_get") {
      const taskId = String((e && e.parameter && e.parameter.task_id) || "").trim();
      return postMessage_({
        source: "soulkey-bridge",
        type: "language_plan",
        ok: !!taskId,
        task_id: taskId,
        plan: taskId ? readLanguagePlan_(taskId) : []
      });
    }

    if (action === "status" || action === "status_batch") {
      const raw = String(
        (e && e.parameter && (e.parameter.task_ids || e.parameter.task_id)) || ""
      ).trim();
      const taskIds = raw.split(",").map(function(x) { return x.trim(); }).filter(Boolean).slice(0, 20);

      return postMessage_({
        source: "soulkey-bridge",
        type: "status_result",
        ok: !!taskIds.length,
        tasks: taskIds.length ? readStatusesWithCancelledCcRecovery_(taskIds) : {},
        server_time: new Date().toISOString()
      });
    }

    return responseForAction_(action, {
      ok: false,
      error: "unsupported_action",
      message: "不支援的 action: " + action
    });

  } catch (err) {
    return responseForAction_(
      String((e && e.parameter && e.parameter.action) || ""),
      {
        ok: false,
        error: "bridge_exception",
        message: String(err && err.message ? err.message : err)
      }
    );
  }
}

function bridgeRequest(request) {
  try {
    request = request || {};

    const props = PropertiesService.getScriptProperties();
    const expectedKey = String(props.getProperty("BRIDGE_KEY") || "").trim();
    const bridgeKey = String(request.bridge_key || "").trim();
    const action = String(request.action || "").trim();

    if (!expectedKey || !bridgeKey || bridgeKey !== expectedKey) {
      return {
        source: "soulkey-bridge",
        type: action === "status_health" ? "status_health" : "bridge_error",
        ok: false,
        error: "unauthorized",
        message: "Bridge Key 不正確"
      };
    }

    if (action === "native_recovery_receipt") {
      return soulkeyRecoveryReceipt_(request);
    }
    if (action === "native_overview_get") {
      try{return soulkeyStudioOverview_(request.task_id);}
      catch(error){
        return {source:"soulkey-bridge",type:"native_overview_status",ok:false,
          task_id:String(request.task_id||""),error:"中央讀取失敗："+String(error&&error.message||error).slice(0,120)};
      }
    }
    if (action === "native_pipeline_get") {
      return soulkeyStudioNativeStatus_(request.task_id);
    }
    if (action === "period_latest") {
      return soulkeyStudioCurrentPeriod_();
    }
    if (action === "glossary_list") {
      let candidates=[],candidate_error="";
      try{candidates=skTermCandidateList_();}catch(_){candidate_error="candidate_list_unavailable";}
      return {source:"soulkey-bridge",type:"glossary_list",ok:true,
        terms:soulkeyStudioGlossaryRows_(),candidates,candidate_error};
    }

    if (action === "status_health") {
      const sheet = getStatusSheet_();
      return {
        source: "soulkey-bridge",
        type: "status_health",
        ok: true,
        sheet: STATUS_SHEET_NAME,
        rows: Math.max(0, sheet.getLastRow() - 1),
        youtube_cookies_configured: !!props.getProperty("YOUTUBE_COOKIES_B64"),
        bridge_protocol: BRIDGE_PROTOCOL_VERSION, bridge_client_transport: "top-postmessage-v1", bridge_review_final_transport: "drive-authoritative-v1", drive_source_editor: true, cc_source_editor: true, english_source_choice: true, course_bundle_sources: true,
        server_time: new Date().toISOString()
      };
    }

    if (action === "status" || action === "status_batch") {
      const raw = String(request.task_ids || request.task_id || "").trim();
      const taskIds = raw.split(",").map(function(x) { return x.trim(); }).filter(Boolean).slice(0, 20);
      return {
        source: "soulkey-bridge",
        type: "status_result",
        ok: !!taskIds.length,
        tasks: taskIds.length ? readStatusesWithCancelledCcRecovery_(taskIds) : {},
        server_time: new Date().toISOString()
      };
    }

    if (action === "review_en_draft_status") {
      const taskId = String(request.task_id || "").trim();
      const valid = /^P\d+-L\d+$/i.test(taskId);
      if(!valid)return {
        source:"soulkey-bridge",type:"review_en_draft_status",
        ok:false,task_id:taskId,error:"invalid_task_id"
      };
      const prop=PropertiesService.getScriptProperties();
      const requestId=String(request.request_id||"");
      let ledger={};
      try { ledger=JSON.parse(String(prop.getProperty(
        "SOULKEY_EN_DRAFT_RECEIPTS_"+taskId
      )||"{}")); } catch(_) {}
      const receipt=requestId ? ledger[requestId] : null;
      let failed={};
      try { failed=JSON.parse(String(prop.getProperty(
        "SOULKEY_EN_DRAFT_FAILURE_"+taskId
      )||"{}")); }catch(_){}
      const failure=requestId && !receipt && failed.request_id===requestId?failed:null;
      const output={
        source:"soulkey-bridge",type:"review_en_draft_status",
        ok:true,task_id:taskId,
        request_id:requestId,
        committed:!!receipt,
        saved_at:receipt?String(receipt.saved_at||""):"",
        confirmed_count:receipt?Number(receipt.confirmed_count||0):0,
        error:failure?String(failure.error||""):"",
        message:failure?String(failure.message||""):""
      };
      if(String(request.include_edits||"")==="1"){
        try {
          const stored=readJsonFile_(lessonFolders_(taskId).translation,
            "en.review.edits.json");
          output.edits=stored&&stored.edits?stored.edits:{};
          output.edits_saved_at=String(stored&&stored.saved_at||"");
        }catch(err){
          output.edits_error=String(err&&err.message||err).slice(0,180);
        }
      }
      return output;
    }
    if (action === "review_cache_status") {
      const taskId = String(request.task_id || "").trim();
      const state = chineseReviewCacheRevisionState_(taskId);
      return Object.assign({
        source:"soulkey-bridge",
        type:"review_cache_status",
        ok:/^P\d+-L\d+$/i.test(taskId),
        task_id:taskId
      }, state);
    }

    if (action === "tasks_get") {
      return {
        source: "soulkey-bridge",
        type: "tasks_result",
        ok: true, english_source_choice: true, course_bundle_sources: true,
        tasks: readTasks_(),
        server_time: new Date().toISOString()
      };
    }

    if (action === "language_settings") {
      return {
        source: "soulkey-bridge",
        type: "language_settings",
        ok: true,
        languages: readLanguageSettings_(),
        server_time: new Date().toISOString()
      };
    }

    if (action === "language_plan_get") {
      const taskId = String(request.task_id || "").trim();
      return {
        source: "soulkey-bridge",
        type: "language_plan",
        ok: !!taskId,
        task_id: taskId,
        plan: taskId ? readLanguagePlan_(taskId) : []
      };
    }

    if (action === "youtube_capture_files") {
      const taskId = String(request.task_id || "").trim();
      const payload = youtubeCaptureFiles_(taskId);
      payload.source = "soulkey-bridge";
      payload.type = "youtube_capture_files";
      return payload;
    }

    if (action === "tts_share_links") {
      const taskId = String(request.task_id || "").trim();
      const payload = ttsShareLinks_(taskId,String(request.refresh_share||"")==="1");
      payload.source = "soulkey-bridge";
      payload.type = "tts_share_links";
      payload.request_id = String(request.request_id||"");
      return payload;
    }

    if (action === "course_files") {
      const taskId = String(request.task_id || "").trim();
      const payload = courseFilesOverview_(taskId);
      payload.source = "soulkey-bridge";
      payload.type = "course_files";
      return payload;
    }

    if (action === "review_load") {
      const taskId = String(request.task_id || "").trim();
      const kind = String(request.kind || "").trim();
      const chunkIndex = Math.max(0, Number(request.chunk_index || 0) || 0);
      const payload = loadReview_(taskId, kind, chunkIndex);
      payload.source = "soulkey-bridge";
      payload.type = "review_data";
      return payload;
    }

    return {
      source: "soulkey-bridge",
      type: "bridge_error",
      ok: false,
      error: "unsupported_action",
      message: "不支援的 action: " + action
    };

  } catch (err) {
    return {
      source: "soulkey-bridge",
      type: "bridge_error",
      ok: false,
      error: "bridge_exception",
      message: String(err && err.message ? err.message : err)
    };
  }
}

function authorizeSoulKeyBridge() {
  const ss = SpreadsheetApp.openById(CONTROL_SHEET_ID);
  const root = DriveApp.getFolderById(ROOT_DRIVE_FOLDER_ID);

  // 主動呼叫 UrlFetchApp，讓 Apps Script 在更換 GCP Project 後
  // 一次要求 script.external_request 權限；正式 Bridge 觸發 GitHub Actions 會用到。
  const probe = UrlFetchApp.fetch("https://api.github.com/zen", {
    method: "get",
    muteHttpExceptions: true,
    headers: {
      Accept: "application/vnd.github+json"
    }
  });

  const token = ScriptApp.getOAuthToken();

  Logger.log("Spreadsheet: " + ss.getName());
  Logger.log("Drive root: " + root.getName());
  Logger.log("External request status: " + probe.getResponseCode());
  Logger.log("OAuth token available: " + (!!token));
}

function cleanupSoulKeyExpiredProperties() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const now = Date.now();
  const keysToDelete = [];

  Object.keys(all).forEach(function(key) {
    if (key.indexOf("JOB_") !== 0) return;

    let payload = null;
    try {
      payload = JSON.parse(String(all[key] || ""));
    } catch (_) {
      keysToDelete.push(key);
      return;
    }

    const expiresAt = payload && payload.expires_at
      ? new Date(payload.expires_at).getTime()
      : NaN;

    if (!isFinite(expiresAt) || expiresAt < now) {
      keysToDelete.push(key);
    }
  });

  if (keysToDelete.length) {
    keysToDelete.forEach(function(key) {
      props.deleteProperty(key);
    });
  }

  Logger.log(
    "SoulKey runtime cleanup: deleted=" +
    keysToDelete.length +
    ", remaining=" +
    Object.keys(props.getProperties()).length
  );

  return {
    deleted: keysToDelete.length,
    remaining: Object.keys(props.getProperties()).length
  };
}

function createRuntimeJob_(taskId, stage, lang, langs) {
  // Keep Script Properties from filling up with expired one-time runtime jobs.
  cleanupSoulKeyExpiredProperties();

  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + "|" + Utilities.getUuid() + "|" + new Date().getTime()
  );
  const nonce = "job_" + Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, "");

  const payload = {
    task_id: taskId,
    stage: stage,
    lang: lang || "",
    langs: langs || "",
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + RUNTIME_TTL_MS).toISOString()
  };

  PropertiesService
    .getScriptProperties()
    .setProperty("JOB_" + nonce, JSON.stringify(payload));

  return nonce;
}

function getRuntimeJob_(nonce) {
  if (!nonce) return null;

  const props = PropertiesService.getScriptProperties();
  const key = "JOB_" + nonce;
  const raw = props.getProperty(key);
  if (!raw) return null;

  let payload = null;
  try {
    payload = JSON.parse(raw);
  } catch (_) {
    props.deleteProperty(key);
    return null;
  }

  if (!payload.expires_at || new Date(payload.expires_at).getTime() < Date.now()) {
    props.deleteProperty(key);
    return null;
  }

  return payload;
}

function activateRuntimeJob_(nonce) {
  const current = getRuntimeJob_(nonce);
  if (!current || (current.activated_at && current.stage!=="zh" && current.lang!=="cc-prefetch")) return current;

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const job = getRuntimeJob_(nonce);
    if (!job) return null;
    const props=PropertiesService.getScriptProperties();
    let leaseKey="",lease=null;
    if(job.stage==="zh"||job.lang==="cc-prefetch"){
      leaseKey=dispatchLeaseKey_(job.task_id,job.stage,job.lang||"",job.langs||"");
      try{lease=JSON.parse(props.getProperty(leaseKey)||"null");}catch(_){}
      // Old queued Kaggle versions must never receive credentials after a
      // newer dispatch supersedes them or the central task is retired.
      if(!lease||lease.nonce!==nonce)return null;
    }
    if(job.activated_at)return job;
    const now = Date.now();
    job.activated_at = new Date(now).toISOString();
    job.expires_at = new Date(now + ACTIVE_RUNTIME_TTL_MS).toISOString();
    PropertiesService.getScriptProperties()
      .setProperty("JOB_" + nonce, JSON.stringify(job));
    if(leaseKey){
      lease.expires_at=job.expires_at;lease.expires_at_ms=new Date(job.expires_at).getTime();
      props.setProperty(leaseKey,JSON.stringify(lease));
    }
    return job;
  } finally {
    lock.releaseLock();
  }
}

function workerRuntime_(nonce) {
  const job = activateRuntimeJob_(nonce);
  if (!job) {
    return {
      ok: false,
      error: "invalid_or_expired_nonce",
      message: "Runtime nonce 不存在或已過期"
    };
  }

  const props = PropertiesService.getScriptProperties();

  return {
    ok: true,
    task_id: job.task_id,
    stage: job.stage,
    english_source: job.stage==="en" ? (["cc-refresh","cc-prefetch"].includes(job.lang)?"youtube_cc":"zh_translate") : "",
    lang:job.lang||"",
    cc_identity:job.lang==="cc-prefetch"?job.cc_identity:null,
    google_access_token: ScriptApp.getOAuthToken(),
    gemini_api_key: String(props.getProperty("GEMINI_API_KEY") || ""),
    nvidia_api_key: String(props.getProperty("NVIDIA_API_KEY") || ""),
    youtube_cookies_b64: String(props.getProperty("YOUTUBE_COOKIES_B64") || ""),
    bridge_protocol: BRIDGE_PROTOCOL_VERSION, bridge_client_transport: "top-postmessage-v1", bridge_review_final_transport: "drive-authoritative-v1", drive_source_editor: true, cc_source_editor: true, english_source_choice: true, course_bundle_sources: true,
    expires_at: job.expires_at
  };
}

/**
 * Restore pre-10/28 automatic text-to-speech handoff.
 * A language may be spoken only when approved by Gemma 4 semantic QA,
 * or is the original approved English Final. Unapproved Google Translate
 * pilot cells and stale translation files are never used for formal audio.
 *
 * Each invocation queues at most one lesson; the TTS callback queues the
 * next lesson. Per-lesson retry lease protects GitHub Actions concurrency.
 */
/**
 * Idempotent recovery for Gemma 4 multilingual QA after cancelled/expired
 * GitHub jobs. English Finals, old outputs and persistent Drive checkpoints
 * remain authoritative. An active CPU multi worker holds one global slot,
 * so another lesson cannot wait until its short-lived runtime token expires.
 */
function soulkeyAutoMultiReconcile_() {
  const props=PropertiesService.getScriptProperties();
  const githubToken=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!githubToken) return {ok:false,reason:"github_token_not_configured"};
  const now=Date.now();
  const registered=readTasks_();
  const newest=soulkeyNextActivePeriod_(registered);
  const currentPeriodRows=registered.filter(function(t){return Number(t.period)===newest;});
  const slotKey="AUTO_MULTI_GLOBAL_V2";
  let slot={};
  try{slot=JSON.parse(props.getProperty(slotKey)||"{}");}catch(_){}
  if(Number(slot.expires_at_ms||0)>now){
    return {ok:true,queued:false,reason:"multi_slot_active",task_id:slot.task_id};
  }
  const allTasks=currentPeriodRows.filter(function(t){
    return Number(t.period)>=260 && String(t.en||"").trim()==="完成"
      && /^P\d+-L\d+$/.test(String(t.id||""));
  });
  // Restart previously cancelled P260-L03/L04 before retrying partial L01/L02.
  allTasks.sort(function(a,b){
    const priority={ "P260-L03":0,"P260-L04":1,"P260-L01":2,"P260-L02":3 };
    const pa=Object.prototype.hasOwnProperty.call(priority,a.id)?priority[a.id]:4;
    const pb=Object.prototype.hasOwnProperty.call(priority,b.id)?priority[b.id]:4;
    return pa-pb || Number(b.period)-Number(a.period) ||
      String(a.id).localeCompare(String(b.id));
  });
  const maxTasks=Math.min(allTasks.length,12);
  for(let i=0;i<maxTasks;i++){
    const task=allTasks[i];
    try {
      const cooldownKey="AUTO_MULTI_V2_"+task.id;
      let cooldown={};
      try{cooldown=JSON.parse(props.getProperty(cooldownKey)||"{}");}catch(_){}
      if(Number(cooldown.expires_at_ms||0)>now) continue;
      const folders=lessonFolders_(task.id);
      if(!cachedFileId_(folders.translation,"en.final.json")) continue;
      const allLangs=readLanguagePlan_(task.id)
        .filter(function(x){
          return x.transcript_enabled && x.language_code!=="en";
        })
        .map(function(x){return String(x.language_code||"").trim();})
        .filter(Boolean);
      if(!allLangs.length) continue;
      const qa=readJsonFile_(folders.translation,"gemini.qa.json")||{};
      const approved=new Set(
        (qa.status==="complete"||qa.status==="needs_review") &&
        Array.isArray(qa.approved_languages) ? qa.approved_languages : []
      );
      const missing=allLangs.filter(function(x){return !approved.has(x);});
      if(!missing.length) continue;
      // Translate/check all selected languages so gemini.qa.json maintains
      // the complete QA manifest. The checkpoint skips already approved rows.
      const languages=allLangs.join(",");
      const dispatch=dispatchWorkflowIdempotently_(
        githubToken,task.id,"multi","",languages,
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
      );
      if(!dispatch.ok) return {ok:false,task_id:task.id,reason:dispatch.error||"dispatch_failed"};
      const until=now+5.5*60*60*1000;
      props.setProperty(slotKey,JSON.stringify({
        task_id:task.id,expires_at_ms:until,queued_at:new Date(now).toISOString()
      }));
      props.setProperty(cooldownKey,JSON.stringify({
        expires_at_ms:until,missing_at_queue:missing.length
      }));
      if(!dispatch.duplicate){
        appendExecutionStatus_(task.id,"multi","queued",
          String(dispatch.workflow_run_id||dispatch.nonce.slice(0,12)),0,
          "自動續跑 Gemma 4 多語 QA："+missing.join(","),
          "","","","","","");
      }
      return {ok:true,task_id:task.id,queued:!dispatch.duplicate,
        pending_languages:missing.join(",")};
    }catch(e){
      Logger.log("[AUTO-MULTI] "+task.id+" "+String(e&&e.message||e).slice(0,300));
    }
  }
  return {ok:true,queued:false};
}

// Scheduled QA dispatcher: selects only recently registered lessons with
// approved English and a Google Sheets export. It never edits formal TTS.
function soulkeyAutoSheetQualityReconcile_(languages) {
  const props=PropertiesService.getScriptProperties();
  const githubToken=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!githubToken) return {ok:false,stage:"sheet_qa",reason:"github_token_missing"};
  const now=Date.now();
  const registered=readTasks_()||[];
  const active=soulkeyNextActivePeriod_(registered);
  const all=registered.filter(function(t){
    return Number(t.period)===active && Number(t.period)>=260 && String(t.en||"").trim()==="完成" &&
      /^P\d+-L\d+$/.test(String(t.id||""));
  }).sort(function(a,b){
    return Number(b.period)-Number(a.period) || String(a.id).localeCompare(String(b.id));
  }).slice(0,8);
  for(let i=0;i<all.length;i++){
    const task=all[i];
    try{
      const folders=lessonFolders_(task.id);
      if(!cachedFileId_(folders.translation,"en.final.json")) continue;
      // Do not consume a long QA cooldown before any complete draft exists.
      // P262+ can then be reviewed promptly after its first language finishes.
      const initialDrafts=cachedChildFolder_(folders.translation,
        "AppsScript初譯-待QA");
      if(!initialDrafts)continue;
      // Follow the lesson's saved language plan, NOT the hourly workflow's
      // legacy all-15 fallback. Only complete DRAFTs can consume Gemma4.
      const enabled=soulkeyNextSelectedCodes_(task.id,"translation");
      const complete=enabled.filter(function(lang){
        return languages.indexOf(lang)>=0 &&
          !!cachedFileId_(initialDrafts,task.id+"-"+lang+
            "-google-translate-DRAFT.json");
      });
      if(!complete.length)continue;
      if(Number(task.period)>=266){
        const result=soulkeyNextQAOneBatch_(task.id,null);
        return {ok:!!result.ok,stage:"sheet_qa",task_id:task.id,queued:!!result.queued,
          reason:result.reason||result.error||""};
      }
      // A later language can start QA without waiting for the previous
      // language's one-hour cooldown. Repeated identical selections dedupe.
      const signature=complete.slice().sort().join("_");
      const key="AUTO_SHEETS_QA_V2_"+task.id+"_"+signature;
      let retry={};
      try{retry=JSON.parse(props.getProperty(key)||"{}");}catch(_){}
      if(Number(retry.expires_at_ms||0)>now)continue;
      const gate=readJsonFile_(folders.translation,"sheets.qa.publish_gate.json");
      if(gate && gate.semantic_review_ready===true) continue;
      const dispatched=dispatchWorkflowIdempotently_(
        githubToken,task.id,"sheet_qa","",complete.join(","),
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
      );
      if(!dispatched.ok) return {ok:false,stage:"sheet_qa",
        task_id:task.id,reason:dispatched.error||"dispatch_failed"};
      props.setProperty(key,JSON.stringify({
        expires_at_ms:now+(Number(task.period)>=262?60:240)*60*1000,
        queued_at:new Date(now).toISOString()}));
      if(!dispatched.duplicate){
        appendExecutionStatus_(task.id,"sheet_qa","queued",
          String(dispatched.workflow_run_id||dispatched.nonce.slice(0,12)),0,
          "Scheduled Sheets-first Gemma4 risk-based QA","","","","","","");
      }
      return {ok:true,stage:"sheet_qa",task_id:task.id,
        queued:!dispatched.duplicate,duplicate:!!dispatched.duplicate,
        langs:complete.join(",")};
    }catch(e){
      Logger.log("[SHEETS-QA AUTO] "+task.id+" "+String(e&&e.message||e).slice(0,200));
    }
  }
  return {ok:true,stage:"sheet_qa",queued:false,reason:"up_to_date_or_cooldown"};
}

// Only refresh audio for a language already approved by independent
// Sheets/Gemma4 QA whose verified MP3 still uses an older text SHA.
function soulkeyAutoSheetAudioRefresh_() {
  const props=PropertiesService.getScriptProperties();
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token) return {ok:false,reason:"github_token_missing"};
  const now=Date.now();
  const registered=readTasks_();
  const newest=soulkeyNextActivePeriod_(registered);
  const currentPeriodRows=registered.filter(function(t){return Number(t.period)===newest;});
  const allowed=["th","es","id","vi","hi","ta","ja","ko",
    "km","bn","ne","lo","my","it","pt"];
  const tasks=currentPeriodRows.filter(function(t){
    return Number(t.period)>=260 &&
       String(t.en||"").trim()==="完成" &&
       /^P\d+-L\d+$/.test(String(t.id||""));
  }).sort(function(a,b){
    return Number(b.period)-Number(a.period)||String(a.id).localeCompare(String(b.id));
  }).slice(0,8);
  for(let i=0;i<tasks.length;i++){
    const task=tasks[i];
    try{
      const folders=lessonFolders_(task.id);
      const gate=readJsonFile_(folders.translation,"sheets.qa.publish_gate.json");
      if(!gate || gate.task_id!==task.id || !Array.isArray(gate.audio_blockers))
        continue;
      const requested=Array.from(new Set(gate.audio_blockers
        .map(function(x){return String(x.lang||"");})
        .filter(function(x){return allowed.indexOf(x)>=0;})));
      if(!requested.length) continue;
      const signature=requested.join(",");
      const leaseKey="AUTO_SHEETS_AUDIO_SYNC_V1_"+task.id;
      let lease={};
      try{lease=JSON.parse(props.getProperty(leaseKey)||"{}");}catch(_){}
      if(Number(lease.expires_at_ms||0)>now && lease.signature===signature)
        continue;
      const result=dispatchWorkflowIdempotently_(
        token,task.id,"pilot_tts","",signature,
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
      );
      if(!result.ok) return {ok:false,reason:result.error||"dispatch_failed"};
      props.setProperty(leaseKey,JSON.stringify({
        signature:signature,expires_at_ms:now+3*60*60*1000}));
      if(!result.duplicate)
        appendExecutionStatus_(task.id,"pilot_tts","queued",
          String(result.workflow_run_id||result.nonce.slice(0,12)),0,
          "Automatically rebuild only QA-corrected speech blocks: "+signature,
          "","","","","","");
      return {ok:true,task_id:task.id,queued:!result.duplicate,langs:signature};
    }catch(e){
      Logger.log("[SHEETS-AUDIO] "+task.id+" "+String(e&&e.message||e).slice(0,180));
    }
  }
  return {ok:true,queued:false};
}

// Recover initial Google Sheets audio for every registered P261+ lesson.
// P262+ release is QA-gated; P261 already-delivered artifacts are preserved.
// Existing verified MP3s/approved timing previews are never regenerated.
function soulkeyAutoSheetsInitialAudioReconcile_() {
  const props=PropertiesService.getScriptProperties();
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token) return {ok:false,reason:"github_token_missing"};
  const now=Date.now();
  const registered=readTasks_();
  const newest=soulkeyNextActivePeriod_(registered);
  const currentPeriodRows=registered.filter(function(t){return Number(t.period)===newest;});
  const tasks=currentPeriodRows.filter(function(t){
    return Number(t.period)>=261 && /^P\d+-L\d+$/.test(String(t.id||"")) &&
      String(t.en||"").trim()==="完成";
  }).sort(function(a,b){
    const newer=Number(b.period)-Number(a.period);
    if(newer)return newer;
    if(a.id==="P261-L02" && b.id!=="P261-L02")return -1;
    if(b.id==="P261-L02" && a.id!=="P261-L02")return 1;
    return String(a.id).localeCompare(String(b.id));
  }).slice(0,24);
  for(let i=0;i<tasks.length;i++){
    const task=tasks[i];
    // Respect the saved lesson plan or the six-language default.
    const langs=soulkeyNextSelectedCodes_(task.id,"audio").filter(function(lang){
      return lang!=="en";
    });
    try{
      const folders=lessonFolders_(task.id);
      if(!cachedFileId_(folders.translation,"en.final.json")) continue;
      const draftFolder=cachedChildFolder_(folders.translation,"AppsScript初譯-待QA");
      const audioFolder=cachedChildFolder_(folders.lesson,"04_音檔");
      if(!draftFolder || !audioFolder) continue;
      const missing=langs.filter(function(lang){
        const name=task.id+"-"+lang+"-google-translate-DRAFT.json";
        if(!cachedFileId_(draftFolder,name)) return false;
        // P262+: never dispatch an unreviewed DRAFT to a formal MP3.
        // The TTS worker also rechecks exact QA/source revision identity.
        if(Number(task.period)>=262){
          const qa=readJsonFile_(folders.translation,"sheets.qa."+lang+".json");
          const approved=cachedFileId_(folders.translation,
            "sheets.qa.approved."+lang+".json");
          if(!qa || qa.state!=="approved_risk_based" || !approved)
            return false;
        }
        const manifest=readJsonFile_(audioFolder,lang+".tts_manifest.json")||{};
        const state=String(manifest.status||"");
        if(state==="done" && cachedFileId_(audioFolder,lang+".mp3"))
          return false;
        if(state==="needs_review" && cachedFileId_(audioFolder,lang+".preview.mp3"))
          return false;
        return true;
      });
      if(!missing.length) continue;
      const signature=missing.join(",");
      const key="AUTO_P261_SHEETS_INITIAL_AUDIO_V1_"+task.id;
      let old={};
      try{old=JSON.parse(props.getProperty(key)||"{}");}catch(_){}
      if(old.signature===signature && Number(old.expires_at_ms||0)>now)
        continue;
      const dispatched=dispatchWorkflowIdempotently_(
        token,task.id,"pilot_tts","",signature,
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
      );
      if(!dispatched.ok) return {ok:false,stage:"pilot_tts",
        task_id:task.id,reason:dispatched.error||"dispatch_failed"};
      props.setProperty(key,JSON.stringify({
        signature:signature,expires_at_ms:now+60*60*1000,
        queued_at:new Date(now).toISOString()
      }));
      if(!dispatched.duplicate){
        appendExecutionStatus_(task.id,"pilot_tts","queued",
          String(dispatched.workflow_run_id||(dispatched.nonce||"").slice(0,12)),0,
          "P261+ 自動補齊 Google Sheets 多語配音："+signature,
          "","","","","","");
      }
      return {ok:true,stage:"pilot_tts",task_id:task.id,
        queued:!dispatched.duplicate,duplicate:!!dispatched.duplicate,
        langs:signature};
    }catch(e){
      Logger.log("[AUTO-NEXT-SHEETS-AUDIO] "+task.id+" "+
        String(e&&e.message||e).slice(0,200));
    }
  }
  return {ok:true,stage:"pilot_tts",queued:false,
    reason:"no_missing_authorized_audio_or_cooldown"};
}

function soulkeyAutoAudioReconcile_() {
  const props=PropertiesService.getScriptProperties();
  const githubToken=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!githubToken) return {ok:false,reason:"github_token_not_configured"};
  const now=Date.now();
  const registered=readTasks_();
  const newest=soulkeyNextActivePeriod_(registered);
  const currentPeriodRows=registered.filter(function(t){return Number(t.period)===newest;});
  const tasks=currentPeriodRows
    .filter(function(t){return Number(t.period)>=260 &&
      String(t.en||"").trim()==="完成" &&
      /^P\d+-L\d+$/.test(String(t.id||""));})
    .sort(function(a,b){return Number(b.period)-Number(a.period) ||
      String(a.id).localeCompare(String(b.id));}).slice(0,8);
  for(let i=0;i<tasks.length;i++){
    const task=tasks[i];
    try {
      const folders=lessonFolders_(task.id);
      if(!cachedFileId_(folders.translation,"en.final.json")) continue;
      const plan=readLanguagePlan_(task.id);
      const selected=plan.filter(function(p){return p.audio_enabled;})
        .map(function(p){return String(p.language_code||"").trim();});
      // P261+ must produce human-approved English Final speech even if its
      // language-plan rows have not been initialized by the legacy Studio UI.
      // An explicit English audio_enabled=false still takes precedence.
      const englishPlan=plan.find(function(p){
        return String(p.language_code||"").trim()==="en";
      });
      if(Number(task.period)>=261 &&
         (!englishPlan || englishPlan.audio_enabled) &&
         selected.indexOf("en")<0) selected.unshift("en");
      if(!selected.length) continue;
      const qa=readJsonFile_(folders.translation,"gemini.qa.json")||{};
      const accepted=new Set(
        qa.status==="needs_review"||qa.status==="complete"
        ? (Array.isArray(qa.approved_languages)?qa.approved_languages:[])
        : []);
      const audioFolder=cachedChildFolder_(folders.lesson,"04_音檔");
      const allowed=selected.filter(function(lang){
        if(lang!=="en"&&!accepted.has(lang)) return false;
        // Already delivered or left for human duration review: don't retry.
        const completed=cachedFileId_(audioFolder,lang+".tts_manifest.json") &&
          (cachedFileId_(audioFolder,lang+".mp3") ||
           cachedFileId_(audioFolder,lang+".preview.mp3"));
        return !completed;
      });
      if(!allowed.length) continue;
      const signature=allowed.join(",");
      const leaseKey="AUTO_AUDIO_V2_"+task.id;
      let lease={};
      try{lease=JSON.parse(props.getProperty(leaseKey)||"{}");}catch(_){}
      if(lease.signature===signature &&
          Number(lease.expires_at_ms||0)>now) continue;
      // Never run an unapproved language simply because another language
      // already passed. Downstream TTS also verifies the English SHA.
      const dispatched=dispatchWorkflowIdempotently_(
        githubToken,task.id,"tts","",signature,
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec");
      if(!dispatched.ok) {
        Logger.log("[AUTO-AUDIO] dispatch failed "+task.id+" "+
          String(dispatched.error||"unknown"));
        return {ok:false,task_id:task.id,reason:dispatched.error||"dispatch_failed"};
      }
      props.setProperty(leaseKey,JSON.stringify({
        signature:signature,expires_at_ms:now+3*60*60*1000,
        queued_at:new Date(now).toISOString()
      }));
      if(!dispatched.duplicate){
        appendExecutionStatus_(task.id,"tts","queued",
          String(dispatched.workflow_run_id||dispatched.nonce.slice(0,12)),
          0,"自動配音派工："+signature,"","","","","","");
      }
      Logger.log("[AUTO-AUDIO] queued "+task.id+" "+signature);
      return {ok:true,task_id:task.id,langs:signature,
        duplicate:!!dispatched.duplicate};
    }catch(err){
      Logger.log("[AUTO-AUDIO] "+task.id+" "+
        String(err&&err.message||err).slice(0,240));
    }
  }
  return {ok:true,queued:false};
}

function workerReport_(nonce, status, message) {
  const job = getRuntimeJob_(nonce);
  if(job&&job.stage==="zh")return soulkeyChineseReport_(nonce,status,message);
  if(job&&job.stage==="en"&&job.lang==="cc-prefetch")return skCcPrefetchReport_(nonce,status,message);
  if (!job) {
    return {
      ok: false,
      error: "invalid_or_expired_nonce"
    };
  }

  const normalized = String(status || "").trim().toLowerCase();
  if (["running", "needs_review", "done", "error"].indexOf(normalized) < 0) {
    return {
      ok: false,
      error: "unsupported_worker_status"
    };
  }

  if(job.stage==="en" && job.lang==="cc-refresh"){
    if(normalized==="error")message="未取得可用的 YouTube 英文 CC。已停止，未使用中文翻譯。請到英文校稿重試或確認切換來源。";
    if(normalized==="needs_review")message="已取得 YouTube 英文 CC，請進行英文校稿。";
    if(normalized==="running")message="正在擷取 YouTube 英文 CC。";
  }
  appendExecutionStatus_(
    job.task_id,
    job.stage,
    normalized,
    "web-" + nonce.slice(0, 12),
    normalized === "running" ? 1 : (normalized === "needs_review" ? 95 : (normalized === "done" ? 100 : "")),
    message || "",
    normalized === "running" ? nowText_() : "",
    ["needs_review", "done", "error"].indexOf(normalized) >= 0 ? nowText_() : "",
    normalized === "error" ? "web_worker_error" : "",
    normalized === "error" ? message || "" : "",
    "",
    ""
  );

  if (["done", "error", "needs_review"].indexOf(normalized) >= 0) {
    releaseDispatchLease_(job, nonce);
    if(job.stage==="multi"){
      const props=PropertiesService.getScriptProperties();
      const slotKey="AUTO_MULTI_GLOBAL_V2";
      let slot={};
      try{slot=JSON.parse(props.getProperty(slotKey)||"{}");}catch(_){}
      if(slot.task_id===job.task_id){
        props.deleteProperty(slotKey);
        const cooldownKey="AUTO_MULTI_V2_"+job.task_id;
        if(normalized==="done") props.deleteProperty(cooldownKey);
        else props.setProperty(cooldownKey,JSON.stringify({
          expires_at_ms:Date.now()+90*60*1000,
          last_terminal_status:normalized
        }));
      }
    }
  }
  // A single approved language need not wait for all fifteen siblings.
  // Also reconcile on legitimate multi heartbeats to recover earlier lessons
  // whose multi stage finished before this deployment.
  let autoAudio=null;
  if ((job.stage==="multi" &&
       ["running","done","needs_review"].indexOf(normalized)>=0) ||
      (job.stage==="en" && normalized==="done") ||
      (job.stage==="tts" &&
       ["done","error","needs_review"].indexOf(normalized)>=0)) {
    try { autoAudio=soulkeyAutoAudioReconcile_(); }
    catch(e){Logger.log("[AUTO-AUDIO] "+String(e&&e.message||e));}
  }
  if(job.stage==="multi"&&["done","error","needs_review"].indexOf(normalized)>=0){
    try {soulkeyAutoMultiReconcile_();}
    catch(e){Logger.log("[AUTO-MULTI] "+String(e&&e.message||e));}
  }

  return {
    ok: true,
    task_id: job.task_id,
    stage: job.stage,
    status: normalized,
    auto_audio: autoAudio
  };
}

// The Chinese job authorization must be retired as well as the GitHub lease.
function soulkeyChineseReport_(nonce,status,message){
  const lock=LockService.getScriptLock();
  lock.waitLock(30000);
  try{
    const job=getRuntimeJob_(nonce);
    if(!job||job.stage!=="zh")return {ok:false,error:"invalid_or_expired_nonce"};
    const props=PropertiesService.getScriptProperties();
    const key=dispatchLeaseKey_(job.task_id,"zh",job.lang||"",job.langs||"");
    let lease=null;
    try{lease=JSON.parse(props.getProperty(key)||"null");}catch(_){}
    if(!lease||lease.nonce!==nonce)return {ok:false,error:"superseded_chinese_job"};
    const state=String(status||"").trim().toLowerCase();
    if(!["running","needs_review","done","error"].includes(state))return {ok:false,error:"unsupported_worker_status"};
    if(state!=="error"&&!job.activated_at)return {ok:false,error:"worker_not_activated"};
    appendExecutionStatus_(job.task_id,"zh",state,"web-"+nonce.slice(0,12),
      state==="running"?1:state==="needs_review"?95:state==="done"?100:"",
      message||"",state==="running"?nowText_():"",state==="running"?"":nowText_(),
      state==="error"?"web_worker_error":"",state==="error"?message||"":"","","");
    if(state==="error"&&job.activated_at&&String(message||"").indexOf("Kaggle Kernel 執行失敗")===0){
      // An outer polling failure is not proof that the actual worker stopped.
      // Preserve its authorization and lease until its own terminal report or expiry.
      return {ok:true,task_id:job.task_id,stage:"zh",status:"worker_state_unconfirmed"};
    }
    if(state!=="running"){
      props.deleteProperty("JOB_"+nonce);
      releaseDispatchLease_(job,nonce);
    }
    return {ok:true,task_id:job.task_id,stage:"zh",status:state};
  }finally{lock.releaseLock();}
}
// Explicit recovery for the current incident only. Refuse to touch any
// started worker, existing manuscript, other course, or changed video.
function soulkeyRecoverUnstartedChinese_(id,apply){
  if(id!=="P265-L04")return {ok:false,reason:"outside_incident_scope"};
  const lock=LockService.getScriptLock();
  lock.waitLock(30000);
  const props=PropertiesService.getScriptProperties();
  let retired=0,valid=0;
  try{
    const rows=readTasks_(),task=rows.find(function(t){return t.id===id;});
    if(!task||task.url!=="https://youtu.be/dOz0wc1Ej6g"||task.asr||task.zh_review||task.en)
      return {ok:false,reason:"source_or_manuscript_state_changed"};
    const folders=lessonFolders_(id);
    if(readJsonFile_(folders.transcript,"segments.json")||readJsonFile_(folders.transcript,"zh-TW.final.json")||
       readJsonFile_(folders.transcript,"polish_report.json"))
      return {ok:false,reason:"existing_manuscript_protected"};
    const markerKey="SOULKEY_ZH_RECOVERY_ONCE_20261209_"+id;
    if(props.getProperty(markerKey))return {ok:true,reason:"recovery_already_requested"};
    const all=props.getProperties(),keys=[];
    Object.keys(all).filter(function(k){return k.indexOf("JOB_")===0;}).forEach(function(k){
      let j=null;try{j=JSON.parse(all[k]);}catch(_){}
      if(j&&j.task_id===id&&["zh","asr","polish","batch"].includes(j.stage)){
        if(j.activated_at&&new Date(j.expires_at).getTime()>Date.now())valid++;
        else if(!j.activated_at&&j.stage==="zh")keys.push(k);
        else if(!j.activated_at&&new Date(j.expires_at).getTime()>Date.now())valid++;
      }
    });
    if(valid)return {ok:false,reason:"activated_worker_present",active:valid};
    if(!apply)return {ok:true,reason:"unstarted_only",retired_candidates:keys.length};
    if(!keys.length)return {ok:false,reason:"no_unstarted_job_to_retire"};
    if(!String(props.getProperty("GITHUB_TOKEN")||"").trim())
      return {ok:false,reason:"github_token_missing"};
    props.setProperty(markerKey,new Date().toISOString());
    // Revoke first, under the same lock used to activate a worker.
    keys.forEach(function(k){
      const j=JSON.parse(all[k]);props.deleteProperty(k);
      releaseDispatchLease_(j,k.slice(4));retired++;
    });
    if(!retired)return {ok:false,reason:"no_unstarted_job_to_retire"};
  }finally{lock.releaseLock();}
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token)return {ok:false,reason:"github_token_missing",retired:retired};
  const response=dispatchWorkflowIdempotently_(token,id,"zh","","");
  if(response.ok&&!response.duplicate){
    appendExecutionStatus_(id,"zh","queued",String(response.workflow_run_id||response.nonce.slice(0,12)),
      0,"已撤銷未啟動舊工作，接續獨立 Gemini 中文辨識","","","","","","");
  }
  return {ok:!!response.ok,reason:response.ok?(response.duplicate?"already_dispatched":"recovery_dispatched"):"dispatch_failed",
    retired:retired,workflow_run_id:response.workflow_run_id||null};
}

function reviewShareTokenKey_(token) {
  return "REVIEW_SHARE_TOKEN_" + String(token || "");
}

function reviewShareTaskKey_(taskId) {
  return "REVIEW_SHARE_TASK_" + String(taskId || "");
}

function createReviewShare_(taskId) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  const props = PropertiesService.getScriptProperties();
  const oldToken = String(
    props.getProperty(reviewShareTaskKey_(normalizedTaskId)) || ""
  ).trim();

  if (oldToken) {
    props.deleteProperty(reviewShareTokenKey_(oldToken));
  }

  const token = (
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "")
  ).slice(0, 48);
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);

  props.setProperty(
    reviewShareTokenKey_(token),
    JSON.stringify({
      task_id: normalizedTaskId,
      created_at: createdAt.toISOString(),
      expires_at: expiresAt.toISOString()
    })
  );
  props.setProperty(reviewShareTaskKey_(normalizedTaskId), token);

  return {
    ok: true,
    task_id: normalizedTaskId,
    token: token,
    expires_at: expiresAt.toISOString()
  };
}

function validateReviewShare_(token, taskId) {
  const normalizedTaskId = String(taskId || "").trim();
  const normalizedToken = String(token || "").trim();

  if (!normalizedToken || !normalizedTaskId) {
    return { ok: false, error: "missing_share_token" };
  }

  const props = PropertiesService.getScriptProperties();
  const activeToken = String(
    props.getProperty(reviewShareTaskKey_(normalizedTaskId)) || ""
  ).trim();

  if (!activeToken || activeToken !== normalizedToken) {
    return {
      ok: false,
      error: "share_token_invalid",
      message: "這個編輯連結已失效，請向管理者取得新的連結。"
    };
  }

  const raw = String(
    props.getProperty(reviewShareTokenKey_(normalizedToken)) || ""
  ).trim();
  if (!raw) {
    return {
      ok: false,
      error: "share_token_invalid",
      message: "這個編輯連結已失效。"
    };
  }

  let grant = null;
  try {
    grant = JSON.parse(raw);
  } catch (_) {
    return { ok: false, error: "share_token_corrupt" };
  }

  if (String(grant.task_id || "") !== normalizedTaskId) {
    return { ok: false, error: "share_task_mismatch" };
  }

  const expires = new Date(String(grant.expires_at || "")).getTime();
  if (!expires || expires <= Date.now()) {
    props.deleteProperty(reviewShareTokenKey_(normalizedToken));
    props.deleteProperty(reviewShareTaskKey_(normalizedTaskId));
    return {
      ok: false,
      error: "share_token_expired",
      message: "這個編輯連結已過期，請向管理者取得新的連結。"
    };
  }

  return { ok: true, grant: grant };
}

function normalizedReviewSharePayload_(taskId, payloadJson) {
  let payload = null;
  try {
    payload = JSON.parse(String(payloadJson || ""));
  } catch (_) {
    return { ok: false, error: "invalid_payload_json" };
  }

  if (!payload || !Array.isArray(payload.segments) || !payload.segments.length) {
    return { ok: false, error: "empty_segments" };
  }

  if (payload.segments.length > 5000) {
    return { ok: false, error: "too_many_segments" };
  }

  const segments = payload.segments.map(function(x, i) {
    const start = Number(x.start || 0);
    const end = Number(x.end || start);
    return {
      id: Number(x.id !== undefined ? x.id : i),
      start: start,
      end: Math.max(start, end),
      time: String(x.time || formatPlainTime_(start)),
      raw: String(x.raw || ""),
      text: String(x.text || ""),
      flags: Array.isArray(x.flags)
        ? x.flags.map(function(v) { return String(v || ""); }).filter(Boolean)
        : [],
      confirmed: x.confirmed === true,
      source_en: String(x.source_en || ""),
      en_text: (x.en_text === undefined || x.en_text === null ? String(x.source_en || "") : String(x.en_text)),
      en_confirmed: x.en_confirmed === true,
      base_request_id:String(x.base_request_id||"").slice(0,90),
      // English passages have their own boundaries. Preserve the original
      // Chinese-to-English pairing across saves and reloads.
      pre_aligned: x.pre_aligned === true,
      zh_ids: Array.isArray(x.zh_ids)
        ? x.zh_ids.map(Number).filter(Number.isFinite)
        : [Number(x.id !== undefined ? x.id : i)]
    };
  });

  return {
    ok: true,
    payload: {
      version: 5,
      task_id: String(taskId || "").trim(),
        save_request_id: String(payload.save_request_id || "").slice(0,90),
        confirmed_segment_ids: Array.isArray(payload.confirmed_segment_ids)
          ? payload.confirmed_segment_ids.map(Number) : [],
      draft_saved_at: new Date().toISOString(),
      zh_finalized_at: String(payload.zh_finalized_at || payload.finalized_at || ""),
      en_finalized_at: String(payload.en_finalized_at || ""),
      english_cc_available: payload.english_cc_available === true,
      english_cc_language: String(payload.english_cc_language || ""),
      english_cc_source: String(payload.english_cc_source || ""),
      source_video_id: String(payload.source_video_id || ""),
      alignment_method: String(payload.alignment_method || ""),
      total_segments: segments.length,
      segments: segments
    }
  };
}

function publishReviewSharePayload_(taskId, payload) {
  if(taskId==="P266-L03"||Number((/^P(\d+)-/.exec(taskId)||[])[1])>=267){
    const folder=lessonFolders_(taskId).transcript;
    const manifest=readJsonFile_(folder,"zh-TW.review.manifest.json");
    const raw=readJsonFile_(folder,"segments.json");
    if(!manifest||!raw||!Array.isArray(raw.segments)||payload.segments.length!==manifest.total_segments||
       !payload.segments.every(function(x,i){const r=raw.segments[i];return r&&x.id===r.id&&x.start===r.start&&x.end===r.end;}))
      return {ok:false,error:"private_review_layout_mismatch"};
    writeTextFile_(folder,"zh-TW.modal-review-draft.json",JSON.stringify(payload),"application/json");
    return {ok:true,drive_only:true};
  }
  const props = PropertiesService.getScriptProperties();
  const githubToken = String(props.getProperty("GITHUB_TOKEN") || "").trim();
  if (!githubToken) {
    return {
      ok: false,
      error: "github_token_missing",
      message: "GITHUB_TOKEN 尚未設定"
    };
  }

  const path = "studio-review-cache/" + taskId + "/zh.json";
  const contentB64 = Utilities.base64Encode(
    JSON.stringify(payload),
    Utilities.Charset.UTF_8
  );
  return githubUpsertBase64_(
    githubToken,
    path,
    contentB64,
    "Save shared review draft for " + taskId
  );
}

function reviewShareDraftSave_(taskId, payloadJson) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      source: "soulkey-bridge",
      type: "review_share_draft_saved",
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  try {
    taskInfo_(normalizedTaskId);
  } catch (err) {
    return {
      source: "soulkey-bridge",
      type: "review_share_draft_saved",
      ok: false,
      error: "task_not_found",
      message: String(err && err.message ? err.message : err)
    };
  }

  const normalized = normalizedReviewSharePayload_(
    normalizedTaskId,
    payloadJson
  );
  if (!normalized.ok) {
    normalized.source = "soulkey-bridge";
    normalized.type = "review_share_draft_saved";
    return normalized;
  }

  if(normalizedTaskId==="P266-L03"&&
     PropertiesService.getScriptProperties().getProperty("SOULKEY_MODAL_POLISH_IMPORT_49745660494")==="done"&&
     String(JSON.parse(payloadJson).modal_review_revision||"")!=="49745660494")
    return {source:"soulkey-bridge",type:"review_share_draft_saved",ok:false,error:"review_revision_required"};
  const official=readJsonFile_(
    lessonFolders_(normalizedTaskId).transcript, "zh-TW.final.json"
  );
  if(official && Array.isArray(official.segments) && official.segments.length){
    const authoritative=new Map();
    official.segments.forEach(function(x,i){
      authoritative.set(Number(x.id===undefined?i:x.id),String(x.text||""));
    });
    if(official.segments.length!==normalized.payload.segments.length){
      return {source:"soulkey-bridge",type:"review_share_draft_saved",
        ok:false,error:"final_segment_layout_mismatch",
        message:"中文 Final 段數與草稿不一致，已阻止舊草稿覆蓋；請重新載入課程"};
    }
    normalized.payload.segments=normalized.payload.segments.map(function(x){
      const id=Number(x.id);
      return authoritative.has(id) ? Object.assign({},x,{
        text:authoritative.get(id),confirmed:true
      }):x;
    });
    normalized.payload.zh_finalized_at=String(official.finalized_at||"");
  }
  const published = publishReviewSharePayload_(
    normalizedTaskId,
    normalized.payload
  );
  if(published.ok){
    PropertiesService.getScriptProperties().setProperty(
      "SOULKEY_ZH_EDIT_STARTED_" + normalizedTaskId,
      String(normalized.payload.draft_saved_at||new Date().toISOString())
    );
  }
  if(official && published.ok){
    noteChineseReviewCacheResult_(
      normalizedTaskId,
      String(official.finalized_at||""),published
    );
  }
  return {
    source: "soulkey-bridge",
    type: "review_share_draft_saved",
    ok: !!published.ok,
    task_id: normalizedTaskId,
    saved_at: normalized.payload.draft_saved_at,
    error: published.error || "",
    message: published.ok
      ? "進度已儲存"
      : (published.message || "進度儲存失敗")
  };
}

/** Merge ONLY reviewed English rows. SKC owns the lesson; multiple editors
 * must not replace the entire manuscript with stale snapshots. */
function mergeEnglishConfirmedDraft_(existing, incoming, confirmedIds) {
  if(!Array.isArray(confirmedIds) || !confirmedIds.length ||
     confirmedIds.length>5000) throw new Error("missing_confirmed_segment_ids");
  const selected={};
  confirmedIds.forEach(function(id) {
    const n=Number(id);
    if(!Number.isSafeInteger(n)||n<0) throw new Error("invalid_confirmed_segment_id");
    selected[String(n)]=true;
  });
  const incomingMap={};
  incoming.segments.forEach(function(item){
    incomingMap[String(item.id)]=item;
  });
  const oldRows=existing&&Array.isArray(existing.segments)&&existing.segments.length
    ? existing.segments : null;
  // Each save sends only the confirmed row, not hundreds of paragraphs.
  // Bootstrap the first cloud draft from the authoritative review timeline.
  const sourceRows=oldRows||incoming.base_segments||incoming.segments;
  const found={};
  const merged=sourceRows.map(function(old) {
    const key=String(old.id);
    if(!selected[key]) return old;
    const next=incomingMap[key];
    if(!next || next.en_confirmed!==true)
      throw new Error("confirmed_segment_not_present_"+key);
    found[key]=true;
    return Object.assign({},old,{
      en_text:String(next.en_text||""),
      en_confirmed:true,
      source_en:String(next.source_en||old.source_en||"")
    });
  });
  Object.keys(selected).forEach(function(key){
    if(!found[key])throw new Error("confirmed_segment_layout_mismatch_"+key);
  });
  return Object.assign({},oldRows?existing:incoming,{
    task_id:incoming.task_id,
    save_request_id:incoming.save_request_id,
    draft_saved_at:new Date().toISOString(),
    total_segments:merged.length,
    segments:merged
  });
}

function reviewEnglishDraftSave_(taskId, payloadJson) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      source: "soulkey-bridge",
      type: "english_review_draft_saved",
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  try {
    taskInfo_(normalizedTaskId);
  } catch (err) {
    return {
      source: "soulkey-bridge",
      type: "english_review_draft_saved",
      ok: false,
      error: "task_not_found",
      message: String(err && err.message ? err.message : err)
    };
  }

  const normalized = normalizedReviewSharePayload_(
    normalizedTaskId,
    payloadJson
  );
  if (!normalized.ok) {
    normalized.source = "soulkey-bridge";
    normalized.type = "english_review_draft_saved";
    return normalized;
  }

  // Serialize all English confirmations across browsers and merge only
  // this request's rows. Existing Drive content is always authoritative.
  const requested=normalized.payload.confirmed_segment_ids;
  if(!Array.isArray(requested)||!requested.length){
    return {source:"soulkey-bridge",type:"english_review_draft_saved",
      ok:false,task_id:normalizedTaskId,
      request_id:String(normalized.payload.save_request_id||""),
      error:"client_upgrade_required",
      message:"為防止跨裝置覆蓋，請備份目前修改後重新開啟最新版 Studio"};
  }
  const props=PropertiesService.getScriptProperties();
  const requestId=String(normalized.payload.save_request_id||"");
  let savedAt="";
  let confirmedCount=0;
  const lock=LockService.getScriptLock();
  let locked=false;
  try {
    lock.waitLock(20000);
    locked=true;
    const folders=lessonFolders_(normalizedTaskId);
    if(Number((normalizedTaskId.match(/^P(\d+)-/)||[])[1])>=266){
      const latest=readLatestStatuses_([normalizedTaskId]);
      const stages=(latest[normalizedTaskId]||{}).stages||{};
      if(!readJsonFile_(folders.transcript,"zh-TW.final.json")||
         (stages.en&&["stale","queued","running"].includes(stages.en.status)))
        throw new Error("english_source_stale");
    }
    // One independent durable map of human-confirmed paragraphs.
    // Do NOT require en.json/en.final.json/en.review.draft.json to exist.
    const stored=readJsonFile_(folders.translation,"en.review.edits.json")||{};
    const edits=stored.edits&&typeof stored.edits==="object"
      ? Object.assign({},stored.edits):{};
    const incoming={};
    normalized.payload.segments.forEach(function(row){
      incoming[String(row.id)]=row;
    });
    requested.forEach(function(raw){
      const id=Number(raw);
      if(!Number.isSafeInteger(id)||id<0)throw new Error("invalid_segment_id");
      const row=incoming[String(id)];
      if(!row||row.en_confirmed!==true)
        throw new Error("confirmed_segment_missing_"+id);
      const existing=edits[String(id)];
      const repeated=existing &&
        String(existing.request_id||"")===requestId &&
        String(existing.en_text)===String(row.en_text);
      if(existing && !repeated &&
         String(existing.request_id||"")!==String(row.base_request_id||""))
        throw new Error("edit_conflict_reload_required_"+id);
      edits[String(id)]={
        en_text:String(row.en_text),
        en_confirmed:true,
        request_id:requestId,
        updated_at:new Date().toISOString()
      };
    });
    const now=new Date().toISOString();
    const complete={
      version:1,task_id:normalizedTaskId,saved_at:now,edits:edits
    };
    writeTextFile_(folders.translation,"en.review.edits.json",
      JSON.stringify(complete),"application/json",normalizedTaskId);
    // Do not claim success until Drive content was actually read back.
    const verified=readJsonFile_(folders.translation,"en.review.edits.json");
    requested.forEach(function(raw){
      const key=String(Number(raw)),seen=verified&&verified.edits&&verified.edits[key];
      if(!seen||seen.request_id!==requestId ||
         String(seen.en_text)!==String(incoming[key].en_text))
        throw new Error("drive_readback_mismatch_"+key);
    });
    savedAt=now;
    confirmedCount=Object.keys(edits).length;
    let ledger={};
    try { ledger=JSON.parse(String(props.getProperty(
      "SOULKEY_EN_DRAFT_RECEIPTS_"+normalizedTaskId
    )||"{}")); }catch(_){}
    ledger[requestId]={saved_at:now,confirmed_count:confirmedCount};
    const recent=Object.keys(ledger).slice(-45);
    const pruned={};
    recent.forEach(function(k){pruned[k]=ledger[k];});
    props.setProperty("SOULKEY_EN_DRAFT_RECEIPTS_"+normalizedTaskId,
      JSON.stringify(pruned));
    // Compatibility with the previous one-receipt endpoint.
    props.setProperty("SOULKEY_EN_DRAFT_RECEIPT_"+normalizedTaskId,
      JSON.stringify({
        request_id:requestId,saved_at:now,confirmed_count:confirmedCount
      }));
  } catch(err) {
    const detail=String(err&&err.message||err);
    const message=detail.indexOf("edit_conflict_reload_required_")>=0
      ? "這一句已由其他裝置更新，請先核對雲端最新文字再重新確認。"
      : "Google Drive 草稿儲存失敗："+detail;
    try {
      props.setProperty("SOULKEY_EN_DRAFT_FAILURE_"+normalizedTaskId,
        JSON.stringify({
          request_id:requestId,at:new Date().toISOString(),
          error:"drive_save_failed",message:message.slice(0,350)
        }));
    }catch(_){}
    return {
      source:"soulkey-bridge",type:"english_review_draft_saved",
      ok:false,task_id:normalizedTaskId,request_id:requestId,
      error:"drive_save_failed",message:message
    };
  } finally {
    if(locked) lock.releaseLock();
  }
  return {
    source:"soulkey-bridge",type:"english_review_draft_saved",
    ok:true,github_synced:false,task_id:normalizedTaskId,
    request_id:requestId,saved_at:savedAt,
    message:"該句英文已寫入 Drive 並完成回讀核對"
  };
}

function reviewShareFinalize_(taskId, segmentsJson, payloadJson) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      source: "soulkey-bridge",
      type: "review_share_finalized",
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  let segments = [];
  try {
    segments = JSON.parse(String(segmentsJson || ""));
  } catch (_) {
    return {
      source: "soulkey-bridge",
      type: "review_share_finalized",
      ok: false,
      error: "invalid_segments_json"
    };
  }

  const normalized = normalizedReviewSharePayload_(
    normalizedTaskId,
    payloadJson
  );
  if (!normalized.ok) {
    normalized.source = "soulkey-bridge";
    normalized.type = "review_share_finalized";
    return normalized;
  }

  if(normalizedTaskId==="P266-L03"&&
     PropertiesService.getScriptProperties().getProperty("SOULKEY_MODAL_POLISH_IMPORT_49745660494")==="done"&&
     String(JSON.parse(payloadJson).modal_review_revision||"")!=="49745660494")
    return {source:"soulkey-bridge",type:"review_share_finalized",ok:false,error:"review_revision_required"};
  const saved = saveReview_(normalizedTaskId, "zh", segments, []);
  if (!saved.ok) {
    saved.source = "soulkey-bridge";
    saved.type = "review_share_finalized";
    return saved;
  }

  return {
    source: "soulkey-bridge",
    type: "review_share_finalized",
    ok: true,
    task_id: normalizedTaskId,
    segment_count: segments.length,
    finalized_at: saved.finalized_at,
    cache_ready: saved.zh_cache_ready === true,
    message: saved.zh_cache_ready
      ? "中文定稿與 GitHub 快取完成。請進入中英對照。"
      : "中文已安全定稿在 Google Drive；GitHub 快取正在排隊修復。"
  };
}

function reviewShareFinalizeEnglish_(taskId, segmentsJson, payloadJson) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      source: "soulkey-bridge",
      type: "review_share_en_finalized",
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  let segments = [];
  try {
    segments = JSON.parse(String(segmentsJson || ""));
  } catch (_) {
    return {
      source: "soulkey-bridge",
      type: "review_share_en_finalized",
      ok: false,
      error: "invalid_segments_json"
    };
  }

  const normalized = normalizedReviewSharePayload_(
    normalizedTaskId,
    payloadJson
  );
  if (!normalized.ok) {
    normalized.source = "soulkey-bridge";
    normalized.type = "review_share_en_finalized";
    return normalized;
  }

  if (!normalized.payload.zh_finalized_at) {
    return {
      source: "soulkey-bridge",
      type: "review_share_en_finalized",
      ok: false,
      error: "zh_not_finalized",
      message: "請先完成中文定稿。"
    };
  }

  const saved = saveReview_(normalizedTaskId, "en", segments, []);
  if (!saved.ok) {
    saved.source = "soulkey-bridge";
    saved.type = "review_share_en_finalized";
    return saved;
  }

  normalized.payload.en_finalized_at = new Date().toISOString();
  // saveReview_ has already published the authoritative en.final.json cache.
  // Do not overwrite it with an in-flight draft.

  return {
    source: "soulkey-bridge",
    type: "review_share_en_finalized",
    ok: true,
    task_id: normalizedTaskId,
    segment_count: segments.length,
    finalized_at: normalized.payload.en_finalized_at,
    message: "英文定稿完成。接著選擇需要的逐字稿與音檔。"
  };
}

function reviewFinish_(taskId, planJson) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  let plan = [];
  try {
    plan = JSON.parse(String(planJson || "[]"));
  } catch (_) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: "invalid_plan_json"
    };
  }

  if (!Array.isArray(plan)) plan = [];

  try {
    taskInfo_(normalizedTaskId);
  } catch (err) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: "task_not_found",
      message: String(err && err.message ? err.message : err)
    };
  }

  const folders = lessonFolders_(normalizedTaskId);
  if (!cachedFileId_(folders.translation, "en.final.json")) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: "english_final_missing",
      message: "找不到 en.final.json，請先完成英文定稿。"
    };
  }

  const languageSettings = readLanguageSettings_();
  const enabledByCode = {};
  languageSettings.forEach(function(lang) {
    enabledByCode[String(lang.code || "").trim()] = lang;
  });
  const allowed = ["en"].concat(
    languageSettings
      .map(function(lang) { return String(lang.code || "").trim(); })
      .filter(function(code) { return !!code && code !== "en"; })
  );
  const clean = [];
  plan.forEach(function(item) {
    const code = String(item && item.language_code || "").trim();
    if (allowed.indexOf(code) < 0) return;

    const transcriptEnabled = code === "en"
      ? true
      : !!item.transcript_enabled;
    const languageSetting = enabledByCode[code] || null;
    const audioEnabled = !!item.audio_enabled &&
      (code === "en" || !!(languageSetting && languageSetting.can_tts));

    clean.push({
      language_code: code,
      language_name: String(item.language_name || code),
      transcript_enabled: transcriptEnabled || audioEnabled,
      transcript_source: code === "en" ? "human" : "ai",
      audio_enabled: audioEnabled,
      audio_source: audioEnabled ? "tts" : String(item.audio_source || "tts")
    });
  });

  saveLanguagePlan_(normalizedTaskId, clean);

  const translateLangs = clean
    .filter(function(x) {
      return x.language_code !== "en" && x.transcript_enabled;
    })
    .map(function(x) { return x.language_code; });

  const audioLangs = clean
    .filter(function(x) { return x.audio_enabled; })
    .map(function(x) { return x.language_code; });

  if (!translateLangs.length && !audioLangs.length) {
    appendExecutionStatus_(
      normalizedTaskId,
      "finish",
      "done",
      "human-" + new Date().getTime(),
      100,
      "中英文 Final 已完成；沒有勾選額外輸出",
      "",
      nowText_(),
      "",
      "",
      "",
      new Date().toISOString()
    );
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: true,
      task_id: normalizedTaskId,
      translate_langs: [],
      audio_langs: [],
      message: "沒有勾選額外輸出；中英文 Final 已完成。"
    };
  }

  const props = PropertiesService.getScriptProperties();
  const githubToken = String(props.getProperty("GITHUB_TOKEN") || "").trim();
  if (!githubToken) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: "github_token_missing",
      message: "GITHUB_TOKEN 尚未設定"
    };
  }

  // Restore pre-10/28 automatic pipeline: run the Gemma 4 CPU multi stage
  // first. The Bridge callback queues independently approved-language TTS.
  // If this plan needs audio only, start verified TTS without retranslation.
  const initialStage = translateLangs.length ? "multi" : "tts";
  const initialLangs = (translateLangs.length ? translateLangs : audioLangs).join(",");
  const dispatch = dispatchWorkflowIdempotently_(
    githubToken, normalizedTaskId, initialStage, "", initialLangs
  );
  if (dispatch.duplicate) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: true,
      duplicate: true,
      task_id: normalizedTaskId,
      translate_langs: translateLangs,
      audio_langs: audioLangs,
      message: "相同課程輸出工作已送出，略過重複派工"
    };
  }
  if (!dispatch.ok) {
    return {
      source: "soulkey-bridge",
      type: "review_finish_queued",
      ok: false,
      error: dispatch.error || "dispatch_failed",
      message: "輸出工作送出失敗"
    };
  }

  appendExecutionStatus_(
    normalizedTaskId,
    initialStage,
    "queued",
    String(dispatch.workflow_run_id || dispatch.nonce.slice(0, 12)),
    0,
    "已送出最終輸出工作",
    "",
    "",
    "",
    "",
    "",
    ""
  );

  return {
    source: "soulkey-bridge",
    type: "review_finish_queued",
    ok: true,
    task_id: normalizedTaskId,
    translate_langs: translateLangs,
    audio_langs: audioLangs,
    workflow_run_id: dispatch.workflow_run_id || null,
    message: "已送出翻譯與音檔工作。"
  };
}


function githubPathEncode_(path) {
  return String(path || "").split("/").map(function(part) {
    return encodeURIComponent(part);
  }).join("/");
}

function githubUpsertBase64_(githubToken,path,contentB64,message){
  let last={ok:false,error:"github_publish_unknown"};
  for(let attempt=0;attempt<3;attempt++){
    try{
      last=githubUpsertBase64Once_(
        githubToken,path,contentB64,message
      );
      if(last.ok) return last;
      const status=Number(last.github_status||0);
      if([408,409,422,429,500,502,503,504].indexOf(status)<0){
        return last;
      }
    }catch(err){
      last={ok:false,error:"github_publish_exception",
        message:String(err)};
    }
    if(attempt<2) Utilities.sleep(350*(attempt+1));
  }
  return last;
}

function githubUpsertBase64Once_(githubToken, path, contentB64, message) {
  if (!githubToken) {
    return {
      ok: false,
      error: "github_token_missing",
      message: "GITHUB_TOKEN 尚未設定"
    };
  }

  const encodedPath = githubPathEncode_(path);
  const baseUrl =
    "https://api.github.com/repos/" + OWNER + "/" + REPO +
    "/contents/" + encodedPath;

  let currentSha = "";
  const getResponse = UrlFetchApp.fetch(
    baseUrl + "?ref=" + encodeURIComponent(REF),
    {
      method: "get",
      headers: {
        Authorization: "Bearer " + githubToken,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10"
      },
      muteHttpExceptions: true
    }
  );

  const getStatus = getResponse.getResponseCode();
  if (getStatus === 200) {
    try {
      currentSha = String(JSON.parse(getResponse.getContentText()).sha || "");
    } catch (_) {}
  } else if (getStatus !== 404) {
    return {
      ok: false,
      error: "github_cache_lookup_failed",
      github_status: getStatus,
      github_body: String(getResponse.getContentText() || "").slice(0, 800)
    };
  }

  const body = {
    message: message || ("Update " + path),
    content: contentB64,
    branch: REF
  };
  if (currentSha) body.sha = currentSha;

  const putResponse = UrlFetchApp.fetch(baseUrl, {
    method: "put",
    contentType: "application/json",
    payload: JSON.stringify(body),
    headers: {
      Authorization: "Bearer " + githubToken,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10"
    },
    muteHttpExceptions: true
  });

  const status = putResponse.getResponseCode();
  if (status !== 200 && status !== 201) {
    return {
      ok: false,
      error: "github_cache_publish_failed",
      github_status: status,
      github_body: String(putResponse.getContentText() || "").slice(0, 800)
    };
  }

  let result = {};
  try {
    result = JSON.parse(putResponse.getContentText());
  } catch (_) {}

  return {
    ok: true,
    path: path,
    sha: result && result.content ? result.content.sha || "" : "",
    commit_sha: result && result.commit ? result.commit.sha || "" : ""
  };
}

function workerReviewPublish_(nonce, taskId, contentB64) {
  const job = getRuntimeJob_(nonce);
  if (!job) {
    return {
      ok: false,
      error: "invalid_or_expired_nonce",
      message: "Runtime nonce 不存在或已過期"
    };
  }

  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  if (String(job.task_id || "").trim() !== normalizedTaskId) {
    return {
      ok: false,
      error: "task_mismatch",
      message: "Runtime task 與發佈 task 不一致"
    };
  }

  if (!contentB64) {
    return {
      ok: false,
      error: "empty_review_cache",
      message: "沒有可發佈的人工定稿快取內容"
    };
  }

  const props = PropertiesService.getScriptProperties();
  const githubToken = String(props.getProperty("GITHUB_TOKEN") || "").trim();
  if(normalizedTaskId==="P266-L03"||Number((/^P(\d+)-/.exec(normalizedTaskId)||[])[1])>=267)return {ok:true,drive_only:true,task_id:normalizedTaskId};
  const path = "studio-review-cache/" + normalizedTaskId + "/zh.json";

  // Re-running AI polish can publish an obsolete snapshot after a human
  // finished zh-TW.final.json. Never downgrade an approved Chinese Final.
  const finalized=readJsonFile_(
    lessonFolders_(normalizedTaskId).transcript, "zh-TW.final.json"
  );
  if(finalized && Array.isArray(finalized.segments) &&
     finalized.segments.length){
    return seedReviewCache_(normalizedTaskId,githubToken);
  }
  if(props.getProperty("SOULKEY_ZH_EDIT_STARTED_"+normalizedTaskId)){
    return {ok:true,skipped:true,task_id:normalizedTaskId,
      message:"保留較新的人工中文草稿；略過 AI 舊快取發布"};
  }

  const result = githubUpsertBase64_(
    githubToken,
    path,
    contentB64,
    "Publish review cache for " + normalizedTaskId
  );
  // Background AI polish uses the same durable retry mechanism. Its Drive
  // files are never reprocessed just because a GitHub upload failed.
  noteChineseReviewCacheResult_(normalizedTaskId,"",result);

  result.task_id = normalizedTaskId;
  result.raw_url =
    "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/" +
    REF + "/" + path;
  return result;
}

function workerTranslationCheckpointPublish_(nonce, taskId, contentB64) {
  const job = getRuntimeJob_(nonce);
  if (!job) {
    return {
      ok: false,
      error: "invalid_or_expired_nonce",
      message: "Runtime nonce 不存在或已過期"
    };
  }

  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  if (String(job.task_id || "").trim() !== normalizedTaskId) {
    return {
      ok: false,
      error: "task_mismatch",
      message: "Runtime task 與 checkpoint task 不一致"
    };
  }

  if (!contentB64) {
    return {
      ok: false,
      error: "empty_translation_checkpoint",
      message: "沒有可發佈的翻譯 checkpoint 內容"
    };
  }

  const props = PropertiesService.getScriptProperties();
  const githubToken = String(props.getProperty("GITHUB_TOKEN") || "").trim();
  const path =
    "translation-shadow-cache/" + normalizedTaskId + "/gemini/checkpoint.json";

  const result = githubUpsertBase64_(
    githubToken,
    path,
    contentB64,
    "Publish Gemini translation checkpoint for " + normalizedTaskId
  );

  result.task_id = normalizedTaskId;
  result.raw_url =
    "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/" +
    REF + "/" + path;
  return result;
}

function publishEnglishReviewCachePayload_(taskId, payload) {
  if(taskId==="P266-L03"||Number((/^P(\d+)-/.exec(taskId)||[])[1])>=267)return {ok:true,drive_only:true};
  // English passages are grouped separately from the short Chinese segments.
  // NEVER write these rows into /zh.json: doing so would overwrite the
  // 400+ Chinese sentence editor with only ~40 English paragraphs.
  const token = String(
    PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN") || ""
  ).trim();
  return githubUpsertBase64_(
    token,
    "studio-review-cache/" + taskId + "/en.json",
    Utilities.base64Encode(JSON.stringify(payload), Utilities.Charset.UTF_8),
    "Update fast English review cache for " + taskId
  );
}

/**
 * Automatic bilingual paragraph pairing for every completed Chinese Final.
 * Keep English sentence boundaries while assigning each Chinese Final segment
 * exactly once. This is deterministic and does not invoke any AI/GPU service.
 */
function alignEnglishReviewParagraphs_(chinese, englishCues, metadata) {
  const zh = (chinese || []).filter(function(x) {
    return String(x.text || "").trim() && Number.isFinite(Number(x.start));
  }).slice().sort(function(a,b){ return Number(a.start)-Number(b.start); });
  const cues = (englishCues || []).filter(function(x){
    return String(x.text || "").trim() && Number.isFinite(Number(x.start));
  }).slice().sort(function(a,b){ return Number(a.start)-Number(b.start); });
  if (!zh.length || !cues.length) return null;

  const sentences = [];
  let pending = [];
  function flushSentence() {
    if (!pending.length) return;
    sentences.push({
      start:pending[0].start,
      end:pending[pending.length-1].end,
      text:pending.map(function(x){return x.text;}).join(" ").replace(/\s+/g," ").trim()
    });
    pending=[];
  }
  cues.forEach(function(cue) {
    const text=String(cue.text||"").replace(/\s+/g," ").trim();
    const start=Number(cue.start||0);
    const end=Math.max(start,Number(cue.end||start));
    let from=0;
    // One CC line may contain the end of one English sentence AND the start
    // of the next. Keep both rather than cutting at the subtitle boundary.
    const endings=/[.!?](?=\s|["'”]|$)/g;
    let match;
    while ((match=endings.exec(text))!==null) {
      const to=match.index+1;
      const part=text.slice(from,to).trim();
      if (part) {
        pending.push({
          start:start+(end-start)*(from/text.length),
          end:start+(end-start)*(to/text.length),
          text:part
        });
        flushSentence();
      }
      from=to;
    }
    const rest=text.slice(from).trim();
    if(rest) pending.push({
      start:start+(end-start)*(from/text.length),
      end:end,
      text:rest
    });
  });
  flushSentence();
  if (!sentences.length) return null;

  const paragraphs=[];
  for(let i=0;i<sentences.length;){
    let last=i;
    while (
      last+1<sentences.length &&
      sentences[last].end-sentences[i].start<22 &&
      sentences[last+1].end-sentences[i].start<=35
    ) last++;
    paragraphs.push({
      start:sentences[i].start,
      end:sentences[last].end,
      text:sentences.slice(i,last+1).map(function(x){return x.text;}).join(" ")
    });
    i=last+1;
  }

  if(paragraphs.length>zh.length) return null;
  const rows=[];
  let previous=-1;
  paragraphs.forEach(function(en,g) {
    let boundary=zh.length-1;
    if(g<paragraphs.length-1){
      const remaining=paragraphs.length-g-1;
      let score=Infinity;
      for(let j=previous+1;j<zh.length-remaining;j++){
        const stop=Number(zh[j].end||zh[j].start||0);
        const gap=Math.min(3,Math.max(0,Number(zh[j+1].start||0)-stop));
        const complete=/[。？！.!?]$/.test(String(zh[j].text||"").trim());
        const candidate=Math.abs(stop-en.end)-0.18*gap-(complete?0.5:0);
        if(candidate<score){score=candidate;boundary=j;}
      }
    }
    const chunk=zh.slice(previous+1,boundary+1);
    if(!chunk.length) throw new Error("Chinese alignment group is empty");
    const start=Number(chunk[0].start||0);
    rows.push({
      id:Number(chunk[0].id===undefined?previous+1:chunk[0].id),
      start:start,
      end:Number(chunk[chunk.length-1].end||start),
      time:formatPlainTime_(start),
      text:chunk.map(function(x){return String(x.text||"").trim();}).join(""),
      source_en:en.text,
      en_text:en.text,
      en_confirmed:false,
      pre_aligned:true,
      zh_ids:chunk.map(function(x,j){return Number(x.id===undefined?previous+j+1:x.id);}),
      cc_start:Math.round(en.start*1000)/1000,
      cc_end:Math.round(en.end*1000)/1000
    });
    previous=boundary;
  });

  // A failed alignment must never be published or overwrite human edits.
  const joinedZh=zh.map(function(x){return String(x.text||"").trim();}).join("");
  const outZh=rows.map(function(x){return x.text;}).join("");
  const joinedEn=sentences.map(function(x){return x.text;}).join(" ");
  const outEn=rows.map(function(x){return x.en_text;}).join(" ");
  if(joinedZh!==outZh || joinedEn!==outEn) {
    throw new Error("English alignment content integrity failed");
  }
  return {
    version:6,
    task_id:String(metadata.task_id||""),
    generated_at:new Date().toISOString(),
    alignment_method:"english_sentence_chinese_time_v1",
    source_video_id:String(metadata.video_id||""),
    zh_finalized_at:String(metadata.zh_finalized_at||""),
    english_cc_available:metadata.is_cc===true,
    english_cc_language:"en",
    english_cc_source:metadata.is_cc===true?"youtube_caption":"ai_translation",
    total_segments:rows.length,
    original_zh_segments:zh.length,
    original_en_cc_cues:cues.length,
    segments:rows
  };
}

function workerEnglishCacheSeed_(nonce, taskId) {
  const runtime=getRuntimeJob_(nonce);
  const normalized=String(taskId||"").trim();
  if(!runtime || !/^P\d+-L\d+$/i.test(normalized) ||
     String(runtime.task_id||"")!==normalized) {
    return {ok:false,error:"worker_english_cache_unauthorized"};
  }
  return seedEnglishReviewCache_(normalized);
}

function skEnglishReviewMode_(id){
  const rows=readTasks_().filter(row=>row.id===id);
  if(rows.length!==1 || !["","youtube_cc","zh_translate"].includes(rows[0].english_source||""))
    throw new Error("無法核對本堂英文來源，請重新同步。");
  return rows[0].english_source||"";
}

function seedEnglishReviewCache_(taskId) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {ok:false,error:"invalid_task_id"};
  }
  const folders = lessonFolders_(normalizedTaskId);
  const chinese = readJsonFile_(folders.transcript, "zh-TW.final.json");
  const englishFinal = readJsonFile_(folders.translation, "en.final.json");
  const englishDraft = readJsonFile_(folders.translation, "en.review.draft.json");
  if (!chinese || !Array.isArray(chinese.segments) || !chinese.segments.length) {
    return {ok:false,error:"review_files_missing",message:"找不到中文人工定稿"};
  }
  if (!englishFinal && !englishDraft) {
    // Only an untagged legacy lesson can use legacy source detection.
    const sourceMode=skEnglishReviewMode_(normalizedTaskId);
    const cc=sourceMode==="zh_translate"?null:readJsonFile_(folders.source,"youtube.en.json");
    const ai=sourceMode==="youtube_cc"?null:readJsonFile_(folders.translation,"en.json");
    const source=(cc && Array.isArray(cc.segments) && cc.segments.length) ? cc
      : (ai && Array.isArray(ai.segments) && ai.segments.length ? ai : null);
    if(!source) return {
      ok:false,error:"english_source_not_ready",
      message:"尚無 English CC／AI 英譯；待英文來源完成後建立快取"
    };
    const aligned=alignEnglishReviewParagraphs_(
      chinese.segments,source.segments,{
        task_id:normalizedTaskId,
        zh_finalized_at:String(chinese.finalized_at||""),
        video_id:String(cc && source===cc ? cc.video_id||"" : ""),
        is_cc:source===cc
      }
    );
    if(!aligned) return {ok:false,error:"english_align_empty"};
    return publishEnglishReviewCachePayload_(normalizedTaskId,aligned);
  }
  // Preserve the exact human-edited paragraph layout and confirmation flags.
  // Rebuilding the draft from plain segment fields loses zh_ids/pre_aligned
  // and can make a fresh GitHub reseed undo what the user just confirmed.
  if(!englishFinal && englishDraft &&
     Array.isArray(englishDraft.segments) && englishDraft.segments.length){
    return publishEnglishReviewCachePayload_(normalizedTaskId,englishDraft);
  }
  let segments;
  if (englishFinal && Array.isArray(englishFinal.segments) && englishFinal.segments.length) {
    segments = englishFinal.segments.map(function(item,index){
      const id = Number(item.id !== undefined ? item.id : index);
      const start = Number(item.start || 0);
      const end = Number(item.end !== undefined ? item.end : start);
      const en = String(item.text || "").trim();
      return {
        id:id,start:start,end:end,
        time:formatPlainTime_(start),
        text:chineseFinalForEnglishTimeRange_(chinese.segments || [],start,end,id),
        source_en:en,en_text:en,en_confirmed:true
      };
    });
  } else {
    segments = (englishDraft.segments || []).map(function(item,index){
      const id = Number(item.id !== undefined ? item.id : index);
      const start = Number(item.start || 0);
      const end = Number(item.end !== undefined ? item.end : start);
      return {
        id:id,start:start,end:end,
        time:String(item.time || formatPlainTime_(start)),
        text:String(item.text || "") ||
          chineseFinalForEnglishTimeRange_(chinese.segments || [],start,end,id),
        source_en:String(item.source_en || ""),
        en_text:String(item.en_text || item.source_en || ""),
        en_confirmed:item.en_confirmed===true
      };
    });
  }
  const payload = {
    version:5,task_id:normalizedTaskId,
    generated_at:new Date().toISOString(),
    zh_finalized_at:String(chinese.finalized_at || ""),
    en_finalized_at:englishFinal ? String(englishFinal.finalized_at || "") : "",
    total_segments:segments.length,
    segments:segments
  };
  return publishEnglishReviewCachePayload_(normalizedTaskId,payload);
}

// Fast metadata comparison without downloading the 471+ Chinese segments.
// One task = one independent pending slot; never store transcript data here.
function chineseReviewCacheRevisionKey_(taskId,kind){
  return "SOULKEY_ZH_CACHE_" + kind + "_" + String(taskId||"");
}

function chineseReviewCacheRevisionState_(taskId){
  if(!/^P\d+-L\d+$/i.test(String(taskId||""))) {
    return {expected:"",published:"",pending:false,stale:false};
  }
  const props=PropertiesService.getScriptProperties();
  const expected=String(
    props.getProperty(chineseReviewCacheRevisionKey_(taskId,"FINAL"))||""
  );
  const published=String(
    props.getProperty(chineseReviewCacheRevisionKey_(taskId,"PUBLISHED"))||""
  );
  const pending=!!props.getProperty(
    chineseReviewCacheRevisionKey_(taskId,"PENDING")
  );
  return {
    expected:expected,published:published,pending:pending,
    stale:!!expected && (expected!==published || pending)
  };
}

function scheduleChineseCacheRepair_(){
  // Trigger creation can require a separate OAuth consent for old Apps Script
  // installations. If unavailable, the pending marker survives and the next
  // editor/open or worker run repairs it.
  try {
    const exists=ScriptApp.getProjectTriggers().some(function(x){
      return x.getHandlerFunction()==="repairPendingChineseReviewCaches_";
    });
    if(!exists){
      ScriptApp.newTrigger("repairPendingChineseReviewCaches_")
        .timeBased().everyMinutes(15).create();
    }
    return true;
  }catch(err){
    Logger.log("Review cache scheduled retry unavailable: "+String(err));
    return false;
  }
}

function noteChineseReviewCacheResult_(taskId,finalizedAt,result){
  if(!/^P\d+-L\d+$/i.test(String(taskId||""))) return;
  const props=PropertiesService.getScriptProperties();
  if(finalizedAt){
    props.setProperty(chineseReviewCacheRevisionKey_(taskId,"FINAL"),
      String(finalizedAt));
  }
  if(result && result.ok){
    // Race-safe: if a more recent Final arrived while publishing, this older
    // attempt must not clear its pending marker or claim it is up to date.
    const expected=String(props.getProperty(
      chineseReviewCacheRevisionKey_(taskId,"FINAL")
    )||"");
    if(!expected || expected===String(finalizedAt||"")){
      props.setProperty(chineseReviewCacheRevisionKey_(taskId,"PUBLISHED"),
        String(finalizedAt||"pre-final"));
      props.deleteProperty(chineseReviewCacheRevisionKey_(taskId,"PENDING"));
    }
  }else{
    props.setProperty(chineseReviewCacheRevisionKey_(taskId,"PENDING"),
      new Date().toISOString());
    scheduleChineseCacheRepair_();
  }
}

function repairPendingEnglishReviewCaches_(){
  const props=PropertiesService.getScriptProperties();
  const keys=Object.keys(props.getProperties()).filter(function(key){
    return /^SOULKEY_EN_CACHE_PENDING_P\d+-L\d+$/i.test(key);
  }).slice(0,5);
  keys.forEach(function(key){
    const taskId=key.slice("SOULKEY_EN_CACHE_PENDING_".length);
    try{
      const payload=readJsonFile_(
        lessonFolders_(taskId).translation,"en.review.draft.json"
      );
      if(!payload || !Array.isArray(payload.segments) || !payload.segments.length){
        Logger.log("English draft repair skipped missing Drive draft: "+taskId);
        return;
      }
      const result=publishEnglishReviewCachePayload_(taskId,payload);
      if(result && result.ok) props.deleteProperty(key);
    }catch(err){
      Logger.log("English draft cache repair failed for "+taskId+": "+String(err));
    }
  });
  return {checked:keys.length};
}

function repairPendingChineseReviewCaches_(){
  // This existing 15-minute trigger services English pending drafts as well.
  repairPendingEnglishReviewCaches_();
  const props=PropertiesService.getScriptProperties();
  const keys=Object.keys(props.getProperties()).filter(function(key){
    return /^SOULKEY_ZH_CACHE_PENDING_P\d+-L\d+$/i.test(key);
  }).slice(0,5);
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  keys.forEach(function(key){
    const taskId=key.slice("SOULKEY_ZH_CACHE_PENDING_".length);
    try{
      seedReviewCache_(taskId,token);
    }catch(err){
      Logger.log("Cache retry failed for "+taskId+": "+String(err));
    }
  });
  return {ok:true,checked:keys.length};
}

function seedReviewCache_(taskId, githubToken) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(normalizedTaskId)) {
    return {
      ok: false,
      error: "invalid_task_id",
      message: "task_id 格式不正確"
    };
  }

  if(normalizedTaskId==="P266-L03"||Number((/^P(\d+)-/.exec(normalizedTaskId)||[])[1])>=267){
    const final=readJsonFile_(lessonFolders_(normalizedTaskId).transcript,"zh-TW.final.json");
    noteChineseReviewCacheResult_(normalizedTaskId,String(final&&final.finalized_at||""),{ok:true,drive_only:true});
    return {ok:true,drive_only:true,task_id:normalizedTaskId};
  }
  const folders = lessonFolders_(normalizedTaskId);
  const raw = readJsonFile_(folders.transcript, "segments.json");
  const polished = readJsonFile_(folders.transcript, "polish_report.json");
  // Final may exist on migrated lessons without all older AI intermediate
  // reports. It is the canonical source and must remain publishable.
  const chineseFinal = readJsonFile_(folders.transcript, "zh-TW.final.json");
  if ((!raw || !polished) && !chineseFinal) {
    const missing={ok:false,error:"review_files_missing",
      message:"找不到中文校稿或人工定稿檔案"};
    noteChineseReviewCacheResult_(normalizedTaskId,"",missing);
    return missing;
  }

  let items=(raw && polished) ? zhReviewItems_(raw,polished)
    : (chineseFinal.segments||[]).map(function(x,i){
      const start=Number(x.start||0);
      return {id:Number(x.id===undefined?i:x.id),
        start:start,end:Number(x.end||start),
        time:formatPlainTime_(start),raw:"",text:String(x.text||""),
        flags:[],confirmed:true,source_en:"",en_text:"",
        en_confirmed:false};
    });
  // A partial saved Final is not authoritative for the whole video.
  // Keep every source segment and overlay only the actually edited IDs.
  // Human-resegmented complete finals can still keep their own structure.
  let partialChineseFinal=false;
  if(chineseFinal && Array.isArray(chineseFinal.segments) &&
     chineseFinal.segments.length){
    const source=(raw && Array.isArray(raw.segments)) ? raw.segments : [];
    const finalList=chineseFinal.segments;
    if(source.length>finalList.length && items.length===source.length){
      const first=finalList[0], last=finalList[finalList.length-1];
      const originFirst=source[0], originLast=source[source.length-1];
      partialChineseFinal=Number(first.start||0)>Number(originFirst.start||0)+30 ||
        Number(last.end||0)<Number(originLast.end||0)-30;
    }
    const earlier=new Map(items.map(function(x,i){
      return [Number(x.id===undefined?i:x.id),x];
    }));
    if(partialChineseFinal){
      const edits=new Map(finalList.map(function(x,i){
        return [Number(x.id===undefined?i:x.id),x];
      }));
      items=items.map(function(x,i){
        const id=Number(x.id===undefined?i:x.id);
        const edited=edits.get(id);
        if(!edited || Math.abs(Number(edited.start||0)-Number(x.start||0))>2)
          return x;
        return Object.assign({},x,{text:String(edited.text||""),confirmed:true});
      });
    }else{
      items=finalList.map(function(x,i){
        const id=Number(x.id===undefined?i:x.id);
        const prior=earlier.get(id)||{};
        const start=Number(x.start||0);
        return Object.assign({},prior,{
          id:id,start:start,end:Number(x.end===undefined?start:x.end),
          time:formatPlainTime_(start),
          text:String(x.text||""),confirmed:true
        });
      });
    }
  }
  const youtubeCc = readJsonFile_(folders.source, "youtube.en.json");
  if (youtubeCc) {
    items = alignEnglishCcToReviewItems_(items, youtubeCc);
  }
  const payload = JSON.stringify({
    version: 5,
    task_id: normalizedTaskId,
    generated_at: new Date().toISOString(),
    zh_finalized_at: chineseFinal ? String(chineseFinal.finalized_at || "") : "",
    english_cc_available: !!youtubeCc,
    english_cc_language: youtubeCc ? String(youtubeCc.language || "en") : "",
    english_cc_source: youtubeCc ? "youtube_caption" : "",
    total_segments: items.length,
    segments: items
  });
  const contentB64 = Utilities.base64Encode(payload, Utilities.Charset.UTF_8);
  const path = "studio-review-cache/" + normalizedTaskId + "/zh.json";

  let result;
  try{
    result=githubUpsertBase64_(
      githubToken,path,contentB64,
      "Seed review cache for " + normalizedTaskId
    );
  }catch(err){
    result={ok:false,error:"github_publish_exception",message:String(err)};
  }
  result.task_id = normalizedTaskId;
  result.raw_url =
    "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/" +
    REF + "/" + path;
  noteChineseReviewCacheResult_(
    normalizedTaskId,
    chineseFinal ? String(chineseFinal.finalized_at||"") : "",
    result
  );
  return result;
}


function appendExecutionStatus_(
  taskId,
  stage,
  status,
  runId,
  progress,
  message,
  startedAt,
  finishedAt,
  errorCode,
  errorMessage,
  inputRevision,
  outputRevision
) {
  const sheet = getStatusSheet_();
  sheet.appendRow([
    taskId,
    stage,
    status,
    runId || "",
    progress === undefined ? "" : progress,
    String(message || "").slice(0, 1000),
    startedAt || "",
    finishedAt || "",
    nowText_(),
    errorCode || "",
    String(errorMessage || "").slice(0, 1000),
    inputRevision || "",
    outputRevision || ""
  ]);
}

function nowText_() {
  return Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone() || "Asia/Taipei",
    "yyyy-MM-dd HH:mm:ss"
  );
}

function workflowDispatchResponse_(githubToken, workflow, inputs, type) {
  if (!githubToken) {
    return {
      source: "soulkey-bridge",
      type: type,
      ok: false,
      error: "server_not_configured",
      message: "GITHUB_TOKEN 尚未設定"
    };
  }

  const result = dispatchWorkflow_(githubToken, workflow, inputs);
  result.source = "soulkey-bridge";
  result.type = type;
  return result;
}

const DISPATCH_DEDUP_TTL_MS = 45 * 60 * 1000;

function dispatchLeaseKey_(taskId, stage, lang, langs) {
  function normalizeCodes(value) {
    return Array.from(new Set(
      String(value || "").split(",").map(function(x) { return x.trim(); }).filter(Boolean)
    )).sort().join(",");
  }
  const payload = [
    String(taskId || "").trim(),
    String(stage || "").trim(),
    normalizeCodes(lang),
    normalizeCodes(langs)
  ].join("|");
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, payload
  );
  return "JOB_DISPATCH_" + Utilities.base64EncodeWebSafe(digest)
    .replace(/=+$/g, "");
}

function resumeP259VerifiedWork_() {
  const taskId = "P259-L01";
  const registered = readTasks_().map(function(item) { return item.id; });
  if ([1, 2, 3, 4].some(function(n) { return registered.indexOf("P259-L0" + n) < 0; })) {
    throw new Error("第259期四堂課尚未完整登記，未派工");
  }
  const githubToken = String(PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN") || "").trim();
  if (!githubToken) throw new Error("原 GitHub 派工設定尚未完成");
  const bridgeUrl = "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec";
  const dispatch = dispatchWorkflowIdempotently_(githubToken, taskId, "multi", "central4", "", bridgeUrl);
  if (!dispatch.ok) throw new Error("原 Kaggle 派工未成功，請核對 GitHub 回應狀態");
  const receipt = {ok: true, task_id: taskId, stage: "multi", duplicate: !!dispatch.duplicate,
    run_id: String(dispatch.workflow_run_id || "")};
  if (!dispatch.duplicate) appendExecutionStatus_(taskId, "multi", "queued",
    receipt.run_id || "admin-P259-" + Date.now(), 0,
    "管理編輯器已由原 Bridge 接續四堂課；沿用已驗證文稿與音檔", "", "", "");
  Logger.log(JSON.stringify(receipt));
  return receipt;
}

// Called with the dispatch lock held. No browser parameter, old script or retry
// may silently change the source chosen at registration.
// Native CC acquisition is independent of Chinese recognition. A prefetched
// source file is not a review cache or an approved English transcript.
function skCcPrefetchRoute_(taskId) {
  const rows=readTasks_().filter(t=>t.id===taskId);
  if(rows.length!==1)return {ok:false,error:"caption_task_not_unique"};
  const t=rows[0],uid=String(t.course_uid||""),vid=soulkeyDriveSourceVideoId_(t.url);
  if(Number(t.period)<268||!uid||!vid||t.schedule_status!=="已排定"||
      t.english_source!=="youtube_cc"||t.en==="完成")return {ok:false,error:"caption_source_not_eligible"};
  const sheet=SpreadsheetApp.openById(CONTROL_SHEET_ID).getSheetByName("CC字幕來源");
  if(!sheet)return {ok:false,error:"caption_registry_missing"};
  const vv=sheet.getDataRange().getDisplayValues(),headers=["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"];
  if(!vv.length||headers.some((h,i)=>vv[0][i]!==h))return {ok:false,error:"caption_registry_schema_invalid"};
  const hits=vv.slice(1).filter(r=>String(r[0]||"").trim()===uid);
  if(hits.length>1)return {ok:false,error:"duplicate_cc_source"};
  const row=hits[0],stored=row?String(row[3]||"").trim():"";
  if(stored&&String(row[2]||"").trim()!==vid)return {ok:false,error:"caption_source_changed"};
  const cc=soulkeyCcSourceCanonical_(stored||("https://youtu.be/"+vid));
  const f=lessonFolders_(taskId),name="youtube.en.prefetch."+vid+"."+cc.slice(-11)+".json";
  if(skAutoEnglishProtected_(f)||cachedFileId_(f.translation,"en.translation_checkpoint.json"))
    return {ok:false,error:"existing_english_manuscript_protected"};
  if(cachedFileId_(f.source,name))return {ok:true,already:true};
  const props=PropertiesService.getScriptProperties();
  for(const tag of ["","cc-refresh","cc-prefetch"]){
    const raw=props.getProperty(dispatchLeaseKey_(taskId,"en",tag,""));
    if(raw&&getRuntimeJob_(JSON.parse(raw).nonce))return {ok:false,error:"caption_worker_active"};
  }
  if(soulkeyHasActiveEnglish_(taskId))return {ok:false,error:"english_worker_active"};
  return {ok:true,identity:{course_uid:uid,url:t.url,cc_url:cc}};
}
function skCcPrefetchReport_(nonce,status,message){
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try {
    const job=getRuntimeJob_(nonce),state=String(status||"").toLowerCase();
    if(!job||job.lang!=="cc-prefetch"||job.stage!=="en"||!["running","done","error"].includes(state))
      return {ok:false,error:"invalid_caption_report"};
    const props=PropertiesService.getScriptProperties(),key=dispatchLeaseKey_(job.task_id,"en",job.lang,"");
    const lease=JSON.parse(props.getProperty(key)||"null");
    if(!lease||lease.nonce!==nonce)return {ok:false,error:"superseded_caption_job"};
    if(state!=="error"&&!job.activated_at)return {ok:false,error:"worker_not_activated"};
    appendExecutionStatus_(job.task_id,"cc-prefetch",state,"web-"+nonce.slice(0,12),
      state==="done"?100:state==="running"?1:"",message||"",
      state==="running"?nowText_():"",state==="running"?"":nowText_(),
      state==="error"?"caption_prefetch_failed":"",state==="error"?message||"":"","","");
    if(state!=="running"){props.deleteProperty("JOB_"+nonce);releaseDispatchLease_(job,nonce);}
    return {ok:true,task_id:job.task_id,stage:"cc-prefetch",status:state};
  }finally{lock.releaseLock();}
}
function skAutoCcPrefetch_(taskIds,explicit){
  const props=PropertiesService.getScriptProperties(),prefix="SOULKEY_CC_PREFETCH_PENDING_V1_";
  const ids=(Array.isArray(taskIds)?taskIds:Object.keys(props.getProperties()).filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length))).slice(0,12);
  const rows=readTasks_(),token=String(props.getProperty("GITHUB_TOKEN")||"").trim(),results=[];
  if(!token)return {ok:false,reason:"github_token_missing",results:[]};
  for(const id of ids){
    const task=rows.find(t=>t.id===id),key=prefix+id;
    if(!task||task.english_source!=="youtube_cc"){props.deleteProperty(key);continue;}
    if(!explicit){
      const marker=props.getProperty(key);
      if(!marker)continue;
      if(JSON.parse(marker).url!==task.url){props.deleteProperty(key);continue;}
    }
    const d=dispatchWorkflowIdempotently_(token,id,"en","cc-prefetch","","");
    if(d.ok||["existing_english_manuscript_protected","caption_source_not_eligible"].includes(d.error)){
      props.deleteProperty(key);
    }
    if(d.ok&&!d.duplicate&&!d.already)appendExecutionStatus_(id,"cc-prefetch","queued",
      String(d.workflow_run_id||d.nonce||""),0,"Original English CC prefetch; alignment pending","","","","","","");
    results.push({task_id:id,ok:!!d.ok,reason:d.error|| (d.already?"already_prefetched":d.duplicate?"already_running":"prefetch_dispatched"),workflow_run_id:d.workflow_run_id||""});
  }
  return {ok:results.every(r=>r.ok),results:results};
}

function skEnglishRoute_(taskId, lang, request, automatic) {
  const matches=readTasks_().filter(t=>t.id===taskId);
  const fail=message=>({ok:false,error:"english_source_conflict",message:message});
  if(matches.length!==1||!matches[0].course_uid)return fail("課程資料不完整，請重新同步。");
  const task=matches[0], stored=task.english_source||"";
  const selected=stored||"youtube_cc";
  const asked=request && request.english_source || "";
  const mode=asked || selected;
  const valid=x=>x==="youtube_cc"||x==="zh_translate";
  if(!valid(mode)||!valid(selected))return fail("英文來源無法辨識，請檢查課程設定。");
  if(asked && (request.course_uid!==task.course_uid || request.expected_url!==task.url ||
       (request.expected_english_source||"")!==stored || (lang==="cc-refresh")!==(mode==="youtube_cc")))
    return fail("課程或來源已更新，請重新讀取後再選擇。");
  if(request && !asked && lang!=="cc-refresh" && mode==="youtube_cc")
    return fail("請重新整理工作台，確認英文來源後再操作。");
  if(!asked && lang==="cc-refresh" && mode!=="youtube_cc")
    return fail("目前選用中文定稿翻譯英文，請在英文校稿頁確認是否切換。");
  if(mode!==selected && (!asked||request.confirm_source_change!=="yes"))
    return fail("請先確認是否變更英文來源。");
  // A newly submitted job may not have reported a status yet.
  const props=PropertiesService.getScriptProperties();
  for(const tag of ["","cc-refresh","cc-prefetch"]){
    const raw=props.getProperty(dispatchLeaseKey_(taskId,"en",tag,""));
    if(raw && getRuntimeJob_(JSON.parse(raw).nonce))
      return fail("本堂英文工作已送出，請等待完成後再操作。");
  }
  const f=lessonFolders_(taskId);
  if(!readJsonFile_(f.transcript,"zh-TW.final.json"))
    return fail("請先完成中文定稿。");
  if(soulkeyHasActiveEnglish_(taskId,automatic && mode==="youtube_cc"))
    return fail("已有工作在執行，或上次擷取未完成。請更新狀態後再操作。");
  const hasCc=!!cachedFileId_(f.source,"youtube.en.json");
  if(task.en==="完成"||["en.final.json","en.review.draft.json","en.review.edits.json","en.json"].some(
       name=>!!cachedFileId_(f.translation,name)) ||
     (hasCc && (automatic||mode!=="youtube_cc")) ||
     (mode==="youtube_cc" && cachedFileId_(f.translation,"en.translation_checkpoint.json")))
    return fail("已有英文稿或校稿進度，已保留原稿並停止派工。");
  if(mode!==selected){
    const sheet=getSheetByName_(TASK_SHEET_NAME);
    const row=taskInfo_(taskId).row;
    const fresh=sheet.getRange(row,1,1,TASK_TOTAL_COLUMNS).getDisplayValues()[0];
    if(fresh[0]!==taskId || fresh[TASK_COL.course_uid]!==task.course_uid ||
       fresh[4]!==task.url || (fresh[TASK_COL.english_source]||"")!==stored)
      return fail("課程已異動，請重新載入。");
    const cell=sheet.getRange(row,TASK_COL.english_source+1);
    cell.setValue(mode);
    SpreadsheetApp.flush();
    if(cell.getValue()!==mode)return fail("英文來源尚未確認儲存，請重新讀取。");
  }
  return {ok:true,source:mode,lang:mode==="youtube_cc"?"cc-refresh":""};
}

function dispatchWorkflowIdempotently_(githubToken, taskId, stage, lang, langs, bridgeUrl, autoEnglishSha, sourceRequest) {
  const lock = LockService.getScriptLock();
  try{lock.waitLock(30000);}catch(e){
    return {ok:false,error:"dispatch_busy",message:"中央控制中心正在處理其他任務，這次尚未派工。請先更新中央狀態再重試。"};
  }
  try {
    const properties = PropertiesService.getScriptProperties();
    if(autoEnglishSha){
      const f=lessonFolders_(taskId),zh=readJsonFile_(f.transcript,"zh-TW.final.json");
      const tasks=readTasks_(),active=soulkeyNextActivePeriod_(tasks);
      if(stage!=="en"||!tasks.some(function(t){return t.id===taskId&&t.period===active&&t.schedule_status==="已排定";})||
        !zh||soulkeyNextSha_(JSON.stringify(zh.segments))!==autoEnglishSha||
        skAutoEnglishProtected_(f)||soulkeyHasActiveEnglish_(taskId))
        return {ok:false,error:"english_source_or_status_changed"};
    }
    let englishSource="",prefetchIdentity=null;
    if(stage==="en"&&lang==="cc-prefetch"){
      const route=skCcPrefetchRoute_(taskId);
      if(!route.ok)return route;
      if(route.already)return {ok:true,already:true,duplicate:true};
      prefetchIdentity=route.identity;englishSource="youtube_cc";langs="";
    }else if(stage==="en"){
      const route=skEnglishRoute_(taskId,lang,sourceRequest,!!autoEnglishSha);
      if(!route.ok)return route;
      englishSource=route.source;
      lang=route.lang;
      langs="";
      if(englishSource==="zh_translate"&&Number((taskId.match(/^P(\d+)-/)||[])[1])>=267)
        return skNativeEnglishQueue_(taskId);
    }
    if(stage==="batch"){
      const ids=[taskId].concat(String(langs||"").split(",").map(v=>v.trim()));
      if(readTasks_().some(t=>ids.includes(t.id)&&t.english_source))
        return {ok:false,error:"explicit_source_required",message:"請從課程的英文校稿頁操作，批次流程不支援英文來源選擇。"};
    }
    const key = dispatchLeaseKey_(taskId, stage, lang, langs);
    const prior = properties.getProperty(key);
    if (prior) {
      try {
        const lease = JSON.parse(prior);
          const oldJob=(stage==="zh"||lang==="cc-prefetch")?getRuntimeJob_(lease.nonce):null;
          if (oldJob || Number(lease.expires_at_ms || 0) > Date.now()) {
            return {ok: true, duplicate: true};
          }
      } catch (_) {}
      properties.deleteProperty(key);
    }

    const nonce = createRuntimeJob_(taskId, stage, lang, langs);
    if(prefetchIdentity){
      const job=getRuntimeJob_(nonce);job.cc_identity=prefetchIdentity;
      properties.setProperty("JOB_"+nonce,JSON.stringify(job));
    }
    const dispatch = dispatchWorkflow_(
      githubToken, WORKFLOW_WEB_JOB,
      {
        task_id: taskId, stage: stage,
        lang: lang || "", langs: langs || "",
        runtime_nonce: nonce,
        bridge_url: bridgeUrl || ScriptApp.getService().getUrl()
      }
    );
    if (!dispatch.ok) {
      properties.deleteProperty("JOB_" + nonce);
      if(englishSource==="youtube_cc"&&lang!=="cc-prefetch"){
        dispatch.message="無法送出英文 CC 擷取，已暫停。請到英文校稿重試或選擇來源。";
        appendExecutionStatus_(taskId,"en","error","cc-dispatch-"+Date.now(),"",
          dispatch.message,"",nowText_(),"cc_dispatch_failed",dispatch.message,"","");
      }
      return dispatch;
    }
    const expiresAtMs = Date.now() + (stage==="zh"||lang==="cc-prefetch"?RUNTIME_TTL_MS:DISPATCH_DEDUP_TTL_MS);
    properties.setProperty(key, JSON.stringify({
      nonce: nonce,
      expires_at_ms: expiresAtMs,
      expires_at: new Date(expiresAtMs).toISOString()
    }));
    dispatch.nonce = nonce;
    dispatch.english_source=englishSource;
    return dispatch;
  } finally {
    lock.releaseLock();
  }
}

function releaseDispatchLease_(job, nonce) {
  const properties = PropertiesService.getScriptProperties();
  const key = dispatchLeaseKey_(
    job.task_id, job.stage, job.lang || "", job.langs || ""
  );
  const raw = properties.getProperty(key);
  if (!raw) return;
  try {
    if (JSON.parse(raw).nonce === nonce) properties.deleteProperty(key);
  } catch (_) {
    properties.deleteProperty(key);
  }
}

function dispatchWorkflow_(githubToken, workflowFile, inputs) {
  const url =
    "https://api.github.com/repos/" + OWNER + "/" + REPO +
    "/actions/workflows/" + encodeURIComponent(workflowFile) + "/dispatches";

  const payload = { ref: REF };
  if (inputs && Object.keys(inputs).length) payload.inputs = inputs;

  const response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    headers: {
      Authorization: "Bearer " + githubToken,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10"
    },
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  const responseText = String(response.getContentText() || "").trim();

  if (status !== 200 && status !== 204) {
    return {
      ok: false,
      error: "github_dispatch_failed",
      github_status: status,
      github_body: responseText.slice(0, 800)
    };
  }

  let githubResult = {};
  if (responseText) {
    try {
      githubResult = JSON.parse(responseText);
    } catch (_) {}
  }

  return {
    ok: true,
    workflow: workflowFile,
    message: "GitHub Actions workflow dispatched",
    workflow_run_id: githubResult.workflow_run_id || null,
    html_url: githubResult.html_url || null
  };
}

function dispatchSmoke_(githubToken) {
  const result = dispatchWorkflow_(githubToken, WORKFLOW, {});
  result.action = "smoke";
  return json_(result);
}

function getSheetByName_(name) {
  const spreadsheet = SpreadsheetApp.openById(CONTROL_SHEET_ID);
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet) throw new Error("找不到工作表：" + name);
  return sheet;
}

function ensureTaskIdentitySchema_() {
  const sheet = getSheetByName_(TASK_SHEET_NAME);
  const schemaCache = CacheService.getScriptCache();
  if (schemaCache.get("task-identity-schema-v3") === "ok") return sheet;

  const maxColumns = sheet.getMaxColumns();
  if (maxColumns < TASK_TOTAL_COLUMNS) {
    sheet.insertColumnsAfter(maxColumns, TASK_TOTAL_COLUMNS - maxColumns);
  }

  const sourceHeader = sheet.getRange(1, TASK_COL.english_source + 1).getValue();
  if (sourceHeader && sourceHeader !== "英文來源") throw new Error("英文來源欄位已被使用，已停止寫入");
  const headers = [
    "課程UID", "排程狀態", "原始期數", "原始堂次", "上次調課時間", "調課紀錄", "英文來源"
  ];
  sheet.getRange(1, 21, 1, headers.length).setValues([headers]);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return sheet;

  const values = sheet.getRange(2, 1, lastRow - 1, TASK_TOTAL_COLUMNS).getValues();
  let maxUid = 0;
  values.forEach(function(row) {
    const m = /^SKC-(\d+)$/i.exec(String(row[TASK_COL.course_uid] || "").trim());
    if (m) maxUid = Math.max(maxUid, Number(m[1]) || 0);
  });

  const updates = [];
  const assignedUids = new Set();
  values.forEach(function(row, index) {
    if (!String(row[0] || "").trim()) return;
    let changed = false;
    let uid = String(row[TASK_COL.course_uid] || "").trim();
    // Keep the first recorded UID; repair duplicates without changing task IDs.
    if (!uid || assignedUids.has(uid)) {
      do {
        maxUid += 1;
        uid = "SKC-" + String(maxUid).padStart(6, "0");
      } while (assignedUids.has(uid));
      row[TASK_COL.course_uid] = uid;
      changed = true;
    }
    assignedUids.add(uid);
    if (!String(row[TASK_COL.schedule_status] || "").trim()) {
      row[TASK_COL.schedule_status] = "已排定";
      changed = true;
    }
    if (!String(row[TASK_COL.original_period] || "").trim()) {
      row[TASK_COL.original_period] = row[1] || "";
      changed = true;
    }
    if (!String(row[TASK_COL.original_lesson] || "").trim()) {
      row[TASK_COL.original_lesson] = row[2] || "";
      changed = true;
    }
    if (changed) updates.push({row: index + 2, values: row});
  });

  updates.forEach(function(item) {
    sheet.getRange(item.row, 1, 1, TASK_TOTAL_COLUMNS).setValues([item.values]);
  });
  schemaCache.put("task-identity-schema-v3", "ok", 21600);
  return sheet;
}

function allocateCourseUid_(sheet) {
  const lastRow = sheet.getLastRow();
  let maxUid = 0;
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 21, lastRow - 1, 1).getDisplayValues();
    values.forEach(function(row) {
      const m = /^SKC-(\d+)$/i.exec(String(row[0] || "").trim());
      if (m) maxUid = Math.max(maxUid, Number(m[1]) || 0);
    });
  }
  return "SKC-" + String(maxUid + 1).padStart(6, "0");
}

function allocateTaskId_(baseId, byId) {
  if (!byId[baseId]) return baseId;
  let n = 2;
  while (byId[baseId + "-R" + n]) n += 1;
  return baseId + "-R" + n;
}

function readTasks_() {
  const sheet = ensureTaskIdentitySchema_();
  const values = sheet.getDataRange().getDisplayValues();
  const result = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const id = String(row[0] || "").trim();
    if (!id) continue;

    result.push({
      id: id,
      course_uid: String(row[TASK_COL.course_uid] || "").trim(),
      schedule_status: String(row[TASK_COL.schedule_status] || "").trim(),
      original_period: Number(String(row[TASK_COL.original_period] || "").replace(/[^0-9]/g, "")) || null,
      original_lesson: String(row[TASK_COL.original_lesson] || "").trim(),
      rescheduled_at: String(row[TASK_COL.rescheduled_at] || "").trim(),
      schedule_note: String(row[TASK_COL.schedule_note] || "").trim(),
      english_source: String(row[TASK_COL.english_source] || "").trim(),
      period: Number(String(row[1] || "").replace(/[^0-9]/g, "")) || null,
      lesson: String(row[2] || "").trim(),
      title: String(row[3] || "").trim(),
      url: String(row[4] || "").trim(),
      lecturer: String(row[5] || "").trim(),
      source_language: String(row[6] || "").trim(),
      asr: String(row[7] || "").trim(),
      zh_review: String(row[8] || "").trim(),
      en: String(row[9] || "").trim(),
      th: String(row[10] || "").trim(),
      es: String(row[11] || "").trim(),
      id_lang: String(row[12] || "").trim(),
      vi: String(row[13] || "").trim(),
      subtitle: String(row[14] || "").trim(),
      audio: String(row[15] || "").trim(),
      video: String(row[16] || "").trim(),
      progress: String(row[17] || "").trim(),
      updated_at: String(row[18] || "").trim(),
      note: String(row[19] || "").trim()
    });
  }

  return result;
}

/**
 * Start Chinese YouTube CC / ASR as soon as a new task is registered.
 * Retry failed initial dispatches through the existing authenticated
 * audio_reconcile cron (every 20 minutes). Never auto-relaunch existing
 * tasks, completed human Finals, or edited tasks with changed source URLs.
 */
function soulkeyAutoStartChineseReconcile_(taskIds) {
  const props=PropertiesService.getScriptProperties();
  const prefix="SOULKEY_AUTO_ZH_PENDING_V1_";
  const all=props.getProperties();
  let ids=(Array.isArray(taskIds) ? taskIds :
    Object.keys(all).filter(function(key){return key.indexOf(prefix)===0;})
      .map(function(key){return key.slice(prefix.length);}))
    .filter(function(id){return /^P\d+-L\d+(?:-R\d+)?$/.test(id);});
  if(!Array.isArray(taskIds)){
    const registered=readTasks_();
    const newest=soulkeyNextActivePeriod_(registered);
    ids=ids.filter(function(id){
      return registered.some(function(t){return t.id===id && Number(t.period)===newest;});
    });
  }
  ids=ids.slice(0,12);
  if(!ids.length) return {ok:true,started:0,duplicate:0,pending:0,results:[]};
  const token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
  if(!token)return {ok:false,started:0,pending:ids.length,
    reason:"github_token_missing",results:[]};
  const rows=readTasks_();
  const tasks={};
  rows.forEach(function(row){tasks[row.id]=row;});
  let statuses={};
  try{statuses=readLatestStatuses_(ids);}catch(e){
    Logger.log("[AUTO-ZH] status read deferred: "+String(e).slice(0,120));
    return {ok:false,started:0,pending:ids.length,reason:"status_unavailable",results:[]};
  }
  const results=[];
  let started=0,duplicate=0;
  ids.forEach(function(id){
    const key=prefix+id;
    const marker=props.getProperty(key);
    if(!marker)return;
    let expectedUrl="";
    try{expectedUrl=String(JSON.parse(marker).url||"").trim();}
    catch(e){props.deleteProperty(key);return;}
    const task=tasks[id];
    if(!task || !expectedUrl || String(task.url||"").trim()!==expectedUrl){
      // The task moved or the video source changed while dispatch was pending.
      props.deleteProperty(key);
      results.push({task_id:id,reason:"task_or_source_changed"});
      return;
    }
    if(task.asr||task.zh_review||task.en){
      props.deleteProperty(key);
      results.push({task_id:id,duplicate:true,reason:"existing_work_protected"});
      duplicate++;
      return;
    }
    const stage=(((statuses[id]||{}).stages||{}).zh||{}).status;
    if(["queued","running","done","needs_review"].indexOf(stage)>=0){
      props.deleteProperty(key);
      results.push({task_id:id,duplicate:true,reason:"already_started"});
      duplicate++;
      return;
    }
    try {
      const response=dispatchWorkflowIdempotently_(
        token,id,"zh","","",
        "https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec"
      );
      if(!response.ok){
        results.push({task_id:id,ok:false,reason:String(
          response.error||"dispatch_failed").slice(0,120)});
        return;
      }
      // The accepted dispatch is durable; never queue this source again.
      props.deleteProperty(key);
      if(response.duplicate){duplicate++;}
      else{
        started++;
        try{
          appendExecutionStatus_(id,"zh","queued",
            String(response.workflow_run_id||(response.nonce||"").slice(0,12)),
            0,"New lesson registered: auto-start Chinese CC / ASR",
            "","","","","","");
        }catch(e){
          Logger.log("[AUTO-ZH] queued status will synchronize later: "+
            String(e).slice(0,120));
        }
      }
      results.push({task_id:id,ok:true,duplicate:!!response.duplicate});
    }catch(e){
      results.push({task_id:id,ok:false,
        reason:String(e&&e.message||e).slice(0,150)});
    }
  });
  const pending=ids.filter(function(id){
    return !!props.getProperty(prefix+id);
  }).length;
  return {ok:pending===0,started:started,duplicate:duplicate,
    pending:pending,results:results};
}

// Signed, Chinese-only recovery; never dispatch other production stages.
function soulkeyPendingChineseRequest_(taskId){
  const id=String(taskId||"").trim();
  if(!id)return soulkeyAutoStartChineseReconcile_();
  const rows=readTasks_();
  const active=soulkeyNextActivePeriod_(rows);
  if(!rows.some(function(t){return t.id===id&&Number(t.period)===active;}))
    return {ok:false,reason:"not_current_period",started:0,pending:0};
  const props=PropertiesService.getScriptProperties();
  if(!props.getProperty("SOULKEY_AUTO_ZH_PENDING_V1_"+id))
    return {ok:false,reason:"pending_marker_missing",started:0,pending:0};
  const result=soulkeyAutoStartChineseReconcile_([id]);
  result.reason=result.reason||(result.pending?"dispatch_pending":result.started?"dispatch_accepted":result.duplicate?"already_started":"no_dispatch");
  return result;
}

function upsertTasks_(items) {
  if (!Array.isArray(items) || !items.length) {
    throw new Error("tasks_json 必須至少包含一個任務");
  }

  items.slice(0,20).forEach(function(item){
    if (item.english_source !== undefined &&
        !["youtube_cc","zh_translate"].includes(item.english_source))
      throw new Error("請選擇 YouTube 英文 CC 或中文定稿翻譯英文");
  });
  // Two Studio tabs may save concurrently. Reserve UIDs under one lock.
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = ensureTaskIdentitySchema_();
    const values = sheet.getDataRange().getValues();
    const byId = {};
    const uidOwner = {};
    let maxUid = 0;

    for (let r = 1; r < values.length; r++) {
      const id = String(values[r][0] || "").trim();
      if (!id) continue;
      byId[id] = r + 1;
      const uid = String(values[r][TASK_COL.course_uid] || "").trim();
      if (uid) uidOwner[uid] = id;
      const parsed = /^SKC-(\d+)$/i.exec(uid);
      if (parsed) maxUid = Math.max(maxUid, Number(parsed[1]) || 0);
    }

    const allocateUid = function() {
      let uid;
      do {
        maxUid += 1;
        uid = "SKC-" + String(maxUid).padStart(6, "0");
      } while (uidOwner[uid] || reservedSourceUids.has(uid));
      return uid;
    };

    const saved = [];
    const sourcePlans = items.slice(0,20).map(function(item){
      return soulkeyPrepareCourseSources_(item);
    });
    const reservedSourceUids = soulkeyCourseSourceUids_(sourcePlans.some(Boolean));

    items.slice(0, 20).forEach(function(item,itemIndex) {
    let requestedId = String(item.id || item.task_id || "").trim();
    const period = Number(item.period || 0);
    const lesson = String(item.lesson || "").trim();
    const url = String(item.url || item.youtube_url || "").trim();
    const note = String(item.note || "").trim();

    if (!requestedId || !period || !lesson || !url) {
      throw new Error("任務缺少 id / period / lesson / url");
    }

    let existingRow = byId[requestedId] || null;
    if (existingRow) {
      const existing = sheet.getRange(existingRow, 1, 1, TASK_TOTAL_COLUMNS).getValues()[0];
      const existingPeriod = Number(existing[1] || 0);
      const existingLesson = String(existing[2] || "").trim();
      // If the old task ID has already moved to another schedule slot, a new
      // course created in its former slot must get a fresh legacy ID instead
      // of overwriting the moved course.
      if (
        // A reused legacy task ID must never overwrite a different lesson.
        // Scheduling existing courses is handled by the dedicated move action.
        (existingPeriod !== period || existingLesson !== lesson)
      ) {
        requestedId = allocateTaskId_(requestedId, byId);
        existingRow = null;
      }
    }

    const sourcePlan=sourcePlans[itemIndex];
    if(existingRow && sourcePlan) throw new Error("course_already_registered_refresh");
    // Folder creation is deferred until after supplied-source validation.
    ensurePeriodStructure_(period, Number((lesson.match(/\d+/) || [])[0]) || null);
    const id = requestedId;
    let row = existingRow
      ? sheet.getRange(existingRow, 1, 1, TASK_TOTAL_COLUMNS).getValues()[0]
      : new Array(TASK_TOTAL_COLUMNS).fill("");

    // The course owns the choice. Never reset it when updating a URL or moving a lesson.
    if (!existingRow) row[TASK_COL.english_source] = item.english_source || "youtube_cc";
    else if (item.english_source && item.english_source !== row[TASK_COL.english_source])
      throw new Error("此堂課已建立，請重新讀取後再確認英文來源。");

    const previousUrl = String(row[4] || "").trim();
    const sourceChanged = !!(
      existingRow && previousUrl && previousUrl !== url
    );

    if (sourceChanged) {
      skShareInvalidate_(id);
      row[3] = "";
      row[5] = "";
      for (let idx = 7; idx <= 13; idx++) row[idx] = "";

      ["zh", "en-review", "multi", "tts"].forEach(function(stage) {
        appendStaleIfDone_(
          id,
          stage,
          "YouTube 來源網址已變更；舊輸出不可沿用"
        );
      });
    }

    row[0] = id;
    row[1] = period;
    row[2] = lesson;
    row[4] = url;
    row[6] = row[6] || "zh-TW";
    row[18] = nowText_();
    row[19] = sourceChanged
      ? "YouTube 來源已更新；需從中文 ASR/校稿重新執行"
      : (note || row[19] || "由 SoulKey Studio 建立");

    // Never trust an old course_uid echoed back by browser storage.
    // Only the persisted UID can be reused by its own task.
    const persistedUid = String(row[TASK_COL.course_uid] || "").trim();
    const chosenUid = (
      existingRow && persistedUid &&
      (!uidOwner[persistedUid] || uidOwner[persistedUid] === id)
    ) ? persistedUid : allocateUid();
    row[TASK_COL.course_uid] = chosenUid;
    uidOwner[chosenUid] = id;
    row[TASK_COL.schedule_status] =
      String(row[TASK_COL.schedule_status] || "").trim() || "已排定";
    row[TASK_COL.original_period] =
      String(row[TASK_COL.original_period] || "").trim() || period;
    row[TASK_COL.original_lesson] =
      String(row[TASK_COL.original_lesson] || "").trim() || lesson;

    if (existingRow) {
      sheet.getRange(existingRow, 1, 1, TASK_TOTAL_COLUMNS).setValues([row]);
    } else {
      // Register and verify both sources BEFORE making a task visible to workers.
      // A reserved UID cannot refer to existing source rows.
      const rollback=soulkeyWriteNewCourseSources_(sourcePlan,chosenUid,period,lesson);
      try{
        sheet.appendRow(row);
        byId[id] = sheet.getLastRow();
        SpreadsheetApp.flush();
      }catch(e){
        // If the task append outcome is uncertain, preserve the source registrations.
        let absent=false;
        try{absent=!sheet.getDataRange().getValues().some(function(r){return String(r[0]||"")===id;});}catch(_){}
        if(absent)rollback();
        throw e;
      }
    }

    if (!existingRow) {
      PropertiesService.getScriptProperties().setProperty(
        "SOULKEY_AUTO_ZH_PENDING_V1_" + id,
        JSON.stringify({url:url,created_at:new Date().toISOString()})
      );
      if(Number(period)>=268&&row[TASK_COL.english_source]==="youtube_cc")
        PropertiesService.getScriptProperties().setProperty("SOULKEY_CC_PREFETCH_PENDING_V1_"+id,JSON.stringify({url:url}));
    }
    saved.push({
      id: id,
      course_uid: row[TASK_COL.course_uid],
      period: period,
      lesson: lesson,
      url: url,
      english_source: row[TASK_COL.english_source] || "",
      created: !existingRow,
      sources_saved: !!sourcePlan,
      drive_source_configured: !!(sourcePlan&&sourcePlan.drive),
      cc_source_configured: !!(sourcePlan&&sourcePlan.cc)
    });
    });
    SpreadsheetApp.flush();
    return saved;
  } finally {
    lock.releaseLock();
  }
}

function ensurePeriodStructure_(period, lessonNumber) {
  const sheet = getSheetByName_(PERIOD_SHEET_NAME);
  const values = sheet.getDataRange().getValues();
  let existingUrl = "";

  for (let r = 1; r < values.length; r++) {
    const code = String(values[r][0] || "");
    const name = String(values[r][1] || "");
    // P256 and 第256期 must parse as 256, NOT 256256.
    const codeNumber = Number((code.match(/\d+/) || [])[0] || 0);
    const nameNumber = Number((name.match(/\d+/) || [])[0] || 0);
    const url = String(values[r][5] || "").trim();
    if ((codeNumber === period || nameNumber === period) && url) {
      existingUrl = url;
      break;
    }
  }

  // Historical callers expect the whole period to be ready; existing periods
  // retain their prior full-folder behavior without repeating Drive calls.
  if (existingUrl && !lessonNumber) return existingUrl;

  const root = DriveApp.getFolderById(ROOT_DRIVE_FOLDER_ID);
  const periodName = period + "_第" + period + "期";
  const folderMatch = existingUrl.match(/\/folders\/([A-Za-z0-9_-]+)/);
  let periodFolder = null;
  if (folderMatch) {
    try { periodFolder = DriveApp.getFolderById(folderMatch[1]); } catch (_) {}
  }
  if (!periodFolder) periodFolder = findOrCreateFolder_(root, periodName);

  if (!existingUrl) {
    findOrCreateFolder_(periodFolder, "00_期別設定");
    findOrCreateFolder_(periodFolder, "98_人工檢查");
    findOrCreateFolder_(periodFolder, "99_期末封存");
  }
  const courseFolder = findOrCreateFolder_(periodFolder, "01_課程");
  const subNames = [
    "00_來源資訊", "01_中文逐字稿", "02_翻譯稿", "03_字幕",
    "04_音檔", "05_完成影片", "99_處理紀錄"
  ];
  const requested = Number(lessonNumber || 0);
  const lessonNumbers = requested >= 1 && requested <= 4
    ? [requested] : [1, 2, 3, 4];

  lessonNumbers.forEach(function(number) {
    const lesson = findOrCreateFolder_(
      courseFolder, String(number).padStart(2, "0") + "_第" + number + "堂"
    );
    subNames.forEach(function(name) { findOrCreateFolder_(lesson, name); });
  });

  const url = "https://drive.google.com/drive/folders/" + periodFolder.getId();
  if (!existingUrl) {
    sheet.appendRow([
      "P" + period, "第" + period + "期", "啟用", "", "", url, 4,
      "由 SoulKey Studio 自動建立"
    ]);
  }
  return url;
}

function findOrCreateFolder_(parent, name) {
  const iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function readLanguageSettings_() {
  const sheet = getSheetByName_(LANGUAGE_SHEET_NAME);
  const values = sheet.getDataRange().getDisplayValues();
  const result = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const code = String(row[0] || "").trim();
    const name = String(row[1] || "").trim();
    const enabled = String(row[2] || "").trim().toUpperCase() === "TRUE";
    const translationModel = String(row[3] || "").trim();
    const ttsModel = String(row[4] || "").trim();

    if (!code || !enabled) continue;

    result.push({
      code: code,
      name: name || code,
      translation_model: translationModel,
      tts_model: ttsModel,
      can_ai_translate: !!translationModel,
      can_tts: !!ttsModel
    });
  }

  return result;
}

function readLanguagePlan_(taskId, snapshot) {
  const values = snapshot || getSheetByName_(LANGUAGE_PLAN_SHEET_NAME).getDataRange().getDisplayValues();
  const result = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    if (String(row[0] || "").trim() !== taskId) continue;

    result.push({
      task_id: taskId,
      language_code: String(row[1] || "").trim(),
      language_name: String(row[2] || "").trim(),
      transcript_enabled: String(row[3] || "").trim().toUpperCase() === "TRUE",
      transcript_source: String(row[4] || "").trim(),
      audio_enabled: String(row[5] || "").trim().toUpperCase() === "TRUE",
      audio_source: String(row[6] || "").trim(),
      status: String(row[7] || "").trim(),
      updated_at: String(row[8] || "").trim(),
      note: String(row[9] || "").trim()
    });
  }

  return result;
}

function canonicalLanguagePlan_(plan) {
  return (Array.isArray(plan) ? plan : [])
    .map(function(item) {
      const code = String(item.language_code || item.code || "").trim();
      if (!code) return null;
      const transcriptEnabled = !!item.transcript_enabled;
      const audioEnabled = !!item.audio_enabled;
      return {
        code: code,
        transcript_enabled: transcriptEnabled,
        transcript_source: transcriptEnabled
          ? String(item.transcript_source || "ai").trim()
          : "skip",
        audio_enabled: audioEnabled,
        audio_source: audioEnabled
          ? String(item.audio_source || "tts").trim()
          : "skip"
      };
    })
    .filter(Boolean)
    .sort(function(a, b) { return a.code.localeCompare(b.code); });
}

function languagePlanSignatures_(plan) {
  const normalized = canonicalLanguagePlan_(plan);
  return {
    translation: JSON.stringify(normalized.map(function(x) {
      return [x.code, x.transcript_enabled, x.transcript_source];
    })),
    audio: JSON.stringify(normalized.map(function(x) {
      return [x.code, x.audio_enabled, x.audio_source];
    }))
  };
}

function appendStaleIfDone_(taskId, stage, message) {
  const latest = readLatestStatuses_([taskId]);
  const item = latest[taskId] && latest[taskId].stages
    ? latest[taskId].stages[stage]
    : null;
  if (!item || String(item.status || "") !== "done") return false;

  appendExecutionStatus_(
    taskId,
    stage,
    "stale",
    "invalidate-" + new Date().getTime(),
    "",
    message,
    "",
    nowText_(),
    "upstream_changed",
    message,
    String(item.output_revision || ""),
    ""
  );
  return true;
}

function invalidateDownstreamAfterHumanFinal_(taskId, kind) {
  if (kind === "zh") {
    appendStaleIfDone_(
      taskId,
      "en-review",
      "中文 Final 已更新；英文定稿需重新確認"
    );
    appendStaleIfDone_(
      taskId,
      "multi",
      "中文 Final 已更新；多語翻譯需重新確認"
    );
    appendStaleIfDone_(
      taskId,
      "tts",
      "中文 Final 已更新；音檔需在下游文字更新後重新確認"
    );
  } else if (kind === "en") {
    appendStaleIfDone_(
      taskId,
      "multi",
      "English Final 已更新；多語翻譯需重跑"
    );
    appendStaleIfDone_(
      taskId,
      "tts",
      "English Final 已更新；音檔需在翻譯更新後重跑"
    );
  }
}

function saveLanguagePlan_(taskId, plan) {
  if (!Array.isArray(plan)) throw new Error("plan 必須是陣列");

  const previous = readLanguagePlan_(taskId);
  const previousSig = languagePlanSignatures_(previous);
  const nextSig = languagePlanSignatures_(plan);
  const hadPrevious = previous.length > 0;
  if(hadPrevious && (previousSig.translation!==nextSig.translation || previousSig.audio!==nextSig.audio))
    skShareInvalidate_(taskId);

  const sheet = getSheetByName_(LANGUAGE_PLAN_SHEET_NAME);
  const values = sheet.getDataRange().getDisplayValues();

  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][0] || "").trim() === taskId) {
      sheet.deleteRow(r + 1);
    }
  }

  const rows = [];
  canonicalLanguagePlan_(plan).slice(0, 50).forEach(function(item) {
    rows.push([
      taskId,
      item.code,
      String(
        (plan.find(function(x) {
          return String(x.language_code || x.code || "").trim() === item.code;
        }) || {}).language_name ||
        (plan.find(function(x) {
          return String(x.language_code || x.code || "").trim() === item.code;
        }) || {}).name ||
        item.code
      ).trim(),
      item.transcript_enabled,
      item.transcript_source,
      item.audio_enabled,
      item.audio_source,
      "planned",
      nowText_(),
      ""
    ]);
  });

  if (rows.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 10).setValues(rows);
  }

  if (hadPrevious && previousSig.translation !== nextSig.translation) {
    appendStaleIfDone_(
      taskId,
      "multi",
      "語言輸出設定已變更；多語翻譯需依新設定重新執行"
    );
    appendStaleIfDone_(
      taskId,
      "tts",
      "語言輸出設定已變更；音檔需依新翻譯重新確認"
    );
  } else if (hadPrevious && previousSig.audio !== nextSig.audio) {
    appendStaleIfDone_(
      taskId,
      "tts",
      "音檔語言設定已變更；TTS 需依新設定重新執行"
    );
  }

  return {
    translation_changed:
      hadPrevious && previousSig.translation !== nextSig.translation,
    audio_changed:
      hadPrevious && previousSig.audio !== nextSig.audio
  };
}

function getStatusSheet_() {
  return getSheetByName_(STATUS_SHEET_NAME);
}

function isGenericWorkerError_(errorCode, errorMessage, message) {
  const code = String(errorCode || "").trim();
  const text = [
    String(errorMessage || "").trim(),
    String(message || "").trim()
  ].filter(Boolean).join("｜");

  return (
    code === "web_worker_error" ||
    /CalledProcessError/.test(text) ||
    /Kaggle Kernel 執行失敗/.test(text)
  );
}

function readLatestStatuses_(taskIds) {
  const sheet = getStatusSheet_();
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return {};

  const headers = values[0];
  const col = {};
  headers.forEach(function(name, index) {
    col[String(name || "").trim()] = index;
  });

  const wanted = {};
  taskIds.forEach(function(id) { wanted[id] = true; });

  const result = {};

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const taskId = String(row[col.task_id] || "").trim();
    const stage = String(row[col.stage] || "").trim();

    if (!wanted[taskId] || !stage) continue;
    if (!result[taskId]) result[taskId] = { stages: {} };

    const status = String(row[col.status] || "").trim();
    const errorCode = String(row[col.error_code] || "").trim();
    const errorMessage = String(row[col.error_message] || "").trim();
    const message = String(row[col.message] || "").trim();
    const prior = result[taskId].stages[stage] || null;

    let rootErrorCode = "";
    let rootErrorMessage = "";

    if (status === "error") {
      const generic = isGenericWorkerError_(errorCode, errorMessage, message);

      if (!generic) {
        rootErrorCode = errorCode;
        rootErrorMessage = errorMessage || message;
      } else if (prior && prior.status === "error") {
        rootErrorCode = String(
          prior.root_error_code ||
          (!isGenericWorkerError_(
            prior.error_code,
            prior.error_message,
            prior.message
          ) ? prior.error_code : "")
        ).trim();
        rootErrorMessage = String(
          prior.root_error_message ||
          (!isGenericWorkerError_(
            prior.error_code,
            prior.error_message,
            prior.message
          ) ? (prior.error_message || prior.message) : "")
        ).trim();
      }
    }

    result[taskId].stages[stage] = {
      task_id: taskId,
      stage: stage,
      status: status,
      run_id: String(row[col.run_id] || "").trim(),
      progress: String(row[col.progress] || "").trim(),
      message: message,
      started_at: String(row[col.started_at] || "").trim(),
      finished_at: String(row[col.finished_at] || "").trim(),
      updated_at: String(row[col.updated_at] || "").trim(),
      error_code: errorCode,
      error_message: errorMessage,
      root_error_code: rootErrorCode,
      root_error_message: rootErrorMessage,
      input_revision: String(row[col.input_revision] || "").trim(),
      output_revision: String(row[col.output_revision] || "").trim()
    };
  }

  return result;
}

function taskInfo_(taskId) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "task-info-v5:" + String(taskId || "").trim();
  const cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (_) {}
  }

  const sheet = ensureTaskIdentitySchema_();
  const values = sheet.getDataRange().getDisplayValues();

  for (let r = 1; r < values.length; r++) {
    if (String(values[r][0] || "").trim() === taskId) {
      const result = {
        row: r + 1,
        id: taskId,
        course_uid: String(values[r][TASK_COL.course_uid] || "").trim(),
        schedule_status: String(values[r][TASK_COL.schedule_status] || "").trim(),
        original_period: Number(String(values[r][TASK_COL.original_period] || "").replace(/[^0-9]/g, "")) || null,
        original_lesson: String(values[r][TASK_COL.original_lesson] || "").trim(),
        rescheduled_at: String(values[r][TASK_COL.rescheduled_at] || "").trim(),
        schedule_note: String(values[r][TASK_COL.schedule_note] || "").trim(),
        period: Number(String(values[r][1] || "").replace(/[^0-9]/g, "")),
        lesson: String(values[r][2] || "").trim(),
        title: String(values[r][3] || "").trim(),
        youtube_url: String(values[r][4] || "").trim(),
        lecturer: String(values[r][5] || "").trim()
      };
      cache.put(cacheKey, JSON.stringify(result), 21600);
      return result;
    }
  }

  throw new Error("找不到任務：" + taskId);
}

function ensureTaskNamingMetadata_(taskId) {
  let task = taskInfo_(taskId);
  if (String(task.title || "").trim()) return task;

  const url = String(task.youtube_url || "").trim();
  if (!url) return task;

  try {
    const endpoint =
      "https://www.youtube.com/oembed?format=json&url=" +
      encodeURIComponent(url);
    const response = UrlFetchApp.fetch(endpoint, {
      muteHttpExceptions: true,
      followRedirects: true
    });
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return task;
    }

    const payload = JSON.parse(response.getContentText() || "{}");
    const title = String(payload.title || "").trim();
    if (!title) return task;

    const parts = title.split(/[|｜丨]/)
      .map(function(x) { return String(x || "").trim(); })
      .filter(Boolean);
    const lecturer = String(
      parts.length >= 2
        ? parts[1]
        : (payload.author_name || task.lecturer || "")
    ).trim();

    const sheet = getSheetByName_(TASK_SHEET_NAME);
    sheet.getRange(task.row, 4).setValue(title);
    if (lecturer) sheet.getRange(task.row, 6).setValue(lecturer);

    CacheService.getScriptCache().remove(
      "task-info-v5:" + String(taskId || "").trim()
    );
    task = taskInfo_(taskId);
    return task;
  } catch (_) {
    return task;
  }
}


function periodFolderId_(period) {
  const cache = CacheService.getScriptCache();
  const targetPeriod = Number(period);
  const cacheKey = "period-folder-v3:" + String(targetPeriod);
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const periodSheet = getSheetByName_(PERIOD_SHEET_NAME);
  const rows = periodSheet.getDataRange().getDisplayValues();

  for (let r = 1; r < rows.length; r++) {
    // 不可把「P254」與「第254期」直接串接，否則會變成 254254。
    // 優先以期數代碼欄判斷，期數名稱只作 fallback。
    const codeText = String(rows[r][0] || "").trim();
    const nameText = String(rows[r][1] || "").trim();

    const codeMatch = codeText.match(/(\d+)/);
    const nameMatch = nameText.match(/(\d+)/);
    const codePeriod = codeMatch ? Number(codeMatch[1]) : NaN;
    const namePeriod = nameMatch ? Number(nameMatch[1]) : NaN;

    if (codePeriod !== targetPeriod && namePeriod !== targetPeriod) {
      continue;
    }

    const folderValue = String(rows[r][5] || "").trim();
    const folderMatch =
      folderValue.match(/\/folders\/([A-Za-z0-9_-]+)/) ||
      folderValue.match(/[?&]id=([A-Za-z0-9_-]+)/) ||
      (/^[A-Za-z0-9_-]{10,}$/.test(folderValue)
        ? [folderValue, folderValue]
        : null);

    if (folderMatch && folderMatch[1]) {
      cache.put(cacheKey, folderMatch[1], 21600);
      return folderMatch[1];
    }
  }

  throw new Error(
    "期數設定找不到第" + targetPeriod +
    "期的資料夾 URL，請確認「期數設定」的資料夾URL欄位"
  );
}

function cachedChildFolder_(parent, name) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "folder-id-v2:" + parent.getId() + ":" + name;
  const cachedId = cache.get(cacheKey);

  if (cachedId) {
    try {
      return DriveApp.getFolderById(cachedId);
    } catch (_) {
      cache.remove(cacheKey);
    }
  }

  const iter = parent.getFoldersByName(name);
  if (!iter.hasNext()) throw new Error("找不到資料夾：" + name);
  const folder = iter.next();
  cache.put(cacheKey, folder.getId(), 21600);
  return folder;
}

function lessonNumberFromLabel_(value) {
  const match = String(value || "").match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function courseFolderForPeriod_(period) {
  const periodFolder = DriveApp.getFolderById(periodFolderId_(period));
  return cachedChildFolder_(periodFolder, "01_課程");
}

function lessonFolderForPosition_(period, lessonNumber) {
  const courseFolder = courseFolderForPeriod_(period);
  const name =
    String(Number(lessonNumber)).padStart(2, "0") +
    "_第" + Number(lessonNumber) + "堂";
  return {
    course: courseFolder,
    lesson: cachedChildFolder_(courseFolder, name),
    name: name
  };
}

function clearScheduleCaches_(taskIds, positions) {
  const cache = CacheService.getScriptCache();
  (taskIds || []).filter(Boolean).forEach(function(taskId) {
    cache.remove("task-info-v5:" + taskId);
    cache.remove("lesson-folders-v3:" + taskId);
  });

  (positions || []).forEach(function(pos) {
    try {
      const course = courseFolderForPeriod_(pos.period);
      const name =
        String(Number(pos.lesson)).padStart(2, "0") +
        "_第" + Number(pos.lesson) + "堂";
      cache.remove("folder-id-v2:" + course.getId() + ":" + name);
    } catch (_) {}
  });
}

function swapLessonFolderPositions_(oldPeriod, oldLesson, newPeriod, newLesson) {
  ensurePeriodStructure_(oldPeriod);
  ensurePeriodStructure_(newPeriod);

  const source = lessonFolderForPosition_(oldPeriod, oldLesson);
  const destination = lessonFolderForPosition_(newPeriod, newLesson);

  if (source.lesson.getId() === destination.lesson.getId()) return;

  const token = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
  const sourceTemp = "__SOULKEY_MOVE_A_" + token;
  const destinationTemp = "__SOULKEY_MOVE_B_" + token;

  let sourceRenamed = false;
  let destinationRenamed = false;
  try {
    source.lesson.setName(sourceTemp);
    sourceRenamed = true;
    destination.lesson.setName(destinationTemp);
    destinationRenamed = true;

    if (source.course.getId() !== destination.course.getId()) {
      source.lesson.moveTo(destination.course);
      destination.lesson.moveTo(source.course);
    }
    source.lesson.setName(destination.name);
    destination.lesson.setName(source.name);
  } catch (err) {
    // Best-effort rollback. Folder IDs remain intact even when a rename or
    // cross-period move fails halfway.
    try {
      if (source.course.getId() !== destination.course.getId()) {
        source.lesson.moveTo(source.course);
        destination.lesson.moveTo(destination.course);
      }
    } catch (_) {}
    if (sourceRenamed) {
      try { source.lesson.setName(source.name); } catch (_) {}
    }
    if (destinationRenamed) {
      try { destination.lesson.setName(destination.name); } catch (_) {}
    }
    throw err;
  }
}


/** SKC-* never changes. Pxxx-Lxx always denotes the CURRENT schedule slot. */
function scheduledTaskId_(period, lesson) {
  return "P" + Number(period) + "-L" + String(Number(lesson)).padStart(2, "0");
}

/** Idempotent, permutation-safe task-key update for dependent sheet rows. */
function rekeyTaskReferenceSheets_(mapping) {
  const changed = {};
  Object.keys(mapping || {}).forEach(function(key) {
    if (key !== mapping[key]) changed[key] = mapping[key];
  });
  if (!Object.keys(changed).length) return {status_rows: 0, language_rows: 0};
  const book = SpreadsheetApp.openById(CONTROL_SHEET_ID);
  const counts = {status_rows: 0, language_rows: 0};
  [
    {name: STATUS_SHEET_NAME, count: "status_rows"},
    {name: LANGUAGE_PLAN_SHEET_NAME, count: "language_rows"}
  ].forEach(function(part) {
    const target = book.getSheetByName(part.name);
    if (!target || target.getLastRow() < 2) return;
    const range = target.getRange(2, 1, target.getLastRow() - 1, 1);
    const old = range.getValues();
    const newer = old.map(function(entry) {
      const id = String(entry[0] || "").trim();
      if (Object.prototype.hasOwnProperty.call(changed, id)) {
        counts[part.count]++;
        return [changed[id]];
      }
      return entry;
    });
    if (counts[part.count]) range.setValues(newer);
  });
  return counts;
}

function githubCacheSnapshot_(token, path) {
  const url = "https://api.github.com/repos/" + OWNER + "/" + REPO +
    "/contents/" + githubPathEncode_(path) + "?ref=" + encodeURIComponent(REF);
  const r = UrlFetchApp.fetch(url, {
    headers: {Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json"},
    muteHttpExceptions: true
  });
  const status = r.getResponseCode();
  if (status === 404) return null;
  if (status !== 200) throw new Error("GitHub cache snapshot HTTP " + status);
  const item = JSON.parse(r.getContentText());
  if (!item.content) throw new Error("GitHub cache file has no content: " + path);
  return item.content.replace(/\s/g, "");
}

/** Snapshot ALL old paths before any write; swapping two tasks must not
 * overwrite one source before it is read. GitHub history remains reversible. */
function rekeyGithubTaskCaches_(mapping) {
  const token = String(
    PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN") || ""
  ).trim();
  if (!token) throw new Error("無法轉換 GitHub 課程快取：GITHUB_TOKEN 未設定");
  const templates = [
    "studio-review-cache/{id}/zh.json",
    "studio-review-cache/{id}/en.json",
    "translation-shadow-cache/{id}/gemini/checkpoint.json"
  ];
  const snapshots = [];
  Object.keys(mapping || {}).forEach(function(oldId) {
    const newId = mapping[oldId];
    if (!newId || oldId === newId) return;
    templates.forEach(function(template) {
      const sourcePath = template.replace("{id}", oldId);
      const sourceB64 = githubCacheSnapshot_(token, sourcePath);
      if (sourceB64 === null) return;
      const targetPath = template.replace("{id}", newId);
      const decoded = Utilities.newBlob(
        Utilities.base64Decode(sourceB64)).getDataAsString("UTF-8");
      const payload = JSON.parse(decoded);
      if (payload && typeof payload === "object") payload.task_id = newId;
      snapshots.push({
        path: targetPath,
        content: Utilities.base64Encode(
          Utilities.newBlob(JSON.stringify(payload)).getBytes()),
      });
    });
  });
  snapshots.forEach(function(snapshot) {
    const answer = githubUpsertBase64_(
      token, snapshot.path, snapshot.content,
      "Migrate SoulKey schedule cache preserving course identity"
    );
    if (!answer || !answer.ok) {
      throw new Error(
        "GitHub 課程快取遷移失敗：" + snapshot.path + " " +
        JSON.stringify(answer || {}).slice(0, 300));
    }
  });
  return {updated_cache_files: snapshots.length};
}

/** Called only after all Drive folder renames succeeded. Stable SKC IDs and
 * immutable file IDs remain unchanged. These mapped Pxxx-Lxx keys refer to
 * CURRENT slots rather than the old task's creation order. */
function finishScheduleIdMigration_(sheet, updatedRows, rekeys, positions) {
  if (!Object.keys(rekeys).length) {
    return {rekeys: {}, caches: {updated_cache_files: 0},
      refs: {status_rows: 0, language_rows: 0}};
  }
  const all = sheet.getDataRange().getValues();
  const updatedPositions = {};
  (updatedRows || []).forEach(function(item) {
    updatedPositions[item.sheetRow] = true;
  });
  all.slice(1).forEach(function(row, idx) {
    const id = String(row[0] || "").trim();
    if (!id || updatedPositions[idx + 2]) return;
    if (Object.values(rekeys).indexOf(id) >= 0) {
      throw new Error("調課後的課程序號與其他課程衝突：" + id);
    }
  });
  // Preserve Github caches before switching any Sheets task references.
  const caches = rekeyGithubTaskCaches_(rekeys);
  const refs = rekeyTaskReferenceSheets_(rekeys);
  updatedRows.forEach(function(item) {
    const newId = rekeys[item.id];
    if (newId) {
      sheet.getRange(item.sheetRow, 1).setValue(newId);
    }
  });
  clearScheduleCaches_(
    Object.keys(rekeys).concat(Object.values(rekeys)), positions || []);
  return {rekeys: rekeys, caches: caches, refs: refs};
}

function reorderPeriodTasks_(period, orderedTaskIds) {
  period = Number(period || 0);
  orderedTaskIds = (orderedTaskIds || []).map(function(x) {
    return String(x || "").trim();
  }).filter(Boolean);

  if (!period || !orderedTaskIds.length) {
    throw new Error("期內排序需要 period 與 ordered_task_ids");
  }
  if (new Set(orderedTaskIds).size !== orderedTaskIds.length) {
    throw new Error("期內排序包含重複課程");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheet = ensureTaskIdentitySchema_();
    const rowCount = Math.max(0, sheet.getLastRow() - 1);
    const values = rowCount
      ? sheet.getRange(2, 1, rowCount, TASK_TOTAL_COLUMNS).getValues()
      : [];

    const periodItems = [];
    values.forEach(function(row, index) {
      const rowPeriod = Number(String(row[1] || "").replace(/[^0-9]/g, ""));
      const status = String(row[TASK_COL.schedule_status] || "").trim();
      const id = String(row[0] || "").trim();
      const lesson = lessonNumberFromLabel_(row[2]);
      if (id && rowPeriod === period && status !== "已取消" && lesson) {
        periodItems.push({
          id: id,
          rowIndex: index,
          lesson: lesson,
          row: row.slice()
        });
      }
    });

    periodItems.sort(function(a, b) { return a.lesson - b.lesson; });

    const existingIds = periodItems.map(function(x) { return x.id; }).sort();
    const requestedIds = orderedTaskIds.slice().sort();
    if (
      existingIds.length !== requestedIds.length ||
      existingIds.join("|") !== requestedIds.join("|")
    ) {
      throw new Error(
        "新順序必須包含第" + period + "期目前全部課程，不能缺少或加入其他期課程"
      );
    }

    const currentOrder = periodItems.map(function(x) { return x.id; });
    if (currentOrder.join("|") === orderedTaskIds.join("|")) {
      return {
        ok: true,
        period: period,
        changed: false,
        ordered_task_ids: orderedTaskIds,
        message: "課程順序沒有變更"
      };
    }

    const courseFolder = courseFolderForPeriod_(period);
    const byId = {};
    const foldersByTask = {};
    periodItems.forEach(function(item) {
      byId[item.id] = item;
      const folderName =
        String(item.lesson).padStart(2, "0") + "_第" + item.lesson + "堂";
      foldersByTask[item.id] = cachedChildFolder_(courseFolder, folderName);
    });

    const token = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    const originalNames = {};
    const renamedToTemp = [];

    try {
      // Phase 1: free every lesson name in one pass. Folder IDs and contents
      // stay untouched; only the names under the same parent change.
      periodItems.forEach(function(item, index) {
        const folder = foldersByTask[item.id];
        originalNames[item.id] = folder.getName();
        folder.setName(
          "__SOULKEY_REORDER_" + token + "_" + String(index + 1).padStart(2, "0")
        );
        renamedToTemp.push(item.id);
      });

      const timestamp = nowText_();
      const updatedRows = [];

      // Phase 2: assign the requested schedule in the sheet.
      // Keep SKC immutable while recalculating each slot's Pxxx-Lxx.
      const rekeys = {};
      orderedTaskIds.forEach(function(taskId, positionIndex) {
        const item = byId[taskId];
        const newLesson = positionIndex + 1;
        const oldLesson = item.lesson;
        const scheduledId = scheduledTaskId_(period, newLesson);
        if (taskId !== scheduledId) rekeys[taskId] = scheduledId;
        const row = item.row.slice();

        row[1] = period;
        row[2] = "第" + newLesson + "堂";
        row[TASK_COL.schedule_status] =
          oldLesson === newLesson ? (row[TASK_COL.schedule_status] || "已排定") : "已調課";
        if (oldLesson !== newLesson) {
          row[TASK_COL.rescheduled_at] = timestamp;
          row[TASK_COL.schedule_note] =
            "第" + period + "期整批排序：第" + oldLesson +
            "堂 → 第" + newLesson + "堂";
        }
        row[18] = timestamp;
        updatedRows.push({
          sheetRow: item.rowIndex + 2,
          values: row,
          id: taskId,
          oldLesson: oldLesson,
          newLesson: newLesson
        });
      });

      updatedRows.forEach(function(item) {
        sheet.getRange(item.sheetRow, 1, 1, TASK_TOTAL_COLUMNS)
          .setValues([item.values]);
      });

      // Phase 3: map the exact same lesson folders to their new slot names.
      orderedTaskIds.forEach(function(taskId, positionIndex) {
        const newLesson = positionIndex + 1;
        foldersByTask[taskId].setName(
          String(newLesson).padStart(2, "0") + "_第" + newLesson + "堂"
        );
      });

      clearScheduleCaches_(
        orderedTaskIds,
        orderedTaskIds.map(function(_, index) {
          return {period: period, lesson: index + 1};
        })
      );

      // Formal filenames are updated once per moved course, after the schedule
      // is already final. This is much faster than chaining pairwise swaps.
      const renamed = [];
      updatedRows.forEach(function(item) {
        if (item.oldLesson === item.newLesson) return;
        try {
          renamed.push(migrateOneLessonFormalNames_(item.id));
        } catch (err) {
          renamed.push({
            task_id: item.id,
            warning: String(err && err.message ? err.message : err)
          });
        }
      });

      const migration = finishScheduleIdMigration_(
        sheet, updatedRows, rekeys,
        orderedTaskIds.map(function(_, index) {
          return {period: period, lesson: index + 1};
        })
      );
      const orderedScheduledIds = orderedTaskIds.map(function(_, index) {
        return scheduledTaskId_(period, index + 1);
      });
      return {
        ok: true,
        period: period,
        changed: true,
        previous_order: currentOrder,
        ordered_task_ids: orderedScheduledIds,
        id_rekeys: migration.rekeys,
        migrated_refs: migration.refs,
        migrated_cache_files: migration.caches.updated_cache_files,
        moved_count: updatedRows.filter(function(x) {
          return x.oldLesson !== x.newLesson;
        }).length,
        renamed: renamed,
        message:
          "第" + period + "期排序完成：" +
          orderedTaskIds.map(function(id, i) {
            return "第" + (i + 1) + "堂=" +
              scheduledTaskId_(period, i + 1);
          }).join("、")
      };

    } catch (err) {
      // Restore both sheet rows and folder names. No file bytes are touched.
      periodItems.forEach(function(item) {
        try {
          sheet.getRange(item.rowIndex + 2, 1, 1, TASK_TOTAL_COLUMNS)
            .setValues([item.row]);
        } catch (_) {}
      });

      renamedToTemp.forEach(function(taskId) {
        try {
          foldersByTask[taskId].setName(originalNames[taskId]);
        } catch (_) {}
      });

      clearScheduleCaches_(
        orderedTaskIds,
        periodItems.map(function(item) {
          return {period: period, lesson: item.lesson};
        })
      );

      throw new Error(
        "第" + period + "期整批排序失敗，已嘗試復原：" +
        String(err && err.message ? err.message : err)
      );
    }
  } finally {
    lock.releaseLock();
  }
}


function rescheduleTask_(taskId, newPeriod, newLesson) {
  const normalizedId = String(taskId || "").trim();
  newPeriod = Number(newPeriod || 0);
  newLesson = Number(newLesson || 0);

  if (!normalizedId || !newPeriod || !newLesson) {
    throw new Error("調課需要 task_id、新期數與新堂次");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = ensureTaskIdentitySchema_();
    const values = sheet.getRange(
      2, 1, Math.max(0, sheet.getLastRow() - 1), TASK_TOTAL_COLUMNS
    ).getValues();

    let sourceIndex = -1;
    let destinationIndex = -1;

    for (let i = 0; i < values.length; i++) {
      const rowId = String(values[i][0] || "").trim();
      if (rowId === normalizedId) sourceIndex = i;

      const p = Number(String(values[i][1] || "").replace(/[^0-9]/g, ""));
      const l = lessonNumberFromLabel_(values[i][2]);
      const scheduleStatus = String(values[i][TASK_COL.schedule_status] || "").trim();
      if (
        rowId && rowId !== normalizedId &&
        p === newPeriod && l === newLesson &&
        scheduleStatus !== "已取消"
      ) {
        destinationIndex = i;
      }
    }

    if (sourceIndex < 0) throw new Error("找不到要調整的課程：" + normalizedId);

    const sourceRow = values[sourceIndex].slice();
    const oldPeriod = Number(String(sourceRow[1] || "").replace(/[^0-9]/g, ""));
    const oldLesson = lessonNumberFromLabel_(sourceRow[2]);
    if (!oldPeriod || !oldLesson) throw new Error("原課程期數／堂次不完整");

    if (oldPeriod === newPeriod && oldLesson === newLesson) {
      return {
        ok: true,
        task_id: normalizedId,
        course_uid: String(sourceRow[TASK_COL.course_uid] || ""),
        changed: false,
        message: "課程已經在指定位置"
      };
    }

    const destinationRow =
      destinationIndex >= 0 ? values[destinationIndex].slice() : null;
    const destinationTaskId =
      destinationRow ? String(destinationRow[0] || "").trim() : "";

    const timestamp = nowText_();
    const sourceHistory =
      "由第" + oldPeriod + "期第" + oldLesson + "堂 → " +
      "第" + newPeriod + "期第" + newLesson + "堂";

    sourceRow[1] = newPeriod;
    sourceRow[2] = "第" + newLesson + "堂";
    sourceRow[TASK_COL.schedule_status] = "已調課";
    sourceRow[TASK_COL.rescheduled_at] = timestamp;
    sourceRow[TASK_COL.schedule_note] = sourceHistory;
    sourceRow[18] = timestamp;

    if (destinationRow) {
      const destinationHistory =
        "因 " + normalizedId + " 調課交換：由第" +
        newPeriod + "期第" + newLesson + "堂 → 第" +
        oldPeriod + "期第" + oldLesson + "堂";
      destinationRow[1] = oldPeriod;
      destinationRow[2] = "第" + oldLesson + "堂";
      destinationRow[TASK_COL.schedule_status] = "已調課";
      destinationRow[TASK_COL.rescheduled_at] = timestamp;
      destinationRow[TASK_COL.schedule_note] = destinationHistory;
      destinationRow[18] = timestamp;
    }

    // Write schedule first, then move the whole lesson folders. If Drive fails,
    // restore the original sheet rows so there is never a silent mismatch.
    sheet.getRange(sourceIndex + 2, 1, 1, TASK_TOTAL_COLUMNS).setValues([sourceRow]);
    if (destinationRow) {
      sheet.getRange(destinationIndex + 2, 1, 1, TASK_TOTAL_COLUMNS)
        .setValues([destinationRow]);
    }

    clearScheduleCaches_(
      [normalizedId, destinationTaskId],
      [
        {period: oldPeriod, lesson: oldLesson},
        {period: newPeriod, lesson: newLesson}
      ]
    );

    try {
      swapLessonFolderPositions_(oldPeriod, oldLesson, newPeriod, newLesson);
    } catch (err) {
      sheet.getRange(sourceIndex + 2, 1, 1, TASK_TOTAL_COLUMNS)
        .setValues([values[sourceIndex]]);
      if (destinationIndex >= 0) {
        sheet.getRange(destinationIndex + 2, 1, 1, TASK_TOTAL_COLUMNS)
          .setValues([values[destinationIndex]]);
      }
      clearScheduleCaches_(
        [normalizedId, destinationTaskId],
        [
          {period: oldPeriod, lesson: oldLesson},
          {period: newPeriod, lesson: newLesson}
        ]
      );
      throw new Error(
        "Drive 課程資料夾移動失敗，控制表已自動復原：" +
        String(err && err.message ? err.message : err)
      );
    }

    clearScheduleCaches_(
      [normalizedId, destinationTaskId],
      [
        {period: oldPeriod, lesson: oldLesson},
        {period: newPeriod, lesson: newLesson}
      ]
    );

    // Renaming is non-destructive and keeps every Drive file ID.
    const renamed = [];
    [normalizedId, destinationTaskId].filter(Boolean).forEach(function(id) {
      try { renamed.push(migrateOneLessonFormalNames_(id)); } catch (_) {}
    });
    const rekeys = {};
    const sourceNewId = scheduledTaskId_(newPeriod, newLesson);
    if (sourceNewId !== normalizedId) rekeys[normalizedId] = sourceNewId;
    const destinationNewId = destinationTaskId
      ? scheduledTaskId_(oldPeriod, oldLesson) : "";
    if (destinationTaskId && destinationNewId !== destinationTaskId) {
      rekeys[destinationTaskId] = destinationNewId;
    }
    const migration = finishScheduleIdMigration_(
      sheet,
      [{sheetRow: sourceIndex + 2, id: normalizedId}].concat(
        destinationTaskId
        ? [{sheetRow: destinationIndex + 2, id: destinationTaskId}]
        : []
      ),
      rekeys,
      [{period: oldPeriod, lesson: oldLesson},
       {period: newPeriod, lesson: newLesson}]
    );

    return {
      ok: true,
      task_id: sourceNewId,
      id_rekeys: migration.rekeys,
      migrated_refs: migration.refs,
      migrated_cache_files: migration.caches.updated_cache_files,
      course_uid: String(sourceRow[TASK_COL.course_uid] || ""),
      changed: true,
      old_period: oldPeriod,
      old_lesson: "第" + oldLesson + "堂",
      new_period: newPeriod,
      new_lesson: "第" + newLesson + "堂",
      swapped_with: destinationTaskId || null,
      renamed: renamed,
      message: destinationTaskId
        ? "調課完成，已與 " + destinationTaskId + " 交換"
        : "調課完成"
    };
  } finally {
    lock.releaseLock();
  }
}

function lessonFolders_(taskId) {
  // Pxxx-Lxx follows the CURRENT schedule; SKC-* is the stable course UID.
  // Always resolve current Drive folders from the control sheet.
  const task = taskInfo_(taskId);
  const lessonNumber = Number(String(task.lesson || "").replace(/[^0-9]/g, ""));
  if (!task.period || !lessonNumber) {
    throw new Error("任務缺少目前期數或堂次：" + taskId);
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = "lesson-folders-v3:" + String(taskId || "").trim();
  const cached = cache.get(cacheKey);

  if (cached) {
    try {
      const ids = JSON.parse(cached);
      return {
        task: task,
        lesson: DriveApp.getFolderById(ids.lesson),
        source: DriveApp.getFolderById(ids.source),
        transcript: DriveApp.getFolderById(ids.transcript),
        translation: DriveApp.getFolderById(ids.translation)
      };
    } catch (_) {
      cache.remove(cacheKey);
    }
  }

  const periodFolder = DriveApp.getFolderById(periodFolderId_(task.period));
  const courseFolder = cachedChildFolder_(periodFolder, "01_課程");
  const lessonFolder = cachedChildFolder_(
    courseFolder,
    String(lessonNumber).padStart(2, "0") + "_第" + lessonNumber + "堂"
  );
  const source = cachedChildFolder_(lessonFolder, "00_來源資訊");
  const transcript = cachedChildFolder_(lessonFolder, "01_中文逐字稿");
  const translation = cachedChildFolder_(lessonFolder, "02_翻譯稿");

  cache.put(
    cacheKey,
    JSON.stringify({
      lesson: lessonFolder.getId(),
      source: source.getId(),
      transcript: transcript.getId(),
      translation: translation.getId()
    }),
    21600
  );

  return {
    task: task,
    lesson: lessonFolder,
    source: source,
    transcript: transcript,
    translation: translation
  };
}

function youtubeCaptureFiles_(taskId) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!normalizedTaskId) {
    return {
      ok: false,
      task_id: normalizedTaskId,
      error: "missing_task_id",
      message: "缺少 task_id",
      cc_files: [],
      audio_files: []
    };
  }

  const task = ensureTaskNamingMetadata_(normalizedTaskId);
  const lessonNumber = Number(String(task.lesson || "").replace(/[^0-9]/g, ""));
  const resolved = lessonFolders_(normalizedTaskId);
  const lessonFolder = resolved.lesson;
  const sourceFolder = resolved.source;
  const transcriptFolder = resolved.transcript;
  const audioFolder = cachedChildFolder_(lessonFolder, "04_音檔");

  function fileInfo_(file, kind) {
    const name = String(file.getName() || "");
    const canonical =
      canonicalFromDescription_(file.getDescription()) ||
      (formalizableCanonicalName_(name) ? name : "");
    return {
      kind: kind,
      id: file.getId(),
      name: name,
      display_name:
        canonical && String(task.title || "").trim()
          ? formalDriveName_(normalizedTaskId, canonical)
          : name,
      url: file.getUrl(),
      size: Number(file.getSize() || 0),
      updated_at: file.getLastUpdated()
        ? file.getLastUpdated().toISOString()
        : ""
    };
  }

  const ccFiles = [];
  const sourceFiles = sourceFolder.getFiles();
  while (sourceFiles.hasNext()) {
    const file = sourceFiles.next();
    const name = String(file.getName() || "");
    if (
      (
        /^youtube\.[^.]+\.(json|txt|srt|transcript\.txt)$/i.test(name) &&
        !/^youtube\.zh(?:-|\.)/i.test(name)
      ) ||
      /_(英文|泰文|西班牙文|印尼文|越南文|信德文|泰米爾文|日文|韓文|高棉文)CC(資料\.json|時間軸\.txt|純逐字稿\.txt|字幕\.srt)$/i.test(name)
    ) {
      ccFiles.push(fileInfo_(file, "cc"));
    }
  }

  const asrFiles = [];
  const transcriptFiles = transcriptFolder.getFiles();
  const asrNames = {
    "segments.json": true,
    "zh-TW.txt": true,
    "zh-TW.transcript.txt": true,
    "zh-TW.srt": true
  };
  while (transcriptFiles.hasNext()) {
    const file = transcriptFiles.next();
    const name = String(file.getName() || "");
    if (
      asrNames[name] ||
      /_(中文ASR資料\.json|中文ASR時間軸\.txt|中文純逐字稿\.txt|中文ASR字幕\.srt)$/i.test(name)
    ) {
      asrFiles.push(fileInfo_(file, "asr"));
    }
  }

  const audioFiles = [];
  const audioIter = audioFolder.getFiles();
  while (audioIter.hasNext()) {
    const file = audioIter.next();
    const name = String(file.getName() || "");
    if (
      /^youtube\..+\.mp3$/i.test(name) ||
      name === "youtube-audio-manifest.json" ||
      /_(中文|英文|泰文|西班牙文|印尼文|越南文|信德文|泰米爾文|日文|韓文|高棉文)YouTube音軌\.mp3$/i.test(name) ||
      /_YouTube音軌清單\.json$/i.test(name)
    ) {
      audioFiles.push(fileInfo_(file, "audio"));
    }
  }

  function byName_(a, b) {
    return String(a.name || "").localeCompare(String(b.name || ""));
  }
  ccFiles.sort(byName_);
  asrFiles.sort(byName_);
  audioFiles.sort(byName_);

  return {
    ok: true,
    task_id: normalizedTaskId,
    period: Number(task.period || 0),
    lesson: "第" + lessonNumber + "堂",
    source_folder_url:
      "https://drive.google.com/drive/folders/" + sourceFolder.getId(),
    transcript_folder_url:
      "https://drive.google.com/drive/folders/" + transcriptFolder.getId(),
    audio_folder_url:
      "https://drive.google.com/drive/folders/" + audioFolder.getId(),
    cc_files: ccFiles,
    asr_files: asrFiles,
    audio_files: audioFiles,
    server_time: new Date().toISOString()
  };
}


// Recover the canonical language key from a formally named Drive MP3 that was
// uploaded outside our uploader (no SOULKEY_CANONICAL_NAME marker).
// In particular, manual P257-L02 Khmer MP3 must be visible in Course Files.
// Never treat a short voice teaser as the full lesson or label a full natural
// preview as time-aligned.
function recoverFormalAudioCanonicalName_(name) {
  const raw = String(name || "").trim();
  const labels = {
    "英文": "en", "泰文": "th", "西班牙文": "es", "印尼文": "id",
    "越南文": "vi", "印地語": "hi", "印地文": "hi", "信德文": "hi",
    "泰米爾文": "ta", "日文": "ja", "韓文": "ko", "高棉文": "km",
    "孟加拉文": "bn", "尼泊爾文": "ne", "寮文": "lo", "緬甸文": "my", "義大利文": "it", "葡萄牙文": "pt"
  };
  const match = /_(英文|泰文|西班牙文|印尼文|越南文|印地語|印地文|信德文|泰米爾文|日文|韓文|高棉文|孟加拉文|尼泊爾文|寮文|緬甸文|義大利文|葡萄牙文)(TTS音檔|自然試聽版)\.mp3$/i.exec(raw);
  if (!match) return "";
  const code = labels[match[1]];
  if (!code) return "";
  return code + (match[2] === "自然試聽版" ? ".preview.mp3" : ".mp3");
}


// Dedicated lightweight lookup: do not scan transcript/ZIP/TTS segment caches.
function ttsShareLinks_(taskId,refresh) {
  const id = String(taskId || "").trim();
  if (!/^P\d+-L\d+$/i.test(id)) {
    return {ok:false,task_id:id,error:"invalid_task_id"};
  }
  if(/^P266-L(?:01|03|04)$/.test(id)&&!refresh)return skP266FastShare_(id);
  if(skShareModern_(id))return skShareRead_(id);
  const folders = lessonFolders_(id);
  const audioFolder = cachedChildFolder_(folders.lesson, "04_音檔");
  // Current lessons show only the requested six languages, not all 16.
  const modern=Number((id.match(/^P(\d+)-/)||[])[1]||0)>=261;
  const codes=modern?["en","th","es","id","km","vi"]:
    ["en","th","es","id","vi","hi","ta","ja",
     "ko","km","bn","ne","lo","my","it","pt"];
  const files = [];
  // Every share link must be checked against today's approved source revision.
  // The earlier receipt may still exist in Drive after a later QA correction.
  const p261=Number((id.match(/^P(\d+)-/)||[])[1]||0)>=261;
  let currentSource=null,currentTerms=[];
  if(p261){
    try{
      currentSource=soulkeyNextSources_(id)[0]||null;
      if(currentSource)currentTerms=skNQTerms_();
    }catch(e){
      Logger.log("[NATIVE-SHARE] source unavailable: "+String(e).slice(0,120));
    }
  }
  codes.forEach(function(code) {
    const canonical = code + ".mp3";
    // Full narration is preferred. If the timing-constrained deliverable
    // does not exist, allow the complete natural preview as a separately
    // marked standalone listening file (never claim video synchronization).
    const candidates = [
      {canonical:canonical,preview:false},
      {canonical:code + ".preview.mp3",preview:true}
    ];
    // Return both official and review audio, if present. A newer review
    // result must not disappear just because an older official MP3 exists.
    if(p261){
      const receipt=readJsonFile_(folders.translation,
        "sheets.native_tts."+code+".json");
      let expected=null;
      try{
        if(currentSource)expected=skAudioPayload_(currentSource,code,currentTerms);
      }catch(e){
        Logger.log("[NATIVE-SHARE] revision for "+code+": "+
          String(e).slice(0,110));
      }
      // Do NOT advertise an MP3 generated from an obsolete English or
      // Gemma QA revision even if its Drive file still exists.
      if(!expected || !receipt ||
         receipt.release_tag!==expected.tag ||
         receipt.source_sha256!==expected.sha)return;
      // P263+: official share lists require the exact approved source
      // document and a verified formal MP3, not just a receipt or preview.
      if(Number((id.match(/^P(\d+)-/)||[])[1]||0)>=263 &&
         (receipt.status!=="done" || !skAudioVerifiedSource_(currentSource,code,expected)))return;
      // Native receipts live in the translation folder. A versioned MP3 is
      // only shown when the current Drive ID and actual file agree.
      if(receipt.mp3_drive_id &&
         ["done","needs_review"].indexOf(String(receipt.status))>=0){
        try{
          const f=DriveApp.getFileById(receipt.mp3_drive_id);
          const versioned=id+"-"+code+"-"+
            String(receipt.source_sha256||"").slice(0,16)+
            (receipt.status==="done"?".mp3":".preview.mp3");
          if(f.getName()===versioned && Number(f.getSize())>0 &&
             !f.isTrashed()){
            files.push({id:f.getId(),name:f.getName(),
              canonical_name:code+(receipt.status==="done"?".mp3":".preview.mp3"),
              needs_timing_review:receipt.status!=="done",
              audio_kind:receipt.status==="done"?"formal_aligned":"standalone_preview",
              native_verified:true,
              url:f.getUrl(),size:Number(f.getSize()),group_key:"audio",group_label:"音檔"});
          }
        }catch(err){Logger.log("[NATIVE-SHARE] "+code+" "+String(err).slice(0,100));}
      }
      return;
    }
    candidates.forEach(function(entry) {
      const names=[formalDriveName_(id,entry.canonical),entry.canonical];
      let file=null;
      for (let i=0; i<names.length; i++){
        const matches=audioFolder.getFilesByName(names[i]);
        if(matches.hasNext()){
          file=matches.next();
          break;
        }
      }
      if (!file) return;
      const size = Number(file.getSize() || 0);
      if (!(size > 0)) return;
      files.push({
        id:file.getId(),
        name:file.getName(),
        canonical_name:entry.canonical,
        needs_timing_review:entry.preview,
        audio_kind:entry.preview?"standalone_preview":"formal_aligned",
        url:file.getUrl(),
        size:size,
        group_key:"audio",
        group_label:"音檔"
      });
    });
  });
  return {
    ok:true,task_id:id,groups:[{key:"audio",label:"音檔",files:files}],
    total_files:files.length,server_time:new Date().toISOString()
  };
}

function courseFilesOverview_(taskId) {
  const normalizedTaskId = String(taskId || "").trim();
  if (!normalizedTaskId) {
    return {
      ok: false,
      task_id: normalizedTaskId,
      error: "missing_task_id",
      message: "缺少 task_id",
      groups: [],
      total_files: 0
    };
  }

  const task = ensureTaskNamingMetadata_(normalizedTaskId);
  const resolved = lessonFolders_(normalizedTaskId);
  const lessonFolder = resolved.lesson;
  const audioFolder = cachedChildFolder_(lessonFolder, "04_音檔");
  const videoFolder = cachedChildFolder_(lessonFolder, "05_完成影片");

  function fileInfo_(file, groupKey, groupLabel) {
    const actualName = String(file.getName() || "");
    const canonical =
      canonicalFromDescription_(file.getDescription()) ||
      (formalizableCanonicalName_(actualName) ? actualName : "") ||
      (groupKey === "audio" ? recoverFormalAudioCanonicalName_(actualName) : "");
    const displayName =
      canonical && String(task.title || "").trim()
        ? formalDriveName_(normalizedTaskId, canonical)
        : actualName;

    return {
      id: file.getId(),
      name: actualName,
      canonical_name: canonical,
      display_name: displayName,
      url: file.getUrl(),
      size: Number(file.getSize() || 0),
      updated_at: file.getLastUpdated()
        ? file.getLastUpdated().toISOString()
        : "",
      group_key: groupKey,
      group_label: groupLabel
    };
  }

  function collectFolder_(folder, groupKey, groupLabel) {
    const out = [];
    const iter = folder.getFiles();
    while (iter.hasNext()) {
      const file = iter.next();
      const name = String(file.getName() || "");
      // ZIP segment caches can number in the hundreds per language.
      // Skip them BEFORE requesting description, size and modified time
      // for each file: none is a user-facing deliverable.
      if (groupKey === "transcript" && !/\.txt$/i.test(name)) continue;
      if (groupKey === "audio" && !/\.mp3$/i.test(name)) continue;
      if (groupKey === "video" && !/\.(mp4|mkv|webm)$/i.test(name)) continue;
      out.push(fileInfo_(file, groupKey, groupLabel));
    }
    return out;
  }

  function canonicalName_(item) {
    const canonical = String(item.canonical_name || "").trim();
    if (canonical) return canonical;
    const actualName = String(item.name || "").trim();
    return recoverFormalAudioCanonicalName_(actualName) || actualName;
  }

  function transcriptChoice_(items, language) {
    const lang = String(language || "").trim();
    const candidates = [];

    items.forEach(function(item) {
      const name = canonicalName_(item);
      let priority = 0;

      if (lang === "zh-TW") {
        if (name === "zh-TW.final.txt") priority = 100;
        else if (name === "zh-TW.readable.txt") priority = 80;
        else if (name === "zh-TW.transcript.txt") priority = 60;
      } else if (lang === "en") {
        if (name === "en.final.txt") priority = 100;
        else if (name === "en.txt") priority = 80;
        else if (name === "youtube.en.transcript.txt") priority = 60;
      } else {
        if (name === lang + ".final.txt") priority = 100;
        else if (name === lang + ".txt") priority = 80;
      }

      if (priority) {
        candidates.push({priority: priority, item: item});
      }
    });

    candidates.sort(function(a, b) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return String(b.item.updated_at || "").localeCompare(
        String(a.item.updated_at || "")
      );
    });

    return candidates.length ? candidates[0].item : null;
  }

  // File overview is intentionally a deliverables view, not a raw Drive browser.
  // JSON / manifests / checkpoints / QA / WAV / ZIP / SRT / intermediate
  // timeline files remain in Drive for the pipeline but are hidden here.
  const transcriptPool = []
    .concat(collectFolder_(resolved.source, "transcript", "逐字稿"))
    .concat(collectFolder_(resolved.transcript, "transcript", "逐字稿"))
    .concat(collectFolder_(resolved.translation, "transcript", "逐字稿"));

  const transcriptLanguages = ["zh-TW", "en", "th", "es", "id", "vi", "hi", "ta", "ja", "ko", "km", "bn", "ne", "lo", "my", "it", "pt"];
  const transcriptFiles = transcriptLanguages
    .map(function(lang) { return transcriptChoice_(transcriptPool, lang); })
    .filter(Boolean);

  const audioPool = collectFolder_(audioFolder, "audio", "音檔")
    .filter(function(item) {
      const name = canonicalName_(item);
      return /\.mp3$/i.test(name || item.name || "");
    });

  function audioBaseLang_(name) {
    const value = String(name || "").trim();
    let m = /^([A-Za-z-]+)\.preview\.mp3$/i.exec(value);
    if (m) return String(m[1] || "").toLowerCase().split("-")[0];
    m = /^youtube\.([A-Za-z-]+)\.mp3$/i.exec(value);
    if (m) return String(m[1] || "").toLowerCase().split("-")[0];
    m = /^([A-Za-z-]+)\.mp3$/i.exec(value);
    if (m) return String(m[1] || "").toLowerCase().split("-")[0];
    return "";
  }

  function audioChoice_(items, lang) {
    const wanted = String(lang || "").toLowerCase().split("-")[0];
    const candidates = [];

    items.forEach(function(item) {
      const name = canonicalName_(item);
      if (audioBaseLang_(name) !== wanted) return;

      let priority = 0;
      if (/^[A-Za-z-]+\.mp3$/i.test(name)) priority = 100;
      else if (/^youtube\.[A-Za-z-]+\.mp3$/i.test(name)) priority = 40;

      if (priority) {
        candidates.push({priority: priority, item: item});
      }
    });

    candidates.sort(function(a, b) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return String(b.item.updated_at || "").localeCompare(
        String(a.item.updated_at || "")
      );
    });

    return candidates.length ? candidates[0].item : null;
  }

  const audioLanguages = ["en", "th", "es", "id", "vi", "hi", "ta", "ja", "ko", "km", "bn", "ne", "lo", "my", "it", "pt"];
  const canonicalAudioFiles = audioLanguages
    .map(function(lang) { return audioChoice_(audioPool, lang); })
    .filter(Boolean);

  // Always make real previews visible, including when an older official
  // MP3 remains on Drive. UI distinguishes qualified vs review-only files.
  const previewAudioFiles = audioLanguages
    .map(function(lang) {
      const item=audioPool.find(function(file) {
        return canonicalName_(file) === lang + ".preview.mp3";
      });
      if (!item) return null;
      return Object.assign({}, item, {
        // Preserve the same period/lesson/course/lecturer naming used by
        // the actual Drive file instead of replacing it with a short label.
        display_name: formalDriveName_(
          normalizedTaskId, lang + ".preview.mp3"
        ),
        needs_timing_review: true,
        audio_kind: "standalone_preview"
      });
    })
    .filter(Boolean);

  const audioFiles = canonicalAudioFiles.concat(previewAudioFiles);

  const videoFiles = collectFolder_(videoFolder, "video", "完成影片")
    .filter(function(item) {
      const name = canonicalName_(item);
      return /\.(mp4|mkv|webm)$/i.test(name || item.name || "");
    });

  function sortFiles_(files) {
    files.sort(function(a, b) {
      return String(a.display_name || a.name || "")
        .localeCompare(String(b.display_name || b.name || ""));
    });
    return files;
  }

  const groups = [
    {
      key: "transcript",
      label: "逐字稿",
      folder_url: "",
      files: sortFiles_(transcriptFiles)
    },
    {
      key: "audio",
      label: "音檔",
      folder_url:
        "https://drive.google.com/drive/folders/" + audioFolder.getId(),
      files: sortFiles_(audioFiles)
    },
    {
      key: "video",
      label: "完成影片",
      folder_url:
        "https://drive.google.com/drive/folders/" + videoFolder.getId(),
      files: sortFiles_(videoFiles)
    }
  ];

  const totalFiles = groups.reduce(function(total, group) {
    return total + group.files.length;
  }, 0);

  return {
    ok: true,
    task_id: normalizedTaskId,
    lesson_folder_url:
      "https://drive.google.com/drive/folders/" + lessonFolder.getId(),
    total_files: totalFiles,
    groups: groups,
    server_time: new Date().toISOString()
  };
}

function formalizableCanonicalName_(name) {
  const value = String(name || "").trim();
  if (!value) return false;

  const fixed = {
    "source_info.json": true,
    "segments.json": true,
    "zh-TW.txt": true,
    "zh-TW.transcript.txt": true,
    "zh-TW.srt": true,
    "zh-TW.polished.json": true,
    "zh-TW.polished.txt": true,
    "zh-TW.polished.srt": true,
    "zh-TW.readable.txt": true,
    "polish_report.json": true,
    "zh-TW.final.json": true,
    "zh-TW.final.txt": true,
    "zh-TW.final.srt": true,
    "zh-TW.vernacular.json": true,
    "zh-TW.vernacular.txt": true,
    "zh-TW.vernacular.srt": true,
    "zh-TW.vernacular.final.json": true,
    "zh-TW.vernacular.final.txt": true,
    "zh-TW.vernacular.final.srt": true,
    "youtube-audio-manifest.json": true,
    "subtitle_manifest.json": true,
    "gemini.qa.json": true,
    "gemini-shadow-checkpoint.json": true,
    "zh-TW.review.manifest.json": true
  };
  if (fixed[value]) return true;

  return (
    /^youtube\.[^.]+\.(json|txt|srt|mp3)$/.test(value) ||
    /^youtube\.[^.]+\.transcript\.txt$/.test(value) ||
    /^[A-Za-z-]+\.final\.(json|txt|srt)$/.test(value) ||
    /^[A-Za-z-]+\.(json|txt|srt|mp3|wav)$/.test(value) ||
    /^[A-Za-z-]+\.tts_manifest\.json$/.test(value) ||
    /^[A-Za-z-]+\.segments\.zip$/.test(value) ||
    /^zh-TW\.review\.\d+\.json$/.test(value) ||
    /\.(mp4|mkv|webm)$/i.test(value)
  );
}

function migrateOneLessonFormalNames_(taskId) {
  const folders = lessonFolders_(taskId);
  const folderList = [
    folders.source,
    folders.transcript,
    folders.translation
  ];
  try { folderList.push(cachedChildFolder_(folders.lesson, "99_處理紀錄")); } catch (_) {}

  // The current lesson folder comes from the control sheet, not task_id.
  const lessonFolder = folders.lesson;
  ["03_字幕", "04_音檔", "05_完成影片"].forEach(function(name) {
    try { folderList.push(cachedChildFolder_(lessonFolder, name)); } catch (_) {}
  });

  let renamed = 0;
  let marked = 0;
  let skipped = 0;

  folderList.forEach(function(folder) {
    const files = folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      const currentName = String(file.getName() || "");
      let canonical = canonicalFromDescription_(file.getDescription());
      let desired = "";
      if (canonical || formalizableCanonicalName_(currentName)) {
        canonical = canonical || currentName;
        desired = formalDriveName_(taskId, canonical);
      } else {
        // Existing full display names can lack a canonical marker. The old
        // migration skipped them, leaving "第4堂" inside a "第2堂" folder.
        const match = /^第\d+期_第\d+堂課_[^_]+_[^_]+_(.+)$/.exec(currentName);
        if (!match) {
          skipped += 1;
          continue;
        }
        desired = formalDrivePrefix_(taskId) + match[1];
      }
      if (currentName !== desired) {
        file.setName(desired);
        renamed += 1;
      }
      if (canonical) {
        const marker = "SOULKEY_CANONICAL_NAME:" + canonical;
        if (String(file.getDescription() || "") !== marker) {
          file.setDescription(marker);
          marked += 1;
        }
        const cacheKey = "file-id-v2:" + folder.getId() + ":" + canonical;
        CacheService.getScriptCache().put(cacheKey, file.getId(), 21600);
      }
    }
  });

  return {
    task_id: taskId,
    renamed: renamed,
    marked: marked,
    skipped: skipped
  };
}

function migrateFormalDriveNames_(taskId) {
  const requested = String(taskId || "").trim();
  const tasks = readTasks_();
  const ids = requested
    ? [requested]
    : tasks.map(function(x) { return String(x.id || x.task_id || "").trim(); })
        .filter(Boolean);

  const results = [];
  let renamed = 0;
  let marked = 0;
  let skipped = 0;

  ids.forEach(function(id) {
    try {
      const item = migrateOneLessonFormalNames_(id);
      results.push(item);
      renamed += Number(item.renamed || 0);
      marked += Number(item.marked || 0);
      skipped += Number(item.skipped || 0);
    } catch (err) {
      results.push({
        task_id: id,
        error: String(err && err.message ? err.message : err)
      });
    }
  });

  return {
    ok: true,
    task_id: requested,
    task_count: ids.length,
    renamed: renamed,
    marked: marked,
    skipped: skipped,
    results: results,
    server_time: new Date().toISOString()
  };
}


function requireFolder_(parent, name) {
  return cachedChildFolder_(parent, name);
}

function formalNameClean_(value, fallback) {
  let text = String(value || "").trim() || String(fallback || "");
  text = text.replace(/[\\/:*?"<>|]+/g, " ");
  text = text.replace(/\s+/g, " ").replace(/^[ ._-]+|[ ._-]+$/g, "");
  return text || String(fallback || "");
}

function formalLangLabel_(code) {
  const labels = {
    "zh-Hant": "中文", "zh-TW": "中文", "zh": "中文",
    "en": "英文", "en-US": "英文", "en-GB": "英文",
    "th": "泰文", "es": "西班牙文", "es-419": "西班牙文",
    "id": "印尼文", "vi": "越南文", "hi": "印地語", "ta": "泰米爾文",
    "ja": "日文", "ko": "韓文", "km": "高棉文",
    "bn": "孟加拉文", "ne": "尼泊爾文", "lo": "寮文", "my": "緬甸文", "it": "義大利文", "pt": "葡萄牙文"
  };
  const raw = String(code || "");
  return labels[raw] || labels[raw.split("-")[0]] || raw || "未知語言";
}

function formalOutputLabel_(canonicalName) {
  const name = String(canonicalName || "").trim();
  const fixed = {
    "source_info.json": "來源資訊.json",
    "segments.json": "中文ASR資料.json",
    "zh-TW.txt": "中文ASR時間軸.txt",
    "zh-TW.transcript.txt": "中文純逐字稿.txt",
    "zh-TW.srt": "中文ASR字幕.srt",
    "zh-TW.polished.json": "中文潤稿資料.json",
    "zh-TW.polished.txt": "中文潤稿時間軸.txt",
    "zh-TW.polished.srt": "中文潤稿字幕.srt",
    "zh-TW.readable.txt": "中文潤稿純逐字稿.txt",
    "polish_report.json": "中文潤稿報告.json",
    "zh-TW.final.json": "中文人工定稿資料.json",
    "zh-TW.final.txt": "中文人工定稿時間軸.txt",
    "zh-TW.final.srt": "中文人工定稿字幕.srt",
    "zh-TW.vernacular.json": "白話文稿資料.json",
    "zh-TW.vernacular.txt": "白話文稿時間軸.txt",
    "zh-TW.vernacular.srt": "白話文稿字幕.srt",
    "zh-TW.vernacular.final.json": "白話文人工定稿資料.json",
    "zh-TW.vernacular.final.txt": "白話文人工定稿時間軸.txt",
    "zh-TW.vernacular.final.srt": "白話文人工定稿字幕.srt",
    "youtube-audio-manifest.json": "YouTube音軌清單.json",
    "subtitle_manifest.json": "字幕清單.json",
    "gemini.qa.json": "多語翻譯QA報告.json",
    "gemini-shadow-checkpoint.json": "多語翻譯檢查點.json",
    "zh-TW.review.manifest.json": "中文人工校稿清單.json"
  };
  if (fixed[name]) return fixed[name];

  let m = /^youtube\.([^.]+)\.(transcript\.txt|json|txt|srt|mp3)$/.exec(name);
  if (m) {
    const labels = {
      "json": "CC資料.json",
      "txt": "CC時間軸.txt",
      "transcript.txt": "CC純逐字稿.txt",
      "srt": "CC字幕.srt",
      "mp3": "YouTube音軌.mp3"
    };
    return formalLangLabel_(m[1]) + labels[m[2]];
  }

  m = /^([A-Za-z-]+)\.final\.(json|txt|srt)$/.exec(name);
  if (m) {
    const labels = {
      "json": "人工定稿資料.json",
      "txt": "人工定稿時間軸.txt",
      "srt": "人工定稿字幕.srt"
    };
    return formalLangLabel_(m[1]) + labels[m[2]];
  }

  m = /^([A-Za-z-]+)\.(json|txt|srt)$/.exec(name);
  if (m) {
    const labels = {
      "json": "翻譯稿資料.json",
      "txt": "翻譯稿時間軸.txt",
      "srt": "翻譯稿字幕.srt"
    };
    return formalLangLabel_(m[1]) + labels[m[2]];
  }

  m = /^([A-Za-z-]+)\.preview\.mp3$/.exec(name);
  if (m) return formalLangLabel_(m[1]) + "自然試聽版.mp3";

  m = /^([A-Za-z-]+)\.(mp3|wav)$/.exec(name);
  if (m) return formalLangLabel_(m[1]) + "TTS音檔." + m[2];

  m = /^([A-Za-z-]+)\.tts_manifest\.json$/.exec(name);
  if (m) return formalLangLabel_(m[1]) + "TTS清單.json";

  m = /^([A-Za-z-]+)\.segments\.zip$/.exec(name);
  if (m) return formalLangLabel_(m[1]) + "TTS分段音檔.zip";

  m = /^zh-TW\.review\.(\d+)\.json$/.exec(name);
  if (m) return "中文人工校稿第" + Number(m[1]) + "段.json";

  return formalNameClean_(name, "輸出檔案");
}

function formalDrivePrefix_(taskId) {
  const technical = "source_info.json";
  const suffix = formalOutputLabel_(technical);
  const output = formalDriveName_(taskId, technical);
  if (!output.endsWith(suffix)) throw new Error("正式檔名前綴解析失敗");
  return output.slice(0, -suffix.length);
}

function formalDriveName_(taskId, canonicalName) {
  const task = ensureTaskNamingMetadata_(taskId);
  const titleParts = String(task.title || "").split(/[|｜丨]/)
    .map(function(x) { return x.trim(); })
    .filter(Boolean);
  const course = formalNameClean_(titleParts[0] || task.title, "未命名課程");
  const lecturer = formalNameClean_(
    titleParts.length >= 2 ? titleParts[1] : task.lecturer,
    "未標示講師"
  );
  const lessonMatch = String(task.lesson || "").match(/(\d+)/);
  const lesson = lessonMatch ? Number(lessonMatch[1]) : 0;
  return (
    "第" + Number(task.period || 0) + "期_" +
    "第" + lesson + "堂課_" +
    course + "_" + lecturer + "_" +
    formalOutputLabel_(canonicalName)
  );
}

function canonicalFromDescription_(description) {
  const m = /(?:^|\n)SOULKEY_CANONICAL_NAME:([^\n]+)/.exec(String(description || ""));
  return m ? String(m[1] || "").trim() : "";
}

function cachedFileId_(folder, name) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "file-id-v2:" + folder.getId() + ":" + name;
  const cachedId = cache.get(cacheKey);

  if (cachedId) {
    try {
      DriveApp.getFileById(cachedId).getName();
      return cachedId;
    } catch (_) {
      cache.remove(cacheKey);
    }
  }

  const iter = folder.getFilesByName(name);
  if (iter.hasNext()) {
    const file = iter.next();
    cache.put(cacheKey, file.getId(), 21600);
    return file.getId();
  }

  const suffix = "_" + formalOutputLabel_(name);
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (
      canonicalFromDescription_(file.getDescription()) === name ||
      String(file.getName() || "").endsWith(suffix)
    ) {
      cache.put(cacheKey, file.getId(), 21600);
      return file.getId();
    }
  }
  return null;
}

function readJsonFile_(folder, name) {
  const fileId = cachedFileId_(folder, name);
  if (!fileId) return null;

  try {
    return JSON.parse(
      DriveApp.getFileById(fileId).getBlob().getDataAsString("UTF-8")
    );
  } catch (err) {
    // 檔案若被刪除後重建，清掉舊 ID 再找一次。
    const cache = CacheService.getScriptCache();
    const cacheKey = "file-id-v2:" + folder.getId() + ":" + name;
    cache.remove(cacheKey);

    const retryId = cachedFileId_(folder, name);
    if (!retryId) return null;
    return JSON.parse(
      DriveApp.getFileById(retryId).getBlob().getDataAsString("UTF-8")
    );
  }
}

function writeTextFile_(folder, name, content, mimeType, taskId) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "file-id-v2:" + folder.getId() + ":" + name;
  const fileId = cachedFileId_(folder, name);
  const displayName = taskId ? formalDriveName_(taskId, name) : name;
  const description = "SOULKEY_CANONICAL_NAME:" + name;

  if (fileId) {
    try {
      const file = DriveApp.getFileById(fileId);
      file.setContent(content);
      if (taskId) file.setName(displayName);
      file.setDescription(description);
      return;
    } catch (_) {
      cache.remove(cacheKey);
    }
  }

  const file = folder.createFile(
    displayName,
    content,
    mimeType || "text/plain"
  );
  file.setDescription(description);
  cache.put(cacheKey, file.getId(), 21600);
}

function formatPlainTime_(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds || 0)));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map(function(x) { return String(x).padStart(2, "0"); }).join(":");
}

function formatSrtTime_(seconds) {
  const ms = Math.max(0, Math.round(Number(seconds || 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return String(h).padStart(2, "0") + ":" +
    String(m).padStart(2, "0") + ":" +
    String(s).padStart(2, "0") + "," +
    String(rem).padStart(3, "0");
}

function buildTxt_(segments) {
  return segments.map(function(x) {
    return "[" + formatPlainTime_(x.start) + " - " + formatPlainTime_(x.end) + "] " + x.text;
  }).join("\n") + "\n";
}

function buildSrt_(segments) {
  const out = [];
  segments.forEach(function(x, i) {
    out.push(String(i + 1));
    out.push(formatSrtTime_(x.start) + " --> " + formatSrtTime_(x.end));
    out.push(String(x.text || ""));
    out.push("");
  });
  return out.join("\n");
}

function zhReviewItems_(raw, polished) {
  const rawSegments = (raw && raw.segments) || [];
  const polishedSegments = (polished && polished.segments) || [];
  const uncertain = {};
  ((polished && polished.uncertain) || []).forEach(function(x) {
    uncertain[Number(x.id)] = true;
  });

  return polishedSegments.map(function(x, i) {
    const rawText = rawSegments[i] ? String(rawSegments[i].text || "") : "";
    const flags = [];
    if (rawText !== String(x.text || "")) flags.push("changed");
    if (uncertain[i]) flags.push("uncertain");
    return {
      id: i,
      start: Number(x.start || 0),
      end: Number(x.end || 0),
      time: formatPlainTime_(x.start),
      raw: rawText,
      text: String(x.text || ""),
      flags: flags
    };
  });
}

function englishOverlapTokenKey_(token) {
  return String(token || "")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

function englishLeadingOverlapCount_(previousText, nextText) {
  const previous = String(previousText || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const next = String(nextText || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const max = Math.min(previous.length, next.length, 40);

  for (let size = max; size >= 3; size--) {
    const left = previous.slice(previous.length - size).map(englishOverlapTokenKey_);
    const right = next.slice(0, size).map(englishOverlapTokenKey_);
    if (left.some(function(x) { return !x; }) || right.some(function(x) { return !x; })) continue;
    const phrase = left.join(" ");
    if (phrase.length < 12) continue;
    if (phrase === right.join(" ")) return size;
  }
  return 0;
}

function trimLeadingEnglishOverlap_(previousText, nextText) {
  const text = String(nextText || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const tokens = text.split(" ").filter(Boolean);
  const overlap = englishLeadingOverlapCount_(previousText, text);
  return overlap ? tokens.slice(overlap).join(" ").trim() : text;
}

function mergeEnglishRollingParts_(parts) {
  let merged = "";
  (parts || []).forEach(function(part) {
    const cleaned = trimLeadingEnglishOverlap_(merged, part);
    if (!cleaned) return;
    merged = (merged ? merged + " " : "") + cleaned;
  });
  return merged.replace(/\s+([,.;:!?])/g, "$1").trim();
}

function alignEnglishCcToReviewItems_(items, ccPayload) {
  const cues = (ccPayload && ccPayload.segments) || [];
  if (!Array.isArray(items) || !Array.isArray(cues) || !cues.length) {
    return items || [];
  }

  let englishHistory = "";
  return items.map(function(item) {
    const start = Number(item.start || 0);
    const end = Number(item.end || start);
    const matched = [];
    const seen = {};

    cues.forEach(function(cue) {
      const cueStart = Number(cue.start || 0);
      const cueEnd = Number(cue.end || cueStart);
      if (cueEnd <= start || cueStart >= end) return;
      const text = String(cue.text || "").replace(/\s+/g, " ").trim();
      if (!text || seen[text]) return;
      seen[text] = true;
      matched.push(text);
    });

    const mergedMatched = mergeEnglishRollingParts_(matched);
    const sourceEn = trimLeadingEnglishOverlap_(englishHistory, mergedMatched);
    if (sourceEn) {
      englishHistory = mergeEnglishRollingParts_([englishHistory, sourceEn]);
    }
    return Object.assign({}, item, {
      source_en: sourceEn,
      en_text: sourceEn,
      en_confirmed: item.en_confirmed === true
    });
  });
}


function buildZhReviewManifest_(folder, raw, polished) {
  const chunkSize = 50;
  const items = zhReviewItems_(raw, polished);
  const chunkCount = Math.max(1, Math.ceil(items.length / chunkSize));

  for (let chunkIndex = 1; chunkIndex < chunkCount; chunkIndex++) {
    const start = chunkIndex * chunkSize;
    const chunk = items.slice(start, start + chunkSize);
    writeTextFile_(
      folder,
      "zh-TW.review." + String(chunkIndex).padStart(3, "0") + ".json",
      JSON.stringify({
        version: 1,
        chunk_index: chunkIndex,
        segments: chunk
      }),
      "application/json"
    );
  }

  const manifest = {
    version: 1,
    total_segments: items.length,
    chunk_size: chunkSize,
    chunk_count: chunkCount,
    generated_at: new Date().toISOString(),
    first_chunk: items.slice(0, chunkSize)
  };

  writeTextFile_(
    folder,
    "zh-TW.review.manifest.json",
    JSON.stringify(manifest),
    "application/json"
  );

  return manifest;
}

function loadChineseFinalReviewChunk_(official, taskId, chunkIndex, startedAt) {
  if ((official.task_id && String(official.task_id) !== String(taskId)) ||
      !Array.isArray(official.segments) || !official.segments.length) {
    return { ok: false, task_id: taskId, kind: "zh",
      error: "invalid_chinese_final", message: "中文 Final 資料不完整，保留原稿，請核對來源" };
  }
  const items = official.segments;
  const chunkSize = 200;
  const chunkCount = Math.max(1, Math.ceil(items.length / chunkSize));
  const safeIndex = Math.max(0, Math.min(Number(chunkIndex || 0), chunkCount - 1));
  const finalizedAt = String(official.finalized_at || official.central_finalized_at || "");
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(official));
  return {
    ok: true, task_id: taskId, kind: "zh", is_final: true,
    review_source: "zh-TW.final.json", finalized_at: finalizedAt,
    zh_finalized_at: finalizedAt,
    review_revision: Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, ""),
    load_ms: Date.now() - startedAt, chunk_index: safeIndex, chunk_count: chunkCount,
    total_segments: items.length, has_more: safeIndex + 1 < chunkCount,
    segments: items.slice(safeIndex * chunkSize, (safeIndex + 1) * chunkSize).map(function(item, index) {
      const result = Object.assign({}, item);
      result.id = Number(item.id !== undefined ? item.id : safeIndex * chunkSize + index);
      result.text = String(item.text || "");
      result.raw = String(item.raw !== undefined ? item.raw : result.text);
      result.confirmed = true;
      return result;
    })
  };
}

function loadZhReviewChunk_(folders, taskId, chunkIndex, startedAt) {
  const official = readJsonFile_(folders.transcript, "zh-TW.final.json");
  if (official) {
    // Preserve full manually-resegmented finals, but never load only a
    // middle chunk as the entire 23-minute transcript.
    const rawForCoverage=readJsonFile_(folders.transcript,"segments.json");
    const rawItems=rawForCoverage && Array.isArray(rawForCoverage.segments)
      ? rawForCoverage.segments : [];
    const humanItems=Array.isArray(official.segments) ? official.segments : [];
    const partial=rawItems.length>humanItems.length && humanItems.length>0 &&
      (Number(humanItems[0].start||0)>Number(rawItems[0].start||0)+30 ||
       Number(humanItems[humanItems.length-1].end||0)<
          Number(rawItems[rawItems.length-1].end||0)-30);
    if(!partial) return loadChineseFinalReviewChunk_(official,taskId,chunkIndex,startedAt);
  }
  let manifest = readJsonFile_(folders.transcript, "zh-TW.review.manifest.json");

  // 舊任務第一次開啟時，才由既有 ASR + polish_report 建立一次分塊快取。
  if (!manifest || !Array.isArray(manifest.first_chunk)) {
    const raw = readJsonFile_(folders.transcript, "segments.json");
    const polished = readJsonFile_(folders.transcript, "polish_report.json");
    if (!raw || !polished) {
      return {
        ok: false,
        error: "review_files_missing",
        message: "找不到中文校稿檔案"
      };
    }
    manifest = buildZhReviewManifest_(folders.transcript, raw, polished);
  }

  const chunkCount = Math.max(1, Number(manifest.chunk_count || 1));
  const safeIndex = Math.max(0, Math.min(Number(chunkIndex || 0), chunkCount - 1));
  if(taskId==="P266-L03"||Number((/^P(\d+)-/.exec(taskId)||[])[1])>=267){
    const draft=readJsonFile_(folders.transcript,"zh-TW.modal-review-draft.json");
    if(draft&&Array.isArray(draft.segments)&&draft.segments.length===manifest.total_segments){
      return {ok:true,task_id:taskId,kind:"zh",load_ms:Date.now()-startedAt,
        chunk_index:safeIndex,chunk_count:chunkCount,total_segments:manifest.total_segments,
        review_revision:String(draft.draft_saved_at||manifest.generated_at||""),
        has_more:safeIndex+1<chunkCount,segments:draft.segments.slice(safeIndex*50,(safeIndex+1)*50)};
    }
  }
  let segments = [];

  if (safeIndex === 0) {
    segments = Array.isArray(manifest.first_chunk) ? manifest.first_chunk : [];
  } else {
    const chunk = readJsonFile_(
      folders.transcript,
      "zh-TW.review." + String(safeIndex).padStart(3, "0") + ".json"
    );
    segments = chunk && Array.isArray(chunk.segments) ? chunk.segments : [];
  }

  // If a historical finalize stored only one batch, reopen all chunks,
  // retaining those manually corrected lines, not the truncated Final.
  const final = readJsonFile_(folders.transcript, "zh-TW.final.json");
  const expected = Number(manifest.total_segments || 0);
  if (final && Array.isArray(final.segments) &&
      final.segments.length && expected > final.segments.length) {
    const first = final.segments[0];
    const last = final.segments[final.segments.length - 1];
    const source = readJsonFile_(folders.transcript, "segments.json");
    const sourceList = source && Array.isArray(source.segments) ? source.segments : [];
    const incomplete = sourceList.length === expected && (
      Number(first.start||0) > Number(sourceList[0].start||0) + 30 ||
      Number(last.end||0) < Number(sourceList[expected-1].end||0) - 30
    );
    if (incomplete) {
      const edits = new Map(final.segments.map(function(x,i) {
        return [Number(x.id === undefined ? i : x.id),x];
      }));
      segments = segments.map(function(x) {
        const edited=edits.get(Number(x.id));
        return edited && Math.abs(Number(edited.start||0)-Number(x.start||0))<=2
          ? Object.assign({},x,{text:String(edited.text||""),confirmed:true})
          : x;
      });
    }
  }

  return {
    ok: true,
    task_id: taskId,
    kind: "zh",
    load_ms: Date.now() - startedAt,
    chunk_index: safeIndex,
    chunk_count: chunkCount,
    total_segments: Number(manifest.total_segments || segments.length),
    review_revision: String(manifest.generated_at||""),
    has_more: safeIndex + 1 < chunkCount,
    segments: segments
  };
}

/**
 * English Final groups many short Chinese ASR sentences into one passage.
 * Segment IDs refer to different segmentation schemes and CANNOT be joined
 * one-to-one. Time overlap is authoritative; ID is a legacy fallback only.
 */
function chineseFinalForEnglishTimeRange_(segments, start, end, id) {
  const source = Array.isArray(segments) ? segments : [];
  const begin = Number(start);
  const finish = Number(end);
  if (Number.isFinite(begin) && Number.isFinite(finish) && finish > begin) {
    const matched = source.filter(function(item) {
      const from = Number(item.start || 0);
      const to = Number(item.end !== undefined ? item.end : from);
      return to > begin && from < finish;
    }).map(function(item) {
      return String(item.text || "").trim();
    }).filter(Boolean);
    if (matched.length) return matched.join("");
  }

  const exact = source.find(function(item, index) {
    return Number(item.id !== undefined ? item.id : index) === Number(id);
  });
  return exact ? String(exact.text || "").trim() : "";
}

function loadReview_(taskId, kind, chunkIndex) {
  const startedAt = Date.now();
  if (!taskId) return { ok: false, error: "missing_task_id" };
  const folders = lessonFolders_(taskId);

  if (kind === "zh") {
    return loadZhReviewChunk_(folders, taskId, chunkIndex, startedAt);
  }

  if (kind === "vernacular") {
    const original =
      readJsonFile_(folders.transcript, "zh-TW.final.json") ||
      readJsonFile_(folders.transcript, "polish_report.json");
    const draft = readJsonFile_(folders.translation, "zh-TW.vernacular.json");
    if (!original || !draft) {
      return { ok: false, error: "review_files_missing", message: "找不到白話文校正檔案" };
    }

    const sourceSegments = original.segments || [];
    const draftSegments = draft.segments || [];
    return {
      ok: true,
      task_id: taskId,
      kind: kind,
      load_ms: Date.now() - startedAt,
      segments: draftSegments.map(function(x, i) {
        return {
          id: Number(x.id !== undefined ? x.id : i),
          start: Number(x.start || 0),
          end: Number(x.end || 0),
          time: formatPlainTime_(x.start),
          original: sourceSegments[i] ? String(sourceSegments[i].text || "") : String(x.source_text || ""),
          vernacular: String(x.text || "")
        };
      })
    };
  }

  if (kind === "en") {
    const original = readJsonFile_(folders.transcript, "zh-TW.final.json");
    const englishFinal = readJsonFile_(folders.translation, "en.final.json");
    const englishDraft = readJsonFile_(folders.translation, "en.review.draft.json");
    let english = readJsonFile_(folders.translation, "en.json");
    let youtubeCc = readJsonFile_(folders.source, "youtube.en.json");

    if (!original) {
      return {
        ok: false,kind:"en",task_id:taskId,
        error: "chinese_final_missing",
        message: "找不到中文 Final"
      };
    }

    const glossary = getSheetByName_("專有名詞庫").getDataRange().getDisplayValues();
    const terms = glossary.slice(1).map(function(row) {
      return { zh: String(row[0] || "").trim(), en: String(row[3] || "").trim() };
    }).filter(function(x) { return x.zh; });

    const originalSegments = original.segments || [];

    function zhForRange(start, end, id) {
      return chineseFinalForEnglishTimeRange_(originalSegments, start, end, id);
    }

    function termsFor(text) {
      return terms.filter(function(t) {
        return String(text || "").indexOf(t.zh) >= 0;
      });
    }

    if (
      englishFinal &&
      Array.isArray(englishFinal.segments) &&
      englishFinal.segments.length
    ) {
      return {
        ok: true,
        task_id: taskId,
        kind: kind,
        source: "en.final.json",
        review_source: "en.final.json",
        is_final: true,
        finalized_at: String(englishFinal.finalized_at || englishFinal.central_finalized_at || ""),
        zh_finalized_at: String(original.finalized_at || original.central_finalized_at || ""),
        load_ms: Date.now() - startedAt,
        segments: englishFinal.segments.map(function(x, i) {
          const start = Number(x.start || 0);
          const end = Number(x.end || start);
          const id = Number(x.id !== undefined ? x.id : i);
          const zhText = zhForRange(start, end, id);
          return {
            id: id,
            start: start,
            end: end,
            time: formatPlainTime_(start),
            original: zhText,
            vernacular: "",
            en: String(x.text || ""),
            en_confirmed: true,
            terms: termsFor(zhText)
          };
        })
      };
    }

    if (
      englishDraft &&
      Array.isArray(englishDraft.segments) &&
      englishDraft.segments.length
    ) {
      return {
        ok: true,
        task_id: taskId,
        kind: kind,
        source: "en.review.draft.json",
        draft_saved_at: String(englishDraft.draft_saved_at || ""),
        load_ms: Date.now() - startedAt,
        segments: englishDraft.segments.map(function(x, i) {
          const start = Number(x.start || 0);
          const end = Number(x.end || start);
          const id = Number(x.id !== undefined ? x.id : i);
          const zhText = String(x.text || "") || zhForRange(start, end, id);
          return {
            id: id,
            start: start,
            end: end,
            time: String(x.time || formatPlainTime_(start)),
            original: zhText,
            vernacular: "",
            en: (x.en_text === undefined || x.en_text === null ? String(x.source_en || "") : String(x.en_text)),
            source_en: String(x.source_en || ""),
            en_confirmed: x.en_confirmed === true,
            pre_aligned:x.pre_aligned===true,
            ids:Array.isArray(x.zh_ids)&&x.zh_ids.length
              ? x.zh_ids.map(Number):[id],
            terms: termsFor(zhText)
          };
        })
      };
    }

    if (english || youtubeCc) {
      const sourceMode=skEnglishReviewMode_(taskId);
      if(sourceMode==="youtube_cc")english=null;
      if(sourceMode==="zh_translate")youtubeCc=null;
    }
    let englishSegments = [];

    if (english && Array.isArray(english.segments) && english.segments.length) {
      englishSegments = english.segments.map(function(x, i) {
        return {
          id: Number(x.id !== undefined ? x.id : i),
          start: Number(x.start || 0),
          end: Number(x.end || 0),
          text: String(x.text || "")
        };
      });
    } else if (youtubeCc && Array.isArray(youtubeCc.segments)) {
      const aligned = alignEnglishCcToReviewItems_(
        originalSegments.map(function(x, i) {
          return {
            id: Number(x.id !== undefined ? x.id : i),
            start: Number(x.start || 0),
            end: Number(x.end || 0),
            text: String(x.text || "")
          };
        }),
        youtubeCc
      );
      englishSegments = aligned.map(function(x) {
        return {
          id: Number(x.id),
          start: Number(x.start || 0),
          end: Number(x.end || 0),
          text: String(x.source_en || "")
        };
      });
    }

    if (!englishSegments.length || !englishSegments.some(function(x) {
      return String(x.text || "").trim();
    })) {
      return {
        ok: false,kind:"en",task_id:taskId,
        error: "english_source_not_generated",
        chinese_final_ready:true,
        can_generate_english:true,
        message: "指定的英文來源尚未就緒，請確認來源後重試。"
      };
    }

    const englishById = {};
    englishSegments.forEach(function(x, i) {
      englishById[Number(x.id !== undefined ? x.id : i)] = x;
    });

    return {
      ok: true,
      task_id: taskId,
      kind: kind,
      source: english ? "en.json" : "youtube.en.json",
      load_ms: Date.now() - startedAt,
      segments: originalSegments.map(function(src, i) {
        const sid = Number(src.id !== undefined ? src.id : i);
        const x = englishById[sid] || {};
        const zhText = String(src.text || "");
        return {
          id: sid,
          start: Number(src.start || 0),
          end: Number(src.end || 0),
          time: formatPlainTime_(src.start),
          original: zhText,
          vernacular: "",
          en: String(x.text || ""),
          en_confirmed: false,
          terms: termsFor(zhText)
        };
      })
    };
  }

  return { ok: false, error: "unsupported_review_kind" };
}

function saveReview_(taskId, kind, segments, learnedTerms) {
  if (!Array.isArray(segments) || !segments.length) {
    return { ok: false, error: "empty_segments" };
  }

  const folders = lessonFolders_(taskId);
  let normalized = segments.map(function(x, i) {
    return {
      id: Number(x.id !== undefined ? x.id : i),
      start: Number(x.start || 0),
      end: Number(x.end || 0),
      text: String(x.text || "").trim()
    };
  });

  let targetFolder = null;
  let code = "";
  let language = "";
  let statusStage = "";
  let taskColumn = null;

  if (kind === "zh") {
    targetFolder = folders.transcript;
    code = "zh-TW.final";
    language = "Traditional Chinese Final";
    statusStage = "zh";
    taskColumn = 9;
  } else if (kind === "vernacular") {
    targetFolder = folders.translation;
    code = "zh-TW.vernacular.final";
    language = "Traditional Chinese Vernacular Final";
    statusStage = "vernacular-review";
  } else if (kind === "en") {
    targetFolder = folders.translation;
    code = "en.final";
    language = "English Final";
    statusStage = "en-review";
    taskColumn = 10;
  } else {
    return { ok: false, error: "unsupported_review_kind" };
  }

  if (kind === "zh") {
    // Never allow a 50-row review batch to overwrite a 312-row transcript.
    const manifest=readJsonFile_(folders.transcript,"zh-TW.review.manifest.json");
    const expected=manifest ? Number(manifest.total_segments||0) : 0;
    if (expected>0) {
      const ids=new Set(normalized.map(function(x){return x.id;}));
      const complete=normalized.length===expected && ids.size===expected &&
        normalized.every(function(x,i){return x.id===i && x.end>=x.start;});
      if(!complete) {
        return {ok:false,error:"incomplete_zh_final",
          expected_segments:expected,received_segments:normalized.length,
          message:"中文逐字稿尚未完整載入（"+normalized.length+"/"+expected+
            " 段），未儲存也未覆寫原稿。請重新抓取完整段落後再定稿。"};
      }
    }
  }

  if (kind === "en") {
    let englishHistory = "";
    normalized = normalized.map(function(item) {
      const cleaned = trimLeadingEnglishOverlap_(englishHistory, item.text);
      if (cleaned) {
        englishHistory = mergeEnglishRollingParts_([englishHistory, cleaned]);
      }
      return Object.assign({}, item, { text: cleaned });
    }).filter(function(item) {
      return !!String(item.text || "").trim();
    });
  }

  // For modern lessons, a changed Chinese Final must retire every prior
  // English artifact, including an unfinished draft, before a new revision.
  if(kind==="zh" && Number((taskId.match(/^P(\d+)-/)||[])[1])>=266){
    const previous=readJsonFile_(folders.transcript,"zh-TW.final.json");
    if(previous && Array.isArray(previous.segments) &&
       JSON.stringify(previous.segments.map(function(x){return [x.id,x.start,x.end,x.text];}))!==
       JSON.stringify(normalized.map(function(x){return [x.id,x.start,x.end,x.text];}))){
      if(soulkeyHasActiveEnglish_(taskId))return {ok:false,error:"active_downstream_work",
        message:"英文或下游工作仍在執行，請先確認完成再更新中文定稿。"};
      const archive=folders.transcript.createFolder("中文來源更新前備份-"+Date.now());
      soulkeyInvalidateEnglishSource_(taskId,folders,archive);
    }
  }
  if(kind==="en" && Number((taskId.match(/^P(\d+)-/)||[])[1])>=266){
    const zh=readJsonFile_(folders.transcript,"zh-TW.final.json");
    const latest=readLatestStatuses_([taskId]);
    const en=(latest[taskId]||{}).stages||{};
    if(!zh || (en.en&&["stale","queued","running"].includes(en.en.status)))
      return {ok:false,error:"english_source_stale",message:"中文來源已變更；請先完成中文定稿及新版英譯。"};
  }
  const finalizedAt=new Date().toISOString();
  const payload = JSON.stringify({
    language: language,
    finalized_at: finalizedAt,
    segments: normalized
  }, null, 2);

  if(kind==="en"||kind==="zh")skShareInvalidate_(taskId);
  writeTextFile_(targetFolder, code + ".json", payload, "application/json", taskId);
  writeTextFile_(targetFolder, code + ".txt", buildTxt_(normalized), "text/plain", taskId);
  writeTextFile_(targetFolder, code + ".srt", buildSrt_(normalized), "text/plain", taskId);

  const task = taskInfo_(taskId);
  const taskSheet = getSheetByName_(TASK_SHEET_NAME);
  if (taskColumn) {
    taskSheet.getRange(task.row, taskColumn).setValue("完成");
  }
  taskSheet.getRange(task.row, 19).setValue(nowText_());
  taskSheet.getRange(task.row, 20).setValue(
    kind === "zh" ? "中文人工定稿完成" :
    kind === "vernacular" ? "白話文人工定稿完成" :
    "英文人工定稿完成"
  );

  // A stale browser can send every suggestion in terms_json. A Final never
  // constitutes blanket consent to promote suggestions or replace locked terms.
  const termResults=kind==="en"&&Array.isArray(learnedTerms)?
    learnEnglishTerms_(learnedTerms):[];

  appendExecutionStatus_(
    taskId,
    statusStage,
    "done",
    "human-" + new Date().getTime(),
    100,
    "人工定稿完成",
    "",
    nowText_(),
    "",
    "",
    "",
    new Date().toISOString()
  );

  invalidateDownstreamAfterHumanFinal_(taskId, kind);
  if(kind==="en"||kind==="zh")skShareInvalidate_(taskId);

  let zhCacheReady=false;
  if (kind === "zh") {
    // Drive Final is already committed; now publish its exact latest revision.
    // Never let an unavailable GitHub API invalidate a successful human save.
    const props=PropertiesService.getScriptProperties();
    props.setProperty(chineseReviewCacheRevisionKey_(taskId,"FINAL"),
      finalizedAt);
    props.deleteProperty("SOULKEY_ZH_EDIT_STARTED_" + taskId);
    props.setProperty(chineseReviewCacheRevisionKey_(taskId,"PENDING"),
      new Date().toISOString());
    try{
      const cache=seedReviewCache_(taskId,
        String(props.getProperty("GITHUB_TOKEN")||"").trim());
      zhCacheReady=cache.ok===true;
    }catch(err){
      noteChineseReviewCacheResult_(taskId,finalizedAt,
        {ok:false,error:String(err)});
      Logger.log("Chinese Final GitHub cache deferred: "+String(err));
    }
    // Publish before the user first opens English review; no Kaggle startup.
    // Human English drafts/finals take precedence and are never overwritten.
    try {
      const cache=seedEnglishReviewCache_(taskId);
      if (!cache.ok) Logger.log("Automatic English align pending: "+cache.error);
    } catch (err) {
      Logger.log("Automatic English align deferred: "+String(err));
    }
  }

  if (kind === "en") {
    // Formal Drive files and "done" status are already committed. Publishing
    // GitHub is an optional acceleration, NEVER grounds for save failure.
    try {
      const cache = seedEnglishReviewCache_(taskId);
      if (!cache.ok) Logger.log("English fast cache pending: " + cache.error);
    } catch (err) {
      Logger.log("English fast cache deferred: " + String(err));
    }
    if(Number((String(taskId).match(/^P(\d+)-/)||[])[1])>=SK_NEXT_AUTO_MIN_PERIOD)soulkeyNextWake_("english_final");
  }

  return {
    ok: true,
    task_id: taskId,
    kind: kind,
    segment_count: normalized.length,
    finalized_at: finalizedAt,
    term_results:termResults,
    zh_cache_ready: kind==="zh" ? zhCacheReady : undefined
  };
}

function learnEnglishTerms_(pairs) {
  // Only explicitly confirmed pairs from compatible clients may be promoted.
  // The current Studio saves each term separately and submits no pairs here.
  const unique=new Map(),results=[];
  pairs.slice(0,100).forEach(function(pair){
    if(!pair||pair.confirmed!==true)return;
    const zh=String(pair.zh||"").trim(),en=String(pair.en||"").trim();
    if(!zh||!en)return;
    unique.set(zh,unique.has(zh)&&unique.get(zh)!==en?null:en);
  });
  for(const [name,en] of unique){
    if(!en){results.push({name:name,ok:false,error:"ambiguous_translation"});continue;}
    const result=soulkeyStudioGlossaryUpsert_({name:name,en:en,confirm_english:true});
    results.push({name:name,ok:result.ok,error:result.error||""});
    if(!result.ok&&["busy","glossary_write_unconfirmed"].includes(result.error))break;
  }
  return results;
}

function bridgeClientHtml_() {
  const html = `
<!doctype html>
<html>
<head><meta charset="utf-8"><title>SoulKey Bridge Client</title></head>
<body>
<script>
(function(){
  function send(payload){
    try { window.parent.postMessage(payload, "*"); } catch (e) {}
    try { window.top.postMessage(payload, "https://staney41011.github.io"); } catch (e) {}
  }

  send({source: "soulkey-bridge-client", type: "ready"});

  window.addEventListener("message", function(event){
    var data = event.data || {};
    if (data.source !== "soulkey-studio" || data.type !== "bridge_request") return;

    google.script.run
      .withSuccessHandler(function(result){
        send(result || {
          source: "soulkey-bridge",
          type: "bridge_error",
          ok: false,
          error: "empty_response"
        });
      })
      .withFailureHandler(function(err){
        send({
          source: "soulkey-bridge",
          type: "bridge_error",
          ok: false,
          error: "script_run_failed",
          message: String(err && err.message ? err.message : err)
        });
      })
      .bridgeRequest(data.request || {});
  });
})();
</script>
</body>
</html>`;

  return HtmlService
    .createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function responseForAction_(action, payload) {
  const mapped = {
    status: "status_result",
    status_batch: "status_result",
    status_health: "status_health",
    language_settings: "language_settings",
    language_plan_get: "language_plan",
    language_plan_save: "language_plan_saved",
    tasks_upsert: "tasks_saved",
    drive_source_get: "drive_source_result",
    drive_source_save: "drive_source_result",
    cc_source_get: "cc_source_result",
    cc_source_save: "cc_source_result",
    task_reschedule: "task_rescheduled",
    period_reorder: "period_reordered",
    run_stage: "run_stage",
    review_save: "review_saved",
    review_share_create: "review_share_created",
    youtube_capture_files: "youtube_capture_files",
    drive_names_migrate: "drive_names_migrated"
  };

  if (mapped[action]) {
    payload.source = "soulkey-bridge";
    payload.type = mapped[action];
    return postMessage_(payload);
  }

  return json_(payload);
}

function postMessage_(payload) {
  const safe = JSON.stringify(payload).replace(/</g, "\\u003c");
  const html =
    "<!doctype html><meta charset='utf-8'>" +
    "<body style='font-family:sans-serif;font-size:12px'>" +
    "SoulKey response" +
    "<script>" +
    "(function(){" +
      "var data=" + safe + ";" +
      "try{window.parent.postMessage(data,'*');}catch(e){}" +
      "try{window.top.postMessage(data,'*');}catch(e){}" +
    "})();" +
    "<\/script>" +
    "</body>";

  return HtmlService
    .createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function jsonp_(callback, payload) {
  const safeCallback = /^[A-Za-z_$][0-9A-Za-z_$]*(?:\.[A-Za-z_$][0-9A-Za-z_$]*)*$/.test(callback)
    ? callback
    : "";

  if (!safeCallback) {
    return ContentService
      .createTextOutput("/* invalid callback */")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  const body = safeCallback + "(" + JSON.stringify(payload).replace(/</g, "\\u003c") + ");";
  return ContentService
    .createTextOutput(body)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function json_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

// Fixed-case diagnostic on the SAME key and endpoint used by the production worker.
// Never log source content or credentials. No task mutations, no retries.
function soulkeyGeminiVideoProbe_(){
  const p=PropertiesService.getScriptProperties();
  const key=String(p.getProperty("GEMINI_API_KEY")||"").trim();
  if(!key)return {ok:false,stage:"native_sheets",mode:"gemini_video_probe",reason:"key_missing"};
  const rows=readTasks_(),current=rows.find(function(t){return t.id==="P265-L04";}),
    previous=rows.find(function(t){return t.id==="P264-L04";});
  if(!current||!previous||current.url!=="https://youtu.be/dOz0wc1Ej6g"||
     previous.url!=="https://youtu.be/yRPxFRBQ1gE")
    return {ok:false,stage:"native_sheets",mode:"gemini_video_probe",reason:"source_changed"};
  const tests=[{name:"text",url:""},{name:"official_sample",url:"https://www.youtube.com/watch?v=9hE5-98ZeCg"},
    {name:"previous_course",url:previous.url},{name:"current_course",url:current.url}];
  const models=["gemini-3.8-flash","gemini-3.1-flash-lite"];
  const schema={type:"object",properties:{result:{type:"string"}},required:["result"]};
  const results=[];
  models.forEach(function(model){
    const requests=tests.map(function(t){
      const prompt=t.url?"Describe only the first 5 seconds of the video's visible or audible content in one short sentence. Do not transcribe the lesson.":"Return the word OK in the result field.";
      const input=t.url?[{type:"video",uri:t.url},{type:"text",text:prompt}]:[{type:"text",text:prompt}];
      return {url:"https://generativelanguage.googleapis.com/v1beta/interactions",method:"post",contentType:"application/json",
        headers:{"x-goog-api-key":key},muteHttpExceptions:true,
        payload:JSON.stringify({model:model,input:input,response_format:{type:"text",mime_type:"application/json",schema:schema},
          generation_config:{thinking_level:"low",max_output_tokens:128}})};
    });
    try{
      const start=Date.now();
      const responses=UrlFetchApp.fetchAll(requests);
      responses.forEach(function(r,i){
        let body={};try{body=JSON.parse(r.getContentText());}catch(_){}
        const code=r.getResponseCode();
        let hasResult=false;
        (body.steps||[]).forEach(function(step){
          if(step.type!=="model_output")return;
          (step.content||[]).forEach(function(c){
            if(c.type==="text"){try{hasResult=hasResult||!!JSON.parse(c.text).result;}catch(_){}}
          });
        });
        const e=body.error||{};
        results.push({model:model,test:tests[i].name,http:code,interaction_status:body.status||"",
          structured_result:hasResult,error_status:String(e.status||e.code||"").slice(0,80),
          error_message:String(e.message||"").replace(/https?:[^\s]+/g,"[url]").slice(0,180),
          batch_seconds:Math.round((Date.now()-start)/1000)});
      });
    }catch(e){
      // The entire batch failed to return. Do not retry or label individual requests as failed HTTP.
      tests.forEach(function(t){results.push({model:model,test:t.name,http:null,structured_result:false,error_status:"transport_unconfirmed"});});
    }
  });
  return {ok:true,stage:"native_sheets",mode:"gemini_video_probe",diagnostics:results};
}

// Explicit one-course recovery after the diagnosed provider permission failure.
// No job credentials exposed; the ordinary dispatch lease owns deduplication.
function soulkeyRecoveryErrorCategory_(err){
  const message=String(err&&err.message||err||"");
  if(/too many times|quota|limit exceeded|service invoked too many/i.test(message))return "service_quota";
  if(/permission|access denied|not authorized|authorization|權限|存取遭拒/i.test(message))return "permission";
  if(/timeout|timed out|lock|busy|逾時/i.test(message))return "timeout_or_busy";
  if(/missing_resource|not found|找不到|does not exist/i.test(message))return "missing_resource";
  return "unexpected_exception";
}

// This signed recovery route is intentionally confined to the incident period.
// Inspect fresh authoritative cells and existing files without schema repair,
// folder creation, manifest overwrite, or automatic resubmission.
function soulkeyRecoverChineseAudio_(id,apply,retire){
  const urls={"P265-L01":"https://youtu.be/opp0r819AMo",
    "P265-L02":"https://youtu.be/UhEKKwVYYlA",
    "P265-L03":"https://youtu.be/5UpQfA0yH04",
    "P265-L04":"https://youtu.be/dOz0wc1Ej6g"};
  const match=String(id||"").match(/^P([1-9][0-9]{0,8})-L0([1-4])$/);
  const modern=!!match&&Number(match[1])>=266;
  if(!Object.prototype.hasOwnProperty.call(urls,id)&&!modern)
    return {ok:false,reason:"outside_incident_scope"};
  // New lessons may be retried through the signed existing route, never by
  // forcibly retiring live runtimes. Keep the historical orphan exception.
  if(modern&&retire)return {ok:false,reason:"orphan_retirement_not_permitted"};
  const period=modern?Number(match[1]):265;
  let phase="read_task";
  try{
    const rows=getSheetByName_(TASK_SHEET_NAME).getDataRange().getDisplayValues();
    const matches=rows.slice(1).filter(function(r){return String(r[0]||"").trim()===id;});
    if(matches.length!==1)return {ok:false,reason:"task_missing_or_duplicate",note:phase};
    const row=matches[0],lesson=Number(id.slice(-2));
    const url=String(row[4]||"").trim(),asr=String(row[7]||"").trim();
    const resumeVerifiedAsr=modern&&asr==="完成";
    if(modern&&!soulkeyDriveSourceVideoId_(url))
      return {ok:false,reason:"invalid_youtube_video_id",note:phase};
    if((!modern&&url!==urls[id])||
       Number(String(row[1]||"").replace(/[^0-9]/g,""))!==period||
       Number(String(row[2]||"").replace(/[^0-9]/g,""))!==lesson||
       (!resumeVerifiedAsr&&asr!=="錯誤" && !((modern||id==="P265-L01")&&!asr))||
       String(row[8]||"").trim()||String(row[9]||"").trim())
      return {ok:false,reason:"source_or_manuscript_state_changed",note:phase};
    if(modern){
      const stages=(readLatestStatuses_([id])[id]||{}).stages||{};
      // Only an actual terminal error is eligible; never manufacture a retry
      // for a healthy, queued, or still-running job.
      if(!stages.zh||String(stages.zh.status)!=="error")
        return {ok:false,reason:"confirmed_zh_error_required",note:phase};
    }
    phase="read_runtime";
    const p=PropertiesService.getScriptProperties(),all=p.getProperties();
    const active=Object.keys(all).filter(function(k){
      if(k.indexOf("JOB_")!==0)return false;
      let j;try{j=JSON.parse(all[k]);}catch(_){return false;}
      return j&&j.task_id===id&&["zh","asr","polish","batch"].includes(j.stage)&&new Date(j.expires_at).getTime()>Date.now();
    });
    const leaseKey=dispatchLeaseKey_(id,"zh","","");
    let orphan=null;
    if(active.length){
      const jobs=active.map(function(k){const j=JSON.parse(all[k]);return {
        stage:j.stage,created_at:j.created_at||"",activated:!!j.activated_at,
        expires_at:j.expires_at||""};});
      const note=JSON.stringify(jobs).slice(0,600);
      if(!retire)return {ok:false,reason:"active_worker_present",active:active.length,note:note};
      // One narrowly scoped operator-authorized recovery of the orphan from
      // the 01:05 dispatch incident. Never revoke an activated worker.
      if(id!=="P265-L04"||active.length!==1||jobs[0].stage!=="zh"||jobs[0].activated||
        !(Date.parse(jobs[0].created_at)>=Date.parse("2026-12-09T17:05:00Z")&&
          Date.parse(jobs[0].created_at)<=Date.parse("2026-12-09T17:08:00Z")))
        return {ok:false,reason:"orphan_not_eligible",active:active.length,note:note};
      orphan={key:active[0],raw:all[active[0]],leaseRaw:all[leaseKey]||null};
    }else if(retire)return {ok:false,reason:"no_orphan_to_retire",note:phase};
    if(all[leaseKey]){
      let lease;try{lease=JSON.parse(all[leaseKey]);}catch(_){return {ok:false,reason:"invalid_lease",note:phase};}
      if(orphan&&lease.nonce!==orphan.key.slice(4))return {ok:false,reason:"different_dispatch_lease",note:phase};
      if(!orphan&&Number(lease.expires_at_ms||0)>Date.now())return {ok:false,reason:"unexpired_dispatch_lease",note:phase};
    }
    if(!String(all.GITHUB_TOKEN||"").trim())return {ok:false,reason:"github_token_missing",note:phase};
    phase="resolve_period_folder";
    const periodRows=getSheetByName_(PERIOD_SHEET_NAME).getDataRange().getDisplayValues();
    const periodMatches=periodRows.slice(1).filter(function(r){
      return Number(String(r[0]||"").replace(/[^0-9]/g,""))===period||
        Number(String(r[1]||"").replace(/[^0-9]/g,""))===period;
    });
    if(periodMatches.length!==1)return {ok:false,reason:"period_missing_or_duplicate",note:phase};
    const value=String(periodMatches[0][5]||"").trim();
    const folderMatch=value.match(/\/folders\/([A-Za-z0-9_-]+)/)||value.match(/[?&]id=([A-Za-z0-9_-]+)/)||
      (/^[A-Za-z0-9_-]{10,}$/.test(value)?[value,value]:null);
    if(!folderMatch)return {ok:false,reason:"period_folder_missing",note:phase};
    function uniqueChild(parent,name){
      const it=parent.getFoldersByName(name);
      if(!it.hasNext())throw new Error("missing_resource");
      const folder=it.next();
      if(it.hasNext())throw new Error("duplicate_folder");
      return folder;
    }
    phase="resolve_lesson_folders";
    const course=uniqueChild(DriveApp.getFolderById(folderMatch[1]),"01_課程");
    const folder=uniqueChild(course,String(lesson).padStart(2,"0")+"_第"+lesson+"堂");
    const transcript=uniqueChild(folder,"01_中文逐字稿");
    const translation=uniqueChild(folder,"02_翻譯稿");
    phase="protect_manuscripts";
    if(["zh-TW.final.json","zh-TW.review.manifest.json","polish_report.json"].some(function(name){
      return !!cachedFileId_(transcript,name);
    })||cachedFileId_(translation,"en.final.json"))
      return {ok:false,reason:"existing_manuscript_protected",note:phase};
    const rawExists=!!cachedFileId_(transcript,"segments.json");
    if(resumeVerifiedAsr){
      // Read-only dispatch eligibility. The authorized worker revalidates the
      // registered source, exact audio digest and full VAD before any write.
      const raw=rawExists?readJsonFile_(transcript,"segments.json"):null;
      const quality=raw&&raw.quality||{};
      if(!raw||raw.task_id!==id||raw.transcript_source!=="modal_taiwan_breeze"||
         soulkeyDriveSourceVideoId_(raw.youtube_url)!==soulkeyDriveSourceVideoId_(url)||
         quality.video_id!==soulkeyDriveSourceVideoId_(url)||
         !/^[a-f0-9]{64}$/.test(String(quality.source_sha256||""))||
         !quality.model_revision||!Array.isArray(raw.segments)||!raw.segments.length)
        return {ok:false,reason:"existing_asr_not_verified",note:phase};
    }else if(rawExists){
      return {ok:false,reason:"existing_manuscript_protected",note:phase};
    }
    if(retire){
      phase="verify_no_new_github_run";
      const endpoint="https://api.github.com/repos/"+OWNER+"/"+REPO+
        "/actions/workflows/"+encodeURIComponent(WORKFLOW_WEB_JOB)+"/runs?per_page=20";
      const response=UrlFetchApp.fetch(endpoint,{method:"get",muteHttpExceptions:true,headers:{
        Authorization:"Bearer "+String(all.GITHUB_TOKEN).trim(),Accept:"application/vnd.github+json",
        "X-GitHub-Api-Version":"2026-03-10"}});
      if(response.getResponseCode()!==200)return {ok:false,reason:"github_read_unavailable",note:"http_"+response.getResponseCode()};
      const runs=JSON.parse(response.getContentText()).workflow_runs||[];
      if(!runs.length||String(runs[0].id)!=="48350092788"||runs.some(function(r){return r.status!=="completed";}))
        return {ok:false,reason:"github_state_changed_or_active",note:phase};
      phase="retire_confirmed_unstarted";
      const lock=LockService.getScriptLock();lock.waitLock(30000);
      try{
        if(p.getProperty(orphan.key)!==orphan.raw||
          (p.getProperty(leaseKey)||null)!==orphan.leaseRaw)
          return {ok:false,reason:"runtime_changed",note:phase};
        p.deleteProperty(orphan.key);
        if(orphan.leaseRaw)p.deleteProperty(leaseKey);
        return {ok:true,reason:"orphan_retired",retired:1,note:"unstarted_runtime_and_no_new_github_run_verified"};
      }finally{lock.releaseLock();}
    }
    if(!apply)return {ok:true,reason:"ready_for_dispatch",active:0,note:"read_only_verified"};
    phase="dispatch";
    // The existing central lease serializes dispatch and runtime activation.
    const result=dispatchWorkflowIdempotently_(String(all.GITHUB_TOKEN).trim(),id,"zh","","");
    if(!result.ok)return {ok:false,reason:"dispatch_failed",note:String(result.error||"unknown").replace(/[^a-z0-9_]/gi,"").slice(0,80)};
    if(result.duplicate)return {ok:true,reason:"already_dispatched",workflow_run_id:result.workflow_run_id||null};
    // A failure after an accepted dispatch must never be described as rejected.
    phase="record_receipt";
    try{
      appendExecutionStatus_(id,"zh","queued",String(result.workflow_run_id||result.nonce.slice(0,12)),0,
        "恢復中文來源流程（Modal 優先）","","","","","","");
    }catch(err){
      return {ok:true,reason:"dispatched_receipt_write_unconfirmed",workflow_run_id:result.workflow_run_id||null,note:soulkeyRecoveryErrorCategory_(err)};
    }
    return {ok:true,reason:"recovery_dispatched",workflow_run_id:result.workflow_run_id||null};
  }catch(err){
    return {ok:false,reason:phase==="dispatch"?"dispatch_unconfirmed":"recovery_check_failed",
      note:phase+":"+soulkeyRecoveryErrorCategory_(err)};
  }
}


/** Native Studio source editor, authenticated via the existing doPost gate.
 * The registry's stable course UID and video ID match the Modal worker.
 * No OAuth credentials, public-sharing changes or automatic source dispatch.
 */
/** Validate all creation-source inputs before any course or dispatch exists. */
function soulkeyPrepareCourseSources_(item){
  const drive=String(item.drive_source_url||"").trim(),cc=String(item.cc_source_url||"").trim();
  if(!drive&&!cc)return null;
  const video=soulkeyDriveSourceVideoId_(item.url||item.youtube_url);
  if(!video)throw new Error("course_identity_invalid");
  const parsed=soulkeyDriveSourceParse_(drive),canonical=soulkeyCcSourceCanonical_(cc);
  if(parsed.id){
    let file;
    try{file=parsed.key?DriveApp.getFileByIdAndResourceKey(parsed.id,parsed.key):DriveApp.getFileById(parsed.id);}
    catch(_){throw new Error("drive_file_access_denied");}
    const mime=String(file.getMimeType()||""),size=Number(file.getSize());
    if(file.isTrashed()||! /^(audio|video)\//.test(mime)||!(size>0&&size<=3*1024*1024*1024))
      throw new Error("drive_file_not_supported");
  }
  return {video:video,drive:parsed.url,cc:canonical};
}
function soulkeyCourseSourceRegistry_(name){
  const s=getSheetByName_(name),rows=s.getDataRange().getDisplayValues();
  const headers=name==="原始影片來源"?["課程唯一編號","期數／堂次","YouTube 影片 ID","Google Drive 原始影片網址（貼在此欄）"]:
    ["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"];
  if(!rows.length||headers.some(function(h,i){return h&&rows[0][i]!==h;}))
    throw new Error("source_registry_schema_invalid");
  return {sheet:s,rows:rows};
}
function soulkeyCourseSourceUids_(required){
  const reserved=new Set();
  ["原始影片來源","CC字幕來源"].forEach(function(name){
    let reg;
    try{reg=soulkeyCourseSourceRegistry_(name);}catch(e){if(required)throw e;return;}
    reg.rows.slice(1).forEach(function(r){
      if(r[0])reserved.add(String(r[0]).trim());
    });
  });
  return reserved;
}
function soulkeyWriteNewCourseSources_(plan,uid,period,lesson){
  const writes=[];
  const rollback=function(){
    writes.slice().reverse().forEach(function(w){
      try{
        const range=w.sheet.getRange(w.index,1,1,4),actual=range.getDisplayValues()[0];
        if(actual.every(function(x,i){return String(x)===String(w.values[i]);}))range.clearContent();
      }catch(_){}
    });
    SpreadsheetApp.flush();
  };
  if(!plan)return function(){};
  try{
    const entries=[["原始影片來源",plan.drive],["CC字幕來源",plan.cc]].filter(function(v){return v[1];});
    // Both registries must be valid and have a free slot before writing either.
    const targets=entries.map(function(e){
      const reg=soulkeyCourseSourceRegistry_(e[0]);
      if(reg.rows.some(function(r){return String(r[0]||"").trim()===uid;}))
        throw new Error("duplicate_source_registration");
      const index=reg.sheet.getLastRow()+1;
      if(index>reg.sheet.getMaxRows())throw new Error("registry_capacity_reached");
      return {sheet:reg.sheet,index:index,values:[uid,"第"+period+"期 "+lesson,plan.video,e[1]]};
    });
    targets.forEach(function(w){
      writes.push(w);
      w.sheet.getRange(w.index,1,1,4).setValues([w.values]);
    });
    SpreadsheetApp.flush();
    writes.forEach(function(w){
      const actual=w.sheet.getRange(w.index,1,1,4).getDisplayValues()[0];
      if(actual.some(function(v,i){return String(v)!==String(w.values[i]);}))
        throw new Error("central_save_unconfirmed");
    });
    return rollback;
  }catch(e){rollback();throw e;}
}

function soulkeyDriveSourceVideoId_(url) {
  const text=String(url||"").trim();
  const m=/^https:\/\/(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/))([A-Za-z0-9_-]{11})(?:[?&#/]|$)/i.exec(text);
  return m?m[1]:"";
}
function soulkeyDriveSourceParse_(raw) {
  const value=String(raw||"").trim();
  if(!value)return {url:"",id:"",key:""};
  if(value.length>2048||/[\s\\]/.test(value))throw new Error("invalid_google_drive_file_link");
  const a=/^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,200})(?:\/view|\/preview)?\/?(?:\?([^#]*))?(?:#.*)?$/.exec(value);
  const b=/^https:\/\/drive\.google\.com\/(?:open|uc)\?([^#]+)(?:#.*)?$/.exec(value);
  let id=a?a[1]:"",key="";
  const query=a?(a[2]||""):(b?b[1]:"");
  if(!a&&!b)throw new Error("invalid_google_drive_file_link");
  const pairs=query.split("&").filter(Boolean).map(function(item){return item.split("=");});
  const ids=pairs.filter(function(x){return x[0]==="id";});
  const keys=pairs.filter(function(x){return x[0]==="resourcekey";});
  if(b&&ids.length===1)id=ids[0][1];
  if(keys.length===1)key=keys[0][1];
  if(keys.length>1||!(/^[A-Za-z0-9_-]{10,200}$/.test(id||""))||
      (keys.length&&!/^[A-Za-z0-9_-]{1,200}$/.test(key||"")))
    throw new Error("invalid_google_drive_file_link");
  return {id:id,key:key,url:"https://drive.google.com/file/d/"+id+"/view"+(key?"?resourcekey="+key:"")};
}
function soulkeyDriveSourceRequest_(action,req) {
  const response={source:"soulkey-bridge",type:"drive_source_result",
    request_id:String(req.request_id||"").slice(0,100),ok:false,
    task_id:String(req.task_id||"").trim()};
  const lock=LockService.getScriptLock();
  let locked=false;
  try {
    if(!/^P[1-9][0-9]{0,8}-L0[1-4]$/.test(response.task_id))throw new Error("invalid_task_id");
    lock.waitLock(30000);locked=true;
    const tasks=readTasks_().filter(function(t){return t.id===response.task_id;});
    if(tasks.length!==1)throw new Error("task_not_unique");
    const task=tasks[0];
    const uid=String(task.course_uid||"").trim();
    const vid=soulkeyDriveSourceVideoId_(task.url);
    if(!uid||!vid)throw new Error("course_identity_invalid");
    const sheet=getSheetByName_("原始影片來源");
    const rows=sheet.getDataRange().getDisplayValues();
    if(!rows.length||rows[0][0]!=="課程唯一編號"||rows[0][2]!=="YouTube 影片 ID")throw new Error("registry_schema_invalid");
    const matches=[];
    rows.slice(1).forEach(function(row,i){if(String(row[0]||"").trim()===uid)matches.push({row:row,index:i+2});});
    if(matches.length>1)throw new Error("duplicate_source_registration");
    const hit=matches[0];
    const stored=hit?String(hit.row[3]||"").trim():"";
    const stale=!!(stored&&String(hit.row[2]||"").trim()!==vid);
    if(action==="drive_source_get"){
      response.ok=true;response.url=stored;response.stale=stale;
      response.course_uid=uid;response.youtube_id=vid;
      return response;
    }
    if(String(req.course_uid||"")!==uid||String(req.youtube_id||"")!==vid||
       String(req.expected_url||"").trim()!==stored)throw new Error("source_changed_refresh");
    const parsed=soulkeyDriveSourceParse_(req.drive_source_url);
    if(!stale&&parsed.url===stored){response.ok=true;response.url=stored;return response;}
    if(String(task.asr||"").trim()==="完成"||String(task.zh_review||"").trim()==="完成"||
       String(task.en||"").trim()==="完成")throw new Error("existing_manuscript_protected");
    const props=PropertiesService.getScriptProperties().getProperties();
    const active=Object.keys(props).some(function(k){
      if(!k.startsWith("JOB_")||k.startsWith("JOB_DISPATCH_"))return false;
      let job;try{job=JSON.parse(props[k]);}catch(_){return false;}
      return job.task_id===task.id&&new Date(job.expires_at).getTime()>Date.now();
    });
    if(active)throw new Error("active_worker_present");
    const folders=lessonFolders_(task.id);
    if(!folders||!folders.transcript)throw new Error("transcript_folder_unavailable");
    if(["segments.json","zh-TW.txt","zh-TW.srt","zh-TW.final.json","polish_report.json"].some(function(n){
      return folders.transcript.getFilesByName(n).hasNext();
    }))throw new Error("existing_manuscript_protected");
    if(parsed.id){
      let file;
      try{file=parsed.key?DriveApp.getFileByIdAndResourceKey(parsed.id,parsed.key):DriveApp.getFileById(parsed.id);}
      catch(_){throw new Error("drive_file_access_denied");}
      const mime=String(file.getMimeType()||"");
      const size=Number(file.getSize());
      if(file.isTrashed()||! /^(audio|video)\//.test(mime)||!(size>0&&size<=3*1024*1024*1024))
        throw new Error("drive_file_not_supported");
    }
    const values=[uid,"第"+task.period+"期 "+task.lesson,vid,parsed.url];
    const index=hit?hit.index:sheet.getLastRow()+1;
    if(index>500)throw new Error("registry_capacity_reached");
    sheet.getRange(index,1,1,4).setValues([values]);
    SpreadsheetApp.flush();
    const readback=sheet.getRange(index,1,1,4).getDisplayValues()[0];
    if(readback.some(function(v,i){return String(v)!==String(values[i]);}))
      throw new Error("central_save_unconfirmed");
    response.ok=true;response.url=parsed.url;response.stale=false;
    response.course_uid=uid;response.youtube_id=vid;
    return response;
  } catch(e) {
    // Do not include raw Drive API errors, paths or private resource keys.
    const code=String(e&&e.message||"");
    response.error=/^[a-z0-9_]+$/.test(code)?code:"drive_source_operation_failed";
    return response;
  } finally{if(locked)lock.releaseLock();}
}

/** Independent CC source registry. Configuration only: no jobs, no subtitle writes. */
function soulkeyCcSourceCanonical_(raw) {
  const v=String(raw||"").trim();
  if(!v)return "";
  if(v.length>2048||/[\s\\]/.test(v))throw new Error("invalid_cc_youtube_url");
  const short=/^https:\/\/(?:www\.)?youtu\.be\/([A-Za-z0-9_-]{11})\/?(?:\?[^#]*)?(?:#.*)?$/.exec(v);
  const watch=/^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?([^#]+)(?:#.*)?$/.exec(v);
  let id=short?short[1]:"";
  if(watch){
    const values=watch[1].split("&").filter(function(x){return x.startsWith("v=");});
    if(values.length===1)id=values[0].slice(2);
  }
  if(!/^[A-Za-z0-9_-]{11}$/.test(id))throw new Error("invalid_cc_youtube_url");
  return "https://youtu.be/"+id;
}
function soulkeyCcSourceRequest_(action,req) {
  const result={source:"soulkey-bridge",type:"cc_source_result",ok:false,
    request_id:String(req.request_id||"").slice(0,100),task_id:String(req.task_id||"").trim()};
  const lock=LockService.getScriptLock();
  let locked=false;
  try{
    if(!/^P\d+-L\d+$/.test(result.task_id))throw new Error("invalid_task_id");
    lock.waitLock(30000);locked=true;
    const matches=readTasks_().filter(function(t){return t.id===result.task_id;});
    if(matches.length!==1)throw new Error("task_not_unique");
    const task=matches[0],uid=String(task.course_uid||"").trim(),vid=soulkeyDriveSourceVideoId_(task.url);
    if(!uid||!vid)throw new Error("course_identity_invalid");
    const book=SpreadsheetApp.openById(CONTROL_SHEET_ID);
    let sheet=book.getSheetByName("CC字幕來源");
    const headers=["課程唯一編號","設定時堂次","原始YouTube影片ID","CC字幕來源網址"];
    let hits=[];
    if(sheet){
      const rows=sheet.getDataRange().getDisplayValues();
      if(!rows.length||headers.some(function(h,i){return rows[0][i]!==h;}))
        throw new Error("cc_registry_schema_invalid");
      rows.slice(1).forEach(function(row,i){if(String(row[0]||"").trim()===uid)hits.push({row:row,index:i+2});});
      if(hits.length>1)throw new Error("duplicate_cc_source");
    }
    const hit=hits[0],stored=hit?String(hit.row[3]||"").trim():"";
    const stale=!!(stored&&String(hit.row[2]||"").trim()!==vid);
    result.course_uid=uid;result.youtube_id=vid;result.url=stored;result.stale=stale;
    if(action==="cc_source_get"){result.ok=true;return result;}
    if(String(req.course_uid||"")!==uid||String(req.youtube_id||"")!==vid||
      String(req.expected_url||"").trim()!==stored)throw new Error("source_changed_refresh");
    const value=soulkeyCcSourceCanonical_(req.cc_source_url);
    if(!stale&&value===stored){result.ok=true;return result;}
    // A finished Chinese manuscript is allowed; English work is protected.
    if(String(task.en||"").trim()==="完成")throw new Error("existing_english_manuscript_protected");
    const props=PropertiesService.getScriptProperties().getProperties();
    const active=Object.keys(props).some(function(k){
      if(!k.startsWith("JOB_")||k.startsWith("JOB_DISPATCH_"))return false;
      let job;try{job=JSON.parse(props[k]);}catch(_){return false;}
      return job.task_id===task.id&&new Date(job.expires_at).getTime()>Date.now();
    });
    if(active)throw new Error("active_worker_present");
    // Use existing folder resolver only for established courses.
    const folders=lessonFolders_(task.id);
    if(!folders||!folders.translation||!folders.source)throw new Error("lesson_folder_unavailable");
    if(["en.final.json","en.review.draft.json","en.json"].some(function(n){
      return folders.translation.getFilesByName(n).hasNext();
    })||folders.source.getFilesByName("youtube.en.json").hasNext())
      throw new Error("existing_english_manuscript_protected");
    if(!sheet){sheet=book.insertSheet("CC字幕來源");sheet.getRange(1,1,1,4).setValues([headers]);sheet.setFrozenRows(1);}
    const index=hit?hit.index:sheet.getLastRow()+1;
    const values=[uid,"第"+task.period+"期 "+task.lesson,vid,value];
    sheet.getRange(index,1,1,4).setValues([values]);
    SpreadsheetApp.flush();
    const readback=sheet.getRange(index,1,1,4).getDisplayValues()[0];
    if(values.some(function(x,i){return String(x)!==String(readback[i]);}))throw new Error("central_save_unconfirmed");
    result.ok=true;result.url=value;result.stale=false;return result;
  }catch(e){
    const code=String(e&&e.message||"");
    result.error=/^[a-z0-9_]+$/.test(code)?code:"cc_source_operation_failed";
    return result;
  }finally{if(locked)lock.releaseLock();}
}

/** One-time recovery of the known cancelled P265-L01 legacy English run.
 * Never retire an unconfirmed, newer or active job. Do not touch manuscripts.
 * Only an authenticated Studio status request can enter this routine.
 */
function readStatusesWithCancelledCcRecovery_(taskIds){
  if(taskIds.indexOf("P265-L01")>=0){
    try{soulkeyRecoverCancelledCc265_();}
    catch(e){Logger.log("[CC-RECOVERY] "+String(e&&e.message||e).slice(0,160));}
  }
  return readLatestStatuses_(taskIds);
}
function soulkeyRecoverCancelledCc265_(){
  const id="P265-L01",runId="48675194097",oldPrefix="job_uScb-4Rk",
    marker="SOULKEY_CC_CANCEL_RECOVERED_48675194097";
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty(marker))return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  let retry=false,token="";
  try{
    if(props.getProperty(marker))return;
    const sheet=getStatusSheet_(),last=sheet.getLastRow(),count=Math.min(200,last-1);
    if(count<=0)return;
    const rows=sheet.getRange(last-count+1,1,count,13).getDisplayValues()
      .filter(function(r){return r[0]===id&&r[1]==="en";});
    const queued=rows.filter(function(r){return r[2]==="queued";}).pop();
    const latest=rows[rows.length-1];
    if(!queued||queued[3]!==runId||!latest||latest[2]!=="running")return;
    if(!rows.some(function(r){return r[3]==="web-"+oldPrefix&&r[2]==="running";}))return;
    token=String(props.getProperty("GITHUB_TOKEN")||"").trim();
    if(!token)return;
    const resp=UrlFetchApp.fetch("https://api.github.com/repos/"+OWNER+"/"+REPO+"/actions/runs/"+runId,{
      headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json"},
      muteHttpExceptions:true});
    if(resp.getResponseCode()!==200)return; // no writes on 403/503
    const run=JSON.parse(resp.getContentText());
    if(String(run.id)!==runId||run.status!=="completed"||run.conclusion!=="cancelled"||
       String(run.path||"").split("@")[0]!==".github/workflows/kaggle_web_job.yml")return;
    const all=props.getProperties(),oldJobs=[];
    for(const k of Object.keys(all)){
      if(!k.startsWith("JOB_job_"))continue;
      let j;try{j=JSON.parse(all[k]);}catch(_){continue;}
      if(j.task_id!==id||j.stage!=="en")continue;
      if(k.slice(4).startsWith(oldPrefix)){
        if(j.lang!=="cc-refresh")return;
        oldJobs.push(k.slice(4));
      }else if(new Date(j.expires_at).getTime()>Date.now())return;
    }
    if(oldJobs.length>1)return;
    const key=dispatchLeaseKey_(id,"en","cc-refresh","");
    let lease=null;try{lease=JSON.parse(props.getProperty(key)||"null");}catch(_){return;}
    if(lease&&(!String(lease.nonce||"").startsWith(oldPrefix)||
       (oldJobs.length&&lease.nonce!==oldJobs[0])))return;
    const task=readTasks_().find(function(t){return t.id===id;});
    if(!task||task.course_uid!=="SKC-000051"||soulkeyDriveSourceVideoId_(task.url)!=="opp0r819AMo")return;
    const folders=lessonFolders_(id);
    if(!cachedFileId_(folders.transcript,"zh-TW.final.json"))return;
    const existing=["en.final.json","en.review.draft.json","en.json"].some(function(n){
      return !!cachedFileId_(folders.translation,n);
    })||!!cachedFileId_(folders.source,"youtube.en.json");
    oldJobs.forEach(function(n){props.deleteProperty("JOB_"+n);});
    if(lease)props.deleteProperty(key);
    appendExecutionStatus_(id,"en","error","cancelled-"+runId,"",
      "舊版英文任務已取消；已解除派工鎖，未變更稿件。","","", "legacy_run_cancelled","","","");
    // Mark before dispatch: ambiguous dispatch responses never trigger automatic repeats.
    props.setProperty(marker,"reconciled");
    retry=!existing&&String(task.en||"")!=="完成";
  }finally{lock.releaseLock();}
  if(!retry)return;
  const d=dispatchWorkflowIdempotently_(token,id,"en","cc-refresh","");
  if(d.ok&&!d.duplicate){
    appendExecutionStatus_(id,"en","queued",String(d.workflow_run_id||d.nonce.slice(0,12)),0,
      "舊任務已解除；已重新送出 Supadata CC 擷取","","","","","","");
    props.setProperty(marker,"redispatched");
  }
}


/** One incident, exact identity, signed operator only. Preserve previous revision. */
function soulkeyRepairP265L04_(apply){
  const id="P265-L04",uid="SKC-000048",vid="NXuDF-gyeXc",old="dOz0wc1Ej6g";
  const rootId="16NWP0QaFeIzUE0Y3gsXlIpLaEi97nB-P";
  const names=["00_\u4f86\u6e90\u8cc7\u8a0a","01_\u4e2d\u6587\u9010\u5b57\u7a3f","02_\u7ffb\u8b6f\u7a3f","03_\u5b57\u5e55","04_\u97f3\u6a94","05_\u5b8c\u6210\u5f71\u7247"];
  const origIds=["1SHMmyGnKCAvjilZ0BUtU3Idd2QZ1jJXL","1zktflzdVIR3IH3iuVwvy-1R_Z_IGj5s6","1meHd4KakjTWoj_H6ya8mzsow_nXV2vNc","157SKgdTDbPpb-6BVQY6YHiOnaxqhqxFY","1Bv-bwJDelz2ddj3IN8d3wnUABzVllL5m","1hfc6odCEK6pWfeY-Anz30oRhvovptbN6"];
  const mark="SOULKEY_SOURCE_REPAIR_20261212_"+id;
  const archivedId="ARCHIVED_"+id+"_"+old;
  const props=PropertiesService.getScriptProperties();
  const lock=LockService.getScriptLock();
  let phase="preflight",out={ok:false,task_id:id},dispatch=false;
  try{
    lock.waitLock(30000);
    const book=SpreadsheetApp.openById(CONTROL_SHEET_ID);
    const tab=book.getSheetByName(TASK_SHEET_NAME),rr=tab.getDataRange().getDisplayValues();
    const hits=rr.map((r,i)=>({r:r,i:i+1})).filter(x=>x.r[0]===id);
    if(hits.length!==1)throw Error("task_not_unique");
    const row=hits[0].r,ri=hits[0].i;
    if(row[20]!==uid||row[4]!=="https://youtu.be/"+vid||Number(row[1])!==265||!/^(\u7b2c)?4(\u5802)?$/.test(String(row[2]))||
        row.slice(7,18).some(Boolean))throw Error("source_or_manuscript_state_changed");
    const all=props.getProperties();
    let prior=null;
    try{prior=JSON.parse(all[mark]||"null");}catch(_){throw Error("archive_marker_invalid");}
    if(prior&&prior.dispatched){return {ok:true,task_id:id,reason:"already_dispatched",archive_id:prior.archive_id,workflow_run_id:prior.workflow_run_id||null};}
    const active=Object.keys(all).filter(k=>{
      if(!k.startsWith("JOB_")||k.startsWith("JOB_DISPATCH_"))return false;
      try{const j=JSON.parse(all[k]);return j.task_id===id&&Date.parse(j.expires_at)>Date.now();}catch(_){return false;}
    });
    if(active.length)throw Error("active_worker_present");
    // Verify latest observed execution is terminal, before touching any source.
    const status=book.getSheetByName(STATUS_SHEET_NAME).getDataRange().getDisplayValues().filter(r=>r[0]===id&&r[1]==="zh");
    if(!status.length||status[status.length-1][2]!=="error")throw Error("zh_latest_not_terminal_error");
    const root=DriveApp.getFolderById(rootId),current=lessonFolders_(id);
    if(current.lesson.getId()!==rootId)throw Error("lesson_folder_mismatch");
    const registries=["CC\u5b57\u5e55\u4f86\u6e90","\u539f\u59cb\u5f71\u7247\u4f86\u6e90"].map(n=>{
      const t=book.getSheetByName(n);const a=t.getDataRange().getDisplayValues();
      const h=a.map((r,i)=>({r:r,i:i+1})).filter(x=>x.r[0]===uid);
      if(h.length!==1||![old,vid].includes(h[0].r[2]))throw Error("registry_changed");
      return {tab:t,row:h[0].i,value:h[0].r.slice(0,4)};
    });
    const archiveName="99_\u820a\u4f86\u6e90\u5c01\u5b58_"+old+"_20261212";
    let archive=null;
    const ai=root.getFoldersByName(archiveName);
    if(ai.hasNext()){archive=ai.next();if(ai.hasNext())throw Error("duplicate_archive");}
    if(prior&&(!archive||archive.getId()!==prior.archive_id))throw Error("archive_marker_mismatch");
    if(!prior&&archive)throw Error("archive_exists_without_marker");
    const sub=origIds.map((f,i)=>{
      const folder=DriveApp.getFolderById(f);
      if(folder.getName()!==names[i])throw Error("old_folder_name_changed");
      const parent=folder.getParents();const p=parent.hasNext()?parent.next().getId():"";
      if(p!==rootId&&(!archive||p!==archive.getId()))throw Error("old_folder_parent_changed");
      return {folder:folder,parent:p};
    });
    const translation=sub[2].folder;
    const classroom=[];
    ["en","es","th","id","km","vi"].forEach(lang=>{
      const it=translation.getFilesByName("sheets.native_playback."+lang+".json");
      if(!it.hasNext())throw Error("playback_receipt_missing");
      const r=JSON.parse(it.next().getBlob().getDataAsString("UTF-8"));
      const file=DriveApp.getFileById(r.dest_mp3_id),m=skPlaybackOwned_(file);
      if(!m||m.task!==id||m.lang!==lang||m.source_mp3_id!==r.source_mp3_id)throw Error("playback_owner_mismatch");
      classroom.push({lang:lang,file:file,marker:m});
    });
    const rowTabs=[["AppsScript\u521d\u8b6f",0],["AppsScript\u521d\u8b6f\u4efb\u52d9",0],["\u82f1\u6587\u4eba\u5de5\u5b9a\u7a3f",0],["\u82f1\u6587\u5b9a\u7a3f\u5099\u5b58",0],["\u82f1\u6587\u5b9a\u7a3f\u7d22\u5f15",0],["\u4e2d\u6587\u4eba\u5de5\u5b9a\u7a3f\u5099\u5b58",0],["\u4e2d\u6587\u4eba\u5de5\u5b9a\u7a3f\u7d22\u5f15",0],["\u7ffb\u8b6f\u5de5\u4f5c\u4f47\u5217",1],["\u591a\u8a9e\u7ffb\u8b6f\u7d50\u679c",0],["\u7ffb\u8b6fQA\u7d00\u9304",1],["YouTube CC \u4efb\u52d9",1],["YouTube CC \u6210\u679c",1]];
    const changes=rowTabs.map(x=>{
      const t=book.getSheetByName(x[0]);
      if(!t)return {tab:null,col:x[1],rows:[]};
      const h=t.getRange(1,x[1]+1,Math.max(1,t.getLastRow()),1).getDisplayValues();
      return {tab:t,col:x[1],rows:h.map((a,i)=>a[0]===id?i+1:0).filter(Boolean)};
    });
    out={ok:true,task_id:id,reason:"ready",folders:sub.length,classroom:classroom.length,old_translation_rows:changes[0].rows.length,stale_registries:registries.filter(x=>x.value[2]===old).length,new_cc_registered:registries[0].value[2]===vid&&!!registries[0].value[3],new_drive_registered:registries[1].value[2]===vid&&!!registries[1].value[3]};
    if(!apply)return out;
    phase="archive";
    if(!archive){
      archive=root.createFolder(archiveName);
      // Registry and task metadata only. Old folders preserve all source and derivative bytes.
      archive.createFile("source-revision-manifest.json",JSON.stringify({task_id:id,course_uid:uid,old_video_id:old,new_video_id:vid,archived_at:new Date().toISOString(),registries:registries.map(x=>({sheet:x.tab.getName(),row:x.row,values:x.value})),task_row:row,old_folders:origIds,old_classroom:classroom.map(x=>({lang:x.lang,id:x.file.getId(),name:x.file.getName()})),archived_row_id:archivedId},null,2),MimeType.PLAIN_TEXT);
      prior={archive_id:archive.getId(),created_at:new Date().toISOString()};
      props.setProperty(mark,JSON.stringify(prior));
    }
    // Archive classroom copies by stable owner marker; direct file IDs are preserved.
    const className="classroom-old-source";
    const ci=archive.getFoldersByName(className);
    const classFolder=ci.hasNext()?ci.next():archive.createFolder(className);
    classroom.forEach(x=>{
      x.file.setName(skPlaybackHistoryName_(x.file,x.marker));
      x.file.moveTo(classFolder);
    });
    sub.forEach((x,i)=>{
      if(x.parent===rootId)x.folder.moveTo(archive);
      const it=root.getFoldersByName(names[i]);
      if(!it.hasNext())root.createFolder(names[i]);
      else {const f=it.next();if(it.hasNext()||f.getId()===origIds[i])throw Error("new_folder_not_unique");}
    });
    phase="archive_rows";
    changes.forEach(x=>{
      if(!x.tab||!x.rows.length)return;
      const ranges=x.rows.map(i=>x.tab.getRange(i,x.col+1).getA1Notation());
      // Keep rows and all manuscript values, only retire their active task key.
      x.tab.getRangeList(ranges).setValue(archivedId);
    });
    phase="registry";
    registries.forEach(x=>{
      if(x.value[2]===old)x.tab.getRange(x.row,3,1,2).setValues([[vid,""]]);
    });
    phase="invalidate";
    skShareInvalidate_(id);
    const token=props.getProperty(reviewShareTaskKey_(id));
    if(token)props.deleteProperty(reviewShareTokenKey_(token));
    props.deleteProperty(reviewShareTaskKey_(id));
    SK_AUDIO_LANGUAGES.forEach(lang=>props.deleteProperty(soulkeyStudioRecoveryKey_(id,lang)));
    props.deleteProperty("SOULKEY_EN_CACHE_PENDING_"+id);
    ["FINAL","PUBLISHED","PENDING"].forEach(k=>props.deleteProperty(chineseReviewCacheRevisionKey_(id,k)));
    const cache=CacheService.getScriptCache();
    names.forEach(n=>cache.remove("folder-id-v2:"+rootId+":"+n));
    clearScheduleCaches_([id],[{period:265,lesson:4}]);
    tab.getRange(ri,19,1,2).setValues([[nowText_(),"\u820a\u4f86\u6e90\u5df2\u5c01\u5b58\uff1b\u65b0\u5f71\u7247\u91cd\u65b0\u8fa8\u8b58\uff0cCC\u65b0\u7db2\u5740\u5f85\u78ba\u8a8d"]]);
    SpreadsheetApp.flush();
    const currentNew=lessonFolders_(id);
    if(origIds.includes(currentNew.transcript.getId())||origIds.includes(currentNew.translation.getId())||origIds.includes(currentNew.source.getId()))throw Error("cache_not_invalidated");
    if(cachedFileId_(currentNew.transcript,"segments.json")||cachedFileId_(currentNew.translation,"en.final.json"))throw Error("new_folder_not_empty");
    out.archive_id=archive.getId();out.reason="archived_ready_for_dispatch";prior.archived=true;props.setProperty(mark,JSON.stringify(prior));dispatch=true;
  }catch(e){
    return {ok:false,task_id:id,reason:phase+":"+String(e&&e.message||e).replace(/[^a-zA-Z0-9_:]/g,"").slice(0,100)};
  }finally{if(lock.hasLock())lock.releaseLock();}
  if(dispatch){
    const p=JSON.parse(props.getProperty(mark)||"{}");
    const result=dispatchWorkflowIdempotently_(String(props.getProperty("GITHUB_TOKEN")||""),id,"zh","","");
    if(!result.ok)return Object.assign(out,{ok:false,reason:"dispatch_failed_after_archive"});
    if(result.duplicate)return Object.assign(out,{ok:false,reason:"dispatch_duplicate_unconfirmed"});
    p.dispatched=true;p.workflow_run_id=result.workflow_run_id||null;props.setProperty(mark,JSON.stringify(p));
    try{appendExecutionStatus_(id,"zh","queued",String(result.workflow_run_id||result.nonce.slice(0,12)),0,"\u65b0\u4f86\u6e90\u91cd\u65b0\u8fa8\u8b58\uff1b\u820a\u7248\u5df2\u5c01\u5b58","","","","","","");}catch(_){}
    out.reason="archived_and_dispatched";out.workflow_run_id=p.workflow_run_id;
  }
  return out;
}

/** Archive superseded files without deletion, and evict canonical ID cache. */
function soulkeyArchiveCanonical_(folder,names,archive){
  const cache=CacheService.getScriptCache(), moved=[];
  names.forEach(function(name){
    const id=cachedFileId_(folder,name);
    if(!id)return;
    const file=DriveApp.getFileById(id);
    if(file.isTrashed()||!file.getParents().hasNext())throw new Error("invalid_archive_source");
    const parents=file.getParents();let belongs=false;
    while(parents.hasNext())if(parents.next().getId()===folder.getId())belongs=true;
    if(!belongs)throw new Error("archive_source_not_in_folder");
    moved.push({name:name,file:file});
  });
  moved.forEach(function(x){x.file.makeCopy(x.file.getName(),archive);});
  moved.forEach(function(x){
    x.file.moveTo(archive);
    cache.remove("file-id-v2:"+folder.getId()+":"+x.name);
  });
  return moved.length;
}
function soulkeyHasActiveEnglish_(taskId,pauseAfterCcError){
  const latest=readLatestStatuses_([taskId]);
  const stages=(latest[taskId]||{}).stages||{};
  if(pauseAfterCcError && stages.en && stages.en.status==="error")return true;
  return ["en","en-review","multi","tts","sheet_qa","pilot_tts"].some(function(k){
    return stages[k]&&["queued","running"].indexOf(stages[k].status)>=0;
  });
}
function soulkeyInvalidateEnglishSource_(taskId,folders,archive){
  const message="中文來源已變更；舊英文稿已封存，須重新擷取或人工選擇 AI 英譯";
  const sheet=getSheetByName_(TASK_SHEET_NAME),row=taskInfo_(taskId).row;
  sheet.getRange(row,10).setValue("未開始");
  ["en","en-review","multi","tts"].forEach(function(stage){
    appendExecutionStatus_(taskId,stage,"stale","source-revision-"+Date.now(),"",message,
      "",nowText_(),"upstream_changed",message,"","");
  });
  skShareInvalidate_(taskId);
  const result=publishEnglishReviewCachePayload_(taskId,{
    version:5,task_id:taskId,generated_at:new Date().toISOString(),
    stale:true,total_segments:0,segments:[]
  });
  if(!result.ok)throw new Error("english_cache_invalidation_failed");
  return soulkeyArchiveCanonical_(folders.translation,[
    "en.json","en.txt","en.srt","en.translation_checkpoint.json",
    "en.review.draft.json","en.review.edits.json","en.final.json","en.final.txt","en.final.srt"
  ],archive);
}
function soulkeyImportModalPolishP266L03_(p){
  const id="P266-L03", key="SOULKEY_MODAL_POLISH_IMPORT_49745660494";
  if(String(p.native_sheets_task||"")!==id)return {ok:false,reason:"outside_incident_scope"};
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(10000))return {ok:false,reason:"busy"};
  const props=PropertiesService.getScriptProperties();
  try{
    if(props.getProperty(key)==="done")return {ok:true,task_id:id,duplicate:true};
    // Only the verified empty archive from the first attempt is eligible.
    // All other incomplete imports remain blocked for manual inspection.
    const previous=props.getProperty(key);
    let retryArchive=null;
    if(previous){
      if(previous!=="started:1Bwux-Ql-QnZE382B_x5aRUN-COLimfiT")
        throw new Error("previous_import_requires_inspection");
      retryArchive=DriveApp.getFolderById("1Bwux-Ql-QnZE382B_x5aRUN-COLimfiT");
      if(retryArchive.getFiles().hasNext()||retryArchive.getFolders().hasNext())
        throw new Error("previous_import_requires_inspection");
    }
    if(soulkeyHasActiveEnglish_(id))throw new Error("active_downstream_work");
    const task=taskInfo_(id),folders=lessonFolders_(id);
    if(task.course_uid!=="SKC-000052")throw new Error("course_identity_mismatch");
    const raw=readJsonFile_(folders.transcript,"segments.json"), old=readJsonFile_(folders.transcript,"zh-TW.final.json");
    const oldReport=readJsonFile_(folders.transcript,"polish_report.json");
    const candidate=JSON.parse(Utilities.newBlob(Utilities.base64Decode(String(p.candidate_b64||""))).getDataAsString("UTF-8"));
    const rows=raw&&raw.segments, c=candidate.segments;
    if(!raw||!old||!oldReport||!Array.isArray(rows)||rows.length!==405||
       !Array.isArray(old.segments)||old.segments.length!==405||
       !Array.isArray(c)||c.length!==405||
       candidate.task_id!==id||candidate.status!=="candidate_pending_human_review"||
       candidate.model!=="google/gemma-4-26B-A4B-it"||
       candidate.revision!=="47b6801b24d15ff9bcd8c96dfaea0be9ed3a0301"||
       candidate.source_audio_sha256!==raw.quality.source_sha256||
       candidate.source_file_id!==cachedFileId_(folders.transcript,"segments.json")||
       old.finalized_at!=="2026-12-15T13:48:40.651Z"||
       !c.every(function(x,i){const a=rows[i],b=old.segments[i];
         return x.id===i&&a.id===i&&b.id===i&&x.start===a.start&&x.end===a.end&&
           b.start===a.start&&b.end===a.end&&x.source_text===a.text&&b.text===a.text&&
           typeof x.text==="string"&&!!x.text.trim();})||
       c.filter(function(x,i){return x.text!==rows[i].text;}).length!==67)
      throw new Error("source_or_candidate_mismatch");
    const archive=retryArchive||folders.transcript.createFolder("Modal校稿導入前備份-49745660494-"+Date.now());
    props.setProperty(key,"started:"+archive.getId());
    const countEn=soulkeyInvalidateEnglishSource_(id,folders,archive);
    const countZh=soulkeyArchiveCanonical_(folders.transcript,[
      "zh-TW.final.json","zh-TW.final.txt","zh-TW.final.srt","polish_report.json",
      "zh-TW.review.manifest.json",...Array.from({length:8},function(_,i){return "zh-TW.review."+String(i+1).padStart(3,"0")+".json";})
    ],archive);
    const report={
      engine:"modal_gemma4",model:candidate.model,ai_polish_status:"completed",
      review_status:"pending_human_review",source:"segments.json",source_sha256:oldReport.source_sha256,
      changed_count:67,term_candidates:[],structural_qa:candidate.structural_qa,
      segments:c.map(function(x){return {id:x.id,start:x.start,end:x.end,text:x.text,
        source_text:x.source_text,changed:x.changed,notes:x.notes,term_candidates:x.term_candidates};})
    };
    writeTextFile_(folders.transcript,"polish_report.json",JSON.stringify(report),"application/json");
    buildZhReviewManifest_(folders.transcript,raw,report);
    props.deleteProperty(chineseReviewCacheRevisionKey_(id,"FINAL"));
    props.deleteProperty(chineseReviewCacheRevisionKey_(id,"PUBLISHED"));
    props.deleteProperty("SOULKEY_ZH_EDIT_STARTED_"+id);
    props.deleteProperty(chineseReviewCacheRevisionKey_(id,"PENDING"));
    const sheet=getSheetByName_(TASK_SHEET_NAME);
    sheet.getRange(task.row,9).setValue("待人工確認");
    sheet.getRange(task.row,19).setValue(nowText_());
    sheet.getRange(task.row,20).setValue("Modal Gemma 4 校稿完成405段、建議修正67段；待人工中文定稿；舊英文已封存");
    appendExecutionStatus_(id,"zh","needs_review","modal-49745660494",100,
      "Modal Gemma 4 校稿完成405段，67段建議修正；待人工中文定稿","",nowText_(),"","","","49745660494");
    const cached=seedReviewCache_(id,String(props.getProperty("GITHUB_TOKEN")||""));
    const verified=readJsonFile_(folders.transcript,"polish_report.json");
    if(!verified||verified.changed_count!==67||verified.segments.length!==405||
       readJsonFile_(folders.transcript,"zh-TW.final.json"))throw new Error("import_readback_failed");
    props.setProperty(key,"done");
    return {ok:true,task_id:id,segments:405,changed:67,archived_zh:countZh,archived_en:countEn,cache_ready:cached.ok===true,drive_only:true,backup_folder_id:archive.getId()};
  }catch(e){return {ok:false,task_id:id,reason:String(e&&e.message||e).slice(0,160)};}
  finally{lock.releaseLock();}
}

