## Blackjack 

This project started as a C project for a second-term, freshman C programming course in... well, a long time ago.  At some point, the original code was directly ported to C# to make it easier to run.

./Dotnet/Blackjack folder (open ./Dotnet/Blackjack.sln)

Recently, the game was ported to Python in an effort to run it on a TI-84 Plus CE graphing calculator.  Most of the original structure has remained the same with added tests, support for different display sizes, and some optimizations.

./Python folder

From inside `Python/`:

    pytest                  # run all tests
    python Blkjack.py       # run the program

**Build Executable using PyInstaller**

1. Install the PyInstaller package

    pip install pyinstaller

2. Build the executable

    pyinstaller --onefile BlkJack.py   (run from Python/)


## Web version (repo root)

A static browser version (vanilla HTML/CSS/JS, no build step, no backend). The game rules live in `js/engine.js`, a DOM-free script (exposed as `BJ.engine`) with tests in `tests/`. The scripts are loaded in order by `index.html`: `engine.js`, `view.js`, `main.js`.

**Play locally**

Just double-click `index.html`. The scripts are plain (non-module) scripts, so the game works straight from `file://` with no server.

You can also serve the repo root over http:

    python -m http.server
    # or
    npx serve .

then open the printed URL (e.g. http://localhost:8000).

**Keyboard:** `H` hit, `S` stand, `D` double, `P` split, `Enter` deal, `M` bet everything (Max), `N` play again after game over.

**Run the tests** (Node 18+, no dependencies to install)

    npm test

**Host on GitHub Pages**

1. Push to GitHub.
2. Repository Settings → Pages.
3. Under "Build and deployment", choose Source: *Deploy from a branch*.
4. Select branch `main` and folder `/ (root)`, then Save.

The empty `.nojekyll` file tells Pages to serve the files as they are.

### Repository layout

- `index.html`, `css/`, `js/` - the website (`js/engine.js` rules, `js/view.js` DOM/animation, `js/main.js` controller)
- `tests/` - engine tests (`npm test`)
- `design/` - design spec and static mockup
- `Dotnet/` - the original C# game
- `Python/` - the Python port

### House rules

- Single 52-card deck, shuffled (Fisher-Yates) at the start and again at the start of any round after more than 40 cards have been used. If the deck runs out mid-round, the cards not on the table are reshuffled.
- Start with $100. Bets are whole dollars, minimum $5, maximum your bankroll. The game ends when your bankroll drops below $5.
- Two cards each; the house's second card stays hidden until the house plays.
- Hit, Stand, Double, Split:
  - **Double:** first two cards only, total of 10 or 11, and you must be able to cover the extra bet. You get exactly one more card.
  - **Split:** first two cards of the same rank, and you must be able to cover a second bet. No re-splitting. Each hand gets a second card and is played in turn; doubling is allowed on a split hand.
- A hand stands automatically at 21. A busted hand is over. There is no card limit.
- The house always plays out, even if you busted. It hits below 17 and stands on all 17s (including soft 17).
- Settlement, in order, for each hand:
  1. **Blackjack** (a 2-card 21, not on a split hand) pays 3:2. Blackjack on both sides is a push. A house blackjack beats everything else.
  2. **Both bust** is a push.
  3. If only you bust you lose; if only the house busts you win.
  4. Otherwise the higher total wins. Equal totals are a push, regardless of how many cards each side used.
- Blackjack pays 3:2, rounded up to the nearest whole dollar (a $5 bet wins $8), so the bankroll is always whole dollars.

### Port notes

The web engine is ported from `Dotnet/Blackjack/Game.cs` and deliberately fixes these problems in the C# version:

- **Aces:** the C# only recounts totals in two passes, so hands with several aces can come out wrong. The port counts aces as 1 and promotes one to 11 when it fits, giving a correct `{total, soft}`.
- **Shuffle:** `Random.Next(0, 51)` never picks card 51, and 300 random swaps are biased. The port uses Fisher-Yates with an injectable RNG.
- **Deck exhaustion:** the C# has no handling for a deck that runs out mid-round (it would crash). The port reshuffles the cards not in play.
- **Minimum bet:** the C# says bets of $5 or less are invalid but accepts exactly $5. The port accepts $5 and rejects non-integers.
- **Five-card rule and fewer-cards tiebreak:** the C# has a five-card rule (with bugs: it uses `total < 21` and its house-wins branch can never fire) and a fewer-cards tiebreak on equal totals. Both are intentionally dropped in the web version; equal totals are simply a push.
- **Split:**
  - The C# ignores a split choice on split hands, so re-splitting isn't properly blocked.
  - One `bet` is shared by reference between both hands, so doubling one hand changes the other.
  - Funds checks ignore earlier doubles.
  - A split 21 counted as a blackjack and paid 3:2.
  - The port keeps a separate bet per hand, blocks re-splitting and pays a split 21 at 1:1.
- **Doubling:** the C# adds the new card to a stale total. The port recomputes totals from the cards.
- **Hand size:** the C# hand array holds only 5 cards. The web version has no card limit (it draws from a reshuffled deck if needed).
- **Deal order:** the web version deals player, house, player, house (hidden). The C# deals two to the player, then two to the house.
