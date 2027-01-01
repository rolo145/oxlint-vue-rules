import { createRequire } from "node:module";

/**
 * Unused variables of a .vue script. oxlint does not report them in .vue files at all, because the template and the
 * styles may use what is at the top and oxlint does not read them. Follows typescript-eslint's no-unused-vars:
 * parameters count only after the last used one.
 */

const { version } = createRequire(import.meta.url)("../package.json");

const pascal = (name) => name.replace(/(?:^|-)(\w)/g, (_all, letter) => letter.toUpperCase());
const camel = (name) => name.replace(/-(\w)/g, (_all, letter) => letter.toUpperCase());

/** Names the template uses, and the styles in `v-bind()`. */
function namesOutsideScript({ templateBody }, document) {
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
  document?.children.filter(({ name }) => name === "style").forEach((style) => style.children.forEach(visit));
  return names;
}

const isWithin = (inner, outer) => inner.range[0] >= outer.range[0] && inner.range[1] <= outer.range[1];

/** `count += 1` and `count = count + 1` on a line of their own change the variable, nobody reads the result. */
function onlyChanges({ identifier }, variable) {
  for (let node = identifier; node?.parent; node = node.parent) {
    const { parent } = node;
    if (/Function/.test(node.type)) {
      return false;
    }
    if (parent.type === "ExpressionStatement") {
      const target = node.type === "AssignmentExpression" ? node.left : node.type === "UpdateExpression" ? node.argument : null;
      return target?.type === "Identifier" && target.name === variable.name;
    }
  }
  return false;
}

/** The variable's own declaration, when a use inside it does not count: a function that only calls itself. */
function ownBody({ type, node }) {
  if (["FunctionName", "Type", "ClassName", "TSEnumName"].includes(type)) {
    return node;
  }
  return type === "Variable" && /Function/.test(node.init?.type ?? "") ? node.init : null;
}

function isUsed(variable) {
  const bodies = variable.defs.map(ownBody).filter(Boolean);
  return variable.references.some((reference) => (reference.isRead() || reference.isTypeReference) &&
    !bodies.some((body) => isWithin(reference.identifier, body)) && !onlyChanges(reference, variable));
}

/** Scopes whose names describe something instead of holding a value: `(name: string) => void`, `[K in Keys]`, enum members. */
const DESCRIBING = new Set(["function-type", "function-expression-name", "mappedType", "tsEnum", "tsModule", "global"]);

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

/** Also for a name deep in a pattern: `export const { a: [b] } = c()`. */
function isExported({ defs }) {
  return defs.some(({ node }) => /^Export/.test((node.type === "VariableDeclarator" ? node.parent : node).parent?.type ?? ""));
}

/** A class has its name a second time in its own scope, for the code inside. What uses the class is counted outside. */
const isOwnName = ({ identifiers }, { type, block }) => type === "class" && identifiers[0] === block.id;

/** Whether a parameter is left alone: `this`, a setter's, a signature without a body, or one before a used parameter. */
function isKeptParameter({ name, node }, scope) {
  if (name.name === "this" || !FUNCTIONS.has(node.type) || name.parent.type === "TSParameterProperty" || node.parent.kind === "set") {
    return true;
  }
  if (name.parent !== node) {
    return false;
  }
  const later = node.params.slice(node.params.indexOf(name) + 1);
  return scope.variables.some((other) => other.defs[0]?.type === "Parameter" && isUsed(other) &&
    later.some(({ range }) => other.identifiers[0].range[0] >= range[0] && other.identifiers[0].range[1] <= range[1]));
}

const allScopes = (scope) => [scope, ...scope.childScopes.flatMap(allScopes)];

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
      const ignoredArgument = new RegExp(context.options[0]?.argsIgnorePattern ?? "$^", "u");
      const { scopeManager, parserServices } = context.sourceCode;
      const usedOutside = namesOutsideScript(program, parserServices.getDocumentFragment?.());

      const isFine = (variable, scope) => {
        const [definition] = variable.defs;
        if (!definition || isOwnName(variable, scope) || isUsed(variable)) {
          return true;
        }
        if (definition.type === "Parameter") {
          return ignoredArgument.test(variable.name) || isKeptParameter(definition, scope);
        }
        return scope.type === "module" && (isExported(variable) || usedOutside.has(variable.name));
      };

      for (const scope of allScopes(scopeManager.globalScope).filter(({ type }) => !DESCRIBING.has(type))) {
        for (const variable of scope.variables.filter((one) => !isFine(one, scope))) {
          const written = variable.references.filter((reference) => reference.isWrite() && !reference.init);
          context.report({
            node: written.at(-1)?.identifier ?? variable.identifiers[0],
            message: `'${variable.name}' is ${written.length ? "assigned a value" : "defined"} but never used.`,
          });
        }
      }
    },
  }),
};

export const vueScriptPlugin = { meta: { name: "@roland.botka/oxlint-vue-rules/script", version }, rules: { "no-unused-vars": noUnusedVars } };
