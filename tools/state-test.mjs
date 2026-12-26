// 7-Point QA 1,000-Game Headless Stress Test & Regression Suite
// Uses shared-invariants.mjs from webapp-kit (zero external dependencies)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const C = require('../dou-dizhu-core.js');
const P2P = require('../p2p-net.js');

const RULE_VARIANTS = [C.RULE_PRESETS.classic, C.RULE_PRESETS.happy, C.RULE_PRESETS.tournament];

// ---- Targeted Regression Checks for Bugs Found in 7-Point Audit ----
{
  // 1. Puzzle initialTurn preserved across cloneState & exportRecord -> importRecord (p03, p04, p08)
  for (const pid of ['p03-farmer-top', 'p04-farmer-feed', 'p08-anti-spring']) {
    let st = C.createPuzzleState(pid);
    const lead = C.currentLeadCombo(st);
    const legal = C.generateLegalPlays(st.hands[st.turn], lead, st.rules);
    assert.ok(legal.length > 0, `No legal plays for ${pid}`);
    const step = C.playCards(st, st.turn, legal[0].cards);
    assert.equal(step.ok, true);
    const exported = C.exportRecord(step.state);
    const imported = C.importRecord(exported);
    assert.equal(imported.ok, true, `Record round-trip failed for ${pid}: ${imported.error}`);
    assert.deepEqual(imported.state.hands, step.state.hands, `Hands mismatch for ${pid}`);
    assert.equal(imported.state.turn, step.state.turn, `Turn mismatch for ${pid}`);
  }

  // 2. Reject NaN / Infinity / null / '' / boolean coercions on bid & double
  const sBid = C.createRound({ rules: C.RULE_PRESETS.classic, seed: 123, firstBidder: 0 });
  for (const bad of [NaN, Infinity, -Infinity, null, '', false, true, -1, 4, 1.5]) {
    const r = C.submitBid(sBid, 0, bad);
    assert.equal(r.ok, false, `submitBid should reject ${String(bad)}`);
  }
  let sDbl = C.createRound({ rules: C.RULE_PRESETS.happy, seed: 123, firstBidder: 0 });
  sDbl = C.submitBid(sDbl, 0, 1).state;
  sDbl = C.submitBid(sDbl, 1, 0).state;
  sDbl = C.submitBid(sDbl, 2, 0).state;
  assert.equal(sDbl.phase, 'doubling');
  for (const bad of [NaN, Infinity, -Infinity, null, '', false, true, 0, 3, 1.5]) {
    const r = C.submitDouble(sDbl, sDbl.turn, bad);
    assert.equal(r.ok, false, `submitDouble should reject ${String(bad)}`);
  }

  // 3. applyAction idempotency & stale seq / epoch checked BEFORE terminal phase
  let sEnd = C.createPuzzleState('p07-four-two');
  const winLegal = C.generateLegalPlays(sEnd.hands[0], null, sEnd.rules).find(x => x.cards.length === 6);
  assert.ok(winLegal, 'p07 should have 6-card win');
  const endRes = C.applyAction(sEnd, { type: 'play', seat: 0, cards: winLegal.cards, reqId: 'fin_req_1' });
  assert.equal(endRes.ok, true);
  assert.equal(endRes.state.phase, 'finished');
  const dupEnd = C.applyAction(endRes.state, { type: 'play', seat: 0, cards: winLegal.cards, reqId: 'fin_req_1' });
  assert.equal(dupEnd.ok, true, 'Duplicate reqId on finished state must be idempotent OK');
  assert.equal(dupEnd.duplicate, true);
  assert.equal(dupEnd.state, endRes.state);
  const newEnd = C.applyAction(endRes.state, { type: 'play', seat: 1, cards: [], reqId: 'fin_req_2' });
  assert.equal(newEnd.ok, false);
  assert.equal(newEnd.error, 'already_finished');

  // 4. Stale controllerEpoch rejected
  const sBump = C.bumpControllerEpoch(sBid);
  const staleEpochRes = C.applyAction(sBump, { type: 'bid', seat: 0, value: 1, controllerEpoch: 0, reqId: 'old_ep' });
  assert.equal(staleEpochRes.ok, false);
  assert.equal(staleEpochRes.stale, true);
  assert.equal(staleEpochRes.error, 'stale_epoch');

  // 5. P2P filterForSpectator strips sensitive state_sync fields
  const leaky = {
    type: 'state_sync',
    phase: 'playing',
    bottomRevealed: false,
    bottom: [52, 53, 0],
    myHand: [1, 2, 3],
    proof: { primeHex: 'abc' },
    hands: [[1], [2], [3]],
    initialHands: [[1], [2], [3]],
    allHands: [[1], [2], [3]],
    seed: 999,
    seenReqIds: ['r1']
  };
  const filtered = P2P.filterForSpectator(leaky);
  assert.ok(filtered);
  for (const k of ['myHand', 'proof', 'hands', 'initialHands', 'seed', 'seenReqIds']) {
    assert.equal(filtered[k], undefined, `Spectator filter leaked ${k}`);
  }
  assert.equal(filtered.bottom, null);
  assert.equal(filtered.allHands, null);

  // 6. Strict sanitizeStateForPlayer check during bidding & playing
  const sanBid = C.sanitizeStateForPlayer(sBid, 0);
  assert.equal(sanBid.bottom, null);
  assert.equal(sanBid.allHands, null);
  assert.equal(sanBid.hands, undefined);
  assert.equal(sanBid.initialHands, undefined);
  assert.equal(sanBid.seenReqIds, undefined);
  assert.equal(sanBid.bidQueue, undefined);
  assert.equal(sanBid.doubleQueue, undefined);
  assert.equal(sanBid.moveLog, undefined);
  assert.equal(sanBid.myHand.length, 17);
}

