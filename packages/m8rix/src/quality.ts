/**
 * Adaptive quality: watches the interval between rendered frames and steps the
 * rendering cost down when frames are being dropped, and back up when there is
 * headroom. It has no DOM dependencies so it can be tested with plain numbers.
 */

export interface QualityLevel {
  /** Multiplier on the device pixel ratio. */
  scale: number;
  /** Halo reach in LEDs: 2 = 5x5 neighbourhood, 1 = 3x3, 0 = no halo. */
  halo: 0 | 1 | 2;
}

/** Level 0 is full quality. Pixel density goes first, then the halo. */
export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { scale: 1, halo: 2 },
  { scale: 0.75, halo: 2 },
  { scale: 0.5, halo: 2 },
  { scale: 0.5, halo: 1 },
  { scale: 0.5, halo: 0 },
];

const TARGET_INTERVAL = 1000 / 60; // never demand more than 60 fps
const WINDOW_MS = 750;             // frame intervals are judged in windows this long
const SLOW = 1.4;                  // a window this many times over budget is "slow"
const CALM = 1.15;                 // a window within this factor of budget is "calm"
const GAP_MS = 250;                // longer intervals are pauses, not slow frames
const RAISE_AFTER = 5;             // calm windows before trying a better level
const RAISE_AFTER_MAX = 400;          // ...backing off to one attempt every five minutes

export class QualityGovernor {
  /** Index into QUALITY_LEVELS. */
  level = 0;

  /**
   * The frame interval we expect to be able to hit. Starts at 60 fps and is
   * relaxed when lowering quality turns out not to help — which means the
   * limit is somewhere else (a 30 fps power-saving cap, a busy page).
   */
  private budget = TARGET_INTERVAL;
  private sum = 0;
  private count = 0;
  private settling = false;
  private trial: { kind: 'down' | 'up'; before: number } | null = null;
  private slowWindows = 0;
  private calmWindows = 0;
  private raiseAfter = RAISE_AFTER;

  /** Feed the interval since the previous rendered frame. Returns true if `level` changed. */
  sample(interval: number): boolean {
    if (!(interval > 0) || interval > GAP_MS) {
      this.sum = 0;
      this.count = 0;
      return false;
    }
    this.sum += interval;
    this.count++;
    if (this.sum < WINDOW_MS || this.count < 3) return false;

    const mean = this.sum / this.count;
    this.sum = 0;
    this.count = 0;
    if (this.settling) {
      // The first window after a change includes the resize hiccup: ignore it.
      this.settling = false;
      return false;
    }
    return this.judge(mean);
  }

  /** Forget everything and return to full quality. */
  reset(): void {
    this.level = 0;
    this.budget = TARGET_INTERVAL;
    this.trial = null;
    this.interrupt();
    this.raiseAfter = RAISE_AFTER;
  }

  /** Discard the window in progress, e.g. after the display was paused. */
  interrupt(): void {
    this.sum = 0;
    this.count = 0;
    this.slowWindows = 0;
    this.calmWindows = 0;
  }

  private judge(mean: number): boolean {
    const trial = this.trial;
    this.trial = null;

    if (trial?.kind === 'down') {
      if (mean < trial.before * 0.9) return false; // it helped: keep the lower level
      // No improvement, so we are not the bottleneck. Undo, and stop chasing it.
      this.budget = Math.max(this.budget, mean);
      return this.move(-1);
    }

    if (trial?.kind === 'up') {
      if (mean <= this.budget * SLOW) return false; // the better level holds
      this.raiseAfter = Math.min(this.raiseAfter * 2, RAISE_AFTER_MAX);
      return this.move(+1);
    }

    // A relaxed budget tightens again if frames speed back up.
    if (mean < this.budget * 0.8) this.budget = Math.max(TARGET_INTERVAL, mean);

    if (mean > this.budget * SLOW) {
      this.calmWindows = 0;
      if (++this.slowWindows >= 2 && this.level < QUALITY_LEVELS.length - 1) {
        this.trial = { kind: 'down', before: mean };
        return this.move(+1);
      }
      return false;
    }
    this.slowWindows = 0;

    if (mean <= this.budget * CALM) {
      if (++this.calmWindows >= this.raiseAfter && this.level > 0) {
        this.trial = { kind: 'up', before: mean };
        return this.move(-1);
      }
    } else {
      this.calmWindows = 0;
    }
    return false;
  }

  private move(delta: number): boolean {
    this.level += delta;
    this.settling = true;
    this.slowWindows = 0;
    this.calmWindows = 0;
    return true;
  }
}
