import { fileURLToPath } from "node:url";
import { includeIgnoreFile } from "@eslint/compat";
import stylistic from "@stylistic/eslint-plugin";
import pluginVue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";
import parserVue from "vue-eslint-parser";

const ERROR = "error";
const WARN = "warn";
const OFF = "off";

const testStyle = {
  files: ["**/*.test.ts", "**/__tests__/**/*.ts"],
  rules: {
    "no-restricted-syntax": [ERROR,
      {
        // match the boolean literal via `raw` so the string .toBe("true") is NOT flagged
        selector: "CallExpression[callee.property.name='toBe'][arguments.0.raw='true']",
        message: "Use .toBeTruthy() instead of .toBe(true).",
      },
      {
        selector: "CallExpression[callee.property.name='toBe'][arguments.0.raw='false']",
        message: "Use .toBeFalsy() instead of .toBe(false).",
      },
      {
        selector: "CallExpression[callee.property.name='html'][arguments.length=0]",
        message: "Assert via find(selector).exists(), not wrapper.html().",
      },
    ],
  },
};

/**
 * The lint setup shared by the projects, as an ESLint flat config.
 * @param {object} [options]
 * @param {URL | string} [options.gitignore] the project's .gitignore; what git ignores is not linted
 * @param {boolean} [options.tests] whether tests follow the assertion style; true by default
 */
export function lintRules({ gitignore, tests = true } = {}) {
  const isProduction = process.env.NODE_ENV === "production";

  return [
    ...(gitignore ? [includeIgnoreFile(gitignore instanceof URL ? fileURLToPath(gitignore) : gitignore)] : []),

    stylistic.configs.customize({
      indent: 2,
      quotes: "double",
      semi: true,
      quoteProps: "as-needed",
      commaDangle: "always-multiline",
      blockSpacing: true,
      braceStyle: "1tbs",
      arrowParens: true,
      severity: ERROR,
    }),

    {
      files: ["**/*.{js,ts,vue}"],
      languageOptions: {
        parser: parserVue,
        parserOptions: {
          parser: tseslint.parser,
          sourceType: "module",
          extraFileExtensions: [".vue"],
        },
      },
      plugins: {
        "@typescript-eslint": tseslint.plugin,
        vue: pluginVue,
      },
      rules: {
        // Core
        "no-console": isProduction ? WARN : OFF,
        "no-debugger": isProduction ? ERROR : OFF,
        "no-var": ERROR,
        "prefer-const": ERROR,
        eqeqeq: [ERROR, "always"],
        "no-return-await": ERROR,
        "no-param-reassign": [ERROR, {
          props: true,
          ignorePropertyModificationsFor: ["acc", "state"],
        }],
        "no-eval": ERROR,
        "no-implied-eval": ERROR,

        // TypeScript
        "no-undef": OFF,
        "@typescript-eslint/no-explicit-any": WARN,
        "@typescript-eslint/no-unused-vars": [WARN, { argsIgnorePattern: "^_" }],
        "@typescript-eslint/no-shadow": ERROR,

        // Vue
        "vue/multi-word-component-names": OFF,
        "vue/attribute-hyphenation": [ERROR, "never"],
        "vue/v-on-event-hyphenation": [ERROR, "always", { autofix: true }],
        "vue/no-multi-spaces": ERROR,
        "vue/html-self-closing": [ERROR, {
          html: { void: "always", normal: "always", component: "always" },
          svg: "always",
          math: "always",
        }],

        // Layout
        "@stylistic/indent": [ERROR, 2],
        "vue/html-indent": [ERROR, 2],
        "@stylistic/operator-linebreak": [ERROR, "after"],
        "vue/max-attributes-per-line": [ERROR, {
          singleline: { max: 1 },
          multiline: { max: 1 },
        }],
        "vue/first-attribute-linebreak": [ERROR, {
          singleline: "beside",
          multiline: "below",
        }],
      },
    },

    {
      files: ["dev/**", "scripts/**", "*.config.{js,ts,mjs}"],
      rules: {
        "@typescript-eslint/no-var-requires": OFF,
        "@typescript-eslint/no-explicit-any": OFF,
      },
    },

    ...(tests ? [testStyle] : []),
  ];
}
