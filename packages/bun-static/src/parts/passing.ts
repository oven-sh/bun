// The captured variables of a function that runs once are global, so their values never die. That suits one that defines a
// library, but not one that only does some work. Either way is correct, so this is a guess of which closures are soon gone.

import { within } from "../postpone";
import { isFunction, type Fn, type Node, type Var } from "../scope";

const isArgument = (n: Node) => !!n.parent?.arguments?.includes(n);
const isCalled = (n: Node) => n.parent?.type === "CallExpression" && n.parent.callee === n;
/** Any other would need a cell for its assignments, or share a record, which is slower than a global. */
const isCheap = (v: Var) =>
  /^(var|let|const|param|function)$/.test(v.kind) && v.name[0] !== "%" && !v.record && (!v.reassigned || v.isSettled);
const isSmall = ({ initializer: n, reassigned }: Var) =>
  !!n && !reassigned && /^(Literal|(Unary|Binary)Expression)$/.test(n.type) && !(n.left && n.operator === "+");

/** The variables that may have much, and that only callbacks and local helpers capture. Those helpers are among them. */
export function passingVariables(fn: Fn, isSingleClosure: (fn: Fn) => boolean) {
  const own = new Set<Var>();
  for (const part of [...fn.node.params, fn.node.body])
    for (const n of within(part)) for (const v of [n.v, n.id?.v]) if (v?.fn === fn && isCheap(v)) own.add(v);
  const helpers = new Map<Fn, Var>();
  for (const v of own)
    if (v.value?.fn && !v.reassigned && v.refs.every(({ node }) => isCalled(node) || isArgument(node)))
      helpers.set(v.value.fn, v);
  const captors = new Map<Var, Set<Fn>>();
  for (const v of own)
    for (const { fn: inner } of v.refs) if (inner !== fn) captors.getOrInsertComputed(v, () => new Set()).add(inner);

  // There may be many closures of a function that is in a loop or in another, and each would have a copy.
  const isPassing = (f: Fn) =>
    f.parent === fn &&
    !f.self?.captured &&
    (helpers.has(f) || (isFunction(f.node) && isArgument(f.node))) &&
    isSingleClosure(f);
  const lasting = new Set(captors.keys().filter(v => !captors.get(v)!.values().every(isPassing)));
  for (const v of lasting) for (const other of v.value?.fn?.free ?? []) if (other.fn === fn) lasting.add(other);

  const found = new Set(captors.keys().filter(v => !lasting.has(v) && !v.value && !isSmall(v)));
  for (const v of found) for (const f of captors.get(v) ?? []) if (helpers.has(f)) found.add(helpers.get(f)!);
  return found;
}
