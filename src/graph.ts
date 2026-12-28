import { App, CachedMetadata, TFile } from "obsidian";
import { dueDate, taskText } from "./model";
import { SUPER, isSuper, templatesFolder } from "./config";
import { dailyOptions, inFolder, moment } from "./vault";

/** A note with its place in the tree: area > hub > project > session, note or task. */
export interface Node {
  file: TFile;
  type: string;
  status: string;
  summary: string;
  due: string;
  date: string;
  /** The date comes from the name or the created property, not from the file system. */
  dated: boolean;
  up: string[];
  related: string[];
}

/** An open task or a log line. */
export interface Item {
  file: TFile;
  line: number;
  raw: string;
  text: string;
  kind: "task" | "question" | "log";
  due: string;
  priority: string;
  date: string;
  time: string;
  links: string[];
  tags: string[];
  /** Set when the task is a note of its own. */
  node?: Node;
}

export interface Graph {
  nodes: Map<string, Node>;
  children: Map<string, Set<string>>;
  tasks: Item[];
  logs: Item[];
}

const DONE = ["done", "completed", "complete", "archived", "cancelled", "canceled", "selesai", "dibatalkan", "arsip"];
export const isDone = (status: string) => DONE.includes(status.toLowerCase());
export const slug = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** The name without the words that only mark the note's type. */
export const label = (f: TFile) =>
  f.basename.replace(/ \((Area|Hub)\)$/i, "").replace(/^(Project|Task|Proyek|Tugas) - /i, "")
    .replace(/^\d{4}-\d{2}-\d{2} (Meeting|Work session|Rapat|Sesi kerja) (?=\S)/i, "");

const str = (v: any): string => {
  const x = Array.isArray(v) ? v[0] : v;
  return x === undefined || x === null ? "" : String(x);
};

/** Super Obsidian: the Category link says what a note is, and Subject pages are the top of the tree. */
const CATEGORY: Record<string, string> = { projects: "project", source: "source", clippings: "source", journal: "journal", tasks: "task", meetings: "meeting", people: "person" };
/** The types of the dashboard. A note's own type wins; other values of type, such as a recipe's, are not ours. */
const TYPES = new Set(["area", "hub", "project", "work-session", "meeting", "task", "note", "person", "source", "daily", "weekly", "monthly", "quarterly", "yearly", "journal", "category"]);
function superType(file: TFile, fm: Record<string, any>): string {
  const own = slug(str([fm.type].flat()[0]));
  if (TYPES.has(own)) return own;
  if (inFolder(file.path, SUPER.subjects)) return "area";
  if (inFolder(file.path, SUPER.categories)) return "category";
  const raw = [fm.Category, fm.category, fm.categories].flat().filter(Boolean).map((c) => String(c).replace(/^\[\[|\]\]$/g, "").split("|")[0].split("/").pop()!.toLowerCase());
  for (const c of raw) if (CATEGORY[c]) return CATEGORY[c] === "journal" && [fm.tags].flat().includes("daily") ? "daily" : CATEGORY[c];
  return raw.length ? "note" : "";
}

