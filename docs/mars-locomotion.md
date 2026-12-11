# TARS on foot: locomotion design note

TARS ( ghzgod's model, `public/tars/tars.glb` ) is a column of four steel bars, 1.83 m tall, 0.218 m wide, 0.23 m deep,
12.5 mm seams, each bar split into a top and a bottom half at a hinge 0.8235 m above the floor (45% of the height). The
code still calls him Mars (`src/mars/*`, layout `MARS`); the figures below were first worked out for the smaller Mars
slabs (1.33 m, hip 0.74 m) and carry over with the hip at the hinge. This note sets out how a robot of that type can move,
and what the code in `src/mars/MarsGait.js` does.

## What the research says about this robot type

- The best-known screen example was a practical rig of four side-by-side columns, about 90 kg, worked by a performer
  with hydraulic assistance; most of its on-screen motion was real, and effects work added the rest. Its columns turn
  about a shared hip axle and can also shift along their length.
- A research replica (TARS3D, Sripada and Warrier, arXiv 2510.05001, 2025) gives the mechanics in numbers: four legs
  with one hip rotation each (about ±150°) and one telescoping (prismatic) extension each, so eight joints. Walking
  runs in four phases: outer pair in stance while the inner pair swings, then the inner pair in stance while the outer
  pair swings. A short extension of the stance leg supplies the energy on level ground. The real machine also rolls:
  the four legs splay into an eight-spoke rimless wheel, and it rolls about three times as fast as it walks.
- Flat feet lose all their angular momentum at each heel strike, which is why the replica's rolling mode needed
  curved feet. A flat foot can still walk if it rocks heel-to-toe over its edges.
- There is no dedicated turning joint. Heading drifts on rough ground and is corrected by uneven steps.

## Mars' mechanics

**Joints.** One hip axle runs across all four bars at the hinge, 0.8235 m above the floor. Each slab pitches
about that axle and slides along its own length on a short telescoping rail (-80 mm to +20 mm). The two outer slabs are
yoked as one leg pair and the two inner slabs as the other. Each pair pitches as one; each slab still has its own rail.

**Why pairs.** The outer pair stands 0.69 m apart and the inner pair 0.23 m apart, both centred on the body. Whichever pair
is planted, its two feet straddle the centre of mass, so the body never needs to sway sideways. Walking is purely
sagittal: a compass gait on two interleaved legs.

**Which slabs bear weight.** Weight alternates between the pairs. While one pair stands, the other is lifted by
retracting it up its rails (up to 45 mm of toe clearance) and swung through. The stance pair carries the whole body
from one double-support pose to the next.

**Foot contact.** A bar's sole is flat (0.218 x 0.23 m). In stance it rocks over its edges rather than sliding: it lands
on its rear (heel) edge with the slab leaning back, rolls flat as the hip passes over it, and rotates on its front
(toe) edge as the hip moves ahead. The edge it rests on stays fixed on the floor, so the contact never slips. The swing
foot lifts straight up before it travels and sets straight down after it, so it never scuffs.

**Centre of mass.** The hip rides an inverted-pendulum arc over the stance edge: highest when the stance pair is upright,
lowest at double support. With a 0.82 m leg and a 14° stance angle the hip bobs about 25 mm per step. The stance pair also
extends up to 8 mm along its rails through mid-stance (the push-off of the replica), which keeps the bob mechanical
rather than bouncy.

**Counter-swing.** Above the hip the slabs keep going: as a pair's foot swings forward its upper part swings back, so
the two pairs scissor about the axle like a pair of shears. The upper body's mass moves against the legs', which damps
pitching of the body as a whole. Nothing else counter-balances.

**Timing.** One step is one stance of one pair: about 0.62 s at cruise, with a 70 ms double-support dwell at each foot
strike (the stop-and-load beat that makes heavy machines read as heavy). The hip speeds up and slows down through each
step rather than gliding.

**Speed range.** Stance angle sets step length: 6° (0.17 m steps, shuffling) to 16° (0.45 m). Cruise is 14°, about
0.6 m/s. A brisk pace for long open runs shortens the step time to 0.48 s, about 0.85 m/s. The player walks at 1.4 m/s
and runs at 2.6, so Mars trails but keeps up when the player strolls.

**Starts and stops.** From standing, the first step is a half step (stance from upright to 14°, swing pair from upright
to -14°); the last step mirrors it and ends with the swing pair landing beside the stance pair. Step lengths are solved
so the body stops exactly on its waypoint. At rest the rails take the load with a small damped dip (about 6 mm, settling
in under half a second), and the pairs come square.

**Turning in place.** A rigid axle cannot yaw while two separated feet are planted without one of them scrubbing. Mars
turns on the inner pair instead: the outer pair lifts 30 mm, the body spins about its own vertical centre line on the
inner pair's joined soles (the two inner soles meet on that line, 4 mm apart, so the spin is a pivot on the spot rather
than a drag), then the outer pair sets down. Turns are taken in increments of up to 60° at about 110°/s, with a settle
between increments. Paths are therefore straight legs joined by pivot turns: Mars stops, turns, walks.

