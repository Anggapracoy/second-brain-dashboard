import { App, Modal, Notice, Setting, TFile, normalizePath } from "obsidian";
import { Dashboard, EXT, WidgetConfig, newId, serializeDashboard } from "./model";
import { SUPER, inRoot, metrics, templatesFolder } from "./config";
import { KINDS, addLog, createNote, linkTo, openPeriodNote, templates } from "./create";
import { graph, invalidate } from "./graph";
import { dailyOptions, ensureFolder, freePath, moment } from "./vault";
import { dashboardPath } from "./workflow";
import { t } from "./i18n";

const table = (name: string, filters: string[], order: string[], extra = "") =>
  `  - type: table\n    name: ${name}\n    filters:\n      and:\n${filters.map((f) => `        - '${f}'`).join("\n")}\n    order:\n${order.map((o) => `      - ${o}`).join("\n")}\n${extra}`;
const type = (x: string) => `list(type).contains("${x}")`;

function projectBase() {
  const up = "list(up).contains(this)";
  const cols = ["file.name", "summary", "status"];
  const newest = "    sort:\n      - property: file.name\n        direction: DESC\n";
  return `filters:\n  and:\n    - file.ext == "md"\n    - '!file.inFolder("${templatesFolder()}")'\nviews:\n`
    + table("Child notes", [up, `!${type("hub")}`, `!${type("project")}`, `!${type("task")}`, `!${type("meeting")}`, `!${type("work-session")}`], ["file.name", "type", "summary"])
    + table("Hubs", [up, type("hub")], ["file.name", "summary"])
    + table("Projects", [up, type("project")], [...cols, "due"])
    + table("Sessions", [up, `${type("work-session")} || ${type("meeting")}`], ["file.name", "type", "summary"], newest)
    + table("Tasks", [up, type("task")], ["file.name", "status", "priority", "due"])
    + table("Related notes", ["list(related).contains(this)"], ["file.name", "type", "summary"])
    + table("Participants", ["list(participants).contains(this)"], ["file.name", "summary"], newest);
}

function journalBase() {
  const day = "/^\\d{4}-\\d{2}-\\d{2}$/.matches(file.basename)";
  const list = metrics().map((m) => m.key);
  const images = ["formula.image_1", "formula.image_2", "formula.image_3"];
  const oldest = "    sort:\n      - property: file.name\n        direction: ASC\n";
  const stats = oldest + `    summaries:\n${list.map((k) => `      ${k}: Mean`).join("\n")}\n`;
  let out = `filters:\n  and:\n    - file.ext == "md"\n    - '!file.inFolder("${templatesFolder()}")'\nformulas:\n`
    + [0, 1, 2].map((i) => `  image_${i + 1}: image(file.embeds[${i}])\n`).join("") + "views:\n"
    + table("Years ago", [day, `date(file.basename).format("MM-DD") == date(this.file.basename).format("MM-DD")`, `date(file.basename) < date(this.file.basename)`], ["file.name", "summary", ...images], "    sort:\n      - property: file.name\n        direction: DESC\n")
    + table("Created this day", [`file.ctime.format("YYYY-MM-DD") == this.file.basename`, `!${type("daily")}`], ["file.name", "type", "summary"]);
  for (const [name, format] of [["Week", "gggg-[W]ww"], ["Month", "YYYY-MM"], ["Quarter", "YYYY-[Q]Q"], ["Year", "YYYY"]]) {
    const same = [day, `date(file.basename).format("${format}") == this.file.basename`];
    out += table(name, same, ["file.name", "log-day-rating", "summary", ...images], oldest + (name === "Year" ? "    groupBy:\n      property: formula.month\n      direction: ASC\n" : ""))
      + table(`${name} stats`, same, ["file.name", ...list], stats);
  }
  // The built-in average counts days without a value as zero.
  return out.replace("formulas:\n", `summaries:\n  Mean: values.filter(!value.isEmpty()).mean().round(1)\nformulas:\n`).replace("views:\n", `  month: file.basename.slice(0, 7)\nviews:\n`);
}

const libraryBase = () => `filters:\n  and:\n    - file.ext == "md"\n    - '!file.inFolder("${templatesFolder()}")'\nviews:\n`
  + table("People", [type("person")], ["file.name", "summary", "up", "file.mtime"])
  + table("Sources", [type("source")], ["file.name", "kind", "author", "summary", "url"]);

const W = (type: string, title: string, icon: string, w: number, h: number, opts: Record<string, any> = {}, more: Partial<WidgetConfig> = {}): WidgetConfig =>
  ({ id: newId(), type, title, icon, w, h, opts, ...more });
const nav = () => W("nav", "", "panel-left", 2, 8, {}, { plain: true });
const auto = { auto: true };
const health = () => { const f = inRoot(`Areas/${t("Health", "Kesehatan")} (Area).md`); return f; };

