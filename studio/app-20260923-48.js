const cfg = window.SOULKEY_CONFIG || {};

const STORE = {
  tasks: "soulkey_studio_tasks_v2",
  terms: "soulkey_studio_terms_v1",
  gpu: "soulkey_studio_gpu_v1"
};

const BRIDGE_ENDPOINT_KEY = "soulkey_bridge_endpoint_v1";
const BRIDGE_SESSION_KEY = "soulkey_bridge_key_session_v1";
const BRIDGE_ENDPOINT = String(cfg.bridgeEndpoint || "").trim();
const STATUS_POLL_MS = 30000;
const REQUIRED_BRIDGE_PROTOCOL = 9;
let bridgeProtocolVersion = 0;
let bridgeDriveSourceEditor=false;
let bridgeCcSourceEditor=false;
let bridgeEnglishSourceChoice=false;
let bridgeCourseBundleSources=false;
const REVIEW_CACHE_BASE = String(cfg.reviewCacheBaseUrl || "https://raw.githubusercontent.com/staney41011/SoulKey/main/studio-review-cache").replace(/\/$/,"");
const ZH_RENDER_BATCH = 80;
let bridgeClientReady = false;
let bridgeAuthenticated = false; // true only after verified health AND central tasks are loaded
let youtubeCookiesConfigured = null;
let reviewYouTubePlayer = null;
let reviewYouTubeVideoId = "";
let reviewYouTubeReady = false;
let reviewYouTubePendingSeek = null;
let reviewYouTubeApiPromise = null;

window.addEventListener("error",event=>{
  const message=String(event?.message || "前端執行錯誤");
  const dashboardMessage=document.getElementById("dashboard-bridge-message");
  if(dashboardMessage){
    dashboardMessage.textContent="前端錯誤："+message;
  }
  const apiState=document.getElementById("api-state");
  if(apiState){
    apiState.textContent="前端錯誤";
    apiState.className="warn";
  }
});

const seedTerms = [
  ["前賢","道場稱謂","前嫌、前線、淺顯、請醒"],
  ["白陽期","宗教術語","白羊期、白楊期、白羊棋、白楊棋"],
  ["修道","宗教術語",""],
  ["辦道","宗教術語",""],
  ["修辦","宗教術語","修半、休辦"],
  ["學修講辦","宗教術語","學修講半"],
  ["開荒辦道","宗教術語","開荒半道"],
  ["金線傳承","宗教術語","經現傳承"],
  ["天恩師德","宗教術語","天師德"],
  ["仙佛慈悲","宗教術語","先佛慈悲"],
  ["老母慈悲","宗教術語",""],
  ["關法律主","仙佛／聖賢","關法律子"],
  ["扶圓補缺","宗教術語","胡園補缺"],
  ["一世修一世成","宗教術語","一試修一試成"],
  ["超生了死","宗教術語",""],
  ["渡化","宗教術語","杜化"]
].map((x,i)=>({
  id:"seed-"+i,
  name:x[0],
  category:x[1],
  aliases:x[2],
  description:"",
  en:"",
  status:"正式詞庫"
}));

const WORKFLOW_VERSION = 7;

const workflow = [
  {key:"zh", label:"中文定稿", short:"中文定稿", hint:"來源 → ASR → 品質驗證 → 人工定稿"},
  {key:"en-review", label:"英文定稿", short:"英定稿", hint:"依本堂設定取得英文稿，抓不到 CC 時暫停並提示"},
  {key:"multi", label:"各國語言翻譯", short:"多語", hint:"依選擇"},
  {key:"tts", label:"各國語言音檔", short:"音檔", hint:"依選擇"}
];

const YOUTUBE_CC_TARGETS = ["en","th","es","id","vi","hi","ta","ja","ko","km","bn","ne","lo","my","it","pt"];

function load(key, fallback){
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function save(key, value){ if(key!==STORE.tasks) localStorage.setItem(key, JSON.stringify(value)); }

const REVIEW_CACHE_PREFIX = "soulkey_review_cache_v1:";
const reviewRequestStartedAt = {};
const reviewCacheSeedRequested = new Set();
const englishCacheSeedRequested = new Set();

function reviewCacheKey(taskId,kind){
  return REVIEW_CACHE_PREFIX+String(taskId||"")+":"+String(kind||"");
}

function readReviewCache(taskId,kind){
  try{
    const raw=localStorage.getItem(reviewCacheKey(taskId,kind));
    if(!raw) return null;
    const data=JSON.parse(raw);
    if(!data || String(data.task_id||"")!==String(taskId) || String(data.kind||"")!==String(kind) || !Array.isArray(data.segments) || !data.segments.length) return null;
    return data;
  }catch(_){
    return null;
  }
}

function writeReviewCache(data){
  if(!data || !data.task_id || !data.kind || !Array.isArray(data.segments)) return;
  try{
    localStorage.setItem(
      reviewCacheKey(data.task_id,data.kind),
      JSON.stringify({
        task_id:data.task_id,
        kind:data.kind,
        segments:data.segments,
        load_ms:Number(data.load_ms||0),
        saved_at:Date.now()
      })
    );
  }catch(_){
    // localStorage 空間不足時只略過快取，不影響正式雲端流程。
  }
}

function setZhReviewLoadState(message,state="idle"){
  const el=document.getElementById("review-load-state");
  if(!el) return;
  el.className="badge";
  if(state==="ok") el.classList.add("complete");
  if(state==="error") el.classList.add("bridge-error");
  el.textContent=message;
}

function zhReviewHasCompleteCoverage(){
  const expected=Number(zhReviewTotal||0);
  const segments=currentZhReviewAll;
  if(!expected || !Array.isArray(segments) || segments.length!==expected)
    return false;
  const ids=new Set(segments.map(x=>Number(x.id)));
  return ids.size===expected &&
    segments.every((x,i)=>Number(x.id)===i &&
      Number.isFinite(Number(x.start)) &&
      Number(x.end)>=Number(x.start));
}

function setZhFinalizeEnabled(enabled){
  const btn=document.getElementById("finalize-zh");
  if(btn){btn.disabled=!enabled;if(enabled)btn.textContent="中文定稿";}
}

function reviewRequestKey(taskId,kind,chunkIndex=0){
  return String(taskId||"")+"|"+String(kind||"")+"|"+String(chunkIndex||0);
}

function startReviewTimer(taskId,kind,chunkIndex=0){
  reviewRequestStartedAt[reviewRequestKey(taskId,kind,chunkIndex)]=performance.now();
}

function reviewElapsedMs(taskId,kind,chunkIndex=0){
  const key=reviewRequestKey(taskId,kind,chunkIndex);
  const started=reviewRequestStartedAt[key];
  delete reviewRequestStartedAt[key];
  return started ? Math.max(0,performance.now()-started) : 0;
}

try{localStorage.removeItem(STORE.tasks);}catch(_){}
let tasks = []; // Never expose or edit browser-only lessons before central authentication.
// Local browser drafts cannot launch cloud workers until centrally confirmed.
let confirmedRemoteTaskIds = new Set();
// Do not promote cached entries to the official list. Leave pre-upgrade
// unsynced notes intact and visible for explicit submission only.
const previousTerms=load(STORE.terms,[]);
const oldTermNotes=Array.isArray(previousTerms)?previousTerms.filter(t=>t&&t.name&&
  /^(?:term-|learned-)/.test(String(t.id||""))):[];
let terms=[];
let centralTermsLoaded=false;
let centralTermCandidates=[];
let selectedTermCandidateId="";
let selectedTermEdit=null;
let centralTermCandidateError="";
const pendingTerms=new Map();
let glossarySeq=0;
const LANGUAGE_DEFAULT_AUDIO_CODES = Object.freeze(["en","es","id","km","vi","th"]);
const LANGUAGE_DISPLAY_ORDER = Object.freeze(["en","es","id","km","vi","th",
  "ja","ko","ta","hi","bn","ne","lo","my","it","pt"]);
function orderedLanguageSettings_(items){
  const rank=Object.fromEntries(LANGUAGE_DISPLAY_ORDER.map((code,index)=>[code,index]));
  return items.slice().sort((a,b)=>
    (rank[a.code]??999)-(rank[b.code]??999));
}
let languageSettings = orderedLanguageSettings_([
  {code:"en",name:"English",can_ai_translate:false,can_tts:true},
  {code:"es",name:"Español",can_ai_translate:true,can_tts:true},
  {code:"id",name:"Bahasa Indonesia",can_ai_translate:true,can_tts:true},
  {code:"km",name:"ភាសាខ្មែរ",can_ai_translate:true,can_tts:true},
  {code:"vi",name:"Tiếng Việt",can_ai_translate:true,can_tts:true},
  {code:"th",name:"ภาษาไทย",can_ai_translate:true,can_tts:true},
  {code:"ja",name:"日本語",can_ai_translate:true,can_tts:true},
  {code:"ko",name:"한국어",can_ai_translate:true,can_tts:true},
  {code:"ta",name:"தமிழ்",can_ai_translate:true,can_tts:true},
  {code:"hi",name:"हिन्दी",can_ai_translate:true,can_tts:true},
  {code:"bn",name:"বাংলা",can_ai_translate:true,can_tts:true},
  {code:"ne",name:"नेपाली",can_ai_translate:true,can_tts:true},
  {code:"lo",name:"ພາສາລາວ",can_ai_translate:true,can_tts:true},
  {code:"my",name:"မြန်မာဘာသာ",can_ai_translate:true,can_tts:true},
  {code:"it",name:"Italiano",can_ai_translate:true,can_tts:true},
  {code:"pt",name:"Português (Brasil)",can_ai_translate:true,can_tts:true}
]);
let selectedTaskId = null;
let selectedPeriod = null;
let currentZhReview = [];
let currentZhReviewAll = [];
let zhFreshSegments = [];
let zhReviewLoading = false;
let zhReviewCachedPreview = false;
let zhReviewTotal = 0;
let zhLoadGeneration=0;
let zhDriveLoad=null;
function zhLoadCurrent(taskId,generation){
  return currentView==="review" && String(selectedTaskId)===String(taskId) && generation===zhLoadGeneration;
}
function newZhDriveLoad(taskId,generation){
  return {taskId:String(taskId),generation,next:0,total:null,count:null,revision:null,rows:[],complete:false};
}
function acceptZhDriveChunk(session,data){
  const i=Number(data.chunk_index),total=Number(data.total_segments),count=Number(data.chunk_count);
  if(!Number.isInteger(i)||i<0||!Number.isInteger(total)||total<1||
     !Number.isInteger(count)||count<1||i>=count)throw Error("分批資料格式不正確");
  if(i<session.next||session.complete)return false;
  if(i!==session.next)throw Error("分批資料順序不一致");
  const revision=String(data.review_revision||"");
  if(session.total===null){session.total=total;session.count=count;session.revision=revision;}
  if(total!==session.total||count!==session.count||revision!==session.revision)
    throw Error("逐字稿版本已變更");
  const rows=data.segments;
  if(!Array.isArray(rows)||!rows.length||rows.length+session.rows.length>total||
     !rows.every((r,j)=>Number(r.id)===session.rows.length+j &&
       Number.isFinite(Number(r.start))&&Number.isFinite(Number(r.end))&&Number(r.end)>=Number(r.start)))
    throw Error("逐字稿段落重複或缺漏");
  if(Boolean(data.has_more)!==(i+1<count)||(!data.has_more&&session.rows.length+rows.length!==total))
    throw Error("逐字稿分批數量不一致");
  session.rows.push(...rows);
  session.next++;
  session.complete=!data.has_more;
  return true;
}
function failZhLoad(message){
  zhReviewLoading=false;
  zhDriveLoad=null;
  setZhRefreshButtonState(false);
  setZhFinalizeEnabled(false);
  setZhReviewLoadState(message,"error");
}
let zhDirtySegmentIds = new Set();
let zhFinalizePending=null;
let zhFinalizeTimer=0;
function backupZhFinalDraft(taskId,segments){
  try{
    localStorage.setItem("soulkey:zh-final-recovery:"+taskId,JSON.stringify({
      task_id:taskId,saved_at:Date.now(),segments,dirty_ids:[...zhDirtySegmentIds]
    }));
  }catch(_){}
}
function resetZhFinalizeUi(taskId,message,ok){
  if(!zhFinalizePending || zhFinalizePending.taskId!==taskId)return;
  zhFinalizePending=null;
  window.clearTimeout(zhFinalizeTimer);
  if(currentView!=="review" || selectedTaskId!==taskId)return;
  const button=document.getElementById("finalize-zh");
  if(button)button.textContent=ok?"中文定稿已儲存":"中文定稿";
  setZhFinalizeEnabled(!ok && !zhReviewLoading && zhReviewHasCompleteCoverage());
  setZhReviewLoadState(message,ok?"ok":"error");
}

let zhVisibleCount = ZH_RENDER_BATCH;
let zhActiveFilter = "all";
let zhGithubSaveInFlight = false;
let zhGithubSaveQueued = false;
let zhGithubRevision = 0;
let zhGithubLastSavedRevision = 0;
let zhGithubSaveRevisionInFlight = 0;
let currentVernacularReview = [];
let currentEnglishReview = [];
let englishReviewOwner = "";
let englishDraftSavePendingId = null;
const englishDraftSaveQueuedIds = new Set();
let englishDraftSavePendingIds = new Set();
const englishReviewDirtyIds = new Set();
const englishCloudOverridesByTask={};
let englishDraftSaveRequestId = "";
let englishDraftSaveWatchdog = null;
let englishDraftSavedSnapshot = null;
// Only acknowledgements from Drive-backed saves may enter this local cache.
const ENGLISH_DRIVE_ACK_PREFIX="soulkey_en_drive_ack:";
const ENGLISH_UNCONFIRMED_BACKUP_PREFIX="soulkey_en_unsaved_backup:";
let englishFinalizePendingTaskId = "";
let englishFinalizeSubmittedSegments = null;
let englishFinalizePriorFinishedAt = "";
let englishFinalizeWatchdog = null;
// A confirmed Drive acknowledgement applies to its own task only.
const englishFinalizedThisSession = new Set();
let currentView = "dashboard";
const viewHistory = [];
const youtubeCaptureFilesCache = {};
const youtubeCaptureFilesFetchedAt = {};
let youtubeCaptureFilesLoadingTask = "";
const courseFilesCache = {};
const courseFilesFetchedAt = {};
let courseFilesLoadingTask = "";
const ttsShareLinksCache = {};
const ttsShareLinksFetchedAt = {};
const ttsShareLinkErrors = {};
let ttsShareLoadingTask = "";
const ttsShareRequestIds = {};
let scheduleDraftPeriod = null;
let scheduleDraftOrder = [];



const titles = {
  dashboard:"任務總覽",
  "new-task":"建立任務",
  schedule:"課表管理",
  "task-detail":"課程任務",
  review:"人工中文定稿",
  "vernacular-review":"人工白話文定稿",
  "en-review":"英文定稿",
  glossary:"專有名詞庫",
  knowledge:"經典知識庫",
  "youtube-audio":"YouTube 抓取",
  system:"系統狀態"
};

function escapeHtml(s){
  return String(s ?? "").replace(/[&<>"']/g,m=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"
  }[m]));
}

function bridgeKeyValue(){
  return (
    document.getElementById("dashboard-bridge-key")?.value.trim() ||
    sessionStorage.getItem(BRIDGE_SESSION_KEY) ||
    ""
  );
}

function bridgeEndpointValue(){
  return BRIDGE_ENDPOINT;
}

function setDashboardBridgeState(message,state="idle"){
  const badge=document.getElementById("dashboard-bridge-state");
  const msg=document.getElementById("dashboard-bridge-message");
  if(msg) msg.textContent=message;
  if(!badge) return;

  badge.className="badge";
  if(state==="ok"){
    badge.classList.add("complete");
    badge.textContent="已連線";
  }else if(state==="working"){
    badge.textContent="同步中";
  }else if(state==="error"){
    badge.classList.add("bridge-error");
    badge.textContent="連線失敗";
  }else{
    badge.textContent="尚未連線";
  }
}

function syncStudioNow(){
  const key=bridgeKeyValue();
  if(!BRIDGE_ENDPOINT){
    setDashboardBridgeState("系統尚未設定 Apps Script URL。","error");
    return false;
  }
  if(!key){
    setDashboardBridgeState("請先輸入 Bridge Key。","idle");
    return false;
  }

  bridgeAuthenticated=false;clearCentralTerms();
  confirmedRemoteTaskIds=new Set();
  sessionStorage.setItem(BRIDGE_SESSION_KEY,key);
  setDashboardBridgeState("正在驗證控制中心，再讀取正式課程…","working");
  // A single health probe first. Previously 3 JSONP calls plus iframe
  // duplicated tasks/status/language requests and delayed the dashboard.
  requestStatusHealth();
  return true;
}

function updateBackButton(){
  const button=document.getElementById("back-button");
  if(!button) return;
  button.hidden=currentView==="dashboard";
}

function latestPeriodForNewTask(){
  const periods=availablePeriods();
  const central=Number(window.SoulKeyNativeUI?.latestPeriod||0);
  if(central && (periods.length===0 || central>periods[0]))return central;
  if(periods.length) return periods[0];

  const fallback=Number(selectedPeriod)||Number(document.getElementById("period")?.value)||1;
  return fallback>0 ? fallback : 1;
}

function applyLatestPeriodToNewTask(){
  const input=document.getElementById("period");
  if(!input) return;
  const latest=latestPeriodForNewTask();
  input.value=String(latest);
  updateTaskCodes();
  populateScheduleUrls();
}

function showView(name, options={}){
  if(name!=="dashboard" && !bridgeAuthenticated){
    setDashboardBridgeState("請先完成控制中心連線驗證，才能開啟課程或修改資料。","error");
    name="dashboard";
  }
  const {fromBack=false, replace=false}=options;
  if(!document.getElementById("view-"+name)) return;

  if(name!==currentView && !fromBack && !replace){
    viewHistory.push(currentView);
  }

  document.querySelectorAll(".view").forEach(x=>x.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach(
    x=>x.classList.toggle("active",x.dataset.view===name)
  );
  document.getElementById("view-"+name).classList.add("active");
  document.getElementById("view-title").textContent=titles[name]||"SoulKey Studio";
  currentView=name;
  updateBackButton();
  window.setTimeout(updateZhReviewVideoFloat,0);

  if(name==="new-task"){
    applyLatestPeriodToNewTask();
    resetDriveSourceEditor();
    refreshDriveSourceEditor();
  }
  if(name==="youtube-audio"){
    renderYoutubeAudioTasks();
  }

  window.scrollTo({top:0,behavior:"smooth"});
}

function goBack(){
  let target=viewHistory.pop();
  if(!target || target===currentView){
    target="dashboard";
  }
  showView(target,{fromBack:true});
}

document.querySelectorAll("[data-page-back]").forEach(
  button=>button.addEventListener("click",goBack)
);

document.querySelectorAll("[data-view]").forEach(
  b=>b.addEventListener("click",()=>showView(b.dataset.view))
);
document.querySelectorAll("[data-go]").forEach(
  b=>b.addEventListener("click",()=>showView(b.dataset.go))
);

function renderPipeline(){
  document.getElementById("pipeline").innerHTML=workflow.map((x,i)=>
    '<div class="step ready">'+
      '<span>STEP '+String(i+1).padStart(2,"0")+'</span>'+
      '<b>'+x.label+'</b>'+
      '<small>'+x.hint+'</small>'+
    '</div>'
  ).join("");
}

function normalizeTask(t){
  if(!Number.isInteger(t.completedStep)) t.completedStep=-1;

  let version=Number(t.workflowVersion || 1);

  // v2：英文翻譯後加入「English CC 定稿」。
  if(version < 2){
    if(t.completedStep >= 6) t.completedStep += 1;
    version=2;
  }

  // v3：AI 白話文後加入「人工白話文定稿」。
  if(version < 3){
    if(t.completedStep >= 5) t.completedStep += 1;
    version=3;
  }

  if(version < 4){
    version=4;
  }

  // v5：來源資訊 + ASR + AI 中文校稿 + 人工中文定稿，合併成「中文定稿」。
  if(version < 5){
    if(t.completedStep >= 3){
      t.completedStep = t.completedStep - 3;
    }else{
      t.completedStep = -1;
    }
    version=5;
  }

  // v6：暫時跳過「AI 白話文」與「人工白話文定稿」。
  // v5 index: zh=0, vernacular=1, vernacular-review=2, en=3, en-review=4, multi=5, tts=6
  // v6 index: zh=0, en=1, en-review=2, multi=3, tts=4
  if(version < 6){
    if(t.completedStep <= 0){
      t.completedStep = Math.max(-1,t.completedStep);
    }else if(t.completedStep <= 2){
      t.completedStep = 0;
    }else{
      t.completedStep = t.completedStep - 2;
    }
    version=6;
  }

  // v7：有 YouTube English CC 時，直接進English CC 定稿，不再跑 AI 英文翻譯。
  // v6 index: zh=0, en=1, en-review=2, multi=3, tts=4
  // v7 index: zh=0, en-review=1, multi=2, tts=3
  if(version < 7){
    if(t.completedStep <= 0){
      t.completedStep = Math.max(-1,t.completedStep);
    }else if(t.completedStep === 1){
      // 舊版只完成 AI 英文翻譯，仍需English CC 定稿。
      t.completedStep = 0;
    }else{
      t.completedStep = t.completedStep - 1;
    }
    version=7;
  }

  t.workflowVersion=version;
  if(t.completedStep >= workflow.length) t.completedStep=workflow.length-1;
  if(!t.status) t.status="等待執行";
  return t;
}

function remoteStageStatus(task, stageKey){
  if(!task || !task.remoteStages) return null;
  if(stageKey==="zh"&&Number(task.period)>=267&&task.zh_review==="完成"&&
     task.remoteStages.zh?.status==="needs_review")
    return {...task.remoteStages.zh,status:"done",progress:100,message:"已建立中文底稿"};
  if(task.remoteStages[stageKey]) return normalizeRemoteStatus(task.remoteStages[stageKey]);

  if(stageKey==="zh"){
    const stages=task.remoteStages;
    if(stages.review?.status==="done"){
      return {...stages.review,stage:"zh",status:"done",message:"人工中文定稿完成"};
    }
    if(stages.polish?.status==="done" || stages.polish?.status==="needs_review"){
      return {...(stages.polish||{}),stage:"zh",status:"needs_review",message:"AI 中文校稿完成，待人工中文定稿"};
    }

    // 中文定稿是 metadata → ASR → polish 的合併步驟。
    // 不可固定優先讀 ASR/error，否則舊失敗會蓋掉較新的重跑 queued/running。
    const candidates=["metadata","asr","polish"]
      .map(key=>stages[key] ? normalizeRemoteStatus({...stages[key],stage:"zh",_sourceStage:key}) : null)
      .filter(item=>item && ["queued","running","delayed","error","stale"].includes(item.status));

    if(candidates.length){
      const stamp=item=>{
        const raw=String(item.updated_at || item.started_at || item.finished_at || "");
        const parsed=Date.parse(raw.replace(" ","T"));
        return Number.isFinite(parsed) ? parsed : 0;
      };
      candidates.sort((a,b)=>stamp(b)-stamp(a));
      return candidates[0];
    }
  }

  return null;
}

function syncCompletedFromRemote(task){
  normalizeTask(task);

  // 若已完成的步驟後來被最新重跑結果標成 error / stale，
  // 必須退回該步驟前一關。否則 Studio 會誤以為 multi 已完成，
  // 直接跳去 TTS，造成舊翻譯檔反覆被使用。
  for(let i=0;i<workflow.length;i++){
    const remote=remoteStageStatus(task,workflow[i].key);
    if(
      remote &&
      (["error","stale"].includes(remote.status) ||
        (["multi","tts"].includes(workflow[i].key) && remote.status==="needs_review")) &&
      i<=task.completedStep
    ){
      task.completedStep=i-1;
      break;
    }
  }

  for(let i=0;i<workflow.length;i++){
    const remote=remoteStageStatus(task,workflow[i].key);
    if(remote && remote.status==="done" && i===task.completedStep+1){
      task.completedStep=i;
    }else if(i>task.completedStep+1){
      break;
    }
  }
  return task;
}

function nextStageFor(task){
  const t=syncCompletedFromRemote(task);
  const nextIndex=t.completedStep+1;
  return nextIndex<workflow.length ? workflow[nextIndex] : null;
}

function taskProgressHtml(task){
  const t=normalizeTask(task);
  return '<div class="task-progress">'+workflow.map((stage,i)=>{
    const state=i<=t.completedStep ? "done" : (i===t.completedStep+1 ? "current" : "");
    return '<span class="task-progress-step '+state+'" title="'+escapeHtml(stage.label)+'">'+
      '<i></i><small>'+escapeHtml(stage.short)+'</small>'+
    '</span>';
  }).join("")+'</div>';
}

function availablePeriods(){
  return [...new Set(tasks.map(t=>Number(t.period)).filter(Boolean))]
    .sort((a,b)=>b-a);
}

function renderPeriodSelector(){
  const select=document.getElementById("dashboard-period");
  if(!select) return;

  const periods=availablePeriods();
  if(!periods.length){
    select.innerHTML='<option value="">尚無期數</option>';
    select.disabled=true;
    selectedPeriod=null;
    return;
  }

  select.disabled=false;
  if(!selectedPeriod || !periods.includes(Number(selectedPeriod))){
    selectedPeriod=periods[0];
  }

  select.innerHTML=periods.map(p=>
    '<option value="'+p+'" '+(Number(selectedPeriod)===p?"selected":"")+'>第 '+p+' 期</option>'
  ).join("");
}

function tasksForSelectedPeriod(){
  if(!selectedPeriod) return [];
  return tasks.filter(t=>Number(t.period)===Number(selectedPeriod));
}

function normalizeRemoteStatus(item){
  if(!item) return null;
  const copy={...item};
  if(["queued","running"].includes(copy.status) && copy.updated_at){
    const ts=Date.parse(String(copy.updated_at).replace(" ","T"));
    if(Number.isFinite(ts) && Date.now()-ts > 30*60*1000){
      // A stale timestamp is NOT proof of an upstream data change.
      // Reserve "stale" for actual dependency invalidation from backend.
      copy.status="delayed";
      copy.message=(copy.message ? copy.message+"；" : "")+"超過30分鐘未更新，請先查看 GitHub Actions，勿重複送出";
    }
  }
  return copy;
}

function remoteStatusText(status){
  const map={
    pending:"等待執行",
    queued:"等待雲端工作佇列",
    running:"雲端處理中",
    needs_review:"待人工確認",
    done:"完成",
    error:"執行失敗",
    stale:"上游資料已失效，需檢查",
    delayed:"長時間未回報，需核對雲端工作狀態"
  };
  return map[status] || status || "";
}

// Worker progress values (1/95/100) are lifecycle markers, not measured
// audio coverage. Only native verified counts may be presented as percentages.
function measuredEnglishDraftProgress(item){
  const match=String(item?.message||"").match(/^英文草稿已儲存 (\d+)\/(\d+) 段；模型=([^；]+)；尚待人工定稿$/);
  if(!match)return "";
  const n=Number(match[1]),total=Number(match[2]);
  if(!Number.isSafeInteger(n)||!Number.isSafeInteger(total)||total<1||n<0||n>total)return "";
  return "英文草稿 "+n+"/"+total+" 段（"+Math.floor(n/total*100)+"%）・"+match[3]+(n===total?"；正在完成交付":"");
}
function remoteStageDisplay(item){
  if(!item)return "尚未取得中央進度";
  const reason=remoteErrorReason(item);
  const message=String(item.message||"").trim();
  if(item.status==="error"&&/source_video_metadata_mismatch|verified_video_duration_unavailable|invalid_source_video_id/i.test(reason+" "+message))
    return "影片來源驗證失敗";
  if(item.status==="needs_review")return "待人工確認（非正式完成）";
  if(item.status==="running")return measuredEnglishDraftProgress(item)||"雲端處理中（無實測百分比）";
  if(item.status==="queued")return "已排隊，尚未確認開始";
  return remoteStatusText(item.status);
}
function remoteErrorReason(item){
  if(!item || String(item.status||"")!=="error") return "";
  return String(
    item.root_error_message ||
    item.error_message ||
    item.message ||
    ""
  ).trim();
}

function activeRemoteStatus(task){
  for(const stage of workflow){
    const item=remoteStageStatus(task,stage.key);
    if(!item) continue;
    if(["queued","running","delayed","needs_review","error","stale"].includes(item.status)){
      return item;
    }
  }
  return null;
}

function mergeRemoteTasks(remoteTasks){
  if(!Array.isArray(remoteTasks)) return;
  confirmedRemoteTaskIds = new Set(remoteTasks.map(t=>String(t.id||"")));

  const localTasks=tasks.filter(t=>confirmedRemoteTaskIds.has(String(t.id)));
  const localById=Object.fromEntries(localTasks.map(t=>[t.id,t]));
  const localByUid=Object.fromEntries(localTasks
    .filter(t=>String(t.course_uid||"").trim())
    .map(t=>[String(t.course_uid),t]));
  const merged=remoteTasks.map(remote=>{
    // SKC is immutable. Reusing an old Pxxx-Lxx for a different course
    // must NEVER borrow the previous course's local drafts or stage cache.
    const stableUid=String(remote.course_uid||"").trim();
    const local=stableUid
      ? (localByUid[stableUid] || {})
      : (localById[remote.id] || {});
    const task={
      ...local,
      ...remote,
      id:remote.id,
      workflowVersion:local.workflowVersion || WORKFLOW_VERSION,
      completedStep:Number.isInteger(local.completedStep) ? local.completedStep : -1,
      languagePlan:Array.isArray(local.languagePlan) ? local.languagePlan : []
    };
    normalizeTask(task);
    return task;
  });

  // Central control sheet is authoritative. Browser-only drafts never
  // reappear as actionable lessons and can never be reuploaded implicitly.
  tasks=merged;
  if(!selectedPeriod && tasks.length){
    selectedPeriod=Math.max(...tasks.map(x=>Number(x.period)||0));
  }
  save(STORE.tasks,tasks);
  renderTasks();
}

function requestTasksFromControlCenter(){
  const sent=bridgeProtocolVersion>=REQUIRED_BRIDGE_PROTOCOL
    ? jsonpBridgeRequest({action:"tasks_get"}) : false;
  if(!sent){
    const el=document.getElementById("task-list");
    const select=document.getElementById("dashboard-period");
    if(el){
      el.innerHTML='<div class="empty">尚未連線中央控制中心。請在上方輸入 Bridge Key；Google Sheet 原本任務不會消失。</div>';
    }
    if(select){
      select.innerHTML='<option value="">等待控制中心</option>';
      select.disabled=true;
    }
    if(!bridgeKeyValue()){
      document.getElementById("stat-tasks").textContent="—";
    }
  }
  return sent;
}

function githubReviewUrl(taskId,kind="zh"){
  const file=kind==="en"?"en.json":"zh.json";
  return REVIEW_CACHE_BASE+"/"+encodeURIComponent(String(taskId||""))+"/"+file+"?_="+Date.now();
}

// Same-origin GitHub Pages static JSON normally beats a cross-domain raw
// GitHub handshake. Race both sources, because Pages can deploy a few seconds
// after the GitHub branch update. No Drive/Apps Script round trip is needed.
const fastReviewRequests=new Map();
function fastReviewUrl(taskId,kind="zh"){
  const file=kind==="en"?"en.json":"zh.json";
  return new URL(
    "../studio-review-cache/"+encodeURIComponent(String(taskId||""))+"/"+file+
    "?_="+Date.now(),window.location.href
  ).toString();
}
function invalidateReviewFetch(taskId,kind){
  fastReviewRequests.delete(String(taskId)+"|"+String(kind));
}
function fetchReviewPayload(taskId,kind="zh",options={}){
  const key=String(taskId)+"|"+String(kind);
  const cached=fastReviewRequests.get(key);
  if(!options.force && cached && Date.now()-cached.created<12000){
    return cached.promise;
  }
  const paths=[fastReviewUrl(taskId,kind),githubReviewUrl(taskId,kind)];
  const promises=paths.map(async url=>{
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch(url,{
        cache:"no-store",signal:controller.signal,
        headers:{"Accept":"application/json"}
      });
      if(!response.ok) throw new Error("HTTP "+response.status);
      const payload=await response.json();
      if(!Array.isArray(payload?.segments) ||
         (payload.task_id && String(payload.task_id)!==String(taskId))){
        throw new Error("課程快取不完整");
      }
      return payload;
    }finally{window.clearTimeout(timer);}
  });
  const promise=Promise.any(promises);
  fastReviewRequests.set(key,{created:Date.now(),promise});
  promise.catch(()=>{
    // A missing cache may be published after Chinese Final; a second
    // attempt must not be stuck on a cached 404.
    if(fastReviewRequests.get(key)?.promise===promise){
      fastReviewRequests.delete(key);
    }
  });
  return promise;
}
function prefetchReviewPayloads(taskId){
  if(!taskId||studioDriveReview(taskId)) return;
  fetchReviewPayload(taskId,"zh").catch(()=>{});
  fetchReviewPayload(taskId,"en").catch(()=>{});
}


