import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, matchesGlob, relative, resolve } from "node:path";
import { Linter } from "eslint";
import * as vueParser from "vue-eslint-parser";
import * as babelParser from "./babelParser.js";

/**
 * Checks what oxlint cannot see in .vue files. The rules are eslint-plugin-vue's; ESLint's Linter runs them inside this
 * package, so a project needs neither ESLint nor its config. When oxlint runs rules on templates, this file goes away.
 */

const { version } = createRequire(import.meta.url)("../package.json");
const UNTRACKED = ["**/node_modules/**", "**/.nuxt/**", "**/.output/**", "**/dist/**"];

const language = {
  files: ["**/*.vue"],
  languageOptions: {
    parser: vueParser,
    parserOptions: { parser: babelParser, sourceType: "module" },
  },
  linterOptions: { reportUnusedDisableDirectives: "off" },
};

function toProblem({ line, column, ruleId, severity, message }) {
  return { line, column, ruleId, severity, message };
}

/**
 * A linter for .vue files with the project's rules.
 * @param {object[]} rules the project's vueRules()
 * @param {string} [cwd] the project's folder, which the rules' file patterns are relative to
 */
export function createVueLinter(rules, cwd = process.cwd()) {
  const linter = new Linter({ configType: "flat", cwd });
  const config = [language, ...rules];

  const lintText = (code, file) => {
    try {
      return linter.verify(code, config, { filename: resolve(cwd, file) }).map(toProblem);
    } catch (error) {
      // A rule failed on this file: say which one and go on with the other files.
      const [message] = String(error.message).split("\n");
      return [{ line: 1, column: 1, ruleId: error.ruleId ?? null, severity: 2, message: `The rule itself failed: ${message}` }];
    }
  };

  return {
    /** Problems in one file's text, such as text not saved yet. */
    lintText,
    /** The text with every fix the rules offer. */
    fixText: (code, file) => linter.verifyAndFix(code, config, { filename: resolve(cwd, file) }).output,
  };
}

/** Plugins are code, so they count by name and version; everything else in the rules counts as written. */
function rulesKey(rules) {
  const plugin = (value) => Object.entries(value).map(([name, { meta }]) => [name, meta?.name, meta?.version]);
  const text = JSON.stringify(rules, (key, value) => key === "plugins" ? plugin(value) : value instanceof RegExp ? String(value) : value);
  return createHash("sha256").update(`${version}\n${process.version}\n${text}`).digest("hex");
}

/** A rule written in the project has no version, so nothing tells that its code changed: such rules are not cached. */
function hasUnversionedPlugin(rules) {
  return rules.some(({ plugins = {} }) => Object.values(plugins).some(({ meta }) => !meta?.version));
}

const hash = (text) => createHash("sha1").update(text).digest("base64");

function readCache(file, key) {
  try {
    const cache = JSON.parse(readFileSync(file, "utf8"));
    return cache.key === key ? cache.clean : {};
  } catch {
    return {};
  }
}

/** The .vue files under the paths, without what git ignores. */
export function findVueFiles(paths, cwd, ignore = []) {
  const found = paths.flatMap((path) => {
    const absolute = resolve(cwd, path);
    if (statSync(absolute, { throwIfNoEntry: false })?.isFile()) {
      return absolute.endsWith(".vue") ? [absolute] : [];
    }
    try {
      return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.vue"], {
        cwd: absolute, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28,
      }).split("\0").filter(Boolean).map((file) => resolve(absolute, file));
    } catch {
      return globSync("**/*.vue", { cwd: absolute, exclude: UNTRACKED }).map((file) => resolve(absolute, file));
    }
  });
  return [...new Set(found)]
    .filter((file) => !ignore.some((glob) => matchesGlob(relative(cwd, file), glob)))
    .filter((file) => statSync(file, { throwIfNoEntry: false }))
    .sort();
}

/**
 * Lints .vue files. Files without a problem are remembered by content, so a repeated run checks only what changed.
 * @returns {{ file: string, problems: object[] }[]} the files with problems
 */
export function lintVueFiles(files, rules, { cwd = process.cwd(), fix = false, cacheFile: wantedCache } = {}) {
  const cacheFile = hasUnversionedPlugin(rules) ? undefined : wantedCache;
  const linter = createVueLinter(rules, cwd);
  const key = cacheFile && rulesKey(rules);
  const clean = cacheFile ? readCache(cacheFile, key) : {};
  let changed = false;

  const results = files.map((file) => {
    const name = relative(cwd, file);
    let code = readFileSync(file, "utf8");
    if (clean[name] === hash(code)) {
      return { file, problems: [] };
    }
    if (fix) {
      const fixed = linter.fixText(code, file);
      if (fixed !== code) {
        writeFileSync(file, fixed);
        code = fixed;
      }
    }
    const problems = linter.lintText(code, file);
    if (problems.length === 0) {
      clean[name] = hash(code);
    } else {
      delete clean[name];
    }
    changed = true;
    return { file, problems };
  });

  if (cacheFile && changed) {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify({ key, clean }));
  }
  return results.filter(({ problems }) => problems.length > 0);
}
