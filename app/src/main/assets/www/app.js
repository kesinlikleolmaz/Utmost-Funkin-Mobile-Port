'use strict';
/* SC Studio – UI part 1: state, history, dialogs, stage editor, timeline, properties */
const { M, ID, IDC } = SC;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;
const DEG = 180 / Math.PI;

const S = {
  doc: null, names: { main: '', tex: '' }, cur: null, frame: 0, playing: false, sel: -1,
  view: { x: 40, y: 40, z: 1 }, tool: 'select', allFrames: false, onion: false, grid: true, lock: true,
  hidden: new Set(), live: null, hits: [], ver: 0, dirty: false, clipboard: null, libSel: null,
  atlas: { i: 0, v: { x: 10, y: 10, z: 1 }, uv: false }, tab: 'timeline',
};

/* ───── small UI helpers ───── */
let toastT;
function toast(m, ms) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2800); }
async function busy(msg, fn) {
  $('#busyMsg').textContent = msg; $('#busy').classList.add('open');
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 40)));
  try { return await fn(); } finally { $('#busy').classList.remove('open'); }
}
function fieldHtml(f) {
  if (f.type === 'checkbox') return `<label class="f" style="grid-column:1/-1;flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="d_${f.id}" ${f.value ? 'checked' : ''}> <span style="font-size:13px;color:var(--tx)">${esc(f.label)}</span></label>`;
  if (f.type === 'select') return `<label class="f" ${f.wide ? 'style="grid-column:1/-1"' : ''}>${esc(f.label)}<select id="d_${f.id}">${f.options.map((o) => `<option value="${esc(o[0])}" ${String(o[0]) === String(f.value) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  return `<label class="f" ${f.wide ? 'style="grid-column:1/-1"' : ''}>${esc(f.label)}<input id="d_${f.id}" type="${f.type || 'text'}" value="${esc(f.value)}" ${f.step ? `step="${f.step}"` : ''} ${f.min !== undefined ? `min="${f.min}"` : ''} inputmode="${f.type === 'number' ? 'decimal' : 'text'}"></label>`;
}
function dlg({ title, text, fields = [], ok = 'OK', cancel = 'Cancel', danger }) {
  return new Promise((res) => {
    const d = $('#dlg'), b = $('#dlgBody');
    b.innerHTML = `<h3>${esc(title)}</h3>${text ? `<div class="note">${text}</div>` : ''}${fields.length ? `<div class="grid2">${fields.map(fieldHtml).join('')}</div>` : ''}<div class="btns end">${cancel ? `<button data-r="0">${esc(cancel)}</button>` : ''}<button class="${danger ? 'warn' : 'accent'}" data-r="1">${esc(ok)}</button></div>`;
    d.classList.add('open');
    const done = (v) => { d.classList.remove('open'); d.onclick = null; b.onclick = null; res(v); };
    b.onclick = (e) => {
      const r = e.target.closest('[data-r]'); if (!r) return;
      if (r.dataset.r === '0') return done(null);
      const out = {};
      fields.forEach((f) => { const el = $('#d_' + f.id); out[f.id] = f.type === 'checkbox' ? el.checked : f.type === 'number' ? parseFloat(el.value) : el.value; });
      done(out);
    };
    d.onclick = (e) => { if (e.target === d) done(null); };
    const first = $('#dlgBody input,#dlgBody select'); if (first && fields[0] && fields[0].type !== 'select') setTimeout(() => first.focus(), 50);
  });
}
function sheet(title, items) { // items: [label, sub, fn]
  const s = $('#sheet'), b = $('#sheetBody');
  b.innerHTML = `<h3>${esc(title)}</h3><div class="menu">${items.map((it, i) => it ? `<button data-i="${i}">${esc(it[0])}${it[1] ? `<small>${esc(it[1])}</small>` : ''}</button>` : '<hr style="border:0;border-top:1px solid #0005;margin:6px 0">').join('')}</div>`;
  s.classList.add('open');
  s.onclick = (e) => {
    if (e.target === s) return s.classList.remove('open');
    const bt = e.target.closest('button[data-i]'); if (!bt) return;
    s.classList.remove('open'); setTimeout(() => items[bt.dataset.i][2](), 30);
  };
}

/* ───── undo / redo ───── */
const H = {
  u: [], r: [],
  snap(t) {
    if (t.kind === 'doc') return { exports: t.exports.map((e) => ({ ...e })), shapes: t.shapes.slice(), movieClips: t.movieClips.slice(), textFields: t.textFields.slice(), textures: t.textures.slice() };
    if (t.kind === 'tex') return { ...t };
    return structuredClone(t);
  },
  restore(t, s) {
    if (t.kind === 'doc') { Object.assign(t, { exports: s.exports.map((e) => ({ ...e })), shapes: s.shapes.slice(), movieClips: s.movieClips.slice(), textFields: s.textFields.slice(), textures: s.textures.slice() }); t._idk = null; return; }
    for (const k of Object.keys(t)) delete t[k];
    Object.assign(t, t.kind === 'tex' || s.kind === 'tex' ? { ...s } : structuredClone(s));
  },
  begin(ts) { return { ts, before: ts.map((t) => this.snap(t)) }; },
  commit(tok, label) {
    const after = tok.ts.map((t) => this.snap(t));
    this.u.push({ label, ts: tok.ts, before: tok.before, after }); if (this.u.length > 80) this.u.shift();
    this.r.length = 0; S.dirty = true; S.ver++; if (S.doc) S.doc._idk = null;
  },
  do(label, ts, fn) {
    const tok = this.begin(ts);
    try { const rv = fn(); this.commit(tok, label); refresh(); return rv; }
    catch (e) { tok.ts.forEach((t, i) => this.restore(t, tok.before[i])); toast(e.message); refresh(); }
  },
  undo() { const e = this.u.pop(); if (!e) return toast('Nothing to undo'); e.ts.forEach((t, i) => this.restore(t, e.before[i])); this.r.push(e); this.after('Undo: ' + e.label); },
  redo() { const e = this.r.pop(); if (!e) return toast('Nothing to redo'); e.ts.forEach((t, i) => this.restore(t, e.after[i])); this.u.push(e); this.after('Redo: ' + e.label); },
  after(m) {
    const d = S.doc; d._idk = null; S.ver++; S.dirty = true;
    if (S.cur && !(d.movieClips.includes(S.cur) || d.shapes.includes(S.cur))) openSym(d.movieClips[0] || d.shapes[0] || null);
    if (S.cur && S.cur.kind === 'mc') { S.frame = clamp(S.frame, 0, Math.max(0, S.cur.frames.length - 1)); if (S.sel >= S.cur.children.length) S.sel = -1; }
    toast(m); refresh();
  },
  clear() { this.u = []; this.r = []; },
};

/* ───── navigation / opening symbols ───── */
function label(o) {
  if (!o) return '';
  const n = SC.nameOf(S.doc, o.id); const t = o.kind === 'mc' ? 'Clip' : o.kind === 'shape' ? 'Sprite' : 'Text';
  return `${t} ${o.id}${n ? ' · ' + n : ''}`;
}
function openSym(o, keep) {
  S.cur = o; S.sel = -1; S.frame = 0; S.live = null; S.playing = false; S.hidden.clear();
  if (o) S.libSel = o.id;
  if (!keep) fitView();
  if (o && o.kind === 'shape') { const t = o.parts.find((p) => p.xy); if (t) S.atlas.i = clamp(t.tex, 0, Math.max(0, S.doc.textures.length - 1)); }
  refresh();
}
function setDoc(doc, names) {
  S.doc = doc; S.names = names || S.names; S.dirty = false; H.clear(); S.hidden.clear();
  const first = doc.exports.map((e) => SC.byId(doc, e.id)).find((o) => o && o.kind === 'mc' && !o.raw) || doc.movieClips.find((m) => !m.raw) || doc.shapes[0] || null;
  S.atlas.i = 0; S.ver++;
  openSym(first);
  fitAtlas();
}
function curEls() { return S.cur && S.cur.kind === 'mc' ? (S.cur.frames[S.frame] || { els: [] }).els : []; }
function selEl() { return curEls().find((e) => e[0] === S.sel) || null; }

/* ───── stage view ───── */
const stage = $('#stage'), sctx = stage.getContext('2d'), atlasCv = $('#atlas'), actx = atlasCv.getContext('2d');
let dpr = 1, rq = false;
function resize() {
  dpr = window.devicePixelRatio || 1;
  [[stage, $('#stageWrap')], [atlasCv, $('#atlasWrap')]].forEach(([c, w]) => { const W = Math.max(10, w.clientWidth), Hh = Math.max(10, w.clientHeight); c.width = Math.round(W * dpr); c.height = Math.round(Hh * dpr); });
  requestRender();
}
new ResizeObserver(resize).observe($('#stageWrap')); new ResizeObserver(resize).observe($('#atlasWrap'));
window.addEventListener('resize', () => setTimeout(resize, 50));
function requestRender() { if (!rq) { rq = true; requestAnimationFrame(() => { rq = false; render(); renderAtlas(); }); } }
const toStage = (px, py) => [(px - S.view.x) / S.view.z, (py - S.view.y) / S.view.z];
function symBox(o) {
  const doc = S.doc; let acc = [1e9, 1e9, -1e9, -1e9];
  if (o.kind === 'mc' && !o.raw) { const n = Math.min(o.frames.length, 120); for (let f = 0; f < n; f++) acc = Rn.bbox(doc, o.id, ID, Math.floor(f * o.frames.length / n), 0, acc); }
  else acc = Rn.bbox(doc, o.id, ID, 0, 0, acc);
  return acc;
}
function fitView() {
  const wrap = $('#stageWrap'), W = wrap.clientWidth || 300, Hh = wrap.clientHeight || 200;
  S.view = { x: W / 2, y: Hh / 2, z: 1 };
  if (!S.cur) return;
  const b = symBox(S.cur); if (!Rn.valid(b)) return;
  const w = Math.max(20, b[2] - b[0]), h = Math.max(20, b[3] - b[1]), z = clamp(Math.min((W - 90) / w, (Hh - 40) / h), 0.02, 12);
  S.view = { z, x: W / 2 - (b[0] + w / 2) * z + 18, y: Hh / 2 - (b[1] + h / 2) * z };
}
function zoomAt(px, py, k) {
  const z0 = S.view.z, z1 = clamp(z0 * k, 0.02, 60), q = toStage(px, py);
  S.view.z = z1; S.view.x = px - q[0] * z1; S.view.y = py - q[1] * z1; requestRender();
}

/* handle geometry */
function handlesOf(h) {
  const lb = h.lb, x0 = lb[0], y0 = lb[1], x1 = lb[2], y1 = lb[3], mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const defs = [['tl', x0, y0, 1, 1], ['tm', mx, y0, 0, 1], ['tr', x1, y0, 1, 1], ['mr', x1, my, 1, 0], ['br', x1, y1, 1, 1], ['bm', mx, y1, 0, 1], ['bl', x0, y1, 1, 1], ['ml', x0, my, 1, 0]];
  const out = defs.map(([n, lx, ly, ax, ay]) => { const q = M.pt(h.cm, lx, ly); return { n, lx, ly, ax, ay, sx: S.view.x + q[0] * S.view.z, sy: S.view.y + q[1] * S.view.z, ancx: x0 + x1 - lx, ancy: y0 + y1 - ly }; });
  const tm = out[1], c = M.pt(h.cm, mx, my), cx = S.view.x + c[0] * S.view.z, cy = S.view.y + c[1] * S.view.z;
  let dx = tm.sx - cx, dy = tm.sy - cy; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  out.push({ n: 'rot', sx: tm.sx + dx * 30, sy: tm.sy + dy * 30, lx: mx, ly: my });
  return out;
}

/* ───── stage rendering ───── */
function render() {
  const W = stage.width, Hh = stage.height; sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, W, Hh);
  const doc = S.doc; S.hits = [];
  if (!doc || !S.cur) { sctx.fillStyle = '#9db6ee'; sctx.font = `${14 * dpr}px sans-serif`; sctx.textAlign = 'center'; sctx.fillText('Open a .sc file from ☰ or load the demo', W / 2, Hh / 2); return; }
  const v = S.view;
  if (S.grid) drawGrid();
  sctx.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
  const o = S.cur;
  if (o.kind === 'mc') renderClip(o); else if (o.kind === 'shape') Rn.drawShape(sctx, doc, o, ID, IDC, 1);
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // origin cross
  sctx.strokeStyle = '#ff9d2e88'; sctx.lineWidth = 1; sctx.beginPath(); sctx.moveTo(v.x - 8, v.y); sctx.lineTo(v.x + 8, v.y); sctx.moveTo(v.x, v.y - 8); sctx.lineTo(v.x, v.y + 8); sctx.stroke();
  if (o.kind === 'mc') drawSelection(); else if (o.kind === 'shape') drawShapeHandles(o);
  $('#stageInfo').textContent = `${label(o)}${o.kind === 'mc' ? ` · frame ${S.frame + 1}/${o.frames.length} · ${o.fps} fps` : ''} · ${Math.round(v.z * 100)}%`;
}
function drawGrid() {
  const v = S.view, W = stage.width / dpr, Hh = stage.height / dpr; sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  let step = 50; while (step * v.z < 14) step *= 2; while (step * v.z > 120) step /= 2;
  sctx.strokeStyle = '#ffffff10'; sctx.lineWidth = 1; sctx.beginPath();
  for (let x = ((v.x % (step * v.z)) + step * v.z) % (step * v.z); x < W; x += step * v.z) { sctx.moveTo(Math.round(x) + .5, 0); sctx.lineTo(Math.round(x) + .5, Hh); }
  for (let y = ((v.y % (step * v.z)) + step * v.z) % (step * v.z); y < Hh; y += step * v.z) { sctx.moveTo(0, Math.round(y) + .5); sctx.lineTo(W, Math.round(y) + .5); }
  sctx.stroke();
}
function renderClip(mc) {
  const doc = S.doc, f = S.frame;
  if (mc.raw) { sctx.setTransform(dpr, 0, 0, dpr, 0, 0); sctx.fillStyle = '#9db6ee'; sctx.textAlign = 'center'; sctx.font = '14px sans-serif'; sctx.fillText('This clip uses an unsupported timeline format (read-only).', stage.width / dpr / 2, 60); return; }
  if (S.onion && mc.frames.length > 1) {
    if (f > 0) Rn.drawClip(sctx, doc, mc, ID, IDC, f - 1, 0, .28, null);
    if (f < mc.frames.length - 1) Rn.drawClip(sctx, doc, mc, ID, IDC, f + 1, 0, .18, null);
  }
  const ov = { skip: (m, e, d) => d === 0 && S.hidden.has(e[0]), mat: (m, e, i, d) => (d === 0 && S.live && S.live.i === i ? S.live.mat : null) };
  Rn.drawClip(sctx, doc, mc, ID, IDC, f, 0, 1, ov);
  const fr = mc.frames[f]; if (!fr) return;
  fr.els.forEach((e, i) => {
    const ch = mc.children[e[0]]; if (!ch || S.hidden.has(e[0])) return;
    const lb = Rn.bbox(doc, ch.id, ID, f, 1); if (!Rn.valid(lb)) return;
    const cm = S.live && S.live.i === i ? S.live.mat : SC.getMat(doc, e[1]);
    S.hits.push({ i, ci: e[0], cm, lb, poly: [M.pt(cm, lb[0], lb[1]), M.pt(cm, lb[2], lb[1]), M.pt(cm, lb[2], lb[3]), M.pt(cm, lb[0], lb[3])] });
  });
}
function drawSelection() {
  const v = S.view; sctx.lineWidth = 1;
  S.hits.forEach((h) => {
    const sel = h.ci === S.sel;
    sctx.strokeStyle = sel ? '#ffd21f' : '#ffffff22'; sctx.lineWidth = sel ? 2 : 1; sctx.beginPath();
    h.poly.forEach((q, k) => { const x = v.x + q[0] * v.z, y = v.y + q[1] * v.z; k ? sctx.lineTo(x, y) : sctx.moveTo(x, y); }); sctx.closePath(); sctx.stroke();
    if (sel) {
      const hs = handlesOf(h), rot = hs[8], tm = hs[1];
      sctx.strokeStyle = '#ffd21f'; sctx.beginPath(); sctx.moveTo(tm.sx, tm.sy); sctx.lineTo(rot.sx, rot.sy); sctx.stroke();
      hs.forEach((p) => { sctx.beginPath(); sctx.arc(p.sx, p.sy, p.n === 'rot' ? 9 : 7, 0, 7); sctx.fillStyle = p.n === 'rot' ? '#ff9d2e' : '#fff'; sctx.fill(); sctx.strokeStyle = '#000'; sctx.lineWidth = 1; sctx.stroke(); });
    }
  });
}
function drawShapeHandles(shape) {
  const v = S.view;
  shape.parts.forEach((p) => {
    if (!p.xy) return;
    sctx.strokeStyle = '#ffd21f'; sctx.lineWidth = 1.5; sctx.beginPath();
    p.xy.forEach((q, k) => { const x = v.x + q[0] * v.z, y = v.y + q[1] * v.z; k ? sctx.lineTo(x, y) : sctx.moveTo(x, y); }); sctx.closePath(); sctx.stroke();
    p.xy.forEach((q, k) => { sctx.beginPath(); sctx.arc(v.x + q[0] * v.z, v.y + q[1] * v.z, 7, 0, 7); sctx.fillStyle = '#fff'; sctx.fill(); sctx.strokeStyle = '#000'; sctx.stroke(); sctx.fillStyle = '#000'; sctx.font = '9px sans-serif'; sctx.textAlign = 'center'; sctx.fillText(k, v.x + q[0] * v.z, v.y + q[1] * v.z + 3); });
  });
}

