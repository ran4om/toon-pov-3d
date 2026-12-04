# Production Pitfalls & Token-Saving Rules

Mined from real end-to-end production runs (cutting API cost from `$78.44` / `132.8M` tokens down to `$10.64` / `20.6M` tokens — **7.4× cheaper** and **4.3× faster**).

## Visual & 3D pitfalls

1. **Grime swimming on moving objects** — World-space procedural noise slides across any moving vehicle, door, or platform. **Fix:** Pass `anchor: anchorOf(movingGroup)` to `toon()` and keep `updateAnchors()` in `main.js`.
2. **Flat disc visible when looking straight down in POV** — Hiding the POV head leaves the top of the torso open. **Fix:** Always create the POV actor with `Character.pov()`, which seals the neck with a dome (`closePovNeck()`), AND pull the POV root slightly back when pitching down (`down * 0.40`).
3. **3000°/s camera spin pops on wide turns** — Blending 3D look-at vectors across a ~180° whip passes near zero. **Fix:** Always use `createPovCamera()` / `camLookDir()` (unwrapped yaw/pitch blending) and set `target.turn = +1 | -1` on wide turns.
4. **Canvas `letterSpacing` state leak ("Dontmove.")** — Setting `ctx.letterSpacing` for a clock or header leaks into every subsequent `fillText()` on that canvas unless explicitly reset. **Fix:** Always use `makePhoneProp` or wrap canvas draws in `ctx.save()` / `ctx.letterSpacing = '0px'` / `ctx.restore()`.
5. **`backdrop-filter` blur vanishing on animated cards** — Setting `opacity < 1` on a parent of `backdrop-filter` breaks Chromium compositing so frosted glass turns solid. **Fix:** Animate card wrappers with `transform` (`translateY`/`scale`) only; keep wrapper `opacity: 1`.
6. **Jagged z-fighting / open-V patches on layered clothing** — Dropping quads or cutting V-necks in a tight outer vest shell creates jagged stripes against the shirt underneath. **Fix:** Keep outer shells closed or smoothly displaced by >= 7 mm with clean intersection curves.
7. **Half-res `--size` cropping UI overlays** — Rendering at `540x960` without scaling `#stage` crops the 1080×1920 HTML layer to the top-left quarter. **Fix:** Already fixed in `kit/app/src/main.js` via `stage.style.transform = scale(W/1080, H/1920)`.
8. **Tiny distant props turning into black ink ticks** — Ink outlines on 2-pixel far bulbs, wires, or crowd dots make the background muddy. **Fix:** Set `userData.inkId = -1` on tiny/emissive props and `lift: 0.25–0.4` on distant crowd/cars so they read as clean color.

## Acting, hand-prop & UI pitfalls

9. **Floating hands & telekinetic opens** — Hovering a hand over a coffee pot lid or swinging a briefcase lid open while hands stay stuck on the base instantly breaks realism. **Fix:** Attach carried props to `arm.hand` with curled handle grips, use 3-phase mechanical opens (latch click → hand follows moving lid → release), and verify every interaction with a 5-frame close-up contact burst.
10. **Too many camera moves while a text card is up** — >2 pans in a 5–7 s card window leaves the viewer unable to read. **Fix:** Register card intervals in `beats.json` `"textWindows"` and let `lint_scene.py` catch over-cutting before rendering.
11. **Dropping an expression/gesture 0.3 s before the camera pans away** — Makes beats like "smile and wave" feel cut short. **Fix:** Hold the character's pose/expression 0.3–0.4 s *past* the start of the outgoing camera pan.
12. **Jaw-flap lip-sync or silent character's mouth hanging open** — Pure volume flaps look puppet-like in close-ups, and an un-gated gasp leaves mouths stuck open. **Fix:** Run `make_lips.py` + `align_words.py` + `VisemeTrack` (hard `M/F` closures sell sync) and gate mouths strictly by `l.who === who`.

## Pipeline, token & cost pitfalls

13. **Re-rendering all 1,900 frames (15+ min) for a 3-second fix** — Biggest wall-clock sink in multi-draft runs. **Fix:** Use `capture.py --ranges 24.5-27.5 41.0-44.0` to overwrite ONLY the touched seconds in ~30 s–3 min, then re-mux!
14. **Duplicating beat tables across `director.js` and `mix.py`** — Causes audio/visual drift whenever timing shifts. **Fix:** Both files read `app/data/beats.json` as the single source of truth.
15. **Multi-agent fan-out on shared Three.js files** — Multiplying fresh sessions multiplies prompt cache writes and invites cross-file syntax breaks. **Fix:** With `kit/app/src/engine/` pre-built, one lead agent writes the ~4 story files cleanly, runs `lint_scene.py` (5 s) + keyframe/contact sheets (20 s) + 540×960 animatic (2–5 min), and uses **only 2 video watch gates** before delivery. Keep review encodes `<100 MB` (`-crf 19–20`) so video-review models can ingest them directly.
