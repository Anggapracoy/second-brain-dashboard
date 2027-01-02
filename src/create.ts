import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { SUPER, config, inRoot, isSuper, metrics, templatesFolder } from "./config";
import { graph, areaOf, label, ofType, slug } from "./graph";
import { PERIOD_FORMAT, Period, createJournalPeriod, dailyOptions, dailyPath, ensureFolder, freePath, getOrCreateDaily, moment, periodFile, viaTemplater } from "./vault";
import { InputSuggest } from "./suggest";
import { t } from "./i18n";

export type Kind = "area" | "hub" | "project" | "work-session" | "meeting" | "task" | "note" | "person" | "source";

interface KindInfo { name: () => string; icon: string; folder: string; template: string; file: (n: string) => string; up?: string[]; fields?: ("due" | "status")[] }
const today = () => moment().format("YYYY-MM-DD");

export const KINDS: Record<Kind, KindInfo> = {
  area: { name: () => t("Area", "Area"), icon: "pie-chart", folder: "Areas", template: "Area", file: (n) => `${n} (Area)` },
  hub: { name: () => t("Hub", "Hub"), icon: "layers", folder: "Hubs", template: "Hub", file: (n) => `${n} (Hub)`, up: ["area", "hub"] },
  project: { name: () => t("Project", "Proyek"), icon: "target", folder: "Projects", template: "Project", file: (n) => `Project - ${n}`, up: ["hub", "area", "project"], fields: ["due"] },
  "work-session": { name: () => t("Work session", "Sesi kerja"), icon: "monitor", folder: "Sessions", template: "Work session", file: (n) => `${today()} Work session ${n}`, up: ["project", "hub", "task"] },
  meeting: { name: () => t("Meeting", "Rapat"), icon: "users", folder: "Sessions", template: "Meeting", file: (n) => `${today()} Meeting ${n}`, up: ["project", "hub"] },
  task: { name: () => t("Task", "Tugas"), icon: "square-check", folder: "Tasks", template: "Task", file: (n) => `Task - ${n}`, up: ["project", "hub", "task"], fields: ["due"] },
  note: { name: () => t("Note", "Catatan"), icon: "file-text", folder: "Notes", template: "Note", file: (n) => n, up: ["project", "hub", "area"] },
  person: { name: () => t("Person", "Orang"), icon: "user", folder: "People", template: "Person", file: (n) => n, up: ["hub", "area"] },
  source: { name: () => t("Source", "Sumber"), icon: "book", folder: "Sources", template: "Source", file: (n) => n, up: ["project", "hub", "area"] },
};

const base = (view: string) => `![[Project.base#${view}]]`;
/** A code block that this plugin fills with the tasks or logs of the note. */
const block = (what: string) => "```second-brain\n" + what + "\n```\n\n";
const journal = (view: string) => `![[Journal.base#${view}]]`;

