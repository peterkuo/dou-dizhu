// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'ddz-edge-'));
const debugPort = 9400 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`({
    lang: document.documentElement.lang,
    title: document.getElementById('appTitle')?.textContent,
    version: document.getElementById('version')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
    mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
    handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
    bottomSvgCount: document.querySelectorAll('#bottomCardsRow svg.pcard-svg').length,
    undoText: document.getElementById('undoBtn')?.textContent,
    fwdText: document.getElementById('redoBtn')?.textContent,
    moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
    seat0Name: document.getElementById('seat0Name')?.textContent,
    seat1Name: document.getElementById('seat1Name')?.textContent,
    seat2Name: document.getElementById('seat2Name')?.textContent,
    sbNames: [...document.querySelectorAll('#scoreboardGrid .sb-name')].map(el => el.textContent),
    layout: (() => {
      const tb = document.querySelector('.topbar').getBoundingClientRect();
      const pt = document.querySelector('.pane-table').getBoundingClientRect();
      const ps = document.querySelector('.pane-side').getBoundingClientRect();
      const c0 = document.querySelector('#playerHand .card-btn')?.getBoundingClientRect();
      const felt = document.querySelector('.table-felt');
      return {
        tbTop: Math.round(tb.top), tbLeft: Math.round(tb.left), tbRight: Math.round(tb.right),
        tbOverflow: document.querySelector('.topbar').scrollWidth > document.querySelector('.topbar').clientWidth + 1,
        ptTop: Math.round(pt.top), ptLeft: Math.round(pt.left), ptRight: Math.round(pt.right), ptBottom: Math.round(pt.bottom),
        psTop: Math.round(ps.top), psWidth: Math.round(ps.width),
        cardW: c0 ? Math.round(c0.width) : 0,
        feltOverflowY: felt.scrollHeight > felt.clientHeight + 1,
        innerH: window.innerHeight
      };
    })(),
    state: window.DouDizhuApp?.getState()
  })`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.equal(dInfo.title, '鬥地主');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.equal(dInfo.handSvgCount, 17);
  assert.equal(dInfo.bottomSvgCount, 3);
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');
  // Spec 1: Desktop full-height left table with topbar inside right sidebar
  assert.ok(dInfo.layout.ptTop <= dInfo.layout.tbTop + 1, 'Left table must align to top of right topbar: ' + JSON.stringify(dInfo.layout));
  assert.ok(dInfo.layout.tbLeft >= dInfo.layout.ptRight - 1, 'Topbar must be tucked into right column: ' + JSON.stringify(dInfo.layout));
  assert.ok(dInfo.layout.ptBottom >= dInfo.layout.innerH - 16, 'Left table must reach bottom viewport edge: ' + JSON.stringify(dInfo.layout));
  assert.equal(dInfo.layout.tbOverflow, false, 'Right topbar must not overflow horizontally: ' + JSON.stringify(dInfo.layout));
  assert.ok(dInfo.layout.cardW >= 76, 'Desktop card width should scale generously, got ' + dInfo.layout.cardW);
  assert.equal(dInfo.layout.feltOverflowY, false, 'Desktop felt table must not overflow vertically');
  assert.ok(dInfo.layout.psWidth >= 306 && dInfo.layout.psWidth <= 346, 'Right sidebar width 308-344px, got ' + dInfo.layout.psWidth);
  // Spec 2: Consistent seat label showing which seat is player
  assert.equal(dInfo.seat0Name, '本家（你）');
  assert.equal(dInfo.seat1Name, '下家');
  assert.equal(dInfo.seat2Name, '上家');
  assert.deepEqual(dInfo.sbNames, ['本家（你）', '下家', '上家']);

  // Check Tracker: 15-rank counter + 2 jokers + 52 matrix + 3 played seats
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(120);
  const trk = await desk.client.eval(`({
    ranks: document.querySelectorAll('#rankCounterGrid .rc-cell').length,
    jokers: document.querySelectorAll('#jokerMatrix .dm-joker').length,
    cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
    playedSeats: document.querySelectorAll('#playerPlayedList .played-seat-card').length,
    hotKeys: document.querySelectorAll('#rankCounterGrid .hot-key, #rankCounterGrid .bomb-risk').length
  })`);
  assert.equal(trk.ranks, 15, '15-rank tracker required');
  assert.equal(trk.jokers, 2, '2 joker tracker slots required');
  assert.equal(trk.cells, 52, '52 standard card matrix slots required');
  assert.equal(trk.playedSeats, 3, '3 player played lists required');

  // Switch preset to happy (Grab Landlord)
  await desk.client.eval(`window.DouDizhuApp.setRulesPreset('happy')`);
  await wait(200);
  assert.equal(await desk.client.eval(`window.DouDizhuApp.getState().preset`), 'grab');

  // Open Eval ("◎ 評估") & verify #evalStatusTag pill is a clickable <button> toggling eval state
  await desk.client.eval(`document.getElementById('sideTabEval').click()`);
  await wait(120);
  const pillToggle = await desk.client.eval(`(() => {
    const pill = document.getElementById('evalStatusTag');
    const isBtn = pill && pill.tagName === 'BUTTON';
    const before = { pressed: pill.getAttribute('aria-pressed'), text: pill.textContent };
    pill.click();
    const afterOn = { pressed: pill.getAttribute('aria-pressed'), text: pill.textContent, bodyLen: document.getElementById('evalBody').textContent.length, togglePressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed') };
    pill.click();
    const afterOff = { pressed: pill.getAttribute('aria-pressed'), text: pill.textContent, togglePressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed') };
    pill.click();
    return { isBtn, before, afterOn, afterOff };
  })()`);
  assert.equal(pillToggle.isBtn, true, '#evalStatusTag must be a real <button>, not a <span>');
  assert.equal(pillToggle.before.pressed, 'false');
  assert.equal(pillToggle.afterOn.pressed, 'true');
  assert.equal(pillToggle.afterOn.togglePressed, 'true');
  assert.ok(pillToggle.afterOn.bodyLen > 5);
  assert.equal(pillToggle.afterOff.pressed, 'false');
  assert.equal(pillToggle.afterOff.togglePressed, 'false');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Load puzzle p05-plane-wing (12 cards: 333444555666), select all 12, play to finish, check #ioDialog DOUDIZHU-RECORD v1
  await desk.client.eval(`window.DouDizhuApp.loadPuzzle('p05-plane-wing')`);
  await wait(180);
  await desk.client.eval(`document.querySelectorAll('#playerHand .card-btn').forEach(b => b.click())`);
  await wait(120);
  assert.equal(await desk.client.eval(`window.DouDizhuApp.getState().selected.length`), 12);
  await desk.client.eval(`document.getElementById('playBtn').click()`);
  await wait(180);
  assert.equal(await desk.client.eval(`window.DouDizhuApp.getState().phase`), 'finished');

  // Spec 4: Settlement overlay × close button dismisses modal and stays dismissed across re-render
  const closeCheck = await desk.client.eval(`(() => {
    const ov = document.getElementById('roundResult');
    const btn = document.getElementById('resultCloseBtn');
    const visibleBefore = !ov.hidden && btn && btn.getBoundingClientRect().width >= 30;
    btn.click();
    const hiddenAfterClick = ov.hidden;
    document.getElementById('evalToggleBtn').click();
    const staysHiddenAfterRerender = ov.hidden;
    return { visibleBefore, hiddenAfterClick, staysHiddenAfterRerender };
  })()`);
  assert.equal(closeCheck.visibleBefore, true, 'Result close button must be visible when finished');
  assert.equal(closeCheck.hiddenAfterClick, true, 'Clicking × must dismiss result overlay');
  assert.equal(closeCheck.staysHiddenAfterRerender, true, 'Dismissed result overlay must stay hidden after re-render');

  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^DOUDIZHU-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.DouDizhuApp.getState().phase`), 'finished');

  // ---- 2. Mobile 390x844 + 4 lightweight tabs preserve selected cards + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);

  // First verify mobile 17-card opening hand overflow, then 20-card landlord max-hand check!
  const mInitOverflow = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mInitOverflow <= 0, `Mobile 17-card initial overflow: ${mInitOverflow}px`);
  await mob.client.eval(`window.DouDizhuApp.setRulesPreset('classic')`);
  await wait(160);
  await mob.client.eval(`window.DouDizhuApp.loadPuzzle('p05-plane-wing')`);
  await wait(180);
  const mOverflow0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOverflow0 <= 0, `Mobile table overflow: ${mOverflow0}px`);

  await mob.client.eval(`const bs = document.querySelectorAll('#playerHand .card-btn'); bs[0].click(); bs[1].click();`);
  await wait(100);
  const selBefore = await mob.client.eval(`window.DouDizhuApp.getState().selected`);
  assert.equal(selBefore.length, 2);

  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.DouDizhuApp.getState().selected`);
  assert.deepEqual(selAfter, selBefore, 'Switching 4 mobile tabs must preserve selected cards!');

  // Verify v002 mobile table toolbar visibility (44px tap targets) + touch pointermove drag-select + zero emoji
  const mobFixCheck = await mob.client.eval(`(() => {
    const ids = ['mUndoBtn', 'mEvalBtn', 'mNewBtn', 'mModeBtn'];
    const rects = ids.map(id => {
      const r = document.getElementById(id)?.getBoundingClientRect();
      return r ? { id, w: Math.round(r.width), h: Math.round(r.height) } : null;
    });
    const allHitOk = rects.every(r => r && r.w >= 44 && r.h >= 44);
    const hasEmoji = /[\\u{1F451}\\u{1F33E}]/u.test(document.body.textContent || '');
    // Clear selection, then simulate pointerdown on card 0 and pointermove across cards 1, 2
    document.getElementById('clearSelBtn').click();
    const bs = [...document.querySelectorAll('#playerHand .card-btn')];
    const r0 = bs[0].getBoundingClientRect();
    const r1 = bs[1].getBoundingClientRect();
    const r2 = bs[2].getBoundingClientRect();
    bs[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r0.left + 12, clientY: r0.top + 35, button: 0, pointerType: 'touch' }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r1.left + 12, clientY: r1.top + 35, pointerType: 'touch' }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r2.left + 12, clientY: r2.top + 35, pointerType: 'touch' }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    const draggedCount = window.DouDizhuApp.getState().selected.length;
    return { allHitOk, rects, hasEmoji, draggedCount };
  })()`);
  assert.equal(mobFixCheck.allHitOk, true, 'Mobile table tools must be visible with >=44px hit area: ' + JSON.stringify(mobFixCheck.rects));
  assert.equal(mobFixCheck.hasEmoji, false, 'No crown/wheat emoji allowed in DOM');
  assert.ok(mobFixCheck.draggedCount >= 3, 'Touch pointermove drag-select must select >=3 cards, got ' + mobFixCheck.draggedCount);

  // ---- 3. Dual-window same-browser P2P (54-card SRA: 17 each + 3 locked bottom!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(450);
  await host.client.eval(`window.DouDizhuApp.startLocalP2P({ isHost: true, roomCode: 'DZ88', role: 'player' })`);
  await wait(550);
  await guest.client.eval(`window.DouDizhuApp.startLocalP2P({ isHost: false, roomCode: 'DZ88', role: 'player' })`);
  await wait(650);
  const hs = await host.client.eval(`window.DouDizhuApp.getState()`);
  const gs = await guest.client.eval(`window.DouDizhuApp.getState()`);
  const hostSeatLabel = await host.client.eval(`document.getElementById('seat0Name')?.textContent`);
  const guestSeatLabel = await guest.client.eval(`document.getElementById('seat0Name')?.textContent`);
  assert.equal(hs.room, 'DZ88');
  assert.equal(gs.room, 'DZ88');
  assert.match(hostSeatLabel, /Seat \d+ \(You\)/, 'Host self seat must show Seat # (You), got ' + hostSeatLabel);
  assert.match(guestSeatLabel, /Seat \d+ \(You\)/, 'Guest self seat must show Seat # (You), got ' + guestSeatLabel);
  assert.equal(hs.cryptoVerified, true, 'Host 54-card SRA proof must verify');
  assert.equal(hs.bottomRevealed, false, 'Bottom 3 cards MUST stay locked during bidding!');
  assert.equal(hs.handCount, 17, 'Host must start with 17 cards');
  assert.equal(gs.cryptoVerified, true, 'Guest must also verify 54-card SRA proof!');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const off = await openTab('file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/'));
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`), 17);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px(cardW=${dInfo.layout.cardW}px,leftTop=${dInfo.layout.ptTop},psW=${dInfo.layout.psWidth}), mobile(390x844)=${mOverflow0}px, seats=${dInfo.seat0Name}, evalPillBtn=OK, resultCloseX=OK, 15-rank-tracker=OK, 4-tabs-keep-sel=OK, grab-mode=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, io=OK, p2p-sra54=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
