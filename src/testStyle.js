/** How tests assert, as an oxlint JS plugin named "tests". */

const BOOLEANS = { true: "Use .toBeTruthy() instead of .toBe(true).", false: "Use .toBeFalsy() instead of .toBe(false)." };

const assertions = {
  meta: { type: "suggestion", schema: [] },
  create: (context) => ({
    CallExpression(node) {
      const name = node.callee.property?.name;
      const [argument] = node.arguments;
      // `raw`, so the string .toBe("true") is not reported
      if (name === "toBe" && Object.hasOwn(BOOLEANS, argument?.raw ?? "")) {
        context.report({ node, message: BOOLEANS[argument.raw] });
      } else if (name === "html" && !argument) {
        context.report({ node, message: "Assert via find(selector).exists(), not wrapper.html()." });
      }
    },
  }),
};

export default { meta: { name: "tests" }, rules: { assertions } };
