import { lintRules } from "./src/index.js";

export default lintRules({ gitignore: new URL(".gitignore", import.meta.url) });