function youtubeVideoIdFromUrl(url){
  try{
    const u=new URL(String(url||""));
    if(u.hostname==="youtu.be") return u.pathname.replace(/^\//,"").split("/")[0];
    if(u.hostname.includes("youtube.com")){
      if(u.pathname==="/watch") return u.searchParams.get("v")||"";
      const parts=u.pathname.split("/").filter(Boolean);
      if(["embed","shorts","live"].includes(parts[0])) return parts[1]||"";
    }
  }catch(_){}
  const m=String(url||"").match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : "";
}

function loadYouTubeIframeApi(){
  if(window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if(reviewYouTubeApiPromise) return reviewYouTubeApiPromise;

  reviewYouTubeApiPromise=new Promise((resolve,reject)=>{
    const prior=window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady=()=>{
      try{ if(typeof prior==="function") prior(); }catch(_){}
      resolve(window.YT);
    };

    if(document.querySelector('script[data-soulkey-youtube-api="1"]')){
      let tries=0;
      const timer=window.setInterval(()=>{
        tries++;
        if(window.YT && window.YT.Player){
          window.clearInterval(timer);
          resolve(window.YT);
        }else if(tries>100){
          window.clearInterval(timer);
          reject(new Error("YouTube Player API 載入逾時"));
        }
      },100);
      return;
    }

    const script=document.createElement("script");
    script.src="https://www.youtube.com/iframe_api";
    script.async=true;
    script.dataset.soulkeyYoutubeApi="1";
    script.onerror=()=>reject(new Error("YouTube Player API 載入失敗"));
    document.head.appendChild(script);
  });

  return reviewYouTubeApiPromise;
}

async function mountReviewYouTubePlayer(task){
  const host=document.getElementById("youtube-review-player");
  const state=document.getElementById("youtube-review-state");
  if(!host) return;

  const videoId=youtubeVideoIdFromUrl(task?.url||"");
  reviewYouTubeVideoId=videoId;
  reviewYouTubeReady=false;
  reviewYouTubePendingSeek=null;

  if(!videoId){
    host.innerHTML='<div class="empty">無法辨識這堂課的 YouTube ID。</div>';
    if(state) state.textContent="YouTube 網址無法辨識";
    return;
  }

  if(state) state.textContent="載入 YouTube…";

  try{
    await loadYouTubeIframeApi();

    if(reviewYouTubePlayer && typeof reviewYouTubePlayer.destroy==="function"){
      try{ reviewYouTubePlayer.destroy(); }catch(_){}
    }

    host.innerHTML='<div id="youtube-review-player-inner"></div>';
    reviewYouTubePlayer=new YT.Player("youtube-review-player-inner",{
      width:"100%",
      height:"100%",
      videoId,
      playerVars:{
        playsinline:1,
        rel:0,
        modestbranding:1
      },
      events:{
        onReady:()=>{
          reviewYouTubeReady=true;
          if(state) state.textContent="YouTube 已就緒";
          if(reviewYouTubePendingSeek!==null){
            const sec=reviewYouTubePendingSeek;
            reviewYouTubePendingSeek=null;
            seekReviewYouTube(sec,true);
          }
        },
        onError:(event)=>{
          if(state) state.textContent="YouTube 播放器錯誤："+event.data;
        }
      }
    });
  }catch(err){
    if(state) state.textContent=String(err?.message||err);
    host.innerHTML='<div class="empty">YouTube 播放器載入失敗。</div>';
  }
}

function seekReviewYouTube(seconds,autoplay=true){
  const sec=Math.max(0,Number(seconds)||0);
  document.getElementById("current-time").textContent=formatClock(sec);

  if(!reviewYouTubeReady || !reviewYouTubePlayer){
    reviewYouTubePendingSeek=sec;
    return;
  }

  try{
    reviewYouTubePlayer.seekTo(sec,true);
    if(autoplay && typeof reviewYouTubePlayer.playVideo==="function"){
      reviewYouTubePlayer.playVideo();
    }
  }catch(_){
    reviewYouTubePendingSeek=sec;
  }
}

function formatClock(seconds){
  const total=Math.max(0,Math.floor(Number(seconds)||0));
  const h=String(Math.floor(total/3600)).padStart(2,"0");
  const m=String(Math.floor((total%3600)/60)).padStart(2,"0");
  const sec=String(total%60).padStart(2,"0");
  return h+":"+m+":"+sec;
}

function repairReviewTimings(items){
  const list=(Array.isArray(items)?items:[]).map(x=>({...x}));
  for(let i=0;i<list.length;i++){
    const cur=list[i];
    const next=list[i+1];
    const start=Number(cur.start||0);
    let end=Number(cur.end||0);
    if(
      next &&
      Number(next.start)>start &&
      (
        !Number.isFinite(end) ||
        end<start ||
        (end-start<2 && Number(next.start)-start>5)
      )
    ){
      end=Number(next.start);
    }
    cur.start=start;
    cur.end=Math.max(start,end||start);
    cur.time=formatClock(start);
  }
  return list;
}

function setZhRefreshButtonState(loading){
  const btn=document.getElementById("refresh-zh-review");
  if(!btn) return;
  btn.disabled=!!loading;
  btn.textContent=loading ? "重新抓取中…" : "重新抓取最新逐字稿";
}

async function loadZhReviewFromGithub(taskId,options={}){
  const retry=Number(options.retry||0);
  const generation=options.generation??++zhLoadGeneration;
  if(!zhLoadCurrent(taskId,generation))return;
  zhDriveLoad=null;
  const maxRetries=20;
  zhReviewLoading=true;
  setZhFinalizeEnabled(false);
  setZhRefreshButtonState(true);
  setZhReviewLoadState(
    retry ? "GitHub 快取同步中・重新讀取 "+retry+"/"+maxRetries : "GitHub 直讀中…",
    "working"
  );

  if(taskId==="P266-L03"||studioDriveReview(taskId)){
    setZhReviewLoadState("直接讀取 Google Drive 最新中文稿…","working");
    if(!requestReviewData(taskId,"zh",0,generation))failZhLoad("請先連線控制中心");
    return;
  }
  try{
    let data;
    try{
      data=await fetchReviewPayload(taskId,"zh");
      if(!zhLoadCurrent(taskId,generation))return;
    }catch(cacheError){
      if(!zhLoadCurrent(taskId,generation))return;
      if(!reviewCacheSeedRequested.has(String(taskId))){
        const seeded=submitBridgePost({
          action:"review_cache_seed",task_id:String(taskId||"")
        });
        if(seeded) reviewCacheSeedRequested.add(String(taskId));
      }
      setZhReviewLoadState("快取尚未就緒・改由 Google Drive 載入…","working");
      if(requestReviewData(taskId,"zh",0)) return;
      throw cacheError;
    }

    if(!zhLoadCurrent(taskId,generation))return;
    const currentById=new Map(
      currentZhReviewAll.map(x=>[Number(x.id),x])
    );
    const repairedSegments=repairReviewTimings(data.segments);
    const incoming=repairedSegments.map(x=>{
      const id=Number(x.id);
      if(zhDirtySegmentIds.has(id) && currentById.has(id)){
        const current=currentById.get(id);
        return {
          ...x,
          text:current.text,
          confirmed:current.confirmed===true,
          en_text:String(current.en_text||x.en_text||x.source_en||""),
          en_confirmed:current.en_confirmed===true
        };
      }
      return x;
    });

    zhFreshSegments=incoming.slice();
    zhReviewTotal=Number(data.total_segments||incoming.length);
    zhReviewCachedPreview=false;
    zhReviewLoading=false;
    setZhRefreshButtonState(false);
    currentZhReviewAll=incoming.slice();
    zhActiveFilter="all";
    zhVisibleCount=ZH_RENDER_BATCH;

    if(zhReviewHasCompleteCoverage())writeReviewCache({
      task_id:taskId,
      kind:"zh",
      segments:incoming,
      saved_at:Date.now()
    });
    document.querySelectorAll("[data-filter]").forEach(
      x=>x.classList.toggle("active",x.dataset.filter==="all")
    );
    renderSegments(incoming);
    const complete=zhReviewHasCompleteCoverage();
    setZhFinalizeEnabled(complete);
    setZhReviewLoadState(
      complete
        ? "GitHub 直讀完成・"+incoming.length+" 段"
        : "快取不完整："+incoming.length+"/"+zhReviewTotal+" 段；改由 Drive 補齊",
      complete ? "ok" : "error"
    );
    if(!complete) {
      // Do not allow a cache with missing IDs to be treated as a Final.
      if(requestReviewData(taskId,"zh",0)) {
        zhReviewLoading=true;
        setZhFinalizeEnabled(false);
      }
    }
  }catch(err){
    if(!zhLoadCurrent(taskId,generation))return;
    const isAbort=err && err.name==="AbortError";

    if(isAbort && retry<maxRetries){
      window.setTimeout(
        ()=>{if(zhLoadCurrent(taskId,generation))loadZhReviewFromGithub(taskId,{retry:retry+1,generation});},
        700
      );
      return;
    }

    zhReviewLoading=false;
    setZhRefreshButtonState(false);
    setZhFinalizeEnabled(false);
    const rawReason=String(err && err.message ? err.message : err);

    // GitHub read problems must never block review while the control center is
    // connected. Fall back to the original Drive-backed chunked loader.
    const fallback=requestReviewData(taskId,"zh",0);
    if(fallback){
      setZhReviewLoadState(
        isAbort
          ? "GitHub 讀取逾時・改由 Google Drive 直接載入…"
          : "GitHub 讀取失敗・改由 Google Drive 直接載入…",
        "working"
      );
      return;
    }

    const reason=isAbort
      ? "GitHub 讀取逾時"
      : (/load failed|failed to fetch/i.test(rawReason)
          ? "GitHub 連線被瀏覽器阻擋，且 Google Drive 備援未連線"
          : rawReason);
    setZhReviewLoadState(reason,"error");

    const el=document.getElementById("segment-list");
    if(el && !currentZhReviewAll.length){
      el.innerHTML=
        '<div class="empty">人工定稿資料讀取失敗：'+
        escapeHtml(reason)+
        '<br><br><button class="ghost" id="retry-github-review">重新讀取 GitHub</button></div>';
      document.getElementById("retry-github-review")?.addEventListener(
        "click",
        ()=>{
          reviewCacheSeedRequested.delete(String(taskId));
          loadZhReviewFromGithub(taskId,{retry:0});
        }
      );
    }
  }
}

function requestReviewData(taskId,kind,chunkIndex=0,generation=zhLoadGeneration){
  if(kind==="zh"){
    if(!zhLoadCurrent(taskId,generation))return false;
    if(chunkIndex===0){
      zhDriveLoad=newZhDriveLoad(taskId,generation);
      zhReviewLoading=true;
      setZhFinalizeEnabled(false);
      setZhRefreshButtonState(true);
    }else if(!zhDriveLoad||zhDriveLoad.generation!==generation||
      zhDriveLoad.next!==chunkIndex||zhDriveLoad.complete)return false;
  }
  startReviewTimer(taskId,kind,chunkIndex);
  return jsonpBridgeRequest({
    action:"review_load",task_id:taskId,kind,chunk_index:chunkIndex,
    ...(kind==="zh"?{client_review_generation:generation}:{})
  });
}
// Modern review links carry only the course id. The authenticated central
// snapshot must contain the course before a link can open the editor.
function studioDriveReview(taskId){
  return Number((/^P(\d+)-L\d+(?:-R\d+)?$/.exec(String(taskId||""))||[])[1])>=267;
}
let studioReviewOpened=false;
function openRegisteredReviewLink(){
  if(studioReviewOpened||!bridgeAuthenticated)return;
  const params=new URLSearchParams(window.location.search);
  const id=String(params.get("review")||"");
  if(!studioDriveReview(id))return;
  const t=tasks.find(x=>x.id===id);
  if(!t||!confirmedRemoteTaskIds.has(id))return;
  studioReviewOpened=true;
  selectedPeriod=Number(t.period);
  if(params.get("step")==="zh")openTaskReview(id);
  else openEnglishReview(id);
}
function quickReviewUrl(task,step=""){
  if(studioDriveReview(task?.id)){
    const dest=new URL("./",window.location.href);
    dest.searchParams.set("review",task.id);
    dest.searchParams.set("step",step==="en"?"en":"zh");
    return dest.toString();
  }
  const videoId=youtubeVideoIdFromUrl(task?.url||"");
  const url=new URL("./review.html",window.location.href);
  url.searchParams.set("task",String(task?.id||""));
  if(videoId) url.searchParams.set("video",videoId);
  if(step) url.searchParams.set("step",String(step));
  return url.toString();
}

function openQuickReview(taskId){
  if(studioDriveReview(taskId))return openEnglishReview(taskId);
  if(taskId==="P266-L03")return openTaskReview(taskId);
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;

  // Never re-seed on every open: the human editor may have an unsaved or
  // recently saved GitHub draft. Quick Review repairs only a proven missing
  // snapshot or an out-of-date published Final revision.
  const popup=window.open(quickReviewUrl(task),"_blank");
  if(popup){
    try{
      const key=bridgeKeyValue();
      if(key) popup.sessionStorage.setItem(BRIDGE_SESSION_KEY,key);
    }catch(_){}
  }
}

function renderTasks(){
  const el=document.getElementById("task-list");

  renderPeriodSelector();
  window.SoulKeyNativeUI?.renderOverview(tasksForSelectedPeriod().filter(t=>confirmedRemoteTaskIds.has(String(t.id))),
    bridgeAuthenticated,{request:jsonpBridgeRequest,submit:submitBridgePost});

  if(!bridgeAuthenticated){
    el.innerHTML='<div class="empty">請先連線控制中心並完成驗證；未連線時禁止建立或修改課程。</div>';
  }else if(!tasks.length){
    el.innerHTML='<div class="empty">中央控制表尚無任務。連線後可在「建立任務」新增課程。</div>';
  }else if(!tasksForSelectedPeriod().length){
    el.innerHTML='<div class="empty">這一期目前沒有課程任務。</div>';
  }else{
    const sorted=tasksForSelectedPeriod().filter(t=>confirmedRemoteTaskIds.has(String(t.id))).sort((a,b)=>{
      if(Number(b.period)!==Number(a.period)) return Number(b.period)-Number(a.period);
      return Number(String(a.lesson).replace(/\D/g,""))-Number(String(b.lesson).replace(/\D/g,""));
    });

    el.innerHTML=sorted.map(raw=>{
      const t=normalizeTask(raw);
      const next=nextStageFor(t);
      const complete=!next;
      const cloudConfirmed=confirmedRemoteTaskIds.has(t.id);
      const remoteActive=activeRemoteStatus(t);
      const nextRemote=next ? remoteStageStatus(t,next.key) : null;
      const enFailure=remoteStageStatus(t,"en");
      const failureReason=enFailure?.status==="error"&&(t.english_source==="youtube_cc"||enFailure.message?.includes("英文 CC"))
        &&remoteStageStatus(t,"en-review")?.status!=="done"
        ? "未取得英文 CC，已暫停。請開啟「英文校稿」重試，或自行選擇中文定稿翻譯英文。"
        : remoteErrorReason(remoteActive);
      return '<article class="course-task-row" data-open-task="'+escapeHtml(t.id)+'">'+
        '<div class="course-task-main">'+
          '<div class="course-task-title">'+
            '<span class="course-lesson">'+escapeHtml(t.lesson)+'</span>'+
            '<div><b>'+escapeHtml(t.title||t.id)+'</b>'+
            '<small>'+escapeHtml(t.course_uid||t.id)+'・第'+escapeHtml(t.period)+'期'+
            (t.english_source?"・"+englishSourceLabel(t.english_source):"")+'</small></div>'+
          '</div>'+
          '<div class="course-url" title="'+escapeHtml(t.url)+'">'+escapeHtml(t.url)+'</div>'+
        '</div>'+
        '<div class="course-task-flow">'+
          taskProgressHtml(t)+
          '<div class="course-stage-line">'+
            '<span class="badge '+(complete?"complete":"")+'">'+
              (complete?"全部完成":"下一步："+escapeHtml(next.label))+
            '</span>'+
            '<span class="muted">'+escapeHtml(
              remoteActive
                ? remoteStageDisplay(remoteActive)
                : (t.remoteUpdatedAt?"未查到進行中的中央工作":"尚未取得中央工作狀態")
            )+'</span>'+
          '</div>'+
          (failureReason
            ? '<div class="course-error-reason"><b>失敗原因</b><span>'+escapeHtml(failureReason)+'</span></div>'
            : '')+
        '</div>'+
        '<div class="course-task-actions">'+
          '<button class="ghost task-review-btn" data-review-task="'+escapeHtml(t.id)+'" '+
            (!(remoteStageStatus(t,"zh") && ["needs_review","done"].includes(remoteStageStatus(t,"zh").status)) ? "disabled" : "")+
            '>'+(studioDriveReview(t.id)?'檢視中文稿':'人工中文定稿')+'</button>'+
          '<button class="ghost task-quick-btn" data-quick-task="'+escapeHtml(t.id)+'" '+
            (!(remoteStageStatus(t,"zh") && ["needs_review","done"].includes(remoteStageStatus(t,"zh").status)) ? "disabled" : "")+
            '>'+(studioDriveReview(t.id)?'英文校稿':'快速流程')+'</button>'+
          '<button class="primary task-next-btn" data-next-task="'+escapeHtml(t.id)+'" '+
            (complete || !cloudConfirmed || (nextRemote && ["queued","running"].includes(nextRemote.status)) ? "disabled" : "")+'>'+
            (complete
              ? "已完成"
              : nextRemote && nextRemote.status==="running"
                ? "雲端處理中"
                : nextRemote && nextRemote.status==="queued"
                  ? "排隊中"
                  : nextRemote && nextRemote.status==="error"
                    ? "重新執行"
                    : (window.SoulKeyNativeUI?.isNative(t) &&
                       ["multi","tts"].includes(next?.key)?"查看／接續多語流程":"執行下一步"))+
          '</button>'+
          ''+
        '</div>'+
      '</article>';
    }).join("");

    document.querySelectorAll("[data-open-task]").forEach(row=>{
      row.addEventListener("click",e=>{
        if(e.target.closest("button")) return;
        openTaskDetail(row.dataset.openTask);
      });
    });

    document.querySelectorAll("[data-review-task]").forEach(btn=>{
      btn.addEventListener("click",e=>{
        e.stopPropagation();
        openTaskReview(btn.dataset.reviewTask);
      });
    });

    document.querySelectorAll("[data-quick-task]").forEach(btn=>{
      btn.addEventListener("click",e=>{
        e.stopPropagation();
        openQuickReview(btn.dataset.quickTask);
      });
    });

    document.querySelectorAll("[data-next-task]").forEach(btn=>{
      btn.addEventListener("click",e=>{
        e.stopPropagation();
        confirmNextStage(btn.dataset.nextTask);
      });
    });


  }

  document.getElementById("stat-tasks").textContent=tasks.length;
  document.getElementById("stat-terms").textContent=centralTermsLoaded?terms.length:"—";
  renderYoutubeAudioTasks();
  renderScheduleManager();
}

function scheduleSelectedTask(){
  const select=document.getElementById("schedule-task-select");
  if(!select) return null;
  return tasks.find(x=>String(x.id)===String(select.value)) || null;
}

function scheduleShortTitle(task){
  const raw=String(task?.title||task?.course_uid||task?.id||"未命名課程");
  return raw.split(/[|｜丨]/)[0].trim() || raw;
}

function tasksForSchedulePeriod(period){
  return tasks
    .filter(t=>Number(t.period)===Number(period))
    .slice()
    .sort((a,b)=>
      Number(String(a.lesson||"").replace(/\D/g,""))-
      Number(String(b.lesson||"").replace(/\D/g,""))
    );
}

function resetScheduleDraft(period){
  const current=tasksForSchedulePeriod(period);
  scheduleDraftPeriod=Number(period)||null;
  scheduleDraftOrder=current.map(t=>String(t.id));
  renderScheduleOrderDraft();
}

function renderScheduleOrderDraft(){
  const list=document.getElementById("schedule-order-list");
  const preview=document.getElementById("schedule-preview");
  if(!list) return;

  const period=Number(scheduleDraftPeriod)||0;
  const current=tasksForSchedulePeriod(period);
  const currentIds=current.map(t=>String(t.id));
  const validDraft=
    scheduleDraftOrder.length===currentIds.length &&
    scheduleDraftOrder.slice().sort().join("|")===currentIds.slice().sort().join("|");

  if(!validDraft){
    scheduleDraftOrder=currentIds.slice();
  }

  if(!current.length){
    list.innerHTML='<div class="empty">這一期目前沒有課程。</div>';
    if(preview) preview.textContent="沒有可排序的課程。";
    return;
  }

  const byId=new Map(tasks.map(t=>[String(t.id),t]));
  list.innerHTML=scheduleDraftOrder.map((id,index)=>{
    const t=byId.get(String(id))||{};
    const currentLesson=Number(String(t.lesson||"").replace(/\D/g,""))||0;
    const newLesson=index+1;
    const moved=currentLesson!==newLesson;

    return '<article class="course-task-row">'+
      '<div class="course-task-main">'+
        '<div class="course-task-title">'+
          '<span class="course-lesson">第'+newLesson+'堂</span>'+
          '<div><b>'+escapeHtml(scheduleShortTitle(t))+'</b>'+
          '<small>'+escapeHtml(t.course_uid||t.id||"")+
          (moved ? "・原 "+escapeHtml(t.lesson||"") : "・位置不變")+
          '</small></div>'+
        '</div>'+
      '</div>'+
      '<div class="course-task-actions">'+
        '<button class="ghost" type="button" data-schedule-up="'+index+'" '+
          (index===0?"disabled":"")+'>↑</button>'+
        '<button class="ghost" type="button" data-schedule-down="'+index+'" '+
          (index===scheduleDraftOrder.length-1?"disabled":"")+'>↓</button>'+
      '</div>'+
    '</article>';
  }).join("");

  document.querySelectorAll("[data-schedule-up]").forEach(btn=>{
    btn.addEventListener("click",()=>{
      moveScheduleDraft(Number(btn.dataset.scheduleUp),-1);
    });
  });
  document.querySelectorAll("[data-schedule-down]").forEach(btn=>{
    btn.addEventListener("click",()=>{
      moveScheduleDraft(Number(btn.dataset.scheduleDown),1);
    });
  });

  if(preview){
    const oldText=current.map(t=>scheduleShortTitle(t)).join(" → ");
    const newText=scheduleDraftOrder
      .map(id=>scheduleShortTitle(byId.get(String(id))))
      .join(" → ");
    preview.textContent=
      "目前："+oldText+"｜新順序："+newText+
      (currentIds.join("|")===scheduleDraftOrder.join("|")
        ? "｜尚未變更"
        : "｜按「套用新順序」才會真正更新");
  }
}

function moveScheduleDraft(index,delta){
  const target=index+delta;
  if(
    index<0 || target<0 ||
    index>=scheduleDraftOrder.length ||
    target>=scheduleDraftOrder.length
  ) return;

  const next=scheduleDraftOrder.slice();
  const tmp=next[index];
  next[index]=next[target];
  next[target]=tmp;
  scheduleDraftOrder=next;
  renderScheduleOrderDraft();
}

function renderScheduleManager(){
  const periodSelect=document.getElementById("schedule-period-select");
  const taskSelect=document.getElementById("schedule-task-select");
  const identityList=document.getElementById("schedule-course-list");
  if(!periodSelect || !taskSelect || !identityList) return;

  const periods=[...new Set(
    tasks.map(t=>Number(t.period)||0).filter(Boolean)
  )].sort((a,b)=>b-a);

  const priorPeriod=Number(periodSelect.value)||
    Number(scheduleDraftPeriod)||
    Number(selectedPeriod)||
    periods[0]||0;

  periodSelect.innerHTML=periods.length
    ? periods.map(p=>'<option value="'+p+'">第'+p+'期</option>').join("")
    : '<option value="">尚無期數</option>';

  if(periods.includes(priorPeriod)){
    periodSelect.value=String(priorPeriod);
  }
  const activePeriod=Number(periodSelect.value)||periods[0]||0;

  const activeIds=tasksForSchedulePeriod(activePeriod).map(t=>String(t.id));
  if(
    Number(scheduleDraftPeriod)!==activePeriod ||
    scheduleDraftOrder.slice().sort().join("|")!==activeIds.slice().sort().join("|")
  ){
    scheduleDraftPeriod=activePeriod;
    scheduleDraftOrder=activeIds.slice();
  }

  const sorted=tasks.slice().sort((a,b)=>{
    if(Number(a.period)!==Number(b.period)) return Number(b.period)-Number(a.period);
    return Number(String(a.lesson||"").replace(/\D/g,""))-
      Number(String(b.lesson||"").replace(/\D/g,""));
  });

  const previousTask=String(taskSelect.value||"");
  taskSelect.innerHTML=sorted.length
    ? sorted.map(t=>
        '<option value="'+escapeHtml(t.id)+'">'+
        escapeHtml("第"+t.period+"期 "+t.lesson+"｜"+scheduleShortTitle(t))+
        '</option>'
      ).join("")
    : '<option value="">尚無課程</option>';
  taskSelect.disabled=!sorted.length;
  if(previousTask && sorted.some(t=>String(t.id)===previousTask)){
    taskSelect.value=previousTask;
  }

  const selected=scheduleSelectedTask();
  const periodInput=document.getElementById("schedule-new-period");
  const lessonSelect=document.getElementById("schedule-new-lesson");
  if(selected){
    if(!periodInput.value) periodInput.value=String(selected.period||"");
    if(!lessonSelect.value) lessonSelect.value=String(
      Number(String(selected.lesson||"").replace(/\D/g,""))||1
    );
  }

  identityList.innerHTML=sorted.length ? sorted.map(t=>{
    const moved=Number(t.original_period)&&(
      Number(t.original_period)!==Number(t.period) ||
      String(t.original_lesson||"")!==String(t.lesson||"")
    );
    return '<article class="course-task-row">'+
      '<div class="course-task-main">'+
        '<div class="course-task-title">'+
          '<span class="course-lesson">'+escapeHtml(t.lesson||"—")+'</span>'+
          '<div><b>'+escapeHtml(scheduleShortTitle(t))+'</b>'+
          '<small>'+escapeHtml(t.course_uid||t.id)+'・第'+escapeHtml(t.period)+'期</small></div>'+
        '</div>'+
      '</div>'+
      '<div class="course-task-flow">'+
        '<span class="badge '+(moved?"":"complete")+'">'+
          escapeHtml(moved?"已調課":"原排程")+
        '</span>'+
      '</div>'+
    '</article>';
  }).join("") : '<div class="empty">尚無課程。</div>';

  renderScheduleOrderDraft();
  updateAdvancedSchedulePreview();
}

function updateAdvancedSchedulePreview(){
  const task=scheduleSelectedTask();
  const preview=document.getElementById("schedule-advanced-preview");
  if(!preview) return;
  if(!task){
    preview.textContent="尚未選擇課程。";
    return;
  }

  const newPeriod=Number(document.getElementById("schedule-new-period")?.value)||0;
  const newLesson=Number(document.getElementById("schedule-new-lesson")?.value)||0;
  if(!newPeriod || !newLesson){
    preview.textContent="請選擇新的期數與堂次。";
    return;
  }

  const occupant=tasks.find(t=>
    String(t.id)!==String(task.id) &&
    Number(t.period)===newPeriod &&
    Number(String(t.lesson||"").replace(/\D/g,""))===newLesson
  );

  preview.textContent=
    scheduleShortTitle(task)+"｜目前：第"+task.period+"期 "+task.lesson+
    " → 新位置：第"+newPeriod+"期 第"+newLesson+"堂"+
    (occupant
      ? "；目的位置已有「"+scheduleShortTitle(occupant)+"」，會交換兩堂。"
      : "；目的位置目前沒有課程。");
}

function applyPeriodReorder(){
  const status=document.getElementById("schedule-status");
  const state=document.getElementById("schedule-state");
  const button=document.getElementById("schedule-apply-order");
  const period=Number(scheduleDraftPeriod)||0;

  if(!period || !scheduleDraftOrder.length){
    if(status) status.textContent="這一期沒有可排序的課程。";
    return;
  }
  if(bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    if(status) status.textContent=
      "Apps Script 控制中心版本過舊，目前 v"+bridgeProtocolVersion+
      "，需要 v"+REQUIRED_BRIDGE_PROTOCOL+"。";
    return;
  }

  const current=tasksForSchedulePeriod(period).map(t=>String(t.id));
  if(current.join("|")===scheduleDraftOrder.join("|")){
    if(status) status.textContent="順序沒有變更，不需要送出。";
    return;
  }

  const sent=submitBridgePost({
    action:"period_reorder",
    period:String(period),
    ordered_task_ids:scheduleDraftOrder.join(",")
  });
  if(!sent){
    if(status) status.textContent="排序工作未送出，請重新連線控制中心。";
    return;
  }

  if(button) button.disabled=true;
  if(state){
    state.textContent="排序中";
    state.className="badge";
  }
  if(status){
    status.textContent=
      "正在一次更新第"+period+"期課表與 Drive 資料夾；不會逐堂交換。";
  }
}

function applyScheduleChange(){
  const task=scheduleSelectedTask();
  const status=document.getElementById("schedule-status");
  const state=document.getElementById("schedule-state");
  const button=document.getElementById("schedule-apply");

  if(!task){
    if(status) status.textContent="請先選擇課程。";
    return;
  }
  if(bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    if(status) status.textContent=
      "Apps Script 控制中心版本過舊，目前 v"+bridgeProtocolVersion+
      "，需要 v"+REQUIRED_BRIDGE_PROTOCOL+"。";
    return;
  }

  const newPeriod=Number(document.getElementById("schedule-new-period")?.value)||0;
  const newLesson=Number(document.getElementById("schedule-new-lesson")?.value)||0;
  if(!newPeriod || !newLesson){
    if(status) status.textContent="請填入新的期數與堂次。";
    return;
  }

  const sent=submitBridgePost({
    action:"task_reschedule",
    task_id:task.id,
    new_period:String(newPeriod),
    new_lesson:String(newLesson)
  });
  if(!sent){
    if(status) status.textContent="調課工作未送出，請重新連線控制中心。";
    return;
  }

  if(button) button.disabled=true;
  if(state){
    state.textContent="調整中";
    state.className="badge";
  }
  if(status) status.textContent="正在執行進階單堂調課…";
}

function youtubeAudioSelectedTask(){
  const select=document.getElementById("youtube-audio-task");
  if(!select) return null;
  return tasks.find(x=>String(x.id)===String(select.value)) || null;
}

function youtubeCaptureSelectedPeriod(){
  return Number(document.getElementById("youtube-capture-period")?.value)||null;
}

function formatCaptureFileSize(bytes){
  const value=Number(bytes||0);
  if(!value) return "";
  if(value>=1024*1024) return (value/(1024*1024)).toFixed(value>=10*1024*1024?0:1)+" MB";
  if(value>=1024) return Math.round(value/1024)+" KB";
  return value+" B";
}

function ccCompletedLanguageCodes(files){
  const found=new Set();
  (Array.isArray(files)?files:[]).forEach(file=>{
    const raw=String(file?.name||"");
    const match=raw.match(/youtube\.([^.]+)\.transcript\.txt$/i);
    if(!match) return;
    const code=String(match[1]||"").toLowerCase().replace("_","-");
    const base=code.split("-",1)[0];
    if(YOUTUBE_CC_TARGETS.includes(code)) found.add(code);
    else if(YOUTUBE_CC_TARGETS.includes(base)) found.add(base);
  });
  return [...found];
}

function captureStateInfo(task,kind,files){
  const list=Array.isArray(files)?files:[];
  const remote=task?.remoteStages?.[kind==="cc" ? "cc" : "youtube-audio"] || null;
  const status=String(remote?.status||"").toLowerCase();
  const message=String(remote?.message||remote?.error_message||"").trim();
  const ccDone=kind==="cc" ? ccCompletedLanguageCodes(list).length : 0;
  const ccTotal=YOUTUBE_CC_TARGETS.length;
  const ccDetail=ccDone
    ? ccDone+"/"+ccTotal+" 語已有可閱讀的純逐字稿。"
    : "尚未找到可閱讀的外語 CC 純逐字稿。";

  if(status==="running" || status==="queued"){
    return {key:"working",label:"執行中",detail:message || "Kaggle 正在處理這項抓取工作。"};
  }
  if(status==="done"){
    if(message.includes("NO_YOUTUBE_CC")){
      return {
        key:"idle",
        label:"無可用 CC",
        detail:"YouTube 沒有提供字幕軌；請改用中文 ASR，外語由 SoulKey 翻譯流程產生。"
      };
    }
    const match=message.match(/(\d+)\/(\d+)\s*語言完成/);
    const messagePartial=match && Number(match[1])<Number(match[2]);
    const filePartial=kind==="cc" && ccDone>0 && ccDone<ccTotal;
    const partial=!!(messagePartial || filePartial);
    return {
      key:partial ? "partial" : "complete",
      label:partial ? "部分完成" : "已抓取完成",
      detail:message || (
        kind==="cc"
          ? (ccDone===ccTotal ? ccTotal+"/"+ccTotal+" 語純逐字稿已齊全。" : ccDetail)
          : list.length
            ? "雲端目前有 "+list.length+" 個音檔。"
            : "工作已完成，正在同步雲端檔案。"
      )
    };
  }
  if(status==="error"){
    if(kind==="cc" && ccDone){
      return {
        key:"partial",
        label:"部分完成",
        detail:ccDetail+(message ? "｜最近一次錯誤："+message : "")
      };
    }
    if(list.length){
      return {
        key:"partial",
        label:"部分檔案已存在",
        detail:"最近一次執行失敗，但 Drive 已有 "+list.length+" 個檔案。"+(message ? "｜"+message : "")
      };
    }
    return {key:"error",label:"執行失敗",detail:message || "最近一次抓取工作失敗。"};
  }
  if(status==="stale"){
    if(kind==="cc" && ccDone){
      return {key:"partial",label:"部分完成",detail:ccDetail+"｜目前結果需要重新確認。"};
    }
    return {
      key:list.length ? "partial" : "error",
      label:list.length ? "部分檔案已存在" : "需重新執行",
      detail:message || "目前結果已標記為過期。"
    };
  }
  if(kind==="cc"){
    if(ccDone===ccTotal){
      return {key:"complete",label:"已抓取完成",detail:ccTotal+"/"+ccTotal+" 語純逐字稿已齊全。"};
    }
    if(ccDone>0){
      return {key:"partial",label:"部分完成",detail:ccDetail};
    }
    if(list.length){
      return {
        key:"partial",
        label:"處理中資料已存在",
        detail:"Drive 已有 CC 處理檔，但尚未找到可閱讀的純逐字稿。"
      };
    }
  }
  if(list.length){
    return {key:"complete",label:"已抓取完成",detail:"Drive 已找到 "+list.length+" 個音檔。"};
  }
  return {key:"idle",label:"未執行",detail:"尚未找到執行紀錄或雲端檔案。"};
}

function setCaptureState(kind,info){
  const label=document.getElementById(kind==="cc" ? "youtube-cc-state-label" : "youtube-audio-state-label");
  const detail=document.getElementById(kind==="cc" ? "youtube-cc-state-detail" : "youtube-audio-state-detail");
  if(label){
    label.className="capture-state state-"+String(info.key||"idle");
    label.textContent=info.label||"未執行";
  }
  if(detail) detail.textContent=info.detail||"";
}

function visibleYoutubeCaptureFiles(kind,files){
  const list=Array.isArray(files)?files:[];
  return list.filter(file=>{
    const raw=String(file?.name||"");
    const display=String(file?.display_name||raw);

    // General users do not need implementation files in the Studio list.
    if(/\.json$/i.test(raw) || /\.json$/i.test(display)) return false;
    if(/\.srt$/i.test(raw) || /\.srt$/i.test(display)) return false;

    if(kind==="cc"){
      // CC list exposes only the pure transcript. Keep JSON / timeline TXT /
      // SRT on Drive for downstream processing but hide them from Studio.
      return (
        /\.transcript\.txt$/i.test(raw) ||
        /CC純逐字稿\.txt$/i.test(display)
      );
    }

    if(kind==="asr"){
      // Chinese source follows the same user-facing rule: only show the
      // no-timestamp transcript, not ASR JSON / timeline TXT / SRT.
      return (
        /zh-TW\.transcript\.txt$/i.test(raw) ||
        /中文純逐字稿\.txt$/i.test(display)
      );
    }

    if(kind==="audio"){
      return /\.mp3$/i.test(raw) || /音軌\.mp3$/i.test(display);
    }

    return true;
  });
}

function renderCaptureFileList(containerId,files,emptyText){
  const host=document.getElementById(containerId);
  if(!host) return;
  const list=Array.isArray(files)?files:[];
  if(!list.length){
    host.innerHTML='<div class="empty">'+escapeHtml(emptyText)+'</div>';
    return;
  }

  host.innerHTML=list.map(file=>{
    const updated=file.updated_at ? new Date(file.updated_at).toLocaleString() : "";
    const size=formatCaptureFileSize(file.size);
    return '<div class="youtube-cloud-file">'+
      '<div class="youtube-cloud-file-main">'+
        '<b>'+escapeHtml(file.display_name||file.name||"未命名檔案")+'</b>'+
        '<span>'+escapeHtml([size,updated].filter(Boolean).join("・"))+'</span>'+
      '</div>'+
      '<a href="'+escapeHtml(file.url||"#")+'" target="_blank" rel="noopener">開啟雲端檔案</a>'+
    '</div>';
  }).join("");
}

function renderYoutubeCaptureFiles(task){
  const payload=task ? youtubeCaptureFilesCache[task.id] : null;
  const ccFiles=payload?.cc_files || [];
  const asrFiles=payload?.asr_files || [];
  const audioFiles=payload?.audio_files || [];
  const visibleCcFiles=visibleYoutubeCaptureFiles("cc",ccFiles);
  const visibleAsrFiles=visibleYoutubeCaptureFiles("asr",asrFiles);
  const visibleAudioFiles=visibleYoutubeCaptureFiles("audio",audioFiles);

  renderCaptureFileList(
    "youtube-asr-files",
    visibleAsrFiles,
    task ? "尚未產生中文 ASR 檔案。" : "尚未選擇課程。"
  );
  renderCaptureFileList(
    "youtube-cc-files",
    visibleCcFiles,
    task ? "尚未產生可閱讀的外語 CC 純逐字稿。" : "尚未選擇課程."
  );
  renderCaptureFileList(
    "youtube-audio-files",
    visibleAudioFiles,
    task ? "尚未抓取任何 YouTube 音軌檔案。" : "尚未選擇課程。"
  );

  const asrFolder=document.getElementById("youtube-asr-folder-link");
  const ccFolder=document.getElementById("youtube-cc-folder-link");
  const audioFolder=document.getElementById("youtube-audio-folder-link");
  if(asrFolder){
    asrFolder.hidden=!payload?.transcript_folder_url;
    asrFolder.href=payload?.transcript_folder_url || "#";
  }
  if(ccFolder){
    ccFolder.hidden=!payload?.source_folder_url;
    ccFolder.href=payload?.source_folder_url || "#";
  }
  if(audioFolder){
    audioFolder.hidden=!payload?.audio_folder_url;
    audioFolder.href=payload?.audio_folder_url || "#";
  }

  setCaptureState("cc",captureStateInfo(task,"cc",ccFiles));
  setCaptureState("audio",captureStateInfo(task,"audio",audioFiles));

  const badge=document.getElementById("youtube-capture-files-state");
  if(badge && payload){
    badge.textContent="可使用 "+(visibleAsrFiles.length+visibleCcFiles.length+visibleAudioFiles.length)+" 個檔案";
    badge.className="badge complete";
  }
}

function requestYoutubeCaptureFiles(taskId,force=false){
  const id=String(taskId||"").trim();
  if(!id) return false;
  const age=Date.now()-Number(youtubeCaptureFilesFetchedAt[id]||0);
  if(!force && youtubeCaptureFilesCache[id] && age<30000) return true;
  if(youtubeCaptureFilesLoadingTask===id && !force) return true;

  youtubeCaptureFilesLoadingTask=id;
  const badge=document.getElementById("youtube-capture-files-state");
  if(badge){
    badge.textContent="正在讀取 Drive…";
    badge.className="badge";
  }

  const fields={action:"youtube_capture_files",task_id:id};
  const sent=bridgeClientRequest(fields) || jsonpBridgeRequest(fields);
  if(!sent){
    youtubeCaptureFilesLoadingTask="";
    if(badge){
      badge.textContent="尚未連線控制中心";
      badge.className="badge";
    }
  }
  return sent;
}

function renderYoutubeAudioTasks(forceFiles=false){
  const periodSelect=document.getElementById("youtube-capture-period");
  const taskSelect=document.getElementById("youtube-audio-task");
  const info=document.getElementById("youtube-audio-task-info");
  if(!taskSelect) return;

  const periods=availablePeriods();
  if(periodSelect){
    const previousPeriod=Number(periodSelect.value)||null;
    periodSelect.innerHTML=periods.length
      ? periods.map(p=>'<option value="'+p+'">第 '+p+' 期</option>').join("")
      : '<option value="">尚無期數</option>';
    if(previousPeriod && periods.includes(previousPeriod)){
      periodSelect.value=String(previousPeriod);
    }else if(periods.length){
      periodSelect.value=String(periods[0]);
    }
    periodSelect.disabled=!periods.length;
  }

  const period=youtubeCaptureSelectedPeriod();
  const filtered=tasks
    .filter(t=>Number(t.period)===Number(period))
    .sort((a,b)=>
      Number(String(a.lesson).replace(/\D/g,""))-
      Number(String(b.lesson).replace(/\D/g,""))
    );

  const previousTask=String(taskSelect.value||"");
  if(!filtered.length){
    taskSelect.innerHTML='<option value="">這一期尚無課程</option>';
    taskSelect.disabled=true;
    if(info) info.textContent="這一期目前沒有可抓取的課程任務。";
    renderYoutubeCaptureFiles(null);
    return;
  }

  taskSelect.disabled=false;
  taskSelect.innerHTML=filtered.map(task=>
    '<option value="'+escapeHtml(task.id)+'">'+
      escapeHtml(task.lesson)+"｜"+escapeHtml(task.title||task.id)+
    '</option>'
  ).join("");
  if(previousTask && filtered.some(x=>String(x.id)===previousTask)){
    taskSelect.value=previousTask;
  }

  const task=youtubeAudioSelectedTask();
  if(info){
    info.innerHTML=task
      ? '<div class="youtube-capture-task-info">'+
          '<div><b>'+escapeHtml(task.id)+'</b><span>第'+escapeHtml(task.period)+'期・'+escapeHtml(task.lesson)+'</span></div>'+
          '<a href="'+escapeHtml(task.url||"#")+'" target="_blank" rel="noopener">'+escapeHtml(task.url||"尚無 YouTube URL")+'</a>'+
        '</div>'
      : "尚未選擇課程。";
  }

  renderYoutubeCaptureFiles(task);
  if(task){
    const age=Date.now()-Number(youtubeCaptureFilesFetchedAt[task.id]||0);
    if(forceFiles || !youtubeCaptureFilesCache[task.id] || age>=30000){
      requestYoutubeCaptureFiles(task.id,forceFiles);
    }
  }
}

function youtubeCaptureMode(){
  return String(
    document.querySelector('input[name="youtube-capture-type"]:checked')?.value || "cc"
  );
}

function syncYoutubeCaptureModeUi(){
  const mode=youtubeCaptureMode();
  const audioOptions=document.getElementById("youtube-audio-options");
  const button=document.getElementById("youtube-audio-run");
  const status=document.getElementById("youtube-audio-status");

  if(audioOptions) audioOptions.hidden=mode!=="audio";
  if(button) button.textContent=mode==="cc" ? "抓取 CC 字幕" : "抓取音軌";
  if(status && !/已送出|Kaggle|完成|錯誤|處理中/.test(String(status.textContent||""))){
    status.textContent=mode==="cc"
      ? "固定補齊 7 語 CC 純逐字稿；遇到 YouTube 429 會逐語言退避重試。"
      : "將抓取 YouTube 目前可取得的多語音軌。";
  }
}

function youtubeAudioRequestedLangs(){
  const all=document.getElementById("youtube-audio-all");
  if(all?.checked) return "all";

  const selected=[...document.querySelectorAll("[data-youtube-audio-lang]:checked")]
    .map(x=>String(x.value||"").trim())
    .filter(Boolean);
  const custom=String(document.getElementById("youtube-audio-custom-langs")?.value||"")
    .split(",")
    .map(x=>x.trim())
    .filter(Boolean);
  return [...new Set([...selected,...custom])].join(",");
}

function runYoutubeAudioGrab(){
  const task=youtubeAudioSelectedTask();
  const status=document.getElementById("youtube-audio-status");
  const button=document.getElementById("youtube-audio-run");
  const mode=youtubeCaptureMode();

  if(!task){
    if(status) status.textContent="請先選擇期數與課程。";
    return;
  }
  if(!task.url){
    if(status) status.textContent="這堂課沒有 YouTube URL。";
    return;
  }

  let langs="";
  if(mode==="audio"){
    langs=youtubeAudioRequestedLangs();
    if(!langs){
      if(status) status.textContent="請勾選至少一個語言，或改選「全部可用音軌」。";
      return;
    }
  }

  if(!bridgeKeyValue() || !bridgeEndpointValue()){
    if(status) status.textContent="尚未連線控制中心；請先回總覽輸入 Bridge Key。";
    return;
  }
  if(bridgeProtocolVersion<=0){
    if(status) status.textContent="控制中心尚未回報 Bridge 版本，請重新連線後再試。";
    return;
  }
  if(bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    if(status){
      status.textContent=
        "Apps Script 控制中心版本過舊：目前 v"+bridgeProtocolVersion+
        "，需要 v"+REQUIRED_BRIDGE_PROTOCOL+"。";
    }
    return;
  }

  const payload={action:"run_stage",task_id:task.id,stage:"cc"};
  if(mode==="audio"){
    payload.lang="multi-audio";
    payload.langs=langs;
  }

  const sent=submitBridgePost(payload);
  if(!sent){
    if(status) status.textContent="YouTube 抓取工作未送出，請重新連線控制中心後再試。";
    return;
  }

  if(button) button.disabled=true;
  if(status){
    status.textContent=mode==="cc"
      ? "已送出｜抓取所有可用 CC 字幕"
      : "已送出｜"+(langs==="all" ? "抓取全部可用音軌" : "指定音軌語言："+langs);
  }

  const stateInfo={key:"working",label:"執行中",detail:"Kaggle 已收到抓取工作，等待處理。"};
  setCaptureState(mode==="cc"?"cc":"audio",stateInfo);

  window.setTimeout(()=>{
    if(button) button.disabled=false;
    requestTaskStatuses();
  },1800);
}

function stageState(task,index){
  normalizeTask(task);
  const stage=workflow[index];
  const remote=remoteStageStatus(task,stage.key);

  if(remote){
    if(remote.status==="done") return "done";
    if(remote.status==="running") return "running";
    if(remote.status==="queued") return "queued";
    if(remote.status==="delayed") return "running";
    if(remote.status==="needs_review") return "needs-review";
    if(remote.status==="error") return "error";
    if(remote.status==="stale") return "stale";
  }

  if(index<=task.completedStep) return "done";
  if(index===task.completedStep+1) return "current";
  return "locked";
}


function normalizedLanguagePlan(task){
  const current=Array.isArray(task.languagePlan) ? task.languagePlan : [];
  const byCode=Object.fromEntries(current.map(x=>[x.language_code || x.code,x]));
  // A brand-new lesson defaults to the six priority languages (English
  // through Thai). Explicit previously saved plans remain authoritative.
  const newLessonPlan=current.length===0;

  return languageSettings.map(lang=>{
    const saved=byCode[lang.code] || {};
    const english = lang.code==="en";
    return {
      language_code:lang.code,
      language_name:lang.name,
      transcript_enabled:english ? true : (Object.prototype.hasOwnProperty.call(saved,"transcript_enabled") ? !!saved.transcript_enabled : (newLessonPlan && LANGUAGE_DEFAULT_AUDIO_CODES.includes(lang.code))),
      transcript_source:english ? "human" : (saved.transcript_source || "ai"),
      audio_enabled:Object.prototype.hasOwnProperty.call(saved,"audio_enabled") ? !!saved.audio_enabled : (newLessonPlan && LANGUAGE_DEFAULT_AUDIO_CODES.includes(lang.code)),
      audio_source:saved.audio_source || "tts"
    };
  });
}

const LANGUAGE_ZH_NAMES={
  en:"英文",th:"泰文",es:"西班牙文",id:"印尼文",vi:"越南文",
  hi:"印地語",ta:"泰米爾文",ja:"日文",ko:"韓文",km:"高棉文",
  bn:"孟加拉文",ne:"尼泊爾文",lo:"寮文",my:"緬甸文",it:"義大利文",pt:"葡萄牙文"
};

let languagePlanExpanded=false;
function languageDeliverableHtml(data,kind){
  const item=data?.[kind]||{status:"pending",label:"尚未查詢",url:""};
  const linked=(item.status==="ready"||item.status==="review") && !!item.url;
  const reason=item.reason
    ? '<small class="language-review-reason">待驗收：'+escapeHtml(item.reason)+'</small>' : "";
  if(linked){
    const url=escapeHtml(item.url);
    return '<div class="language-file-output '+(item.status==="review"?"review":"ready")+'">'+
      '<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(item.label)+'</a>'+
      '<button class="mini ghost" type="button" data-language-file-copy="'+url+'" aria-label="複製檔案連結">複製</button>'+
      reason+'</div>';
  }
  return '<span class="language-file-output pending">'+escapeHtml(item.label)+reason+'</span>';
}
function refreshLanguageDeliveryStatus(task){
  if(!task || task.id!==selectedTaskId) return;
  const list=document.getElementById("language-plan-list");
  if(!list || !window.SoulKeyLanguageDelivery) return;
  const course=courseFilesCache[task.id];
  const share=ttsShareLinksCache[task.id];
  list.querySelectorAll(".language-plan-row").forEach(row=>{
    const code=row.dataset.langPlan;
    const result=window.SoulKeyLanguageDelivery.resolve(task,code,course,share);
    ["doc","audio"].forEach(kind=>{
      const target=row.querySelector('[data-lang-delivery="'+kind+'"]');
      if(target) target.innerHTML=languageDeliverableHtml(result,kind);
    });
  });
  if(window.SoulKeyNativeUI?.isNative(task))
    window.SoulKeyNativeUI.decorateLanguageRows(task.id);
  if(course?.ok){
    const status=document.getElementById("language-plan-status");
    const selected=list.querySelectorAll("[data-plan-enabled]:checked").length;
    if(status) status.textContent="已勾選 "+selected+" 種語言；Drive 成果已更新。更改勾選後請記得儲存。";
  }
}
function updateLanguagePlanExpansion(){
  const list=document.getElementById("language-plan-list");
  const btn=document.getElementById("language-plan-expand");
  if(!list || !btn) return;
  const total=list.querySelectorAll(".language-plan-row").length;
  const show=total>6;
  btn.hidden=!show;
  list.classList.toggle("expanded",languagePlanExpanded);
  btn.textContent=languagePlanExpanded?"收合語言":"顯示其餘 "+Math.max(0,total-6)+" 種語言";
  btn.setAttribute("aria-expanded",languagePlanExpanded?"true":"false");
  btn.onclick=()=>{languagePlanExpanded=!languagePlanExpanded;updateLanguagePlanExpansion();};
}
function attachLanguageFileCopy(list){
  list.onclick=event=>{
    const button=event.target.closest("[data-language-file-copy]");
    if(!button || !list.contains(button)) return;
    event.preventDefault();
    const url=button.dataset.languageFileCopy;
    if(!url) return;
    const completed=()=>{button.textContent="已複製";};
    if(navigator.clipboard && window.isSecureContext){
      navigator.clipboard.writeText(url).then(completed).catch(()=>window.prompt("請複製檔案連結：",url));
    }else window.prompt("請複製檔案連結：",url);
  };
}
function renderLanguagePlan(task){
  const list=document.getElementById("language-plan-list");
  const status=document.getElementById("language-plan-status");
  if(!list || !task) return;

  const plan=normalizedLanguagePlan(task);
  list.innerHTML=plan.map(item=>{
    const code=item.language_code;
    const english=code==="en";
    // Legacy plans may have chosen manuscript only. The unified UI migrates
    // such a selection to BOTH outputs only when the user saves the new plan.
    const selected=english ? item.audio_enabled :
      (item.transcript_enabled || item.audio_enabled);
    const zh=LANGUAGE_ZH_NAMES[code]||code;
    const local=item.language_name||code;
    return '<div class="language-plan-row" data-lang-plan="'+escapeHtml(code)+'">'+
      '<label class="language-selection"><input type="checkbox" data-plan-enabled aria-label="選擇'+escapeHtml(zh)+'，產生文稿與音檔" '+(selected?"checked":"")+'>'+
      '<span class="language-name"><b>'+escapeHtml(zh)+'</b><small>'+escapeHtml(local)+' · '+escapeHtml(code)+'</small></span></label>'+
      '<div class="language-delivery" data-lang-delivery="doc">尚未查詢</div>'+
      '<div class="language-delivery" data-lang-delivery="audio">尚未查詢</div>'+
    '</div>';
  }).join("");

  const refreshSelectionCount=()=>{
    if(!status) return;
    const selected=list.querySelectorAll("[data-plan-enabled]:checked").length;
    status.textContent=selected
      ? "已勾選 "+selected+" 種語言；每種均製作文稿＋音檔，請記得儲存。"
      : "未選擇額外輸出；英文人工 Final 仍會保留。";
  };
  list.querySelectorAll("[data-plan-enabled]").forEach(toggle=>{
    toggle.addEventListener("change",refreshSelectionCount);
  });
  attachLanguageFileCopy(list);
  updateLanguagePlanExpansion();
  refreshLanguageDeliveryStatus(task);
  refreshSelectionCount();
}

function collectLanguagePlan(){
  return [...document.querySelectorAll(".language-plan-row")].map(row=>{
    const code=row.dataset.langPlan;
    const lang=languageSettings.find(x=>x.code===code) || {name:code};
    const selected=!!row.querySelector("[data-plan-enabled]")?.checked;
    const english=code==="en";
    return {
      language_code:code,
      language_name:lang.name || code,
      transcript_enabled:english || selected,
      transcript_source:english ? "human" : "ai",
      audio_enabled:selected,
      audio_source:"tts"
    };
  });
}

function saveLanguagePlanForSelectedTask(){
  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  const plan=collectLanguagePlan();
  task.languagePlan=plan;
  save(STORE.tasks,tasks);

  const selected=plan.filter(x=>x.audio_enabled);
  const status=document.getElementById("language-plan-status");

  if(!selected.length){
    if(status) status.textContent="已儲存：未選額外輸出；英文人工定稿仍保留。";
  }else{
    if(status) status.textContent="已儲存 "+selected.length+" 種語言（每種皆含文稿＋自然語音），正在同步控制中心…";
  }

  const sent=submitBridgePost({
    action:"language_plan_save",
    task_id:task.id,
    plan_json:JSON.stringify(plan)
  });

  if(!sent && status){
    status.textContent="已儲存在目前瀏覽器；Bridge 連線後會再同步中央控制表。";
  }
}

function requestLanguageSettings(){
  return jsonpBridgeRequest({action:"language_settings"});
}

function requestLanguagePlan(taskId){
  if(!taskId) return false;
  return jsonpBridgeRequest({action:"language_plan_get",task_id:taskId});
}

const COURSE_FILES_COLLAPSED_KEY="soulkey_course_files_collapsed";

function courseFilesCollapsed(){
  try{
    return localStorage.getItem(COURSE_FILES_COLLAPSED_KEY)!=="0";
  }catch(_){
    return true;
  }
}

function setCourseFilesCollapsed(collapsed,persist=true){
  const panel=document.getElementById("course-files-panel");
  const body=document.getElementById("course-files-body");
  const toggle=document.getElementById("course-files-toggle");
  const isCollapsed=!!collapsed;

  panel?.classList.toggle("collapsed",isCollapsed);
  if(body) body.hidden=isCollapsed;
  if(toggle){
    toggle.textContent=isCollapsed ? "顯示檔案總覽" : "隱藏檔案總覽";
    toggle.setAttribute("aria-expanded",isCollapsed ? "false" : "true");
  }

  if(persist){
    try{
      localStorage.setItem(COURSE_FILES_COLLAPSED_KEY,isCollapsed ? "1" : "0");
    }catch(_){}
  }
}

function renderCourseFiles(task){
  const host=document.getElementById("course-files-list");
  const badge=document.getElementById("course-files-state");
  const folderLink=document.getElementById("course-files-folder-link");
  if(!host || !task) return;

  const payload=courseFilesCache[task.id];
  if(!payload){
    if(courseFilesLoadingTask===task.id){
      host.innerHTML='<div class="empty">正在讀取 Google Drive 檔案…</div>';
      if(badge){
        badge.textContent="讀取中";
        badge.className="badge";
      }
    }else{
      host.innerHTML='<div class="empty">尚未載入這堂課的檔案。</div>';
      if(badge){
        badge.textContent="尚未載入";
        badge.className="badge";
      }
    }
    if(folderLink) folderLink.hidden=true;
    return;
  }

  const groups=Array.isArray(payload.groups) ? payload.groups : [];
  const total=Number(payload.total_files||0);
  if(badge){
    badge.textContent=total+" 個檔案";
    badge.className="badge complete";
  }
  if(folderLink){
    folderLink.hidden=!payload.lesson_folder_url;
    folderLink.href=payload.lesson_folder_url || "#";
  }

  host.innerHTML=groups.map(group=>{
    const files=Array.isArray(group.files) ? group.files : [];
    const rows=files.length ? files.map(file=>{
      const updated=file.updated_at ? new Date(file.updated_at).toLocaleString() : "";
      const size=formatCaptureFileSize(file.size);
      const url=String(file.url||"");
      const timingNote=file.needs_timing_review ? "尚未完成影片對時" : "";
      return '<div class="course-file-row">'+
        '<div class="course-file-main">'+
          '<b>'+escapeHtml(file.display_name||file.name||"未命名檔案")+'</b>'+
          '<span>'+escapeHtml([size,updated,timingNote].filter(Boolean).join("・"))+'</span>'+
        '</div>'+
        '<div class="course-file-actions">'+
          '<a href="'+escapeHtml(url||"#")+'" target="_blank" rel="noopener">開啟</a>'+
          '<button class="mini ghost" type="button" data-course-file-copy="'+escapeHtml(url)+'">複製連結</button>'+
        '</div>'+
      '</div>';
    }).join("") : '<div class="course-file-empty">目前沒有檔案</div>';

    return '<section class="course-file-group">'+
      '<div class="course-file-group-head">'+
        '<div><b>'+escapeHtml(group.label||group.key||"檔案")+'</b><span>'+files.length+' 個</span></div>'+
        (group.folder_url
          ? '<a href="'+escapeHtml(group.folder_url)+'" target="_blank" rel="noopener">開啟資料夾</a>'
          : '')+
      '</div>'+
      rows+
    '</section>';
  }).join("");

  host.querySelectorAll("[data-course-file-copy]").forEach(button=>{
    button.addEventListener("click",()=>{
      const url=String(button.dataset.courseFileCopy||"");
      if(!url) return;
      const done=()=>{
        const old=button.textContent;
        button.textContent="已複製";
        window.setTimeout(()=>{ button.textContent=old; },1200);
      };
      if(navigator.clipboard && window.isSecureContext){
        navigator.clipboard.writeText(url).then(done).catch(()=>{
          window.prompt("請複製檔案連結：",url);
        });
      }else{
        window.prompt("請複製檔案連結：",url);
      }
    });
  });
}

function setTtsShareCollapsed(collapsed){
  const panel=document.getElementById("tts-share-panel");
  const body=document.getElementById("tts-share-content");
  const toggle=document.getElementById("tts-share-toggle");
  panel?.classList.toggle("collapsed",!!collapsed);
  if(body) body.hidden=!!collapsed;
  if(toggle){
    toggle.textContent=collapsed?"展開分享訊息":"收合分享訊息";
    toggle.setAttribute("aria-expanded",collapsed?"false":"true");
  }
}
function p266CopyGrace(id){
  return /^P266-L(?:01|03|04)$/.test(String(id||""));
}
function shareSessionKey(id){
  return "soulkey-share-snapshot-v1:"+bridgeEndpointValue()+":"+id;
}
function restoreShareSession(id){
  if(!bridgeAuthenticated||!p266CopyGrace(id)||ttsShareLinksCache[id])return;
  try{
    const entry=JSON.parse(sessionStorage.getItem(shareSessionKey(id))||"null");
    if(entry&&Date.now()-entry.time<20*60*1000&&entry.data?.task_id===id&&
      entry.data?.ok&&entry.data?.central_index&&Number(entry.data.total_files)>0){
      ttsShareLinksCache[id]=entry.data;
    }
  }catch(_){}
}
function selectShareMessage(textarea){
  textarea.focus({preventScroll:true});
  textarea.select();
  textarea.setSelectionRange(0,textarea.value.length);
}
function renderTtsShare(task){
  const panel=document.getElementById("tts-share-panel");
  const textarea=document.getElementById("tts-share-text");
  const button=document.getElementById("tts-share-copy");
  const badge=document.getElementById("tts-share-count");
  const note=document.getElementById("tts-share-note");
  const state=document.getElementById("tts-share-copy-state");
  if(!panel || !textarea || !button || !task || !window.SoulKeyTTSShare) return;

  const modern=Number(task.period)>=263;
  const graceful=p266CopyGrace(task.id);
  if(graceful)restoreShareSession(task.id);
  const last=ttsShareLinksCache[task.id];
  const hasSnapshot=graceful&&last?.ok&&last?.task_id===task.id&&Number(last.total_files)>0;
  const loading=ttsShareLoadingTask===task.id;
  const failing=!!ttsShareLinkErrors[task.id];
  const waiting=modern && (!bridgeAuthenticated || !last || (!hasSnapshot&&(loading||failing)));
  const result=window.SoulKeyTTSShare.build(
    task,modern ? (waiting ? null : ttsShareLinksCache[task.id]) :
      (ttsShareLinksCache[task.id] || courseFilesCache[task.id])
  );
  panel.hidden=!result.eligible;
  if(!result.eligible) return;
  const toggle=document.getElementById("tts-share-toggle");
  if(toggle) toggle.onclick=()=>setTtsShareCollapsed(!document.getElementById("tts-share-content")?.hidden);
  if(panel.dataset.taskId!==String(task.id)){
    panel.dataset.taskId=String(task.id);
    setTtsShareCollapsed(Number(task.period)<263);
  }

  const changedLesson=textarea.dataset.taskId!==String(task.id);
  // Preserve edits when the same lesson receives a new Drive snapshot.
  const previous=String(textarea.dataset.generatedMessage||"");
  if(waiting){
    if(changedLesson){
      textarea.value="";
      textarea.dataset.generatedMessage="";
      textarea.dataset.taskId=String(task.id);
    }
    textarea.hidden=true;
    button.disabled=true;
    if(badge){
      badge.className="badge";
      badge.textContent=ttsShareLinkErrors[task.id]?"查驗未完成":"正在核對正式音檔";
    }
    if(note)note.textContent=ttsShareLinkErrors[task.id]?
      "中央清單暫時無法讀取，請重新查驗。":!bridgeAuthenticated?
      "請先連線到控制中心。":"正在核對這堂課的正式分享連結…";
    if(state)state.textContent="";
    const retry=document.getElementById("tts-share-refresh");
    if(retry){
      retry.hidden=!ttsShareLinkErrors[task.id];
      retry.onclick=()=>requestTtsShareLinks(task.id,true,graceful);
    }
    return;
  }
  textarea.hidden=false;
  // Keep a user's edits across refreshes, but never silently copy obsolete links.
  const edited=!changedLesson && previous && textarea.value!==previous;
  if(!edited)textarea.value=result.message;
  textarea.dataset.taskId=String(task.id);
  textarea.dataset.generatedMessage=result.message;
  const links=value=>(String(value).match(/https?:\/\/[^\s]+/g)||[]).sort().join("\n");
  const stale=()=>modern && links(textarea.value)!==links(result.message);
  if(badge){
    const formalCount=Math.max(0,result.readyCount-(result.reviewCount||0));
    badge.textContent=result.expectedCount
      ? formalCount+" / "+result.expectedCount+" 正式音檔"+
        (result.reviewCount?"・"+result.reviewCount+" 個試聽待驗收":"")
      : "正在核對正式音檔";
    badge.className="badge"+(result.allReady?" complete":"");
  }
  if(note){
    note.textContent=result.allReady
      ? "所有已勾選的 TTS 語言都有 Google Drive 正式 MP3 連結。可直接複製分享。"
      : result.readyCount
        ? "已取得 "+Math.max(0,result.readyCount-(result.reviewCount||0))+" 個正式音檔連結；"+
          (result.reviewCount?result.reviewCount+" 個試聽版仍待驗收；":"")+
          "其餘語言以「待確認／待驗收」標示。分享前請確認未驗收項目。"
        : "正式音檔完成驗證後，中央會自動寫入分享清單。";
  }
  if(note && result.reviewCount && !result.allReady){
    note.textContent="已取得 "+result.readyCount+" 個可分享音檔連結，其中 "+
      result.reviewCount+" 個（尚未與原影片時長同步）。";
  }
  if(note && ttsShareLinkErrors[task.id]){
    note.textContent="音檔查詢未完成："+ttsShareLinkErrors[task.id]+
      "。系統將自動重新讀取中央清單。";
  } else if(note && ttsShareLoadingTask===task.id) {
    note.textContent=Number(task.period)>=263?"正在讀取中央已驗證音檔清單…":"正在核對正式音檔…";
  }
  const checkCopy=()=>{
    button.disabled=!result.hasLinks || (modern && (!bridgeAuthenticated ||
      (!hasSnapshot&&(failing||loading)) || (!graceful&&stale())));
    if(state)state.textContent=stale()?(graceful?
      "連結已有更新，按複製會先還原最新已確認的連結。":
      "編輯內容的連結與中央清單不同，請核對或還原連結後再複製。"):"";
  };
  textarea.oninput=checkCopy;
  checkCopy();
  button.onclick=()=>{
    if(button.disabled || (modern&&!bridgeAuthenticated))return;
    if(graceful&&stale())textarea.value=result.message;
    const text=textarea.value;
    if(!text.trim())return;
    const mark=message=>{if(state) state.textContent=message;};
    const copied=()=>mark("整則音檔訊息已複製，可貼到 LINE／WhatsApp。");
    const fallback=()=>{
      selectShareMessage(textarea);
      try{if(document.execCommand("copy")){copied();return;}}catch(_){}
      mark("已選取整則訊息，請在手機選單點「複製」。");
    };
    if(navigator.clipboard && window.isSecureContext){
      navigator.clipboard.writeText(text).then(copied).catch(fallback);
    }else fallback();
  };
  const refresh=document.getElementById("tts-share-refresh");
  if(refresh) refresh.hidden=modern&&!graceful;
  if(refresh) refresh.onclick=()=>{
    if(state)state.textContent="正在更新；已確認的連結仍可複製。";
    requestTtsShareLinks(task.id,true,graceful);
  };
  if(note&&hasSnapshot&&(failing||loading)){
    note.textContent=failing?
      "這次更新未完成。下方是上次確認的分享訊息，可以先複製。":
      "正在更新音檔，已確認的分享訊息仍可複製。";
  }
  if(changedLesson && state) state.textContent="";
}

function ttsShareLinksFailed(taskId,reason) {
  const id=String(taskId||"");
  if(!id || ttsShareLoadingTask!==id) return;
  ttsShareLoadingTask="";
  ttsShareLinkErrors[id]=String(reason||"讀取逾時");
  const task=tasks.find(x=>String(x.id)===id);
  if(task && currentView==="task-detail" && selectedTaskId===id) {
    renderTtsShare(task);
  }
}
function requestTtsShareLinks(taskId,force=false,warm=false){
  const id=String(taskId||"").trim();
  if(!id) return false;
  if(!force && !ttsShareLinkErrors[id] && ttsShareLinksCache[id] &&
    Date.now() - Number(ttsShareLinksFetchedAt[id]||0)<60000) return true;
  if(ttsShareLoadingTask===id) return true;
  ttsShareLoadingTask=id;
  delete ttsShareLinkErrors[id];
  const task=tasks.find(x=>String(x.id)===id);
  if(task && currentView==="task-detail" && String(selectedTaskId)===id) renderTtsShare(task);
  const request={action:"tts_share_links",task_id:id};
  if(warm&&p266CopyGrace(id))request.refresh_share="1";
  const sent=jsonpBridgeRequest(request);
  if(!sent) ttsShareLinksFailed(id,"控制中心未連線");
  return sent;
}
function courseFilesLoadFailed(taskId,reason){
  const id=String(taskId||"").trim();
  if(!id || courseFilesLoadingTask!==id) return;
  courseFilesLoadingTask="";
  const task=tasks.find(x=>String(x.id)===id);
  if(!task || currentView!=="task-detail" || String(selectedTaskId)!==id) return;
  const badge=document.getElementById("course-files-state");
  if(badge){badge.textContent="讀取失敗・可重試";badge.className="badge";}
  const note=document.getElementById("tts-share-note");
  if(note){
    note.textContent=(courseFilesCache[id]
      ? "Drive 更新失敗，保留上次查到的正式音檔；"
      : "未能取得 Google Drive 的正式音檔清單；")+
      "請按「更新音檔連結」重試。原因："+String(reason||"連線逾時");
  }
  const state=document.getElementById("tts-share-copy-state");
  if(state) state.textContent="查詢失敗，並非音檔已消失；可稍後重試。";
  const languageStatus=document.getElementById("language-plan-status");
  if(languageStatus) languageStatus.textContent="成果查詢失敗；原有勾選與已取得的連結均保留，可稍後重試。";
}
function requestCourseFiles(taskId,force=false){
  const id=String(taskId||"").trim();
  if(!id) return false;

  const age=Date.now()-Number(courseFilesFetchedAt[id]||0);
  if(!force && courseFilesCache[id] && age<30000){
    const task=tasks.find(x=>String(x.id)===id);
    if(task){renderCourseFiles(task);refreshLanguageDeliveryStatus(task);}
    return true;
  }
  if(courseFilesLoadingTask===id && !force) return true;

  courseFilesLoadingTask=id;
  const task=tasks.find(x=>String(x.id)===id);
  if(task) renderCourseFiles(task);

  const fields={action:"course_files",task_id:id};
  // A successful postMessage only proves the iframe received a request;
  // JSONP gives us a bounded response deadline and explicit error callback.
  const sent=jsonpBridgeRequest(fields);
  if(!sent){
    courseFilesLoadFailed(id,"控制中心未連線");
    const badge=document.getElementById("course-files-state");
    if(badge){
      badge.textContent="尚未連線控制中心";
      badge.className="badge";
    }
  }
  return sent;
}

function renderTaskDetail(task){
  normalizeTask(task);
  // Prefetch as soon as the task detail appears, before the user taps either
  // review editor. Concurrent source reads do not use GPU or Google Drive.
  prefetchReviewPayloads(task.id);
  renderLanguagePlan(task);
  window.SoulKeyNativeUI?.render(task,{
    request:jsonpBridgeRequest,submit:submitBridgePost});
  const next=nextStageFor(task);
  const nextIndex=task.completedStep+1;

  document.getElementById("detail-title").textContent=
    "第"+task.period+"期・"+task.lesson;

  document.getElementById("detail-meta").innerHTML=
    '<b>'+escapeHtml(task.id)+'</b>'+
    '<span>'+escapeHtml(activeRemoteStatus(task)?remoteStageDisplay(activeRemoteStatus(task)):
      (task.remoteUpdatedAt?"已取得中央狀態":"等待中央狀態"))+'</span>'+
    '<small>'+escapeHtml(task.url)+'</small>';

  document.getElementById("detail-stage-list").innerHTML=workflow.map((stage,i)=>{
    const state=stageState(task,i);
    const remote=remoteStageStatus(task,stage.key);
    const label=remote
      ? remoteStageDisplay(remote)
      : state==="done"?"已完成":state==="current"?"目前步驟":"尚未開放";
    const stageFailure=remoteErrorReason(remote);
    const reviewStage=["zh","en-review"].includes(stage.key);
    return '<button class="detail-stage '+state+'" data-detail-stage="'+i+'" '+(state==="locked"?"disabled":"")+'>'+
      '<span class="detail-stage-number">'+String(i+1).padStart(2,"0")+'</span>'+
      '<div><b>'+escapeHtml(stage.label)+'</b><small>'+label+'・'+escapeHtml(stage.hint)+
      (stageFailure ? '｜失敗原因：'+escapeHtml(stageFailure) : '')+'</small></div>'+
      (reviewStage?'<em>'+(stage.key==="en-review"?"英文定稿":"中文定稿")+'</em>':'')+
    '</button>';
  }).join("")+
    '<button class="detail-stage file-overview" type="button" data-course-files-jump>'+
      '<span class="detail-stage-number">05</span>'+
      '<div><b>檔案總覽</b><small>查看這堂課目前已產生的 Drive 檔案與固定連結</small></div>'+
      '<em>檔案</em>'+
    '</button>'+
    '<button class="detail-stage" type="button" data-source-reverify>'+
      '<span class="detail-stage-number">↻</span>'+
      '<div><b>驗證更換影片</b><small>重新上傳同一堂課時，比對音訊內容；相同則沿用原 ASR，不同才重跑</small></div>'+
      '<em>驗證</em>'+
    '</button>';

  renderCourseFiles(task);
  renderTtsShare(task);
  const deliveryRefresh=document.getElementById("language-delivery-refresh");
  if(deliveryRefresh) deliveryRefresh.onclick=()=>{
    const status=document.getElementById("language-plan-status");
    if(status) status.textContent="正在更新文稿與音檔清單，原語言勾選維持不變…";
    requestCourseFiles(task.id,true);
    requestTtsShareLinks(task.id,true);
  };
  setCourseFilesCollapsed(courseFilesCollapsed(),false);

  const filesRefresh=document.getElementById("course-files-refresh");
  if(filesRefresh) filesRefresh.onclick=()=>requestCourseFiles(task.id,true);

  const filesToggle=document.getElementById("course-files-toggle");
  if(filesToggle){
    filesToggle.onclick=()=>{
      const nextCollapsed=!courseFilesCollapsed();
      setCourseFilesCollapsed(nextCollapsed,true);
      if(!nextCollapsed && !courseFilesCache[task.id]){
        requestCourseFiles(task.id);
      }
    };
  }

  const current=next || workflow[workflow.length-1];
  const currentRemote = next ? remoteStageStatus(task,next.key) : null;
  const currentFailure = remoteErrorReason(currentRemote);
  const zhRemote = next && next.key==="zh" ? remoteStageStatus(task,"zh") : null;
  const isChineseReview = next && next.key==="zh" && zhRemote && zhRemote.status==="needs_review";
  const isEnglishReview = next && next.key==="en-review";
  document.getElementById("detail-current-title").textContent=
    next ? next.label : "全部流程完成";

  if(!next){
    document.getElementById("detail-current-body").innerHTML=
      '<div class="stage-message success"><b>這堂課已全部完成</b><span>所有流程均已完成。</span></div>';
  }else if(currentFailure){
    document.getElementById("detail-current-body").innerHTML=
      '<div class="stage-message error">'+
        '<div><b>這一步執行失敗</b><span><strong>失敗原因：</strong>'+escapeHtml(currentFailure)+'</span></div>'+
      '</div>';
  }else if(isChineseReview){
    document.getElementById("detail-current-body").innerHTML=
      '<div class="stage-message review-ready">'+
        '<div><b>現在要進行人工中文定稿</b><span>左側查看 ASR 中文逐字稿，右側為人工編輯稿（若有既有 AI 校稿則保留）；右側可直接修改成最終版本。</span></div>'+
        '<button class="primary" data-open-review-inline="'+escapeHtml(task.id)+'">進入人工中文定稿</button>'+
      '</div>';
  }else if(isEnglishReview){
    document.getElementById("detail-current-body").innerHTML=
      '<div class="stage-message review-ready">'+
        '<div><b>現在要進行English CC 定稿</b><span>逐段查看中文 Final 與英文稿（YouTube CC 或 AI 翻譯），修正後同步學習專有名詞的正式英文譯法。</span></div>'+
        '<button class="primary" data-open-en-review-inline="'+escapeHtml(task.id)+'">進入English CC 定稿</button>'+
      '</div>';
  }else{
    document.getElementById("detail-current-body").innerHTML=
      '<div class="stage-message">'+
        '<div><b>下一步：'+escapeHtml(next.label)+'</b><span>'+escapeHtml(next.hint)+' 工作。確認後才會執行這堂課的下一階段。</span></div>'+
      '</div>';
  }

  const previousBtn=document.getElementById("detail-previous-btn");
  previousBtn.disabled=task.completedStep < 0;
  previousBtn.onclick=()=>rollbackPreviousStage(task.id);

  const reviewBtn=document.getElementById("detail-review-btn");
  const zhStatus=remoteStageStatus(task,"zh");
  reviewBtn.hidden = !(zhStatus && ["needs_review","done"].includes(zhStatus.status));
  reviewBtn.textContent="開啟快速流程";
  reviewBtn.onclick=()=>openQuickReview(task.id);

  const nextBtn=document.getElementById("detail-next-btn");
  const nextRemote=next ? remoteStageStatus(task,next.key) : null;
  const nativeNext=window.SoulKeyNativeUI?.isNative(task) &&
    ["multi","tts"].includes(next?.key);
  nextBtn.disabled=!next ||
    (!nativeNext && !!(nextRemote && ["queued","running"].includes(nextRemote.status)));
  const humanReviewNext=next && next.key==="en-review";
  const zhNeedsReview=next && next.key==="zh" && nextRemote && nextRemote.status==="needs_review";
  nextBtn.textContent=next
    ? (zhNeedsReview ? "進入：人工中文定稿" : humanReviewNext ? "進入："+next.label : "執行下一步："+next.label)
    : "已全部完成";
  if(nativeNext)nextBtn.textContent="查看新版多語／QA／配音進度";
  nextBtn.onclick=()=>{
    if(!next) return;
    if(next.key==="zh" && nextRemote && nextRemote.status==="needs_review") return openTaskReview(task.id);
    if(next.key==="en-review") return openEnglishReview(task.id);
    return confirmNextStage(task.id);
  };

  document.querySelectorAll("[data-open-review-inline]").forEach(btn=>{
    btn.addEventListener("click",()=>openTaskReview(btn.dataset.openReviewInline));
  });

  document.querySelectorAll("[data-open-en-review-inline]").forEach(btn=>{
    btn.addEventListener("click",()=>openEnglishReview(btn.dataset.openEnReviewInline));
  });

  document.querySelectorAll("[data-detail-stage]").forEach(btn=>{
    btn.addEventListener("click",()=>{
      const index=Number(btn.dataset.detailStage);
      const stage=workflow[index];
      if(stage.key==="zh"){
        const zh=remoteStageStatus(task,"zh");
        if(zh && ["needs_review","done"].includes(zh.status)) openTaskReview(task.id);
      }else if(stage.key==="en-review"){
        openEnglishReview(task.id);
      }
    });
  });

  document.querySelector("[data-course-files-jump]")?.addEventListener("click",()=>{
    setCourseFilesCollapsed(false,true);
    if(!courseFilesCache[task.id]) requestCourseFiles(task.id);
    document.getElementById("course-files-panel")?.scrollIntoView({
      behavior:"smooth",
      block:"start"
    });
  });
  document.querySelector("[data-source-reverify]")?.addEventListener("click",()=>{
    verifyReuploadedCourse(task.id);
  });
}

function verifyReuploadedCourse(taskId){
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;
  if(!confirmedRemoteTaskIds.has(taskId)){
    alert("課程尚未由中央控制表確認，無法驗證來源。");
    return;
  }
  const remote=remoteStageStatus(task,"zh");
  if(remote && ["queued","running"].includes(remote.status)){
    alert("這堂課已有中文工作進行中，請勿重複執行。");
    return;
  }
  if(!confirm(
    task.id+"｜"+task.lesson+"\\n\\n"+
    "確定要驗證目前的 YouTube 影片與既有中文逐字稿是否相同？\\n\\n"+
    "內容、時間軸相同：沿用原 ASR，不重新辨識。\\n"+
    "內容不同或無法比對：會重新執行 ASR。\\n\\n"+
    "原有人工定稿檔案不會刪除，但來源變動後可能需要重新確認。"
  )) return;

  const sent=submitBridgePost({
    action:"run_stage",
    task_id:task.id,
    stage:"zh",
    lang:"",
    langs:""
  });
  if(!sent){
    alert("來源驗證未送出，請檢查控制中心連線。");
    return;
  }
  task.completedStep=-1;
  task.status="來源版本驗證已送出";
  task.remoteStages=task.remoteStages||{};
  task.remoteStages.zh={status:"queued",message:"比較 YouTube 來源與現有 ASR"};
  save(STORE.tasks,tasks);
  renderTasks();
  renderTaskDetail(task);
}

function rollbackPreviousStage(taskId){
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;
  normalizeTask(task);

  if(task.completedStep < 0){
    alert("目前已經是第一個步驟，無法再退回。");
    return;
  }

  const reopenIndex=task.completedStep;
  const reopenStage=workflow[reopenIndex];

  const ok=confirm(
    task.id+"｜"+task.lesson+"\n\n"+
    "確定退回上一步並重新開啟「"+reopenStage.label+"」？\n\n"+
    "已產生的檔案不會刪除；正式後端會把後續結果標記為需要重新確認，避免誤用舊版本。"
  );
  if(!ok) return;

  task.completedStep=Math.max(-1, task.completedStep-1);
  task.status="已退回："+reopenStage.label;
  task.rollbackAt=new Date().toISOString();
  task.rollbackStage=reopenStage.key;

  save(STORE.tasks,tasks);
  renderTasks();
  renderTaskDetail(task);
}

function openTaskDetail(taskId){
  selectedTaskId=taskId;
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;
  renderTaskDetail(task);
  requestLanguagePlan(task.id);
  // Audio sharing has its own targeted six-language lookup.
  // Full file-overview Drive scan is only needed when that panel is open.
  // Do NOT auto-start the huge course_files scan on opening a lesson.
  // The file overview has its own explicit refresh / expand control.
  showView("task-detail");
  requestTtsShareLinks(task.id);
}

let zhVideoFloatFrame=0;

function updateZhReviewVideoFloat(){
  if(zhVideoFloatFrame) return;
  zhVideoFloatFrame=requestAnimationFrame(()=>{
    zhVideoFloatFrame=0;
    const anchor=document.getElementById("zh-review-media-anchor");
    const bar=document.getElementById("zh-review-media-bar");
    if(!anchor || !bar) return;

    const desktop=window.innerWidth>900;
    const active=currentView==="review";
    if(!desktop || !active){
      bar.classList.remove("floating-video");
      anchor.style.height="";
      return;
    }

    const rect=anchor.getBoundingClientRect();
    const shouldFloat=rect.top<76;
    if(shouldFloat){
      if(!bar.classList.contains("floating-video")){
        anchor.style.height=bar.offsetHeight+"px";
        bar.classList.add("floating-video");
      }
    }else{
      bar.classList.remove("floating-video");
      anchor.style.height="";
    }
  });
}

window.addEventListener("scroll",updateZhReviewVideoFloat,{passive:true});
window.addEventListener("resize",updateZhReviewVideoFloat);

function openTaskReview(taskId){
  selectedTaskId=taskId;
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;

  const context=document.getElementById("review-task-context");
  context.innerHTML=
    '<b>'+escapeHtml(task.id)+'</b>'+
    '<span>第'+escapeHtml(task.period)+'期・'+escapeHtml(task.lesson)+'</span>'+
    '<small>'+escapeHtml(task.url)+'</small>';

  document.getElementById("current-time").textContent="--:--";
  setZhFinalizeEnabled(false);
  zhFreshSegments=[];
  zhDriveLoad=null;
  ++zhLoadGeneration;
  zhReviewLoading=true;
  zhReviewTotal=0;
  zhDirtySegmentIds=new Set();
  zhVisibleCount=ZH_RENDER_BATCH;
  zhActiveFilter="all";
  zhGithubSaveInFlight=false;
  zhGithubSaveQueued=false;
  zhGithubRevision=0;
  zhGithubLastSavedRevision=0;
  zhGithubSaveRevisionInFlight=0;

  // Do not restore an unversioned pre-import draft over the new Modal source.
  // Retain it independently before the first new-version load replaces cache.
  if(task.id==="P266-L03"){
    try{
      const old=localStorage.getItem(reviewCacheKey(task.id,"zh"));
      const key="soulkey:zh-pre-refresh-recovery:"+task.id;
      if(old&&!localStorage.getItem(key))localStorage.setItem(key,old);
    }catch(_){}
  }
  const cached=task.id==="P266-L03"||studioDriveReview(task.id)?null:readReviewCache(task.id,"zh");
  zhReviewCachedPreview=!!cached;
  if(cached){
    currentZhReviewAll=(cached.segments||[]).slice();
    renderSegments(currentZhReviewAll);
    setZhReviewLoadState("先顯示本機快取・同步 GitHub 最新版","working");
  }else{
    currentZhReview=[];
    currentZhReviewAll=[];
    document.getElementById("segment-list").innerHTML='<div class="empty">正在直接讀取 GitHub 人工定稿資料…</div>';
    setZhReviewLoadState("GitHub 直讀中…","working");
  }

  showView("review");
  mountReviewYouTubePlayer(task);
  window.setTimeout(updateZhReviewVideoFloat,0);
  loadZhReviewFromGithub(task.id);
  // Metadata-only check: never wait for Drive before rendering GitHub.
  if(bridgeAuthenticated && task.id!=="P266-L03" && !studioDriveReview(task.id)){
    jsonpBridgeRequest({action:"review_cache_status",task_id:task.id});
  }
}

function confirmNextStage(taskId){
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;
  if(!confirmedRemoteTaskIds.has(taskId)){
    alert("此課程尚未在 Google Sheets 中央控制表確認建立。\n\n請重新連線控制中心，並從「建立任務」重新送出課程網址，確認同步後再執行 Kaggle。");
    requestTasksFromControlCenter();
    return;
  }
  normalizeTask(task);
  const next=nextStageFor(task);
  if(!next) return;
  if(window.SoulKeyNativeUI?.isNative(task) &&
      ["multi","tts"].includes(next.key)){
    if(currentView!=="task-detail" || selectedTaskId!==task.id) openTaskDetail(task.id);
    window.SoulKeyNativeUI.refresh(task.id,true);
    document.getElementById("native-pipeline-panel")?.scrollIntoView({
      behavior:"smooth",block:"start"
    });
    return;
  }

  const currentRemote=remoteStageStatus(task,next.key);
  if(next.key==="zh" && currentRemote && currentRemote.status==="needs_review") return openTaskReview(task.id);

  // Cookies are an optional fallback only. Production source acquisition
  // now tries bgutil guest PO tokens / anonymous clients first, so missing
  // YOUTUBE_COOKIES_B64 must never block a normal Chinese-stage launch.
  if(next.key==="en-review") return openEnglishReview(task.id);

  let langs="";
  if(next.key==="multi"){
    const plan=normalizedLanguagePlan(task);
    langs=plan
      .filter(x=>x.language_code!=="en" && x.transcript_enabled && x.transcript_source==="ai")
      .map(x=>x.language_code)
      .join(",");
    if(!langs){
      alert("這堂課沒有勾選需要 AI 翻譯的其他語言。請先到「各國語言輸出設定」選擇語言，或等待真人翻譯文稿完成。");
      return;
    }
  }

  if(next.key==="tts"){
    const plan=normalizedLanguagePlan(task);
    langs=plan
      .filter(x=>x.audio_enabled && x.audio_source==="tts")
      .map(x=>x.language_code)
      .join(",");
    if(!langs){
      alert("這堂課沒有勾選需要 AI TTS 的語言。請先選擇音檔語言，或等待真人錄音完成。");
      return;
    }
  }

  const remote=remoteStageStatus(task,next.key);
  const retry=remote && ["error","stale"].includes(remote.status);

  const ok=confirm(
    task.id+"｜"+task.lesson+"\n\n"+
    (retry?"重新執行：":"確定執行下一步驟：")+"\n"+next.label+"？\n\n"+
    "確認後由中央選擇雲端運算路線；中文辨識優先 Modal。送出後以中央回執及實際成果判定進度。"
  );
  if(!ok) return;

  const dispatchStage=next.key==="zh" ? "zh" : next.key;
  const sent=submitBridgePost({
    action:"run_stage",
    task_id:task.id,
    stage:dispatchStage,
    lang:"",
    langs
  });

  if(!sent){
    alert("尚未設定 Apps Script Web App URL 或 Bridge Key。");
    return;
  }

  // Transport submission is not a confirmed dispatch receipt.
  task.status="已送出請求，等待中央確認："+next.label;
  save(STORE.tasks,tasks);
  renderTasks();

  if(currentView==="task-detail" && selectedTaskId===task.id){
    renderTaskDetail(task);
  }

  window.setTimeout(()=>requestTaskStatuses(),1800);
}
function taskAtSchedulePosition(period,lessonNo){
  return tasks.find(t=>
    Number(t.period)===Number(period) &&
    Number(String(t.lesson||"").replace(/\D/g,""))===Number(lessonNo)
  ) || null;
}

function availableLegacyTaskId(period,lessonNo){
  const base="P"+period+"-L"+String(lessonNo).padStart(2,"0");
  if(!tasks.some(t=>String(t.id)===base)) return base;
  let n=2;
  while(tasks.some(t=>String(t.id)===base+"-R"+n)) n++;
  return base+"-R"+n;
}

function englishSourceLabel(mode){
  return mode==="youtube_cc"?"YouTube 英文 CC":mode==="zh_translate"?"中文定稿翻譯英文":"既有課程";
}

function syncEnglishSourceField(i,period,existing){
  const field=document.getElementById("english-source-"+i);
  const hint=document.getElementById("english-source-hint-"+i);
  if(!field||!hint)return;
  const key=period+"/"+(existing?.course_uid||existing?.id||"new");
  if(existing)field.value=existing.english_source||"";
  else if(field.dataset.slot!==key)field.value="youtube_cc";
  field.dataset.slot=key;
  field.disabled=!!existing;
  field.onchange=()=>{
    hint.textContent=existing
      ? "已建立，保留原稿和校稿進度。尚無英文稿時，可在英文校稿頁選擇來源。"
      : field.value==="zh_translate" ? "中文定稿後翻譯成英文，等候人工校稿。"
      : "僅抓取 YouTube 英文 CC。若無法取得，請到英文校稿頁重試或選擇翻譯。";
  };
  field.onchange();
}

function updateTaskCodes(){
  const period=Number(document.getElementById("period").value)||0;
  for(let i=1;i<=4;i++){
    const existing=taskAtSchedulePosition(period,i);
    syncEnglishSourceField(i,period,existing);
    const id=existing?.id || availableLegacyTaskId(period,i);
    const code=document.getElementById("task-code-"+i);
    if(code){
      code.textContent=existing
        ? ((existing.course_uid||id)+" · 已建立")
        : id;
    }
  }
}
document.getElementById("dashboard-period")?.addEventListener("change",e=>{
  selectedPeriod=Number(e.target.value)||null;
  renderTasks();
});

function populateScheduleUrls(){
  const period=Number(document.getElementById("period").value)||0;
  for(let i=1;i<=4;i++){
    const field=document.getElementById("youtube-url-"+i);
    if(field)field.value=String(taskAtSchedulePosition(period,i)?.url||"");
  }
}
document.getElementById("period").addEventListener("input",()=>{
  updateTaskCodes();
  populateScheduleUrls();
});

// Native Drive source editor: central receipt only, never saved locally.
const driveSourceRows=new Map();
const driveSourcePending=new Map();
function driveSourceMessage(i,text){
  document.getElementById("drive-source-status-"+i).textContent=text;
}
function resetCreationSourceField(i,kind){
  const period=Number(document.getElementById("period").value)||0;
  const existing=taskAtSchedulePosition(period,i);
  const input=document.getElementById(kind+"-source-url-"+i);
  const button=document.getElementById(kind+"-source-save-"+i);
  const fresh=bridgeAuthenticated&&bridgeCourseBundleSources&&!existing&&period>0;
  const slot=fresh?period+"/"+i:"";
  if(!fresh||input.dataset.creationSlot!==slot)input.value="";
  input.dataset.creationSlot=slot;
  input.disabled=!fresh;button.disabled=true;button.hidden=fresh;
  document.getElementById(kind+"-source-status-"+i).textContent=fresh?"建立課程時一併儲存":"尚未讀取";
}
function resetDriveSourceEditor(){
  for(const pending of driveSourcePending.values())window.clearTimeout(pending.timer);
  driveSourcePending.clear();driveSourceRows.clear();
  for(let i=1;i<=4;i++){
    resetCreationSourceField(i,"drive");
  }
}
function driveSourceRequest(i,action,fields){
  const id="drive-source-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  const period=Number(document.getElementById("period").value);
  const task=taskAtSchedulePosition(period,i);
  if(!bridgeAuthenticated||!bridgeDriveSourceEditor||!task||!confirmedRemoteTaskIds.has(task.id))return false;
  const input=document.getElementById("drive-source-url-"+i);
  const button=document.getElementById("drive-source-save-"+i);
  input.disabled=true;button.disabled=true;
  driveSourceMessage(i,action==="drive_source_get"?"中央讀取中…":"中央驗證並儲存中…");
  const timer=window.setTimeout(()=>{
    driveSourcePending.delete(id);driveSourceRows.delete(i);
    driveSourceMessage(i,"未收到中央確認，請重新讀取；尚未確認儲存。");
  },30000);
  driveSourcePending.set(id,{i,taskId:task.id,period,action,timer});
  if(!submitBridgePost({...fields,action,task_id:task.id,request_id:id})){
    window.clearTimeout(timer);driveSourcePending.delete(id);driveSourceRows.delete(i);
    driveSourceMessage(i,"控制中心未連線；未儲存。");return false;
  }
  return true;
}
function refreshDriveSourceEditor(){
  refreshCcSourceEditor();
  resetDriveSourceEditor();
  const period=Number(document.getElementById("period").value);
  const state=document.getElementById("drive-source-state");
  if(!Number.isInteger(period)||period<1){state.textContent="請先選擇有效期數。";return;}
  if(!bridgeAuthenticated){state.textContent="請先完成控制中心連線。";return;}
  if(!bridgeDriveSourceEditor){
    state.textContent="原始影片編輯器需等待中央控制中心版本更新，目前欄位不可儲存。";
    document.getElementById("drive-source-interim").hidden=false;
    return;
  }
  document.getElementById("drive-source-interim").hidden=true;
  state.textContent="新課程一次填好三個來源；已建立課程可另行修改。只在中央確認後顯示已儲存。";
  for(let i=1;i<=4;i++){
    if(taskAtSchedulePosition(period,i)&&!driveSourceRequest(i,"drive_source_get",{}))
      driveSourceMessage(i,"中央任務尚未確認");
  }
}
function receiveDriveSourceResult(data){
  const pending=driveSourcePending.get(data.request_id);
  if(!pending||data.task_id!==pending.taskId)return;
  window.clearTimeout(pending.timer);driveSourcePending.delete(data.request_id);
  if(Number(document.getElementById("period").value)!==pending.period||!bridgeAuthenticated)return;
  const i=pending.i;
  const input=document.getElementById("drive-source-url-"+i);
  const button=document.getElementById("drive-source-save-"+i);
  if(!data.ok){
    driveSourceRows.delete(i);
    const errors={course_identity_invalid:"中央 YouTube 網址無效，請先儲存正確網址",drive_file_access_denied:"無法讀取檔案，請確認 Google Drive 分享權限",
      drive_file_not_supported:"檔案不是可用音訊或影片，或大小超過3GB",
      active_worker_present:"此課程正在執行，暫時不可修改",
      existing_manuscript_protected:"已有逐字稿或定稿，禁止直接替換來源",
      invalid_google_drive_file_link:"請貼上有效 Google Drive 單一檔案網址",
      source_changed_refresh:"中央來源已變更，請重新讀取"};
    driveSourceMessage(i,(errors[data.error]||"中央未確認操作")+"；請重新讀取設定。");
    return;
  }
  const previous=driveSourceRows.get(i)||{};
  const row={url:String(data.url||""),course_uid:data.course_uid||previous.course_uid,
    youtube_id:data.youtube_id||previous.youtube_id,stale:!!data.stale};
  if(!row.course_uid||!row.youtube_id){driveSourceMessage(i,"中央課程識別未確認");return;}
  driveSourceRows.set(i,row);
  input.value=row.url;input.disabled=false;button.disabled=false;
  driveSourceMessage(i,row.stale?"YouTube 來源已變更，請重新確認原始影片":
    row.url?(pending.action==="drive_source_save"?"已儲存至中央":"已設定"):"尚未設定");
}
document.getElementById("drive-source-refresh").addEventListener("click",refreshDriveSourceEditor);
document.getElementById("period").addEventListener("input",resetDriveSourceEditor);
document.getElementById("period").addEventListener("input",resetCcSourceEditor);
document.getElementById("period").addEventListener("change",refreshDriveSourceEditor);
for(let i=1;i<=4;i++){
  document.getElementById("drive-source-save-"+i).addEventListener("click",()=>{
    const row=driveSourceRows.get(i);
    if(!row||!bridgeAuthenticated)return;
    const value=document.getElementById("drive-source-url-"+i).value.trim();
    if(value){
      try{
        const parsed=new URL(value);
        if(parsed.protocol!=="https:"||parsed.hostname!=="drive.google.com"||parsed.port||parsed.username||parsed.password)
          throw new Error("invalid");
      }catch(_){driveSourceMessage(i,"請貼上 Google Drive 檔案網址");return;}
    }else if(row.url&&!confirm("確定清除此堂原始影片設定？"))return;
    if(row.url&&value&&value!==row.url&&!confirm("確定更新此堂原始影片連結？"))return;
    driveSourceRequest(i,"drive_source_save",{course_uid:row.course_uid,youtube_id:row.youtube_id,
      expected_url:row.url,drive_source_url:value});
  });
}


// Independent CC source: no local drafts or automatic dispatch.
const ccSourceRows=new Map(),ccSourcePending=new Map();
function ccSourceMessage(i,msg){document.getElementById("cc-source-status-"+i).textContent=msg;}
function resetCcSourceEditor(){
  for(const x of ccSourcePending.values())window.clearTimeout(x.timer);
  ccSourcePending.clear();ccSourceRows.clear();
  for(let i=1;i<=4;i++){
    resetCreationSourceField(i,"cc");
  }
}
function ccSourceRequest(i,action,fields){
  const period=Number(document.getElementById("period").value),task=taskAtSchedulePosition(period,i);
  if(!bridgeAuthenticated||!bridgeCcSourceEditor||!task||!confirmedRemoteTaskIds.has(task.id))return false;
  const id="cc-source-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  document.getElementById("cc-source-url-"+i).disabled=true;
  document.getElementById("cc-source-save-"+i).disabled=true;
  ccSourceMessage(i,action==="cc_source_get"?"中央讀取中…":"中央儲存中…");
  const timer=window.setTimeout(()=>{
    ccSourcePending.delete(id);ccSourceRows.delete(i);ccSourceMessage(i,"未收到中央確認，請重新讀取。");
  },30000);
  ccSourcePending.set(id,{i,taskId:task.id,period,action,timer});
  if(!submitBridgePost({...fields,action,task_id:task.id,request_id:id})){
    window.clearTimeout(timer);ccSourcePending.delete(id);ccSourceRows.delete(i);
    ccSourceMessage(i,"控制中心未連線；未儲存。");return false;
  }
  return true;
}
function refreshCcSourceEditor(){
  resetCcSourceEditor();
  const state=document.getElementById("cc-source-state");
  if(!bridgeAuthenticated||!bridgeCcSourceEditor){
    state.textContent="CC 來源設定需中央控制中心連線及新版支援，目前不可儲存。";return;
  }
  state.textContent="CC 來源可與播放影片不同；留空使用播放影片。新課程隨建課一起儲存。";
  const period=Number(document.getElementById("period").value);
  for(let i=1;i<=4;i++)if(taskAtSchedulePosition(period,i)&&!ccSourceRequest(i,"cc_source_get",{}))ccSourceMessage(i,"中央任務尚未確認");
}
function receiveCcSourceResult(data){
  const p=ccSourcePending.get(data.request_id);
  if(!p||p.taskId!==data.task_id)return;
  window.clearTimeout(p.timer);ccSourcePending.delete(data.request_id);
  if(!bridgeAuthenticated||Number(document.getElementById("period").value)!==p.period)return;
  const i=p.i,input=document.getElementById("cc-source-url-"+i),button=document.getElementById("cc-source-save-"+i);
  if(!data.ok){
    ccSourceRows.delete(i);
    const errors={course_identity_invalid:"中央 YouTube 網址無效，請先儲存正確網址",invalid_cc_youtube_url:"請輸入有效 YouTube 網址",active_worker_present:"此堂任務執行中",
      existing_english_manuscript_protected:"已有英文字幕或稿件，為保護既有資料暫不可修改",
      source_changed_refresh:"中央設定已變更"};
    ccSourceMessage(i,(errors[data.error]||"中央未確認操作")+"；請重新讀取。");return;
  }
  if(!data.course_uid||!data.youtube_id){ccSourceMessage(i,"課程識別未確認");return;}
  const row={url:String(data.url||""),course_uid:data.course_uid,youtube_id:data.youtube_id,stale:!!data.stale};
  ccSourceRows.set(i,row);input.value=row.url;input.disabled=false;button.disabled=false;
  ccSourceMessage(i,row.stale?"播放影片已變更，請重新確認 CC 來源":row.url?
    (p.action==="cc_source_save"?"已儲存至中央":"已設定"):"尚未設定");
}
for(let i=1;i<=4;i++)document.getElementById("cc-source-save-"+i).addEventListener("click",()=>{
  const row=ccSourceRows.get(i);if(!row||!bridgeAuthenticated)return;
  const value=document.getElementById("cc-source-url-"+i).value.trim();
  if(value){
    try{const u=new URL(value);if(u.protocol!=="https:"||!["youtu.be","www.youtu.be","youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)||u.username||u.password||u.port)throw Error("invalid");}
    catch(_){ccSourceMessage(i,"請貼上有效 YouTube 網址");return;}
  }
  ccSourceRequest(i,"cc_source_save",{course_uid:row.course_uid,youtube_id:row.youtube_id,expected_url:row.url,cc_source_url:value});
});

let courseSavePending=null;
let courseSaveTimer=0;
function clearCourseSavePending(){
  window.clearTimeout(courseSaveTimer);
  const pending=courseSavePending;
  courseSavePending=null;
  if(pending?.button) pending.button.disabled=false;
  return pending;
}
document.getElementById("task-form").addEventListener("submit",async e=>{
  e.preventDefault();
  if(!bridgeAuthenticated || bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    alert("請先在總覽連線控制中心並完成驗證。未連線不能新增、修改或暫存課程。");
    showView("dashboard");
    return;
  }

  const period=Number(document.getElementById("period").value);
  const note=document.getElementById("task-note").value.trim();
  const entries=[1,2,3,4]
    .map(i=>({
      lessonNo:i,
      english_source:document.getElementById("english-source-"+i)?.value,
      url:document.getElementById("youtube-url-"+i).value.trim(),
      drive_source_url:document.getElementById("drive-source-url-"+i)?.value?.trim()||"",
      cc_source_url:document.getElementById("cc-source-url-"+i)?.value?.trim()||""
    }))
    .filter(x=>x.url||x.drive_source_url||x.cc_source_url);

  if(!period || period<1){
    alert("請先填入正確的期數。");
    return;
  }

  if(!entries.length){
    alert("至少填入一堂課的 YouTube 網址即可。其他堂可以之後再補。");
    return;
  }

  const invalid=entries.find(x=>{
    const existing=taskAtSchedulePosition(period,x.lessonNo);
    if(existing?.url===x.url)return false;
    try{
      const u=new URL(x.url);
      if(u.protocol!=="https:"||u.username||u.password||u.port)return true;
      const id=["youtu.be","www.youtu.be"].includes(u.hostname)?u.pathname.split("/")[1]:
        ["youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)?
        (u.pathname==="/watch"?u.searchParams.get("v"):u.pathname.match(/^\/(?:shorts|live)\/([^/]+)\/?$/)?.[1]):"";
      return !/^[A-Za-z0-9_-]{11}$/.test(id||"");
    }catch(_){return true;}
  });
  if(invalid){alert("第"+invalid.lessonNo+"堂 YouTube 網址不完整，影片 ID 必須是11個字元。");return;}
  const replacements=entries.filter(x=>{
    const existing=taskAtSchedulePosition(period,x.lessonNo);
    return existing && existing.url && existing.url!==x.url;
  });

  if(replacements.length){
    const labels=replacements.map(x=>{
      const existing=taskAtSchedulePosition(period,x.lessonNo);
      return existing?.course_uid || existing?.id || ("第"+x.lessonNo+"堂");
    }).join("、");
    if(!confirm(labels+" 已經建立過。\n\n這次會用新的 YouTube 網址覆蓋原網址，確定要更新嗎？")){
      return;
    }
  }

  if(courseSavePending) return;
  const newEntries=entries.filter(entry=>!taskAtSchedulePosition(period,entry.lessonNo));
  if(newEntries.length && (!bridgeEnglishSourceChoice ||
     newEntries.some(entry=>!["youtube_cc","zh_translate"].includes(entry.english_source)))){
    alert("尚未確認控制中心支援英文來源選擇，請重新連線後再建立課程。");
    return;
  }
  const bundles=newEntries.filter(e=>e.drive_source_url||e.cc_source_url);
  if(bundles.length && (typeof bridgeCourseBundleSources==="undefined"||!bridgeCourseBundleSources)){
    alert("中央尚未支援建課同時儲存來源，請重新連線。");return;
  }
  for(const entry of bundles){
    for(const [kind,value] of [["drive",entry.drive_source_url],["cc",entry.cc_source_url]]){
      if(!value)continue;
      try{
        const u=new URL(value);
        const allowed=kind==="drive"?["drive.google.com"]:["youtu.be","www.youtu.be","youtube.com","www.youtube.com","m.youtube.com"];
        if(u.protocol!=="https:"||!allowed.includes(u.hostname)||u.username||u.password||u.port)throw Error("invalid");
      }catch(_){alert("第"+entry.lessonNo+"堂來源網址無效，請確認。");return;}
    }
  }
  const created=entries.map(entry=>{
    const existing=taskAtSchedulePosition(period,entry.lessonNo);
    return {
      id:existing?.id || availableLegacyTaskId(period,entry.lessonNo),
      period, lesson:"第"+entry.lessonNo+"堂", url:entry.url,
      ...(existing?{}:{english_source:entry.english_source,
        ...(entry.drive_source_url?{drive_source_url:entry.drive_source_url}:{}),
        ...(entry.cc_source_url?{cc_source_url:entry.cc_source_url}:{})}),
      note:note || existing?.note || "", course_uid:existing?.course_uid || ""
    };
  });
  const form=document.getElementById("task-form");
  const button=form.querySelector('[type="submit"]');
  courseSavePending={period, entries, note, button};
  if(button) button.disabled=true;
  const sentToCloud=submitBridgePost({
    action:"tasks_upsert", tasks_json:JSON.stringify(created)
  });
  if(!sentToCloud){
    clearCourseSavePending();
    alert("未能連線中央控制中心；未建立本機課程。");
    return;
  }
  courseSaveTimer=window.setTimeout(()=>{
    if(!courseSavePending) return;
    clearCourseSavePending();
    bridgeSyncRequestFailed("tasks_get","課程儲存未收到中央確認");
    alert("未收到中央確認，請重新連線並查閱正式課程清單，確認是否已建立後再操作。");
  },120000);
});


function renderTermCandidates(){
  const node=document.getElementById("term-candidate-body"),info=document.getElementById("term-candidates-state");
  if(!node||!info)return;
  info.textContent=!bridgeAuthenticated?"請先連線中央詞庫。":
    !centralTermsLoaded?"正在讀取候選詞…":
    centralTermCandidateError?"候選詞讀取失敗，已確認詞庫仍可使用。":
    "待確認 "+centralTermCandidates.length+" 筆；不阻擋課程。原始辨識短摘僅供判斷，並非已驗證語音。";
  node.innerHTML=centralTermCandidates.map(c=>{
    const seconds=Math.max(0,Math.floor(Number(c.start)||0));
    const time=Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
    return '<tr><td><b>'+escapeHtml(c.term)+'</b></td><td>'+escapeHtml(c.task+" · "+time)+'</td>'+
      '<td>'+escapeHtml(c.context)+'</td><td>'+escapeHtml(String(c.count))+'</td>'+
      '<td><button type="button" class="mini" data-term-candidate="'+escapeHtml(c.id)+'">核對</button> '+
      '<button type="button" class="mini" data-dismiss-candidate="'+escapeHtml(c.id)+'">忽略</button></td></tr>';
  }).join("");
  node.querySelectorAll("[data-term-candidate]").forEach(b=>b.onclick=()=>{
    const c=centralTermCandidates.find(x=>x.id===b.dataset.termCandidate);
    if(c)openTermDialog({name:c.term,candidate_id:c.id});
  });
  node.querySelectorAll("[data-dismiss-candidate]").forEach(b=>b.onclick=()=>{
    if(!bridgeAuthenticated||!window.confirm("忽略這筆候選？不會修改詞庫或課程。"))return;
    if(!submitBridgePost({action:"glossary_candidate_dismiss",candidate_id:b.dataset.dismissCandidate})){
      alert("未送出，請重新連線。");
    }
  });
}
document.getElementById("refresh-term-candidates")?.addEventListener("click",()=>{
  if(!bridgeAuthenticated){alert("請先連線中央詞庫。");return;}
  jsonpBridgeRequest({action:"glossary_list"});
});
function renderTerms(filter=""){
  renderTermCandidates();
  const q=filter.trim().toLowerCase();
  const local=oldTermNotes.filter(t=>!terms.some(x=>x.name===t.name&&x.en===t.en))
    .map(t=>({...t,status:"舊裝置紀錄・未確認",local:true}));
  const rows=terms.concat(local).filter(t=>
    !q||[t.name,t.category,t.en,t.aliases,t.description].join(" ").toLowerCase().includes(q)
  );
  const info=document.getElementById("central-terms-state");
  if(info)info.textContent=!bridgeAuthenticated?"尚未連線，無法確認中央詞庫。":
    !centralTermsLoaded?"正在讀取中央詞庫…":
    "中央詞庫共 "+terms.length+" 筆。已交付的文稿保留驗收時的詞庫版本。";
  document.getElementById("term-body").innerHTML=rows.map(t=>
    '<tr>'+
      '<td><b>'+escapeHtml(t.name)+'</b></td>'+
      '<td>'+escapeHtml(t.category||"")+'</td>'+
      '<td>'+escapeHtml(t.en||"—")+'</td>'+
      '<td>'+escapeHtml(t.aliases||"—")+'</td>'+
      '<td><span class="badge">'+escapeHtml(t.status)+'</span></td>'+
      '<td>'+(t.local?'<button type="button" class="mini" data-open-term="'+escapeHtml(t.id)+'">核對</button>':'<button type="button" class="mini" data-edit-term="'+escapeHtml(t.name)+'">編輯</button>')+'</td>'+
    '</tr>'
  ).join("");
  document.querySelectorAll("[data-edit-term]").forEach(b=>b.onclick=()=>{
    const t=terms.find(x=>x.name===b.dataset.editTerm);if(t)openTermDialog({...t,edit_existing:true});
  });
  document.querySelectorAll("[data-open-term]").forEach(b=>b.onclick=()=>{
    const t=oldTermNotes.find(x=>x.id===b.dataset.openTerm);
    if(t)openTermDialog(t);
  });
}
function displayCentralTerm(t){
  return {...t,aliases:t.aliases||"",
    status:t.locked&&t.en?"中央已鎖定":t.en?"中央詞庫":"待確認英文"};
}
function clearCentralTerms(){
  glossarySeq++;
  pendingTerms.forEach(p=>{
    window.clearTimeout(p.timer);
    p.button.disabled=false;
    p.button.textContent=p.label;
  });
  pendingTerms.clear();
  terms=[];
  centralTermCandidates=[];selectedTermCandidateId="";selectedTermEdit=null;centralTermCandidateError="";
  centralTermsLoaded=false;
  document.getElementById("stat-terms").textContent="—";
  renderTerms(document.getElementById("term-search").value);
}
function saveCentralTerm(fields,button,onSuccess){
  const name=String(fields.name||"").trim();
  if(!bridgeAuthenticated||!name){
    alert(name?"請先連線控制中心，詞庫尚未更新。":"請輸入標準詞。");
    return false;
  }
  if(pendingTerms.has(name)){alert("這個詞正在等待中央確認。");return false;}
  const id="term-"+Date.now()+"-"+(++glossarySeq);
  const pending={id,name,button,fields,onSuccess,label:button.textContent};
  pendingTerms.set(name,pending);
  button.disabled=true;
  button.textContent="等待中央確認…";
  pending.timer=window.setTimeout(()=>finishCentralTerm({name,request_id:id,ok:false,error:"timeout"}),60000);
  try{
    if(submitBridgePost({action:"glossary_upsert",...fields,name,request_id:id}))return true;
  }catch(_){}
  finishCentralTerm({name,request_id:id,ok:false,error:"offline"});
  return false;
}
function finishCentralTerm(data){
  const pending=pendingTerms.get(data.name);
  if(!pending||pending.id!==data.request_id)return;
  pendingTerms.delete(data.name);
  window.clearTimeout(pending.timer);
  const {button,fields,onSuccess,label}=pending;
  button.disabled=false;button.textContent=label;
  const t=data.term;
  if(!data.ok||!t||t.name!==pending.name||fields.en&&fields.en!==t.en||
     fields.confirm_english&&t.locked!==true){
    const reasons={existing_translation_conflict_requires_review:"中央已有不同的英文譯法，已保留原值。請先核對詞庫。",
      existing_metadata_conflict:"說明或別名與中央記錄不同，已保留原值。",glossary_changed_reload:"詞庫已有新版本，請重新整理再編輯。",
      duplicate_glossary_term:"中央有同名詞彙，請先核對重複紀錄。",
      busy:"中央正在處理其他工作，請稍後再試。",invalid_glossary_term:"請檢查詞彙與欄位長度。",
      offline:"尚未連線，未送出詞彙。"};
    alert(reasons[data.error]||"尚未收到中央確認，請先重新讀取詞庫核對。");
    return;
  }
  glossarySeq++;
  if(data.candidate_id)centralTermCandidates=centralTermCandidates.filter(x=>x.id!==data.candidate_id);
  terms=terms.filter(x=>x.name!==t.name).concat(displayCentralTerm(t));
  renderTerms(document.getElementById("term-search").value);
  document.getElementById("stat-terms").textContent=centralTermsLoaded?terms.length:"—";
  onSuccess(t);
  if(!centralTermsLoaded)jsonpBridgeRequest({action:"glossary_list"});
}
document.getElementById("term-search").addEventListener(
  "input",e=>renderTerms(e.target.value)
);
const dlg=document.getElementById("term-dialog");
function openTermDialog(t={}){
  if(!bridgeAuthenticated){alert("請先連線中央詞庫。");return;}
  document.getElementById("term-form").reset();
  selectedTermCandidateId=String(t.candidate_id||"");
  selectedTermEdit=t.edit_existing?t:null;
  document.getElementById("term-name").readOnly=!!selectedTermEdit;
  for(const code of ["es","th","id","vi","km"]){document.getElementById("term-"+code).value=t.targets?.[code]||"";}
  const category=document.getElementById("term-category");
  if(t.category&&!Array.from(category.options).some(o=>o.value===t.category))category.add(new Option(t.category,t.category));
  for(const name of ["name","category","en","aliases","description"]){
    if(t[name])document.getElementById("term-"+name).value=t[name];
  }
  dlg.showModal();
}
document.getElementById("add-term").addEventListener("click",()=>openTermDialog());
document.getElementById("term-form").addEventListener("submit",e=>{
  if(e.submitter?.value==="cancel")return;
  e.preventDefault();
  const value=name=>document.getElementById("term-"+name).value.trim();
  const fields={name:value("name"),category:value("category"),en:value("en"),
    aliases:value("aliases"),description:value("description")};
  const targets=Object.fromEntries(["es","th","id","vi","km"].map(k=>[k,value(k)]));
  if(selectedTermEdit&&!window.confirm("確認更新詞庫？已完成的定稿及既有交付不會被覆蓋。"))return;
  const payload={...fields,candidate_id:selectedTermCandidateId,confirm_english:!!fields.en,targets:JSON.stringify(targets),
    edit_existing:!!selectedTermEdit,expected:selectedTermEdit?JSON.stringify(selectedTermEdit):""};
  saveCentralTerm(payload,document.getElementById("save-term"),()=>{
    if(dlg.open&&Object.keys(fields).every(k=>fields[k]===value(k))){
      dlg.close(); selectedTermCandidateId="";selectedTermEdit=null;
      document.getElementById("term-form").reset();
    }
  });
});

const demoSegments=[
  {time:"08:20",raw:"尤其是白楊棋裡面更是為法律主",text:"尤其是白陽期裡面更是為關法律主",flags:["changed"]},
  {time:"08:51",raw:"老母慈悲！暗猜鮮活！來跟你指點迷津",text:"老母慈悲！暗猜鮮活！來跟你指點迷津",flags:["uncertain"]},
  {time:"16:07",raw:"我們聽過一句成語叫做學護五車",text:"我們聽過一句成語叫做學富五車",flags:["changed"]},
  {time:"26:10",raw:"大家要扮演上善若水！胡園補缺就對了",text:"大家要扮演上善若水！扶圓補缺就對了",flags:["changed"]}
];

function segmentRowsHtml(items){
  return items.map((s,i)=>
    '<article class="zh-review-row '+(s.flags||[]).join(" ")+' '+(s.confirmed===true?"confirmed":"")+'" data-id="'+escapeHtml(s.id ?? i)+'" data-start="'+escapeHtml(s.start ?? 0)+'" data-end="'+escapeHtml(s.end ?? 0)+'" data-time="'+escapeHtml(s.time)+'">'+
      '<div class="zh-review-row-meta">'+
        '<span>#'+escapeHtml((s.id ?? i)+1)+'</span>'+
        '<span>'+escapeHtml(s.time)+'</span>'+
        '<span class="zh-review-flags">'+(s.flags||[]).map(x=>x==="uncertain"?"⚠ 待人工確認":"AI 已修改").join(" · ")+'</span>'+
      '</div>'+
      '<div class="zh-review-pair">'+
        '<div class="zh-asr-source">'+escapeHtml(s.raw)+'</div>'+
        '<textarea class="zh-polished-final">'+escapeHtml(s.text)+'</textarea>'+
      '</div>'+
      '<div class="segment-actions">'+
        '<button class="mini play-segment" type="button">▶ 聽這段</button>'+
        '<button class="mini term" type="button">加入詞庫</button>'+
        '<button class="mini confirm '+(s.confirmed===true?"confirmed":"")+'" type="button">'+(s.confirmed===true?"✓ 已確認":"確認此段")+'</button>'+
      '</div>'+
    '</article>'
  ).join("");
}

function filteredZhSegments(){
  if(zhActiveFilter==="all") return currentZhReviewAll;
  return currentZhReviewAll.filter(x=>(x.flags||[]).includes(zhActiveFilter));
}

function zhGithubPayload(){
  return {
    version:5,
    ...(selectedTaskId==="P266-L03"?{modal_review_revision:"49745660494"}:{}),
    task_id:selectedTaskId,
    total_segments:currentZhReviewAll.length,
    segments:currentZhReviewAll.map(item=>({
      id:Number(item.id),
      start:Number(item.start||0),
      end:Number(item.end||0),
      time:String(item.time||formatClock(item.start)),
      raw:String(item.raw||""),
      text:String(item.text||""),
      flags:Array.isArray(item.flags)?item.flags:[],
      confirmed:item.confirmed===true,
      source_en:String(item.source_en||""),
      en_text:String(item.en_text||item.source_en||""),
      en_confirmed:item.en_confirmed===true
    }))
  };
}

function queueZhGithubSave(){
  if(!selectedTaskId) return false;

  if(zhGithubSaveInFlight){
    zhGithubSaveQueued=true;
    setZhReviewLoadState("GitHub 同步中・最新確認已排隊","working");
    return true;
  }

  zhGithubSaveInFlight=true;
  zhGithubSaveQueued=false;
  zhGithubSaveRevisionInFlight=zhGithubRevision;
  setZhReviewLoadState("正在同步確認狀態到 GitHub…","working");

  const sent=submitBridgePost({
    action:"review_share_draft_save",
    task_id:selectedTaskId,
    payload_json:JSON.stringify(zhGithubPayload())
  });

  if(!sent){
    zhGithubSaveInFlight=false;
    setZhReviewLoadState("GitHub 同步失敗：尚未連線控制中心","error");
  }
  return sent;
}

function bindZhReviewRows(){
  document.querySelectorAll(".zh-review-row").forEach(seg=>{
    if(seg.dataset.bound==="1") return;
    seg.dataset.bound="1";
    seg.addEventListener("click",event=>{
      document.getElementById("current-time").textContent=seg.dataset.time||"--:--";
      if(event.target.closest("textarea,button,input,select,a")) return;
      seekReviewYouTube(Number(seg.dataset.start||0),false);
    });
    const playBtn=seg.querySelector(".play-segment");
    playBtn?.addEventListener("click",event=>{
      event.stopPropagation();
      seekReviewYouTube(Number(seg.dataset.start||0),true);
      document.querySelectorAll(".zh-review-row.playing").forEach(x=>x.classList.remove("playing"));
      seg.classList.add("playing");
    });
    const textarea=seg.querySelector(".zh-polished-final");
    textarea?.addEventListener("input",()=>{
      const id=Number(seg.dataset.id);
      const item=currentZhReviewAll.find(x=>Number(x.id)===id);
      if(item) item.text=String(textarea.value||"");
      zhDirtySegmentIds.add(id);
      writeReviewCache({task_id:selectedTaskId,kind:"zh",segments:currentZhReviewAll,saved_at:Date.now()});
    });
    const btn=seg.querySelector(".confirm");
    btn?.addEventListener("click",()=>{
      const id=Number(seg.dataset.id);
      const item=currentZhReviewAll.find(x=>Number(x.id)===id);
      if(!item) return;

      item.confirmed=item.confirmed!==true;
      zhGithubRevision++;
      writeReviewCache({
        task_id:selectedTaskId,
        kind:"zh",
        segments:currentZhReviewAll,
        saved_at:Date.now()
      });

      seg.classList.toggle("confirmed",item.confirmed===true);
      btn.classList.toggle("confirmed",item.confirmed===true);
      btn.textContent=item.confirmed===true?"✓ 已確認":"確認此段";
      queueZhGithubSave();
    });
  });
  document.getElementById("zh-load-more")?.addEventListener("click",()=>{
    zhVisibleCount+=ZH_RENDER_BATCH;
    renderZhVisible();
  });
}

function renderZhVisible(){
  const el=document.getElementById("segment-list");
  const filtered=filteredZhSegments();
  currentZhReview=filtered;
  if(!filtered.length){
    el.innerHTML='<div class="empty">沒有符合目前篩選條件的段落。</div>';
    return;
  }
  const visible=filtered.slice(0,zhVisibleCount);
  const more=filtered.length-visible.length;
  el.innerHTML=segmentRowsHtml(visible)+(more>0 ? '<div class="load-more-row"><button class="ghost" id="zh-load-more">再顯示 '+Math.min(ZH_RENDER_BATCH,more)+' 段（尚有 '+more+' 段）</button></div>' : "");
  document.getElementById("stat-uncertain").textContent=currentZhReviewAll.filter(x=>(x.flags||[]).includes("uncertain")).length;
  const confirmedCount=currentZhReviewAll.filter(x=>x.confirmed===true).length;
  setZhReviewLoadState(
    zhReviewLoading
      ? "GitHub 最新版仍在同步"
      : "全文已載入 "+currentZhReviewAll.length+" 段・目前顯示 "+visible.length+" 段・人工已確認 "+confirmedCount+" 段",
    zhReviewLoading ? "working" : "ok"
  );
  bindZhReviewRows();
}

function renderSegments(items,options={}){
  if(!options.preserveMaster){
    currentZhReviewAll=Array.isArray(items) ? items.slice() : [];
  }
  zhVisibleCount=ZH_RENDER_BATCH;
  renderZhVisible();
}
document.getElementById("load-demo")?.addEventListener(
  "click",()=>renderSegments(demoSegments)
);

document.querySelectorAll("[data-filter]").forEach(b=>b.addEventListener("click",()=>{
  if(zhReviewLoading){
    setZhReviewLoadState("GitHub 最新版仍在同步，完成後即可篩選","working");
    return;
  }
  document.querySelectorAll("[data-filter]").forEach(
    x=>x.classList.toggle("active",x===b)
  );
  zhActiveFilter=b.dataset.filter||"all";
  zhVisibleCount=ZH_RENDER_BATCH;
  renderZhVisible();
}));


document.getElementById("review-back-5")?.addEventListener("click",()=>{
  if(reviewYouTubeReady && reviewYouTubePlayer){
    seekReviewYouTube(Math.max(0,Number(reviewYouTubePlayer.getCurrentTime?.()||0)-5),true);
  }
});
document.getElementById("review-forward-5")?.addEventListener("click",()=>{
  if(reviewYouTubeReady && reviewYouTubePlayer){
    seekReviewYouTube(Number(reviewYouTubePlayer.getCurrentTime?.()||0)+5,true);
  }
});

document.getElementById("refresh-zh-review")?.addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  setZhReviewLoadState("手動重新抓取 GitHub 最新逐字稿…","working");
  loadZhReviewFromGithub(task.id,{retry:0});
});

document.getElementById("create-review-share")?.addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  const shareUrl=quickReviewUrl(task);

  const state=document.getElementById("review-share-state");
  const copied=()=>{
    if(state) state.textContent="已複製固定編輯連結";
  };

  if(navigator.clipboard && window.isSecureContext){
    navigator.clipboard.writeText(shareUrl).then(copied).catch(()=>{
      window.prompt("請複製這堂課的固定編輯連結：",shareUrl);
    });
  }else{
    window.prompt("請複製這堂課的固定編輯連結：",shareUrl);
  }
});

document.getElementById("create-en-review-share")?.addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  const shareUrl=quickReviewUrl(task,"en");
  const state=document.getElementById("en-review-share-state");
  const copied=()=>{
    if(state) state.textContent="已複製英文定稿固定連結";
  };

  if(navigator.clipboard && window.isSecureContext){
    navigator.clipboard.writeText(shareUrl).then(copied).catch(()=>{
      window.prompt("請複製這堂課的英文定稿連結：",shareUrl);
    });
  }else{
    window.prompt("請複製這堂課的英文定稿連結：",shareUrl);
  }
});



