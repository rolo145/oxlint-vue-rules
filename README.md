# vue-lint-rules

One lint setup for my Vue and Nuxt projects. A rule changes here once, and each project takes it with a new version.

It runs on ESLint today. The plan is to move it to oxlint inside this package.

## Install

The package is private and comes from git, not from npm:

```bash
npm install --save-dev --save-exact git+ssh://git@github.com/rolo145/vue-lint-rules.git#v0.1.0
```

The project also needs the packages the rules run on: `eslint`, `eslint-plugin-vue`, `vue-eslint-parser`,
`typescript-eslint`, `@stylistic/eslint-plugin` and `@eslint/compat`. They are peer dependencies, so the project and
the rules use the same copy.

## Use

`eslint.config.js` in a Nuxt project:

```js
import withNuxt from "./.nuxt/eslint.config.mjs";
import { lintRules } from "@rolo145/vue-lint-rules";

export default withNuxt(
  ...lintRules({ gitignore: new URL(".gitignore", import.meta.url) }),

  // What only this project needs comes after the shared rules.
);
```

| Option | Meaning |
|---|---|
| `gitignore` | the project's `.gitignore`; what git ignores is not linted |
| `tests` | `false` leaves out the assertion style in tests |

### Design studios

Screens in `designs/` are built only from the system's components and theme tokens:

```js
import { designRules } from "@rolo145/vue-lint-rules/design";

export default withNuxt(
  ...lintRules({ gitignore: new URL(".gitignore", import.meta.url) }),
  ...designRules({ components: new URL("system/components/", import.meta.url) }),
);
```

| Option | Meaning |
|---|---|
| `components` | the folder with the system's components |
| `allowedInComponents` | classes only the system's components may use although a rule forbids them: `"shadow-own-[\\w-]+"` |
| `svgTokens` | beginnings of the theme variables allowed as colors in SVG; `["--ui-"]` by default |

### Faster lint

```json
"lint": "eslint . --cache --cache-strategy content --cache-location node_modules/.cache/eslint/"
```

A repeated run checks only what changed. The rules carry the package's version, so a new version checks everything again.

## Change a rule

1. Change it in `src/` and add a test.
2. `npm test && npm run lint`
3. Raise `version` in `package.json`, commit, and tag the commit with the same version (`v0.1.1`).
4. In each project install the new tag.
