// Names that seem to be put together from constants, and instances with gaps.

import { deepStrictEqual } from "node:assert";
import { inspect } from "node:util";

function attempt(action) {
  try {
    console.log(action());
  } catch (error) {
    console.log(error.name);
  }
}

function tooEarly() {
  const name = `${LATE}/name`;
  return name;
}
function unset() {
  const name = `${hoisted}/name`;
  return name;
}
attempt(tooEarly);
attempt(unset);
const LATE = "late";
var hoisted = "hoisted";
attempt(tooEarly);
attempt(unset);

let changed = "before";
function current() {
  const name = `${changed}/name`;
  return name;
}
attempt(current);
changed = { toString: () => (console.log("converted"), "after") };
attempt(current);

function given(prefix) {
  const before = `${prefix}/name`;
  var prefix = "declared";
  const after = `${prefix}/name`;
  return [before, after].join();
}
attempt(() => given("given"));

const PREFIX = "~library";
const DIGIT = "1";
const ARGS = `${PREFIX}/args`;
const NESTED = `${ARGS}/${"鍵"}`;
const INDEX = `${DIGIT}0`;
const UNDER = "__";
const PROTO = `${UNDER}proto${UNDER}`;
const o = { [ARGS]: 1, [NESTED]: 2, [INDEX]: 3, [PROTO]: 4 };
for (const name of [ARGS, NESTED, INDEX, PROTO]) console.log(name, o[name], o[[...name].join("")]);
console.log(o[10], JSON.stringify(o));

class Node {
  constructor(keys) {
    for (const key of keys) this[key] = key;
  }
}
for (const Class of [
  Node,
  class extends Node {
    #own = 1;
  },
]) {
  const node = new Class("abcdefg");
  for (const key of "bdafcge") {
    delete node[key];
    deepStrictEqual(node, new Class(Object.keys(node)));
    console.log(node, inspect(node, { showHidden: true }), structuredClone(node), { ...node }, JSON.stringify(node));
    console.log(Reflect.ownKeys(node), Object.values(node), Object.assign({}, node), key in node, node[key], node.e);
    console.log(Bun.deepEquals(node, { ...node }), Object.isFrozen(node));
  }
}
for (const Class of [Map, Error, RegExp, Array, Date, Promise]) {
  const made = new (class extends Class {})(...(Class === Promise ? [() => {}] : []));
  Object.assign(made, { a: 1, b: 2, c: 3 });
  delete made.a;
  made.a = 4;
  delete made.b;
  console.log(Object.entries(made), made.size, made.source, made.length, Object.isFrozen(Object.freeze(made)));
}
