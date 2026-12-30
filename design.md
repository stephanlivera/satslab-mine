# Block Miner: design doc

- **Pitch:** You against the whole network. Tap to hash, get under the target line, bank the block. 64 blocks, four halvings, about two and a half minutes.
- **Host:** `https://mine.satslab.cc` (static). **Status:** design only. The numbers in §3, §4 and §7 come from a Node prototype of the §3 engine, and they double as test fixtures.

**Decisions that shape the rest**
- **Someone always finds the block.** The network never waits, so a run cannot stall. Tapping changes *who* wins, and difficulty keeps the clock.
- **Score is BTC mined, gross.** Buying rigs never lowers your score, so there is never a reason to hoard.
- **Luck is dealt per block, not per tap.** Each height has a fixed amount of work you need and a fixed amount the network needs (§3). This is statistically identical to real mining, and it makes the Daily fair.
- **Events are measured in blocks, not seconds.** Everyone's Fee Frenzy covers the same heights.
- **Three upgrade slots, always on screen.** No shop or menus.

## 1. Core loop & controls
**Flow:** Menu → `Genesis is already mined. Tap to mine block 1.` → the first press starts the clock → 64 blocks → end card → `R` for another.

| Action | Phone | Desktop |
|---|---|---|
| **Hash (tap)** | Tap the stream or the big `HASH` button, both thumbs allowed | `Space`, or click the stream |
| **Hash (hold)** | Keep pressing | Keep `Space` or the mouse button down |
| **Buy upgrade** | Tap a slot, even with the other thumb down | `1` `2` `3`, or click |
| Explorer / pause / mute / restart | Tap the strip / HUD icons | `E` / `P` or `Esc` / `M` / `R` |

