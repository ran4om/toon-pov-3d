"""Reusable deterministic audio DSP & mastering helpers for toon-pov-3d.

Key lessons baked in:
  - unmask(): per-50ms 1-4 kHz speech-band ducker matching vp sfx check's masking meter
  - master(): repeatable static-gain + 4x-oversampled lookahead true-peak limiter (-14.0 LUFS, -2.3 dBTP)
              replaces ffmpeg loudnorm (which varies across runs and pumps quiet passages)
"""
import subprocess
import numpy as np
from scipy import ndimage, signal

SR = 48000


def db(x):
    return 10.0 ** (np.asarray(x, dtype=np.float64) / 20.0)


def sstep(a, b, x):
    u = np.clip((x - a) / max(1e-6, b - a), 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)


def env(pts, N, sr=SR):
    ts = np.array([p[0] for p in pts], dtype=np.float64)
    vs = np.array([p[1] for p in pts], dtype=np.float64)
    return np.interp(np.arange(N) / sr, ts, vs).astype(np.float32)


def fade(x, fi=0.02, fo=0.04, sr=SR):
    y = x.copy()
    n = len(y)
    ni = min(n, int(fi * sr))
    no = min(n, int(fo * sr))
    if ni > 0:
        y[:ni] *= np.linspace(0, 1, ni, dtype=np.float32)[:, None]
    if no > 0:
        y[-no:] *= np.linspace(1, 0, no, dtype=np.float32)[:, None]
    return y


def load_wav(path, sr=SR, ss=None, t=None, af=None):
    cmd = ['ffmpeg', '-v', 'error']
    if ss is not None:
        cmd += ['-ss', str(ss)]
    cmd += ['-i', path]
    if t is not None:
        cmd += ['-t', str(t)]
    if af:
        cmd += ['-af', af]
    cmd += ['-ar', str(sr), '-ac', '2', '-f', 'f32le', '-']
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).copy()


