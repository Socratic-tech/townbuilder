# AGENTS.md: Town Builder for Minecraft Education

Handoff notes for coding agents (Codex, Claude Code, etc.). Read this before changing anything.

## What this is

A single-page web tool for **teachers**. They pick a real place on a map, and the tool builds a Minecraft Education world of it in their browser:
- real terrain and rivers, plus Great Lakes depths;
- streets, buildings at measured heights, trees and street-name signs;
- an optional guided tour of NPC stops.

The download is a `.mcworld` file that opens directly in Minecraft Education (Bedrock). It's 1 block = 1 m, using a UTM projection with x = east, z = south.

- **Live:** https://socratic-tech.github.io/townbuilder/ (GitHub Pages, repo `Socratic-tech/townbuilder`, branch `main`, served from the repo root).
- **Owner:** John Phillips, Technology & Innovation Consultant at Berrien RESA (Michigan). He isn't a developer, so talk to him in plain language.
- **Audience:** K–12 teachers. The UI copy is plain, sentence case, and has no jargon.

## Owner preferences (follow these)

- **Every change:** give him the **full updated file** (normally the built `index.html`), not a diff or a snippet.
- **Look:** each of his projects should have its own look. This one uses a lichen-green and topographic palette, Atkinson Hyperlegible for text, and Pixelify Sans for the wordmark only. Don't restyle it toward other projects.
- **Legal:** keep the footer disclaimer. Minecraft and Minecraft Education are trademarks owned solely by Microsoft/Mojang; this is not an official product.
- **New data sources:** make them opt-in when they're slower or less certain.

## Repo layout

| Path | What it is |
|---|---|
| `src/core.js` | The world generator. Pure JS, no DOM; runs in the browser Web Worker **and** in Node (`module.exports`). ~1,400 lines. |
| `src/index.src.html` | Page UI, styles, and the **Web Worker source** (inline `<script id="worker-src">`): all the data downloads. Contains the placeholder `/*__CORE__*/`. |
| `build.py` | Inlines `src/core.js` into `src/index.src.html` and writes `index.html`. |
| `index.html` | **Built, deployed file. Never hand-edit it; edit `src/` and run `python3 build.py`.** |
| `dev/` | Unlisted test copy (`dev/index.html`, `noindex`) plus `dev/core.js` and `dev/viewer.js` (isometric test viewer). Not linked from the live page. |
| `tools/smoke.js` | Offline smoke test (synthetic town: river bridge, overpass, elevated rail, skyscraper with parts). |
| `tools/bedrock/check_world.py` | Integrity check for a Bedrock world folder (LevelDB CRCs, sort order, manifest, decodes every subchunk). |
| `README.md` | User-facing description, data sources, "Where it works best", legal. |

## Build, test, deploy

```bash
python3 build.py                                    # writes index.html
node tools/smoke.js /tmp/tb-smoke                   # must print "smoke test passed"
python3 tools/bedrock/check_world.py /tmp/tb-smoke/bedrock   # crc failures 0, keys sorted True
# syntax-check every inline script in the built page:
python3 -c "import re;s=open('index.html').read();[open(f'/tmp/c{k}.js','w').write(m.group(2)) for k,m in enumerate(re.finditer(r'<script([^>]*)>(.*?)</script>',s,re.S)) if m.group(2).strip()]" && for f in /tmp/c*.js; do node --check $f; done
git add -A && git commit -m "..." && git push origin main      # GitHub Pages redeploys in ~1 min
```

There is no package.json and no bundler. Libraries come from CDNs at runtime: Leaflet 1.9.4, fflate 0.8.2, and laz-perf 0.0.6 (lidar decoding in the worker).

**Testing with real data:**
- The real data sources only answer browsers (CORS); most sandboxes can't reach them.
- Open the page with `?keep=1`. After a build, the worker posts its downloads to `window.__tbInputs`.
- Then in the console, load `dev/core.js` and `dev/viewer.js` and call `tbView({x0, z0, w, scale, vs, features})`. It reruns the generator on the kept inputs and draws an isometric picture of the actual blocks.
- `?backup=1` forces the Terrarium elevation fallback.

