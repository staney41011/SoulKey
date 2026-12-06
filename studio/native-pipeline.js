/* SoulKey Studio P261+ Sheets/Gemma4/private-TTS authoritative UI.
 * No secrets are stored here: all reads use the authenticated Bridge session.
 */
(function(root){
  "use strict";
  const LANG={en:"英文",th:"泰文",es:"西班牙文",id:"印尼文",
    vi:"越南文",hi:"印地語",ta:"泰米爾文",ja:"日文",ko:"韓文",
    km:"高棉文",bn:"孟加拉文",ne:"尼泊爾文",lo:"寮文",
    my:"緬甸文",it:"義大利文",pt:"葡萄牙文"};
  const last=new Map(),lastRequested=new Map(),resuming=new Set();
  let activePeriod=0,productionPeriod=0,periodActivationPending=false,request=null,submit=null;
  let overviewTasks=[],overviewConnected=false,overviewQueue=[],overviewPending=new Set(),overviewTimers=new Map(),overviewPeriod=0;
  const recoveryPending=new Set(),overviewFresh=new Map(),overviewData=new Map();
  const compactLangs=["en","es","th","id","km","vi"];
  function phaseLabel(item){
    if(!item)return "等待資料";
    if(item.share_ready)return "已交付";
    if(item.recovery?.state==="blocked")return "需介入："+(item.recovery.reason||"任務暫停");
    if(!item.translation_ready)return "待初譯";
    if(item.lang!=="en"&&item.qa_state!=="approved_risk_based")
      return item.qa_error?"QA："+item.qa_error:qaText(item);
    if(item.audio_state==="done")return item.classroom_copy_state==="copied"?"待分享索引":"待播放副本";
    if(item.audio_state==="pending_delivery_check")return item.audio_issue||"待中央核對配音及交付";
    return audioText(item);
  }
  function recoveryButton(task,item,info){
    if(!item||!item.audio_selected||item.share_ready||!info?.source_revision)return "";
    const key=task+"/"+item.lang;
    const busy=recoveryPending.has(key)||item.recovery?.state==="pending";
    return '<button type="button" class="ghost recovery-action" data-native-recover="'+escape(key)+'"'+
      (busy||!overviewConnected?' disabled':'')+'>'+ (busy?'已登記／接續中':'獨立補全')+'</button>';
  }
  function renderOverview(tasks,connected,transport){
    if(transport){request=transport.request||request;submit=transport.submit||submit;}
    overviewConnected=!!connected;
    overviewTasks=(tasks||[]).filter(isNative).sort((a,b)=>a.id.localeCompare(b.id));
    const period=Number(overviewTasks[0]?.period)||0;
    const changed=period!==overviewPeriod;
    if(changed){overviewPeriod=period;overviewQueue=[];overviewPending.clear();
      overviewTimers.forEach(timer=>root.clearTimeout?.(timer));overviewTimers.clear();overviewFresh.clear();overviewData.clear();}
    drawOverview();
    if(changed&&overviewConnected&&overviewTasks.length)
      root.setTimeout?.(()=>{if(overviewPeriod===period&&!overviewPending.size)refreshOverview();},500);
  }
  function drawOverview(){
    const panel=document.getElementById("native-period-overview");
    if(!panel)return;
    panel.hidden=!overviewTasks.length||!overviewConnected;
    if(panel.hidden)return;
    const rows=document.getElementById("native-period-rows"),count=document.getElementById("native-period-count"),
      blockers=document.getElementById("native-period-blockers"),button=document.getElementById("native-period-refresh");
    const production=document.getElementById("native-production-period"),activate=document.getElementById("native-period-activate");
    if(production)production.textContent=productionPeriod?"自動執行期數：第"+productionPeriod+"期":"尚未取得中央執行期數";
    if(activate){activate.hidden=!(productionPeriod>0&&overviewPeriod>productionPeriod);activate.disabled=periodActivationPending;}
    let required=0,delivered=0,known=0,hasExtra=false;
    const issues=[];
    const setText=(id,value)=>{const node=document.getElementById(id);if(node)node.textContent=value;};
    const statusCell=(item,selected,current,info)=>{
      if(!current)return {tone:"unknown",text:info?.ok===false?"讀取失敗":"待讀取"};
      if(!selected)return {tone:"off",text:"未選用"};
      if(!info.english_final_ready)return {tone:"waiting",text:"待英文"};
      if(item?.share_ready)return {tone:"done",text:"已交付"};
      if(!item)return {tone:"unknown",text:"待核對"};
      if(item.recovery?.state==="blocked"||item.qa_error||["error","needs_review","stale_audio","missing_or_invalid_file"].includes(item.audio_state))
        return {tone:"attention",text:"待介入"};
      if(!item.translation_ready)return {tone:"working",text:"初譯"};
      if(item.lang!=="en"&&item.qa_state!=="approved_risk_based")
        return {tone:"working",text:"QA 驗收"};
      if(item.audio_state==="pending_delivery_check")return {tone:"waiting",text:"待交付核對"};
      if(item.audio_state==="done")return {tone:"waiting",text:item.classroom_copy_state==="copied"?"待索引":"待匯入"};
      return {tone:"working",text:item.audio_state==="queued"?"配音中":"待配音"};
    };
    if(rows)rows.innerHTML=overviewTasks.map(t=>{
      const info=overviewData.get(t.id)||last.get(t.id);
      const current=!!(info?.ok&&overviewFresh.has(t.id));
      const selectedCodes=current?Array.from(new Set(info.selected_audio_languages||[])):[];
      if(current){
        known++;
        required+=selectedCodes.length;
        delivered+=(info.languages||[]).filter(i=>selectedCodes.includes(i.lang)&&i.share_ready).length;
        if(selectedCodes.some(l=>!compactLangs.includes(l)))hasExtra=true;
      }
      if(current)selectedCodes.forEach(lang=>{
        const item=info.languages?.find(i=>i.lang===lang);
        if(item?.share_ready)return;
        const label=!info.english_final_ready?"等待英文人工定稿":phaseLabel(item);
        const code=statusCell(item,true,current,info);
        const reason=item?.recovery?.reason;
        issues.push('<div class="native-overview-issue"><div class="issue-mark '+code.tone+'" aria-hidden="true">'+(code.tone==="attention"?"!":"·")+
          '</div><div class="issue-copy"><b>'+escape(t.lesson||t.id)+' · '+escape(LANG[lang]||lang)+
          '</b><small>'+escape(label)+(reason&&label.indexOf(reason)<0?'｜'+escape(reason):'')+
          '</small></div>'+recoveryButton(t.id,item,info)+'</div>');
      });
      const cells=compactLangs.map(lang=>{
        const item=current?info.languages?.find(i=>i.lang===lang):null;
        const selected=current&&selectedCodes.includes(lang);
        const label=!current?(info?.ok===false?String(info.error||"讀取失敗"):"待讀取"):!selected?"未選用":!info.english_final_ready?"待英文定稿":phaseLabel(item);
        const c=statusCell(item,selected,current,info);
        return '<td title="'+escape(label)+'"><span class="production-status '+c.tone+'"><i aria-hidden="true"></i>'+escape(c.text)+'</span></td>';
      }).join("");
      return '<tr><th scope="row">'+escape(t.lesson||t.id)+'</th>'+cells+'</tr>';
    }).join("");
    const allKnown=known===overviewTasks.length;
    const percent=allKnown&&required?Math.round(delivered/required*100):0;
    setText("native-metric-delivered",known?String(delivered)+(allKnown?"/"+required:""):"—");
    setText("native-metric-pending",allKnown?String(Math.max(0,required-delivered)):"—");
    setText("native-metric-checked",known+"/"+overviewTasks.length);
    setText("native-issue-count",allKnown?String(issues.length):"—");
    const progress=document.getElementById("native-production-progress"),fill=document.getElementById("native-production-progress-fill");
    if(progress){progress.hidden=!(allKnown&&required);progress.setAttribute?.("aria-valuenow",String(percent));}
    if(fill)fill.style.width=percent+"%";
    if(count)count.textContent=allKnown?
      "第"+overviewPeriod+"期 · "+(required?percent+"% 正式交付":"未選擇配音語言")+(hasExtra?" · 含其他已選語言，見下方待處理項目":""):
      "第"+overviewPeriod+"期 · 已核對 "+known+"/"+overviewTasks.length+" 堂，尚未取得完整資料"+(overviewPending.size?"":"，可按更新整期進度重試");
    if(blockers)blockers.innerHTML=issues.length?issues.join(""):
      '<div class="production-empty">'+(allKnown?"目前未查到待交付項目。":"等待中央進度核對。")+'</div>';
    if(button){button.disabled=!!overviewPending.size;button.textContent=overviewPending.size?"讀取 "+known+"/"+overviewTasks.length+" 堂…":"更新整期進度";}
  }
  function nextOverview(){
    // Bounded parallel reads: a single slow lesson no longer blocks all others.
    while(overviewConnected&&overviewPending.size<2&&overviewQueue.length){
      const id=overviewQueue.shift();
      overviewPending.add(id);
      if(!request?.({action:"native_overview_get",task_id:id})){
        overviewPending.delete(id);continue;
      }
      const timer=root.setTimeout(()=>{overviewPending.delete(id);overviewTimers.delete(id);
        overviewFresh.delete(id);drawOverview();nextOverview();},47000);
      overviewTimers.set(id,timer);
    }
    drawOverview();
  }
  function refreshOverview(){
    if(!overviewConnected||overviewPending.size)return;
    overviewQueue=overviewTasks.map(t=>t.id);overviewFresh.clear();
    nextOverview();
  }
  function registerRecovery(task,lang){
    const info=overviewData.get(task)||last.get(task),item=info?.languages?.find(x=>x.lang===lang),key=task+"/"+lang;
    if(!overviewConnected||!info?.ok||!info.source_revision||!item?.audio_selected||item.share_ready||
       recoveryPending.has(key)||item.recovery?.state==="pending")return;
    if(!root.confirm("只補全 "+task+"／"+(LANG[lang]||lang)+"？中央將核對英文來源版本並接續缺少的階段，不重做已交付音檔。"))return;
    if(!submit?.({action:"native_recovery_register",task_id:task,lang:lang,source_revision:info.source_revision})){
      root.alert("中央尚未驗證，未送出。");return;
    }
    recoveryPending.add(key);drawOverview();draw(task);
    root.setTimeout(()=>{if(recoveryPending.has(key)){
      recoveryPending.delete(key);last.delete(task);overviewData.delete(task);overviewFresh.delete(task);drawOverview();draw(task);
      root.alert("未收到中央回執，請先重新讀取狀態；不會自動重送。");
    }},90000);
  }
  function escape(value){
    return String(value??"").replace(/[&<>"']/g,ch=>({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    })[ch]);
  }
  function isNative(task){
    return !!task && Number(task.period)>=261;
  }
  function qaText(item){
    if(item.lang==="en")return "英文定稿";
    const m={
      pending_translation:"待 Sheets 初譯",
      pending_qa:"等待 Gemma 4",
      stale_qa:"原文或詞庫已更新，需重審",
      needs_review:"待 QA／人工確認",
      approved_risk_based:"風險式 QA 通過",
      draft_revision_error:"初譯版本不一致"
    };
    const base=m[item.qa_state]||String(item.qa_state||"未開始");
    return base+(item.qa_required?
      " "+item.qa_reviewed+"/"+item.qa_required+" 段":"");
  }
  function audioText(item){
    return ({pending:"尚未派工",pending_source:"等待譯稿",queued:"配音佇列中",
      done:"正式 MP3 通過",needs_review:"試聽版：時長待修",
      stale_audio:"舊版音檔，需重製",pending_manuscript_verification:"等待同版本文稿驗證",error:"配音出錯",
      not_selected:"不產生配音"})[item.audio_state]||String(item.audio_state||"未開始");
  }
  function getStatus(taskId){return last.get(String(taskId))||null;}
  function refresh(taskId,force=false){
    const id=String(taskId||"");
    if(!/^P\d+-L\d+$/.test(id)||typeof request!=="function")return false;
    const now=Date.now();
    if(!force && now-(lastRequested.get(id)||0)<45000)return false;
    lastRequested.set(id,now);
    return !!request({action:"native_pipeline_get",task_id:id});
  }
  function render(task,transport){
    const panel=document.getElementById("native-pipeline-panel");
    if(!panel)return;
    panel.hidden=!isNative(task);
    if(!isNative(task))return;
    if(transport){
      request=transport.request||request;
      submit=transport.submit||submit;
    }
    panel.dataset.nativeTask=task.id;
    draw(task.id);
    refresh(task.id);
  }
  function draw(taskId){
    const panel=document.getElementById("native-pipeline-panel");
    if(!panel || panel.hidden||panel.dataset.nativeTask!==taskId)return;
    const info=last.get(taskId);
    const resume=panel.querySelector?.("[data-native-resume]");
    if(resume){resume.disabled=resuming.has(taskId)||!info?.ok||!info.english_final_ready||info.can_publish;
      resume.textContent=resuming.has(taskId)?"中央處理中…":"立即接續下一批";}
    const header=document.getElementById("native-pipeline-heading");
    const summary=document.getElementById("native-pipeline-summary");
    const rows=document.getElementById("native-pipeline-rows");
    const blocker=document.getElementById("native-pipeline-blockers");
    if(!info){
      if(header)header.textContent="第 261 期起使用新版自動翻譯／配音";
      if(summary)summary.textContent="取得中央控制中心的逐語言進度中。英文定稿後由內部排程自動接手，不需要按舊版多語翻譯。";
      if(rows)rows.innerHTML="";
      if(blocker)blocker.textContent="";
      return;
    }
    if(!info.ok){
      if(summary)summary.textContent="無法讀取最新驗收結果："+(info.error||"未知原因");
      if(rows)rows.innerHTML="";
      return;
    }
    if(header)header.textContent=info.can_publish?
      "已達風險式 QA＋音檔版本驗收條件":"新版 Sheets／Gemma 4／配音進行中";
    if(summary)summary.textContent= !info.english_final_ready?
      "等待英文人工定稿。中文及英文定稿仍由原本的網頁流程進行。":
      "初譯 "+info.translation_done+"/"+info.translation_required+
      " 語｜Gemma 4 QA "+info.qa_done+"/"+info.qa_required+
      " 語｜正式音檔 "+info.audio_done+"/"+info.audio_required+
      " 語。品質審核為「風險段落＋抽樣」，不是全文逐段語意驗收。";
    if(blocker)blocker.textContent=info.can_publish?
      "所有已選語言的文字與正式 MP3 版本一致，可進行下一步人工發布確認。":
      ((info.blockers||[]).length?
        "尚不能正式發布："+info.blockers.slice(0,5).join("；")+
        (info.blockers.length>5?"；另有 "+(info.blockers.length-5)+" 項":""):
        "已啟用自動排程，等待來源或配音進度");
    if(rows){
      rows.innerHTML=(info.languages||[]).map(item=>{
        const snippet=(item.review_items||[]).map(sid=>
          '<div class="native-review-item"><small>第 '+escape(sid.id)+
          ' 段｜'+escape(sid.grade)+'｜'+escape(sid.reason)+'</small>'+
          '<p>英文：'+escape(sid.english)+'</p>'+
          '<p>初譯：'+escape(sid.translation)+'</p>'+
          (item.qa_revision ?
          '<button type="button" class="ghost" data-native-manual="'+
          escape(item.lang)+":"+escape(sid.id)+'">人工確認／修改這段</button>':
          "")+'</div>').join("");
        const artifacts=[];
        // Review failure never removes generated output. Links do not
        // imply approval or video-synchronized audio.
        if(item.verified_manuscript_url)artifacts.push(
          '<a href="'+escape(item.verified_manuscript_url)+
          '" target="_blank" rel="noopener noreferrer">已驗收配音文稿（JSON）</a>');
        if(item.draft_text_url)artifacts.push(
          '<a href="'+escape(item.draft_text_url)+
          '" target="_blank" rel="noopener noreferrer">下載文字草稿</a>');
        if(item.draft_file_url)artifacts.push(
          '<a href="'+escape(item.draft_file_url)+
          '" target="_blank" rel="noopener noreferrer">'+
          escape(item.draft_file_label||"初譯 JSON（未驗收）")+'</a>');
        if(item.qa_report_url)artifacts.push(
          '<a href="'+escape(item.qa_report_url)+
          '" target="_blank" rel="noopener noreferrer">下載 QA 報告</a>');
        const link=item.audio_url?
          '<a href="'+escape(item.audio_url)+
          '" target="_blank" rel="noopener noreferrer">正式 MP3</a>':"";
        const preview=item.preview_audio_url?
          '<a href="'+escape(item.preview_audio_url)+
          '" target="_blank" rel="noopener noreferrer">'+
          escape(item.preview_audio_label||"配音試聽檔（未驗收）")+'</a>':"";
        const classroom=item.classroom_copy_url?
          '<a href="'+escape(item.classroom_copy_url)+
          '" target="_blank" rel="noopener noreferrer">'+
          (item.classroom_copy_tier==="formal"?
            "課堂播放副本":"課堂試聽副本（待驗收）")+
          '</a>':"";
        const classroomNote=!item.classroom_copy_url &&
          ["done","needs_review"].includes(item.audio_state)?
          '<small>課堂播放副本'+
          (item.classroom_copy_state==="retry"?"同步失敗，排程會重試":"同步中")+
          '</small>':"";
        const sourceFile=item.tts_source_url?
          '<a href="'+escape(item.tts_source_url)+
          '" target="_blank" rel="noopener noreferrer">TTS source JSON</a>':"";
        return '<tr><td><b>'+escape(LANG[item.lang]||item.lang)+
          '</b><small> '+escape(item.lang)+'</small></td>'+
          '<td>'+escape(item.translation_count||0)+"/"+
          escape(item.translation_total||0)+'</td>'+
          '<td>'+escape(qaText(item))+
          (artifacts.length?'<div class="native-artifacts">'+artifacts.join(" · ")+'</div>':"")+
          (snippet?'<details class="native-review-details"><summary>查看待確認段落</summary>'+
           snippet+'</details>':"")+'</td>'+
          '<td>'+escape(audioText(item))+
          (link?'<div class="native-artifacts">'+link+'</div>':"")+
          (preview?'<div class="native-artifacts">'+preview+'</div>':"")+
          (classroom?'<div class="native-artifacts">'+classroom+'</div>':"")+
          classroomNote+
          (sourceFile?'<div class="native-artifacts">'+sourceFile+'</div>':"")+
          (item.audio_issue?'<small>'+escape(item.audio_issue)+'</small>':"")+
          (item.qa_error?'<small>'+escape(item.qa_error)+'</small>':"")+
          (item.qa_models?.length?'<small>QA 模型：'+escape(item.qa_models.join(", "))+'</small>':"")+
          recoveryButton(taskId,item,info)+'</td></tr>';
      }).join("");
    }
    decorateLanguageRows(taskId);
  }
  function decorateLanguageRows(taskId){
    const data=last.get(taskId);
    if(!data||!data.ok || !document.getElementById("native-pipeline-panel") ||
       document.getElementById("native-pipeline-panel").dataset.nativeTask!==taskId)return;
    const byCode=Object.fromEntries((data.languages||[]).map(x=>[x.lang,x]));
    document.querySelectorAll(".language-plan-row").forEach(row=>{
      const item=byCode[row.dataset.langPlan];
      if(!item)return;
      const doc=row.querySelector('[data-lang-delivery="doc"]');
      const audio=row.querySelector('[data-lang-delivery="audio"]');
      if(doc){
        doc.replaceChildren();
        doc.appendChild(document.createTextNode(item.lang==="en"?"英文人工定稿":
          "Sheets "+item.translation_count+"/"+item.translation_total+
          "｜"+qaText(item)+" "));
        for(const [url,label] of [
          [item.verified_manuscript_url,"已驗收配音文稿 JSON"],
          [item.draft_text_url,"草稿 TXT"],
          [item.draft_file_url,"草稿 JSON"],
          [item.qa_report_url,"QA 報告"]
        ]){
          if(!url)continue;
          const link=document.createElement("a");
          link.href=url;link.target="_blank";link.rel="noopener noreferrer";
          link.textContent=label+(url!==item.verified_manuscript_url && item.qa_state!=="approved_risk_based"?"（未驗收）":"");
          doc.appendChild(link);
        }
      }
      if(audio){
        audio.replaceChildren();
        if(item.audio_url && item.audio_state==="done"){
          const a=document.createElement("a");
          a.href=item.audio_url;a.target="_blank";a.rel="noopener noreferrer";
          a.textContent=item.lang!=="en" && item.qa_state!=="approved_risk_based"?
            "MP3（QA 未通過，僅供預覽）":"正式 MP3（已核對版本）";
          audio.appendChild(a);
        }else if(item.preview_audio_url){
          const link=document.createElement("a");
          link.href=item.preview_audio_url;link.target="_blank";
          link.rel="noopener noreferrer";
          link.textContent=item.preview_audio_label||"試聽 MP3（未驗收）";
          audio.appendChild(link);
        }else audio.textContent=audioText(item);
        if(item.classroom_copy_url){
          const classroomLink=document.createElement("a");
          classroomLink.href=item.classroom_copy_url;
          classroomLink.target="_blank";classroomLink.rel="noopener noreferrer";
          classroomLink.textContent=item.classroom_copy_tier==="formal"?
            "課堂播放副本":"課堂試聽副本（待驗收）";
          audio.appendChild(classroomLink);
        }
        if(item.tts_source_url){
          const sourceLink=document.createElement("a");
          sourceLink.href=item.tts_source_url;
          sourceLink.target="_blank";sourceLink.rel="noopener noreferrer";
          sourceLink.textContent="TTS source JSON";
          audio.appendChild(sourceLink);
        }
      }
    });
  }
  function openManual(lang,segmentId){
    const panel=document.getElementById("native-pipeline-panel");
    const task=panel?.dataset.nativeTask;
    const info=last.get(task);
    const item=info?.languages?.find(x=>x.lang===lang);
    const segment=item?.review_items?.find(x=>Number(x.id)===Number(segmentId));
    if(!segment||!item.qa_revision)return;
    const proposed=root.prompt(
      "請對照英文及原譯文，填入確認後的完整 "+(LANG[lang]||lang)+" 翻譯。\n\n"+
      "英文："+segment.english+"\n原譯："+segment.translation+
      "\n\n若尚無法確認，請取消並保留待審。",
      segment.translation);
    if(proposed===null)return;
    const corrected=proposed.trim();
    if(corrected.length<4){
      root.alert("確認後的譯文不可為空，資料未送出。");return;
    }
    if(!root.confirm("確定以人工審稿結果取代第 "+segment.id+
      " 段譯文？版本會被記錄，必要時只重新配音受影響區塊。"))return;
    if(typeof submit!=="function" || !submit({
      action:"native_manual_review_save",task_id:task,lang:lang,
      segment_id:String(segment.id),corrected_text:corrected,
      revision_key:item.qa_revision})){
      root.alert("未連接中央控制中心，修改沒有送出。");
    }else{
      const note=document.getElementById("native-pipeline-blockers");
      if(note)note.textContent="人工確認已送出，請待中央寫入確認後重新整理狀態。";
    }
  }
  root.addEventListener("message",e=>{
    const data=e.data||{};
    if(data.source!=="soulkey-bridge")return;
    if(data.type==="native_pipeline_resume_result" && data.task_id){
      resuming.delete(data.task_id);
      refresh(data.task_id,true);
      draw(data.task_id);
      root.alert(data.ok?"中央本批已處理，已要求更新實際進度。":
        data.reason==="busy"?"中央目前忙碌，本次未執行；原有排程會繼續。":
        "中央未確認完成："+(data.reason||"未知原因"));
    }
    if(data.type==="native_pipeline_status" && data.task_id){
      last.set(data.task_id,data);
      // Detailed reads must not mark a separate stale overview snapshot fresh.
      if(!overviewData.has(data.task_id)){
        if(data.ok)overviewFresh.set(data.task_id,Date.now());
        else overviewFresh.delete(data.task_id);
      }
      draw(data.task_id);drawOverview();
    }
    if(data.type==="native_overview_status"&&data.task_id){
      if(!overviewTasks.some(t=>t.id===data.task_id))return;
      overviewData.set(data.task_id,data);
      if(data.ok)overviewFresh.set(data.task_id,Date.now());
      else overviewFresh.delete(data.task_id);
      if(overviewPending.has(data.task_id)){
        overviewPending.delete(data.task_id);
        root.clearTimeout(overviewTimers.get(data.task_id));overviewTimers.delete(data.task_id);
        nextOverview();
      }else drawOverview();
    }
    if(data.type==="native_recovery_result" && data.task_id && data.lang){
      recoveryPending.delete(data.task_id+"/"+data.lang);
      [last.get(data.task_id),overviewData.get(data.task_id)].forEach(previous=>{
        const item=previous?.languages?.find(x=>x.lang===data.lang);
        if(item&&data.job&&previous.source_revision===data.job.source_revision)item.recovery=data.job;
      });
      draw(data.task_id);drawOverview();
      root.alert(data.ok?"中央已確認："+(data.reason==="already_delivered"?"已正式交付，無須重做":data.reason==="already_registered"?"任務已登記，不重複派工":"已登記單檔補全，中央依版本接續"):
        "中央未登記："+(data.reason||"未知原因"));
      if(overviewTasks.some(t=>t.id===data.task_id))request?.({action:"native_overview_get",task_id:data.task_id});
      if(document.getElementById("native-pipeline-panel")?.dataset.nativeTask===data.task_id)refresh(data.task_id,true);
    }
    if(data.type==="period_latest" && data.ok){
      activePeriod=Number(data.period)||activePeriod;
      productionPeriod=Number(data.production_period)||0;drawOverview();
      const periodField=document.getElementById("period");
      if(periodField && (!periodField.value ||
           Number(periodField.value)<activePeriod))
        periodField.value=String(activePeriod);
      root.SOULKEY_NATIVE_LATEST_PERIOD=activePeriod;
    }
    if(data.type==="native_period_activation_result"){
      periodActivationPending=false;
      if(data.ok)productionPeriod=Number(data.production_period)||productionPeriod;
      drawOverview();
      root.alert(data.ok?"已設定當期自動執行範圍。舊期數不再自動處理。":"設定未確認："+(data.reason||"未知原因"));
      request?.({action:"period_latest"});
    }
    if(data.type==="native_manual_review_result"){
      root.alert(data.ok?
        "第 "+data.id+" 段已保存人工 QA 修正。配音會在排程中重新核對版本。":
        "人工修正未保存："+(data.error||"未知錯誤"));
      if(data.task_id)refresh(data.task_id,true);
    }
  });
  root.addEventListener("click",e=>{
    const target=e.target.closest?.("[data-native-refresh],[data-native-manual],[data-native-resume],[data-native-recover],#native-period-refresh,#native-period-activate");
    if(!target)return;
    if(target.id==="native-period-refresh"){refreshOverview();return;}
    if(target.id==="native-period-activate"){
      if(!overviewConnected||periodActivationPending||!productionPeriod||overviewPeriod<=productionPeriod)return;
      if(!root.confirm("將第"+overviewPeriod+"期設定為唯一自動執行期數？第"+productionPeriod+"期不再自動補件，既有成果保留。"))return;
      if(submit?.({action:"native_period_activate",period:overviewPeriod,expected_period:productionPeriod})){
        periodActivationPending=true;drawOverview();
        root.setTimeout(()=>{if(periodActivationPending){periodActivationPending=false;productionPeriod=0;drawOverview();request?.({action:"period_latest"});}},90000);
      }
      return;
    }
    if(target.hasAttribute("data-native-recover")){
      const [task,lang]=String(target.dataset.nativeRecover).split("/");
      registerRecovery(task,lang);return;
    }
    if(target.hasAttribute("data-native-resume")){
      const task=document.getElementById("native-pipeline-panel")?.dataset.nativeTask;
      const info=last.get(task);
      if(!task||resuming.has(task)||!info?.ok||!info.english_final_ready||info.can_publish)return;
      if(!submit?.({action:"native_pipeline_resume",task_id:task})){
        root.alert("中央尚未連線，沒有送出任何操作。");return;
      }
      resuming.add(task);draw(task);
      root.setTimeout(()=>{if(resuming.has(task)){
        refresh(task,true);
        const n=document.getElementById("native-pipeline-blockers");
        if(n && document.getElementById("native-pipeline-panel")?.dataset.nativeTask===task)
          n.textContent="未收到中央確認，請重新連線核對進度；不會自動重送。";
      }},360000);
      return;
    }
    if(target.hasAttribute("data-native-refresh")){
      const task=document.getElementById("native-pipeline-panel")?.dataset.nativeTask;
      if(task)refresh(task,true);
    }
    if(target.hasAttribute("data-native-manual")){
      const [lang,id]=String(target.dataset.nativeManual).split(":");
      openManual(lang,id);
    }
  });
  root.SoulKeyNativeUI={
    isNative,render,refresh,getStatus,decorateLanguageRows,renderOverview,
    connectionFailed(){overviewConnected=false;overviewFresh.clear();overviewQueue=[];overviewPending.clear();
      overviewTimers.forEach(timer=>root.clearTimeout(timer));overviewTimers.clear();overviewData.clear();drawOverview();const t=document.getElementById("native-pipeline-panel")?.dataset.nativeTask;if(t)draw(t);},
    requestPeriod(fn){request=fn||request;return !!request?.({action:"period_latest"});},
    get latestPeriod(){return activePeriod;},
    init(requestFn,submitFn){request=requestFn;submit=submitFn;}
  };
})(window);
