import { TemplateModal } from "./create";
import { TONES, areaColor, isLifeArea } from "./areas";
import {
  App, Component, HoverParent, HoverPopover, Keymap, MarkdownPreviewView, MarkdownRenderer, Notice, Scope, TFile, TFolder, getIcon, normalizePath, setIcon,
} from "obsidian";
import { WidgetConfig, toggleNthTask } from "./model";
import { CaptureMode, capture, dailyPath, ensureFolder, freePath, inFolder, moment } from "./vault";
import { graph } from "./graph";
import { openPeriodNote } from "./create";
import { since, t } from "./i18n";

export const HOVER_SOURCE = "second-brain-dashboard";

export interface LinkItem { kind: "file" | "command" | "url" | "template"; target: string; label?: string; icon?: string; color?: string }

export interface Field {
  key: string;
  kind: "text" | "area" | "file" | "folder" | "number" | "toggle" | "select" | "links" | "baseView";
  name: string;
  desc?: string;
  placeholder?: string;
  default?: any;
  exts?: string[];
  options?: Record<string, string>;
  redraw?: boolean;
  when?: (o: Record<string, any>) => boolean;
}

export interface WidgetType {
  type: string;
  icon: string;
  name: () => string;
  desc: () => string;
  size: [number, number];
  fields: () => Field[];
  /** Redraw when notes change. Native embeds update on their own. */
  live?: boolean;
  /** Start with a height that follows the content. */
  auto?: boolean;
  /** Shown beside the grid instead of in it. */
  side?: boolean;
  render: (w: Widget, el: HTMLElement) => void | Promise<void>;
}

/** What a widget can ask of the dashboard around it. */
export interface Host {
  inSpace?: boolean;
  /** The day that the journal widgets on this dashboard show. */
  date: ReturnType<typeof moment>;
  setDate(d: ReturnType<typeof moment>): void;
  /** Open another dashboard in this tab, optionally on a given day. */
  go(path: string, e?: MouseEvent, date?: ReturnType<typeof moment>): void;
}

