# Great Tit Simulator (`/game`)

A browser-based 3D flight game: you are a great tit living in the birdhouse on the Gesellschaftsstrasse 6 facade in Bern.
The page is deliberately **not in the header** (like "For Nerds"): the navbar only lists "Game" while you are on `/game`, so only people who know the URL find it.
It runs on desktop (keyboard + mouse, pointer lock) and on phones / tablets (touch buttons and a floating stick; see "Touch controls").
Leave the box, find caterpillars and insects, catch them, fly home and deliver them through the 30 mm entrance hole; worms are eaten on the spot and give a
burst of turbo. Sing three times within 20 m of the office next to the box and the colleague inside opens the window. Trains (three-car FLIRT
units) drive on the railway lines around the station and over the Lorraine viaduct.

The world is a stylised "tiny city" (flat colours, procedural facades, lit windows at night) whose **geometry comes from open data**:
terrain, building shapes, trees and bridges are real, the surface look is generated.

## Architecture

| Part | Where | Role |
|---|---|---|
| Dioxus shell | `src/views/game.rs` | Route `/game`, start/pause overlay, settings, key rebinding, error state, dispose on navigation |
| Game engine | `game-src/src/*.js` | Three.js engine: city, physics, bird, birdhouse, food, audio, HUD, editor |
| Engine bundle | `assets/game/bird_game.js` | esbuild output (`window.BirdGame`). Committed, so the Rust build needs no Node |
| City pack | `assets/game/city/city.json` + `city.bin.gz` | Pre-built geometry / height fields / vector data (about 4 MB + 24 MB, inflated in the browser with `DecompressionStream`), generated from open data by `game-src/tools/build-city.mjs`. Committed (the raw `city.bin` is git-ignored) |
| Birdhouse config | `assets/game/birdhouse_config.json` | Location, facade, size, entrance. Embedded with `include_str!` |

Per-frame state never goes through Dioxus signals. The interface is `BirdGame.mount / start / pause / toggleCamera / setSettings / getSettings /
resetKeys / setDevMode / dispose`; events (`ready`, `resumed`, `paused`, `settings`, `stats`, `warning`, `error`) flow back through `document::eval`.
Leaving the page calls `dispose()` (render loop, listeners, WebGL, audio, HUD).

## Where the data comes from (`game-src/tools/`)

`node tools/build-city.mjs` (1.5-4 minutes; downloads are cached in `game-src/.cache/`, the first run fetches about 400 MB) builds everything around the birdhouse:

| Layer | Source | How it is used |
|---|---|---|
| Terrain, detailed | swissALTI3D 2 m DTM (swisstopo STAC) | 2 m height field over 2.6 km x 2.6 km, chunked with distance LOD and skirts |
| Terrain, far | swissALTI3D, resampled to 16 m | ring out to 4 km: the Aare valley sides, Gurten, Bremgartenwald. Coloured from OSM land cover (forest, fields, urban, water) |
| Water | OSM water polygons + the terrain itself | the DTM stores rivers as a flat *water surface*: the polygons are rasterised, cells clearly above the level are dropped, the level is estimated per 64 m block (the 35 % quantile of the block's interior cells; a cell is wet when it lies within 1.5 m of the level of its own or a neighbouring block, so a body that falls several metres - the Aare from the Marzili past the Matte weir - keeps every stretch; a single level per body used to drop the Marzili reach, 2.5 m above the body's median, as a brown dry bed) and smoothed along the river, and a river bed is carved below it. The game draws a surface mesh whose shoreline comes from the water depth, with foam in the shallows and ripples along the flow |
| Buildings | swissBUILDINGS3D 3D Tiles (b3dm/Draco), all levels | exact roof and wall geometry within about 1 km; per-building ids, eave heights, wall segments; exact duplicate triangles removed |
| Trees | swissSURFACE3D LiDAR surface model minus terrain = canopy model | every tree: position, height, crown radius (local maxima + non-maximum suppression); OSM `natural=tree` adds species / leaf type and trees the LiDAR missed |
| Streets | OSM highways, rails, areas, building footprints | **real geometry**, see below |
| Bridges | OSM bridge ways + LiDAR deck heights | see below |
| Props | OSM lamps, benches, fountains, walls, hedges | instanced meshes; extra lamps along streets |
| Near field (140 m x 140 m around the box) | swissSURFACE3D **classified point cloud** (LiDAR flight of 17 March 2023, leaf-off) + OSM parking / service ways | `tools/stage-nearfield.mjs` -> `src/data/nearfield.json` (bundled): single trees, hedges and shrubs, parked cars and vans, the bike shelter, fences, the yard's north-east edge; see "The yard and garden" |
| Grosse Schanze (the park terrace in front of the ExWi and the University main building) | the same point cloud + OSM park layout | `tools/stage-schanze.mjs` -> `src/data/schanze.json` (bundled, 59 kB): the terrace outline and level, its parapets, lawn / paths / plaza / playground / basin, raised features, benches, the Haller monument, trees; see "Grosse Schanze" |

The vertical datum is calibrated automatically on the **roofs**: the median offset between the highest vertex of each building mesh and its documented roof height (`DACH_MAX`; k = -589.06 m, the spread is a few cm).
An earlier version calibrated on the lowest wall vertex against `GELAENDEPUNKT`, but swissBUILDINGS3D extrudes its walls about 3.4 m below the ground (median), so that put the whole terrain 3.4 m too low under every building;
`stage-pack.mjs` now also cuts the facade off at the drawn ground (the part below is only a skirt, not a facade with windows).

### Streets (`stage-streets.mjs`)

1. Polygon booleans (Clipper) turn the OSM data into one planar partition: carriageways (buffered centre lines by their real width), **sidewalks** (the strip beside the road up to the facade, from `sidewalk=*` tags or building proximity, minus the building footprints), footpaths / cycleways / steps / plazas / parking, rail ballast, and the land cover (parks, gardens, forest, grass, pitches ...).
2. A smooth *street height field* is derived from the terrain under every paved polygon (masked low-pass). The terrain is carved to it, so streets are smooth and join at junctions; sidewalks are 13 cm higher (kerb), which is also what the bird collides with.
3. Every polygon is cut along an 8 m grid, triangulated (earcut), draped on the height field and vertex-coloured. Kerb faces, dashed centre lines, zebra crossings and rails are added as thin geometry. About 360 000 triangles in 144 cells.

### Bridges (`stage-bridges.mjs`, `bridges.js`)

