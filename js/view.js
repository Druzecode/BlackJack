(function () {
'use strict';

// view.js — DOM + animation helpers. NO game rules live here.
// Card shape matches engine.js: { rank: 'A'|'2'..'10'|'J'|'Q'|'K', suit: 'hearts'|'diamonds'|'clubs'|'spades' }.
// A face-down card the UI doesn't know yet is passed as null (engine's hole-card deal event has card: null).
// Every animated helper returns a Promise that resolves when the animation ends (immediately under
// prefers-reduced-motion). See design/DESIGN.md §6 for the API summary.

const SUIT_GLYPH = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
const SUIT_NAME = { hearts: 'Hearts', diamonds: 'Diamonds', clubs: 'Clubs', spades: 'Spades' };
const RANK_NAME = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };
const ACTIONS = ['hit', 'stand', 'double', 'split'];
const HAND_STATES = ['active', 'done', 'win', 'lose', 'push', 'bust'];
const BANNER_KINDS = ['win', 'lose', 'push', 'blackjack'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Resolve after ms (0 under reduced motion unless force). */
const wait = (ms, force = false) =>
  new Promise((res) => (prefersReducedMotion() && !force ? res() : setTimeout(res, ms)));

/** Resolve on the first `event` from el (filtered), or after fallbackMs; immediately if reduced motion. */
function once(el, event, fallbackMs, filter = () => true) {
  if (prefersReducedMotion()) return Promise.resolve();
  return new Promise((res) => {
    let done = false;
    const finish = () => { if (done) return; done = true; el.removeEventListener(event, on); clearTimeout(t); res(); };
    const on = (e) => { if (e.target === el && filter(e)) finish(); };
    const t = setTimeout(finish, fallbackMs);
    el.addEventListener(event, on);
  });
}

const cssMs = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : fallback;
};

function cardLabel(card) {
  if (!card) return 'Face-down card';
  return `${RANK_NAME[card.rank] || card.rank} of ${SUIT_NAME[card.suit]}`;
}

function fillFace(el, card) {
  const face = $('.card__face', el);
  face.textContent = '';
  el.classList.remove('card--red');
  if (!card) return;
  const g = SUIT_GLYPH[card.suit];
  const big = ['J', 'Q', 'K', 'A'].includes(card.rank);
  if (card.suit === 'hearts' || card.suit === 'diamonds') el.classList.add('card--red');
  const corner = (pos) =>
    `<span class="card__corner card__corner--${pos}"><span class="card__rank">${card.rank}</span><span class="card__suit">${g}</span></span>`;
  face.innerHTML = `${corner('tl')}<span class="card__center${big ? ' card__center--face' : ''}" data-rank="${card.rank}">${g}</span>${corner('br')}`;
  el.dataset.rank = card.rank;
  el.dataset.suit = card.suit;
}

/** Build a card element (not attached). card may be null for an unknown face-down card. */
function createCardEl(card, { faceDown = false } = {}) {
  const el = document.createElement('div');
  el.className = 'card' + (faceDown ? ' is-facedown' : '');
  el.setAttribute('role', 'img');
  el.innerHTML = '<div class="card__inner"><div class="card__face"></div><div class="card__back"></div></div>';
  fillFace(el, card);
  el.setAttribute('aria-label', faceDown ? 'Face-down card' : cardLabel(card));
  return el;
}

/** Record the card count on a `.hand__cards` (CSS uses --n to overlap long hands) and flag long hands. */
function setCount(cardsEl) {
  const n = cardsEl.children.length;
  cardsEl.style.setProperty('--n', String(Math.max(n, 1)));
  cardsEl.closest('.hand')?.classList.toggle('hand--long', n >= 6);
}

/** Slide siblings smoothly when layout shifts (FLIP). */
function flipShift(els, before) {
  if (prefersReducedMotion()) return;
  els.forEach((el, i) => {
    const a = before[i], b = el.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (el.animate && (dx || dy)) {
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  });
}

/**
 * Append a card to a `.hand__cards` element, animating from #shoe. Resolves with the card element.
 * opts: { faceDown, delay (ms) }
 */
function dealCard(handCardsEl, card, { faceDown = false, delay = 0 } = {}) {
  const el = createCardEl(card, { faceDown });
  const siblings = [...handCardsEl.children];
  const before = siblings.map((s) => s.getBoundingClientRect());
  handCardsEl.appendChild(el);
  setCount(handCardsEl);
  flipShift(siblings, before);
  if (prefersReducedMotion()) return Promise.resolve(el);

  const shoe = $('#shoe');
  if (shoe) {
    const s = shoe.getBoundingClientRect(), c = el.getBoundingClientRect();
    el.style.setProperty('--deal-x', `${s.left + s.width / 2 - (c.left + c.width / 2)}px`);
    el.style.setProperty('--deal-y', `${s.top + s.height / 2 - (c.top + c.height / 2)}px`);
  }
  el.style.setProperty('--deal-delay', `${delay}ms`);
  el.classList.add('is-dealing');
  return once(el, 'animationend', cssMs('--t-deal', 450) + delay + 150).then(() => {
    el.classList.remove('is-dealing');
    el.style.removeProperty('--deal-delay');
    return el;
  });
}

/** Flip a face-down card face-up showing `card` (the hole-card reveal). */
function revealCard(cardEl, card) {
  fillFace(cardEl, card);
  cardEl.setAttribute('aria-label', cardLabel(card));
  if (!cardEl.classList.contains('is-facedown')) return Promise.resolve();
  const inner = $('.card__inner', cardEl);
  const p = once(inner, 'transitionend', cssMs('--t-flip', 550) + 150, (e) => e.propertyName === 'transform');
  cardEl.classList.remove('is-facedown');
  return p;
}

/**
 * Update a hand's total badge. { total, soft, hidden, bust, blackjack }.
 * hidden: house with hole card down → shows "N + ?" (total = visible card value).
 * Pass total = null to remove the badge.
 */
function setTotal(handEl, { total, soft = false, hidden = false, bust = false, blackjack = false } = {}) {
  const meta = $('.hand__meta', handEl);
  let badge = $('.total-badge', meta);
  if (total == null) { badge?.remove(); return; }
  if (!badge) { badge = document.createElement('span'); meta.prepend(badge); }
  const text = hidden ? `${total} + ?` : String(total);
  const changed = badge.textContent !== text;
  badge.className = 'total-badge' +
    (hidden ? ' total-badge--hidden' : '') + (bust ? ' total-badge--bust' : '') +
    (blackjack ? ' total-badge--blackjack' : '') +
    (soft && !hidden && !bust && !blackjack ? ' total-badge--soft' : '');
  badge.textContent = text;
  badge.setAttribute('aria-label',
    blackjack ? 'Blackjack, 21' : bust ? `Bust, ${total}` : hidden ? `Showing ${total}` : `${soft ? 'Soft ' : ''}${total}`);
  if (changed && !prefersReducedMotion()) {
    badge.classList.add('is-pop');
    badge.addEventListener('animationend', () => badge.classList.remove('is-pop'), { once: true });
  }
}

/**
 * Set hand visual state. state: one of 'active'|'done'|'win'|'lose'|'push'|'bust', an array of them
 * (e.g. ['done','bust']), or null to clear. 'active' also sets aria-current.
 */
function setHandState(handEl, state = null) {
  const list = state == null ? [] : [].concat(state);
  HAND_STATES.forEach((s) => handEl.classList.toggle(`is-${s}`, list.includes(s)));
  if (list.includes('active')) handEl.setAttribute('aria-current', 'true');
  else handEl.removeAttribute('aria-current');
}

/** Show the bet amount under a hand (null/0 hides it). */
function setHandBet(handEl, amount) {
  let el = $('.hand__bet', handEl);
  if (!amount) { el?.remove(); return; }
  if (!el) { el = document.createElement('span'); el.className = 'hand__bet'; $('.hand__meta', handEl).append(el); }
  el.textContent = `$${amount}`;
}

function buildHand(index) {
  const h = document.createElement('div');
  h.className = 'hand';
  h.dataset.hand = String(index);
  h.setAttribute('aria-label', `Hand ${index + 1}`);
  h.innerHTML = '<div class="hand__cards"></div><div class="hand__meta"></div>';
  return h;
}

/** Replace the contents of the player hands container with `count` empty hands. Returns the hand elements. */
function renderHands(container = $('#player-hands'), count = 1) {
  container.textContent = '';
  container.classList.toggle('hands--split', count > 1);
  const hands = Array.from({ length: count }, (_, i) => container.appendChild(buildHand(i)));
  return hands;
}

/** Hand elements of the player container, in order. */
const getHands = (container = $('#player-hands')) => $$('.hand', container);
const getHouseHand = () => $('#house-hand');
const getHandCardsEl = (handEl) => $('.hand__cards', handEl);

/**
 * Split: create a new hand after `handIndex` and move that hand's last card into it.
 * Resolves with the two hand elements [original, new].
 */
function splitHand(container = $('#player-hands'), handIndex = 0) {
  const hands = getHands(container);
  const from = hands[handIndex];
  const cardsEl = getHandCardsEl(from);
  const moving = cardsEl.lastElementChild;
  const allCards = $$('.card', container);
  const before = allCards.map((c) => c.getBoundingClientRect());
  const added = buildHand(handIndex + 1);
  from.after(added);
  if (moving) getHandCardsEl(added).appendChild(moving);
  setCount(getHandCardsEl(from)); setCount(getHandCardsEl(added));
  getHands(container).forEach((h, i) => { h.dataset.hand = String(i); h.setAttribute('aria-label', `Hand ${i + 1}`); });
  container.classList.add('hands--split');
  flipShift(allCards, before);
  return wait(260).then(() => [from, added]);
}

/** Show the result banner. kind: 'win'|'lose'|'push'|'blackjack'. */
function showBanner(text, kind = 'win', detail = '') {
  const b = $('#banner');
  BANNER_KINDS.forEach((k) => b.classList.remove(`banner--${k}`));
  b.classList.add(`banner--${kind}`);
  $('.banner__title', b).textContent = text;
  $('.banner__detail', b).textContent = detail;
  b.classList.add('is-visible');
  return once(b, 'transitionend', cssMs('--t-banner', 380) + 100, (e) => e.propertyName === 'opacity');
}

function hideBanner() {
  const b = $('#banner');
  if (!b.classList.contains('is-visible')) return Promise.resolve();
  const p = once(b, 'transitionend', cssMs('--t-banner', 380) + 100, (e) => e.propertyName === 'opacity');
  b.classList.remove('is-visible');
  return p;
}

const fmt = (n) => `$${Math.round(n)}`;

/** Count a money element (e.g. #bankroll) from → to, flash green/red and float a +/- delta. */
function animateMoney(el, from, to, { duration = 700 } = {}) {
  const diff = to - from;
  el.classList.remove('is-up', 'is-down');
  if (diff === 0 || prefersReducedMotion()) { el.textContent = fmt(to); return Promise.resolve(); }
  void el.offsetWidth; // restart CSS animation
  el.classList.add(diff > 0 ? 'is-up' : 'is-down');
  const stat = el.closest('.stat');
  if (stat) {
    const d = document.createElement('span');
    d.className = `delta delta--${diff > 0 ? 'up' : 'down'}`;
    d.textContent = `${diff > 0 ? '+' : '-'}$${Math.abs(Math.round(diff))}`;
    stat.appendChild(d);
    d.addEventListener('animationend', () => d.remove(), { once: true });
    setTimeout(() => d.remove(), 1500);
  }
  return new Promise((res) => {
    const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / duration), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(from + diff * e);
      if (k < 1) requestAnimationFrame(tick);
      else { el.textContent = fmt(to); res(); }
    };
    requestAnimationFrame(tick);
  });
}

