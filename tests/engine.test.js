import { test } from 'node:test';
import assert from 'node:assert/strict';
// engine.js is a classic script (so the page works from file://); importing it runs it and sets globalThis.BJ.engine.
await import('../js/engine.js');
const { createGame, handValue, settleHand, shuffle, newDeck, parseCard } = globalThis.BJ.engine;

// Deal order is: player, house, player, house(hidden), then draws in order.
const mk = (stack, options) => createGame({ stack, options });
const cards = (...c) => c.map(parseCard);
const seqRng = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };

function round(stack, bet, actions = [], options) {
  const g = mk(stack, options);
  assert.ok(g.placeBet(bet).ok);
  for (const a of actions) assert.ok(g[a]().ok, `action ${a}`);
  if (g.getState().phase === 'houseTurn') assert.ok(g.playHouse().ok);
  return g;
}

test('totals and soft aces', () => {
  assert.deepEqual(handValue(cards('AS', 'KH')), { total: 21, soft: true });
  assert.deepEqual(handValue(cards('AS', 'AH')), { total: 12, soft: true });
  assert.deepEqual(handValue(cards('AS', 'AH', '9C')), { total: 21, soft: true });
  assert.deepEqual(handValue(cards('AS', 'AH', '9C', '5D')), { total: 16, soft: false });
  assert.deepEqual(handValue(cards('AS', 'AH', 'AC', 'AD')), { total: 14, soft: true });
  assert.deepEqual(handValue(cards('AS', '6H', 'KC')), { total: 17, soft: false });
  assert.deepEqual(handValue(cards('KS', 'QH', '5C')), { total: 25, soft: false });
});

test('shuffle is a permutation and uses injected rng', () => {
  const d = shuffle(newDeck(), seqRng(0.1, 0.9, 0.5));
  assert.equal(d.length, 52);
  assert.equal(new Set(d.map((c) => c.rank + c.suit)).size, 52);
  const a = shuffle(newDeck(), seqRng(0.3, 0.7));
  const b = shuffle(newDeck(), seqRng(0.3, 0.7));
  assert.deepEqual(a, b);
});

test('bet validation', () => {
  const g = mk(['KS', 'KH', 'QS', '7H']);
  assert.equal(g.getState().bankroll, 100);
  assert.equal(g.placeBet(4).ok, false);
  assert.equal(g.placeBet(5.5).ok, false);
  assert.equal(g.placeBet('10').ok, false);
  assert.equal(g.placeBet(101).ok, false);
  assert.equal(g.placeBet(5).ok, true); // minimum is inclusive
  const g2 = mk(['KS', 'KH', 'QS', '7H']);
  assert.equal(g2.placeBet(100).ok, true); // max = bankroll
});

test('deal: house second card hidden in state and events', () => {
  const g = mk(['9S', 'KH', '8S', '7H']);
  const r = g.placeBet(10);
  const deals = r.events.filter((e) => e.type === 'deal');
  assert.deepEqual(deals.map((e) => e.to), ['player', 'house', 'player', 'house']);
  assert.equal(deals[3].faceDown, true);
  assert.equal(deals[3].card, null);
  const s = g.getState();
  assert.equal(s.house.hidden, true);
  assert.deepEqual(s.house.cards[1], { faceDown: true });
  assert.equal(s.house.total, 10);
  assert.equal(s.bankroll, 90);
  assert.deepEqual(s.availableActions, ['hit', 'stand']);
});

test('hit, bust, and house still plays out; both bust is a push', () => {
  // P: 10,6 hits K => bust. H: 10,6 hits K => bust.
  const g = round(['10S', '10H', '6S', '6H', 'KS', 'KH'], 10, ['hit']);
  const s = g.getState();
  assert.equal(s.hands[0].status, 'bust');
  assert.equal(s.house.hidden, false);
  assert.equal(s.house.cards.length, 3);
  assert.equal(s.hands[0].result, 'push');
  assert.equal(s.bankroll, 100);
  assert.equal(s.phase, 'settled');
});

test('both bust loses when bothBustPush is false', () => {
  const g = round(['10S', '10H', '6S', '6H', 'KS', 'KH'], 10, ['hit'], { bothBustPush: false });
  assert.equal(g.getState().bankroll, 90);
});

