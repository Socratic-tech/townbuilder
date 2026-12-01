# Town Builder for Minecraft Education

Turn any U.S. town into a Minecraft Education world built from real data, right in the browser:

- **Terrain** from USGS 3DEP 1 m lidar (1 block = 1 meter)
- **Rivers, lakes and Great Lakes depths** (NOAA bathymetry for Lakes Superior, Michigan, Huron, St. Clair, Erie, Ontario)
- **Cities:** skyscrapers at their measured heights (lidar, or OpenStreetMap 3D building parts), with setbacks and glass curtain walls. Towers taller than Minecraft's sky limit are either shortened to fit (only heights above 100 m are compressed, so their order is kept) or cut off, the teacher's choice
- **City streets:** lane counts and dashed lane lines, overpasses and viaducts that clear the roads and rails beneath them, railways and elevated lines (like Chicago's L) with real rails, tunnels and lower levels left out
- **Opt-in: measured shoreline lake bottom** from USACE/NOAA topobathy lidar (1 m detail, about 1 km offshore; newest survey wins)
- **Opt-in: Michigan inland lake depths** from Michigan DNR Inland Lake Contours (State of Michigan open data)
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

## Development
`index.html` is generated: edit `src/core.js` (world generator) and `src/index.src.html` (page), then run `python3 build.py`.

Data: USGS 3DEP (elevation and lidar point clouds via the Entwine/AWS public dataset, decoded with laz-perf), AWS Terrain Tiles (backup elevation), NOAA NCEI Great Lakes Bathymetry, USACE NCMP / NOAA topobathy lidar (NOAA Digital Coast, Entwine on AWS), Michigan DNR Inland Lake Contours, © OpenStreetMap contributors (ODbL), FEMA/ORNL USA Structures, MRLC NLCD Tree Canopy.

## Legal
NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
Minecraft and Minecraft Education are trademarks of Microsoft Corporation and are owned solely by Microsoft and Mojang; all rights to them belong to their owners. Town Builder is an independent, free educational tool provided as-is, without warranty. Map and elevation data belong to their providers and are used under their respective licenses (OpenStreetMap data © OpenStreetMap contributors, ODbL).
