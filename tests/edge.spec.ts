import { expect, test, type Page } from '@playwright/test';

// Behaviour at the edges: unusual sources and option values, sizing, races,
// lifecycle. The fixture page exposes `M8rix` and a `t` helper object.
declare const t: any;
declare const M8rix: any;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/tests/fixtures/index.html');
  await page.waitForFunction('window.ready');
  return errors;
}

const RED = [255, 0, 0, 255];
const isRed = ([r, g, b]: number[]) => r! > 200 && g! < 70 && b! < 70;

test.describe('source types', () => {
  test('an <img> element, an ImageBitmap and an OffscreenCanvas', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const out: Record<string, number[] | string> = {};

      const img = new Image();
      img.src = t.solid('#f00', 48, 32).toDataURL();
      await matrix.setSource(img); // not loaded yet: setSource waits for it
      out.img = t.led(matrix, 24, 16);

      await matrix.setSource(await createImageBitmap(t.solid('#0f0', 48, 32)));
      out.bitmap = t.led(matrix, 24, 16);

      if (typeof OffscreenCanvas === 'function') {
        const offscreen = new OffscreenCanvas(48, 32);
        const ctx = offscreen.getContext('2d')!;
        ctx.fillStyle = '#00f';
        ctx.fillRect(0, 0, 48, 32);
        await matrix.setSource(offscreen);
        out.offscreen = t.led(matrix, 24, 16);
      } else {
        out.offscreen = 'unsupported';
      }
      return out;
    });
    expect(result.img).toEqual(RED);
    expect(result.bitmap).toEqual([0, 255, 0, 255]);
    if (result.offscreen !== 'unsupported') expect(result.offscreen).toEqual([0, 0, 255, 255]);
  });

  test('a <video> is sampled every frame', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      // A video fed by a canvas, so no media file is needed.
      const feed = t.solid('#f00', 96, 64);
      const ctx = feed.getContext('2d');
      const paint = (color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 96, 64);
      };
      const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
      video.srcObject = (feed as HTMLCanvasElement).captureStream();
      const repaint = setInterval(() => paint(ctx.fillStyle), 30); // keep frames flowing
      // Wait for a frame rather than for play() to resolve: WebKit on Linux can
      // leave that promise pending for a canvas stream.
      video.play().catch(() => {});
      if (!(await t.until(() => video.readyState >= 2 && video.videoWidth > 0, 5000))) {
        clearInterval(repaint);
        return null;
      }

      const matrix = t.create({ autoStart: true });
      await matrix.setSource(video);
      await t.wait(300);
      const first = t.led(matrix, 24, 16);
      paint('#00f');
      await t.wait(500);
      const second = t.led(matrix, 24, 16);
      clearInterval(repaint);
      return { first, second };
    });
    test.skip(!result, 'this browser build cannot play a canvas stream');
    expect(isRed(result!.first)).toBe(true);
    expect(result!.second[2]).toBeGreaterThan(200);
    expect(result!.second[0]).toBeLessThan(70);
  });

  test('SVG markup without an xmlns attribute', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await matrix.setSource('<svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg>').catch(() => {});
      return { led: t.led(matrix, 24, 16), errors };
    });
    expect(result.errors).toEqual([]);
    expect(result.led).toEqual(RED);
  });

  test('an SVG with no viewBox or size, and one sized in percentages', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ fit: 'fill' });
      const ns = 'xmlns="http://www.w3.org/2000/svg"';
      await matrix.setSource(`<svg ${ns}><rect width="100%" height="100%" fill="#f00"/></svg>`);
      const bare = t.lit(matrix);
      await matrix.setSource(`<svg ${ns} width="100%" height="100%"><rect width="100%" height="100%" fill="#f00"/></svg>`);
      return { bare, percent: t.lit(matrix) };
    });
    expect(result).toEqual({ bare: 48 * 32, percent: 48 * 32 });
  });

  test('a data: SVG URL', async ({ page }) => {
    await open(page);
    const led = await page.evaluate(async () => {
      const matrix = t.create();
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg>';
      await matrix.setSource(`data:image/svg+xml,${encodeURIComponent(svg)}`);
      return t.led(matrix, 24, 16);
    });
    expect(led).toEqual(RED);
  });

  test('gradients, clip paths and <use> inside an SVG survive capture', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const svg = t.svg(`<svg viewBox="0 0 48 32">
        <defs>
          <linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>
          <clipPath id="c"><rect width="48" height="16"/></clipPath>
          <rect id="r" width="8" height="8" fill="#0f0"/>
        </defs>
        <rect width="48" height="32" fill="url(#g)" clip-path="url(#c)"/>
        <use href="#r" x="20" y="20"/>
      </svg>`);
      const matrix = t.create();
      await matrix.setSource(svg);
      return {
        left: t.led(matrix, 2, 8), right: t.led(matrix, 45, 8),
        clipped: t.led(matrix, 2, 28), used: t.led(matrix, 24, 24),
      };
    });
    expect(result.left[0]).toBeGreaterThan(200);
    expect(result.right[2]).toBeGreaterThan(200);
    expect(result.clipped[3]).toBe(0);
    expect(result.used).toEqual([0, 255, 0, 255]);
  });

  test('bad input rejects with a useful error and leaves the matrix usable', async ({ page }) => {
    const pageErrors = await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const events: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => events.push(error.message));
      const fail = (input: unknown) => matrix.setSource(input).then(() => 'resolved', (e: Error) => e.message);

      const messages = {
        div: await fail(document.createElement('div')),
        number: await fail(42),
        object: await fail({}),
        brokenMarkup: await fail('<svg><rect'),
        notSvg: await fail('<div>hello</div>'),
        brokenImg: await fail(Object.assign(new Image(), { src: '/tests/fixtures/missing.png' })),
        emptyImg: await fail(new Image()),
        missingImage: await fail('/tests/fixtures/missing.png'),
      };
      await matrix.setSource(t.solid('#f00'));
      return { messages, events: events.length, led: t.led(matrix, 24, 16) };
    });
    for (const [name, message] of Object.entries(result.messages)) {
      expect(message, name).toMatch(/^m8rix: /);
    }
    expect(result.events).toBe(Object.keys(result.messages).length);
    expect(result.led).toEqual(RED);
    expect(pageErrors).toEqual([]);
  });

  test('a cross-origin image without CORS headers is reported once and does not break the display', async ({ page }) => {
    const pageErrors = await open(page);
    // The test server on another origin (127.0.0.1, not localhost); it sends no CORS headers.
    const result = await page.evaluate(async () => {
      const other = 'http://127.0.0.1:4173/tests/fixtures';
      const outcomes: Record<string, unknown> = {};
      for (const renderer of ['webgl', '2d']) {
        const matrix = t.create({ renderer, autoStart: true });
        if (!matrix.activeRenderer) continue;
        const errors: string[] = [];
        matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
        const outcome = (promise: Promise<unknown>) => promise.then(() => 'resolved', () => 'rejected');

        // By URL the browser refuses to load it at all.
        const image = await outcome(matrix.setSource(`${other}/pixel.png`));
        const svg = await outcome(matrix.setSource(`${other}/half.svg`));
        const loadErrors = errors.length;

        // An element the page loaded itself can be shown by Canvas 2D but not read
        // by WebGL, which reports it.
        const img = new Image();
        img.src = `${other}/pixel.png`;
        await img.decode();
        await matrix.setSource(img);
        await t.wait(300); // many frames: the error must not repeat
        const drawErrors = errors.length - loadErrors;

        // Another source still works afterwards. (Canvas 2D showed the image, so
        // the browser no longer lets that canvas be read back to check.)
        await matrix.setSource(t.solid('#f00'));
        await t.wait(100);
        const centre = renderer === 'webgl' ? t.output(matrix, 24, 16) : null;
        outcomes[renderer] = { image, svg, loadErrors, drawErrors, total: errors.length, centre };
        matrix.destroy();
      }
      return outcomes as Record<string, { image: string; svg: string; loadErrors: number; drawErrors: number; total: number; centre: number[] | null }>;
    });
    for (const [renderer, outcome] of Object.entries(result)) {
      expect(outcome.image, renderer).toBe('rejected');
      expect(outcome.svg, renderer).toBe('rejected');
      expect(outcome.loadErrors, renderer).toBe(2);
      expect(outcome.drawErrors, renderer).toBe(renderer === 'webgl' ? 1 : 0);
      expect(outcome.total, renderer).toBe(outcome.loadErrors + outcome.drawErrors);
      if (outcome.centre) expect(isRed(outcome.centre), renderer).toBe(true);
    }
    // WebKit surfaces its own log line about the refused request as a page error.
    expect(pageErrors.filter((message) => !message.includes('access control checks'))).toEqual([]);
  });
});

