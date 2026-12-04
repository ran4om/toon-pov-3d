# toon-pov-3d

An [Agent Skill](https://agentskills.io) + pre-built Three.js engine kit for making **continuous first-person (POV) stylized 3D toon/ink short films** in code — for any story, genre, or setting.

![Showcase of two shorts built with the toon-pov-3d style: a golden-hour Ferris wheel thriller and a dusk neo-noir diner comedy](assets/showcase.jpg)

## What it builds

One continuous, unbroken first-person camera shot rendered deterministically from Three.js + Playwright + ffmpeg:

- **Painted cel shading & grime (`toon.js`)** — two-tone cel ramp with a warm terminator band, shadow-aware golden rim light, and object-space anchored painted grime, vertical drip streaks, floor dirt pooling, chipped paint wear, and rust (`anchorOf()` keeps dirt locked to moving objects so it never swims).
- **5-pass HDR post stack (`post.js`)** — MSAA HDR render + octahedral Normal/Depth/InkID pass, half-res bilateral-blurred painted SSAO with warm-violet airbrush wash, quarter-res god rays, distance-thinned ink outlines (`inkId = -1` for no-ink/emissive details), dual-res HDR bloom, barrel fisheye warp, edge chromatic aberration, filmic shoulder, split grade, vignette, and animated grain.
- **Living mood clock & painted sky (`atmos.js`)** — built-in `golden-hour`, `overcast`, `dusk`, and `daylight` presets with drifting two-layer toon clouds, haloed sun, and HDR emissive bulbs that warm up over the story.
- **Chunky expressive characters (`chars.js` + `charTex.js`)** — seam-welded lofted bodies, deformable cheeks & jaws, glossy iris/catchlight eyes with upper/lower lids and lashes, 10 expression presets, 12 viseme mouth shapes with hard `M/B/P` & `F/V` closures (`visemes.js`), procedural canvas fabrics (`cableKnit`, `ribKnit`, `fleece`, `twill`, `denim`, `vestTex`, `jacketTex`), non-twisting Arm IK, knuckled hands, grounded `legIK`, and `Character.pov()` with an auto-sealed neck dome.
- **Spring-physics POV cinematography (`anim.js`)** — closed-form damped-spring channels (pure function of `t`, seekable in any order), unwrapped pinned-angle gaze blending (zero 3000°/s spin pops), fear-driven breathing/tremor/saccades, SFX-synced camera jolts, and rules for physical handle-attached grips + 3-phase mechanical opens.
- **Tactile overlays & deterministic audio (`ui-kit.js`, `audio_master.py`)** — 1080×1920 vertical safe-zone word-timed pop subtitles, frosted-glass cards, state-isolated 3D phone screens, per-phrase normalized lip envelopes (`make_lips.py`), relative-fraction Whisper word alignment (`align_words.py`), speech-band `unmask()` ducking, and a repeatable 4×-oversampled true-peak limiter (`-14.0 LUFS` / `-2.3 dBTP`, no flaky `ffmpeg loudnorm`).
- **Fast iteration tooling (`lint_scene.py`, `capture.py`)** — 5-second headless pre-render linter (catches JS errors, non-determinism, camera teleports/spin pops, ceiling stares, and excessive pans during text cards), `--sheet` contact-sheet generator, half-res `540x960` animatic scaling, and `--ranges` dirty-range incremental re-rendering (30 s patches instead of full re-renders).

## Install

```bash
npx skills add ran4om/toon-pov-3d
```

Or copy `skills/toon-pov-3d/` directly into your agent's skills directory (`.claude/skills/toon-pov-3d` or `.agents/skills/toon-pov-3d`). Works with Claude Code, Codex, Antigravity, Cursor, OpenCode, and any agent supporting [Agent Skills](https://agentskills.io).

### Prerequisites

- **Node.js ≥ 20**
- **Python ≥ 3.10** with `playwright`, `pillow`, `numpy` (`pip install playwright pillow numpy && playwright install chromium`)
- **ffmpeg** in `PATH`
- **uv** (or `scipy` + `pyloudnorm`) for `uv run audio/mix.py`

### Quickstart

```bash
./skills/toon-pov-3d/scripts/scaffold.sh ./my-short
cd ./my-short
python3 tools/lint_scene.py --app app
cd app && python3 capture.py --out ../look --t 0.8 2.2 3.8 --size 540x960 --ss 1.0 --sheet ../look/sheet.jpg --cols 3
```

Then prompt your agent with any premise:

- *"Use `toon-pov-3d` to make a 45-second dusk neon diner POV short where a stranger drops the wrong briefcase in my booth."*
- *"Use `toon-pov-3d` to build a 50-second golden-hour rooftop comedy POV short about delivering a pizza to the wrong floor."*
- *"Use `toon-pov-3d` to create an overcast subway-platform mystery POV short with a talking vending machine."*

## Benchmark: why the skill + kit matters

Measured apples-to-apples on **Claude Opus 5.5 + Gemini 4 Hydrogen** (API list pricing):

| Metric | Building from scratch (64.6 s) | With `toon-pov-3d` (44.0 s) | Delta |
|---|---:|---:|---:|
| **Logged LLM API cost** | `$78.44` | `$10.64` | **−86.4% (7.4× cheaper)** |
| **Cost per video second** | `$1.21/s` | `$0.24/s` | **−80.1% (5.0× cheaper)** |
| **Tokens processed** | `132.8M` | `20.6M` | **−84.5% (6.4× fewer)** |
| **Model calls** | `809` | `141` | **−82.6% (5.7× fewer)** |
| **Active runtime** | `~272 min` | `~64 min` | **−76.5% (4.3× faster)** |
| **Agent sessions (compactions)** | `13` (`7`) | `3` (`1`) | **1 lead + 2 watches** |

*(The first run with the skill hit 8.2/10 at Gate 2 on its very first full 1080×1920 render; a second optional polish/story overhaul pass added `$12.04` and led to the Causal Coherence Check and Physical Hand-Prop Contact rules now built into `SKILL.md`.)*

## Repository structure

```text
skills/toon-pov-3d/
├── SKILL.md                   # Lean end-to-end workflow + causal coherence & contact-burst gates
├── references/
│   ├── style-bible.md         # Shaders, grime/AO, ink, lighting clock, world density, UI safe zones
│   ├── acting-camera.md       # Spring POV camera, unwrapped gaze, visemes, physical hand-prop grips
│   ├── audio-craft.md         # Acted voices, foley transients, speech-band unmasking, deterministic master
│   └── pitfalls.md            # Top 15 production bugs & token sinks
├── scripts/
│   └── scaffold.sh            # One-command project scaffolder
└── kit/
    ├── app/                   # Starter Three.js app, bundled OFL fonts, capture.py, engine/*
    ├── audio/mix.py           # Starter soundtrack mixer reading beats.json
    └── tools/                 # lint_scene.py, make_lips.py, align_words.py, audio_master.py
```

## License

MIT — see [LICENSE](LICENSE). Bundled Google Fonts (Nunito, Nunito Sans, Big Shoulders Display, Courier Prime) are under the SIL Open Font License 1.1.