/** One widget on screen. Child components live until the next redraw. */
export class Widget extends Component implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  scope!: Component;
  private run = 0;

  constructor(
    public app: App,
    public cfg: WidgetConfig,
    public sourcePath: string,
    private bodyEl: HTMLElement,
    /** Save a change that the widget made to its own options. */
    public update: (opts: Record<string, any>) => void,
    public host: Host,
    private drawn: (el: HTMLElement) => void,
    private renderer?: WidgetType["render"]
  ) { super(); }

  onload() { void this.redraw(); }
  onunload() { this.run++; }

  async redraw() {
    const run = ++this.run;
    if (this.scope) this.removeChild(this.scope);
    const scope = (this.scope = this.addChild(new Component()));
    const type = this.renderer ? { type: this.cfg.type, live: true, render: this.renderer } : WIDGETS[this.cfg.type];
    const el = createDiv({ cls: `sbd-w sbd-w-${type ? type.type : "unknown"}` });
    // Native embeds need a parent in the document before they render.
    const old = Array.from(this.bodyEl.children);
    const scroll = this.bodyEl.scrollTop;
    if (!type?.live) this.bodyEl.empty();
    if (!type?.live) this.bodyEl.append(el);
    try {
      if (type) await type.render(this, el);
      else empty(el, "circle-help", t(`Unknown widget type: ${this.cfg.type}`, `Jenis widget tidak dikenal: ${this.cfg.type}`));
    } catch (e) {
      console.error("DIVERDECK", e);
      el.empty();
      empty(el, "triangle-alert", t("This widget could not be shown. See the console for details.", "Widget ini tidak bisa ditampilkan. Lihat konsol untuk detailnya."));
    }
    if (run !== this.run || scope !== this.scope) return;
    if (type?.live) {
      old.forEach((c) => c.remove());
      this.bodyEl.append(el);
      this.bodyEl.scrollTop = scroll;
    }
    this.drawn(el);
  }

  open(path: string, e?: MouseEvent | KeyboardEvent, line?: number) {
    void this.app.workspace.openLinkText(path, this.sourcePath, e ? Keymap.isModEvent(e) : false,
      line === undefined ? undefined : { eState: { line } });
  }

  async md(text: string, el: HTMLElement) {
    await MarkdownRenderer.render(this.app, text, el, this.sourcePath, this.scope);
    el.querySelectorAll("pre > code.language-query").forEach((code) => {
      const box = createDiv();
      code.parentElement!.replaceWith(box);
      this.query(code.textContent?.trim() ?? "", box);
    });
  }

  /**
   * Show native search results. MarkdownRenderer.render skips query blocks, so
   * this uses the step that notes use, which is not part of the public API.
   */
  query(query: string, el: HTMLElement) {
    const code = el.createEl("pre").createEl("code", { cls: "language-query", text: query });
    try {
      (MarkdownPreviewView as any).postProcess(this.app, {
        sourcePath: this.sourcePath, promises: [], el, containerEl: el, displayMode: true,
        addChild: (c: Component) => this.scope.addChild(c),
      });
    } catch (e) {
      console.warn("Second Brain Dashboard: native query blocks are not available", e);
    }
    if (el.querySelector(".internal-query")) return;
    code.parentElement?.remove();
    const b = el.createEl("button", { text: t(`Open in Search: ${query}`, `Buka di Pencarian: ${query}`) });
    this.scope.registerDomEvent(b, "click", () =>
      (this.app as any).internalPlugins?.getEnabledPluginById?.("global-search")?.openGlobalSearch(query));
  }

  /** Obsidian binds Mod+Enter globally, so the shortcut needs a key scope while typing. */
  submitKey(el: HTMLElement, submit: () => unknown) {
    const keys = new Scope(this.app.scope);
    keys.register(["Mod"], "Enter", () => { void submit(); return false; });
    const leave = () => this.app.keymap.popScope(keys);
    this.scope.registerDomEvent(el, "focus", () => this.app.keymap.pushScope(keys));
    this.scope.registerDomEvent(el, "blur", leave);
    this.scope.register(leave);
  }

  /** A link to a file with the native look, hover preview and drag. */
  fileLink(el: HTMLElement, file: TFile, line?: number, text = file.extension === "md" ? file.basename : file.name) {
    const a = el.createEl("a", { cls: "sbd-file", text, href: "#", attr: { "aria-label": file.path, "data-tooltip-position": "top" } });
    this.scope.registerDomEvent(a, "click", (e) => { e.preventDefault(); this.open(file.path, e, line); });
    this.scope.registerDomEvent(a, "auxclick", (e) => { if (e.button === 1) { e.preventDefault(); this.open(file.path, e, line); } });
    this.scope.registerDomEvent(a, "mouseover", (event) => {
      this.app.workspace.trigger("hover-link", {
        event, source: HOVER_SOURCE, hoverParent: this, targetEl: a, linktext: file.path, sourcePath: this.sourcePath,
      });
    });
    return a;
  }
}

export function empty(el: HTMLElement, icon: string, text: string) {
  const d = el.createDiv({ cls: "sbd-empty" });
  setIcon(d.createDiv(), icon);
  d.createDiv({ text });
}

export function button(w: Widget, el: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => unknown) {
  const b = el.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
  setIcon(b, icon);
  w.scope.registerDomEvent(b, "click", (e) => void onClick(e));
  return b;
}

const limitField = (d: number): Field => ({ key: "limit", kind: "number", name: t("Maximum items", "Jumlah maksimum"), default: d });
const folderField = (): Field => ({ key: "folder", kind: "folder", name: "Folder", desc: t("Leave empty for the whole vault.", "Kosongkan untuk seluruh vault.") });

