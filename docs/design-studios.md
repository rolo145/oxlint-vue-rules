# Rules for design studios

Optional and experimental: these rules may change in any version.

A design studio is a project where the screens of an app are designed as real Vue pages, before the app itself is
changed. The rules make sure such a screen is built only from the design system, so the app can rebuild it exactly.

They expect a Nuxt UI project with two folders:

```
designs/   the screens
system/    the design system: components/, docs/, foundations/
```

| | In a screen | Instead |
|---|---|---|
| HTML controls | `<button>` | the system's `<Button>` |
| Nuxt UI components | `<UButton>` | the system's `<Button>` |
| Tailwind's own colors | `bg-slate-100` | a theme color: `bg-elevated` |
| Shadows | `shadow-md` | |
| Own styles | `<style>`, `style="…"` | classes and theme variables |

Tailwind's colors, shadows such as `shadow-md` and values such as `text-[13px]` are found in scripts too: in the script
of a design or of the system, and in the `.ts` files of a design's `_data/` and `_components/`:

```ts
const tone = { late: "bg-red-500 text-[13px]" };
```

A string in a script may be any text, so only what is surely a class is reported there. These are not found:

- a class in a string with other words, such as `"card bg-red-500"`, because that may be a sentence
- a class put together from parts (`` `bg-${color}-500` ``) or written as a key (`{ "bg-red-500": isLate }`)
- `shadow` alone, icons (`i-lucide-check`) and properties such as `[color:red]`

In screens, a comment such as `eslint-disable` does not switch these rules off.

## Use it

```ts
import { lintConfig, vueRules } from "@roland.botka/oxlint-vue-rules";
import { designRules } from "@roland.botka/oxlint-vue-rules/design";

export const vue = vueRules(designRules({ components: new URL("system/components/", import.meta.url) }));

export default lintConfig();
```

| Option | Meaning |
|---|---|
| `components` | the folder with the system's components |
| `allowedInComponents` | classes only the system's components may use although a rule forbids them: `"shadow-own-[\\w-]+"` |
| `svgTokens` | beginnings of the theme variables allowed as colors in SVG; `["--ui-"]` by default |
