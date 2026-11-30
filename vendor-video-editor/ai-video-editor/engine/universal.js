// =====================================================================================================
// UNIVERSAL LAYER for the ai-video-editor skill.
// One file that makes every style work at ANY aspect ratio (16:9, 9:16, 4:5, 1:1, 4:3, 21:9, ...) and
// provides a topic-neutral scene kit (window.UVK) whose scenes lay themselves out for the frame shape:
// adaptive captions, lower thirds, lists, steps, stats, comparisons, quotes, statements, end cards,
// footage layouts (full, side-by-side, split, PiP).
//
// HOW IT WORKS (no style code is changed):
// The styles draw in a logical 1280x720 space on whatever canvas they get. This file patches the canvas
// API once, before the style loads, so that:
//   - every canvas keeps a LOGICAL size (what the style reads/writes) and a larger BACKING size
//     (device pixels, for crisp output),
//   - every 2d context starts with a FIT matrix = (fit the logical design into the real frame),
//     so all of the style's drawing — flat fills, gradients, blurs, rotation, nested layers — lands
//     correctly with zero per-call mapping,
//   - setTransform/resetTransform compose with that fit (styles that 'reset' get the logical reset),
//   - hidden layer canvases (CM.layer) are created oversized and stay sharp,
//   - drawImage between canvases, patterns and putImageData are corrected for logical vs backing size.
// The UV kit (UVK) then draws straight in REAL output pixels via a 'ui' context mode.
//
// Config comes from page.html:  window.UVCFG = { aspect, stage: {w, h}, mode: 'auto'|'contain'|'crop' }
// =====================================================================================================
(function () {
  // fakes for non-browser safety
  const doc = document;
  const CFG = window.UVCFG || {};
  const OUT = CFG.stage || CFG.out || { w: 1280, h: 720 };
  const MODE = CFG.mode || 'auto';             // auto: smart per aspect; contain: letterbox; crop: fill
  const DW = 1280, DH = 720;                   // the style design space
  const A = OUT.w / OUT.h;
  const kind = A > 1.04 ? 'landscape' : A < 0.96 ? 'portrait' : 'square';
  // uniform device scale for offscreen layers
  const DS = Math.max(1, Math.min(3, OUT.h / DH));

  const O = {
    getContext: HTMLCanvasElement.prototype.getContext,
    width: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width'),
    height: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height'),
    setTransform: CanvasRenderingContext2D.prototype.setTransform,
    resetTransform: CanvasRenderingContext2D.prototype.resetTransform,
    drawImage: CanvasRenderingContext2D.prototype.drawImage,
    createPattern: CanvasRenderingContext2D.prototype.createPattern,
    putImageData: CanvasRenderingContext2D.prototype.putImageData,
    getImageData: CanvasRenderingContext2D.prototype.getImageData,
    save: CanvasRenderingContext2D.prototype.save,
    restore: CanvasRenderingContext2D.prototype.restore,
    patSetTransform: window.CanvasPattern && CanvasPattern.prototype.setTransform,
  };

  const LOGW = new WeakMap();      // canvas  -> {w, h} logical size
  const ST = new WeakMap();        // raw ctx -> state {canvas, fit, mode, k}
  const PATT = new WeakMap();      // pattern -> scale applied (for compose on setTransform)
  const WARN = [];
  window.__uvWarnings = WARN;

  const isCanvas = (v) => v && typeof v === 'object' && v.getContext && LOGW.has(v);

  // ---------------------------------------------------------------- root canvas
  // #stage is the output surface. Its logical design size is 1280x720; its backing is the real frame.
  const stage = doc.getElementById('stage');
  if (stage) { LOGW.set(stage, { w: DW, h: DH }); O.width.set.call(stage, OUT.w); O.height.set.call(stage, OUT.h); }
  // the real output frame (backing store), for scripts/render.py
  window.__outSize = () => (stage ? [O.width.get.call(stage), O.height.get.call(stage)] : [OUT.w, OUT.h]);
  const ROOT = stage;

  // real backing size (the patched width/height getters report the logical size)
  const backW = (cv) => O.width.get.call(cv), backH = (cv) => O.height.get.call(cv);

  // fit mode: 'contain' letterboxes the style's 1280x720 design inside the frame (default for
  // style-drawn scenes in any non-16:9 shape); 'crop' fills the whole frame and crops the design.
  // UVK scenes ignore this: they draw natively in the real frame.
  function modeFor() {
    if (MODE === 'crop' || MODE === 'contain') return MODE;
    return 'contain';     // 'auto': fit the whole design, never crop the style's content
  }
  const FITMODE = modeFor();

  function fitFor(canvas) {
    const lw = LOGW.get(canvas);
    const bw = backW(canvas), bh = backH(canvas);
    const kl = bw / lw.w, kh = bh / lw.h;
    if (canvas === ROOT) {
      let mode = MODE;
      if (mode === 'auto') mode = FITMODE;
      if (mode === 'crop') {
        const k = Math.max(kl, kh);
        return { k, ox: (bw - lw.w * k) / 2, oy: (bh - lw.h * k) / 2 };
      }
      const k = Math.min(kl, kh) * 1.032;      // contain + 3.2% safe-area zoom
      return { k, ox: (bw - lw.w * k) / 2, oy: (bh - lw.h * k) / 2 };
    }
    // offscreen layers: uniform cover of their backing store
    const k = Math.min(kl, kh);
    return { k, ox: (bw - lw.w * k) / 2, oy: (bh - lw.h * k) / 2 };
  }

  function stateOf(ctx) {
    let st = ST.get(ctx);
    if (st) return st;
    const canvas = ctx.canvas;
    if (!LOGW.has(canvas)) LOGW.set(canvas, { w: backW(canvas), h: backH(canvas) });
    st = { canvas, fit: fitFor(canvas), mode: 'style', k: 1 };
    st.k = st.fit.k;
    ST.set(ctx, st);
    O.setTransform.call(ctx, st.fit.k, 0, 0, st.fit.k, st.fit.ox, st.fit.oy);
    return st;
  }

  // ---------------------------------------------------------------- canvas sizing
  Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
    configurable: true, enumerable: true,
    get() { const l = LOGW.get(this); return l ? l.w : O.width.get.call(this); },
    set(v) {
      if (this === ROOT) {
        const st = this.__st;
        if (st && st.mode === 'render') { LOGW.set(this, { w: +v, h: (LOGW.get(this) || {}).h || DH }); st.fit = fitFor(this); O.setTransform.call(this.__rawc, st.fit.k, 0, 0, st.fit.k, st.fit.ox, st.fit.oy); O.width.set.call(this, v); return; }
        O.width.set.call(this, OUT.w); return;   // design space stays 1280x720
      }
      const l = LOGW.get(this) || { w: +v, h: O.height.get.call(this) };
      l.w = +v; LOGW.set(this, l);
      O.width.set.call(this, Math.max(1, Math.round(l.w * DS)));
      const st2 = this.__st; if (st2) { st2.fit = fitFor(this); O.setTransform.call(this.__rawc, st2.fit.k, 0, 0, st2.fit.k, st2.fit.ox, st2.fit.oy); }
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'height', {
    configurable: true, enumerable: true,
    get() { const l = LOGW.get(this); return l ? l.h : O.height.get.call(this); },
    set(v) {
      if (this === ROOT) {
        const st = this.__st;
        if (st && st.mode === 'render') { LOGW.set(this, { w: (LOGW.get(this) || {}).w || DW, h: +v }); st.fit = fitFor(this); O.setTransform.call(this.__rawc, st.fit.k, 0, 0, st.fit.k, st.fit.ox, st.fit.oy); O.height.set.call(this, v); return; }
        O.height.set.call(this, OUT.h); return;  // design space stays 1280x720
      }
      const l = LOGW.get(this) || { w: O.width.get.call(this), h: +v };
      l.h = +v; LOGW.set(this, l);
      O.height.set.call(this, Math.max(1, Math.round(l.h * DS)));
      const st2 = this.__st; if (st2) { st2.fit = fitFor(this); O.setTransform.call(this.__rawc, st2.fit.k, 0, 0, st2.fit.k, st2.fit.ox, st2.fit.oy); }
    },
  });

  // ---------------------------------------------------------------- getContext
  HTMLCanvasElement.prototype.getContext = function (type, o) {
    const raw = O.getContext.call(this, type, o);
    if (type !== '2d' || !raw) return raw;
    const st = stateOf(raw);
    if (this === ROOT && window.__UV_RENDER_MODE) st.mode = 'render';
    this.__st = st; this.__rawc = raw;
    return raw;
  };

  // ---------------------------------------------------------------- transform composition
  CanvasRenderingContext2D.prototype.setTransform = function (a, b, c, d, e, f) {
    const st = stateOf(this);
    if (st.mode === 'ui') { return O.setTransform.call(this, a, b, c, d, e, f); }
    if (typeof a === 'object' && a !== null) { const m = a; a = m.a; b = m.b; c = m.c; d = m.d; e = m.e; f = m.f; }
    if (a === undefined || (a === 1 && b === 0 && c === 0 && d === 1 && (e == null || e === 0) && (f == null || f === 0))) {
      const fi = st.fit; return O.setTransform.call(this, fi.k, 0, 0, fi.k, fi.ox, fi.oy);   // logical reset
    }
    const fi = st.fit;
    return O.setTransform.call(this, a * fi.k, b * fi.k, c * fi.k, d * fi.k, e * fi.k + fi.ox, f * fi.k + fi.oy);
  };
  CanvasRenderingContext2D.prototype.resetTransform = function () {
    const st = stateOf(this);
    if (st.mode === 'ui') return O.resetTransform.call(this);
    return O.setTransform.call(this, st.fit.k, 0, 0, st.fit.k, st.fit.ox, st.fit.oy);
  };
  // save/restore must snapshot the fit too (a style may resize a canvas between save/restore)
  const FITSTK = new WeakMap();
  CanvasRenderingContext2D.prototype.save = function () {
    const st = stateOf(this);
    (FITSTK.get(this) || FITSTK.set(this, []).get(this)).push({ fit: st.fit, mode: st.mode });
    return O.save.call(this);
  };
  CanvasRenderingContext2D.prototype.restore = function () {
    const st = stateOf(this), sk = FITSTK.get(this);
    if (sk && sk.length) { const s = sk.pop(); st.fit = s.fit; st.mode = s.mode; }
    return O.restore.call(this);
  };

  // ---------------------------------------------------------------- drawImage between canvases
  CanvasRenderingContext2D.prototype.drawImage = function (src, ...a) {
    const st = stateOf(this);
    if (isCanvas(src) && st.mode !== 'ui') {
      const l = LOGW.get(src), s = backW(src) / l.w;     // backing px per logical px
      if (a.length === 2) return O.drawImage.call(this, src, a[0], a[1], l.w, l.h);
      if (a.length === 4) return O.drawImage.call(this, src, a[0], a[1], a[2], a[3]);
      if (a.length === 8) return O.drawImage.call(this, src, a[0] * s, a[1] * s, a[2] * s, a[3] * s, a[4], a[5], a[6], a[7]);
    }
    return O.drawImage.call(this, src, ...a);
  };

  // ---------------------------------------------------------------- patterns
  CanvasRenderingContext2D.prototype.createPattern = function (src, rep) {
    const p = O.createPattern.call(this, src, rep);
    if (p && isCanvas(src)) {
      const l = LOGW.get(src), s = backW(src) / l.w, st = stateOf(this);
      const base = new DOMMatrix().scaleSelf(1 / (s * (st.mode === 'ui' ? 1 : st.fit.k)));
      PATT.set(p, base);
      try { O.patSetTransform.call(p, base); } catch (e) { }
    }
    return p;
  };
  if (window.CanvasPattern && O.patSetTransform) {
    CanvasPattern.prototype.setTransform = function (m) {
      let base = PATT.get(this);
      if (!base) return O.patSetTransform.call(this, m);
      const mm = new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]).multiplySelf(base);
      return O.patSetTransform.call(this, mm);
    };
  }

  // ---------------------------------------------------------------- pixels
  CanvasRenderingContext2D.prototype.putImageData = function (img, dx, dy, ...rest) {
    const st = stateOf(this);
    if (st.mode === 'ui') return O.putImageData.call(this, img, dx, dy, ...rest);
    const t = doc.createElement('canvas'); t.width = img.width; t.height = img.height;
    const tc = O.getContext.call(t, '2d'); LOGW.set(t, { w: img.width, h: img.height });
    O.putImageData.call(tc, img, 0, 0);
    const sx = this.getTransform();
    O.save.call(this); O.setTransform.call(this, st.fit.k, 0, 0, st.fit.k, st.fit.ox, st.fit.oy);
    this.globalAlpha = 1; this.globalCompositeOperation = 'source-over';
    O.drawImage.call(this, t, dx, dy, img.width, img.height);
    O.restore.call(this);
    void sx;
  };
  CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h, o) {
    const st = stateOf(this);
    if (st.mode === 'ui') return O.getImageData.call(this, x, y, w, h, o);
    // read the logical rect from the backing store
    const bx = Math.max(0, Math.round(x * st.fit.k + st.fit.ox)), by = Math.max(0, Math.round(y * st.fit.k + st.fit.oy));
    const bw = Math.max(1, Math.round(w * st.fit.k)), bh = Math.max(1, Math.round(h * st.fit.k));
    const big = O.getImageData.call(this, bx, by, bw, bh, o);
    const t = doc.createElement('canvas'); t.width = bw; t.height = bh;
    const tc = O.getContext.call(t, '2d'); O.putImageData.call(tc, big, 0, 0);
    const out = doc.createElement('canvas'); out.width = w; out.height = h;
    const oc = O.getContext.call(out, '2d'); oc.drawImage(t, 0, 0, w, h);
    return O.getImageData.call(oc, 0, 0, w, h, o);
  };

  // ---------------------------------------------------------------- shadows and filters live in device px
  for (const k of ['shadowBlur', 'shadowOffsetX', 'shadowOffsetY']) {
    const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, k);
    Object.defineProperty(CanvasRenderingContext2D.prototype, k, {
      configurable: true, enumerable: true,
      get() { return d.get.call(this) / (stateOf(this).mode === 'ui' ? 1 : stateOf(this).fit.k); },
      set(v) { d.set.call(this, v * (stateOf(this).mode === 'ui' ? 1 : stateOf(this).fit.k)); },
    });
  }
  const FD = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'filter');
  if (FD) {
    const FL = new WeakMap();
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'filter', {
      configurable: true, enumerable: true,
      get() { return FL.has(this) ? FL.get(this) : FD.get.call(this); },
      set(v) {
        const st = stateOf(this), k = st.mode === 'ui' ? 1 : st.fit.k;
        FL.set(this, v);
        FD.set.call(this, String(v).replace(/(-?\d*\.?\d+)px/g, (m, n) => (parseFloat(n) * k) + 'px'));
      },
    });
  }

  // the band a style-drawn scene occupies (real px), and a backdrop painter for the rest
  const ROOTFIT = fitFor(ROOT);
  window.__uvBand = { x: ROOTFIT.ox, y: ROOTFIT.oy, w: DW * ROOTFIT.k, h: DH * ROOTFIT.k, mode: FITMODE };

  // ================================================================================
  // UVK: the universal scene kit. Draws in REAL output pixels (frame space).
  // ================================================================================
  const UVK = {
    W: OUT.w, H: OUT.h, aspect: CFG.aspect || (A.toFixed(4) + ':1'), a: A, kind, portrait: kind === 'portrait',
    mode: MODE, ds: DS, warn: (m) => { if (WARN.length < 50) WARN.push(m); },
  };
  const isPortrait = kind === 'portrait', isSquare = kind === 'square';
  const mx = Math.round(Math.min(OUT.w, OUT.h) * (isPortrait ? 0.075 : 0.062));
  const topM = Math.round(Math.min(OUT.w, OUT.h) * (isPortrait ? 0.085 : 0.062));
  UVK.margin = { x: mx, y: topM };
  UVK.fitMode = FITMODE;
  UVK.band = window.__uvBand;
  // fill the whole frame behind style scenes (visible as clean bars around the design band)
  const backdrop = (c) => {
    const st = stateOf(c), prev = st.mode;
    st.mode = 'ui';
    try {
      O.save.call(c); O.setTransform.call(c, 1, 0, 0, 1, 0, 0);
      c.fillStyle = UVK.look.bg; c.fillRect(0, 0, OUT.w, OUT.h);
      const g = c.createLinearGradient(0, 0, 0, OUT.h);
      g.addColorStop(0, UVK.look.bg); g.addColorStop(1, UVK.look.bg);
      void g;
      O.restore.call(c);
    } finally { st.mode = prev; }
  };
  window.__uvPrepare = backdrop;
  UVK.content = { x: mx, y: topM, w: OUT.w - mx * 2, h: OUT.h - topM * 2 };

  // run a scene with a raw (unfitted) context in device pixels
  function uiDraw(c, fn) {
    const st = stateOf(c);
    const prev = st.mode; st.mode = 'ui';
    try {
      O.save.call(c); O.setTransform.call(c, 1, 0, 0, 1, 0, 0);
      fn();
      O.restore.call(c);
    } finally { st.mode = prev; }
  }
  UVK.ui = uiDraw;
  // story scenes declare themselves with UVK.scene(fn): fn(c, t, local) draws in frame pixels
  UVK.scene = function (fn) { const wrapped = (c, t) => uiDraw(c, () => fn(c, t)); wrapped.__uvscene = true; return wrapped; };

  const clamp01 = (u) => (u < 0 ? 0 : u > 1 ? 1 : u);
  const ease = (u) => 1 - Math.pow(1 - clamp01(u), 3);
  const prog = (t, a, b) => clamp01((t - a) / Math.max(1e-6, b - a));
  UVK.prog = prog;
  UVK.ease = ease;

  // ---- style look (colors that match whichever style is loaded)
  const STYLE_ID = window.STYLE_ID || (window.STYLE_FONTS ? (CFG.style || '') : '');
  // per-glyph fallback: bundled Devanagari + the usual system fonts for CJK, Arabic, Thai, etc.
  const FALLBACK = '"Noto Sans Devanagari", "Noto Sans Arabic", "Noto Sans Thai", "Noto Sans CJK SC", "Noto Sans", "Segoe UI", "Arial Unicode MS", "Malgun Gothic", "Yu Gothic", "DejaVu Sans", sans-serif';
  const LOOKS = {
    'warm-canvas': { bg: '#f7f5f4', card: '#ffffff', ink: '#111111', sub: '#5f5b58', accent: '#4f9cf0', deep: '#2a78d8', tint: '#e4f0fd', line: '#ece8e1', dark: false, head: '"Fraunces", Georgia, serif', headW: '600', body: '"Inter", system-ui, sans-serif', bodyW: '500', r: 22 },
    'clean-tech': { bg: '#f5f6f8', card: '#ffffff', ink: '#0d0f14', sub: '#6b7280', accent: '#2f5bff', deep: '#1f42d8', tint: '#e8edff', line: '#e3e6ec', dark: false, head: '"Inter Tight", system-ui, sans-serif', headW: '800', body: '"Inter Tight", system-ui, sans-serif', bodyW: '600', r: 18 },
    'creator-motion-graphics': { bg: '#09090a', card: '#151518', ink: '#f4f1ea', sub: '#8e8d94', accent: '#ffd60a', deep: '#e0b400', tint: '#241f10', line: '#2b2b31', dark: true, head: '"Anton", Impact, sans-serif', headW: '', body: '"Inter", system-ui, sans-serif', bodyW: '600', r: 14 },
    'data-story': { bg: '#0f141c', card: '#161d27', ink: '#eef1f5', sub: '#7d8796', accent: '#ff6b5b', deep: '#e04e40', tint: '#2a1b1c', line: 'rgba(238,241,245,0.1)', dark: true, head: '"Archivo", system-ui, sans-serif', headW: '800', body: '"Archivo", system-ui, sans-serif', bodyW: '500', r: 16 },
    'chalk-talk': { bg: '#24392f', card: '#2c453a', ink: '#f2efe6', sub: 'rgba(242,239,230,0.62)', accent: '#f4d35e', deep: '#d9b93f', tint: '#33493f', line: 'rgba(242,239,230,0.16)', dark: true, head: '"Cabin Sketch", "Comic Sans MS", cursive', headW: '700', body: '"Kalam", "Segoe Print", cursive', bodyW: '', r: 12 },
    'pop-info': { bg: '#D7DCCB', card: '#F4EFE2', ink: '#3B2A26', sub: '#6a5a50', accent: '#E85D4A', deep: '#c94a39', tint: '#F6E5C6', line: 'rgba(59,42,38,0.14)', dark: false, head: '"Fredoka", system-ui, sans-serif', headW: '600', body: '"Fredoka", system-ui, sans-serif', bodyW: '500', r: 16 },
    'software-walkthrough': { bg: '#f3f4f7', card: '#ffffff', ink: '#14161c', sub: '#6a6f7c', accent: '#5b5bf6', deep: '#4646e0', tint: '#ecebff', line: '#e8eaef', dark: false, head: '"DM Sans", system-ui, sans-serif', headW: '700', body: '"DM Sans", system-ui, sans-serif', bodyW: '500', r: 16 },
  };
  UVK.look = LOOKS[STYLE_ID] || LOOKS['clean-tech'];
  const L = UVK.look;
  // sizes are relative to the short edge so portrait and landscape feel identical
  const SHORT = Math.min(OUT.w, OUT.h);
  const S = (f) => Math.round(SHORT * f);          // px from a fraction of the short edge
  UVK.S = S;
  const head = (px) => `${L.headW ? L.headW + ' ' : ''}${Math.round(px)}px ${L.head}, ${FALLBACK}`;
  const body = (px, w) => `${w || L.bodyW || '400'} ${Math.round(px)}px ${L.body}, ${FALLBACK}`;
  const headPx = (font) => parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)[1]);
  const hexA = (hex, a) => {
    const h = String(hex).replace('#', '');
    const n = h.length === 3 ? h.split('').map((x) => x + x).join('') : h;
    return 'rgba(' + parseInt(n.slice(0, 2), 16) + ',' + parseInt(n.slice(2, 4), 16) + ',' + parseInt(n.slice(4, 6), 16) + ',' + a + ')';
  };
  UVK.hexA = hexA;

  // ---- drawing helpers (all in frame pixels; only valid inside UVK scenes)
  function rr(c, x, y, w, h, r) { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else { const q = Math.min(r, w / 2, h / 2); c.moveTo(x + q, y); c.arcTo(x + w, y, x + w, y + h, q); c.arcTo(x + w, y + h, x, y + h, q); c.arcTo(x, y + h, x, y, q); c.arcTo(x, y, x + w, y, q); c.closePath(); } }
  UVK.rr = rr;
  function wrapLines(c, text, font, maxW) {
    const prev = c.font; c.font = font;
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); continue; }
      // scripts without spaces (CJK, Thai) wrap by character
      const spaced = words.length > 1 || para.length < 24 || /[\u3040-\u30ff\u4e00-\u9fff\u0e00-\u0e7f]/.test(para) === false;
      if (!spaced) {
        let line2 = '';
        for (const ch of para) { if (c.measureText(line2 + ch).width > maxW && line2) { out.push(line2); line2 = ch; } else line2 += ch; }
        if (line2) out.push(line2);
        continue;
      }
      for (const wd of words) {
        const test = line ? line + ' ' + wd : wd;
        if (c.measureText(test).width > maxW && line) { out.push(line); line = wd; } else line = test;
      }
      out.push(line);
    }
    c.font = prev;
    return out;
  }
  UVK.wrapLines = wrapLines;
  // longest single word width (so we never pick a size that can't wrap)
  function widestWord(c, text, font) {
    const prev = c.font; c.font = font;
    let w = 0;
    for (const wd of String(text).split(/\s+/)) w = Math.max(w, c.measureText(wd).width);
    c.font = prev; return w;
  }
  // the biggest integer px size at which text fits maxW x maxH in at most `lines` lines
  function fitSize(c, text, mk, maxW, maxH, o = {}) {
    const lines = o.lines || 2, lh = o.lh || 1.14;
    let lo = 8, hi = Math.max(lo + 1, o.size || Math.round(maxH / lh));
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2, font = mk(mid);
      const ls = wrapLines(c, text, font, maxW);
      const fits = ls.length <= lines && ls.length * mid * lh <= maxH && widestWord(c, text, font) <= maxW;
      if (fits) lo = mid; else hi = mid;
    }
    return Math.floor(lo);
  }
  UVK.fitSize = fitSize;
  function drawLines(c, lines, x, y, lh, align) {
    const a = align === 'center' ? 'center' : 'left';
    const prev = c.textAlign; c.textAlign = a;
    lines.forEach((s, i) => c.fillText(s, x, y + i * lh));
    c.textAlign = prev;
    return lines.length * lh;
  }
  UVK.drawLines = drawLines;

  // ---- background & cards
  UVK.bg = function (c, t) {
    c.fillStyle = L.bg; c.fillRect(0, 0, OUT.w, OUT.h);
    const g = c.createRadialGradient(OUT.w * 0.14, OUT.h * 0.08, 0, OUT.w * 0.14, OUT.h * 0.08, Math.max(OUT.w, OUT.h) * 0.8);
    g.addColorStop(0, hexA(L.accent, L.dark ? 0.1 : 0.08)); g.addColorStop(1, hexA(L.accent, 0));
    c.fillStyle = g; c.fillRect(0, 0, OUT.w, OUT.h);
    if (L.dark) {
      const g2 = c.createRadialGradient(OUT.w * 0.9, OUT.h * 0.95, 0, OUT.w * 0.9, OUT.h * 0.95, Math.max(OUT.w, OUT.h) * 0.7);
      g2.addColorStop(0, 'rgba(90,120,255,0.08)'); g2.addColorStop(1, 'rgba(90,120,255,0)');
      c.fillStyle = g2; c.fillRect(0, 0, OUT.w, OUT.h);
    } else {
      c.fillStyle = 'rgba(13,15,20,0.05)';
      const step = Math.max(22, S(0.045)), off = (t * 6) % step;
      for (let y = step / 2; y < OUT.h; y += step) for (let x = step / 2 - off; x < OUT.w; x += step) { c.beginPath(); c.arc(x, y, Math.max(1, S(0.0022)), 0, 7); c.fill(); }
    }
  };
  UVK.card = function (c, x, y, w, h, o = {}) {
    c.save(); c.shadowColor = o.shadow || (L.dark ? 'rgba(0,0,0,0.45)' : 'rgba(96,64,44,0.13)');
    c.shadowBlur = o.blur == null ? S(0.045) : o.blur; c.shadowOffsetY = o.offY == null ? S(0.012) : o.offY;
    c.fillStyle = o.fill || L.card; rr(c, x, y, w, h, o.r == null ? L.r : o.r); c.fill(); c.restore();
    if (o.line !== false) { c.save(); c.strokeStyle = L.line; c.lineWidth = Math.max(1, S(0.002)); rr(c, x, y, w, h, o.r == null ? L.r : o.r); c.stroke(); c.restore(); }
  };
  UVK.pill = function (c, x, y, label, o = {}) {
    const px = o.px || S(0.036), f = body(px, '700');
    c.save(); c.font = f; const w = c.measureText(label).width + px * 1.6, h = px * 2.0;
    c.fillStyle = o.bg || L.accent; rr(c, x, y, w, h, h / 2); c.fill();
    c.fillStyle = o.fg || (L.dark ? '#111' : '#fff'); c.textBaseline = 'middle'; c.fillText(label, x + px * 0.8, y + h / 2 + 1);
    c.restore(); return w;
  };

  // ---- footage layouts (frame space)
  UVK.footage = function (c, t, x, y, w, h, o = {}) {
    const F = window.FOOTAGE;
    const el = F && F.el;
    const sw = el ? (el.videoWidth || el.naturalWidth) : 0, sh = el ? (el.videoHeight || el.naturalHeight) : 0;
    if (!sw) { c.fillStyle = '#000'; c.fillRect(x, y, w, h); return; }
    const z = o.z == null ? 1 : o.z, fx = o.fx == null ? 0.5 : o.fx, fy = o.fy == null ? 0.42 : o.fy;
    const s = Math.max(w / sw, h / sh) * z, dw = sw * s, dh = sh * s;
    let dx = x + w / 2 - fx * dw, dy = y + h / 2 - fy * dh;
    dx = Math.min(x, Math.max(x + w - dw, dx)); dy = Math.min(y, Math.max(y + h - dh, dy));
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.drawImage(el, dx, dy, dw, dh); c.restore();
  };
  UVK.footageFull = function (c, t, o = {}) { UVK.footage(c, t, 0, 0, OUT.w, OUT.h, o); };
  UVK.split = function (c, t, panel, o = {}) {
    if (isPortrait || isSquare) {
      const fh = Math.round(OUT.h * (o.share || 0.42));
      UVK.footage(c, t, 0, 0, OUT.w, fh, o);
      panel(c, { x: 0, y: fh, w: OUT.w, h: OUT.h - fh });
      return fh;
    }
    const fw = Math.round(OUT.w * (o.share || 0.5));
    UVK.footage(c, t, 0, 0, fw, OUT.h, o);
    panel(c, { x: fw, y: 0, w: OUT.w - fw, h: OUT.h });
    return fw;
  };
  UVK.pip = function (c, t, o = {}) {
    UVK.footageFull(c, t, { fx: o.fx, fy: o.fy, z: o.z });
    const w = Math.round(OUT.w * (o.w == null ? (isPortrait ? 0.44 : 0.26) : o.w));
    const h = Math.round(w * 9 / 16), m = Math.round(SHORT * 0.04);
    const corner = o.corner || 'br';
    const x = corner[0] === 'l' ? m : OUT.w - w - m;
    const y = corner[1] === 't' ? m : OUT.h - h - m;
    c.save(); c.shadowColor = 'rgba(0,0,0,0.4)'; c.shadowBlur = S(0.05); c.shadowOffsetY = S(0.012);
    c.fillStyle = '#000'; rr(c, x, y, w, h, S(0.02)); c.fill(); c.restore();
    c.save(); rr(c, x, y, w, h, S(0.02)); c.clip(); UVK.footage(c, t, x, y, w, h, {}); c.restore();
    return { x, y, w, h };
  };

  // ---- adaptive caption (single line / two lines, auto-fit, word pop)
  // words: [{ w, s, e, cap? }]
  UVK.caption = function (c, t, words, o = {}) {
    if (!words || !words.length) return;
    const hold = o.hold == null ? 0.5 : o.hold;
    const finish = words[words.length - 1].e + hold;
    if (t < words[0].s - 0.15 || t > finish + 0.4) return;
    const ga = Math.min(1, prog(t, words[0].s - 0.12, words[0].s + 0.05)) * (1 - prog(t, finish, finish + 0.35));
    if (ga <= 0.01) return;
    const maxW = Math.min(o.w || OUT.w - mx * 2, OUT.w - mx * 2) * 0.94;
    // group words into caption cards so each card fits two lines
    const cards = []; let cur = [];
    const probeFont = head(S(0.075));
    for (const w of words) {
      const test = cur.concat([w]).map((x) => x.cap || x.w).join(' ');
      const ls = wrapLines(c, test, probeFont, maxW * 1.06);
      if (cur.length && (ls.length > 2 || t > (w.s || 0) - (cur[0].s || 0) > (o.card == null ? 3.4 : o.card))) { cards.push(cur); cur = []; }
      cur.push(w);
    }
    if (cur.length) cards.push(cur);
    // the active card survives short pauses
    let idx = 0;
    for (let i = 0; i < cards.length; i++) if (t >= cards[i][0].s - 0.28) idx = i;
    const g = cards[idx];
    const g0 = g[0].s - 0.28, g1 = cards[idx + 1] ? cards[idx + 1][0].s - 0.3 : finish;
    const a = Math.min(1, prog(t, g0, g0 + 0.16)) * (1 - prog(t, g1 + 0.1, g1 + 0.42));
    if (a <= 0 || t > g1 + 0.42) return;
    const text = g.map((w) => w.cap || w.w).join(' ');
    const px = fitSize(c, text, head, maxW, OUT.h * (isPortrait ? 0.24 : 0.3), { lines: 2, size: S(isPortrait ? 0.085 : 0.095) });
    const font = head(px), lines = wrapLines(c, text, font, maxW);
    const lh = px * 1.12, blockH = lines.length * lh;
    const cy = o.y != null ? o.y : OUT.h - topM - blockH - (o.lift || 0);
    // readable plate: one soft dark rounded plate; the colour carries its own alpha so the
    // globalAlpha does not wash it out on light styles
    c.save(); c.globalAlpha = a;
    const pad = px * 0.36;
    let widest = 0; c.font = font;
    for (const s of lines) widest = Math.max(widest, c.measureText(s).width);
    const pw = Math.min(widest + pad * 2.6, OUT.w - mx * 1.2), px0 = OUT.w / 2 - pw / 2;
    const plate = o.plate || 'rgba(10,11,15,0.7)';
    const grd = c.createLinearGradient(0, cy - pad, 0, cy + blockH + pad);
    grd.addColorStop(0, 'rgba(10,11,15,0)'); grd.addColorStop(0.2, plate); grd.addColorStop(1, plate);
    c.fillStyle = grd; rr(c, px0, cy - pad, pw, blockH + pad * 2, px * 0.24); c.fill();
    c.restore();
    // word pop
    c.save(); c.globalAlpha = a; c.font = font; c.textBaseline = 'middle'; c.textAlign = 'center';
    const timed = g.map((w) => ({ s: w.s, e: w.e }));
    let wi = 0;
    lines.forEach((line, li) => {
      const ws = line.split(' '), gapW = c.measureText(' ').width;
      const widths = ws.map((s) => c.measureText(s).width);
      const total = widths.reduce((x, y) => x + y, 0) + gapW * (ws.length - 1);
      let x = OUT.w / 2 - total / 2;
      ws.forEach((s, k) => {
        const tw = timed[Math.min(wi, timed.length - 1)];
        const spoken = !tw || t >= (tw.s - 0.03);
        const acc = o.accent && o.accent.test && o.accent.test(s.replace(/[^\p{L}\p{N}]/gu, ''));
        c.globalAlpha = a * (spoken ? 1 : 0.62);
        c.fillStyle = spoken && acc ? L.accent : (o.color || '#ffffff');
        const yy = cy + li * lh + lh * 0.52 + (spoken ? 0 : px * 0.05);
        c.fillText(s, x + widths[k] / 2, yy);
        x += widths[k] + gapW; wi++;
      });
    });
    c.restore();
  };

  // ---- lower third
  UVK.lowerThird = function (c, t, o = {}) {
    const t0 = o.t0 == null ? 0 : o.t0, t1 = o.t1 == null ? t0 + 2.5 : o.t1;
    const e = ease(prog(t, t0, t0 + 0.4)) * (1 - ease(prog(t, t1 - 0.3, t1)));
    if (e <= 0.01) return;
    const title = o.title || '', sub = o.sub || '';
    const px = fitSize(c, title, (v) => head(v), OUT.w * 0.62, OUT.h * 0.12, { lines: 1, size: S(0.052) });
    const f1 = head(px), f2 = body(px * 0.52, '600');
    c.save(); c.globalAlpha = e; c.font = f1;
    const w1 = c.measureText(title).width; c.font = f2;
    const w2 = sub ? c.measureText(sub).width : 0;
    const padX = px * 0.9, w = Math.max(w1, w2) + padX * 2 + px * 0.34, h = px * (sub ? 2.35 : 1.55);
    const x = o.x == null ? mx : o.x, y = o.y == null ? OUT.h * 0.1 : o.y;
    c.fillStyle = L.accent; rr(c, x, y, px * 0.26, h, px * 0.13); c.fill();
    c.globalAlpha = e * 0.95; c.fillStyle = L.card; rr(c, x + px * 0.38, y, w, h, L.r * 0.55); c.fill();
    c.globalAlpha = e; c.fillStyle = L.ink; c.textBaseline = 'middle'; c.font = f1;
    c.fillText(title, x + px * 0.38 + padX, y + (sub ? h * 0.34 : h / 2) + 1);
    if (sub) { c.font = f2; c.fillStyle = L.sub; c.fillText(sub, x + px * 0.38 + padX, y + h * 0.7); }
    c.restore();
    return { x, y, w, h };
  };

  // ---- big statement (over footage or background)
  UVK.statement = function (c, t, o = {}) {
    if (o.footage) UVK.footageFull(c, t, o); else UVK.bg(c, t);
    if (o.footage) { c.fillStyle = 'rgba(0,0,0,' + (o.dim == null ? 0.52 : o.dim) + ')'; c.fillRect(0, 0, OUT.w, OUT.h); }
    const text = o.text || '';
    const t0 = o.t0 == null ? 0.15 : o.t0, stag = o.stagger == null ? 0.12 : o.stagger;
    const maxW = o.w || OUT.w - mx * 2;
    // keep the whole statement in <= 4 lines and the longest line inside 94% of its width
    const px = fitSize(c, text, head, maxW, OUT.h * (o.maxH || 0.62), { lines: o.lines || 4, size: S(isPortrait ? 0.13 : 0.17) });
    const font = head(px), lines = wrapLines(c, text, font, maxW);
    const lh = px * 1.06, blockH = lines.length * lh;
    const y0 = o.y != null ? o.y - blockH / 2 : OUT.h / 2 - blockH / 2;
    c.save(); c.font = font; c.textBaseline = 'middle';
    let k = 0;
    lines.forEach((line, li) => {
      const ws = line.split(' '), gapW = c.measureText(' ').width;
      const widths = ws.map((s) => c.measureText(s).width);
      const total = widths.reduce((x, y) => x + y, 0) + gapW * (ws.length - 1);
      let x = OUT.w / 2 - total / 2;
      ws.forEach((s, i) => {
        const e = ease(prog(t, t0 + k * stag, t0 + k * stag + 0.3));
        if (e > 0) {
          c.save(); c.globalAlpha = e;
          c.translate(x + widths[i] / 2, y0 + li * lh + lh / 2 + (1 - e) * px * 0.35);
          c.scale(0.93 + 0.07 * e, 0.93 + 0.07 * e);
          const acc = o.accentWord && new RegExp(o.accentWord, 'i').test(s);
          c.fillStyle = acc ? L.accent : (o.color || (o.footage ? '#ffffff' : L.ink));
          c.textAlign = 'center'; c.fillText(s, 0, 0); c.restore();
        }
        x += widths[i] + gapW; k++;
      });
    });
    c.restore();
  };

  // ---- list of key points
  UVK.list = function (c, t, o = {}) {
    UVK.bg(c, t);
    const items = o.items || [];
    let y = topM + OUT.h * (o.topPad == null ? 0.02 : o.topPad);
    if (o.title) {
      const tp = fitSize(c, o.title, head, OUT.w - mx * 2, OUT.h * 0.2, { lines: 2, size: S(isPortrait ? 0.09 : 0.1) });
      c.save(); c.font = head(tp); c.fillStyle = o.titleColor || L.ink;
      const e = ease(prog(t, o.tTitle == null ? 0.08 : o.tTitle, (o.tTitle == null ? 0.08 : o.tTitle) + 0.4));
      c.globalAlpha = e; c.translate(0, (1 - e) * S(0.02));
      const lines = wrapLines(c, o.title, head(tp), OUT.w - mx * 2);
      drawLines(c, lines, mx, y + tp, tp * 1.12);
      y += lines.length * tp * 1.12 + S(0.045);
      c.restore();
    }
    const areaH = OUT.h - y - topM, n = Math.max(1, items.length);
    const rowH = Math.min(areaH / n, OUT.h * 0.19), y0 = y + (areaH - rowH * n) / 2;
    const chip = Math.min(rowH * 0.62, S(0.1));
    items.forEach((it, i) => {
      const t0 = it.t == null ? 0.3 + i * 0.3 : it.t;
      const e = ease(prog(t, t0, t0 + 0.36)); if (e <= 0) return;
      const yy = y0 + i * rowH, x = mx - (1 - e) * S(0.03);
      c.save(); c.globalAlpha = e;
      UVK.card(c, x, yy, OUT.w - mx * 2, rowH * 0.8);
      c.fillStyle = it.color || L.accent;
      rr(c, x + S(0.018), yy + (rowH * 0.8 - chip) / 2, chip, chip, chip * 0.28); c.fill();
      c.fillStyle = L.dark ? '#111' : '#fff'; c.font = body(chip * 0.6, '700'); c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(it.n == null ? i + 1 : it.n), x + S(0.018) + chip / 2, yy + rowH * 0.4 + 1);
      c.textAlign = 'left';
      const tx = x + S(0.018) + chip + S(0.022), tw = OUT.w - mx - tx - S(0.02);
      const fp = fitSize(c, it.w, (v) => body(v, '600'), tw, rowH * 0.6, { lines: 1, size: Math.min(S(0.056), rowH * 0.46) });
      c.font = body(fp, '600'); c.fillStyle = it.fg || L.ink; c.textBaseline = 'middle';
      const one = wrapLines(c, it.w, c.font, tw);
      c.fillText(one.length > 1 ? fitTrunc(c, it.w, c.font, tw) : one[0], tx, yy + rowH * 0.4 + 1);
      c.restore();
    });
  };
  function fitTrunc(c, text, font, maxW) {
    c.save(); c.font = font;
    let s = String(text);
    while (s.length > 2 && c.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    c.restore(); return s.trimEnd() + '…';
  }
  UVK.fitTrunc = fitTrunc;

  // ---- numbered process / steps
  UVK.steps = function (c, t, o = {}) {
    UVK.bg(c, t);
    const items = o.items || [];
    let y = topM + OUT.h * 0.015;
    if (o.title) {
      const tp = fitSize(c, o.title, head, OUT.w - mx * 2, OUT.h * 0.17, { lines: 2, size: S(isPortrait ? 0.085 : 0.095) });
      c.save(); c.font = head(tp); c.fillStyle = o.titleColor || L.ink;
      const e = ease(prog(t, 0.08, 0.45)); c.globalAlpha = e;
      const lines = wrapLines(c, o.title, head(tp), OUT.w - mx * 2);
      drawLines(c, lines, mx, y + tp, tp * 1.1);
      y += lines.length * tp * 1.1 + S(0.04);
      c.restore();
    }
    const n = Math.max(1, items.length);
    const horiz = !isPortrait && !isSquare && (o.horizontal == null || o.horizontal);
    if (horiz) {
      const areaH = OUT.h - y - topM * 1.3;
      const gap = S(0.03), cw = (OUT.w - mx * 2 - gap * (n - 1)) / n;
      const ch = Math.min(areaH, S(0.42)), yy = y + (areaH - ch) / 2;
      items.forEach((it, i) => {
        const t0 = it.t == null ? 0.25 + i * 0.35 : it.t;
        const e = ease(prog(t, t0, t0 + 0.4)); if (e <= 0) return;
        const x = mx + i * (cw + gap);
        c.save(); c.globalAlpha = e; c.translate(0, (1 - e) * S(0.03));
        UVK.card(c, x, yy, cw, ch);
        const b = Math.min(cw * 0.17, S(0.075));
        c.fillStyle = L.accent; rr(c, x + S(0.022), yy + S(0.022), b, b, b * 0.3); c.fill();
        c.fillStyle = L.dark ? '#111' : '#fff'; c.font = body(b * 0.52, '700'); c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(String(i + 1), x + S(0.022) + b / 2, yy + S(0.022) + b / 2 + 1); c.textAlign = 'left';
        const tx = x + S(0.022), tw = cw - S(0.044);
        const fp = fitSize(c, it.w, (v) => body(v, '600'), tw, ch - b - S(0.07), { lines: 4, size: Math.min(S(0.055), cw * 0.14) });
        c.font = body(fp, '600'); c.fillStyle = L.ink;
        drawLines(c, wrapLines(c, it.w, c.font, tw), tx, yy + b + S(0.075), fp * 1.16, 'left');
        c.restore();
        if (i < n - 1) {
          c.save(); c.strokeStyle = L.accent; c.lineWidth = Math.max(4, S(0.006)); c.lineCap = 'round'; c.lineJoin = 'round';
          const ax = x + cw + gap / 2, ay = yy + ch / 2, aw = Math.max(26, gap * 0.62);
          c.beginPath(); c.moveTo(ax - aw * 0.55, ay); c.lineTo(ax + aw * 0.35, ay); c.stroke();
          c.beginPath(); c.moveTo(ax + aw * 0.02, ay - aw * 0.36); c.lineTo(ax + aw * 0.46, ay); c.lineTo(ax + aw * 0.02, ay + aw * 0.36); c.stroke();
          c.restore();
        }
      });
    } else {
      // spread the steps down the full column: even rhythm, no dead space at the bottom
      const areaH = OUT.h - y - topM;
      const rowH = Math.min(areaH / n, OUT.h * 0.3), y0 = y + (areaH - rowH * n) / 2;
      const r = Math.min(rowH * 0.26, S(0.055));
      items.forEach((it, i) => {
        const t0 = it.t == null ? 0.25 + i * 0.35 : it.t;
        const e = ease(prog(t, t0, t0 + 0.4)); if (e <= 0) return;
        const yy = y0 + i * rowH, cyi = yy + Math.min(rowH * 0.5, r * 1.6);
        c.save(); c.globalAlpha = e;
        if (i < n - 1) { c.strokeStyle = L.line; c.lineWidth = Math.max(2, S(0.004)); c.beginPath(); c.moveTo(mx + r, cyi + r); c.lineTo(mx + r, yy + rowH + Math.min(rowH * 0.5, r * 1.6) - r); c.stroke(); }
        c.fillStyle = L.accent; c.beginPath(); c.arc(mx + r, cyi, r, 0, 7); c.fill();
        c.fillStyle = L.dark ? '#111' : '#fff'; c.font = body(r * 0.85, '700'); c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(String(i + 1), mx + r, cyi + 1); c.textAlign = 'left';
        const tx = mx + r * 2 + S(0.02), tw = OUT.w - mx - tx;
        const fp = fitSize(c, it.w, (v) => body(v, '600'), tw, rowH * 0.52, { lines: 2, size: Math.min(S(0.05), rowH * 0.28) });
        c.font = body(fp, '600'); c.fillStyle = L.ink;
        drawLines(c, wrapLines(c, it.w, c.font, tw), tx, cyi - fp * 0.55, fp * 1.14);
        c.restore();
      });
    }
  };

  // ---- stat counter
  UVK.stat = function (c, t, o = {}) {
    UVK.bg(c, t);
    const t0 = o.t0 == null ? 0.12 : o.t0;
    const e = ease(prog(t, t0, t0 + 0.45)); if (e <= 0) return;
    const cx = OUT.w / 2, cy = OUT.h * (o.sub ? 0.46 : 0.5);
    let labelH = 0;
    let lp = 0, labelLines = [];
    if (o.label) {
      lp = fitSize(c, o.label, (v) => body(v, '600'), OUT.w - mx * 2, OUT.h * 0.13, { lines: 2, size: S(0.045) });
      c.save(); c.font = body(lp, '600');
      labelLines = wrapLines(c, o.label, c.font, OUT.w - mx * 2);
      c.restore();
      labelH = labelLines.length * lp * 1.18 + S(0.03);
    }
    const v = (o.value || 0) * ease(prog(t, o.c0 == null ? 0.25 : o.c0, o.c1 == null ? 1.5 : o.c1));
    const str = (o.prefix || '') + fmtNum(v, o.decimals) + (o.suffix || '');
    const px = fitSize(c, str, head, OUT.w - mx * 2, OUT.h * 0.3, { lines: 1, size: S(0.28) });
    const numTop = cy - labelH - px * 0.5;
    if (o.label) {
      c.save(); c.globalAlpha = e; c.font = body(lp, '600'); c.fillStyle = L.sub; c.textAlign = 'center';
      labelLines.forEach((s, i) => c.fillText(s, cx, numTop - S(0.02) - (labelLines.length - 1 - i) * lp * 1.18));
      c.restore();
    }
    c.save(); c.globalAlpha = Math.min(1, e * 1.5);
    c.font = head(px); c.fillStyle = o.color || L.accent; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(str, cx, cy);
    c.restore();
    if (o.sub) {
      const sp = fitSize(c, o.sub, (v2) => body(v2, '600'), OUT.w - mx * 2, OUT.h * 0.16, { lines: 3, size: S(0.042) });
      const se = ease(prog(t, (o.c1 == null ? 1.5 : o.c1), (o.c1 == null ? 1.5 : o.c1) + 0.4));
      c.save(); c.globalAlpha = se; c.font = body(sp, '600'); c.fillStyle = L.ink;
      const lines = wrapLines(c, o.sub, c.font, OUT.w - mx * 2);
      c.textAlign = 'center';
      lines.forEach((s, i) => c.fillText(s, cx, cy + S(0.14) + i * sp * 1.2));
      c.restore();
    }
  };
  function fmtNum(v, dec) {
    const d = dec == null ? (Math.abs(v) >= 10 || Math.abs(v - Math.round(v)) < 0.005 ? 0 : 1) : dec;
    const s = v.toFixed(d), [i0, f0] = s.split('.');
    return i0.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f0 ? '.' + f0 : '');
  }
  UVK.fmtNum = fmtNum;

  // ---- comparison
  UVK.compare = function (c, t, o = {}) {
    UVK.bg(c, t);
    const t0 = o.t0 == null ? 0.12 : o.t0, t1 = o.t1 == null ? t0 + 0.6 : o.t1;
    const vt = o.verdict ? o.verdict : null;
    const two = !isPortrait && !isSquare;
    const gap = S(0.03);
    const y = topM + OUT.h * 0.03;
    const cw = two ? (OUT.w - mx * 2 - gap) / 2 : OUT.w - mx * 2;
    const ch = two ? Math.min(OUT.h - y - topM - (vt ? OUT.h * 0.14 : 0), OUT.h * 0.55)
      : Math.min((OUT.h - y - topM - (vt ? OUT.h * 0.13 : 0) - gap) / 2, OUT.h * 0.33);
    const draw = (item, x, yy, e, acc) => {
      if (!item || e <= 0) return;
      c.save(); c.globalAlpha = e; c.translate((1 - e) * (two ? -S(0.03) : 0), (1 - e) * S(0.02));
      UVK.card(c, x, yy, cw, ch, { fill: acc ? (L.dark ? hexA(L.accent, 0.14) : L.tint) : L.card });
      const hp = Math.min(S(0.042), ch * 0.14);
      c.font = body(hp, '700'); c.fillStyle = acc ? L.accent : L.sub;
      c.fillText(item.head || '', x + S(0.022), yy + hp * 1.75);
      if (!two) { c.save(); c.globalAlpha *= 0.9; c.textAlign = 'center'; c.font = head(hp * 1.2); c.fillStyle = L.accent; c.fillText('↓', OUT.w / 2, yy + ch + gap * 0.85); c.restore(); }
      const bp = fitSize(c, item.text || '', (v) => body(v, '600'), cw - S(0.044), ch - hp * 2.6, { lines: 6, size: Math.min(S(0.038), cw * 0.08) });
      c.font = body(bp, '600'); c.fillStyle = acc ? L.ink : L.sub;
      drawLines(c, wrapLines(c, item.text || '', c.font, cw - S(0.044)), x + S(0.022), yy + hp * 2.9, bp * 1.22);
      c.restore();
    };
    draw(o.a, mx, y, ease(prog(t, t0, t0 + 0.4)), false);
    if (two) draw(o.b, mx + cw + gap, y, ease(prog(t, t1, t1 + 0.4)), true);
    else draw(o.b, mx, y + ch + gap, ease(prog(t, t1, t1 + 0.4)), true);
    if (vt) {
      const ve = ease(prog(t, t1 + 0.45, t1 + 0.85));
      if (ve > 0) {
        const vp = fitSize(c, vt, head, OUT.w - mx * 2, OUT.h * 0.13, { lines: 2, size: S(0.055) });
        c.save(); c.globalAlpha = ve; c.font = head(vp); c.fillStyle = L.accent; c.textAlign = 'center';
        const vy = two ? y + ch + S(0.09) : y + ch * 2 + gap + S(0.08);
        const lines = wrapLines(c, vt, c.font, OUT.w - mx * 2);
        lines.forEach((s, i) => c.fillText(s, OUT.w / 2, vy + vp + i * vp * 1.1));
        c.restore();
      }
    }
  };

  // ---- quote
  UVK.quote = function (c, t, o = {}) {
    UVK.bg(c, t);
    const e = ease(prog(t, o.t0 == null ? 0.12 : o.t0, (o.t0 == null ? 0.12 : o.t0) + 0.45)); if (e <= 0) return;
    c.save(); c.globalAlpha = e * 0.9; c.fillStyle = L.accent;
    const qw = S(0.075), qh = S(0.15), qx = mx, qy = topM * 0.45;
    const qmark = (x) => {
      c.beginPath(); c.moveTo(x, qy + qh); c.lineTo(x, qy + qh * 0.42);
      c.quadraticCurveTo(x, qy, x + qw * 0.6, qy - qh * 0.06);
      c.lineTo(x + qw * 0.6, qy + qh * 0.3);
      c.quadraticCurveTo(x + qw * 0.28, qy + qh * 0.34, x + qw * 0.3, qy + qh);
      c.closePath(); c.fill();
    };
    qmark(qx); qmark(qx + qw * 0.85);
    c.restore();
    const px = fitSize(c, o.quote || '', head, OUT.w - mx * 2, OUT.h * (o.author ? 0.48 : 0.6), { lines: 6, size: S(0.075) });
    c.save(); c.globalAlpha = e; c.font = head(px); c.fillStyle = L.ink; c.textAlign = 'center';
    const lines = wrapLines(c, o.quote || '', c.font, OUT.w - mx * 2);
    const blockH = lines.length * px * 1.18;
    lines.forEach((s, i) => c.fillText(s, OUT.w / 2, OUT.h / 2 - blockH / 2 + px + i * px * 1.18));
    c.restore();
    if (o.author) {
      const ea = ease(prog(t, (o.t0 == null ? 0.12 : o.t0) + 0.5, (o.t0 == null ? 0.12 : o.t0) + 0.9));
      c.save(); c.globalAlpha = ea; c.font = body(S(0.04), '600'); c.fillStyle = L.sub; c.textAlign = 'center';
      c.fillText('— ' + o.author, OUT.w / 2, OUT.h - topM * 1.4);
      c.restore();
    }
  };

  // ---- end card
  UVK.end = function (c, t, o = {}) {
    UVK.bg(c, t);
    const e = ease(prog(t, 0.08, 0.5)); if (e <= 0) return;
    const px = fitSize(c, o.title || '', head, OUT.w - mx * 2, OUT.h * 0.32, { lines: 3, size: S(0.1) });
    c.save(); c.globalAlpha = e; c.font = head(px); c.fillStyle = L.ink; c.textAlign = 'center';
    const lines = wrapLines(c, o.title || '', c.font, OUT.w - mx * 2);
    const blockH = lines.length * px * 1.12;
    lines.forEach((s, i) => c.fillText(s, OUT.w / 2, OUT.h * 0.44 - blockH / 2 + px + i * px * 1.12));
    if (o.sub) {
      const es = ease(prog(t, 0.4, 0.85));
      const sp = Math.min(S(0.042), px * 0.4);
      c.globalAlpha = es; c.font = body(sp, '600'); c.fillStyle = L.accent;
      const sl = wrapLines(c, o.sub, c.font, OUT.w - mx * 3);
      sl.forEach((s, i) => c.fillText(s, OUT.w / 2, OUT.h * 0.44 + blockH / 2 + S(0.05) + i * sp * 1.2));
    }
    c.restore();
  };

  // ---- sound helper on the style's own kit
  UVK.score = function (k, cues) {
    for (const cu of cues || []) {
      const [t, name, o] = cu;
      try { if (k && typeof k.play === 'function' && name in { whoosh: 1, slam: 1, pop: 1, click: 1, tick: 1, keys: 1, marker: 1, strike: 1, stamp: 1, boom: 1, send: 1, riser: 1, glitch: 1, tapeStop: 1 } || true) k.play(name, t, Object.assign({ gain: 0.8 }, o || {})); } catch (e) { }
    }
  };

  window.UVK = UVK;
  window.UV_READY = true;
})();