function pages(): Record<string, WidgetConfig[]> {
  const journal = (period: string) => W("journal", "", "notebook-pen", 12, 3, { period }, { plain: true, auto: true });
  const section = (period: string, heading: string, icon: string, w = 6) => W("section", heading, icon, w, 4, { period, heading }, auto);
  const plan = t("Plan", "Rencana"), reflect = t("Reflection", "Refleksi");
  const review = (period: string) => [
    nav(), journal(period), section(period, plan, "map"), section(period, reflect, "lightbulb"),
    W("metrics", t("Metrics", "Metrik"), "chart-column", 12, 8, { period }, auto),
    W("review", t("What happened", "Yang terjadi"), "table-2", 12, 8, { period, images: true }, auto),
  ];
  const make = (k: keyof typeof KINDS) => ({ kind: "command", target: `second-brain-dashboard:new-${k}`, label: KINDS[k].name(), icon: KINDS[k].icon });
  return {
    Home: [
      nav(), W("header", "", "sun", 12, 2, {}, { plain: true }),
      W("logentry", t("Add log", "Tambah log"), "square-plus", 7, 4, {}, auto),
      W("links", t("New", "Buat baru"), "plus", 5, 4, { items: [make("task"), make("work-session"), make("meeting"), make("note"), make("project"), make("hub")] }),
      W("logs", t("Today", "Hari ini"), "scroll-text", 7, 7, { period: "day" }),
      W("tasks", t("Due now", "Jatuh tempo"), "list-checks", 5, 7, { filter: "today", limit: 30 }, { color: "green" }),
      W("projects", t("Projects", "Proyek"), "target", 12, 7, {}, { color: "purple", ...auto }),
      W("calendar", t("Calendar", "Kalender"), "calendar-days", 5, 7),
      W("review", t("This week", "Minggu ini"), "table-2", 7, 7, { period: "week", images: false }),
    ],
    Today: [
      nav(), journal("day"), section("day", t("Focus", "Fokus"), "crosshair"), W("logentry", t("Add log", "Tambah log"), "square-plus", 6, 4, {}, auto),
      W("logs", t("Log", "Log"), "scroll-text", 7, 8, { period: "day" }, auto),
      W("tasks", t("Due now", "Jatuh tempo"), "list-checks", 5, 7, { filter: "today", limit: 30 }, { color: "green" }),
      section("day", t("Pictures", "Gambar"), "image"), W("onthisday", t("On this day", "Pada hari ini"), "history", 6, 5, {}, auto),
    ],
    Week: review("week"), Month: review("month"), Quarter: review("quarter"), Year: review("year"),
    Areas: [nav(), W("structure", "", "pie-chart", 12, 14, {}, { plain: true, auto: true })],
    Projects: [nav(), W("projects", t("Projects", "Proyek"), "target", 12, 8, {}, auto), W("board", t("By status", "Menurut status"), "square-kanban", 12, 9, { type: "project", columns: "planned, active, on-hold, done" })],
    Tasks: [
      nav(), W("board", t("Task board", "Papan tugas"), "square-kanban", 12, 9, { type: "task", columns: "open, in-progress, waiting, done" }),
      W("tasks", t("By due date", "Menurut tenggat"), "list-checks", 6, 10, { filter: "all", group: "due", tag: "#task", limit: 100 }),
      W("tasks", t("By project", "Menurut proyek"), "target", 6, 10, { filter: "all", group: "project", tag: "#task", limit: 100 }),
      W("calendar", t("Calendar", "Kalender"), "calendar-days", 12, 13, { tasks: true }),
    ],
    Health: [
      nav(), journal("month"), W("metrics", t("Metrics", "Metrik"), "chart-column", 12, 8, { period: "month" }, auto),
      W("logs", t("Health log", "Log kesehatan"), "scroll-text", 7, 8, { period: "month", under: health() }, auto),
      W("tasks", t("Tasks", "Tugas"), "list-checks", 5, 8, { filter: "all", under: health() }),
    ],
    People: [nav(), W("base", t("People", "Orang"), "users", 12, 14, { file: inRoot("Bases/Library.base"), sub: "People" })],
    Sources: [nav(), W("base", t("Sources", "Sumber"), "book", 12, 14, { file: inRoot("Bases/Library.base"), sub: "Sources" })],
    Logs: [nav(), W("logs", t("Log search", "Cari log"), "scroll-text", 12, 14, { period: "all", find: true }, auto)],
    Recent: [nav(), W("recent", t("Modified last", "Terakhir diubah"), "clock", 12, 14, { by: "mtime", limit: 100 })],
  };
}