def fx(x, af, sr=SR):
    raw = subprocess.run(
        ['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '2', '-i', '-', '-af', af, '-f', 'f32le', '-ar', str(sr), '-ac', '2', '-'],
        input=x.astype(np.float32).tobytes(), capture_output=True, check=True,
    ).stdout
    y = np.frombuffer(raw, np.float32).reshape(-1, 2)
    if len(y) < len(x):
        y = np.pad(y, ((0, len(x) - len(y)), (0, 0)))
    return y[:len(x)].copy()


def put(dst, clip, at_sec, gain_db=0.0, pan=0.0, align='start', sr=SR):
    n = len(clip)
    i0 = int(round(at_sec * sr)) - (n if align == 'end' else 0)
    s0 = max(0, -i0)
    d0 = max(0, i0)
    k = min(n - s0, len(dst) - d0)
    if k <= 0:
        return
    g = float(db(gain_db))
    l_g = g * np.cos((pan + 1) * np.pi / 4) * np.sqrt(2)
    r_g = g * np.sin((pan + 1) * np.pi / 4) * np.sqrt(2)
    seg = clip[s0:s0 + k]
    dst[d0:d0 + k, 0] += seg[:, 0] * l_g
    dst[d0:d0 + k, 1] += seg[:, 1] * r_g


def loop_clip(clip, total_samples, xfade_s=0.15, sr=SR):
    n = len(clip)
    xf = min(n // 4, int(xfade_s * sr))
    step = max(1, n - xf)
    out = np.zeros((total_samples, 2), dtype=np.float32)
    pos = 0
    while pos < total_samples:
        k = min(n, total_samples - pos)
        seg = clip[:k].copy()
        if pos > 0 and xf > 0:
            m = min(xf, k)
            seg[:m] *= np.linspace(0, 1, m, dtype=np.float32)[:, None]
        if pos + k < total_samples and xf > 0 and k == n:
            seg[-xf:] *= np.linspace(1, 0, xf, dtype=np.float32)[:, None]
        out[pos:pos + k] += seg
        pos += step
    return out


def voice_duck_mask(voice, sr=SR):
    """Smooth 0..1 envelope indicating active speech (for carving ambience/music)."""
    hop = int(0.02 * sr)
    n = len(voice) // hop
    rms = np.sqrt(np.mean(voice[:n * hop].mean(1).reshape(n, hop) ** 2, 1))
    active = (rms > max(rms.max() * float(db(-34)), 1e-5)).astype(np.float32)
    active = ndimage.maximum_filter1d(active, 9)
    t_all = np.arange(len(voice)) / sr
    d = np.interp(t_all, (np.arange(n) + 0.5) * hop / sr, active).astype(np.float32)
    return signal.filtfilt(*signal.butter(1, 6, fs=sr), d).clip(0, 1).astype(np.float32)


def carve(x, duck_mask, depth_db, sr=SR):
    band = fx(x, 'bandpass=f=2200:width_type=o:w=2.2', sr=sr)
    return x - band * float(1 - db(-depth_db)) * duck_mask[:, None]


def unmask(x, voice, cues=(), margin_db=-9.0, sr=SR):
    """Speech-band ducker: per 50 ms, pulls x's 1-4 kHz band to `margin_db` under voice (matches vp sfx check)."""
    N = len(x)
    TT = np.arange(N) / sr
    bb, ab = signal.butter(4, [1000, 4000], btype='band', fs=sr)
    vb = signal.lfilter(bb, ab, voice.mean(1))
    xb = signal.lfilter(bb, ab, x.mean(1))
    xz = signal.sosfiltfilt(signal.butter(3, [900, 4500], btype='band', fs=sr, output='sos'), x, axis=0).astype(np.float32)
    hop = int(0.05 * sr)
    n = N // hop
    ve = np.sqrt(np.mean(vb[:n * hop].reshape(n, hop) ** 2, 1))
    se = np.sqrt(np.mean(xb[:n * hop].reshape(n, hop) ** 2, 1))
    speaking = ve > max(ve.max() * float(db(-36)), 1e-6)
    g = np.ones(n, dtype=np.float64)
    if speaking.any():
        r = 20 * np.log10(np.maximum(se, 1e-9) / np.maximum(ve, 1e-9))
        g[speaking] = np.minimum(1.0, db(margin_db - r[speaking]))
        g = np.minimum(g, np.minimum(np.r_[g[1:], 1.0], np.r_[1.0, g[:-1]]))
    for c in cues:
        if not c.get('silent') and c.get('kind') in ('pop', 'whoosh', 'click'):
            k = int(c['f'] / 30 / 0.05)
            g[max(0, k - 1):k + 3] = 1.0
    gs = np.interp(TT, (np.arange(n) + 0.5) * hop / sr, g).astype(np.float32)
    gs = signal.filtfilt(*signal.butter(1, 12, fs=sr), gs).astype(np.float32)
    return x - xz * (1.0 - np.clip(gs, 0.0, 1.0))[:, None]


def master(x, target_lufs=-14.0, ceil_dbtp=-2.3, sr=SR):
    """Deterministic master: static gain -> 4x-oversampled lookahead true-peak limiter -> exact LUFS trim."""
    import pyloudnorm as pyln
    meter = pyln.Meter(sr)
    lim = float(db(ceil_dbtp))

    def limit(y):
        u = signal.resample_poly(y, 4, 1, axis=0)
        pk = np.abs(u).max(1)
        need = np.minimum(1.0, lim / np.maximum(pk, 1e-9))
        w = 4 * int(0.004 * sr)
        need = -ndimage.maximum_filter1d(-need, 2 * w + 1)
        a = 1.0 - np.exp(-1.0 / (4 * sr * 0.08))
        rel = signal.lfilter([a], [1.0, -(1.0 - a)], 1.0 - need)
        gain = 1.0 - np.maximum(1.0 - need, rel)
        return signal.resample_poly(u * gain[:, None], 1, 4, axis=0)[:len(y)]

    cur = meter.integrated_loudness(x)
    if not np.isfinite(cur):
        return x.astype(np.float32)
    y = x * float(db(target_lufs - cur))
    for _ in range(4):
        y = limit(y)
        y = y * float(db(target_lufs - meter.integrated_loudness(y)))
    y = limit(y)
    L = meter.integrated_loudness(y)
    tp = 20 * np.log10(max(1e-9, np.abs(signal.resample_poly(y, 4, 1, axis=0)).max()))
    print(f'master: {L:.2f} LUFS, true peak {tp:.2f} dBTP')
    return y.astype(np.float32)


def write_wav(path, x, sr=SR):
    assert np.isfinite(x).all(), f'non-finite audio in {path}'
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(sr), '-ac', '2', '-i', '-', path],
        input=x.astype(np.float32).tobytes(), check=True,
    )