Ways tagged `bridge=*` are classified against the LiDAR surface model: real structures stay bridges, culverts and walls become ordinary ground roads, tiny elevated bits are dropped.
The deck follows the **measured LiDAR deck** (lower envelope across the carriageway, spikes removed, Gaussian-smoothed, grade-limited: 10 % road, 3 % rail). Only the ends that
are not joined to another bridge way are pinned to the street height (smoothstep taper); where ways meet, the profiles are blended so the deck stays continuous. Parallel rail ways
become one wide deck with several tracks (the Lorraine viaduct carries four), trams that run in a road deck follow that deck.
`bridges.js` draws ballast and rails, the road surface with pavements, kerbs and centre line, parapets and fascia. Over water the structure is **one arch from bank to bank**
(no piers in the river): a stone-faced closed-spandrel arch with a voussoir ring for roads, an open concrete rib with slender columns for the long rail viaduct. On land
it adds closed arches or piers (two legs and a cross beam when tall) and abutments. The rail viaduct is level with the station yard (about 540 m a.s.l.). The Lorrainebruecke
is a single arch (about 82 m span; no piers in the Aare), as built. The Kornhausbruecke is a steel bridge in reality but gets the generic arch.

### Landmark buildings (`landmarks.mjs`, `facade.js`)

Five buildings have their own facade style (shader kinds 10-14) because their appearance is documented: the stone, slate and window layout come from the Bauinventar of the
city of Bern (inventory sheets with photographs and descriptions) and from photographs of the buildings (two of them from the owner's own photographs in `docs/images/`):

| Building | Source | Style |
|---|---|---|
| University main building, Hochschulstrasse 4 (EGID 2243571) | Bauinventar Bern, 1900-03, Hodler & Joos | rusticated ground floor, pilasters, red-framed windows, balustrade panels, slate mansard with dormers |
| Hochschulstrasse 6 (EGID 1232152) | Bauinventar Bern, 1876/77 | banded sandstone ground floor, plastered upper floors, window hoods (triangular / straight), lisenes, mansard with dormers |
| Exact Sciences "ExWi", Sidlerstrasse 5 (EGID 1232153) | the owner's photographs `exwi_northside/south/west_side.JPG`; University of Bern architecture page; Bauinventar Bern. Core building Hans and Gret Reinhard 1959-63, wrapped by the "Kragenbau" 1972-74 | board-formed pale concrete (panel joints, tie holes), closed end piers (about 1.4 m at the right end, 4.4 m at the left end of the north front), ribbon storeys of 1.5 m two-light windows with white frames and silver venetian blinds over a thin blue-grey sill strip, pale slab edges, glazed ground floor under a projecting slab, concrete plinth (the building is built into the slope) |
| Gesellschaftsstrasse 6 (no EGID in the 3D model; found as the building nearest to the map pin) | the owner's photographs `G6_*.JPG`, `g6_*.JPG`; swisstopo model (15.04 m flat roof) | dark exposed-aggregate concrete, four storeys (lower-ground row + three ribbon rows), tall panes in an aluminium ribbon (pitch 1.05 m), a wide post after every third pane (one office = three panes), sills with shadow, some blinds lowered, metal coping; plain end walls with joints and one window column |
| Railway station / Postparc, Bahnhofplatz 10 | photographs, facade by Atelier 5 (2003) | glazed curtain wall over a columned shop-front storey |

The table in `tools/landmarks.mjs` matches buildings by EGID (or by an address point when the 3D model has no EGID); `stage-pack.mjs` stores the style, bay width and the height of the
plinth, `world.js` passes them to the shader. **Gesellschaftsstrasse 2 and Alpeneggstrasse 1 are not landmarks**: no inventory sheet or usable photograph
was found, so they keep the generic facade (real swisstopo geometry, procedural windows) instead of an invented design.

The wall colours of all other buildings are still a palette per building, not measured. The owner's photographs are used as reference only; none of them is shipped.

**Gesellschaftsstrasse 6 and the ExWi are real 3D models** (`landmarks3d.js`), not shader facades: for these two the pack's walls are not drawn and the module builds the
exterior from geometry - recessed windows with aluminium frames, glass, blinds, posts and sills between the concrete bands, copings, downpipes, entrances with steps,
handrails and canopies, and what stands on the roofs. Every part that sticks out of a wall (sills, copings, kerbs, posts, canopies, steps) is also a collision solid, so the bird
and the camera meet exactly what is drawn.
- **G6** is built on the pack's wall planes (its footprint and heights are swisstopo's): four storeys of tall panes in the 1.0545 m ribbon (`g6.js`), the office opening on the NE top row,
  16 cm deep end walls with joints and one window column, the side entrance on the NW end (door, side window, landing, cantilevered canopy, stair walls), the light well with its railing,
  and on the roof the plant / louvre box (3.2 x 3.2 x 2.1 m) with the antenna mast (three panel antennas and a whip).
