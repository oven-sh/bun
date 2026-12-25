// Differentiates and evaluates expression trees. Small objects that die at once.
import { Random, run } from "./common.mjs";

const node = (op, value, left, right) => ({ op, value, left, right });
function make(random, depth) {
  if (depth === 0) return node(random.below(2), random.below(9), null, null);
  return node(2 + random.below(2), 0, make(random, depth - 1), make(random, depth - 1));
}
function derive(e) {
  if (e.op < 2) return node(0, e.op, null, null);
  if (e.op === 2) return node(2, 0, derive(e.left), derive(e.right));
  return node(2, 0, node(3, 0, derive(e.left), e.right), node(3, 0, e.left, derive(e.right)));
}
function evaluate(e, x) {
  if (e.op < 2) return e.op ? x : e.value;
  const left = evaluate(e.left, x);
  const right = evaluate(e.right, x);
  return e.op === 2 ? (left + right) | 0 : Math.imul(left, right);
}
run(150000, job => evaluate(derive(derive(make(new Random(job), 5))), 3));
