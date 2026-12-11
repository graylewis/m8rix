import { contexts, type Claimant } from './contexts.js';
import { QUALITY_LEVELS, QualityGovernor } from './quality.js';
import { createCanvas2DRenderer } from './renderers/canvas2d.js';
import type { Renderer, RGB } from './renderers/types.js';
import { createWebGLRenderer, takeWebGLRenderer } from './renderers/webgl.js';
import { asError, createSource, type Source } from './sources.js';
import type {
  M8rixEventMap,
  M8rixEventType,
  M8rixFit,
  M8rixListener,
  M8rixOptions,
  M8rixRenderer,
  M8rixSource,
  M8rixSourceOptions,
} from './types.js';

const DEFAULTS: M8rixOptions = {
  cols: 96,
  rows: 64,
  dotSize: 0.72,
  roundness: 1,
  glow: 0.5,
  brightness: 1.15,
  offColor: '#17171b',
  panelColor: '#050506',
  background: null,
  fit: 'contain',
  smoothing: true,
  subpixels: false,
  maxPixelRatio: 2,
  autoPause: true,
  adaptive: true,
  priority: 0,
  suspended: false,
  shouldRender: null,
  renderer: 'auto',
  autoStart: true,
};

/**
 * A simulated LED matrix display.
 *
 * ```js
 * const matrix = new M8rix(container, { cols: 96, rows: 64 });
 * matrix.setSource(canvasOrSvg);
 * ```
 *
 * Each frame the source is filtered down to a `cols` x `rows` canvas (one pixel
 * per LED) and a renderer draws every LED as a lit dot with a halo.
 *
 * Every option is a plain property: assign to it (`matrix.glow = 1`,
 * `matrix.cols = 128`) and the display updates on the next frame.
 */
export class M8rix implements M8rixOptions {
  static readonly defaults: Readonly<M8rixOptions> = DEFAULTS;

  /**
   * How many WebGL contexts the displays on a page may have between them. A
   * browser allows a page only so many (16 in most, 8 in Chrome on Android)
   * and takes the oldest away when one more is made, so the displays share
   * these out instead: the ones with the highest `priority` draw with WebGL,
   * and the rest with Canvas 2D until a context comes free. A context that a
   * display has finished with is kept for the next one, and counts until
   * then. The default is one fewer than the browser allows; lower it if more
   * than one other thing on the page draws with WebGL.
   */
  static get maxContexts(): number {
    return contexts.limit;
  }
  static set maxContexts(value: number) {
    contexts.limit = value;
  }

  cols!: number;
  rows!: number;
  dotSize!: number;
  roundness!: number;
  glow!: number;
  brightness!: number;
  offColor!: string;
  panelColor!: string;
  background!: string | null;
  fit!: M8rixFit;
  smoothing!: boolean;
  subpixels!: boolean;
  maxPixelRatio!: number;
  adaptive!: boolean;
  shouldRender!: ((matrix: M8rix) => boolean) | null;
  renderer!: 'auto' | M8rixRenderer;
  autoStart!: boolean;

  /**
   * The canvas the display is drawn on. Unless it was supplied, it is replaced
   * whenever the renderer changes: a canvas can only ever have the one kind of
   * context, and one with a WebGL context goes from display to display.
   */
  canvas: HTMLCanvasElement;

