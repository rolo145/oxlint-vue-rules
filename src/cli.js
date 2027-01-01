#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { asInProject, findLinks, findVueFiles, GitError, isInside, leadsThroughLink, lintVueFiles, withSlashes } from "./vueLinter.js";

/**
 * vue-lint [--fix] [paths...]: oxlint for scripts and the Vue rules for templates, reported together.
 * The project's oxlint.config.ts exports the oxlint config, and as `vue` the rules for .vue files.
 */

const HELP = `Usage: vue-lint [options] [paths...]

Checks scripts with oxlint and .vue files with the Vue rules. Without paths it checks the whole project.
The rules are in oxlint.config.ts in the current folder.

Options:
  --fix          write the fixes
  --no-cache     check .vue files again that had no problem last time
  -h, --help     show this help
  -v, --version  show the version`;

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        fix: { type: "boolean", default: false },
        "no-cache": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    console.error(`vue-lint: ${error.message}\n\n${HELP}`);
    process.exit(2);
  }
}

const { values, positionals } = readArguments();
if (values.help) {
  console.log(HELP);
  process.exit(0);
}
if (values.version) {
  console.log(createRequire(import.meta.url)("../package.json").version);
  process.exit(0);
}

const MAX_FIX_PASSES = 10;
const cwd = process.cwd();
const configFile = ["oxlint.config.ts", "oxlint.config.js", "oxlint.config.mjs"].map((name) => join(cwd, name)).find((file) => existsSync(file));
if (!configFile) {
  console.error("vue-lint: no oxlint.config.ts in this folder.");
  process.exit(2);
}
const missing = (positionals.length ? positionals : ["."]).filter((path) => !existsSync(resolve(cwd, path)));
if (missing.length) {
  stop(`not found: ${missing.join(", ")}`);
}
const paths = positionals.length ? positionals.map((path) => asInProject(path, cwd)) : ["."];

/** Paths as the output shows them, the same on every system. */
const nameOf = (file) => withSlashes(relative(cwd, file));

/** A path as an ignore pattern that matches only this path. */
const asPattern = (file) => `/${nameOf(file).replace(/[\\*?[\]{}!# ]/g, "\\$&")}`;

/** What terminal codes may do here: reset, bold, dim, italic, underline and the sixteen colors, as oxlint writes them. */
const COLOR_CODES = new Set(["", "0", "1", "2", "3", "4", "22", "23", "24", "39", "49",
  ...[30, 40, 90, 100].flatMap((first) => Array.from({ length: 8 }, (_code, index) => String(first + index)))]);

/** Whether a terminal code only changes colors or weight. Anything else, such as hidden text (8), is shown as text. */
const isColor = (code) => code[0] === "\u001B" && code.slice(2, -1).split(";").every((part) => COLOR_CODES.has(part));

/**
 * Names in the checked code may hold codes that control the terminal, hide text or turn its direction: shows them as
 * text. Colors stay.
 */
function printable(text) {
  return text.replace(/[\p{Cc}\p{Cf}](?<color>\[[\d;]*m)?/gu, (found, color) => {
    if (found === "\n" || found === "\t" || (color && isColor(found))) {
      return found;
    }
    const [first] = found;
    const code = first.codePointAt(0).toString(16);
    return `${code.length < 3 ? `\\x${code.padStart(2, "0")}` : `\\u{${code}}`}${found.slice(first.length)}`;
  });
}

/** @param {string[]} [links] symbolic links; given only to fix, which does not write through them */
function runOxlint(links) {
  const oxlint = join(dirname(createRequire(import.meta.url).resolve("oxlint/package.json")), "bin/oxlint");
  // One line for a problem, as for templates. Without a format oxlint chooses one by where it runs: a terminal, CI, an AI agent.
  const options = ["-c", configFile, "--format=agent", "--no-error-on-unmatched-pattern"];
  if (links) {
    options.push("--fix", "--ignore-pattern=**/node_modules/**", ...links.map((link) => `--ignore-pattern=${asPattern(link)}`));
  }
  // An ignore pattern does not stop oxlint from following a link it was given by name.
  const checked = links ? paths.filter((path) => !leadsThroughLink(resolve(cwd, path), cwd)) : paths;
  if (!checked.length) {
    return { code: 0, output: "" };
  }
  // After "--" a file named like an option is still a file.
  const child = spawn(process.execPath, [oxlint, ...options, "--", ...checked], {
    cwd, stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(chunk));
  child.stderr.on("data", (chunk) => chunks.push(chunk));
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.on("close", (code) => done({ code: code ?? 2, output: printable(Buffer.concat(chunks).toString().replaceAll("\r\n", "\n")) }));
  });
}