document.getElementById("finalize-zh").addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先從任務總覽選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  const ok=confirm(
    task.id+"｜"+task.lesson+"\n\n"+
    "確定中文逐字稿已人工確認完成並定稿？\n"+
    "定稿會寫回 Google Drive，之後 AI 白話文只使用這份 Final。"
  );
  if(!ok) return;

  if(zhReviewLoading){
    alert("GitHub 最新逐字稿仍在同步，請等右上角顯示「GitHub 直讀完成」後再定稿。");
    return;
  }

  const segments=currentZhReviewAll.map(item=>({
    id:Number(item.id),
    start:Number(item.start||0),
    end:Number(item.end||0),
    text:String(item.text||"").trim()
  }));

  if(!zhReviewHasCompleteCoverage()){
    alert("中文逐字稿尚未完整載入："+segments.length+"/"+zhReviewTotal+
      " 段。未送出定稿，請重新抓取全部內容。");
    return;
  }

  if(zhFinalizePending){
    alert("上一筆中文定稿仍在核對中，請勿重複送出。");
    return;
  }
  backupZhFinalDraft(task.id,currentZhReviewAll);
  const requestId="zh-final-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  zhFinalizePending={taskId:task.id,requestId};
  const sent=submitBridgePost({
    action:"review_save",
    task_id:task.id,
    kind:"zh",
    request_id:requestId,
    ...(task.id==="P266-L03"?{modal_review_revision:"49745660494"}:{}),
    segments_json:JSON.stringify(segments),
    terms_json:"[]"
  });
  if(!sent){
    resetZhFinalizeUi(task.id,"尚未連線控制中心，定稿未送出；本頁稿件已保留。",false);
    return;
  }
  setZhFinalizeEnabled(false);
  document.getElementById("finalize-zh").textContent="正在儲存…";
  setZhReviewLoadState("正在寫入 Google Drive，確認成功前不會離開本頁。","working");
  zhFinalizeTimer=window.setTimeout(()=>{
    if(zhFinalizePending?.requestId!==requestId)return;
    resetZhFinalizeUi(task.id,"未收到儲存回應；請先核對中央狀態再重試，本機稿件已保留。",false);
    requestTaskStatuses();
  },180000);
  window.setTimeout(()=>requestTaskStatuses(),8000);
});


