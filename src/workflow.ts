import { Keymap, Menu, Notice, TFile, getIcon, setIcon } from "obsidian";
import { Field, Widget, WidgetType, button, embed, empty } from "./widgets";
import { areaColor, isLifeArea, lifeArea, recentRating } from "./areas";
import { Graph, Item, Node, areaOf, childrenOf, graph, isDone, label, lastActivity, ofType, slug, subtree, within } from "./graph";
import { Metric, SUPER, inRoot, isSuper, metrics, showMetric, templatesFolder } from "./config";
import { CreateModal, KINDS, Kind, addLog, openPeriodNote, periodPath } from "./create";
import { DayEntry, PERIOD_FORMAT, Period, appendToSection, completeTask, dailyRollup, inFolder, moment, splitPaths } from "./vault";
import { InputSuggest } from "./suggest";
import { relative, t } from "./i18n";

type Day = ReturnType<typeof moment>;
type State<T> = Widget & { s?: T };

const PERIODS = (): Record<Period, string> => ({ day: t("Day", "Hari"), week: t("Week", "Minggu"), month: t("Month", "Bulan"), quarter: t("Quarter", "Kuartal"), year: t("Year", "Tahun") });
const periodField = (d: Period): Field => ({ key: "period", kind: "select", name: t("Period", "Periode"), default: d, options: PERIODS() });
const periodOf = (w: Widget, d: Period): Period => (w.cfg.opts.period in PERIOD_FORMAT ? w.cfg.opts.period : d);
const underField = (): Field => ({ key: "under", kind: "file", exts: ["md"], name: t("Only below this note", "Hanya di bawah catatan ini"), desc: t("An area, hub or project. Leave empty for everything.", "Area, hub, atau proyek. Kosongkan untuk semuanya.") });
const underSet = (w: Widget, g: Graph) => (w.cfg.opts.under ? subtree(g, w.cfg.opts.under) : null);
const iso = (d: Day) => d.format("YYYY-MM-DD");
/** The wheel of life, as in the reviews of Construct By Dee. */
const WHEEL = "Health, Wealth, Career, Social, Growth, Leisure, Environment";
/** Wiki links as plain words, for places where a link cannot go. */
const plain = (s: string) => s.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
const ago = (d: string) => {
  if (!d) return "—";
  const n = moment().startOf("day").diff(moment(d), "days");
  return n === 0 ? t("today", "hari ini") : n === 1 ? t("yesterday", "kemarin") : relative(-n, "day");
};

function segment(w: Widget, el: HTMLElement, options: Record<string, string>, value: string, pick: (v: string) => void) {
  const box = el.createDiv({ cls: "sbd-seg", attr: { role: "group" } });
  for (const [k, l] of Object.entries(options)) {
    const b = box.createEl("button", { text: l, cls: k === value ? "is-on" : "", attr: { "aria-pressed": String(k === value) } });
    w.scope.registerDomEvent(b, "click", () => pick(k));
  }
}

const AREA_LOOK: Record<string, [string, string]> = {
  health: ["heart-pulse", "red"], kesehatan: ["heart-pulse", "red"], wealth: ["wallet", "green"], keuangan: ["wallet", "green"],
  career: ["briefcase", "blue"], karier: ["briefcase", "blue"], social: ["users", "orange"], sosial: ["users", "orange"],
  "personal-development": ["sprout", "cyan"], "pengembangan-diri": ["sprout", "cyan"], leisure: ["palette", "pink"], rekreasi: ["palette", "pink"],
  environment: ["house", "yellow"], lingkungan: ["house", "yellow"],
};
function look(w: Widget, area: Node | null): { icon: string; color: string } {
  if (!area) return { icon: "circle", color: "var(--text-muted)" };
  const fm = w.app.metadataCache.getFileCache(area.file)?.frontmatter ?? {};
  const [i, c] = AREA_LOOK[slug(label(area.file))] ?? ["circle", "purple"];
  const color = /^[a-z]+$/.test(String(fm.color ?? "")) ? fm.color : c;
  return { icon: fm.icon && getIcon(String(fm.icon)) ? String(fm.icon) : i, color: `var(--color-${color})` };
}
/** Area icons and tags use a slug, so find the area by it. */
const areaByTag = (g: Graph, i: Item) => {
  const tag = i.tags.find((x) => x.startsWith("#area/"))?.slice(6);
  return (tag && ofType(g, "area").find((a) => slug(label(a.file)) === tag)) || i.links.map((l) => areaOf(g, l)).find(Boolean) || null;
};

async function finish(w: Widget, i: Item) {
  if (i.node) {
    await w.app.fileManager.processFrontMatter(i.file, (fm) => { fm.status = "done"; fm.completedDate = iso(moment()); });
  } else await completeTask(w.app, i);
}

export async function taskRow(w: Widget, el: HTMLElement, i: Item, source = true) {
  const today = iso(moment());
  const row = el.createDiv({ cls: "sbd-task" });
  const box = row.createEl("input", { type: "checkbox", cls: "task-list-item-checkbox", attr: { "aria-label": t(`Complete: ${plain(i.text)}`, `Selesaikan: ${plain(i.text)}`) } });
  w.scope.registerDomEvent(box, "click", () => { box.disabled = true; void finish(w, i); });
  const main = row.createDiv({ cls: "sbd-task-main" });
  const line = main.createDiv({ cls: "sbd-task-text" });
  if (i.kind === "question") setIcon(line.createSpan({ cls: "sbd-q", attr: { "aria-label": t("Question", "Pertanyaan") } }), "circle-help");
  if (i.node) w.fileLink(line, i.file, undefined, i.text);
  else await w.md(i.text || "…", line.createDiv());
  const meta = main.createDiv({ cls: "sbd-muted" });
  if (i.priority) meta.createSpan({ text: i.priority });
  if (source) {
    const parent = i.node ? i.links.map((l) => w.app.vault.getFileByPath(l)).find(Boolean) : i.file;
    if (parent) w.fileLink(meta, parent, i.node ? undefined : i.line);
  }
  if (!meta.childElementCount) meta.remove();
  if (i.due) row.createDiv({ cls: `sbd-muted sbd-due ${i.due < today ? "is-overdue" : i.due === today ? "is-today" : ""}`, text: i.due === today ? t("Today", "Hari ini") : moment(i.due).format("ddd D MMM") });
}

async function logRow(w: Widget, el: HTMLElement, g: Graph, i: Item, showDate: boolean) {
  const row = el.createDiv({ cls: "sbd-log" });
  row.style.setProperty("--sbd-area", look(w, areaByTag(g, i)).color);
  const when = row.createDiv({ cls: "sbd-muted sbd-log-when" });
  w.fileLink(when, i.file, i.line, showDate ? i.date : i.time || "—");
  const main = row.createDiv({ cls: "sbd-log-main" });
  await w.md(i.text || "…", main.createDiv({ cls: "sbd-task-text" }));
  const links = main.createDiv({ cls: "sbd-muted sbd-log-links" });
  for (const l of i.links) { const f = w.app.vault.getFileByPath(l); if (f) w.fileLink(links, f); }
  for (const tag of i.tags) if (tag.startsWith("#log/")) links.createSpan({ text: tag.slice(5) });
}

/** A list with a heading, a count and a "show all" button. */
async function block<T>(w: Widget, el: HTMLElement, icon: string, title: string, items: T[], max: number, row: (el: HTMLElement, x: T) => unknown, add?: Kind, parent?: TFile) {
  if (!items.length && !add) return;
  const box = el.createDiv({ cls: "sbd-block" });
  const head = box.createDiv({ cls: "sbd-block-head" });
  setIcon(head.createSpan(), icon);
  head.createSpan({ cls: "sbd-title", text: title });
  head.createSpan({ cls: "sbd-count", text: String(items.length) });
  if (add) button(w, head, "plus", t(`New ${KINDS[add].name().toLowerCase()}`, `${KINDS[add].name()} baru`), () => new CreateModal(w.app, add, parent).open());
  const list = box.createDiv();
  for (const x of items.slice(0, max)) await row(list, x);
  if (items.length > max) {
    const more = box.createEl("button", { cls: "sbd-text-btn", text: t(`Show all ${items.length}`, `Tampilkan semua ${items.length}`) });
    w.scope.registerDomEvent(more, "click", async () => { more.remove(); for (const x of items.slice(max)) await row(list, x); });
  }
}

function noteRow(w: Widget, el: HTMLElement, n: Node) {
  const row = el.createDiv({ cls: "sbd-log" });
  row.createDiv({ cls: "sbd-muted sbd-log-when", text: n.date });
  const main = row.createDiv({ cls: "sbd-log-main" });
  w.fileLink(main, n.file, undefined, label(n.file));
  if (n.summary) main.createDiv({ cls: "sbd-muted", text: plain(n.summary) });
}

