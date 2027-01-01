/**
 * Spaces, tabs and blank lines that are content, not layout: in `<pre>` and `<textarea>` the page shows them, and in a
 * template string they are a part of its value. ESLint's line rules know only the strings in the script.
 */

const SHOWN_AS_WRITTEN = new Set(["pre", "textarea"]);
const KNOWN_BLOCKS = new Set(["template", "script", "style"]);

function findContent(sourceCode) {
  const ranges = [];
  const visit = (node, asWritten) => {
    if (node.type === "TemplateElement" || (asWritten && node.type === "VText")) {
      ranges.push(node.range);
    }
    const inside = asWritten || SHOWN_AS_WRITTEN.has(node.rawName);
    sourceCode.childNodes(node).forEach((child) => visit(child, inside));
  };
  const { templateBody } = sourceCode.ast;
  if (templateBody) {
    visit(templateBody, false);
  }
  // <docs>, <i18n>: only their own tools know the language. In Markdown two spaces at the end break the line.
  const blocks = sourceCode.parserServices.getDocumentFragment?.()?.children ?? [];
  blocks.filter(({ type, name }) => type === "VElement" && !KNOWN_BLOCKS.has(name))
    .forEach(({ startTag, endTag, range }) => ranges.push([startTag.range[1], endTag?.range[0] ?? range[1]]));
  return ranges;
}

const found = new WeakMap();

/** Looked up only when a rule reports something, once for a file. */
function contentOf(sourceCode) {
  if (!found.has(sourceCode)) {
    found.set(sourceCode, findContent(sourceCode));
  }
  return found.get(sourceCode);
}

/** The rule without what it reports inside content. */
export function keepContent(rule) {
  return {
    ...rule,
    create: (context) => rule.create({
      ...context,
      report: (problem) => {
        const { sourceCode } = context;
        const place = sourceCode.getIndexFromLoc(problem.loc.start ?? problem.loc);
        if (!contentOf(sourceCode).some(([start, end]) => place >= start && place < end)) {
          context.report(problem);
        }
      },
    }),
  };
}
