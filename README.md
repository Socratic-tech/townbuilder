# Town Builder for Minecraft Education

Turn any U.S. town into a Minecraft Education world built from real data, right in the browser:

- **Terrain** from USGS 3DEP 1 m lidar (1 block = 1 meter)
- **Rivers, lakes and Great Lakes depths** (NOAA bathymetry for Lakes Superior, Michigan, Huron, St. Clair, Erie, Ontario)
- **Cities:** skyscrapers at their measured heights (lidar, or OpenStreetMap 3D building parts), with setbacks, storefront ground floors and varied window styles; OpenStreetMap building colors and materials are used where mapped. Towers taller than Minecraft's sky limit are either shortened to fit (only heights above 100 m are compressed, so their order is kept) or cut off, the teacher's choice
- **Landmarks built properly:** open-air stadiums get their stands from lidar with the field open to the sky (domes keep their roof); sports fields get painted lines (football yard lines, soccer markings, hard courts, running tracks); airports get runways with edge lines, threshold stripes, centerline dashes and runway numbers, plus taxiways and aprons; mapped landmarks get their official height and floors from Wikidata when OpenStreetMap lacks them
- **Real roof colors** sampled from USDA aerial photos (NAIP), unless OpenStreetMap records the roof color
- **City streets:** crosswalks at intersections, two-sided street signs on posts, paved plazas and downtown lots, lane counts and dashed lane lines, overpasses and viaducts that clear the roads and rails beneath them, railways and elevated lines (like Chicago's L) as open steel structures with real rails, station platforms and stairs, tunnels and lower levels left out
- **Drain the water in the game (optional, under More options):** a drained copy of the town is written 50,000 blocks away, where students won't wander into it. A Water switch guide at the start point (or `/function water/toggle`, or `/function water/toggle_all` for the whole class) moves students to the same spot in the other copy, so every lake and river empties to show the shape of the land, then comes back. Slow falling keeps anyone over water safe
- **Past the edge:** ordinary random Minecraft land continues beyond the built area (or flat land, if the teacher prefers)
- **Helicopter for quick inspection:** `/function heli/on` flies you forward wherever you look (look down to descend, up to climb); `heli/fast`, `heli/off` (hover), `heli/up`, `heli/overview` (a high view of the whole build) and `heli/home`
- **Starting water level:** raise or lower every lake and river up to 5 m before building, to show a flood or a drought; flooded streets and buildings stay in place underwater
- **Opt-in: measured shoreline lake bottom** from USACE/NOAA topobathy lidar (1 m detail, about 1 km offshore; newest survey wins)
- **Michigan inland lake depths (standard in Michigan):** Michigan DNR lake contour maps and each lake's recorded deepest point, shaped into smooth natural bowls
- **Roads, sidewalks, bridges, docks, parking** from OpenStreetMap
- **Buildings** from FEMA USA Structures + OpenStreetMap, with **heights and roof pitch measured from USGS 3DEP lidar point clouds** (falls back to an estimate where no survey exists)
- **Trees** from the NLCD tree canopy layer
- **Street-name signs** at intersections
- **Guided tour**: teachers place stops on a map and write what each NPC guide says

Live at **https://socratictech.org/townbuilder/**

## How it works
1. Choose an area (1–4 km square), pick features, optionally add tour stops.
2. **Build world** downloads the data and writes a Minecraft Education / Bedrock `.mcworld` directly in the browser (LevelDB, Bedrock 1.21 block format), with the tour guides and classroom settings (coordinates on, no mobs, always day) built in.
3. Double-click the `.mcworld` to open it. A Java Edition `.zip` is available under *Advanced*.

Everything runs in the browser; nothing is uploaded anywhere.

## Where it works best

**Great for:** towns, neighborhoods and downtowns in the United States, 1 to 2 km across; places well mapped on OpenStreetMap; lakeshores and riverfronts, especially on the Great Lakes; a city's downtown, built one district at a time.

**Expect less:** outside the US (terrain and streets work, but building heights are estimates and lake depths are missing); a whole city at once (4 km maximum, slow on school laptops); exact replicas (buildings are simplified shapes with empty floors); skyscrapers over about 250 m (shortened or cut off to fit Minecraft); anything underground (tunnels, subways, basements); very tall mountains (squeezed to fit Minecraft's height limit); brand-new construction not yet in the map and government data.

## Development
`index.html` is generated: edit `src/core.js` (world generator) and `src/index.src.html` (page), then run `python3 build.py`.

Data: USGS 3DEP (elevation and lidar point clouds via the Entwine/AWS public dataset, decoded with laz-perf), AWS Terrain Tiles (backup elevation), NOAA NCEI Great Lakes Bathymetry, USDA NAIP aerial photos (USGS The National Map), Wikidata, USACE NCMP / NOAA topobathy lidar (NOAA Digital Coast, Entwine on AWS), Michigan DNR Inland Lake Contours, © OpenStreetMap contributors (ODbL), FEMA/ORNL USA Structures, MRLC NLCD Tree Canopy.


Roof shapes (reading `roof:shape`, the lidar roof classifier, stair roofs and the roof-block substitutions) are adapted from [Arnis](https://github.com/louis-e/arnis) by Louis Erbkamm, Apache License 2.0.

For coding agents and contributors, see `AGENTS.md`: architecture, data sources, the Bedrock format notes, and how to test. `node tools/smoke.js` runs an offline smoke test, and `python3 tools/bedrock/check_world.py <world>` checks a Bedrock world's database.

## Legal
NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
Minecraft and Minecraft Education are trademarks of Microsoft Corporation and are owned solely by Microsoft and Mojang; all rights to them belong to their owners. Town Builder is an independent, free educational tool provided as-is, without warranty. Map and elevation data belong to their providers and are used under their respective licenses (OpenStreetMap data © OpenStreetMap contributors, ODbL).
