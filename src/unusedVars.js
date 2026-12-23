import { createRequire } from "node:module";

/**
 * Unused variables at the top of a .vue script. oxlint does not report them, because the template may use them and
 * oxlint does not read it. Variables inside functions are oxlint's.
 */

const { version } = createRequire(import.meta.url)("../package.json");

const pascal = (name) => name.replace(/(?:^|-)(\w)/g, (_all, letter) => letter.toUpperCase());
const camel = (name) => name.replace(/-(\w)/g, (_all, letter) => letter.toUpperCase());

function templateNames(templateBody) {
  const names = new Set();
  const visit = (node) => {
    if (node.type === "VElement") {
      const [name] = node.rawName.split(".");
      [name, camel(name), pascal(name)].forEach((form) => names.add(form));
      node.startTag.attributes.forEach((attribute) => {
        if (attribute.directive) {
          names.add(`v${pascal(attribute.key.name.name)}`);
          [attribute.key.argument, attribute.value].forEach((part) => part?.references?.forEach(({ id }) => names.add(id.name)));
          // :title without a value reads the variable title
          if (attribute.key.name.name === "bind" && attribute.key.argument?.type === "VIdentifier" && !attribute.value?.expression) {
            names.add(camel(attribute.key.argument.rawName));
          }
        } else if (attribute.key.name === "ref" && attribute.value) {
          names.add(attribute.value.value);
        }
      });
      node.children.forEach(visit);
    } else if (node.type === "VExpressionContainer") {
      node.references.forEach(({ id }) => names.add(id.name));
    }
  };
  if (templateBody) {
    visit(templateBody);
  }
  return names;
}

function isUsed(variable) {
  return variable.references.some((reference) => {
    const { identifier } = reference;
    // `count += 1` and `count++` on their own line change the variable, nobody reads it
    const onlyChanged = reference.isWrite() && identifier.parent?.parent?.type === "ExpressionStatement";
    const inItself = variable.defs.some(({ type, node }) => ["FunctionName", "Type", "ClassName"].includes(type) &&
      identifier.range[0] >= node.range[0] && identifier.range[1] <= node.range[1]);
    return !inItself && !onlyChanged && (reference.isRead() || reference.isTypeReference);
  });
}

const noUnusedVars = {
  meta: {
    type: "problem",
    schema: [{
      type: "object",
      properties: { argsIgnorePattern: { type: "string" } },
      additionalProperties: false,
    }],
  },
  create: (context) => ({
    Program(program) {
      const { scopeManager } = context.sourceCode;
      const scope = scopeManager.globalScope?.childScopes.find(({ type }) => type === "module");
      if (!scope) {
        return;
      }
      const used = templateNames(program.templateBody);
      for (const variable of scope.variables) {
        const [definition] = variable.defs;
        const exported = variable.identifiers.some(({ parent }) => /^Export/.test(parent?.parent?.type ?? "") || /^Export/.test(parent?.parent?.parent?.type ?? ""));
        if (!definition || exported || used.has(variable.name) || isUsed(variable)) {
          continue;
        }
        const written = variable.references.filter((reference) => reference.isWrite() && !reference.init);
        const done = written.length ? "assigned a value" : "defined";
        context.report({
          node: written.at(-1)?.identifier ?? variable.identifiers[0],
          message: `'${variable.name}' is ${done} but never used.`,
        });
      }
    },
  }),
};

export const vueScriptPlugin = { meta: { name: "@rolo145/vue-lint-rules/script", version }, rules: { "no-unused-vars": noUnusedVars } };
