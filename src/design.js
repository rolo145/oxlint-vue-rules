// Design system rules that lint enforces. A design that passes them is built only from
// system components and theme tokens, so the real app can rebuild it 1:1.

import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";

const ERROR = "error";

// ignorePatterns are unanchored regular expressions, so `Card` alone would also let `FancyCard` through.
const exactly = (names) => `^(?:${names.join("|")})$`;

// Tailwind variants in front of a utility: `hover:`, `md:`, `group-hover:`.
const VARIANTS = String.raw`^!?(?:[\w-]+:)*!?`;

const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const COLOR_UTILITIES = "text|bg|border(?:-[xytrblse])?|ring|ring-offset|divide|outline|fill|stroke|from|via|to|shadow|inset-shadow|drop-shadow|decoration|accent|caret|placeholder";

// Arbitrary values are allowed only for layout sizes and grid tracks, never for color, type, spacing or radius.
const ARBITRARY_ALLOWED = "grid-cols|grid-rows|w|h|min-w|max-w|min-h|max-h|size";

// A string in a script may be any text, so there a class counts only when it cannot be anything else: a utility of
// Tailwind with a value that only CSS has. `user-[id]`, `[draft]`, `shadow` and `i-lucide-check` are left alone.
const ARBITRARY_UTILITIES = `${COLOR_UTILITIES}|[pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|rounded(?:-(?:[trblse]|[tb][lr]|[se][se]))?|leading|tracking|font|top|right|bottom|left|inset(?:-[xy])?|translate-[xy]|rotate|scale|opacity|blur|z`;
const CSS_VALUE = String.raw`(?:#|--|-?\.?\d|[a-z-]+\().*`;

// `inScript` is what the rule looks for in scripts; a rule without it checks only templates.
const classRules = [
  {
    pattern: new RegExp(`${VARIANTS}(?:${COLOR_UTILITIES})-(?:(?:${PALETTE})-\\d+|black|white)(?:\\/\\d+)?$`),
    inScript: new RegExp(`${VARIANTS}(?:(?:${COLOR_UTILITIES})-(?:${PALETTE})-\\d+|(?:text|bg|border|ring|fill|stroke)-(?:black|white))(?:\\/\\d+)?$`),
    message: "Use a theme color class (text-muted, bg-elevated, border-default, …), not a Tailwind palette color.",
  },
  {
    pattern: new RegExp(`${VARIANTS}-?(?!(?:${ARBITRARY_ALLOWED})-\\[)[\\w-]+-\\[.+\\]$`),
    inScript: new RegExp(`${VARIANTS}-?(?:${ARBITRARY_UTILITIES})-\\[${CSS_VALUE}\\]$`),
    message: "Arbitrary values are allowed only for sizes and grid tracks. Use the Tailwind scale or a theme token.",
  },
  {
    pattern: new RegExp(`${VARIANTS}\\[(?!--ui-[\\w-]+:var\\(--ui-[\\w-]+\\)\\]$).*\\]$`),
    inScript: new RegExp(`${VARIANTS}\\[(?!--ui-[\\w-]+:var\\(--ui-[\\w-]+\\)\\]$)--[\\w-]+:.+\\]$`),
    message: "Arbitrary properties are allowed only to point one theme token at another: [--ui-bg:var(--ui-bg-inverted)].",
  },
  {
    pattern: new RegExp(`${VARIANTS}(?:inset-|drop-)?shadow(?:-(?!none$).+)?$`),
    inScript: new RegExp(`${VARIANTS}(?:inset-|drop-)?shadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)$`),
    message: "The design system has no shadows.",
  },
  {
    pattern: new RegExp(`${VARIANTS}i-`),
    message: "Use the Glyph component for icons.",
  },
];

