import { M8rix } from './m8rix.js';
import type { M8rixEventMap, M8rixOptions, M8rixSource } from './types.js';

/**
 * `<m8-rix>` — the LED matrix as a custom element.
 *
 * ```html
 * <m8-rix cols="96" rows="64">
 *   <svg viewBox="0 0 24 24">…</svg>      <!-- a child is the source -->
 * </m8-rix>
 * <m8-rix source="#game-canvas"></m8-rix>  <!-- or a CSS selector -->
 * <m8-rix source="/logo.svg"></m8-rix>     <!-- or a URL -->
 * ```
 *
 * Or set `element.source` from script to a canvas, SVG, image, video, URL or
 * draw function. Precedence: property, then attribute, then child.
 *
 * Importing this module registers the element. It is safe to import on a
 * server, where it does nothing.
 */

type Kind = 'number' | 'string' | 'boolean';

/** Options exposed as attributes (kebab-case) and properties (camelCase). */
const OPTIONS = {
  cols: 'number',
  rows: 'number',
  dotSize: 'number',
  roundness: 'number',
  glow: 'number',
  brightness: 'number',
  maxPixelRatio: 'number',
  offColor: 'string',
  panelColor: 'string',
  background: 'string',
  fit: 'string',
  smoothing: 'boolean',
  subpixels: 'boolean',
  autoPause: 'boolean',
  adaptive: 'boolean',
  priority: 'number',
} as const satisfies Partial<Record<keyof M8rixOptions, Kind>>;

type OptionName = keyof typeof OPTIONS;
const OPTION_NAMES = Object.keys(OPTIONS) as OptionName[];
const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const ATTRIBUTE_TO_OPTION = new Map(OPTION_NAMES.map((name) => [kebab(name), name]));

/** Elements that can be used as a source when nested inside the tag. */
const CHILD_SOURCES = 'svg, canvas, img, video';

const STYLE = `
:host { display: block; position: relative; }
:host([hidden]) { display: none; }
#display { width: 100%; height: 100%; }
/* The slotted source stays rendered (so its CSS animations run and it remains
   available to assistive technology) but is not visible. */
#source { position: absolute; inset: 0; overflow: hidden; opacity: 0; pointer-events: none; }
`;

