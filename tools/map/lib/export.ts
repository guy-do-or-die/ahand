/**
 * The parts of `likec4 export json` that the map reads. LikeC4 lays every view out, so the export
 * carries boxes, arrows and label places: the page draws them and computes no layout of its own.
 */

export interface Text {
  txt?: string;
  md?: string;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewNode extends Box {
  id: string;
  parent: string | null;
  children: string[];
  title: string;
  description?: Text | null;
  technology?: string | null;
  kind: string;
  shape?: string;
  modelRef?: string;
  navigateTo?: string;
  tags?: string[];
}

export interface ViewEdge {
  id: string;
  source: string;
  target: string;
  label?: string | null;
  points: [number, number][];
  labelBBox?: Box | null;
  dir?: string;
  description?: Text | null;
  /** A step's files, space separated: where the code that does it is. */
  notes?: Text | null;
  navigateTo?: string;
}

export interface View {
  _type: "element" | "dynamic" | "deployment";
  id: string;
  title: string | null;
  description?: Text | null;
  tags?: string[] | null;
  /** `url` as the source has it; LikeC4's own `relative` is of the temporary copy it read. */
  links?: { url: string; title?: string }[] | null;
  viewOf?: string;
  /** `public/…` or `extra/…` (project.ts `assemble`). */
  sourcePath?: string;
  bounds: Box;
  nodes: ViewNode[];
  edges: ViewEdge[];
}

export interface Element {
  id: string;
  kind: string;
  title: string;
  summary?: Text | null;
  description?: Text | null;
  technology?: string | null;
  tags?: string[] | null;
  metadata?: Record<string, string | string[]> | null;
}

export interface Relation {
  id: string;
  source: string | { model: string };
  target: string | { model: string };
  title?: string | null;
  tags?: string[] | null;
}

export interface Export {
  elements: Record<string, Element>;
  relations: Record<string, Relation>;
  views: Record<string, View>;
}

/**
 * A view's group (the `views '…'` folder it is written in) and the question it answers: LikeC4
 * joins them in the title, "Group / Question".
 */
export function heading(view: View): { group: string; title: string } {
  const title = view.title ?? view.id;
  const at = title.lastIndexOf(" / ");
  return at < 0 ? { group: "", title } : { group: title.slice(0, at).trim(), title: title.slice(at + 3).trim() };
}

/** Markdown or plain text of a LikeC4 text value; "" for none. */
export function text(value: Text | null | undefined): string {
  return value?.md ?? value?.txt ?? "";
}

/** A metadata value as a list, whether it was written as one string or as a list. */
export function list(element: Element | undefined, key: string): string[] {
  const value = element?.metadata?.[key];
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map((item) => item.trim()).filter(Boolean);
}