test.describe('setSource', () => {
  test('null clears the display', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      let ready = 0;
      matrix.on('ready', () => ready++);
      await matrix.setSource(t.solid('#f00'));
      const before = t.lit(matrix);
      await matrix.setSource(null);
      matrix.render();
      return { before, after: t.lit(matrix), ready };
    });
    expect(result).toEqual({ before: 48 * 24, after: 0, ready: 1 });
  });

  test('the latest call wins when an earlier source is slower to load', async ({ page }) => {
    await open(page);
    await page.route('**/slow.svg', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32"><rect width="48" height="32" fill="#00f"/></svg>',
      });
    });
    const result = await page.evaluate(async () => {
      const matrix = t.create({ autoStart: true });
      const ready: unknown[] = [];
      matrix.on('ready', ({ source }: { source: unknown }) => ready.push(typeof source));
      const slow = matrix.setSource('/tests/fixtures/slow.svg');
      const fast = matrix.setSource(t.solid('#f00'));
      await Promise.all([slow, fast]);
      await t.wait(600);
      return { led: t.led(matrix, 24, 16), ready };
    });
    expect(result.led).toEqual(RED);
    expect(result.ready).toEqual(['object']); // the superseded URL never reports ready
  });

  test('a superseded source that fails does not report an error', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      const failing = matrix.setSource('/tests/fixtures/missing.svg').then(() => 'resolved', () => 'rejected');
      await matrix.setSource(t.solid('#f00'));
      return { failing: await failing, errors, led: t.led(matrix, 24, 16) };
    });
    expect(result).toEqual({ failing: 'resolved', errors: [], led: RED });
  });

  test('on() returns an unsubscribe function, and off() removes a listener', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const calls = { a: 0, b: 0, c: 0 };
      const offA = matrix.on('ready', () => calls.a++);
      const b = () => calls.b++;
      matrix.on('ready', b);
      matrix.on('ready', () => calls.c++);
      await matrix.setSource(t.solid('#f00'));
      offA();
      matrix.off('ready', b);
      await matrix.setSource(t.solid('#0f0'));
      return calls;
    });
    expect(result).toEqual({ a: 1, b: 1, c: 2 });
  });
});

