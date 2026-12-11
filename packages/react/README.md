# @graylewis/m8rix-react

React component for [m8rix](https://github.com/graylewis/m8rix), a simulated
LED matrix display. Give it any canvas, SVG, image or video and it renders it
as a grid of glowing LEDs.

```sh
npm install @graylewis/m8rix-react
```

```jsx
import { M8rix } from '@graylewis/m8rix-react';

export function Logo() {
  return (
    <M8rix cols={96} rows={64} glow={0.6}>
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#ffb000" /></svg>
    </M8rix>
  );
}
```

## Source

The first child element (`<svg>`, `<canvas>`, `<img>` or `<video>`) is
displayed. Or pass a `source` prop: an element, a ref to one, a URL, SVG
markup, or a draw function.

```jsx
// A canvas you are drawing to elsewhere
<M8rix source={canvasRef} />

// A file
<M8rix source="/logo.svg" />

// Draw directly: one canvas pixel per LED, time in seconds
<M8rix
  source={(ctx, t) => {
    ctx.fillStyle = '#ffb000';
    ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);
  }}
/>
```

Passing a new inline function on every render is fine: the display keeps
running and simply calls the latest one.

## Props

All [m8rix options](https://github.com/graylewis/m8rix#options) are props
(`cols`, `rows`, `dotSize`, `roundness`, `glow`, `brightness`, `subpixels`,
`offColor`, `panelColor`, `background`, `fit`, `smoothing`, `maxPixelRatio`,
`autoPause`, `adaptive`, `priority`), plus:

| Prop | |
| --- | --- |
| `source` | What to display, if not the child element. |
| `live` | SVG capture mode: `'auto'` (default), `true` or `false`. |
| `shouldRender` | `(matrix) => boolean`; return `false` to skip a frame. |
| `renderer` | `'auto'`, `'webgl'` or `'2d'`. Read once, on mount. |
| `onReady`, `onError`, `onQualityChange` | Event callbacks. |
| `className`, `style` | Applied to the wrapper element. |
| `ref` | The underlying `M8rix` instance. |

## Server rendering

Works with React 18 and 19. On the server the component renders its children
inside a correctly proportioned box, so there is content before JavaScript
loads and no layout shift; the display takes over in the browser. The module
is marked `'use client'`, so it can be imported from a Server Component.

## Licence

MIT
