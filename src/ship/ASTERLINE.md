# Asterline 07

Asterline is an original observatory launch with a broad, shallow saucer and nineteen planar window facets around its rim. The bridge spans 20 metres at the floor; the upper glass leans inward into a long, shallow ceramic dome. A narrow lower rim and tapered underside replace the original vertical cabin and projecting bumper. Elliptical armour courses, a raised command deck, a sensor dome, antenna comb, docking collar, swept propulsion pods, radiator leaves, folded landing gear and three heat-tinted engine bells form its exterior.

The interior has a freestanding central helm, a bow promenade reached by either side aisle, Mars docked at the helm's starboard wing, and a compact aft cabin with a port lounge bench, systems lockers and docking hatch. The forward starboard locker is an open rack, ghzgod's rack: its face is a canvas quad ( `src/cockpit/GhzRackScreen.js` ) drawn after his splash page, https://ghzgod.github.io/, one server per project, read live from his page when the pilot first stands up. The complete pilot chair has separate cushions, shoulder bolsters, arm controllers, a rear service shell, swivel pedestal and floor plate. The console has closed housings, access covers, vents and a central pedestal; its surfaces are visible from walking positions on every side. Blue bridge lights and warm aft task lights separate the spaces.

Everything is procedural. The exterior uses baked albedo/roughness and height-gradient/AO maps, procedural brushed metal and carbon surfaces, amber practical lights, running lights and animated exhaust. Ship markings use a single original canvas atlas. There are no downloaded models or image assets.

## Geometry contracts

- Coordinates are local metres, forward along -Z. `SEAT` converts hull coordinates to the eye-centred ship group. The existing engine handles floating-origin GPU uploads.
- The tidal endpoints remain -9 m and +9.4 m, matching the flight model. The wider saucer changes the transverse footprint, not those endpoints.
- `shell()` and `cockpitWindows()` share nineteen planar openings. Each cached window includes its normal. `Cockpit.glassQuad()` intersects its rays with the actual tilted front plane, rather than assuming a constant Z plane.
- The six screen IDs, physical sizes and canvas resolutions remain unchanged. The console and bezels are lowered once, together. The complete chair and console clear every screen throughout the 30 cm lens zoom. Mars docks beside the helm, 1.7 m from the eye and 43 degrees right, inside the seated view. His rack is a low 1.33 m docked stance so its top stays under the window sill line seen from the seat; his screen keeps its size and its zoom sightline.
- `CABIN_WALK` follows the pressure-shell footprint at standing head height, with 23 cm wall clearance and expanded furniture obstacles. This prevents a standing observer from clipping through the inward-leaning glass. Movement uses small swept steps. The floor is continuous at one height.
- Practical cabin lights use local attenuation without additional shadow maps. Exterior shadows continue through the existing renderer.

## Geometry budget

| Version | Exterior triangles / static draws | Interior triangles / static draws |
| --- | ---: | ---: |
| Original ship | 6,702 / 10 | 16,235 / 12 |
| First Asterline pass | 7,502 / 11 | 17,634 / 12 |
| Saucer and complete furniture | 15,170 / 13 | 16,394 / 12 |

Counts include markings and the combined Mars mesh, which the live cockpit replaces with animated slabs. Simplifying the millimetre-scale screen bezel bevels makes room for the complete chair and console without increasing the interior triangle budget.

The final live cockpit submitted 16,420 triangles in 23 draws. Chase view submitted 36,062–50,786 triangles in 33–41 draws, including shadow cascades and exhaust. On the development MacBook M2 Max, the 1440×900 review measured 59.5–60.6 fps at scale 1 across cockpit/chase at 40 M and 1500 M. Origin-relative model uploads matched at both distances, with zero static matrix drift. These are local measurements, not a guarantee for every GPU.

The final build and all 357 requested integration checks passed. Desktop and phone screenshots verified all six completed real-click zooms.

## Validation and review

Run `node test/ship-bridge.mjs` for geometry, pane planarity, collision routes, tilted-window metadata, screen sightlines, outward console top faces and finished floor bounds. Run `node test/ship-metrics.mjs` for live draw counts, frame cadence and near/far GPU matrix checks. It compares origin-relative model uploads at 40 M and 1500 M and checks static matrix drift.

Build with `npx vite build`. The integration check is:

```sh
TEST_PORT=5381 timeout 1200 node test/run.mjs flight physics host prologue travel galaxy-sync hud screens cockpit-live trace ui
```

`test/ship-shots.mjs` includes near and far chase, front three-quarter, side, engine and belly views. `test/cockpit-shots.mjs` includes desktop and phone seating, every screen zoom, the front promenade, aft cabin, actual opening, console front/side, chair rear, Mars from the seat side, Mars from the bow, and walking past him on the starboard aisle. Phone screenshot clicks first centre each screen above the thrust controls and assert that the real click completed its zoom. Set `SCREENS=none` to capture only architectural views; use `QS='&scale=1'` for full-resolution reviews.

Reviewed artifacts for this pass are in `/tmp/asterline2/`. Check logs use `/tmp/asterline2-*-final.log`. The earlier glass-card motion assertion adjustment remains in place: it checks vertical displacement and perspective scaling together. No live integration expectation was weakened in this follow-up; the geometry test now expects nineteen tilted panes instead of seven vertical panes and uses head clearance at the front glass.