/** Dashboards for a Super Obsidian vault. They only read its notes and Bases, and write logs the Schema's way. */
function superPages(app: App): Record<string, WidgetConfig[]> {
  const has = (p: string) => !!app.vault.getAbstractFileByPath(p);
  const file = (p: string, label: string, icon: string) => `${label} | ${icon} | ${p}`;
  const nav = () => W("nav", "", "panel-left", 2, 8, { items: [
    `HEADQUARTERS | house | Home`,
    `## ${t("Journal", "Jurnal")}`, `${t("Today", "Hari ini")} | sun | Today`, `${t("This week", "Minggu ini")} | calendar | Week`, `${t("This month", "Bulan ini")} | calendar-days | Month`, `${t("This year", "Tahun ini")} | chart-no-axes-column | Year`,
    `## ${t("Knowledge", "Pengetahuan")}`, `Subjects | pie-chart | Subjects`, `${t("Projects", "Proyek")} | target | Projects`, `${t("Tasks", "Tugas")} | square-check | Tasks`, `${t("Categories", "Kategori")} | folder | Categories`, `Atomic | brain | Atomic`, `${t("Sources", "Sumber")} | book | Sources`,
    `## ${t("System", "Sistem")}`, ...(has("✱ Schema.md") ? [file("✱ Schema.md", "Schema", "book-open")] : []),
    `${t("Log search", "Cari log")} | scroll-text | Logs`, `${t("Modified last", "Terakhir diubah")} | clock | Recent`,
  ].join("\n") }, { plain: true });
  const journal = (period: string) => W("journal", "", "notebook-pen", 12, 3, { period }, { plain: true, auto: true });
  const logs = (period: string, title: string, w = 12) => W("logs", title, "scroll-text", w, 8, { period }, auto);
  const make = (k: keyof typeof KINDS, label: string) => ({ kind: "command", target: `second-brain-dashboard:new-${k}`, label, icon: KINDS[k].icon });
  const base = (name: string) => `04 x/Bases/${name}.base`;
  const bases = (name: string, title: string, icon: string) => has(base(name)) ? [W("base", title, icon, 12, 14, { file: base(name) })] : [W("recent", title, icon, 12, 14, { limit: 50 })];
  // One base, no row limit, read by type and Category. Older vaults without it fall back to a list.
  const know = (view: string, title: string, icon: string, h: number, color = "") => has(base("Knowledge"))
    ? W("base", title, icon, 12, h, { file: base("Knowledge"), sub: view }, color ? { color } : {}) : W("recent", title, icon, 12, h, { limit: 50 });
  // The review of a week, month or year, as in Construct By Dee: plan, ratings, what happened, review.
  const sec = (p: string, heading: string, icon: string, w = 12, h = 5) => W("section", "", icon, w, h, { period: p, heading }, auto);
  const period = (p: "week" | "month" | "year") => [
    nav(), journal(p),
    sec(p, "Plan", "map", 6), W("wheel", t("Life areas", "Bidang hidup"), "life-buoy", 6, 6, { period: p }, { color: "green", ...auto }),
    W("metrics", t("Sleep, energy and day rating", "Tidur, energi, dan nilai hari"), "chart-column", 12, 8, { period: p }, auto),
    ...(p === "year" ? [] : [W("review", t("What happened", "Yang terjadi"), "table-2", 12, 8, { period: p, images: true }, auto)]),
    sec(p, "Review", "lightbulb"),
    logs(p, t(`Logs this ${p}`, `Log ${p === "week" ? "minggu" : p === "month" ? "bulan" : "tahun"} ini`)),
  ];
  // One-click buttons for the templates you are most likely to start from.
  const tpls = [["Clipping", "scissors"], ["Book", "book"], ["Movie", "clapperboard"], ["Recipe", "chef-hat"], ["People", "user"], ["Meeting", "users"], ["BJJ Technique Log", "hand-fist"], ["Quote", "quote"]]
    .filter(([n]) => has(`${SUPER.templates}/${n} Template.md`)).map(([n, icon]) => ({ kind: "template", target: `${SUPER.templates}/${n} Template.md`, label: n, icon }));
  const hq = "⁕HEADQUARTERS.md";
  const heading = (text: string) => W("markdown", "", "text", 12, 1, { text: `## ${text}` }, { plain: true, ...auto });
  // Quick Access of HEADQUARTERS, without the links whose notes are gone.
  const areas = [["Health", "heart-pulse"], ["Wealth", "wallet"], ["Career", "briefcase"], ["Personal Development", "sprout"], ["Social", "users"], ["Leisure", "palette"], ["Environment", "house"]]
    .filter(([n]) => has(`${SUPER.sparks}/Life Area - ${n}.md`)).map(([n, icon]) => ({ kind: "file", target: `${SUPER.sparks}/Life Area - ${n}.md`, label: n, icon }));
  const quick = [["02 Categories/Journal.md", "Journal", "notebook"], ["01 Sparks/Weekly Home Dashboard.md", "Weekly Home Dashboard", "calendar-range"], ["05 AIOS/✱ Index.md", "AIOS Index", "folder-tree"], ["01 Sparks/Recents.md", "Recents", "history"]]
    .filter(([f]) => has(f)).map(([target, label, icon]) => ({ kind: "file", target, label, icon }));
  const baseOr = (name: string, title: string, icon: string, w: number, color = "") => has(base(name)) ? [W("base", title, icon, w, 8, { file: base(name) }, color ? { color } : {})] : [];
  const part = (heading: string, _title: string, icon: string) => has(hq) ? [W("embed", "", icon, 4, 5, { file: hq, sub: heading }, auto)] : [];
  return {
    // HEADQUARTERS as one overview: journal, knowledge and system. Parts of the old note are read live from it.
    Home: [
      nav(), W("header", "", "sun", 12, 2, {}, { plain: true }),
      ...(quick.length ? [W("links", "Quick Access", "zap", 12, 2, { items: quick }, auto)] : []),
      W("tasks", t("Due today or overdue", "Jatuh tempo hari ini atau lewat"), "list-checks", 6, 6, { filter: "today", limit: 20 }, { color: "green", ...auto }),
      W("tasks", t("Next tasks", "Tugas berikutnya"), "list-todo", 6, 6, { filter: "all", group: "due", limit: 15 }, auto),
      ...(has(hq) ? [W("callout", "", "calendar-check", 12, 8, { file: hq, find: "Hari Ini" }, { color: "blue", ...auto })] : []),
      heading(t("Journal", "Jurnal")),
      W("logentry", t("Add log", "Tambah log"), "square-plus", 6, 4, {}, auto), logs("day", t("Today", "Hari ini"), 6),
      logs("week", t("This week", "Minggu ini"), 6), logs("month", t("This month", "Bulan ini"), 6),
      // The seven life areas: ongoing responsibilities, each gathering the Subjects it looks after.
      ...(areas.length ? [W("links", t("Life areas", "Area hidup"), "compass", 12, 2, { items: areas }, auto)] : []),
      heading(t("Knowledge", "Pengetahuan")),
      ...baseOr("Maps Of Contents", "Subjects", "map", 12, "green"),
      W("projects", t("Projects", "Proyek"), "target", 12, 7, {}, { color: "purple", ...auto }),
      ...(has(base("Knowledge")) ? [W("base", "Atomic", "brain", 6, 8, { file: base("Knowledge"), sub: "Atomic" }, { color: "purple" }), W("base", t("Sources", "Sumber"), "book", 6, 8, { file: base("Knowledge"), sub: "Sources" })]
        : [...baseOr("Atomic", "Atomic", "brain", 6, "purple"), ...baseOr("Sources", t("Sources", "Sumber"), "book", 6)]),
      W("links", t("Categories", "Kategori"), "folder", 12, 2, { items: ["Atomic", "Clippings", "Evergreen", "Journal", "Projects", "Source", "Statements", "Tasks", "Things"].filter((c) => has(`02 Categories/${c}.md`)).map((c) => ({ kind: "file", target: `02 Categories/${c}.md`, label: c, icon: "folder" })) }, auto),
      heading(t("System", "Sistem")),
      ...part("⚡ Active", "Active", "zap"), ...part("📂 Categories", "Categories", "folder"),
      W("links", t("New", "Buat baru"), "plus", 4, 4, { items: [make("task", t("Task", "Tugas")), make("project", "Projects"), make("meeting", t("Meeting", "Rapat")), make("note", "Atomic"), make("source", "Source"),
        { kind: "command", target: "second-brain-dashboard:new-from-template", label: t("From template…", "Dari template…"), icon: "file-plus" }] }),
      ...(tpls.length ? [W("links", t("New from template", "Baru dari template"), "file-plus", 12, 2, { items: tpls }, auto)] : []),
      ...baseOr("Journal", t("Journal notes", "Catatan jurnal"), "notebook", 6), ...baseOr("Recent", t("Recently changed", "Baru diubah"), "clock", 6),
      ...baseOr("AIOS Wiki", "AI Wiki", "bot", 12),
    ],
    Today: [
      nav(), journal("day"),
      W("section", "", "crosshair", 7, 7, { period: "day", heading: "Focus" }, auto), logs("day", "Log Page", 5),
      W("logentry", t("Add log", "Tambah log"), "square-plus", 7, 4, {}, auto),
      W("tasks", t("Due now", "Jatuh tempo"), "list-checks", 5, 6, { filter: "today", limit: 30 }, { color: "green", ...auto }),
      W("pages", "", "notebook-pen", 7, 6, { period: "day", headings: "Morning Pages, Evening Pages, Pictures, Daily Note" }, auto), W("onthisday", t("On this day", "Pada hari ini"), "history", 5, 5, {}, auto),
    ],
    Tasks: [
      nav(), W("links", "", "plus", 12, 2, { items: [make("task", t("New task", "Tugas baru")), make("project", t("New project", "Proyek baru")), make("meeting", t("New meeting", "Rapat baru"))] }, { plain: true, ...auto }),
      W("board", t("Task board", "Papan tugas"), "square-kanban", 12, 9, { type: "task", columns: "open, in-progress, waiting, done" }),
      W("tasks", t("By due date", "Menurut tenggat"), "list-checks", 6, 10, { filter: "all", group: "due", limit: 100 }),
      W("tasks", t("By project", "Menurut proyek"), "target", 6, 10, { filter: "all", group: "project", limit: 100 }),
      W("calendar", t("Calendar", "Kalender"), "calendar-days", 12, 13, { tasks: true }),
    ],
    Week: period("week"), Month: period("month"), Year: period("year"),
    Subjects: [nav(), W("structure", "", "pie-chart", 12, 14, {}, { plain: true, auto: true })],
    Projects: [nav(), W("projects", t("Projects", "Proyek"), "target", 12, 8, {}, auto), W("board", t("By status", "Menurut status"), "square-kanban", 12, 9, { type: "project", columns: "active, on-hold, done" })],
    Atomic: [nav(), know("Atomic", "Atomic", "brain", 9), know("Other notes", t("Other notes: Statements, Evergreen, Things", "Catatan lain: Statements, Evergreen, Things"), "file-text", 5)],
    Sources: [nav(), know("Sources", t("Sources, clippings and videos", "Sumber, clipping, dan video"), "book", 14)],
    Categories: [nav(), know("Categories", t("Categories", "Kategori"), "folder", 8), know("No Category", t("No Category yet", "Belum ada Category"), "inbox", 8, "orange")],
    Logs: [nav(), W("logs", t("Log search", "Cari log"), "scroll-text", 12, 14, { period: "all", find: true }, auto)],
    Recent: [nav(), W("recent", t("Modified last", "Terakhir diubah"), "clock", 12, 14, { by: "mtime", limit: 100 })],
  };
}