- **ExWi** is built from plan coordinates measured against the photographs (the pack's ExWi mesh is dropped):
  ribbon storeys of two-light windows with white frames, silver blinds and the blue-grey sill strip on a board-formed concrete front, closed end piers, the glazed south-east ground floor
  under its slab, the low wing and the link with green roofs and skylight domes, the gravel bed along the north front, and the **north entrance**: recessed double doors with side lights and a
  fanlight, the yellow "EX WI" sign, the beige panel with the number 5 and the intercom, a landing with five steps across the whole width and stainless handrails at both sides, a planter wall,
  a thin canopy on two slim posts and the glass wind screen with bird stickers; in the forecourt the low oval concrete planters. On the roof: the free-standing guardrail with curved braces,
  the terrace at the west corner screened with brushwood mats, a louvred plant box, the big white 3 m dish near the south corner on its steel frame, a second white dish, a black dish,
  a small dish on the terrace and a small mast with rod antennas.
  **The set-back top storey** (`exAttic`) is measured in the LiDAR surface model (`exroof` scan: the raised area is about 3.4 m above the roof deck, p50): a smaller storey in the
  centre of the roof, set back from all four parapets - a north strip (3.4 m high), the main block (2.75 m), a taller south-east block (3.75 m), a raised middle part and a low annex -
  with ribbon windows, copings and gravel roofs, two glazed lantern ridges, a louvred plant room and vents. Its outline and heights are measured; the facade style is an assumption (no photograph shows it).
- Roof feature **positions** come from the LiDAR surface model (`tools/roofscan.mjs`: swissSURFACE3D over each roof, blobs that rise above it): the G6 roof box, the big ExWi dish near
  the south corner, the second dish on the south-west side. The G6 antenna mast is too thin for the LiDAR; it is put on the roof box, the only structure on that roof. Sizes and the rest
  come from the photographs (estimates good to some decimetres).

## Collision and camera

- `World.solids` holds the collision meshes of the city pack (with a BVH) and the landmark solids; `pushOut` / `guardWallCrossing` keep the bird out of walls, `raycast` serves the
  layers terrain / buildings / trees / vegetation. The office window opening is cut out of the G6 solid (`_inCarve`), so rays pass through the open pane.
- Landing: flight rays see the 2 m height grid; the landing point is then moved to the ground as drawn (`World.groundHit`). Where a street or path is drawn up to 1.6 m above the
  grid (embankments, ramps), a bird coming down from above lands on it instead of under it. The landed bird first looks for buildings / vegetation / branches under it, then for the
  drawn ground (highest point under head, tail and both sides, lift limited to 6 cm), so low steps and kerbs that stand on the drawn ground are not hidden by the grid.
- Third-person camera (`game.js _clearCamera`): it keeps out of everything **drawn**, not only the collision solids. `World.cameraRay` (sight ray, both faces) and
  `World.cameraClearance` (distance to the nearest surface) query the city solids and terrain, every mesh of the near field (cars with mirrors and bumpers, hedges, the shelter, fences),
  the Grosse Schanze, the office (walls, window frames, furniture), the modelled G6 / ExWi (window recesses and ledges stand in front of the pack's walls), the birdhouse, tree trunks and
  branches (6 cm and thicker), the cars' drawn extent down to the ground (so the camera cannot look up into an underside) and the trains. The sight ray from the bird shortens the
  camera to 4.5 cm in front of whatever is in the way; in a corner or a slot it is then pulled in along the sight line until it keeps 4.5 cm (the near plane is 1 cm; its corners reach
  1.8 cm) - or, when the bird itself sits closer than that to something drawn, as much as the bird has; if no spot on the line is clear (the bird hugs a window ledge) it steps away
  from the nearest surface. It never goes below the drawn ground.
- The near field adds one collision mesh: car bodies (boxes down into the ground, so the standing probe cannot catch an underside), the shelter roof and mesh walls, and for every hedge
  blob an upright octagonal prism (vertical walls a walking bird cannot slip through, a flat top a little under the crown to perch on). `NearField.insideSolid` knows these volumes
  exactly; the player undoes a frame that ends inside one (a squeeze into the corner between two overlapping prisms), like `guardWallCrossing` does for walls.
- Tests (headless, stepped physics): 150 random flights at buildings ended inside one 0 times (seed 4, counting hedges, cars, the fence and the terrace as well); seeds 7 and 11 flag 1
  each: in both the test's inside check (ray parity) is fooled by the pack model (a doubled wall of building 1897; the roof overhang of building 1870 over a bird that cleared the yard
  fence), the bird is not in a wall. 60 camera trials (6 760 frames, flying at walls, hovering and turning, turning on the ground) put the camera closer than 1.6 cm to a solid (the near
  plane would clip) or put a building between it and the bird 0 times. A second camera test places the bird close to cars, car windows, hedges, inside the office, at the yard rail, on
  the Schanze benches, at facades, on branches and at the box (about 270 spots per seed, random look directions, 12 frames each) and measures the camera against **every drawn mesh**
  (closest point, and an inside check with 14 rays): seeds 11 and 29 give 0 cases closer than 1.2 cm; the inside check flags one spot beside a car (seed 11), where the
  rendered view is clean (the car meshes are open underneath, which fools the ray count). The previous camera, seed 11: 4 cases - a hedge, the yard rail, a car, a G6 window recess.
- **Landing** (`player.js _autoFlare`, `_touchDown`): a bird that coasts (no wingbeats) and sinks looks ahead along its glide path for the braking distance of a flare (decelerating at
  13 m/s²). Where that path meets walkable ground (terrain and the drawn streets / paths, roofs, car roofs and hedge tops, the terrace) it starts a landing that keeps the incoming velocity and
  brakes to a stop exactly there (cubic Hermite curve, end velocity 0; pitch up for the flare); it never slides on along the ground. Branches are not auto-landed on (perch with E), nor water,
  nor the box entrance (it has its own approach assist). Space during the flare flies on. Wingbeats (Space, turbo) skim the ground instead of landing; a bird that hits the ground without a
  flare (fast, or a sudden slope) skids at most a short braked distance (stopped by walls) and stands. Keys held while touching down are ignored until released, so a held W does not hop on.
  Test: 80 random unflapped glides (1-5 m high, 3-11 m/s) all land, none below the ground or inside a solid; median slide after the first contact 16 cm, worst 1.2 m (fast, shallow).

## The yard and garden around the birdhouse (`nearfield.js`, `tools/stage-nearfield.mjs`)

Within 70 m of the box the generic layers are replaced by what the **classified swissSURFACE3D point cloud** shows (about 290 000 returns; the flight was on 17 March 2023, before the
leaves came out). `node tools/stage-nearfield.mjs [--report]` reads the two 1 km LAS tiles (streamed out of the zip, cached in `.cache/`, `tools/lidar.mjs`) and writes
`src/data/nearfield.json` (41 kB, bundled into `bird_game.js`; the city pack is not touched):

- **Ground**: the mean ground return per 0.5 m cell (class 2), gaps filled by diffusion; every other return gets its height above it.
- **Trees** (class 3): the vegetation canopy at 0.5 m, smoothed, seeds by height-dependent non-maximum suppression, a priority flood (watershed) from the seeds grows each crown. Per
  crown: position, height (99.5 % of its returns), crown ellipse (principal axes of its cells, area kept), crown base, and from the leaf-off returns: *evergreen* when the pulses hardly reach
  the ground through it (or the crown is pointed and still dense), *columnar* when it is tall and narrow without a pointed top - the Lombardy poplars along the yard, up to 31 m (the tall
  tree outside the office window is one; the old canopy-model tree there was drawn as a conifer). 178 trees, 8 evergreen, 35 columnar. They replace the pack's trees inside the square.
- **Hedges and shrubs**: vegetation 0.35-5.5 m high outside the crowns and off the roofs, packed tallest-first with rounded blobs whose size follows the local height (952 blobs).
  Drawn as lumpy low-poly blobs; collision is an octagonal prism per blob (a bird can sit on a hedge, not walk into it). The worms of the open grass are not placed under a
  hedge or a car; the bush worms (below) are placed under the rim of a shrub on purpose.
- **Vehicles** (class 1, 0.3-4.2 m above ground): connected components, oriented boxes; cars (3.2-5.8 x 1.3-2.4 m, up to 2.1 m high) and vans (to 7.6 m, 2.1-3.3 m high) on level
  ground. Cars parked tight in a row come out as one blob: it is cut where the returns thin out (else at the usual 2.6 m / 5.2 m pitch) and the row takes the axis of its best-measured car.
  34 vehicles, among them the white van in the yard and the row at its north-west end. Drawn as low-poly cars / vans in common colours; solid, with landable roofs.
- **Bike shelter**: a dense roof on posts about 2.6 m high, 6.7 x 4.8 m, north-west of the yard (the one in the photographs): posts, sloping roof, wire-mesh walls, stands and bikes.
- **Fences**: thin long components away from buildings and not stepping down a ramp (railings at building bases belong to the building models, e.g. the G6 light well).
- **The yard** (photographs `G6_Northeast`, `G6_view_in_west_dir`): the OSM service way along the north-east wall of G6 as a 3.6 m drive of concrete pavers (its paved width is
  measured in the ground returns: between the light-well railing and the parking strip), the OSM parking strip beside it in grass pavers with yellow bay lines at the angle the measured
  cars stand at (about 45 degrees to the drive), the small parking areas at its north-west end. The surfaces are drawn patterns (pavers, grass-paver grid, wire mesh), not photographs,
  laid over the street layer.
- **The yard's north-east edge** (the hedge in front of the parking strip): the stage fits the line through the outer corners of the OSM parking polygons (d = -6.73 m - 0.006 u in the
  yard's axes) and measures the point cloud in 1 m stations along it: shrub returns 0.3-5.5 m high from 0.3 to 5 m beyond the edge (count, 90 % height, depth) and the ground drop (the ramp
  down at the south-east end). Drawn along it: a steel W-beam guardrail with posts every 2 m (its height follows the ground averaged over 4 m; solid, landable), a 1.75 m chain-link fence
  0.45 m beyond the edge with posts, top rail and small no-parking signs facing the lot (the mesh is a solid; where the bank already falls away beyond the edge the fence keeps its top
  1.75 m above the lot and its mesh reaches down to the ground), a bed of soil and leaf litter beyond it, and the **shrub belt**: one or two rows of dark evergreen blobs per station as
  deep and as high as measured (80 % of the 90 % height, 1.2-3.9 m; on the ramp only a 1.6 m planter strip). The guardrail, the fence and the signs are taken from the photographs; their
  exact heights are estimates.
