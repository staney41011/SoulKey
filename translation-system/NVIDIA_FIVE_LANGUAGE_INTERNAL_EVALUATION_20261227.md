# SoulKey NVIDIA 五語內部測試（2026-12-27）

範圍：同一組自行撰寫的四段模擬道學課程英文，非真實第267期稿件。比較五種目標語言，無 Modal GPU、未更動 main 或正式課程。受 NVIDIA API Trial Terms 約束，所有試用輸出僅供內部評估，不作課程配音或交付。

## 連線與回應

新金鑰更新後，原本403問題已確認至少對 Qwen4 和 Nemotron 解除。試用結果：
| 模型 | 回傳非空結果 | 結構合格（不做自動修補） | 說明 |
|---|---:|---:|---|
| Qwen4-35B-A3B | 5/5 | 3/5 | 印尼、高棉以 Markdown 包裝；四段ID實際仍齊 |
| Nemotron 3.5 Lightning 30B | 5/5 | 4/5 | 高棉大量重複、截斷，無法解析，實質僅4/5完成 |
| Riva Translate 4B | 0/4 | N/A | 四語35秒左右未成功，舊客戶端包裝為 RuntimeError；原文檔不支援高棉 |
| Gemma 3 12B | 0/5 | N/A | 全部 HTTP 404 |
| MiniMax M3.1 Flash | 0/5 | N/A | 全部45秒逾時 |

## 同題品質檢視（助理初審，非母語專家驗證）
| 語言 | Qwen4（秒） | Nemotron（秒） | 判斷 |
|---|---:|---:|---|
| 西語 | 1.87 | 2.23 | Qwen 意義及詞彙較自然；Qwen 指涉有小文法問題，Nemotron 開頭稱呼不自然 |
| 泰語 | 1.82 | 3.48 | Qwen 混入中文「道友」；Nemotron 將修道近似一般訓練、對良知表達有誤；皆需驗收 |
| 印尼語 | 3.87 | 1.81 | Qwen 未翻譯 senior fellow practitioner；Nemotron 第二段捐款主體與寺院語意表達不佳 |
| 越南語 | 3.62 | 2.43 | Qwen 較忠實且通順；Nemotron 對良知及行文有偏差 |
| 高棉語 | 22.34 | 19.04 | Qwen 未完整在地化、良知譯法有重大疑慮；Nemotron 重複且達 token 上限截斷，拒絕 |

Qwen4 的五語均保留 60,000、6,000、2025 的數值（地區千分位不同仍等值），Nemotron 有效四語同樣保留。所有項目皆未作母語審校。Qwen4 五語平均6.70秒（中位3.62秒）；Nemotron 5.80秒（中位2.43秒），含一次失敗的19.04秒，不可當作完整譯文效能比較。樣本僅四段，未驗證正式課程長度、尖峰可用性、實際成本或與 LanguageApp 同題差距。

## 建議
Qwen4 可列為優先測試候選；不因成功回傳就判定可直接TTS。高棉語另比較 Qwen3 系列與 AI Singapore SEA-LION 4B（自部署模式，須確認授權及費用），以防漏譯、異文、重複生成、否定及數字差異、專有詞彙和原始段落完整性作門檻。禁止自動將試用結果寫回正式稿件；正式部署需合法運算路徑。

Evidence: [renewed-key run](https://github.com/staney41011/SoulKey/actions/runs/52055414631) · [alternative model run](https://github.com/staney41011/SoulKey/actions/runs/52055693203).