/** Write the standard dashboards again. Older files move to a backup folder first, so edits are not lost. */
export async function rebuildSuper(app: App): Promise<{ made: number; backup: string }> {
  const stamp = moment().format("YYYY-MM-DD HHmm");
  const backup = `${SUPER.dashboards}/Backup ${stamp}`;
  const made: string[] = [];
  for (const [name, widgets] of Object.entries(superPages(app))) {
    const path = dashboardPath(name);
    const old = app.vault.getFileByPath(path);
    if (old) {
      await ensureFolder(app, backup);
      await app.fileManager.renameFile(old, `${backup}/${name}.brain`);
    }
    await put(app, path, serializeDashboard({ version: 1, widgets }), made);
  }
  return { made: made.length, backup };
}

/** Does this vault follow Super Obsidian? */
export const looksSuper = (app: App) => [SUPER.sparks, SUPER.subjects, SUPER.categories].every((p) => app.vault.getAbstractFileByPath(p));

/** Only dashboards: the vault's folders, templates and notes stay as they are. */
export async function setupSuper(app: App): Promise<{ home: string; made: number; samples: Record<string, string> }> {
  const made: string[] = [];
  for (const [name, widgets] of Object.entries(superPages(app))) await put(app, dashboardPath(name), serializeDashboard({ version: 1, widgets }), made);
  return { home: dashboardPath("Home"), made: made.length, samples: {} };
}

