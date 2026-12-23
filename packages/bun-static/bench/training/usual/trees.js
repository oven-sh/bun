// A parser, classes with methods of the same names, and errors.

import { pick, repeat, text } from "../common.js";

class Failure extends Error {
  name = "Failure";
  constructor(message, at) {
    super(message + " at " + at);
    this.at = at;
  }
}
class Node {
  static #count = 0;
  #id = Node.#count++;
  parent = null;
  constructor(token, ...children) {
    ((this.token = token), (this.children = children), (this.type = new.target.name));
    for (const child of children) child.parent = this;
  }
  get depth() {
    return 1 + Math.max(0, ...this.children.map(child => child.depth));
  }
  set label(value) {
    this.token.label = value + this.#id;
  }
  *[Symbol.iterator]() {
    yield this;
    for (const child of this.children) yield* child;
  }
  accept(visitor, state) {
    return visitor["visit" + this.type]?.(this, state, this.parent);
  }
  toJSON() {
    return { type: this.type, children: this.children };
  }
}
class Literal extends Node {
  evaluate() {
    return +this.token.text;
  }
  print(out, indent) {
    out.push(" ".repeat(indent) + this.token.text);
  }
}
class Name extends Literal {
  evaluate(scope) {
    if (!(this.token.text in scope)) throw new Failure(JSON.stringify(this.token.text), this.token.start);
    return scope[this.token.text];
  }
}
const OPERATORS = { "+": (a, b) => a + b, "*": (a, b) => a * b, "<": (a, b) => a < b, "=": (a, b) => a == b };
class Binary extends Node {
  evaluate(scope) {
    const [left, right] = this.children;
    return OPERATORS[this.token.text](left.evaluate(scope), right.evaluate(scope));
  }
  print(out, indent, step, brackets) {
    out.push(brackets[0]);
    this.children.forEach(child => child.print(out, indent + step, step, brackets));
    out.push(this.token.text, brackets[1]);
  }
  toJSON() {
    return { ...super.toJSON(), operator: this.token.text };
  }
}

const RULES = Object.entries({ number: /\d+(\.\d+)?/y, name: /[^\s\d+*<=()]+/y, sign: /[+*<=()]/y });
function* tokensOf(source) {
  for (let at = 0; at < source.length;) {
    if (source.charCodeAt(at) <= 32 || source[at] === ";") {
      at++;
      continue;
    }
    for (const [kind, pattern] of RULES) {
      pattern.lastIndex = at;
      const match = pattern.exec(source);
      if (match) yield { kind, text: match[0], start: match.index, end: (at = pattern.lastIndex) };
    }
  }
}
function parse(tokens) {
  const token = tokens.shift();
  const left = token.text === "(" ? parse(tokens) : new (token.kind === "name" ? Name : Literal)(token);
  const next = tokens.shift();
  return Object.hasOwn(OPERATORS, next?.text) ? new Binary(next, left, parse(tokens)) : left;
}

const visitors = [
  { visitName: (node, seen) => seen.add(node.token.text), visitBinary: node => (node.label = node.type) },
  { visitLiteral: (node, seen, parent) => seen.has(parent) || (node.isFirst = parent?.children.indexOf(node) === 0) },
];
await repeat(300, n => {
  const tree = parse([...tokensOf("(a + " + n / 4 + ") * (b < 2) = " + "a + ".repeat(n % 9) + text(n))]);
  const [out, seen] = [[], new Set()];
  for (const node of tree) visitors.forEach(visitor => node.accept(visitor, seen));
  tree.print(out, tree.depth, 2, "()");
  try {
    tree.evaluate(Object.assign(Object.create({ a: pick([n, text(n), null], n) }), { b: out.join("\n") }));
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    if (n % 16 === 2) out.push(error.stack.split("\n")[0], error.message);
  } finally {
    out.length = JSON.stringify(tree).length % 3;
  }
});
