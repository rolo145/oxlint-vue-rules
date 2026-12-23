import { analyze, parse, visitorKeys } from "../vendor/vue.js";

/**
 * Reads TypeScript for the Vue rules without the typescript package, so a project may use any TypeScript version.
 * Babel's syntax tree has the shape ESLint rules expect; only tokens and comments are named differently.
 */

const PLUGINS = ["typescript", "estree", "decorators", "explicitResourceManagement"];
const SKIPPED_KEYS = new Set(["loc", "range", "parent", "tokens", "comments", "errors", "extra"]);

function walk(node, visit) {
  visit(node);
  for (const key in node) {
    if (SKIPPED_KEYS.has(key)) {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item?.type === "string") {
          walk(item, visit);
        }
      }
    } else if (typeof value?.type === "string") {
      walk(value, visit);
    }
  }
}

/** Words Babel reads as names. */
const KEYWORDS = new Set(["let", "static", "yield"]);

function tokenType(token) {
  const { label, keyword } = token.type;
  if (keyword) {
    return { null: "Null", true: "Boolean", false: "Boolean" }[keyword] ?? "Keyword";
  }
  switch (label) {
    case "name": return KEYWORDS.has(token.value) ? "Keyword" : "Identifier";
    case "string": return "String";
    case "num":
    case "bigint": return "Numeric";
    case "regexp": return "RegularExpression";
    case "#name": return "PrivateIdentifier";
    default: return /^[\w$]+$/.test(token.value ?? "") && /^[a-z]/.test(label) ? "Identifier" : "Punctuator";
  }
}

function withPlace(type, value, node) {
  // Copies: the Vue parser moves places in the file, and a shared one would be moved twice.
  const loc = { start: { ...node.loc.start }, end: { ...node.loc.end } };
  return { type, value, start: node.start, end: node.end, range: [node.start, node.end], loc };
}

/** Babel splits `a${b}c` differently: the parts of a template come from the tree instead. */
function convertTokens(tokens, templates, code) {
  const inTemplate = (token) => templates.some(({ range }) => token.start >= range[0] && token.end <= range[1]);
  const own = tokens
    .filter((token) => typeof token.type !== "string" && token.type.label !== "eof" && token.end > token.start)
    .filter((token) => !inTemplate(token))
    .map((token) => {
      const type = tokenType(token);
      return withPlace(type, code.slice(type === "PrivateIdentifier" ? token.start + 1 : token.start, token.end), token);
    });
  return [...own, ...templates].sort((a, b) => a.range[0] - b.range[0]);
}

function templateToken(element, code) {
  const start = element.start - (code[element.start - 1] === "`" || code[element.start - 1] === "}" ? 1 : 0);
  const end = element.end + (code[element.end] === "`" ? 1 : code.startsWith("${", element.end) ? 2 : 0);
  const { loc } = element;
  return withPlace("Template", code.slice(start, end), {
    start,
    end,
    loc: {
      start: { line: loc.start.line, column: loc.start.column - (element.start - start) },
      end: { line: loc.end.line, column: loc.end.column + (end - element.end) },
    },
  });
}

export function parseForESLint(code, { sourceType = "module" } = {}) {
  const file = parse(code, {
    sourceType,
    plugins: PLUGINS,
    ranges: true,
    tokens: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowSuperOutsideMethod: true,
    allowUndeclaredExports: true,
    // Reads on after what is only forbidden, not unreadable: a template may call a variable `package`.
    errorRecovery: true,
  });
  const ast = file.program;
  const templates = [];
  walk(ast, (node) => {
    if (node.type === "TemplateElement") {
      // ESLint's trees count the backtick, `${` and `}` around a part to the part, Babel's do not.
      const token = templateToken(node, code);
      templates.push(token);
      const { start, end, range, loc } = withPlace("", "", token);
      Object.assign(node, { start, end, range, loc });
    }
  });
  ast.comments = (file.comments ?? []).map((comment) =>
    withPlace(comment.type === "CommentLine" ? "Line" : "Block", comment.value, comment));
  ast.tokens = convertTokens(file.tokens, templates, code);
  // Without the keys ESLint would not walk into types, and rules fail on what it skipped.
  return { ast, scopeManager: analyze(ast, { sourceType, lib: [] }), visitorKeys };
}