const demoVernacularReview = [
  {
    id: 12,
    time: "08:20",
    original: "尤其是白陽期裡面，更是為關法律主。",
    vernacular: "尤其在白陽期，更要依循關法律主所指示的方向來修辦。"
  },
  {
    id: 13,
    time: "08:51",
    original: "老母慈悲，來跟你指點迷津。",
    vernacular: "老母慈悲地指引我們，在迷惘時找到正確方向。"
  },
  {
    id: 14,
    time: "09:14",
    original: "欲成佛道，當要先行佛事。",
    vernacular: "若想成就佛道，就應先從實際去行佛事、利益眾生做起。"
  }
];

function openVernacularReview(taskId){
  selectedTaskId=taskId;
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;

  const context=document.getElementById("vernacular-review-task-context");
  context.innerHTML=
    '<b>'+escapeHtml(task.id)+'</b>'+
    '<span>第'+escapeHtml(task.period)+'期・'+escapeHtml(task.lesson)+'</span>'+
    '<small>'+escapeHtml(task.url)+'</small>';

  document.getElementById("vernacular-review-list").innerHTML='<div class="empty">正在讀取白話文資料…</div>';
  showView("vernacular-review");
  requestReviewData(task.id,"vernacular");
}

function renderVernacularReview(items){
  currentVernacularReview=items;
  const list=document.getElementById("vernacular-review-list");
  if(!list) return;

  list.innerHTML=items.map(item=>
    '<article class="vernacular-review-row" data-vernacular-segment="'+item.id+'" data-start="'+escapeHtml(item.start ?? 0)+'" data-end="'+escapeHtml(item.end ?? 0)+'">'+
      '<div class="en-review-meta"><span>#'+item.id+'</span><span>'+escapeHtml(item.time)+'</span></div>'+
      '<div class="vernacular-review-pair">'+
        '<div class="zh-source">'+escapeHtml(item.original)+'</div>'+
        '<textarea class="vernacular-draft">'+escapeHtml(item.vernacular)+'</textarea>'+
      '</div>'+
      '<div class="segment-actions">'+
        '<button class="mini confirm" data-confirm-vernacular-segment="'+item.id+'">確認此段</button>'+
      '</div>'+
    '</article>'
  ).join("");

  document.querySelectorAll("[data-confirm-vernacular-segment]").forEach(btn=>{
    btn.addEventListener("click",()=>{
      const row=btn.closest(".vernacular-review-row");
      row.classList.add("confirmed");
      btn.textContent="已確認";
      btn.disabled=true;
    });
  });
}