/* ───── stage interaction ───── */
const ptrs = new Map(); let drag = null, pinch = null;
function pt(e) { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
const inPoly = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { if ((poly[i][1] > y) !== (poly[j][1] > y) && x < (poly[j][0] - poly[i][0]) * (y - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c; } return c; };
stage.addEventListener('pointerdown', (e) => {
  stage.setPointerCapture(e.pointerId); const p = pt(e); ptrs.set(e.pointerId, p);
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, v: { ...S.view }, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; drag = null; S.live = null; return; }
  if (ptrs.size > 2 || !S.doc || !S.cur) return;
  stageDown(p, e);
});
stage.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return; const p = pt(e); ptrs.set(e.pointerId, p);
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], k = d / pinch.d, z = clamp(pinch.v.z * k, 0.02, 60);
    const sx = (pinch.c[0] - pinch.v.x) / pinch.v.z, sy = (pinch.c[1] - pinch.v.y) / pinch.v.z;
    S.view = { z, x: c[0] - sx * z, y: c[1] - sy * z }; requestRender(); return;
  }
  if (drag) stageMove(p, e);
});
const endPtr = (e) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (drag && ptrs.size === 0) stageUp(); };
stage.addEventListener('pointerup', endPtr); stage.addEventListener('pointercancel', endPtr);
stage.addEventListener('wheel', (e) => { e.preventDefault(); const p = pt(e); zoomAt(p[0], p[1], e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
function stageDown(p, e) {
  const o = S.cur;
  if (S.tool === 'hand') { drag = { t: 'pan', p0: p, v0: { ...S.view } }; return; }
  if (o.kind === 'shape') {
    for (const part of o.parts) if (part.xy) for (let k = 0; k < part.xy.length; k++) {
      const sx = S.view.x + part.xy[k][0] * S.view.z, sy = S.view.y + part.xy[k][1] * S.view.z;
      if (Math.hypot(sx - p[0], sy - p[1]) < 18) { drag = { t: 'vtx', part, k, tok: H.begin([o]), moved: false }; return; }
    }
    drag = { t: 'pan', p0: p, v0: { ...S.view } }; return;
  }
  if (o.kind !== 'mc' || o.raw) { drag = { t: 'pan', p0: p, v0: { ...S.view } }; return; }
  const selHit = S.hits.find((h) => h.ci === S.sel);
  if (selHit) {
    const hs = handlesOf(selHit);
    const hh = hs.find((q) => Math.hypot(q.sx - p[0], q.sy - p[1]) < 18);
    if (hh) {
      const q0 = toStage(p[0], p[1]);
      drag = { t: hh.n === 'rot' ? 'rot' : 'scale', h: hh, hit: selHit, cm0: selHit.cm.slice(), q0, c0: M.pt(selHit.cm, (selHit.lb[0] + selHit.lb[2]) / 2, (selHit.lb[1] + selHit.lb[3]) / 2) };
      return;
    }
  }
  const q = toStage(p[0], p[1]);
  for (let k = S.hits.length - 1; k >= 0; k--) {
    const h = S.hits[k];
    if (inPoly(h.poly, q[0], q[1])) {
      const changed = S.sel !== h.ci; S.sel = h.ci;
      drag = { t: 'move', hit: h, cm0: h.cm.slice(), q0: q, p0: p, moved: false };
      if (changed) { refresh('tpr'); }
      return;
    }
  }
  if (S.sel !== -1) { S.sel = -1; refresh('tpr'); }
  drag = { t: 'pan', p0: p, v0: { ...S.view } };
}
function stageMove(p, e) {
  const d = drag, q = toStage(p[0], p[1]);
  if (d.t === 'pan') { S.view.x = d.v0.x + p[0] - d.p0[0]; S.view.y = d.v0.y + p[1] - d.p0[1]; requestRender(); return; }
  if (d.t === 'vtx') { d.part.xy[d.k] = [Math.round(q[0] * 20) / 20, Math.round(q[1] * 20) / 20]; d.moved = true; requestRender(); return; }
  if (d.t === 'move') {
    if (!d.moved && Math.hypot(p[0] - d.p0[0], p[1] - d.p0[1]) < 5) return; d.moved = true;
    const m = d.cm0.slice(); m[4] += q[0] - d.q0[0]; m[5] += q[1] - d.q0[1];
    S.live = { i: d.hit.i, mat: m }; requestRender(); return;
  }
  if (d.t === 'rot') {
    const c = d.c0, a = Math.atan2(q[1] - c[1], q[0] - c[0]) - Math.atan2(d.q0[1] - c[1], d.q0[0] - c[0]);
    let ang = a; if (e.shiftKey) ang = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
    const cs = Math.cos(ang), sn = Math.sin(ang), R = [cs, sn, -sn, cs, c[0] - cs * c[0] + sn * c[1], c[1] - sn * c[0] - cs * c[1]];
    S.live = { i: d.hit.i, mat: M.mul(R, d.cm0) }; requestRender(); return;
  }
  if (d.t === 'scale') {
    const h = d.h, inv = M.inv(d.cm0), ql = M.pt(inv, q[0], q[1]);
    const hx = h.lx - h.ancx, hy = h.ly - h.ancy; let kx = 1, ky = 1;
    if (h.ax && Math.abs(hx) > 1e-6) kx = (ql[0] - h.ancx) / hx;
    if (h.ay && Math.abs(hy) > 1e-6) ky = (ql[1] - h.ancy) / hy;
    if (h.ax && h.ay && (S.lock !== e.shiftKey)) { const k = ((ql[0] - h.ancx) * hx + (ql[1] - h.ancy) * hy) / (hx * hx + hy * hy); kx = ky = k; }
    if (Math.abs(kx) < 0.01) kx = 0.01 * Math.sign(kx || 1); if (Math.abs(ky) < 0.01) ky = 0.01 * Math.sign(ky || 1);
    const L = [kx, 0, 0, ky, h.ancx - kx * h.ancx, h.ancy - ky * h.ancy];
    S.live = { i: d.hit.i, mat: M.mul(d.cm0, L) }; requestRender();
  }
}
function stageUp() {
  const d = drag; drag = null; if (!d) return;
  if (d.t === 'vtx') { if (d.moved) { H.commit(d.tok, 'Move vertex'); refresh(); } return; }
  if (d.t === 'pan') return;
  commitLive(d.t === 'move' ? 'Move' : d.t === 'rot' ? 'Rotate' : 'Scale');
}
function commitLive(name) {
  const live = S.live; S.live = null; if (!live) { refresh('tpr'); return; }
  const mc = S.cur, e = mc.frames[S.frame].els[live.i], doc = S.doc, old = SC.getMat(doc, e[1]);
  H.do(name, [mc], () => {
    if (S.allFrames) { const D = M.mul(live.mat, M.inv(old)); mc.frames.forEach((fr) => fr.els.forEach((el) => { if (el[0] === e[0]) el[1] = SC.matIndex(doc, M.mul(D, SC.getMat(doc, el[1]))); })); }
    else e[1] = SC.matIndex(doc, live.mat);
  });
}

/* stage toolbar */
function setTool(t) { S.tool = t; $('#tSel').classList.toggle('on', t === 'select'); $('#tHand').classList.toggle('on', t === 'hand'); }
$('#tSel').onclick = () => setTool('select'); $('#tHand').onclick = () => setTool('hand');
$('#tFit').onclick = () => { fitView(); requestRender(); };
$('#tIn').onclick = () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.4);
$('#tOut').onclick = () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1 / 1.4);
$('#tGrid').onclick = (e) => { S.grid = !S.grid; e.currentTarget.classList.toggle('on', S.grid); requestRender(); };
$('#tOnion').onclick = (e) => { S.onion = !S.onion; e.currentTarget.classList.toggle('on', S.onion); requestRender(); };
$('#tLock').onclick = (e) => { S.lock = !S.lock; e.currentTarget.classList.toggle('on', S.lock); toast(S.lock ? 'Corner handles keep proportions' : 'Corner handles scale freely'); };
$('#tAll').onclick = (e) => { S.allFrames = !S.allFrames; e.currentTarget.classList.toggle('on', S.allFrames); toast(S.allFrames ? 'Edits apply to ALL frames of the layer' : 'Edits apply to the current frame only'); };

/* ───── playback ───── */
let pT0 = 0, pF0 = 0;
function play(on) {
  S.playing = on; $('#pPlay').textContent = on ? '⏸' : '▶';
  if (on && S.cur && S.cur.kind === 'mc' && S.cur.frames.length > 1) { pT0 = performance.now(); pF0 = S.frame; requestAnimationFrame(tick); } else S.playing = false;
  $('#pPlay').textContent = S.playing ? '⏸' : '▶';
}
function tick(ts) {
  if (!S.playing || !S.cur || S.cur.kind !== 'mc') return;
  const mc = S.cur, f = (pF0 + Math.floor((ts - pT0) / (1000 / Math.max(1, mc.fps)))) % mc.frames.length;
  if (f !== S.frame) { S.frame = f; markFrame(true); requestRender(); }
  requestAnimationFrame(tick);
}
function gotoFrame(f) { if (!S.cur || S.cur.kind !== 'mc') return; S.frame = clamp(f, 0, S.cur.frames.length - 1); S.live = null; markFrame(); requestRender(); refresh('p'); }
$('#pPlay').onclick = () => play(!S.playing);
$('#pFirst').onclick = () => { play(false); gotoFrame(0); }; $('#pLast').onclick = () => { play(false); gotoFrame(1e9); };
$('#pPrev').onclick = () => { play(false); gotoFrame(S.frame - 1); }; $('#pNext').onclick = () => { play(false); gotoFrame(S.frame + 1); };

/* ───── timeline ───── */
const tl = $('#tl');
function layerName(mc, ci) {
  const c = mc.children[ci], o = SC.byId(S.doc, c.id), n = SC.nameOf(S.doc, c.id);
  return `${ci}: ${c.name || n || (o ? (o.kind === 'mc' ? 'clip ' : o.kind === 'shape' ? 'sprite ' : 'text ') + c.id : '#' + c.id)}`;
}
function renderTimeline() {
  const mc = S.cur;
  if (!mc || mc.kind !== 'mc') { tl.innerHTML = `<tbody><tr><td style="padding:16px;width:auto">${mc ? 'Sprites have no timeline. Open a Movieclip from the Library.' : 'Open a file first (☰ menu).'}</td></tr></tbody>`; $('#frameInfo').textContent = '–'; return; }
  if (mc.raw) { tl.innerHTML = '<tbody><tr><td style="padding:16px;width:auto">Unsupported timeline type (read-only).</td></tr></tbody>'; return; }
  const nF = mc.frames.length, nL = mc.children.length, has = new Map();
  mc.frames.forEach((fr, f) => fr.els.forEach((e) => has.set(f * nL + e[0], e)));
  let h = '<thead><tr><td class="rl">Layers</td>';
  for (let f = 0; f < nF; f++) { const lb = mc.frames[f].label; h += `<td data-f="${f}" class="${lb ? 'lbl' : ''}">${lb ? '⚑' : (f + 1) % 5 === 0 || f === 0 ? f + 1 : ''}</td>`; }
  h += '</tr></thead><tbody>';
  for (let ci = 0; ci < nL; ci++) {
    h += `<tr data-c="${ci}" class="${S.hidden.has(ci) ? 'hid' : ''}"><td class="rl ${ci === S.sel ? 'sel' : ''}" data-c="${ci}">${esc(layerName(mc, ci))}</td>`;
    for (let f = 0; f < nF; f++) {
      const e = has.get(f * nL + ci); let cls = '';
      if (e) { cls = 'has'; const pe = f > 0 ? has.get((f - 1) * nL + ci) : null; if (!pe || pe[1] !== e[1] || pe[2] !== e[2]) cls += ' key'; }
      h += `<td data-f="${f}" data-c="${ci}" class="${cls}"></td>`;
    }
    h += '</tr>';
  }
  tl.innerHTML = h + '</tbody>'; markFrame();
}
function markFrame(scroll) {
  const mc = S.cur; if (!mc || mc.kind !== 'mc') return;
  $$('#tl .cur').forEach((x) => x.classList.remove('cur')); $$(`#tl [data-f="${S.frame}"]`).forEach((x) => x.classList.add('cur'));
  $$('#tl .csel').forEach((x) => x.classList.remove('csel')); if (S.sel >= 0) $$(`#tl td[data-c="${S.sel}"][data-f="${S.frame}"]`).forEach((x) => x.classList.add('csel'));
  $('#frameInfo').textContent = `${S.frame + 1} / ${mc.frames.length}${mc.frames[S.frame] && mc.frames[S.frame].label ? ' ⚑' + mc.frames[S.frame].label : ''} · ${mc.fps}fps`;
  if (scroll) { const c = $(`#tl thead td[data-f="${S.frame}"]`), box = $('#tlScroll'); if (c && (c.offsetLeft < box.scrollLeft + 100 || c.offsetLeft > box.scrollLeft + box.clientWidth - 20)) box.scrollLeft = Math.max(0, c.offsetLeft - 120); }
}
tl.addEventListener('click', (e) => {
  const td = e.target.closest('td'); if (!td || !S.cur) return; play(false);
  const c = td.dataset.c, f = td.dataset.f;
  if (td.classList.contains('rl') && c !== undefined) { S.sel = S.sel === +c ? -1 : +c; refresh('tpr'); return; }
  if (f !== undefined) { S.frame = +f; S.live = null; if (c !== undefined && td.classList.contains('has')) S.sel = +c; refresh('tpr'); }
});

/* frame / layer operations */
const cloneEls = (els) => els.map((e) => e.slice());
function needClip() { if (!S.cur || S.cur.kind !== 'mc' || S.cur.raw) { toast('Open a movieclip first'); return null; } return S.cur; }
const FR = {
  dup() { const mc = needClip(); if (!mc) return; H.do('Insert frame', [mc], () => { mc.frames.splice(S.frame + 1, 0, { label: null, els: cloneEls(mc.frames[S.frame].els) }); }); S.frame++; refresh(); },
  del() { const mc = needClip(); if (!mc) return; if (mc.frames.length < 2) return toast('A clip needs at least one frame'); H.do('Delete frame', [mc], () => mc.frames.splice(S.frame, 1)); S.frame = Math.min(S.frame, mc.frames.length - 1); refresh(); },
  clear() { const mc = needClip(); if (mc) H.do('Clear frame', [mc], () => { mc.frames[S.frame].els = []; }); },
  async hold() { const mc = needClip(); if (!mc) return; const r = await dlg({ title: 'Hold frame', text: 'Insert copies of the current frame after it.', fields: [{ id: 'n', label: 'Copies', type: 'number', value: 5, min: 1 }], ok: 'Insert' }); if (!r || !(r.n >= 1)) return; H.do('Hold frame', [mc], () => { const n = Math.min(500, r.n | 0); for (let i = 0; i < n; i++) mc.frames.splice(S.frame + 1, 0, { label: null, els: cloneEls(mc.frames[S.frame].els) }); }); },
  reverse() { const mc = needClip(); if (mc) H.do('Reverse frames', [mc], () => mc.frames.reverse()); },
  copy() { const mc = needClip(); if (!mc) return; S.clipboard = { id: mc.id, els: cloneEls(mc.frames[S.frame].els) }; toast('Frame copied'); },
  paste() { const mc = needClip(); if (!mc) return; if (!S.clipboard || S.clipboard.id !== mc.id) return toast('Copy a frame from this same clip first'); H.do('Paste frame', [mc], () => { mc.frames[S.frame].els = cloneEls(S.clipboard.els); }); },
  async label() { const mc = needClip(); if (!mc) return; const r = await dlg({ title: 'Frame label', text: `Frame ${S.frame + 1}. Leave empty to remove.`, fields: [{ id: 'l', label: 'Label', value: mc.frames[S.frame].label || '' }] }); if (r) H.do('Frame label', [mc], () => { mc.frames[S.frame].label = r.l ? r.l : null; }); },
  async fps() { const mc = needClip(); if (!mc) return; const r = await dlg({ title: 'Frame rate', fields: [{ id: 'f', label: 'Frames per second', type: 'number', value: mc.fps, min: 1 }] }); if (r && r.f >= 1) H.do('Frame rate', [mc], () => { mc.fps = clamp(Math.round(r.f), 1, 255); }); },
  async tween() {
    const mc = needClip(); if (!mc) return; const ci = S.sel; if (ci < 0) return toast('Select a layer first (tap it on the stage or in the timeline)');
    const doc = S.doc, s = S.frame;
    const r = await dlg({ title: 'Create tween', text: `Layer “${esc(layerName(mc, ci))}” from frame ${s + 1} to…`, fields: [
      { id: 'e', label: 'End frame', type: 'number', value: Math.min(mc.frames.length, s + 10), min: 1 },
      { id: 'ease', label: 'Easing', type: 'select', value: 'lin', options: [['lin', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['io', 'Ease in-out']] },
      { id: 'spin', label: 'Extra full rotations', type: 'number', value: 0, step: 1 },
      { id: 'grow', label: 'Add frames if the clip is too short', type: 'checkbox', value: true }], ok: 'Create' });
    if (!r) return; const e = Math.max(1, Math.round(r.e)) - 1; if (e === s) return toast('End frame must differ from the start');
    const a = Math.min(s, e), b = Math.max(s, e);
    H.do('Tween', [mc], () => {
      while (r.grow && mc.frames.length <= b) mc.frames.push({ label: null, els: cloneEls(mc.frames[mc.frames.length - 1].els) });
      if (b >= mc.frames.length) throw new Error('End frame is beyond the last frame');
      const fa = mc.frames[a].els.find((x) => x[0] === ci), fb = mc.frames[b].els.find((x) => x[0] === ci);
      if (!fa || !fb) throw new Error('The layer must exist on both the start and end frame');
      const A = M.decompose(SC.getMat(doc, fa[1])), B = M.decompose(SC.getMat(doc, fb[1])), CA = SC.getCol(doc, fa[2]), CB = SC.getCol(doc, fb[2]);
      let dr = B.rot - A.rot; while (dr > Math.PI) dr -= 2 * Math.PI; while (dr < -Math.PI) dr += 2 * Math.PI; dr += (r.spin || 0) * 2 * Math.PI;
      const ease = { lin: (t) => t, in: (t) => t * t, out: (t) => 1 - (1 - t) * (1 - t), io: (t) => (t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)) }[r.ease];
      for (let f = a + 1; f < b; f++) {
        const t = ease((f - a) / (b - a)), L = (x, y) => x + (y - x) * t;
        const m = M.compose({ x: L(A.x, B.x), y: L(A.y, B.y), sx: L(A.sx, B.sx), sy: L(A.sy, B.sy), rot: A.rot + dr * t, shear: L(A.shear, B.shear) });
        const c = {}; for (const k of ['ra', 'ga', 'ba', 'am', 'rm', 'gm', 'bm']) c[k] = Math.round(L(CA[k], CB[k]));
        const mi = SC.matIndex(doc, m), cii = SC.colIndex(doc, c), ex = mc.frames[f].els.find((x) => x[0] === ci);
        if (ex) { ex[1] = mi; ex[2] = cii; } else mc.frames[f].els.push([ci, mi, cii]);
      }
    });
  },
  addLayer(id, allFrames) {
    const mc = needClip(); if (!mc) return; const doc = S.doc;
    if (id === mc.id) return toast('A clip cannot contain itself');
    H.do('Add instance', [mc], () => {
      if (mc.children.length >= 32000) throw new Error('Too many layers');
      const ci = mc.children.length; mc.children.push({ id, blend: 0, name: '' });
      const mi = SC.matIndex(doc, ID.slice());
      (allFrames ? mc.frames : [mc.frames[S.frame]]).forEach((fr) => fr.els.push([ci, mi, 0xFFFF])); S.sel = ci;
    });
    toast('Added to stage – drag to position');
  },
  removeLayer(ci) { // delete layer everywhere
    const mc = needClip(); if (!mc || ci < 0) return;
    H.do('Remove layer', [mc], () => { removeChild(mc, ci); }); S.sel = -1; refresh();
  },
  removeHere(ci) { const mc = needClip(); if (!mc || ci < 0) return; H.do('Remove from frame', [mc], () => { mc.frames[S.frame].els = mc.frames[S.frame].els.filter((e) => e[0] !== ci); }); },
  dupLayer(ci) {
    const mc = needClip(); if (!mc || ci < 0) return;
    H.do('Duplicate layer', [mc], () => { const nc = mc.children.length; mc.children.push({ ...mc.children[ci], name: mc.children[ci].name ? mc.children[ci].name + '_copy' : '' }); mc.frames.forEach((fr) => { fr.els.filter((e) => e[0] === ci).forEach((e) => fr.els.push([nc, e[1], e[2]])); }); S.sel = nc; });
  },
  z(ci, dir) { // change draw order on this frame
    const mc = needClip(); if (!mc) return; const els = mc.frames[S.frame].els, i = els.findIndex((e) => e[0] === ci), j = clamp(i + dir, 0, els.length - 1); if (i < 0 || i === j) return;
    H.do('Layer order', [mc], () => { const [x] = els.splice(i, 1); els.splice(j, 0, x); });
  },
};
function removeChild(mc, ci) { mc.frames.forEach((fr) => { fr.els = fr.els.filter((e) => e[0] !== ci); fr.els.forEach((e) => { if (e[0] > ci) e[0]--; }); }); mc.children.splice(ci, 1); }
$('#fDup').onclick = FR.dup; $('#fDel').onclick = FR.del;
$('#fMore').onclick = () => sheet('Timeline', [
  ['Create tween…', 'Interpolate the selected layer between two frames', FR.tween],
  ['Frame label…', 'Name this frame (used by games to jump to it)', FR.label],
  ['Hold frame…', 'Repeat the current frame N times', FR.hold],
  ['Clear frame', 'Remove everything from this frame', FR.clear],
  ['Copy frame', '', FR.copy], ['Paste frame', 'Replace this frame with the copied one', FR.paste],
  ['Reverse all frames', '', FR.reverse],
  ['Frame rate…', '', FR.fps],
  null,
  ['Duplicate selected layer', '', () => FR.dupLayer(S.sel)],
  ['Remove selected layer from this frame', '', () => FR.removeHere(S.sel)],
  ['Delete selected layer', 'Removes it from every frame', () => FR.removeLayer(S.sel)],
  ['Show / hide selected layer', 'Editor only – not saved', () => { if (S.sel < 0) return toast('Select a layer'); S.hidden.has(S.sel) ? S.hidden.delete(S.sel) : S.hidden.add(S.sel); refresh('st'); }],
  ['Bring forward / send back', 'Use the ↑ ↓ buttons in Properties', () => setTab('props')],
]);

/* ───── properties ───── */
function symOptions(cur) {
  const d = S.doc, all = [...d.movieClips.filter((m) => !m.raw && m !== S.cur), ...d.shapes, ...d.textFields];
  return all.map((o) => `<option value="${o.id}" ${o.id === cur ? 'selected' : ''}>${esc(label(o))}</option>`).join('');
}
function numF(k, lbl, v, step) { return `<label class="f">${lbl}<input data-k="${k}" type="number" inputmode="decimal" step="${step || 'any'}" value="${r2(v)}"></label>`; }
function renderProps() {
  const b = $('#propsBody'), doc = S.doc, o = S.cur;
  if (!doc || !o) { b.innerHTML = '<div class="empty">Nothing open.</div>'; return; }
  const exp = SC.nameOf(doc, o.id) || '';
  if (o.kind === 'shape') {
    b.innerHTML = `<h4>${esc(label(o))}</h4><div class="grid2"><label class="f">Export name<input data-s="exp" value="${esc(exp)}" placeholder="(none)"></label><label class="f">Sprite parts<input disabled value="${o.parts.filter((p) => p.xy).length}"></label></div>
    <div class="note">Drag the white vertex dots on the stage to reshape the sprite. The pixels it shows are controlled in the <b>Images</b> tab (Edit UV).</div>
    <h4>Sprite tools</h4><div class="btns"><button data-s="scale">Resize sprite…</button><button data-s="flipx">Flip ↔</button><button data-s="flipy">Flip ↕</button><button data-s="png">Replace image…</button><button data-s="export">Export PNG</button></div>`;
    return;
  }
  if (o.kind !== 'mc') { b.innerHTML = `<h4>${esc(label(o))}</h4><div class="note">Text fields are kept as-is.</div>`; return; }
  const el = selEl();
  if (!el) {
    b.innerHTML = `<h4>${esc(label(o))}</h4><div class="grid2"><label class="f">Export name<input data-s="exp" value="${esc(exp)}" placeholder="(none)"></label><label class="f">Frame rate<input data-s="fps" type="number" value="${o.fps}"></label>
      <label class="f">Frame ${S.frame + 1} label<input data-s="lbl" value="${esc((o.frames[S.frame] || {}).label || '')}"></label><label class="f">Frames<input disabled value="${o.frames.length}"></label></div>
      <div class="note">Tap an object on the stage (or a layer in the timeline) to edit it. Drag = move, white handles = scale, orange handle = rotate. Use ∞ to apply an edit to all frames.</div>
      <h4>Scale whole clip</h4><div class="btns"><button data-s="scaleclip">Scale clip…</button><button data-s="fliplip">Mirror clip ↔</button></div>
      <h4>Add something to this clip</h4><div class="btns"><button data-s="gotolib" class="accent">Pick from Library</button></div>`;
    return;
  }
  const m = SC.getMat(doc, el[1]), d = M.decompose(m), c = SC.getCol(doc, el[2]), ch = o.children[el[0]];
  b.innerHTML = `<h4>Layer ${el[0]} · ${esc(label(SC.byId(doc, ch.id)) || '#' + ch.id)}${S.allFrames ? ' · ALL FRAMES' : ''}</h4>
  <div class="grid3">${numF('x', 'X', d.x, 0.5)}${numF('y', 'Y', d.y, 0.5)}${numF('rot', 'Rotation°', d.rot * DEG, 1)}
  ${numF('sx', 'Scale X %', d.sx * 100, 1)}${numF('sy', 'Scale Y %', d.sy * 100, 1)}${numF('sk', 'Skew°', Math.atan(d.shear) * DEG, 1)}</div>
  <h4>Color effect</h4><div class="grid3">${numF('am', 'Alpha %', c.am / 255 * 100, 1)}${numF('rm', 'Red %', c.rm / 255 * 100, 1)}${numF('gm', 'Green %', c.gm / 255 * 100, 1)}${numF('bm', 'Blue %', c.bm / 255 * 100, 1)}${numF('ra', 'Red +', c.ra, 1)}${numF('ga', 'Green +', c.ga, 1)}${numF('ba', 'Blue +', c.ba, 1)}</div>
  <h4>Instance</h4><div class="grid2"><label class="f">Instance name<input data-s="cname" value="${esc(ch.name || '')}"></label><label class="f">Blend / flags<input data-s="cblend" type="number" value="${ch.blend || 0}"></label>
  <label class="f" style="grid-column:1/-1">Symbol (swap)<select data-s="csym">${symOptions(ch.id)}</select></label></div>
  <div class="btns"><button data-s="flipx">Flip ↔</button><button data-s="flipy">Flip ↕</button><button data-s="reset">Reset transform</button><button data-s="zup">Bring forward ↑</button><button data-s="zdn">Send back ↓</button></div>
  <div class="btns"><button data-s="open">Open symbol ↗</button><button data-s="dup">Duplicate layer</button><button data-s="rmhere">Remove from frame</button><button data-s="rmall" class="warn">Delete layer</button></div>`;
}
function readNum(k) { const e = $(`#propsBody [data-k="${k}"]`); return e ? parseFloat(e.value) : NaN; }
function applyPropFields() {
  const mc = needClip(), doc = S.doc, el = selEl(); if (!mc || !el) return;
  const g = (k, dflt) => { const v = readNum(k); return Number.isFinite(v) ? v : dflt; };
  const old = SC.getMat(doc, el[1]), oc = SC.getCol(doc, el[2]), od = M.decompose(old);
  const nd = { x: g('x', od.x), y: g('y', od.y), rot: g('rot', od.rot * DEG) / DEG, sx: g('sx', od.sx * 100) / 100, sy: g('sy', od.sy * 100) / 100, shear: Math.tan(g('sk', Math.atan(od.shear) * DEG) / DEG) };
  if (Math.abs(nd.sx) < 1e-4) nd.sx = 1e-4;
  const nm = M.compose(nd), nc = { am: clamp(Math.round(g('am', oc.am / 255 * 100) * 2.55), 0, 255), rm: clamp(Math.round(g('rm', oc.rm / 255 * 100) * 2.55), 0, 255), gm: clamp(Math.round(g('gm', oc.gm / 255 * 100) * 2.55), 0, 255), bm: clamp(Math.round(g('bm', oc.bm / 255 * 100) * 2.55), 0, 255), ra: clamp(Math.round(g('ra', oc.ra)), 0, 255), ga: clamp(Math.round(g('ga', oc.ga)), 0, 255), ba: clamp(Math.round(g('ba', oc.ba)), 0, 255) };
  H.do('Edit properties', [mc], () => {
    const ci = el[0];
    if (S.allFrames) {
      const D = M.mul(nm, M.inv(old));
      mc.frames.forEach((fr) => fr.els.forEach((x) => { if (x[0] === ci) { x[1] = SC.matIndex(doc, M.mul(D, SC.getMat(doc, x[1]))); x[2] = SC.colIndex(doc, nc); } }));
    } else { el[1] = SC.matIndex(doc, nm); el[2] = SC.colIndex(doc, nc); }
  });
}
$('#propsBody').addEventListener('change', async (e) => {
  const t = e.target, doc = S.doc, mc = S.cur; if (!doc || !mc) return;
  if (t.dataset.k) return applyPropFields();
  const s = t.dataset.s; if (!s) return;
  if (s === 'exp') return setExport(mc.id, t.value.trim());
  if (mc.kind !== 'mc') return;
  if (s === 'fps') return H.do('Frame rate', [mc], () => { mc.fps = clamp(Math.round(+t.value) || 30, 1, 255); });
  if (s === 'lbl') return H.do('Frame label', [mc], () => { mc.frames[S.frame].label = t.value || null; });
  const ci = S.sel, ch = mc.children[ci]; if (!ch) return;
  if (s === 'cname') return H.do('Instance name', [mc], () => { ch.name = t.value || null; });
  if (s === 'cblend') return H.do('Blend', [mc], () => { ch.blend = clamp(Math.round(+t.value) || 0, 0, 255); });
  if (s === 'csym') return H.do('Swap symbol', [mc], () => { ch.id = +t.value; });
});
$('#propsBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-s]'); if (!b) return; const s = b.dataset.s, doc = S.doc, o = S.cur, ci = S.sel;
  if (s === 'gotolib') return setTab('library');
  if (o.kind === 'shape') return shapeAction(s, o);
  if (s === 'scaleclip') return scaleClipDialog(o);
  if (s === 'fliplip') return transformClip(o, [-1, 0, 0, 1, 0, 0], 'Mirror clip');
  const el = selEl(); if (!el) return;
  if (s === 'flipx' || s === 'flipy') { const m = SC.getMat(doc, el[1]), f = s === 'flipx' ? [-1, 0, 0, 1, 0, 0] : [1, 0, 0, -1, 0, 0], nm = M.mul(m, f); const lb = S.hits.find((h) => h.ci === ci); // flip around the object's own centre
    let fm = nm; if (lb) { const cx = (lb.lb[0] + lb.lb[2]) / 2, cy = (lb.lb[1] + lb.lb[3]) / 2; fm = M.mul(m, [s === 'flipx' ? -1 : 1, 0, 0, s === 'flipy' ? -1 : 1, s === 'flipx' ? 2 * cx : 0, s === 'flipy' ? 2 * cy : 0]); }
    return H.do('Flip', [o], () => { el[1] = SC.matIndex(doc, fm); }); }
  if (s === 'reset') return H.do('Reset transform', [o], () => { el[1] = SC.matIndex(doc, ID.slice()); el[2] = 0xFFFF; });
  if (s === 'zup') return FR.z(ci, 1); if (s === 'zdn') return FR.z(ci, -1);
  if (s === 'open') { const ch = o.children[ci], t = SC.byId(doc, ch.id); if (t && (t.kind === 'mc' || t.kind === 'shape')) openSym(t); return; }
  if (s === 'dup') return FR.dupLayer(ci); if (s === 'rmhere') return FR.removeHere(ci); if (s === 'rmall') return FR.removeLayer(ci);
});
function setExport(id, name) {
  const d = S.doc; H.do('Export name', [d], () => {
    d.exports = d.exports.filter((e) => e.id !== id); if (name) { if (d.exports.some((e) => e.name === name)) throw new Error('That export name is already used'); d.exports.push({ id, name }); }
  });
}
function transformClip(mc, T, name) { // T applied in clip space to every element matrix
  const doc = S.doc; if (mc.raw) return toast('Unsupported clip');
  H.do(name, [mc], () => { const map = new Map(); mc.frames.forEach((fr) => fr.els.forEach((e) => { if (!map.has(e[1])) map.set(e[1], SC.matIndex(doc, M.mul(T, SC.getMat(doc, e[1])))); e[1] = map.get(e[1]); })); });
}
async function scaleClipDialog(mc) {
  const r = await dlg({ title: 'Scale whole clip', text: 'Scales the position and size of everything inside this clip (all frames).', fields: [{ id: 'k', label: 'Scale %', type: 'number', value: 100, min: 1 }], ok: 'Scale' });
  if (r && r.k > 0) transformClip(mc, [r.k / 100, 0, 0, r.k / 100, 0, 0], 'Scale clip');
}
async function shapeAction(s, o) {
  const doc = S.doc;
  if (s === 'exp') return;
  if (s === 'scale') { const r = await dlg({ title: 'Resize sprite', text: 'Changes how large the sprite appears on stage. The image itself is not resampled.', fields: [{ id: 'kx', label: 'Width %', type: 'number', value: 100 }, { id: 'ky', label: 'Height %', type: 'number', value: 100 }], ok: 'Resize' }); if (r && r.kx > 0 && r.ky > 0) H.do('Resize sprite', [o], () => o.parts.forEach((p) => p.xy && p.xy.forEach((v) => { v[0] = Math.round(v[0] * r.kx / 100 * 20) / 20; v[1] = Math.round(v[1] * r.ky / 100 * 20) / 20; }))); return; }
  if (s === 'flipx') return H.do('Flip sprite', [o], () => o.parts.forEach((p) => p.xy && p.xy.forEach((v) => { v[0] = -v[0]; })));
  if (s === 'flipy') return H.do('Flip sprite', [o], () => o.parts.forEach((p) => p.xy && p.xy.forEach((v) => { v[1] = -v[1]; })));
  if (s === 'png') return replaceSpritePng(o);
  if (s === 'export') return exportSprites([o]);
}

