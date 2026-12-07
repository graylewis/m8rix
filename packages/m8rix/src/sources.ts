import type { M8rixPainter, M8rixSource, M8rixSourceOptions } from './types.js';

/** A normalised source, as the frame loop sees it. */
export interface Source {
  /** True if it can change at any time and must be re-sampled every frame. */
  dynamic: boolean;
  /** Draws directly onto the LED grid. */
  paint?: M8rixPainter;
  /** The image to sample this frame, or null if nothing is ready. */
  frame?(): CanvasImageSource | null;
  /** Called once per frame before sampling. */
  update?(now: number): void;
  /** Set to force a re-capture on the next update. */
  stale?: boolean;
  dispose?(): void;
}

/** Longest side, in px, that SVGs are rasterised at before being sampled down. */
const SVG_RASTER_SIZE = 1024;

/** How often, in ms, an idle SVG is checked for newly started animations. */
const ANIMATION_POLL_MS = 200;

/** Computed styles copied onto an SVG snapshot, so page CSS survives serialisation. */
const INLINE_PROPS = [
  'display', 'visibility', 'opacity', 'color',
  'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'stop-color', 'stop-opacity', 'paint-order', 'mix-blend-mode',
  'filter', 'clip-path', 'mask',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing',
  'text-anchor', 'dominant-baseline',
];

const isA = (value: unknown, type: string): boolean => {
  const ctor = (globalThis as Record<string, unknown>)[type];
  return typeof ctor === 'function' && value instanceof ctor;
};

function isSVG(node: unknown): node is SVGSVGElement {
  return typeof node === 'object' && node !== null
    && (node as Element).nodeType === 1 && (node as Element).localName === 'svg';
}

/**
 * Turn anything accepted by `setSource()` into a Source. Resolves once the
 * source can be drawn. `onChange` is called when a static source has a new
 * image to show.
 */
export async function createSource(
  input: M8rixSource,
  options: M8rixSourceOptions,
  onChange: () => void,
  onError: (error: Error) => void,
): Promise<Source | null> {
  if (input == null) return null;

  if (typeof input === 'function') return { dynamic: true, paint: input };

  if (typeof input === 'string') {
    const text = input.trim();
    if (text.startsWith('<')) return svgSource(parseSVG(text), options, onChange, onError);
    if (/^data:image\/svg\+xml|\.svg([?#]|$)/i.test(text)) {
      const response = await fetch(text);
      if (!response.ok) throw new Error(`m8rix: could not load ${text} (HTTP ${response.status})`);
      return svgSource(parseSVG(await response.text()), options, onChange, onError);
    }
    const image = await loadImage(text);
    return { dynamic: false, frame: () => image };
  }

  if (isSVG(input)) return svgSource(input, options, onChange, onError);

  if (isA(input, 'HTMLImageElement')) {
    const image = input as HTMLImageElement;
    try {
      await image.decode();
    } catch {
      throw new Error(`m8rix: could not load image ${image.currentSrc || image.src || '(no src)'}`);
    }
    return { dynamic: false, frame: () => image };
  }
  if (isA(input, 'HTMLCanvasElement') || isA(input, 'OffscreenCanvas') || isA(input, 'HTMLVideoElement')) {
    return { dynamic: true, frame: () => input as CanvasImageSource };
  }
  if (isA(input, 'ImageBitmap') || isA(input, 'VideoFrame')) {
    return { dynamic: false, frame: () => input as CanvasImageSource };
  }

  throw new TypeError('m8rix: unsupported source. Expected a canvas, SVG, image, video, URL, SVG markup or function.');
}

/**
 * An <svg> cannot be drawn to a canvas directly, so it is serialised into an
 * image. Captures are asynchronous; the previous one stays up until the next
 * has decoded.
 */
async function svgSource(
  svg: SVGSVGElement,
  { live = 'auto' }: M8rixSourceOptions,
  onChange: () => void,
  onError: (error: Error) => void,
): Promise<Source> {
  let image: HTMLImageElement | null = null;
  let busy = false;
  let disposed = false;
  let animating = false;
  let lastPoll = -Infinity;

  const source: Source = { dynamic: false, stale: false, frame: () => image };

  const capture = async () => {
    busy = true;
    source.stale = false;
    try {
      const next = await rasterizeSVG(svg);
      if (disposed) return;
      image = next;
      onChange();
    } finally {
      busy = false;
    }
  };

  const canDetect = typeof svg.getAnimations === 'function';
  const isAnimating = () =>
    svg.isConnected && svg.getAnimations({ subtree: true }).some((a) => a.playState === 'running');

  source.update = (now) => {
    if (busy) return;
    let due = source.stale || live === true;
    if (!due && live === 'auto' && canDetect && (animating || now - lastPoll >= ANIMATION_POLL_MS)) {
      lastPoll = now;
      const was = animating;
      animating = isAnimating();
      // One extra capture after the last animation ends, to land on its final state.
      due = animating || was;
    }
    if (due) capture().catch((error) => onError(asError(error)));
  };

  let observer: MutationObserver | undefined;
  if (svg.isConnected && typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => (source.stale = true));
    observer.observe(svg, { attributes: true, childList: true, characterData: true, subtree: true });
  }
  source.dispose = () => {
    disposed = true;
    observer?.disconnect();
  };

  await capture();
  return source;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

function parseSVG(markup: string): SVGSVGElement {
  // Markup written for inline HTML usually leaves out the namespaces that
  // standalone SVG needs: add them.
  const open = /<svg(?=[\s/>])[^>]*/i.exec(markup)?.[0] ?? '';
  let extra = '';
  if (open && !/\sxmlns\s*=/.test(open)) extra += ` xmlns="${SVG_NS}"`;
  if (open && /\sxlink:/.test(markup) && !/\sxmlns:xlink\s*=/.test(open)) extra += ` xmlns:xlink="${XLINK_NS}"`;
  if (extra) markup = markup.replace(/<svg(?=[\s/>])/i, `<svg${extra}`);

  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  if (!isSVG(root) || root.namespaceURI !== SVG_NS || doc.querySelector('parsererror')) {
    throw new Error('m8rix: could not parse SVG markup');
  }
  return root;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (!/^(data|blob):/.test(url)) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`m8rix: could not load image ${url.slice(0, 80)}`));
    image.src = url;
  });
}

