# oxlint-vue-rules

Lint for Vue projects without ESLint. [oxlint](https://oxc.rs) is fast, but it does not read the `<template>` of a
`.vue` file yet. This package runs oxlint on your scripts and `eslint-plugin-vue`'s rules on your templates, with one
command and one config file. It works with Nuxt too, and in a project without Vue it checks the scripts alone.

```vue
<script setup lang="ts">
const items = ["a", "b"];
const old = 1;
</script>

<template>
  <ul>
    <li v-for="item in items">{{ item }}</li>
  </ul>
</template>
```

```
$ npx vue-lint
src/List.vue:3:7: error 'old' is defined but never used. (script/no-unused-vars)
src/List.vue:8:5: error Elements in iteration expect to have 'v-bind:key' directives. (vue/require-v-for-key)

2 problems in .vue files.
```

## Start

```bash
npm install --save-dev --save-exact @roland.botka/oxlint-vue-rules
```

Create `oxlint.config.ts` in the project's folder:

```ts
import { lintConfig, vueRules } from "@roland.botka/oxlint-vue-rules";

// templates
export const vue = vueRules();

// scripts
export default lintConfig();
```

Add the command to `package.json`:

```json
"scripts": {
  "lint": "vue-lint"
}
```

| Command | What it does |
|---|---|
| `vue-lint` | checks the whole project, except what git ignores |
| `vue-lint app/pages` | checks only some files or folders |
| `vue-lint --fix` | writes the fixes |
| `vue-lint --help` | shows all options |

**In a project that already has code**, the first run may report a lot, because the code style is checked too: double
quotes, semicolons, two spaces. Either let `vue-lint --fix` rewrite it, in a commit of its own, or
[check only mistakes](#change-the-rules).

To stop a deploy on errors, run it before the build: `npm run lint && npm run build`. Warnings do not stop it.

## Where it works

- **Vue 3**, with Nuxt or without it, in TypeScript or JavaScript. The rules are not made for Vue 2.
- **Projects without Vue** work too: only the scripts are checked. There are no rules for React.
- **Node 24.8** or later.
- The config is an ES module. Without `"type": "module"` in `package.json` Node prints a warning on every run; name
  the file `oxlint.config.mjs` to avoid it.

## Coming from ESLint

| | ESLint with `eslint-plugin-vue` | This package |
|---|---|---|
| Scripts | ESLint | oxlint |
| Templates | ESLint | the same rules of `eslint-plugin-vue`, on a small engine of this package |
| To install | ESLint, the plugin, parsers and their configs | one package, which brings oxlint |
| `eslint-disable` comments | yes | yes |
| Other ESLint plugins | yes | not set up for you |

To switch, add the config above, run `vue-lint`, and when you are content with it, remove ESLint, its plugins and its
config. Rules you changed for templates keep their names and options in `vueRules`.

**Stay with ESLint** if you need one of these:

- templates in Pug: they are skipped without a word
- JSX or TSX inside a `.vue` file: it cannot be read
- rules that need types, such as those of `typescript-eslint` with type information
- problems in templates shown in the editor: it shows only those in scripts

## What it checks

**Mistakes**

| | Wrong | Right |
|---|---|---|
| Missing key | `<li v-for="a in b">` | `<li v-for="a in b" :key="a.id">` |
| Changed prop | `props.name = "x"` | `emit("update:name", "x")` |
| Unused variable | `const old = 1;` | remove it |
| Loose comparison | `a == b` | `a === b` |
| Never true | `x > 5 && x < 2` | |
| Nuxt: old flags | `process.client` | `import.meta.client` |

These are only examples. The full set is `eslint-plugin-vue`'s essential rules, oxlint's `correctness` rules and
[a few more](src/index.js).

**Code style**

| | Wrong | Right |
|---|---|---|
| Quotes and semicolons | `const a = 'x'` | `const a = "x";` |
| Arrow functions | `x => x + 1` | `(x) => x + 1` |
| Empty tags | `<Card></Card>` | `<Card />` |
| Props | `:max-width="300"` | `:maxWidth="300"` |
| Events | `@closeModal="close"` | `@close-modal="close"` |

Also 2 spaces, trailing commas, and one attribute per line:

```vue
<Card
  title="Hello"
  size="lg"
/>
```

## Change the rules

**Only mistakes, no code style:**

```ts
export const vue = vueRules([], { style: false });

export default lintConfig({ style: false });
```

**A single rule.** Rules for templates go to `vueRules`, rules for scripts to `lintConfig`:

```ts
export const vue = vueRules([
  {
    files: ["**/*.vue"],
    rules: {
      "vue/html-self-closing": "off",
      "vue/max-attributes-per-line": ["error", { singleline: 3, multiline: 1 }],
    },
  },
]);

export default lintConfig({
  overrides: [
    {
      files: ["**/*.{js,ts,vue}"],
      rules: { "@stylistic/quotes": ["error", "single"] },
    },
  ],
});
```

All rules of [`eslint-plugin-vue`](https://eslint.vuejs.org/rules/) are in the package under their own names.

**One line**, with a comment. In templates it is an HTML comment:

```ts
// eslint-disable-next-line eqeqeq -- the API returns both "1" and 1
```

**Options of `lintConfig`:**

| Option | Default | Meaning |
|---|---|---|
| `style` | `true` | checks the code style of scripts |
| `tests` | `false` | checks how tests assert: `.toBeTruthy()` instead of `.toBe(true)`, no `wrapper.html()` |
| `ignore` | `[]` | more files to leave out, written as in `.gitignore`: `legacy/`, `*.gen.vue`, `!legacy/keep.vue` |
| `overrides` | `[]` | what only this project needs, as oxlint overrides |

## Good to know

- **Versions:** until 1.0 a new minor version may add or change rules, so keep the version exact.
- **Editor:** oxlint's extension reads the same config, but shows only problems in scripts.
- **pnpm:** oxlint comes with this package, but pnpm does not put it into the project's `node_modules`, where the
  editor's extension looks for it. Install `oxlint` in the project too, in the version this package uses.
- **TypeScript:** any version, the package does not use it.
- **Cache:** `.vue` files without a problem are remembered in `node_modules/.cache/vue-lint` and checked again when they
  or the rules change. `--no-cache` checks everything.
- **Links:** `--fix` does not write through symbolic links, which may lead out of the project. Name the real file.
- **Encoding:** `.vue` files have to be in UTF-8. Others are reported and never written.
- **Git:** `--fix` stops when git fails in a repository, for example in a container where the folder belongs to another
  user, because it could not tell which files git ignores.
- **The config is code:** `vue-lint` runs `oxlint.config.ts`, so do not use it on a project you do not trust.
- **Nuxt 3:** pages and layouts need one root element, but this is checked only in `app/pages` and `app/layouts`. With
  `pages/` in the project's folder, add
  `{ files: ["{pages,layouts}/**/*.vue"], rules: { "vue/no-multiple-template-root": "error" } }` to `vueRules`.
- **How it works:** a small engine in `src/engine/` runs the rules of `eslint-plugin-vue` in place of ESLint. When oxlint
  reads templates itself, the engine goes away.
- **In your own tests:** `createVueLinter(vue).lintText(code, "app/A.vue")` from
  `@roland.botka/oxlint-vue-rules/vue` returns the problems as `[{ line, column, ruleId, severity, message }]`.
- **Design studios:** optional, experimental rules that keep designs written in Vue, and the classes in their scripts, to a
  design system, see [docs/design-studios.md](docs/design-studios.md).

To change the package itself, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). The bundled code in `src/vendor/` keeps its own licenses, see
[LICENSES.md](src/vendor/LICENSES.md).
