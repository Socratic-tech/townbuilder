/* Town Builder core — turns real-world data into a Minecraft Java world (1.20.5 format).
   Runs in a browser Web Worker or in Node. No dependencies: compression functions are injected.
   Coordinates: block x = east (0..S-1), block z = south (0..S-1); 1 block = 1 m. */
(function (root) {
'use strict';

// ---------------------------------------------------------------- UTM
function utmZone(lon) { return Math.floor((lon + 180) / 6) + 1; }
function ll2utm(lat, lon, zone) {
  const a = 6378137.0, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const lon0 = (-183 + 6 * zone) * Math.PI / 180, phi = lat * Math.PI / 180, lam = lon * Math.PI / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * (lam - lon0);
  const M = a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  const y = k0 * (M + N * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return [x, y];
}
function utm2ll(x, y, zone) {
  const a = 6378137.0, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const M = y / k0, mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu);
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), T1 = Math.tan(p1) ** 2, C1 = ep2 * Math.cos(p1) ** 2;
  const R1 = a * (1 - e2) / Math.pow(1 - e2 * Math.sin(p1) ** 2, 1.5), D = (x - 500000) / (N1 * k0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
  return [lat * 180 / Math.PI, (-183 + 6 * zone) + lon * 180 / Math.PI];
}
// Area definition: center lat/lon + size in meters (multiple of 16) -> UTM box
function makeArea(lat, lon, size) {
  size = Math.max(256, Math.round(size / 16) * 16);
  const zone = utmZone(lon); const [e, n] = ll2utm(lat, lon, zone);
  const E0 = Math.round(e - size / 2), N1 = Math.round(n + size / 2);
  const corners = [[E0, N1], [E0 + size, N1], [E0 + size, N1 - size], [E0, N1 - size]].map(([x, y]) => utm2ll(x, y, zone));
  const lats = corners.map(c => c[0]), lons = corners.map(c => c[1]);
  return { lat, lon, size, zone, E0, N1, epsg: 32600 + zone,
    bboxLL: [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)] }; // s,w,n,e
}
function toBlock(area, lat, lon) { const [e, n] = ll2utm(lat, lon, area.zone); return [e - area.E0, area.N1 - n]; }
function toLatLon(area, x, z) { return utm2ll(area.E0 + x, area.N1 - z, area.zone); }

// ---------------------------------------------------------------- Great Lakes
const GREAT_LAKES = [ // name, surface ref (m, recent mean), low water datum (IGLD85), rough bbox s,w,n,e
  { name: 'Lake Superior', ref: 183.4, lwd: 183.2, box: [46.4, -92.3, 49.1, -84.3] },
  { name: 'Lake Michigan', ref: 176.6, lwd: 176.0, box: [41.6, -88.1, 46.2, -84.7] },
  { name: 'Lake Huron', ref: 176.6, lwd: 176.0, box: [43.0, -84.8, 46.4, -79.6] },
  { name: 'Lake St. Clair', ref: 175.3, lwd: 174.4, box: [42.3, -83.0, 42.7, -82.4] },
  { name: 'Lake Erie', ref: 174.4, lwd: 173.5, box: [41.3, -83.6, 43.0, -78.8] },
  { name: 'Lake Ontario', ref: 75.0, lwd: 74.2, box: [43.1, -80.0, 44.3, -76.0] },
];
function nearGreatLake(lat, lon) {
  return GREAT_LAKES.filter(g => lat >= g.box[0] - 0.1 && lat <= g.box[2] + 0.1 && lon >= g.box[1] - 0.1 && lon <= g.box[3] + 0.1);
}

// ---------------------------------------------------------------- raster helpers
function fillPolygon(mask, W, H, pts, val) { // pts: [[x,z],...] in raster coords; even-odd scanline
  if (pts.length < 3) return;
  let zmin = Infinity, zmax = -Infinity;
  for (const p of pts) { if (p[1] < zmin) zmin = p[1]; if (p[1] > zmax) zmax = p[1]; }
  const z0 = Math.max(0, Math.floor(zmin)), z1 = Math.min(H - 1, Math.ceil(zmax));
  const xs = [];
  for (let z = z0; z <= z1; z++) {
    const zc = z + 0.5; xs.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, zi] = pts[i], [xj, zj] = pts[j];
      if ((zi > zc) !== (zj > zc)) xs.push(xi + (zc - zi) * (xj - xi) / (zj - zi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5)), xb = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = xa; x <= xb; x++) mask[z * W + x] = val;
    }
  }
}
function offsetLine(pts, d) { // polyline shifted sideways by d (right of travel direction positive)
  return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L; return [p[0] - dz * d, p[1] + dx * d]; });
}
function drawLine(mask, W, H, pts, width, val, onlyIf) { // thick polyline via disc stamping
  const r = Math.max(0.5, width / 2), r2 = r * r, ri = Math.ceil(r);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(len / 0.7));
    if ((ax < -ri && bx < -ri) || (ax > W + ri && bx > W + ri) || (az < -ri && bz < -ri) || (az > H + ri && bz > H + ri)) continue;
    for (let s = 0; s <= steps; s++) {
      const cx = ax + (bx - ax) * s / steps, cz = az + (bz - az) * s / steps;
      const x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r), z0 = Math.floor(cz - r), z1 = Math.ceil(cz + r);
      for (let z = Math.max(0, z0); z <= Math.min(H - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
        const dx = x + 0.5 - cx, dz = z + 0.5 - cz;
        if (dx * dx + dz * dz <= r2 && (!onlyIf || onlyIf(z * W + x))) mask[z * W + x] = val;
      }
    }
  }
}
function distanceTransform(mask, W, H, inside) { // chamfer 3-4 distance (in cells) to nearest cell where mask!=inside
  const INF = 1e9, d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = ((mask[i] ? 1 : 0) === (inside ? 1 : 0)) ? INF : 0;
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    const i = z * W + x; let v = d[i]; if (!v) continue;
    if (x > 0) v = Math.min(v, d[i - 1] + 1);
    if (z > 0) { v = Math.min(v, d[i - W] + 1); if (x > 0) v = Math.min(v, d[i - W - 1] + 1.414); if (x < W - 1) v = Math.min(v, d[i - W + 1] + 1.414); }
    d[i] = v;
  }
  for (let z = H - 1; z >= 0; z--) for (let x = W - 1; x >= 0; x--) {
    const i = z * W + x; let v = d[i]; if (!v) continue;
    if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
    if (z < H - 1) { v = Math.min(v, d[i + W] + 1); if (x < W - 1) v = Math.min(v, d[i + W + 1] + 1.414); if (x > 0) v = Math.min(v, d[i + W - 1] + 1.414); }
    d[i] = v;
  }
  return d;
}
function boxBlur(a, W, H, r) {
  const t = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let z = 0; z < H; z++) { let s = 0, n = 0; const row = z * W;
    for (let x = -r; x < W + r; x++) { if (x + r < W && x + r >= 0) { s += a[row + x + r]; n++; } if (x - r - 1 >= 0) { s -= a[row + x - r - 1]; n--; } if (x >= 0 && x < W) t[row + x] = s / n; } }
  for (let x = 0; x < W; x++) { let s = 0, n = 0;
    for (let z = -r; z < H + r; z++) { if (z + r < H && z + r >= 0) { s += t[(z + r) * W + x]; n++; } if (z - r - 1 >= 0) { s -= t[(z - r - 1) * W + x]; n--; } if (z >= 0 && z < H) o[z * W + x] = s / n; } }
  return o;
}
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// ---------------------------------------------------------------- block states
const STATES = []; const STATE_IDX = new Map();
function st(name, props) {
  const key = name + (props ? JSON.stringify(props) : '');
  let i = STATE_IDX.get(key);
  if (i === undefined) { i = STATES.length; STATES.push({ name: 'minecraft:' + name, props: props || null }); STATE_IDX.set(key, i); }
  return i;
}
const B = {};
B.iron_bars = st('iron_bars', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' });
B.oak_fence = st('oak_fence', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' });
['air', 'bedrock', 'stone', 'dirt', 'sand', 'gravel', 'water', 'gray_concrete', 'yellow_concrete', 'smooth_stone', 'polished_andesite', 'dirt_path',
  'stone_bricks', 'spruce_planks', 'glass', 'oak_planks', 'birch_planks', 'white_terracotta', 'light_gray_terracotta', 'smooth_sandstone', 'bricks',
  'terracotta', 'brown_terracotta', 'quartz_block', 'light_gray_concrete', 'white_concrete', 'red_terracotta', 'deepslate_tiles', 'dark_oak_planks',
  'gray_terracotta', 'black_concrete', 'red_concrete', 'cyan_terracotta', 'light_blue_terracotta', 'sandstone', 'clay', 'coarse_dirt', 'polished_deepslate',
  'tinted_glass', 'light_blue_stained_glass', 'polished_blackstone', 'calcite', 'iron_block', 'cyan_concrete', 'smooth_basalt', 'andesite', 'green_terracotta', 'lime_concrete', 'orange_concrete', 'blue_concrete',
  'polished_granite', 'cobbled_deepslate'].forEach(n => B[n] = st(n));
B.grass_block = st('grass_block', { snowy: 'false' });
B.water = st('water', { level: '0' });
B.spruce_slab = st('spruce_slab', { type: 'bottom', waterlogged: 'false' });
B.road_slab = st('polished_deepslate_slab', { type: 'bottom', waterlogged: 'false' });
B.walk_slab = st('smooth_stone_slab', { type: 'bottom', waterlogged: 'false' });
B.lot_slab = st('polished_andesite_slab', { type: 'bottom', waterlogged: 'false' });
B.blackstone_slab = st('polished_blackstone_slab', { type: 'bottom', waterlogged: 'false' });
B.wall = st('stone_brick_wall', { east: 'none', north: 'none', south: 'none', up: 'true', waterlogged: 'false', west: 'none' });
for (const w of ['oak', 'birch', 'spruce']) { B[w + '_log'] = st(w + '_log', { axis: 'y' }); B[w + '_leaves'] = st(w + '_leaves', { distance: '1', persistent: 'true', waterlogged: 'false' }); }
const FACES = ['north', 'south', 'west', 'east'];
function door(face, half) { return st('oak_door', { facing: FACES[face], half, hinge: 'left', open: 'false', powered: 'false' }); }
function stairs(base, face, top) { return st(base + '_stairs', { facing: FACES[face], half: top ? 'top' : 'bottom', shape: 'straight', waterlogged: 'false' }); }
// pitched roofs need a block with stairs; roof colors without one swap to the nearest that has (idea from Arnis's roof_friendly_block)
const PITCHED = { deepslate_tiles: ['deepslate_tiles', 'deepslate_tile'], dark_oak_planks: ['dark_oak_planks', 'dark_oak'], bricks: ['bricks', 'brick'], stone_bricks: ['stone_bricks', 'stone_brick'],
  quartz_block: ['quartz_block', 'quartz'], polished_blackstone: ['polished_blackstone', 'polished_blackstone'], spruce_planks: ['spruce_planks', 'spruce'], oak_planks: ['oak_planks', 'oak'],
  polished_andesite: ['polished_andesite', 'polished_andesite'], smooth_sandstone: ['smooth_sandstone', 'smooth_sandstone'], polished_deepslate: ['polished_deepslate', 'polished_deepslate'],
  polished_granite: ['polished_granite', 'polished_granite'], cobbled_deepslate: ['cobbled_deepslate', 'cobbled_deepslate'],
  black_concrete: ['polished_blackstone', 'polished_blackstone'], gray_concrete: ['deepslate_tiles', 'deepslate_tile'], gray_terracotta: ['deepslate_tiles', 'deepslate_tile'],
  light_gray_concrete: ['polished_andesite', 'polished_andesite'], smooth_stone: ['polished_andesite', 'polished_andesite'], white_concrete: ['quartz_block', 'quartz'], calcite: ['quartz_block', 'quartz'],
  brown_terracotta: ['spruce_planks', 'spruce'], terracotta: ['polished_granite', 'polished_granite'], red_terracotta: ['bricks', 'brick'], red_concrete: ['bricks', 'brick'],
  cyan_terracotta: ['cobbled_deepslate', 'cobbled_deepslate'] };
function pitchedRoof(blk) { const e = PITCHED[STATES[blk].name.slice(10)]; return e ? { solid: st(e[0]), stair: e[1] } : { solid: blk, stair: null }; }
function rail(ew) { return st('rail', { shape: ew ? 'east_west' : 'north_south', waterlogged: 'false' }); }
function sign(rot) { return st('oak_sign', { rotation: String(rot), waterlogged: 'false' }); }
const IS_AIRLIKE = s => s === B.air;
// modes: 0 force, 1 only into air, 2 only into air/water, 3 only replace air (alias)

// ---------------------------------------------------------------- op store (per chunk)
class Ops {
  constructor(nc) { this.nc = nc; this.lists = new Array(nc * nc); this.ents = new Map(); }
  add(x, y, z, state, mode) {
    if (x < 0 || z < 0 || y < -64 || y > 319) return;
    const cx = x >> 4, cz = z >> 4; if (cx >= this.nc || cz >= this.nc) return;
    const ci = cz * this.nc + cx; let L = this.lists[ci];
    if (!L) L = this.lists[ci] = { a: new Int32Array(64), n: 0 };
    if (L.n + 2 > L.a.length) { const b = new Int32Array(L.a.length * 2); b.set(L.a); L.a = b; }
    L.a[L.n++] = ((y + 64) << 8) | ((z & 15) << 4) | (x & 15); L.a[L.n++] = (state << 2) | (mode || 0);
  }
  entity(x, y, z, data, lines) { const ci = (z >> 4) * this.nc + (x >> 4); if (!this.ents.has(ci)) this.ents.set(ci, []); this.ents.get(ci).push({ x, y, z, data, lines }); }
}

// ---------------------------------------------------------------- NBT (big-endian) writer
class Buf {
  constructor(n) { this.b = new Uint8Array(n || 65536); this.v = new DataView(this.b.buffer); this.p = 0; }
  need(n) { if (this.p + n > this.b.length) { let m = this.b.length * 2; while (m < this.p + n) m *= 2; const nb = new Uint8Array(m); nb.set(this.b); this.b = nb; this.v = new DataView(nb.buffer); } }
  u8(x) { this.need(1); this.b[this.p++] = x; } i16(x) { this.need(2); this.v.setInt16(this.p, x); this.p += 2; }
  i32(x) { this.need(4); this.v.setInt32(this.p, x); this.p += 4; } u32(x) { this.need(4); this.v.setUint32(this.p, x); this.p += 4; }
  f64(x) { this.need(8); this.v.setFloat64(this.p, x); this.p += 8; } f32(x) { this.need(4); this.v.setFloat32(this.p, x); this.p += 4; }
  str(s) { const e = new TextEncoder().encode(s); this.i16(e.length); this.need(e.length); this.b.set(e, this.p); this.p += e.length; }
  out() { return this.b.subarray(0, this.p); }
}
// tagged values: {t:'byte'|'short'|'int'|'long'|'float'|'double'|'string'|'list'|'compound'|'longs'|'ints', v}
const T = { byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, string: 8, list: 9, compound: 10, ints: 11, longs: 12 };
const nb = {
  byte: v => ({ t: 'byte', v }), short: v => ({ t: 'short', v }), int: v => ({ t: 'int', v }), long: v => ({ t: 'long', v }),
  float: v => ({ t: 'float', v }), double: v => ({ t: 'double', v }), str: v => ({ t: 'string', v }),
  list: (et, v) => ({ t: 'list', et, v }), comp: v => ({ t: 'compound', v }), longs: v => ({ t: 'longs', v }), ints: v => ({ t: 'ints', v }),
};
function writeTag(buf, tag) {
  switch (tag.t) {
    case 'byte': buf.u8(tag.v & 255); break;
    case 'short': buf.i16(tag.v); break;
    case 'int': buf.i32(tag.v); break;
    case 'long': { const v = BigInt(tag.v); buf.u32(Number((v >> 32n) & 0xffffffffn)); buf.u32(Number(v & 0xffffffffn)); break; }
    case 'float': buf.f32(tag.v); break;
    case 'double': buf.f64(tag.v); break;
    case 'string': buf.str(tag.v); break;
    case 'list': buf.u8(tag.v.length ? T[tag.et] : 0); buf.i32(tag.v.length); for (const e of tag.v) writeTag(buf, e); break;
    case 'compound': for (const k in tag.v) { const c = tag.v[k]; buf.u8(T[c.t]); buf.str(k); writeTag(buf, c); } buf.u8(0); break;
    case 'ints': buf.i32(tag.v.length); for (const x of tag.v) buf.i32(x); break;
    case 'longs': { const a = tag.v; buf.i32(a.length / 2); buf.need(a.length * 4); for (let i = 0; i < a.length; i++) { buf.v.setUint32(buf.p, a[i]); buf.p += 4; } break; } // a = Uint32Array [hi,lo,...]
  }
}
function nbtRoot(name, comp) { const b = new Buf(); b.u8(10); b.str(name); writeTag(b, comp); return b.out(); }

// pack palette indices (4096) into longs per 1.16+ rules; returns Uint32Array [hi,lo,...]
function packIndices(idx, n) {
  const bits = Math.max(4, Math.ceil(Math.log2(Math.max(n, 2)))), per = Math.floor(64 / bits), nl = Math.ceil(4096 / per);
  const out = new Uint32Array(nl * 2);
  for (let i = 0; i < 4096; i++) {
    const L = (i / per) | 0, off = (i % per) * bits, v = idx[i];
    if (off + bits <= 32) out[L * 2 + 1] |= v << off;
    else if (off >= 32) out[L * 2] |= v << (off - 32);
    else { out[L * 2 + 1] |= (v << off) >>> 0; out[L * 2] |= v >>> (32 - off); }
  }
  for (let i = 0; i < out.length; i++) out[i] >>>= 0;
  return out;
}

// ---------------------------------------------------------------- main
function generateWorld(input, opts, log) {
  log = log || (() => {});
  const area = input.area, S = area.size, NC = S >> 4;
  const feat = Object.assign({ roads: true, buildings: true, trees: true, signs: true }, opts.features || {});
  let denseGrid = null, roadSurf = null;
  const rand = rng(opts.seed || 12345);
  const elev = input.elev; // Float32Array S*S, NaN = nodata
  // ---------- fill nodata with nearest-ish (iterative mean of neighbors, coarse fallback)
  let nan = 0; for (let i = 0; i < elev.length; i++) if (!(elev[i] > -1000)) nan++;
  if (nan) {
    log(`Filling ${nan} missing elevation cells`);
    let valid = Infinity; for (let i = 0; i < elev.length; i++) if (elev[i] > -1000 && elev[i] < valid) valid = elev[i];
    if (!isFinite(valid)) throw new Error('No elevation data for this area.');
    for (let pass = 0; pass < 40 && nan; pass++) {
      nan = 0;
      for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
        const i = z * S + x; if (elev[i] > -1000) continue;
        let s = 0, n = 0;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < S && zz < S && elev[zz * S + xx] > -1000) { s += elev[zz * S + xx]; n++; } }
        if (n) elev[i] = s / n; else nan++;
      }
    }
    if (nan) for (let i = 0; i < elev.length; i++) if (!(elev[i] > -1000)) elev[i] = valid;
  }
  // ---------- 2 m analysis grid
  const G = S >> 1, e2 = new Float32Array(G * G);
  for (let z = 0; z < G; z++) for (let x = 0; x < G; x++) { const i = 2 * z * S + 2 * x; e2[z * G + x] = (elev[i] + elev[i + 1] + elev[i + S] + elev[i + S + 1]) / 4; }
  const flat = new Uint8Array(G * G);
  for (let z = 1; z < G - 1; z++) for (let x = 1; x < G - 1; x++) {
    let mn = Infinity, mx = -Infinity;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const v = e2[(z + dz) * G + x + dx]; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (mx - mn < 0.035) flat[z * G + x] = 1;
  }
  for (let i = 0; i < G; i++) { flat[i] = flat[i + G]; flat[(G - 1) * G + i] = flat[(G - 2) * G + i]; flat[i * G] = flat[i * G + 1]; flat[i * G + G - 1] = flat[i * G + G - 2]; }
  // components (4-connectivity, plus tolerance to join flats at similar elevation)
  const comp = new Int32Array(G * G).fill(-1); const comps = []; const stack = new Int32Array(G * G);
  for (let s0 = 0; s0 < G * G; s0++) {
    if (!flat[s0] || comp[s0] >= 0) continue;
    const id = comps.length; let sp = 0, n = 0, sum = 0, edge = false; stack[sp++] = s0; comp[s0] = id; const e0 = e2[s0];
    while (sp) {
      const i = stack[--sp]; n++; sum += e2[i]; const x = i % G, z = (i / G) | 0;
      if (x === 0 || z === 0 || x === G - 1 || z === G - 1) edge = true;
      const nbs = [x > 0 ? i - 1 : -1, x < G - 1 ? i + 1 : -1, z > 0 ? i - G : -1, z < G - 1 ? i + G : -1];
      for (const j of nbs) if (j >= 0 && flat[j] && comp[j] < 0 && Math.abs(e2[j] - e0) < 0.4) { comp[j] = id; stack[sp++] = j; }
    }
    comps.push({ id, area: n * 4, mean: sum / n, edge, water: false, kind: null });
  }
  // ---------- OSM water hints (2 m grid)
  const osm = input.osm || [];
  const P2 = (lat, lon) => { const [x, z] = toBlock(area, lat, lon); return [x / 2, z / 2]; };
  const wHint = new Uint8Array(G * G), rivHint = new Uint8Array(G * G);
  const streams = [];
  const geomOf = el => el.geometry ? el.geometry.map(g => [g.lat, g.lon]) : null;
  for (const el of osm) {
    const t = el.tags || {}; const isW = t.natural === 'water' || t.water || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank' || t.waterway === 'dock' || t.natural === 'bay';
    const outer = polysOf(el); if (!outer.length) continue;
    if (isW) for (const ring of outer) fillPolygon(wHint, G, G, ring.map(([a, b]) => P2(a, b)), 1);
    if (el.type === 'way' && (t.waterway === 'river' || t.waterway === 'canal') ) { const g = geomOf(el); drawLine(rivHint, G, G, g.map(([a, b]) => P2(a, b)), 12, 1); drawLine(wHint, G, G, g.map(([a, b]) => P2(a, b)), 12, 1); }
    if (el.type === 'way' && (t.waterway === 'stream' || t.waterway === 'ditch' || t.waterway === 'drain') && t.tunnel !== 'culvert' && !t.tunnel) streams.push(geomOf(el));
  }
  function polysOf(el) {
    if (el.type === 'way' && el.geometry && el.geometry.length > 2) return [el.geometry.map(g => [g.lat, g.lon])];
    if (el.type === 'relation' && el.members) {
      // stitch outer members into rings
      const segs = el.members.filter(m => m.type === 'way' && m.role !== 'inner' && m.geometry).map(m => m.geometry.map(g => [g.lat, g.lon]));
      const rings = []; const used = new Array(segs.length).fill(false);
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue; used[i] = true; let ring = segs[i].slice();
        let grew = true;
        while (grew && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
          grew = false; const end = ring[ring.length - 1];
          for (let j = 0; j < segs.length; j++) { if (used[j]) continue; const s = segs[j];
            if (s[0][0] === end[0] && s[0][1] === end[1]) { ring = ring.concat(s.slice(1)); used[j] = true; grew = true; break; }
            if (s[s.length - 1][0] === end[0] && s[s.length - 1][1] === end[1]) { ring = ring.concat(s.slice(0, -1).reverse()); used[j] = true; grew = true; break; } }
        }
        rings.push(ring);
      }
      return rings;
    }
    return [];
  }
  // dilate hints ~20 m
  const hintD = distanceTransform(wHint, G, G, false); // distance from hint (cells) for non-hint cells
  // ---------- classify components
  const cLL = [area.lat, area.lon]; const lakes = nearGreatLake(cLL[0], cLL[1]);
  let great = null;
  const ov = new Float64Array(comps.length), ovR = new Float64Array(comps.length);
  for (let i = 0; i < G * G; i++) { const c = comp[i]; if (c >= 0) { if (hintD[i] <= 10) ov[c]++; if (rivHint[i]) ovR[c]++; } }
  for (const c of comps) {
    if (c.area < 300) continue;
    const frac = ov[c.id] * 4 / c.area;
    for (const L of lakes) if (c.area > 200000 && Math.abs(c.mean - L.ref) < 1.6) { c.water = true; c.kind = 'great'; great = great || L; }
    if (!c.water && frac > 0.3) { c.water = true; c.kind = ovR[c.id] * 4 / c.area > 0.3 ? 'river' : 'lake'; }
    if (!c.water && c.edge && c.area > 200000 && lakes.length && Math.abs(c.mean - lakes[0].ref) < 2.5) { c.water = true; c.kind = 'great'; great = great || lakes[0]; }
  }
  // merge great-lake components' surface
  const water2 = new Uint8Array(G * G); // 0 land, 1 great, 2 river, 3 lake/pond
  const surf2 = new Float32Array(G * G);
  let greatSurf = null;
  if (great) { let s = 0, n = 0; for (const c of comps) if (c.kind === 'great') { s += c.mean * c.area; n += c.area; } greatSurf = s / n; }
  for (let i = 0; i < G * G; i++) { const c = comp[i]; if (c >= 0 && comps[c].water) { const k = comps[c].kind; water2[i] = k === 'great' ? 1 : k === 'river' ? 2 : 3; surf2[i] = k === 'great' ? greatSurf : comps[c].mean; } }
  // close 1-cell gaps inside great lake (seams)
  if (great) for (let z = 1; z < G - 1; z++) for (let x = 1; x < G - 1; x++) { const i = z * G + x; if (!water2[i] && water2[i - 1] === 1 && water2[i + 1] === 1 && e2[i] < greatSurf + 0.3) { water2[i] = 1; surf2[i] = greatSurf; } }
  log(`Water: ${comps.filter(c => c.water).length} water bodies${great ? ' incl. ' + great.name : ''}`);
  // ---------- vertical mapping
  let ref = greatSurf;
  if (ref == null) { let m = Infinity; for (const c of comps) if (c.water && c.mean < m) m = c.mean; ref = isFinite(m) ? m : null; }
  if (ref == null) { const s = Array.from(e2.filter((_, i) => i % 7 === 0)).sort((a, b) => a - b); ref = s[Math.floor(s.length * 0.02)] - 1; }
  let emax = -Infinity; for (let i = 0; i < e2.length; i++) if (e2[i] > emax) emax = e2[i];
  let vs = opts.vscale || 1;
  if ((emax - ref) * vs > 230) vs = 230 / (emax - ref);
  const SEA = 62;
  const toY = e => SEA + (e - ref) * vs;
  // ---------- depth (2 m grid)
  const isW = new Uint8Array(G * G); for (let i = 0; i < G * G; i++) isW[i] = water2[i] ? 1 : 0;
  const dShore = distanceTransform(isW, G, G, true); // cells to nearest land, for water cells
  const depth2 = new Float32Array(G * G);
  const bat = input.bathy; // {grid, w, h, cell, x0, z0} depth (m, negative below LWD) in block coords
  function bathyAt(x, z) { // block coords
    if (!bat) return null; const gx = (x - bat.x0) / bat.cell, gz = (z - bat.z0) / bat.cell;
    const i0 = Math.floor(gx), j0 = Math.floor(gz); if (i0 < 0 || j0 < 0 || i0 >= bat.w - 1 || j0 >= bat.h - 1) return null;
    const fx = gx - i0, fz = gz - j0, g = bat.grid, w = bat.w;
    const v = g[j0 * w + i0] * (1 - fx) * (1 - fz) + g[j0 * w + i0 + 1] * fx * (1 - fz) + g[(j0 + 1) * w + i0] * (1 - fx) * fz + g[(j0 + 1) * w + i0 + 1] * fx * fz;
    return isFinite(v) && v > -2000 ? v : null;
  }
  for (let i = 0; i < G * G; i++) {
    const k = water2[i]; if (!k) continue;
    const dist = dShore[i] * 2; // meters
    if (k === 1) {
      const prof = 0.3 + 4.5 * (1 - Math.exp(-dist / 350));
      const bz = bathyAt((i % G) * 2 + 1, ((i / G) | 0) * 2 + 1);
      let d = prof;
      if (bz != null && great) { const bd = Math.max(0, greatSurf - (great.lwd + bz)); const w = Math.min(1, Math.max(0, (dist - 100) / 600)); d = w * Math.max(bd, prof) + (1 - w) * prof; }
      else d = Math.min(12, 0.3 + dist * 0.012);
      depth2[i] = d;
    } else if (k === 2) depth2[i] = Math.min(3.5, 0.5 + dist * 0.35);
    else depth2[i] = Math.min(6, 0.5 + dist * 0.25);
  }
  // ---------- Michigan DNR inland lake maps: contour lines + each lake's deepest point -> a smooth lake bottom.
  // The contour lines and deepest points are fixed depths; everything between is solved as a smooth surface
  // (Laplace / successive over-relaxation), so each basin becomes a natural bowl instead of stacked terraces.
  let lcHas = null, lcVal = null;
  { const LC = input.lakeContours;
    const contours = !LC ? [] : Array.isArray(LC) ? LC.map(c => ({ depth: c.min, lake: c.lake, rings: c.rings })) : (LC.contours || []);
    const deepPts = LC && !Array.isArray(LC) ? (LC.deep || []) : [];
    if (contours.length) {
      const isLake = i => water2[i] === 3;
      lcHas = new Uint8Array(G * G); lcVal = new Float32Array(G * G); const fixed = new Uint8Array(G * G);
      // starting guess: halfway between the contour a cell is inside and the next deeper one
      const levels = [...new Set(contours.map(c => +c.depth.toFixed(3)))].sort((p, q) => p - q);
      const nextOf = d => { const k = levels.findIndex(v => v > d + 1e-3); return k < 0 ? d + (levels.length > 1 ? (levels[levels.length - 1] - levels[levels.length - 2]) / 2 : 1) : levels[k]; };
      const band = new Float32Array(G * G).fill(-1);
      for (const c of contours.slice().sort((p, q) => p.depth - q.depth)) for (const ring of c.rings) fillPolygon(band, G, G, ring.map(([la, lo]) => P2(la, lo)), c.depth);
      for (let i = 0; i < G * G; i++) if (band[i] >= 0 && isLake(i)) { lcHas[i] = 1; lcVal[i] = band[i] + (nextOf(band[i]) - band[i]) / 2; }
      // fixed: the shoreline, every contour line, and the deepest points
      for (let i = 0; i < G * G; i++) if (lcHas[i]) { const x = i % G; for (const j of [x > 0 ? i - 1 : -1, x < G - 1 ? i + 1 : -1, i - G, i + G]) if (j < 0 || j >= G * G || !isLake(j)) { fixed[i] = 1; lcVal[i] = 0.3; break; } }
      for (const c of contours) { if (!(c.depth > 0)) continue;
        for (const ring of c.rings) { const pts = ring.map(([la, lo]) => P2(la, lo));
          for (let k = 0; k + 1 < pts.length; k++) { const [ax, az] = pts[k], [bx, bz] = pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * 2));
            for (let t = 0; t <= n; t++) { const x = Math.floor(ax + (bx - ax) * t / n), z = Math.floor(az + (bz - az) * t / n); if (x < 0 || z < 0 || x >= G || z >= G) continue; const i = z * G + x; if (lcHas[i]) { fixed[i] = 1; lcVal[i] = c.depth; } } } } }
      let nDeep = 0; const deepIn = [];
      for (const d of deepPts) { const [px, pz] = P2(d.lat, d.lon), x0 = Math.floor(px), z0 = Math.floor(pz); if (x0 < 0 || z0 < 0 || x0 >= G || z0 >= G || !lcHas[z0 * G + x0]) continue; nDeep++; deepIn.push({ x: px, z: pz, i: z0 * G + x0, depth: d.depth }); }
      // solve
      const free = []; for (let i = 0; i < G * G; i++) if (lcHas[i] && !fixed[i]) free.push(i);
      const W = 1.85; let it = 0, maxd = 1;
      for (; it < 600 && maxd > 0.004; it++) { maxd = 0;
        for (const i of free) { const x = i % G, v = lcVal[i]; let sum = 0;
          for (const j of [x > 0 ? i - 1 : -1, x < G - 1 ? i + 1 : -1, i - G, i + G]) sum += (j >= 0 && j < G * G && lcHas[j]) ? lcVal[j] : v;
          const nv = v + W * (sum / 4 - v); const d = Math.abs(nv - v); if (d > maxd) maxd = d; lcVal[i] = nv; } }
      // innermost basins (inside the deepest contour around them): a smooth bowl down to the recorded deepest point,
      // or about half a contour step below the contour when the lake has no deepest-point reading there
      { const lineMask = new Uint8Array(G * G); for (let i = 0; i < G * G; i++) if (fixed[i]) lineMask[i] = 1;
        const dC = distanceTransform(lineMask, G, G, false), seen = new Uint8Array(G * G), stack = [], comp = [];
        for (const i0 of free) { if (seen[i0]) continue; const b0 = band[i0]; let inner = true; comp.length = 0; stack.push(i0); seen[i0] = 1;
          while (stack.length) { const i = stack.pop(); comp.push(i); const x = i % G;
            for (const j of [x > 0 ? i - 1 : -1, x < G - 1 ? i + 1 : -1, i - G, i + G]) { if (j < 0 || j >= G * G || !lcHas[j]) continue;
              if (fixed[j]) { if (lcVal[j] > b0 + 0.05) inner = false; continue; }
              if (!seen[j] && Math.abs(band[j] - b0) < 0.01) { seen[j] = 1; stack.push(j); } } }
          if (!inner || b0 <= 0.01) continue;
          const inSet = new Set(comp), dp = deepIn.find(d => inSet.has(d.i));
          let maxC = 0; for (const i of comp) if (dC[i] > maxC) maxC = dC[i]; if (maxC < 1) continue;
          const step = nextOf(b0) - b0, target = dp ? Math.max(b0, dp.depth) : b0 + step * 0.5;
          for (const i of comp) { const x = i % G + 0.5, z = (i / G | 0) + 0.5;
            let t = dp ? dC[i] / (dC[i] + Math.hypot(x - dp.x, z - dp.z) + 1e-6) : dC[i] / maxC; t = Math.min(1, Math.max(0, t));
            lcVal[i] = b0 + (target - b0) * t * t * (3 - 2 * t); } } }
      let n = 0, deepest = 0; for (let i = 0; i < G * G; i++) if (lcHas[i]) { lcVal[i] = Math.max(0.3, lcVal[i]); depth2[i] = lcVal[i]; n++; if (lcVal[i] > deepest) deepest = lcVal[i]; }
      if (n) log(`Inland lake depths from Michigan DNR maps: ${(n * 4 / 1e4).toFixed(1)} ha, deepest ${Math.round(deepest)} m${nDeep ? '' : ' (no deepest-point reading)'}`);
      else lcHas = null;
    }
  }
  // ---------- opt-in: measured lake bottom (USACE/NOAA topobathy lidar, NAVD88 m on the 2 m grid)
  let hiW = null, hiD = null;
  const tb = input.topobathy;
  if (tb && tb.grid && tb.G === G) {
    // datum check: survey ground points vs. the elevation model on dry land (both should be NAVD88)
    let off = 0; if (tb.gx && tb.gx.length > 200) {
      const d = []; for (let k = 0; k < tb.gx.length; k++) { const x = tb.gx[k] | 0, z = tb.gz[k] | 0; if (x < 0 || z < 0 || x >= S || z >= S || water2[(z >> 1) * G + (x >> 1)]) continue; const v = tb.ge[k] - elev[z * S + x]; if (Math.abs(v) < 80) d.push(v); }
      if (d.length > 100) { d.sort((a, b) => a - b); off = d[d.length >> 1]; if (Math.abs(off) < 0.3) off = 0; }
    }
    // fill small survey gaps (surf, murky water) from neighbors, up to ~12 m
    const g = Float32Array.from(tb.grid);
    for (let pass = 0; pass < 6; pass++) { const nx = Float32Array.from(g); let ch = 0;
      for (let z = 1; z < G - 1; z++) for (let x = 1; x < G - 1; x++) { const i = z * G + x; if (g[i] === g[i] || !water2[i]) continue; let sm = 0, c = 0; for (const j of [i - 1, i + 1, i - G, i + G]) if (g[j] === g[j]) { sm += g[j]; c++; } if (c >= 2) { nx[i] = sm / c; ch++; } }
      g.set(nx); if (!ch) break; }
    const cover = new Uint8Array(G * G); let n = 0;
    hiD = new Float32Array(G * G);
    for (let i = 0; i < G * G; i++) if (water2[i] && g[i] === g[i]) { cover[i] = 1; hiD[i] = Math.max(0.3, surf2[i] - (g[i] - off)); n++; }
    if (n) {
      const dIn = distanceTransform(cover, G, G, true); hiW = new Float32Array(G * G);
      for (let i = 0; i < G * G; i++) if (cover[i]) hiW[i] = Math.min(1, dIn[i] / 15); // ~30 m feather into the standard depth map
      log(`Measured lake bottom: ${(n * 4 / 1e4).toFixed(1)} ha of water${off ? ` (datum shift ${off.toFixed(1)} m)` : ''}`);
    } else hiD = null;
  }
  const depthS = boxBlur(depth2, G, G, 2);
  if (hiW) { const hs = boxBlur(hiD, G, G, 1); for (let i = 0; i < G * G; i++) if (hiW[i] > 0) depthS[i] = hiW[i] * hs[i] + (1 - hiW[i]) * depthS[i]; }
  if (lcHas) for (let i = 0; i < G * G; i++) if (lcHas[i]) depthS[i] = lcVal[i]; // already smooth: skip the blur so contours keep their true depths
  // ---------- 1 m columns: top Y, water level, material
  const top = new Int16Array(S * S), wl = new Int16Array(S * S).fill(-999), mat = new Uint16Array(S * S);
  const landDistGreat = great ? distanceTransform(water2.map(v => v === 1 ? 1 : 0), G, G, false) : null; // cells from great lake (land)
  const beachHint = new Uint8Array(G * G);
  for (const el of osm) { const t = el.tags || {}; if (t.natural === 'beach' || t.natural === 'sand' || t.leisure === 'beach_resort') for (const ring of polysOf(el)) fillPolygon(beachHint, G, G, ring.map(([a, b]) => P2(a, b)), 1); }
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const i = z * S + x, j = (z >> 1) * G + (x >> 1); const k = water2[j];
    if (k) {
      const sy = toY(surf2[j]); const W = Math.round(sy);
      const by = Math.min(W - 1, Math.round(sy - depthS[j] * vs));
      top[i] = by; wl[i] = W; mat[i] = k === 1 ? B.sand : k === 2 ? B.gravel : B.sand;
    } else {
      const y = Math.round(toY(elev[i])); top[i] = y;
      let m = B.grass_block;
      if (beachHint[j]) m = B.sand;
      else if (landDistGreat && landDistGreat[j] * 2 <= 60 && y <= SEA + 4) m = B.sand;
      mat[i] = m;
    }
  }
  // streams (not hydro-flattened): 2-wide water at ground level
  if (streams.length) {
    const tmp = new Uint8Array(S * S);
    for (const g of streams) { if (g) drawLine(tmp, S, S, g.map(([a, b]) => toBlock(area, a, b)), 2.2, 1); }
    for (let i = 0; i < S * S; i++) if (tmp[i] && wl[i] === -999) { wl[i] = top[i]; top[i] = top[i] - 1; mat[i] = B.gravel; }
  }
  // ---------- features
  const ops = new Ops(NC);
  const roadMask = new Uint8Array(S * S); // 1 road, 2 parking, 3 path
  const bldMask = new Uint8Array(S * S);
  const PB = (lat, lon) => toBlock(area, lat, lon);
  const ways = osm.filter(e => e.type === 'way' && e.geometry);
  if (feat.roads) {
    const RW = { motorway: 9, trunk: 9, primary: 9, secondary: 8, tertiary: 7, residential: 6, unclassified: 6, living_street: 5, service: 4, motorway_link: 6, trunk_link: 6, primary_link: 6, secondary_link: 6, tertiary_link: 5, track: 3, footway: 2, cycleway: 2, path: 2, pedestrian: 4, steps: 2, bridleway: 2 };
    const SURF = { track: B.dirt_path, path: B.dirt_path, bridleway: B.dirt_path, footway: B.smooth_stone, cycleway: B.smooth_stone, pedestrian: B.smooth_stone, steps: B.smooth_stone };
    const CENTER = { primary: 1, secondary: 1, tertiary: 1, trunk: 1 };
    const rsurf = new Uint16Array(S * S), ctr = new Uint8Array(S * S);
    for (const w of ways) if (w.tags.amenity === 'parking' && w.geometry.length > 3 && !w.tags.parking?.includes('underground') && w.tags.parking !== 'multi-storey') {
      const tmp = w.geometry.map(g => PB(g.lat, g.lon)); fillPolygon(rsurf, S, S, tmp, B.polished_andesite); fillPolygon(roadMask, S, S, tmp, 2);
    }
    const roads = ways.filter(w => RW[w.tags.highway] && !(w.tags.tunnel && w.tags.tunnel !== 'no') && w.tags.covered !== 'yes' && !(w.tags.level && /^-|;-/.test(w.tags.level) && !(w.tags.bridge && w.tags.bridge !== 'no')) && w.tags.highway !== 'raceway' && w.tags.indoor !== 'yes' && !(w.tags.layer && +w.tags.layer < 0));
    const PEDW = { footway: 1, path: 1, steps: 1, pedestrian: 1, cycleway: 1, bridleway: 1, corridor: 1 };
    const lanesOf = w => { const n = parseInt(w.tags.lanes); return n > 0 && n < 12 && !SURF[w.tags.highway] ? n : 0; };
    const widthOf = w => { const n = lanesOf(w), base = RW[w.tags.highway]; return n ? Math.max(base * 0.8, Math.min(30, n * 3.3 + 1)) : base; };
    const laneMask = new Uint8Array(S * S);
    roads.sort((a, b) => widthOf(a) - widthOf(b));
    const bridges = [];
    // smoothed road surface height (float blocks): along each centerline, then blended across junctions
    const terrY = i => toY(elev[i]);
    const rh = new Float32Array(S * S).fill(NaN);
    for (const w of roads) {
      const pts = w.geometry.map(g => PB(g.lat, g.lon)); const hw = w.tags.highway;
      const RWw = widthOf(w);
      if (w.tags.bridge && w.tags.bridge !== 'no') { bridges.push({ pts, hw, w: RWw, layer: +w.tags.layer || 1, surf: SURF[hw] || B.polished_deepslate, ped: !!PEDW[hw], steps: hw === 'steps' }); continue; }
      drawLine(rsurf, S, S, pts, RWw, SURF[hw] || B.gray_concrete);
      drawLine(roadMask, S, S, pts, RWw, SURF[hw] ? 3 : 1);
      { const n = lanesOf(w), oneway = w.tags.oneway === 'yes' || hw === 'motorway' || /_link$/.test(hw); // dashed white lines between lanes
        if (n >= 2) { const lw = (RWw - 1) / n; const offs = []; if (oneway) for (let k = 1; k < n; k++) offs.push(-RWw / 2 + 0.5 + k * lw); else for (let k = 1; k < n / 2; k++) { offs.push(k * lw, -k * lw); }
          for (const d of offs) drawLine(laneMask, S, S, offsetLine(pts, d), 1, 1); } }
      if (CENTER[hw] && w.tags.oneway !== 'yes') drawLine(ctr, S, S, pts, 1, 1);
      // dense centerline samples every ~1 m with terrain height, then a moving average over ~16 m
      const sm = [];
      for (let k = 0; k + 1 < pts.length; k++) {
        const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
        for (let t = 0; t < n; t++) sm.push([ax + (bx - ax) * t / n, az + (bz - az) * t / n]);
      }
      sm.push(pts[pts.length - 1]);
      const hs = sm.map(([x, z]) => { const xi = Math.round(x), zi = Math.round(z); if (xi < 0 || zi < 0 || xi >= S || zi >= S) return NaN; const i = zi * S + xi; return wl[i] === -999 ? terrY(i) : NaN; });
      const W8 = 8, out = new Float32Array(hs.length);
      for (let k = 0; k < hs.length; k++) { let sum = 0, c = 0; for (let j = Math.max(0, k - W8); j <= Math.min(hs.length - 1, k + W8); j++) if (hs[j] === hs[j]) { sum += hs[j]; c++; } out[k] = c ? sum / c : NaN; }
      const r = RWw / 2 + 0.5, ri = Math.ceil(r);
      for (let k = 0; k < sm.length; k++) {
        const v = out[k]; if (v !== v) continue; const [cx, cz] = sm[k];
        for (let z = Math.max(0, Math.floor(cz - ri)); z <= Math.min(S - 1, Math.ceil(cz + ri)); z++) for (let x = Math.max(0, Math.floor(cx - ri)); x <= Math.min(S - 1, Math.ceil(cx + ri)); x++) {
          const dx = x + 0.5 - cx, dz = z + 0.5 - cz; if (dx * dx + dz * dz <= r * r) rh[z * S + x] = v;
        }
      }
    }
    // parking lots and any unassigned road pixels start from the ground itself
    for (let i = 0; i < S * S; i++) if (rsurf[i] && rh[i] !== rh[i] && wl[i] === -999) rh[i] = terrY(i);
    // blend junctions/lots: masked box blur over road pixels only (separable, 2 passes)
    const isRoad = i => rsurf[i] && wl[i] === -999 && rh[i] === rh[i];
    for (let pass = 0; pass < 2; pass++) for (const horiz of [true, false]) {
      const R = 3, tmp = new Float32Array(rh);
      for (let a = 0; a < S; a++) {
        let sum = 0, cnt = 0; const at = b => horiz ? a * S + b : b * S + a;
        for (let b = 0; b < Math.min(S, R); b++) { const i = at(b); if (isRoad(i)) { sum += rh[i]; cnt++; } }
        for (let b = 0; b < S; b++) {
          const add = b + R, rem = b - R - 1;
          if (add < S) { const i = at(add); if (isRoad(i)) { sum += rh[i]; cnt++; } }
          if (rem >= 0) { const i = at(rem); if (isRoad(i)) { sum -= rh[i]; cnt--; } }
          const i = at(b); if (isRoad(i) && cnt) tmp[i] = sum / cnt;
        }
      }
      rh.set(tmp);
    }
    // apply: road becomes the ground surface (cut or fill), with half-slabs on .5 steps
    const SLAB = new Map([[B.polished_deepslate, B.road_slab], [B.yellow_concrete, B.road_slab], [B.white_concrete, B.road_slab], [B.smooth_stone, B.walk_slab], [B.polished_andesite, B.lot_slab]]);
    const roadY = new Int16Array(S * S).fill(-999); roadSurf = new Float32Array(S * S).fill(NaN);
    // zebra crosswalks on each street just outside its intersections (vehicle roads, not highways)
    const crossMask = new Uint8Array(S * S);
    { const CROSS = { primary: 1, secondary: 1, tertiary: 1, residential: 1, unclassified: 1, living_street: 1, primary_link: 1, secondary_link: 1, tertiary_link: 1 };
      const nodeWays = new Map(), K = (x, z) => Math.round(x) + ',' + Math.round(z);
      for (const w of roads) { if (!CROSS[w.tags.highway] || (w.tags.bridge && w.tags.bridge !== 'no')) continue; const pts = w.geometry.map(g => PB(g.lat, g.lon));
        pts.forEach((p, k) => { const key = K(p[0], p[1]); if (!nodeWays.has(key)) nodeWays.set(key, []); nodeWays.get(key).push({ w, pts, k }); }); }
      for (const [key, list] of nodeWays) {
        const names = new Set(list.map(e => e.w.tags.name || e.w.id || Math.random())); if (list.length < 3 && names.size < 2) continue;
        const maxW = Math.max(...list.map(e => widthOf(e.w)));
        for (const e of list) for (const dir of [-1, 1]) {
          const q = e.pts[e.k + dir]; if (!q) continue; const p = e.pts[e.k];
          let dx = q[0] - p[0], dz = q[1] - p[1]; const L = Math.hypot(dx, dz); if (L < maxW / 2 + 6) continue; dx /= L; dz /= L;
          const W = widthOf(e.w), d0 = maxW / 2 + 1.5;
          for (let t = -W / 2 + 1; t <= W / 2 - 1; t += 2) for (let a = 0; a < 3; a += 0.5) {
            const x = Math.floor(p[0] + dx * (d0 + a) - dz * t), z = Math.floor(p[1] + dz * (d0 + a) + dx * t); if (x >= 0 && z >= 0 && x < S && z < S) crossMask[z * S + x] = 1; }
        }
      }
    }
    const rsl = new Uint16Array(S * S); // surface block per road pixel
    for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
      const i = z * S + x; let s = rsurf[i]; if (!s || wl[i] !== -999) continue;
      const t = terrY(i); let h = rh[i] === rh[i] ? Math.min(t + 3, Math.max(t - 3, rh[i])) : t;
      if (crossMask[i] && s === B.gray_concrete) s = B.white_concrete;
      else if (ctr[i] && s === B.gray_concrete && (((x + z) / 3) | 0) % 2 === 0) s = B.yellow_concrete;
      else if (laneMask[i] && s === B.gray_concrete && !ctr[i] && (((x + z) / 3) | 0) % 2 === 0) s = B.white_concrete;
      if (s === B.gray_concrete) s = B.polished_deepslate; // asphalt: full block and slab share one texture
      rsl[i] = s; roadSurf[i] = SLAB.get(s) ? Math.round(h * 2) / 2 : Math.round(h);
    }
    // clean-up: rounding near a half-block boundary leaves small islands (dips and bumps) in otherwise level road.
    // Merge any small patch into the level that surrounds it.
    {
      const seen = new Uint8Array(S * S), stack = [], comp = [];
      for (let pass = 0; pass < 3; pass++) {
        seen.fill(0); let merged = 0;
        for (let i0 = 0; i0 < S * S; i0++) {
          const L0 = roadSurf[i0]; if (L0 !== L0 || seen[i0]) continue;
          comp.length = 0; stack.length = 0; stack.push(i0); seen[i0] = 1; const border = new Map(); let big = false;
          while (stack.length) {
            const i = stack.pop(); comp.push(i); if (comp.length > 80) big = true;
            const x = i % S;
            for (const j of [x > 0 ? i - 1 : -1, x < S - 1 ? i + 1 : -1, i - S, i + S]) {
              if (j < 0 || j >= S * S) continue; const L = roadSurf[j]; if (L !== L) continue;
              if (L === L0) { if (!seen[j]) { seen[j] = 1; stack.push(j); } }
              else border.set(L, (border.get(L) || 0) + 1);
            }
          }
          if (big || !border.size) continue;
          let tot = 0, bestL = 0, bestN = 0; for (const [L, n] of border) { tot += n; if (n > bestN) { bestN = n; bestL = L; } }
          const allUp = [...border.keys()].every(L => L > L0), allDown = [...border.keys()].every(L => L < L0);
          const noNewSteps = [...border.keys()].every(L => Math.abs(L - bestL) <= 0.5), slabOK = Number.isInteger(bestL) || comp.every(i => SLAB.get(rsl[i]));
          if ((bestN / tot >= 0.6 || allUp || allDown) && noNewSteps && slabOK && Math.abs(bestL - L0) <= 1) {
            for (const i of comp) roadSurf[i] = SLAB.get(rsl[i]) ? bestL : Math.round(bestL);
            merged++;
          }
        }
        if (!merged) break;
      }
    }
    for (let i = 0; i < S * S; i++) {
      const hq = roadSurf[i]; if (hq !== hq) continue;
      const x = i % S, z = (i / S) | 0, s = rsl[i], slab = SLAB.get(s), yf = Math.floor(hq);
      top[i] = yf; mat[i] = s; roadY[i] = yf;
      if (slab && hq - yf >= 0.5) ops.add(x, yf + 1, z, slab, 0);
    }
    // shoulders: taper 3 blocks of ground toward the road so it is not in a trench or on a wall
    let cur = [];
    for (let i = 0; i < S * S; i++) if (roadY[i] !== -999) cur.push(i);
    const near = new Int16Array(S * S).fill(-999), dist = new Uint8Array(S * S);
    for (const i of cur) near[i] = roadY[i];
    for (let d = 1; d <= 3; d++) {
      const next = [];
      for (const i of cur) { const x = i % S, z = (i / S) | 0;
        for (const j of [x > 0 ? i - 1 : -1, x < S - 1 ? i + 1 : -1, z > 0 ? i - S : -1, z < S - 1 ? i + S : -1]) {
          if (j < 0 || near[j] !== -999 || wl[j] !== -999 || rsurf[j]) continue; near[j] = near[i]; dist[j] = d; next.push(j);
        } }
      cur = next;
    }
    for (let i = 0; i < S * S; i++) if (dist[i]) { const r = near[i], t = top[i]; if (Math.abs(r - t) <= 6) top[i] = Math.round(t + (r - t) * (1 - dist[i] / 4)); }
    // ---- railways: ballast and rails at ground level; elevated sections go with the bridges below
    const RAILS = { rail: 1, light_rail: 1, subway: 1, tram: 1, narrow_gauge: 1, monorail: 1, funicular: 1 };
    const railY = new Int16Array(S * S).fill(-999); let nRail = 0;
    for (const w of ways) {
      const t = w.tags, rt = t.railway; if (!RAILS[rt] || (t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || (t.layer && +t.layer < 0) || t.service === 'yard' && false) continue;
      const pts = w.geometry.map(g => PB(g.lat, g.lon)); const tracks = Math.max(1, Math.min(4, parseInt(t.tracks) || 1)), wid = rt === 'tram' ? 2.6 : 2.6 + (tracks - 1) * 3.8;
      nRail++;
      if (t.bridge && t.bridge !== 'no') { bridges.push({ pts, hw: '', w: wid + 1, layer: +t.layer || 1, surf: B.polished_blackstone, rail: true, tracks }); continue; }
      if (rt === 'tram') { // street running: rails set into the road
        for (const [x, z, ew] of alongLine(pts)) { const i = z * S + x; if (roadY[i] !== -999 && roadSurf[i] === Math.floor(roadSurf[i])) ops.add(x, roadY[i] + 1, z, rail(ew), 0); }
        continue;
      }
      const bed = new Set(); const tmp = []; drawLineCb(pts, wid, i => { if (!bed.has(i)) { bed.add(i); tmp.push(i); } });
      for (const i of tmp) { if (wl[i] !== -999 || roadY[i] !== -999 || bldMask[i]) continue; mat[i] = B.gravel; railY[i] = top[i]; if (!roadMask[i]) roadMask[i] = 4; }
      for (const d of trackOffsets(tracks)) for (const [x, z, ew] of alongLine(offsetLine(pts, d))) { const i = z * S + x; if (railY[i] === -999) continue; ops.add(x, top[i] + 1, z, rail(ew), 0); }
    }
    function trackOffsets(n) { const o = []; for (let k = 0; k < n; k++) o.push((k - (n - 1) / 2) * 3.8); return o; }
    function alongLine(pts) { // 1-block steps along a polyline with the rail direction (east-west or north-south)
      const out = [], seen = new Set();
      for (let k = 0; k + 1 < pts.length; k++) { const [ax, az] = pts[k], [bx, bz] = pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * 1.5)), ew = Math.abs(bx - ax) >= Math.abs(bz - az);
        for (let t = 0; t <= n; t++) { const x = Math.floor(ax + (bx - ax) * t / n), z = Math.floor(az + (bz - az) * t / n); if (x < 0 || z < 0 || x >= S || z >= S) continue; const key = z * S + x; if (seen.has(key)) continue; seen.add(key); out.push([x, z, ew]); } }
      return out;
    }
    function drawLineCb(pts, width, cb) { const r = Math.max(0.5, width / 2), ri = Math.ceil(r);
      for (let k = 0; k + 1 < pts.length; k++) { const [ax, az] = pts[k], [bx, bz] = pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.7));
        for (let t = 0; t <= n; t++) { const cx = ax + (bx - ax) * t / n, cz = az + (bz - az) * t / n;
          for (let z = Math.max(0, Math.floor(cz - ri)); z <= Math.min(S - 1, Math.ceil(cz + ri)); z++) for (let x = Math.max(0, Math.floor(cx - ri)); x <= Math.min(S - 1, Math.ceil(cx + ri)); x++) { const dx = x + 0.5 - cx, dz = z + 0.5 - cz; if (dx * dx + dz * dz <= r * r) cb(z * S + x, x, z); } } } }
    // ---- bridges, overpasses and elevated lines
    // deck height along each bridge: start from its ends, lift (at most 1 block per 5 m) to clear the roads, rails and water it crosses,
    // and keep chains of bridge segments (viaducts, elevated tracks) up in the air where they meet each other.
    const groundKeys = new Set(); const key = (x, z) => Math.round(x) + ',' + Math.round(z);
    for (const w of ways) { const t = w.tags; if (!(RW[t.highway] || RAILS[t.railway]) || (t.bridge && t.bridge !== 'no')) continue; for (const g of w.geometry) { const [x, z] = PB(g.lat, g.lon); groundKeys.add(key(x, z)); } }
    const grounded = ([x, z]) => { for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (groundKeys.has(key(x + dx, z + dz))) return true; return false; };
    const GRADE = 0.2, CLEAR = 5;
    const under = []; // non-bridge roads and rails, for true crossings
    for (const w of ways) { const t = w.tags; if (!((RW[t.highway] && !SURF[t.highway]) || RAILS[t.railway]) || (t.bridge && t.bridge !== 'no') || (t.tunnel && t.tunnel !== 'no')) continue;
      const pts = w.geometry.map(g => PB(g.lat, g.lon)); let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); } under.push({ pts, bb: [x0, z0, x1, z1], rail: !!RAILS[t.railway] }); }
    const segX = (a, b, c, d) => { const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1], den = r0 * s1 - r1 * s0; if (Math.abs(den) < 1e-9) return -1; const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1; };
    const surfAt = i => roadSurf[i] === roadSurf[i] ? roadSurf[i] : railY[i] !== -999 ? railY[i] : wl[i] !== -999 ? wl[i] : top[i];
    for (const br of bridges) {
      const sm = [], sd = []; let acc = 0;
      for (let k = 0; k + 1 < br.pts.length; k++) { const [ax, az] = br.pts[k], [bx, bz] = br.pts[k + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L)); for (let t = 0; t < n; t++) { sm.push([ax + (bx - ax) * t / n, az + (bz - az) * t / n]); sd.push(acc + L * t / n); } acc += L; }
      sm.push(br.pts[br.pts.length - 1]); sd.push(acc); br.sm = sm; br.sd = sd; br.len = acc;
      const inS = ([x, z]) => x >= 0 && z >= 0 && x < S && z < S;
      br.endH = [sm[0], sm[sm.length - 1]].map(p => inS(p) ? surfAt((Math.floor(p[1])) * S + Math.floor(p[0])) : NaN);
      br.endG = [grounded(sm[0]), grounded(sm[sm.length - 1])];
      // what the deck has to clear: water under it, and roads/rails whose lines really cross its centerline (not ones meeting it at an end)
      const need = new Float32Array(sm.length).fill(-Infinity), skip = br.w / 2 + 3, r = br.w / 2 + 0.5;
      for (let k = 0; k < sm.length; k++) {
        if (sd[k] < skip || acc - sd[k] < skip) continue; const [cx, cz] = sm[k];
        for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
          if (x < 0 || z < 0 || x >= S || z >= S) continue; const i = z * S + x; if (wl[i] !== -999) need[k] = Math.max(need[k], wl[i] + 2);
        }
      }
      let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity; for (const [x, z] of br.pts) { bx0 = Math.min(bx0, x); bz0 = Math.min(bz0, z); bx1 = Math.max(bx1, x); bz1 = Math.max(bz1, z); }
      for (const u of under) {
        if (u.bb[0] > bx1 || u.bb[2] < bx0 || u.bb[1] > bz1 || u.bb[3] < bz0) continue;
        let d0 = 0;
        for (let k = 0; k + 1 < br.pts.length; k++) { const a = br.pts[k], b = br.pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (let j = 0; j + 1 < u.pts.length; j++) { const t = segX(a, b, u.pts[j], u.pts[j + 1]); if (t < 0) continue; const dd = d0 + t * L; if (dd < 3 || acc - dd < 3) continue;
            const x = Math.floor(a[0] + (b[0] - a[0]) * t), z = Math.floor(a[1] + (b[1] - a[1]) * t); if (x < 0 || z < 0 || x >= S || z >= S) continue; const i = z * S + x;
            const base = roadSurf[i] === roadSurf[i] ? roadSurf[i] : railY[i] !== -999 ? railY[i] : top[i]; const kk = Math.min(sm.length - 1, Math.max(0, Math.round(dd)));
            let ki = 0; while (ki + 1 < sd.length && sd[ki + 1] <= dd) ki++; need[ki] = Math.max(need[ki], base + CLEAR + (u.rail ? 1 : 0)); }
          d0 += L; }
      }
      br.need = need; let mx = -Infinity; for (const v of need) if (v > mx) mx = v; br.maxNeed = mx;
    }
    // ends that join other bridge segments take the larger height of the segments meeting there (passes spread it along a chain).
    // Rail decks are placed first; walkways and stairs that end next to one meet it at platform level.
    const endMap = new Map(); for (const br of bridges) for (const e of [0, 1]) { const p = e ? br.sm[br.sm.length - 1] : br.sm[0], k = key(p[0], p[1]); if (!endMap.has(k)) endMap.set(k, []); endMap.get(k).push([br, e]); }
    for (const br of bridges) for (const e of [0, 1]) { const p = e ? br.sm[br.sm.length - 1] : br.sm[0]; if ((endMap.get(key(p[0], p[1])) || []).length < 2) br.endG[e] = true; } // a dead end sits on the ground
    const railDeck = new Int16Array(S * S).fill(-999);
    const nearDeck = (p, R) => { let best = -999, bd = Infinity; const x0 = Math.floor(p[0]), z0 = Math.floor(p[1]); for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) { const x = x0 + dx, z = z0 + dz; if (x < 0 || z < 0 || x >= S || z >= S) continue; const v = railDeck[z * S + x]; if (v !== -999 && dx * dx + dz * dz < bd) { bd = dx * dx + dz * dz; best = v; } } return best; };
    const settleEnds = list => {
      for (const br of list) br.endV = br.endH.map((h, e) => { if (br.endG[e]) return h; const p = e ? br.sm[br.sm.length - 1] : br.sm[0], x = Math.floor(p[0]), z = Math.floor(p[1]), wet = x >= 0 && z >= 0 && x < S && z < S && wl[z * S + x] !== -999;
        if (!br.rail) { const d = nearDeck(p, 10); if (d !== -999) return d + 1; } // station walkway or stair meeting an elevated platform
        const own = wet ? h + 2 : h + CLEAR; return Math.max(isFinite(br.maxNeed) && !br.steps ? br.maxNeed : -Infinity, own); });
      for (let pass = 0; pass < 3; pass++) for (const l of endMap.values()) { let v = -Infinity; for (const [br, e] of l) if (!br.endG[e] && list.includes(br)) v = Math.max(v, br.endV[e]); if (isFinite(v)) for (const [br, e] of l) if (!br.endG[e] && list.includes(br)) br.endV[e] = v; }
    };
    const btmp = new Int32Array(S * S).fill(-1); let nOver = 0;
    const slabOf = surf => surf === B.polished_deepslate ? B.road_slab : surf === B.smooth_stone ? B.walk_slab : surf === B.polished_blackstone ? B.blackstone_slab : surf;
    const stamp = br => {
      const { sm, sd, len, need } = br, n = sm.length, a0 = isFinite(br.endV[0]) ? br.endV[0] : SEA + 1, a1 = isFinite(br.endV[1]) ? br.endV[1] : a0;
      const hgt = new Float32Array(n);
      for (let k = 0; k < n; k++) hgt[k] = a0 + (a1 - a0) * (len ? sd[k] / len : 0);
      if (!br.steps) for (let j = 0; j < n; j++) if (isFinite(need[j])) for (let k = 0; k < n; k++) { const v = need[j] - GRADE * Math.abs(sd[k] - sd[j]); if (v > hgt[k]) hgt[k] = v; }
      let lifted = false; for (let k = 0; k < n; k++) if (isFinite(need[k]) && hgt[k] > a0 + 2) lifted = true; if (lifted) nOver++;
      const r = br.w / 2 + 0.5, touched = [];
      for (let k = 0; k < n; k++) { const [cx, cz] = sm[k];
        for (let z = Math.max(0, Math.floor(cz - r)); z <= Math.min(S - 1, Math.ceil(cz + r)); z++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(S - 1, Math.ceil(cx + r)); x++) { const dx = x + 0.5 - cx, dz = z + 0.5 - cz; if (dx * dx + dz * dz > r * r) continue; const i = z * S + x; if (btmp[i] < 0) touched.push(i); btmp[i] = k; } }
      const isDeck = i => btmp[i] >= 0;
      const dirAt = k => { const a = sm[Math.max(0, k - 1)], b = sm[Math.min(n - 1, k + 1)]; let ux = b[0] - a[0], uz = b[1] - a[1]; const L = Math.hypot(ux, uz) || 1; return [ux / L, uz / L]; };
      const offs = br.rail ? trackOffsets(br.tracks) : [], bedMax = br.rail ? Math.max(...offs.map(Math.abs)) + 1.1 : 0;
      for (const i of touched) {
        const x = i % S, z = (i / S) | 0, k = btmp[i];
        let h = br.rail ? Math.round(hgt[k]) : Math.round(hgt[k] * 2) / 2; const y = Math.floor(h), half = h - y >= 0.5;
        if (roadSurf[i] === roadSurf[i] && roadSurf[i] >= h - 0.25 && (sd[k] < r + 2 || len - sd[k] < r + 2)) continue; // the approach road already carries this part
        if (y <= top[i] && wl[i] === -999 && railY[i] === -999 && roadSurf[i] !== roadSurf[i]) { top[i] = y; mat[i] = br.rail ? B.gravel : br.surf; if (half) ops.add(x, y + 1, z, slabOf(br.surf), 0); if (!roadMask[i]) roadMask[i] = br.rail ? 4 : 1; continue; }
        const edge = (x > 0 && !isDeck(i - 1)) || (x < S - 1 && !isDeck(i + 1)) || (z > 0 && !isDeck(i - S)) || (z < S - 1 && !isDeck(i + S));
        if (!roadMask[i]) roadMask[i] = br.rail ? 4 : 1;
        if (br.rail) { // open steel structure: a bed under each track, girders beneath, a gap between tracks, railings at the sides
          const [ux, uz] = dirAt(k), d = (x + 0.5 - sm[k][0]) * -uz + (z + 0.5 - sm[k][1]) * ux;
          const bed = offs.some(o => Math.abs(d - o) <= 1.1), girder = offs.some(o => Math.abs(d - o) <= 0.5);
          railDeck[i] = y;
          if (bed) { ops.add(x, y, z, B.polished_blackstone, 0); if (girder && y - 1 > top[i]) ops.add(x, y - 1, z, B.polished_blackstone, 0); }
          else if (Math.abs(d) > bedMax - 0.2) { ops.add(x, y, z, B.blackstone_slab, 0); if (edge) ops.add(x, y + 1, z, B.iron_bars, 0); }
          for (let kk = 1; kk <= 3; kk++) if (!(edge && kk === 1 && !bed)) ops.add(x, y + kk, z, B.air, 0);
          continue;
        }
        ops.add(x, y, z, br.surf, 0); if (half) ops.add(x, y + 1, z, slabOf(br.surf), 0);
        for (let kk = half ? 2 : 1; kk <= 3; kk++) ops.add(x, y + kk, z, B.air, 0);
        if (edge && y > top[i] + 1) ops.add(x, y + (half ? 2 : 1), z, br.ped ? B.iron_bars : B.wall, 0);
      }
      if (br.rail) { // paired steel columns at the sides with a cross beam, every 12 m; never in the roadway
        for (let k = 6; k < n - 3; k += 12) { const [ux, uz] = dirAt(k), [cx, cz] = sm[k], y = Math.round(hgt[k]), side = bedMax + 0.4;
          let ok = 0; const cols = [-side, side].map(t => [Math.floor(cx - uz * t), Math.floor(cz + ux * t)]);
          for (const [px, pz] of cols) { if (px < 0 || pz < 0 || px >= S || pz >= S) continue; const i = pz * S + px; if (y - top[i] < 4 || (roadSurf[i] === roadSurf[i] && roadMask[i] === 1) || railY[i] !== -999 || wl[i] !== -999) continue; for (let yy = top[i] + 1; yy < y; yy++) ops.add(px, yy, pz, B.polished_blackstone, 0); ok++; }
          if (ok) for (let t = -side; t <= side; t += 0.5) { const px = Math.floor(cx - uz * t), pz = Math.floor(cz + ux * t); if (px >= 0 && pz >= 0 && px < S && pz < S && y - 1 > top[pz * S + px]) ops.add(px, y - 1, pz, B.polished_blackstone, 0); } }
        for (const d of offs) { // rails
          const pts2 = offsetLine(sm.filter((_, k) => k % 2 === 0).concat([sm[n - 1]]), d);
          for (const [x, z, ew] of alongLine(pts2)) { const i = z * S + x; if (btmp[i] < 0) continue; const y = Math.round(hgt[btmp[i]]); if (y > top[i] || roadSurf[i] !== roadSurf[i]) { ops.add(x, y, z, B.polished_blackstone, 0); ops.add(x, y + 1, z, rail(ew), 0); } }
        }
      } else if (!br.steps) { // piers: road bridges 2x2 stone, walkways a slim post; kept off roads, rails and paths underneath
        const step = br.ped ? 10 : 14;
        for (let k = Math.floor(step / 2); k < n - 2; k += step) { const [cx, cz] = sm[k], x = Math.floor(cx), z = Math.floor(cz); if (x < 1 || z < 1 || x >= S - 1 || z >= S - 1) continue; const y = Math.floor(Math.round(hgt[k] * 2) / 2);
          for (const [px, pz] of br.ped ? [[x, z]] : [[x, z], [x + 1, z], [x, z + 1], [x + 1, z + 1]]) { const i = pz * S + px; if (y - top[i] < 4 || (roadSurf[i] === roadSurf[i] && wl[i] === -999) || railY[i] !== -999) continue; for (let yy = top[i] + 1; yy < y; yy++) ops.add(px, yy, pz, br.ped ? B.wall : B.stone_bricks, 0); } }
      }
      for (const i of touched) btmp[i] = -1;
    };
    const rails = bridges.filter(b => b.rail), others = bridges.filter(b => !b.rail);
    settleEnds(rails); for (const br of rails) stamp(br);
    settleEnds(others); for (const br of others) stamp(br);
    // elevated station platforms (railway=platform beside an elevated line): deck at track level, yellow edge, railing, canopy
    let nPlat = 0;
    for (const el of osm) {
      const t = el.tags || {}; if (!(t.railway === 'platform' || (t.public_transport === 'platform' && (t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes')))) continue;
      if ((t.layer && +t.layer < 0) || (t.level && /^-/.test(t.level)) || (t.tunnel && t.tunnel !== 'no')) continue;
      const rings = el.type === 'way' && el.geometry ? [el.geometry] : (el.members || []).filter(m => m.geometry && m.role !== 'inner').map(m => m.geometry); if (!rings.length) continue;
      const pm = new Set();
      for (const g of rings) { const pts = g.map(q => PB(q.lat, q.lon)); const closed = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.5;
        if (closed) { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); } x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0)); const w = Math.min(S, Math.ceil(x1) + 1) - x0, hh = Math.min(S, Math.ceil(z1) + 1) - z0; if (w <= 0 || hh <= 0) continue; const m = new Uint8Array(w * hh); fillPolygon(m, w, hh, pts.map(([x, z]) => [x - x0, z - z0]), 1); for (let k = 0; k < w * hh; k++) if (m[k]) pm.add((z0 + ((k / w) | 0)) * S + x0 + (k % w)); }
        else drawLineCb(pts, 3, i => pm.add(i)); }
      if (!pm.size) continue; let cx = 0, cz = 0; for (const i of pm) { cx += i % S; cz += (i / S) | 0; } cx /= pm.size; cz /= pm.size;
      const dY = nearDeck([cx, cz], 12); if (dY === -999) continue; const y = dY + 1; nPlat++;
      for (const i of [...pm]) { const x = i % S; for (const d of [1, -1, S, -S]) { if ((d === 1 && x >= S - 2) || (d === -1 && x < 2)) continue; const j1 = i + d, j2 = i + 2 * d; if (j2 < 0 || j2 >= S * S) continue; if (railDeck[j2] !== -999 && railDeck[j1] === -999 && !pm.has(j1)) pm.add(j1); } } // close the gap to the tracks
      const isP = i => pm.has(i) && railDeck[i] === -999;
      for (const i of pm) {
        if (railDeck[i] !== -999 || bldMask[i]) continue; const x = i % S, z = (i / S) | 0; if (y - top[i] < 3) continue;
        const nb4 = [x > 0 ? i - 1 : -1, x < S - 1 ? i + 1 : -1, i - S, i + S].filter(j => j >= 0 && j < S * S);
        const byTrack = nb4.some(j => railDeck[j] !== -999), outer = nb4.some(j => !isP(j) && railDeck[j] === -999), inner = nb4.every(j => isP(j) || railDeck[j] !== -999);
        ops.add(x, y - 1, z, B.polished_blackstone, 0); ops.add(x, y, z, byTrack ? B.yellow_concrete : B.smooth_stone, 0);
        for (let kk = 1; kk <= 3; kk++) ops.add(x, y + kk, z, outer && kk === 1 ? B.iron_bars : B.air, 0);
        if (inner && !byTrack) { ops.add(x, y + 4, z, B.blackstone_slab, 0); if ((x * 7 + z * 3) % 11 === 0) for (let kk = 1; kk <= 3; kk++) ops.add(x, y + kk, z, B.polished_blackstone, 0); }
        if (!roadMask[i]) roadMask[i] = 4;
      }
    }
    // docks / piers over water
    const dock = new Uint8Array(S * S);
    for (const w of ways) if (w.tags.man_made === 'pier' || w.tags.man_made === 'boardwalk' || w.tags.leisure === 'slipway') {
      const pts = w.geometry.map(g => PB(g.lat, g.lon)); const closed = w.geometry.length > 3 && w.geometry[0].lat === w.geometry[w.geometry.length - 1].lat && w.geometry[0].lon === w.geometry[w.geometry.length - 1].lon;
      if (closed) fillPolygon(dock, S, S, pts, 1); else drawLine(dock, S, S, pts, +w.tags.width || 2, 1);
    }
    for (let i = 0; i < S * S; i++) if (dock[i] && wl[i] !== -999) ops.add(i % S, wl[i] + 1, (i / S) | 0, B.spruce_slab, 0);
    log(`Roads: ${roads.length} ways, ${bridges.length} bridges (${nOver} raised over roads or rails)${nRail ? `, ${nRail} rail lines` : ''}${nPlat ? `, ${nPlat} elevated platforms` : ''}`);
  }
  // ---------- lidar points (optional): heights above bare ground, bucketed on an 8 m grid
  let lid = null, nLidar = 0;
  if (input.lidar && input.lidar.n > 0) {
    const L = input.lidar, n = L.n, C8 = Math.ceil(S / 8);
    // datum offset: lidar ground points vs our elevation model (handles ellipsoid vs orthometric heights)
    const d = [];
    for (let i = 0; i < L.gn; i++) { const x = L.gx[i] | 0, z = L.gz[i] | 0; if (x >= 0 && z >= 0 && x < S && z < S) d.push(L.ge[i] - elev[z * S + x]); }
    d.sort((a, b) => a - b); const off = d.length > 50 ? d[d.length >> 1] : 0;
    const h = new Float32Array(n), cell = new Int32Array(n), cnt = new Int32Array(C8 * C8 + 1);
    for (let i = 0; i < n; i++) { const x = L.x[i] | 0, z = L.z[i] | 0; if (x < 0 || z < 0 || x >= S || z >= S) { cell[i] = -1; continue; } h[i] = L.e[i] - off - elev[z * S + x]; cell[i] = (z >> 3) * C8 + (x >> 3); cnt[cell[i] + 1]++; }
    for (let c = 0; c < C8 * C8; c++) cnt[c + 1] += cnt[c];
    const idx = new Int32Array(n), fill = cnt.slice(0, C8 * C8);
    for (let i = 0; i < n; i++) if (cell[i] >= 0) idx[fill[cell[i]]++] = i;
    lid = { L, h, idx, start: cnt, C8 };
    log(`Lidar: ${n.toLocaleString()} points (ground offset ${off.toFixed(1)} m)`);
  }
  function lidarHeights(m, w, hgt, x0, z0) { // heights of points falling inside a footprint raster
    if (!lid) return null; const out = [];
    for (let cz = z0 >> 3; cz <= (z0 + hgt) >> 3; cz++) for (let cx = x0 >> 3; cx <= (x0 + w) >> 3; cx++) {
      if (cx < 0 || cz < 0 || cx >= lid.C8 || cz >= lid.C8) continue; const c = cz * lid.C8 + cx;
      for (let k = lid.start[c]; k < lid.start[c + 1]; k++) { const i = lid.idx[k]; const lx = (lid.L.x[i] | 0) - x0, lz = (lid.L.z[i] | 0) - z0; if (lx >= 0 && lz >= 0 && lx < w && lz < hgt && m[lz * w + lx]) out.push(lid.h[i]); }
    }
    return out;
  }
  // ---------- buildings
  let nB = 0;
  const lighthouses = [];
  if (feat.buildings) {
    const blds = [];
    for (const f of (input.fema || [])) { if (!f.r || !f.r.length) continue; const ring = f.r.reduce((a, b) => b.length > a.length ? b : a); blds.push({ pts: ring.map(([lo, la]) => PB(la, lo)), cls: f.a.OCC_CLS || 'Unclassified', occ: (f.a.PRIM_OCC || '').toLowerCase(), out: f.a.OUTBLDG, src: 'fema' }); }
    const osmB = [];
    for (const el of osm) { const t = el.tags || {}; if (!t.building || t.building === 'no' || t['building:part']) continue; for (const ring of polysOf(el)) osmB.push({ pts: ring.map(([a, b]) => PB(a, b)), tags: t }); }
    // match OSM to FEMA. Similar sizes: FEMA outline + OSM tags. An OSM building much larger than the FEMA pieces inside it
    // (downtown towers are often split into several FEMA polygons) wins outright and replaces them.
    const cent = blds.map(b => centroid(b.pts));
    const areaOf = pts => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]); return Math.abs(a) / 2; };
    const fArea = blds.map(b => areaOf(b.pts));
    const grid = new Map(); cent.forEach((c, i) => { const k = ((c[0] / 50) | 0) + ',' + ((c[1] / 50) | 0); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    const nearF = (x0, z0, x1, z1) => { const out = []; for (let gx = ((x0 / 50) | 0) - 1; gx <= ((x1 / 50) | 0) + 1; gx++) for (let gz = ((z0 / 50) | 0) - 1; gz <= ((z1 / 50) | 0) + 1; gz++) for (const i of (grid.get(gx + ',' + gz) || [])) out.push(i); return out; };
    const clsOf = bt => ['commercial', 'retail', 'office', 'hotel', 'supermarket'].includes(bt) ? 'Commercial' : ['industrial', 'warehouse'].includes(bt) ? 'Industrial' : ['school', 'church', 'public', 'civic', 'government'].includes(bt) ? 'Education' : ['barn', 'farm_auxiliary', 'shed', 'greenhouse'].includes(bt) ? 'Agriculture' : 'Residential';
    for (const ob of osmB) {
      if (ob.tags.man_made === 'lighthouse') { lighthouses.push({ pts: ob.pts, tags: ob.tags }); continue; }
      const c = centroid(ob.pts); let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of ob.pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      const cands = nearF(x0, z0, x1, z1).filter(i => !blds[i].dead && (pip(cent[i], ob.pts) || pip(c, blds[i].pts)));
      const oa = areaOf(ob.pts), bt = ob.tags.building;
      if (!cands.length) { blds.push({ pts: ob.pts, cls: clsOf(bt), occ: bt, out: ['shed', 'garage', 'garages'].includes(bt), osm: ob.tags, src: 'osm' }); continue; }
      let big = 0, best = cands[0]; for (const i of cands) if (fArea[i] > big) { big = fArea[i]; best = i; }
      const tallTag = (parseFloat(ob.tags.height) || 0) > 30 || (parseInt(ob.tags['building:levels']) || 0) >= 8;
      let sumA = 0; for (const i of cands) sumA += fArea[i];
      // a tall OSM building, or one that FEMA only partly covers: use its full outline
      if (oa > 1.8 * big && (tallTag || sumA < 0.6 * oa)) { const cl = blds[best].cls; for (const i of cands) blds[i].dead = true; blds.push({ pts: ob.pts, cls: cl === 'Residential' && bt !== 'yes' ? clsOf(bt) : cl, occ: blds[best].occ || bt, out: false, osm: ob.tags, src: 'osm' }); }
      else blds[best].osm = ob.tags;
    }
    for (let i = blds.length - 1; i >= 0; i--) if (blds[i].dead) blds.splice(i, 1);
    for (const el of osm) if (el.type === 'node' && el.tags && el.tags.man_made === 'lighthouse' && el.lat) { const [x, z] = PB(el.lat, el.lon); lighthouses.push({ pts: [[x - 2, z - 2], [x + 2, z - 2], [x + 2, z + 2], [x - 2, z + 2]], tags: el.tags }); }
    const RES_WALL = [B.white_terracotta, B.light_gray_terracotta, B.smooth_sandstone, B.oak_planks, B.birch_planks, B.light_blue_terracotta, B.white_concrete, B.cyan_terracotta];
    const RES_ROOF = [B.deepslate_tiles, B.dark_oak_planks, B.gray_terracotta, B.black_concrete, B.brown_terracotta];
    const DT_WALL = [B.bricks, B.terracotta, B.stone_bricks, B.red_terracotta, B.brown_terracotta, B.smooth_sandstone];
    // OSM building:colour / roof:colour / building:material -> nearest Minecraft block
    const NAMED = { white: '#f0f0f0', black: '#111111', gray: '#808080', grey: '#808080', darkgray: '#555555', darkgrey: '#555555', lightgray: '#c8c8c8', lightgrey: '#c8c8c8', silver: '#c0c0c0',
      red: '#a03030', darkred: '#702020', maroon: '#702020', brown: '#7a4a2a', tan: '#d2b48c', beige: '#e8dcc0', cream: '#f2ead0', ivory: '#f5f2e0', yellow: '#d8c040', gold: '#c8a040', orange: '#c87030',
      blue: '#3a5a9a', lightblue: '#8ab0d8', navy: '#203050', green: '#3a7a40', darkgreen: '#20502a', teal: '#2a7a7a', cyan: '#40a0a8', pink: '#e0a0a8', purple: '#6a4a8a', sandybrown: '#d0a060', khaki: '#c8b880', salmon: '#d08070' };
    const WALL_RGB = [[B.white_concrete, 207, 213, 214], [B.quartz_block, 236, 230, 223], [B.calcite, 223, 224, 220], [B.light_gray_concrete, 125, 125, 115], [B.smooth_stone, 158, 158, 158], [B.andesite, 136, 136, 136],
      [B.gray_concrete, 54, 57, 61], [B.smooth_basalt, 72, 72, 78], [B.polished_blackstone, 53, 48, 56], [B.black_concrete, 8, 10, 15], [B.smooth_sandstone, 216, 203, 155], [B.white_terracotta, 209, 178, 161],
      [B.light_gray_terracotta, 135, 106, 97], [B.terracotta, 152, 94, 67], [B.bricks, 150, 97, 83], [B.red_terracotta, 143, 61, 46], [B.brown_terracotta, 77, 51, 35], [B.red_concrete, 142, 32, 32],
      [B.cyan_terracotta, 86, 91, 91], [B.light_blue_terracotta, 113, 108, 137], [B.cyan_concrete, 21, 119, 136], [B.stone_bricks, 122, 121, 122], [B.oak_planks, 162, 130, 78]];
    const ROOF_RGB = [[B.gray_concrete, 54, 57, 61], [B.black_concrete, 8, 10, 15], [B.deepslate_tiles, 54, 54, 55], [B.light_gray_concrete, 125, 125, 115], [B.white_concrete, 207, 213, 214], [B.red_terracotta, 143, 61, 46], [B.brown_terracotta, 77, 51, 35], [B.cyan_terracotta, 86, 91, 91], [B.polished_andesite, 132, 134, 133]];
    const rgbOf = v => { if (!v) return null; let t = String(v).trim().toLowerCase().replace(/[\s_-]/g, ''); if (NAMED[t]) t = NAMED[t]; let m = /^#?([0-9a-f]{6})$/.exec(t); if (m) return [0, 2, 4].map(k => parseInt(m[1].slice(k, k + 2), 16)); m = /^#?([0-9a-f]{3})$/.exec(t); if (m) return [0, 1, 2].map(k => parseInt(m[1][k] + m[1][k], 16)); return null; };
    const nearest = (rgb, table) => { let best = null, bd = Infinity; for (const [blk, r, g, b] of table) { const d = (rgb[0] - r) ** 2 * 2 + (rgb[1] - g) ** 2 * 4 + (rgb[2] - b) ** 2 * 3; if (d < bd) { bd = d; best = blk; } } return best; };
    const MAT = { brick: B.bricks, stone: B.stone_bricks, sandstone: B.smooth_sandstone, limestone: B.calcite, marble: B.quartz_block, granite: B.polished_andesite, concrete: B.light_gray_concrete, plaster: B.white_concrete, stucco: B.white_terracotta, wood: B.oak_planks, timber_framing: B.oak_planks, metal: B.light_gray_concrete, steel: B.light_gray_concrete, aluminium: B.light_gray_concrete, glass: null, mirror: null };
    // roof color from the aerial photo: median of the roof (edges and tree-green pixels left out) -> nearest roof block.
    // The reference colors are how each roof type tends to look in summer aerial photos, not the blocks' own colors.
    const IMG = input.imagery && input.imagery.G === (S >> 1) ? input.imagery : null;
    // reference colors after calibrating the photo so that the town's asphalt reads as 100 (photos vary in exposure and season)
    const ROOF_PHOTO = [[B.black_concrete, 55, 55, 58], [B.deepslate_tiles, 78, 78, 82], [B.gray_concrete, 100, 100, 100], [B.light_gray_concrete, 128, 128, 128], [B.smooth_stone, 150, 150, 148], [B.white_concrete, 178, 180, 180],
      [B.brown_terracotta, 96, 80, 70], [B.dark_oak_planks, 76, 65, 58], [B.terracotta, 122, 92, 76], [B.red_terracotta, 120, 70, 60], [B.cyan_terracotta, 84, 95, 106], [B.smooth_sandstone, 142, 130, 106]];
    let roadLum = 0;
    if (IMG) { const L = []; for (let i = 0; i < S * S; i += 7) if (roadMask[i] === 1) { const gi = ((i / S | 0) >> 1) * IMG.G + ((i % S) >> 1), r = IMG.rgb[gi * 3], g = IMG.rgb[gi * 3 + 1], b = IMG.rgb[gi * 3 + 2]; if (g > r + 10 && g > b + 6) continue; if (r + g + b > 30) L.push((r + g + b) / 3); }
      L.sort((p, q) => p - q); roadLum = L.length > 50 ? L[Math.floor(L.length * 0.4)] : 128; }
    const roofFromPhoto = (cells, m, w, h, x0, z0) => {
      if (!IMG) return null; const G2 = IMG.G, R = [], Gc = [], Bc = []; const seen = new Set();
      for (const k of cells) { const lx = k % w, lz = (k / w) | 0; if (lx < 2 || lz < 2 || lx >= w - 2 || lz >= h - 2 || !m[k - 2] || !m[k + 2] || !m[k - 2 * w] || !m[k + 2 * w]) continue;
        const gi = ((lz + z0) >> 1) * G2 + ((lx + x0) >> 1); if (seen.has(gi)) continue; seen.add(gi);
        const r = IMG.rgb[gi * 3], g = IMG.rgb[gi * 3 + 1], b = IMG.rgb[gi * 3 + 2]; if (r + g + b < 15) continue; if (g > r + 14 && g > b + 6) continue; // trees over the roof
        R.push(r); Gc.push(g); Bc.push(b); }
      if (R.length < 4) return null; const med = a => a.sort((p, q) => p - q)[a.length >> 1];
      const k = 100 / (roadLum || 128); return nearest([med(R) * k, med(Gc) * k, med(Bc) * k], ROOF_PHOTO);
    };
    const lookOf = o => { // -> { wall, roof, glassy, glass } from OSM tags (any may be missing)
      const out = {}; const mat = String(o['building:material'] || o['building:facade:material'] || '').toLowerCase().split(';')[0];
      const c = rgbOf(o['building:colour'] || o['building:color']); if (c) out.wall = nearest(c, WALL_RGB);
      if (mat in MAT) { if (MAT[mat]) out.wall = out.wall && mat !== 'brick' ? out.wall : MAT[mat]; else { out.glassy = true; if (c) { const lum = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; out.glass = lum < 70 ? B.tinted_glass : c[2] > c[0] + 20 ? B.light_blue_stained_glass : B.glass; } } }
      const rc = rgbOf(o['roof:colour'] || o['roof:color']); if (rc) out.roof = nearest(rc, ROOF_RGB);
      return out; };
    // OSM 3D building parts (downtowns are often mapped with per-part heights: towers, setbacks, podiums)
    const parts = [];
    const ROOF_SHAPES = { gabled: 'gabled', gable: 'gabled', pitched: 'gabled', saltbox: 'gabled', double_saltbox: 'gabled', quadruple_saltbox: 'gabled', gabled_row: 'gabled',
      hipped: 'hipped', hip: 'hipped', side_hipped: 'hipped', pyramidal: 'pyramidal', pyramid: 'pyramidal', 'half-hipped': 'halfhipped', half_hipped: 'halfhipped', 'side_half-hipped': 'halfhipped',
      round: 'round', barrel: 'round', vault: 'round', vaulted: 'round', mansard: 'mansard', gambrel: 'gambrel', skillion: 'skillion', shed: 'skillion', lean_to: 'skillion', monopitch: 'skillion',
      dome: 'dome', spherical: 'dome', cone: 'cone', conical: 'cone', circular: 'cone', spire: 'cone', onion: 'onion', flat: 'flat' };
    let nRoofLidar = 0;
    const metres = v => { if (v == null) return NaN; const t = String(v).trim(); const f = parseFloat(t); if (!isFinite(f)) return NaN; return /'|ft|feet/.test(t) ? f * 0.3048 : f; };
    for (const el of osm) {
      const t = el.tags || {}; if (!t['building:part'] || t['building:part'] === 'no') continue;
      const lv = parseInt(t['building:levels']); const H = metres(t.height) || (lv > 0 ? lv * 3.6 : NaN); if (!(H > 0)) continue;
      const mlv = parseInt(t['building:min_level']); const mn = metres(t.min_height) || (mlv > 0 ? mlv * 3.6 : 0);
      for (const ring of polysOf(el)) { const pts = ring.map(([a, b]) => PB(a, b)); let px0 = Infinity, pz0 = Infinity, px1 = -Infinity, pz1 = -Infinity; for (const [x, z] of pts) { px0 = Math.min(px0, x); pz0 = Math.min(pz0, z); px1 = Math.max(px1, x); pz1 = Math.max(pz1, z); } parts.push({ pts, H, mn, bb: [px0, pz0, px1, pz1] }); }
    }
    // plan every building first (heights), so the tallest towers can be fitted under the sky limit; then build
    const plans = [];
    for (const b of blds) { const pl = planOne(b); if (pl) plans.push(pl); }
    const SKY = 317; let maxTop = 0; for (const pl of plans) maxTop = Math.max(maxTop, pl.base + pl.hmax);
    let nTall = 0, squeeze = null;
    if (maxTop > SKY) {
      const mode = opts.towers || 'fit';
      if (mode === 'fit') { // keep everything under 100 m as is; compress what is above so the tallest just fits
        const H0 = 100; let worst = 0; for (const pl of plans) if (pl.hmax > H0) worst = Math.max(worst, (pl.hmax - H0) / Math.max(1, SKY - pl.base - H0));
        if (worst > 1) squeeze = h => h <= H0 ? h : H0 + (h - H0) / worst;
      }
      for (const pl of plans) { if (pl.stands) continue; const lim = SKY - pl.base; if (pl.hmax > lim || squeeze && pl.hmax > 100) { nTall++; const f = h => Math.min(lim, squeeze ? Math.round(squeeze(h)) : h); if (pl.hcol) { for (const k of pl.cells) pl.hcol[k] = f(pl.hcol[k]); pl.hmax = f(pl.hmax); } else { const tot = Math.min(lim - 2, f(pl.story * pl.floors)); pl.floors = Math.max(1, Math.floor(tot / pl.story)); pl.hmax = pl.story * pl.floors; } } }
      log(squeeze ? `${nTall} tall building(s) shortened to fit under Minecraft's sky limit (heights above 100 m compressed, order kept)` : `${nTall} tall building(s) cut off at Minecraft's sky limit`);
    }
    let nStands = 0;
    for (const pl of plans) { if (pl.stands) { renderStands(pl); nStands++; } else if (pl.hcol) renderTower(pl); else renderSimple(pl); nB++; }
    if (nStands) log(`Open-air stadiums and grandstands: ${nStands}`);
    { const rc = {}; for (const pl of plans) if (!pl.stands && !pl.hcol) { const k = pl.flat ? 'flat' : pl.shape || 'hipped'; rc[k] = (rc[k] || 0) + 1; }
      log(`Roofs: ${Object.entries(rc).sort((a, b) => b[1] - a[1]).map(([k, n]) => n + ' ' + k).join(', ')}${nRoofLidar ? ` (${nRoofLidar} shapes read from lidar)` : ''}`); }
    for (const L of lighthouses) buildLighthouse(L);
    log(`Buildings: ${nB}${lighthouses.length ? ' + ' + lighthouses.length + ' lighthouse(s)' : ''}${lid ? ` (${nLidar} with lidar-measured heights)` : ''}`);
    function planOne(b) {
      const pts = b.pts; if (pts.length < 3) return false;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      x0 = Math.floor(x0) - 1; z0 = Math.floor(z0) - 1; const w = Math.ceil(x1) - x0 + 2, h = Math.ceil(z1) - z0 + 2;
      if (w > 400 || h > 400 || x0 < 0 || z0 < 0 || x0 + w >= S || z0 + h >= S) return false;
      const m = new Uint8Array(w * h); fillPolygon(m, w, h, pts.map(([x, z]) => [x - x0, z - z0]), 1);
      let area = 0, gmax = -999, wet = 0; const cells = [];
      for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (m[z * w + x]) { const gi = (z + z0) * S + x + x0; area++; cells.push(z * w + x); if (wl[gi] !== -999) wet++; else if (top[gi] > gmax) gmax = top[gi]; }
      if (area < 10 || wet > area / 2) return false;
      const c = centroid(pts); const o = b.osm || {}; const cls = b.cls, occ = b.occ || '', bt = o.building || '';
      const sid = (Math.abs(Math.round(c[0]) * 7919 + Math.round(c[1]) * 104729)) % 1000003; const pick = (L, k) => L[Math.floor(sid / Math.pow(7, k || 0)) % L.length];
      let flat = false, story = 4, floors = 1, cap = 6, wall, roof;
      const dense = denseAround(c);
      if (cls === 'Residential') {
        wall = pick(RES_WALL); roof = pick(RES_ROOF, 1);
        if (area < 45 || b.out || ['garage', 'shed', 'garages', 'carport'].includes(bt)) { story = 3; cap = 2; }
        else if (occ.includes('manufactured') || bt === 'static_caravan') { story = 3; cap = 1; }
        else if (occ.includes('multi') || bt === 'apartments' || area > 350) { floors = area < 1200 ? 2 : 3; cap = 4; }
        else floors = area > 150 ? 2 : 1;
      } else if (cls === 'Commercial') {
        if (dense) { wall = pick(DT_WALL); roof = B.gray_concrete; flat = true; floors = 2; }
        else { wall = pick([B.light_gray_concrete, B.quartz_block, B.smooth_sandstone, B.bricks, B.white_terracotta]); roof = B.gray_concrete; flat = area > 250; story = area > 600 ? 5 : 4; }
      } else if (cls === 'Industrial') { wall = B.light_gray_concrete; roof = B.gray_concrete; flat = true; story = 7; }
      else if (cls === 'Agriculture') { wall = pick([B.red_terracotta, B.red_terracotta, B.white_terracotta, B.dark_oak_planks]); roof = pick([B.dark_oak_planks, B.deepslate_tiles]); story = area > 120 ? 5 : 3; cap = 5; }
      else if (['Education', 'Government', 'Assembly'].includes(cls)) { wall = B.bricks; roof = B.gray_concrete; flat = true; floors = 2; }
      else { wall = pick([B.light_gray_concrete, B.white_terracotta, B.oak_planks]); roof = B.gray_concrete; flat = area > 200; }
      const look = lookOf(o); if (look.wall) wall = look.wall;
      const photoRoof = look.roof ? null : roofFromPhoto(cells, m, w, h, x0, z0); // real roof color from aerial photos, unless OSM says
      if (look.roof) roof = look.roof; else if (photoRoof) roof = photoRoof;
      const wk = input.wiki && o.wikidata ? input.wiki[String(o.wikidata).split(';')[0].trim()] : null; // landmark facts
      const lv = parseInt(o['building:levels']) || (wk && wk.floors) || 0; if (lv > 0) floors = lv;
      const hgt = metres(o.height) || (wk && wk.height) || NaN; if (hgt > 0 && !lv) floors = Math.max(1, Math.round(hgt / story));
      if (floors > 12) { story = 4; flat = true; if (hgt > 0) floors = Math.max(1, Math.round(hgt / story)); }
      // measured heights from lidar beat any estimate: eave ~ 15th percentile of roof points, ridge ~ 90th
      const base = gmax + 1;
      // per-column heights for tall or stepped buildings: OSM building parts first, then lidar on a 2 m grid
      const pl = { b, cells, m, w, h, x0, z0, base, story, floors, flat, cap, wall, roof, cls, hcol: null, hmax: 0 };
      // open-air stadiums and grandstands: build only the stands from measured heights; the field stays open to the sky
      const stadiumTag = ['stadium', 'grandstand'].includes(bt) || o.leisure === 'stadium';
      if (stadiumTag || area > 10000) {
        const rh = columnHeights(pl, o, true);
        if (rh && rh.lidar) { const vals = cells.map(k => rh.hc[k]).sort((p, q) => p - q), lowFrac = vals.filter(v => v < 3.5).length / vals.length, q90 = vals[Math.floor(vals.length * 0.9)];
          const roofed = lowFrac < 0.12 && vals[Math.floor(vals.length * 0.5)] > 12; // a dome: the lidar sees a roof over the middle
          if ((stadiumTag && !roofed) || (lowFrac > 0.3 && q90 > 8 && area > 10000)) {
            pl.stands = rh.hc; pl.hmax = Math.ceil(q90); pl.wall = look.wall || pick([B.bricks, B.light_gray_concrete, B.stone_bricks, B.smooth_sandstone], 3); nLidar++; return pl; } }
        else if (stadiumTag && !lid) { // no lidar here: a ring of stands rising toward the rim, unless the ground itself is a bowl
          const dIn = distanceTransform(m, w, h, true); let maxD = 0; for (const k of cells) if (dIn[k] > maxD) maxD = dIn[k];
          let rim = 0, mid = 0, nr = 0, nm = 0; for (const k of cells) { const gi = ((k / w | 0) + z0) * S + (k % w) + x0; if (dIn[k] < maxD * 0.2) { rim += top[gi]; nr++; } else if (dIn[k] > maxD * 0.7) { mid += top[gi]; nm++; } }
          const bowl = nr && nm && rim / nr - mid / nm > 5, st = new Float32Array(w * h), ring = Math.max(6, maxD * 0.45);
          if (!bowl) for (const k of cells) if (dIn[k] < ring) st[k] = 4 + (1 - dIn[k] / ring) * Math.min(30, 6 + maxD * 0.4);
          pl.stands = st; pl.hmax = 36; pl.wall = look.wall || pick([B.bricks, B.light_gray_concrete, B.stone_bricks], 3); return pl; }
      }
      const hc = columnHeights(pl, o);
      if (hc) { pl.hcol = hc.hcol; pl.hmax = hc.hmax; pl.story = 4;
        pl.wall = look.wall || pick([B.light_gray_concrete, B.gray_concrete, B.black_concrete, B.white_concrete, B.quartz_block, B.polished_blackstone, B.calcite, B.smooth_basalt, B.smooth_sandstone, B.light_gray_terracotta], 2);
        pl.glass = look.glass || pick([B.glass, B.light_blue_stained_glass, B.tinted_glass, B.glass], 3);
        pl.style = look.glassy ? 'curtain' : look.wall ? pick(['punched', 'punched', 'ribbon'], 4) : pick(['curtain', 'curtain', 'punched', 'ribbon', 'ribbon'], 4);
        pl.pitch = pick([3, 4, 4, 5], 5); // window bay width
        pl.baseMat = [B.polished_andesite, B.smooth_stone, B.polished_blackstone, B.stone_bricks, B.calcite, B.polished_deepslate].filter(m => m !== pl.wall)[sid % 5];
        pl.roof = look.roof || photoRoof || B.gray_concrete; if (hc.lidar) nLidar++; return pl; }
      const lh = lidarHeights(m, w, h, x0, z0);
      if (lh && lh.length >= Math.max(6, area * 0.15)) {
        lh.sort((a, b) => a - b); const q = f => lh[Math.min(lh.length - 1, Math.floor(f * lh.length))];
        let eave = q(0.15); if (eave < 2.2) eave = q(0.35); const ridge = q(0.9);
        if (eave >= 2.2) {
          const wallH = eave; floors = Math.max(1, Math.round(wallH / 3.3)); story = Math.min(6, Math.max(3, Math.round(wallH / floors)));
          const rise = Math.round(ridge - wallH); flat = rise <= 1 || cls === 'Industrial'; cap = Math.max(1, Math.min(14, rise));
          nLidar++;
        }
      }
      // roof shape: OSM roof:shape, else what the lidar saw, else a gable on houses and barns (ideas from Arnis, github.com/louis-e/arnis, Apache 2.0)
      let shape = ROOF_SHAPES[String(o['roof:shape'] || '').trim().toLowerCase()] || null, ridgeX = null, rp = NaN;
      if (!shape && lid && area >= 30 && area <= 40000) { const rr = classifyRoof(b.pts, m, w, h, x0, z0); if (rr) { shape = rr.shape; ridgeX = rr.ridgeX; nRoofLidar++; } }
      if (shape === 'flat') flat = true;
      else if (shape) { if (flat) { flat = false; cap = Math.max(cap, 3); } }
      else if (!flat) { if (cls === 'Residential' || cls === 'Agriculture') shape = 'gabled'; else if (area > 400) flat = true; else shape = 'hipped'; } // big non-house roofs nobody saw pitched are flat
      const rH = metres(o['roof:height']) || (parseFloat(o['roof:levels']) > 0 ? parseFloat(o['roof:levels']) * 3 : NaN);
      if (rH > 0 && !flat) { cap = Math.max(1, Math.min(30, Math.round(rH))); if (hgt > 0 && !lv) floors = Math.max(1, Math.round((hgt - rH) / story)); }
      const ang = parseFloat(o['roof:angle']); if (ang > 5 && ang < 75) rp = Math.tan(ang * Math.PI / 180);
      const dirT = o['roof:direction'], ori = String(o['roof:orientation'] || '');
      if (dirT != null) { const COMP = { N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5, S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5 };
        const deg = isFinite(parseFloat(dirT)) ? parseFloat(dirT) : COMP[String(dirT).trim().toUpperCase()]; if (deg != null) { const a = deg * Math.PI / 180; ridgeX = Math.abs(Math.cos(a)) >= Math.abs(Math.sin(a)); pl.fall = [Math.sin(a), -Math.cos(a)]; pl.ridgeFixed = true; } }
      if (ridgeX == null) { let sx = 0, sz = 0, mx = 0, mz = 0; for (const k of cells) { mx += k % w; mz += (k / w) | 0; } mx /= area; mz /= area; for (const k of cells) { sx += (k % w - mx) ** 2; sz += (((k / w) | 0) - mz) ** 2; }
        ridgeX = sx >= sz; if (ori === 'across') ridgeX = !ridgeX; }
      Object.assign(pl, { story, floors, flat, cap, hmax: story * floors, shape, ridgeX, rp }); return pl;
    }
    // A roof the lidar saw (port of Arnis's survey/roofs.rs): fit a plane at every roof cell; where clean and pitched the cell slopes one way.
    // Slopes falling toward every wall: hipped; some walls with slopes running along them (gables) and the rest falling toward them: gabled.
    // Hardly any slopes and a middle no higher than the rim: flat. Anything else (one-way slopes may be solar panels) is left to the defaults.
    function classifyRoof(pts, m, w, h, x0, z0) {
      const ring = pts.map(([x, z]) => [x - x0, z - z0]); if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop(); if (ring.length < 3) return null;
      // roof points around the footprint (raw, so sparse surveys still read), with the terrain's slope under the outline added back;
      // only building-class points when the survey classifies them (trees over a roof aren't roof)
      const MG = 2, W2 = w + 2 * MG, H2 = h + 2 * MG, gi0 = (z0 + (h >> 1)) * S + x0 + (w >> 1), tRef = top[gi0], cl6 = lid.L.c, all2 = new Array(W2 * H2); let n6 = 0, nIn = 0;
      for (let cz = (z0 - MG) >> 3; cz <= (z0 + h + MG) >> 3; cz++) for (let cx = (x0 - MG) >> 3; cx <= (x0 + w + MG) >> 3; cx++) {
        if (cx < 0 || cz < 0 || cx >= lid.C8 || cz >= lid.C8) continue; const c = cz * lid.C8 + cx;
        for (let k = lid.start[c]; k < lid.start[c + 1]; k++) { const i = lid.idx[k], px = lid.L.x[i] - x0, pz = lid.L.z[i] - z0, lx = Math.floor(px), lz = Math.floor(pz); if (lx < -MG || lz < -MG || lx >= w + MG || lz >= h + MG || lid.h[i] <= 1.5) continue;
          const X = Math.min(S - 1, Math.max(0, lx + x0)), Z = Math.min(S - 1, Math.max(0, lz + z0)), six = cl6 && cl6[i] === 6 ? 1 : 0;
          if (lx >= 0 && lz >= 0 && lx < w && lz < h && m[lz * w + lx]) { nIn++; n6 += six; }
          const j2 = (lz + MG) * W2 + lx + MG; (all2[j2] || (all2[j2] = [])).push(px, pz, lid.h[i] + top[Z * S + X] - tRef, six); } }
      const only6 = n6 >= 30 && n6 >= nIn * 0.3, bk2 = only6 ? all2.map(q => { if (!q) return q; const r = []; for (let t = 0; t < q.length; t += 4) if (q[t + 3]) r.push(q[t], q[t + 1], q[t + 2], 1); return r.length ? r : undefined; }) : all2;
      // lay the outline on the roof: the shift (up to 2 blocks) covering most of its building-class points, the smallest of those
      let best = [-1, 99, 0, 0], area = 0; for (let k = 0; k < w * h; k++) if (m[k]) area++;
      const SH = only6 ? MG : 0; // without building classes, trees beside the house would pull the outline off it
      for (let sz = -SH; sz <= SH; sz++) for (let sx = -SH; sx <= SH; sx++) { let cov = 0; for (let lz = 0; lz < h; lz++) for (let lx = 0; lx < w; lx++) if (m[lz * w + lx] && bk2[(lz + sz + MG) * W2 + lx + sx + MG]) cov++;
        const mv = Math.abs(sx) + Math.abs(sz); if (cov > best[0] || cov === best[0] && mv < best[1]) best = [cov, mv, sx, sz]; }
      if (best[0] < 0.4 * area) return null;
      const [, , SX, SZ] = best, bk = new Array(w * h), g = new Float32Array(w * h).fill(NaN);
      for (let lz = 0; lz < h; lz++) for (let lx = 0; lx < w; lx++) { const q = bk2[(lz + SZ + MG) * W2 + lx + SX + MG]; if (!q) continue; const r = []; let mx = -Infinity; for (let t = 0; t < q.length; t += 4) { r.push(q[t] - SX, q[t + 1] - SZ, q[t + 2]); mx = Math.max(mx, q[t + 2]); } bk[lz * w + lx] = r; if (m[lz * w + lx]) g[lz * w + lx] = mx; }
      const walls = []; for (let i = 0; i < ring.length; i++) { const a = ring[i], b2 = ring[(i + 1) % ring.length], dx = b2[0] - a[0], dz = b2[1] - a[1], len = Math.hypot(dx, dz); if (len < 1e-9) continue;
        const dir = [dx / len, dz / len], mid = [a[0] + dx / 2, a[1] + dz / 2], pr = Math.min(0.3, len / 4); let n = [dir[1], -dir[0]];
        const mi = Math.floor(mid[1] + n[1] * pr) * w + Math.floor(mid[0] + n[0] * pr); if (mid[0] + n[0] * pr >= 0 && mid[1] + n[1] * pr >= 0 && mid[0] + n[0] * pr < w && mid[1] + n[1] * pr < h && m[mi]) n = [-n[0], -n[1]];
        walls.push({ a, dir, len, out: n }); }
      const nearest = (x, z) => { let best = null; walls.forEach((W, i) => { const t = Math.max(0, Math.min(1, ((x - W.a[0]) * W.dir[0] + (z - W.a[1]) * W.dir[1]) / W.len)), qx = W.a[0] + W.dir[0] * W.len * t, qz = W.a[1] + W.dir[1] * W.len * t, d = Math.hypot(x - qx, z - qz); if (!best || d < best[2]) best = [i, t, d]; }); return best; };
      let cellsN = 0; const slopes = [], rim = [], mid = [], all = [];
      for (let lz = 0; lz < h; lz++) for (let lx = 0; lx < w; lx++) { const j = lz * w + lx; if (!m[j]) continue;
        const nw = nearest(lx + 0.5, lz + 0.5); if (g[j] === g[j]) { all.push(g[j]); if (nw) { if (nw[2] <= 1.5) rim.push(g[j]); else if (nw[2] >= 3) mid.push(g[j]); } }
        let n = 0, su = 0, sw = 0, suu = 0, sww = 0, suw = 0, sv = 0, suv = 0, swv = 0, nb = 0; const P = [];
        for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) { const xx = lx + ox, zz = lz + oz; if (xx < 0 || zz < 0 || xx >= w || zz >= h) continue; const q = bk[zz * w + xx]; if (!q) continue; nb++;
          for (let t = 0; t < q.length; t += 3) { const u = q[t] - lx - 0.5, ww = q[t + 1] - lz - 0.5, v = q[t + 2]; P.push([u, ww, v]); n++; su += u; sw += ww; suu += u * u; sww += ww * ww; suw += u * ww; sv += v; suv += u * v; swv += ww * v; } }
        if (n < 6 || nb < 4) continue; cellsN++;
        const M = [[n, su, sw], [su, suu, suw], [sw, suw, sww]], R = [sv, suv, swv], det3 = q => q[0][0] * (q[1][1] * q[2][2] - q[1][2] * q[2][1]) - q[0][1] * (q[1][0] * q[2][2] - q[1][2] * q[2][0]) + q[0][2] * (q[1][0] * q[2][1] - q[1][1] * q[2][0]);
        const D = det3(M); if (Math.abs(D) < 1e-9) continue; const sol = col => det3(M.map((row, r) => row.map((v, c2) => c2 === col ? R[r] : v))) / D, A = sol(0), bx = sol(1), bz = sol(2);
        let mse = 0; for (const [u, v2, z] of P) mse += (z - (A + bx * u + bz * v2)) ** 2; if (Math.sqrt(mse / n) > 0.3) continue;
        const pitch = Math.hypot(bx, bz); if (pitch < 0.25 || pitch > 1.8 || !nw) continue;
        slopes.push({ f: [-bx / pitch, -bz / pitch], wall: nw[0], along: nw[1], off: nw[2] }); }
      if (cellsN < 10) return null;
      const med = v => { v.sort((p, q) => p - q); return v[v.length >> 1]; };
      let levelled; if (rim.length && mid.length) levelled = med(mid) - med(rim) <= 0.5; else { all.sort((p, q) => p - q); levelled = all.length ? all[Math.round((all.length - 1) * 0.9)] - all[Math.round((all.length - 1) * 0.1)] <= 1.5 : true; }
      const sloping = slopes.length / cellsN;
      if (sloping < 0.15) return levelled ? { shape: 'flat', ridgeX: null } : null;
      if (sloping < 0.35 || slopes.length < 12) return null;
      const N = slopes.length; let mx = 0, mz = 0; for (const sl of slopes) { mx += sl.f[0]; mz += sl.f[1]; } if (Math.hypot(mx / N, mz / N) >= 0.8) return null;
      const cs = Math.cos(35 * Math.PI / 180), sn = Math.sin(35 * Math.PI / 180), tow = sl => sl.f[0] * walls[sl.wall].out[0] + sl.f[1] * walls[sl.wall].out[1];
      if (slopes.filter(sl => tow(sl) <= -cs).length / N > 0.15) return null;
      const bands = walls.map(() => [0, 0, 0]);
      for (const sl of slopes) if (sl.off <= 2 && sl.along >= 0.25 && sl.along <= 0.75) { const t = tow(sl), bd = bands[sl.wall]; bd[0]++; if (t >= cs) bd[1]++; else if (Math.abs(t) <= sn) bd[2]++; }
      let longM = 0, readM = 0, eavesM = 0, gablesM = 0;
      walls.forEach((W, i) => { if (W.len < 3) return; longM += W.len; const [n, to, al] = bands[i]; if (n < 3) return; readM += W.len; if (to >= 0.6 * n) eavesM += W.len; else if (al >= 0.6 * n) gablesM += W.len; });
      if (readM > 0 && readM >= 0.85 * longM && gablesM === 0 && eavesM >= 0.8 * readM) return { shape: 'hipped', ridgeX: null };
      if (gablesM > 0 && eavesM > 0) { let c2 = 0, s2 = 0; for (const sl of slopes) { const a = 2 * Math.atan2(sl.f[1], sl.f[0]); c2 += Math.cos(a); s2 += Math.sin(a); }
        const ax = 0.5 * Math.atan2(s2, c2); return { shape: 'gabled', ridgeX: Math.hypot(c2 / N, s2 / N) >= 0.6 ? Math.abs(Math.sin(ax)) >= Math.abs(Math.cos(ax)) : null }; } // slopes falling along z: the ridge runs along x
      return null;
    }
    // Split a house outline into up to 4 overlapping rectangular wings (largest first, then whichever covers most of what's left);
    // null when one rectangle is the house, or the outline is turned or irregular (then one ridge over the whole outline).
    function wingsOf(pl) {
      const { m, w, h, cells } = pl, A = cells.length; if (A > 4000 || A < 40) return null;
      const cov = new Uint8Array(w * h), out = [], ps = new Int32Array((w + 1) * (h + 1));
      const cands = [], hg = new Int16Array(w); // every maximal all-inside rectangle (histogram method)
      for (let z = 0; z < h; z++) { for (let x = 0; x < w; x++) hg[x] = m[z * w + x] ? hg[x] + 1 : 0;
        const stk = []; for (let x = 0; x <= w; x++) { const hv = x < w ? hg[x] : 0; let left = x;
          while (stk.length && stk[stk.length - 1][1] >= hv) { const [l, ht] = stk.pop(); if (ht >= 3 && x - l >= 3) cands.push([l, z - ht + 1, x - 1, z]); left = l; }
          stk.push([left, hv]); } }
      if (!cands.length) return null;
      for (let it = 0; it < 4; it++) {
        for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) ps[(z + 1) * (w + 1) + x + 1] = ps[z * (w + 1) + x + 1] + ps[(z + 1) * (w + 1) + x] - ps[z * (w + 1) + x] + (m[z * w + x] && !cov[z * w + x] ? 1 : 0);
        const un = ([a, b, c, d]) => ps[(d + 1) * (w + 1) + c + 1] - ps[b * (w + 1) + c + 1] - ps[(d + 1) * (w + 1) + a] + ps[b * (w + 1) + a];
        let best = null, bs = 0; for (const r of cands) { const u = un(r); if (u > bs) { bs = u; best = r; } }
        if (!best || bs < Math.max(12, 0.1 * A)) break;
        if (!out.length && bs < 0.55 * A) return null; // no big rectangle: a turned or irregular outline
        const [a, b, c, d] = best; out.push({ x0: a, z0: b, x1: c, z1: d, ax: c - a >= d - b }); for (let z = b; z <= d; z++) for (let x = a; x <= c; x++) cov[z * w + x] = 1;
        let left = 0; for (const k of cells) if (!cov[k]) left++; if (left < 0.08 * A) break; }
      return out.length >= 2 ? out : null;
    }
    // Per-cell roof rise in blocks, stair facing and gable-end walls for a pitched roof.
    function roofPlan(pl) {
      const { cells, m, w, h, cap } = pl, shape = pl.shape || 'hipped', inside = (x, z) => x >= 0 && z >= 0 && x < w && z < h && m[z * w + x];
      const run = (dx, dz) => { const r = new Int16Array(w * h); const xs = dx > 0 ? [w - 1, -1, -1] : [0, w, 1], zs = dz > 0 ? [h - 1, -1, -1] : [0, h, 1];
        for (let z = zs[0]; z !== zs[1]; z += zs[2]) for (let x = xs[0]; x !== xs[1]; x += xs[2]) { const k = z * w + x; if (!m[k]) continue; r[k] = inside(x + dx, z + dz) ? r[(z + dz) * w + x + dx] + 1 : 0; } return r; };
      const dN = run(0, -1), dS = run(0, 1), dW = run(-1, 0), dE = run(1, 0), RX = pl.ridgeX !== false;
      const across = k => RX ? Math.min(dN[k], dS[k]) : Math.min(dW[k], dE[k]), along = k => RX ? Math.min(dW[k], dE[k]) : Math.min(dN[k], dS[k]);
      const raw = new Float32Array(w * h); let mxA = 0, mx4 = 0, cx = 0, cz = 0; for (const k of cells) { mxA = Math.max(mxA, across(k)); mx4 = Math.max(mx4, Math.min(dN[k], dS[k], dW[k], dE[k])); cx += k % w; cz += (k / w) | 0; }
      cx /= cells.length; cz /= cells.length; let R = 0; for (const k of cells) R = Math.max(R, Math.hypot(k % w - cx, ((k / w) | 0) - cz)); R += 0.5;
      const P = span => pl.rp > 0 ? pl.rp : Math.max(0.5, Math.min(1, cap / Math.max(1, span))); // at most one block up per block, so the stairs stay continuous
      const round = ['dome', 'onion', 'cone'].includes(shape), gableLike = ['gabled', 'gambrel', 'round', 'halfhipped', 'skillion'].includes(shape); // walls fill the triangle (or slope) at the ends
      // L, T and U shaped houses: one gable per wing, the highest wing wins where they meet (the valleys), as Arnis's roof_wings does
      const wings = ['gabled', 'gambrel', 'round', 'halfhipped'].includes(shape) && !pl.fall && pl.ridgeFixed !== true ? wingsOf(pl) : null, gAxis = new Uint8Array(w * h), won = new Int8Array(w * h).fill(-1);
      if (wings) for (const k of cells) { const x = k % w, z = (k / w) | 0; let bv = -1, bi = -1;
        wings.forEach((W, i) => { if (x < W.x0 || x > W.x1 || z < W.z0 || z > W.z1) return; const a = W.ax ? Math.min(z - W.z0, W.z1 - z) : Math.min(x - W.x0, W.x1 - x), half = W.ax ? (W.z1 - W.z0) / 2 : (W.x1 - W.x0) / 2;
          let v; if (shape === 'round') v = Math.max(cap, half * 0.6) * Math.sqrt(Math.max(0, 1 - (1 - a / Math.max(1, half)) ** 2)); else if (shape === 'gambrel') { const t = half * 0.45, pp = cap / Math.max(1, 1.7 * t + 0.45 * (half - t)); v = pp * (a <= t ? 1.7 * a : 1.7 * t + 0.45 * (a - t)); } else v = P(Math.floor(half)) * a;
          if (v > bv) { bv = v; bi = i; } });
        if (bi >= 0) { raw[k] = Math.min(bv, Math.max(cap, 1)); won[k] = bi; const W = wings[bi]; if (W.ax ? (x === W.x0 && !inside(x - 1, z)) || (x === W.x1 && !inside(x + 1, z)) : (z === W.z0 && !inside(x, z - 1)) || (z === W.z1 && !inside(x, z + 1))) gAxis[k] = W.ax ? 1 : 2; } }
      for (const k of cells) { if (won[k] >= 0) continue; const a = across(k), d4 = Math.min(dN[k], dS[k], dW[k], dE[k]), r = Math.hypot(k % w - cx, ((k / w) | 0) - cz) / R; let v;
        if (shape === 'gabled') v = P(mxA) * a;
        else if (shape === 'halfhipped') v = Math.min(P(mxA) * a, P(mxA) * (along(k) + mxA * 0.5));
        else if (shape === 'gambrel') { const t = mxA * 0.45, pp = cap / Math.max(1, 1.7 * t + 0.45 * (mxA - t)); v = pp * (a <= t ? 1.7 * a : 1.7 * t + 0.45 * (a - t)); }
        else if (shape === 'round') v = (pl.rp > 0 ? pl.rp * mxA : Math.max(cap, mxA * 0.6)) * Math.sqrt(Math.max(0, 1 - (1 - a / Math.max(1, mxA)) ** 2));
        else if (shape === 'skillion') { const f = pl.fall || (RX ? [0, 1] : [1, 0]), low = Math.abs(f[0]) > Math.abs(f[1]) ? (f[0] > 0 ? dE[k] : dW[k]) : (f[1] > 0 ? dS[k] : dN[k]); v = Math.min(cap, Math.max(1, cap) * low / Math.max(1, Math.abs(f[0]) > Math.abs(f[1]) ? dE[k] + dW[k] : dS[k] + dN[k])); }
        else if (shape === 'mansard') v = Math.min(cap, 1.6 * d4);
        else if (shape === 'dome') v = (pl.rp > 0 ? cap : Math.max(cap, R * 0.9)) * Math.sqrt(Math.max(0, 1 - r * r));
        else if (shape === 'onion') v = Math.max(cap, R) * 1.2 * Math.sqrt(Math.max(0, 1 - r * r)) * (r < 0.85 ? 1 : 0.6) + (r < 0.12 ? R * 0.6 : 0);
        else if (shape === 'cone') v = (pl.rp > 0 ? pl.rp * R : Math.max(cap, R * 1.5)) * (1 - r);
        else v = P(mx4) * d4; // hipped, pyramidal
        raw[k] = pl.rp > 0 || round || shape === 'round' ? v : Math.min(v, Math.max(cap, 1)); } // never above the measured (or tagged) roof height
      const rise = new Int16Array(w * h).fill(-1); for (const k of cells) rise[k] = Math.max(0, Math.round(raw[k]));
      const face = new Int8Array(w * h).fill(-1), gable = new Uint8Array(w * h), at = (x, z) => inside(x, z) ? rise[z * w + x] : -1;
      for (const k of cells) { const x = k % w, z = (k / w) | 0, r0 = rise[k], nb = [at(x, z - 1), at(x, z + 1), at(x - 1, z), at(x + 1, z)]; // N S W E
        if (wings ? gAxis[k] && rise[k] > 0 : gableLike && rise[k] > 0 && (RX ? (!inside(x - 1, z) || !inside(x + 1, z)) : (!inside(x, z - 1) || !inside(x, z + 1)))) gable[k] = wings ? gAxis[k] : RX ? 1 : 2;
        if (round) continue;
        let lo = -1, lv = 99; for (let q = 0; q < 4; q++) { if (gable[k] === 1 && q >= 2 || gable[k] === 2 && q < 2) continue; if (nb[q] < r0 && nb[q] < lv) { lv = nb[q]; lo = q; } }
        if (lo >= 0 && nb[lo ^ 1] >= r0) face[k] = lo ^ 1; } // stairs face up the slope, away from the lower side
      return { rise, face, gable };
    }
    function renderSimple(pl) {
      const { cells, m, w, h, x0, z0, base, story, floors, flat, cap, wall, roof } = pl, topY = base + story * floors;
      const inside = (x, z) => x >= 0 && z >= 0 && x < w && z < h && m[z * w + x];
      let RP = null, rSolid = roof, rStair = null;
      if (!flat) { RP = roofPlan(pl); const pr = pitchedRoof(roof); rSolid = pr.solid; rStair = pr.stair; }
      let doorCand = [];
      for (const k of cells) {
        const lx = k % w, lz = (k / w) | 0, X = lx + x0, Z = lz + z0, gi = Z * S + X;
        bldMask[gi] = 1;
        for (let y = top[gi] + 1; y < base; y++) ops.add(X, y, Z, B.stone_bricks, 0);
        const oN = !inside(lx, lz - 1), oS = !inside(lx, lz + 1), oW = !inside(lx - 1, lz), oE = !inside(lx + 1, lz);
        const edge = oN || oS || oW || oE, corner = (oN || oS) && (oW || oE);
        for (let f = 0; f < floors; f++) {
          const fb = base + f * story;
          if (!edge) ops.add(X, fb, Z, B.spruce_planks, 0);
          for (let kk = 0; kk < story; kk++) {
            const y = fb + kk;
            if (edge) { const win = !corner && (kk === 2 || (kk === 1 && story >= 5) || (kk === 3 && story >= 6)) && ((X + Z) % 3 !== 0); ops.add(X, y, Z, win ? B.glass : wall, 0); }
            else if (kk > 0 && floors <= 6) ops.add(X, y, Z, B.air, 0);
          }
        }
        if (flat) { ops.add(X, topY, Z, roof, 0); if (edge) ops.add(X, topY + 1, Z, wall, 0); }
        else { const rise = RP.rise[k], f = RP.face[k];
          for (let kk = 0; kk <= rise; kk++) ops.add(X, topY + kk, Z, kk < rise && RP.gable[k] ? wall : kk === rise && f >= 0 && rStair ? stairs(rStair, f) : rSolid, 0); }
        if (edge && !corner) doorCand.push([X, Z, oN ? 0 : oS ? 1 : oW ? 2 : 3]);
      }
      // door toward nearest road
      if (doorCand.length) {
        let best = null, bd = Infinity;
        for (const [X, Z, f] of doorCand) { const [dx, dz] = [[0, -1], [0, 1], [-1, 0], [1, 0]][f]; let d = 0; for (d = 1; d < 40; d++) { const xx = X + dx * d, zz = Z + dz * d; if (xx < 0 || zz < 0 || xx >= S || zz >= S) { d = 99; break; } if (roadMask[zz * S + xx] === 1 || roadMask[zz * S + xx] === 3) break; } if (d < bd) { bd = d; best = [X, Z, f]; } }
        if (!best) best = doorCand[0];
        const [X, Z, f] = best; const [dx, dz] = [[0, -1], [0, 1], [-1, 0], [1, 0]][f];
        ops.add(X, base + 1, Z, door(f, 'lower'), 0); ops.add(X, base + 2, Z, door(f, 'upper'), 0);
        const ox = X + dx, oz = Z + dz; if (ox >= 0 && oz >= 0 && ox < S && oz < S) { if (top[oz * S + ox] < base) ops.add(ox, base, oz, B.stone_bricks, 0); ops.add(ox, base + 1, oz, B.air, 0); ops.add(ox, base + 2, oz, B.air, 0); }
      }
      return true;
    }
    function columnHeights(pl, o, raw) { // -> { hcol: Int16 per footprint cell (blocks), hmax, lidar } or null for an ordinary building; raw: { hc (meters), lidar } with no shaping
      const { cells, m, w, h, x0, z0 } = pl, area = cells.length;
      const own = metres(o.height) || (parseInt(o['building:levels']) > 0 ? parseInt(o['building:levels']) * 3.6 : 0);
      let hc = null, src = null;
      const mine = parts.filter(p => p.bb[0] < x0 + w && p.bb[2] > x0 && p.bb[1] < z0 + h && p.bb[3] > z0);
      if (mine.length) {
        const hp = new Float32Array(w * h), tmp = new Uint8Array(w * h); let cov = 0;
        for (const p of mine) { tmp.fill(0); fillPolygon(tmp, w, h, p.pts.map(([x, z]) => [x - x0, z - z0]), 1); for (const k of cells) if (tmp[k] && p.H > hp[k]) hp[k] = p.H; }
        for (const k of cells) if (hp[k] > 0) cov++;
        if (cov > area * 0.3) { for (const k of cells) if (!(hp[k] > 0)) hp[k] = own; hc = hp; src = 'osm'; }
      }
      if (!hc && lid) {
        const w2 = (w + 1) >> 1, h2 = (h + 1) >> 1, bk = new Array(w2 * h2); let np = 0;
        for (let cz = z0 >> 3; cz <= (z0 + h) >> 3; cz++) for (let cx = x0 >> 3; cx <= (x0 + w) >> 3; cx++) {
          if (cx < 0 || cz < 0 || cx >= lid.C8 || cz >= lid.C8) continue; const c = cz * lid.C8 + cx;
          for (let k = lid.start[c]; k < lid.start[c + 1]; k++) { const i = lid.idx[k]; const lx = (lid.L.x[i] | 0) - x0, lz = (lid.L.z[i] | 0) - z0; if (lx < 0 || lz < 0 || lx >= w || lz >= h || !m[lz * w + lx]) continue; const j = (lz >> 1) * w2 + (lx >> 1); (bk[j] || (bk[j] = [])).push(lid.h[i]); np++; }
        }
        if (np >= (raw ? 20 : Math.max(20, area * 0.2))) {
          const in2 = new Uint8Array(w2 * h2); for (const k of cells) in2[((k / w | 0) >> 1) * w2 + ((k % w) >> 1)] = 1;
          let g = new Float32Array(w2 * h2).fill(NaN);
          for (let j = 0; j < w2 * h2; j++) if (bk[j] && bk[j].length >= 2) { const a = bk[j].sort((p, q) => p - q); g[j] = a[Math.floor(a.length * 0.75)]; }
          for (let pass = 0; pass < (raw ? 2 : 12); pass++) { let ch = 0; const nx = Float32Array.from(g); for (let j = 0; j < w2 * h2; j++) { if (!in2[j] || g[j] === g[j]) continue; const x = j % w2; let sm = 0, c = 0; for (const t of [x > 0 ? j - 1 : -1, x < w2 - 1 ? j + 1 : -1, j - w2, j + w2]) if (t >= 0 && t < w2 * h2 && g[t] === g[t]) { sm += g[t]; c++; } if (c) { nx[j] = sm / c; ch++; } } g = nx; if (!ch) break; }
          const med = Float32Array.from(g); // 3x3 median inside the footprint
          for (let j = 0; j < w2 * h2; j++) { if (!in2[j]) continue; const x = j % w2, z = (j / w2) | 0, a = []; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < w2 && zz < h2 && in2[zz * w2 + xx] && g[zz * w2 + xx] === g[zz * w2 + xx]) a.push(g[zz * w2 + xx]); } if (a.length) { a.sort((p, q) => p - q); med[j] = a[a.length >> 1]; } }
          hc = new Float32Array(w * h); for (const k of cells) { const v = med[((k / w | 0) >> 1) * w2 + ((k % w) >> 1)]; hc[k] = v === v ? Math.max(0, v) : raw ? 0 : own; } // raw (stadiums): unseen = open ground
          src = 'lidar';
        }
      }
      if (raw) return hc ? { hc, lidar: src === 'lidar' } : null;
      if (!hc) { if (own > 40) { hc = new Float32Array(w * h); for (const k of cells) hc[k] = own; src = 'tag'; } else return null; }
      const vals = cells.map(k => hc[k]).sort((p, q) => p - q), q = f => vals[Math.min(vals.length - 1, Math.floor(f * vals.length))];
      const tall = q(0.9) > 40, stepped = area > 400 && q(0.9) - q(0.15) > 8;
      if (!tall && !stepped) return null; // ordinary building: the eave/ridge path handles it
      const out = new Int16Array(w * h); for (const k of cells) out[k] = Math.max(4, Math.round(hc[k] / 4) * 4);
      if (src === 'lidar') for (let pass = 0; pass < 2; pass++) { // mode filter: lidar noise becomes clean setbacks
        const nx = Int16Array.from(out);
        for (const k of cells) { const x = k % w, z = (k / w) | 0, cnt = new Map(); for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < w && zz < h && m[zz * w + xx]) { const v = out[zz * w + xx]; cnt.set(v, (cnt.get(v) || 0) + 1); } } let best = out[k], bn = cnt.get(out[k]) || 0; for (const [v, n] of cnt) if (n > bn) { bn = n; best = v; } nx[k] = best; }
        out.set(nx);
      }
      let hmax = 0; for (const k of cells) if (out[k] > hmax) hmax = out[k];
      return { hcol: out, hmax, lidar: src === 'lidar' };
    }
    function renderStands(pl) { // stands from the lidar: seating terraces follow the measured surface; only what rises well above the rim (press box, suites, scoreboards) becomes a building
      const { cells, m, w, h, x0, z0, stands, wall } = pl;
      const inside = (a, b) => a >= 0 && b >= 0 && a < w && b < h && m[b * w + a];
      const hb = new Int16Array(w * h); for (const k of cells) { const v = stands[k]; hb[k] = v >= 3.5 ? Math.round(v) : 0; }
      { // stands reach the outside of the stadium; something standing alone on the floor of the bowl (a stage, a crane on survey day) is dropped
        const seen = new Uint8Array(w * h);
        for (const k0 of cells) { if (!hb[k0] || seen[k0]) continue; const comp = [k0]; seen[k0] = 1; let edge = false;
          for (let q = 0; q < comp.length; q++) { const k = comp[q], lx = k % w, lz = (k / w) | 0;
            for (const [a, b] of [[lx - 1, lz], [lx + 1, lz], [lx, lz - 1], [lx, lz + 1]]) { if (!inside(a, b)) { edge = true; continue; } const j = b * w + a; if (hb[j] && !seen[j]) { seen[j] = 1; comp.push(j); } } }
          if (!edge) for (const k of comp) hb[k] = 0; } }
      const Hb = k => hb[k];
      const gOf = k => top[((k / w | 0) + z0) * S + (k % w) + x0], absT = k => gOf(k) + Hb(k);
      // rim height: the median of the outermost ring (dug-in bowls: about street level; raised stands: the top row)
      const ring = []; for (const k of cells) { const lx = k % w, lz = (k / w) | 0; if (!inside(lx - 1, lz) || !inside(lx + 1, lz) || !inside(lx, lz - 1) || !inside(lx, lz + 1)) ring.push(absT(k)); }
      ring.sort((p, q) => p - q); const rimY = ring.length ? ring[ring.length >> 1] : 0;
      let floorY = 999; for (const k of cells) if (wl[((k / w | 0) + z0) * S + (k % w) + x0] === -999) floorY = Math.min(floorY, gOf(k));
      const struct = new Uint8Array(w * h); for (const k of cells) if (Hb(k) && absT(k) > rimY + 5) struct[k] = 1;
      for (let pass = 0; pass < 2; pass++) for (const k of cells) if (struct[k]) { const lx = k % w, lz = (k / w) | 0; let n = 0; for (const [a, b] of [[lx - 1, lz], [lx + 1, lz], [lx, lz - 1], [lx, lz + 1]]) if (inside(a, b) && struct[b * w + a]) n++; if (n < 2) struct[k] = 0; } // drop lidar specks
      { // each press box / scoreboard gets one clean roof line (lidar tops are ragged)
        const seen = new Uint8Array(w * h);
        for (const k0 of cells) { if (!struct[k0] || seen[k0]) continue; const comp = [k0]; seen[k0] = 1;
          for (let q = 0; q < comp.length; q++) { const k = comp[q], lx = k % w, lz = (k / w) | 0; for (const [a, b] of [[lx - 1, lz], [lx + 1, lz], [lx, lz - 1], [lx, lz + 1]]) { if (!inside(a, b)) continue; const j = b * w + a; if (struct[j] && !seen[j]) { seen[j] = 1; comp.push(j); } } }
          const tops = comp.map(absT).sort((p, q) => p - q), T = tops[Math.floor(tops.length * 0.7)];
          for (const k of comp) hb[k] = Math.max(1, T - gOf(k)); } }
      for (const k of cells) {
        const lx = k % w, lz = (k / w) | 0, X = lx + x0, Z = lz + z0, gi = Z * S + X; if (wl[gi] !== -999) continue;
        const H = Hb(k), g = top[gi];
        if (!H) { if (!roadMask[gi]) mat[gi] = g <= floorY + 1 ? B.grass_block : g % 2 ? B.smooth_stone : B.light_gray_concrete; continue; } // the floor of the bowl is turf (lines painted later); higher open ground is seating laid on the slope
        bldMask[gi] = 1;
        const nbK = [[lx - 1, lz], [lx + 1, lz], [lx, lz - 1], [lx, lz + 1]].map(([a, b]) => inside(a, b) ? b * w + a : -1);
        const outer = nbK.some(j => j < 0), T = g + H;
        const nbTop = nbK.map(j => j < 0 ? -999 : absT(j));
        if (struct[k]) { // press box / suites / scoreboard: glass bands, solid below the rim
          for (let y = g + 1; y <= T; y++) {
            const face = nbK.some((j, q) => j < 0 || !struct[j] || nbTop[q] < y);
            ops.add(X, y, Z, y === T ? B.gray_concrete : face ? (y > rimY + 1 && (y - rimY) % 4 !== 0 ? B.glass : wall) : B.light_gray_concrete, 0);
          }
          continue;
        }
        const tallOut = outer && H > 8; // raised stands get a facade with window bands; a dug-in rim just gets a low wall
        for (let y = g + 1; y <= T; y++) {
          const toBowl = !outer && nbTop.some(v => v !== -999 && v < y);
          ops.add(X, y, Z, outer ? (tallOut && y % 4 === 2 && y < T - 1 ? B.glass : wall) : y === T ? (T % 2 ? B.smooth_stone : B.light_gray_concrete) : toBowl ? B.smooth_stone : B.light_gray_concrete, 0); // rows of seats alternate shade
        }
        if (outer) { // parapet, left open where a path or road arrives (the gates)
          const gate = [[X - 1, Z], [X + 1, Z], [X, Z - 1], [X, Z + 1]].some(([a, b]) => a >= 0 && b >= 0 && a < S && b < S && roadMask[b * S + a] && !bldMask[b * S + a]);
          if (!gate) ops.add(X, T + 1, Z, wall, 0);
        }
      }
    }
    function renderTower(pl) { // curtain-wall tower: per-column height, glass between mullions, a floor every 4 blocks, setbacks with parapets
      const { cells, m, w, h, x0, z0, base, hcol, wall, glass, roof } = pl, ST = 4, style = pl.style || 'curtain', P = pl.pitch || 4, baseMat = pl.baseMat || wall;
      const Hat = (x, z) => x >= 0 && z >= 0 && x < w && z < h && m[z * w + x] ? hcol[z * w + x] : 0;
      const doorCand = [];
      for (const k of cells) {
        const lx = k % w, lz = (k / w) | 0, X = lx + x0, Z = lz + z0, gi = Z * S + X, Hk = hcol[k];
        bldMask[gi] = 1;
        for (let y = top[gi] + 1; y < base; y++) ops.add(X, y, Z, B.stone_bricks, 0);
        const hN = Hat(lx, lz - 1), hS = Hat(lx, lz + 1), hW = Hat(lx - 1, lz), hE = Hat(lx + 1, lz), lowNS = Math.min(hN, hS), lowWE = Math.min(hW, hE), low = Math.min(lowNS, lowWE);
        for (let y = 0; y < Hk; y++) {
          const Y = base + y; if (Y > 318) break;
          if (y >= low) { // exterior at this level
            const ns = y >= lowNS, we = y >= lowWE, corner = ns && we, line = y % ST === 0, u = ns ? X : Z, fy = y % ST;
            let blk;
            if (y < ST) blk = y === 0 || corner || u % 4 === 0 ? baseMat : B.glass; // storefront ground floor
            else if (y === ST) blk = baseMat; // band above the storefronts
            else if (style === 'punched') blk = corner || line || fy === 3 || u % P === 0 ? wall : glass;
            else if (style === 'ribbon') blk = corner || fy === 0 || fy === 3 ? wall : glass;
            else blk = corner || line || u % P === 0 ? wall : glass;
            ops.add(X, Y, Z, blk, 0);
          } else if (y % ST === 0) ops.add(X, Y, Z, B.smooth_stone, 0);
        }
        const rY = base + Hk; if (rY <= 318) ops.add(X, rY, Z, roof, 0);
        if (rY + 1 <= 318 && (hN < Hk || hS < Hk || hW < Hk || hE < Hk)) ops.add(X, rY + 1, Z, wall, 0);
        if (Hk > 0 && low === 0 && !(Math.min(hN, hS) === 0 && Math.min(hW, hE) === 0)) doorCand.push([X, Z, hN === 0 ? 0 : hS === 0 ? 1 : hW === 0 ? 2 : 3]);
      }
      if (doorCand.length) {
        let best = doorCand[0], bd = Infinity;
        for (const [X, Z, f] of doorCand) { const [dx, dz] = [[0, -1], [0, 1], [-1, 0], [1, 0]][f]; let d; for (d = 1; d < 40; d++) { const xx = X + dx * d, zz = Z + dz * d; if (xx < 0 || zz < 0 || xx >= S || zz >= S) { d = 99; break; } if (roadMask[zz * S + xx] === 1 || roadMask[zz * S + xx] === 3) break; } if (d < bd) { bd = d; best = [X, Z, f]; } }
        const [X, Z, f] = best; const [dx, dz] = [[0, -1], [0, 1], [-1, 0], [1, 0]][f];
        ops.add(X, base + 1, Z, door(f, 'lower'), 0); ops.add(X, base + 2, Z, door(f, 'upper'), 0);
        const ox = X + dx, oz = Z + dz; if (ox >= 0 && oz >= 0 && ox < S && oz < S) { if (top[oz * S + ox] < base) ops.add(ox, base, oz, B.stone_bricks, 0); ops.add(ox, base + 1, oz, B.air, 0); ops.add(ox, base + 2, oz, B.air, 0); }
      }
    }
    function buildLighthouse(L) {
      const c = centroid(L.pts); const cx = Math.round(c[0]), cz = Math.round(c[1]); if (cx < 6 || cz < 6 || cx >= S - 6 || cz >= S - 6) return;
      const ht = Math.min(40, Math.max(6, parseFloat(L.tags.height) || 11)); let gmax = -999; const R = 2.6;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) gmax = Math.max(gmax, wl[(cz + dz) * S + cx + dx] !== -999 ? wl[(cz + dz) * S + cx + dx] : top[(cz + dz) * S + cx + dx]);
      const base = gmax + 1, colors = L.tags['building:colour'] || L.tags.colour || 'red';
      const body = /white/.test(colors) ? B.white_concrete : /black/.test(colors) ? B.black_concrete : B.red_concrete;
      for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
        const d = Math.hypot(dx, dz), X = cx + dx, Z = cz + dz, gi = Z * S + X;
        if (d <= R) { for (let y = Math.min(top[gi], wl[gi] === -999 ? 999 : top[gi]) + 1; y <= base; y++) ops.add(X, y, Z, B.stone_bricks, 0); bldMask[gi] = 1; }
        if (d <= R && d > R - 1.2) for (let y = base + 1; y < base + ht - 2; y++) ops.add(X, y, Z, body, 0);
        if (d <= R + 1.2) ops.add(X, base + ht - 2, Z, B.black_concrete, 0);
        if (d <= R - 0.6 && d > R - 1.8) { ops.add(X, base + ht - 1, Z, B.glass, 0); ops.add(X, base + ht, Z, B.glass, 0); }
        if (d <= R - 0.6) ops.add(X, base + ht + 1, Z, B.black_concrete, 0);
        if (d <= 0.8) ops.add(X, base + ht + 2, Z, B.black_concrete, 0);
      }
    }
  }
  function centroid(pts) { let x = 0, z = 0; const n = pts.length - (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? 1 : 0); for (let i = 0; i < n; i++) { x += pts[i][0]; z += pts[i][1]; } return [x / n, z / n]; }
  function pip(p, pts) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) c = !c; } return c; }
  function denseAround(c) { // commercial core detection: many commercial-ish buildings within 150 m
    if (!denseGrid) { denseGrid = new Map(); for (const f of (input.fema || [])) if (f.a.OCC_CLS === 'Commercial' && f.r && f.r[0]) { const [x, z] = PB(f.r[0][0][1], f.r[0][0][0]); const k = ((x / 150) | 0) + ',' + ((z / 150) | 0); denseGrid.set(k, (denseGrid.get(k) || 0) + 1); } }
    return (denseGrid.get(((c[0] / 150) | 0) + ',' + ((c[1] / 150) | 0)) || 0) >= 8;
  }
  // ---------- paving: plazas and squares anywhere; commercial/industrial land and leftover bare ground where buildings are dense.
  // Keeps downtown blocks reading as a continuous street wall instead of lawns; parks and green spaces stay grass.
  let nPaved = 0;
  if (feat.buildings || feat.roads) {
    const G8 = Math.ceil(S / 8), cnt = new Float32Array(G8 * G8);
    for (let z = 0; z < S; z += 2) for (let x = 0; x < S; x += 2) if (bldMask[z * S + x]) cnt[(z >> 3) * G8 + (x >> 3)] += 4 / 64;
    const dens = boxBlur(cnt, G8, G8, 4);
    const pave = new Uint8Array(S * S); // 1 plaza, 2 urban land, 3 keep green
    for (const el of osm) { const t = el.tags || {};
      const v = (t.highway === 'pedestrian' && t.area === 'yes') || t.place === 'square' || t.amenity === 'marketplace' || t.area === 'yes' && t.highway === 'footway' ? 1
        : ['commercial', 'retail', 'industrial', 'railway', 'construction'].includes(t.landuse) ? 2
        : (['park', 'garden', 'pitch', 'playground', 'golf_course', 'nature_reserve', 'dog_park'].includes(t.leisure) || ['grass', 'meadow', 'cemetery', 'recreation_ground', 'village_green', 'allotments', 'farmland', 'orchard'].includes(t.landuse) || t.natural === 'grassland') ? 3 : 0;
      if (!v) continue;
      for (const ring of polysOf(el)) { const pts = ring.map(([a, b]) => PB(a, b)); let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
        x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0)); const w = Math.min(S, Math.ceil(x1) + 1) - x0, h = Math.min(S, Math.ceil(z1) + 1) - z0; if (w <= 0 || h <= 0 || w * h > 4e6) continue;
        const m = new Uint8Array(w * h); fillPolygon(m, w, h, pts.map(([x, z]) => [x - x0, z - z0]), 1);
        for (let k = 0; k < w * h; k++) if (m[k]) { const i = (z0 + ((k / w) | 0)) * S + x0 + (k % w); if (v === 3 || !pave[i] || (pave[i] === 2 && v === 1)) pave[i] = pave[i] === 3 ? 3 : v; } }
    }
    for (let i = 0; i < S * S; i++) {
      if (roadMask[i] || bldMask[i] || wl[i] !== -999 || pave[i] === 3) continue; const m0 = mat[i]; if (m0 !== B.grass_block && m0 !== B.dirt && m0 !== B.coarse_dirt) continue;
      const x = i % S, z = (i / S) | 0, fx = Math.min(G8 - 1.001, Math.max(0, x / 8 - 0.5)), fz = Math.min(G8 - 1.001, Math.max(0, z / 8 - 0.5)), gx = fx | 0, gz = fz | 0, ax = fx - gx, az = fz - gz;
      const d = dens[gz * G8 + gx] * (1 - ax) * (1 - az) + dens[gz * G8 + gx + 1] * ax * (1 - az) + dens[(gz + 1) * G8 + gx] * (1 - ax) * az + dens[(gz + 1) * G8 + gx + 1] * ax * az; // smooth, no 8 m squares
      if (pave[i] === 1 || (pave[i] === 2 && d > 0.2) || d > 0.35) { mat[i] = pave[i] === 2 && d <= 0.35 ? B.polished_andesite : B.smooth_stone; nPaved++; }
    }
    if (nPaved) log(`Paved plazas and downtown lots: ${(nPaved / 1e4).toFixed(1)} ha`);
  }
  // ---------- sports fields (painted lines) and airports (runways, taxiways, aprons with their markings)
  {
    const FONT = { 0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '011', '001', '111'], 4: ['101', '101', '111', '001', '001'],
      5: ['111', '100', '111', '001', '111'], 6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'], L: ['100', '100', '100', '100', '111'], R: ['110', '101', '110', '101', '101'], C: ['111', '100', '100', '100', '111'] };
    const cellsOf = pts => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      x0 = Math.max(0, Math.floor(x0)); z0 = Math.max(0, Math.floor(z0)); const w = Math.min(S, Math.ceil(x1) + 1) - x0, h = Math.min(S, Math.ceil(z1) + 1) - z0; if (w <= 0 || h <= 0 || w * h > 9e6) return [];
      const mm = new Uint8Array(w * h); fillPolygon(mm, w, h, pts.map(([x, z]) => [x - x0, z - z0]), 1); const out = []; for (let k = 0; k < w * h; k++) if (mm[k]) out.push((z0 + ((k / w) | 0)) * S + x0 + (k % w)); return out; };
    const axes = cl => { // principal axis of a filled shape (from its cells, so a ring's repeated closing vertex can't tilt it): center, long unit vector u, right-hand v, half-length, half-width
      let cx = 0, cz = 0; for (const i of cl) { cx += i % S + 0.5; cz += ((i / S) | 0) + 0.5; } cx /= cl.length; cz /= cl.length; let sxx = 0, szz = 0, sxz = 0;
      for (const i of cl) { const x = i % S + 0.5 - cx, z = ((i / S) | 0) + 0.5 - cz; sxx += x * x; szz += z * z; sxz += x * z; }
      const th = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(th), uz = Math.sin(th), vx = -uz, vz = ux; let Lh = 0, Wh = 0;
      for (const i of cl) { const x = i % S + 0.5 - cx, z = ((i / S) | 0) + 0.5 - cz; Lh = Math.max(Lh, Math.abs(x * ux + z * uz) + 0.5); Wh = Math.max(Wh, Math.abs(x * vx + z * vz) + 0.5); }
      return { cx, cz, ux, uz, vx, vz, Lh, Wh }; };
    const lineCb = (pts, width, cb) => { const r = Math.max(0.5, width / 2), ri = Math.ceil(r);
      for (let k = 0; k + 1 < pts.length; k++) { const [ax, az] = pts[k], [bx, bz] = pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.7));
        for (let t = 0; t <= n; t++) { const cx = ax + (bx - ax) * t / n, cz = az + (bz - az) * t / n;
          for (let z = Math.max(0, Math.floor(cz - ri)); z <= Math.min(S - 1, Math.ceil(cz + ri)); z++) for (let x = Math.max(0, Math.floor(cx - ri)); x <= Math.min(S - 1, Math.ceil(cx + ri)); x++) { const dx = x + 0.5 - cx, dz = z + 0.5 - cz; if (dx * dx + dz * dz <= r * r) cb(z * S + x); } } } };
    const free = i => wl[i] === -999 && !bldMask[i] && roadMask[i] !== 1;
    let nPitch = 0, nRun = 0;
    // fields
    for (const el of osm) { const t = el.tags || {}; if (!(t.leisure === 'pitch' || t.leisure === 'track')) continue;
      for (const ring of polysOf(el)) { const pts = ring.map(([la, lo]) => PB(la, lo)); const cl = cellsOf(pts); if (cl.length < 30) continue; const A = axes(cl), sp = String(t.sport || ''); nPitch++;
        const hard = /tennis|basketball|pickleball|volleyball|netball/.test(sp) || /asphalt|concrete|acrylic|hard/.test(t.surface || ''), dirt = /dirt|clay|sand/.test(t.surface || ''), track = t.leisure === 'track' || /athletics|running/.test(sp);
        const base = track ? B.terracotta : hard ? B.cyan_terracotta : dirt ? B.coarse_dirt : B.grass_block;
        for (const i of cl) { if (!free(i)) continue; const x = i % S + 0.5, z = ((i / S) | 0) + 0.5, du = (x - A.cx) * A.ux + (z - A.cz) * A.uz, dv = (x - A.cx) * A.vx + (z - A.cz) * A.vz, au = Math.abs(du), av = Math.abs(dv);
          let line = !track && (Math.abs(au - (A.Lh - 0.8)) < 0.5 || Math.abs(av - (A.Wh - 0.8)) < 0.5);
          if (/american_football|^football|canadian_football/.test(sp) && !line) { const goal = A.Lh - 0.8 - 9.14; if (au <= goal + 0.3) { const k = (du + goal) / 4.572; if (Math.abs(k - Math.round(k)) * 4.572 < 0.5) line = true; } }
          else if (/soccer|rugby|lacrosse|field_hockey|hockey/.test(sp) && !line) { if (au < 0.5 || Math.abs(Math.hypot(du, dv) - 9.15) < 0.5) line = true; const pb = A.Lh - 0.8 - 16.5;
            if (/soccer/.test(sp) && ((Math.abs(au - pb) < 0.5 && av < 20.2) || (au > pb && Math.abs(av - 20.15) < 0.5))) line = true; }
          if (track && Math.abs(av - A.Wh * 0.5) < 0.4) line = true;
          mat[i] = line ? B.white_concrete : base; } } }
    // airports: aprons, then taxiways, then runways on top
    const AW = { runway: 30, taxiway: 15, taxilane: 10 };
    const aer = osm.filter(e => e.tags && e.tags.aeroway);
    for (const el of aer) { const t = el.tags; if (!['apron', 'helipad'].includes(t.aeroway)) continue;
      for (const ring of polysOf(el)) for (const i of cellsOf(ring.map(([la, lo]) => PB(la, lo)))) { if (wl[i] !== -999 || bldMask[i]) continue; mat[i] = /asphalt/.test(t.surface || '') ? B.polished_deepslate : B.light_gray_concrete; if (!roadMask[i]) roadMask[i] = 2; } }
    for (const kind of ['taxilane', 'taxiway', 'runway']) for (const el of aer) { const t = el.tags; if (t.aeroway !== kind || el.type !== 'way' || !el.geometry) continue;
      const pts = el.geometry.map(g => PB(g.lat, g.lon)); if (pts.length < 2) continue;
      const len = pts.slice(1).reduce((a, p, k) => a + Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1]), 0), Wd = parseFloat(t.width) || (kind === 'runway' ? (len > 2000 ? 45 : len > 1200 ? 30 : 23) : AW[kind]);
      const surf = kind === 'runway' && /concrete/.test(t.surface || '') ? B.light_gray_concrete : B.polished_deepslate;
      if (kind !== 'runway') { const tmp = []; lineCb(pts, Wd, i => tmp.push(i)); for (const i of tmp) if (wl[i] === -999 && !bldMask[i]) { mat[i] = surf; if (!roadMask[i]) roadMask[i] = 2; }
        const c = []; lineCb(pts, 1, i => c.push(i)); for (const i of c) if (wl[i] === -999 && !bldMask[i]) mat[i] = B.yellow_concrete; continue; }
      nRun++; const [ax, az] = pts[0], [bx, bz] = pts[pts.length - 1], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, vx = -uz, vz = ux, Wh = Wd / 2;
      const ends = String(t.ref || '').split('/').map(x => x.trim().toUpperCase());
      const digitAt = (str, a, vv) => { // runway designator, read by a pilot approaching along the runway: 5x3 font, 6 m rows, 3 m columns
        const chars = str.replace(/[^0-9LRC]/g, '').slice(0, 3).split(''); if (!chars.length || a < 0 || a >= 30) return false;
        const totalW = chars.length * 9 + (chars.length - 1) * 3, c0 = -totalW / 2, off = vv - c0; if (off < 0 || off >= totalW) return false;
        const ci = Math.floor(off / 12), inC = off - ci * 12; if (inC >= 9) return false; const col = Math.floor(inC / 3), row = 4 - Math.floor(a / 6);
        const g = FONT[chars[ci]]; return !!(g && g[row] && g[row][col] === '1'); };
      const tmp = []; lineCb([[ax, az], [bx, bz]], Wd, i => tmp.push(i));
      for (const i of tmp) { if (wl[i] !== -999 || bldMask[i]) continue; const x = i % S + 0.5, z = ((i / S) | 0) + 0.5, du = (x - ax) * ux + (z - az) * uz, dv = (x - ax) * vx + (z - az) * vz;
        if (du < -1 || du > L + 1 || Math.abs(dv) > Wh) continue; let paint = false;
        if (Math.abs(Math.abs(dv) - (Wh - 1)) < 0.5) paint = true; // edge lines
        const e = Math.min(du, L - du), fromA = du < L - du;
        if (e >= 6 && e < 36 && Math.abs(dv) < Wh - 3 && Math.floor((dv + Wh) / 3) % 2 === 0) paint = true; // threshold stripes
        if (e >= 42 && e < 72) paint = paint || (fromA ? digitAt(ends[0] || '', e - 42, dv) : digitAt(ends[1] || '', e - 42, -dv)); // numbers
        if (e >= 80 && Math.abs(dv) < 0.6 && (Math.floor(du / 20) % 2 === 0)) paint = true; // centerline dashes
        mat[i] = paint ? B.white_concrete : surf; if (!roadMask[i]) roadMask[i] = 2; } }
    if (nPitch || nRun) log(`Sports fields: ${nPitch}${nRun ? `, runways: ${nRun}` : ''}`);
  }
  // ---------- trees
  let nT = 0;
  if (feat.trees) {
    const can = input.canopy; // {grid Uint8 percent, w, h, cell}
    const woods = new Uint8Array(G * G);
    for (const el of osm) { const t = el.tags || {}; if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') for (const ring of polysOf(el)) fillPolygon(woods, G, G, ring.map(([a, b]) => P2(a, b)), t.natural === 'scrub' ? 60 : 100); }
    const near = distanceTransform(bldMask, S, S, false);
    const TPL = treeTemplates();
    const sp = 6;
    for (let gz = 0; gz < S; gz += sp) for (let gx = 0; gx < S; gx += sp) {
      const x = Math.min(S - 1, gx + Math.floor(rand() * sp)), z = Math.min(S - 1, gz + Math.floor(rand() * sp)), i = z * S + x;
      if (wl[i] !== -999 || mat[i] !== B.grass_block || roadMask[i] || near[i] < 3) continue;
      let ok = false; let pr = 0;
      if (can) { const cx = Math.min(can.w - 1, Math.floor(x / can.cell)), cz = Math.min(can.h - 1, Math.floor(z / can.cell)); pr = can.grid[cz * can.w + cx] / 100; }
      pr = Math.max(pr, woods[(z >> 1) * G + (x >> 1)] / 100 * 0.9);
      if (!can && pr === 0 && near[i] < 45) pr = 0.13; // yard trees when no canopy data
      ok = rand() < pr * 0.85;
      if (!ok) continue;
      // keep 2 blocks from roads
      let clear = true; for (let dz = -2; dz <= 2 && clear; dz++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < S && zz < S && roadMask[zz * S + xx]) { clear = false; break; } }
      if (!clear) continue;
      const r = rand(); const kind = r < 0.62 ? 0 : r < 0.88 ? 1 : 2; const tp = TPL[kind][Math.floor(rand() * TPL[kind].length)];
      const y0 = top[i];
      for (let k = 0; k < tp.length; k += 4) ops.add(x + tp[k], y0 + tp[k + 1], z + tp[k + 2], tp[k + 3], 1);
      nT++;
    }
    log(`Trees: ${nT}`);
  }
  // ---------- street signs
  let nS = 0;
  if (feat.signs) {
    const ABBR = [['North ', 'N '], ['South ', 'S '], ['East ', 'E '], ['West ', 'W '], [' Avenue', ' Ave'], [' Street', ' St'], [' Drive', ' Dr'], [' Road', ' Rd'], [' Boulevard', ' Blvd'], [' Parkway', ' Pkwy'], [' Court', ' Ct'], [' Lane', ' Ln'], [' Place', ' Pl'], [' Highway', ' Hwy'], [' Trail', ' Trl'], [' Circle', ' Cir'], [' Terrace', ' Ter']];
    const short = n => { for (const [a, b] of ABBR) n = n.split(a).join(b); return n.slice(0, 15); };
    const vmap = new Map();
    for (const w of ways) { const t = w.tags; if (!t.name || !['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'trunk', 'service', 'pedestrian'].includes(t.highway)) continue;
      for (const g of w.geometry) { const [x, z] = PB(g.lat, g.lon); if (x < 8 || z < 8 || x >= S - 8 || z >= S - 8) continue; const k = Math.round(x) + ',' + Math.round(z); if (!vmap.has(k)) vmap.set(k, new Set()); vmap.get(k).add(short(t.name)); } }
    const placed = [];
    for (const [k, names] of vmap) {
      if (names.size < 2) continue; const [x, z] = k.split(',').map(Number);
      if (placed.some(([px, pz]) => Math.abs(px - x) < 20 && Math.abs(pz - z) < 20)) continue;
      const nm = [...names].sort().slice(0, 2); let done = false;
      for (const r of [5, 6, 7, 8, 9, 10, 11, 12]) { for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const sx = x + dx * r, sz = z + dz * r, i = sz * S + sx; if (sx < 0 || sz < 0 || sx >= S || sz >= S || (roadMask[i] && roadMask[i] !== 3) || bldMask[i] || wl[i] !== -999) continue; // ground or sidewalk, never the roadway
        const rot = ((Math.round(Math.atan2(-(x - sx), (z - sz)) / (2 * Math.PI) * 16) % 16) + 16) % 16;
        const gy = top[i] + (roadSurf && roadSurf[i] - top[i] >= 0.5 ? 1 : 0); // on a half-slab sidewalk, stand on the slab
        ops.add(sx, gy + 1, sz, B.oak_fence, 0); // post, so the sign sits at eye level
        ops.add(sx, gy + 2, sz, sign(rot), 0);
        const msg = s => JSON.stringify({ text: s });
        const side = nb.comp({ messages: nb.list('string', [nb.str(msg('')), nb.str(msg(nm[0])), nb.str(msg(nm[1])), nb.str(msg(''))]), color: nb.str('black'), has_glowing_text: nb.byte(0) });
        ops.entity(sx, gy + 2, sz, { id: nb.str('minecraft:sign'), front_text: side, back_text: side, is_waxed: nb.byte(0) }, ['', nm[0], nm[1], '']);
        placed.push([x, z]); nS++; done = true; break; }
        if (done) break; }
    }
    log(`Street signs: ${nS}`);
  }
  // ---------- tour stops -> NPC positions
  const tour = (input.tour || []).map((s, k) => {
    let [x, z] = PB(s.lat, s.lon); x = Math.round(x); z = Math.round(z);
    let best = null;
    for (let r = 0; r < 30 && !best; r++) for (let dz = -r; dz <= r && !best; dz++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; const xx = x + dx, zz = z + dz; if (xx < 2 || zz < 2 || xx >= S - 3 || zz >= S - 2) continue; const i = zz * S + xx; if (!bldMask[i] && wl[i] === -999 && !bldMask[i + 2]) { best = [xx, zz]; break; } }
    if (!best) best = [Math.min(S - 3, Math.max(2, x)), Math.min(S - 3, Math.max(2, z))];
    const [bx, bz] = best; const i = bz * S + bx;
    return Object.assign({}, s, { x: bx, y: top[i] + 1, z: bz, n: k + 1 });
  });
  // ---------- water level (lesson tool): raise to flood, lower, or drain every lake and river. Applied after the town is built,
  // so flooded streets and buildings stay in place under the water and drained bridges and docks stand over empty channels.
  let waterNote = null;
  { const shift = Math.round((+opts.waterShift || 0) * vs), drain = !!opts.drain;
    if (drain) {
      let n = 0; for (let i = 0; i < S * S; i++) if (wl[i] !== -999) { wl[i] = -999; n++; }
      waterNote = 'drained'; log(`Water drained: ${(n / 1e4).toFixed(1)} ha of lake and river bottom exposed`);
    } else if (shift < 0) {
      let n = 0; for (let i = 0; i < S * S; i++) if (wl[i] !== -999) { const L = wl[i] + shift; if (top[i] >= L) { wl[i] = -999; n++; } else wl[i] = L; }
      waterNote = `lowered ${-shift} m`; log(`Water lowered ${-shift} blocks: ${(n / 1e4).toFixed(1)} ha of shoreline and bottom exposed`);
    } else if (shift > 0) {
      // flood outward from every water body: a dry cell lower than a neighbor's new level fills to that level (highest level wins)
      const lev = new Int16Array(S * S).fill(-999), buckets = new Map(); let maxL = -999, minL = 9999;
      for (let i = 0; i < S * S; i++) if (wl[i] !== -999) { const L = wl[i] + shift; lev[i] = L; if (!buckets.has(L)) buckets.set(L, []); buckets.get(L).push(i); maxL = Math.max(maxL, L); minL = Math.min(minL, L); }
      let n = 0;
      for (let L = maxL; L >= minL; L--) { const q = buckets.get(L); if (!q) continue;
        while (q.length) { const i = q.pop(); if (lev[i] !== L) continue; const x = i % S;
          for (const j of [x > 0 ? i - 1 : -1, x < S - 1 ? i + 1 : -1, i - S, i + S]) { if (j < 0 || j >= S * S || lev[j] >= L) continue; if (top[j] < L) { if (lev[j] === -999) n++; lev[j] = L; q.push(j); } } } }
      for (let i = 0; i < S * S; i++) if (lev[i] !== -999) wl[i] = Math.max(wl[i], lev[i]);
      waterNote = `raised ${shift} m`; log(`Water raised ${shift} blocks: ${(n / 1e4).toFixed(1)} ha of land flooded`);
    }
  }
  // ---------- spawn (teacher's pick > first tour stop > center), on open dry ground
  const opsAt = (x, z) => { const L = ops.lists[(z >> 4) * ops.nc + (x >> 4)]; if (!L) return false; const k = ((z & 15) << 4) | (x & 15); for (let j = 0; j < L.n; j += 2) if ((L.a[j] & 255) === k && (L.a[j] >> 8) - 64 > top[z * S + x]) return true; return false; };
  const openSpot = (x0, z0, maxR, avoidRoad) => {
    for (let r = 0; r <= maxR; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; const x = x0 + dx, z = z0 + dz;
      if (x < 2 || z < 2 || x >= S - 2 || z >= S - 2) continue; const i = z * S + x;
      if (wl[i] !== -999 || bldMask[i] || (avoidRoad && roadMask[i]) || opsAt(x, z)) continue;
      return [x, top[i] + 1, z];
    }
    return null;
  };
  let spawn = null, spawnFrom = 'center';
  if (input.spawn && isFinite(input.spawn.lat) && isFinite(input.spawn.lon)) {
    let [x, z] = PB(input.spawn.lat, input.spawn.lon); x = Math.round(x); z = Math.round(z);
    if (x >= 0 && z >= 0 && x < S && z < S) { spawn = openSpot(x, z, 12, true) || openSpot(x, z, 40, false); if (spawn) spawnFrom = 'teacher'; }
    if (!spawn) log('Your spawn point is in water with no dry land nearby, so players will start somewhere else.');
  }
  if (!spawn && tour.length) { spawn = openSpot(tour[0].x + 2, tour[0].z, 12, false); if (spawn) spawnFrom = 'tour'; }
  if (!spawn) spawn = openSpot(S >> 1, S >> 1, S >> 1, true) || [S >> 1, top[(S >> 1) * S + (S >> 1)] + 1, S >> 1];
  log(`Spawn point: ${spawn.join(', ')}` + (spawnFrom === 'teacher' ? ' (your pick)' : spawnFrom === 'tour' ? ' (next to tour stop 1)' : ' (center)'));
  // ---------- preview (1 px = 4 blocks, top-down shaded)
  const PV = Math.max(1, Math.floor(S / 1024)) * 2, pw = Math.floor(S / PV), prev = new Uint8ClampedArray(pw * pw * 4);
  for (let pz = 0; pz < pw; pz++) for (let px = 0; px < pw; px++) {
    const x = px * PV, z = pz * PV, i = z * S + x; let c;
    if (bldMask[i]) c = [150, 95, 70]; else if (roadMask[i] === 1) c = [85, 88, 94]; else if (roadMask[i] === 2) c = [130, 133, 132]; else if (roadMask[i] === 3) c = [175, 172, 160];
    else if (wl[i] !== -999) { const d = Math.min(1, (wl[i] - top[i]) / 14); c = [40 + 70 * (1 - d), 90 + 80 * (1 - d), 190 + 40 * (1 - d)]; }
    else if (mat[i] === B.sand) c = [222, 208, 160]; else { const h = Math.min(1, Math.max(0, (top[i] - SEA) / 40)); c = [92 + 60 * h, 150 + 30 * h, 60 + 40 * h]; }
    const xr = Math.min(S - 1, x + PV), zd = Math.min(S - 1, z + PV); const sh = wl[i] !== -999 ? 1 : Math.max(0.65, Math.min(1.3, 1 + (top[z * S + xr] - top[zd * S + x]) * 0.06));
    const o = (pz * pw + px) * 4; prev[o] = c[0] * sh; prev[o + 1] = c[1] * sh; prev[o + 2] = c[2] * sh; prev[o + 3] = 255;
  }
  // ---------- chunk contents (shared by the Java and Bedrock writers)
  const files = {}; const name = opts.name || 'My Town';
  function chunkSections(cx, cz, dry) { // dry: the drained twin (same blocks, no lake or river water)
    let ymax = -64, ymin = 400;
    const tops = new Int16Array(256), wls = new Int16Array(256), mats = new Uint16Array(256);
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) { const i = (cz * 16 + z) * S + cx * 16 + x; const k = z * 16 + x; tops[k] = top[i]; wls[k] = dry ? -999 : wl[i]; mats[k] = mat[i]; ymax = Math.max(ymax, top[i], wls[k]); ymin = Math.min(ymin, top[i]); }
    const L = ops.lists[cz * NC + cx];
    if (L) for (let k = 0; k < L.n; k += 2) { const y = (L.a[k] >> 8) - 64; if (y > ymax) ymax = y; }
    const secTop = Math.min(19, ymax >> 4);
    const arrs = new Map();
    const getArr = sy => { let a = arrs.get(sy); if (!a) { a = new Uint16Array(4096); arrs.set(sy, a); } return a; };
    for (let sy = -4; sy <= secTop; sy++) {
      const y0 = sy * 16, y1 = y0 + 15;
      if (y1 < ymin - 4 && sy > -4) { arrs.set(sy, 'stone'); continue; }
      const a = getArr(sy);
      for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        const k = z * 16 + x, t = tops[k], w = wls[k], m = mats[k]; const under = m === B.sand ? B.sand : m === B.gravel ? B.gravel : B.dirt;
        for (let y = y0; y <= y1; y++) {
          let s;
          if (y === -64) s = B.bedrock; else if (y < t - 3) s = B.stone; else if (y < t) s = (m === B.sand && y < t - 2) ? B.sandstone : under; else if (y === t) s = m; else if (y <= w) s = B.water; else s = B.air;
          a[((y - y0) * 16 + z) * 16 + x] = s;
        }
      }
    }
    if (L) for (let k = 0; k < L.n; k += 2) {
      const p = L.a[k], y = (p >> 8) - 64, lz = (p >> 4) & 15, lx = p & 15, sv = L.a[k + 1], s = sv >> 2, mode = sv & 3;
      const sy = y >> 4; if (sy > 19) continue;
      let a = arrs.get(sy);
      if (a === 'stone') { a = new Uint16Array(4096).fill(B.stone); arrs.set(sy, a); }
      if (!a) { a = new Uint16Array(4096); arrs.set(sy, a); }
      const li = ((y - sy * 16) * 16 + lz) * 16 + lx, cur = a[li];
      if (mode === 0 || (mode === 1 && cur === B.air) || (mode === 2 && (cur === B.air || cur === B.water))) a[li] = s;
    }
    const ents = ops.ents.get(cz * NC + cx) || [];
    return { arrs, ents: dry ? ents.map(e => Object.assign({}, e, { x: e.x + TWIN_OFF })) : ents };
  }
  const TWIN = !!opts.dryTwin, TWIN_OFFC = Math.max(NC + 4, 3125), TWIN_OFF = TWIN_OFFC * 16; // drained copy 50,000 blocks east: far past where anyone wanders
  if (TWIN) log(`Drained copy of the town added ${TWIN_OFF.toLocaleString()} blocks east, out of reach (switch in the game with /function water/toggle)`);
  const meta = { name, size: S, spawn, spawnFrom, water: waterNote, beyond: opts.beyond === 'flat' ? 'flat' : 'random', seed: Math.abs(Math.round(area.lat * 1e5) * 100003 + Math.round(area.lon * 1e5)) % 2147483647, twin: TWIN ? { off: TWIN_OFF } : null, tour, greatLake: great ? great.name : null, refElev: ref, vscale: vs, seaY: SEA, counts: { buildings: nB, trees: nT, signs: nS, lidarHeights: nLidar }, area: { lat: area.lat, lon: area.lon, size: S, zone: area.zone, E0: area.E0, N1: area.N1 } };
  log('Writing chunks…');
  if (opts.format === 'java') writeJava(); else writeBedrockWorld();
  // ---------- Bedrock (.mcworld contents): LevelDB written directly, same layout Chunker produces
  function writeBedrockWorld() {
    // units in key order: each chunk's records share an 8-byte prefix; "digp" actor-list keys (empty) sort among them
    const units = [];
    const le = (cx, cz) => { const k = new Uint8Array(8); const d = new DataView(k.buffer); d.setInt32(0, cx, true); d.setInt32(4, cz, true); return k; };
    for (const dry of TWIN ? [false, true] : [false]) for (let cz = 0; cz < NC; cz++) for (let cx = 0; cx < NC; cx++) {
      const gx = cx + (dry ? TWIN_OFFC : 0);
      units.push({ k: le(gx, cz), cx, cz, gx, dry });
      const dk = new Uint8Array(12); dk.set([0x64, 0x69, 0x67, 0x70]); dk.set(le(gx, cz), 4); units.push({ k: dk, digp: true });
    }
    units.sort((a, b) => cmpBytes(a.k, b.k));
    const sst = new SSTWriter(opts.deflateRaw);
    let done = 0; const EMPTY = new Uint8Array(0);
    for (const u of units) {
      if (u.digp) { sst.add(u.k, EMPTY); continue; }
      const cx = u.cx, cz = u.cz;
      const { arrs, ents } = chunkSections(cx, cz, u.dry);
      const base = new Uint8Array(8); const dv = new DataView(base.buffer); dv.setInt32(0, u.gx, true); dv.setInt32(4, cz, true);
      const key = (tag, y) => { const k = new Uint8Array(y === undefined ? 9 : 10); k.set(base); k[8] = tag; if (y !== undefined) k[9] = y & 255; return k; };
      const entries = [[key(0x2b), DATA3D], [key(0x2c), Uint8Array.of(0x28)], [key(0x31), bedrockSigns(ents)], [key(0x36), FINALIZED], [key(0x3d), Uint8Array.of(0)], [key(0x40), Uint8Array.of(0, 5)], [key(0x76), Uint8Array.of(7)]];
      for (const [sy, a] of arrs) { const v = encodeSubchunk(sy, a); if (v) entries.push([key(0x2f, sy), v]); }
      entries.sort((p, q) => cmpBytes(p[0], q[0]));
      for (const [k, v] of entries) sst.add(k, v);
      if (++done % 256 === 0 && opts.progress) opts.progress(done / (NC * NC * (TWIN ? 2 : 1)));
    }
    const { ldb, smallest, largest, lastSeq } = sst.finish();
    files['db/000005.ldb'] = ldb;
    files['db/000004.log'] = new Uint8Array(0);
    files['db/MANIFEST-000002'] = manifest(ldb.length, smallest, largest, lastSeq);
    files['db/CURRENT'] = new TextEncoder().encode('MANIFEST-000002\n');
    files['level.dat'] = patchBedrockLevel(b64bytes(LEVEL_TEMPLATE), meta);
    files['levelname.txt'] = new TextEncoder().encode(name);
    for (const [p, t] of Object.entries(makeTourPack(meta, 7))) files[p] = new TextEncoder().encode(t); // always: helicopter commands, plus the tour and water switch when used
    if (opts.progress) opts.progress(1);
  }
  // ---------- Java (Anvil region files) for people who want Java Edition
  function writeJava() {
    const NCX = TWIN ? TWIN_OFFC + NC : NC, NRX = Math.ceil(NCX / 32), NR = Math.ceil(NC / 32);
    const BIOME = nb.comp({ palette: nb.list('string', [nb.str('minecraft:plains')]) });
    const DV = 3837;
    let written = 0;
    for (let rz = 0; rz < NR; rz++) for (let rx = 0; rx < NRX; rx++) {
      const chunks = [];
      for (let lz = 0; lz < 32; lz++) for (let lx = 0; lx < 32; lx++) {
        const gx = rx * 32 + lx, cz = rz * 32 + lz; if (cz >= NC) continue;
        const dry = gx >= NC, cx = dry ? gx - TWIN_OFFC : gx; if (cx < 0 || cx >= NC || (dry && !TWIN)) continue;
        chunks.push({ idx: lz * 32 + lx, data: opts.zlib(javaChunk(cx, cz, dry)) });
        written++;
      }
      if (chunks.length) files[`region/r.${rx}.${rz}.mca`] = regionFile(chunks);
      if (opts.progress) opts.progress(written / (NC * NC * (TWIN ? 2 : 1)));
    }
    function javaChunk(cx, cz, dry) {
      const { arrs, ents } = chunkSections(cx, cz, dry); const sections = [];
      for (const sy of [...arrs.keys()].sort((p, q) => p - q)) {
        const a = arrs.get(sy); let pal, data = null;
        if (a === 'stone') pal = [B.stone];
        else {
          const map = new Map(); const idx = new Uint16Array(4096); pal = [];
          for (let i = 0; i < 4096; i++) { const s = a[i]; let j = map.get(s); if (j === undefined) { j = pal.length; pal.push(s); map.set(s, j); } idx[i] = j; }
          if (pal.length === 1 && pal[0] === B.air) continue;
          if (pal.length > 1) data = packIndices(idx, pal.length);
        }
        const bs = { palette: nb.list('compound', pal.map(s => { const S_ = STATES[s]; const c = { Name: nb.str(S_.name) }; if (S_.props) { const p = {}; for (const kk in S_.props) p[kk] = nb.str(S_.props[kk]); c.Properties = nb.comp(p); } return nb.comp(c); })) };
        if (data) bs.data = nb.longs(data);
        sections.push(nb.comp({ Y: nb.byte(sy), block_states: nb.comp(bs), biomes: BIOME }));
      }
      const je = ents.map(e => nb.comp(Object.assign({ x: nb.int(e.x), y: nb.int(e.y), z: nb.int(e.z), keepPacked: nb.byte(0) }, e.data)));
      return nbtRoot('', nb.comp({
        DataVersion: nb.int(DV), xPos: nb.int(cx + (dry ? TWIN_OFFC : 0)), zPos: nb.int(cz), yPos: nb.int(-4), Status: nb.str('minecraft:full'), LastUpdate: nb.long(0), InhabitedTime: nb.long(0),
        sections: nb.list('compound', sections), block_entities: nb.list('compound', je), Heightmaps: nb.comp({}), isLightOn: nb.byte(0),
        fluid_ticks: nb.list('compound', []), block_ticks: nb.list('compound', []), PostProcessing: nb.list('list', []), structures: nb.comp({ References: nb.comp({}), starts: nb.comp({}) }),
      }));
    }
    function regionFile(chunks) {
      let total = 8192; for (const c of chunks) total += Math.ceil((c.data.length + 5) / 4096) * 4096;
      const out = new Uint8Array(total), dv = new DataView(out.buffer); let sec = 2;
      for (const c of chunks) {
        const n = Math.ceil((c.data.length + 5) / 4096);
        dv.setUint32(c.idx * 4, (sec << 8) | n); dv.setUint32(4096 + c.idx * 4, Math.floor(Date.now() / 1000));
        dv.setUint32(sec * 4096, c.data.length + 1); out[sec * 4096 + 4] = 2; out.set(c.data, sec * 4096 + 5); sec += n;
      }
      return out;
    }
    const flatLayers = great ? [{ b: 'minecraft:bedrock', h: 1 }, { b: 'minecraft:sand', h: 103 }, { b: 'minecraft:water', h: 23 }] : [{ b: 'minecraft:bedrock', h: 1 }, { b: 'minecraft:stone', h: 120 }, { b: 'minecraft:dirt', h: 5 }, { b: 'minecraft:grass_block', h: 1 }];
    const gen = nb.comp({ type: nb.str('minecraft:flat'), settings: nb.comp({ biome: nb.str('minecraft:plains'), features: nb.byte(0), lakes: nb.byte(0), layers: nb.list('compound', flatLayers.map(l => nb.comp({ block: nb.str(l.b), height: nb.int(l.h) }))), structure_overrides: nb.list('string', []) }) });
    const level = nb.comp({ Data: nb.comp({
      DataVersion: nb.int(DV), version: nb.int(19133), Version: nb.comp({ Id: nb.int(DV), Name: nb.str('1.20.5'), Series: nb.str('main'), Snapshot: nb.byte(0) }),
      LevelName: nb.str(name), GameType: nb.int(1), allowCommands: nb.byte(1), hardcore: nb.byte(0), Difficulty: nb.byte(0), initialized: nb.byte(1),
      SpawnX: nb.int(spawn[0]), SpawnY: nb.int(spawn[1]), SpawnZ: nb.int(spawn[2]), SpawnAngle: nb.float(0), DayTime: nb.long(6000), Time: nb.long(6000), LastPlayed: nb.long(Date.now()),
      GameRules: nb.comp({ doDaylightCycle: nb.str('false'), doMobSpawning: nb.str('false'), doWeatherCycle: nb.str('false'), keepInventory: nb.str('true'), doFireTick: nb.str('false'), mobGriefing: nb.str('false'), spawnRadius: nb.str('0') }),
      WorldGenSettings: nb.comp({ seed: nb.long(0), generate_features: nb.byte(0), bonus_chest: nb.byte(0), dimensions: nb.comp({
        'minecraft:overworld': nb.comp({ type: nb.str('minecraft:overworld'), generator: gen }),
        'minecraft:the_nether': nb.comp({ type: nb.str('minecraft:the_nether'), generator: nb.comp({ type: nb.str('minecraft:noise'), settings: nb.str('minecraft:nether'), biome_source: nb.comp({ type: nb.str('minecraft:multi_noise'), preset: nb.str('minecraft:nether') }) }) }),
        'minecraft:the_end': nb.comp({ type: nb.str('minecraft:the_end'), generator: nb.comp({ type: nb.str('minecraft:noise'), settings: nb.str('minecraft:end'), biome_source: nb.comp({ type: nb.str('minecraft:the_end') }) }) }),
      }) }),
      DataPacks: nb.comp({ Enabled: nb.list('string', [nb.str('vanilla')]), Disabled: nb.list('string', []) }), WasModded: nb.byte(0),
      BorderCenterX: nb.double(S / 2), BorderCenterZ: nb.double(S / 2), BorderSize: nb.double(60000000),
    }) });
    files['level.dat'] = opts.gzip(nbtRoot('', level));
    files['townbuilder.json'] = new TextEncoder().encode(JSON.stringify(meta));
  }
  return { files, meta, preview: { w: pw, h: pw, rgba: prev, scale: PV }, debug: opts.debug ? { states: STATES, wl, roadSurf, top, mat, roadMask, elev, toY, ops, S, slab: [B.road_slab, B.walk_slab, B.lot_slab] } : undefined };
}

