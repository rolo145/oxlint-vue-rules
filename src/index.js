import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { keepContent } from "./fileLines.js";
import { vueScriptPlugin } from "./unusedVars.js";
import stylistic from "./vendor/stylistic.js";
import { essentialRules, vueRules as allVueRules } from "./vendor/vue.js";

const { version } = createRequire(import.meta.url)("../package.json");

const ERROR = "error";
const WARN = "warn";
const OFF = "off";

const { rules: layoutRules } = stylistic.configs.customize({
  indent: 2,
  quotes: "double",
  semi: true,
  quoteProps: "as-needed",
  commaDangle: "always-multiline",
  blockSpacing: true,
  braceStyle: "1tbs",
  arrowParens: true,
  severity: ERROR,
});

/** Rules about the lines of a whole file. oxlint sees only the script of a .vue file, so there they run in vueRules. */
const FILE_LINE_RULES = ["eol-last", "no-mixed-spaces-and-tabs", "no-multiple-empty-lines", "no-tabs", "no-trailing-spaces"];
const FILE_LINES = FILE_LINE_RULES.map((name) => `@stylistic/${name}`);

const NO_JSX = Object.fromEntries(Object.entries(layoutRules).filter(([name]) => !name.startsWith("@stylistic/jsx-")));

/** What the scripts' code style changes in the layout rules. Not for .mjs, as the other rules there. */
const SCRIPT_STYLE = {
  "@stylistic/indent": [ERROR, 2],
  "@stylistic/operator-linebreak": [ERROR, "after"],
};

/** The code style of templates and of the .vue file as a whole. */
const VUE_STYLE = {
  ...Object.fromEntries(FILE_LINES.map((name) => [name, layoutRules[name]])),
  "vue/attribute-hyphenation": [ERROR, "never"],
  "vue/v-on-event-hyphenation": [ERROR, "always", { autofix: true }],
  "vue/no-multi-spaces": ERROR,
  "vue/html-self-closing": [ERROR, {
    html: { void: "always", normal: "always", component: "always" },
    svg: "always",
    math: "always",
  }],
  "vue/html-indent": [ERROR, 2],
  "vue/max-attributes-per-line": [ERROR, {
    singleline: { max: 1 },
    multiline: { max: 1 },
  }],
  "vue/first-attribute-linebreak": [ERROR, {
    singleline: "beside",
    multiline: "below",
  }],
};

/**
 * eslint-plugin-vue's rules for mistakes: a wrong v-if, a missing :key, a changed prop. Left out are
 * comment-directive, which only serves the plugin's own processor, and the one that forbids names like Card.
 */
const MISTAKES = Object.fromEntries(essentialRules
  .filter((name) => name !== "vue/comment-directive" && name !== "vue/multi-word-component-names")
  .map((name) => [name, ERROR]));

const PLUGINS = {
  vue: { meta: { name: "vue", version }, rules: allVueRules },
  "@stylistic": {
    meta: { name: "stylistic", version },
    rules: { ...stylistic.rules, ...Object.fromEntries(FILE_LINE_RULES.map((name) => [name, keepContent(stylistic.rules[name])])) },
  },
  script: vueScriptPlugin,
};

/** Installed and generated files, also in a folder without a .gitignore: --fix must not write into them. */
const NEVER = ["**/node_modules/**", "**/.nuxt/**", "**/.output/**", "**/dist/**"];

const TEST_FILES = ["**/*.test.ts", "**/__tests__/**/*.ts"];

const path = (specifier) => fileURLToPath(import.meta.resolve(specifier));

/**
 * The oxlint config for scripts: .ts, .js and the script of .vue files.
 * @param {object} [options]
 * @param {boolean} [options.tests] whether tests follow the assertion style; false by default
 * @param {boolean} [options.style] whether the code style is checked, not only mistakes; true by default
 * @param {string[]} [options.ignore] more files to leave out, as in .gitignore; what git ignores is never linted
 * @param {object[]} [options.overrides] what only this project needs, as oxlint overrides
 */
export function lintConfig({ tests = false, style = true, ignore = [], overrides = [] } = {}) {
  const isProduction = process.env.NODE_ENV === "production";

  return {
    plugins: ["typescript", "oxc"],
    categories: { correctness: ERROR },
    ignorePatterns: [...NEVER, ...ignore],
    jsPlugins: [
      { name: "@stylistic", specifier: path("./vendor/stylistic.js") },
      { name: "shared", specifier: path("./plugin.js") },
      { name: "tests", specifier: path("./testStyle.js") },
    ],
    rules: {
      ...(style ? NO_JSX : {}),
      "shared/no-page-meta-runtime-values": ERROR,
      "shared/prefer-import-meta": ERROR,
    },
    overrides: [
      {
        // Not .mjs: the projects' scripts were never checked by these.
        files: ["**/*.{js,ts,vue}"],
        rules: {
          ...(style ? SCRIPT_STYLE : {}),

          "no-console": isProduction ? WARN : OFF,
          "no-debugger": isProduction ? ERROR : OFF,
          "no-var": ERROR,
          "shared/prefer-const": ERROR,
          eqeqeq: [ERROR, "always"],
          "no-param-reassign": [ERROR, {
            props: true,
            ignorePropertyModificationsFor: ["acc", "state"],
          }],
          "no-eval": ERROR,
          "shared/no-implied-eval": ERROR,

          "typescript/no-explicit-any": WARN,
          "no-unused-vars": [ERROR, { argsIgnorePattern: "^_" }],
          "no-shadow": ERROR,
        },
      },
      {
        files: ["**/*.vue"],
        rules: {
          ...Object.fromEntries(FILE_LINES.map((name) => [name, OFF])),
          // The template may write to a variable, so vueRules checks these.
          "shared/prefer-const": OFF,
        },
      },
      {
        files: ["dev/**", "scripts/**", "*.config.{js,ts,mjs}"],
        rules: { "typescript/no-explicit-any": OFF },
      },
      ...(tests ? [{ files: TEST_FILES, rules: { "tests/assertions": ERROR } }] : []),
      ...overrides,
    ],
  };
}

/**
 * The rules for what oxlint cannot see in a .vue file: its template and the file as a whole.
 * They are eslint-plugin-vue's own rules with their names and options, so they can move to oxlint once it runs them.
 * @param {object[]} [own] more rules for .vue files in ESLint's flat config form, such as designRules()
 * @param {object} [options]
 * @param {boolean} [options.style] whether the code style is checked, not only mistakes; true by default
 */
export function vueRules(own = [], { style = true } = {}) {
  return [
    {
      files: ["**/*.vue"],
      plugins: PLUGINS,
      rules: {
        ...MISTAKES,
        ...(style ? VUE_STYLE : {}),
        "prefer-const": ERROR,
        "script/no-unused-vars": [ERROR, { argsIgnorePattern: "^_" }],
      },
    },
    // Nuxt puts pages and layouts into a transition, which needs one root element.
    {
      files: ["app/{pages,layouts}/**/*.vue", "app/components/**/*.server.vue"],
      rules: { "vue/no-multiple-template-root": [ERROR, { disallowComments: true }] },
    },
    ...own,
  ];
}
