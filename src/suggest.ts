import { AbstractInputSuggest, App, setIcon } from "obsidian";

export interface Choice { value: string; label: string; icon?: string }

/** Native suggestion popover for a text input. */
export class InputSuggest extends AbstractInputSuggest<Choice> {
  constructor(app: App, private input: HTMLInputElement, private choices: () => Choice[], private pick: (v: string) => void) {
    super(app, input);
  }
  getSuggestions(q: string) {
    const s = q.toLowerCase();
    return this.choices().filter((c) => (c.label + " " + c.value).toLowerCase().includes(s)).slice(0, 60);
  }
  renderSuggestion(c: Choice, el: HTMLElement) {
    if (c.icon) {
      el.addClass("sbd-suggest");
      setIcon(el.createSpan(), c.icon);
    }
    el.createSpan({ text: c.label });
  }
  selectSuggestion(c: Choice) {
    this.input.value = c.value;
    this.pick(c.value);
    this.close();
  }
}
