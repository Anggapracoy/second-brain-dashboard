import { Graph, Item, Node, isDone, slug } from "./graph";

/**
 * A life area is an ongoing responsibility. It is a note of its own that names the Subjects and notes
 * it looks after, so every note below them belongs to it without a change to the note itself.
 */
export type Meta = (n: Node) => Record<string, unknown>;

/** Obsidian's named colours, in the order life areas take them when they name none. */
export const TONES = ["red", "yellow", "blue", "green", "orange", "purple", "cyan", "pink"];

/** A life area's colour: its area-color when that is one of Obsidian's colours, else one picked by area-order. */
export function areaColor(fm: Record<string, unknown>): string {
  const own = String(fm["area-color"] ?? "").trim().toLowerCase();
  if (TONES.includes(own)) return own;
  const order = Number(fm["area-order"]);
  return TONES[(Number.isFinite(order) && order > 0 ? order - 1 : 0) % TONES.length];
}

export const isLifeArea = (fm: Record<string, unknown>) => slug(String(fm["area-role"] ?? "")) === "life-area";

export interface Area {
  node: Node;
  /** The Subjects and notes the area names, as nodes of the vault. */
  roots: Node[];
  /** Names in area-subjects that open a plain note while a Subject of the same name exists elsewhere. */
  strays: { name: string; node: Node; subject: Node }[];
  /** Every note below the roots, the roots and the area itself. */
  scope: Set<string>;
  projects: Node[];
  tasks: Item[];
  notes: Node[];
  logs: Item[];
}

/** The target of a link as written in a property: [[Name]], [[Name|alias]], [[Name#part]] or a plain name. */
const target = (v: unknown) => String(v ?? "").trim().replace(/^!?\[\[|\]\]$/g, "").split(/[|#]/)[0].trim();

const values = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);

/** Turns a link target into a vault path. In Obsidian this is its own link resolution. */
export type Resolve = (name: string, from: string) => string | undefined;

/** Without Obsidian: the path, then a note of exactly that name, then one that differs only in case. */
function fallback(g: Graph): Resolve {
  const exact = new Map<string, string>(), loose = new Map<string, string>();
  for (const n of g.nodes.values()) {
    if (!exact.has(n.file.basename)) exact.set(n.file.basename, n.file.path);
    if (!loose.has(n.file.basename.toLowerCase())) loose.set(n.file.basename.toLowerCase(), n.file.path);
  }
  return (name) => {
    const path = name.endsWith(".md") ? name : `${name}.md`;
    if (g.nodes.has(path)) return path;
    const base = name.split("/").pop()!;
    return exact.get(base) ?? loose.get(base.toLowerCase());
  };
}

/** The life areas of the vault, in the order their notes give. */
export function lifeAreas(g: Graph, meta: Meta): Node[] {
  const order = (n: Node) => { const o = Number(meta(n)["area-order"]); return Number.isFinite(o) ? o : 99; };
  return [...g.nodes.values()].filter((n) => isLifeArea(meta(n)))
    .sort((a, b) => order(a) - order(b) || a.file.basename.localeCompare(b.file.basename));
}

const LISTED_ELSEWHERE = ["area", "hub", "category", "task", "project", "daily", "weekly", "monthly", "quarterly", "yearly"];

export function lifeArea(g: Graph, meta: Meta, node: Node, resolve: Resolve = fallback(g)): Area {
  const fm = meta(node);
  const strays: { name: string; node: Node; subject: Node }[] = [];
  for (const v of values(fm["area-subjects"])) {
    const name = target(v);
    const path = name ? resolve(name, node.file.path) : undefined;
    const n = path ? g.nodes.get(path) : undefined;
    const hub = (x: Node) => x.type === "area" || x.type === "hub";
    const subject = n && !hub(n) ? [...g.nodes.values()].find((x) => hub(x) && x.file.basename.toLowerCase() === n.file.basename.toLowerCase()) : undefined;
    if (n && subject) strays.push({ name, node: n, subject });
  }
  const roots = [...values(fm["area-subjects"]), ...values(fm["area-notes"])].map((v) => {
    const name = target(v);
    const path = name ? resolve(name, node.file.path) : undefined;
    return path ? g.nodes.get(path) : undefined;
  }).filter((n): n is Node => !!n && n !== node);
  const unique = [...new Set(roots)];
  roots.length = 0;
  roots.push(...unique);
  const scope = new Set<string>([node.file.path, ...roots.map((n) => n.file.path)]);
  // Down through Subjects and up links, the way the notes were filed. A Set visits what is added while it is walked.
  for (const path of scope) for (const child of g.children.get(path) ?? []) scope.add(child);
  const inScope = (n: Node) => scope.has(n.file.path);
  const all = [...g.nodes.values()].filter(inScope);
  const touches = (i: Item) => scope.has(i.file.path) || i.links.some((p) => scope.has(p));
  return {
    node, roots, strays, scope,
    projects: all.filter((n) => n.type === "project" && !isDone(n.status))
      .sort((a, b) => (a.due || "~").localeCompare(b.due || "~") || a.file.basename.localeCompare(b.file.basename)),
    tasks: g.tasks.filter(touches).sort((a, b) => (a.due || "~").localeCompare(b.due || "~")),
    notes: all.filter((n) => !LISTED_ELSEWHERE.includes(n.type) && n !== node && !roots.includes(n))
      .sort((a, b) => b.file.stat.mtime - a.file.stat.mtime),
    logs: g.logs.filter(touches).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)),
  };
}

/** The mean of the latest weekly ratings that the area is tied to, or null when there are none. */
export function recentRating(g: Graph, meta: Meta, node: Node, weeks = 4): { mean: number; count: number } | null {
  const key = String(meta(node)["area-rating"] ?? "").trim();
  if (!key) return null;
  const vals = [...g.nodes.values()].filter((n) => n.type === "weekly")
    .map((n) => ({ date: n.date || n.file.basename, v: Number(meta(n)[key]) }))
    .filter((x) => Number.isFinite(x.v) && x.v > 0)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, weeks).map((x) => x.v);
  return vals.length ? { mean: vals.reduce((a, b) => a + b, 0) / vals.length, count: vals.length } : null;
}
