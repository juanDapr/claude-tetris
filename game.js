'use strict';

const COLS = 10;
const ROWS = 20;
const BLOCK = 30;

const COLORS = [
  null,
  '#4dd0e1', // I - cyan
  '#ffd54f', // O - yellow
  '#ba68c8', // T - purple
  '#81c784', // S - green
  '#e57373', // Z - red
  '#7986cb', // J - indigo
  '#ffb74d', // L - orange
  '#ffffff', // 8 - comodín (Tinte), se dibuja en arcoíris
];

const PIECES = [
  null,
  [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]], // I
  [[2,2],[2,2]],                               // O
  [[0,3,0],[3,3,3],[0,0,0]],                  // T
  [[0,4,4],[4,4,0],[0,0,0]],                  // S
  [[5,5,0],[0,5,5],[0,0,0]],                  // Z
  [[6,0,0],[6,6,6],[0,0,0]],                  // J
  [[0,0,7],[7,7,7],[0,0,0]],                  // L
];

const LINE_SCORES = [0, 100, 300, 500, 800];

const WILD = 8;
const POWERUP_CHANCE = 0.08;
const POWERUP_BONUS = 10;
const FREEZE_MS = 5000;
const TINT_FLASH_MS = 500;
const POWERUPS = {
  bomb:    { icon: '💣', name: 'Bomba' },
  ray:     { icon: '⚡', name: 'Rayo' },
  tint:    { icon: '🎨', name: 'Tinte' },
  gravity: { icon: '⬇️', name: 'Gravedad' },
  freeze:  { icon: '❄️', name: 'Congelar' },
};
const POWERUP_KEYS = Object.keys(POWERUPS);

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const nextCanvas = document.getElementById('next-canvas');
const nextCtx = nextCanvas.getContext('2d');
const scoreEl = document.getElementById('score');
const linesEl = document.getElementById('lines');
const levelEl = document.getElementById('level');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayScore = document.getElementById('overlay-score');
const restartBtn = document.getElementById('restart-btn');
const powerEl = document.getElementById('powerup');

let startLevel = 1, inputBlockUntil = 0;
let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId, freezeTimer, tintTimer, tintPending, powerMsg;

function createBoard() {
  return Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
}

function randomPiece() {
  const type = Math.floor(Math.random() * 7) + 1;
  const shape = PIECES[type].map(row => [...row]);
  const power = Math.random() < POWERUP_CHANCE
    ? POWERUP_KEYS[Math.floor(Math.random() * POWERUP_KEYS.length)]
    : null;
  return { type, shape, power, x: Math.floor(COLS / 2) - Math.floor(shape[0].length / 2), y: 0 };
}

function collide(shape, ox, oy) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (!shape[r][c]) continue;
      const nx = ox + c;
      const ny = oy + r;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board[ny][nx]) return true;
    }
  }
  return false;
}

function rotateCW(shape) {
  const rows = shape.length, cols = shape[0].length;
  const result = Array.from({ length: cols }, () => new Array(rows).fill(0));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[c][rows - 1 - r] = shape[r][c];
  return result;
}

function tryRotate() {
  const rotated = rotateCW(current.shape);
  const kicks = [0, -1, 1, -2, 2];
  for (const kick of kicks) {
    if (!collide(rotated, current.x + kick, current.y)) {
      current.shape = rotated;
      current.x += kick;
      return;
    }
  }
}

function merge() {
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        board[current.y + r][current.x + c] = current.shape[r][c];
}

function clearLines() {
  let cleared = 0;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (board[r].every(v => v !== 0)) {
      board.splice(r, 1);
      board.unshift(new Array(COLS).fill(0));
      cleared++;
      r++;
    }
  }
  if (cleared) {
    lines += cleared;
    score += (LINE_SCORES[cleared] || 0) * level;
    level = Math.max(startLevel, Math.floor(lines / 10) + 1);
    dropInterval = Math.max(100, 1000 - (level - 1) * 90);
    updateHUD();
  }
}

function ghostY() {
  let gy = current.y;
  while (!collide(current.shape, current.x, gy + 1)) gy++;
  return gy;
}

function hardDrop() {
  const gy = ghostY();
  score += (gy - current.y) * 2;
  current.y = gy;
  lockPiece();
}

function softDrop() {
  if (!collide(current.shape, current.x, current.y + 1)) {
    current.y++;
    score += 1;
    updateHUD();
  } else {
    lockPiece();
  }
}

function removeRow(r) {
  board.splice(r, 1);
  board.unshift(new Array(COLS).fill(0));
}

// Hace caer los bloques de cada columna hasta el fondo (cierra huecos)
function compactBoard() {
  for (let c = 0; c < COLS; c++) {
    const col = [];
    for (let r = 0; r < ROWS; r++) if (board[r][c]) col.push(board[r][c]);
    for (let r = ROWS - 1; r >= 0; r--) board[r][c] = col.pop() || 0;
  }
}

