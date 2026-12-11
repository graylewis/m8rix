import type { Frame, Renderer, WebGLHooks } from './types.js';

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

// HALO, HALO_K and HALO_NORM are #defined per quality level.
const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D uTex;   // cols x rows, one texel per LED
uniform vec2 uRes;        // drawing buffer size in px
uniform vec2 uGrid;       // cols, rows
uniform float uDot;       // LED diameter as a fraction of the pitch
uniform float uRound;     // 0 = square LED, 1 = round
uniform float uGlow;
uniform float uBright;
uniform float uSub;       // 1 = draw red, green and blue sub-pixels
uniform vec3 uOff;        // colour of an unlit LED
uniform vec3 uPanel;      // colour of the board between LEDs

vec3 lit(vec2 cell) {
  vec4 t = texture2D(uTex, (cell + 0.5) / uGrid);
  return t.rgb * t.a * uBright;
}

// Signed distance to a rounded box with half-size hs: negative inside.
float box(vec2 p, vec2 hs, float corner) {
  vec2 q = abs(p) - (hs - corner);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
}

void main() {
  // Square pitch, grid centred in the canvas; anything outside is transparent.
  float pitch = min(uRes.x / uGrid.x, uRes.y / uGrid.y);
  vec2 origin = (uRes - uGrid * pitch) * 0.5;
  vec2 g = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - origin) / pitch;
  if (g.x < 0.0 || g.y < 0.0 || g.x >= uGrid.x || g.y >= uGrid.y) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 cell = floor(g);
  vec2 p = g - cell - 0.5; // position within the cell, -0.5 .. 0.5
  vec3 color = lit(cell);
  float r = uDot * 0.5;

  float d;      // distance to the emitting shape
  vec3 emit;    // its colour
  float haloGain = 1.0;
  if (uSub > 0.5) {
    // Three vertical bars, each showing one channel.
    float third = uDot / 3.0;
    float i = clamp(floor((p.x + r) / third), 0.0, 2.0);
    vec2 hs = vec2(third * 0.39, r);
    d = box(vec2(p.x + r - third * (i + 0.5), p.y), hs, hs.x * uRound);
    vec3 channel = vec3(float(i == 0.0), float(i == 1.0), float(i == 2.0));
    float lens = 0.8 + 0.3 * clamp(-d / max(hs.x, 1e-4), 0.0, 1.0);
    emit = uOff * (0.7 + 0.6 * channel) + color * channel * lens;
    haloGain = 1.4; // the halo carries the blended colour the bars only imply
  } else {
    d = box(p, vec2(r), r * uRound);
    // Slightly hotter in the middle of the lens than at its rim.
    float lens = 0.72 + 0.4 * clamp(-d / max(r, 1e-4), 0.0, 1.0);
    emit = uOff + color * lens;
  }
  float aa = 0.75 / pitch;
  float mask = 1.0 - smoothstep(-aa, aa, d);

  // Halo: gaussian-weighted light from the neighbouring LEDs.
  vec3 halo = vec3(0.0);
#if HALO > 0
  for (int j = -HALO; j <= HALO; j++) {
    for (int i = -HALO; i <= HALO; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 n = cell + o;
      if (n.x < 0.0 || n.y < 0.0 || n.x >= uGrid.x || n.y >= uGrid.y) continue;
      vec2 v = p - o;
      halo += lit(n) * exp(-dot(v, v) * HALO_K);
    }
  }
  halo *= HALO_NORM * uGlow * haloGain;
