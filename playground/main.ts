import { M8rix, type M8rixSource } from '@graylewis/m8rix';
import { example, type CodeFile, type Example, type Language, type Setting, type SourceName } from './code';
import type { Token } from './highlight';
import { mountIcons } from './icons';
import { mountRibbon } from './ribbon';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** The grids the Resolution setting steps through, coarsest first. All 3 by 2, so the page keeps its shape. */
const RESOLUTIONS = [
  [48, 32],
  [60, 40],
  [72, 48],
  [96, 64],
  [120, 80],
  [144, 96],
  [192, 128],
  [240, 160],
] as const;

/**
 * The sampling grid over the source: its lines are at their strongest while a
 * cell is `full` CSS pixels across or more, and gone by the time it is `gone`.
 */
const GRID = { full: 8, gone: 4, alpha: 0.16, color: '255 247 236' };

/** The options the settings change, other than the grid's size, which the code always says. */
const LOOK = ['fit', 'dotSize', 'roundness', 'glow', 'brightness', 'subpixels'] as const;

const matrix = new M8rix($('display'), { cols: RESOLUTIONS[0][0], rows: RESOLUTIONS[0][1] });
matrix.on('error', ({ error }) => showError(error.message));
Object.assign(window, { matrix }); // poke at it from the console

let active: SourceName = 'canvas';
let shownExample: Example = 'web';

mountRibbon($('ribbon'));
mountIcons();

// ── Source 1: an ordinary animated canvas ───────────────────────────────────
// STAND-IN ART: one flat shape, until Gray's picture.
const srcCanvas = $<HTMLCanvasElement>('src-canvas');
const c = srcCanvas.getContext('2d')!;
function drawCanvas(ms: number): void {
  if (active === 'canvas') {
    const { width: w, height: h } = srcCanvas;
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#ffb000';
    c.beginPath();
    c.arc(w / 2 + Math.sin(ms / 1400) * (w / 2 - 110), h / 2, 90, 0, Math.PI * 2);
    c.fill();
  }
  requestAnimationFrame(drawCanvas);
}

// ── Source 3: a function painting directly at LED resolution ────────────────
// STAND-IN ART: the function the code for this source shows (PAINT in code.ts).
function paint(ctx: CanvasRenderingContext2D, t: number): void {
  ctx.fillStyle = '#ffb000';
  ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);
}
// What it painted is copied to the source's side of the page: the same pixels, one to a cell.
const srcPainter = $<HTMLCanvasElement>('src-painter');
const mirror = srcPainter.getContext('2d')!;
function paintAndShow(ctx: CanvasRenderingContext2D, t: number): void {
  paint(ctx, t);
  const { width, height } = ctx.canvas;
  if (srcPainter.width !== width || srcPainter.height !== height) {
    srcPainter.width = width;
    srcPainter.height = height;
  }
  mirror.clearRect(0, 0, width, height);
  mirror.drawImage(ctx.canvas, 0, 0);
}

// ── Source 4: whatever the visitor drops in ─────────────────────────────────
let fileSource: M8rixSource = null; // SVG markup or an object URL
const srcFile = $<HTMLImageElement>('src-file');
async function useFile(file: File | undefined): Promise<void> {
  if (!file) return;
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (!isSvg && !file.type.startsWith('image/')) return;
  if (srcFile.src) URL.revokeObjectURL(srcFile.src);
  srcFile.src = URL.createObjectURL(file);
  $('drop-hint').hidden = true;
  fileSource = isSvg ? await file.text() : srcFile.src;
  select('file');
}
srcFile.addEventListener('load', placeSource); // its size is known from here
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
const srcSvg = document.getElementById('src-svg') as unknown as SVGSVGElement;
const sources: Record<SourceName, () => M8rixSource> = {
  canvas: () => srcCanvas,
  svg: () => srcSvg,
  painter: () => paintAndShow,
  file: () => fileSource,
};

function select(name: SourceName): void {
  active = name;
  for (const button of $('sources').children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.source === name));
  for (const pane of document.querySelectorAll<HTMLElement>('[data-pane]')) {
    pane.toggleAttribute('hidden', pane.dataset.pane !== name); // SVG elements have no .hidden property
  }
  srcFile.toggleAttribute('hidden', name !== 'file' || !fileSource);
  showError('');
  matrix.setSource(sources[name]()).catch(() => {}); // shown via the error event
  placeSource();
  updateCode();
}
$('sources').addEventListener('click', (e) => {
  const name = (e.target as HTMLElement).dataset?.source as SourceName | undefined;
  if (name) select(name);
});

