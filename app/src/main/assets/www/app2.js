'use strict';
/* SC Studio – UI part 2: files, library, images/atlas, tools, export */

/* ───── byte / file helpers ───── */
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); }
function saveBytes(name, u8, mime) {
  mime = mime || 'application/octet-stream';
  const B = window.AndroidBridge;
  if (B) {
    B.begin(name, mime); const C = 3 * 65536;
    for (let i = 0; i < u8.length; i += C) B.append(b64(u8.subarray(i, i + C)));
    const where = B.finish(); toast('Saved: ' + where, 5000); return where;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u8], { type: mime })); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); toast('Downloaded ' + name); return name;
}
const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = crcT[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function makeZip(files) { // store-only zip
  const w = new SC.W(1 << 16), cen = new SC.W(1024), enc = new TextEncoder();
  files.forEach((f) => {
    const nm = enc.encode(f.name), crc = crc32(f.data), off = w.p;
    w.u32(0x04034b50); w.u16(20); w.u16(0x800); w.u16(0); w.u16(0); w.u16(0x21); w.u32(crc); w.u32(f.data.length); w.u32(f.data.length); w.u16(nm.length); w.u16(0); w.bytes(nm); w.bytes(f.data);
    cen.u32(0x02014b50); cen.u16(20); cen.u16(20); cen.u16(0x800); cen.u16(0); cen.u16(0); cen.u16(0x21); cen.u32(crc); cen.u32(f.data.length); cen.u32(f.data.length); cen.u16(nm.length); cen.u16(0); cen.u16(0); cen.u16(0); cen.u16(0); cen.u32(0); cen.u32(off); cen.bytes(nm);
  });
  const start = w.p, c = cen.out(); w.bytes(c);
  w.u32(0x06054b50); w.u16(0); w.u16(0); w.u16(files.length); w.u16(files.length); w.u32(c.length); w.u32(start); w.u16(0);
  return w.out().slice();
}
const canvasPng = (cv) => new Promise((res) => cv.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), 'image/png'));
function rgbaCanvas(rgba, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0); return c; }
async function loadImage(file) {
  const bmp = await createImageBitmap(file), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d'); x.drawImage(bmp, 0, 0); return { cv: c, w: c.width, h: c.height, rgba: x.getImageData(0, 0, c.width, c.height).data };
}
function resizeCanvas(src, nw, nh) { // stepwise halving keeps quality when shrinking
  let cur = src;
  while (cur.width / 2 > nw && cur.height / 2 > nh) { const t = document.createElement('canvas'); t.width = Math.max(1, cur.width >> 1); t.height = Math.max(1, cur.height >> 1); const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, t.width, t.height); cur = t; }
  const o = document.createElement('canvas'); o.width = nw; o.height = nh; const x = o.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, nw, nh); return o;
}
function pickFiles(accept, multiple) {
  return new Promise((res) => { const i = $('#pngIn'); i.accept = accept; i.multiple = !!multiple; i.value = ''; i.onchange = () => res([...i.files]); i.click(); });
}

