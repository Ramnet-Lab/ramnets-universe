# Holo kit

The holo kit holds the parts of the holo browser desk (`src/cockpit/HoloBrowser.js`) that other stations reuse:

- panes projected above a desk and drawn by the post's hologram overlay;
- a projector bar with a beam;
- a smoked projection glass desk top;
- pads of light on the desk (keys, toggles, sliders and dials);
- the seat and the real keyboard while seated.

Import everything from `src/cockpit/holo/index.js`.

All positions are in **eye space**: metres from the pilot's eye, with +x to starboard, +y up and −z forward. Hull metres minus `SEAT` give eye space.

## A station in five steps

```js
import { HoloStation, KeyPad, qwerty, stationFrame, paneQuad, deskQuad, padRect, glassRing, projectorBar, K, SANS, MONO, paneField, paneFrame } from './holo/index.js';

const F = stationFrame( base, yaw );               // base: the floor point under the chair ( eye space ); yaw: radians, as layout.js HOLO_BROWSER.yaw
const eye = new Vector3( 0, 1.66, - 0.2 );         // the seated eye in F's coordinates
const st = new HoloStation( app, { name: 'nav', prefix: 'nav_', seat: {
	eye: F.at( eye.x, eye.y, eye.z ), yaw: - yaw, pitch, yawLim, pitchMin, pitchMax,   // radians
	base, sitR: 1.9, nearR: 3.5, standAt: F.at( 0, 0, 0.95 ) } } );

// 1. screens: any Screen subclass ( paint( ctx ), hit( u, v ), hover( u, v ), wheel( dy ), update( dt ) )
const pad = new KeyPad( { width: 1120, height: 400, items: [ ...qwerty().items, { type: 'key', id: 'SCAN', label: 'SCAN', x, y, w, h } ], legend: 'NAV' } );
st.mount( {
	main: { screen: myPane, quad: paneQuad( F, eye, [ 0, - 8, 0.95, 1.75 ], [ 1536, 800 ] ) },     // [ yaw°, elevation°, distance, width ]
	left: { screen: other, quad: paneQuad( F, eye, [ - 40, - 6, 0.9, 1.0 ], [ 1024, 640 ] ) },
	pad:  { screen: pad, quad: deskQuad( F, eye, [ 0, 0.5, 0.6 ], [ 1120, 400 ], deskTopY ), desk: true },
}, { act: ( action, key ) => {}, beams: { main: [ barA, barB ] } } );

// 2. the desk top's glass, with the pad's spill of light
const { geometry, edges } = glassRing( F, eye, { rIn, rOut, span, y: deskTopY } );
st.glass( { geometry, edges, pads: [ padRect( F, eye, quadOfPad ) ] } );

// 3. the projector bar, into your desk's Soup ( the cabin frame material; trim / knob are its colour codes )
projectorBar( soup, barA, barB, F.back, { trim: [ 1, 0, 0 ], knob: [ 2, 0, 0 ], deskY: deskTopEyeY } );

// 4. the real keyboard while seated ( Escape is handled: it unzooms, then stands up )
st.keyboard( { onKey: ( e ) => myPane.key( e ), pad } );

// 5. each cockpit frame
st.frame( dt );
```

## Files

**`HoloStation.js`** wires one station:

