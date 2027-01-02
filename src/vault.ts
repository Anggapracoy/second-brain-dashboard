import { App, Notice, TFile, TFolder, moment as momentNs, normalizePath } from "obsidian";
import { toggleTaskLine } from "./model";
import { t } from "./i18n";

export const moment = momentNs;

export interface TaskItem { file: TFile; line: number; raw: string }

export const inFolder = (path: string, folder?: string) => {
  const f = folder ? normalizePath(folder) : "/";
  return f === "/" || path.startsWith(f + "/");
};

export const splitPaths = (s?: string) =>
  (s ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

/** Complete a task in its note. Uses the Tasks plugin when installed, so recurrence works. */
export async function completeTask(app: App, task: TaskItem) {
  const api = (app as any).plugins?.plugins?.["obsidian-tasks-plugin"]?.apiV1;
  let found = false;
  await app.vault.process(task.file, (data) => {
    const lines = data.split("\n");
    const at = lines[task.line] === task.raw ? task.line : lines.indexOf(task.raw);
    if (at < 0) return data;
    found = true;
    lines[at] = api?.executeToggleTaskDoneCommand
      ? api.executeToggleTaskDoneCommand(lines[at], task.file.path)
      : toggleTaskLine(lines[at]) + (/#task\b|📅/u.test(lines[at]) ? ` ✅ ${moment().format("YYYY-MM-DD")}` : "");
    return lines.join("\n");
  });
  if (!found) new Notice(t("That task has changed. Open the note to edit it.", "Tugas itu sudah berubah. Buka catatannya untuk mengedit."));
}

export async function ensureFolder(app: App, path: string) {
  const p = normalizePath(path);
  if (p === "/" || app.vault.getAbstractFileByPath(p) instanceof TFolder) return;
  await app.vault.createFolder(p);
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "/");

export function freePath(app: App, folder: string, name: string, ext: string) {
  const dir = normalizePath(folder || "/");
  const base = dir === "/" ? name : `${dir}/${name}`;
  let path = `${base}.${ext}`;
  for (let i = 1; app.vault.getAbstractFileByPath(path); i++) path = `${base} ${i}.${ext}`;
  return path;
}

/** Settings of the core Daily notes plugin. */
export function dailyOptions(app: App): { folder: string; format: string; template: string } {
  const o = (app as any).internalPlugins?.getPluginById?.("daily-notes")?.instance?.options ?? {};
  return { folder: o.folder || "", format: o.format || "YYYY-MM-DD", template: o.template || "" };
}

export function dailyPath(app: App, date: ReturnType<typeof moment>) {
  const { folder, format } = dailyOptions(app);
  return normalizePath(`${folder ? folder + "/" : ""}${date.format(format)}.md`);
}

/** Let Templater fill a template that holds its code. Returns null when Templater is not there. */
export async function viaTemplater(app: App, tpl: TFile, path: string): Promise<TFile | null> {
  const templater = (app as any).plugins?.plugins?.["templater-obsidian"]?.templater;
  if (!templater?.create_new_note_from_template || !/<%/.test(await app.vault.cachedRead(tpl))) return null;
  await ensureFolder(app, parentOf(path));
  const made = await templater.create_new_note_from_template(tpl, app.vault.getAbstractFileByPath(parentOf(path)) ?? undefined, path.slice(path.lastIndexOf("/") + 1, -3), false);
  return made instanceof TFile ? made : app.vault.getFileByPath(path);
}

export async function getOrCreateDaily(app: App, date: ReturnType<typeof moment>): Promise<TFile> {
  const path = dailyPath(app, date);
  const existing = app.vault.getFileByPath(path);
  if (existing) return existing;
  const { template } = dailyOptions(app);
  const tpl = template ? app.metadataCache.getFirstLinkpathDest(normalizePath(template), "") : null;
  // Templater writes its own templates; a plain copy would leave its code in the note.
  const made = tpl ? await viaTemplater(app, tpl, path) : null;
  if (made) return made;
  let body = "";
  if (template) {
    const tpl = app.metadataCache.getFirstLinkpathDest(normalizePath(template), "");
    if (tpl) {
      const title = path.slice(path.lastIndexOf("/") + 1, -3);
      body = (await app.vault.cachedRead(tpl))
        .replace(/{{\s*title\s*}}/gi, () => title)
        .replace(/{{\s*date\s*(?::([^}]+))?}}/gi, (_, f) => date.format(f?.trim() || "YYYY-MM-DD"))
        .replace(/{{\s*time\s*(?::([^}]+))?}}/gi, (_, f) => moment().format(f?.trim() || "HH:mm"));
    }
  }
  await ensureFolder(app, parentOf(path));
  return app.vault.create(path, body);
}