/** Set the bet display (#bet) without animation. */
function setBetDisplay(amount) { $('#bet').textContent = fmt(amount); }

/** Show only the valid action buttons (subset of 'hit'|'stand'|'double'|'split'). [] hides the whole group. */
function setActions(valid = []) {
  const group = $('.actions');
  ACTIONS.forEach((a) => {
    const btn = $(`[data-action="${a}"]`, group);
    if (!btn) return;
    const show = valid.includes(a);
    if (show && btn.hidden && !prefersReducedMotion()) {
      btn.classList.add('is-entering');
      btn.addEventListener('animationend', () => btn.classList.remove('is-entering'), { once: true });
    }
    btn.hidden = !show;
  });
  group.hidden = valid.length === 0;
}

/** Show/hide the bet panel (between rounds). Optionally disable chips above `bankroll`. */
function showBetPanel(show, { bankroll } = {}) {
  $('#bet-panel').hidden = !show;
  if (show && bankroll != null) {
    $$('.chip').forEach((c) => { c.disabled = Number(c.dataset.value) > bankroll; });
  }
}

/** Bump a chip button (feedback on click). */
function bumpChip(chipEl) {
  chipEl.classList.remove('is-added');
  void chipEl.offsetWidth;
  chipEl.classList.add('is-added');
  chipEl.addEventListener('animationend', () => chipEl.classList.remove('is-added'), { once: true });
}

