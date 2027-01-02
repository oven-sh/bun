// Whole-program type inference. Starts from "nothing runs" and grows until no type changes.

import { types } from "node:util";
import { directionOf } from "./direction";
import { admits, ANY_KEY, isFinite, isNumeric, keysOf, type Keys } from "./keys";
import { Lookout } from "./lookout";
import {
  ABOVE,
  awaitedEntries,
  hasDirective,
  initializesThis,
  isClassKey,
  isVariadic,
  Lowering,
  SPREAD,
  takesKey,
  usesThis,
  WALKERS,
  type Code,
} from "./lower";
import { COUNT_BYTES, countsCharacters, NATIVES } from "./natives";
import { ACTIONS, places, TAIL_CALL } from "./places";
import { Queues } from "./queues";
import { RUNTIME } from "./runtime";
import { contains, HIDDEN, isFunction, isReserved, prefixOfName, type Fn, type Node, type Var } from "./scope";
import { functionName, isHidden, MAKER, type Global, type Key, type Snapshot } from "./snapshot";
import { base, dropRepeated, EMPTY, Instr, isQuiet, toSSA, type Block, type RegBlock } from "./ssa";
import * as T from "./types";
import { constantOf, filter, instanceOf, isNever, join, make, NEVER, type Type } from "./types";
import { refusalOfCall } from "./wording";

let nextSlot = 0;
/** What ON_HOST has for a method of this name. */
const shortcutOf = (name = "") =>
  WALKERS.test(name) ? name : /^(read|write|get|set)(U?[Ii]nt\d|Float|Double)/.test(name) && "access";

export class Slot {
  id = nextSlot++;
  type = NEVER;
  growth = 0;
  /** One may be there several times. Sorting those out now and then takes less than a set. */
  readers?: Instr[];
  distinctReaders = 0;
  /** Slots that hold whatever this one does. */
  into?: Slot[];
  /** The rule by which it does not own its value. */
  weak?: string;
}

export class Field extends Slot {
  /** The values that build-time objects have here are part of `type`. */
  read = false;
  /** Assigned outside of a constructor, so a build-time object's value is no constant. */
  assigned = false;
  /** Assigned through `this`, so most instances will have it. */
  constructed = false;
  /** Defined, which unlike an assignment passes an inherited setter by. */
  defined = false;
  offset = 0;
  /** Lives in the object's side table instead of at an offset. */
  external = false;
  /** Is at an offset until it is deleted. That leaves a hole for good, and from then on it is as if external. */
  removable = false;
  constructor(
    public cls: Class,
    public key: Key,
  ) {
    super();
  }
}

const KEY_KINDS = ["numbers", "strings", "symbols"] as const;
type KeyKind = (typeof KEY_KINDS)[number];

export interface Region {
  id: number;
  parent: Region | null;
}

export class Class {
  fields = new Map<Key, Field>();
  /** Notifies whoever depends on the facts below. */
  facts = new Slot();
  /** Keys that every instance has by the time anything can see it, in creation order. */
  definite: Key[] | null = null;
  /** How many of those keys are created in the same order, and before any other, in every instance. */
  ordered: Key[] | null = null;
  unsure = new Set<Key>();
  statics: any[] = [];
  singleton?: any;
  /** The function of the program that makes the instances, unless the class is shared by several places. */
  origin?: Fn;
  literalKeys?: Key[];
  /** Points at a prototype made at run time, which comes before `proto`. */
  delegate?: Field;
  type?: Type;
  /** In an object that is not indexed, what is stored under computed numbers. */
  elements = new Slot();
  /** Element types by index, for as long as the array is a literal that nothing changes. */
  tuple: Slot[] | null = null;
  shrinks = false;
  /** What is stored under keys that are only known at run time. */
  computed = new Slot();
  summaries: Partial<Record<KeyKind, { slot: Slot; seen: number }>> = {};
  reflected = false;
  enumerated = false;
  deletesComputed = false;
  /** That is not only because the engine may do anything to what it has been shown. */
  expectsDeletion = false;
  /** It may get a property in front of an accessor that it inherits, under a computed key. */
  hidesAccessors = false;
  frozen = false;
  /** Property attributes are set or asked for at run time. */
  attributed = false;
  /** An element may be stored under a key that is no index, such as -1, 0.5 or undefined. */
  strays = false;
  /** Its length may pass MAX_LENGTH. The elements from there on are strays, and that length is stored apart. */
  sparse = false;
  /** What a typed array has under undefined, null and the booleans, which is not converted. */
  unconverted = new Slot();
  deletes = false;
  isArguments = false;
  /** A handle to an object of the engine. */
  host = false;
  /** A built-in, of which the engine has its own version. A stand-in has none of that version's data. */
  shared = false;
  standIn = false;
  /** Stands for a built-in prototype, or for a method of one, that a computed key has found. */
  inherited = false;
  /** Of such a class: whether the program may store to it. */
  isWritten = false;
  falsy = false;
  /** One of the few classes whose objects carry their keys and prototype with them. See open/infer.ts. */
  dynamic = false;
  /** The dynamic class that its objects have been given instead. */
  replacement?: Class;
  /** Own accessors, which every instance has. */
  accessors = new Map<Key, PropertyDescriptor>();
  leaksFromConstructor = false;
  code?: Code;
  region: Region | null = null;
  constructor(
    public id: number,
    public name: string,
    public kind: "object" | "array" | "typed" | "function" | "cell" | "symbol" | "bigint",
    public proto: any,
  ) {}
  get indexed() {
    return this.kind === "array" || this.kind === "typed";
  }
  has(key: Key) {
    if (this.accessors.has(key) || this.dynamic) return true;
    if (isHidden(key)) {
      if (key === HIDDEN + "value" || this.kind === "cell" || (this.code && !this.singleton))
        return this.fields.has(key) && !(this.code && this.unsure.has(key));
    } else if (this.deletesComputed || (this.enumerated && this.ordered && !isAmong(key, this.ordered))) return false;
    return !this.unsure.has(key) && (this.definite ? isAmong(key, this.definite) : this.fields.has(key));
  }
}

const keySets = new WeakMap<Key[], Set<Key>>();
/** The list must not change afterwards. */
const isAmong = (key: Key, keys: Key[]) =>
  keys.length < 256 ? keys.includes(key) : keySets.getOrInsertComputed(keys, () => new Set(keys)).has(key);

/** One specialization of a function. */
export class Instance {
  /** See `awaitedEntries`. */
  isAwaited = false;
  frameKeys?: Key[];
  params: (Slot | undefined)[] = [];
  result = new Slot();
  /** Some call names this very function for what may be no array, rather than finding it among others. */
  isNamed = false;
  /** Its function, or for a built-in that has one caller, the function that calls it. */
  origin?: Fn;
  /** Of its procedure. */
  name?: string;
  /** The number of steps in `context`. */
  depth: number;
  constructor(
    public id: number,
    public callee: Class,
    public blocks: Block[],
    public context: string,
    public caller: Instance | null,
    public region: Region | null,
    /** The class of `this`, while `this` is still under construction. */
    public constructs?: Class,
  ) {
    this.depth = context.split("/").length;
    const used = new Set<Instr>();
    for (const b of blocks)
      for (const list of [b.phis, b.instrs])
        for (const i of list) for (const v of i.args) if (v.op === "param") used.add(v);
    for (const i of blocks[0].instrs) if (i.op === "param" && used.has(i)) this.params[i.x] = new Slot();
  }
  get fn() {
    return this.callee.code!.fn;
  }
  /** The instructions that can run. */
  instrs() {
    const all: Instr[] = [];
    for (const b of this.blocks) {
      if (!b.reached) continue;
      for (const phi of b.phis) all.push(phi);
      for (let n = 0; n < b.length; n++) all.push(b.instrs[n]);
    }
    return all;
  }
  isNewThis(v: Instr) {
    return !!this.constructs && base(v).op === "param" && base(v).x === 1;
  }
}

/** One place to look for a property. A lookup goes on to the next step if the property may be absent. */
export type Step =
  | { field: Field; object?: any; via?: Field; optional: boolean }
  | { value: unknown }
  | { accessor: PropertyDescriptor };

/** What an instruction does for one part of its operand's type. */
export interface Arm {
  type: Type;
  how: "named" | "length" | "element" | "computed" | "absent" | "call" | "host" | "trap";
  steps?: Step[];
  field?: Field;
  target?: Instance;
  /** The class that `new` creates. */
  creates?: Class;
  /** Its prototype, if the class is dynamic. */
  prototype?: object;
  /** The index is known to be in bounds. */
  safe?: boolean;
  /** Applies to this computed key only. The next arm has the same `type`. */
  key?: Key;
  result?: Type;
  /** A computed read may end in a built-in prototype. */
  inherits?: boolean;
  /** The getter or setter, if `target` passes it on to the engine. */
  accessor?: unknown;
  /** What a computed store may write. */
  slots?: Slot[];
  error?: string;
}

export const TYPED: Record<string, [string, Type]> = {
  Int8Array: ["i8", T.int(-128, 127)],
  Uint8Array: ["u8", T.int(0, 255)],
  Uint8ClampedArray: ["u8", T.int(0, 255)],
  Int16Array: ["i16", T.int(-32768, 32767)],
  Uint16Array: ["u16", T.int(0, 65535)],
  Int32Array: ["i32", T.INT32],
  Uint32Array: ["u32", T.int(0, 2 ** 32 - 1)],
  Float32Array: ["f32", make(T.DOUBLE)],
  Float64Array: ["f64", make(T.DOUBLE)],
  Buffer: ["u8", T.int(0, 255)],
  /** The storage of an ArrayBuffer. */
  Bytes: ["u8", T.int(0, 255)],
};

const UNDEFINED = make(T.UNDEF);
const BOOLEAN = make(T.BOOL);
const STRING = make(T.STR);
const SMALL_FUNCTION = 200;
const LARGE_FUNCTION = 20000;
const MEGAMORPHIC = 24;
const MAX_CONTEXT = 12;
const MAX_INSTANCES = 40000;
const MAX_COPIES = 40;
const MAX_WORK = 1.5e8;
const CLASSES_PER_WORK = 32;
/** Built-ins that neither change nor keep their arguments. */
const READERS =
  /^(console\.\w+|structuredClone|Bun\.(inspect|deepEquals)|node:util\.(inspect|format|isDeepStrictEqual))$/;
/** Under the `closed` rule, printing can still start the engine, which then has the event loop. */
const LOOP_REQUESTS = /^(return|(end|fail)TopLevel|prepareTicks|(start|stop|change)Timer|addTask|error|throw|handle)$/;
const MAX_KEY_ARMS = 4;
/** As the key of an arm: any string or symbol that is no index. */
export const ANY_NAME = Symbol("any name");
const KEYED = new Set(["get", "set", "has", "delete"]);
const CONVERTS = new Set(["binary", "tonumber", "tostring", "lt", "le", "gt", "ge", "leq", "seq", "instanceof"]);
const INSPECTING = new Set(["keys", "copy", "attributes", "freeze", "create", "prototypeOf"]);
const CACHED = new Set(["get", "set", "has", "call", "new", "pi", "is", "seq", "typeof", "instanceof"]);
export const isIndex = (key: unknown) =>
  typeof key === "string" && (isNumeric(key) || /^(undefined|null|true|false)$/.test(key));
export const changesProtocol = (key: Key) =>
  typeof key === "symbol"
    ? key !== Symbol.toStringTag && !!key.description?.startsWith("Symbol.")
    : /^(constructor|undefined|null|true|false|NaN|Infinity|[-\d].*)$/.test(key);
/** Whether a key is one of some constants that are written next to its use. */
const isChosen = (key: Instr) => base(key).op === "phi" && base(key).args.every(v => v.op === "const");
/** Whether such a key may name a property in the side table of an array. A typed array ignores the numbers. */
export const mayBeFar = (key: Type) => !!(key.bits & (T.DOUBLE | T.STR) || key.hi > T.MAX_LENGTH);
export const mayPassDense = (key: Type) => mayBeFar(key) || key.hi > RUNTIME.MIN_FAR;
/** Whether this may delete the elements under ever new ids, which makes the array sparse. */
export const mayThin = ({ instance, args: [, { type }] }: Instr, c: Class) =>
  !instance.fn.prelude && !c.isArguments && !!(type.bits & (T.DOUBLE | T.STR) || type.hi >= 2 ** 30 - 1);
/** Whether it goes in small steps from a small number or a length, and so leaves no large gaps. */
function isCounter(position: Instr) {
  const sources = new Set([position]);
  for (const v of sources)
    if (v.op === "pi" || v.op === "tonumber") sources.add(v.args[0]);
    else if (v.op === "phi" || (v.op === "binary" && (v.x === "+" || v.x === "-")))
      for (const a of v.args) sources.add(a);
    else if (
      v.op === "const" ? typeof v.x !== "number" || !(Math.abs(v.x) <= 256) : v.op !== "get" || v.args[1].x !== "length"
    )
      return false;
  // A text may be longer than a dense array. A loop that starts from its length would fill the gap.
  return (
    [...sources].some(v => v.op === "phi") || ![...sources].some(v => v.op === "get" && v.args[0].type.bits & T.STR)
  );
}
export const mayStray = (c: Class, key: Type) =>
  !!(c.kind === "typed"
    ? key.bits & ~T.NUMBER
    : c.isArguments ||
      key.bits & ~(T.INT | T.NEGZERO) ||
      key.lo < 0 ||
      key.hi >= 2 ** 32 - 1 ||
      (c.sparse && mayPassDense(key)));
export const filledHoles = (t: Type) => (t.bits & T.HOLE ? join(filter(t, ~T.HOLE, true), UNDEFINED) : t);
const commonPrefix = (a: Key[], b: Key[]) => a.slice(0, a.findIndex((k, n) => k !== b[n]) >>> 0);

/** The name of a function of the program proves nothing, so it has to return such a test too. */
export function testsOwnKey(n: Node, object: Var, key: Var, helpersOf?: (call: Node, at: number) => Node[]): boolean {
  if (n?.operator === "&&") return [n.left, n.right].some(side => testsOwnKey(side, object, key, helpersOf));
  if (n?.type !== "CallExpression") return false;
  const name = (f: Node) => (f?.property ?? f)?.name;
  const [method, [first, second]] = [name(n.callee), n.arguments];
  const isIndirect = method === "call" || method === "apply";
  const callee = isIndirect ? n.callee.object : n.callee;
  const [o, k] =
    method === "hasOwnProperty" && !second
      ? [callee.object, first]
      : [first, method === "apply" ? second?.elements?.[0] : second];
  if (o?.v !== object || k?.v !== key) return false;
  const isNamed = (f: Node) => /^_*hasOwn(Prop|Property|Key)?(?![a-zA-Z])/.test(name(f));
  if (!helpersOf) return !callee?.v?.value && (isNamed(callee) || isNamed(callee?.v?.initializer));
  return (
    isNamed(callee) &&
    helpersOf(n, +isIndirect).every(({ params: [a, b], body }) => {
      const only = body.type === "BlockStatement" ? body.body.find((s: Node) => !s.directive)?.argument : body;
      return a?.v && b?.v && testsOwnKey(only, a.v, b.v);
    })
  );
}
export const helpersIn = (instance: Instance) => (call: Node, at: number) =>
  instance.blocks
    .flatMap(b => b.instrs.filter(i => i.op === "call" && i.node === call))
    .flatMap(i => i.args[at].type.cls)
    .flatMap(({ code }) => (code && (!code.fn.prelude || code.fn.name === "has") ? code.fn.node : []));
