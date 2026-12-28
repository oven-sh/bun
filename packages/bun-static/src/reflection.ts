// Finds the calls for which a closed program may need any method of a built-in, while it only has those of `callLeftOut`.
import { loopsAround, reachedFrom, writtenIn } from "./computes";
import { givesReceiver, helpersIn, parts, testsOwnKey } from "./infer";
import { admits, keysOf } from "./keys";
import { hasDirective } from "./lower";
import { targets, type Plan } from "./plan";
import { isFunction, type Node } from "./scope";
import type { Instr } from "./ssa";

/** A program that computes with the data of its templates has most, and one that only shows results about none. */
const MAX_BLURRED_SHARE = 0.25;

const leaves = (s: Node): boolean =>
  s?.type === "BlockStatement" ? leaves(s.body.at(-1)) : /^(Return|Throw|Break|Continue)Statement$/.test(s?.type);

/** Whether a function makes such a test of its parameters anywhere. Its name proves nothing. */
const hasOwnTest = ({ params: [object, key] }: Node) =>
  object?.v && key?.v?.refs.some(({ node }: Node) => testsOwnKey(node.parent, object.v, key.v));

/** As in `if (!Object.hasOwn(o, key)) return; o = o[key]`. Unlike with `isOwnKey`, no type depends on the answer. */
function followsOwnTest({ node, instance }: Instr) {
  const [object, key] = [node?.object?.v, node?.property?.v];
  if (!object || !key) return false;
  const helpersOf = helpersIn(instance);
  const holds = (n: Node): boolean =>
    n.operator === "&&"
      ? holds(n.left) || holds(n.right)
      : testsOwnKey(n, object, key, helpersOf) || (testsOwnKey(n, object, key) && helpersOf(n, 0).every(hasOwnTest));
  const fails = (n: Node): boolean =>
    n.operator === "||" ? fails(n.left) || fails(n.right) : n.operator === "!" && holds(n.argument);
  for (let inner = node, p = node.parent; p && !isFunction(p); inner = p, p = p.parent) {
    if (/^(For|While|DoWhile)/.test(p.type)) break;
    const statements = p.type === "BlockStatement" ? p.body : p.type === "SwitchCase" ? p.consequent : [];
    const guard =
      (p.consequent === inner && holds(p.test)) || (p.alternate === inner && fails(p.test))
        ? p
        : statements.findLast(
            (s: Node) => s.end <= inner.start && s.type === "IfStatement" && leaves(s.consequent) && fails(s.test),
          );
    if (guard)
      return ![...object.refs, ...key.refs].some(
        ({ node: r }: Node) => r.written && r.start >= guard.start && r.parent.end <= node.start,
      );
  }
  return false;
}

/** The built-ins in which a computed key of the program may find a method that not every object or function has. */
function searchedBuiltins({ inference, owner }: Plan) {
  const found = new Set<object | null>();
  for (const [i, { fn }] of owner)
    for (const { inherits, type } of i.arms) {
      if (!inherits || (fn.prelude && !hasDirective(fn, "use inherited"))) continue;
      const [[c], builtin, keys] = [type.cls, inference.builtinAbove(type), keysOf(i.args[1].type)];
      const isItself = !!c && inference.isOpaque(c);
      if (found.has(builtin) || (!isItself && followsOwnTest(i))) continue;
      const common = inference.builtinMembers(inference.snapshot.realm.Function.prototype).opaque;
      for (const [key, member] of inference.builtinMembers(builtin).opaque)
        if (
          admits(keys, key) &&
          member !== common.get(key) &&
          inference.objects.get(member)?.name === "a built-in method"
        )
          found.add(builtin);
    }
  return found;
}

/** The uses of `call`, `apply` or `bind` whose function a computed key may have found on something like their receiver. */
export function reflectiveCalls(plan: Plan) {
  const { inference, owner } = plan;
  const { fn } = inference.snapshot.closure(inference.snapshot.prelude("callLeftOut"))!;
  const calls = [...owner.keys().filter(i => i.arms.some(arm => arm.target?.fn === fn) && givesReceiver(i))];
  if (!calls.length) return calls;
  const searched = searchedBuiltins(plan);
  return calls.filter(i => parts(i.args[1].type).some(part => searched.has(inference.builtinAbove(part))));
}

/** The engine would get a copy, and `lastIndex` would not come back. */
export function passesPattern({ inference }: Plan, { args: [, receiver, first], x }: Instr) {
  const given = first?.type.cls.flatMap(c => (x.spread ? c.elements.type.cls : c)) ?? [];
  return [...receiver.type.cls, ...given].some(c => inference.inherits(c, inference.snapshot.realm.RegExp.prototype));
}

const positionOf = ({ node }: Instr) => `${node.start} ${node.end}`;
const readsIn = (plan: Plan) =>
  writtenIn(plan).filter(
    i => i.op === "get" && i.node?.type === "MemberExpression" && i.node.parent?.callee !== i.node,
  );

/** The positions of the reads that the program seems to repeat, and that only find its own values. */
export function exactReads(plan: Plan) {
  const repeats = (i: Instr) => loopsAround(i) || (i.op !== "entry" && plan.recursions.has(i));
  const called = reachedFrom([...plan.owner.keys().filter(repeats).flatMap(targets)], f => f.instrs().flatMap(targets));
  const reads = readsIn(plan).filter(i => repeats(i) || called.has(i.instance));
  const vague = reads.filter(i => i.type.cls.some(c => c.host || c.inherited));
  return new Set(reads.map(positionOf)).difference(new Set(vague.map(positionOf)));
}

/** What the engine sees may hold anything. Parts guess layouts and numbers there, and a closed program does not. */
export function blursMany(exact: Set<string>, plan: Plan) {
  const vague = readsIn(plan).filter(i => i.type.cls.some(c => c.host));
  return exact.intersection(new Set(vague.map(positionOf))).size > Math.max(1, MAX_BLURRED_SHARE * exact.size);
}
