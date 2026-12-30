// The dynamic objects of the build, and the tables of static_tier/dynamic.h.

import { isOfSymbol } from "../constants";
import { hashOf, Image, type SavedImage } from "../image";
import { isIndex, type Class, type Instance } from "../infer";
import { evaluates } from "../library";
import { hasDirective } from "../lower";
import type { Area, Areas } from "../parts/areas";
import { flagsOf, type Plan } from "../plan";
import { HIDDEN, prefixOfName, PRIVATE } from "../scope";
import { isHidden, type Key } from "../snapshot";
import type { OpenInference } from "./infer";
import { isMethod } from "./lower";

// As in dynamic.h.
export const [FIXED_LENGTH, READ_ONLY, PERMANENT, IRREGULAR, CLOSED, EXOTIC, BUILTIN, UNIQUE] = [
  1, 2, 4, 8, 16, 32, 64, 128,
];
const [ODD, GUARDED] = [1 << 12, 1 << 14];
/** Offsets in a `FunctionInfo` or a `PartInfo`, and in a `FunctionKind`. */
export const INFO = { direct: 0, captures: 4, kind: 12, name: 16 };
export const KIND = { shape: 0, proto: 4, slots: 8, entry: 12, constructs: 16 };
/** Where an inferred function has those, from its `FunctionInfo` on. */
export const [OWN_KIND, OWN_SLOTS] = [16, 36];
export const TAG = { hidden: 10, cell: 11, object: 16, function: 18, array: 20, arguments: 21, bytes: 32 };
export const [UNLISTED, ACCESSOR, LAZY, MAX_SHARED_KEYS, IMMORTAL] = [1, 8, 32, 96, 0x80000000];

/** As in dynamic.h. */
export const nameOfKey = (key: Key) => (typeof key === "string" && key && !isOfSymbol(key) ? hashOf(key) : 0);
export function nameAfter(name: number, [key, flags]: [Key, number]) {
  name = Math.imul(name + nameOfKey(key) + (flags << 16), 0x9e3779b1) + 1;
  return (name ^ (name >>> 15)) >>> 0;
}

/** An accessor has its getter as the value. */
export type Member = [key: Key, attributes: number, value: any, setter?: unknown];
export const memberOf = (key: Key, d: PropertyDescriptor): Member =>
  "value" in d
    ? [key, isHidden(key) ? 0 : flagsOf(d), d.value]
    : [key, (flagsOf(d) & ~READ_ONLY) | ACCESSOR, d.get, d.set];
export const bodyOffset = (c: Class) => (c.indexed ? 16 : 4);

/** Which word of a shape has its properties. */
export const LIST_OF_SHAPE = 3;
export type SavedShapes = SavedImage & {
  shapes: Map<string, number>;
  hidden: Map<Key, number>;
  named: Map<number, string>;
};
export class ShapedImage extends Image {
  #shapes = new Map<string, number>();
  #hidden = new Map<Key, number>();
  #named = new Map<number, string>();
  /** Has the addresses of the system library's, by their keys. */
  symbols?: Map<string, number>;
  areas?: Areas;

