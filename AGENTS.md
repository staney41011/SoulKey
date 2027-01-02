# SoulKey repository operating rules

## 每期課程交付標準（以第 266 期驗證的流程為範本）

這是新一期的預設作業流程；以 Studio／中央任務佇列的實際課表與語言設定為準，不複製第 266 期的堂次、優先順序、衝刺開關或事故腳本。

1. **開期與來源查驗。** 核對期數、實際堂次、講師、正式來源與交付時間；不補造未登記的堂次。用實際執行身分驗證來源可讀，並確認協調器已啟用、目前正式處理期數已切到本期。若仍鎖在舊期，不把新期標為處理中；只有在課表／正式上線範圍明確時才切換，不因另一期先登記就提前切換。未另設語言需求時，配音預設英文、西班牙文、印尼文、高棉文、越南文、泰文；預計份數依本期實際堂次及各堂設定加總。
   - 建課時可一次填入每堂 YouTube 播放影片、另指定的英文 CC 影片及 Google Drive 原始影音（後兩者選填）；先驗證已填來源並依課程 UID 與播放影片 ID 確認中央登記，再建立課程、啟動中文辨識；選定原生英文 CC 時同步啟動獨立 CC 預抓。不得在已存在的課程上由建課入口覆寫額外來源或稿件；保留既有單獨修改的保護。
2. **先確立文字來源，再產生配音。** 建課及來源查驗完成後，原生 YouTube 英文 CC 預抓與中文辨識並行；預抓只是私有原始來源，不是英文定稿。
   - 中文路徑：授權音源 → Taiwan-Breeze 中文辨識 → 缺段／語速／重複／時間軸檢查及有界局部補救 → Modal Gemma 4 26B 自行部署中文語意校稿（逐批 12 段持久保存，完整來源驗證；不可增補講師未說內容）→ 自動建立未經人工校稿的中文來源，保留已人工確認的舊稿。
   - 英文路徑：優先依建課時指定的原生 YouTube 英文 CC 預抓；中文來源核准後才對齊並保存正式英文校稿來源（見下方 English CC prefetch standard）。若缺 CC，明確停止英文路徑、由使用者選擇；不得自動改成中文翻英，中文處理可獨立繼續。唯一例行人工關卡為英文定稿。
   - 五語路徑：以英文定稿為唯一翻譯來源，依當期核定路徑處理。第 268 期 NVIDIA 原生輸出試行須先獨立核對正式端點授權、實際價格、剩餘額度與長文容量，並確認 Modal 五語語意驗收可執行；兩道前置條件通過才啟用。四語整篇優先、高棉分批；技術及語意驗收通過才作正式文稿。原 Google Sheets LanguageApp 初譯（非 Google AI Studio）→ Modal Gemma 4 自動驗收路徑保留為其他期既有方案及經核定的試行回退方案，不得默認切換。正式稿 → Edge TTS → Drive 回存 → 網站分享驗證。
   - 費用保護：凡未有適用於當期期數、月份及處理階段的明確額外實付授權，Modal 必須驗證零自付保護與足夠額度；有特定授權亦須依其範圍及預備額核對即時帳務，不得跨期或跨階段沿用。第 268 期中文校稿的特定 US$6 實付授權不等於 NVIDIA 或五語語意 QA 授權。不使用 Google AI Studio/Gemini API、不自動轉未獲授權的付費 API。每步保留可續跑的版本與進度；校稿未完成不得把 ASR 原稿冒充已校稿，不重跑已完成成果，不覆寫現有人工定稿。
   - 中文辨識的覆蓋率通過不等於逐段正確。Taiwan-Breeze 在保存前額外檢查極短段落字數、異常語速及相鄰長重複；以原音訊指紋驗證有界局部重辨識，只處理異常及必要相鄰時段，不重辨整堂、不得僅靠文字刪除講師實際重複。GitHub CPU 局部補救不額外派 Modal GPU；缺段補救最多 10 個窗口、300 秒且不超過全課 15%，單窗口不超過 45 秒；局部語速／重複補救優先 5 個窗口、150 秒；對獨立異常採緊縮整段窗口仍超限時，允許CPU最多 8 個窗口、240 秒，且不超過全課 15%，單窗口不超過 90 秒。未通過覆蓋率、內容密度、時間戳、重複及來源驗證就停止且保留原稿。已存在、未校稿的異常 ASR 可在授權中文工作者內以精確原始 SHA 與原始檔案版本校驗後恢復，先備份三個原始檔並驗證，後更新 TXT/SRT/JSON（JSON 最後）；任何人工校稿、英文稿、原始來源或並行修改皆禁止覆寫。重試沿用同一備份與候選，不重複解碼；初次辨識完成即在原課程私有處理紀錄保存與音訊 SHA、課程 UID、模型版本及詞庫快照綁定的原始辨識與 VAD 證據，任何後續缺段或逐段檢查失敗都沿用其檢查點，只補異常區間，不應因驗收未過丟掉整堂結果。不得據此跳過 Modal 語意校稿或放寬費用。