/* ───── tabs & refresh ───── */
const wide = () => window.matchMedia('(min-width:900px) and (orientation:landscape)').matches;
function setTab(t) {
  S.tab = t;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $$('.panel').forEach((p) => p.classList.remove('active'));
  if (wide()) { $('#p-timeline').classList.add('active'); $('#p-library').classList.add('active'); if (!['timeline', 'library'].includes(t)) $('#p-' + t).classList.add('active'); else { const side = $$('#tabs button.on').filter((b) => !['timeline', 'library'].includes(b.dataset.tab))[0]; $('#p-' + (side ? side.dataset.tab : 'props')).classList.add('active'); } }
  else $('#p-' + t).classList.add('active');
  requestAnimationFrame(() => { resize(); if (t === 'atlas') { fitAtlas(); requestRender(); } });
}
$$('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
window.matchMedia('(min-width:900px) and (orientation:landscape)').addEventListener('change', () => setTab(S.tab));
function refresh(parts) {
  parts = parts || 'stplaT';
  const d = S.doc;
  $('#bUndo').disabled = !H.u.length; $('#bRedo').disabled = !H.r.length;
  $('#fileName').textContent = d ? `${S.names.main || 'demo.sc'}${S.names.tex ? ' + ' + S.names.tex : ''}${S.dirty ? ' •' : ''}` : 'no file';
  if (parts.includes('t')) renderTimeline();
  if (parts.includes('p')) renderProps();
  if (parts.includes('l') && typeof renderLibrary === 'function') renderLibrary();
  if (parts.includes('a') && typeof renderAtlasBar === 'function') renderAtlasBar();
  if (parts.includes('T') && typeof renderTools === 'function') renderTools();
  markFrame(); requestRender();
}
$('#bUndo').onclick = () => H.undo(); $('#bRedo').onclick = () => H.redo();
window.addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test((e.target || {}).tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? H.redo() : H.undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); H.redo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); saveAll(); }
  else if (e.key === ' ') { e.preventDefault(); play(!S.playing); } else if (e.key === 'ArrowRight') gotoFrame(S.frame + 1); else if (e.key === 'ArrowLeft') gotoFrame(S.frame - 1);
  else if (e.key === 'Delete' && S.sel >= 0) FR.removeHere(S.sel);
});
