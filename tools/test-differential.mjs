// Gate 1: Independent Reference Model Differential Testing + All 14 Combo Edge Cases + 10 Puzzles
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const C = require('../dou-dizhu-core.js');

// ---- Independent Reference Model (does NOT reuse classifyAllCombos/canBeat logic!) ----
function refRank(id) {
  if (id === 52) return 13;
  if (id === 53) return 14;
  const f = id % 13;
  return f === 0 ? 11 : f === 1 ? 12 : f - 2;
}
function refCounts(cards) {
  const cnt = new Array(15).fill(0);
  for (const c of cards) cnt[refRank(c)]++;
  return cnt;
}
function refIsConsecutive(cnt, start, len, exactVal, minVal) {
  if (start < 0 || start + len - 1 > 11) return false;
  for (let i = start; i < start + len; i++) {
    if (exactVal != null && cnt[i] !== exactVal) return false;
    if (minVal != null && cnt[i] < minVal) return false;
  }
  return true;
}
function refClassifyAll(cards, rules) {
  const n = cards.length;
  if (n === 0 || new Set(cards).size !== n) return [];
  const cnt = refCounts(cards);
  const res = [];
  if (n === 1) return [{ type: 'single', main: refRank(cards[0]), seq: 1, len: 1 }];
  if (n === 2 && cnt[13] === 1 && cnt[14] === 1) return [{ type: 'rocket', main: 14, seq: 1, len: 2 }];
  if (n === 2 && cnt.includes(2)) return [{ type: 'pair', main: cnt.indexOf(2), seq: 1, len: 2 }];
  if (n === 3 && cnt.includes(3)) return [{ type: 'triple', main: cnt.indexOf(3), seq: 1, len: 3 }];
  if (n === 4 && cnt.includes(4)) return [{ type: 'bomb', main: cnt.indexOf(4), seq: 1, len: 4 }];
  if (n === 4 && cnt.includes(3)) return [{ type: 'triple_one', main: cnt.indexOf(3), seq: 1, len: 4 }];
  if (n === 5 && cnt.includes(3) && cnt.includes(2)) res.push({ type: 'triple_pair', main: cnt.indexOf(3), seq: 1, len: 5 });

  // straight
  if (n >= 5 && cnt[12] === 0 && cnt[13] === 0 && cnt[14] === 0) {
    for (let s = 0; s <= 12 - n; s++) {
      if (refIsConsecutive(cnt, s, n, 1, null)) res.push({ type: 'straight', main: s + n - 1, seq: n, len: n });
    }
  }
  // double_straight
  if (n >= 6 && n % 2 === 0 && cnt[12] === 0 && cnt[13] === 0 && cnt[14] === 0) {
    const k = n / 2;
    for (let s = 0; s <= 12 - k; s++) {
      if (refIsConsecutive(cnt, s, k, 2, null)) res.push({ type: 'double_straight', main: s + k - 1, seq: k, len: n });
    }
  }
  // plane
  if (n >= 6 && n % 3 === 0 && cnt[12] === 0 && cnt[13] === 0 && cnt[14] === 0) {
    const k = n / 3;
    for (let s = 0; s <= 12 - k; s++) {
      if (refIsConsecutive(cnt, s, k, 3, null)) res.push({ type: 'plane', main: s + k - 1, seq: k, len: n });
    }
  }
  // plane_wings_single
  if (n >= 8 && n % 4 === 0) {
    const k = n / 4;
    for (let s = 0; s <= 12 - k; s++) {
      if (refIsConsecutive(cnt, s, k, null, 3)) res.push({ type: 'plane_wings_single', main: s + k - 1, seq: k, len: n });
    }
  }
  // plane_wings_pair
  if (n >= 10 && n % 5 === 0) {
    const k = n / 5;
    for (let s = 0; s <= 12 - k; s++) {
      if (!refIsConsecutive(cnt, s, k, null, 3)) continue;
      let even = true, pairs = 0;
      for (let r = 0; r < 15; r++) {
        const rem = cnt[r] - (r >= s && r < s + k ? 3 : 0);
        if (rem % 2 !== 0) even = false;
        pairs += rem / 2;
      }
      if (even && pairs === k) res.push({ type: 'plane_wings_pair', main: s + k - 1, seq: k, len: n });
    }
  }
  if (n === 6 && rules.allowFourWithTwo && cnt.includes(4)) {
    res.push({ type: 'four_two_single', main: cnt.indexOf(4), seq: 1, len: 6 });
  }
  if (n === 8 && rules.allowFourWithTwoPair) {
    for (let q = 0; q < 13; q++) {
      if (cnt[q] !== 4) continue;
      let even = true, pairs = 0;
      for (let r = 0; r < 15; r++) {
        const rem = r === q ? 0 : cnt[r];
        if (rem % 2 !== 0) even = false;
        pairs += rem / 2;
      }
      if (even && pairs === 2) res.push({ type: 'four_two_pair', main: q, seq: 1, len: 8 });
    }
  }
  return res;
}

