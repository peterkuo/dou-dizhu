# 鬥地主 (`dou-dizhu`) 專案交接

## 目標與使用情境
- 撲克牌類家族第九款作品，提供 **3 人 54 張 1v2 鬥地主**（單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、54 張 Mental Poker SRA 加密洗牌與 3 張底牌同步亮牌、「記牌」15 點數紅字炸彈警示、「◎ 評估」、完整叫分/搶地主/加倍/封頂/春天/反春天變體、10 題經典必勝殘局、`DOUDIZHU-RECORD v1` 匯出與手動貼上還原、18 語系與 `offline.html`）。

## 使用者已確認的偏好、專案例外及原因
- 採 GitHub 建倉冷卻策略：**僅完成本機 `git init` + `main` 初始提交，暫勿執行 `gh repo create`**；由總控窗口於冷卻後統一補建倉推送並同步 `webApps`。
- 專案例外：`p2p-net.js` 排除於 `offline.html`（離線保留單機／同機／10 題殘局／牌譜／AI）；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）；大小鬼卡片代碼採 **`JB` (52) / `JR` (53)** 以避開黑桃 J (`SJ`, id=49) 撞碼。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`（擴充 52=小鬼 / 53=大鬼 純 SVG 徽章）、`mental-poker.js`（`deckSize: 54` 17×3+3 底牌）、`p2p-net.js`（前綴 `taione-ddz-`）。
- 遊戲核心與介面：`dou-dizhu-core.js`、`dou-dizhu-ai.js`、`app.js`、`locales.js`（18 語系）、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v002`）、`sw.js`、`site.js`（GoatCounter `/dou-dizhu/`）、`download.js`（`Ctrl+S`/`⌘S`）、`versions.js`、`offline.html`、`icons/app-{180,192,512}.png`。
- 資料保存：持久化 key `dou-dizhu:state:v1`（`schemaVersion: 1`，`try/catch` 包裝，單／多人戰績分離）。

## 本機預覽、測試與驗收指令
```powershell
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs
node tools/test-e2e-edge.mjs
```

## GitHub 冷卻後一鍵補發布指令（總控窗口執行）
```powershell
Set-Location C:\projects\webApp\dou-dizhu
gh repo create dou-dizhu --public --source=. --remote=origin --description "Classic 3-player 54-card Dou Dizhu with Lv.1-6 AI, 15-rank tracker, 10 endgame puzzles, zero-trust Mental Poker P2P, and offline HTML."
git push -u origin main
# 啟用 Pages (main / root)
gh api -X POST repos/peterkuo/dou-dizhu/pages -f source[branch]=main -f source[path]=/
# 並登記 Local 清單與同步公開目錄 webApps
node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add dou-dizhu "Dou Dizhu Classic"
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs dou-dizhu --publish
```

## 已測項目與結果、實機待測項目
- 全部 6 道品質驗收與實機無頭 Edge E2E 全數通過，詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)。
- **2026-12-26 七點式穩定性 QA 與千局無頭壓測（`tools/state-test.mjs`）**：
  - 修復 11 項問題（`dou-dizhu-core.js`、`p2p-net.js`、`app.js`）：① 追蹤並清理 `redealTimer`＋`pendingRedeal` 防幽靈重發；② `cloneState` 保留 `initialTurn` 且 `importRecord` 修正 `PRESET_TURN: 0` 被 falsy 覆寫；③ `broadcastStateSync` 僅於終局 `finished` 傳送完整 SRA `proof`（局中只送 `cryptoVerified` 防止金鑰外洩）；④ 新增 `applyAction`（冪等 `reqId`／亂序 `seq`／`controllerEpoch` 優先於終局檢查）、`bumpControllerEpoch`、`sanitizeStateForPlayer`，Undo/Redo 維持 `seq` 遞增；⑤ `p2p-net.js` `filterForSpectator` 剝離 `state_sync` 機密欄位並清空 `heartbeatTimer`；⑥ 集中式 `cleanup()`、斷線 90s 逾時交棒補呼 `maybeScheduleAI()`、`reconnectToken` 重連清計時器與同時斷線獨立 timer 比對；⑦ 修正 P2P 客端 `hasOtherHumanPlayer()` 恆為 `false` 並驗 `undo_req`/`undo_resp` 身份與 `p2p_sent` 狀態；⑧ 補齊 `spectate`/`isHumanSeat`/`p2pTx` 防護、客端送出前鎖與房主拒收 resync；⑨ 終局悔棋回滾戰績，且 `startNewRound`/`loadPuzzle`/`ioImportBtn` 統一隱藏 `#passCurtain`/`#roundResult` 與清理舊 P2P；⑩ `renderEval` 於 `#passCurtain` 顯示時遮蔽建議防偷窺；⑪ `submitBid`/`submitDouble` 拒絕 `null`/`''`/`boolean`/`NaN`/`Infinity` 隱性轉型。
  - `[KNOWN_BUGS_CANDIDATE]` [Mental Poker 局中金鑰外洩] 房主於開局即隨 `state_sync` 廣播含全場私鑰的 `proof` 驗牌包供客端預驗，等同提前外洩他家手牌與底牌 -> 局中僅傳布林 `cryptoVerified` 狀態，完整 `proof` 必延至 `phase === 'finished'` 才公開供全員獨立複驗。
  - `[KNOWN_BUGS_CANDIDATE]` [0 號座位 falsy 覆寫與轉型] 牌譜匯入以 `Number(meta.PRESET_TURN) || landlord` 會把合法 `0` 號座位當 falsy 退回地主，且 `Number(null/''/false) === 0` 會穿透合法出價/過牌檢查 -> 座位還原必以 `Number.isInteger` 判斷，數值動作入口必明確排除 `boolean`/`null`/`''`。
  - `[KNOWN_BUGS_CANDIDATE]` [同機防偷窺評估欄側漏] 同機傳玩顯示 `#passCurtain` 遮罩時只隱藏手牌與記牌表卻漏擋 `renderEval`，開啟「◎ 評估」會洩漏下一位真人推薦出牌 -> 所有涉及當前座位手牌之輔助面板與行動條必同步檢查 `curtainPendingFor !== -1`。
  - 驗證結果：`node tools/offline.mjs` 重建完成、`node tools/state-test.mjs` → `PASS: [dou-dizhu] 1000 games, 0 errors`、`node --test tools/verify.mjs` → `16/16 pass`、`stability-lint` → `0 error(s), 0 warn(s)`、`test-differential.mjs` / `test-properties.mjs` / `test-crypto-p2p.mjs` / `test-mutation.mjs`（12/12 KILLED）/ `test-e2e-edge.mjs`（errors=0）全數通過。
