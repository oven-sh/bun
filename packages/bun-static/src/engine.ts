// Decides which functions run in the engine, and writes the program that AOT compiles.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Instance } from "./infer";
import { created, targets, type Plan } from "./plan";
import { locate } from "./report";
import { children, HIDDEN, isClass, isFunction, type Fn, type Node, type Var } from "./scope";
import { isHidden, type Snapshot } from "./snapshot";
import type { Instr } from "./ssa";

/** The body of a function, or a statement or initializer of the top level. The function object itself stays static. */
export interface Unit {
  id: number;
  name: string;
  reason: string;
  /** The variables around it that it uses, which stay static too. */
  variables: Var[];
  written: Set<Var>;
  /** It assigns to a property. */
  stores: boolean;
  text: string;
}
/** A wrapper can be collected while its static object lives on. */
const OBSERVES_COLLECTION = /^(WeakRef|FinalizationRegistry)$/;
/** Calls that engine.js may have to adapt to wrappers. */
const ADAPTED =
  /^(console\.\w+|Object\.freeze|Error\.isError|performance\.now|\w+\.(inspect|format|serialize|postMessage|\w*[dD]eep\w+))$/;
const contains = (outer: Node, inner: Node) => outer.start <= inner.start && inner.end <= outer.end;
const isCallee = (n: Node) => (n.parent.type === "CallExpression" && n.parent.callee === n) || n.parent.tag === n;
const dotted = (n: Node) =>
  n.object?.type === "Identifier" && n.property.type === "Identifier" && !n.computed && !n.optional
    ? `${n.object.name}.${n.property.name}`
    : "";
const rootOf = (n: Node): Node => (n?.type === "MemberExpression" ? rootOf(n.object) : n);

/** Static frames are in no stack trace. That is let pass where the trace is only handed on or reported. */
function examinesStack(n: Node) {
  if (n?.property?.name !== "stack" || n.computed) return false;
  let p = n.parent;
  while (/^(TemplateLiteral|(Logical|Conditional|Chain)Expression)$/.test(p.type) || p.operator === "+") p = p.parent;
  const isStored = p.type === "AssignmentExpression" && p.left.property?.name === "stack";
  return !isStored && !(p.callee?.object?.name === "console" && p.callee.property.name !== "log");
}

/** What the two tiers together would get wrong without stopping. */
function unfaithful(plan: Plan): [Instr, string][] {
  const { inference } = plan;
  const { realm, library } = inference.snapshot;
  const out: [Instr, string][] = [];
  const added = (o: unknown) =>
    Reflect.ownKeys(o as object).some(key => !(key in library.get(o)) && key !== "random" && key !== "now");
  const isExtended = library.keys().some(o => (o !== realm || inference.snapshot.units.size) && added(o));
  const { snapshot } = inference;
  const classesIn = (table: string) =>
    inference.objects.get(snapshot.properties(snapshot.prelude(table)).get(HIDDEN + "values")!.value)?.elements.type
      .cls ?? [];
  const exposes = classesIn("exposed").some(c => c.kind !== "typed" && !inference.inherits(c, realm.Error.prototype));
  // The engine makes its own object for one of these, from the internal slots alone.
  const rebuilt = [realm.Date, realm.Promise, realm.RegExp, realm.DataView, realm.ArrayBuffer].map(C => C.prototype);
  // A store to a value from the engine is inferred to reach every exposed class, so it says nothing.
  const stored = new Set(
    plan.owner
      .keys()
      .filter(i => i.op === "set" && !i.args[0].type.cls.some(c => c.host))
      .flatMap(i => i.arms.map(arm => arm.field)),
  );
  const losesProperties = [...classesIn("exposed"), ...classesIn("shown").filter(c => c.kind !== "typed")].some(c => {
    const base = c.kind === "typed" ? c.proto : rebuilt.find(prototype => inference.inherits(c, prototype));
    return (
      base &&
      (c.proto !== base ||
        c.fields
          .values()
          .some(f => !isHidden(f.key) && (stored.has(f) || c.statics.some(o => snapshot.properties(o).has(f.key)))))
    );
  });
  const everywhere =
    (isExtended && "adds to built-in objects") ||
    (losesProperties && "adds to a date, a promise, a pattern or a buffer") ||
    // Static jobs do not carry the context that they were queued in.
    (/"(node:)?async_hooks"|"node:domain"/.test(snapshot.source) && "uses asynchronous context");
  for (const [i, { fn }] of plan.owner) {
    if (
      !fn.prelude &&
      i.op === "get" &&
      i.args[1].x === "stack" &&
      (i.node.type !== "MemberExpression" || examinesStack(i.node)) &&
      i.args[0].type.cls.some(c => c.host || inference.inherits(c, realm.Error.prototype))
    )
      out.push([i, "examining error.stack"]);
    const evaluates =
      (i.op === "call" || i.op === "new") &&
      i.args[0].type.cls.some(
        c => c.singleton === realm.eval || (c.singleton === realm.Function && i.args[0].type.only),
      );
    if (evaluates && (exposes || added(realm)))
      out.push([i, "code from a string, in a program whose objects reach the engine"]);
    const callee = i.op === "call" || i.op === "new" ? `${inference.snapshot.paths.get(i.args[0].type.only)}` : "";
    if (exposes && OBSERVES_COLLECTION.test(callee)) out.push([i, "observing the collection of an object"]);
    if (/^ArrayBuffer,.*,transfer/.test(callee)) out.push([i, "transferring a buffer"]);
    if (
      snapshot.units.get(fn.node)?.stores &&
      i.op === "param" &&
      i.type.cls.some(c => c.singleton && library.has(c.singleton))
    )
      out.push([i, "code in the engine that may change a built-in object"]);
    if (/(^|,)Worker$/.test(callee)) out.push([i, "a worker"]);
    if (
      /^Reflect,value,(set|defineProperty|deleteProperty)$|__define[GS]etter__$/.test(callee) &&
      i.args[callee[0] === "R" ? 2 : 1]?.type.cls.some(c => c.shared)
    )
      out.push([i, "changing a built-in object at run time"]);
    if (everywhere && i.x === "host_switch" && fn.name === "awaitEngine")
      out.push([i, `the engine, in a program that ${everywhere}`]);
  }
  return out;
}

