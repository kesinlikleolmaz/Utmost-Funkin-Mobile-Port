const SC = require('../app/src/main/assets/www/sc.js');
const crypto = require('crypto'), fs = require('fs'), cp = require('child_process');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
// md5
const rnd = new Uint8Array(100000).map((_, i) => (i * 7 + (i >> 5)) & 255);
ok(Buffer.from(SC.md5(rnd)).toString('hex') === crypto.createHash('md5').update(rnd).digest('hex'), 'md5 matches node crypto');
// lzma roundtrip (own enc -> own dec) on varied data
const tests = {
  text: new TextEncoder().encode('hello world '.repeat(5000)),
  noise: Uint8Array.from({ length: 70000 }, () => Math.random() * 256),
  empty: new Uint8Array(0), one: new Uint8Array([42]),
  img: (() => { const a = new Uint8Array(256 * 256 * 4); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const i = (y * 256 + x) * 4; a[i] = x; a[i + 1] = y; a[i + 2] = (x * y) & 255; a[i + 3] = x > 100 ? 255 : 0; } return a; })(),
};
for (const [k, v] of Object.entries(tests)) {
  const t0 = Date.now(); const c = SC.lzmaEncode(v); const d = SC.lzmaDecode(c, 0);
  ok(d.length === v.length && d.every((b, i) => b === v[i]), `lzma own roundtrip ${k} (${v.length} -> ${c.length}, ${Date.now() - t0}ms)`);
  fs.writeFileSync('/tmp/lz_' + k + '.bin', c);
  const hdr13 = Buffer.concat([Buffer.from(c.subarray(0, 9)), Buffer.alloc(4), Buffer.from(c.subarray(9))]);
  fs.writeFileSync('/tmp/lz_' + k + '.lzma', hdr13); fs.writeFileSync('/tmp/lz_' + k + '.orig', v);
}
const py = `
import lzma,sys
for k in ['text','noise','empty','one','img']:
    d=open('/tmp/lz_%s.lzma'%k,'rb').read(); o=open('/tmp/lz_%s.orig'%k,'rb').read()
    try:
        r=lzma.LZMADecompressor(format=lzma.FORMAT_ALONE).decompress(d)
        print('PASS' if r==o else 'FAIL','python lzma decodes our stream:',k)
    except Exception as e: print('FAIL python lzma',k,e)
# python-made stream -> our decoder
import struct
for k in ['text','img']:
    o=open('/tmp/lz_%s.orig'%k,'rb').read()
    c=lzma.compress(o,format=lzma.FORMAT_ALONE,filters=[{'id':lzma.FILTER_LZMA1,'preset':6,'dict_size':1<<23}])
    open('/tmp/py_%s.lz'%k,'wb').write(c[:9]+c[13:])
`;
console.log(cp.execSync('python3 -c "' + py.replace(/"/g, '\\"') + '"').toString());
for (const k of ['text', 'img']) { const f = fs.readFileSync('/tmp/py_' + k + '.lz'); const o = fs.readFileSync('/tmp/lz_' + k + '.orig'); const d = SC.lzmaDecode(new Uint8Array(f), 0); ok(Buffer.compare(Buffer.from(d), o) === 0, 'our decoder reads python/xz LZMA stream: ' + k); }
// containers
const data = tests.img;
for (const kind of ['sc', 'lzma', 'sig', 'zstd']) {
  const info = kind === 'zstd' ? { kind, prefix: new Uint8Array(30).fill(0).map((_, i) => [83, 67, 0, 0, 0, 3, 0, 0, 0, 16][i] || 0) } : { kind, prefix: new Uint8Array(68).fill(0), version: 1 };
  if (kind === 'sig') { info.prefix.set([0x53, 0x69, 0x67, 0x3a]); }
  const p = SC.pack(data, info), u = SC.unpack(p);
  ok(u.data.length === data.length && u.data.every((b, i) => b === data[i]) && u.info.kind === kind, 'container roundtrip ' + kind);
}
// interlace round trip
{ const w = 100, h = 70, a = Uint8Array.from({ length: w * h * 2 }, (_, i) => i * 31 & 255); const b = SC.deinterlace(a, w, h, 2, true), c = SC.deinterlace(b, w, h, 2, false); ok(c.every((x, i) => x === a[i]), 'interlace/deinterlace inverse'); }
// pixel formats
for (const code of [0, 2, 3, 4, 6, 10]) {
  const w = 16, h = 8, rgba = new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 37) & 255);
  const enc = SC.encodePixels(rgba, code, w, h), dec = SC.decodePixels(enc, code, w, h), enc2 = SC.encodePixels(dec, code, w, h);
  ok(enc.length === w * h * SC.bppOf(code) && enc2.every((x, i) => x === enc[i]), 'pixel format ' + code + ' stable re-encode');
}
// full document save/load roundtrip (single file) + external texture file
for (const ext of [false, true]) {
  const doc = SC.demo(); doc.flags.texFile = ext; doc.textures[0].ttag = 27;
  const s = SC.save(doc); const d2 = SC.load(s.main, s.tex);
  ok(d2.shapes.length === 3 && d2.movieClips.length === 3 && d2.exports.length === 3 && d2.textures[0].w === 256, 'doc roundtrip counts (external tex=' + ext + ')');
  ok(d2.textures[0].rgba && d2.textures[0].rgba.every((v, i) => v === doc.textures[0].rgba[i]), 'texture pixels identical');
  ok(d2.movieClips[0].frames.length === 24 && d2.movieClips[0].frames[0].label === 'start' && d2.movieClips[0].children[0].name === 'ball', 'movieclip frames/labels/children');
  const m1 = doc.matrices[doc.movieClips[0].frames[5].els[0][1]], m2 = d2.matrices[d2.movieClips[0].frames[5].els[0][1]];
  ok(m1.every((v, i) => Math.abs(v - m2[i]) < 0.03), 'matrix values preserved');
  const b1 = SC.build(d2).main, d3 = SC.load(SC.pack(b1, { kind: 'none' }), s.tex); const b2 = SC.build(d3).main;
  ok(b1.length === b2.length && b1.every((v, i) => v === b2[i]), 'build is idempotent (load→build→load→build) ext=' + ext);
  if (!ext) fs.writeFileSync('/tmp/demo.sc', s.main); else { fs.writeFileSync('/tmp/demo_ext.sc', s.main); fs.writeFileSync('/tmp/demo_ext_tex.sc', s.tex); }
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
