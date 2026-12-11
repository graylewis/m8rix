import { expect, test, type Page } from '@playwright/test';

// A page's WebGL contexts, shared out between its displays: how many they may
// have between them, who has them when there are too few, and when a display
// gives its own back. The fixture page exposes `M8rix` and a `t` helper object.
declare const t: any;
declare const M8rix: any;

/** Opens the fixture. Returns what the page went on to complain of: its errors, and a browser's notice that it took a context away. */
async function open(page: Page): Promise<string[]> {
  const complaints: string[] = [];
  page.on('pageerror', (error) => complaints.push(String(error)));
  page.on('console', (message) => {
    if (/too many active webgl contexts/i.test(message.text())) complaints.push(message.text());
  });
  await page.goto('/tests/fixtures/index.html');
  await page.waitForFunction('window.ready');
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl')?.getExtension('WEBGL_lose_context'));
  test.skip(!webgl, 'WebGL is not available in this browser');
  await page.evaluate(() => {
    t.element = (markup: string) => {
      const holder = document.createElement('div');
      holder.innerHTML = markup;
      const el = holder.firstElementChild!;
      t.stage.append(el);
      return el;
    };
    t.event = (el: Element, type: string) =>
      new Promise((resolve) => el.addEventListener(type, (e) => resolve((e as CustomEvent).detail), { once: true }));
    /** The display's WebGL context: the same one it draws with. */
    t.gl = (matrix: any) => matrix.canvas.getContext('webgl');
    /** Counts the canvases given a WebGL context from now on; call what it returns for the count. */
    t.countContexts = () => {
      const made = new Set<HTMLCanvasElement>();
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        const context = (original as any).call(this, type, ...rest);
        if (context && /webgl/.test(type)) made.add(this);
        return context;
      } as typeof original;
      return () => made.size;
    };
    /** A display showing red, and whether its middle LED comes out red. */
    t.red = async (options = {}) => {
      const matrix = t.create(options);
      await matrix.setSource(t.solid('#f00'));
      return matrix;
    };
    t.isRed = (matrix: any) => {
      const [r, g, b] = t.output(matrix, 24, 16);
      return r > 200 && g < 70 && b < 70;
    };
  });
  return complaints;
}

const base = 'cols="48" rows="32" max-pixel-ratio="1" glow="0" adaptive="false"';