// ---------------------------------------------------------------- Bedrock writer helpers
// Block names/states match what Chunker 1.21 writes for Bedrock 1.21.0 (block version 18153472).
const BV = 18153472;
function bedrockOf(st) {
  const n = st.name.slice(10), p = st.props || {};
  const DOOR_DIR = { east: 0, south: 1, west: 2, north: 3 };
  const map = {
    air: ['air', {}], bedrock: ['bedrock', { infiniburn_bit: ['b', 0] }], stone: ['stone', {}], dirt: ['dirt', { dirt_type: ['s', 'normal'] }], coarse_dirt: ['dirt', { dirt_type: ['s', 'coarse'] }],
    sand: ['sand', { sand_type: ['s', 'normal'] }], gravel: ['gravel', {}], water: ['water', { liquid_depth: ['i', 0] }], clay: ['clay', {}],
    grass_block: ['grass_block', {}], dirt_path: ['grass_path', {}], bricks: ['brick_block', {}], stone_bricks: ['stonebrick', { stone_brick_type: ['s', 'default'] }],
    sandstone: ['sandstone', { sand_stone_type: ['s', 'default'] }], smooth_sandstone: ['sandstone', { sand_stone_type: ['s', 'smooth'] }],
    quartz_block: ['quartz_block', { chisel_type: ['s', 'default'], pillar_axis: ['s', 'y'] }],
    spruce_slab: ['spruce_slab', { 'minecraft:vertical_half': ['s', 'bottom'] }],
    stone_brick_wall: ['cobblestone_wall', { wall_block_type: ['s', 'stone_brick'], wall_connection_type_east: ['s', 'none'], wall_connection_type_north: ['s', 'none'], wall_connection_type_south: ['s', 'none'], wall_connection_type_west: ['s', 'none'], wall_post_bit: ['b', 1] }],
  };
  if (map[n]) return map[n];
  if (n === 'polished_andesite_slab') return ['stone_block_slab3', { stone_slab_type_3: ['s', 'polished_andesite'], 'minecraft:vertical_half': ['s', 'bottom'] }];
  if (/_slab$/.test(n)) return [n, { 'minecraft:vertical_half': ['s', 'bottom'] }];
  if (/_log$/.test(n)) return [n, { pillar_axis: ['s', p.axis || 'y'] }];
  if (/_leaves$/.test(n)) return [n, { persistent_bit: ['b', 1], update_bit: ['b', 0] }];
  if (n === 'oak_door') return ['wooden_door', { direction: ['i', DOOR_DIR[p.facing] || 0], door_hinge_bit: ['b', 0], open_bit: ['b', 0], upper_block_bit: ['b', p.half === 'upper' ? 1 : 0] }];
  if (n === 'oak_sign') return ['standing_sign', { ground_sign_direction: ['i', +p.rotation || 0] }];
  if (/_stairs$/.test(n)) return [n === 'stone_stairs' ? 'normal_stone_stairs' : n, { weirdo_direction: ['i', { east: 0, west: 1, south: 2, north: 3 }[p.facing] || 0], upside_down_bit: ['b', p.half === 'top' ? 1 : 0] }];
  if (n === 'rail') return ['rail', { rail_direction: ['i', p.shape === 'east_west' ? 1 : 0] }];
  if (n === 'oak_fence') return ['oak_fence', {}];
  if (n === 'iron_bars') return ['iron_bars', {}];
  return [n, {}]; // concrete, terracotta, planks, glass, deepslate_tiles, polished_andesite, smooth_stone… share names
}
// little-endian NBT writer (Bedrock)
class LEBuf {
  constructor() { this.b = new Uint8Array(256); this.p = 0; this.v = new DataView(this.b.buffer); }
  need(n) { if (this.p + n > this.b.length) { let m = this.b.length * 2; while (m < this.p + n) m *= 2; const nb2 = new Uint8Array(m); nb2.set(this.b); this.b = nb2; this.v = new DataView(nb2.buffer); } }
  u8(x) { this.need(1); this.b[this.p++] = x & 255; } i16(x) { this.need(2); this.v.setInt16(this.p, x, true); this.p += 2; } i32(x) { this.need(4); this.v.setInt32(this.p, x, true); this.p += 4; }
  str(s) { const e = new TextEncoder().encode(s); this.need(2 + e.length); this.v.setUint16(this.p, e.length, true); this.p += 2; this.b.set(e, this.p); this.p += e.length; }
  bytes(u) { this.need(u.length); this.b.set(u, this.p); this.p += u.length; }
  out() { return this.b.slice(0, this.p); }
}
const STATE_LE = new Map();
function bedrockStateBytes(si) {
  let r = STATE_LE.get(si); if (r) return r;
  const [name, states] = bedrockOf(STATES[si]); const w = new LEBuf();
  w.u8(10); w.str(''); w.u8(8); w.str('name'); w.str('minecraft:' + name);
  w.u8(10); w.str('states');
  for (const k of Object.keys(states).sort()) { const [t, v] = states[k]; if (t === 'b') { w.u8(1); w.str(k); w.u8(v); } else if (t === 'i') { w.u8(3); w.str(k); w.i32(v); } else { w.u8(8); w.str(k); w.str(v); } }
  w.u8(0); w.u8(3); w.str('version'); w.i32(BV); w.u8(0);
  r = w.out(); STATE_LE.set(si, r); return r;
}
const BITS = [1, 2, 3, 4, 5, 6, 8, 16];
function encodeSubchunk(sy, a) {
  // Java section order is y,z,x; Bedrock wants x,z,y
  let pal = [], idx = new Uint16Array(4096);
  if (a === 'stone') pal = [STATE_IDX.get('stone')];
  else {
    const map = new Map();
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 0; y < 16; y++) {
      const s = a[(y * 16 + z) * 16 + x]; let j = map.get(s); if (j === undefined) { j = pal.length; pal.push(s); map.set(s, j); } idx[(x << 8) | (z << 4) | y] = j;
    }
    if (pal.length === 1 && STATES[pal[0]].name === 'minecraft:air') return null;
  }
  const need = Math.ceil(Math.log2(Math.max(2, pal.length))); const bits = BITS.find(b => b >= need);
  const per = Math.floor(32 / bits), words = Math.ceil(4096 / per), wa = new Uint32Array(words);
  for (let i = 0; i < 4096; i++) wa[(i / per) | 0] |= idx[i] << ((i % per) * bits);
  const w = new LEBuf(); w.u8(9); w.u8(1); w.u8(sy & 255); w.u8(bits << 1);
  w.need(words * 4); for (let i = 0; i < words; i++) { w.v.setUint32(w.p, wa[i] >>> 0, true); w.p += 4; }
  w.i32(pal.length); for (const s of pal) w.bytes(bedrockStateBytes(s));
  return w.out();
}
function bedrockSigns(ents) {
  if (!ents.length) return new Uint8Array(0);
  const w = new LEBuf();
  for (const e of ents) {
    const text = (e.lines || ['', '', '', '']).join('\n') + '\n';
    const side = t => { w.u8(8); w.str('Text'); w.str(t); w.u8(1); w.str('IgnoreLighting'); w.u8(0); w.u8(3); w.str('SignTextColor'); w.i32(-16777216); w.u8(0); };
    w.u8(10); w.str(''); w.u8(8); w.str('id'); w.str('Sign');
    w.u8(3); w.str('x'); w.i32(e.x); w.u8(3); w.str('y'); w.i32(e.y); w.u8(3); w.str('z'); w.i32(e.z);
    w.u8(1); w.str('isMovable'); w.u8(0); w.u8(1); w.str('IsWaxed'); w.u8(0);
    w.u8(10); w.str('FrontText'); side(text); w.u8(10); w.str('BackText'); side(text); w.u8(0); // same text both sides: readable from either direction
  }
  return w.out();
}
const FINALIZED = Uint8Array.of(2, 0, 0, 0); // FinalizedState = done: the game must not add features to our chunks
// Data3D: zero heightmap (the game recalculates it) + 24 subchunks of "plains" biome, exactly as Chunker writes
const DATA3D = (() => { const w = new LEBuf(); w.bytes(new Uint8Array(512)); for (let i = 0; i < 24; i++) { w.u8(3); w.bytes(new Uint8Array(512)); w.i32(1); w.i32(1); } return w.out(); })();
function cmpBytes(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; }
function b64bytes(s) { if (typeof atob === 'function') return Uint8Array.from(atob(s), c => c.charCodeAt(0)); return new Uint8Array(Buffer.from(s, 'base64')); }
// CRC32C (Castagnoli), masked as LevelDB expects
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0x82F63B78 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32c(parts) { let c = 0xFFFFFFFF; for (const u of parts) for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function maskCrc(c) { return ((((c >>> 15) | (c << 17)) >>> 0) + 0xa282ead8) >>> 0; }
function putVarint(arr, v) { v = Number(v); while (v >= 128) { arr.push((v % 128) | 128); v = Math.floor(v / 128); } arr.push(v); }
// LevelDB table (.ldb) writer: prefix-compressed blocks, restart every 16 keys, raw-deflate compression (type 4)
class SSTWriter {
  constructor(deflateRaw) { this.deflate = deflateRaw; this.parts = []; this.off = 0; this.index = []; this.seq = 0; this.reset(); this.smallest = null; this.last = null; }
  reset() { this.buf = []; this.blen = 0; this.restarts = [0]; this.n = 0; this.prev = new Uint8Array(0); }
  add(userKey, value) {
    const ik = new Uint8Array(userKey.length + 8); ik.set(userKey); this.seq++;
    let t = this.seq * 256 + 1; for (let i = 0; i < 8; i++) { ik[userKey.length + i] = t % 256; t = Math.floor(t / 256); }
    if (!this.smallest) this.smallest = ik;
    let shared = 0;
    if (this.n % 16 === 0) { if (this.n) this.restarts.push(this.blen); }
    else { const m = Math.min(this.prev.length, ik.length); while (shared < m && this.prev[shared] === ik[shared]) shared++; }
    const h = []; putVarint(h, shared); putVarint(h, ik.length - shared); putVarint(h, value.length);
    const hb = Uint8Array.from(h); const kb = ik.subarray(shared);
    this.buf.push(hb, kb, value); this.blen += hb.length + kb.length + value.length; this.n++; this.prev = ik; this.last = ik;
    if (this.blen >= 131072) this.flush();
  }
  blockBytes(chunks, restarts, len) {
    const out = new Uint8Array(len + restarts.length * 4 + 4); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    const dv = new DataView(out.buffer); for (const r of restarts) { dv.setUint32(o, r, true); o += 4; } dv.setUint32(o, restarts.length, true);
    return out;
  }
  writeBlock(raw, compress) {
    let data = raw, type = 0;
    if (compress) { const c = this.deflate(raw); if (c.length < raw.length) { data = c; type = 4; } }
    const trailer = new Uint8Array(5); trailer[0] = type; new DataView(trailer.buffer).setUint32(1, maskCrc(crc32c([data, Uint8Array.of(type)])), true);
    const handle = [this.off, data.length];
    this.parts.push(data, trailer); this.off += data.length + 5;
    return handle;
  }
  flush() {
    if (!this.n) return;
    const raw = this.blockBytes(this.buf, this.restarts, this.blen);
    const h = this.writeBlock(raw, true); this.index.push([this.last, h]); this.reset();
  }
  finish() {
    this.flush();
    const meta = this.writeBlock(this.blockBytes([], [0], 0), false);
    // index block: key = last key of each data block, value = block handle
    const chunks = []; let len = 0; const restarts = []; let prev = new Uint8Array(0);
    this.index.forEach(([k, [o, s]], i) => {
      restarts.push(len); const v = []; putVarint(v, o); putVarint(v, s); const h = []; putVarint(h, 0); putVarint(h, k.length); putVarint(h, v.length);
      const a = Uint8Array.from(h), vb = Uint8Array.from(v); chunks.push(a, k, vb); len += a.length + k.length + vb.length; prev = k;
    });
    const idx = this.writeBlock(this.blockBytes(chunks, restarts.length ? restarts : [0], len), true);
    const f = []; putVarint(f, meta[0]); putVarint(f, meta[1]); putVarint(f, idx[0]); putVarint(f, idx[1]);
    const footer = new Uint8Array(48); footer.set(f); footer.set([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb], 40);
    this.parts.push(footer); this.off += 48;
    const ldb = new Uint8Array(this.off); let o = 0; for (const p of this.parts) { ldb.set(p, o); o += p.length; }
    return { ldb, smallest: this.smallest, largest: this.last, lastSeq: this.seq };
  }
}
function manifest(fileSize, smallest, largest, lastSeq) {
  const e = []; const str = s => { const b = new TextEncoder().encode(s); putVarint(e, b.length); for (const x of b) e.push(x); };
  const bytes = u => { putVarint(e, u.length); for (const x of u) e.push(x); };
  putVarint(e, 1); str('leveldb.BytewiseComparator');
  putVarint(e, 2); putVarint(e, 4); putVarint(e, 9); putVarint(e, 0); putVarint(e, 3); putVarint(e, 6); putVarint(e, 4); putVarint(e, lastSeq);
  putVarint(e, 7); putVarint(e, 0); putVarint(e, 5); putVarint(e, fileSize); bytes(smallest); bytes(largest);
  const payload = Uint8Array.from(e); const out = new Uint8Array(7 + payload.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, maskCrc(crc32c([Uint8Array.of(1), payload])), true); dv.setUint16(4, payload.length, true); out[6] = 1; out.set(payload, 7);
  return out;
}
const LEVEL_TEMPLATE = 'CgAAAC4HAAAKAAABEQBib251c0NoZXN0RW5hYmxlZAABEQBib251c0NoZXN0U3Bhd25lZAABEgBDZW50ZXJNYXBzVG9PcmlnaW4AARIAY29tbWFuZGJsb2Nrb3V0cHV0AQEUAGNvbW1hbmRibG9ja3NlbmFibGVkAQEPAGNvbW1hbmRzRW5hYmxlZAEBHgBDb25maXJtZWRQbGF0Zm9ybUxvY2tlZENvbnRlbnQAAwoARGlmZmljdWx0eQAAAAABDwBkb2RheWxpZ2h0Y3ljbGUAAQ0AZG9lbnRpdHlkcm9wcwEBCgBkb2ZpcmV0aWNrAAESAGRvaW1tZWRpYXRlcmVzcGF3bgABCgBkb2luc29tbmlhAQEJAGRvbW9ibG9vdAEBDQBkb21vYnNwYXduaW5nAAELAGRvdGlsZWRyb3BzAQEOAGRvd2VhdGhlcmN5Y2xlAAEOAGRyb3duaW5nZGFtYWdlAQEYAGVkdWNhdGlvbkZlYXR1cmVzRW5hYmxlZAABCABlZHVMZXZlbAABFABleHBlcmltZW50YWxnYW1lcGxheQADDABXb3JsZFZlcnNpb24BAAAAAQoAZmFsbGRhbWFnZQEBCgBmaXJlZGFtYWdlAQENAEZvcmNlR2FtZVR5cGUAAxQAZnVuY3Rpb25jb21tYW5kbGltaXQQJwAAAwgAR2FtZVR5cGUBAAAAAwkAR2VuZXJhdG9yAgAAAAgPAEZsYXRXb3JsZExheWVyc5sAeyAiYmlvbWVfaWQiIDogMSwgImJsb2NrX2xheWVycyIgOiBbeyJibG9ja19kYXRhIiA6IDAsICJibG9ja19uYW1lIiA6ICJtaW5lY3JhZnQ6YWlyIiwgImNvdW50IiA6IDEgfV0sICJlbmNvZGluZ192ZXJzaW9uIiA6IDQsICAic3RydWN0dXJlX29wdGlvbnMiIDogbnVsbH0BFwBoYXNCZWVuTG9hZGVkSW5DcmVhdGl2ZQEBFQBoYXNMb2NrZWRCZWhhdmlvclBhY2sAARUAaGFzTG9ja2VkUmVzb3VyY2VQYWNrAAEOAGltbXV0YWJsZVdvcmxkAAEUAGlzRnJvbUxvY2tlZFRlbXBsYXRlAAETAGlzRnJvbVdvcmxkVGVtcGxhdGUAARsAaXNXb3JsZFRlbXBsYXRlT3B0aW9uTG9ja2VkAAENAGtlZXBpbnZlbnRvcnkBAQwATEFOQnJvYWRjYXN0AQESAExBTkJyb2FkY2FzdEludGVudAEICQBMZXZlbE5hbWUQAFNvdXRoIEhhdmVuIFRlc3QFDgBsaWdodG5pbmdMZXZlbAAAAAADDQBsaWdodG5pbmdUaW1lAHcBAAMTAExpbWl0ZWRXb3JsZE9yaWdpblgAAAAAAxMATGltaXRlZFdvcmxkT3JpZ2luWf9/AAADEwBMaW1pdGVkV29ybGRPcmlnaW5aAAAAAAELAG1vYmdyaWVmaW5nAAEPAE11bHRpcGxheWVyR2FtZQEBFQBNdWx0aXBsYXllckdhbWVJbnRlbnQBARMAbmF0dXJhbHJlZ2VuZXJhdGlvbgEDCwBOZXRoZXJTY2FsZQgAAAADFgBwbGF5ZXJQZXJtaXNzaW9uc0xldmVsAgAAAAMQAHBlcm1pc3Npb25zTGV2ZWwCAAAABQkAcmFpbkxldmVsAAAAAAMIAHJhaW5UaW1lgLsAAAQKAFJhbmRvbVNlZWQAAAAAAAAAAAMPAHJhbmRvbXRpY2tzcGVlZAEAAAABEwBzZW5kY29tbWFuZGZlZWRiYWNrAQMUAHNlcnZlckNodW5rVGlja1JhbmdlCgAAAAEPAHNob3djb29yZGluYXRlcwABEQBzaG93ZGVhdGhtZXNzYWdlcwEBCQBzcGF3bk1vYnMBAwYAU3Bhd25YcgEAAAMGAFNwYXduWUEAAAADBgBTcGF3blrjBAAAARMAc3RhcnRXaXRoTWFwRW5hYmxlZAABFAB0ZXh0dXJlUGFja3NSZXF1aXJlZAAEBABUaW1lcBcAAAAAAAABCwB0bnRleHBsb2RlcwEBEwB1c2VNc2FHYW1lcnRhZ3NPbmx5AAQPAHdvcmxkU3RhcnRDb3VudP7///8AAAAAAxIAWEJMQnJvYWRjYXN0SW50ZW50AwAAAAMLAHNwYXducmFkaXVzCgAAAAMVAG1heGNvbW1hbmRjaGFpbmxlbmd0aP//AAABCgBJc0hhcmRjb3JlAAMOAFN0b3JhZ2VWZXJzaW9uCgAAAAMOAE5ldHdvcmtWZXJzaW9urQIAAAQKAExhc3RQbGF5ZWTtuglrAAAAAAkeAE1pbmltdW1Db21wYXRpYmxlQ2xpZW50VmVyc2lvbgMFAAAAAQAAABUAAAAAAAAAAAAAAAAAAAAJFQBsYXN0T3BlbmVkV2l0aFZlcnNpb24DBQAAAAEAAAAVAAAAAAAAAAAAAAAAAAAAAA==';
function treeTemplates() {
  const out = [[], [], []];
  const add = (arr, list) => arr.push(Int32Array.from(list.flat()));
  for (const h of [4, 5, 6]) { const t = []; for (let y = 1; y <= h; y++) t.push([0, y, 0, B.oak_log]);
    for (const [dy, r] of [[h - 1, 2.6], [h, 2.4], [h + 1, 1.6], [h + 2, 0.9]]) for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) if (dx * dx + dz * dz <= r * r && !(dx === 0 && dz === 0 && dy <= h)) t.push([dx, dy, dz, B.oak_leaves]); add(out[0], t); }
  for (const h of [5, 6, 7]) { const t = []; for (let y = 1; y <= h; y++) t.push([0, y, 0, B.birch_log]);
    for (const [dy, r] of [[h - 2, 1.8], [h - 1, 2.2], [h, 1.8], [h + 1, 1.0]]) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (dx * dx + dz * dz <= r * r && !(dx === 0 && dz === 0 && dy <= h)) t.push([dx, dy, dz, B.birch_leaves]); add(out[1], t); }
  for (const h of [7, 9]) { const t = []; for (let y = 1; y <= h; y++) t.push([0, y, 0, B.spruce_log]);
    for (let dy = 3; dy <= h + 1; dy++) { const r = Math.max(0.5, 2.8 - (dy - 3) * 2.6 / (h - 1)); for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) if (dx * dx + dz * dz <= r * r && !(dx === 0 && dz === 0 && dy <= h)) t.push([dx, dy, dz, B.spruce_leaves]); } add(out[2], t); }
  return out;
}