- **Cars** (`cars.js`): every measured car and van is a lofted body built from its measured length, width and height: the type follows the size (hatchback, saloon, estate, SUV, van),
  the profile has bonnet, windscreen, roof, rear window and wheel arches, the plan is rounded; a greenhouse ring of side glass, black seals and pillars, rims with five spokes, tyres,
  bumpers, grille, number plates, head / tail lights, indicators and mirrors; vans get panel seams and a step. All cars share six merged materials (paint, glass, trim, dark, metal,
  lights). Colours and models are not measured (common car colours).
- **Worms in the bushes**: besides the worms on open grass, 3-6 (with the food density setting) are always in the hedges and shrubs within 45 m of the box on its NE side: under a
  blob's crown, just inside its rim (where the ground is level and nothing solid stands), so the bird can hop in under the edge and catch them. Caught ones are replaced elsewhere.

## Grosse Schanze (`schanze.js`, `tools/stage-schanze.mjs`)

The park terrace south-west of the ExWi, between the University main building and the station, is largely the **roof of the station**: the pack draws it as a flat roof of a
swissBUILDINGS3D building with its street layer far below at track level, so the lawn and the paths were missing. `node tools/stage-schanze.mjs [--debug]` measures the terrace in the
point cloud (the LiDAR classifies the roof lawn as *building*) and writes `src/data/schanze.json`:

- **Outline and level**: building / ground returns in the terrace's height band, closed, flooded from the lawn, the ExWi footprint cut out, holes filled (about 14 600 m²; 0.5 m cells),
  and a level grid (2 m, 30 % quantile, smoothed). The pack's roof lies 0.8 m (lawn) to 1.3 m (in front of the ExWi) above the measured surface in places; the park is drawn on whichever is
  higher, and where it meets the natural ground of the old bastion (the north-west half of the lawn) it keeps that height for 1.5 m and ramps down over 2.5 m, so no roof edge shows.
- **Parapets**: where the terrace edge drops more than 3 m (to the tracks, the Schanzenstrasse, the courtyards), the boundary is chained into walls (5 lines, 437 m along the main edge);
  their height is the measured rim above the level (0.6-1.5 m, else 1.0 m), with a coping to perch on.
- **Layout**: OSM grass, paths, steps, the plaza, the playground and the basin clipped to the outline as a planar partition (each spot belongs to one layer). OSM draws the paved square
  at the south-west end as lawn; the orthophoto shows paving, so the lawn is cut off there.
- **Raised features**: six oval structures on the ExWi terrace measured in the returns (8-13 m x 2.5-4.6 m, 0.3-0.8 m high; drawn as concrete rims with glass tops - skylights or
  planters, their use is not in the data) and 50 bench-sized objects (1.6-5.5 m long, 0.4-1 m high; drawn as backless slatted benches). OSM has no benches on the terrace.
- The **Haller monument** (position and height from the returns; a stepped granite pedestal and a generic bronze figure, not a likeness) and the **33 trees** of the terrace measured as in the
  near field (crowns split by the watershed are merged).

At run time the layers are one ground mesh (with a BVH) that `World.groundHit` / `surfaceY` (through `World.overlayY`) and `World.placeTop` use, so landing, standing, worms and the camera
see the park; the walls, ovals, benches and the monument are solids. Where the terrace reaches past the pack's roof over open air (thin bands by the ExWi courtyards, about 2 %) it has a
0.4 m underside, so it reads as a slab from below and blocks a bird coming up. Cost: about 44 000 triangles, 1.1 s to build. Test: on the lawn, the ExWi terrace and the square the bird
lands and stands 5 cm above the drawn surface; 60 random glides over the terrace: 59 land (one glided off over a parapet), none below the surface; worms placed on the lawn lie on it.

## Look (`facade.js`, `terrain.js`, `streets.js`, `water.js`, `treefield.js`, `bridges.js`, `props.js`)

- **Roof colours are measured.** `tools/stage-ortho.mjs` downloads the swisstopo SWISSIMAGE orthophoto (WMS, 0.5 m per pixel, cached), rasterises every building's roof triangles onto it and reduces the pixels to one robust colour per building (luminance-trimmed, trees over the roof removed unless the roof is green). The colour is stored in the pack (`meta[i].roof`, one sRGB triple per building; no image data is kept) and used by the roof shader instead of the random palette (tile red, slate grey, gravel / bitumen grey on flat roofs, green roofs). Landmarks with documented slate keep their own colour.
  Wall colours are **not** measured: no open source shows facades, so the plaster colour is a per-building pick from a palette typical for Bern (sandstone, cream, ochre, salmon, grey-green molasse). Google Maps / Street View imagery cannot be used for this: its terms forbid extracting or storing the imagery or derived data, Street View needs an API key, and the 3D tiles are licensed against extraction.
- **Facades** are generated per building from the baked wall data (wall length, height above ground, eave height). Windows are fitted to the *real wall length* (bay count = length / ~2.5 m) and to the *real number of storeys* (eave height / 3.1 m), with plaster colour, rectangular / arched / ribbon / shop windows, shutters, sills, hoods, string courses, cornice, plinth, quoins and per-building roof colour (terracotta, brown, slate, gravel). Roof planes are flat shaded from the exact face normal. Windows glow at night. The positions are plausible, **not** the real windows (not in the data).
- **Landmark facades** (see above) replace the generic windows for the documented buildings; G6 and ExWi are full 3D models.
- **Trees** are instanced procedural trees, three levels of detail. Deciduous trees are bare in winter and leafy in summer (setting "Trees"; default by date), conifers are
  tiers of needle "skirts" in three kinds (by variant): **Norway spruce** (11 drooping tiers almost to the ground), **silver fir** (9 flatter, more level tiers, darker) and **Scots pine**
  (a long bare trunk, orange above the lower third, branches out to a flat-topped crown of needle clouds). A tier is a star-shaped cone whose branch tips hang below the notches
  between them; at full detail each branch is a raised ridge (rising from the trunk, drooping to its tip) with a valley to the next, the tips lighter (fresh growth), the notches dark.
  Every tier is closed underneath by a darker shallow cone, so a conifer is solid seen from below (where the bird often is); the pine's clouds bulge down instead. Mid / far detail
  drop the ridges and most tiers (about 650 / 170 / 40 triangles; 488 conifers in the pack). Columnar trees (the Lombardy poplars along the yard) have a leader with short branches climbing steeply along it. In the near field every tree has its measured crown ellipse
  (non-uniform scale and turn of the prototype). Trunks and branches are solid and landable (E near a branch); leaves are not solid and sway.
