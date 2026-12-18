// A variable that is assigned to needs no cell if that never happens once a closure has it. Each closure then takes a copy.

import { isClass, type Fn, type Node, type Var } from "../scope";

/** Their parts run at most once each, in the order of the source. */
const ORDERED = new Set([
  ..."Block Expression If Labeled Return Try".split(" ").map(name => name + "Statement"),
  ..."CatchClause ConditionalExpression LogicalExpression SequenceExpression VariableDeclaration".split(" "),
]);

/** Once the closure is made, nothing in front of this position runs before the scope is entered anew. */
function pointOf(closure: Node, scope: Node) {
  let [n, at] = [closure, closure.createdAt ?? closure.start];
  while (n.parent !== scope) {
    if (!(n = n.parent) || isClass(n)) return -1;
    if (!ORDERED.has(n.type)) at = Math.min(at, n.start);
  }
  // Each turn of a loop has its own variables, and ends with the body.
  return scope.type === "BlockStatement" || scope.body === n ? at : -1;
}
function isSettled(v: Var) {
  if (v.early || v.record || !v.fn.parent || v.name[0] === "%" || !/^(let|var|param)$/.test(v.kind)) return false;
  let [lastWrite, firstCopy] = [0, Infinity];
  for (let { node, fn } of v.refs) {
    if (node.mapping || (node.written && fn !== v.fn)) return false;
    if (node.written) lastWrite = Math.max(lastWrite, node.end);
    if (fn === v.fn) continue;
    while (fn.parent !== v.fn) fn = fn.parent!;
    firstCopy = Math.min(firstCopy, pointOf(fn.node, v.scope.node));
  }
  return lastWrite > 0 && lastWrite <= firstCopy;
}
export function settleVariables(functions: Fn[]) {
  for (const { free } of functions) for (const v of free) if (v.reassigned) v.isSettled ??= isSettled(v);
}
