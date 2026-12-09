"use strict";
// Visits the nodes of a syntax tree. Names that are neither variables nor values are left out.
const CHILDREN = {
  body: "Program BlockStatement StaticBlock ClassBody LabeledStatement",
  expression: "ExpressionStatement ChainExpression",
  argument: "ReturnStatement ThrowStatement YieldExpression AwaitExpression SpreadElement RestElement UnaryExpression UpdateExpression",
  "test consequent alternate": "IfStatement ConditionalExpression",
  "object body": "WithStatement",
  "discriminant cases": "SwitchStatement",
  "test consequent": "SwitchCase",
  "block handler finalizer": "TryStatement",
  "param body": "CatchClause",
  "test body": "WhileStatement DoWhileStatement",
  "init test update body": "ForStatement",
  "left right body": "ForInStatement ForOfStatement",
  declarations: "VariableDeclaration",
  "id init": "VariableDeclarator",
  "params body": "FunctionDeclaration FunctionExpression ArrowFunctionExpression",
  "superClass body": "ClassDeclaration ClassExpression",
  elements: "ArrayExpression ArrayPattern",
  properties: "ObjectExpression ObjectPattern",
  "left right": "BinaryExpression LogicalExpression AssignmentExpression AssignmentPattern",
  expressions: "SequenceExpression",
  "quasis expressions": "TemplateLiteral",
  "tag quasi": "TaggedTemplateExpression",
  "callee arguments": "CallExpression NewExpression",
  "object [property]": "MemberExpression",
  "[key] value": "Property MethodDefinition PropertyDefinition",
  "source options": "ImportExpression",
  "specifiers source": "ImportDeclaration",
  "declaration source": "ExportNamedDeclaration ExportDefaultDeclaration ExportAllDeclaration",
  "": "EmptyStatement BreakStatement ContinueStatement DebuggerStatement Identifier PrivateIdentifier Literal ThisExpression Super " +
    "MetaProperty TemplateElement ImportSpecifier ImportDefaultSpecifier ImportNamespaceSpecifier",
};

const base = {};
for (const [names, types] of Object.entries(CHILDREN)) {
  const visit = (node, state, next) => {
    for (const name of names.split(" ")) {
      const child = name.startsWith("[") ? node.computed && node[name.slice(1, -1)] : node[name];
      for (const each of Array.isArray(child) ? child : [child]) if (each) next(each, state);
    }
  };
  for (const type of types.split(" ")) base[type] = visit;
}

function recursive(node, state, visitors) {
  const next = (node, state) => (visitors[node.type] ?? base[node.type])(node, state, next);
  next(node, state);
}

function simple(node, visitors) {
  const next = node => {
    base[node.type](node, undefined, next);
    visitors[node.type]?.(node);
  };
  next(node);
}

function ancestor(node, visitors) {
  const above = [];
  const next = node => {
    above.push(node);
    base[node.type](node, undefined, next);
    visitors[node.type]?.(node, above, above);
    above.pop();
  };
  next(node);
}

module.exports = { base, recursive, simple, ancestor };
