// Bundles the React test fixture (React + @graylewis/m8rix-react + m8rix) into one file
// the browser tests can load. Run after `bun run build`.
import { build } from 'esbuild';

await build({
  entryPoints: ['tests/fixtures/react-app.tsx'],
  outfile: 'tests/.tmp/react-app.js',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  // Test the built package, with React and the core resolved as its own
  // dependencies would be.
  alias: { '@graylewis/m8rix-react': './packages/react/dist/index.js' },
  nodePaths: ['packages/react/node_modules'],
  logLevel: 'warning',
});
