import { noteTemplates } from "./create";
import {
  App, FuzzySuggestModal, Modal, Setting, TFile, TFolder, getIconIds, parseYaml, setIcon,
} from "obsidian";
import { COLS, MAX_ROWS, WidgetConfig, clampH, clampW } from "./model";
import { Field, WIDGETS, WidgetType, LinkItem } from "./widgets";
import { Choice, InputSuggest } from "./suggest";
import { t } from "./i18n";

const files = (app: App, exts?: string[]) => () =>
  app.vault.getFiles()
    .filter((f) => !exts || exts.includes(f.extension))
    .sort((a, b) => b.stat.mtime - a.stat.mtime)
    .map((f) => ({ value: f.path, label: f.path }));
const folders = (app: App) => () =>
  app.vault.getAllLoadedFiles()
    .filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
    .map((f) => ({ value: f.path, label: f.path }));
const icons = () => getIconIds().map((i) => ({ value: i.replace(/^lucide-/, ""), label: i.replace(/^lucide-/, ""), icon: i }));
const commands = (app: App) => () =>
  (Object.values((app as any).commands.commands) as { id: string; name: string }[]).map((c) => ({ value: c.id, label: c.name }));

export class AddWidgetModal extends FuzzySuggestModal<WidgetType> {
  constructor(app: App, private done: (w: WidgetType) => void) {
    super(app);
    this.setPlaceholder(t("Add a widget…", "Tambah widget…"));
  }
  getItems() { return Object.values(WIDGETS); }
  getItemText(w: WidgetType) { return `${w.name()} ${w.desc()}`; }
  renderSuggestion(m: { item: WidgetType }, el: HTMLElement) {
    el.addClass("sbd-suggest");
    setIcon(el.createSpan(), m.item.icon);
    const d = el.createDiv();
    d.createDiv({ text: m.item.name() });
    d.createDiv({ cls: "sbd-muted", text: m.item.desc() });
  }
  onChooseItem(w: WidgetType) { this.done(w); }
}

const COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

export class WidgetModal extends Modal {
  private draft: WidgetConfig;
  constructor(app: App, cfg: WidgetConfig, private save: (w: WidgetConfig) => void) {
    super(app);
    this.draft = JSON.parse(JSON.stringify(cfg));
  }

  onOpen() {
    this.modalEl.addClass("sbd-modal");
    this.render();
  }
  onClose() { this.contentEl.empty(); }

  private text(s: Setting, get: string, set: (v: string) => void, choices?: () => Choice[], placeholder = "") {
    s.addText((c) => {
      c.setValue(get).setPlaceholder(placeholder).onChange(set);
      if (choices) new InputSuggest(this.app, c.inputEl, choices, set);
    });
  }

  private render() {
    const { contentEl: el, draft: d } = this;
    const type = WIDGETS[d.type];
    el.empty();
    this.setTitle(type.name());

    for (const f of type.fields()) this.field(el, f);

    new Setting(el).setName(t("Appearance", "Tampilan")).setHeading();
    this.text(new Setting(el).setName(t("Title", "Judul")).setDesc(t("Leave empty to hide the title.", "Kosongkan untuk menyembunyikan judul.")),
      d.title ?? "", (v) => (d.title = v));
    this.text(new Setting(el).setName(t("Icon", "Ikon")), d.icon ?? "", (v) => (d.icon = v.trim()), icons, "brain");
    new Setting(el).setName(t("Color", "Warna")).addDropdown((c) => {
      c.addOption("", t("Theme default", "Bawaan tema"));
      const names = [t("Red", "Merah"), t("Orange", "Oranye"), t("Yellow", "Kuning"), t("Green", "Hijau"), "Cyan", t("Blue", "Biru"), t("Purple", "Ungu"), t("Pink", "Merah muda")];
      COLORS.forEach((k, i) => c.addOption(k, names[i]));
      c.setValue(d.color ?? "").onChange((v) => (d.color = v));
    });
    new Setting(el).setName(t("Show as card", "Tampilkan sebagai kartu")).addToggle((c) => c.setValue(!d.plain).onChange((v) => (d.plain = !v)));
    new Setting(el).setName(t("Fit height to content", "Sesuaikan tinggi dengan isi")).addToggle((c) => c.setValue(!!d.auto).onChange((v) => (d.auto = v)));
    new Setting(el).setName(t("Width", "Lebar")).setDesc(t("Out of 12 columns.", "Dari 12 kolom.")).addSlider((c) =>
      c.setLimits(2, COLS, 1).setValue(d.w).setDynamicTooltip().onChange((v) => (d.w = clampW(v))));
    new Setting(el).setName(t("Height", "Tinggi")).addSlider((c) =>
      c.setLimits(1, MAX_ROWS, 1).setValue(d.h).setDynamicTooltip().onChange((v) => (d.h = clampH(v))));

    new Setting(el)
      .addButton((b) => b.setButtonText(t("Cancel", "Batal")).onClick(() => this.close()))
      .addButton((b) => b.setButtonText(t("Save", "Simpan")).setCta().onClick(() => { this.save(d); this.close(); }));
  }