test.describe('the share of WebGL contexts', () => {
  test('no more displays draw with WebGL than maxContexts, and the rest draw with Canvas 2D', async ({ page }) => {
    const complaints = await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 3;
      const matrices = [];
      for (let i = 0; i < 5; i++) matrices.push(await t.red());
      return { renderers: matrices.map((m) => m.activeRenderer), red: matrices.map(t.isRed) };
    });
    expect(result.renderers).toEqual(['webgl', 'webgl', 'webgl', '2d', '2d']);
    expect(result.red).toEqual([true, true, true, true, true]);
    expect(complaints).toEqual([]);
  });

  test('the browser is never asked for more contexts than it will give', async ({ page }) => {
    test.slow();
    const complaints = await open(page);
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
      await t.wait(500); // long enough for a browser to have taken one away
      const webgl = matrices.filter((m) => m.activeRenderer === 'webgl');
      return {
        limit: M8rix.maxContexts,
        webgl: webgl.length,
        lost: webgl.filter((m) => t.gl(m).isContextLost()).length,
        none: matrices.filter((m) => !m.activeRenderer).length,
        red: matrices.filter((m) => {
          const [r, g, b] = t.output(m, 6, 4);
          return r > 200 && g < 70 && b < 70;
        }).length,
      };
    });
    expect(result.webgl).toBe(result.limit);
    expect(result).toMatchObject({ lost: 0, none: 0, red: 24 });
    expect(complaints).toEqual([]);
  });

  test('a context that comes free goes to a display that was drawing with Canvas 2D', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 2;
      const [a, b, c] = [await t.red(), await t.red(), await t.red()];
      const before = [a, b, c].map((m) => m.activeRenderer);
      const canvas = c.canvas;
      a.destroy();
      const upgraded = await t.until(() => c.activeRenderer === 'webgl');
      return {
        before,
        upgraded,
        after: [b, c].map((m) => m.activeRenderer),
        replaced: c.canvas !== canvas && c.canvas.isConnected && !canvas.isConnected,
        red: t.isRed(c),
      };
    });
    expect(result.before).toEqual(['webgl', 'webgl', '2d']);
    expect(result).toMatchObject({ upgraded: true, after: ['webgl', 'webgl'], replaced: true, red: true });
  });

  test('priority decides which displays draw with WebGL, and can change', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 1;
      const low = await t.red();
      const alone = low.activeRenderer;
      const high = await t.red({ priority: 1 });
      // The one that matters more has the context as soon as it is made.
      const made = [low.activeRenderer, high.activeRenderer];
      const madeRed = [t.isRed(low), t.isRed(high)];
      low.priority = 2;
      const changed = await t.until(() => low.activeRenderer === 'webgl');
      return { alone, made, madeRed, changed, after: [low.activeRenderer, high.activeRenderer], afterRed: [t.isRed(low), t.isRed(high)] };
    });
    expect(result.alone).toBe('webgl');
    expect(result.made).toEqual(['2d', 'webgl']);
    expect(result.madeRed).toEqual([true, true]);
    expect(result.changed).toBe(true);
    expect(result.after).toEqual(['webgl', '2d']);
    expect(result.afterRed).toEqual([true, true]);
  });

  test('changing maxContexts moves displays between WebGL and Canvas 2D', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const matrices = [await t.red(), await t.red({ priority: 1 }), await t.red()];
      const renderers = () => matrices.map((m) => m.activeRenderer);
      const all = renderers();
      M8rix.maxContexts = 1;
      await t.until(() => renderers().filter((r) => r === 'webgl').length === 1);
      const one = renderers();
      M8rix.maxContexts = 0;
      await t.until(() => !renderers().includes('webgl'));
      const none = renderers();
      M8rix.maxContexts = 8;
      await t.until(() => !renderers().includes('2d'));
      return { all, one, none, back: renderers(), red: matrices.map(t.isRed) };
    });
    expect(result.all).toEqual(['webgl', 'webgl', 'webgl']);
    expect(result.one).toEqual(['2d', 'webgl', '2d']);
    expect(result.none).toEqual(['2d', '2d', '2d']);
    expect(result.back).toEqual(['webgl', 'webgl', 'webgl']);
    expect(result.red).toEqual([true, true, true]);
  });

  test('a display that draws with WebGL or not at all is never made to draw another way', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 1;
      const matrices = [await t.red({ renderer: 'webgl' }), await t.red({ renderer: 'webgl', priority: -1 }), await t.red({ priority: 5 })];
      await t.wait(50);
      return matrices.map((m) => m.activeRenderer);
    });
    expect(result).toEqual(['webgl', 'webgl', '2d']);
  });

  test('a context the browser takes for good lowers the limit, and priority says who keeps one', async ({ page }) => {
    test.slow();
    await open(page);
    const result = await page.evaluate(async () => {
      const high = await t.red({ priority: 1, autoStart: true });
      const low = await t.red({ autoStart: true });
      const before = [high.activeRenderer, low.activeRenderer];
      t.gl(high).getExtension('WEBGL_lose_context').loseContext(); // as a browser does when a page has too many
      await t.wait(2200); // past the time a lost context is given to come back
      const settled = await t.until(() => high.activeRenderer === 'webgl' && low.activeRenderer === '2d');
      return { before, settled, limit: M8rix.maxContexts, red: [t.isRed(high), t.isRed(low)] };
    });
    expect(result.before).toEqual(['webgl', 'webgl']);
    expect(result).toMatchObject({ settled: true, limit: 1, red: [true, true] });
  });
});

