// The examples under the screen: all the code for what the page is showing,
// with the settings as they stand. There are three, and each is whole: the
// HTML element with the script beside it, the React component, and a prompt
// for a coding agent.

export type SourceName = 'canvas' | 'svg' | 'painter' | 'file';
export type Example = 'web' | 'react' | 'agent';
export type Language = 'html' | 'javascript' | 'tsx' | 'markdown';

/** An option and what it is set to. Only the ones the code has to say are passed in. */
export type Setting = [name: string, value: string | number | boolean];

/** One file of an example. */
export interface CodeFile {
  name: string;
  lang: Language;
  code: string;
  /** Where each setting is said in the code, so that one that has just changed can be marked. */
  spans: { name: string; start: number; end: number }[];
}

/** Where the guide for agents is served from: the playground's own site (llms.txt, beside this file). */
const GUIDE = 'https://graylewis.github.io/m8rix/llms.txt';

// ── STAND-IN ART, as code ───────────────────────────────────────────────────
// What the page's own sources draw, in the words the examples say it in. They
// are the same pictures as main.ts and index.html have, and change with them.

/** The canvas: a disc going from side to side. The body of a function of `ms`, with `ctx` in hand. */
const DISC = [
  'ctx.clearRect(0, 0, 480, 320);',
  "ctx.fillStyle = '#ffb000';",
  'ctx.beginPath();',
  'const x = 240 + Math.sin(ms / 1400) * 130;',
  'ctx.arc(x, 160, 90, 0, Math.PI * 2);',
  'ctx.fill();',
];
/** The SVG: a square, turning. Its stylesheet, and the square. */
const TURN = [
  '.turn {',
  '  fill: #ffb000;',
  '  transform-origin: 80px 80px;',
  '  animation: turn 9s linear infinite;',
  '}',
  '@keyframes turn {',
  '  to { transform: rotate(360deg); }',
  '}',
];
const SQUARE = 'x="44" y="44" width="72" height="72"';
/** The function: a column one LED wide, going across. The body of a function of `ctx` and `t`. */
const COLUMN = [
  "ctx.fillStyle = '#ffb000';",
  'ctx.fillRect(Math.floor(t * 10) % ctx.canvas.width, 0, 1, ctx.canvas.height);',
];

const lines = (code: string[], indent: string) => code.map((line) => indent + line).join('\n');

// ── Putting a file together ─────────────────────────────────────────────────

type Piece = string | { name: string; text: string };

function file(name: string, lang: Language, pieces: Piece[]): CodeFile {
  const out: CodeFile = { name, lang, code: '', spans: [] };
  for (const piece of pieces) {
    if (typeof piece === 'string') {
      out.code += piece;
    } else {
      out.spans.push({ name: piece.name, start: out.code.length, end: out.code.length + piece.text.length });
      out.code += piece.text;
    }
  }
  return out;
}

