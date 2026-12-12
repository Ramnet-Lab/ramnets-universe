# Asterline 07

Asterline is an original observation ship with a 25.6 m circular saucer, a shallow ceramic dome, two tangent engine bodies and an inhabited aft spine. The two engine axes sit at X = ±12.35 m and their exits extend to Z = 24.6 m. The nose remains at Z = -9 m, giving a 33.6 m overall length. Swept roots blend the propulsion bodies into the saucer and aft hull. The aft hull widens to x ±7.85 m outside (±7.5 m inside) from z 17.4 to the aft face at 23.6 to hold engineering; its roof carries a vaned radiator bay over each wing. Dark radiator recesses, layered cowls, a raised command spine, sensor island, folded landing gear, running lights and orange practical strips give the exterior depth and scale.

The 24.9 m circular bridge has twenty-five planar panoramic window facets. The pilot chair and freestanding helm retain all six screen IDs, physical sizes, resolutions and zoom targets. Mars docks beside the starboard helm, 1.7 m from the pilot, below the window sill. The bow promenade remains accessible around either side of the helm.

Ten curved skylight panes continue the five forward window sectors up and over the helm. They follow the dome between a header ring just inside the roof edge (r 10.45 m) and a crown ring forward of the chart table (r 5.0 m), with a middle ring at 8.0 m that carries the helm's overhead lamp. Every skylight seam lies on a windshield mullion line. Inside, the ribs are deep box sections; outside, a low raised frame laps over the glass edge and the 7.7 m and 10.45 m armour courses stop at it.

Behind the bridge, a central corridor (x ±1.5 m, z 5.8 to 17.6 m) connects every room. To port, the crew lounge (x -4.6 to -1.5, z 5.8 to 13.8) keeps its sofa, garden and chart, and a door in its outboard wall aft of the seats (z 13.0) opens into the crew quarters, which fill the port quadrant of the saucer out to the hull from z 5.8 to about 15. Aft of the lounge, the head (z 13.8 to 17.6) opens off the corridor at z 15.7 and holds a shower stall, a vanity under a lit mirror and the WC. To starboard, the systems room (z 5.8 to 12.45) keeps the GHZ rack at x 3.327, z 8.0, three workbench bays and the instrument racks on its aft wall. Aft of it, the galley vestibule (z 12.45 to 17.6) opens off the corridor at z 15.7 and leads through an open archway in its outboard wall into the mess, which fills the starboard quadrant. The archway (z 12.55 to 13.82, lintel 1.34 m) stands forward of where the rim slants down over the mess, so a standing head clears the roof all the way through; the vestibule reaches forward past the lounge's aft bulkhead to meet it. Engineering spans the full aft spine (x ±7.5, z 17.6 to 23.4) and takes in what was the aft common room; it is entered by the door at z 17.6. The quarters, mess and engineering fittings come from `src/ship/interior/quarters.js`, `mess.js` and `engineering.js`, whose walk boxes and lights `ShipGeometry.js` spreads into `CABIN_WALK` and `CABIN_LIGHTS`. Walls that meet the dome or the slanted rim are cut to the roof line (`roofAt`). The solid rim panels behind the quarters and the mess, which slant from the deck to the roof with no glass, carry ribs on the window mullions' rhythm and two rails, one on the sill line and one at head height. The walk boundary comes in to 0.92 of the rim under those panels (0.945 under the glass), and `test/ship-corridors.mjs` checks that the roof stays at least 0.1 m above a standing eye wherever a walker can stand. Every room has its own ceiling light, masked to its room by `CABIN_ROOMS` in `src/cockpit/layout.js`.

All floors are step-free. Seven automatic sliding doors (bridge, crew lounge, systems, engineering, quarters, head and galley, in that order in `DOORS`) open from either approach, hold while a person occupies the threshold and close after departure. Their actual opening fraction controls collision. Every leaf shares one mesh and one material draw; movement happens in local coordinates in the vertex shader.

## Ship dressing

`src/ship/BridgeProps.js` dresses the ship as a working survey vessel. The bridge keeps only pieces with a job there: a brass orrery in the open port floor at (-4.2, 2.0), a survey telescope on a pier by the starboard glass forward of the crew desk, and the livery (the ship's name bars high on the aft bulkhead, the mission patch either side of the door, the door's hazard bands and the deck frame number). The aft and side perimeter is left to the crew workstation desk, and the port spot beside the pilot to the holo browser desk.