function applyPowerUp(p) {
  // Centro según las celdas ocupadas de la pieza
  let minR = 99, maxR = -1, minC = 99, maxC = -1;
  for (let r = 0; r < p.shape.length; r++)
    for (let c = 0; c < p.shape[r].length; c++)
      if (p.shape[r][c]) {
        minR = Math.min(minR, r); maxR = Math.max(maxR, r);
        minC = Math.min(minC, c); maxC = Math.max(maxC, c);
      }
  const cx = Math.min(COLS - 1, Math.max(0, p.x + Math.floor((minC + maxC) / 2)));
  const cy = Math.min(ROWS - 1, Math.max(0, p.y + Math.floor((minR + maxR) / 2)));
  let destroyed = 0;

  switch (p.power) {
    case 'bomb':
      for (let r = cy - 1; r <= cy + 1; r++)
        for (let c = cx - 1; c <= cx + 1; c++)
          if (r >= 0 && r < ROWS && c >= 0 && c < COLS && board[r][c]) {
            board[r][c] = 0;
            destroyed++;
          }
      break;
    case 'ray':
      destroyed += board[cy].filter(v => v).length;
      removeRow(cy);
      for (let r = 0; r < ROWS; r++)
        if (board[r][cx]) { board[r][cx] = 0; destroyed++; }
      break;
    case 'tint':
      for (let r = 0; r < ROWS; r++)
        for (let c = 0; c < COLS; c++)
          if (board[r][c] === p.type) board[r][c] = WILD;
      tintTimer = TINT_FLASH_MS;
      tintPending = true;
      break;
    case 'gravity':
      compactBoard();
      break;
    case 'freeze':
      freezeTimer = FREEZE_MS;
      break;
  }

  score += destroyed * POWERUP_BONUS;
  powerMsg = `${POWERUPS[p.power].icon} ${POWERUPS[p.power].name}`;
  updateHUD();
}

function finishTint() {
  tintPending = false;
  let destroyed = 0;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      if (board[r][c] === WILD) { board[r][c] = 0; destroyed++; }
  compactBoard();
  score += destroyed * POWERUP_BONUS;
  clearLines();
  updateHUD();
}

function lockPiece() {
  merge();
  if (current.power) applyPowerUp(current);
  clearLines();
  spawn();
}

function spawn() {
  current = next;
  next = randomPiece();
  if (collide(current.shape, current.x, current.y)) {
    endGame();
  }
  drawNext();
}

function updateHUD() {
  scoreEl.textContent = score.toLocaleString();
  linesEl.textContent = lines;
  levelEl.textContent = level;
  powerEl.textContent = freezeTimer > 0
    ? `❄️ ${(freezeTimer / 1000).toFixed(1)}s`
    : (powerMsg || '—');
}

