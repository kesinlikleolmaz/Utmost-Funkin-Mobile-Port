/* SC Studio renderer: draws shapes / movieclips from an SC document onto a 2D canvas. */
const Rn = (() => {
  const { M, ID, IDC } = SC;
  const cache = new WeakMap();
  function texCanvas(t) {
    if (!t || !t.rgba || t.missing || !t.w || !t.h) return null;
    const e = cache.get(t);
    if (e && e.rgba === t.rgba && e.w === t.w && e.h === t.h) return e.cv;
    const cv = document.createElement('canvas'); cv.width = t.w; cv.height = t.h;
    cv.getContext('2d').putImageData(new ImageData(t.rgba, t.w, t.h), 0, 0);
    cache.set(t, { rgba: t.rgba, w: t.w, h: t.h, cv });
    return cv;
  }
  const isId = (c) => c.rm === 255 && c.gm === 255 && c.bm === 255 && !c.ra && !c.ga && !c.ba;
  const comb = (a, b) => (a === IDC ? b : b === IDC ? a : {
    rm: a.rm * b.rm / 255, gm: a.gm * b.gm / 255, bm: a.bm * b.bm / 255, am: a.am * b.am / 255,
    ra: Math.min(255, a.rm * b.ra / 255 + a.ra), ga: Math.min(255, a.gm * b.ga / 255 + a.ga), ba: Math.min(255, a.bm * b.ba / 255 + a.ba),
  });

  function affine(s, d) { // maps source triangle s → destination triangle d; returns [a,b,c,d,e,f] or null
    const dx1 = s[1][0] - s[0][0], dy1 = s[1][1] - s[0][1], dx2 = s[2][0] - s[0][0], dy2 = s[2][1] - s[0][1];
    const det = dx1 * dy2 - dx2 * dy1; if (Math.abs(det) < 1e-9) return null;
    const ex1 = d[1][0] - d[0][0], ex2 = d[2][0] - d[0][0], fy1 = d[1][1] - d[0][1], fy2 = d[2][1] - d[0][1];
    const a = (ex1 * dy2 - ex2 * dy1) / det, c = (dx1 * ex2 - dx2 * ex1) / det;
    const b = (fy1 * dy2 - fy2 * dy1) / det, dd = (dx1 * fy2 - dx2 * fy1) / det;
    return [a, b, c, dd, d[0][0] - a * s[0][0] - c * s[0][1], d[0][1] - b * s[0][0] - dd * s[0][1]];
  }
  function paintCmds(ctx, doc, shape, m, alpha) {
    ctx.globalAlpha = alpha;
    for (const p of shape.parts) {
      if (!p.xy) continue;
      const tex = doc.textures[p.tex], cv = texCanvas(tex), n = p.xy.length;
      const dst = p.xy.map((v) => M.pt(m, v[0], v[1]));
      if (!cv) { // texture missing: draw a hatched placeholder
        ctx.save(); ctx.beginPath(); dst.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath();
        ctx.fillStyle = 'rgba(255,0,200,.25)'; ctx.fill(); ctx.strokeStyle = '#f0c'; ctx.lineWidth = 1 / Math.max(.01, Math.hypot(ctx.getTransform().a, ctx.getTransform().b)); ctx.stroke(); ctx.restore(); continue;
      }
      const uv = p.uv.map((u) => [u[0] / 65535 * tex.w, u[1] / 65535 * tex.h]);
      let done = false;
      if (n === 4) {
        const xs = new Set(uv.map((u) => Math.round(u[0]))), ys = new Set(uv.map((u) => Math.round(u[1])));
        const para = Math.abs(dst[0][0] + dst[2][0] - dst[1][0] - dst[3][0]) < 0.02 && Math.abs(dst[0][1] + dst[2][1] - dst[1][1] - dst[3][1]) < 0.02;
        if (xs.size === 2 && ys.size === 2 && para) {
          const T = affine([uv[0], uv[1], uv[2]], [dst[0], dst[1], dst[2]]);
          if (T) {
            const x0 = Math.min(...uv.map((u) => u[0])), y0 = Math.min(...uv.map((u) => u[1])), x1 = Math.max(...uv.map((u) => u[0])), y1 = Math.max(...uv.map((u) => u[1]));
            ctx.save(); ctx.transform(...T); if (x1 > x0 && y1 > y0) ctx.drawImage(cv, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0); ctx.restore(); done = true;
          }
        }
      }
      if (!done) for (let i = 1; i < n - 1; i++) {
        const T = affine([uv[0], uv[i], uv[i + 1]], [dst[0], dst[i], dst[i + 1]]); if (!T) continue;
        ctx.save(); ctx.beginPath(); ctx.moveTo(dst[0][0], dst[0][1]); ctx.lineTo(dst[i][0], dst[i][1]); ctx.lineTo(dst[i + 1][0], dst[i + 1][1]); ctx.closePath(); ctx.clip();
        ctx.transform(...T); ctx.drawImage(cv, 0, 0); ctx.restore();
      }
    }
  }
  let tmp = null;
  function paintTinted(ctx, doc, shape, m, col, alpha) {
    const base = ctx.getTransform(), W = ctx.canvas.width, H = ctx.canvas.height, bb = [1e9, 1e9, -1e9, -1e9];
    shape.parts.forEach((p) => p.xy && p.xy.forEach((v) => { const q = M.pt(m, v[0], v[1]), d = base.transformPoint({ x: q[0], y: q[1] }); bb[0] = Math.min(bb[0], d.x); bb[1] = Math.min(bb[1], d.y); bb[2] = Math.max(bb[2], d.x); bb[3] = Math.max(bb[3], d.y); }));
    const x0 = Math.max(0, Math.floor(bb[0]) - 1), y0 = Math.max(0, Math.floor(bb[1]) - 1), x1 = Math.min(W, Math.ceil(bb[2]) + 1), y1 = Math.min(H, Math.ceil(bb[3]) + 1), w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    if (!tmp) tmp = document.createElement('canvas');
    if (tmp.width < W || tmp.height < H) { tmp.width = Math.max(tmp.width, W); tmp.height = Math.max(tmp.height, H); }
    const tc = tmp.getContext('2d', { willReadFrequently: true });
    tc.setTransform(1, 0, 0, 1, 0, 0); tc.globalAlpha = 1; tc.clearRect(x0, y0, w, h);
    tc.setTransform(base); paintCmds(tc, doc, shape, m, 1); tc.setTransform(1, 0, 0, 1, 0, 0);
    const img = tc.getImageData(x0, y0, w, h), d = img.data, rm = col.rm / 255, gm = col.gm / 255, bm = col.bm / 255;
    for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; d[i] = Math.min(255, d[i] * rm + col.ra); d[i + 1] = Math.min(255, d[i + 1] * gm + col.ga); d[i + 2] = Math.min(255, d[i + 2] * bm + col.ba); }
    tc.putImageData(img, x0, y0);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = alpha * col.am / 255; ctx.drawImage(tmp, x0, y0, w, h, x0, y0, w, h); ctx.restore();
  }
  function drawShape(ctx, doc, shape, m, col, alpha) {
    ctx.save();
    if (isId(col)) paintCmds(ctx, doc, shape, m, alpha * col.am / 255); else paintTinted(ctx, doc, shape, m, col, alpha);
    ctx.restore();
  }
  function drawText(ctx, t, m, alpha) {
    ctx.save(); ctx.globalAlpha = alpha * .8; const b = t.box;
    const p = [M.pt(m, b[0], b[1]), M.pt(m, b[2], b[1]), M.pt(m, b[2], b[3]), M.pt(m, b[0], b[3])];
    ctx.beginPath(); p.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath();
    ctx.setLineDash([4, 3]); ctx.strokeStyle = '#6cf'; ctx.lineWidth = 1 / Math.max(.01, Math.hypot(ctx.getTransform().a, ctx.getTransform().b)); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = '#6cf'; ctx.font = '12px sans-serif'; const q = M.pt(m, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2); ctx.fillText('T', q[0] - 4, q[1] + 4); ctx.restore();
  }
  const frameOf = (mc, t) => (mc.frames.length ? ((t % mc.frames.length) + mc.frames.length) % mc.frames.length : 0);
  /** Draw any symbol by id. `t` = playhead frame; nested clips loop by their own length. */
  function drawObj(ctx, doc, id, m, col, t, depth, alpha, ov) {
    const o = SC.byId(doc, id); if (!o || depth > 12) return;
    if (o.kind === 'shape') drawShape(ctx, doc, o, m, col, alpha);
    else if (o.kind === 'text') drawText(ctx, o, m, alpha);
    else if (o.kind === 'mc') drawClip(ctx, doc, o, m, col, t, depth, alpha, ov);
  }
  function drawClip(ctx, doc, mc, m, col, t, depth, alpha, ov) {
    if (mc.raw || !mc.frames.length) return;
    const fr = mc.frames[frameOf(mc, t)];
    for (let i = 0; i < fr.els.length; i++) {
      const e = fr.els[i], ch = mc.children[e[0]]; if (!ch) continue;
      if (ov && ov.skip && ov.skip(mc, e, depth)) continue;
      const em = ov && ov.mat && ov.mat(mc, e, i, depth) || SC.getMat(doc, e[1]);
      drawObj(ctx, doc, ch.id, M.mul(m, em), comb(col, SC.getCol(doc, e[2])), t, depth + 1, alpha, ov);
    }
  }
  /** Bounding box [x0,y0,x1,y1] of a symbol (in the space after matrix m) at playhead t. */
  function bbox(doc, id, m, t, depth, acc) {
    acc = acc || [1e9, 1e9, -1e9, -1e9]; const o = SC.byId(doc, id); if (!o || depth > 12) return acc;
    const add = (x, y) => { const q = M.pt(m, x, y); acc[0] = Math.min(acc[0], q[0]); acc[1] = Math.min(acc[1], q[1]); acc[2] = Math.max(acc[2], q[0]); acc[3] = Math.max(acc[3], q[1]); };
    if (o.kind === 'shape') o.parts.forEach((p) => p.xy && p.xy.forEach((v) => add(v[0], v[1])));
    else if (o.kind === 'text') { add(o.box[0], o.box[1]); add(o.box[2], o.box[3]); }
    else if (o.kind === 'mc' && !o.raw && o.frames.length) o.frames[frameOf(o, t)].els.forEach((e) => { const ch = o.children[e[0]]; if (ch) bbox(doc, ch.id, M.mul(m, SC.getMat(doc, e[1])), t, depth + 1, acc); });
    return acc;
  }
  const valid = (b) => b[0] <= b[2] && b[1] <= b[3];
  function thumb(doc, o, size) {
    const cv = document.createElement('canvas'); cv.width = size; cv.height = size; const ctx = cv.getContext('2d');
    const b = bbox(doc, o.id, ID, 0, 0); if (!valid(b)) return cv;
    const w = Math.max(1, b[2] - b[0]), h = Math.max(1, b[3] - b[1]), s = Math.min((size - 4) / w, (size - 4) / h, 6);
    ctx.setTransform(s, 0, 0, s, size / 2 - (b[0] + w / 2) * s, size / 2 - (b[1] + h / 2) * s);
    drawObj(ctx, doc, o.id, ID, IDC, 0, 0, 1); return cv;
  }
  return { texCanvas, drawObj, drawClip, drawShape, drawText, bbox, valid, thumb, comb, frameOf, isId };
})();