- `new HoloStation( app, { name, prefix, seat } )`. The station is seated as `cockpit.station === name`. F sits there when within `sitR`, and Esc stands up to `standAt`.
- `mount( { key: { screen, quad, desk? } }, { act, beams } )` turns each screen into the cockpit screen `prefix + key`, drawn as a hologram. A non-desk pane gets a scrim behind it, plus a beam if `beams[ key ] = [ a, b ]` (the projector bar's ends).
  - A click on any mounted screen calls `act( action, key )` inside the click's event, and the App never sees it.
  - Screens update and repaint only while `near`, after a first picture.
  - A screen with a `direct` field gets `true` while seated or zoomed onto it.
- `glass( { geometry, edges, shape, pads } )` and `add( mesh )` add further meshes; each tracks the exposure if its material has a gain.
- `keyboard( { onKey, pad, paste, mods, alts } )` captures the real keyboard only while seated here.
  - Form fields and F1–F12 pass through.
  - Ctrl or Cmd combinations pass unless `mods` (a RegExp on `e.key`) takes them; Alt combinations likewise with `alts`.
  - Each taken key lights `pad`'s key with the same `e.code`.
- `frame( dt )`. When far away, this costs one distance check. When near, it sets the gains and `direct`.
- `near`, `seated`, `key( e )`, `escape()`, `dispose()`.
- Its fields `meshes` and `holo` list the meshes.

**`KeyPad.js`** is a pad of light, and a `Screen`:

- Items, in canvas px:
  - `{ type: 'key', id, label, x, y, w, h, alt?, emit? }`
  - `{ type: 'toggle', id, label, x, y, w, h, on }`
  - `{ type: 'slider', id, label, x, y, w, h, min, max, step, value }`
  - `{ type: 'dial', id, label, x, y, r, min, max, step, value, wrap? }`
  - `{ type: 'text', text, x, y, size }`
- A key's `id` is its `KeyboardEvent.code` (`KeyA`, `Enter`) or your own (`SCAN`).
- `onKey( e )` receives `e = { key, code, id, shift, ctrl, meta, alt, desk }`, and `onChange( id, value, item )` fires when a control changes.
- `light( id )`, `set( id, v )`, `get( id )`.
- The wheel over a slider or dial steps it.
- `qwerty( { x0, y0, u, gap, row, bottom } )` returns the browser's QWERTY block as items, plus its width and height.
- Override `paintItem( ctx, it )` to restyle an item.

**`style.js`** is the hologram look for pane canvases. Paint with these and your panes match the browser:

- `K` (palette), `TOK` (syntax colours), `SANS( px, weight )` and `MONO( px, weight )`;
- `rr()` (rounded-rect path);
- `paneField( ctx, W, H )` (the tinted field, painted first) and `paneFrame( ctx, W, H )` (edge and corner ticks, painted last);
- `button( ctx, x, y, w, h, label, { hov, on, dim } )`.

On an additive hologram, dark is see-through and alpha is strength.

**`geometry.js`** holds the station frame and the quads:

- `stationFrame( base, yaw )` returns `{ right, up, back, at( x, y, z ) }`.
- `paneQuad( F, eye, [ yaw°, elev°, dist, width ], [ cw, ch ] )` gives a standing pane facing the eye.
- `rakedQuad( F, eye, [ yaw°, dist, width ], [ cw, ch ], deskY, rake° )` gives a pane leaning back with its bottom edge on the desk.
- `deskQuad( F, eye, [ yaw°, dist, width ], [ cw, ch ], deskY )` gives a pad lying on the desk.
- `padRect( F, eye, quad )` gives a pad's spill rectangle for a ring glass.
- `glassRing( F, eye, { rIn, rOut, span, y } )` and `glassRect( near, right, away, w, d )` give `{ geometry, edges }`.
- `projectorBar( soup, a, b, toward, { trim, knob, deskY, pad } )` builds the bar into a Soup.
- `beamGeometry`, `scrimGeometry` and `sheet` are lower-level helpers.

**`materials.js`** provides `holoMaterial( name, tex, { desk, gain, deep } )`, `beamMaterial( { gain } )`, `scrimMaterial( { dark } )` and `glassMaterial( { shape, edges, pads } )`.

- `deep` (0 to 1, default 0) sinks a canvas' dim field toward clear glass and keeps its bright content: for panes over a lit wall, where the eye's exposure leaves the painted field milky. The crew stations use 1.
- A beam's `gain` (default 1) strengthens it where a lit room would drown it; the crew stations use 6.
- A scrim's `dark` (default 0.85) is its opacity; the crew stations use 0.97 in front of the sunlit bulkhead.

- `shape` is one of three:
  - `'ring'`: uv = (angle, radius) about the eye.
  - `'rect'`: uv = metres across and away.
  - `'free'`: a strip you build (a swept desk top), with uv in plan metres and a vec4 `color` attribute of ( across 0..width, width, along 0..length, length ) in metres, so the rim follows its four edges.
- Up to four pad spill rectangles.

**`exposure.js`** has `adapt( app, dt )`, which reads back the auto exposure for all stations, four times a second and only while some station is near. `HoloStation.frame` calls it.

## The main viewer

`src/cockpit/MainViewer.js` is built from this kit's materials but is not a station. Every screen added through `Cockpit._addScreen` gets a PASS TO MAIN VIEWER tab above its top-right corner. Pressing it projects that screen in the windshield before the helm seat, from the lens under the helm's overhead lamp. The picture samples the screen's own texture, so there is no copy or second render. Only one source shows at a time. The helm's CLEAR MAIN VIEWER tab or the U key clears it. While a screen is on the viewer, `viewer.feeds( k )` keeps it updating and uploading even when nobody is near its station.

## Cost

- A far station costs one distance check a frame, and its canvases neither repaint nor upload.
- A near station repaints a canvas only when it is dirty: the browser's pane takes 0.1 ms and its keys 0.1 ms.
- There is one exposure readback, shared by all stations.
- Each pane is three draws (pane, scrim, beam). The glass and pad are one draw each.