const AREAS = () => [["Health", "Kesehatan"], ["Wealth", "Keuangan"], ["Career", "Karier"], ["Personal development", "Pengembangan diri"], ["Social", "Sosial"], ["Leisure", "Rekreasi"], ["Environment", "Lingkungan"]].map(([en, id]) => t(en, id));

/** Instructions that let Claude Code file notes the way the dashboards expect. */
function claudeFiles(app: App): Record<string, string> {
  const d = dailyOptions(app);
  const skill = (name: string, description: string, body: string) => ({ [`.claude/skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n` });
  const rules = `# Second brain

This vault is a tree: area > hub > project > session, task or note. Place comes from properties, not folders.

## Properties

- \`type\`: area, hub, project, work-session, meeting, task, note, person, source or daily
- \`up\`: list of links to the parent, for example \`["[[Running (Hub)]]"]\`. A note can have more than one parent.
- \`related\`: links to notes that help but do not own this one
- \`summary\`: one or two plain sentences. Always fill it in, because the dashboards show it.
- \`status\`: open, in-progress, waiting or done for tasks; planned, active, on-hold or done for projects
- \`due\`: YYYY-MM-DD

## Files

- Templates: \`${templatesFolder()}/\`. Start every new note from the one for its type and replace {{title}} and {{date}}.
- Folders: ${Object.values(KINDS).map((k) => `\`${inRoot(k.folder)}\` (${k.template.toLowerCase()})`).join(", ")}
- Names: \`Running (Hub)\`, \`Project - Berlin trip\`, \`Task - Book flights\`, \`2026-01-31 Meeting with Sam\`, \`2026-01-31 Work session on taxes\`
- Daily notes: \`${d.folder || "/"}\`, format \`${d.format}\`. Reviews sit in the same folder: \`2026-W05\`, \`2026-01\`, \`2026-Q1\`, \`2026\`.

## Daily notes first

Log everything under \`## Log\` in today's daily note, in order of time. Indent with tabs:

\`\`\`markdown
- 08:30
	- [.] #area/health #log/run [[Project - Berlin trip]] [[Running (Hub)]]
		- 10 km, steady
\`\`\`

\`[.]\` marks a log. \`[ ] #task\` marks a task and \`[ ] #question\` an open question. Link each one to its project, with an optional \`📅 YYYY-MM-DD\`.

Metrics in the daily note's properties: ${metrics().map((m) => `\`${m.key}\` (${m.min} to ${m.max})`).join(", ")}.

