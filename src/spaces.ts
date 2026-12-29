import { Graph, Item, Node, isDone, slug } from "./graph";
import { Space, SUPER } from "./config";
import { moment } from "./vault";
import { t } from "./i18n";
import { Resolve, areaColor, isLifeArea, lifeArea, lifeAreas } from "./areas";

export interface Section { title: string; icon: string; notes?: Node[]; tasks?: Item[]; detail?: Map<Node, string>; tone?: Map<Node, string> }

/** Match whole words and phrases, including wiki targets, aliases and folder names. */
function matcher(csv: string) {
  const terms = csv.split(",").map(slug).filter(Boolean);
  return (value: string) => {
    const key = "-" + slug(value) + "-";
    return terms.some(term => key.includes("-" + term + "-"));
  };
}

export function sections(space: Space, filter: string, g: Graph, today: string,
  metadata: (n: Node) => Record<string, unknown>, superMode: boolean, resolve?: Resolve): Section[] {
  const matches = matcher(filter);
  const selected = new Set<string>();
  const kinds = new Map<Node, string>();
  const unfiled = new Set<Node>();
  const dates = new Map<Node, string>();
  const journal: Node[] = [];
  const all = [...g.nodes.values()];
  for (const n of all) {
    const f = metadata(n);
    const kind = [f.type, f.Category, f.category, f.categories].join(" ");
    kinds.set(n, kind);
    if (space === "knowledge" && superMode) {
      const category = [f.Category, f.category, f.categories].flat().some(v => String(v ?? "").trim());
      const loose = !category && (!n.type || n.type === "note") && n.file.path.startsWith(SUPER.sparks + "/");
      if (loose || /^00\s*\+\//.test(n.file.path)) unfiled.add(n);
    }
    if (n.type === "meeting" || (space === "personal" && ["daily", "journal"].includes(n.type))) {
      const date = moment(String(f.date || n.file.basename), ["DD-MM-YYYY", "YYYY-MM-DD"], true);
      dates.set(n, date.isValid() ? date.format("YYYY-MM-DD") : n.date);
      if (n.type !== "meeting") journal.push(n);
    }
    if (matches([n.file.path, kind, f.Subjects, f.Subject, f.up, f.related, f.tags].join(" ")))
      selected.add(n.file.path);
  }
  // Follow parents down, never sideways through every related note.
  for (const path of selected)
    for (const child of g.children.get(path) ?? []) selected.add(child);
  const notes = all.filter(n => selected.has(n.file.path) || (space === "knowledge" && !filter.trim()))
    .sort((a, b) => b.file.stat.mtime - a.file.stat.mtime);
  const newest = (a: Node, b: Node) => dates.get(b)!.localeCompare(dates.get(a)!);
  const group = (title: string, icon: string, test: (n: Node) => boolean): Section =>
    ({ title, icon, notes: notes.filter(test) });
  const projects = group(t("Active projects", "Proyek aktif"), "target",
    n => n.type === "project" && !isDone(n.status) && !["planned", "on-hold", "paused", "waiting"].includes(slug(n.status)));
  if (space === "knowledge") {
    const atomic = matcher("atomic");
    const sources = matcher("source, sources, clippings, videos");
    const inbox = matcher("inbox, kotak masuk");
    return [
      // A life area is a responsibility, not a topic.
      group(t("Subjects & hubs", "Subjek & hub"), "network", n => n.type === "hub" || (superMode && n.type === "area" && !isLifeArea(metadata(n)))),
      group("Atomic", "brain", n => n.type !== "category" && atomic(kinds.get(n)!)),
      group(t("Sources", "Sumber"), "book", n => n.type === "source" || (n.type !== "category" && sources(kinds.get(n)!))),
      group(t("Inbox", "Kotak masuk"), "inbox", n => unfiled.has(n) || inbox([n.file.path, kinds.get(n), n.status].join(" "))),
    ];
  }
  const topics = group(t("Subjects & hubs", "Subjek & hub"), "network",
    n => n.type === "hub" || (superMode && n.file.path.startsWith(SUPER.subjects + "/")));
  const isNote = (n: Node) => !["area", "hub", "category", "task", "project", "daily", "journal", "meeting"].includes(n.type);
  if (space === "personal") {
    const area = matcher("area, life areas");
    // Life area notes all show, whatever the filter: one that is also Work stays a part of personal life.
    const life = lifeAreas(g, metadata);
    const areas: Section = life.length
      ? { title: t("Life areas", "Area hidup"), icon: "compass", notes: life, detail: new Map(life.map(n => {
        const a = lifeArea(g, metadata, n, resolve);
        return [n, [t(`${a.projects.length} projects`, `${a.projects.length} proyek`), t(`${a.tasks.length} tasks`, `${a.tasks.length} tugas`), t(`${a.notes.length} notes`, `${a.notes.length} catatan`)].join(" · ")];
      })), tone: new Map(life.map(n => [n, areaColor(metadata(n))])) }
      : group(t("Life areas", "Area hidup"), "compass", n => area(kinds.get(n)!) || (!superMode && n.type === "area"));
    return [
      areas,
      projects,
      // A subject can identify a practice even when the title only names a technique.
      group(t("Training, habits & personal notes", "Latihan, kebiasaan & catatan pribadi"), "activity", isNote),
      topics,
      { title: t("Journal", "Jurnal"), icon: "notebook", notes: journal.sort(newest) },
    ];
  }
  const tasks = g.tasks.filter(i => selected.has(i.file.path) || i.links.some(p => selected.has(p)) || matches(i.tags.join(" ")))
    .sort((a, b) => (a.due || "~").localeCompare(b.due || "~"));
  const waiting = (i: Item) => ["waiting", "menunggu"].includes(slug(i.node?.status ?? "")) || i.tags.includes("#waiting");
  const meetings = group(t("Meetings", "Rapat"), "users", n => n.type === "meeting");
  meetings.notes!.sort(newest);
  return [
    { title: t("Due now", "Jatuh tempo"), icon: "calendar-clock", tasks: tasks.filter(i => !waiting(i) && i.due && i.due <= today) },
    projects,
    { title: t("Next actions", "Langkah berikut"), icon: "list-checks", tasks: tasks.filter(i => !waiting(i) && (!i.due || i.due > today)) },
    { title: t("Waiting", "Menunggu"), icon: "hourglass", tasks: tasks.filter(waiting) },
    meetings,
    topics,
    group(t("Work notes", "Catatan kerja"), "notebook", n => isNote(n) || n.type === "journal"),
  ];
}
