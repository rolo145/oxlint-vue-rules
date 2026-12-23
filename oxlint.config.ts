import { lintConfig, vueRules } from "./src/index.js";

export const vue = vueRules();

export default lintConfig({ ignore: ["src/vendor/**"] });