// ---- 1,000-Game Shared-Invariants Stress Test ----
const adapter = {
  createGame(seed) {
    const rules = RULE_VARIANTS[seed % RULE_VARIANTS.length];
    return C.createRound({
      rules,
      roundNum: seed,
      firstBidder: seed % 3,
      seed,
      seq: 0,
      controllerEpoch: 0
    });
  },

  isGameOver(state) {
    return state.phase === 'finished';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    const inHands = state.hands[0].length + state.hands[1].length + state.hands[2].length;
    const unrevealedBottom = state.bottomRevealed ? 0 : state.bottom.length;
    let played = 0;
    for (let s = 0; s < 3; s++) {
      for (const g of state.playedBySeat[s]) played += g.length;
    }
    return inHands + unrevealedBottom + played;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const rng = C.createRng(rngSeed);
    if (state.phase === 'bidding') {
      const legal = C.getLegalBids(state);
      const value = legal[Math.floor(rng() * legal.length)];
      return { type: 'bid', seat: actorId, value, redealSeed: rngSeed + 100003 };
    }
    if (state.phase === 'doubling') {
      return { type: 'double', seat: actorId, mult: rng() < 0.35 ? 2 : 1 };
    }
    const lead = C.currentLeadCombo(state);
    const legal = C.generateLegalPlays(state.hands[actorId], lead, state.rules);
    const pool = lead ? [{ cards: [] }, ...legal] : legal;
    const pick = pool[Math.floor(rng() * pool.length)];
    return { type: 'play', seat: actorId, cards: pick.cards };
  },

  applyAction(state, action) {
    return C.applyAction(state, action).state;
  },

  simulateReconnectTakeover(state) {
    return C.bumpControllerEpoch(state);
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    return C.sanitizeStateForPlayer(state, playerId);
  },

  deriveUIState(state, actorId) {
    const vis = C.createVisibleState(state, actorId);
    const rem = C.computeRemainingByRank(vis, true);
    const lead = C.currentLeadCombo(state);
    const mult = C.getCurrentMultiplier(state);
    return { vis, remSum: rem.reduce((a, b) => a + b, 0), lead, mult };
  },

  checkCustomInvariants(state) {
    // 1. Exact 54 unique card IDs (0..53) conserved at every step
    const all = [...state.hands[0], ...state.hands[1], ...state.hands[2]];
    if (!state.bottomRevealed) all.push(...state.bottom);
    for (let s = 0; s < 3; s++) {
      for (const g of state.playedBySeat[s]) all.push(...g);
    }
    assert.equal(all.length, C.DECK_SIZE, 'Card count diverged from 54');
    const seen = new Set(all);
    assert.equal(seen.size, C.DECK_SIZE, 'Duplicate card ID detected');
    for (const cid of seen) {
      assert.equal(Number.isInteger(cid) && cid >= 0 && cid < C.DECK_SIZE, true, `Invalid card ID ${cid}`);
    }

    // 2. Hidden-info isolation check for all 3 seats
    for (let s = 0; s < 3; s++) {
      const san = C.sanitizeStateForPlayer(state, s);
      assert.equal(san.hands, undefined, 'Leak: hands');
      assert.equal(san.initialHands, undefined, 'Leak: initialHands');
      assert.equal(san.seenReqIds, undefined, 'Leak: seenReqIds');
      assert.equal(san.bidQueue, undefined, 'Leak: bidQueue');
      assert.equal(san.doubleQueue, undefined, 'Leak: doubleQueue');
      assert.equal(san.moveLog, undefined, 'Leak: moveLog');
      if (!state.bottomRevealed) assert.equal(san.bottom, null, 'Leak: unrevealed bottom');
      if (state.phase !== 'finished') assert.equal(san.allHands, null, 'Leak: allHands before finish');
      Invariants.checkInfoIsolation(san, s, ['hands', 'initialHands', 'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'seenReqIds', 'bidQueue', 'doubleQueue', 'moveLog']);
    }

    // 3. Finished round zero-sum integer scoring & no -0
    if (state.phase === 'finished') {
      assert.ok(state.roundScore, 'Missing roundScore on finished state');
      const d = state.roundScore.deltas;
      assert.equal(d.length, 3);
      for (const v of d) {
        assert.equal(Number.isInteger(v), true, `Non-integer delta ${v}`);
        assert.equal(Object.is(v, -0), false, 'Found -0 delta');
      }
      assert.equal(d[0] + d[1] + d[2], 0, 'Zero-sum violated');
    }
  },

  cleanup() {
    if (typeof global.gc === 'function') global.gc();
  }
};

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 400,
  baseSeed: 20261226,
  allowedStates: ['bidding', 'doubling', 'playing', 'finished'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  secretKeys: ['hands', 'initialHands', 'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock', 'seenReqIds', 'bidQueue', 'doubleQueue', 'moveLog'],
  label: 'dou-dizhu'
});