/* ───── open / save ───── */
async function openFiles(files) {
  files = [...files]; if (!files.length) return;
  const isTex = (f) => /_tex\.sc$/i.test(f.name), tex = files.find(isTex), main = files.find((f) => /\.sc$/i.test(f.name) && !isTex(f)) || (!tex ? files[0] : null);
  try {
    await busy('Reading…', async () => {
      if (main) {
        const mb = new Uint8Array(await main.arrayBuffer()), tb = tex ? new Uint8Array(await tex.arrayBuffer()) : null;
        const doc = SC.load(mb, tb); S.names = { main: main.name, tex: tex ? tex.name : (doc.flags.texFile ? main.name.replace(/\.sc$/i, '_tex.sc') : '') };
        setDoc(doc, S.names); setTab('timeline');
        if (doc.flags.texFile && !tex) toast('Images are stored in a separate “_tex.sc”. Open it too (☰ → Add _tex.sc) to see/edit them.', 6000);
        else toast(`Loaded: ${doc.movieClips.length} clips, ${doc.shapes.length} sprites, ${doc.textures.length} images`);
      } else if (tex) {
        if (!S.doc) throw new Error('Open the main .sc first, then add its _tex.sc');
        SC.attachTex(S.doc, new Uint8Array(await tex.arrayBuffer())); S.names.tex = tex.name; S.ver++; toast('Images loaded'); refresh('stlpaT');
      }
    });
    refresh('stlpaT');
  } catch (e) { console.error(e); dlg({ title: 'Could not open file', text: esc(e.message), ok: 'OK', cancel: null }); }
}
async function saveAll() {
  const doc = S.doc; if (!doc) return toast('Nothing to save');
  try {
    const out = await busy('Compressing & saving…', () => {
      const d2 = { ...doc, movieClips: structuredClone(doc.movieClips), matrices: structuredClone(doc.matrices), colors: structuredClone(doc.colors), _mk: null, _ck: null, _idm: null };
      return SC.save(d2, { optimize: S.optimize !== false });
    });
    const mn = S.names.main || 'edited.sc', tn = S.names.tex || mn.replace(/\.sc$/i, '') + '_tex.sc';
    saveBytes(mn, out.main); if (out.tex) saveBytes(tn, out.tex);
    S.dirty = false; refresh('');
  } catch (e) { console.error(e); dlg({ title: 'Save failed', text: esc(e.message), cancel: null }); }
}
$('#bSave').onclick = saveAll;
$('#fileIn').onchange = (e) => { openFiles(e.target.files); e.target.value = ''; };
const pickSc = () => { $('#fileIn').click(); };
$('#bMenu').onclick = () => sheet('SC Studio', [
  ['Open .sc file(s)…', 'Pick the .sc and its _tex.sc together if there is one', pickSc],
  ['Add _tex.sc images…', 'Attach the texture file to the open file', pickSc],
  ['Load demo project', 'Try every tool without a file', () => { S.names = { main: 'demo.sc', tex: '' }; setDoc(SC.demo(), S.names); setTab('timeline'); }],
  null,
  ['Save .sc (+ _tex.sc)', 'Writes to Downloads/SC Studio', saveAll],
  ['Export current frame as PNG', '', () => exportFrame()],
  ['Export clip as PNG sequence (ZIP)', '', () => exportSequence()],
  null,
  ['Help / supported formats', '', helpDialog],
]);
function helpDialog() {
  dlg({ title: 'SC Studio', cancel: null, ok: 'Close', text: '<b>Supports</b> classic Supercell .sc files (LZMA or ZSTD wrapped) plus separate _tex.sc image files: sprites, movieclips, matrices, color effects, exports.<br><br><b>Not supported yet:</b> SC2 (newest format), LZHAM “SCLZ” files, KTX/compressed GPU textures and tag-36 matrices. Those files show an error instead of being damaged.<br><br><b>Tip:</b> always keep a backup of the original files.' });
}

