/**
 * Comments that switch rules off: `eslint-disable`, `eslint-enable`, `eslint-disable-line` and
 * `eslint-disable-next-line`, or the same with `oxlint-`, in the script and in HTML comments. What follows ` -- ` is
 * the reason, and no rule names mean every rule.
 */

const DIRECTIVE = /^\s*(?:eslint|oxlint)-(disable-next-line|disable-line|disable|enable)(?:\s+([\s\S]*))?$/;

function readDirective(comment) {
  const match = DIRECTIVE.exec(comment.value.split(/\s-{2,}\s/)[0]);
  if (!match) {
    return null;
  }
  const [, kind, names = ""] = match;
  return { kind, rules: names.split(/[\s,]+/).filter(Boolean), loc: comment.loc };
}

const isBefore = (a, b) => a.line < b.line || (a.line === b.line && a.column <= b.column);

export function readDirectives(ast) {
  const comments = [...ast.comments ?? [], ...ast.templateBody?.comments ?? []];
  return comments.map(readDirective).filter(Boolean)
    .sort((a, b) => isBefore(a.loc.start, b.loc.start) ? -1 : 1);
}

export function isDisabled(directives, ruleId, place) {
  let off = false;
  for (const { kind, rules, loc } of directives) {
    if (rules.length && !rules.includes(ruleId)) {
      continue;
    }
    if (kind === "disable-line" ? loc.start.line === place.line : kind === "disable-next-line" && loc.end.line + 1 === place.line) {
      return true;
    }
    if ((kind === "disable" || kind === "enable") && isBefore(loc.start, place)) {
      off = kind === "disable";
    }
  }
  return off;
}
