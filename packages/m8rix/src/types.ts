import type { M8rix } from './m8rix.js';

/** How the source is fitted into the LED grid when their aspect ratios differ. */
export type M8rixFit = 'contain' | 'cover' | 'fill';

/** The drawing backend actually in use. */
export type M8rixRenderer = 'webgl' | '2d';

/**
 * Draws straight onto the LED grid: one canvas pixel is one LED.
 * `time` is seconds since the matrix was created.
 */
export type M8rixPainter = (ctx: CanvasRenderingContext2D, time: number) => void;

/**
 * Anything the matrix can display. A string is SVG markup if it starts with
 * `<`, otherwise a URL to an SVG or image.
 */
export type M8rixSource =
  | HTMLCanvasElement
  | OffscreenCanvas
  | SVGSVGElement
  | HTMLImageElement
  | HTMLVideoElement
  | ImageBitmap
  | string
  | M8rixPainter
  | null;

export interface M8rixSourceOptions {
  /**
   * How often an `<svg>` element is re-captured.
   * - `'auto'` (default): every frame while it has running CSS animations or
   *   transitions, otherwise only when its DOM changes.
   * - `true`: every frame.
   * - `false`: only when its DOM changes, or on `invalidate()`.
   */
  live?: boolean | 'auto';
}

export interface M8rixOptions {
  /** LEDs across. Default 96. */
  cols: number;
  /** LEDs down. Default 64. */
  rows: number;
  /** LED diameter as a fraction of the LED pitch, 0–1. Default 0.72. */
  dotSize: number;
  /** 0 = square LEDs, 1 = round. Default 1. */
  roundness: number;
  /** Strength of the halo around lit LEDs. Default 0.5. */
  glow: number;
  /** Brightness multiplier. Default 1.15. */
  brightness: number;
  /** Colour of an unlit LED. Default `#17171b`. */
  offColor: string;
  /** Colour of the board between LEDs. Default `#050506`. */
  panelColor: string;
  /** CSS colour painted behind the source, or null to leave those LEDs off. */
  background: string | null;
  /** How the source is fitted into the grid. Default `'contain'`. */
  fit: M8rixFit;
  /** false = nearest-neighbour sampling, for pixel-art sources. Default true. */
  smoothing: boolean;
  /** Draw every LED as separate red, green and blue elements. Default false. */
  subpixels: boolean;
  /** Upper limit on the device pixel ratio the display renders at. Default 2. */
  maxPixelRatio: number;
  /** Stop drawing while off-screen or in a hidden tab. Default true. */
  autoPause: boolean;
  /** Lower the rendering quality when frames are being dropped. Default true. */
  adaptive: boolean;
  /**
   * How much the display matters when a page has more displays than it may
   * have WebGL contexts (`M8rix.maxContexts`): the ones with the lowest
   * priority draw with Canvas 2D instead. Default 0.
   */
  priority: number;
  /**
   * Hold no rendering context and draw nothing, until it is set back to
   * false. `<m8-rix>` sets it while it is out of the document. A display on a
   * canvas of your own keeps its context, since that canvas can have no
   * other. Default false.
   */
  suspended: boolean;
  /**
   * Called before every frame; return false to skip drawing it. Use it for
   * custom conditions such as a "reduce motion" preference.
   */
  shouldRender: ((matrix: M8rix) => boolean) | null;
  /**
   * Which backend to use: `'auto'` prefers WebGL and falls back to Canvas 2D,
   * also while the page's WebGL contexts are all taken by other displays.
   * Read once, at construction.
   */
  renderer: 'auto' | M8rixRenderer;
  /** Start the frame loop immediately. Read once, at construction. Default true. */
  autoStart: boolean;
}

export interface M8rixEventMap {
  /** A source set with `setSource()` has loaded and is on screen. */
  ready: { source: M8rixSource };
  /** A source failed to load or draw, or no renderer could be created. */
  error: { error: Error };
  /** Adaptive quality stepped up or down. `quality` 0 is full quality. */
  qualitychange: { quality: number; pixelRatio: number };
}

export type M8rixEventType = keyof M8rixEventMap;
export type M8rixListener<T extends M8rixEventType> = (detail: M8rixEventMap[T]) => void;
