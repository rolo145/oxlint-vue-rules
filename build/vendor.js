import { globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

/**
 * Puts the open-source rules and parsers this package uses into src/vendor/, so projects install nothing but oxlint.
 * The packages are in build/package.json, apart from the package itself. After changing a version there:
 * cd build && npm install && npm run build && cd .. && npm test
 */

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const vendor = join(root, "src/vendor");
const modules = join(root, "build/node_modules");
const shim = join(root, "build/eslintShim.js");

const pluginVue = require("eslint-plugin-vue");
const vueRuleNames = globSync("*.js", { cwd: join(modules, "eslint-plugin-vue/dist/rules") }).map((file) => basename(file, ".js"))
  .filter((name) => Object.hasOwn(pluginVue.rules, name)).sort();
const essential = pluginVue.configs["flat/essential"].flatMap(({ rules = {} }) => Object.keys(rules)).filter((name) => name.startsWith("vue/"));

// ESLint's own rules that eslint-plugin-vue extends to templates, and the ones this package uses itself.
const CORE_RULES = ["camelcase", "dot-notation", "eqeqeq", "no-console", "no-constant-condition", "no-empty-pattern", "no-implicit-coercion",
  "no-implied-eval", "no-loss-of-precision", "no-negated-condition", "no-restricted-imports", "no-restricted-syntax",
  "no-return-await", "no-sparse-arrays", "no-useless-concat", "object-shorthand", "prefer-const", "prefer-template"];

/** An object that loads each rule when it is asked for: loading all of them takes longer than linting a file. */
const lazy = (name, rules, path) => `export const ${name} = {
${rules.map((rule) => `  get ${JSON.stringify(rule)}() { const rule = require(${JSON.stringify(path(rule))}); return rule.default ?? rule; },`).join("\n")}
};
`;

const VIRTUAL = {
  "virtual:core-rules": lazy("coreRules", CORE_RULES, (rule) => join(modules, "eslint/lib/rules", `${rule}.js`)),
  "virtual:vue": `${lazy("vueRules", vueRuleNames, (rule) => join(modules, "eslint-plugin-vue/dist/rules", `${rule}.js`))}
export { coreRules } from "virtual:core-rules";
export const essentialRules = ${JSON.stringify(essential)};
export { default as esquery } from "esquery";
export { default as picomatch } from "picomatch";
export * as vueParser from "vue-eslint-parser";
export { parse } from "@babel/parser";
export { analyze } from "@typescript-eslint/scope-manager";
export { visitorKeys } from "@typescript-eslint/visitor-keys";
`,
  "virtual:stylistic": "export { default } from \"@stylistic/eslint-plugin\";\n",
};

/**
 * Places that look for a package in the folder the command runs in: what a project happens to have installed would change
 * the results, and its code would run. They get the bundled copies instead.
 */
const FROM_PROJECT = [
  ["eslint-plugin-vue/dist/utils/index.js", "node_module.default.createRequire(`${process.cwd()}/__placeholder__.js`)(stylisticPluginName)", "require(\"@stylistic/eslint-plugin\").default"],
  ["eslint-plugin-vue/dist/utils/index.js", "node_module.default.createRequire(require.resolve(\"eslint\"))(\"eslint-scope\")", "require(\"eslint-scope\")"],
  ["vue-eslint-parser/dist/index.cjs", "(0, module$1.createRequire)(path.default.join(cwd, \"__placeholder__.js\"))(\"eslint-scope\")", "eslint_scope"],
  ["vue-eslint-parser/dist/index.cjs", "(0, module$1.createRequire)((0, module$1.createRequire)(path.default.join(cwd, \"__placeholder__.js\")).resolve(\"eslint/package.json\"))(\"eslint-scope\")", "eslint_scope"],
  ["vue-eslint-parser/dist/index.cjs", "(0, module$1.createRequire)(path.default.join(cwd, \"__placeholder__.js\"))(\"espree\")", "espree"],
];

function withoutProject(code, id) {
  return FROM_PROJECT.filter(([file]) => id.replaceAll("\\", "/").endsWith(file)).reduce((text, [file, from, to]) => {
    if (text.split(from).length !== 2) {
      throw new Error(`${file} no longer has ${from}`);
    }
    return text.replace(from, () => to);
  }, code);
}

const withoutEslint = {
  name: "without-eslint",
  resolveId(id, importer) {
    if (id === "eslint" || id === "eslint/use-at-your-own-risk") {
      return shim;
    }
    // The Vue rules that extend @stylistic use the same copy as oxlint does.
    if (id === "@stylistic/eslint-plugin" && importer && !importer.startsWith("\0")) {
      return { id: "./stylistic.js", external: true };
    }
    return id.startsWith("virtual:") ? { id: `\0${id}`, moduleSideEffects: false } : null;
  },
  /** Two changes of sources. @stylistic loads two packages through createRequire, which a bundler does not follow. */
  transform(code, id) {
    if (!id.includes("@stylistic/eslint-plugin")) {
      const changed = withoutProject(code, id);
      return changed === code ? null : { code: changed };
    }
    const imports = [];
    const replaced = code.replace(/\b(?:__)?require\("(@[^"]+)"\)/g, (_all, name) => {
      imports.push(`import * as bundled${imports.length} from ${JSON.stringify(name)};`);
      return `bundled${imports.length - 1}`;
    });
    return imports.length ? { code: `${imports.join("\n")}\n${replaced}` } : null;
  },
  load(id) {
    return id.startsWith("\0virtual:") ? { code: VIRTUAL[id.slice(1)], moduleType: "js" } : null;
  },
};

