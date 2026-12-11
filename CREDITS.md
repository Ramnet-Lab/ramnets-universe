NASA SVS Deep Star Maps 2020 (public domain): https://svs.gsfc.nasa.gov/4851
Yale Bright Star Catalog, 5th revised edition (public domain, NASA ADC): http://tdc-www.harvard.edu/catalogs/bsc5.html
Engine: Tidewater by Dan Greenheck (MIT), https://github.com/dgreenheck/tidewater; licence third_party/tidewater/LICENSE, pinned commit and file list third_party/tidewater/UPSTREAM

## Fonts (self-hosted in public/fonts/, SIL Open Font License 1.1, text in public/fonts/OFL.txt)
- Michroma, Copyright 2011 The Michroma Project Authors (Vernon Adams): SIL OFL 1.1
- Barlow (400, 600), Copyright 2017 The Barlow Project Authors (Jeremy Tribby): SIL OFL 1.1
- Martian Mono (300, 400), Copyright 2022 The Martian Mono Project Authors (Evil Martians): SIL OFL 1.1
- VT323, Copyright 2011 The VT323 Project Authors (Peter Hull): SIL OFL 1.1 (ghzgod's rack)
- Doto (800), Copyright 2024 The Doto Project Authors (Óliver Lalan): SIL OFL 1.1 (ghzgod's rack)
- Archivo, Copyright 2016 The Archivo Project Authors (Omnibus-Type): SIL OFL 1.1 (ghzgod's rack)

## ghzgod's rack (engineering bay)
Rack design after ghzgod's splash page, https://ghzgod.github.io/. The projects, their descriptions, screenshots, plugin icons and avatar are ghzgod's work, read live from his page; the copies in public/ghz/ and src/data/ghzRack.json are the offline fallback (tools/ghz-rack-snapshot.mjs).

## From ghzgod's fork
Brought in from ghzgod's fork of Ramnets Universe (https://github.com/ghzgod/ramnets-universe, main at b5ee29e), beside our own work:
- The Ranger: craft model (public/ship/craft.glb), its build tools (tools/ranger, tools/worker) and the ship and cockpit code (src/ranger)
- TARS: the model (public/tars/tars.glb, tools/tars), his rig and speech motion (src/cockpit/TarsRig.js), the voice filter chain and the recorded lines
- Orbital navigation (src/nav): planet frames, the predicted path, maneuver nodes, attitude holds, the nav ball and the map view
- Flight and views: rigid-body attitude with RCS, engine spool and the forward warp drive; free look in the chase view and the view carried across views; the frame-rate meter and the walk-up prompt
- Earth time and the Drowned-Hour water world (src/flight/earthClock.js, src/data/special.js), and the lo-fi score playlist

## Music
Lo-fi covers (self-hosted in public/music/lofi/, cut from the source video, gain-trimmed and re-encoded to Opus WebM and AAC M4A):
- "Interstellar but it's lofi beats" by Chill Astronaut: https://www.youtube.com/watch?v=c1UYzuk_B9E
- Spotify playlist: https://open.spotify.com/playlist/6kAnIWKTWXM4Ud6KgpnjsP
- Covers of Hans Zimmer's Interstellar score: Day One, Stay, Mountains, No Time for Caution, Detach, Cornfield Chase.

Extra tracks (self-hosted in public/music/, Creative Commons Attribution 4.0, re-encoded to MP3 160 kbps):
Music by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 License, https://creativecommons.org/licenses/by/4.0/
- "Immersed": https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600010
- "Mirage": https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100877
- "Eternal Hope": https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100238
Changes: converted to 160 kbps MP3 and tags reduced to title and artist; no edits to the audio.

## Voice (TARS speaks in the cockpit, run in the browser)
- TARS' recorded lines (public/voice/tars) pre-rendered by ghzgod with Kokoro-82M, voice am_onyx; any other line is spoken live with the same model and voice
- Kokoro-82M text to speech model, Apache License 2.0: https://huggingface.co/hexgrad/Kokoro-82M (ONNX weights from onnx-community/Kokoro-82M-v1.0-ONNX, fetched on first use, not bundled)
- kokoro-js, Apache License 2.0: https://github.com/hexgrad/kokoro

## Conversation (talking with TARS, run in the browser, fetched from the Hugging Face hub on first use, not bundled)
- SmolLM2-360M-Instruct (Hugging Face TB), Apache License 2.0: https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct (its ONNX q4 weights, run with WebGPU, or on the CPU where WebGPU is missing)
- Whisper base.en (OpenAI), MIT License: https://huggingface.co/openai/whisper-base.en (ONNX q8 weights from onnx-community/whisper-base.en, speech to text for push-to-talk)
- Transformers.js (@huggingface/transformers), Apache License 2.0: https://github.com/huggingface/transformers.js

## Holo browser sound (only on browsers without WebCodecs' AudioDecoder, loaded when needed)
- opus-decoder by Ethan Halsall, MIT License: https://github.com/eshaz/wasm-audio-decoders/tree/main/src/opus-decoder
- libopus (Xiph.Org Foundation and contributors), BSD 3-Clause License: https://opus-codec.org/license/ (built to WebAssembly inside opus-decoder)