  private readonly ownsCanvas: boolean;
  private impl: Renderer | null = null;
  private rank = 0; // `priority`
  private asleep = false; // `suspended`
  private built = false; // constructed far enough for a renderer to be made
  private drawn = false; // a frame has been drawn, so a new canvas needs one too
  /** This display's claim to one of the page's WebGL contexts. */
  private readonly claimant: Claimant = ((self: M8rix) => ({
    get priority() {
      return self.rank;
    },
    get holding() {
      return self.impl?.name === 'webgl';
    },
    // One that draws with WebGL or not at all, or that is on a canvas it cannot replace.
    get bound() {
      return self.renderer === 'webgl' || (!self.ownsCanvas && self.impl?.name === 'webgl');
    },
    assign(webgl: boolean) {
      if (webgl) return self.useWebGL();
      self.use2D();
      // A supplied canvas now has a 2D context for good: it has no more use for one of WebGL's.
      if (!self.ownsCanvas) contexts.leave(self.claimant);
      return true;
    },
  }))(this);
  private grid: HTMLCanvasElement; // cols x rows, one pixel per LED
  private gctx: CanvasRenderingContext2D;
  private readonly scratch: HTMLCanvasElement[] = []; // ping-pong, for stepwise downscaling
  private source: Source | null = null;
  private token = 0;
  private raf = 0;
  private started = false;
  private destroyed = false;
  private inView = true;
  private pageVisible = true;
  private pausing = true;
  private readonly t0 = performance.now();
  private dirty = true;
  private key = '';
  private lastTick = 0;
  private streak = false; // the previous tick rendered too, so the interval is meaningful
  private readonly governor = new QualityGovernor();
  private cssWidth = 0;
  private cssHeight = 0;
  private selfSized = false; // a supplied canvas laid out at its own width and height
  private readonly listeners = new Map<string, Set<(detail: never) => void>>();
  private resizeObserver?: ResizeObserver;
  private intersectionObserver?: IntersectionObserver;

