# Working on this package

| File | What is in it |
|---|---|
| `src/index.js` | which rules are on, for every project |
| `src/design.js` | the rules for design studios |
| `src/plugin.js`, `src/testStyle.js`, `src/unusedVars.js` | rules written here |
| `src/cli.js` | the `vue-lint` command |
| `src/vueLinter.js`, `src/worker.js` | finds `.vue` files, remembers the clean ones, checks many at once |
| `src/engine/` | runs ESLint rules on `.vue` files without ESLint |
| `src/vendor/` | bundled open-source code, generated |

## Change a rule

1. Change it in `src/` and add a test.
2. `npm test && npm run lint`
3. Raise the version in `package.json` and `package-lock.json`, commit, and tag the commit with the same version (`v0.7.1`).
4. `npm publish`

## Update the bundled rules

`src/vendor/` holds the rules of `eslint-plugin-vue` and `@stylistic/eslint-plugin`, a few of ESLint's own rules, and the
parsers. Do not edit it. The packages it is made from are in `build/package.json`, so neither a project nor work on this
package installs them. To take a newer version, change it there, then:

```bash
cd build && npm install && npm run build && cd .. && npm test
```

Version 0.4.0 was checked with `eslint-plugin-vue`'s own test cases: 10,509 of 10,587 that apply gave the expected
result. The others test code that cannot be read, wording of syntax errors, or need full type information from other
files.
