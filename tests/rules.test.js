import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { designRules } from "../src/design.js";
import { vueRules } from "../src/index.js";
import { createVueLinter, lintVueFiles } from "../src/vueLinter.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "vue-lint-rules-")));
after(() => rmSync(root, { recursive: true, force: true }));

function write(file, text) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const source = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
write("system/components/Card.vue", "<template>\n  <div />\n</template>\n");
write("oxlint.config.ts", `import { lintConfig, vueRules } from ${JSON.stringify(source("index.js"))};

export const vue = vueRules();

export default lintConfig();
`);

const components = join(root, "system/components");
const shared = createVueLinter(vueRules(), root);
const design = createVueLinter(vueRules(designRules({ components })), root);
const found = (linter, file, code) => linter.lintText(code, file).map(({ line, ruleId }) => `${line} ${ruleId}`);

const screen = (template, script = "const a = 1;") =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [source("cli.js"), ...args], { cwd: root, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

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

  it("wants const unless the template writes to the variable", () => {
    assert.deepEqual(found(shared, "app/A.vue", screen("  <p>{{ a }}</p>", "let a = 1;")), ["2 prefer-const"]);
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
  it("checks a clean file again when its content or the rules change", () => {
    const file = join(root, "designs/cache/a.vue");
    const cacheFile = join(root, "cache.json");
    const lint = (rules) => lintVueFiles([file], rules, { cwd: root, cacheFile }).flatMap(({ problems }) => problems.map(({ ruleId }) => ruleId));
    write("designs/cache/a.vue", screen("  <button>{{ a }}</button>"));
    assert.deepEqual(lint(vueRules()), []);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(cacheFile, "utf8")).clean), ["designs/cache/a.vue"]);
    assert.deepEqual(lint(vueRules(designRules({ components }))), ["vue/no-restricted-html-elements"]);
    write("designs/cache/a.vue", screen("  <p >{{ a }}</p>"));
    assert.deepEqual(lint(vueRules()), []);
    write("designs/cache/a.vue", screen("  <p></p>\n  {{ a }}"));
    assert.deepEqual(lint(vueRules()), ["vue/html-self-closing"]);
  });
});

describe("the cache and a project's own rules", () => {
  it("does not remember results of a rule without a version", () => {
    const file = join(root, "designs/own/a.vue");
    const cacheFile = join(root, "own-cache.json");
    write("designs/own/a.vue", screen("  <p>{{ a }}</p>"));
    const own = (create) => vueRules([{ files: ["**/*.vue"], plugins: { own: { rules: { rule: { create } } } }, rules: { "own/rule": "error" } }]);
    const lint = (create) => lintVueFiles([file], own(create), { cwd: root, cacheFile }).length;
    assert.equal(lint(() => ({})), 0);
    assert.equal(lint((context) => ({ Program: (node) => context.report({ node, message: "changed" }) })), 1);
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

  it("fixes scripts and templates", () => {
    write("fix/a.ts", "export const a = 'x'\n");
    write("fix/A.vue", screen("  <p></p>\n  {{ a }}", "const a = 'x'"));
    assert.equal(run("--fix", "fix").status, 0);
    assert.equal(readFileSync(join(root, "fix/a.ts"), "utf8"), "export const a = \"x\";\n");
    assert.equal(readFileSync(join(root, "fix/A.vue"), "utf8"), screen("  <p />\n  {{ a }}", "const a = \"x\";"));
  });

  it("fails loudly for a path that does not exist", () => {
    assert.equal(run("nowhere").status, 2);
  });
});
