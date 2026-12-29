// node tests/areas.cjs
const assert = require("node:assert/strict");
const bundle = require("esbuild").buildSync({
  stdin: { contents: 'export * from "./src/areas"', resolveDir: process.cwd() },
  external: ["obsidian"], bundle: true, format: "cjs", write: false,
});
const mod = {};
const obsidian = new Proxy({ moment: require("moment"), normalizePath: x => x }, { get: (o, k) => o[k] ?? class {} });
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => obsidian);
const { lifeAreas, lifeArea, isLifeArea, recentRating, areaColor } = mod.exports;

let mtime = 0;
const fm = new Map();
const node = (path, type, meta = {}, up = [], status = "", due = "") => {
  const n = { file: { path, basename: path.split("/").pop().replace(/\.md$/, ""), stat: { mtime: ++mtime } }, type, status, due, date: "", summary: "", dated: false, up, related: [] };
  fm.set(n, meta);
  return n;
};
const nodes = [
  node("03 Subjects/HEALTH.md", "area"),
  node("03 Subjects/JIUJITSU.md", "area"),
  node("03 Subjects/WORK.md", "area"),
  node("05 AIOS/wiki/health.md", "note"),
  node("01 Sparks/Guard drill.md", "note", {}, ["03 Subjects/JIUJITSU.md"]),
  node("01 Sparks/Comp prep.md", "project", {}, ["03 Subjects/JIUJITSU.md"], "active", "2027-02-01"),
  node("01 Sparks/Old comp.md", "project", {}, ["03 Subjects/JIUJITSU.md"], "done"),
  node("01 Sparks/Client deck.md", "project", {}, ["03 Subjects/WORK.md"], "active"),
  node("01 Sparks/Unfiled idea.md", "note"),
  node("01 Sparks/Life Area - Health.md", "area", { "area-role": "life-area", "area-subjects": ["[[HEALTH]]", "[[JIUJITSU|BJJ]]"], "area-rating": "rate-health", "area-order": 1 }),
  node("01 Sparks/Life Area - Leisure.md", "area", { "area-role": "life-area", "area-subjects": ["[[JIUJITSU]]"], "area-order": 6 }),
  node("01 Sparks/Life Area - Career.md", "area", { "area-role": "life-area", "area-subjects": "[[WORK]]", "area-order": 3 }),
  node("2027-W01.md", "weekly", { "rate-health": 6 }),
  node("2027-W02.md", "weekly", { "rate-health": 8 }),
];
const g = { nodes: new Map(nodes.map(n => [n.file.path, n])), children: new Map(), tasks: [], logs: [] };
for (const n of nodes) for (const u of n.up) { if (!g.children.has(u)) g.children.set(u, new Set()); g.children.get(u).add(n.file.path); }
const by = p => g.nodes.get(p);
g.tasks.push({ file: by("01 Sparks/Comp prep.md").file, line: 3, text: "Book mat time", kind: "task", due: "2027-01-10", links: [], tags: ["#task"] });
g.logs.push({ file: { path: "01 Sparks/10-01-2027.md" }, date: "2027-01-10", time: "19:30", text: "", kind: "log", links: ["03 Subjects/JIUJITSU.md"], tags: [] });
const meta = n => fm.get(n) ?? {};

assert.equal(isLifeArea({ "area-role": "Life Area" }), true);
assert.equal(isLifeArea({ type: "area" }), false, "a Subject page is not a life area");
assert.deepEqual(lifeAreas(g, meta).map(n => n.file.basename), ["Life Area - Health", "Life Area - Career", "Life Area - Leisure"]);

const health = lifeArea(g, meta, by("01 Sparks/Life Area - Health.md"));
assert.deepEqual(health.roots.map(n => n.file.path), ["03 Subjects/HEALTH.md", "03 Subjects/JIUJITSU.md"], "aliases resolve to the Subject, and a name in another case does not win");
assert.deepEqual(health.projects.map(n => n.file.basename), ["Comp prep"], "done projects stay out");
assert.deepEqual(health.notes.map(n => n.file.basename), ["Guard drill"]);
assert.equal(health.tasks.length, 1);
assert.equal(health.tasks[0].text, "Book mat time", "the task keeps its identity");
assert.equal(health.logs.length, 1, "a log linked to a mapped Subject shows");

const leisure = lifeArea(g, meta, by("01 Sparks/Life Area - Leisure.md"));
assert.ok(leisure.notes.some(n => n.file.basename === "Guard drill"), "one note can belong to two areas");
const career = lifeArea(g, meta, by("01 Sparks/Life Area - Career.md"));
assert.deepEqual(career.projects.map(n => n.file.basename), ["Client deck"], "a single link value works");
for (const a of [health, leisure, career]) assert.ok(!a.scope.has("01 Sparks/Unfiled idea.md"), "unfiled notes are not guessed into an area");

assert.deepEqual(recentRating(g, meta, by("01 Sparks/Life Area - Health.md")), { mean: 7, count: 2 });
assert.equal(recentRating(g, meta, by("01 Sparks/Life Area - Leisure.md")), null);
assert.deepEqual(health.strays, [], "a Subject link raises no warning");
// Obsidian opens a same-named note in the area's own folder first, as it did with PEOPLE.
const stray = node("01 Sparks/Health.md", "note");
g.nodes.set(stray.file.path, stray);
const near = (name, from) => name.toLowerCase() === "health" ? "01 Sparks/Health.md" : name.endsWith(".md") ? name : `${name}.md`;
const mis = lifeArea(g, meta, by("01 Sparks/Life Area - Health.md"), near);
assert.deepEqual(mis.strays.map(s => [s.node.file.path, s.subject.file.path]), [["01 Sparks/Health.md", "03 Subjects/HEALTH.md"]], "a link that opens a plain note instead of the Subject is flagged");
g.nodes.delete(stray.file.path);

assert.equal(areaColor({ "area-color": "Blue" }), "blue");
assert.equal(areaColor({ "area-color": "teal", "area-order": 2 }), "yellow", "an unknown colour falls back to the order");
assert.equal(areaColor({}), "red");
console.log("areas: all checks passed");
