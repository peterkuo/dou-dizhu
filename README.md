# Dou Dizhu Classic

A clean, zero-dependency, 3-player 54-card **Dou Dizhu** (1v2 climbing card game) static Web App built with pure SVG cards, zero-trust Mental Poker (SRA) online rooms, Lv.1–Lv.6 calibrated AI, a 15-rank bomb tracker, 10 classic winning endgame puzzles, and a portable offline HTML download.

> Author note: I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

- **Public catalog**: https://peterkuo.github.io/webApps/
- **License**: [MIT License](./LICENSE) (© 2026 TaiOne)
- **Live URL (pending publication)**: `https://peterkuo.github.io/dou-dizhu/`

## Features

- **1 to 3 human players + AI fill**: Play Solo vs AI, Pass & Play (with fullscreen anti-peek hand-over curtain), or Online P2P (4-character room code, QR `<svg>`, up to 8 read-only spectators).
- **Complete 54-card rules (14 combo types)**: Single, Pair, Triple, Triple+1, Triple+Pair, Straight (≥5, 3–A), Double Straight (≥3 pairs), Plane (without wings / single wings / pair wings, including duplicate-rank wing edge cases like `333444555+666`), Four+2 singles, Four+2 pairs, Bomb, and Rocket (Small Joker + Big Joker).
- **Full bidding & scoring variants**: Classic Bid (1/2/3 pts, default), Grab Landlord (`×2` per rob), optional Doubling (`×2`), multiplier cap (`Unlimited / 16× / 32× / 64×`), Four+2 toggles, Spring (`×2`), Anti-Spring (`×2`), and strict zero-sum scoring.
- **Undo consent rule**: Immediate unconditional undo against AI; human-to-human approval dialog in Pass & Play / P2P (`↶ Undo │ ↷ Forward`).
- **Lv.1–Lv.6 calibrated AI & “◎ Eval”**: Strict hidden-information isolation, hand decomposition, bidding/doubling advice, 1v2 farmer teamwork (gatekeeper blocking, feeding partner, single/pair alerts), bomb timing, CRN determinization rollouts, and opponentLevel-adjusted win-rate estimates.
- **15-rank card tracker**: Highlights remaining Big/Small Jokers, `2`s, and 4-card bomb threats in red, alongside a 54-card matrix and per-player played lists with Landlord/Farmer badges.
- **Zero-trust Mental Poker P2P (54 cards)**: Commutative 257-bit SRA encryption deals 17 private cards per seat while keeping the 3 bottom cards cryptographically locked until the Landlord is decided, then reveals them synchronously and verifies the full proof post-round. AI seats run transparently on the host device.
- **Records & 10 endgame puzzles**: Export/download/paste `DOUDIZHU-RECORD v1` text to restore any game state, plus 10 shareable classic winning puzzles with QR links.
- **18 languages & offline HTML**: Automatic primary-language detection with 18 locales, 4 eye-friendly table felts, classic/4-color suits, pure SVG card faces (`JB` / `JR` jokers), and `Ctrl+S` / `⌘S` single-file `offline.html` download.

## Pure Leisure Notice

This game uses virtual scoring only. It contains no real money, deposits, cash-outs, or gambling features.

## Install & Offline Usage

- **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome)**: Open the **⋮** menu → **Install** or **Add to Home screen**.
- **Offline update rules**: Browser tabs check for updates automatically. Installed standalone apps update manually via **Help (`?`) → Check for updates and install**. Downloaded `offline.html` files never update automatically, even online.
- **Privacy**: Public visits on the official GitHub Pages URL send one anonymous page-view hit to GoatCounter (`/dou-dizhu/`) with no URL parameters, room codes, hands, or user data. Offline files and local previews send nothing.

## Local Development & Verification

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