  constructor(from: Plan | SavedShapes) {
    super(from);
    if ("bytes" in from) [this.#shapes, this.#hidden, this.#named] = [from.shapes, from.hidden, from.named];
  }
  override save(): SavedShapes {
    return { ...super.save(), shapes: this.#shapes, hidden: this.#hidden, named: this.#named };
  }
  /** As `array`, for what a run may change. */
  protected arrayIn(area: Area, words: number[]) {
    const at = this.areas?.reserve(area, 4 * words.length) ?? this.reserve(4 * words.length);
    return (words.forEach((word, n) => this.words(at + 4 * n, word)), at);
  }
  /** No string is the key of an internal slot or a private name. */
  dynamicKey(key: Key): number {
    if (isOfSymbol(key)) return this.symbols!.get(key as string)!;
    if (!isHidden(key)) return this.key(key);
    if (!this.#hidden.has(key))
      this.#hidden.set(
        key,
        this.numbers([
          IMMORTAL | TAG.hidden,
          (key as string).startsWith(PRIVATE) ? 1 + +/\d_ [a-z]/.test(key as string) : 0,
          +BRAND_SLOTS.includes(key as string),
          nameOfKey(key) << 3,
        ]),
      );
    return this.#hidden.get(key)!;
  }
  /** One that only literals have says more about its objects. See structs.h. */
  shape(properties: [Key, number][], flags = 0, isOfLiteral = false): number {
    const words = properties.flatMap(([key, flags]) => [this.dynamicKey(key), flags]);
    if (properties.length > MAX_SHARED_KEYS || words.some((word, n) => !(n & 1) && word & 1)) flags |= UNIQUE;
    const { length } = properties;
    const make = (name = 0) => {
      const list = this.array(length ? words : [0, 0]);
      // What "summary_of" of structs.h would otherwise write to this page.
      const isPlain =
        isOfLiteral && !flags && properties.every(([key]) => !isHidden(key) && !/^\d/.test(key as string));
      const summary = isPlain ? properties.reduce((all, [, flags]) => all | flags, UNIQUE) : 0;
      const all = [flags, length, length, list, 0, 0, summary, +(isOfLiteral && !flags && !!length) << 16, name];
      return flags & UNIQUE ? this.arrayIn("members", all) : this.addShape(all);
    };
    if (flags & UNIQUE) return make();
    return this.#shapes.getOrInsertComputed(`${[flags, ...words]}`, text => {
      // Adding the same keys one by one leads to another shape, and to another name.
      const name = properties.reduce(nameAfter, 1 + length + (flags << 8));
      return (this.#named.set(name, text), make(name));
    });
  }
  shapeNamed(name: number) {
    const text = this.#named.get(name);
    if (!text) return;
    const [flags, ...words] = text.split(",").map(Number);
    const at = this.#shapes.get(text)!;
    return { at, flags, words, isOfLiteral: !!this.shapeAt(at)[7] };
  }
  values(values: unknown[], at = this.reserve(8 * values.length)): number {
    values.forEach((value, n) => this.write(at + 8 * n, "V", value));
    return at;
  }
  writeBody(at: number, { flags, proto, members }: { flags: number; proto: unknown; members: Member[] }) {
    const values = members.map(([key, attributes, value]) =>
      key === PATH || attributes & ACCESSOR ? undefined : value,
    );
    // Most setters are of members that the first use replaces. See `suppliedLater`.
    const areas = members.some(([, , , setter]) => setter) ? this.areas : undefined;
    const slots = this.values(values, areas?.reserve("members", 8 * values.length) ?? this.piece(8 * values.length));
    members.forEach(([key, attributes, value, setter], n) => {
      if (key === PATH) this.writeLast(slots + 8 * n, value);
      if (!(attributes & ACCESSOR)) return;
      const pair = [IMMORTAL | TAG.array, 2, this.values([value, setter]), 2 << 2, this.shape([]), 0, 0, 0];
      this.words(slots + 8 * n, this.holdsNumbers(this.array(pair), 4));
    });
    const shape = this.shape(
      members.map(([key, attributes]) => [key, attributes]),
      flags,
    );
    this.words(at, shape, proto ? this.address(proto) : 0, slots, members.length << 1);
  }
}

/** The two halves of the bridge know a built-in by its position here. */
export function numberBuiltins({ snapshot, objects }: OpenInference) {
  const builtins: unknown[] = snapshot.prelude("BUILTINS");
  builtins.length = 0;
  for (const o of objects.keys()) if (snapshot.paths.has(o)) builtins[builtins.length] = o;
  return builtins;
}

/** An heir does not find them, so it does not pass for an instance. */
const BRAND_SLOTS = ["time", "href", "query", "pairs", "signal", "comparer"].map(name => HIDDEN + name);
/** The slot that tells the engine which built-in this is. */
const PATH = HIDDEN + "path";
export const POSITION = HIDDEN + "position";

export class OpenImage extends ShapedImage {
  inference: OpenInference;
  /** The descriptions, which get the addresses of their entries once there is machine code. */
  fixups: [number, Instance][] = [];
  /** Where a cache finds the value of a missing property. */
  undefined = this.reserve(8);
  areaOfSites: Area = "other sites";
  #infos = new Map<Class, number>();
  #positions: Map<unknown, number>;
  #guarded: Set<unknown>;