const append = (app: App, file: TFile, text: string) =>
  app.vault.process(file, (d) => (d && !d.endsWith("\n") ? d + "\n" : d) + text + "\n");

export type CaptureMode = "inbox" | "daily" | "note";

export async function capture(app: App, mode: CaptureMode, text: string, target: string, asTask: boolean): Promise<TFile> {
  if (mode === "note") {
    const [first, ...rest] = text.split("\n");
    const name = first.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim()
      || moment().format("YYYY-MM-DD HHmm");
    await ensureFolder(app, target || "/");
    // Keep the full first line when the file name had to drop part of it.
    const body = name === first.trim() ? rest.join("\n").trim() : text;
    return app.vault.create(freePath(app, target, name, "md"), body);
  }
  const line = (asTask ? "- [ ] " : "- ") + text.split("\n").join("\n    ");
  let file: TFile | null;
  if (mode === "daily") file = await periodFile(app, "day", moment()) ?? await createJournalPeriod(app, "day", moment()) ?? await getOrCreateDaily(app, moment());
  else {
    const path = normalizePath((target || "Inbox").replace(/\.md$/i, "") + ".md");
    file = app.vault.getFileByPath(path);
    if (!file) {
      await ensureFolder(app, parentOf(path));
      file = await app.vault.create(path, "");
    }
  }
  await append(app, file, line);
  return file;
}

export type Period = "day" | "week" | "month" | "quarter" | "year";
/** Journals 2 exposes note resolution on its journal instances; Journals 3 has a public API. */
function journalsV2(plugin: any, period: Period, date: ReturnType<typeof moment>) {
  if (!String(plugin.manifest?.version ?? "").startsWith("2.") || !Array.isArray(plugin.journals))
    throw new Error("Journals integration is unavailable. Update Journals or check its installation.");
  const all = plugin.journals.filter((j: any) => j.type === period);
  const notes = all.map((j: any) => ({ journal: j, metadata: j.get?.(date.format("YYYY-MM-DD")) }))
    .filter((x: any) => x.metadata && x.journal.getNotePath);
  return { all, notes };
}

export async function journalPeriod(app: App, period: Period, date: ReturnType<typeof moment>): Promise<{ matched: boolean; file: TFile | null }> {
  const plugin = (app as any).plugins?.plugins?.journals;
  if (!plugin) return { matched: false, file: null };
  const api = plugin.api;
  if (!api?.listJournals || !api?.notesFor) {
    const { all, notes } = journalsV2(plugin, period, date);
    const files = notes.map(({ journal, metadata }: any) => app.vault.getFileByPath(journal.getNotePath(metadata))).filter(Boolean);
    if (files.length > 1) throw new Error(`Several ${period} journals have notes for this date. Select one in Journals.`);
    return { matched: all.length > 0, file: files[0] ?? null };
  }
  const selector = { writeType: period };
  if (!(await api.listJournals(selector)).length) return { matched: false, file: null };
  const notes = await api.notesFor(selector, date.format("YYYY-MM-DD"));
  return { matched: true, file: notes.find((n: { file: TFile | null }) => n.file)?.file ?? null };
}

export async function periodFile(app: App, period: Period, date: ReturnType<typeof moment>): Promise<TFile | null> {
  const journal = await journalPeriod(app, period, date);
  if (journal.file) return journal.file;
  // Keep a pre-existing DIVERDECK/Core note readable even if Journals has not claimed it.
  if (period === "day") return app.vault.getFileByPath(dailyPath(app, date));
  const { folder } = dailyOptions(app);
  return app.vault.getFileByPath(normalizePath(`${folder ? folder + "/" : ""}${date.format(PERIOD_FORMAT[period])}.md`));
}

