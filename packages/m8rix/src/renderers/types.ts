import type { M8rixRenderer } from '../types.js';

export type RGB = readonly [number, number, number];

/** Everything a renderer needs to draw one frame. */
export interface Frame {
  /** cols x rows canvas, one pixel per LED. */
  grid: HTMLCanvasElement;
  cols: number;
  rows: number;
  dotSize: number;
  roundness: number;
  glow: number;
  brightness: number;
  offColor: RGB;
  panelColor: RGB;
  subpixels: boolean;
  /** Halo reach in LEDs (0 disables it); lowered by adaptive quality. */
  halo: 0 | 1 | 2;
}

export interface Renderer {
  readonly name: M8rixRenderer;
  /** Draw a frame into the canvas at its current width and height. */
  draw(frame: Frame): void;
  /** Stop using the canvas. A renderer with a canvas of its own keeps it, for another display. */
  dispose(): void;
}

export interface WebGLHooks {
  /** The context was lost and has not come back. */
  onLost(): void;
  /** The context came back; the next frame must be redrawn. */
  onRestored(): void;
}