  /**
   * @param target A canvas to draw on, or a container to append one to. A
   *   created canvas fills the container's width at the grid's aspect ratio.
   */
  constructor(target: HTMLCanvasElement | HTMLElement, options: Partial<M8rixOptions> = {}) {
    Object.assign(this, DEFAULTS);
    for (const [name, value] of Object.entries(options)) {
      // `{ cols: undefined }` means "not set", as it does for an optional property.
      if (value !== undefined) (this as Record<string, unknown>)[name] = value;
    }

    if (target instanceof HTMLCanvasElement) {
      this.canvas = target;
      this.ownsCanvas = false;
    } else {
      this.canvas = this.createCanvas();
      target.append(this.canvas);
      this.ownsCanvas = true;
    }

    this.grid = document.createElement('canvas');
    this.gctx = this.grid.getContext('2d')!;
    this.syncGrid();
    this.built = true;
    if (!this.asleep) this.enter();

    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[entries.length - 1]!.contentRect;
        this.cssWidth = rect.width;
        this.cssHeight = rect.height;
        this.selfSized = false; // its layout changed: find out again
        // Resizing clears the buffer, so repaint right away to avoid a blank frame.
        if (this.fitBuffer()) this.safeRender();
      });
      this.resizeObserver.observe(this.canvas);
    }
    if (typeof IntersectionObserver === 'function') {
      this.intersectionObserver = new IntersectionObserver((entries) => {
        this.inView = entries[entries.length - 1]!.isIntersecting;
        this.updateLoop();
      });
      this.intersectionObserver.observe(this.canvas);
    }
    this.cssWidth = this.canvas.clientWidth;
    this.cssHeight = this.canvas.clientHeight;
    this.fitBuffer();

    if (this.autoStart) this.start();
  }

  /** Stop drawing while off-screen or in a hidden tab. */
  get autoPause(): boolean {
    return this.pausing;
  }
  set autoPause(value: boolean) {
    this.pausing = !!value;
    this.updateLoop();
  }

  /** See `M8rixOptions.priority`. */
  get priority(): number {
    return this.rank;
  }
  set priority(value: number) {
    const rank = Number(value) || 0;
    if (rank === this.rank) return;
    this.rank = rank;
    if (this.built) contexts.changed(this.claimant);
  }

  /** See `M8rixOptions.suspended`. */
  get suspended(): boolean {
    return this.asleep;
  }
  set suspended(value: boolean) {
    if (!!value === this.asleep) return;
    this.asleep = !!value;
    if (!this.built || this.destroyed) return;
    if (this.asleep) {
      // A supplied canvas keeps its context: it could have no other afterwards.
      if (this.ownsCanvas) {
        const impl = this.impl;
        this.impl = null;
        // Its place is kept by a canvas with nothing on it.
        if (impl?.name === 'webgl') this.adopt(this.dress(document.createElement('canvas')));
        impl?.dispose();
        contexts.leave(this.claimant);
      }
    } else if (this.impl) {
      this.dirty = true;
    } else {
      this.enter();
    }
    this.updateLoop();
  }

  /** The cols x rows canvas holding the current LED colours. Treat as read-only. */
  get pixels(): HTMLCanvasElement {
    return this.grid;
  }

  /** The backend in use, or null if none could be created, or while `suspended`. */
  get activeRenderer(): M8rixRenderer | null {
    return this.impl?.name ?? null;
  }

  /** Current adaptive quality level: 0 is full quality, higher is cheaper. */
  get quality(): number {
    return this.governor.level;
  }

  /** The device pixel ratio the display is currently rendered at. */
  get pixelRatio(): number {
    // Anything that is not a positive number falls back to the default limit.
    const limit = this.maxPixelRatio > 0 ? Number(this.maxPixelRatio) : DEFAULTS.maxPixelRatio;
    const device = Math.min(globalThis.devicePixelRatio || 1, limit);
    return device * QUALITY_LEVELS[this.governor.level]!.scale;
  }

  /**
   * Choose what the matrix shows. Resolves once the source has loaded and its
   * first frame is drawn; rejects (and emits `error`) if it cannot be loaded.
   */
  async setSource(input: M8rixSource, options: M8rixSourceOptions = {}): Promise<this> {
    const token = ++this.token;
    this.source?.dispose?.();
    this.source = null;
    this.dirty = true;

    let source: Source | null;
    try {
      source = await createSource(
        input,
        options,
        () => (this.dirty = true),
        (error) => this.emit('error', { error }),
      );
    } catch (cause) {
      const error = asError(cause);
      if (token !== this.token || this.destroyed) return this; // superseded: nobody is waiting on it
      this.emit('error', { error });
      throw error;
    }
    if (token !== this.token || this.destroyed) {
      source?.dispose?.();
      return this;
    }

    this.source = source;
    this.dirty = true;
    if (source) {
      // Draw immediately, so there is a picture even while the loop is paused.
      if (this.safeRender()) this.emit('ready', { source: input });
    }
    return this;
  }

  /** Force a re-capture (SVG sources) and a repaint on the next frame. */
  invalidate(): void {
    if (this.source) this.source.stale = true;
    this.dirty = true;
  }

  /** Start the frame loop. */
  start(): this {
    this.started = true;
    // Attached only while started, so a stopped matrix can be garbage-collected.
    this.pageVisible = !document.hidden;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.updateLoop();
    return this;
  }

  /** Stop the frame loop. The last frame stays on screen. */
  stop(): this {
    this.started = false;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.updateLoop();
    return this;
  }

  /** Stop everything and release resources. A created canvas is removed. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop();
    this.token++;
    this.source?.dispose?.();
    this.source = null;
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    this.impl?.dispose();
    this.impl = null;
    contexts.leave(this.claimant);
    this.listeners.clear();
    if (this.ownsCanvas) this.canvas.remove();
  }

  /** Listen for an event. Returns a function that removes the listener. */
  on<T extends M8rixEventType>(type: T, listener: M8rixListener<T>): () => void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener as (detail: never) => void);
    return () => this.off(type, listener);
  }

  off<T extends M8rixEventType>(type: T, listener: M8rixListener<T>): void {
    this.listeners.get(type)?.delete(listener as (detail: never) => void);
  }

  /** Sample the source and draw one frame. Called automatically while started. */
  render(now: number = performance.now()): void {
    if (!this.impl || this.destroyed || this.asleep) return;
    this.syncGrid();
    this.sample((now - this.t0) / 1000);
    this.impl.draw({
      grid: this.grid,
      cols: this.grid.width,
      rows: this.grid.height,
      dotSize: clamp(this.dotSize, 0, 1),
      roundness: clamp(this.roundness, 0, 1),
      glow: Math.max(0, this.glow),
      brightness: Math.max(0, this.brightness),
      offColor: parseColor(this.offColor),
      panelColor: parseColor(this.panelColor),
      subpixels: !!this.subpixels,
      halo: QUALITY_LEVELS[this.governor.level]!.halo,
    });
    this.drawn = true;
    this.dirty = false;
  }

  // ── frame loop ────────────────────────────────────────────────────────────

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const interval = now - this.lastTick;
    this.lastTick = now;

    if (this.shouldRender && !this.shouldRender(this)) {
      this.streak = false;
      return;
    }
    if (!this.adaptive && this.governor.level > 0) {
      this.governor.reset();
      this.applyQuality();
    }

    const source = this.source;
    source?.update?.(now);

    // Static sources only repaint when something actually changed.
    const key = this.stateKey();
    const dynamic = source?.dynamic ?? false;
    if (!dynamic && !this.dirty && key === this.key) {
      this.streak = false;
      return;
    }
    if (key !== this.key) {
      this.key = key;
      this.fitBuffer(); // maxPixelRatio or the device pixel ratio may have changed
    }
    if (!this.safeRender(now)) return;

    if (this.adaptive && dynamic && this.streak && this.governor.sample(interval)) this.applyQuality();
    this.streak = dynamic;
  };

  private stateKey(): string {
    return [
      this.cols, this.rows, this.dotSize, this.roundness, this.glow, this.brightness,
      this.offColor, this.panelColor, this.background, this.fit, this.smoothing, this.subpixels,
      this.maxPixelRatio, globalThis.devicePixelRatio,
    ].join('|');
  }

  private updateLoop(): void {
    const run = this.started && !this.destroyed && !this.asleep && (!this.pausing || (this.inView && this.pageVisible));
    if (run && !this.raf) {
      this.streak = false;
      this.governor.interrupt();
      this.raf = requestAnimationFrame(this.tick);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private readonly onVisibility = (): void => {
    this.pageVisible = !document.hidden;
    this.updateLoop();
  };

  /** render(), but a failing source is dropped and reported instead of throwing. */
  private safeRender(now?: number): boolean {
    try {
      this.render(now);
      return true;
    } catch (cause) {
      // Typically a cross-origin image without CORS headers, or a draw function
      // that throws. Drop it, or it would fail again on every frame.
      this.token++;
      this.source?.dispose?.();
      this.source = null;
      // A cross-origin image taints the grid, and not every browser lets a
      // tainted canvas be cleaned by resizing it: start a new one.
      const { width, height } = this.grid;
      this.grid = document.createElement('canvas');
      this.grid.width = width;
      this.grid.height = height;
      this.gctx = this.grid.getContext('2d')!;
      this.dirty = true;
      this.emit('error', { error: asError(cause) });
      return false;
    }
  }

  private applyQuality(): void {
    this.fitBuffer();
    this.safeRender(); // the resize cleared the buffer
    this.emit('qualitychange', { quality: this.quality, pixelRatio: this.pixelRatio });
  }

  private emit<T extends M8rixEventType>(type: T, detail: M8rixEventMap[T]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) (listener as M8rixListener<T>)(detail);
  }

  // ── canvas and renderer ───────────────────────────────────────────────────

  private createCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    // height:100% only takes effect in a container with a definite height;
    // otherwise the aspect ratio set in syncGrid() decides the height.
    canvas.style.cssText = CANVAS_STYLE;
    return canvas;
  }

  /**
   * Start drawing: with WebGL if the page has a context for this display, and
   * with Canvas 2D if it has not.
   */
  private enter(): void {
    if (this.renderer !== '2d') contexts.join(this.claimant); // which says at once how to draw
    if (!this.impl && this.renderer !== 'webgl') this.use2D();
    if (!this.impl) {
      contexts.leave(this.claimant);
      // After the constructor returns, so that a listener can be attached first.
      queueMicrotask(() => this.emit('error', { error: new Error('m8rix: no renderer is available in this browser') }));
    }
  }

  /** Draw with WebGL from now on. False, with nothing changed, if no context could be had. */
  private useWebGL(): boolean {
    if (this.impl?.name === 'webgl') return true;
    const hooks = { onLost: () => this.onContextGone(), onRestored: () => (this.dirty = true) };
    // On a canvas that comes with the context, which takes this one's place; or on the one that was supplied.
    const impl = this.ownsCanvas ? takeWebGLRenderer(hooks) : this.impl ? null : createWebGLRenderer(this.canvas, hooks);
    if (!impl) return false;
    this.install(impl, this.ownsCanvas ? this.dress(impl.canvas) : this.canvas);
    return true;
  }

  /** Draw with Canvas 2D from now on, leaving a WebGL context it had to another display. False if it cannot. */
  private use2D(): boolean {
    if (this.impl?.name === '2d') return true;
    let canvas = this.canvas;
    // On the canvas it has, unless that one has drawn with WebGL.
    let impl = this.impl ? null : createCanvas2DRenderer(canvas);
    if (!impl && this.ownsCanvas) {
      canvas = this.dress(document.createElement('canvas'));
      impl = createCanvas2DRenderer(canvas);
    }
    if (!impl) return false;
    this.install(impl, canvas);
    return true;
  }

  /** Change over to a renderer that has been made, on the canvas in use or on one to take its place. */
  private install(impl: Renderer, canvas: HTMLCanvasElement): void {
    const old = this.impl;
    this.impl = impl;
    if (canvas !== this.canvas) this.adopt(canvas);
    old?.dispose(); // once its canvas is off the page
    this.dirty = true;
    // Whatever was on screen is drawn again at once, so that the change does not show.
    if (this.drawn || this.started || this.source) this.safeRender();
  }

  /** WebGL was lost and did not come back: continue in Canvas 2D if we can. */
  private onContextGone(): void {
    if (this.destroyed) return;
    this.impl?.dispose();
    this.impl = null;
    contexts.lost(this.claimant);
    if (this.renderer !== 'webgl') this.use2D();
    if (!this.impl) {
      contexts.leave(this.claimant);
      this.emit('error', { error: new Error('m8rix: the WebGL context was lost and could not be replaced') });
    }
  }

  /** Make a canvas fit to take the place of the one in use: laid out as it is, and the same size. */
  private dress(canvas: HTMLCanvasElement): HTMLCanvasElement {
    canvas.style.cssText = CANVAS_STYLE;
    canvas.style.aspectRatio = this.canvas.style.aspectRatio;
    canvas.width = this.canvas.width;
    canvas.height = this.canvas.height;
    return canvas;
  }

  private adopt(next: HTMLCanvasElement): void {
    const old = this.canvas;
    old.replaceWith(next);
    this.resizeObserver?.unobserve(old);
    this.resizeObserver?.observe(next);
    this.intersectionObserver?.unobserve(old);
    this.intersectionObserver?.observe(next);
    this.canvas = next;
  }

  private syncGrid(): void {
    const cols = gridSize(this.cols);
    const rows = gridSize(this.rows);
    if (this.grid.width === cols && this.grid.height === rows) return;
    this.grid.width = cols;
    this.grid.height = rows;
    if (this.ownsCanvas) this.canvas.style.aspectRatio = `${cols} / ${rows}`;
  }

  /** Match the drawing buffer to the canvas's size on screen. Returns true if it changed. */
  private fitBuffer(): boolean {
    if (!this.cssWidth || !this.cssHeight) return false; // not laid out: keep its own size
    const ratio = this.pixelRatio;
    const w = Math.max(1, Math.round(this.cssWidth * ratio));
    const h = Math.max(1, Math.round(this.cssHeight * ratio));
    const canvas = this.canvas;
    if (this.selfSized || (canvas.width === w && canvas.height === h)) return false;
    if (this.ownsCanvas) {
      canvas.width = w;
      canvas.height = h;
    } else {
      const { width, height, clientWidth, clientHeight } = canvas;
      canvas.width = w;
      canvas.height = h;
      if (canvas.clientWidth !== clientWidth || canvas.clientHeight !== clientHeight) {
        // A supplied canvas with no CSS size is laid out at its width and height
        // attributes, so resizing its buffer resized it on the page, which would
        // resize the buffer again, without end. Leave such a canvas as it was.
        canvas.width = width;
        canvas.height = height;
        this.selfSized = true;
      }
    }
    this.dirty = true; // either way, the buffer was cleared
    return true;
  }

  // ── sampling the source down to the LED grid ──────────────────────────────

  private sample(time: number): void {
    const ctx = this.gctx;
    const { width: cols, height: rows } = this.grid;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, cols, rows);
    if (this.background) {
      ctx.fillStyle = this.background;
      ctx.fillRect(0, 0, cols, rows);
    }

    const source = this.source;
    if (!source) return;

    if (source.paint) {
      ctx.save();
      try {
        source.paint(ctx, time);
      } finally {
        ctx.restore();
      }
      return;
    }

    const image = source.frame?.();
    if (!image) return;
    const [sw, sh] = sizeOf(image);
    if (!sw || !sh) return; // not loaded yet

    let dw = cols;
    let dh = rows;
    if (this.fit !== 'fill') {
      const k = (this.fit === 'cover' ? Math.max : Math.min)(cols / sw, rows / sh);
      dw = sw * k;
      dh = sh * k;
    }
    this.drawScaled(image, sw, sh, (cols - dw) / 2, (rows - dh) / 2, dw, dh);
  }

  /**
   * drawImage with a proper minification filter. A single bilinear drawImage
   * aliases badly past 2x, so halve repeatedly (a box filter) until within 2x.
   */
  private drawScaled(image: CanvasImageSource, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void {
    const ctx = this.gctx;
    ctx.imageSmoothingEnabled = this.smoothing;
    ctx.imageSmoothingQuality = 'high';

    let src: CanvasImageSource = image;
    let w = sw;
    let h = sh;
    if (this.smoothing) {
      for (let step = 0; ; step++) {
        const nw = w > dw * 2 ? Math.ceil(w / 2) : w;
        const nh = h > dh * 2 ? Math.ceil(h / 2) : h;
        if (nw === w && nh === h) break;

        const canvas = (this.scratch[step % 2] ||= document.createElement('canvas'));
        if (canvas.width < nw) canvas.width = nw;
        if (canvas.height < nh) canvas.height = nh;
        const sctx = canvas.getContext('2d')!;
        sctx.clearRect(0, 0, nw, nh);
        if (src === image) sctx.drawImage(image, 0, 0, nw, nh);
        else sctx.drawImage(src, 0, 0, w, h, 0, 0, nw, nh);

        src = canvas;
        w = nw;
        h = nh;
      }
    }

    if (src === image) ctx.drawImage(image, dx, dy, dw, dh);
    else ctx.drawImage(src, 0, 0, w, h, dx, dy, dw, dh);
  }
}

