import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { designRules } from "../src/design.js";
import { vueRules } from "../src/index.js";
import { createVueLinter, lintVueFiles } from "../src/vueLinter.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "oxlint-vue-rules-")));
after(() => rmSync(root, { recursive: true, force: true }));

function write(file, text) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const sourceUrl = (file) => new URL(`../src/${file}`, import.meta.url).href;
const source = (file) => fileURLToPath(sourceUrl(file));
write("system/components/Card.vue", "<template>\n  <div />\n</template>\n");
write("oxlint.config.ts", `import { lintConfig, vueRules } from ${JSON.stringify(sourceUrl("index.js"))};

export const vue = vueRules();

export default lintConfig({ tests: true });
`);

const components = join(root, "system/components");
const shared = createVueLinter(vueRules(), root);
const design = createVueLinter(vueRules(designRules({ components })), root);
const found = (linter, file, code) => linter.lintText(code, file).map(({ line, ruleId }) => `${line} ${ruleId}`);

const screen = (template, script = "const a = 1;") =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

/** Without what tells oxlint that an AI agent runs it, so the tests see what a person sees. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE|AI_AGENT)/.test(name)));

function runIn(folder, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [source("cli.js"), ...args], { cwd: join(root, folder), encoding: "utf8", env });
  return { status, output: stdout + stderr };
}

const run = (...args) => runIn(".", ...args);

describe("vueRules", () => {
  it("accepts a component in the shared style", () => {
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p>{{ a }}</p>")), []);
  });

  it("checks the template's layout and names", () => {
    const code = screen("  <section class=\"p\" id=\"x\">\n      <p>{{ a }}</p>\n    <Card my-attr=\"1\"></Card>\n  </section>");
    assert.deepEqual(found(shared, "app/A.vue", code), [
      "6 vue/max-attributes-per-line",
      "7 vue/html-indent",
      "8 vue/attribute-hyphenation",
      "8 vue/html-self-closing",
    ]);
  });

  it("checks a file without a script", () => {
    assert.deepEqual(found(shared, "app/A.vue", "<template>\n  <p></p>\n</template>\n"), ["2 vue/html-self-closing"]);
  });

  it("reads TypeScript in the script and in the template", () => {
    const script = "type Item = { id: number; tags?: string[] };\nconst items = [{ id: 1 }] satisfies Item[];\n" +
      "const pick = <T,>(list: T[], at = 0): T | undefined => list[at];\nconst text = `a${items.length}b`;";
    const template = "  <p :title=\"(pick(items) as Item).tags?.[0] ?? text\">\n    {{ items!.length }}\n  </p>";
    assert.deepEqual(found(shared, "app/A.vue", screen(template, script)), []);
  });

  it("reports a variable at the top that neither the script nor the template uses", () => {
    const script = "import Card from \"./Card.vue\";\nimport type { Item } from \"./item\";\nimport { gone } from \"./gone\";\n" +
      "const props = defineProps<{ item: Item }>();\nconst label = \"x\";\nconst title = \"t\";\nconst vFocus = {};\nconst unused = 2;\nconst _kept = 3;";
    const template = "  <Card\n    v-focus\n    :title\n    @click=\"() => props.item\"\n  >\n    {{ label }}\n  </Card>";
    assert.deepEqual(found(shared, "app/A.vue", screen(template, script)), ["4 script/no-unused-vars", "9 script/no-unused-vars", "10 script/no-unused-vars"]);
  });

  it("reports unused variables inside functions", () => {
    const script = "function f(first: number, second: number, _kept: string) {\n  const inner = 1;\n  return first;\n}\n" +
      "const again = () => again();\nconst call = (done: (result: string) => void) => done(\"x\");\nlet count = 0;\ncount = count + 1;";
    const names = shared.lintText(screen("  <p>{{ f(1, 2, \"\") }}{{ call }}</p>", script), "app/A.vue")
      .filter(({ ruleId }) => ruleId === "script/no-unused-vars").map(({ line, message }) => `${line} ${message.split("'")[1]}`);
    assert.deepEqual(names, ["2 second", "3 inner", "6 again", "9 count"]);
  });

  it("wants const for a variable nobody writes to", () => {
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p>{{ a }}</p>", "let a = 1;")), ["2 prefer-const"]);
  });

  [
    ["a handler", "  <p @click=\"a = 2\">{{ a }}</p>"],
    ["an increment", "  <p @click=\"a++\">{{ a }}</p>"],
    ["a function", "  <p :ref=\"(el) => { a = el; }\">{{ a }}</p>"],
    ["v-model", "  <input v-model=\"a\">"],
    ["v-model with a type", "  <input v-model=\"(a as string)\">"],
  ].forEach(([name, template]) => it(`leaves let alone when the template writes to the variable in ${name}`, () => {
    const code = screen(template, "let a: unknown = null;");
    assert.ok(!found(shared, "app/A.vue", code).includes("2 prefer-const"));
    assert.ok(shared.fixText(code, "app/A.vue").includes("let a: unknown"));
  }));

  it("fixes no half of a declaration the template writes to", () => {
    const code = screen("  <p @click=\"a = 2\">{{ a }}{{ b }}</p>", "let { a, b } = c();\nfunction c() {\n  return { a: 1, b: 2 };\n}");
    assert.ok(shared.fixText(code, "app/A.vue").includes("let { a, b }"));
  });

  [
    ["a v-for variable of the same name", "  <p\n    v-for=\"a in b\"\n    :key=\"a\"\n    @click=\"a = 2\"\n  />"],
    ["a field of what it holds", "  <input v-model=\"a.name\">"],
  ].forEach(([name, template]) => it(`still wants const when the template writes only to ${name}`, () => {
    assert.ok(found(shared, "app/A.vue", screen(template, "let a = { name: 1 };\nconst b = [1];\nconst d = a;\nprovide(\"d\", d);")).includes("2 prefer-const"));
  }));

  [
    ["reports a v-for without a key", "  <p v-for=\"i in a\">{{ i }}</p>", "vue/require-v-for-key"],
    ["reports v-else without v-if", "  <p v-else>{{ a }}</p>", "vue/valid-v-else"],
    ["reports an attribute written twice", "  <p\n    class=\"a\"\n    class=\"b\"\n  >{{ a }}</p>", "vue/no-duplicate-attributes"],
    ["reports a v-for variable nobody uses", "  <p\n    v-for=\"(i, at) in a\"\n    :key=\"i\"\n  />", "vue/no-unused-vars"],
    ["reports v-if and v-for on one element", "  <p\n    v-for=\"i in a\"\n    v-if=\"i\"\n    :key=\"i\"\n  />", "vue/no-use-v-if-with-v-for"],
  ].forEach(([name, template, rule]) => it(name, () => {
    assert.ok(shared.lintText(screen(template), "app/A.vue").some(({ ruleId }) => ruleId === rule));
  }));

  it("reads a variable that also appears in a type", () => {
    const script = "import { ref } from \"vue\";\nconst mode = ref<\"a\" | \"b\">(\"a\");\nconst other = ref<typeof mode.value>(\"b\");\n" +
      "type Mode = typeof mode;\nconst pick = (value: Mode): Mode[\"value\"] => value.value;";
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p>{{ pick(other) }}</p>", script)), []);
  });

  it("reads a template variable named like a reserved word", () => {
    const code = screen("  <p\n    v-for=\"package in a\"\n    :key=\"package\"\n    :title=\"package\"\n  />");
    assert.deepEqual(found(shared, "app/A.vue", code), []);
  });

  it("reports code that cannot be read", () => {
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p>{{ 1 + }}</p>\n  {{ a }}")), ["6 vue/no-parsing-error"]);
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p />", "const = 1;")), ["2 null"]);
  });

  it("names a rule that fails and does not stop", () => {
    const create = () => ({
      Program() {
        throw new Error("boom");
      },
    });
    const failing = { meta: { version: "1" }, rules: { fails: { create } } };
    const linter = createVueLinter([{ files: ["**/*.vue"], plugins: { own: failing }, rules: { "own/fails": "error" } }], root);
    const [problem] = linter.lintText(screen("  <p />"), "app/A.vue");
    assert.equal(problem.ruleId, "own/fails");
    assert.match(problem.message, /boom/);
  });

  it("reports a prop the component changes", () => {
    const script = "const props = defineProps<{ open: boolean }>();";
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p @click=\"props.open = false\" />", script)), ["6 vue/no-mutating-props"]);
  });

  it("allows a one-word component name", () => {
    assert.deepEqual(found(shared, "app/components/Card.vue", screen("  <p>{{ a }}</p>")), []);
  });

  it("fixes what the rules can fix", () => {
    const code = screen("  <section class=\"p\" id=\"x\">\n      <p></p>\n    {{ a }}\n  </section>");
    assert.equal(shared.fixText(code, "app/A.vue"),
      screen("  <section\n    class=\"p\"\n    id=\"x\">\n    <p />\n    {{ a }}\n  </section>"));
  });
});