async function detail(w: Widget, el: HTMLElement, g: Graph, node: Node) {
  const set = subtree(g, node.file.path);
  const tasks = g.tasks.filter((i) => within(i, set) || (i.node && set.has(i.file.path)));
  const logs = g.logs.filter((i) => i.links.some((l) => set.has(l)));
  const below = [...set].filter((p) => p !== node.file.path).map((p) => g.nodes.get(p)!).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
  const structure = ["area", "hub", "project", "task", "daily"];
  const cols = el.createDiv({ cls: "sbd-cols" });
  const a = cols.createDiv(), b = cols.createDiv();
  await block(w, a, "circle-check", t("Tasks", "Tugas"), tasks, 8, (x, i) => taskRow(w, x, i, false), "task", node.type === "area" ? undefined : node.file);
  await block(w, a, "scroll-text", t("Logs", "Log"), logs, 5, (x, i) => logRow(w, x, g, i, true));
  const related = [...g.nodes.values()].filter((n) => !set.has(n.file.path) && (n.related.includes(node.file.path) || node.related.includes(n.file.path)));
  await block(w, a, "link", t("Related notes", "Catatan terkait"), related, 5, (x, n) => noteRow(w, x, n));
  const parent = node.type === "area" ? undefined : node.file;
  await block(w, b, "users", t("Meetings", "Rapat"), below.filter((n) => n.type === "meeting"), 5, (x, n) => noteRow(w, x, n), "meeting", parent);
  await block(w, b, "monitor", t("Work sessions", "Sesi kerja"), below.filter((n) => n.type === "work-session"), 5, (x, n) => noteRow(w, x, n), "work-session", parent);
  await block(w, b, "folder", t("Child notes", "Catatan turunan"), below.filter((n) => ![...structure, "meeting", "work-session", "source", "person"].includes(n.type)), 6, (x, n) => noteRow(w, x, n), "note", node.file);
  await block(w, b, "book", t("Sources", "Sumber"), below.filter((n) => n.type === "source"), 5, (x, n) => noteRow(w, x, n));
  await block(w, b, "user", t("People", "Orang"), below.filter((n) => n.type === "person"), 5, (x, n) => noteRow(w, x, n));
}

/** Average of one metric over the days that have it. */
const average = (days: DayEntry[], key: string) => {
  const v = days.map((d) => num(d.fm[key])).filter((x): x is number => x !== null);
  return v.length ? { mean: v.reduce((a, b) => a + b, 0) / v.length, n: v.length } : null;
};
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

const rangeOf = (date: Day, p: Period) => ({ start: date.clone().startOf(p), end: date.clone().endOf(p) });
const titleOf = (date: Day, p: Period) =>
  p === "day" ? date.format("dddd, D MMMM YYYY")
    : p === "week" ? `${date.clone().startOf("week").format("D MMM")} – ${date.clone().endOf("week").format("D MMM YYYY")}`
    : date.format(p === "month" ? "MMMM YYYY" : p === "quarter" ? "[Q]Q YYYY" : "YYYY");
const shortOf = (d: Day, p: Period) => d.format(p === "day" ? "ddd D" : p === "week" ? "[W]ww" : p === "month" ? "MMM" : p === "quarter" ? "[Q]Q" : "YYYY");
const PAGES: Record<Period, string> = { day: "Today", week: "Week", month: "Month", quarter: "Quarter", year: "Year" };

/** Colors for values with a sign: red below zero, gray at zero, green above. */
function tone(m: Metric, v: number) {
  const mid = m.min < 0 ? 0 : m.min;
  const far = v >= mid ? m.max - mid : mid - m.min;
  const k = far ? Math.min(1, Math.abs(v - mid) / far) : 0;
  if (m.min >= 0) return `color-mix(in srgb, var(--color-blue) ${Math.round(20 + 75 * k)}%, var(--background-modifier-border))`;
  if (k === 0) return "var(--background-modifier-border-hover)";
  return `color-mix(in srgb, var(--color-${v > 0 ? "green" : "red"}) ${Math.round(35 + 60 * k)}%, var(--background-secondary))`;
}

const NAV = () => [
  `## ${t("Journal", "Jurnal")}`, `${t("Today", "Hari ini")} | sun | Today`, `${t("This week", "Minggu ini")} | calendar | Week`, `${t("This month", "Bulan ini")} | calendar-days | Month`, `${t("This year", "Tahun ini")} | chart-no-axes-column | Year`,
  `## ${t("Life", "Hidup")}`, `Areas | pie-chart | Areas`, `${t("Projects", "Proyek")} | target | Projects`, `${t("Tasks", "Tugas")} | square-check | Tasks`, `${t("Health", "Kesehatan")} | heart | Health`,
  `## ${t("Library", "Pustaka")}`, `${t("People", "Orang")} | users | People`, `${t("Sources", "Sumber")} | book | Sources`,
  `## ${t("System", "Sistem")}`, `${t("Search", "Pencarian")} | search | cmd:global-search:open`, `${t("Log search", "Cari log")} | scroll-text | Logs`, `${t("Modified last", "Terakhir diubah")} | clock | Recent`,
].join("\n");

/** A dashboard named in a link is looked up beside the one that is open, so links work wherever the dashboards live. */
export const sibling = (w: Pick<Widget, "app" | "sourcePath">, name: string) => {
  // A dashboard opened from a Backup folder still links to the current ones, never to the old copies beside it.
  const dir = (w.sourcePath.includes("/") ? w.sourcePath.slice(0, w.sourcePath.lastIndexOf("/") + 1) : "").replace(/Backup [^/]*\/$/, "");
  return w.app.vault.getFileByPath(`${dir}${name}.brain`) ? `${dir}${name}.brain` : dashboardPath(name);
};
export const dashboardPath = (name: string) => (isSuper() ? `${SUPER.dashboards}/${name}.brain` : inRoot(`Dashboards/${name}.brain`));

