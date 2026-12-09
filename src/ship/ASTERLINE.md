# Asterline 07

Asterline is an original observatory launch built around a broad, seven-pane observation bow. Slate composite armour, copper service bands, exposed aft cooling beds and three short fusion bells form its exterior design. The interior has a freestanding central helm, a bow promenade reached by either side aisle, a port lounge bench, a starboard systems bay and an aft docking hatch. Blue bridge lights and warm aft task lights separate the two spaces.

Everything is procedural. The exterior uses baked albedo/roughness and height-gradient/AO maps, procedural metal and carbon surfaces, emissive running lights and animated exhaust. Ship markings use a single original canvas atlas. There are no downloaded models or image assets.

## Geometry contracts

- Coordinates are local metres, forward along -Z. `SEAT` converts hull coordinates to the eye-centred ship group. The existing engine handles floating-origin GPU uploads.
- The tidal endpoints remain -9 m and +9.4 m. Do not change them independently of the flight model.
- `shell()` and `cockpitWindows()` share the same seven planar openings. The front pane has constant Z for `Cockpit.glassQuad()`.
- The six screen IDs, physical sizes and canvas resolutions remain unchanged. The console and bezels are lowered once, together. The armrest clears every screen through the 30 cm lens zoom.
- `CABIN_WALK` follows the concave pressure-shell perimeter with 23 cm wall clearance and expanded furniture obstacles. Movement uses small swept steps. The floor is continuous at one height.
- Practical cabin lights use local attenuation without additional shadow maps. Exterior shadows continue through the existing renderer.

## Budget and validation

Static exterior geometry grew from 6,702 triangles in 10 draws to 7,502 triangles in 11 draws, including the markings. Static interior geometry grew from 16,235 triangles in 12 draws to 17,634 triangles in 12 draws. These counts include the combined Mars mesh, which the live cockpit replaces with its animated slabs.

The live cockpit submitted 17,660 triangles in 23 draws. Chase view submitted 20,990–28,310 triangles in 30–37 draws, including the updated shadow cascades and idle exhaust. On the development MacBook's M2 Max, the 1440×900 review measured approximately 60 fps at resolution scale 1 at both 40 M and 1500 M. These are local measurements, not a guarantee for every GPU.

Run `node test/ship-bridge.mjs` for geometry, pane planarity, collision routes and screen sightlines. Run `node test/ship-metrics.mjs` for live draw counts, frame cadence and near/far GPU matrix checks. The latter confirmed zero static matrix drift and matching origin-relative model uploads at 40 M and 1500 M.

`test/ship-shots.mjs` includes near and far chase views and enables the exterior for its free-camera review shots. `test/cockpit-shots.mjs` includes desktop and phone seating, all screen zooms, the front promenade, aft cabin and the actual opening. Set `SCREENS=none` to capture only architectural views.

The existing glass-card motion assertion in `test/cockpit-live.js` now checks a smaller vertical displacement together with a perspective scale change. The taller front pane changes the card's initial position, so yaw and pitch partly cancel vertically; the old cabin's fixed 5 px threshold no longer describes that projection.
