// Test viewer: run the generator on the kept downloads and draw an isometric picture of the blocks.
window.tbView = async function (opts) {
  opts = opts || {};
  const C = window.TownCoreDev || window.TownCore, I = window.__tbInputs;
  const inp = Object.assign({}, I, { elev: Float32Array.from(I.elev) });
  const t0 = performance.now();
  const res = C.generateWorld(inp, { name: 'v', format: 'java', debug: true, towers: opts.towers || 'fit', features: Object.assign({ roads: true, buildings: true, trees: true, signs: true }, opts.features || {}), zlib: b => fflate.zlibSync(b, { level: 1 }), gzip: b => fflate.gzipSync(b), deflateRaw: b => fflate.deflateSync(b) }, m => (window.__vlog = (window.__vlog || []).concat(m)));
  const D = res.debug, S = D.S, ops = D.ops, names = D.states.map(s => s.name.slice(10));
  const ty = new Int16Array(S * S), ts = new Int32Array(S * S);
  for (let i = 0; i < S * S; i++) { ty[i] = D.wl[i] !== -999 ? D.wl[i] : D.top[i]; ts[i] = D.wl[i] !== -999 ? -2 : D.mat[i]; }
  for (let ci = 0; ci < ops.lists.length; ci++) { const L = ops.lists[ci]; if (!L) continue; const cx = ci % ops.nc, cz = (ci / ops.nc) | 0;
    for (let j = 0; j < L.n; j += 2) { const v = L.a[j], y = (v >> 8) - 64, x = cx * 16 + (v & 15), z = cz * 16 + ((v >> 4) & 15), st = L.a[j + 1] >> 2; if (names[st] === 'air') continue; const i = z * S + x; if (y >= ty[i]) { ty[i] = y; ts[i] = st; } } }
  const COL = n => n === -2 ? [70, 120, 190] : /glass/.test(n) ? (/tinted/.test(n) ? [60, 60, 75] : [150, 200, 230]) : /grass/.test(n) ? [95, 150, 70] : /leaves/.test(n) ? [50, 110, 45] : /rail/.test(n) ? [150, 120, 90] : /deepslate|blackstone|black/.test(n) ? [55, 55, 60] : /yellow/.test(n) ? [220, 190, 40] : /white|quartz|calcite/.test(n) ? [225, 225, 220] : /light_gray|smooth_stone|andesite/.test(n) ? [170, 170, 170] : /gray|basalt/.test(n) ? [110, 110, 115] : /brick|terracotta/.test(n) ? [170, 90, 70] : /sand/.test(n) ? [215, 200, 150] : /gravel/.test(n) ? [130, 125, 120] : /iron/.test(n) ? [200, 200, 205] : /wall|stone/.test(n) ? [140, 140, 140] : /plank|log|door/.test(n) ? [150, 110, 70] : [160, 160, 150];
  const x0 = opts.x0 || 0, z0 = opts.z0 || 0, W = opts.w || S, sc = opts.scale || 1, vs = opts.vs || 1;
  const cw = Math.ceil((W * 2) * 0.62 * sc) + 20, ch = Math.ceil((W * 2) * 0.36 * sc + 330 * vs * sc) + 20;
  let cv = document.getElementById('tbv'); if (!cv) { cv = document.createElement('canvas'); cv.id = 'tbv'; document.body.appendChild(cv); }
  cv.width = cw; cv.height = ch; Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', zIndex: 9999, background: '#cfe3f1', width: Math.min(cw, innerWidth) + 'px' });
  const g = cv.getContext('2d'); g.fillStyle = '#cfe3f1'; g.fillRect(0, 0, cw, ch);
  const ox = W * 0.62 * sc + 10, oy = 330 * vs * sc + 10, base = 60;
  // draw back to front: increasing (x+z)
  for (let s2 = 0; s2 < 2 * W - 1; s2++) for (let dx = Math.max(0, s2 - W + 1); dx <= Math.min(W - 1, s2); dx++) {
    const dz = s2 - dx, x = x0 + dx, z = z0 + dz; if (x >= S || z >= S) continue; const i = z * S + x, h = Math.max(0, ty[i] - base);
    const c = COL(ts[i] === -2 ? -2 : names[ts[i]] || '');
    const px = ox + (dx - dz) * 0.62 * sc, py = oy + (dx + dz) * 0.36 * sc;
    g.fillStyle = `rgb(${c[0] * 0.72 | 0},${c[1] * 0.72 | 0},${c[2] * 0.72 | 0})`; g.fillRect(px, py - h * vs * sc, Math.max(1, 1.3 * sc), h * vs * sc + 1);
    g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; g.fillRect(px, py - h * vs * sc - 1 * sc, Math.max(1, 1.3 * sc), Math.max(1, 0.8 * sc));
  }
  return { ms: Math.round(performance.now() - t0), log: window.__vlog.slice(-10) };
};