- **Night**: sun below the horizon -> cool moonlight, lit windows, glowing lamp posts.

### Ground height: one surface for terrain, grass, streets, worms, feet and camera

The terrain mesh, the grass / park / street layers and the physics must agree to the millimetre, otherwise a landed bird sinks in or hovers and worms disappear below the turf.
- The terrain mesh is drawn 4 cm below the 2 m height grid (`hf`), with the ground under paved nodes dropped further so streets do not poke through. Its cells are split along the b-c diagonal.
- `stage-streets.mjs` triangulates grass, park and street polygons adaptively: tiles of up to 8 m are used only where the terrain is flat to a distance-dependent tolerance (3 cm near the birdhouse, 30 cm far away), otherwise they are cut down to single 2 m cells, which are cut **along the terrain mesh's own diagonal**. All sampling uses the same triangle split, not bilinear interpolation. (Street triangles: 363k -> 529k.)
- The build bakes the top surface above every grid node (`surfOff`, one byte per node, in 5 mm steps). `Terrain.heightAt` returns it; `Terrain.meshAt` returns the terrain mesh exactly as drawn.
- Exact queries (`World.groundHit`, `World.surfaceY`, `Streets.groundY`) raycast the real street / grass meshes with a BVH. They are used for worms (`food.js`: placed 1.5 mm above the drawn surface, tilted to its normal, rejected on steep ground), for the landing target and the landed bird's feet (highest ground under head, tail and both sides), for the flight floor and for the third-person camera floor.
- Measured on random points within 120 m: grass surface vs `heightAt` p90 +1.6 cm (3 % above 5 cm; the rest are kerb edges and plazas on the 2 m grid), parks p90 +0.9 cm; 76 worms: 74 lie 0.7-0.9 mm above the drawn surface, none is buried; a landed bird (60 trials) clips at most 2 mm into the ground (hop: 9 mm).

## The bird and the birdhouse interior

- **Great tit** (`birdmodel.js`, `models/great_tit.glb`, 9 600 triangles, 360 kB): the armature and clips are those of the rigged great tit by Animundo (CC BY 4.0, see `assets/game/LICENSES.md`);
  the mesh is our own, built in Blender on that armature by `game-src/tools/bird/make_bird.py` and merged into the original file by `tools/bird/merge_bird.mjs`
  (`blender -b --factory-startup --python tools/bird/make_bird.py -- tools/bird/great_tit_animundo.glb /tmp/bird.glb`, then
  `node tools/bird/merge_bird.mjs tools/bird/great_tit_animundo.glb /tmp/bird.glb src/models/great_tit.glb`):
  - body and head: a smooth signed-distance shape (tilted ellipsoids joined with a smooth minimum, polygonised with surface nets, decimated symmetrically to 7 000 triangles), unwrapped and
    painted into a 1024 px texture from anatomical regions: glossy black cap, bib, collar and the centre stripe of the breast (broad: a male), white cheeks, pale nape spot, yellow breast and
    flanks, olive mantle, blue-grey rump, white vent, overlapping-feather shading. Colours follow field-guide descriptions of the species;
  - wings and tail: feather cards with an alpha-tested feather texture (coverts with the white wing bar, nine primaries, six secondaries, three tertials, alula; twelve tail feathers, the outer
    pair with white outer webs; under- and uppertail coverts). The spread wing is level in flight; a morph target `folded` lays the same cards along the flank (draped on the body surface,
    tertials on top, secondaries, primaries reaching the tip) and follows the wing spread, so the perched bird has a folded wing and the flying bird a spread one;
  - conical bill, glossy eyes set into the head, blue-grey legs with four toes and claws where the original's feet were (the stance constants stay valid). Textures are WebP, normals 8 bit.
  The game does not play the model's clips: it reads the keyed poses of the artist's `idle` (perched, wings folded), `fly` (horizontal, legs tucked, tail fanned) and `eat` (head dipped) clips once and blends bones from the game's pose
  (`stance` perched <-> horizontal, `spread` + `flapHz` + `flapAmp` for the wings, `headYaw` / `headPitch` about the rig's vertical and lateral axes, `peck`, `hop`, `legsDown`, `tailFan`, `roll`). The folded wing is drawn shorter and narrower by the
  bone *scale* tracks the clips carry, so scale is blended as well. All the size-dependent numbers (standing height 50 mm, bill / tail probes, toe patch, the four footprint discs for the box) are in `BIRD` at the top of `birdmodel.js`;
  the first-person camera hides the whole bird (no bill in the view).
- **Birdhouse** (`birdhouse.js`): 20 x 31 x 22 cm, modelled on the owner's photographs in `public/` (pale untreated boards with grain, screws, the maker's print and the latch slot on the front,
  the 22 mm batten it is screwed to on the window frame, climbing grooves inside the front panel, a nest cup of moss with a woven rim and a feather lining). Under the lid, looking down into the
  box, sits the **camera**: the camera module with its two IR lamps in an oval slot, the radar board, two sensor boards, the PIR sensor, a cable clip and the wires, with the Raspberry Pi in a clear
  enclosure on the back of the lid and a grey cable down the back (sizes estimated from the photographs; the bird stays 7 mm below it). The Pi's status LEDs shine through the clear lid:
  red power steady, green activity flashing (a 60 ms flash or a short burst every 0.3-1.4 s, like the stream writing its segments), each with a small additive glow. The bird's body is four discs (torso, head - which follows the neck and sits further forward in the horizontal flight pose -, mid tail and tail tip) checked against walls, back and the sloping ceiling; the beak, the body and the tail are probed against the front panel,
  and while passing the hole the bird slims down and tucks its legs. A stress test (2 400 random frames with random keys and looking around) measures how far any skinned vertex of the bird leaves the box: nothing beyond the ceiling or the nest lining, at most 2 mm beyond a wall while the head is turned 70 degrees in flight pose;
  only passing the entrance hole lets the head overlap the panel by up to 7 mm for a moment.
- **Entrance**: the bird is probed at the head, centre and tail. While head and tail are on opposite sides of the front panel, a tunnel constraint keeps the point where the body crosses the panel inside the 30 mm bore, so a stalled or sagging bird can never cut through the solid part
  of the panel (found with a test of 40 randomised entries: offsets up to 6 cm, speeds 2-7 m/s, 1.4 degrees of aim error - no body crossing more than 9 mm from the axis, no bird stranded half-way in).
  The game switches to "inside" as soon as the centre is in the box and the tail lines up with the hole.