## Rules

- Look for an existing project, hub or person before you make a new one.
- Never delete or rename notes, and never change what the user wrote, unless they ask.
- Do not guess ratings or facts. Ask, or leave them empty.
`;
  return {
    "CLAUDE.md": rules,
    ...skill("log", "Log something the user did in today's daily note. Use when they say log, or tell you what they just did.", "1. Read CLAUDE.md for the log format.\n2. Find the project, hub and people the user means. Ask only if two fit equally well.\n3. Open today's daily note, or create it from the Daily template.\n4. Add the entry under `## Log` in order of time. Use the time they gave, or now.\n5. Reply with the line you added."),
    ...skill("work-session", "Start or close a work session on a project. Use when the user sits down to work on something.", "1. Create `YYYY-MM-DD Work session on <topic>` from the Work session template, with `up` set to the project.\n2. Search the vault for earlier sessions and notes on the topic, and list links to them with one line each. Use the user's own notes, not new ideas.\n3. Log the start in the daily note with a link to the session.\n4. At the end, write the `summary`, move reusable facts into notes of their own with `up` set, and add open points as `- [ ] #task` lines linked to the project."),
    ...skill("meeting", "Turn a transcript or rough notes into a meeting note. Use when the user shares meeting notes.", "1. Create `YYYY-MM-DD Meeting <topic>` from the Meeting template. Set `up` to the project and `participants` to links to people. Create missing people from the Person template.\n2. Fill in Notes, Decisions and Follow-ups using only what was said. Write follow-ups as `- [ ] #task … [[Project]]`, with the owner and date if given.\n3. Write the `summary`.\n4. Log the meeting in the daily note."),
    ...skill("process-source", "Save an article, video or book as a source note. Use when the user shares a link or text to keep.", "1. Create a note from the Source template with `kind`, `url`, `author` and `summary`.\n2. Write the key points in your own words, and mark quotes as quotes.\n3. Set `up` to the hub or project it helps, and `related` to notes that already cover the topic."),
    ...skill("review", "Prepare a weekly, monthly or yearly review from the daily notes.", "1. Open the review note for the period, or create it from its template.\n2. Read the daily notes of the period. Under Reflection, list what moved per area, wins, and what got stuck, with links to the days.\n3. Compare the average of each metric with the period before. Say how many days have a value.\n4. Suggest at most three priorities for the next period and ask the user before you write them under Plan."),
  };
}

export interface SetupOptions { daily: boolean; claude: boolean; sample: boolean; super: boolean }

async function put(app: App, path: string, text: string, made: string[]) {
  const p = normalizePath(path);
  if (await app.vault.adapter.exists(p)) return;
  const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  if (p.split("/").some((x) => x.startsWith("."))) {
    // Obsidian does not index hidden folders, so write them directly.
    let at = "";
    for (const part of dir.split("/")) {
      at = at ? `${at}/${part}` : part;
      if (!(await app.vault.adapter.exists(at))) await app.vault.adapter.mkdir(at);
    }
    await app.vault.adapter.write(p, text);
  } else {
    if (dir) await ensureFolder(app, dir);
    await app.vault.create(p, text);
  }
  made.push(p);
}

