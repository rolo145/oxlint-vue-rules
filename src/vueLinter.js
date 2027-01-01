import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { RuleRunner } from "./engine/index.js";
import { ignoredBy } from "./ignored.js";

/**
 * Checks what oxlint cannot see in .vue files: templates and the file as a whole. The rules are eslint-plugin-vue's,
 * run by src/engine/. When oxlint runs rules on templates, this file and the engine go away.
 */

const { version } = createRequire(import.meta.url)("../package.json");
const UNTRACKED = ["**/node_modules/**", "**/.nuxt/**", "**/.output/**", "**/dist/**"];

const toProblem = ({ line, column, ruleId, severity, message }) => ({ line, column, ruleId, severity, message });

/**
 * A linter for .vue files with the project's rules.
 * @param {object[]} rules the project's vueRules()
 * @param {string} [cwd] the project's folder, which the rules' file patterns are relative to
 */
export function createVueLinter(rules, cwd = process.cwd()) {
  const runner = new RuleRunner(rules, cwd);

  // A rule that fails on a file names itself, and the other files are still checked.
  const lintText = (code, file) => {
    try {
      return runner.lint(code, file).map(toProblem);
    } catch (error) {
      return [{ line: 1, column: 1, ruleId: error.ruleId ?? null, severity: 2, message: `The rule itself failed: ${error.message}` }];
    }
  };

  return {
    /** Problems in one file's text, such as text not saved yet. */
    lintText,
    /** The text with every fix the rules offer, or as it was when a rule fails on it: lintText names that rule. */
    fixText: (code, file) => {
      try {
        return runner.fix(code, file);
      } catch {
        return code;
      }
    },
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

const isLink = (file) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;

export function isInside(file, folder) {
  const path = relative(folder, file);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Whether the file, or a folder of the project it is in, is a symbolic link. */
export function leadsThroughLink(file, cwd) {
  return file !== cwd && (isLink(file) || (isInside(file, cwd) && leadsThroughLink(dirname(file), cwd)));
}

function linksIn(folder) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    // Nobody can write into a folder that cannot be read.
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      return [path];
    }
    return entry.isDirectory() && entry.name !== "node_modules" && entry.name !== ".git" ? linksIn(path) : [];
  });
}

/**
 * Symbolic links under the paths, apart from installed packages. They may lead out of the project, so --fix does not
 * write through them. Git is not asked: it does not look into other repositories in the folder, and oxlint does.
 */
export function findLinks(paths, cwd) {
  const found = paths.map((path) => resolve(cwd, path)).flatMap((path) => {
    if (leadsThroughLink(path, cwd)) {
      return [path];
    }
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ? linksIn(path) : [];
  });
  return [...new Set(found)];
}

/** The .vue files under the paths, without what git ignores and what the config's ignorePatterns leave out. */
export function findVueFiles(paths, cwd, ignorePatterns = []) {
  const isIgnored = ignoredBy(ignorePatterns);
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
    .filter((file) => !isIgnored(relative(cwd, file).replaceAll("\\", "/")))
    .filter((file) => statSync(file, { throwIfNoEntry: false }))
    .sort();
}

/** Checks the files one after another, in this thread or in a worker. */
export function checkFiles(files, rules, { cwd, fix }) {
  const linter = createVueLinter(rules, cwd);
  return files.map((file) => {
    let code = readFileSync(file, "utf8");
    if (fix && !leadsThroughLink(file, cwd)) {
      const fixed = linter.fixText(code, file);
      if (fixed !== code) {
        writeFileSync(file, fixed);
        code = fixed;
      }
    }
    const problems = linter.lintText(code, file);
    return { file, problems, hash: hash(code) };
  });
}

/** A worker takes about as long to start as checking this many files. */
const FILES_PER_WORKER = 40;
const MAX_WORKERS = 6;

function runWorker(data) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: data });
    worker.once("message", done);
    worker.once("error", fail);
    // After a message this does nothing; without one the run would wait forever.
    worker.once("exit", (code) => fail(new Error(`A worker stopped without a result, with code ${code}.`)));
  });
}

async function checkInParallel(files, rules, { cwd, fix, configFile }) {
  const count = Math.min(MAX_WORKERS, Math.max(availableParallelism() - 1, 1), Math.floor(files.length / FILES_PER_WORKER));
  if (!configFile || count < 2) {
    return checkFiles(files, rules, { cwd, fix });
  }
  // Every n-th file, so one folder with long files does not end up in one worker.
  const parts = Array.from({ length: count }, (_part, part) => files.filter((_file, index) => index % count === part));
  return (await Promise.all(parts.map((part) => runWorker({ files: part, cwd, fix, configFile })))).flat();
}

/**
 * Lints .vue files. Files without a problem are remembered by content, so a repeated run checks only what changed.
 * @param {object} [options]
 * @param {string} [options.configFile] the module that exports the rules as `vue`; with it, many files are checked in parallel
 * @returns {Promise<{ file: string, problems: object[] }[]>} the files with problems
 */
export async function lintVueFiles(files, rules, { cwd = process.cwd(), fix = false, cacheFile: wantedCache, configFile } = {}) {
  const cacheFile = hasUnversionedPlugin(rules) ? undefined : wantedCache;
  const key = cacheFile && rulesKey(rules);
  const clean = cacheFile ? readCache(cacheFile, key) : {};
  const nameOf = (file) => relative(cwd, file).replaceAll("\\", "/");

  const changed = files.filter((file) => !clean[nameOf(file)] || clean[nameOf(file)] !== hash(readFileSync(file, "utf8")));
  const results = await checkInParallel(changed, rules, { cwd, fix, configFile });

  if (cacheFile && changed.length) {
    results.forEach(({ file, problems, hash: content }) => {
      clean[nameOf(file)] = problems.length ? undefined : content;
    });
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify({ key, clean }));
  }
  return results.filter(({ problems }) => problems.length)
    .map(({ file, problems }) => ({ file, problems }))
    .sort((a, b) => a.file < b.file ? -1 : 1);
}