  private field(el: HTMLElement, f: Field) {
    const o = this.draft.opts;
    if (f.when && !f.when(o)) return;
    const s = new Setting(el).setName(f.name);
    if (f.desc) s.setDesc(f.desc);
    const set = (v: any) => (o[f.key] = v);
    const val = o[f.key] ?? f.default;
    switch (f.kind) {
      case "text": this.text(s, val ?? "", set, undefined, f.placeholder); break;
      case "folder": this.text(s, val ?? "", (v) => set(v.trim()), folders(this.app), f.placeholder); break;
      case "file":
        this.text(s, val ?? "", (v) => {
          set(v.trim());
          if (f.redraw && this.app.vault.getFileByPath(v.trim())) this.render();
        }, files(this.app, f.exts), f.placeholder);
        break;
      case "area":
        s.setClass("sbd-area").addTextArea((c) => {
          c.setValue(val ?? "").setPlaceholder(f.placeholder ?? "").onChange(set);
          c.inputEl.rows = 10;
        });
        break;
      case "toggle": s.addToggle((c) => c.setValue(!!val).onChange(set)); break;
      case "number":
        s.addText((c) => {
          c.inputEl.type = "number";
          c.inputEl.min = "1";
          c.setValue(String(val)).onChange((v) => { if (+v >= 1) set(Math.floor(+v)); });
        });
        break;
      case "select":
        s.addDropdown((c) => {
          for (const [k, l] of Object.entries(f.options!)) c.addOption(k, l);
          c.setValue(val).onChange((v) => { set(v); this.render(); });
        });
        break;
      case "baseView": void this.baseViews(s, o, f.key); break;
      case "links": this.links(el, s, f.key); break;
    }
  }

  private async baseViews(s: Setting, o: Record<string, any>, key: string) {
    const file = this.app.vault.getAbstractFileByPath(o.file ?? "");
    if (!(file instanceof TFile) || file.extension !== "base") { s.settingEl.hide(); return; }
    let names: string[] = [];
    try {
      names = (parseYaml(await this.app.vault.cachedRead(file))?.views ?? []).map((v: any) => v?.name).filter(Boolean);
    } catch { /* An invalid base shows its own error in the widget. */ }
    s.addDropdown((c) => {
      c.addOption("", t("First view", "Tampilan pertama"));
      names.forEach((n) => c.addOption(n, n));
      c.setValue(names.includes(o[key]) ? o[key] : "").onChange((v) => (o[key] = v));
    });
  }

  private links(el: HTMLElement, head: Setting, key: string) {
    const list: LinkItem[] = (this.draft.opts[key] ??= []);
    head.addButton((b) => b.setButtonText(t("Add", "Tambah")).onClick(() => {
      list.push({ kind: "file", target: "", label: "" });
      this.render();
    }));
    list.forEach((l, i) => {
      const s = new Setting(el).setClass("sbd-link-row");
      s.addDropdown((c) => c
        .addOption("file", t("File", "Berkas"))
        .addOption("command", t("Command", "Perintah"))
        .addOption("url", "URL")
        .addOption("template", t("New note from template", "Catatan baru dari template"))
        .setValue(l.kind).onChange((v) => { l.kind = v as LinkItem["kind"]; l.target = ""; this.render(); }));
      this.text(s, l.target, (v) => (l.target = v.trim()),
        l.kind === "file" ? files(this.app) : l.kind === "command" ? commands(this.app) : l.kind === "template" ? () => noteTemplates(this.app).map((f) => ({ value: f.path, label: f.basename })) : undefined,
        l.kind === "url" ? "https://…" : t("Search…", "Cari…"));
      this.text(s, l.label ?? "", (v) => (l.label = v), undefined, t("Label", "Label"));
      this.text(s, l.icon ?? "", (v) => (l.icon = v.trim()), icons, t("Icon", "Ikon"));
      s.addExtraButton((b) => b.setIcon("arrow-up").setTooltip(t("Move up", "Naikkan")).setDisabled(i === 0).onClick(() => {
        if (i === 0) return;
        list.splice(i - 1, 0, list.splice(i, 1)[0]);
        this.render();
      }));
      s.addExtraButton((b) => b.setIcon("trash-2").setTooltip(t("Remove", "Hapus")).onClick(() => { list.splice(i, 1); this.render(); }));
    });
  }
}