**Before shipping a big change:**
1. Publish it as `dev/index.html` first: the build with `<meta name="robots" content="noindex">` added.
2. Test it live at `/townbuilder/dev/`.
3. Then build and push `index.html`.

## Pipeline (worker, in `src/index.src.html`)

`self.onmessage` takes `{lat, lon, size, name, features, vscale, towers, tour, spawn, forceBackup, format, keep}`, downloads in parallel, then calls `TownCore.generateWorld(input, opts, log)`, zips the result with fflate, and posts it back.

| Function | Source | Notes |
|---|---|---|
| `fetchElevation` | USGS 3DEP ImageServer `exportImage`, bsq F32 | 512 px tiles, quarter-split retry on failure; AWS Terrarium tiles fallback (works worldwide). |
| `fetchBathy` | NOAA NCEI `DEM_all` ImageServer | Great Lakes depths, relative to each lake's low-water datum. |
| `fetchOSM` | Overpass (mirrors) → OSM API `map.json` tiles fallback | **The Overpass query lists every tag family the generator uses** (highways, buildings, building parts, railways and platforms, water, land use, parks, plazas, parking, piers). If you make core.js use a new tag, add it to the query too: the fallback returns everything, so a missing clause only shows up when Overpass answers. |
| `fetchFEMA` | FEMA `USA_Structures_View` FeatureServer | US building footprints with occupancy class. |
| `fetchCanopy` | MRLC NLCD tree canopy WMS + legend JSON | |
| `fetchLidar` | USGS EPT index `usgs.entwine.io/boundaries/resources.geojson`, data on `s3-us-west-2.amazonaws.com/usgs-lidar-public` | Decoded with laz-perf; capped at ~7M points; affine fit from EPSG:3857 to blocks. |
| `fetchImagery` | USGS The National Map `USGSNAIPPlus` ImageServer `exportImage` (jpg, 4326) | 512 m tiles at ~1 m/px, resampled to a 2 m RGB grid `{G, rgb}`. Used for roof colors. |
| `fetchWikidata` | `wikidata.org/w/api.php?action=wbgetentities` (`origin=*`) | Runs after OSM: buildings/landmarks with `wikidata=*` → `{Q…: {height m (P2048, feet converted), floors (P1101), label}}`. Fills height/levels only when OSM lacks them. |
| `fetchTopobathy` (opt-in) | NOAA Digital Coast Entwine `noaa-nos-coastal-lidar-pds.s3.amazonaws.com/entwine/geoid18/<id>/` | USACE/NOAA Great Lakes topobathy; class 29/40 points; newest survey wins. The list of survey IDs is in `TOPOBATHY`. |
| `fetchLakeContours` (standard in Michigan; teachers can turn it off) | `services3.arcgis.com/Jdnp1TjADvSDxMAX/.../DNRHydrologyOPENDATA/FeatureServer/1` | Layer 1: contour **lines** in **feet** (`MinDepth`). Layer 0: each lake's deepest point (`MaxDepth`, feet). Both converted to meters and returned as `{contours, deep}`. The state's `gisago.mcgi.state.mi.us` server blocks CORS, so don't use it. |

## Generator (`src/core.js`, `generateWorld`)

Inputs: `{area, elev, bathy, osm, fema, canopy, tour, lidar, spawn, topobathy, lakeContours}`. The options and return value:

| | Fields |
|---|---|
| Options (`opts`) | `name, features{roads,buildings,trees,signs,heights,topobathy,lakeContours}, vscale, towers:'fit'\|'cap', format:'bedrock'\|'java', seed, zlib, gzip, deflateRaw, debug` |
| Returns | `{files, meta, preview, debug}` |