  constructor(plan: Plan) {
    super(plan);
    const { snapshot } = (this.inference = plan.inference as OpenInference);
    this.#positions = new Map(Array.from(numberBuiltins(this.inference), (o, n) => [o, n]));
    this.#guarded = new Set(snapshot.prelude("GUARDS").keys());
    for (const o of this.inference.dynamic.array.statics)
      if (!this.#isOdd(o)) for (let p = o; (p = snapshot.prototypeOf(p));) this.#guarded.add(p);
    // The first call of Symbol.for looks at each of them.
    for (const [o, c] of this.inference.objects) {
      if (c.kind !== "symbol") continue;
      this.address(o);
      // Keys that are less than 16 bytes apart would push each other out of their first memo. See `first_memo` in dynamic.h.
      this.reserve(16 - plan.layout(c).size);
    }
  }
  /** As `put_element` and `dyn_set_prototype` would have found. */
  #isOdd(list: object) {
    const { snapshot, objects } = this.inference;
    if (snapshot.paths.has(list)) return false;
    if (["constructor", Symbol.iterator].some(key => snapshot.properties(list).has(key))) return true;
    if (!Array.isArray(list)) return snapshot.prototypeOf(list) !== objects.get(list)!.proto;
    for (let o: any = list; (o = snapshot.prototypeOf(o)) && !this.#guarded.has(o);)
      if (objects.get(o)?.indexed || o === snapshot.prelude("REMOTE") || snapshot.properties(o).keys().some(isIndex))
        return true;
    return false;
  }

  /** Unlike a method, a class or an object gets a shape of its own once a cache watches it. */
  protected override reserveApart(o: object, { kind }: Class, size: number) {
    if (
      this.areas &&
      (kind === "function" ? this.inference.snapshot.properties(o).has("prototype") : /^(object|array)$/.test(kind))
    )
      return this.areas.reserve("bodies", size);
  }

  /** A `Site`, followed by the message for a nullish object. */
  site(key: Key, message: number, count = 1): number {
    return this.arrayIn(
      this.areaOfSites,
      Array(count)
        .fill([-1, 0, 0, 0, this.dynamicKey(key), 0, message, message / 2 ** 32])
        .flat(),
    );
  }
  /** A `FunctionInfo`, followed by its kind and the slots that a closure starts with. */
  info(c: Class, captures: number): number {
    if (this.#infos.has(c)) return this.#infos.get(c)!;
    const { snapshot, constructors, entries } = this.inference;
    const { fn } = c.code!;
    const { params = [], async, generator, parent } = fn.node;
    const isMember = !fn.classNode && isMethod(fn.node);

    const length = params.slice(0, params.findIndex((p: any) => /^(Assignment|Rest)/.test(p.type)) >>> 0).length;
    const keys: [Key, number][] = [
      ["length", UNLISTED | READ_ONLY],
      ["name", UNLISTED | READ_ONLY],
    ];
    if ((!fn.prelude || hasDirective(fn, "use prototype")) && !fn.classNode && (generator || constructors.has(c)))
      keys.push(["prototype", UNLISTED | PERMANENT | LAZY]);
    const proto = snapshot.prelude("FUNCTION_PROTOTYPES")[+!!async + 2 * +!!generator];
    const { start, end } = fn.prelude ? { start: 0, end: 0 } : (fn.classNode ?? (isMember ? parent : fn.node));
    const from = start + (isMember && parent.static && !fn.prelude ? "static ".length : 0);
    const body = [this.shape(keys), this.address(proto)];
    const at = this.array([from]) + 4;
    this.array([0, captures, end, at + OWN_KIND, ...body, at + OWN_SLOTS, 0, +constructors.has(c)]);
    if (!c.singleton)
      this.values([
        length,
        fn.prelude ? "" : prefixOfName(fn.classNode ?? fn.node) + fn.name,
        generator ? proto.prototype : snapshot.realm.Object.prototype,
      ]);
    this.fixups.push([at, entries.get(c)!]);
    this.#infos.set(c, at);
    return at;
  }
  /** The runtime makes BigInts and symbols, in new_bigint and take_symbol. Of all that it makes, only their layouts are inferred. */
  #checkLayouts() {
    for (const c of this.inference.any.cls) {
      const { size } = this.plan.layout(c);
      if (!c.dynamic && !(c.kind === "bigint" ? size === 8 : c.kind === "symbol" && size <= 16))
        throw new Error(`the runtime does not expect a ${c.kind} of ${size} bytes`);
    }
  }
  realm(throwing: number, thrown: number): number {
    this.#checkLayouts();
    const { snapshot } = this.inference;
    const address = (o: unknown) => this.address(o);
    // Only a name of the image can be cached, and evaluated code is mostly put together from the program's strings.
    if (!snapshot.parts && evaluates(snapshot.text)) snapshot.words.forEach(address);
    return this.array([
      throwing,
      thrown,
      this.reserve(8 * 256),
      this.shape([]),
      this.undefined,
      ...Array.from(snapshot.prelude("REALM"), address).slice(0, 8),
      ...["length", "prototype", "constructor", Symbol.hasInstance, "get"].map(address),
      address(Symbol.iterator),
      this.dynamicKey(HIDDEN + "far"),
      this.dynamicKey(HIDDEN + "boundTarget"),
      address("stack"),
      ...["keys", "oldest", "values"].map(name => (snapshot.parts ? 0 : this.dynamicKey(HIDDEN + name))),
      snapshot.parts ? 0 : this.shape(snapshot.keysOf(snapshot.prelude("ENTRY_STEPS")).map(key => [key, 0])),
      this.array([
        ...[...snapshot.prelude("GUARDS")].flatMap(([o, keys]) =>
          this.inference.objects.has(o) ? [...keys].flatMap(key => [address(o), address(key)]) : [],
        ),
        0,
      ]),
      ...Array.from(snapshot.prelude("HOOKS"), address),
    ]);
  }

  /** Most built-ins only stand for those of the engine. */
  protected override isSeldomRead(o: object) {
    return this.inference.snapshot.stubs.has(o);
  }
  protected override writeProperties(at: number, c: Class, o: any) {
    if (!c.dynamic) return super.writeProperties(at, c, o);
    this.writeBody(at + bodyOffset(c), this.bodyOf(c, o));
    if (c.kind === "function") this.words(at + 20, this.info(this.inference.codes.get(o)!, 0));
  }
  bodyOf(c: Class, o: any) {
    const { snapshot, folded } = this.inference;
    const properties = [...snapshot.properties(o)];
    let flags = o === snapshot.prelude("REMOTE") ? EXOTIC : 0;
    if (this.#guarded.has(o)) flags |= GUARDED | UNIQUE;
    if (c.indexed && this.#isOdd(o)) flags |= IRREGULAR | ODD;
    if (!Object.isExtensible(o))
      flags |=
        CLOSED | (Object.isFrozen(o) ? FIXED_LENGTH | READ_ONLY | PERMANENT : Object.isSealed(o) ? PERMANENT : 0);
    if (snapshot.isOfHost(o)) flags |= BUILTIN;
    if (snapshot.paths.has(o)) {
      flags |= BUILTIN;
      properties.push([POSITION, { value: this.#positions.get(o) }]);
      properties.push([
        HIDDEN + "folded",
        {
          value: ["", ...[...(folded.get(o) ?? [])].filter(key => !this.inference.mayChange(o, key)), ""]
            .map(String)
            .join("\n"),
        },
      ]);
    }
    return { flags, proto: snapshot.prototypeOf(o), members: properties.map(([key, d]) => memberOf(key, d)) };
  }
}
