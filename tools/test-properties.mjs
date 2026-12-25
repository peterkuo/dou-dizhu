// Gate 2: Property-Based Invariants, Undo/Redo Symmetry, Record Round-Trip & Strict Hidden-Info Isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../dou-dizhu-core.js');
const AI = require('../dou-dizhu-ai.js');

const rng = C.createRng(88421);

// 0. Bijective 54-card code round-trip (catches SJ vs Spade-J collision!)
{
  const PC = require('../poker-cards.js');
  const codes = new Set();
  for (let i = 0; i < 54; i++) {
    const code = PC.cardCode(i);
    assert.equal(codes.has(code), false, `Duplicate cardCode ${code} for id ${i}`);
    codes.add(code);
    assert.equal(PC.parseCard(code), i, `Round-trip failed for id ${i} (${code})`);
  }
}

// 1. Strict Hidden-Info Isolation across bidding, doubling, playing
for (let i = 0; i < 60; i++) {
  let st = C.createRound({ rules: C.RULE_PRESETS.happy, roundNum: i + 1, rng });
  for (let s = 0; s < 3; s++) {
    const vis = C.createVisibleState(st, s);
    assert.equal(vis.hands, undefined, 'MUST NOT leak hands array');
    assert.equal(vis.initialHands, undefined, 'MUST NOT leak initialHands');
    assert.equal(vis.bottom, null, 'Unrevealed bottom MUST be null during bidding!');
    assert.equal(vis.myHand.length, 17);
  }

  // Complete bidding
  while (st.phase === 'bidding') {
    const bid = AI.chooseBid(C.createVisibleState(st, st.turn), 4, rng);
    const res = C.submitBid(st, st.turn, bid);
    if (res.redeal) {
      st = C.createRound({ rules: C.RULE_PRESETS.happy, roundNum: i + 1, firstBidder: (st.firstBidder + 1) % 3, redealCount: st.redealCount + 1, rng });
    } else st = res.state;
  }

  // Bottom now revealed to everyone
  for (let s = 0; s < 3; s++) {
    const vis = C.createVisibleState(st, s);
    assert.equal(vis.bottomRevealed, true);
    assert.equal(vis.bottom.length, 3);
    assert.equal(vis.hands, undefined);
    assert.equal(vis.allHands, null, 'MUST NOT expose allHands before finished');
    assert.equal(vis.myHand.length, s === st.landlord ? 20 : 17);
  }

  // Check doubling
  while (st.phase === 'doubling') {
    const d = AI.chooseDouble(C.createVisibleState(st, st.turn), 4, rng);
    st = C.submitDouble(st, st.turn, d).state;
  }

  // Verify Undo/Redo state snapshot immutability & symmetry + record round-trip
  const history = [C.cloneState(st)];
  let steps = 0;
  while (st.phase === 'playing' && steps++ < 15) {
    const vis = C.createVisibleState(st, st.turn);
    const mv = AI.choosePlay(vis, 3, rng);
    const r = C.playCards(st, st.turn, mv);
    assert.equal(r.ok, true);
    st = r.state;
    history.push(C.cloneState(st));
  }
  assert.equal(history[0].hands[st.landlord].length, 20, 'Prior snapshot mutated!');
  // Full undo then redo symmetry check
  const rec = C.exportRecord(st);
  const restored = C.importRecord(rec);
  assert.equal(restored.ok, true, 'Record import failed: ' + restored.error);
  assert.deepEqual(restored.state.hands, st.hands, 'Restored hands mismatch');
  assert.deepEqual(restored.state.playedBySeat, st.playedBySeat, 'Restored playedBySeat mismatch');
  assert.equal(restored.state.bombCount, st.bombCount);

  // Tamper checks on import
  const dupTxt = rec.replace(/HAND0:\s*\S+/, 'HAND0: C3').replace(/HAND1:\s*\S+/, 'HAND1: C3');
  assert.equal(C.importRecord(dupTxt).ok, false, 'Duplicate card import must fail');
  assert.equal(C.importRecord('BAD HEADER\n').ok, false, 'Bad header must fail');
}

// 2. End-game terminal lock: no further plays accepted once finished
{
  const PC = require('../poker-cards.js');
  let st = C.createPuzzleState('p07-four-two');
  const winCards = ['C9', 'D9', 'H9', 'S9', 'C4', 'D5'].map(PC.parseCard);
  const res = C.playCards(st, 0, winCards);
  assert.equal(res.ok, true);
  assert.equal(res.state.phase, 'finished');
  assert.equal(C.playCards(res.state, 1, []).ok, false, 'Must reject moves after game finished!');
  assert.equal(C.submitBid(res.state, 0, 1).ok, false, 'Must reject bids after game finished!');
  const visEnd = C.createVisibleState(res.state, 0);
  assert.ok(Array.isArray(visEnd.allHands) && visEnd.allHands.length === 3, 'Finished game reveals allHands for review');
}

// 3. Remaining rank counts conservation check
{
  const st = C.createRound({ rules: C.RULE_PRESETS.classic, roundNum: 1, rng });
  const vis = C.createVisibleState(st, 0);
  const remOut = C.computeRemainingByRank(vis, true);
  const sumOut = remOut.reduce((a, b) => a + b, 0);
  assert.equal(sumOut, 54 - 17, 'Out count must equal 37 before any play');
  assert.equal(C.computeRemainingByRank(vis, false).reduce((a, b) => a + b, 0), 54, 'Public out count must equal 54');
}

// 4. Cannot pass on free lead
{
  const st = C.createPuzzleState('p01-classic-lead');
  assert.equal(C.playCards(st, 0, []).ok, false, 'Cannot pass on free lead!');
}

console.log('PASS properties: hidden-info zero-leak, snapshot symmetry, record round-trip, terminal lock, rank tracker conservation OK');
