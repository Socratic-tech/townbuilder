// Offline smoke test for src/core.js: synthetic terrain, river, roads, an overpass, an elevated rail line,
// a skyscraper with OSM building parts, and a house. Builds Bedrock and Java worlds and checks the logs.
// Usage: node tools/smoke.js [outDir]      (no network needed)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const C = require('../src/core.js');
const out = process.argv[2] || path.join(require('os').tmpdir(), 'townbuilder-smoke');
const area = C.makeArea(42.2917, -85.5872, 512), S = area.size;
const elev = new Float32Array(S * S);
for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
  const river = z >= 236 && z <= 268;
  elev[z * S + x] = river ? 245 : 250 + 6 * Math.sin(x / 90) * Math.cos(z / 120) + (z > 268 ? 0 : 0.5);
}
const ll = (x, z) => { const [lat, lon] = C.toLatLon(area, x, z); return { lat, lon }; };
const way = (tags, pts) => ({ type: 'way', tags, geometry: pts.map(([x, z]) => ll(x, z)) });
const sq = (cx, cz, r) => [[cx - r, cz - r], [cx + r, cz - r], [cx + r, cz + r], [cx - r, cz + r], [cx - r, cz - r]];
const osm = [
  way({ natural: 'water', water: 'river', name: 'Test River' }, [[-20, 236], [S + 20, 236], [S + 20, 268], [-20, 268], [-20, 236]]),
  // N-S street with a river bridge
  way({ highway: 'residential', name: 'Main Street' }, [[150, 20], [150, 225]]),
  way({ highway: 'residential', name: 'Main Street', bridge: 'yes', layer: '1' }, [[150, 225], [150, 280]]),
  way({ highway: 'residential', name: 'Main Street' }, [[150, 280], [150, 490]]),
  // E-W four-lane road on land, and a street that crosses over it on a bridge
  way({ highway: 'primary', name: 'Center Avenue', lanes: '4' }, [[10, 380], [500, 380]]),
  way({ highway: 'secondary', name: 'Overpass Road' }, [[330, 290], [330, 340]]),
  way({ highway: 'secondary', name: 'Overpass Road', bridge: 'yes', layer: '1' }, [[330, 340], [330, 420]]),
  way({ highway: 'secondary', name: 'Overpass Road' }, [[330, 420], [330, 490]]),
  // elevated rail line: two bridge segments in a chain
  way({ railway: 'subway', bridge: 'yes', layer: '2', name: 'Test L' }, [[20, 450], [250, 450]]),
  way({ railway: 'subway', bridge: 'yes', layer: '2', name: 'Test L' }, [[250, 450], [490, 450]]),
  // a station: platform beside the elevated tracks, stairs down to the street, and a named cross street for signs/crosswalks
  way({ railway: 'platform', layer: '2' }, [[200, 455], [280, 455]]),
  way({ highway: 'steps', bridge: 'yes', layer: '1' }, [[280, 456], [298, 474]]),
  way({ highway: 'footway' }, [[298, 474], [300, 485]]),
  way({ highway: 'residential', name: 'Station Street' }, [[150, 380], [150, 280]]),
  // skyscraper mapped with building parts (podium, mid, tower), and a house
  way({ building: 'office', height: '420', name: 'Test Tower' }, sq(400, 120, 30)),
  way({ 'building:part': 'yes', height: '20' }, sq(400, 120, 30)),
  way({ 'building:part': 'yes', height: '180' }, sq(400, 120, 18)),
  way({ 'building:part': 'yes', height: '420' }, sq(400, 120, 9)),
  way({ building: 'house' }, sq(80, 120, 6)),
  // roof shapes: tagged (gabled across, dome, skillion) and two untagged shops whose roofs only the lidar shows (gabled, hipped)
  way({ building: 'house', 'roof:shape': 'gabled', 'roof:orientation': 'across' }, sq(110, 120, 6)),
  way({ building: 'church', 'roof:shape': 'dome' }, sq(110, 160, 8)),
  way({ building: 'shed', 'roof:shape': 'skillion', 'roof:direction': 'S' }, sq(80, 160, 4)),
  way({ building: 'house' }, [[40, 150], [64, 150], [64, 159], [51, 159], [51, 176], [40, 176], [40, 150]]), // an L: two gables meeting in a valley
  way({ building: 'retail' }, [[60, 300], [80, 300], [80, 316], [60, 316], [60, 300]]),
  way({ building: 'retail' }, [[420, 300], [440, 300], [440, 320], [420, 320], [420, 300]]),
  // airport: runway 10/28 with a taxiway and apron; a football stadium with its field
  way({ aeroway: 'runway', ref: '10/28', width: '30' }, [[20, 30], [480, 30]]),
  way({ aeroway: 'taxiway' }, [[60, 50], [440, 50]]),
  way({ aeroway: 'apron' }, [[200, 55], [300, 55], [300, 75], [200, 75], [200, 55]]),
  way({ building: 'stadium', leisure: 'stadium', name: 'Test Stadium' }, sq(250, 160, 30)),
  way({ leisure: 'pitch', sport: 'american_football' }, [[226, 136], [274, 136], [274, 184], [226, 184], [226, 136]].map(([x, z]) => [x, z])),
];
const logs = [];
const opts = format => ({ name: "Smoke Test", format, towers: "fit", dryTwin: true, deflateRaw: b => zlib.deflateRawSync(b), zlib: b => zlib.deflateSync(b), gzip: b => zlib.gzipSync(b), features: { roads: true, buildings: true, trees: false, signs: true } });
let fail = 0;
for (const format of ['bedrock', 'java']) {
  const t0 = Date.now(); logs.length = 0;
  // synthetic lidar over the stadium: stands 4-18 m rising outward around a field at ground level
  const lx = [], lz = [], le = []; for (let z = 130; z < 190; z++) for (let x = 220; x < 280; x++) { const r = Math.max(Math.abs(x - 250), Math.abs(z - 160)); const H = r < 22 ? 0.2 : 4 + (r - 22) * 1.7; lx.push(x + 0.5); lz.push(z + 0.5); le.push(elev[z * S + x] + H); }
  for (let z = 300; z < 316; z += 0.5) for (let x = 60; x < 80; x += 0.5) { lx.push(x + 0.25); lz.push(z + 0.25); le.push(elev[(z | 0) * S + (x | 0)] + 4 + 0.7 * Math.min(z - 300, 316 - z)); }
  for (let z = 300; z < 320; z += 0.5) for (let x = 420; x < 440; x += 0.5) { lx.push(x + 0.25); lz.push(z + 0.25); le.push(elev[(z | 0) * S + (x | 0)] + 4 + 0.7 * Math.min(z - 300, 320 - z, x - 420, 440 - x)); }
  const gl = []; for (let k = 0; k < 2000; k++) { const x = Math.floor(Math.random() * S), z = Math.floor(Math.random() * S); gl.push([x + 0.5, z + 0.5, elev[z * S + x]]); }
  const lidar = { n: lx.length, x: Float32Array.from(lx), z: Float32Array.from(lz), e: Float32Array.from(le), gn: gl.length, gx: Float32Array.from(gl.map(g => g[0])), gz: Float32Array.from(gl.map(g => g[1])), ge: Float32Array.from(gl.map(g => g[2])) };
  const res = C.generateWorld({ area, elev: Float32Array.from(elev), bathy: null, osm, fema: [], canopy: null, tour: [], lidar }, opts(format), m => logs.push(m));
  const dir = path.join(out, format); fs.rmSync(dir, { recursive: true, force: true });
  for (const [p, d] of Object.entries(res.files)) { const fp = path.join(dir, p); fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, d); }
  const need = [/Roads: .*\((\d+) raised/, /tall building/, /Buildings: [1-9]/, /elevated platforms/, /Street signs: [1-9]/, /Open-air stadiums and grandstands: 1/, /Sports fields: 1, runways: 1/, /Roofs: .*dome.*\(2 shapes read from lidar\)/];
  const raised = +((logs.join('\n').match(/\((\d+) raised/) || [])[1] || 0);
  const bad = need.filter(r => !logs.some(l => r.test(l))).map(String);
  if (raised < 2) bad.push('expected the overpass and the elevated rail to be raised, got ' + raised);
  if (format === 'bedrock' && !res.files['level.dat']) bad.push('missing level.dat');
  console.log(`${format}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${Object.keys(res.files).length} files -> ${dir}`);
  logs.forEach(l => console.log('   ' + l));
  if (bad.length) { fail++; console.log('   FAIL:', bad.join('; ')); }
}
console.log(fail ? 'SMOKE TEST FAILED' : 'smoke test passed');
process.exit(fail ? 1 : 0);
