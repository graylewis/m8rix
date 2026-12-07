import type { Frame, Renderer, RGB } from './types.js';

/**
 * Canvas 2D fallback for machines without WebGL.
 *
 * Drawing thousands of individual dots per frame is too slow, so the frame is
 * composed from a handful of full-canvas operations whose cost does not depend
 * on the number of LEDs:
 *
 *   1. base  — a repeating tile of unlit LEDs on the board
 *   2. lit   — the LED grid scaled up without smoothing (one flat block per
 *              LED), cut down to LED shapes by a repeating alpha-mask tile
 *   3. add the lit layer onto the base
 *   4. halo  — the LED grid scaled up *with* smoothing, added on top
 */

interface Tiles {
  key: string;
  size: number;
  base: CanvasPattern;
  mask: CanvasPattern;
  /** Opaque red/green/blue bars on black, multiplied into the lit layer. */
  rgb: CanvasPattern | null;
}

/** Most additive passes per layer: the cost of a frame must not follow `brightness` or `glow` without limit. */
const MAX_GAIN = 16;

const css = ([r, g, b]: RGB, gain = 1) =>
  `rgb(${Math.round(Math.min(1, r * gain) * 255)},${Math.round(Math.min(1, g * gain) * 255)},${Math.round(Math.min(1, b * gain) * 255)})`;

function roundedRect(ctx: CanvasRenderingContext2D, cx: number, cy: number, hw: number, hh: number, corner: number): void {
  const x = cx - hw;
  const y = cy - hh;
  const w = hw * 2;
  const h = hh * 2;
  const r = Math.max(0, Math.min(corner, hw, hh));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function createCanvas2DRenderer(canvas: HTMLCanvasElement): Renderer | null {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  const out = ctx;

  const layer = document.createElement('canvas');
  const lit = layer.getContext('2d')!;
  let tiles: Tiles | null = null;

  function makeTile(size: number, paint: (t: CanvasRenderingContext2D) => void): CanvasPattern {
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    paint(tile.getContext('2d')!);
    return out.createPattern(tile, 'repeat')!;
  }

  function tilesFor(frame: Frame, pitch: number): Tiles {
    const size = Math.max(4, Math.min(96, Math.round(pitch)));
    const key = [size, frame.dotSize, frame.roundness, frame.subpixels, frame.offColor, frame.panelColor].join('|');
    if (tiles?.key === key) return tiles;

    const c = size / 2;
    const r = (frame.dotSize * size) / 2;
    const third = (frame.dotSize * size) / 3;
    // The emitting shapes of one LED: a single dot, or three sub-pixel bars.
    const shapes = frame.subpixels
      ? [0, 1, 2].map((i) => ({ cx: c - r + third * (i + 0.5), hw: third * 0.39, hh: r, channel: i }))
      : [{ cx: c, hw: r, hh: r, channel: -1 }];
    const trace = (t: CanvasRenderingContext2D, s: (typeof shapes)[number]) =>
      roundedRect(t, s.cx, c, s.hw, s.hh, s.hw * frame.roundness);

    const base = makeTile(size, (t) => {
      t.fillStyle = css(frame.panelColor);
      t.fillRect(0, 0, size, size);
      for (const s of shapes) {
        const tint: RGB = s.channel < 0
          ? frame.offColor
          : (frame.offColor.map((v, i) => v * (i === s.channel ? 1.3 : 0.7)) as unknown as RGB);
        t.fillStyle = css(tint);
        trace(t, s);
        t.fill();
      }
    });

    const mask = makeTile(size, (t) => {
      for (const s of shapes) {
        // Brighter in the middle of the lens than at its rim.
        const lens = t.createRadialGradient(s.cx, c, 0, s.cx, c, Math.max(s.hw, 1e-3) * (frame.subpixels ? 2.5 : 1));
        lens.addColorStop(0, '#fff');
        lens.addColorStop(1, 'rgba(255,255,255,0.74)');
        t.fillStyle = lens;
        trace(t, s);
        t.fill();
      }
    });

    const rgb = frame.subpixels
      ? makeTile(size, (t) => {
          t.fillStyle = '#000';
          t.fillRect(0, 0, size, size);
          const colors = ['#f00', '#0f0', '#00f'];
          for (const s of shapes) {
            // Slightly oversized: the mask tile supplies the real edge.
            t.fillStyle = colors[s.channel]!;
            t.fillRect(s.cx - third / 2, 0, third, size);
          }
        })
      : null;

    return (tiles = { key, size, base, mask, rgb });
  }

  return {
    name: '2d',

    draw(frame: Frame): void {
      const { width: W, height: H } = canvas;
      const { cols, rows, grid } = frame;
      const pitch = Math.min(W / cols, H / rows);
      const gw = cols * pitch;
      const gh = rows * pitch;
      const ox = (W - gw) / 2;
      const oy = (H - gh) / 2;
      const t = tilesFor(frame, pitch);
      const k = pitch / t.size; // tile space -> canvas pixels
      const fillTiles = (c: CanvasRenderingContext2D, pattern: CanvasPattern) => {
        c.setTransform(k, 0, 0, k, ox, oy);
        c.fillStyle = pattern;
        c.fillRect(0, 0, cols * t.size, rows * t.size);
        c.setTransform(1, 0, 0, 1, 0, 0);
      };
      // Draw the grid `gain` times over: additive passes scale premultiplied colour.
      const drawGrid = (c: CanvasRenderingContext2D, gain: number, first: GlobalCompositeOperation) => {
        c.globalCompositeOperation = first;
        for (let left = Math.min(gain, MAX_GAIN); left > 0.004; left -= 1) {
          c.globalAlpha = Math.min(1, left);
          c.drawImage(grid, ox, oy, gw, gh);
          c.globalCompositeOperation = 'lighter';
        }
        c.globalAlpha = 1;
      };

      // 1. Unlit LEDs on the board.
      out.setTransform(1, 0, 0, 1, 0, 0);
      out.globalCompositeOperation = 'source-over';
      out.globalAlpha = 1;
      out.imageSmoothingEnabled = true;
      out.clearRect(0, 0, W, H);
      fillTiles(out, t.base);

      // 2. Lit LEDs on their own layer.
      if (layer.width !== W || layer.height !== H) {
        layer.width = W;
        layer.height = H;
      }
      lit.setTransform(1, 0, 0, 1, 0, 0);
      lit.globalCompositeOperation = 'source-over';
      lit.clearRect(0, 0, W, H);
      lit.imageSmoothingEnabled = false;
      drawGrid(lit, frame.brightness, 'source-over');
      lit.imageSmoothingEnabled = true;
      if (t.rgb) {
        // Flatten onto black so that multiply sees opaque colour, then keep one
        // channel per bar.
        lit.globalCompositeOperation = 'destination-over';
        lit.fillStyle = '#000';
        lit.fillRect(ox, oy, gw, gh);
        lit.globalCompositeOperation = 'multiply';
        fillTiles(lit, t.rgb);
      }
      lit.globalCompositeOperation = 'destination-in';
      fillTiles(lit, t.mask);

      // 3. Add the lit layer to the base.
      out.globalCompositeOperation = 'lighter';
      out.drawImage(layer, 0, 0);

      // 4. Halo.
      if (frame.halo > 0 && frame.glow > 0) {
        drawGrid(out, frame.glow * frame.brightness * (frame.subpixels ? 1.4 : 1), 'lighter');
      }
      out.globalCompositeOperation = 'source-over';
    },

    dispose(): void {
      tiles = null;
      layer.width = layer.height = 0;
    },
  };
}
