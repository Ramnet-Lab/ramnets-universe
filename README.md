# Ramnets Universe

Ramnets Universe turns RamNet's public GitHub (https://github.com/Ramnet-Lab) into a spinning black hole you can fly around in the browser. Each repository is a planet, bent and smeared by gravitational lensing as it passes behind the hole. The accounts that RamNet follows are other systems, reached through wormholes. You sit in a ship's cockpit with a co-pilot named Mars, who reads out recent activity from the account.

Live: https://ghzgod.github.io/ramnets-universe/

## Controls

| Input | What it does |
| --- | --- |
| W A S D | Fly (explore view). In the ship, W thrusts forward and S backward at the throttle setting (a tap gives a short pulse), A and D roll |
| [ / ] | Ship throttle down / up: 1, 2, 5, 10, 25, 50 or 100 %, starting at 10 % (also: click the bar on the cockpit's FLIGHT screen). Kept for the visit |
| Caps Lock | While on, W and S fire at a tenth of the throttle setting, for fine orbit corrections |
| Q / E, Space | Down and up in the explore view |
| Shift | Fast in the explore view, afterburner in the ship (always full thrust) |
| Mouse drag | Look around. In the chase view the mouse steers; in the cockpit, drag to turn your head |
| Arrow keys | Steer the ship. Up pushes the nose down and Down pulls it up, like a flight stick; Left and Right turn |
| Mouse wheel | Scrolls the screen you are pointing at in the cockpit |
| Click Mars in the cockpit | Click Mars in the cockpit to hear him. The first time loads his voice (about 90 MB, once); lines stay text if it cannot load |
| M in the cockpit, or TALK on his screen | Tap to type to Mars (Enter sends, Esc closes). Hold M, or hold the microphone button in the box, to speak to him; release to send. See "Talking with Mars" below |
| 1, 2, 3 | Cockpit, chase and explore views |
| C | Cycle explore, chase, cockpit |
| 0 | Return home (when you are in another system) |
| G | Open or close the galaxy chart. Its Gravitational anomalies tab lists this system's wormholes and every black-hole system; Jump goes there at once, Target selects a wormhole here and lays in the course |
| F or Enter | Fly to the selected repository |
| F in the cockpit | Stand up and walk the cabin (W A S D, mouse to look, Shift to run, click what the centre dot is on); F again to sit down: at the science station when you stand beside it, else at the helm |
| Science station | The second seat on the bridge, to starboard of the pilot chair: walk up to it and press F to sit. Its desk carries the SPECTRUM, EO/IR and RADIO monitors and the TARGET strip, with a small radio telescope model that swings to where the dish points. Drag to look round the station, click a screen to use it (and to zoom in on it; Esc backs out), the wheel zooms the spectrum, image or sky. The pilot's flight controls are off at this seat (the autopilot keeps flying a transfer); F stands you up |
| Chart table | The pool-table sized holographic chart table behind the pilot chair: walk up to either long rail and click its lit buttons with the centre dot (or the free mouse). GALAXY / SYSTEM switches between this system and the 3D galaxy map, ZOOM + / -, FIT, CENTER (keeps the picked planet or system in the middle while you zoom), ROT L / R and RESET work the view; the hologram fills the space up to the ceiling, and CENTER slides the map under the target without bending its orbits. With a planet picked: TARGET, PLOT, ENGAGE (sits you down and flies the transfer), WARP and CANCEL. In the galaxy: click a system, then JUMP, or BACK. ANOMALIES lists black holes and wormholes. Point at a planet to see its name, click to pick it; the wheel zooms about the pointer. Hold GRAB (the rail button, Z, or the mouse on the hologram) and drag to move it, Shift-drag or right-drag to lift it, Alt-drag or Q / E to turn and tilt it |
| Wormholes | Click one (in the view, on the NAV screen, or in the ANOMALIES tab of the cockpit's WORLDS screen) to select it like a planet: its card says where it leads, and Fly to, the autopilot and Warp work as for a planet. Flying into the throat takes the jump; Jump now on the card jumps at once (not during the opening or another jump) |
| T | Orbit autopilot: fly a transfer to the target (the selected planet) and match its orbit. Any flight key, or T again, takes back the controls |
| N | Place a maneuver node at the next periapsis or apoapsis (press again to cycle); X deletes it. The NODE button on the NAV screen does the same, and a click on the predicted path in the zoomed NAV screen puts the node there |
| V, = / - | Pick the node's handle (prograde, normal, radial) and add or take away delta-v; a new node has none until you do. The NAV screen's - / + buttons do the same, and it shows the planned path dashed |
| B | Let the autopilot fly the node's burn (or burn it yourself with W and Shift on the guide) |
| R | Reset: after a confirmation, the ship returns to its starting orbit and the view to its opening pose |
| Up / Down | Step through the repository list (explore view) |
| Esc | Clear the selection, or leave the galaxy chart |
| H | Hide or show the interface |
| Space | On the "past the event horizon" screen, return to the start orbit |
| Touch | One finger looks (or steers the ship), two fingers pinch to fly and pan. In the ship, hold Thrust, Boost or Reverse |

The interface also has a volume slider and a black hole spin slider (0 to 0.998, starting at 0.94).

## The physics in plain words

The black hole is a rotating (Kerr) one, and every pixel is a light ray traced backwards from the camera through the Kerr metric in Kerr-Schild coordinates. Those coordinates stay smooth across the horizon, so rays and the ship can fall straight in without the maths breaking down. The bright accretion disk is lit by its own temperature, peaking at 9000 K, and its colour and brightness are shifted by the motion of the gas (Doppler) and by climbing out of the hole's gravity (gravitational redshift), so the side turning toward you looks brighter and bluer. The hole is set to 100 million solar masses. The ship's own clock and the clock far away run at different rates, and the readouts show both; deep in the well the ship clock runs slow compared with the outside one. For a hole this heavy the horizon crossing is gentle, because the tidal pull across the ship at the horizon is small. Once inside, the pull grows toward the singularity and the hull is stretched along its length. In the simulation that ends about 8 seconds of ship time after the crossing, at which point the ship clock stops and the screen tells you that outside, that moment never arrives. The spin slider changes the horizon radius, the innermost stable orbit and the disk, so you can compare a slowly turning hole with a nearly maximal one.

## Talking with Mars

In the cockpit you can talk with Mars, typed or spoken, and everything runs in your browser: nothing you say leaves the page. Tap M (or press TALK on his screen) to open a text box; hold M, or hold the microphone button, to speak. His answers stream onto his screen and as captions, and he says them out loud with his usual voice (captions only when Sound is off). He answers from what the ship knows right now: the system you are in, its planets (repositories), the selected planet and its project card, speed, distance from the black hole, the orbit's periapsis, apoapsis and eccentricity, the target, the autopilot and the size of the galaxy. Questions about those numbers, and about a planet you name, are answered straight from the live state without the model, so they are exact and instant; the model handles the rest of the conversation, and when the answer is not there he says he does not know. A few plain requests he carries out himself: "select kerr-notes", "fly to dotfiles", "start the transfer", "autopilot off", "turn the HUD off".

Nothing is downloaded on a visit. His voice (about 90 MB) loads with his first spoken reply, as when you click him. The language model loads on the first question the ship's numbers cannot answer, once, and the browser keeps it: SmolLM2-360M-Instruct (about 390 MB), on the GPU through WebGPU, or on the CPU where WebGPU is missing (much slower there). The first push-to-talk also loads Whisper base.en (about 80 MB) for speech to text; the browser asks for the microphone then, and only then. His screen shows "warming up" with a percentage while a model loads. If a model cannot load he says so and stays text only. Add `?marsllm=smol-wasm` to the address to force the CPU.

## VR

Ramnets Universe also runs in a VR headset, through WebXR and its WebGPU binding. It works in Meta Quest Browser 156 or later with WebGPU in WebXR turned on, and in Chrome or Edge on Windows with a PC VR headset once chrome://flags/#webxr-webgpu-binding is on. It does not work in Firefox, in Safari or on macOS. With a headset connected, the Engage page shows a VR headset option under the ships: tick it, then Engage. Without the Engage page, open the app with `?vr=1` and press Enter VR. If the view asks, one click on its Enter VR button starts the session. The HUD floats on a panel in front of your seat. The picture starts at low quality on Quest and at medium on a PC, and the VR menu changes it. A keyboard still works alongside the controllers.

| Controller | What it does |
| --- | --- |
| Left stick | On foot, walk the way your head faces; press it to toggle run. At the helm, throttle (forward and back) and roll (left and right) |
| Right stick | On foot, snap turn 30°, or scroll the screen your right laser is on when it is within reach. At the helm, pitch and yaw like a flight stick: forward pushes the nose down. Press it to recenter |
| Grip | At the helm, the left grip is the afterburner. At the chart table, hold either grip and move that hand to pan the hologram; the right stick turns it |
| Trigger | Click or drag what the laser points at: the cockpit screens, the chart table and the lounge TV. Lasers stop at walls |
| A | Interact: sit down, stand up beside a seat, or use the walk-up prompt |
| B | Close the VR menu; otherwise go back or stand up, as Esc does |
| X (hold) | Talk to Mars |
| Y | Open or close the VR menu where you are looking: Resume, Recenter, quality (Low, Medium, High), planet labels, the controls, and Exit VR |

In a seat that does not fly, such as the science station or the lounge sofa, either stick scrolls the screen its hand's laser is on. The walk-up prompts, autopilot and warp buttons, project cards, flight status and Mars's captions appear on panels in the cockpit, where the lasers can use them. A project link opens in a new browser tab where the browser allows it; otherwise the card shows its address, to open after VR.

VR covers the Asterline in full. In the Ranger, VR draws the cabin and flies, and the sticks, the grip, A, B, X and recenter work, but its screens do not take the lasers and it has no VR menu yet. Leave with the headset's own button. The explore and chase views have no VR panels either.

## Requirements

A browser with WebGPU, such as a recent Chrome or Edge on desktop. Without WebGPU the page shows a plain list of every project instead of the simulation. VR needs a headset and one of the browsers listed under VR.

## Run locally

```
npm install
npm run dev
```

The dev server listens on http://127.0.0.1:5190. `npm run build` makes a production build and `npm run preview` serves it on port 5191.

`npm test` runs the physics checks in a headless browser. Other scripts: `npm run test:data` (data files) and `npm run test:trace` (the ray tracer). The full suite is in `test/`; `node test/run.mjs` takes the names of the groups to run.

## Data

The repository list and the follow graph are static files in `public/data/`: `home.json` (the account and its repositories) and `graph.json` (the follow graph, copied from https://ramnet-lab.github.io/graph.json). `tools/snapshot.mjs` builds them with `GH_TOKEN=... node tools/snapshot.mjs`, which reads the public GitHub API. The workflow `.github/workflows/data.yml` runs it every day at 06:17 UTC (and on demand), commits `public/data` if anything changed, and the Pages workflow then redeploys the site.

## Credits

Full list in [CREDITS.md](CREDITS.md).

- Engine: [Tidewater](https://github.com/dgreenheck/tidewater) by Dan Greenheck, MIT licence (`third_party/tidewater/LICENSE`). `src/engine` is upstream commit `4811ba4` plus our floating-origin blocks, marked `// ramnet: floating origin`; `third_party/tidewater/UPSTREAM` lists the vendored and derived files, and `node tools/tidewater-sync.mjs [ref]` diffs `src/engine` against upstream.
- NASA SVS Deep Star Maps 2020, public domain: https://svs.gsfc.nasa.gov/4851
- Yale Bright Star Catalog, 5th revised edition, public domain: http://tdc-www.harvard.edu/catalogs/bsc5.html
- Music by Kevin MacLeod (incompetech.com), CC BY 4.0: "Immersed", "Mirage", "Eternal Hope".
- Fonts, SIL Open Font License 1.1 (`public/fonts/OFL.txt`): Michroma, Barlow, Martian Mono, VT323, Doto, Archivo.
- ghzgod's rack in the engineering bay: rack design after ghzgod's splash page https://ghzgod.github.io/; the projects, their text, screenshots and icons are his work.
- Holo browser sound on browsers without WebCodecs' AudioDecoder: [opus-decoder](https://github.com/eshaz/wasm-audio-decoders/tree/main/src/opus-decoder) by Ethan Halsall, MIT licence, built from [libopus](https://opus-codec.org/) (BSD 3-clause). Loaded only when needed, in its own chunk.
- Mars' voice and conversation models, fetched from the Hugging Face hub on first use and not bundled: Kokoro-82M and SmolLM2-360M-Instruct (Apache 2.0), Whisper base.en (MIT).

## License

No license file yet.
