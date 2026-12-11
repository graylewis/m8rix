import { $ } from 'bun';
import { build } from 'esbuild';
import { copyFile, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });

await build({
  entryPoints: ['src/index.tsx'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  platform: 'browser',
  jsx: 'automatic',
  // React and the core stay as imports: the app supplies one copy of each.
  external: ['react', 'react/jsx-runtime', '@graylewis/m8rix'],
  // Lets the component be imported directly from a React Server Component.
  banner: { js: "'use client';" },
  logLevel: 'info',
});

await $`tsc -p tsconfig.json --emitDeclarationOnly --declaration`;

await copyFile('../../LICENSE', 'LICENSE');
