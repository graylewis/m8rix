import { expect, test, type Page } from '@playwright/test';

// The fixture page exposes `M8rix` and a `t` helper object on window.
declare const t: any;
declare const M8rix: any;

async function open(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/tests/fixtures/index.html');
  await page.waitForFunction('window.ready');
  expect(errors).toEqual([]);
}

/** Skip the current test if this browser cannot create a WebGL context at all. */
async function requireWebGL(page: Page): Promise<void> {
  const available = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  test.skip(!available, 'WebGL is not available in this browser');
}

// Loose colour matchers: renderers and browsers differ by a few levels.
const isRed = ([r, g, b]: number[]) => r! > 200 && g! < 70 && b! < 70;
const isGreen = ([r, g, b]: number[]) => g! > 200 && r! < 70 && b! < 70;
const isBlue = ([r, g, b]: number[]) => b! > 200 && r! < 70 && g! < 70;
const isDark = ([r, g, b]: number[]) => r! < 50 && g! < 50 && b! < 50;

for (const renderer of ['webgl', '2d'] as const) {
  test.describe(`${renderer} renderer`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page);
      if (renderer === 'webgl') await requireWebGL(page);
    });

    test('draws a lit dot per LED, with dark gaps and unlit LEDs', async ({ page }) => {
      await open(page);
      const result = await page.evaluate(async (renderer) => {
        const matrix = t.create({ renderer });
        await matrix.setSource(t.solid('#f00')); // 2:1 into a 3:2 grid: a 48 x 24 band
        return {
          active: matrix.activeRenderer,
          lit: t.lit(matrix),
          centre: t.output(matrix, 24, 16),
          gap: t.output(matrix, 24, 16, 0.5, 0.5),
          unlit: t.output(matrix, 24, 1),
          outside: t.output(matrix, 24, 1, 0.5, 0.5),
        };
      }, renderer);

      expect(result.active).toBe(renderer);
      expect(result.lit).toBe(48 * 24);
      expect(isRed(result.centre)).toBe(true);
      expect(isDark(result.gap)).toBe(true);
      // An unlit LED is visible, but only just: brighter than the board around it.
      expect(isDark(result.unlit)).toBe(true);
      expect(result.unlit[0]).toBeGreaterThan(result.outside[0]!);
    });

    test('glow lights the gaps between LEDs', async ({ page }) => {
      await open(page);
      const { without, withGlow } = await page.evaluate(async (renderer) => {
        const matrix = t.create({ renderer });
        await matrix.setSource(t.solid('#f00'));
        const without = t.output(matrix, 24, 16, 0.5, 0.5);
        matrix.glow = 1;
        return { without, withGlow: t.output(matrix, 24, 16, 0.5, 0.5) };
      }, renderer);
      expect(withGlow[0]).toBeGreaterThan(without[0]! + 80);
    });

    test('sub-pixel mode splits each LED into red, green and blue', async ({ page }) => {
      await open(page);
      const bars = await page.evaluate(async (renderer) => {
        // 24 x 16 gives a 20px pitch, so each bar is several pixels wide.
        const matrix = t.create({ renderer, cols: 24, rows: 16, subpixels: true, dotSize: 0.9, brightness: 1 });
        await matrix.setSource(t.solid('#fff', 240, 160));
        return [-0.3, 0, 0.3].map((dx) => t.output(matrix, 12, 8, dx));
      }, renderer);
      expect(isRed(bars[0]!)).toBe(true);
      expect(isGreen(bars[1]!)).toBe(true);
      expect(isBlue(bars[2]!)).toBe(true);
    });

    test('square LEDs fill their corners, round ones do not', async ({ page }) => {
      await open(page);
      const { round, square } = await page.evaluate(async (renderer) => {
        const matrix = t.create({ renderer, dotSize: 0.8 });
        await matrix.setSource(t.solid('#f00'));
        const corner = () => t.output(matrix, 24, 16, 0.33, 0.33);
        const round = corner();
        matrix.roundness = 0;
        return { round, square: corner() };
      }, renderer);
      expect(isDark(round)).toBe(true);
      expect(isRed(square)).toBe(true);
    });
  });
}