/* ───── library ───── */
let libObs = null, libLimit = 300;
function libItems() {
  const d = S.doc; if (!d) return []; const q = $('#libSearch').value.trim().toLowerCase(), f = $('#libFilter').value;
  let all = [...d.movieClips, ...d.shapes, ...d.textFields];
  if (f !== 'all') all = all.filter((o) => (f === 'named' ? SC.nameOf(d, o.id) : o.kind === f));
  if (q) all = all.filter((o) => String(o.id) === q || (SC.nameOf(d, o.id) || '').toLowerCase().includes(q));
  return all;
}
function renderLibrary() {
  const box = $('#libList'); if (!S.doc) { box.innerHTML = '<div class="empty">No file open.</div>'; return; }
  const items = libItems(), shown = items.slice(0, libLimit);
  box.innerHTML = shown.map((o) => `<div class="row ${o.id === S.libSel ? 'sel' : ''}" data-id="${o.id}"><canvas width="44" height="44" data-th="${o.id}"></canvas><div class="nm"><b>${esc(SC.nameOf(S.doc, o.id) || '#' + o.id)}</b><small>${o.kind === 'mc' ? 'Clip' : o.kind === 'shape' ? 'Sprite' : 'Text'} ${o.id}${o.kind === 'mc' ? ' · ' + o.frames.length + 'f' : ''}${o.raw ? ' · read-only' : ''}</small></div><button data-add="${o.id}" title="Add to open clip">＋</button><button data-more="${o.id}">⋯</button></div>`).join('') +
    (items.length > shown.length ? `<div class="empty"><button id="libMore">Show more (${items.length - shown.length})</button></div>` : '') || '<div class="empty">Nothing matches.</div>';
  if (libObs) libObs.disconnect();
  libObs = new IntersectionObserver((es) => es.forEach((en) => {
    if (!en.isIntersecting) return; const c = en.target; libObs.unobserve(c); const o = SC.byId(S.doc, +c.dataset.th); if (!o) return;
    try { c.getContext('2d').drawImage(Rn.thumb(S.doc, o, 44), 0, 0); } catch (e) { /* ignore */ }
  }), { root: box });
  $$('canvas[data-th]', box).forEach((c) => libObs.observe(c));
}
$('#libSearch').oninput = () => { libLimit = 300; renderLibrary(); }; $('#libFilter').onchange = () => { libLimit = 300; renderLibrary(); };
$('#libList').addEventListener('click', (e) => {
  if (e.target.id === 'libMore') { libLimit += 300; return renderLibrary(); }
  const add = e.target.closest('[data-add]'), more = e.target.closest('[data-more]'), row = e.target.closest('.row');
  if (add) return addToStage(+add.dataset.add);
  if (more) return itemMenu(+more.dataset.more);
  if (row) { const o = SC.byId(S.doc, +row.dataset.id); if (o && (o.kind === 'mc' || o.kind === 'shape')) { openSym(o); if (!wide()) setTab(o.kind === 'mc' ? 'timeline' : 'props'); } else if (o) toast('Text fields are kept as-is'); }
});
function addToStage(id) {
  const mc = S.cur; if (!mc || mc.kind !== 'mc' || mc.raw) return toast('Open a movieclip first, then add things to it');
  const r = SC.byId(S.doc, id); if (r && r.kind === 'mc' && r.raw) return toast('That clip is read-only');
  FR.addLayer(id, false); if (!wide()) setTab('timeline');
}
function itemMenu(id) {
  const o = SC.byId(S.doc, id); if (!o) return; const d = S.doc;
  sheet(label(o), [
    ['Add to open clip', 'Places an instance on the current frame', () => addToStage(id)],
    o.kind !== 'text' ? ['Open', '', () => { openSym(o); setTab(o.kind === 'mc' ? 'timeline' : 'props'); }] : null,
    ['Rename export…', 'The name the game uses to find it', async () => { const r = await dlg({ title: 'Export name', text: 'Leave empty to remove.', fields: [{ id: 'n', label: 'Name', value: SC.nameOf(d, id) || '' }] }); if (r) setExport(id, r.n.trim()); }],
    o.kind !== 'text' ? ['Duplicate', '', () => duplicateSym(o)] : null,
    o.kind === 'shape' ? ['Export PNG', '', () => exportSprites([o])] : null,
    o.kind === 'shape' ? ['Replace image…', '', () => replaceSpritePng(o)] : null,
    ['Delete', 'Also removes its instances from other clips', () => deleteSym(o)],
  ].filter(Boolean));
}
$('#libNew').onclick = () => {
  const d = S.doc; if (!d) return toast('Open a file first');
  const id = SC.nextId(d), mc = { kind: 'mc', tag: 12, id, fps: 30, children: [], frames: [{ label: null, els: [] }], extras: [], raw: null };
  H.do('New movieclip', [d], () => { d.movieClips.push(mc); d.exports.push({ id, name: 'new_clip_' + id }); }); openSym(mc); toast('New clip created – add sprites from the Library with ＋');
};
function duplicateSym(o) {
  const d = S.doc, id = SC.nextId(d), c = structuredClone(o); c.id = id; const n = SC.nameOf(d, o.id);
  H.do('Duplicate', [d], () => { (o.kind === 'mc' ? d.movieClips : d.shapes).push(c); if (n) d.exports.push({ id, name: n + '_copy' }); }); openSym(c);
}
async function deleteSym(o) {
  const d = S.doc, users = d.movieClips.filter((m) => !m.raw && m.children.some((c) => c.id === o.id));
  const r = await dlg({ title: 'Delete ' + label(o) + '?', text: users.length ? `It is used in ${users.length} clip(s); those instances will be removed.` : 'This cannot be undone after you save.', ok: 'Delete', danger: true }); if (!r) return;
  H.do('Delete symbol', [d, ...users], () => {
    users.forEach((m) => { for (let i = m.children.length - 1; i >= 0; i--) if (m.children[i].id === o.id) removeChild(m, i); });
    d.movieClips = d.movieClips.filter((x) => x !== o); d.shapes = d.shapes.filter((x) => x !== o); d.textFields = d.textFields.filter((x) => x !== o); d.exports = d.exports.filter((e) => e.id !== o.id);
  });
  if (S.cur === o || !S.cur) openSym(d.movieClips[0] || d.shapes[0] || null);
}

