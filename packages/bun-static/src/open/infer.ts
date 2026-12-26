// Inference that cannot fail. A class that it cannot describe escapes: its objects become dynamic ones.
//
// There are few dynamic classes, so "any value" is a short type like any other. No type has both a dynamic class and
// another class of objects. Where the two meet, the other escapes, and that is all it takes to keep what is stored in
// a dynamic object, passed to a dynamic function or thrown within that type.

import { types } from "node:util";
import { runInNewContext } from "node:vm";
import {
  Class,
  Field,
  Inference,
  isIndex,
  keyOf,
  parts,
  Slot,
  TYPED,
  type Arm,
  type Instance,
  type Step,
} from "../infer";
import { mayEvaluate, MIRRORED, runsText } from "../library";
import { FOLDS_NO_METHOD, READS_DISK } from "../loader";
import { DENSE, hasDirective, implicitVar, type Code } from "../lower";
import { children, HIDDEN, isFunction, PRIVATE, type Fn, type Node } from "../scope";
import { isHidden, LINKED_GLOBAL, type Changes, type Key, type Snapshot } from "../snapshot";
import { base, type Instr } from "../ssa";
import * as T from "../types";
import { filter, instanceOf, join, make, NEVER, type Type } from "../types";
import { CALLEE, isConstructor, isOnlyCalled, OpenLowering, TARGET, usesTarget } from "./lower";
import { DYNAMIC_NATIVES, MARKED_SLOTS } from "./natives";
import { Roads } from "./roads";

/** The most classes that a type keeps apart. */
const MAX_CLASSES = 12;
/** Past either of these, the program's own objects start out dynamic, and nothing is copied for a call site. */
const FINE_WORK = 2e7;
const FINE_SOURCE = 1.5e6;
/** The most specializations of a built-in by the classes of its arguments. */
const MAX_SIGNATURES = 48;
const [UNDEFINED, BOOLEAN, STRING, DOUBLE] = [T.UNDEF, T.BOOL, T.STR, T.DOUBLE].map(bits => make(bits));
const OPERATORS = new Set(["binary", "tonumber", "tostring", "lt", "le", "gt", "ge", "leq"]);
/** Built-ins that change their first argument. */
const CHANGERS = /^(definePropert(y|ies)|assign|set|deleteProperty|setPrototypeOf|freeze)$/;

