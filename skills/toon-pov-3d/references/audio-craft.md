# Audio & Soundtrack Craft

Audio carries half the perceived 3D quality. Lock the audio mix **before** animating so voice timing, `lips.json`, `ui-words.js`, camera jolts, and foley cues share one locked clock (`app/data/beats.json`).

## 1. Acted voices (not flat TTS)

- Cast distinct voices per character (e.g., Groq Orpheus, ElevenLabs, or expressive local TTS), auditioning hook and climax lines for genuine vocal acting (fear, deadpan, sarcasm, warmth, panic).
- Keep **pre-slot gasps / intakes** immediately before key lines and record `pre_start` in `app/data/timeline.json` so `driveFace` opens the mouth naturally on the inhale.
- Filter diegetic speakers (intercoms, phone voices, PA systems) cleanly: bandpass around `450–3200 Hz` + mild saturation, rolling off harsh 4–6 kHz hiss so it reads as radio/PA without hurting ears.
- Export a dry speech-only stem (`audio/out/voice-words.wav`), run Whisper with word-level timestamps, and immediately generate lips + word timings:
  ```bash
  python3 tools/make_lips.py audio/out/voice-words.wav app/data/lips.json
  python3 tools/align_words.py --raw words_raw.json --timeline app/data/timeline.json --out app/src/ui-words.js
  ```
  Because `align_words.py` stores word timings as **fractions `[0..1]` of each line's duration**, small timeline nudges stay aligned automatically; re-run only if line wording changes.

## 2. World-driven foley & dynamic ambience

- **Drive foley from physics/world motion:** Sync creaks, footsteps, rustles, and mechanical thunks directly to `beats.json`. Layer an **octave-down sub weight layer** under heavy metal/door/landing impacts so they feel physical on phone speakers.
- **Give subtle cues a readable transient:** Very soft SFX (phone buzzes, subtle whooshes, light door swings) can get buried in ambience. Layer a crisp, quiet tactile transient (haptic click under a buzz, latch click under a door swing) so every cue reads cleanly without sounding loud.
- **Exposure-mixed ambience that breathes:** Place ambience around `12–16 dB` under active voice (not dead silence), carve the `2.2 kHz` speech band during lines (`carve(amb, d0, 12)`), and let the world lift `+4 to +5 dB` in the gaps between lines.

## 3. Musical arc & contrast

- Cut music directly to story acts rather than running one flat loop:
  - Build tension with risers landing squarely on key reveals/cards (`align='end'`).
  - **Use silence as your loudest weapon:** Drop ambience, SFX, and music `-20 dB` (or pull music out completely into a low sub drone) for 0.5–1.5 s right before the climax or twist reveal.
  - **Evolving signature motifs:** If a UI/story sound repeats (e.g., a notification ping or clock tick), degrade or shift it across acts (clean → grainy → detuned → dying downward glide).

## 4. Speech-band unmasking & deterministic mastering (`tools/audio_master.py`)

- **Always run `unmask(carve(sfx, d0, 10), voice, cues=cues)`:** Pulls SFX's `1–4 kHz` band `9 dB` below voice per 50 ms window while exempting tagged crisp transients (`pop`, `whoosh`, `click`). Keeps dialogue crisp and unmasked.
- **NEVER use `ffmpeg loudnorm` for final mastering:** `loudnorm` produces different integrated loudness across runs and pumps quiet suspense gaps. Use `audio_master.master(premix, target_lufs=-14.0, ceil_dbtp=-2.3)` (or `-3.0` dBTP headroom for lossy AAC export) — static gain + 4×-oversampled lookahead true-peak limiter converging to exact `-14.0 LUFS` deterministically every single time.

## 5. Audio QA gates

- Measure loudness with `ffmpeg -i final.mp4 -af ebur128=peak=true -f null -` (target `-14 LUFS`, true peak `<= -1.5 dBTP` post-AAC) and check that Whisper recovers every spoken line cleanly before animating.
- Evaluate audio **together with picture** during your Gate 1 animatic watch and Gate 2 final watch rather than running isolated audio-only LLM reviews.
