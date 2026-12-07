import { M8rix, type M8rixOptions, type M8rixSource } from 'm8rix';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type SourceName = 'canvas' | 'svg' | 'painter' | 'file';
type Format = 'html' | 'js' | 'react';

/** The look options the panel controls. */
const LOOK = ['cols', 'rows', 'fit', 'dotSize', 'roundness', 'glow', 'brightness', 'subpixels'] as const;

let matrix = createMatrix('auto');
let active: SourceName = 'canvas';
let format: Format = 'html';

function createMatrix(renderer: M8rixOptions['renderer'], previous?: M8rix): M8rix {
  // The renderer can only be chosen up front, so switching it means a new display.
  const look = previous && Object.fromEntries(LOOK.map((name) => [name, previous[name]]));
  previous?.destroy();
  const next = new M8rix($('display'), { ...look, renderer });
  next.on('qualitychange', updateReadout);
  next.on('error', ({ error }) => ($('caption').textContent = error.message));
  Object.assign(window, { matrix: next }); // poke at it from the console
  return next;
}

// ── Source 1: an ordinary animated canvas ───────────────────────────────────
const srcCanvas = $<HTMLCanvasElement>('src-canvas');
const c = srcCanvas.getContext('2d')!;
const blobs = [
  { hue: 350, ax: 0.61, ay: 0.83, px: 0.0, py: 1.3 },
  { hue: 45, ax: 0.47, ay: 0.59, px: 2.1, py: 0.4 },
  { hue: 150, ax: 0.71, ay: 0.43, px: 4.0, py: 2.6 },
  { hue: 200, ax: 0.37, ay: 0.67, px: 1.2, py: 5.1 },
  { hue: 275, ax: 0.53, ay: 0.31, px: 3.3, py: 3.9 },
];
function drawCanvas(ms: number): void {
  if (active === 'canvas') {
    const t = ms / 1000;
    const { width: w, height: h } = srcCanvas;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    for (const b of blobs) {
      const x = w / 2 + Math.cos(t * b.ax + b.px) * w * 0.36;
      const y = h / 2 + Math.sin(t * b.ay + b.py) * h * 0.34;
      const glow = c.createRadialGradient(x, y, 0, x, y, 150);
      glow.addColorStop(0, `hsl(${b.hue + t * 14} 100% 55%)`);
      glow.addColorStop(1, 'transparent');
      c.fillStyle = glow;
      c.fillRect(0, 0, w, h);
    }
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#fff';
    c.font = '800 118px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('HELLO', w / 2, h / 2 + 6);
  }
  requestAnimationFrame(drawCanvas);
}

// ── Source 3: a function painting directly at LED resolution ────────────────
const MESSAGE = 'ANY CANVAS  ·  ANY SVG  ·  ONE PIXEL PER LED  ·  ';
function ticker(ctx: CanvasRenderingContext2D, t: number): void {
  const { width: w, height: h } = ctx.canvas;
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#ffb000';
  ctx.textAlign = 'center';
  ctx.font = `700 ${Math.floor(Math.min(h * 0.36, w / 5.4))}px ui-monospace, Menlo, monospace`;
  ctx.fillText(new Date().toLocaleTimeString('en-GB'), w / 2, h * 0.3);

  ctx.fillStyle = '#3dff8f';
  ctx.textAlign = 'left';
  ctx.font = `600 ${Math.floor(h * 0.2)}px system-ui, sans-serif`;
  const span = ctx.measureText(MESSAGE).width;
  for (let x = -((t * h * 0.42) % span); x < w; x += span) ctx.fillText(MESSAGE, x, h * 0.62);

  // A row of level bars along the bottom.
  const bars = Math.floor(w / 4);
  for (let i = 0; i < bars; i++) {
    const level = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 0.45) * Math.sin(t * 0.9 + i * 0.13);
    const height = Math.round(1 + level * h * 0.16);
    ctx.fillStyle = `hsl(${190 + level * 140} 100% 60%)`;
    ctx.fillRect(i * 4 + 1, h - 1 - height, 2, height);
  }
}

