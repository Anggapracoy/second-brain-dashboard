// npm install --no-save --package-lock=false jsdom@24 && node tests/spaces.cjs
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { window } = new JSDOM();
const document = window.document;
Object.assign(window.HTMLElement.prototype, {
  createEl(tag, { cls, text, attr } = {}) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    for (const [k, v] of Object.entries(attr || {})) el.setAttribute(k, v);
    this.appendChild(el);
    return el;
  },
  createDiv(o) { return this.createEl("div", o); },
  createSpan(o) { return this.createEl("span", o); },
  addClass(c) { this.classList.add(c); },
  toggleClass(c, v) { this.classList.toggle(c, v); },
  empty() { this.replaceChildren(); },
});
global.createDiv = o => document.createElement("div").createDiv(o);
global.ResizeObserver = class { disconnect() {} };
class Component {
  addChild(c) { c.onload?.(); return c; }
  removeChild(c) { c.onunload?.(); }
  registerDomEvent(el, event, cb) { el.addEventListener(event, cb); }
}
const obsidian = new Proxy({
  moment: require("moment"), normalizePath: x => x, setIcon() {}, getIcon: () => true,
  Keymap: { isModEvent: () => false },
  MarkdownRenderer: { render(app, text, el) { el.textContent = text; } },
}, { get: (o, k) => o[k] ?? Component });
const bundle = require("esbuild").buildSync({
  stdin: { contents: 'export * from "./src/view"; export * from "./src/widgets"; export * from "./src/workflow"; export * from "./src/config"', resolveDir: process.cwd() },
  external: ["obsidian"], bundle: true, format: "cjs", write: false,
});
const mod = {};
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => obsidian);
const { DashboardView, config, workflow, addWidgetTypes } = mod.exports;
addWidgetTypes(workflow);
const tick = () => new Promise(resolve => setImmediate(resolve));
const position = line => ({ start: { line } });
async function test(schema) {
  config.schema = schema;
  const superMode = schema === "super";
  const files = ["Work Personal", "Personal garden", "Research", "29-06-2026"].map((basename, k) => ({
    basename, path: basename + ".md", extension: "md", stat: { mtime: k, ctime: 0 },
  }));
  const log = superMode ? "- [ ] 13:55 [[29-06-2026]] | Call" : "- [.] Call";
  let body = ["## Log Page", log, "## Focus", "- [ ] Reply #task"].join("\n");
  const metadata = [
    { frontmatter: { type: "project", status: "active" } },
    { frontmatter: { type: "project" } },
    { frontmatter: { Category: "[[Atomic]]" } },
    { frontmatter: { type: "daily" },
      headings: ["Log Page", "Focus"].map((heading, i) => ({ heading, level: 2, position: position(i * 2) })),
      listItems: [1, 3].map(line => ({ parent: -1, position: position(line), task: line === 1 && !superMode ? "." : " " })),
      links: [1, 3].map(line => ({ position: position(line), link: files[0].basename })),
      tags: [{ tag: "#task", position: position(3) }] },
  ];
  for (let i = 0; i < 9; i++) {
    files.push({ ...files[2], basename: "Idea " + i, path: "Idea " + i + ".md" });
    metadata.push(metadata[2]);
  }
  if (superMode) {
    config.personal = "personal, rowing";
    for (const [path, frontmatter] of [
      ["01 Sparks/Stroke timing.md", { type: "source", Subjects: ["[[Rowing]]"], Category: "[[Source]]" }],
      ["01 Sparks/Loose idea.md", { type: "note", Category: [] }],
      ["00 +/Unsorted.md", {}],
      ["03 Subjects/Work.md", {}],
    ]) {
      files.push({ ...files[2], basename: path.split("/").pop().slice(0, -3), path });
      metadata.push({ frontmatter });
    }
  }
  const view = new DashboardView();
  let opened;
  view.app = {
    vault: { getMarkdownFiles: () => files, cachedRead: async () => body,
      getFileByPath: path => path === view.file.path ? view.file : ({ path }), process(file, fn) { assert.equal(file, files[3]); body = fn(body); } },
    metadataCache: { getFileCache: f => metadata[files.indexOf(f)], getFirstLinkpathDest: () => files[0] },
    workspace: { getLeaf: () => ({ openFile: f => opened = f.path }) },
  };
  view.file = { path: "Backup 1/Home.brain" };
  view.editAction = createDiv();
  const el = view.contentEl = createDiv();
  view.setViewData(JSON.stringify({ widgets: [{ id: "nav", type: "nav", w: 2, h: 8, opts: {} }] }), true);
  const original = view.getViewData();
  const click = async key => { el.querySelector('[data-space="' + key + '"]').click(); await tick(); };
  await click("work");
  assert.match(el.textContent, /Work Personal/);
  assert.doesNotMatch(el.textContent, /Personal garden|Call/);
  assert.equal(el.querySelectorAll("input").length, 1);
  el.querySelector("input").click();
  assert.equal(body.split("\n")[1], log);
  assert.match(body, /\[x\] Reply/);
  await click("knowledge");
  assert.match(el.textContent, /Research/);
  if (superMode) {
    assert.match(el.textContent, /Loose idea/);
    assert.match(el.textContent, /Unsorted/);
    assert.match(el.textContent, /Stroke timing/);
  }
  const atomic = [...el.querySelectorAll("section")].find(s => s.querySelector("h3").textContent.includes("Atomic"));
  assert.equal(atomic.querySelectorAll("a").length, 8);
  atomic.querySelector("button:not([hidden])").click();
  await tick();
  assert.equal(atomic.querySelectorAll("a").length, 10);
  await click("personal");
  if (superMode) assert.match(el.textContent, /Stroke timing/);
  assert.match(el.textContent, /Personal garden/);
  assert.match(el.textContent, /Work Personal/);
  await click("Today");
  assert.equal(opened, "Today.brain");
  view.file = { path: "Home.brain" };
  await click("Home");
  assert.ok(!el.querySelector(".sbd-context"));
  assert.equal(view.getViewData(), original);
  console.log(schema, "passed");
}
test("default").then(() => test("super"));
