# Style Bible — Toon POV 3D

Everything that separates a 4/10 "plastic WebGL demo" from a rich, cohesive, 20/10 painted 3D POV short. The `kit/app/src/engine/` modules already implement the shaders and post stack; use these rules when building your story's `world.js`, `cast.js`, and UI.

## 1. Visual signature (what makes it read like a handcrafted film)

- **Cel shading with a warm terminator + rim light (`toon.js`):** Two-tone cel step with a thin amber terminator glow between light and shadow, plus a shadow-aware grazing rim light (`uRim`). Never use raw `MeshStandardMaterial` or `MeshBasicMaterial` on scene props (except `flat()` for sky/screens and `glow()` for HDR bulbs).
- **Object-space painted grime, never clean flat plastic:** Give architectural and world materials real wear:
  - `grime: 0.14–0.28`, `grimeScale: 1.5–4.0` (soft airbrushed smudges)
  - `streak: 0.12–0.25` (vertical rain/rust drips)
  - `floorY / floorH / floorDirt: 0.25–0.45` (dirt pooling toward floors/corners)
  - `wear: 0.08–0.22` (chipped lighter paint patches) and `rust: 0.1–0.3` on metal
  - **Moving objects MUST pass `anchor: anchorOf(movingGroup)`** — otherwise world-space grime swims across the surface as the object moves!
- **Patchy, warm-tinted painted AO (`post.js`):** Half-res bilateral SSAO modulated by world-space fBM noise creates soft, charcoal/warm-violet contact halos in corners and behind characters' heads against walls. Don't zero out `aoStrength`; tune `aoRadius` (default `0.75`) if your set is much tighter or wider.
- **Distance-thinned warm ink outlines (`post.js`):** Every mesh gets a unique `inkId` via `assignInk(scene)` (or per-part `inkId` inside `Kit`). Ink automatically thins and lightens with distance so distant crowds/trees stay colorful silhouettes rather than noisy black speckles.
  - Set `userData.inkId = -1` on tiny/emissive props (bulbs, thin wires, dust, distant crowd dots) so they never get chunky outlines or cast AO halos.
  - Set `userData.noND = true` ONLY on the sky dome (keeps sky depth at `0` for god rays and haze).
- **Living mood clock (`atmos.js`):** Even over 60 seconds, let the light breathe: the sun drops a few degrees, warms toward amber, and `glow()` HDR bulbs (`intensity > 1.5`) brighten and bloom into dusk. Match `beats.json` `"mood"` to your story (`golden-hour`, `overcast`, `dusk`, `daylight`, or override colors).
- **Lens finish (`post.js`):** Subtle barrel fisheye (`lens: 0.30–0.42`), faint edge chromatic fringing, filmic highlight shoulder, warm-highlight/cool-shadow split grade, lifted print-like blacks, soft vignette, and fine animated grain.

## 2. World density & depth layering

Empty ground planes kill immersion immediately. Build **four depth layers** in `world.js`:
1. **Immediate foreground (0.3–2 m):** Tactile surfaces right by the lens — smudges on glass, bolts/rivets, wood grain, peeling stickers, handrails, scuffs, props you actually touch with your POV hands.
2. **Midground set (2–25 m):** Rich props and secondary activity that ground the location (signage with real loaded fonts, awnings/stripes via `paint()`, string lights via `glow()`, moving background elements).
3. **Far surround (25–150 m):** Layered groves of lumpy `blob()` trees, hills, buildings, parked cars, or distant silhouettes (`lift: 0.25–0.4` on tiny far props so they keep color in shadow).
4. **Horizon & sky (`makeSky(atmos)`):** Gradient sky + drifting two-layer toon clouds + haloed sun feeding god rays through foreground gaps (window frames, branches, railings).

**Performance rule:** Batch static world geometry with `new Kit()` (`engine/util.js`) and use `THREE.InstancedMesh` for repeated bulbs/trees/crowds so full 1080×1920 renders stay under ~0.4 s/frame.

## 3. Character design & surfacing (`chars.js` + `charTex.js`)

Flat untextured spheres look like mannequins. Every hero character needs:
- **Chunky stylized proportions:** `headScale: 1.04–1.16`, big glossy eyes (`eyeR: 0.032–0.042`) with real radial iris textures, dark limbal rings, catchlights, upper/lower eyelids, lashes, and brow-ridge brows.
- **Warm skin & painted face detail (`facePainter`):** Subsurface shadow warmth (`SKIN_SSS` is built into `cmat`), soft cheek blush, optional freckles or soft stippled stubble (never drawn-on black lines!).
- **Tactile procedural fabrics (`charTex.js`):** Always dress clothes with `cableKnit`, `ribKnit`, `fleece`, `twill`, `denim`, `jacketTex`, or `vestTex` — never plain solid-color shirts. Use ribbed cuffs (`cuffMat`) and real collars (`turtleneck`, `crewCollar`, `jacketCollar`).
- **Clean layered clothing:** Never cut jagged V-necks or alpha holes through overlapping loft shells (they z-fight or leave stair-step patches); keep vests/jackets closed or smoothly displaced cleanly outside the torso.
- **POV body (`Character.pov()`):** Keep arms/sleeves textured and hands knuckled (`palmTex` is built in). Always seal the neck opening (`closePovNeck()` is automatic in `Character.pov()`) so downward glances never expose a flat disc.

## 4. Tactile 2D overlays & safe zones (`ui-kit.js` + `ui.css`)

- **Strict 1080×1920 vertical safe zones:** Keep primary text below `y = 136px` (clear of app top tabs), above `y = 1575px` (bottom 18% clear of captions/controls), and left of `x = 930px` (clear of the right-hand like/share rail).
- **Never cover a speaker's face:** Place notification/title cards in the upper band (`top: 136px`) and frame characters slightly below or beside them, OR push the card higher when a close-up character enters.
- **Frosted glass rule:** To keep `backdrop-filter: blur(...)` sampling the live 3D canvas behind cards, **never put `opacity < 1` on the card wrapper** — animate entry/exit with `transform` (`translateY`/`scale`) only!
- **Word-timed per-speaker subtitles:** Color-code each speaker with thick dark ink strokes (`paint-order: stroke fill`, `-webkit-text-stroke: 13px #140f0d`) and spring-pop each word at its exact Whisper onset. Emphasize shouted words (`em`/`huge`).
- **3D diegetic screens (phones, monitors, signs):** Use `makePhoneProp` (which isolates `ctx.save()/restore()` and resets `ctx.letterSpacing = '0px'` every draw!) and add subtle tilt-reactive glare + real content matching the beat.