test.describe('options', () => {
  test('background fills the LEDs the source leaves off', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ background: '#00f' });
      await matrix.setSource(t.solid('#f00')); // a 48 x 24 band
      const withBackground = { band: t.led(matrix, 24, 16), edge: t.led(matrix, 24, 1), lit: t.lit(matrix) };
      matrix.background = null;
      matrix.render();
      return { withBackground, withoutLit: t.lit(matrix) };
    });
    expect(result.withBackground).toEqual({ band: RED, edge: [0, 0, 255, 255], lit: 48 * 32 });
    expect(result.withoutLit).toBe(48 * 24);
  });

  test('smoothing: false samples without blending', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      // Three source pixels per LED, black-white-black: the middle one is the
      // nearest sample, and the average is a dark grey.
      const canvas = t.solid('#000', 144, 96);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      for (let x = 1; x < 144; x += 3) ctx.fillRect(x, 0, 1, 96);
      const matrix = t.create({ smoothing: false });
      await matrix.setSource(canvas);
      const nearest = t.led(matrix, 24, 16)[0];
      matrix.smoothing = true;
      matrix.render();
      return { nearest, smoothed: t.led(matrix, 24, 16)[0] };
    });
    expect(result.nearest).toBe(255);
    expect(result.smoothed).toBeGreaterThan(60);
    expect(result.smoothed).toBeLessThan(110);
  });

  for (const renderer of ['webgl', '2d'] as const) {
    test(`offColor, panelColor and brightness are drawn (${renderer})`, async ({ page }) => {
      await open(page);
      const result = await page.evaluate(async (renderer) => {
        const matrix = t.create({ renderer, offColor: '#004000', panelColor: '#000040' });
        if (!matrix.activeRenderer) return null;
        await matrix.setSource(t.solid('#808080'));
        const out = {
          unlit: t.output(matrix, 24, 1),
          panel: t.output(matrix, 24, 1, 0.5, 0.5),
          bright: 0, dim: 0, zero: 0,
        };
        matrix.offColor = matrix.panelColor = '#000';
        matrix.brightness = 1;
        out.dim = t.output(matrix, 24, 16)[0];
        matrix.brightness = 1.8;
        out.bright = t.output(matrix, 24, 16)[0];
        matrix.brightness = 0;
        out.zero = t.output(matrix, 24, 16)[0];
        return out;
      }, renderer);
      test.skip(result === null, 'renderer not available');
      const { unlit, panel, bright, dim, zero } = result!;
      expect(unlit[1]).toBeGreaterThan(40);
      expect(unlit[2]).toBeLessThan(20);
      expect(panel[2]).toBeGreaterThan(40);
      expect(panel[1]).toBeLessThan(20);
      expect(bright).toBeGreaterThan(dim + 40);
      expect(zero).toBeLessThan(10);
    });

    test(`nonsense option values never throw (${renderer})`, async ({ page }) => {
      const pageErrors = await open(page);
      const result = await page.evaluate(async (renderer) => {
        const matrix = t.create({ renderer, autoStart: true });
        if (!matrix.activeRenderer) return null;
        const errors: string[] = [];
        matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
        await matrix.setSource(t.solid('#f00'));
        const sizes: number[][] = [];
        const bad: Record<string, unknown[]> = {
          cols: [0, -5, NaN, 2.6, '12', Infinity, undefined, null],
          rows: [0, -5, NaN, 2.6, '12', undefined, null],
          dotSize: [-1, 5, NaN, 'x', undefined],
          roundness: [-1, 5, NaN, undefined],
          glow: [-1, 1e9, Infinity, NaN, undefined],
          brightness: [-1, 1e9, Infinity, NaN, undefined],
          offColor: ['not-a-colour', '', undefined, null, 7],
          panelColor: ['not-a-colour', '', undefined, null],
          background: ['not-a-colour', '', undefined],
          fit: ['nope', undefined],
          maxPixelRatio: [0, -1, NaN, undefined, 1000],
        };
        for (const [name, values] of Object.entries(bad)) {
          const original = matrix[name];
          for (const value of values) {
            matrix[name] = value;
            matrix.render();
            await t.frames(1);
            if (name === 'cols' || name === 'rows') sizes.push([matrix.pixels.width, matrix.pixels.height]);
          }
          matrix[name] = original;
        }
        matrix.render();
        await t.frames(2);
        return {
          errors,
          sizesOk: sizes.every(([w, h]) => Number.isInteger(w) && Number.isInteger(h) && w! >= 1 && h! >= 1),
          canvas: [matrix.canvas.width, matrix.canvas.height],
          centre: t.output(matrix, 24, 16),
        };
      }, renderer);
      test.skip(result === null, 'renderer not available');
      expect(result!.errors).toEqual([]);
      expect(result!.sizesOk).toBe(true);
      expect(result!.canvas).toEqual([480, 320]);
      expect(isRed(result!.centre)).toBe(true);
      expect(pageErrors).toEqual([]);
    });
  }

  test('an option passed as undefined falls back to its default', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(() => {
      const matrix = new M8rix(t.stage, { cols: undefined, rows: undefined, glow: undefined, autoStart: false });
      return { cols: matrix.cols, rows: matrix.rows, glow: matrix.glow, grid: [matrix.pixels.width, matrix.pixels.height] };
    });
    expect(result).toEqual({ cols: 96, rows: 64, glow: 0.5, grid: [96, 64] });
  });

  test('a huge grid and a 1 x 1 grid both draw', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const big = t.create({ cols: 1024, rows: 768 });
      await big.setSource(t.solid('#f00', 400, 300));
      const bigLit = t.lit(big);
      big.destroy();
      const tiny = t.create({ cols: 1, rows: 1 });
      await tiny.setSource(t.solid('#f00', 10, 10));
      return { bigLit, tiny: t.output(tiny, 0, 0) };
    });
    expect(result.bigLit).toBe(1024 * 768);
    expect(isRed(result.tiny)).toBe(true);
  });
});