#endif

  gl_FragColor = vec4(mix(uPanel, emit, mask) + halo, 1.0);
}
`;

// Gaussian falloff and its normalisation (k / pi), so that a uniformly lit
// field produces a halo equal to its own colour. The 3x3 kernel is tighter so
// it does not visibly truncate.
const HALO_DEFINES = [
  '#define HALO 0\n',
  '#define HALO 1\n#define HALO_K 1.4\n#define HALO_NORM 0.4456\n',
  '#define HALO 2\n#define HALO_K 0.9\n#define HALO_NORM 0.2865\n',
];

const UNIFORMS = ['uTex', 'uRes', 'uGrid', 'uDot', 'uRound', 'uGlow', 'uBright', 'uSub', 'uOff', 'uPanel'] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
interface Program {
  program: WebGLProgram;
  uniforms: Uniforms;
}

/** How long a lost context may take to come back before we give up on it. */
const RESTORE_TIMEOUT_MS = 1500;

/** A WebGL renderer, and the canvas it draws on. */
export interface WebGLRenderer extends Renderer {
  readonly canvas: HTMLCanvasElement;
}

/**
 * Renderers whose displays have finished with them, each on a canvas of its
 * own, kept for the next display that is to draw with WebGL.
 *
 * A browser allows a page only so many WebGL contexts, and there is no way to
 * hand one back: Chrome stops counting a context that is lost on purpose, but
 * Safari counts it until its canvas is garbage-collected, which may be long
 * after. A page whose displays come and go would run out either way. So a
 * context that is done with is kept, with what has been compiled in it, and
 * no page has more of them than it has ever had displays at once.
 */
const spare: Shared[] = [];

interface Shared extends WebGLRenderer {
  /** Whose renderer it is now, or null while it is spare. */
  hooks: WebGLHooks | null;
  readonly lost: boolean;
  /** Lose the context and be done with it. */
  discard(): void;
}

/**
 * A renderer on a canvas of its own, for a display to put in place of the
 * canvas it has: a spare one if there is one, and otherwise a new one. Null if
 * the browser gives no context. Disposing of it makes it spare again.
 */
export function takeWebGLRenderer(hooks: WebGLHooks): WebGLRenderer | null {
  for (let shared = spare.pop(); shared; shared = spare.pop()) {
    if (shared.lost) {
      shared.discard(); // the browser took it while nothing was using it
      continue;
    }
    shared.hooks = hooks;
    return shared;
  }
  return build(document.createElement('canvas'), hooks, true);
}

/** How many renderers are spare. */
export const spareContexts = (): number => spare.length;

/** Give up all but `keep` of the spare renderers, and their contexts with them. */
export function trimSpareContexts(keep: number): void {
  while (spare.length > Math.max(0, keep)) spare.shift()!.discard();
}

/**
 * A renderer on a canvas of the caller's. Null if the browser gives it no
 * context. The context stays with the canvas when the renderer is disposed of.
 */
export function createWebGLRenderer(canvas: HTMLCanvasElement, hooks: WebGLHooks): WebGLRenderer | null {
  return build(canvas, hooks, false);
}

function build(canvas: HTMLCanvasElement, hooks: WebGLHooks, shared: boolean): Shared | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { antialias: false, alpha: true });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const ctx = gl;

  let programs: (Program | undefined)[] = [];
  let current: Program | undefined;
  let lostTimer: ReturnType<typeof setTimeout> | undefined;

  function compile(type: number, code: string): WebGLShader {
    const shader = ctx.createShader(type)!;
    ctx.shaderSource(shader, code);
    ctx.compileShader(shader);
    if (!ctx.getShaderParameter(shader, ctx.COMPILE_STATUS)) {
      throw new Error(`m8rix: shader failed to compile: ${ctx.getShaderInfoLog(shader)}`);
    }
    return shader;
  }

  function programFor(halo: 0 | 1 | 2): Program {
    let entry = programs[halo];
    if (!entry) {
      const program = ctx.createProgram()!;
      ctx.attachShader(program, compile(ctx.VERTEX_SHADER, VERT));
      ctx.attachShader(program, compile(ctx.FRAGMENT_SHADER, HALO_DEFINES[halo] + FRAG));
      ctx.bindAttribLocation(program, 0, 'aPos');
      ctx.linkProgram(program);
      if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) {
        throw new Error(`m8rix: shader program failed to link: ${ctx.getProgramInfoLog(program)}`);
      }
      const uniforms = {} as Uniforms;
      for (const name of UNIFORMS) uniforms[name] = ctx.getUniformLocation(program, name);
      entry = programs[halo] = { program, uniforms };
    }
    return entry;
  }

  function setup(): void {
    programs = [];
    current = undefined;
    // One oversized triangle covering the viewport.
    ctx.bindBuffer(ctx.ARRAY_BUFFER, ctx.createBuffer());
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), ctx.STATIC_DRAW);
    ctx.enableVertexAttribArray(0);
    ctx.vertexAttribPointer(0, 2, ctx.FLOAT, false, 0, 0);

    ctx.bindTexture(ctx.TEXTURE_2D, ctx.createTexture());
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.NEAREST);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.NEAREST);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
  }

  const onLost = (event: Event) => {
    event.preventDefault(); // allow the context to be restored
    clearTimeout(lostTimer);
    // A spare one that is lost is found out when it is next wanted.
    lostTimer = setTimeout(() => renderer.hooks?.onLost(), RESTORE_TIMEOUT_MS);
  };
  const onRestored = () => {
    clearTimeout(lostTimer);
    setup();
    renderer.hooks?.onRestored();
  };
  const unlisten = () => {
    clearTimeout(lostTimer);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };

  const renderer: Shared = {
    name: 'webgl',
    canvas,
    hooks,

    get lost() {
      return ctx.isContextLost();
    },

    draw(frame: Frame): void {
      if (ctx.isContextLost()) return;
      const entry = programFor(frame.halo);
      if (entry !== current) {
        ctx.useProgram(entry.program);
        ctx.uniform1i(entry.uniforms.uTex, 0);
        current = entry;
      }
      const u = entry.uniforms;
      ctx.viewport(0, 0, canvas.width, canvas.height);
      ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA, ctx.RGBA, ctx.UNSIGNED_BYTE, frame.grid);
      ctx.uniform2f(u.uRes, canvas.width, canvas.height);
      ctx.uniform2f(u.uGrid, frame.cols, frame.rows);
      ctx.uniform1f(u.uDot, frame.dotSize);
      ctx.uniform1f(u.uRound, frame.roundness);
      ctx.uniform1f(u.uGlow, frame.glow);
      ctx.uniform1f(u.uBright, frame.brightness);
      ctx.uniform1f(u.uSub, frame.subpixels ? 1 : 0);
      ctx.uniform3fv(u.uOff, frame.offColor as unknown as Float32List);
      ctx.uniform3fv(u.uPanel, frame.panelColor as unknown as Float32List);
      ctx.drawArrays(ctx.TRIANGLES, 0, 3);
    },

    dispose(): void {
      clearTimeout(lostTimer);
      renderer.hooks = null;
      if (!shared || ctx.isContextLost()) return unlisten();
      // Spare, for the next display: off the page, and without the drawing
      // buffer, which is most of what a context costs.
      canvas.remove();
      canvas.width = canvas.height = 1;
      spare.push(renderer);
    },

    discard(): void {
      unlisten();
      renderer.hooks = null;
      // Chrome, at least, stops counting it against the page from here.
      if (!ctx.isContextLost()) ctx.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };

  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  try {
    setup();
    programFor(2);
  } catch {
    renderer.discard();
    return null;
  }
  return renderer;
}
