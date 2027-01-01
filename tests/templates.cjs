const assert = require("node:assert/strict");
const esbuild = require("esbuild");

const bundle = esbuild.buildSync({
  stdin: { contents: 'export { templateClassification, createFromTemplate } from "./src/create"; export { config } from "./src/config"', resolveDir: process.cwd() },
  external: ["obsidian"], bundle: true, format: "cjs", write: false,
});
const mod = {};
class TFolder {}
const obsidian = new Proxy({
  TFolder,
  moment: require("moment"),
  normalizePath: (path) => path,
}, { get: (o, key) => o[key] ?? class {} });
new Function("module", "require", bundle.outputFiles[0].text)(mod, () => obsidian);
const { templateClassification, createFromTemplate, config } = mod.exports;

const categories = ["Atomic", "Clippings", "Journal", "Projects", "Source", "Things"];
const subjects = ["BOOKS", "JIUJITSU", "MEETINGS", "MOVIES", "PEOPLE", "RECIPES", "WORK"];
const classify = (fm, name) => templateClassification(fm, name, categories, subjects);

assert.deepEqual(classify({
  Category: "[[Clippings]]", Subjects: ["[[MOVIES]]"],
}, "Movie Template"), { category: "Clippings", subjects: ["MOVIES"] });
assert.deepEqual(classify({ categories: ["[[Movies Map]]"] }, "Movie Template"),
  { category: "", subjects: ["MOVIES"] }, "a legacy Movies Map must not become a Category or Subject");
assert.deepEqual(classify({ categories: ["[[BOOKS]]"] }, "Book Template"),
  { category: "", subjects: ["BOOKS"] }, "a legacy Subject is not a Category");
assert.deepEqual(classify({
  Category: "[[Source]]", Subjects: ["[[03 Subjects/PEOPLE|PEOPLE]]", "[[BOOKS]]"],
}, "Author Template"), { category: "Source", subjects: ["PEOPLE", "BOOKS"] });
assert.deepEqual(classify({ Category: "[[Projects]]", Subjects: [] }, "Project Template"),
  { category: "Projects", subjects: [] }, "projects may remain unassigned to Work or Personal");
assert.deepEqual(classify({ categories: ["[[Clippings]]"] }, "Clipping Template"),
  { category: "Clippings", subjects: [] });

async function testCreate() {
  config.schema = "super";
  const file = (folder, basename) => ({
    basename, path: folder + "/" + basename + ".md", parent: { path: folder },
  });
  const tpl = file("04 x/Templates", "Movie Template");
  const category = file("02 Categories", "Clippings");
  const subject = file("03 Subjects", "MOVIES");
  const made = file("01 Sparks", "New film");
  const existingFolder = new TFolder();
  let body = "";
  const fm = { categories: ["[[Movies Map]]"], cover: "" };
  const app = {
    vault: {
      getMarkdownFiles: () => [tpl, category, subject],
      getAbstractFileByPath: (path) => path === "01 Sparks" ? existingFolder : null,
      cachedRead: async () => '---\ncategories:\n  - "[[Movies Map]]"\n---\n',
      create: async (path, text) => {
        assert.equal(path, made.path);
        body = text;
        return made;
      },
    },
    plugins: { plugins: {} },
    metadataCache: {
      getFileCache: () => ({ frontmatter: { categories: ["[[Movies Map]]"] } }),
      fileToLinktext: (f) => f.path.replace(/\.md$/, ""),
    },
    fileManager: { processFrontMatter: async (f, mutate) => {
      assert.equal(f, made);
      mutate(fm);
    } },
  };
  await assert.rejects(() => createFromTemplate(app, tpl, "New film"),
    /Choose an existing Category/, "legacy metadata cannot create an unclassified note");
  assert.equal(body, "", "validation happens before a file is created");
  await createFromTemplate(app, tpl, "New film", { category: "Clippings", subjects: ["MOVIES"] });
  assert.equal(fm.Category, "[[02 Categories/Clippings]]");
  assert.deepEqual(fm.Subjects, ["[[03 Subjects/MOVIES]]"]);
  assert.equal(fm.type, "source");
  assert.equal(fm.categories, undefined);
  assert.ok(!body.includes("New film.md"));
  console.log("templates: creation checks passed");
}
testCreate().catch((e) => { console.error(e); process.exitCode = 1; });
