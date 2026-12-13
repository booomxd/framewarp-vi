'use strict';
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const PINK = '#FF5C8A';
const pink = (a) => `rgba(255, 92, 138, ${a})`;

/* ---------- Live demo: your cursor is your aim; the game's picture lags behind it ---------- */
// The game draws each frame with the aim it read when the frame began, so its crosshair trails your
// mouse by a frame or two. Frame Warp updates the finished picture to your newest input just before
// display, so it lands on your mouse. (In the game the crosshair stays centred and the world turns;
// the gap between your aim and the picture is the same.)
(() => {
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, HZ = H * 0.6;
  const $ = (id) => document.getElementById(id);
  const fpsIn = $('fps'), fpsOut = $('fpsOut'), freezeBtn = $('freeze');
  const ageOut = $('age'), behindOut = $('behind'), noteOut = $('demoNote');
  const graph = $('graph'), gctx = graph.getContext('2d');
  const modeBtns = [...document.querySelectorAll('[data-mode]')];

  // The world, drawn once: a street of buildings at night.
  const world = document.createElement('canvas');
  world.width = W; world.height = H;
  (() => {
    const g = world.getContext('2d');
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    g.fillStyle = '#0D0E0B'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#12140F'; g.fillRect(0, HZ, W, H - HZ);
    for (let x = -10; x < W; x += 26 + rand() * 40) {
      const w = 34 + rand() * 52, h = 60 + rand() * 170, s = 22 + Math.floor(rand() * 26);
      g.fillStyle = `rgb(${s},${s + 1},${s + 2})`; g.fillRect(x, HZ - h, w, h);
      g.fillStyle = pink(0.6);
      for (let i = 0; i < 7; i++) g.fillRect(x + 4 + rand() * (w - 10), HZ - h + 8 + rand() * (h - 16), 3, 3);
    }
    g.strokeStyle = '#2A2D25';
    for (let i = 1; i < 9; i++) { const y = HZ + (H - HZ) * Math.pow(i / 9, 1.8); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    for (let i = -8; i <= 8; i++) { g.beginPath(); g.moveTo(W / 2 + i * 30, HZ); g.lineTo(W / 2 + i * 220, H); g.stroke(); }
  })();

  const state = {
    mode: 'off',              // 'off' | 'on' | 'compare'
    fps: 30,
    frozen: false,
    aim: { u: 0.5, v: 0.45 }, // your mouse, as a fraction of a view
    shown: { u: 0.5, v: 0.45, sampled: 0 },  // the aim inside the frame on screen, and when it was read
    pending: null,            // the frame being drawn
    hover: false,
    lastDisplay: 0, displayDt: 16.7,
  };

  // Compare shows two views side by side; the mouse over either one aims in both.
  const views = () => state.mode === 'compare'
    ? [{ x: 0, y: H / 4, w: W / 2, h: H / 2, warp: false }, { x: W / 2, y: H / 4, w: W / 2, h: H / 2, warp: true }]
    : [{ x: 0, y: 0, w: W, h: H, warp: state.mode === 'on' }];

  const toCanvas = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const aimAt = (e) => {
    const p = toCanvas(e);
    const v = views().find((q) => p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h);
    if (!v) return;
    state.aim = { u: (p.x - v.x) / v.w, v: (p.y - v.y) / v.h };
    state.hover = true;
  };
  canvas.addEventListener('pointermove', aimAt);
  canvas.addEventListener('pointerdown', aimAt);
  canvas.addEventListener('pointerleave', () => { state.hover = false; });
  canvas.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, -0.04], ArrowDown: [0, 0.04] }[e.key];
    if (!k) return;
    e.preventDefault();
    state.aim = { u: Math.min(1, Math.max(0, state.aim.u + k[0])), v: Math.min(1, Math.max(0, state.aim.v + k[1])) };
    state.hover = true;
    clearTimeout(state.keyIdle);
    state.keyIdle = setTimeout(() => { state.hover = false; }, 2500);
  });

  const setMode = (m) => {
    state.mode = m;
    modeBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
  };
  modeBtns.forEach((b, i) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = modeBtns[(i + (e.key === 'ArrowRight' ? 1 : modeBtns.length - 1)) % modeBtns.length];
      setMode(next.dataset.mode); next.focus();
    });
  });
  freezeBtn.addEventListener('click', () => {
    state.frozen = !state.frozen;
    freezeBtn.setAttribute('aria-pressed', String(state.frozen));
    freezeBtn.textContent = state.frozen ? 'Unfreeze game' : 'Freeze game';
    if (!state.frozen) state.pending = null;
  });
  const announceFps = () => window.dispatchEvent(new CustomEvent('fw:fps', { detail: state.fps }));
  fpsIn.addEventListener('input', () => { state.fps = Number(fpsIn.value); fpsOut.textContent = fpsIn.value; announceFps(); });

  const crosshair = (x, y, color, r) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r * 1.8, y); ctx.lineTo(x - r * 0.6, y); ctx.moveTo(x + r * 0.6, y); ctx.lineTo(x + r * 1.8, y);
    ctx.moveTo(x, y - r * 1.8); ctx.lineTo(x, y - r * 0.6); ctx.moveTo(x, y + r * 0.6); ctx.lineTo(x, y + r * 1.8);
    ctx.stroke();
  };

  function drawView(v) {
    const s = v.w / W;
    ctx.save(); ctx.beginPath(); ctx.rect(v.x, v.y, v.w, v.h); ctx.clip();
    ctx.drawImage(world, v.x, v.y, v.w, v.h);
    const ax = v.x + state.aim.u * v.w, ay = v.y + state.aim.v * v.h;
    const shown = v.warp ? state.aim : state.shown;
    const sx = v.x + shown.u * v.w, sy = v.y + shown.v * v.h;
    // Your mouse now: a thin white ring. What the game shows: the pink crosshair.
    if (Math.hypot(sx - ax, sy - ay) > 3) {
      ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(233, 237, 228, 0.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ax, ay); ctx.stroke(); ctx.restore();
    }
    ctx.strokeStyle = 'rgba(233, 237, 228, 0.85)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(ax, ay, 16 * Math.max(s, 0.6), 0, Math.PI * 2); ctx.stroke();
    crosshair(sx, sy, PINK, 9 * Math.max(s, 0.6));
    // HUD, fixed to the screen.
    ctx.font = `${Math.round(12 * Math.max(s, 0.75))}px "JetBrains Mono", monospace`; ctx.fillStyle = '#B9BFB1';
    ctx.fillText(`game ${state.fps} fps${state.frozen ? ' · frozen' : ''}`, v.x + 10, v.y + v.h - 10);
    ctx.restore();
    if (state.mode === 'compare') { ctx.strokeStyle = '#3A3E33'; ctx.lineWidth = 1; ctx.strokeRect(v.x + 0.5, v.y + 0.5, v.w - 1, v.h - 1); }
  }

  const history = [];
  function drawGraph() {
    const gw = graph.width, gh = graph.height, top = 200;
    gctx.clearRect(0, 0, gw, gh);
    gctx.strokeStyle = '#2A2D25'; gctx.lineWidth = 1; gctx.font = '11px "JetBrains Mono", monospace'; gctx.fillStyle = '#8C9384';
    for (const ms of [50, 100, 150]) {
      const y = gh - (ms / top) * gh;
      gctx.beginPath(); gctx.moveTo(40, y); gctx.lineTo(gw, y); gctx.stroke();
      gctx.fillText(`${ms}ms`, 0, y + 4);
    }
    const line = (key, color) => {
      gctx.strokeStyle = color; gctx.lineWidth = 2; gctx.beginPath();
      history.forEach((h, i) => {
        const x = 40 + (i / 239) * (gw - 40), y = gh - (Math.min(h[key], top) / top) * gh;
        if (i) gctx.lineTo(x, y); else gctx.moveTo(x, y);
      });
      gctx.stroke();
    };
    line('off', '#8C9384');
    line('on', PINK);
  }

  let lastText = 0;
  function tick(now) {
    state.displayDt = state.lastDisplay ? state.displayDt * 0.9 + (now - state.lastDisplay) * 0.1 : 16.7;
    state.lastDisplay = now;

    // Without a mouse over it, the aim traces a slow loop so the lag still shows.
    if (!state.hover && !reduced) {
      const t = now / 1000;
      state.aim = { u: 0.5 + Math.sin(t * 1.3) * 0.32, v: 0.45 + Math.sin(t * 2.1) * 0.18 };
    }

    // The game reads the aim when it starts a frame; that frame reaches the screen one interval later.
    const interval = 1000 / state.fps;
    if (!state.frozen) {
      if (!state.pending) state.pending = { ...state.aim, sampled: now, done: now + interval };
      if (now >= state.pending.done) {
        state.shown = state.pending;
        state.pending = { ...state.aim, sampled: now, done: now + interval };
      }
    }

    ctx.fillStyle = '#0D0E0B'; ctx.fillRect(0, 0, W, H);
    const vs = views();
    vs.forEach(drawView);
    ctx.font = '600 15px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
    if (state.mode === 'compare') {
      ctx.fillStyle = '#E9EDE4'; ctx.fillText('WITHOUT', W / 4, H / 4 - 16);
      ctx.fillStyle = PINK; ctx.fillText('WITH FRAME WARP', (3 * W) / 4, H / 4 - 16);
    }
    if (!state.hover) {
      ctx.font = '12px "JetBrains Mono", monospace'; ctx.fillStyle = pink(0.95);
      ctx.fillText('MOVE YOUR MOUSE OVER THE SCENE', W / 2, state.mode === 'compare' ? H - 24 : 24);
    }
    ctx.textAlign = 'start';

    // How old is the aim in what you see, and how far is it from your mouse?
    const ageOff = now - state.shown.sampled, ageOn = state.displayDt;
    const gap = Math.round(Math.hypot((state.aim.u - state.shown.u) * W, (state.aim.v - state.shown.v) * H));
    history.push({ off: ageOff, on: ageOn });
    if (history.length > 240) history.shift();
    drawGraph();
    if (now - lastText > 120) {
      lastText = now;
      if (state.mode === 'on') { ageOut.textContent = `${Math.round(ageOn)} ms`; behindOut.textContent = '0 px'; }
      else if (state.mode === 'off') { ageOut.textContent = `${Math.round(ageOff)} ms`; behindOut.textContent = `${gap} px`; }
      else { ageOut.textContent = `${Math.round(ageOff)} → ${Math.round(ageOn)} ms`; behindOut.textContent = `${gap} → 0 px`; }
    }
    requestAnimationFrame(tick);
  }

  noteOut.textContent = 'White ring: your mouse now. Pink crosshair: what the game shows. Simulated in your browser at the frame rate you pick. In the game the crosshair stays centred and the world turns; the gap is the same.';
  setMode('off');
  announceFps();
  requestAnimationFrame(tick);
})();