// ---------------------------------------------------------------- Bedrock level.dat (little-endian) patch + tour pack
function parseLE(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 8;
  const rs = () => { const n = v.getUint16(p, true); p += 2; const s = new TextDecoder().decode(bytes.subarray(p, p + n)); p += n; return s; };
  const rd = t => {
    switch (t) {
      case 1: return v.getInt8(p++); case 2: { const x = v.getInt16(p, true); p += 2; return x; } case 3: { const x = v.getInt32(p, true); p += 4; return x; }
      case 4: { const x = v.getBigInt64(p, true); p += 8; return x; } case 5: { const x = v.getFloat32(p, true); p += 4; return x; } case 6: { const x = v.getFloat64(p, true); p += 8; return x; }
      case 7: { const n = v.getInt32(p, true); p += 4; const x = bytes.slice(p, p + n); p += n; return x; }
      case 8: return rs();
      case 9: { const et = bytes[p++]; const n = v.getInt32(p, true); p += 4; const a = []; for (let i = 0; i < n; i++) a.push(rd(et)); return { et, a }; }
      case 10: { const o = []; for (;;) { const tt = bytes[p++]; if (!tt) return o; const k = rs(); o.push([k, tt, rd(tt)]); } }
      case 11: { const n = v.getInt32(p, true); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(v.getInt32(p, true)); p += 4; } return a; }
      case 12: { const n = v.getInt32(p, true); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(v.getBigInt64(p, true)); p += 8; } return a; }
    }
  };
  const t = bytes[p++]; const name = rs(); return { header: v.getInt32(0, true), name, root: rd(t) };
}
function writeLE(doc) {
  const parts = []; let len = 0; const push = u => { parts.push(u); len += u.length; };
  const num = (n, f, val) => { const b = new Uint8Array(n); const dv = new DataView(b.buffer); dv[f](0, val, true); push(b); };
  const ws = s => { const e = new TextEncoder().encode(s); num(2, 'setUint16', e.length); push(e); };
  const wr = (t, x) => {
    switch (t) {
      case 1: push(Uint8Array.of(x & 255)); break; case 2: num(2, 'setInt16', x); break; case 3: num(4, 'setInt32', x); break;
      case 4: num(8, 'setBigInt64', BigInt(x)); break; case 5: num(4, 'setFloat32', x); break; case 6: num(8, 'setFloat64', x); break;
      case 7: num(4, 'setInt32', x.length); push(x); break; case 8: ws(x); break;
      case 9: push(Uint8Array.of(x.et)); num(4, 'setInt32', x.a.length); for (const e of x.a) wr(x.et, e); break;
      case 10: for (const [k, tt, vv] of x) { push(Uint8Array.of(tt)); ws(k); wr(tt, vv); } push(Uint8Array.of(0)); break;
      case 11: num(4, 'setInt32', x.length); for (const e of x) num(4, 'setInt32', e); break;
      case 12: num(4, 'setInt32', x.length); for (const e of x) num(8, 'setBigInt64', e); break;
    }
  };
  push(Uint8Array.of(10)); ws(doc.name); wr(10, doc.root);
  const out = new Uint8Array(8 + len); const dv = new DataView(out.buffer); dv.setInt32(0, doc.header, true); dv.setInt32(4, len, true);
  let o = 8; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
function setLE(root, key, type, val) { const e = root.find(x => x[0] === key); if (e) { e[1] = type; e[2] = val; } else root.push([key, type, val]); }
function patchBedrockLevel(bytes, meta) {
  const doc = parseLE(bytes); const r = doc.root;
  setLE(r, 'LevelName', 8, meta.name);
  setLE(r, 'showcoordinates', 1, 1); setLE(r, 'commandsEnabled', 1, 1); setLE(r, 'cheatsEnabled', 1, 1);
  setLE(r, 'doweathercycle', 1, 0); setLE(r, 'dodaylightcycle', 1, 0); setLE(r, 'doMobSpawning', 1, 0); setLE(r, 'spawnMobs', 1, 0); setLE(r, 'mobgriefing', 1, 0); setLE(r, 'dofiretick', 1, 0);
  setLE(r, 'GameType', 3, 1);
  setLE(r, 'spawnradius', 3, 0); setLE(r, 'SpawnX', 3, meta.spawn[0]); setLE(r, 'SpawnY', 3, meta.spawn[1]); setLE(r, 'SpawnZ', 3, meta.spawn[2]);
  setLE(r, 'Generator', 3, meta.beyond === 'flat' ? 2 : 1); // 1 = normal random Minecraft land past the edge of the town; 2 = flat
  setLE(r, 'RandomSeed', 4, meta.seed || 1);
  const layers = meta.greatLake
    ? { biome_id: 1, block_layers: [{ block_name: 'minecraft:bedrock', count: 1 }, { block_name: 'minecraft:sand', count: 103 }, { block_name: 'minecraft:water', count: 23 }], encoding_version: 6, structure_options: null, world_version: 'version.post_1_18' }
    : { biome_id: 1, block_layers: [{ block_name: 'minecraft:bedrock', count: 1 }, { block_name: 'minecraft:stone', count: 120 }, { block_name: 'minecraft:dirt', count: 5 }, { block_name: 'minecraft:grass_block', count: 1 }], encoding_version: 6, structure_options: null, world_version: 'version.post_1_18' };
  setLE(r, 'FlatWorldLayers', 8, JSON.stringify(layers));
  return writeLE(doc);
}
function uuid4(rand) { const h = '0123456789abcdef'; let s = ''; for (let i = 0; i < 32; i++) s += h[Math.floor(rand() * 16)]; return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20, 32)}`; }
function makeTourPack(meta, seed) {
  // returns {files:{path:string}, packId}
  const r = rng(seed || 99); const hid = uuid4(r), mid = uuid4(r); const files = {};
  const tour = meta.tour || []; const P = 'behavior_packs/town_tour/';
  files[P + 'manifest.json'] = JSON.stringify({ format_version: 2, header: { name: meta.name + ' Tools', description: 'Helicopter, guided tour and water switch made with Town Builder', uuid: hid, version: [1, 0, 0], min_engine_version: [1, 20, 0] }, modules: [{ type: 'data', uuid: mid, version: [1, 0, 0] }] }, null, 2);
  const clean = s => String(s || '').replace(/[\u0000-\u001f]/g, m => m === '\n' ? '\n' : ' ');
  const nm = s => `Stop ${s.n}: ${clean(s.title).slice(0, 28) || 'Tour stop'}`.replace(/"/g, "'");
  const tp = (s, who) => `tp ${who} ${s.x + 2} ${s.y} ${s.z} facing ${s.x} ${s.y + 1} ${s.z}`;
  const scenes = tour.map((s, i) => { const nx = tour[(i + 1) % tour.length];
    let text = clean(s.text); if (s.question) text += '\n\n' + clean(s.question);
    return { scene_tag: `tour_stop${s.n}`, npc_name: { rawtext: [{ text: nm(s) }] }, text: { rawtext: [{ text }] },
      buttons: tour.length > 1 ? [{ name: i < tour.length - 1 ? `Go to Stop ${nx.n}` : 'Back to Stop 1', commands: ['/' + tp(nx, '@initiator')] }] : [] }; });
  files[P + 'dialogue/town_tour.json'] = JSON.stringify({ format_version: '1.17', 'minecraft:npc_dialogue': { scenes } }, null, 2);
  const F = P + 'functions/';
  files[F + 'tick.json'] = JSON.stringify({ values: ['tour/tick', 'heli/tick'] });
  const setup = ['scoreboard players set #init towntour 1', 'gamerule showcoordinates true', 'gamerule domobspawning false', 'gamerule dodaylightcycle false', 'time set noon', 'gamerule doweathercycle false', 'weather clear'];
  for (const s of tour) setup.push(`schedule on_area_loaded add ${s.x - 1} ${s.y - 1} ${s.z - 1} ${s.x + 1} ${s.y + 1} ${s.z + 1} tour/npc${s.n}`);
  if (tour.length) setup.push(`tellraw @a {"rawtext":[{"text":"§6${meta.name} tour ready!§r Find the guide at Stop 1 or type §b/function tour/start§r."}]}`);
  // helicopter: every tick, anyone tagged moves forward along where they're looking (look down to descend, up to climb)
  { const half = Math.round((meta.size || 1024) / 2), gy = meta.seaY || 62, top = Math.min(300, gy + Math.round(half * 0.55) + 60);
    files[F + 'heli/tick.mcfunction'] = 'execute as @a[tag=heli] at @s run tp @s ^ ^ ^1.5\nexecute as @a[tag=heli_fast] at @s run tp @s ^ ^ ^4\n';
    files[F + 'heli/on.mcfunction'] = ['tag @s remove heli_fast', 'tag @s add heli', 'effect @s resistance 99999 4 true',
      'tellraw @s {"rawtext":[{"text":"§eHelicopter on.§r You fly where you look: look down to descend, up to climb. §b/function heli/fast§r for speed, §b/function heli/off§r to hover, §b/function heli/overview§r for the whole map."}]}'].join('\n') + '\n';
    files[F + 'heli/fast.mcfunction'] = 'tag @s remove heli\ntag @s add heli_fast\neffect @s resistance 99999 4 true\ntellraw @s {"rawtext":[{"text":"§eHelicopter: fast.§r /function heli/on for normal speed, /function heli/off to hover."}]}\n';
    files[F + 'heli/off.mcfunction'] = 'tag @s remove heli\ntag @s remove heli_fast\neffect @s slow_falling 10 0 true\ntellraw @s {"rawtext":[{"text":"§eHelicopter off.§r Hovering (slow falling for a few seconds)."}]}\n';
    files[F + 'heli/up.mcfunction'] = 'tp @s ~ ~40 ~\neffect @s slow_falling 10 0 true\n';
    files[F + 'heli/down.mcfunction'] = 'tp @s ~ ~-20 ~\n';
    files[F + 'heli/overview.mcfunction'] = `tag @s remove heli\ntag @s remove heli_fast\neffect @s slow_falling 30 0 true\ntp @s ${half} ${top} ${half + Math.min(260, Math.round(half * 0.9))} facing ${half} ${gy} ${half}\n`;
    files[F + 'heli/home.mcfunction'] = `tp @s ${(meta.spawn || [half])[0]} ${(meta.spawn || [0, gy + 2])[1]} ${(meta.spawn || [0, 0, half])[2]}\n`;
  }
  files[F + 'tour/tick.mcfunction'] = 'scoreboard objectives add towntour dummy\nexecute unless score #init towntour matches 1 run function tour/setup\n';
  files[F + 'tour/setup.mcfunction'] = setup.join('\n') + '\n';
  for (const s of tour) {
    files[F + `tour/npc${s.n}.mcfunction`] = [`kill @e[type=npc,name="${nm(s)}"]`, `summon npc ${s.x} ${s.y} ${s.z} minecraft:entity_spawned "${nm(s)}"`, `dialogue change @e[type=npc,name="${nm(s)}",c=1] tour_stop${s.n}`, `tag @e[type=npc,name="${nm(s)}"] add towntour`].join('\n') + '\n';
    files[F + `tour/stop${s.n}.mcfunction`] = tp(s, '@s') + '\n';
  }
  if (tour.length) files[F + 'tour/start.mcfunction'] = tp(tour[0], '@a') + `\ntellraw @a {"rawtext":[{"text":"§6Welcome to the ${meta.name} tour!§r Talk to each guide, then press the button to go to the next stop."}]}\n`;
  files[F + 'tour/reset.mcfunction'] = 'kill @e[type=npc,tag=towntour]\nscoreboard players reset #init towntour\n';
  files[F + 'tour/help.mcfunction'] = `tellraw @s {"rawtext":[{"text":"§6${meta.name}:§r /function heli/on · heli/fast · heli/off · heli/up · heli/overview · heli/home (fly around quickly) ${tour.length ? `/function tour/start · /function tour/stop1…stop${tour.length} · /function tour/reset (respawn guides)` : ''}${meta.twin ? ' · /function water/toggle (drain or refill the lakes and rivers) · /function water/toggle_all (everyone)' : ''}"}]}\n`;
  if (meta.twin) { // the drained twin sits OFF blocks east: switching = same spot in the other copy, with slow falling in case you were over water
    const S = meta.size, OFF = meta.twin.off, inDry = `x=${OFF},y=-64,z=0,dx=${S - 1},dy=383,dz=${S - 1}`;
    files[F + 'water/toggle.mcfunction'] = ['tag @s remove tb_dry', `tag @s[${inDry}] add tb_dry`, 'effect @s slow_falling 8 0 true',
      `tellraw @s[tag=!tb_dry] {"rawtext":[{"text":"§bWater drained.§r Every lake and river is empty so you can see the land underneath. Run it again to bring the water back."}]}`,
      `tellraw @s[tag=tb_dry] {"rawtext":[{"text":"§bWater is back.§r"}]}`,
      `tp @s[tag=!tb_dry] ~${OFF} ~ ~`, `tp @s[tag=tb_dry] ~-${OFF} ~ ~`, 'tag @s remove tb_dry'].join('\n') + '\n';
    files[F + 'water/toggle_all.mcfunction'] = 'execute as @a at @s run function water/toggle\n';
    files[F + 'water/drain.mcfunction'] = `execute as @s[${inDry.replace(`x=${OFF}`, 'x=0')}] at @s run function water/toggle\n`;
    files[F + 'water/fill.mcfunction'] = `execute as @s[${inDry}] at @s run function water/toggle\n`;
    const [sx, sy, sz] = meta.spawn, WN = 'Water switch';
    scenes.push({ scene_tag: 'tb_water', npc_name: { rawtext: [{ text: WN }] }, text: { rawtext: [{ text: 'This switch drains every lake and river in the world so you can see the shape of the land underneath. Press it again to bring the water back.\n\nYou can also type /function water/toggle' }] },
      buttons: [{ name: 'Switch the water', commands: ['/execute as @initiator at @s run function water/toggle'] }] });
    for (const [k, ox] of [['', 0], ['_dry', OFF]]) {
      setup.push(`schedule on_area_loaded add ${sx + 2 + ox - 1} ${sy - 1} ${sz - 1} ${sx + 2 + ox + 1} ${sy + 1} ${sz + 1} water/npc${k}`);
      files[F + `water/npc${k}.mcfunction`] = [`kill @e[type=npc,name="${WN}",x=${sx + 2 + ox},y=${sy},z=${sz},r=6]`, `summon npc ${sx + 2 + ox} ${sy} ${sz} minecraft:entity_spawned "${WN}"`, `dialogue change @e[type=npc,name="${WN}",x=${sx + 2 + ox},y=${sy},z=${sz},r=3,c=1] tb_water`, `tag @e[type=npc,name="${WN}"] add towntour`].join('\n') + '\n';
    }
    if (!tour.length) setup.push(`tellraw @a {"rawtext":[{"text":"§6${meta.name} is ready.§r Talk to the Water switch guide, or type §b/function water/toggle§r to drain the lakes and rivers."}]}`);
  }
  files[P + 'dialogue/town_tour.json'] = JSON.stringify({ format_version: '1.17', 'minecraft:npc_dialogue': { scenes } }, null, 2);
  files[F + 'tour/setup.mcfunction'] = setup.join('\n') + '\n';
  files['world_behavior_packs.json'] = JSON.stringify([{ pack_id: hid, version: [1, 0, 0] }]);
  return files;
}

const api = { utmZone, ll2utm, utm2ll, makeArea, toBlock, toLatLon, nearGreatLake, GREAT_LAKES, generateWorld, patchBedrockLevel, parseLE, writeLE, makeTourPack };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TownCore = api;
})(typeof self !== 'undefined' ? self : this);