// ── The source as it is, under the grid it is sampled on ────────────────────
const sourcePane = $('source');
const fitbox = $('fitbox');
const sampling = $<HTMLCanvasElement>('sampling');

/** How big the source is in its own pixels. A function has none: it paints the grid itself. */
function sourceSize(): [number, number] {
  if (active === 'canvas') return [srcCanvas.width, srcCanvas.height];
  if (active === 'svg') return [srcSvg.viewBox.baseVal.width, srcSvg.viewBox.baseVal.height];
  if (active === 'file' && srcFile.naturalWidth && srcFile.naturalHeight) return [srcFile.naturalWidth, srcFile.naturalHeight];
  return [matrix.cols, matrix.rows];
}

/**
 * Put the source where the matrix puts it in the grid, which is what the
 * source's pane is: laid out in its own shape as `contain` has it, and then
 * made as much bigger as `cover` or `fill` makes it.
 */
function placeSource(): void {
  const [sw, sh] = sourceSize();
  const { cols, rows, fit } = matrix;
  const k = Math.min(cols / sw, rows / sh);
  const w = (sw * k) / cols; // as fractions of the pane
  const h = (sh * k) / rows;
  fitbox.style.width = `${w * 100}%`;
  fitbox.style.height = `${h * 100}%`;
  fitbox.style.left = `${((1 - w) / 2) * 100}%`;
  fitbox.style.top = `${((1 - h) / 2) * 100}%`;
  const cover = Math.max(1 / w, 1 / h);
  const [sx, sy] = active === 'painter' || fit === 'contain' ? [1, 1] : fit === 'cover' ? [cover, cover] : [1 / w, 1 / h];
  fitbox.style.transform = `scale(${sx}, ${sy})`;
}

/** Draw the grid's lines: one cell for each LED, fainter the smaller the cells are. */
function drawGrid(): void {
  const { width, height } = sourcePane.getBoundingClientRect();
  const ratio = devicePixelRatio || 1;
  sampling.width = Math.round(width * ratio);
  sampling.height = Math.round(height * ratio);
  const { cols, rows } = matrix;
  const cell = width / cols;
  const alpha = Math.min(1, Math.max(0, (cell - GRID.gone) / (GRID.full - GRID.gone))) * GRID.alpha;
  if (!alpha) return; // setting its size cleared it
  const ctx = sampling.getContext('2d')!;
  ctx.fillStyle = `rgb(${GRID.color} / ${alpha})`;
  const line = Math.max(1, Math.round(ratio)); // one CSS pixel
  for (let col = 1; col < cols; col++) ctx.fillRect(Math.round((col * sampling.width) / cols), 0, line, sampling.height);
  for (let row = 1; row < rows; row++) ctx.fillRect(0, Math.round((row * sampling.height) / rows), sampling.width, line);
}
new ResizeObserver(drawGrid).observe(sourcePane);

// ── The read-out under the screen ───────────────────────────────────────────

// How long the matrix spends on each frame, on the page's own thread: every
// frame it draws goes through render(), so that is where it is timed.
let frames = 0;
let spent = 0;
const render = matrix.render.bind(matrix);
matrix.render = (now?: number) => {
  const start = performance.now();
  render(now);
  spent += performance.now() - start;
  frames++;
};

// Taking WebGL away: the context is lost for real, as a browser under pressure
// loses it, and the library is left to find out and carry on in Canvas 2D.
// Having lost one, it takes the page to have none to give, until it is told otherwise.
const allowed = M8rix.maxContexts;
let taken = false;
function takeWebGL(): void {
  const lose = matrix.canvas.getContext('webgl')?.getExtension('WEBGL_lose_context');
  if (!lose) return;
  lose.loseContext();
  taken = true;
}
function giveWebGL(): void {
  taken = false;
  M8rix.maxContexts = allowed;
}
$('r-webgl').addEventListener('click', () => (matrix.activeRenderer === 'webgl' ? takeWebGL() : giveWebGL()));

// STAND-IN COPY: what the read-out says for each state of the renderer, and what its button does there.
const RENDERER = {
  webgl: ['WebGL', 'take it away'],
  lost: ['WebGL lost', ''],
  fallback: ['Canvas 2D, the fallback', 'give WebGL back'],
  '2d': ['Canvas 2D', ''],
  none: ['no renderer', ''],
} as const;

function rendererState(): keyof typeof RENDERER {
  const name = matrix.activeRenderer;
  if (name === 'webgl') return taken ? 'lost' : 'webgl';
  if (name === '2d') return taken ? 'fallback' : '2d';
  return 'none';
}

