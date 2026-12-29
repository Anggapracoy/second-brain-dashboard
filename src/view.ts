import { Component, Keymap, Menu, Notice, TFile, TextFileView, WorkspaceLeaf, debounce, getIcon, setIcon } from "obsidian";
import { Dashboard, WidgetConfig, clampH, clampW, newId, parseDashboard, serializeDashboard } from "./model";
import { AddWidgetModal, WidgetModal } from "./modals";
import { HOVER_SOURCE, Host, WIDGETS, Widget } from "./widgets";
import { config, isSuper, Space } from "./config";
import { sections } from "./spaces";
import { sibling, taskRow } from "./workflow";
import { graph, invalidate, label } from "./graph";
import { moment } from "./vault";
import { t } from "./i18n";

export const VIEW_TYPE = "second-brain-dashboard";
const UNDO_LIMIT = 50;
/** The day to show in a dashboard that is about to open. */
let handoff: { path: string; date: ReturnType<typeof moment> } | null = null;

export class DashboardView extends TextFileView {
  private space?: Space;
  private context?: Widget;
  private dash: Dashboard | null = null;
  private editing = false;
  private undoStack: string[] = [];
  private widgets = new Map<string, Widget>();
  private root: Component | null = null;
  private gridEl!: HTMLElement;
  private editAction!: HTMLElement;
  private stale = false;
  private sideEl!: HTMLElement;
  private sizes: ResizeObserver | null = null;
  private host: Host = {
    date: moment(),
    setDate: (d) => {
      this.host.date = d;
      for (const w of this.widgets.values()) void w.redraw();
    },
    go: (path, e, date) => {
      const file = this.app.vault.getFileByPath(path);
      if (!file) { new Notice(t(`File not found: ${path}`, `Berkas tidak ditemukan: ${path}`)); return; }
      if (file === this.file && !(e && Keymap.isModEvent(e))) { this.leaveSpace(); this.host.setDate(date ?? moment()); return; }
      handoff = date ? { path, date } : null;
      void this.app.workspace.getLeaf(e ? Keymap.isModEvent(e) : false).openFile(file);
    },
  };

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    this.navigation = true;
  }

  getViewType() { return VIEW_TYPE; }
  getIcon() { return "layout-dashboard"; }
  getDisplayText() { return this.file?.basename ?? "Dashboard"; }

  async onOpen() {
    await super.onOpen();
    this.contentEl.addClass("sbd-view");
    this.editAction = this.addAction("pencil", t("Edit dashboard", "Edit dashboard"), () => this.toggleEdit());
    this.addAction("plus", t("Add widget", "Tambah widget"), () => this.addWidget());

    const later = debounce(() => this.refreshLive(), 600, true);
    const refresh = () => { invalidate(this.app); later(); };
    this.registerDomEvent(this.contentEl, "focusout", () => { if (this.stale) later(); });
    this.registerEvent(this.app.metadataCache.on("resolved", refresh));
    this.registerEvent(this.app.vault.on("create", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => { if (this.stale) later(); }));
    const bookmarks = (this.app as any).internalPlugins?.getEnabledPluginById?.("bookmarks");
    if (bookmarks?.on) this.registerEvent(bookmarks.on("changed", refresh));
    // Dates move on while the dashboard stays open.
    let day = new Date().toDateString();
    this.registerInterval(window.setInterval(() => {
      const now = new Date().toDateString();
      if (now !== day) {
        day = now;
        if (this.host.date.isSame(moment().subtract(1, "day"), "day")) this.host.date = moment();
        refresh();
      }
    }, 60_000));

    this.registerDomEvent(this.contentEl, "click", (e) => this.onLink(e));
    this.registerDomEvent(this.contentEl, "auxclick", (e) => { if (e.button === 1) this.onLink(e); });
    this.registerDomEvent(this.contentEl, "mouseover", (event) => {
      const a = (event.target as HTMLElement).closest?.("a.internal-link");
      if (!a || a.closest(".internal-embed")) return;
      this.app.workspace.trigger("hover-link", {
        event, source: HOVER_SOURCE, hoverParent: this, targetEl: a, linktext: a.getAttribute("data-href") ?? "", sourcePath: this.file?.path ?? "",
      });
    });
  }

  /** Links in rendered Markdown only work on their own inside a note. */
  private onLink(e: MouseEvent) {
    if (e.defaultPrevented) return;
    const a = (e.target as HTMLElement).closest?.("a");
    if (!a) return;
    if (a.hasClass("internal-link")) {
      e.preventDefault();
      const target = a.getAttribute("data-href") ?? a.getAttribute("href");
      if (target) void this.app.workspace.openLinkText(target, this.file?.path ?? "", Keymap.isModEvent(e));
    } else if (a.hasClass("tag")) {
      e.preventDefault();
      (this.app as any).internalPlugins?.getEnabledPluginById?.("global-search")?.openGlobalSearch(`tag:${a.getText()}`);
    }
  }

  // --- File ---

  getViewData() {
    // Never write over a file that could not be read.
    return this.dash ? serializeDashboard(this.dash) : this.data;
  }

  setViewData(data: string, clear: boolean) {
    if (clear) {
      this.space = undefined;
      this.undoStack = [];
      this.editing = false;
      this.host.date = handoff && handoff.path === this.file?.path ? handoff.date : moment();
      handoff = null;
    } else if (this.dash && data === serializeDashboard(this.dash)) return;
    this.data = data;
    try {
      this.dash = parseDashboard(data);
    } catch (e) {
      this.dash = null;
      this.reset();
      const d = this.contentEl.createDiv({ cls: "sbd-empty sbd-error" });
      setIcon(d.createDiv(), "triangle-alert");
      d.createDiv({ text: t("This dashboard file could not be read. It was not changed.", "Berkas dashboard ini tidak bisa dibaca. Isinya tidak diubah.") });
      d.createDiv({ cls: "sbd-muted", text: (e as Error).message });
      return;
    }
    this.renderAll();
  }

  clear() {
    this.dash = null;
    this.reset();
  }

  async onUnloadFile(file: TFile) {
    await super.onUnloadFile(file);
    this.reset();
  }

  private reset() {
    if (this.root) this.removeChild(this.root);
    this.root = null;
    this.sizes?.disconnect();
    this.sizes = null;
    this.context = undefined;
    this.widgets.clear();
    this.contentEl.empty();
  }

  // --- Changes ---

  /** Apply a change, keep an undo step and save. */
  private change(fn: (d: Dashboard) => void) {
    if (!this.dash) return;
    this.undoStack.push(serializeDashboard(this.dash));
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    fn(this.dash);
    this.requestSave();
  }

  undo() {
    this.leaveSpace();
    const last = this.undoStack.pop();
    if (!last) { new Notice(t("Nothing to undo.", "Tidak ada yang bisa dibatalkan.")); return; }
    this.dash = parseDashboard(last);
    this.requestSave();
    this.renderAll();
  }

  toggleEdit() {
    this.leaveSpace();
    if (!this.dash) return;
    this.editing = !this.editing;
    this.applyMode();
  }

  addWidget() {
    this.leaveSpace();
    if (!this.dash) return;
    new AddWidgetModal(this.app, (type) => {
      const opts: Record<string, any> = {};
      for (const f of type.fields()) if (f.default !== undefined) opts[f.key] = f.default;
      const cfg: WidgetConfig = {
        id: newId(), type: type.type, title: type.type === "header" ? "" : type.name(), icon: type.icon,
        plain: type.type === "header", ...(type.auto ? { auto: true } : {}), w: type.size[0], h: type.size[1], opts,
      };
      const add = (w: WidgetConfig) => {
        this.change((d) => d.widgets.push(w));
        this.renderAll();
        this.contentEl.querySelector(`[data-id="${w.id}"]`)?.scrollIntoView({ block: "nearest" });
      };
      if (type.fields().length) new WidgetModal(this.app, cfg, add).open();
      else add(cfg);
    }).open();
  }

  private editWidget(cfg: WidgetConfig) {
    if (!WIDGETS[cfg.type]) return;
    new WidgetModal(this.app, cfg, (next) => {
      this.change((d) => {
        const i = d.widgets.findIndex((w) => w.id === cfg.id);
        if (i >= 0) d.widgets[i] = next;
      });
      this.renderAll();
    }).open();
  }

  private move(id: string, to: number) {
    this.change((d) => {
      const from = d.widgets.findIndex((w) => w.id === id);
      if (from < 0) return;
      const [w] = d.widgets.splice(from, 1);
      d.widgets.splice(Math.max(0, Math.min(d.widgets.length, to)), 0, w);
    });
    // Reorder the elements in place, so embeds keep their state.
    for (const w of this.dash!.widgets) {
      const el = this.contentEl.querySelector(`[data-id="${w.id}"]`);
      el?.parentElement?.append(el);
    }
  }

  private menu(cfg: WidgetConfig, e: MouseEvent) {
    const i = this.dash!.widgets.findIndex((w) => w.id === cfg.id);
    const m = new Menu();
    const item = (icon: string, title: string, fn: () => void, off = false) =>
      m.addItem((x) => x.setIcon(icon).setTitle(title).setDisabled(off).onClick(fn));
    const path = cfg.opts.file;
    if (path && this.app.vault.getFileByPath(path)) {
      item("file-pen", t("Open file", "Buka berkas"), () => void this.app.workspace.openLinkText(path, "", "tab"));
      m.addSeparator();
    }
    item("settings-2", t("Edit widget", "Edit widget"), () => this.editWidget(cfg), !WIDGETS[cfg.type]);
    item("copy", t("Duplicate", "Duplikat"), () => {
      this.change((d) => d.widgets.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(cfg)), id: newId() }));
      this.renderAll();
    });
    item("arrow-left", t("Move earlier", "Pindah ke depan"), () => this.move(cfg.id, i - 1), i === 0);
    item("arrow-right", t("Move later", "Pindah ke belakang"), () => this.move(cfg.id, i + 1), i === this.dash!.widgets.length - 1);
    m.addSeparator();
    m.addItem((x) => x.setIcon("trash-2").setTitle(t("Remove widget", "Hapus widget")).setWarning(true).onClick(() => {
      this.change((d) => (d.widgets = d.widgets.filter((w) => w.id !== cfg.id)));
      this.renderAll();
      const note = new Notice("", 8000);
      note.messageEl.createSpan({ text: t("Widget removed. ", "Widget dihapus. ") });
      const undo = note.messageEl.createEl("button", { text: t("Undo", "Batalkan") });
      const size = this.undoStack.length;
      undo.addEventListener("click", () => {
        // A later change would be the one undone, so only act on this removal.
        if (this.undoStack.length === size) this.undo();
        note.hide();
      });
    }));
    m.showAtMouseEvent(e);
  }

  // --- Display ---

  private applyMode() {
    this.contentEl.toggleClass("is-editing", this.editing);
    setIcon(this.editAction, this.editing ? "check" : "pencil");
    this.editAction.setAttribute("aria-label", this.editing ? t("Done editing", "Selesai mengedit") : t("Edit dashboard", "Edit dashboard"));
  }

  private leaveSpace() {
    if (!this.space) return;
    this.space = undefined;
    this.renderAll();
  }

  private navigationBar() {
    if (!this.dash?.widgets.some(w => w.type === "nav")) return;
    const nav = this.contentEl.createEl("nav", { cls: "sbd-spaces", attr: { "aria-label": t("Spaces", "Ruang") } });
    const links: [Space | "Today" | "Home", string, string][] = [
      ["Home", "Headquarters", "house"], ["Today", t("Today", "Hari ini"), "sun"],
      ["work", t("Work", "Kerja"), "briefcase"], ["knowledge", t("Knowledge", "Pengetahuan"), "brain"],
      ["personal", t("Personal", "Pribadi"), "heart"],
    ];
    for (const [key, title, icon] of links) {
      const file = key === "Today" || key === "Home";
      const path = file ? sibling({ app: this.app, sourcePath: this.file?.path ?? "" }, key) : "";
      if (file && !this.app.vault.getFileByPath(path)) continue;
      const b = nav.createEl("button", { attr: { "data-space": key } });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text: title });
      if (this.space ? this.space === key : file && this.file?.path === path) b.setAttribute("aria-current", "page");
      b.onclick = e => {
        if (file) return this.host.go(path, e);
        this.space = key;
        this.renderAll();
        this.contentEl.scrollTop = 0;
        this.contentEl.querySelector<HTMLElement>(".sbd-spaces [aria-current]")?.focus();
      };
    }
  }

  private renderAll() {
    const scroll = this.contentEl.scrollTop;
    this.reset();
    const root = (this.root = this.addChild(new Component()));

    const bar = this.contentEl.createDiv({ cls: "sbd-toolbar" });
    const tool = (icon: string, text: string, fn: () => void, cta = false) => {
      const b = bar.createEl("button", { cls: cta ? "mod-cta" : "" });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text });
      root.registerDomEvent(b, "click", fn);
    };
    tool("plus", t("Add widget", "Tambah widget"), () => this.addWidget());
    tool("undo-2", t("Undo", "Batalkan"), () => this.undo());
    tool("check", t("Done", "Selesai"), () => this.toggleEdit(), true);

    this.navigationBar();
    this.host.inSpace = !!this.space;
    const page = this.contentEl.createDiv({ cls: "sbd-page" });
    this.sideEl = page.createDiv({ cls: "sbd-side" });
    this.gridEl = page.createDiv({ cls: "sbd-grid" });
    this.sizes = new ResizeObserver((list) => {
      for (const { target } of list) this.fit(target as HTMLElement);
    });
    for (const cfg of this.dash!.widgets) {
      if (!this.space || WIDGETS[cfg.type]?.side) this.renderWidget(cfg, root);
    }
    if (this.space) {
      this.gridEl.addClass("sbd-context");
      const space = this.space;
      this.context = root.addChild(new Widget(this.app,
        { id: "context", type: "space", w: 12, h: 1, opts: {} },
        this.file?.path ?? "", this.gridEl, () => {}, this.host, () => {},
        (widget, el) => renderSpace(widget, el, space)));
    }
    if (!this.dash!.widgets.length) {
      const d = this.contentEl.createDiv({ cls: "sbd-empty" });
      setIcon(d.createDiv(), "layout-dashboard");
      d.createDiv({ text: t("This dashboard is empty.", "Dashboard ini masih kosong.") });
      const b = d.createEl("button", { cls: "mod-cta", text: t("Add widget", "Tambah widget") });
      root.registerDomEvent(b, "click", () => this.addWidget());
    }
    this.applyMode();
    this.contentEl.scrollTop = scroll;
  }

  private renderWidget(cfg: WidgetConfig, root: Component) {
    const parent = WIDGETS[cfg.type]?.side ? this.sideEl : this.gridEl;
    const el = parent.createDiv({ cls: "sbd-widget", attr: { "data-id": cfg.id, "data-type": cfg.type } });
    const size = () => {
      el.style.setProperty("--sbd-w", String(cfg.w));
      el.style.setProperty("--sbd-h", String(cfg.h));
      el.toggleClass("is-half", cfg.w <= 6);
    };
    size();
    el.toggleClass("is-auto", !!cfg.auto);
    el.toggleClass("is-plain", !!cfg.plain);
    if (cfg.color && /^[a-z]+$/.test(cfg.color)) el.style.setProperty("--sbd-accent", `var(--color-${cfg.color})`);

    const head = el.createDiv({ cls: "sbd-head" });
    head.toggleClass("is-bare", !cfg.title);
    const grip = head.createDiv({ cls: "sbd-grip clickable-icon", attr: { "aria-label": t("Drag to move", "Seret untuk memindahkan") } });
    setIcon(grip, "grip-vertical");
    if (cfg.title) {
      if (cfg.icon && getIcon(cfg.icon)) setIcon(head.createSpan({ cls: "sbd-head-icon" }), cfg.icon);
      head.createSpan({ cls: "sbd-title", text: cfg.title });
    }
    const more = head.createEl("button", { cls: "clickable-icon sbd-more-btn", attr: { "aria-label": t("Widget options", "Opsi widget") } });
    setIcon(more, "more-horizontal");
    root.registerDomEvent(more, "click", (e) => this.menu(cfg, e));
    root.registerDomEvent(head, "contextmenu", (e) => { e.preventDefault(); this.menu(cfg, e); });

    const body = el.createDiv({ cls: "sbd-body" });
    const resize = el.createDiv({ cls: "sbd-resize", attr: { "aria-label": t("Drag to resize", "Seret untuk mengubah ukuran") } });
    root.registerDomEvent(grip, "pointerdown", (e) => this.dragMove(e, grip, el, cfg));
    root.registerDomEvent(resize, "pointerdown", (e) => this.dragSize(e, resize, el, cfg, size));

    const w = new Widget(this.app, cfg, this.file?.path ?? "", body, (opts) => {
      this.change(() => Object.assign(cfg.opts, opts));
      void w.redraw();
    }, this.host, (inner) => {
      if (cfg.auto) this.sizes?.observe(inner);
    });
    this.widgets.set(cfg.id, w);
    root.addChild(w);
  }

  private refreshLive() {
    // A hidden tab catches up when it is shown again.
    if (!this.contentEl.isShown()) { this.stale = true; return; }
    this.stale = false;
    void this.context?.redraw();
    for (const w of this.widgets.values()) {
      if (!WIDGETS[w.cfg.type]?.live) continue;
      // Do not take a field away while someone types in it.
      const on = this.contentEl.ownerDocument.activeElement;
      const el = this.contentEl.querySelector(`[data-id="${w.cfg.id}"]`);
      if (on && el?.contains(on) && on.matches("input:not([type=checkbox]), textarea, select")) this.stale = true;
      else void w.redraw();
    }
  }

  /** Set the row span of a widget from the height of its content. */
  private fit(inner: HTMLElement) {
    const el = inner.closest<HTMLElement>(".sbd-widget");
    if (!el || !inner.offsetHeight) return;
    const body = inner.parentElement!;
    const style = getComputedStyle(body);
    const head = el.querySelector<HTMLElement>(".sbd-head");
    const need = inner.offsetHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 2
      + (head && !head.hasClass("is-bare") ? head.offsetHeight : 0);
    el.style.setProperty("--sbd-h", String(Math.max(1, Math.ceil((need + 12) / 52))));
  }

  /** Follow one pointer until it is released. Escape or a lost pointer cancels. */
  private track(e: PointerEvent, handle: HTMLElement, move: (e: PointerEvent) => void, end: (ok: boolean) => void) {
    if (e.button !== 0) return;
    e.preventDefault();
    const doc = handle.ownerDocument;
    handle.setPointerCapture(e.pointerId);
    const stop = (ok: boolean) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      doc.removeEventListener("keydown", key, true);
      end(ok);
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    const key = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
    doc.addEventListener("keydown", key, true);
  }

  private dragMove(e: PointerEvent, grip: HTMLElement, el: HTMLElement, cfg: WidgetConfig) {
    let target: HTMLElement | null = null;
    let after = false;
    const mark = () => this.gridEl.querySelectorAll(".drop-before, .drop-after").forEach((x) => x.removeClasses(["drop-before", "drop-after"]));
    el.addClass("is-dragging");
    this.track(e, grip, (m) => {
      mark();
      const box = this.contentEl.getBoundingClientRect();
      if (m.clientY < box.top + 50) this.contentEl.scrollTop -= 14;
      else if (m.clientY > box.bottom - 50) this.contentEl.scrollTop += 14;
      const over = grip.ownerDocument.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>(".sbd-widget") ?? null;
      target = over && over !== el && this.gridEl.contains(over) ? over : null;
      if (!target) return;
      const r = target.getBoundingClientRect();
      after = m.clientX > r.left + r.width / 2;
      target.addClass(after ? "drop-after" : "drop-before");
    }, (ok) => {
      mark();
      el.removeClass("is-dragging");
      if (!ok || !target || !this.dash) return;
      const rest = this.dash.widgets.filter((w) => w.id !== cfg.id);
      this.move(cfg.id, rest.findIndex((w) => w.id === target!.dataset.id) + (after ? 1 : 0));
    });
  }

  private dragSize(e: PointerEvent, handle: HTMLElement, el: HTMLElement, cfg: WidgetConfig, apply: () => void) {
    const from = { w: cfg.w, h: cfg.h };
    const next = { ...from };
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(this.gridEl);
    const gap = parseFloat(style.columnGap) || 0;
    const cols = style.gridTemplateColumns.split(" ").length;
    const col = (this.gridEl.clientWidth + gap) / cols;
    const row = (parseFloat(style.gridAutoRows) || 40) + gap;
    const show = (s: { w: number; h: number }) => { cfg.w = s.w; cfg.h = s.h; apply(); };
    el.addClass("is-resizing");
    this.track(e, handle, (m) => {
      // On a narrow screen the width follows the screen, so only the height changes.
      if (cols === 12) next.w = clampW((m.clientX - r.left + gap) / col);
      if (!cfg.auto) next.h = clampH((m.clientY - r.top + gap) / row);
      show(next);
    }, (ok) => {
      el.removeClass("is-resizing");
      show(from);
      if (ok && (next.w !== from.w || next.h !== from.h)) this.change(() => show(next));
    });
  }
}