/** Undefined if the code depends on its surroundings in a way that cannot be passed on. */
function extract(snapshot: Snapshot, node: Node, running: Set<Fn>) {
  const { source, main } = snapshot;
  const variables: Var[] = [];
  const written = new Set<Var>();
  const helpers = new Set<Var>();
  if (node.fn?.classNode) return;
  let movable = true;
  let stores = false;
  let aliasesBuiltin = false;

  // A function that is only called gets a copy, so that a loop in the engine does not cross over on every turn.
  function isVisible(v: Var) {
    let scope = node.fn?.scope.parent.parent ?? main.scope;
    while (scope && !scope.vars.has(v.name)) scope = scope.parent;
    return scope === v.scope && (scope === main.scope || !running.has(v.fn));
  }
  const canCopy = (v: Var) =>
    v.value &&
    !v.reassigned &&
    isVisible(v) &&
    [...v.value.fn.free].every(isVisible) &&
    !v.value.fn.self?.refs.some((r: Var["refs"][0]) => !isCallee(r.node));

  function print(n: Node, top: Node, self: string): string {
    const within = (test: (n: Node) => boolean) => {
      for (let p = n; p !== top.parent; p = p.parent) if (test(p)) return true;
    };
    if (n.type === "Super") movable &&= !!within(p => isClass(p) || (p.method && p.type === "Property"));
    if (n.slot) movable &&= !!within(p => p.type === "ClassBody" && p.body.some((m: Node) => m.key?.slot === n.slot));
    if (n.meta?.name === "new") movable &&= !!within(p => p !== top && (isClass(p) || /^Function/.test(p.type)));
    if (n.type === "AwaitExpression" || n.await || n.kind === "var" || n.kind === "await using")
      movable &&= !!within(isFunction);
    if (n.callee?.name === "eval" && !n.callee.v) movable = false;
    // Static code would not see a change to a built-in.
    const changed = rootOf(
      n.type === "AssignmentExpression"
        ? n.left
        : n.operator === "delete"
          ? n.argument
          : /^(define|setPrototypeOf|assign)/.test(n.callee?.property?.name) && n.arguments[0],
    );
    if (changed?.type === "Identifier" && !changed.v && changed.name in snapshot.realm && changed.name !== "process")
      movable = false;

    // A wrapper cannot do these.
    const reshaped =
      n.superClass ??
      (/^(setPrototypeOf|seal|preventExtensions|definePropert|inherits)/.test(n.callee?.property?.name)
        ? n.arguments[0]
        : n.left?.property?.name === "__proto__" && n.left);
    const origin: Var | undefined = rootOf(reshaped)?.v;
    if (
      origin &&
      (!contains(top, origin.scope.node) || (origin.fn === top.fn && /param|this/.test(origin.kind))) &&
      !snapshot.units.keys().some(u => isClass(u) && (u.id?.v === origin || u.parent.id?.v === origin))
    )
      movable = false;
    const global: string =
      n.type === "Identifier" && !n.v && n.parent.property !== n && (n.parent.key !== n || n.parent.shorthand)
        ? n.name
        : "";
    if (snapshot.missingGlobals.has(global) || OBSERVES_COLLECTION.test(global)) movable = false;
    if (/^(Math\.random|Date\.now)$/.test(dotted(n)) && source.includes(`${dotted(n)} = `)) movable = false;
    stores ||= n.type === "AssignmentExpression" && n.left.type === "MemberExpression";
    if (n.parent.object !== n && n.parent.operator !== "typeof" && n.parent.type !== "BinaryExpression")
      aliasesBuiltin ||=
        /^(globalThis|global|self)$/.test(global) ||
        (n.parent.init === n && dotted(n).endsWith(".prototype") && !n.object.v);
    if (
      n.v?.scope === main.scope &&
      n.parent.object === n &&
      n.parent.parent.left === n.parent &&
      n.parent.parent.type === "AssignmentExpression"
    )
      aliasesBuiltin ||= snapshot.library.has(snapshot.global(n.v, snapshot.env).value);
    if (examinesStack(n)) movable = false;

    const v: Var | undefined = n.type === "Super" ? undefined : n.v;
    if (v && v === top.fn?.self) return self;
    if (v && (v.scope === main.scope || !contains(top, v.scope.node)) && !(isClass(top) && v === top.id?.v)) {
      if (isCallee(n) && canCopy(v)) return (helpers.add(v), `__copy${v.id}`);
      if (!variables.includes(v)) variables.push(v);
      if (n.written) written.add(v);
      const index = variables.indexOf(v);
      return !v.reassigned
        ? `(__v${index} ?? (__isDate((__found = __variable(${index}))) ? __found : (__v${index} = __found)))`
        : isCallee(n)
          ? `(0, __outer.v${index})`
          : `__outer.v${index}`;
    }
    const inner = (c: Node) => print(c, top, self);
    if (n.shorthand)
      return `[${JSON.stringify(n.key.name)}]: ${inner(n.value)}`.replace(/^\[("(?!__proto__").*?")\]/, "$1");
    if (
      n.type === "CallExpression" &&
      !n.optional &&
      (ADAPTED.test(dotted(n.callee)) ||
        source.slice(n.callee.start, n.callee.end) === "Object.prototype.toString.call")
    )
      return `__invoke(${inner(n.callee.object)}, "${n.callee.property.name}", ${n.arguments.map((c: Node) => (c.type === "SequenceExpression" ? `(${inner(c)})` : inner(c)))})`;
    if (ADAPTED.test(dotted(n)) && n.parent.arguments?.includes(n))
      return `__adapt(${inner(n.object)}.${n.property.name})`;
    if (
      global === "structuredClone" ||
      (/^Weak(Map|Set)$/.test(global) && (n.parent.callee ?? n.parent.superClass) === n)
    )
      return `(__adapt(${global}))`;
    let text = "";
    let at = n.start;
    for (const c of children(n).sort((a, b) => a.start - b.start)) {
      text += source.slice(at, c.start) + (n === top && isFunction(n) && c === n.id ? c.name : inner(c));
      at = c.end;
    }
    return text + source.slice(at, n.end);
  }
  let code = print(node, node, "__callee");
  const { parent } = node;
  if (/Statement$/.test(node.type)) code = `() => { ${code} }`;
  else if (!isFunction(node)) code = `() => ({ ${parent.id?.name ?? "_"}: (${code}) }).${parent.id?.name ?? "_"}`;
  else if (parent.type === "MethodDefinition" || parent.method || parent.kind === "get" || parent.kind === "set")
    code = `${node.async ? "async " : ""}function${node.generator ? "*" : ""} ${code}`;
  let declarations = "";
  for (const v of helpers) declarations += `const __copy${v.id} = ${print(v.value, v.value, `__copy${v.id}`)};\n`;
  const accessors = variables.flatMap((v, n) =>
    v.reassigned ? `get v${n}() { return __variable(${n}); }, set v${n}(value) { __variable(${n}, value); }` : [],
  );
  const text = `(__variable, __callee, __invoke, __adapt) => {\nlet __found, __outer = { ${accessors} }${variables.map((_, n) => `, __v${n}`).join("")};\n${declarations}return ${code};\n}`;
  return movable && !(stores && aliasesBuiltin) ? { variables, written, stores, text } : undefined;
}

/** Moves the code that is to blame for the plan's errors. Returns the errors that moving nothing more can remove. */
export function moveToEngine(plan: Plan): [Instr, string][] {
  const { snapshot } = plan.inference;
  const all = [...plan.owner.keys()];
  const callers = Map.groupBy(
    all.flatMap(i => targets(i).map(target => ({ i, target }))),
    call => call.target,
  );
  const running = new Set(plan.instances.map(f => f.fn));
  const before = new Set(snapshot.units.keys());
  /** The instructions of the program that lead to this one through built-ins alone. */
  function blamed(i: Instr, seen = new Set<Instance>()): Instr[] {
    const f = plan.owner.get(i)!;
    if (!f.fn.prelude) return [i];
    return seen.has(f) || f.fn.name === "awaitEngine"
      ? []
      : (callers.get(f) ?? []).flatMap(call => blamed(call.i, seen.add(f)));
  }
  function move(i: Instr, reason: string): boolean {
    const { fn } = plan.owner.get(i)!;
    let node = fn.parent ? fn.node : snapshot.rest.find(s => contains(s, i.node));
    if (node?.declarations)
      node = node.declarations.find((d: Node) => d.init && contains(d.init, i.node) && !isFunction(d.init))?.init;
    if (!node || snapshot.units.has(node)) return !!node && !before.has(node);
    const unit = extract(snapshot, node, running);
    if (!unit) return false;
    for (const v of unit.variables) v.captured = true;
    const name = fn.parent
      ? fn.name || "<anonymous>"
      : `\`${snapshot.source.slice(node.start, node.end).replace(/\s+/g, " ").slice(0, 50)}\``;
    snapshot.units.set(node, { id: snapshot.units.size, name, reason, ...unit });
    return true;
  }
  const wrong = unfaithful(plan);
  if (wrong.length) throw new Error(`unsupported: ${wrong[0][1]}\n  in ${locate(plan, snapshot.source, wrong[0][0])}`);
  // A method of a run-time class finds its variables through its receiver, so it must not be taken off it.
  const detached = new Set(
    all
      .flatMap(i =>
        i.op === "get" && !plan.owner.get(i)!.fn.prelude && i.node.type !== "CallExpression" ? i.type.cls : [],
      )
      .flatMap(c => (c.code?.sharesCaptures ? c.code.fn.node.parent.parent.parent : [])),
  );
  const classes = all.filter(i => i.op === "closure" && i.args.length && detached.has(i.x.code.fn.classNode));
  return [
    ...plan.errors,
    ...classes.map((i): [Instr, string] => [i, "a detached method of a class created at run time"]),
  ].filter(([i, reason]) => {
    // What only a wrapper can be asked for is found out at run time.
    if (!blamed(i).length && i.op !== "prototypeOf") return false;
    // An object that static code cannot treat this way has to be the engine's from the start.
    const subjects = (i.op === "unsupported" ? i.args : i.arms.filter(arm => arm.error && i.op !== "create"))
      .flatMap(x => x.type.cls)
      .filter(c => !c.host && (!c.shared || /^changing/.test(reason)));
    if (subjects.some(c => c.statics.length)) return true;
    const places = (subjects.length ? all.filter(site => created(site).some(c => subjects.includes(c))) : [i]).flatMap(
      site => blamed(site),
    );
    return !places.map(place => move(place, reason)).includes(true);
  });
}

/** The program for AOT, or undefined if nothing can start the engine. */
export function engineSource(plan: Plan): string | undefined {
  const { snapshot, objects } = plan.inference;
  if (!plan.owner.keys().some(i => i.op === "native" && i.x === "host_switch")) return;
  const names = new Set([...objects.keys()].flatMap(o => (snapshot.paths.get(o)?.[0] as string) ?? []));
  const roots = [...names].map(
    name => `[${JSON.stringify(name)}, () => ${name.includes(":") ? `require(${JSON.stringify(name)})` : name}]`,
  );
  const runtime = ["protocol.js", "engine.js"].map(f => readFileSync(join(import.meta.dir, "../runtime", f), "utf8"));
  const units = [...snapshot.units.values()].map(unit => unit.text);
  return `const __isDate = require("node:util/types").isDate;\nconst __module = name => process.getBuiltinModule(name);\n(() => {\n${runtime.join("\n")}\nreturn bridge;\n})()(new Map([${roots}]), [${units.join(",\n")}]);\nexport {};\n`;
}
