# RMS mouth envelope (30 fps) from the voice stem -> app/data/lips.json
#   python make_lips.py audio/out/voice-words.wav app/data/lips.json
# Level is read relative to each phrase's own loudness (rolling 1.5 s peak), so whispered lines
# (-23 LUFS) still articulate instead of barely parting the lips; an absolute gate keeps silence shut.
import json, subprocess, sys, numpy as np
src, out = sys.argv[1], sys.argv[2]
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', src, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], capture_output=True, check=True).stdout
x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
fps, hop = 30, 16000 // 30
n = len(x) // hop
rms = np.array([np.sqrt(np.mean(x[i*hop:(i+1)*hop] ** 2)) for i in range(n)])
db = 20 * np.log10(rms + 1e-6)
w = int(0.75 * fps)
ref = np.array([db[max(0, i - w):i + w + 1].max() for i in range(n)])
ref = np.maximum(ref, -30)                      # quiet phrase: normalise up to at most +? from -30 ref
env = np.clip((db - (ref - 26)) / 22, 0, 1)    # ref-26 dB closed .. ref-4 dB fully open
env[db < -54] = 0                               # true silence stays shut
env = np.round(env * 4) / 4                     # pose-to-pose flap
json.dump({'fps': fps, 'env': [round(float(v), 2) for v in env]}, open(out, 'w'))
print(n, 'frames', round(float(env.mean()), 3), 'open frames', int((env > 0).sum()))
