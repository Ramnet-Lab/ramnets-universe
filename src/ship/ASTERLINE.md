# Asterline 07

Asterline is an original observatory launch built entirely inside one circular dish, 18.4 metres in diameter. The circular bridge spans 17.8 metres at the floor. Nineteen planar windows wrap around its forward and side perimeter, leaning into a smooth, shallow ceramic dome. Circular armour courses, a central sensor island, flush radiator wells, a docking collar and folded landing gear follow the same footprint. Two heat-tinted engine bells are recessed into the aft rim; the surrounding armour joins them directly to the dish. Attitude jets and running lights sit along the circular edge. There are no separate propulsion pods or projecting aft fuselage.

The interior has a freestanding central helm, a bow promenade reached by either side aisle, a starboard Mars service bay, and a compact aft cabin inside the dish with a port lounge bench, systems lockers and docking hatch. A sealed engineering bulkhead separates the walking area from the recessed engines. The complete pilot chair has separate cushions, shoulder bolsters, arm controllers, a rear service shell, swivel pedestal and floor plate. The console has closed housings, access covers, vents and a central pedestal; its surfaces are visible from walking positions on every side. Blue bridge lights and warm aft task lights separate the spaces.

Everything is procedural. The exterior uses baked albedo/roughness and height-gradient/AO maps, procedural brushed metal and carbon surfaces, amber practical lights, running lights and animated exhaust. Ship markings use a single original canvas atlas. There are no downloaded models or image assets.

## Geometry contracts

- Coordinates are local metres, forward along -Z. `SEAT` converts hull coordinates to the eye-centred ship group. The existing engine handles floating-origin GPU uploads.
- The tidal endpoints remain -9 m and +9.4 m, matching the flight model. The outer dish is a radius-9.2 m circle centred at Z = 0.2 m. Engine exits are independently positioned at Z = 8.65 m; throat glow and exhaust use the same local coordinates as their bells.
- `shell()` and `cockpitWindows()` share nineteen planar openings. Each cached window includes its normal. `Cockpit.glassQuad()` intersects its rays with the actual tilted front plane, rather than assuming a constant Z plane.
- The six screen IDs, physical sizes and canvas resolutions remain unchanged. The console and bezels are lowered once, together. The complete chair and console clear every screen throughout the 30 cm lens zoom. Mars remains available by turning the seated view toward its side bay.
- `CABIN_WALK` follows the pressure-shell footprint at standing head height, with 23 cm wall clearance and expanded furniture obstacles. This prevents a standing observer from clipping through the inward-leaning glass. Movement uses small swept steps. The floor is continuous at one height.
- Practical cabin lights use local attenuation without additional shadow maps. Exterior shadows continue through the existing renderer.

## Geometry budget

| Version | Exterior triangles / static draws | Interior triangles / static draws |
| --- | ---: | ---: |
| Original ship | 6,702 / 10 | 16,235 / 12 |
| First Asterline pass | 7,502 / 11 | 17,634 / 12 |
| Earlier elliptical saucer and complete furniture | 15,170 / 13 | 16,394 / 12 |
| Circular dish with integrated engines | 16,558 / 13 | 19,064 / 12 |

Counts include markings and the combined Mars mesh, which the live cockpit replaces with animated slabs. The smooth dome adds geometry without adding draw calls. Both views remain below 20,000 static triangles; the exterior remains below the 14-draw review limit.

The final live cockpit submitted 19,090 triangles in 23 draws. Chase view submitted 36,734–52,798 triangles in 29–37 draws, including shadow cascades and exhaust. On the development MacBook M2 Max, the 1440×900 review measured 59.9–60.2 fps at scale 1 across cockpit/chase at 40 M and 1500 M. Origin-relative model uploads matched at both distances, with zero static matrix drift. These are local measurements, not a guarantee for every GPU.

The final build and all 357 requested integration checks passed. Desktop and phone screenshots verified all six completed real-click zooms.

## Validation and review

Run `node test/ship-bridge.mjs` for the circular bridge perimeter, containment of engines and every exterior component within the dish, pane planarity, collision routes, tilted-window metadata, screen sightlines, outward console top faces and finished floor bounds. Run `node test/ship-metrics.mjs` for live draw counts, frame cadence and near/far GPU matrix checks. It compares origin-relative model uploads at 40 M and 1500 M and checks static matrix drift.

Build with `npx vite build`. The integration check is:

```sh
TEST_PORT=5381 timeout 1200 node test/run.mjs flight physics host prologue travel galaxy-sync hud screens cockpit-live trace ui
```

`test/ship-shots.mjs` includes top and front silhouette checks, near and far chase, front three-quarter, side, engine and belly views. `test/cockpit-shots.mjs` includes desktop and phone seating, every screen zoom, the front promenade, aft cabin, actual opening, console front/side, chair rear and Mars bay. Phone screenshot clicks first centre each screen above the thrust controls and assert that the real click completed its zoom. Set `SCREENS=none` to capture only architectural views; use `QS='&scale=1'` for full-resolution reviews.

Reviewed artifacts for this pass are in `/tmp/asterline-circle/`. Check logs use `/tmp/asterline-circle-*-final.log`. No integration expectations changed in this pass. The geometry test adds circular footprint and engine containment assertions; the existing nineteen tilted panes, screen sizes, zoom sightlines and walking checks remain intact.
