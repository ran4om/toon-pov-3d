---
name: toon-pov-3d
description: Build continuous first-person (POV) stylized 3D toon/ink short films in Three.js with painted grime & AO, mood lighting, chunky expressive characters, viseme lip-sync, spring-physics camera & acting, tactile overlays, and deterministic audio/video capture — using a pre-built reusable engine kit, incremental dirty-range rendering, and lean QA gates. Use for any story or genre in this cel-shaded, ink-outlined 3D POV style.
---

# Toon POV 3D

Produces continuous first-person 3D shorts in a painted toon/ink aesthetic (cel shading + warm terminator + shadow-aware rim light + object-space grime + patchy painted AO + distance-thinned ink outlines + slight fisheye POV with your own hands in frame + chunky expressive characters + tactile overlays).

Works for **any story or genre** (thriller, comedy, noir, slice-of-life, heist, horror, surreal skit, explainer narrative). The look, camera grammar, character rig, shaders, post stack, audio master, and capture pipeline are pre-built in `kit/` so you write **only the story-specific world, cast, choreography, overlays, and soundtrack**.

## Cost & speed discipline (why this workflow is ~7× cheaper and ~4× faster)

1. **Use the kit — never rewrite the engine.** Keep `app/src/engine/*` intact; author only `data/beats.json`, `src/world.js`, `src/cast.js`, `src/director.js`, `ui.css` additions, and `audio/mix.py`.
2. **One lead agent, not a multi-agent fan-out.** Because the engine is already built, one coherent session avoids cross-agent merge breakage, duplicate cache writes, and context compactions. Only use a multimodal video-capable model (e.g., Gemini) for **2 video watch gates** (animatic + final).
3. **Single source of truth.** Put all beat timestamps and readable `textWindows` in `app/data/beats.json`; both `director.js` and `audio/mix.py` read it so audio and visuals never drift.
4. **Lock audio BEFORE animating.** Voice timing drives `lips.json`, `ui-words.js`, visemes, and every beat. Re-timing audio after animation wastes full re-renders.
5. **Gate cheap before rendering expensive.** Follow: `lint_scene.py` (5 s) → keyframe + contact-burst sheets (20 s) → half-res animatic (2–5 min) + Gate 1 watch → full 1080×1920 render once → dirty-range `--ranges` patching (30 s–3 min) + Gate 2 watch.

## Prerequisites

- **Node.js ≥ 20** (for Three.js)
- **Python ≥ 3.10** with `playwright`, `pillow`, `numpy` (`pip install playwright pillow numpy && playwright install chromium`)
- **ffmpeg** in `PATH`
- **uv** (or `scipy` + `pyloudnorm` installed) for `uv run audio/mix.py`
- Any TTS + word-level Whisper transcription tool for voiced stories (e.g. Groq Orpheus / ElevenLabs / Edge-TTS + Groq Whisper / `faster-whisper`)

## Workflow

### 0. Scaffold
```bash
<skill-dir>/scripts/scaffold.sh ./my-short
cd ./my-short && python3 tools/lint_scene.py --app app
```
Copies `kit/` into `./my-short/` and installs Three.js. Confirm `lint_scene.py` reports `0 errors` before editing.

### 1. Script, causal coherence audit & beat sheet
- Write a tight 35–75 s vertical script (`script.md`) built for **one unbroken first-person take** (zero hard scene cuts; move the body physically between locations or frames).
- **Mandatory Causal Coherence Check (before recording audio!):** Verify every beat against 5 rules:
  1. Every object's origin & movement is physically accounted for (who brought it, who swapped/touched it, how it got inside).
  2. Every character/note only knows what they could plausibly know at that moment.
  3. Every setup prop in Beat 1 pays off (no stray/contradictory props on screen).
  4. Every twist is visually or audibly motivated (if something happens off-camera, motivate the blind spot + plant a subtle visual/audio clue).
  5. Final spoken line and end-card agree 100% with the story facts.
- Pick a lighting mood in `app/data/beats.json` (`golden-hour`, `overcast`, `dusk`, `daylight`, or custom colors) and seed named beats + any `textWindows` where readable UI appears.

### 2. Lock audio, lips & word timings FIRST
Read [`references/audio-craft.md`](references/audio-craft.md) before mixing.
1. Perform dialogue with distinct voices (audition hook & climax lines; record any pre-line gasps as `pre_start` in `app/data/timeline.json`).
2. Write `audio/mix.py` reading `app/data/beats.json` + voice clips, and run `uv run audio/mix.py`. Use `tools/audio_master.py` (`unmask()` speech-band ducker + deterministic `master()` limiter to `-14.0 LUFS` / `-2.3 dBTP`; **never** `ffmpeg loudnorm`).
3. Verify integrated loudness (`~-14 LUFS`, true peak `<= -2.0 dBTP`) and intelligibility before touching 3D animation.
4. Generate lip-sync envelope and relative-fraction word timings from the dry voice stem:
   ```bash
   python3 tools/make_lips.py audio/out/voice-words.wav app/data/lips.json
   # Run Whisper with word timestamps -> words_raw.json, then align:
   python3 tools/align_words.py --raw words_raw.json --timeline app/data/timeline.json --out app/src/ui-words.js
   ```

