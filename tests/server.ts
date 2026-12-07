// Static file server for the browser tests: serves the repository root.
import { join, normalize } from 'node:path';

const root = join(import.meta.dir, '..');
const port = Number(process.env.PORT ?? 4173);

Bun.serve({
  port,
  async fetch(request) {
    const path = normalize(decodeURIComponent(new URL(request.url).pathname));
    if (path.includes('..')) return new Response('Bad request', { status: 400 });
    const file = Bun.file(join(root, path));
    if (!(await file.exists())) return new Response('Not found', { status: 404 });
    return new Response(file, { headers: { 'Cache-Control': 'no-store' } });
  },
});
console.log(`serving ${root} on http://localhost:${port}`);