/** Built-in templates. Setup writes them to the vault, where they can be edited. */
export function templates(): Record<string, string> {
  const h = (en: string, id: string) => `## ${t(en, id)}\n\n`;
  const fm = (type: string, extra = "") => `---\ntype: ${type}\nup:\n${extra}summary:\n---\n\n`;
  const rows = metrics().map((m) => `${m.key}:\n`).join("");
  const fold = (title: string, view: string) => `> [!calendar]- ${title}\n> ${journal(view)}\n\n`;
  const review = (type: string, view: string) =>
    `---\ntype: ${type}\nsummary:\n---\n\n${h("Plan", "Rencana")}\n${h("Reflection", "Refleksi")}\n${h("What happened", "Yang terjadi")}${journal(view)}\n\n${journal(view + " stats")}\n`;
  return {
    Area: fm("area", "icon:\ncolor:\n") + h("Hubs", "Hub") + base("Hubs") + "\n\n" + h("Projects", "Proyek") + base("Projects") + "\n\n" + h("Notes", "Catatan") + base("Child notes") + "\n",
    Hub: fm("hub") + h("Projects", "Proyek") + base("Projects") + "\n\n" + h("Sessions", "Sesi") + base("Sessions") + "\n\n" + h("Notes", "Catatan") + base("Child notes") + "\n\n" + h("Tasks", "Tugas") + block("tasks") + h("Logs", "Log") + block("logs"),
    Project: fm("project", "status: active\nstart: {{date}}\ndue:\nrelated:\n") + h("Tasks", "Tugas") + block("tasks") + h("Task notes", "Catatan tugas") + base("Tasks") + "\n\n" + h("Sub-projects", "Sub-proyek") + base("Projects") + "\n\n"
      + h("Work sessions and meetings", "Sesi kerja dan rapat") + base("Sessions") + "\n\n" + h("Child notes", "Catatan turunan") + base("Child notes") + "\n\n" + h("Related notes", "Catatan terkait") + base("Related notes") + "\n\n" + h("Logs", "Log") + block("logs"),
    "Work session": fm("work-session", "date: {{date}}\nrelated:\n") + h("What I did", "Yang saya kerjakan") + "\n" + h("Reusable notes", "Catatan yang bisa dipakai lagi") + "\n" + h("Next session", "Sesi berikutnya"),
    Meeting: fm("meeting", "date: {{date}}\nparticipants:\nrelated:\n") + h("Notes", "Catatan") + "\n" + h("Decisions", "Keputusan") + "\n" + h("Follow-ups", "Tindak lanjut") + "- [ ] #task \n",
    Task: fm("task", "status: open\npriority:\nscheduled:\ndue:\ncreated: {{date}}\ncompletedDate:\n") + h("Notes", "Catatan") + "\n" + h("Sessions", "Sesi") + base("Sessions") + "\n",
    Note: fm("note", "related:\n"),
    Person: fm("person", "related:\n") + h("Notes", "Catatan") + "\n" + h("Meetings", "Rapat") + base("Participants") + "\n",
    Source: fm("source", "kind:\nurl:\nauthor:\nrelated:\n") + h("Key points", "Poin penting"),
    Daily: `---\ntype: daily\n${rows}summary:\n---\n\n${h("Focus", "Fokus")}\n${h("Pictures", "Gambar")}\n${h("Look back", "Kilas balik")}${fold(t("Today, years ago", "Hari ini, tahun-tahun lalu"), "Years ago")}${fold(t("Notes created this day", "Catatan yang dibuat hari ini"), "Created this day")}## Log\n`,
    Week: review("weekly", "Week"),
    Month: review("monthly", "Month"),
    Quarter: review("quarterly", "Quarter"),
    Year: review("yearly", "Year"),
  };
}

async function templateText(app: App, name: string) {
  const f = app.vault.getFileByPath(`${templatesFolder()}/${name}.md`);
  return f ? app.vault.cachedRead(f) : templates()[name];
}
const fill = (text: string, title: string, date = moment()) =>
  text.replace(/{{\s*title\s*}}/gi, () => title).replace(/{{\s*date\s*(?::([^}]+))?}}/gi, (_, f) => date.format(f?.trim() || "YYYY-MM-DD")).replace(/{{\s*time\s*}}/gi, moment().format("HH:mm"));

export const linkTo = (app: App, f: TFile, from = "") => `[[${app.metadataCache.fileToLinktext(f, from, true)}]]`;

const safeName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 100).trim();

/** Categories of Super Obsidian for the kinds of note the dashboards create. */
export const SUPER_CATEGORY: Partial<Record<Kind, string>> = { project: "Projects", note: "Atomic", source: "Source", task: "Tasks", meeting: "Journal", "work-session": "Journal", person: "People", hub: "Atomic" };