test.describe('giving a context back', () => {
  test('a context that a display has finished with is the next display\'s', async ({ page }) => {
    const complaints = await open(page);
    const result = await page.evaluate(async () => {
      const keeper = await t.red({ autoStart: true, autoPause: false });
      const kept = t.gl(keeper);
      const made = t.countContexts();
      const contexts = new Set();
      const renderers = new Set();
      let red = 0;
      for (let i = 0; i < 40; i++) {
        const matrix = await t.red();
        contexts.add(t.gl(matrix));
        renderers.add(matrix.activeRenderer);
        if (t.isRed(matrix)) red++;
        matrix.destroy();
      }
      await t.wait(300);
      return {
        made: made(),
        contexts: contexts.size,
        renderers: [...renderers],
        red,
        canvases: t.stage.querySelectorAll('canvas').length,
        keeper: [keeper.activeRenderer, t.gl(keeper) === kept, kept.isContextLost(), t.isRed(keeper)],
      };
    });
    // One context made, for the first of them, and the other 39 drew with it.
    expect(result).toMatchObject({ made: 1, contexts: 1, renderers: ['webgl'], red: 40, canvases: 1 });
    expect(result.keeper).toEqual(['webgl', true, false, true]);
    expect(complaints).toEqual([]);
  });

  test('a suspended display holds no context and draws nothing, and draws again when it is not', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let frames = 0;
      const matrix = t.create({ autoStart: true, autoPause: false });
      await matrix.setSource((ctx: CanvasRenderingContext2D) => {
        frames++;
        ctx.fillStyle = '#f00';
        ctx.fillRect(0, 0, 48, 32);
      });
      await t.until(() => frames > 2);
      const first = matrix.canvas;
      const gl = t.gl(matrix);
      const size = [first.clientWidth, first.clientHeight];
      matrix.suspended = true;
      // The canvas with the context is gone from the page, and one with nothing on it keeps its place.
      const asleep = [matrix.suspended, matrix.activeRenderer, first.isConnected, matrix.canvas !== first && matrix.canvas.isConnected];
      const sizeAsleep = [matrix.canvas.clientWidth, matrix.canvas.clientHeight];
      frames = 0;
      await t.wait(200);
      const drawnAsleep = frames;
      matrix.suspended = false;
      const drawnOnWaking = frames > 0;
      const awake = [matrix.suspended, matrix.activeRenderer, t.gl(matrix) === gl, matrix.canvas.isConnected];
      const running = await t.until(() => frames > 3);
      return { asleep, size, sizeAsleep, drawnAsleep, drawnOnWaking, awake, running, red: t.isRed(matrix) };
    });
    expect(result.asleep).toEqual([true, null, false, true]);
    expect(result.sizeAsleep).toEqual(result.size);
    expect(result.drawnAsleep).toBe(0);
    expect(result.drawnOnWaking).toBe(true);
    expect(result.awake).toEqual([false, 'webgl', true, true]);
    expect(result).toMatchObject({ running: true, red: true });
  });

  test('a suspended display leaves its context to another, and takes its turn when it wakes', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 1;
      const [a, b] = [await t.red(), await t.red()];
      const before = [a.activeRenderer, b.activeRenderer];
      a.suspended = true;
      const passed = await t.until(() => b.activeRenderer === 'webgl');
      a.suspended = false;
      await t.wait(50);
      return { before, passed, after: [a.activeRenderer, b.activeRenderer], red: [t.isRed(a), t.isRed(b)] };
    });
    expect(result.before).toEqual(['webgl', '2d']);
    expect(result).toMatchObject({ passed: true, after: ['2d', 'webgl'], red: [true, true] });
  });

  test('a display made suspended has no context until it is woken', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let asked = 0;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (/webgl/.test(type)) asked++;
        return (original as any).call(this, type, ...rest);
      } as typeof original;
      const matrix = t.create({ suspended: true });
      const errors: string[] = [];
      matrix.on('error', ({ error }: { error: Error }) => errors.push(error.message));
      await matrix.setSource(t.solid('#f00'));
      await t.wait(50);
      const asleep = [matrix.activeRenderer, asked];
      matrix.suspended = false;
      HTMLCanvasElement.prototype.getContext = original;
      return { asleep, awake: matrix.activeRenderer, red: t.isRed(matrix), errors };
    });
    expect(result.asleep).toEqual([null, 0]);
    expect(result).toMatchObject({ awake: 'webgl', red: true, errors: [] });
  });

  test('a canvas you supply keeps its context, suspended or destroyed', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'display:block;width:480px;height:320px';
      t.stage.append(canvas);
      let frames = 0;
      const matrix = new M8rix(canvas, { cols: 48, rows: 32, maxPixelRatio: 1, glow: 0, adaptive: false, autoPause: false });
      await matrix.setSource((ctx: CanvasRenderingContext2D) => {
        frames++;
        ctx.fillStyle = '#f00';
        ctx.fillRect(0, 0, 48, 32);
      });
      const gl = canvas.getContext('webgl')!;
      matrix.suspended = true;
      frames = 0;
      await t.wait(200);
      const asleep = [matrix.activeRenderer, gl.isContextLost(), frames];
      matrix.suspended = false;
      const running = await t.until(() => frames > 2);
      const awake = [matrix.activeRenderer, matrix.canvas === canvas, t.isRed(matrix)];
      matrix.destroy();
      return { asleep, running, awake, lostByDestroy: gl.isContextLost(), kept: canvas.isConnected };
    });
    expect(result.asleep).toEqual(['webgl', false, 0]);
    expect(result.running).toBe(true);
    expect(result.awake).toEqual(['webgl', true, true]);
    expect(result).toMatchObject({ lostByDestroy: false, kept: true });
  });

  test('a canvas you supply draws with Canvas 2D for good when no context is free', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      M8rix.maxContexts = 1;
      const first = await t.red();
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'display:block;width:480px;height:320px';
      t.stage.append(canvas);
      const supplied = new M8rix(canvas, { cols: 48, rows: 32, maxPixelRatio: 1, glow: 0, adaptive: false });
      await supplied.setSource(t.solid('#f00'));
      const made = [first.activeRenderer, supplied.activeRenderer];
      first.destroy();
      await t.wait(100);
      return { made, after: supplied.activeRenderer, same: supplied.canvas === canvas, red: t.isRed(supplied) };
    });
    expect(result.made).toEqual(['webgl', '2d']);
    expect(result).toMatchObject({ after: '2d', same: true, red: true });
  });
});

