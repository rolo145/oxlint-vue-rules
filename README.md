# vue-lint-rules

One lint setup for my Vue and Nuxt projects. A rule changes here once, and each project takes it with a new version.

`vue-lint` runs two checks and reports them together:

- **oxlint** for scripts: `.ts`, `.js` and the script of `.vue` files.
- **The Vue rules** for what oxlint cannot see: the template and the `.vue` file as a whole. They are
  `eslint-plugin-vue`'s own rules with their names and options. ESLint's engine runs them inside this package, so a
  project has no ESLint config. When oxlint runs rules on templates, they move there and `src/vueLinter.js` goes away.

TypeScript is read without the `typescript` package, so a project may use any version of it, 7 included.

`v0.1.0` is the same setup on ESLint. The oxlint version (`v0.2.2`) is compared with it: thousands of random mistakes put into the
files of two projects are found by both, on the same line.

## Install

The package is private and comes from git, not from npm:

```bash
npm install --save-dev --save-exact git+ssh://git@github.com/rolo145/vue-lint-rules.git#v0.3.0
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

An `eslint-disable` comment works in both checks.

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
3. Raise `version` in `package.json`, commit, and tag the commit with the same version (`v0.3.1`).
4. In each project install the new tag.