export const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}-${h}`;
};

/** Create everything the workflow needs. Files that exist stay as they are. */
export async function setup(app: App, o: SetupOptions): Promise<{ home: string; made: number; samples: Record<string, string> }> {
  const made: string[] = [];
  for (const k of Object.values(KINDS)) await ensureFolder(app, inRoot(k.folder));
  for (const [name, text] of Object.entries(templates())) await put(app, `${templatesFolder()}/${name}.md`, text, made);
  if (o.daily) {
    const daily = (app as any).internalPlugins?.getPluginById?.("daily-notes");
    if (daily?.instance) {
      const opt = (daily.instance.options ??= {});
      opt.folder ||= inRoot("Journal");
      opt.template ||= `${templatesFolder()}/Daily`;
      if (!daily.enabled) await daily.enable(true);
      await daily.saveData(opt);
      await ensureFolder(app, opt.folder);
    }
  }
  await put(app, inRoot("Bases/Project.base"), projectBase(), made);
  await put(app, inRoot("Bases/Journal.base"), journalBase(), made);
  await put(app, inRoot("Bases/Library.base"), libraryBase(), made);
  for (const name of AREAS()) if (!app.vault.getFileByPath(inRoot(`Areas/${name} (Area).md`))) made.push((await createNote(app, "area", name)).path);
  for (const [name, widgets] of Object.entries(pages())) {
    const dash: Dashboard = { version: 1, widgets };
    await put(app, dashboardPath(name), serializeDashboard(dash), made);
  }
  if (o.claude) for (const [path, text] of Object.entries(claudeFiles(app))) await put(app, path, text, made);
  const samples = o.sample ? await sample(app) : {};
  return { home: dashboardPath("Home"), made: made.length, samples };
}

/** A small, made-up life that shows how the parts connect. */
async function sample(app: App): Promise<Record<string, string>> {
  const files = new Set<TFile>();
  const now = moment();
  const day = (n: number) => now.clone().add(n, "days").format("YYYY-MM-DD");
  const area = (en: string, id: string) => app.vault.getFileByPath(inRoot(`Areas/${t(en, id)} (Area).md`));
  const add = async (kind: keyof typeof KINDS, name: string, up: (TFile | null)[], props: Record<string, any> = {}, body = "") => {
    const f = await createNote(app, kind, name, { up: up.filter((x): x is TFile => !!x).map((x) => linkTo(app, x)), ...props });
    if (body) await app.vault.append(f, "\n" + body);
    files.add(f);
    return f;
  };
  const run = await add("hub", t("Running", "Lari"), [area("Health", "Kesehatan")], { summary: t("Everything about running.", "Semua tentang lari.") });
  const cook = await add("hub", t("Cooking", "Memasak"), [area("Leisure", "Rekreasi"), area("Health", "Kesehatan")]);
  const tax = await add("hub", t("Taxes", "Pajak"), [area("Wealth", "Keuangan")]);
  const race = await add("project", t("City half marathon", "Half marathon kota"), [run], { due: day(75), summary: t("Finish under two hours.", "Selesai di bawah dua jam.") });
  const plan = await add("project", t("Training plan", "Rencana latihan"), [race], { due: day(20) });
  const dinner = await add("project", t("Dinner for six", "Makan malam berenam"), [cook], { due: day(5) });
  const ret = await add("project", t("Tax return", "Lapor pajak"), [tax], { due: day(60) });
  const old = await add("project", t("First 10K", "10K pertama"), [run], { status: "done", due: day(-50) });
  const sam = await add("person", "Sam", [run], { summary: t("Running friend.", "Teman lari.") });
  await add("task", t("Choose a training plan", "Pilih rencana latihan"), [plan], { due: day(2), status: "in-progress", priority: "high" });
  await add("task", t("Buy new shoes", "Beli sepatu baru"), [race], { due: day(-1), priority: "medium" });
  await add("task", t("Collect receipts", "Kumpulkan kuitansi"), [ret], { due: day(14) });
  await add("task", t("Write the menu", "Susun menu"), [dinner], { status: "done", due: day(-2) });
  await add("meeting", t("with Sam on the race", "dengan Sam soal lomba"), [race], { participants: [linkTo(app, sam)], summary: t("Two easy runs and one long run per week.", "Dua lari santai dan satu lari jauh per minggu.") });
  await add("work-session", t("on the training plan", "untuk rencana latihan"), [plan], { summary: t("Compared three plans.", "Membandingkan tiga rencana.") },
    `- [ ] #question ${t("Is four runs a week too much?", "Apakah empat kali lari seminggu terlalu banyak?")} ${linkTo(app, race)}\n`);
  const note = await add("note", t("What to eat before a long run", "Makan apa sebelum lari jauh"), [cook, run], { related: [linkTo(app, race)], summary: t("Pasta the night before, banana in the morning.", "Pasta malam sebelumnya, pisang di pagi hari.") });
  await add("source", t("Running cadence explained", "Penjelasan irama lari"), [run], { kind: "article", related: [linkTo(app, note)] });
  await indexed(app, [...files]);

  const lines: [TFile, string, string, string][] = [
    [race, "run", "07:30", t("5 km, easy", "5 km, santai")], [race, "run", "07:15", t("8 km in the rain", "8 km saat hujan")],
    [dinner, "cooking", "18:30", t("Tried the main course", "Mencoba menu utama")], [ret, "admin", "10:00", t("Sorted last year's papers", "Merapikan berkas tahun lalu")],
    [plan, "planning", "20:00", t("Read about long runs", "Membaca soal lari jauh")], [sam, "social", "12:30", t("Coffee and race talk", "Ngopi sambil membahas lomba")], [old, "run", "08:00", t("10 km, new best", "10 km, rekor baru")],
  ];
  const list = metrics();
  // Today stays empty, so nothing made up lands in the user's own day.
  for (const back of [365, ...Array.from({ length: 45 }, (_, i) => 45 - i)]) {
    const d = now.clone().subtract(back, "days");
    const before = new Set(app.vault.getMarkdownFiles().map((f) => f.path));
    const f = await openPeriodNote(app, "day", d);
    if (before.has(f.path)) continue;
    const wave = Math.max(-2, Math.min(2, Math.round(1.6 * Math.sin(back / 4) + 0.5)));
    const [link, kind, time, text] = lines[(back * 5 + 3) % (back > 48 || back < 46 && back > 40 ? lines.length : lines.length - 1)];
    await app.fileManager.processFrontMatter(f, (fm) => {
      list.forEach((m, i) => { if ((back + i) % 9) fm[m.key] = m.min < 0 ? Math.max(m.min, Math.min(m.max, wave - ((back + i) % 3 === 0 ? 1 : 0))) : Math.min(m.max, 6.5 + ((back * 3) % 5) / 2); });
      fm.summary = text;
    });
    await addLog(app, d, time, text, [link], kind);
    files.add(f);
  }
  const out: Record<string, string> = {};
  for (const f of files) out[f.path] = hash(await app.vault.read(f));
  return out;
}