// ── Source 4: whatever the visitor drops in ─────────────────────────────────
let fileSource: M8rixSource = null; // SVG markup or an object URL
async function useFile(file: File | undefined): Promise<void> {
  if (!file) return;
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (!isSvg && !file.type.startsWith('image/')) return;
  const preview = $<HTMLImageElement>('file-preview');
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.src = URL.createObjectURL(file);
  preview.hidden = false;
  $('drop-hint').hidden = true;
  fileSource = isSvg ? await file.text() : preview.src;
  select('file');
}
const drop = $('drop');
$<HTMLInputElement>('file').addEventListener('change', (e) => useFile((e.target as HTMLInputElement).files?.[0]));
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  useFile(e.dataTransfer?.files[0]);
});

// ── Source switching ────────────────────────────────────────────────────────
const sources: Record<SourceName, { get: () => M8rixSource; caption: string }> = {
  canvas: {
    get: () => srcCanvas,
    caption: 'A regular 480 × 320 canvas with its own animation loop. The matrix reads it every frame.',
  },
  svg: {
    get: () => document.getElementById('src-svg') as unknown as SVGSVGElement,
    caption: 'An inline SVG, styled and animated by the page’s CSS. Re-captured every frame while it is animating.',
  },
  painter: {
    get: () => ticker,
    caption: 'Drawing at native LED resolution keeps small text and 1-LED details exact.',
  },
  file: {
    get: () => fileSource,
    caption: 'Your own SVG or image. Transparent areas leave the LEDs off.',
  },
};

function select(name: SourceName): void {
  active = name;
  for (const button of $('tabs').children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.source === name));
  for (const pane of document.querySelectorAll<HTMLElement>('[data-pane]')) {
    pane.toggleAttribute('hidden', pane.dataset.pane !== name); // SVG elements have no .hidden property
  }
  $('caption').textContent = sources[name].caption;
  matrix.setSource(sources[name].get()).catch(() => {}); // shown via the error event
  updateCode();
}
$('tabs').addEventListener('click', (e) => {
  const name = (e.target as HTMLElement).dataset?.source as SourceName | undefined;
  if (name) select(name);
});

// ── Panel controls ──────────────────────────────────────────────────────────

function updateReadout(): void {
  const renderer = { webgl: 'WebGL', '2d': 'Canvas 2D' }[matrix.activeRenderer ?? '2d'];
  const quality = matrix.quality ? ` · reduced quality (level ${matrix.quality})` : '';
  $('readout').textContent =
    `${matrix.cols} × ${matrix.rows} · ${(matrix.cols * matrix.rows).toLocaleString()} LEDs · ${renderer}${quality}`;
}

for (const input of document.querySelectorAll<HTMLInputElement>('[data-option]')) {
  const name = input.id as 'dotSize' | 'roundness' | 'glow' | 'brightness';
  const output = document.querySelector(`output[for="${name}"]`)!;
  input.value = String(matrix[name]);
  output.textContent = Number(input.value).toFixed(2);
  input.addEventListener('input', () => {
    matrix[name] = Number(input.value);
    output.textContent = Number(input.value).toFixed(2);
    updateCode();
  });
}
$<HTMLSelectElement>('resolution').addEventListener('change', (e) => {
  const [cols, rows] = (e.target as HTMLSelectElement).value.split('x').map(Number);
  matrix.cols = cols!;
  matrix.rows = rows!;
  updateReadout();
  updateCode();
});
$<HTMLSelectElement>('fit').addEventListener('change', (e) => {
  matrix.fit = (e.target as HTMLSelectElement).value as M8rixOptions['fit'];
  updateCode();
});
$<HTMLInputElement>('subpixels').addEventListener('change', (e) => {
  matrix.subpixels = (e.target as HTMLInputElement).checked;
  updateCode();
});
$<HTMLSelectElement>('renderer').addEventListener('change', (e) => {
  matrix = createMatrix((e.target as HTMLSelectElement).value as M8rixOptions['renderer'], matrix);
  updateReadout();
  select(active);
});

