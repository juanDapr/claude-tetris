# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Vanilla JS Tetris (HTML5 Canvas). No dependencies, no build, no tests, no linter. The README and UI text are in Spanish; keep user-facing strings in Spanish.

## Running

Open `index.html` directly, or serve statically (e.g. `python -m http.server 8000`, `npx serve .`) and visit `http://localhost:8000`.

## Architecture

Three files, with `game.js` holding all logic (loaded as a classic script, `'use strict'`, no modules):

- `index.html` defines the DOM that `game.js` looks up by id at load time (`board`, `next-canvas`, `score`, `lines`, `level`, `overlay`, `overlay-title`, `overlay-score`, `restart-btn`). Renaming an id requires updating the lookups at the top of `game.js`.
- `style.css` is presentation only.
- `game.js` uses module-level mutable globals (`board`, `current`, `next`, `score`, `lines`, `level`, `paused`, `gameOver`, `dropInterval`, ...) reset by `init()`. Board is a `ROWS x COLS` grid of 0 or a piece type index 1-7, which indexes both `COLORS` and `PIECES`.

Game flow: `init()` -> `requestAnimationFrame(loop)`. `loop` accumulates delta time and gravity-drops or locks the piece when `dropAccum >= dropInterval`, then calls `draw()`. Locking goes `lockPiece()` -> `merge()` -> `clearLines()` -> `spawn()`; `spawn()` ends the game if the new piece collides immediately. Pause and game over both cancel the animation frame; game over uses `#overlay` (`endGame`), pause uses `#pause-menu` (`togglePause`, `pauseMenuKey`); restart is `init()`. Starting level lives in `localStorage['tetris.startLevel']` (`startLevel`, applied by `init()`; level = `max(startLevel, floor(lines/10)+1)`). While paused, game keys are blocked, and input is ignored for 150 ms after resume/init (`inputBlockUntil`).

Details worth knowing:
- `collide(shape, ox, oy)` is the single collision primitive, also used by ghost-piece computation, rotation kicks (offsets `[0,-1,1,-2,2]`, horizontal only) and movement.
- Scoring: line clears use `LINE_SCORES[n] * level`; soft drop gives +1 per cell and hard drop +2 per cell. Level = `floor(lines/10)+1`; `dropInterval = max(100, 1000 - (level-1)*90)` ms.
- Pieces are random per spawn (no 7-bag). Rotation is clockwise only.
- Skins: `SKINS` ({retro, neon, pastel, pixel}) each hold `colors`, `bg`, `grid`, `drawBlock(ctx, x, y, color, size)`. `applySkin()` swaps the global `COLORS`, sets `body[data-skin]`, saves `localStorage['tetris.skin']` and redraws. The top-level `drawBlock` delegates to the active skin (alpha via save/restore; index 8 gets a rainbow gradient). Canvases paint their own bg each frame.
- Keyboard handling is one `keydown` listener using `e.code`.
- Power-ups: `randomPiece()` sets `power` (~8%, key of `POWERUPS`); `lockPiece()` calls `applyPowerUp()` after `merge()`. Board value 8 (`WILD`) is the Tinte wildcard, removed by `finishTint()` after `tintTimer`. `freezeTimer` stops gravity accumulation in `loop` (pause freezes timers since they only tick in `loop`).
- Records: `#start-screen` is shown on load and `init()` only runs from `startGame()` (Jugar button / Enter; `started` flag). Top 5 live in `localStorage['tetris.records']` (`{name,score,lines,combo,date}`) plus `tetris.bestCombo` / `tetris.maxLines`; all access goes through try/catch helpers (`storeGet/Set/Remove`). Combo = consecutive locks that clear lines (`trackCombo` in `lockPiece`). `endGame` -> `showGameOverRecords()` adds the `gameover` class on `#overlay` (reset by `init`) and shows the name form if the score qualifies. The keydown listener ignores events from inputs.