const cs = str => str.split(' ').map(PC.parseCard);
const sig = arr => arr.map(x => `${x.type}:${x.main ?? x.mainRank}:${x.seq ?? x.seqLen}:${x.len ?? x.length}`).sort().join('|');

// 1. Explicit edge cases for all 14 combo types (including 333444555+666!)
const edgeCases = [
  { cards: cs('C3'), expect: ['single'] },
  { cards: cs('JB JR'), expect: ['rocket'] },
  { cards: cs('C3 D3'), expect: ['pair'] },
  { cards: cs('C3 D3 H3'), expect: ['triple'] },
  { cards: cs('C3 D3 H3 S3'), expect: ['bomb'] },
  { cards: cs('C3 D3 H3 C4'), expect: ['triple_one'] },
  { cards: cs('C3 D3 H3 C4 D4'), expect: ['triple_pair'] },
  { cards: cs('C3 D4 H5 S6 C7'), expect: ['straight'] },
  { cards: cs('C10 DJ HQ SK CA'), expect: ['straight'] },
  { cards: cs('C10 DJ HQ SK CA D2'), expect: [] }, // 2 CANNOT be in straight!
  { cards: cs('C3 D3 C4 D4 C5 D5'), expect: ['double_straight'] },
  { cards: cs('C3 D3 H3 C4 D4 H4'), expect: ['plane'] },
  // Crucial duplicate-rank plane boundary: 333444555666 = BOTH plane(4) AND plane_wings_single(3)!
  { cards: cs('C3 D3 H3 C4 D4 H4 C5 D5 H5 C6 D6 H6'), expect: ['plane', 'plane_wings_single'] },
  // Crucial extra quad inside plane wing: 33344445 -> plane_wings_single(k=2, main=4)
  { cards: cs('C3 D3 H3 C4 D4 H4 S4 C5'), expect: ['plane_wings_single'] },
  // Plane with duplicate pair wings: 333444+7777 -> plane_wings_pair(k=2)
  { cards: cs('C3 D3 H3 C4 D4 H4 C7 D7 H7 S7'), expect: ['plane_wings_pair'] },
  // Four with two singles
  { cards: cs('C9 D9 H9 S9 C4 D5'), expect: ['four_two_single'] },
  // Four with two pairs (both 4+2+2 and 4+4!)
  { cards: cs('C9 D9 H9 S9 C4 D4 H5 S5'), expect: ['four_two_pair'] },
  { cards: cs('C9 D9 H9 S9 C4 D4 H4 S4'), expect: ['four_two_pair'] },
  // Invalid combos
  { cards: cs('C3 D3 H3 S3 C4 D4 H4 S4 C5'), expect: [] },
  { cards: cs('CJ DQ HK SA C2'), expect: [] }, // JQKA2 invalid
  { cards: cs('CA C2 C3 C4 C5'), expect: [] }, // A2345 invalid in Dou Dizhu
  { cards: cs('C3 D3 H4 S4 C5 D5'), expect: ['double_straight'] },
  { cards: cs('C3 D3 C4 D4 C5 H5 C6'), expect: [] }
];

for (const tc of edgeCases) {
  const actual = C.classifyAllCombos(tc.cards, C.DEFAULT_RULES);
  const ref = refClassifyAll(tc.cards, C.DEFAULT_RULES);
  assert.equal(sig(actual), sig(ref), `Diff mismatch on ${tc.cards.map(PC.cardCode).join(' ')}`);
  const types = [...new Set(actual.map(x => x.type))];
  for (const exp of tc.expect) assert.ok(types.includes(exp), `Expected ${exp} for ${tc.cards.map(PC.cardCode).join(' ')}`);
  if (tc.expect.length === 0) assert.equal(types.length, 0, `Expected invalid for ${tc.cards.map(PC.cardCode).join(' ')}`);
}