/* ───── images / atlas ───── */
const A = S.atlas, tex = () => (S.doc && S.doc.textures[A.i]) || null;
function fitAtlas() { const t = tex(), w = $('#atlasWrap'); if (!t || !t.w) return; const W = w.clientWidth || 300, Hh = w.clientHeight || 200, z = Math.min((W - 20) / t.w, (Hh - 20) / t.h); A.v = { z, x: (W - t.w * z) / 2, y: (Hh - t.h * z) / 2 }; }
function shapeRegion(sh) { // pixel box of a sprite's UVs in its texture
  const p = sh.parts.find((q) => q.xy); if (!p) return null; const t = S.doc.textures[p.tex]; if (!t) return null;
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  sh.parts.forEach((q) => { if (q.xy && q.tex === p.tex) q.uv.forEach((u) => { const x = u[0] / 65535 * t.w, y = u[1] / 65535 * t.h; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }); });
  x0 = Math.floor(x0 + .001); y0 = Math.floor(y0 + .001); x1 = Math.ceil(x1 - .001); y1 = Math.ceil(y1 - .001);
  return { t, ti: p.tex, x0, y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
function renderAtlas() {
  if (!atlasCv.clientWidth) return;
  const c = actx, W = atlasCv.width, Hh = atlasCv.height; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, Hh);
  const t = tex(); if (!t) { c.fillStyle = '#9aa1ad'; c.font = `${14 * dpr}px sans-serif`; c.textAlign = 'center'; c.fillText('No images in this file', W / 2, Hh / 2); return; }
  const v = A.v; c.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
  c.fillStyle = '#3a3d44'; c.fillRect(0, 0, t.w, t.h); c.fillStyle = '#2b2e34';
  const cs = Math.max(8, 16 / v.z); for (let y = 0; y < t.h; y += cs) for (let x = ((y / cs) & 1) * cs; x < t.w; x += cs * 2) c.fillRect(x, y, Math.min(cs, t.w - x), Math.min(cs, t.h - y));
  const cv = Rn.texCanvas(t);
  if (cv) { c.imageSmoothingEnabled = v.z < 2; c.drawImage(cv, 0, 0); } else { c.fillStyle = '#f0c3'; c.fillRect(0, 0, t.w || 64, t.h || 64); }
  c.lineWidth = 1 / v.z; c.strokeStyle = '#fff'; c.strokeRect(0, 0, t.w, t.h);
  const sel = S.cur && S.cur.kind === 'shape' ? S.cur : null;
  S.doc.shapes.forEach((sh) => sh.parts.forEach((p) => {
    if (!p.xy || p.tex !== A.i) return; const on = sh === sel;
    c.beginPath(); p.uv.forEach((u, k) => { const x = u[0] / 65535 * t.w, y = u[1] / 65535 * t.h; k ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath();
    c.strokeStyle = on ? '#ff9d2e' : '#3b9cff55'; c.lineWidth = (on ? 2 : 1) / v.z; c.stroke(); if (on) { c.fillStyle = '#ff9d2e22'; c.fill(); }
  }));
  if (sel && A.uv) sel.parts.forEach((p) => p.xy && p.tex === A.i && p.uv.forEach((u) => { c.beginPath(); c.arc(u[0] / 65535 * t.w, u[1] / 65535 * t.h, 8 / v.z, 0, 7); c.fillStyle = '#ff9d2e'; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1 / v.z; c.stroke(); }));
}
function renderAtlasBar() {
  const d = S.doc, bar = $('#atlasBar'), info = $('#atlasInfo'); if (!d) { bar.innerHTML = ''; info.textContent = ''; return; }
  const t = tex();
  bar.innerHTML = d.textures.map((x, i) => `<button data-ti="${i}" class="${i === A.i ? 'on' : ''}">${i + 1}</button>`).join('') +
    (t ? `<button data-a="exp">Export PNG</button><button data-a="rep">Replace PNG</button><button data-a="rs">Resize…</button><button data-a="fmt">Format…</button><button data-a="uv" class="${A.uv ? 'on' : ''}">Edit UV</button><button data-a="fit">Fit</button>` : '');
  info.innerHTML = t ? `Image ${A.i + 1}/${d.textures.length}: <b>${t.w}×${t.h}</b> · ${SC.FORMAT_NAMES[t.code] || 'code ' + t.code} · tag ${t.ttag}${t.missing ? ' · <span style="color:var(--bad)">pixels missing – add the _tex.sc file</span>' : ''}${t.unsupported ? ' · unsupported GPU format' : ''}<br>Tap a blue outline to open that sprite. Orange = selected sprite.` : 'This file has no images.';
}
$('#atlasBar').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return; const t = tex();
  if (b.dataset.ti) { A.i = +b.dataset.ti; fitAtlas(); return refresh('a'); }
  const a = b.dataset.a; if (!t) return;
  if (a === 'fit') { fitAtlas(); return requestRender(); }
  if (a === 'uv') { A.uv = !A.uv; if (A.uv && !(S.cur && S.cur.kind === 'shape')) toast('Open a sprite first (tap its outline)'); return refresh('a'); }
  if (t.missing || !t.rgba) return toast('This image has no pixel data loaded');
  if (a === 'exp') return saveBytes(`texture_${A.i + 1}.png`, await canvasPng(rgbaCanvas(t.rgba, t.w, t.h)), 'image/png');
  if (a === 'rep') return replaceTexPng(t);
  if (a === 'rs') return resizeTexDialog(t);
  if (a === 'fmt') { const r = await dlg({ title: 'Pixel format', text: 'RGBA8888 is lossless. Smaller formats shrink the file but lose color depth.', fields: [{ id: 'c', label: 'Format', type: 'select', value: t.code, wide: true, options: [[0, 'RGBA8888 (best quality)'], [2, 'RGBA4444'], [3, 'RGBA5551'], [4, 'RGB565 (no alpha)'], [6, 'LA88 (gray + alpha)'], [10, 'L8 (gray)']] }] }); if (r) H.do('Pixel format', [t], () => { t.code = +r.c; t.dirty = true; t.raw = null; if (+r.c !== 0) { const lin = SC.encodePixels(t.rgba, t.code, t.w, t.h); t.rgba = SC.decodePixels(lin, t.code, t.w, t.h); } }); }
});
async function replaceTexPng(t) {
  const [f] = await pickFiles('image/*', false); if (!f) return;
  try { const im = await loadImage(f); H.do('Replace image', [t], () => { t.w = im.w; t.h = im.h; t.rgba = new Uint8ClampedArray(im.rgba); t.dirty = true; t.raw = null; t.missing = false; }); fitAtlas(); toast(`Image replaced (${im.w}×${im.h}). UVs scale automatically.`); } catch (e) { toast('Could not read that image'); }
}
async function resizeTexDialog(t) {
  const r = await dlg({ title: 'Resize image ' + (A.i + 1), text: `Currently ${t.w}×${t.h}. Sprites keep their layout because UVs are relative, so the game shows the same picture at a different resolution.`, fields: [{ id: 'p', label: 'Scale %', type: 'number', value: 50 }, { id: 'w', label: 'or exact width', type: 'number', value: '' }, { id: 'h', label: 'exact height', type: 'number', value: '' }], ok: 'Resize' }); if (!r) return;
  let nw = r.w > 0 ? Math.round(r.w) : Math.round(t.w * r.p / 100), nh = r.h > 0 ? Math.round(r.h) : (r.w > 0 ? Math.round(t.h * nw / t.w) : Math.round(t.h * r.p / 100));
  if (r.h > 0 && !(r.w > 0)) nw = Math.round(t.w * nh / t.h);
  if (!(nw >= 1 && nh >= 1) || nw > 8192 || nh > 8192) return toast('Invalid size');
  await busy('Resizing…', () => H.do('Resize image', [t], () => doResize(t, nw, nh))); fitAtlas();
}
function doResize(t, nw, nh) { const o = resizeCanvas(rgbaCanvas(t.rgba, t.w, t.h), nw, nh); t.rgba = o.getContext('2d').getImageData(0, 0, nw, nh).data; t.w = nw; t.h = nh; t.dirty = true; t.raw = null; }
async function replaceSpritePng(sh) {
  const reg = shapeRegion(sh); if (!reg || !reg.t.rgba) return toast('The image for this sprite is not loaded');
  const [f] = await pickFiles('image/*', false); if (!f) return;
  const im = await loadImage(f);
  const r = await dlg({ title: 'Replace sprite image', text: `Area in the atlas: ${reg.w}×${reg.h}. Your PNG is ${im.w}×${im.h}.`, fields: [{ id: 'fit', label: 'Fitting', type: 'select', value: 'stretch', wide: true, options: [['stretch', 'Stretch to the sprite area'], ['contain', 'Keep proportions (transparent padding)']] }, { id: 'rs', label: 'Also resize the sprite on stage to the PNG’s proportions', type: 'checkbox', value: false }], ok: 'Replace' }); if (!r) return;
  H.do('Replace sprite image', [reg.t, sh], () => {
    const t = reg.t, cv = rgbaCanvas(t.rgba, t.w, t.h), c = cv.getContext('2d');
    c.clearRect(reg.x0, reg.y0, reg.w, reg.h); c.imageSmoothingQuality = 'high';
    let dx = reg.x0, dy = reg.y0, dw = reg.w, dh = reg.h;
    if (r.fit === 'contain') { const k = Math.min(reg.w / im.w, reg.h / im.h); dw = Math.max(1, Math.round(im.w * k)); dh = Math.max(1, Math.round(im.h * k)); dx += (reg.w - dw) >> 1; dy += (reg.h - dh) >> 1; }
    c.drawImage(im.cv, dx, dy, dw, dh); t.rgba = c.getImageData(0, 0, t.w, t.h).data; t.dirty = true; t.raw = null;
    if (r.rs) { const kx = im.w / reg.w, ky = im.h / reg.h; sh.parts.forEach((p) => p.xy && p.xy.forEach((v) => { v[0] *= kx; v[1] *= ky; })); }
  });
  toast('Sprite image replaced');
}
async function spriteCanvas(sh) { const g = shapeRegion(sh); if (!g || !g.t.rgba) return null; const c = document.createElement('canvas'); c.width = g.w; c.height = g.h; c.getContext('2d').drawImage(rgbaCanvas(g.t.rgba, g.t.w, g.t.h), g.x0, g.y0, g.w, g.h, 0, 0, g.w, g.h); return c; }
async function exportSprites(list) {
  await busy('Exporting…', async () => {
    const files = [];
    for (const sh of list) { const c = await spriteCanvas(sh); if (c) files.push({ name: `shape_${sh.id}${SC.nameOf(S.doc, sh.id) ? '_' + SC.nameOf(S.doc, sh.id).replace(/[^\w-]/g, '') : ''}.png`, data: await canvasPng(c) }); }
    if (!files.length) return toast('No image data available');
    if (files.length === 1) saveBytes(files[0].name, files[0].data, 'image/png'); else saveBytes((S.names.main || 'sprites').replace(/\.sc$/i, '') + '_sprites.zip', makeZip(files), 'application/zip');
  });
}
async function importSprites() {
  const fs = await pickFiles('image/png,image/*', true); if (!fs.length) return;
  let n = 0; const touched = new Set();
  const jobs = [];
  for (const f of fs) { const m = f.name.match(/shape_(\d+)|(\d+)/); if (!m) continue; const sh = SC.byId(S.doc, +(m[1] || m[2])); if (sh && sh.kind === 'shape') jobs.push([sh, f]); }
  if (!jobs.length) return toast('Name files like shape_12.png (the id of the sprite)');
  await busy('Importing…', async () => {
    const regs = jobs.map(([sh]) => shapeRegion(sh)).filter(Boolean); const ts = [...new Set(regs.map((r) => r.t))];
    const ims = await Promise.all(jobs.map(([, f]) => loadImage(f)));
    H.do('Import sprites', ts, () => {
      const cvs = new Map(ts.map((t) => [t, rgbaCanvas(t.rgba, t.w, t.h)]));
      jobs.forEach(([sh], i) => { const g = shapeRegion(sh); if (!g || !g.t.rgba) return; const c = cvs.get(g.t).getContext('2d'); c.clearRect(g.x0, g.y0, g.w, g.h); c.imageSmoothingQuality = 'high'; c.drawImage(ims[i].cv, g.x0, g.y0, g.w, g.h); touched.add(g.t); n++; });
      touched.forEach((t) => { t.rgba = cvs.get(t).getContext('2d').getImageData(0, 0, t.w, t.h).data; t.dirty = true; t.raw = null; });
    });
  });
  toast(`Replaced ${n} sprite image(s)`);
}
/* atlas pointer handling */
const aptrs = new Map(); let adrag = null, apinch = null;
const apt = (e) => { const r = atlasCv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
atlasCv.addEventListener('pointerdown', (e) => {
  atlasCv.setPointerCapture(e.pointerId); const p = apt(e); aptrs.set(e.pointerId, p);
  if (aptrs.size === 2) { const [a, b] = [...aptrs.values()]; apinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, v: { ...A.v }, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; adrag = null; return; }
  const t = tex(); if (!t) return; const q = [(p[0] - A.v.x) / A.v.z, (p[1] - A.v.y) / A.v.z], sel = S.cur && S.cur.kind === 'shape' ? S.cur : null;
  if (A.uv && sel) for (const part of sel.parts) if (part.xy && part.tex === A.i) for (let k = 0; k < part.uv.length; k++) {
    const sx = A.v.x + part.uv[k][0] / 65535 * t.w * A.v.z, sy = A.v.y + part.uv[k][1] / 65535 * t.h * A.v.z;
    if (Math.hypot(sx - p[0], sy - p[1]) < 20) { adrag = { t: 'uv', part, k, tok: H.begin([sel]), moved: false }; return; }
  }
  adrag = { t: 'pan', p0: p, v0: { ...A.v }, q, moved: false };
});
atlasCv.addEventListener('pointermove', (e) => {
  if (!aptrs.has(e.pointerId)) return; const p = apt(e); aptrs.set(e.pointerId, p);
  if (apinch && aptrs.size >= 2) { const [a, b] = [...aptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z = clamp(apinch.v.z * d / apinch.d, 0.05, 60), sx = (apinch.c[0] - apinch.v.x) / apinch.v.z, sy = (apinch.c[1] - apinch.v.y) / apinch.v.z; A.v = { z, x: c[0] - sx * z, y: c[1] - sy * z }; return requestRender(); }
  if (!adrag) return; const t = tex();
  if (adrag.t === 'pan') { if (Math.hypot(p[0] - adrag.p0[0], p[1] - adrag.p0[1]) > 5) adrag.moved = true; A.v.x = adrag.v0.x + p[0] - adrag.p0[0]; A.v.y = adrag.v0.y + p[1] - adrag.p0[1]; }
  else if (adrag.t === 'uv') { const x = (p[0] - A.v.x) / A.v.z / t.w * 65535, y = (p[1] - A.v.y) / A.v.z / t.h * 65535; adrag.part.uv[adrag.k] = [clamp(Math.round(x), 0, 65535), clamp(Math.round(y), 0, 65535)]; adrag.moved = true; }
  requestRender();
});
const aend = (e) => {
  aptrs.delete(e.pointerId); if (aptrs.size < 2) apinch = null; if (aptrs.size) return; const d = adrag; adrag = null; if (!d) return;
  if (d.t === 'uv') { if (d.moved) { H.commit(d.tok, 'Edit UV'); refresh(); } return; }
  if (!d.moved) { // tap: pick sprite under finger
    const t = tex(); if (!t) return; const x = d.q[0] / t.w * 65535, y = d.q[1] / t.h * 65535; let hit = null;
    S.doc.shapes.forEach((sh) => sh.parts.forEach((p) => { if (p.xy && p.tex === A.i) { let c = false; for (let i = 0, j = p.uv.length - 1; i < p.uv.length; j = i++) { const a = p.uv[i], b = p.uv[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } if (c) hit = sh; } }));
    if (hit) { const keep = S.cur; S.cur = hit; S.libSel = hit.id; S.sel = -1; fitView(); refresh('plst'); } else if (S.cur && S.cur.kind === 'shape') requestRender();
  }
};
atlasCv.addEventListener('pointerup', aend); atlasCv.addEventListener('pointercancel', aend);
atlasCv.addEventListener('wheel', (e) => { e.preventDefault(); const p = apt(e), k = e.deltaY < 0 ? 1.15 : 1 / 1.15, z0 = A.v.z, z1 = clamp(z0 * k, 0.05, 60), q = [(p[0] - A.v.x) / z0, (p[1] - A.v.y) / z0]; A.v = { z: z1, x: p[0] - q[0] * z1, y: p[1] - q[1] * z1 }; requestRender(); }, { passive: false });

/* ───── tools panel ───── */
function renderTools() {
  const d = S.doc, b = $('#toolsBody'); if (!d) { b.innerHTML = '<div class="empty">Open a file first.</div>'; return; }
  const bytes = d.textures.reduce((a, t) => a + (t.w * t.h * 4), 0);
  b.innerHTML = `<h4>This file</h4><div class="note">${d.movieClips.length} clips · ${d.shapes.length} sprites · ${d.textFields.length} text fields · ${d.textures.length} images (${(bytes / 1048576).toFixed(1)} MB raw) · ${d.matrices.length} matrices · ${d.colors.length} color effects</div>
  <h4>Images (all atlases)</h4><div class="btns"><button data-t="scaleall">Resize all images…</button><button data-t="exportall">Export all sprites (ZIP)</button><button data-t="importspr">Import sprite PNGs…</button></div>
  <div class="note">Resize all images is how you make “low-res” versions or HD upgrades: the layout is relative, so nothing else has to change.</div>
  <h4>Geometry</h4><div class="btns"><button data-t="scalespr">Resize all sprites on stage…</button></div>
  <h4>Saving</h4><label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" data-t="opt" ${S.optimize !== false ? 'checked' : ''}> <span style="color:var(--tx);font-size:13px">Clean unused matrices/colors when saving</span></label>
  <label class="f" style="flex-direction:row;align-items:center;gap:8px;margin-top:8px"><input type="checkbox" data-t="texfile" ${d.flags.texFile ? 'checked' : ''}> <span style="color:var(--tx);font-size:13px">Keep images in a separate _tex.sc file</span></label>
  <div class="btns"><button class="accent" data-t="save">Save now</button><button data-t="frame">Export frame PNG</button><button data-t="seq">PNG sequence (ZIP)</button></div>
  <h4>Help</h4><div class="btns"><button data-t="help">Supported formats & tips</button></div>`;
}
$('#toolsBody').addEventListener('click', async (e) => {
  const t = e.target.closest('[data-t]'); if (!t) return; const k = t.dataset.t, d = S.doc;
  if (k === 'opt') { S.optimize = t.checked; return; }
  if (k === 'texfile') { S.doc.flags.texFile = t.checked; S.dirty = true; if (t.checked) { d.textures.forEach((x) => { if (x.ttag === undefined) x.ttag = 27; }); } return; }
  if (k === 'save') return saveAll(); if (k === 'frame') return exportFrame(); if (k === 'seq') return exportSequence(); if (k === 'help') return helpDialog();
  if (k === 'exportall') return exportSprites(d.shapes); if (k === 'importspr') return importSprites();
  if (k === 'scaleall') {
    const r = await dlg({ title: 'Resize all images', fields: [{ id: 'p', label: 'Scale %', type: 'number', value: 50 }], ok: 'Resize' }); if (!r || !(r.p > 0)) return;
    await busy('Resizing images…', () => H.do('Resize all images', d.textures.filter((x) => x.rgba), () => d.textures.forEach((x) => { if (x.rgba) doResize(x, Math.max(1, Math.round(x.w * r.p / 100)), Math.max(1, Math.round(x.h * r.p / 100))); }))); fitAtlas(); return;
  }
  if (k === 'scalespr') {
    const r = await dlg({ title: 'Resize all sprites', text: 'Scales every sprite’s geometry on stage.', fields: [{ id: 'p', label: 'Scale %', type: 'number', value: 100 }], ok: 'Apply' }); if (!r || !(r.p > 0)) return;
    H.do('Resize all sprites', [...d.shapes], () => d.shapes.forEach((s) => s.parts.forEach((p) => p.xy && p.xy.forEach((v) => { v[0] = Math.round(v[0] * r.p / 100 * 20) / 20; v[1] = Math.round(v[1] * r.p / 100 * 20) / 20; })))); fitView();
  }
});

/* ───── export current frame / sequence ───── */
function renderFrameCanvas(mc, f, scale) {
  const doc = S.doc; let b = Rn.bbox(doc, mc.id, ID, f, 0); if (!Rn.valid(b)) b = [-50, -50, 50, 50];
  const pad = 4, w = Math.ceil((b[2] - b[0]) * scale) + pad * 2, h = Math.ceil((b[3] - b[1]) * scale) + pad * 2;
  const c = document.createElement('canvas'); c.width = Math.min(4096, w); c.height = Math.min(4096, h); const x = c.getContext('2d');
  x.setTransform(scale, 0, 0, scale, pad - b[0] * scale, pad - b[1] * scale); Rn.drawObj(x, doc, mc.id, ID, IDC, f, 0, 1); return c;
}
async function exportFrame() {
  const o = S.cur; if (!o) return toast('Nothing open');
  const c = o.kind === 'mc' ? renderFrameCanvas(o, S.frame, 2) : renderFrameCanvas(o, 0, 2);
  saveBytes(`${SC.nameOf(S.doc, o.id) || 'symbol_' + o.id}_frame${S.frame + 1}.png`, await canvasPng(c), 'image/png');
}
async function exportSequence() {
  const o = S.cur; if (!o || o.kind !== 'mc') return toast('Open a movieclip');
  await busy('Rendering frames…', async () => {
    const files = [], base = SC.nameOf(S.doc, o.id) || 'clip_' + o.id;
    let box = [1e9, 1e9, -1e9, -1e9]; for (let f = 0; f < o.frames.length; f++) box = Rn.bbox(S.doc, o.id, ID, f, 0, box);
    if (!Rn.valid(box)) return toast('Clip is empty');
    for (let f = 0; f < o.frames.length; f++) { // same canvas size for every frame
      const sc = 2, pad = 4, w = Math.min(4096, Math.ceil((box[2] - box[0]) * sc) + pad * 2), h = Math.min(4096, Math.ceil((box[3] - box[1]) * sc) + pad * 2);
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.setTransform(sc, 0, 0, sc, pad - box[0] * sc, pad - box[1] * sc); Rn.drawObj(x, S.doc, o.id, ID, IDC, f, 0, 1);
      files.push({ name: `${base}_${String(f + 1).padStart(4, '0')}.png`, data: await canvasPng(c) });
    }
    saveBytes(base + '_frames.zip', makeZip(files), 'application/zip');
  });
}

/* ───── boot ───── */
setTab('timeline');
resize();
refresh('stplaT');
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
if (/[?&]demo/.test(location.search)) { S.names = { main: 'demo.sc', tex: '' }; setDoc(SC.demo(), S.names); }
