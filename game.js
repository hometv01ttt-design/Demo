/* Pac-Man — single-file canvas game */
(() => {
  "use strict";

  // ---------- Constants ----------
  const TILE = 16;
  const COLS = 28;
  const ROWS = 31;

  // Each row is exactly COLS (28) characters.
  //  '#' wall, '.' pellet, 'o' power pellet, ' ' empty path,
  //  '-' ghost-house door (ghosts only)
  const RAW_MAZE = [
    "############################",
    "#............##............#",
    "#.####.#####.##.#####.####.#",
    "#o####.#####.##.#####.####o#",
    "#.####.#####.##.#####.####.#",
    "#..........................#",
    "#.####.##.########.##.####.#",
    "#.####.##.########.##.####.#",
    "#......##....##....##......#",
    "######.##### ## #####.######",
    "######.##### ## #####.######",
    "######.##          ##.######",
    "######.## ###--### ##.######",
    "######.## #      # ##.######",
    "      .   #      #   .      ",
    "######.## #      # ##.######",
    "######.## ######## ##.######",
    "######.##          ##.######",
    "######.## ######## ##.######",
    "######.##### ## #####.######",
    "#............##............#",
    "#.####.#####.##.#####.####.#",
    "#.####.#####.##.#####.####.#",
    "#o..##................##..o#",
    "###.##.##.########.##.##.###",
    "###.##.##.########.##.##.###",
    "#......##....##....##......#",
    "#.##########.##.##########.#",
    "#.##########.##.##########.#",
    "#..........................#",
    "############################",
  ];

  // Tile codes
  const T_EMPTY = 0;
  const T_WALL = 1;
  const T_PELLET = 2;
  const T_POWER = 3;
  const T_DOOR = 4;

  // Directions
  const DIRS = {
    up:    { x:  0, y: -1 },
    down:  { x:  0, y:  1 },
    left:  { x: -1, y:  0 },
    right: { x:  1, y:  0 },
    none:  { x:  0, y:  0 },
  };
  const OPPOSITE = { up: "down", down: "up", left: "right", right: "left", none: "none" };

  // Mode timings (seconds): simplified Pac-Man scatter/chase cycle
  const MODE_PLAN = [
    { mode: "scatter", time: 7 },
    { mode: "chase",   time: 20 },
    { mode: "scatter", time: 7 },
    { mode: "chase",   time: 20 },
    { mode: "scatter", time: 5 },
    { mode: "chase",   time: Infinity },
  ];

  const FRIGHT_TIME = 7;     // seconds
  const PAC_SPEED = 90;      // px/sec
  const GHOST_SPEED = 80;
  const GHOST_FRIGHT_SPEED = 50;
  const GHOST_EATEN_SPEED = 160;

  const GHOST_NAMES = ["blinky", "pinky", "inky", "clyde"];
  const GHOST_COLORS = {
    blinky: "#ff2d2d",
    pinky:  "#ffb8de",
    inky:   "#3df0ff",
    clyde:  "#ffb152",
  };
  // Scatter corners (col, row)
  const SCATTER_TARGETS = {
    blinky: { c: COLS - 2, r: 0 },
    pinky:  { c: 1,         r: 0 },
    inky:   { c: COLS - 1,  r: ROWS - 1 },
    clyde:  { c: 0,         r: ROWS - 1 },
  };

  // ---------- DOM ----------
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const scoreEl = document.getElementById("score");
  const highEl = document.getElementById("high-score");
  const livesEl = document.getElementById("lives");
  const levelEl = document.getElementById("level");
  const overlay = document.getElementById("overlay");
  const overlayMsg = document.getElementById("overlay-msg");

  // ---------- State ----------
  let maze;            // 2d array of tile codes
  let pelletCount;
  let score = 0;
  let highScore = parseInt(localStorage.getItem("pacman-high") || "0", 10);
  let lives = 3;
  let level = 1;
  let modeIndex = 0;
  let modeTimer = 0;
  let frightTimer = 0;
  let pac;
  let ghosts;
  let releaseTimers; // per-ghost release seconds
  let running = false;
  let paused = false;
  let gameOver = false;
  let levelClearedFlash = 0;
  let deathFlash = 0;
  let pacAnim = 0;

  // ---------- Maze helpers ----------
  function buildMaze() {
    maze = [];
    pelletCount = 0;
    for (let r = 0; r < ROWS; r++) {
      const row = [];
      for (let c = 0; c < COLS; c++) {
        const ch = RAW_MAZE[r][c];
        if (ch === "#") row.push(T_WALL);
        else if (ch === ".") { row.push(T_PELLET); pelletCount++; }
        else if (ch === "o") { row.push(T_POWER); pelletCount++; }
        else if (ch === "-") row.push(T_DOOR);
        else row.push(T_EMPTY);
      }
      maze.push(row);
    }
  }

  function tileAt(c, r) {
    if (r < 0 || r >= ROWS) return T_WALL;
    if (c < 0 || c >= COLS) return T_EMPTY; // tunnel
    return maze[r][c];
  }

  // forGhost: pass true to allow ghosts moving normally (door still blocks them).
  // canPassDoor: pass true ONLY when the ghost is leaving the house or returning eaten.
  function isWall(c, r, forGhost = false, canPassDoor = false) {
    const t = tileAt(c, r);
    if (t === T_WALL) return true;
    if (t === T_DOOR) return !canPassDoor; // door blocks pac and roaming ghosts
    return false;
  }

  function tileCenter(c, r) {
    return { x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 };
  }

  function pixelToTile(x, y) {
    return { c: Math.floor(x / TILE), r: Math.floor(y / TILE) };
  }

  // ---------- Entities ----------
  function makePac() {
    const start = tileCenter(13, 23);
    return {
      x: start.x,
      y: start.y,
      dir: "left",
      nextDir: "left",
      speed: PAC_SPEED,
      alive: true,
    };
  }

  function makeGhost(name, col, row, releaseAt) {
    const p = tileCenter(col, row);
    return {
      name,
      x: p.x,
      y: p.y,
      dir: "up",
      nextDir: "up",
      speed: GHOST_SPEED,
      state: "house",     // house | leaving | normal | frightened | eaten
      releaseAt,
      homeTile: { c: col, r: row },
    };
  }

  function resetEntities(keepScore = true) {
    pac = makePac();
    ghosts = [
      makeGhost("blinky", 13, 11, 0),     // already outside above door
      makeGhost("pinky",  13, 14, 0),
      makeGhost("inky",   11, 14, 4),
      makeGhost("clyde",  16, 14, 8),
    ];
    // Blinky starts above the door, already in normal state, heading left
    ghosts[0].state = "normal";
    ghosts[0].dir = "left";
    ghosts[0].nextDir = "left";
    modeIndex = 0;
    modeTimer = 0;
    frightTimer = 0;
    if (!keepScore) score = 0;
  }

  // ---------- Input ----------
  const keyMap = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right",
  };

  window.addEventListener("keydown", (e) => {
    const dir = keyMap[e.code];
    if (dir) {
      e.preventDefault();
      if (running && !paused && !gameOver) pac.nextDir = dir;
      else if (!running) startGame();
    } else if (e.code === "Space") {
      e.preventDefault();
      if (gameOver) startGame(true);
      else if (!running) startGame();
      else togglePause();
    } else if (e.code === "KeyP") {
      e.preventDefault();
      if (running && !gameOver) togglePause();
    }
  });

  document.querySelectorAll(".touch-controls .dpad").forEach((btn) => {
    const dir = btn.dataset.dir;
    const handler = (ev) => {
      ev.preventDefault();
      if (!running) startGame();
      else if (!gameOver) pac.nextDir = dir;
    };
    btn.addEventListener("touchstart", handler, { passive: false });
    btn.addEventListener("mousedown", handler);
  });

  overlay.addEventListener("click", () => {
    if (gameOver) startGame(true);
    else if (!running) startGame();
  });

  // ---------- Game flow ----------
  function startGame(reset = false) {
    if (reset || gameOver) {
      score = 0;
      lives = 3;
      level = 1;
      gameOver = false;
      buildMaze();
    }
    if (!maze) buildMaze();
    resetEntities();
    paused = false;
    running = true;
    overlay.classList.add("hidden");
    updateHUD();
  }

  function togglePause() {
    paused = !paused;
    if (paused) {
      overlayMsg.textContent = "Paused — press P to resume";
      overlay.classList.remove("hidden");
    } else {
      overlay.classList.add("hidden");
    }
  }

  function loseLife() {
    if (deathFlash > 0) return; // already dying
    lives -= 1;
    updateHUD();
    deathFlash = 1.2;
    if (lives <= 0) {
      gameOver = true;
      running = false;
      if (score > highScore) {
        highScore = score;
        localStorage.setItem("pacman-high", String(highScore));
      }
      overlayMsg.textContent = `Game Over — Score ${score}. Press SPACE to play again.`;
      overlay.classList.remove("hidden");
    } else {
      // Reset positions only
      setTimeout(() => { if (!gameOver) resetEntities(true); }, 800);
    }
  }

  function nextLevel() {
    level += 1;
    levelClearedFlash = 1.4;
    updateHUD();
    setTimeout(() => {
      buildMaze();
      resetEntities(true);
      running = true;
      // Ghost speed-up per level is handled inside updateGhost.
    }, 1200);
  }

  function updateHUD() {
    scoreEl.textContent = score;
    highEl.textContent = Math.max(score, highScore);
    livesEl.textContent = lives;
    levelEl.textContent = level;
  }

  // ---------- Movement ----------
  // Returns true when the entity center is essentially aligned to the tile center
  // along the perpendicular axis of motion (so it can turn).
  function canTurn(ent, dir, forGhost) {
    const center = pixelOnTileCenter(ent);
    if (!center) return false;
    const { c, r } = pixelToTile(ent.x, ent.y);
    const d = DIRS[dir];
    return !isWall(c + d.x, r + d.y, forGhost);
  }

  function pixelOnTileCenter(ent) {
    const cx = (Math.floor(ent.x / TILE) + 0.5) * TILE;
    const cy = (Math.floor(ent.y / TILE) + 0.5) * TILE;
    return Math.abs(ent.x - cx) < 0.6 && Math.abs(ent.y - cy) < 0.6;
  }

  function snapToTileCenter(ent) {
    ent.x = (Math.floor(ent.x / TILE) + 0.5) * TILE;
    ent.y = (Math.floor(ent.y / TILE) + 0.5) * TILE;
  }

  function moveEntity(ent, dt, forGhost) {
    // Instant reversal — Pac-Man feels much better with this
    if (ent.nextDir && ent.nextDir === OPPOSITE[ent.dir]) {
      ent.dir = ent.nextDir;
    }

    // Try to apply nextDir if at a tile center and not blocked
    if (ent.nextDir && ent.nextDir !== ent.dir && canTurn(ent, ent.nextDir, forGhost)) {
      // Lateral turns require alignment, which canTurn already checks.
      snapToTileCenter(ent);
      ent.dir = ent.nextDir;
    }

    // If currently moving into a wall, check if we can stop or continue
    const d = DIRS[ent.dir];
    let nx = ent.x + d.x * ent.speed * dt;
    let ny = ent.y + d.y * ent.speed * dt;

    // Predict the tile we are entering on the leading edge
    const leadX = nx + d.x * (TILE / 2 - 1);
    const leadY = ny + d.y * (TILE / 2 - 1);
    const lead = pixelToTile(leadX, leadY);

    if (isWall(lead.c, lead.r, forGhost)) {
      // Snap to tile center and stop
      snapToTileCenter(ent);
      return;
    }

    ent.x = nx;
    ent.y = ny;

    // Tunnel wrap on row 14
    if (ent.x < -TILE / 2) ent.x = COLS * TILE + TILE / 2 - 1;
    if (ent.x > COLS * TILE + TILE / 2) ent.x = -TILE / 2 + 1;
  }

  // ---------- Pac-Man update ----------
  function updatePac(dt) {
    moveEntity(pac, dt, false);
    pacAnim += dt * 10;

    // Eat pellet at current tile
    const { c, r } = pixelToTile(pac.x, pac.y);
    const t = tileAt(c, r);
    if (t === T_PELLET) {
      maze[r][c] = T_EMPTY;
      pelletCount--;
      score += 10;
      if (score > highScore) highScore = score;
    } else if (t === T_POWER) {
      maze[r][c] = T_EMPTY;
      pelletCount--;
      score += 50;
      frightTimer = FRIGHT_TIME;
      // Reverse all non-eaten ghosts
      for (const g of ghosts) {
        if (g.state === "normal" || g.state === "frightened") {
          g.state = "frightened";
          g.dir = OPPOSITE[g.dir] || g.dir;
          g.nextDir = g.dir;
        }
      }
      if (score > highScore) highScore = score;
    }

    if (pelletCount <= 0) {
      running = false;
      nextLevel();
    }
  }

  // ---------- Ghost AI ----------
  function ghostTarget(g) {
    if (g.state === "frightened") return null; // random
    if (g.state === "eaten") return { c: 13, r: 12 }; // door
    if (modeIsScatter()) return SCATTER_TARGETS[g.name];

    const pacTile = pixelToTile(pac.x, pac.y);
    const pacDir = DIRS[pac.dir];

    if (g.name === "blinky") return pacTile;
    if (g.name === "pinky") {
      return { c: pacTile.c + pacDir.x * 4, r: pacTile.r + pacDir.y * 4 };
    }
    if (g.name === "inky") {
      const blinky = ghosts[0];
      const bt = pixelToTile(blinky.x, blinky.y);
      const ahead = { c: pacTile.c + pacDir.x * 2, r: pacTile.r + pacDir.y * 2 };
      return { c: ahead.c * 2 - bt.c, r: ahead.r * 2 - bt.r };
    }
    if (g.name === "clyde") {
      const bt = pixelToTile(g.x, g.y);
      const dx = bt.c - pacTile.c, dy = bt.r - pacTile.r;
      if (dx * dx + dy * dy > 64) return pacTile;
      return SCATTER_TARGETS.clyde;
    }
    return pacTile;
  }

  function modeIsScatter() {
    return MODE_PLAN[modeIndex].mode === "scatter";
  }

  function pickGhostDir(g) {
    // At a tile center, pick the direction (excluding reverse) that minimizes
    // distance to the target. In frightened mode, pick a random valid direction.
    const { c, r } = pixelToTile(g.x, g.y);
    const opts = ["up", "left", "down", "right"]; // tie-break order matters
    const valid = opts.filter((dir) => {
      if (dir === OPPOSITE[g.dir]) return false;
      const d = DIRS[dir];
      return !isWall(c + d.x, r + d.y, true);
    });
    if (valid.length === 0) {
      // dead-end; allow reverse
      return OPPOSITE[g.dir];
    }
    if (g.state === "frightened") {
      return valid[Math.floor(Math.random() * valid.length)];
    }
    const target = ghostTarget(g) || { c, r };
    let best = valid[0];
    let bestDist = Infinity;
    for (const dir of valid) {
      const d = DIRS[dir];
      const nc = c + d.x, nr = r + d.y;
      const dx = nc - target.c, dy = nr - target.r;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) { bestDist = dist; best = dir; }
    }
    return best;
  }

  function updateGhost(g, dt) {
    // Handle release from house
    if (g.state === "house") {
      g.releaseAt -= dt;
      // Bob up and down
      const home = tileCenter(g.homeTile.c, g.homeTile.r);
      g.y += Math.sin(performance.now() / 220 + g.homeTile.c) * 8 * dt;
      g.y = Math.max(home.y - 4, Math.min(home.y + 4, g.y));
      if (g.releaseAt <= 0) {
        g.state = "leaving";
      }
      return;
    }

    if (g.state === "leaving") {
      // Move toward door tile, then out
      const target = tileCenter(13, 11);
      const dx = target.x - g.x, dy = target.y - g.y;
      const dist = Math.hypot(dx, dy);
      const step = GHOST_SPEED * dt;
      if (dist < step) {
        g.x = target.x; g.y = target.y;
        g.state = "normal";
        g.dir = "left";
        g.nextDir = "left";
      } else {
        g.x += (dx / dist) * step;
        g.y += (dy / dist) * step;
      }
      return;
    }

    if (g.state === "eaten") {
      // Eyes float in a straight line back to the ghost house entry.
      const target = tileCenter(13, 12);
      const dx = target.x - g.x, dy = target.y - g.y;
      const dist = Math.hypot(dx, dy);
      const step = GHOST_EATEN_SPEED * dt;
      if (dist < step) {
        // Drop into the house and start the leave sequence again
        const home = tileCenter(13, 14);
        g.x = home.x; g.y = home.y;
        g.state = "leaving";
        g.dir = "up";
        g.nextDir = "up";
      } else {
        g.x += (dx / dist) * step;
        g.y += (dy / dist) * step;
      }
      return;
    }

    // Normal / frightened: tile-based AI
    g.speed = g.state === "frightened" ? GHOST_FRIGHT_SPEED
            : GHOST_SPEED + (level - 1) * 4;

    if (pixelOnTileCenter(g)) {
      g.nextDir = pickGhostDir(g);
    }
    moveEntity(g, dt, true);
  }

  // ---------- Collision ----------
  function checkCollisions() {
    const pacTile = pixelToTile(pac.x, pac.y);
    for (const g of ghosts) {
      if (g.state === "house" || g.state === "eaten") continue;
      const gt = pixelToTile(g.x, g.y);
      if (gt.c === pacTile.c && gt.r === pacTile.r) {
        if (g.state === "frightened") {
          g.state = "eaten";
          score += 200;
          if (score > highScore) highScore = score;
        } else {
          // Pac dies
          loseLife();
          return;
        }
      }
    }
  }

  // ---------- Drawing ----------
  function drawMaze() {
    // Background
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const t = maze[r][c];
        const px = c * TILE, py = r * TILE;
        if (t === T_WALL) {
          // Rounded blue wall block
          ctx.fillStyle = "#1f3df5";
          ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
          ctx.strokeStyle = "#2a4dff";
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 2.5, py + 2.5, TILE - 5, TILE - 5);
        } else if (t === T_DOOR) {
          ctx.fillStyle = "#ff9bd1";
          ctx.fillRect(px + 2, py + TILE / 2 - 1, TILE - 4, 2);
        } else if (t === T_PELLET) {
          ctx.fillStyle = "#ffe98a";
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, 1.8, 0, Math.PI * 2);
          ctx.fill();
        } else if (t === T_POWER) {
          const pulse = 2 + Math.sin(performance.now() / 150) * 1.2;
          ctx.fillStyle = "#ffe98a";
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, 4 + pulse * 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  function drawPac() {
    ctx.save();
    ctx.translate(pac.x, pac.y);
    const angles = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
    ctx.rotate(angles[pac.dir] || 0);
    const mouth = (Math.sin(pacAnim) + 1) * 0.35; // 0..0.7 rad
    ctx.fillStyle = "#ffcc00";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, TILE / 2 - 1, mouth, Math.PI * 2 - mouth);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawGhost(g) {
    const blinkFright = g.state === "frightened" && frightTimer < 2 &&
      Math.floor(performance.now() / 200) % 2 === 0;
    let body;
    if (g.state === "eaten") body = null;
    else if (g.state === "frightened") body = blinkFright ? "#ffffff" : "#2727ff";
    else body = GHOST_COLORS[g.name];

    const x = g.x, y = g.y;
    const r = TILE / 2 - 1;

    if (body) {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(x, y - 1, r, Math.PI, 0);
      ctx.lineTo(x + r, y + r - 1);
      // wavy bottom
      const wave = 3;
      for (let i = 0; i < wave; i++) {
        const t = i / wave;
        ctx.lineTo(x + r - (2 * r) * (t + 0.5 / wave), y + r - 1 - (i % 2 === 0 ? 0 : 3));
      }
      ctx.lineTo(x - r, y + r - 1);
      ctx.closePath();
      ctx.fill();
    }

    // Eyes
    const eyeOffsetX = DIRS[g.dir].x * 1.5;
    const eyeOffsetY = DIRS[g.dir].y * 1.5;
    if (g.state === "frightened" && !blinkFright) {
      // Cross-eye / mouth for frightened
      ctx.fillStyle = "#ffcccc";
      ctx.fillRect(x - 4, y - 1, 2, 2);
      ctx.fillRect(x + 2, y - 1, 2, 2);
      ctx.strokeStyle = "#ffcccc";
      ctx.beginPath();
      ctx.moveTo(x - 4, y + 4);
      ctx.lineTo(x - 2, y + 2);
      ctx.lineTo(x, y + 4);
      ctx.lineTo(x + 2, y + 2);
      ctx.lineTo(x + 4, y + 4);
      ctx.stroke();
    } else {
      // Normal / eaten eyes
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(x - 3, y - 2, 2.5, 0, Math.PI * 2);
      ctx.arc(x + 3, y - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1230ff";
      ctx.beginPath();
      ctx.arc(x - 3 + eyeOffsetX, y - 2 + eyeOffsetY, 1.2, 0, Math.PI * 2);
      ctx.arc(x + 3 + eyeOffsetX, y - 2 + eyeOffsetY, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawDeath() {
    // Simple flash
    ctx.fillStyle = `rgba(255,255,255,${Math.min(deathFlash, 0.4)})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawCleared() {
    ctx.fillStyle = `rgba(255,204,0,${Math.min(levelClearedFlash * 0.4, 0.4)})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // ---------- Main loop ----------
  let lastTime = performance.now();

  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    // Tick visual flash timers regardless of simulation state
    if (deathFlash > 0) deathFlash -= dt;
    if (levelClearedFlash > 0) levelClearedFlash -= dt;

    const simulating = running && !paused && !gameOver
      && deathFlash <= 0 && levelClearedFlash <= 0;

    if (simulating) {
      // Mode timer
      if (frightTimer > 0) {
        frightTimer -= dt;
        if (frightTimer <= 0) {
          frightTimer = 0;
          for (const g of ghosts) if (g.state === "frightened") g.state = "normal";
        }
      } else {
        modeTimer += dt;
        if (modeTimer >= MODE_PLAN[modeIndex].time && modeIndex < MODE_PLAN.length - 1) {
          modeIndex++;
          modeTimer = 0;
          // Reverse ghosts on mode switch
          for (const g of ghosts) {
            if (g.state === "normal") {
              g.dir = OPPOSITE[g.dir] || g.dir;
              g.nextDir = g.dir;
            }
          }
        }
      }

      updatePac(dt);
      for (const g of ghosts) updateGhost(g, dt);
      checkCollisions();
      updateHUD();
    }

    drawMaze();
    if (pac && (running || gameOver)) drawPac();
    if (ghosts) for (const g of ghosts) drawGhost(g);
    if (deathFlash > 0) drawDeath();
    if (levelClearedFlash > 0) drawCleared();

    requestAnimationFrame(loop);
  }

  // ---------- Init ----------
  buildMaze();
  resetEntities();
  updateHUD();
  highEl.textContent = highScore;
  requestAnimationFrame(loop);
})();
