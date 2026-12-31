/** Whether `v-model="name"` writes to the variable itself; `v-model="name.field"` changes only what it holds. */
function modelTarget(attribute) {
  const expression = attribute.directive && attribute.key.name.name === "model" ? attribute.value?.expression : null;
  let target = expression;
  while (/^TS(?:As|NonNull|Satisfies|TypeAssertion)/.test(target?.type ?? "")) {
    target = target.expression;
  }
  return target?.type === "Identifier" ? target : null;
}

/** The names the template writes to: `@click="open = true"`, `:ref="(el) => { box = el; }"`, `v-model="name"`. */
function writtenNames(templateBody) {
  const written = [];
  const collect = (container) => container?.references?.forEach(({ id, mode, variable }) => {
    if (mode !== "r" && !variable) {
      written.push(id);
    }
  });
  const visit = (node) => {
    if (node.type === "VElement") {
      node.startTag.attributes.forEach((attribute) => {
        collect(attribute.directive ? attribute.key.argument : null);
        collect(attribute.value);
        const target = modelTarget(attribute);
        // A v-for variable of the same name is the one meant.
        if (target && attribute.value.references.some(({ id, variable }) => id === target && !variable)) {
          written.push(target);
        }
      });
      node.children.forEach(visit);
    } else {
      collect(node);
    }
  };
  visit(templateBody);
  return written;
}

/**
 * Adds the template's writes to the script's variables. The parser keeps the two apart, so a rule such as prefer-const
 * would take a variable only the template changes for a constant, and its fix would break the component.
 */
export function addTemplateWrites(scopeManager, templateBody) {
  const module = scopeManager.scopes.find(({ type }) => type === "module");
  if (!module || !templateBody) {
    return;
  }
  for (const identifier of writtenNames(templateBody)) {
    const variable = module.set.get(identifier.name);
    variable?.references.push({
      identifier,
      // Not the scope of the declaration: these can never be joined.
      from: null,
      resolved: variable,
      init: false,
      isRead: () => false,
      isReadOnly: () => false,
      isReadWrite: () => false,
      isWrite: () => true,
      isWriteOnly: () => true,
    });
  }
}