// Class strings written in a :class binding: literals, template parts, object keys, array items, ternaries.
function classStrings(node) {
  if (!node) return [];
  switch (node.type) {
    case "Literal": return typeof node.value === "string" ? [node.value] : [];
    case "TemplateLiteral": return node.quasis.map((quasi) => quasi.value.cooked ?? "");
    case "ArrayExpression": return node.elements.flatMap(classStrings);
    case "ObjectExpression": return node.properties.flatMap((property) =>
      property.type === "Property" ? (property.computed ? classStrings(property.key) : [property.key.name ?? property.key.value]) : []);
    case "ConditionalExpression": return [...classStrings(node.consequent), ...classStrings(node.alternate)];
    case "LogicalExpression": return [...classStrings(node.left), ...classStrings(node.right)];
    default: return [];
  }
}

// Classes that are also words. A string with any other plain word is a sentence, which may only mention a class.
const PLAIN_CLASSES = new Set(["absolute", "block", "border", "capitalize", "container", "contents", "fixed", "flex", "grid", "group", "grow", "hidden",
  "inline", "invisible", "isolate", "italic", "lowercase", "outline", "peer", "relative", "resize", "ring", "rounded", "shadow", "shrink", "static",
  "sticky", "table", "transform", "transition", "truncate", "underline", "uppercase", "visible"]);

/** The classes in a script's string, or none when it is a text. What touches a `${…}` is not a whole class. */
function scriptClasses(node) {
  const value = node.type === "Literal" ? node.value : node.quasis.map((quasi) => quasi.value.cooked ?? "").join("\0");
  if (typeof value !== "string" || node.parent.key === node) return [];
  const names = value.split(/\s+/).filter(Boolean);
  return names.every((name) => PLAIN_CLASSES.has(name) || /[-:[\d\0].*(?<![,.;?])$/.test(name)) ? names.filter((name) => !name.includes("\0")) : [];
}

const classRule = {
  meta: {
    type: "problem",
    schema: [{
      type: "object",
      properties: { allowedInComponents: { type: "string" } },
      additionalProperties: false,
    }],
  },
  create(context) {
    const { allowedInComponents } = context.options[0] ?? {};
    const allowed = allowedInComponents && /[\\/]system[\\/]components[\\/]/.test(context.filename) ?
      new RegExp(`${VARIANTS}(?:${allowedInComponents})$`) :
      null;
    const checkNames = (node, names, where) => {
      for (const name of names) {
        const rule = allowed?.test(name) ? undefined : classRules.find((candidate) => candidate[where]?.test(name));
        if (rule) context.report({ node, message: `\`${name}\`: ${rule.message}` });
      }
    };
    const check = (node, value) => checkNames(node, String(value).split(/\s+/).filter(Boolean), "pattern");
    return context.sourceCode.parserServices.defineTemplateBodyVisitor({
      "VAttribute[directive=false][key.name='class']"(node) {
        if (node.value) check(node, node.value.value);
      },
      "VAttribute[directive=true][key.name.name='bind'][key.argument.name='class']"(node) {
        for (const value of classStrings(node.value?.expression)) check(node, value);
      },
    }, {
      "Literal, TemplateLiteral"(node) {
        checkNames(node, scriptClasses(node), "inScript");
      },
    });
  },
};

// ESLint's cache tells plugins apart by name and version, so a new version of the package checks every file again.
const { name, version } = createRequire(import.meta.url)("../package.json");
const plugin = { meta: { name: `${name}/design`, version }, rules: { "theme-classes": classRule } };

const noStyle = (svgTokens) => ({
  "vue/no-restricted-block": [ERROR, { element: "style", message: "Style comes from system components and theme tokens, not a <style> block." }],
  "vue/no-restricted-static-attribute": [ERROR,
    { key: "style", message: "Use classes and theme tokens, not inline style." },
    {
      key: "/^(?:fill|stroke|stop-color|flood-color)$/",
      element: "/^(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|stop|use|mask|pattern)$/",
      value: String.raw`/^(?!currentColor$|none$|var\((?:${svgTokens.join("|")})[\w-]+\)$)/`,
      message: `Colors in SVG are currentColor, none or a theme token ${svgTokens.map((token) => `var(${token}…)`).join(" or ")}.`,
    },
  ],
  "vue/no-restricted-v-bind": [ERROR, { argument: "style", message: "Use classes and theme tokens, not inline style." }],
});

const screenElements = [
  { element: "button", message: "Use the Button component." },
  { element: ["input", "select", "textarea", "label", "form", "fieldset", "option"], message: "Use Input, Switch or FormField from system/components." },
  { element: "a", message: "Use the Anchor component." },
  { element: "table", message: "Use the Table component." },
  { element: "dialog", message: "Use the Modal component." },
  { element: "img", message: "Images belong in a system component or in _components/." },
];

const screenComponents = (components) => ({
  "vue/no-restricted-syntax": [ERROR,
    {
      selector: "VElement[rawName=/^U[A-Z]/]",
      message: "Nuxt UI components are used only inside system/components. Use the system component, or add one first.",
    },
    {
      selector: "VElement[rawName=/^(?:Nuxt|Router)Link$/]",
      message: "Use the Anchor component.",
    },
  ],
  "vue/no-undef-components": [ERROR, { ignorePatterns: [exactly(components)] }],
  "no-restricted-imports": [ERROR, {
    patterns: [
      { regex: "^(?:@nuxt/ui|@iconify)", message: "Use system components." },
      { regex: "^(?:#components|#imports|~/|~~/|@/)", message: "Designs import only from system components, their own _components and _data." },
    ],
  }],
});

/** The component names Nuxt registers for a folder of .vue files (pathPrefix: false). */
function componentNames(folder) {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".vue"))
    .map((file) => basename(file, ".vue"));
}