describe("designRules", () => {
  const path = "designs/area/feature/01/a.vue";

  it("accepts a screen built from the system", () => {
    assert.deepEqual(found(design, path, screen("  <Card class=\"p-6 text-muted\">{{ a }}</Card>")), []);
  });

  it("keeps a screen to the theme and the system's components", () => {
    const code = screen("  <div class=\"bg-red-500 shadow-lg\">\n    <button />\n    <UButton />\n    {{ a }}\n  </div>");
    assert.deepEqual(found(design, path, code), [
      "6 design-system/theme-classes",
      "6 design-system/theme-classes",
      "7 vue/no-restricted-html-elements",
      "8 vue/no-undef-components",
      "8 vue/no-restricted-syntax",
    ]);
  });

  it("does not let a screen switch the rules off", () => {
    const code = screen("  <!-- eslint-disable-next-line vue/no-restricted-html-elements -->\n  <button>{{ a }}</button>");
    assert.ok(found(design, path, code).includes("7 vue/no-restricted-html-elements"));
  });

  it("allows a project's own depth classes in components only", () => {
    const own = createVueLinter(vueRules(designRules({ components, allowedInComponents: "shadow-own-[\\w-]+" })), root);
    const code = screen("  <div class=\"shadow-own-menu\">{{ a }}</div>");
    assert.deepEqual(found(own, "system/components/Menu.vue", code), []);
    assert.deepEqual(found(own, path, code), ["6 design-system/theme-classes"]);
  });

  it("allows a project's own theme variables in SVG", () => {
    const code = screen("  <svg>\n    <path fill=\"var(--color-own-a)\" />\n    {{ a }}\n  </svg>");
    const file = "system/components/Logo.vue";
    assert.deepEqual(found(design, file, code), ["7 vue/no-restricted-static-attribute"]);
    const own = createVueLinter(vueRules(designRules({ components, svgTokens: ["--ui-", "--color-own-"] })), root);
    assert.deepEqual(found(own, file, code), []);
  });
});