/** A Spark with the Standard Note Schema: Category, Subjects, Log Page and Related Notes. */
async function createSpark(app: App, kind: Kind, title: string, props: Record<string, any>): Promise<TFile> {
  const g = await graph(app);
  const parents = [props.up].flat().filter(Boolean).map((l: string) => app.metadataCache.getFirstLinkpathDest(l.replace(/^\[\[|\]\]$/g, "").split("|")[0], "")).filter((f): f is TFile => !!f);
  const subjects = parents.filter((f) => g.nodes.get(f.path)?.type === "area");
  const ups = parents.filter((f) => !subjects.includes(f));
  const q = (f: TFile) => `"${linkTo(app, f)}"`;
  const list = (key: string, fs: TFile[]) => (fs.length ? `${key}:\n${fs.map((f) => `  - ${q(f)}`).join("\n")}\n` : "");
  const extra: Partial<Record<Kind, string>> = {
    project: `status: active\n${props.due ? `due: ${props.due}\n` : ""}`,
    task: `status: open\npriority:\n${props.due ? `due: ${props.due}\n` : "due:\n"}`,
    meeting: `date: ${today()}\nparticipants:\n`, "work-session": `date: ${today()}\n`,
  };
  const fm = `---\ntype: ${kind}\nCategory: "[[${SUPER_CATEGORY[kind] ?? "Atomic"}]]"\n${list("Subjects", subjects)}created: ${today()}\n${list("up", ups)}${extra[kind] ?? ""}---\n\n`;
  const body: Partial<Record<Kind, string>> = {
    project: `## ${t("Tasks", "Tugas")}\n- [ ] \n\n`, task: `## ${t("Notes", "Catatan")}\n\n`,
    meeting: `## ${t("Notes", "Catatan")}\n\n## ${t("Decisions", "Keputusan")}\n\n## ${t("Tasks", "Tugas")}\n- [ ] \n\n`,
    "work-session": `## ${t("What I did", "Yang saya kerjakan")}\n\n## ${t("Next session", "Sesi berikutnya")}\n\n`,
  };
  const log = subjects.length ? "---\n\n> [!Caution]- ### Log Page\n> ```dataview\n> TASK\n> FROM \"\"\n> WHERE contains(text,this.file.name)\n> SORT file.day DESC\n> ```\n" : "";
  const related = parents.map((f) => `- ${linkTo(app, f)} — ${t("filed under it", "tempat catatan ini diarsipkan")}`).join("\n");
  const name = kind === "task" ? `Task - ${title}` : kind === "meeting" || kind === "work-session" ? KINDS[kind].file(title) : title;
  return app.vault.create(freePath(app, SUPER.sparks, name, "md"), `${fm}${body[kind] ?? ""}${log}\n## Related Notes\n${related ? related + "\n" : ""}`);
}

export async function createNote(app: App, kind: Kind, name: string, props: Record<string, any> = {}): Promise<TFile> {
  const k = KINDS[kind];
  const title = safeName(name);
  if (!title) throw new Error(t("Enter a name first.", "Isi namanya dulu."));
  if (isSuper()) return createSpark(app, kind, title, props);
  const folder = inRoot(k.folder);
  await ensureFolder(app, folder);
  const text = fill(await templateText(app, k.template), title);
  const file = await app.vault.create(freePath(app, folder, k.file(title), "md"), text);
  const set = Object.entries(props).filter(([, v]) => v !== "" && v !== undefined);
  if (set.length) await app.fileManager.processFrontMatter(file, (fm) => set.forEach(([key, v]) => (fm[key] = v)));
  return file;
}

/** The note of a day, week, month, quarter or year. */
export function periodPath(app: App, period: Period, date: ReturnType<typeof moment>) {
  if (period === "day") return dailyPath(app, date);
  const { folder } = dailyOptions(app);
  return `${folder ? folder + "/" : ""}${date.format(PERIOD_FORMAT[period])}.md`;
}
const PERIOD_TEMPLATE: Record<Period, string> = { day: "Daily", week: "Week", month: "Month", quarter: "Quarter", year: "Year" };

