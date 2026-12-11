// The black ribbon cable from the source to the screen: the one on Moyai's site
// (RibbonCable.astro in moyai-www-v2), drawn so that it can run across the page
// as well as down it. It comes out from under the source with no plug, makes an
// S-bend, and ends in a plug that goes into the port in the screen's bezel.
//
// Both runs are drawn, and the stylesheet shows the one the window has room
// for. Every number is set by hand, in the drawing's own units.

/** One unit of the drawing, in rem. */
const UNIT = 0.04;

const RIBBON = {
  wires: 12,
  wire: 10, // width of one wire
  plug: { over: 12, depth: 12 }, // how far the plug stands out past the ribbon on each side, and how thick it is
  into: 10, // how far the plug goes in over the bezel
  lead: 14, // straight run of cable out of the plug
  bend: 90, // length of the S-bend
  shift: 26, // how far across the plug's end is from the source's end
  length: 260, // all of it: more than is ever seen, the rest being under the source
};

// A black ribbon's wires are by turns a little lighter and a little darker, so that they can be told apart.
const WIRES = ['#232326', '#1b1b1d'];

const breadth = RIBBON.wires * RIBBON.wire;
const plugBreadth = breadth + 2 * RIBBON.plug.over;
/** How far across the drawing is: the plug, and the shift between the two ends. */
const span = plugBreadth + RIBBON.shift;
// The middle of the cable across the drawing, at the source's end and at the plug's.
const from = plugBreadth / 2;
const to = from + RIBBON.shift;
// Where things are along it, from the source's end.
const end = RIBBON.length - RIBBON.plug.depth + 2;
const bendEnd = end - RIBBON.lead;
const bendStart = bendEnd - RIBBON.bend;
const middle = (bendStart + bendEnd) / 2;

type Run = 'across' | 'down';

function draw(run: Run): string {
  /** A point so far `along` the cable and so far `across` it. */
  const xy = (along: number, across: number): [number, number] => (run === 'across' ? [along, across] : [across, along]);
  const at = (along: number, across: number) => xy(along, across).join(' ');

  /** The line along the cable `offset` across it: the edge between two wires. */
  const edge = (offset: number) => {
    const a = from - breadth / 2 + offset;
    const b = to - breadth / 2 + offset;
    return `M${at(0, a)}L${at(bendStart, a)}C${at(middle, a)} ${at(middle, b)} ${at(bendEnd, b)}L${at(end, b)}`;
  };
  /** The strip of cable between two such lines: along the one and back along the other. */
  const strip = (left: number, right: number) => {
    const a = from - breadth / 2 + right;
    const b = to - breadth / 2 + right;
    return `${edge(left)}L${at(end, b)}L${at(bendEnd, b)}C${at(middle, b)} ${at(middle, a)} ${at(bendStart, a)}L${at(0, a)}Z`;
  };

  const [width, height] = xy(RIBBON.length, span);
  const [x1, y1] = xy(bendStart, 0);
  const [x2, y2] = xy(bendEnd, 0);
  const [plugX, plugY] = xy(RIBBON.length - RIBBON.plug.depth, to - plugBreadth / 2);
  const [plugWidth, plugHeight] = xy(RIBBON.plug.depth, plugBreadth);

  // Each wire is the strip between two edges, and the dark lines are drawn
  // along those same edges, so the two always agree. A wire runs a hair past
  // its far edge, under its neighbour, so no gap can show between them.
  const wires = Array.from({ length: RIBBON.wires }, (_, index) => {
    const overlap = index < RIBBON.wires - 1 ? 0.5 : 0;
    return `<path d="${strip(index * RIBBON.wire, (index + 1) * RIBBON.wire + overlap)}" fill="${WIRES[index % WIRES.length]}"/>`;
  });
  const lines = Array.from({ length: RIBBON.wires - 1 }, (_, index) => `<path d="${edge((index + 1) * RIBBON.wire)}"/>`);

  return `<svg class="${run}" viewBox="0 0 ${width} ${height}" style="width:${width * UNIT}rem;height:${height * UNIT}rem">
    <defs>
      <linearGradient id="ribbon-bend-${run}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
        <stop offset="0.1" stop-color="#000" stop-opacity="0"/>
        <stop offset="0.5" stop-color="#000" stop-opacity="0.3"/>
        <stop offset="0.9" stop-color="#000" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="ribbon-plug-${run}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="oklch(0.26 0 0)"/>
        <stop offset="1" stop-color="oklch(0.19 0 0)"/>
      </linearGradient>
    </defs>
    ${wires.join('')}
    <path d="${strip(0, breadth)}" fill="url(#ribbon-bend-${run})"/>
    <g fill="none" stroke="#000" stroke-opacity="0.5" stroke-width="1.2">${lines.join('')}</g>
    <rect x="${plugX}" y="${plugY}" width="${plugWidth}" height="${plugHeight}" rx="2" fill="url(#ribbon-plug-${run})"/>
  </svg>`;
}

/**
 * Draw the cable in `holder`, and tell the stylesheet its sizes: the port is
 * placed and sized from them, and so is how much of the cable is in sight.
 */
export function mountRibbon(holder: HTMLElement): void {
  holder.innerHTML = draw('across') + draw('down');
  const rem = (units: number) => `${units * UNIT}rem`;
  const root = document.documentElement.style;
  root.setProperty('--ribbon-length', rem(RIBBON.length));
  root.setProperty('--ribbon-into', rem(RIBBON.into));
  // The plug's end is this far from the middle of the drawing, across it.
  root.setProperty('--ribbon-shift', rem(RIBBON.shift / 2));
  // The port's housing is a little wider than the plug, as on Moyai's site.
  root.setProperty('--port-breadth', rem((plugBreadth * 196) / 184));
  root.setProperty('--port-contacts', String(RIBBON.wires));
}