describe("the cache", () => {
  it("checks a clean file again when its content or the rules change", async () => {
    const file = join(root, "designs/cache/a.vue");
    const cacheFile = join(root, "cache.json");
    const lint = async (rules) => (await lintVueFiles([file], rules, { cwd: root, cacheFile })).flatMap(({ problems }) => problems.map(({ ruleId }) => ruleId));
    write("designs/cache/a.vue", screen("  <button>{{ a }}</button>"));
    assert.deepEqual(await lint(vueRules()), []);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(cacheFile, "utf8")).clean), ["designs/cache/a.vue"]);
    assert.deepEqual(await lint(vueRules(designRules({ components }))), ["vue/no-restricted-html-elements"]);
    write("designs/cache/a.vue", screen("  <p >{{ a }}</p>"));
    assert.deepEqual(await lint(vueRules()), []);
    write("designs/cache/a.vue", screen("  <p></p>\n  {{ a }}"));
    assert.deepEqual(await lint(vueRules()), ["vue/html-self-closing"]);
  });
});

describe("the cache and a project's own rules", () => {
  it("does not remember results of a rule without a version", async () => {
    const file = join(root, "designs/own/a.vue");
    const cacheFile = join(root, "own-cache.json");
    write("designs/own/a.vue", screen("  <p>{{ a }}</p>"));
    const own = (create) => vueRules([{ files: ["**/*.vue"], plugins: { own: { rules: { rule: { create } } } }, rules: { "own/rule": "error" } }]);
    const lint = async (create) => (await lintVueFiles([file], own(create), { cwd: root, cacheFile })).length;
    assert.equal(await lint(() => ({})), 0);
    assert.equal(await lint((context) => ({ Program: (node) => context.report({ node, message: "changed" }) })), 1);
  });
});