/* ---------- Timeline: plays, scrubs, and follows the demo's frame rate ---------- */
(() => {
  const tl = document.getElementById('timeline');
  const head = document.getElementById('playhead');
  const note = document.getElementById('tlNote');
  const readout = document.getElementById('tlTime');
  const steps = [...document.querySelectorAll('.steps-explain li')];
  const lane = tl.querySelector('.lane');
  let pos = 0, dragging = false, hold = 0, frameMs = 33;

  window.addEventListener('fw:fps', (e) => {
    frameMs = 1000 / e.detail;
    const f = Math.round(frameMs);
    note.innerHTML = `At <b>${e.detail} fps</b> the game takes <b>${f} ms</b> to draw a frame, so without Frame Warp the aim you see is <b>${f}–${2 * f} ms</b> old. Frame Warp catches it up just before the screen shows it.`;
    place();
  });

  function place() {
    const t = tl.getBoundingClientRect(), l = lane.getBoundingClientRect();
    head.style.left = `${l.left - t.left + (l.width * pos) / 100}px`;
    // The four lanes span one frame of drawing plus warp and display: about 1.6 frame times.
    readout.textContent = `${Math.round((pos / 100) * frameMs * 1.6)} ms`;
    let active = 0;
    steps.forEach((s, i) => { if (pos >= Number(s.dataset.at)) active = i; });
    steps.forEach((s, i) => s.classList.toggle('on', i === active));
    tl.setAttribute('aria-valuenow', String(Math.round(pos)));
  }
  const fromX = (x) => {
    const l = lane.getBoundingClientRect();
    pos = Math.min(100, Math.max(0, ((x - l.left) / l.width) * 100));
    hold = performance.now() + 2500;
    place();
  };
  tl.addEventListener('pointerdown', (e) => { dragging = true; tl.setPointerCapture(e.pointerId); fromX(e.clientX); });
  tl.addEventListener('pointermove', (e) => { if (dragging) fromX(e.clientX); });
  tl.addEventListener('pointerup', () => { dragging = false; });
  tl.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -4, ArrowRight: 4, Home: -100, End: 100 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    pos = Math.min(100, Math.max(0, pos + step));
    hold = performance.now() + 4000;
    place();
  });
  steps.forEach((s) => s.addEventListener('click', () => { pos = Number(s.dataset.at) + 1; hold = performance.now() + 4000; place(); }));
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
  const bar = document.getElementById('progressBar');
  const KEY = 'framewarp-vi-install';
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { saved = []; }
  const show = () => {
    const done = boxes.filter((b) => b.checked).length;
    bar.style.width = `${(done / boxes.length) * 100}%`;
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

/* ---------- Copy buttons: code tabs and any [data-copy] ---------- */
async function copyText(btn, text) {
  const label = btn.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
  catch { btn.textContent = 'Select and copy'; }
  setTimeout(() => { btn.textContent = label; }, 1600);
}
document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); copyText(b, b.dataset.copy); }));

