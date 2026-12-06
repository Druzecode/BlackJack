(function () {
'use strict';

// main.js — controller. Drives engine.js and view.js; contains no game rules.
const { createGame, handValue, isBlackjack } = globalThis.BJ.engine;
const view = globalThis.BJ.view;

const { wait } = view;
const $ = (sel, root = document) => root.querySelector(sel);

// ---------- setup ----------

function parseStackParam() {
  const raw = new URLSearchParams(location.search).get('stack');
  if (!raw) return null;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function makeGame() {
  const stack = parseStackParam();
  if (stack) {
    try {
      return createGame({ stack });
    } catch (err) {
      console.warn('Ignoring invalid ?stack= parameter:', err.message);
    }
  }
  return createGame();
}

const game = makeGame();

const els = {
  bankroll: $('#bankroll'),
  betInput: $('#bet-input'),
  dealBtn: $('[data-action="deal"]'),
  gameOver: $('#gameover'),
  goText: $('#go-text'),
  betPanel: $('#bet-panel'),
};

let busy = false;
let lastBet = 10;
const MIN_BET = game.getState().minBet;

// What the UI has shown so far (animations lag behind the engine state).
let shown = freshShown();
function freshShown() {
  return { hands: [{ cards: [], bet: 0, fromSplit: false, status: 'active' }], house: [], holeHidden: false, holeEl: null, active: 0, bankroll: null, roundStartBankroll: null };
}
let settles = [];

// ---------- formatting ----------

/** $ with cents only when non-zero. */
function money(n) {
  const v = Math.round(n * 100) / 100;
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}
const signedMoney = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + money(Math.abs(n));

function setBankrollText(n) {
  els.bankroll.textContent = money(n);
  shown.bankroll = n;
}

const wagered = () => shown.hands.reduce((s, h) => s + h.bet, 0);

// ---------- rendering of a single hand ----------

const playerHandEl = (i) => view.getHands()[i];
const houseHandEl = () => view.getHouseHand();
const cardsElOf = (handEl) => view.getHandCardsEl(handEl);

function badgeArgsForPlayer(i) {
  const h = shown.hands[i];
  const v = handValue(h.cards);
  return { total: v.total, soft: v.soft, bust: v.total > 21, blackjack: isBlackjack(h.cards, h.fromSplit) };
}

function badgeArgsForHouse() {
  const visible = shown.house.filter(Boolean);
  if (!visible.length) return { total: null };
  const v = handValue(visible);
  if (shown.holeHidden) return { total: v.total, hidden: true };
  return { total: v.total, soft: v.soft, bust: v.total > 21, blackjack: isBlackjack(visible) };
}

function refreshPlayerBadge(i) {
  const el = playerHandEl(i);
  if (el && shown.hands[i]?.cards.length) view.setTotal(el, badgeArgsForPlayer(i));
}

function refreshHandStates(activeIndex) {
  shown.hands.forEach((h, i) => {
    const el = playerHandEl(i);
    if (!el) return;
    if (h.status === 'bust') view.setHandState(el, ['done', 'bust']);
    else if (h.status === 'stand') view.setHandState(el, 'done');
    else view.setHandState(el, i === activeIndex ? 'active' : null);
  });
}

// ---------- event queue ----------

async function processEvents(events) {
  let pending = [];
  const flush = async () => { await Promise.all(pending); pending = []; };

  for (const ev of events) {
    if (ev.type !== 'deal') await flush();

    switch (ev.type) {
      case 'shuffle':
        view.announce('The deck was shuffled.');
        break;

      case 'bet': {
        shown.roundStartBankroll = ev.bankroll + ev.amount;
        shown.hands[0].bet = ev.amount;
        setBankrollText(ev.bankroll);
        view.setBetDisplay(ev.amount);
        view.setHandBet(playerHandEl(0), ev.amount);
        break;
      }

      case 'deal': {
        const isHouse = ev.to === 'house';
        let handEl;
        if (isHouse) {
          shown.house.push(ev.card);
          if (ev.faceDown) shown.holeHidden = true;
          handEl = houseHandEl();
        } else {
          shown.hands[ev.handIndex].cards.push(ev.card);
          handEl = playerHandEl(ev.handIndex);
        }
        const badge = isHouse ? badgeArgsForHouse() : badgeArgsForPlayer(ev.handIndex);
        const p = view.dealCard(cardsElOf(handEl), ev.card, { faceDown: ev.faceDown }).then((el) => {
          if (isHouse && ev.faceDown) shown.holeEl = el;
          view.setTotal(handEl, badge);
        });
        pending.push(p);
        if (ev.card) {
          view.announce(isHouse
            ? `House shows ${view.cardLabel(ev.card)}.`
            : `You drew ${view.cardLabel(ev.card)}. Total ${badge.total}.`);
        }
        await wait(200); // overlap consecutive deals a little
        break;
      }

      case 'activeHand':
        shown.active = ev.handIndex;
        refreshHandStates(shown.active);
        break;

      case 'stand':
        shown.hands[ev.handIndex].status = 'stand';
        refreshHandStates(shown.active);
        break;

      case 'bust':
        shown.hands[ev.handIndex].status = 'bust';
        refreshHandStates(shown.active);
        refreshPlayerBadge(ev.handIndex);
        view.announce(`Hand ${ev.handIndex + 1} busts.`);
        await wait(400);
        break;

      case 'double': {
        shown.hands[ev.handIndex].bet = ev.bet;
        view.setHandBet(playerHandEl(ev.handIndex), ev.bet);
        view.setBetDisplay(wagered());
        setBankrollText(ev.bankroll);
        break;
      }

      case 'split': {
        const from = shown.hands[ev.handIndex];
        const moved = from.cards.pop();
        shown.hands.splice(ev.newHandIndex, 0, { cards: [moved], bet: from.bet, fromSplit: true, status: 'active' });
        from.fromSplit = true;
        setBankrollText(ev.bankroll);
        view.setBetDisplay(wagered());
        await view.splitHand(undefined, ev.handIndex);
        shown.hands.forEach((h, i) => {
          view.setHandBet(playerHandEl(i), h.bet);
          refreshPlayerBadge(i);
        });
        shown.active = ev.handIndex;
        refreshHandStates(shown.active);
        break;
      }

      case 'houseTurn':
        shown.active = -1;
        refreshHandStates(-1);
        break;

      case 'reveal': {
        const flip = view.revealCard(shown.holeEl, ev.card);
        shown.house[1] = ev.card;
        shown.holeHidden = false;
        view.setTotal(houseHandEl(), badgeArgsForHouse()); // badge updates as the flip starts
        await flip;
        view.announce(`House reveals ${view.cardLabel(ev.card)}. Total ${handValue(shown.house).total}.`);
        break;
      }

      case 'houseStand':
        break;

      case 'houseBust':
        view.announce(`House busts with ${ev.total}.`);
        break;

      case 'settle':
        settles.push(ev);
        break;

      case 'gameOver':
        break;

      case 'newGame':
        break;

      default:
        break;
    }
  }
  await flush();

  if (settles.length) await showResults();
}

// ---------- results ----------

function describe(s, playerTotal, houseTotal) {
  switch (s.reason) {
    case 'blackjack': return ['Blackjack! You win!', 'blackjack'];
    case 'bothBlackjack': return ['Push: both have blackjack', 'push'];
    case 'houseBlackjack': return ['House has blackjack. You lose', 'lose'];
    case 'bothBust': return ['Push: you both bust', 'push'];
    case 'bust': return ['Bust! You lose', 'lose'];
    case 'houseBust': return ['House busts. You win!', 'win'];
    case 'higherTotal': return [`You win: ${playerTotal} beats ${houseTotal}`, 'win'];
    case 'lowerTotal': return [`You lose: ${houseTotal} beats ${playerTotal}`, 'lose'];
    default: return [`Push: ${playerTotal} each`, 'push'];
  }
}

async function showResults() {
  const results = settles;
  settles = [];
  const state = game.getState();
  const finalBankroll = results[results.length - 1].bankroll;

  // Per-hand outcome borders.
  results.forEach((r) => {
    const el = playerHandEl(r.handIndex);
    if (!el) return;
    const states = [r.outcome];
    if (shown.hands[r.handIndex]?.status === 'bust') states.push('bust');
    view.setHandState(el, states);
  });

  const net = results.reduce((sum, r) => sum + r.net, 0);
  let title, kind, detail;
  if (results.length === 1) {
    const total = state.hands[0].total;
    const houseTotal = state.house.total;
    [title, kind] = describe(results[0], total, houseTotal);
    detail = results[0].net === 0 ? 'Bet returned' : signedMoney(results[0].net);
  } else {
    const word = { win: 'win', lose: 'lose', push: 'push' };
    title = results.map((r) => `Hand ${r.handIndex + 1} ${word[r.outcome]}`).join(', ');
    kind = net > 0 ? 'win' : net < 0 ? 'lose' : 'push';
    detail = `Net ${net === 0 ? '$0' : signedMoney(net)}`;
  }

  await wait(400); // a beat after the final card/flip
  // The stake comes back to the table, so animate from the pre-bet bankroll for a correct +/- delta.
  els.bankroll.textContent = money(shown.roundStartBankroll);
  view.announce(`${title}. ${detail}.`);
  await Promise.all([
    view.showBanner(title, kind, detail),
    view.animateMoney(els.bankroll, shown.roundStartBankroll, finalBankroll),
  ]);
  setBankrollText(finalBankroll); // view rounds to whole dollars; restore cents if any

  if (state.phase === 'gameOver') {
    await wait(1200);
    els.goText.textContent = finalBankroll <= 0
      ? "You're out of money."
      : `You have ${money(finalBankroll)} left, which is under the ${money(MIN_BET)} minimum bet.`;
    view.showGameOver(true);
  }
}

// ---------- flow control ----------

async function runHouse() {
  while (game.getState().phase === 'houseTurn') {
    await wait(600);
    const step = game.stepHouse();
    if (!step.ok) { console.error(step.error); break; }
    await processEvents(step.events);
    if (step.done) break;
  }
}

function syncControls() {
  const state = game.getState();
  switch (state.phase) {
    case 'playerTurn': {
      view.showBetPanel(false);
      view.setActions(state.availableActions);
      const hit = $('.actions [data-action="hit"]');
      if (hit && !hit.hidden) hit.focus({ preventScroll: true });
      break;
    }
    case 'betting':
    case 'settled': {
      view.setActions([]);
      view.showBetPanel(true, { bankroll: state.bankroll });
      prepareBetInput(state);
      focusBetting();
      break;
    }
    default: // houseTurn, gameOver
      view.setActions([]);
      view.showBetPanel(false);
  }
}

/** Run one engine call and everything that follows it, with input locked. */
async function perform(fn) {
  if (busy) return;
  busy = true;
  try {
    view.setActions([]); // hide buttons while animating so nothing looks clickable
    await fn();
    await runHouse();
  } catch (err) {
    console.error(err);
  } finally {
    busy = false;
    try { syncControls(); } catch (err) { console.error(err); }
  }
}

function doAction(name) {
  if (busy) return;
  if (!game.availableActions().includes(name)) return;
  perform(async () => {
    const r = game[name]();
    if (!r.ok) { view.announce(r.error); return; }
    await processEvents(r.events);
  });
}

// ---------- betting UI ----------

// Focus the bet input between rounds. On touch devices that would pop up the keyboard,
// so focus the Deal button instead.
function focusBetting() {
  (isTouch() ? els.dealBtn : els.betInput).focus({ preventScroll: true });
}


function parseBet() {
  const raw = els.betInput.value.trim();
  if (raw === '') return { empty: true };
  const n = Number(raw);
  return { value: n };
}

function validateBet() {
  const bankroll = game.getState().bankroll;
  const b = parseBet();
  let error = null;
  if (b.empty) error = null;
  else if (!Number.isInteger(b.value)) error = 'Bet must be a whole number of dollars';
  else if (b.value < MIN_BET) error = `Minimum bet is ${money(MIN_BET)}`;
  else if (b.value > bankroll) error = `You only have ${money(bankroll)}`;
  const valid = !b.empty && !error;
  els.dealBtn.disabled = !valid;
  if (error) view.setBetHint(error, true);
  else view.setBetHint(`Minimum bet ${money(MIN_BET)}, maximum ${money(Math.floor(bankroll))}`, false);
  if (valid) view.setBetDisplay(b.value);
  return valid ? b.value : null;
}

function prepareBetInput(state) {
  const max = Math.floor(state.bankroll);
  const bet = lastBet <= max ? lastBet : max;
  els.betInput.max = String(max);
  els.betInput.value = String(Math.max(bet, Math.min(MIN_BET, max)));
  validateBet();
}

function setMaxBet() {
  els.betInput.value = String(Math.floor(game.getState().bankroll));
  validateBet();
}

// Touch / coarse-pointer devices: never focus the bet input (it would open the on-screen keyboard).
const isTouch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

function addToBet(amount) {
  const max = Math.floor(game.getState().bankroll);
  const cur = Number(els.betInput.value) || 0;
  els.betInput.value = String(Math.min(max, Math.floor(cur) + amount));
  validateBet();
}

function doDeal() {
  if (busy) return;
  const phase = game.getState().phase;
  if (phase !== 'betting' && phase !== 'settled') return;
  const bet = validateBet();
  if (bet == null) return;
  perform(async () => {
    const r = game.placeBet(bet);
    if (!r.ok) { view.setBetHint(r.error, true); return; }
    lastBet = bet;
    view.showBetPanel(false);
    shown = freshShown();
    await view.clearTable();
    await processEvents(r.events);
  });
}

function doRestart() {
  if (busy) return;
  perform(async () => {
    game.newGame();
    view.showGameOver(false);
    shown = freshShown();
    await view.clearTable();
    setBankrollText(game.getState().bankroll);
    view.setBetDisplay(0);
  });
}

// ---------- input wiring ----------

document.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (chip) {
    if (busy || chip.disabled) return;
    view.bumpChip(chip);
    if (chip.dataset.action === 'max') setMaxBet();
    else addToBet(Number(chip.dataset.value));
    return;
  }
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  switch (btn.dataset.action) {
    case 'hit': case 'stand': case 'double': case 'split': doAction(btn.dataset.action); break;
    case 'deal': doDeal(); break;
    case 'clear': if (!busy) { els.betInput.value = ''; validateBet(); if (!isTouch()) els.betInput.focus(); } break;
    case 'restart': doRestart(); break;
    default: break;
  }
});

els.betInput.addEventListener('input', () => { if (!busy) validateBet(); });

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const inInput = e.target instanceof HTMLInputElement;
  const onButton = e.target instanceof HTMLButtonElement;

  if (!els.gameOver.hidden) {
    if (key === 'n' || (key === 'Enter' && !onButton)) { e.preventDefault(); doRestart(); }
    return;
  }
  if (key === 'Enter') {
    if (onButton) return; // native button activation handles it
    if (!els.betPanel.hidden) { e.preventDefault(); doDeal(); }
    return;
  }
  if (key === 'm') {
    if (!els.betPanel.hidden && !busy) { e.preventDefault(); setMaxBet(); }
    return;
  }
  if (inInput) return;
  const map = { h: 'hit', s: 'stand', d: 'double', p: 'split' };
  if (map[key]) { e.preventDefault(); doAction(map[key]); }
});

// ---------- init ----------

// The HTML has no "Clear" control for the bet; add one if the page doesn't provide it.
if (!$('[data-action="clear"]')) {
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'btn';
  clear.dataset.action = 'clear';
  clear.textContent = 'Clear';
  els.betInput.before(clear);
}

{
  const state = game.getState();
  setBankrollText(state.bankroll);
  view.setBetDisplay(0);
  view.setActions([]);
  view.showGameOver(false);
  view.showBetPanel(true, { bankroll: state.bankroll });
  prepareBetInput(state);
  focusBetting();
}
})();
