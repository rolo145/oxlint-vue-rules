# oxlint-vue-rules

One lint setup for Vue and Nuxt projects: [oxlint](https://oxc.rs) for scripts, and `eslint-plugin-vue`'s rules for the
templates oxlint does not read yet. No ESLint, one command, one config file.

`vue-lint` runs two checks at the same time and reports them together:

- **oxlint** for scripts: `.ts`, `.js` and the script of `.vue` files.
- **The Vue rules** for what oxlint cannot see: the template and the `.vue` file as a whole. They are
  `eslint-plugin-vue`'s own rules with their names and options, run by a small engine in `src/engine/`.

There is no ESLint, and a project installs only this package and oxlint. TypeScript is read without the `typescript`
package, so a project may use any version of it, 7 included. When oxlint runs rules on templates, the Vue rules move
there and the engine goes away.

## Install

```bash
npm install --save-dev --save-exact @rolo145/oxlint-vue-rules
```

It needs Node 22.18 or later. Until version 1.0 a new minor version may add or change rules, so keep the version exact.

## Use

`oxlint.config.ts` in the project; oxlint's editor extension reads the same file:

```ts
import { lintConfig, vueRules } from "@rolo145/oxlint-vue-rules";

export const vue = vueRules();

export default lintConfig();
```

```json
"lint": "vue-lint"
```

`vue-lint` checks the whole project, `vue-lint <paths>` only some files or folders, and `--fix` writes the fixes. What
git ignores is not checked. Clean `.vue` files are remembered in `node_modules/.cache/vue-lint`, by content; a new
version of the package or a changed rule checks everything again. `--no-cache` does not use it, and
neither does a project with rules of its own, because nothing tells that their code changed.

To stop a deploy on lint errors, run it before the build: `npm run lint && npm run build`. Warnings do not stop it.

### The rules

For mistakes, the scripts are checked by oxlint's `correctness` rules, a few more such as `eqeqeq` and `no-shadow`, and
unused variables. Besides that, the rules check one code style: 2 spaces, double quotes, semicolons, trailing commas, one attribute per
line, self-closing tags and camelCase props in templates. To check only mistakes, turn the style off in both places:

```ts
export const vue = vueRules([], { style: false });

export default lintConfig({ style: false });
```

Or change a single rule:

```ts
export const vue = vueRules([
  { files: ["**/*.vue"], rules: { "vue/max-attributes-per-line": "off" } },
]);

export default lintConfig({
  overrides: [{ files: ["**/*.{js,ts,vue}"], rules: { "@stylistic/quotes": ["error", "single"] } }],
});
```

| `lintConfig` option | Meaning |
|---|---|
| `style` | `false` leaves out the code style of scripts |
| `tests` | `true` checks the assertion style in tests: `.toBeTruthy()` instead of `.toBe(true)`, no `wrapper.html()` |
| `ignore` | more files to leave out, as globs |
| `overrides` | what only this project needs, as oxlint overrides |

`vueRules()` also holds `eslint-plugin-vue`'s essential rules, which find mistakes: a wrong `v-if`, a missing `:key`, a
changed prop.

`vueRules(own)` takes more rules for `.vue` files, in the form of an ESLint flat config.

A comment like `eslint-disable-next-line` or `oxlint-disable-next-line` works in scripts, and as an HTML comment in
templates. ` -- ` starts the reason.

### Design studios

Optional, and made for one folder layout: a Nuxt UI project with screens in `designs/` and its design system in
`system/`. Expect it to change. Screens are built only from the system's components and theme tokens:

```ts
import { designRules } from "@rolo145/oxlint-vue-rules/design";

export const vue = vueRules(designRules({ components: new URL("system/components/", import.meta.url) }));
```

| Option | Meaning |
|---|---|
| `components` | the folder with the system's components |
| `allowedInComponents` | classes only the system's components may use although a rule forbids them: `"shadow-own-[\\w-]+"` |
| `svgTokens` | beginnings of the theme variables allowed as colors in SVG; `["--ui-"]` by default |

### In tests

```ts
import { createVueLinter } from "@rolo145/oxlint-vue-rules/vue";

createVueLinter(vue).lintText(code, "designs/area/feature/01/a.vue"); // [{ line, column, ruleId, severity, message }]
```

## Change a rule

1. Change it in `src/` and add a test.
2. `npm test && npm run lint`
3. Raise the version in `package.json` and `package-lock.json`, commit, and tag the commit with the same version (`v0.7.1`).
4. `npm publish`

## The bundled rules

`src/vendor/` holds open-source code under its own licenses, listed in `src/vendor/LICENSES.md`: the rules of
`eslint-plugin-vue` and `@stylistic/eslint-plugin`, a few of ESLint's own rules, and the parsers. It is generated; do
not edit it. The packages it is made from are in `build/package.json`, so neither a project nor work on this package
installs them. To take a newer version, change it there, then:

```bash
cd build && npm install && npm run build && cd .. && npm test
```

Checked with `eslint-plugin-vue`'s own test cases: 10,509 of 10,587 that apply give the expected result. The others
test code that cannot be read, wording of syntax errors, or need full type information from other files.

## License

[MIT](LICENSE). The bundled code in `src/vendor/` keeps its own licenses, see `src/vendor/LICENSES.md`.
