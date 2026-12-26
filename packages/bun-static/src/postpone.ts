// One `Math.random()` or `process.env` in a dependency would leave all later initialization, with its classes, to run time.
// So that statement alone is rewritten to run when the program starts, and so is any other that then needs its variables.

import { boundNames, children, isClass, isFunction, type Node, type Var } from "./scope";
import type { Snapshot } from "./snapshot";

export function* within(n: Node, entersFunctions = false): Generator<Node> {
  yield n;
  if (entersFunctions || !isFunction(n)) for (const child of children(n)) yield* within(child, entersFunctions);
}
const storedMember = (n: Node) => {
  const target =
    n.type === "AssignmentExpression"
      ? n.left
      : (n.type === "UpdateExpression" || n.operator === "delete") && n.argument;
  return target?.type === "MemberExpression" && target;
};
const isOutside = (v: Var, n: Node) => v.scope.node.start < n.start || !v.scope.parent || v.scope.node.end > n.end;

export const isModuleLevel = ({ parent }: Node) =>
  parent?.type === "Program" ||
  (parent?.type === "BlockStatement" && /^__(commonJS|esm)$/.test(parent.parent.parent?.callee?.name));

/** The variables that a postponed function sets. */
export const resultsOf = (f: Node): Var[] =>
  [...within(f.body)].flatMap(n => (n.written && n.v && isOutside(n.v, f) ? n.v : []));

/** The source with the innermost of the running statements postponed that can be. */
export function postpone(source: string, running: Node[], rejected: Set<string>) {
  const entry = source.lastIndexOf("\n// ");
  const text = (n: Node) => source.slice(n.start, n.end);
  const guarded = running.findIndex(n => n.parent.block === n);
  for (const s of running.slice(0, guarded < 0 ? undefined : guarded).reverse()) {
    const nodes = [...within(s)];
    const isBound = (n: Node) =>
      isClass(n) || storedMember(n) || /^(Return|Await|This)/.test(n.type) || n.await || (n !== s && n.kind === "var");
    if (s.start > entry || rejected.has(text(s)) || nodes.some(isBound)) continue;
    const names: Node[] = s.declarations?.flatMap((d: Node) => boundNames(d.id)) ?? [];
    if (
      names.length
        ? !/^(var|let|const)$/.test(s.kind) || (s.kind === "const" && names.some(id => id.v.reassigned))
        : !nodes.some(n => n.written)
    )
      continue;
    const declaration = names.length ? `${s.kind === "var" ? "var" : "let"} ${names.map(id => id.name)};` : "";
    const body = s.declarations?.map((d: Node) => (d.init ? `(${text(d)});` : "")).join("") ?? text(s);
    return {
      statement: text(s),
      source: `${source.slice(0, s.start)}${declaration}__later(() => {${body}});${source.slice(s.end)}`,
    };
  }
}

/** All that `f` can see. Undefined if some of that can change, in which case it matters when `f` runs. */
export function inputsOf(snapshot: Snapshot, f: unknown, postponed: Set<Var>) {
  const inputs = [f];
  const seen = new Set();
  const isUsers = (x: unknown) => snapshot.closures.get(x)?.fn.prelude === false;
  for (const x of inputs) {
    if (x === snapshot.realm) return;
    // The program may replace members of these.
    if (!seen.has(x) && ["console", "Math", "Date"].some(name => x === snapshot.realm[name]))
      (seen.add(x), inputs.push(...Object.values(Object.getOwnPropertyDescriptors(x)).map(d => d.value)));
    if (Object(x) !== x || seen.has(x) || snapshot.paths.has(x) || x === snapshot.realm.__module) continue;
    seen.add(x);
    const { fn, env } = snapshot.closures.get(x) ?? {};
    if (!fn || fn.prelude || fn.classNode) return;
    const asObjects = new Set<Var>();
    for (const n of within(fn.node, true)) {
      // A function is an object too, unless it is only called.
      const isCalled = n.parent.type === "CallExpression" && n.parent.callee === n;
      if (n.v && !isCalled && n.parent.id !== n) asObjects.add(n.v);
      if (
        n.type === "Identifier" &&
        !n.v &&
        (n.parent.computed || n.parent.shorthand || (n.parent.property ?? n.parent.key) !== n)
      ) {
        const found = Object.getOwnPropertyDescriptor(snapshot.realm, n.name);
        if (found && !(n.name in snapshot.library.get(snapshot.realm))) return;
        if (n.name !== "__later") inputs.push(found?.value);
      }
      let root = storedMember(n);
      while (root?.object) root = root.object;
      if (root?.type === "Identifier" && (!root.v || isOutside(root.v, fn.node))) return;
    }
    if (asObjects.has(fn.self!)) return;
    for (const v of fn.free) {
      // This helper of the bundler keeps nothing but a cache.
      if (v.name.startsWith("__toESM")) continue;
      if (v.reassigned && !postponed.has(v) && !/^__(commonJS|esm)$/.test(v.fn.name)) return;
      try {
        inputs.push(env!(v.name));
        if (asObjects.has(v) && isUsers(inputs.at(-1))) return;
      } catch {
        return;
      }
    }
  }
  return inputs;
}