The rest is on show in the rooms aft. In the crew lounge, the sample garden (three trays of plants under grow bars) stands on the forward wall, the backlit survey chart (branching star lanes) hangs on the aft wall, and a gyro turns on the low table. In the systems room, the specimen store (nine cells of lit sample canisters) stands on the forward wall and three instrument racks stand on the aft wall. In engineering, the dressing keeps to the four outboard corners so the centre stays clear for the reactor (around x 0, z 20.5) and the conduits running outboard from it: the survey probe waits on its turntable in the port forward corner, a tripod sensor stands in the starboard forward corner, survey-kit crates are stacked in the starboard aft corner and two sample lockers (a microscope and a rock tray) stand in the port aft corner.

The dressing adds 11.9k triangles in three draws (props, emitters, decals). Props use `cabinMaterial('props')`: the cabin's surface kinds and lights with a per-vertex palette tint. The orrery, gyro and turntable turn in the vertex shader. Each piece is drawn once and carried to its room with its walk boxes and lights (`relocate`). The walk boxes join `CABIN_WALK` and three practical lights (grow bars, specimen store, chart lamp) join `CABIN_PRACTICALS` when the module loads. `node test/bridge-props.mjs` checks the budget, the bridge's keep-outs (forward view, console, chart table, science station, holo browser desk, crew desk perimeter), that room pieces stay inside their rooms clear of doors, aisles, the sofa and the GHZ rack, reruns `test/ship-bridge.mjs` with the walk boxes in and walks the room tour through the real doors. `test/bridge-props-shots.mjs` captures the review views on the bridge and in each room (`PERF=1` measures the GPU cost with the dressing shown and hidden).

## Materials

All assets are original and procedural. The exterior uses 2048×2048 albedo/roughness and height-gradient/AO maps, plus repeating heat-shield maps. Neutral ceramic panels have staggered radial joints, panel-to-panel roughness variation, fine wear and localized engine soot. Brushed metal, dark radiator surfaces, heat-tinted bells and animated exhaust provide contrasting finishes. The coated panoramic glass uses a shallow parallax deck treatment and subdued blue interior light.

The cabin uses acoustic panel perforations, brushed door leaves, upholstered seating and fine floor seams. Pixel-footprint filtering keeps ceramic and cabin micro-normal detail stable. Warm aft fixtures and cool bridge lights have soft attenuation and moving specular highlights. Room masks stop practical light leaking through bulkheads; the ceiling has a satin finish and the deck stays glossy. The console, Mars and displays compensate for the opening’s exposure lift so the interior remains readable. Analytic contact occlusion grounds furniture without additional shadow passes. The hull and exterior glass explicitly enable the renderer’s clearcoat lighting branch.

The deck and interior glass reflect the shared sky and six luminous display rectangles. The screen reflections use filtered luminance proxies, not duplicated live screen textures. A tapered window-envelope test gates exterior light and reflections; visible glass and HUD clipping retain the exact faceted geometry. Disk reflections include a broad band; star systems use the stellar lobe and their blackbody color. These are inexpensive lighting approximations, not full scene reflections or path-traced interiors. A 1024×1024 original markings atlas adds room labels, service stencils and door warnings; its label strip has seventeen 60-pixel rows, including the crew quarters, mess and galley, and head.

## Integration contracts

- Hull geometry stays in local metres. The seat offset converts it into eye-centred ship coordinates. The engine's floating render origin handles GPU model uploads.
- `shell()` and `cockpitWindows()` share twenty-five planar openings and cached normals. `Cockpit.glassQuad()` continues to intersect the tilted front pane.
- `cockpitSkylights()` gives the ten skylight outlines as eye-local loops (indices from 100). `Cockpit.windowPolygon()` clips the HUD to the band and the skylights together. `cabinWindow()` adds an analytic dome hit (`cabinSkylight`), so the disk light and sky reflections fall in through the skylights as well.
- Screen IDs, dimensions, phone framing and 30 cm lens zoom are unchanged. CPU tests trace the full zoom path against opaque furniture.
- `HOLO_TABLE.base` is at eye-local (0, -1.66, 3.3), leaving a 3.2 × 2.2 m rectangle and 0.6 m surrounding walkways for the separate chart-table upgrade. The existing table and export remain functional.
- `GHZ_RACK` sits on the forward systems-room cabinet at hull X=3.327, Z=8.0, facing the aisle. Its screen dimensions and interactions are unchanged.
- `CABIN_WALK` combines the circular head-clearance boundary with the aft extension. Static wall and furniture boxes include shoulder clearance; `ShipDoors` supplies moving threshold collision.
- `Cockpit.js` changes are limited to the floor extension, door collision and the door update hook. Picking, screen content and flight code are untouched.
- The flight model retains its reference length and dimensionless stretch progression. `ShipMaterials` maps that progression and proportional slide to the longer visual hull span, keeping the visible engine tails at the deformation anchor. Flight readouts remain based on the existing reference model.