// Specific beat test: 333444555666 MUST beat 333444555+789 (as plane_wings_single seqLen=3, main=6 > main=5!)
const leadPlane = C.classifyCombo(cs('C3 D3 H3 C4 D4 H4 C5 D5 H5 C7 D8 H9'), C.DEFAULT_RULES);
assert.equal(leadPlane.type, 'plane_wings_single');
const matched = C.matchCombo(cs('C3 D3 H3 C4 D4 H4 C5 D5 H5 C6 D6 H6'), leadPlane, C.DEFAULT_RULES);
assert.ok(matched && matched.type === 'plane_wings_single' && matched.mainRank === 3, '333444555+666 must beat 333444555+789!');

// Variant toggle: disabling fourWithTwoPair MUST reject 4+2 pairs
const no42p = Object.assign({}, C.DEFAULT_RULES, { allowFourWithTwoPair: false });
assert.equal(C.classifyAllCombos(cs('C9 D9 H9 S9 C4 D4 H5 S5'), no42p).length, 0);

// 2. Random differential fuzzing: 4,000 random subsets across all rule variants
const rng = C.createRng(20261225);
const ruleVariants = [C.RULE_PRESETS.classic, C.RULE_PRESETS.happy, C.RULE_PRESETS.tournament];
for (let i = 0; i < 4000; i++) {
  const rules = ruleVariants[i % ruleVariants.length];
  const deck = C.shuffleDeck(rng);
  const k = 1 + Math.floor(rng() * 14);
  const cards = deck.slice(0, k);
  assert.equal(sig(C.classifyAllCombos(cards, rules)), sig(refClassifyAll(cards, rules)), `Fuzz mismatch at #${i}`);
}

// 3. Spring, Anti-Spring, Bomb/Rocket multiplier, Cap & Strict Zero-Sum Scoring!
{
  // Spring: Landlord wins, both farmers 0 plays
  let st = C.createRound({
    rules: { bidMode: 'classic', allowDouble: false, capMult: 0, allowFourWithTwo: true, allowFourWithTwoPair: true },
    hands: [cs('JR JB C3'), cs('C4 D4'), cs('C5 D5')],
    bottom: cs('C6 D6 H6'),
    landlord: 0, turn: 0, highestBid: 3, giveBottom: false
  });
  st = C.playCards(st, 0, cs('JR JB')).state; // rocket -> bombCount=1 (x2)
  st = C.playCards(st, 1, []).state;
  st = C.playCards(st, 2, []).state;
  st = C.playCards(st, 0, cs('C3')).state; // landlord out! Spring x2 -> total mult 4 * base 3 = 12 per farmer
  assert.equal(st.phase, 'finished');
  assert.equal(st.roundScore.isSpring, true);
  assert.equal(st.roundScore.isAntiSpring, false);
  assert.deepEqual(st.roundScore.deltas, [24, -12, -12]);
  assert.equal(st.roundScore.deltas[0] + st.roundScore.deltas[1] + st.roundScore.deltas[2], 0);
}
{
  // Anti-Spring via puzzle p08-anti-spring
  let st = C.createPuzzleState('p08-anti-spring', { bidMode: 'classic', allowDouble: false, capMult: 0, allowFourWithTwo: true, allowFourWithTwoPair: true });
  st = C.playCards(st, 0, cs('CA DA HA SA')).state; // bomb x2
  st = C.playCards(st, 1, []).state;
  st = C.playCards(st, 2, []).state;
  st = C.playCards(st, 0, cs('C6 D6 C7 D7 C8 D8')).state; // farmer out, landlord only played once -> Anti-Spring x2
  assert.equal(st.phase, 'finished');
  assert.equal(st.roundScore.isAntiSpring, true);
  assert.equal(st.roundScore.isSpring, false);
  assert.equal(st.roundScore.deltas[0] + st.roundScore.deltas[1] + st.roundScore.deltas[2], 0);
  assert.equal(st.roundScore.deltas[2], -24); // -(3 * 4 * 2) = -24
}
{
  // Cap multiplier check (cap=16) + Doubling zero-sum check (no -0!)
  let st = C.createRound({
    rules: { bidMode: 'grab', allowDouble: true, capMult: 16, allowFourWithTwo: true, allowFourWithTwoPair: true },
    hands: [cs('C3 D3 H3 S3 C4 D4 H4 S4 C5'), cs('C6'), cs('C7')],
    bottom: cs('C8 D8 H8'),
    firstBidder: 0
  });
  st = C.submitBid(st, 0, 1).state; // call
  st = C.submitBid(st, 1, 1).state; // rob 1 (x2)
  st = C.submitBid(st, 2, 1).state; // rob 2 (x4)
  st = C.submitBid(st, 0, 1).state; // re-rob 3 (x8) -> landlord = 0
  assert.equal(st.phase, 'doubling');
  st = C.submitDouble(st, 1, 2).state; // farmer 1 doubles
  st = C.submitDouble(st, 2, 1).state; // farmer 2 no double
  st = C.submitDouble(st, 0, 2).state; // landlord doubles
  assert.equal(st.phase, 'playing');
  st = C.playCards(st, 0, cs('C3 D3 H3 S3')).state; // bomb (raw 16)
  st = C.playCards(st, 1, []).state;
  st = C.playCards(st, 2, []).state;
  st = C.playCards(st, 0, cs('C4 D4 H4 S4')).state; // bomb (raw 32)
  st = C.playCards(st, 1, []).state;
  st = C.playCards(st, 2, []).state;
  // Let's finish cleanly
  st = C.playCards(st, 0, cs('C5')).state;
  st = C.playCards(st, 1, cs('C6')).state;
  assert.equal(st.phase, 'finished');
  const sum = st.roundScore.deltas[0] + st.roundScore.deltas[1] + st.roundScore.deltas[2];
  assert.equal(sum, 0);
  assert.equal(Object.is(st.roundScore.deltas[0], -0), false);
  assert.ok(Math.abs(st.roundScore.deltas[1]) <= 3 * 16, 'Cap 16 must bound farmer delta!');
}

