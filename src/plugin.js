import { coreRules } from "./vendor/vue.js";

/** Script rules oxlint does not have itself; it loads this file as a JS plugin named "shared". */

const RUNTIME_FLAGS = new Set(["client", "browser", "server", "nitro", "dev", "test", "prerender"]);
const NEEDS_CONTEXT = /^(?:use[A-Z]|on(?:Before|After)?(?:Mount|Mounted|Update|Updated|Unmount|Unmounted)$|(?:ref|shallowRef|customRef|computed|reactive|shallowReactive|readonly|shallowReadonly|toRefs?|watch|watchEffect|watchPostEffect|watchSyncEffect|effectScope|onScopeDispose|onActivated|onDeactivated|onErrorCaptured|onRenderTracked|onRenderTriggered|onServerPrefetch|inject|getCurrentInstance)$)/;

/** Same check as nuxt/prefer-import-meta. */
const preferImportMeta = {
  meta: { type: "suggestion", fixable: "code", schema: [] },
  create: (context) => ({
    MemberExpression(node) {
      const { object, property } = node;
      if (object.type === "Identifier" && object.name === "process" && property.type === "Identifier" && RUNTIME_FLAGS.has(property.name)) {
        context.report({
          node,
          message: `Replace \`process.${property.name}\` with \`import.meta.${property.name}\`.`,
          fix: (fixer) => fixer.replaceText(node, `import.meta.${property.name}`),
        });
      }
    },
  }),
};

/** Same check as nuxt/no-page-meta-runtime-values. */
const noPageMetaRuntimeValues = {
  meta: { type: "problem", schema: [] },
  create(context) {
    let pageMeta = null;
    let depth = 0;
    const eager = () => pageMeta !== null && depth === 0;
    const enter = () => {
      depth += pageMeta ? 1 : 0;
    };
    const exit = () => {
      depth -= pageMeta ? 1 : 0;
    };
    const report = (node, what) => eager() && context.report({
      node,
      message: `definePageMeta() is read at build time, before the component runs: ${what} is not available in it.`,
    });
    return {
      CallExpression(node) {
        const name = node.callee.type === "Identifier" ? node.callee.name : "";
        if (name === "definePageMeta" && !pageMeta) {
          pageMeta = node;
        } else if (NEEDS_CONTEXT.test(name)) {
          report(node, `${name}()`);
        }
      },
      "CallExpression:exit"(node) {
        if (node === pageMeta) {
          pageMeta = null;
          depth = 0;
        }
      },
      ArrowFunctionExpression: enter,
      "ArrowFunctionExpression:exit": exit,
      FunctionExpression: enter,
      "FunctionExpression:exit": exit,
      FunctionDeclaration: enter,
      "FunctionDeclaration:exit": exit,
      ThisExpression: (node) => report(node, "this"),
      AwaitExpression: (node) => report(node, "await"),
    };
  },
};

export default {
  meta: { name: "shared" },
  rules: {
    "no-implied-eval": coreRules["no-implied-eval"],
    "no-return-await": coreRules["no-return-await"],
    // oxlint has this one, but it also reports `for (let d = start; …; d.next())`.
    "prefer-const": coreRules["prefer-const"],
    "no-page-meta-runtime-values": noPageMetaRuntimeValues,
    "prefer-import-meta": preferImportMeta,
  },
};