3. **趕交付也不混淆草稿與正式。** 有明確期限且已獲准時，完整初譯可先配音交付，明標「初譯配音・未驗收」，保留後續自動驗收；不得把第 266 期的一次性跳關、取消預算限制或放寬分享權限照搬到其他期。正式輸出仍以該版驗收結果為準。臨時優先某堂只改處理順序，不把其他堂移出佇列。
4. **有成品就只補匯入。** 配音完成、Drive 收到成品、網站可分享是三個不同狀態。漏通知或暫時匯入失敗由協調器按課程、語言與精確成品版本重試匯入；不得因漏通知重派配音、以舊版代替，或覆寫原始檔。超出重試範圍要留可追查的階段與錯誤；以當期缺件為範圍處理，保留已驗證的可用成果。
5. **以學員端驗收，不以工作成功代替。** 逐堂逐語言確認 Drive 檔案存在且非空、版本相符、分享權限符合原先授權，網站「分享訊息」要含相符可開啟的連結，並驗證可複製或有選取文字備援。開課前以課表所列時間檢核，交代「已驗收」、「初譯可用」、「缺件／卡關」與實際份數。只有網站端可用才算交付；稽核日誌、公共 GitHub 不放原片、逐字稿、私人連結或憑證。

## 道場專有名詞庫（2026-12-26 使用者確認）
- 中文定稿按鈕可能只是允許流程繼續，不能據此認定逐字稿經人工校正。
- 人工詞庫確認完全獨立：課程照當下已確認詞庫繼續，候選詞可任何時間處理，絕不為候選等待或自動覆蓋既有定稿。新詞不可直接當成標準詞。
- 五個使用點：中文 ASR 標準詞提示、中文語意校稿上下文（別名非全域替換）、英文 CC 對照提示（不改原 CC）、其他語言初譯鎖定譯名、版本綁定的自動驗收。參見 [詞庫規格](translation-system/GLOSSARY_WORKFLOW.md)；測試成功不代表正式模型推理已成功。

## Google Apps Script deployment is part of every Bridge change

The owner explicitly requires: **Never stop at a GitHub commit when changing Apps Script. Deploy the production Apps Script yourself and verify it, without asking the owner to remind you.**

### Production targets
- Apps Script project ID: `1bHp7jaEZJgFQ_4D-TKa4xMbtYqVbImHykojtMF-NCnr4n6Ey9srF-MhM`
- Production Web App deployment ID: `AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3`
- Public health endpoint: `https://script.google.com/macros/s/AKfycbyyMjEUqDdhsXWwCWKRTjpyhzdrdXnKhJYZIyiQ-QblOR_nhUdxtv9tqujw5VHkbyZ3/exec?action=bridge_preflight`
- Apps Script source of truth: `bridge/apps-script/*.gs` and `bridge/apps-script/appsscript.json`.
- Keep the original deployment ID (and therefore the public /exec URL) intact. Avoid deploying a new URL or updating any other deployment unless specifically required.

### Mandatory sequence for every future Apps Script source edit
1. Check the latest GitHub branch and the current remote Apps Script source. Back up the remote source with authenticated `clasp pull` into a distinct temporary directory; do not overwrite unsaved remote changes.
2. Run JavaScript syntax and relevant native/studio tests before changing production. If validation fails, fix first.
3. Use an authorized `clasp` session to push the exact updated source files (all six `Code.gs` / `Native*.gs` files and the manifest) into the existing Apps Script project. Never place OAuth credentials in the repo or frontend.
4. **Update the existing formal Web App deployment**, using the installed CLI help. With the verified clasp 3.4.1, use `clasp update-deployment <existing-id> --versionNumber <new-version> --description "SoulKey GitHub <sha>"` after creating the intended version.
5. Read back `clasp deployments` and verify the formal deployment version incremented. Perform a real request to `action=bridge_preflight` and require HTTP 200 and `"bridge-ready"`. Check relevant runtime behavior where possible.
6. Report both the GitHub commit and the newly deployed Apps Script version. **A successful GitHub Actions run is not proof of an Apps Script deployment.** If authentication, network, or authorization prevents deployment, state that the source was updated but production was *not* updated; never claim success or ask the owner to perform routine manual copy/paste.

### Verified state at 2026-11-15
- Remote HEAD source matched GitHub commit `e82d21e` byte-for-byte after newline normalization.
- Formal deployment was updated from v107 to **v108** using `clasp deploy --deploymentId` (without changing its URL).
- Public `bridge_preflight` returned HTTP 200 and `{"ok":true,"message":"bridge-ready",...}`.
- A remote-source snapshot was taken first.
- This policy file only changes documentation, not Apps Script runtime source, so it does not itself require a new Apps Script version.

