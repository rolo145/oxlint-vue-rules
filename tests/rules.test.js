import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ESLint } from "eslint";
import { designRules } from "../src/design.js";
import { lintRules } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "vue-lint-rules-"));
mkdirSync(join(root, "system/components"), { recursive: true });
writeFileSync(join(root, "system/components/Card.vue"), "<template>\n  <div />\n</template>\n");
after(() => rmSync(root, { recursive: true, force: true }));

function linter(config) {
  return new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config });
}

async function found(eslint, filePath, code) {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result.messages.map((message) => `${message.line} ${message.ruleId}`);
}

const shared = linter(lintRules());
const components = join(root, "system/components");
const design = linter([...lintRules(), ...designRules({ components })]);

const screen = (template, script = "const a = 1;") =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

describe("lintRules", () => {
  it("accepts code in the shared style", async () => {
    assert.deepEqual(await found(shared, "app/A.vue", screen("  <p>{{ a }}</p>")), []);
    assert.deepEqual(await found(shared, "a.ts", "export const a: string = \"x\";\n"), []);
  });

  it("checks the template's layout and names", async () => {
    const code = screen("  <section class=\"p\" id=\"x\">\n      <p>{{ a }}</p>\n    <Card my-attr=\"1\"></Card>\n  </section>");
    assert.deepEqual(await found(shared, "app/A.vue", code), [
      "6 vue/max-attributes-per-line",
      "7 vue/html-indent",
      "8 vue/attribute-hyphenation",
      "8 vue/html-self-closing",
    ]);
  });

  it("checks scripts, TypeScript included", async () => {
    assert.deepEqual(await found(shared, "a.ts", "var a = 'x';\nexport const b = a == 'x';\n"), [
      "1 no-var", "1 @stylistic/quotes", "2 eqeqeq", "2 @stylistic/quotes",
    ]);
  });

  it("checks assertions in tests unless the project opts out", async () => {
    const code = "expect(a).toBe(true);\n";
    assert.deepEqual(await found(shared, "a.test.ts", code), ["1 no-restricted-syntax"]);
    assert.deepEqual(await found(linter(lintRules({ tests: false })), "a.test.ts", code), []);
  });
});

describe("designRules", () => {
  const path = "designs/area/feature/01/a.vue";

  it("accepts a screen built from the system", async () => {
    assert.deepEqual(await found(design, path, screen("  <Card class=\"p-6 text-muted\">{{ a }}</Card>")), []);
  });

  it("keeps a screen to the theme and the system's components", async () => {
    const code = screen("  <div class=\"bg-red-500 shadow-lg\">\n    <button />\n    <UButton />\n    {{ a }}\n  </div>");
    assert.deepEqual(await found(design, path, code), [
      "6 design-system/theme-classes",
      "6 design-system/theme-classes",
      "7 vue/no-restricted-html-elements",
      "8 vue/no-undef-components",
      "8 vue/no-restricted-syntax",
    ]);
  });

  it("does not let a screen switch the rules off", async () => {
    const code = screen("  <!-- eslint-disable-next-line vue/no-restricted-html-elements -->\n  <button>{{ a }}</button>");
    assert.ok((await found(design, path, code)).includes("7 vue/no-restricted-html-elements"));
  });

  it("allows a project's own depth classes in components only", async () => {
    const own = linter([...lintRules(), ...designRules({ components, allowedInComponents: "shadow-own-[\\w-]+" })]);
    const code = screen("  <div class=\"shadow-own-menu\">{{ a }}</div>");
    assert.deepEqual(await found(own, "system/components/Menu.vue", code), []);
    assert.deepEqual(await found(own, path, code), ["6 design-system/theme-classes"]);
  });

  it("allows a project's own theme variables in SVG", async () => {
    const code = screen("  <svg>\n    <path fill=\"var(--color-own-a)\" />\n    {{ a }}\n  </svg>");
    const file = "system/components/Logo.vue";
    assert.deepEqual(await found(design, file, code), ["7 vue/no-restricted-static-attribute"]);
    const own = linter([...lintRules(), ...designRules({ components, svgTokens: ["--ui-", "--color-own-"] })]);
    assert.deepEqual(await found(own, file, code), []);
  });

  it("names its version, so ESLint's cache notices a new one", () => {
    const { meta } = designRules({ components })[0].plugins["design-system"];
    assert.match(meta.name, /vue-lint-rules/);
    assert.match(meta.version, /^\d+\.\d+\.\d+/);
  });
});
