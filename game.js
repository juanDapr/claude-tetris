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
const recordsPanel = document.getElementById('records-panel');
const newRecordEl = document.getElementById('new-record');
const nameInput = document.getElementById('name-input');
const saveRecordBtn = document.getElementById('save-record-btn');
const gameRecordsEl = document.getElementById('game-records');
const startOverlay = document.getElementById('start-overlay');
const playBtn = document.getElementById('play-btn');
const startRecordsEl = document.getElementById('start-records');
const resetRecordsBtn = document.getElementById('reset-records-btn');
const resetConfirmEl = document.getElementById('reset-confirm');
const resetYesBtn = document.getElementById('reset-yes-btn');
const resetNoBtn = document.getElementById('reset-no-btn');

const RECORDS_KEY = 'tetris.records';
const TOP_SIZE = 5;

let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId, freezeTimer, tintTimer, tintPending, powerMsg;
let started = false, combo = 0, maxCombo = 0, pendingRecord = false;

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
    level = Math.floor(lines / 10) + 1;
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
  const before = lines;
  clearLines();
  if (lines > before) registerCombo(true);
  updateHUD();
}

// Racha de bloqueos consecutivos que limpian al menos una línea
function registerCombo(cleared) {
  combo = cleared ? combo + 1 : 0;
  if (combo > maxCombo) maxCombo = combo;
}

