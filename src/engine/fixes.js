/** The object a rule's fix function gets, and applying what it returned. */

export const fixer = {
  insertTextAfter: (node, text) => fixer.insertTextAfterRange(node.range, text),
  insertTextAfterRange: (range, text) => ({ range: [range[1], range[1]], text }),
  insertTextBefore: (node, text) => fixer.insertTextBeforeRange(node.range, text),
  insertTextBeforeRange: (range, text) => ({ range: [range[0], range[0]], text }),
  replaceText: (node, text) => fixer.replaceTextRange(node.range, text),
  replaceTextRange: (range, text) => ({ range, text }),
  remove: (node) => fixer.removeRange(node.range),
  removeRange: (range) => ({ range, text: "" }),
};

/** One rule may return several changes; they are applied together as one. */
export function mergeFixes(returned, code) {
  if (!returned) {
    return null;
  }
  if (!returned[Symbol.iterator]) {
    return returned;
  }
  const fixes = [...returned].filter(Boolean).sort((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1]);
  if (fixes.length < 2) {
    return fixes[0] ?? null;
  }
  const start = fixes[0].range[0];
  let end = start;
  let text = "";
  for (const fix of fixes) {
    if (fix.range[0] < end) {
      throw new Error("Fixes of one problem overlap.");
    }
    text += code.slice(end, fix.range[0]) + fix.text;
    [, end] = fix.range;
  }
  return { range: [start, end], text };
}

/** Applies the fixes that do not touch each other; the next pass takes the rest. */
export function applyFixes(code, fixes) {
  let output = "";
  let end = 0;
  let last = -1;
  for (const { range, text } of [...fixes].sort((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1])) {
    if (range[0] > last) {
      output += code.slice(end, range[0]) + text;
      [, end] = range;
      last = end;
    }
  }
  return output + code.slice(end);
}