const OF_NETWORK = /^(globalThis|(node:)?(net|tls|https?|http2|_http_agent|dgram|dns(\/promises)?))$/;
const DEFINED_IN_TEXT = /\bdefineProperty\((?<=['"`].{0,200})[^,\n]*, *\\?["'](\w+)/g;
const DELETED_IN_TEXT = /\bdelete (?<=['"\x60].{0,200})[\w.]+\.(\w+)/g;
const ITERATOR_PROTOTYPE = /getPrototypeOf\((\[[^\]]*\]|new \w+Array\b[^.[]*)[.[]|\(\)\.__proto__/;
let languageGlobals: Set<string> | undefined;

/** Among the changed keys of a built-in: any that the source offers. */
const OFFERED = Symbol();
const PRIMITIVES = ["String", "Number", "Boolean", "Symbol", "BigInt"];
const CLIMBED = [
  ...PRIMITIVES,
  ..."Object Function Array Map Set RegExp Date Promise WeakMap WeakSet WeakRef".split(" "),
];

const canEscape = (c: Class) => !c.dynamic && c.kind !== "symbol" && c.kind !== "bigint" && c.kind !== "cell";
/** Dynamic classes come first. */
export const isDynamic = (t: Type) => !!t.cls[0]?.dynamic;
/** A slot of the prelude, or a private name other than an accessor's. Each has one type for all dynamic objects, since no computed key can name it. */
export const isInternal = (key?: Key) =>
  key !== undefined && isHidden(key) && !/\d/.test((key as string)[HIDDEN.length]);
const returnsValue = (n: Node): boolean =>
  n.type === "ReturnStatement" ? !!n.argument : children(n).some(c => !isFunction(c) && returnsValue(c));
function canConstruct(f: Function) {
  try {
    return !!new new Proxy(f as any, { construct: () => ({}) })();
  } catch {
    return false;
  }
}

/** Such a function has a name for itself, which a real method lacks. */
const isNamedMethod = (fn: Fn) => fn.prelude && hasDirective(fn, "use method");

/** The built-ins of which code from a string may call any method, whether the program spells that or not. */
const FOR_TEXTS =
  /^(Object|String|Number|BigInt|Math|Reflect|Date|RegExp|Promise|Iterator|DataView|\w*Array|\w*Buffer)$/;

export class OpenInference extends Inference {
  /** In the order of their tags in dynamic.h. The typed arrays, symbols and BigInts follow. */
  dynamic: Record<"object" | "host" | "function" | "hostFunction" | "array" | "arguments", Class>;
  any: Type;
  /** For a build-time function or an instruction that makes a closure: the class that `entries` has it under. */
  codes = new Map<unknown, Class>();
  constructors = new Set<Class>();
  /** The members of built-ins that the program's code takes to be constant. */
  folded = new Map<unknown, Set<Key>>();
  /** Why classes escaped, earliest first. */
  escapes: { c: Class; at?: Instr; reason: string }[] = [];
  isCoarse: boolean;

  #keepsFields: boolean = this.snapshot.realm.__mentions.weak;
  /** The id of the last class of `any`. None of those can escape. */
  #lastDynamic = -1;
  #adopted: unknown[] = [];
  #heirs = new Map<unknown, Class[]>();
  /** The number of escapes that the types of an instance take account of. */
  #normalized = new Map<Instance, number>();
  #signatures = new Map<Fn, Map<string, string>>();
  #changes = new Map<unknown, { slot: Slot; keys: Set<Key | undefined>; isAliased: boolean }>();
  #roads = new Roads(this.snapshot);
  #storedKeys = new Map<Key, Slot>();
  #iterators: Set<unknown>;
  /** Written once the program may change what arrays inherit, and once it may make a typed array irregular. */
  #oddArrays = new Slot();
  #oddViews = new Slot();
  #findsIterators?: boolean;
  #bigints: Type;
  #spelled = new Set<string>();
  #isSpelled = (name: string) => this.#spelled.has(name) || this.snapshot.words.has(name);
  /** The members of built-ins that code in a string seems to assign, if there is such code. */
  #changedByText?: Set<Key>;
  #readsDisk = !this.snapshot.parts && this.snapshot.text.has(READS_DISK);
  #foldsNoMethod = !this.snapshot.parts && this.snapshot.text.has(FOLDS_NO_METHOD);
  /** The keys of MIRRORED, if the engine may run code that the build has not seen. */
  #mirrored?: Set<Key>;
  #unspelled = new Map<string, unknown[]>();

  /** `changed` is what an earlier snapshot has seen the program do to built-ins. */
  constructor(snapshot: Snapshot, coarse = false, changed?: Changes) {
    super(snapshot);
    const { realm } = snapshot;
    this.isCoarse = coarse || snapshot.source.length > FINE_SOURCE;
    this.#iterators = new Set(snapshot.prelude("UNNAMED_PROTOTYPES"));
    if (snapshot.isSmall && !snapshot.parts && runsText(snapshot.text.own))
      this.#changedByText = new Set(
        snapshot.smallSource
          .matchAll(/\b(?:(?:require|getBuiltinModule)\([^()]+\)|(\w+))(?:\.prototype)?\.(\w+) *=[^=]/g)
          .flatMap(([, root, key]) => (!root || root in realm ? [key] : [])),
      ).union(
        new Set(
          [DEFINED_IN_TEXT, DELETED_IN_TEXT].flatMap(p =>
            Array.from(snapshot.smallSource.matchAll(p), ([, key]) => key),
          ),
        ),
      );
    if (!snapshot.parts && (mayEvaluate(snapshot.text.own) || snapshot.text.own.has(/"(node:)?vm"/)))
      this.#mirrored = new Set(["fetch", ...MIRRORED().flatMap(([, keys]) => keys)]);
    if (snapshot.text.has(HIDDEN)) throw new Error(`unsupported: a name that begins with ${HIDDEN}`);
    const add = (name: string, kind: Class["kind"], facts: Partial<Class> = {}) =>
      Object.assign(super.class(name, name, kind, null), { dynamic: true, definite: [], ordered: [] }, facts);
    const elements = new Slot();
    this.dynamic = {
      object: add("dynamic object", "object"),
      host: add("engine object", "object", { host: true }),
      function: add("dynamic function", "function"),
      hostFunction: add("engine function", "function", { host: true }),
      array: add("dynamic array", "array", { elements, shrinks: true }),
      arguments: add("dynamic arguments", "array", { elements, shrinks: true, isArguments: true }),
    };
    for (const name in TYPED)
      add(name, "typed", { proto: (realm[name] ?? snapshot.prelude(name)).prototype }).elements.type = TYPED[name][1];
    for (const c of this.classes.values()) c.shrinks ||= realm.__mentions.transfer;
    for (const [example, keys] of [
      [Symbol.iterator, ["description", "key"]],
      [1n, ["value"]],
      [0n, ["value"]],
    ] as const)
      for (const key of keys) {
        const field = this.field(this.classOf(example), HIDDEN + key);
        this.readField(field);
        this.write(field, key === "description" ? join(STRING, UNDEFINED) : STRING);
      }
    this.any = make(T.NULLISH | T.BOOL | T.DOUBLE | T.STR, 0, 0, T.interned([...this.classes.values()]));
    this.#lastDynamic = this.any.cls.at(-1)!.id;
    this.#bigints = T.kindPart(this.any, "bigint", true);
    for (const c of this.any.cls) if (c.dynamic) c.computed.type = this.any;
    elements.type = join(this.any, make(T.HOLE));
    this.thrown.type = this.any;
    for (const key of ["folded", "position"])
      this.write(this.internal(HIDDEN + key), key === "folded" ? STRING : T.LENGTH);
    // The runtime writes these. See promises.ts.
    for (const [key, type] of [...MARKED_SLOTS, [HIDDEN + "value", this.any] as const])
      this.write(this.internal(key), type);
    this.expose(snapshot.prelude("jobs"));
    for (const c of this.any.cls) this.expose(c.proto);
    for (const o of [...snapshot.prelude("REALM"), ...snapshot.prelude("HOOKS"), snapshot.prelude("BUILTINS")])
      this.expose(o);
    for (const [o, path] of changed ? snapshot.paths : [])
      for (const key of changed!.get(`${path}`) ?? []) {
        this.#changesOf(o).keys.add(key);
        if (snapshot.prelude("GUARDS").get(o)?.includes(key))
          (this.write(this.#oddArrays, UNDEFINED), this.#expectOddViews());
      }
  }

  override get offenders() {
    return this.any;
  }
  override advice() {
    const { source } = this.snapshot;
    const where = (i?: Instr) =>
      !i?.node
        ? "the build"
        : i.instance.fn.prelude
          ? `the built-in ${i.instance.fn.name}`
          : `\`${source.slice(i.node.start, i.node.end).replace(/\s+/g, " ").slice(0, 60)}\``;
    const lines = this.escapes.filter(e => e.reason).map(e => `${e.c.name} is dynamic: ${e.reason} in ${where(e.at)}`);
    return [super.advice(), ...new Set(lines)].join("\n");
  }

  // Escaping

  /** An empty reason means that it follows from another escape. */
  #escapeClass(first: Class, reason: string) {
    const pending = [first];
    for (const c of pending) {
      if (!canEscape(c) || c.replacement) continue;
      c.replacement = this.dynamic[c.isArguments ? "arguments" : (c.kind as "object" | "array" | "function")];
      this.escapes.push({ c, at: this.instr, reason: c === first ? reason : "" });
      for (const o of c.statics) this.#adopt(o);
      for (const slot of [c.elements, ...c.fields.values().filter(f => !isHidden(f.key))])
        pending.push(...slot.type.cls);
    }
  }
  #escape(t: Type, reason: string) {
    if (!isDynamic(t)) for (const c of t.cls) this.#escapeClass(c, reason);
  }
  /** Makes a build-time value one that any dynamic object may hold. */
  expose(value: unknown) {
    if (Object(value) !== value) return void this.typeOf(value);
    const known = this.objects.get(value);
    known ? this.#escapeClass(known, "") : this.#adopt(value);
  }
  #adopt(o: any): Class {
    const typed =
      types.isTypedArray(o) && (o instanceof this.snapshot.prelude("Bytes") ? "Bytes" : o[Symbol.toStringTag]);
    if (typed && !(typed in TYPED)) this.snapshot.refuse(typed);
    const c = typed
      ? this.typedClass(typed)
      : this.dynamic[typeof o === "function" ? "function" : Array.isArray(o) ? "array" : "object"];
    if (this.objects.get(o) === c) return c;
    if (
      typed &&
      (Object.getPrototypeOf(o) !== c.proto || Object.hasOwn(o, "constructor") || Object.hasOwn(o, Symbol.iterator))
    )
      this.#expectOddViews();
    this.objects.set(o, c);
    c.statics.push(o);
    this.#adopted.push(o);
    return c;
  }
  #followAdopted() {
    for (let o: any; (o = this.#adopted.pop());) {
      this.expose(this.snapshot.prototypeOf(o));
      // The engine has only a copy or a wrapper of the objects that these work on.
      const root = this.snapshot.paths.get(o)?.[0] as string;
      const isForwardable =
        root &&
        !/^((Weak)?(Map|Set)|WeakRef|Final\w+|Function|Error|node:crypto)$/.test(root) &&
        !(root === "Date" && this.#isSpelled(root)) &&
        !(root === "WebAssembly" && this.snapshot.realm.__mentions.wasm) &&
        !(this.snapshot.hasEvaluator && (FOR_TEXTS.test(root) || this.#isAboveBuiltins(o)));
      if (!this.#isBuiltin(o)) for (const heir of this.#heirs.get(o) ?? []) this.#escapeClass(heir, "");
      for (const [key, d] of this.snapshot.properties(o)) {
        if (isInternal(key)) this.write(this.internal(key), this.typeOf(d.value, key as string));
        else
          for (const part of [key, d.value, d.get, d.set]) {
            this.expose(part);
            if (this.snapshot.paths.get(part)?.length! > 1) this.compile(part, isForwardable ? key : undefined, o);
          }
      }
      const indices = Array.isArray(o) && this.snapshot.fewIndices(o);
      if (indices) for (const n of indices) this.expose(o[n]);
      else if (Array.isArray(o)) for (let n = 0; n < o.length; n++) if (Object.hasOwn(o, n)) this.expose(o[n]);
      if (typeof o !== "function") continue;
      const path = this.snapshot.paths.get(o);
      if (!path && !this.codeOf(o).code && !Function.prototype.toString.call(o).includes("[native code]"))
        this.snapshot.refuse(`a function ${o.name} that the build has made from a string`);
      if (!path || path.length === 1) this.compile(o, path && path[0] === "RegExp" ? "RegExp" : undefined);
      if (this.codes.has(o)) continue;
      const f = this.snapshot.prelude(!path ? "uncompiled" : canConstruct(o) ? "forwarded" : "forwardedMethod");
      this.codes.set(o, this.#enterable(this.codeOf(f), !!path && canConstruct(o)));
      if (path && path.length > 1) this.compile(o, o.name);
    }
  }
  /** Their paths lead through whichever global comes first. */
  #isAboveBuiltins(o: unknown) {
    const { realm } = this.snapshot;
    return o === realm.Function.prototype || o === realm.Object.prototype;
  }
  /** A built-in whose `name` no code spells is left to the engine, in case a computed key finds it. */
  protected compile(f: unknown, name?: Key, _holder?: unknown) {
    if (typeof f !== "function" || !this.codeOf(f).code) return;
    if (typeof name !== "string" || this.#isSpelled(name) || this.snapshot.mayAssemble(name))
      this.codes.set(f, this.#enterable(this.codeOf(f), canConstruct(f) && !isNamedMethod(this.codeOf(f).code!.fn)));
    else this.#unspelled.get(name)?.push(f) ?? this.#unspelled.set(name, [f]);
  }
  protected spell(name?: Key) {
    if (typeof name !== "string" || this.#spelled.has(name)) return;
    this.#spelled.add(name);
    for (const f of this.#unspelled.get(name) ?? []) this.compile(f);
  }
  /** Whether classes may inherit from it, and take its members for constants, although it is dynamic. */
  #isBuiltin(o: unknown) {
    return this.snapshot.paths.has(o) || this.#iterators.has(o);
  }
  protected override normal(t: Type): Type {
    if (!t.cls.length || t.cls === this.any?.cls) return t;
    if (t.cls.length === 1 ? !t.cls[0].replacement : t.cls[t.cls.length - 1].id <= this.#lastDynamic) return t;
    let [precise, dynamic, stale] = [0, 0, 0];
    for (const c of t.cls) c.replacement ? stale++ : c.dynamic ? dynamic++ : (precise += +canEscape(c));
    if (precise > MAX_CLASSES || (precise && dynamic + stale))
      for (const c of t.cls)
        this.#escapeClass(c, dynamic + stale ? "it meets a dynamic value" : "too many classes meet");
    else if (!stale) return t;
    const cls = [...new Set(t.cls.map(c => c.replacement ?? c))].sort((a, b) => a.id - b.id);
    return make(
      t.bits,
      t.lo,
      t.hi,
      cls.length === this.any.cls.length ? this.any.cls : T.interned(cls),
      t.only,
      t.atoms,
    );
  }
  /** Returns whether that changed anything. */
  #normalize(holder: { type: Type }) {
    const type = this.normal(holder.type);
    return type !== holder.type && !!(holder.type = type);
  }
  #normalizeInstance(f: Instance) {
    this.#normalized.set(f, this.escapes.length);
    let changed = false;
    for (const b of f.blocks) {
      if (!b.reached) continue;
      for (const i of b.phis) changed = this.#normalize(i) || changed;
      for (let n = 0; n < b.length; n++) {
        const i = b.instrs[n];
        changed = this.#normalize(i) || (i.op === "new" && i.arms.some(arm => arm.creates?.replacement)) || changed;
      }
    }
    for (const slot of [f.result, ...f.params]) if (slot) this.#normalize(slot);
    return changed;
  }
  /** Nothing calls it any more. */
  #isObsolete = (f: Instance) => !!f.constructs?.replacement || (!!f.callee.replacement && !f.callee.singleton);

  protected override solve() {
    for (let before = -1; before !== this.escapes.length || this.queue.size || this.#adopted.length;) {
      this.#followAdopted();
      super.solve();
      before = this.escapes.length;
      this.instr = undefined!;
      for (const f of this.instances.values())
        if (!this.#isObsolete(f) && this.#normalized.get(f) !== before && this.#normalizeInstance(f)) this.queue.add(f);
      for (const c of this.classes.values())
        if (!c.replacement)
          for (const slot of [c.elements, ...(c.tuple ?? []), ...c.fields.values()]) this.#normalize(slot);
      for (const slot of this.globals.values()) this.#normalize(slot);
    }
  }
  protected override evaluate(f: Instance) {
    if (this.#isObsolete(f)) return void this.queue.delete(f);
    this.#followAdopted();
    if (this.#normalized.get(f) !== this.escapes.length) this.#normalizeInstance(f);
    super.evaluate(f);
    for (const b of f.fn.prelude ? [] : f.blocks)
      for (const phi of b.phis) if (isDynamic(phi.type) && phi.type.only === undefined) this.#noteChanges(phi);
    if (this.#normalizeInstance(f)) this.queue.add(f);
  }
  protected override checkBudget() {
    this.isCoarse ||= this.snapshot.work > FINE_WORK;
  }
  protected override read(slot: Slot) {
    return (this.#normalize(slot), super.read(slot));
  }
  protected override write(slot: Slot, t: Type) {
    super.write(slot, this.normal(t));
    this.#normalize(slot);
  }

  // Classes

  protected override class(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    const isNew = !this.classes.has(key);
    const c = super.class(key, name, kind, proto);
    if (isNew && this.snapshot.realm.__mentions.iteratorPrototypes && (proto as any)?.[HIDDEN + "ownNext"])
      this.#escapeClass(c, "the program may change its prototype");
    if (!isNew || !proto || !canEscape(c) || this.#isBuiltin(proto)) return c;
    this.#heirs.get(proto)?.push(c) ?? this.#heirs.set(proto, [c]);
    if (this.classOf(proto).dynamic) this.#escapeClass(c, "");
    return c;
  }
  protected override allocated(key: string, name: string, kind: Class["kind"], proto: unknown): Class {
    const c = super.allocated(key, name, kind, proto);
    return c.replacement && this.instr.op === "new" ? (this.expose(proto), c.replacement) : c;
  }
  override classOf(o: any, path?: string): Class {
    if (this.objects.has(o) || Object(o) !== o) return super.classOf(o, path);
    const { snapshot } = this;
    const isUnusual =
      snapshot.isOfHost(o) ||
      this.#isBuiltin(o) ||
      types.isTypedArray(o) ||
      types.isNativeError(o) ||
      (typeof o === "function"
        ? !snapshot.closures.has(o) || snapshot.closures.get(o)!.fn.node.generator
        : Array.isArray(o)
          ? Object.getPrototypeOf(o) !== snapshot.realm.Array.prototype || snapshot.properties(o).size
          : snapshot.properties(o).size > 500);
    if (isUnusual) return this.#adopt(o);
    const c = super.classOf(o, path);
    return c.replacement ? this.#adopt(o) : c;
  }
  internal(key: Key): Field {
    const field = this.field(this.dynamic.object, key);
    if (this.snapshot.realm.__mentions.matchesPrivately && String(key).startsWith(PRIVATE)) field.type = this.any;
    return Object.assign(field, { read: true });
  }

  // Built-ins

  #changesOf(o: unknown) {
    if (!this.#changes.has(o))
      this.#changes.set(o, { slot: new Slot(), keys: new Set(), isAliased: o === this.snapshot.realm });
    return this.#changes.get(o)!;
  }
  #stored(key: Key) {
    if (!this.#storedKeys.has(key)) this.#storedKeys.set(key, new Slot());
    return this.#storedKeys.get(key)!;
  }
  /** Looks for what may change a built-in. A change that this misses throws if the member was taken for a constant. */
  #noteChanges(i: Instr) {
    const changes = i.op === "set" || i.op === "delete";
    if (changes && isDynamic(i.args[0].type) && !i.args[0].type.only && !i.x && keyOf(i.args[1]) !== undefined)
      if (i.node.left?.object?.type !== "ThisExpression") this.write(this.#stored(keyOf(i.args[1])!), UNDEFINED);
    const method = i.op === "call" ? i.node.callee?.property?.name : undefined;
    // The iterators of run time do not inherit from what the build has found.
    if (
      (changes || CHANGERS.test(method)) &&
      !this.current.fn.prelude &&
      this.snapshot.iteratorPrototypes.has(i.args[changes ? 0 : 2]?.type.only)
    )
      this.snapshot.refuse("changing a built-in");
    const defined = method === "defineProperty" && i.args[3] && !i.args[2].type.only && keyOf(i.args[3]);
    if (defined) this.write(this.#stored(defined), UNDEFINED);
    const note = (only: unknown, n: number) => {
      const found = this.#changesOf(only);
      const [size, wasAliased] = [found.keys.size, found.isAliased];
      const callee = i.args[0].type.only;
      if (changes && !n) found.keys.add(keyOf(i.args[1]));
      else if (n === 1 && /^__define[GS]etter__$/.test(method)) found.keys.add(i.args[2] && keyOf(i.args[2]));
      else if (i.op === "call" && n === 2 && this.#isBuiltin(callee)) {
        if (CHANGERS.test(callee.name))
          found.keys.add(/y$|^set$/.test(callee.name) && i.args[3] ? keyOf(i.args[3]) : undefined);
      } else if ((i.op === "call" && n >= 2) || i.op === "array") found.keys.add(undefined);
      else found.isAliased ||= /^(set|gset|store|object|closure|cell|ret|phi)$/.test(i.op);
      if (size !== found.keys.size || wasAliased !== found.isAliased) this.wake(found.slot);
    };
    i.args.forEach((v, n) => {
      if (v.type.only === undefined) {
        const isTarget = changes ? !n : n === 2 && CHANGERS.test(method);
        if (isDynamic(v.type)) for (const o of this.#climbedTo(base(v), isTarget)) note(o, n);
      } else if (this.#isBuiltin(v.type.only)) note(v.type.only, n);
    });
    const target = changes ? i.args[0] : i.op === "call" && i.args[3] && i.args[2];
    if (!target || !isDynamic(target.type) || target.type.only) return;
    if (!changes && this.#isBuiltin(i.args[0].type.only) && !CHANGERS.test(i.args[0].type.only.name)) return;
    const name = keyOf(i.args[changes ? 1 : 3]) ?? OFFERED;
    for (const o of this.#roads.builtinsOf(
      changes ? (i.node.left ?? i.node.argument)?.object : i.node.arguments?.[0],
    )) {
      const { keys, slot } = this.#changesOf(o);
      if (!keys.has(name) && o !== this.snapshot.realm) (keys.add(name), this.wake(slot));
    }
  }
  /** The built-ins that `v` may be, if it is the prototype of some value. That of a dynamic one only counts where it is changed. */
  #climbedTo(v: Instr, isTarget: boolean): unknown[] {
    const from = (v: Instr | undefined, key: string) =>
      v?.op === "get" && keyOf(v.args[1]) === key ? v.args[0] : undefined;
    const maker = from(v, "prototype");
    const isCall = v.op === "call" && v.node.callee?.property?.name === "getPrototypeOf";
    const t = (isCall ? v.args[2] : (from(v, "__proto__") ?? from(maker && base(maker), "constructor")))?.type;
    if (!t) return [];
    const { realm } = this.snapshot;
    if (isDynamic(t)) return isTarget ? CLIMBED.map(name => realm[name].prototype) : [];
    return PRIMITIVES.flatMap(name =>
      T.isNever(T.kindPart(t, name.toLowerCase(), true)) ? [] : realm[name].prototype,
    );
  }
  /** Only dynamic arrays and general instructions have guards, so this looks for what may need them. */
  #noteOddity(i: Instr) {
    // A built-in that the program may have replaced is no constant.
    const likely = (v: Instr) => {
      const { op, node } = base(v);
      const { object, property, computed } = (op === "get" && (node.callee ?? node)) || {};
      const isNamed = !computed && /^(Object|Array|Reflect)$/.test(object?.name) && !object.v;
      return (
        v.type.only ??
        (isNamed ? this.snapshot.properties(this.snapshot.realm[object.name]).get(property.name)?.value : undefined)
      );
    };
    const callee = i.op === "call" && this.#isBuiltin(likely(i.args[0])) && likely(i.args[0]).name;
    const isOldWay = i.op === "call" && /^__define[GS]etter__$/.test(i.node.callee?.property?.name);
    const at = i.op === "set" || i.op === "delete" ? 0 : isOldWay ? 1 : CHANGERS.test(callee) ? 2 : -1;
    const t = i.args[at]?.type;
    if (!t || !isDynamic(t) || (callee === "set" && i.args[1].type.only !== this.snapshot.realm.Reflect)) return;
    const name = (at < 2 || /y$|^set$/.test(callee)) && i.args[at + 1];
    const key = name ? keyOf(name) : undefined;
    const guards: Map<unknown, Key[]> = this.snapshot.prelude("GUARDS");
    const isGuarded = (keys?: Key[]) =>
      !!keys && (key === undefined || key === "__proto__" || isIndex(key) || keys.includes(key));
    // A prototype that reflection has found is no constant.
    const disturbs = likely(i.args[at])
      ? isGuarded(guards.get(likely(i.args[at])))
      : (key === "next" || key === "return" || (key === undefined && !!name && !!(name.type.bits & T.STRING))) &&
        ((this.#findsIterators ??= this.snapshot.text.has(ITERATOR_PROTOTYPE)) ||
          (!this.current.fn.prelude && this.#climbedTo(base(i.args[at]), true).length > 0));
    if (disturbs) this.write(this.#oddArrays, UNDEFINED);
    const views = T.kindPart(t, "%typed", true).cls;
    const isProtocol = key === "constructor" || key === "__proto__" || key === Symbol.iterator;
    const changesView =
      (at && key === "length") || (views.length === t.cls.length && (isProtocol || (!name && callee !== "assign")));
    if (disturbs || (views.length && changesView)) this.#expectOddViews();
  }
  #expectOddViews() {
    if (this.#oddViews.type !== NEVER) return;
    this.write(this.#oddViews, UNDEFINED);
    for (const c of this.any.cls) if (c.kind === "typed") ((c.shrinks = true), this.wake(c.facts));
  }
  #mayBeIrregular(t: Type) {
    const indexed = isDynamic(t) ? t.cls.filter(c => c.indexed) : [];
    return (
      indexed.length > 0 && (indexed.length > 2 || indexed[0].kind === "array" || this.read(this.#oddViews) !== NEVER)
    );
  }
  /** Whether the program's code has to look this member up at run time. */
  mayChange(o: unknown, key: Key) {
    if (o === this.snapshot.realm && key === "__module") return false;
    const { slot, keys, isAliased } = this.#changesOf(o);
    this.read(slot);
    if (keys.has(key) || keys.has(undefined) || (keys.has("__proto__") && !Object.hasOwn(o as object, key)))
      return true;
    // Every key that an object lacks is looked up there.
    if (
      keys.has(OFFERED) &&
      this.#roads.offers(key) &&
      (o !== this.snapshot.realm.Object.prototype || key in (o as object))
    )
      return true;
    if (this.#changedByText && (this.#changedByText.has(key) || (o === this.snapshot.realm && !(key in (o as object)))))
      return true;
    if (this.#mirrored?.has(key) && OF_NETWORK.test(`${this.snapshot.paths.get(o)?.[0]}`)) return true;
    // Programs patch these far more often, and gain little from a constant.
    const isHost = this.snapshot.standIns.has(o) || this.snapshot.hosts.has(o);
    if (this.#readsDisk && (isHost || this.#isOpenToEngine(o as object, key))) return true;
    if (this.#foldsNoMethod && typeof key === "string" && /^[a-z]/.test(key) && key !== "eval")
      if (this.snapshot.paths.has(o as object) && typeof Object.getOwnPropertyDescriptor(o, key)?.value === "function")
        return true;
    return (isHost && isAliased) || ((isHost || isAliased) && this.read(this.#stored(key)) !== NEVER);
  }
  /** AOT locks the other members of the language's own objects. */
  #isOpenToEngine(o: object, key: Key) {
    const { realm } = this.snapshot;
    if (typeof key !== "string" || o === realm.Object.prototype || !this.snapshot.paths.has(o)) return false;
    if (o === realm)
      return (
        !LINKED_GLOBAL.test(key) &&
        (/^[a-z]/.test(key) || !(languageGlobals ??= new Set(runInNewContext("Reflect.ownKeys(this)"))).has(key))
      );
    return !(key in o) || /^(random|now|isError|stackTraceLimit|prepareStackTrace|captureStackTrace)$/.test(key);
  }
  /** Whether Object.prototype may get a setter for it, or have it read-only. */
  #mayBeIntercepted(key: Key) {
    const { slot, keys } = this.#changesOf(this.snapshot.realm.Object.prototype);
    return (this.read(slot), keys.has(key) || (keys.has(undefined) && key in Object.prototype));
  }
  /** A method of a built-in, if the program's code can take it for a constant. */
  fixedMethod(o: unknown, key: Key) {
    if (this.mayChange(o, key)) return;
    this.folded.get(o)?.add(key) ?? this.folded.set(o, new Set([key]));
    return this.snapshot.properties(o).get(key)?.value;
  }
  #runsText?: boolean;
  #definedKeys?: Set<Key>;
  /** Neither the source nor a built-in seems to have such a member, so it comes from a computed key or from a string. */
  #isDefinedNowhere(key: Key) {
    const { parts, source, library } = this.snapshot;
    if (parts || typeof key !== "string") return false;
    this.#definedKeys ??= new Set([
      ...(source.match(/(?<![\w$.])[\w$]+(?=[:(,\n]| })|(?<=\.)[\w$]+(?= = )/g) ?? []),
      ...library.values().flatMap(members => Object.keys(members)),
    ]);
    return !this.#definedKeys.has(key);
  }
  protected override lookupInBuiltin(start: any, key: Key, arm?: Arm, ownOnly?: boolean): Step[] {
    const { snapshot } = this;
    for (let o = start; o; o = !ownOnly && snapshot.prototypeOf(o)) {
      const d = snapshot.properties(o).get(key);
      const { fn } = this.current;
      const isFixed =
        (fn.prelude && !hasDirective(fn, "use visible")) || isHidden(key) || (d?.writable === false && !d.configurable);
      if ((!this.#isBuiltin(o) && !isHidden(key)) || (!isFixed && this.mayChange(o, key)))
        return (arm && this.fail("a changed built-in", arm), []);
      // A direct call would not tell the shared code which accessor it is.
      if (arm && snapshot.sharedCode.has(d?.get)) return (this.fail("a member of the system library", arm), []);
      if (!isFixed && !fn.prelude) this.folded.get(o)?.add(key) ?? this.folded.set(o, new Set([key]));
      if (d) return ["value" in d ? { value: d.value } : { accessor: d }];
    }
    if (!arm || this.current.fn.prelude || isHidden(key) || start === snapshot.realm.Object.prototype) return [];
    // Calling what is not there would only throw, so the program may well have added it.
    const isCalled = this.instr.node?.callee?.property?.name === key;
    const isOfPrimitive = PRIMITIVES.some(name => snapshot.realm[name].prototype === start);
    const isWanted =
      isCalled ||
      (this.instr.node?.parent?.operator === "typeof" &&
        (this.#runsText ??= !!this.#changedByText || snapshot.text.has("runInThisContext")));
    if (
      (isWanted && this.#isDefinedNowhere(key)) ||
      (isCalled && isOfPrimitive) ||
      ((isCalled || start?.prototype) && this.read(this.#stored(key)) !== NEVER)
    ) {
      const { keys, slot } = this.#changesOf(start);
      (keys.add(key), this.wake(slot), this.fail("a changed built-in", arm));
    }
    return [];
  }

  // Functions

  protected override lowering(code: Code, argc: number) {
    const { prelude, node } = code.fn;
    const guesses = !this.isCoarse && !prelude && isFunction(node) && !node.async && !node.generator;
    return Object.assign(new OpenLowering(this.snapshot, code, argc), { guesses });
  }
  /** Such a class is in no type. */
  #codeClass(key: string, code: Code | undefined, singleton?: unknown) {
    const c = super.class(`code ${key}`, code?.fn.name ?? "", "function", null);
    return c.code ? c : Object.assign(c, { code, singleton });
  }
  #closureClass(code: Code) {
    return this.#codeClass(`${code.fn.id}|${this.id(code.resume ?? code.root)}`, code);
  }
  protected override codeOf(f: unknown): Class {
    f = this.snapshot.sharedCode.get(f) ?? f;
    const root = this.snapshot.stubs.has(f) ? undefined : this.snapshot.closure(f);
    if (root?.fn.prelude && this.snapshot.paths.has(f) && !(f as Function).prototype) root.native ??= f;
    return this.#codeClass(`${this.id(f)}`, root && { fn: root.fn, root }, f);
  }
  protected override calleeOf(t: Type): Class {
    const fn: Fn | undefined = isDynamic(t) && this.instr.x?.known;
    if (fn) return this.#closureClass({ fn, root: this.current.callee.code!.root });
    return this.instr.x?.target ?? (t.only === undefined ? t.cls[0] : this.codeOf(t.only));
  }
  #enterable(c: Class, constructs: boolean): Class {
    if (this.entries.has(c)) return c;
    const { fn, root, resume } = c.code!;
    const target = fn.classNode ? this.#codeClass(`new ${c.id}`, { fn, root, allocates: true }) : c;
    const specializes = fn.prelude
      ? !hasDirective(fn, "use rare") && !(this.snapshot.parts && hasDirective(fn, "use list"))
      : !this.isCoarse && fn.node.end - fn.node.start < 400;
    const template = new OpenLowering(this.snapshot, { fn, root }, 0).lowerEntry(
      target,
      constructs && !resume,
      specializes,
    );
    const entry = this.instance(
      this.#codeClass(`entry ${c.id}`, { fn, root, resume: template, isEntry: true }),
      "entry",
      0,
      "",
      null,
      null,
    );
    entry.result.type = this.any;
    if (constructs && !resume) this.constructors.add(c);
    this.entries.set(c, entry);
    return c;
  }
  protected override sharedContext(fn: Fn, operands: Type[]) {
    const { context, fn: caller } = this.current;
    const isGeneral =
      context === "entry" || operands.some(t => isDynamic(t) && t.only === undefined && t.cls[0].kind !== "typed");
    if (!fn.prelude) return this.isCoarse || isGeneral ? `g${fn.id}` : undefined;
    for (let f: Fn | null = fn; f; f = f.parent) if (hasDirective(f, "use single")) return `g${fn.id}`;
    const isPrecise = operands.some(t => t.cls.some(canEscape));
    const isCopied = !caller.prelude || this.current.depth > 1;
    const isShared = hasDirective(fn, "use shared");
    if (hasDirective(fn, "use reserve") || (isShared && isGeneral && !isPrecise && fn.node.end - fn.node.start > 300))
      return `g${fn.id}`;
    if (
      isCopied &&
      !this.isCoarse &&
      (isPrecise || !isGeneral) &&
      !hasDirective(fn, "use shared") &&
      this.current.depth < 8
    )
      return;

    if (!this.#signatures.has(fn)) this.#signatures.set(fn, new Map());
    const known = this.#signatures.get(fn)!;
    const keepsConstants = hasDirective(fn, "use generic") || (caller.prelude && !hasDirective(fn, "use shared"));
    const describe = (t: Type, exactly: boolean) => {
      if (t.cls.length > MAX_CLASSES) return "any";
      const constant =
        exactly &&
        (keepsConstants || (t.cls.length && isDynamic(t) && this.#isBuiltin(t.only))) &&
        t.only !== undefined;
      const classes = exactly || isDynamic(t) ? t.cls.map(c => c.id) : t.cls[0]?.name;
      return constant ? `=${this.id(t.only)}` : `${t.bits & T.ATOM ? t.bits ^ T.STRING : t.bits}:${classes}`;
    };
    let signature = operands.map(t => describe(t, true)).join(" ");
    if (!known.has(signature) && known.size >= MAX_SIGNATURES && !hasDirective(fn, "use generic"))
      signature = operands.map(t => describe(t, false)).join(" ");
    if (!known.has(signature)) known.set(signature, `s${fn.id}.${known.size}`);
    return known.get(signature);
  }
  protected override call(
    arm: Arm,
    callee: Type,
    receiver: Type,
    args: Type[],
    receiverClass?: Class,
    constructs?: Class,
  ): Type {
    const { code } = this.calleeOf(callee);
    if (!code || (!this.instr.x?.target && !code.resume && usesTarget(code.fn)))
      return this.fail("an unknown callee", arm);
    // Only its entry has a frame to refuse that in.
    const { op, x } = this.instr;
    if (code.fn.classNode && op === "call" && !x.target && !x.super && this.snapshot.realm.__mentions.frameNames)
      return this.fail("a class that is called without new", arm);
    return super.call(arm, callee, receiver, args, receiverClass, constructs);
  }
  /** Whether the caller of `new` can make the object, which every constructor on the way then fills. */
  #takesThis(f: any, isBase = false): boolean {
    const fn = typeof f === "function" && this.codeOf(f).code?.fn;
    if (!fn || !isConstructor(fn) || usesTarget(fn) || hasDirective(fn, "use call")) return false;
    if (hasDirective(fn, "use factory")) return !isBase;
    if (Object(f.prototype) !== f.prototype || (isBase && returnsValue(fn.node))) return false;
    const isFixed = fn.prelude || !this.classOf(f).dynamic;
    if (!fn.classNode?.superClass) return isFixed || !!fn.classNode;
    return isFixed && !implicitVar(fn, "this")!.early && this.#takesThis(Object.getPrototypeOf(f), true);
  }

  // Instructions

  protected override convertObjects() {
    return undefined;
  }
  protected override findsAccessor() {
    return false;
  }
  protected override isUnchanged() {
    return false;
  }
  protected override noteMixing() {}
  protected override isOrdinary(f: any) {
    if (typeof f !== "function" || !this.classOf(f).dynamic) return typeof f === "function" && super.isOrdinary(f);
    if (!f.prototype || this.current.fn.prelude) return !!f.prototype;
    if (!this.#isBuiltin(f) || this.snapshot.stubs.has(f)) return false;
    const [method]: any[] = this.lookupInBuiltin(f, Symbol.hasInstance);
    return method?.value === this.snapshot.realm.Function.prototype[Symbol.hasInstance];
  }
  override instancePart(t: Type, constructor: Type, holds: boolean) {
    if (!isDynamic(t)) return super.instancePart(t, constructor, holds);
    return holds ? T.kindPart(t, "%object", true) : t;
  }
  /** The classes that can have the internal slots of a built-in constructor. */
  brandedPart(t: Type, constructor: any) {
    const isTyped = constructor.prototype instanceof this.snapshot.prelude("TypedArray");
    return filter(t, 0, c => (isTyped ? c.kind === "typed" : c === this.dynamic.object));
  }
  protected override narrow(t: Type, x: any) {
    // The runtime has answered, and may have asked a hook.
    if (x.test === "instanceof" && isDynamic(t) && !this.current.fn.prelude) return t;
    const isBrand = x.test === "instanceof" && x.holds && this.current.fn.prelude && isDynamic(t) && x.other.type.only;
    return isBrand ? this.brandedPart(t, x.other.type.only) : super.narrow(t, x);
  }

  protected override transfer(i: Instr): Type {
    if (!this.current.fn.prelude) {
      this.#noteChanges(i);
      this.#noteOddity(i);
      for (const { type } of i.args)
        if (!isDynamic(type) && type.cls.some(c => c.indexed) && this.read(this.#oddArrays) !== NEVER)
          this.#escape(type, "what arrays inherit may change");
    }
    for (let changed = false; ; changed = true) {
      let isStale = false;
      for (const v of i.args) isStale = this.#normalize(v) || isStale;
      if (isStale) this.queue.add(this.current);
      else if (changed && !i.cls?.replacement && (!i.error || i.op === "unsupported")) return i.type;
      const reason = i.error;
      const isGeneral = !!(reason || i.dynamic || i.cls?.replacement || i.cls?.dynamic) || this.#needsRuntime(i);
      i.arms = [];
      i.error = undefined;
      const type = (isGeneral && this.#general(i, reason)) || this.#precise(i);
      if (i.error && isGeneral && i.op !== "unsupported") throw new Error(`no dynamic form of ${i.op}: ${i.error}`);
      // A field that nothing reads may be there to keep the target of a weak reference.
      if (this.#keepsFields && !this.current.fn.prelude && !i.dynamic)
        for (const f of i.op === "object" ? i.cls!.fields.values() : i.arms.flatMap(arm => arm.field ?? []))
          this.readField(f);
      // A built-in that is called right away needs no entry.
      if (i.op === "get" && (i.dynamic || i.node.type !== "CallExpression")) this.spell(keyOf(i.args[1]));
      i.type = this.normal(join(i.type, this.normal(type)));
    }
  }
  #needsRuntime(i: Instr): boolean {
    const [a, b, c] = [i.args[0]?.type, i.args[1]?.type, i.args[2]?.type];
    const isUsers = !this.current.fn.prelude;
    switch (i.op) {
      case "get":
      case "set":
      case "has": {
        const key = keyOf(i.args[1]);
        const isElement = T.within(b, T.NUMBER) && !(a.bits & (T.NUMBER | T.BOOL)) && a.cls.every(c => c.indexed);
        if (!isDynamic(a)) {
          if (i.op !== "get" && (a.bits & ~T.NULLISH || !a.cls.every(canEscape))) return true;
          if (i.op === "set" && isUsers && !i.x && key !== undefined && this.#mayBeIntercepted(key)) return true;
          if (key !== undefined)
            return a.cls.some(c => c.isArguments || (c.kind === "function" && !c.singleton && i.op === "has"));
          return !isElement && !(T.within(b, T.ATOM) && b.atoms?.length! <= 4 && !b.atoms!.some(isIndex));
        }
        const isTyped = a.cls.every(c => c.kind === "typed");
        if (i.op !== "get")
          return !(i.op === "set" && isTyped && isElement && a.cls.length <= 2 && !T.hasRef(c) && !(a.bits & T.STRING));
        if (key === "length" && a.cls.every(c => c.indexed)) return isUsers && i.x !== DENSE && this.#mayBeIrregular(a);
        if (isTyped)
          return (
            !["size", "format", "kindOfArray"].some(name => key === HIDDEN + name) && !(isElement && a.cls.length <= 2)
          );
        return key === undefined || isHidden(key) || isIndex(key) || !this.#isBuiltin(a.only);
      }
      case "call": {
        const read = base(i.args[0]);
        return (
          !i.x.target && !i.x.known && isDynamic(a) && a.only === undefined && (read.op !== "get" || !!read.dynamic)
        );
      }
      case "new":
        return i.x.hasTarget || !parts(T.kindPart(a, "function", true)).every(t => this.#takesThis(t.only));
      case "prototypeOf":
      case "instanceof":
        return isDynamic(a) || (isUsers && !!(b?.bits & T.NULLISH));
      case "closure":
        if (i.x.code.fn.classNode) return true;
        return (
          isUsers &&
          (this.isCoarse || i.x.code.fn.node.async || i.x.code.fn.node.generator) &&
          (!!i.x.code.resume || i.x.code.fn.node.generator || !isOnlyCalled(i.x.code.fn))
        );
      case "object":
      case "array":
        return (isUsers && this.isCoarse) || (i.op === "array" && !!i.x);
      case "delete":
        return true;
      case "native":
        return i.x in DYNAMIC_NATIVES;
    }
    return OPERATORS.has(i.op) && (a.cls.length > 0 || b?.cls.length > 0);
  }
  #precise(i: Instr): Type {
    const a = i.args[0]?.type;
    switch (i.op) {
      case "entry":
      case "setTarget":
        return UNDEFINED;
      case "target":
      case "argument":
        if (i.x === CALLEE) return instanceOf(this.dynamic.function);
        return i.op === "target" || i.x === TARGET ? join(T.kindPart(this.any, "function", true), UNDEFINED) : this.any;
      case "argumentCount":
        return T.LENGTH;
      case "argumentList":
        return instanceOf(this.dynamic.array);
      case "isDynamic":
        return T.bool(isDynamic(a), !isDynamic(a));
      case "state":
        return T.int(0, isDynamic(a) ? 127 : 0);
      case "isRegular":
        return T.bool(true, this.#mayBeIrregular(a));
      case "any":
        return (this.#escape(a, "it is given to a general built-in"), this.any);
      case "catch":
        return this.any;
      case "throw":
        return (this.#escape(a, "it is thrown"), NEVER);
      case "typed":
        return instanceOf((i.cls = this.typedClass(a.only)));
    }
    return super.transfer(i);
  }
  /** The prelude's function for an operator whose operands may be anything. */
  operator(i: Instr): Function {
    if (i.op === "leq") return this.snapshot.prelude("looseEquals");
    const unary = i.node?.type === "UpdateExpression" || (i.op === "binary" && i.node?.type === "UnaryExpression");
    return this.snapshot.prelude("generalOperator")(i.x ?? i.op, unary);
  }
  #general(i: Instr, reason = `a dynamic ${i.op === "native" ? i.x.slice("dyn_".length) : i.op}`): Type | undefined {
    const { any, dynamic } = this;
    const [a, b, c] = i.args.map(v => v.type);
    const escapeAll = (result: Type, how: Instr["dynamic"] = "runs") => {
      for (const v of i.args) this.#escape(v.type, reason);
      return ((i.dynamic = how), result);
    };
    switch (i.op) {
      case "get":
      case "set":
      case "has":
      case "delete": {
        const key = keyOf(i.args[1]);
        if (i.op === "get" && key === "length" && !(a.bits & (T.NUMBER | T.BOOL)) && a.cls.length)
          if (a.cls.every(c => c === dynamic.array) && i.dynamic !== "runs") return escapeAll(T.ARRAY_LENGTH, "pure");
        if (!isInternal(key)) return escapeAll(i.op === "get" ? any : i.op === "has" ? BOOLEAN : UNDEFINED);
        this.#escape(a, reason);
        i.dynamic = i.op === "set" ? "runs" : "pure";
        if (i.op === "set") return (this.write(this.internal(key!), c), UNDEFINED);
        return i.op === "has" ? BOOLEAN : join(this.read(this.internal(key!)), UNDEFINED);
      }
      case "call":
        if (base(i.args[0]).op === "get") this.spell(keyOf(base(i.args[0]).args[1]));
        return escapeAll(any);
      case "new":
        // A new CString of bun:ffi is a string.
        return escapeAll(join(T.kindPart(any, "%object", true), make(T.STR)));
      case "instanceof":
        if (!this.current.fn.prelude || !b.only?.prototype) return escapeAll(BOOLEAN);
        i.dynamic = "pure";
        return T.bool(this.brandedPart(a, b.only).cls.length, true);
      case "object":
      case "array":
        if (i.op === "array") this.expose(i.x);
        return escapeAll(instanceOf((i.cls = dynamic[i.op === "array" && i.x ? "arguments" : i.op])), "pure");
      case "closure": {
        const { fn } = i.x.code;
        const constructs = isConstructor(fn) && !isNamedMethod(fn);
        this.codes.set(i, this.#enterable(this.#closureClass(i.x.code), constructs));
        i.x.keys.forEach((key: Key, n: number) => this.write(this.field(dynamic.function, key), i.args[n].type));
        i.dynamic = "pure";
        return instanceOf((i.cls = dynamic.function));
      }
      case "prototypeOf":
        Object.assign(i, { op: "native", x: "dyn_prototype" });
      case "native": {
        const { result, runs } = DYNAMIC_NATIVES[i.x];
        return escapeAll(result(this, i), runs ? "runs" : "pure");
      }
    }
    if (!OPERATORS.has(i.op)) return;
    this.expose(this.operator(i));
    if (i.op !== "binary" && i.op !== "tonumber") return escapeAll(i.op === "tostring" ? STRING : BOOLEAN);
    const isUnary = i.node?.type === "UpdateExpression" || (i.op === "binary" && i.node?.type === "UnaryExpression");
    const big = isUnary || (a.cls.length && b?.cls.length) ? this.#bigints : NEVER;
    if (i.x !== "+") return escapeAll(join(i.x ? T.arithmetic(i.x, a, b) : DOUBLE, big));
    if (T.within(a, T.STRING) || T.within(b, T.STRING)) return escapeAll(STRING);
    const isNumeric = [a, b].every(t => !(t.bits & T.STRING) && t.cls.every(c => c.kind === "bigint"));
    return escapeAll(join(isNumeric ? DOUBLE : join(DOUBLE, STRING), big));
  }
}