export async function openPeriodNote(app: App, period: Period, date: ReturnType<typeof moment>): Promise<TFile> {
  const connected = await periodFile(app, period, date);
  if (connected) return connected;
  const journal = await createJournalPeriod(app, period, date);
  if (journal) return journal;
  const path = periodPath(app, period, date);
  const f = app.vault.getFileByPath(path);
  if (f) return f;
  if (period === "day" && dailyOptions(app).template) return getOrCreateDaily(app, date);
  const title = path.slice(path.lastIndexOf("/") + 1, -3);
  await ensureFolder(app, path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/");
  if (isSuper()) {
    // The vault's own weekly and monthly templates, else the Schema's frontmatter for a Journal note.
    const own = { week: "Weekly Note Template", month: "Monthly Note Template", year: "Yearly Note Template" }[period as "week" | "month" | "year"];
    const tpl = own ? app.vault.getFileByPath(`${SUPER.templates}/${own}.md`) : null;
    const made = tpl ? await viaTemplater(app, tpl, path) : null;
    if (made) return made;
    const tag = { week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" }[period as "week"];
    return app.vault.create(path, tpl ? fill(await app.vault.cachedRead(tpl), title, date) : `---\nup:\n  - "[[⁕HEADQUARTERS]]"\ntags:\n  - ${tag}\nCategory: "[[Journal]]"\n---\n`);
  }
  return app.vault.create(path, fill(await templateText(app, PERIOD_TEMPLATE[period]), title, date));
}

/** Put a log entry under the Log heading of a daily note, in order of time. */
export function insertLog(text: string, time: string, entry: string[]): string {
  const lines = text.replace(/\n+$/, "").split("\n");
  let start = lines.findIndex((l) => /^#{1,6}\s+Log\b/i.test(l));
  if (start < 0) { lines.push("", "## Log"); start = lines.length - 1; }
  const level = lines[start].match(/^#+/)![0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#+)\s/);
    if (m && m[1].length <= level) { end = i; break; }
  }
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  let at = end, same = false;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^[-*+]\s+(\d{1,2})[:.](\d{2})/);
    if (!m) continue;
    const at2 = `${m[1].padStart(2, "0")}:${m[2]}`;
    if (at2 === time) same = true;
    else if (at2 > time) { at = i; break; }
    else same = false;
  }
  lines.splice(at, 0, ...(same ? entry : [`- ${time}`, ...entry]));
  if (at === start + 1) lines.splice(at, 0, "");
  return lines.join("\n") + "\n";
}

/** `- [ ] 13:55 [[29-06-2026]] | [[Note]]` under the Log Page heading, as the Schema asks. */
export function insertSuperLog(text: string, time: string, entry: string[]): string {
  const lines = text.replace(/\n+$/, "").split("\n");
  let start = lines.findIndex((l) => /^#{1,6}\s+Log Page\s*$/i.test(l));
  if (start < 0) { lines.push("", "## Log Page"); start = lines.length - 1; }
  const level = lines[start].match(/^#+/)![0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#+)\s/);
    if (m && m[1].length <= level) { end = i; break; }
  }
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  let at = end;
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^[-*+]\s+\[.\]\s+(\d{1,2})[:.](\d{2})\s/);
    if (m && `${m[1].padStart(2, "0")}:${m[2]}` > time) { at = i; break; }
  }
  lines.splice(at, 0, ...entry);
  if (/^#{1,6}\s/.test(lines[at + entry.length] ?? "")) lines.splice(at + entry.length, 0, "");
  return lines.join("\n").replace(/\n*$/, "\n");
}

export async function addLog(app: App, date: ReturnType<typeof moment>, time: string, text: string, links: TFile[], kind: string) {
  const g = await graph(app);
  const file = await openPeriodNote(app, "day", date);
  if (isSuper()) {
    const refs = links.map((f) => linkTo(app, f, file.path)).join(" ");
    const rows = text.split("\n").map((l) => l.trim()).filter(Boolean);
    // With no link, the first line of text takes the place of the reference.
    const head = `- [ ] ${time} [[${date.format("DD-MM-YYYY")}]] | ${refs || rows.shift() || ""}`.trimEnd();
    await app.vault.process(file, (d) => insertSuperLog(d, time, [head, ...rows.map((l) => `\t- [ ] ${l}`)]));
    // A note you log to shows its logs in a Log Page of its own, so a log written ahead is waiting there when you open it.
    for (const f of links) {
      if (f.path === file.path || g.nodes.get(f.path)?.type === "daily" || /^\d{2}-\d{2}-\d{4}$|^\d{4}-/.test(f.basename)) continue;
      await app.vault.process(f, (d) => {
        if (/```second-brain\s*\n\s*logs\s*\n```/.test(d)) return d;
        const block = "```second-brain\nlogs\n```";
        const at = d.match(/^#{1,6} Log Page[ \t]*$/m);
        if (at && at.index !== undefined) { const end = at.index + at[0].length; return `${d.slice(0, end)}\n${block}\n${d.slice(end)}`; }
        return `${d.replace(/\n*$/, "")}\n\n## Log Page\n${block}\n`;
      });
    }
    return file;
  }
  const all = [...links];
  // A project also shows its hub, as in a hand-written log.
  for (const l of links) for (const u of g.nodes.get(l.path)?.up ?? []) {
    const n = g.nodes.get(u);
    if (n?.type === "hub" && !all.includes(n.file)) all.push(n.file);
  }
  const area = links.map((l) => areaOf(g, l.path)).find(Boolean);
  const head = [area ? `#area/${slug(label(area.file))}` : "", slug(kind) ? `#log/${slug(kind)}` : "#log", ...all.map((f) => linkTo(app, f, file.path))].filter(Boolean).join(" ");
  const entry = [`\t- [.] ${head}`, ...text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => `\t\t- ${l}`)];
  await app.vault.process(file, (d) => insertLog(d, time, entry));
  return file;
}

export class CreateModal extends Modal {
  private name = "";
  private up = "";
  private due = "";
  constructor(app: App, private kind: Kind, private parent?: TFile, private done?: (f: TFile) => void) { super(app); }

  async onOpen() {
    const k = KINDS[this.kind];
    this.setTitle(t(`New ${k.name().toLowerCase()}`, `${k.name()} baru`));
    const g = await graph(this.app);
    const el = this.contentEl;
    new Setting(el).setName(t("Name", "Nama")).addText((c) => {
      c.onChange((v) => (this.name = v));
      c.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void this.submit(); } });
      window.setTimeout(() => c.inputEl.focus(), 0);
    });
    if (k.up) {
      if (this.parent) this.up = this.parent.path;
      const choices = k.up.flatMap((type) => ofType(g, type)).map((n) => ({ value: n.file.path, label: n.file.basename }));
      new Setting(el).setName(t("Belongs to", "Bagian dari")).setDesc(k.up.map((x) => KINDS[x as Kind].name()).join(" / ")).addText((c) => {
        c.setValue(this.up).setPlaceholder(t("Search…", "Cari…")).onChange((v) => (this.up = v.trim()));
        new InputSuggest(this.app, c.inputEl, () => choices, (v) => (this.up = v));
      });
    }
    if (k.fields?.includes("due")) new Setting(el).setName(t("Due date", "Tenggat")).addText((c) => { c.inputEl.type = "date"; c.onChange((v) => (this.due = v)); });
    new Setting(el).addButton((b) => b.setButtonText(t("Create", "Buat")).setCta().onClick(() => void this.submit()));
  }
  onClose() { this.contentEl.empty(); }

  private busy = false;
  private async submit() {
    if (this.busy) return;
    this.busy = true;
    try {
      const up = this.up ? this.app.vault.getFileByPath(this.up) ?? this.app.metadataCache.getFirstLinkpathDest(this.up, "") : null;
      if (this.up && !up) throw new Error(t(`Note not found: ${this.up}`, `Catatan tidak ditemukan: ${this.up}`));
      const file = await createNote(this.app, this.kind, this.name, { up: up ? [linkTo(this.app, up)] : "", due: this.due });
      this.close();
      if (this.done) this.done(file);
      else await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (e) {
      new Notice((e as Error).message);
    } finally { this.busy = false; }
  }
}
export { config };

