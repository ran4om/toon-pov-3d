# Acting & POV Camera Craft

The difference between robotic 3D motion and believable first-person cinema comes from **physics-driven springs, physical camera motivation, and layered character acting**. All primitives live in `app/src/engine/anim.js`.

## 1. One unbroken POV take (no hard cuts)

- **Zero hard scene cuts or teleports.** Stay inside the viewer's eyes for the entire short. Move physically between areas (lean out a window, walk/sprint with stride bob, crouch, leap with a real parabolic arc and knee-soak landing).
- **POV eye height matches posture:** Seated ~1.0–1.2 m, crouch ~0.85 m, standing ~1.55–1.65 m.
- **Spring keys, never linear glides:** Drive camera position, gaze, FOV, and limbs with `K(t, val, preset)` using `SP` presets:
  - `whip: [2.6, 0.56]` — snappy startled turn with slight overshoot
  - `snap: [4.0, 0.55]` — flinch, recoil, sudden grab
  - `look: [2.1, 0.70]` — natural conversational head turn
  - `slow: [1.0, 0.85]` — cautious lean, slow dread reveal
  - `hand: [2.8, 0.62]` / `grip: [4.5, 0.75]` — crisp hand transitions & white-knuckle squeezes
- **Always use unwrapped pinned-angle gaze (`createPovCamera` / `camLookDir`):** Never lerp 3D look-at vectors directly across >120° turns — vector blending collapses near zero and creates 3000°/s spin pops! If a ~180° turn must go a specific way (left vs right), tag the target function with `target.turn = +1` or `-1`.

## 2. Physical POV life (already wired in `createPovCamera`)

- **Fear-driven breathing:** Feed a `fear` key channel (`0..1`). Breathing rate and amplitude rise smoothly under tension, and handheld adrenaline tremor scales with `fear^2`.
- **Micro-saccades & turn roll:** Small seeded eye jumps keep held shots alive; fast yaw turns automatically roll the head slightly into the turn (`-yawRate * 0.025`).
- **SFX-synced camera jolts:** Put every impact (stop, slam, footsteps, door bang, explosion, stumble) into `jolts: [[t0, pitch, roll, yaw, dy, freq, decay]]` using the exact timestamp from `beats.json`.
- **Keep your own POV body out of the lens:** When looking steeply down (`down = Math.max(0, -look.y)`), pull the POV root slightly back and down (`addScaledVector(fwd, -0.14 - down * 0.40)`) so your shoulders/arms never fill the camera, and use `Character.pov()` so the neck opening is sealed.

## 3. Framing & readability rules (preventing the top camera bugs)

- **Readability budget during text overlays:** While a notification card, letter, or sign is on screen, limit the camera to **at most 2 deliberate looks** (e.g., hold on phone/card → glance at object → back). Four whip-pans in 7 seconds makes text unreadable. Register every card window in `beats.json` `"textWindows"` so `lint_scene.py` enforces this automatically.
- **Never stare at ceilings, blank walls, or sills during dialogue:** If an audio cue comes from overhead (PA speaker, noise upstairs), tilt up just enough to keep the speaker/ceiling cue in the top third while the companion stays framed below — never pitch >45° into empty ceiling.
- **Hold beats 0.3 s past the end of the line/action:** If a character smiles, waves, or reacts right before the camera pans away, hold the expression/pose for **at least 0.3–0.4 s into the pan** so the viewer actually registers it.
- **Show what the dialogue commands:** If someone says "smile and wave" or "look at his hands", the camera MUST actually frame that face or those hands during the beat!

## 4. Character acting & lip-sync

