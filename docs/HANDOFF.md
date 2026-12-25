# 鬥地主 (`dou-dizhu`) 專案交接

## 目標與使用情境
- 撲克牌類家族第九款作品，提供 **3 人 54 張 1v2 鬥地主**（單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、54 張 Mental Poker SRA 加密洗牌與 3 張底牌同步亮牌、「記牌」15 點數紅字炸彈警示、「◎ 評估」、完整叫分/搶地主/加倍/封頂/春天/反春天變體、10 題經典必勝殘局、`DOUDIZHU-RECORD v1` 匯出與手動貼上還原、18 語系與 `offline.html`）。

## 使用者已確認的偏好、專案例外及原因
- 採 GitHub 建倉冷卻策略：**僅完成本機 `git init` + `main` 初始提交，暫勿執行 `gh repo create`**；由總控窗口於冷卻後統一補建倉推送並同步 `webApps`。
- 專案例外：`p2p-net.js` 排除於 `offline.html`（離線保留單機／同機／10 題殘局／牌譜／AI）；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）；大小鬼卡片代碼採 **`JB` (52) / `JR` (53)** 以避開黑桃 J (`SJ`, id=49) 撞碼。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`（擴充 52=小鬼 / 53=大鬼 純 SVG 徽章）、`mental-poker.js`（`deckSize: 54` 17×3+3 底牌）、`p2p-net.js`（前綴 `taione-ddz-`）。
- 遊戲核心與介面：`dou-dizhu-core.js`、`dou-dizhu-ai.js`、`app.js`、`locales.js`（18 語系）、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v001`）、`sw.js`、`site.js`（GoatCounter `/dou-dizhu/`）、`download.js`（`Ctrl+S`/`⌘S`）、`versions.js`、`offline.html`、`icons/app-{180,192,512}.png`。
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
- 待實機人工驗證：iPhone/Android 實體機安裝／頂端安全區／20 張手牌雙排滑選觸感、公網 NAT WebRTC 連線。

## Git 狀態與下一步
- 本機分支：`main`（即將建立 `v001` 初始提交，工作區乾淨，無遠端 `origin`）。
- 公開清單 `webApps` 與 Local 清單尚未同步（待冷卻後執行上方補發布指令）。
