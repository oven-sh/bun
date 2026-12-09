// From Bun's src/js/internal/repl/await by tools/port-node.ts
"use strict";
var parser = require("internal/estree").Parser, walk = require("internal/estree-walk"), { Recoverable } = require("repl");
function isTopLevelDeclaration(state) {
  return state.ancestors[state.ancestors.length - 2] === state.body;
}
var noop = () => {}, visitorsWithoutAncestors = {
  ClassDeclaration(node, state, c) {
    if (isTopLevelDeclaration(state))
      state.prepend(node, `${node.id.name}=`), state.hoistedDeclarationStatements.push(`let ${node.id.name}; `);
    walk.base.ClassDeclaration(node, state, c);
  },
  ForOfStatement(node, state, c) {
    if (node.await === !0)
      state.containsAwait = !0;
    walk.base.ForOfStatement(node, state, c);
  },
  FunctionDeclaration(node, state, c) {
    state.prepend(node, `this.${node.id.name} = ${node.id.name}; `), state.hoistedDeclarationStatements.push(`var ${node.id.name}; `);
  },
  FunctionExpression: noop,
  ArrowFunctionExpression: noop,
  MethodDefinition: noop,
  AwaitExpression(node, state, c) {
    state.containsAwait = !0, walk.base.AwaitExpression(node, state, c);
  },
  ReturnStatement(node, state, c) {
    state.containsReturn = !0, walk.base.ReturnStatement(node, state, c);
  },
  VariableDeclaration(node, state, c) {
    let variableKind = node.kind, isIterableForDeclaration = ["ForOfStatement", "ForInStatement"].includes(state.ancestors[state.ancestors.length - 2].type);
    if (variableKind === "var" || isTopLevelDeclaration(state)) {
      let registerVariableDeclarationIdentifiers = function(node) {
        switch (node.type) {
          case "Identifier":
            variableIdentifiersToHoist[variableKind === "var" ? 0 : 1][1].push(node.name);
            break;
          case "ObjectPattern":
            node.properties.forEach((property) => {
              registerVariableDeclarationIdentifiers(property.value || property.argument);
            });
            break;
          case "ArrayPattern":
            node.elements.forEach((element) => {
              registerVariableDeclarationIdentifiers(element);
            });
            break;
        }
      };
      if (state.replace(node.start, node.start + variableKind.length + (isIterableForDeclaration ? 1 : 0), variableKind === "var" && isIterableForDeclaration ? "" : "void" + (node.declarations.length === 1 ? "" : " (")), !isIterableForDeclaration) {
        if (node.declarations.forEach((decl) => {
          state.prepend(decl, "("), state.append(decl, decl.init ? ")" : "=undefined)");
        }), node.declarations.length !== 1)
          state.append(node.declarations[node.declarations.length - 1], ")");
      }
      let variableIdentifiersToHoist = [
        ["var", []],
        ["let", []]
      ];
      node.declarations.forEach((decl) => {
        registerVariableDeclarationIdentifiers(decl.id);
      }), variableIdentifiersToHoist.forEach(({ 0: kind, 1: identifiers }) => {
        if (identifiers.length > 0)
          state.hoistedDeclarationStatements.push(`${kind} ${identifiers.join(", ")}; `);
      });
    }
    walk.base.VariableDeclaration(node, state, c);
  }
}, visitors = {};
for (let nodeType of Object.keys(walk.base)) {
  let callback = visitorsWithoutAncestors[nodeType] || walk.base[nodeType];
  visitors[nodeType] = (node, state, c) => {
    let isNew = node !== state.ancestors[state.ancestors.length - 1];
    if (isNew)
      state.ancestors.push(node);
    if (callback(node, state, c), isNew)
      state.ancestors.pop();
  };
}
var kParenMessageRe = / \([^)]+\)/;
function processTopLevelAwait(src) {
  let wrapped = `(async () => { ${src} })()`, wrappedArray = wrapped.split(""), root;
  try {
    root = parser.parse(wrapped, { ecmaVersion: "latest" });
  } catch (e) {
    if (e.message.startsWith("Unterminated "))
      throw new Recoverable(e);
    let awaitPos = src.indexOf("await"), errPos = e.pos - 15;
    if (awaitPos > errPos)
      return null;
    if (errPos === awaitPos + 6 && e.message.includes("Expecting Unicode escape sequence"))
      return null;
    if (errPos === awaitPos + 7 && e.message.includes("Unexpected token"))
      return null;
    let line = e.loc.line, column = line === 1 ? e.loc.column - 15 : e.loc.column, message = `
` + src.split(`
`, line)[line - 1] + `
` + " ".repeat(column) + `^

` + kParenMessageRe[Symbol.replace](e.message, "");
    if (message.endsWith("Unexpected token"))
      message += " '" + (src[e.pos - 15] ?? src[src.length - 1]) + "'";
    throw SyntaxError(message);
  }
  let body = root.body[0].expression.callee.body, state = {
    body,
    ancestors: [],
    hoistedDeclarationStatements: [],
    replace(from, to, str) {
      for (let i = from;i < to; i++)
        wrappedArray[i] = "";
      if (from === to)
        str += wrappedArray[from];
      wrappedArray[from] = str;
    },
    prepend(node, str) {
      wrappedArray[node.start] = str + wrappedArray[node.start];
    },
    append(node, str) {
      wrappedArray[node.end - 1] += str;
    },
    containsAwait: !1,
    containsReturn: !1
  };
  if (walk.recursive(body, state, visitors), !state.containsAwait || state.containsReturn)
    return null;
  for (let i = body.body.length - 1;i >= 0; i--) {
    let node = body.body[i];
    if (node.type === "EmptyStatement")
      continue;
    if (node.type === "ExpressionStatement")
      state.prepend(node.expression, "{ value: ("), state.prepend(node, "return "), state.append(node.expression, ") }");
    break;
  }
  return state.hoistedDeclarationStatements.join("") + wrappedArray.join("");
}
var in_default = {
  processTopLevelAwait
};
module.exports = in_default;

// From src/js/internal/repl/await.ts:
// Port of Node.js lib/internal/repl/await.js (v26.3.0)
// Attribution: This module is derived from code originating from Node.js,
// licensed under the Node.js contributors' MIT license.
