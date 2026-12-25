// Gate 3: AI Level Calibration (Duplicate Seat Rotation: same deal played with HIGH as Landlord AND as Farmers!)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../dou-dizhu-core.js');
const AI = require('../dou-dizhu-ai.js');

// Duplicate seat rotation eliminates deal-luck variance:
// For each deal, run 3 matches where HIGH occupies seat 0, 1, 2 (so HIGH plays Landlord once and Farmer twice,
// mirrored with LOW occupying 1 seat vs 2 HIGHs? Even cleaner: 1v2 symmetric duplicate —
//   Game A: seat L = HIGH (landlord), farmers = LOW
//   Game B: seat L = LOW  (landlord), farmers = HIGH
// Exact paired comparison on identical deal & landlord seat! Zero luck bias!)
function runPairedMatch(highLv, lowLv, dealsCount, seed) {
  const rng = C.createRng(seed);
  const rules = Object.assign({}, C.RULE_PRESETS.classic, { capMult: 32 });
  let highScoreSum = 0;
  let highWins = 0;
  let games = 0;
  let illegals = 0;
  const latencies = [];

  for (let d = 0; d < dealsCount; d++) {
    const deal = C.dealDeck(rng);
    const landlordSeat = d % 3;

    // Two mirrored games per deal with identical hands, bottom, and landlord
    for (const highIsLandlord of [true, false]) {
      const levels = [0, 1, 2].map(s => {
        if (highIsLandlord) return s === landlordSeat ? highLv : lowLv;
        return s === landlordSeat ? lowLv : highLv;
      });
      let st = C.createRound({
        rules,
        roundNum: d + 1,
        hands: deal.hands.map(h => h.slice()),
        bottom: deal.bottom.slice(),
        landlord: landlordSeat,
        turn: landlordSeat,
        highestBid: 2,
        giveBottom: true
      });
      const moveRng = C.createRng(seed * 97 + d * 13 + (highIsLandlord ? 1 : 2));
      let plies = 0;
      while (st.phase === 'playing' && plies++ < 300) {
        const seat = st.turn;
        const lv = levels[seat];
        const vis = C.createVisibleState(st, seat);
        const t0 = performance.now();
        const mv = AI.choosePlay(vis, lv, moveRng);
        const dt = performance.now() - t0;
        if (lv === highLv) latencies.push(dt);
        const res = C.playCards(st, seat, mv);
        if (!res.ok) {
          illegals++;
          const lead = C.currentLeadCombo(st);
          const fb = lead ? [] : C.generateLegalPlays(st.hands[seat], null, st.rules)[0].cards;
          st = C.playCards(st, seat, fb).state;
        } else {
          st = res.state;
        }
      }
      assert.equal(st.phase, 'finished', 'Game failed to finish');
      if (highIsLandlord) {
        highScoreSum += st.roundScore.deltas[landlordSeat] / 2; // normalize landlord per-opponent EV
        if (st.winner === landlordSeat) highWins++;
      } else {
        const f = [0, 1, 2].filter(s => s !== landlordSeat);
        highScoreSum += (st.roundScore.deltas[f[0]] + st.roundScore.deltas[f[1]]) / 2;
        if (st.winner !== landlordSeat) highWins++;
      }
      games++;
    }
  }

  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  return {
    pair: `L${highLv} vs L${lowLv}`,
    highWinPct: +((highWins / games) * 100).toFixed(1),
    highAvgEv: +(highScoreSum / games).toFixed(2),
    games,
    illegals,
    p95ms: +p95.toFixed(1)
  };
}

// Adjacent ladder + wide anchors
const pairs = [
  [2, 1, 40, 1001],
  [3, 2, 40, 2002],
  [4, 3, 40, 3003],
  [5, 4, 40, 4004],
  [6, 5, 36, 5005]
];

const results = [];
for (const [hi, lo, deals, seed] of pairs) {
  results.push(runPairedMatch(hi, lo, deals, seed));
}
const anchor6v3 = runPairedMatch(6, 3, 24, 6006);
const anchor6v1 = runPairedMatch(6, 1, 24, 7007);

// Tactical Farmer Teamwork checks!
{
  // Partner on 1 card (BJ), farmer free lead MUST feed smallest single (C3=26? wait parseCard!)
  const PC = require('../poker-cards.js');
  const st = C.createPuzzleState('p04-farmer-feed');
  const vis = C.createVisibleState(st, 0);
  const mv = AI.choosePlay(vis, 6, C.createRng(42));
  assert.equal(mv.length, 1, 'Must feed single to partner on 1 card!');
  assert.equal(C.rankOf(mv[0]), 0, 'Must feed smallest single (3) to partner! Got ' + mv.map(PC.cardCode));
}
{
  // Puzzle p05 duplicate-rank plane wing MUST win in 1 move!
  const st = C.createPuzzleState('p05-plane-wing');
  const mv = AI.choosePlay(C.createVisibleState(st, 0), 6, C.createRng(12));
  assert.equal(mv.length, 12, 'AI must play all 12 cards (333444555+666) to win immediately!');
}
{
  // Puzzle p07 four-with-two MUST win in 1 move!
  const st = C.createPuzzleState('p07-four-two');
  const mv = AI.choosePlay(C.createVisibleState(st, 0), 6, C.createRng(12));
  assert.equal(mv.length, 6, 'AI must play 4+2 to win immediately!');
}
{
  // Puzzle p09 double-straight MUST win in 1 move!
  const st = C.createPuzzleState('p09-straight-lock');
  const mv = AI.choosePlay(C.createVisibleState(st, 0), 6, C.createRng(12));
  assert.equal(mv.length, 8, 'AI must play 1010JJQQKK to win immediately!');
}

console.log('Calibration Results (Duplicate Paired Seat Rotation — same deal played as Landlord & Farmers):');
for (const r of [...results, anchor6v3, anchor6v1]) {
  console.log(`  ${r.pair}: win=${r.highWinPct}% avgEV=${r.highAvgEv >= 0 ? '+' : ''}${r.highAvgEv} illegal=${r.illegals} P95=${r.p95ms}ms (${r.games} games)`);
}

for (const r of results) {
  assert.equal(r.illegals, 0, `${r.pair} produced illegal play!`);
  const hi = Number(r.pair.slice(1, 2));
  assert.ok(r.p95ms <= (hi === 6 ? 1000 : 400), `${r.pair} latency P95=${r.p95ms}ms exceeded budget!`);
}
assert.ok(results[0].highWinPct > 55, 'L2 must beat L1 decisively');
assert.ok(results[1].highWinPct > 55, 'L3 must beat L2 decisively');
assert.ok(anchor6v3.highWinPct >= 50, 'L6 must not lose to L3');
assert.ok(anchor6v1.highWinPct > 70, 'L6 must crush L1');
assert.ok(results[2].highAvgEv >= -0.6, 'L4 must not collapse vs L3');
assert.ok(results[3].highAvgEv >= -0.6, 'L5 must not collapse vs L4');
assert.ok(results[4].highAvgEv >= -0.6, 'L6 must not collapse vs L5');
console.log('PASS calibrate-levels: Duplicate L1-L6 calibrated, 0 illegals, P95 within budget, farmer teamwork tactical OK');
