// A sloppy function gets the global object or a wrapper for a receiver that is no object.
// A constructor that only uses `this` once it has found an instance there needs neither.

import { isFunction, type Fn, type Node } from "./scope";

/** Whether it is `this instanceof F` for a function of the program, which has no such instances. */
function isInstanceTest(n: Node, fn: Fn) {
  const v = n.operator === "instanceof" && n.left.type === "ThisExpression" && n.right.v;
  if (!v) return false;
  if (v.kind === "self" || v === fn.node.id?.v || (v.value && isFunction(v.value))) return true;
  let named = fn.node.parent;
  while (named?.operator === "=" && named.left.v !== v) named = named.parent;
  return (named?.id ?? named?.left)?.v === v;
}

/** A minifier writes `!0` and `!1`. */
const booleanOf = (n: Node) =>
  n.operator === "!" && typeof n.argument.value === "number" ? !n.argument.value : n.value;

/** Whether a condition only has this outcome for an instance. */
function proves(n: Node, outcome: boolean, fn: Fn): boolean {
  if (n.type === "SequenceExpression") return proves(n.expressions.at(-1), outcome, fn);
  if (n.operator === "!") return proves(n.argument, !outcome, fn);
  if (n.operator === (outcome ? "&&" : "||")) return proves(n.left, outcome, fn) || proves(n.right, outcome, fn);
  if (/^[!=]==?$/.test(n.operator))
    return [n.left, n.right].some(
      (side, at, sides) =>
        isInstanceTest(side, fn) && booleanOf(sides[1 - at]) === (outcome === (n.operator[0] === "=")),
    );
  return outcome && isInstanceTest(n, fn);
}

const leaves = (s?: Node): boolean =>
  s?.type === "BlockStatement"
    ? leaves(s.body.at(-1))
    : s?.type === "IfStatement"
      ? leaves(s.consequent) && leaves(s.alternate)
      : /^(Return|Throw)Statement$/.test(s?.type);

function isGuarded(use: Node, fn: Fn) {
  for (let n = use, p; (p = n.parent) && n !== fn.node; n = p) {
    if ((p.consequent === n || p.alternate === n) && proves(p.test, p.consequent === n, fn)) return true;
    if (p.right === n && /^(&&|\|\|)$/.test(p.operator) && proves(p.left, p.operator === "&&", fn)) return true;
    if (p.type !== "BlockStatement") continue;
    for (const s of p.body) {
      if (s === n) break;
      if (s.type !== "IfStatement") continue;
      if (proves(s.test, false, fn) ? leaves(s.consequent) : proves(s.test, true, fn) && leaves(s.alternate))
        return true;
    }
  }
  return false;
}

export const seesCoercion = (use: Node, fn: Fn) =>
  !!use.parent && !isInstanceTest(use.parent, fn) && !isGuarded(use, fn);