document.getElementById("load-vernacular-demo")?.addEventListener(
  "click",()=>renderVernacularReview(demoVernacularReview)
);

document.getElementById("finalize-vernacular")?.addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先從任務總覽選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;

  const ok=confirm(
    task.id+"｜"+task.lesson+"\n\n"+
    "確定白話文已人工確認完成並定稿？\n"+
    "定稿會寫回 Google Drive，英文翻譯會優先使用這份 Final。"
  );
  if(!ok) return;

  const segments=[...document.querySelectorAll("#vernacular-review-list .vernacular-review-row")].map(row=>({
    id:Number(row.dataset.vernacularSegment),
    start:Number(row.dataset.start||0),
    end:Number(row.dataset.end||0),
    text:String(row.querySelector(".vernacular-draft")?.value||"").trim()
  }));

  if(!segments.length){
    alert("目前沒有可定稿的白話文段落。");
    return;
  }

  submitBridgePost({
    action:"review_save",
    task_id:task.id,
    kind:"vernacular",
    segments_json:JSON.stringify(segments),
    terms_json:"[]"
  });

  task.status="白話文定稿儲存中";
  save(STORE.tasks,tasks);
  alert("已送出白話文 Final。系統確認寫入後會自動解鎖英文翻譯。");
  openTaskDetail(task.id);
  window.setTimeout(()=>requestTaskStatuses(),1500);
});

const demoEnglishReview = [
  {
    id: 12,
    time: "08:20",
    original: "尤其是白陽期裡面，更是為關法律主。",
    vernacular: "尤其在白陽期，更要把修辦的方向確立清楚。",
    en: "Especially in the White Yang Era, we need to clearly establish the direction of cultivation and Tao propagation.",
    terms: [
      {zh:"白陽期", en:"White Yang Era"},
      {zh:"修辦", en:"cultivation and Tao propagation"}
    ]
  },
  {
    id: 13,
    time: "08:51",
    original: "感恩天恩師德，各位前賢一路成全。",
    vernacular: "我們感恩天恩師德，也感謝各位前賢一路以來的成全。",
    en: "We are grateful for Heaven's grace and our Teacher's virtue, and for the support of all senior predecessors along the way.",
    terms: [
      {zh:"天恩師德", en:"Heaven's grace and our Teacher's virtue"},
      {zh:"前賢", en:"senior predecessors"}
    ]
  },
  {
    id: 14,
    time: "09:14",
    original: "修道不是只有自己明白，也要懂得渡化眾生。",
    vernacular: "修道不只是自己明白道理，也要懂得如何引導、渡化他人。",
    en: "Cultivating the Tao is not only about understanding it ourselves; we also need to know how to guide and transform others.",
    terms: [
      {zh:"修道", en:"cultivating the Tao"},
      {zh:"渡化", en:"guide and transform"}
    ]
  }
];

function englishReviewItemsFromGithub(payload,fromEnglishCache=false){
  // An en.json is a persisted passage layout (AI Final or human draft),
  // whereas zh.json is a sentence-level fallback that may need grouping.
  const prealigned=fromEnglishCache ||
    payload?.alignment_method==="english_sentence_chinese_time_v1";
  const segments=repairReviewTimings(
    Array.isArray(payload?.segments) ? payload.segments : []
  );

  return segments.map((item,i)=>{
    const zhText=String(item.text||"").trim();
    const sourceEn=String(item.source_en||"").trim();
    const editableEn=String(item.en_text===undefined||item.en_text===null ? sourceEn : item.en_text).trim();
    const pairs=terms
      .filter(t=>t && t.name && zhText.includes(String(t.name)))
      .map(t=>({zh:String(t.name),en:String(t.en||"")}));

    return {
      id:Number(item.id!==undefined?item.id:i),
      start:Number(item.start||0),
      end:Number(item.end||0),
      time:String(item.time||formatClock(item.start)),
      original:zhText,
      vernacular:"",
      en:editableEn,
      source_en:sourceEn,
      pre_aligned:prealigned,
      ids:Array.isArray(item.zh_ids) ? item.zh_ids.map(Number) : [Number(item.id??i)],
      en_confirmed:item.en_confirmed===true,
      terms:pairs
    };
  });
}

