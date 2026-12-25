// Gate 5: Mental Poker 257-bit SRA (deckSize: 54, 17x3 + 3 locked bottom cards) + P2P Security Suite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

// 1. Mental Poker SRA Mode A + B hybrid for Dou Dizhu:
//    3 players, 54 cards -> 17 cards each + 3 locked public bottom cards revealed AFTER bidding!
const proto = MP.runFullProtocol(['s0', 's1', 's2'], { deckSize: 54, handSize: 17 });
assert.equal(proto.plan.hands.s0.length, 17);
assert.equal(proto.plan.hands.s1.length, 17);
assert.equal(proto.plan.hands.s2.length, 17);
assert.equal(proto.plan.publicStock.length, 3, 'Must reserve exactly 3 locked bottom cards!');

const dealt = proto.dealHands();
const handCards = [...dealt.s0, ...dealt.s1, ...dealt.s2];
assert.equal(handCards.length, 51);
assert.equal(new Set(handCards).size, 51);

// Before bottom reveal, simulate progressive public card reveal of the 3 bottom cards
const bottomCards = [];
for (let i = 0; i < 3; i++) {
  const flipped = proto.flipNextPublicCard();
  assert.ok(flipped && Number.isInteger(flipped.card));
  bottomCards.push(flipped.card);
}
assert.equal(proto.flipNextPublicCard(), null, 'Exactly 3 bottom cards in stock!');

// Full 54-card deck conservation including Small Joker (52) and Big Joker (53)!
const all54 = [...handCards, ...bottomCards];
assert.equal(all54.length, 54);
assert.equal(new Set(all54).size, 54);
assert.ok(all54.includes(52), 'Small Joker (52) must be preserved');
assert.ok(all54.includes(53), 'Big Joker (53) must be preserved');

// Verify post-round SRA proof bundle
const proof = proto.buildProofBundle();
const vRes = MP.verifyProofBundle(proof);
assert.equal(vRes.ok, true, 'Honest 54-card SRA proof must pass verification!');
assert.equal(vRes.deckOrder.length, 54);

// 2. Single-card release isolation: releasing bottom slot 51 key does NOT expose slot 0..50
const slotKey51 = MP.releaseSlotKey(proto.participants[0], 51);
assert.equal(slotKey51.slot, 51);
assert.ok(typeof slotKey51.d === 'string');
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', slot: 5, d: 'abc' }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', slot: 51, d: 'abc' }));

// 3. Tamper & forgery detection
{
  const bad = JSON.parse(JSON.stringify(proof));
  const lastDeck = bad.relockTranscript[bad.relockTranscript.length - 1];
  lastDeck[51] = lastDeck[0]; // swap bottom card
  assert.equal(MP.verifyProofBundle(bad).ok, false, 'Tampered bottom card MUST fail verification!');
}
{
  const bad = JSON.parse(JSON.stringify(proof));
  bad.participants[2].cardKeys[52].e = '7';
  assert.equal(MP.verifyProofBundle(bad).ok, false, 'Forged joker key MUST fail verification!');
}
{
  const bad = JSON.parse(JSON.stringify(proof));
  bad.deckSize = 52;
  assert.equal(MP.verifyProofBundle(bad).ok, false, 'Wrong deckSize MUST fail verification!');
}

// 4. Voluntary leave key handover to AI
{
  const leaving = proto.participants[1];
  const bundle = MP.exportRemainingKeys(leaving, [51, 52, 53]);
  const aiSeat = MP.createParticipantState('ai-takeover', 54);
  MP.importSeatKeys(aiSeat, bundle);
  assert.equal(aiSeat.cardKeys[52].d, leaving.cardKeys[52].d);
}

// 5. P2P prefix, spectator zero-leak & replay guard
assert.equal(P2P.PEER_PREFIX, 'taione-ddz-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
assert.equal(P2P.filterForSpectator({ type: 'private_hand', cards: [1, 2] }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_hole_key_private', slot: 51, d: 'ff' }), null);
assert.ok(P2P.filterForSpectator({ type: 'play', seat: 0, cards: [52, 53] }));

{
  const tx = new P2P.PeerTransport({ mode: 'local', isHost: true, roomCode: 'DZ77' });
  const msg = { msgId: 'dup-ddz-1', type: 'play', seat: 0, cards: [0] };
  assert.equal(tx._markSeen(msg), true);
  assert.equal(tx._markSeen(msg), false, 'Duplicate msgId must be rejected by replay guard');
  tx.close();
}

console.log('PASS crypto-p2p: SRA 54-card (17x3 + 3 bottom reveal) verified, tamper rejected, spectator zero-leak, replay guard OK');