## Other protections
- Do not change root `index.html` or `.github/workflows/update_dm.yml` for Studio changes.
- Studio lives under `studio/`.
- Do not expose GitHub tokens, Google OAuth tokens, API keys, or `clasp` credentials.

## English CC prefetch standard (2027-01-01 owner approved)
- New registered P268+ courses selecting native YouTube English CC dispatch an independent lightweight native-only CC prefetch alongside Chinese ASR. The prefetch is a private, course UID and exact playback/CC-video-bound raw source file, not the canonical aligned CC, English draft, or Final. It does not require Chinese approval; it performs intrinsic timestamp/text checks only and uses the existing enabled native provider path, never AI translation.
- After approved Chinese source is available, the existing English alignment stage reuses the exact matching prefetch and requires verified original duration, temporal overlap, native track provenance and read-back before committing canonical youtube.en.json. No source changes, generated translations, early English Final, or overwrite of existing human drafts. A failed prefetch stays visibly stopped for explicit retry or user-selected source, not an automatic translation fallback. Chinese processing must continue independently.

## ASR local repair planning follow-up (2027-01-01)
- Prefer the 5-window / 150-second / 15% / 90-second limits. If compact independent whole-cue windows alone exceed 5 or 150 seconds, permit the pinned CPU-only rescue up to 8 windows and 240 seconds, also capped at 15% of actual source. The 90-second single-window and all quality checks stay unchanged. If including both neighboring cues would exceed a limit, choose minimal whole-cue windows, with the shortest relevant context for density anomalies and all implicated repeat cues. Independent adjacent windows need not be merged. Numerical-only diagnosis precedes planning; final density/repetition, word-loss and waveform coverage checks are unchanged. Fail closed if even compact windows exceed bounds or the candidate fails. The saved raw checkpoint avoids a full re-decode.

## Explicit Chinese Final to English (2026-12-26)
- When the owner explicitly selects Chinese-to-English, use the existing Apps Script LanguageApp native translation service (not the disabled Gemini/Google AI Studio API). Keep the exact Chinese Final revision and course identity, preserve manually emptied rows, and checkpoint only the English draft. Never overwrite Chinese, CC, or human English files. Do not infer a Chinese path from CC failure. An English draft is not English Final; human review remains required.

## P267 temporary QA compute authorization (2026-12-26)
- Owner explicitly requested to remove the premature budget stop for this period and allow monthly metered use over US$10. Resume P267 QA under explicit period/month authorization, at most two P267-only QA lanes for the 23:00 delivery deadline (v181), live billing checks before compute, US$27 conservative metered ceiling with US$4 aggregate reserve for parallel jobs (US$2 for serial jobs) and zero actual billing. This is not a claim of a verified account hard cap and does not authorize unlimited charges, paid APIs, other periods, or modifying existing Chinese or English Finals. Retire authorization at month end; future periods need a verified account cap or a fresh scoped authorization.

- P267 deadline acceleration (v180): batch initial translation with exact segment-marker and confirmed glossary restoration checks; fall back to individual requests if any marker is damaged. Up to 96 items per QA invocation, same approval rules. Missing WAV asset can be re-imported only after the exact current release asset appears; do not re-synthesize. Four lessons' English Finals and manual Chinese edits remain untouched. No initial-draft audio exception for P267 without explicit owner authorization.

- P267 QA root-cause follow-up: compare exact numeral tokens; for es/id/vi permit only well-formed English comma-grouped integers to equivalent dot-grouped integers, rejecting changed or additional numbers. A scoped successful QA worker requests one guarded refill after the receipt is committed; the five-minute coordinator remains fallback, never bypassing active lanes, budget, revision or cooldown gates.

- 2026-12-27 00:12 Taipei: owner approved at most US$6 additional actual Modal charges solely for P267; separate explicit paid authorization expires at month end. Application guard uses live metered and billed balances, a US$34 conservative total metered ceiling and US$4.50 parallel / US$2.50 serial reserve against the US$6 billed ceiling. No unlimited spending and no claim of a verified provider hard cap; no paid model API. One exact signed recovery is permitted for the verified P267-L01 Indonesian deferred budget job.

- 2026-12-27 00:19 Taipei owner requests sequential lessons: starting P267, scheduled initial translation, QA and TTS processing prioritizes earliest registered lesson; advance only after every selected audio has current formal delivery proof and actual file verification. Do not cancel already-issued jobs or block exact release imports. Human review/intake remains available; never overwrite existing Finals or historical assets.

