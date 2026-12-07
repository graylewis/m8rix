import { describe, expect, test } from 'bun:test';
import { QUALITY_LEVELS, QualityGovernor } from './quality.js';

/** Feed `ms` worth of frames at a fixed interval; returns how often the level changed. */
function run(governor: QualityGovernor, interval: number | ((level: number) => number), ms: number): number {
  let changes = 0;
  for (let elapsed = 0; elapsed < ms; ) {
    const dt = typeof interval === 'function' ? interval(governor.level) : interval;
    if (governor.sample(dt)) changes++;
    elapsed += dt;
  }
  return changes;
}

describe('QualityGovernor', () => {
  test('stays at full quality at 60 fps', () => {
    const governor = new QualityGovernor();
    expect(run(governor, 16.7, 30_000)).toBe(0);
    expect(governor.level).toBe(0);
  });

  test('stays at full quality on a 120 Hz display', () => {
    const governor = new QualityGovernor();
    run(governor, 8.3, 30_000);
    expect(governor.level).toBe(0);
  });

  test('steps down while that keeps helping, and settles where frames are smooth', () => {
    const governor = new QualityGovernor();
    // A machine that needs level 2 or lower to hit 60 fps.
    const machine = (level: number) => (level >= 2 ? 16.7 : 40 - level * 8);
    run(governor, machine, 8_000); // before it first probes for a better level
    expect(governor.level).toBe(2);
  });

  test('bottoms out at the lowest level on a hopeless machine', () => {
    const governor = new QualityGovernor();
    run(governor, (level) => 120 - level * 15, 30_000);
    expect(governor.level).toBe(QUALITY_LEVELS.length - 1);
  });

  test('does not degrade when lowering quality makes no difference', () => {
    // A 30 fps cap (power saving, a busy page): quality is not the bottleneck.
    const governor = new QualityGovernor();
    const changes = run(governor, 33.3, 30_000);
    expect(governor.level).toBe(0);
    expect(changes).toBe(2); // one trial step down, one step back
  });

  test('recovers when the machine speeds up, backing off if it cannot hold', () => {
    const governor = new QualityGovernor();
    let fast = false;
    const machine = (level: number) => (fast || level >= 1 ? 16.7 : 40);
    run(governor, machine, 5_000);
    expect(governor.level).toBe(1);

    // Still too slow at level 0: each attempt to step up fails, less and less often.
    const early = run(governor, machine, 20_000);
    const late = run(governor, machine, 20_000);
    expect(governor.level).toBe(1);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeLessThan(early);

    fast = true;
    run(governor, machine, 120_000);
    expect(governor.level).toBe(0);
  });

  test('ignores long gaps such as a paused tab', () => {
    const governor = new QualityGovernor();
    for (let i = 0; i < 200; i++) governor.sample(i % 10 === 0 ? 5_000 : 16.7);
    expect(governor.level).toBe(0);
  });

  test('reset() returns to full quality', () => {
    const governor = new QualityGovernor();
    run(governor, (level) => 120 - level * 15, 30_000);
    governor.reset();
    expect(governor.level).toBe(0);
  });
});