test('player bust loses to non-bust house', () => {
  const g = round(['10S', '10H', '6S', '8H', 'KS'], 10, ['hit']);
  assert.equal(g.getState().bankroll, 90);
  assert.equal(g.getState().results[0].reason, 'bust');
});

test('house hits under 17, stands on 17 (incl. soft 17)', () => {
  // house A,6 (soft 17) stands
  let g = round(['10S', 'AH', '9S', '6H'], 10, ['stand']);
  assert.equal(g.getState().house.cards.length, 2);
  assert.equal(g.getState().hands[0].result, 'win'); // 19 vs 17
  // house 10,5 hits 2 => 17
  g = round(['10S', '10H', '9S', '5H', '2D'], 10, ['stand']);
  assert.equal(g.getState().house.total, 17);
  assert.equal(g.getState().house.cards.length, 3);
});

test('house steppable', () => {
  const g = mk(['10S', '10H', '9S', '5H', '2D']);
  g.placeBet(10);
  g.stand();
  assert.deepEqual(g.availableActions(), ['playHouse']);
  const s1 = g.stepHouse();
  assert.equal(s1.events[0].type, 'reveal');
  assert.equal(s1.done, false);
  assert.equal(g.stepHouse().events[0].type, 'deal');
  const last = g.stepHouse();
  assert.equal(last.done, true);
  assert.ok(last.events.some((e) => e.type === 'settle'));
});

test('blackjack pays 3:2', () => {
  const g = round(['AS', '10H', 'KS', '9H'], 10);
  const s = g.getState();
  assert.equal(s.hands[0].blackjack, true);
  assert.equal(s.bankroll, 115);
});

test('blackjack winnings round up to whole dollars', () => {
  for (const [bet, net] of [[5, 8], [15, 23], [10, 15]]) {
    const g = round(['AS', '10H', 'KS', '9H'], bet);
    const s = g.getState();
    assert.equal(s.results[0].net, net);
    assert.equal(s.bankroll, 100 + net);
    assert.ok(Number.isInteger(s.bankroll));
  }
});

test('blackjack on both sides pushes; house blackjack beats 3-card 21', () => {
  let g = round(['AS', 'AH', 'KS', 'KH'], 10);
  assert.equal(g.getState().bankroll, 100);
  assert.equal(g.getState().results[0].reason, 'bothBlackjack');
  // P: 5,6,10 = 21 (3 cards, auto-stand); H: A,K blackjack
  g = round(['5S', 'AH', '6S', 'KH', 'KD'], 10, ['hit']);
  assert.equal(g.getState().bankroll, 90);
  assert.equal(g.getState().results[0].reason, 'houseBlackjack');
});

test('hand auto-stands at 21', () => {
  const g = mk(['5S', '10H', '6S', '8H', 'KD']);
  g.placeBet(10);
  const r = g.hit();
  assert.ok(r.events.some((e) => e.type === 'stand' && e.auto));
  assert.equal(g.getState().phase, 'houseTurn');
});

test('fewer cards wins on equal totals; equal cards pushes', () => {
  // P: 10,9 = 19 (2 cards). H: 4,5 + 10 = 19 (3 cards).
  let g = round(['10S', '4H', '9S', '5H', 'KD'], 10, ['stand']);
  assert.equal(g.getState().results[0].reason, 'fewerCards');
  assert.equal(g.getState().bankroll, 110);
  // P: 2,3,4 + 10 = 19 (4 cards, hit to 19) vs H: 10,9 => player has more cards, loses.
  g = round(['2S', '10H', '3S', '9H', '4D', '10D'], 10, ['hit', 'hit', 'stand']);
  assert.equal(g.getState().results[0].reason, 'moreCards');
  assert.equal(g.getState().bankroll, 90);
  // equal
  g = round(['10S', '10H', '9S', '9H'], 10, ['stand']);
  assert.equal(g.getState().results[0].reason, 'tie');
  assert.equal(g.getState().bankroll, 100);
});

test('five-card rule: player wins', () => {
  // P: 2,3,2,3,2 = 12, five cards. H: 10,9 = 19.
  const g = round(['2S', '10H', '3S', '9H', '2H', '3H', '2D'], 10, ['hit', 'hit', 'hit']);
  const s = g.getState();
  assert.equal(s.hands[0].cards.length, 5);
  assert.equal(s.results[0].reason, 'fiveCard');
  assert.equal(s.bankroll, 110);
});