// ── helpers ─────────────────────────────────────────────────────────────────

const CANVAS_STYLE = 'display:block;width:100%;height:100%;';

/** A whole number of LEDs, at least 1, whatever was assigned. */
function gridSize(value: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Number(value) || 0));

function sizeOf(image: CanvasImageSource): [number, number] {
  const i = image as unknown as Partial<Record<string, number>>;
  return [
    i.videoWidth || i.naturalWidth || i.displayWidth || i.width || 0,
    i.videoHeight || i.naturalHeight || i.displayHeight || i.height || 0,
  ];
}

const colorCache = new Map<string, RGB>();
let colorCtx: CanvasRenderingContext2D | undefined;

function parseColor(css: string): RGB {
  let rgb = colorCache.get(css);
  if (!rgb) {
    if (!colorCtx) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      colorCtx = canvas.getContext('2d', { willReadFrequently: true })!;
    }
    colorCtx.fillStyle = '#000';
    colorCtx.fillStyle = css; // invalid colours are ignored, leaving black
    colorCtx.fillRect(0, 0, 1, 1);
    const [r, g, b] = colorCtx.getImageData(0, 0, 1, 1).data;
    rgb = [r! / 255, g! / 255, b! / 255];
    if (colorCache.size > 64) colorCache.clear();
    colorCache.set(css, rgb);
  }
  return rgb;
}