async function waitForEnglishCcRefresh(taskId,button,statusEl){
  return waitForAiEnglishTranslation(taskId,button,statusEl);
}

function englishSourceRequest(task,mode){
  if(!task?.course_uid||!bridgeEnglishSourceChoice){
    alert("請重新連線，確認本堂英文來源後再操作。");
    return null;
  }
  const previous=task.english_source||"";
  const changing=(previous||"youtube_cc")!==mode;
  if((changing||mode==="zh_translate")&&!confirm(
    task.lesson+"「"+(task.title||task.id)+"」"+(changing?"確定改用":"確定使用")+
    englishSourceLabel(mode)+"嗎？英文稿仍須人工校稿。"))return null;
  return {course_uid:task.course_uid,expected_url:task.url,expected_english_source:previous,
    english_source:mode,confirm_source_change:changing?"yes":"no"};
}

function dispatchEnglishCcRefresh(taskId,button,statusEl){
  if(!bridgeAuthenticated){if(statusEl)statusEl.textContent="請先連線控制中心。";return;}
  const current=tasks.find(x=>x.id===taskId);
  if(englishTranslationActive(remoteStageStatus(current,"en"))){
    waitForEnglishCcRefresh(taskId,button,statusEl);
    return;
  }
  const source=englishSourceRequest(current,"youtube_cc");
  if(!source)return;
  const sent=submitBridgePost({
    ...source,
    action:"run_stage",
    task_id:taskId,
    stage:"en",
    lang:"cc-refresh",
    langs:""
  });

  if(!sent){
    if(statusEl) statusEl.textContent="尚未連線 Apps Script 或缺少 Bridge Key。";
    return;
  }

  if(current){
    current.remoteStages=current.remoteStages||{};
    current.remoteStages.en={task_id:taskId,stage:"en",status:"queued",
      progress:"0",message:"已送出英文 CC 補抓"};
  }
  if(button){
    button.disabled=true;
    button.textContent="已送出補抓工作";
  }
  const ai=document.getElementById("translate-zh-en");
  if(ai)ai.disabled=true;
  if(statusEl) statusEl.textContent="已送出，僅擷取 YouTube 英文 CC。無法取得時會暫停，不會改用中文翻譯。";
  window.setTimeout(()=>requestTaskStatuses(),1200);
  waitForEnglishCcRefresh(taskId,button,statusEl);
}

const englishTranslationWatchers=new Map();
function englishTranslationActive(remote){
  return !!remote && ["queued","running","delayed","pending"].includes(remote.status);
}
async function waitForAiEnglishTranslation(taskId,button,statusEl){
  const previous=englishTranslationWatchers.get(taskId);
  if(previous) previous.cancelled=true;
  const token={cancelled:false};
  englishTranslationWatchers.set(taskId,token);
  try{
    while(!token.cancelled && button?.isConnected && statusEl?.isConnected){
      if(!bridgeAuthenticated){
        statusEl.textContent="控制中心未連線，已停止查詢；請重新連線確認中央任務狀態。";
        button.disabled=true;
        return;
      }
      const task=tasks.find(x=>x.id===taskId);
      const remote=remoteStageStatus(task,"en");
      button.disabled=true;
      button.textContent="英文任務已送出";
      if(remote && ["done","needs_review"].includes(remote.status)){
        statusEl.textContent="英文校正稿已就緒，正在讀取中央資料…";
        requestReviewData(taskId,"en",0);
        return;
      }
      if(remote && ["error","stale"].includes(remote.status)){
        statusEl.textContent=task?.english_source==="zh_translate"
          ? "英文翻譯未完成，請重試。"
          : "未取得可用的 YouTube 英文 CC。已暫停，未使用中文翻譯。請重試或自行選擇中文定稿翻譯英文。";
        button.disabled=false;
        const cc=document.getElementById("refresh-en-cc");
        const ai=document.getElementById("translate-zh-en");
        if(cc){cc.disabled=false;cc.textContent="重新嘗試擷取 CC";}
        if(ai){ai.disabled=false;ai.textContent="改用中文 → 英文 AI 翻譯";}
        return;
      }
      if(remote?.status==="running"){
        const measured=measuredEnglishDraftProgress(remote);
        const message=String(remote.message||"").replace(/^Gemini en 執行中$/,"舊版英文 AI 草稿工作執行中");
        statusEl.textContent=measured||("英文稿處理中（尚無實測百分比）"+(message?"："+message:""));
      }else{
        statusEl.textContent=remote?.status==="delayed"?"等待服務恢復，中央任務尚未完成。":"已送出，等待中央工作佇列；請勿重複送出。";
      }
      requestTaskStatuses();
      await new Promise(resolve=>setTimeout(resolve,12000));
    }
  }finally{
    if(englishTranslationWatchers.get(taskId)===token) englishTranslationWatchers.delete(taskId);
  }
}

function dispatchAiEnglishTranslation(taskId,button,statusEl){
  if(!bridgeAuthenticated){if(statusEl)statusEl.textContent="請先連線控制中心。";return;}
  const current=tasks.find(x=>x.id===taskId);
  if(englishTranslationActive(remoteStageStatus(current,"en"))){
    waitForAiEnglishTranslation(taskId,button,statusEl);
    return;
  }
  const source=englishSourceRequest(current,"zh_translate");
  if(!source)return;
  const sent=submitBridgePost({
    ...source,
    action:"run_stage",
    task_id:taskId,
    stage:"en",
    lang:"",
    langs:""
  });

  if(!sent){
    if(statusEl) statusEl.textContent="尚未連線 Apps Script 或缺少 Bridge Key。";
    return;
  }

  const task=tasks.find(x=>x.id===taskId);
  if(task){
    task.remoteStages=task.remoteStages||{};
    task.remoteStages.en={
      task_id:taskId,
      stage:"en",
      status:"queued",
      progress:"0",
      message:"已送出中文 → 英文 AI 翻譯"
    };
    task.status="排隊中：中文 → 英文";
    save(STORE.tasks,tasks);
  }

  if(button){
    button.disabled=true;
    button.textContent="已送出中文 → 英文";
  }
  const cc=document.getElementById("refresh-en-cc");
  if(cc)cc.disabled=true;
  if(statusEl){
    statusEl.textContent="已送出。來源為中文 Final，不需要重新跑 ASR 或中文校稿。";
  }

  window.setTimeout(()=>requestTaskStatuses(),1200);
  waitForAiEnglishTranslation(taskId,button,statusEl);
}

function showNoEnglishCcFallback(taskId){
  const list=document.getElementById("en-review-list");
  if(!list) return;

  const selected=tasks.find(t=>t.id===taskId)?.english_source||"youtube_cc";
  list.innerHTML=
    '<div class="empty">'+
      '<b>目前尚未取得可用英文稿。</b>'+
      '<br><br>英文來源為「'+englishSourceLabel(selected)+'」。'+
      (selected==="youtube_cc"?"擷取失敗時會暫停，只有你確認後才會改用中文翻譯。":"將使用中文定稿翻譯英文。")+
      '英文稿仍須人工校正。'+
      '<br><br>'+
      '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">'+
        '<button class="'+(selected==="youtube_cc"?"primary":"ghost")+'" id="refresh-en-cc">'+
          (selected==="youtube_cc"?"重新抓取 YouTube 英文 CC":"改用 YouTube 英文 CC")+'</button>'+
        '<button class="'+(selected==="zh_translate"?"primary":"ghost")+'" id="translate-zh-en">'+
          (selected==="zh_translate"?"使用中文定稿翻譯英文":"改用中文定稿翻譯英文")+'</button>'+
      '</div>'+
      '<div class="muted" id="en-fallback-status" style="margin-top:12px"></div>'+
    '</div>';

  currentEnglishReview=[];

  const refreshBtn=document.getElementById("refresh-en-cc");
  const translateBtn=document.getElementById("translate-zh-en");
  const statusEl=document.getElementById("en-fallback-status");

  refreshBtn?.addEventListener("click",()=>{
    dispatchEnglishCcRefresh(taskId,refreshBtn,statusEl);
  });

  translateBtn?.addEventListener("click",()=>{
    dispatchAiEnglishTranslation(taskId,translateBtn,statusEl);
  });
  const remote=remoteStageStatus(tasks.find(x=>x.id===taskId),"en");
  if(englishTranslationActive(remote)){
    if(refreshBtn)refreshBtn.disabled=true;
    if(translateBtn)translateBtn.disabled=true;
    waitForAiEnglishTranslation(taskId,translateBtn,statusEl);
  }else if(remote?.status==="error" || remote?.status==="stale"){
    if(statusEl)statusEl.textContent="上次英文任務失敗："+String(remote.message||remoteStatusText(remote.status));
  }

}

function syncEnglishFinalizeButton(task){
  const button=document.getElementById("finalize-en");
  if(!button || !task) return;
  const finalized=englishFinalizedThisSession.has(task.id) ||
    remoteStageStatus(task,"en-review")?.status==="done";
  const pending=englishFinalizePendingTaskId===task.id;
  button.dataset.finalized=finalized?"1":"0";
  button.disabled=pending;
  button.textContent=pending
    ?"正在儲存…"
    :finalized?"✓ 已定稿・查看後續流程 →":"英文定稿";
}

function showEnglishDraftRecovery(taskId){
  const button=document.getElementById("en-review-restore-unsaved");
  if(button){button.hidden=true;button.onclick=null;}
}
function requestEnglishCloudOverrides(taskId){
  return jsonpBridgeRequest({
    action:"review_en_draft_status",task_id:taskId,include_edits:"1"
  });
}
async function openEnglishReview(taskId){
  if(!bridgeAuthenticated){
    setDashboardBridgeState("請先連線控制中心，才能編輯英文定稿。","error");
    showView("dashboard");
    return;
  }
  if(englishReviewOwner && englishReviewOwner!==String(taskId) &&
     (englishDraftSavePendingId!==null||englishReviewDirtyIds.size||
      englishDraftSaveQueuedIds.size||englishFinalizePendingTaskId===englishReviewOwner)){
    const owner=englishReviewOwner;
    // Never discard or transfer another lesson's edits on navigation.
    // Reopen the actual owner with its in-memory editor intact.
    if(englishDraftSavePendingId!==null||englishFinalizePendingTaskId===owner){
      alert(owner+" 的英文仍在等待中央儲存確認，已返回原課程。");
      return openEnglishReview(owner);
    }
    if(!confirm(owner+" 有尚未儲存的英文修改。\n\n確定：放棄這些未儲存修改，切換到 "+taskId+"。\n取消：返回 "+owner+" 繼續確認。\n已寫入 Google Drive 的內容不會刪除。")){
      return openEnglishReview(owner);
    }
    englishDraftSaveQueuedIds.clear();
    englishReviewDirtyIds.clear();
  }
  const resumeEditor=englishReviewOwner===String(taskId) &&
    currentEnglishReview.length>0 &&
    (englishReviewDirtyIds.size||englishDraftSavePendingId!==null||
     englishDraftSaveQueuedIds.size||englishFinalizePendingTaskId===String(taskId));
  if(englishReviewOwner!==String(taskId)){
    currentEnglishReview=[];
    englishReviewDirtyIds.clear();
    englishReviewOwner=String(taskId);
  }
  selectedTaskId=taskId;
  const task=tasks.find(x=>x.id===taskId);
  if(!task) return;

  const shareState=document.getElementById("en-review-share-state");
  if(shareState) shareState.textContent="";
  showEnglishDraftRecovery(taskId);
  requestEnglishCloudOverrides(taskId);
  // Reset the shared action on EVERY lesson switch. A previously finalized
  // lesson must never leave the next lesson with a disabled "已定稿" button.
  syncEnglishFinalizeButton(task);
  if(shareState && document.getElementById("finalize-en")?.dataset.finalized==="1"){
    shareState.textContent="此堂英文已定稿；可按右上角查看後續流程，不會重新覆蓋定稿。";
  }
  const context=document.getElementById("en-review-task-context");
  context.innerHTML=
    '<b>'+escapeHtml(task.id)+'</b>'+
    '<span>第'+escapeHtml(task.period)+'期・'+escapeHtml(task.lesson)+'</span>'+
    '<small>'+escapeHtml(task.url)+'</small>';

  const list=document.getElementById("en-review-list");
  if(resumeEditor){
    showView("en-review");
    renderEnglishReview(currentEnglishReview);
    if(shareState)shareState.textContent="已回到 "+taskId+" 原有編輯內容；請確認尚未儲存的段落。";
    if(englishDraftSavePendingId===null && !englishDraftSaveQueuedIds.size &&
       englishFinalizePendingTaskId!==String(taskId))requestReviewData(taskId,"en",0);
    return;
  }
  list.innerHTML='<div class="empty">正在讀取英文定稿快取…</div>';
  showView("en-review");

  // Instant repeat openings on this device: preview the last known English
  // passage layout, then independently reconcile the live GitHub snapshot.
  if(taskId==="P266-L03"){
    currentEnglishReview=[];
    try{localStorage.removeItem(reviewCacheKey(taskId,"en"));localStorage.removeItem(ENGLISH_DRIVE_ACK_PREFIX+taskId);}catch(_){}
    requestReviewData(taskId,"en",0);
    return;
  }
  if(Number((/^P(\d+)-/.exec(taskId)||[])[1])>=267){
    currentEnglishReview=[];
    list.innerHTML='<div class="empty">正在讀取 Drive 英文校稿進度…</div>';
    if(!requestReviewData(taskId,"en",0))
      list.innerHTML='<div class="empty">請先連線控制中心，再開啟英文校稿。</div>';
    return;
  }
  const preview=readReviewCache(taskId,"en");
  if(preview?.segments?.length){
    renderEnglishReview(englishReviewItemsFromGithub(preview,true));
    if(shareState) shareState.textContent="先顯示本機英文快取・正在檢查雲端最新版";
  }

  // A confirmed Drive save can precede GitHub cache propagation. Do not
  // replace acknowledged confirmations with a stale GitHub snapshot.
  let pendingDriveAck=null;
  try{
    pendingDriveAck=JSON.parse(localStorage.getItem(
      ENGLISH_DRIVE_ACK_PREFIX+taskId
    )||"null");
  }catch(_){}
  if(pendingDriveAck && String(pendingDriveAck.task_id||"")===String(taskId) &&
     Array.isArray(pendingDriveAck.segments) &&
     pendingDriveAck.segments.length){
    renderEnglishReview(englishReviewItemsFromGithub(
      {segments:pendingDriveAck.segments},true
    ));
    if(shareState){
      shareState.textContent=
        "英文確認已保存到 Google Drive；正在從 Drive 核對最新狀態。";
    }
    requestReviewData(taskId,"en",0);
    return;
  }

  // The English cache is the preferred authoritative layout. A missing cache
  // falls back to the Chinese review cache, then Drive, without two 7s waits.
  for(const kind of ["en","zh"]){
    try{
      const payload=await fetchReviewPayload(task.id,kind);
      if(selectedTaskId!==taskId) return;
      if(String(payload.task_id||"")!==String(taskId)) continue;
      const items=englishReviewItemsFromGithub(payload,kind==="en");
      if(items.length && items.some(x=>String(x.en||"").trim())){
        if(selectedTaskId!==taskId) return;
        if(englishDraftSavePendingId!==null || englishDraftSaveQueuedIds.size>0 ||
           englishReviewDirtyIds.size || englishFinalizePendingTaskId===String(taskId)){
          if(shareState) shareState.textContent=
            "英文確認正在儲存；已略過較舊的 GitHub 快取畫面";
          return;
        }
        renderEnglishReview(items);
        writeReviewCache({
          ...payload,task_id:taskId,kind:"en",
          segments:items.map(x=>({
            id:x.id,start:x.start,end:x.end,time:x.time,
            text:x.original,en_text:x.en,source_en:x.source_en,
            en_confirmed:x.en_confirmed,zh_ids:x.ids,pre_aligned:x.pre_aligned
          }))
        });
        if(shareState){
          const cachedVideo=String(payload.source_video_id||"").trim();
          const currentVideo=youtubeVideoIdFromUrl(task.url);
          const sourceDiffers=cachedVideo && currentVideo && cachedVideo!==currentVideo;
          shareState.textContent=sourceDiffers
            ? "提示：英文 CC 來自重新上傳前的影片；已依中文定稿整理成對照段落。若新片有剪輯變更，請先驗證影片來源。"
            : "已按中文 Final 時間軸載入完整的中英對照段落；正式儲存仍寫入 Google Drive";
        }
        // GitHub is a fast PREVIEW, not the manuscript source of truth.
        // Always fetch the latest Google Drive draft, even on another device.
        requestReviewData(taskId,"en",0);
        return;
      }
    }catch(err){
      console.warn("GitHub English review cache unavailable, using Drive:",err);
    }
  }

  if(selectedTaskId!==taskId) return;
  if(selectedTaskId===taskId && requestReviewData(taskId,"en",0)){
    list.innerHTML='<div class="empty">GitHub 尚未有英文稿，改從 Google Drive 載入…</div>';
    return;
  }
  list.innerHTML='<div class="empty">無法讀取英文稿。請檢查控制中心連線與 GitHub 快取。</div>';
}

function mergeEnglishTextParts(parts){
  const tokens=[];
  for(const raw of parts||[]){
    const text=String(raw||"").replace(/\s+/g," ").trim();
    if(!text) continue;
    const next=text.split(" ").filter(Boolean);
    if(!next.length) continue;

    let overlap=0;
    const max=Math.min(tokens.length,next.length,18);
    for(let size=max;size>0;size--){
      const left=tokens.slice(tokens.length-size).join(" ").toLowerCase();
      const right=next.slice(0,size).join(" ").toLowerCase();
      if(left===right){
        overlap=size;
        break;
      }
    }
    tokens.push(...next.slice(overlap));
  }
  return tokens.join(" ").replace(/\s+([,.;:!?])/g,"$1").trim();
}

function englishTokenKey(token){
  return String(token||"")
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g,"");
}

function englishLeadingOverlapCount(previousText,nextText){
  const previous=String(previousText||"").replace(/\s+/g," ").trim().split(" ").filter(Boolean);
  const next=String(nextText||"").replace(/\s+/g," ").trim().split(" ").filter(Boolean);
  const max=Math.min(previous.length,next.length,40);

  for(let size=max;size>=3;size--){
    const left=previous.slice(previous.length-size).map(englishTokenKey);
    const right=next.slice(0,size).map(englishTokenKey);
    if(left.some(x=>!x) || right.some(x=>!x)) continue;
    const phrase=left.join(" ");
    if(phrase.length<12) continue;
    if(phrase===right.join(" ")) return size;
  }
  return 0;
}

function trimLeadingEnglishOverlap(previousText,nextText){
  const text=String(nextText||"").replace(/\s+/g," ").trim();
  if(!text) return "";
  const tokens=text.split(" ").filter(Boolean);
  const overlap=englishLeadingOverlapCount(previousText,text);
  return overlap ? tokens.slice(overlap).join(" ").trim() : text;
}

function dedupeEnglishRows(rows,textGetter){
  let history="";
  let lastEnd=null;
  return (rows||[]).map((item,index)=>{
    const start=Number(item.start||0);
    const end=Number(item.end||start);
    const raw=String(textGetter(item,index)||"").replace(/\s+/g," ").trim();
    const closeEnough=lastEnd===null || start-lastEnd<=3.5;
    const cleaned=closeEnough ? trimLeadingEnglishOverlap(history,raw) : raw;
    if(cleaned) history=mergeEnglishTextParts([history,cleaned]);
    else if(raw && !history) history=raw;
    lastEnd=end;
    return {...item,__englishCleaned:cleaned};
  });
}

