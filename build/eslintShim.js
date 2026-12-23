// What eslint-plugin-vue and its parser take from ESLint. The build puts this in ESLint's place.
import { createRequire } from "node:module";
import { SourceCode } from "../src/engine/sourceCode.js";
import { coreRules } from "virtual:core-rules";

export { SourceCode };

export const builtinRules = {
  has: (name) => Object.hasOwn(coreRules, name),
  get: (name) => Object.hasOwn(coreRules, name) ? coreRules[name] : undefined,
};

export class Linter {
  getRules() {
    return builtinRules;
  }
}

export default { Linter, SourceCode, builtinRules, createRequire };
