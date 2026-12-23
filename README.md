# vue-lint-rules

One lint setup for my Vue and Nuxt projects. A rule changes here once, and each project takes it with a new version.

`vue-lint` runs two checks at the same time and reports them together:

- **oxlint** for scripts: `.ts`, `.js` and the script of `.vue` files.
- **The Vue rules** for what oxlint cannot see: the template and the `.vue` file as a whole. They are
  `eslint-plugin-vue`'s own rules with their names and options, run by a small engine in `src/engine/`.

There is no ESLint, and a project installs only this package and oxlint. TypeScript is read without the `typescript`
package, so a project may use any version of it, 7 included. When oxlint runs rules on templates, the Vue rules move
there and the engine goes away.

## Install

The package is private and comes from git, not from npm:

```bash
npm install --save-dev --save-exact git+ssh://git@github.com/rolo145/vue-lint-rules.git#v0.4.2
```

It needs Node 22.18 or later.

## Use

`oxlint.config.ts` in the project; oxlint's editor extension reads the same file:

```ts
import { lintConfig, vueRules } from "@rolo145/vue-lint-rules";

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

| `lintConfig` option | Meaning |
|---|---|
| `tests` | `false` leaves out the assertion style in tests |
| `ignore` | more files to leave out, as globs |
| `overrides` | what only this project needs, as oxlint overrides |

`vueRules()` also holds `eslint-plugin-vue`'s essential rules, which find mistakes: a wrong `v-if`, a missing `:key`, a
changed prop. They were not in the old copies.

`vueRules(own)` takes more rules for `.vue` files, in the form of an ESLint flat config.

A comment like `eslint-disable-next-line` or `oxlint-disable-next-line` works in scripts, and as an HTML comment in
templates. ` -- ` starts the reason.

### Design studios

Screens in `designs/` are built only from the system's components and theme tokens:

```ts
import { designRules } from "@rolo145/vue-lint-rules/design";

export const vue = vueRules(designRules({ components: new URL("system/components/", import.meta.url) }));
```

| Option | Meaning |
|---|---|
| `components` | the folder with the system's components |
| `allowedInComponents` | classes only the system's components may use although a rule forbids them: `"shadow-own-[\\w-]+"` |
| `svgTokens` | beginnings of the theme variables allowed as colors in SVG; `["--ui-"]` by default |

### In tests

```ts
import { createVueLinter } from "@rolo145/vue-lint-rules/vue";

createVueLinter(vue).lintText(code, "designs/area/feature/01/a.vue"); // [{ line, column, ruleId, severity, message }]
```

## Change a rule

1. Change it in `src/` and add a test.
2. `npm test && npm run lint`
3. Raise `version` in `package.json`, commit, and tag the commit with the same version (`v0.4.3`).
4. In each project install the new tag.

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
