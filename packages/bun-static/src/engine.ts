// Decides which functions run in the engine, and what its half of the bridge has to know.
import { isBuiltin } from "node:module";
import { types } from "node:util";
import { IMPORTS_OPERATORS, LOADS_OPERATORS } from "./bundle";
import type { Bridge } from "./engines";
import { keyOf, type Arm, type Class, type Instance } from "./infer";
import { admits, keysOf, type Keys } from "./keys";
import { COMPUTES_MODULES, giversOfBun, isProvided, NAMES_MODULE, NAMES_VM } from "./library";
import type { SourceMap } from "./origins";
import { targets, type Plan } from "./plan";
import { locate } from "./report";
import { children, HIDDEN, isClass, isFunction, type Fn, type Node, type Var } from "./scope";
import { BrokenRule } from "./signatures";
import { testForCode } from "./skim";
import { isHidden, type Key, type Snapshot } from "./snapshot";
import { base, type Instr } from "./ssa";
import type { ProgramText } from "./text";
import { constantOf, instanceOf, isNever, NUMBER, STR } from "./types";
import { unusualUse } from "./unusual";

/** The body of a function, or a statement or initializer of the top level. The function object itself stays static. */
export interface Unit {
  id: number;
  name: string;
  reason: string;
  /** The variables around it that it uses, which stay static too. */
  variables: Var[];
  written: Set<Var>;
  text: string;
}
/** A wrapper can be collected while its static object lives on. */
const OBSERVES_COLLECTION = /^(WeakRef|FinalizationRegistry)$/;
/** Calls that engine.js may have to adapt to wrappers. */
const ADAPTED =
  /^(console\.\w+|Object\.freeze|Error\.isError|performance\.now|\w+\.(inspect|format|serialize|postMessage|\w*[dD]eep\w+))$/;
