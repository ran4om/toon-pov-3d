# /// script
# dependencies = ["numpy", "scipy", "pyloudnorm"]
# ///
"""Starter soundtrack mixer reading app/data/beats.json + app/data/timeline.json.
Run with: uv run audio/mix.py
Produces stems, cues.json, and deterministic -14 LUFS mastered mix.wav.
"""
import json, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from audio_master import SR, db, env, fade, load_wav, put, voice_duck_mask, carve, unmask, master, write_wav

BEATS = json.load(open(os.path.join(ROOT, 'app', 'data', 'beats.json')))
TL = json.load(open(os.path.join(ROOT, 'app', 'data', 'timeline.json')))
DUR = float(BEATS.get('duration') or TL.get('duration') or 6.0)
N = int(round(DUR * SR))
OUT = os.path.join(ROOT, 'audio', 'out')
os.makedirs(OUT, exist_ok=True)

voice = np.zeros((N, 2), dtype=np.float32)
words_only = np.zeros((N, 2), dtype=np.float32)
sfx = np.zeros((N, 2), dtype=np.float32)
amb = np.zeros((N, 2), dtype=np.float32)
mus = np.zeros((N, 2), dtype=np.float32)
cues = []

# 1. Place rendered voice lines (update path to your voice takes / manifest once voices are locked)
# MANIFEST = json.load(open('audio/voices/manifest.json'))
# for ln in MANIFEST['lines']:
#     clip = load_wav(ln['wav'])
#     put(voice, clip, ln['start'], gain_db=0.0)
#     put(words_only, clip, ln['start'], gain_db=0.0)

# 2. Place ambience, world SFX (with crisp attack transients for quiet UI/door cues), and music arc using BEATS['beats']
# cues.append({'f': int(round(t * 30)), 'kind': 'pop', 'label': 'beat name'})

# 3. Speech-band carving + world lift between lines
d0 = voice_duck_mask(voice)
lift = 1.0 - d0
amb *= (1.0 + (float(db(4.5)) - 1.0) * lift)[:, None]
amb = carve(amb, d0, 12)
sfx = unmask(carve(sfx, d0, 10), voice, cues=cues)
mus = carve(mus, d0, 6) * (1.0 - d0 * float(1.0 - db(-6)))[:, None]

for name, stem in [('stem-voice', voice), ('stem-sfx', sfx), ('stem-amb', amb), ('stem-music', mus), ('voice-words', words_only)]:
    write_wav(os.path.join(OUT, f'{name}.wav'), stem)

premix = voice + sfx + amb + mus
write_wav(os.path.join(OUT, 'premix.wav'), premix)
write_wav(os.path.join(OUT, 'mix.wav'), master(premix))
json.dump({'fps': 30, 'total': int(round(DUR * 30)), 'events': sorted(cues, key=lambda e: e['f'])},
          open(os.path.join(OUT, 'cues.json'), 'w'), indent=1)
print(f'ok {DUR:.2f}s, {len(cues)} cues -> {OUT}')
