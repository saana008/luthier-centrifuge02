(() => {
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const startBtn = document.getElementById("start-btn");
  const nextBtn = document.getElementById("next-btn");
  const muteBtn = document.getElementById("mute-btn");
  const retryBtn = document.getElementById("retry-btn");
  const overlay = document.getElementById("overlay");
  const finalStats = document.getElementById("final-stats");
  const scoreEl = document.getElementById("score");
  const waveEl = document.getElementById("wave");
  const phaseLabelEl = document.getElementById("phase-label");
  const phaseBarEl = document.getElementById("phase-bar");
  const tensionValueEl = document.getElementById("tension-value");
  const tensionBarEl = document.getElementById("tension-bar");
  const l1HudEl = document.getElementById("level1-hud");
  const l1StatusEl = document.getElementById("l1-status");
  const l1ProgressEl = document.getElementById("l1-progress");
  const l1ScoreEl = document.getElementById("l1-score");
  const l1TimeEl = document.getElementById("l1-time");

  const W = canvas.width;
  const H = canvas.height;
  const TWO_PI = Math.PI * 2;
  const PHASE_DURATION = 9.0; // seconds per expansion / contraction cycle
  const REDUCED_MOTION =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Lightweight Web Audio synth with mute toggle
  let audioCtx = null;
  let muted = false;

  function playTone(freq, duration, type = "triangle", gainVal = 0.08, delay = 0) {
    if (muted || typeof window === "undefined") return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playSound(kind) {
    if (kind === "action") playTone(260, 0.09, "triangle", 0.06);
    else if (kind === "success") playTone(523.25, 0.14, "sine", 0.08);
    else if (kind === "error") playTone(135, 0.16, "sawtooth", 0.05);
    else if (kind === "warning") {
      playTone(440, 0.12, "square", 0.04, 0);
      playTone(392, 0.14, "square", 0.04, 0.15);
    } else if (kind === "complete") {
      playTone(523.25, 0.18, "triangle", 0.08, 0);
      playTone(659.25, 0.18, "triangle", 0.08, 0.12);
      playTone(783.99, 0.28, "triangle", 0.09, 0.24);
    }
  }

  // Separate rule configuration per level
  const LEVEL_RULES = {
    1: {
      tempCycleEnabled: false,
      tensionEnabled: false,
      ringSpeedFactor: 0.65,
      baseTensionDrift: 0,
      wrongBandTension: 0,
      spinReliefScale: 0,
    },
    2: {
      tempCycleEnabled: true,
      tensionEnabled: true,
      ringSpeedFactor: 1.08,
      baseTensionDrift: 2.2,
      contractionTensionDrift: 4.1,
      wrongBandTension: 2.6,
      spinReliefScale: 0.34,
    },
  };

  const ORE_TYPES = [
    { id: 0, name: "Amber", color: "#f2a949", glow: "rgba(242,169,73,0.45)", density: 0.72, radius: 5.5 },
    { id: 1, name: "Quartz", color: "#58c7d4", glow: "rgba(88,199,212,0.45)", density: 1.0, radius: 6.5 },
    { id: 2, name: "Iron", color: "#d7d0c8", glow: "rgba(215,208,200,0.4)", density: 1.32, radius: 7.5 },
  ];

  // Subtle ambient starfield for the orbital acoustic workshop backdrop
  const stars = Array.from({ length: 75 }, (_, i) => ({
    x: (i * 197.3) % W,
    y: (i * 113.7) % H,
    r: 0.8 + (i % 3) * 0.6,
    twinkle: i * 0.9,
  }));

  const state = {
    running: false,
    score: 0,
    wave: 1,
    separatedTotal: 0,
    tension: 0, // 0..100
    phase: "expansion", // "expansion" | "contraction"
    phaseTimer: 0,
    time: 0,
    lastFrame: 0,
    activeKeys: new Set(),
    pointerRigIndex: -1,
    rigs: [],
    sparks: [],
    level: 1,
    guidedStage: true,
    firstHintActive: true,
    level1Target: 6,
    level1Elapsed: 0,
    level1Completed: false,
    level1Snapshot: null,
    resultShown: false,
    hazard: { status: "calm", timer: 0 }, // "calm" | "warning" | "active" | "recovery"
  };

  const HAZARD_DURATIONS = {
    calm: 6.0,
    warning: 2.0,
    active: 3.0,
    recovery: 3.0,
  };

  function createRig(index, x, y, keyLabel) {
    const resetValue = {
      x,
      y,
      angle: index * 1.1,
      ringAngle: index * 0.7,
      spinVel: 0.5,
      state: "idle", // "idle" | "selected" | "completed"
      separatedCount: 0,
      targetOres: 6,
    };
    return {
      index,
      keyLabel,
      position: { x, y },
      shape: { kind: "circle", drumRadius: 48, collectorRadius: 84 },
      x,
      y,
      drumRadius: 48,
      collectorRadius: 84,
      angle: resetValue.angle,
      ringAngle: resetValue.ringAngle,
      spinVel: resetValue.spinVel,
      spinning: false,
      state: resetValue.state,
      separatedCount: resetValue.separatedCount,
      targetOres: resetValue.targetOres,
      resetValue,
      ores: [],
      spawnTimer: 0.8 + index * 0.35,
      pulse: 0,
    };
  }

  function applyRigReset(rig) {
    const rv = rig.resetValue;
    rig.position.x = rv.x;
    rig.position.y = rv.y;
    rig.x = rv.x;
    rig.y = rv.y;
    rig.angle = rv.angle;
    rig.ringAngle = rv.ringAngle;
    rig.spinVel = rv.spinVel;
    rig.spinning = false;
    rig.state = rv.state;
    rig.separatedCount = rv.separatedCount;
    rig.targetOres = rv.targetOres;
    rig.ores = [];
    rig.spawnTimer = 0.8 + rig.index * 0.35;
    rig.pulse = 0;
  }

  function resetGame() {
    state.score = 0;
    state.wave = 1;
    state.separatedTotal = 0;
    state.tension = 0;
    state.phase = "expansion";
    state.phaseTimer = 0;
    state.sparks = [];
    state.pointerRigIndex = -1;
    state.activeKeys.clear();
    state.level = 1;
    state.guidedStage = true;
    state.firstHintActive = true;
    state.level1Elapsed = 0;
    state.level1Completed = false;
    state.level1Snapshot = null;
    state.resultShown = false;
    state.hazard = { status: "calm", timer: 0 };
    l1HudEl.classList.remove("frozen");
    nextBtn.classList.add("hidden");

    if (state.rigs.length === 0) {
      state.rigs = [
        createRig(0, W * 0.23, H * 0.54, "1"),
        createRig(1, W * 0.5, H * 0.36, "2"),
        createRig(2, W * 0.77, H * 0.54, "3"),
      ];
    } else {
      for (const rig of state.rigs) {
        applyRigReset(rig);
      }
    }

    // Seed each drum with initial mixed ores
    for (const rig of state.rigs) {
      for (let i = 0; i < 6; i++) {
        spawnOre(rig);
      }
    }

    syncHud();
  }

  function spawnOre(rig) {
    if (rig.ores.length >= 16) return;
    const type = ORE_TYPES[Math.floor(Math.random() * ORE_TYPES.length)];
    const a = Math.random() * TWO_PI;
    const dist = 6 + Math.random() * 18;
    rig.ores.push({
      type,
      angle: a,
      dist,
      vDist: 0,
      vAngle: (Math.random() - 0.5) * 0.8,
    });
  }

  function emitSparks(x, y, color, count = 8) {
    if (REDUCED_MOTION) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TWO_PI;
      const spd = 40 + Math.random() * 110;
      state.sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        color,
      });
    }
  }

  function normalizeAngle(a) {
    const m = a % TWO_PI;
    return m < 0 ? m + TWO_PI : m;
  }

  function update(dt) {
    state.time += dt;
    if (!state.running) return;

    if (!state.level1Completed) {
      state.level1Elapsed += dt;
    }

    const rules = LEVEL_RULES[state.level] || LEVEL_RULES[1];

    // Temperature cycle: expansion <-> contraction (active only in Level 2)
    if (rules.tempCycleEnabled) {
      state.phaseTimer += dt;
      if (state.phaseTimer >= PHASE_DURATION) {
        state.phaseTimer -= PHASE_DURATION;
        state.phase = state.phase === "expansion" ? "contraction" : "expansion";
      }
    } else {
      state.phase = "expansion";
      state.phaseTimer = 0;
    }

    const isExpansion = state.phase === "expansion";
    let totalActiveSpin = 0;

    for (const rig of state.rigs) {
      const keySpin = state.activeKeys.has(rig.keyLabel) || state.activeKeys.has(" ");
      rig.spinning = keySpin || state.pointerRigIndex === rig.index;
      if (rig.separatedCount >= rig.targetOres) {
        rig.state = "completed";
      } else if (rig.spinning) {
        rig.state = "selected";
      } else {
        rig.state = "idle";
      }

      // Spin physics
      const spinAccel = isExpansion ? 11.5 : 8.5;
      const drag = isExpansion ? 1.8 : 2.35;
      if (rig.spinning) {
        rig.spinVel = Math.min(rig.spinVel + spinAccel * dt, 9.2);
      } else {
        rig.spinVel = Math.max(0.25, rig.spinVel - drag * dt);
      }

      totalActiveSpin += rig.spinVel;
      rig.angle += rig.spinVel * dt;
      // Tutorial constraint: slower collector ring rotation in Level 1 so matching bands are readable
      const ringSpeedFactor = state.guidedStage ? 0.65 : 1 + (state.wave - 1) * 0.08;
      rig.ringAngle += (isExpansion ? 0.28 : -0.42) * ringSpeedFactor * dt;
      rig.pulse = Math.max(0, rig.pulse - dt * 2.5);

      // Track which collector band is currently passing the top exit gate (-PI/2)
      const gateRel = normalizeAngle(-Math.PI / 2 - rig.ringAngle);
      rig.openCollectorBand = Math.floor(gateRel / (TWO_PI / 3));

      // Periodic ore feed
      rig.spawnTimer -= dt * (1 + (state.wave - 1) * 0.12);
      if (rig.spawnTimer <= 0) {
        spawnOre(rig);
        rig.spawnTimer = Math.max(1.1, 2.35 - state.wave * 0.12);
      }

      // Ore centrifugal separation
      for (let i = rig.ores.length - 1; i >= 0; i--) {
        const ore = rig.ores[i];
        const densityFactor = isExpansion
          ? 1.18 / ore.type.density
          : 0.72 * ore.type.density;

        const centrifugal = rig.spinVel * rig.spinVel * 1.45 * densityFactor;
        const inwardRestoring = isExpansion ? 16 : 26;
        ore.vDist += (centrifugal - inwardRestoring) * dt;
        ore.vDist *= Math.pow(0.25, dt);
        ore.dist += ore.vDist * dt;
        ore.angle += (rig.spinVel * 0.85 + ore.vAngle) * dt;

        if (ore.dist < 6) {
          ore.dist = 6;
          ore.vDist = Math.abs(ore.vDist) * 0.35;
        }

        // Check outer collector ring contact using sprite bounds (dist + ore radius)
        // Collector opens only when the matching band passes; ore.collected prevents double credit
        if (!ore.collected && ore.dist + ore.type.radius >= rig.collectorRadius - 6) {
          const relAngle = normalizeAngle(ore.angle - rig.ringAngle);
          const sectorSize = TWO_PI / 3;
          const hitSector = Math.floor(relAngle / sectorSize);
          const bandMatches = hitSector === ore.type.id && rig.openCollectorBand === ore.type.id;
          const hitX = rig.x + Math.cos(ore.angle) * rig.collectorRadius;
          const hitY = rig.y + Math.sin(ore.angle) * rig.collectorRadius;

          if (bandMatches) {
            ore.collected = true;
            state.score += isExpansion ? 15 : 25;
            state.separatedTotal += 1;
            rig.separatedCount += 1;
            if (rig.separatedCount >= rig.targetOres) {
              rig.state = "completed";
            }
            if (state.firstHintActive) {
              state.firstHintActive = false;
            }
            if (state.level === 1 && !state.level1Completed && state.separatedTotal >= state.level1Target) {
              completeLevel1();
            } else if (
              state.level === 2 &&
              state.rigs.every((r) => r.separatedCount >= r.targetOres)
            ) {
              completeLevel2();
            }
            state.tension = Math.max(0, state.tension - (isExpansion ? 2.4 : 3.2));
            rig.pulse = 1;
            playSound("success");
            emitSparks(hitX, hitY, ore.type.color, 10);
            rig.ores.splice(i, 1);

            const nextWave = 1 + Math.floor(state.separatedTotal / 18);
            if (nextWave > state.wave) {
              state.wave = nextWave;
            }
          } else {
            // Collector stays closed until the matching band passes; gently return ore to drum
            ore.dist = rig.drumRadius - 8;
            ore.vDist = -42;
            if (!state.guidedStage) {
              state.tension = Math.min(100, state.tension + 2.6);
            }
            playSound("error");
            emitSparks(hitX, hitY, "#e05a47", 5);
          }
        }
      }
    }

    // Ambient dissonant string tension drift + hazard cycle (Level 2 constraint only)
    if (rules.tensionEnabled) {
      state.hazard.timer += dt;
      const limit = HAZARD_DURATIONS[state.hazard.status];
      if (state.hazard.timer >= limit) {
        state.hazard.timer -= limit;
        if (state.hazard.status === "calm") {
          state.hazard.status = "warning";
          playSound("warning");
        }
        else if (state.hazard.status === "warning") state.hazard.status = "active";
        else if (state.hazard.status === "active") state.hazard.status = "recovery";
        else state.hazard.status = "calm";
      }

      const avgSpin = totalActiveSpin / state.rigs.length;
      const baseDrift =
        (isExpansion ? rules.baseTensionDrift : rules.contractionTensionDrift) +
        (state.wave - 1) * 0.45;
      const spinRelief = Math.min(2.6, avgSpin * rules.spinReliefScale);
      let hazardDelta = 0;
      if (state.hazard.status === "active") hazardDelta = 4.5;
      else if (state.hazard.status === "recovery") hazardDelta = -5.0;

      state.tension = Math.max(0, Math.min(100, state.tension + (baseDrift - spinRelief + hazardDelta) * dt));
    } else {
      state.hazard.status = "calm";
      state.hazard.timer = 0;
      state.tension = Math.max(0, Math.min(25, state.tension * 0.985));
    }

    // Update sparks
    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const s = state.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.96;
      s.vy *= 0.96;
      s.life -= dt;
      if (s.life <= 0) state.sparks.splice(i, 1);
    }

    if (state.tension >= 100) {
      endGame();
    }

    syncHud();
  }

  function syncHud() {
    scoreEl.textContent = String(state.score);
    waveEl.textContent = String(state.wave);

    const isExp = state.phase === "expansion";
    phaseLabelEl.textContent = isExp ? "EXPANSION" : "CONTRACTION";
    phaseLabelEl.className = "hud-value " + (isExp ? "phase-expansion" : "phase-contraction");
    phaseBarEl.style.width = `${Math.min(100, (state.phaseTimer / PHASE_DURATION) * 100)}%`;
    phaseBarEl.style.backgroundColor = isExp ? "#f2a949" : "#58c7d4";

    const tPct = Math.round(state.tension);
    tensionValueEl.textContent = `${tPct}%`;
    tensionBarEl.style.width = `${tPct}%`;

    // Compact Level 1 HUD (freezes upon completion)
    if (state.level1Completed && state.level1Snapshot) {
      l1StatusEl.textContent = "COMPLETE";
      l1ProgressEl.textContent = state.level1Snapshot.progress;
      l1ScoreEl.textContent = String(state.level1Snapshot.score);
      l1TimeEl.textContent = `${state.level1Snapshot.time}s`;
    } else {
      l1StatusEl.textContent = "ACTIVE";
      l1ProgressEl.textContent = `${Math.min(state.separatedTotal, state.level1Target)}/${state.level1Target}`;
      l1ScoreEl.textContent = String(state.score);
      l1TimeEl.textContent = `${state.level1Elapsed.toFixed(1)}s`;
    }
  }

  function completeLevel1() {
    if (state.resultShown) return;
    state.resultShown = true;
    state.level1Completed = true;
    state.level1Snapshot = {
      progress: `${state.separatedTotal}/${state.level1Target}`,
      score: state.score,
      time: state.level1Elapsed.toFixed(1),
    };
    l1HudEl.classList.add("frozen");
    playSound("complete");
    state.running = false;
    finalStats.textContent = `Level 1 complete! Separated ${state.level1Snapshot.progress} ores · Score ${state.level1Snapshot.score} · Time ${state.level1Snapshot.time}s`;
    finalStats.classList.remove("hidden");
    startBtn.textContent = "PLAY AGAIN";
    nextBtn.classList.remove("hidden");
    overlay.classList.remove("hidden");
    syncHud();
  }

  function completeLevel2() {
    if (state.resultShown) return;
    state.resultShown = true;
    playSound("complete");
    state.running = false;
    const totalDone = state.rigs.reduce((sum, r) => sum + r.separatedCount, 0);
    finalStats.textContent = `Victory! All 3 Level 2 centrifuge rigs completed (${totalDone} ores) · Final Score ${state.score}`;
    finalStats.classList.remove("hidden");
    startBtn.textContent = "PLAY AGAIN";
    nextBtn.classList.add("hidden");
    overlay.classList.remove("hidden");
    syncHud();
  }

  function startLevel2() {
    clearInputs();
    state.sparks = [];
    state.level = 2;
    state.wave = 2;
    state.guidedStage = false;
    state.firstHintActive = false;
    state.resultShown = false;
    state.tension = 0;
    state.phase = "expansion";
    state.phaseTimer = 0;
    state.hazard = { status: "calm", timer: 0 };
    state.running = true;

    // Separate Level 2 multi-node layout across acoustic benches
    state.rigs = [
      createRig(0, W * 0.2, H * 0.38, "1"),
      createRig(1, W * 0.5, H * 0.62, "2"),
      createRig(2, W * 0.8, H * 0.38, "3"),
    ];
    for (const rig of state.rigs) {
      rig.targetOres = 8;
      for (let i = 0; i < 6; i++) spawnOre(rig);
    }

    nextBtn.classList.add("hidden");
    finalStats.classList.add("hidden");
    overlay.classList.add("hidden");
    syncHud();
  }

  function endGame() {
    if (state.resultShown) return;
    state.resultShown = true;
    state.running = false;
    const reason =
      state.hazard.status === "active"
        ? "Route blocked: dissonant string surge hit 100% tension"
        : "Route blocked: ambient string tension reached 100%";
    finalStats.textContent = `${reason} · Score ${state.score} · Wave ${state.wave} · ${state.separatedTotal} ores separated`;
    finalStats.classList.remove("hidden");
    startBtn.textContent = "SPIN AGAIN";
    nextBtn.classList.add("hidden");
    overlay.classList.remove("hidden");
  }

  function drawBackground() {
    // Low-contrast acoustic workshop backdrop so bright rigs pop clearly
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.28, 40, W * 0.5, H * 0.5, W * 0.72);
    if (state.phase === "expansion") {
      bg.addColorStop(0, "#1c1612");
      bg.addColorStop(1, "#090706");
    } else {
      bg.addColorStop(0, "#10191e");
      bg.addColorStop(1, "#06080b");
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle stars through workshop skylight
    for (const s of stars) {
      const alpha = 0.14 + 0.18 * Math.sin(state.time * 1.2 + s.twinkle);
      ctx.fillStyle = `rgba(220, 212, 198, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TWO_PI);
      ctx.fill();
    }

    // Muted overhead workshop lamp cones framing the 3 bench rigs
    for (const rig of state.rigs) {
      const cone = ctx.createLinearGradient(rig.x, 0, rig.x, rig.y + 40);
      cone.addColorStop(0, "rgba(217, 164, 65, 0.08)");
      cone.addColorStop(1, "rgba(217, 164, 65, 0)");
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(rig.x - 28, 0);
      ctx.lineTo(rig.x + 28, 0);
      ctx.lineTo(rig.x + 115, rig.y + 40);
      ctx.lineTo(rig.x - 115, rig.y + 40);
      ctx.closePath();
      ctx.fill();
    }

    // Calm acoustic workshop bench planks across bottom (low contrast)
    ctx.save();
    ctx.fillStyle = "rgba(29, 21, 15, 0.85)";
    ctx.fillRect(0, H - 96, W, 96);
    ctx.strokeStyle = "rgba(180, 140, 82, 0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, H - 96);
    ctx.lineTo(W, H - 96);
    ctx.stroke();

    // Subtle wood grain lines
    ctx.strokeStyle = "rgba(255, 224, 178, 0.03)";
    for (let y = H - 84; y < H; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y + Math.sin(y) * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawStrings() {
    const pairs = [
      [0, 1],
      [1, 2],
      [0, 2],
    ];
      const tRatio = state.tension / 100;
      const vibAmp = REDUCED_MOTION ? 0 : 1 + tRatio * 8;

    for (const [aIdx, bIdx] of pairs) {
      const a = state.rigs[aIdx];
      const b = state.rigs[bIdx];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const perpX = -(b.y - a.y);
      const perpY = b.x - a.x;
      const len = Math.hypot(perpX, perpY) || 1;
      const offset = Math.sin(state.time * (14 + tRatio * 34) + aIdx) * vibAmp;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx + (perpX / len) * offset, my + (perpY / len) * offset, b.x, b.y);
      ctx.lineWidth = 2 + tRatio * 1.5;
      ctx.strokeStyle = tRatio > 0.7 ? "rgba(224, 90, 71, 0.85)" : "rgba(217, 164, 65, 0.45)";
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawRig(rig) {
    ctx.save();
    ctx.translate(rig.x, rig.y);

    // Soundboard halo glow (distinct for idle / selected / completed)
    const halo = ctx.createRadialGradient(0, 0, 20, 0, 0, rig.collectorRadius + 30);
    if (rig.state === "completed") {
      halo.addColorStop(0, "rgba(108, 196, 127, 0.28)");
    } else if (rig.state === "selected") {
      halo.addColorStop(0, "rgba(242, 169, 73, 0.28)");
    } else {
      halo.addColorStop(0, "rgba(217, 164, 65, 0.08)");
    }
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, rig.collectorRadius + 30, 0, TWO_PI);
    ctx.fill();

    // Outer collector ring (3 color-coded sectors)
    const sectorSize = TWO_PI / 3;
    for (let s = 0; s < 3; s++) {
      const start = rig.ringAngle + s * sectorSize;
      const end = start + sectorSize - 0.08;
      ctx.beginPath();
      ctx.arc(0, 0, rig.collectorRadius, start, end);
      ctx.lineWidth = 10 + rig.pulse * 4;
      ctx.strokeStyle = ORE_TYPES[s].color;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Fret-wire concentric guide rings
    ctx.strokeStyle = "rgba(243, 234, 219, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, rig.drumRadius + 16, 0, TWO_PI);
    ctx.stroke();

    // Inner density drum body
    const drumGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, rig.drumRadius);
    drumGrad.addColorStop(0, "#3b2a1c");
    drumGrad.addColorStop(1, "#1e1610");
    ctx.fillStyle = drumGrad;
    ctx.beginPath();
    ctx.arc(0, 0, rig.drumRadius, 0, TWO_PI);
    ctx.fill();
    ctx.lineWidth = rig.state === "idle" ? 2.5 : 3.5;
    ctx.strokeStyle =
      rig.state === "completed"
        ? "#6cc47f"
        : rig.state === "selected"
          ? "#f3c46b"
          : "#7c5f3f";
    ctx.stroke();

    // Completion chime ring around outer collector when target ores separated
    if (rig.state === "completed") {
      ctx.strokeStyle = "rgba(108, 196, 127, 0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, rig.collectorRadius + 12, 0, TWO_PI);
      ctx.stroke();
    }

    // Rotating fret spokes inside drum
    ctx.save();
    ctx.rotate(rig.angle);
    ctx.strokeStyle = "rgba(217, 164, 65, 0.35)";
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TWO_PI;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * rig.drumRadius, Math.sin(a) * rig.drumRadius);
      ctx.stroke();
    }
    ctx.restore();

    // Mixed ores inside/leaving the drum
    for (const ore of rig.ores) {
      const ox = Math.cos(ore.angle) * ore.dist;
      const oy = Math.sin(ore.angle) * ore.dist;
      ctx.fillStyle = ore.type.color;
      ctx.beginPath();
      ctx.arc(ox, oy, ore.type.radius, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.4)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Center rosette hub + key label
    ctx.fillStyle = "#120d09";
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, TWO_PI);
    ctx.fill();
    ctx.strokeStyle = "#d9a441";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#f3eadb";
    ctx.font = "bold 12px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rig.keyLabel, 0, 0.5);

    ctx.restore();
  }

  function drawSparks() {
    for (const s of state.sparks) {
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.fillStyle = s.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.5, 0, TWO_PI);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawFirstHint() {
    if (!state.running || !state.firstHintActive || !state.rigs[1]) return;
    const rig = state.rigs[1];
    const bob = REDUCED_MOTION ? 0 : Math.sin(state.time * 4) * 4;
    const x = rig.x;
    const y = rig.y - rig.collectorRadius - 32 + bob;

    ctx.save();
    ctx.font = "bold 12px Segoe UI, sans-serif";
    const label = "HOLD [2] OR CLICK TO SPIN";
    const tw = ctx.measureText(label).width;
    const pw = tw + 20;
    const ph = 24;

    ctx.fillStyle = "rgba(27, 21, 17, 0.94)";
    ctx.strokeStyle = "#f3c46b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x - pw / 2, y - ph / 2, pw, ph, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f3c46b";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  function drawHazardBanner() {
    if (!state.running || state.level !== 2 || state.hazard.status === "calm") return;
    let label = "";
    let color = "#f3c46b";
    if (state.hazard.status === "warning") {
      label = "WARNING: DISSONANT STRING SURGE INCOMING";
      color = "#f2a949";
    } else if (state.hazard.status === "active") {
      label = "HAZARD ACTIVE: STRING SURGE — SPIN TO COOL";
      color = "#e05a47";
    } else if (state.hazard.status === "recovery") {
      label = "RECOVERY: STRINGS SETTLING";
      color = "#6cc47f";
    }
    ctx.save();
    ctx.font = "bold 12px Segoe UI, sans-serif";
    const tw = ctx.measureText(label).width;
    const pw = tw + 24;
    ctx.fillStyle = "rgba(18, 13, 9, 0.92)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(W / 2 - pw / 2, 16, pw, 26, 13);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, W / 2, 29.5);
    ctx.restore();
  }

  function render() {
    drawBackground();
    drawStrings();
    for (const rig of state.rigs) {
      drawRig(rig);
    }
    drawSparks();
    drawFirstHint();
    drawHazardBanner();
  }

  function frame(timestamp) {
    if (!state.lastFrame) state.lastFrame = timestamp;
    const dt = Math.min(0.05, (timestamp - state.lastFrame) / 1000);
    state.lastFrame = timestamp;

    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function getCanvasCoords(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((evt.clientX - rect.left) / rect.width) * W,
      y: ((evt.clientY - rect.top) / rect.height) * H,
    };
  }

  function findRigAt(x, y) {
    for (const rig of state.rigs) {
      if (Math.hypot(x - rig.x, y - rig.y) <= rig.collectorRadius + 16) {
        return rig.index;
      }
    }
    return -1;
  }

  function pulseRigSpin(rigIndex) {
    const rig = state.rigs[rigIndex];
    if (!rig || !state.running) return;
    playSound("action");
    const isExpansion = state.phase === "expansion";
    const impulse = isExpansion ? 2.4 : 1.9;
    rig.spinVel = Math.min(9.2, rig.spinVel + impulse);
    rig.pulse = Math.min(1, rig.pulse + 0.45);

    // Move ores outward by density using the same rule for keyboard and pointer
    for (const ore of rig.ores) {
      const densityFactor = isExpansion
        ? 1.18 / ore.type.density
        : 0.72 * ore.type.density;
      ore.vDist += 18 * densityFactor;
    }
  }

  function clearInputs() {
    state.activeKeys.clear();
    state.pointerRigIndex = -1;
  }

  canvas.addEventListener("pointerdown", (evt) => {
    if (!state.running) return;
    const { x, y } = getCanvasCoords(evt);
    const idx = findRigAt(x, y);
    state.pointerRigIndex = idx;
    if (idx !== -1) {
      pulseRigSpin(idx);
    }
  });

  window.addEventListener("pointerup", () => {
    state.pointerRigIndex = -1;
  });

  window.addEventListener("keydown", (evt) => {
    if (evt.key === "r" || evt.key === "R") {
      startSession();
      return;
    }
    if (["1", "2", "3", " "].includes(evt.key)) {
      if (evt.key === " ") evt.preventDefault();
      const wasDown = state.activeKeys.has(evt.key);
      state.activeKeys.add(evt.key);
      if (!wasDown && state.running) {
        if (evt.key === "1") pulseRigSpin(0);
        else if (evt.key === "2") pulseRigSpin(1);
        else if (evt.key === "3") pulseRigSpin(2);
        else if (evt.key === " ") {
          for (const rig of state.rigs) pulseRigSpin(rig.index);
        }
      }
    }
  });

  window.addEventListener("keyup", (evt) => {
    state.activeKeys.delete(evt.key);
  });

  window.addEventListener("blur", clearInputs);

  function startSession() {
    resetGame();
    state.running = true;
    finalStats.classList.add("hidden");
    nextBtn.classList.add("hidden");
    overlay.classList.add("hidden");
  }

  startBtn.addEventListener("click", startSession);
  nextBtn.addEventListener("click", startLevel2);
  retryBtn.addEventListener("click", startSession);
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    muteBtn.textContent = muted ? "MUTED" : "SOUND ON";
    muteBtn.setAttribute("aria-pressed", String(muted));
    muteBtn.classList.toggle("muted", muted);
  });

  // Boot initial visual scene and single requestAnimationFrame loop
  resetGame();
  requestAnimationFrame(frame);
})();