async function renderSpace(w: Widget, el: HTMLElement, space: Space) {
  const g = await graph(w.app);
  const groups = sections(space, config[space], g, moment().format("YYYY-MM-DD"),
    n => w.app.metadataCache.getFileCache(n.file)?.frontmatter ?? {}, isSuper(),
    (name, from) => w.app.metadataCache.getFirstLinkpathDest(name, from)?.path);
  const intro = el.createDiv({ cls: "sbd-space-intro" });
  intro.createEl("h2", { text: { work: t("Work", "Kerja"), personal: t("Personal", "Pribadi"), knowledge: t("Knowledge", "Pengetahuan") }[space] });
  intro.createDiv({ cls: "sbd-muted", text: config[space] || (space === "knowledge" ? t("All topics", "Semua topik") : t("Set keywords in settings", "Atur kata kunci di pengaturan")) });
  // Each card takes its own colour, in a fixed order, so a card keeps it whatever the filter finds.
  const tones = ["orange", "purple", "green", "blue", "cyan", "pink", "yellow", "red"];
  for (const [i, group] of groups.entries()) {
    const card = el.createEl("section");
    card.style.setProperty("--sbd-accent", `var(--color-${tones[i % tones.length]})`);
    const head = card.createEl("h3");
    setIcon(head.createSpan(), group.icon);
    head.createSpan({ text: group.title });
    const rows = group.notes ?? group.tasks ?? [];
    head.createSpan({ cls: "sbd-muted", text: String(rows.length) });
    if (!rows.length) card.createDiv({ cls: "sbd-muted", text: t("No matches", "Tidak ada hasil") });
    let offset = 0;
    const list = card.createDiv();
    const more = card.createEl("button", { cls: "sbd-chip", text: t("Show more", "Tampilkan lagi") });

    const batch = async () => {
      more.hidden = true;
      for (const row of rows.slice(offset, offset + 8)) {
        if ("kind" in row) await taskRow(w, list, row);
        else {
          const line = list.createDiv({ cls: "sbd-row" });
          const tone = group.tone?.get(row);
          if (tone) { line.addClass("is-tinted"); line.style.setProperty("--sbd-tone", `var(--color-${tone})`); }
          // Life area notes share a prefix; the list shows the area's own name.
          w.fileLink(line, row.file, undefined, group.detail ? label(row.file).replace(/^Life Area - /, "") : label(row.file));
          const detail = group.detail?.get(row) ?? row.status;
          if (detail) line.createSpan({ cls: "sbd-muted", text: detail });
        }
      }
      offset += 8;
      more.hidden = offset >= rows.length;
    };
    more.onclick = batch;
    await batch();
  }
}