/** Templates a note can start from; the journal ones belong to the daily, weekly, monthly and yearly notes. */
export function noteTemplates(app: App): TFile[] {
  const dir = templatesFolder();
  return app.vault.getMarkdownFiles()
    .filter((f) => f.path.startsWith(dir + "/") && /Template$/.test(f.basename) && !/^(Daily|Weekly|Monthly|Yearly) Note Template$/.test(f.basename))
    .sort((a, b) => a.basename.localeCompare(b.basename));
}

/** The dashboard's type for a Category, as the notes of the vault were given it. */
const TYPE_OF: Record<string, string> = { projects: "project", source: "source", clippings: "source", tasks: "task", meetings: "meeting", people: "person", journal: "journal", reference: "source", references: "source" };

const names = (value: unknown): string[] => [value].flat().filter(Boolean).map((v) =>
  String(v).replace(/^\[\[|\]\]$/g, "").split("|")[0].split("/").pop()!.replace(/\.md$/i, ""));

/** Match old template fields to the vault's existing Category and Subject pages. */
export function templateClassification(fm: Record<string, unknown>, template: string, categories: string[], subjects: string[]) {
  const find = (values: string[], name: string) => values.find((v) => v.toLowerCase() === name.toLowerCase());
  const legacy = names(fm.categories ?? fm.category);
  const category = names(fm.Category).map((n) => find(categories, n)).find(Boolean)
    ?? legacy.map((n) => find(categories, n)).find(Boolean) ?? "";
  const matched = [...names(fm.Subjects), ...legacy].map((n) => find(subjects, n)).filter((n): n is string => !!n);
  if (!matched.length) {
    const stem = template.replace(/ Template$/, "").toLowerCase();
    const inferred = subjects.find((s) => {
      const name = s.toLowerCase();
      return name === stem || name === stem + "s" || name === stem + "es";
    });
    if (inferred) matched.push(inferred);
  }
  return { category, subjects: [...new Set(matched)] };
}