let shown = '';
function updateRenderer(): void {
  const state = rendererState();
  const key = `${state}|${matrix.quality}`;
  if (key === shown) return;
  shown = key;
  const [name, action] = RENDERER[state];
  $('r-renderer').textContent = name;
  $('r-webgl').textContent = action;
  $('r-webgl').hidden = !action;
  $('r-quality').textContent = `reduced quality (level ${matrix.quality})`;
  $('r-quality').hidden = !matrix.quality;
}

function updateShape(): void {
  const { cols, rows } = matrix;
  $('r-grid').textContent = `${cols} × ${rows}`;
  $('r-leds').textContent = (cols * rows).toLocaleString('en');
}

function showError(message: string): void {
  $('r-error').textContent = message;
  $('r-error').hidden = !message;
}

/** How often the speed is worked out, in milliseconds. */
const SPEED_EVERY = 500;
let since = performance.now();
function updateSpeed(now: number): void {
  const fps = Math.round((frames * 1000) / (now - since));
  // A source that is not changing is drawn once and then left alone.
  $('r-fps').innerHTML = frames ? `<b>${fps}</b> fps` : 'still';
  $('r-ms').innerHTML = `<b>${(spent / frames).toFixed(2)}</b> ms a frame`;
  $('r-ms').hidden = !frames;
  frames = 0;
  spent = 0;
  since = now;
}
function watch(now: number): void {
  updateRenderer();
  if (now - since >= SPEED_EVERY) updateSpeed(now);
  requestAnimationFrame(watch);
}

// ── Settings ────────────────────────────────────────────────────────────────

/** Tell the stylesheet how far along a slider is, for the lit part of its track. */
function fill(input: HTMLInputElement): void {
  const min = Number(input.min);
  input.style.setProperty('--ratio', String((Number(input.value) - min) / (Number(input.max) - min)));
}

/** The grid's size has changed: everything on the page that has its shape follows. */
function reshape(): void {
  sourcePane.style.setProperty('--cols', String(matrix.cols));
  sourcePane.style.setProperty('--rows', String(matrix.rows));
  updateShape();
  placeSource();
  drawGrid();
}

const resolution = $<HTMLInputElement>('resolution');
resolution.max = String(RESOLUTIONS.length - 1);
resolution.value = '0';
function showResolution(): void {
  document.querySelector('output[for="resolution"]')!.textContent = `${matrix.cols} × ${matrix.rows}`;
  fill(resolution);
}
resolution.addEventListener('input', () => {
  const [cols, rows] = RESOLUTIONS[Number(resolution.value)]!;
  matrix.cols = cols;
  matrix.rows = rows;
  showResolution();
  reshape();
  updateCode(['cols', 'rows']);
});

for (const input of document.querySelectorAll<HTMLInputElement>('[data-option]')) {
  const name = input.id as 'dotSize' | 'roundness' | 'glow' | 'brightness';
  const output = document.querySelector(`output[for="${name}"]`)!;
  const show = () => {
    output.textContent = Number(input.value).toFixed(2);
    fill(input);
  };
  input.value = String(matrix[name]);
  show();
  input.addEventListener('input', () => {
    matrix[name] = Number(input.value);
    show();
    updateCode([name]);
  });
}

/** A setting that is one of a few words: the one in force is the pressed one. */
function choice(id: string, value: string, set: (value: string) => void): void {
  const group = $(id);
  const show = (current: string) => {
    for (const button of group.children) button.setAttribute('aria-pressed', String((button as HTMLElement).dataset.value === current));
  };
  show(value);
  group.addEventListener('click', (e) => {
    const next = (e.target as HTMLElement).dataset?.value;
    if (next === undefined) return;
    show(next);
    set(next);
  });
}
choice('fit', matrix.fit, (value) => {
  matrix.fit = value as typeof matrix.fit;
  placeSource();
  updateCode(['fit']);
});
choice('subpixels', String(matrix.subpixels), (value) => {
  matrix.subpixels = value === 'true';
  updateCode(['subpixels']);
});

// ── The examples: all the code for what is showing ──────────────────────────

/** What the code has to say: the grid's size, and whatever else is not as the library has it by default. */
function settings(): Setting[] {
  const out: Setting[] = [['cols', matrix.cols], ['rows', matrix.rows]];
  for (const name of LOOK) {
    if (matrix[name] !== M8rix.defaults[name]) out.push([name, matrix[name]]);
  }
  return out;
}
/** The files of the example that is open. */
const current = () => example(shownExample, active, settings());

// The colours arrive after the page does (highlight.ts): until then the code is shown plain.
let highlight: ((code: string, lang: Language) => Token[][]) | null = null;
import('./highlight').then((module) => {
  highlight = module.highlight;
  renderCode();
});