/** Each setting as `say` writes it, on a line of its own behind `indent`. */
function each(settings: Setting[], say: (setting: Setting) => string, indent: string): Piece[] {
  return settings.flatMap((setting) => [indent, { name: setting[0], text: say(setting) }, '\n']);
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

// ── HTML and JavaScript: the <m8-rix> element, and the script beside it ─────

function web(source: SourceName, settings: Setting[]): CodeFile[] {
  const attributes = each(settings, ([name, value]) => (value === true ? kebab(name) : `${kebab(name)}="${value}"`), '  ');
  const script = '\n<script type="module" src="main.js"></script>';
  const element = "import '@graylewis/m8rix/element';";

  const html: Record<SourceName, Piece[]> = {
    canvas: [
      '<canvas id="my-canvas" width="480" height="320" hidden></canvas>\n\n',
      '<m8-rix\n',
      ...attributes,
      '  source="#my-canvas"\n></m8-rix>\n',
      script,
    ],
    svg: [
      '<m8-rix\n',
      ...attributes,
      `>\n  <svg viewBox="0 0 160 160">\n    <style>\n${lines(TURN, '      ')}\n    </style>\n    <rect class="turn" ${SQUARE} />\n  </svg>\n</m8-rix>\n`,
      script,
    ],
    painter: ['<m8-rix\n', ...attributes, '></m8-rix>\n', script],
    file: ['<m8-rix\n', ...attributes, '  source="/your-image.svg"\n></m8-rix>\n', script],
  };

  const js: Record<SourceName, string> = {
    canvas: [
      element,
      '',
      '// Draw on the canvas as on any other. The matrix reads it every frame.',
      "const canvas = document.querySelector('#my-canvas');",
      "const ctx = canvas.getContext('2d');",
      '',
      'requestAnimationFrame(function draw(ms) {',
      lines(DISC, '  '),
      '  requestAnimationFrame(draw);',
      '});',
    ].join('\n'),
    svg: element,
    painter: [
      element,
      '',
      '// One canvas pixel is one LED. t is in seconds.',
      "document.querySelector('m8-rix').source = (ctx, t) => {",
      lines(COLUMN, '  '),
      '};',
    ].join('\n'),
    file: element,
  };

  return [file('index.html', 'html', html[source]), file('main.js', 'javascript', [js[source]])];
}

// ── React: the component, with what it shows in the same file ───────────────

function react(source: SourceName, settings: Setting[]): CodeFile[] {
  const say = ([name, value]: Setting) => (value === true ? name : typeof value === 'string' ? `${name}="${value}"` : `${name}={${value}}`);
  const props = each(settings, say, '      ');
  const m8rix = "import { M8rix } from '@graylewis/m8rix-react';\n";
  const app = '\nexport function App() {\n';

  const code: Record<SourceName, Piece[]> = {
    canvas: [
      "import { useEffect, useRef } from 'react';\n",
      m8rix,
      app,
      '  const canvas = useRef(null);\n\n',
      '  // Draw on the canvas as on any other. The matrix reads it every frame.\n',
      '  useEffect(() => {\n',
      "    const ctx = canvas.current.getContext('2d');\n",
      '    let frame = requestAnimationFrame(function draw(ms) {\n',
      `${lines(DISC, '      ')}\n`,
      '      frame = requestAnimationFrame(draw);\n',
      '    });\n',
      '    return () => cancelAnimationFrame(frame);\n',
      '  }, []);\n\n',
      '  return (\n    <>\n      <canvas ref={canvas} width={480} height={320} hidden />\n      <M8rix\n',
      ...each(settings, say, '        '),
      '        source={canvas}\n      />\n    </>\n  );\n}',
    ],
    svg: [
      m8rix,
      app,
      '  return (\n    <M8rix\n',
      ...props,
      `    >\n      <svg viewBox="0 0 160 160">\n        <style>{\`\n${lines(TURN, '          ')}\n        \`}</style>\n        <rect className="turn" ${SQUARE} />\n      </svg>\n    </M8rix>\n  );\n}`,
    ],
    painter: [
      m8rix,
      '\n// One canvas pixel is one LED. t is in seconds.\nfunction paint(ctx, t) {\n',
      `${lines(COLUMN, '  ')}\n}\n`,
      app,
      '  return (\n    <M8rix\n',
      ...props,
      '      source={paint}\n    />\n  );\n}',
    ],
    file: [m8rix, app, '  return (\n    <M8rix\n', ...props, '      source="/your-image.svg"\n    />\n  );\n}'],
  };

  return [file('App.jsx', 'tsx', code[source])];
}

// ── A coding agent: one Markdown file, to give it as its prompt ─────────────

// STAND-IN COPY: the prompt's wording is Gray's to write.
function agent(source: SourceName, settings: Setting[]): CodeFile[] {
  const what = {
    canvas: 'A `<canvas>` the page is already drawing to.',
    svg: 'An inline `<svg>`.',
    file: 'An image or SVG file.',
    painter: 'A function that paints straight onto the grid, one canvas pixel per LED.',
  }[source];
  return [
    file('prompt.md', 'markdown', [
      '# Add an m8rix LED display\n\n',
      'm8rix draws any canvas, SVG, image or video as a grid of LEDs. It is on npm\n',
      'as `@graylewis/m8rix`, with `@graylewis/m8rix-react` for React.\n\n',
      `Before writing any code, read its guide for agents:\n${GUIDE}\n\n`,
      `## Source\n\n${what}\n\n`,
      '## Settings\n\n',
      ...each(settings, ([name, value]) => `\`${name}\`: ${value}`, '- '),
      '\nLeave every other option at its default.',
    ]),
  ];
}

const EXAMPLES = { web, react, agent };

/** The files of an example, for a source and its settings. */
export function example(which: Example, source: SourceName, settings: Setting[]): CodeFile[] {
  return EXAMPLES[which](source, settings);
}