/** Bet hint / validation message under the bet input. */
function setBetHint(text, isError = false) {
  const h = $('#bet-hint');
  h.textContent = text;
  h.classList.toggle('is-error', isError);
  $('#bet-input')?.setAttribute('aria-invalid', String(isError));
}

/** Politely announce text to screen readers via #sr-log. */
function announce(text) {
  const log = $('#sr-log');
  if (!log) return;
  log.textContent = '';
  setTimeout(() => { log.textContent = text; }, 30);
}

/** Sweep all cards off the table (to the left), then empty hands, hide banner, reset to one empty player hand. */
async function clearTable() {
  hideBanner();
  // drop result borders/bet labels right away so empty hand frames don't linger while cards sweep off
  $$('#table .hand').forEach((h) => { setHandState(h, null); $('.hand__bet', h)?.remove(); $('.total-badge', h)?.remove(); });
  const cards = $$('#table .hand .card');
  if (cards.length && !prefersReducedMotion()) {
    const anims = cards.map((c, i) => c.animate(
      [{ transform: 'none', opacity: 1 }, { transform: 'translate(-60vw, -10vh) rotate(-18deg)', opacity: 0 }],
      { duration: 380, delay: i * 40, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished.catch(() => {}));
    // timeout guard: animations can stall in background tabs
    await Promise.race([Promise.all(anims), wait(380 + cards.length * 40 + 200)]);
  }
  const house = getHouseHand();
  getHandCardsEl(house).textContent = '';
  setCount(getHandCardsEl(house));
  setTotal(house, { total: null });
  setHandState(house, null);
  renderHands($('#player-hands'), 1);
}

/** Show/hide the game-over modal (focus moves to the restart button on show). */
function showGameOver(show = true) {
  const o = $('#gameover');
  o.hidden = !show;
  if (show) $('[data-action="restart"]', o)?.focus();
}

globalThis.BJ = globalThis.BJ || {};
globalThis.BJ.view = { prefersReducedMotion, wait, cardLabel, createCardEl, dealCard, revealCard, setTotal, setHandState, setHandBet, renderHands, getHands, getHouseHand, getHandCardsEl, splitHand, showBanner, hideBanner, animateMoney, setBetDisplay, setActions, showBetPanel, bumpChip, setBetHint, announce, clearTable, showGameOver };
})();
