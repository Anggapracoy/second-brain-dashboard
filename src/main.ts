import { App, Notice, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import { EXT } from "./model";
import { DashboardView, VIEW_TYPE } from "./view";
import { HOVER_SOURCE, addWidgetTypes } from "./widgets";
import { dashboardPath, workflow } from "./workflow";
import { SetupModal, createBlank, looksSuper, removeSamples, setup, rebuildSuper, setupSuper } from "./setup";
import { CreateModal, KINDS, Kind, TemplateModal } from "./create";
import { registerBlock } from "./block";
import { SUPER, Schema, Space, defaults, config, defaultMetrics, inRoot } from "./config";
import { invalidate } from "./graph";
import { Lang, setLang, t } from "./i18n";

interface Settings extends Record<Space, string> {
  home: string;
  openOnStartup: boolean;
  language: Lang;
  /** Folder that holds everything setup creates. */
  root: string;
  metrics: string;
  /** Sample notes with a fingerprint of their content. */
  samples: Record<string, string>;
  schema: Schema;
  /** Dashboards use their own sans-serif unless this asks for the theme's font. */
  themeFont: boolean;
}
const DEFAULTS: Settings = { ...defaults, home: "", openOnStartup: false, language: "en", root: "", metrics: "", samples: {}, schema: "default", themeFont: false };

export default class SecondBrainDashboard extends Plugin {
  settings: Settings = { ...DEFAULTS };

  async onload() {
    this.settings = { ...DEFAULTS, ...(await this.loadData()) };
    setLang(this.settings.language);
    this.applyConfig();
    // Dashboards that sit in a Super Obsidian vault's own folder belong to that system.
    this.app.workspace.onLayoutReady(() => {
      const a = this.app;
      if (this.settings.schema === "super" || !looksSuper(a)) return;
      if (a.vault.getFileByPath(`${SUPER.dashboards}/Home.brain`) && !a.vault.getFileByPath(inRoot("Dashboards/Home.brain"))) {
        this.settings.schema = "super";
        this.applyConfig();
        void this.saveData(this.settings);
      }
    });
    addWidgetTypes(workflow);
    registerBlock(this);

    this.registerView(VIEW_TYPE, (leaf) => new DashboardView(leaf));
    this.registerExtensions([EXT], VIEW_TYPE);
    this.registerHoverLinkSource(HOVER_SOURCE, { display: "DIVERDECK", defaultMod: true });
    this.addRibbonIcon("layout-dashboard", t("Open home dashboard", "Buka dashboard utama"), () => void this.openHome());

    this.addCommand({ id: "open-home", name: t("Open home dashboard", "Buka dashboard utama"), callback: () => void this.openHome() });
    this.addCommand({ id: "setup", name: t("Set up second brain", "Siapkan second brain"), callback: () => this.openSetup() });
    this.addCommand({ id: "new-from-template", name: t("New note from template", "Catatan baru dari template"), icon: "file-plus", callback: () => new TemplateModal(this.app).open() });
    this.addCommand({
      id: "rebuild-dashboards",
      name: t("Rebuild the standard dashboards (keeps a backup)", "Bangun ulang dashboard standar (cadangan disimpan)"),
      callback: async () => {
        if (this.settings.schema !== "super") return void new Notice(t("This is for the Super Obsidian system. Choose it under Note system in the plugin settings.", "Ini untuk sistem Super Obsidian. Pilih di Sistem catatan pada pengaturan plugin."));
        const r = await rebuildSuper(this.app);
        const home = this.app.vault.getFileByPath(dashboardPath("Home"));
        if (home) await this.show(home);
        new Notice(t(`${r.made} dashboards rebuilt. Old ones are in ${r.backup}.`, `${r.made} dashboard dibangun ulang. Yang lama ada di ${r.backup}.`), 8000);
      },
    });
    this.addCommand({ id: "create-blank", name: t("Create blank dashboard", "Buat dashboard kosong"), callback: () => void this.create("") });
    for (const [kind, k] of Object.entries(KINDS)) {
      this.addCommand({ id: `new-${kind}`, name: t(`New ${k.name().toLowerCase()}`, `${k.name()} baru`), icon: k.icon, callback: () => new CreateModal(this.app, kind as Kind).open() });
    }
    this.viewCommand("toggle-edit", t("Toggle dashboard editing", "Aktifkan/nonaktifkan mode edit dashboard"), (v) => v.toggleEdit());
    this.viewCommand("add-widget", t("Add widget", "Tambah widget"), (v) => v.addWidget());
    this.viewCommand("undo", t("Undo dashboard change", "Batalkan perubahan dashboard"), (v) => v.undo());
    this.addCommand({
      id: "set-home",
      name: t("Use this dashboard as home", "Jadikan dashboard ini sebagai utama"),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveViewOfType(DashboardView)?.file;
        if (!file) return false;
        if (!checking) void this.setHome(file.path).then(() => new Notice(t(`Home dashboard: ${file.basename}`, `Dashboard utama: ${file.basename}`)));
        return true;
      },
    });

    this.registerEvent(this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
      if (!(file instanceof TFolder)) return;
      menu.addItem((i) => i.setSection("action-primary").setIcon("layout-dashboard").setTitle(t("New dashboard", "Dashboard baru")).onClick(() => void this.create(file.isRoot() ? "" : file.path)));
    }));
    this.registerEvent(this.app.vault.on("rename", (file, old) => {
      if (!this.settings.home) return;
      if (this.settings.home === old) void this.setHome(file.path);
    }));

    this.addSettingTab(new Tab(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.openOnStartup && this.settings.home) void this.openHome();
    });
  }

  private viewCommand(id: string, name: string, run: (v: DashboardView) => void) {
    this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const v = this.app.workspace.getActiveViewOfType(DashboardView);
        if (!v) return false;
        if (!checking) run(v);
        return true;
      },
    });
  }

  async setHome(path: string) {
    this.settings.home = path;
    await this.saveData(this.settings);
  }

  onunload() {
    document.body.removeClass("sbd-theme-font");
  }

  applyConfig() {
    for (const key of Object.keys(defaults) as Space[]) config[key] = this.settings[key];
    config.root = this.settings.root;
    config.metrics = this.settings.metrics;
    config.schema = this.settings.schema;
    document.body.toggleClass("sbd-theme-font", this.settings.themeFont);
    invalidate(this.app);
  }

  openSetup() {
    new SetupModal(this.app, async (o) => {
      if (o.super !== (this.settings.schema === "super")) {
        this.settings.schema = o.super ? "super" : "default";
        this.applyConfig();
      }
      const r = o.super ? await setupSuper(this.app) : await setup(this.app, o);
      Object.assign(this.settings.samples, r.samples);
      const today = this.app.vault.getFileByPath(dashboardPath("Today"));
      if (!this.app.vault.getFileByPath(this.settings.home)) await this.setHome(today?.path ?? r.home);
      new Notice(t(`Your second brain is ready. ${r.made} files created.`, `Second brain Anda siap. ${r.made} berkas dibuat.`));
      const f = this.app.vault.getFileByPath(this.settings.home) ?? this.app.vault.getFileByPath(r.home);
      if (f) await this.show(f);
    }).open();
  }

  async create(folder: string) {
    try {
      const file = await createBlank(this.app, folder);
      if (!this.settings.home) await this.setHome(file.path);
      await this.show(file);
    } catch (e) {
      console.error("DIVERDECK", e);
      new Notice(t(`Could not create the dashboard: ${(e as Error).message}`, `Gagal membuat dashboard: ${(e as Error).message}`));
    }
  }

  async openHome() {
    const file = this.app.vault.getFileByPath(this.settings.home);
    if (file) return this.show(file);
    const any = this.app.vault.getFiles().find((f) => f.extension === EXT);
    if (any) {
      await this.setHome(any.path);
      return this.show(any);
    }
    this.openSetup();
  }

  private async show(file: TFile) {
    const { workspace } = this.app;
    const open = workspace.getLeavesOfType(VIEW_TYPE).find((l) => l.getViewState().state?.file === file.path);
    if (open) {
      await workspace.revealLeaf(open);
      return;
    }
    const active = workspace.getMostRecentLeaf();
    const leaf = active?.view.getViewType() === "empty" ? active : workspace.getLeaf("tab");
    await leaf.openFile(file);
  }
}

