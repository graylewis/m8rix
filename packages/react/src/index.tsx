import {
  M8rix as Core,
  type M8rixEventMap,
  type M8rixOptions,
  type M8rixPainter,
  type M8rixSource,
} from '@graylewis/m8rix';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';

export type {
  M8rixEventMap,
  M8rixFit,
  M8rixOptions,
  M8rixPainter,
  M8rixRenderer,
  M8rixSource,
} from '@graylewis/m8rix';

/** Options that can change after mount; each is a prop. */
const LIVE_OPTIONS = [
  'cols', 'rows', 'dotSize', 'roundness', 'glow', 'brightness', 'offColor', 'panelColor',
  'background', 'fit', 'smoothing', 'subpixels', 'maxPixelRatio', 'autoPause', 'adaptive', 'priority',
] as const;
type LiveOption = (typeof LIVE_OPTIONS)[number];

export interface M8rixProps extends Partial<Pick<M8rixOptions, LiveOption>> {
  /**
   * What to display: a canvas, SVG, image or video element (or a ref to one),
   * a URL, SVG markup, or a draw function. When omitted, the first element
   * among `children` is used.
   */
  source?: M8rixSource | RefObject<Element | null>;
  /** SVG capture mode; see `M8rixSourceOptions.live`. Default `'auto'`. */
  live?: boolean | 'auto';
  /** Return false to skip drawing a frame. */
  shouldRender?: (matrix: Core) => boolean;
  /** Backend preference. Read once, when the component mounts. */
  renderer?: M8rixOptions['renderer'];
  /** The source element, e.g. an inline `<svg>`. Rendered but not visible. */
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  onReady?: (detail: M8rixEventMap['ready']) => void;
  onError?: (detail: M8rixEventMap['error']) => void;
  onQualityChange?: (detail: M8rixEventMap['qualitychange']) => void;
}

// Effects that touch the DOM should run before paint, but useLayoutEffect
// warns during server rendering in React 18.
const useIsomorphicLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

const HIDDEN_SOURCE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
  opacity: 0,
  pointerEvents: 'none',
};

const isRef = (value: unknown): value is RefObject<Element | null> =>
  typeof value === 'object' && value !== null && 'current' in value && !('nodeType' in value);

/**
 * A simulated LED matrix display.
 *
 * ```tsx
 * <M8rix cols={96} rows={64} glow={0.6}>
 *   <svg viewBox="0 0 24 24">…</svg>
 * </M8rix>
 * ```
 *
 * The ref gives access to the underlying `M8rix` instance (null until mounted).
 * On the server it renders its children inside a correctly proportioned box;
 * the display takes over in the browser.
 */
export const M8rix = forwardRef<Core | null, M8rixProps>(function M8rix(props, ref) {
  const { source, live = 'auto', shouldRender, renderer, children, className, style, onReady, onError, onQualityChange } = props;

  const displayRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [matrix, setMatrix] = useState<Core | null>(null);

  // The latest callbacks and draw function, readable from stable wrappers so
  // that passing inline arrow functions does not restart anything.
  const latest = useRef({ source, shouldRender, onReady, onError, onQualityChange });
  latest.current = { source, shouldRender, onReady, onError, onQualityChange };

  useImperativeHandle<Core | null, Core | null>(ref, () => matrix, [matrix]);

  // Create the display on mount, destroy it on unmount.
  useIsomorphicLayoutEffect(() => {
    const instance = new Core(displayRef.current!, { ...definedOptions(props), ...(renderer ? { renderer } : null) });
    instance.on('ready', (detail) => latest.current.onReady?.(detail));
    instance.on('error', (detail) => latest.current.onError?.(detail));
    instance.on('qualitychange', (detail) => latest.current.onQualityChange?.(detail));
    setMatrix(instance);
    return () => {
      instance.destroy();
      setMatrix(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep options in step with props. Assigning an unchanged value is free:
  // the display only redraws when something differs.
  useIsomorphicLayoutEffect(() => {
    if (!matrix) return;
    Object.assign(matrix, { ...pick(Core.defaults), ...definedOptions(props) });
    matrix.shouldRender = shouldRender ? (m) => latest.current.shouldRender?.(m) ?? true : null;
  });

  // Resolve the source after every render (children may have changed) and
  // hand it over only when it actually differs.
  const applied = useRef<{ source: unknown; live: unknown; matrix: Core | null }>({ source: undefined, live: undefined, matrix: null });
  const painter = useRef<M8rixPainter>((ctx, time) => {
    const draw = latest.current.source;
    if (typeof draw === 'function') draw(ctx, time);
  });
  useIsomorphicLayoutEffect(() => {
    if (!matrix) return;
    let resolved: M8rixSource;
    if (typeof source === 'function') resolved = painter.current; // stable across renders
    else if (isRef(source)) resolved = source.current as M8rixSource;
    else if (source !== undefined) resolved = source;
    else resolved = (slotRef.current?.firstElementChild ?? null) as M8rixSource;

    const last = applied.current;
    if (last.matrix === matrix && last.source === resolved && last.live === live) return;
    applied.current = { source: resolved, live, matrix };
    matrix.setSource(resolved, { live }).catch(() => {}); // reported through onError
  });

  const cols = props.cols ?? Core.defaults.cols;
  const rows = props.rows ?? Core.defaults.rows;
  return (
    <div className={className} style={{ position: 'relative', ...style }} data-m8rix="">
      {/* Before the display exists (server render, first paint) this box holds its place. */}
      <div ref={displayRef} style={matrix ? { height: '100%' } : { aspectRatio: `${cols} / ${rows}` }} />
      {children != null && (
        <div ref={slotRef} style={matrix ? HIDDEN_SOURCE : { position: 'absolute', inset: 0 }}>
          {children}
        </div>
      )}
    </div>
  );
});

function pick(options: Readonly<M8rixOptions>): Pick<M8rixOptions, LiveOption> {
  const out: Record<string, unknown> = {};
  for (const name of LIVE_OPTIONS) out[name] = options[name];
  return out as Pick<M8rixOptions, LiveOption>;
}

/** The option props that were actually passed (undefined means "use the default"). */
function definedOptions(props: M8rixProps): Partial<Pick<M8rixOptions, LiveOption>> {
  const out: Record<string, unknown> = {};
  for (const name of LIVE_OPTIONS) if (props[name] !== undefined) out[name] = props[name];
  return out;
}