test.describe('sizing', () => {
  test('the drawing buffer follows the container as it is resized', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(t.solid('#f00'));
      const before = [matrix.canvas.width, matrix.canvas.height];
      t.stage.style.width = '240px';
      await t.frames(4);
      const after = [matrix.canvas.width, matrix.canvas.height];
      return { before, after, centre: t.output(matrix, 24, 16) };
    });
    expect(result.before).toEqual([480, 320]);
    expect(result.after).toEqual([240, 160]);
    expect(isRed(result.centre)).toBe(true);
  });

  test('an explicit height that does not match centres the grid with square LEDs', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      t.stage.style.height = '480px'; // 480 x 480 for a 48 x 32 grid: 80px bands above and below
      const matrix = t.create();
      await matrix.setSource(t.solid('#f00', 48, 32));
      matrix.render();
      const copy = Object.assign(document.createElement('canvas'), { width: matrix.canvas.width, height: matrix.canvas.height });
      const ctx = copy.getContext('2d')!;
      ctx.drawImage(matrix.canvas, 0, 0);
      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      return { size: [matrix.canvas.width, matrix.canvas.height], above: at(245, 40), first: at(245, 85), last: at(245, 395), below: at(245, 440) };
    });
    expect(result.size).toEqual([480, 480]);
    expect(result.above[3]).toBe(0);
    expect(result.below[3]).toBe(0);
    expect(isRed(result.first)).toBe(true);
    expect(isRed(result.last)).toBe(true);
  });

  test('a container that is display:none at creation draws once it is shown', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      t.stage.style.display = 'none';
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(t.solid('#f00'));
      t.stage.style.display = '';
      await t.frames(4);
      return { size: [matrix.canvas.width, matrix.canvas.height], centre: t.output(matrix, 24, 16) };
    });
    expect(result.size).toEqual([480, 320]);
    expect(isRed(result.centre)).toBe(true);
  });
});