const taxonomyFiles = (app: App, folder: string) => app.vault.getMarkdownFiles()
  .filter((f) => f.parent?.path === folder && !/\bMOC$/i.test(f.basename))
  .sort((a, b) => a.basename.localeCompare(b.basename));

/** A note from a template: through Templater when the template has its code, else with {{title}} and {{date}} filled in. */
export async function createFromTemplate(app: App, tpl: TFile, name: string, classification?: { category: string; subjects: string[] }): Promise<TFile> {
  const title = safeName(name);
  if (!title) throw new Error(t("Enter a name first.", "Isi namanya dulu."));
  const categories = isSuper() ? taxonomyFiles(app, SUPER.categories) : [];
  const subjects = isSuper() ? taxonomyFiles(app, SUPER.subjects) : [];
  const chosen = classification ?? templateClassification(app.metadataCache.getFileCache(tpl)?.frontmatter ?? {}, tpl.basename, categories.map((f) => f.basename), subjects.map((f) => f.basename));
  const categoryFile = categories.find((f) => f.basename === chosen.category);
  const subjectFiles = chosen.subjects.map((name) => subjects.find((f) => f.basename === name));
  if (isSuper() && !categoryFile) throw new Error(t("Choose an existing Category before creating this note.", "Pilih Category yang sudah ada sebelum membuat catatan."));
  if (isSuper() && subjectFiles.some((f) => !f)) throw new Error(t("Choose existing Subjects from the vault.", "Pilih Subjects yang sudah ada di vault."));
  const folder = isSuper() ? SUPER.sparks : inRoot("Notes");
  await ensureFolder(app, folder);
  const path = freePath(app, folder, title, "md");
  let file = await viaTemplater(app, tpl, path);
  if (!file) {
    // Without Templater its code would stay in the note, so the few common calls are done here and the rest is left out.
    const text = fill(await app.vault.cachedRead(tpl), title)
      .replace(/<%\s*tp\.date\.now\(\s*(?:["'`]([^"'`]*)["'`])?[^)]*\)\s*%>/g, (_, f) => moment().format(f || "YYYY-MM-DD"))
      .replace(/<%\s*tp\.file\.title\s*%>/g, title).replace(/<%[\s\S]*?%>/g, "");
    file = await app.vault.create(path, text);
  }
  const made = file;
  // Normalize only the new note. The template and existing vault notes stay intact.
  await app.fileManager.processFrontMatter(made, (fm) => {
    if (!isSuper()) return;
    fm.Category = linkTo(app, categoryFile!, made.path);
    fm.Subjects = subjectFiles.filter((f): f is TFile => !!f).map((f) => linkTo(app, f, made.path));
    delete fm.categories;
    delete fm.category;
    if (typeof fm.type !== "string" || !fm.type.trim()) fm.type = TYPE_OF[categoryFile!.basename.toLowerCase()] ?? "note";
    if (fm.created === undefined) fm.created = moment().format("YYYY-MM-DD");
  });
  return made;
}

export class TemplateModal extends Modal {
  private name = "";
  private static last = "";
  private category = "";
  private subjects = "";
  constructor(app: App, private template = "", private done?: (f: TFile) => void) { super(app); }

  onOpen() {
    const list = noteTemplates(this.app);
    const el = this.contentEl;
    this.setTitle(t("New note from a template", "Catatan baru dari template"));
    if (!list.length) { el.createEl("p", { text: t(`No templates in ${templatesFolder()}.`, `Belum ada template di ${templatesFolder()}.`) }); return; }
    const pick = list.find((f) => f.path === this.template || f.basename === this.template) ?? list.find((f) => f.path === TemplateModal.last) ?? list[0];
    this.template = pick.path;
    let refresh = () => {};
    new Setting(el).setName(t("Template", "Template")).addDropdown((c) => {
      for (const f of list) c.addOption(f.path, f.basename.replace(/ Template$/, ""));
      c.setValue(this.template).onChange((v) => { this.template = v; refresh(); });
    });
    new Setting(el).setName(t("Name", "Nama")).addText((c) => {
      c.setPlaceholder(t("Name of the note", "Nama catatan")).onChange((v) => (this.name = v));
      c.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void this.submit(); } });
      window.setTimeout(() => c.inputEl.focus(), 0);
    });
    if (isSuper()) {
      const categories = taxonomyFiles(this.app, SUPER.categories).map((f) => f.basename);
      const subjects = taxonomyFiles(this.app, SUPER.subjects).map((f) => f.basename);
      let categoryControl: { setValue(value: string): unknown };
      let subjectsControl: { setValue(value: string): unknown };
      new Setting(el).setName("Category").setDesc(t("What kind of note is this?", "Apa jenis catatan ini?")).addDropdown((c) => {
        c.addOption("", t("Choose a Category", "Pilih Category"));
        for (const name of categories) c.addOption(name, name);
        categoryControl = c;
        c.onChange((v) => (this.category = v));
      });
      new Setting(el).setName("Subjects").setDesc(t("Existing Subject pages, separated by commas. Optional.", "Halaman Subject yang sudah ada, dipisah koma. Opsional.")).addText((c) => {
        c.setPlaceholder("WORK, MEETINGS");
        subjectsControl = c;
        c.onChange((v) => (this.subjects = v));
      });
      refresh = () => {
        const tpl = this.app.vault.getFileByPath(this.template);
        const found = templateClassification(tpl ? this.app.metadataCache.getFileCache(tpl)?.frontmatter ?? {} : {}, tpl?.basename ?? "", categories, subjects);
        this.category = found.category;
        this.subjects = found.subjects.join(", ");
        categoryControl.setValue(this.category);
        subjectsControl.setValue(this.subjects);
      };
      refresh();
    }
    new Setting(el).addButton((b) => b.setButtonText(t("Create", "Buat")).setCta().onClick(() => void this.submit()));
  }

  private async submit() {
    const tpl = this.app.vault.getFileByPath(this.template);
    if (!tpl) return void new Notice(t("That template is gone.", "Template itu sudah tidak ada."));
    try {
      const available = taxonomyFiles(this.app, SUPER.subjects).map((f) => f.basename);
      const selected = this.subjects.split(",").map((s) => s.trim()).filter(Boolean);
      const subjects = selected.map((s) => available.find((n) => n.toLowerCase() === s.toLowerCase()) ?? s);
      const f = await createFromTemplate(this.app, tpl, this.name, isSuper() ? { category: this.category, subjects } : undefined);
      TemplateModal.last = tpl.path;
      this.close();
      if (this.done) this.done(f);
      else await this.app.workspace.getLeaf("tab").openFile(f);
    } catch (e) { new Notice((e as Error).message); }
  }
}
