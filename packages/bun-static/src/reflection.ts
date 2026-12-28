// Finds the calls for which a closed program may need any method of a built-in, while it only has those of `callLeftOut`.
import { givesReceiver, helpersIn, parts, testsOwnKey } from "./infer";
import { admits, keysOf } from "./keys";
import { hasDirective } from "./lower";
import type { Plan } from "./plan";
import { isFunction, type Node } from "./scope";
import type { Instr } from "./ssa";

const leaves = (s: Node): boolean =>
  s?.type === "BlockStatement" ? leaves(s.body.at(-1)) : /^(Return|Throw|Break|Continue)Statement$/.test(s?.type);

/** As in `if (!Object.hasOwn(o, key)) return; o = o[key]`. Unlike with `isOwnKey`, no type depends on the answer. */
function followsOwnTest({ node, instance }: Instr) {
  const [object, key] = [node?.object?.v, node?.property?.v];
  if (!object || !key) return false;
  const holds = (n: Node) => testsOwnKey(n, object, key) || testsOwnKey(n, object, key, helpersIn(instance));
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