- **Layered gaze (`driveGaze`):** Eyes dart first (`-0.05 s`), head follows with spring overshoot, spine trails (`+0.10 s`). Pair with `Blinks` (seeded periodic + explicit blinks on thought changes; `mute` blinks during creepy/unblinking stares!) and `Saccades`.
- **Asymmetric, grounded poses:** Never raise both arms in identical mirror-symmetric angles — stagger timing (`lag`), heights, and finger curls (`cascade()` leads with index finger, trails to pinky). Check limb clearance around railings, tables, and door frames so forearms rest *on top* of surfaces rather than clipping through them.
- **Expression curves per beat (`exKeys` + `driveFace`):** Blend between `neutral`, `happy`, `worried`, `scared`, `surprised`, `suspicious`, `angry`, `calm`, `smug`, `sad`. Never leave a character's face frozen while another character talks to them — key listening reactions, subtle nods, and blinks!
- **Real viseme lip-sync (`VisemeTrack` + `make_lips.py`):**
  - `make_lips.py` normalizes volume per phrase (rolling 1.5 s peak), so whispered lines still articulate while silence stays shut.
  - `VisemeTrack` maps Whisper word timings to 12 mouth shapes with **hard bilabial/labiodental closures (`M/B/P`, `F/V`)** that shut the lips even while audio energy is high — this is what makes close-up speech read as real acting instead of jaw flapping.
  - **Only open the speaker's mouth:** `driveFace` gates lip-sync strictly to `l.who === who` (using `pre_start` when a take has a pre-line gasp). Never leave a non-speaking character's mouth hanging open unless explicitly triggered by a brief `gasp` envelope.
  - **Keep props synced to speech:** If a character holds a phone while reading a message card, keep the phone raised for the card's entire on-screen window.

## 5. Physical hand-prop contact, manipulation & locomotion (NEVER float-hold or telekinetically open!)

This is the single biggest separator between "passable 3D" and "feels directed by an animator":

- **True handle/socket grips (no hovering hands):**
  - Never place a character's hand *above* a coffee pot lid or floating near a briefcase. Compute the exact world position and tangent of the **handle** (`prop.handle.localToWorld(...)`), solve `driveArm` onto that exact point with matching `handQ(fingerDir, palmDir)`, and curl the fingers (`c: 0.85–0.98`, `th: 0.75–0.9`) around it.
  - When a character carries a prop while walking or pouring, **attach/parent the prop to `arm.hand`** (with a clean local offset so the handle sits inside the closed fingers) OR solve the prop's world transform from the hand's world matrix — guaranteeing zero hand-to-prop separation!
  - For pouring liquids (coffee pot, kettle, bottle), tilt the wrist/pot so the liquid stream starts cleanly at the **spout tip** and curves parabolically into the cup center.
- **3-phase mechanical opens (lids, doors, latches, drawers — NEVER telekinetic!):**
  1. *Contact & actuate:* Hands/fingers travel onto the exact latch/handle coordinates (`prop.localToWorld(...)`), press/turn with crisp finger curl + tiny hand recoil synced to the click SFX.
  2. *Grip & follow:* At least one hand moves to the **moving edge** (e.g. `lid.localToWorld(frontLip)` or `doorHandle.localToWorld(...)`) and tracks it continuously through the swing/lift so the hand visibly drives the motion.
  3. *Release & settle:* Once open, the hand releases and settles back with spring damping (`SP.soft` or `SP.hand`).
- **Physical prop placement & handoffs:** When setting down a check, briefcase, mug, or note, drive the hand all the way down to the tabletop contact height, snap/transfer ownership to the table at the exact contact frame, and retract the empty hand with a follow-through arc.
- **Grounded locomotion (`legIK` stride + weight shift, never floor-gliding):**
  - Every walking character must alternate foot plants via `legIK` (sinusoidal foot lift `max(0, sin(ph)) * 0.10` + stride forward/back), add vertical hip bob (`abs(sin(ph)) * 0.035`), lean the torso slightly into acceleration (`spine.rotation.x`), and swing opposite arms out of phase with the legs.
  - Entering/exiting a seat needs an explicit hip drop + torso pitch forward + knee fold settle — never sliding sideways through upholstery.
- **Verify every contact beat with a 4–6 frame motion burst (`capture.py --t ... --sheet`)** at `0.15–0.25 s` spacing before rendering the animatic!