/** Wait until Obsidian has read the links of new notes, for at most five seconds. */
async function indexed(app: App, files: TFile[]) {
  for (let i = 0; i < 50 && files.some((f) => !app.metadataCache.getFileCache(f)?.frontmatter); i++) await new Promise((r) => window.setTimeout(r, 100));
  invalidate(app);
  await graph(app);
}

/** Move sample notes to the trash. Notes that were edited stay. */
export async function removeSamples(app: App, samples: Record<string, string>) {
  let gone = 0, kept = 0;
  for (const [path, h] of Object.entries(samples)) {
    const f = app.vault.getFileByPath(path);
    if (!f) continue;
    if (hash(await app.vault.read(f)) !== h) { kept++; continue; }
    await app.fileManager.trashFile(f);
    gone++;
  }
  return { gone, kept };
}

export class SetupModal extends Modal {
  private o: SetupOptions;
  constructor(app: App, private run: (o: SetupOptions) => Promise<void>) {
    super(app);
    const d = dailyOptions(app);
    this.o = { daily: !d.folder && !d.template, claude: true, sample: false, super: looksSuper(app) };
  }
  onOpen() {
    const { contentEl: el, o } = this;
    this.setTitle(t("Set up your second brain", "Siapkan second brain Anda"));
    const intro = el.createEl("p");
    const own = el.createDiv();
    const toggle = (name: string, desc: string, key: keyof SetupOptions) =>
      new Setting(own).setName(name).setDesc(desc).addToggle((c) => c.setValue(o[key]).onChange((v) => (o[key] = v)));
    const show = () => {
      intro.setText(o.super
        ? t(`Only adds dashboards in ${SUPER.dashboards}. Your folders, templates and notes stay as they are, and logs are written in the Schema's format.`, `Hanya menambahkan dashboard di ${SUPER.dashboards}. Folder, template, dan catatan Anda tidak diubah, dan log ditulis dengan format Schema.`)
        : t("This creates folders, templates, three bases, seven areas and a set of dashboards. Files that already exist are not changed.", "Ini membuat folder, template, tiga base, tujuh area, dan satu set dashboard. Berkas yang sudah ada tidak diubah."));
      own.toggle(!o.super);
    };
    if (looksSuper(this.app)) new Setting(el).setName(t("Follow Super Obsidian", "Ikuti sistem Super Obsidian"))
      .setDesc(t("This vault has 01 Sparks, 02 Categories and 03 Subjects. Read Category, Subjects and the Log Page as they are.", "Vault ini punya 01 Sparks, 02 Categories, dan 03 Subjects. Baca Category, Subjects, dan Log Page apa adanya."))
      .addToggle((c) => c.setValue(o.super).onChange((v) => { o.super = v; show(); }));
    el.append(own);
    show();
    toggle(t("Set up daily notes", "Atur catatan harian"), t("Sets the folder and template of the Daily notes core plugin where they are empty.", "Mengisi folder dan template plugin inti Daily notes jika masih kosong."), "daily");
    toggle("Claude Code", t("Adds CLAUDE.md and five skills, so Claude Code can log, file and review for you.", "Menambahkan CLAUDE.md dan lima skill, supaya Claude Code bisa mencatat, menata, dan meninjau untuk Anda."), "claude");
    toggle(t("Add sample data", "Tambahkan data contoh"), t("Made-up projects and 45 days of notes. Remove them later in the plugin settings.", "Proyek rekaan dan catatan 45 hari. Bisa dihapus nanti lewat pengaturan plugin."), "sample");
    new Setting(el).addButton((b) => b.setButtonText(t("Set up", "Siapkan")).setCta().onClick(async () => {
      b.setDisabled(true).setButtonText(t("Working…", "Memproses…"));
      try { await this.run(o); this.close(); }
      catch (e) {
        console.error("DIVERDECK", e);
        new Notice(t(`Setup stopped: ${(e as Error).message}`, `Penyiapan terhenti: ${(e as Error).message}`));
        b.setDisabled(false).setButtonText(t("Set up", "Siapkan"));
      }
    }));
  }
  onClose() { this.contentEl.empty(); }
}

export async function createBlank(app: App, folder: string) {
  await ensureFolder(app, folder || "/");
  return app.vault.create(freePath(app, folder, "Dashboard", EXT), serializeDashboard({ version: 1, widgets: [] }));
}