- 2026-12-27 00:35 owner requests a complete six-language copyable share announcement on L01 and L02 delivery. Existing classroom originals expose editor permissions. Use the narrowly signed six-language viewer-only copy path, never modify original access, and send the verified public playback links only to the owner for their own forwarding.

- P267 lesson 1 follow-up: Khmer and Thai explicit local digits must compare by their exact numeric value; source 7-Eleven permits the known Thai brand spelling, and a standalone English ten may match a Thai explicit 10 only at equal occurrence counts. Do not approve changed values. One early QA retry for the five verified format false positives preserves all other cooldowns and requires actual model results.

- Owner decision 2026-12-27 00:51 Taipei supersedes the P267 QA requirement only for this period: direct complete translations to TTS; stop new AI semantic QA, preserve existing approved outputs, label all other generated audio as initial translation / unverified, retain exact source, waveform, playback and viewer-only proof. Sequential lesson gate uses verified delivery (formal or explicitly authorized unverified audio), not automatic formal approval. No new paid QA usage; P268+ resumes normal QA.

## 第268期起：交付效率與費用保護（2026-12-27）
- 依[第267期交付檢討](translation-system/P267_POSTMORTEM.md)執行：本期24/24已交付，直接配音例外只限P267。任何下一期先核對實際課表、英文來源、預算、審核權限及交付期限。
- 每堂依序交付；正常QA改用已支持的96段上限，已批准的結果立即觸發配音，工作完成只補派當前期下一個合法QA工作；保留單槽及實際預算檢查、冷卻、精確版本和5分鐘watchdog。不得將一次失敗或逾時視為需要重跑已存在的TTS。
- 只有完整回存、播放與權限證明才視為交付；若預算、期限或來源阻礙，提早回報而不是讓操作者重試或等待到深夜。未經授權不得增加實付、不使用Google AI API、不自動將初譯改稱正式驗收。


## 第268期試行長文翻譯（2026-12-27 使用者同意）
- 已核定四語先試整篇、高棉語分批、遇到問題可回復的規格，見 [第268期試行方案](translation-system/P268_TRANSLATION_PILOT.md)。v191 已部署，使用者已確認NVIDIA正式生產授權，但新路徑仍預設pending，須在實際P268開期並核實帳務後才啟用；四語完整試驗不等於語義合格。見 [正式部署及開關文件](translation-system/P268_TRANSLATION_RUNTIME_READINESS.md)。
- NVIDIA 免費 API 試用受內部評估條款限制，不得用於正式課程交付。需先確認生產服務授權或合法自部署模型、預算與測試結果；保留原流程，未確認不得正式切換或花費。

## P268 Chinese polish recovery authorization (2027-01-02)
- Owner explicitly approved at most US$6 additional actual Modal charges for P268 only; January 2027, exact registered L01/L03/L04 Chinese polish. Use live monthly billed and metered readings, US$5 then US$4 conservative reserves, US$6 net / US$34 metered ceilings, serial workers and existing bounded model/checkpoints. This is software protection, not a verified workspace hard cap; no blanket zero-spend assertion. Do not re-decode the verified original ASR, enable another model or spend for other periods.

## NVIDIA standing permission and billing protection (2027-01-02 owner approved)
- Preserve the previously confirmed P268 NVIDIA production permission independently of account billing evidence. Do not re-test models, rotate keys, or ask the owner to re-authorize the same route merely because a day elapsed. Recheck actual entitlement only on a real change/revocation or provider authentication failure. Billing proof has the provider plan's real validity, not an artificial 24-hour cutoff. Verified bounded plan, exact endpoint, rate, remaining balance, authorized budget and reserved ledger still gate every provider dispatch; an indefinite plan requires verified provider-bounded exposure. Actual provider auth/payment denial blocks the affected evidence; 429 remains rate/quota rather than assumed paid exhaustion. Separate Modal five-language QA authorization stays in force. See [runtime readiness](translation-system/P268_TRANSLATION_RUNTIME_READINESS.md).

## P268 NVIDIA explicit owner request authorization (2027-01-02 19:59 Taipei)
- Owner expressly instructed the existing NVIDIA API to run despite unavailable account billing evidence. This is exact P268 L01/L03/L04 five-language production only, expiring 2027-01-04 00:00 Taipei, not a general paid authorization nor a claim of a US dollar cap. Use signed P268 owner scope, same confirmed API endpoint and models, 80 total requests / 3,000,000 reserved input bytes / 900,000 maximum output tokens / at most 12 calls per lane, no reserve refund, no blind provider retry. Only use this when actual account billing evidence is missing, never override a known expired plan, actual payment/auth/quota rejection or exhausted bounds. Preserve source/hash, human Final, structural validation, semantic QA and Edge TTS/Drive/share controls. Does not authorize any additional Modal charges or other periods/models.
