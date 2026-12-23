import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { vueRules } from "./index.js";
import { checkFiles } from "./vueLinter.js";

/** Checks a part of the project's .vue files. Rules are code, so the worker loads the project's config itself. */
const { files, cwd, fix, configFile } = workerData;
const { vue } = await import(pathToFileURL(configFile).href);
parentPort.postMessage(checkFiles(files, vue ?? vueRules(), { cwd, fix }));
