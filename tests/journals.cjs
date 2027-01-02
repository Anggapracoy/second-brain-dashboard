const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const moment = require("moment");

const bundle = esbuild.buildSync({
  stdin: { contents: 'export { journalPeriod, periodFile, createJournalPeriod, dailyRollup } from "./src/vault"; export { openPeriodNote } from "./src/create"', resolveDir: process.cwd() },
  external: ["obsidian"], bundle: true, format: "cjs", write: false,
});
const mod = {};
class TFolder {}
const obsidian = new Proxy({ TFolder, moment, normalizePath: (path) => path }, { get: (o, key) => o[key] ?? class {} });
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => obsidian);
const { journalPeriod, periodFile, createJournalPeriod, openPeriodNote, dailyRollup } = mod.exports;

async function run() {
  const daily = { path: "01 Sparks/02-01-2027.md", basename: "02-01-2027" };
  const weekly = { path: "01 Sparks/2027-W1.md", basename: "2027-W1" };
  const calls = [];
  const files = new Map([[daily.path, daily], [weekly.path, weekly]]);
  const api = {
    listJournals: async ({ writeType }) => ["day", "week"].includes(writeType) ? [{ name: writeType }] : [],
    notesFor: async ({ writeType }, date) => {
      calls.push(["read", writeType, date]);
      return [{ file: writeType === "day" ? daily : weekly, path: writeType === "day" ? daily.path : weekly.path }];
    },
    ensureNote: async ({ writeType }, date) => {
      calls.push(["create", writeType, date]);
      return { note: { file: writeType === "day" ? daily : weekly }, created: false };
    },
  };
  const app = {
    plugins: { plugins: { journals: { api } } },
    internalPlugins: { getPluginById: () => ({ instance: { options: { folder: "01 Sparks", format: "DD-MM-YYYY" } } }) },
    vault: {
      getFileByPath: (path) => files.get(path) ?? null,
      cachedRead: async () => "---\nsummary: Test\n---\n## Plan\nWrite notes\n",
      create: () => { throw new Error("DIVERDECK must not create a parallel journal note"); },
    },
    metadataCache: { getFileCache: () => ({ frontmatter: { summary: "Test" }, embeds: [] }) },
  };
  const date = moment("2027-01-02", "YYYY-MM-DD");
  assert.equal((await journalPeriod(app, "week", date)).file, weekly);
  assert.equal(await periodFile(app, "week", date), weekly);
  assert.equal(await openPeriodNote(app, "week", date), weekly);
  assert.equal((await dailyRollup(app, date, "day", "summary"))[0].file, daily);
  assert.ok(calls.some((x) => x[1] === "week" && x[2] === "2027-01-02"));

  api.notesFor = async () => [{ file: null, path: "01 Sparks/2027-W1.md" }];
  assert.equal(await createJournalPeriod(app, "week", date), weekly);
  assert.equal(await openPeriodNote(app, "week", date), weekly);
  assert.ok(calls.some((x) => x[0] === "create" && x[1] === "week"));

  const absent = { ...app, plugins: { plugins: {} } };
  assert.equal(await periodFile(absent, "day", date), daily, "core Daily notes still works without Journals");
  assert.equal(await periodFile(absent, "week", date), null, "existing fallback format remains unchanged");

  // The vault currently uses Journals 2.1.10. Resolve its own path and let it create the note.
  files.delete(weekly.path);
  const legacy = {
    name: "Weekly Node", type: "week",
    get: (iso) => ({ journal: "Weekly Node", date: iso }),
    getNotePath: () => weekly.path,
    open: async () => { calls.push(["v2-create", "week"]); files.set(weekly.path, weekly); },
  };
  const v2 = { ...app, plugins: { plugins: { journals: { manifest: { version: "2.1.10" }, journals: [legacy] } } } };
  assert.equal(await periodFile(v2, "week", date), null);
  assert.equal(await openPeriodNote(v2, "week", date), weekly);
  assert.ok(calls.some((x) => x[0] === "v2-create"));
  assert.equal(await periodFile(v2, "week", date), weekly);
  console.log("journals: connected notes, creation and fallback passed");
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
