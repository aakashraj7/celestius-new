import React, { useEffect, useRef, useState } from 'react';
import { Snowflake } from 'lucide-react';

// Seasonal layer. To retire it after the holidays, set FESTIVE_SEASON to false.
export const FESTIVE_SEASON = true;
const STORAGE_KEY = 'celestius-festive-off';

export function readFestivePreference() {
  if (!FESTIVE_SEASON) return false;
  try {
    return localStorage.getItem(STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function saveFestivePreference(on) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? '0' : '1');
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
}

// Pointer position shared by both snow canvases.
function trackPointer() {
  const pointer = { x: -999, y: -999, vx: 0, vy: 0, movedAt: -Infinity };
  const move = (e) => {
    pointer.vx = pointer.x < 0 ? 0 : e.clientX - pointer.x;
    pointer.vy = pointer.y < 0 ? 0 : e.clientY - pointer.y;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.movedAt = performance.now();
  };
  const leave = () => {
    pointer.x = pointer.y = -999;
  };
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerdown', move, { passive: true });
  document.documentElement.addEventListener('pointerleave', leave);
  pointer.stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerdown', move);
    document.documentElement.removeEventListener('pointerleave', leave);
  };
  return pointer;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Sizes a canvas to cover cssWidth x cssHeight CSS pixels, drawn at the screen's
// pixel density so it stays sharp at 125% / 200% scaling and browser zoom.
// Returns the density; draw with setTransform(density, ...) in CSS pixels.
function fitCanvas(canvas, cssWidth, cssHeight) {
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssWidth * density);
  canvas.height = Math.round(cssHeight * density);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  return density;
}

// The visible page area, without the scrollbar: what a fixed inset-0 canvas covers.
const viewportSize = () => [document.documentElement.clientWidth, document.documentElement.clientHeight];

// Snow grows with the site, which scales its root font size with the display.
const sizeUnit = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;