test.describe('high-density screens', () => {
  test.use({ deviceScaleFactor: 2 });

  test('renders at the device pixel ratio, up to maxPixelRatio', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ maxPixelRatio: 2, autoStart: true });
      await matrix.setSource(t.solid('#f00'));
      await t.frames(2);
      const full = { ratio: matrix.pixelRatio, width: matrix.canvas.width };
      matrix.maxPixelRatio = 1;
      await t.frames(3);
      const capped = { ratio: matrix.pixelRatio, width: matrix.canvas.width };
      return { full, capped, css: matrix.canvas.getBoundingClientRect().width };
    });
    expect(result.full).toEqual({ ratio: 2, width: 960 });
    expect(result.capped).toEqual({ ratio: 1, width: 480 });
    expect(result.css).toBe(480);
  });

  test('a canvas you supply keeps its size on screen', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      // No CSS size: the canvas is laid out at its width and height attributes.
      const plain = Object.assign(document.createElement('canvas'), { width: 240, height: 160 });
      // Sized with CSS, as the README recommends for anything else.
      const styled = document.createElement('canvas');
      styled.style.cssText = 'display:block;width:240px;height:160px';
      t.stage.append(plain, styled);
      const matrices = [plain, styled].map((canvas) => new M8rix(canvas, { cols: 48, rows: 32, adaptive: false }));
      for (const matrix of matrices) await matrix.setSource(t.solid('#f00', 48, 32));
      await t.wait(500);
      const measure = (canvas: HTMLCanvasElement) => ({ css: canvas.getBoundingClientRect().width, buffer: canvas.width });
      return { plain: measure(plain), styled: measure(styled) };
    });
    expect(result.styled).toEqual({ css: 240, buffer: 480 });
    // Without a CSS size, a bigger buffer would mean a bigger canvas: it is left alone.
    expect(result.plain).toEqual({ css: 240, buffer: 240 });
  });
});