// On a server there is no HTMLElement: fall back to an inert base class so
// that importing this module never throws.
const Base: typeof HTMLElement = globalThis.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export class M8rixElement extends Base {
  static get observedAttributes(): string[] {
    return [...ATTRIBUTE_TO_OPTION.keys(), 'source', 'live'];
  }

  /** The underlying matrix, for anything the element does not expose. */
  readonly matrix: M8rix;

  private sourceProp: M8rixSource | undefined; // set through the `source` property
  private applied: unknown = undefined;        // what is currently showing
  private appliedLive: unknown = undefined;
  private readonly childObserver: MutationObserver;
  private scheduled = false;
  private placing = false;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style><div id="display" part="display"></div><div id="source"><slot></slot></div>`;

    // `renderer` can only be chosen up front, so read it before anything else.
    // The display has no rendering context until the element is in a document:
    // a browser allows a page only so many, and an element is often made, or
    // kept, without being shown.
    const renderer = this.getAttribute('renderer');
    this.matrix = new M8rix(root.getElementById('display')!, {
      autoStart: false,
      suspended: true,
      renderer: renderer === 'webgl' || renderer === '2d' ? renderer : 'auto',
    });
    for (const type of ['ready', 'error', 'qualitychange'] as const) {
      this.matrix.on(type, (detail) => this.dispatchEvent(new CustomEvent(type, { detail })));
    }

    // Properties assigned before the element was defined are sitting on the
    // instance, hiding the accessors. Re-apply them through the accessors.
    for (const name of [...OPTION_NAMES, 'source', 'shouldRender', 'live'] as const) {
      if (Object.prototype.hasOwnProperty.call(this, name)) {
        const value = (this as Record<string, unknown>)[name];
        delete (this as Record<string, unknown>)[name];
        (this as Record<string, unknown>)[name] = value;
      }
    }

    this.childObserver = new MutationObserver(() => this.scheduleSource());
  }

  connectedCallback(): void {
    this.childObserver.observe(this, { childList: true });
    this.schedulePlace(); // before the source, which is drawn as soon as it is ready
    this.scheduleSource();
    this.matrix.start();
  }

  disconnectedCallback(): void {
    this.childObserver.disconnect();
    this.matrix.stop();
    this.schedulePlace();
  }

  attributeChangedCallback(attribute: string, _old: string | null, value: string | null): void {
    const name = ATTRIBUTE_TO_OPTION.get(attribute);
    if (!name) {
      this.scheduleSource(); // `source` or `live`
      return;
    }
    const kind: Kind = OPTIONS[name];
    const matrix = this.matrix as unknown as Record<string, unknown>;
    if (value === null) matrix[name] = M8rix.defaults[name];
    else if (kind === 'number') matrix[name] = Number(value);
    else if (kind === 'boolean') matrix[name] = value !== 'false';
    else matrix[name] = value;
  }

  /**
   * What to display. Setting it overrides the `source` attribute and any
   * child; set it to `undefined` to go back to them.
   */
  get source(): M8rixSource | undefined {
    return this.sourceProp;
  }
  set source(value: M8rixSource | undefined) {
    this.sourceProp = value;
    this.scheduleSource();
  }

  /** SVG capture mode: `'auto'` (default), `true` or `false`. */
  get live(): boolean | 'auto' {
    const value = this.getAttribute('live');
    return value === null || value === 'auto' ? 'auto' : value !== 'false';
  }
  set live(value: boolean | 'auto') {
    this.setAttribute('live', String(value));
  }

  /** See `M8rixOptions.shouldRender`. */
  get shouldRender(): M8rixOptions['shouldRender'] {
    return this.matrix.shouldRender;
  }
  set shouldRender(value: M8rixOptions['shouldRender']) {
    this.matrix.shouldRender = value;
  }

  /** Force a re-capture of an SVG source and a repaint. */
  invalidate(): void {
    this.matrix.invalidate();
  }

  // An element that is moved is taken out of the document and put straight
  // back, and one that is swapped for another is put in and taken straight
  // out. So see where it has ended up, after the current task, before its
  // display gets a rendering context or gives its own up.
  private schedulePlace(): void {
    if (this.placing) return;
    this.placing = true;
    queueMicrotask(() => {
      this.placing = false;
      this.matrix.suspended = !this.isConnected;
    });
  }

  // Several things can change at once (attributes, children, upgrade), so
  // resolve the source once, after the current task.
  private scheduleSource(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.isConnected) this.applySource();
    });
  }

  private applySource(): void {
    const live = this.live;
    let resolved: M8rixSource;
    try {
      resolved = this.resolveSource();
    } catch (error) {
      this.dispatchEvent(new CustomEvent('error', { detail: { error } }));
      return;
    }
    if (resolved === this.applied && live === this.appliedLive) return;
    this.applied = resolved;
    this.appliedLive = live;
    // Failures are reported through the `error` event.
    this.matrix.setSource(resolved, { live }).catch(() => {});
  }

  private resolveSource(): M8rixSource {
    if (this.sourceProp !== undefined) return this.sourceProp;

    const attribute = this.getAttribute('source')?.trim();
    if (attribute) {
      if (attribute.startsWith('<')) return attribute; // SVG markup
      const root = this.getRootNode() as Document | ShadowRoot;
      let match: Element | null = null;
      try {
        match = root.querySelector(attribute) ?? this.ownerDocument.querySelector(attribute);
      } catch {
        // Not a valid selector (for example "/logo.svg"): it is a URL.
      }
      if (match) return match as unknown as M8rixSource;
      if (/^[#.[]/.test(attribute)) {
        if (this.ownerDocument.readyState === 'loading') {
          // The element it points at may simply not have been parsed yet.
          this.ownerDocument.addEventListener('DOMContentLoaded', () => this.scheduleSource(), { once: true });
          return null;
        }
        throw new Error(`m8rix: no element matches source="${attribute}"`);
      }
      return attribute;
    }

    return this.querySelector<HTMLElement>(`:scope > :is(${CHILD_SOURCES})`) as M8rixSource;
  }
}

/** Option properties, defined on the prototype below. */
export interface M8rixElement extends Pick<M8rixOptions, OptionName> {}

/** The events `<m8-rix>` dispatches, as `CustomEvent`s carrying these details. */
export type M8rixElementEvent<T extends keyof M8rixEventMap> = CustomEvent<M8rixEventMap[T]>;

for (const name of OPTION_NAMES) {
  Object.defineProperty(M8rixElement.prototype, name, {
    configurable: true,
    enumerable: true,
    get(this: M8rixElement) {
      return this.matrix[name];
    },
    set(this: M8rixElement, value: unknown) {
      (this.matrix as unknown as Record<string, unknown>)[name] = value;
    },
  });
}

declare global {
  interface HTMLElementTagNameMap {
    'm8-rix': M8rixElement;
  }
}

if (globalThis.customElements && !customElements.get('m8-rix')) {
  customElements.define('m8-rix', M8rixElement);
}