test.describe('<m8-rix> and its context', () => {
  test('has no context until it is in the document', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const el = document.createElement('m8-rix') as any;
      for (const [name, value] of [['cols', '48'], ['rows', '32'], ['max-pixel-ratio', '1'], ['glow', '0']]) el.setAttribute(name!, value!);
      el.append(t.solid('#f00', 48, 32));
      await t.wait(50);
      const before = [el.matrix.suspended, el.matrix.activeRenderer];
      t.stage.append(el);
      await t.event(el, 'ready');
      return { before, after: [el.matrix.suspended, el.matrix.activeRenderer], red: t.isRed(el.matrix) };
    });
    expect(result.before).toEqual([true, null]);
    expect(result.after).toEqual([false, 'webgl']);
    expect(result.red).toBe(true);
  });

  test('gives its context up when it is taken out of the document, and gets one when it is put back', async ({ page }) => {
    const complaints = await open(page);
    const result = await page.evaluate(async (base) => {
      M8rix.maxContexts = 1;
      const el = t.element(`<m8-rix ${base}></m8-rix>`);
      el.append(t.solid('#f00', 48, 32));
      await t.event(el, 'ready');
      const gl = t.gl(el.matrix);
      const other = await t.red();
      const together = [el.matrix.activeRenderer, other.activeRenderer];
      el.remove();
      await t.wait(0);
      const out = [el.matrix.suspended, el.matrix.activeRenderer];
      // The one context the page may have is the other display's now.
      const passed = (await t.until(() => other.activeRenderer === 'webgl')) && t.gl(other) === gl;
      other.destroy();
      t.stage.append(el);
      await t.wait(0);
      return { together, out, passed, back: [el.matrix.suspended, el.matrix.activeRenderer, t.gl(el.matrix) === gl], red: t.isRed(el.matrix) };
    }, base);
    expect(result.together).toEqual(['webgl', '2d']);
    expect(result.out).toEqual([true, null]);
    expect(result.passed).toBe(true);
    expect(result.back).toEqual([false, 'webgl', true]);
    expect(result.red).toBe(true);
    expect(complaints).toEqual([]);
  });

  test('keeps its context when it is moved, and takes none when it is put in and straight out', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}></m8-rix>`);
      el.append(t.solid('#f00', 48, 32));
      await t.event(el, 'ready');
      const canvas = el.matrix.canvas;
      const gl = t.gl(el.matrix);
      const elsewhere = document.createElement('div');
      document.body.append(elsewhere);
      elsewhere.append(el); // out of the stage and into this, in the one task
      await t.wait(0);
      const moved = [el.matrix.canvas === canvas, gl.isContextLost(), el.matrix.activeRenderer];

      let asked = 0;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (/webgl/.test(type)) asked++;
        return (original as any).call(this, type, ...rest);
      } as typeof original;
      const passing = document.createElement('m8-rix') as any;
      t.stage.append(passing);
      passing.remove();
      await t.wait(50);
      HTMLCanvasElement.prototype.getContext = original;
      return { moved, passing: [asked, passing.matrix.activeRenderer] };
    }, base);
    expect(result.moved).toEqual([true, false, 'webgl']);
    expect(result.passing).toEqual([0, null]);
  });

  test('many elements coming and going never cost the page a context', async ({ page }) => {
    test.slow();
    const complaints = await open(page);
    const result = await page.evaluate(async (base) => {
      const made = t.countContexts();
      const keeper = t.element(`<m8-rix ${base}></m8-rix>`);
      keeper.append(t.solid('#f00', 48, 32));
      await t.event(keeper, 'ready');
      const kept = t.gl(keeper.matrix);
      // A page's worth of displays, swapped for another's, many times over.
      const pages = [0, 1].map(() => [0, 1, 2, 3].map(() => {
        const el = document.createElement('m8-rix') as any;
        for (const [name, value] of [['cols', '48'], ['rows', '32'], ['max-pixel-ratio', '1']]) el.setAttribute(name!, value!);
        el.append(t.solid('#00f', 48, 32));
        return el;
      }));
      for (let turn = 0; turn < 24; turn++) {
        for (const el of pages[(turn + 1) % 2]!) el.remove();
        for (const el of pages[turn % 2]!) t.stage.append(el);
        await t.frames(2);
      }
      await t.wait(300);
      const shown = pages[1]!;
      return {
        made: made(),
        keeper: [keeper.matrix.activeRenderer, t.gl(keeper.matrix) === kept, kept.isContextLost(), t.isRed(keeper.matrix)],
        shown: shown.map((el: any) => el.matrix.activeRenderer),
        away: pages[0]!.map((el: any) => el.matrix.activeRenderer),
      };
    }, base);
    // The keeper's, and one for each of the four that are ever in the page at once.
    expect(result.made).toBe(5);
    expect(result.keeper).toEqual(['webgl', true, false, true]);
    expect(result.shown).toEqual(['webgl', 'webgl', 'webgl', 'webgl']);
    expect(result.away).toEqual([null, null, null, null]);
    expect(complaints).toEqual([]);
  });

  test('priority is an attribute and a property', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      M8rix.maxContexts = 1;
      const low = t.element(`<m8-rix ${base}></m8-rix>`);
      low.append(t.solid('#f00', 48, 32));
      await t.event(low, 'ready');
      const high = t.element(`<m8-rix ${base} priority="3"></m8-rix>`);
      high.append(t.solid('#f00', 48, 32));
      await t.event(high, 'ready');
      await t.until(() => high.matrix.activeRenderer === 'webgl');
      const byAttribute = [high.priority, high.matrix.priority, low.matrix.activeRenderer, high.matrix.activeRenderer];
      low.priority = 5;
      await t.until(() => low.matrix.activeRenderer === 'webgl');
      const byProperty = [low.matrix.priority, low.matrix.activeRenderer, high.matrix.activeRenderer];
      high.removeAttribute('priority');
      return { byAttribute, byProperty, removed: high.matrix.priority, red: [t.isRed(low.matrix), t.isRed(high.matrix)] };
    }, base);
    expect(result.byAttribute).toEqual([3, 3, '2d', 'webgl']);
    expect(result.byProperty).toEqual([5, 'webgl', '2d']);
    expect(result.removed).toBe(0);
    expect(result.red).toEqual([true, true]);
  });
});