const CHANGES_ARGUMENTS = /\.argv(\.(push|pop|splice|(un)?shift)\(|(\[.*\]|\.length) = )/;
const contains = (outer: Node, inner: Node) => outer.start <= inner.start && inner.end <= outer.end;
const isCallee = (n: Node) => (n.parent.type === "CallExpression" && n.parent.callee === n) || n.parent.tag === n;
const dotted = (n: Node) =>
  n.object?.type === "Identifier" && n.property.type === "Identifier" && !n.computed && !n.optional
    ? `${n.object.name}.${n.property.name}`
    : "";
const rootOf = (n: Node): Node => (n?.type === "MemberExpression" ? rootOf(n.object) : n);

/** A closed program has no async frames and no call sites. That is let pass where the trace is only handed on or reported. */
function examinesStack(n: Node) {
  if (n?.property?.name !== "stack" || n.computed) return false;
  let p = n.parent;
  while (/^(TemplateLiteral|(Logical|Conditional|Chain)Expression)$/.test(p.type) || p.operator === "+") p = p.parent;
  const isStored = p.type === "AssignmentExpression" && p.left.property?.name === "stack";
  return !isStored && !(p.callee?.object?.name === "console" && p.callee.property.name !== "log");
}

/** The variable of a `for...in` around it. */
function isEnumerated(key: Node) {
  for (let p = key?.v && key.parent; p; p = p.parent)
    if (p.type === "ForInStatement" && (p.left.declarations?.[0].id ?? p.left).v === key.v) return true;
  return false;
}

export function sentClasses({ inference: { objects, snapshot } }: Plan, table: string) {
  return (
    objects.get(snapshot.properties(snapshot.prelude(table)).get(HIDDEN + "values")!.value)?.elements.type.cls ?? []
  );
}
/** Whether `i` redefines the name or the length of a closure that something else takes to be as it was written. */
function misreadsRedefined(plan: Plan, i: Instr) {
  if (i.op !== "set" || !i.x) return false;
  return i.arms.some(({ field }) => {
    if (!field?.cls.code || field.cls.singleton || (field.key !== "name" && field.key !== "length")) return false;
    const c = field.cls;
    if (c.frozen || c.deletes) return true;
    if (["exposed", "shown"].some(table => sentClasses(plan, table).includes(c))) return true;
    // A bound function asks its target at each read, where it should have asked once.
    if (plan.instances.some(f => f.fn.prelude && f.fn.name === "bind" && f.params[1]?.type.cls.includes(c)))
      return true;
    return plan.owner
      .keys()
      .some(({ op, x, args }) => op === "set" && x && !constantOf(args[1].type) && args[0].type.cls.includes(c));
  });
}
export const exposesHash = (plan: Plan) => sentClasses(plan, "exposed").some(isHash);
export const isHash = (c: Class) => c.fields.has(HIDDEN + "algorithm");

/** Whether the program reads the bytes of a file, and only measures, hashes or writes whatever bytes it has. */
export function onlyPassesFiles({ instances, owner, inference }: Plan) {
  if (!instances.some(f => f.fn.prelude && f.fn.name === "leavesBytes")) return false;
  const { prototype } = inference.snapshot.realm.ArrayBuffer;
  // What comes from the engine may be anything already.
  const isBytes = ({ type: { cls, bits } }: Instr) =>
    cls.some(c => c.kind === "typed" || c.proto === prototype) && !(bits & NUMBER && cls.some(c => c.host));
  return owner.entries().every(([{ op, args, node }, { fn }]) => {
    if (fn.prelude || !node || !args.some(isBytes)) return true;
    if (op === "get" || op === "set") return !isBytes(args[0]) || ["length", "byteLength"].includes(args[1].x);
    if (op !== "call" && op !== "new")
      return /^(nonnull|pi|phi|keep|ret|br|not|seq|gset|store|cell|closure|object)$/.test(op);
    if (args[0].type.cls.every(c => c.code && !c.code.fn.prelude)) return true;
    return node.callee
      ? /^(update|hash|write|(write|append)File(Sync)?)\d*$/.test((node.callee.property ?? node.callee).name)
      : /Await|Return|Function/.test(node.type);
  });
}

/** Obfuscated code gets each name from a call. An unknown key in a variable is mostly that of a static member. */
const mayReplacePrototype = ({ node, args: [f, key, value] }: Instr, constructed: Set<Class>, isSpelled: boolean) =>
  (key.type.atoms?.includes("prototype") ??
    (!!(key.type.bits & STR) && (isSpelled || !!node.left?.property?.callee))) &&
  value.type.cls.some(c => c.kind === "object" && !(c.proto && c.proto === f.type.only?.prototype)) &&
  f.type.cls.length > 0 &&
  f.type.cls.every(c => c.code && !c.code.fn.classNode && constructed.has(c));

/** Inference resolves a store by the properties that the build has left, and this finds those that may give way to another kind. */
function unsettledStores({ inference: { objects, snapshot }, owner }: Plan) {
  const [deleted, defined] = [new Map<Class, Keys[]>(), new Map<Class, Keys[]>()];
  const keysIn = (i: Instr, arm: Arm): Keys => (arm.field ? { names: [arm.field.key] } : keysOf(i.args[1].type));
  for (const i of owner.keys())
    for (const arm of i.op === "delete" || (i.op === "set" && i.x) ? i.arms : [])
      // An unknown key of an object that may be nearly anything says little.
      if (arm.field || (arm.how === "computed" && i.args[0].type.cls.length <= 8))
        (i.x ? defined : deleted).getOrInsert(arm.type.cls[0], []).push(keysIn(i, arm));
  const isUnsettled = (start: Class, key: Key) => {
    let mayBeHidden = false;
    for (
      let c: Class | undefined = start, o = c.singleton;
      c || o;
      c = objects.get((o = c ? c.proto : Object.getPrototypeOf(o)))
    ) {
      if (snapshot.paths.has(o) || (snapshot.closure(c?.accessors.get(key)?.get)?.fn.prelude && c!.singleton)) break;
      const d = c?.accessors.get(key) ?? (o && snapshot.properties(o).get(key));
      const among = (changes: typeof deleted) => !!changes.get(c!)?.some(keys => admits(keys, key));
      const mayGo = d?.configurable && among(deleted);
      if (d && !d.writable) return mayBeHidden || mayGo || (d.configurable && among(defined));
      if (d && !mayGo) break;
      // Transpiled fields are defined under computed keys, and hardly hide anything.
      mayBeHidden ||= mayGo || !!c?.fields.get(key)?.defined;
    }
  };
  return owner.keys().filter(
    i =>
      i.op === "set" &&
      !i.x &&
      i.arms.some(arm => {
        const [c, key] = [
          arm.type.cls[0],
          arm.field?.key ?? arm.key ?? keyOf(i.args[1]) ?? i.args[1].type.atoms?.at(-1),
        ];
        // Few programs that may delete any key of a function mean these.
        const isOfFunction = c?.code && (key === "name" || key === "length") && !i.args[0].type.only;
        return c && key !== undefined && arm.how !== "computed" && !isOfFunction && isUnsettled(c, key);
      }),
  );
}

/** What the program does that a closed one cannot do with the engine, as far as that is known without inference. */
export function spoilsEngine(snapshot: Snapshot): string | false {
  const { realm } = snapshot;
  return (
    (/\bnew Worker\(|"(node:)?worker_threads"/.test(snapshot.source) && "starts a worker") ||
    (/\btransfer: \[|"byob"|postMessage\(.*, \[/.test(snapshot.source) && "transfers a buffer") ||
    (realm.__mentions.matchesPrivately && "compares objects with private fields") ||
    (/"bun:test"|\bBun\.jest\b/.test(snapshot.source) && "uses the test runner") ||
    (/getBuiltinModule\([^"]/.test(snapshot.source) && "computes the name of a module") ||
    (snapshot.changedHosts.values().some(o => o !== realm.console) && "changes a host API") ||
    (realm.__mentions.parsesArguments && CHANGES_ARGUMENTS.test(snapshot.source) && "changes its arguments") ||
    // Static jobs do not carry the context that they were queued in.
    (/"(node:)?async_hooks"|"node:domain"/.test(snapshot.source) && "uses asynchronous context")
  );
}
export const KEPT_OBJECT = "a dependency that keeps an object of the engine";
/** This one is right, but the engine always starts, and each use of the object is a trip there. */
export const keepsObjectOfEngine = (i: Instr) =>
  i.op === "gset" &&
  i.x.v.postponed &&
  rootOf(i.node.right)?.type === "NewExpression" &&
  i.args[0].type.cls.some(c => c.host);

/** A call of such a method only counts if it can be reached. Any other mention may give it a new name. */
function sharesGlobals({ inference: { snapshot }, owner }: Plan) {
  if (!/"(node:)?vm"/.test(snapshot.source)) return false;
  const uses = snapshot.source.match(/\.?\b(runInThisContext|compileFunction)\b\(?/g) ?? [];
  return (
    uses.some(use => !/^\..*\($/.test(use)) ||
    (uses.length > 0 &&
      owner.keys().some(i => /^(runInThisContext|compileFunction)$/.test(i.node?.callee?.property?.name)))
  );
}

/** What the two tiers together would get wrong without stopping. */
function unfaithful(plan: Plan): [Instr, string][] {
  const { inference } = plan;
  const { realm, library } = inference.snapshot;
  const out: [Instr, string][] = [];
  for (const i of unsettledStores(plan)) out.push([i, "a store to a property whose kind changes at run time"]);
  const added = (o: unknown) =>
    Reflect.ownKeys(o as object).some(key => !(key in library.get(o)) && key !== "random" && key !== "now");
  const isExtended = library.keys().some(o => o !== realm && added(o));
  const { snapshot } = inference;
  const namesOf = snapshot.prelude("namesOf");
  const enumerable = [...library]
    .filter(([o, known]) => o !== realm && Object.keys(o as object).some(key => !(key in known)))
    .map(([o]) => o);
  const classesIn = (table: string) => sentClasses(plan, table);
  const exposes = classesIn("exposed").some(c => c.kind !== "typed" && !inference.inherits(c, realm.Error.prototype));
  // The engine makes its own object for one of these, from the internal slots alone.
  const rebuilt = [realm.Date, realm.Promise, realm.RegExp, realm.DataView, realm.ArrayBuffer, realm.String].map(
    C => C.prototype,
  );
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
          .some(
            f =>
              !isHidden(f.key) &&
              !(base === realm.String.prototype && /^(length|\d+)$/.test(String(f.key))) &&
              (stored.has(f) || c.statics.some(o => snapshot.properties(o).has(f.key))),
          ))
    );
  });
  const iterators = ["Steps", "AsyncGenerator"].map(name => snapshot.prelude(name).prototype);
  const environment = snapshot.prelude("ENVIRONMENT");
  const changers = [
    ...[realm.Object.assign, realm.Object.defineProperty, realm.Object.defineProperties],
    ...[realm.Reflect.set, realm.Reflect.defineProperty, realm.Reflect.deleteProperty],
  ];
  const changedBy = ({ op, args: [subject, , first] }: Instr) =>
    op === "set" || op === "delete"
      ? subject.type.cls
      : op === "call" && first && changers.includes(subject.type.only)
        ? first.type.cls
        : [];
  const ofEnvironment = [...plan.owner]
    .filter(([i, { fn }]) => !fn.prelude && changedBy(i).some(c => c.proto === environment))
    .map(([i]) => i);
  // Whatever comes from the engine is inferred to be all that it has been given. Only a date minds that doubt.
  const changesEnvironment =
    /\bassign\(process\.env\b|\bloadEnvFile\b/.test(snapshot.source) ||
    ofEnvironment.some(i => !changedBy(i).some(c => c.host));
  const mayChangeZone =
    changesEnvironment || ofEnvironment.some(i => i.op === "call" || admits(keysOf(i.args[1].type), "TZ"));
  const ofGlobals = [...plan.owner]
    .filter(([i, { fn }]) => !fn.prelude && i.args[0]?.type.only === realm)
    .map(([i]) => i);
  // That variable may be "Function", and what its code does to the copy of a URL would be lost.
  const exposesURL = classesIn("exposed").some(c =>
    ["URL", "URLSearchParams"].some(name => inference.inherits(c, realm[name].prototype)),
  );
  const hidesGlobals =
    (added(realm) || exposesURL || ofGlobals.some(i => i.op === "set")) &&
    ofGlobals.some(i => (i.op === "get" || i.op === "has") && i.args[1].op !== "const");
  const constructed = new Set(
    plan.owner.keys().flatMap(i => (i.op === "new" || (i.op === "call" && i.x.super) ? i.args[0].type.cls : [])),
  );
  const refusesPrototype = ({ arms, node }: Instr) =>
    arms.some(arm => arm.target?.fn.name === "throwFixedPrototype") &&
    node.left?.property?.callee?.property?.name !== "toUpperCase";
  const spellsPrototype = /(?<![=!]= |case )"prototype\\?"(?!, \{| [=!]=| in )/.test(snapshot.source);
  const everywhere =
    (hidesGlobals && "computes the name of a global variable") ||
    spoilsEngine(snapshot) ||
    (sharesGlobals(plan) && "shares its global variables with a script") ||
    (exposes && NAMES_VM.test(snapshot.source) && "makes other realms") ||
    (changesEnvironment && "changes process.env") ||
    (isExtended && "adds to built-in objects") ||
    (losesProperties && "adds to a date, a promise, a pattern or a buffer");
  for (const [i, { fn }] of plan.owner) {
    if (
      !fn.prelude &&
      i.op === "get" &&
      i.args[1].x === "stack" &&
      (i.node.type !== "MemberExpression" || examinesStack(i.node)) &&
      i.args[0].type.cls.some(c => c.host || inference.inherits(c, realm.Error.prototype))
    )
      out.push([i, "examining error.stack"]);
    // Where it may find an accessor, that read has become a call.
    if (
      !fn.prelude &&
      i.op === "call" &&
      examinesStack(i.node) &&
      i.args[2]?.type.cls.some(c => inference.inherits(c, realm.Error.prototype))
    )
      out.push([i, "examining error.stack"]);
    const evaluates =
      (i.op === "call" || i.op === "new") &&
      i.args[0].type.cls.some(
        c => c.singleton === realm.eval || (c.singleton === realm.Function && i.args[0].type.only),
      );
    if (
      i.op === "call" &&
      i.args[0].type.only === namesOf &&
      !fn.prelude &&
      enumerable.some(prototype => i.args[2].type.cls.some(c => inference.inherits(c, prototype)))
    )
      out.push([i, "for...in over what was added to a built-in"]);
    if (
      /^(get|has|keys)$/.test(i.op) &&
      i.args[+(i.op === "keys")].type.cls.some(c => Array.isArray(c.proto) && c.proto.length)
    )
      out.push([i, "an object that inherits elements"]);
    if (evaluates) out.push([i, "code from a string"]);
    const callee = i.op === "call" || i.op === "new" ? `${inference.snapshot.paths.get(i.args[0].type.only)}` : "";
    // These are right, but take a trip to the engine that an open program does without.
    if (
      !fn.prelude &&
      /^(Proxy|Reflect,value,set|node:querystring,.*|node:url,value,(parse|format|resolve|Url)|node:stream,value,(is|getD)\w+|.*,__(define|lookup)[GS]etter__)$/.test(
        callee,
      )
    )
      out.push([i, callee.replace(",value,", ".")]);
    const isModule = (c: Class) => c.standIn && /^node:/.test(snapshot.paths.get(c.singleton)![0] as string);
    const subject = fn.prelude && fn.name === "keysOf" && i.op === "is" ? i.args[0].type : undefined;
    if (subject?.cls.length && !subject.bits && subject.cls.every(isModule))
      out.push([i, "copying the members of a module"]);
    if (/^node:events(,value,EventEmitter)?$/.test(callee) && snapshot.stubs.has(i.args[0].type.only))
      out.push([i, "the settings of node:events"]);
    if (
      callee === "Reflect,value,get" &&
      i.args[3]?.type.bits & STR &&
      i.args[2].type.cls.length &&
      i.args[2].type.cls.every(c => c.indexed || inference.isOpaque(c))
    )
      out.push([i, "a member of a built-in under a computed key"]);

    if (
      callee.endsWith(",getPrototypeOf") &&
      !fn.prelude &&
      i.args[2]?.type.cls.length &&
      i.args[2].type.cls.every(c => !c.singleton && (c.code?.fn.node.async || c.code?.fn.node.generator))
    )
      out.push([i, "the prototype of an async function or a generator"]);
    if (
      i.op === "instanceof" &&
      /^node:(stream|events)/.test(`${snapshot.paths.get(i.args[1].type.only)}`) &&
      !fn.prelude &&
      i.args[0].type.cls.some(c => snapshot.hosts.has(c.singleton))
    )
      out.push([i, "the class of a standard stream"]);
    if (
      callee === "Promise,value,resolve" &&
      /^[=!]=/.test(i.node.parent?.operator) &&
      i.args[2]?.type.cls.some(c => c.host)
    )
      out.push([i, "the identity of a promise of the engine"]);
    if (/(^|,)Worker$/.test(callee)) out.push([i, "a worker"]);
    if (exposes && OBSERVES_COLLECTION.test(callee)) out.push([i, "observing the collection of an object"]);
    if (
      i.op === "call" &&
      i.args[0].type.cls.some(c => /^ArrayBuffer,.*,transfer/.test(`${snapshot.paths.get(c.singleton)}`))
    )
      out.push([i, "transferring a buffer"]);
    if (
      i.args.some(
        a =>
          fn.prelude &&
          a.op === "param" &&
          a.type.cls.some(
            c =>
              inference.inherits(c, realm.RegExp.prototype) &&
              c.proto !== realm.RegExp.prototype &&
              Reflect.ownKeys(c.proto).some(key => key === "exec" || typeof key === "symbol"),
          ),
      )
    )
      out.push([i, "a pattern with a protocol of its own"]);
    const operand = i.args[0]?.type.cls ?? [];
    if (!fn.prelude && i.op === "set" && (mayReplacePrototype(i, constructed, spellsPrototype) || refusesPrototype(i)))
      out.push([i, "a computed key that may replace the prototype of a constructor"]);
    if (fn.prelude && misreadsRedefined(plan, i))
      out.push([i, "this use of a function whose name or length is redefined"]);
    const changed =
      i.op === "set" || i.op === "delete" ? i.args[0] : /,(definePropert\w+|assign)$/.test(callee) && i.args[2];
    if (!fn.prelude && changed && snapshot.iteratorPrototypes.has(changed.type.only))
      out.push([i, "the prototype of a built-in iterator"]);
    const unusual = !fn.prelude && unusualUse(plan, i, callee);
    if (unusual) out.push([i, unusual]);
    if (
      i.op === "get" &&
      i.args[1].x === "compile" &&
      operand.length &&
      operand.every(c => inference.inherits(c, realm.RegExp.prototype))
    )
      out.push([i, "compiling a pattern again"]);
    if (
      !fn.prelude &&
      i.op === "set" &&
      operand.length &&
      operand.every(c => c.fields.has(HIDDEN + "primitive") && classesIn("exposed").includes(c))
    )
      out.push([i, "adding to a wrapper object that reaches the engine"]);
    if (
      callee === "Reflect,value,defineProperty" &&
      i.args[2]?.type.cls.every(c => c.kind === "array") &&
      i.args[3]?.type.bits & NUMBER
    )
      out.push([i, "an array element with attributes"]);
    if (
      !fn.prelude &&
      i.op === "get" &&
      i.args[1].x === "constructor" &&
      !operand.some(c => c.host) &&
      operand.some(c => snapshot.isPrototypeForClosures(c.singleton))
    )
      out.push([i, "the prototype of a run-time function"]);
    const reparented = callee.endsWith(",setPrototypeOf")
      ? i.args[2]
      : (i.op === "get" && i.args[1].x === "setPrototypeOf") || (i.op === "set" && i.args[1].x === "__proto__")
        ? i.args[0]
        : undefined;
    if (exposes && (!fn.prelude || i.op === "get") && reparented?.type.cls.some(c => c.host))
      out.push([i, "changing a prototype at run time"]);
    if (!fn.prelude && /,definePropert(y|ies)$/.test(callee) && i.args[2]?.type.only === realm.process)
      out.push([i, "changing a built-in object at run time"]);
    // For data of the host, the engine would get a store of the accessor.
    if (
      !fn.prelude &&
      callee.endsWith(",defineProperty") &&
      snapshot.standIns.has(i.args[2]?.type.only) &&
      typeof i.node.arguments?.[1]?.value === "string" &&
      i.args[4]?.type.cls.some(c => c.has("get") || c.has("set"))
    )
      out.push([i, "changing a built-in object at run time"]);
    if (keepsObjectOfEngine(i)) out.push([i, KEPT_OBJECT]);
    if (mayChangeZone && fn.prelude && /^(zoneOffset|parseDate|timeOf)$/.test(fn.name))
      out.push([i, "a date, in a program that changes process.env"]);
    if (
      /^node:(events|stream).*,setMaxListeners$/.test(callee) &&
      snapshot.stubs.has(i.args[0].type.only) &&
      !callee.includes("prototype") &&
      i.args.length < 4
    )
      out.push([i, "changing the default limit of listeners"]);
    if (i.op === "freeze" && operand.length && operand.every(c => snapshot.builtins.has(c.singleton)))
      out.push([i, "changing a built-in object at run time"]);
    if (!fn.prelude && i.op === "get" && i.args[1].x === "prototype" && operand.some(c => c.code?.fn.node.generator))
      out.push([i, "the prototype of a generator"]);
    if (i.op === "get" && i.args[1].x === "callee" && operand.some(c => c.isArguments) && !operand.some(c => c.host))
      out.push([i, "the callee of an arguments object"]);
    if (
      (i.op === "new" || i.op === "instanceof") &&
      i.args[+(i.op !== "new")].type.cls.some(
        c =>
          c.singleton &&
          c.code?.fn.prelude === false &&
          Object.hasOwn(c.singleton, "prototype") &&
          Object(c.singleton.prototype) !== c.singleton.prototype,
      )
    )
      out.push([i, "a constructor whose prototype is no object"]);
    // Code that binds each method of an instance also meets those of its built-in base.
    if (
      !fn.prelude &&
      i.op === "get" &&
      i.args[1].x === "bind" &&
      realm.__mentions.listsHidden &&
      operand.some(c => c.name === "a built-in method")
    ) {
      const { op, args } = base(i.args[0]);
      if (op === "get" && args[0].type.cls.every(c => c.kind === "object" && !c.host))
        out.push([i, "a member of a built-in under a computed key"]);
    }
    // Only what stands for a member of a built-in can have this key.
    if (!fn.prelude && i.op === "get" && operand.length && operand.every(c => c.inherited || c.kind !== "function")) {
      const key = i.args[1].x;
      const isCall = /^(call|apply|bind)$/.test(String(key));
      const isOfOthers = operand.some(c => c.name === "a built-in method");
      const isWanted = isCall
        ? isOfOthers
        : !isOfOthers && typeof key === "string" && key in Object && !(key in Function.prototype);
      // Code that looks up data, and calls it only if it is a function, does not mean a built-in.
      if (isWanted && (isCall ? base(i.args[0]).type.cls : operand).every(c => c.inherited || c.shared))
        if (operand.some(c => c.inherited)) out.push([i, "a member of a built-in under a computed key"]);
    }
    if (!fn.prelude && i.op === "instanceof" && i.args[1].type.cls.some(c => c.code?.fn.node.generator))
      out.push([i, "the prototype of a generator"]);
    if (
      !fn.prelude &&
      i.type.cls.length &&
      i.type.cls.every(c => c.singleton && iterators.some(p => c.singleton === p || inference.inherits(c, p)))
    )
      out.push([i, "the prototype of a built-in iterator"]);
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
    if (n.regex && snapshot.realm.__mentions.lastMatch) movable = false;

    const v: Var | undefined = n.type === "Super" ? undefined : n.v;
    if (v && v === top.fn?.self) return self;
    if (
      v?.scope === main.scope &&
      n.parent.operator !== "typeof" &&
      source.includes(`var ${v.name} = import.meta.require;`)
    ) {
      // The engine's program is not next to the entry's files, and these modules look through a proxy.
      const name = isCallee(n) && n.parent.arguments?.[0]?.value;
      if (typeof name === "string" && isBuiltin(name) && !/^(node:)?(assert|util|sys|v8)/.test(name)) return "require";
    }
    if (v && (v.scope === main.scope || !contains(top, v.scope.node)) && !(isClass(top) && v === top.id?.v)) {
      if (isCallee(n) && canCopy(v)) return (helpers.add(v), `__copy${v.id}`);
      if (!variables.includes(v)) variables.push(v);
      if (n.written) written.add(v);
      const index = variables.indexOf(v);
      return !v.reassigned
        ? `(__v${index} ?? (__goesStale((__found = __variable(${index}))) ? __found : (__v${index} = __found)))`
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
        (n.callee.object?.type === "CallExpression" &&
          !n.callee.computed &&
          ADAPTED.test(`module.${n.callee.property.name}`)) ||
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
    text += source.slice(at, n.end);
    // The variable that would name it may have become a property.
    const name =
      n !== top && (isFunction(n) || isClass(n)) && !n.id && /^Assignment/.test(n.parent.type) && n.parent.left.name;
    return name ? `({ ${name}: ${text} }).${name}` : text;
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
  const text = `(__variable, __callee, __invoke, __adapt, __goesStale) => {\nlet __found, __outer = { ${accessors} }${variables.map((_, n) => `, __v${n}`).join("")};\n${declarations}return ${code};\n}`;
  return movable && !(stores && aliasesBuiltin) ? { variables, written, text } : undefined;
}

export function moveByRule(snapshot: Snapshot, names: string[]) {
  for (const name of names)
    if (!snapshot.forEngine.some(([found]) => found === name)) throw new BrokenRule(`aot ${name}: it matches nothing`);
  for (const [name, fn] of snapshot.forEngine) {
    const around = new Set<Fn>();
    for (let outer = fn.parent; outer; outer = outer.parent) around.add(outer);
    const unit = extract(snapshot, fn.node, around);
    if (!unit) throw new BrokenRule(`aot ${name}: it depends on its surroundings, or changes a built-in`);
    snapshot.units.set(fn.node, { id: snapshot.units.size, name, reason: "a rule says so", ...unit });
  }
}

export const IGNORED_RULES = "rules about types and ownership do not apply to a program with dynamic objects";
/** What an open program is known to do differently from Bun without stopping. */
export function caveats({ open, text, isSigned, forEngine }: Snapshot): string[] {
  if (!open) return [];
  return [
    text.has(/\bnew [\w.]*Worker\d*\((?!"\/\$bunfs)/) &&
      "a worker whose file the build cannot name is not in the executable",
    text.own.has(/\bdelete _*require\.cache\[(?!key\], __strangers)/) &&
      "deleting from require.cache does not make a compiled module run again",
    text.has(/\bcreateTracing\d*\(/) && "a trace lacks the events of files, sockets, the console and threads",
    text.own.has(
      /\b(subscribe|channel|tracingChannel)\d*\("(console\.[a-z]+"|(tracing:)?module\.(require|import)\b)/,
    ) && "a compiled program publishes nothing on the console.* and module.* channels of node:diagnostics_channel",
    text.own.has(/\.binding\("http_parser"\)\.HTTPParser = |\bHTTPParser\.prototype\.\w+ = /) &&
      text.own.has(/\.binding\("http_parser"\)|"(node:)?_http_common"/) &&
      "a change to HTTPParser does not reach the parsers of node:http",
    // That loads system/external.js.
    text.has("load____external(") &&
      text.own.has(
        /\b(tls|http)\d*(\.default)?\.(TLSSocket|ClientRequest)\.prototype\.(?!(connect|emit|_start|onSocket) )\w+ = /,
      ) &&
      "a change to the prototype of TLSSocket or ClientRequest does not hold for code from the disk",
    text.has("load____external(") &&
      text.own.has(/\bOutgoingMessage\d*\.prototype\.\w+ = /) &&
      "a change to the prototype of OutgoingMessage does not hold for the requests of compiled code",
    isSigned && !forEngine.length && IGNORED_RULES,
  ].filter(text => typeof text === "string");
}

/** Only the program's own files count, since many packages could take a snapshot and never do. */
export function caveatsOfHeap({ sources, sourcesContent }: SourceMap) {
  const inspects = (text: string) =>
    (text.includes("bun:jsc") && /\bheapStats\b/.test(text) && /[oO]bject(Type)?Count/.test(text)) ||
    (text.includes("HeapSnapshot") && /\bgenerateHeapSnapshot\w*\(|["'](node:)?v8["']/.test(text));
  return sourcesContent?.some((text, n) => text && !sources[n].includes("node_modules/") && inspects(text))
    ? ["heap snapshots and the counts of heapStats() leave out the objects of statically compiled code"]
    : [];
}

/** Moves the functions that have errors. Returns whether any could be moved. */
export function moveToEngine(plan: Plan): boolean {
  const { snapshot } = plan.inference;
  const running = new Set(plan.instances.map(f => f.fn));
  const before = new Set(snapshot.units.keys());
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
  return plan.errors.map(([i, reason]) => move(i, reason)).includes(true);
}

/** Why a program that may use the engine cannot be a closed one. */
export function obstacles(plan: Plan): [Instr, string][] {
  const { snapshot } = plan.inference;
  const all = [...plan.owner.keys()];
  const callers = Map.groupBy(
    all.flatMap(i => targets(i).map(target => ({ i, target }))),
    call => call.target,
  );
  /** The instructions of the program that lead to this one through built-ins alone. */
  function blamed(i: Instr, seen = new Set<Instance>()): Instr[] {
    const f = plan.owner.get(i)!;
    if (!f.fn.prelude) return [i];
    return seen.has(f) || f.fn.name === "awaitEngine"
      ? []
      : (callers.get(f) ?? []).flatMap(call => blamed(call.i, seen.add(f)));
  }
  const wrong = unfaithful(plan);
  if (wrong.length && !snapshot.signatures.closed)
    throw new Error(`unsupported: ${wrong[0][1]}\n  in ${locate(plan, snapshot.source, wrong[0][0])}`);
  // A method of a run-time class finds its variables through its receiver, so it must not be taken off it.
  const detached = new Set(
    all
      .flatMap(i =>
        i.op === "get" && !plan.owner.get(i)!.fn.prelude && i.node.type !== "CallExpression" ? i.type.cls : [],
      )
      .flatMap(c => (c.code?.sharesCaptures ? c.code.fn.node.parent.parent.parent : [])),
  );
  const callsLeftOut = plan.instances.some(f => f.fn.prelude && f.fn.name === "throwLeftOut");
  // Where nothing but a member of a built-in can be meant, something that only stands for it will not do.
  const members = all.filter(
    i =>
      i.op === "get" &&
      !plan.owner.get(i)!.fn.prelude &&
      i.arms.some(arm => arm.inherits) &&
      !(i.args[1].type.bits & NUMBER) &&
      !isEnumerated(i.node.property) &&
      (callsLeftOut || !seemsElement(i)) &&
      i.args[0].type.cls.every(c =>
        c.indexed || plan.inference.isOpaque(c)
          ? isNever(c.computed.type) ||
            (i.node.type === "CallExpression" && !i.args[1].type.cls.length && !i.args[0].type.bits)
          : ![null, snapshot.realm.Object.prototype].includes(plan.inference.builtinAbove(instanceOf(c))) &&
            !c.singleton &&
            !c.fields.keys().some(key => !isHidden(key)) &&
            isNever(c.computed.type),
      ),
  );
  const classes = all.filter(i => i.op === "closure" && i.args.length && detached.has(i.x.code.fn.classNode));
  // What is stored to something that stands for a built-in can only be read by name from the built-in itself.
  const isDivided = (c: Class) => !!plan.inference.writtenOpaque(c.singleton);
  // A program asks this in order to skip such a key.
  const isGuard = (i: Instr, c: Class) => i.op === "has" && c.singleton === snapshot.realm.Object.prototype;
  const divided = all.filter(
    i =>
      (/^(get|has|ownValue)$/.test(i.op) &&
        i.arms.some(arm => arm.how !== "named" && arm.type.cls.some(c => isDivided(c) && !isGuard(i, c)))) ||
      (/^(set|delete)$/.test(i.op) && !isHidden(i.args[1].x) && i.args[0].type.cls.some(isDivided)) ||
      (/^(keys|copy)$/.test(i.op) && i.args.some(v => v.type.cls.some(isDivided))),
  );
  const inexact = [
    ...members.map((i): [Instr, string] => [i, "a member of a built-in under a computed key"]),
    ...classes.map((i): [Instr, string] => [i, "a detached method of a class created at run time"]),
  ];
  if (snapshot.signatures.closed) {
    for (const [i, what] of [...wrong, ...inexact]) i.error = `${what}, in a closed program`;
    return [];
  }
  // Not an error under that rule, since the store to a built-in may never happen.
  for (const i of divided) inexact.push([i, "the keys of a built-in that may have been changed"]);
  // What only a wrapper can be asked for is found out at run time.
  return [...plan.errors, ...inexact].filter(([i]) => i.op === "prototypeOf" || blamed(i).length);
}

const ownValue = (o: unknown, key: string) => Object.getOwnPropertyDescriptor(o, key)?.value;
/** What `identify` in engine.js knows a built-in by, as this process has it. */
function markOf([root, ...steps]: any[]): { name?: string; key?: string } {
  try {
    let o = root.includes(":") ? process.getBuiltinModule(root) : (globalThis as any)[root];
    for (const [how, key] of steps) o = how === "prototype" ? Object.getPrototypeOf(o) : how === "value" && o[key];
    const C = typeof o === "function" ? o : ownValue(o, "constructor");
    if (types.isProxy(o) || types.isProxy(C) || o === globalThis) return {};
    // This throws for a function that is no constructor.
    if (C === o) Reflect.construct(Object, [], C);
    const name = typeof C === "function" && ownValue(C, "name");
    if (name && typeof name === "string") return { name: name.replace(/\d+$/, "") };
    if (C === o) return {};
    // The longest is unlikely to be that of other objects too.
    const [key] = Object.getOwnPropertyNames(o).sort((a, b) => b.length - a.length);
    // An empty prototype is not worth loading its module.
    return !key && root.includes(":") ? { name: root } : { key };
  } catch {
    return {};
  }
}
/** These have to keep their identity even if the engine is the first to send them. */
const isNamed = (path: any[]): boolean =>
  path.length === 1 ||
  (path.at(-1)[1] === "prototype"
    ? isNamed(path.slice(0, -1))
    : path.at(-1)[0] === "prototype" || (path.at(-1)[0] === "value" && /^[A-Z]/.test(path.at(-1)[1])));
/** The engine may load those modules for that, and a few warn of it. */
export const WARNS = /^node:(_stream_wrap|_tls_\w+|quic|\w+\/iter)$/;
export const markOfPath = (path: unknown[]) => (isNamed(path) && !WARNS.test(`${path[0]}`) ? markOf(path) : undefined);
/** In the order of the prelude's BUILTINS. */
type Builtins = [path: unknown[], mark: ReturnType<typeof markOfPath>][];
/** The engine sends a method of the language as a handle until it knows its position. This tells which ones the program may compare. */
function comparedMethods(program: ProgramText) {
  const ofObjects = new Set(program.all(/\.(toString|valueOf|hasOwnProperty)\b(?![.(])/g));
  const names = new Set(program.all(/\.prototype(?:\.|\[Symbol\.)(\w+)\b(?!\]?[.(])/g)).intersection(
    new Set([
      ...program.all(/\.(\w+)\]? ?[!=]==? ?(?!null\b|void\b|undefined\b)[a-zA-Z_$]/g),
      ...program.all(/[!=]= ?[\w$.[]{1,80}\.(\w+)\b(?!\]?[.([])/g),
    ]),
  );
  if (names.has("iterator")) names.add("values").add("entries");
  return (path: any[]) => {
    if (path.length < 3 || path.at(-1)[0] !== "value" || !path.at(-2).includes("prototype")) return false;
    const name = path.at(-1)[1].symbol?.slice("Symbol.".length) ?? path.at(-1)[1];
    // The shortest paths to the prototypes of objects and functions start at "globalThis" and "isNaN".
    if (path[0] === "globalThis" && ofObjects.has(name)) return true;
    return names.has(name) && /^(globalThis|isNaN|\w*Array|Error|RegExp|Date|Map|Set|Promise)$/.test(path[0]);
  };
}
/** What the engine's half of the bridge needs for an open program. */
function openSource(snapshot: Snapshot, builtins: Builtins): Bridge["open"] {
  const [byMark, keys] = [new Map<string | null, unknown[]>(), new Set<string>()];
  const isCompared = comparedMethods(snapshot.text.own);
  for (const [n, [path, mark]] of builtins.entries()) {
    if (!mark && isCompared(path)) byMark.getOrInsert(null, []).push([n, path]);
    if (!mark) continue;
    const { name, key } = mark;
    if (key) keys.add(key);
    byMark.getOrInsert(name || key || null, []).push([n, path]);
  }
  const spellings = { meta: "import.meta", offerPlugins: "meta.__askPlugins", import: "import(", require: "require" };
  const operations = (Object.keys(spellings) as (keyof typeof spellings)[]).filter(
    name => snapshot.text.has(spellings[name]) || (name === "require" && snapshot.words.has("__module")),
  );
  const imported = snapshot.text.all(/\bimport\("([\w:/]+)"\)/g).filter(isBuiltin);
  // The system library leaves some members of its modules to the engine.
  if (snapshot.parts?.hasSystem) imported.push(...snapshot.text.all(/["`](node:[\w/]+)/g).filter(isBuiltin));
  const loadsCode = snapshot.text.own.has(/\b(dlopen|ModuleGraph|Bun\.jest)\b/);
  const movers: ("worker" | "reader")[] = [];
  if (snapshot.words.has("Worker")) movers.push("worker");
  if (!snapshot.parts?.hasSystem && snapshot.words.has("byob")) movers.push("reader");
  const named = [...byMark].map(([mark, listed]): [string | null, string] => [mark, JSON.stringify(listed)]);
  const postsMessages = snapshot.realm.__mentions.messages;
  return { loadsCode, postsMessages, named, keys: [...keys], movers, operations, imported };
}

/** As the script of a worker, the engine's program then runs `entry`. */
export const runningInWorkers = (program: string, entry: string) =>
  program.replace("\nconst __running = ", head => `${head}!Bun.isMainThread ? import(${JSON.stringify(entry)}) : `);
/** The JSON of a `Bridge`, or undefined if nothing can start the engine. */
export function engineSource(plan: Plan): string | undefined {
  const { snapshot, objects } = plan.inference;
  if (!plan.owner.keys().some(i => i.op === "native" && i.x === "host_switch")) return;
  const names = new Set([...objects.keys()].flatMap(o => (snapshot.paths.get(o)?.[0] as string) ?? []));
  const paths = Array.from(snapshot.open ? snapshot.prelude("BUILTINS") : [], o => snapshot.paths.get(o)!);
  return engineProgram(
    snapshot,
    names,
    paths.map(path => [path, markOfPath(path)]),
  );
}
/** Those of streams. Arrays have most of their names too, so these only count beside a module that brings the operators. */
const mayUseOperators = (program: ProgramText) =>
  program.has(/[."](toArray|drop|take)\b/) ||
  (program.has(/\.(map|filter|flatMap|forEach|reduce|every|some|find)\b/) &&
    (program.has(LOADS_OPERATORS) || program.has(IMPORTS_OPERATORS)));
/** Those of a child. One with a pipe for its stdin, which is the default, brings the operators itself. */
const mayOperateOnPipes = (program: ProgramText) =>
  program.has(/\b(spawn|fork)\b/) &&
  program.has(/\bstdio\b/) &&
  program.has(
    /\.stdio\b|[."](toArray|drop|take)\b|\bstd(out|err)\d*\??\.(map|filter|flatMap|forEach|reduce|every|some|find)\b/,
  );
/** Whether it may ask `Bun.build` for more than a bundle: it has the name of such an option, or options that are not spelled out. */
function mayCompile(program: ProgramText) {
  const places = [
    /(\bBun|\("bun"\))\??\.build\b/g,
    /\} = (globalThis\.)?Bun\b(?<=\bbuild\b[^{};]*\} = [\w.]+)/g,
    /\bbuild\d*\(\{[^;]{0,2000}?\bentrypoints\b/g,
  ].flatMap(pattern => Array.from(program.source.matchAll(pattern), match => match.index));
  if (!places.length || !places.some(testForCode(program.source))) return false;
  return program.has(
    /[{,]\s*"?(compile|check|dts)"?\s*[:,}]|\.(compile|check|dts) = |["`]bun-(linux|darwin|windows|\$)|\bbuild\d*\((?!\{)|\bbuild\d*\(\{[^;]{0,2000}?\.\.\./,
  );
}
/** "names" are the globals and modules that the paths of built-ins start from. */
export function engineProgram(snapshot: Snapshot, names: Set<string>, builtins: Builtins) {
  const units = [...snapshot.units.values()].map(unit => unit.text);
  const program = snapshot.text.own;
  const words = program.has(COMPUTES_MODULES)
    ? NAMES_MODULE.flatMap(pattern => program.all(pattern))
    : program.all(
        /"(node:[\w/]+)(?=")(?<!(?:__module|require)\(".{0,40})|(?:__module|require|import)\("(\w*[-@][\w/-]+)"\)/g,
      );
  const hasPlugins =
    program.has(/(\bBun|"bun"\))\.plugin\b|\} = (globalThis\.)?Bun\b(?<=\bplugin\b[^{};]*\} = [\w.]+)/) ||
    (program.has(/\bplugin\b/) && program.has(/\("bun"\)/));
  const required = [...new Set(words)].filter(isProvided);
  // The system library may leave it to the engine.
  if (snapshot.parts?.hasSystem && program.has(/\("(node:)?ws"\)/)) required.unshift("ws");
  const givers = !snapshot.realm.__mentions.gifts
    ? undefined
    : snapshot.parts?.hasSystem
      ? []
      : [...giversOfBun(program)];
  if (program.has(/\b[Ff]ormData\b/)) givers?.push("FormData");
  // Those of TOML and JSON5 keep no wrappers, so a copy would take more memory.
  const readers = program.has(/\bBun\.YAML\.stringify\b/) ? ["Bun.YAML.stringify"] : [];
  const open = snapshot.open ? openSource(snapshot, builtins) : undefined;
  // The system library has streams of its own, but for those of a worker.
  const getsStreams =
    !snapshot.parts?.hasSystem || (program.has("worker_threads") && program.has(/\bstd(out|err): ?(true|!0)/));
  const usesOperators = !getsStreams || !mayUseOperators(program) ? 0 : mayOperateOnPipes(program) ? 2 : 1;
  const [roots, needsCompilers] = [[...names], mayCompile(program)];
  const bridge: Bridge = { roots, required, hasPlugins, needsCompilers, usesOperators, units, givers, readers, open };
  return JSON.stringify(bridge);
}

/** An index of an array may come as text, from a match for one. The name of a method is mostly spelled. */
const seemsElement = ({ node, args: [list, key] }: Instr) =>
  !key.type.atoms &&
  !key.type.cls.length &&
  node.type === "MemberExpression" &&
  list.type.cls.length > 0 &&
  list.type.cls.every(c => c.kind === "array" && !isNever(c.elements.type));