/** Whether a read is of a key that was just listed from its object, or tested for. */
function isOwnKey({ node, args, instance }: Instr, keys: unknown) {
  const list = /^(get|at)$/.test(base(args[1]).op) && base(base(args[1]).args[0]);
  if (
    list &&
    list.op === "call" &&
    list.args[0].type.only === keys &&
    list.args[2] &&
    base(list.args[2]) === base(args[0])
  ) {
    const { id, left } = list.node.parent;
    const reads = ({ node: r }: Node) =>
      r.written ||
      (r.parent.object === r && r.parent.parent.left !== r.parent && r.parent.computed) ||
      /^(length|sort)$/.test(r.parent.property?.name);
    if ((id ?? left)?.v?.refs.every(reads)) return true;
  }
  const [object, key] = [node?.object?.v, node?.property?.v];
  if (!object || !key) return false;
  const declares = ({ left }: Node) => (left.declarations?.[0].id ?? left).v === key;
  const tests = (n: Node) => testsOwnKey(n, object, key, helpersIn(instance));
  for (let inner = node, p = node.parent; p && !isFunction(p); inner = p, p = p.parent) {
    const lists =
      p.type === "ForInStatement"
        ? p.right
        : p.type === "ForOfStatement" && p.right.callee?.property?.name === "keys" && p.right.arguments[0];
    const guarded = lists
      ? lists.v === object && declares(p)
      : p.consequent === inner
        ? tests(p.test)
        : p.operator === "&&" && p.right === inner && tests(p.left);
    if (guarded)
      return ![...object.refs, ...key.refs].some(
        ({ node: r }: Node) => r.written && r.start >= inner.start && r.end <= inner.end,
      );
  }
  return false;
}
/** Whether a call is made by `call`, `apply` or a bound function. */
export const givesReceiver = ({ instance: { fn }, x }: Instr) =>
  fn.prelude ? /^(call|apply)$/.test(fn.name) || fn.node.parent?.arguments?.[0]?.name === "callWith" : !!x.explicitThis;
export function keyOf(v: Instr): Key | undefined {
  const c = constantOf(v.type);
  return c && (typeof c.value === "symbol" ? c.value : v.type.cls.length ? undefined : String(c.value));
}

/** The concatenation of the operands, if they are constants. */
function textOf({ args }: Instr) {
  if (!args.every(v => !v.type.cls.length && constantOf(v.type))) return;
  const text = args.map(v => `${constantOf(v.type)!.value}`).join("");
  if (text.length < 2000 && !isReserved(text)) return T.primitive(text);
}

/** Whether it calls a member of a built-in or spells the way to it, and so has no use for data under that name. */
function meansMember(i: Instr) {
  if (i.op === "has") return false;
  if (i.op !== "get" || i.instance.fn.prelude || i.node?.type === "CallExpression") return true;
  while (i.op === "get") i = base(i.args[0]);
  return i.op === "const" && i.type.cls.some(c => c.shared);
}

/** The keys under which something that stands for a built-in cannot be changed. */
const fixedKeysOf = (c: Class): Key[] =>
  c.kind === "function"
    ? ["name", "length", "caller", "arguments"]
    : c.name === "Object.prototype"
      ? ["__proto__"]
      : [];

const PRIMITIVES = [T.STRING, T.NUMBER, T.BOOL];
/** Splits a type into the parts that have their own prototype or layout. */
export function parts(t: Type): Type[] {
  const all: Type[] = [];
  for (const bits of PRIMITIVES) if (t.bits & bits) all.push(filter(t, bits, false));
  for (const c of t.cls) all.push(t.only === undefined ? (c.type ??= instanceOf(c)) : instanceOf(c, t.only));
  return all;
}

const seemsConstructor = ({ prelude, classNode, node }: Fn): boolean =>
  !prelude &&
  !classNode &&
  /^Function/.test(node.type) &&
  !!(node.parent?.init === node ? node.parent.id : node.id)?.v?.refs.some(
    ({ node: { parent: p } }: Node) => p?.type === "NewExpression" || p?.property?.name === "prototype",
  );

export class Inference {
  /** For a second attempt: past MAX_COPIES, calls of a built-in on mixed operands share an instance. */
  sharesCopies = false;
  /** The function of the prelude that "call", "apply" and "bind" use for a built-in method that a computed key finds. */
  callerOfFound = "callLeftOut";
  #copied = new Map<Fn, Set<Instr>>();
  classes = new Map<string, Class>();
  instances = new Map<string, Instance>();
  globals = new Map<Global, Slot>();
  objects = new Map<unknown, Class>();
  thrown = new Slot();
  /** Where an unknown key first met a function or an instance, which exposes all of its members. */
  opened = new Map<Node, { instance: Instance; type: Type }>();
  /** Where objects, arrays and functions first met in one type, earliest first. */
  mixing = new Map<Node, { fn: Fn; type: Type }>();
  /** The instances that dynamic functions point at. */
  entries = new Map<Class, Instance>();
  roots!: Record<"main" | "drainJobs" | "newTypeError" | "newStackOverflow" | "uncaught", Instance>;
  /** What reaches a handler, or leaves a function. */
  #thrownTo = new Map<Block | Instance, Slot & { from?: Set<Block | Instance> }>();
  #ids = new Map<unknown, number>();
  #templates = new Map<string, RegBlock>();
  #regions = new Map<string, Region>();
  protected queue = new Set<Instance>();
  #depth = 0;
  protected current!: Instance;
  protected instr!: Instr;

  #steps: object;
  #accessor: object;
  #definesAccessors = new Slot();
  #environment: object;
  /** What stands for each built-in that a computed key may find. It has the properties that the program adds. */
  #opaques = new Map<unknown, object>();
  #opaquesChange = new Slot();
  #builtinMembers = new Map<object, { opaque: Map<Key, object>; others: Map<Key, PropertyDescriptor>; type?: Type }>();

  constructor(public snapshot: Snapshot) {
    T.forgetClasses();
    T.limitTexts(snapshot.maxText);
    // How far an earlier attempt got must not show in the image.
    [this.thrown.id, this.#definesAccessors.id, nextSlot] = [0, 1, 2];
    this.#environment = snapshot.prelude("ENVIRONMENT");
    this.#accessor = snapshot.prelude("Accessor").prototype;
    this.#steps = snapshot.prelude("Steps").prototype;
  }
  /** The values that a message can describe. Generated code passes the name of the class of any other. */
  get offenders() {
    return make(T.NULLISH | T.BOOL | T.DOUBLE | T.STR);
  }
  run() {
    const { snapshot } = this;
    const main = this.class("main", "main", "function", null);
    main.code = { fn: snapshot.main, root: { fn: snapshot.main, env: snapshot.env } };
    const root = (c: Class) => this.instance(c, c.name, 1, "", null, null);
    const helper = (name: string) => root(this.codeOf(snapshot.prelude(name)));
    this.roots = {
      main: root(main),
      drainJobs: helper("drainJobs"),
      newTypeError: helper("newTypeError"),
      newStackOverflow: helper("newStackOverflow"),
      uncaught: helper("uncaught"),
    };
    [make(T.ATOM), T.LENGTH, T.LENGTH, this.offenders, make(T.ATOM)].forEach(
      (type, n) => (this.roots.newTypeError.params[n + 2]!.type = type),
    );
    this.roots.newStackOverflow.params[2]!.type = BOOLEAN;
    this.roots.uncaught.params[2] = this.thrown;
    if (this.roots.main.params[1]) this.roots.main.params[1].type = UNDEFINED;
    do this.solve();
    while (this.#findShrunkWalks() || this.#findEndlessRings() || this.#findReplaced());
    return this;
  }
  /** A ring of tail calls may only end by a throw or an exit. Its functions still need a way to return, to the loop of tails.ts. */
  #findEndlessRings() {
    const callees = new Map<Instance, Instance[]>();
    for (const f of this.instances.values()) {
      if (!isNever(f.result.type)) continue;
      const calls = f.blocks
        .flatMap(b => (b.reached && b.instrs[b.length - 1]) || [])
        .filter(i => i.op === "call" && (f.fn.prelude || places[i.site] % ACTIONS === TAIL_CALL));
      callees.set(
        f,
        calls.flatMap(i => i.arms.flatMap(arm => arm.target ?? [])),
      );
    }
    for (let size = 0; size !== (size = callees.size);)
      for (const [f, next] of callees) if (!next.some(g => callees.has(g))) callees.delete(f);
    const found = [...callees.keys()].filter(f => !f.fn.prelude);
    for (const f of found) this.write(f.result, UNDEFINED);
    return found.length > 0;
  }
  #walks = new Set<Instr>();
  /** The result of `map` only gets holes for lost elements if its callback can remove some. */
  #findShrunkWalks() {
    const [callers, removers] = [new Map<Instance, Instance[]>(), new Map<Class | undefined, Set<Instance>>()];
    const walks = [...this.#walks].filter(
      i => i.x === "walked" && i.block.instrs.indexOf(i) < i.block.length && i.args[0].type.cls.some(c => c.shrinks),
    );
    if (!walks.length) return false;
    walks.sort((a, b) => a.instance.id - b.instance.id);
    for (const f of this.instances.values())
      for (const b of f.blocks)
        for (const i of b.instrs.slice(0, b.reached ? b.length : 0)) {
          if (i.dynamic === "runs") removers.getOrInsert(undefined, new Set()).add(f);
          for (const { target, how, type } of i.arms) {
            if (target) callers.getOrInsert(target, []).push(f);
            if (i.op === "set" ? how === "length" : i.op === "pop" || i.op === "shift" || i.op === "truncate")
              removers.getOrInsert(type.cls[0], new Set()).add(f);
          }
        }
    const closed = new Set<unknown>();
    const removes = (f: Instance, c?: Class) => {
      const all = removers.get(c) ?? new Set();
      if (!closed.has(c))
        for (const g of (closed.add(c), all)) for (const caller of callers.get(g) ?? []) all.add(caller);
      return all.has(f);
    };
    const found = walks.filter(i =>
      i.args[0].type.cls.some(c => c.shrinks && (removes(i.instance, c) || removes(i.instance))),
    );
    for (const i of found) this.queue.add(Object.assign(i, { x: "shrunk", inputs: undefined }).instance);
    return found.length > 0;
  }
  protected solve() {
    for (const instance of this.queue) {
      this.evaluate(instance);
      this.write(this.thrown, join(this.roots.newTypeError.result.type, this.roots.newStackOverflow.result.type));
    }
  }

  // What open/infer.ts does differently.

  /** The class that has the code of a build-time function. */
  protected codeOf(f: unknown): Class {
    return this.classOf(f);
  }
  protected normal(t: Type) {
    return t;
  }
  protected calleeOf(t: Type): Class {
    return t.cls[0];
  }
  protected lowering(code: Code, argc: number) {
    return new Lowering(this.snapshot, code, argc);
  }
  /** The context of an instance that this call is to share with others, whatever the usual rules say. */
  protected sharedContext(fn: Fn, operands: Type[]): string | undefined {
    if (!this.sharesCopies || !fn.prelude || this.instr.op === "new") return;
    if (hasDirective(fn, "use shared") || hasDirective(fn, "use generic")) return;
    const sites = this.#copied.getOrInsertComputed(fn, () => new Set());
    if (sites.size < MAX_COPIES) sites.add(this.instr);
    if (sites.has(this.instr) || !operands.some(t => t.cls.length > 1)) return;
    const describe = ({ cls, only, bits }: Type) =>
      cls.length > 1 ? "many" : cls.length ? `c${cls[0].id}` : typeof only === "string" ? `s${this.id(only)}` : bits;
    return `t${fn.id}:${operands.map(describe)}`;
  }
  protected lookupInBuiltin(_object: unknown, _key: Key, _arm?: Arm, _ownOnly?: boolean): Step[] {
    return [];
  }
  get hasTooManyCopies() {
    return this.instances.size > MAX_INSTANCES;
  }
  #lookout = new Lookout(this);
  protected checkBudget() {
    if (this.snapshot.mixed && !this.snapshot.isSigned) this.#lookout.check();
    // Unless the build is strict, there is another way.
    if (
      this.snapshot.work > (this.snapshot.mixed && !this.snapshot.isSigned ? MAX_WORK / 9 : MAX_WORK) ||
      this.hasTooManyCopies
    )
      throw new Error(`unsupported: a program this large or this polymorphic\n${this.advice()}`);
  }

  advice(): string {
    const { source, rest } = this.snapshot;
    const quote = (n: Node) => `\`${source.slice(n.start, n.end).replace(/\s+/g, " ").slice(0, 60)}\``;
    const names = (t: Type) =>
      [...new Set(t.cls.map(c => c.name + (c.origin ? `@${c.origin.name}` : "")))].slice(0, 5).join(" | ");
    const lines = [...this.mixing].map(
      ([node, { fn, type }]) => `types mix in ${fn.name}: ${quote(node)} is ${names(type)}`,
    );
    const opened = [...this.opened].slice(0, 10).map(
      ([
        node,
        {
          instance: { fn, origin },
          type,
        },
      ]) =>
        `an unknown key opens ${names(type)} in ${(origin ?? fn).name}: ${fn.prelude ? `the built-in ${fn.name}` : quote(node)}`,
    );
    const cause = this.snapshot.stoppedAt.replace(/\s+/g, " ").slice(0, 200);
    return [
      ...rest.slice(0, 1).map(s => `run time starts at ${quote(s)}`),
      ...(cause ? [`the build could not run \`${cause}\``] : []),
      ...opened,
      ...new Set(lines),
    ].join("\n");
  }

