// A rule that reports, for each node, what `bun lint` knows of its type besides `flags`: see `describe`. For each call of `same()`
// it reports which of the arguments' types, symbols and constituents are one object.
//
// Its option says what it doesn't read: for a node, as its file, its lines and columns and its kind, the names of the facts, or
// none of them for all. `bun lint` doesn't run a rule in a file where it reads what isn't known.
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

const predicates = [
  "isUnion",
  "isIntersection",
  "isUnionOrIntersection",
  "isLiteral",
  "isStringLiteral",
  "isNumberLiteral",
  "isTypeParameter",
  "isIndexType",
];

// A module is named by its path.
const nameOf = name => name.replace(/^".*\/(\w+)"$/, '"$1"');

const symbolOf = symbol =>
  [symbol.name, symbol.getName(), symbol.escapedName, symbol.getEscapedName()].map(nameOf).join(" ");

const valueOf = value =>
  typeof value === "object" ? `${value.negative ? "-" : ""}${value.base10Value}n` : JSON.stringify(value);

// A type in a few words, for a type that another one refers to.
function brief(type) {
  const symbol = type.symbol?.escapedName;
  const named = type.intrinsicName ?? valueOf(type.value) ?? (symbol && nameOf(symbol)) ?? "?";
  return [named, ...predicates.filter(it => type[it]()).map(it => it.slice(2))].join("/");
}

// What a rule can read from `type`, each thing only if TypeScript has it: see `facts`. Those of `unread` aren't read.
function describe(checker, type, unread) {
  // TypeScript 6 and `bun lint` don't put the constituents of a union in the same order.
  const listOf = types => `[${types.map(brief).sort().join(", ")}]`;
  const returned = signatures => signatures.map(it => brief(it.getReturnType())).join(", ");
  const facts = {
    is: () =>
      predicates
        .filter(it => type[it]())
        .map(it => it.slice(2))
        .join("|"),
    // Rules test with `in` whether a type has these.
    in: () => ["types", "intrinsicName", "value"].filter(it => it in type).join(" "),
    types: () => (type.types === undefined ? "" : listOf(type.types)),
    intrinsicName: () => type.intrinsicName ?? "",
    aliasSymbol: () => (type.aliasSymbol === undefined ? "" : symbolOf(type.aliasSymbol)),
    value: () => valueOf(type.value) ?? "",
    symbol: () => (type.symbol === undefined ? "" : symbolOf(type.symbol)),
    isArrayType: () => (checker.isArrayType(type) ? "true" : ""),
    isTupleType: () => (checker.isTupleType(type) ? "true" : ""),
    calls: () => returned(type.getCallSignatures()),
    constructs: () => returned(type.getConstructSignatures()),
    // TypeScript has one object for each of these.
    differs: () =>
      [
        type.symbol === type.getSymbol() || "symbol",
        type.aliasSymbol === type.aliasSymbol || "aliasSymbol",
        type.types === type.types || "types",
        type.getCallSignatures() === type.getCallSignatures() || "calls",
        type.getCallSignatures()[0]?.getReturnType() === type.getCallSignatures()[0]?.getReturnType() || "returned",
        type.getConstructSignatures() === type.getConstructSignatures() || "constructs",
        typeof type.value !== "object" || type.value === type.value || "value",
      ]
        .filter(it => it !== true)
        .join(" "),
  };
  const said = Object.entries(facts).map(([name, read]) => [name, unread.includes(name) ? "refused" : read()]);
  return said
    .filter(it => it[1] !== "")
    .map(it => it.join(": "))
    .join("; ");
}

// For a name or a literal, where it is counts too.
function kindOf(node) {
  if (!["Identifier", "Literal", "JSXIdentifier", "PrivateIdentifier"].includes(node.type)) return node.type;
  const { parent } = node;
  const key = Object.keys(parent).find(key => key !== "parent" && [parent[key]].flat().includes(node));
  return `${node.type} in ${parent.type}.${key}`;
}

function answerFor(context, node) {
  const { getTypeAtLocation, program, esTreeNodeToTSNodeMap } = services(context);
  const checker = program.getTypeChecker();
  const { start, end } = node.loc;
  const range = `${start.line}:${start.column + 1}-${end.line}:${end.column + 1}`;
  const unread = context.options[0]?.[`${basename(context.filename)} ${range} ${kindOf(node)}`];
  // Without a name, the type of the node isn't asked for.
  if (unread?.length === 0) return "refused";
  const type = getTypeAtLocation(node);
  const again = checker.getTypeAtLocation(esTreeNodeToTSNodeMap.get(node));
  return (type === again ? "" : "not the checker's; ") + describe(checker, type, unread ?? []);
}

// Which of the types of `nodes` are one object, as a number for each: that of the first node whose type is the same object.
function sameOf(context, nodes) {
  const { getTypeAtLocation } = services(context);
  const numbersOf = things => things.map(it => (it === undefined ? "-" : things.indexOf(it))).join(",");
  // The last one is TypeScript's `errorType`: a statement has it.
  const types = [...nodes, nodes[0].parent.parent].map(getTypeAtLocation);
  const constituents = types.flatMap(it => it.types ?? [it]);
  const returned = types.flatMap(it => it.getCallSignatures().map(it => it.getReturnType()));
  return [
    `types ${numbersOf(types)}`,
    `symbols ${numbersOf(types.map(it => it.symbol))}`,
    `aliases ${numbersOf(types.map(it => it.aliasSymbol))}`,
    `constituents ${numbersOf(constituents)}`,
    `signatures ${numbersOf(types.flatMap(it => it.getCallSignatures()))}`,
    `returned ${numbersOf([...types, ...returned])}`,
  ].join("; ");
}

module.exports = {
  rules: {
    all: {
      meta: { schema: [{ type: "object" }] },
      create: context => ({
        "*"(node) {
          context.report({ node, message: `${kindOf(node)}: ${answerFor(context, node)}` });
        },
        "CallExpression[callee.name='same']"(node) {
          context.report({ node: node.callee, message: `same: ${sameOf(context, node.arguments)}` });
        },
      }),
    },
  },
};
