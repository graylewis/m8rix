import { expect, test } from 'bun:test';

// Bun's test runtime has no DOM, like a server render. Importing the built
// package must not throw there. Requires `bun run build` first.
test('the built package can be imported without a DOM', async () => {
  expect(typeof (globalThis as Record<string, unknown>).HTMLElement).toBe('undefined');
  const core = await import('../dist/index.js');
  const element = await import('../dist/element.js');
  expect(typeof core.M8rix).toBe('function');
  expect(core.M8rix.defaults.cols).toBe(96);
  expect(typeof element.M8rixElement).toBe('function');
});