rmSync(vendor, { recursive: true, force: true });
mkdirSync(vendor, { recursive: true });

const bundled = new Set();
for (const name of ["vue", "stylistic"]) {
  const bundle = await rolldown({ cwd: join(root, "build"), input: `virtual:${name}`, platform: "node", plugins: [withoutEslint], logLevel: "warn" });
  const { output } = await bundle.write({ file: join(vendor, `${name}.js`), format: "esm", minify: { compress: true, mangle: false, codegen: { removeWhitespace: false } }, comments: false });
  output.flatMap(({ moduleIds = [] }) => moduleIds).forEach((id) => {
    const match = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(id);
    if (match) {
      bundled.add(match[1]);
    }
  });
  console.log(`src/vendor/${name}.js ${Math.round(statSync(join(vendor, `${name}.js`)).size / 1024)} kB`);
}

// What is still loaded from outside must come with Node, or be asked for only by code this package does not reach.
const PLACEHOLDER = "__placeholder__";
const OPTIONAL = ["supports-color", "typescript"];
for (const name of ["vue", "stylistic"]) {
  const code = readFileSync(join(vendor, `${name}.js`), "utf8");
  const outside = [...code.matchAll(/(?:\bfrom |[rR]equire\w*\()["']([^."'][^"']*)["']/g)].map((match) => match[1])
    .filter((id) => !isBuiltin(id) && !OPTIONAL.includes(id) && code.includes(`__require("${id}")`));
  if (code.includes(PLACEHOLDER)) {
    throw new Error(`src/vendor/${name}.js looks for packages in the project: see FROM_PROJECT`);
  }
  if (outside.length) {
    throw new Error(`src/vendor/${name}.js needs packages a project does not have: ${[...new Set(outside)].join(", ")}`);
  }
}

/** Packages that name their license but ship no text of it: the license's standard text with their author. */
const MISSING_TEXTS = {
  boolbase: `Copyright (c) Felix Boehm <me@feedic.com>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.`,
  "natural-compare": `Copyright (c) 2012-2015 Lauri Rooden <lauri@rooden.ee>

${readFileSync(join(root, "LICENSE"), "utf8").split("\n").slice(4).join("\n").trim()}`,
};

const licenses = [...bundled].sort().map((folder) => {
  const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const [file] = globSync("{LICENSE,LICENCE,license}*", { cwd: folder });
  return { name, version, license, text: file ? readFileSync(join(folder, file), "utf8").trim() : MISSING_TEXTS[name] ?? "" };
});
writeFileSync(join(vendor, "LICENSES.md"), `# Bundled packages\n\nGenerated by \`build/vendor.js\`. src/vendor/ holds code of these packages under their own licenses.\n\n${licenses
  .map(({ name, version, license, text }) => `## ${name} ${version} (${license})\n\n\`\`\`\n${text}\n\`\`\`\n`).join("\n")}`);
console.log(`${licenses.length} packages, licenses: ${[...new Set(licenses.map(({ license }) => license))].join(", ")}; without a license text: ${licenses.filter(({ text }) => !text).map(({ name }) => name).join(", ") || "none"}`);
if (dirname(vendor) !== join(root, "src")) {
  throw new Error("Unexpected vendor folder");
}
