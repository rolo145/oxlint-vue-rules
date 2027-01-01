import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RuleRunner } from "../src/engine/index.js";
import { vueRules } from "../src/vendor/vue.js";

const plugins = { vue: { rules: vueRules } };
const run = (rules, code, more = {}) => new RuleRunner([{ files: ["**/*.vue"], plugins, rules, ...more }], "/project").lint(code, "app/A.vue");
const found = (...args) => run(...args).map(({ line, column, ruleId }) => `${line}:${column} ${ruleId}`);

const page = (template, script = "") => `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;
const SELF_CLOSING = { "vue/html-self-closing": "error" };

describe("the engine", () => {
  it("loads every Vue rule", () => {
    const names = Object.keys(vueRules);
    assert.ok(names.length > 250);
    names.forEach((name) => assert.equal(typeof vueRules[name].create, "function", name));
  });

  it("has everything the rules extend, whatever the project has installed", () => {
    const code = "<template>\n  <p :a=\"{ b : [ 1,2 ] }\" />\n</template>\n";
    const failed = Object.keys(vueRules).filter((name) => {
      const runner = new RuleRunner([{ plugins, rules: { [`vue/${name}`]: "error" } }], "/project");
      try {
        return runner.lint(code, "A.vue").some(({ message }) => message.startsWith("Failed to extend"));
      } catch {
        // Some rules do nothing without options, and say so.
        return false;
      }
    });
    assert.deepEqual(failed, []);

    const spacing = new RuleRunner([{ plugins, rules: { "vue/comma-spacing": "error", "vue/key-spacing": "error" } }], "/project").lint(code, "A.vue");
    assert.deepEqual(spacing.map(({ ruleId }) => ruleId).sort(), ["vue/comma-spacing", "vue/key-spacing"]);
  });

  it("keeps the options of an earlier entry when a later one only turns the rule on", () => {
    const own = [{ plugins, rules: { "vue/html-indent": ["warn", 4] } }, { rules: { "vue/html-indent": "error" } }];
    const [problem, ...others] = new RuleRunner(own, "/project").lint("<template>\n  <p />\n</template>\n", "A.vue");
    assert.equal(others.length, 0);
    assert.equal(problem.severity, 2);
    assert.match(problem.message, /4 spaces/);
  });

  it("refuses a rule that does not exist", () => {
    assert.throws(() => run({ "vue/no-such-rule": "error" }, page("  <p />")), /Unknown rule: vue\/no-such-rule/);
  });

  it("places a template string written over several lines", () => {
    const code = page("  <p\n    :title=\"\n      `a ${\n        b\n      } c`\n    \"\n  />");
    assert.deepEqual(found({ "vue/html-indent": "error" }, code), []);
  });

  it("follows a ref that Nuxt imports by itself", () => {
    assert.deepEqual(found({ "vue/no-ref-as-operand": "error" }, page("  <p />", "const n = ref(1);\nconst m = n + 1;")), ["3:11 vue/no-ref-as-operand"]);
  });
});

describe("comments that switch rules off", () => {
  const twice = "  <p></p>\n  <p></p>";

  it("work for the next line, the same line and a part of the file, also in HTML", () => {
    const next = "<!-- eslint-disable-next-line vue/html-self-closing -- reason -->";
    assert.deepEqual(found(SELF_CLOSING, page(`  ${next}\n${twice}`)), ["8:6 vue/html-self-closing"]);
    assert.deepEqual(found(SELF_CLOSING, page("  <p></p> <!-- oxlint-disable-line -->\n  <p></p>")), ["7:6 vue/html-self-closing"]);
    assert.deepEqual(found(SELF_CLOSING, page(`  <!-- eslint-disable -->\n  <p></p>\n  <!-- eslint-enable -->\n  <p></p>`)), ["9:6 vue/html-self-closing"]);
  });

  it("leave other rules alone", () => {
    assert.equal(found(SELF_CLOSING, page(`  <!-- eslint-disable vue/html-indent -->\n${twice}`)).length, 2);
  });

  it("do nothing where the project does not allow them", () => {
    assert.equal(found(SELF_CLOSING, page(`  <!-- eslint-disable -->\n${twice}`), { linterOptions: { noInlineConfig: true } }).length, 2);
  });
});

describe("computed values that are not always returned", () => {
  const cases = [
    ["if (a) { return 1; }", false],
    ["if (a) { return 1; } else { throw new Error(); }", true],
    ["switch (a) { case 1: return 1; default: return 2; }", true],
    ["switch (a) { case 1: return 1; }", false],
    ["switch (a) { case 1: break; default: return 2; }", false],
    ["while (true) { if (a) { return 1; } }", true],
    ["while (true) { if (a) { break; } }", false],
    ["for (const b of a) { return b; }", false],
    ["try { return a(); } catch { return 1; }", true],
    ["try { return a(); } catch { a(); }", false],
    ["try { a(); } finally { return 1; }", true],
    ["out: while (true) { while (true) { break out; } }", false],
    ["do { return 1; } while (a);", true],
  ];
  cases.forEach(([body, fine]) => it(`${body} ${fine ? "is fine" : "is reported"}`, () => {
    const code = page("  <p />", `import { computed } from "vue";\nconst b = computed(() => { ${body} });`);
    assert.equal(run({ "vue/return-in-computed-property": "error" }, code).length, fine ? 0 : 1);
  }));
});