  protected id(o: unknown) {
    if (!this.#ids.has(o)) this.#ids.set(o, this.#ids.size);
    return this.#ids.get(o)!;
  }
  protected read(slot: Slot) {
    const [i, readers] = [this.instr, slot.readers];
    if (!i) return slot.type;
    if (!readers) slot.readers = [i];
    else if (readers[readers.length - 1] !== i && readers.push(i) > 2 * slot.distinctReaders + 4)
      slot.distinctReaders = dropRepeated(readers);
    return slot.type;
  }
  protected wake(slot: Slot) {
    if (!slot.readers) return;
    for (const reader of slot.readers) {
      reader.inputs = undefined;
      this.queue.add(reader.instance);
    }
    slot.readers = undefined;
  }
  protected write(slot: Slot, t: Type) {
    this.snapshot.work++;
    if (!T.widenInto(slot, t)) return;
    this.wake(slot);
    if (slot.into) for (const next of slot.into) this.write(next, slot.type);
  }
  #connect(from: Slot, to: Slot) {
    (from.into ??= []).push(to);
    this.write(to, from.type);
  }
  #exceptions(to: Block | Instance) {
    if (!this.#thrownTo.has(to)) this.#thrownTo.set(to, Object.assign(new Slot(), { growth: -Infinity }));
    return this.#thrownTo.get(to)!;
  }
  #passExceptions(from: Block | Instance, to: Block | Instance) {
    const caught = this.#exceptions(to);
    if (!(caught.from ??= new Set()).has(from)) this.#connect(this.#exceptions(from), (caught.from.add(from), caught));
  }
  #learn<K extends keyof Class>(c: Class, fact: K, value: Class[K]) {
    if (c[fact] === value) return;
    c[fact] = value;
    this.wake(c.facts);
  }
  protected fail(what: string, arm?: Arm) {
    if (arm) Object.assign(arm, { how: "trap", error: what, steps: undefined, target: undefined, creates: undefined });
    this.instr.error = what;
    this.#lookout.noteFailure(this.instr);
    return NEVER;
  }

  // Classes

  protected class(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    let c = this.classes.get(key);
    if (!c) this.classes.set(key, (c = new Class(this.classes.size, name, kind, proto)));
    return c;
  }
  protected allocated(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    const { region } = this.current;
    const known = this.classes.size;
    const c = this.class(region ? `${key}@${region.id}` : key, name, kind, proto);
    if (c.id === known && key.includes(this.current.context)) c.origin = this.current.origin;
    return Object.assign(c, { region });
  }
  #site() {
    return `${this.current.context}/${this.instr.site}`;
  }
  typedClass(name: string) {
    const c = this.class(name, name, "typed", (this.snapshot.realm[name] ?? this.snapshot.prelude(name)).prototype);
    c.elements.type = TYPED[name][1];
    this.#bornWith(c, []);
    return c;
  }
  protected boxClass(name: string) {
    const host = name === "object" || name === "function";
    const c = this.class(
      `box ${name}`,
      host ? `engine ${name}` : "BigInt",
      host ? name : "bigint",
      host ? null : this.snapshot.realm.BigInt.prototype,
    );
    return Object.assign(c, { host, falsy: name === "zero" });
  }
  #bornWith(c: Class, keys: Key[], ordered = keys) {
    ordered = ordered.filter(k => !isHidden(k));
    const definite = c.definite?.filter(k => isAmong(k, keys)) ?? keys;
    if (c.ordered) ordered = commonPrefix(c.ordered, ordered);
    if (definite.length !== c.definite?.length) this.#learn(c, "definite", definite);
    if (ordered.length !== c.ordered?.length) this.#learn(c, "ordered", ordered);
  }
  #unsure(c: Class, key: Key) {
    if (c.unsure.has(key)) return;
    c.unsure.add(key);
    if (c.ordered?.includes(key)) c.ordered = c.ordered.slice(0, c.ordered.indexOf(key));
    this.wake(c.facts);
  }
  protected field(c: Class, key: Key): Field {
    let f = c.fields.get(key);
    if (!f) {
      c.fields.set(key, (f = new Field(c, key)));
      this.wake(c.facts);
    }
    return f;
  }
  #queues?: Queues;
  /** With what the build has left there. */
  #fill(slot: Slot, value: unknown, path?: string) {
    const type = this.typeOf(value, path);
    const hides =
      type.cls.length && !T.hasRef(slot.type) && (this.#queues ??= new Queues(this.snapshot)).mayStartAt(value);
    this.write(slot, hides ? instanceOf(type.cls[0]) : type);
    if (type.cls.length && !type.cls[0].singleton && slot.type.only === value) this.#constants.add(slot);
  }
  /** The places that may only ever have one object of the build, unless its class alone says which. */
  #constants = new Set<Slot>();
  /** A cache that the program replaces has to be able to die. So neither it nor its lists may be constants. */
  #findReplaced() {
    const { snapshot } = this;
    const replaced: unknown[] = [];
    for (const [global, slot] of this.globals)
      if (!global.v.fn.prelude && !T.constantOf(slot.type)) replaced.push(global.value);
    for (const c of this.classes.values())
      for (const f of c.shared || c.statics.length > 16 ? [] : c.fields.values())
        if (f.assigned && !isHidden(f.key))
          for (const o of c.statics) replaced.push(snapshot.properties(o).get(f.key)?.value);
    const containers = this.#queues?.containersIn(replaced, this.objects);
    const slots = [...this.#constants].filter(slot => containers?.has(slot.type.only));
    for (const slot of slots) (this.#constants.delete(slot), this.write(slot, instanceOf(slot.type.cls[0])));
    return slots.length > 0;
  }
  #includeStatic(f: Field, o: unknown) {
    const d = this.snapshot.properties(o).get(f.key);
    const path = `${f.cls.kind === "object" && f.cls.proto ? f.id : this.id(o)}.${String(f.key)}`;
    if (d && "value" in d) this.#fill(f, d.value, path);
  }
  #open(f: Field): Field {
    if (f.read) return f;
    f.read = true;
    if (!f.cls.dynamic) for (const o of f.cls.statics) this.#includeStatic(f, o);
    if (!isHidden(f.key)) this.#connect(f.cls.computed, f);
    if (!f.cls.indexed && isNumeric(f.key)) this.#connect(f.cls.elements, f);
    return f;
  }
  protected readField(f: Field): Type {
    return this.read(this.#open(f));
  }
  /** All of the fields that one kind of unknown key can name, as one slot. They widen, so it does not. */
  #summary(c: Class, kind: KeyKind): Slot {
    const summary = (c.summaries[kind] ??= { slot: Object.assign(new Slot(), { growth: -Infinity }), seen: 0 });
    while (summary.seen < c.fields.size) {
      const added = [...c.fields.values()].slice(summary.seen);
      summary.seen = c.fields.size;
      for (const f of added) if (admits({ names: [], [kind]: true }, f.key)) this.#connect(this.#open(f), summary.slot);
    }
    return summary.slot;
  }
  #assign(f: Field, t: Type) {
    this.write(f, t);
    if (f.assigned) return;
    f.assigned = true;
    this.wake(f.cls.facts);
  }

  typeOf(value: unknown, path?: string): Type {
    if (typeof value === "bigint" && !this.snapshot.mixed) throw new Error("unsupported: BigInt");
    if (isReserved(value)) return STRING;
    const isReference = Object(value) === value || typeof value === "symbol" || typeof value === "bigint";
    return isReference ? instanceOf(this.classOf(value, path), value) : T.primitive(value);
  }
  /** Build-time containers share a class if they were found along the same `path`. */
  #descent = 0;
  #deferred: (() => void)[] = [];
  /** A linked list from the build may be longer than the stack is deep. */
  #descend(visit: () => void) {
    if (this.#descent > 500) return void this.#deferred.push(visit);
    this.#descent++;
    try {
      visit();
      while (this.#descent === 1 && this.#deferred.length) this.#deferred.pop()!();
    } finally {
      this.#descent--;
    }
  }
  classOf(o: any, path = `#${this.id(o)}`): Class {
    let c = this.objects.get(o);
    if (c) return c;
    const { snapshot } = this;
    const proto = typeof o === "symbol" ? snapshot.realm.Symbol.prototype : Object.getPrototypeOf(o);
    const properties = snapshot.properties(o);
    const keys = [...properties.keys()];
    const plain = proto === snapshot.realm.Object.prototype || !proto;
    const name = plain
      ? `{${keys.slice(0, 4).map(String)}}`
      : (functionName(Object.getOwnPropertyDescriptor(proto, "constructor")?.value) ?? "object");
    const special = (d: PropertyDescriptor) => !d.writable || !d.enumerable || (plain && typeof d.value === "function");
    if (typeof o === "symbol") c = this.class("symbol", "symbol", "symbol", proto);
    else if (typeof o === "bigint") c = this.boxClass(o ? "bigint" : "zero");
    else if (properties.has(HIDDEN + "inherited")) {
      const family: string = properties.get(HIDDEN + "inherited")!.value;
      c = this.class(
        `inherited ${family} ${this.id(proto)}`,
        family,
        family.includes("method") ? "function" : "object",
        proto,
      );
      c.inherited = true;
      if (c.isWritten) this.wake(this.#opaquesChange);
    } else if (ArrayBuffer.isView(o) && !types.isDataView(o)) {
      if (!(name in TYPED) || !snapshot.builtins.has(proto)) throw new Error(`unsupported: ${name}`);
      c = this.typedClass(name);
    } else if (Array.isArray(o) && !snapshot.builtins.has(o))
      c = this.class(`[${path}]${this.id(proto)}`, "Array", "array", proto);
    // An accessor belongs to the class, and so to all its instances.
    else if (
      (properties.has(HIDDEN + "keys") || o instanceof snapshot.realm.WeakMap) &&
      properties.values().every(d => "value" in d)
    )
      c = this.class(`<${path}>${this.id(proto)}`, name, "object", proto);
    else if (
      typeof o === "function" ||
      snapshot.prototypes.has(o) ||
      snapshot.hosts.has(o) ||
      snapshot.paths.has(o) ||
      (plain && (!proto || !keys.length)) ||
      [...properties.values()].some(special)
    ) {
      const callable = typeof o === "function";
      c = this.class(
        `=${this.id(o)}`,
        callable ? `function ${functionName(o) ?? ""}` : name,
        callable ? "function" : "object",
        proto,
      );
      c.singleton = o;
      const root = snapshot.closure(o);
      if (root) c.code = { fn: root.fn, root: root.within ?? root, sharesCaptures: !!root.within };
    } else c = this.class(plain ? JSON.stringify(keys) : `new ${this.id(proto)}`, name, "object", proto);

    if (
      c.code?.fn.node.generator &&
      o.prototype &&
      (Reflect.ownKeys(o.prototype).length || Object.getPrototypeOf(o.prototype) !== proto.prototype)
    )
      throw new Error("unsupported: a generator with a prototype of its own");
    c.shared = snapshot.paths.has(o);
    c.standIn =
      snapshot.mixed && c.shared && (snapshot.standIns.has(o) || snapshot.hosts.has(o) || o === snapshot.realm);
    if (plain) c.literalKeys = keys;
    this.objects.set(o, c);
    c.statics.push(o);
    if (Object(o) === o && !Object.isExtensible(o)) this.#learn(c, "frozen", true);
    for (const [key, d] of properties) if (!("value" in d)) c.accessors.set(key, d);
    this.#bornWith(c, keys);
    this.#descend(() => {
      for (const key of keys) if (this.field(c, key).read) this.#includeStatic(c.fields.get(key)!, o);
    });
    const indices = c.kind === "array" && snapshot.fewIndices(o);
    if (indices) {
      this.write(c.elements, make(T.HOLE));
      for (const n of indices) this.#fill(c.elements, o[n], `${c.id}[]`);
    } else if (c.kind === "array")
      for (let n = 0; n < o.length; n++)
        n in o ? this.#fill(c.elements, o[n], `${c.id}[]`) : this.write(c.elements, make(T.HOLE));
    return c;
  }
  protoOf(part: Type) {
    const { realm } = this.snapshot;
    if (part.cls.length) return part.cls[0].proto;
    return (part.bits & T.STRING ? realm.String : part.bits & T.NUMBER ? realm.Number : realm.Boolean).prototype;
  }
  inherits(c: Class, proto: any) {
    const first = this.#flavoredProto(c) ?? c.proto;
    return first === proto || Object.prototype.isPrototypeOf.call(proto, first);
  }
  /** That of an async function or a generator that is made at run time. Lookups pass over it. */
  #flavoredProto(c?: Class): object | undefined {
    if (!c?.code || c.singleton || c.code.resume) return;
    const { async, generator } = c.code.fn.node;
    if (async || generator) return this.snapshot.prelude("FUNCTION_PROTOTYPES")[+!!async + 2 * +!!generator];
  }

  // Properties

  /** Fails `arm`, if there is one, where the answer is not known. */
  #lookup(part: Type, key: Key, arm?: Arm, ownOnly = false, reads = this.instr?.op === "get"): Step[] {
    const steps: Step[] = [];
    let object = part.cls.length ? part.only : this.protoOf(part);
    let c = part.cls[0] ?? this.classOf(object);
    if (c.isArguments && ownOnly && (key === "callee" || key === Symbol.iterator))
      return this.#unknown("reflecting on a built-in property", arm);
    if (key === MAKER) this.field(c, key);
    if (key === HIDDEN + "boundTarget" && c.code?.fn.prelude && c.code.fn.parent!.name === "bind")
      return [
        c.singleton
          ? { value: c.code.root.env("target") }
          : { accessor: { get: this.snapshot.prelude("BOUND").target } },
      ];
    if (
      (key === "constructor" || key === Symbol.toStringTag) &&
      c.code?.fn.prelude &&
      c.code.fn.parent!.name === "bind" &&
      !ownOnly &&
      !this.snapshot.open &&
      reads &&
      !c.fields.has(key)
    )
      return [
        c.singleton
          ? { value: (c.code.root.env("target") as any)[key] }
          : { accessor: { get: this.snapshot.prelude("BOUND")[key === "constructor" ? "maker" : "tag"] } },
      ];
    const flavor = +!!c.code?.fn.node.async + 2 * +!!c.code?.fn.node.generator;
    if (key === HIDDEN + "flavor") return [{ value: flavor }];
    if (key === HIDDEN + "boundName")
      return [{ value: `bound ${(c.singleton ? functionName(c.singleton) : c.code?.fn.name) ?? ""}` }];
    if (flavor && !c.singleton && !ownOnly && (key === "constructor" || key === Symbol.toStringTag))
      return [{ value: this.snapshot.prelude("FUNCTION_PROTOTYPES")[flavor][key] }];
    if (key === "constructor" && !ownOnly && !this.snapshot.open && this.inherits(c, this.#steps)) {
      const isGenerator = c.proto === this.snapshot.prelude("Generator").prototype;
      return [{ value: isGenerator ? this.snapshot.prelude("FUNCTION_PROTOTYPES")[2] : this.snapshot.realm.Iterator }];
    }
    if (key === HIDDEN + "allNames" || key === HIDDEN + "ownNames")
      return [{ value: c.shared ? this.snapshot.namesOfReal(c.singleton, key.endsWith("allNames")) : undefined }];
    if (key === HIDDEN + "additions") return [{ value: this.#additionsOf(c) }];
    if (key === HIDDEN + "source" && !c.inherited) return [{ value: this.snapshot.sourceOf(c.code?.fn, c.singleton) }];
    if (c.code && !c.singleton) {
      const { name, node } = c.code.fn;
      const optional = node.params?.findIndex((p: any) => /^(AssignmentPattern|RestElement)$/.test(p.type));
      if (c.code.fn.prelude && (key === "name" || key === "length") && c.code.fn.parent!.name === "bind")
        return [
          {
            accessor: {
              get: this.snapshot.prelude("BOUND")[
                key === "name" || !c.code.fn.free.values().some(v => v.name === "bound") ? key : "remaining"
              ],
            },
          },
        ];
      if (c.code.fn.prelude && key === "name") return [{ value: "" }];
      const field = (key === "name" || key === "length") && (this.read(c.facts), c.fields.get(key));
      const redefined = field && field.defined ? [{ field, optional: true }] : [];
      if (key === "name")
        return node.parent?.computed &&
          node.parent.value === node &&
          !(this.current.fn.prelude && this.current.fn.name === "namesOfFunctions")
          ? this.#unknown("a computed function name", arm)
          : [...redefined, { value: prefixOfName(node) + name }];
      if (key === HIDDEN + "name") return [{ value: name }];
      if (key === "length" || key === HIDDEN + "length")
        return [...redefined, { value: optional < 0 ? node.params.length : optional }];
      if (key === "prototype" && node.type !== "ArrowFunctionExpression")
        return this.#unknown(".prototype of a run-time function", arm);
    }
    if (part.cls.length) steps.push(...this.#addedTo(c, key));
    for (let via: Field | undefined; ;) {
      if (c.dynamic) return [...steps, ...this.lookupInBuiltin(c.proto ?? object, key, arm, ownOnly)];
      this.read(c.facts);
      const numbered = !c.indexed && isNumeric(key) && !isNever(this.read(c.elements));
      const open = !isHidden(key) && (c.deletesComputed || numbered || !isNever(this.read(c.computed)));
      const field = open ? this.field(c, key) : c.fields.get(key);
      const d = object === undefined ? undefined : this.snapshot.properties(object).get(key);
      if (c.accessors.has(key)) return [...steps, { accessor: c.accessors.get(key)! }];
      if (field && (object === undefined || field.assigned || open)) {
        const optional = !c.has(key);
        steps.push({ field, object, via, optional });
        if (!optional) return steps;
      } else if (d && !(c === part.cls[0] && this.#hasMoved(c, key))) return [...steps, { value: d.value }];
      if (this.snapshot.hosts.has(object) && !isHidden(key)) return this.#unknown(`the host API .${String(key)}`, arm);
      via = isHidden(key) ? undefined : c.delegate;
      if (ownOnly || !(via || c.proto)) return steps;
      c = via ? via.type.cls[0] : this.classOf((object = c.proto));
    }
  }
  #unknown(what: string, arm?: Arm): Step[] {
    if (arm) this.fail(what, arm);
    return [];
  }
  /** Whether a lookup with these steps can find nothing. */
  static mayMiss(steps: Step[]) {
    const last = steps.at(-1);
    return !last || ("field" in last && last.optional);
  }
  #stepsType(steps: Step[], onGetter: (getter: unknown) => Type): Type {
    let t = Inference.mayMiss(steps) ? UNDEFINED : NEVER;
    for (const s of steps) {
      if ("field" in s) t = join(t, this.readField(s.field));
      else t = join(t, "value" in s ? this.typeOf(s.value) : s.accessor.get ? onGetter(s.accessor.get) : UNDEFINED);
    }
    return t;
  }
  /** A class and those of its prototypes that the program made. */
  #chain(c: Class, inherited = true): Class[] {
    const chain = [c];
    if (inherited && c.delegate) chain.push((c = c.delegate.type.cls[0]));
    while (inherited && c.proto && !this.snapshot.builtins.has(c.proto)) chain.push((c = this.classOf(c.proto)));
    return chain;
  }
  #fieldsFor(c: Class, keys: Keys): Field[] {
    if (isFinite(keys)) return keys.names.flatMap(key => c.fields.get(key) ?? []);
    this.snapshot.work += c.fields.size >> 2;
    return [...c.fields.values()].filter(f => admits(keys, f.key));
  }
  /** Gives a class a run-time description of its keys, and returns what a computed read can find. */
  #reflect(start: Class, keys: Keys, inherited: boolean, enumerate = false): Type {
    let t = NEVER;
    for (const c of this.#chain(start, inherited)) {
      if (this.snapshot.hosts.has(c.singleton) || c.singleton === this.snapshot.realm) break;
      this.#learn(c, "reflected", true);
      if (enumerate) (this.#learn(c, "enumerated", true), this.#seeCharacters(c));
      this.read(c.facts);
      t = join(t, this.read(c.computed));
      if (c.kind === "typed") t = join(t, this.read(c.unconverted));
      else if (keys.numbers || keys.strings || keys.names.some(isNumeric))
        t = join(t, filter(this.read(c.elements), ~T.HOLE, true));
      if (keys.unnamed) continue;
      for (const kind of KEY_KINDS) if (keys[kind]) t = join(t, this.read(this.#summary(c, kind)));
      for (const key of keys.names) if (c.fields.has(key)) t = join(t, this.readField(c.fields.get(key)!));
    }
    return t;
  }
  /** The members of a built-in prototype. A computed read finds the opaque ones at run time, and has an arm for each of the others. */
  builtinMembers(proto: object | null) {
    const { snapshot } = this;
    let found = this.#builtinMembers.get(proto!);
    if (found) return found;
    this.#builtinMembers.set(proto!, (found = { opaque: new Map(), others: new Map() }));
    // The lookup may start in a built-in function, which must not be remembered as a prototype.
    const above = typeof proto === "function" ? snapshot.realm.Function.prototype : proto;
    for (let o = proto; o; o = Object.getPrototypeOf(o))
      for (const [key, d] of snapshot.properties(o)) {
        if (isHidden(key) || found.opaque.has(key) || found.others.has(key)) continue;
        const original =
          key === "__proto__" ? above : key === "prototype" ? d.value : typeof d.value === "function" && d.value;
        if (snapshot.paths.has(original)) found.opaque.set(key, this.#opaque(original, key, o));
        else if (
          "value" in d ||
          (snapshot.closure(d.get) &&
            !snapshot.stubs.has(d.get) &&
            o !== snapshot.realm.Function.prototype &&
            (snapshot.mixed || key !== "stack"))
        )
          found.others.set(key, d);
      }
    return found;
  }
  #opaque(original: object, key: Key, holder: object): object {
    const { snapshot } = this;
    if (this.#opaques.has(original)) return this.#opaques.get(original)!;
    const member = snapshot.prelude("opaque")(original, key, holder);
    this.#opaques.set(original, member);
    if (snapshot.open || snapshot.hosts.has(original) || snapshot.standIns.has(original)) return member;
    // It starts with what the program has done to the original during the build.
    const given = snapshot.library.get(original) ?? {};
    for (const [name, d] of snapshot.properties(original))
      if (d.enumerable && "value" in d && !isHidden(name) && !Object.hasOwn(given, name))
        Reflect.defineProperty(member, name, d);
    if (Object.isFrozen(original)) return Object.freeze(member);
    if (Object.isSealed(original)) return Object.seal(member);
    return Object.isExtensible(original) ? member : Object.preventExtensions(member);
  }
  /** What stands for this built-in, if the program may store to that. */
  writtenOpaque(original: unknown) {
    const member = this.#opaques.get(original);
    return member && this.objects.get(member)?.isWritten ? member : undefined;
  }
  #additionsOf(c: Class) {
    if (this.snapshot.open || !c.shared || !c.singleton || this.snapshot.hosts.has(c.singleton)) return;
    this.read(this.#opaquesChange);
    return this.writtenOpaque(c.singleton);
  }
  /** Whether it is data that the build has added to a built-in, and that lives on in what stands for that. */
  #hasMoved(c: Class, key: Key) {
    const member = !isHidden(key) && key !== "prototype" && this.#additionsOf(c);
    const d = member ? this.snapshot.properties(member).get(key) : undefined;
    return !!d?.writable && typeof d.value !== "function";
  }
  /** Depends on the instruction, so nothing may conclude from it what another one has read. */
  #addedTo(c: Class, key: Key): Step[] {
    const member = !isHidden(key) && key !== "prototype" && this.#additionsOf(c);
    if (!member || this.snapshot.properties(member).get(key)?.writable === false) return [];
    if (key in c.singleton && !this.#hasMoved(c, key) && (!this.instr || meansMember(this.instr))) return [];
    return this.#lookup(this.typeOf(member), key, undefined, true);
  }
  /** Whether a computed key finds only what stands for the members of this object. */
  isOpaque(c: Class) {
    return this.snapshot.builtins.has(c.singleton) || (c.shared && c.kind === "function" && !!c.singleton);
  }
  /** The built-in prototype in which a lookup ends. */
  builtinAbove(part: Type): object | null {
    const [c] = part.cls;
    return !c ? this.protoOf(part) : this.isOpaque(c) ? c.singleton : this.#chain(c).at(-1)!.proto;
  }
  #builtinOf(part: Type) {
    return this.builtinMembers(this.builtinAbove(part));
  }
  #inherits(i: Instr) {
    return (
      i.op === "get" &&
      (i.instance.fn.prelude
        ? hasDirective(i.instance.fn, "use inherited")
        : !isOwnKey(i, this.snapshot.realm.Object.keys))
    );
  }
  #computedValue(i: Instr, arm: Arm, keys: Keys): Type {
    const [c] = arm.type.cls;
    let t = arm.how === "computed" ? this.#reflect(c, keys, i.op === "get") : NEVER;
    if (arm.inherits) {
      const members = this.#builtinOf(arm.type);
      members.type ??= T.joinAll([...members.opaque.values()].map(o => instanceOf(this.classOf(o))));
      if (keys.strings || keys.symbols || keys.names.some(key => members.opaque.has(key))) t = join(t, members.type);
    }
    const exists =
      arm.how === "computed" &&
      (i.op === "ownValue"
        ? !c.deletes && !c.code && !hasDirective(i.instance.fn, "use inherited")
        : isFinite(keys) && keys.names.every(key => c.has(key)));
    return exists ? t : join(t, UNDEFINED);
  }
  /** The keys that enumeration can find. `mode` is that of `reflect_keys`. */
  #enumerate(start: Class, mode: number): Type {
    if (mode & 8) return join(this.#enumerate(start, mode - 8), this.#enumerate(start, mode - 4));
    this.#reflect(start, ANY_KEY, !!(mode & 1), true);
    const chain = this.#chain(start, !!(mode & 1));
    const listed = (c: Class, key: Key) =>
      !isHidden(key) &&
      (mode & 2 ||
        !c.singleton ||
        c.attributed ||
        !c.has(key) ||
        this.snapshot.properties(c.singleton).get(key)!.enumerable);
    const keys = chain.flatMap(c => [...c.fields.keys()].filter(key => listed(c, key)));
    const open = chain.some(c => !isNever(c.computed.type) || (c.indexed ? c.strays : !isNever(c.elements.type)));
    if (mode & 4) {
      const symbols = keys.filter(key => typeof key === "symbol").map(key => this.typeOf(key));
      return symbols.reduce(join, open ? instanceOf(this.classOf(Symbol.iterator)) : NEVER);
    }
    return open || keys.some(isNumeric) ? STRING : T.oneOf(keys.filter(key => typeof key === "string"));
  }
  /** Written once the program may look at an element of the wrapper of a string. */
  #characters = new Slot();
  #seeCharacters(c: Class) {
    if (c.proto === this.snapshot.realm.String.prototype) this.write(this.#characters, UNDEFINED);
  }
  /** Whether only the engine knows about this property. */
  #isRemote(c: Class, key?: Key) {
    if (key !== undefined && isHidden(key)) return false;
    if (!c.standIn) return c.host;
    const { snapshot } = this;
    if (key === undefined) return this.instr.op !== "set" && this.instr.op !== "delete";
    const d = snapshot.properties(c.singleton).get(key);
    if (c.singleton === snapshot.realm) return this.instr.op === "get" && !!d?.get;
    return d ? snapshot.stubs.has(d.get) && this.instr.op !== "has" : snapshot.hosts.has(c.singleton);
  }
  /** Adds the arms of a property access. A computed key gets one for each name that is worth resolving now. */
  #eachAccess(i: Instr, visit: (arm: Arm, key: Key | undefined, keys: Keys) => void) {
    const [object, { type: index }] = i.args;
    const key = keyOf(i.args[1]);
    const keys = keysOf(index);
    const names = key === undefined && object.type.cls.length <= MEGAMORPHIC ? (index.atoms ?? []) : [];
    const few = names.length > 0 && names.length <= MAX_KEY_ARMS && T.within(index, T.ATOM) && i.op !== "ownValue";
    const inherits = key === undefined && T.hasRef(index) && this.#inherits(i);
    for (const type of parts(object.type)) {
      const add = (name: Key | undefined, guard?: Key, inherits?: boolean) => {
        const how = guard !== ANY_NAME ? this.#access(type, name) : type.cls.length ? "computed" : "absent";
        const arm: Arm = { type, how, key: guard, inherits };
        i.arms.push(arm);
        const c = type.cls[0];
        if (c && (name === undefined ? keys.numbers || keys.strings || keys.names.some(isNumeric) : isNumeric(name)))
          this.#seeCharacters(c);
        const own = i.node?.access === "describe" && c?.accessors.get(name!);
        if (own) {
          const get = this.snapshot.prelude("describer")(own);
          arm.steps = [{ accessor: { get } }];
          return void (arm.result = this.call(arm, this.typeOf(get), type, [], c));
        }
        // Finds what is stored, without running anything.
        if (
          (i.node?.access === "peek" || i.node?.access === "describe") &&
          (!c ||
            c.host ||
            c.standIn ||
            (c.indexed && arm.how !== "named" && arm.how !== "computed") ||
            (name !== undefined && this.#lookup(type, name).some(s => "accessor" in s)))
        )
          return void Object.assign(arm, { how: "named", steps: [], result: UNDEFINED });
        if (c && this.#isRemote(c, name)) {
          const mayBeBytes =
            c.host && i.op === "get" && (name === "length" || (name === undefined && index.bits & T.NUMBER));
          const helper =
            this.snapshot.prelude("ON_HOST")[
              mayBeBytes
                ? name
                  ? "length"
                  : "element"
                : isQuiet(i)
                  ? `${i.op}Quietly`
                  : i.x === "own"
                    ? "own"
                    : i.op === "ownValue"
                      ? "get"
                      : i.op
            ];
          arm.how = "host";
          return void (arm.result = this.call(arm, this.typeOf(helper), type, [i.args[2]?.type ?? UNDEFINED, index]));
        }
        if (
          arm.how === "computed" &&
          keys.strings &&
          i.op !== "has" &&
          (c.kind === "function" || this.#chain(c).length > 1) &&
          !this.opened.has(i.node)
        )
          this.opened.set(i.node, { instance: i.instance, type });
        visit(arm, name, keys);
      };
      const c = type.cls[0];
      if (few) for (const name of names) add(name, name === names.at(-1) ? undefined : name);
      else if (key !== undefined || c?.host) add(key);
      else if (c?.standIn) {
        // What the engine finds would stay there for every later use.
        if (i.op === "get" && type.only === object.type.only && !i.instance.fn.prelude)
          for (const name of this.snapshot.likelyMembers(c.singleton)) if (admits(keys, name)) add(name, name);
        add(undefined);
      } else {
        // The runtime cannot call accessors, and knows little of built-ins.
        const isSequence = c?.indexed || type.bits & T.STRING;
        const ownOnly = i.op === "ownValue" || i.op === "delete" || (i.op === "set" && !!i.x);
        const isBuiltin = /^(get|ownValue)$/.test(i.op) && !!c && this.isOpaque(c);
        const chain = c && i.op !== "has" && !isBuiltin ? this.#chain(c, !ownOnly) : [];
        const special = chain.flatMap(c =>
          [...c.accessors].flatMap(([k, d]) => (i.op !== "set" || d.set || i.x ? [k] : [])),
        );
        const { opaque, others } = this.#builtinOf(type);
        if (inherits || isBuiltin)
          special.push(
            ...others.keys(),
            ...names.filter(name => opaque.has(name) && i.node.type === "CallExpression" && !i.instance.fn.prelude),
            ...(chain.length > 1 && !chain[1].shared ? ["__proto__"] : []),
          );
        if (i.op === "set" && !i.x && c)
          for (const [k, d] of others) if (d.set && k !== "stack" && k !== "__proto__") special.push(k);
        if (i.op === "set" && !i.x && !this.snapshot.open && c?.code && seemsConstructor(c.code.fn))
          special.push("prototype");
        if (c?.inherited && (i.op === "delete" || (i.op === "set" && c.kind === "object")))
          special.push(...fixedKeysOf(c));
        if (isSequence && (i.op !== "get" || inherits || !i.instance.fn.prelude)) special.push("length");
        // These are own properties, which the prelude has as accessors of the prototype.
        if (i.op === "get" && !i.instance.fn.prelude && c && !c.singleton)
          special.push(...(c.code ? ["name", "length"] : others.has("lastIndex") ? ["lastIndex"] : []));
        if (c?.code && !c.singleton && i.op === "ownValue" && hasDirective(i.instance.fn, "use inherited"))
          special.push("name", "length");
        const resolved = new Set(special.filter(name => admits(keys, name)));
        for (const name of resolved) add(name, name);
        const rest = keys.names.filter(name => !resolved.has(name) && !isIndex(name));
        const findsOpaque =
          (inherits || isBuiltin) && opaque.keys().some(name => !resolved.has(name) && admits(keys, name));
        if (isSequence && (keys.strings || keys.symbols || rest.length)) add(undefined, ANY_NAME, findsOpaque);
        add(undefined, undefined, findsOpaque);
      }
    }
  }
  /** The type of `v` in those executions where `index` is one of `keys`. This keeps `to[k] = from[k]` from mixing fields. */
  #given(v: Instr, index: Instr, keys: Keys, sources: Set<Class>, depth = 0): Type {
    const inner = (input: Instr) => this.#given(input, index, keys, sources, depth + 1);
    if (depth > 8) return v.type;
    if (v.op === "pi") return this.narrow(inner(v.args[0]), v.x);
    // Around a loop, the value may have been read with an earlier key.
    if (v.op === "phi" && v.args.length <= 3 && v.block.preds.every(p => p.id < v.block.id))
      return v.args
        .filter((_, n) => v.block.preds[n].taken.has(v.block))
        .map(inner)
        .reduce(join, NEVER);
    if (v.op === "call") return v.args.some(a => a.op === "pi" && isNever(inner(a))) ? NEVER : v.type;
    if ((v.op !== "get" && v.op !== "ownValue") || v.dynamic || base(v.args[1]) !== base(index)) return v.type;
    let t = NEVER;
    let matched: Type | undefined;
    for (const arm of v.arms) {
      if (
        arm.type === matched ||
        (arm.key !== undefined && arm.key !== ANY_NAME && isFinite(keys) && arm.key !== keys.names[0])
      )
        continue;
      if (arm.key !== undefined && isFinite(keys) && index.type.atoms?.includes(arm.key as string)) matched = arm.type;
      if (arm.how === "computed") sources.add(arm.type.cls[0]);
      if (arm.how === "element" && isFinite(keys) && !isIndex(keys.names[0])) t = join(t, UNDEFINED);
      else t = join(t, arm.how === "computed" ? this.#computedValue(v, arm, keys) : arm.result!);
    }
    return t;
  }
  /** What a computed store writes under each name, and under the keys that have none. */
  #stored(i: Instr, keys: Keys): { named: [Key, Type][]; rest: Type; open?: boolean } {
    const [object, index, value] = i.args;
    const sources = new Set<Class>();
    const rest = isFinite(keys) ? NEVER : this.#given(value, index, { ...keys, unnamed: true }, sources);
    const copied = [...sources].flatMap(c => this.#chain(c)).flatMap(c => this.#fieldsFor(c, keys));
    const names = [...new Set([...keys.names, ...copied.map(f => f.key)])];
    if (names.length * object.type.cls.length > 16 * T.MAX_ATOMS) return { named: [], rest: value.type, open: true };
    const named = names.map((name): [Key, Type] => [name, this.#given(value, index, { names: [name] }, sources)]);
    return { named, rest, open: keys.strings || keys.symbols };
  }
  #leavingBuffers = new Map<unknown, Slot>();
  #leaving({ only }: Type) {
    if (this.snapshot.detaches && ArrayBuffer.isView(only))
      return this.#leavingBuffers.getOrInsertComputed(only.buffer, () => new Slot());
  }
  /** Whether it is a view from the build whose bytes seem to go to the engine. Built-ins expect that of any. */
  #mayLeave(view: Type) {
    const slot = this.#leaving(view);
    return !!slot && (this.current.fn.prelude || this.read(slot) !== NEVER);
  }
  #noteLeaving({ op, args }: Instr) {
    const isShared = op === "get" && (args[1].x === "buffer" || args[1].x === "subarray");
    const isSent = op === "call" && args[0].type.cls.some(c => c.host);
    for (const { type } of isShared || isSent ? args : []) {
      const slot = this.#leaving(type);
      if (slot) this.write(slot, UNDEFINED);
    }
  }
  /** Whether `index` was compared against the length of `array`, and the array cannot have shrunk since. */
  #inBounds(array: Instr, index: Instr, c?: Class) {
    if (!T.within(index.type, T.INT) || index.type.lo < 0 || c?.shrinks) return false;
    if ((!c || array.type.cls.length === 1) && index.type.hi < array.type.only?.length) return true;
    if (c && (this.read(c.facts), c.sparse) && this.seesSparse(this.instr)) return false;
    for (let v = index; v.op === "pi"; v = v.args[0]) {
      if (v.x.test !== (v.x.holds ? "lt" : "ge")) continue;
      const limit = base(v.x.other);
      if (
        limit.op === "get" &&
        !(c && limit.dynamic) &&
        limit.args[1].op === "const" &&
        limit.args[1].x === "length" &&
        base(limit.args[0]) === base(array)
      )
        return true;
    }
    return false;
  }
  #access(part: Type, key: Key | undefined): Arm["how"] {
    const c = part.cls[0];
    if (c) this.read(c.facts);
    if (c?.indexed || part.bits & T.STRING)
      return key === "length" ? "length" : key === undefined || isIndex(key) ? "element" : "named";
    return key !== undefined
      ? "named"
      : c && !(this.isOpaque(c) && /^(get|ownValue)$/.test(this.instr.op))
        ? "computed"
        : "absent";
  }
  #get(i: Instr): Type {
    const [object, index] = i.args;
    this.#eachAccess(i, (arm, key, keys) => {
      const { type } = arm;
      const c = type.cls[0];
      let t = UNDEFINED;
      if (arm.how === "length")
        t = c?.tuple
          ? T.primitive(c.tuple.length)
          : c?.kind === "typed" && type.only && !c.shrinks
            ? join(T.primitive(type.only.length), this.#mayLeave(type) ? T.primitive(0) : NEVER)
            : c && (this.read(c.facts), c.sparse) && this.seesSparse(i)
              ? T.int(0, 2 ** 32 - 1)
              : c?.kind === "typed"
                ? T.int(0, this.maxLength(c))
                : type.bits & T.STRING
                  ? T.int(0, Math.min(this.snapshot.maxText, T.INT32.hi))
                  : T.LENGTH;
      else if (arm.how === "computed" || arm.how === "absent") t = this.#computedValue(i, arm, keys);
      else if (arm.how === "element") {
        const slot = key === undefined ? undefined : c?.tuple?.[key as any];
        arm.safe = !!slot || this.#inBounds(object, index, c);
        t = join(c ? filledHoles(this.read(slot ?? c.elements)) : make(T.ATOM), arm.safe ? NEVER : UNDEFINED);
        if (c?.kind === "typed" && index.type.bits & ~T.NUMBER) t = join(t, this.read(c.unconverted));
      } else if (arm.how === "named") {
        const steps = this.#lookup(type, key!, arm);
        t = arm.error
          ? NEVER
          : this.#stepsType((arm.steps = steps), getter => this.call(arm, this.typeOf(getter), type, [], c));
      }
      arm.result = t;
    });
    return T.joinAll(i.arms.map(arm => arm.result!));
  }
  #changeElements(c: Class, t: Type, shrinks = false) {
    if (c.kind === "typed") return;
    this.#learn(c, "tuple", null);
    if (shrinks) this.#learn(c, "shrinks", true);
    this.write(c.elements, t);
  }
  /** Leaves a store or a deletion to a function of the prelude. */
  #refuse(arm: Arm, helper = this.instr.op === "delete" ? "throwPermanent" : "throwReadOnly") {
    const [, key, value] = this.instr.args;
    if (isQuiet(this.instr) && /^(throwPermanent|throwReadOnly|deleteFromPrimitive)$/.test(helper))
      helper = "ignoreChange";
    if (isQuiet(this.instr) && helper === "storeLength") helper = "storeLengthQuietly";
    arm.how = "host";
    this.call(arm, this.typeOf(this.snapshot.prelude(helper)), arm.type, [value?.type ?? UNDEFINED, key.type]);
  }
  #isProtocol(c: Class, key?: Key) {
    const { Promise, RegExp, ArrayBuffer } = this.snapshot.realm;
    if (c.isArguments) return key === "length";
    return (
      (key === "constructor" || key === "then" || key === "exec") &&
      [Promise, RegExp, ArrayBuffer].some(C => c.proto === C.prototype)
    );
  }
  /** Whether it can be changed under no key. */
  isFixed(c: Class) {
    const { library, hosts, standIns } = this.snapshot;
    return (
      library.has(c.singleton) ||
      hosts.has(c.singleton) ||
      this.snapshot.isOfHost(c.singleton) ||
      standIns.has(c.singleton) ||
      this.inherits(c, this.#steps)
    );
  }
  /** The prelude takes built-in objects to behave as specified. */
  #isChangeable(arm: Arm, key?: Key) {
    const c = arm.type.cls[0];
    if (!c || c.kind === "symbol" || c.kind === "bigint")
      this.#refuse(arm, this.instr.op === "delete" ? "deleteFromPrimitive" : undefined);
    else if (c.inherited) this.#changeOpaque(arm, c, key);
    // A closure is made with its captures, but not with the slots that a built-in may give any receiver.
    else if (key !== undefined && isHidden(key)) return (c.code && !c.singleton && c.unsure.add(key), true);
    else if (this.isFixed(c)) this.fail("changing a built-in object at run time", arm);
    else if (
      c.proto === this.#environment &&
      this.instr.op !== "delete" &&
      !T.within(this.instr.args.at(-1)!.type, T.STRING)
    )
      this.instr.op === "set" && !this.instr.x
        ? this.#refuse(arm, "storeText")
        : this.fail("storing something other than a string in process.env", arm);
    else if (this.#isProtocol(c, key)) this.fail("changing a built-in object at run time", arm);
    else if (c.indexed && arm.how === "named" && changesProtocol(key!))
      this.fail("an array with a prototype or protocol of its own", arm);
    return arm.how !== "trap" && arm.how !== "host";
  }
  #changeOpaque(arm: Arm, c: Class, key?: Key) {
    if (this.snapshot.open || (key !== undefined && isHidden(key))) return this.#refuse(arm, "throwLocked");
    if (fixedKeysOf(c).includes(key!))
      return this.#refuse(
        arm,
        this.instr.op === "delete" ? "ignoreChange" : key === "__proto__" ? "storeLastPrototype" : undefined,
      );
    if (!c.isWritten) ((c.isWritten = true), this.wake(this.#opaquesChange));
  }
  maxLength({ kind, name }: Class) {
    if (kind !== "typed") return T.MAX_LENGTH;
    if (name === "Bytes") return T.MAX_BUFFER;
    return Math.max(T.MAX_LENGTH, this.snapshot.maxBytes / (+(/\d+/.exec(name)?.[0] ?? 8) / 8));
  }
  /** Whether a read of `length` may give more than the storage has. Any other makes the array dense. */
  seesSparse({ instance: { fn } }: Instr) {
    return !fn.prelude || hasDirective(fn, "use inherited") || hasDirective(fn, "use sparse");
  }
  /** Whether it may make an array dense, which throws if that is too long. */
  mayGather(i: Instr) {
    return (
      i.op !== "set" &&
      i.arms.some(arm => arm.how === "length" && arm.type.cls[0]?.sparse) &&
      !this.seesSparse(i) &&
      !hasDirective(i.instance.fn, "use dense")
    );
  }
  /** For a store under this key, or of this length. */
  #makeSparse(c: Class, position: Instr) {
    const t = position.type;
    // Most other ranges come from the length of another array.
    const { x, args } = base(position);
    // A number from outside, divided by so little that the holes would take gigabytes.
    const isScaled =
      (x === ">>" || x === ">>>") &&
      t.hi >= 2 ** 26 &&
      (args[0].type.bits & (T.DOUBLE | T.STR) || args[0].type.hi === 2 ** 32 - 1) &&
      !isCounter(args[0]);
    const isOfViews = t.hi < 2 ** 34 - 2 ** 20 && (t.hi + 2 ** 12) % T.MAX_BYTES < 2 ** 13;
    const isReduced = isScaled || x === "&" || (x !== ">>" && !isOfViews && (t.hi + 2 ** 16) % T.MAX_LENGTH > 2 ** 17);
    const isOfText = x !== "&" && T.seemsPosition(t.hi, T.MAX_TEXT);
    const isLikely =
      t.bits & (T.DOUBLE | T.STR) ||
      isOfText ||
      (t.hi >= 2 ** 31 - 1 && !isOfViews) ||
      (t.hi > 2 ** 16 && isReduced) ||
      (t.lo < 0 && mayBeFar(t));
    const { signatures, avoidsHoles } = this.snapshot;
    const isAsked = signatures.sparse || avoidsHoles || hasDirective(this.current.fn, "use sparse");
    if (!(isAsked ? mayPassDense(t) : isLikely && !isCounter(position))) return;
    this.#learn(c, "strays", true);
    this.#learn(c, "sparse", true);
  }
  /** The name or the length of a closure, which then is a field in front of the original. See `misreadsRedefined` too. */
  #mayRedefine({ code, singleton }: Class) {
    const { mixed, open } = this.snapshot;
    const { fn } = this.current;
    return (
      mixed &&
      !open &&
      fn.prelude &&
      fn.name === "defineProperty" &&
      !singleton &&
      code?.fn.prelude === false &&
      !code.fn.classNode
    );
  }
  #mayHide(c: Class, key: Key) {
    this.read(c.facts);
    return c.hidesAccessors && this.#unwritableAbove(c).includes(key);
  }
  /** The keys of the accessors and read-only properties of those of its prototypes that the program made. */
  #unwritableAbove(c: Class): Key[] {
    if (this.snapshot.open) return [];
    return this.#chain(c).flatMap(p =>
      p === c || !p.singleton
        ? []
        : [...this.snapshot.properties(p.singleton)].flatMap(([k, d]) => (d.writable ? [] : [k])),
    );
  }
  #set(i: Instr): Type {
    const [object, index] = i.args;
    const constant = keyOf(index) !== undefined;
    let stored: { named: [Key, Type][]; rest: Type; open?: boolean } | undefined;
    this.#eachAccess(i, (arm, key, keys) => {
      if (!this.#isChangeable(arm, key)) return;
      const { type } = arm;
      const c = type.cls[0];
      const value =
        constant || key === undefined ? i.args[2].type : this.#given(i.args[2], index, { names: [key] }, new Set());
      if (isNever(value)) arm.how = "trap";
      else if (arm.how === "length") {
        if (c.kind === "typed") return this.#refuse(arm);
        if (!value.cls.length && constantOf(value)?.value > T.LENGTH.hi && constantOf(value)!.value < 2 ** 32)
          return void this.fail("a sparse array", arm);
        if (!T.within(value, T.INT) || value.lo < 0 || value.hi >= 2 ** 32) return this.#refuse(arm, "storeLength");
        if (mayBeFar(value)) this.#makeSparse(c, i.args[2]);
        this.#changeElements(c, constantOf(value)?.value === 0 ? NEVER : make(T.HOLE), true);
      } else if (arm.how === "element") {
        arm.safe = this.#inBounds(object, index, c) && !(c.kind === "typed" && this.snapshot.detaches);
        if (c.kind === "typed" && value.cls.length) return this.#refuse(arm, "storeNumber");
        if (c.kind === "array" && +(key as string) >= T.LENGTH.hi && +(key as string) < 2 ** 32 - 1)
          return void this.fail("a sparse array", arm);
        const mayLeaveGap = !i.instance.fn.prelude || hasDirective(i.instance.fn, "use sparse");
        if (c.kind === "array" && !arm.safe && mayLeaveGap && !c.isArguments) this.#makeSparse(c, index);
        if (mayStray(c, index.type)) {
          this.#learn(c, "strays", true);
          if (c.kind === "typed") this.write(c.unconverted, value);
        }
        this.#changeElements(c, join(value, arm.safe || key === "0" ? NEVER : make(T.HOLE)));
      } else if (arm.how === "computed") {
        const { named, rest, open } = (stored ??= this.#stored(i, keys));
        for (const [name, t] of named) {
          if (isNever(t) || (c.indexed && (name === "length" || isIndex(name)))) continue;
          c.indexed && changesProtocol(name) ? this.write(c.computed, t) : this.#assign(this.field(c, name), t);
        }
        if (i.x && !c.hidesAccessors && this.#unwritableAbove(c).some(name => admits(keys, name)))
          this.#learn(c, "hidesAccessors", true);
        // A key such as undefined reads the same entry as its name.
        if (c.kind === "typed") this.write(c.unconverted, value);
        if (open || !c.indexed) this.write(open ? c.computed : c.elements, rest);
        this.#reflect(c, keys, true);
        arm.slots = [c.computed, c.elements, ...this.#fieldsFor(c, keys)];
      } else {
        let d = c.accessors.get(key!) ?? (c.singleton && this.snapshot.properties(c.singleton).get(key!));
        const isInherited = !d;
        const isOwn = i.x || (this.current.fn.prelude && this.current.fn.name.startsWith("storeOverAccessor"));
        for (let o = c.proto; o && !d && !isOwn; o = Object.getPrototypeOf(o))
          d = this.snapshot.properties(o).get(key!);
        if (key === "stack" && d === this.snapshot.properties(this.snapshot.realm.Error.prototype).get(key))
          d = undefined;
        // The build may have defined it in front of what they inherit.
        const isShadowed =
          isInherited && d && !d.writable && c.statics.some(o => this.snapshot.properties(o).has(key!));
        const mayBeUnlocked =
          constant &&
          object.type.cls.every(c => !c.host) &&
          d?.writable === false &&
          d.configurable &&
          c.has(key!) &&
          (this.read(c.facts), c.attributed);
        if (
          arm.key === "prototype" &&
          !index.type.atoms &&
          !this.snapshot.open &&
          c.code &&
          seemsConstructor(c.code.fn)
        )
          this.#refuse(arm, "throwFixedPrototype");
        else if (mayBeUnlocked) this.fail("a store to a property that may have become writable", arm);
        else if (isShadowed && key !== "__proto__")
          this.fail("a store to a property that may hide an inherited one", arm);
        else if (d?.set && !i.x && this.#chain(c).some(p => (this.read(p.facts), p.fields.get(key!)?.defined)))
          this.fail("a store to a property that may hide an inherited accessor", arm);
        else if (d?.set && !i.x && key === "__proto__" && this.snapshot.paths.has(d.set))
          (arm.key === undefined || isChosen(index)) && (value.cls.length || value.bits & T.NULL)
            ? this.fail("changing a prototype at run time", arm)
            : this.#refuse(arm, "storePrototype");
        else if (isInherited && (d?.set || (d && !d.writable && this.snapshot.mixed)) && this.#mayHide(c, key!))
          this.call(
            arm,
            this.typeOf(this.snapshot.prelude("hidingSetter")(d, this.snapshot.keyInRealm(key), !!isQuiet(i))),
            type,
            [value],
            c,
          );
        else if (d?.set && !i.x) this.call(arm, this.typeOf(d.set), type, [value], c);
        else if (d && !d.writable && !i.x && this.snapshot.mixed && !c.fields.get(key!)?.defined && !c.unsure.has(key!))
          this.#refuse(arm);
        else if (
          (d && !d.writable) ||
          (c.kind === "function" &&
            !c.inherited &&
            (key === "prototype" ||
              (!d && (key === "name" || key === "length") && !(constant && this.#mayRedefine(c)))))
        )
          this.fail(`assignment to the read-only property ${String(key)}`, arm);
        else {
          arm.field = this.field(c, key!);
          if (base(object).op === "param" && base(object).x === 1 && constant) arm.field.constructed = true;
          if (i.x && !arm.field.defined) this.wake(c.facts);
          arm.field.defined ||= !!i.x;
          if (i.x === "declare" && c.has(key!)) return;
          this.current.isNewThis(object) ? this.write(arm.field, value) : this.#assign(arm.field, value);
          if (c.frozen && !c.has(arm.field.key)) this.#open(arm.field);
        }
      }
    });
    return UNDEFINED;
  }
  #has(i: Instr): Type {
    this.#eachAccess(i, (arm, key, keys) => {
      const c = arm.type.cls[0];
      if (!c) arm.how = "trap";
      if (arm.how === "computed") this.#reflect(c, keys, i.x !== "own");
      if (arm.how === "named") arm.steps = this.#lookup(arm.type, key!, arm, i.x === "own");
      for (const s of arm.steps ?? []) if ("field" in s) this.readField(s.field);
    });
    return i.arms
      .map(({ steps }) => (steps ? T.bool(steps.length, Inference.mayMiss(steps)) : BOOLEAN))
      .reduce(join, NEVER);
  }
  #delete(i: Instr): Type {
    this.#eachAccess(i, (arm, key, keys) => {
      if (!this.#isChangeable(arm, key)) return;
      const c = arm.type.cls[0];
      this.#learn(c, "deletes", true);
      if (arm.how === "computed") {
        this.#reflect(c, keys, false);
        this.#learn(c, "deletesComputed", true);
        c.expectsDeletion ||= !hasDirective(i.instance.fn, "use exposure");
      } else if (arm.how === "element") {
        if (c.kind !== "array") return this.#refuse(arm, "deleteFromPrimitive");
        if (mayThin(i, c)) (this.#learn(c, "strays", true), this.#learn(c, "sparse", true));
        this.#changeElements(c, make(T.HOLE), mayThin(i, c));
      } else if (arm.how === "length" || c.accessors.get(key!)?.configurable === false) this.#refuse(arm);
      else if (c.accessors.has(key!)) this.fail("deleting an accessor", arm);
      else {
        this.#assign((arm.field = this.field(c, key!)), NEVER);
        // Whether it is refused depends on whether it is there, which only a field that is read knows.
        if (
          (this.read(c.facts),
          c.frozen ||
            c.attributed ||
            c.statics.some(o => this.snapshot.properties(o).get(key!)?.configurable === false))
        )
          this.#open(arm.field);
        this.#unsure(c, key!);
      }
    });
    return UNDEFINED;
  }

  // Calls

  protected instance(
    callee: Class,
    context: string,
    argc: number,
    variant: string,
    caller: Instance | null,
    region: Region | null,
    constructs?: Class,
    isAwaited = false,
  ) {
    const code = callee.code!;
    if (argc !== SPREAD && (code.resume || !isVariadic(code.fn))) argc = code.fn.node.params?.length ?? 0;
    const templateOf = () =>
      code.resume ??
      this.#templates.getOrInsertComputed(`${code.fn.id}|${this.id(code.root)}|${argc}|${code.allocates}`, () =>
        this.lowering(code, argc).lower(),
      );
    const awaited = isAwaited ? awaitedEntries.get(templateOf()) : undefined;
    const key = `${callee.id}|${context}|${argc}|${variant}|${region?.id}|${constructs?.id}${awaited ? "|awaited" : ""}`;
    let instance = this.instances.get(key);
    if (instance) return instance;
    instance = new Instance(
      this.instances.size,
      callee,
      toSSA(awaited ?? templateOf()),
      context,
      caller,
      region,
      constructs,
    );
    [instance.isAwaited, instance.frameKeys] = [!!awaited, awaited?.frameKeys];
    instance.origin = !code.fn.prelude ? code.fn : context.includes("/") ? this.current.origin : undefined;
    this.instances.set(key, instance);
    this.queue.add(instance);
    return instance;
  }
  #enterRegion(): Region | null {
    const parent = this.current.region;
    if (!this.instr.x?.region) return parent;
    const key = `${parent?.id}|${this.#site()}`;
    let depth = 0;
    for (let r = parent; r; r = r.parent) depth++;
    if (depth === 3) return parent;
    if (!this.#regions.has(key)) this.#regions.set(key, { id: this.#regions.size, parent });
    return this.#regions.get(key)!;
  }
  #callerOfLeftOut(i: Instr, receiver: Type) {
    if (i.op !== "call") return "throwLeftOut";
    if (this.callerOfFound === "callLeftOut" || !givesReceiver(i)) return "callLeftOut";
    const plain = [null, this.snapshot.realm.Object.prototype];
    return parts(receiver).every(part => plain.includes(this.builtinAbove(part))) ? "callLeftOut" : this.callerOfFound;
  }
  #callsComputed(i: Instr) {
    const read = base(i.args[0]);
    // Where it may find an accessor, that read has become a call.
    if (read.op === "call" && read.node === i.node && read.args[0].x === this.snapshot.prelude("THROUGH").get)
      return (
        !i.instance.fn.prelude &&
        !!i.node.callee?.computed &&
        i.args[0].type.cls.some(c => c.name === "a built-in method")
      );
    return (
      this.snapshot.mixed &&
      !i.instance.fn.prelude &&
      read.op === "get" &&
      read.arms.some(
        arm => arm.inherits && this.#builtinOf(arm.type).type?.cls.some(c => c.name === "a built-in method"),
      )
    );
  }
  #sendsJSON(c: Class) {
    const { open, paths, realm } = this.snapshot;
    return (
      !open &&
      realm.__mentions.sendsJSON &&
      `${paths.get(c.singleton)}` === "Response,value,json" &&
      this.snapshot.typesBody()
    );
  }
  #runsInEngine(c: Class) {
    const { mixed, stubs } = this.snapshot;
    return (
      c.host ||
      (mixed &&
        c.shared &&
        (!c.code || stubs.has(c.singleton) || (this.instr.op === "new" && hasDirective(c.code.fn, "use call"))))
    );
  }
  protected call(
    arm: Arm,
    callee: Type,
    receiver: Type,
    args: Type[],
    receiverClass?: Class,
    constructs?: Class,
  ): Type {
    let c = this.calleeOf(callee);
    const i = this.instr;
    const isNew = constructs || c.code?.allocates || (this.snapshot.open && (i.op === "new" || i.x?.super));
    if (c.code?.fn.prelude && c.code.fn.name === "notAnArray" && !this.current.isNamed && !this.snapshot.open)
      c = this.classOf(this.snapshot.prelude("strayArrayMethod"));
    if (c.name === "a method of Object.prototype" && c.inherited)
      c = this.classOf(this.snapshot.prelude(i.op === "new" ? "constructInherited" : "callInherited"));
    // Leaving every such call to the engine would expose the arguments of any function that comes out of a table.
    else if (c.inherited && !this.#callsComputed(i))
      c = this.classOf(this.snapshot.prelude(this.#callerOfLeftOut(i, receiver)));
    else if (i.op === "new" && !this.snapshot.open && this.snapshot.prelude("WRAPPERS").has(c.singleton))
      c = this.classOf(this.snapshot.prelude("WRAPPERS").get(c.singleton));
    else if (i.x?.super && !this.snapshot.open && c.singleton === this.snapshot.realm.Object)
      c = this.classOf(this.snapshot.prelude("BaseObject"));
    else if (this.#runsInEngine(c)) {
      if (i.x?.super) return this.fail(`extending ${c.name}`, arm);
      c = this.classOf(
        this.snapshot.prelude("ON_HOST")[
          i.op === "new"
            ? "new"
            : READERS.test(`${this.snapshot.paths.get(c.singleton)}`.replaceAll(",value,", "."))
              ? "read"
              : this.#sendsJSON(c)
                ? "json"
                : (c.host && !this.current.fn.prelude && shortcutOf(i.node?.callee?.property?.name)) || "call"
        ],
      );
      if (i.op !== "call" && i.op !== "new") arm.accessor = callee.only;
    } else if (c.code?.fn.classNode && !isNew)
      c = this.codeOf(this.snapshot.prelude("refuserOfCalls")(refusalOfCall(c.code.fn)));
    else if (c.code && hasDirective(c.code.fn, "use new") && i.op === "call" && !i.x.super && !i.x.target)
      c = this.codeOf(
        this.snapshot.prelude("refuserOfCalls")(`calling ${c.singleton.name} constructor without new is invalid`),
      );
    if (!c.code) {
      arm.how = "trap";
      return this.fail(`the built-in ${c.singleton?.name ?? "that a computed key finds"}`, arm);
    }
    if (
      this.snapshot.signatures.closed &&
      c.singleton === this.snapshot.prelude("engine") &&
      !LOOP_REQUESTS.test(args[0].only) &&
      this.current.fn.name !== "handOver"
    )
      return this.fail("an operation of the engine", arm);
    const { fn } = c.code;
    const current = this.current;
    let depth = 0;
    let recursive: Instance | undefined;
    for (let up: Instance | null = current; up; up = up.caller, depth++)
      if (up.fn === fn && !c.code.resume) recursive = up;

    // The prelude is generic code, so each call site gets a copy. So do small helpers and base constructors.
    const callees = i.op === "call" ? i.args[0].type.cls : [];
    // What comes from the engine may be any exposed function, and copies for every order of those would be too many.
    const fromEngine = callees.some(c => c.host);
    const fansOut = !i.x?.super && (fromEngine || (recursive && callees.length > 2));
    const delegated = constructs && i.op === "call" && !fansOut && (!recursive || depth < 12);
    const size = fn.node.end - fn.node.start;
    const small = (size <= SMALL_FUNCTION || (size <= 3 * SMALL_FUNCTION && takesKey(fn))) && depth <= 2 && !constructs;
    const large = current.fn.parent && current.fn.node.end - current.fn.node.start > LARGE_FUNCTION;
    // Sharing a method of a container would mix the contents of different containers.
    const operands = fn.prelude && receiverClass ? i.args.slice(0, 2) : i.args;
    const costly =
      (large && !fn.prelude) ||
      fromEngine ||
      current.depth > MAX_CONTEXT ||
      operands.some(a => a.type.cls.length > MEGAMORPHIC);
    const generic =
      (this.snapshot.signatures.generic.has(fn) || hasDirective(fn, "use generic")) &&
      !c.code.resume &&
      current.depth <= MAX_CONTEXT;
    const common = delegated || c.code.resume ? undefined : this.sharedContext(fn, [receiver, ...args]);
    const perSite =
      !common &&
      (delegated || generic || (!c.code.resume && !costly && (fn.prelude ? !hasDirective(fn, "use shared") : small)));
    if (i.op === "call" && !delegated) constructs = undefined;
    const context = common ?? (recursive && !delegated ? recursive.context : perSite ? this.#site() : `f${fn.id}`);
    const split =
      receiverClass &&
      !receiverClass.indexed &&
      !receiverClass.dynamic &&
      usesThis(fn) &&
      !constructs &&
      (i.op === "call" ? i.args[1] : i.args[0]).type.cls.length <= MEGAMORPHIC;
    const variant = delegated ? `in${current.id}` : split ? String(receiverClass.id) : "";
    const argc = i.x?.spread ? SPREAD : args.length;
    const caller = delegated || (perSite && i.op !== "new") ? current : null;
    const isAwaited = i.x?.awaited === "all" || (i.x?.awaited === "awaited" && current.isAwaited);
    const target = (arm.target = this.instance(
      c,
      context,
      argc,
      variant,
      caller,
      this.#enterRegion(),
      constructs,
      isAwaited,
    ));
    target.isNamed ||=
      !!((i.on && !receiverClass?.indexed) || i.x?.explicitThis || i.x?.isMethod) ||
      (current.fn.prelude && /^(call|apply)$/.test(current.fn.name));
    this.#passExceptions(target, i.block.handler ?? current);
    const values = [callee, receiver, ...args];
    for (let n = 0; n < target.params.length; n++)
      if (target.params[n]) this.write(target.params[n]!, values[n] ?? UNDEFINED);
    // Without this, a function would be evaluated again from the top for each call that it gets past.
    if (!target.blocks[0].reached && this.#depth < 200) {
      this.#depth++;
      this.evaluate(target);
      this.#depth--;
      [this.current, this.instr] = [current, i];
    }
    return this.read(target.result);
  }
  #callInstr(i: Instr): Type {
    const [callee, receiver] = i.args;
    const args = i.args.slice(2).map(a => a.type);
    const current = this.current;
    const read = base(callee);
    const isMethod = read.op === "get" && !read.dynamic && base(read.args[0]) === base(receiver);
    const found = isMethod ? read.arms.filter(a => a.how !== "trap") : [];
    let result = NEVER;
    const add = (type: Type, f: Type, self: Type) => {
      const { kind, code, name } = (f.cls.length && this.calleeOf(f)) || {};
      if (kind !== "function" || isNever(self)) return;
      const arm: Arm = { type, how: "call" };
      i.arms.push(arm);
      if (i.x.super && code && hasDirective(code.fn, "use factory") && f.only !== this.snapshot.realm.Object)
        return this.fail(`extending ${name}`, arm);
      if (i.x.super && this.#missesInstance(f.only, self))
        return this.fail(`a subclass that does not inherit from ${f.only.name}.prototype`, arm);
      if (
        code &&
        this.snapshot.paths.has(f.only) &&
        self.cls.length &&
        !i.x.super &&
        !i.x.target &&
        hasDirective(code.fn, "use no receiver") &&
        !this.#restoresPrototype(i)
      )
        return void (result = join(
          result,
          this.call(arm, this.typeOf(this.snapshot.prelude("callerOf")(f.only)), self, args),
        ));
      const helps = i.x.explicitThis || (code && initializesThis(code.fn) && !current.caller?.caller?.caller);
      const constructs =
        helps && (i.x.super || !this.#runsInEngine(f.cls[0])) && current.isNewThis(receiver)
          ? current.constructs
          : undefined;
      result = join(result, this.call(arm, f, self, args, i.on ? type.cls[0] : undefined, constructs));
    };

    // A method that is constant for each class of receiver is selected by the receiver.
    const key = isMethod ? keyOf(read.args[1]) : undefined;
    i.on = +(key !== undefined && found.every(a => a.steps?.every(s => "value" in s)));
    if (i.on) {
      for (const type of parts(receiver.type))
        add(type, this.typeOf((this.#lookup(type, key!)[0] as any)?.value), type);
    } else {
      const callees = T.kindPart(callee.type, "function", true);
      const holders = [...Map.groupBy(found, a => a.result!.cls)].map(([cls, arms]) => ({
        holds: new Set(cls),
        type: T.joinAll(arms.map(a => a.type)),
      }));
      for (const f of parts(callees)) {
        const self = T.joinAll(holders.filter(h => h.holds.has(f.cls[0])).map(h => h.type));
        add(f, f, isMethod ? self : receiver.type);
      }
    }
    return i.x.super && result.cls.length ? this.fail("a base constructor that returns an object") : result;
  }
  /** In a closed program, these built-ins know their instances by the prototype. */
  #missesInstance(base: any, self: Type) {
    const { open, paths } = this.snapshot;
    return (
      !open && /^(Map|Set|Date)$/.test(`${paths.get(base)}`) && self.cls.some(c => !this.inherits(c, base.prototype))
    );
  }
  /** Transpiled classes take `Error.call(this) || this` and give it their prototype. A closed program can only do that to `this`. */
  #restoresPrototype({ node }: Instr) {
    if (this.snapshot.open || !this.snapshot.realm.__mentions.restoresPrototype) return false;
    if (!this.current.fn.prelude && !/^(Logical|Call)Expression$/.test(node.parent.type)) return false;
    let user = this.current;
    while (user.fn.prelude && user.caller) user = user.caller;
    const setsOne = (n: Node) => /setPrototypeOf|^__proto__$/.test(n.name);
    const callsHelper = (n: Node) => !!n.callee?.v?.value && contains(n.callee.v.value, setsOne);
    return (user.fn.node.setsPrototype ??= contains(user.fn.node, n => setsOne(n) || callsHelper(n)));
  }
  #new(i: Instr): Type {
    const args = i.args.slice(2).map(a => a.type);
    let result = NEVER;
    for (const type of parts(T.kindPart(i.args[0].type, "function", true))) {
      const arm: Arm = { type, how: "call" };
      i.arms.push(arm);
      const { singleton: f, code } = this.calleeOf(type);
      if (!code || hasDirective(code.fn, "use factory") || this.#runsInEngine(type.cls[0])) {
        result = join(result, this.call(arm, type, UNDEFINED, args));
        continue;
      }
      const prototype = f ? f.prototype : (code.prototype ?? this.snapshot.prototypeFor(code.fn));
      if (!prototype || code.fn.node.generator || hasDirective(code.fn, "use call")) {
        if (
          this.snapshot.mixed &&
          !(f && !code.fn.node.generator && "prototype" in f) &&
          (!code.fn.prelude || (!prototype && code.fn.parent?.name !== "bind"))
        )
          this.call(arm, this.typeOf(this.snapshot.prelude("throwNoConstructor")), UNDEFINED, []);
        else this.fail(`new ${functionName(f) ?? code.fn.name}`, arm);
        continue;
      }
      const generic = code.fn.prelude
        ? !hasDirective(code.fn, "use shared")
        : this.snapshot.signatures.generic.has(code.fn);
      const key = `new ${this.id(prototype)}${generic ? this.#site() : ""}`;
      const c = (arm.creates = this.allocated(key, functionName(f) ?? code.fn.name, "object", prototype));
      if (!f) this.read(c.facts);
      if (!f && (arm.field = c.fields.get(MAKER))) this.write(arm.field, type);
      arm.prototype = prototype;
      const returned = this.call(arm, type, instanceOf(c), args, c, c.dynamic ? undefined : c);
      if (prototype === this.#accessor) this.write(this.#definesAccessors, UNDEFINED);
      if (returned.cls.length) c.leaksFromConstructor = true;
      result = join(result, T.kindPart(returned, "%object", true));
      if (!isNever(T.kindPart(returned, "%object", false))) result = join(result, instanceOf(c));
    }
    return result;
  }

  /** Finds the fields that a constructor assigns before anything else can see `this`. */
  #followConstructor(instance: Instance, entry: Birth): Birth | undefined {
    const c = instance.constructs!;
    const states = new Map<Block, Birth>([[instance.blocks[0], entry]]);
    const pending = new Set([instance.blocks[0]]);
    let exit: Birth | undefined;
    const leak = (s: Birth): Birth => {
      c.leaksFromConstructor = true;
      this.#publish(c, s);
      return { ...s, leaked: true };
    };
    const flow = (from: Block, to: Block, s: Birth) => {
      if (to.phis.some(p => instance.isNewThis(p.args[to.preds.indexOf(from)]))) s = leak(s);
      const old = states.get(to);
      states.set(to, meet(old, s));
      if (states.get(to) !== old) pending.add(to);
    };
    blocks: for (const b of pending) {
      pending.delete(b);
      let s = states.get(b)!;
      if (b.handler) flow(b, b.handler, { ...s, branched: true, leaked: b.guarded || s.leaked });
      for (const i of b.instrs.slice(0, b.length)) {
        const uses = i.args.filter(a => instance.isNewThis(a)).length;
        const arm =
          uses === 1 && instance.isNewThis(i.args[0]) && i.arms.length === 1 && !i.arms[0].target
            ? i.arms[0]
            : undefined;
        i.init = i.op === "set" && !!arm?.field && !s.leaked;
        if (i.op === "set" && arm?.field) {
          const { key } = arm.field;
          const assigned = s.assigned.filter(k => k !== key).concat(i.x === "declare" ? [] : [key]);
          if (i.x === "declare" && s.leaked) this.#unsure(c, key);
          s = { ...s, assigned, order: s.branched || s.order.includes(key) ? s.order : [...s.order, key] };
        } else if (i.op === "get" && arm?.steps) {
          if (!s.assigned.includes(keyOf(i.args[1])!)) this.#unsure(c, keyOf(i.args[1])!);
        } else if (i.op === "call" && uses === 1 && i.arms.length && i.arms.every(a => a.target?.constructs)) {
          const outcomes = i.arms.flatMap(a => this.#followConstructor(a.target!, s) ?? []);
          if (!outcomes.length) continue blocks;
          s = outcomes.reduce(meet);
        } else if (uses && !["pi", "keep", "nonnull", "is", "instanceof", "prototypeOf"].includes(i.op)) {
          s = leak(s);
          if (i.op === "call") for (const a of i.arms) if (a.target?.constructs) this.#followConstructor(a.target, s);
        }
        const replaced = () => !instance.caller && isNever(T.kindPart(i.args[0].type, "%object", false));
        if (i.op === "ret" && !replaced()) exit = meet(exit, s);
      }
      for (const next of b.succs) if (b.taken.has(next)) flow(b, next, s);
    }
    return exit;
  }
  #publish(c: Class, s: Birth) {
    const solid = (k: Key) => isHidden(k) || (s.assigned.includes(k) && !c.unsure.has(k));
    this.#bornWith(c, s.assigned, s.order.slice(0, s.order.findIndex(k => !solid(k)) >>> 0));
  }

  // Functions

  /** Returns whether an earlier block has to be evaluated again. */
  #take(b: Block, to: Block) {
    let again = to.id <= b.id && !b.taken.has(to);
    b.taken.add(to);
    to.reached = true;
    if (!to.phis.length) return again;
    const loop = to.preds.some(p => p.id >= to.id);
    const n = to.preds.indexOf(b);
    for (const phi of to.phis) {
      const type = this.normal(phi.args[n].type);
      if (!loop) phi.type = join(phi.type, type);
      else if (T.widenInto(phi, type) && to.id <= b.id) again = true;
    }
    return again;
  }
  protected evaluate(instance: Instance) {
    this.checkBudget();
    this.queue.delete(instance);
    this.current = instance;
    instance.blocks[0].reached = true;
    for (let again = true; again;) {
      again = false;
      for (const b of instance.blocks) {
        if (!b.reached) continue;
        if (b.handler) again = this.#take(b, b.handler) || again;
        let i: Instr;
        b.length = 0;
        do {
          b.length = this.convertObjects(b.instrs[b.length]) ?? b.length;
          i = this.instr = b.instrs[b.length++];
          i.instance = instance;
          if (i.op === "jmp" && ++this.snapshot.work) break;
          if (i.op === "present") this.#walks.add(i);
          if ((i.op === "const" && i.type.bits) || this.isUnchanged(i)) continue;
          i.arms = [];
          i.error = undefined;
          const before = i.type;
          if (this.snapshot.detaches) this.#noteLeaving(i);
          const type = this.transfer(i);
          if (i.x === ABOVE && this.findsAccessor(i, type))
            this.fail("an accessor above super that is defined at run time");
          else if (this.findsAccessor(i, type)) {
            const key = i.op === "get" && i.args[1].op === "const" && i.args[1].x;
            const helper =
              typeof key === "string" || typeof key === "symbol"
                ? this.snapshot.prelude("getThrough")(this.snapshot.keyInRealm(key))
                : this.snapshot.prelude("THROUGH")[i.op === "copy" && i.x ? "spread" : isQuiet(i) ? "assign" : i.op];
            const callee = [helper, undefined].map(x => new Instr("const", [], x, b, i.site, i.node));
            for (const v of callee) v.type = this.typeOf(v.x);
            b.instrs.splice(--b.length, 0, ...callee);
            Object.assign(i, { op: "call", args: [...callee, ...i.args], x: {}, inputs: undefined, init: false });
            i = callee[0];
            continue;
          }
          // `isUnchanged` tells by the list of a read whether that has been evaluated again.
          if (!i.arms.length && i.op !== "get") i.arms = EMPTY;
          i.type = join(i.type, type);
          if (i.type.cls !== before.cls) this.noteMixing(i);
          this.snapshot.work += 1 + i.arms.length * (4 + Math.floor(i.type.cls.length / CLASSES_PER_WORK));
        } while (!isNever(i.type));
        if (i.op === "jmp") again = this.#take(b, b.succs[0]) || again;
        else if (i.op === "br")
          for (let n = 0; n < b.succs.length; n++)
            if (b.taken.has(b.succs[n]) && !b.succs[n].phis.length) continue;
            else if (!isNever(T.truthy(i.args[0].type, !n))) again = this.#take(b, b.succs[n]) || again;
      }
    }
    if (!instance.constructs) return;
    if (instance.caller) return void this.queue.add(instance.caller);
    const exit = this.#followConstructor(instance, { assigned: [], order: [], branched: false, leaked: false });
    if (exit) this.#publish(instance.constructs!, exit);
  }

  #isAccessor = (t: Type) => t.cls.some(c => c.proto === this.#accessor);
  protected findsAccessor(i: Instr, result: Type) {
    if (i.op === "get" || i.op === "ownValue") return !i.node?.access && this.#isAccessor(result);
    if ((i.op !== "copy" && i.op !== "set") || i.node?.access) return false;
    const mayHave = (key: Key) => i.args[1].type.cls.some(c => c.fields.has(key) || !isNever(c.computed.type));
    if (
      i.op === "copy" &&
      i.args[0].type.cls.flatMap(c => this.#chain(c, !i.x)).some(c => c.accessors.keys().some(mayHave))
    )
      return true;
    if ((i.op !== "copy" && (i.op !== "set" || i.x)) || isNever(this.read(this.#definesAccessors))) return false;
    if (i.op === "copy")
      return i.args.some(a => a.type.cls.some(c => this.#isAccessor(this.#reflect(c, ANY_KEY, true))));
    return i.arms.some(({ how, type, field }) =>
      how === "computed"
        ? this.#isAccessor(this.#reflect(type.cls[0], keysOf(i.args[1].type), true))
        : field && this.#isAccessor(this.#stepsType(this.#lookup(type, field.key), () => NEVER)),
    );
  }
  protected noteMixing(i: Instr) {
    const isMixed = ({ cls }: Type) => cls.length > 3 && cls.some(c => c.kind !== cls[0].kind);
    if (i.instance.fn.prelude || this.mixing.size >= 30 || !isMixed(i.type) || i.args.some(a => isMixed(a.type)))
      return;
    const node = i.op === "param" ? (i.node.params?.[i.x - 2] ?? i.node) : i.node;
    if (node && !this.mixing.has(node)) this.mixing.set(node, { fn: i.instance.fn, type: i.type });
  }

  /** Most of the time goes into instructions that see many classes, so those remember their inputs. */
  protected isUnchanged(i: Instr): boolean {
    let most = 0;
    for (let n = 0; n < i.args.length; n++) most = Math.max(most, i.args[n].type.cls.length);
    if (most <= 3 || !CACHED.has(i.op)) return false;
    if (i.op === "set" && keyOf(i.args[1]) === undefined) return false;
    const read = i.op === "call" && base(i.args[0]);
    const inputs = [
      ...i.args.map(a => a.type),
      i.op === "pi" ? i.x.other?.type : read && read.op === "get" && read.arms,
    ];
    if (i.inputs?.every((input, n) => input === inputs[n])) return true;
    i.inputs = inputs;
    return false;
  }

  /** Inserts a call to ToPrimitive in front of an operator, once an object reaches it, and returns where. */
  protected convertObjects(i: Instr): number | undefined {
    const keyed = KEYED.has(i.op);
    if (keyed ? !i.args[1].type.cls.length : !CONVERTS.has(i.op)) return;
    if (i.op !== "instanceof" && !i.args.some(a => a.type.cls.length)) return;
    const { block } = i;
    // The right operand may have got its conversion in an earlier round, and the left one goes first.
    const position = i.args[1]?.site === i.site ? i.args[1].args[0] : i;
    let first: number | undefined;
    const insert = (op: string, args: Instr[], x: unknown) => {
      const added = new Instr(op, args, x, block, i.site, i.node);
      first ??= block.instrs.indexOf(position);
      block.instrs.splice(block.instrs.indexOf(position), 0, added);
      return added;
    };
    const helper = (name: string) => [insert("const", [], this.snapshot.prelude(name)), insert("const", [], undefined)];
    const [x, y] = i.args.map(a => a.type);
    const become = (code: string, x = {}) => (
      Object.assign(i, { op: "call", args: [...helper(code), ...i.args], x }),
      first
    );
    const hasOwnEquality = () => (T.hasBigInt(x) && T.hasBigInt(y)) || T.mayAlias(x, y) || T.mayAlias(y, x);
    if (i.op === "seq") return !i.x && hasOwnEquality() ? become("strictEquals") : undefined;
    if (i.op === "instanceof") {
      this.instr = Object.assign(i, { instance: this.current });
      const isSimple = () => !x.cls.some(c => c.host) && !y.bits && parts(y).every(part => this.isOrdinary(part.only));
      return !this.snapshot.mixed || this.current.fn.prelude || isSimple() ? undefined : become("instanceOf");
    }
    if (!keyed && i.op !== "leq" && i.args.some(a => T.hasBigInt(a.type))) {
      const unary = i.node?.type === "UpdateExpression" || (i.op === "binary" && i.node?.type === "UnaryExpression");
      // Whatever comes from the engine may be a BigInt, and hardly ever is.
      if (
        i.op !== "tostring" &&
        !this.current.fn.prelude &&
        i.args.some(({ type }) => type.bits & T.NUMBER && T.hasBigInt(type))
      )
        return become(`bigintOperators["${i.x ?? i.op}? ${unary}"] ??= numbersFirst("${i.x ?? i.op}", ${unary})`, {
          onNumbers: { op: i.op, x: i.x },
        });
      return become(`bigintOperators["${i.x ?? i.op} ${unary}"] ??= bigintOperator("${i.x ?? i.op}", ${unary})`);
    }
    if (i.op === "leq") {
      const isPrimitive = (c: Class) => c.kind === "bigint" || c.kind === "symbol";
      const coerces = ({ type: a }: Instr, { type: b }: Instr) =>
        (a.cls.length && b.bits & ~T.NULLISH) || (b.cls.some(isPrimitive) && !a.cls.every(isPrimitive));
      if (coerces(i.args[0], i.args[1]) || coerces(i.args[1], i.args[0]) || hasOwnEquality()) become("looseEquals");
      return;
    }
    i.args = i.args.map((a, n) => {
      if ((keyed && n !== 1) || !a.type.cls.some(c => !keyed || c.kind !== "symbol")) return a;
      const hint = keyed || i.op === "tostring" ? "string" : i.x === "+" ? "default" : "number";
      const converted = insert(
        "call",
        [
          ...helper(keyed ? "toKey" : hint === "number" && !/^[lg][te]$/.test(i.op) ? "toNumeric" : "toPrimitive"),
          a,
          insert("const", [], hint),
        ],
        { converts: true },
      );
      // The store of `o[key] += 1` uses the key of its read.
      const stores =
        i.op === "get" && i.x ? this.current.blocks.flatMap(b => b.instrs).filter(s => s.site === i.x.store) : [];
      for (const store of stores) store.args[1] = converted;
      return converted;
    });
    return first;
  }

  protected isOrdinary(f: any) {
    return (
      f?.prototype &&
      this.#chain(this.classOf(f)).every(c => (this.read(c.facts), !c.fields.get(Symbol.hasInstance)?.assigned)) &&
      f[Symbol.hasInstance] === this.snapshot.realm.Function.prototype[Symbol.hasInstance]
    );
  }
  instancePart(t: Type, constructor: Type, holds: boolean) {
    const proto = constructor.only?.prototype;
    return proto
      ? filter(
          t,
          holds ? 0 : ~0,
          c => (c.kind !== "symbol" && c.kind !== "bigint" && this.inherits(c, proto)) === holds,
        )
      : t;
  }
  protected narrow(t: Type, { test, holds, other, key }: any): Type {
    const equality = (t: Type) => (holds ? T.equalPart : T.unequalPart)(t, other.type);
    switch (test) {
      case "truthy":
        return T.truthy(t, holds);
      case "is":
        return T.kindPart(t, other, holds);
      case "instanceof":
        // In the prelude it asks for internal slots, which an object of the engine does not have.
        if (this.current.fn.prelude) return this.instancePart(t, other.type, holds);
        return this.isOrdinary(other.type.only)
          ? join(this.instancePart(t, other.type, holds), T.kindPart(t, "%host", true))
          : t;
      case "seq":
        return equality(t);
      case "field":
        return filter(t, ~T.NULLISH, c => {
          if (c.dynamic || (this.snapshot.open && (c.kind === "symbol" || c.kind === "bigint"))) return true;
          if (this.#additionsOf(c)) return true;
          const steps = this.#lookup(instanceOf(c, t.only), key, undefined, false, true);
          return (
            c.indexed ||
            c.host ||
            c.standIn ||
            steps.some(s => "accessor" in s || ("field" in s && this.#isAccessor(this.readField(s.field)))) ||
            !isNever(equality(this.#stepsType(steps, () => NEVER)))
          );
        });
    }
    return T.orderedPart(t, test, other.type, holds);
  }

  protected transfer(i: Instr): Type {
    // These are most of a function.
    switch (i.op) {
      case "const":
        return !isNever(i.type) ? i.type : typeof i.x === "string" ? T.primitive(i.x) : this.typeOf(i.x);
      case "param":
        return this.current.params[i.x] ? this.read(this.current.params[i.x]!) : UNDEFINED;
      case "pi":
        return this.narrow(i.args[0].type, i.x);
      case "br":
        return NEVER;
      case "nonnull":
        return T.within(i.args[0].type, T.NULLISH) ? NEVER : UNDEFINED;
    }
    return this.#transferOther(i, i.args[0]?.type, i.args[1]?.type);
  }
  #transferOther(i: Instr, a: Type, b: Type): Type {
    const { realm } = this.snapshot;
    const arrays = () => {
      i.arms = a.cls.filter(c => c.indexed).map(c => ({ type: instanceOf(c), how: "element" }));
      return i.arms.map(arm => arm.type.cls[0]);
    };
    const create = (c: Class, keys: Key[]) => {
      this.#bornWith((i.cls = c), keys);
      keys.forEach((key, n) => this.write(this.field(c, key), i.args[n].type));
      return instanceOf(c);
    };
    const global = () => {
      if (!this.globals.has(i.x)) {
        this.globals.set(i.x, new Slot());
        if (i.x.initialized) this.#fill(this.globals.get(i.x)!, i.x.value);
      }
      return this.globals.get(i.x)!;
    };
    const test = (part: (holds: boolean) => Type) => T.bool(!isNever(part(true)), !isNever(part(false)));

    const inspected = INSPECTING.has(i.op) && (i.op === "keys" ? b : a);
    if (inspected && inspected.cls.some(c => c.host)) return this.fail("this operation on an object of the engine");
    switch (i.op) {
      case "box":
        return create(this.boxClass(i.x.name), i.x.keys);
      case "catch":
        return T.joinAll(
          [this.#exceptions(i.block), this.roots.newTypeError.result, this.roots.newStackOverflow.result].map(slot =>
            this.read(slot),
          ),
        );
      case "ret":
      case "throw":
        this.write(i.op === "ret" ? this.current.result : this.thrown, a);
        // The bridge throws again what it catches, and the engine calls back. If each new type had to wait in the queue
        // for that handler, all that uses the engine would be evaluated in more and smaller steps.
        if (i.op === "throw" && i.args[0].op === "catch" && hasDirective(this.current.fn, "use reserve"))
          this.#passExceptions(i.args[0].block, i.block.handler ?? this.current);
        // `thrown` has widened the numbers.
        if (i.op === "throw")
          this.write(
            this.#exceptions(i.block.handler ?? this.current),
            a.bits & T.NUMBER ? join(a, filter(this.thrown.type, T.NUMBER, false)) : a,
          );
        return NEVER;
      case "unsupported":
        return this.fail(i.x);
      case "callable":
        return a.cls.some(c => c.kind === "function") ? UNDEFINED : NEVER;
      case "keep":
      case "needStack":
      case "runtimeOnly":
        return UNDEFINED;
      case "freeze":
        for (const c of a.cls) this.#learn(c, "frozen", true);
        return UNDEFINED;
      case "mayBeFrozen":
        return T.bool(a.cls.filter(c => (this.read(c.facts), c.frozen)).length, true);

      case "binary":
        if (i.x !== "+" || !((a.bits | b.bits) & T.STRING)) return T.arithmetic(i.x, a, b);
        return textOf(i) ?? join(STRING, T.arithmetic("+", filter(a, ~T.STRING, false), filter(b, ~T.STRING, false)));
      case "tonumber":
        return T.toNumber(a);
      case "position": {
        const { maxPosition } = this.snapshot;
        const limit = (n: number) => Math.max(-maxPosition, Math.min(n, maxPosition));
        const integers = a.bits & T.INT ? T.int(limit(a.lo), limit(a.hi)) : NEVER;
        return a.bits & T.DOUBLE
          ? T.int(-maxPosition, maxPosition)
          : a.bits & ~T.INT
            ? join(integers, T.primitive(0))
            : integers;
      }
      case "codeAt":
        return join(T.int(0, 65535), T.primitive(NaN));
      case "round":
        if (i.args[2]) return T.quotient(b.only, i.args[2].type, i.args[3].type);
        return a.bits & T.DOUBLE ? make(T.DOUBLE) : a;
      case "tostring":
        return T.within(a, T.STRING) ? a : (textOf(i) ?? STRING);
      case "concat":
        return textOf(i) ?? STRING;
      case "not":
        return test(holds => T.truthy(a, !holds));
      case "is":
        return test(holds => T.kindPart(a, i.x, holds));
      case "typeof":
        return T.TYPEOF.filter(k => !isNever(T.kindPart(a, k, true)))
          .map(T.primitive)
          .reduce(join);
      case "seq":
        return test(holds => (holds ? T.equalPart : T.unequalPart)(a, b));
      case "leq":
      case "gready":
        return BOOLEAN;
      case "lt":
      case "le":
      case "gt":
      case "ge":
        return test(holds => T.orderedPart(a, i.op, b, holds));
      case "instanceof": {
        i.arms = parts(b).map(type => ({ type, how: "call" }));
        const outcome = (arm: Arm) =>
          this.isOrdinary(arm.type.only)
            ? test(holds => this.instancePart(a, arm.type, holds))
            : this.fail("instanceof with this right operand", arm);
        return i.arms.map(outcome).reduce(join, NEVER);
      }
      case "direction": {
        const directions = new Set(a.cls.map(c => directionOf(c.code?.fn.node)));
        return T.primitive((i.x = directions.size === 1 ? [...directions][0] : 0));
      }
      case "isSparse":
        i.arms = parts(a).map(type => ({ type, how: "length" }));
        return T.bool(
          a.cls.some(c => (this.read(c.facts), c.sparse)),
          true,
        );
      case "holdsStrings":
        i.x = !a.bits && a.cls.every(c => c.kind === "array" && T.within(this.read(c.elements), T.STRING));
        return BOOLEAN;
      case "holdsReferences":
        i.x = a.cls.every(
          c => c.kind === "array" && !(this.read(c.elements).bits & T.NUMBER) && c.elements.type.cls.length > 1,
        );
        return BOOLEAN;
      case "seesCharacters":
        return T.bool(!isNever(this.read(this.#characters)), true);
      case "losesKeys":
        return T.bool(
          a.cls
            .flatMap(c => this.#chain(c))
            .filter(c => (this.read(c.facts), c.deletes || c.shrinks || c.host || c.standIn)).length,
          true,
        );
      case "hash":
        return T.int(0, 2 ** 29 - 1);
      case "native":
        if (countsCharacters(i.x))
          return T.int(NATIVES[i.x].result.lo, Math.min(NATIVES[i.x].result.hi, this.snapshot.maxText));
        if (COUNT_BYTES.has(i.x)) return T.int(NATIVES[i.x].result.lo, this.snapshot.maxBytes);
        return i.x.startsWith("symbol_") ? join(instanceOf(a.cls[0]), NATIVES[i.x].result) : NATIVES[i.x].result;
      case "prototypeOf":
        // That would show that the evaluations of a class share a prototype, so the class is what has to move.
        i.arms = a.cls
          .flatMap(c => [...c.fields.values()].filter(f => isClassKey(f.key)))
          .map(f => ({ type: this.read(f), how: "trap" }));
        if (i.arms.length) return i.arms.map(arm => this.fail("the prototype of a class created at run time", arm))[0];
        i.arms = parts(a).map(type => {
          // Only these answer the program. The bridge would expose its constructor, which has no code.
          const isShown = /^(prototypeOf|__proto__)$/.test(this.current.fn.name);
          const proto = (isShown && this.#flavoredProto(type.cls[0])) || this.protoOf(type);
          return {
            type,
            how: "named",
            steps: [{ value: proto === this.snapshot.prelude("ARGUMENTS") ? realm.Object.prototype : proto }],
          };
        });
        for (const arm of i.arms)
          if (arm.type.cls[0]?.delegate) arm.steps = [{ field: arm.type.cls[0].delegate, optional: false }];
        return T.joinAll(i.arms.map(arm => this.#stepsType(arm.steps!, () => NEVER)));

      case "gget":
        return this.read(global());
      case "gset":
        this.write(global(), a);
        return UNDEFINED;
      case "load":
      case "take":
      case "store":
        i.arms = a.cls.map(c => ({ type: instanceOf(c), how: "named", field: this.field(c, i.x) }));
        if (i.op !== "store") return i.arms.map(arm => this.readField(arm.field!)).reduce(join, NEVER);
        for (const arm of i.arms) this.#assign(arm.field!, b);
        return UNDEFINED;
      case "ownValue":
      case "get":
        return this.#get(i);
      case "set":
        return this.#set(i);
      case "has":
        return this.#has(i);
      case "delete":
        return this.#delete(i);
      case "keys": {
        const t = b.cls.map(c => this.#enumerate(c, i.x & 15)).reduce(join, NEVER);
        for (const c of arrays()) this.#changeElements(c, t);
        return UNDEFINED;
      }
      case "attributes":
        for (const c of a.cls) {
          this.#learn(c, "attributed", true);
          this.#reflect(c, { names: [] }, false);
        }
        return i.args[2] ? UNDEFINED : T.int(0, 31);
      case "copy":
        i.arms = parts(a).map(type => ({ type, how: "computed" }));
        for (const arm of i.arms) {
          if (!this.#isChangeable(arm)) continue;
          const to = arm.type.cls[0];
          for (const from of b.cls) {
            if (from.indexed) continue;
            this.#reflect(from, ANY_KEY, false, true);
            this.write(to.computed, from.computed.type);
            this.write(to.elements, from.elements.type);
            for (const f of from.fields.values())
              if (!isHidden(f.key)) this.#assign(this.field(to, f.key), this.readField(f));
          }
          this.#reflect(to, ANY_KEY, true);
        }
        return UNDEFINED;
      case "fold": {
        const operands = i.args.map(v => constantOf(v.type));
        i.x = operands.every(Boolean) ? a.only(...operands.slice(1).map(c => c!.value)) : undefined;
        return this.typeOf(i.x);
      }

      case "at":
      case "pop":
      case "shift":
        if (i.op !== "at") for (const c of arrays()) this.#changeElements(c, NEVER, true);
        return filledHoles(
          arrays()
            .map(c => this.read(c.elements))
            .reduce(join, NEVER),
        );
      case "present":
        return T.bool(true, arrays().some(c => this.read(c.elements).bits & T.HOLE) || i.x === "shrunk");
      case "push":
      case "put":
        for (const c of arrays()) this.#changeElements(c, i.args.at(-1)!.type);
        return UNDEFINED;
      case "truncate":
      case "clear":
      case "swap":
      case "reserve":
        for (const c of arrays()) this.#changeElements(c, NEVER, i.op === "truncate");
        return UNDEFINED;

      case "object": {
        const { keys, tag, open, accessors = [] } = i.x;
        const shared = keys.length && !open && !this.current.fn.prelude;
        const key = shared ? JSON.stringify(keys) + tag : `{}${this.#site()}`;
        const c = this.allocated(
          key,
          `{${keys.slice(0, 4)}}${tag ?? ""}`,
          "object",
          i.x.bare ? null : realm.Object.prototype,
        );
        c.literalKeys = keys;
        for (const [name, d] of accessors) c.accessors.set(name, d);
        return create(c, keys);
      }
      case "create":
        i.arms = [filter(a, T.NULL, false), ...parts(filter(a, 0, true))]
          .filter(t => !isNever(t))
          .map(type => ({ type, how: "call" }));
        for (const arm of i.arms) {
          const proto = constantOf(arm.type)?.value;
          const [parent] = arm.type.cls;
          if (
            proto === undefined &&
            parent.kind === "object" &&
            [null, realm.Object.prototype].includes(parent.proto) &&
            !parent.delegate &&
            !parent.accessors.size
          ) {
            const c = (arm.creates = this.allocated(
              `delegate${this.#site()}|${parent.id}`,
              "{}",
              "object",
              parent.proto,
            ));
            this.#bornWith(c, [HIDDEN + "proto"]);
            this.write((c.delegate = this.field(c, HIDDEN + "proto")), arm.type);
          } else if (typeof proto !== "object" && proto !== realm.Function.prototype)
            this.fail("Object.create with this prototype", arm);
          else
            this.#bornWith(
              (arm.creates = this.allocated(`create${this.#site()}|${this.id(proto)}`, "{}", "object", proto)),
              [],
            );
        }
        return i.arms.reduce((t, arm) => (arm.creates ? join(t, instanceOf(arm.creates)) : t), NEVER);
      case "cell":
        return create(
          this.allocated(`cell${i.x.v.id}${this.current.context}`, `let ${i.x.v.name}`, "cell", null),
          i.x.keys,
        );
      case "closure": {
        const { fn, root, resume }: Code = i.x.code;
        const key = `fn${fn.id}|${this.id(resume ?? root)}|${this.current.context}`;
        const c = this.allocated(
          key,
          `${resume ? "frame" : "closure"} ${fn.name}`,
          "function",
          realm.Function.prototype,
        );
        c.code = i.x.code;
        return create(c, i.x.keys);
      }
      case "array": {
        const c = this.allocated(`[]${this.#site()}`, "Array", "array", i.x ?? realm.Array.prototype);
        c.isArguments = !!i.x;
        if (!c.definite) c.tuple = i.args.map(() => new Slot());
        i.args.forEach((v, n) => {
          this.write(c.elements, v.type);
          if (c.tuple) this.write(c.tuple[n], v.type);
        });
        return create(c, []);
      }
      case "typed":
        if (b.lo > this.snapshot.maxBytes) return this.fail("a typed array this long");
        return create(this.typedClass(a.only), []);
      case "call":
        return this.#callInstr(i);
      case "new":
        return this.#new(i);
    }
    throw new Error(`unknown operation ${i.op}`);
  }
}

interface Birth {
  assigned: Key[];
  order: Key[];
  /** Paths have created different keys, so the order of later ones is not fixed. */
  branched: boolean;
  leaked: boolean;
}

function meet(a: Birth | undefined, b: Birth): Birth {
  if (!a) return b;
  const assigned = a.assigned.filter(k => b.assigned.includes(k));
  const order = commonPrefix(a.order, b.order);
  const branched = a.branched || b.branched || order.length < Math.max(a.order.length, b.order.length);
  const leaked = a.leaked || b.leaked;
  const same = assigned.length === a.assigned.length && order.length === a.order.length;
  return same && branched === a.branched && leaked === a.leaked ? a : { assigned, order, branched, leaked };
}
