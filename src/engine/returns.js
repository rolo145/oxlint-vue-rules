/**
 * Whether a function can reach its end without `return` or `throw`. Two rules ask this through ESLint's code path
 * events; `emitPaths` answers them with one segment per function, which is all they look at.
 */

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);
const ENDLESS = (test) => !test || (test.type === "Literal" && Boolean(test.value));

const DEAD = { goesOn: false, breaks: new Set() };
const through = (goesOn = true, breaks = new Set()) => ({ goesOn, breaks });

function join(flows, goesOn) {
  return through(goesOn, new Set(flows.flatMap(({ breaks }) => [...breaks])));
}

function sequence(statements) {
  const flows = [];
  for (const statement of statements) {
    flows.push(flowOf(statement));
    if (!flows.at(-1).goesOn) {
      return join(flows, false);
    }
  }
  return join(flows, true);
}

/** A loop or a switch takes the breaks without a label; it goes on after one. */
function afterBreaks({ breaks }, goesOn, label = "") {
  const outer = new Set(breaks);
  const left = outer.delete(label);
  return through(goesOn || left, outer);
}

const FLOWS = {
  ReturnStatement: () => DEAD,
  ThrowStatement: () => DEAD,
  ContinueStatement: () => DEAD,
  BreakStatement: ({ label }) => through(false, new Set([label?.name ?? ""])),
  BlockStatement: ({ body }) => sequence(body),
  IfStatement({ consequent, alternate }) {
    const flows = [flowOf(consequent), alternate ? flowOf(alternate) : through()];
    return join(flows, flows.some(({ goesOn }) => goesOn));
  },
  LabeledStatement: ({ label, body }) => {
    const flow = flowOf(body);
    return afterBreaks(flow, flow.goesOn, label.name);
  },
  SwitchStatement({ cases }) {
    const flows = cases.map(({ consequent }) => sequence(consequent));
    const skipped = cases.every(({ test }) => test);
    return afterBreaks(join(flows, false), skipped || flows.at(-1).goesOn);
  },
  WhileStatement: ({ test, body }) => afterBreaks(flowOf(body), !ENDLESS(test)),
  ForStatement: ({ test, body }) => afterBreaks(flowOf(body), !ENDLESS(test)),
  ForInStatement: ({ body }) => afterBreaks(flowOf(body), true),
  ForOfStatement: ({ body }) => afterBreaks(flowOf(body), true),
  DoWhileStatement({ test, body }) {
    const flow = flowOf(body);
    return afterBreaks(flow, flow.goesOn && !ENDLESS(test));
  },
  TryStatement({ block, handler, finalizer }) {
    const flows = [flowOf(block), ...handler ? [flowOf(handler.body)] : []];
    const last = finalizer ? flowOf(finalizer) : through();
    return last.goesOn ? join([...flows, last], flows.some(({ goesOn }) => goesOn)) : last;
  },
};

function flowOf(statement) {
  return FLOWS[statement.type]?.(statement) ?? through();
}

export function emitPaths(node, phase, call) {
  if (!FUNCTIONS.has(node.type)) {
    return;
  }
  if (phase === "enter") {
    const segment = { reachable: node.body.type !== "BlockStatement" || flowOf(node.body).goesOn, prevSegments: [] };
    call("onCodePathStart", { currentSegments: [segment] }, node);
    call("onCodePathSegmentStart", segment, node);
  } else {
    call("onCodePathSegmentEnd", null, node);
    call("onCodePathEnd", null, node);
  }
}
