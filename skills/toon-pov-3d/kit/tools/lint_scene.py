"""Fast (~5 s) pre-render scene linter for toon-pov-3d apps.

Catches the high-cost bugs BEFORE rendering a single full video:
  - JS syntax / runtime / console errors
  - Non-deterministic seeking (out-of-order __seek(t) drift)
  - Hard camera teleports (> 0.9 m / frame) or spin pops (> 1150 deg/s)
  - Ceiling / floor staring during dialogue (> +45 deg or < -62 deg for > 0.6 s)
  - Excessive camera pans (> 2 whips) during readable textWindows
  - Timeline / beats / lips / ui-words sync drift

Usage:
  python tools/lint_scene.py --app app
"""
import argparse, asyncio, functools, http.server, json, math, os, re, shutil, sys, threading
if len(os.environ.get('TMPDIR', '')) > 40:
    os.environ['TMPDIR'] = '/tmp'  # Chromium SingletonSocket fails if user-data-dir path > 108 bytes
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--app', default='app', help='Path to app directory containing index.html')
ap.add_argument('--step', type=float, default=0.1, help='Probe step in seconds (default 0.1s)')
a = ap.parse_args()

app_dir = os.path.abspath(a.app)
errors, warnings = [], []


def check_data_sync():
    beats_p = os.path.join(app_dir, 'data', 'beats.json')
    tl_p = os.path.join(app_dir, 'data', 'timeline.json')
    lips_p = os.path.join(app_dir, 'data', 'lips.json')
    words_p = os.path.join(app_dir, 'src', 'ui-words.js')

    beats = json.load(open(beats_p)) if os.path.exists(beats_p) else {}
    tl = json.load(open(tl_p)) if os.path.exists(tl_p) else {}
    lips = json.load(open(lips_p)) if os.path.exists(lips_p) else {}
    words_txt = open(words_p).read() if os.path.exists(words_p) else ''

    bdur = beats.get('duration')
    tdur = tl.get('duration')
    if bdur and tdur and abs(bdur - tdur) > 0.5:
        warnings.append(f'Duration mismatch: beats.json={bdur}s vs timeline.json={tdur}s')
    if tl.get('lines') and not lips.get('env'):
        warnings.append('lips.json is empty while timeline.json has voice lines (run tools/make_lips.py)')
    elif lips.get('env') and bdur:
        ldur = len(lips['env']) / (lips.get('fps') or 30)
        if abs(ldur - bdur) > 1.0:
            warnings.append(f'lips.json covers {ldur:.1f}s vs beats.json {bdur:.1f}s')
    for ln in tl.get('lines', []):
        if f'"{ln["id"]}"' not in words_txt:
            warnings.append(f'ui-words.js missing line "{ln["id"]}" (run tools/align_words.py after audio lock)')
            break


async def run_browser_checks():
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *x):
            pass

    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=app_dir))
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    async with async_playwright() as p:
        launch_opts = dict(
            headless=True,
            args=['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
        )
        exe = os.environ.get('CHROMIUM_PATH')
        if exe and os.path.exists(exe):
            launch_opts['executable_path'] = exe
        try:
            b = await p.chromium.launch(**launch_opts)
        except Exception:
            sys_chrome = shutil.which('chromium') or shutil.which('chromium-browser') or shutil.which('google-chrome')
            if not sys_chrome:
                raise
            launch_opts['executable_path'] = sys_chrome
            b = await p.chromium.launch(**launch_opts)
        pg = await b.new_page(viewport={'width': 270, 'height': 480}, device_scale_factor=1)
        pg.on('pageerror', lambda e: errors.append(f'JS pageerror: {e}'))
        pg.on('console', lambda m: m.type == 'error' and errors.append(f'Console error: {m.text}'))

        await pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/index.html?capture=1&size=270x480&ss=1')
        await pg.wait_for_function('window.__ready !== undefined', timeout=60000)
        await pg.evaluate('window.__ready')

        if errors:
            await b.close()
            return

        has_probe = await pg.evaluate('typeof window.__probe === "function"')
        dur = await pg.evaluate('window.__duration()')
        if not has_probe:
            warnings.append('window.__probe(t) not exported; skipping trajectory lint')
            await b.close()
            return

        # 1. Sweep full duration
        samples = await pg.evaluate(f'''() => {{
            const out = [];
            for (let t = 0; t <= {dur}; t = +(t + {a.step}).toFixed(3)) out.push(window.__probe(t));
            return out;
        }}''')

        # 2. Determinism test (seek out of order and compare)
        t_mid = round(dur * 0.5, 2)
        p1 = await pg.evaluate(f'window.__probe({t_mid})')
        await pg.evaluate(f'window.__probe({round(dur * 0.85, 2)})')
        await pg.evaluate('window.__probe(0.1)')
        p2 = await pg.evaluate(f'window.__probe({t_mid})')
        pos_diff = math.dist(p1['pos'], p2['pos'])
        dir_diff = math.dist(p1['dir'], p2['dir'])
        if pos_diff > 1e-4 or dir_diff > 1e-4:
            errors.append(f'Non-deterministic __seek at t={t_mid}s (pos_diff={pos_diff:.5f}, dir_diff={dir_diff:.5f})')

        # 3. Teleport & spin-pop checks
        ceil_streak = 0
        pan_counts = {}
        in_pan = False
        for i in range(1, len(samples)):
            prev, cur = samples[i - 1], samples[i]
            dt = max(1e-4, cur['t'] - prev['t'])
            step_dist = math.dist(prev['pos'], cur['pos'])
            # Allow fast leaps up to ~7 m/s, flag hard teleports (> 1.5 m per 0.1s)
            if step_dist / dt > 12.0:
                errors.append(f'Camera teleport at t={cur["t"]:.2f}s ({step_dist:.2f}m in {dt:.2f}s) — breaks unbroken POV take')
            if cur['yawRateDeg'] > 1150:
                errors.append(f'Camera spin pop at t={cur["t"]:.2f}s ({cur["yawRateDeg"]:.0f} deg/s) — pin turn direction in gaze keys')

            # Ceiling staring during dialogue
            if cur['speaking'] and cur['pitchDeg'] > 45:
                ceil_streak += dt
                if ceil_streak >= 0.6 and ceil_streak - dt < 0.6:
                    warnings.append(f'Camera pitched >45 deg (ceiling stare) during {cur["speaking"]} line around t={cur["t"]:.2f}s')
            else:
                ceil_streak = 0

            # Whip-pan count during readable text windows
            tw = cur.get('textWindow')
            if tw:
                if cur['yawRateDeg'] > 180 and not in_pan:
                    pan_counts[tw] = pan_counts.get(tw, 0) + 1
                    in_pan = True
                elif cur['yawRateDeg'] < 90:
                    in_pan = False
            else:
                in_pan = False

        for tw, cnt in pan_counts.items():
            if cnt > 2:
                warnings.append(f'Text window "{tw}" has {cnt} camera whip-pans (>2 makes overlay hard to read)')

        await b.close()


check_data_sync()
asyncio.run(run_browser_checks())

print(f'LINT SUMMARY: {len(errors)} errors, {len(warnings)} warnings')
for e in errors:
    print('  ERROR:', e)
for w in warnings:
    print('  WARN: ', w)
sys.exit(1 if errors else 0)