- **2026-12-26 `v002` 依 `docs/REVIEW.md` 完成 Top 3 與關鍵 Bug 修繕**：
  - 手機主牌桌可見性與 44px 熱區：`#modeBadge` 改為可點擊開啟模式與規則按鈕，於 `.table-meta-bar` 右側新增行動端 `.mobile-table-tools`（`↶` 悔棋、`◎` 評估、`↺` 新局、`☰` 模式，皆 ≥ 44×44px），解決 `<= 959px` 牌桌分頁工具列消失問題。
  - 觸控滑選修正：`renderHand` 移除觸控無效的 `pointerenter`，改以 `pointerdown` + `window` `pointermove` + `document.elementFromPoint()` 跨牌偵測，並於手機 `.player-hand` 加 `touch-action: none`。
  - 狀態機與互動補齊：`ioImportBtn` 還原進行中牌譜後補呼 `maybeScheduleAI()`；修正 P2P 非房主第 0 手 `#undoBtn` 誤啟用；`#resetScoreBtn` 補上 R099 二次點擊防誤觸確認（18 語系 `resetScoreConfirm`）；新增單機 `?seed=` 牌局分享與桌面快捷鍵（`Enter` / `P` / `H` / `Ctrl+Z`）。
  - 精簡介面與視覺去 emoji：純 SVG 線條皇冠／麥穗取代全部 `👑`/`🌾`；`#modeDialog` 切至 `Online P2P` 時隱藏 `#applyModeBtn` 與 `#seatConfigBox`、加入／觀戰後自動收合、收起開發用通道至 `?dev=1`、移除與 `#helpDialog` 重複之外觀設定、新增 `#modePuzzlesBtn` 殘局直達入口；54 張矩陣改 `<details>` 摺疊聚焦 15 點數紅字炸彈警示；校正 P2P 文案移除過度宣稱之「Zero-trust」改為精確的「SRA 加密洗牌與局後驗證」。
  - 驗證結果：`node tools/offline.mjs` 重建完成、`node --test tools/verify.mjs`（16/16 pass）、`stability-lint`（0 error, 0 warn）、`stability-smoke`（5/5 gates）、`tools/state-test.mjs`（1000 games, 0 errors）、`tools/test-e2e-edge.mjs`（含手機 44px 工具列與 `pointermove` 觸控滑選實測，errors=0）全數通過。
- **2026-12-27 版面與互動規範對齊（依 `POKER-GAME-SPEC.md` 最新修訂）**：
  - 桌機 `>= 960px` 左側 100% 全滿屏大牌桌：透過 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側 `pane-table` 以 `container-type: inline-size` 自適應放大牌面（`1280×800` 下手牌寬 `84px`、左側 `top=10px` 滿高零垂直溢出、手機 `390×844` 維持精簡頂列＋4 分頁 0px 水平溢出）。
  - 座位家別一致標示（18 語系）：`locales.js` 補齊 `seatLabelYou` 並更新 18 語系 `you`/`leftSeat`/`rightSeat`（`zh-TW`/`zh-CN` 採「本家（你）／下家／上家」與「玩家 {n}（你）」，`en` 採 `Seat 1 (You)`／`Seat 2`／`Seat 3`），`app.js` `seatDisplayName` 與 `index.html` 預設文字同步消除裸寫「你／You」，放寬 `.seat-name` 上限。
  - 消滅偽按鈕與結算彈窗 `×`：`#evalStatusTag` 由 `<span>` 改為可點擊切換評估開關的 `<button aria-pressed>`（同步連動 `#evalToggleBtn`）；`#roundResult` 補右上低調 `#resultCloseBtn`（`×`）並以 `resultDismissed` 旗標維持關閉狀態不因重繪彈回（`startNewRound`/`loadPuzzle`/undo/redo/匯入/新局 P2P 自動重置）。
  - 驗證結果：`node tools/offline.mjs` 重建完成、`node --test tools/verify.mjs`（16/16 pass）、`stability-lint`（0 error, 0 warn）、`tools/test-e2e-edge.mjs`（含桌機滿高牌桌、座位家別、評估膠囊切換、結算 `×` 關閉、P2P 雙端、離線檔，errors=0）全數通過。
- 待實機人工驗證：iPhone/Android 實體機安裝／頂端安全區／公網 NAT WebRTC 連線。

## Git 狀態與下一步
- 本機分支：`main`（追蹤 `origin/main`，已排除未追蹤的 `docs/REVIEW.md`）。