function paintDot(ctx, x, y, radius, alpha) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(240, 248, 255, ${alpha})`;
  ctx.fill();
}

// Falling snow behind the content. The cursor pushes flakes aside and stirs them.
export function Snowfall() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;

    const still = reducedMotion();
    const pointer = trackPointer();
    let width = 0;
    let height = 0;
    let frame;
    let flakes = [];

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        if (!still) {
          const dx = f.x - pointer.x;
          const dy = f.y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < 120 && distance > 0) {
            const force = 1 - distance / 120;
            f.vx += (dx / distance) * force * 0.9 + pointer.vx * force * 0.03;
            f.vy += (dy / distance) * force * 0.9 + pointer.vy * force * 0.03;
          }
          f.vx *= 0.94;
          f.vy *= 0.94;
          f.phase += 0.01;
          f.x += Math.sin(f.phase) * 0.3 + f.vx;
          f.y += f.speed + f.vy;
          if (f.y > height + 5) f.y = -5;
          if (f.y < -10) f.y = height;
          if (f.x > width + 5) f.x = -5;
          if (f.x < -5) f.x = width + 5;
        }
        paintDot(ctx, f.x, f.y, f.radius, f.alpha);
      }
      if (!still) frame = requestAnimationFrame(draw);
    };

    const setup = () => {
      cancelAnimationFrame(frame);
      [width, height] = viewportSize();
      const density = fitCanvas(canvas, width, height);
      ctx.setTransform(density, 0, 0, density, 0, 0);
      flakes = Array.from({ length: width < 768 ? 60 : 150 }, () => {
        const radius = Math.random() * 2.2 + 0.6;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: 0,
          vy: 0,
          radius,
          speed: radius * 0.3 + 0.2,
          alpha: Math.random() * 0.45 + 0.3,
          phase: Math.random() * Math.PI * 2,
        };
      });
      draw();
    };

    setup();
    window.addEventListener('resize', setup);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', setup);
      pointer.stop();
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className="fixed inset-0 w-full h-full pointer-events-none z-0" />;
}

// Anything that looks like a button, field or card collects snow, on every page.
const SNOW_SURFACES = [
  '[data-snow]',
  'button',
  'a[class*="rounded"]',
  '[class*="rounded-xl"][class*="border"]',
  '[class*="rounded-2xl"][class*="border"]',
  '[class*="rounded-3xl"][class*="border"]',
  '[class*="rounded-["][class*="border"]',
].join(',');
const STEP = 4;

// Snow only on the navbar, main buttons and large cards.
// Limits are for the site at its 16px base size and scale with it (unit).
const isTooSmall = ({ el }, { width, height }, unit = 1) => {
  if (el.hasAttribute('data-snow')) return false;
  if (el.matches('button, a')) return width < 120 * unit || height < 36 * unit;
  return width < 240 * unit || height < 120 * unit;
};
const OVERSCAN = 600; // px of page canvas kept beyond each edge of the screen
const REGROW_DELAY = 700; // ms of calm before snow starts settling again
const REGROW_TIME = 2500; // ms to refill, whatever the frame rate
// The nav pill keeps its snow while it slides between tabs: it sheds a little in
// proportion to its speed, never below PILL_KEEP of a full layer, then tops up quickly.
const PILL_KEEP = 0.45;
const PILL_SHED = 0.006; // share of a column lost per px the pill travels in a frame
const PILL_REGROW_DELAY = 500;
const PILL_REGROW_TIME = 2000;
// Only a cursor that is actually moving knocks snow off, within this band of the top edge.
const KNOCK_SPEED = 1.5; // px per pointer event
const KNOCK_FRESH = 80; // ms: older pointer movement counts as resting

// Natural, uneven snow depth for a column, from a fixed seed.
const snowDepth = (i, seed, unit) =>
  (4 + Math.sin(i * 0.5 + seed) * 1.6 + Math.sin(i * 0.17 + seed * 2) * 1.4) * unit;

// Stretches a per-column array to a new column count, keeping its shape.
const resample = (values, count) => {
  if (values.length === count) return values;
  if (values.length === 1 || count === 1) return Array.from({ length: count }, () => values[0]);
  return Array.from({ length: count }, (_, j) => {
    const at = (j * (values.length - 1)) / (count - 1);
    const lo = Math.floor(at);
    const hi = Math.min(lo + 1, values.length - 1);
    return values[lo] + (values[hi] - values[lo]) * (at - lo);
  });
};

const isPainted = (style) =>
  style.backgroundImage !== 'none' ||
  !/rgba\(.*, 0\)|transparent/.test(style.backgroundColor) ||
  parseFloat(style.borderTopWidth) > 0;

// Height of the top edge at x, following the rounded corners.
const edgeDrop = (x, width, radius) => {
  const inset = Math.min(x, width - x);
  return inset >= radius ? 0 : radius - Math.sqrt(radius * radius - (radius - inset) ** 2);
};

// Snow is drawn along an element's straight top edge, so it can't sit on anything
// tilted (rotated itself or inside something rotated): it would float above the slant.
const isTilted = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const { transform } = getComputedStyle(node);
    if (transform === 'none') continue;
    const m = new DOMMatrixReadOnly(transform);
    const turn = [m.m12, m.m21, m.m13, m.m23, m.m31, m.m32];
    if (turn.some((v) => Math.abs(v) > 0.01)) return true;
  }
  return false;
};

// Navbar, dock and dialogs stay put while the page scrolls.
const isPinned = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const { position } = getComputedStyle(node);
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
};

// Snow resting on top of page elements. Sweeping the cursor over it knocks it off.
// Page content is drawn on a canvas that scrolls natively with it, so the snow can
// never trail behind a scroll. Pinned elements get their own fixed canvas.
export function SettledSnow() {
  const canvasRef = useRef(null);
  const flowRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const flow = flowRef.current;
    const flowCtx = flow?.getContext('2d');
    if (!ctx || !flowCtx) return;
    const page = flow.parentElement;

    const still = reducedMotion();
    const pointer = trackPointer();
    const piles = new WeakMap();
    const known = new WeakMap();
    let targets = [];
    let crumbs = [];
    let frame;
    let flowTop = 0;
    let scannedAt = -Infinity;
    let checkedAt = -Infinity;
    let last = performance.now();
    let width = 0;
    let height = 0;
    let density = 1;
    let unit = 1;
    let flowWidth = 0;
    let flowHeight = 0;
    let flowDensity = 0;

    const resize = () => {
      [width, height] = viewportSize();
      density = fitCanvas(canvas, width, height);
      unit = sizeUnit();
    };

    const scan = () => {
      targets = [];
      for (const el of document.querySelectorAll(SNOW_SURFACES)) {
        if (el.closest('[data-no-snow]')) continue;
        // Judge each element once, at rest, so a hover background never attracts snow.
        let info = known.get(el);
        if (!info) {
          if (!el.hasAttribute('data-snow') && el.matches(':hover')) continue;
          // Not remembered: an entrance animation may be turning it only for now.
          if (isTilted(el)) continue;
          const style = getComputedStyle(el);
          info = {
            snowy: el.hasAttribute('data-snow') || isPainted(style),
            radius: parseFloat(style.borderTopLeftRadius) || 0,
            pinned: isPinned(el),
          };
          known.set(el, info);
        }
        if (info.snowy) targets.push({ el, ...info, shown: false });
      }
    };

    // Skip surfaces that are faded out. Page content passing under the navbar or a
    // dialog is hidden by stacking order; pinned surfaces need an explicit check.
    const isShown = ({ el, pinned }, rect) => {
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        return false;
      }
      if (!pinned) return true;
      // The nav pill sits behind its button, so anything in the same bar counts.
      const owner = el.dataset.snow === 'pill' ? el.parentElement : el;
      return [0.25, 0.5, 0.75].some((part) => {
        const hit = document.elementFromPoint(rect.left + rect.width * part, rect.top + 3);
        return hit && owner.contains(hit);
      });
    };

    // Move the page canvas only when the viewport nears its edge.
    const placeFlow = () => {
      const pageHeight = page.offsetHeight;
      const canvasHeight = Math.min(height + 2 * OVERSCAN, pageHeight);
      const resized = flowWidth !== page.clientWidth || flowHeight !== canvasHeight || flowDensity !== density;
      if (resized) {
        flowWidth = page.clientWidth;
        flowHeight = canvasHeight;
        flowDensity = fitCanvas(flow, flowWidth, flowHeight);
      }
      const above = window.scrollY - flowTop;
      const below = flowTop + canvasHeight - (window.scrollY + height);
      if (resized || above < OVERSCAN / 2 || below < OVERSCAN / 2) {
        flowTop = Math.max(0, Math.min(window.scrollY - OVERSCAN, pageHeight - canvasHeight));
        flow.style.top = `${flowTop}px`;
      }
    };

    const draw = () => {
      const now = performance.now();
      const elapsed = Math.min(now - last, 250);
      last = now;

      let checkCover = now - checkedAt > 120;
      if (now - scannedAt > 500) {
        scan();
        scannedAt = now;
        checkCover = true;
      }
      if (checkCover) checkedAt = now;

      // A scrollbar appearing or going away changes the visible width without a resize event.
      const html = document.documentElement;
      if (html.clientWidth !== width || html.clientHeight !== height) resize();

      placeFlow();
      const origin = flow.getBoundingClientRect();
      ctx.setTransform(density, 0, 0, density, 0, 0);
      ctx.clearRect(0, 0, width, height);
      flowCtx.setTransform(1, 0, 0, 1, 0, 0);
      flowCtx.clearRect(0, 0, flow.width, flow.height);
      // Draw in viewport coordinates (CSS pixels) on both canvases.
      flowCtx.setTransform(flowDensity, 0, 0, flowDensity, -origin.left * flowDensity, -origin.top * flowDensity);

      for (const target of targets) {
        const rect = target.el.getBoundingClientRect();
        const first = target.pinned ? 0 : origin.top;
        const lastRow = target.pinned ? height : origin.bottom;
        if (isTooSmall(target, rect, unit) || rect.top < first || rect.top > lastRow) continue;
        if (checkCover) target.shown = isShown(target, rect);
        if (!target.shown) continue;
        const paint = target.pinned ? ctx : flowCtx;

        const columns = Math.floor(rect.width / STEP) + 1;
        const isPill = target.el.dataset.snow === 'pill';
        let pile = piles.get(target.el);
        if (!pile) {
          const seed = Math.random() * 10;
          const full = Array.from({ length: columns }, (_, i) => snowDepth(i, seed, unit));
          pile = { seed, unit, full, depth: [...full], touched: 0, left: rect.left, width: rect.width };
          piles.set(target.el, pile);
        }
        // The site rescaled: redraw the same snow at the new size.
        if (pile.unit !== unit) {
          const ratio = unit / pile.unit;
          pile.full = pile.full.map((d) => d * ratio);
          pile.depth = pile.depth.map((d) => d * ratio);
          pile.unit = unit;
        }
        // Width changed (the pill stretching between tabs): stretch the snow with it.
        if (pile.full.length !== columns) {
          pile.full = resample(pile.full, columns);
          pile.depth = resample(pile.depth, columns);
        }
        // The pill slides with its snow on, shedding some on the way.
        const travel = isPill ? Math.max(Math.abs(rect.left - pile.left), Math.abs(rect.right - (pile.left + pile.width))) : 0;
        if (travel > 0.05) {
          const shed = Math.min(0.08, travel * PILL_SHED);
          pile.depth.forEach((depth, i) => {
            const keep = pile.full[i] * PILL_KEEP;
            if (depth <= keep) return;
            const lost = Math.min(depth - keep, depth * shed);
            pile.depth[i] = depth - lost;
            if (!still && crumbs.length < 200 && Math.random() < lost * 0.6) {
              crumbs.push({ x: rect.left + i * STEP, y: rect.top, vx: Math.random() - 0.5, vy: Math.random(), life: 1 });
            }
          });
          pile.touched = now;
        }
        pile.left = rect.left;
        pile.width = rect.width;
        const regrowDelay = isPill ? PILL_REGROW_DELAY : REGROW_DELAY;
        const regrowTime = isPill ? PILL_REGROW_TIME : REGROW_TIME;
        const regrowing = now - pile.touched > regrowDelay;

        const radius = Math.min(target.radius, rect.height / 2, rect.width / 2);
        const reach = Math.min(radius * 0.7, 18 * unit);
        const pointerMoving =
          now - pointer.movedAt < KNOCK_FRESH && Math.hypot(pointer.vx, pointer.vy) >= KNOCK_SPEED;
        const nearRow = pointerMoving && Math.abs(pointer.y - rect.top) < (isPill ? 8 : 16) * unit;
        const top = [];
        const bottom = [];

        for (let i = 0; i < columns; i++) {
          const offset = Math.min(i * STEP, rect.width);
          const x = rect.left + offset;
          const y = rect.top + edgeDrop(offset, rect.width, radius);
          if (nearRow && Math.abs(pointer.x - x) < 18 && pile.depth[i] > unit) {
            if (!still && crumbs.length < 200 && Math.random() < 0.35) {
              crumbs.push({ x, y, vx: pointer.vx * 0.08 + Math.random() - 0.5, vy: -Math.random() * 1.5, life: 1 });
            }
            pile.depth[i] *= 0.6;
            pile.touched = now;
          } else if (regrowing) {
            pile.depth[i] = Math.min(pile.full[i], pile.depth[i] + (pile.full[i] * elapsed) / regrowTime);
          }
          // Thin out towards the ends so rounded corners stay rounded.
          const taper = Math.min(1, Math.min(offset, rect.width - offset) / (reach + 6 * unit));
          const depth = pile.depth[i] * taper;
          top.push([x, y - depth]);
          bottom.push([x, y + Math.min(2.5 * unit, depth)]);
        }

        paint.beginPath();
        top.forEach(([x, y], i) => (i ? paint.lineTo(x, y) : paint.moveTo(x, y)));
        for (let i = bottom.length - 1; i >= 0; i--) paint.lineTo(bottom[i][0], bottom[i][1]);
        paint.closePath();
        paint.fillStyle = 'rgba(232, 241, 251, 0.96)';
        paint.fill();
      }

      crumbs = crumbs.filter((c) => c.life > 0);
      for (const c of crumbs) {
        c.vy += 0.12;
        c.x += c.vx;
        c.y += c.vy;
        c.life -= 0.02;
        paintDot(ctx, c.x, c.y, 1.8 * unit, c.life);
      }
      frame = requestAnimationFrame(draw);
    };

    // A click throws up a small burst of snow.
    const burst = (e) => {
      if (still) return;
      for (let i = 0; i < 18; i++) {
        const angle = (i / 18) * Math.PI * 2;
        const speed = Math.random() * 2 + 1;
        crumbs.push({ x: e.clientX, y: e.clientY, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1, life: 0.9 });
      }
    };

    resize();
    draw();
    window.addEventListener('resize', resize);
    window.addEventListener('pointerdown', burst, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', burst);
      pointer.stop();
    };
  }, []);

  return (
    <>
      {/* Below the navbar (z-40), so content snow slides under it. */}
      <canvas ref={flowRef} aria-hidden="true" className="absolute left-0 top-0 pointer-events-none z-[39]" />
      <canvas ref={canvasRef} aria-hidden="true" className="fixed inset-0 w-full h-full pointer-events-none z-[51]" />
    </>
  );
}

export function SantaHat({ className = '' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 32" className={`festive-hat absolute pointer-events-none z-10 ${className}`}>
      <path d="M6 25 C8 10 18 2 27 5 C33 7 36 12 36 18 C32 13 28 13 27 15 L30 25 Z" fill="#d92638" />
      <rect x="3" y="23" width="30" height="7" rx="3.5" fill="#f8fafc" />
      <circle cx="35" cy="19" r="4" fill="#f8fafc" />
    </svg>
  );
}

const TREES = [[4, 46], [9, 66], [15, 38], [27, 52], [72, 40], [83, 70], [89, 48], [95, 58]];

// Where each gift lands, relative to Santa, with its box and ribbon colours.
const GIFTS = [
  { x: -96, box: '#d92638', ribbon: '#FFCC00' },
  { x: -54, box: '#14803c', ribbon: '#f8fafc' },
  { x: 50, box: '#2563eb', ribbon: '#FFCC00' },
  { x: 88, box: '#FFCC00', ribbon: '#d92638' },
  { x: 128, box: '#7c3aed', ribbon: '#f8fafc' },
];

// Santa strolls along the snowdrift, waving. Tap him for a greeting and gifts.
function WalkingSanta() {
  const [greeting, setGreeting] = useState(0);
  const [bubbleShift, setBubbleShift] = useState(0);

  useEffect(() => {
    if (!greeting) return;
    const timer = setTimeout(() => setGreeting(0), 3200);
    return () => clearTimeout(timer);
  }, [greeting]);

  return (
    <button
      type="button"
      data-no-snow
      onClick={(event) => {
        // Nudge the speech bubble inwards when Santa is close to a screen edge.
        const { left, width } = event.currentTarget.getBoundingClientRect();
        const centre = left + width / 2;
        const room = 100;
        setBubbleShift(Math.max(room - centre, 0) - Math.max(centre + room - window.innerWidth, 0));
        setGreeting((count) => count + 1);
      }}
      aria-label="Say hello to Santa"
      className={`santa-walk absolute bottom-4 w-20 h-24 pointer-events-auto cursor-pointer bg-transparent ${
        greeting ? 'santa-greeting' : ''
      }`}
    >
      {greeting > 0 && (
        <span key={greeting} className="absolute inset-0 pointer-events-none">
          <span
            role="status"
            style={{ marginLeft: bubbleShift }}
            className="santa-bubble absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-3 py-1 font-mono text-xs font-bold text-zinc-900 z-10"
          >
            Happy Christmas! 🎄
          </span>
          {GIFTS.map((gift, index) => (
            <svg
              key={gift.x}
              viewBox="0 0 20 20"
              className="santa-gift absolute left-1/2 top-10 w-6 h-6 z-10"
              style={{ '--gift-x': `${gift.x}px`, animationDelay: `${index * 0.12}s` }}
            >
              <rect x="2" y="7" width="16" height="12" rx="1.5" fill={gift.box} />
              <rect x="8.5" y="7" width="3" height="12" fill={gift.ribbon} />
              <path d="M10 7C6 0 2 5 10 7C18 5 14 0 10 7Z" fill={gift.ribbon} />
            </svg>
          ))}
        </span>
      )}
      <span className="santa-face block w-full h-full">
        <svg viewBox="0 0 80 96" className="santa-bob w-full h-full overflow-visible">
          {/* Sack over the back shoulder */}
          <path d="M24 34C4 34 2 66 18 68C32 70 36 50 30 38Z" fill="#8a5a33" />
          <path d="M22 36L30 30L32 38Z" fill="#6f4627" />
          {/* Legs and boots */}
          <g className="santa-leg santa-leg-back">
            <rect x="30" y="70" width="10" height="18" rx="4" fill="#a81c2c" />
            <path d="M29 84H41L46 90V94H29Z" fill="#20242b" />
          </g>
          <g className="santa-leg">
            <rect x="42" y="70" width="10" height="18" rx="4" fill="#d92638" />
            <path d="M41 84H53L58 90V94H41Z" fill="#2c323b" />
          </g>
          {/* Coat, trim and belt */}
          <path d="M24 46Q40 34 56 46L60 76Q40 84 20 76Z" fill="#d92638" />
          <path d="M20 73Q40 81 60 73L61 79Q40 87 19 79Z" fill="#f8fafc" />
          <rect x="22" y="62" width="36" height="7" fill="#20242b" />
          <rect x="39" y="61" width="9" height="9" rx="1.5" fill="none" stroke="#FFCC00" strokeWidth="2" />
          {/* Head, beard and hat */}
          <circle cx="44" cy="30" r="12" fill="#f2c4a0" />
          <path d="M31 30Q30 52 45 56Q60 50 57 30Q52 39 44 36Q37 39 31 30Z" fill="#f8fafc" />
          <path d="M44 35Q50 31 55 36Q49 40 44 35Q39 40 34 36Q39 31 44 35Z" fill="#ffffff" />
          <circle cx="45" cy="32" r="3" fill="#e8967c" />
          <circle cx="41" cy="27" r="1.6" fill="#20242b" />
          <circle cx="50" cy="27" r="1.6" fill="#20242b" />
          <path d="M31 22C31 6 46 0 54 8C58 12 62 16 62 24C57 18 54 18 54 22Z" fill="#d92638" />
          <rect x="30" y="18" width="28" height="7" rx="3.5" fill="#f8fafc" />
          <circle cx="62" cy="25" r="4.5" fill="#f8fafc" />
          {/* Waving arm */}
          <g className="santa-wave">
            <path d="M52 48L68 34" stroke="#d92638" strokeWidth="10" strokeLinecap="round" />
            <circle cx="70" cy="32" r="6" fill="#20242b" />
            <path d="M63 35L68 41" stroke="#f8fafc" strokeWidth="6" strokeLinecap="round" />
          </g>
        </svg>
      </span>
    </button>
  );
}

export function SnowScene() {
  return (
    <div aria-hidden="true" className="relative z-10 pointer-events-none select-none -mb-28 h-40">
      <p className="absolute inset-x-0 top-0 text-center font-ndot text-2xl text-slate-200 tracking-widest uppercase">
        Christmas Greetings from Celestius
      </p>
      {TREES.map(([left, size]) => (
        <svg
          key={left}
          viewBox="0 0 40 60"
          className="absolute bottom-5"
          style={{ left: `${left}%`, height: size, transform: 'translateX(-50%)' }}
        >
          <path d="M20 0 L32 20 H26 L36 37 H29 L40 54 H0 L11 37 H4 L14 20 H8 Z" fill="#14503a" />
          <path d="M20 0 L28 13 L23 11 L20 15 L16 11 L12 13 Z" fill="#e8f1fb" />
          <rect x="17" y="54" width="6" height="6" fill="#3b2a20" />
        </svg>
      ))}
      <svg viewBox="0 0 1200 60" preserveAspectRatio="none" className="absolute bottom-0 w-full h-10">
        <path d="M0 35 C150 0 300 45 480 28 C660 10 780 50 960 26 C1070 12 1140 22 1200 30 V60 H0 Z" fill="#dbe7f5" />
      </svg>
      <WalkingSanta />
    </div>
  );
}

export function FestiveToggle({ on, onToggle }) {
  return (
    <button
      type="button"
      data-no-snow
      onClick={onToggle}
      aria-pressed={on}
      aria-label="Snow effects"
      title={on ? 'Remove snow' : 'Let it snow'}
      className="fixed right-4 bottom-24 md:bottom-5 z-[52] inline-flex items-center justify-center gap-2 h-11 w-11 md:w-auto md:px-3.5 rounded-full bg-[#08080c]/90 backdrop-blur-xl border border-white/20 text-zinc-200 hover:text-white hover:border-white/50 font-mono text-[0.6875rem] font-bold uppercase tracking-wider cursor-pointer shadow-lg active:scale-95 transition-all focus-visible:outline-none focus-visible:border-[#FFCC00] focus-visible:ring-2 focus-visible:ring-[#FFCC00] focus-visible:ring-offset-2 focus-visible:ring-offset-black"
    >
      {/* A snowflake in both states: crossed out while snow is on, since clicking removes it. */}
      <span aria-hidden="true" className="relative inline-flex w-3.5 h-3.5 shrink-0">
        <Snowflake className="w-3.5 h-3.5" />
        {on && <span className="absolute left-1/2 top-1/2 w-[1.15rem] h-[0.125rem] -translate-x-1/2 -translate-y-1/2 -rotate-45 rounded-full bg-current ring-2 ring-[#08080c]" />}
      </span>
      <span aria-hidden="true" className="hidden md:inline">{on ? 'Remove snow' : 'Let it snow'}</span>
    </button>
  );
}
