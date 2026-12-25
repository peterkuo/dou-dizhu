# Dou Dizhu (`dou-dizhu`) 專案規範與例外

- 本專案為撲克牌類家族第九款作品，嚴格遵循 `C:\projects\webApp\webapp-kit\docs\POKER-GAME-SPEC.md` 與 `KNOWLEDGE-POKER.md`。
- 語言：對外網頁、預設 HTML、GitHub About 與 `README.md` 用英文；內部交接與協作文件用繁體中文（台灣）。
- 本專案為獨立 Git 儲存庫，預設分支 `main`；目前處於 GitHub 建倉冷卻期，**僅完成本機提交，暫勿執行 `gh repo create`**。

## 已核准專案例外與技術邊界

1. `p2p-net.js`（零 CDN 原生 `WebSocket` / `RTCPeerConnection`）排除於 `offline.html`（離線單檔保留單機、同機傳玩、10 題殘局、牌譜與 Lv.1–6 AI；線上房提示需連網版）。
2. `offline.html` 僅保留 R042 `moreAppsLink` 單一白名單外連（`https://peterkuo.github.io/webApps/`，僅點擊另開分頁）。
3. 大小鬼卡片代碼使用 **`JB` (52, Small Joker) / `JR` (53, Big Joker)**，避免與黑桃 J (`SJ`, id=49) 撞碼。

## 常用指令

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