// ── Code for the current settings ───────────────────────────────────────────
const kebab = (name: string) => name.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

/** Options that differ from the defaults, in a stable order. */
function changed(): [string, string | number | boolean][] {
  const out: [string, string | number | boolean][] = [['cols', matrix.cols], ['rows', matrix.rows]];
  for (const name of LOOK.slice(2)) {
    if (matrix[name] !== M8rix.defaults[name]) out.push([name, matrix[name]]);
  }
  const renderer = $<HTMLSelectElement>('renderer').value;
  if (renderer !== 'auto') out.push(['renderer', renderer]);
  return out;
}

function snippet(): string {
  const options = changed();
  const svg = '<svg viewBox="0 0 240 160">…</svg>';

  if (format === 'html') {
    const attrs = options.map(([k, v]) => (v === true ? kebab(k) : `${kebab(k)}="${v}"`)).join(' ');
    const script = '<script src="https://cdn.jsdelivr.net/npm/m8rix"></script>\n\n';
    switch (active) {
      case 'canvas':
        return `${script}<canvas id="my-canvas" hidden></canvas>\n<m8-rix ${attrs} source="#my-canvas"></m8-rix>`;
      case 'svg':
        return `${script}<m8-rix ${attrs}>\n  ${svg}\n</m8-rix>`;
      case 'file':
        return `${script}<m8-rix ${attrs} source="/your-image.svg"></m8-rix>`;
      case 'painter':
        return `${script}<m8-rix ${attrs}></m8-rix>\n\n<script>\n  document.querySelector('m8-rix').source = (ctx, t) => {\n    // one canvas pixel per LED; t is in seconds\n    ctx.fillStyle = '#ffb000';\n    ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);\n  };\n</script>`;
    }
  }

  if (format === 'js') {
    const body = options.map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`).join('\n');
    const source = {
      canvas: "matrix.setSource(document.querySelector('#my-canvas'));",
      svg: "matrix.setSource(document.querySelector('svg'));",
      file: "matrix.setSource('/your-image.svg');",
      painter: "matrix.setSource((ctx, t) => {\n  // one canvas pixel per LED; t is in seconds\n  ctx.fillStyle = '#ffb000';\n  ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);\n});",
    }[active];
    return `import { M8rix } from 'm8rix';\n\nconst matrix = new M8rix(document.querySelector('#display'), {\n${body}\n});\n${source}`;
  }

  const props = options
    .map(([k, v]) => (v === true ? k : typeof v === 'string' ? `${k}="${v}"` : `${k}={${v}}`))
    .join(' ');
  const head = "import { M8rix } from '@m8rix/react';\n\n";
  switch (active) {
    case 'canvas':
      return `${head}// canvasRef points at any <canvas> you are drawing to\n<M8rix ${props} source={canvasRef} />`;
    case 'svg':
      return `${head}<M8rix ${props}>\n  ${svg}\n</M8rix>`;
    case 'file':
      return `${head}<M8rix ${props} source="/your-image.svg" />`;
    case 'painter':
      return `${head}<M8rix\n  ${props}\n  source={(ctx, t) => {\n    // one canvas pixel per LED; t is in seconds\n    ctx.fillStyle = '#ffb000';\n    ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);\n  }}\n/>`;
  }
}

function updateCode(): void {
  $('code').textContent = snippet();
}
$('formats').addEventListener('click', (e) => {
  const next = (e.target as HTMLElement).dataset?.format as Format | undefined;
  if (!next) return;
  format = next;
  for (const button of $('formats').children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.format === next));
  updateCode();
});
$('copy').addEventListener('click', async () => {
  const button = $('copy');
  try {
    await navigator.clipboard.writeText(snippet());
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Press ⌘C';
    getSelection()?.selectAllChildren($('code'));
  }
  setTimeout(() => (button.textContent = 'Copy'), 1500);
});

updateReadout();
select('canvas');
requestAnimationFrame(drawCanvas);
