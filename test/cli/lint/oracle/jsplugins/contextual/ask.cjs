// A rule that reports, for each `Literal` that is a string and each `JSXText`, what `checker.getContextualType()` says. As many
// rules do, it uses types only if there are any.

// The members of a union are in no order.
const memberOf = type => (type.isStringLiteral() || typeof type.value === "number" ? JSON.stringify(type.value) : "?");
function describe(type) {
  if (type === undefined) return "none";
  if (type.isStringLiteral()) return JSON.stringify(type.value);
  return type.isUnion() ? `union(${type.types.map(memberOf).sort().join(" | ")})` : "other";
}

module.exports = {
  rules: {
    all: {
      create(context) {
        const { program, esTreeNodeToTSNodeMap } = context.sourceCode.parserServices;
        if (!program) return {};
        const checker = program.getTypeChecker();
        const report = node =>
          context.report({ node, message: describe(checker.getContextualType(esTreeNodeToTSNodeMap.get(node))) });
        return {
          Literal(node) {
            if (typeof node.value === "string") report(node);
          },
          JSXText: report,
        };
      },
    },
  },
};