/** `- [ ] 13:55 [[29-06-2026]] | [[Note]]`, the log line of Super Obsidian. */
export const SUPER_LOG = /^\s*[-*+]\s+\[.\]\s+(\d{1,2}[:.]\d{2})\s+\[\[(\d{2}-\d{2}-\d{4})(?:[|#][^\]]*)?\]\]\s*\|?\s*(.*)$/;
const LOG_PAGE = /^log page$/i;

const caches = new WeakMap<App, Promise<Graph>>();
export const invalidate = (app: App) => void caches.delete(app);

export function graph(app: App): Promise<Graph> {
  let g = caches.get(app);
  if (!g) caches.set(app, (g = build(app)));
  return g;
}

function frontLinks(app: App, cache: CachedMetadata | null, file: TFile, key: string): string[] {
  const out = new Set<string>();
  for (const l of cache?.frontmatterLinks ?? []) {
    if (l.key !== key && !l.key.startsWith(key + ".")) continue;
    const dest = app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0], file.path);
    if (dest && dest !== file) out.add(dest.path);
  }
  return [...out];
}

export const cleanLog = (raw: string) =>
  taskText(raw).replace(/!?\[\[[^\]]*\]\]/g, "").replace(/(^|\s)#[\p{L}\p{N}/_-]+/gu, " ").replace(/\s+/g, " ").trim();

async function build(app: App): Promise<Graph> {
  const g: Graph = { nodes: new Map(), children: new Map(), tasks: [], logs: [] };
  const skip = templatesFolder();
  const dayFormat = dailyOptions(app).format.split("/").pop()!;
  await Promise.all(app.vault.getMarkdownFiles().map(async (file) => {
    if (inFolder(file.path, skip)) return;
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const named = file.basename.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    const day = moment(file.basename, dayFormat, true);
    // A synced or cloned file gets a new creation time, so the created property comes first.
    const created = moment(str(fm.created).slice(0, 10), "YYYY-MM-DD", true);
    const date = day.isValid() ? day.format("YYYY-MM-DD") : named ?? (created.isValid() ? created.format("YYYY-MM-DD") : moment(file.stat.ctime).format("YYYY-MM-DD"));
    const node: Node = {
      file, date, dated: day.isValid() || !!named || created.isValid(),
      type: isSuper() ? superType(file, fm) : slug(str(fm.type)),
      status: str(fm.status),
      summary: str(fm.summary ?? fm.description),
      due: str(fm.due).slice(0, 10),
      // HEADQUARTERS is the entry point of every note, so it is no parent in the tree.
      up: isSuper() ? [...new Set([...frontLinks(app, cache, file, "Subjects"), ...frontLinks(app, cache, file, "Subject"), ...frontLinks(app, cache, file, "up")])].filter((x) => !/(^|\/)⁕HEADQUARTERS\.md$/.test(x)) : frontLinks(app, cache, file, "up"),
      related: frontLinks(app, cache, file, "related"),
    };
    g.nodes.set(file.path, node);
    if (node.type === "task" && !isDone(node.status)) {
      g.tasks.push({ file, line: 0, raw: "", text: label(file), kind: "task", due: node.due, priority: str(fm.priority), date, time: "", links: [...node.up, ...node.related], tags: ["#task"], node });
    }
    const items = cache?.listItems ?? [];
    if (isSuper()) return superItems(app, g, file, cache, items, date, node.type === "daily");
    if (!items.some((i) => i.task === " " || i.task === ".")) return;
    const lines = (await app.vault.cachedRead(file)).split("\n");
    for (const i of items) {
      if (i.task !== " " && i.task !== ".") continue;
      const line = i.position.start.line;
      const raw = lines[line] ?? "";
      if (!/\[[ .]\]/.test(raw)) continue;
      const links = new Set<string>();
      for (const l of cache?.links ?? []) {
        if (l.position.start.line !== line) continue;
        const dest = app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0], file.path);
        if (dest) links.add(dest.path);
      }
      const tags = (cache?.tags ?? []).filter((x) => x.position.start.line === line).map((x) => x.tag);
      const parent = i.parent >= 0 ? lines[i.parent] ?? "" : "";
      const log = i.task === ".";
      const kids = log ? items.filter((k) => k.parent === line).map((k) => (lines[k.position.start.line] ?? "").replace(/^\s*[-*+]\s+(\[.\]\s+)?/, "").trim()) : [];
      const item: Item = {
        file, line, raw, date, links: [...links], tags,
        text: log ? [cleanLog(raw), ...kids].filter(Boolean).join(" · ") : taskText(raw).replace(/(^|\s)#(task|question)\b/g, " ").trim(),
        kind: log ? "log" : tags.includes("#question") ? "question" : "task",
        due: log ? "" : dueDate(raw) ?? "",
        priority: "",
        time: parent.match(/^\s*[-*+]\s+(\d{1,2}[:.]\d{2})/)?.[1] ?? "",
      };
      // Templates leave an empty checkbox to fill in.
      if (log || item.text) (log ? g.logs : g.tasks).push(item);
    }
  }));
  if (isSuper()) {
    // The note's own frontmatter link to the parent is not a child of HEADQUARTERS' tree.
    for (const n of g.nodes.values()) if (n.type === "category") n.up = [];
  }
  for (const n of g.nodes.values()) for (const u of n.up) {
    let set = g.children.get(u);
    if (!set) g.children.set(u, (set = new Set()));
    set.add(n.file.path);
  }
  const far = "9999";
  g.tasks.sort((a, b) => (a.due || far).localeCompare(b.due || far) || b.file.stat.mtime - a.file.stat.mtime || a.line - b.line);
  g.logs.sort((a, b) => b.date.localeCompare(a.date) || b.time.padStart(5, "0").localeCompare(a.time.padStart(5, "0")) || b.line - a.line);
  return g;
}

function lineLinks(app: App, cache: CachedMetadata | null, file: TFile, line: number, skip?: string) {
  const out = new Set<string>();
  for (const l of cache?.links ?? []) {
    if (l.position.start.line !== line) continue;
    const dest = app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0], file.path);
    if (dest && dest.basename !== skip) out.add(dest.path);
  }
  return [...out];
}