test.describe('sources', () => {
  test('an <svg> element keeps the styles it gets from the page', async ({ page }) => {
    await open(page);
    const { left, right } = await page.evaluate(async () => {
      const svg = t.svg('<svg viewBox="0 0 48 32"><rect class="red" width="24" height="32"/></svg>');
      const matrix = t.create();
      await matrix.setSource(svg);
      return { left: t.led(matrix, 6, 16), right: t.led(matrix, 40, 16) };
    });
    expect(left).toEqual([255, 0, 0, 255]); // black without the page's `.red` rule
    expect(right[3]).toBe(0);
  });

  test('a hidden <svg> is still captured', async ({ page }) => {
    await open(page);
    const counts = await page.evaluate(async () => {
      const counts: number[] = [];
      for (const style of ['display:none', 'visibility:hidden', 'opacity:0']) {
        const svg = t.svg(`<svg viewBox="0 0 48 32" style="${style}"><rect width="24" height="32" fill="#0f0"/></svg>`);
        const matrix = t.create();
        await matrix.setSource(svg);
        counts.push(t.lit(matrix));
        matrix.destroy();
      }
      return counts;
    });
    expect(counts).toEqual([768, 768, 768]);
  });

  test('SVG markup, an SVG URL and an image URL', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      await matrix.setSource('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32"><rect width="24" height="32" fill="#0f0"/></svg>');
      const markup = t.led(matrix, 6, 16);
      await matrix.setSource('/tests/fixtures/half.svg');
      const url = t.led(matrix, 6, 16);
      await matrix.setSource(t.solid('#f00', 48, 32).toDataURL());
      const image = t.led(matrix, 6, 16);
      return { markup, url, image, lit: t.lit(matrix) };
    });
    expect(result.markup).toEqual([0, 255, 0, 255]);
    expect(result.url).toEqual([0, 0, 255, 255]);
    expect(result.image).toEqual([255, 0, 0, 255]);
    expect(result.lit).toBe(48 * 32);
  });

  test('a draw function paints one LED per pixel', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      await matrix.setSource((ctx: CanvasRenderingContext2D) => {
        ctx.fillStyle = '#0f0';
        ctx.fillRect(3, 2, 1, 1);
      });
      return { lit: t.lit(matrix), led: t.led(matrix, 3, 2), out: t.output(matrix, 3, 2), next: t.output(matrix, 4, 2) };
    });
    expect(result.lit).toBe(1);
    expect(result.led).toEqual([0, 255, 0, 255]);
    expect(isGreen(result.out)).toBe(true);
    expect(isDark(result.next)).toBe(true);
  });

  test('fit modes', async ({ page }) => {
    await open(page);
    const counts = await page.evaluate(async () => {
      const matrix = t.create();
      await matrix.setSource(t.solid('#f00')); // 2:1
      const counts: Record<string, number> = {};
      for (const fit of ['contain', 'cover', 'fill']) {
        matrix.fit = fit;
        matrix.render();
        counts[fit] = t.lit(matrix);
      }
      return counts;
    });
    expect(counts).toEqual({ contain: 48 * 24, cover: 48 * 32, fill: 48 * 32 });
  });

  test('a large source is filtered, not point-sampled', async ({ page }) => {
    await open(page);
    const led = await page.evaluate(async () => {
      // 1px black/white stripes, 20 source pixels per LED: a correct downscale
      // averages them to mid grey; aliasing would give black or white.
      const canvas = t.solid('#000', 960, 640);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      for (let x = 0; x < 960; x += 2) ctx.fillRect(x, 0, 1, 640);
      const matrix = t.create();
      await matrix.setSource(canvas);
      return t.led(matrix, 24, 16);
    });
    expect(led[0]).toBeGreaterThan(100);
    expect(led[0]).toBeLessThan(155);
  });

  test('a source that cannot load rejects and emits error', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create();
      const events: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => events.push(error.message));
      const rejected = await matrix.setSource('/tests/fixtures/missing.svg').then(() => false, () => true);
      return { rejected, events };
    });
    expect(result.rejected).toBe(true);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toContain('missing.svg');
  });

  test('a draw function that throws is dropped and reported once', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ autoStart: true });
      const events: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => events.push(error.message));
      await matrix.setSource(() => {
        throw new Error('boom');
      });
      await t.frames(5);
      return events;
    });
    expect(result).toEqual(['boom']);
  });
});