// 4. All 10 puzzles load, have valid hands with unique cards, and valid move logs
assert.equal(C.PUZZLES.length, 10);
for (const pz of C.PUZZLES) {
  const st = C.createPuzzleState(pz.id);
  assert.ok(st && st.phase === 'playing', `Puzzle ${pz.id} must start in playing phase`);
  const all = [...st.hands[0], ...st.hands[1], ...st.hands[2], ...st.bottom];
  assert.equal(new Set(all).size, all.length, `Puzzle ${pz.id} has duplicate cards!`);
  const rec = C.exportRecord(st);
  const imp = C.importRecord(rec);
  assert.equal(imp.ok, true, `Puzzle ${pz.id} record round-trip must succeed!`);
}

// 5. Full random games (1000 games) checking exact card conservation & zero-sum!
for (let g = 0; g < 1000; g++) {
  const rules = ruleVariants[g % ruleVariants.length];
  let st = C.createRound({ rules, roundNum: g + 1, rng });
  while (st.phase === 'bidding') {
    const bids = C.getLegalBids(st);
    const b = bids[Math.floor(rng() * bids.length)];
    const r = C.submitBid(st, st.turn, b);
    assert.equal(r.ok, true);
    if (r.redeal) {
      st = C.createRound({ rules, roundNum: g + 1, firstBidder: (st.firstBidder + 1) % 3, redealCount: st.redealCount + 1, rng });
    } else {
      st = r.state;
    }
  }
  while (st.phase === 'doubling') {
    st = C.submitDouble(st, st.turn, rng() < 0.3 ? 2 : 1).state;
  }
  // Conservation check: 20 + 17 + 17 = 54 unique
  assert.equal(st.hands[st.landlord].length, 20);
  const total54 = [...st.hands[0], ...st.hands[1], ...st.hands[2]];
  assert.equal(total54.length, 54);
  assert.equal(new Set(total54).size, 54);

  let steps = 0;
  while (st.phase === 'playing' && steps++ < 400) {
    const lead = C.currentLeadCombo(st);
    const legal = C.generateLegalPlays(st.hands[st.turn], lead, st.rules);
    const pool = lead ? [{ cards: [] }, ...legal] : legal;
    const pick = pool[Math.floor(rng() * pool.length)];
    const res = C.playCards(st, st.turn, pick.cards);
    assert.equal(res.ok, true, `Illegal generated play: ${res.error}`);
    st = res.state;
    // Check card conservation after every play
    const left = st.hands[0].length + st.hands[1].length + st.hands[2].length;
    const played = st.playedBySeat.reduce((s, arr) => s + arr.reduce((a, b) => a + b.length, 0), 0);
    assert.equal(left + played, 54);
  }
  assert.equal(st.phase, 'finished', `Game ${g} did not finish`);
  const dSum = st.roundScore.deltas[0] + st.roundScore.deltas[1] + st.roundScore.deltas[2];
  assert.equal(dSum, 0, 'Zero-sum violated!');
  for (const d of st.roundScore.deltas) assert.equal(Object.is(d, -0), false, 'Found -0 in score deltas!');
}

console.log('PASS differential: 14 combos + duplicate plane wings + 4000 fuzz + 1000 full games + 10 puzzles + zero-sum OK');
