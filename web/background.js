/* blipKit background: moving dots that follow the mouse. No libraries.
 *
 * <canvas id="background" aria-hidden="true"></canvas>
 * import { startBackground } from './background.js';
 * startBackground(document.getElementById('background'), { mode: 'network' });
 *
 * The colour is the canvas's own CSS `color`, so it follows the theme.
 */
const DEFAULTS = {
  mode: 'network',  // 'network': drifting dots and lines. 'grid': still dots that light up
  dots: 60,         // network: number of dots on a 1200 x 900 window
  speed: 18,        // network: pixels per second
  lines: 130,       // network: dots closer than this are joined
  pull: 1,          // network: how strongly the mouse attracts, 0 is off
  spacing: 28,      // grid: distance between dots
  reach: 170,       // how far from the mouse the effect goes
  strength: 1,      // overall visibility
  force: false,     // true: also run on touch screens and with reduced motion
};

export function startBackground(canvas, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  if (!o.force && (still.matches || matchMedia('(hover: none)').matches)) return null;

  const ctx = canvas.getContext('2d');
  const mouse = { x: 0, y: 0, over: false, glow: 0 };
  let w = 0, h = 0, dots = [], frame = 0, last = 0, color = '';

  const newDot = () => {
    const a = Math.random() * Math.PI * 2, s = 0.5 + Math.random();
    return { x: Math.random() * w, y: Math.random() * h, dx: Math.cos(a) * s, dy: Math.sin(a) * s,
      px: 0, py: 0, r: 1 + Math.random() * 1.4 };
  };

  function fillDots() {
    const n = Math.min(200, Math.round(o.dots * (w * h) / (1200 * 900)));
    while (dots.length < n) dots.push(newDot());
    dots.length = n;
  }

  function resize() {
    const ow = w || canvas.clientWidth, oh = h || canvas.clientHeight, scale = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight; // without the scrollbar
    canvas.width = w * scale; canvas.height = h * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    for (const d of dots) { d.x *= w / ow; d.y *= h / oh; }
    fillDots();
    wake();
  }

  const circle = (x, y, r, alpha) => {
    ctx.globalAlpha = Math.min(1, alpha * o.strength);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  };
  const line = (ax, ay, bx, by, alpha) => {
    ctx.globalAlpha = Math.min(1, alpha * o.strength);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  };

  function network(dt) {
    const drag = Math.pow(0.1, dt);
    for (const d of dots) {
      const mx = mouse.x - d.x, my = mouse.y - d.y, dist = Math.hypot(mx, my);
      // Stop pulling close to the mouse, so the dots gather around it instead of on it.
      if (o.pull && dist < o.reach && dist > 45) {
        const f = (1 - dist / o.reach) * 260 * o.pull * mouse.glow * dt / dist;
        d.px += mx * f; d.py += my * f;
      }
      d.px *= drag; d.py *= drag;
      d.x += (d.dx * o.speed + d.px) * dt; d.y += (d.dy * o.speed + d.py) * dt;
      if (d.x < 0) { d.x = 0; d.dx = Math.abs(d.dx); } else if (d.x > w) { d.x = w; d.dx = -Math.abs(d.dx); }
      if (d.y < 0) { d.y = 0; d.dy = Math.abs(d.dy); } else if (d.y > h) { d.y = h; d.dy = -Math.abs(d.dy); }
    }
    for (let i = 0; i < dots.length; i++) {
      const a = dots[i];
      for (let j = i + 1; j < dots.length; j++) {
        const b = dots[j], dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < o.lines) line(a.x, a.y, b.x, b.y, 0.22 * (1 - dist / o.lines));
      }
      const near = Math.max(0, 1 - Math.hypot(a.x - mouse.x, a.y - mouse.y) / o.reach) * mouse.glow;
      if (near) line(a.x, a.y, mouse.x, mouse.y, 0.4 * near);
      circle(a.x, a.y, a.r + near, 0.4 + 0.5 * near);
    }
    return true;
  }

  function grid() {
    const s = o.spacing, ox = (w / 2) % s, oy = (h / 2) % s; // a dot in the middle, like the CSS dots
    for (let y = oy; y <= h; y += s) for (let x = ox; x <= w; x += s) {
      const near = Math.max(0, 1 - Math.hypot(x - mouse.x, y - mouse.y) / o.reach) * mouse.glow;
      circle(x, y, 1 + 1.8 * near * near, 0.16 + 0.75 * near * near);
    }
    return false;
  }

  function draw(now) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const goal = mouse.over ? 1 : 0;
    mouse.glow += (goal - mouse.glow) * Math.min(1, dt * 7);
    if (Math.abs(goal - mouse.glow) < 0.01) mouse.glow = goal;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const moving = (o.mode === 'grid' ? grid : network)(dt);
    // The grid only draws while something changes, so it costs nothing when the mouse rests.
    if (moving || mouse.glow !== goal) wake();
  }

  function wake() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function readColor() { color = getComputedStyle(canvas).color; wake(); }
  function move(e) {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.over = true;
    wake();
  }
  function leave() { mouse.over = false; wake(); }
  function visibility() {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; } else { last = 0; wake(); }
  }

  const stopper = new AbortController(), on = { signal: stopper.signal, passive: true };
  addEventListener('resize', resize, on);
  addEventListener('pointermove', move, on);
  addEventListener('pointerdown', move, on);
  document.documentElement.addEventListener('pointerleave', leave, on);
  document.addEventListener('visibilitychange', visibility, on);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColor, on);
  resize();
  readColor();

  return {
    set(changes) { Object.assign(o, changes); fillDots(); wake(); },
    themeChanged: readColor,  // call this after the light/dark button changes the theme
    stop() { stopper.abort(); cancelAnimationFrame(frame); ctx.clearRect(0, 0, w, h); },
  };
}
