# Town Builder for Minecraft Education

Turn any U.S. town into a Minecraft Education world built from real data, right in the browser:

- **Terrain** from USGS 3DEP 1 m lidar (1 block = 1 meter)
- **Rivers, lakes and Great Lakes depths** (NOAA bathymetry for Lakes Superior, Michigan, Huron, St. Clair, Erie, Ontario)
- **Roads, sidewalks, bridges, docks, parking** from OpenStreetMap
- **Buildings** from FEMA USA Structures + OpenStreetMap (estimated heights, windows, doors, roofs)
- **Trees** from the NLCD tree canopy layer
- **Street-name signs** at intersections
- **Guided tour**: teachers place stops on a map and write what each NPC guide says

Live at **https://socratictech.org/townbuilder/**

## How it works
1. Choose an area (1–4 km square), pick features, optionally add tour stops.
2. **Build world** downloads the data and generates a Java Edition world on your computer, then downloads it as a .zip.
3. Convert the .zip to Bedrock (.mcworld) with the free [Chunker](https://www.chunker.app/) app.
4. Drop the .mcworld back on the page to add the tour guides and classroom settings (coordinates on, no mobs, always day).

Everything runs in the browser; nothing is uploaded anywhere.

## Development
`index.html` is generated: edit `src/core.js` (world generator) and `src/index.src.html` (page), then run `python3 build.py`.

Data: USGS 3DEP, NOAA NCEI Great Lakes Bathymetry, © OpenStreetMap contributors (ODbL), FEMA/ORNL USA Structures, MRLC NLCD Tree Canopy.
