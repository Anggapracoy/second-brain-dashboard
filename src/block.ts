import { App, MarkdownRenderChild, Plugin, debounce } from "obsidian";
import { Widget, WIDGETS, empty } from "./widgets";
import { invalidate } from "./graph";
import { moment } from "./vault";
import { t } from "./i18n";

export const BLOCK = "second-brain";

/** Shows a widget inside a note, limited to what belongs to that note. */
class Block extends MarkdownRenderChild {
  constructor(private app: App, el: HTMLElement, private type: string, private path: string) { super(el); }
  onload() {
    const body = this.containerEl.createDiv({ cls: "sbd-view sbd-inline" });
    const day = moment(this.path.split("/").pop()!.slice(0, 10), "YYYY-MM-DD", true);
    const opts = day.isValid() ? { period: "day" } : { period: "all", under: this.path, limit: 100 };
    const w = this.addChild(new Widget(this.app, { id: "block", type: this.type, w: 12, h: 4, opts }, this.path, body, () => {}, {
      date: day.isValid() ? day : moment(),
      setDate: () => {},
      go: (path) => void this.app.workspace.openLinkText(path, this.path),
    }, () => {}));
    const later = debounce(() => void w.redraw(), 600, true);
    this.registerEvent(this.app.metadataCache.on("resolved", () => { invalidate(this.app); later(); }));
  }
}

export function registerBlock(plugin: Plugin) {
  plugin.registerMarkdownCodeBlockProcessor(BLOCK, (source, el, ctx) => {
    const type = source.trim().toLowerCase();
    if (!["tasks", "logs", "area"].includes(type) || !WIDGETS[type]) {
      empty(el, "circle-help", t("Write tasks, logs or area in this block.", "Tulis tasks, logs, atau area di blok ini."));
      return;
    }
    ctx.addChild(new Block(plugin.app, el, type, ctx.sourcePath));
  });
}
