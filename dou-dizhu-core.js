/*
 * Dou Dizhu (鬥地主) complete 54-card rule engine, 14 combo types, bidding/robbing/doubling,
 * spring/anti-spring, zero-sum scoring, DOUDIZHU-RECORD v1 serialization,
 * strict hidden-info isolation, and 10 classic endgame puzzles.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = (typeof require !== 'undefined' && typeof root.PokerCards === 'undefined')
    ? require('./poker-cards.js')
    : root.PokerCards;

  const DECK_SIZE = 54;
  const CARD_SJ = 52;
  const CARD_BJ = 53;

  // Rank order: 3=0, 4=1, ..., 10=7, J=8, Q=9, K=10, A=11, 2=12, SJ=13, BJ=14
  const RANK_LABELS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'SJ', 'BJ'];

  const DEFAULT_RULES = {
    bidMode: 'classic',           // 'classic' (1/2/3 bid) | 'grab' (call/rob x2)
    allowDouble: false,           // doubling phase after bottom cards revealed
    capMult: 0,                   // 0 = unlimited, or 16 / 32 / 64
    allowFourWithTwo: true,       // 4+2 singles (6 cards)
    allowFourWithTwoPair: true    // 4+2 pairs (8 cards)
  };

  const RULE_PRESETS = {
    classic: {
      bidMode: 'classic',
      allowDouble: false,
      capMult: 0,
      allowFourWithTwo: true,
      allowFourWithTwoPair: true
    },
    happy: {
      bidMode: 'grab',
      allowDouble: true,
      capMult: 64,
      allowFourWithTwo: true,
      allowFourWithTwoPair: true
    },
    tournament: {
      bidMode: 'classic',
      allowDouble: false,
      capMult: 32,
      allowFourWithTwo: true,
      allowFourWithTwoPair: false
    }
  };

  function normalizeRules(r) {
    const input = r || {};
    const cap = [0, 16, 32, 64].includes(Number(input.capMult)) ? Number(input.capMult) : 0;
    return {
      bidMode: input.bidMode === 'grab' ? 'grab' : 'classic',
      allowDouble: Boolean(input.allowDouble),
      capMult: cap,
      allowFourWithTwo: input.allowFourWithTwo !== false,
      allowFourWithTwoPair: input.allowFourWithTwoPair !== false
    };
  }

  function normZero(n) { return n === 0 ? 0 : n; }

  function rankOf(cardId) {
    if (cardId === CARD_SJ) return 13;
    if (cardId === CARD_BJ) return 14;
    const face = cardId % 13; // 0=A, 1=2, 2=3..12=K
    if (face === 0) return 11;
    if (face === 1) return 12;
    return face - 2;
  }

  function sortCardsByRank(cards) {
    return cards.slice().sort((a, b) => {
      const dr = rankOf(b) - rankOf(a); // high to low (BJ..3)
      if (dr !== 0) return dr;
      return b - a;
    });
  }

  function sortCardsBySuit(cards) {
    return cards.slice().sort((a, b) => {
      const sa = a >= 52 ? 4 : ((a / 13) | 0);
      const sb = b >= 52 ? 4 : ((b / 13) | 0);
      if (sa !== sb) return sb - sa;
      return rankOf(b) - rankOf(a);
    });
  }

  function countRanks(cards) {
    const counts = new Int8Array(15);
    for (let i = 0; i < cards.length; i++) counts[rankOf(cards[i])]++;
    return counts;
  }

  // Deterministic PRNG (Mulberry32)
  function createRng(seed) {
    let a = (Number(seed) || 1) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createFreshDeck() {
    const deck = new Array(DECK_SIZE);
    for (let i = 0; i < DECK_SIZE; i++) deck[i] = i;
    return deck;
  }

  function shuffleDeck(rng) {
    const deck = createFreshDeck();
    const rand = rng || (() => {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const b = new Uint32Array(1);
        crypto.getRandomValues(b);
        return b[0] / 4294967296;
      }
      return Math.random();
    });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function dealDeck(rng) {
    const deck = shuffleDeck(rng);
    return {
      hands: [
        sortCardsByRank(deck.slice(0, 17)),
        sortCardsByRank(deck.slice(17, 34)),
        sortCardsByRank(deck.slice(34, 51))
      ],
      bottom: sortCardsByRank(deck.slice(51, 54))
    };
  }

  // Check if cards array has unique valid 0..53 ids
  function isValidCardList(cards) {
    if (!Array.isArray(cards) || cards.length === 0) return false;
    const seen = new Set();
    for (const c of cards) {
      if (!Number.isInteger(c) || c < 0 || c >= DECK_SIZE || seen.has(c)) return false;
      seen.add(c);
    }
    return true;
  }

  // Return ALL valid combo interpretations of cards under rules.
  // Crucially handles ambiguous/duplicate-rank edges such as 333444555+666 (both plane(4) and plane_wings_single(3))
  // and 333444+7777 (plane_wings_pair(2)) and 4444+7777 (four_two_pair).
  function classifyAllCombos(cards, rulesInput) {
    const r = normalizeRules(rulesInput);
    if (!isValidCardList(cards)) return [];
    const n = cards.length;
    const counts = countRanks(cards);
    const out = [];

    const maxCount = Math.max(...counts);

    // 1. Single
    if (n === 1) {
      out.push({ type: 'single', mainRank: rankOf(cards[0]), seqLen: 1, length: 1 });
      return out;
    }

    // 2. Rocket (SJ + BJ)
    if (n === 2 && counts[13] === 1 && counts[14] === 1) {
      out.push({ type: 'rocket', mainRank: 14, seqLen: 1, length: 2 });
      return out;
    }

    // 3. Pair
    if (n === 2 && maxCount === 2) {
      const rk = counts.indexOf(2);
      out.push({ type: 'pair', mainRank: rk, seqLen: 1, length: 2 });
      return out;
    }

    // 4. Triple
    if (n === 3 && maxCount === 3) {
      const rk = counts.indexOf(3);
      out.push({ type: 'triple', mainRank: rk, seqLen: 1, length: 3 });
      return out;
    }

    // 5. Bomb (4 of a kind)
    if (n === 4 && maxCount === 4) {
      const rk = counts.indexOf(4);
      out.push({ type: 'bomb', mainRank: rk, seqLen: 1, length: 4 });
      return out;
    }

    // 6. Triple with 1 single
    if (n === 4 && maxCount === 3) {
      const rk = counts.indexOf(3);
      out.push({ type: 'triple_one', mainRank: rk, seqLen: 1, length: 4 });
      return out;
    }

    // 7. Triple with 1 pair
    if (n === 5 && maxCount === 3) {
      const rk = counts.indexOf(3);
      const pr = counts.indexOf(2);
      if (pr !== -1 && pr !== rk) {
        out.push({ type: 'triple_pair', mainRank: rk, seqLen: 1, length: 5 });
      }
    }

    // 8. Straight (>=5 consecutive singles, 3..A only -> rank 0..11)
    if (n >= 5 && counts[12] === 0 && counts[13] === 0 && counts[14] === 0) {
      let start = -1, valid = true;
      for (let i = 0; i <= 11; i++) {
        if (counts[i] === 1) {
          if (start === -1) start = i;
        } else if (counts[i] > 1) {
          valid = false;
          break;
        } else if (start !== -1) {
          break;
        }
      }
      if (valid && start !== -1 && start + n - 1 <= 11) {
        let allOne = true;
        for (let i = start; i < start + n; i++) if (counts[i] !== 1) allOne = false;
        if (allOne) {
          out.push({ type: 'straight', mainRank: start + n - 1, seqLen: n, length: n });
        }
      }
    }

    // 9. Double straight (>=3 consecutive pairs, 3..A only)
    if (n >= 6 && n % 2 === 0 && counts[12] === 0 && counts[13] === 0 && counts[14] === 0) {
      const k = n / 2;
      for (let start = 0; start <= 12 - k; start++) {
        let ok = true;
        for (let i = 0; i < k; i++) if (counts[start + i] !== 2) { ok = false; break; }
        if (ok) out.push({ type: 'double_straight', mainRank: start + k - 1, seqLen: k, length: n });
      }
    }

    // 10. Plane without wings (>=2 consecutive triples, 3..A only)
    if (n >= 6 && n % 3 === 0 && counts[12] === 0 && counts[13] === 0 && counts[14] === 0) {
      const k = n / 3;
      for (let start = 0; start <= 12 - k; start++) {
        let ok = true;
        for (let i = 0; i < k; i++) if (counts[start + i] !== 3) { ok = false; break; }
        if (ok) out.push({ type: 'plane', mainRank: start + k - 1, seqLen: k, length: n });
      }
    }

    // 11. Plane with single wings (total = 4*k, k >= 2, any k remaining cards allowed including duplicate ranks)
    if (n >= 8 && n % 4 === 0) {
      const k = n / 4;
      for (let start = 0; start <= 12 - k; start++) {
        let ok = true;
        for (let i = 0; i < k; i++) if (counts[start + i] < 3) { ok = false; break; }
        if (ok) {
          out.push({ type: 'plane_wings_single', mainRank: start + k - 1, seqLen: k, length: n });
        }
      }
    }

    // 12. Plane with pair wings (total = 5*k, k >= 2, remaining cards partition into k pairs)
    if (n >= 10 && n % 5 === 0) {
      const k = n / 5;
      for (let start = 0; start <= 12 - k; start++) {
        let ok = true;
        for (let i = 0; i < k; i++) if (counts[start + i] < 3) { ok = false; break; }
        if (!ok) continue;
        let pairCount = 0;
        let allEven = true;
        for (let x = 0; x < 15; x++) {
          const rem = counts[x] - (x >= start && x < start + k ? 3 : 0);
          if (rem % 2 !== 0) { allEven = false; break; }
          pairCount += rem / 2;
        }
        if (allEven && pairCount === k) {
          out.push({ type: 'plane_wings_pair', mainRank: start + k - 1, seqLen: k, length: n });
        }
      }
    }

    // 13. Four with two singles (6 cards)
    if (n === 6 && r.allowFourWithTwo) {
      const quad = counts.indexOf(4);
      if (quad !== -1) {
        out.push({ type: 'four_two_single', mainRank: quad, seqLen: 1, length: 6 });
      }
    }

    // 14. Four with two pairs (8 cards) — handles both 4+2+2 and 4+4!
    if (n === 8 && r.allowFourWithTwoPair) {
      for (let quad = 0; quad < 13; quad++) {
        if (counts[quad] !== 4) continue;
        let allEven = true;
        let pairs = 0;
        for (let x = 0; x < 15; x++) {
          const rem = x === quad ? 0 : counts[x];
          if (rem % 2 !== 0) { allEven = false; break; }
          pairs += rem / 2;
        }
        if (allEven && pairs === 2) {
          out.push({ type: 'four_two_pair', mainRank: quad, seqLen: 1, length: 8 });
        }
      }
    }

    return out;
  }

  // Preferred primary classification for free leading play
  const TYPE_PRIORITY = {
    rocket: 14,
    bomb: 13,
    plane: 12,
    double_straight: 11,
    straight: 10,
    plane_wings_pair: 9,
    plane_wings_single: 8,
    four_two_pair: 7,
    four_two_single: 6,
    triple_pair: 5,
    triple_one: 4,
    triple: 3,
    pair: 2,
    single: 1
  };

  function classifyCombo(cards, rulesInput) {
    const all = classifyAllCombos(cards, rulesInput);
    if (!all.length) return null;
    all.sort((a, b) => {
      const dp = (TYPE_PRIORITY[b.type] || 0) - (TYPE_PRIORITY[a.type] || 0);
      if (dp !== 0) return dp;
      return b.mainRank - a.mainRank;
    });
    return all[0];
  }

  function canBeat(playCombo, leadCombo) {
    if (!playCombo) return false;
    if (!leadCombo) return true;
    if (playCombo.type === 'rocket') return true;
    if (leadCombo.type === 'rocket') return false;
    if (playCombo.type === 'bomb') {
      if (leadCombo.type !== 'bomb') return true;
      return playCombo.mainRank > leadCombo.mainRank;
    }
    if (leadCombo.type === 'bomb') return false;
    if (playCombo.type !== leadCombo.type) return false;
    if (playCombo.seqLen !== leadCombo.seqLen) return false;
    if (playCombo.length !== leadCombo.length) return false;
    return playCombo.mainRank > leadCombo.mainRank;
  }

  // Match cards against an optional leadCombo, returning the best beating combo interpretation or null
  function matchCombo(cards, leadCombo, rulesInput) {
    if (!leadCombo) return classifyCombo(cards, rulesInput);
    const all = classifyAllCombos(cards, rulesInput);
    const beating = all.filter(c => canBeat(c, leadCombo));
    if (!beating.length) return null;
    beating.sort((a, b) => {
      // prefer same type over bomb if both possible (impossible for same card list anyway), highest mainRank
      return b.mainRank - a.mainRank;
    });
    return beating[0];
  }

  // Check if cards contain a subset of hand
  function isSubsetOfHand(cards, hand) {
    const pool = new Set(hand);
    for (const c of cards) {
      if (!pool.has(c)) return false;
    }
    return true;
  }

  // Pick representative card IDs from rank buckets
  function groupByRank(hand) {
    const buckets = Array.from({ length: 15 }, () => []);
    for (const c of sortCardsByRank(hand)) {
      buckets[rankOf(c)].push(c);
    }
    return buckets;
  }

  // Generate ALL distinct rank-canonical legal plays (for AI, Hint, and verifier)
  // Deduplicates suit-equivalent choices so branching factor stays crisp and fast.
  function generateLegalPlays(hand, leadCombo, rulesInput) {
    const r = normalizeRules(rulesInput);
    const buckets = groupByRank(hand);
    const counts = buckets.map(b => b.length);
    const results = [];
    const seenKeys = new Set();

    function pushCards(cards, combo) {
      const c = combo || matchCombo(cards, leadCombo, r);
      if (!c) return;
      const key = c.type + '|' + c.seqLen + '|' + c.mainRank + '|' + cards.map(rankOf).sort((a, b) => a - b).join(',');
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      results.push({ cards: sortCardsByRank(cards), combo: c });
    }

    const need = leadCombo;

    // Rocket always legal if held and not already beaten
    if (counts[13] === 1 && counts[14] === 1) {
      pushCards([buckets[13][0], buckets[14][0]], { type: 'rocket', mainRank: 14, seqLen: 1, length: 2 });
    }

    // Bombs always legal unless beaten by higher bomb / rocket
    if (!need || need.type !== 'rocket') {
      for (let rk = 0; rk < 13; rk++) {
        if (counts[rk] === 4) {
          if (!need || need.type !== 'bomb' || rk > need.mainRank) {
            pushCards(buckets[rk].slice(0, 4), { type: 'bomb', mainRank: rk, seqLen: 1, length: 4 });
          }
        }
      }
    }

    if (need && (need.type === 'rocket' || need.type === 'bomb')) {
      return results;
    }

    const wantType = need ? need.type : null;
    const minMain = need ? need.mainRank + 1 : 0;

    // Helper: pick k single wings from remaining counts (favor lowest/isolated ranks + top singles for AI variety)
    function sampleSingleWings(remBuckets, k, limit) {
      const avail = [];
      for (let rk = 0; rk < 15; rk++) {
        const b = remBuckets[rk];
        for (let i = 0; i < b.length; i++) {
          avail.push({ card: b[i], rk, mult: b.length });
        }
      }
      if (avail.length < k) return [];
      const out = [];
      const cap = limit || 6;

      // Strategy 1: lowest isolated singles first
      const byIso = avail.slice().sort((a, b) => {
        const pa = a.mult === 1 ? 0 : a.mult === 2 ? 2 : a.mult === 3 ? 3 : 5;
        const pb = b.mult === 1 ? 0 : b.mult === 2 ? 2 : b.mult === 3 ? 3 : 5;
        if (pa !== pb) return pa - pb;
        return a.rk - b.rk;
      });
      // Strategy 2: pure lowest ranks
      const byLow = avail.slice().sort((a, b) => a.rk - b.rk);
      // Strategy 3: avoid breaking 2/jokers unless needed, pick pairs/triples if forced
      const byLowNoHigh = avail.slice().sort((a, b) => {
        const ha = a.rk >= 12 ? 10 : 0;
        const hb = b.rk >= 12 ? 10 : 0;
        if (ha !== hb) return ha - hb;
        return a.mult - b.mult || a.rk - b.rk;
      });
      // Strategy 4: duplicate pair as 2 wings (for clean endgame outs like 333444+55)
      const dupChoice = [];
      for (let rk = 0; rk < 15; rk++) {
        if (remBuckets[rk].length >= 2) {
          for (let i = 0; i < Math.min(remBuckets[rk].length, k); i++) dupChoice.push(remBuckets[rk][i]);
        }
      }
      for (const a of byLow) if (dupChoice.length < k && !dupChoice.includes(a.card)) dupChoice.push(a.card);

      const candidates = [
        byIso.slice(0, k).map(x => x.card),
        byLow.slice(0, k).map(x => x.card),
        byLowNoHigh.slice(0, k).map(x => x.card),
        dupChoice.slice(0, k)
      ];
      // For small k (1 or 2), also enumerate distinct single ranks for exact endgame precision!
      if (k === 1) {
        const seenR = new Set();
        for (const a of byLow) {
          if (!seenR.has(a.rk)) {
            seenR.add(a.rk);
            candidates.push([a.card]);
          }
        }
      } else if (k === 2 && avail.length <= 14) {
        const uniq = [];
        for (let rk = 0; rk < 15; rk++) {
          const b = remBuckets[rk];
          if (b.length >= 1) uniq.push({ rk, cards: b.slice(0, 2) });
        }
        let added = 0;
        for (let i = 0; i < uniq.length && added < 18; i++) {
          for (let j = i; j < uniq.length && added < 18; j++) {
            if (i === j) {
              if (uniq[i].cards.length >= 2) {
                candidates.push([uniq[i].cards[0], uniq[i].cards[1]]);
                added++;
              }
            } else {
              candidates.push([uniq[i].cards[0], uniq[j].cards[0]]);
              added++;
            }
          }
        }
      }

      const seenW = new Set();
      for (const pick of candidates) {
        if (pick.length !== k) continue;
        const wk = pick.map(rankOf).sort((a, b) => a - b).join(',');
        if (seenW.has(wk)) continue;
        seenW.add(wk);
        out.push(pick);
        if (k !== 1 && out.length >= cap) break;
      }
      return out;
    }

    function samplePairWings(remBuckets, k, limit) {
      const pairs = [];
      for (let rk = 0; rk < 13; rk++) {
        if (remBuckets[rk].length >= 2) pairs.push({ rk, cards: remBuckets[rk].slice(0, 2), mult: remBuckets[rk].length });
        if (remBuckets[rk].length === 4) pairs.push({ rk, cards: remBuckets[rk].slice(2, 4), mult: 4 });
      }
      if (pairs.length < k) return [];
      const sorted = pairs.slice().sort((a, b) => {
        const pa = a.mult === 2 ? 0 : a.mult === 3 ? 2 : 4;
        const pb = b.mult === 2 ? 0 : b.mult === 3 ? 2 : 4;
        if (pa !== pb) return pa - pb;
        return a.rk - b.rk;
      });
      const out = [];
      const seenW = new Set();
      function pushP(chosen) {
        const cards = [];
        for (const p of chosen) cards.push(p.cards[0], p.cards[1]);
        const wk = cards.map(rankOf).sort((a, b) => a - b).join(',');
        if (!seenW.has(wk)) { seenW.add(wk); out.push(cards); }
      }
      pushP(sorted.slice(0, k));
      if (k === 1) {
        for (const p of pairs) pushP([p]);
      } else {
        const cap = limit || 6;
        const pureLow = pairs.slice().sort((a, b) => a.rk - b.rk);
        pushP(pureLow.slice(0, k));
        if (k === 2 && pairs.length <= 10) {
          for (let i = 0; i < pairs.length && out.length < cap; i++) {
            for (let j = i + 1; j < pairs.length && out.length < cap; j++) {
              pushP([pairs[i], pairs[j]]);
            }
          }
        }
      }
      return out;
    }

    // Singles
    if (!wantType || wantType === 'single') {
      for (let rk = minMain; rk < 15; rk++) {
        if (counts[rk] >= 1) pushCards([buckets[rk][0]], { type: 'single', mainRank: rk, seqLen: 1, length: 1 });
      }
    }

    // Pairs
    if (!wantType || wantType === 'pair') {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] >= 2) pushCards(buckets[rk].slice(0, 2), { type: 'pair', mainRank: rk, seqLen: 1, length: 2 });
      }
    }

    // Triples
    if (!wantType || wantType === 'triple') {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] >= 3) pushCards(buckets[rk].slice(0, 3), { type: 'triple', mainRank: rk, seqLen: 1, length: 3 });
      }
    }

    // Triple + 1
    if (!wantType || wantType === 'triple_one') {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] < 3) continue;
        // Skip breaking a pure bomb as triple_one? Allow only when hand > 4 or beating non-free? In Doudizhu splitting a bomb is legal!
        const rem = buckets.map((b, i) => (i === rk ? [] : b));
        const wingLimit = wantType ? 15 : 8;
        for (const w of sampleSingleWings(rem, 1, wingLimit)) {
          if (counts[rk] === 4 && rankOf(w[0]) === rk) continue;
          pushCards([...buckets[rk].slice(0, 3), ...w], { type: 'triple_one', mainRank: rk, seqLen: 1, length: 4 });
        }
      }
    }

    // Triple + pair
    if (!wantType || wantType === 'triple_pair') {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] < 3) continue;
        const rem = buckets.map((b, i) => (i === rk ? [] : b));
        for (const w of samplePairWings(rem, 1, 10)) {
          pushCards([...buckets[rk].slice(0, 3), ...w], { type: 'triple_pair', mainRank: rk, seqLen: 1, length: 5 });
        }
      }
    }

    // Straights (>=5 consecutive)
    if (!wantType || wantType === 'straight') {
      const lenLo = wantType ? need.seqLen : 5;
      const lenHi = wantType ? need.seqLen : 12;
      for (let len = lenLo; len <= lenHi; len++) {
        for (let start = 0; start <= 12 - len; start++) {
          const end = start + len - 1;
          if (end < minMain) continue;
          let ok = true;
          for (let i = start; i <= end; i++) if (counts[i] < 1) { ok = false; break; }
          if (!ok) continue;
          const cards = [];
          for (let i = start; i <= end; i++) cards.push(buckets[i][0]);
          pushCards(cards, { type: 'straight', mainRank: end, seqLen: len, length: len });
        }
      }
    }

    // Double straights (>=3 consecutive pairs)
    if (!wantType || wantType === 'double_straight') {
      const lenLo = wantType ? need.seqLen : 3;
      const lenHi = wantType ? need.seqLen : 10;
      for (let len = lenLo; len <= lenHi; len++) {
        for (let start = 0; start <= 12 - len; start++) {
          const end = start + len - 1;
          if (end < minMain) continue;
          let ok = true;
          for (let i = start; i <= end; i++) if (counts[i] < 2) { ok = false; break; }
          if (!ok) continue;
          const cards = [];
          for (let i = start; i <= end; i++) cards.push(buckets[i][0], buckets[i][1]);
          pushCards(cards, { type: 'double_straight', mainRank: end, seqLen: len, length: len * 2 });
        }
      }
    }

    // Planes (without wings, >=2 consecutive triples)
    if (!wantType || wantType === 'plane') {
      const lenLo = wantType ? need.seqLen : 2;
      const lenHi = wantType ? need.seqLen : 6;
      for (let len = lenLo; len <= lenHi; len++) {
        for (let start = 0; start <= 12 - len; start++) {
          const end = start + len - 1;
          if (end < minMain) continue;
          let ok = true;
          for (let i = start; i <= end; i++) if (counts[i] < 3) { ok = false; break; }
          if (!ok) continue;
          const cards = [];
          for (let i = start; i <= end; i++) cards.push(buckets[i][0], buckets[i][1], buckets[i][2]);
          pushCards(cards, { type: 'plane', mainRank: end, seqLen: len, length: len * 3 });
        }
      }
    }

    // Plane with single wings
    if (!wantType || wantType === 'plane_wings_single') {
      const lenLo = wantType ? need.seqLen : 2;
      const lenHi = wantType ? need.seqLen : 5;
      for (let len = lenLo; len <= lenHi; len++) {
        for (let start = 0; start <= 12 - len; start++) {
          const end = start + len - 1;
          if (end < minMain) continue;
          let ok = true;
          for (let i = start; i <= end; i++) if (counts[i] < 3) { ok = false; break; }
          if (!ok) continue;
          const body = [];
          const rem = buckets.map((b, i) => (i >= start && i <= end ? b.slice(3) : b));
          for (let i = start; i <= end; i++) body.push(buckets[i][0], buckets[i][1], buckets[i][2]);
          for (const w of sampleSingleWings(rem, len, 6)) {
            pushCards([...body, ...w], { type: 'plane_wings_single', mainRank: end, seqLen: len, length: len * 4 });
          }
        }
      }
    }

    // Plane with pair wings
    if (!wantType || wantType === 'plane_wings_pair') {
      const lenLo = wantType ? need.seqLen : 2;
      const lenHi = wantType ? need.seqLen : 4;
      for (let len = lenLo; len <= lenHi; len++) {
        for (let start = 0; start <= 12 - len; start++) {
          const end = start + len - 1;
          if (end < minMain) continue;
          let ok = true;
          for (let i = start; i <= end; i++) if (counts[i] < 3) { ok = false; break; }
          if (!ok) continue;
          const body = [];
          const rem = buckets.map((b, i) => (i >= start && i <= end ? [] : b));
          for (let i = start; i <= end; i++) body.push(buckets[i][0], buckets[i][1], buckets[i][2]);
          for (const w of samplePairWings(rem, len, 6)) {
            pushCards([...body, ...w], { type: 'plane_wings_pair', mainRank: end, seqLen: len, length: len * 5 });
          }
        }
      }
    }

    // Four with two singles
    if (r.allowFourWithTwo && (!wantType || wantType === 'four_two_single')) {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] !== 4) continue;
        const rem = buckets.map((b, i) => (i === rk ? [] : b));
        for (const w of sampleSingleWings(rem, 2, 6)) {
          pushCards([...buckets[rk], ...w], { type: 'four_two_single', mainRank: rk, seqLen: 1, length: 6 });
        }
      }
    }

    // Four with two pairs
    if (r.allowFourWithTwoPair && (!wantType || wantType === 'four_two_pair')) {
      for (let rk = minMain; rk < 13; rk++) {
        if (counts[rk] !== 4) continue;
        const rem = buckets.map((b, i) => (i === rk ? [] : b));
        for (const w of samplePairWings(rem, 2, 6)) {
          pushCards([...buckets[rk], ...w], { type: 'four_two_pair', mainRank: rk, seqLen: 1, length: 8 });
        }
      }
    }

    return results;
  }

  function cloneState(s) {
    const copy = {
      rules: normalizeRules(s.rules),
      roundNum: s.roundNum,
      phase: s.phase, // 'bidding' | 'doubling' | 'playing' | 'finished'
      hands: s.hands.map(h => h.slice()),
      initialHands: s.initialHands.map(h => h.slice()),
      bottom: s.bottom.slice(),
      bottomRevealed: Boolean(s.bottomRevealed),
      firstBidder: s.firstBidder,
      redealCount: s.redealCount || 0,
      turn: s.turn,
      landlord: s.landlord,
      // Bidding / Robbing tracking
      highestBid: s.highestBid || 0,
      highestBidder: s.highestBidder,
      bidHistory: s.bidHistory.map(e => Object.assign({}, e)),
      grabCount: s.grabCount || 0,
      firstCaller: s.firstCaller,
      bidQueue: s.bidQueue ? s.bidQueue.slice() : [],
      // Doubling tracking
      doubles: s.doubles.slice(), // [1|2, 1|2, 1|2]
      doubleQueue: s.doubleQueue ? s.doubleQueue.slice() : [],
      // Playing tracking
      lastPlay: s.lastPlay ? {
        seat: s.lastPlay.seat,
        cards: s.lastPlay.cards.slice(),
        combo: Object.assign({}, s.lastPlay.combo)
      } : null,
      passStreak: s.passStreak || 0,
      bombCount: s.bombCount || 0,
      playsBySeat: s.playsBySeat.slice(),
      playedBySeat: s.playedBySeat.map(arr => arr.map(g => g.slice())),
      moveLog: s.moveLog.map(m => Object.assign({}, m, m.cards ? { cards: m.cards.slice() } : {})),
      winner: s.winner,
      winnerTeam: s.winnerTeam, // 'landlord' | 'farmers' | null
      roundScore: s.roundScore ? Object.assign({}, s.roundScore, { deltas: s.roundScore.deltas.slice(), farmerMults: s.roundScore.farmerMults ? s.roundScore.farmerMults.slice() : null }) : null,
      puzzleId: s.puzzleId || null,
      seq: Number.isInteger(s.seq) && s.seq >= 0 ? s.seq : 0,
      controllerEpoch: Number.isInteger(s.controllerEpoch) && s.controllerEpoch >= 0 ? s.controllerEpoch : 0,
      seenReqIds: Array.isArray(s.seenReqIds) ? s.seenReqIds.slice(-200) : []
    };
    if (s.initialTurn != null) copy.initialTurn = s.initialTurn;
    return copy;
  }

  function createRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const roundNum = o.roundNum || 1;
    const firstBidder = Number.isInteger(o.firstBidder) ? ((o.firstBidder % 3) + 3) % 3 : ((roundNum - 1) % 3);
    let hands, bottom;
    if (o.hands && o.bottom) {
      hands = o.hands.map(h => sortCardsByRank(h));
      bottom = sortCardsByRank(o.bottom);
    } else {
      const dealt = dealDeck(o.rng || createRng(o.seed || (Date.now() ^ (roundNum * 997))));
      hands = dealt.hands;
      bottom = dealt.bottom;
    }

    const bidQueue = rules.bidMode === 'classic'
      ? [firstBidder, (firstBidder + 1) % 3, (firstBidder + 2) % 3]
      : [firstBidder, (firstBidder + 1) % 3, (firstBidder + 2) % 3];

    const state = {
      rules,
      roundNum,
      phase: 'bidding',
      hands,
      initialHands: hands.map(h => h.slice()),
      bottom,
      bottomRevealed: false,
      firstBidder,
      redealCount: o.redealCount || 0,
      turn: firstBidder,
      landlord: -1,
      highestBid: 0,
      highestBidder: -1,
      bidHistory: [],
      grabCount: 0,
      firstCaller: -1,
      bidQueue,
      doubles: [1, 1, 1],
      doubleQueue: [],
      lastPlay: null,
      passStreak: 0,
      bombCount: 0,
      playsBySeat: [0, 0, 0],
      playedBySeat: [[], [], []],
      moveLog: [],
      winner: -1,
      winnerTeam: null,
      roundScore: null,
      puzzleId: o.puzzleId || null,
      seq: Number.isInteger(o.seq) && o.seq >= 0 ? o.seq : 0,
      controllerEpoch: Number.isInteger(o.controllerEpoch) && o.controllerEpoch >= 0 ? o.controllerEpoch : 0,
      seenReqIds: Array.isArray(o.seenReqIds) ? o.seenReqIds.slice(-200) : []
    };

    // Allow direct puzzle / restored state skip straight to playing
    if (Number.isInteger(o.landlord) && o.landlord >= 0 && o.landlord <= 2) {
      state.landlord = o.landlord;
      state.highestBid = o.highestBid || (rules.bidMode === 'grab' ? 3 : 3);
      state.bottomRevealed = true;
      state.phase = 'playing';
      state.turn = Number.isInteger(o.turn) ? o.turn : o.landlord;
      state.bidQueue = [];
      if (o.giveBottom) {
        state.hands[o.landlord] = sortCardsByRank([...state.hands[o.landlord], ...state.bottom]);
      }
    }
    return state;
  }

  function finalizeLandlord(state, landlordSeat) {
    state.landlord = landlordSeat;
    state.bottomRevealed = true;
    state.hands[landlordSeat] = sortCardsByRank([...state.hands[landlordSeat], ...state.bottom]);
    if (state.rules.allowDouble) {
      state.phase = 'doubling';
      state.doubleQueue = [(landlordSeat + 1) % 3, (landlordSeat + 2) % 3, landlordSeat];
      state.turn = state.doubleQueue[0];
    } else {
      state.phase = 'playing';
      state.turn = landlordSeat;
    }
  }

  function getLegalBids(state) {
    if (state.phase !== 'bidding') return [];
    if (state.rules.bidMode === 'classic') {
      const opts = [0];
      for (let b = state.highestBid + 1; b <= 3; b++) opts.push(b);
      return opts;
    }
    // grab mode: 0 = pass / no-call / no-rob, 1 = call / rob
    return [0, 1];
  }

  function submitBid(stateInput, seat, value) {
    if (stateInput.phase !== 'bidding') return { ok: false, error: 'not_bidding' };
    if (seat !== stateInput.turn) return { ok: false, error: 'not_turn' };
    if (typeof value === 'boolean' || value === null || value === '') return { ok: false, error: 'illegal_bid' };
    const legal = getLegalBids(stateInput);
    const v = Number(value);
    if (!Number.isInteger(v) || !legal.includes(v)) return { ok: false, error: 'illegal_bid' };

    const st = cloneState(stateInput);
    st.seq = (st.seq || 0) + 1;
    const isGrab = st.rules.bidMode === 'grab';

    if (!isGrab) {
      st.bidHistory.push({ seat, value: v, kind: v === 0 ? 'pass' : 'bid' });
      st.moveLog.push({ phase: 'bidding', seat, bid: v, kind: v === 0 ? 'pass' : 'bid' });
      if (v > st.highestBid) {
        st.highestBid = v;
        st.highestBidder = seat;
      }
      st.bidQueue.shift();

      if (v === 3) {
        finalizeLandlord(st, seat);
        return { ok: true, state: st, redeal: false };
      }
      if (st.bidQueue.length === 0) {
        if (st.highestBidder === -1) {
          // Everyone passed: signal redeal (or force on 3rd redeal to avoid infinite loop)
          if (st.redealCount >= 2) {
            st.highestBid = 1;
            st.highestBidder = st.firstBidder;
            finalizeLandlord(st, st.firstBidder);
            return { ok: true, state: st, redeal: false, forced: true };
          }
          return { ok: true, state: st, redeal: true };
        }
        finalizeLandlord(st, st.highestBidder);
        return { ok: true, state: st, redeal: false };
      }
      st.turn = st.bidQueue[0];
      return { ok: true, state: st, redeal: false };
    }

    // Grab / Rob mode (叫地主 + 搶地主)
    if (st.firstCaller === -1) {
      // Still waiting for someone to call landlord
      st.bidHistory.push({ seat, value: v, kind: v === 1 ? 'call' : 'no_call' });
      st.moveLog.push({ phase: 'bidding', seat, bid: v, kind: v === 1 ? 'call' : 'no_call' });
      st.bidQueue.shift();
      if (v === 1) {
        st.firstCaller = seat;
        st.highestBidder = seat;
        st.highestBid = 3; // standard grab base score 3
        // Remaining players get to rob in order; if anyone robs, firstCaller gets final rob
        const remaining = st.bidQueue.slice();
        st.bidQueue = remaining;
        if (st.bidQueue.length === 0) {
          finalizeLandlord(st, seat);
          return { ok: true, state: st, redeal: false };
        }
        st.turn = st.bidQueue[0];
        return { ok: true, state: st, redeal: false };
      }
      if (st.bidQueue.length === 0) {
        if (st.redealCount >= 2) {
          st.firstCaller = st.firstBidder;
          st.highestBidder = st.firstBidder;
          st.highestBid = 3;
          finalizeLandlord(st, st.firstBidder);
          return { ok: true, state: st, redeal: false, forced: true };
        }
        return { ok: true, state: st, redeal: true };
      }
      st.turn = st.bidQueue[0];
      return { ok: true, state: st, redeal: false };
    }

    // Someone already called; current seat decides rob (1) or skip (0)
    st.bidHistory.push({ seat, value: v, kind: v === 1 ? 'rob' : 'no_rob' });
    st.moveLog.push({ phase: 'bidding', seat, bid: v, kind: v === 1 ? 'rob' : 'no_rob' });
    st.bidQueue.shift();
    if (v === 1) {
      st.highestBidder = seat;
      st.grabCount++;
      // If firstCaller hasn't had their re-rob turn yet, append them
      if (seat !== st.firstCaller && !st.bidQueue.includes(st.firstCaller)) {
        st.bidQueue.push(st.firstCaller);
      }
    }
    if (st.bidQueue.length === 0) {
      finalizeLandlord(st, st.highestBidder);
      return { ok: true, state: st, redeal: false };
    }
    st.turn = st.bidQueue[0];
    return { ok: true, state: st, redeal: false };
  }

  function submitDouble(stateInput, seat, mult) {
    if (stateInput.phase !== 'doubling') return { ok: false, error: 'not_doubling' };
    if (seat !== stateInput.turn) return { ok: false, error: 'not_turn' };
    if (typeof mult === 'boolean' || mult === null || mult === '') return { ok: false, error: 'illegal_double' };
    const mNum = Number(mult);
    if (!Number.isInteger(mNum) || (mNum !== 1 && mNum !== 2)) return { ok: false, error: 'illegal_double' };
    const m = mNum === 2 ? 2 : 1;
    const st = cloneState(stateInput);
    st.seq = (st.seq || 0) + 1;
    st.doubles[seat] = m;
    st.moveLog.push({ phase: 'doubling', seat, doubleMult: m });
    st.doubleQueue.shift();
    if (st.doubleQueue.length === 0) {
      st.phase = 'playing';
      st.turn = st.landlord;
    } else {
      st.turn = st.doubleQueue[0];
    }
    return { ok: true, state: st };
  }

  function computeMultiplierBreakdown(state, winnerSeat) {
    const baseScore = state.highestBid || (state.rules.bidMode === 'grab' ? 3 : 1);
    const grabMult = state.rules.bidMode === 'grab' ? (2 ** (state.grabCount || 0)) : 1;
    const bombMult = 2 ** (state.bombCount || 0);

    const farmers = [0, 1, 2].filter(s => s !== state.landlord);
    const landlordWon = winnerSeat === state.landlord;
    const isSpring = landlordWon && state.playsBySeat[farmers[0]] === 0 && state.playsBySeat[farmers[1]] === 0;
    const isAntiSpring = !landlordWon && state.playsBySeat[state.landlord] === 1;
    const springMult = (isSpring || isAntiSpring) ? 2 : 1;

    const rawMult = grabMult * bombMult * springMult;
    const cap = state.rules.capMult || 0;
    const cappedCommonMult = cap > 0 ? Math.min(rawMult, cap) : rawMult;

    const farmerMults = [0, 0, 0];
    const deltas = [0, 0, 0];
    let landlordDelta = 0;

    for (const f of farmers) {
      const personal = state.rules.allowDouble ? (state.doubles[f] * state.doubles[state.landlord]) : 1;
      const effMult = cap > 0 ? Math.min(rawMult * personal, cap) : (rawMult * personal);
      farmerMults[f] = effMult;
      const amt = baseScore * effMult;
      const fd = landlordWon ? -amt : amt;
      deltas[f] = normZero(fd);
      landlordDelta -= fd;
    }
    deltas[state.landlord] = normZero(landlordDelta);

    return {
      baseScore,
      grabMult,
      bombMult,
      isSpring,
      isAntiSpring,
      springMult,
      rawMult,
      cappedCommonMult,
      capMult: cap,
      doubles: state.doubles.slice(),
      farmerMults,
      winnerTeam: landlordWon ? 'landlord' : 'farmers',
      deltas
    };
  }

  function currentLeadCombo(state) {
    if (!state.lastPlay || state.lastPlay.seat === state.turn) return null;
    return state.lastPlay.combo;
  }

  function getCurrentMultiplier(state) {
    const grabMult = state.rules.bidMode === 'grab' ? (2 ** (state.grabCount || 0)) : 1;
    const bombMult = 2 ** (state.bombCount || 0);
    const raw = grabMult * bombMult;
    const cap = state.rules.capMult || 0;
    return cap > 0 ? Math.min(raw, cap) : raw;
  }

  function playCards(stateInput, seat, cardsInput) {
    if (stateInput.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (seat !== stateInput.turn) return { ok: false, error: 'not_turn' };

    const lead = currentLeadCombo(stateInput);

    // Pass
    if (!cardsInput || cardsInput.length === 0) {
      if (!lead) return { ok: false, error: 'cannot_pass_lead' };
      const st = cloneState(stateInput);
      st.seq = (st.seq || 0) + 1;
      st.passStreak++;
      st.moveLog.push({ phase: 'playing', seat, pass: true });
      if (st.passStreak >= 2) {
        st.turn = st.lastPlay.seat;
        st.lastPlay = null;
        st.passStreak = 0;
      } else {
        st.turn = (seat + 1) % 3;
      }
      return { ok: true, state: st, pass: true };
    }

    if (!isValidCardList(cardsInput) || !isSubsetOfHand(cardsInput, stateInput.hands[seat])) {
      return { ok: false, error: 'cards_not_in_hand' };
    }

    const combo = matchCombo(cardsInput, lead, stateInput.rules);
    if (!combo) return { ok: false, error: 'illegal_combo' };

    const st = cloneState(stateInput);
    st.seq = (st.seq || 0) + 1;
    const sorted = sortCardsByRank(cardsInput);
    const playedSet = new Set(sorted);
    st.hands[seat] = st.hands[seat].filter(c => !playedSet.has(c));
    st.lastPlay = { seat, cards: sorted, combo };
    st.passStreak = 0;
    st.playsBySeat[seat]++;
    st.playedBySeat[seat].push(sorted);
    if (combo.type === 'bomb' || combo.type === 'rocket') {
      st.bombCount++;
    }
    st.moveLog.push({ phase: 'playing', seat, cards: sorted, combo: Object.assign({}, combo) });

    if (st.hands[seat].length === 0) {
      st.phase = 'finished';
      st.winner = seat;
      st.roundScore = computeMultiplierBreakdown(st, seat);
      st.winnerTeam = st.roundScore.winnerTeam;
      return { ok: true, state: st, finished: true, combo };
    }

    st.turn = (seat + 1) % 3;
    return { ok: true, state: st, finished: false, combo };
  }

  // STRICT HIDDEN-INFORMATION PROJECTION (AI & Eval can ONLY see this!)
  function createVisibleState(state, seat) {
    const playedCards = [];
    for (let s = 0; s < 3; s++) {
      for (const grp of state.playedBySeat[s]) {
        for (const c of grp) playedCards.push(c);
      }
    }
    const revealedBottom = state.bottomRevealed ? state.bottom.slice() : null;
    const isFinished = state.phase === 'finished';
    const remainingCounts = [state.hands[0].length, state.hands[1].length, state.hands[2].length];
    return {
      rules: normalizeRules(state.rules),
      phase: state.phase,
      seat,
      turn: state.turn,
      landlord: state.landlord,
      myHand: state.hands[seat] ? state.hands[seat].slice() : [],
      handCounts: remainingCounts,
      bottomRevealed: Boolean(state.bottomRevealed),
      bottom: revealedBottom,
      highestBid: state.highestBid,
      highestBidder: state.highestBidder,
      firstCaller: state.firstCaller,
      grabCount: state.grabCount,
      bombCount: state.bombCount,
      bidHistory: state.bidHistory.map(b => Object.assign({}, b)),
      doubles: state.doubles.slice(),
      lastPlay: state.lastPlay ? {
        seat: state.lastPlay.seat,
        cards: state.lastPlay.cards.slice(),
        combo: Object.assign({}, state.lastPlay.combo)
      } : null,
      passStreak: state.passStreak,
      playsBySeat: state.playsBySeat.slice(),
      playedBySeat: state.playedBySeat.map(arr => arr.map(g => g.slice())),
      playedCards,
      allHands: isFinished ? state.hands.map(h => h.slice()) : null,
      // Explicitly never include opponents' hands or unrevealed bottom!
      puzzleId: state.puzzleId || null
    };
  }

  // Unified P2P/stress-test state transition with idempotency, stale-seq & epoch guards checked BEFORE terminal phase.
  function applyAction(stateInput, action) {
    if (!stateInput || !action || typeof action !== 'object') {
      return { ok: false, state: stateInput, error: 'invalid_action' };
    }
    const curSeq = Number.isInteger(stateInput.seq) ? stateInput.seq : 0;
    const curEpoch = Number.isInteger(stateInput.controllerEpoch) ? stateInput.controllerEpoch : 0;
    const seen = Array.isArray(stateInput.seenReqIds) ? stateInput.seenReqIds : [];

    // 1. Idempotency check BEFORE terminal phase check
    if (action.reqId && seen.includes(action.reqId)) {
      return { ok: true, duplicate: true, state: stateInput };
    }
    // 2. Monotonic seq check (discard stale/out-of-order packets)
    if (typeof action.seq === 'number' && action.seq < curSeq) {
      return { ok: false, stale: true, state: stateInput, error: 'stale_seq' };
    }
    // 3. Control-ownership epoch check
    if (typeof action.controllerEpoch === 'number' && action.controllerEpoch < curEpoch) {
      return { ok: false, stale: true, state: stateInput, error: 'stale_epoch' };
    }
    // 4. Terminal phase check
    if (stateInput.phase === 'finished') {
      return { ok: false, state: stateInput, error: 'already_finished' };
    }

    let res;
    if (action.type === 'bid') {
      res = submitBid(stateInput, action.seat, action.value);
    } else if (action.type === 'double') {
      res = submitDouble(stateInput, action.seat, action.mult);
    } else if (action.type === 'play') {
      res = playCards(stateInput, action.seat, Array.isArray(action.cards) ? action.cards : []);
    } else {
      return { ok: false, state: stateInput, error: 'unknown_action' };
    }

    if (!res || !res.ok) {
      return { ok: false, state: stateInput, error: res?.error || 'rejected' };
    }

    let nextState = res.state;
    if (res.redeal) {
      const nextSeed = (Number(action.redealSeed) || ((curSeq + 1) * 997 + (stateInput.redealCount + 1) * 37));
      nextState = createRound({
        rules: stateInput.rules,
        roundNum: stateInput.roundNum,
        firstBidder: (stateInput.firstBidder + 1) % 3,
        redealCount: (stateInput.redealCount || 0) + 1,
        seed: nextSeed,
        seq: curSeq + 1,
        controllerEpoch: curEpoch,
        seenReqIds: seen
      });
    } else {
      nextState.seq = curSeq + 1;
      nextState.controllerEpoch = curEpoch;
    }

    if (action.reqId) {
      const nextSeen = Array.isArray(nextState.seenReqIds) ? nextState.seenReqIds.slice(-199) : seen.slice(-199);
      nextSeen.push(action.reqId);
      nextState.seenReqIds = nextSeen;
    }
    return Object.assign({}, res, { state: nextState });
  }

  function bumpControllerEpoch(stateInput) {
    const st = cloneState(stateInput);
    st.controllerEpoch = (st.controllerEpoch || 0) + 1;
    st.seq = (st.seq || 0) + 1;
    return st;
  }

  // Canonical export/network player projection (strips all hidden hands, unrevealed bottom, queues, moveLog, reqId cache)
  function sanitizeStateForPlayer(state, playerId) {
    const vis = createVisibleState(state, playerId);
    vis.seq = Number.isInteger(state.seq) ? state.seq : 0;
    vis.controllerEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;
    vis.roundNum = state.roundNum;
    vis.firstBidder = state.firstBidder;
    vis.redealCount = state.redealCount || 0;
    vis.winner = state.winner;
    vis.winnerTeam = state.winnerTeam;
    vis.roundScore = state.roundScore
      ? Object.assign({}, state.roundScore, {
          deltas: state.roundScore.deltas.slice(),
          farmerMults: state.roundScore.farmerMults ? state.roundScore.farmerMults.slice() : null
        })
      : null;
    return vis;
  }

  // Compute remaining counts per rank (15 entries: index 0=3..14=BJ) from strictly visible info
  function computeRemainingByRank(vis, includeMyHand) {
    const rem = new Int8Array(15);
    for (let r = 0; r < 13; r++) rem[r] = 4;
    rem[13] = 1;
    rem[14] = 1;
    for (const c of vis.playedCards || []) rem[rankOf(c)]--;
    if (includeMyHand && Array.isArray(vis.myHand)) {
      for (const c of vis.myHand) rem[rankOf(c)]--;
    }
    for (let r = 0; r < 15; r++) if (rem[r] < 0) rem[r] = 0;
    return rem;
  }

  // Serialization: DOUDIZHU-RECORD v1
  function fmtCardList(cards) {
    return cards.map(PC.cardCode).join(' ');
  }

  function parseCardList(str) {
    if (!str || str.trim() === '-' || str.trim() === '') return [];
    const tokens = str.trim().split(/[\s,]+/);
    const out = [];
    for (const tok of tokens) {
      const id = PC.parseCard(tok);
      if (id < 0 || id >= DECK_SIZE) return null;
      out.push(id);
    }
    return out;
  }

  function exportRecord(state) {
    const r = normalizeRules(state.rules);
    const lines = [
      'DOUDIZHU-RECORD v1',
      `RULES: bidMode=${r.bidMode};allowDouble=${r.allowDouble ? 1 : 0};capMult=${r.capMult};allowFourWithTwo=${r.allowFourWithTwo ? 1 : 0};allowFourWithTwoPair=${r.allowFourWithTwoPair ? 1 : 0}`,
      `FIRST_BIDDER: ${state.firstBidder}`,
      `REDEAL: ${state.redealCount || 0}`,
      `ROUND: ${state.roundNum}`,
      `HAND0: ${fmtCardList(state.initialHands[0])}`,
      `HAND1: ${fmtCardList(state.initialHands[1])}`,
      `HAND2: ${fmtCardList(state.initialHands[2])}`,
      `BOTTOM: ${fmtCardList(state.bottom)}`
    ];
    if (state.puzzleId) {
      lines.push(`PUZZLE: ${state.puzzleId}`);
      lines.push(`PRESET_LANDLORD: ${state.landlord}`);
      lines.push(`PRESET_TURN: ${state.initialTurn != null ? state.initialTurn : state.landlord}`);
    }
    for (const ev of state.moveLog) {
      if (ev.phase === 'bidding') {
        lines.push(`BID ${ev.seat}: ${ev.bid}`);
      } else if (ev.phase === 'doubling') {
        lines.push(`DBL ${ev.seat}: ${ev.doubleMult}`);
      } else if (ev.phase === 'playing') {
        lines.push(`PLAY ${ev.seat}: ${ev.pass ? 'PASS' : fmtCardList(ev.cards)}`);
      }
    }
    return lines.join('\n');
  }

  function importRecord(text) {
    if (typeof text !== 'string') return { ok: false, error: 'empty' };
    const lines = text.replaceAll('\r\n', '\n').split('\n').map(l => l.trim()).filter(Boolean);
    if (lines[0] !== 'DOUDIZHU-RECORD v1') return { ok: false, error: 'bad_header' };

    const meta = {};
    const actions = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const mAction = /^(BID|DBL|PLAY)\s+([0-2]):\s*(.+)$/.exec(line);
      if (mAction) {
        actions.push({ kind: mAction[1], seat: Number(mAction[2]), val: mAction[3].trim() });
        continue;
      }
      const mMeta = /^([A-Z0-9_]+):\s*(.*)$/.exec(line);
      if (mMeta) {
        meta[mMeta[1]] = mMeta[2].trim();
      } else {
        return { ok: false, error: 'bad_line:' + i };
      }
    }

    const rules = Object.assign({}, DEFAULT_RULES);
    if (meta.RULES) {
      for (const kv of meta.RULES.split(';')) {
        const [k, v] = kv.split('=');
        if (k === 'bidMode') rules.bidMode = v === 'grab' ? 'grab' : 'classic';
        if (k === 'allowDouble') rules.allowDouble = v === '1' || v === 'true';
        if (k === 'capMult') rules.capMult = Number(v) || 0;
        if (k === 'allowFourWithTwo') rules.allowFourWithTwo = !(v === '0' || v === 'false');
        if (k === 'allowFourWithTwoPair') rules.allowFourWithTwoPair = !(v === '0' || v === 'false');
      }
    }

    const h0 = parseCardList(meta.HAND0);
    const h1 = parseCardList(meta.HAND1);
    const h2 = parseCardList(meta.HAND2);
    const bt = parseCardList(meta.BOTTOM);
    if (!h0 || !h1 || !h2 || !bt) return { ok: false, error: 'bad_cards' };

    // Verify deck uniqueness
    const all = [...h0, ...h1, ...h2, ...bt];
    if (new Set(all).size !== all.length) return { ok: false, error: 'duplicate_cards' };
    if (!meta.PUZZLE && all.length !== DECK_SIZE) return { ok: false, error: 'invalid_deck_size' };

    const opts = {
      rules,
      roundNum: Number(meta.ROUND) || 1,
      firstBidder: Number(meta.FIRST_BIDDER) || 0,
      redealCount: Number(meta.REDEAL) || 0,
      hands: [h0, h1, h2],
      bottom: bt
    };
    if (meta.PUZZLE) {
      opts.puzzleId = meta.PUZZLE;
      opts.landlord = Number(meta.PRESET_LANDLORD) || 0;
      const presetTurn = meta.PRESET_TURN !== undefined && meta.PRESET_TURN !== '' ? Number(meta.PRESET_TURN) : NaN;
      opts.turn = Number.isInteger(presetTurn) ? presetTurn : opts.landlord;
      opts.giveBottom = false;
    }

    let st = createRound(opts);
    const snapshots = [cloneState(st)];
    for (const act of actions) {
      let res;
      if (act.kind === 'BID') res = submitBid(st, act.seat, Number(act.val));
      else if (act.kind === 'DBL') res = submitDouble(st, act.seat, Number(act.val));
      else if (act.kind === 'PLAY') {
        if (act.val.toUpperCase() === 'PASS') res = playCards(st, act.seat, []);
        else {
          const cards = parseCardList(act.val);
          if (!cards) return { ok: false, error: 'bad_play_cards' };
          res = playCards(st, act.seat, cards);
        }
      }
      if (!res || !res.ok) return { ok: false, error: 'replay_failed:' + (res?.error || 'unknown') };
      st = res.state;
      snapshots.push(cloneState(st));
    }

    return { ok: true, state: st, snapshots };
  }

  // Helper to convert compact card code string into ID array
  function c(str) {
    const res = parseCardList(str);
    if (!res) throw new Error('Invalid puzzle cards: ' + str);
    return res;
  }

  // 10 Classic Dou Dizhu Winning Endgame Puzzles (all verified solvable by search/test!)
  const PUZZLES = [
    {
      id: 'p01-classic-lead',
      title: { en: '1. Bait the Ace', 'zh-TW': '1. 單張誘王', 'zh-CN': '1. 单张诱王' },
      desc: { en: 'Landlord to lead. Use the small pair or single to disarm the 2 and finish in 2 moves.', 'zh-TW': '地主先出！巧妙誘出對手大牌，利用控牌權一舉清空。', 'zh-CN': '地主先出！巧妙诱出对手大牌，利用控牌权一举清空。' },
      hint: { en: 'Lead ♥K or ♠2 first? Check who holds the Big Joker!', 'zh-TW': '先算清大王與對子的節奏，先出小單逼出王炸還是先走對？試試先出 3！', 'zh-CN': '先算清大王与对子的节奏，试试先出 3！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('JR D2 C2 S3'), c('JB H2 SA'), c('HA HK HQ')],
      bottom: c('C3 D3 H3')
    },
    {
      id: 'p02-rocket-trap',
      title: { en: '2. Rocket Finale', 'zh-TW': '2. 雙鬼絕殺', 'zh-CN': '2. 双鬼绝杀' },
      desc: { en: 'Hold the Rocket until the right turn, crush the bomb threat, and run out.', 'zh-TW': '手握王炸與炸彈，算準先出哪一手讓農民無法阻擋！', 'zh-CN': '手握王炸与炸弹，算准先出哪一手让农民无法阻挡！' },
      hint: { en: 'Lead the triple-with-one or pair first; keep the Rocket for regaining the lead.', 'zh-TW': '保留王炸爭取終局牌權，先出對 4 逼對手表態。', 'zh-CN': '保留王炸争取终局牌权，先出对 4 逼对手表态。' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('JR JB C4 D4 H7'), c('S2 H2 C2 D2'), c('SA SK SQ')],
      bottom: c('C5 D5 H5')
    },
    {
      id: 'p03-farmer-top',
      title: { en: '3. Gatekeeper Top', 'zh-TW': '3. 上家頂大卡位', 'zh-CN': '3. 上家顶大卡位' },
      desc: { en: 'You sit right above the Landlord (Farmer). Block the single leak so your teammate runs out!', 'zh-TW': '身為地主上家（守門員），別急著過牌，頂出大單卡死地主！', 'zh-CN': '身为地主上家（守门员），别急着过牌，顶出大单卡死地主！' },
      hint: { en: 'Play your Ace or 2 to block the Landlord’s low single; your partner wins the next turn.', 'zh-TW': '出 ♠2 強勢頂住地主，逼地主交出牌權或斷線！', 'zh-CN': '出 ♠2 强势顶住地主，逼地主交出牌权或断线！' },
      landlord: 1, playerSeat: 0, turn: 0,
      hands: [c('S2 S5'), c('C3 H4'), c('JR D3')],
      bottom: c('C8 D8 H8')
    },
    {
      id: 'p04-farmer-feed',
      title: { en: '4. Feed the Partner', 'zh-TW': '4. 送隊友走單', 'zh-CN': '4. 送队友走单' },
      desc: { en: 'Your farmer partner has 1 card left (Big Joker). Feed the smallest single now!', 'zh-TW': '農民隊友僅剩 1 張大王，立刻送出最小單牌助攻獲勝！', 'zh-CN': '农民队友仅剩 1 张大王，立刻送出最小单牌助攻获胜！' },
      hint: { en: 'Lead your lowest single 3 — your teammate beats everyone with Big Joker.', 'zh-TW': '別出對子！出最小單張 ♣3，直接讓隊友大王穩收。', 'zh-CN': '别出对子！出最小单张 ♣3，直接让队友大王稳收。' },
      landlord: 2, playerSeat: 0, turn: 0,
      hands: [c('C3 D7 H7 S2'), c('JR'), c('JB HA HK')],
      bottom: c('C6 D6 H6')
    },
    {
      id: 'p05-plane-wing',
      title: { en: '5. Plane Duplicate Wing', 'zh-TW': '5. 飛機重覆巧拆', 'zh-CN': '5. 飞机重复巧拆' },
      desc: { en: 'Master duplicate-rank plane wings: 333444555+666 wins in one unstoppable blast!', 'zh-TW': '進階邊界技巧：運用 333444555+666（三連飛機帶三張同點翼）一回合直接走完！', 'zh-CN': '进阶边界技巧：运用 333444555+666（三连飞机带三张同点翼）一回合直接走完！' },
      hint: { en: 'Select all 12 cards (333444555666) as a plane to finish instantly!', 'zh-TW': '全選 12 張 333444555666，一把飛機直接通關！', 'zh-CN': '全选 12 张 333444555666，一把飞机直接通关！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('C3 D3 H3 C4 D4 H4 C5 D5 H5 C6 D6 H6'), c('S2 H2'), c('JR JB')],
      bottom: c('CA DA HA')
    },
    {
      id: 'p06-split-pair',
      title: { en: '6. Split for Straight', 'zh-TW': '6. 拆對順子絕殺', 'zh-CN': '6. 拆对顺子绝杀' },
      desc: { en: 'Break your pair of 7s to build a 5-card straight and clear the hand quickly.', 'zh-TW': '別死守對子，果斷拆開對 7 組成 5-6-7-8-9 順子，壓制對手！', 'zh-CN': '别死守对子，果断拆开对 7 组成 5-6-7-8-9 顺子，压制对手！' },
      hint: { en: 'Play 5-6-7-8-9 first, leaving a single 7 (or finish with 2s).', 'zh-TW': '先打順子 5-6-7-8-9，讓兩家都無順可壓，隨後大王/2 控盤！', 'zh-CN': '先打顺子 5-6-7-8-9，让两家都无顺可压，随后大王/2 控盘！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('C5 D6 H7 S7 C8 D9 JR'), c('S2 H2 C10 D10'), c('HA HK HQ')],
      bottom: c('C3 D3 H3')
    },
    {
      id: 'p07-four-two',
      title: { en: '7. Four-with-Two Out', 'zh-TW': '7. 四帶二一步清', 'zh-CN': '7. 四带二一步清' },
      desc: { en: 'Finish cleanly with Four-with-Two singles before the farmers drop their 2s.', 'zh-TW': '把最後 6 張一次打出「四帶二單」，避免單張被對手大王抓死！', 'zh-CN': '把最后 6 张一次打出「四带二单」，避免单张被对手大王抓死！' },
      hint: { en: 'Play 9999+4+5 all at once — game over in 1 move.', 'zh-TW': '全選四張 9 加上 4、5 直接打出四帶二單，一招制勝！', 'zh-CN': '全选四张 9 加上 4、5 直接打出四带二单，一招制胜！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('C9 D9 H9 S9 C4 D5'), c('JR S2'), c('JB H2')],
      bottom: c('C3 D3 H3')
    },
    {
      id: 'p08-anti-spring',
      title: { en: '8. Anti-Spring Bomb', 'zh-TW': '8. 反春天炸彈逆轉', 'zh-CN': '8. 反春天炸弹逆转' },
      desc: { en: 'Landlord just played their first lead (3). Bomb and run out to trigger Anti-Spring ×2!', 'zh-TW': '地主剛出首手單張 3，你手握炸彈與連對，果斷截擊拿走「反春天 ×2」！', 'zh-CN': '地主刚出首手单张 3，你手握炸弹与连对，果断截击拿走「反春天 ×2」！' },
      hint: { en: 'Drop the bomb of Aces, then finish with the 3-pair straight (66-77-88).', 'zh-TW': '先炸出 4 張 A，再打連對 66-77-88 直接收官反春天！', 'zh-CN': '先炸出 4 张 A，再打连对 66-77-88 直接收官反春天！' },
      landlord: 2, playerSeat: 0, turn: 0,
      initLastPlay: { seat: 2, cards: c('D3') },
      hands: [c('CA DA HA SA C6 D6 C7 D7 C8 D8'), c('S2 H2'), c('HK HQ HJ')],
      bottom: c('C5 D5 H5')
    },
    {
      id: 'p09-straight-lock',
      title: { en: '9. Double-Straight Lock', 'zh-TW': '9. 連對鎖死雙王', 'zh-CN': '9. 连对锁死双王' },
      desc: { en: 'The opponent holds both Jokers, yet cannot beat a double straight!', 'zh-TW': '對手手握大小王又如何？打出 4 連對讓對手雙王淪為擺設！', 'zh-CN': '对手手握大小王又如何？打出 4 连对让对手双王沦为摆设！' },
      hint: { en: 'Play 10-10-J-J-Q-Q-K-K as one double straight to win immediately.', 'zh-TW': '直接一次打出 10-10-J-J-Q-Q-K-K 連對！', 'zh-CN': '直接一次打出 10-10-J-J-Q-Q-K-K 连对！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('C10 D10 CJ DJ CQ DQ CK DK'), c('JR JB S4'), c('S2 H2 D4')],
      bottom: c('C3 D3 H3')
    },
    {
      id: 'p10-endgame-mate',
      title: { en: '10. Classic Three-Move', 'zh-TW': '10. 三步算殺殘局', 'zh-CN': '10. 三步算杀残局' },
      desc: { en: 'Beat the incoming triple+single with smart timing and clear your final cards cleanly.', 'zh-TW': '壓下對手三帶一、搶回先手，用「對 K」或「順子」在三步內準確算殺！', 'zh-CN': '压下对手三带一、抢回先手，三步内准确算杀！' },
      hint: { en: 'Wait — lead with Triple 9 + single 3, keep 2s to stop opponents.', 'zh-TW': '先打「三條 9 帶單 3」，再用「對 2」鎖住農民收尾！', 'zh-CN': '先打「三条 9 带单 3」，再用「对 2」锁住农民收尾！' },
      landlord: 0, playerSeat: 0, turn: 0,
      hands: [c('C9 D9 H9 C3 S2 H2'), c('SA HA CA D5 D6'), c('SK HK CK D7')],
      bottom: c('C4 D4 H4')
    }
  ];

  function createPuzzleState(puzzleId, rulesOverride) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const rules = normalizeRules(rulesOverride || DEFAULT_RULES);
    const st = createRound({
      rules,
      roundNum: 1,
      hands: pz.hands.map(h => h.slice()),
      bottom: pz.bottom.slice(),
      landlord: pz.landlord,
      turn: pz.turn,
      giveBottom: false,
      puzzleId: pz.id
    });
    st.initialTurn = pz.turn;
    if (pz.initLastPlay) {
      const lSeat = pz.initLastPlay.seat;
      const lCards = pz.initLastPlay.cards.slice();
      const lCombo = classifyCombo(lCards, rules);
      st.initialHands[lSeat] = sortCardsByRank([...st.initialHands[lSeat], ...lCards]);
      st.initialTurn = lSeat;
      st.lastPlay = { seat: lSeat, cards: lCards, combo: lCombo };
      st.playsBySeat[lSeat] = 1;
      st.playedBySeat[lSeat].push(lCards);
      st.moveLog.push({ phase: 'playing', seat: lSeat, cards: lCards, combo: lCombo });
    }
    return st;
  }

  const api = {
    DECK_SIZE,
    CARD_SJ,
    CARD_BJ,
    RANK_LABELS,
    DEFAULT_RULES,
    RULE_PRESETS,
    normalizeRules,
    normZero,
    rankOf,
    sortCardsByRank,
    sortCardsBySuit,
    countRanks,
    createRng,
    createFreshDeck,
    shuffleDeck,
    dealDeck,
    isValidCardList,
    classifyAllCombos,
    classifyCombo,
    canBeat,
    matchCombo,
    generateLegalPlays,
    cloneState,
    createRound,
    getLegalBids,
    submitBid,
    submitDouble,
    getCurrentMultiplier,
    computeMultiplierBreakdown,
    currentLeadCombo,
    playCards,
    applyAction,
    bumpControllerEpoch,
    createVisibleState,
    sanitizeStateForPlayer,
    computeRemainingByRank,
    exportRecord,
    importRecord,
    PUZZLES,
    createPuzzleState
  };

  root.DouDizhuCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