const defs: WidgetType[] = [
  {
    type: "header", icon: "sun", size: [12, 2],
    name: () => t("Greeting", "Sapaan"),
    desc: () => t("Greeting, date and an optional banner image", "Sapaan, tanggal, dan gambar banner opsional"),
    fields: () => [
      { key: "name", kind: "text", name: t("Your name", "Nama Anda") },
      { key: "text", kind: "text", name: t("Subtitle", "Subjudul"), placeholder: t("Today's date", "Tanggal hari ini") },
      { key: "image", kind: "file", name: t("Banner image", "Gambar banner"), exts: ["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"] },
      { key: "label", kind: "text", name: t("Banner title", "Judul banner"), placeholder: "HEADQUARTERS", desc: t("Small capitals above the greeting.", "Huruf kapital kecil di atas sapaan.") },
      { key: "focus", kind: "number", name: t("Image focus (%)", "Fokus gambar (%)"), default: 60, desc: t("Which part of the image shows: 0 is the top, 100 the bottom.", "Bagian gambar yang tampil: 0 bagian atas, 100 bagian bawah.") },
    ],
    render(w, el) {
      const { name, text, image, label, focus } = w.cfg.opts;
      const img = image ? w.app.vault.getFileByPath(image) : null;
      if (img) {
        el.addClass("has-image");
        const pic = el.createEl("img", { attr: { src: w.app.vault.getResourcePath(img), alt: "" } });
        pic.style.objectPosition = `center ${Math.min(100, Math.max(0, Number(focus ?? 60)))}%`;
      }
      const box = el.createDiv({ cls: "sbd-greet" });
      if (label) box.createDiv({ cls: "sbd-greet-label", text: String(label) });
      const h = box.createDiv({ cls: "sbd-greet-title" });
      const sub = box.createDiv({ cls: "sbd-greet-sub" });
      const tick = () => {
        const now = moment();
        const n = now.hour();
        const g = n >= 4 && n < 11 ? t("Good morning", "Selamat pagi")
          : n >= 11 && n < 15 ? t("Good afternoon", "Selamat siang")
          : n >= 15 && n < 18 ? t("Good afternoon", "Selamat sore")
          : t("Good evening", "Selamat malam");
        h.setText(name ? `${g}, ${name}` : g);
        sub.setText(text || now.format("dddd, D MMMM YYYY"));
      };
      tick();
      w.scope.registerInterval(window.setInterval(tick, 60_000));
    },
  },
  {
    type: "markdown", icon: "text", size: [4, 5],
    name: () => t("Text", "Teks"),
    desc: () => t("Any Markdown: callouts, checklists, embeds, Bases and query blocks", "Markdown apa pun: callout, checklist, embed, blok Bases dan query"),
    fields: () => [{ key: "text", kind: "area", name: "Markdown", placeholder: "> [!tip] …\n- [ ] …\n![[Note]]" }],
    async render(w, el) {
      const text: string = w.cfg.opts.text ?? "";
      if (!text.trim()) return empty(el, "text", t("Empty. Edit this widget to add text.", "Kosong. Edit widget ini untuk menambah teks."));
      el.addClass("markdown-rendered");
      await w.md(text, el);
      w.scope.registerDomEvent(el, "click", (e) => {
        const box = e.target as HTMLElement;
        if (!box.matches?.("input.task-list-item-checkbox") || box.closest(".internal-embed")) return;
        const own = Array.from(el.querySelectorAll("input.task-list-item-checkbox")).filter((b) => !b.closest(".internal-embed"));
        w.update({ text: toggleNthTask(text, own.indexOf(box)) });
      });
    },
  },
  {
    type: "callout", icon: "message-square-quote", size: [12, 8], live: true, auto: true,
    name: () => t("Callout from a note", "Callout dari catatan"),
    desc: () => t("Shows one callout of a note, read live from the note, so whatever updates the note updates this widget", "Menampilkan satu callout dari sebuah catatan, dibaca langsung dari catatannya, jadi apa pun yang memperbarui catatan ikut memperbarui widget ini"),
    fields: () => [
      { key: "file", kind: "file", name: t("Note", "Catatan"), exts: ["md"], redraw: true },
      { key: "find", kind: "text", name: t("Callout title contains", "Judul callout memuat"), placeholder: "Hari Ini", desc: t("The first callout whose first line has this text.", "Callout pertama yang baris pertamanya memuat teks ini.") },
    ],
    async render(w, el) {
      const f = w.app.vault.getFileByPath(String(w.cfg.opts.file ?? ""));
      if (!f) return empty(el, "message-square-quote", t("Pick a note in the widget settings.", "Pilih catatan di pengaturan widget."));
      const find = String(w.cfg.opts.find ?? "").toLowerCase();
      const lines = (await w.app.vault.cachedRead(f)).split("\n");
      const at = lines.findIndex((l) => /^>\s*\[!/.test(l) && l.toLowerCase().includes(find));
      if (at < 0) return empty(el, "message-square-quote", t(`No callout with "${w.cfg.opts.find ?? ""}" in ${f.basename}.`, `Tidak ada callout "${w.cfg.opts.find ?? ""}" di ${f.basename}.`));
      let end = at + 1;
      while (end < lines.length && /^>/.test(lines[end])) end++;
      el.addClass("markdown-rendered");
      await w.md(lines.slice(at, end).join("\n"), el);
      const open = el.createEl("button", { cls: "sbd-text-btn", text: t(`Open ${f.basename}`, `Buka ${f.basename}`) });
      w.scope.registerDomEvent(open, "click", (e) => w.open(f.path, e));
    },
  },
  {
    type: "embed", icon: "file-text", size: [6, 8],
    name: () => t("Note or file", "Catatan atau berkas"),
    desc: () => t("A native embed of a note, canvas, PDF or image", "Embed asli untuk catatan, canvas, PDF, atau gambar"),
    fields: () => [
      { key: "file", kind: "file", name: t("File", "Berkas") },
      { key: "sub", kind: "text", name: t("Heading or block", "Heading atau blok"), desc: t("Optional. Shows only that part of a note.", "Opsional. Hanya menampilkan bagian itu."), placeholder: "Heading / ^block-id" },
    ],
    render: (w, el) => embed(w, el, w.cfg.opts.file, w.cfg.opts.sub, "file-text"),
  },
  {
    type: "base", icon: "layout-list", size: [6, 8],
    name: () => "Base",
    desc: () => t("A native Bases view: table, cards, list or map", "Tampilan Bases asli: tabel, kartu, daftar, atau peta"),
    fields: () => [
      { key: "file", kind: "file", exts: ["base"], name: t("Base file", "Berkas base"), redraw: true },
      { key: "sub", kind: "baseView", name: t("View", "Tampilan") },
    ],
    render: (w, el) => embed(w, el, w.cfg.opts.file, w.cfg.opts.sub, "layout-list"),
  },
  {
    type: "search", icon: "search", size: [4, 7],
    name: () => t("Search results", "Hasil pencarian"),
    desc: () => t("Live results of a native search query", "Hasil langsung dari kueri pencarian asli"),
    fields: () => [{ key: "query", kind: "text", name: t("Query", "Kueri"), desc: t("Uses the same syntax as Search.", "Sintaksnya sama dengan Pencarian."), placeholder: "tag:#idea path:Projects" }],
    render(w, el) {
      const q = String(w.cfg.opts.query ?? "").replace(/[\r\n]+/g, " ").trim();
      if (!q) return empty(el, "search", t("Edit this widget to add a query.", "Edit widget ini untuk menambah kueri."));
      el.addClass("markdown-rendered");
      w.query(q, el);
    },
  },
  {
    type: "capture", icon: "square-pen", size: [4, 4],
    name: () => t("Quick capture", "Tangkap cepat"),
    desc: () => t("Write a thought into your inbox, daily note or a new note", "Tulis ide ke inbox, catatan harian, atau catatan baru"),
    fields: () => [
      { key: "mode", kind: "select", name: t("Save to", "Simpan ke"), default: "inbox", options: {
        inbox: t("Inbox note", "Catatan inbox"), daily: t("Today's daily note", "Catatan harian hari ini"), note: t("A new note", "Catatan baru"),
      } },
      { key: "inbox", kind: "file", exts: ["md"], name: t("Inbox note", "Catatan inbox"), placeholder: "Inbox.md", when: (o) => (o.mode ?? "inbox") === "inbox" },
      { key: "folder", kind: "folder", name: t("Folder for new notes", "Folder untuk catatan baru"), when: (o) => o.mode === "note" },
      { key: "task", kind: "toggle", name: t("Save as a task", "Simpan sebagai tugas"), when: (o) => o.mode !== "note" },
    ],
    render(w, el) {
      const o = w.cfg.opts;
      const mode: CaptureMode = o.mode ?? "inbox";
      const area = el.createEl("textarea", { attr: { placeholder: t("What's on your mind?", "Apa yang sedang Anda pikirkan?"), "aria-label": t("Quick capture", "Tangkap cepat") } });
      const foot = el.createDiv({ cls: "sbd-capture-foot" });
      const dest = mode === "daily" ? t("Daily note", "Catatan harian") : mode === "note" ? o.folder || t("Vault root", "Folder utama") : o.inbox || "Inbox.md";
      foot.createSpan({ cls: "sbd-muted", text: `→ ${dest}` });
      const save = foot.createEl("button", { cls: "mod-cta", text: t("Save", "Simpan") });
      const submit = async () => {
        const text = area.value.trim();
        if (!text || save.disabled) return;
        save.disabled = true;
        try {
          const f = await capture(w.app, mode, text, mode === "note" ? o.folder ?? "" : o.inbox ?? "", !!o.task);
          area.value = "";
          new Notice(t(`Saved to ${f.path}`, `Disimpan ke ${f.path}`));
        } catch (e) {
          console.error("DIVERDECK", e);
          new Notice(t(`Could not save: ${(e as Error).message}`, `Gagal menyimpan: ${(e as Error).message}`));
        } finally {
          save.disabled = false;
          area.focus();
        }
      };
      w.scope.registerDomEvent(save, "click", () => void submit());
      w.submitKey(area, submit);
    },
  },
  {
    type: "links", icon: "layout-grid", size: [4, 4],
    name: () => t("Shortcuts", "Pintasan"),
    desc: () => t("Buttons for files, Obsidian commands and websites", "Tombol untuk berkas, perintah Obsidian, dan situs web"),
    fields: () => [{ key: "items", kind: "links", name: t("Shortcuts", "Pintasan") },
      { key: "compact", kind: "toggle", name: t("Compact", "Ringkas"), desc: t("Small buttons in a row, like a toolbar.", "Tombol kecil dalam satu baris, seperti toolbar.") }],
    render(w, el) {
      const items: LinkItem[] = w.cfg.opts.items ?? [];
      el.toggleClass("is-compact", !!w.cfg.opts.compact);
      if (!items.length) return empty(el, "layout-grid", t("Edit this widget to add shortcuts.", "Edit widget ini untuk menambah pintasan."));
      for (const l of items) {
        const cmd = (w.app as any).commands.commands[l.target];
        const label = l.label || (l.kind === "command" ? cmd?.name : l.kind === "file" ? l.target.split("/").pop()?.replace(/\.md$/, "") : l.target) || "—";
        const b = el.createEl("button", { cls: "sbd-link" });
        // A shortcut to a life area wears that area's colour; any shortcut may name one with color.
        const dest = l.kind === "file" ? w.app.metadataCache.getFirstLinkpathDest(l.target.split("#")[0], w.sourcePath) : null;
        const fm = dest ? w.app.metadataCache.getFileCache(dest)?.frontmatter ?? {} : {};
        const tone = l.color && TONES.includes(l.color) ? l.color : isLifeArea(fm) ? areaColor(fm) : "";
        if (tone) { b.addClass("is-tinted"); b.style.setProperty("--sbd-tone", `var(--color-${tone})`); }
        setIcon(b.createSpan({ cls: "sbd-link-icon" }), l.icon && getIcon(l.icon) ? l.icon : l.kind === "command" ? cmd?.icon || "terminal" : l.kind === "url" ? "globe" : l.kind === "template" ? "file-plus" : "file");
        b.createSpan({ text: label });
        w.scope.registerDomEvent(b, "click", (e) => {
          if (l.kind === "file") {
            // Do not let a mistyped path create an empty note.
            if (w.app.metadataCache.getFirstLinkpathDest(l.target.split("#")[0], w.sourcePath)) w.open(l.target, e);
            else new Notice(t(`File not found: ${l.target}`, `Berkas tidak ditemukan: ${l.target}`));
          } else if (l.kind === "template") {
            new TemplateModal(w.app, l.target).open();
          } else if (l.kind === "command") {
            if (!(w.app as any).commands.executeCommandById(l.target)) new Notice(t("This command is not available right now.", "Perintah ini sedang tidak tersedia."));
          } else {
            const url = /^[a-z][\w+.-]*:/i.test(l.target) ? l.target : `https://${l.target}`;
            if (/^(javascript|data|file|vbscript):/i.test(url)) new Notice(t("This kind of link is not allowed.", "Jenis tautan ini tidak diizinkan."));
            else window.open(url);
          }
        });
      }
    },
  },
  {
    type: "calendar", icon: "calendar-days", size: [4, 7], live: true,
    name: () => t("Calendar", "Kalender"),
    desc: () => t("Open or create daily notes from a month view", "Buka atau buat catatan harian dari tampilan bulan"),
    fields: () => [{ key: "tasks", kind: "toggle", name: t("Show due tasks", "Tampilkan tugas dengan tenggat") }],
    async render(w, el) {
      const due = w.cfg.opts.tasks ? (await graph(w.app)).tasks.filter((x) => x.due) : [];
      el.toggleClass("has-tasks", !!w.cfg.opts.tasks);
      const state = w as Widget & { month?: ReturnType<typeof moment> };
      const month = (state.month ?? moment()).clone().startOf("month");
      const go = (n: number | null) => { state.month = n === null ? undefined : month.clone().add(n, "month"); void w.redraw(); };
      const head = el.createDiv({ cls: "sbd-cal-head" });
      head.createSpan({ text: month.format("MMMM YYYY") });
      button(w, head, "chevron-left", t("Previous month", "Bulan sebelumnya"), () => go(-1));
      button(w, head, "circle-dot", t("This month", "Bulan ini"), () => go(null));
      button(w, head, "chevron-right", t("Next month", "Bulan berikutnya"), () => go(1));
      const grid = el.createDiv({ cls: "sbd-cal" });
      const day = month.clone().startOf("week");
      for (let i = 0; i < 7; i++) grid.createDiv({ cls: "sbd-cal-dow", text: day.clone().add(i, "day").format("dd") });
      const end = month.clone().endOf("month").endOf("week");
      const today = moment();
      for (; !day.isAfter(end); day.add(1, "day")) {
        const d = day.clone();
        const has = !!w.app.vault.getFileByPath(dailyPath(w.app, d));
        const b = grid.createEl("button", { cls: "sbd-day", text: String(d.date()), attr: { "aria-label": d.format("LL") + (has ? "" : ` · ${t("create note", "buat catatan")}`) } });
        b.toggleClass("is-other", d.month() !== month.month());
        b.toggleClass("is-today", d.isSame(today, "day"));
        b.toggleClass("has-note", has);
        const list = due.filter((x) => x.due === d.format("YYYY-MM-DD"));
        const cell = createDiv({ cls: "sbd-cal-cell" });
        if (w.cfg.opts.tasks) {
          grid.append(cell);
          cell.append(b);
          for (const x of list.slice(0, 3)) w.fileLink(cell, x.file, x.node ? undefined : x.line, x.text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")).toggleClass("is-overdue", x.due < today.format("YYYY-MM-DD"));
          if (list.length > 3) cell.createDiv({ cls: "sbd-muted", text: `+${list.length - 3}` });
        }
        w.scope.registerDomEvent(b, "click", async (e) => {
          try {
            const f = await openPeriodNote(w.app, "day", d);
            await w.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f);
          } catch (err) {
            new Notice(t(`Could not open the daily note: ${(err as Error).message}`, `Gagal membuka catatan harian: ${(err as Error).message}`));
          }
        });
      }
    },
  },
  {
    type: "areas", icon: "folders", size: [8, 4], live: true,
    name: () => t("Folder overview", "Ringkasan folder"),
    desc: () => t("Folder cards with note counts, for PARA or your own structure", "Kartu folder beserta jumlah catatan, untuk PARA atau struktur sendiri"),
    fields: () => [{ key: "folders", kind: "area", name: "Folder", desc: t("One folder per line. Add an icon after a | sign.", "Satu folder per baris. Tambahkan ikon setelah tanda |."), placeholder: "Projects | target\nAreas | layers" }],
    render(w, el) {
      const list = String(w.cfg.opts.folders ?? "").split("\n").map((l) => l.split("|").map((x) => x.trim())).filter((l) => l[0]);
      if (!list.length) return empty(el, "folders", t("Edit this widget to add folders.", "Edit widget ini untuk menambah folder."));
      const notes = w.app.vault.getMarkdownFiles();
      for (const [raw, icon] of list) {
        const path = normalizePath(raw);
        const folder = w.app.vault.getAbstractFileByPath(path);
        const card = el.createDiv({ cls: "sbd-area-card" });
        const main = card.createEl("button", { cls: "sbd-area-main" });
        setIcon(main.createSpan(), icon && getIcon(icon) ? icon : "folder");
        main.createDiv({ cls: "sbd-area-name", text: path.split("/").pop()! });
        const count = notes.filter((n) => inFolder(n.path, path)).length;
        main.createDiv({ cls: "sbd-muted", text: folder instanceof TFolder ? t(`${count} note${count === 1 ? "" : "s"}`, `${count} catatan`) : t("Create folder", "Buat folder") });
        w.scope.registerDomEvent(main, "click", async () => {
          if (folder instanceof TFolder) {
            const ex = (w.app as any).internalPlugins?.getEnabledPluginById?.("file-explorer");
            if (ex) ex.revealInFolder(folder);
            else new Notice(t("Turn on the Files core plugin to show folders.", "Aktifkan plugin inti Files untuk menampilkan folder."));
          } else {
            await ensureFolder(w.app, path);
            void w.redraw();
          }
        });
        if (folder instanceof TFolder) {
          button(w, card, "plus", t(`New note in ${path}`, `Catatan baru di ${path}`), async (e) => {
            const f = await w.app.vault.create(freePath(w.app, path, t("Untitled", "Tanpa judul"), "md"), "");
            await w.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f, { eState: { rename: "all" } });
          });
        }
      }
    },
  },
  {
    type: "recent", icon: "history", size: [4, 7], live: true,
    name: () => t("Recent notes", "Catatan terbaru"),
    desc: () => t("Notes you changed or created last", "Catatan yang terakhir diubah atau dibuat"),
    fields: () => [
      folderField(),
      { key: "by", kind: "select", name: t("Sort by", "Urutkan menurut"), default: "mtime", options: { mtime: t("Last changed", "Terakhir diubah"), ctime: t("Date created", "Tanggal dibuat") } },
      limitField(10),
    ],
    render(w, el) {
      const by: "mtime" | "ctime" = w.cfg.opts.by === "ctime" ? "ctime" : "mtime";
      const list = w.app.vault.getMarkdownFiles().filter((f) => inFolder(f.path, w.cfg.opts.folder)).sort((a, b) => b.stat[by] - a.stat[by]).slice(0, w.cfg.opts.limit ?? 10);
      if (!list.length) return empty(el, "history", t("No notes here yet.", "Belum ada catatan di sini."));
      for (const f of list) {
        const row = el.createDiv({ cls: "sbd-row" });
        w.fileLink(row, f);
        row.createSpan({ cls: "sbd-muted", text: since(f.stat[by]) });
      }
    },
  },
  {
    type: "bookmarks", icon: "bookmark", size: [4, 6], live: true,
    name: () => t("Bookmarks", "Bookmark"),
    desc: () => t("Files from the Bookmarks core plugin", "Berkas dari plugin inti Bookmarks"),
    fields: () => [{ key: "group", kind: "text", name: t("Bookmark group", "Grup bookmark"), desc: t("Leave empty to show all.", "Kosongkan untuk menampilkan semua.") }],
    render(w, el) {
      const inst = (w.app as any).internalPlugins?.getEnabledPluginById?.("bookmarks");
      if (!inst) return empty(el, "bookmark", t("Turn on the Bookmarks core plugin first.", "Aktifkan dulu plugin inti Bookmarks."));
      const found: { file: TFile; title?: string }[] = [];
      const walk = (items: any[], take: boolean) => {
        for (const i of items ?? []) {
          if (i.type === "group") walk(i.items, take || i.title === w.cfg.opts.group);
          else if (i.type === "file" && take) {
            const f = w.app.vault.getFileByPath(i.path);
            if (f) found.push({ file: f, title: i.title });
          }
        }
      };
      walk(inst.items, !w.cfg.opts.group);
      if (!found.length) return empty(el, "bookmark", t("No bookmarked files.", "Belum ada berkas yang di-bookmark."));
      for (const b of found) w.fileLink(el.createDiv({ cls: "sbd-row" }), b.file, undefined, b.title || undefined);
    },
  },
  {
    type: "stats", icon: "chart-no-axes-column", size: [4, 4], live: true,
    name: () => t("Vault statistics", "Statistik vault"),
    desc: () => t("Notes, new this week, open tasks and unlinked notes", "Catatan, baru minggu ini, tugas terbuka, dan catatan tanpa tautan"),
    fields: () => [folderField()],
    render(w, el) {
      const notes = w.app.vault.getMarkdownFiles().filter((f) => inFolder(f.path, w.cfg.opts.folder));
      const week = moment().startOf("week").valueOf();
      const links = w.app.metadataCache.resolvedLinks;
      const linked = new Set<string>();
      for (const [from, to] of Object.entries(links)) for (const k of Object.keys(to)) if (k !== from) linked.add(k).add(from);
      let tasks = 0;
      for (const f of notes) tasks += w.app.metadataCache.getFileCache(f)?.listItems?.filter((l) => l.task === " ").length ?? 0;
      const add = (n: number, label: string) => {
        const d = el.createDiv({ cls: "sbd-stat" });
        d.createDiv({ cls: "sbd-stat-n", text: n.toLocaleString() });
        d.createDiv({ cls: "sbd-muted", text: label });
      };
      add(notes.length, t("Notes", "Catatan"));
      add(notes.filter((f) => f.stat.ctime >= week).length, t("New this week", "Baru minggu ini"));
      add(tasks, t("Open tasks", "Tugas terbuka"));
      add(notes.filter((f) => !linked.has(f.path)).length, t("Unlinked notes", "Tanpa tautan"));
    },
  },
];

export const WIDGETS: Record<string, WidgetType> = Object.fromEntries(defs.map((d) => [d.type, d]));
export const addWidgetTypes = (list: WidgetType[]) => list.forEach((d) => (WIDGETS[d.type] = d));

export async function embed(w: Widget, el: HTMLElement, path: string | undefined, sub: string | undefined, icon: string) {
  if (!path) return empty(el, icon, t("Edit this widget to choose a file.", "Edit widget ini untuk memilih berkas."));
  const file = w.app.vault.getFileByPath(path);
  if (!file) return empty(el, "file-x", t(`File not found: ${path}`, `Berkas tidak ditemukan: ${path}`));
  if (file.path === w.sourcePath || file.extension === "brain") return empty(el, icon, t("A dashboard cannot show another dashboard.", "Dashboard tidak bisa menampilkan dashboard lain."));
  el.addClass("markdown-rendered", "sbd-embed");
  await w.md(`![[${file.path}${sub ? "#" + sub.replace(/^#/, "") : ""}]]`, el);
}
