# GPU performance notes

Where the GPU time of a frame goes, how to measure it, and what has been tried. The target is 60 fps at 1440x900 in
every cockpit view (seated, walking the bridge, chart table, station, flight, explore), with no loss of quality and no
lower resolution.

## Measuring

**The profiler.** Add `?perf=1` to the URL. `src/engine/gpu/Profiler.js` then puts timestamp queries on every pass and
exposes:

- `window.__gpuPerf.reset()` clears the window.
- `window.__gpuPerf.report()` returns `{ frames, totalMs, spanMs, passes: [ { label, median, p10, p90, count } ] }`, plus
  `quiet`: the same over the 30 % of frames with the least GPU time.
- `window.__gpuPerf.frames()` returns each frame's passes, tagged with `window.__perfTag` at the time. Flip a flag and the
  tag every frame and you have a per-frame A/B: both variants see the same contention.
- `window.__perfGpu` is a plain `{ label: median ms }` over the last 120 frames, read by the shared suite.

Passes overlap on Apple's tile-based GPU, so the profiler attributes time serially. Other headless Chromes and sessions
share the GPU. Under contention, totals roughly double and medians swing by tens of percent. Compare quiet-frame or
p10 figures, and prefer per-frame alternation to before / after runs.

**The shared suite.** `PERF_PORT=<free port> node test/perf-suite.mjs [view ...]` loads each view with `?perf=1`, runs a
scripted move and prints fps, CPU ms by system, uploads, and the quiet-frame GPU ms by pass (see the file's header for
`EVAL`, `REPORT`, `SHOTS`, `TRACE`, `ALLOC`, `PROFILE`).

**The tracer bench.** `test/trace-bench.html?a=<dir>&b=<dir>` loads `Trace.js` from two directories and alternates their
frames over the home view and a hero close-up. The two directories are copies of `src/render/Trace.js` and
`bodies.wgsl.js`, with their `../` imports rewritten to `/src/`. It reports p10 and median frame time per side and
compares one frame from each:

- by default the pixels must be identical, channel for channel;
- with `&tol=1`, for a change that is exact in its logic but which the shader compiler may round differently: at most
  1e-4 apart, under 0.01 % of channels, and in an 8-bit picture (clamped, gamma 2.2) at most one level off in at most
  16 pixels. The counts are printed either way.

A tolerance pass alone does not prove a broad-phase change exact. Check it also fails a deliberate break: shift every
body one sector or bin over and the bench reports thousands of pixels off.

## Budget, quiet GPU

1440x900, GPU ms per frame over the quiet frames, all views at 60 fps headless. These are after the changes listed
below, at `5eb790a`.

| view | total | trace | other passes over 0.2 ms |
|---|---|---|---|
| flight (chase) | 11.1 | 9.5 | TAAU 0.6, ship opaque 0.3 |
| walking the bridge | 10.4 | 6.8 | crisp screens 1.3, ship opaque 0.65, TAAU 0.6 |
| seated | 8.9 | 5.6 | ship opaque 1.1, TAAU 0.6, crisp screens 0.25, mipmap 0.2 |
| explore | 5.9 | 4.4 | TAAU 0.4, ship opaque 0.3 |

## What made the difference

- **Cabin first, tracer skips covered pixels** (4181dbd): the opaque cabin draws before the trace, and the tracer does
  not shade pixels it covers. Seated trace median 21.6 to 13.1 ms.
- **Bloom as compute dispatches** (3087066) instead of eleven render passes. Bloom down median seated 0.77 to 0.38 ms,
  flight 1.16 to 0.30 ms. Bit-identical.
- **Mipmaps only over the changed rectangle** (83b9355) of a cockpit screen canvas. Byte-identical.
- **Tracer: lean march, then a separate shading pass** (22f2237). The surface and portal shading after the loop counted
  toward the whole kernel's registers. The march now leaves a record, and an indirect pass shades the records. Pixel-
  identical. Trace while walking 10.3 to 8.3 ms, seated 8.0 to 6.7 ms.
- **Tracer: one log per step for the body bins** (b9a25b6). Pixel-identical. Trace p10 flight 13.5 to 12.8 ms, seated
  6.3 to 5.6 ms.

## Tried and dropped

- **Angular body bins** (azimuth sectors about the y axis, intersected with the radial bins). Candidates per ray in
  flight fell from 57 to 5.6, and the output stayed bit-identical. Trace time did not move: 12.57 ms with them, 12.31
  without. A ray averages 27 steps and 21.6 body-check calls, and only 0.01 candidates per ray pass the
  closest-approach test. The march costs because of the kernel's size (registers, occupancy), not the work per
  candidate.
- **Trace workgroup shapes.** 16x8, 16x4, 8x16, 32x2, 16x16 and 8x4 against 8x8, per-frame A/B on a quiet GPU. All
  within 2 % or worse; 8x4 was about 20 % worse under load. 8x8 stays.
- **Compute mipmaps** for the canvas textures. One chain costs about 550 µs as render passes, 600 µs as compute, 570 µs
  with a rectangle. A quiet GPU pays about 50 µs per dependent level, whatever the pass type. The ~200 µs empty render
  pass measured early on was contention. Also, `rgba8unorm-srgb` cannot be a storage texture, and the hardware's
  render-target sRGB encode differs from the exact formula by ±1 on about 0.1 to 0.5 % of bytes. A single-pass
  multi-level downsampler remains untried.
- **Tracer micro-changes:**
  - Testing against a conservative ring bound (2.6 R) before loading a body's flags: exact in logic, about 4 % faster
    in flight. The compiler's rounding moved 5 channels by 3e-5, which breaks strict identity. Not shipped.
  - Writing the deferred record inside the loop, so the hit values don't cross iterations: no gain.
  - Moving the escaped-ray sky lookup out of the march: about 2 to 3 % by ablation, not worth an extra full-screen
    pass.
  - Disk emission and ring colour inside the loop: about 5 % and within noise, by ablation. Not separable exactly, since
    their sums feed the transmittance in order.
- **Crisp screens: dropping off-screen pixels before the canvas taps.** 1.34 vs 1.35 ms, no gain.
- **Cabin light loop**: only 0.15 to 0.4 ms of ship opaque even with zero lights, so nothing to win there.

## Remaining candidates

All small next to the trace.

- **Crisp screens, 1.3 ms walking.** When a screen's corner is behind the camera its draw rectangle becomes the whole
  view (`ScreenOverlay._prepare`). Clipping the quad against the near plane before the bounding box would keep the
  rectangle tight.
- **Ship opaque, 1.1 ms seated.** The cabin's opaque pass. The lights are not the cost; look at overdraw and material
  cost per draw.
- **The march itself.** About 60 % of the flight trace is the RK4 geodesic step, the rest mostly body tests and their
  registers. A real cut there means a smaller kernel: fewer live values across the loop, or the body broad phase in a
  pass of its own. Any such change needs the trace-bench A/B, strict or `&tol=1`.
