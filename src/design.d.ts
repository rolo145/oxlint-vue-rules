import type { VueRules } from "./index.js";

export function designRules(options: {
  /** The folder with the system's components. */
  components: URL | string;
  /** Classes only the system's components may use although a rule forbids them, as a regular expression without anchors. */
  allowedInComponents?: string;
  /** Beginnings of the theme variables allowed as colors in SVG. */
  svgTokens?: string[];
}): VueRules;
