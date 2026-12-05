(function () {
'use strict';

// Blackjack game engine. Pure JS, no DOM, no timers.
//
// Every action method returns { ok: true, events: [...] } or { ok: false, error: '...' }.
// `events` is the ordered list of things that happened, so a UI can animate them one by one.
// getState() returns a plain JSON-serializable snapshot (the house hole card is never leaked).

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];

const PHASES = Object.freeze({
  BETTING: 'betting',
  PLAYER_TURN: 'playerTurn',
  HOUSE_TURN: 'houseTurn',
  SETTLED: 'settled',
  GAME_OVER: 'gameOver',
});

const DEFAULT_OPTIONS = {
  startingBankroll: 100,
  minBet: 5,
  bothBustPush: true, // original rule: both bust is a push
  reshuffleAfter: 40, // reshuffle at the start of a round when more than this many cards were used (as Program.cs)
};

const SUIT_LETTERS = { H: 'hearts', D: 'diamonds', C: 'clubs', S: 'spades' };

/** Parse 'AS', '10H', 'KD' (rank + suit letter) into a card object. Objects pass through. */
function parseCard(c) {
  if (typeof c !== 'string') return { rank: c.rank, suit: c.suit };
  const rank = c.slice(0, -1).toUpperCase();
  const suit = SUIT_LETTERS[c.slice(-1).toUpperCase()];
  if (!RANKS.includes(rank) || !suit) throw new Error(`Bad card: ${c}`);
  return { rank, suit };
}

function newDeck() {
  const cards = [];
  for (const suit of SUITS) for (const rank of RANKS) cards.push({ rank, suit });
  return cards;
}

/** In-place Fisher–Yates shuffle. rng() must return a float in [0, 1). */
function shuffle(cards, rng = Math.random) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/** Hand total with any number of aces. soft = an ace is currently counted as 11. */
function handValue(cards) {
  let sum = 0;
  let aces = 0;
  for (const { rank } of cards) {
    if (rank === 'A') { aces++; sum += 1; }
    else if (rank === 'J' || rank === 'Q' || rank === 'K') sum += 10;
    else sum += Number(rank);
  }
  if (aces > 0 && sum + 10 <= 21) return { total: sum + 10, soft: true };
  return { total: sum, soft: false };
}

function isBlackjack(cards, fromSplit = false) {
  return !fromSplit && cards.length === 2 && handValue(cards).total === 21;
}

/**
 * Pure settlement of one player hand against the house hand.
 * Returns { outcome: 'win'|'lose'|'push', multiplier, reason } where multiplier is the net
 * gain as a multiple of the hand's bet (1.5, 1, 0, -1).
 */
function settleHand(playerCards, houseCards, { fromSplit = false, bothBustPush = true } = {}) {
  const p = handValue(playerCards).total;
  const h = handValue(houseCards).total;
  const pn = playerCards.length;
  const hn = houseCards.length;
  const res = (outcome, multiplier, reason) => ({ outcome, multiplier, reason });

  // 1. Five-card rule
  const p5 = pn === 5 && p <= 21;
  const h5 = hn === 5 && h <= 21;
  if (p5 && !h5) return res('win', 1, 'fiveCard');
  if (h5 && !p5 && p <= 21) return res('lose', -1, 'houseFiveCard');

  // 2. Blackjack
  const pBJ = isBlackjack(playerCards, fromSplit);
  const hBJ = isBlackjack(houseCards);
  if (pBJ && hBJ) return res('push', 0, 'bothBlackjack');
  if (pBJ) return res('win', 1.5, 'blackjack');
  if (hBJ) return res('lose', -1, 'houseBlackjack');

  // 3. Both bust
  if (p > 21 && h > 21) {
    return bothBustPush ? res('push', 0, 'bothBust') : res('lose', -1, 'bust');
  }
  // 4. One bust
  if (p > 21) return res('lose', -1, 'bust');
  if (h > 21) return res('win', 1, 'houseBust');

  // 5. Totals, then fewer cards
  if (p > h) return res('win', 1, 'higherTotal');
  if (p < h) return res('lose', -1, 'lowerTotal');
  if (pn < hn) return res('win', 1, 'fewerCards');
  if (pn > hn) return res('lose', -1, 'moreCards');
  return res('push', 0, 'tie');
}

/**
 * createGame({ rng, stack, options })
 *  - rng:   () => [0,1), default Math.random
 *  - stack: optional array of cards ('AS', '10H', ...) dealt in order from the top, for tests/demos.
 *           Used for the first round(s) until exhausted, then a normal shuffled deck takes over.
 *  - options: see DEFAULT_OPTIONS
 */
function createGame({ rng = Math.random, stack = null, options = {} } = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  let initialStack = stack ? stack.map(parseCard) : null;

  let shoe, pos, phase, bankroll, hands, house, holeHidden, active, log, results;

  function reset() {
    bankroll = opts.startingBankroll;
    phase = PHASES.BETTING;
    hands = [];
    house = [];
    holeHidden = false;
    active = 0;
    log = [];
    results = [];
    if (initialStack) { shoe = [...initialStack]; pos = 0; }
    else { shoe = shuffle(newDeck(), rng); pos = 0; }
  }

  const minBet = () => opts.minBet;
  const maxBet = () => bankroll;

  /** Draw a card. If the shoe runs out, reshuffle every card not currently on the table. */
  function draw(events) {
    if (pos >= shoe.length) {
      const inPlay = [...house, ...hands.flatMap((h) => h.cards)];
      const rest = newDeck().filter((c) => !inPlay.some((x) => x.rank === c.rank && x.suit === c.suit));
      shoe = shuffle(rest, rng);
      pos = 0;
      events.push({ type: 'shuffle', reason: 'deckExhausted' });
    }
    return shoe[pos++];
  }

  function emit(events, ev) { events.push(ev); log.push(ev); }

  function dealTo(events, who, handIndex, faceDown = false) {
    const card = draw(events);
    const target = who === 'player' ? hands[handIndex].cards : house;
    target.push(card);
    emit(events, { type: 'deal', to: who, handIndex: who === 'player' ? handIndex : 0, card: faceDown ? null : { ...card }, faceDown });
    return card;
  }

  function newHand(cards, bet, fromSplit = false) {
    return { cards, bet, fromSplit, doubled: false, status: 'active', result: null };
  }

  // After any change to hand `i`: apply bust / auto-stand, then move on if the hand is finished.
  function afterCardAdded(events, i) {
    const hand = hands[i];
    const { total } = handValue(hand.cards);
    if (total > 21) {
      hand.status = 'bust';
      emit(events, { type: 'bust', handIndex: i });
    } else if (total === 21 || hand.cards.length >= 5 || hand.doubled) {
      hand.status = 'stand';
      emit(events, { type: 'stand', handIndex: i, auto: true });
    }
    if (hand.status !== 'active') advance(events);
  }

  function advance(events) {
    const next = hands.findIndex((h) => h.status === 'active');
    if (next === -1) {
      phase = PHASES.HOUSE_TURN;
      emit(events, { type: 'houseTurn' });
    } else if (next !== active) {
      active = next;
      emit(events, { type: 'activeHand', handIndex: next });
    }
  }

  function fail(error) { return { ok: false, error }; }
  function ok(events) { return { ok: true, events }; }

  function activeHand() { return phase === PHASES.PLAYER_TURN ? hands[active] : null; }

  function canDouble() {
    const h = activeHand();
    if (!h || h.cards.length !== 2) return false;
    const t = handValue(h.cards).total;
    return (t === 10 || t === 11) && bankroll >= h.bet;
  }
  function canSplit() {
    const h = activeHand();
    return !!h && !h.fromSplit && h.cards.length === 2 && h.cards[0].rank === h.cards[1].rank && bankroll >= h.bet;
  }

  function availableActions() {
    switch (phase) {
      case PHASES.BETTING:
      case PHASES.SETTLED: return ['bet'];
      case PHASES.PLAYER_TURN: {
        const a = ['hit', 'stand'];
        if (canDouble()) a.push('double');
        if (canSplit()) a.push('split');
        return a;
      }
      case PHASES.HOUSE_TURN: return ['playHouse'];
      case PHASES.GAME_OVER: return ['reset'];
      default: return [];
    }
  }

  function placeBet(amount) {
    if (phase !== PHASES.BETTING && phase !== PHASES.SETTLED) return fail('Cannot bet right now');
    if (!Number.isInteger(amount)) return fail('Bet must be a whole number');
    if (amount < opts.minBet) return fail(`Minimum bet is $${opts.minBet}`);
    if (amount > bankroll) return fail('You do not have that much money');

    const events = [];
    log = [];
    hands = [];
    house = [];
    results = [];
    holeHidden = false;
    active = 0;
    if (pos > opts.reshuffleAfter) {
      shoe = shuffle(newDeck(), rng);
      pos = 0;
      emit(events, { type: 'shuffle', reason: 'cardsUsed' });
    }
    bankroll -= amount;
    hands.push(newHand([], amount));
    emit(events, { type: 'bet', amount, bankroll });

    dealTo(events, 'player', 0);
    dealTo(events, 'house', 0);
    dealTo(events, 'player', 0);
    holeHidden = true;
    dealTo(events, 'house', 0, true);

    phase = PHASES.PLAYER_TURN;
    emit(events, { type: 'activeHand', handIndex: 0 });
    // A dealt 21 stands automatically.
    afterCardAdded(events, 0);
    return ok(events);
  }

  function hit() {
    if (phase !== PHASES.PLAYER_TURN) return fail('Not your turn');
    const events = [];
    dealTo(events, 'player', active);
    afterCardAdded(events, active);
    return ok(events);
  }

  function stand() {
    if (phase !== PHASES.PLAYER_TURN) return fail('Not your turn');
    const events = [];
    hands[active].status = 'stand';
    emit(events, { type: 'stand', handIndex: active, auto: false });
    advance(events);
    return ok(events);
  }

  function double() {
    if (phase !== PHASES.PLAYER_TURN) return fail('Not your turn');
    if (!canDouble()) return fail('Cannot double down');
    const events = [];
    const h = hands[active];
    bankroll -= h.bet;
    h.bet *= 2;
    h.doubled = true;
    emit(events, { type: 'double', handIndex: active, bet: h.bet, bankroll });
    dealTo(events, 'player', active);
    afterCardAdded(events, active); // doubled hands always stand afterwards
    return ok(events);
  }

  function split() {
    if (phase !== PHASES.PLAYER_TURN) return fail('Not your turn');
    if (!canSplit()) return fail('Cannot split');
    const events = [];
    const h = hands[active];
    const second = newHand([h.cards.pop()], h.bet, true);
    h.fromSplit = true;
    bankroll -= h.bet;
    hands.splice(active + 1, 0, second);
    emit(events, { type: 'split', handIndex: active, newHandIndex: active + 1, bankroll });
    dealTo(events, 'player', active);
    dealTo(events, 'player', active + 1);
    // Check each new hand for 21 (auto-stand). Later hands are handled by advance().
    for (const i of [active, active + 1]) {
      const hand = hands[i];
      if (handValue(hand.cards).total === 21) {
        hand.status = 'stand';
        emit(events, { type: 'stand', handIndex: i, auto: true });
      }
    }
    if (hands[active].status !== 'active') advance(events);
    return ok(events);
  }

  // One atomic house step. Returns { events, done }.
  function houseStep() {
    const events = [];
    if (holeHidden) {
      holeHidden = false;
      emit(events, { type: 'reveal', to: 'house', handIndex: 0, card: { ...house[1] } });
      return { events, done: false };
    }
    const { total } = handValue(house);
    if (total < 17 && house.length < 5) {
      dealTo(events, 'house', 0);
      return { events, done: false };
    }
    emit(events, total > 21 ? { type: 'houseBust', total } : { type: 'houseStand', total });
    settleAll(events);
    return { events, done: true };
  }

  function settleAll(events) {
    results = hands.map((hand, i) => {
      const r = settleHand(hand.cards, house, { fromSplit: hand.fromSplit, bothBustPush: opts.bothBustPush });
      // Winnings round up to a whole dollar (e.g. 3:2 on $5 pays $8); losses and pushes are already whole.
      const net = r.multiplier > 0 ? Math.ceil(hand.bet * r.multiplier) : hand.bet * r.multiplier;
      const payout = hand.bet + net; // stake returned plus winnings (0 on a loss)
      bankroll += payout;
      hand.result = r.outcome;
      const entry = { handIndex: i, ...r, bet: hand.bet, net, payout };
      emit(events, { type: 'settle', ...entry, bankroll });
      return entry;
    });
    if (bankroll < opts.minBet) {
      phase = PHASES.GAME_OVER;
      emit(events, { type: 'gameOver', bankroll });
    } else {
      phase = PHASES.SETTLED;
    }
  }

  function stepHouse() {
    if (phase !== PHASES.HOUSE_TURN) return fail('Not the house\'s turn');
    const { events, done } = houseStep();
    return { ok: true, events, done };
  }

  function playHouse() {
    if (phase !== PHASES.HOUSE_TURN) return fail('Not the house\'s turn');
    const events = [];
    let done = false;
    while (!done) {
      const step = houseStep();
      events.push(...step.events);
      done = step.done;
    }
    return ok(events);
  }

  function newGame() {
    reset();
    return ok([{ type: 'newGame', bankroll }]);
  }

  function getState() {
    const visibleHouse = house.map((c, i) => (holeHidden && i === 1 ? { faceDown: true } : { ...c, faceDown: false }));
    const shown = house.filter((_, i) => !(holeHidden && i === 1));
    const hv = handValue(shown);
    const state = {
      phase,
      bankroll,
      minBet: opts.minBet,
      maxBet: maxBet(),
      activeHand: phase === PHASES.PLAYER_TURN ? active : null,
      hands: hands.map((h) => {
        const v = handValue(h.cards);
        return {
          cards: h.cards.map((c) => ({ ...c })),
          bet: h.bet,
          total: v.total,
          soft: v.soft,
          status: h.status,
          fromSplit: h.fromSplit,
          doubled: h.doubled,
          blackjack: isBlackjack(h.cards, h.fromSplit),
          result: h.result,
        };
      }),
      house: { cards: visibleHouse, total: hv.total, soft: hv.soft, hidden: holeHidden },
      results: results.map((r) => ({ ...r })),
      availableActions: availableActions(),
      log: log.map((e) => ({ ...e })),
    };
    return JSON.parse(JSON.stringify(state));
  }

  reset();

  return {
    getState,
    availableActions,
    placeBet,
    hit,
    stand,
    double,
    split,
    stepHouse,
    playHouse,
    newGame,
  };
}

globalThis.BJ = globalThis.BJ || {};
globalThis.BJ.engine = { RANKS, SUITS, PHASES, parseCard, newDeck, shuffle, handValue, isBlackjack, settleHand, createGame };
})();
