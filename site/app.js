'use strict';
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Live demo: a simulated game, with and without Frame Warp ---------- */
(() => {
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, HORIZON = H * 0.56;
  const FOCAL = (W / 2) / Math.tan((70 * Math.PI / 180) / 2);
  const frame = document.createElement('canvas');
  frame.width = W; frame.height = H;
  const fctx = frame.getContext('2d');
  const warpBtn = document.getElementById('warp');
  const fpsIn = document.getElementById('fps');
  const fpsOut = document.getElementById('fpsOut');

  // A fixed little world: buildings, lamps and lane lines around the camera.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const buildings = Array.from({ length: 70 }, (_, i) => ({
    at: (i / 70) * Math.PI * 2 + rand() * 0.05,
    width: 0.05 + rand() * 0.07,
    height: 40 + rand() * 150,
    shade: 22 + Math.floor(rand() * 26),
    lit: Array.from({ length: 6 }, () => [rand(), rand()]),
  }));
  const lamps = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2 + 0.1);

  const project = (angle, yaw) => {
    let d = angle - yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    return Math.abs(d) > 1.2 ? null : W / 2 + FOCAL * Math.tan(d);
  };

  function drawWorld(g, yaw) {
    g.fillStyle = '#0D0E0B'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#12140F'; g.fillRect(0, HORIZON, W, H - HORIZON);
    for (const b of buildings) {
      const l = project(b.at - b.width / 2, yaw), r = project(b.at + b.width / 2, yaw);
      if (l === null || r === null || r <= l) continue;
      const top = HORIZON - b.height;
      g.fillStyle = `rgb(${b.shade},${b.shade + 3},${b.shade - 2})`;
      g.fillRect(l, top, r - l, b.height);
      g.fillStyle = 'rgba(200, 240, 49, 0.55)';
      for (const [x, y] of b.lit) g.fillRect(l + x * (r - l - 4), top + 8 + y * (b.height - 16), 3, 3);
    }
    g.strokeStyle = '#2A2D25'; g.lineWidth = 1;
    for (let i = 1; i < 9; i++) { const y = HORIZON + (H - HORIZON) * Math.pow(i / 9, 1.8); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 18) {
      const x = project(a, yaw);
      if (x === null) continue;
      g.beginPath(); g.moveTo(x, HORIZON); g.lineTo(W / 2 + (x - W / 2) * 6, H); g.stroke();
    }
    for (const a of lamps) {
      const x = project(a, yaw);
      if (x === null) continue;
      g.fillStyle = '#3A3E33'; g.fillRect(x - 1, HORIZON - 120, 3, 120);
      g.fillStyle = '#E9EDE4'; g.fillRect(x - 6, HORIZON - 124, 12, 4);
    }
  }

  const state = {
    warp: false,
    fps: 30,
    targetYaw: 0,          // where the player aims right now
    pointer: false,
    shownYaw: 0,           // the camera of the frame on screen
    shownAt: 0,
    pending: null,         // a frame being "drawn": its yaw and when it finishes
  };

  const setAim = (clientX) => {
    const r = canvas.getBoundingClientRect();
    state.targetYaw = ((clientX - r.left) / r.width - 0.5) * 1.3;
  };
  canvas.addEventListener('pointermove', (e) => { state.pointer = true; setAim(e.clientX); });
  canvas.addEventListener('pointerdown', (e) => { state.pointer = true; setAim(e.clientX); });
  canvas.addEventListener('pointerleave', () => { state.pointer = false; });
  warpBtn.addEventListener('click', () => {
    state.warp = !state.warp;
    warpBtn.setAttribute('aria-pressed', String(state.warp));
    warpBtn.querySelector('b').textContent = state.warp ? 'ON' : 'OFF';
  });
  fpsIn.addEventListener('input', () => { state.fps = Number(fpsIn.value); fpsOut.textContent = fpsIn.value; });

  function tick(now) {
    if (!state.pointer && !reduced) state.targetYaw = Math.sin(now / 1400) * 0.45;
    const interval = 1000 / state.fps;
    // The game samples the aim when it starts a frame; the frame shows up one interval later.
    if (!state.pending) state.pending = { yaw: state.targetYaw, done: now + interval };
    if (now >= state.pending.done) {
      state.shownYaw = state.pending.yaw;
      state.shownAt = now;
      drawWorld(fctx, state.shownYaw);
      state.pending = { yaw: state.targetYaw, done: now + interval };
    }

    const lagPx = (state.targetYaw - state.shownYaw) * FOCAL;
    ctx.fillStyle = '#0D0E0B'; ctx.fillRect(0, 0, W, H);
    if (state.warp) {
      ctx.drawImage(frame, -lagPx, 0);
      // The strip the warp uncovers, which NVIDIA's runtime fills in the real thing.
      const x = lagPx > 0 ? W - lagPx : 0, w = Math.abs(lagPx);
      if (w > 0.5) {
        ctx.save(); ctx.beginPath(); ctx.rect(x, 0, w, H); ctx.clip();
        ctx.strokeStyle = 'rgba(200, 240, 49, 0.45)';
        for (let i = -H; i < W + H; i += 8) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + H, H); ctx.stroke(); }
        ctx.restore();
      }
    } else {
      ctx.drawImage(frame, 0, 0);
    }

    // Your aim now: centred when the frame is warped to it, off-centre when the frame lags behind.
    const aimX = W / 2 + (state.warp ? 0 : lagPx);
    ctx.strokeStyle = '#C8F031'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(aimX, HORIZON - 40, 10, 0, Math.PI * 2); ctx.moveTo(aimX - 18, HORIZON - 40); ctx.lineTo(aimX + 18, HORIZON - 40); ctx.stroke();

    // A HUD that never moves.
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(233, 237, 228, 0.85)';
    ctx.fillText(`HUD · game ${state.fps} fps · simulated`, 14, H - 16);
    ctx.fillStyle = state.warp ? '#C8F031' : '#8C9384';
    const behind = Math.round(Math.abs(lagPx));
    ctx.fillText(state.warp ? 'warped to your aim' : `${behind}px behind your aim`, W - 200, H - 16);

    requestAnimationFrame(tick);
  }
  drawWorld(fctx, 0);
  requestAnimationFrame(tick);
})();