/**
 * The rules of a design studio: screens in designs/ are built only from the system's components and theme tokens.
 * @param {object} options
 * @param {URL | string} options.components the folder with the system's components
 * @param {string} [options.allowedInComponents] classes only the system's components may use although a rule
 *   forbids them, as a regular expression without anchors: "shadow-own-[\\w-]+"
 * @param {string[]} [options.svgTokens] beginnings of the theme variables allowed as colors in SVG
 */
export function designRules({ components, allowedInComponents, svgTokens = ["--ui-"] }) {
  const systemComponents = componentNames(components);

  return [
    // Every design file and every system file: colors and tokens come only from the theme.
    {
      files: ["designs/**/*.vue", "system/**/*.vue"],
      plugins: { "design-system": plugin },
      rules: {
        "design-system/theme-classes": allowedInComponents ? [ERROR, { allowedInComponents }] : ERROR,
        ...noStyle(svgTokens),
      },
    },

    // Classes kept next to the screens, such as a map of a status to its color. `scripts` makes vue-lint look for these files.
    {
      files: ["designs/**/{_data,_components}/**/*.ts"],
      scripts: true,
      linterOptions: { noInlineConfig: true },
      plugins: { "design-system": plugin },
      rules: { "design-system/theme-classes": ERROR },
    },

    // Screens, their helpers and component examples: only system components on top of layout HTML.
    {
      files: ["designs/**/*.vue", "system/docs/**/*.vue"],
      linterOptions: { noInlineConfig: true },
      rules: {
        "vue/no-restricted-html-elements": [ERROR, ...screenElements, { element: "svg", message: "Use the Glyph component; custom artwork belongs in _components/." }],
        ...screenComponents(systemComponents),
      },
    },

    // Custom artwork (a logo, an illustration) may be drawn in _components/.
    {
      files: ["designs/**/_components/**/*.vue"],
      rules: {
        "vue/no-restricted-html-elements": [ERROR, ...screenElements],
      },
    },

    // Component examples are framed by the studio's ExampleState.
    {
      files: ["system/docs/**/*.vue"],
      rules: {
        "vue/no-undef-components": [ERROR, { ignorePatterns: [exactly([...systemComponents, "ExampleState"])] }],
      },
    },

    // Foundation pages draw the theme's own tokens as swatches.
    {
      files: ["system/foundations/**/*.vue"],
      rules: {
        "vue/no-restricted-v-bind": "off",
      },
    },

    // The design-system canvas draws the theme's own color tokens as swatches.
    {
      files: ["designs/design-system/**/*.vue"],
      rules: {
        "vue/no-restricted-v-bind": "off",
      },
    },
  ];
}
