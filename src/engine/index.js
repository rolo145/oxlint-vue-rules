import { relative, resolve } from "node:path";
import { coreRules, picomatch, vueParser } from "../vendor/vue.js";
import * as babelParser from "./babelParser.js";
import { isDisabled, readDirectives } from "./directives.js";
import { applyFixes, fixer, mergeFixes } from "./fixes.js";
import { addGlobals } from "./globals.js";
import { Listeners } from "./listeners.js";
import { SourceCode } from "./sourceCode.js";
import { addTemplateWrites } from "./templateWrites.js";

/** Runs rules written for ESLint on .vue files, without ESLint. */

const MAX_FIX_PASSES = 10;
const SEVERITIES = { off: 0, warn: 1, error: 2 };

const BOM = "\uFEFF";

const severityOf = (setting) => SEVERITIES[setting] ?? setting;

function matcher(patterns) {
  return picomatch(patterns, { dot: true });
}

/** ESLint's plain objects in options are merged into the rule's defaults, anything else replaces them. */
function withDefaults(defaults, given) {
  const isPlain = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  const merge = (first, second) => {
    if (second === undefined) {
      return first;
    }
    return isPlain(first) && isPlain(second) ?
      Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(second)])].map((key) => [key, merge(first[key], second[key])])) :
      second;
  };
  return Array.from({ length: Math.max(defaults.length, given.length) }, (_item, index) => merge(defaults[index], given[index]));
}

function fillIn(message, data = {}) {
  return message.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (all, name) => name in data ? String(data[name]) : all);
}

export class RuleRunner {
  #cwd;
  #entries;
  #plugins = {};

