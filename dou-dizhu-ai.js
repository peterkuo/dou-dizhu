/*
 * Dou Dizhu (鬥地主) AI Engine — L1–L6 strictly calibrated hierarchy with:
 *   - Strict hidden-information isolation (visibleState ONLY, zero peeking)
 *   - Hand decomposition (min turns + control strength + wing absorption)
 *   - Precise bidding / robbing / doubling evaluation
 *   - 1v2 Farmer teamwork (gatekeeper blocking above landlord, feeding partner, respecting single/pair alerts)
 *   - Bomb & Rocket preservation timing
 *   - Common Random Numbers (CRN) determinization rollouts (L4–L6) & endgame tactical scoring
 *   - Real-time "◎ Eval" advisor with opponentLevel-adjusted win-rate estimates
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const C = (typeof require !== 'undefined' && typeof root.DouDizhuCore === 'undefined')
    ? require('./dou-dizhu-core.js')
    : root.DouDizhuCore;

  // Compute remaining unseen card IDs (strictly excluding playedCards and myHand)
  function getUnseenCardIds(vis) {
    const known = new Set();
    for (const c of vis.playedCards || []) known.add(c);
    for (const c of vis.myHand || []) known.add(c);
    const out = [];
    for (let i = 0; i < C.DECK_SIZE; i++) {
      if (!known.has(i)) out.push(i);
    }
    return out;
  }

  // Fast greedy + structural hand decomposition for Dou Dizhu evaluation
  // Returns { turns, bombs, hasRocket, control, weakSingles, weakPairs, groups, score }
  function decomposeHand(hand, rules) {
    if (!hand || hand.length === 0) {
      return { turns: 0, bombs: 0, hasRocket: false, control: 0, weakSingles: 0, weakPairs: 0, groups: [], score: 100 };
    }
    const counts = C.countRanks(hand);
    const groups = [];
    let hasRocket = false;
    let bombs = 0;

    // 1. Extract Rocket
    if (counts[13] === 1 && counts[14] === 1) {
      hasRocket = true;
      counts[13] = 0;
      counts[14] = 0;
      groups.push({ type: 'rocket', rank: 14, len: 2 });
    }

    // 2. Extract Bombs
    for (let r = 0; r < 13; r++) {
      if (counts[r] === 4) {
        bombs++;
        counts[r] = 0;
        groups.push({ type: 'bomb', rank: r, len: 4 });
      }
    }

    // 3. Extract Planes (consecutive triples, 3..A)
    for (let r = 0; r <= 10; r++) {
      if (counts[r] >= 3) {
        let end = r;
        while (end + 1 <= 11 && counts[end + 1] >= 3) end++;
        const len = end - r + 1;
        if (len >= 2) {
          for (let k = r; k <= end; k++) counts[k] -= 3;
          groups.push({ type: 'plane', rank: end, seqLen: len, len: len * 3 });
          r = end;
        }
      }
    }

    // 4. Extract Double Straights (>=3 consecutive pairs, 3..A)
    for (let r = 0; r <= 9; r++) {
      if (counts[r] >= 2) {
        let end = r;
        while (end + 1 <= 11 && counts[end + 1] >= 2) end++;
        const len = end - r + 1;
        if (len >= 3) {
          for (let k = r; k <= end; k++) counts[k] -= 2;
          groups.push({ type: 'double_straight', rank: end, seqLen: len, len: len * 2 });
          r = end;
        }
      }
    }

    // 5. Extract Straights (>=5 consecutive ranks, prefer preserving pairs/triples unless needed)
    let foundStraight = true;
    while (foundStraight) {
      foundStraight = false;
      for (let start = 0; start <= 7; start++) {
        if (counts[start] >= 1) {
          let end = start;
          while (end + 1 <= 11 && counts[end + 1] >= 1) end++;
          if (end - start + 1 >= 5) {
            // Only extract if it doesn't destroy more triples/pairs than singles gained
            let tripHit = 0, sngHit = 0;
            for (let k = start; k <= end; k++) {
              if (counts[k] === 3) tripHit++;
              if (counts[k] === 1) sngHit++;
            }
            if (sngHit >= 2 || tripHit === 0) {
              for (let k = start; k <= end; k++) counts[k]--;
              groups.push({ type: 'straight', rank: end, seqLen: end - start + 1, len: end - start + 1 });
              foundStraight = true;
              break;
            }
          }
        }
      }
    }

    // 6. Remaining triples, pairs, singles
    let triples = 0;
    let wingSlots = 0;
    for (const g of groups) if (g.type === 'plane') wingSlots += g.seqLen;
    for (let r = 0; r < 13; r++) {
      if (counts[r] === 3) {
        triples++;
        wingSlots++;
        counts[r] = 0;
        groups.push({ type: 'triple', rank: r, len: 3 });
      }
    }

    let singlesCount = 0;
    let pairsCount = 0;
    let weakSingles = 0;
    let weakPairs = 0;
    for (let r = 0; r < 15; r++) {
      if (counts[r] === 2) {
        pairsCount++;
        if (r < 8) weakPairs++;
        groups.push({ type: 'pair', rank: r, len: 2 });
      } else if (counts[r] === 1) {
        singlesCount++;
        if (r < 10) weakSingles++;
        groups.push({ type: 'single', rank: r, len: 1 });
      }
    }

    // Wings absorb singles first, then pairs
    const absorbedSingles = Math.min(wingSlots, singlesCount);
    const remSlots = wingSlots - absorbedSingles;
    const absorbedPairs = Math.min(remSlots, pairsCount);

    const effWeakSingles = Math.max(0, weakSingles - absorbedSingles);
    const effWeakPairs = Math.max(0, weakPairs - absorbedPairs);

    const rawTurns = groups.length;
    const turns = Math.max(1, rawTurns - absorbedSingles - absorbedPairs);

    // Control strength (power cards)
    const origCounts = C.countRanks(hand);
    let control = 0;
    if (origCounts[14] > 0) control += 4.2;
    if (origCounts[13] > 0) control += 3.1;
    control += origCounts[12] * 2.1; // 2s
    control += origCounts[11] * 0.75; // Aces
    control += bombs * 4.8;
    if (hasRocket) control += 3.8;

    const score = (hasRocket ? 8.5 : 0)
      + bombs * 6.8
      + control * 1.15
      - turns * 4.6
      - effWeakSingles * 1.15
      - effWeakPairs * 0.55;

    return {
      turns,
      bombs,
      hasRocket,
      triples,
      control: +control.toFixed(2),
      weakSingles: effWeakSingles,
      weakPairs: effWeakPairs,
      groups,
      score: +score.toFixed(2)
    };
  }

  // Evaluate hand with boss-card awareness using remaining unseen rank counts
  function evaluateHandWithMemory(hand, rules, remRanks) {
    const d = decomposeHand(hand, rules);
    if (!remRanks) return d.score;
    const counts = C.countRanks(hand);
    // Find highest rank currently held by opponents
    let highestOppSingle = -1;
    for (let r = 14; r >= 0; r--) {
      if (remRanks[r] > 0) { highestOppSingle = r; break; }
    }
    let highestOppPair = -1;
    for (let r = 12; r >= 0; r--) {
      if (remRanks[r] >= 2) { highestOppPair = r; break; }
    }
    let bossBonus = 0;
    for (let r = 14; r >= 10; r--) {
      if (counts[r] >= 1 && r > highestOppSingle) bossBonus += 2.6 * counts[r];
      if (counts[r] >= 2 && r > highestOppPair && r < 13) bossBonus += 1.4;
    }
    // Slight penalty for dangling single when opponent holds bigger single
    if (d.weakSingles >= 3) bossBonus -= 1.0;
    return d.score + bossBonus;
  }

  // Bidding / Robbing strength heuristic (0..30+ scale)
  function evaluateBidValue(hand, rules) {
    const d = decomposeHand(hand, rules);
    const counts = C.countRanks(hand);
    let val = 0;
    if (counts[14]) val += 4.2;
    if (counts[13]) val += 3.0;
    if (counts[13] && counts[14]) val += 2.2;
    val += counts[12] * 2.1; // 2s
    val += counts[11] * 0.7; // As
    val += d.bombs * 5.2;
    // Reward clean low turn count
    if (d.turns <= 5) val += 4.0;
    else if (d.turns <= 6) val += 2.2;
    else if (d.turns >= 9) val -= 2.5;
    val -= d.weakSingles * 0.6;
    return +val.toFixed(2);
  }

  function chooseBid(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const rand = rng || Math.random;
    const legal = vis.rules.bidMode === 'classic'
      ? [0, 1, 2, 3].filter(b => b === 0 || b > vis.highestBid)
      : [0, 1];
    if (legal.length === 1) return legal[0];

    const strength = evaluateBidValue(vis.myHand, vis.rules);
    if (lv === 1) {
      // L1: often makes weak or erratic bids
      const r = rand();
      if (r < 0.45) return legal[Math.floor(rand() * legal.length)];
      return strength >= 11 && legal.includes(3) ? 3 : legal[0];
    }

    const noise = lv === 2 ? (rand() - 0.5) * 6.5 : lv === 3 ? (rand() - 0.5) * 2.2 : 0;
    const s = strength + noise;

    if (vis.rules.bidMode === 'classic') {
      let want = 0;
      if (s >= 10.5) want = 3;
      else if (s >= 7.6) want = 2;
      else if (s >= 5.2) want = 1;
      if (want === 0) return 0;
      if (want > vis.highestBid) return want;
      return 0;
    }
    // grab mode
    const isRob = vis.firstCaller !== -1;
    const threshold = isRob ? 9.8 : 6.4;
    return s >= threshold ? 1 : 0;
  }

  function chooseDouble(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const rand = rng || Math.random;
    const isLandlord = vis.seat === vis.landlord;
    const strength = evaluateBidValue(vis.myHand, vis.rules);
    if (lv === 1) return rand() < 0.45 ? 2 : 1;
    if (isLandlord) {
      return strength >= 12.2 ? 2 : 1;
    }
    // Farmer doubles when very strong OR partner already doubled and hand is solid
    const partner = [0, 1, 2].find(s => s !== vis.seat && s !== vis.landlord);
    const partnerDoubled = vis.doubles && vis.doubles[partner] === 2;
    if (strength >= 10.5 || (partnerDoubled && strength >= 7.8)) return 2;
    return 1;
  }

  function subtractCards(hand, cards) {
    const rem = new Set(cards);
    const out = [];
    for (const c of hand) if (!rem.has(c)) out.push(c);
    return out;
  }

  // Deterministic/heuristic immediate move scoring incorporating 1v2 farmer teamwork!
  function scoreMoveHeuristic(vis, move, baseDecomp, remRanks, level) {
    const isPass = !move || !move.cards || move.cards.length === 0;
    const seat = vis.seat;
    const landlord = vis.landlord;
    const isLandlord = seat === landlord;
    const lead = vis.lastPlay && vis.lastPlay.seat !== seat ? vis.lastPlay : null;
    const oppSeats = isLandlord ? [(seat + 1) % 3, (seat + 2) % 3] : [landlord];
    const partnerSeat = isLandlord ? -1 : [0, 1, 2].find(s => s !== seat && s !== landlord);
    const partnerPlay = Boolean(lead && !isLandlord && lead.seat === partnerSeat);
    const isGatekeeper = !isLandlord && ((seat + 1) % 3 === landlord);
    const minOppCount = Math.min(...oppSeats.map(s => vis.handCounts[s]));
    const landlordCount = vis.handCounts[landlord];
    const partnerCount = partnerSeat !== -1 ? vis.handCounts[partnerSeat] : 99;
    const myCount = vis.myHand.length;
    const lv = level || 4;

    if (isPass) {
      if (partnerPlay) {
        // Passing to let teammate keep lead is usually great!
        if (partnerCount <= 2) return 22;
        const lc = lead.combo;
        if (lc.type === 'bomb' || lc.type === 'rocket') return 40;
        if (lc.type === 'straight' || lc.type === 'double_straight' || lc.type === 'plane' || lc.type === 'plane_wings_single' || lc.type === 'plane_wings_pair') return 18;
        if (lc.mainRank >= 8) return 14; // J/Q/K/A/2/Jokers
        return 4;
      }
      // Opponent lead: passing loses tempo
      let pen = -3.0;
      if (minOppCount <= 2) pen -= 18;
      if (!isLandlord && landlordCount <= 2) pen -= 22;
      if (lead && lead.combo.type === 'bomb') pen = 6.5; // conserve against bombs unless urgent
      if (lead && lead.combo.type === 'single' && lead.combo.mainRank >= 12) pen += 3.5;
      return pen;
    }

    const cards = move.cards;
    const combo = move.combo;
    const afterHand = subtractCards(vis.myHand, cards);

    // Immediate WIN!
    if (afterHand.length === 0) return 10000;

    const afterDecomp = decomposeHand(afterHand, vis.rules);
    const baseEval = evaluateHandWithMemory(vis.myHand, vis.rules, remRanks);
    const afterEval = evaluateHandWithMemory(afterHand, vis.rules, remRanks);

    let score = (afterEval - baseEval) * 1.4;

    // Reward dumping cards & reducing turn count
    score += (baseDecomp.turns - afterDecomp.turns) * 6.5;
    score += cards.length * 0.45;

    // Slight preference to lead lower-ranked combos to preserve big cards
    if (!lead) {
      score -= combo.mainRank * 0.48;
      if (combo.type === 'straight') score += 4.2;
      if (combo.type === 'double_straight') score += 4.8;
      if (combo.type === 'plane' || combo.type === 'plane_wings_single' || combo.type === 'plane_wings_pair') score += 5.5;
      if (combo.type === 'triple_one' || combo.type === 'triple_pair') score += 3.2;
      if (combo.type === 'four_two_single' || combo.type === 'four_two_pair') score += 2.2;
      if (combo.type === 'triple') score += 0.8;
    } else {
      // Following: prefer lowest card/combo that wins without overkill
      score -= (combo.mainRank - lead.combo.mainRank) * 0.55;
    }

    // Bomb / Rocket preservation timing
    if (combo.type === 'bomb' || combo.type === 'rocket') {
      if (partnerPlay) return -120; // NEVER bomb partner unless finishing (handled above!)
      const urgent = minOppCount <= 3 || (lead && lead.combo.type === 'bomb' && afterDecomp.turns <= 3);
      const endgameOut = afterDecomp.turns <= 1;
      if (endgameOut) score += 120;
      else if (urgent) score += 45;
      else if (minOppCount <= 5 && lead && lead.combo.mainRank >= 11) score += 12;
      else {
        score -= combo.type === 'rocket' ? 32 : 24;
      }
      // Also avoid breaking bomb as wing/triple/four-two unless finishing
    } else {
      // Check if this move breaks a bomb or rocket held in hand!
      const beforeCnt = C.countRanks(vis.myHand);
      const afterCnt = C.countRanks(afterHand);
      if (beforeCnt[13] === 1 && beforeCnt[14] === 1 && (afterCnt[13] === 0 || afterCnt[14] === 0)) {
        if (afterDecomp.turns > 1) score -= 28;
      }
      for (let r = 0; r < 13; r++) {
        if (beforeCnt[r] === 4 && afterCnt[r] < 4) {
          if (afterDecomp.turns > 1) score -= 22;
        }
      }
    }

    // === 1v2 FARMER TEAMWORK (Lv.3+) ===
    if (lv >= 3 && !isLandlord) {
      if (partnerPlay) {
        // Discourage stepping on partner's strong play unless we finish in 1 extra step
        if (afterDecomp.turns === 1) score += 8;
        else if (partnerCount <= 2) score -= 35;
        else if (lead.combo.mainRank >= 8 || lead.combo.length >= 4) score -= 16;
        else if (combo.mainRank >= 12) score -= 10; // don't waste 2/joker on partner
      }

      // Partner on 1 card (報單): feed smallest single on free lead!
      if (!lead && partnerCount === 1) {
        if (combo.type === 'single') {
          score += 28 - combo.mainRank * 1.8;
        } else {
          score -= 8;
        }
      }
      // Partner on 2 cards (報雙): feed smallest pair!
      if (!lead && partnerCount === 2) {
        if (combo.type === 'pair') {
          score += 22 - combo.mainRank * 1.5;
        }
      }

      // Gatekeeper (地主上家): top high singles so landlord can't slip tiny cards out!
      if (isGatekeeper && partnerCount > 2) {
        if (!lead && combo.type === 'single') {
          if (combo.mainRank >= 8 && combo.mainRank <= 11) score += 9.5; // J, Q, K, A block!
          if (combo.mainRank <= 3 && landlordCount <= 5) score -= 11;
        }
        if (lead && lead.seat === landlord && lead.combo.type === 'single' && lead.combo.mainRank <= 6) {
          if (combo.type === 'single' && combo.mainRank >= 8 && combo.mainRank <= 11) score += 7.5;
        }
      }
    }

    // === LANDLORD ANTI-SINGLE / ANTI-PAIR DEFENSE (Lv.3+) ===
    if (lv >= 3 && isLandlord) {
      if (!lead && minOppCount === 1 && combo.type === 'single') {
        // Opponent has 1 card: avoid leading tiny single! Lead biggest single or non-single combo!
        score += (combo.mainRank >= 11 ? 14 : -14);
      }
      if (!lead && minOppCount === 2 && combo.type === 'pair') {
        score += (combo.mainRank >= 10 ? 10 : -10);
      }
    }

    // Encourage 1-move-away forced boss finishes (e.g., Rocket + anything)
    if (afterDecomp.hasRocket && afterDecomp.turns <= 2) score += 26;
    if (afterDecomp.bombs >= 1 && afterDecomp.turns <= 2) score += 16;

    // Slight bonus when getting down to 1-2 cards if no bomb risk
    if (myCount - cards.length === 1 && combo.type !== 'single') score += 3.5;

    return score;
  }

  // Build deterministic worlds using CRN (Common Random Numbers) strictly from unseen cards
  function sampleWorlds(vis, numWorlds, rng) {
    const unseen = getUnseenCardIds(vis);
    const otherSeats = [0, 1, 2].filter(s => s !== vis.seat);
    const c0 = vis.handCounts[otherSeats[0]];
    const c1 = vis.handCounts[otherSeats[1]];
    const worlds = [];
    for (let w = 0; w < numWorlds; w++) {
      const pool = unseen.slice();
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      const hands = [[], [], []];
      hands[vis.seat] = vis.myHand.slice();
      hands[otherSeats[0]] = pool.slice(0, c0);
      hands[otherSeats[1]] = pool.slice(c0, c0 + c1);
      worlds.push(hands);
    }
    return worlds;
  }

  // Fast lightweight rollout inside a determinized world (no recursion into CRN!)
  function rolloutWorld(vis, handsStart, firstMove, maxPlies) {
    let st = C.createRound({
      rules: vis.rules,
      roundNum: 1,
      hands: handsStart.map(h => h.slice()),
      bottom: vis.bottom ? vis.bottom.slice() : [0, 1, 2],
      landlord: vis.landlord,
      turn: vis.seat,
      giveBottom: false
    });
    st.bombCount = vis.bombCount || 0;
    st.grabCount = vis.grabCount || 0;
    st.highestBid = vis.highestBid || 1;
    st.playsBySeat = vis.playsBySeat.slice();
    st.lastPlay = vis.lastPlay ? {
      seat: vis.lastPlay.seat,
      cards: vis.lastPlay.cards.slice(),
      combo: Object.assign({}, vis.lastPlay.combo)
    } : null;
    st.passStreak = vis.passStreak || 0;

    const mySeat = vis.seat;
    const myIsLandlord = mySeat === vis.landlord;

    // Apply candidate move
    const r0 = C.playCards(st, mySeat, firstMove.cards);
    if (!r0.ok) return -50;
    st = r0.state;

    let plies = 0;
    while (st.phase === 'playing' && plies < maxPlies) {
      const seat = st.turn;
      const lead = C.currentLeadCombo(st);
      const legal = C.generateLegalPlays(st.hands[seat], lead, st.rules);
      const actions = lead ? [{ cards: [], combo: null }, ...legal] : legal;
      if (!actions.length) break;

      const sVis = C.createVisibleState(st, seat);
      const d = decomposeHand(sVis.myHand, st.rules);
      let best = actions[0];
      let bestSc = -Infinity;
      for (const act of actions) {
        const sc = scoreMoveHeuristic(sVis, act, d, null, 3);
        if (sc > bestSc) { bestSc = sc; best = act; }
      }
      const next = C.playCards(st, seat, best.cards);
      if (!next.ok) break;
      st = next.state;
      plies++;
    }

    if (st.phase === 'finished') {
      const won = myIsLandlord ? (st.winner === st.landlord) : (st.winner !== st.landlord);
      const multBonus = Math.min(8, 2 ** Math.max(0, st.bombCount - (vis.bombCount || 0)));
      return won ? (60 + multBonus * 4 - plies * 0.2) : -(60 + multBonus * 4 - plies * 0.2);
    }

    // Horizon evaluation: compare my team's remaining turn deficit vs opponent team
    const myTurns = decomposeHand(st.hands[mySeat], st.rules).turns;
    const others = [0, 1, 2].filter(s => s !== mySeat);
    if (myIsLandlord) {
      const oppMin = Math.min(decomposeHand(st.hands[others[0]], st.rules).turns, decomposeHand(st.hands[others[1]], st.rules).turns);
      return (oppMin - myTurns) * 11 + (st.turn === mySeat ? 4 : -2);
    }
    const partner = others.find(s => s !== st.landlord);
    const lTurns = decomposeHand(st.hands[st.landlord], st.rules).turns;
    const fMin = Math.min(myTurns, decomposeHand(st.hands[partner], st.rules).turns);
    return (lTurns - fMin) * 11 + (st.turn !== st.landlord ? 3 : -3);
  }

  function rankMoves(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const rand = rng || Math.random;
    const lead = vis.lastPlay && vis.lastPlay.seat !== vis.seat ? vis.lastPlay.combo : null;
    const legal = C.generateLegalPlays(vis.myHand, lead, vis.rules);
    const actions = lead ? [{ cards: [], combo: null }, ...legal] : legal;
    if (actions.length <= 1) return actions.map(a => ({ cards: a.cards, combo: a.combo, score: 100, winRate: 0.99 }));

    const remRanks = C.computeRemainingByRank(vis, true);
    const baseDecomp = decomposeHand(vis.myHand, vis.rules);

    const scored = actions.map(act => {
      let sc = scoreMoveHeuristic(vis, act, baseDecomp, lv >= 5 ? remRanks : null, lv);
      if (lv === 1) sc += (rand() - 0.5) * 44;
      else if (lv === 2) sc += (rand() - 0.5) * 20;
      else if (lv === 3) sc += (rand() - 0.5) * 6;
      return { cards: act.cards, combo: act.combo, score: sc, heur: sc };
    });
    scored.sort((a, b) => b.score - a.score);

    // Check immediate 1-move win!
    if (scored[0].cards.length === vis.myHand.length) {
      return scored.map((m, i) => Object.assign({}, m, { winRate: i === 0 ? 0.99 : 0.4 }));
    }

    // L4–L6: CRN Determinization Rollouts across top K candidates!
    if (lv >= 4 && scored.length >= 2) {
      const topK = lv === 4 ? 3 : lv === 5 ? 5 : 8;
      const numWorlds = lv === 4 ? 3 : lv === 5 ? 8 : 16;
      const maxPlies = lv === 4 ? 8 : lv === 5 ? 16 : 26;
      const candidates = scored.slice(0, Math.min(topK, scored.length));
      // Guarantee pass is included in candidate evaluation if legal
      if (lead && !candidates.some(c => c.cards.length === 0)) {
        const passObj = scored.find(c => c.cards.length === 0);
        if (passObj) candidates.push(passObj);
      }

      const worlds = sampleWorlds(vis, numWorlds, rand);
      for (const cand of candidates) {
        let sum = 0;
        for (let w = 0; w < worlds.length; w++) {
          sum += rolloutWorld(vis, worlds[w], cand, maxPlies);
        }
        const avg = sum / worlds.length;
        // Blend CRN rollout score cleanly with structural heuristic (higher levels use more lookahead)
        const weight = lv === 4 ? 0.30 : lv === 5 ? 0.50 : 0.72;
        cand.score = cand.heur * (1 - weight) + avg * weight;
      }
      candidates.sort((a, b) => b.score - a.score);
      // Reconstruct merged ranked list
      const candSet = new Set(candidates);
      const rest = scored.filter(x => !candSet.has(x));
      const merged = [...candidates, ...rest];
      return attachWinRates(merged, vis, baseDecomp);
    }

    return attachWinRates(scored, vis, baseDecomp);
  }

  function attachWinRates(ranked, vis, baseDecomp) {
    const isLandlord = vis.seat === vis.landlord;
    const minOpp = Math.min(...[0, 1, 2].filter(s => isLandlord ? s !== vis.seat : s === vis.landlord).map(s => vis.handCounts[s]));
    const baseEst = Math.max(0.08, Math.min(0.92,
      0.52 + (minOpp * 0.025) - (baseDecomp.turns * 0.055) + (baseDecomp.control * 0.025) + (isLandlord ? -0.05 : 0.05)
    ));
    const bestSc = ranked[0].score;
    return ranked.map(item => {
      if (item.cards.length === vis.myHand.length && item.cards.length > 0) {
        return Object.assign({}, item, { winRate: 0.99 });
      }
      const delta = (item.score - bestSc) * 0.008;
      const wr = Math.max(0.03, Math.min(0.97, baseEst + delta));
      return Object.assign({}, item, { winRate: +wr.toFixed(3) });
    });
  }

  function choosePlay(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const rand = rng || Math.random;
    const ranked = rankMoves(vis, lv, rand);
    if (!ranked.length) return [];

    // L1: often pick lower ranked legal option to create genuine beginner tier
    if (lv === 1 && ranked.length >= 2) {
      if (ranked[0].cards.length === vis.myHand.length && rand() < 0.7) return ranked[0].cards;
      const pool = ranked.slice(0, Math.min(ranked.length, 6));
      return pool[Math.floor(rand() * pool.length)].cards;
    }
    return ranked[0].cards;
  }

  // Real-time "◎ Eval" advisor (strictly visibleState + opponentLevel win-rate calibration)
  function evaluatePosition(vis, opponentLevel, rng) {
    const oppLv = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    const lvAdjust = (4 - oppLv) * 0.04; // facing weaker AI increases practical win rate
    const decomp = decomposeHand(vis.myHand, vis.rules);

    if (vis.phase === 'bidding') {
      const val = evaluateBidValue(vis.myHand, vis.rules);
      const recBid = chooseBid(vis, 6, rng);
      const winRate = Math.max(0.15, Math.min(0.88, 0.35 + val * 0.032 + lvAdjust));
      return {
        phase: 'bidding',
        bidValue: val,
        recommendedBid: recBid,
        decomp,
        winRate: +winRate.toFixed(3),
        opponentLevel: oppLv,
        recommendations: []
      };
    }

    if (vis.phase === 'doubling') {
      const rec = chooseDouble(vis, 6, rng);
      const val = evaluateBidValue(vis.myHand, vis.rules);
      const winRate = Math.max(0.12, Math.min(0.92, 0.40 + val * 0.03 + lvAdjust));
      return {
        phase: 'doubling',
        bidValue: val,
        recommendedDouble: rec,
        decomp,
        winRate: +winRate.toFixed(3),
        opponentLevel: oppLv,
        recommendations: []
      };
    }

    if (vis.phase !== 'playing') {
      return { phase: vis.phase, decomp, winRate: vis.phase === 'finished' ? 1 : 0.5, opponentLevel: oppLv, recommendations: [] };
    }

    const ranked = rankMoves(vis, 5, rng || C.createRng(777));
    const recs = ranked.slice(0, 4).map(r => ({
      cards: r.cards.slice(),
      combo: r.combo ? Object.assign({}, r.combo) : null,
      score: +r.score.toFixed(1),
      winRate: +Math.max(0.03, Math.min(0.99, r.winRate + (r.cards.length === vis.myHand.length ? 0 : lvAdjust))).toFixed(3)
    }));

    return {
      phase: 'playing',
      decomp,
      winRate: recs[0] ? recs[0].winRate : 0.5,
      opponentLevel: oppLv,
      recommendations: recs
    };
  }

  const api = {
    decomposeHand,
    evaluateHandWithMemory,
    evaluateBidValue,
    chooseBid,
    chooseDouble,
    rankMoves,
    choosePlay,
    evaluatePosition
  };

  root.DouDizhuAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
