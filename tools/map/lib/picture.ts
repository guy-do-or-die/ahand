/**
 * The geometry of a boxes-and-arrows view: LikeC4's layout at the page's scale, with each arrow's
 * words moved onto the arrow itself, clear of boxes and of other words. LikeC4 sets the words beside
 * the arrow, and where several arrows run close it is hard to tell whose they are.
 */
import type { Box, View, ViewEdge, ViewNode } from "./export.ts";

/** LikeC4's units to pixels: a box of its size `sm`, 240 × 135, becomes 216 × 122. */
export const SCALE = 0.9;
const PAD = 12;
/** Room the words of an arrow take: 12 px letters, one line, in a padded pill. */
const LETTER = 6.1;
const PILL = { padding: 16, height: 20 };
/** How far off its arrow a label may stand, in px. */
const ASIDE = [0, 8, -8, 15, -15] as const;

type Point = [number, number];

export interface Placed {
  node: ViewNode;
  box: Box;
}

export interface Arrow {
  edge: ViewEdge;
  /** The line, as an SVG path. */
  path: string;
  /** The arrowhead's three points. */
  head: string;
  /** The centre of its words. */
  label?: { x: number; y: number };
}

export interface Picture {
  width: number;
  height: number;
  groups: Placed[];
  boxes: Placed[];
  arrows: Arrow[];
}

