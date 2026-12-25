# Dou Dizhu (`dou-dizhu`) v001 品質驗收報告（AUDIT_REPORT）

- 驗收日期：2026-12-25
- 專案版本：`v001`（純靜態零依賴 Web App）
- 測試環境：Node.js v24.20.0、Windows PowerShell 5.1、Microsoft Edge Headless CDP

## 一、6 道品質驗收總表（撲克憲法版）

| 閘門 | 測試腳本 | 結果 | 關鍵數據 |
| --- | --- | --- | --- |
| **1. 獨立 Reference Model 差分測試** | `node tools/test-differential.mjs` | **PASS** | 全 14 種牌型（含 `333444555+666` 重複翼、`333444+7777`、`4444+7777`、禁 `2` 進順子）、4,000 次隨機 fuzz、1,000 局完整對局、10 題殘局往返、春天/反春天/封頂/嚴格零和 |
| **2. Property-Based 不變量與視野隔離** | `node tools/test-properties.mjs` | **PASS** | 54 張雙向編碼 (`parseCard(cardCode(i)) === i` 無撞碼)、未亮底牌前 `bottom === null`、無暗牌外洩、快照不可變、牌譜 `DOUDIZHU-RECORD v1` 往返、終局鎖定、15 點數剩餘守恆 |
| **3. AI 強度、戰術與 L1–L6 分級校準** | `node tools/calibrate-levels.mjs` | **PASS** | Duplicate 複式輪換座位（同一副牌分別當雙邊陣營）**相鄰 5 組全部勝率 > 52% 且 EV 全正**、0 非法出牌、P95 全數遠低於預算、農民送單與飛機/四帶二/連對殘局戰術通過 |
| **4. 隔離環境定向 Mutation Testing** | `node tools/test-mutation.mjs` | **PASS** | **12 / 12 KILLED (100%)**（M01～M12 涵蓋順子禁 2、王炸、炸彈比較、飛機重複翼、春天、反春天、零和、底牌洩漏、暗牌洩漏、先手禁過牌、封頂、四帶兩對開關） |
| **5. Mental Poker SRA 與 P2P 安全對抗** | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit $Q_p$ SRA `deckSize: 54`（17×3＋3 張鎖定底牌同步公開解密）、竄改底牌/金鑰/牌數皆拒驗、單張解密不外洩他牌、主動離開金鑰交接、`taione-ddz-` 前綴、觀戰零洩漏、重放防禦 |
| **6. 靜態檢查（18 語系/`offline.html`）＋ Edge 雙視窗 E2E** | `node --test tools/verify.mjs` & `node tools/test-e2e-edge.mjs` | **PASS** | `verify.mjs` **16/16**；Edge CDP：桌機 `1280×800` 0px 溢出、手機 `390×844` 0px 溢出（4 分頁切換保留選牌）、15 點數記牌器、搶地主切換、QR `<svg>` `184×184`、牌譜 `DOUDIZHU-RECORD v1` 貼上還原、雙分頁 P2P 54 張 SRA 雙端驗牌通過且底牌鎖定、`offline.html` `file://` 煙霧通過、**`errors=0`** |

## 二、AI L1–L6 Duplicate 複式輪換校準明細

| 對戰組合 | 高階勝率 | 高階平均 EV | 非法出牌 | P95 延遲 | 局數 |
| --- | --- | --- | --- | --- | --- |
| L2 vs L1 | **82.5%** | +2.05 | 0 | 0.4 ms | 80 |
| L3 vs L2 | **58.8%** | +0.38 | 0 | 0.3 ms | 80 |
| L4 vs L3 | **56.3%** | +0.13 | 0 | 3.8 ms | 80 |
| L5 vs L4 | **52.5%** | +0.42 | 0 | 26.7 ms | 80 |
| L6 vs L5 | **59.7%** | +0.89 | 0 | 87.2 ms | 72 |
| L6 vs L3 | **58.3%** | +0.71 | 0 | 89.6 ms | 48 |
| L6 vs L1 | **93.8%** | +3.04 | 0 | 83.6 ms | 48 |

> 延遲上限：L1–L5 ≤ 400ms、L6 ≤ 1000ms。全部遠低於上限。

## 三、POKER-GAME-SPEC.md 10 項憲法核對清單

1. **混搭補位（1～3 真人＋AI 補滿，Lv.1–6）**：✅
2. **悔棋鐵律與統一用語（`↶ 悔棋 │ ↷ 前進`，無「重做」）**：✅
3. **Mental Poker 257-bit SRA（54 張：17×3＋3 鎖定底牌同步公開）**：✅
4. **人類天花板 AI ＋ 嚴禁偷窺暗牌 ＋ L1–L6 校準**：✅
5. **即時輔助評估（「◎ 評估」，含 `opponentLevel` 換算、無「讓子」）**：✅
6. **變體規則選項化＋全鏈路同步（叫分制/搶地主、加倍、封頂、四帶二開關）**：✅
7. **完整牌譜 (`DOUDIZHU-RECORD v1` 含手動貼上還原)、局後攤牌與 10 題經典殘局**：✅
8. **桌機單頁雙欄 ＋ 手機滿版 4 輕分頁（含 15 點數記牌器）＋ 同機防偷窺遮罩**：✅
9. **純 SVG 54 張牌面（`JB`/`JR` 幾何小丑徽章、四色花色、護眼桌布、多局累計計分板）**：✅
10. **純休閒零賭博定性（虛擬計分、無真錢/儲值/兌換）**：✅

## 四、待實機人工驗證項目

- iPhone / Android 實體機 Safari / Chrome 加入主畫面、頂端安全區、雙排 20 張手牌滑動複選觸感與橫向旋轉。
- 公網跨網路 NAT WebRTC（PeerJS Cloud）真實 2～3 人＋觀戰連線。
