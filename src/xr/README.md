# VR

The app runs in a VR headset through WebXR with the WebXR/WebGPU binding: the same WebGPU renderer draws both eyes. There is no
WebGL path. Everything is in `src/xr/`; `app.xr` is the way in.

## Browsers

- Meta Quest Browser 156 or later ( Quest 3, Quest 3S, Quest Pro ): the binding is on.
- Chrome or Edge on Windows with a PC VR headset ( Quest Link, SteamVR / OpenXR ): turn on `chrome://flags/#webxr-webgpu-binding`.
- Not Firefox, not Safari, not macOS ( no WebXR immersive sessions there ).

The site embeds the view in an iframe, which needs `allow="xr-spatial-tracking"`. Outside the site, `/universe/?vr=1` shows the
Enter VR button; so does any page load where a headset and the binding are found.

## How it works

**Detection** ( `detect.js` ). Only where `XRGPUBinding` exists, or VR is asked for ( `?vr=1`, the host's message ), is
`navigator.xr.isSessionSupported( 'immersive-vr' )` asked. A headset with the binding makes both adapter requests ( `main.js` and
`GPU.init` ) ask for `xrCompatible: true`. Anywhere else nothing is asked and startup is as before. A headset is no promise of an
XR compatible adapter: when the GPU gives none, both ask again for an ordinary one, the desktop starts as usual and VR is marked
unavailable on that device ( the button greyed: "this GPU cannot drive the headset"; the host gets `unsupported` ).

**The session** ( `XR.js` ). `enter()` requests `immersive-vr` with `webgpu` required and `local-floor` optional, makes an
`XRGPUBinding` on the app's device, a projection layer in the binding's preferred colour format ( `rgba8unorm` or `bgra8unorm`;
anything else falls back to `rgba8unorm` ), and the reference space ( recentred: the head's position and yaw at rest are its origin ).
From then the session's animation frames drive `Engine`'s update ( `Engine.startXR` ) and the window loop draws nothing. A hidden
session ( the headset's system screen ) is a hidden tab: no frames, the clock restarts on return. On `end` ( the headset's exit,
Exit VR, a lost session ) the window loop, the post chain's settings, the camera's shape and the HUD's size are put back.
The host's pause stops the window loop as before; during VR the session keeps running and the pause applies when it ends.

**A frame.** The XR frame arrives: `app.xr.frame`, `head` and the views are updated. `App._frame` runs as on the desktop (
controls and panels read `app.xr` ) and sets the camera: that camera is the **rig**. `XRRender.renderStereo` then draws:

1. The bodies are placed at this frame's time ( `world.update`, once: it does not depend on the view ).
2. The HUD's view: the rig's pose with a fixed, symmetric 36° view stands in for the camera while the readouts, the planets' tags
   ( by projection ) and the nav lines are made, at the panel's size ( 1100 x 688 CSS px at 1.5 ). The panel is drawn once.
3. Each eye, in its own submit ( uniform buffers are written before a submit: two eyes in one would both get the second's camera ):
   the camera is rig x eye ( `XRView.transform`, metres, scaled to the world by the ship's scale, so the IPD is in ship metres ), the
   projection is the view's own ( its x / y terms, the engine's reversed depth with the app's near and far; the headset's depth
   range is not used ). The camera's `fov` and `aspect` cover the whole asymmetric view, for what reads them as a centred frustum.
   The tracer, the star field, the craft and the post chain render each eye into an app-owned texture. The HUD panel appears where
   the eye's ray meets its plane, 2.5 m in front of the rig. The finished eye is copied into its viewport in the projection layer.
   This avoids repeated images and blocky bands on Quest Browser 157 in the texture-array layout.

The rig is level: in the ship views it keeps the seat's ( or the camera's ) yaw in the craft's frame, in the free view the world's
yaw; pitch and roll come from the head alone. In the cockpit, `Cockpit.eyeView` holds the eye being drawn, and the view-shape
functions ( `fov`, `windowPolygon`, `_clipPlanes`, `glassBand`, `glassQuad`, `screenCenter` ) follow it.

**Nothing temporal crosses between the eyes.** No temporal upscale ( a spatial AA: FXAA or SMAA ), no jitter, no lens shift, no
motion blur, no GTAO temporal filter; the auto exposure meters once, after the last eye, so both eyes use the same exposure. The tracer runs one step budget.

## Quality

`app.xr.quality` is `'low'`, `'medium'` or `'high'`. Standalone headsets (Android, OculusBrowser, Quest, Pico or Wolvic in the
user agent) start on low and request 72 Hz if supported. PC VR starts on medium and keeps the headset's frame rate.
Changing quality recreates the projection layer at the next frame.

| quality | layer scale | tracer scale | steps | AA | AO |
| --- | --- | --- | --- | --- | --- |
| low | 0.6 | 0.5 | 200 | FXAA | off |
| medium | 0.75 | 0.6 | 300 | SMAA | off |
| high | 0.9 | 0.8 | 450 | SMAA | on, not temporal |

With adaptive quality on ( `app.adaptive` ), only the step budget moves, between half the quality's and all of it: down after 2 s over
90 % of the frame budget, up after 6 s under 60 %, 3 s at least between changes. The budget is the session's `frameRate`, else 72 Hz
on standalone headsets and 90 Hz elsewhere.

## Entering

- Embedded: the host sends `{ type: 'ramnet:vr', enter: true }` with its Engage click; Chromium passes the click's activation to
  the same-origin view, which enters at once. Without it the view answers `click` and shows its own Enter VR button: one click
  enters.
- The view answers `{ type: 'ramnet:vr', state, message? }`: `on`; `off` ( the headset's exit, Exit VR, a lost session ); `click`;
  `failed` ( `message`: the error's name and text ); `unsupported` ( no headset, or no binding ).
- Not embedded: the button ( `XRButton.js` ), shown with `?vr=1` or a headset with the binding. It reads Exit VR while in VR. Where
  VR cannot start ( no headset, no binding, a GPU with no XR compatible adapter, a headset plugged in after the page started ) it is
  greyed with the reason; a failed start keeps it clickable with the error beside it.

## `app.xr`

```js
app.xr.supported            // { headset, binding }: at startup ( where VR can be wanted ) and on navigator.xr's devicechange
app.xr.active               // a session runs
app.xr.session              // the XRSession, or null
app.xr.refSpace             // the reference space, recentred ( rest pose at its origin )
app.xr.frame                // this XR frame: valid only during App._frame
app.xr.head                 // { position: Vector3, quaternion: Quaternion }: the head in refSpace ( metres, from the rig's eye point ); identity when not active
app.xr.quality              // 'low' | 'medium' | 'high', settable
app.xr.inputSources()       // the session's XRInputSources ( [] when not active )
app.xr.poseToWorld( pose, outOrigin, outDir, outQuat? )   // an XRPose in refSpace -> a point and its -Z direction: cockpit pick space
                            // ( ship metres, as Cockpit._ray ) while seated or walking in the cockpit view, world space otherwise. false for null
app.xr.enter()              // Promise<boolean>: needs user activation
app.xr.exit()
app.xr.recenter()           // the head's position and yaw now become the rest pose ( at the next frame )
app.xr.addEventListener( 'start' | 'end', fn )
// beyond the contract:
app.xr.eyeSize()            // [ width, height ] of an eye's texture
app.xr.frameMs()            // the frame budget ( ms )
app.xr.rigShip( p, q ), app.xr.rigWorld( p, q )            // the rig in cockpit space ( or null ) and in the world
app.xr.views                // this frame's eyes: { eye, proj, position, quaternion } ( refSpace, metres )
app.xr.panelFree            // the HUD panel's free gap, CSS px ( the edge chevron's bounds )
```

## Testing with the fake headset

`test/xr/xr-mock.js` is a fake headset for headless Chrome: WebXR and the binding on the page's real WebGPU device, faithful to the
specs where the app can tell ( user activation, feature checks, frames valid only in their callback, a texture-array layer, an
xrCompatible adapter ). Inject it before the app loads:

```js
await page.evaluateOnNewDocument( readFileSync( 'test/xr/xr-mock.js', 'utf8' ) );   // add 'window.__xrMockOptions = { ... };' in front for options
```

Options: `headset`, `binding`, `requireActivation` ( default true ), `frameRate` ( 72 ), `eye` ( [ 2064, 2208 ], Quest 3 ), `layout`
( `'array'` or `'shared'`: both eyes side by side in one texture ), `format` ( `'rgba8unorm'` ), `xrAdapter` ( false: no XR
compatible adapter ), `deny` ( requestSession refuses with NotAllowedError even after a click ), `unequal` ( the right eye's
viewport 90 % of the left's ). In the shared layout `textureWidth` is the backing texture's ( both eyes ). With `binding: false` a native `XRGPUBinding` is hidden too. The hook `window.__xrMock`:
`setHead( p, q )`, `setController( hand, { position, orientation, buttons, axes } )`, `setVisibility( state )`, `setTracking( on )`, `resetSpace()` ( the system's recentre: each base reference space fires 'reset' ), `endSession()`,
`deviceChange( headset )`, `frames`, `draws` ( frames with each eye copied ), `layerRenderPasses`, `readEyes( maxWidth )` ( both eyes as PNG data
URLs, from the layer the compositor shows, one frame ), `haptics` ( every pulse ), `staleWrites` ( writes into a layer not yet in the
render state ), `session`, `layer`, `lastViews`.

Note that puppeteer's `page.evaluate` carries a user gesture: an `enter()` from it has activation.

- `node test/vr-render.mjs [outDir]` ( `LAYOUT=shared` for one wide texture ): both eyes every frame, the projections, the
  disparity, the HUD panel, its cues and the crisp screens in both eyes, the frame's order, quality, visibility, tracking loss,
  recentring, levelling, controller poses, no WebGPU errors, Exit VR restoring the desktop ( also after a resize and a view switch ),
  the host messages ( a late one too ), no headset, no XR compatible adapter, and the Ranger on the desktop and in VR. Saves
  side-by-side eye images.
- `node test/xr/bench.mjs vr` and `node test/xr/bench.mjs desktop`: GPU time per stereo frame for each quality ( both eyes of one
  XR frame summed ), and per desktop frame at `?scale=1`.
- `node test/xr/desktop-pixels.mjs <dir>` ( `BASE=<dir>` to compare ): a pinned desktop frame, for a before-and-after check.

The mock never ships: nothing under `src/` imports it.