const meets = (a: Box, b: Box, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

/** Points along a line of cubic curves (or straight pieces), evenly in each piece. */
function along(points: Point[]): Point[] {
  const out: Point[] = [points[0]!];
  const curves = (points.length - 1) % 3 === 0;
  for (let i = 0; i + 1 < points.length; i += curves ? 3 : 1) {
    const [a, b, c, d] = curves ? [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!] : [points[i]!, points[i]!, points[i + 1]!, points[i + 1]!];
    for (let step = 1; step <= 24; step++) {
      const t = step / 24;
      const u = 1 - t;
      const at = (k: 0 | 1) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

function lengths(line: Point[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  return out;
}

function pill(words: string, x: number, y: number): Box {
  const width = words.length * LETTER + PILL.padding;
  return { x: x - width / 2, y: y - PILL.height / 2, width, height: PILL.height };
}

function head(from: Point, to: Point): string {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const wing = (spread: number) => `${(to[0] - 9 * Math.cos(angle + spread)).toFixed(1)},${(to[1] - 9 * Math.sin(angle + spread)).toFixed(1)}`;
  return `${to[0].toFixed(1)},${to[1].toFixed(1)} ${wing(0.42)} ${wing(-0.42)}`;
}

/** Whether a group's frame says something: one that holds a single box only repeats it. */
function framed(node: ViewNode, view: View): boolean {
  return node.children.length > 1 || (node.children.length === 1 && (node.modelRef ?? node.id) === view.viewOf);
}

export function picture(view: View): Picture {
  const width = Math.ceil(view.bounds.width * SCALE + PAD * 2);
  const height = Math.ceil(view.bounds.height * SCALE + PAD * 2);
  const move = (x: number, y: number): Point => [(x - view.bounds.x) * SCALE + PAD, (y - view.bounds.y) * SCALE + PAD];
  const place = (node: ViewNode): Placed => {
    const [x, y] = move(node.x, node.y);
    return { node, box: { x, y, width: node.width * SCALE, height: node.height * SCALE } };
  };
  const groups = view.nodes.filter((node) => framed(node, view)).map(place);
  const boxes = view.nodes.filter((node) => node.children.length === 0).map(place);
  const titles = groups.map(({ node, box }): Box => ({ x: box.x + 10, y: box.y + 4, width: node.title.length * 7.5 + 12, height: 24 }));
  const sides = groups.flatMap(({ box }) => [box.x, box.x + box.width].map((x): Box => ({ x, y: box.y, width: 0, height: box.height })));
  const brims = groups.flatMap(({ box }) => [box.y, box.y + box.height].map((y): Box => ({ x: box.x, y, width: box.width, height: 0 })));

  const lines = view.edges.map((edge) => {
    const points = edge.points.map(([x, y]) => move(x, y));
    const line = along(points);
    return { edge, points, line, far: lengths(line) };
  });

  const labels = new Map<ViewEdge, Box>();
  // Short arrows first: they have the least room to choose from.
  for (const one of [...lines].sort((a, b) => a.far.at(-1)! - b.far.at(-1)!)) {
    const words = one.edge.label ?? "";
    if (!words || one.points.length < 2) continue;
    const taken = [...labels.values()];
    const cost = (x: number, y: number, fromMiddle: number) => {
      const own = pill(words, x, y);
      const outside = own.x < 2 || own.y < 2 || own.x + own.width > width - 2 || own.y + own.height > height - 2;
      const hits = boxes.filter(({ box }) => meets(own, box, 3)).length + taken.filter((other) => meets(own, other, 3)).length + (outside ? 1 : 0);
      const within = (gap: number) => ([px, py]: Point) => px > own.x - gap && px < own.x + own.width + gap && py > own.y - gap && py < own.y + own.height + gap;
      const others = lines.filter((other) => other !== one);
      const crossing = others.filter((other) => other.line.some(within(1))).length;
      const close = others.filter((other) => other.line.some(within(7))).length;
      const frames = sides.filter((side) => meets(own, side, 0)).length * 70 + brims.filter((brim) => meets(own, brim, 0)).length * 25;
      // Words over most of a short arrow leave nothing of it to see.
      const covered = one.line.filter(within(0)).length / one.line.length;
      return fromMiddle * 60 + hits * 1000 + titles.filter((title) => meets(own, title, 0)).length * 200 + crossing * 45 + close * 20 + frames + Math.max(0, covered - 0.5) * 400;
    };
    const total = one.far.at(-1)!;
    let best = { cost: Number.POSITIVE_INFINITY, x: 0, y: 0 };
    one.line.forEach(([x, y], i) => {
      const at = one.far[i]! / total;
      if (at < 0.1 || at > 0.88 || i === 0) return;
      // On the line first, and a little to either side of it where the line itself is taken.
      const [px, py] = one.line[i - 1]!;
      const long = Math.hypot(x - px, y - py) || 1;
      for (const aside of ASIDE) {
        const place = { x: x - ((y - py) / long) * aside, y: y + ((x - px) / long) * aside };
        const own = cost(place.x, place.y, Math.abs(at - 0.5)) + Math.abs(aside) * 1.5;
        if (own < best.cost) best = { cost: own, ...place };
      }
    });
    // Nowhere on the arrow is clear: LikeC4's own place beside it, when that one is.
    const beside = one.edge.labelBBox;
    if (best.cost >= 1000 && beside) {
      const [x, y] = move(beside.x + beside.width / 2, beside.y + beside.height / 2);
      const own = cost(x, y, 0);
      if (own < best.cost) best = { cost: own, x, y };
    }
    labels.set(one.edge, pill(words, best.x, best.y));
  }

  const arrows = lines
    .filter(({ points }) => points.length > 1)
    .map(({ edge, points }): Arrow => {
      const at = (point: Point) => `${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
      let path = `M${at(points[0]!)}`;
      if ((points.length - 1) % 3 === 0) for (let i = 1; i + 2 < points.length; i += 3) path += ` C${at(points[i]!)} ${at(points[i + 1]!)} ${at(points[i + 2]!)}`;
      else for (const point of points.slice(1)) path += ` L${at(point)}`;
      // LikeC4 writes a "back" arrow's points from its target to its source.
      const back = edge.dir === "back";
      const box = labels.get(edge);
      return {
        edge,
        path,
        head: back ? head(points[1]!, points[0]!) : head(points.at(-2)!, points.at(-1)!),
        ...(box ? { label: { x: box.x + box.width / 2, y: box.y + box.height / 2 } } : {}),
      };
    });
  return { width, height, groups, boxes, arrows };
}