/** A mistake in the project's config is the user's to fix: named in one line, without a stack. */
function stop(message) {
  console.error(`vue-lint: ${printable(message).replaceAll("\n", " ")}`);
  process.exit(2);
}

/** The files for the Vue rules, or the end with git's reason when they cannot be told from the ignored ones. */
function vueFilesOf(ignorePatterns, rules) {
  try {
    return findVueFiles(paths, cwd, ignorePatterns, { fix: values.fix, rules });
  } catch (error) {
    if (error instanceof GitError) {
      stop(error.message);
    }
    throw error;
  }
}

async function runVue() {
  const [{ vue, default: config }, { vueRules }] = await Promise.all([
    import(pathToFileURL(configFile).href).catch((error) => stop(`${relative(cwd, configFile)} cannot be read: ${error.message}`)),
    import("./index.js"),
  ]);
  if (!config) {
    stop(`${relative(cwd, configFile)} has no default export. It should end with: export default lintConfig();`);
  }
  return lintVueFiles(vueFilesOf(config.ignorePatterns, vue), vue ?? vueRules(), {
    cwd,
    fix: values.fix,
    configFile,
    cacheFile: values["no-cache"] ? undefined : join(cwd, "node_modules/.cache/vue-lint/clean.json"),
  }).catch((error) => {
    if (!/^Unknown rule: /.test(error.message)) {
      throw error;
    }
    return stop(`${error.message} in ${relative(cwd, configFile)}`);
  });
}

/** oxlint applies each fix once, and one fix often makes room for the next: repeats until nothing changes. */
async function fixScripts() {
  const links = findLinks(paths, cwd);
  const outside = links.filter((link) => !isInside(link, cwd));
  if (outside.length) {
    stop(`--fix does not write through symbolic links, and this one is outside the project: ${outside[0]}. Run vue-lint in its own folder.`);
  }
  // An ignore pattern cannot name these exactly, so oxlint would write through them.
  const odd = links.find((link) => /\\|\uFFFD|\s(?:\/|$)/.test(nameOf(link).replaceAll(/ (?=\/|$)/g, "_")));
  if (odd) {
    stop(`--fix does not write through symbolic links, and the name of this one cannot be left out: ${nameOf(odd)}. Rename or remove it.`);
  }
  let last = await runOxlint(links);
  for (let pass = 1; pass < MAX_FIX_PASSES && last.code === 1; pass++) {
    const next = await runOxlint(links);
    if (next.output === last.output) {
      break;
    }
    last = next;
  }
}

// Both write into the same .vue files when they fix, so the fixes come first, one after the other.
if (values.fix) {
  // Stops before anything is written when git does not say what it ignores.
  vueFilesOf([]);
  await fixScripts();
}
const [scripts, templates] = values.fix ?
  await runVue().then(async (found) => [await runOxlint(), found]) :
  await Promise.all([runOxlint(), runVue()]);

// oxlint reads the script of a .vue file too, so code it cannot read is reported by it and not a second time here.
const unreadable = new Set(scripts.output.split("\n").map((line) => /^(.+):\d+:\d+: error: /.exec(line)?.[1]).filter(Boolean).map((file) => file.replaceAll("\\", "/")));
const problems = templates.flatMap(({ file, problems: found }) => found.map((problem) => ({ file, ...problem })))
  .filter(({ file, message }) => !message.startsWith("Parsing error: ") || !unreadable.has(nameOf(file)));
process.exitCode = scripts.code > 1 ? scripts.code : scripts.code || problems.some(({ severity }) => severity === 2) ? 1 : 0;

// `vue-lint | head` stops reading early; that is not a failure.
process.stdout.on("error", (error) => {
  if (error.code !== "EPIPE") {
    throw error;
  }
});
for (const { file, line, column, ruleId, severity, message } of problems) {
  console.log(printable(`${nameOf(file)}:${line}:${column}: ${severity === 2 ? "error" : "warning"} ${message} (${ruleId ?? "syntax"})`.replace(/\r?\n/g, " ")));
}
if (scripts.code !== 0 || /warning/i.test(scripts.output)) {
  process.stdout.write(scripts.output);
}
if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? "" : "s"} in .vue files${problems.every(({ file }) => file.endsWith(".vue")) ? "" : " and scripts of designs"}.`);
}