  /** @param {object[]} config entries in the form of an ESLint flat config: files, ignores, plugins, rules */
  constructor(config, cwd) {
    this.#cwd = cwd;
    this.#entries = config.map((entry) => ({
      ...entry,
      applies: entry.files ? matcher(entry.files.flat()) : () => true,
      ignored: entry.ignores ? matcher(entry.ignores) : () => false,
    }));
    config.forEach(({ plugins }) => Object.assign(this.#plugins, plugins));
    // A misspelled rule would otherwise never report anything.
    config.flatMap(({ rules = {} }) => Object.entries(rules)).forEach(([id, setting]) => {
      if (severityOf([setting].flat()[0]) !== 0) {
        this.#rule(id);
      }
    });
  }

  #rule(id) {
    const slash = id.lastIndexOf("/");
    const rule = slash < 0 ? coreRules[id] : this.#plugins[id.slice(0, slash)]?.rules[id.slice(slash + 1)];
    if (!rule) {
      throw new Error(`Unknown rule: ${id}`);
    }
    return rule;
  }

  #settingsFor(file) {
    const path = relative(this.#cwd, file).replaceAll("\\", "/");
    const entries = this.#entries.filter(({ applies, ignored }) => applies(path) && !ignored(path));
    const rules = new Map();
    for (const [id, setting] of entries.flatMap(({ rules: own = {} }) => Object.entries(own))) {
      const [severity, ...options] = [setting].flat(1);
      // A later "error" alone keeps the options set before.
      rules.set(id, { severity: severityOf(severity), options: Array.isArray(setting) && setting.length > 1 ? options : rules.get(id)?.options ?? [] });
    }
    return {
      rules: [...rules].filter(([, { severity }]) => severity > 0),
      settings: Object.assign({}, ...entries.map(({ settings }) => settings)),
      inlineConfig: !entries.some(({ linterOptions }) => linterOptions?.noInlineConfig),
    };
  }

  /** @returns {object[]} problems with 1-based places, `ruleId: null` when the file cannot be read */
  lint(code, name) {
    const filename = resolve(this.#cwd, name);
    const { rules, settings, inlineConfig } = this.#settingsFor(filename);
    const parserOptions = { parser: babelParser, sourceType: "module", ecmaVersion: "latest", filePath: filename };
    const text = code.startsWith(BOM) ? code.slice(1) : code;
    let sourceCode;
    try {
      const { ast, services, scopeManager, visitorKeys } = vueParser.parseForESLint(text, parserOptions);
      addGlobals(scopeManager);
      addTemplateWrites(scopeManager, ast.templateBody);
      sourceCode = new SourceCode({ text, ast, parserServices: services, scopeManager, visitorKeys });
    } catch (error) {
      const message = error.message.replace(/\s*\(\d+:\d+\)$/, "");
      return [{ line: error.lineNumber ?? 1, column: (error.column ?? 0) + 1, ruleId: null, severity: 2, message: `Parsing error: ${message}` }];
    }

    const { ast, visitorKeys } = sourceCode;
    const children = new Map();
    const childNodes = (node) => children.get(node) ?? [];
    const link = (node, parent) => {
      // eslint-disable-next-line no-param-reassign -- rules read the parent from the node
      node.parent = parent;
      const nodes = sourceCode.childNodes(node);
      children.set(node, nodes);
      nodes.forEach((child) => link(child, node));
    };
    link(ast, null);

    const problems = [];
    const listeners = new Listeners(visitorKeys);
    for (const [ruleId, { severity, options }] of rules) {
      const rule = this.#rule(ruleId);
      const report = (descriptor) => problems.push(this.#problem(descriptor, { rule, ruleId, severity, text }));
      const context = {
        id: ruleId,
        cwd: this.#cwd,
        filename,
        physicalFilename: filename,
        options: withDefaults(rule.meta?.defaultOptions ?? [], options),
        settings,
        sourceCode,
        parserOptions,
        languageOptions: { parser: vueParser, parserOptions, sourceType: "module", ecmaVersion: 2026 },
        report,
      };
      const guard = (call) => (...args) => {
        try {
          return call(...args);
        } catch (error) {
          throw Object.assign(error, { ruleId: error.ruleId ?? ruleId });
        }
      };
      for (const [selector, call] of Object.entries(guard(() => (rule.create ?? rule)(context))() ?? {})) {
        listeners.add(selector, guard(call));
      }
    }
    listeners.walk(ast, childNodes);

    const directives = inlineConfig ? readDirectives(ast) : [];
    return problems
      .filter(({ ruleId, line, column }) => !isDisabled(directives, ruleId, { line, column: column - 1 }))
      .sort((a, b) => a.line - b.line || a.column - b.column);
  }

  #problem(descriptor, { rule, ruleId, severity, text }) {
    const { node, loc = node.loc, message, messageId, data, fix, suggest } = descriptor;
    const start = loc.start ?? loc;
    const read = (item) => fillIn(item.message ?? item.desc ?? rule.meta.messages[item.messageId], item.data);
    return {
      line: start.line,
      column: start.column + 1,
      ...(loc.end ? { endLine: loc.end.line, endColumn: loc.end.column + 1 } : {}),
      ruleId,
      severity,
      message: read({ message, messageId, data }),
      ...(messageId ? { messageId } : {}),
      fix: fix ? mergeFixes(fix(fixer), text) : null,
      suggestions: (suggest ?? []).map((item) => ({ desc: read(item), messageId: item.messageId, fix: mergeFixes(item.fix(fixer), text) })).filter((item) => item.fix),
    };
  }

  /** The text with every fix, in passes until nothing changes. */
  fix(code, name) {
    // Places are counted without the byte order mark, so it is put back only at the end.
    const mark = code.startsWith(BOM) ? BOM : "";
    let output = code.slice(mark.length);
    for (let pass = 0; pass < MAX_FIX_PASSES; pass += 1) {
      const fixes = this.lint(output, name).map(({ fix }) => fix).filter(Boolean);
      const next = applyFixes(output, fixes);
      if (next === output) {
        break;
      }
      output = next;
    }
    return mark + output;
  }
}
