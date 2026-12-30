# Block Miner (mine.satslab.cc)

You against the whole Bitcoin network. Tap to hash, get under the target line, bank the block. 64 blocks and four halvings take about two and a half minutes.

Plain static files: no build step, no dependencies, no requests to other sites. Just a game — real Bitcoin retargets every 2,016 blocks and halves every 210,000.

## Playing

| | Phone | Desktop |
| --- | --- | --- |
| Hash | Tap the stream or the big button, two thumbs welcome | `Space`, or click the stream |
| Hash without tapping | Keep pressing | Keep pressing |
| Buy an upgrade | Tap a slot, even while the other thumb hashes | `1` `2` `3`, or click |
| Explorer, pause, mute, restart | Tap the block strip; buttons (restart is on the pause screen) | `E`, `P` or `Esc`, `M`, `R` |

The score is BTC mined, before spending, so buying rigs never costs you points.

- **Sprint** is 64 blocks on a random chain. **Daily** is the same chain for everyone per UTC day; the first try counts once block 8 is confirmed, and Par is what a scripted 3-taps-a-second player mines on it. **Career** goes on to block 21,000 and saves after every block.
- Scores, streak and Career live in the browser's `localStorage` under `satslab_mine_v1`.

## Running it locally

```bash
python3 scripts/serve.py    # http://127.0.0.1:8080/, with the production CSP
```

Opening `index.html` as a file won't work, because ES modules need a server.

## Tests

```bash
node --test tests/             # rules, balance, Daily fixtures, static CSP scan
python3 tests/browser_test.py  # real Chrome, desktop and phone (needs Playwright and Pillow)
```

The browser suite takes about a minute. Name scenarios to run only those: `python3 tests/browser_test.py phone_touch`.

The balance tests replay six scripted players over 1,000 chains and compare them with the table in `design.md`. If one fails after a rule change, the game got easier or harder.

## Files

| Path | What it is |
| --- | --- |
| `design.md` | The spec: rules, balance numbers, copy, visuals, fixtures |
| `index.html`, `style.css` | All screens and styles |
| `src/main.js` | Boot, state machine, frame loop, `window.__mine` test hook |
| `src/engine.js`, `src/events.js`, `src/rng.js` | The rules, the event deck, seeded randomness |
| `src/bots.js`, `src/daily.js`, `src/grade.js` | Scripted players; Daily seed, Par and streak; grades and run summary |
| `src/samples.js`, `src/renderer.js`, `src/fx.js` | The hashes on show, the stream, sparks and banners |
| `src/input.js`, `src/audio.js`, `src/storage.js`, `src/ui.js`, `src/format.js` | Tapping and holding, sound, save data, DOM, numbers |
| `src/card.js` | Share text and PNG |
| `scripts/make_art.py` | Redraws the favicons and `assets/og-image.png` (needs Pillow) |
| `scripts/capture_screenshots.py` | Saves screenshots to `screenshots/` |

## Rules worth keeping

- **CSP.** The site must work under the header in `scripts/serve.py`: no inline scripts or styles, no `style=""`, nothing from other origins. It has to be sent as an HTTP header, because browsers ignore `frame-ancestors` in a `<meta>` tag.
- **The Daily is frozen.** Any change to `engine.js`, `events.js` or `rng.js` changes past and current Dailies and everyone's Par. Change the prefix in `src/daily.js` along with it.
- **The engine is pure.** No clock, no `Math.random`, no DOM: seed and inputs replay a run exactly. What the stream shows is random but never feeds back.

## Deploying

Serve the repository as static files with the CSP header. Leave out `tests/`, `scripts/`, `screenshots/` and `design.md`.