**Walking backwards.** The same gait run in reverse; used to back out of the dock and for a short step back when the
target is behind him.

**Docked pose.** Standing pose and docked pose are the same: both pairs upright, every sole flat on the floor, rails
at zero. The dock stands beside the helm's starboard wing, 1.7 m from the pilot's eye and 43 degrees right of the bow, in the seated forward view. It is two guide posts either side of him with nothing spanning between them (the old cradle's rails would
have blocked him), tucked into the corner of the helm console. Undocking is a straight walk backwards between the posts
to a porch 0.95 m behind the dock; docking is the reverse: a walk forwards in from the porch, then a pivot to face the helm.

**Rolling.** The replica's roll needs curved feet, a clear straight run of several metres and room for the slabs to
splay into a 1.3 m wheel. The bridge has the room, but the corridor and the rooms aft are short runs between doors, a
flat-soled roll would bounce about 0.2 m per quarter turn, and a 1.3 m wheel of aluminium passing the pilot's chair is
more alarming than useful. Mars does not roll; long runs use the brisk pace instead.

## Navigation

A 0.1 m grid is built once from `CABIN_WALK` (pressure-hull boundary, walls, furniture, stations, desks, chairs, props)
with Mars' clearance (0.5 m from his centre, his half-width plus a margin), doors treated as passable. His own dock box
is left out and the two dock posts are added; the helm console's box is grown 0.18 m more, because its wings reach past
the box on his side of the binnacle. Paths are A*
over the grid, string-pulled to straight legs. At run time Mars asks each door on his leg to open (the same presence
rule the player uses) and waits at the threshold until it is open. He keeps 0.75 m from the player: he holds at the next
foot strike when the player is on his leg ahead and replans around the player if they stay.

## In the app

- **Behaviours** (`src/mars/MarsBody.js`): docked, with a tour every 70 to 120 s of two to four of the purposeful spots
  (the science desk, the browser desk, the chart table, the orrery, both side windows, the bow, the lounge, the systems
  room, engineering, the aft common room), resting 14 to 30 s at each, facing what is there; come to the player; follow
  the player; stay; go to a named spot; return to the dock. He holds still while his screen is zoomed.
- **Asking him** (`src/mars/actions.js`): in the chat, "come here", "follow me", "stay", "go back to your dock",
  "wander around", "go to the lounge" (any spot by its usual name). Ship places are read before planet names. Seated,
  "come here" brings him back to his dock beside the helm.
- **Key**: P calls him while walking; P again once he is beside you makes him follow; P while he follows makes him
  stay; Shift+P sends him to his dock.
- **Automation**: under `navigator.webdriver` he stays docked (the screenshot suites stay deterministic) unless the page
  has `?mars=roam`; `?mars=dock` keeps him docked anywhere.
- **Sound** (`src/mars/MarsSound.js`): a soft low thud with a short metallic tick on each strike, a brief servo whine
  on each lift, a hiss as the rails settle, quieter with distance. A handful of WebAudio nodes per event.
- **Rendering**: tars.glb's eight half-bar meshes ( `src/cockpit/TarsRig.js` ) are baked into the docked pose in the eye
  frame and carried by their bar's transform ( `MarsBody.applyParts` ), so the brushed pattern stays on the metal; plain
  slabs stand in until the model loads. While a line's audio plays each half also turns a few degrees about its bar's
  vertical centre line and slides a couple of centimetres sideways ( ghzgod's speech motion, from the voice's level ). The material's window sun and mirror image are looked up where he stands
  (`mat.marsBody`, set by the cockpit when it changes). The screen light the cabin lights cast from his screen stays at
  the dock.
- **Cost**: about 2 µs of CPU a frame walking or standing (gait kinematics, two look-ahead checks, eight transforms), no
  allocations per frame. The grid is built once, on his first walk (about 8 ms). A path is 0.1 to 5 ms, planned only at
  the start of a walk or a replan, never per frame.
- **Tests**: `node test/mars-walk.mjs` (gait slip, floor, rails; docked identity; a tour of every room and back with his
  footprint checked against walls, furniture, the console's own triangles near the dock, the posts and the hull every
  frame and doors never closed on him; the player in the corridor; come, follow, dock; the walker blocked by his body;
  the chat requests). `node test/mars-walk-shots.mjs [outDir]` records frame sequences: a step cycle from the side, a
  turn in place, a door transit and leaving the dock.