function drawBlock(context, x, y, colorIndex, size, alpha, power) {
  if (!colorIndex) return;
  const color = colorIndex === WILD
    ? `hsl(${(performance.now() / 5) % 360}, 80%, 65%)`
    : COLORS[colorIndex];
  context.globalAlpha = alpha ?? 1;
  context.fillStyle = color;
  context.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
  // highlight
  context.fillStyle = 'rgba(255,255,255,0.12)';
  context.fillRect(x * size + 1, y * size + 1, size - 2, 4);
  if (power) {
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.strokeRect(x * size + 2, y * size + 2, size - 4, size - 4);
    context.fillStyle = '#fff';
    context.font = `${Math.round(size * 0.5)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(POWERUPS[power].icon, x * size + size / 2, y * size + size / 2 + 1);
  }
  context.globalAlpha = 1;
}

function drawGrid() {
  ctx.strokeStyle = '#22222e';
  ctx.lineWidth = 0.5;
  for (let c = 1; c < COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * BLOCK, 0);
    ctx.lineTo(c * BLOCK, ROWS * BLOCK);
    ctx.stroke();
  }
  for (let r = 1; r < ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * BLOCK);
    ctx.lineTo(COLS * BLOCK, r * BLOCK);
    ctx.stroke();
  }
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  // board
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      drawBlock(ctx, c, r, board[r][c], BLOCK);

  // ghost
  const gy = ghostY();
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        drawBlock(ctx, current.x + c, gy + r, current.shape[r][c], BLOCK, 0.2);

  // current piece
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      drawBlock(ctx, current.x + c, current.y + r, current.shape[r][c], BLOCK, 1, current.power);

  if (freezeTimer > 0) {
    ctx.fillStyle = 'rgba(100, 180, 255, 0.15)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
}

function drawNext() {
  const NB = 30;
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  const shape = next.shape;
  const offX = Math.floor((4 - shape[0].length) / 2);
  const offY = Math.floor((4 - shape.length) / 2);
  for (let r = 0; r < shape.length; r++)
    for (let c = 0; c < shape[r].length; c++)
      drawBlock(nextCtx, offX + c, offY + r, shape[r][c], NB, 1, next.power);
}

function endGame() {
  gameOver = true;
  cancelAnimationFrame(animId);
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;
  overlay.classList.remove('hidden');
}

function togglePause() {
  if (gameOver) return;
  paused = !paused;
  if (!paused) {
    pauseMenu.classList.add('hidden');
    inputBlockUntil = performance.now() + RESUME_INPUT_BLOCK_MS;
    lastTime = performance.now();
    loop(lastTime);
  } else {
    cancelAnimationFrame(animId);
    controlsList.classList.add('hidden');
    controlsBtn.setAttribute('aria-expanded', 'false');
    pauseMenu.classList.remove('hidden');
    resumeBtn.focus();
  }
}

// ---- Pause menu ----
const pauseMenu = document.getElementById('pause-menu');
const resumeBtn = document.getElementById('resume-btn');
const pauseRestartBtn = document.getElementById('pause-restart-btn');
const controlsBtn = document.getElementById('controls-btn');
const controlsList = document.getElementById('controls-list');
const startLevelSel = document.getElementById('start-level');
const RESUME_INPUT_BLOCK_MS = 150;
const MAX_START_LEVEL = 10;

function loadStartLevel() {
  let v = 1;
  try { v = parseInt(localStorage.getItem('tetris.startLevel'), 10); } catch (e) { v = 1; }
  return v >= 1 && v <= MAX_START_LEVEL ? v : 1;
}

function saveStartLevel(v) {
  try { localStorage.setItem('tetris.startLevel', String(v)); } catch (e) { /* ignore */ }
}

for (let i = 1; i <= MAX_START_LEVEL; i++) {
  const opt = document.createElement('option');
  opt.value = opt.textContent = String(i);
  startLevelSel.appendChild(opt);
}
startLevelSel.value = String(loadStartLevel());
startLevelSel.addEventListener('change', () => saveStartLevel(parseInt(startLevelSel.value, 10)));
resumeBtn.addEventListener('click', togglePause);
pauseRestartBtn.addEventListener('click', init);
controlsBtn.addEventListener('click', () => {
  const show = controlsList.classList.toggle('hidden') === false;
  controlsBtn.setAttribute('aria-expanded', String(show));
});

function pauseMenuKey(e) {
  const items = [resumeBtn, pauseRestartBtn, controlsBtn, startLevelSel];
  const i = items.indexOf(document.activeElement);
  switch (e.code) {
    case 'ArrowDown':
      e.preventDefault();
      items[(i + 1) % items.length].focus();
      break;
    case 'ArrowUp':
      e.preventDefault();
      items[(i - 1 + items.length) % items.length].focus();
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
      if (document.activeElement === startLevelSel) {
        e.preventDefault();
        const d = e.code === 'ArrowLeft' ? -1 : 1;
        const v = Math.min(MAX_START_LEVEL, Math.max(1, parseInt(startLevelSel.value, 10) + d));
        startLevelSel.value = String(v);
        saveStartLevel(v);
      }
      break;
    case 'Space':
      if (document.activeElement === startLevelSel) e.preventDefault();
      break;
  }
}

function loop(ts) {
  const dt = ts - lastTime;
  lastTime = ts;
  if (freezeTimer > 0) {
    freezeTimer = Math.max(0, freezeTimer - dt);
    updateHUD();
  } else {
    dropAccum += dt;
  }
  if (tintPending) {
    tintTimer -= dt;
    if (tintTimer <= 0) {
      finishTint();
      if (gameOver) return;
    }
  }
  if (dropAccum >= dropInterval) {
    dropAccum = 0;
    if (!collide(current.shape, current.x, current.y + 1)) {
      current.y++;
    } else {
      lockPiece();
    }
  }
  draw();
  animId = requestAnimationFrame(loop);
}

function init() {
  board = createBoard();
  score = 0;
  lines = 0;
  startLevel = loadStartLevel();
  startLevelSel.value = String(startLevel);
  level = startLevel;
  paused = false;
  pauseMenu.classList.add('hidden');
  inputBlockUntil = performance.now() + RESUME_INPUT_BLOCK_MS;
  gameOver = false;
  dropInterval = Math.max(100, 1000 - (level - 1) * 90);
  dropAccum = 0;
  freezeTimer = 0;
  tintTimer = 0;
  tintPending = false;
  powerMsg = '';
  lastTime = performance.now();
  next = randomPiece();
  spawn();
  updateHUD();
  overlay.classList.add('hidden');
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (!e.repeat) togglePause();
    return;
  }
  if (paused) { pauseMenuKey(e); return; }
  if (gameOver || performance.now() < inputBlockUntil) {
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    return;
  }
  switch (e.code) {
    case 'ArrowLeft':
      if (!collide(current.shape, current.x - 1, current.y)) current.x--;
      break;
    case 'ArrowRight':
      if (!collide(current.shape, current.x + 1, current.y)) current.x++;
      break;
    case 'ArrowDown':
      softDrop();
      break;
    case 'ArrowUp':
    case 'KeyX':
      tryRotate();
      break;
    case 'Space':
      e.preventDefault();
      hardDrop();
      break;
  }
  updateHUD();
});

restartBtn.addEventListener('click', init);

init();
