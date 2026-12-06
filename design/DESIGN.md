# Blackjack — Web Design Spec

Vanilla HTML/CSS/JS, no build, no external fonts/images. Implementation: `css/styles.css`. Visual reference: `design/mockup.html` (`?state=bet|banner|gameover|deal` previews other states).

## 1. Visual direction
Felt-table feel, kept clean: a deep green radial-gradient background, a thin gold-outlined rounded "table" panel, paper-white cards, gold accents for primary actions. Flat panels with soft shadows; no textures or images.

**Tokens** (all in `:root`): `--felt-900/800/700/600`, `--ink`, `--ink-dim`, `--card-paper`, `--card-ink`, `--suit-red #c62839`, `--gold`, `--gold-deep`, `--win #4cd68a`, `--lose #ff6b6b`, `--push #8ec5ff`, `--focus #ffd75e`, `--panel`, `--panel-border`, spacing `--space-1…6`, radii `--radius`, `--radius-card`, motion `--t-deal 450ms`, `--t-flip 550ms`, `--t-fast 160ms`, `--t-banner 380ms`, `--ease-out`, `--ease-spring`.

**Typography** (system only): UI `--font-ui` (system-ui stack); card ranks `--font-card` (Georgia/serif); numbers `--font-num` (ui-monospace/Consolas, tabular figures so money doesn't jitter).

## 2. Card (HTML/CSS only)
Size: `--card-w: clamp(56px, 16vw, 112px)`, 5:7 ratio (`--card-h`). Everything inside is sized in `em` off `font-size: calc(var(--card-w)*.2)`, so a card scales by changing `--card-w` only. Hands overlap by `--card-overlap`.

```html
<div class="card card--red" data-rank="K" data-suit="♥" role="img" aria-label="King of ♥">
  <div class="card__inner">
    <div class="card__face">
      <span class="card__corner card__corner--tl"><span class="card__rank">K</span><span class="card__suit">♥</span></span>
      <span class="card__center card__center--face" data-rank="K">♥</span>  <!-- --face only for J Q K A -->
      <span class="card__corner card__corner--br"><span class="card__rank">K</span><span class="card__suit">♥</span></span>
    </div>
    <div class="card__back"></div>
  </div>
</div>
```
- `card--red` for ♥ ♦ (omit for ♠ ♣). `10` is used as the rank string (not "T").
- State classes on `.card`: `is-facedown` (shows back; removing it animates the flip), `is-dealing` (plays deal-in; JS removes on `animationend`).
- Back: blue diagonal-lattice with gold inset border and ♠ emblem.
- Suit glyphs are text; give `aria-label` full names (e.g. "King of Hearts"), `role="img"`.

## 3. Layout (mobile-first, single column, max 960px)
```
.app
├─ header.topbar  (h1.title, .stats > .stat ×2 [#bankroll, #bet]  — .stat__label/.stat__value)
├─ main.table#table
│   ├─ .shoe#shoe            (decorative card pile, top-right; deal origin)
│   ├─ section.area.area--house  > h2.area__label + .hand#house-hand
│   ├─ .banner#banner        (role=status aria-live=polite; centered over table)
│   └─ section.area.area--player > h2.area__label + .hands#player-hands
├─ footer.controls
│   ├─ .actions[role=group]  (.btn[data-action=hit|stand|double|split])
│   └─ .bet-panel#bet-panel  (.chips > .chip[data-value], .bet-row > input.bet-input + .btn[data-action=deal], p.bet-hint#bet-hint)
└─ .overlay#gameover > .modal  (.btn[data-action=restart])
```
**Hand**: `.hand > .hand__cards (cards) + .hand__meta (.total-badge, .hand__bet)`.
- Hand state classes: `is-active` (gold border + pulse), `is-done`, `is-bust`, `is-win`, `is-lose`, `is-push`.
- Split: add `hands--split` to `.hands`; inactive hands dim to 60%. One `.hand` per split hand (`data-hand="0|1"`); put `aria-current="true"` on the active one.
- **Total badge**: `.total-badge` + optional `--soft` (adds "soft"), `--blackjack` (gold), `--bust` (red), `--hidden` (house while hole card down; text like `9 + ?`).
- **Actions**: only valid buttons are in the DOM visible; invalid ones get the `hidden` attribute (`[hidden]` is `display:none !important`). Newly shown buttons may add `is-entering`. Hit is `btn--primary`.
- **Bet panel**: visible only between rounds (hide `.actions` then, and vice versa). Chips add to the bet; input is the exact amount (`min=5`, integer). Chips whose value exceeds the bankroll get `disabled`. Validation message in `.bet-hint` (+`is-error`, and `aria-invalid="true"` on input). Bankroll `.stat__value` shows `$N`.
- **Banner**: set text in `.banner__title`/`.banner__detail`, add one of `banner--win|lose|push|blackjack`, then add `is-visible`. Remove `is-visible` on next round start. For two split hands, one banner with a summary ("Hand 1 win, Hand 2 lose · net +$0") and per-hand `is-win/lose/push` borders.
- **Game over**: remove `hidden` from `#gameover` (focus moves to the restart button).

## 4. Animation spec
| Event | Spec |
|---|---|
| Deal / Hit | Card appended with `is-dealing` (+ `is-facedown` if hole card). JS sets `--deal-x`/`--deal-y` = shoe center − card final center (px) and `--deal-delay` = `n × var(--deal-stagger)` (220ms) for the opening 4-card deal order (player, house, player, house-hole). 450ms `--ease-out`: slide + rotate −14°→0 + scale .7→1. |
| Flip | Remove `is-facedown`; 550ms rotateY via transition on `.card__inner`. Used for house hole-card reveal. Update house badge after ~300ms (mid-flip), add `is-pop` to badge. |
| Total change | `.total-badge.is-pop` 280ms scale pop (remove on `animationend`). |
| Bet chip | `.chip.is-added` 260ms bump. |
| Bankroll | `.stat__value.is-up` / `.is-down` 900ms color flash + scale; optionally append `<span class="delta delta--up|down">+$20</span>` into `.stat` (floats up 1.1s, remove on `animationend`). |
| Result banner | `.is-visible`: 380ms fade + spring scale .9→1. Give house a ~400ms beat after the final flip/hit before showing. |
| Game-over | Overlay fades 300ms, modal springs in 420ms. |
| Active hand | Border + 1.8s soft glow pulse. |

**Reduced motion**: `@media (prefers-reduced-motion: reduce)` forces all animation/transition durations to ~0 — cards appear in place, flips are instant, pulse replaced by a static glow, banner just appears. JS must not depend on timers for correctness: rely on `animationend`/`transitionend` *with a fallback timeout*, or skip waiting entirely when `matchMedia('(prefers-reduced-motion: reduce)').matches`.

## 5. Accessibility
- **Keyboard**: `H` Hit, `S` Stand, `D` Double, `P` Split (only when that action is visible), `M` Max bet (bet panel only; also works while the bet input is focused), `Enter` Deal (when bet input/panel focused or no other control focused), `Esc`/none otherwise; `N` or Enter on game-over = Play again. Ignore shortcuts when typing in the bet input or with Ctrl/Meta/Alt. Show hints via `<kbd>` in buttons (hidden on touch/narrow screens).
- **Focus**: `:focus-visible` 3px `--focus` outline (yellow, >3:1 on felt and on buttons). All controls are real `<button>`/`<input>`; tab order = actions/bet panel. Move focus sensibly: to Deal/bet input at round start, to Hit after dealing, to "Play again" on game over.
- **Live regions**: `#banner` is `role="status" aria-live="polite"` for results. Also announce card draws/totals via a visually-hidden `.sr-only` `aria-live="polite"` region (e.g. "You drew 8 of Clubs. Total 19. House shows 9.") — add one `<div class="sr-only" id="sr-log" aria-live="polite">` to the page.
- **Contrast**: body text `--ink` on felt ≥ 12:1; `--ink-dim` ≥ 5:1; gold button uses dark text (`#2b1d00`) ≥ 8:1; red suits `#c62839` on paper ≈ 5.3:1. Win/lose are never color-only — banner text, badge text and borders accompany them.
- Touch targets ≥ 48px for buttons, 56px for chips. Card faces carry `aria-label`; face-down cards should use `aria-label="Face-down card"`.

## 6. `js/view.js` API (presentation only, no rules)
Card objects are the engine's: `{rank:'A'|'2'..'10'|'J'|'Q'|'K', suit:'hearts'|'diamonds'|'clubs'|'spades'}`; `null` = unknown face-down card (engine hole-card deal event). All animated helpers return a Promise and resolve immediately under `prefers-reduced-motion` (with timeout fallbacks otherwise).

| Function | Purpose |
|---|---|
| `createCardEl(card, {faceDown})` | Build a detached card element |
| `dealCard(handCardsEl, card, {faceDown, delay})` → `Promise<cardEl>` | Append + slide from `#shoe`; existing cards glide aside |
| `revealCard(cardEl, card)` | Fill face + flip up (hole card) |
| `setTotal(handEl, {total, soft, hidden, bust, blackjack})` | Badge; `hidden` → "N + ?"; `total:null` removes it |
| `setHandState(handEl, state or state[] or null)` | `'active'`, `'done'`, `'win'`, `'lose'`, `'push'`, `'bust'` |
| `setHandBet(handEl, amount)` | Per-hand bet label |
| `renderHands(container?, count)` → hand els | Reset player hands (default `#player-hands`); `count>1` adds `hands--split` |
| `splitHand(container?, handIndex)` → `Promise<[orig,new]>` | Insert new hand after `handIndex`, move its last card into it |
| `getHands()`, `getHouseHand()`, `getHandCardsEl(handEl)` | Lookups |
| `showBanner(text, kind, detail?)` / `hideBanner()` | kind: `win`, `lose`, `push`, `blackjack` |
| `animateMoney(el, from, to, {duration})` | Count-up + flash + floating delta (`#bankroll`) |
| `setBetDisplay(n)` | `#bet` text |
| `setActions(['hit','stand',...])` | Show only valid buttons; `[]` hides the group |
| `showBetPanel(show, {bankroll})` | Toggle bet panel; disables chips above bankroll |
| `bumpChip(chipEl)`, `setBetHint(text, isError)` | Bet UI feedback |
| `announce(text)` | Screen-reader live region `#sr-log` |
| `clearTable()` | Sweep cards away, reset house + one empty player hand, hide banner |
| `showGameOver(show)` | Toggle game-over modal, focus Play again |
| `prefersReducedMotion()`, `wait(ms)` | Utilities |

Page shell is `index.html` (betting state: bet panel visible, actions hidden, one empty player hand). Required element ids: `#bankroll #bet #shoe #house-hand #player-hands #banner #bet-panel #bet-input #bet-hint #sr-log #gameover`; buttons by `data-action` (`hit stand double split deal restart`); chips by `.chip[data-value]`.

## 7. QA revisions
- Banner is now **in flow** between the two hands (reserved height, fades/scales in) instead of an overlay, so it never covers cards or totals.
- `.controls` has a constant `min-height` so the table doesn't jump between bet panel and action buttons.
- Card width also scales with viewport height (`min(16vw, 10.5vh)`) so the whole table fits in ~768px-tall windows.
- Header label is "Bet" (total wagered, incl. doubles/splits), not "Bet per hand".
- Split result hands (`is-win/lose/push`) are never dimmed; `clearTable()` strips borders/badges immediately.