test.describe('a canvas you supply', () => {
  test('is drawn on, and left in the page by destroy()', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'display:block;width:480px;height:320px';
      t.stage.append(canvas);
      const matrix = new M8rix(canvas, { cols: 48, rows: 32, maxPixelRatio: 1, glow: 0, autoStart: false });
      await matrix.setSource(t.solid('#f00', 48, 32));
      const out = {
        same: matrix.canvas === canvas,
        centre: t.output(matrix, 24, 16),
        aspect: canvas.style.aspectRatio,
        size: [canvas.width, canvas.height],
        renderer: matrix.activeRenderer,
        connected: false,
      };
      matrix.destroy();
      out.connected = canvas.isConnected;
      // The canvas is still the caller's: a second matrix can take it over.
      const again = new M8rix(canvas, { cols: 48, rows: 32, maxPixelRatio: 1, glow: 0, autoStart: false });
      await again.setSource(t.solid('#f00', 48, 32));
      return { ...out, reused: { same: again.activeRenderer === out.renderer, centre: t.output(again, 24, 16) } };
    });
    expect(result.same).toBe(true);
    expect(isRed(result.centre)).toBe(true);
    expect(result.aspect).toBe('');
    expect(result.size).toEqual([480, 320]);
    expect(result.connected).toBe(true);
    expect(result.reused.same).toBe(true);
    expect(isRed(result.reused.centre)).toBe(true);
  });
});