The sections run in this order. Search for the `// ---------- ` comments.
1. **Elevation cleanup and a 2 m analysis grid.**
2. **Water:**
   - detects flat, hydro-flattened components, plus OSM water hints;
   - classifies them as Great Lake / river / lake;
   - computes depth on the 2 m grid, then merges the Michigan DNR maps and the opt-in measured topobathy (feathered blend);
   - **DNR lakes:** the shoreline and every contour line are fixed depths, and the surface between is solved by successive over-relaxation (smooth, no terraces). Each innermost basin then becomes a smoothstep bowl down to the recorded deepest point (or half a contour step if there's none). These cells skip the later depth blur.
3. **Vertical mapping:** the lake surface reference becomes **Y = 62** (`SEA`), with a vertical scale option. Relief over ~230 m is compressed automatically.
4. **1 m columns:** `top` (surface Y), `wl` (water level or −999), `mat` (surface block).
5. **Roads:**
   - smoothed centerline profiles and a masked blur, then ±3 cut/fill clamp, quantized to **half blocks**, with half slabs on grade changes;
   - a cleanup pass merges small half-block islands into the surrounding level;
   - shoulder taper and lane lines;
   - road surface is `polished_deepslate`, so the full block matches the slab; parking lots use polished andesite, sidewalks smooth stone.
6. **Railways:** ground track gets gravel ballast plus `rail` blocks; trams are set into the road; tunnels and lower levels are skipped.
7. **Crosswalks:** zebra stripes on each street just outside its intersections (`crossMask`).
8. **Bridges / overpasses / elevated rail:**
   - Each bridge's deck starts from its end heights, then is lifted (max grade 0.2 block/m) to clear water (`wl + 2`) and roads or rails that **really cross its centerline** away from its ends (`segX`).
   - Ends that join other bridge segments stay elevated (viaduct chains, like Chicago's L), and dead ends count as grounded.
   - **Rail bridges are placed first** (`railDeck` map), then everything else. They're built as an open steel structure: a bed under each track, a girder beneath it, a gap between the tracks, slab catwalks with iron-bar railings, and paired columns with cross beams every 12 m, never in the roadway.
   - **Elevated station platforms** (`railway=platform`) sit beside the track deck at platform level, with a yellow edge on the track side, railings, a canopy and posts.
   - **Walkways and stairs** that end next to a rail deck meet it at platform level. `highway=steps` bridges are straight half-step staircases with no piers. Walkways get slim posts; road bridges get 2×2 stone piers every 14 m.
   - Ways with a negative `level` (underground pedway stairs) are skipped.
9. **Buildings (two passes, `planOne` then render):**
   - **Matching:** FEMA footprints first; OSM tags attach when sizes are similar. An OSM building that is much bigger than the FEMA pieces inside it replaces them when it's **tall** (height > 30 m or ≥ 8 levels) **or** the pieces cover under 60% of it.
   - **Looks:** `building:colour`, `roof:colour` and `building:material` pick the nearest block (`lookOf`, `WALL_RGB`, `ROOF_RGB`). Without `roof:colour`, `roofFromPhoto` takes the median aerial-photo color of the roof (edges and tree-green pixels dropped) and matches it against `ROOF_PHOTO` after **calibrating the photo so the town's asphalt reads as 100** (`roadLum`, from road cells; photos vary in exposure and season). Green is excluded (it's usually trees over the roof).
   - **Stadiums:** `building`/`leisure` = stadium or grandstand, or any footprint over 10,000 m² whose lidar shows >30% low cells ringed by stands → `renderStands`. Lidar is used even when sparse (earthen bowls are classified as ground); in raw mode unseen cells only get 2 fill passes, so stand heights don't smear across the field. Then:
     - **rim** = median top of the outermost ring. Anything more than 5 m above the rim is a **structure** (press box, suites, scoreboard): one clean roof per connected piece (70th percentile), glass bands above the rim.
     - Everything else is **seating**: terraces at the measured height, alternating shade per row, solid below. Pieces of stands that don't reach the stadium's outside edge are dropped (stages, cranes on survey day).
     - Outer wall: window bands only if the stands rise more than 8 m above the outside ground (raised stadiums); a dug-in bowl like Michigan Stadium just gets a low wall, open where a road or path arrives (gates at ground level).
     - Open cells: the floor of the bowl (within 1 block of the lowest ground) is turf; higher open ground is seating laid on the slope. Field lines are painted later; the pitch axis comes from the filled cells (a ring's repeated closing vertex used to tilt the yard lines).
     - Domes (lidar sees a roof over the middle) use the normal path. No lidar: a heuristic ring of stands unless the terrain is already a bowl.
   - **Heights, ordinary buildings:** eave/ridge from the lidar 15th/90th percentile, a datum offset from ground points, then `renderSimple`.
   - **Roof shapes** (adapted from Arnis, github.com/louis-e/arnis, Apache 2.0; credited in README):
     - Order: OSM `roof:shape` (synonyms in `ROOF_SHAPES`), then **what the lidar saw** (`classifyRoof`, a port of Arnis `survey/roofs.rs`), then defaults: gabled for Residential/Agriculture, flat for other roofs over 400 m², hipped otherwise.
     - `classifyRoof`: raw non-ground points in and around the footprint (only class 6 when the survey classifies buildings; the worker now sends `lidar.c`), the outline shifted up to 2 blocks onto its roof (only with class-6 points; trees would pull it), a plane fit at every cell (rms ≤ 0.3 m, pitch 0.25–1.8). Few slopes and a level middle → flat; slopes falling toward every wall → hipped; some walls with slopes running along them → gabled, with the ridge axis. Anything else returns null (one-way slopes are often solar panels). On sparse unclassified surveys most houses fall back to the defaults.
     - `roof:direction`/`roof:orientation` set the ridge; `roof:height`/`roof:levels` the rise (and take it off the wall height); `roof:angle` the pitch. Otherwise the ridge runs along the longer axis and the pitch is the measured rise over the half-span (0.5–1 block per block), never above the measured rise.
     - **Wings** (`wingsOf`, after Arnis `roof_wings`): a gabled-type house outline of 40–4000 cells is split into up to 4 overlapping rectangles (every maximal all-inside rectangle from the histogram method; the largest first, then whichever covers most of what's left). Each wing gets its own ridge along its longer side and gables at its ends; where wings overlap the higher roof wins, which makes the valleys of L, T and U houses. One rectangle, or a first rectangle under 55% of the outline (turned or irregular houses), keeps the single ridge. A mapped `roof:direction` also keeps the single ridge.
     - `roofPlan` gives per-cell rise from run-length distances to the walls (gabled, half-hipped, gambrel, round, skillion, mansard, hipped/pyramidal, dome, cone, onion), stair facing (up the slope) and gable-end walls. Pitched roofs swap to a block that has stairs (`PITCHED`: e.g. gray concrete → deepslate tiles, white → quartz, red terracotta → bricks). Stairs map to Bedrock `weirdo_direction` (E0 W1 S2 N3) and `upside_down_bit`; Chunker reads them back without warnings.
   - **Tall or stepped buildings:** `columnHeights` gives per-column heights from OSM `building:part` (height/min_height) or a lidar 2 m grid (75th percentile, then a median filter, then rounding to 4 m floors and a mode filter). `renderTower` draws:
     - a storefront ground floor and a band above it, in a contrasting stone (`baseMat`);
     - one of three window styles (`curtain`, `punched`, `ribbon`) with a varied bay width (`pitch`);
     - a floor every 4 blocks, setbacks and parapets.
   - **Sky limit:** the top usable Y is 317. `towers:'fit'` compresses only the heights above 100 m so the tallest fits (keeping their order); `'cap'` cuts off at the limit.
10. **Sports fields and airports** (after paving): `leisure=pitch/track` polygons are fitted with a principal axis; football yard lines every 4.572 m inside the goal lines, soccer halfway/center circle/penalty boxes, hard courts and tracks get their own surfaces. `aeroway` aprons (concrete), taxiways/taxilanes (yellow centerline), runways (width by tag or length; edge lines, threshold stripes, a 3×5 block-font designator from `ref` read along the approach, centerline dashes). All set `roadMask=2`.
11. **Paving:** plazas and squares are always paved. Commercial/industrial land and leftover bare ground are paved where building density is high (bilinear on an 8 m grid); parks and other green land stay grass.
12. **Lighthouses, trees** (templates; canopy-driven), **street signs** (on an oak fence post, with the name on **both** sides; may stand on sidewalks), **tour NPC** positions.
13. **Water:**
    - **Starting level** (`opts.waterShift`, ±5 m in the UI, times the vertical scale; `opts.drain` still exists in core but has no UI). Applied **after** all features and before spawn: raising floods outward from every water body (bucket fill, highest level wins); lowering drops every level and dries cells whose bottom is above it. `meta.water` records it.
    - **In-game drain switch** (`opts.dryTwin`, **off** by default; opt-in under More options): the writers emit a second copy of every chunk at `TWIN_OFFC = max(NC + 4, 3125)` chunks east (`TWIN_OFF` = 50,000 blocks, out of wandering range) with no lake or river water (`chunkSections(cx, cz, dry)`; sign block entities shifted). The behavior pack gets `water/toggle` (tag by position, slow falling, `tp ~±OFF`), `water/toggle_all`, `water/drain`, `water/fill`, and a "Water switch" NPC at spawn + 2 in both copies (`schedule on_area_loaded`). The pack is written when there's a tour **or** a twin. Java gets the twin chunks but no pack.
14. **Spawn:** the teacher's pick (flag on the map), then next to tour stop 1, then the center; always on open dry ground. `spawnradius` is set to 0.
15. **Writers:**
   - **Bedrock:** LevelDB written directly (no Chunker needed); see the format notes below.
   - **Java:** Anvil region files (an "Advanced" option on the page).

Block states are written in **Java naming** (`st(name, props)`); `bedrockOf()` maps them to Bedrock names and states. **Any new block type must be added to `bedrockOf` if its Bedrock name or states differ**, then checked (below). Mappings already in place include:
- `bricks` → `brick_block`, `stone_bricks` → `stonebrick`, `dirt_path` → `grass_path`
- `oak_door` → `wooden_door` (direction: E0 S1 W2 N3), `oak_sign` → `standing_sign`
- slabs use `minecraft:vertical_half`, and `polished_andesite_slab` → `stone_block_slab3`
- `rail` → `rail_direction` (0 = north–south, 1 = east–west)
- `oak_fence` and `iron_bars` → no states

## Bedrock writer format notes (hard-won; don't "simplify")

**LevelDB SST:**
- raw-deflate blocks (compression type 4) of ~128 KB, restart interval 16, masked CRC32C;
- footer magic `57fb808b247547db`, empty metaindex, index entries keyed by each block's last key.

**Database files:** `MANIFEST-000002` holds a single FULL record (comparator, log number 4, next file 6, last sequence, new file 5 at level 0). Alongside it: `CURRENT`, an empty `000004.log`, and `000005.ldb`.

**Per chunk:**
- `0x2b` Data3D: 512 zero bytes, then 24 × (`0x03`, 512 zero bytes, int32 1, int32 1 for plains)
- `0x2c` = `0x28`
- `0x2f` subchunks, version 9: `[9][1][y][bits<<1]`, little-endian uint32 words, palette count, little-endian NBT `{name, states, version 18153472}`, XZY index order
- `0x31` sign block entities
- `0x3d` = `00`, `0x40` = `00 05`, `0x76` = `07`
- plus empty `digp`+x+z keys

**Other files:**
- Every chunk also gets `0x36` FinalizedState = 2 (done), so the game never decorates or regenerates our chunks. This matters because `level.dat` now uses `Generator` 1 (normal random land past the edge, seeded from the location; `opts.beyond: 'flat'` gives `Generator` 2).
- `level.dat` is built from an embedded template, patched by `patchBedrockLevel` (spawn, name, `spawnradius` 0).
- The behavior pack (`makeTourPack`) is written into **every** Bedrock world. It has the helicopter (`heli/on|fast|off|up|down|overview|home`; `heli/tick` teleports tagged players forward along their view each tick), plus NPC dialogue, `tick.json` setup and `tour/*` functions when there's a tour, and `water/*` when there's a drained copy.

**Verification history:** a South Haven world matched Chunker's own output block for block (148,622 subchunks). Chunker reads generated worlds back with no warnings. The owner has opened Chicago worlds in Minecraft Education and the towers render correctly.

## Current state (Dec 2026)

**Shipped:**
- terrain, rivers, Great Lakes depths;
- smooth roads with half slabs, plus lane lines;
- lidar building heights;
- city towers with setbacks and the sky-limit fit/cap choice;
- overpasses and elevated rail;
- opt-in measured shoreline bottom and Michigan inland lake depths;
- a water-level control (flood, lower or drain);
- teacher-chosen spawn, tour stops, an ETA display, a "Where it works best" box, the legal footer.

**Benchmarks (live, in a browser):** South Haven 2 km ≈ 90–100 s; Chicago Loop 1 km ≈ 100 s; Chicago 2 km ≈ 60 s when Overpass is responsive.

**Known limitations:**
- Diagonal rails don't connect (visual only).
- Building interiors are empty floors.
- Outside the US there are no FEMA footprints and no lidar, so building heights are estimates; Great Lakes bathymetry only covers the Great Lakes.
- 4 km is the maximum size, and cities are best at 1–2 km.
- Underground features (tunnels, subways, lower levels) are skipped.

**Open items, roughly in priority order:**
1. **3D preview on the page** after a build, so teachers can rotate and inspect it before downloading. `dev/viewer.js` is a starting point (isometric, painter's algorithm).
2. **In-game review of the Dec 2 city fixes** (L structure, platforms, stairs, crosswalks, two-sided signs, paving, façades). Ask John for screenshots.
3. **Station entrances at street level:** a recognizable entrance where the stairs reach the sidewalk (canopy, sign with the station name from `railway=station`).
4. **Roofs, next steps:** outer-corner stair shapes on hips, wings for turned (diagonal) houses, dormers. Check in game how the stairs and valleys read.
5. **`socratictech.org/townbuilder` still 404s.** The main site is hosted elsewhere; ask John where before acting.
6. Building whole cities in pieces (server-side or stitched); only if teachers ask for it.

## Gotchas

- **Never edit `index.html` directly.** It's overwritten by `build.py`. Also update `dev/` only when you intend to.
- **`elev` is mutated** by `generateWorld`; pass a copy (`Float32Array.from(elev)`) if you reuse it.
- **Node vs browser:** core must stay DOM-free. The worker gets core via `self.TownCore`; Node via `require('./src/core.js')`.
- **Page layout:** three steps (area → start point and tour → build). Every setting lives in the closed **More options** panel in step 3, with `STANDARD` defaults, a summary line (`updateMore`) and Reset to standard (`resetMore`). Keep new options there, and add them to `STANDARD`, `moreChanges` and `resetMore`.
- **New UI options:**
  - save them in `state` (localStorage key `tb_state`), send them in the worker message, and thread them into `generateWorld` opts;
  - **opt-in features default to off** (`=== true`), while the regular features default to on (`!== false`).
- **Changes to the ops store, the writers or block states:** run the smoke test and `check_world.py`. If you have Chunker (`chunker-cli`, Bedrock → `JAVA_1_20_5`), read the world back and check for unknown-block warnings.
- **Never commit secrets.** End commit messages with an attribution line if your tool adds one.
