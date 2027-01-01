import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { RuleRunner } from "./engine/index.js";
import { ignoredBy } from "./ignored.js";
import { picomatch } from "./vendor/vue.js";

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
    return cache.key === key && typeof cache.clean === "object" && cache.clean ? cache.clean : {};
  } catch {
    return {};
  }
}

/** The cache only saves time: a folder that cannot be written to, such as in a container, is no reason to fail. */
function writeCache(file, cache) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    if (!isLink(file)) {
      writeFileSync(file, JSON.stringify(cache));
    }
  } catch {
    // The next run checks everything again.
  }
}

/** A path with forward slashes. Only on Windows is a backslash a separator; elsewhere it is a part of a name. */
export const withSlashes = (path) => sep === "\\" ? path.replaceAll("\\", "/") : path;

/** What is there, or undefined when nothing is, also for a link that leads nowhere or in a circle. */
function statOf(file) {
  try {
    return statSync(file, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

const isLink = (file) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;

export function isInside(file, folder) {
  const path = relative(folder, file);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/**
 * The path as it is under the project's folder, when it names that folder another way: /tmp is a link to /private/tmp on
 * a Mac. Links inside the project are left in it, so that they can still be recognized.
 */
export function asInProject(path, cwd) {
  const absolute = resolve(cwd, path);
  if (isInside(absolute, cwd)) {
    return path;
  }
  const project = realpathSync.native(cwd);
  for (let folder = absolute; ; folder = dirname(folder)) {
    if (statOf(folder)?.isDirectory() && realpathSync.native(folder) === project) {
      return join(cwd, relative(folder, absolute));
    }
    if (folder === dirname(folder)) {
      return path;
    }
  }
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
    // A name that is not in UTF-8 cannot be opened by this path, so what is inside stays unknown: as good as a link.
    if (entry.isSymbolicLink() || entry.name.includes("\uFFFD")) {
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
    return statOf(path)?.isDirectory() ? linksIn(path) : [];
  });
  return [...new Set(found)];
}

const isInRepository = (folder) => existsSync(join(folder, ".git")) || (folder !== dirname(folder) && isInRepository(dirname(folder)));

/** Names the reason when git fails where --fix has to know what git ignores. */
export class GitError extends Error {}

/**
 * The .vue files under the paths, and the .ts files that rules with `scripts` name, without what git ignores and what
 * the config's ignorePatterns leave out.
 * @param {object} [options]
 * @param {boolean} [options.fix] whether the files will be written: then not knowing what git ignores is an error
 * @param {object[]} [options.rules] the project's vueRules()
 */
export function findVueFiles(paths, cwd, ignorePatterns = [], { fix = false, rules = [] } = {}) {
  const isIgnored = ignoredBy(ignorePatterns);
  const scripts = rules.filter((entry) => entry.scripts).flatMap(({ files }) => files);
  const isScript = scripts.length ? picomatch(scripts, { dot: true }) : () => false;
  const wanted = scripts.length ? ["*.vue", "*.ts"] : ["*.vue"];
  const found = paths.flatMap((path) => {
    const absolute = resolve(cwd, path);
    if (statOf(absolute)?.isFile()) {
      return [absolute];
    }
    try {
      return execFileSync("git", ["-c", "core.fsmonitor=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...wanted], {
        cwd: absolute, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28,
      }).split("\0").filter(Boolean).map((file) => resolve(absolute, file));
    } catch (error) {
      if (fix && isInRepository(realpathSync(absolute))) {
        const reason = String(error.stderr || error.message).split("\n")[0].replace(/^fatal: /, "");
        throw new GitError(`--fix needs git to know which files to leave out, and git failed: ${reason}`);
      }
      return globSync(wanted.map((name) => `**/${name}`), { cwd: absolute, exclude: UNTRACKED }).map((file) => resolve(absolute, file));
    }
  });
  return [...new Set(found)]
    .filter((file) => file.endsWith(".vue") || isScript(withSlashes(relative(cwd, file))))
    .filter((file) => !isIgnored(withSlashes(relative(cwd, file))))
    .filter((file) => statOf(file)?.isFile())
    .sort();
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The text of a file, or undefined when it is in another encoding: writing it back would destroy its letters. */
function readText(file) {
  const bytes = readFileSync(file);
  try {
    return UTF8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** Checks the files one after another, in this thread or in a worker. */
export function checkFiles(files, rules, { cwd, fix }) {
  const linter = createVueLinter(rules, cwd);
  return files.map((file) => {
    let code = readText(file);
    if (code === undefined) {
      const message = "Parsing error: the file is not in UTF-8, so it was not checked";
      return { file, problems: [{ line: 1, column: 1, ruleId: null, severity: 2, message }], hash: "" };
    }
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
  const nameOf = (file) => withSlashes(relative(cwd, file));

  const changed = files.filter((file) => !clean[nameOf(file)] || clean[nameOf(file)] !== hash(readFileSync(file, "utf8")));
  const results = await checkInParallel(changed, rules, { cwd, fix, configFile });

  if (cacheFile && changed.length) {
    results.forEach(({ file, problems, hash: content }) => {
      clean[nameOf(file)] = problems.length ? undefined : content;
    });
    writeCache(cacheFile, { key, clean });
  }
  return results.filter(({ problems }) => problems.length)
    .map(({ file, problems }) => ({ file, problems }))
    .sort((a, b) => a.file < b.file ? -1 : 1);
}