function englishSentenceEnded(text){
  return /[.!?][\"'’”\)\]]*$/.test(String(text||"").trim());
}

function groupEnglishReviewItems(items){
  const sourceRows=(Array.isArray(items)?items:[]).filter(Boolean);
  // Sentence boundaries have already been reconciled against the Chinese
  // Final timeline. Never regroup a verified 1:1 bilingual paragraph cache.
  if(sourceRows.length && sourceRows.every(item=>item.pre_aligned===true)){
    return sourceRows.map(item=>({
      ...item,
      ids:Array.isArray(item.ids)&&item.ids.length ? item.ids : [Number(item.id)]
    }));
  }
  const rows=dedupeEnglishRows(sourceRows,item=>item.en||"");
  const groups=[];
  let current=null;

  const flush=()=>{
    if(!current) return;
    current.en=mergeEnglishTextParts(current.enParts);
    current.source_en=mergeEnglishTextParts(current.sourceParts);
    current.original=current.originalParts.join("");
    delete current.enParts;
    delete current.sourceParts;
    delete current.originalParts;
    groups.push(current);
    current=null;
  };

  rows.forEach((item,index)=>{
    const en=String(item.__englishCleaned||"").replace(/\s+/g," ").trim();
    const start=Number(item.start||0);
    const end=Number(item.end||start);

    if(!current){
      current={
        id:Number(item.id??index),
        ids:[Number(item.id??index)],
        start,
        end,
        time:item.time||"",
        enParts:[en],
        sourceParts:[String(item.source_en||en)],
        originalParts:[String(item.original||"")],
        terms:Array.isArray(item.terms)?item.terms.slice():[],
        en_confirmed:item.en_confirmed===true
      };
    }else{
      current.ids.push(Number(item.id??index));
      current.end=Math.max(current.end,end);
      current.enParts.push(en);
      current.sourceParts.push(String(item.source_en||en));
      current.originalParts.push(String(item.original||""));
      current.en_confirmed=current.en_confirmed && item.en_confirmed===true;
      (item.terms||[]).forEach(term=>{
        const key=String(term.zh||"")+"|||"+String(term.en||"");
        if(!current.terms.some(x=>String(x.zh||"")+"|||"+String(x.en||"")===key)){
          current.terms.push(term);
        }
      });
    }

    const merged=mergeEnglishTextParts(current.enParts);
    const next=rows[index+1];
    const nextGap=next ? Number(next.start||0)-current.end : Infinity;
    const duration=current.end-current.start;
    const shouldBreak=
      englishSentenceEnded(merged) ||
      merged.length>=900 ||
      duration>=60 ||
      nextGap>2.2 ||
      !next;

    if(shouldBreak) flush();
  });

  flush();
  return groups;
}

function englishReviewDraftPayload(){
  const task=tasks.find(x=>x.id===selectedTaskId);
  return {
    version:6,
    task_id:String(selectedTaskId||""),
    alignment_method:"english_sentence_chinese_time_v1",
    source_video_id:youtubeVideoIdFromUrl(task?.url||""),
    english_cc_available:true,
    english_cc_language:"en",
    english_cc_source:"youtube_or_ai_review",
    segments:(currentEnglishReview||[]).map((item,index)=>({
      id:Number(item.id??index),
      start:Number(item.start||0),
      end:Number(item.end||item.start||0),
      time:String(item.time||formatClock(item.start)),
      raw:"",
      text:String(item.original||""),
      confirmed:true,
      source_en:String(item.source_en||item.en||""),
      en_text:String(item.en||""),
      en_confirmed:item.en_confirmed===true,
      pre_aligned:item.pre_aligned===true || Array.isArray(item.ids),
      zh_ids:(Array.isArray(item.ids)&&item.ids.length
        ? item.ids : [Number(item.id??index)]).map(Number)
    }))
  };
}

function markEnglishConfirmResult(id,saved,message=""){
  const row=document.querySelector(
    '#en-review-list .en-review-row[data-en-segment="'+String(id)+'"]'
  );
  const button=row?.querySelector("[data-confirm-en-segment]");
  const item=currentEnglishReview.find(x=>Number(x.id)===Number(id));
  if(!item || !button) return;
  item.en_confirmed=!!saved;
  row.classList.toggle("confirmed",!!saved);
  button.classList.toggle("confirmed",!!saved);
  button.textContent=saved?"✓ 已確認":(message||"重試確認");
  button.disabled=!!saved;
}

function englishSavedPayloadSnapshot(){
  // Used only after a real backend ACK. Never mark unsaved pending edits
  // as durable when a different row is still queued.
  return JSON.parse(JSON.stringify(englishReviewDraftPayload()));
}

function englishDraftQueueCount(){
  return englishDraftSavePendingIds.size+englishDraftSaveQueuedIds.size;
}
function finishEnglishReviewDraftSave(data){
  const currentId=String(englishReviewOwner||"");
  if(currentId!==String(data.task_id||"") ||
     englishDraftSavePendingId===null ||
     !englishDraftSaveRequestId ||
     String(data.request_id||"")!==englishDraftSaveRequestId) return;
  const state=document.getElementById("en-review-share-state");
  const pendingIds=[...englishDraftSavePendingIds];
  const submitted=englishDraftSavedSnapshot;
  englishDraftSavePendingId=null;
  englishDraftSavePendingIds=new Set();
  englishDraftSavedSnapshot=null;
  englishDraftSaveRequestId="";
  window.clearTimeout(englishDraftSaveWatchdog);
  if(data.ok){
    const byId=new Map((submitted?.segments||[]).map(x=>[Number(x.id),x]));
    pendingIds.forEach(id=>{
      const saved=byId.get(id);
      const current=currentEnglishReview.find(x=>Number(x.id)===id);
      const unchanged=!!saved && !!current && current.en_confirmed===true &&
        String(current.en||"")===String(saved.en_text||"");
      markEnglishConfirmResult(id,unchanged,unchanged?"":"確認此句");
      if(unchanged) englishReviewDirtyIds.delete(id);
    });
    if(submitted && Array.isArray(submitted.segments)){
      const ack={...submitted,
        draft_saved_at:String(data.saved_at||new Date().toISOString()),
        github_synced:data.github_synced!==false};
      try{
        // Save the exact server-acknowledged version, not later unsent edits.
        if(!englishReviewDirtyIds.size && !englishDraftSaveQueuedIds.size){
          localStorage.setItem(ENGLISH_DRIVE_ACK_PREFIX+currentId,
            JSON.stringify(ack));
          localStorage.removeItem(ENGLISH_UNCONFIRMED_BACKUP_PREFIX+currentId);
        }
        // This ACK attests the confirmed row(s) only. Unsent rows in a
        // full snapshot must never be advertised as Drive-confirmed.
      }catch(_){}
    }
    if(state) state.textContent="本批 "+pendingIds.length+
      " 筆英文已通過 Google Drive 回讀驗證"+(englishDraftSaveQueuedIds.size
        ?"；繼續儲存後續確認…":"");
  }else{
    pendingIds.forEach(id=>markEnglishConfirmResult(id,false,"重試確認"));
    if(state) state.textContent="本批儲存失敗："+String(data.message||data.error||"未知錯誤")+
      "。英文文字仍保留在本頁，請按「重試確認」。";
  }
  if(data.ok && bridgeAuthenticated && String(selectedTaskId||"")===currentId &&
     englishDraftSaveQueuedIds.size){
    const next=englishDraftSaveQueuedIds.values().next().value;
    window.setTimeout(()=>{
      if(bridgeAuthenticated && String(selectedTaskId||"")===currentId &&
         englishReviewOwner===currentId)saveEnglishReviewDraft(next);
      else if(englishReviewOwner===currentId){
        englishDraftSaveQueuedIds.forEach(id=>markEnglishConfirmResult(id,false,"重試確認"));
        englishDraftSaveQueuedIds.clear();
      }
    },0);
  }else if(englishDraftSaveQueuedIds.size){
    englishDraftSaveQueuedIds.forEach(id=>markEnglishConfirmResult(id,false,"重試確認"));
    englishDraftSaveQueuedIds.clear();
  }
}
function saveEnglishReviewDraft(confirmedId){
  if(!bridgeAuthenticated || englishReviewOwner!==String(selectedTaskId||"") || !selectedTaskId || !currentEnglishReview.length) return false;
  const id=Number(confirmedId);
  englishDraftSaveQueuedIds.add(id);
  if(englishDraftSavePendingId!==null){
    const state=document.getElementById("en-review-share-state");
    if(state) state.textContent="前一批儲存中；其餘 "+
      englishDraftSaveQueuedIds.size+" 筆確認已排入佇列…";
    return true;
  }
  const ids=[...englishDraftSaveQueuedIds];
  englishDraftSaveQueuedIds.clear();
  englishDraftSavePendingIds=new Set(ids);
  englishDraftSavePendingId=ids[0];
  const currentId=selectedTaskId;
  const requestId=String(Date.now())+"-"+Math.random().toString(36).slice(2);
  englishDraftSaveRequestId=requestId;
  englishDraftSavedSnapshot=englishSavedPayloadSnapshot();
  englishDraftSavedSnapshot.save_request_id=requestId;
  englishDraftSavedSnapshot.confirmed_segment_ids=ids;
  const state=document.getElementById("en-review-share-state");
  if(state) state.textContent="正在將 "+ids.length+" 筆英文確認保存到 Google Drive…";
  // Google web apps can discard/never acknowledge large hidden iframe
  // form POSTs. Use a small, cross-origin no-CORS POST (no third-party
  // iframe/cookies) and authenticate success only via the Drive receipt GET.
  // The payload contains ONLY rows confirmed in this request.
  const selected=new Set(ids.map(Number));
  const compactPayload={
    ...englishDraftSavedSnapshot,
    segments:englishDraftSavedSnapshot.segments
      .filter(x=>selected.has(Number(x.id)))
      .map(x=>({
        ...x,
        base_request_id:String(
          englishCloudOverridesByTask[currentId]?.[String(x.id)]?.request_id||""
        )
      }))
  };
  const endpoint=bridgeEndpointValue();
  const secret=bridgeKeyValue();
  if(!endpoint || !secret || !bridgeAuthenticated){
    ids.forEach(x=>markEnglishConfirmResult(x,false,"重試確認"));
    englishDraftSavePendingId=null;
    englishDraftSavePendingIds=new Set();
    englishDraftSaveRequestId="";
    englishDraftSavedSnapshot=null;
    if(state) state.textContent="控制中心尚未連線；文字保留在本機。";
    return false;
  }
  const body=new URLSearchParams({
    action:"review_en_draft_save",task_id:currentId,
    bridge_key:secret,payload_json:JSON.stringify(compactPayload)
  });
  fetch(endpoint,{
    method:"POST",mode:"no-cors",credentials:"omit",
    body:body,redirect:"follow",cache:"no-store"
  }).catch(err=>{
    if(englishDraftSaveRequestId!==requestId)return;
    const state=document.getElementById("en-review-share-state");
    if(state)state.textContent="網路可能無法送出儲存請求；正在核對 Drive，尚未確認成功。";
    // The request might still be committed; the receipt probe decides.
  });
  const probe=()=>{
    if(englishReviewOwner===String(currentId) &&
       englishDraftSaveRequestId===requestId)
      jsonpBridgeRequest({
        action:"review_en_draft_status",task_id:currentId,
        request_id:requestId
      });
  };
  // POST iframe messages can be lost on mobile/cross-origin browsers.
  // Read a tiny, Drive-committed receipt independently over JSONP.
  [2000,6000,12000,22000,35000,45000].forEach(delay=>window.setTimeout(probe,delay));
  window.clearTimeout(englishDraftSaveWatchdog);
  englishDraftSaveWatchdog=window.setTimeout(()=>{
    if(englishDraftSaveRequestId!==requestId ||
       englishReviewOwner!==String(currentId)) return;
    const waiting=[...englishDraftSavePendingIds,...englishDraftSaveQueuedIds];
    waiting.forEach(x=>markEnglishConfirmResult(x,false,"重試確認"));
    englishDraftSavePendingId=null;
    englishDraftSavePendingIds=new Set();
    englishDraftSaveQueuedIds.clear();
    englishDraftSaveRequestId="";
    englishDraftSavedSnapshot=null;
    if(state) state.textContent="55秒內未收到 Drive 儲存憑證。文字已保存在本機，按鈕可重試；請先核對雲端避免重複修改。";
  },55000);
  return true;
}

function englishReviewDisplayChinese(text){
  // The upstream bilingual display sometimes joins an identical complete
  // paragraph twice. Fold ONLY exact adjacent duplicates in the UI; retain
  // the raw original in the manuscript and all saved payloads.
  const raw=String(text||"");
  const flat=raw.replace(/\s+/g,"").trim();
  if(flat.length>=24 && flat.length%2===0){
    const half=flat.length/2;
    if(flat.slice(0,half)===flat.slice(half))return flat.slice(0,half);
  }
  return raw;
}
function renderEnglishReview(items){
  if(englishReviewOwner!==String(selectedTaskId||"")) return;
  const protectedEditor=englishReviewDirtyIds.size||englishDraftSavePendingId!==null||
    englishDraftSaveQueuedIds.size||englishFinalizePendingTaskId===englishReviewOwner;
  const groupedItems=protectedEditor&&currentEnglishReview.length?
    currentEnglishReview.slice():groupEnglishReviewItems(items);
  const cloud=englishCloudOverridesByTask[selectedTaskId]||{};
  currentEnglishReview=groupedItems.map(row=>{
    const id=Number(row.id),edit=cloud[String(id)];
    if(!edit||englishReviewDirtyIds.has(id)||
       englishDraftSavePendingIds.has(id)||englishDraftSaveQueuedIds.has(id))
      return row;
    return {...row,en:String(edit.en_text),en_confirmed:edit.en_confirmed===true};
  });
  document.getElementById("en-review-head")?.classList.add("hide-vernacular");
  document.getElementById("en-review-list")?.classList.add("hide-vernacular");
  const list=document.getElementById("en-review-list");
  const termBox=document.getElementById("en-term-learning");
  if(!list || !termBox) return;

  list.innerHTML=currentEnglishReview.map((item,index)=>
    '<article class="en-review-row" data-en-segment="'+item.id+'" data-en-ids="'+escapeHtml(item.ids.join(","))+'" data-start="'+escapeHtml(item.start ?? 0)+'" data-end="'+escapeHtml(item.end ?? 0)+'">'+
      '<div class="en-review-meta">'+
        '<span>句 '+(index+1)+'</span><span>'+escapeHtml(item.time)+'</span>'+
        (item.ids.length>1 ? '<span>合併 '+item.ids.length+' 個原始片段</span>' : '')+
      '</div>'+
      '<div class="en-review-pair">'+
        '<div class="zh-source original-column">'+escapeHtml(englishReviewDisplayChinese(item.original))+'</div>'+
        '<textarea class="en-draft">'+escapeHtml(item.en)+'</textarea>'+
      '</div>'+
      '<div class="segment-actions">'+
        '<button class="mini confirm" data-confirm-en-segment="'+item.id+'" '+(item.en_confirmed?"disabled":"")+'>'+
          (item.en_confirmed?"已確認":"確認此句")+
        '</button>'+
      '</div>'+
    '</article>'
  ).join("");

  const pairs=[];
  groupedItems.forEach(item=>{
    (item.terms||[]).forEach(pair=>{
      const key=pair.zh+"|||"+pair.en;
      if(!pairs.some(x=>x.key===key)) pairs.push({...pair,key});
    });
  });

  termBox.innerHTML=pairs.map(pair=>{
    const existing=terms.find(t=>t.name===pair.zh);
    const current=existing && existing.en ? existing.en : "";
    const learned=!!(existing?.locked && current && current===pair.en);
    const mismatch=learned?groupedItems.filter(item=>(item.terms||[]).some(t=>t.zh===pair.zh)&&
      !String(item.en||"").toLowerCase().includes(current.toLowerCase())).length:0;
    return '<article class="term-learning-card '+(learned?"learned":"")+'">'+
      '<div><b>'+escapeHtml(pair.zh)+'</b><span>AI / 目前英文譯法</span></div>'+
      '<input value="'+escapeHtml(pair.en)+'" data-term-en-input="'+escapeHtml(pair.zh)+'">'+
      '<small>'+(current?'詞庫目前：'+escapeHtml(current):'詞庫尚未設定英文譯法')+'</small>'+
      (mismatch?'<small class="warn">有 '+mismatch+' 組未找到詞庫譯名，僅提示人工核對，不修改 CC。</small>':'')+
      '<button class="'+(learned?"ghost":"primary")+'" data-learn-term="'+escapeHtml(pair.zh)+'">'+
        (learned?"已學習":"確認並學習")+
      '</button>'+
    '</article>';
  }).join("");

  document.querySelectorAll("#en-review-list .en-review-row").forEach(row=>{
    const id=Number(row.dataset.enSegment);
    const item=currentEnglishReview.find(x=>Number(x.id)===id);
    const textarea=row.querySelector(".en-draft");
    const btn=row.querySelector("[data-confirm-en-segment]");

    if(item?.en_confirmed) row.classList.add("confirmed");

    // Keep the complete English paragraph visible beside the matching
    // Chinese text; fixed-height textareas hide the alignment while editing.
    const fitEnglishHeight=()=>{
      if(!textarea) return;
      textarea.style.height="auto";
      textarea.style.height=Math.max(112,textarea.scrollHeight+2)+"px";
    };
    fitEnglishHeight();

    textarea?.addEventListener("input",()=>{
      fitEnglishHeight();
      if(!item) return;
      item.en=textarea.value;
      item.en_confirmed=false;
      englishReviewDirtyIds.add(Number(item.id));
      row.classList.remove("confirmed");
      if(btn){
        btn.disabled=false;
        btn.textContent="確認此句";
      }
      const state=document.getElementById("en-review-share-state");
      if(state) state.textContent="有尚未確認的英文修改";
    });

    btn?.addEventListener("click",()=>{
      if(!item) return;
      item.en=String(textarea?.value||item.en||"").trim();
      item.en_confirmed=true;
      row.classList.add("confirmed");
      btn.textContent="儲存中…";
      btn.disabled=true;
      if(!saveEnglishReviewDraft(id)){
        item.en_confirmed=false;
        row.classList.remove("confirmed");
        btn.textContent="確認此句";
        btn.disabled=false;
      }
    });
  });

  document.querySelectorAll("[data-learn-term]").forEach(btn=>{
    const card=btn.closest(".term-learning-card");
    const input=card.querySelector("[data-term-en-input]");
    const zh=btn.dataset.learnTerm;
    input.addEventListener("input",()=>{
      card.classList.remove("learned");
      if(!btn.disabled)btn.textContent="確認並學習";
    });
    btn.addEventListener("click",()=>{
      const en=input.value.trim(),owner=String(selectedTaskId||"");
      if(!en){alert("請先輸入英文譯法。");return;}
      if(!owner||englishReviewOwner!==owner){alert("請重新載入這堂課的英文稿。");return;}
      saveCentralTerm({name:zh,en,confirm_english:true},btn,()=>{
        if(!btn.isConnected||String(selectedTaskId)!==owner||englishReviewOwner!==owner)return;
        if(input.value.trim()!==en){btn.textContent="確認並學習";return;}
        btn.textContent="已學習";
        btn.className="ghost";
        card.classList.add("learned");
        card.querySelector("small").textContent="中央已確認「"+en+"」";
      });
    });
  });
}

document.getElementById("toggle-en-vernacular")?.addEventListener("change",e=>{
  const hidden=!e.target.checked;
  document.getElementById("en-review-head")?.classList.toggle("hide-vernacular",hidden);
  document.getElementById("en-review-list")?.classList.toggle("hide-vernacular",hidden);
});

// English Final review is advisory for wording; never automatically change the manuscript.
function englishFinalizePrecheck(rows){
  const hard=[],warnings=[],seen=new Set();
  let previous=null;
  for(const item of rows||[]){
    const id=Number(item.id),start=Number(item.start),end=Number(item.end);
    const text=String(item.en||"").trim();
    if(!Number.isInteger(id)||seen.has(id)||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)
      hard.push("第 "+item.id+" 段：編號或時間軸不合法");
    seen.add(id);
    if(!text)warnings.push("第 "+id+" 段：英文空白，定稿後會略過");
    const normalize=t=>String(t||"").toLowerCase().replace(/\s+/g," ").trim();
    const sentences=text.split(/[.!?]+(?:\s+|$)/).map(normalize).filter(t=>t.length>=25);
    if(new Set(sentences).size!==sentences.length)warnings.push("第 "+id+" 段：疑似句子重複");
    if(previous){
      if(normalize(previous.en).length>=25&&normalize(previous.en)===normalize(text))
        warnings.push("第 "+previous.id+"、"+id+" 段：相鄰英文相同");
      if(start<Number(previous.end)-.25)warnings.push("第 "+id+" 段：時間軸重疊");
      if(start>Number(previous.end)+3)warnings.push("第 "+id+" 段：時間軸有間隔");
    }
    previous=item;
  }
  return {hard,warnings};
}

document.getElementById("finalize-en")?.addEventListener("click",()=>{
  if(!selectedTaskId){
    alert("請先從任務總覽選擇一堂課。");
    return;
  }

  const task=tasks.find(x=>x.id===selectedTaskId);
  if(!task) return;
  // A confirmed final is a navigation action, not a second Drive write.
  if(document.getElementById("finalize-en")?.dataset.finalized==="1" ||
     remoteStageStatus(task,"en-review")?.status==="done"){
    openTaskDetail(task.id);
    return;
  }

  if(!bridgeAuthenticated || englishReviewOwner!==String(selectedTaskId||"")){
    alert("尚未載入此堂課的正式英文內容，已禁止定稿。");
    return;
  }
  if(englishDraftSavePendingId!==null || englishDraftSaveQueuedIds.size){
    alert("逐句確認仍在儲存，請先完成中央確認再定稿。");
    return;
  }
  document.querySelectorAll("#en-review-list .en-review-row").forEach(row=>{
    const item=currentEnglishReview.find(
      x=>Number(x.id)===Number(row.dataset.enSegment)
    );
    if(item){
      item.en=String(row.querySelector(".en-draft")?.value||"").trim();
    }
  });

  const check=englishFinalizePrecheck(currentEnglishReview||[]);
  if(check.hard.length){
    alert("英文定稿前檢查未通過：\n"+check.hard.slice(0,10).join("\n")+"\n請修正後再定稿。");
    return;
  }
  if(check.warnings.length&&!confirm("英文定稿前提醒（不會自動改字）：\n"+
      check.warnings.slice(0,12).join("\n")+
      (check.warnings.length>12?"\n另有 "+(check.warnings.length-12)+" 項":"")+
      "\n\n確定已人工確認上述情況，可以繼續定稿？"))return;

  const segments=(currentEnglishReview||[]).map((item,index)=>({
    id:Number(item.id??index),
    start:Number(item.start||0),
    end:Number(item.end||item.start||0),
    text:String(item.en||"").trim()
  })).filter(x=>x.text);

  if(!segments.length){
    alert("目前沒有可定稿的英文段落。");
    return;
  }

  const ok=confirm(
    task.id+"｜"+task.lesson+"\n\n"+
    "確定英文稿已人工確認完成並定稿？\n"+
    "系統會先確認 Google Drive 寫入成功，再顯示完成。"
  );
  if(!ok) return;

  const button=document.getElementById("finalize-en");
  const state=document.getElementById("en-review-share-state");
  if(button){
    button.disabled=true;
    button.textContent="正在儲存…";
  }
  if(state) state.textContent="正在寫入 Google Drive English Final…";
  englishFinalizePendingTaskId=task.id;
  englishFinalizeSubmittedSegments=new Map(segments.map(row=>[Number(row.id),row.text]));
  englishFinalizePriorFinishedAt=String(
    remoteStageStatus(task,"en-review")?.finished_at || ""
  );
  window.clearTimeout(englishFinalizeWatchdog);
  // An Apps Script Drive write can take longer than iframe startup. A status
  // probe is an independent acknowledgement if cross-origin postMessage fails.
  englishFinalizeWatchdog=window.setTimeout(()=>{
    if(englishFinalizePendingTaskId!==task.id) return;
    const pending=document.getElementById("en-review-share-state");
    if(pending) pending.textContent=
      "仍在向 Google Drive 儲存／核對中。請勿再次提交，已保留本頁編輯內容。";
    requestTaskStatuses();
  },35000);
  window.setTimeout(()=>requestTaskStatuses(),8000);

  const sent=submitBridgePost({
    action:"review_save",
    task_id:task.id,
    kind:"en",
    segments_json:JSON.stringify(segments),
    // Only the explicit learning button changes central terminology.
    terms_json:"[]"
  });

  if(!sent){
    englishFinalizePendingTaskId="";
    window.clearTimeout(englishFinalizeWatchdog);
    if(button){
      button.disabled=false;
      button.textContent="英文定稿";
    }
    if(state) state.textContent="儲存失敗：Bridge 尚未連線";
  }
});

function submitBridgePost(fields){
  const endpoint=bridgeEndpointValue();
  const key=bridgeKeyValue();

  if(!endpoint || !key || !bridgeAuthenticated ||
     bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    setDashboardBridgeState("控制中心尚未驗證；已禁止所有儲存與修改。","error");
    return false;
  }

  if(fields && fields.action==="run_stage"){
    if(bridgeProtocolVersion<=0){
      alert("控制中心版本尚未驗證完成，請先按「連線控制中心」並等待顯示 Bridge 版本。");
      return false;
    }
    if(bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
      alert(
        "Apps Script 控制中心版本過舊（目前 "+bridgeProtocolVersion+
        "，需要 "+REQUIRED_BRIDGE_PROTOCOL+"）。請先重新部署 Code.gs；"+
        "系統已阻止送出可能使用錯誤協定的 Kaggle 工作。"
      );
      return false;
    }
  }

  // Every POST gets its own hidden iframe. Reusing one target causes two rapid
  // submissions (for example P255-L01 + P255-L02) to race, and the second
  // navigation can replace the first before Apps Script receives it.
  const target="soulkey-bridge-post-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  const frame=document.createElement("iframe");
  frame.name=target;
  frame.style.display="none";
  frame.setAttribute("aria-hidden","true");

  const form=document.createElement("form");
  form.method="POST";
  form.action=endpoint;
  form.target=target;
  form.style.display="none";

  const payload={...fields,bridge_key:key};
  for(const [name,value] of Object.entries(payload)){
    const input=document.createElement("input");
    input.type="hidden";
    input.name=name;
    input.value=String(value ?? "");
    form.appendChild(input);
  }

  document.body.appendChild(frame);
  document.body.appendChild(form);
  form.submit();
  // Previously the response iframe was destroyed after only 10 seconds.
  // Google Drive saves regularly take longer; removing the iframe discarded
  // the success event, leaving the button stuck at "正在儲存".
  const responseWindowMs=fields?.action==="native_pipeline_resume"?360000:
    fields?.action==="review_save"?180000:120000;
  window.setTimeout(()=>{
    form.remove();
    frame.remove();
  },responseWindowMs);
  return true;
}

function initBridgeClient(){
  const frame=document.getElementById("soulkey-status-bridge");
  if(!frame) return;

  const endpoint=bridgeEndpointValue();

  if(!endpoint) return;

  bridgeClientReady=false;
  const sep=endpoint.includes("?") ? "&" : "?";
  frame.src=endpoint+sep+"view=client&v=20260920-13";
}

function bridgeClientRequest(fields){
  const frame=document.getElementById("soulkey-status-bridge");
  const key=bridgeKeyValue();

  if(!frame || !frame.contentWindow || !bridgeClientReady || !key){
    return false;
  }

  frame.contentWindow.postMessage({
    source:"soulkey-studio",
    type:"bridge_request",
    request:{...fields,bridge_key:key}
  },"*");

  return true;
}

function bridgeSyncRequestFailed(action,reason){
  if(action==="status_health" || action==="tasks_get" || action==="native_pipeline_get" || action==="native_overview_get" || action==="native_recovery_receipt"){
    window.SoulKeyNativeUI?.connectionFailed();
    bridgeAuthenticated=false;clearCentralTerms();
    const humanReason=String(reason||"無法取得控制中心回應");
    setDashboardBridgeState(
      "無法同步控制中心："+humanReason+
      "。請稍後按「連線控制中心」重試；原本 Google Sheet 的資料不會消失。",
      "error"
    );
    const apiState=document.getElementById("api-state");
    if(apiState){
      apiState.textContent="控制中心無法連線";
      apiState.className="warn";
    }
  }
}

function jsonpBridgeRequest(fields){
  const endpoint=bridgeEndpointValue();
  const key=bridgeKeyValue();

  if(!endpoint || !key) return false;

  const callbackName="__soulkey_jsonp_"+Date.now()+"_"+Math.random().toString(36).slice(2);
  const script=document.createElement("script");
  const params=new URLSearchParams({
    ...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,String(v ?? "")])),
    bridge_key:key,
    callback:callbackName,
    _t:String(Date.now())
  });

  const action=String(fields.action||"");
  const shareTask=action==="tts_share_links"?String(fields.task_id||""):"";
  if(shareTask)ttsShareRequestIds[shareTask]=callbackName;
  const termVersion=action==="glossary_list"?glossarySeq:0;
  const timeoutMs=action==="status_health"?20000:
    action==="tasks_get"?45000:
      action==="native_overview_get"?45000:
        action==="native_recovery_receipt"?20000:
      action==="tts_share_links"?45000:
      action==="course_files"?45000:90000;
  let settled=false;
  let watchdog=0;
  const cleanup=()=>{
    if(settled) return false;
    settled=true;
    if(watchdog) window.clearTimeout(watchdog);
    try{delete window[callbackName];}catch(_){}
    script.remove();
    if(shareTask){
      if(ttsShareRequestIds[shareTask]!==callbackName)return false;
      delete ttsShareRequestIds[shareTask];
    }
    return true;
  };

  window[callbackName]=(data)=>{
    if(!cleanup()) return;
    if(action==="glossary_list"&&termVersion!==glossarySeq){
      if(bridgeAuthenticated&&!pendingTerms.size)jsonpBridgeRequest({action:"glossary_list"});
      return;
    }
    if(shareTask && (data?.type!=="tts_share_links" || String(data.task_id||"")!==shareTask)){
      ttsShareLinksFailed(shareTask,"回傳的課程不一致");
      return;
    }
    // Attach local request identity, not server-supplied or cached identity.
    if(action==="review_load"&&fields.kind==="zh"){
      if(!zhLoadCurrent(fields.task_id,fields.client_review_generation))return;
      if(!data||typeof data!=="object")return failZhLoad("中央回傳資料無效，請重新抓取");
      if(data.type!=="review_data")return failZhLoad("中央逐字稿讀取失敗，請重新抓取");
      data={...data,client_review_generation:fields.client_review_generation,
        task_id:data.task_id||fields.task_id,kind:data.kind||fields.kind};
    }
    window.dispatchEvent(new MessageEvent("message",{data}));
  };

  const fail=(reason)=>{
    if(!cleanup()) return;
    if(action==="review_load"&&fields.kind==="zh"){
      if(zhLoadCurrent(fields.task_id,fields.client_review_generation))
        failZhLoad("逐字稿讀取失敗："+reason);
      return;
    }
    const syncState=document.getElementById("status-sync-state");
    const syncText=document.getElementById("status-sync-text");
    if(syncState){
      syncState.textContent="同步失敗";
      syncState.className="warn";
    }
    if(syncText){
      syncText.textContent="Apps Script 連線失敗："+reason;
    }
    bridgeSyncRequestFailed(action,reason);
    if(action==="glossary_list"){
      const info=document.getElementById("central-terms-state");
      if(info)info.textContent="詞庫讀取失敗，請重新連線核對。";
    }
    if(action==="course_files") courseFilesLoadFailed(String(fields.task_id||""),reason);
    if(action==="tts_share_links"){
      const id=String(fields.task_id||"");
      const retry=p266CopyGrace(id)&&bridgeAuthenticated&&
        bridgeClientRequest({...fields,refresh_share:"",request_id:callbackName});
      if(retry){
        window.setTimeout(()=>{
          if(ttsShareLoadingTask===id && !ttsShareRequestIds[id])
            ttsShareLinksFailed(id,reason);
        },12000);
      }else ttsShareLinksFailed(id,reason);
    }
  };
  script.onerror=()=>fail("控制中心可能拒絕存取或暫時無法連線");
  watchdog=window.setTimeout(
    ()=>fail("逾時 "+Math.round(timeoutMs/1000)+" 秒，請檢查控制中心部署權限"),
    timeoutMs
  );

  const sep=endpoint.includes("?") ? "&" : "?";
  script.src=endpoint+sep+params.toString();
  document.head.appendChild(script);
  return true;
}

function completeEnglishFinalizeUi(taskId,confirmationSource){
  if(!taskId || englishFinalizePendingTaskId!==taskId) return;
  englishFinalizePendingTaskId="";
  englishFinalizePriorFinishedAt="";
  // Clear only edits matching this confirmed final; later edits stay protected.
  // A remote status alone may belong to another editor, so don't use it to
  // discard unsaved text without a matching final readback.
  if(confirmationSource!=="status" && englishReviewOwner===String(taskId) &&
     englishFinalizeSubmittedSegments){
    currentEnglishReview.forEach(row=>{
      if(englishFinalizeSubmittedSegments.get(Number(row.id))===String(row.en||"").trim()){
        englishReviewDirtyIds.delete(Number(row.id));
        row.en_confirmed=true;
      }
    });
  }
  englishFinalizeSubmittedSegments=null;
  englishFinalizedThisSession.add(taskId);
  window.clearTimeout(englishFinalizeWatchdog);
  const state=document.getElementById("en-review-share-state");
  const task=tasks.find(x=>x.id===taskId);
  if(state) state.textContent=
    "英文定稿已寫入 Google Drive"+
    (confirmationSource==="status"?"（中央狀態已確認）":"");
  syncEnglishFinalizeButton(task);
  // Refresh only after the server confirms completion. Never submit again.
  if(currentView==="en-review" && selectedTaskId===taskId){
    window.setTimeout(()=>{
      if(selectedTaskId===taskId && englishReviewOwner===String(taskId))
        requestReviewData(taskId,"en",0);
    },500);
  }
}

function applyRemoteStatuses(payload){
  const remoteTasks=payload && payload.tasks ? payload.tasks : {};
  let changed=false;

  let shouldRefreshTtsFiles=false;
  for(const task of tasks){
    const remote=remoteTasks[task.id];
    if(!remote || !remote.stages) continue;
    if(currentView==="task-detail" && selectedTaskId===task.id){
      const prior=task.remoteStages || {};
      const changes=Object.keys(remote.stages).some(key=>
        /^tts(?::[a-z]{2})?$/i.test(key) &&
        ["done","needs_review"].includes(String(remote.stages[key]?.status||"")) &&
        String(prior[key]?.status||"")!==String(remote.stages[key]?.status||"")
      );
      if(changes) shouldRefreshTtsFiles=true;
    }
    task.remoteStages=remote.stages;
    task.remoteUpdatedAt=payload.server_time || new Date().toISOString();
    syncCompletedFromRemote(task);
    changed=true;
  }

  if(englishFinalizePendingTaskId){
    const pendingTask=tasks.find(x=>x.id===englishFinalizePendingTaskId);
    const done=remoteStageStatus(pendingTask,"en-review");
    if(done && done.status==="done" &&
       done.finished_at &&
       String(done.finished_at)!==englishFinalizePriorFinishedAt){
      completeEnglishFinalizeUi(englishFinalizePendingTaskId,"status");
    }
  }

  if(changed){
    save(STORE.tasks,tasks);
    renderTasks();
    if(currentView==="task-detail" && selectedTaskId){
      const task=tasks.find(x=>x.id===selectedTaskId);
      if(task) renderTaskDetail(task);
    }
    if(currentView==="youtube-audio"){
      renderYoutubeAudioTasks();
    }
  }
  // Polling may finish a language while the detail page is open: refresh
  // Drive links once on transition without re-running TTS or duplicating jobs.
  if(shouldRefreshTtsFiles && selectedTaskId){
    requestCourseFiles(selectedTaskId,true);
  }

  if(currentView==="en-review" && selectedTaskId){
    syncEnglishFinalizeButton(tasks.find(x=>x.id===selectedTaskId));
  }

  const syncState=document.getElementById("status-sync-state");
  if(syncState){
    syncState.textContent="已同步";
    syncState.className="ok";
  }
  const syncText=document.getElementById("status-sync-text");
  if(syncText){
    syncText.textContent="最後同步："+new Date().toLocaleTimeString();
  }
}

function requestTaskStatuses(){
  if(!bridgeAuthenticated) return false;
  // Standalone status polling is also used in older worker smoke tests.
  if(typeof selectedTaskId!=="undefined" &&
     typeof currentView!=="undefined" &&
     typeof window!=="undefined" &&
     window.SoulKeyNativeUI && currentView==="task-detail"){
    const current=tasks.find(x=>x.id===selectedTaskId);
    if(window.SoulKeyNativeUI.isNative(current))
      window.SoulKeyNativeUI.refresh(current.id);
  }
  const key=bridgeKeyValue();
  const endpoint=bridgeEndpointValue();
  if(!key || !endpoint || !tasks.length) return false;

  // The Bridge accepts at most 20 task IDs per status_batch. Do not drop
  // P258+ lessons when earlier periods already occupy the first 20 rows.
  // Send the currently selected period first so the visible cards refresh
  // promptly; then refresh every remaining task in bounded batches.
  const selected=tasksForSelectedPeriod();
  const prioritized=[...selected,...tasks.filter(t=>!selected.includes(t))];
  const ids=[...new Set(prioritized.map(t=>String(t.id||"").trim()).filter(Boolean))];
  let sent=false;
  for(let i=0;i<ids.length;i+=20){
    const ok=jsonpBridgeRequest({
      action:"status_batch",
      task_ids:ids.slice(i,i+20).join(",")
    });
    sent=ok || sent;
  }
  return sent;
}

function requestStatusHealth(){
  return jsonpBridgeRequest({action:"status_health"});
}

