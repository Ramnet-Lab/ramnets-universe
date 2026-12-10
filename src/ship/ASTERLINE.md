# Asterline 07

Asterline is an original observation ship with a 25.6 m circular saucer, a shallow ceramic dome, two tangent engine bodies and an inhabited aft spine. The two engine axes sit at X = ±12.35 m and their exits extend to Z = 24.6 m. The nose remains at Z = -9 m, giving a 33.6 m overall length. Swept roots blend the propulsion bodies into the saucer and aft hull. Dark radiator recesses, layered cowls, a raised command spine, sensor island, folded landing gear, running lights and orange practical strips give the exterior depth and scale.

The 24.9 m circular bridge has twenty-five planar panoramic window facets. The pilot chair and freestanding helm retain all six screen IDs, physical sizes, resolutions and zoom targets. Mars remains in its starboard service bay. The bow promenade remains accessible around either side of the helm.

Behind the bridge, a central corridor connects a port crew lounge, a starboard systems room, an engineering vestibule and an aft common room. All floors are step-free. Five automatic sliding doors open from either approach, hold while a person occupies the threshold and close after departure. Their actual opening fraction controls collision. Every leaf shares one mesh and one material draw; movement happens in local coordinates in the vertex shader.

## Materials

All assets are original and procedural. The exterior uses 2048×2048 albedo/roughness and height-gradient/AO maps, plus repeating heat-shield maps. Neutral ceramic panels have staggered radial joints, panel-to-panel roughness variation, fine wear and localized engine soot. Brushed metal, dark radiator surfaces, heat-tinted bells and animated exhaust provide contrasting finishes. The coated panoramic glass uses a shallow parallax deck treatment and subdued blue interior light.

The cabin uses acoustic panel perforations, brushed door leaves, upholstered seating and finer floor seams. Warm aft fixtures and cool bridge light use local attenuation and specular highlights. Analytic contact occlusion grounds furniture without additional shadow passes. Exterior shadows continue through the existing renderer. These are efficient realtime materials, not an offline path-traced render.

## Integration contracts

- Hull geometry stays in local metres. The seat offset converts it into eye-centred ship coordinates. The engine's floating render origin handles GPU model uploads.
- `shell()` and `cockpitWindows()` share twenty-five planar openings and cached normals. `Cockpit.glassQuad()` continues to intersect the tilted front pane.
- Screen IDs, dimensions, phone framing and 30 cm lens zoom are unchanged. CPU tests trace the full zoom path against opaque furniture.
- `CABIN_WALK` combines the circular head-clearance boundary with the aft extension. Static wall and furniture boxes include shoulder clearance; `ShipDoors` supplies moving threshold collision.
- `Cockpit.js` changes are limited to the floor extension, door collision and the door update hook. Picking, screen content and flight code are untouched.
- The flight model retains its reference length and dimensionless stretch progression. `ShipMaterials` maps that progression and proportional slide to the longer visual hull span, keeping the visible engine tails at the deformation anchor. Flight readouts remain based on the existing reference model.

## Geometry and validation

| Version | Exterior triangles / static draws | Interior triangles / static draws |
| --- | ---: | ---: |
| Previous circular dish | 16,558 / 13 | 19,064 / 12 |
| Tangent engines and aft deck | 19,714 / 13 | 21,614 / 13 |

Counts include markings and the combined Mars geometry, which the live cockpit replaces with animated slabs. The one additional interior draw renders all ten sliding leaves. The exterior remains below 20,000 triangles; the expanded inhabited deck uses a 23,000-triangle regression budget. The final live cockpit submits 21,640 triangles in 24 draws; chase submits 42,902–61,978 triangles in 29–37 draws, including shadows and exhaust.

On the development M2 Max at 1440×900, repeated full-resolution measurements were 59.2–60.2 fps across cockpit/chase at 40 M and 1500 M. Adaptive mode held 59.9–60.2 fps at scale 1. An earlier run during other GPU activity fell to 42–45 fps near the hole; these are local measurements rather than a guarantee under concurrent workloads. Near/far origin-relative matrices match, with zero measured static drift. The larger chase offset remains below 0.3 world units in the GPU upload.

Run `node test/ship-bridge.mjs` for geometry, silhouette bounds, window planarity, walking clearance and screen sightlines. `node test/ship-corridors.mjs` traverses every room and returns to the seat, then verifies door collision, both approach directions, hold-open behaviour and delayed closure. `test/ship-metrics.mjs` measures actual renderer submissions, presentation cadence and near/far GPU matrix stability.

Build and integration command:

```sh
npx vite build
TEST_PORT=5381 timeout 1200 node test/run.mjs flight physics host prologue travel galaxy-sync hud screens cockpit-live trace ui
```

Screenshot scripts include the top silhouette, front quarter, rear engines, near/far chase, desktop/phone seating, every screen zoom, front promenade, opening, door open/closed, corridor, crew room, systems room, engineering and aft common. Corridor screenshots use the real walking collision and door controller. `CLEAN=1` hides the ship screenshot legend; `QS='&scale=1'` captures full-resolution cockpit views.

The final build and all 357 requested integration checks passed. All twelve real-click desktop/phone zooms completed. The extended deck traversal, five-door safety checks and plunge/return review also passed.

Artifacts for this revision are in `/tmp/asterline-tangent/`; final check logs use `/tmp/asterline-tangent-*-final.log`. Geometry expectations changed for the actual new engine positions, larger envelope, twenty-five panes and expanded interior budget. The flight suite replaces its old equality between the engine exit and the shorter flight reference with checks of actual shader endpoints, proportional slide and reset history. No integration assertion was weakened.
