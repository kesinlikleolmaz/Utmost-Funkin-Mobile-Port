/* SC Studio core: Supercell .sc reader / writer, LZMA + ZSTD containers, matrix helpers.
   Works in the browser (window.SC) and in Node (module.exports) so it can be unit tested. */
(function (root) {
'use strict';

/* ───────────── byte reader / writer ───────────── */
class R {
  constructor(u8) { this.b = u8; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); this.p = 0; }
  get left() { return this.b.length - this.p; }
  u8() { return this.b[this.p++]; }
  i16() { const v = this.dv.getInt16(this.p, true); this.p += 2; return v; }
  u16() { const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
  i32() { const v = this.dv.getInt32(this.p, true); this.p += 4; return v; }
  u32() { const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  bytes(n) { const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
  ascii() { const n = this.u8(); if (n === 255) return null; return new TextDecoder().decode(this.bytes(n)); }
}
class W {
  constructor(cap) { this.b = new Uint8Array(cap || 1024); this.dv = new DataView(this.b.buffer); this.p = 0; }
  _g(n) {
    if (this.p + n <= this.b.length) return;
    let c = this.b.length * 2; while (c < this.p + n) c *= 2;
    const nb = new Uint8Array(c); nb.set(this.b.subarray(0, this.p)); this.b = nb; this.dv = new DataView(nb.buffer);
  }
  u8(v) { this._g(1); this.b[this.p++] = v & 255; }
  i16(v) { this._g(2); this.dv.setInt16(this.p, v, true); this.p += 2; }
  u16(v) { this._g(2); this.dv.setUint16(this.p, v & 0xffff, true); this.p += 2; }
  i32(v) { this._g(4); this.dv.setInt32(this.p, v, true); this.p += 4; }
  u32(v) { this._g(4); this.dv.setUint32(this.p, v >>> 0, true); this.p += 4; }
  bytes(a) { this._g(a.length); this.b.set(a, this.p); this.p += a.length; }
  ascii(s) {
    if (s === null || s === undefined || s === '') { this.u8(255); return; }
    const e = new TextEncoder().encode(s); this.u8(Math.min(e.length, 254)); this.bytes(e.subarray(0, 254));
  }
  out() { return this.b.subarray(0, this.p); }
}

/* ───────────── MD5 (SC container checksum) ───────────── */
function md5(u8) {
  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = u8.length, total = (((n + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(total); buf.set(u8); buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, (n << 3) >>> 0, true); dv.setUint32(total - 4, Math.floor(n / 536870912), true);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  const M = new Int32Array(16);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(o + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + K[i] + M[g]) | 0; A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i & 3)];
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const o = new Uint8Array(16), od = new DataView(o.buffer);
  od.setInt32(0, a0, true); od.setInt32(4, b0, true); od.setInt32(8, c0, true); od.setInt32(12, d0, true);
  return o;
}

/* ───────────── LZMA (alone format, SC 9-byte header) ───────────── */
function lzmaDecode(src, off) {
  // src[off..] = props(1) dict(4) size(4, LE int32, -1 = unknown) then range coded data
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let d = src[off]; const lc = d % 9; d = (d / 9) | 0; const lp = d % 5, pb = (d / 5) | 0;
  let size = dv.getInt32(off + 5, true); const unknown = size === -1;
  let out = new Uint8Array(unknown ? src.length * 4 : size), pos = 0;
  let ip = off + 9;
  let range = 0xFFFFFFFF, code = 0;
  ip++; // first byte is always 0
  for (let i = 0; i < 4; i++) code = ((code << 8) | src[ip++]) >>> 0;
  const mk = (k) => { const a = new Uint16Array(k); a.fill(1024); return a; };
  const isMatch = mk(192), isRep = mk(12), isRepG0 = mk(12), isRepG1 = mk(12), isRepG2 = mk(12), isRep0Long = mk(192);
  const posSlot = mk(256), posSpec = mk(128), align = mk(16), lit = mk(0x300 << (lc + lp));
  const mkLen = () => ({ c: mk(2), low: mk(128), mid: mk(128), high: mk(256) });
  const lenD = mkLen(), repLenD = mkLen();
  function bit(p, i) {
    const pr = p[i], bound = (range >>> 11) * pr;
    let r;
    if (code < bound) { range = bound; p[i] = pr + ((2048 - pr) >>> 5); r = 0; }
    else { range -= bound; code -= bound; p[i] = pr - (pr >>> 5); r = 1; }
    if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; }
    return r;
  }
  function tree(p, base, nb) { let m = 1; for (let i = 0; i < nb; i++) m = (m << 1) | bit(p, base + m); return m - (1 << nb); }
  function rtree(p, base, nb) { let m = 1, s = 0; for (let i = 0; i < nb; i++) { const b = bit(p, base + m); m = (m << 1) | b; s |= b << i; } return s; }
  function direct(nb) {
    let r = 0;
    for (let i = 0; i < nb; i++) {
      range >>>= 1; let b = 0;
      if (code >= range) { code -= range; b = 1; }
      r = ((r << 1) | b) >>> 0;
      if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; }
    }
    return r;
  }
  function len(L, ps) {
    if (!bit(L.c, 0)) return tree(L.low, ps * 8, 3);
    if (!bit(L.c, 1)) return 8 + tree(L.mid, ps * 8, 3);
    return 16 + tree(L.high, 0, 8);
  }
  let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
  const pbm = (1 << pb) - 1, lpm = (1 << lp) - 1;
  while (unknown || pos < size) {
    if (unknown && pos + 300 > out.length) { const n = new Uint8Array(out.length * 2); n.set(out); out = n; }
    const ps = pos & pbm;
    if (!bit(isMatch, (state << 4) + ps)) {
      const prev = pos ? out[pos - 1] : 0;
      const base = 0x300 * (((pos & lpm) << lc) + (prev >> (8 - lc)));
      let sym = 1;
      if (state >= 7) {
        let mb = out[pos - rep0 - 1];
        do {
          const mbit = (mb >> 7) & 1; mb <<= 1;
          const b = bit(lit, base + ((1 + mbit) << 8) + sym);
          sym = (sym << 1) | b;
          if (mbit !== b) break;
        } while (sym < 0x100);
      }
      while (sym < 0x100) sym = (sym << 1) | bit(lit, base + sym);
      out[pos++] = sym & 255;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let l;
    if (bit(isRep, state)) {
      if (pos === 0) throw new Error('LZMA: bad stream');
      if (!bit(isRepG0, state)) {
        if (!bit(isRep0Long, (state << 4) + ps)) { state = state < 7 ? 9 : 11; out[pos] = out[pos - rep0 - 1]; pos++; continue; }
      } else {
        let dist;
        if (!bit(isRepG1, state)) dist = rep1;
        else { if (!bit(isRepG2, state)) dist = rep2; else { dist = rep3; rep3 = rep2; } rep2 = rep1; }
        rep1 = rep0; rep0 = dist;
      }
      l = len(repLenD, ps); state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2; rep2 = rep1; rep1 = rep0;
      l = len(lenD, ps); state = state < 7 ? 7 : 10;
      const ls = l > 3 ? 3 : l;
      const slot = tree(posSlot, ls * 64, 6);
      if (slot < 4) rep0 = slot;
      else {
        const nd = (slot >> 1) - 1; let dist = ((2 | (slot & 1)) << nd) >>> 0;
        if (slot < 14) dist += rtree(posSpec, dist - slot, nd);
        else { dist += (direct(nd - 4) << 4) >>> 0; dist += rtree(align, 0, 4); }
        rep0 = dist >>> 0;
        if (rep0 === 0xFFFFFFFF) break; // end marker
      }
    }
    l += 2;
    if (rep0 >= pos) throw new Error('LZMA: bad distance');
    if (!unknown && pos + l > size) l = size - pos;
    for (let i = 0; i < l; i++, pos++) out[pos] = out[pos - rep0 - 1];
  }
  return out.subarray(0, pos);
}

function lzmaEncode(src) {
  const n = src.length, lc = 3, lp = 0, pb = 2, DICT = 1 << 23;
  const mk = (k) => { const a = new Uint16Array(k); a.fill(1024); return a; };
  const isMatch = mk(192), isRep = mk(12), isRepG0 = mk(12), isRep0Long = mk(192);
  const posSlot = mk(256), posSpec = mk(128), align = mk(16), lit = mk(0x300 << (lc + lp));
  const mkLen = () => ({ c: mk(2), low: mk(128), mid: mk(128), high: mk(256) });
  const lenE = mkLen(), repLenE = mkLen();
  let out = new Uint8Array(Math.max(1024, (n >> 1) + 1024)), op = 0;
  const push = (v) => { if (op >= out.length) { const t = new Uint8Array(out.length * 2); t.set(out); out = t; } out[op++] = v; };
  let low = 0, range = 0xFFFFFFFF, cache = 0, cacheSize = 1;
  function shiftLow() {
    if (low < 0xFF000000 || low >= 4294967296) {
      const carry = low >= 4294967296 ? 1 : 0; let t = cache;
      do { push((t + carry) & 255); t = 0xFF; } while (--cacheSize !== 0);
      cache = Math.floor(low / 16777216) & 255;
    }
    cacheSize++; low = (low % 16777216) * 256;
  }
  function enc(p, i, b) {
    const pr = p[i], bound = (range >>> 11) * pr;
    if (!b) { range = bound; p[i] = pr + ((2048 - pr) >>> 5); }
    else { low += bound; range = (range - bound) >>> 0; p[i] = pr - (pr >>> 5); }
    while (range < 16777216) { range = (range << 8) >>> 0; shiftLow(); }
  }
  function directBits(v, nb) {
    for (let i = nb - 1; i >= 0; i--) {
      range >>>= 1; if ((v >>> i) & 1) low += range;
      while (range < 16777216) { range = (range << 8) >>> 0; shiftLow(); }
    }
  }
  function tree(p, base, nb, sym) { let m = 1; for (let i = nb - 1; i >= 0; i--) { const b = (sym >> i) & 1; enc(p, base + m, b); m = (m << 1) | b; } }
  function rtree(p, base, nb, sym) { let m = 1; for (let i = 0; i < nb; i++) { const b = sym & 1; sym >>>= 1; enc(p, base + m, b); m = (m << 1) | b; } }
  function lenEnc(L, l, ps) {
    if (l < 8) { enc(L.c, 0, 0); tree(L.low, ps * 8, 3, l); }
    else if (l < 16) { enc(L.c, 0, 1); enc(L.c, 1, 0); tree(L.mid, ps * 8, 3, l - 8); }
    else { enc(L.c, 0, 1); enc(L.c, 1, 1); tree(L.high, 0, 8, l - 16); }
  }
  const HB = 16, head = new Int32Array(1 << HB).fill(-1), prev = new Int32Array(n + 1);
  const hash = (i) => Math.imul(src[i] | (src[i + 1] << 8) | (src[i + 2] << 16), 2654435761) >>> (32 - HB);
  const ins = (i) => { if (i + 2 < n) { const h = hash(i); prev[i] = head[h]; head[h] = i; } };
  let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0, pos = 0;
  while (pos < n) {
    const ps = pos & 3, maxLen = Math.min(273, n - pos);
    let repLen = 0;
    if (pos > rep0) { const s = pos - rep0 - 1; while (repLen < maxLen && src[s + repLen] === src[pos + repLen]) repLen++; }
    let ml = 0, md = 0;
    if (pos + 2 < n) {
      let c = head[hash(pos)], depth = 24;
      while (c >= 0 && depth-- > 0 && pos - c <= DICT) {
        if (src[c + ml] === src[pos + ml]) {
          let k = 0; while (k < maxLen && src[c + k] === src[pos + k]) k++;
          if (k > ml) { ml = k; md = pos - c - 1; if (k >= maxLen) break; }
        }
        c = prev[c];
      }
    }
    let adv = 1;
    if (repLen >= 2 && repLen + 2 >= ml) {
      enc(isMatch, (state << 4) + ps, 1); enc(isRep, state, 1); enc(isRepG0, state, 0); enc(isRep0Long, (state << 4) + ps, 1);
      lenEnc(repLenE, repLen - 2, ps); state = state < 7 ? 8 : 11; adv = repLen;
    } else if (ml >= 3 && !(ml === 3 && md >= 16384)) {
      enc(isMatch, (state << 4) + ps, 1); enc(isRep, state, 0);
      lenEnc(lenE, ml - 2, ps); state = state < 7 ? 7 : 10;
      const ls = ml - 2 > 3 ? 3 : ml - 2;
      const slot = md < 4 ? md : (((31 - Math.clz32(md)) << 1) | ((md >>> (30 - Math.clz32(md))) & 1));
      tree(posSlot, ls * 64, 6, slot);
      if (slot >= 4) {
        const fb = (slot >> 1) - 1, base = ((2 | (slot & 1)) << fb) >>> 0, red = md - base;
        if (slot < 14) rtree(posSpec, base - slot, fb, red);
        else { directBits(red >>> 4, fb - 4); rtree(align, 0, 4, red & 15); }
      }
      rep3 = rep2; rep2 = rep1; rep1 = rep0; rep0 = md; adv = ml;
    } else {
      enc(isMatch, (state << 4) + ps, 0);
      const prevB = pos ? src[pos - 1] : 0, base = 0x300 * (prevB >> (8 - lc));
      let sym = src[pos];
      if (state < 7) { let m = 1; for (let i = 7; i >= 0; i--) { const b = (sym >> i) & 1; enc(lit, base + m, b); m = (m << 1) | b; } }
      else {
        let mb = src[pos - rep0 - 1], offs = 0x100; sym |= 0x100;
        do { mb <<= 1; enc(lit, base + offs + (mb & offs) + (sym >> 8), (sym >> 7) & 1); sym <<= 1; offs &= ~(mb ^ sym); } while (sym < 0x10000);
      }
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
    }
    for (let i = 0; i < adv; i++) ins(pos + i);
    pos += adv;
  }
  for (let i = 0; i < 5; i++) shiftLow();
  const res = new Uint8Array(9 + op), dv = new DataView(res.buffer);
  res[0] = (pb * 5 + lp) * 9 + lc; dv.setUint32(1, DICT, true); dv.setInt32(5, n, true);
  res.set(out.subarray(0, op), 9);
  return res;
}

/* ───────────── container (.sc wrapper) ───────────── */
const ZMAGIC = [0x28, 0xB5, 0x2F, 0xFD];
function findZ(u8, from, to) {
  for (let i = from; i < Math.min(to, u8.length - 3); i++) if (u8[i] === 0x28 && u8[i + 1] === 0xB5 && u8[i + 2] === 0x2F && u8[i + 3] === 0xFD) return i;
  return -1;
}
function zstdDecode(u8) {
  const z = (typeof fzstd !== 'undefined') ? fzstd : (typeof require === 'function' ? require('./fzstd.js') : null);
  if (!z) throw new Error('ZSTD decoder missing');
  return z.decompress(u8);
}
function zstdStore(data) { // valid zstd frame made of raw blocks (no compression)
  const w = new W(data.length + 64);
  w.bytes(ZMAGIC); w.u8(0xA0); w.u32(data.length);
  const BS = 65536; let p = 0;
  if (!data.length) { w.u8(1); w.u8(0); w.u8(0); }
  while (p < data.length) {
    const n = Math.min(BS, data.length - p), last = p + n >= data.length ? 1 : 0, hdr = last | (0 << 1) | (n << 3);
    w.u8(hdr & 255); w.u8((hdr >> 8) & 255); w.u8((hdr >> 16) & 255); w.bytes(data.subarray(p, p + n)); p += n;
  }
  return w.out();
}
function isSC2(u8) { // SC2 files carry a plain "START" marker after the compressed block
  const s = [0x53, 0x54, 0x41, 0x52, 0x54];
  outer: for (let i = 26; i < u8.length - 5; i++) { for (let k = 0; k < 5; k++) if (u8[i + k] !== s[k]) continue outer; return true; }
  return false;
}
/** → { data:Uint8Array, info:{kind, prefix:Uint8Array} } */
function unpack(u8) {
  if (u8[0] === 0x5D && u8[1] === 0 && u8[2] === 0) return { data: lzmaDecode(u8, 0), info: { kind: 'lzma', prefix: new Uint8Array(0) } };
  if (u8[0] === 0x53 && u8[1] === 0x43) { // 'SC'
    const hl = new DataView(u8.buffer, u8.byteOffset).getUint32(6, false);
    const off = 10 + hl;
    if (u8[off] === 0x53 && u8[off + 1] === 0x43 && u8[off + 2] === 0x4C && u8[off + 3] === 0x5A) throw new Error('This file uses LZHAM compression ("SCLZ"), which SC Studio cannot read yet.');
    const z = findZ(u8, off, off + 12);
    if (z >= 0) return { data: zstdDecode(u8.subarray(z)), info: { kind: 'zstd', prefix: u8.slice(0, z) } };
    return { data: lzmaDecode(u8, off), info: { kind: 'sc', prefix: u8.slice(0, off), version: new DataView(u8.buffer, u8.byteOffset).getUint32(2, false) } };
  }
  if (u8[0] === 0x53 && u8[1] === 0x69 && u8[2] === 0x67 && u8[3] === 0x3A) return { data: lzmaDecode(u8, 68), info: { kind: 'sig', prefix: u8.slice(0, 68) } };
  return { data: u8, info: { kind: 'none', prefix: new Uint8Array(0) } };
}
function pack(data, info) {
  info = info || { kind: 'sc' };
  const kind = info.kind || 'sc';
  if (kind === 'none') return data;
  if (kind === 'zstd') {
    const body = zstdStore(data), pre = info.prefix.slice();
    const w = new W(pre.length + body.length); w.bytes(pre); w.bytes(body);
    const o = w.out(); if (o.length > 26) o.set(md5(body), 10); return o.slice();
  }
  const comp = lzmaEncode(data);
  if (kind === 'lzma') return comp;
  if (kind === 'sig') { const w = new W(comp.length + 68); w.bytes(info.prefix && info.prefix.length === 68 ? info.prefix : new Uint8Array(68)); w.bytes(comp); return w.out().slice(); }
  const w = new W(comp.length + 26);
  w.u8(0x53); w.u8(0x43); w.u8(0); w.u8(0); w.u8(0); w.u8(info.version || 1); w.u8(0); w.u8(0); w.u8(0); w.u8(16);
  w.bytes(md5(comp)); w.bytes(comp);
  return w.out().slice();
}

/* ───────────── pixels ───────────── */
const BPP = { 0: 4, 1: 4, 2: 2, 3: 2, 4: 2, 6: 2, 9: 2, 10: 1 };
const FORMAT_NAMES = { 0: 'RGBA8888', 1: 'RGBA8888', 2: 'RGBA4444', 3: 'RGBA5551', 4: 'RGB565', 6: 'LA88 (gray+alpha)', 9: 'RGBA4444', 10: 'L8 (gray)' };
const bppOf = (code) => BPP[code] || 4;
const TEX_TAGS = [1, 16, 19, 24, 27, 28, 29, 34];
const isBlocked = (tag) => tag === 27 || tag === 28 || tag === 29;

function deinterlace(src, w, h, bpp, inverse) { // 32x32 block order <-> linear, bytes
  const out = new Uint8Array(src.length); let pi = 0;
  for (let y0 = 0; y0 < h; y0 += 32) {
    const sbh = Math.min(y0 + 32, h) - y0;
    for (let x0 = 0; x0 < w; x0 += 64) {
      const sbw = Math.min(w - x0, 64); let rem = sbw, bi = 0;
      for (let j = x0; j < x0 + sbw; j += 32) {
        const step = Math.min(rem, 32); rem -= step; let ai = j + y0 * w;
        for (let k = 0; k < sbh; k++) {
          const a = ai * bpp, b = (pi + bi) * bpp, len = step * bpp;
          if (inverse) out.set(src.subarray(a, a + len), b); else out.set(src.subarray(b, b + len), a);
          ai += w; bi += step;
        }
      }
      pi += sbw * sbh;
    }
  }
  return out;
}
function decodePixels(raw, code, w, h) { // raw (linear, file order) → RGBA Uint8ClampedArray
  const n = w * h, out = new Uint8ClampedArray(n * 4);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  switch (code) {
    case 2: case 9: for (let i = 0; i < n; i++) { const v = dv.getUint16(i * 2, true); out[i * 4] = ((v >> 12) & 15) * 17; out[i * 4 + 1] = ((v >> 8) & 15) * 17; out[i * 4 + 2] = ((v >> 4) & 15) * 17; out[i * 4 + 3] = (v & 15) * 17; } break;
    case 3: for (let i = 0; i < n; i++) { const v = dv.getUint16(i * 2, true); out[i * 4] = ((v >> 11) & 31) * 255 / 31; out[i * 4 + 1] = ((v >> 6) & 31) * 255 / 31; out[i * 4 + 2] = ((v >> 1) & 31) * 255 / 31; out[i * 4 + 3] = (v & 1) * 255; } break;
    case 4: for (let i = 0; i < n; i++) { const v = dv.getUint16(i * 2, true); out[i * 4] = ((v >> 11) & 31) * 255 / 31; out[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63; out[i * 4 + 2] = (v & 31) * 255 / 31; out[i * 4 + 3] = 255; } break;
    case 6: for (let i = 0; i < n; i++) { const l = raw[i * 2]; out[i * 4] = l; out[i * 4 + 1] = l; out[i * 4 + 2] = l; out[i * 4 + 3] = raw[i * 2 + 1]; } break;
    case 10: for (let i = 0; i < n; i++) { const l = raw[i]; out[i * 4] = l; out[i * 4 + 1] = l; out[i * 4 + 2] = l; out[i * 4 + 3] = 255; } break;
    default: out.set(raw.subarray(0, n * 4));
  }
  return out;
}
function encodePixels(rgba, code, w, h) { // RGBA → linear file-order bytes
  const n = w * h, bpp = bppOf(code), out = new Uint8Array(n * bpp), dv = new DataView(out.buffer);
  switch (code) {
    case 2: case 9: for (let i = 0; i < n; i++) dv.setUint16(i * 2, ((rgba[i * 4] >> 4) << 12) | ((rgba[i * 4 + 1] >> 4) << 8) | ((rgba[i * 4 + 2] >> 4) << 4) | (rgba[i * 4 + 3] >> 4), true); break;
    case 3: for (let i = 0; i < n; i++) dv.setUint16(i * 2, ((rgba[i * 4] >> 3) << 11) | ((rgba[i * 4 + 1] >> 3) << 6) | ((rgba[i * 4 + 2] >> 3) << 1) | (rgba[i * 4 + 3] >> 7), true); break;
    case 4: for (let i = 0; i < n; i++) dv.setUint16(i * 2, ((rgba[i * 4] >> 3) << 11) | ((rgba[i * 4 + 1] >> 2) << 5) | (rgba[i * 4 + 2] >> 3), true); break;
    case 6: for (let i = 0; i < n; i++) { out[i * 2] = Math.round(rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114); out[i * 2 + 1] = rgba[i * 4 + 3]; } break;
    case 10: for (let i = 0; i < n; i++) out[i] = Math.round(rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114); break;
    default: out.set(rgba.subarray(0, n * 4));
  }
  return out;
}
function makeTex(w, h, code, rgba) {
  return { kind: 'tex', tag: 1, ttag: 27, code: code === undefined ? 0 : code, w, h, rgba: rgba || new Uint8ClampedArray(w * h * 4), raw: null, rawTag: 0, dirty: true, missing: false };
}

/* ───────────── document ───────────── */
const TEXT_TAGS = [7, 15, 20, 21, 25, 33, 43, 44];
function newDoc() {
  return {
    kind: 'doc', exports: [], textures: [], shapes: [], movieClips: [], textFields: [], matrices: [], colors: [], others: [],
    flags: { lowres: false, multires: false, texFile: false }, h7: 0, h8: 0, h9: 0, info: { main: null, tex: null }, dirtyMatrices: new Map(), _mk: null, _ck: null,
  };
}
function ensureExtras(doc) {
  doc.matrices.forEach((m) => { m.length = 6; });
}
function parseMain(main) {
  const r = new R(main), doc = newDoc();
  r.u16(); r.u16(); r.u16(); r.u16(); r.u16(); r.u16(); // counts (recomputed on save)
  doc.h7 = r.u8(); doc.h8 = r.i16(); doc.h9 = r.i16();
  const ne = r.u16(), ids = []; for (let i = 0; i < ne; i++) ids.push(r.u16());
  ids.forEach((id) => doc.exports.push({ id, name: r.ascii() }));
  while (r.left > 0) {
    const tag = r.u8(), size = r.i32(), start = r.p, end = start + size;
    if (size < 0 || end > main.length) throw new Error('Corrupt tag ' + tag + ' (size ' + size + ')');
    if (tag === 0) break;
    if (TEX_TAGS.includes(tag)) {
      const code = r.u8(), w = r.i16(), h = r.i16(), t = makeTex(w, h, code, null);
      t.tag = tag; t.ttag = tag; t.dirty = false;
      if (size > 5) { t.raw = r.bytes(w * h * bppOf(code)); t.rawTag = tag; t.rgba = decodePixels(isBlocked(tag) ? deinterlace(t.raw, w, h, bppOf(code), false) : t.raw, code, w, h); }
      else t.missing = true;
      doc.textures.push(t);
    } else if (tag === 2 || tag === 18) doc.shapes.push(parseShape(r, tag, end));
    else if ([3, 10, 12, 14, 35].includes(tag)) doc.movieClips.push(parseClip(r, tag, end));
    else if (TEXT_TAGS.includes(tag)) doc.textFields.push(parseText(r, tag, end));
    else if (tag === 8) { const m = []; for (let i = 0; i < 6; i++) m.push(r.i32()); doc.matrices.push([m[0] / 1024, m[1] / 1024, m[2] / 1024, m[3] / 1024, m[4] / 20, m[5] / 20]); }
    else if (tag === 9) { const c = {}; for (const k of ['ra', 'ga', 'ba', 'am', 'rm', 'gm', 'bm']) c[k] = r.u8(); doc.colors.push(c); }
    else if (tag === 23) doc.flags.lowres = true;
    else if (tag === 26) doc.flags.texFile = true;
    else if (tag === 30) doc.flags.multires = true;
    else if (tag === 36) throw new Error('This file uses tag 36 (extended matrices), which is not supported yet.');
    else doc.others.push({ tag, raw: r.bytes(size).slice() });
    r.p = end;
  }
  return doc;
}
function parseShape(r, tag, end) {
  const s = { kind: 'shape', tag, id: r.i16(), parts: [], total: 0 };
  r.i16(); // command count
  s.total = tag === 18 ? r.i16() : 0;
  for (;;) {
    const t = r.u8(), size = r.i32(), e = r.p + size;
    if (t === 0) break;
    if (t === 4 || t === 17 || t === 22) {
      const c = { tag: t, tex: r.u8(), xy: [], uv: [] }, vc = t === 4 ? 4 : r.u8();
      for (let i = 0; i < vc; i++) c.xy.push([r.i32() / 20, r.i32() / 20]);
      for (let i = 0; i < vc; i++) c.uv.push([r.u16(), r.u16()]);
      s.parts.push(c);
    } else s.parts.push({ tag: t, raw: r.bytes(size).slice() });
    r.p = e;
  }
  return s;
}
function parseClip(r, tag, end) {
  const startP = r.p;
  const mc = { kind: 'mc', tag, id: r.i16(), fps: 30, children: [], frames: [], extras: [], raw: null };
  if (tag === 14 || tag === 3) { mc.raw = r.b.slice(startP, end); mc.fps = r.b[startP + 2]; r.p = end; return mc; }
  mc.fps = r.u8(); r.i16();
  const nd = r.i32(), data = [];
  for (let i = 0; i < nd; i++) data.push([r.u16(), r.u16(), r.u16()]);
  const nc = r.i16(), ids = [], bl = [];
  for (let i = 0; i < nc; i++) ids.push(r.i16());
  for (let i = 0; i < nc; i++) bl.push(tag === 12 || tag === 35 ? r.u8() : 0);
  for (let i = 0; i < nc; i++) mc.children.push({ id: ids[i], blend: bl[i], name: r.ascii() });
  let di = 0;
  for (;;) {
    const t = r.u8(), size = r.i32(), e = r.p + size;
    if (t === 0) break;
    if (t === 11) { const cnt = r.i16(), label = r.ascii(); mc.frames.push({ label, els: data.slice(di, di + cnt) }); di += cnt; }
    else mc.extras.push({ tag: t, raw: r.bytes(size).slice() });
    r.p = e;
  }
  return mc;
}
function parseText(r, tag, end) {
  const startP = r.p, t = { kind: 'text', tag, id: r.i16(), raw: r.b.slice(startP, end), font: '', box: [0, 0, 100, 30], text: '' };
  try {
    t.font = r.ascii(); r.i32(); r.p += 4; r.u8(); r.u8();
    t.box = [r.i16(), r.i16(), r.i16(), r.i16()]; r.u8(); t.text = r.ascii() || '';
  } catch (e) { /* keep defaults */ }
  r.p = end;
  return t;
}
function parseTex(doc, tex) {
  const r = new R(tex); let i = 0;
  while (r.left > 0) {
    const tag = r.u8(), size = r.i32(), end = r.p + size;
    if (tag === 0) break;
    let t = doc.textures[i++];
    if (!t) { t = makeTex(0, 0, 0, null); t.dirty = false; t.missing = true; doc.textures.push(t); }
    if (TEX_TAGS.includes(tag)) {
      const code = r.u8(), w = r.i16(), h = r.i16();
      t.ttag = tag; t.code = code; t.w = w; t.h = h; t.missing = false; t.dirty = false;
      t.raw = r.bytes(w * h * bppOf(code)); t.rawTag = tag;
      t.rgba = decodePixels(isBlocked(tag) ? deinterlace(t.raw, w, h, bppOf(code), false) : t.raw, code, w, h);
    } else { t.unsupported = { tag, raw: r.b.slice(r.p - 5, end) }; t.missing = true; }
    r.p = end;
  }
}
/** Load .sc (+ optional _tex.sc). Both are raw file bytes. */
function load(mainBytes, texBytes) {
  const m = unpack(mainBytes);
  let doc;
  try { doc = parseMain(m.data); }
  catch (e) { if (isSC2(mainBytes)) throw new Error('This looks like an SC2 file (new Supercell format). Only classic SC files are supported.'); throw e; }
  doc.info.main = m.info;
  if (texBytes) { const t = unpack(texBytes); doc.info.tex = t.info; parseTex(doc, t.data); }
  return doc;
}

/* ───────────── model helpers ───────────── */
const ID = [1, 0, 0, 1, 0, 0];
const IDC = { ra: 0, ga: 0, ba: 0, am: 255, rm: 255, gm: 255, bm: 255 };
const M = {
  mul(p, c) { return [p[0] * c[0] + p[2] * c[1], p[1] * c[0] + p[3] * c[1], p[0] * c[2] + p[2] * c[3], p[1] * c[2] + p[3] * c[3], p[0] * c[4] + p[2] * c[5] + p[4], p[1] * c[4] + p[3] * c[5] + p[5]]; },
  inv(m) { const d = m[0] * m[3] - m[1] * m[2] || 1e-9; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; },
  pt(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
  decompose(m) {
    const sx = Math.hypot(m[0], m[1]) || 1e-9, rot = Math.atan2(m[1], m[0]), det = m[0] * m[3] - m[1] * m[2];
    const sy = det / sx, shear = det ? (m[0] * m[2] + m[1] * m[3]) / det : 0;
    return { x: m[4], y: m[5], sx, sy, rot, shear };
  },
  compose(p) {
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    return [p.sx * c, p.sx * s, p.shear * p.sy * c - p.sy * s, p.shear * p.sy * s + p.sy * c, p.x, p.y];
  },
};
function mKey(m) { return m.map((v) => Math.round(v * 1024) / 1024).join(','); }
function cKey(c) { return c.ra + ',' + c.ga + ',' + c.ba + ',' + c.am + ',' + c.rm + ',' + c.gm + ',' + c.bm; }
/** Index of an identical matrix in the pool, or append a new one. Existing matrices are never edited in place (they are shared). */
function matIndex(doc, m) {
  if (!doc._mk || doc._mk.n !== doc.matrices.length) { doc._mk = { n: doc.matrices.length, map: new Map() }; doc.matrices.forEach((x, i) => { const k = mKey(x); if (!doc._mk.map.has(k)) doc._mk.map.set(k, i); }); }
  const k = mKey(m);
  if (doc._mk.map.has(k)) return doc._mk.map.get(k);
  if (doc.matrices.length >= 65534) throw new Error('Matrix table is full (65534).');
  doc.matrices.push(m.map((v) => Math.round(v * 1024) / 1024 === v ? v : Math.round(v * 1024) / 1024)); doc._mk.n = doc.matrices.length; doc._mk.map.set(k, doc.matrices.length - 1);
  return doc.matrices.length - 1;
}
function colIndex(doc, c) {
  if (!doc._ck || doc._ck.n !== doc.colors.length) { doc._ck = { n: doc.colors.length, map: new Map() }; doc.colors.forEach((x, i) => { const k = cKey(x); if (!doc._ck.map.has(k)) doc._ck.map.set(k, i); }); }
  const k = cKey(c);
  if (doc._ck.map.has(k)) return doc._ck.map.get(k);
  if (doc.colors.length >= 65534) throw new Error('Color table is full.');
  doc.colors.push({ ...c }); doc._ck.n = doc.colors.length; doc._ck.map.set(k, doc.colors.length - 1);
  return doc.colors.length - 1;
}
const getMat = (doc, i) => (i === 0xFFFF || !doc.matrices[i] ? ID : doc.matrices[i]);
const getCol = (doc, i) => (i === 0xFFFF || !doc.colors[i] ? IDC : doc.colors[i]);
function byId(doc, id) {
  if (!doc._idm) { doc._idm = new Map(); }
  const key = doc.shapes.length + ':' + doc.movieClips.length + ':' + doc.textFields.length;
  if (doc._idk !== key) { doc._idk = key; doc._idm.clear(); doc.shapes.forEach((o) => doc._idm.set(o.id, o)); doc.textFields.forEach((o) => doc._idm.set(o.id, o)); doc.movieClips.forEach((o) => doc._idm.set(o.id, o)); }
  return doc._idm.get(id);
}
function nextId(doc) {
  let m = 0; for (const l of [doc.shapes, doc.movieClips, doc.textFields]) for (const o of l) m = Math.max(m, o.id);
  return m + 1;
}
function nameOf(doc, id) { const e = doc.exports.find((x) => x.id === id); return e ? e.name : null; }

/* usage / compaction */
function compact(doc) {
  const um = new Set(), uc = new Set();
  doc.movieClips.forEach((mc) => mc.frames.forEach((f) => f.els.forEach((e) => { um.add(e[1]); uc.add(e[2]); })));
  const mm = new Map(), cm = new Map(), nm = [], nc = [];
  doc.matrices.forEach((m, i) => { if (um.has(i)) { mm.set(i, nm.length); nm.push(m); } });
  doc.colors.forEach((c, i) => { if (uc.has(i)) { cm.set(i, nc.length); nc.push(c); } });
  doc.movieClips.forEach((mc) => mc.frames.forEach((f) => f.els.forEach((e) => { if (mm.has(e[1])) e[1] = mm.get(e[1]); if (cm.has(e[2])) e[2] = cm.get(e[2]); })));
  const removed = doc.matrices.length - nm.length + doc.colors.length - nc.length;
  doc.matrices = nm; doc.colors = nc; doc._mk = null; doc._ck = null;
  return removed;
}

/* ───────────── writer ───────────── */
function tag(w, t, body) { w.u8(t); w.i32(body.length); w.bytes(body); }
function encShape(s) {
  const w = new W(256), cmds = s.parts.filter((p) => p.xy);
  w.i16(s.id); w.i16(cmds.length); if (s.tag === 18) w.i16(s.total || cmds.reduce((a, c) => a + c.xy.length, 0));
  s.parts.forEach((p) => {
    if (!p.xy) { tag(w, p.tag, p.raw); return; }
    const b = new W(64), t = p.xy.length === 4 && p.tag === 4 ? 4 : (p.tag === 4 ? 22 : p.tag);
    b.u8(p.tex); if (t !== 4) b.u8(p.xy.length);
    p.xy.forEach((v) => { b.i32(Math.round(v[0] * 20)); b.i32(Math.round(v[1] * 20)); });
    p.uv.forEach((v) => { b.u16(Math.max(0, Math.min(65535, Math.round(v[0])))); b.u16(Math.max(0, Math.min(65535, Math.round(v[1])))); });
    tag(w, t, b.out());
  });
  w.u8(0); w.i32(0);
  return w.out();
}
function encClip(mc) {
  const w = new W(256);
  if (mc.raw) return mc.raw;
  const has = mc.tag === 12 || mc.tag === 35, flat = [];
  mc.frames.forEach((f) => f.els.forEach((e) => flat.push(e)));
  w.i16(mc.id); w.u8(mc.fps); w.i16(mc.frames.length); w.i32(flat.length);
  flat.forEach((e) => { w.u16(e[0]); w.u16(e[1]); w.u16(e[2]); });
  w.i16(mc.children.length);
  mc.children.forEach((c) => w.i16(c.id));
  if (has) mc.children.forEach((c) => w.u8(c.blend || 0));
  mc.children.forEach((c) => w.ascii(c.name));
  mc.frames.forEach((f) => { const b = new W(16); b.i16(f.els.length); b.ascii(f.label); tag(w, 11, b.out()); });
  (mc.extras || []).forEach((x) => tag(w, x.tag, x.raw));
  w.u8(0); w.i32(0);
  return w.out();
}
/** → { main:Uint8Array (decompressed), tex:Uint8Array|null } */
function build(doc, opts) {
  opts = opts || {};
  if (opts.optimize !== false) compact(doc);
  const ext = doc.flags.texFile, w = new W(1 << 16), tw = ext ? new W(1 << 20) : null;
  const clips = doc.movieClips;
  w.u16(doc.shapes.length); w.u16(clips.length); w.u16(doc.textures.length); w.u16(doc.textFields.length); w.u16(doc.matrices.length); w.u16(doc.colors.length);
  w.u8(doc.h7); w.i16(doc.h8); w.i16(doc.h9);
  w.u16(doc.exports.length); doc.exports.forEach((e) => w.u16(e.id)); doc.exports.forEach((e) => w.ascii(e.name));
  if (doc.flags.lowres) tag(w, 23, new Uint8Array(0));
  if (!doc.flags.lowres && doc.flags.multires) tag(w, 30, new Uint8Array(0));
  if (ext) tag(w, 26, new Uint8Array(0));
  doc.textures.forEach((t) => {
    if (t.unsupported) { if (tw) tw.bytes(t.unsupported.raw); const b = new W(8); b.u8(0); b.i16(t.w); b.i16(t.h); tag(w, t.tag, b.out()); return; }
    const head = new W(8); head.u8(t.code); head.i16(t.w); head.i16(t.h);
    const wtag = ext ? t.ttag : t.tag;
    let px = null;
    if (!t.missing) {
      if (!t.dirty && t.raw && t.rawTag === wtag) px = t.raw;
      else { const lin = encodePixels(t.rgba, t.code, t.w, t.h); px = isBlocked(wtag) ? deinterlace(lin, t.w, t.h, bppOf(t.code), true) : lin; }
    }
    if (ext) { tag(w, t.tag, head.out()); if (px) { const b = new W(px.length + 8); b.bytes(head.out()); b.bytes(px); tag(tw, t.ttag, b.out()); } }
    else { const b = new W((px ? px.length : 0) + 8); b.bytes(head.out()); if (px) b.bytes(px); tag(w, t.tag, b.out()); }
  });
  doc.shapes.forEach((s) => tag(w, s.tag, encShape(s)));
  doc.textFields.forEach((t) => tag(w, t.tag, t.raw));
  doc.matrices.forEach((m) => { const b = new W(24); for (let i = 0; i < 4; i++) b.i32(Math.round(m[i] * 1024)); b.i32(Math.round(m[4] * 20)); b.i32(Math.round(m[5] * 20)); tag(w, 8, b.out()); });
  doc.colors.forEach((c) => { const b = new W(8); ['ra', 'ga', 'ba', 'am', 'rm', 'gm', 'bm'].forEach((k) => b.u8(c[k])); tag(w, 9, b.out()); });
  clips.forEach((mc) => tag(w, mc.tag, encClip(mc)));
  doc.others.forEach((o) => tag(w, o.tag, o.raw));
  w.u8(0); w.i32(0);
  let tex = null; if (tw) { tw.u8(0); tw.i32(0); tex = tw.out(); }
  return { main: w.out(), tex };
}
/** Full save: returns { main, tex } as final compressed file bytes. */
function save(doc, opts) {
  const b = build(doc, opts);
  const mi = doc.info.main || { kind: 'sc' }, ti = doc.info.tex || mi;
  return { main: pack(b.main, mi), tex: b.tex ? pack(b.tex, ti) : null };
}

/* ───────────── demo document ───────────── */
function demo() {
  const doc = newDoc(), N = 256, px = new Uint8ClampedArray(N * N * 4);
  const put = (x, y, r, g, b, a) => { const i = (y * N + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a; };
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { // ball
    const dx = x - 31.5, dy = y - 31.5, d = Math.hypot(dx, dy);
    if (d < 30) { const l = 1 - Math.hypot(dx + 10, dy + 10) / 60; put(x, y, 230 * l + 25, 50 * l + 20, 60 * l + 20, 255); }
  }
  for (let y = 0; y < 64; y++) for (let x = 64; x < 128; x++) { // box
    const e = Math.min(x - 64, 127 - x, y, 63 - y); if (e >= 3) put(x, y, 60 + (y * 2), 120 + e, 235, 255); else put(x, y, 20, 30, 80, 255);
  }
  for (let y = 0; y < 64; y++) for (let x = 128; x < 192; x++) { // triangle
    const t = y / 63, half = t * 30; if (Math.abs(x - 159.5) <= half) put(x, y, 250, 200 - t * 60 | 0, 30, 255);
  }
  const t = makeTex(N, N, 0, px); doc.textures.push(t);
  const quad = (u0, v0, u1, v1, hw, hh) => ({ tag: 22, tex: 0, xy: [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]], uv: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map((p) => [Math.round(p[0] / N * 65535), Math.round(p[1] / N * 65535)]) });
  const mk = (id, c) => ({ kind: 'shape', tag: 18, id, parts: [c], total: 4 });
  doc.shapes.push(mk(1, quad(0, 0, 64, 64, 32, 32)), mk(2, quad(64, 0, 128, 64, 32, 32)), mk(3, quad(128, 0, 192, 64, 32, 32)));
  const bounce = { kind: 'mc', tag: 12, id: 10, fps: 30, children: [{ id: 1, blend: 0, name: 'ball' }], frames: [], extras: [], raw: null };
  const spin = { kind: 'mc', tag: 12, id: 11, fps: 30, children: [{ id: 2, blend: 0, name: 'box' }], frames: [], extras: [], raw: null };
  for (let f = 0; f < 24; f++) {
    const t01 = f / 24, y = -Math.abs(Math.sin(t01 * Math.PI)) * 70, sq = 1 + 0.25 * Math.pow(1 - Math.abs(Math.sin(t01 * Math.PI)), 6);
    bounce.frames.push({ label: f === 0 ? 'start' : null, els: [[0, matIndex(doc, [1 / sq * 1.0, 0, 0, sq, 0, y]), 0xFFFF]] });
    const a = t01 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    spin.frames.push({ label: f === 0 ? 'start' : null, els: [[0, matIndex(doc, [c, s, -s, c, 0, 0]), colIndex(doc, { ra: 0, ga: 0, ba: 0, am: 255 - Math.round(60 * Math.abs(Math.sin(a))), rm: 255, gm: 255, bm: 255 })]] });
  }
  const scene = { kind: 'mc', tag: 12, id: 12, fps: 30, children: [{ id: 10, blend: 0, name: 'ballClip' }, { id: 11, blend: 0, name: 'boxClip' }, { id: 3, blend: 0, name: 'star' }], frames: [], extras: [], raw: null };
  for (let f = 0; f < 24; f++) scene.frames.push({ label: f === 0 ? 'idle' : null, els: [[0, matIndex(doc, [1, 0, 0, 1, -110, 30]), 0xFFFF], [1, matIndex(doc, [1, 0, 0, 1, 110, 10]), 0xFFFF], [2, matIndex(doc, [1, 0, 0, 1, 0, -50 + Math.sin(f / 24 * Math.PI * 2) * 10]), 0xFFFF]] });
  doc.movieClips.push(bounce, spin, scene);
  doc.exports.push({ id: 10, name: 'bounce' }, { id: 11, name: 'spin' }, { id: 12, name: 'scene' });
  doc.info.main = { kind: 'sc', prefix: new Uint8Array(0), version: 1 };
  return doc;
}

function attachTex(doc, bytes) { const t = unpack(bytes); doc.info.tex = t.info; parseTex(doc, t.data); }
const SC = {
  attachTex, R, W, md5, lzmaDecode, lzmaEncode, unpack, pack, zstdStore, load, build, save, compact, demo, newDoc, makeTex,
  decodePixels, encodePixels, deinterlace, bppOf, FORMAT_NAMES, TEX_TAGS, isBlocked,
  M, ID, IDC, matIndex, colIndex, getMat, getCol, byId, nextId, nameOf,
};
if (typeof module !== 'undefined' && module.exports) module.exports = SC; else root.SC = SC;
})(typeof self !== 'undefined' ? self : this);
