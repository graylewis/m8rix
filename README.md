# m8rix

A simulated LED matrix display for the web. Give it any canvas, SVG, image or
video and it renders it as a grid of glowing LEDs.

- **Any source.** A live `<canvas>`, an inline or remote SVG (with its CSS
  styles and animations), an image, a video, or a function that draws straight
  onto the LED grid.
- **Runs anywhere.** WebGL with an automatic Canvas 2D fallback. It pauses when
  off-screen and lowers its own rendering cost when a machine cannot keep up.
- **Use it your way.** A `<m8-rix>` HTML element, a plain JavaScript class, or a
  React component. No dependencies.

**[Try the playground →](https://graylewis.github.io/m8rix/)**

## Quick start

### Script tag

No build step. The script registers the `<m8-rix>` element.

```html
<script src="https://cdn.jsdelivr.net/npm/@graylewis/m8rix"></script>

<m8-rix cols="96" rows="64">
  <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#ffb000" /></svg>
</m8-rix>
```

### npm

```sh
npm install @graylewis/m8rix
```

```js
import { M8rix } from '@graylewis/m8rix';

const matrix = new M8rix(document.querySelector('#display'), { cols: 96, rows: 64 });
matrix.setSource(document.querySelector('canvas'));
```

To use the element with a bundler, import it once for its side effect:

```js
import '@graylewis/m8rix/element';
```

### React

```sh
npm install @graylewis/m8rix-react
```

```jsx
import { M8rix } from '@graylewis/m8rix-react';

<M8rix cols={96} rows={64} glow={0.6}>
  <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#ffb000" /></svg>
</M8rix>
```

## Sources

| Source | Behaviour |
| --- | --- |
| `<canvas>`, `OffscreenCanvas`, `<video>` | Read every frame, so whatever it shows appears on the matrix. |
| `<svg>` element | Captured with the styles it gets from the page. Re-captured when its DOM changes, and every frame while it has running CSS animations or transitions. |
| `<img>`, `ImageBitmap` | Drawn once. |
| URL string | Loaded as an SVG or an image. |
| SVG markup string | Anything starting with `<`. |
| Function `(ctx, time) => void` | Draws directly onto the grid: one canvas pixel is one LED, `time` is in seconds. Best for crisp text and pixel-exact graphics. |

Transparent areas of a source leave those LEDs off.

With the class, call `matrix.setSource(source)`. It returns a promise that
resolves when the source has loaded and its first frame is drawn.

With the element, the source is, in order of precedence:

1. the `source` **property**: `element.source = canvas` (anything from the table above);
2. the `source` **attribute**: a CSS selector (`source="#game"`), a URL
   (`source="/logo.svg"`) or SVG markup;
3. the first `<svg>`, `<canvas>`, `<img>` or `<video>` **child**. It stays in
   the page for assistive technology but is not visible.

The React component takes a `source` prop (any source, or a ref to an element)
and otherwise uses its first child element.

### SVG capture

Browsers cannot draw a live `<svg>` element onto a canvas, so m8rix captures it
as an image. `live` controls how often:

| `live` | Captures |
| --- | --- |
| `'auto'` (default) | Every frame while the SVG has running CSS animations or transitions; otherwise only when its DOM changes. |
| `true` | Every frame. |
| `false` | Only when its DOM changes, or when you call `invalidate()`. |

```js
matrix.setSource(svg, { live: false });
```

```html
<m8-rix live="false">…</m8-rix>
```

## Options

Every option is a constructor option and a live property on the class
(`matrix.glow = 1`), an attribute and property on the element
(`glow="1"`, `element.glow = 1`), and a prop on the React component.

| Option | Attribute | Default | |
| --- | --- | --- | --- |
| `cols` | `cols` | `96` | LEDs across. |
| `rows` | `rows` | `64` | LEDs down. |
| `dotSize` | `dot-size` | `0.72` | LED diameter as a fraction of the LED spacing, 0–1. |
| `roundness` | `roundness` | `1` | `0` for square LEDs, `1` for round. |
| `glow` | `glow` | `0.5` | Strength of the halo around lit LEDs. |
| `brightness` | `brightness` | `1.15` | Brightness multiplier. |
| `subpixels` | `subpixels` | `false` | Draw each LED as separate red, green and blue elements. |
| `offColor` | `off-color` | `#17171b` | Colour of an unlit LED. |
| `panelColor` | `panel-color` | `#050506` | Colour of the board between LEDs. |
| `background` | `background` | `null` | Colour painted behind the source. `null` leaves those LEDs off. |
| `fit` | `fit` | `contain` | `contain`, `cover` or `fill`, when the source and grid differ in shape. |
| `smoothing` | `smoothing` | `true` | `false` samples without filtering, for pixel-art sources. |
| `maxPixelRatio` | `max-pixel-ratio` | `2` | Upper limit on the device pixel ratio used. |
| `autoPause` | `auto-pause` | `true` | Stop drawing while off-screen or in a hidden tab. |
| `adaptive` | `adaptive` | `true` | Lower the rendering quality when frames are being dropped. |
| `priority` | `priority` | `0` | Which displays draw with WebGL when a page has too many for all of them to: the highest. See [Performance](#performance). |
| `suspended` | (class only) | `false` | Hold no rendering context and draw nothing. `<m8-rix>` sets it while it is out of the document. |
| `shouldRender` | (property only) | `null` | Function called before each frame; return `false` to skip it. |
| `renderer` | `renderer` | `auto` | `auto`, `webgl` or `2d`. Read once, at creation. |
| `autoStart` | (class only) | `true` | Start drawing immediately. Read once, at creation. |

Boolean attributes are on when present and off when set to `"false"`:
`<m8-rix subpixels auto-pause="false">`.

## Sizing

The display fills the width of its container at the grid's aspect ratio, so a
96 × 64 matrix is always 3:2. Size it with CSS on the element or its container:

```css
m8-rix { width: 480px; }
```

If you give it an explicit height that does not match, the grid is centred with
square LEDs rather than stretched.

## Performance

m8rix is designed to be left running on a page without thinking about it.

- **Fallback.** If WebGL is unavailable, or the context is lost and does not
  come back, it renders with Canvas 2D instead. `matrix.activeRenderer` tells
  you which is in use.
- **Any number of displays.** A browser allows a page only so many WebGL
  contexts (16 in most, 8 in Chrome on Android) and takes the oldest away when
  one more is made. So the displays on a page share them out: no more than
  `M8rix.maxContexts` draw with WebGL at once, the ones with the highest
  `priority`, and the rest draw with Canvas 2D until a context comes free. A
  display that is destroyed or `suspended` leaves its context to the next one
  that needs it, and `<m8-rix>` holds one only while it is in the document, so
  displays can come and go for as long as a page lives.
- **Auto-pause.** It stops drawing while scrolled out of view or in a hidden
  tab. Turn this off with `autoPause: false`.
- **Static sources cost nothing.** An image or a still SVG is drawn once and
  only redrawn when an option changes.
- **Adaptive quality.** While animating, it watches for dropped frames. If it
  cannot hold a smooth frame rate it lowers the pixel density, then simplifies
  the glow, and steps back up when there is headroom. It never demands more
  than 60 frames per second, and leaves quality alone when lowering it would
  not help (for example under a browser's 30 fps power-saving cap). Turn this
  off with `adaptive: false`; listen for `qualitychange` to observe it.
- **Your own rule.** `shouldRender` is called before every frame. Return
  `false` to skip it.

```js
// Hold the current frame for visitors who prefer reduced motion.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
matrix.shouldRender = () => !reduced.matches;
```

m8rix mirrors whatever its source shows, so it does not change behaviour for
"reduce motion" by itself: whoever animates the source decides.

## API

### `new M8rix(target, options?)`

`target` is a container element (a canvas is created inside it) or an existing
`<canvas>`. Give a canvas of your own a size in CSS and the display renders at
the screen's pixel density; without one it is drawn at the canvas's own `width`
and `height`.

| Member | |
| --- | --- |
| `setSource(source, { live }?)` | Choose what to display. Returns a promise. |
| `invalidate()` | Re-capture an SVG source and repaint. |
| `start()` / `stop()` | Start or stop the frame loop. The last frame stays on screen. |
| `render()` | Draw one frame now. |
| `destroy()` | Stop and release everything; removes a canvas it created. |
| `on(type, listener)` | Listen for an event. Returns a function that removes the listener. |
| `canvas` | The canvas being drawn on. |
| `pixels` | A `cols` × `rows` canvas holding the current LED colours. |
| `activeRenderer` | `'webgl'`, `'2d'` or `null`. |
| `quality` | Adaptive quality level; `0` is full quality. |
| `M8rix.defaults` | The default options. |
| `M8rix.maxContexts` | How many WebGL contexts the displays on a page may have between them. One fewer than the browser allows by default (15, or 7 in Chrome on Android); lower it if more than one other thing on the page draws with WebGL. |

### Events

| Event | Detail | |
| --- | --- | --- |
| `ready` | `{ source }` | A source has loaded and is on screen. |
| `error` | `{ error }` | A source failed to load or draw, or no renderer is available. |
| `qualitychange` | `{ quality, pixelRatio }` | Adaptive quality stepped up or down. |

```js
matrix.on('error', ({ error }) => console.warn(error.message));
```

The element dispatches the same events as `CustomEvent`s
(`element.addEventListener('ready', (e) => e.detail.source)`), and the React
component takes `onReady`, `onError` and `onQualityChange`.

### `<m8-rix>`

Attributes and properties as in [Options](#options), plus `source`, `live`,
`shouldRender`, `invalidate()`, and `matrix` (the underlying `M8rix` instance).
The display inside the shadow root is exposed as `::part(display)`.

### `<M8rix>` (React)

Props as in [Options](#options), plus `source`, `live`, `shouldRender`,
`renderer`, `className`, `style` and the event callbacks. A ref gives you the
underlying `M8rix` instance. Works with React 18 and 19, and can be rendered on
the server: it outputs its children in a correctly proportioned box and the
display takes over in the browser.

## Recipes

### Text

Draw it with a function source. One canvas pixel is one LED, so small type
stays sharp:

```js
matrix.setSource((ctx, t) => {
  ctx.fillStyle = '#ffb000';
  ctx.font = '700 20px monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText('HELLO', ctx.canvas.width - ((t * 30) % 220), ctx.canvas.height / 2);
});
```

### HTML content

Browsers offer no reliable way to draw live HTML into a canvas, so an HTML
element is not a supported source. Put the content in an SVG, or draw it with a
function source.

### Images from another site

An image or SVG loaded from a different origin must be served with CORS
headers (`Access-Control-Allow-Origin`), otherwise the browser refuses to let
it be read and m8rix reports an `error`.

## Limitations

- An SVG is captured as a standalone image, so things it loads from outside
  itself are not available: web fonts, linked images and `<use>` references to
  other files. Text falls back to a system font.
- SMIL animations (`<animate>`) are not captured. Use CSS animations.
- `<foreignObject>` content is not supported.
- Browsers allow about 16 WebGL contexts on a page. With more displays on
  screen than `M8rix.maxContexts`, the ones with the lowest `priority` draw
  with Canvas 2D, and among equals the ones that came last.
- A display on a canvas you supply keeps the renderer it starts with, and its
  context stays with that canvas: a canvas can only ever have the one kind.

## Browser support

Chrome, Edge, Firefox and Safari (desktop and iOS) from about 2021 onward. The
packages are ES2020 ES modules; `m8rix.min.js` is a classic script for
`<script src>`.

## Development

```sh
bun install
bun run dev          # playground with live reload
bun run test         # unit tests + browser tests in Chromium, Firefox and WebKit
bun run typecheck
```

The browser tests need Playwright's browsers once: `bunx playwright install`.

The repository is a Bun workspace:

- `packages/m8rix` is the core class and the `<m8-rix>` element
- `packages/react` is `@graylewis/m8rix-react`
- `playground` is the demo site

Changes that should be released need a changeset (`bun changeset`); see
[.changeset/README.md](.changeset/README.md).

## Licence

[MIT](LICENSE)