function lockPiece() {
  merge();
  if (current.power) applyPowerUp(current);
  const before = lines;
  clearLines();
  registerCombo(lines > before);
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

// ---- Records (localStorage) ----
function emptyRecords() {
  return { top: [], bestCombo: 0, maxLines: 0 };
}

function loadRecords() {
  const rec = emptyRecords();
  try {
    const data = JSON.parse(localStorage.getItem(RECORDS_KEY));
    if (data && typeof data === 'object') {
      if (Array.isArray(data.top)) {
        rec.top = data.top
          .filter(e => e && Number.isFinite(e.score))
          .map(e => ({
            name: String(e.name ?? '').slice(0, 12) || 'Jugador',
            score: e.score,
            lines: Number.isFinite(e.lines) ? e.lines : 0,
            date: String(e.date ?? ''),
          }))
          .sort((a, b) => b.score - a.score)
          .slice(0, TOP_SIZE);
      }
      if (Number.isFinite(data.bestCombo)) rec.bestCombo = data.bestCombo;
      if (Number.isFinite(data.maxLines)) rec.maxLines = data.maxLines;
    }
  } catch (err) { /* datos corruptos o sin acceso: valores vacíos */ }
  return rec;
}

function saveRecords(rec) {
  try { localStorage.setItem(RECORDS_KEY, JSON.stringify(rec)); } catch (err) { /* sin almacenamiento */ }
}

function qualifiesForTop(rec, pts) {
  return pts > 0 && (rec.top.length < TOP_SIZE || pts > rec.top[rec.top.length - 1].score);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Dibuja tabla top 5 + mejor combo + líneas máximas dentro de `container`
function renderRecords(container, rec, highlight) {
  container.textContent = '';
  const block = el('div', 'records-block');
  block.appendChild(el('span', 'records-title', 'TOP 5'));
  const table = el('table', 'records-table');
  for (let i = 0; i < TOP_SIZE; i++) {
    const e = rec.top[i];
    const tr = el('tr', e ? (e === highlight ? 'highlight' : '') : 'empty');
    tr.appendChild(el('td', '', `${i + 1}.`));
    tr.appendChild(el('td', '', e ? e.name : '—'));
    tr.appendChild(el('td', 'num', e ? e.score.toLocaleString() : '—'));
    tr.appendChild(el('td', 'num', e ? `${e.lines} L` : ''));
    table.appendChild(tr);
  }
  block.appendChild(table);
  const stats = el('div', 'records-stats');
  const comboStat = el('span', '', 'Mejor combo: ');
  comboStat.appendChild(el('b', '', String(rec.bestCombo)));
  const linesStat = el('span', '', 'Líneas máx: ');
  linesStat.appendChild(el('b', '', String(rec.maxLines)));
  stats.append(comboStat, linesStat);
  block.appendChild(stats);
  container.appendChild(block);
}

function hideRecordsPanel() {
  pendingRecord = false;
  recordsPanel.classList.add('hidden');
  newRecordEl.classList.add('hidden');
}

// Guarda la puntuación actual en el top con el nombre del campo
function commitRecord() {
  if (!pendingRecord) return;
  pendingRecord = false;
  const rec = loadRecords();
  const entry = {
    name: nameInput.value.trim().slice(0, 12) || 'Jugador',
    score,
    lines,
    date: new Date().toISOString(),
  };
  // Se inserta tras las puntuaciones iguales o mayores
  let idx = rec.top.findIndex(e => e.score < entry.score);
  if (idx === -1) idx = rec.top.length;
  rec.top.splice(idx, 0, entry);
  rec.top = rec.top.slice(0, TOP_SIZE);
  saveRecords(rec);
  newRecordEl.classList.add('hidden');
  renderRecords(gameRecordsEl, rec, entry);
}

function endGame() {
  if (gameOver) return;
  gameOver = true;
  cancelAnimationFrame(animId);
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;

  const rec = loadRecords();
  const qualifies = qualifiesForTop(rec, score);
  rec.bestCombo = Math.max(rec.bestCombo, maxCombo);
  rec.maxLines = Math.max(rec.maxLines, lines);
  saveRecords(rec);

  renderRecords(gameRecordsEl, rec, null);
  recordsPanel.classList.remove('hidden');
  pendingRecord = qualifies;
  newRecordEl.classList.toggle('hidden', !qualifies);
  overlay.classList.remove('hidden');
  if (qualifies) {
    nameInput.value = 'Jugador';
    nameInput.focus();
    nameInput.select();
  }
}

function showStart() {
  renderRecords(startRecordsEl, loadRecords(), null);
  resetConfirmEl.classList.add('hidden');
  resetRecordsBtn.classList.remove('hidden');
  startOverlay.classList.remove('hidden');
}

function startGame() {
  started = true;
  startOverlay.classList.add('hidden');
  init();
}

function togglePause() {
  if (gameOver) return;
  paused = !paused;
  if (!paused) {
    lastTime = performance.now();
    loop(lastTime);
  } else {
    cancelAnimationFrame(animId);
    overlayTitle.textContent = 'PAUSA';
    overlayScore.textContent = '';
    overlay.classList.remove('hidden');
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
      if (gameOver) return;
    }
  }
  draw();
  animId = requestAnimationFrame(loop);
}

function init() {
  board = createBoard();
  score = 0;
  lines = 0;
  level = 1;
  paused = false;
  gameOver = false;
  dropInterval = 1000;
  dropAccum = 0;
  freezeTimer = 0;
  tintTimer = 0;
  tintPending = false;
  powerMsg = '';
  combo = 0;
  maxCombo = 0;
  hideRecordsPanel();
  lastTime = performance.now();
  next = randomPiece();
  spawn();
  updateHUD();
  overlay.classList.add('hidden');
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (!started) return;
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyP') { togglePause(); return; }
  if (paused || gameOver) return;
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

restartBtn.addEventListener('click', () => {
  commitRecord(); // si quedaba un récord sin guardar, se guarda con el nombre del campo
  init();
});
saveRecordBtn.addEventListener('click', commitRecord);
nameInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); commitRecord(); }
});
playBtn.addEventListener('click', startGame);
resetRecordsBtn.addEventListener('click', () => {
  resetRecordsBtn.classList.add('hidden');
  resetConfirmEl.classList.remove('hidden');
});
resetNoBtn.addEventListener('click', () => {
  resetConfirmEl.classList.add('hidden');
  resetRecordsBtn.classList.remove('hidden');
});
resetYesBtn.addEventListener('click', () => {
  try { localStorage.removeItem(RECORDS_KEY); } catch (err) { /* sin almacenamiento */ }
  showStart();
});

showStart();