## Geometry and validation

| Version | Exterior triangles / static draws | Interior triangles / static draws |
| --- | ---: | ---: |
| Previous circular dish | 16,558 / 13 | 19,064 / 12 |
| Tangent engines and aft deck | 19,714 / 13 | 21,614 / 13 |
| Merged integrations before realism pass | 19,714 / 13 | 21,898 / 13 |
| Reflections, markings and current integrations | 19,722 / 13 | 21,912 / 13 |
| Canopy skylights (crown of the dome at half density) | 19,494 / 13 | 24,232 / 13 |
| Aft rooms: quarters, head, galley, mess and widened engineering (room fittings in their own modules) | 19,822 / 13 | 18,956 / 13 |

The interior budget in `test/ship-bridge.mjs` is 45,000 triangles: the merged branches bring the interior to about 27k before the quarters, mess and engineering modules fill in, and the raised cap leaves room for all three. Counts include markings and the combined Mars geometry, which the live cockpit replaces with animated slabs. Materials add no draw calls. The current texture allocation, including mipmaps and the markings atlas, is approximately 58.7 MiB. Live submissions also include screens, the GHZ rack, hologram meshes, shadows and exhaust.

At 1440×900, the final adaptive run measured 16.6–16.7 ms median presentation intervals (59.9–60.2 fps), at scale 1 in the cockpit and 0.5 in chase. The full-resolution repeat measured 16.7 ms in the cockpit at all three distances, 31.3 ms in chase at 40 M, and 16.6 ms in chase at 1500/100000 M. Another full-resolution run ranged from 16.6 to 26.7 ms. The shared GPU was variable; even a tracer-only near-hole sample with ship rendering disabled took 22.5 ms. Fixed full resolution therefore does not reliably hold 60 fps near the hole under this load.

Cockpit submissions were 28 draws and 28,866–29,854 triangles, including the changing hologram. Chase submissions were 29–37 draws and 42,910–61,986 triangles, including shadow cascades and exhaust. All three distances produced matching origin-relative model uploads with zero static matrix drift. The merged baseline under concurrent GPU load measured 16.7–17.4 ms in cockpit and 23.2–34.3 ms in chase; these are not controlled measurements of material cost.


Run `node test/skylights.mjs` for the skylights' dome fit, mullion alignment, shared glass, seated sight lines, clear hull and sealed canopy. Run `node test/ship-bridge.mjs` for geometry, silhouette bounds, window planarity, walking clearance and screen sightlines. `node test/ship-corridors.mjs` traverses every room and returns to the seat, then verifies door collision, both approach directions, hold-open behaviour and delayed closure. `test/ship-metrics.mjs` measures actual renderer submissions, presentation cadence and near/far GPU matrix stability.

Build and integration command:

```sh
npx vite build
RESULT_MS=300000 TEST_PORT=5471 timeout 2400 node test/run.mjs flight physics host prologue travel galaxy-sync hud screens cockpit-live trace ui orbit holotable ghzrack mars-chat
node test/ship-bridge.mjs
node test/ship-corridors.mjs
node test/orbits.mjs
node test/suns.mjs
```

Screenshot scripts include the top silhouette, front quarter, rear engines, near/far chase, desktop/phone seating, every screen zoom, front promenade, opening, door open/closed, corridor, crew room, systems room, engineering, the quarters, the head, the galley and the mess. Corridor screenshots use the real walking collision and door controller. `CLEAN=1` hides the ship screenshot legend; `QS='&scale=1'` captures full-resolution cockpit views.

The production build and all 516 requested integration checks passed. The plain Node geometry, corridor/door, orbit and sun checks passed. All twelve real-click desktop/phone zoom screenshots completed, with the 12 cm near plane retained. The GHZ test now checks the relocated cabinet and walks through the two real automatic doors; the ship test additionally verifies the rectangular table reservation. Screen and flight expectations were not changed in this pass.

Review artifacts are in `/tmp/ship-real-final/`; logs are `/tmp/ship-real-*-final.log` and `/tmp/ship-real-checks.log`. One parallel screenshot run timed out during readback on the loaded GPU; final capture runs are serialized.