- **Tap = 1.5 rolls of work.** Presses closer than 83 ms to the last accepted one are ignored (12/s cap, all sources combined).
- **Hold = 4 rolls/s at 1.0 work,** starting 220 ms after the press, which itself counts as a tap. Holding is close to a 3 taps/s player (§3), so it is a real accessibility option.
- **Rigs also hash by themselves,** so the stream is never empty. Tapping is always the larger part of your hashrate at 3 taps/s or more.
- Ignore `event.repeat`; `preventDefault` on `Space`; blur focused buttons at run start. Stream and button use `touch-action: none`, `user-select: none`, `setPointerCapture`, and suppress `contextmenu`.
- **Back** (the phone's button or gesture) goes one step out: explorer, run (pauses), menu, site. Before the first press the `PAUSE` button reads `MENU`, and `Esc` leaves too.
- `(R)`-style key hints are hidden on devices without a mouse or trackpad.
- Blur or a hidden tab releases every input and pauses. Resuming takes a press, then a 1 s countdown.

**Block resolution**
1. **You get under the target first:** block found. Reward banks instantly and the next block starts on the same tick. No dead time.
2. **The network gets there first:** its block takes **250 ms to propagate**, and you may still hash. Miss that window and it is confirmed as `NET`: 0 for you (or a pool share).
3. **Both within 250 ms, in either order: ORPHAN RACE.** `FORK!` freezes the stream for 0.4 s, then both sides hash at a target 3x easier. First hit keeps the block; the loser's block goes stale. This compresses the real rule: the next block decides which tip survives.

**Modes**
- **Sprint (default):** heights 1–64, random seed.
- **Daily Challenge:** the same 64 blocks with seed `"mine-v1:" + "YYYY-MM-DD"` (UTC). Events, fees, network luck and your luck are identical for everyone. Only the first attempt is ranked, and it counts as spent once block 8 is confirmed. Replays are labelled `PRACTICE` on the ready screen, end card, PNG and copy text.
  - **Par:** the page runs the Casual bot (§7) on today's seed, which takes under 1 ms, and shows `Par today: 1,028 BTC`. A lucky or unlucky day therefore moves everyone's bar equally.
- **Career (endless):** the same rules past block 64, with halvings every 64 blocks. One save, written after every block; no offline income; auto-pauses after 45 s without input. Block 21,000 is the last one, roughly 18 hours of play.

## 2. Difficulty & halvings
**Compressed timetable:** 8 game blocks stand for 2,016 real ones, and 16 for 210,000. As in Bitcoin, the *first block of the new period* pays the new subsidy: block 16 is the first at 25 BTC, and **block 64 is the only one at 3.125**, so it is the finish line.

| Heights | Subsidy | Mean base fee | Frenzy fee (4–8x) | Hardware price |
|---|---|---|---|---|
| 1–15 | 50 | 1.0 | 4–8 | 100% |
| 16–31 | 25 | 1.5 | 6–12 | 60% |
| 32–47 | 12.5 | 2.0 | 8–16 | 36% |
| 48–63 | 6.25 | 3.0 | 12–24, **beats the subsidy** | 22% |
| 64 (Career: 64+) | 3.125, then halves every 64 | 4.0 | 16–32 | 13% |

- **Retarget:** when the next height is a multiple of 8, `D *= clamp(3.5 s / average block time, 0.5, 2)`. Real Bitcoin clamps to 4x; 2x keeps the pace steadier.
- **Banner (1.8 s, over the top of the stream, never blocks input):** `DIFFICULTY +38% · last 8 blocks took 2.5 s each, target 3.5 s`. The target line slides down over 600 ms. If blocks were slow, it reads `DIFFICULTY −18%` in green and the line slides up.
- **Direction:** about 9 in 10 retargets go up, because hashrate keeps growing. Casual sees 0.7 drops per run on average.
- **Halving (1.6 s):** one orange flash, the subsidy splits in two (`25 → 12.5`), a fanfare, and one line from the list below. Hardware gets **40% cheaper**, which is the catch-up mechanic.
  - 16: `Half the pay. Same work.` / 32: `Rigs get cheaper. So does your block.` / 48: `Fees are starting to matter.` / 64: `One block at 3.125. Make it yours.`
- **The HUD reward chip** always shows subsidy and fees as two stacked segments, orange and cyan. Players see fees take over without being told.

## 3. Engine, math & balance
**Units.** 1 unit of work = 2^20 hashes, so the network opens at a plausible 2009-sized ~9 MH/s. Displayed difficulty is `D / 40`, starting at 1.00. Money is integer sats. The engine ticks at 60 Hz.
```js
HZ = 60; RUN = 64; RETARGET = 8; HALVING = 16; TARGET_S = 3.5; CLAMP = 2; D0 = 40;
TAP = 1.5; HOLD = 1; HOLD_RATE = 4; MAX_TAPS = 12;
POWER = [1, 2.5, 6, 15]; AUTO_CPU = 0.5; AUTO_RIG = 1.5;       // auto: rolls/s at rig power
PRICE = [0, 100, 250, 500]; POOL = 150; COOL = 150; CHEAPER = 0.6; // BTC; multiplied by CHEAPER^min(4, halvings)
RACK_GAIN = 1.2; RACK_BLOCKS = 15; POOL_SHARE = 0.5; COOL_GAIN = 1.5;
NET0 = 9; NET_GROWTH = 1.6; NET_GROWTH_CAREER = 1.2;           // per 8 blocks, before / after height 64
FEE = [1, 1.5, 2, 3, 4]; BAN = 0.4; EVENT_BLOCKS = 4;
LAG = 15; FREEZE = 24; RACE_EASE = 3;                          // LAG and FREEZE in ticks
HEAT_TAP = 0.09; HEAT_HOLD = 0.06; COOLING = 0.27; HOT = 0.4; HOT_UNTIL = 0.35; SURGE_AUTO = 0.25;
```
**Formulas**
- `halvings(h) = h <= 64 ? floor(h/16) : 4 + floor((h-64)/64)`; `subsidy = floor(50e8 / 2^halvings)`; `era = min(4, halvings)`.
- `net(h) = 9 * 1.6^(min(h,64)/8) * 1.2^(max(0,h-64)/8)`, so 9.5 at block 1 and 386.5 at block 64.
- `draw(seed, stream, n) = mulberry32(fnv1a32(seed + ":" + stream + ":" + n))`, first output only. Stateless, so nothing a player does can shift it.
- `need(stream, h) = -ln(1 - draw(seed, stream, h))`, in units of "expected blocks".
- `fee(h) = round(FEE[era] * (0.6 + 0.8 * draw("fee", h)) * 1e8)`, times the Frenzy multiplier if active.
- `power = POWER[rig] * 1.2^racks * (cool ? 1.5 : 1)`.

**Each tick, in this order**
1. Apply purchases.
2. `y = power * (hot ? 0.4 : 1) * (1.5*taps + holds + auto/60)`. `auto` is 0.5 for the CPU, 1.5 for any rig, and a quarter of that in an uncooled surge.
3. **Heat:** in an uncooled surge add `0.09*taps + 0.06*holds`. Always subtract `0.27/60`, floor 0. On reaching 1, set it to 1 and go `hot`; stop being `hot` at ≤ 0.35. Work done while `hot` still adds heat, past 1 and without a cap.
4. `n = net(h) * (ban ? 0.4 : 1) / 60`.
5. **Mining:** `you += y/D; them += n/D`. If `you >= need("you", h)`: a race if `them + 15*n/D >= need("net", h)`, otherwise you win. Else if `them >= need("net", h)`: start the 15-tick lag.
6. **Lag:** `you += y/D`, decrement. If you reach your need, race. At 0, the network wins.
7. **Race:** after 24 frozen ticks, add `3*y/D` and `3*n/D` to fresh counters against `need("raceYou", h)` and `need("raceNet", h)`. You win ties.
8. **Confirm:** pay out, `h += 1`, retarget if `h % 8 == 0`, reset the counters. The first retarget averages over 7 blocks, later ones over 8.

**What the prototype shows** (1,000 seeds, `bal-0` to `bal-999`; median, with 10th–90th percentile in brackets)

| Bot | 1st halving, s | Sprint, s | Blocks won / 64 | BTC mined | Win % by era | Fee share |
|---|---|---|---|---|---|---|
| **Idle / No-Tap** | 48.8 (38.6–66.5) | 156.4 (147.2–168.7) | 1 (0–2) | 26 (0–89) | 3 · 1 · 1 · 0 | 1.8% |
| **Casual Tapper**, 3/s | **35.6** (27.7–46.0) | **140.7** (129.5–152.8) | **30** (15–39) | **942** (475–1,206) | 40 · 48 · 51 · 41 | 16.0% |
| **Active Tapper**, 6/s | 26.3 (18.2–35.5) | 127.5 (115.0–139.0) | 44 (36–50) | 1,243 (1,005–1,464) | 61 · 71 · 75 · 63 | 15.9% |
| **No-Upgrade Purist**, 6/s | 38.2 (28.9–50.8) | 156.4 (146.9–168.6) | 11 (8–15) | 417 (285–562) | 39 · 21 · 9 · 4 | 5.8% |
| *Guard: Hold-Only* | 36.8 (28.3–47.1) | 142.4 (131.2–154.2) | 28 (12–37) | 863 (373–1,164) | 37 · 44 · 46 · 37 | 15.8% |
| *Guard: Masher*, 12/s | 17.9 (12.4–25.2) | 103.5 (91.5–117.1) | 53 (48–58) | 1,501 (1,328–1,619) | 77 · 89 · 87 · 78 | 15.3% |

- **On target:** 71% of Casual runs reach the first halving in 30–45 s, and 99% finish in 2–3 minutes.
- **No stall:** the slowest of 1,000 Idle runs still ended in 237 s. The longest single block in a Casual run is typically 10.6 s.
- **No explosion:** even the 12/s Masher loses about 1 block in 6. Final difficulty is a median 36x the start for Casual and 95x for the Masher.
- **Upgrades beat tapping:** a 3/s player who upgrades out-earns a 6/s player who doesn't by more than 2 to 1.
- **Career is stable.** Over 21,000 blocks Casual settles at 55% of blocks, Active at 73%, Masher at 85%, Hold-Only at 53%. Expect a dip to about 33% just after block 64, then recovery. Difficulty reaches 1e211, still finite; show hashrates past YH/s in scientific notation.

## 4. Upgrades
Three slots in a fixed order: **RIG · POOL · COOLING**. Pool and Cooling unlock with the GPU. A slot shows its name, effect and price, fills like a progress bar as your wallet grows, and glows orange when affordable. One press buys; the rolls you are making never stop.

| Upgrade | Price at 50 BTC era | Effect | Casual buys at | Active buys at |
|---|---|---|---|---|
| **CPU** | start | 1x power, 0.5 auto rolls/s | – | – |
| **GPU Rig** | 100 | 2.5x power, 1.5 auto rolls/s | 16 s | 9 s |
| **FPGA** | 250 | 6x | 58 s | 23 s |
| **ASIC** | 500 | 15x | 77 s (94% of runs) | 51 s |
| **Mining Pool** | 150 | When `NET` wins, you still earn `50% x your share of the work x the reward` | 30 s | 27 s |
| **Immersion Cooling** | 150 | +50% power, immune to Energy Surges | 41 s | 55 s |
| **ASIC rack** (repeatable, replaces the RIG slot) | see below | +20% power each | 1st at 96 s, usually 3 | 1st at 73 s, usually 4 |

- **Rack price** = `15 * (subsidy + mean fee) * 6 * POWER[3] * 1.2^racks / net(h)`. Hardware costs more when you dominate and less when you fall behind. This one rule is what keeps Career stable.
- **Every purchase earns its place** (Casual, median BTC): all upgrades 942, no Cooling 890, no Pool 838, GPU only 503. The Pool also smooths variance: the unlucky 10th percentile rises from 431 to 475 BTC. **Your share** is `you / (you + them)`. The network's side stops when it finds the block; yours in the 250 ms after that still counts. Work in an orphan race doesn't. Real pools don't raise expected income as ours does; the tooltip says `Real pools trade jackpots for steady pay.`
- **Feel:** a purchase slams the new rig in with a 120 ms flash, a relay clunk and a hashrate count-up. Your dots then land visibly lower in the stream, because a bigger batch has a better best hash.

## 5. Live network events
**Schedule:** no event in heights 1–7, then exactly one per 8-block epoch, lasting 4 blocks. Heights 8–55 get a shuffled deck of 2 Bans, 2 Surges and 2 Frenzies; **the final epoch is always a Frenzy**. The start is `epoch*8 + 1 + floor(draw("at", epoch) * 3)`, so it never collides with a retarget banner. Career deals a new deck every 64 blocks, with the first epoch of each quiet.

| Event | Effect | What the player does | Measured |
|---|---|---|---|
| **China Hashrate Ban** | Network at 40% for 4 blocks (median 9.7 s) | Push: the competition is gone, but difficulty hasn't noticed yet | Casual win rate 43% → **66%** |
| **Mempool Fee Frenzy** | Fees x4–x8 for 4 blocks | Tap flat out | Late in a run, one block out-earns two or three normal ones |
| **Energy Price Surge** | Rigs' auto-hashing at 25%; taps build heat | Pace yourself, or own Cooling | 3 taps/s and holding never overheat; 6/s does in about 4 s |
| **Orphan Race** (unscheduled) | §1, a contested block | Mash. Copy uses the real gap: `ORPHANED · 117 ms too late` | 4.2 per Casual run, 45% won |

- **Overheating** cuts all your hashing to 40% until heat falls to 35%, which takes 2.4 s if you stop at once. Hashing on while throttled pushes heat past 100% (the bar just stays full), so the throttle lasts longer and can outlive the surge. The heat bar appears during a surge and for as long as you are throttled. With Cooling it is replaced by `IMMERSED · no throttle`.
- **Event UI:** a banner with an icon, a name, a five-word instruction and four pips that empty per block. The stream's border takes the event colour: red for Ban, cyan for Frenzy, amber for Surge. Icon and text carry the meaning, never colour alone.
- **Deck shuffle:** Fisher–Yates over `[ban, ban, surge, surge, frenzy, frenzy]`, for `i = 5..1`, `j = floor(draw("deck" + cycle, i) * (i+1))`. Multiplier: `4 + floor(draw("mult", epoch) * 5)`.

## 6. Screens, explorer, end card & audio
**Palette & type** match HODL or Fold: `--bg #0c0e12`, `--card #12151c`, `--inset #0a0d11`, `--border #2a3142`, `--text #e2e8f0`, `--muted #a3b1c6`, `--dim #8494ad`, `--btc #f7931a`, `--amber #fbbf24`, `--up #34d399`, `--down #ef4444`, `--cyan #22d3ee`. Faint scanlines, 0.5 rem radii, uppercase micro-labels. Plex Mono with `tabular-nums` for every number.

**Phone, 390x844 (primary)**
```
┌ BLOCK 23/64 ▓▓▓▓░░░░░░░░  ⏸ 🔊 ┐  HUD, 92 px
│ 412.61 BTC      reward 25 + 1.4  │  score · subsidy + fees
│ YOU 46% ▓▓▓▓▓▓▓░░░░░░░░ NET 54%  │  live hash share
│  ·   ·     ·  ·    ·       ·     │  stream, flexible,
│    ·    ·      ·     ·   ·    ●  │  at least 220 px
│ ━━━━━━━━━━━ TARGET ━━━━━━━━━━━━  │
│ #22 YOU 26.31 │ #21 NET │ #20 YOU │  explorer strip, 52 px
│ [FPGA 150] [POOL 90] [COOLING ✓] │  slots, 72 px
└ [        TAP TO HASH           ] ┘  button, 112 px
```
**Desktop, 1440x900:** the stream takes the left 68%. The right column stacks the hash-share bar, the three slots and the explorer log (12 rows). The button spans the stream's width. Everything fits without scrolling; on a phone with browser bars showing (about 664 px) only the stream shrinks.

**Hash stream** (`renderer.js`)
- **X is time** (newest at 82%, 4 s visible). **Y is hash value on a log scale**, 16 to 34 leading zero bits top to bottom, with a gridline per hex zero. Lower is better. Career shifts the range by whole hex zeros to keep the target 70% of the way down.
- **Every dot is an honest sample.** A roll of work `w` has `r = w/D` expected hits. If the engine says no hit, the hash sits at `target * (1 + E/r)` with `E` a fresh exponential draw; a hit sits at `target * U`. This display randomness never feeds back into the engine.
- **Yours are orange, the network's are dim grey** and come at a steady 8 per second. You see the race; there is no fake progress bar, because real mining has no progress.
- **Tap feedback in under one frame:** the dot drops in over 90 ms, the button dips 2 px, and the current hash ticks over in Plex Mono with its leading zeros lit orange. A hash within 15% of the target draws a brief cyan `CLOSE`.
- **Block found:** 80 ms hit-stop on the visuals only, the line flares, a shockwave and 40 pooled sparks burst from the dot, `+26.31 BTC` flies to the score, and the explorer gains a tile. **Network block:** a grey tile, one dull thud, no shake.
- **60 fps rules:** one canvas, DPR capped at 2, grid cached offscreen, glow from translucent strokes and not `shadowBlur`, pooled dots (256) and sparks (160), no allocation per frame, DOM text at 10 Hz. Budget: ≤ 6 ms of scripting per frame at 4x CPU throttle.
- `prefers-reduced-motion`: no shake, flash, hit-stop or sparks. Never more than 3 flashes a second for anyone.
- **Block Explorer.** The strip shows the latest blocks. Tapping it (or `E`) opens a drawer with the last 64, and the run pauses while it is open on a phone. Columns: height, hash (`00000000a3f1…`, zeros in orange, always below that block's target), winner (`YOU`, `NET` or `ORPHAN`), subsidy + fees, and nonces tried. A pool payout reads `NET · +3.12 share`.

**Grades (first match wins; `won` = blocks out of 64)**

| Grade | Rule | Casual | Active |
|---|---|---|---|
| **NETWORK SPECTATOR** | mined nothing | 0% | 0% |
| **SATOSHI'S RIG** | won ≥ 48 | 0.1% | 23% |
| **HASHRATE BARON** | won ≥ 33, a majority | 40% | 73% |
| **SOLO LUCKY** | bought nothing | 0% | 0% |
| **ELECTRICITY BILL** | overheated at least once | 0% | 0% |
| **ORPHANED** | lost ≥ 4 orphan races | 17% | 2% |
| **FEE SNIPER** | fees ≥ 20% of BTC mined | 9% | 1% |
| **GARAGE MINER** | won ≥ 16 | 28% | 1% |
| **SPACE HEATER** | everything else | 6% | 0% |

- **End card:** grade stamp, BTC mined, blocks won and %, peak hashrate (2 s average), fee share, orphan races won and lost, and **halvings survived** out of 4 (eras after a halving in which you won at least one block; 4/4 needs block 64 itself, which Casual manages in 34% of runs). The Daily adds `+12% vs par` and the streak. Buttons: `MINE AGAIN (R)`, `COPY RESULT`, `SAVE PNG`, `MENU`, and `SHARE` where `navigator.canShare({files})` is true.
- **PNG, 1200x630** (`card.js`, detached canvas): grade, BTC mined, the 64-block grid, four stats, the URL and the footer line. Await `document.fonts.load()`, then `toBlob` → object URL → `<a download>` → revoke. Never load a blob into an `<img>`; the CSP blocks it.
- **Copy text:** 8 rows of 8 blocks. 🟧 yours, 🟨 yours in a Frenzy, ⬛ network, 🟥 orphaned. This is the Casual bot on 2026-12-30:
```
Block Miner · Daily 2026-12-30
1,027.94 BTC · 35/64 blocks · HASHRATE BARON
⬛⬛🟥🟧🟧🟧🟧⬛
🟧⬛🟨⬛⬛⬛⬛⬛
⬛🟧🟧🟧🟧🟧🟧🟧
⬛⬛⬛🟨⬛🟧🟧⬛
⬛🟧🟧🟧🟧⬛🟧🟧
⬛🟧🟧🟧🟧🟧⬛⬛
🟧🟧⬛🟧🟧🟧🟧⬛
⬛⬛🟨⬛⬛⬛⬛🟧
https://mine.satslab.cc
```
- **Footer line** on the menu, end card and PNG: **`Just a game — real Bitcoin retargets every 2,016 blocks and halves every 210,000.`**

**Audio** (`audio.js`, Web Audio synthesis, no files; context created on the first press; mute persisted)
- **Hash tick:** 12 ms filtered click, pitch rising with the hash's zero bits, so a near miss *sounds* close. Taps are brighter than holds; auto rolls are silent. **Block found:** struck-metal chime (three inharmonic partials), one step higher per consecutive win, up to 5.
- **Halving:** four-note brass fanfare. **Retarget:** two tones, rising or falling with difficulty. **Event:** two-pulse alert. **Fork / orphaned:** tense tremolo / low detuned buzz. **Overheat:** steam hiss. At most 12 voices; ticks are dropped first.

**Persistence:** `localStorage["satslab_mine_v1"]`, one JSON object:
```js
{ v: 1, settings: { muted }, best: { sprint, daily }, stats: { runs, blocks, btc, orphansWon },
  daily: { last: "YYYY-MM-DD", streak, history: { [date]: { sats, grade } } },   // last 30 days
  career: null | { seed, h, D, epochSeconds, epochBlocks, wallet, mined, rig, racks, pool, cool, won } }
```
Validate every field on load. A corrupt save moves to `satslab_mine_v1_corrupt`. If storage is unavailable, the game runs from memory.

## 7. Architecture, CSP, files & tests
Pure static HTML, CSS and ES modules. No build step, no dependencies, no third-party requests. **Required response header:**
```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```
- Send it as an **HTTP header**; browsers ignore `frame-ancestors` in a `<meta>` tag. `scripts/serve.py` sends the same one.
- **Banned:** inline `<script>` (JSON-LD included), `<style>`, `style="…"`, `on*=` attributes, `setAttribute("style", …)`, `cssText`, `eval`, `new Function`, `innerHTML`. **Allowed:** classes, and CSSOM writes such as `el.style.transform = …`. Use `<progress>` or canvas for bars.
- **Loop:** `requestAnimationFrame` feeds a 60 Hz accumulator (at most 6 ticks a frame), which calls `engine.step({taps, holds, buy})`. `engine.js` never touches the DOM, clock or `Math.random`, so seed + inputs replay a run exactly.
- **Test hook:** `window.__mine` exposes read-only `state`, plus `start({mode, seed})` and `setSpeed(x)`. Hook-started runs never write to storage.
```
index.html  style.css  README.md              # all screens + OG/Twitter tags; no inline code
favicon.svg  favicon.ico  apple-touch-icon.png  assets/og-image.png   # OG 1200x630, absolute mine.satslab.cc URL
assets/fonts/                                 # exists: Plex Mono 500/600, Plex Sans variable, OFL.txt
src/main.js  src/ui.js  src/input.js          # boot, loop, hook / screens, slots, drawer / tap, hold, keys
src/engine.js  src/rng.js  src/events.js      # §3 / fnv1a32, mulberry32, draw / deck and schedule
src/bots.js  src/daily.js  src/grade.js       # bots (Par needs Casual) / UTC key, streak / grades, stats
src/renderer.js  src/fx.js  src/card.js       # stream / sparks, banners / PNG + copy text
src/audio.js  src/storage.js                  # synth / save data
scripts/serve.py  scripts/make_art.py         # local server with the exact CSP / Pillow OG image + icons
tests/index.js  tests/{engine,balance,daily,static}.test.mjs   # index.js lets `node --test tests/` work on Node 24
tests/browser_test.py                         # Playwright, 1440x900 and 390x844 touch
```
Do not deploy `tests/`, `scripts/`, `design.md`, `.claude-design.json` or `.prompt-design.txt`.
**Bots.** Each adds `rate/60` to an accumulator per tick and taps when it reaches 1 (within 1e-9). They shop once every 60 ticks, buying at most one item.
- **Idle:** nothing. **Casual:** 3/s, buys the cheapest affordable slot (ties go left). **Purist:** 6/s, never buys. **Hold-Only:** 4 hold rolls/s, shops like Casual. **Masher:** 12/s, shops like Casual.
- **Active:** 6/s, dropping to 2.5/s in an uncooled surge while heat > 0.7 or hot. Buys strictly in the order GPU, FPGA, Pool, ASIC, Cooling, racks.

**Daily fixtures** (blocks won · BTC mined · run time)

| Seed `mine-v1:` | `fnv1a32` | Events (type @ first height) | Idle | Casual (Par) | Active | Purist |
|---|---|---|---|---|---|---|
| `2026-12-30` | 174692084 | Fx7@10 B@18 Fx6@25 S@33 B@43 S@51 Fx8@57 | 1 · 37.2329 · 157.63 s | 35 · 1027.9412 · 146.00 s | 44 · 1260.4409 · 141.00 s | 16 · 566.7824 · 161.78 s |
| `2026-12-31` | 191469703 | S@9 B@18 Fx6@27 S@34 B@43 Fx7@49 Fx8@58 | 1 · 26.1335 · 167.78 s | 19 · 553.0515 · 142.67 s | 37 · 1074.7336 · 111.27 s | 10 · 362.7850 · 168.78 s |
| `2027-01-01` | 2362983459 | B@10 Fx5@17 B@26 S@34 S@43 Fx7@49 Fx7@57 | 2 · 102.2072 · 154.72 s | 29 · 883.0277 · 138.38 s | 49 · 1322.7910 · 119.33 s | 13 · 484.2801 · 150.37 s |

**`node --test tests/`**
1. The daily fixtures match exactly: hash, schedule, blocks, sats to 4 decimals of BTC, and time within 2 ticks.
2. All six bots match every median in the §3 table within ±1% (blocks won exactly) over seeds `bal-0` to `bal-999`.
3. Casual: first-halving median 30–45 s, at least 95% of runs in 120–180 s, ASIC bought in at least 90%. Idle never exceeds 300 s. Masher's median stays ≤ 56 blocks.
4. Subsidy and halving edges at heights 15/16, 31/32, 47/48, 63/64 and 127/128. Retargets stay within 0.5–2x. The wallet is never negative.
5. Career, 21,000 blocks: every value stays finite, and from block 1,024 on Casual wins 45–65% and Active 65–80%.
6. Heat: 3 taps/s and Hold-Only never overheat; 6/s does without Cooling and never does with it.
7. Every grade is reachable from a fixture. Replaying the same inputs gives an identical run. Stream samples agree with the engine's hit or miss.
8. Static scan: no banned constructs, only `satslab.cc` URLs, complete OG tags, the footer line in all three places, and the exact CSP in `serve.py`.

**`python3 tests/browser_test.py`** (served by `scripts/serve.py`; scenarios run in parallel, long runs use `setSpeed`)
1. Zero CSP violations, console errors or off-origin requests across menu → Sprint → end card → PNG → replay.
2. Tapping `Space` at 3/s mines blocks and buys with `1` `2` `3`; holding `Space` rolls 4 times a second; key repeat adds nothing.
3. At 390x844 with touch: two-thumb tapping, buying mid-hold, no scroll, zoom or context menu. Slots are at least 44 px tall and nothing overflows at 390x664.
4. Blur pauses. A reload keeps bests, the streak and Career, and a Daily quit after block 8 stays spent.
5. The PNG decodes at 1200x630, and the copy text has 8 rows of 8 squares.
6. Back steps out one level at a time, buttons work under a second thumb, a restart clears the running event, and the menu notices a new day.
7. Sound comes back after an iOS-style interruption, and no noise burst is cut short.

**Done when** both suites pass, a full run holds 60 fps on a mid-range phone, and a first-time player finds a block and buys a GPU without reading anything.