test.describe('SVG capture', () => {
  // Every capture serialises the SVG once, so this counts captures.
  const countCaptures = () => {
    const w = window as any;
    w.captures = 0;
    const original = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (...args) {
      w.captures++;
      return original.apply(this, args);
    };
  };

  test('a static SVG is captured once, then again when its DOM changes', async ({ page }) => {
    await open(page);
    await page.evaluate(countCaptures);
    const result = await page.evaluate(async () => {
      const svg = t.svg('<svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg>');
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(svg);
      await t.wait(500);
      const idle = (window as any).captures;
      svg.querySelector('rect').setAttribute('fill', '#00f');
      await t.wait(300);
      return { idle, after: (window as any).captures, led: t.led(matrix, 24, 16) };
    });
    expect(result.idle).toBe(1);
    expect(result.after).toBe(2);
    expect(result.led).toEqual([0, 0, 255, 255]);
  });

  test('a CSS-animated SVG is captured continuously, and stops when the animation does', async ({ page }) => {
    await open(page);
    await page.evaluate(countCaptures);
    const result = await page.evaluate(async () => {
      const svg = t.svg('<svg viewBox="0 0 48 32"><rect class="pulse" width="48" height="32" fill="#f00"/></svg>');
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(svg);
      const alphas = new Set<number>();
      for (let i = 0; i < 12; i++) {
        await t.wait(50);
        alphas.add(t.led(matrix, 24, 16)[3]);
      }
      const running = (window as any).captures;
      svg.querySelector('rect').style.animationPlayState = 'paused';
      await t.wait(400);
      const settled = (window as any).captures;
      await t.wait(400);
      return { distinct: alphas.size, running, settled, later: (window as any).captures };
    });
    expect(result.distinct).toBeGreaterThan(3);
    expect(result.running).toBeGreaterThan(5);
    expect(result.later).toBe(result.settled);
  });

  test('live: false ignores animation, live: true captures a static SVG every frame', async ({ page }) => {
    await open(page);
    await page.evaluate(countCaptures);
    const result = await page.evaluate(async () => {
      const animated = t.svg('<svg viewBox="0 0 48 32"><rect class="pulse" width="48" height="32" fill="#f00"/></svg>');
      const still = t.svg('<svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg>');
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(animated, { live: false });
      await t.wait(400);
      const off = (window as any).captures;
      await matrix.setSource(still, { live: true });
      await t.wait(400);
      return { off, on: (window as any).captures - off };
    });
    expect(result.off).toBe(1);
    expect(result.on).toBeGreaterThan(5);
  });
});

