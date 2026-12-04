"""Deterministic Three.js + HTML capture with fast animatic mode, dirty-range patching, and contact sheets.

Examples:
  # Keyframe look-dev + instant contact sheet:
  python capture.py --out ../look --t 0.5 2.0 4.0 5.5 --sheet ../look/sheet.jpg --cols 4

  # Fast half-res animatic (4x faster than full render):
  python capture.py --out ../anim-frames --from 0 --fps 15 --size 540x960 --ss 1.0 --jpg

  # Full 1080x1920 render (resumable with --skip-existing):
  python capture.py --out ../frames --from 0 --fps 30 --size 1080x1920 --ss 1.5 --jpg --skip-existing

  # Dirty-range patch (re-render ONLY touched seconds in ~30s instead of 17 min!):
  python capture.py --out ../frames --ranges 24.5-27.5 41.0-44.0 --fps 30 --size 1080x1920 --ss 1.5 --jpg
"""
import argparse, asyncio, functools, http.server, math, os, shutil, subprocess, sys, threading, time
if len(os.environ.get('TMPDIR', '')) > 40:
    os.environ['TMPDIR'] = '/tmp'  # Chromium SingletonSocket fails if user-data-dir path > 108 bytes
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--out', required=True)
ap.add_argument('--t', type=float, nargs='*', help='Specific timestamps to capture as t_XX.XX.png')
ap.add_argument('--from', dest='t0', type=float, default=None)
ap.add_argument('--to', dest='t1', type=float, default=None)
ap.add_argument('--ranges', nargs='*', help='Dirty time ranges start-end (e.g. 12.0-15.5 40.0-44.0) to overwrite in --out')
ap.add_argument('--fps', type=int, default=30)
ap.add_argument('--size', default='1080x1920')
ap.add_argument('--ss', default='1.5')
ap.add_argument('--start-frame', type=int, default=0)
ap.add_argument('--skip-existing', action='store_true')
ap.add_argument('--jpg', action='store_true')
ap.add_argument('--q', default='', help='Extra query string, e.g. &dbg=1')
ap.add_argument('--sheet', default=None, help='Optional contact sheet output path when using --t')
ap.add_argument('--cols', type=int, default=4)
ap.add_argument('--allow-errors', action='store_true')
a = ap.parse_args()

root = os.path.dirname(os.path.abspath(__file__))

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *x):
        pass

srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=root))
threading.Thread(target=srv.serve_forever, daemon=True).start()
W, H = map(int, a.size.split('x'))
os.makedirs(a.out, exist_ok=True)


async def main():
    async with async_playwright() as p:
        launch_opts = dict(
            headless=True,
            args=[
                '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist',
                '--enable-unsafe-swiftshader', '--disable-gpu-watchdog',
                '--disable-background-timer-throttling',
            ],
        )
        # Prefer Playwright-bundled Chromium; fall back to system Chromium if present and bundled is missing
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
        pg = await b.new_page(viewport={'width': W, 'height': H}, device_scale_factor=1)
        errs = []
        pg.on('pageerror', lambda e: errs.append(f'PAGEERROR: {e}'))
        pg.on('console', lambda m: m.type == 'error' and errs.append(f'CONSOLE: {m.text}'))

        url = f'http://127.0.0.1:{srv.server_address[1]}/index.html?capture=1&size={a.size}&ss={a.ss}{a.q}'
        await pg.goto(url)
        await pg.wait_for_function('window.__ready !== undefined', timeout=60000)
        await pg.evaluate('window.__ready')

        if errs and not a.allow_errors:
            print('ABORT — JS errors on load:', *errs[:10], sep='\n  ', file=sys.stderr)
            await b.close()
            sys.exit(1)

        dur = await pg.evaluate('window.__duration()')
        times = []
        is_stills = bool(a.t)
        if a.t:
            times = [(i, t) for i, t in enumerate(a.t)]
        elif a.ranges:
            seen = set()
            for rg in a.ranges:
                r0, r1 = map(float, rg.split('-'))
                f0 = max(0, int(math.floor(r0 * a.fps)))
                f1 = min(int(round(dur * a.fps)), int(math.ceil(r1 * a.fps)))
                for fi in range(f0, f1):
                    if fi not in seen:
                        seen.add(fi)
                        times.append((fi, fi / a.fps))
            times.sort()
        else:
            t0 = a.t0 if a.t0 is not None else 0.0
            t1 = a.t1 if a.t1 is not None else dur
            n = int(round((t1 - t0) * a.fps))
            times = [(a.start_frame + i, t0 + (a.start_frame + i) / a.fps) for i in range(n - a.start_frame)]

        el = await pg.query_selector('#stage')
        st = time.time()
        captured_paths = []
        skipped = 0
        for k, (i, t) in enumerate(times):
            ext = 'jpg' if a.jpg else 'png'
            name = f'{a.out}/t_{t:06.2f}.{ext}' if is_stills else f'{a.out}/f_{i:05d}.{ext}'
            if a.skip_existing and os.path.exists(name) and os.path.getsize(name) > 1024:
                skipped += 1
                captured_paths.append(name)
                continue
            await pg.evaluate(f'window.__seek({t}, {int(round(t * a.fps))})')
            await pg.evaluate('new Promise(r => requestAnimationFrame(() => r()))')
            if a.jpg:
                await el.screenshot(path=name, type='jpeg', quality=95)
            else:
                await el.screenshot(path=name)
            captured_paths.append(name)
            if errs and not a.allow_errors:
                print(f'ABORT — JS error at t={t:.2f}:', *errs[:5], sep='\n  ', file=sys.stderr)
                await b.close()
                sys.exit(1)
            if k % 60 == 0 or k == len(times) - 1:
                print(f'{k + 1}/{len(times)} t={t:.2f}s ({time.time() - st:.1f}s, skipped={skipped})', flush=True)

        await b.close()

        if a.sheet and is_stills and captured_paths:
            from PIL import Image, ImageDraw
            imgs = [Image.open(p) for p in captured_paths]
            tw = 360
            th = int(round(tw * imgs[0].height / imgs[0].width))
            cols = min(a.cols, len(imgs))
            rows = math.ceil(len(imgs) / cols)
            sheet = Image.new('RGB', (cols * tw, rows * th), (18, 18, 20))
            draw = ImageDraw.Draw(sheet)
            for idx, (im, (_, ts)) in enumerate(zip(imgs, times)):
                r, c = divmod(idx, cols)
                thumb = im.resize((tw, th), Image.Resampling.LANCZOS)
                sheet.paste(thumb, (c * tw, r * th))
                draw.rectangle([c * tw + 6, r * th + 6, c * tw + 96, r * th + 30], fill=(0, 0, 0))
                draw.text((c * tw + 12, r * th + 12), f't={ts:05.2f}s', fill=(255, 255, 255))
            os.makedirs(os.path.dirname(os.path.abspath(a.sheet)), exist_ok=True)
            sheet.save(a.sheet, quality=90)
            print(f'sheet: {a.sheet} ({cols}x{rows})')


asyncio.run(main())