/**
 * Serialise an <svg> into an <img>. Styles that come from the page's stylesheets
 * would be lost in the standalone image, so computed values are inlined first.
 * (External resources such as web fonts, linked images and <use> of other files
 * are not available inside an SVG image; that is a browser restriction.)
 */
async function rasterizeSVG(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (svg.isConnected && svg.ownerDocument.defaultView) inlineStyles(svg, clone);

  // The image needs an explicit intrinsic size, and a viewBox to scale within it.
  const viewBox = svg.viewBox?.baseVal;
  let w: number;
  let h: number;
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    w = viewBox.width;
    h = viewBox.height;
  } else {
    const rect = svg.isConnected ? svg.getBoundingClientRect() : null;
    w = absoluteLength(svg.getAttribute('width')) || rect?.width || 300;
    h = absoluteLength(svg.getAttribute('height')) || rect?.height || 150;
    clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  const k = SVG_RASTER_SIZE / Math.max(w, h);
  clone.setAttribute('width', String(Math.max(1, Math.round(w * k))));
  clone.setAttribute('height', String(Math.max(1, Math.round(h * k))));
  for (const prop of ['width', 'height', 'display', 'opacity', 'visibility']) clone.style?.removeProperty(prop);

  const xml = new XMLSerializer().serializeToString(clone);
  return loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
}

function absoluteLength(value: string | null): number {
  return /^\s*[\d.]+(px)?\s*$/.test(value ?? '') ? parseFloat(value!) : 0;
}

function inlineStyles(svg: SVGSVGElement, clone: SVGSVGElement): void {
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  const view = svg.ownerDocument.defaultView!;
  // Keep url(#id) references local to the snapshot.
  const localRefs = (value: string) => value.replace(/url\((["']?)[^"')]*#([^"')]+)\1\)/g, 'url(#$2)');

  // The source is often hidden on the page (display, opacity or visibility on
  // the <svg> or an ancestor). That must not hide the snapshot.
  const ROOT_SKIP = ['display', 'opacity', 'visibility'];
  const hiddenByVisibility = view.getComputedStyle(svg).getPropertyValue('visibility') !== 'visible';

  originals.forEach((el, i) => {
    const style = (copies[i] as SVGElement | undefined)?.style;
    if (!style) return;
    const computed = view.getComputedStyle(el);
    for (const prop of INLINE_PROPS) {
      if (i === 0 && ROOT_SKIP.includes(prop)) continue;
      if (prop === 'visibility' && hiddenByVisibility) continue; // inherited, so it would hide everything
      const value = computed.getPropertyValue(prop);
      if (value) style.setProperty(prop, localRefs(value));
    }
    // CSS transforms (including mid-animation values), but not the root's own.
    const transform = computed.getPropertyValue('transform');
    if (i > 0 && transform && transform !== 'none') {
      style.setProperty('transform', transform);
      style.setProperty('transform-origin', computed.getPropertyValue('transform-origin'));
      style.setProperty('transform-box', computed.getPropertyValue('transform-box'));
    }
  });
}

export function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