/* ---------- Ports filter ---------- */
(() => {
  const chips = [...document.querySelectorAll('.chip')];
  const rows = [...document.querySelectorAll('.ports tbody tr')];
  const count = document.getElementById('portCount');
  chips.forEach((c) => c.addEventListener('click', () => {
    chips.forEach((x) => { x.classList.toggle('on', x === c); x.setAttribute('aria-pressed', String(x === c)); });
    const f = c.dataset.filter;
    let shown = 0;
    rows.forEach((r) => {
      const hide = f !== 'all' && !r.dataset.route.split(' ').includes(f);
      r.classList.toggle('hidden', hide);
      if (!hide) shown++;
    });
    count.textContent = `${shown} of ${rows.length} shown`;
  }));
})();

/* ---------- Code tabs ---------- */
(() => {
  const tabs = [...document.querySelectorAll('.tab')];
  const copy = document.getElementById('copy');
  const select = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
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
  copy.addEventListener('click', () => copyText(copy, document.querySelector('.code-panels pre:not([hidden]) code').textContent));
})();

/* ---------- Scroll progress and the section you are in ---------- */
(() => {
  const bar = document.getElementById('scrollBar');
  const links = [...document.querySelectorAll('.nav nav a[href^="#"]')];
  const onScroll = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    links.forEach((a) => {
      const on = a.getAttribute('href') === `#${e.target.id}`;
      a.classList.toggle('here', on);
      if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }), { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const s = document.querySelector(a.getAttribute('href')); if (s) io.observe(s); });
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