/* ---------- Timeline: plays, and scrubs with drag or arrow keys ---------- */
(() => {
  const tl = document.getElementById('timeline');
  const head = document.getElementById('playhead');
  const steps = [...document.querySelectorAll('.steps-explain li')];
  const lanes = tl.querySelector('.lane');
  let pos = 0, dragging = false, hold = 0;

  function place() {
    const t = tl.getBoundingClientRect(), l = lanes.getBoundingClientRect();
    head.style.left = `${l.left - t.left + (l.width * pos) / 100}px`;
    let active = 0;
    steps.forEach((s, i) => { if (pos >= Number(s.dataset.at)) active = i; });
    steps.forEach((s, i) => s.classList.toggle('on', i === active));
  }
  const fromX = (x) => {
    const l = lanes.getBoundingClientRect();
    pos = Math.min(100, Math.max(0, ((x - l.left) / l.width) * 100));
    hold = performance.now() + 2500;
    place();
  };
  tl.addEventListener('pointerdown', (e) => { dragging = true; tl.setPointerCapture(e.pointerId); fromX(e.clientX); });
  tl.addEventListener('pointermove', (e) => { if (dragging) fromX(e.clientX); });
  tl.addEventListener('pointerup', () => { dragging = false; });
  tl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    pos = Math.min(100, Math.max(0, pos + (e.key === 'ArrowRight' ? 4 : -4)));
    hold = performance.now() + 4000;
    place();
  });
  window.addEventListener('resize', place);

  let last = performance.now();
  function play(now) {
    const dt = now - last; last = now;
    if (!dragging && now > hold && !reduced) { pos += dt / 45; if (pos > 100) pos = 0; place(); }
    requestAnimationFrame(play);
  }
  place();
  requestAnimationFrame(play);
})();

/* ---------- Install checklist, kept on this device ---------- */
(() => {
  const boxes = [...document.querySelectorAll('#checklist input')];
  const out = document.getElementById('progress');
  const KEY = 'framewarp-vi-install';
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { saved = []; }
  const show = () => {
    const done = boxes.filter((b) => b.checked).length;
    out.textContent = done === boxes.length ? 'All 4 done. Start VODKA and open the ReShade menu (Home).' : `${done} of ${boxes.length} done`;
  };
  boxes.forEach((b) => {
    b.checked = saved.includes(b.dataset.step);
    b.addEventListener('change', () => {
      const steps = boxes.filter((x) => x.checked).map((x) => x.dataset.step);
      try { localStorage.setItem(KEY, JSON.stringify(steps)); } catch { /* private mode: progress is not kept */ }
      show();
    });
  });
  show();
})();

/* ---------- Ports filter ---------- */
(() => {
  const chips = [...document.querySelectorAll('.chip')];
  const rows = [...document.querySelectorAll('.ports tbody tr')];
  chips.forEach((c) => c.addEventListener('click', () => {
    chips.forEach((x) => x.classList.toggle('on', x === c));
    const f = c.dataset.filter;
    rows.forEach((r) => r.classList.toggle('hidden', f !== 'all' && !r.dataset.route.split(' ').includes(f)));
  }));
})();

/* ---------- Code tabs and copy ---------- */
(() => {
  const tabs = [...document.querySelectorAll('.tab')];
  const copy = document.getElementById('copy');
  const select = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next); next.focus();
    });
  });
  copy.addEventListener('click', async () => {
    const panel = document.querySelector('.code-panels pre:not([hidden]) code');
    try { await navigator.clipboard.writeText(panel.textContent); copy.textContent = 'Copied'; }
    catch { copy.textContent = 'Select and copy'; }
    setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
  });
})();

/* ---------- Sections fade in as they arrive ---------- */
(() => {
  if (reduced || !('IntersectionObserver' in window)) return;
  const items = document.querySelectorAll('.section, .facts');
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { threshold: 0.12 });
  items.forEach((el) => { el.classList.add('reveal'); io.observe(el); });
})();