- **Final approach**: lined up with the hole within 0.9 m, the bird flutters onto it (wings beating, gravity carried, the path bends onto the entrance, speed eased to 1.2-2.9 m/s).
  Test (36 entries from 1.5-3.5 m, offsets up to 6 cm, 2-7 m/s, stepped at 30 Hz): 34 inside, all 28 with turbo; the two misses glide in at about 2 m/s from 2 m without a single
  wingbeat and drop below the box before reaching the flutter zone.

## The office behind the birdhouse (`office.js`, `g6.js`)

The three window panes next to the box (two to its left, one to its right) belong to one office, three panes wide and about 6 m deep (the owner's description). It is modelled
as real geometry. Its **leftmost pane opens**: at the start it is closed and a colleague works at the computer next to it; sing (P) three times within 12 s within **20 m of the
office** (`Office.distanceTo`: from the room box, i.e. the window wall and the room behind it - a perch in the trees in front of G6 counts) and he looks up, gets up, walks to the window, opens it and then stays there waving at the bird. The window stays open and the bird can fly in:

- `g6.js` holds the window grid of the G6 long facades (pane pitch 1.0545 m, a wide post after every third pane, sill 0.95 m, window 2.05 m high, 4 storeys of 3.76 m) and is shared by the
  facade shader, the placement code and the office. The pane pitch is chosen so that the mullion between the 11th and 12th pane counted from the right end of the NE wall - the owner's
  description - lies 12.15 m from the end; the map pin lands 5 cm from it, so both agree. The box hangs on that mullion, 0.2 m under the window head, as in the photograph.
- The facade of the city model is a closed shell. `facade.js` cuts the three window openings out of it (uniform `uOp*`: an oriented box in which fragments are discarded) and
  `World.raycast` lets rays pass through the same box, so collision and the camera agree with what is drawn.
- `office.js` supplies what is seen through the openings: aluminium frames, glass (the two closed panes are real glass the bird bounces off), the sash of the left pane on its hinge
  (closed, then swung 90 degrees into the room by the colleague: his left hand follows the handle),
  the deep inner sill (a perch), a radiator, the room (3.06 m x 6.0 m x 3.15 m, floor tiles, ceiling tiles, two lamps that glow more at night) and the furniture laid out as in the owner's
  floor-plan sketch (`docs/office_footprint.png`): desks with monitors and chairs, the cupboard (1.2 m high), a shelf, the door and a whiteboard with "CHI'N" written across it in blue
  marker. The monitor by the window plays a small looping cartoon of a yellow submarine among fish and weed (drawn in code, our own); the other one shows an editor. The room's walls are
  inward-facing surfaces that take part in the `buildings` ray layer, so the bird collides with them and can land on desks, chairs and the sill.
- The colleague (`occupant.js`) is a jointed low-poly figure: dark curly hair, beard, plaid shirt, jeans - coarse features of the public staff portrait, no photograph is used and no name
  is shown. Poses are keyed (sitting, standing, walking), the hands reach with a two-bone IK (keyboard, window handle), his head follows the bird. Invisible boxes on his joints make him solid.
- **What is documented and what is not:** the grid, the three-pane width, the 6 m depth, the open left pane and the furniture layout come from the owner; the small dark case inside the glass next to the box is modelled because it is visible in the
  photograph (what it is, is not documented). The look of the interior - colours, furniture models - is generic; there is no photograph of it. The storey height (3.76 m) is the 15.04 m of the swisstopo model divided by the four storeys
  counted in the photographs; pane height, sill and ceiling height are estimates from the photographs.
- Switch it off with `"office": { "enabled": false }` in `birdhouse_config.json` (the window then stays closed and painted). `office.openWindow()` opens it at once (tests).

## Trains (`trains.js`, `trackgraph.js`, `tools/train/`)

- **Model**: "RABe523" by hotdoghans (Sketchfab, CC BY 4.0), a three-car Stadler FLIRT, in `docs/train_cad/rabe523.glb` (18 MB, 98 000 triangles per train, mostly seats).
  `tools/train/convert.py` (Blender, headless) drops the interior, decimates each material part separately (so the colour borders stay sharp: about 8 000 triangles for a cab car,
  5 500 for the middle car), bakes the material colours into vertex colours, scales the model uniformly to the real car width of 2.88 m (60.3 m per unit) and moves each car's origin
  between its pivots at rail top. `tools/train/pack-train.mjs` packs both cars into `src/models/rabe523.bin` (212 kB: int16 positions, a palette index per vertex; normals are
  recomputed at load), embedded in the bundle.
  ```
  blender -b --factory-startup --python tools/train/convert.py -- ../docs/train_cad/rabe523.glb /tmp/rabe.glb 0.25
  node tools/train/pack-train.mjs /tmp/rabe.glb src/models/rabe523.bin
  ```
- **Tracks**: the pack's OSM `railway=rail` ways (tunnels dropped) become a graph (`trackgraph.js`: 332 nodes, 416 edges); a *line* starts at a track end (a buffer stop or where the
  railway leaves the map) and follows the straightest continuation at every switch (sometimes a diverging one, so trains spread over the station tracks). The 18 most distinct lines
  are clipped to the detailed terrain (1.18 km) and resampled every 2.5 m; rail top is the deck of a rail bridge + 0.5 m (`bridges.js` ballast and rail) or the drawn ballast bed
  + 0.2 m, smoothed along the line but never below the ground. Steel rails (top and inner face) are drawn along every ground track; the street bake now cuts the ballast bed out of grass
  and scrub areas mapped across a railway (before, grass hid the ballast there).
- **Running**: 8 trains (`quality.trains`). The cars hang on their pivots (cab bogie, the two shared Jakobs bogies at the joints), so they follow the curves. A train accelerates at
  0.7 m/s² to 13-17 m/s, brakes at 0.9 m/s² for the end of its line and for the train ahead on its track (a train coming the other way brakes too, each takes half the gap); at a
  buffer stop it waits 25-55 s and reverses, at the edge of the map it runs on off the map, waits there hidden and comes back. Two trains facing each other: after 18-45 s one turns back.
  Test (10 simulated minutes): every train ran 4.5-6.8 km, 24 reversals, no overlap of two trains on the map.
- **Bird and camera**: every car is an oriented box (to the ballast, 3.8 m high). A bird in the way is pushed out and knocked into the air ("Watch out - a train!"); the chase camera
  stays out of the boxes (`Trains.cameraRay` / `clearance`). Test: a bird standing between the rails 30 m ahead of a train is hit and never ends inside a car.
- Not modelled: timetables, station stops, the trains' sound; only one type of train (the S-Bahn in Bern runs several).

## Birdhouse placement

