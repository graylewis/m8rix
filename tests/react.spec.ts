import { expect, test, type Page } from '@playwright/test';

declare const app: any;

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    // Headless Chromium logs a GPU driver note when the tests read pixels back,
    // and a hint when they read the LED grid back many times. Firefox on a
    // machine with no GPU warns that it has no WebGL, which is what the Canvas 2D
    // fallback is for.
    const browserNoise = ['GL Driver Message', 'willReadFrequently', 'Failed to create WebGL context'];
    if (browserNoise.some((note) => message.text().includes(note))) return;
    if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text());
  });
  await page.goto('/tests/fixtures/react.html');
  await page.waitForFunction(() => (window as any).app?.events.includes('ready'));
  return problems;
}

const led = (col: number, row: number) =>
  Array.from(app.matrix.pixels.getContext('2d').getImageData(col, row, 1, 1).data as Uint8ClampedArray);

test.describe('@graylewis/m8rix-react', () => {
  test('renders its child as the source, once, under StrictMode', async ({ page }) => {
    const problems = await open(page);
    const result = await page.evaluate(() => {
      const [r, g, b, a] = app.matrix.pixels.getContext('2d').getImageData(24, 16, 1, 1).data;
      const box = document.querySelector('[data-m8rix]')!.getBoundingClientRect();
      return { led: [r, g, b, a], canvases: document.querySelectorAll('canvas').length, size: [box.width, box.height] };
    });
    expect(result.led).toEqual([255, 0, 0, 255]);
    expect(result.canvases).toBe(1); // StrictMode mounts twice; the first display must be gone
    expect(result.size).toEqual([480, 320]);
    expect(problems).toEqual([]);
  });

  test('props update options, and dropping a prop restores its default', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      app.set({ glow: 1.5, cols: 24, rows: 16, subpixels: true });
      await frame();
      const changed = [app.matrix.glow, app.matrix.cols, app.matrix.pixels.width, app.matrix.subpixels];
      app.set({ subpixels: undefined });
      await frame();
      return { changed, restored: app.matrix.subpixels };
    });
    expect(result.changed).toEqual([1.5, 24, 24, true]);
    expect(result.restored).toBe(false);
  });

  test('swapping the child, a function source, and a URL source', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (ledSource) => {
      const led = new Function(`return (${ledSource})`)();
      const ready = async () => {
        const seen = app.events.length;
        while (app.events.length === seen) await new Promise((resolve) => setTimeout(resolve, 20));
      };
      // React keeps the same <svg> and only changes the fill, so this is not a
      // new source: the display has to notice the DOM change by itself.
      app.set({ child: 'blue' });
      while (led(24, 16)[2] !== 255) await new Promise((resolve) => setTimeout(resolve, 20));
      const swapped = led(24, 16);
      const restartsOnEdit = app.events.length - 1;

      let calls = 0;
      app.set({ source: (ctx: CanvasRenderingContext2D) => { calls++; ctx.fillStyle = '#0f0'; ctx.fillRect(0, 0, 48, 32); } });
      await ready();
      const painted = led(24, 16);
      // A new inline function on every render must not restart the source.
      const before = app.events.length;
      app.set({ source: (ctx: CanvasRenderingContext2D) => { ctx.fillStyle = '#f0f'; ctx.fillRect(0, 0, 48, 32); } });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const repainted = led(24, 16);
      const restarts = app.events.length - before;

      app.set({ source: '/tests/fixtures/half.svg' });
      await ready();
      return { swapped, restartsOnEdit, painted, repainted, restarts, url: led(6, 16), calls: calls > 0 };
    }, led.toString());
    expect(result.swapped).toEqual([0, 0, 255, 255]);
    expect(result.restartsOnEdit).toBe(0);
    expect(result.painted).toEqual([0, 255, 0, 255]);
    expect(result.repainted).toEqual([255, 0, 255, 255]);
    expect(result.restarts).toBe(0);
    expect(result.url).toEqual([0, 0, 255, 255]);
  });

  test('reports a failing source through onError', async ({ page }) => {
    await open(page);
    const message = await page.evaluate(async () => {
      app.set({ source: '/tests/fixtures/missing.svg' });
      while (!app.events.some((e: string) => e.startsWith('error'))) await new Promise((resolve) => setTimeout(resolve, 20));
      return app.events.find((e: string) => e.startsWith('error'));
    });
    expect(message).toContain('missing.svg');
  });

  test('unmounting removes the display', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      app.set({ mounted: false });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { canvases: document.querySelectorAll('canvas').length, ref: app.matrix };
    });
    expect(result).toEqual({ canvases: 0, ref: null });
  });

  test('a ref as the source, with className and style passed through', async ({ page }) => {
    const problems = await open(page);
    const result = await page.evaluate(async (ledSource) => {
      const led = new Function(`return (${ledSource})`)();
      const canvas = Object.assign(document.createElement('canvas'), { width: 48, height: 32 });
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#0f0';
      ctx.fillRect(0, 0, 48, 32);
      app.set({ source: { current: canvas }, className: 'screen', style: { width: 240 } });
      while (led(24, 16)[1] !== 255) await new Promise((resolve) => setTimeout(resolve, 20));
      // The canvas is live: what is drawn on it later shows up by itself.
      ctx.fillStyle = '#00f';
      ctx.fillRect(0, 0, 48, 32);
      while (led(24, 16)[2] !== 255) await new Promise((resolve) => setTimeout(resolve, 20));
      const box = document.querySelector('[data-m8rix]')!;
      return { className: box.className, size: [box.getBoundingClientRect().width, box.getBoundingClientRect().height] };
    }, led.toString());
    expect(result).toEqual({ className: 'screen', size: [240, 160] });
    expect(problems).toEqual([]);
  });

  test('renderer is honoured at mount, and no source at all is not an error', async ({ page }) => {
    const problems = await open(page);
    const result = await page.evaluate(async () => {
      const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
      app.set({ mounted: false });
      await settle();
      app.set({ mounted: true, renderer: '2d', child: 'none' });
      await settle();
      const [, , , alpha] = app.matrix.pixels.getContext('2d').getImageData(24, 16, 1, 1).data;
      return { renderer: app.matrix.activeRenderer, alpha, errors: app.events.filter((e: string) => e.startsWith('error')) };
    });
    expect(result).toEqual({ renderer: '2d', alpha: 0, errors: [] });
    expect(problems).toEqual([]);
  });

  test('mounting and unmounting many times leaves one display and no errors', async ({ page }) => {
    const problems = await open(page);
    const result = await page.evaluate(async () => {
      const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let i = 0; i < 25; i++) {
        app.set({ mounted: false });
        await settle(10);
        app.set({ mounted: true });
        await settle(10);
      }
      const led = () => app.matrix?.pixels.getContext('2d').getImageData(24, 16, 1, 1).data;
      while (led()?.[3] !== 255) await settle(20); // the last mount's source is on screen
      return {
        canvases: document.querySelectorAll('canvas').length,
        led: [led()[0], led()[3]],
        errors: app.events.filter((e: string) => e.startsWith('error')),
      };
    });
    expect(result).toEqual({ canvases: 1, led: [255, 255], errors: [] });
    // More displays than a page may have WebGL contexts: the browser says so.
    expect(problems.filter((p) => !/WebGL/i.test(p))).toEqual([]);
  });

  test('server rendering produces the child inside a sized box, without touching the DOM', async ({ page }) => {
    await open(page);
    const html = await page.evaluate(() => app.serverHtml());
    expect(html).toContain('<svg');
    expect(html).toContain('aspect-ratio:48 / 32');
    expect(html).not.toContain('<canvas');
    expect(html).not.toContain('opacity:0'); // the child is visible until the display takes over
  });
});