test('five-card rule: both have five cards falls through to totals', () => {
  // P: 2,3,2,3,2 = 12. H: 2,2,2,2,... house hits <17: 2,3,2,3,2 => 12 five cards.
  // deal: P2 H2 P3 H3 ; then P hits 2,3,2 ; house draws 2,3,2... use distinct suits
  const g = round(['2S', '2H', '3S', '3H', '2C', '3C', '2D', '2D', '3D', '3D'].map((c, i) => (i === 7 ? '4H' : i === 8 ? '4D' : i === 9 ? '4C' : c)), 10, ['hit', 'hit', 'hit']);
  const s = g.getState();
  assert.equal(s.hands[0].cards.length, 5);
  assert.equal(s.house.cards.length, 5);
  assert.notEqual(s.results[0].reason, 'fiveCard');
});

test('five-card rule: house five-card beats player without five cards, not a bust', () => {
  assert.equal(settleHand(cards('10S', '9H'), cards('2S', '3S', '2H', '3H', '2D')).reason, 'houseFiveCard');
  assert.equal(settleHand(cards('AS', 'KH'), cards('2S', '3S', '2H', '3H', '2D')).reason, 'houseFiveCard');
  assert.equal(settleHand(cards('10S', '9H', '5C'), cards('2S', '3S', '2H', '3H', '2D')).reason, 'bust');
});

test('house with five cards stops hitting', () => {
  // house 2,3,2,3 then 2 => 12 with 5 cards; stops although < 17
  const g = round(['10S', '2H', '9S', '3H', '2C', '3C', '2D'].slice(0, 4).concat(['2C', '3C', '2D', '9D']), 10, ['stand']);
  assert.equal(g.getState().house.cards.length, 5);
  assert.equal(g.getState().results[0].reason, 'houseFiveCard');
});

test('double: eligibility, one card, doubled bet, payout', () => {
  // P: 5,6 = 11, double, draws 10 => 21. H: 10,8.
  const g = mk(['5S', '10H', '6S', '8H', 'KD']);
  g.placeBet(10);
  assert.ok(g.availableActions().includes('double'));
  const r = g.double();
  assert.ok(r.ok);
  let s = g.getState();
  assert.equal(s.bankroll, 80);
  assert.equal(s.hands[0].bet, 20);
  assert.equal(s.hands[0].cards.length, 3);
  assert.equal(s.phase, 'houseTurn');
  g.playHouse();
  s = g.getState();
  assert.equal(s.bankroll, 120);
});

test('double not allowed: wrong total, 3 cards, or insufficient funds', () => {
  let g = mk(['5S', '10H', '7S', '8H']);
  g.placeBet(10);
  assert.equal(g.double().ok, false);
  g = mk(['2S', '10H', '3S', '8H', '5D', '9D']);
  g.placeBet(10);
  g.hit(); // 10 with 3 cards
  assert.ok(!g.availableActions().includes('double'));
  g = mk(['5S', '10H', '6S', '8H']);
  g.placeBet(60); // bankroll 40 < 60
  assert.ok(!g.availableActions().includes('double'));
  g = mk(['5S', '10H', '6S', '8H']);
  g.placeBet(50); // bankroll 50 >= 50
  assert.ok(g.availableActions().includes('double'));
});

test('double loss pays doubled bet', () => {
  const g = round(['5S', '10H', '6S', '9H', '2D'], 10, ['double']);
  assert.equal(g.getState().bankroll, 80); // 13 vs 19
});

test('split: eligibility', () => {
  let g = mk(['8S', '10H', '8H', '7H']);
  g.placeBet(10);
  assert.ok(g.availableActions().includes('split'));
  g = mk(['8S', '10H', '9H', '7H']);
  g.placeBet(10);
  assert.equal(g.split().ok, false);
  g = mk(['8S', '10H', '8H', '7H']);
  g.placeBet(60);
  assert.ok(!g.availableActions().includes('split'));
});