test.describe('lifecycle', () => {
  test('everything is safe to call after destroy()', async ({ page }) => {
    const pageErrors = await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ autoStart: true });
      const events: string[] = [];
      matrix.on('ready', () => events.push('ready'));
      matrix.on('error', () => events.push('error'));
      const pending = matrix.setSource('/tests/fixtures/half.svg');
      matrix.destroy();
      matrix.destroy();
      await pending;
      await matrix.setSource(t.solid('#f00'));
      matrix.render();
      matrix.invalidate();
      matrix.start();
      matrix.cols = 10;
      matrix.autoPause = false;
      await t.frames(3);
      matrix.stop();
      return { events, renderer: matrix.activeRenderer, canvases: t.stage.querySelectorAll('canvas').length };
    });
    expect(result).toEqual({ events: [], renderer: null, canvases: 0 });
    expect(pageErrors).toEqual([]);
  });

  test('pauses in a hidden tab and resumes when it is shown again', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let frames = 0;
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(() => void frames++);
      const setHidden = (hidden: boolean) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const count = async () => {
        const before = frames;
        await t.wait(400);
        return frames - before;
      };
      const visible = await count();
      setHidden(true);
      const hidden = await count();
      setHidden(false);
      return { visible, hidden, back: await count() };
    });
    expect(result.visible).toBeGreaterThan(3);
    expect(result.hidden).toBe(0);
    expect(result.back).toBeGreaterThan(3);
  });

  test('invalidate() re-captures an SVG after a change the matrix cannot see', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const svg = t.svg('<svg viewBox="0 0 48 32"><rect class="red" width="48" height="32"/></svg>');
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(svg, { live: false });
      const first = t.led(matrix, 24, 16);
      // A stylesheet change: the SVG's own DOM is untouched.
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.red { fill: #00f; }' }));
      await t.wait(300);
      const unchanged = t.led(matrix, 24, 16);
      matrix.invalidate();
      await t.wait(300);
      return { first, unchanged, after: t.led(matrix, 24, 16) };
    });
    expect(result.first).toEqual(RED);
    expect(result.unchanged).toEqual(RED);
    expect(result.after).toEqual([0, 0, 255, 255]);
  });

  test('many displays on one page all keep drawing', async ({ page }) => {
    test.slow();
    await open(page);
    const result = await page.evaluate(async () => {
      t.stage.style.cssText = 'width:960px;display:grid;grid-template-columns:repeat(8,1fr)';
      const matrices: any[] = [];
      for (let i = 0; i < 24; i++) {
        const cell = document.createElement('div');
        t.stage.append(cell);
        const matrix = new M8rix(cell, { cols: 12, rows: 8, maxPixelRatio: 1, glow: 0, adaptive: false, autoPause: false });
        await matrix.setSource(t.solid('#f00', 12, 8));
        matrices.push(matrix);
      }
      // Browsers cap live WebGL contexts and drop the oldest; those displays
      // have to notice and carry on in Canvas 2D. Give them time to.
      const lost = () => matrices.some((matrix) => matrix.canvas.getContext('webgl')?.isContextLost());
      await t.wait(500);
      for (let i = 0; i < 40 && lost(); i++) await t.wait(250);
      return matrices.map((matrix) => ({ renderer: matrix.activeRenderer, centre: t.output(matrix, 6, 4) }));
    });
    expect(result).toHaveLength(24);
    for (const [i, { renderer, centre }] of result.entries()) {
      expect(renderer, `display ${i}`).not.toBe(null);
      expect(isRed(centre), `display ${i} (${renderer}): ${centre}`).toBe(true);
    }
  });

  test('a long-lived display survives many others being created and destroyed', async ({ page }) => {
    test.slow();
    await open(page);
    const result = await page.evaluate(async () => {
      const keeper = t.create({ autoStart: true, autoPause: false });
      const errors: string[] = [];
      keeper.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await keeper.setSource(t.solid('#f00'));
      for (let i = 0; i < 40; i++) {
        const matrix = t.create();
        await matrix.setSource(t.solid('#00f'));
        matrix.destroy();
      }
      // Browsers cap WebGL contexts per page and may take the oldest one away,
      // for a moment (Chromium) or for good (WebKit). Either way the display
      // must end up drawing again, in WebGL or in Canvas 2D.
      const lost = () => keeper.canvas.getContext('webgl')?.isContextLost();
      await t.wait(500);
      for (let i = 0; i < 40 && lost(); i++) await t.wait(250);
      return { renderer: keeper.activeRenderer, errors, centre: t.output(keeper, 24, 16) };
    });
    expect(result.renderer).not.toBe(null);
    expect(result.errors).toEqual([]);
    expect(isRed(result.centre)).toBe(true);
  });
});