export async function createJournalPeriod(app: App, period: Period, date: ReturnType<typeof moment>): Promise<TFile | null> {
  const plugin = (app as any).plugins?.plugins?.journals;
  if (!plugin) return null;
  const api = plugin.api;
  if (!api?.listJournals || !api?.ensureNote) {
    const { all, notes } = journalsV2(plugin, period, date);
    if (!all.length) return null;
    if (notes.length !== 1 || !notes[0].journal.open) throw new Error(`Cannot choose a ${period} journal for this date. Open it from Journals.`);
    const { journal, metadata } = notes[0];
    const path = journal.getNotePath(metadata);
    // Journals 2's own open() creates from its template and writes its journal claim.
    await journal.open(metadata);
    const file = app.vault.getFileByPath(path);
    if (!file) throw new Error("Journals did not return a connected note.");
    return file;
  }
  const selector = { writeType: period };
  if (!(await api.listJournals(selector)).length) return null;
  const result = await api.ensureNote(selector, date.format("YYYY-MM-DD"));
  if (!result?.note?.file) throw new Error("Journals did not return a connected note.");
  return result.note.file;
}
const IMAGE = /^(png|jpe?g|webp|gif|avif|svg|bmp)$/i;
/** File name format of a review note. */
export const PERIOD_FORMAT: Record<Period, string> = { day: "YYYY-MM-DD", week: "gggg-[W]ww", month: "YYYY-MM", quarter: "YYYY-[Q]Q", year: "YYYY" };

export interface DayEntry { date: ReturnType<typeof moment>; file: TFile; summary: string; fm: Record<string, any>; images: TFile[] }

/** Daily notes that exist within a period, oldest first. */
export async function dailyRollup(app: App, start: ReturnType<typeof moment>, period: Period, summaryKey: string): Promise<DayEntry[]> {
  const out: DayEntry[] = [];
  const end = start.clone().endOf(period);
  for (const d = start.clone(); !d.isAfter(end); d.add(1, "day")) {
    const file = await periodFile(app, "day", d);
    if (!file) continue;
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    let summary = fm?.[summaryKey];
    if (summary === undefined || summary === null || summary === "") {
      // Without a summary property, the first line of text stands in for it.
      const text = (await app.vault.cachedRead(file)).replace(/^---\r?\n[\s\S]*?\r?\n---[^\n]*(\n|$)/, "")
        .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
      summary = (text.split("\n").map((l) => l.trim()).find((l) => l && !/^(#{1,6}\s|```|~~~|%%|!\[|---|>|<%|[-*+]\s+(\d{1,2}[:.]\d{2}|\[.\]|$)|(TASK|LIST|TABLE|FROM|WHERE|SORT|GROUP BY|LIMIT)\b)/.test(l)) ?? "").replace(/^[-*+]\s+/, "");
    }
    const images = (app.metadataCache.getFileCache(file)?.embeds ?? [])
      .map((e) => app.metadataCache.getFirstLinkpathDest(e.link.split("#")[0], file.path))
      .filter((f): f is TFile => !!f && IMAGE.test(f.extension));
    out.push({ date: d.clone(), file, summary: String(summary).slice(0, 300), fm: fm ?? {}, images: images.slice(0, 3) });
  }
  return out;
}

/**
 * Adds lines at the end of one heading's section and changes nothing else in the note:
 * blank lines, callouts and code blocks stay as they are. A last empty bullet is filled
 * in instead of left above the text. A note without the heading gets it at the end.
 */
export function appendToSection(doc: string, heading: string, lines: string[]): string {
  if (!lines.length) return doc;
  const rows = doc.split("\n");
  const name = heading.trim().toLowerCase();
  let fence = false, at = -1, level = 0, end = rows.length;
  for (let i = 0; i < rows.length; i++) {
    if (/^\s*(```|~~~)/.test(rows[i])) fence = !fence;
    if (fence) continue;
    const m = rows[i].match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (!m) continue;
    if (at < 0) { if (m[2].trim().toLowerCase() === name) { at = i; level = m[1].length; } }
    else if (m[1].length <= level) { end = i; break; }
  }
  if (at < 0) {
    const body = doc.replace(/\n*$/, "");
    return `${body}${body ? "\n\n" : ""}## ${heading.trim()}\n${lines.join("\n")}\n`;
  }
  let last = end - 1;
  while (last > at && rows[last].trim() === "") last--;
  if (last > at && /^\s*[-*+]\s*$/.test(rows[last])) rows.splice(last--, 1);
  rows.splice(last + 1, 0, ...lines);
  return rows.join("\n");
}
