import type { OxlintConfig } from "oxlint";

/** One entry of an ESLint flat config. */
export type VueRules = {
  files?: string[];
  plugins?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  linterOptions?: { noInlineConfig?: boolean };
  settings?: Record<string, unknown>;
}[];

export function lintConfig(options?: {
  /** Whether tests follow the assertion style; false by default. */
  tests?: boolean;
  /** Whether the code style is checked, not only mistakes; true by default. */
  style?: boolean;
  /** More files to leave out, as in .gitignore; what git ignores is never linted. */
  ignore?: string[];
  /** What only this project needs. */
  overrides?: OxlintConfig["overrides"];
}): OxlintConfig;

/** The rules for the template and the whole .vue file, with the project's own rules after them. */
export function vueRules(own?: VueRules, options?: {
  /** Whether the code style is checked, not only mistakes; true by default. */
  style?: boolean;
}): VueRules;