test.describe('frame loop', () => {
  test('pauses while scrolled out of view, unless autoPause is off', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let frames = 0;
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(() => void frames++);
      const count = async () => {
        await t.wait(150); // let the visibility change register
        const before = frames;
        await t.wait(300);
        return frames - before;
      };

      const visible = await count();
      const spacer = Object.assign(document.createElement('div'), { style: 'height:4000px' });
      document.body.append(spacer);
      window.scrollTo(0, 3500);
      const hidden = await count();
      matrix.autoPause = false;
      const forced = await count();
      matrix.autoPause = true;
      window.scrollTo(0, 0);
      const back = await count();
      return { visible, hidden, forced, back };
    });
    expect(result.visible).toBeGreaterThan(5);
    expect(result.hidden).toBe(0);
    expect(result.forced).toBeGreaterThan(5);
    expect(result.back).toBeGreaterThan(5);
  });

  test('shouldRender decides whether a frame is drawn', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let frames = 0;
      let allow = false;
      const matrix = t.create({ autoStart: true, shouldRender: () => allow });
      await matrix.setSource(() => void frames++);
      frames = 0; // setSource itself draws the first frame
      await t.wait(300);
      const blocked = frames;
      allow = true;
      await t.wait(300);
      return { blocked, allowed: frames };
    });
    expect(result.blocked).toBe(0);
    expect(result.allowed).toBeGreaterThan(5);
  });

  test('a static source is not redrawn until an option changes', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(t.solid('#f00').toDataURL());
      await t.frames(3); // let the loop's first tick go by
      let renders = 0;
      const render = matrix.render.bind(matrix);
      matrix.render = (now?: number) => (renders++, render(now));
      await t.wait(300);
      const idle = renders;
      matrix.cols = 24;
      matrix.rows = 16;
      await t.frames(3);
      return { idle, after: renders, width: matrix.pixels.width, ratio: matrix.canvas.style.aspectRatio };
    });
    expect(result.idle).toBe(0);
    expect(result.after).toBe(1);
    expect(result.width).toBe(24);
    expect(result.ratio.replace(/\s/g, '')).toBe('24/16');
  });

  test('stop() and destroy()', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let frames = 0;
      const matrix = t.create({ autoStart: true });
      await matrix.setSource(() => void frames++);
      matrix.stop();
      frames = 0;
      await t.wait(200);
      const stopped = frames;
      matrix.destroy();
      return { stopped, canvases: t.stage.querySelectorAll('canvas').length };
    });
    expect(result).toEqual({ stopped: 0, canvases: 0 });
  });
});

test.describe('fallback', () => {
  const disableWebGL = () => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : (original as any).call(this, type, ...rest);
    } as typeof original;
  };

  test('falls back to Canvas 2D when WebGL is unavailable', async ({ page }) => {
    await open(page);
    await page.evaluate(disableWebGL);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ renderer: 'auto' });
      await matrix.setSource(t.solid('#f00'));
      return { active: matrix.activeRenderer, centre: t.output(matrix, 24, 16) };
    });
    expect(result.active).toBe('2d');
    expect(isRed(result.centre)).toBe(true);
  });

  test('reports an error instead of throwing when no renderer exists', async ({ page }) => {
    await open(page);
    await page.evaluate(disableWebGL);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ renderer: 'webgl' });
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await matrix.setSource(t.solid('#f00'));
      return { active: matrix.activeRenderer, errors };
    });
    expect(result.active).toBe(null);
    expect(result.errors).toHaveLength(1);
  });

  test('switches to Canvas 2D when the WebGL context is lost for good', async ({ page }) => {
    await open(page);
    await requireWebGL(page);
    const result = await page.evaluate(async () => {
      const matrix = t.create({ renderer: 'auto', autoStart: true });
      await matrix.setSource(t.solid('#f00'));
      const before = matrix.activeRenderer;
      const first = matrix.canvas;
      const lose = first.getContext('webgl').getExtension('WEBGL_lose_context');
      if (!lose) return null;
      lose.loseContext();
      await t.wait(2200);
      return {
        before,
        after: matrix.activeRenderer,
        replaced: matrix.canvas !== first && matrix.canvas.isConnected && !first.isConnected,
        centre: t.output(matrix, 24, 16),
      };
    });
    test.skip(result === null, 'WEBGL_lose_context is not available');
    expect(result!.before).toBe('webgl');
    expect(result!.after).toBe('2d');
    expect(result!.replaced).toBe(true);
    expect(isRed(result!.centre)).toBe(true);
  });
});
