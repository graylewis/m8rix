import { expect, test, type Page } from '@playwright/test';

declare const t: any;

async function open(page: Page): Promise<void> {
  await page.goto('/tests/fixtures/index.html');
  await page.waitForFunction('window.ready');
  // Helpers for building an element and waiting for one of its events.
  await page.evaluate(() => {
    t.element = (markup: string) => {
      t.stage.innerHTML = markup;
      return t.stage.querySelector('m8-rix');
    };
    t.event = (el: Element, type: string) =>
      new Promise((resolve) => el.addEventListener(type, (e) => resolve((e as CustomEvent).detail), { once: true }));
  });
}

const base = 'cols="48" rows="32" max-pixel-ratio="1" glow="0" adaptive="false"';

test.describe('<m8-rix>', () => {
  test('uses a nested element as its source and hides it', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}><svg viewBox="0 0 48 32"><rect class="red" width="48" height="32"/></svg></m8-rix>`);
      await t.event(el, 'ready');
      const box = el.getBoundingClientRect();
      return {
        led: t.led(el.matrix, 24, 16),
        centre: t.output(el.matrix, 24, 16),
        size: [box.width, box.height],
        // The topmost thing painted in the middle of the element is the display.
        visible: el.shadowRoot.elementFromPoint(box.left + 240, box.top + 160)?.localName,
        sourceOpacity: getComputedStyle(el.shadowRoot.getElementById('source')).opacity,
      };
    }, base);
    expect(result.led).toEqual([255, 0, 0, 255]);
    expect(result.centre[0]).toBeGreaterThan(200);
    expect(result.size).toEqual([480, 320]); // fills the width at the grid's aspect ratio
    expect(result.visible).toBe('canvas');
    expect(result.sourceOpacity).toBe('0');
  });

  test('source attribute: a selector, a URL, and markup', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const canvas = t.solid('#0f0', 48, 32);
      canvas.id = 'game';
      document.body.append(canvas);

      const el = t.element(`<m8-rix ${base} source="#game"></m8-rix>`);
      await t.event(el, 'ready');
      const selector = t.led(el.matrix, 24, 16);

      el.setAttribute('source', '/tests/fixtures/half.svg');
      await t.event(el, 'ready');
      const url = t.led(el.matrix, 6, 16);

      el.setAttribute('source', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg>');
      await t.event(el, 'ready');
      return { selector, url, markup: t.led(el.matrix, 24, 16) };
    }, base);
    expect(result.selector).toEqual([0, 255, 0, 255]);
    expect(result.url).toEqual([0, 0, 255, 255]);
    expect(result.markup).toEqual([255, 0, 0, 255]);
  });

  test('precedence: property, then attribute, then child', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}><svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg></m8-rix>`);
      await t.event(el, 'ready');
      const child = t.led(el.matrix, 24, 16);

      el.setAttribute('source', '/tests/fixtures/half.svg');
      await t.event(el, 'ready');
      const attribute = t.led(el.matrix, 6, 16);

      el.source = (ctx: CanvasRenderingContext2D) => {
        ctx.fillStyle = '#0f0';
        ctx.fillRect(0, 0, 48, 32);
      };
      await t.event(el, 'ready');
      const property = t.led(el.matrix, 6, 16);

      el.source = undefined;
      await t.event(el, 'ready');
      const backToAttribute = t.led(el.matrix, 6, 16);

      el.removeAttribute('source');
      await t.event(el, 'ready');
      return { child, attribute, property, backToAttribute, backToChild: t.led(el.matrix, 24, 16) };
    }, base);
    expect(result.child).toEqual([255, 0, 0, 255]);
    expect(result.attribute).toEqual([0, 0, 255, 255]);
    expect(result.property).toEqual([0, 255, 0, 255]);
    expect(result.backToAttribute).toEqual([0, 0, 255, 255]);
    expect(result.backToChild).toEqual([255, 0, 0, 255]);
  });

  test('a child added or swapped later becomes the source', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}></m8-rix>`);
      await t.frames(2);
      const empty = t.lit(el.matrix);
      el.append(t.solid('#00f', 48, 32));
      await t.event(el, 'ready');
      const added = t.led(el.matrix, 24, 16);
      el.replaceChildren(t.solid('#f00', 48, 32));
      await t.event(el, 'ready');
      return { empty, added, swapped: t.led(el.matrix, 24, 16) };
    }, base);
    expect(result.empty).toBe(0);
    expect(result.added).toEqual([0, 0, 255, 255]);
    expect(result.swapped).toEqual([255, 0, 0, 255]);
  });

  test('attributes and properties both set options; removing an attribute restores the default', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const el = t.element('<m8-rix cols="24" rows="16" dot-size="0.5" off-color="#102030" subpixels smoothing="false" auto-pause="false"></m8-rix>');
      const m = el.matrix;
      const fromAttributes = [m.cols, m.rows, m.dotSize, m.offColor, m.subpixels, m.smoothing, m.autoPause];
      el.glow = 1.25;
      el.fit = 'cover';
      el.setAttribute('cols', '128');
      el.removeAttribute('dot-size');
      el.removeAttribute('subpixels');
      return {
        fromAttributes,
        after: [m.glow, m.fit, m.cols, el.cols, m.dotSize, m.subpixels],
      };
    });
    expect(result.fromAttributes).toEqual([24, 16, 0.5, '#102030', true, false, false]);
    expect(result.after).toEqual([1.25, 'cover', 128, 128, 0.72, false]);
  });

  test('renderer attribute, and properties set before the element is upgraded', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const el = t.element('<m8-rix renderer="2d" cols="48" rows="32" max-pixel-ratio="1"></m8-rix>');

      // A framework may set properties on an element before its definition has
      // run. Elements in an inert document are not upgraded until adopted.
      const inert = document.implementation.createHTMLDocument('');
      const pending = inert.createElement('m8-rix') as any;
      pending.cols = 12;
      pending.glow = 2;
      pending.source = (ctx: CanvasRenderingContext2D) => {
        ctx.fillStyle = '#0f0';
        ctx.fillRect(0, 0, 12, 12);
      };
      const upgradedBefore = 'matrix' in pending;
      t.stage.append(pending);
      await t.event(pending, 'ready');
      return {
        renderer: el.matrix.activeRenderer,
        upgradedBefore,
        applied: [pending.matrix.cols, pending.matrix.glow, pending.cols],
        led: t.led(pending.matrix, 3, 3),
      };
    });
    expect(result.renderer).toBe('2d');
    expect(result.upgradedBefore).toBe(false);
    expect(result.applied).toEqual([12, 2, 12]);
    expect(result.led).toEqual([0, 255, 0, 255]);
  });

  test('reports failures through the error event', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base} source="/tests/fixtures/missing.svg"></m8-rix>`);
      const load = await t.event(el, 'error');
      el.setAttribute('source', '#does-not-exist');
      const selector = await t.event(el, 'error');
      return [load.error.message, selector.error.message];
    }, base);
    expect(result[0]).toContain('missing.svg');
    expect(result[1]).toContain('#does-not-exist');
  });

  test('stops drawing when removed from the page and resumes when re-attached', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      let frames = 0;
      const el = t.element(`<m8-rix ${base}></m8-rix>`);
      el.source = () => void frames++;
      await t.event(el, 'ready');
      // Count frames, not time: how many fit in 200ms depends on the machine.
      const attached = await t.until(() => frames > 3);
      el.remove();
      frames = 0;
      await t.wait(200);
      const detached = frames;
      t.stage.append(el);
      const reattached = await t.until(() => frames > 3);
      return { attached, detached, reattached };
    }, base);
    expect(result.attached).toBe(true);
    expect(result.detached).toBe(0);
    expect(result.reattached).toBe(true);
  });
});