Known: coordinates 46.952145, 7.437876, NE-facing facade, top floor, 20 x 31 x 22 cm, 30 mm hole. At start the pin is projected onto the wall of the real building mesh (normal azimuth about 40 degrees),
and with `mounting.topFloor: true` the box is centred on the **top-storey window row** (height from eave height and storey count).
On the G6 wall the box is snapped to the mullion between the 11th and 12th pane from the right (see above) at the height of the top ribbon row; `placementInfo` reports it. (An earlier version of this note claimed that the
pin did not match your window count: that came from comparing against the shader's 2.4 m "bays", not against the 1.05 m panes. With the panes the two agree to 5 cm.)
The window grid is a model, not a survey, so use the editor for the final position; the office stays with the building.

Editor: open `/game?dev` (free camera, click the wall, offsets / rotation / size, then copy or download the JSON and merge `placementOverride` into `birdhouse_config.json`).

## Controls (rebindable)

A great tit cannot flap for long: **holding Space flaps the wings for at most 1 s**, then the bird has to **coast for about 1 s while the wings recharge**
(the "Wingbeats" bar under "Wing power"; grey and "(recharging)" while it refills; holding Space on flaps again as soon as it is full, so a held Space gives a 1 s on / 1 s off
rhythm; a tap flaps for 0.22 s). The charge refills at the rate it drains, so without turbo the bird flaps at most half the time.

- **The wingbeats are a force, not a set speed** (`_flapPush` in `player.js`). Per kg of bird the wings make at most 3.2 times the body weight and at most 150 W
  (strong on purpose: one burst from the parking lot reaches the box, 10 m up). They carry the weight, and the rest goes into two parts:
  - lift across the flight path, which bends the course onto the aim within about 1/8 s; it does no work, so it costs only force. It takes at most 60 % of the force
    left after the weight, so a bird steering hard (or pressed against a hedge) still pushes on;
  - a push along the path, limited by the power: speed plus height grow by at most 150 W/kg, so the push is strongest from a standstill and fades as the bird gets faster.

  The bird keeps its momentum after a burst and coasts on in a parabola. Flapping, it flies at most 12 m/s along the view (faster, the wings brake).
- **Space alone flies straight up**, the body pitched up: a net 2.2 g at first. One burst from a hover climbs about 7 m and coasts up to about 12 m; from the parking lot
  the bird passes the height of the hole (10 m) 1.3 s after taking off and tops out at 13 m. Held Space climbs about 40 m in 8 s; a full wing-power bar about 180 m.
- **Space + W** flaps forwards **along the view direction**, its pitch included (look up to climb, down to descend), at up to 12 m/s.
  - Level view: the aim is tilted up about 6° and the bird climbs gently (about 450 m on a full bar).
  - View 30° up: about 5.5 m/s of climb while flapping.
  - Short taps (0.22 s wingbeats, 0.27 s dips, the bounding flight of a real tit): the lift pulls the path back up after each dip and the bird holds its height.
  - The first burst after a take-off climbs out at 30° at least, so Space + W from the ground with a level view still clears the hedges and cars.
  - From the parking lot, holding Space + W with the view kept on the hole brings the bird into the box from 8 m (1.6 s), 14 m and 20 m (about 2.6 s); tapping Space
    from 14 m takes about 3.2 s.
- **Space + S** flaps backwards, **Space + A / D** sideways, and combinations diagonally (all relative to the view; about 9 m/s after a second from a hover).
  While Space is held (or was pressed in the last 0.6 s) these keys only aim the wingbeats, also during the recharge.
- **Coasting**: the wings fold for a short parabolic dip (0.25 s), then open into a glide (lift across the path, L/D 3.2, sinking about 2 m/s). Moving steeper than about
  45° the wings lift less, and moving straight up or down not at all. Slow, the open wings parachute at about 2.8 m/s. **S** spreads wings and tail wide and brakes. Coasting down to the ground (or a roof, a car, a hedge top) the bird flares and lands where its glide meets it,
  but not while Space is held: that means "keep flying" through the recharge (touching a surface still sets the bird down).
- Without Space, **W** tucks the wings and dives, **A / D** steer.
- Every second of flapping costs 1/16 of the **wing power** (the blue bar), which comes back **only at rest** (perched, standing, in the box), never in the air: about 16 s of flapping,
  half a minute of flight; then only gliding down and perching ("Out of breath"). Flying forever is not possible.
- **Turbo**: after eating a worm the bird has 8 s of turbo (up to 20 s): hold **Shift** (left or right) for continuous fast flapping flight with no 1 s limit and no wing-power cost:
  3.8 g of force, 260 W/kg and swept wings (less drag): along the view at about 18.5 m/s, or straight up at about 15 m/s with Space. Only turbo flies on and on.
- Near the entrance the approach assist takes over the wingbeats: it carries the weight and brakes, and cancels the player's push (it would lift the bird over the hole).
  It steers for a point on the hole's axis that slides in to the hole, and lines the body up with the flight path, so a bird arriving from above levels out in front
  of the hole instead of hitting the plate at an angle (that is how the strong bursts most often arrive).

**P** sings. E land / perch / enter / rest, F catch food, C camera, H birdhouse marker, Esc pause, mouse to aim, wheel for chase-camera distance. A binding to Shift / Ctrl / Alt / Meta
accepts the left and the right key.
Under the minimap the HUD shows the **altitude** above the ground below the bird (roofs, the terrace, the ground; in m), the height above sea level, the **speed** (km/h) and whether
the bird is climbing or sinking (m/s).
In the box, hold forward while looking at the hole to fly out. On the ground W/S hop, Shift hops faster with turbo. With "Assisted flight" on, a bird lined up with the entrance in plan
(within about 45 degrees above or below it) is guided in from 1.2 m; otherwise it must face the hole within the old cone from 0.9 m.

### Touch controls (`touch.js`)

On a touch screen (`(pointer: coarse)` with touch points; `?touch=1` / `?touch=0` forces it) the game starts with "Tap to fly" without pointer lock (and goes fullscreen + landscape
where the browser allows it: Android, not iPhone Safari). An overlay replaces the keyboard:

- **Flap** (big, bottom right; hold = Space), **Turbo** (hold; lit only while there is turbo), **Land** (E), **Food** (F), **Sing** (P); small buttons for pause and camera.
- A **floating stick** for the left thumb: touching anywhere in the left 45 % of the screen (below the top 30 %) puts the stick under the thumb; past the rim the base follows
  the thumb. At rest it waits faintly bottom left. Analog, 14 % dead zone, response curve ^1.4.
  - In the air (flying / landing) it steers like a flight game: sideways is a turn rate, up to 2.3 rad/s (130 deg/s) at full deflection (half: about 0.7 rad/s); the view and
    the bird turn together. Forward / back are W / S (thresholds 35 % / 45 %): with Flap held the wingbeats push forward / back (Flap alone: straight up), without Flap
    forward dives and back glides. Flying forward with the stick, a view steeper than 20 degrees up or down levels itself to 20 degrees (0.8 rad/s), unless the player
    dragged the view in the last 0.8 s.
  - On the ground and in the box it is W / A / S / D (38 % threshold): hop / walk.
- **Drag** anywhere else on the screen to look around.
- The device orientation sensors are not used any more (the tilt steering was removed).
- **No page zoom while playing.** iOS Safari ignores `user-scalable=no` and, for double tap and pinch, partly `touch-action`, so while playing `touch.js` cancels `touchstart` /
  `touchmove` / `touchend` / `touchcancel` and Safari's `gesturestart` / `gesturechange` / `gestureend`, plus `dblclick`, `contextmenu` and `selectstart` (document-level
  capture listeners, `passive: false`). The controls run on pointer events, which still arrive. The viewport meta is set to `maximum-scale=1, user-scalable=no` while playing
  (Android honours it; setting it again also brings a zoomed iOS page back to scale 1, which a watchdog does once a second while `visualViewport.scale` > 1.02); the page's own
  viewport comes back on pause, so the rest of the site stays zoomable. The finger that taps Pause stays blocked until it is lifted, so it cannot click into the menu.