/** The settings that have just been changed: where the code says them, it is marked for a moment. */
let marked = new Set<string>();

/** A file's code as the lines of a code block, coloured, with its marks. */
function codeLines(file: CodeFile): DocumentFragment {
  const lines: Token[][] = highlight ? highlight(file.code, file.lang) : file.code.split('\n').map((text) => [{ text }]);
  const marks = file.spans.filter((span) => marked.has(span.name));

  const out = document.createDocumentFragment();
  let at = 0; // how far into the code
  for (const line of lines) {
    const row = document.createElement('div');
    row.className = 'ec-line';
    const cell = row.appendChild(document.createElement('div'));
    cell.className = 'code';
    let mark: HTMLElement | null = null;
    let markEnd = 0;
    for (const token of line) {
      let text = token.text;
      while (text) {
        if (mark && at >= markEnd) mark = null;
        const starting = mark ? undefined : marks.find((span) => span.start <= at && at < span.end);
        if (starting) {
          mark = cell.appendChild(document.createElement('mark'));
          markEnd = starting.end;
        }
        // As much of the token as is all inside a mark, or all outside one.
        const until = mark ? markEnd : Math.min(Infinity, ...marks.filter((span) => span.start > at).map((span) => span.start));
        const part = text.slice(0, until - at);
        const piece = (mark ?? cell).appendChild(document.createElement('span'));
        piece.textContent = part;
        if (token.color) piece.style.color = token.color;
        at += part.length;
        text = text.slice(part.length);
      }
    }
    if (!cell.textContent) cell.append('\n'); // or an empty line has no height
    at += 1; // the line break
    out.append(row);
  }
  return out;
}

// One frame for each file of the open example. They are made again only when
// the files are different ones, so that a frame stays as it is, scrolled and
// focused, while a setting is being changed.
const files = $('example');
let held: { name: string; code: HTMLElement }[] = [];

function addFrame(name: string): HTMLElement {
  const figure = files.appendChild(document.createElement('figure'));
  figure.className = 'frame';
  figure.innerHTML =
    '<div class="header"><span class="title"></span></div>' +
    '<pre tabindex="0"><code></code></pre>' +
    '<div class="copy"><div class="feedback" aria-live="polite"></div><button type="button" title="Copy to clipboard"><div></div></button></div>';
  figure.querySelector('.title')!.textContent = name;
  return figure.querySelector('code')!;
}

function renderCode(): void {
  const list = current();
  if (list.map((file) => file.name).join() !== held.map((frame) => frame.name).join()) {
    files.replaceChildren();
    held = list.map((file) => ({ name: file.name, code: addFrame(file.name) }));
  }
  list.forEach((file, index) => held[index]!.code.replaceChildren(codeLines(file)));
}

/** Write the code again. `changed` names the settings that were just changed, if that is why. */
function updateCode(changed: string[] = []): void {
  marked = new Set(changed);
  renderCode();
}

// The tabs: one for each example, as Starlight's tabs work, arrow keys and all.
const tabs = [...$('examples').querySelectorAll<HTMLElement>('[role="tab"]')];
function openExample(tab: HTMLElement): void {
  shownExample = tab.dataset.example as Example;
  for (const other of tabs) {
    other.setAttribute('aria-selected', String(other === tab));
    other.tabIndex = other === tab ? 0 : -1;
  }
  files.setAttribute('aria-labelledby', tab.id);
  updateCode();
}
$('examples').addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
  if (tab) openExample(tab);
});
$('examples').addEventListener('keydown', (e) => {
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  const to = ({ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 } as Record<string, number>)[e.key];
  const tab = at < 0 || to === undefined ? undefined : tabs[to];
  if (!tab) return;
  e.preventDefault();
  openExample(tab);
  tab.focus();
});

// Each file has its own copy button.
const copied = new WeakMap<Element, number>();
files.addEventListener('click', async (e) => {
  const figure = (e.target as HTMLElement).closest('.copy button')?.closest('.frame');
  const file = figure && current()[[...files.children].indexOf(figure)];
  if (!figure || !file) return;
  const feedback = figure.querySelector('.feedback')!;
  try {
    await navigator.clipboard.writeText(file.code);
    feedback.textContent = 'Copied!';
  } catch {
    feedback.textContent = 'Press ⌘C';
    getSelection()?.selectAllChildren(figure.querySelector('code')!);
  }
  feedback.classList.add('show');
  clearTimeout(copied.get(figure));
  copied.set(figure, window.setTimeout(() => feedback.classList.remove('show'), 2500));
});

showResolution();
reshape();
select('canvas');
requestAnimationFrame(drawCanvas);
requestAnimationFrame(watch);