describe("vue-lint", () => {
  it("passes a clean project", () => {
    write("app/Good.vue", screen("  <p>{{ a }}</p>"));
    write("app/good.ts", "export const a: string = \"x\";\n");
    assert.deepEqual(run("app"), { status: 0, output: "" });
  });

  it("reports scripts and templates together", () => {
    write("bad/bad.ts", "var a = 'x';\nexport const b = a == 'x';\nexport const c = process.client;\n");
    write("bad/bad.test.ts", "expect(1).toBe(true);\n");
    write("bad/Bad.vue", screen("  <p></p>\n  {{ a }}", "const a = 'x';"));
    const { status, output } = run("bad");
    assert.equal(status, 1);
    ["no-var", "quotes", "eqeqeq", "prefer-import-meta", "assertions", "vue/html-self-closing"].forEach((rule) => assert.ok(output.includes(rule), rule));
  });

  it("allows let in the head of a for loop", () => {
    write("loop/a.ts", "export function days(from: Date, to: Date) {\n  const out = [];\n  for (let d = from; d <= to; d.setDate(d.getDate() + 1)) {\n    out.push(d);\n  }\n  return out;\n}\n");
    assert.deepEqual(run("loop"), { status: 0, output: "" });
    write("loop/b.ts", "let a = 1;\nexport const b = a;\n");
    assert.ok(run("loop/b.ts").output.includes("prefer-const"));
  });

  it("shows its help and version, and names an option it does not know", () => {
    const help = run("--help");
    assert.equal(help.status, 0);
    assert.ok(help.output.includes("--no-cache"));
    const { version } = JSON.parse(readFileSync(source("../package.json"), "utf8"));
    assert.deepEqual(run("--version"), { status: 0, output: `${version}\n` });
    const unknown = run("--nope");
    assert.equal(unknown.status, 2);
    assert.ok(unknown.output.startsWith("vue-lint: Unknown option '--nope'"));
  });

  it("stops on code that is always wrong and on unused variables, and allows return await", () => {
    write("wrong/a.ts", "export const a = { b: 1, b: 2 };\nexport const c = (x: number) => x > 5 && x < 2;\nconst d = 1;\n");
    write("wrong/A.vue", screen("  <p />", "const e = 1;"));
    const { status, output } = run("wrong");
    assert.equal(status, 1);
    ["no-dupe-keys", "const-comparisons", "error eslint(no-unused-vars)", "error 'e' is defined but never used"].forEach((text) => assert.ok(output.includes(text), text));

    write("awaited/a.ts", "export async function a() {\n  try {\n    return await fetch(\"/\");\n  } catch {\n    return null;\n  }\n}\n");
    assert.deepEqual(run("awaited"), { status: 0, output: "" });
  });

  it("fixes scripts and templates", () => {
    write("fix/a.ts", "export const a = 'x'\n");
    write("fix/A.vue", screen("  <p></p>\n  {{ a }}", "const a = 'x'"));
    assert.equal(run("--fix", "fix").status, 0);
    assert.equal(readFileSync(join(root, "fix/a.ts"), "utf8"), "export const a = \"x\";\n");
    assert.equal(readFileSync(join(root, "fix/A.vue"), "utf8"), screen("  <p />\n  {{ a }}", "const a = \"x\";"));
  });

  it("leaves the code style and the assertion style alone when a project does not want them", () => {
    const config = (options, vue) => `import { lintConfig, vueRules } from ${JSON.stringify(sourceUrl("index.js"))};\nexport const vue = vueRules(${vue});\nexport default lintConfig(${options});\n`;
    const lintIn = (folder) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [source("cli.js")], { cwd: join(root, folder), encoding: "utf8", env });
      return { status, output: stdout + stderr };
    };
    for (const [folder, text] of [["plain", config("{ style: false }", "[], { style: false }")], ["default", config("", "")]]) {
      write(`${folder}/oxlint.config.ts`, text);
      write(`${folder}/a.test.ts`, "expect(1).toBe(true);\n");
    }
    assert.deepEqual(lintIn("default"), { status: 0, output: "" });

    write("plain/a.ts", "export const a = { b: 'x' }\nexport function c() {\n    return a\n}\n");
    write("plain/A.vue", "<script setup>\nconst a = 'x'\n</script>\n<template>\n    <my-card :foo-bar=\"a\" id=\"b\"></my-card>\n</template>");
    assert.deepEqual(lintIn("plain"), { status: 0, output: "" });

    write("plain/b.ts", "var a = 1;\nexport const b = a == 2;\n");
    write("plain/B.vue", "<template>\n  <p v-for=\"i in 3\">{{ i }}</p>\n</template>\n");
    const { status, output } = lintIn("plain");
    assert.equal(status, 1);
    ["no-var", "eqeqeq", "vue/require-v-for-key"].forEach((rule) => assert.ok(output.includes(rule), rule));
    assert.ok(!/stylistic/.test(output));
  });

  it("finds the same in many files, checked in parallel", () => {
    Array.from({ length: 130 }, (_item, index) => write(`many/F${index}.vue`, screen(index % 10 ? "  <p>{{ a }}</p>" : "  <p></p>{{ a }}")));
    const { status, output } = run("many");
    assert.equal(status, 1);
    assert.equal(output.match(/vue\/html-self-closing/g).length, 13);
  });

  it("reports a computed value that is not always returned", () => {
    write("bad/Computed.vue", screen("  <p>{{ b }}</p>", "const b = computed(() => {\n  if (Math.random() > 1) {\n    return 1;\n  }\n});"));
    assert.ok(run("bad/Computed.vue").output.includes("return-in-computed-property"));
  });

  it("leaves installed packages alone", () => {
    write("whole/node_modules/x/a.ts", "var a = 'x'\n");
    write("whole/node_modules/x/A.vue", "<template><p></p></template>");
    write("whole/a.ts", "export const a = 1;\n");
    assert.deepEqual(run("--fix", "whole"), { status: 0, output: "" });
    assert.equal(readFileSync(join(root, "whole/node_modules/x/a.ts"), "utf8"), "var a = 'x'\n");
  });

  it("checks a project without Vue, with its config in oxlint.config.mjs", () => {
    write("scripts-only/oxlint.config.mjs", `import { lintConfig } from ${JSON.stringify(sourceUrl("index.js"))};\n\nexport default lintConfig();\n`);
    write("scripts-only/a.js", "export const a = 1;\n");
    const lint = () => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [source("cli.js")], { cwd: join(root, "scripts-only"), encoding: "utf8", env });
      return { status, output: stdout + stderr };
    };
    assert.deepEqual(lint(), { status: 0, output: "" });
    write("scripts-only/b.js", "export const b = a == 1;\n");
    const { status, output } = lint();
    assert.equal(status, 1);
    assert.ok(output.includes("eqeqeq"));
  });

  // With fewer cores the files are checked without workers.
  it("stops when a worker ends without a result", { skip: availableParallelism() < 3 }, () => {
    write("stopped/oxlint.config.mjs", `import { isMainThread } from "node:worker_threads";\nimport { lintConfig, vueRules } from ${JSON.stringify(sourceUrl("index.js"))};\n\nif (!isMainThread) {\n  process.exit(3);\n}\nexport const vue = vueRules();\nexport default lintConfig();\n`);
    Array.from({ length: 90 }, (_item, index) => write(`stopped/F${index}.vue`, screen("  <p>{{ a }}</p>")));
    const { status, stderr } = spawnSync(process.execPath, [source("cli.js"), "--no-cache"], { cwd: join(root, "stopped"), encoding: "utf8", env, timeout: 20_000 });
    assert.equal(status, 1);
    assert.ok(stderr.includes("A worker stopped without a result, with code 3."));
  });

  it("reports code it cannot read in a .vue file once", () => {
    write("unreadable/A.vue", screen("  <p>{{ a }}</p>", "const a = ;"));
    const { status, output } = run("unreadable");
    assert.equal(status, 1);
    assert.equal(output, "unreadable/A.vue:2:11: error: Unexpected token\n");
  });

  it("names a mistake in the config in one line", () => {
    const lintIn = (folder, config) => {
      write(`${folder}/oxlint.config.mjs`, config);
      write(`${folder}/A.vue`, screen("  <p>{{ a }}</p>"));
      const { status, stdout, stderr } = spawnSync(process.execPath, [source("cli.js")], { cwd: join(root, folder), encoding: "utf8", env });
      return { status, output: stdout + stderr };
    };
    const imports = `import { lintConfig, vueRules } from ${JSON.stringify(sourceUrl("index.js"))};\n`;
    assert.deepEqual(lintIn("misspelled", `${imports}export const vue = vueRules([{ files: ["**/*.vue"], rules: { "vue/nope": "error" } }]);\nexport default lintConfig();\n`), {
      status: 2, output: "vue-lint: Unknown rule: vue/nope in oxlint.config.mjs\n",
    });
    const broken = lintIn("broken-config", "export default {");
    assert.equal(broken.status, 2);
    assert.match(broken.output, /^vue-lint: oxlint\.config\.mjs cannot be read: .+\n$/);
  });

  it("names a config without a default export", () => {
    write("no-default/oxlint.config.mjs", "export const vue = [];\n");
    write("no-default/A.vue", screen("  <p>{{ a }}</p>"));
    const { status, output } = runIn("no-default");
    assert.equal(status, 2);
    assert.match(output, /^vue-lint: oxlint\.config\.mjs has no default export\. .+\n$/);
  });

  it("keeps the byte order mark when it fixes", () => {
    write("bom/A.vue", `\uFEFF${screen("  <p></p>\n  {{ a }}", "const a = 'x';")}`);
    assert.equal(run("--fix", "bom").status, 0);
    assert.equal(readFileSync(join(root, "bom/A.vue"), "utf8"), `\uFEFF${screen("  <p />\n  {{ a }}", "const a = \"x\";")}`);
  });

  it("takes a file named like an option for a file", () => {
    write("option/oxlint.config.mjs", `export { default } from ${JSON.stringify(new URL("oxlint.config.ts", `${pathToFileURL(root)}/`).href)};\n`);
    write("option/--fix", "");
    write("option/a.ts", "export const a = 'x';\n");
    runIn("option", "--", "--fix");
    assert.equal(readFileSync(join(root, "option/a.ts"), "utf8"), "export const a = 'x';\n");
  });

  // Windows lets only an administrator make symbolic links.
  [false, true].forEach((git) => it(`does not fix through symbolic links${git ? ", in a git repository" : ""}`, { skip: process.platform === "win32" }, () => {
    const folder = git ? "links-git" : "links";
    const script = "export const a = 'x';\n";
    const component = screen("  <p></p>\n  {{ a }}", "const a = 'x';");
    write(`${folder}-target/a.ts`, script);
    write(`${folder}-target/A.vue`, component);
    write(`${folder}-target/deep/b.ts`, script);
    write(`${folder}/oxlint.config.mjs`, `import { lintConfig } from ${JSON.stringify(sourceUrl("index.js"))};\n\nexport default lintConfig();\n`);
    write(`${folder}/[id]/own.ts`, script);
    [["a.ts", "[id]/a.ts"], ["A.vue", "A.vue"], ["deep", "deep"]].forEach(([to, from]) => symlinkSync(join(root, `${folder}-target`, to), join(root, folder, from)));
    if (git) {
      assert.equal(spawnSync("git", ["init", "-q"], { cwd: join(root, folder) }).status, 0);
    }
    for (const paths of [[], ["A.vue", "[id]/a.ts"], ["A.vue", "deep", "deep/b.ts"]]) {
      const { status, output } = runIn(folder, "--fix", ...paths);
      assert.equal(status, 1);
      assert.ok(output.includes("A.vue:6:6: error"), output);
      assert.equal(readFileSync(join(root, `${folder}-target/a.ts`), "utf8"), script);
      assert.equal(readFileSync(join(root, `${folder}-target/A.vue`), "utf8"), component);
      assert.equal(readFileSync(join(root, `${folder}-target/deep/b.ts`), "utf8"), script);
    }
    assert.equal(readFileSync(join(root, folder, "[id]/own.ts"), "utf8"), "export const a = \"x\";\n");
  }));

  it("does not fix through a link in another repository inside the project or in a folder outside it", { skip: process.platform === "win32" }, () => {
    const script = "export const a = 'x';\n";
    write("nested-target/a.ts", script);
    write("nested-target/A.vue", screen("  <p></p>\n  {{ a }}"));
    write("nested/oxlint.config.mjs", `import { lintConfig } from ${JSON.stringify(sourceUrl("index.js"))};\n\nexport default lintConfig();\n`);
    write("nested/inner/own.ts", script);
    write("beside/own.ts", script);
    ["nested", "nested/inner"].forEach((folder) => assert.equal(spawnSync("git", ["init", "-q"], { cwd: join(root, folder) }).status, 0));
    symlinkSync(join(root, "nested-target/a.ts"), join(root, "nested/inner/a.ts"));
    symlinkSync(join(root, "nested-target"), join(root, "beside/linked"));

    assert.equal(runIn("nested", "--fix").status, 1);
    assert.equal(readFileSync(join(root, "nested/inner/own.ts"), "utf8"), "export const a = \"x\";\n");
    for (const path of ["beside", "beside/linked"]) {
      const { status, output } = runIn("nested", "--fix", join(root, path));
      assert.equal(status, 2);
      assert.match(output, /^vue-lint: --fix does not write through symbolic links, .+\n$/);
    }
    assert.equal(readFileSync(join(root, "beside/own.ts"), "utf8"), script);
    assert.equal(readFileSync(join(root, "nested-target/a.ts"), "utf8"), script);
    assert.equal(readFileSync(join(root, "nested-target/A.vue"), "utf8"), screen("  <p></p>\n  {{ a }}"));
  });

  it("writes the same for a person, in CI and for an AI agent", () => {
    write("same/a.ts", "var a = 'x';\n");
    write("same/A.vue", screen("  <p>{{ a }}</p>", "const a = ;"));
    const outputs = [{}, { CI: "true", GITHUB_ACTIONS: "true" }, { CLAUDECODE: "1", AI_AGENT: "1" }].map((more) =>
      spawnSync(process.execPath, [source("cli.js"), "same"], { cwd: root, encoding: "utf8", env: { ...env, ...more } }).stdout.split("\n").sort());
    assert.equal(outputs[0].filter((line) => line.includes("Unexpected token")).length, 1);
    assert.deepEqual(outputs[1], outputs[0]);
    assert.deepEqual(outputs[2], outputs[0]);
  });

  it("shows codes that control the terminal as text", () => {
    write("codes/A.vue", "<template>\n  <p \u001B]0;x\u0007a=\"1\" />\n</template>\n");
    write("codes/a.ts", "export const a = { \"\u001B]0;x\u0007\": 1, \"\u001B]0;x\u0007\": 2 };\n");
    const { output } = run("codes");
    assert.ok(output.includes("\\x1b]0;x\\x07"));
    assert.ok(output.includes("no-dupe-keys"));
    assert.doesNotMatch(output, /[^\P{Cc}\n]/u);
  });

  it("names a rule that fails while it fixes", () => {
    write("fails/oxlint.config.mjs", `import { lintConfig, vueRules } from ${JSON.stringify(sourceUrl("index.js"))};

const create = () => {
  throw new Error("boom");
};
export const vue = vueRules([{ files: ["**/*.vue"], plugins: { own: { rules: { fails: { create } } } }, rules: { "own/fails": "error" } }]);
export default lintConfig();
`);
    write("fails/A.vue", screen("  <p>{{ a }}</p>"));
    assert.deepEqual(runIn("fails", "--fix"), { status: 1, output: "A.vue:1:1: error The rule itself failed: boom (own/fails)\n\n1 problem in .vue files.\n" });
  });

  it("ends quietly when nobody reads its output any more", { skip: process.platform === "win32" }, () => {
    write("pipe/a.ts", "var a = 'x';\n");
    const { stderr } = spawnSync("sh", ["-c", "\"$0\" \"$1\" pipe | true", process.execPath, source("cli.js")], { cwd: root, encoding: "utf8", env });
    assert.equal(stderr, "");
  });

  it("fails loudly for a path that does not exist", () => {
    assert.equal(run("nowhere").status, 2);
  });
});