- **Full screen without the Fullscreen API** (iPhone): while playing, `#birdgame-shell` gets `position: fixed; inset: 0` above the page header (class `bgt-fs`, page scrolling
  off); on pause it goes back under the header and the menu shows as before.
- Hints show the button names instead of keys; the HUD is compact (smaller panels, minimap 112 px, home arrow above the stick, hint at the top).

The buttons and the stick feed `Input.setVirtual(action, down)` (the same `isDown` / `pressed` as the keys, multi-touch via pointer events with capture); stick turns and drag
feed `Input.addLook(yaw, pitch)`. Tested under Playwright mobile emulation (844 x 390 and 390 x 844, real CDP touch events) on a copy of the real page layout (navbar +
`#birdgame-shell`), with element fullscreen removed as on iPhone: the game covers the screen and the header while playing and comes back under it on pause; touches in the
corners, on the HUD and the attribution are cancelled while playing and not in the menu; the pause finger is blocked; the stick appears under the thumb, follows past the
rim and returns; full right turns 2.3 rad in 1 s, half 0.68; Flap + stick forward-right flies forward at 10-12 m/s on a right-hand curve; a -63 degree view levels to -20.
Chromium's emulation does not reproduce Safari's zoom gestures, so the zoom guard itself is only checked as "events cancelled". Not tested on a real phone.

## Licences / attribution

See `assets/game/LICENSES.md`. Geodata: (c) swisstopo (Open Government Data, attribution required); OSM: (c) OpenStreetMap contributors (ODbL); bird model: Great tit by Animundo (animundo.app), CC BY 4.0; train model: RABe 523 by hotdoghans (Sketchfab), CC BY 4.0. The committed city pack is a derived database of OSM data: keep the attribution visible (the game shows it in the HUD and the menu).

## Known limitations

- The Rust side (`src/views/game.rs`, route, navbar) was written without a compiler available; run `cargo check` / `dx build` first.
- Tested in headless Chromium with software GL only: no real-GPU frame rates, no audio; touch only under mobile emulation (no real phone, no real motion sensor). Triangle budget: about 385k building triangles + instanced trees; the `low` quality setting lowers ground texture size and tree detail.
- The detailed city covers a 2.1 km x 2.1 km square (buildings, trees, streets); the terrain continues to 4 km (no buildings there). `CITY_RADIUS=700 node tools/build-city.mjs` builds a smaller pack.
- Roof shapes are those of swissBUILDINGS3D (LoD2): dormers, chimneys and ornament are mostly missing. Landmarks (Bundeshaus dome, Muenster) are as coarse as the source.
- Trees are inferred from LiDAR: species are unknown unless OSM tags them, and trees under overhanging roofs may be missed. In the near field, evergreen / bare / columnar is decided
  from the leaf-off point cloud (how many pulses reach the ground through a crown, the crown profile), not from species.
- The near field is a snapshot of 17 March 2023: the cars and vans stand where the flight found them (their colours and fronts are not measured), the yard surfaces follow the photographs
  (pavers on the drive, grass pavers with yellow bay lines at the angle the cars stood at; the bay spacing is the usual 2.5 m, not surveyed). Only the bike shelter in the photographs is
  drawn; other roofs on posts that the LiDAR finds farther away are not. Hedges are evergreen all year.
- Bridge decks use the OSM width and the LiDAR deck height; arch shapes are generic (a parabola from the span and the clearance, not surveyed). Some rail structures near the station are classified from the LiDAR model and may be imperfect.
- Sidewalks are inferred (tags, building proximity); stairs are drawn as flat paths (except the modelled ExWi / G6 entrances); roofs are LoD2 (no dormers / chimneys).
- Water levels are estimated from the terrain inside each water body (the DTM has no river bed), per 64 m block; the bed depth is a model (up to 2.6 m).
- Trains: one model for all, no timetable, no stops at the platforms; trains leaving the map run on along a straight extrapolation in the fog before they turn around.
- Tests in this sandbox run the full city at 1.3-2 frames per second (software rendering), so real-time gameplay tests get too few frames; tests step the physics at a fixed 30 Hz instead, which is
  the reference.
- OSM multipolygon relations are handled for areas but very large ones can be incomplete if they extend past the region.
- The office interior is generic and the window / storey dimensions are estimates (see above); the other offices behind the windows are not modelled. The colleague is a stylised figure.
- G6 / ExWi: dimensions are measured on photographs (some decimetres). Faces that are not photographed (the ExWi NE end, its lower storeys and the low wing) continue the photographed pattern.
  The G6 antenna mast position is an estimate (on the roof box). The ExWi set-back storey is measured in the LiDAR surface model; its facade (ribbon windows, lanterns) is assumed.
  Along the ExWi north front the 2 m terrain has a trench between the facade and the fence; it is covered by a gravel bed (a solid), so the bird cannot drop into it.
- Birdhouse hole: the photographs suggest a hole of about 45-58 mm, `birdhouse_config.json` says 30 mm; the game keeps the configured 30 mm.
- Bird: in the box, while fluttering with the head turned against a side wall, the bill tip can touch up to 4 mm into the wall board (the box's collision treats the bird as perched while the rig is half in flight pose).
- Grosse Schanze: the outline, level, parapet heights, the ovals, the bench-sized objects, the monument's place and height and the trees are measured; the parapet look, the ovals'
  use (drawn as skylights), the bench design, the monument figure and the surface layout (OSM) are assumed. What lies under the terrace where the pack has no roof (by the ExWi) is not
  known; it is left open below a slab. Worms are spawned within 170 m of the box, so the terrace (160-250 m away) gets them only at its near end.
- The yard edge: the guardrail and the fence are drawn along the fitted edge line; their heights, the sign spacing and the litter bed are estimates. The shrub belt follows the stations,
  its blobs are faceted.
- A landed bird standing right at the edge of a street layer that is drawn above the terrain mesh (a kerb without a side face) can have part of its body under the paving edge (seen
  once in 60 random landings: 21 cm).
- No weather, no AI birds (Milestone 4).
