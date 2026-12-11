/**
 * The WebGL contexts of a page, shared out between its displays.
 *
 * A browser gives a page only so many WebGL contexts (16 in most, 8 in Chrome
 * on Android), and when one more is asked for it takes the oldest away,
 * whichever display that belongs to. So the displays never have more than
 * `limit` between them, counting the spare ones that a display has finished
 * with and another will draw with (renderers/webgl.ts): the contexts go to
 * the displays with the highest `priority`, and the others draw with Canvas
 * 2D until one comes free.
 */

import { spareContexts, trimSpareContexts } from './renderers/webgl.js';

/** A display that would draw with WebGL if it may. */
export interface Claimant {
  /** The higher, the longer it keeps a context when there are too few. */
  readonly priority: number;
  /** It has a context now. */
  readonly holding: boolean;
  /**
   * Its context cannot go to another display: it has no other way to draw, or
   * no way to change how it draws.
   */
  readonly bound: boolean;
  /**
   * Draw with WebGL (true) or without it (false). Returns false if it was to
   * have a context and the browser gave it none.
   */
  assign(webgl: boolean): boolean;
}

/** In the order they joined. */
const claimants = new Set<Claimant>();
let limit: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let settling = false;

/**
 * One fewer than the browser allows, which leaves room for one other thing on
 * the page that draws with WebGL.
 */
function defaultLimit(): number {
  return /Android/i.test(globalThis.navigator?.userAgent ?? '') ? 7 : 15;
}

const held = (except?: Claimant) => [...claimants].filter((c) => c !== except && c.holding).length;

/** Decide who draws with WebGL, and tell every display whose way of drawing changes. */
function settle(): void {
  clearTimeout(timer);
  timer = undefined;
  if (settling) return schedule(); // a display joined while the others were being told
  settling = true;
  try {
    const all = [...claimants];
    const bound = all.filter((c) => c.bound);
    const free = all.filter((c) => !c.bound);
    // By priority; among equals the ones with a context keep it, and then the ones that came first.
    const ranked = free
      .map((claimant, order) => ({ claimant, order }))
      .sort((a, b) => b.claimant.priority - a.claimant.priority
        || Number(b.claimant.holding) - Number(a.claimant.holding)
        || a.order - b.order)
      .map((entry) => entry.claimant);
    const room = Math.max(0, contexts.limit - bound.length);

    // The ones that lose theirs first, so that there is one to give.
    for (const claimant of ranked.slice(room)) claimant.assign(false);
    let short = false;
    for (const claimant of [...bound, ...ranked.slice(0, room)]) {
      if (claimant.holding) continue;
      if (!short && claimant.assign(true)) continue;
      if (!short) {
        // The browser has fewer to give than was thought: no more than there are now.
        short = true;
        limit = held() + spareContexts();
      }
      if (!claimant.bound) claimant.assign(false);
    }
    // No more spare ones than the limit leaves room for.
    trimSpareContexts(contexts.limit - held());
  } finally {
    settling = false;
  }
}

/** Settle after the current task: several displays often come and go at once. */
function schedule(): void {
  timer ??= setTimeout(settle, 0);
}

export const contexts = {
  /** How many WebGL contexts the displays may have between them. */
  get limit(): number {
    return (limit ??= defaultLimit());
  },
  set limit(value: number) {
    const n = Math.floor(Number(value));
    limit = Number.isNaN(n) ? defaultLimit() : Math.max(0, n);
    schedule();
  },

  /** A display wants to draw: it is told at once which way. */
  join(claimant: Claimant): void {
    claimants.add(claimant);
    settle();
  },

  /** A display has stopped drawing, and whatever context it had is spare. */
  leave(claimant: Claimant): void {
    if (claimants.delete(claimant)) schedule();
  },

  /** Something about a display that decides its place has changed. */
  changed(claimant: Claimant): void {
    if (claimants.has(claimant)) schedule();
  },

  /**
   * The browser took a display's context and did not give it back, so it has
   * fewer to give than was thought: no more than the page has left.
   */
  lost(claimant: Claimant): void {
    limit = Math.min(contexts.limit, held(claimant) + spareContexts());
    schedule();
  },
};