window.addEventListener("message",event=>{
  const data=event.data || {};

  if(data.source==="soulkey-bridge-client" && data.type==="ready"){
    bridgeClientReady=true;
    const syncState=document.getElementById("status-sync-state");
    const syncText=document.getElementById("status-sync-text");
    if(syncState){
      syncState.textContent="Bridge 已連線";
      syncState.className="ok";
    }
    if(syncText){
      syncText.textContent="正在讀取執行狀態…";
    }
    requestStatusHealth();
    requestTaskStatuses();
    requestLanguageSettings();
    return;
  }

  if(data.source!=="soulkey-bridge") return;

  if(data.type==="cc_source_result"){
    receiveCcSourceResult(data);
    return;
  }
  if(data.type==="drive_source_result"){
    receiveDriveSourceResult(data);
    return;
  }

  if(data.type==="worker_setup"){
    if(data.ok){
      setWorkerStatus(
        "Web Worker 建立工作已送出。完成後請在 Kaggle 的 SoulKey Web Worker 附加 SOULKEY_WEB_TEST 測試 Secret。",
        "ready"
      );
    }else{
      setWorkerStatus("建立 Web Worker 失敗："+(data.message || data.error || "未知錯誤"),"error");
    }
  }

  if(data.type==="worker_secret_test"){
    if(data.ok){
      setWorkerStatus(
        "私人憑證資料集測試已送出。請等待 GitHub Actions 完成；通過後就可以接正式網頁執行。",
        "sending"
      );
    }else{
      setWorkerStatus("私人憑證資料集測試送出失敗："+(data.message || data.error || "未知錯誤"),"error");
    }
  }

  if(data.type==="bridge_error"){
    if(data.error==="unauthorized"){
      bridgeAuthenticated=false;clearCentralTerms();
      bridgeDriveSourceEditor=false;
      bridgeCcSourceEditor=false;
      bridgeEnglishSourceChoice=false;
      bridgeCourseBundleSources=false;
      resetCcSourceEditor();
      resetDriveSourceEditor();
      confirmedRemoteTaskIds.clear();
      tasks=[];
      renderTasks();
    }
    const reason=data.message || data.error || "未知錯誤";
    if(courseFilesLoadingTask) courseFilesLoadFailed(courseFilesLoadingTask,reason);
    if(currentView==="youtube-audio" && youtubeCaptureFilesLoadingTask){
      const badge=document.getElementById("youtube-capture-files-state");
      if(badge){
        badge.textContent=String(data.error||"")==="unsupported_action"
          ? "Apps Script 需重新部署"
          : "雲端檔案讀取失敗";
        badge.className="badge";
      }
      youtubeCaptureFilesLoadingTask="";
    }
    setDashboardBridgeState("Bridge 錯誤："+reason,"error");
    const syncState=document.getElementById("status-sync-state");
    const syncText=document.getElementById("status-sync-text");
    if(syncState){
      syncState.textContent="Bridge 錯誤："+reason;
      syncState.className="warn";
    }
    if(syncText){
      syncText.textContent="Bridge 錯誤："+reason;
    }
  }

  if(data.type==="glossary_saved")finishCentralTerm(data);
  if(data.type==="glossary_candidate_dismissed"&&bridgeAuthenticated){
    if(data.ok){centralTermCandidates=centralTermCandidates.filter(x=>x.id!==data.candidate_id);renderTermCandidates();}
    else alert("候選詞狀態未更新，請重新整理。");
  }
  if(data.type==="glossary_list" && data.ok && bridgeAuthenticated && Array.isArray(data.terms)){
    terms=data.terms.map(displayCentralTerm);
    centralTermCandidates=Array.isArray(data.candidates)?data.candidates:[];
    centralTermCandidateError=data.candidate_error||"";
    centralTermsLoaded=true;
    renderTerms(document.getElementById("term-search").value);
    document.getElementById("stat-terms").textContent=terms.length;
  }
  if(data.type==="tasks_saved"){
    if(data.ok){
      const saved=Array.isArray(data.tasks) ? data.tasks : [];
      const pending=clearCourseSavePending();
      if(pending){
        selectedPeriod=pending.period;
        for(const entry of pending.entries){
          const field=document.getElementById("youtube-url-"+entry.lessonNo);
          if(field && field.value.trim()===entry.url) field.value="";
          for(const [kind,key] of [["drive","drive_source_url"],["cc","cc_source_url"]]){
            const sourceField=document.getElementById(kind+"-source-url-"+entry.lessonNo);
            if(sourceField&&sourceField.value.trim()===entry[key])sourceField.value="";
          }
        }
        const noteField=document.getElementById("task-note");
        if(noteField && noteField.value.trim()===pending.note) noteField.value="";
        showView("dashboard");
      }
      requestTasksFromControlCenter();
      if(saved.length){
        const fresh=saved.filter(x=>x.created).length;
        const auto=data.auto_zh||{};
        const started=Number(auto.started||0);
        const pending=Number(auto.pending||0);
        const status=fresh
          ? ("\n新課程："+fresh+" 堂；中文逐字稿已自動啟動："+started+
            " 堂"+(pending?"；等待自動重試："+pending+" 堂。":"。"))
          : "\n原有課程已同步，沒有重複啟動中文辨識。";
        const sources=saved.filter(x=>x.created).map(x=>x.lesson+"　"+englishSourceLabel(x.english_source)+
          (x.drive_source_configured?"・原始影片已儲存":"")+(x.cc_source_configured?"・指定 CC 來源已儲存":""));
        alert("Google Sheets 已確認儲存 "+saved.length+" 堂課。"+status+
          (sources.length?"\n"+sources.join("\n"):""));
        window.setTimeout(()=>requestTaskStatuses(),500);
      }
    }else{
      clearCourseSavePending();
      const code=String(data.message||data.error||"未知錯誤");
      const errors={drive_file_access_denied:"Google Drive 原始影片無法讀取，請核對權限",drive_file_not_supported:"原始影片必須是未刪除的影音檔且不超過 3GB",invalid_google_drive_file_link:"原始影片必須是有效 Google Drive 單一檔案網址",invalid_cc_youtube_url:"CC 字幕來源需有效 YouTube 影片網址",course_identity_invalid:"播放影片網址無效",course_already_registered_refresh:"課程已建立，請重新讀取後檢查來源"};
      alert("中央控制表未確認儲存："+(errors[code]||code)+"。請核對輸入與中央課程清單。");
      renderTasks();
    }
  }

  if(data.type==="tasks_result"){
    const apiState=document.getElementById("api-state");
    if(data.ok){
      if(apiState){
        apiState.textContent="任務已同步";
        apiState.className="ok";
      }
      bridgeAuthenticated=true; // first verified central snapshot
      bridgeEnglishSourceChoice=data.english_source_choice===true;
      const bundleChanged=bridgeCourseBundleSources!==(data.course_bundle_sources===true);
      bridgeCourseBundleSources=data.course_bundle_sources===true;
      mergeRemoteTasks(data.tasks||[]);
      if(currentView==="new-task"){updateTaskCodes();if(bundleChanged)refreshDriveSourceEditor();}
      openRegisteredReviewLink();
      window.SoulKeyNativeUI?.requestPeriod(jsonpBridgeRequest);
      jsonpBridgeRequest({action:"glossary_list"});
      const backendText=document.getElementById("backend-text");
      const backendDot=document.querySelector(".backend-pill .status-dot");
      if(backendText) backendText.textContent="控制中心已連線";
      if(backendDot) backendDot.style.background="#56b981";
      setDashboardBridgeState(
        "已從 Google Sheet 載入 "+String((data.tasks||[]).length)+" 筆任務，正在同步各階段狀態。",
        "ok"
      );
      window.setTimeout(()=>requestTaskStatuses(),150);
    }else{
      bridgeSyncRequestFailed("tasks_get",String(data.message||data.error||"任務讀取失敗"));
      if(apiState){
        apiState.textContent="任務同步失敗";
        apiState.className="warn";
      }
      const el=document.getElementById("task-list");
      if(el){
        el.innerHTML='<div class="empty">任務同步失敗：'+escapeHtml(data.message||data.error||"未知錯誤")+'</div>';
      }
    }
  }

  if(data.type==="review_share_draft_saved"){
    zhGithubSaveInFlight=false;

    if(data.ok){
      zhGithubLastSavedRevision=Math.max(
        zhGithubLastSavedRevision,
        zhGithubSaveRevisionInFlight
      );

      const confirmedCount=currentZhReviewAll.filter(x=>x.confirmed===true).length;
      setZhReviewLoadState(
        zhGithubSaveQueued
          ? "前一批已同步・繼續同步最新確認…"
          : "GitHub 已同步・已確認 "+confirmedCount+"/"+currentZhReviewAll.length+" 段",
        zhGithubSaveQueued ? "working" : "ok"
      );

      if(zhGithubSaveQueued){
        zhGithubSaveQueued=false;
        window.setTimeout(()=>queueZhGithubSave(),0);
      }
    }else{
      setZhReviewLoadState(
        "GitHub 同步失敗："+(data.message||data.error||"未知錯誤"),
        "error"
      );
    }
  }

  if(data.type==="review_data"){
    // Asynchronous JSONP from a previous lesson can arrive after navigation.
    // Never display, cache or later finalize content for the wrong task.
    if(!selectedTaskId ||
       String(data.task_id||"")!==String(selectedTaskId)) return;
    if(data.kind==="zh"&&(!zhDriveLoad||
       !zhLoadCurrent(data.task_id,data.client_review_generation)||
       zhDriveLoad.generation!==data.client_review_generation))return;
    const chunkIndex=Number(data.chunk_index||0);
    const browserElapsed=reviewElapsedMs(data.task_id,data.kind,chunkIndex);
    if(!data.ok){
      if(data.kind==="zh"){
        zhReviewLoading=false;
        zhDriveLoad=null;
        setZhRefreshButtonState(false);
        setZhFinalizeEnabled(false);
        const isMissing=String(data.error||"")==="review_files_missing";
        const reason=String(data.message || data.error || "未知錯誤");
        setZhReviewLoadState(
          isMissing ? "尚未產生中文逐字稿／人工編輯稿" : "雲端讀取失敗",
          "error"
        );
        const editor=document.getElementById("segment-list");
        if(editor){
          editor.innerHTML='<div class="empty">'+
            (isMissing
              ? "此課程尚未有可供人工定稿的中文逐字稿與校稿報告。請回到任務總覽執行「中文定稿」，等待 Kaggle 真正產生檔案後再開啟。"
              : "人工定稿雲端讀取失敗："+escapeHtml(reason))+
            '</div>';
        }
        if(!isMissing) alert("讀取人工校正資料失敗："+reason);
      }else if(data.kind==="en" ||
          (String(data.error||"")==="english_source_not_generated" &&
           String(data.task_id||"")===String(selectedTaskId||""))){
        // A missing *base* JSON must never hide already-loaded manuscripts:
        // Drive's independent human-edits store works without en.json.
        if(englishReviewOwner===String(data.task_id||"") && Array.isArray(currentEnglishReview) && currentEnglishReview.length &&
           String(data.task_id||"")===String(selectedTaskId||"")){
          const state=document.getElementById("en-review-share-state");
          if(state)state.textContent="已載入現有中英稿；Drive 尚未有整堂 JSON，逐句修改仍可獨立儲存";
          requestEnglishCloudOverrides(data.task_id);
        }else{
          showNoEnglishCcFallback(data.task_id || selectedTaskId);
          const status=document.getElementById("en-fallback-status");
          if(String(data.error||"")==="chinese_final_missing"){
            const translate=document.getElementById("translate-zh-en");
            if(translate)translate.disabled=true;
            const cc=document.getElementById("refresh-en-cc");
            if(cc)cc.disabled=true;
            if(status)status.textContent="這堂課尚未完成中文人工定稿，請先完成中文定稿，之後再產生英文初稿。";
          }else if(status && String(data.error||"")==="english_source_not_generated"){
            const task=tasks.find(t=>t.id===(data.task_id||selectedTaskId));
            if(!englishTranslationActive(remoteStageStatus(task,"en")))
              status.textContent=task?.english_source==="zh_translate"?
                "尚未取得英文翻譯，可重試中文定稿翻譯英文。":
                "尚未取得 YouTube 英文 CC。可重試，或確認改用中文定稿翻譯英文。";
          }else if(status)status.textContent="此堂英文來源尚未建立："+(data.message || data.error || "未知錯誤");
        }
      }else{
        alert("讀取人工校正資料失敗："+(data.message || data.error || "未知錯誤"));
      }
    }else if(data.kind==="zh"){
      const session=zhDriveLoad;
      try{
        if(!acceptZhDriveChunk(session,data))return;
      }catch(error){
        failZhLoad(error.message+"；請重新抓取");
        return;
      }
      zhFreshSegments=session.rows.slice();
      zhReviewTotal=session.total;
      // Do not replace an editable cached draft with a partial response.
      // Publish the complete, validated list in one operation below.

      const loaded=zhFreshSegments.length;
      const total=zhReviewTotal || loaded;
      const backendMs=Number(data.load_ms||0);
      const shownMs=backendMs || browserElapsed;
      setZhReviewLoadState(
        "已載入 "+loaded+"/"+total+" 段"+(shownMs ? "・本批 "+(shownMs/1000).toFixed(1)+"s" : ""),
        data.has_more ? "working" : "ok"
      );

      if(data.has_more){
        window.setTimeout(
          ()=>{
            if(zhDriveLoad===session&&zhLoadCurrent(data.task_id,session.generation))
              if(!requestReviewData(data.task_id,"zh",chunkIndex+1,session.generation))
                failZhLoad("無法取得下一批逐字稿，請重新抓取");
          },
          30
        );
      }else{
        const currentById=new Map(currentZhReviewAll.map(x=>[Number(x.id),x]));
        const merged=zhFreshSegments.map(x=>{
          const id=Number(x.id);
          if(zhDirtySegmentIds.has(id) && currentById.has(id)){
            const old=currentById.get(id);
            // Preserve only edits on the same original interval and source text.
            if(Number(old.start)===Number(x.start)&&Number(old.end)===Number(x.end)&&String(old.raw??"")===String(x.raw??""))
              return {...x,text:old.text,confirmed:old.confirmed===true,en_text:old.en_text,en_confirmed:old.en_confirmed===true};
          }
          return x;
        });

        // Always render the fully merged transcript at the end of chunking.
        // Previously the browser showed only the final chunk even though
        // zhFreshSegments contained the full document.
        renderSegments(merged);
        currentZhReview=merged;
        currentZhReviewAll=merged;

        writeReviewCache({
          task_id:data.task_id,
          kind:"zh",
          segments:currentZhReviewAll,
          load_ms:Number(data.load_ms||0)
        });

        zhReviewCachedPreview=false;
        zhReviewLoading=false;
        setZhRefreshButtonState(false);
        const complete=zhReviewHasCompleteCoverage();
        setZhFinalizeEnabled(complete);
        setZhReviewLoadState(
          complete
            ? "雲端最新・已完整載入 "+currentZhReviewAll.length+" 段"
            : "載入不完整："+currentZhReviewAll.length+"/"+zhReviewTotal+
              " 段；已封鎖定稿，請重新抓取",
          complete ? "ok" : "error"
        );
      }
    }else if(data.kind==="vernacular"){
      renderVernacularReview(data.segments||[]);
    }else if(data.kind==="en"){
      if(String(data.task_id||"")!==String(selectedTaskId||"") || englishReviewOwner!==String(data.task_id||"")) return;
      // A late Drive response must not discard the user's in-flight edit.
      if(englishDraftSavePendingId!==null ||
         englishDraftSaveQueuedIds.size>0) return;
      // Bridge's current Drive English draft wins over an old GitHub cache.
      // review_load returns {original,en,ids,...}, unlike GitHub en.json.
      const loaded=Array.isArray(data.segments)?data.segments:[];
      if(data.source==="en.final.json" && englishDraftSavePendingId===null &&
         !englishDraftSaveQueuedIds.size){
        const confirmed=new Map(loaded.map(row=>[Number(row.id),String(row.en||"").trim()]));
        currentEnglishReview.forEach(row=>{
          if(englishReviewDirtyIds.has(Number(row.id)) &&
             confirmed.has(Number(row.id)) &&
             confirmed.get(Number(row.id))===String(row.en||"").trim()){
            englishReviewDirtyIds.delete(Number(row.id));
            row.en_confirmed=true;
          }
        });
      }
      const dirty=new Map(currentEnglishReview
        .filter(row=>englishReviewDirtyIds.has(Number(row.id)))
        .map(row=>[Number(row.id),row]));
      renderEnglishReview(loaded.map(row=>{
        const edited=dirty.get(Number(row.id));
        return edited
          ? {...row,en:edited.en,en_confirmed:edited.en_confirmed}
          : row;
      }));
      if(data.source==="en.review.draft.json" ||
         data.source==="en.final.json"){
        try{
          if(!englishReviewDirtyIds.size)
            localStorage.removeItem(ENGLISH_DRIVE_ACK_PREFIX+data.task_id);
        }catch(_){}
      }
      const state=document.getElementById("en-review-share-state");
      if(state) state.textContent="已取得英文稿；正在核對 Drive 逐句人工修改"+
        (englishReviewDirtyIds.size?"；本機尚未儲存的修改已保留":"");
      requestEnglishCloudOverrides(data.task_id);
      // For earlier Drive-completed lessons, seed a separate GitHub /en.json
      // only once. Future opening is fast and will not touch Chinese /zh.json.
      if(bridgeAuthenticated && data.task_id && !studioDriveReview(data.task_id) &&
         data.source!=="en.review.draft.json" &&
         Array.isArray(data.segments) && data.segments.length &&
         !englishCacheSeedRequested.has(data.task_id)){
        englishCacheSeedRequested.add(data.task_id);
        submitBridgePost({action:"review_cache_seed_en",task_id:data.task_id});
      }
    }
  }

  if(data.type==="english_review_draft_saved"){
    finishEnglishReviewDraftSave(data);
  }
  if(data.type==="review_en_draft_status"){
    const taskId=String(data.task_id||"");
    if(data.ok && data.edits && typeof data.edits==="object" &&
       taskId===String(selectedTaskId||"") && englishReviewOwner===taskId){
      englishCloudOverridesByTask[taskId]=data.edits;
      if(englishDraftSavePendingId===null && !englishReviewDirtyIds.size &&
         Array.isArray(currentEnglishReview) && currentEnglishReview.length){
        renderEnglishReview(currentEnglishReview);
        const state=document.getElementById("en-review-share-state");
        if(state)state.textContent="已從 Google Drive 核對 "+
          Object.keys(data.edits).length+" 筆逐句人工定稿";
      }
    }
    const verifiedNew=data.committed===true;
    const verifiedLegacy=data.committed===undefined &&
      Boolean(data.saved_at) && !data.error;
    if(data.ok && englishDraftSaveRequestId &&
       taskId===englishReviewOwner &&
       String(data.request_id||"")===englishDraftSaveRequestId &&
       (verifiedNew || verifiedLegacy || Boolean(data.error))){
      finishEnglishReviewDraftSave({
        source:"soulkey-bridge",type:"english_review_draft_saved",
        ok:(verifiedNew||verifiedLegacy)&&!data.error,task_id:taskId,
        request_id:data.request_id,saved_at:data.saved_at,
        error:data.error||"",message:data.message||"",github_synced:false
      });
      if(verifiedNew)requestEnglishCloudOverrides(taskId);
    }
  }

  if(data.type==="review_saved"){
    if(zhFinalizePending &&
       (data.kind==="zh" || (!data.kind&&!englishFinalizePendingTaskId)) &&
       (!data.task_id||String(data.task_id)===zhFinalizePending.taskId) &&
       (!data.request_id||String(data.request_id)===zhFinalizePending.requestId)){
      const pending=zhFinalizePending;
      if(data.ok && data.kind==="zh" && String(data.task_id)===pending.taskId &&
         Number(data.segment_count)>0){
        resetZhFinalizeUi(pending.taskId,"中文定稿已寫入 Google Drive（"+data.segment_count+" 段）",true);
        requestTaskStatuses();
      }else{
        resetZhFinalizeUi(pending.taskId,"中文定稿未確認儲存："+(data.message||data.error||"未取得有效回應")+"；本頁稿件已保留。",false);
      }
      return;
    }
    const state=document.getElementById("en-review-share-state");
    const button=document.getElementById("finalize-en");

    if(data.ok){
      requestTaskStatuses();

      if(
        data.kind==="en" &&
        englishFinalizePendingTaskId &&
        String(data.task_id||"")===String(englishFinalizePendingTaskId)
      ){
        completeEnglishFinalizeUi(data.task_id,"callback");
      }
    }else{
      if(englishFinalizePendingTaskId){
        englishFinalizePendingTaskId="";
        window.clearTimeout(englishFinalizeWatchdog);
        if(button){
          button.disabled=false;
          button.textContent="英文定稿";
        }
        if(state) state.textContent="英文定稿儲存失敗："+(data.message||data.error||"未知錯誤");
      }else{
        alert("人工定稿寫入失敗："+(data.message || data.error || "未知錯誤"));
      }
    }
  }

  if(data.type==="run_stage"){
    if(data.ok){
      if(data.stage==="en"&&data.english_source){
        const task=tasks.find(t=>t.id===data.task_id);
        if(task && (task.english_source||"youtube_cc")!==data.english_source){
          task.english_source=data.english_source;
          requestTasksFromControlCenter();
        }
      }
      const audioStatus=document.getElementById("youtube-audio-status");
      if(
        currentView==="youtube-audio" &&
        data.stage==="cc" &&
        audioStatus
      ){
        audioStatus.textContent="Kaggle 已接收 YouTube 抓取工作，正在等待執行。";
      }
      requestTaskStatuses();
    }else{
      if(data.task_id && data.stage==="en"){
        const task=tasks.find(t=>t.id===data.task_id);
        if(task?.remoteStages?.en?.status==="queued")delete task.remoteStages.en;
        requestTasksFromControlCenter();
        const watcher=englishTranslationWatchers.get(String(data.task_id));
        if(watcher)watcher.cancelled=true;
        if(String(selectedTaskId||"")===String(data.task_id)){
          const state=document.getElementById("en-fallback-status");
          if(state)state.textContent=data.message||"英文任務尚未送出，請重新整理。";
          for(const id of ["refresh-en-cc","translate-zh-en"]){
            const b=document.getElementById(id);
            if(b)b.disabled=data.error==="chinese_final_missing";
          }
        }
        requestTaskStatuses();
      }
      alert("雲端工作送出失敗："+(data.message || data.error || "未知錯誤"));
    }
  }

  if(data.type==="youtube_capture_files"){
    youtubeCaptureFilesLoadingTask="";
    const badge=document.getElementById("youtube-capture-files-state");

    if(data.ok && data.task_id){
      youtubeCaptureFilesCache[data.task_id]=data;
      youtubeCaptureFilesFetchedAt[data.task_id]=Date.now();

      const selected=youtubeAudioSelectedTask();
      if(selected && String(selected.id)===String(data.task_id)){
        renderYoutubeCaptureFiles(selected);
      }
    }else if(badge){
      badge.textContent="雲端檔案讀取失敗";
      badge.className="badge";
    }
  }

  if(data.type==="review_cache_status" && data.ok){
    const id=String(data.task_id||"");
    if(data.stale && selectedTaskId===id &&
       !reviewCacheSeedRequested.has(id)){
      reviewCacheSeedRequested.add(id);
      setZhReviewLoadState(
        "偵測到 GitHub 中文快取版本較舊・正在同步 Drive Final…",
        "working"
      );
      submitBridgePost({action:"review_cache_seed",task_id:id});
    }
  }

  if(data.type==="review_cache_seeded"){
    const id=String(data.task_id||"");
    if(data.ok){
      invalidateReviewFetch(id,"zh");
      if(selectedTaskId===id && currentView==="review"&&!zhReviewLoading&&!zhDirtySegmentIds.size&& !zhReviewHasCompleteCoverage()){
        loadZhReviewFromGithub(id);
      }
    }else if(selectedTaskId===id && currentView==="review"){
      setZhReviewLoadState(
        "Drive 資料已保留・GitHub 快取等待自動修復","working"
      );
    }
  }

  if(data.type==="tts_share_links"){
    const id=String(data.task_id||"");
    if(id && ttsShareLoadingTask===id) ttsShareLoadingTask="";
    if(data.ok && id){
      if(p266CopyGrace(id)&&!data.total_files&&(data.share_snapshot_ready===false || ttsShareLinksCache[id]?.total_files)){
        ttsShareLinkErrors[id]="分享清單尚未完成更新";
        if(data.share_snapshot_ready===false&&selectedTaskId===id&&currentView==="task-detail"){
          window.setTimeout(()=>requestTtsShareLinks(id,true,true),500);
        }
      }else{
        ttsShareLinksCache[id]=data;
        ttsShareLinksFetchedAt[id]=Date.now();
        delete ttsShareLinkErrors[id];
        if(p266CopyGrace(id)&&bridgeAuthenticated&&Number(data.total_files)>0){
          try{sessionStorage.setItem(shareSessionKey(id),
            JSON.stringify({time:Date.now(),data:data}));}catch(_){}
        }
      }
    }else if(id){
      ttsShareLinkErrors[id]=data.message||data.error||"伺服器未傳回音檔資料";
    }
    const selected=tasks.find(x=>String(x.id)===id);
    if(selected && currentView==="task-detail" && selectedTaskId===id){
      renderTtsShare(selected);
      refreshLanguageDeliveryStatus(selected);
    }
  }

  if(data.type==="course_files"){
    if(!data.ok) courseFilesLoadFailed(data.task_id||courseFilesLoadingTask,data.message||data.error||"後端讀取失敗");
    else courseFilesLoadingTask="";
    const badge=document.getElementById("course-files-state");

    if(data.ok && data.task_id){
      courseFilesCache[data.task_id]=data;
      courseFilesFetchedAt[data.task_id]=Date.now();
      const selected=tasks.find(x=>String(x.id)===String(data.task_id));
      if(
        selected &&
        currentView==="task-detail" &&
        String(selectedTaskId)===String(data.task_id)
      ){
        renderCourseFiles(selected);
        renderTtsShare(selected);
        refreshLanguageDeliveryStatus(selected);
      }
    }else if(badge){
      badge.textContent="檔案讀取失敗";
      badge.className="badge";
    }
  }

  if(data.type==="period_reordered"){
    const state=document.getElementById("schedule-state");
    const status=document.getElementById("schedule-status");
    const button=document.getElementById("schedule-apply-order");
    if(button) button.disabled=false;

    if(data.ok){
      if(state){
        state.textContent=data.changed===false ? "順序未變" : "排序完成";
        state.className="badge complete";
      }
      if(status){
        status.textContent=data.message || "同一期課程排序完成。";
      }
      scheduleDraftPeriod=Number(data.period)||scheduleDraftPeriod;
      scheduleDraftOrder=Array.isArray(data.ordered_task_ids)
        ? data.ordered_task_ids.map(String)
        : [];
      requestTasksFromControlCenter();
      window.setTimeout(()=>requestTaskStatuses(),200);
    }else{
      if(state){
        state.textContent="排序失敗";
        state.className="badge";
      }
      if(status){
        status.textContent="期內排序失敗："+(data.message||data.error||"未知錯誤");
      }
    }
  }

  if(data.type==="task_rescheduled"){
    const state=document.getElementById("schedule-state");
    const status=document.getElementById("schedule-status");
    const button=document.getElementById("schedule-apply");
    if(button) button.disabled=false;

    if(data.ok){
      if(state){
        state.textContent="調課完成";
        state.className="badge complete";
      }
      if(status){
        status.textContent=data.message || "調課完成。";
      }
      scheduleDraftPeriod=null;
      scheduleDraftOrder=[];
      requestTasksFromControlCenter();
      window.setTimeout(()=>requestTaskStatuses(),200);
    }else{
      if(state){
        state.textContent="調課失敗";
        state.className="badge";
      }
      if(status){
        status.textContent="調課失敗："+(data.message||data.error||"未知錯誤");
      }
    }
  }

  if(data.type==="drive_names_migrated"){
    const state=document.getElementById("drive-name-state");
    const status=document.getElementById("drive-name-status");
    const button=document.getElementById("drive-name-migrate-all");
    if(button) button.disabled=false;

    if(data.ok){
      if(state){
        state.textContent="整理完成";
        state.className="badge complete";
      }
      if(status){
        status.textContent=
          "已整理 "+String(data.task_count||0)+" 堂課；"+
          "重新命名 "+String(data.renamed||0)+" 個檔案，"+
          "寫入 canonical 標記 "+String(data.marked||0)+" 個。";
      }
      requestTaskStatuses();
      if(currentView==="youtube-audio"){
        renderYoutubeAudioTasks(true);
      }
    }else{
      if(state){
        state.textContent="整理失敗";
        state.className="badge";
      }
      if(status){
        status.textContent="檔名整理失敗："+(data.message||data.error||"未知錯誤");
      }
    }
  }

  if(data.type==="status_result"){
    if(data.ok){
      applyRemoteStatuses(data);
    }else{
      const syncState=document.getElementById("status-sync-state");
      const syncText=document.getElementById("status-sync-text");
      const reason=data.message || data.error || "未知錯誤";
      if(syncState){
        syncState.textContent="同步失敗";
        syncState.className="warn";
      }
      if(syncText){
        syncText.textContent="狀態同步失敗："+reason;
      }
    }
  }

  if(data.type==="language_settings" && data.ok){
    const received=Array.isArray(data.languages) ? data.languages : [];
    if(received.length){
      languageSettings=orderedLanguageSettings_(received);
      const task=tasks.find(x=>x.id===selectedTaskId);
      if(task) renderLanguagePlan(task);
    }
  }

  if(data.type==="language_plan" && data.ok){
    const task=tasks.find(x=>x.id===data.task_id);
    if(task){
      task.languagePlan=Array.isArray(data.plan) ? data.plan : [];
      save(STORE.tasks,tasks);
      if(selectedTaskId===task.id){
        renderLanguagePlan(task);
        if(currentView==="task-detail") renderTtsShare(task);
      }
    }
  }

  if(data.type==="language_plan_saved"){
    const status=document.getElementById("language-plan-status");
    if(data.ok){
      const task=tasks.find(x=>x.id===data.task_id);
      if(task){
        task.languagePlan=Array.isArray(data.plan) ? data.plan : task.languagePlan;
        save(STORE.tasks,tasks);
      }
      if(status){
        status.textContent=data.translation_changed
          ? "已同步；翻譯設定有變更，舊多語/TTS 結果已標記需重跑。"
          : data.audio_changed
            ? "已同步；音檔設定有變更，舊 TTS 結果已標記需重跑。"
            : "已同步到中央控制表。";
      }
      window.setTimeout(()=>requestTaskStatuses(),150);
    }else if(status){
      status.textContent="語言設定同步失敗，請稍後再試。";
    }
  }

  if(data.type==="status_health"){
    const syncState=document.getElementById("status-sync-state");
    const syncText=document.getElementById("status-sync-text");
    if(data.ok){
      bridgeProtocolVersion=Number(data.bridge_protocol||0);
      const driveCapabilityChanged=bridgeDriveSourceEditor!==(data.drive_source_editor===true);
      bridgeDriveSourceEditor=data.drive_source_editor===true;
      const ccCapabilityChanged=bridgeCcSourceEditor!==(data.cc_source_editor===true);
      bridgeCcSourceEditor=data.cc_source_editor===true;
      const bundleChanged=bridgeCourseBundleSources!==(data.course_bundle_sources===true);
      bridgeCourseBundleSources=data.course_bundle_sources===true;
      if((driveCapabilityChanged||ccCapabilityChanged||bundleChanged)&&currentView==="new-task")refreshDriveSourceEditor();
      const protocolOk=bridgeProtocolVersion>=REQUIRED_BRIDGE_PROTOCOL;
      if(syncState){
        syncState.textContent=protocolOk ? "狀態表已連線" : "控制中心版本過舊";
        syncState.className=protocolOk ? "ok" : "warn";
      }
      const apiState=document.getElementById("api-state");
      if(apiState){
        apiState.textContent=protocolOk
          ? "Apps Script 已連線"
          : "Apps Script 需重新部署";
        apiState.className=protocolOk ? "ok" : "warn";
      }
      if(syncText){
        syncText.textContent=protocolOk
          ? "執行狀態表目前 "+String(data.rows||0)+" 筆紀錄・Bridge v"+bridgeProtocolVersion
          : "GitHub 前端需要 Bridge v"+REQUIRED_BRIDGE_PROTOCOL+
            "，目前部署回報 v"+bridgeProtocolVersion+"；讀取功能可繼續，但已阻止新工作送出。";
      }
      youtubeCookiesConfigured=!!data.youtube_cookies_configured;
      const cookieState=document.getElementById("youtube-cookie-state");
      if(cookieState){
        if(youtubeCookiesConfigured){
          cookieState.textContent="Apps Script 已設定";
          cookieState.className="ok";
        }else{
          cookieState.textContent="未設定（guest PO token／匿名模式可用）";
          cookieState.className="ok";
        }
      }
      if(bridgeProtocolVersion>=REQUIRED_BRIDGE_PROTOCOL){
        setDashboardBridgeState("已驗證控制中心；正在載入正式任務…","working");
      }else{
        setDashboardBridgeState(
          "控制中心可讀取，但 Apps Script 部署版本落後；請重新部署 Code.gs 後再執行新工作。",
          "error"
        );
      }
      if(protocolOk){
        requestTasksFromControlCenter();
        requestLanguageSettings();
      }
    }else{
      const reason=data.message || data.error || "未知錯誤";
      bridgeSyncRequestFailed("status_health",reason);
      if(syncState){
        syncState.textContent="狀態表連線失敗";
        syncState.className="warn";
      }
      if(syncText) syncText.textContent="狀態表連線失敗："+reason;
    }
  }
});

document.getElementById("schedule-period-select")?.addEventListener("change",event=>{
  resetScheduleDraft(Number(event.target.value)||0);
});
document.getElementById("schedule-reset-order")?.addEventListener("click",()=>{
  resetScheduleDraft(Number(document.getElementById("schedule-period-select")?.value)||0);
  const status=document.getElementById("schedule-status");
  if(status) status.textContent="已還原成控制中心目前順序，尚未送出任何變更。";
});
document.getElementById("schedule-apply-order")?.addEventListener("click",applyPeriodReorder);

document.getElementById("schedule-task-select")?.addEventListener("change",()=>{
  const task=scheduleSelectedTask();
  const period=document.getElementById("schedule-new-period");
  const lesson=document.getElementById("schedule-new-lesson");
  if(task){
    if(period) period.value=String(task.period||"");
    if(lesson) lesson.value=String(
      Number(String(task.lesson||"").replace(/\D/g,""))||1
    );
  }
  updateAdvancedSchedulePreview();
});
document.getElementById("schedule-new-period")?.addEventListener("input",updateAdvancedSchedulePreview);
document.getElementById("schedule-new-lesson")?.addEventListener("change",updateAdvancedSchedulePreview);
document.getElementById("schedule-apply")?.addEventListener("click",applyScheduleChange);

document.getElementById("drive-name-migrate-all")?.addEventListener("click",()=>{
  const state=document.getElementById("drive-name-state");
  const status=document.getElementById("drive-name-status");
  const button=document.getElementById("drive-name-migrate-all");

  if(bridgeProtocolVersion<REQUIRED_BRIDGE_PROTOCOL){
    if(status){
      status.textContent=
        "Apps Script 尚未部署支援正式檔名的最新版，請先重新部署。";
    }
    return;
  }

  const sent=submitBridgePost({action:"drive_names_migrate"});
  if(!sent){
    if(status) status.textContent="工作未送出；請重新連線控制中心後再試。";
    return;
  }
  if(button) button.disabled=true;
  if(state){
    state.textContent="整理中";
    state.className="badge";
  }
  if(status){
    status.textContent="正在整理所有既有課程的 Google Drive 檔名…";
  }
});

document.getElementById("youtube-capture-period")?.addEventListener("change",()=>{
  renderYoutubeAudioTasks(true);
});
document.getElementById("youtube-audio-task")?.addEventListener("change",()=>{
  renderYoutubeAudioTasks(true);
});
document.getElementById("youtube-capture-refresh")?.addEventListener("click",()=>{
  const task=youtubeAudioSelectedTask();
  requestTaskStatuses();
  if(task) requestYoutubeCaptureFiles(task.id,true);
});
document.querySelectorAll('input[name="youtube-capture-type"]').forEach(input=>{
  input.addEventListener("change",syncYoutubeCaptureModeUi);
});
document.getElementById("youtube-audio-all")?.addEventListener("change",event=>{
  const disabled=!!event.target.checked;
  document.querySelectorAll("[data-youtube-audio-lang]").forEach(input=>{
    input.disabled=disabled;
  });
  const custom=document.getElementById("youtube-audio-custom-langs");
  if(custom) custom.disabled=disabled;
});
document.getElementById("youtube-audio-run")?.addEventListener("click",runYoutubeAudioGrab);
syncYoutubeCaptureModeUi();

document.getElementById("save-language-plan")?.addEventListener("click",saveLanguagePlanForSelectedTask);
document.getElementById("refresh-language-settings")?.addEventListener("click",()=>{
  requestLanguageSettings();
  if(selectedTaskId) requestLanguagePlan(selectedTaskId);
});

function initStatusPolling(){
  window.setTimeout(()=>{
    if(bridgeKeyValue()){
      syncStudioNow();
    }else{
      requestTasksFromControlCenter();
    }
  },700);

  window.setInterval(()=>{
    if(!bridgeAuthenticated) return;
    requestTaskStatuses();
    if(currentView==="task-detail"&&selectedTaskId){
      const task=tasks.find(x=>x.id===selectedTaskId);
      if(task&&Number(task.period)>=263&&ttsShareLoadingTask!==task.id){
        const age=Date.now()-(Date.parse(ttsShareLinksCache[task.id]?.server_time||"")||0);
        requestTtsShareLinks(task.id,true,p266CopyGrace(task.id)&&age>90000);
      }
    }
  },STATUS_POLL_MS);

  window.setInterval(()=>{
    if(!bridgeAuthenticated) return;
    requestTasksFromControlCenter();
  },180000);
}
function setWorkerStatus(message,state="idle"){
  const box=document.getElementById("web-worker-status");
  const badge=document.getElementById("web-worker-state");
  if(box) box.textContent=message;
  if(!badge) return;

  badge.className="badge";
  if(state==="ready"){
    badge.classList.add("complete");
    badge.textContent="已建立";
  }else if(state==="verified"){
    badge.classList.add("complete");
    badge.textContent="正式橋樑已驗證";
  }else if(state==="sending"){
    badge.textContent="處理中";
  }else if(state==="error"){
    badge.classList.add("bridge-error");
    badge.textContent="需要檢查";
  }else{
    badge.textContent="尚未驗證";
  }
}

document.getElementById("worker-setup")?.addEventListener("click",()=>{
  const sent=submitBridgePost({action:"worker_setup"});
  if(!sent){
    setWorkerStatus("尚未設定 Apps Script URL 或 Bridge Key。","error");
    return;
  }
  setWorkerStatus(
    "已送出建立 Web Worker。請等待 GitHub Actions 的 Kaggle Web Worker Setup 執行。",
    "sending"
  );
});

document.getElementById("worker-secret-test")?.addEventListener("click",()=>{
  const sent=submitBridgePost({action:"worker_secret_test"});
  if(!sent){
    setWorkerStatus("尚未設定 Apps Script URL 或 Bridge Key。","error");
    return;
  }
  setWorkerStatus(
    "已送出私人憑證資料集測試。GitHub Actions 會建立無敏感測試資料集並驗證 Kaggle API 觸發後是否可讀取。",
    "sending"
  );
});

function setBridgeStatus(message, state="idle"){
  const status=document.getElementById("bridge-status");
  const badge=document.getElementById("bridge-state");
  if(status) status.textContent=message;
  if(!badge) return;

  badge.className="badge";
  if(state==="ready"){
    badge.classList.add("complete");
    badge.textContent="已設定";
  }else if(state==="sending"){
    badge.textContent="送出中";
  }else if(state==="sent"){
    badge.classList.add("complete");
    badge.textContent="已送出";
  }else if(state==="error"){
    badge.classList.add("bridge-error");
    badge.textContent="需要檢查";
  }else{
    badge.textContent="尚未設定";
  }
}

function initBridgePanel(){
  // 舊版曾把 URL 寫進 localStorage，v23 起固定使用 config.js，避免舊網址干擾同步。
  localStorage.removeItem(BRIDGE_ENDPOINT_KEY);

  const dashboardKey=document.getElementById("dashboard-bridge-key");
  const connectButton=document.getElementById("dashboard-bridge-connect");
  const testButton=document.getElementById("bridge-test");
  const endpointDisplay=document.getElementById("bridge-endpoint-display");

  if(endpointDisplay){
    endpointDisplay.textContent=BRIDGE_ENDPOINT ? "已內建／可用" : "未設定";
  }

  const savedKey=sessionStorage.getItem(BRIDGE_SESSION_KEY) || "";
  if(dashboardKey) dashboardKey.value=savedKey;

  const connect=()=>{
    const key=dashboardKey?.value.trim() || "";
    if(!key){
      setDashboardBridgeState("請輸入 Bridge Key。","error");
      dashboardKey?.focus();
      return;
    }
    sessionStorage.setItem(BRIDGE_SESSION_KEY,key);
    syncStudioNow();
  };

  connectButton?.addEventListener("click",connect);
  dashboardKey?.addEventListener("keydown",event=>{
    if(event.key==="Enter"){
      event.preventDefault();
      connect();
    }
  });
  dashboardKey?.addEventListener("input",()=>{
    const key=dashboardKey.value.trim();
    if(key){
      sessionStorage.setItem(BRIDGE_SESSION_KEY,key);
      setDashboardBridgeState("Bridge Key 已輸入，按「連線控制中心」開始同步。","idle");
    }else{
      sessionStorage.removeItem(BRIDGE_SESSION_KEY);
      setDashboardBridgeState("請輸入 Bridge Key。","idle");
    }
  });

  if(savedKey){
    setDashboardBridgeState("已保留 Bridge Key，正在驗證控制中心；驗證前禁止修改。","working");
    window.setTimeout(()=>syncStudioNow(),250);
  }else{
    setDashboardBridgeState("請輸入 Bridge Key 以載入 Google Sheet 任務。","idle");
  }

  testButton?.addEventListener("click",()=>{
    if(!bridgeKeyValue()){
      setBridgeStatus("請先回總覽輸入 Bridge Key。","error");
      showView("dashboard");
      dashboardKey?.focus();
      return;
    }

    testButton.disabled=true;
    setBridgeStatus("正在送出網頁 → GitHub → Kaggle 測試…","sending");
    submitBridgePost({action:"smoke"});

    window.setTimeout(()=>{
      testButton.disabled=false;
      setBridgeStatus(
        "測試已送出。到 GitHub Actions 查看新的「Kaggle Run Bridge Test」。",
        "sent"
      );
    },1500);
  });

  setBridgeStatus(
    BRIDGE_ENDPOINT
      ? "Apps Script URL 已內建。日常只需要從總覽連線控制中心。"
      : "Apps Script URL 尚未設定。",
    BRIDGE_ENDPOINT ? "ready" : "error"
  );
}
async function pingBackend(){
  if(!cfg.apiBaseUrl) return;
  try{
    const r=await fetch(cfg.apiBaseUrl.replace(/\/$/,"")+"/health");
    if(!r.ok) throw new Error();
    document.getElementById("backend-text").textContent="後端已連線";
    document.querySelector(".backend-pill .status-dot").style.background="#56b981";
    document.getElementById("api-state").textContent="已連線";
    document.getElementById("api-state").className="ok";
  }catch{
    document.getElementById("backend-text").textContent="後端離線";
  }
}

updateTaskCodes();
renderPipeline();
renderTasks();
renderTerms();
updateBackButton();
initBridgePanel();
initStatusPolling();
pingBackend();
