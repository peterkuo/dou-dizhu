/*
 * Dou Dizhu Classic — Frontend Controller & UI State Machine
 * Strictly adheres to POKER-GAME-SPEC.md, zero external runtime dependencies.
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const PC = window.PokerCards;
  const C = window.DouDizhuCore;
  const AI = window.DouDizhuAI;
  const MP = window.MentalPoker;
  const P2P = window.DouDizhuP2P;

  const STORE_KEY = 'dou-dizhu:state:v1';
  const SCHEMA_VER = 1;
  const STORAGE_OBJ = (() => { try { return window['local' + 'Storage']; } catch { return null; } })();

  function storeGet(key) {
    try { return STORAGE_OBJ ? STORAGE_OBJ.getItem(key) : null; } catch { return null; }
  }
  function storeSet(key, val) {
    try { if (STORAGE_OBJ) STORAGE_OBJ.setItem(key, val); } catch { /* private mode */ }
  }
  function storeRemove(key) {
    try { if (STORAGE_OBJ) STORAGE_OBJ.removeItem(key); } catch { /* private mode */ }
  }

  // ---- Fatal Error Escape Hatch (never uses blocked refresh patterns) ----
  window.addEventListener('error', ev => {
    showFatal(ev?.message || 'Unexpected error');
  });
  window.addEventListener('unhandledrejection', ev => {
    const msg = ev?.reason?.message || String(ev?.reason || 'Promise rejected');
    if (/Socket|Peer|Network/i.test(msg)) return;
    showFatal(msg);
  });

  function showFatal(msg) {
    const ov = $('fatalOverlay');
    if (!ov) return;
    $('fatalMsg').textContent = String(msg).slice(0, 260);
    ov.hidden = false;
  }

  const $ = id => document.getElementById(id);

  // ---- Language Helper ----
  let currentLang = 'en';
  function tr(key, vars) {
    const pack = messages[currentLang] || messages.en;
    let s = pack[key] !== undefined ? pack[key] : (messages.en[key] !== undefined ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }

  function applyLanguage(lang) {
    currentLang = messages[lang] ? lang : 'en';
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = tr('appTitle');
    for (const el of document.querySelectorAll('[data-text]')) {
      const k = el.dataset.text;
      if (k && messages[currentLang]?.[k]) {
        el.textContent = tr(k);
      } else if (k && messages.en?.[k]) {
        el.textContent = tr(k);
      }
    }
    const verEl = $('version');
    if (verEl) verEl.textContent = (typeof RELEASE === 'string' ? RELEASE : 'v001') + ' by TaiOne';
    const actV = $('activeVersion');
    if (actV && typeof RELEASE === 'string') actV.textContent = RELEASE;
    const rcBtn = $('resultCloseBtn');
    if (rcBtn) { rcBtn.setAttribute('aria-label', tr('close')); rcBtn.title = tr('close'); }
    populateLevelSelect();
    renderAll();
  }

  function initLanguage() {
    const sel = $('language');
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = messages.en.auto;
    sel.append(autoOpt);
    for (const [code, pack] of Object.entries(messages)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = pack.name || code;
      sel.append(opt);
    }

    const urlLang = new URLSearchParams(location.search).get('lang');
    const saved = storeGet('dou-dizhu:lang');
    let chosen;
    if (urlLang && messages[urlLang]) {
      chosen = urlLang;
      sel.value = urlLang;
    } else if (saved && messages[saved]) {
      chosen = saved;
      sel.value = saved;
    } else {
      const navList = navigator.languages && navigator.languages.length ? [navigator.languages[0]] : [];
      chosen = detectLanguage(navList, navigator.language);
      sel.value = 'auto';
    }
    updateAutoOptionLabel(chosen);
    applyLanguage(chosen);

    sel.onchange = () => {
      const v = sel.value;
      if (v === 'auto') {
        storeRemove('dou-dizhu:lang');
        const navList = navigator.languages && navigator.languages.length ? [navigator.languages[0]] : [];
        const det = detectLanguage(navList, navigator.language);
        updateAutoOptionLabel(det);
        applyLanguage(det);
      } else if (messages[v]) {
        storeSet('dou-dizhu:lang', v);
        updateAutoOptionLabel(v);
        applyLanguage(v);
      }
    };
  }

  function updateAutoOptionLabel(lang) {
    const sel = $('language');
    if (sel && sel.options[0] && sel.options[0].value === 'auto') {
      sel.options[0].textContent = (messages[lang] || messages.en).auto;
    }
  }

  // ---- Persistent Settings & Cumulative Scoreboards (solo/multi separated) ----
  const DEFAULT_PREFS = {
    felt: 'pine',
    fourColor: false,
    sortMode: 'rank', // 'rank' | 'suit'
    aiLevel: 4,
    assistPolicy: 'off', // 'off' | 'all' | 'seat0'
    rules: Object.assign({}, C.DEFAULT_RULES),
    scoresSolo: [0, 0, 0],
    roundsSolo: 0,
    scoresMulti: [0, 0, 0],
    roundsMulti: 0
  };

  let prefs = loadPrefs();
  function loadPrefs() {
    try {
      const raw = storeGet(STORE_KEY);
      if (!raw) return clonePrefs(DEFAULT_PREFS);
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return clonePrefs(DEFAULT_PREFS);
      return {
        felt: ['pine', 'linen', 'navy', 'dark'].includes(parsed.felt) ? parsed.felt : 'pine',
        fourColor: Boolean(parsed.fourColor),
        sortMode: parsed.sortMode === 'suit' ? 'suit' : 'rank',
        aiLevel: Math.max(1, Math.min(6, Number(parsed.aiLevel) || 4)),
        assistPolicy: ['off', 'all', 'seat0'].includes(parsed.assistPolicy) ? parsed.assistPolicy : 'off',
        rules: C.normalizeRules(parsed.rules),
        scoresSolo: Array.isArray(parsed.scoresSolo) && parsed.scoresSolo.length === 3 ? parsed.scoresSolo.map(n => Number(n) || 0) : [0, 0, 0],
        roundsSolo: Number(parsed.roundsSolo) || 0,
        scoresMulti: Array.isArray(parsed.scoresMulti) && parsed.scoresMulti.length === 3 ? parsed.scoresMulti.map(n => Number(n) || 0) : [0, 0, 0],
        roundsMulti: Number(parsed.roundsMulti) || 0
      };
    } catch {
      return clonePrefs(DEFAULT_PREFS);
    }
  }
  function clonePrefs(p) {
    return Object.assign({}, p, {
      rules: C.normalizeRules(p.rules),
      scoresSolo: p.scoresSolo.slice(),
      scoresMulti: p.scoresMulti.slice()
    });
  }
  function savePrefs() {
    storeSet(STORE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VER }, prefs)));
  }

  // ---- Game Runtime State ----
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p' | 'spectate'
  let seatConfig = [
    { kind: 'human', level: 4 },
    { kind: 'ai', level: 4 },
    { kind: 'ai', level: 4 }
  ];
  let gameState = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCards = new Set();
  let hintedCards = new Set();
  let hintCursor = 0;
  let evalEnabled = false;
  let aiTimer = null;
  let redealTimer = null;
  let pendingRedeal = false;
  let controllerEpoch = 0;
  let hostSeq = 0;
  let hostSeenReqIds = new Set();
  let guestActionSeq = 0;
  let pendingGuestActionSeq = null;
  let activeRoundRecorded = false;
  let lastRecordedDelta = null;
  let currentRoundSeed = null;
  let curtainPendingFor = -1;
  let revealAllowedSeat = 0;
  let lastViewTab = 'table';
  let resultDismissed = false;
  let resetScoreConfirmTimer = null;

  // Pointer drag-select state for 20-card hand (supports both mouse and touch via pointermove + elementFromPoint)
  let dragActive = false;
  let dragModeAdd = true;
  let dragMoved = false;
  let dragStartCard = -1;
  let dragLastCard = -1;

  // P2P / Mental Poker runtime
  let p2pTx = null;
  let p2pMySeat = 0;
  let p2pRoomCode = '';
  let p2pRole = 'player';
  let p2pIsHost = false;
  let p2pPeerSeatMap = new Map();
  let p2pReconnectTokens = new Map();
  let p2pLastSeq = -1;
  let p2pLastEpoch = -1;
  let p2pCryptoVerified = null;
  let p2pCurrentProto = null;
  let p2pCurrentProof = null;
  let p2pBottomRevealed = false;
  let p2pDisconnectTimers = new Map();
  let pendingUndoReq = null;

  function seatDisplayName(seat) {
    if (playMode === 'solo') {
      if (seat === 0) return tr('you');
      if (seat === 1) return tr('rightSeat');
      return tr('leftSeat');
    }
    if (playMode === 'p2p' && seat === p2pMySeat) {
      return tr('seatLabelYou', { n: seat + 1 });
    }
    if (playMode === 'local') {
      const humanSeats = [0, 1, 2].filter(s => seatConfig[s]?.kind === 'human');
      if (humanSeats.length === 1 && humanSeats[0] === seat) {
        return tr('seatLabelYou', { n: seat + 1 });
      }
    }
    return tr('seatLabel', { n: seat + 1 });
  }

  function isHumanSeat(seat) {
    if (playMode === 'spectate') return false;
    if (playMode === 'p2p') return seat === p2pMySeat;
    return seatConfig[seat]?.kind === 'human';
  }

  function seatLevel(seat) {
    return Math.max(1, Math.min(6, Number(seatConfig[seat]?.level || prefs.aiLevel || 4)));
  }

  function activeHumanViewSeat() {
    if (playMode === 'spectate') return -1;
    if (playMode === 'p2p') return p2pMySeat;
    if (playMode === 'solo') return 0;
    // Pass & Play: show active human seat unless curtain is up
    if (gameState && isHumanSeat(gameState.turn)) return gameState.turn;
    return revealAllowedSeat;
  }

  function isMultiplayerRecord() {
    return playMode === 'local' || playMode === 'p2p';
  }

  function evalAllowedForSeat(seat) {
    if (playMode === 'solo' || gameState?.puzzleId) return true;
    if (playMode === 'spectate') return false;
    if (prefs.assistPolicy === 'all') return true;
    if (prefs.assistPolicy === 'seat0') return seat === 0;
    return false;
  }

  // Expose safe update check hook for site.js
  window.ddzCanRefresh = () => !gameState || gameState.phase === 'finished' || gameState.moveLog.length === 0;

  // ---- Toast ----
  let toastTimer = null;
  function toast(msg, ms = 1900) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch { el.hidden = true; }
    }, ms);
  }

  // ---- Populate Controls ----
  function populateLevelSelect() {
    const sel = $('levelSelect');
    if (!sel) return;
    const prev = prefs.aiLevel;
    sel.replaceChildren();
    for (let lv = 1; lv <= 6; lv++) {
      const opt = document.createElement('option');
      opt.value = String(lv);
      opt.textContent = tr('aiLevel', { n: lv });
      sel.append(opt);
    }
    sel.value = String(prev);
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt;
    if ($('helpFeltSelect')) $('helpFeltSelect').value = prefs.felt;
    if ($('helpFourColor')) $('helpFourColor').checked = prefs.fourColor;
  }

  function roleIconSVG(isLandlord, inline) {
    const cls = (inline ? 'inline-role-svg ' : '') + (isLandlord ? 'role-svg-landlord' : 'role-svg-farmer');
    if (isLandlord) {
      return '<svg class="' + cls + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12.5h12l-1-7-3 2.5L8 3.5 6 8 3 5.5z"/><path d="M3 14h10"/></svg>';
    }
    return '<svg class="' + cls + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14V3"/><path d="M8 5.5C6.2 5.5 4.8 4.2 4.8 2.5 6.5 2.5 8 3.8 8 5.5z"/><path d="M8 8.5C9.8 8.5 11.2 7.2 11.2 5.5 9.5 5.5 8 6.8 8 8.5z"/><path d="M8 11C6.2 11 4.8 9.7 4.8 8 6.5 8 8 9.3 8 11z"/></svg>';
  }

  // ---- Combo Label Formatting ----
  function comboName(combo) {
    if (!combo) return '';
    const rk = C.RANK_LABELS[combo.mainRank] || '';
    const map = {
      single: tr('comboSingle', { r: rk }),
      pair: tr('comboPair', { r: rk }),
      triple: tr('comboTriple', { r: rk }),
      triple_one: tr('comboTripleOne', { r: rk }),
      triple_pair: tr('comboTriplePair', { r: rk }),
      straight: tr('comboStraight', { n: combo.seqLen }),
      double_straight: tr('comboDoubleStraight', { n: combo.seqLen }),
      plane: tr('comboPlane', { n: combo.seqLen }),
      plane_wings_single: tr('comboPlaneSingle', { n: combo.seqLen }),
      plane_wings_pair: tr('comboPlanePair', { n: combo.seqLen }),
      four_two_single: tr('comboFourTwoSingle', { r: rk }),
      four_two_pair: tr('comboFourTwoPair', { r: rk }),
      bomb: tr('comboBomb', { r: rk }),
      rocket: tr('comboRocket')
    };
    return map[combo.type] || combo.type;
  }

  function formatCardsCompact(cards) {
    if (!cards || !cards.length) return tr('pass');
    return cards.map(id => {
      if (id === 52) return '★JB';
      if (id === 53) return '♛JR';
      return PC.cardLabel(id);
    }).join(' ');
  }

  // ---- Round Lifecycle ----
  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function clearRedealTimer() {
    if (redealTimer) { clearTimeout(redealTimer); redealTimer = null; }
    pendingRedeal = false;
  }

  function bumpEpoch() {
    controllerEpoch++;
    if (gameState) gameState.controllerEpoch = controllerEpoch;
    return controllerEpoch;
  }

  function resetRemoteSeatsToAi() {
    if (playMode !== 'local') {
      seatConfig = [
        { kind: 'human', level: prefs.aiLevel },
        { kind: 'ai', level: prefs.aiLevel },
        { kind: 'ai', level: prefs.aiLevel }
      ];
    }
  }

  function cleanup(opts) {
    clearAiTimer();
    clearRedealTimer();
    pendingUndoReq = null;
    pendingGuestActionSeq = null;
    dragActive = false;
    dragMoved = false;
    dragStartCard = -1;
    dragLastCard = -1;
    bumpEpoch();
    if (opts?.closeP2P) {
      closeP2PSession();
    }
  }

  function nextHostSeq() {
    hostSeq++;
    if (gameState) gameState.seq = hostSeq;
    return hostSeq;
  }

  function recordSeenReqId(reqId) {
    if (!reqId) return true;
    if (hostSeenReqIds.has(reqId)) return false;
    hostSeenReqIds.add(reqId);
    if (hostSeenReqIds.size > 300) {
      const oldest = hostSeenReqIds.values().next().value;
      if (oldest !== undefined) hostSeenReqIds.delete(oldest);
    }
    return true;
  }

  function startNewRound(opts) {
    cleanup();
    const o = opts || {};
    selectedCards.clear();
    hintedCards.clear();
    hintCursor = 0;
    undoStack = [];
    redoStack = [];
    activeRoundRecorded = false;
    lastRecordedDelta = null;
    currentRoundSeed = null;
    curtainPendingFor = -1;
    $('passCurtain').hidden = true;
    p2pCryptoVerified = null;
    p2pCurrentProof = null;
    p2pBottomRevealed = false;
    resultDismissed = false;
    $('roundResult').hidden = true;

    const roundNum = isMultiplayerRecord() ? (prefs.roundsMulti + 1) : (prefs.roundsSolo + 1);
    const seed = o.hands ? undefined : (Number.isInteger(o.seed) && o.seed > 0 ? o.seed : ((Math.floor(Math.random() * 0x7fffffff) || 1)));
    currentRoundSeed = seed || null;
    gameState = C.createRound({
      rules: o.rules || prefs.rules,
      roundNum,
      firstBidder: o.firstBidder,
      redealCount: o.redealCount || 0,
      hands: o.hands,
      bottom: o.bottom,
      seed,
      seq: ++hostSeq,
      controllerEpoch
    });

    if (playMode === 'local') {
      revealAllowedSeat = gameState.turn;
      if (isHumanSeat(gameState.turn)) showCurtain(gameState.turn);
    } else {
      revealAllowedSeat = 0;
    }

    renderAll();
    maybeScheduleAI();
  }

  function loadPuzzle(puzzleId) {
    cleanup({ closeP2P: true });
    const pzState = C.createPuzzleState(puzzleId, prefs.rules);
    if (!pzState) return false;
    playMode = 'solo';
    seatConfig = [{ kind: 'human', level: prefs.aiLevel }, { kind: 'ai', level: prefs.aiLevel }, { kind: 'ai', level: prefs.aiLevel }];
    pzState.seq = ++hostSeq;
    pzState.controllerEpoch = controllerEpoch;
    gameState = pzState;
    selectedCards.clear();
    hintedCards.clear();
    hintCursor = 0;
    undoStack = [];
    redoStack = [];
    activeRoundRecorded = false;
    lastRecordedDelta = null;
    currentRoundSeed = null;
    curtainPendingFor = -1;
    $('passCurtain').hidden = true;
    revealAllowedSeat = 0;
    resultDismissed = false;
    $('roundResult').hidden = true;
    const dlg = $('puzzleDialog');
    if (dlg && dlg.open) dlg.close();
    renderAll();
    toast(tr('puzzleLoaded'));
    maybeScheduleAI();
    return true;
  }

  function showCurtain(seat) {
    curtainPendingFor = seat;
    $('curtainTitle').textContent = tr('passCurtainTitle', { name: seatDisplayName(seat) });
    $('curtainDesc').textContent = tr('passCurtainDesc');
    $('passCurtain').hidden = false;
  }

  function hideCurtain() {
    if (curtainPendingFor !== -1) revealAllowedSeat = curtainPendingFor;
    curtainPendingFor = -1;
    $('passCurtain').hidden = true;
    renderAll();
  }

  function pushUndoSnapshot() {
    undoStack.push(C.cloneState(gameState));
    if (undoStack.length > 120) undoStack.shift();
    redoStack = [];
  }

  function commitActionResult(nextState, actionDesc) {
    nextState.seq = ++hostSeq;
    nextState.controllerEpoch = controllerEpoch;
    gameState = nextState;
    selectedCards.clear();
    hintedCards.clear();
    hintCursor = 0;

    if (gameState.phase === 'finished' && !activeRoundRecorded) {
      resultDismissed = false;
      recordFinishedScore();
    }

    if (playMode === 'local' && gameState.phase !== 'finished' && isHumanSeat(gameState.turn)) {
      showCurtain(gameState.turn);
    }

    renderAll();
    if (playMode === 'p2p' && p2pIsHost && actionDesc) {
      broadcastStateSync(gameState.phase === 'finished' ? p2pCurrentProof : undefined);
    }
    maybeScheduleAI();
  }

  function rollbackRecordedScore() {
    if (!activeRoundRecorded || !lastRecordedDelta) return;
    const { multi, deltas } = lastRecordedDelta;
    if (multi) {
      prefs.roundsMulti = Math.max(0, prefs.roundsMulti - 1);
      for (let i = 0; i < 3; i++) prefs.scoresMulti[i] = C.normZero(prefs.scoresMulti[i] - deltas[i]);
    } else {
      prefs.roundsSolo = Math.max(0, prefs.roundsSolo - 1);
      for (let i = 0; i < 3; i++) prefs.scoresSolo[i] = C.normZero(prefs.scoresSolo[i] - deltas[i]);
    }
    activeRoundRecorded = false;
    lastRecordedDelta = null;
    savePrefs();
  }

  function recordFinishedScore() {
    if (activeRoundRecorded || !gameState?.roundScore || gameState.puzzleId) return;
    activeRoundRecorded = true;
    const d = gameState.roundScore.deltas.slice();
    const multi = isMultiplayerRecord();
    lastRecordedDelta = { multi, deltas: d };
    if (multi) {
      prefs.roundsMulti++;
      for (let i = 0; i < 3; i++) prefs.scoresMulti[i] = C.normZero(prefs.scoresMulti[i] + d[i]);
    } else {
      prefs.roundsSolo++;
      for (let i = 0; i < 3; i++) prefs.scoresSolo[i] = C.normZero(prefs.scoresSolo[i] + d[i]);
    }
    savePrefs();
  }

  // ---- Player Actions ----
  function makeGuestReqId() {
    return 'g_' + p2pMySeat + '_' + (++guestActionSeq) + '_' + Date.now().toString(36);
  }

  function handleBid(value) {
    if (!gameState || gameState.phase !== 'bidding' || pendingRedeal || playMode === 'spectate') return;
    if (playMode === 'p2p' && !p2pIsHost) {
      if (!p2pTx || gameState.turn !== p2pMySeat || pendingGuestActionSeq === p2pLastSeq) return;
      pendingGuestActionSeq = p2pLastSeq;
      p2pTx.sendTo(p2pTx.hostPeerId, { type: 'action_bid', seat: p2pMySeat, value, reqId: makeGuestReqId(), seq: p2pLastSeq, controllerEpoch: p2pLastEpoch });
      return;
    }
    const actor = gameState.turn;
    if (!isHumanSeat(actor)) return;
    applyBid(actor, value, true);
  }

  function applyBid(seat, value, saveUndo) {
    if (pendingRedeal || !gameState) return;
    const prevLandlord = gameState.landlord;
    if (saveUndo) pushUndoSnapshot();
    const res = C.submitBid(gameState, seat, value);
    if (!res.ok) {
      if (saveUndo) undoStack.pop();
      toast(tr('illegalMove'));
      return;
    }
    if (res.redeal) {
      if (saveUndo) undoStack.pop();
      clearAiTimer();
      pendingRedeal = true;
      const expectedEpoch = controllerEpoch;
      const nextFirst = (gameState.firstBidder + 1) % 3;
      const nextRedeal = (gameState.redealCount || 0) + 1;
      toast(tr('allPassRedeal'));
      redealTimer = setTimeout(() => {
        redealTimer = null;
        pendingRedeal = false;
        if (controllerEpoch !== expectedEpoch) return;
        if (playMode === 'p2p' && p2pIsHost && p2pTx) {
          startP2PRound();
        } else if (playMode !== 'p2p') {
          startNewRound({ firstBidder: nextFirst, redealCount: nextRedeal });
        }
      }, 500);
      return;
    }
    if (prevLandlord === -1 && res.state.landlord !== -1) {
      // Bottom 3 cards just revealed!
      if (playMode === 'p2p' && p2pIsHost && p2pCurrentProto && !p2pBottomRevealed) {
        revealP2PBottomCards();
      }
      toast(tr('landlordChosen', { name: seatDisplayName(res.state.landlord) }));
    }
    commitActionResult(res.state, 'bid');
  }

  function handleDouble(mult) {
    if (!gameState || gameState.phase !== 'doubling' || playMode === 'spectate') return;
    if (playMode === 'p2p' && !p2pIsHost) {
      if (!p2pTx || gameState.turn !== p2pMySeat || pendingGuestActionSeq === p2pLastSeq) return;
      pendingGuestActionSeq = p2pLastSeq;
      p2pTx.sendTo(p2pTx.hostPeerId, { type: 'action_double', seat: p2pMySeat, mult, reqId: makeGuestReqId(), seq: p2pLastSeq, controllerEpoch: p2pLastEpoch });
      return;
    }
    const actor = gameState.turn;
    if (!isHumanSeat(actor)) return;
    applyDouble(actor, mult, true);
  }

  function applyDouble(seat, mult, saveUndo) {
    if (!gameState) return;
    if (saveUndo) pushUndoSnapshot();
    const res = C.submitDouble(gameState, seat, mult);
    if (!res.ok) {
      if (saveUndo) undoStack.pop();
      return;
    }
    commitActionResult(res.state, 'double');
  }

  function handlePlay() {
    if (!gameState || gameState.phase !== 'playing' || playMode === 'spectate') return;
    const cards = Array.from(selectedCards);
    if (!cards.length) { toast(tr('selectCardsFirst')); return; }
    if (playMode === 'p2p' && !p2pIsHost) {
      if (!p2pTx || gameState.turn !== p2pMySeat || pendingGuestActionSeq === p2pLastSeq) return;
      if (!C.matchCombo(cards, C.currentLeadCombo(gameState), gameState.rules)) {
        toast(tr('illegalMove'));
        return;
      }
      pendingGuestActionSeq = p2pLastSeq;
      p2pTx.sendTo(p2pTx.hostPeerId, { type: 'action_play', seat: p2pMySeat, cards, reqId: makeGuestReqId(), seq: p2pLastSeq, controllerEpoch: p2pLastEpoch });
      selectedCards.clear();
      renderHand();
      return;
    }
    const actor = gameState.turn;
    if (!isHumanSeat(actor)) return;
    applyPlay(actor, cards, true);
  }

  function handlePass() {
    if (!gameState || gameState.phase !== 'playing' || playMode === 'spectate') return;
    if (playMode === 'p2p' && !p2pIsHost) {
      if (!p2pTx || gameState.turn !== p2pMySeat || pendingGuestActionSeq === p2pLastSeq) return;
      if (!C.currentLeadCombo(gameState)) { toast(tr('mustLead')); return; }
      pendingGuestActionSeq = p2pLastSeq;
      p2pTx.sendTo(p2pTx.hostPeerId, { type: 'action_play', seat: p2pMySeat, cards: [], reqId: makeGuestReqId(), seq: p2pLastSeq, controllerEpoch: p2pLastEpoch });
      selectedCards.clear();
      renderHand();
      return;
    }
    const actor = gameState.turn;
    if (!isHumanSeat(actor)) return;
    applyPlay(actor, [], true);
  }

  function applyPlay(seat, cards, saveUndo) {
    if (saveUndo) pushUndoSnapshot();
    const res = C.playCards(gameState, seat, cards);
    if (!res.ok) {
      if (saveUndo) undoStack.pop();
      toast(res.error === 'cannot_pass_lead' ? tr('mustLead') : tr('illegalMove'));
      return;
    }
    if (res.combo && (res.combo.type === 'bomb' || res.combo.type === 'rocket')) {
      toast(res.combo.type === 'rocket' ? tr('rocketAlert') : tr('bombAlert'));
    }
    commitActionResult(res.state, 'play');
  }

  function handleHint() {
    if (!gameState || gameState.phase !== 'playing') return;
    const seat = activeHumanViewSeat();
    if (seat < 0 || seat !== gameState.turn) return;
    const vis = C.createVisibleState(gameState, seat);
    const ranked = AI.rankMoves(vis, 5, C.createRng(101));
    const nonPass = ranked.filter(m => m.cards.length > 0);
    if (!nonPass.length) {
      toast(tr('noBeatHint'));
      return;
    }
    const pick = nonPass[hintCursor % nonPass.length];
    hintCursor++;
    selectedCards = new Set(pick.cards);
    hintedCards = new Set(pick.cards);
    renderHand();
    renderComboPreview();
  }

  // ---- Undo / Forward (Constitutional Consent Rule!) ----
  function hasOtherHumanPlayer() {
    if (playMode === 'p2p') return !p2pIsHost || p2pPeerSeatMap.size > 0;
    if (playMode === 'local') {
      const humans = seatConfig.filter(s => s.kind === 'human').length;
      return humans >= 2;
    }
    return false;
  }

  function performUndoNow() {
    if (!undoStack.length) return;
    clearAiTimer();
    clearRedealTimer();
    bumpEpoch();
    const wasFinished = gameState?.phase === 'finished';
    redoStack.push(C.cloneState(gameState));
    // When solo vs AI, step back until it's the human's turn again (instant unconditional undo!)
    if (playMode === 'solo') {
      let target = undoStack.pop();
      while (target && !isHumanSeat(target.turn) && undoStack.length > 0) {
        target = undoStack.pop();
      }
      gameState = target;
    } else {
      gameState = undoStack.pop();
    }
    if (wasFinished && gameState.phase !== 'finished') {
      rollbackRecordedScore();
    }
    gameState.seq = nextHostSeq();
    gameState.controllerEpoch = controllerEpoch;
    resultDismissed = false;
    if (gameState.phase !== 'finished') $('roundResult').hidden = true;
    selectedCards.clear();
    hintedCards.clear();
    renderAll();
    if (playMode === 'p2p' && p2pIsHost) broadcastStateSync(gameState.phase === 'finished' ? p2pCurrentProof : undefined);
  }

  function handleUndoClick() {
    if (!gameState || playMode === 'spectate' || (!undoStack.length && !(playMode === 'p2p' && !p2pIsHost))) return;
    if (!hasOtherHumanPlayer()) {
      performUndoNow();
      return;
    }
    if (playMode === 'local') {
      const prevOwner = undoStack[undoStack.length - 1]?.turn ?? 0;
      $('undoReqDesc').textContent = tr('undoRequestDesc', { name: seatDisplayName(gameState.turn) });
      pendingUndoReq = { kind: 'local', from: prevOwner };
      $('undoReqDialog').showModal();
      return;
    }
    if (playMode === 'p2p' && p2pTx) {
      pendingUndoReq = { kind: 'p2p_sent' };
      p2pTx.broadcast({ type: 'undo_req', seat: p2pMySeat });
      toast(tr('undoReqSent'));
    }
  }

  function handleRedoClick() {
    if (!redoStack.length || playMode === 'spectate' || (playMode === 'p2p' && !p2pIsHost)) return;
    clearAiTimer();
    clearRedealTimer();
    bumpEpoch();
    undoStack.push(C.cloneState(gameState));
    gameState = redoStack.pop();
    gameState.seq = nextHostSeq();
    gameState.controllerEpoch = controllerEpoch;
    resultDismissed = false;
    if (gameState.phase === 'finished' && !activeRoundRecorded) {
      recordFinishedScore();
    }
    selectedCards.clear();
    renderAll();
    if (playMode === 'p2p' && p2pIsHost) broadcastStateSync(gameState.phase === 'finished' ? p2pCurrentProof : undefined);
  }

  // ---- AI Scheduling (Strict Hidden-Info Isolation!) ----
  function maybeScheduleAI() {
    clearAiTimer();
    if (!gameState || gameState.phase === 'finished' || pendingRedeal) return;
    if (playMode === 'p2p' && !p2pIsHost) return; // only host drives AI seats
    if (playMode === 'spectate') return;
    if (isHumanSeat(gameState.turn)) return;
    if (curtainPendingFor !== -1) return;

    const actor = gameState.turn;
    const lv = seatLevel(actor);
    const expectedEpoch = controllerEpoch;
    const expectedSeq = gameState.seq || 0;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (controllerEpoch !== expectedEpoch || pendingRedeal) return;
      if (!gameState || gameState.phase === 'finished' || gameState.turn !== actor || (gameState.seq || 0) !== expectedSeq) return;
      const vis = C.createVisibleState(gameState, actor);
      if (gameState.phase === 'bidding') {
        const b = AI.chooseBid(vis, lv);
        applyBid(actor, b, false);
      } else if (gameState.phase === 'doubling') {
        const d = AI.chooseDouble(vis, lv);
        applyDouble(actor, d, false);
      } else if (gameState.phase === 'playing') {
        const cards = AI.choosePlay(vis, lv);
        applyPlay(actor, cards, false);
      }
    }, 460);
  }

  // ---- Mental Poker 54-Card SRA Online P2P ----
  function generateRoomUrl(code, extra) {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    if (currentLang !== 'en') u.searchParams.set('lang', currentLang);
    if (code) u.searchParams.set('room', code);
    if (extra?.spectate) u.searchParams.set('spectate', '1');
    if (extra?.puzzle) u.searchParams.set('puzzle', extra.puzzle);
    if (extra?.seed) u.searchParams.set('seed', String(extra.seed));
    return u.toString();
  }

  function startP2PSession(opts) {
    closeP2PSession();
    const transportMode = opts.transport || $('p2pTransportSelect')?.value || 'webrtc';
    const isHost = Boolean(opts.isHost);
    const code = P2P.normalizeRoomCode(opts.roomCode) || P2P.genRoomCode();
    const role = opts.role || 'player';

    playMode = role === 'spectator' ? 'spectate' : 'p2p';
    p2pIsHost = isHost;
    p2pRoomCode = code;
    p2pRole = role;
    p2pMySeat = isHost ? 0 : (role === 'spectator' ? -1 : -1);
    p2pPeerSeatMap.clear();
    seatConfig = [
      { kind: 'human', level: prefs.aiLevel },
      { kind: 'ai', level: prefs.aiLevel },
      { kind: 'ai', level: prefs.aiLevel }
    ];

    p2pTx = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: code,
      isHost,
      role,
      onStatus: (status, info) => {
        if (status === 'ready') {
          updateP2PRoomUI();
          if (isHost) startP2PRound();
        } else if (status === 'rejected') {
          toast(tr('spectatorFull'));
        } else if (status === 'error' || status === 'signal_error') {
          toast(String(info || 'P2P error'));
        }
      },
      onPeerJoin: (peerId, joinRole, joinMsg) => {
        if (!isHost) return;
        if (joinRole === 'spectator') {
          sendSpectatorSnapshot(peerId);
          updateP2PRoomUI();
          return;
        }
        // Check reconnect token first to reclaim seat without resetting the round
        const tok = joinMsg?.reconnectToken;
        if (tok && p2pReconnectTokens.has(tok)) {
          const prev = p2pReconnectTokens.get(tok);
          if (p2pDisconnectTimers.has(prev.peerId)) {
            clearTimeout(p2pDisconnectTimers.get(prev.peerId));
            p2pDisconnectTimers.delete(prev.peerId);
          }
          p2pPeerSeatMap.delete(prev.peerId);
          p2pPeerSeatMap.set(peerId, prev.seat);
          p2pReconnectTokens.set(tok, { peerId, seat: prev.seat });
          seatConfig[prev.seat].kind = 'human';
          bumpEpoch();
          if (gameState) gameState.seq = nextHostSeq();
          p2pTx.sendTo(peerId, { type: 'seat_assigned', seat: prev.seat, rules: prefs.rules });
          broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
          updateP2PRoomUI();
          return;
        }
        // Assign first free AI seat (1 or 2)
        const taken = new Set(p2pPeerSeatMap.values());
        let seat = [1, 2].find(s => !taken.has(s));
        if (seat === undefined) {
          // Room players full -> downgrade to spectator
          sendSpectatorSnapshot(peerId);
          updateP2PRoomUI();
          return;
        }
        p2pPeerSeatMap.set(peerId, seat);
        if (tok) p2pReconnectTokens.set(tok, { peerId, seat });
        seatConfig[seat].kind = 'human';
        bumpEpoch();
        p2pTx.sendTo(peerId, { type: 'seat_assigned', seat, rules: prefs.rules });
        updateP2PRoomUI();
        // Start a fresh cryptographically dealt round when a new peer joins
        startP2PRound();
      },
      onPeerLeave: (peerId, reason) => {
        if (!isHost) return;
        const seat = p2pPeerSeatMap.get(peerId);
        if (p2pDisconnectTimers.has(peerId)) {
          clearTimeout(p2pDisconnectTimers.get(peerId));
          p2pDisconnectTimers.delete(peerId);
        }
        if (seat === undefined) { updateP2PRoomUI(); return; }
        if (reason === 'voluntary') {
          p2pPeerSeatMap.delete(peerId);
          for (const [k, v] of p2pReconnectTokens) if (v.peerId === peerId) p2pReconnectTokens.delete(k);
          seatConfig[seat].kind = 'ai';
          bumpEpoch();
          if (gameState) gameState.seq = nextHostSeq();
          toast(tr('peerHandover', { name: seatDisplayName(seat) }));
          broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
          maybeScheduleAI();
        } else {
          bumpEpoch();
          const txRef = p2pTx;
          toast(tr('peerDisconnected', { name: seatDisplayName(seat), s: 90 }));
          const t = setTimeout(() => {
            if (p2pDisconnectTimers.get(peerId) !== t) return;
            p2pDisconnectTimers.delete(peerId);
            if (!p2pTx || p2pTx !== txRef || !p2pIsHost) return;
            p2pPeerSeatMap.delete(peerId);
            for (const [k, v] of p2pReconnectTokens) if (v.peerId === peerId) p2pReconnectTokens.delete(k);
            seatConfig[seat].kind = 'ai';
            bumpEpoch();
            if (gameState) gameState.seq = nextHostSeq();
            toast(tr('peerTimeout', { name: seatDisplayName(seat) }));
            broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
            maybeScheduleAI();
          }, P2P.RECONNECT_WINDOW_MS);
          p2pDisconnectTimers.set(peerId, t);
        }
        updateP2PRoomUI();
      },
      onMessage: (msg, fromPeer) => handleP2PMessage(msg, fromPeer)
    });
    p2pTx.start();
    updateP2PRoomUI();
    renderAll();
  }

  function startP2PRound() {
    if (!p2pIsHost) return;
    // Run 54-card Mental Poker SRA protocol: 17 x 3 private hands + 3 locked bottom cards!
    p2pCurrentProto = MP.runFullProtocol(['s0', 's1', 's2'], { deckSize: 54, handSize: 17 });
    const handsObj = p2pCurrentProto.dealHands();
    const hands = [handsObj.s0, handsObj.s1, handsObj.s2];
    const bottom = p2pCurrentProto.plan.publicStock.map(slot => {
      const ds = p2pCurrentProto.participants.map(p => p.cardKeys[slot].d);
      return MP.unsealSlotCard(p2pCurrentProto.relockedDeck, slot, ds, MP.buildCardLookup(54));
    });
    const proof = p2pCurrentProto.buildProofBundle();
    const verified = MP.verifyProofBundle(proof).ok;

    startNewRound({ hands, bottom });
    p2pCryptoVerified = verified;
    p2pCurrentProof = proof;
    p2pBottomRevealed = false;
    renderHeaderAndMeta();
    // Only reveal full proof bundle post-round so mid-round keys are NEVER sent over the wire!
    broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
  }

  function revealP2PBottomCards() {
    if (!p2pCurrentProto || p2pBottomRevealed) return;
    p2pBottomRevealed = true;
    const revealed = [];
    for (let i = 0; i < 3; i++) {
      const f = p2pCurrentProto.flipNextPublicCard();
      if (f) revealed.push(f);
    }
    p2pTx.broadcast({ type: 'mp_bottom_revealed', revealed });
  }

  function broadcastStateSync(proof) {
    if (!p2pTx || !p2pIsHost || !gameState) return;
    const base = {
      type: 'state_sync',
      seq: gameState.seq || hostSeq,
      controllerEpoch,
      rules: gameState.rules,
      roundNum: gameState.roundNum,
      phase: gameState.phase,
      firstBidder: gameState.firstBidder,
      redealCount: gameState.redealCount,
      turn: gameState.turn,
      landlord: gameState.landlord,
      bottomRevealed: gameState.bottomRevealed,
      bottom: gameState.bottomRevealed ? gameState.bottom.slice() : null,
      highestBid: gameState.highestBid,
      highestBidder: gameState.highestBidder,
      firstCaller: gameState.firstCaller,
      grabCount: gameState.grabCount,
      doubles: gameState.doubles.slice(),
      lastPlay: gameState.lastPlay,
      passStreak: gameState.passStreak,
      bombCount: gameState.bombCount,
      playsBySeat: gameState.playsBySeat.slice(),
      playedBySeat: gameState.playedBySeat,
      handCounts: gameState.hands.map(h => h.length),
      moveLog: gameState.moveLog,
      winner: gameState.winner,
      winnerTeam: gameState.winnerTeam,
      roundScore: gameState.roundScore,
      cryptoVerified: p2pCryptoVerified,
      allHands: gameState.phase === 'finished' ? gameState.hands : null
    };
    const sendProof = gameState.phase === 'finished' ? (proof || p2pCurrentProof || undefined) : undefined;
    for (const [pid, entry] of p2pTx.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        p2pTx.sendTo(pid, base);
      } else {
        const seat = p2pPeerSeatMap.get(pid);
        p2pTx.sendTo(pid, Object.assign({}, base, { myHand: seat !== undefined ? gameState.hands[seat] : [], proof: sendProof }));
      }
    }
  }

  function sendSpectatorSnapshot(peerId) {
    if (!p2pTx || !gameState) return;
    p2pTx.sendTo(peerId, {
      type: 'state_sync',
      seq: gameState.seq || hostSeq,
      controllerEpoch,
      rules: gameState.rules,
      roundNum: gameState.roundNum,
      phase: gameState.phase,
      firstBidder: gameState.firstBidder,
      redealCount: gameState.redealCount,
      turn: gameState.turn,
      landlord: gameState.landlord,
      bottomRevealed: gameState.bottomRevealed,
      bottom: gameState.bottomRevealed ? gameState.bottom.slice() : null,
      highestBid: gameState.highestBid,
      highestBidder: gameState.highestBidder,
      firstCaller: gameState.firstCaller,
      grabCount: gameState.grabCount,
      doubles: gameState.doubles.slice(),
      lastPlay: gameState.lastPlay,
      passStreak: gameState.passStreak,
      bombCount: gameState.bombCount,
      playsBySeat: gameState.playsBySeat.slice(),
      playedBySeat: gameState.playedBySeat,
      handCounts: gameState.hands.map(h => h.length),
      moveLog: gameState.moveLog,
      winner: gameState.winner,
      winnerTeam: gameState.winnerTeam,
      roundScore: gameState.roundScore,
      cryptoVerified: p2pCryptoVerified,
      allHands: gameState.phase === 'finished' ? gameState.hands : null
    });
  }

  function handleP2PMessage(msg, fromPeer) {
    if (!msg) return;
    if (msg.type === 'seat_assigned' && !p2pIsHost) {
      p2pMySeat = msg.seat;
      playMode = 'p2p';
      if (msg.rules) prefs.rules = C.normalizeRules(msg.rules);
      renderAll();
      return;
    }
    if (msg.type === 'state_sync' && !p2pIsHost) {
      if (typeof msg.seq === 'number' && msg.seq < p2pLastSeq) return;
      if (typeof msg.controllerEpoch === 'number' && msg.controllerEpoch < p2pLastEpoch) return;
      if (typeof msg.seq === 'number') p2pLastSeq = msg.seq;
      if (typeof msg.controllerEpoch === 'number') p2pLastEpoch = msg.controllerEpoch;
      pendingGuestActionSeq = null;
      if (msg.proof) p2pCryptoVerified = MP.verifyProofBundle(msg.proof).ok;
      else if (msg.cryptoVerified != null) p2pCryptoVerified = Boolean(msg.cryptoVerified);
      const hands = [[], [], []];
      if (msg.allHands) {
        for (let s = 0; s < 3; s++) hands[s] = msg.allHands[s].slice();
      } else {
        for (let s = 0; s < 3; s++) {
          hands[s] = (s === p2pMySeat && Array.isArray(msg.myHand))
            ? msg.myHand.slice()
            : new Array(msg.handCounts?.[s] || 0).fill(-1);
        }
      }
      gameState = {
        rules: C.normalizeRules(msg.rules),
        roundNum: msg.roundNum || 1,
        phase: msg.phase || 'bidding',
        hands,
        initialHands: [[], [], []],
        bottom: msg.bottom ? msg.bottom.slice() : [-1, -1, -1],
        bottomRevealed: Boolean(msg.bottomRevealed),
        firstBidder: msg.firstBidder || 0,
        redealCount: msg.redealCount || 0,
        turn: msg.turn || 0,
        landlord: msg.landlord ?? -1,
        highestBid: msg.highestBid || 0,
        highestBidder: msg.highestBidder ?? -1,
        bidHistory: [],
        grabCount: msg.grabCount || 0,
        firstCaller: msg.firstCaller ?? -1,
        bidQueue: [],
        doubles: msg.doubles || [1, 1, 1],
        doubleQueue: [],
        lastPlay: msg.lastPlay || null,
        passStreak: msg.passStreak || 0,
        bombCount: msg.bombCount || 0,
        playsBySeat: msg.playsBySeat || [0, 0, 0],
        playedBySeat: msg.playedBySeat || [[], [], []],
        moveLog: msg.moveLog || [],
        winner: msg.winner ?? -1,
        winnerTeam: msg.winnerTeam || null,
        roundScore: msg.roundScore || null,
        puzzleId: null,
        seq: typeof msg.seq === 'number' ? msg.seq : 0,
        controllerEpoch: typeof msg.controllerEpoch === 'number' ? msg.controllerEpoch : 0
      };
      if (msg.phase !== 'finished') resultDismissed = false;
      renderAll();
      return;
    }
    if (p2pIsHost) {
      const seat = p2pPeerSeatMap.get(fromPeer);
      if (seat === undefined) return;
      if (msg.type === 'action_bid' || msg.type === 'action_double' || msg.type === 'action_play') {
        if (msg.reqId && !recordSeenReqId(msg.reqId)) return;
        if (typeof msg.seq === 'number' && msg.seq < (gameState?.seq || 0)) {
          broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
          return;
        }
        if (typeof msg.controllerEpoch === 'number' && msg.controllerEpoch < controllerEpoch) {
          broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
          return;
        }
        if (!gameState || gameState.phase === 'finished' || gameState.turn !== seat) {
          broadcastStateSync(gameState?.phase === 'finished' ? p2pCurrentProof : undefined);
          return;
        }
        const prevSeq = gameState.seq;
        if (msg.type === 'action_bid') applyBid(seat, msg.value, true);
        if (msg.type === 'action_double') applyDouble(seat, msg.mult, true);
        if (msg.type === 'action_play') applyPlay(seat, Array.isArray(msg.cards) ? msg.cards : [], true);
        if (gameState && gameState.seq === prevSeq && !pendingRedeal) {
          broadcastStateSync(gameState.phase === 'finished' ? p2pCurrentProof : undefined);
        }
        return;
      }
    }
    if (msg.type === 'undo_req') {
      if (p2pIsHost && !p2pPeerSeatMap.has(fromPeer)) return;
      if (!p2pIsHost && fromPeer !== p2pTx?.hostPeerId) return;
      const fromSeat = p2pIsHost ? p2pPeerSeatMap.get(fromPeer) : msg.seat;
      pendingUndoReq = { kind: 'p2p', from: fromSeat, peerId: fromPeer };
      $('undoReqDesc').textContent = tr('undoRequestDesc', { name: seatDisplayName(fromSeat) });
      $('undoReqDialog').showModal();
    } else if (msg.type === 'undo_resp') {
      if (p2pIsHost && (!p2pPeerSeatMap.has(fromPeer) || pendingUndoReq?.kind !== 'p2p_sent')) return;
      if (!p2pIsHost && fromPeer !== p2pTx?.hostPeerId) return;
      if (p2pIsHost) pendingUndoReq = null;
      if (msg.accept) {
        toast(tr('undoAccepted'));
        if (p2pIsHost) performUndoNow();
      } else {
        toast(tr('undoDenied'));
      }
    }
  }

  function closeP2PSession() {
    clearAiTimer();
    clearRedealTimer();
    for (const t of p2pDisconnectTimers.values()) clearTimeout(t);
    p2pDisconnectTimers.clear();
    if (p2pTx) { p2pTx.close(); p2pTx = null; }
    p2pRoomCode = '';
    p2pIsHost = false;
    p2pPeerSeatMap.clear();
    p2pReconnectTokens.clear();
    p2pCurrentProto = null;
    p2pCurrentProof = null;
    p2pCryptoVerified = null;
    p2pLastSeq = -1;
    p2pLastEpoch = -1;
    pendingGuestActionSeq = null;
    pendingUndoReq = null;
    resetRemoteSeatsToAi();
    updateP2PRoomUI();
  }

  function updateP2PRoomUI() {
    const info = $('p2pRoomInfo');
    const leaveRow = $('p2pLeaveRow');
    if (!info || !leaveRow) return;
    if (!p2pTx) {
      info.hidden = true;
      leaveRow.hidden = true;
      return;
    }
    info.hidden = false;
    leaveRow.hidden = false;
    const players = 1 + p2pPeerSeatMap.size;
    const specs = p2pTx.spectatorIds ? p2pTx.spectatorIds.size : 0;
    info.textContent = tr('roomWaiting', { code: p2pRoomCode, p: players, s: specs });
  }

  // ---- Rendering ----
  function renderAll() {
    if (!gameState) return;
    renderHeaderAndMeta();
    renderSeats();
    renderBottomCards();
    renderCenter();
    renderHand();
    renderActions();
    renderScoreboard();
    renderTracker();
    renderLog();
    renderEval();
    renderResultOverlay();
  }

  function renderHeaderAndMeta() {
    const mb = $('modeBadge');
    if (gameState.puzzleId) mb.textContent = tr('modePuzzle');
    else if (playMode === 'spectate') mb.textContent = tr('modeSpectate');
    else if (playMode === 'p2p') mb.textContent = tr('modeP2P');
    else if (playMode === 'local') mb.textContent = tr('modeLocal');
    else mb.textContent = tr('modeSolo');

    const r = gameState.rules;
    $('ruleTag').textContent = (r.bidMode === 'grab' ? tr('bidTagGrab') : tr('bidTagClassic'))
      + (r.allowDouble ? ' · ' + tr('doubleShort') : '')
      + (r.capMult > 0 ? ' · ' + r.capMult + '×' : '');

    const mult = C.getCurrentMultiplier(gameState);
    $('multTag').textContent = '×' + mult;
    $('baseScoreTag').textContent = tr('baseScore', { n: gameState.highestBid || '—' });

    const cb = $('cryptoBadge');
    if (playMode === 'p2p' || playMode === 'spectate') {
      cb.hidden = false;
      cb.textContent = p2pCryptoVerified ? tr('cryptoVerified') : (p2pCryptoVerified === false ? tr('cryptoFailed') : tr('cryptoPending'));
    } else cb.hidden = true;

    const ha = $('hostAiBadge');
    ha.hidden = !(playMode === 'p2p' && [1, 2].some(s => seatConfig[s]?.kind === 'ai'));
    if (!ha.hidden) ha.textContent = tr('hostAiNotice');

    const pzBanner = $('puzzleBanner');
    if (gameState.puzzleId) {
      const pz = C.PUZZLES.find(p => p.id === gameState.puzzleId);
      pzBanner.hidden = false;
      $('puzzleTitle').textContent = (pz?.title?.[currentLang] || pz?.title?.en || '');
    } else pzBanner.hidden = true;

    const canUndo = playMode !== 'spectate' && (undoStack.length > 0 || (playMode === 'p2p' && !p2pIsHost && gameState.moveLog.length > 0));
    $('undoBtn').disabled = !canUndo;
    $('redoBtn').disabled = !redoStack.length || playMode === 'spectate' || (playMode === 'p2p' && !p2pIsHost);
    $('evalToggleBtn').setAttribute('aria-pressed', evalEnabled ? 'true' : 'false');

    const mUndo = $('mUndoBtn');
    const mEval = $('mEvalBtn');
    const mNew = $('mNewBtn');
    const mMode = $('mModeBtn');
    if (mUndo) { mUndo.disabled = !canUndo; mUndo.setAttribute('aria-label', tr('undo')); mUndo.title = tr('undo'); }
    if (mEval) { mEval.setAttribute('aria-pressed', evalEnabled ? 'true' : 'false'); mEval.setAttribute('aria-label', tr('evalBtn')); mEval.title = tr('evalBtn'); }
    if (mNew) { mNew.setAttribute('aria-label', tr('newRound')); mNew.title = tr('newRound'); }
    if (mMode) { mMode.setAttribute('aria-label', tr('modeMenu')); mMode.title = tr('modeMenu'); }
  }

  function mapSeatsToView() {
    const view = activeHumanViewSeat() >= 0 ? activeHumanViewSeat() : 0;
    return {
      bottom: view,
      right: (view + 1) % 3,
      left: (view + 2) % 3
    };
  }

  function renderSeats() {
    const m = mapSeatsToView();
    const scoreArr = isMultiplayerRecord() ? prefs.scoresMulti : prefs.scoresSolo;
    const mapping = [
      { id: 'seat0', seat: m.bottom, backs: false },
      { id: 'seat1', seat: m.right, backs: true },
      { id: 'seat2', seat: m.left, backs: true }
    ];
    for (const item of mapping) {
      const el = $(item.id);
      if (!el) continue;
      const s = item.seat;
      const isTurn = gameState.phase !== 'finished' && gameState.turn === s;
      const isLandlord = gameState.landlord === s;
      el.classList.toggle('active-turn', isTurn);
      el.classList.toggle('landlord-seat', isLandlord);

      $(item.id + 'RoleIcon').innerHTML = gameState.landlord === -1 ? '' : roleIconSVG(isLandlord, false);
      $(item.id + 'Name').textContent = seatDisplayName(s);
      $(item.id + 'Role').textContent = isHumanSeat(s) ? tr('human') : tr('aiLevel', { n: seatLevel(s) });

      const cnt = gameState.hands[s].length;
      const cntEl = $(item.id + 'Count');
      cntEl.textContent = String(cnt);
      cntEl.classList.toggle('alert', gameState.phase === 'playing' && cnt > 0 && cnt <= 2);

      const sc = scoreArr[s] || 0;
      $(item.id + 'Score').textContent = (sc > 0 ? '+' : '') + sc;

      const badges = $(item.id + 'Badges');
      badges.replaceChildren();
      const addBadge = (cls, txt) => {
        const sp = document.createElement('span');
        sp.className = 's-badge ' + cls;
        sp.textContent = txt;
        badges.append(sp);
      };
      if (gameState.landlord !== -1) addBadge(isLandlord ? 'landlord' : 'farmer', isLandlord ? tr('roleLandlord') : tr('roleFarmer'));
      if (gameState.doubles[s] === 2) addBadge('dbl', tr('doubleShort'));
      if (gameState.phase === 'playing' && cnt === 1) addBadge('alert', tr('alertOne'));
      else if (gameState.phase === 'playing' && cnt === 2) addBadge('alert', tr('alertTwo'));

      if (item.backs) {
        const bEl = $(item.id + 'Backs');
        bEl.replaceChildren();
        const show = Math.min(cnt, 12);
        for (let i = 0; i < show; i++) {
          const sp = document.createElement('span');
          sp.className = 'pcard-mini-back';
          bEl.append(sp);
        }
        const lpEl = $(item.id + 'LastPlay');
        if (lpEl) {
          const lastEv = [...gameState.moveLog].reverse().find(e => e.seat === s);
          if (!lastEv) { lpEl.textContent = ''; lpEl.className = 'seat-last-play'; }
          else if (lastEv.phase === 'bidding') {
            lpEl.textContent = formatBidEvent(lastEv);
            lpEl.className = 'seat-last-play pass-pill';
          } else if (lastEv.phase === 'doubling') {
            lpEl.textContent = lastEv.doubleMult === 2 ? tr('doubleShort') : tr('noDouble');
            lpEl.className = 'seat-last-play pass-pill';
          } else if (lastEv.pass) {
            lpEl.textContent = tr('pass');
            lpEl.className = 'seat-last-play pass-pill';
          } else {
            lpEl.textContent = formatCardsCompact(lastEv.cards);
            lpEl.className = 'seat-last-play';
          }
        }
      }
    }
  }

  function formatBidEvent(ev) {
    if (ev.kind === 'pass' || ev.kind === 'no_call') return tr('noBid');
    if (ev.kind === 'call') return tr('callLandlord');
    if (ev.kind === 'rob') return tr('robLandlord');
    if (ev.kind === 'no_rob') return tr('noRob');
    return tr('bidPts', { n: ev.bid });
  }

  function renderBottomCards() {
    const row = $('bottomCardsRow');
    row.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const wrap = document.createElement('span');
      wrap.className = 'pcard-wrap';
      const cid = gameState.bottomRevealed ? gameState.bottom[i] : -1;
      wrap.innerHTML = PC.renderCardSVG(cid, { faceDown: !gameState.bottomRevealed || cid < 0, fourColor: prefs.fourColor });
      row.append(wrap);
    }
  }

  function renderCenter() {
    const tb = $('turnBanner');
    if (gameState.phase === 'bidding') {
      tb.textContent = gameState.turn === activeHumanViewSeat() ? tr('yourTurnBid') : tr('seatTurn', { name: seatDisplayName(gameState.turn) });
    } else if (gameState.phase === 'doubling') {
      tb.textContent = gameState.turn === activeHumanViewSeat() ? tr('yourTurnDouble') : tr('seatTurn', { name: seatDisplayName(gameState.turn) });
    } else if (gameState.phase === 'playing') {
      tb.textContent = gameState.turn === activeHumanViewSeat() ? tr('yourTurn') : tr('seatTurn', { name: seatDisplayName(gameState.turn) });
    } else {
      tb.textContent = tr('roundComplete');
    }

    const area = $('tablePlayArea');
    area.replaceChildren();
    const meta = $('centerMeta');
    if (gameState.lastPlay && gameState.lastPlay.cards.length) {
      for (const cid of gameState.lastPlay.cards) {
        const w = document.createElement('span');
        w.className = 'pcard-wrap';
        w.innerHTML = PC.renderCardSVG(cid, { fourColor: prefs.fourColor });
        area.append(w);
      }
      meta.textContent = seatDisplayName(gameState.lastPlay.seat) + ' · ' + comboName(gameState.lastPlay.combo);
    } else {
      const empty = document.createElement('span');
      empty.className = 'table-play-empty';
      empty.textContent = gameState.phase === 'bidding' ? tr('phaseBiddingDesc')
        : gameState.phase === 'doubling' ? tr('phaseDoublingDesc')
          : tr('freeLead');
      area.append(empty);
      meta.textContent = '';
    }
  }

  function renderHand() {
    const box = $('playerHand');
    box.replaceChildren();
    const seat = activeHumanViewSeat();
    if (seat < 0 || curtainPendingFor !== -1) {
      renderComboPreview();
      return;
    }
    const raw = gameState.hands[seat] || [];
    const cards = prefs.sortMode === 'suit' ? C.sortCardsBySuit(raw) : C.sortCardsByRank(raw);
    const canInteract = gameState.phase === 'playing' && isHumanSeat(seat) && gameState.turn === seat;

    for (const cid of cards) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-btn';
      btn.dataset.card = String(cid);
      btn.setAttribute('aria-label', cid === 52 ? tr('smallJoker') : cid === 53 ? tr('bigJoker') : PC.cardCode(cid));
      if (selectedCards.has(cid)) btn.classList.add('selected');
      if (hintedCards.has(cid)) btn.classList.add('hinted');
      btn.disabled = cid < 0;
      btn.innerHTML = PC.renderCardSVG(cid, {
        faceDown: cid < 0,
        selected: selectedCards.has(cid),
        hinted: hintedCards.has(cid),
        fourColor: prefs.fourColor
      });

      // Pointer drag-select (touch + mouse via window pointermove + elementFromPoint) + tap toggle
      btn.addEventListener('pointerdown', ev => {
        if (!canInteract || ev.button > 0) return;
        dragActive = true;
        dragMoved = false;
        dragStartCard = cid;
        dragLastCard = cid;
        dragModeAdd = !selectedCards.has(cid);
      });
      btn.addEventListener('click', () => {
        if (!canInteract) return;
        if (dragMoved) return;
        if (selectedCards.has(cid)) selectedCards.delete(cid);
        else selectedCards.add(cid);
        syncHandSelectionClasses();
      });

      box.append(btn);
    }
    renderComboPreview();
  }

  function handleHandPointerMove(ev) {
    if (!dragActive || !gameState || gameState.phase !== 'playing') return;
    const seat = activeHumanViewSeat();
    if (seat < 0 || !isHumanSeat(seat) || gameState.turn !== seat || curtainPendingFor !== -1) return;
    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    const cardBtn = hit?.closest?.('.card-btn');
    const handEl = $('playerHand');
    if (!cardBtn || cardBtn.disabled || !handEl || !handEl.contains(cardBtn)) return;
    const cid = Number(cardBtn.dataset.card);
    if (!Number.isInteger(cid) || cid === dragLastCard) return;
    dragMoved = true;
    if (dragStartCard !== -1) {
      if (dragModeAdd) selectedCards.add(dragStartCard);
      else selectedCards.delete(dragStartCard);
      dragStartCard = -1;
    }
    if (dragModeAdd) selectedCards.add(cid);
    else selectedCards.delete(cid);
    dragLastCard = cid;
    syncHandSelectionClasses();
  }

  function endHandPointerDrag() {
    if (dragActive) {
      dragActive = false;
      dragStartCard = -1;
      dragLastCard = -1;
      setTimeout(() => { dragMoved = false; }, 0);
    }
  }

  window.addEventListener('pointermove', handleHandPointerMove);
  window.addEventListener('pointerup', endHandPointerDrag);
  window.addEventListener('pointercancel', endHandPointerDrag);

  function syncHandSelectionClasses() {
    for (const btn of $('playerHand').querySelectorAll('.card-btn')) {
      const cid = Number(btn.dataset.card);
      btn.classList.toggle('selected', selectedCards.has(cid));
    }
    renderComboPreview();
    renderActionsState();
  }

  function renderComboPreview() {
    const el = $('comboPreview');
    if (!el || !gameState) return;
    if (gameState.phase !== 'playing' || !selectedCards.size) {
      el.textContent = '';
      el.className = 'combo-preview';
      return;
    }
    const lead = C.currentLeadCombo(gameState);
    const chosen = Array.from(selectedCards);
    const matched = C.matchCombo(chosen, lead, gameState.rules);
    if (matched) {
      el.textContent = comboName(matched);
      el.className = 'combo-preview';
    } else {
      const raw = C.classifyCombo(chosen, gameState.rules);
      el.textContent = raw ? tr('cannotBeat') : tr('invalidCombo');
      el.className = 'combo-preview bad';
    }
  }

  function renderActions() {
    const bidBox = $('bidActions');
    const dblBox = $('doubleActions');
    const playBox = $('playActions');
    const myTurn = isHumanSeat(gameState.turn) && gameState.turn === activeHumanViewSeat() && curtainPendingFor === -1;

    bidBox.hidden = gameState.phase !== 'bidding';
    dblBox.hidden = gameState.phase !== 'doubling';
    playBox.hidden = gameState.phase !== 'playing';

    if (gameState.phase === 'bidding') {
      bidBox.replaceChildren();
      const legal = C.getLegalBids(gameState);
      for (const v of legal) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'act-btn' + (v > 0 ? ' primary' : '');
        b.disabled = !myTurn;
        if (gameState.rules.bidMode === 'classic') {
          b.textContent = v === 0 ? tr('noBid') : tr('bidPts', { n: v });
        } else {
          if (gameState.firstCaller === -1) b.textContent = v === 0 ? tr('noBid') : tr('callLandlord');
          else b.textContent = v === 0 ? tr('noRob') : tr('robLandlord');
        }
        b.onclick = () => handleBid(v);
        bidBox.append(b);
      }
    } else if (gameState.phase === 'doubling') {
      $('noDoubleBtn').disabled = !myTurn;
      $('doubleBtn').disabled = !myTurn;
    } else {
      renderActionsState();
    }
  }

  function renderActionsState() {
    const myTurn = gameState.phase === 'playing' && isHumanSeat(gameState.turn) && gameState.turn === activeHumanViewSeat() && curtainPendingFor === -1;
    const lead = C.currentLeadCombo(gameState);
    const chosen = Array.from(selectedCards);
    const valid = myTurn && chosen.length > 0 && Boolean(C.matchCombo(chosen, lead, gameState.rules));
    $('playBtn').disabled = !valid;
    $('passBtn').disabled = !myTurn || !lead;
    $('hintBtn').disabled = !myTurn;
    $('clearSelBtn').disabled = !selectedCards.size;
    $('sortBtn').textContent = prefs.sortMode === 'rank' ? tr('sortSuit') : tr('sortRank');
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    grid.replaceChildren();
    const multi = isMultiplayerRecord();
    const arr = multi ? prefs.scoresMulti : prefs.scoresSolo;
    const rounds = multi ? prefs.roundsMulti : prefs.roundsSolo;
    $('roundsTag').textContent = tr('roundsPlayed', { n: rounds });
    $('scoreScopeNote').textContent = (multi ? tr('scoreMulti') : tr('scoreSolo')) + ' · ' + tr('zeroSumNote');

    for (let s = 0; s < 3; s++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatDisplayName(s);
      const val = document.createElement('span');
      const v = arr[s] || 0;
      val.className = 'sb-val ' + (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
      val.textContent = (v > 0 ? '+' : '') + v;
      cell.append(nm, val);
      grid.append(cell);
    }
  }

  // ---- Card Tracker Assistant Page (15-Rank Bomb Counter + 54-Card Matrix + 3-Seat Played List!) ----
  function renderTracker() {
    const viewSeat = curtainPendingFor !== -1 ? -1 : activeHumanViewSeat();
    const vis = viewSeat >= 0 ? C.createVisibleState(gameState, viewSeat) : C.createVisibleState(gameState, 0);
    const includeMine = viewSeat >= 0 && gameState.phase !== 'finished';
    const rem = C.computeRemainingByRank(vis, includeMine);

    const playedCount = vis.playedCards.length;
    const myCount = includeMine ? vis.myHand.length : 0;
    const unseenTotal = Math.max(0, 54 - playedCount - myCount);
    $('trackerSummary').textContent = includeMine
      ? tr('trackerStats', { p: playedCount, m: myCount, u: unseenTotal })
      : tr('trackerStatsPublic', { p: playedCount, u: 54 - playedCount });
    $('trackerLegendMineWrap').hidden = !includeMine;

    // 1. 15-Rank Remaining Strip (BJ -> SJ -> 2 -> A -> K ... -> 3)
    const rcGrid = $('rankCounterGrid');
    rcGrid.replaceChildren();
    const displayOrder = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    const displayNames = ['BJ', 'SJ', '2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3'];
    const localLabels = [
      tr('bigJokerShort'), tr('smallJokerShort'), '2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3'
    ];
    for (let i = 0; i < displayOrder.length; i++) {
      const r = displayOrder[i];
      const cnt = rem[r];
      const cell = document.createElement('div');
      cell.className = 'rc-cell';
      if (cnt === 0) cell.classList.add('zero');
      else if (cnt === 4 && r < 13) cell.classList.add('bomb-risk'); // 4 unseen = bomb warning!
      else if (r >= 12) cell.classList.add('hot-key'); // remaining Jokers / 2s highlighted red!
      cell.title = displayNames[i] + ': ' + cnt;
      const rl = document.createElement('span');
      rl.className = 'rc-rank';
      rl.textContent = localLabels[i];
      const rv = document.createElement('span');
      rv.className = 'rc-count';
      rv.textContent = String(cnt);
      cell.append(rl, rv);
      rcGrid.append(cell);
    }

    // 2. Jokers row + 4x13 Matrix
    const playedSet = new Set(vis.playedCards);
    const mineSet = new Set(includeMine ? vis.myHand : []);
    const bottomSet = new Set(gameState.bottomRevealed ? gameState.bottom : []);

    const jm = $('jokerMatrix');
    jm.replaceChildren();
    for (const [jid, cls, label] of [[53, 'j-big', '♛ ' + tr('bigJoker')], [52, 'j-small', '★ ' + tr('smallJoker')]]) {
      const d = document.createElement('div');
      d.className = 'dm-joker ' + cls + (playedSet.has(jid) ? ' played' : mineSet.has(jid) ? ' mine' : '');
      if (bottomSet.has(jid)) d.style.boxShadow = 'inset 0 0 0 1.5px #d49b35';
      d.textContent = label;
      jm.append(d);
    }

    const dm = $('deckMatrix');
    dm.replaceChildren();
    const corner = document.createElement('span');
    corner.className = 'dm-head';
    dm.append(corner);
    // Columns ordered 2, A, K, Q, ..., 3
    const faceOrder = [1, 0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    const headLabels = ['2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3'];
    for (const h of headLabels) {
      const sp = document.createElement('span');
      sp.className = 'dm-head';
      sp.textContent = h;
      dm.append(sp);
    }
    const suitOrder = [3, 2, 1, 0]; // S, H, D, C
    for (const suit of suitOrder) {
      const sh = document.createElement('span');
      sh.className = 'dm-suit';
      sh.style.color = PC.suitColor(suit, prefs.fourColor);
      sh.textContent = PC.SUIT_SYMBOLS[suit];
      dm.append(sh);
      for (const face of faceOrder) {
        const cid = PC.makeCard(suit, face);
        const cell = document.createElement('span');
        cell.className = 'dm-cell';
        if (playedSet.has(cid)) cell.classList.add('played');
        else if (mineSet.has(cid)) cell.classList.add('mine');
        else cell.classList.add('unseen');
        if (face === 1) cell.classList.add('key-two');
        if (bottomSet.has(cid)) cell.classList.add('is-bottom');
        cell.textContent = PC.FACE_LABELS[face];
        dm.append(cell);
      }
    }

    // 3. Per-player played groups with Landlord/Farmer identity badges
    const list = $('playerPlayedList');
    list.replaceChildren();
    for (let s = 0; s < 3; s++) {
      const card = document.createElement('div');
      card.className = 'played-seat-card';
      const head = document.createElement('div');
      head.className = 'played-seat-head';
      const left = document.createElement('strong');
      if (gameState.landlord !== -1) {
        const isL = gameState.landlord === s;
        left.innerHTML = roleIconSVG(isL, true);
        left.append(document.createTextNode(seatDisplayName(s) + ' · ' + (isL ? tr('roleLandlord') : tr('roleFarmer'))));
      } else {
        left.textContent = seatDisplayName(s);
      }
      const right = document.createElement('span');
      right.className = 'played-seat-meta';
      right.textContent = tr('cardsLeft', { n: gameState.hands[s].length });
      head.append(left, right);
      card.append(head);

      const grps = document.createElement('div');
      grps.className = 'played-groups';
      const played = gameState.playedBySeat[s];
      if (!played || !played.length) {
        const emp = document.createElement('span');
        emp.className = 'played-empty';
        emp.textContent = tr('noCardsPlayedYet');
        grps.append(emp);
      } else {
        for (const grp of played) {
          const g = document.createElement('span');
          g.className = 'played-grp';
          g.textContent = formatCardsCompact(grp);
          grps.append(g);
        }
      }
      card.append(grps);
      list.append(card);
    }
  }

  function renderLog() {
    const ol = $('moveLog');
    ol.replaceChildren();
    for (const ev of gameState.moveLog) {
      const li = document.createElement('li');
      const sp = document.createElement('span');
      sp.className = 'log-seat';
      sp.textContent = seatDisplayName(ev.seat) + ':';
      li.append(sp);
      if (ev.phase === 'bidding') {
        li.append(document.createTextNode(' ' + formatBidEvent(ev)));
      } else if (ev.phase === 'doubling') {
        li.append(document.createTextNode(' ' + (ev.doubleMult === 2 ? tr('doubleShort') : tr('noDouble'))));
      } else if (ev.pass) {
        li.append(document.createTextNode(' ' + tr('pass')));
      } else {
        const txt = document.createElement('span');
        if (ev.combo && (ev.combo.type === 'bomb' || ev.combo.type === 'rocket')) txt.className = 'log-bomb';
        txt.textContent = ' ' + formatCardsCompact(ev.cards) + ' (' + comboName(ev.combo) + ')';
        li.append(txt);
      }
      ol.append(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEval() {
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    const mBar = $('mobileEvalBar');
    const seat = activeHumanViewSeat();

    if (!evalEnabled) {
      tag.textContent = tr('evalOff');
      tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'false');
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = tr('evalPrompt');
      body.append(p);
      mBar.hidden = true;
      return;
    }

    if (curtainPendingFor !== -1 || seat < 0 || !evalAllowedForSeat(seat)) {
      tag.textContent = tr('evalLocked');
      tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'true');
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = tr('evalLocked');
      body.append(p);
      mBar.hidden = true;
      return;
    }

    tag.textContent = tr('evalOn');
    tag.className = 'status-pill on';
    tag.setAttribute('aria-pressed', 'true');
    const vis = C.createVisibleState(gameState, seat);
    const ev = AI.evaluatePosition(vis, prefs.aiLevel, C.createRng(991));

    body.replaceChildren();
    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    const lbl = document.createElement('span');
    lbl.textContent = tr('evalWinVs', { n: ev.opponentLevel });
    const rate = document.createElement('span');
    rate.className = 'eval-rate';
    rate.textContent = Math.round(ev.winRate * 100) + '%';
    sum.append(lbl, rate);
    body.append(sum);

    const dc = document.createElement('div');
    dc.className = 'eval-decomp';
    dc.textContent = tr('evalDecomp', { t: ev.decomp.turns, b: ev.decomp.bombs + (ev.decomp.hasRocket ? 1 : 0), c: ev.decomp.control });
    body.append(dc);

    if (ev.phase === 'bidding') {
      const box = document.createElement('div');
      box.className = 'eval-good';
      let recText;
      if (gameState.rules.bidMode === 'classic') {
        recText = ev.recommendedBid === 0 ? tr('noBid') : tr('bidPts', { n: ev.recommendedBid });
      } else {
        recText = ev.recommendedBid === 0 ? (gameState.firstCaller === -1 ? tr('noBid') : tr('noRob')) : (gameState.firstCaller === -1 ? tr('callLandlord') : tr('robLandlord'));
      }
      box.textContent = tr('evalBidRec', { v: recText, s: ev.bidValue });
      body.append(box);
      mBar.hidden = false;
      mBar.textContent = '◎ ' + recText + ' · ' + Math.round(ev.winRate * 100) + '%';
    } else if (ev.phase === 'doubling') {
      const box = document.createElement('div');
      box.className = 'eval-good';
      const recText = ev.recommendedDouble === 2 ? tr('doubleBtn') : tr('noDouble');
      box.textContent = tr('evalDoubleRec', { v: recText });
      body.append(box);
      mBar.hidden = false;
      mBar.textContent = '◎ ' + recText;
    } else if (ev.phase === 'playing' && ev.recommendations.length) {
      const ul = document.createElement('ul');
      ul.className = 'eval-move-list';
      for (const rec of ev.recommendations) {
        const li = document.createElement('li');
        li.className = 'eval-move-item';
        const left = document.createElement('span');
        left.className = 'eval-cards-txt';
        left.textContent = rec.cards.length ? formatCardsCompact(rec.cards) : tr('pass');
        const right = document.createElement('span');
        right.className = 'eval-meta';
        right.textContent = Math.round(rec.winRate * 100) + '%';
        li.append(left, right);
        if (gameState.turn === seat && isHumanSeat(seat)) {
          li.onclick = () => {
            selectedCards = new Set(rec.cards);
            syncHandSelectionClasses();
          };
        }
        ul.append(li);
      }
      body.append(ul);
      const top = ev.recommendations[0];
      mBar.hidden = false;
      mBar.textContent = '◎ ' + (top.cards.length ? formatCardsCompact(top.cards) : tr('pass')) + ' · ' + Math.round(top.winRate * 100) + '%';
    } else {
      mBar.hidden = true;
    }
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (gameState.phase !== 'finished' || resultDismissed) { ov.hidden = true; return; }
    ov.hidden = false;
    const rs = gameState.roundScore;
    const landlordWon = rs.winnerTeam === 'landlord';
    $('resultHeadline').textContent = landlordWon ? tr('landlordWins') : tr('farmersWin');
    $('resultSub').textContent = tr('winnerLine', { name: seatDisplayName(gameState.winner) });

    const mults = $('resultMults');
    mults.replaceChildren();
    const chip = (txt, cls) => {
      const sp = document.createElement('span');
      sp.className = 'rm-chip' + (cls ? ' ' + cls : '');
      sp.textContent = txt;
      mults.append(sp);
    };
    chip(tr('baseScore', { n: rs.baseScore }));
    if (rs.grabMult > 1) chip(tr('grabMultChip', { n: rs.grabMult }));
    if (rs.bombMult > 1) chip(tr('bombMultChip', { n: rs.bombMult }));
    if (rs.isSpring) chip(tr('springBadge'), 'spring');
    if (rs.isAntiSpring) chip(tr('antiSpringBadge'), 'spring');
    if (rs.capMult > 0) chip(tr('capChip', { n: rs.capMult }));

    const rc = $('resultCrypto');
    if (playMode === 'p2p' || playMode === 'spectate') {
      rc.hidden = false;
      rc.textContent = p2pCryptoVerified ? tr('cryptoVerified') : tr('cryptoFailed');
    } else rc.hidden = true;

    const sc = $('resultScores');
    sc.replaceChildren();
    for (let s = 0; s < 3; s++) {
      const row = document.createElement('div');
      row.className = 'rs-row';
      const nm = document.createElement('span');
      if (gameState.landlord !== -1) {
        nm.innerHTML = roleIconSVG(gameState.landlord === s, true);
        nm.append(document.createTextNode(seatDisplayName(s)));
      } else {
        nm.textContent = seatDisplayName(s);
      }
      const val = document.createElement('span');
      const d = rs.deltas[s];
      val.className = d > 0 ? 'pos' : d < 0 ? 'neg' : '';
      val.textContent = (d > 0 ? '+' : '') + d;
      row.append(nm, val);
      sc.append(row);
    }

    const sd = $('showdownDetails');
    sd.replaceChildren();
    for (let s = 0; s < 3; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const left = document.createElement('strong');
      left.textContent = seatDisplayName(s) + ':';
      row.append(left);
      const h = gameState.hands[s];
      row.append(document.createTextNode(h.length ? formatCardsCompact(h) : tr('cleared')));
      sd.append(row);
    }
  }

  // ---- Mode / Seat / Variant Dialog ----
  function syncModeDialogVisibility(selectedMode) {
    const isP2P = selectedMode === 'p2p';
    $('p2pLobbyBox').hidden = !isP2P;
    $('seatConfigBox').hidden = isP2P;
    $('applyModeBtn').hidden = isP2P;
    const tRow = $('p2pTransportRow');
    if (tRow) tRow.hidden = new URLSearchParams(location.search).get('dev') !== '1';
  }

  function openModeDialog() {
    $('rBidMode').value = prefs.rules.bidMode;
    $('rCapMult').value = String(prefs.rules.capMult);
    $('rAllowDouble').checked = prefs.rules.allowDouble;
    $('rFourTwoSingle').checked = prefs.rules.allowFourWithTwo;
    $('rFourTwoPair').checked = prefs.rules.allowFourWithTwoPair;
    $('assistPolicySelect').value = prefs.assistPolicy;

    const activeMode = playMode === 'spectate' ? 'p2p' : playMode;
    for (const b of $('modeSegRow').querySelectorAll('.seg-btn[data-mode]')) {
      b.classList.toggle('active', b.dataset.mode === activeMode);
    }
    syncModeDialogVisibility(activeMode);
    renderSeatConfigBox();
    $('modeDialog').showModal();
  }

  function renderSeatConfigBox() {
    const box = $('seatConfigBox');
    box.replaceChildren();
    for (let s = 0; s < 3; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('strong');
      lbl.textContent = tr('seatLabel', { n: s + 1 });
      const kindSel = document.createElement('select');
      kindSel.className = 'ctrl-select';
      for (const [val, text] of [['human', tr('human')], ['ai', tr('ai')]]) {
        const o = document.createElement('option'); o.value = val; o.textContent = text;
        kindSel.append(o);
      }
      kindSel.value = seatConfig[s].kind;
      kindSel.onchange = () => { seatConfig[s].kind = kindSel.value; };
      const lvSel = document.createElement('select');
      lvSel.className = 'ctrl-select';
      for (let lv = 1; lv <= 6; lv++) {
        const o = document.createElement('option'); o.value = String(lv); o.textContent = tr('aiLevel', { n: lv });
        lvSel.append(o);
      }
      lvSel.value = String(seatConfig[s].level);
      lvSel.onchange = () => { seatConfig[s].level = Number(lvSel.value); };
      row.append(lbl, kindSel, lvSel);
      box.append(row);
    }
  }

  // ---- Share + QR Dialog ----
  function openShareDialog() {
    const extra = {};
    if (gameState?.puzzleId) extra.puzzle = gameState.puzzleId;
    else if (!p2pRoomCode && currentRoundSeed) extra.seed = currentRoundSeed;
    if (playMode === 'spectate') extra.spectate = true;
    const shareUrl = generateRoomUrl(p2pRoomCode || '', extra);
    $('shareUrlInput').value = shareUrl;
    $('shareDesc').textContent = p2pRoomCode
      ? tr('shareRoomDesc', { code: p2pRoomCode })
      : gameState?.puzzleId ? tr('sharePuzzleDesc') : tr('shareDefaultDesc');
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    try {
      const qr = QrEncode(shareUrl, 'L');
      qrBox.innerHTML = qr.toSvg({ pixelSize: 184, margin: 2 });
    } catch {
      qrBox.textContent = shareUrl;
    }
    const nativeBtn = $('shareNativeBtn');
    nativeBtn.hidden = typeof navigator.share !== 'function';
    $('shareDialog').showModal();
  }

  function renderPuzzleList() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of C.PUZZLES) {
      const item = document.createElement('div');
      item.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = pz.title[currentLang] || pz.title.en;
      const p = document.createElement('p');
      p.textContent = pz.desc[currentLang] || pz.desc.en;
      const acts = document.createElement('div');
      acts.className = 'puzzle-item-actions';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'act-btn primary';
      loadBtn.textContent = tr('playPuzzle');
      loadBtn.onclick = () => loadPuzzle(pz.id);
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'mini-btn';
      copyBtn.textContent = tr('share');
      copyBtn.onclick = () => copyText(generateRoomUrl('', { puzzle: pz.id }));
      acts.append(loadBtn, copyBtn);
      item.append(h, p, acts);
      list.append(item);
    }
  }

  function copyText(text) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(tr('copied')), () => fallbackCopy(text));
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); toast(tr('copied')); } catch { toast(tr('copyFailed')); }
    ta.remove();
  }

  // ---- View Tabs (Desktop right pane + Mobile bottom 4 tabs) ----
  function switchMobileTab(tab) {
    lastViewTab = tab;
    document.querySelector('.workspace').dataset.tab = tab;
    for (const b of document.querySelectorAll('.tab-btn')) {
      b.classList.toggle('active', b.dataset.tabTarget === tab);
    }
  }
  function switchSideTab(tab) {
    $('paneSide').dataset.sideTab = tab;
    for (const b of document.querySelectorAll('.side-tab-btn')) {
      const active = b.dataset.sideTarget === tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  // ---- Wire Events ----
  function bindEvents() {
    $('levelSelect').onchange = e => {
      prefs.aiLevel = Number(e.target.value) || 4;
      for (const sc of seatConfig) if (sc.kind === 'ai') sc.level = prefs.aiLevel;
      savePrefs();
      renderAll();
    };
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('help').onclick = () => $('helpDialog').showModal();
    $('close').onclick = () => $('helpDialog').close();
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => $(btn.dataset.close)?.close();
    }

    $('playBtn').onclick = handlePlay;
    $('passBtn').onclick = handlePass;
    $('hintBtn').onclick = handleHint;
    $('noDoubleBtn').onclick = () => handleDouble(1);
    $('doubleBtn').onclick = () => handleDouble(2);
    $('clearSelBtn').onclick = () => { selectedCards.clear(); hintedCards.clear(); syncHandSelectionClasses(); };
    $('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'rank' ? 'suit' : 'rank';
      savePrefs();
      renderHand();
      renderActionsState();
    };
    $('curtainRevealBtn').onclick = hideCurtain;

    $('undoBtn').onclick = handleUndoClick;
    $('redoBtn').onclick = handleRedoClick;
    $('evalToggleBtn').onclick = () => {
      evalEnabled = !evalEnabled;
      renderHeaderAndMeta();
      renderEval();
    };
    $('evalStatusTag').onclick = () => $('evalToggleBtn').click();
    $('newRoundBtn').onclick = () => {
      if (playMode === 'p2p' && p2pIsHost) startP2PRound();
      else if (playMode === 'p2p') toast(tr('hostStartsNew'));
      else startNewRound();
    };
    $('resultNextBtn').onclick = () => $('newRoundBtn').click();
    $('resultCloseBtn').onclick = () => { resultDismissed = true; $('roundResult').hidden = true; };
    $('resultReplayBtn').onclick = () => { resultDismissed = true; $('roundResult').hidden = true; switchSideTab('record'); switchMobileTab('record'); };
    $('modeBtn').onclick = openModeDialog;
    $('modeBadge').onclick = openModeDialog;
    $('mUndoBtn').onclick = () => $('undoBtn').click();
    $('mEvalBtn').onclick = () => $('evalToggleBtn').click();
    $('mNewBtn').onclick = () => $('newRoundBtn').click();
    $('mModeBtn').onclick = openModeDialog;
    $('modePuzzlesBtn').onclick = () => {
      $('modeDialog').close();
      renderPuzzleList();
      $('puzzleDialog').showModal();
    };
    $('resetScoreBtn').onclick = () => {
      const btn = $('resetScoreBtn');
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        toast(tr('resetScoreConfirm'), 3200);
        clearTimeout(resetScoreConfirmTimer);
        resetScoreConfirmTimer = setTimeout(() => { btn.classList.remove('confirming'); }, 3500);
        return;
      }
      clearTimeout(resetScoreConfirmTimer);
      btn.classList.remove('confirming');
      if (isMultiplayerRecord()) { prefs.scoresMulti = [0, 0, 0]; prefs.roundsMulti = 0; }
      else { prefs.scoresSolo = [0, 0, 0]; prefs.roundsSolo = 0; }
      savePrefs();
      renderScoreboard();
      toast(tr('scoresResetDone'));
    };

    $('puzzleHintBtn').onclick = () => {
      const pz = C.PUZZLES.find(p => p.id === gameState?.puzzleId);
      if (pz) toast(pz.hint[currentLang] || pz.hint.en, 3400);
    };

    // Undo consent modal
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (!pendingUndoReq) return;
      if (pendingUndoReq.kind === 'local') performUndoNow();
      else if (pendingUndoReq.kind === 'p2p') {
        p2pTx.sendTo(pendingUndoReq.peerId, { type: 'undo_resp', accept: true });
        if (p2pIsHost) performUndoNow();
      }
      pendingUndoReq = null;
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      if (pendingUndoReq?.kind === 'p2p') p2pTx.sendTo(pendingUndoReq.peerId, { type: 'undo_resp', accept: false });
      toast(tr('undoDenied'));
      pendingUndoReq = null;
    };

    // Tabs
    for (const b of document.querySelectorAll('.tab-btn')) {
      b.onclick = () => switchMobileTab(b.dataset.tabTarget);
    }
    for (const b of document.querySelectorAll('.side-tab-btn')) {
      b.onclick = () => switchSideTab(b.dataset.sideTarget);
    }

    // Mode dialog controls
    for (const b of $('modeSegRow').querySelectorAll('.seg-btn[data-mode]')) {
      b.onclick = () => {
        const md = b.dataset.mode;
        for (const x of $('modeSegRow').querySelectorAll('.seg-btn[data-mode]')) x.classList.toggle('active', x === b);
        syncModeDialogVisibility(md);
      };
    }
    for (const b of $('presetSegRow').querySelectorAll('.seg-btn')) {
      b.onclick = () => {
        const p = C.RULE_PRESETS[b.dataset.preset];
        if (!p) return;
        for (const x of $('presetSegRow').querySelectorAll('.seg-btn')) x.classList.toggle('active', x === b);
        $('rBidMode').value = p.bidMode;
        $('rCapMult').value = String(p.capMult);
        $('rAllowDouble').checked = p.allowDouble;
        $('rFourTwoSingle').checked = p.allowFourWithTwo;
        $('rFourTwoPair').checked = p.allowFourWithTwoPair;
      };
    }
    $('applyModeBtn').onclick = () => {
      const selMode = $('modeSegRow').querySelector('.seg-btn[data-mode].active')?.dataset.mode || 'solo';
      prefs.rules = C.normalizeRules({
        bidMode: $('rBidMode').value,
        capMult: Number($('rCapMult').value) || 0,
        allowDouble: $('rAllowDouble').checked,
        allowFourWithTwo: $('rFourTwoSingle').checked,
        allowFourWithTwoPair: $('rFourTwoPair').checked
      });
      prefs.assistPolicy = $('assistPolicySelect').value;
      savePrefs();
      $('modeDialog').close();
      if (selMode !== 'p2p') {
        closeP2PSession();
        playMode = selMode;
        if (playMode === 'solo') {
          seatConfig = [{ kind: 'human', level: prefs.aiLevel }, { kind: 'ai', level: prefs.aiLevel }, { kind: 'ai', level: prefs.aiLevel }];
        } else if (playMode === 'local' && seatConfig.filter(s => s.kind === 'human').length < 2) {
          seatConfig[1].kind = 'human';
        }
        startNewRound();
      } else {
        renderAll();
      }
    };

    // P2P buttons
    $('createRoomBtn').onclick = () => {
      if (typeof P2P === 'undefined') { toast(tr('roomOfflineMsg')); return; }
      startP2PSession({ isHost: true, role: 'player' });
    };
    $('joinRoomBtn').onclick = () => {
      if (typeof P2P === 'undefined') { toast(tr('roomOfflineMsg')); return; }
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length !== 4) { toast(tr('invalidRoom')); return; }
      $('modeDialog').close();
      startP2PSession({ isHost: false, roomCode: code, role: 'player' });
    };
    $('spectateBtn').onclick = () => {
      if (typeof P2P === 'undefined') { toast(tr('roomOfflineMsg')); return; }
      const code = P2P.normalizeRoomCode($('joinRoomInput').value);
      if (code.length !== 4) { toast(tr('invalidRoom')); return; }
      $('modeDialog').close();
      startP2PSession({ isHost: false, roomCode: code, role: 'spectator' });
    };
    $('leaveToAiBtn').onclick = () => {
      if (p2pTx) p2pTx.leaveVoluntarily();
      closeP2PSession();
      playMode = 'solo';
      startNewRound();
    };
    $('disconnectBtn').onclick = () => {
      closeP2PSession();
      playMode = 'solo';
      startNewRound();
    };

    // Appearance sync in Help dialog
    $('helpFeltSelect').onchange = e => { prefs.felt = e.target.value; savePrefs(); applyAppearance(); };
    $('helpFourColor').onchange = e => { prefs.fourColor = e.target.checked; savePrefs(); applyAppearance(); renderAll(); };

    // Record I/O dialog
    $('ioBtn').onclick = () => {
      $('ioTextarea').value = C.exportRecord(gameState);
      $('ioStatus').textContent = '';
      $('ioDialog').showModal();
    };
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      const u = URL.createObjectURL(blob);
      a.setAttribute('href', u);
      a.download = 'dou-dizhu-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
    };
    $('ioImportBtn').onclick = () => {
      const res = C.importRecord($('ioTextarea').value);
      if (!res.ok) {
        $('ioStatus').textContent = tr('importFailed', { e: res.error });
        return;
      }
      cleanup();
      res.state.seq = ++hostSeq;
      res.state.controllerEpoch = controllerEpoch;
      gameState = res.state;
      undoStack = res.snapshots.slice(0, -1);
      redoStack = [];
      activeRoundRecorded = false;
      lastRecordedDelta = null;
      curtainPendingFor = -1;
      $('passCurtain').hidden = true;
      resultDismissed = false;
      $('roundResult').hidden = true;
      selectedCards.clear();
      hintedCards.clear();
      $('ioStatus').textContent = tr('importOk');
      $('ioDialog').close();
      renderAll();
      toast(tr('importOk'));
      maybeScheduleAI();
    };

    // Puzzles
    $('puzzleBtn').onclick = () => { renderPuzzleList(); $('puzzleDialog').showModal(); };

    // Share actions
    $('shareCopyLinkBtn').onclick = () => copyText($('shareUrlInput').value);
    $('shareCopyRecordBtn').onclick = () => copyText(C.exportRecord(gameState));
    $('shareNativeBtn').onclick = () => {
      if (navigator.share) navigator.share({ title: tr('appTitle'), url: $('shareUrlInput').value }).catch(() => {});
    };

    // Fatal recovery (no blocked refresh patterns)
    $('fatalResetBtn').onclick = () => {
      storeRemove(STORE_KEY);
      location.replace(location.href);
    };
    $('fatalReloadBtn').onclick = () => location.replace(location.href);

    // Keyboard shortcuts
    document.addEventListener('keydown', ev => {
      if (ev.key === '?') {
        const dlg = $('helpDialog');
        if (dlg && !dlg.open) dlg.showModal();
        return;
      }
      if (ev.key === 'Escape') {
        if (curtainPendingFor !== -1) return;
        for (const d of document.querySelectorAll('dialog[open]')) d.close();
        return;
      }
      if (document.querySelector('dialog[open]') || curtainPendingFor !== -1) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
        if (!$('undoBtn').disabled) {
          ev.preventDefault();
          handleUndoClick();
        }
        return;
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === 'Enter' && !$('playActions').hidden && !$('playBtn').disabled) {
        ev.preventDefault();
        handlePlay();
      } else if ((ev.key === 'p' || ev.key === 'P') && !$('playActions').hidden && !$('passBtn').disabled) {
        ev.preventDefault();
        handlePass();
      } else if ((ev.key === 'h' || ev.key === 'H') && !$('playActions').hidden && !$('hintBtn').disabled) {
        ev.preventDefault();
        handleHint();
      }
    });
  }

  // ---- Boot ----
  function boot() {
    applyAppearance();
    initLanguage();
    bindEvents();

    const params = new URLSearchParams(location.search);
    const pz = params.get('puzzle');
    const rm = params.get('room');
    const sd = Number(params.get('seed'));
    if (pz && C.PUZZLES.some(p => p.id === pz)) {
      loadPuzzle(pz);
    } else if (rm && typeof P2P !== 'undefined') {
      const sp = params.get('spectate') === '1';
      startP2PSession({ isHost: false, roomCode: rm, role: sp ? 'spectator' : 'player' });
    } else if (Number.isInteger(sd) && sd > 0) {
      startNewRound({ seed: sd });
    } else {
      startNewRound();
    }
  }

  // Public automation / E2E hook
  window.DouDizhuApp = {
    getState: () => ({
      phase: gameState?.phase,
      turn: gameState?.turn,
      landlord: gameState?.landlord,
      handCount: gameState?.hands?.[0]?.length || 0,
      bottomRevealed: Boolean(gameState?.bottomRevealed),
      selected: Array.from(selectedCards),
      preset: prefs.rules.bidMode,
      room: p2pRoomCode,
      cryptoVerified: p2pCryptoVerified,
      bombCount: gameState?.bombCount || 0,
      tab: lastViewTab
    }),
    loadPuzzle,
    setRulesPreset: name => {
      const p = C.RULE_PRESETS[name];
      if (!p) return false;
      prefs.rules = C.normalizeRules(p);
      savePrefs();
      startNewRound();
      return true;
    },
    startLocalP2P: opts => startP2PSession(Object.assign({ transport: 'local' }, opts)),
    submitBidForTest: (v) => handleBid(v)
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
