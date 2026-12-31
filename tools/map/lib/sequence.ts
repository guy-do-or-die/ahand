/**
 * The geometry of a dynamic view as a sequence diagram: one lane per participant in the order they
 * first act, one row per step. Narrower and easier to follow than boxes and arrows, so a flow reads
 * top to bottom; the same steps stand as a numbered list under it.
 */
import type { View, ViewEdge, ViewNode } from "./export.ts";

export interface Lane {
  node: ViewNode;
  /** The lane's centre. */
  x: number;
}

export interface Arrow {
  edge: ViewEdge;
  step: number;
  from: number;
  to: number;
  /** A response: drawn dashed. */
  back: boolean;
  /** Top of the label and the arrow's own height, below it. */
  labelY: number;
  labelWidth: number;
  y: number;
  self: boolean;
}

export interface Sequence {
  width: number;
  height: number;
  laneWidth: number;
  headHeight: number;
  lanes: Lane[];
  arrows: Arrow[];
}

const HEAD = 62;
const GAP = 10;
/** Average width of a 13 px character: enough to tell how many lines a label takes. */
const CHAR = 6.7;
const LINE = 17;

export function sequence(view: View): Sequence {
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const order: ViewNode[] = [];
  const seen = new Set<string>();
  for (const edge of view.edges) {
    for (const id of [edge.source, edge.target]) {
      const node = byId.get(id);
      if (node && !seen.has(id)) {
        seen.add(id);
        order.push(node);
      }
    }
  }
  const laneWidth = order.length <= 4 ? 230 : order.length === 5 ? 205 : order.length === 6 ? 180 : 160;
  const lanes = order.map((node, i) => ({ node, x: laneWidth / 2 + i * laneWidth }));
  const at = new Map(lanes.map((lane) => [lane.node.id, lane.x]));

  let y = HEAD + 22;
  const arrows: Arrow[] = view.edges.map((edge, index) => {
    const from = at.get(edge.source) ?? 0;
    const to = at.get(edge.target) ?? 0;
    const self = from === to;
    const room = self ? laneWidth - 40 : Math.max(Math.abs(to - from) - 26, 170);
    const lines = Math.max(1, Math.ceil(((edge.label ?? "").length * CHAR) / room));
    const labelY = y;
    y += lines * LINE + 8;
    const arrowY = self ? y + 12 : y;
    y = arrowY + (self ? 24 : 0) + GAP;
    return { edge, step: index + 1, from, to, back: edge.dir === "back", labelY, labelWidth: room, y: arrowY, self };
  });
  return { width: lanes.length * laneWidth, height: y + 4, laneWidth, headHeight: HEAD, lanes, arrows };
}