test('split: both hands played in turn, settled independently', () => {
  // P: 8,8 split. Hand0 gets 3 => 11, Hand1 gets K => 18. H: 10,7 = 17.
  // Hand0 hits 10 => 21 (auto-stand). Hand1 stands.
  const g = mk(['8S', '10H', '8H', '7H', '3D', 'KD', 'KC']);
  g.placeBet(10);
  const r = g.split();
  assert.ok(r.ok);
  let s = g.getState();
  assert.equal(s.bankroll, 80);
  assert.equal(s.hands.length, 2);
  assert.equal(s.activeHand, 0);
  assert.deepEqual(s.hands.map((h) => h.total), [11, 18]);
  assert.ok(s.availableActions.includes('double')); // doubling allowed on split hand
  assert.ok(!s.availableActions.includes('split')); // no re-split
  g.hit(); // hand 0 draws K => 21, auto-stands, moves to hand 1
  s = g.getState();
  assert.equal(s.activeHand, 1);
  g.stand();
  assert.equal(g.getState().phase, 'houseTurn');
  g.playHouse();
  s = g.getState();
  assert.deepEqual(s.results.map((x) => x.outcome), ['win', 'win']);
  assert.equal(s.hands[0].blackjack, false); // split 21 is not blackjack
  assert.equal(s.bankroll, 120);
});

test('split 21 is not blackjack (pays 1:1) and no re-split', () => {
  // P: 8? use A,A: hand0 A+K = 21, hand1 A+5
  const g = mk(['AS', '10H', 'AH', '7H', 'KD', '5D']);
  g.placeBet(10);
  g.split();
  let s = g.getState();
  assert.equal(s.hands[0].status, 'stand');
  assert.equal(s.activeHand, 1);
  assert.ok(!s.availableActions.includes('split'));
  g.stand();
  g.playHouse();
  s = g.getState();
  assert.equal(s.results[0].multiplier, 1);
  assert.equal(s.results[0].reason, 'higherTotal');
  assert.equal(s.bankroll, 100); // hand0 wins +10, hand1 (soft 16) loses to 17: -10
});

test('double on a split hand', () => {
  // P: 5,5 split. Hand0: 5+6=11 double -> K = 21. Hand1: 5+10 = 15.
  const g = mk(['5S', '10H', '5H', '8H', '6D', '10S', 'KD']);
  g.placeBet(10);
  g.split();
  assert.ok(g.availableActions().includes('double'));
  assert.ok(g.double().ok);
  const s = g.getState();
  assert.equal(s.hands[0].bet, 20);
  assert.equal(s.hands[0].status, 'stand');
  assert.equal(s.activeHand, 1);
  assert.equal(s.bankroll, 70); // 100 - 10 bet - 10 split - 10 double
});

test('game over when bankroll < $5', () => {
  const g = round(['10S', '10H', '8S', '9H'], 100, ['stand']); // lose all
  const s = g.getState();
  assert.equal(s.bankroll, 0);
  assert.equal(s.phase, 'gameOver');
  assert.deepEqual(s.availableActions, ['reset']);
  assert.equal(g.placeBet(5).ok, false);
  assert.ok(g.newGame().ok);
  assert.equal(g.getState().bankroll, 100);
  assert.equal(g.getState().phase, 'betting');
});

test('bankroll of exactly $5 can keep playing', () => {
  const g = round(['10S', '10H', '8S', '9H'], 95, ['stand']);
  assert.equal(g.getState().bankroll, 5);
  assert.equal(g.getState().phase, 'settled');
});

test('running out of cards reshuffles instead of crashing', () => {
  const g = createGame({ rng: seqRng(0.5, 0.2, 0.8), stack: ['2S', '3H', '2H', '3S'] });
  g.placeBet(10);
  g.hit(); g.hit(); // exhausts the 4-card stack
  const s = g.getState();
  assert.ok(s.hands[0].cards.length >= 3);
  const keys = [...s.hands[0].cards, ...s.house.cards.filter((c) => !c.faceDown)].map((c) => c.rank + c.suit);
  assert.equal(new Set(keys).size, keys.length); // no duplicate cards on the table
});

test('deck is reshuffled when more than 40 cards used', () => {
  const g = createGame({ rng: Math.random });
  let sawShuffle = false;
  for (let i = 0; i < 40 && g.getState().phase !== 'gameOver'; i++) {
    const r = g.placeBet(5);
    if (r.events.some((e) => e.type === 'shuffle')) sawShuffle = true;
    if (g.getState().phase === 'playerTurn') g.stand();
    if (g.getState().phase === 'houseTurn') g.playHouse();
  }
  assert.ok(sawShuffle);
});