test.describe('<m8-rix> at the edges', () => {
  test('created from script, cloned, and configured before it is attached', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const el = document.createElement('m8-rix') as any;
      el.cols = 48;
      el.rows = 32;
      el.maxPixelRatio = 1;
      el.glow = 0;
      el.append(t.solid('#f00', 48, 32));
      t.stage.append(el);
      await t.event(el, 'ready');

      const clone = el.cloneNode(true);
      clone.setAttribute('cols', '48');
      clone.setAttribute('rows', '32');
      clone.replaceChildren(t.solid('#00f', 48, 32)); // a cloned canvas is blank
      t.stage.append(clone);
      await t.event(clone, 'ready');
      return {
        original: t.led(el.matrix, 24, 16),
        clone: t.led(clone.matrix, 24, 16),
        separate: clone.matrix !== el.matrix,
        instance: el instanceof (window as any).M8rixElement && el.matrix instanceof (window as any).M8rix,
        part: el.shadowRoot.querySelector('[part=display]')?.contains(el.matrix.canvas),
      };
    });
    expect(result).toEqual({
      original: [255, 0, 0, 255], clone: [0, 0, 255, 255], separate: true, instance: true, part: true,
    });
  });

  test('ready and error are CustomEvents carrying the detail', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}><svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#f00"/></svg></m8-rix>`);
      const ready: CustomEvent = await new Promise((resolve) => el.addEventListener('ready', resolve, { once: true }));
      const out = { custom: ready instanceof CustomEvent, source: ready.detail.source === el.querySelector('svg'), bubbles: ready.bubbles, error: false };
      el.source = 42;
      const error: CustomEvent = await new Promise((resolve) => el.addEventListener('error', resolve, { once: true }));
      out.error = error.detail.error instanceof Error;
      return out;
    }, base);
    expect(result).toEqual({ custom: true, source: true, bubbles: false, error: true });
  });

  test('SVG markup in the source attribute needs no xmlns', async ({ page }) => {
    await open(page);
    const led = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base} source='<svg viewBox="0 0 48 32"><rect width="48" height="32" fill="#0f0"/></svg>'></m8-rix>`);
      await t.event(el, 'ready');
      return t.led(el.matrix, 24, 16);
    }, base);
    expect(led).toEqual([0, 255, 0, 255]);
  });

  test('an <img> child, a <canvas> child that keeps changing, and children that are not sources', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const src = t.solid('#f00', 48, 32).toDataURL();
      const withImg = t.element(`<m8-rix ${base}><p>caption</p><img src="${src}" alt=""></m8-rix>`);
      await t.event(withImg, 'ready');
      const img = t.led(withImg.matrix, 24, 16);

      const withCanvas = t.element(`<m8-rix ${base}><canvas width="48" height="32"></canvas></m8-rix>`);
      await t.event(withCanvas, 'ready');
      const ctx = withCanvas.querySelector('canvas').getContext('2d');
      ctx.fillStyle = '#00f';
      ctx.fillRect(0, 0, 48, 32);
      await t.frames(3);
      const live = t.led(withCanvas.matrix, 24, 16);

      const withText = t.element(`<m8-rix ${base}><p>no source here</p></m8-rix>`);
      const errors: unknown[] = [];
      withText.addEventListener('error', (e: Event) => errors.push(e));
      await t.frames(3);
      return { img, live, textLit: t.lit(withText.matrix), errors: errors.length };
    }, base);
    expect(result).toEqual({ img: [255, 0, 0, 255], live: [0, 0, 255, 255], textLit: 0, errors: 0 });
  });

  test('live reflects to the attribute, and invalidate() and shouldRender are passed on', async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}><svg viewBox="0 0 48 32"><rect class="red" width="48" height="32"/></svg></m8-rix>`);
      await t.event(el, 'ready');
      const live = [el.live];
      el.live = false;
      live.push(el.live, el.getAttribute('live'));
      await t.event(el, 'ready'); // a new capture mode re-applies the source
      el.setAttribute('live', 'true');
      live.push(el.live);
      el.removeAttribute('live');
      live.push(el.live);
      el.live = false; // back to where it was within one task: nothing to re-apply
      await t.frames(2);

      // A stylesheet change is invisible to a capture that is not live.
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.red { fill: #00f; }' }));
      await t.wait(250);
      const stale = t.led(el.matrix, 24, 16);
      el.invalidate();
      await t.wait(250);
      const fresh = t.led(el.matrix, 24, 16);

      let frames = 0;
      el.source = () => void frames++;
      await t.event(el, 'ready');
      el.shouldRender = () => false;
      await t.frames(2);
      frames = 0;
      await t.wait(200);
      return { live, stale, fresh, blocked: frames, same: el.shouldRender === el.matrix.shouldRender };
    }, base);
    expect(result.live).toEqual(['auto', false, 'false', true, 'auto']);
    expect(result.stale).toEqual([255, 0, 0, 255]);
    expect(result.fresh).toEqual([0, 0, 255, 255]);
    expect(result.blocked).toBe(0);
    expect(result.same).toBe(true);
  });

  test('sizing: the hidden attribute, an explicit height, and attribute values that make no sense', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await open(page);
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base} style="height:480px"><canvas width="48" height="32"></canvas></m8-rix>`);
      const ctx = el.querySelector('canvas').getContext('2d');
      ctx.fillStyle = '#f00';
      ctx.fillRect(0, 0, 48, 32);
      await t.event(el, 'ready');
      await t.frames(3);
      const tall = [el.matrix.canvas.width, el.matrix.canvas.height];

      el.hidden = true;
      const hidden = el.getBoundingClientRect().height;
      el.hidden = false;

      for (const [name, value] of [['cols', 'abc'], ['rows', ''], ['dot-size', 'big'], ['max-pixel-ratio', 'x'], ['fit', '???'], ['off-color', 'nope'], ['renderer', 'vulkan']]) {
        el.setAttribute(name!, value!);
      }
      await t.frames(3);
      const garbage = [el.matrix.pixels.width, el.matrix.pixels.height, el.matrix.canvas.width > 0];
      return { tall, hidden, garbage };
    }, base);
    expect(result.tall).toEqual([480, 480]);
    expect(result.hidden).toBe(0);
    expect(result.garbage).toEqual([1, 1, true]);
    expect(errors).toEqual([]);
  });

  test('a selector in the source attribute is looked up in the same shadow root first', async ({ page }) => {
    await open(page);
    const led = await page.evaluate(async (base) => {
      const outer = t.solid('#f00', 48, 32);
      outer.id = 'screen';
      document.body.append(outer);

      const host = document.createElement('div');
      const root = host.attachShadow({ mode: 'open' });
      const inner = t.solid('#0f0', 48, 32);
      inner.id = 'screen';
      root.innerHTML = `<m8-rix ${base} source="#screen"></m8-rix>`;
      root.append(inner);
      t.stage.append(host);
      const el = root.querySelector('m8-rix') as any;
      await t.event(el, 'ready');
      return t.led(el.matrix, 24, 16);
    }, base);
    expect(led).toEqual([0, 255, 0, 255]);
  });

  test('the classic script can be added to a page that already imported the module', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await open(page);
    await page.addScriptTag({ url: '/packages/m8rix/dist/m8rix.min.js' });
    const result = await page.evaluate(async (base) => {
      const el = t.element(`<m8-rix ${base}></m8-rix>`);
      el.source = t.solid('#f00', 48, 32);
      await t.event(el, 'ready');
      // The element stays the one that was registered first.
      return { led: t.led(el.matrix, 24, 16), first: customElements.get('m8-rix') === (window as any).M8rixElement };
    }, base);
    expect(result).toEqual({ led: [255, 0, 0, 255], first: true });
    expect(errors).toEqual([]);
  });
});

test.describe('classic script build', () => {
  // The script tag may come before the element (it upgrades as it is parsed,
  // before its children exist) or after it (it upgrades with children in place).
  for (const [order, path] of [['before', 'classic.html'], ['after', 'classic-late.html']] as const) {
    test(`m8rix.min.js loaded ${order} the element registers it and exposes a global`, async ({ page }) => {
      await page.goto(`/tests/fixtures/${path}`);
      // The script may already have run, so poll rather than wait for `ready`.
      await page.waitForFunction(() => {
        const matrix = (document.querySelector('m8-rix') as any)?.matrix;
        return matrix && matrix.pixels.getContext('2d').getImageData(24, 16, 1, 1).data[3] === 255;
      });
      const result = await page.evaluate(() => {
        const el = document.querySelector('m8-rix') as any;
        const [r, g, b, a] = el.matrix.pixels.getContext('2d').getImageData(24, 16, 1, 1).data;
        return { global: typeof (window as any).M8rix, defined: !!customElements.get('m8-rix'), led: [r, g, b, a] };
      });
      expect(result).toEqual({ global: 'function', defined: true, led: [255, 0, 0, 255] });
    });
  }
});
