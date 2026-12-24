import type { VueRules } from "./index.js";

export type Problem = { line: number; column: number; ruleId: string | null; severity: 1 | 2; message: string };

export function createVueLinter(rules: VueRules, cwd?: string): {
  /** Problems in one file's text, such as text not saved yet. */
  lintText: (code: string, file: string) => Problem[];
  /** The text with every fix the rules offer, or as it was when a rule fails on it. */
  fixText: (code: string, file: string) => string;
};