class Tab extends PluginSettingTab {
  constructor(app: App, private plugin: SecondBrainDashboard) { super(app, plugin); this.containerEl.addClass("sbd-modal"); }

  display() {
    const { containerEl: el, plugin: p } = this;
    const save = () => p.saveData(p.settings);
    el.empty();
    const names = { work: t("Work", "Kerja"), knowledge: t("Knowledge", "Pengetahuan"), personal: t("Personal", "Pribadi") };
    for (const key of Object.keys(names) as Space[]) {
      new Setting(el).setName(names[key])
        .setDesc(t("Match paths, tags or properties. Separate phrases with commas. Reopen the dashboard to refresh.", "Cocokkan jalur, tag atau properti. Pisahkan dengan koma. Buka kembali dashboard untuk menyegarkan."))
        .addText(c => c.setValue(p.settings[key]).onChange(value => {
          config[key] = p.settings[key] = value;
          void save();
        }));
    }
    new Setting(el)
      .setName(t("Home dashboard", "Dashboard utama"))
      .setDesc(t("Opens from the ribbon icon and at startup.", "Dibuka dari ikon ribbon dan saat Obsidian dimulai."))
      .addDropdown((c) => {
        c.addOption("", t("None", "Tidak ada"));
        this.app.vault.getFiles().filter((f) => f.extension === EXT).forEach((f) => c.addOption(f.path, f.path));
        c.setValue(p.settings.home).onChange((v) => void p.setHome(v));
      });
    new Setting(el)
      .setName(t("Open at startup", "Buka saat Obsidian dimulai"))
      .addToggle((c) => c.setValue(p.settings.openOnStartup).onChange((v) => { p.settings.openOnStartup = v; void save(); }));
    new Setting(el)
      .setName(t("Use the theme's font", "Pakai font tema"))
      .setDesc(t("Off: dashboards use their own clean sans-serif, the system font of each device. On: they follow your theme and appearance settings.",
        "Mati: dashboard memakai font sans-serif bawaannya sendiri, font sistem di tiap perangkat. Nyala: mengikuti tema dan pengaturan tampilanmu."))
      .addToggle((c) => c.setValue(p.settings.themeFont).onChange((v) => { p.settings.themeFont = v; p.applyConfig(); void save(); }));
    new Setting(el)
      .setName(t("Language", "Bahasa"))
      .setDesc(t("Command names change after you reload the plugin. Widget titles you already have keep their words; rename them in edit mode.", "Nama perintah berubah setelah plugin dimuat ulang. Judul widget yang sudah ada tidak ikut berubah; ganti lewat mode edit."))
      .addDropdown((c) => c.addOption("en", "English").addOption("id", "Bahasa Indonesia").addOption("auto", t("Same as Obsidian", "Sama dengan Obsidian"))
        .setValue(p.settings.language).onChange((v) => { p.settings.language = v as Lang; setLang(v as Lang); void save(); this.display(); }));
    new Setting(el)
      .setName(t("Note system", "Sistem catatan"))
      .setDesc(t("Super Obsidian: Category and Subjects in frontmatter, flat Sparks, logs under Log Page.", "Super Obsidian: Category dan Subjects di frontmatter, Sparks datar, log di bawah Log Page."))
      .addDropdown((c) => c.addOption("default", t("This plugin's (type, up)", "Bawaan plugin (type, up)")).addOption("super", "Super Obsidian")
        .setValue(p.settings.schema).onChange((v) => { p.settings.schema = v as Schema; p.applyConfig(); void save(); this.display(); }));
    if (p.settings.schema !== "super") new Setting(el)
      .setName(t("Main folder", "Folder utama"))
      .setDesc(t("Where setup and new notes go. Leave empty for the vault root. Existing notes do not move.", "Tempat hasil penyiapan dan catatan baru. Kosongkan untuk folder utama vault. Catatan yang ada tidak dipindahkan."))
      .addText((c) => c.setPlaceholder("Second Brain").setValue(p.settings.root).onChange((v) => { p.settings.root = v.trim() ? normalizePath(v.trim()) : ""; p.applyConfig(); void save(); }));
    new Setting(el)
      .setName(t("Metrics", "Metrik"))
      .setDesc(t("One per line: property | name | lowest | highest | unit.", "Satu per baris: properti | nama | terendah | tertinggi | satuan."))
      .setClass("sbd-area")
      .addTextArea((c) => { c.inputEl.rows = 6; c.setValue(p.settings.metrics || defaultMetrics()).onChange((v) => { p.settings.metrics = v.trim() === defaultMetrics() ? "" : v; p.applyConfig(); void save(); }); });
    new Setting(el)
      .setName(t("Set up second brain", "Siapkan second brain"))
      .setDesc(t("Creates the folders, templates, bases and dashboards of the workflow. Existing files are kept.", "Membuat folder, template, base, dan dashboard untuk workflow ini. Berkas yang ada tidak diubah."))
      .addButton((b) => b.setButtonText(t("Set up", "Siapkan")).setCta().onClick(() => p.openSetup()));
    const n = Object.keys(p.settings.samples).length;
    if (n) {
      new Setting(el)
        .setName(t("Sample data", "Data contoh"))
        .setDesc(t(`Moves ${n} sample notes to the trash. Notes you edited stay.`, `Memindahkan ${n} catatan contoh ke sampah. Catatan yang sudah Anda edit tetap ada.`))
        .addButton((b) => b.setButtonText(t("Remove", "Hapus")).setWarning().onClick(async () => {
          b.setDisabled(true);
          const r = await removeSamples(this.app, p.settings.samples);
          p.settings.samples = {};
          await save();
          new Notice(t(`${r.gone} sample notes removed, ${r.kept} edited notes kept.`, `${r.gone} catatan contoh dihapus, ${r.kept} catatan yang sudah diedit dipertahankan.`));
          this.display();
        }));
    }
  }
}