/** Logs and tasks as Super Obsidian writes them. Checkboxes there are mostly logs; a task has #task or sits under a Tasks heading. */
const TASKS_HEAD = /^(tasks|tugas)$/i;
async function superItems(app: App, g: Graph, file: TFile, cache: CachedMetadata | null, items: NonNullable<CachedMetadata["listItems"]>, date: string, daily: boolean) {
  const lines = items.length ? (await app.vault.cachedRead(file)).split("\n") : [];
  if (!lines.length) return;
  const text = (n: number) => (lines[n] ?? "").replace(/^\s*[-*+]\s+(\[.\]\s+)?/, "").trim();
  const kidsOf = (line: number): number[] => items.filter((k) => k.parent === line).flatMap((k) => [k.position.start.line, ...kidsOf(k.position.start.line)]);
  const used = new Set<number>();
  // The Log Page heading of a daily note, not the callout with the same name.
  const heads = cache?.headings ?? [];
  const h = daily ? heads.findIndex((x) => LOG_PAGE.test(x.heading.trim())) : -1;
  const from = h >= 0 ? heads[h].position.start.line : Infinity;
  const to = h >= 0 ? heads.slice(h + 1).find((x) => x.level <= heads[h].level)?.position.start.line ?? lines.length : -1;
  for (const i of items) {
    const line = i.position.start.line;
    if (used.has(line)) continue;
    const raw = lines[line] ?? "";
    if (/^\s*>/.test(raw)) continue;
    const m = raw.match(SUPER_LOG);
    const inPage = i.parent < 0 && line > from && line < to;
    if (m || inPage) {
      const kids = kidsOf(line);
      kids.forEach((k) => used.add(k));
      const day = m ? moment(m[2], "DD-MM-YYYY", true) : null;
      const links = new Set([...lineLinks(app, cache, file, line, m?.[2]), ...kids.flatMap((k) => lineLinks(app, cache, file, k))]);
      // Link names stay as words here, since a hand-written line often is little more than a link.
      const plain = (x: string) => x.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_, n) => n.split("#")[0].split("/").pop()).replace(/\s+/g, " ").trim();
      const words = [plain(m ? m[3] : text(line)), ...kids.map((k) => plain(text(k)))].filter(Boolean);
      if (!words.length) continue;
      g.logs.push({ file, line, raw, date: day?.isValid() ? day.format("YYYY-MM-DD") : date, links: [...links], tags: [], kind: "log", due: "", priority: "", time: m ? m[1].replace(".", ":") : "", text: words.join(" · ") });
      continue;
    }
    if (i.task !== " ") continue;
    const tags = (cache?.tags ?? []).filter((x) => x.position.start.line === line).map((x) => x.tag);
    const head = heads.filter((x) => x.position.start.line < line).pop();
    if (!tags.includes("#task") && !tags.includes("#question") && !(head && TASKS_HEAD.test(head.heading.trim()))) continue;
    const item: Item = { file, line, raw, date, links: lineLinks(app, cache, file, line), tags, kind: tags.includes("#question") ? "question" : "task", due: dueDate(raw) ?? "", priority: "", time: "", text: taskText(raw).replace(/(^|\s)#(task|question)\b/g, " ").trim() };
    if (item.text) g.tasks.push(item);
  }
}

/** The note and everything filed below it. */
export function subtree(g: Graph, path: string): Set<string> {
  const seen = new Set<string>([path]);
  for (const p of seen) for (const c of g.children.get(p) ?? []) seen.add(c);
  return seen;
}

export const within = (i: Item, set: Set<string>) => set.has(i.file.path) || i.links.some((l) => set.has(l));

export const childrenOf = (g: Graph, path: string, type?: string) =>
  [...(g.children.get(path) ?? [])].map((p) => g.nodes.get(p)!).filter((n) => !type || n.type === type)
    .sort((a, b) => a.file.basename.localeCompare(b.file.basename));

export const ofType = (g: Graph, type: string) =>
  [...g.nodes.values()].filter((n) => n.type === type).sort((a, b) => a.file.basename.localeCompare(b.file.basename));

/** Walk up to the area that a note belongs to. */
export function areaOf(g: Graph, path: string): Node | null {
  const seen = new Set<string>([path]);
  for (const p of seen) {
    const n = g.nodes.get(p);
    if (n?.type === "area") return n;
    n?.up.forEach((u) => seen.add(u));
  }
  return null;
}

/** The latest log or dated note below a note. */
export function lastActivity(g: Graph, set: Set<string>): string {
  let last = "";
  for (const l of g.logs) if (l.date > last && within(l, set)) last = l.date;
  for (const p of set) {
    const n = g.nodes.get(p)!;
    if (/^(meeting|work-session)$/.test(n?.type) && n.date > last) last = n.date;
  }
  return last;
}
