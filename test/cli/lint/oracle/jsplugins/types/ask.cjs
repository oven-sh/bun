// A rule that reports, for each node, `type.flags` and the name of `type.getSymbol()`. Its option lists the nodes that it doesn't
// ask about, each as its file, its lines and columns and its kind: `bun lint` doesn't run a rule in a file where it asks for what
// isn't known.
const { basename } = require("node:path");

// This is what `getParserServices` in @typescript-eslint/utils does.
function services(context) {
  const services = context.sourceCode.parserServices;
  if (services?.esTreeNodeToTSNodeMap == null || services.tsNodeToESTreeNodeMap == null || services.program == null) {
    throw new Error(
      "You have used a rule which requires type information, but don't have parserOptions set to generate type information for this file.",
    );
  }
  return services;
}

// For a name or a literal, where it is counts too.
function kindOf(node) {
  if (!["Identifier", "Literal", "JSXIdentifier", "PrivateIdentifier"].includes(node.type)) return node.type;
  const { parent } = node;
  const key = Object.keys(parent).find(key => key !== "parent" && [parent[key]].flat().includes(node));
  return `${node.type} in ${parent.type}.${key}`;
}

function answerFor(context, node) {
  const { getTypeAtLocation } = services(context);
  const { start, end } = node.loc;
  const range = `${start.line}:${start.column + 1}-${end.line}:${end.column + 1}`;
  const where = `${basename(context.filename)} ${range} ${kindOf(node)}`;
  if (context.options[0]?.includes(where)) return "refused";
  try {
    const type = getTypeAtLocation(node);
    // A module is named by its path.
    const name = type.getSymbol()?.name.replace(/^".*\/(\w+)"$/, '"$1"');
    return name === undefined ? String(type.flags) : `${type.flags} ${name}`;
  } catch (error) {
    // TypeScript itself, for a file that's a module.
    if (error instanceof TypeError && node.type === "Program") return "throws";
    throw error;
  }
}

module.exports = {
  rules: {
    all: {
      meta: { schema: [{ type: "array" }] },
      create: context => ({
        "*"(node) {
          context.report({ node, message: `${kindOf(node)}: ${answerFor(context, node)}` });
        },
      }),
    },
  },
};