### 3. Build world, cast & choreography
Read [`references/style-bible.md`](references/style-bible.md) and [`references/acting-camera.md`](references/acting-camera.md) before authoring.
- **`app/src/world.js`**: Build foreground, midground, far surround, and horizon layers (never an empty lot). Batch static geometry with `Kit` (`engine/util.js`), apply `toon()` with `grime`, `streak`, `floorDirt`, `wear`, `rust`, and bind moving set pieces via `anchorOf(obj)` so dirt never swims. Use `glow()` for HDR emissive bulbs and `userData.inkId = -1` for tiny/no-ink details.
- **`app/src/cast.js`**: Instantiate the POV body with `Character.pov(...)` (auto-seals neck opening) and story characters with `new Character({...})` using procedural fabric/hair/face textures from `engine/charTex.js`.
- **`app/src/director.js`**: Choreograph continuous POV camera via `createPovCamera()` (unwrapped pinned-angle gaze, spring presets `SP`, fear-driven breath/tremor/saccades, SFX jolts), POV hands via `armSeq()`/`driveArm()`, and NPCs via `driveGaze()` + `driveFace()` (expressions + Whisper visemes with hard `M/F` closures) + `Blinks`. Keep `window.__probe(t)` working.
- **Physical hand-prop contact:** Never float-hold props or telekinetically open lids/doors — grip handles with curled fingers, follow moving lids with hands through the full lift, place objects all the way onto tabletops, and drive walking with grounded `legIK` strides.
- **Overlays**: Use `Subtitles` and `makePhoneProp` from `engine/ui-kit.js`. Stay inside the 1080×1920 safe zone (`top >= 136`, `bottom <= 1575`, `right <= 930`), never cover a speaker's face with cards, and animate `backdrop-filter` wrappers with `transform` only (never `opacity`).

### 4. Pre-flight lint, keyframe sheet & contact bursts (20 s loop)
```bash
python3 tools/lint_scene.py --app app
cd app && python3 capture.py --out ../look --t 1 6 12 20 30 42 --sheet ../look/sheet.jpg --cols 3
```
- **Fix every lint ERROR/WARN** (JS errors, non-determinism, teleports, >1150°/s spin pops, ceiling stares during dialogue, >2 camera whips inside a text window, data drift).
- Inspect `look/sheet.jpg` as a harsh art director (silhouette, lighting contrast, grime/AO readability, framing, UI legibility).
- **Mandatory Contact-Burst Check:** Capture tight 4–6 frame motion strips (`0.15–0.25 s` spacing) for **every physical prop interaction** (grips, pours, latches, opening lids/doors, setting objects down, walking strides). Verify fingers wrap handles, hands physically follow moving lids/doors, and feet plant cleanly.

### 5. Gate 1 — Fast half-res animatic & watch (max 1 fix batch)
```bash
cd app
python3 capture.py --out ../anim-frames --from 0 --fps 15 --size 540x960 --ss 1.0 --jpg
ffmpeg -y -framerate 15 -i ../anim-frames/f_%05d.jpg -i ../audio/out/mix.wav \
  -c:v libx264 -pix_fmt yuv420p -crf 20 -c:a aac -b:a 192k -shortest ../animatic.mp4
```
- Watch `animatic.mp4` with a multimodal video model (e.g. Gemini) checking: continuous POV feel, hand-prop contact, lip-sync/expressions, camera pacing during cards, reaction holds before pans, story twist clarity, and audio-visual sync.
- Fix all blockers in **one batched pass**, verifying touched moments with `--t` bursts and `lint_scene.py`.

### 6. Full 1080×1920 render, Gate 2 & dirty-range patches
Put the capture + encode commands in a small `render.sh` script (resumable via `--skip-existing`):
```bash
cd app
python3 capture.py --out ../frames --from 0 --fps 30 --size 1080x1920 --ss 1.5 --jpg --skip-existing
ffmpeg -y -framerate 30 -i ../frames/f_%05d.jpg -i ../audio/out/mix.wav \
  -c:v libx264 -pix_fmt yuv420p -crf 19 -movflags +faststart -c:a aac -b:a 256k -shortest ../final.mp4
```
- Keep the review file `<100 MB` (use `-crf 19` or `-crf 20`) so multimodal video review models can ingest it directly, then run **Gate 2** video watch.
- **Never re-render the whole film for local fixes!** If 1–3 spots need tweaks, re-render ONLY those intervals in ~30 s–3 min and re-mux:
  ```bash
  python3 capture.py --out ../frames --ranges 24.5-27.5 41.0-44.0 --fps 30 --size 1080x1920 --ss 1.5 --jpg
  ```

## Reference guides (read on demand)
- [`references/style-bible.md`](references/style-bible.md) — Lighting, shaders, grime/AO, ink rules, world density, character proportions, tactile UI.
- [`references/acting-camera.md`](references/acting-camera.md) — Spring-physics POV camera, unwrapped gaze, acting holds, visemes, physical hand-prop contact & locomotion.
- [`references/audio-craft.md`](references/audio-craft.md) — Voice casting, foley/ambience dynamics, speech-band unmasking, deterministic mastering.
- [`references/pitfalls.md`](references/pitfalls.md) — Top 15 production bugs & token sinks mined from real runs so you never hit them.
