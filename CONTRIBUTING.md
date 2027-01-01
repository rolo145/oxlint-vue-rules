# Working on this package

| File | What is in it |
|---|---|
| `src/index.js` | which rules are on, for every project |
| `src/design.js` | the rules for [design studios](docs/design-studios.md) |
| `src/plugin.js`, `src/testStyle.js`, `src/unusedVars.js` | rules written here |
| `src/cli.js` | the `vue-lint` command |
| `src/fileLines.js` | keeps the rules about lines away from content, such as `<pre>` |
| `src/vueLinter.js`, `src/ignored.js`, `src/worker.js` | finds `.vue` files, remembers the clean ones, checks many at once |
| `src/engine/` | runs ESLint rules on `.vue` files without ESLint |
| `src/vendor/` | bundled open-source code, generated |

## Change a rule

1. Change it in `src/` and add a test.
2. `npm test && npm run lint`. Run it before publishing too: `npm publish` skips it when npm's `ignore-scripts` is on.
3. Raise the version in `package.json` and `package-lock.json`, commit, tag the commit with
   the same version (`v0.8.0`), and push both.
4. `npm publish --dry-run` to see what goes out, then `npm publish`.

## Update the bundled rules

`src/vendor/` holds the rules of `eslint-plugin-vue` and `@stylistic/eslint-plugin`, a few of ESLint's own rules, and the
parsers. Do not edit it. The packages it is made from are in `build/package.json`, so neither a project nor work on this
package installs them. To take a newer version, change it there, then:

```bash
cd build && npm install && npm run build && cd .. && npm test
```
