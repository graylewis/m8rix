import { $ } from 'bun';
import { build } from 'esbuild';
import { copyFile, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });

const shared = { bundle: true, target: 'es2020', platform: 'browser', logLevel: 'info' } as const;

await Promise.all([
  // ES modules. `index` and `element` share the core through a chunk, so
  // importing both never loads two copies of the class.
  build({
    ...shared,
    entryPoints: ['src/index.ts', 'src/element.ts'],
    outdir: 'dist',
    format: 'esm',
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
  }),
  // Classic script for <script src> / CDNs: registers <m8-rix>, exposes M8rix.
  build({
    ...shared,
    entryPoints: ['src/global.ts'],
    outfile: 'dist/m8rix.min.js',
    format: 'iife',
    minify: true,
  }),
]);

await $`tsc -p tsconfig.json --emitDeclarationOnly --declaration`;

// npm shows the package's own README: reuse the repository's.
await copyFile('../../README.md', 'README.md');
await copyFile('../../LICENSE', 'LICENSE');