export const workflow: WidgetType[] = [
  {
    type: "nav", icon: "panel-left", size: [2, 8], live: true, side: true,
    name: () => t("Sidebar", "Sidebar"),
    desc: () => t("Links to your dashboards, beside the grid", "Tautan ke dashboard Anda, di samping grid"),
    fields: () => [{ key: "items", kind: "area", name: t("Items", "Isi"), desc: t("One per line: name | icon | dashboard, file or cmd:command-id. Start a section with ##.", "Satu per baris: nama | ikon | dashboard, berkas, atau cmd:id-perintah. Awali bagian dengan ##."), default: NAV() }],
    render(w, el) {
      let list: HTMLElement = el;
      const closed = ((w as State<Set<string>>).s ??= new Set());
      for (const line of String(w.cfg.opts.items ?? NAV()).split("\n")) {
        if (!line.trim()) continue;
        if (line.startsWith("##")) {
          const title = line.replace(/^#+\s*/, "");
          const d = el.createEl("details", { cls: "sbd-nav-group" });
          d.open = !closed.has(title);
          d.createEl("summary", { text: title });
          w.scope.registerDomEvent(d, "toggle", () => void (d.open ? closed.delete(title) : closed.add(title)));
          list = d;
          continue;
        }
        const [name, icon, target = ""] = line.split("|").map((x) => x.trim());
        const path = /\.\w+$/.test(target) ? target : sibling(w, target);
        const b = list.createEl("button", { cls: "sbd-nav" });
        if (!w.host.inSpace && path === w.sourcePath) { b.addClass("is-active"); b.setAttribute("aria-current", "page"); }
        setIcon(b.createSpan(), getIcon(icon ?? "") ? icon : "circle");
        b.createSpan({ text: name });
        w.scope.registerDomEvent(b, "click", (e) => {
          if (target.startsWith("cmd:")) {
            if (!(w.app as any).commands.executeCommandById(target.slice(4))) new Notice(t("This command is not available right now.", "Perintah ini sedang tidak tersedia."));
          } else w.host.go(path, e);
        });
      }
    },
  },
  {
    type: "journal", icon: "notebook-pen", size: [12, 3], live: true, auto: true,
    name: () => t("Journal header", "Kepala jurnal"),
    desc: () => t("Moves through days, weeks, months or years, with your metrics", "Berpindah hari, minggu, bulan, atau tahun, beserta metrik Anda"),
    fields: () => [periodField("day")],
    async render(w, el) {
      const p = periodOf(w, "day");
      const date = w.host.date;
      const { start, end } = rangeOf(date, p);
      const step = (n: number) => () => w.host.setDate(date.clone().add(n, p));
      el.createDiv({ cls: "sbd-greet-title", text: titleOf(date, p) });
      const pills = el.createDiv({ cls: "sbd-pills" });
      const pill = (text: string, fn: (e: MouseEvent) => void, tip = "") => {
        const b = pills.createEl("button", { cls: "sbd-pill", text, attr: tip ? { "aria-label": tip } : {} });
        w.scope.registerDomEvent(b, "click", fn);
      };
      pill(`‹ ${shortOf(start.clone().subtract(1, p), p)}`, step(-1), t("Previous", "Sebelumnya"));
      const ups: Partial<Record<Period, Period>> = { day: "week", week: "month", month: "year", quarter: "year" };
      const up = ups[p];
      if (up) pill(titleOf(date, up), (e) => w.host.go(sibling(w, PAGES[up]), e, date.clone()));
      pill(`${shortOf(start.clone().add(1, p), p)} ›`, step(1), t("Next", "Berikutnya"));
      if (!moment().isBetween(start, end, undefined, "[]")) pill(t("Now", "Sekarang"), () => w.host.setDate(moment()));
      const exists = !!w.app.vault.getFileByPath(periodPath(w.app, p, start));
      pill(exists ? t("Open note", "Buka catatan") : t("Create note", "Buat catatan"), async (e) => {
        try { await w.app.workspace.getLeaf(Keymap.isModEvent(e) || "tab").openFile(await openPeriodNote(w.app, p, start)); }
        catch (err) { new Notice((err as Error).message); }
      });

      const strip = el.createDiv({ cls: "sbd-pills sbd-strip" });
      const days = await dailyRollup(w.app, start, p, "summary");
      if (p === "day") {
        for (const m of metrics()) {
          const l = strip.createEl("label", { cls: "sbd-metric" });
          l.createSpan({ text: m.label });
          const i = l.createEl("input", { type: "number", attr: { min: m.min, max: m.max, step: m.min < 0 ? 1 : 0.5, placeholder: "–" } });
          i.value = String(num(days[0]?.fm[m.key]) ?? "");
          w.scope.registerDomEvent(i, "change", async () => {
            if (i.value !== "" && !i.checkValidity() && (+i.value < m.min || +i.value > m.max)) {
              new Notice(t(`${m.label} goes from ${m.min} to ${m.max}.`, `${m.label} berkisar dari ${m.min} sampai ${m.max}.`));
              i.value = String(num(days[0]?.fm[m.key]) ?? "");
              return;
            }
            const v = i.value === "" ? null : Number(i.value);
            const f = await openPeriodNote(w.app, "day", date);
            await w.app.fileManager.processFrontMatter(f, (fm) => { fm[m.key] = v; });
          });
        }
      } else {
        const g = await graph(w.app);
        for (const m of metrics()) {
          const a = average(days, m.key);
          if (a) { const s = strip.createSpan({ cls: "sbd-metric" }); s.createSpan({ text: m.label }); s.createEl("b", { text: showMetric(m, a.mean) }); }
        }
        const s = strip.createSpan({ cls: "sbd-metric" });
        s.createSpan({ text: t("Logs", "Log") });
        s.createEl("b", { text: String(g.logs.filter((l) => l.date >= iso(start) && l.date <= iso(end)).length) });
      }
    },
  },
  {
    type: "section", icon: "heading", size: [6, 4], live: true, auto: true,
    name: () => t("Journal section", "Bagian jurnal"),
    desc: () => t("One heading of the daily, weekly, monthly or yearly note, such as Focus or Plan", "Satu heading dari catatan harian, mingguan, bulanan, atau tahunan, misalnya Fokus atau Rencana"),
    fields: () => [periodField("day"), { key: "heading", kind: "text", name: "Heading", default: t("Focus", "Fokus"), desc: t("Leave empty for the whole note.", "Kosongkan untuk seluruh catatan.") }],
    async render(w, el) {
      const p = periodOf(w, "day");
      const f = w.app.vault.getFileByPath(periodPath(w.app, p, w.host.date));
      const heading = String(w.cfg.opts.heading ?? "").trim();
      const open = async (e: MouseEvent) => {
        const note = await openPeriodNote(w.app, p, w.host.date);
        await w.app.workspace.getLeaf(Keymap.isModEvent(e) || "tab").openFile(note);
        if (heading) await w.app.workspace.openLinkText(`${note.path}#${heading}`, "");
      };
      const has = f && (!heading || w.app.metadataCache.getFileCache(f)?.headings?.some((h) => h.heading === heading));
      if (has) await embed(w, el, f.path, heading, "heading");
      // An embed of an empty heading shows nothing, so always offer a way to write.
      const b = el.createEl("button", { cls: "sbd-text-btn", text: has ? t("Write in note", "Tulis di catatan") : f ? t(`Add "${heading}" to the note`, `Tambahkan "${heading}" ke catatan`) : t("Create note", "Buat catatan") });
      w.scope.registerDomEvent(b, "click", async (e) => {
        try {
          // A note made before the heading was in the template gets it at the end, then opens there.
          if (f && heading && !has) await w.app.vault.process(f, (text) => `${text.replace(/\n*$/, "")}\n\n## ${heading}\n\n`);
          await open(e);
        } catch (err) { new Notice((err as Error).message); }
      });
    },
  },
  {
    type: "pages", icon: "notebook-pen", size: [7, 6], live: true, auto: true,
    name: () => t("Journal pages", "Halaman jurnal"),
    desc: () => t("Several headings of the note in one column; only the ones you wrote in show", "Beberapa heading catatan dalam satu kolom; hanya yang sudah diisi yang tampil"),
    fields: () => [periodField("day"), { key: "headings", kind: "text", name: "Headings", default: "Morning Pages, Evening Pages, Pictures", desc: t("Separated by commas.", "Pisahkan dengan koma.") }],
    async render(w, el) {
      const p = periodOf(w, "day");
      const f = w.app.vault.getFileByPath(periodPath(w.app, p, w.host.date));
      const list = String(w.cfg.opts.headings ?? "").split(",").map((h) => h.trim()).filter(Boolean);
      const heads = f ? w.app.metadataCache.getFileCache(f)?.headings ?? [] : [];
      const text = f ? await w.app.vault.cachedRead(f) : "";
      // What a heading holds, up to the next heading at its level or above, less empty bullets and template code.
      const body = (name: string) => {
        const i = heads.findIndex((h) => h.heading === name);
        if (i < 0) return null;
        const h = heads[i], next = heads.slice(i + 1).find((n) => n.level <= h.level);
        return text.slice(h.position.end.offset, next ? next.position.start.offset : text.length)
          .replace(/<%[\s\S]*?%>/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^([-*+]|\d+\.)(\s*\[.\])?$/.test(l) && !/^-{3,}$/.test(l)).length > 0;
      };
      const write = async (e: MouseEvent, name: string) => {
        try {
          if (f && body(name) === null) await w.app.vault.process(f, (x) => `${x.replace(/\n*$/, "")}\n\n## ${name}\n\n`);
          const note = await openPeriodNote(w.app, p, w.host.date);
          await w.app.workspace.getLeaf(Keymap.isModEvent(e) || "tab").openFile(note);
          await w.app.workspace.openLinkText(`${note.path}#${name}`, "");
        } catch (err) { new Notice((err as Error).message); }
      };
      const empty: string[] = [];
      for (const name of list) {
        if (!f || !body(name)) { empty.push(name); continue; }
        const part = el.createDiv({ cls: "sbd-page" });
        await embed(w, part.createDiv(), f.path, name, "heading");
        const b = part.createEl("button", { cls: "sbd-text-btn", text: t("Write in note", "Tulis di catatan") });
        w.scope.registerDomEvent(b, "click", (e) => void write(e, name));
      }
      if (!empty.length) return;
      // The empty ones wait as a quiet row of buttons, so nothing takes room until it is written.
      const row = el.createDiv({ cls: "sbd-page-add" });
      for (const name of empty) {
        const b = row.createEl("button", { cls: "sbd-chip", text: `+ ${name}` });
        w.scope.registerDomEvent(b, "click", (e) => void write(e, name));
      }
    },
  },
  {
    type: "logentry", icon: "square-plus", size: [6, 4], auto: true,
    name: () => t("Add log", "Tambah log"),
    desc: () => t("Log what you did in the daily note, linked to where it belongs", "Catat kegiatan di catatan harian, ditautkan ke tempatnya"),
    fields: () => [],
    async render(w, el) {
      const links: TFile[] = [];
      const top = el.createDiv({ cls: "sbd-logform" });
      const time = top.createEl("input", { type: "time", attr: { "aria-label": t("Time", "Waktu") } });
      time.value = moment().format("HH:mm");
      let touched = false;
      w.scope.registerDomEvent(time, "input", () => { touched = true; });
      const kind = top.createEl("input", { type: "text", attr: { placeholder: t("Kind, e.g. run", "Jenis, mis. lari"), "aria-label": t("Kind of log", "Jenis log") } });
      // The Schema's log line has no kind.
      if (isSuper()) kind.hide();
      const day = top.createEl("input", { type: "date", cls: "sbd-logdate", attr: { "aria-label": t("Date of the log", "Tanggal log") } });
      day.value = iso(w.host.date);
      const find = top.createEl("input", { type: "text", attr: { placeholder: isSuper() ? t("Link any note…", "Tautkan catatan apa saja…") : t("Link a project, hub, person…", "Tautkan proyek, hub, orang…"), "aria-label": t("Link", "Tautan") } });
      const chips = el.createDiv({ cls: "sbd-pills" });
      const area = el.createEl("textarea", { attr: { rows: 2, placeholder: t("What happened?", "Apa yang terjadi?"), "aria-label": t("What happened?", "Apa yang terjadi?") } });
      const g = () => graph(w.app);
      const kinds = isSuper() ? ["project", "area", "source", "note", "journal"] : ["project", "hub", "area", "person", "task", "meeting", "work-session", "source", "note"];
      let choices: { value: string; label: string }[] = [];
      const load = async () => {
        if (isSuper()) {
          // Any note can carry a log, newest first; templates, dashboards and backups cannot.
          const skip = [templatesFolder(), SUPER.dashboards, "04 x/Backups", "04 x/Attachment"];
          const files = w.app.vault.getMarkdownFiles().filter((f) => !skip.some((d) => f.path.startsWith(d + "/")))
            .sort((a, b) => b.stat.mtime - a.stat.mtime);
          const seen = new Map<string, number>();
          for (const f of files) seen.set(f.basename, (seen.get(f.basename) ?? 0) + 1);
          // Two notes of one name tell themselves apart by their folder.
          choices = files.map((f) => ({ value: f.path, label: (seen.get(f.basename) ?? 0) > 1 ? `${f.basename} · ${f.parent?.path ?? ""}` : f.basename }));
          return;
        }
        const x = await g();
        choices = kinds.flatMap((k) => ofType(x, k)).filter((n) => !isDone(n.status)).map((n) => ({ value: n.file.path, label: n.file.basename }));
      };
      await load();
      w.scope.registerDomEvent(find, "focus", () => void load());
      const draw = () => {
        chips.empty();
        links.forEach((f, i) => {
          const c = chips.createEl("button", { cls: "sbd-pill", text: `${f.basename} ×`, attr: { "aria-label": t(`Remove ${f.basename}`, `Hapus ${f.basename}`) } });
          c.addEventListener("click", () => { links.splice(i, 1); draw(); });
        });
      };
      new InputSuggest(w.app, find, () => choices, (path) => {
        const f = w.app.vault.getFileByPath(path);
        if (f && !links.includes(f)) links.push(f);
        find.value = "";
        draw();
      });
      const foot = el.createDiv({ cls: "sbd-capture-foot" });
      const to = foot.createSpan({ cls: "sbd-muted" });
      const where = () => to.setText(`→ ${day.value || iso(w.host.date)}`);
      where();
      w.scope.registerDomEvent(day, "input", where);
      const save = foot.createEl("button", { cls: "mod-cta", text: t("Add log", "Tambah log") });
      const submit = async () => {
        if (save.disabled || (!area.value.trim() && !links.length)) return;
        save.disabled = true;
        try {
          const at = touched && time.value ? time.value : moment().format("HH:mm");
          const when = day.value ? moment(day.value, "YYYY-MM-DD", true) : w.host.date;
          await addLog(w.app, when.isValid() ? when : w.host.date, at, area.value, links, kind.value);
          if (day.value !== iso(w.host.date)) new Notice(t(`Logged in the note of ${when.format("D MMM YYYY")}.`, `Dicatat di catatan ${when.format("D MMM YYYY")}.`));
          area.value = kind.value = "";
          links.length = 0;
          touched = false;
          time.value = moment().format("HH:mm");
          draw();
        } catch (e) {
          console.error("DIVERDECK", e);
          new Notice(t(`Could not save: ${(e as Error).message}`, `Gagal menyimpan: ${(e as Error).message}`));
        } finally { save.disabled = false; area.focus(); }
      };
      w.scope.registerDomEvent(save, "click", () => void submit());
      w.submitKey(area, submit);
    },
  },
  {
    type: "write", icon: "pencil-line", size: [7, 6], live: true, auto: true,
    name: () => t("Write in a section", "Tulis di bagian"),
    desc: () => t("Shows one heading of the daily note and adds what you type to it, without opening the note", "Menampilkan satu heading catatan harian dan menambahkan yang Anda ketik ke sana, tanpa membuka catatannya"),
    fields: () => [periodField("day"), { key: "heading", kind: "text", name: "Heading", default: "Daily Note" }],
    async render(w, el) {
      const p = periodOf(w, "day");
      const heading = String(w.cfg.opts.heading ?? "").trim() || "Daily Note";
      const f = w.app.vault.getFileByPath(periodPath(w.app, p, w.host.date));
      // What you are typing survives the redraw a change to the note brings.
      const s = ((w as State<{ draft: string }>).s ??= { draft: "" });
      const has = f && w.app.metadataCache.getFileCache(f)?.headings?.some((h) => h.heading === heading);
      if (has) await embed(w, el.createDiv({ cls: "sbd-write-shown" }), f.path, heading, "heading");
      const area = el.createEl("textarea", { attr: { rows: 3, placeholder: t(`Write in ${heading}…`, `Tulis di ${heading}…`), "aria-label": heading } });
      area.value = s.draft;
      w.scope.registerDomEvent(area, "input", () => { s.draft = area.value; });
      const foot = el.createDiv({ cls: "sbd-capture-foot" });
      const go = foot.createEl("button", { cls: "sbd-text-btn", text: t("Open note", "Buka catatan") });
      w.scope.registerDomEvent(go, "click", async (e) => {
        const note = await openPeriodNote(w.app, p, w.host.date);
        await w.app.workspace.getLeaf(Keymap.isModEvent(e) || "tab").openFile(note);
        await w.app.workspace.openLinkText(`${note.path}#${heading}`, "");
      });
      const save = foot.createEl("button", { cls: "mod-cta", text: t("Add", "Tambah") });
      const submit = async () => {
        // Each line becomes a bullet, as you would write it in the note.
        const lines = area.value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => (/^([-*+]|\d+\.)\s/.test(l) ? l : `- ${l}`));
        if (save.disabled || !lines.length) return;
        save.disabled = true;
        try {
          const note = await openPeriodNote(w.app, p, w.host.date);
          await w.app.vault.process(note, (d) => appendToSection(d, heading, lines));
          area.value = s.draft = "";
        } catch (e) {
          console.error("DIVERDECK", e);
          new Notice(t(`Could not save: ${(e as Error).message}`, `Gagal menyimpan: ${(e as Error).message}`));
        } finally { save.disabled = false; area.focus(); }
      };
      w.scope.registerDomEvent(save, "click", () => void submit());
      w.submitKey(area, submit);
    },
  },
  {
    type: "area", icon: "compass", size: [12, 8], live: true, auto: true,
    name: () => t("Life area", "Area hidup"),
    desc: () => t("Projects, tasks, logs and notes under the Subjects a life area note names", "Proyek, tugas, log, dan catatan di bawah Subjects yang dipetakan catatan area hidup"),
    fields: () => [],
    async render(w, el) {
      const g = await graph(w.app);
      const meta = (n: Node) => w.app.metadataCache.getFileCache(n.file)?.frontmatter ?? {};
      const node = g.nodes.get(w.sourcePath);
      if (!node || !isLifeArea(meta(node))) return empty(el, "compass", t("This block shows a life area. Its note needs area-role: life-area and area-subjects.", "Blok ini menampilkan area hidup. Catatannya perlu area-role: life-area dan area-subjects."));
      const a = lifeArea(g, meta, node, (name, from) => w.app.metadataCache.getFirstLinkpathDest(name, from)?.path);
      el.style.setProperty("--sbd-tone", `var(--color-${areaColor(meta(node))})`);
      for (const s of a.strays) el.createDiv({ cls: "sbd-area-warn", text: t(
        `[[${s.name}]] opens ${s.node.file.path}, not the Subject of that name. Write it with its folder: [[${s.subject.file.path.replace(/\.md$/, "")}|${s.name}]].`,
        `[[${s.name}]] membuka ${s.node.file.path}, bukan Subject bernama sama. Tulis dengan foldernya: [[${s.subject.file.path.replace(/\.md$/, "")}|${s.name}]].`) });
      const head = el.createDiv({ cls: "sbd-area-head" });
      const chips = head.createDiv({ cls: "sbd-pills" });
      for (const r of a.roots) w.fileLink(chips.createSpan({ cls: "sbd-pill" }), r.file, undefined, label(r.file));
      if (!a.roots.length) chips.createSpan({ cls: "sbd-muted", text: t("No Subjects mapped yet.", "Belum ada Subject yang dipetakan.") });
      const rating = recentRating(g, meta, node);
      if (rating) head.createDiv({ cls: "sbd-muted", text: t(`Weekly rating ${Math.round(rating.mean * 10) / 10}/10, over the last ${rating.count === 1 ? "rated week" : `${rating.count} rated weeks`}`, `Rating mingguan ${Math.round(rating.mean * 10) / 10}/10, dari ${rating.count} minggu terakhir yang dinilai`) });
      const section = (title: string, icon: string, count: number) => {
        const h = el.createDiv({ cls: "sbd-day-head sbd-area-section" });
        setIcon(h.createSpan(), icon);
        h.createSpan({ text: `${title} (${count})` });
        return el.createDiv({ cls: "sbd-area-list" });
      };
      const more = (box: HTMLElement, total: number, shown: number, next: () => Promise<void>) => {
        if (total <= shown) return;
        const b = box.createEl("button", { cls: "sbd-text-btn", text: t(`Show more (${total - shown})`, `Tampilkan lagi (${total - shown})`) });
        w.scope.registerDomEvent(b, "click", () => { b.remove(); void next(); });
      };
      const projects = section(t("Active projects", "Proyek aktif"), "target", a.projects.length);
      if (!a.projects.length) projects.createDiv({ cls: "sbd-muted", text: t("No active projects.", "Tidak ada proyek aktif.") });
      for (const p of a.projects) {
        const row = projects.createDiv({ cls: "sbd-row" });
        w.fileLink(row, p.file, undefined, label(p.file));
        const bits = [p.status, p.due ? moment(p.due).format("D MMM YYYY") : ""].filter(Boolean).join(" · ");
        if (bits) row.createSpan({ cls: "sbd-muted", text: bits });
      }
      const tasks = section(t("Open tasks", "Tugas terbuka"), "list-checks", a.tasks.length);
      if (!a.tasks.length) tasks.createDiv({ cls: "sbd-muted", text: t("No open tasks.", "Tidak ada tugas terbuka.") });
      let nt = 0;
      const taskBatch = async () => { for (const i of a.tasks.slice(nt, nt + 10)) await taskRow(w, tasks, i); nt += 10; more(tasks, a.tasks.length, nt, taskBatch); };
      await taskBatch();
      const logs = section(t("Recent logs", "Log terbaru"), "scroll-text", a.logs.length);
      if (!a.logs.length) logs.createDiv({ cls: "sbd-muted", text: t("No logs yet.", "Belum ada log.") });
      let nl = 0;
      const logBatch = async () => { for (const l of a.logs.slice(nl, nl + 6)) await logRow(w, logs, g, l, true); nl += 6; more(logs, a.logs.length, nl, logBatch); };
      await logBatch();
      const notes = section(t("Notes", "Catatan"), "notebook", a.notes.length);
      if (!a.notes.length) notes.createDiv({ cls: "sbd-muted", text: t("No notes yet.", "Belum ada catatan.") });
      let nn = 0;
      const noteBatch = async () => {
        for (const n of a.notes.slice(nn, nn + 10)) {
          const row = notes.createDiv({ cls: "sbd-row" });
          w.fileLink(row, n.file, undefined, label(n.file));
          row.createSpan({ cls: "sbd-muted", text: moment(n.file.stat.mtime).format("D MMM YYYY") });
        }
        nn += 10;
        more(notes, a.notes.length, nn, noteBatch);
      };
      await noteBatch();
    },
  },
  {
    type: "logs", icon: "scroll-text", size: [6, 7], live: true, auto: true,
    name: () => t("Logs", "Log"),
    desc: () => t("Log lines from daily notes, colored by area", "Baris log dari catatan harian, diwarnai menurut area"),
    fields: () => [
      { key: "period", kind: "select", name: t("Period", "Periode"), default: "day", options: { ...PERIODS(), all: t("All time", "Semua waktu") } },
      underField(),
      { key: "find", kind: "toggle", name: t("Show search box", "Tampilkan kotak pencarian") },
    ],
    async render(w, el) {
      const s = ((w as State<{ q: string }>).s ??= { q: "" });
      const g = await graph(w.app);
      const all = w.cfg.opts.period === "all";
      const p = periodOf(w, "day");
      const { start, end } = rangeOf(w.host.date, p);
      const set = underSet(w, g);
      const base = g.logs.filter((l) => (all || (l.date >= iso(start) && l.date <= iso(end))) && (!set || l.links.some((x) => set.has(x))));
      const list = createDiv();
      let max = 40, turn = 0;
      const draw = async () => {
        const mine = ++turn;
        const words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
        const found = base.filter((l) => { const hay = `${l.date} ${l.text} ${l.raw}`.toLowerCase(); return words.every((x) => hay.includes(x)); });
        const next = createDiv();
        if (!found.length) empty(next, "scroll-text", s.q ? t("No logs match.", "Tidak ada log yang cocok.") : t("No logs yet.", "Belum ada log."));
        // A day reads from morning to evening. Longer lists start with the latest.
        const order = p === "day" && !all ? [...found].reverse() : found;
        let day = "";
        for (const l of order.slice(0, max)) {
          if ((p !== "day" || all) && l.date !== day) next.createDiv({ cls: "sbd-day-head", text: moment((day = l.date)).format("ddd D MMM YYYY") });
          await logRow(w, next, g, l, false);
        }
        if (mine !== turn) return;
        if (found.length > max) {
          const b = next.createEl("button", { cls: "sbd-text-btn", text: t(`Show more (${found.length - max})`, `Tampilkan lagi (${found.length - max})`) });
          w.scope.registerDomEvent(b, "click", () => { max += 100; void draw(); });
        }
        list.replaceChildren(...Array.from(next.childNodes));
      };
      if (w.cfg.opts.find) {
        const i = el.createEl("input", { type: "search", cls: "sbd-search", value: s.q, attr: { placeholder: t("Search logs…", "Cari log…") } });
        w.scope.registerDomEvent(i, "input", () => { s.q = i.value; max = 40; void draw(); });
      }
      el.append(list);
      await draw();
    },
  },
  {
    type: "tasks", icon: "list-checks", size: [4, 7], live: true,
    name: () => t("Tasks", "Tugas"),
    desc: () => t("Open tasks and task notes, by due date or project", "Tugas terbuka dan catatan tugas, menurut tenggat atau proyek"),
    fields: () => [
      { key: "filter", kind: "select", name: t("Show", "Tampilkan"), default: "all", options: { all: t("All open tasks", "Semua tugas terbuka"), dated: t("With a due date", "Yang punya tenggat"), today: t("Due today or overdue", "Jatuh tempo hari ini atau lewat"), tabs: t("Tabs: today, tomorrow, this week, all", "Tab: hari ini, besok, minggu ini, semua") } },
      { key: "group", kind: "select", name: t("Group by", "Kelompokkan menurut"), default: "", options: { "": t("Nothing", "Tanpa kelompok"), due: t("Due date", "Tenggat"), project: t("Project", "Proyek") } },
      { key: "tag", kind: "text", name: t("Only with tag", "Hanya dengan tag"), placeholder: "#task", desc: t("Leave empty to include every checkbox.", "Kosongkan untuk menyertakan semua checkbox.") },
      underField(),
      { key: "folder", kind: "folder", name: "Folder" },
      { key: "exclude", kind: "text", name: t("Exclude folders", "Kecualikan folder"), placeholder: "Archive, …", desc: t("Separate with commas.", "Pisahkan dengan koma.") },
      { key: "limit", kind: "number", name: t("Maximum items", "Jumlah maksimum"), default: 30 },
    ],
    async render(w, el) {
      const o = w.cfg.opts, g = await graph(w.app), today = iso(moment()), set = underSet(w, g), skip = splitPaths(o.exclude);
      const tag = o.tag ? "#" + String(o.tag).replace(/^#/, "") : "";
      const open = g.tasks.filter((i) =>
        (!tag || i.tags.includes(tag) || (tag === "#task" && i.kind === "question")) && (!set || within(i, set))
        && inFolder(i.file.path, o.folder) && !skip.some((x) => inFolder(i.file.path, x)));
      let all = open.filter((i) => (o.filter === "dated" ? i.due : o.filter === "today" ? i.due && i.due <= today : true));
      if (o.filter === "tabs") {
        // One card, several horizons. Overdue tasks stay in Today and This week until they are done.
        const tomorrow = iso(moment().add(1, "day")), weekEnd = iso(moment().add(7, "days"));
        const tabs: Record<string, [string, (i: Item) => boolean]> = {
          today: [t("Today", "Hari ini"), (i) => !!i.due && i.due <= today],
          tomorrow: [t("Tomorrow", "Besok"), (i) => i.due === tomorrow],
          week: [t("This week", "Minggu ini"), (i) => !!i.due && i.due <= weekEnd],
          all: [t("All", "Semua"), () => true],
        };
        const s = ((w as State<{ tab: string }>).s ??= { tab: "today" });
        if (!tabs[s.tab]) s.tab = "today";
        const bar = el.createDiv({ cls: "sbd-bar sbd-task-tabs" });
        segment(w, bar, Object.fromEntries(Object.entries(tabs).map(([k, [name, test]]) => [k, `${name} ${open.filter(test).length}`])), s.tab, (v) => { s.tab = v; void w.redraw(); });
        all = open.filter(tabs[s.tab][1]);
        if (!all.length) {
          el.createDiv({ cls: "sbd-muted sbd-tab-empty", text: s.tab === "all" ? t("No open tasks.", "Tidak ada tugas terbuka.") : t(`Nothing due ${tabs[s.tab][0].toLowerCase()}.`, `Tidak ada yang jatuh tempo ${tabs[s.tab][0].toLowerCase()}.`) });
          return;
        }
      }
      if (!all.length) return empty(el, "circle-check", t("No open tasks.", "Tidak ada tugas terbuka."));
      const shown = all.slice(0, o.limit ?? 30);
      const groups = new Map<string, Item[]>();
      const week = iso(moment().add(7, "days"));
      const owner = (i: Item) => [...i.links, i.file.path, ...(g.nodes.get(i.file.path)?.up ?? [])].map((l) => g.nodes.get(l)).find((n) => n?.type === "project");
      for (const i of shown) {
        const pr = o.group === "project" ? owner(i) : undefined;
        const k = o.group === "due" ? (!i.due ? t("No date", "Tanpa tanggal") : i.due < today ? t("Overdue", "Terlewat") : i.due === today ? t("Today", "Hari ini") : i.due <= week ? t("Next 7 days", "7 hari ke depan") : t("Later", "Nanti"))
          : o.group === "project" ? (pr ? label(pr.file) : t("No project", "Tanpa proyek")) : "";
        groups.set(k, [...(groups.get(k) ?? []), i]);
      }
      for (const [k, list] of groups) {
        if (k) el.createDiv({ cls: "sbd-day-head", text: `${k} (${list.length})` });
        for (const i of list) await taskRow(w, el, i);
      }
      if (all.length > shown.length) el.createDiv({ cls: "sbd-muted sbd-more", text: t(`${all.length - shown.length} more`, `${all.length - shown.length} lainnya`) });
    },
  },
  {
    type: "projects", icon: "target", size: [8, 7], live: true,
    name: () => t("Projects", "Proyek"),
    desc: () => t("Projects with hub, status, due date, open tasks and last activity", "Proyek dengan hub, status, tenggat, tugas terbuka, dan aktivitas terakhir"),
    fields: () => [underField()],
    async render(w, el) {
      const s = ((w as State<{ all: boolean }>).s ??= { all: false });
      const g = await graph(w.app), set = underSet(w, g);
      const every = ofType(g, "project").filter((n) => !set || set.has(n.file.path));
      const bar = el.createDiv({ cls: "sbd-bar" });
      segment(w, bar, { active: t("Active", "Aktif"), all: t("All", "Semua") }, s.all ? "all" : "active", (v) => { s.all = v === "all"; void w.redraw(); });
      button(w, bar, "plus", t("New project", "Proyek baru"), () => new CreateModal(w.app, "project").open());
      const list = every.filter((n) => s.all || !isDone(n.status)).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
      if (!list.length) return empty(el, "target", t("No projects yet.", "Belum ada proyek."));
      const today = iso(moment());
      const table = el.createEl("table", { cls: "sbd-table" });
      const hr = table.createTHead().insertRow();
      const heads = [t("Project", "Proyek"), t("Belongs to", "Bagian dari"), "Status", t("Due", "Tenggat"), t("Tasks", "Tugas"), t("Last activity", "Aktivitas terakhir")];
      for (const h of heads) hr.createEl("th", { text: h, attr: { scope: "col" } });
      const tb = table.createTBody();
      for (const n of list) {
        const sub = subtree(g, n.file.path);
        const r = tb.insertRow();
        const name = r.insertCell();
        const a = look(w, areaOf(g, n.file.path));
        name.createSpan({ cls: "sbd-dot" }).style.backgroundColor = a.color;
        w.fileLink(name, n.file, undefined, label(n.file));
        const hub = r.insertCell();
        const h = n.up.map((u) => g.nodes.get(u)).find(Boolean);
        if (h) w.fileLink(hub, h.file, undefined, label(h.file));
        r.insertCell().setText(n.status || "—");
        r.insertCell().createSpan({ cls: `sbd-due ${n.due && !isDone(n.status) && n.due < today ? "is-overdue" : n.due === today ? "is-today" : ""}`, text: n.due ? moment(n.due).format("D MMM YYYY") : "—" });
        r.insertCell().setText(String(g.tasks.filter((i) => within(i, sub)).length));
        r.insertCell().setText(ago(lastActivity(g, sub)));
      }
    },
  },
  {
    type: "structure", icon: "pie-chart", size: [12, 14], live: true, auto: true,
    name: () => t("Areas, hubs and projects", "Area, hub, dan proyek"),
    desc: () => t("Click through your life: tasks, logs, meetings and notes in one place", "Telusuri hidup Anda: tugas, log, rapat, dan catatan di satu tempat"),
    fields: () => [],
    async render(w, el) {
      const s = ((w as State<{ area?: string; hub?: string; project?: string; all: boolean }>).s ??= { all: false });
      const g = await graph(w.app);
      const areas = ofType(g, "area");
      if (!areas.length && isSuper()) return empty(el, "pie-chart", t(`No Subject pages in ${SUPER.subjects}.`, `Belum ada halaman Subject di ${SUPER.subjects}.`));
      if (!areas.length) {
        empty(el, "pie-chart", t("No areas yet. An area is a note with the property type: area.", "Belum ada area. Area adalah catatan dengan properti type: area."));
        const b = el.createEl("button", { cls: "mod-cta", text: t("New area", "Area baru") });
        w.scope.registerDomEvent(b, "click", () => new CreateModal(w.app, "area").open());
        return;
      }
      const size = (a: Node) => g.children.get(a.file.path)?.size ?? 0;
      const area = areas.find((a) => a.file.path === s.area) ?? [...areas].sort((a, b) => size(b) - size(a))[0];
      const set = (x: Partial<typeof s>) => { Object.assign(s, x); void w.redraw(); };
      const side = el.createDiv({ cls: "sbd-areas" });
      for (const a of areas) {
        const { icon, color } = look(w, a);
        const b = side.createEl("button", { cls: "sbd-nav" });
        b.toggleClass("is-active", a === area);
        b.setAttribute("aria-pressed", String(a === area));
        const i = b.createSpan();
        i.style.color = color;
        setIcon(i, icon);
        b.createSpan({ text: label(a.file) });
        b.createSpan({ cls: "sbd-count", text: String([...subtree(g, a.file.path)].filter((x) => g.nodes.get(x)?.type === "project" && !isDone(g.nodes.get(x)!.status)).length), attr: { "aria-label": t("Active projects", "Proyek aktif") } });
        w.scope.registerDomEvent(b, "click", () => set({ area: a.file.path, hub: undefined, project: undefined }));
      }
      const main = el.createDiv({ cls: "sbd-explore" });
      main.style.setProperty("--sbd-area", look(w, area).color);
      const head = main.createDiv({ cls: "sbd-explore-head" });
      setIcon(head.createSpan(), look(w, area).icon);
      head.createSpan({ cls: "sbd-title", text: label(area.file) });
      w.fileLink(head, area.file, undefined, t("Open note", "Buka catatan")).addClass("sbd-muted");

      const pair = main.createDiv({ cls: "sbd-cols" });
      const hubs = childrenOf(g, area.file.path, "hub");
      const hub = hubs.find((h) => h.file.path === s.hub);
      const scope = hub ?? area;
      const pick = (table: HTMLElement, n: Node, icon: string, on: boolean, cells: string[], click: () => void) => {
        const b = table.createEl("button", { cls: "sbd-pick" });
        b.toggleClass("is-on", on);
        b.setAttribute("aria-pressed", String(on));
        setIcon(b.createSpan(), icon);
        b.createSpan({ cls: "sbd-pick-name", text: label(n.file) });
        cells.forEach((c) => b.createSpan({ cls: "sbd-muted", text: c }));
        w.scope.registerDomEvent(b, "click", click);
      };
      // Super Obsidian has no hubs: Subject pages hold projects and notes directly.
      const hb = isSuper() ? createDiv() : pair.createDiv({ cls: "sbd-panel" });
      const hh = hb.createDiv({ cls: "sbd-bar" });
      hh.createSpan({ cls: "sbd-title", text: "Hub" });
      button(w, hh, "plus", t("New hub", "Hub baru"), () => new CreateModal(w.app, "hub", area.file).open());
      if (!hubs.length) hb.createDiv({ cls: "sbd-muted", text: t("No hubs yet.", "Belum ada hub.") });
      for (const h of hubs) {
        const sub = subtree(g, h.file.path);
        const np = [...sub].filter((x) => g.nodes.get(x)?.type === "project").length, nt = g.tasks.filter((i) => within(i, sub)).length;
        pick(hb, h, "layers", h === hub, [t(`${np} project${np === 1 ? "" : "s"}`, `${np} proyek`), t(`${nt} task${nt === 1 ? "" : "s"}`, `${nt} tugas`)], () => set({ hub: h === hub ? undefined : h.file.path, project: undefined }));
      }
      const pb = pair.createDiv({ cls: "sbd-panel" });
      const ph = pb.createDiv({ cls: "sbd-bar" });
      ph.createSpan({ cls: "sbd-title", text: hub ? t(`Projects in ${label(hub.file)}`, `Proyek di ${label(hub.file)}`) : t("Projects", "Proyek") });
      segment(w, ph, { active: t("Active", "Aktif"), all: t("All", "Semua") }, s.all ? "all" : "active", (v) => set({ all: v === "all" }));
      button(w, ph, "plus", t("New project", "Proyek baru"), () => new CreateModal(w.app, "project", hub?.file ?? (isSuper() ? area.file : undefined)).open());
      const list = [...subtree(g, scope.file.path)].map((x) => g.nodes.get(x)!).filter((n) => n?.type === "project" && (s.all || !isDone(n.status)));
      if (!list.length) pb.createDiv({ cls: "sbd-muted", text: t("No projects here.", "Tidak ada proyek di sini.") });
      const project = list.find((n) => n.file.path === s.project);
      for (const n of list) pick(pb, n, "target", n === project, [n.status || "—", ago(lastActivity(g, subtree(g, n.file.path)))], () => set({ project: n === project ? undefined : n.file.path }));

      const node = project ?? hub ?? area;
      const card = main.createDiv({ cls: "sbd-panel sbd-detail" });
      const title = card.createDiv({ cls: "sbd-explore-head" });
      setIcon(title.createSpan(), project ? "target" : hub ? "layers" : look(w, area).icon);
      title.createSpan({ cls: "sbd-title", text: [hub, project].filter((x): x is Node => !!x).map((x) => label(x.file)).join(" › ") || label(area.file) });
      w.fileLink(title, node.file, undefined, t("Open note", "Buka catatan")).addClass("sbd-muted");
      const last = lastActivity(g, subtree(g, node.file.path));
      const info = [node.status, node.due && t(`due ${node.due}`, `tenggat ${node.due}`), last && t(`last activity ${ago(last)}`, `aktivitas terakhir ${ago(last)}`)].filter(Boolean).join(" · ");
      if (info) card.createDiv({ cls: "sbd-muted", text: info });
      if (node.summary) card.createDiv({ cls: "sbd-muted", text: plain(node.summary) });
      await detail(w, card, g, node);
    },
  },
  {
    type: "board", icon: "square-kanban", size: [12, 8], live: true,
    name: () => t("Board", "Papan kanban"),
    desc: () => t("Task notes or projects by status. Drag a card to change it.", "Catatan tugas atau proyek menurut status. Seret kartu untuk mengubahnya."),
    fields: () => [
      { key: "type", kind: "select", name: t("Show", "Tampilkan"), default: "task", options: { task: t("Task notes", "Catatan tugas"), project: t("Projects", "Proyek") } },
      { key: "columns", kind: "text", name: t("Columns", "Kolom"), default: "open, in-progress, waiting, done", desc: t("Values of the status property, separated by commas.", "Nilai properti status, dipisahkan koma.") },
      underField(),
    ],
    async render(w, el) {
      const type = w.cfg.opts.type === "project" ? "project" : "task";
      const g = await graph(w.app), set = underSet(w, g);
      const cols = splitPaths(w.cfg.opts.columns || "open, in-progress, waiting, done");
      const notes = ofType(g, type).filter((n) => !set || set.has(n.file.path));
      for (const n of notes) if (n.status && !cols.some((c) => c.toLowerCase() === n.status.toLowerCase())) cols.push(n.status);
      const move = (n: Node, status: string) => w.app.fileManager.processFrontMatter(n.file, (fm) => {
        fm.status = status;
        if (type === "task") fm.completedDate = isDone(status) ? iso(moment()) : null;
      });
      const today = iso(moment());
      for (const c of cols) {
        const col = el.createDiv({ cls: "sbd-kcol" });
        const mine = notes.filter((n) => (n.status || cols[0]).toLowerCase() === c.toLowerCase())
          .sort((a, b) => (isDone(c) ? b.file.stat.mtime - a.file.stat.mtime : (a.due || "9999").localeCompare(b.due || "9999")));
        const head = col.createDiv({ cls: "sbd-block-head" });
        head.createSpan({ cls: "sbd-title", text: c });
        head.createSpan({ cls: "sbd-count", text: String(mine.length) });
        if (c === cols[0]) button(w, head, "plus", type === "task" ? t("New task", "Tugas baru") : t("New project", "Proyek baru"), () => new CreateModal(w.app, type).open());
        for (const n of mine.slice(0, 50)) {
          const card = col.createDiv({ cls: "sbd-kcard", attr: { draggable: "true" } });
          const top = card.createDiv({ cls: "sbd-bar" });
          w.fileLink(top, n.file, undefined, label(n.file)).draggable = false;
          button(w, top, "more-vertical", t("Move to…", "Pindahkan ke…"), (e) => {
            const m = new Menu();
            for (const x of cols) m.addItem((i) => i.setTitle(x).setChecked(x === c).onClick(() => void move(n, x)));
            m.showAtMouseEvent(e);
          });
          const meta = card.createDiv({ cls: "sbd-muted sbd-log-links" });
          if (n.due) meta.createSpan({ cls: `sbd-due ${!isDone(n.status) && n.due < today ? "is-overdue" : ""}`, text: moment(n.due).format("D MMM") });
          const up = n.up.map((u) => g.nodes.get(u)).find(Boolean);
          if (up) w.fileLink(meta, up.file, undefined, label(up.file));
          w.scope.registerDomEvent(card, "dragstart", (e) => { e.dataTransfer?.setData("text/sbd-card", n.file.path); card.addClass("is-dragging"); });
          w.scope.registerDomEvent(card, "dragend", () => card.removeClass("is-dragging"));
        }
        w.scope.registerDomEvent(col, "dragover", (e) => { if (e.dataTransfer?.types.includes("text/sbd-card")) { e.preventDefault(); col.addClass("is-over"); } });
        w.scope.registerDomEvent(col, "dragleave", (e) => { if (!col.contains(e.relatedTarget as HTMLElement)) col.removeClass("is-over"); });
        w.scope.registerDomEvent(col, "drop", (e) => {
          col.removeClass("is-over");
          const n = notes.find((x) => x.file.path === e.dataTransfer?.getData("text/sbd-card"));
          if (!n) return;
          e.preventDefault();
          if (n.status.toLowerCase() !== c.toLowerCase()) void move(n, c);
        });
      }
    },
  },
  {
    type: "review", icon: "table-2", size: [12, 8], live: true, auto: true,
    name: () => t("Roll-up", "Rekap"),
    desc: () => t("Each day of a week, month, quarter or year with its summary, metrics and pictures", "Setiap hari dalam minggu, bulan, kuartal, atau tahun beserta ringkasan, metrik, dan gambar"),
    fields: () => [periodField("week"), { key: "images", kind: "toggle", name: t("Show pictures", "Tampilkan gambar"), default: true }],
    async render(w, el) {
      const p = periodOf(w, "week");
      const days = await dailyRollup(w.app, w.host.date.clone().startOf(p), p, "summary");
      if (!days.length) return empty(el, "table-2", t("No daily notes in this period.", "Tidak ada catatan harian pada periode ini."));
      const used = metrics().filter((m) => average(days, m.key));
      const pics = w.cfg.opts.images !== false && days.some((d) => d.images.length);
      const table = el.createEl("table", { cls: "sbd-table" });
      const hr = table.createTHead().insertRow();
      for (const h of [t("Day", "Hari"), ...used.map((m) => m.label), t("Summary", "Ringkasan"), ...(pics ? [t("Pictures", "Gambar")] : [])]) hr.createEl("th", { text: h, attr: { scope: "col" } });
      let month = "", body = table.createTBody();
      for (const d of days) {
        const m = d.date.format("MMMM YYYY");
        if ((p === "year" || p === "quarter") && m !== month) {
          month = m;
          body = table.createTBody();
          body.insertRow().createEl("th", { cls: "sbd-day-head", text: m, attr: { colspan: String(2 + used.length + (pics ? 1 : 0)), scope: "rowgroup" } });
        }
        const r = body.insertRow();
        w.fileLink(r.insertCell(), d.file, undefined, d.date.format("ddd D MMM"));
        for (const x of used) {
          const v = num(d.fm[x.key]);
          const c = r.insertCell();
          c.addClass("sbd-num");
          if (v !== null) { c.createSpan({ cls: "sbd-dot" }).style.backgroundColor = tone(x, v); c.appendText(showMetric(x, v)); }
        }
        await w.md(d.summary, r.insertCell().createDiv({ cls: "sbd-task-text" }));
        if (pics) {
          const c = r.insertCell().createDiv({ cls: "sbd-pics" });
          for (const f of d.images) c.createEl("img", { attr: { src: w.app.vault.getResourcePath(f), alt: f.basename, loading: "lazy" } });
        }
      }
      if (used.length) {
        const r = table.createTFoot().insertRow();
        r.insertCell().setText(t("Average", "Rata-rata"));
        for (const x of used) { const c = r.insertCell(); c.addClass("sbd-num"); c.setText(showMetric(x, average(days, x.key)!.mean)); }
        r.insertCell().colSpan = pics ? 2 : 1;
      }
    },
  },
  {
    type: "wheel", icon: "life-buoy", size: [6, 7], live: true, auto: true,
    name: () => t("Life areas", "Bidang hidup"),
    desc: () => t("Rate each area of life 1-10 in the weekly note; months and years show the average", "Nilai tiap bidang hidup 1-10 di catatan mingguan; bulan dan tahun menampilkan rata-ratanya"),
    fields: () => [periodField("week"), { key: "areas", kind: "text", name: t("Areas", "Bidang"), default: WHEEL, desc: t("Separate with commas. Each is a property rate-<area> of the weekly note.", "Pisahkan dengan koma. Tiap bidang adalah properti rate-<bidang> di catatan mingguan.") }],
    async render(w, el) {
      const p = periodOf(w, "week") === "day" ? "week" : periodOf(w, "week");
      const areas = String(w.cfg.opts.areas || WHEEL).split(",").map((x) => x.trim()).filter(Boolean);
      const key = (a: string) => `rate-${slug(a)}`;
      const { start, end } = rangeOf(w.host.date, p);
      // The weeks that start in this period, with their weekly notes.
      const weeks: { date: Day; file: TFile | null }[] = [];
      for (const d = start.clone().startOf("week"); !d.isAfter(end); d.add(1, "week")) {
        if (p !== "week" && d.isBefore(start)) continue;
        weeks.push({ date: d.clone(), file: w.app.vault.getFileByPath(periodPath(w.app, "week", d)) });
      }
      const value = (f: TFile | null, a: string) => (f ? num(w.app.metadataCache.getFileCache(f)?.frontmatter?.[key(a)]) : null);
      const list = el.createDiv({ cls: "sbd-wheel" });
      // A rating opens the life area note that it belongs to, when there is one.
      const notes = new Map<string, TFile>();
      for (const f of w.app.vault.getMarkdownFiles()) {
        const fm = w.app.metadataCache.getFileCache(f)?.frontmatter;
        if (fm && isLifeArea(fm) && fm["area-rating"]) notes.set(String(fm["area-rating"]).trim(), f);
      }
      for (const a of areas) {
        const vals = weeks.map((x) => value(x.file, a)).filter((v): v is number => v !== null);
        const mean = vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
        const row = list.createDiv({ cls: "sbd-wheel-row" });
        const name = row.createDiv({ cls: "sbd-wheel-name" });
        const note = notes.get(key(a));
        if (note) {
          w.fileLink(name, note, undefined, a);
          name.addClass("is-tinted");
          name.style.setProperty("--sbd-tone", `var(--color-${areaColor(w.app.metadataCache.getFileCache(note)?.frontmatter ?? {})})`);
        } else name.setText(a);
        const fill = row.createDiv({ cls: "sbd-wheel-track" }).createDiv({ cls: "sbd-wheel-fill" });
        fill.style.width = `${((mean ?? 0) / 10) * 100}%`;
        if (mean !== null) fill.style.backgroundColor = `color-mix(in srgb, var(--color-${mean >= 7 ? "green" : mean >= 4 ? "yellow" : "red"}) 70%, var(--background-secondary))`;
        if (p === "week") {
          // The week's own rating is typed here and saved in the weekly note.
          const input = row.createEl("input", { cls: "sbd-wheel-input", type: "number", attr: { min: "1", max: "10", step: "1", placeholder: "–", "aria-label": `${a} 1-10` } });
          if (mean !== null) input.value = String(mean);
          w.scope.registerDomEvent(input, "change", async () => {
            const v = num(input.value);
            const f = weeks[0].file ?? (await openPeriodNote(w.app, "week", weeks[0].date));
            await w.app.fileManager.processFrontMatter(f, (fm) => { if (v === null) delete fm[key(a)]; else fm[key(a)] = Math.max(1, Math.min(10, Math.round(v))); });
          });
        } else row.createDiv({ cls: "sbd-wheel-val", text: mean === null ? "–" : String(Math.round(mean * 10) / 10), attr: { "aria-label": t(`${vals.length} rated weeks`, `${vals.length} minggu dinilai`) } });
      }
      if (p !== "week") el.createDiv({ cls: "sbd-muted", text: t(`Average of ${weeks.filter((x) => x.file).length} weekly notes`, `Rata-rata dari ${weeks.filter((x) => x.file).length} catatan mingguan`) });
    },
  },
  {
    type: "metrics", icon: "chart-column", size: [12, 8], live: true, auto: true,
    name: () => t("Metrics", "Metrik"),
    desc: () => t("Heatmap and bars for day rating, sleep, energy and more", "Heatmap dan grafik batang untuk nilai hari, tidur, energi, dan lainnya"),
    fields: () => [periodField("month")],
    async render(w, el) {
      const p = periodOf(w, "month") === "day" ? "week" : periodOf(w, "month");
      const list = metrics();
      const s = ((w as State<{ key: string; by: "day" | "week" | "month" }>).s ??= { key: list[0]?.key, by: p === "year" ? "month" : p === "quarter" ? "week" : "day" });
      const m = list.find((x) => x.key === s.key) ?? list[0];
      if (!m) return empty(el, "chart-column", t("Add metrics in the plugin settings.", "Tambahkan metrik di pengaturan plugin."));
      const { start, end } = rangeOf(w.host.date, p);
      const days = await dailyRollup(w.app, start, p, "summary");
      const before = average(await dailyRollup(w.app, start.clone().subtract(1, p), p, "summary"), m.key);
      const now = average(days, m.key);
      const bar = el.createDiv({ cls: "sbd-bar" });
      segment(w, bar, Object.fromEntries(list.map((x) => [x.key, x.label])), m.key, (v) => { s.key = v; void w.redraw(); });
      if (p !== "week") segment(w, bar, { day: t("By day", "Per hari"), week: t("By week", "Per minggu"), ...(p === "month" ? {} : { month: t("By month", "Per bulan") }) }, s.by, (v) => { s.by = v as any; void w.redraw(); });
      const byDay = new Map(days.map((d) => [iso(d.date), d]));
      const wrap = el.createDiv({ cls: "sbd-metrics" });

      // Heatmap: one square per day, with the date inside and the value in the tooltip.
      const maps = wrap.createDiv({ cls: `sbd-heats is-${p}` });
      for (const mo = start.clone().startOf(p === "week" ? "week" : "month"); !mo.isAfter(end); mo.add(1, p === "week" ? "week" : "month")) {
        const box = maps.createDiv();
        if (p !== "week") box.createDiv({ cls: "sbd-muted", text: mo.format(p === "month" ? "MMMM" : "MMM") });
        const grid = box.createDiv({ cls: "sbd-heat" });
        const last = p === "week" ? end : mo.clone().endOf("month");
        if (p !== "year") for (let i = 0; i < 7; i++) grid.createDiv({ cls: "sbd-cal-dow", text: mo.clone().startOf("week").add(i, "day").format("dd") });
        for (let i = mo.weekday(); i > 0; i--) grid.createDiv();
        for (const d = mo.clone(); !d.isAfter(last); d.add(1, "day")) {
          const e = byDay.get(iso(d)), v = e ? num(e.fm[m.key]) : null;
          const c = grid.createEl(e ? "button" : "div", { cls: "sbd-cell", text: p === "year" ? "" : String(d.date()), attr: { "aria-label": `${d.format("ddd D MMM")}: ${v === null ? "–" : showMetric(m, v)}` } });
          if (v !== null) { c.style.backgroundColor = tone(m, v); c.addClass("has-value"); }
          if (e) { const f = e.file; w.scope.registerDomEvent(c, "click", (x) => w.open(f.path, x)); }
        }
      }

      // Bars grow from zero, or from the lowest value when the scale has no sign.
      const chart = wrap.createDiv({ cls: "sbd-chart" });
      const top = chart.createDiv({ cls: "sbd-hero" });
      if (!now) { top.createSpan({ cls: "sbd-muted", text: t("No values in this period.", "Belum ada nilai pada periode ini.") }); return; }
      top.createEl("b", { text: showMetric(m, now.mean) });
      const total = end.diff(start, "days") + 1;
      const diff = before ? Math.round((now.mean - before.mean) * 10) / 10 : null;
      top.createSpan({ cls: "sbd-muted", text: t(`average of ${now.n} of ${total} days`, `rata-rata dari ${now.n} dari ${total} hari`)
        + (diff === null ? "" : " · " + (diff === 0 ? t("same as the period before", "sama dengan periode sebelumnya") : t(`${Math.abs(diff)} ${diff > 0 ? "higher" : "lower"} than the period before`, `${Math.abs(diff)} lebih ${diff > 0 ? "tinggi" : "rendah"} dari periode sebelumnya`))) });
      const by = p === "week" ? "day" : p === "month" && s.by === "month" ? "day" : s.by;
      const slots: { name: string; v: number | null }[] = [];
      for (const d = start.clone(); !d.isAfter(end);) {
        const stop = moment.min(d.clone().endOf(by), end);
        const a = average(days.filter((x) => !x.date.isBefore(d, "day") && !x.date.isAfter(stop, "day")), m.key);
        slots.push({ name: by === "day" ? d.format("D MMM") : by === "week" ? d.format("[W]ww") : d.format("MMM"), v: a ? a.mean : null });
        d.add(1, by).startOf(by);
      }
      const plot = chart.createDiv({ cls: "sbd-plot" });
      const zero = m.min < 0 ? 0 : m.min;
      const y = (v: number) => ((v - m.min) / (m.max - m.min)) * 100;
      for (const v of new Set([m.max, zero, m.min])) {
        const line = plot.createDiv({ cls: `sbd-gridline ${v === zero ? "is-zero" : ""}` });
        line.style.bottom = `${y(v)}%`;
        line.createSpan({ text: showMetric(m, v) });
      }
      const bars = plot.createDiv({ cls: "sbd-bars" });
      const names = chart.createDiv({ cls: "sbd-ticks" });
      const every = Math.ceil(slots.length / 8);
      slots.forEach((x, i) => {
        const slot = bars.createDiv({ cls: "sbd-slot", attr: { tabindex: x.v === null ? "-1" : "0", "aria-label": `${x.name}: ${x.v === null ? "–" : showMetric(m, x.v)}` } });
        if (x.v !== null) {
          const b = slot.createDiv({ cls: `sbd-col ${x.v < zero ? "is-down" : ""}` });
          const v = Math.min(m.max, Math.max(m.min, x.v));
          b.style.bottom = `${y(Math.min(v, zero))}%`;
          b.style.height = `max(3px, ${Math.abs(y(v) - y(zero))}%)`;
          b.style.backgroundColor = tone(m, v);
        }
        names.createDiv({ text: i % every === 0 ? x.name : "" });
      });
    },
  },
  {
    type: "onthisday", icon: "history", size: [6, 5], live: true, auto: true,
    name: () => t("On this day", "Pada hari ini"),
    desc: () => t("The same date in past years, and notes created that day", "Tanggal yang sama di tahun-tahun lalu, dan catatan yang dibuat hari itu"),
    fields: () => [],
    async render(w, el) {
      const d = w.host.date;
      const g = await graph(w.app);
      const past: DayEntry[] = [];
      const first = [...g.nodes.values()].reduce((a, n) => (n.date < a ? n.date : a), iso(moment()));
      for (let y = d.year() - 1; y >= Number(first.slice(0, 4)); y--) {
        const x = d.clone().year(y);
        if (x.date() === d.date()) past.push(...(await dailyRollup(w.app, x.startOf("day"), "day", "summary")));
      }
      const made = [...g.nodes.values()].filter((n) => n.type !== "daily" && n.dated && n.date === iso(d) && n.file.path !== periodPath(w.app, "day", d));
      if (!past.length && !made.length) return empty(el, "history", t("Nothing from this day yet.", "Belum ada apa pun dari hari ini."));
      await block(w, el, "history", t("Years ago", "Tahun-tahun lalu"), past, 10, async (x, e) => {
        const row = x.createDiv({ cls: "sbd-log" });
        w.fileLink(row.createDiv({ cls: "sbd-muted sbd-log-when" }), e.file, undefined, e.date.format("YYYY"));
        const main = row.createDiv({ cls: "sbd-log-main" });
        await w.md(e.summary || "…", main.createDiv({ cls: "sbd-task-text" }));
        const pics = main.createDiv({ cls: "sbd-pics" });
        for (const f of e.images) pics.createEl("img", { attr: { src: w.app.vault.getResourcePath(f), alt: f.basename } });
      });
      await block(w, el, "file-plus", t("Created this day", "Dibuat hari ini"), made, 8, (x, n) => noteRow(w, x, n));
    },
  },
];