test.describe('WebGL context loss', () => {
  test('a context that comes back keeps WebGL and redraws', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ renderer: 'auto', autoStart: true });
      if (matrix.activeRenderer !== 'webgl') return null;
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await matrix.setSource(t.solid('#f00'));
      const canvas = matrix.canvas;
      const lose = canvas.getContext('webgl').getExtension('WEBGL_lose_context');
      if (!lose) return null;
      lose.loseContext();
      await t.wait(300);
      lose.restoreContext();
      await t.wait(2200); // past the give-up timeout
      return { renderer: matrix.activeRenderer, same: matrix.canvas === canvas, centre: t.output(matrix, 24, 16), errors };
    });
    test.skip(result === null, 'WebGL or WEBGL_lose_context is not available');
    expect(result!.renderer).toBe('webgl');
    expect(result!.same).toBe(true);
    expect(isRed(result!.centre)).toBe(true);
    expect(result!.errors).toEqual([]);
  });

  test('on a canvas you supply, a context lost for good is reported', async ({ page }) => {
    const pageErrors = await open(page);
    const result = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'display:block;width:480px;height:320px';
      t.stage.append(canvas);
      const matrix = new M8rix(canvas, { cols: 48, rows: 32, maxPixelRatio: 1 });
      if (matrix.activeRenderer !== 'webgl') return null;
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await matrix.setSource(t.solid('#f00'));
      const lose = canvas.getContext('webgl')!.getExtension('WEBGL_lose_context');
      if (!lose) return null;
      lose.loseContext();
      await t.wait(2200);
      await t.frames(3);
      return { renderer: matrix.activeRenderer, errors };
    });
    test.skip(result === null, 'WebGL or WEBGL_lose_context is not available');
    expect(result!.renderer).toBe(null);
    expect(result!.errors).toHaveLength(1);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('adaptive quality', () => {
  // Drives the frame loop with made-up timestamps, so "slow" is deterministic.
  const fakeFrames = () => {
    const w = window as any;
    let now = 1000;
    let queue: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => (queue.push(callback), queue.length);
    window.cancelAnimationFrame = () => void (queue = []);
    w.advance = (frames: number, interval: number) => {
      for (let i = 0; i < frames; i++) {
        now += interval;
        const due = queue;
        queue = [];
        for (const callback of due) callback(now);
      }
    };
  };

  test('steps down when frames are slow, back up when they recover, and adaptive: false resets it', async ({ page }) => {
    await open(page);
    await page.evaluate(fakeFrames);
    const result = await page.evaluate(async () => {
      const advance = (window as any).advance;
      const matrix = t.create({ adaptive: true, autoStart: true, autoPause: false });
      const changes: { quality: number; pixelRatio: number }[] = [];
      matrix.on('qualitychange', (detail: { quality: number; pixelRatio: number }) => changes.push(detail));
      await matrix.setSource(t.solid('#f00')); // a canvas: sampled every frame

      advance(120, 16.7);
      const smooth = { quality: matrix.quality, width: matrix.canvas.width };
      advance(200, 50); // 20 fps, and lowering quality does not help
      const slowNoGain = { quality: matrix.quality, changes: changes.length };

      const still = t.create({ adaptive: true, autoStart: true, autoPause: false });
      const stillChanges: unknown[] = [];
      still.on('qualitychange', (detail: unknown) => stillChanges.push(detail));
      await still.setSource(t.solid('#f00').toDataURL()); // a static image
      advance(200, 50);

      return { smooth, slowNoGain, changes, stillChanges: stillChanges.length };
    });
    expect(result.smooth).toEqual({ quality: 0, width: 480 });
    // It tried a lower level, saw no improvement, and went back to full quality.
    expect(result.changes.map((c) => c.quality)).toEqual([1, 0]);
    expect(result.changes[0]!.pixelRatio).toBe(0.75);
    expect(result.slowNoGain.quality).toBe(0);
    expect(result.stillChanges).toBe(0);
  });

  test('keeps a lower level that helps, and adaptive: false returns to full quality', async ({ page }) => {
    await open(page);
    await page.evaluate(fakeFrames);
    const result = await page.evaluate(async () => {
      const advance = (window as any).advance;
      const matrix = t.create({ adaptive: true, autoStart: true, autoPause: false });
      const changes: number[] = [];
      matrix.on('qualitychange', ({ quality }: { quality: number }) => changes.push(quality));
      await matrix.setSource(t.solid('#f00'));
      // Slow until the first step down, then fast: the step helped.
      for (let i = 0; i < 400 && matrix.quality === 0; i++) advance(1, 50);
      const lowered = { quality: matrix.quality, width: matrix.canvas.width, ratio: matrix.pixelRatio };
      advance(150, 16.7);
      const kept = matrix.quality;
      const centre = t.output(matrix, 24, 16);
      matrix.adaptive = false;
      advance(3, 16.7);
      return { lowered, kept, centre, restored: { quality: matrix.quality, width: matrix.canvas.width }, changes };
    });
    expect(result.lowered).toEqual({ quality: 1, width: 360, ratio: 0.75 });
    expect(result.kept).toBe(1);
    expect(isRed(result.centre)).toBe(true);
    expect(result.restored).toEqual({ quality: 0, width: 480 });
    expect(result.changes).toEqual([1, 0]);
  });
});
