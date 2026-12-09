// Objects as JavaScript has them, for programs without types
import { remove } from "./dynamic.ts";

declare function $atoms(): string;
declare function $atomOf(name): i32;
declare function $is<T>(x: unknown): boolean;
/** `shape.table[atom & 15]` */
declare function $quick(shape, atom): i32;
declare function $usualSlot(atom): i32;

const NO_INDEX = 4294967295;
const SLOT = 127, HIDDEN = 128, FIXED = 256, STAYS = 512, RUNS = 1024, SPECIAL = 2048, FLAGS = 3968, SHARED = 1073741824, MOST = 64, MOST_SHAPES = 20000;
const enum State {
  Open,
  Closed,
  Sealed,
  Frozen,
}

/** The names that the program spells out have numbers, and so have symbols. The last four bits are the color. */
const names: string[] = $atoms().split("\0");
const atoms = new Map<string, i32>(), specials = new Map<string, i32>(), symbols = new Map<i32, Symbol>();
for (let i = 1; i < names.length; i++) if (names[i] !== "") (names[i].startsWith("@@") ? specials : atoms).set(names[i], i);

function markOf(atom: i32): i32 {
  return names[atom].startsWith("@@") ? SPECIAL : 0;
}

function isPrivate(word: i32): boolean {
  return (word & SPECIAL) !== 0 && names[word >> 12].startsWith("@@#");
}

function specialFor(name: string): i32 {
  const known = specials.get(name);
  if (known !== undefined) return known;
  check(names.length < 262144);
  specials.set(name, names.length);
  names.push(name);
  return names.length - 1;
}

function keyAt(atom: i32): string | Symbol {
  return markOf(atom) === 0 ? names[atom] : symbolOf(atom);
}

function atomOfSymbol(s: Symbol): i32 {
  if (s.$atom === 0) $$named(s, "@@@-" + names.length);
  return s.$atom;
}

export function $$named(s: Symbol, name: string): Symbol {
  s.$atom = specialFor(name);
  symbols.set(s.$atom, s);
  return s;
}

function symbolOf(atom: i32): Symbol {
  const name = names[atom];
  return symbols.get(atom) ?? (name === "@@@inspect" ? Symbol.for("nodejs.util.inspect.custom") : name.startsWith("@@@") ? Symbol.for(name.slice(3).split("_").map(code => String.fromCodePoint(Number.parseInt(code, 36))).join("").slice(4)) : $$named(Symbol.$call("Symbol." + name.slice(2)), name));
}

export function $registered(s: Symbol, key: string): Symbol {
  return $$named(s, key === "nodejs.util.inspect.custom" ? "@@@inspect" : "@@@" + Array.from("for " + key, c => c.codePointAt(0)!.toString(36)).join("_"));
}

export function $$wellKnown(name): Symbol {
  return symbolOf($atomOf(name));
}

export function $nameOfSymbol(s: Symbol): string {
  return names[atomOfSymbol(s)];
}

/** What a member of a class is called that the key finds */
export function $nameOfKey(key: unknown): string {
  if (typeof key === "symbol") return $nameOfSymbol(key);
  const text = $textOf(key);
  return text.startsWith("@@") ? "\0" + text : text;
}

let shapes = 0;

/** A word has the number of a name, flags and a slot. */
class Shape {
  lastKey: i32 = 0;
  last: Shape | null = null;
  private others: Box<Map<i32, Shape>> | null = null;
  /** All have a name and a value, and can be seen and changed. */
  readonly isPlain: boolean;
  q0: i32 = 0;
  q1: i32 = 0;
  q2: i32 = 0;
  q3: i32 = 0;
  q4: i32 = 0;
  q5: i32 = 0;
  q6: i32 = 0;
  q7: i32 = 0;
  q8: i32 = 0;
  q9: i32 = 0;
  q10: i32 = 0;
  q11: i32 = 0;
  q12: i32 = 0;
  q13: i32 = 0;
  q14: i32 = 0;
  q15: i32 = 0;
  /** A place for each color with the first word of that color, then the words in their order */
  readonly table: Tail<Fixed<i32>, 16>;

  constructor(
    readonly before: Shape | null,
    key: i32,
    readonly count: u32,
    size: u32,
  ) {
    this.table = fixed<i32>(size, 0);
    this.isPlain = before === null || (before.isPlain && (key & FLAGS) === 0);
    for (let k = 0; k < count; k++) {
      const word: i32 = k + 1 < count ? before!.word(k) : key | k, color = (word >> 12) & 15;
      this.table[color] = this.table[color] === 0 ? word : this.table[color] | SHARED;
      this.table[16 + k] = word;
    }
    this.q0 = this.table[0];
    this.q1 = this.table[1];
    this.q2 = this.table[2];
    this.q3 = this.table[3];
    this.q4 = this.table[4];
    this.q5 = this.table[5];
    this.q6 = this.table[6];
    this.q7 = this.table[7];
    this.q8 = this.table[8];
    this.q9 = this.table[9];
    this.q10 = this.table[10];
    this.q11 = this.table[11];
    this.q12 = this.table[12];
    this.q13 = this.table[13];
    this.q14 = this.table[14];
    this.q15 = this.table[15];
  }

  word(slot: u32): i32 {
    "use inline";
    return this.table[16 + slot];
  }

  find(atom: i32): i32 {
    "use inline";
    const word = this.table[atom & 15];
    return (word & SHARED) !== 0 ? this.search(atom) : word >> 12 === atom ? word : 0;
  }

  private search(atom: i32): i32 {
    for (let k = 0; k < this.count; k++) if (this.word(k) >> 12 === atom) return this.word(k);
    return 0;
  }

  with(key: i32): Shape {
    if (this.lastKey === key) return this.last!;
    if (this.last !== null) (this.others ??= new Map<i32, Shape>()).set(this.lastKey, this.last);
    let next = this.others?.get(key);
    if (next === undefined) {
      const count = this.count + 1;
      check(count <= SLOT);
      next = new Shape(this, key, count, 16 + count);
      shapes++;
    }
    this.lastKey = key;
    this.last = next;
    return next;
  }
}

const NOTHING = new Shape(null, 0, 0, 16);

declare function $countOfLiterals(): int;
const literals = fixed<Shape | null>($countOfLiterals(), null);

function atomsIn(keys: string): i32[] {
  return keys === "" ? [] : keys.split("\0").map((key): i32 => (key.startsWith("@@") ? specialFor(key) : atoms.get(key)!));
}

function shapeOf(site: int, keys: string): Shape {
  "use noinline";
  let shape = NOTHING;
  for (const atom of atomsIn(keys)) shape = shape.with((atom << 12) | markOf(atom));
  literals[site] = shape;
  return shape;
}

class Accessor {
  constructor(
    readonly get: unknown,
    readonly set: unknown,
  ) {}
}

/** What a module exports. It passes for a value. */
class Live extends Accessor {}

/** How the console shows a method that the library has not handed out */
function lacking(key: string | Symbol): unknown {
  const name = typeof key === "string" ? key : "[" + key.description + "]";
  check(!" length size description flags source global ignoreCase multiline sticky unicode unicodeSets dotAll hasIndices buffer byteLength byteOffset resizable maxByteLength detached [Symbol.unscopables] toGMTString trimLeft trimRight ".includes(" " + name + " "));
  return $verbatim("[Function: " + name + "]");
}

/** In JavaScript it is a value. */
class Unlike extends Accessor {}

/** In JavaScript the library goes by what is put in its place. */
class Pinned extends Unlike {}

let blurred: $Record<unknown> | null = null, lacked: boolean[] | null = null, lacks: i32 = 0, unlisted: i32 = 0, unordered: i32 = 0;

/** In a map, in place of a value that has flags */
class Odd {
  constructor(
    public value: unknown,
    readonly flags: i32,
  ) {}
}

class Extra {
  readonly more: unknown[] = [];
  readonly named = new Map<string, unknown>();
  readonly numbered = new Map<u32, unknown>();
  /** What has a name is in `named`. */
  isByName = false;
  hasOdd = false;
  holdsTexts = false;
  isSpace = false;
  /** It stands for a prototype of the library. */
  isOpaque = false;
  /** The proxy that it stands for, which makes it opaque */
  through: unknown = undefined;
  /** What gets its properties: see `standardKind` */
  guards = "";
  /** Only what is listed for this may be missing. */
  lacks = "";
  /** How the paths begin by which the program gets past it at what it holds, or the members of an enum between spaces */
  path: string | null = null;
}

declare function $catches(): boolean;

function got(accessor: unknown, self: unknown): unknown {
  const f = (accessor as Accessor).get;
  if (f === undefined || !$catches()) return f === undefined ? f : $call0(f, self);
  $deeper();
  const value = $call0(f, self);
  $back();
  return value;
}

function run(accessor: unknown, self: unknown, value: unknown): void {
  const f = (accessor as Accessor).set;
  if (f === undefined) $isReadonly();
  $laxity();
  $call1(f, self, value);
}

function valueIn(entry: unknown, self: unknown): unknown {
  return !(entry instanceof Odd) ? entry : (entry.flags & RUNS) !== 0 ? got(entry.value, self) : entry.value;
}

function indexIn(key: string): u32 {
  "use inline";
  return key.length > 0 && (key.charCodeAt(0) ^ 48) < 10 ? digitsIn(key) : NO_INDEX;
}

function digitsIn(key: string): u32 {
  if (key.length > 10 || (key.length > 1 && key.charCodeAt(0) === 48)) return NO_INDEX;
  let n = 0;
  for (let i = 0; i < key.length; i++) {
    const digit = key.charCodeAt(i) ^ 48;
    if (digit > 9) return NO_INDEX;
    n = n * 10 + digit;
  }
  return n < NO_INDEX ? n : NO_INDEX;
}

function indexOf<K>(key: K): u32 {
  "use inline";
  if (typeof key === "number") return key >>> 0 === key ? key >>> 0 : NO_INDEX;
  return indexIn($textOf(key));
}

/** `ToPropertyKey` */
export function $keyOf(key: unknown): string | number | Symbol {
  "use inline";
  return typeof key === "string" || typeof key === "number" || typeof key === "symbol" ? key : keyFrom(key);
}

function keyFrom(x: unknown): string | Symbol {
  const it = x instanceof $Record ? $primitiveFor(x, "string") : x;
  return typeof it === "symbol" ? it : $textOf(it);
}

class Keys implements Value {
  private at: int = -1;
  constructor(
    private readonly of: $Record<unknown>,
    private readonly all: string[],
  ) {}

  $next(): boolean {
    while (++this.at < this.all.length) if (this.of.$has(this.all[this.at])) return true;
    return false;
  }

  $cur(): string {
    return this.all[this.at];
  }
}

let root: $Record<unknown> | null = null;
/** For other realms: the globals, and what the twins stand for */
const atFirst = new Map<string, unknown>(), twinned = new Map<$Record<unknown>, $Shared<$Record<unknown>>>();
let mayHaveWays = false, isRootChanged = false;
const ORIGINAL = " toString toLocaleString valueOf hasOwnProperty propertyIsEnumerable isPrototypeOf __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__ __proto__ constructor ";
const origins = new $Ties<int>();
let originsKnown = 0;

export class $Record<V> {
  private $shape: Shape = NOTHING;
  $parent: $Record<unknown> | null = root;
  private $extra: Extra | null = null;
  private $state: State = State.Open;
  private readonly $slots: Tail<Fixed<unknown>>;

  /** The compiler gives it if nobody else does. */
  constructor(room: u32) {
    "use inline";
    this.$slots = fixed<unknown>(room, undefined);
  }

  get $isBare(): boolean {
    return this.$parent === null;
  }

  set $isBare(is: boolean) {
    this.$parent = is ? null : root;
  }

  get $isFrozen(): boolean {
    return this.$state === State.Frozen || (this.$state !== State.Open && this.$allKeys().every(key => (this.$flagsOf(key) & STAYS) !== 0 && (this.$flagsOf(key) & (FIXED | RUNS)) !== 0 && !(this.$rawOf(key) instanceof Live)));
  }

  get $isSealed(): boolean {
    return this.$state >= State.Sealed || (this.$state !== State.Open && this.$allKeys().every(key => (this.$flagsOf(key) & STAYS) !== 0));
  }

  get $level(): i32 {
    return this.$state as i32;
  }

  get $isOpen(): boolean {
    return this.$state === State.Open;
  }

  get $isArguments(): boolean {
    return !this.$shape.isPlain && goesThrough !== undefined && this.$hasOwnAt(specialFor("@@#arguments"));
  }

  /** What `Object(x)` has been made for */
  get $inside(): unknown {
    return hasWrappers && !this.$shape.isPlain ? this.$ownAt(specialFor("@@#primitive")) : undefined;
  }

  $lend<K>(key: K, value: unknown): void {
    const extra = this.$extra!, kind = extra.guards;
    if (this.$hasOwn(key)) return;
    extra.guards = "";
    this.$fix(key, value, value instanceof Accessor ? HIDDEN | RUNS : HIDDEN | FIXED);
    extra.guards = kind;
  }

  $standAt(path: string): void {
    const extra = (this.$extra ??= new Extra());
    extra.path = path;
    extra.hasOdd = true;
  }

  get $standsInLibrary(): boolean {
    return this.$extra?.path?.endsWith(".") === true;
  }

  private $isBypassed<K>(key: K): boolean {
    const path = this.$extra?.path;
    return path != null && typeof key === "string" && (path.startsWith(" ") ? path.includes(" " + key + " ") : path === "TypedArray." ? key === "from" || key === "of" : $bypassed().includes(" " + path + key + " "));
  }

  /** Bun writes its value where it is read. */
  $enumerate(key: string, value: unknown): void {
    const all = this.$extra?.path ?? " ";
    this.$fix(key, value, FIXED);
    this.$standAt(all + key + " ");
  }

  /** What the library has there */
  $furnish(key: string, value: unknown, flags: i32): void {
    const extra = this.$extra!, path = extra.path, isMarked = (flags & RUNS) === 0 && this.$isBypassed(key);
    const stays = (flags & RUNS) === 0 && typeof value !== "function" && (path === "" ? key === "undefined" || key === "NaN" || key === "Infinity" : path === "Math." || path === "Number." || path === "Symbol." || key === "BYTES_PER_ELEMENT");
    if ($mentions("%$$standsFor") && path === "") atFirst.set(key, value);
    extra.path = null;
    this.$fix(key, value, flags | (stays ? FIXED | STAYS : isMarked ? FIXED : 0));
    extra.path = path;
  }

  get $count(): u32 {
    return this.$shape.count;
  }

  $makeBare(): void {
    this.$parent = null;
  }

  $makeOpaque(): void {
    (this.$extra ??= new Extra()).isOpaque = true;
  }

  $standFor(proxy: unknown): void {
    this.$makeOpaque();
    this.$extra!.through = proxy;
  }

  get $through(): unknown {
    return this.$extra?.through;
  }

  /** The library may have what it lacks. */
  private $mustBeKnown(name: string): void {
    const kind = this.$extra!.lacks, above = this.$parent?.$extra?.lacks ?? "";
    if (" $View $Items $Bytes ".includes(" " + kind.replace(".", "") + " ")) return check(!inOrder(kind).includes(name));
    if (above !== "" && kind !== "Buffer" && !inOrder(kind).includes(name) && isStandard(above, name) && name !== "@@toStringTag") return;
    check(name.startsWith("@@#") || name.startsWith("@@@") || (kind !== "" && !isStandard(kind, name) && (kind.endsWith(".") || !hasOwnWay(kind, name))));
  }

  /** It is not there, and JavaScript has it there. */
  private $lacks(name: string): boolean {
    const all = inOrder(this.$extra!.lacks);
    if (all.length === 0) this.$mustBeKnown(name);
    return all.includes(name);
  }

  get $isUnheardOf(): boolean {
    return this.$extra?.isOpaque === true && this.$extra!.guards !== "" && isStandard(this.$extra!.guards, " ");
  }

  $lacksOnly(kind: string): void {
    this.$makeOpaque();
    this.$extra!.lacks = kind;
  }

  $guard(kind: string): void {
    const extra = (this.$extra ??= new Extra());
    extra.guards = kind;
    extra.hasOdd = true;
  }

  get $guards(): string {
    return this.$extra === null ? "" : this.$extra.guards;
  }

  /** What has `key` of its own, be there prototypes of the library on the way */
  $holderOf<K>(key: K): $Record<unknown> | null {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      if (o.$flagsOf(key) >= 0) return o;
      if ($mentions("Proxy()")) check(o.$through === undefined);
    }
    return null;
  }

  $ownFor<K>(key: K, self: unknown): unknown {
    return (this.$flagsOf(key) & RUNS) === 0 ? this.$rawOf(key) : got(this.$rawOf(key), self);
  }

  private $load(word: i32): unknown {
    "use inline";
    const slot = word & SLOT;
    return slot < this.$slots.length ? this.$slots[slot] : this.$extra!.more[slot - this.$slots.length];
  }

  private $store(word: i32, value: unknown): void {
    const slot = word & SLOT;
    if (slot < this.$slots.length) this.$slots[slot] = value;
    else this.$extra!.more[slot - this.$slots.length] = value;
  }

  private get $isByName(): boolean {
    "use inline";
    return this.$extra !== null && this.$extra.isByName;
  }

  // ── by the number of the name ──

  $read(atom): unknown {
    "use inline";
    const usual = $usualSlot(atom);
    if (usual < 0) return this.$readThere(atom);
    return (($quick(this.$shape, atom) ^ ((atom << 12) | usual)) & ~(SHARED + 4095 - RUNS - SLOT)) === 0 && usual < this.$slots.length ? this.$slots[usual] : this.$readElsewhere(atom);
  }

  private $readElsewhere(atom): unknown {
    "use noinline";
    return this.$readThere(atom);
  }

  private $readThere(atom): unknown {
    "use inline";
    const word = $quick(this.$shape, atom), slot = word & SLOT;
    return ((word ^ (atom << 12)) & ~(SHARED + 4095 - RUNS)) === 0 && slot < this.$slots.length ? this.$slots[slot] : this.$readFor(atom, this);
  }

  $readFor(atom: i32, self: unknown): unknown {
    "use noinline";
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      const word = o.$shape.find(atom);
      if (word !== 0) return (word & RUNS) === 0 ? o.$load(word) : got(o.$load(word), self);
      if ($mentions("plain()")) check(!o.$isLackedAt(atom));
      if (o.$extra === null) continue;
      if (o.$extra.isByName && markOf(atom) === 0) return o.$byName(names[atom], self);
      if (!o.$extra.isOpaque) continue;
      if ($mentions("Proxy()") && o.$through !== undefined && !names[atom].startsWith("@@#")) return $trapsOf(o.$through)!.get(keyAt(atom), self);
      o.$mustBeKnown(names[atom]);
    }
    return undefined;
  }

  /** It is likely to be inherited. */
  $method(atom): unknown {
    "use inline";
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      const word = $quick(o.$shape, atom), slot = word & SLOT;
      if (((word ^ (atom << 12)) & ~(SHARED + 4095 - RUNS)) === 0 && slot < o.$slots.length) return o.$slots[slot];
      if ((word & SHARED) !== 0 || word >> 12 === atom || o.$extra !== null) break;
    }
    return this.$readFor(atom, this);
  }

  /** Of a literal, which has just been made */
  $become(site: int, keys: string): void {
    "use inline";
    this.$shape = literals[site] ?? shapeOf(site, keys);
  }

  $begin(slot: int, value: unknown): void {
    "use inline";
    this.$slots[slot] = value;
  }

  /** It gets the fields of the class, which are `undefined` for now. */
  $extend(by: $Open): void {
    "use inline";
    if (this.$shape === by.from && by.to.count <= this.$slots.length && this.$extra === null && this.$state === State.Open) this.$shape = by.to;
    else this.$extendSlowly(by);
  }

  private $extendSlowly(by: $Open): void {
    "use noinline";
    const from = this.$shape;
    for (let i = 0; i < by.names.length; i++) this.$defineAnew(by.names[i], undefined);
    if (this.$shape.count !== from.count + by.names.length) return;
    by.from = from;
    by.to = this.$shape;
  }

  /** Not what all objects have */
  $methodAt(atom: i32): unknown {
    const found = this.$readFor(atom, this);
    return typeof found === "function" && found !== root!.$ownAt(atom) ? found : undefined;
  }

  $privateAt(atom): unknown {
    "use inline";
    const found = this.$read(atom);
    check(found !== undefined || this.$hasAt(atom));
    return found;
  }

  $bears(atom): boolean {
    "use inline";
    return (($quick(this.$shape, atom) ^ (atom << 12)) & ~(SHARED + 4095)) === 0;
  }

  $ownAt(atom: i32): unknown {
    const word = this.$shape.find(atom);
    if (word !== 0) return (word & RUNS) === 0 ? this.$load(word) : got(this.$load(word), this);
    return this.$isByName && markOf(atom) === 0 ? valueIn(this.$extra!.named.get(names[atom]), this) : undefined;
  }

  $hasOwnAt(atom: i32): boolean {
    return this.$shape.find(atom) !== 0 || (this.$isByName && markOf(atom) === 0 && this.$extra!.named.has(names[atom]));
  }

  $hasAt(atom: i32): boolean {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      if (o.$hasOwnAt(atom) || ($mentions("plain()") && o.$isLackedAt(atom))) return true;
      if (o.$extra?.isOpaque !== true) continue;
      if ($mentions("Proxy()") && o.$through !== undefined && !names[atom].startsWith("@@#")) return $trapsOf(o.$through)!.has(keyAt(atom));
      if (o.$lacks(names[atom])) return true;
    }
    return false;
  }

  $write(atom, value: unknown): void {
    "use inline";
    const usual = $usualSlot(atom);
    if (usual < 0) this.$writeThere(atom, value);
    else if ((($quick(this.$shape, atom) ^ ((atom << 12) | usual)) & ~(SHARED + 4095 - RUNS - FIXED - SLOT)) === 0 && usual < this.$slots.length) this.$slots[usual] = value;
    else this.$writeElsewhere(atom, value);
  }

  private $writeElsewhere(atom, value: unknown): void {
    "use noinline";
    this.$writeThere(atom, value);
  }

  private $writeThere(atom, value: unknown): void {
    "use inline";
    const word = $quick(this.$shape, atom), slot = word & SLOT;
    if (((word ^ (atom << 12)) & ~(SHARED + 4095 - RUNS - FIXED)) === 0 && slot < this.$slots.length) this.$slots[slot] = value;
    else this.$writeFor(atom, value, this);
  }

  $writeFor(atom: i32, value: unknown, self: unknown): void {
    "use noinline";
    const word = this.$shape.find(atom);
    if (word !== 0) {
      if ((word & RUNS) !== 0) return run(this.$load(word), self, value);
      if ((word & FIXED) !== 0) return this.$mayReplace(keyAt(atom)) ? this.$fixAt(atom, value, HIDDEN) : $isReadonly();
      return this.$store(word, value);
    }
    if (this.$isByName && markOf(atom) === 0) return this.$noteWay(atom), this.$putEntry(this.$extra!.named, names[atom], value, self);
    if (!this.$isTakenAbove(markOf(atom) === 0 ? names[atom] : symbolOf(atom), atom, value, self)) this.$append(atom, value, 0);
  }

  /** As a literal or a field does */
  $defineAt(atom: i32, value: unknown): void {
    "use inline";
    const shape = this.$shape;
    if (shape.lastKey === atom << 12 && shape.count < this.$slots.length && this.$extra === null && this.$state === State.Open) {
      this.$slots[shape.count] = value;
      this.$shape = shape.last!;
    } else {
      this.$defineAnew(atom, value);
    }
  }

  private $defineAnew(atom: i32, value: unknown): void {
    "use noinline";
    if (!names[atom].startsWith("@@#")) this.$mustGiveWay(keyAt(atom));
    this.$fixAt(atom, value, 0);
  }

  $mustGiveWay<K>(key: K): void {
    if (this.$flagsOf(key) >= 0 && (this.$flagsOf(key) & STAYS) !== 0) throw new TypeError("Attempting to change configurable attribute of unconfigurable property.");
  }

  private $mustBeOpen<K>(key: K): void {
    if (this.$state !== State.Open) $isRefused("Attempting to define property on object that is not extensible.");
    check(!this.$isBypassed(key));
    if (this.$extra?.isOpaque === true && this.$extra.guards !== "") check(typeof key !== "number" && !$mentions("%mixed"));
    if (this === root && isComplete) check(!$mentions("%mixed") && typeof key === "string" && indexIn(key) === NO_INDEX && key !== "length" && !HEEDED.includes(" " + key + " ") && !UNHEEDED.includes(" " + key + " ")), (isRootChanged = hasSides = true);
    if (this.$extra === null || this.$extra.guards === "") return;
    if (typeof key === "string") mustBeHeeded(this.$extra.guards, key, this.$extra.isOpaque);
    else check(typeof key !== "number" || !this.$extra.isOpaque || this.$extra.guards !== "Array");
  }

  /** What all objects and all functions begin with is marked so, in order that nobody changes it. */
  $isOnlyMarked<K>(key: K): boolean {
    if (this.$isBypassed(key)) return this.$state !== State.Frozen && (this.$flagsOf(key) & (FIXED | STAYS | ~FLAGS)) === FIXED;
    if (this.$guards !== "") return this.$state !== State.Frozen && this.$flagsOf(key) === (HIDDEN | FIXED) && (isLent(this.$rawOf(key)) || (key === "constructor" && isAskedForMaker(this.$guards)));
    return this.$state !== State.Frozen && typeof key === "string" && (this === root ? ORIGINAL.includes(" " + key + " ") : this === functions && (key === "call" || key === "apply" || key === "bind" || key === "toString"));
  }

  private $mayReplace<K>(key: K): boolean {
    if (!isComplete || !this.$isOnlyMarked(key)) return false;
    check(this !== root && this !== functions && this.$extra?.path == null && !$mentions("%mixed"));
    mustBeHeeded(this.$guards, typeof key === "symbol" ? names[atomOfSymbol(key)] : $textOf(key), true);
    return true;
  }

  private $noteWay(atom: i32): void {
    if (!isComplete || (atom !== $atomOf("call") && atom !== $atomOf("apply") && atom !== $atomOf("bind"))) return;
    mayHaveWays = true;
    if ($mentions("%ways")) return;
    for (let o = this.$parent; o !== null; o = o.$parent) check(o !== functions && !($mentions("Proxy()") && o.$through !== undefined));
  }

  private $append(atom: i32, value: unknown, flags: i32): void {
    const key = (atom << 12) | flags | markOf(atom), count = this.$shape.count;
    this.$noteWay(atom);
    if (!isPrivate(key)) this.$mustBeOpen(names[atom]);
    if ((key & SPECIAL) === 0 && (count >= MOST || (shapes >= MOST_SHAPES && this.$shape.lastKey !== key))) return this.$goByName(), this.$fixEntry(this.$extra!.named, names[atom], value, flags);
    this.$shape = this.$shape.with(key);
    if (count < this.$slots.length) this.$slots[count] = value;
    else (this.$extra ??= new Extra()).more.push(value);
  }

  private $fixAt(atom: i32, value: unknown, flags: i32): void {
    "use noinline";
    const word = this.$shape.find(atom);
    if (word === 0) return this.$isByName && markOf(atom) === 0 ? (this.$noteWay(atom), this.$fixEntry(this.$extra!.named, names[atom], value, flags)) : this.$append(atom, value, flags);
    if ((word & FIXED) !== 0 && !isPrivate(word)) this.$mayReplace(keyAt(atom));
    this.$store(word, value);
    if ((word & (FLAGS - SPECIAL)) !== flags) this.$rebuild(other => (other === word ? (word & ~(FLAGS - SPECIAL)) | flags : other));
  }

  /** 0 for what goes */
  private $rebuild(change: (word: i32) => i32): void {
    const old = this.$shape;
    let shape = NOTHING;
    for (let k = 0; k < old.count; k++) {
      const word = change(old.word(k));
      if (word === 0) continue;
      this.$store(shape.count, this.$load(k));
      shape = shape.with(word & ~SLOT);
    }
    for (let k = old.count; k > shape.count; k--) {
      if (k > this.$slots.length) this.$extra!.more.pop();
      else this.$slots[k - 1] = undefined;
    }
    this.$shape = shape;
  }

  private $goByName(): void {
    const extra = (this.$extra ??= new Extra()), shape = this.$shape;
    for (let k = 0; k < shape.count; k++) {
      const word = shape.word(k), flags = word & FLAGS;
      if ((word & SPECIAL) !== 0) continue;
      extra.named.set(names[word >> 12], flags === 0 ? this.$load(word) : new Odd(this.$load(word), flags));
      extra.hasOdd ||= flags !== 0;
    }
    extra.isByName = true;
    this.$rebuild(word => ((word & SPECIAL) === 0 ? 0 : word));
  }

  // ── by other keys ──

  private $byName(name: string, self: unknown): unknown {
    const extra = this.$extra;
    if (extra !== null && extra.isByName) {
      const found = extra.named.get(name);
      if (found !== undefined) return extra.hasOdd ? valueIn(found, self) : found;
      if (extra.isOpaque && !extra.named.has(name)) this.$mustBeKnown(name);
      if ($mentions("plain()")) check(!this.$isLacked(name));
      if (this.$parent === null || (this.$parent === root && name.length < 7 && !isRootChanged) || extra.named.has(name)) return undefined;
      return this.$parent.$byName(name, self);
    }
    const atom = atoms.get(name);
    if (atom !== undefined) return this.$readFor(atom, self);
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      if (o.$isByName) return o.$byName(name, self);
      if ($mentions("plain()")) check(!o.$isLacked(name));
      if (o.$extra?.isOpaque !== true) continue;
      if ($mentions("Proxy()") && o.$through !== undefined) return $trapsOf(o.$through)!.get(name, self);
      o.$mustBeKnown(name);
    }
    return undefined;
  }

  private $byIndex(i: u32, self: unknown): unknown {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      const found = o.$extra?.numbered.get(i);
      if (found !== undefined) return valueIn(found, self);
      if (o.$parent !== root && o.$extra?.numbered.has(i) === true) return undefined;
      if ($mentions("Proxy()") && o.$through !== undefined) return $trapsOf(o.$through)!.get($str(i), self);
    }
    return undefined;
  }

  /** By a setter, or by what cannot be written */
  private $isTakenAbove(key: string | number | Symbol, atom: i32, value: unknown, self: unknown): boolean {
    for (let o = this.$parent; o !== null && (o !== root || key === "__proto__" || isRootChanged); o = o.$parent) {
      if ($mentions("Proxy()") && o.$through !== undefined && !(atom !== 0 && names[atom].startsWith("@@#"))) return $trapsOf(o.$through)!.set(typeof key === "number" ? $str(key) : key, value, self) || $isReadonly();
      const word = atom === 0 || o.$isByName ? 0 : o.$shape.find(atom), flags = word !== 0 ? word : atom !== 0 && !o.$isByName ? -1 : o.$flagsOf(key);
      if ($mentions("plain()") && flags < 0) check(atom !== 0 ? !o.$isLackedAt(atom) : typeof key !== "string" || !o.$isLacked(key));
      if (flags < 0) continue;
      if ((flags & RUNS) !== 0) return !(o.$rawOf(key) instanceof Live) && (run(o.$rawOf(key), self, value), true);
      if ((flags & FIXED) !== 0 && !o.$isOnlyMarked(key)) $isReadonly();
      return false;
    }
    return false;
  }

  private $putEntry<K>(all: Map<K, unknown>, key: K, value: unknown, self: unknown): void {
    if (this.$state === State.Open && !this.$extra!.hasOdd && this !== root && (this.$parent === null || (this.$parent === root && key !== "__proto__" && !isRootChanged))) return void all.set(key, value);
    if ($mentions("env") && this.$extra!.holdsTexts) return void (all.set(key, $textOf(value)), $variableChanges(key, all.get(key) as string));
    const old = all.get(key);
    if (old instanceof Odd && (old.flags & RUNS) !== 0) return run(old.value, self, value);
    if (old === undefined && !all.has(key)) return void (this.$isTakenAbove(key, 0, value, self) || (this.$mustBeOpen(key), all.set(key, value)));
    if (this.$state === State.Frozen || (old instanceof Odd && (old.flags & FIXED) !== 0)) return this.$mayReplace(key) ? this.$fixEntry(all, key, value, HIDDEN) : $isReadonly();
    if (old instanceof Odd) old.value = value;
    else all.set(key, value);
  }

  private $fixEntry<K>(all: Map<K, unknown>, key: K, value: unknown, flags: i32): void {
    if ((this.$state !== State.Open || this.$extra!.guards !== "" || this === root || this.$extra!.path !== null) && !all.has(key)) this.$mustBeOpen(key);
    if (this === root || this === functions || this.$extra!.isOpaque || this.$extra!.path !== null) this.$mayReplace(key);
    all.set(key, flags === 0 ? value : new Odd(value, flags));
    this.$extra!.hasOdd ||= flags !== 0;
  }

  private $flagsOfEntry<K>(all: Map<K, unknown>, key: K): i32 {
    const entry = all.get(key), flags = entry instanceof Odd ? entry.flags : 0;
    if (entry === undefined && !all.has(key)) return -1;
    return flags | (this.$state >= State.Sealed ? STAYS : 0) | (this.$state === State.Frozen && (flags & RUNS) === 0 ? FIXED : 0);
  }

  $getFor<K>(key: K, self: unknown): unknown {
    if (typeof key === "symbol") return this.$readFor(atomOfSymbol(key), self);
    const i = indexOf(key);
    return i === NO_INDEX ? this.$byName($textOf(key), self) : this.$byIndex(i, self);
  }

  $get<K>(key: K): unknown {
    "use inline";
    return this.$getFor(key, this);
  }

  $methodByName(key: string): unknown {
    return this.$getFor(key, this);
  }

  $setFor<K>(key: K, value: unknown, self: unknown): void {
    if (typeof key === "symbol") return this.$writeFor(atomOfSymbol(key), value, self);
    const i = indexOf(key);
    if (i !== NO_INDEX) return this.$putEntry((this.$extra ??= new Extra()).numbered, i, value, self);
    const name = $textOf(key);
    if (this.$isByName) return this.$putEntry(this.$extra!.named, name, value, self);
    const atom = atoms.get(name);
    if (atom !== undefined) return this.$writeFor(atom, value, self);
    if (this.$isTakenAbove(name, 0, value, self)) return;
    this.$mustBeOpen(name);
    this.$goByName();
    this.$extra!.named.set(name, value);
  }

  $set<K>(key: K, value: unknown): void {
    "use inline";
    this.$setFor(key, value, this);
  }

  /** Whatever was there */
  $fix<K>(key: K, value: unknown, flags: i32): void {
    if (typeof key === "symbol") return this.$fixAt(atomOfSymbol(key), value, flags);
    const i = indexOf(key);
    if (i !== NO_INDEX) return this.$fixEntry((this.$extra ??= new Extra()).numbered, i, value, flags);
    const name = $textOf(key), atom = this.$isByName ? undefined : atoms.get(name);
    if (atom !== undefined) return this.$fixAt(atom, value, flags);
    if (!this.$isByName) this.$mustBeOpen(name), this.$goByName();
    this.$fixEntry(this.$extra!.named, name, value, flags);
  }

  $hide<K>(key: K, value: unknown): void {
    this.$fix(key, value, HIDDEN);
  }

  /** What is assigned from now on becomes a string. */
  $holdTexts(): void {
    this.$goByName();
    this.$extra!.hasOdd = this.$extra!.holdsTexts = true;
  }

  /** It tells where an error was made. It can be handed on, but not looked at. */
  $blur(key: string): void {
    if (blurred === null) (blurred = new $Record<unknown>(0)).$makeOpaque(), blurred.$guard("?");
    this.$hide(key, blurred);
  }

  /** What JavaScript has there is not known. */
  $withhold(key: string): void {
    const refuse = (): unknown => (check(false), undefined);
    this.$fix(key, new Unlike(refuse, refuse), HIDDEN | RUNS);
  }

  $withholdOthers(all: string): void {
    const lacked = new Unlike((): unknown => check(false), (): unknown => check(false));
    for (const key of all.split(" ")) if (this.$flagsOf(key) < 0) this.$furnish(key, lacked, HIDDEN | RUNS);
  }

  $pin(key: string): void {
    const value = this.$get(key);
    this.$furnish(key, new Pinned((): unknown => value, (): unknown => check(false)), RUNS);
  }

  /** JavaScript has these here, or on what inherits from it. */
  $lackAll(all: string): void {
    const marks = (lacked ??= names.map(() => false));
    for (const name of all.split(" ")) if (atoms.has(name)) marks[atoms.get(name)!] = true;
    this.$defineAt((lacks = specialFor("@@#lacks")), " " + all + " ");
  }

  private $isLacked(name: string): boolean {
    const word = lacks === 0 || this.$shape.isPlain ? 0 : this.$shape.find(lacks);
    return word !== 0 && (this.$load(word) as string).includes(" " + name + " ") && !name.includes(" ") && !this.$hasOwn(name);
  }

  private $isLackedAt(atom: i32): boolean {
    return lacked !== null && atom < lacked.length && lacked[atom] && this.$isLacked(names[atom]);
  }

  /** JavaScript has other properties on it, and on what inherits from it. */
  $unlist(): void {
    this.$defineAt((unlisted = specialFor("@@#unlisted")), true);
  }

  /** JavaScript has other properties on it, or in another order. */
  $unlistItself(): void {
    this.$defineAt((unordered = specialFor("@@#unordered")), true);
  }

  $mustBeListed(): void {
    check(unordered === 0 || this.$shape.isPlain || this.$shape.find(unordered) === 0);
    this.$mustBeLikeHeirs();
  }

  private $mustBeLikeHeirs(): void {
    for (let o: $Record<unknown> | null = this; unlisted !== 0 && o !== null && o !== root; o = o.$parent) check(o.$shape.isPlain || o.$shape.find(unlisted) === 0);
  }

  get $isBlank(): boolean {
    for (let k = 0; k < this.$shape.count; k++) if (!isPrivate(this.$shape.word(k))) return false;
    return this.$extra === null || this.$extra.named.size + this.$extra.numbered.size === 0;
  }

  /** It is about to be replaced. */
  $unveil(key: string): void {
    if (this.$rawOf(key) instanceof Unlike) check(!this.$isBypassed(key)), this.$settle(key, undefined);
  }

  $settleLate(key: string, value: unknown): void {
    const state = this.$state, flags = this.$flagsOf(key);
    this.$state = State.Open;
    this.$fix(key, value, (flags & ~RUNS) | FIXED);
    this.$state = state;
  }

  /** What has been there all along */
  $settle(key: string, value: unknown): void {
    const state = this.$state;
    this.$state = State.Open;
    this.$fix(key, value, HIDDEN | (state >= State.Sealed ? STAYS : 0) | (state === State.Frozen ? FIXED : 0));
    this.$state = state;
  }

  $define<K>(key: K, value: unknown): void {
    this.$fix(key, value, 0);
  }

  $defineAccessor<K>(key: K, get: unknown, set: unknown): void {
    const old = this.$flagsOf(key) >= 0 ? this.$rawOf(key) : undefined;
    this.$fix(key, old instanceof Accessor ? new Accessor(get ?? old.get, set ?? old.set) : new Accessor(get, set), RUNS);
  }

  $defineAccessorAt(atom: i32, get: unknown, set: unknown): void {
    const word = this.$shape.find(atom);
    if (markOf(atom) === 0) return this.$defineAccessor(names[atom], get, set);
    const old = word === 0 ? undefined : this.$load(word);
    this.$fixAt(atom, old instanceof Accessor ? new Accessor(get ?? old.get, set ?? old.set) : new Accessor(get, set), RUNS);
  }

  /** Of what it has of its own, or -1 */
  $flagsOf<K>(key: K): i32 {
    const i = typeof key === "symbol" ? NO_INDEX : indexOf(key);
    if (i !== NO_INDEX) return this.$extra === null ? -1 : this.$flagsOfEntry(this.$extra.numbered, i);
    if (typeof key !== "symbol" && this.$isByName) return this.$flagsOfEntry(this.$extra!.named, $textOf(key));
    const atom = typeof key === "symbol" ? atomOfSymbol(key) : atoms.get($textOf(key)), word = atom === undefined ? 0 : this.$shape.find(atom);
    return word === 0 ? -1 : word & (FLAGS - SPECIAL);
  }

  /** The value or the accessor, which is there */
  $rawOf<K>(key: K): unknown {
    const i = typeof key === "symbol" ? NO_INDEX : indexOf(key);
    if (i === NO_INDEX && (typeof key === "symbol" || !this.$isByName)) return this.$load(this.$shape.find(typeof key === "symbol" ? atomOfSymbol(key) : atoms.get($textOf(key))!));
    const entry = i === NO_INDEX ? this.$extra!.named.get($textOf(key)) : this.$extra!.numbered.get(i);
    return entry instanceof Odd ? entry.value : entry;
  }

  $own<K>(key: K): unknown {
    const flags = this.$flagsOf(key);
    return flags < 0 ? undefined : (flags & RUNS) === 0 ? this.$rawOf(key) : got(this.$rawOf(key), this);
  }

  $hasOwn<K>(key: K): boolean {
    return this.$flagsOf(key) >= 0;
  }

  /** As the program asks */
  $owns<K>(key: K): boolean {
    if ($mentions("plain()")) this.$mustBeLikeHeirs(), check(typeof key === "symbol" || !this.$isLacked($textOf(key)));
    return this.$flagsOf(key) >= 0 || (this.$extra?.isOpaque === true && this.$lacksKey(key));
  }

  $lacksKey<K>(key: K): boolean {
    return this.$lacks(typeof key === "symbol" ? names[atomOfSymbol(key)] : $textOf(key));
  }

  $has<K>(key: K): boolean {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      if (o.$flagsOf(key) >= 0 || ($mentions("plain()") && typeof key !== "symbol" && o.$isLacked($textOf(key)))) return true;
      if (o.$extra?.isOpaque !== true) continue;
      if ($mentions("Proxy()") && o.$through !== undefined) return $trapsOf(o.$through)!.has(typeof key === "symbol" ? key : $textOf(key));
      if (o.$lacksKey(key)) return true;
    }
    return false;
  }

  $delete<K>(key: K): boolean {
    const extra = this.$extra;
    if (extra?.isOpaque === true && extra.guards !== "") check(!isStandard(extra.guards, typeof key === "symbol" ? names[atomOfSymbol(key)] : $textOf(key)));
    if ($mentions("env") && extra?.holdsTexts === true) $variableChanges(key, null);
    const flags = this.$flagsOf(key);
    if ((flags < 0 || (flags & STAYS) === 0) && extra?.isOpaque === true && extra.lacks !== "") check(!this.$lacksKey(key));
    if (flags < 0) return true;
    if ((flags & STAYS) !== 0) $isRefused("Unable to delete property.");
    if ((flags & FIXED) !== 0) check(!this.$isOnlyMarked(key));
    const i = typeof key === "symbol" ? NO_INDEX : indexOf(key);
    if (i !== NO_INDEX) return this.$extra!.numbered.delete(i);
    if (typeof key !== "symbol" && !this.$isByName && this.$shape.count > 8) this.$goByName();
    if (typeof key !== "symbol" && this.$isByName) return this.$extra!.named.delete($textOf(key));
    const atom = typeof key === "symbol" ? atomOfSymbol(key) : atoms.get($textOf(key))!;
    this.$rebuild(word => (word >> 12 === atom ? 0 : word));
    return true;
  }

  $deleteAt(atom: i32): boolean {
    return markOf(atom) === 0 ? this.$delete(names[atom]) : this.$delete(symbolOf(atom));
  }

  $shut(): void {
    if (this.$state === State.Open) this.$state = State.Closed;
  }

  $seal(): void {
    check(this.$extra?.path == null);
    if (this.$state < State.Sealed) this.$state = State.Sealed;
    this.$rebuild(word => (isPrivate(word) ? word : word | STAYS));
  }

  $freeze(): void {
    if (this.$state === State.Frozen) return;
    if ($mentions("%files") || $mentions("%sloppy")) check(!this.$allKeys().some(key => this.$rawOf(key) instanceof Live));
    this.$state = State.Frozen;
    isRootChanged ||= this === root;
    this.$rebuild(word => (isPrivate(word) ? word : word | STAYS | ((word & RUNS) === 0 ? FIXED : 0)));
  }

  // ── all of them ──

  $keysGiven(flags: i32 = HIDDEN): string[] {
    const extra = this.$extra, isOpaque = extra?.isOpaque === true;
    if (extra !== null) extra.isOpaque = false;
    const all = this.$namesWithout(flags);
    if (extra !== null) extra.isOpaque = isOpaque;
    return all;
  }

  private $namesWithout(flags: i32): string[] {
    const all: string[] = [], extra = this.$extra, shape = this.$shape;
    if ($mentions("plain()")) this.$mustBeListed();
    if (extra !== null) {
      check(!extra.isOpaque);
      if (extra.numbered.size > 0) for (const i of [...extra.numbered.keys()].sort((a, b) => a - b)) if ((this.$flagsOfEntry(extra.numbered, i) & flags) === 0) all.push($str(i));
      for (const [key, entry] of extra.named) if (!(extra.hasOdd && entry instanceof Odd && (entry.flags & flags) !== 0)) all.push($asKeyIs(key));
    }
    for (let k = 0; k < shape.count; k++) if ((shape.word(k) & (flags | SPECIAL)) === 0) all.push(names[shape.word(k) >> 12]);
    return all;
  }

  $keys(): string[] {
    return this.$extra?.isOpaque === true && inOrder(this.$extra!.lacks).length > 0 ? this.$keysGiven() : this.$namesWithout(HIDDEN);
  }

  $names(): string[] {
    const first = this.$extra?.isOpaque === true ? inOrder(this.$extra!.lacks).filter(name => !name.startsWith("@@")) : [];
    return first.length === 0 ? this.$namesWithout(0) : [...first, ...this.$keysGiven(0).filter(name => !first.includes(name))];
  }

  $symbols(): Symbol[] {
    const isOpaque = this.$extra?.isOpaque === true, shape = this.$shape;
    if ($mentions("plain()")) this.$mustBeListed();
    const all = isOpaque ? inOrder(this.$extra!.lacks).filter(name => name.startsWith("@@")).map(name => symbolOf(specialFor(name))) : [];
    for (let k = 0; k < shape.count; k++) if ((shape.word(k) & SPECIAL) !== 0 && !isPrivate(shape.word(k)) && !(isOpaque && all.includes(symbolOf(shape.word(k) >> 12)))) all.push(symbolOf(shape.word(k) >> 12));
    return all;
  }

  $allKeys(): (string | Symbol)[] {
    return [...this.$names(), ...this.$symbols()];
  }

  /** What `for...in` finds */
  $keysLeft(): Keys {
    const all = this.$keys();
    if (this.$parent === null || (this.$parent === root && !isRootChanged)) return new Keys(this, all);
    const seen = new Set<string>(this.$names());
    for (let o: $Record<unknown> | null = this.$parent; o !== null && (o !== root || isRootChanged); o = o.$parent) {
      if ($mentions("Proxy()") && o.$through !== undefined) for (const key of $keysLeftThrough(o.$through)) seen.has(key) || all.push(key);
      else for (const key of o.$extra?.isOpaque === true ? o.$keysGiven() : o.$names()) if (seen.size < seen.add(key).size && (o.$flagsOf(key) & HIDDEN) === 0) all.push(key);
    }
    return new Keys(this, all);
  }

  $own(name: string): unknown {
    return this.$hasOwn(name) ? this.$get(name) : undefined;
  }

  $each(visit): void {
    if ($mentions("plain()")) this.$mustBeListed();
    const shape = this.$shape, keys = this.$extra === null && shape.isPlain ? null : this.$keys(), count = keys === null ? shape.count : keys.length;
    for (let k = 0; k < count; k++) {
      const key = keys === null ? names[shape.word(k) >> 12] : keys[k], isAsItWas = keys === null && this.$shape === shape;
      if (isAsItWas || (this.$flagsOf(key) & (HIDDEN | ~FLAGS)) === 0) visit(key, isAsItWas ? this.$slots[k] : this.$get(key));
    }
  }

  $eachSymbol(visit: (key: Symbol, value: unknown) => void): void {
    if (!this.$shape.isPlain) for (const key of this.$symbols()) if ((this.$flagsOf(key) & (HIDDEN | ~FLAGS)) === 0) visit(key, this.$get(key));
  }

  /** `kind` is 0 for a value, 1 for a getter, 2 for a setter, 3 for both. */
  $eachShown(isInherited: boolean, visit: (key: string | Symbol, value: unknown, kind: int) => void): void {
    const shape = this.$shape, extra = this.$extra, all: (string | Symbol)[] = [];
    if ($mentions("plain()")) this.$mustBeListed();
    let isSorted = extra !== null && (extra.numbered.size > 0 || extra.guards !== "");
    for (let k = 0; k < shape.count; k++) isSorted ||= (shape.word(k) & RUNS) !== 0;
    if (isSorted) all.push(...this.$allKeys());
    else if (this.$isByName) all.push(...this.$names());
    for (let k = 0; k < shape.count && !isSorted; k++) {
      const word = shape.word(k);
      if (!isPrivate(word)) all.push((word & SPECIAL) === 0 ? names[word >> 12] : symbolOf(word >> 12));
      check((word & SPECIAL) === 0 || isPrivate(word) || extra === null || extra.named.size === 0 || ((word & HIDDEN) !== 0 && !isInherited));
    }
    for (const key of all) {
      const flags = this.$flagsOf(key), raw = flags < 0 ? lacking(key) : this.$rawOf(key);
      if ((flags & HIDDEN) !== 0 && !isInherited) continue;
      check(!(raw instanceof Accessor && isLent(raw)));
      if (raw instanceof Live) visit(key, got(raw, this), 0);
      else visit(key, raw, raw instanceof Accessor ? (raw.get === undefined ? 0 : 1) + (raw.set === undefined ? 0 : 2) : 0);
    }
  }

  /** Bun copies them in the order in which they have come. */
  get $mixesSymbols(): boolean {
    let has = false;
    for (let k = 0; k < this.$shape.count; k++) {
      const word = this.$shape.word(k);
      if ((word & RUNS) !== 0) return false;
      has ||= (word & SPECIAL) !== 0 && !isPrivate(word);
    }
    return has && (this.$extra === null || (!this.$extra.isByName && this.$extra.numbered.size === 0 && !this.$extra.isOpaque && this.$extra.guards === ""));
  }

  $assign<T>(from: T): void {
    $eachProperty(from, (key, value) => this.$set(key, value));
    $asMade(from, it => void ($kindOf(it) === $Kind.Record && it.$eachSymbol((key, value) => this.$set(typeof key === "string" ? symbolOf(specialFor(key)) : key, value))));
  }

  /** `...from` */
  $spread(from: unknown): void {
    if ($mentions("plain()") && from instanceof $Record) from.$mustBeListed();
    if (from instanceof $Record && this.$shape === NOTHING && this.$extra === null && from.$extra === null && from.$shape.isPlain && from.$shape.count <= this.$slots.length) {
      for (let k = 0; k < from.$shape.count; k++) this.$slots[k] = from.$slots[k];
      this.$shape = from.$shape;
    } else if (isProxy(from)) {
      $eachThrough(from, true, [], (key, value) => this.$define($keyOf(key), value));
    } else if (from instanceof $Record && from.$mixesSymbols) {
      from.$eachShown(false, (key, value) => this.$define(key, value));
    } else {
      $eachProperty(from, (key, value) => this.$define(key, value));
      if (from instanceof $Record) from.$eachSymbol((key, value) => this.$define(key, value));
    }
  }

  /** `Object.assign` to what has just been made */
  $takeIn(from: unknown): void {
    if (isProxy(from)) $eachThrough(from, true, [], (key, value) => this.$set($keyOf(key), value));
    else if (!isRootChanged && this.$parent === root && !(from instanceof $Record && from.$hasOwn("__proto__"))) this.$spread(from);
    else if (from instanceof $Record && from.$mixesSymbols) from.$eachShown(false, (key, value) => this.$set(key, value));
    else this.$assign(from);
  }

  $mapped(change: (value: unknown) => unknown): $Record<unknown> {
    const made = new $Record<unknown>(this.$shape.count);
    this.$each((key, value) => made.$define(key, change(value)));
    return made;
  }

  $without<A>(...keys: A): $Record<unknown> {
    const rest = new $Record<unknown>(this.$shape.count), left: unknown[] = [];
    for (const key of keys) left.push(typeof key === "symbol" ? key : $textOf(key));
    this.$each((key, value) => void (left.includes(key) || rest.$define(key, value)));
    this.$eachSymbol((key, value) => void (left.includes(key) || rest.$define(key, value)));
    return rest;
  }

  $hideIn(other: $Record<unknown>): void {
    for (const key of this.$names()) other.$fix(key, this.$rawOf(key), HIDDEN | this.$flagsOf(key));
    for (let k = 0; k < this.$shape.count; k++) {
      const word = this.$shape.word(k);
      if ((word & SPECIAL) !== 0) other.$fixAt(word >> 12, this.$load(word), HIDDEN | (word & RUNS));
    }
  }

  $hideWhereLacked(other: $Record<unknown>): void {
    for (const key of this.$names()) if (other.$flagsOf(key) < 0 || other.$rawOf(key) instanceof Unlike) other.$fix(key, this.$rawOf(key), flagsInLibrary(key, this.$rawOf(key)) | this.$flagsOf(key));
  }

  $furnishWhereLacked(other: $Record<unknown>, path: string, isShown: boolean): void {
    other.$standAt(path);
    for (const key of this.$names()) if (other.$flagsOf(key) < 0 || other.$rawOf(key) instanceof Unlike) other.$furnish(key, this.$rawOf(key), (isShown ? 0 : flagsInLibrary(key, this.$rawOf(key))) | this.$flagsOf(key));
  }

  $keepOutOfSight(key: string): void {
    const extra = this.$extra!, path = extra.path;
    extra.path = null;
    this.$fix(key, this.$rawOf(key), this.$flagsOf(key) | HIDDEN);
    extra.path = path;
  }

  $hideSymbol(key: Symbol, value: unknown): void {
    this.$fix(key, value, HIDDEN | FIXED);
  }

  /** Every object has these. */
  $inherit(from: unknown): void {
    if (from === null || from instanceof $Record) this.$parent = from;
    else if (isObject(from)) this.$parent = asParent(from);
  }

  private $calledBy(key: string, isNow: boolean = false): string {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      const flags = o.$flagsOf(key === "" ? symbolOf($atomOf("@@toStringTag")) : key);
      if ($mentions("Proxy()")) check(o.$through === undefined);
      if (flags < 0) continue;
      const it = (flags & RUNS) !== 0 || (key !== "" && o.$guards === "Iterator") ? undefined : o.$rawOf(key === "" ? symbolOf($atomOf("@@toStringTag")) : key);
      return key === "" ? (typeof it === "string" ? it : "") : typeof it !== "function" ? "Object" : isNow ? $nameNow(it) : titleOf(it);
    }
    return key === "" ? "" : "Object";
  }

  get $isPlain(): boolean {
    return this.$shape.isPlain && this.$extra?.hasOdd !== true && (this.$parent === root || this.$parent === null);
  }

  get $isPlainAside(): boolean {
    return this.$allKeys().every(key => typeof key === "string" && indexIn(key) === NO_INDEX && (this.$flagsOf(key) & RUNS) === 0);
  }

  $tag(): string {
    const tag = this.$readFor($atomOf("@@toStringTag"), this);
    if (typeof tag !== "string" && this.$inside !== undefined) return makerCalled(this.$inside);
    return typeof tag === "string" ? tag : this.$isArguments ? "Arguments" : this.$guards === "Array" ? "Array" : "Object";
  }

  /** What `util.inspect` puts before it */
  $makerOf(self: unknown): string | null {
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) {
      if ($mentions("Proxy()")) check(o.$through === undefined);
      if (o === root) return self === root ? null : "Object";
      const flags = o.$flagsOf("constructor"), it = flags < 0 || (flags & RUNS) !== 0 ? undefined : o.$rawOf("constructor");
      if (typeof it === "function" && it.name !== "" && isObject(it.prototype) && isBelow(self, asParent(it.prototype))) return $textOf(it.name);
      if (o !== self && o.$isOfLibrary) return [...ofLibrary].find(it => it[1].prototype === o)![0];
    }
    return null;
  }

  get $isOfLibrary(): boolean {
    return this === root || (this.$guards !== "" && [...ofLibrary.values()].some(it => it.prototype === this));
  }

  get $isRoot(): boolean {
    return this === root || ($mentions("%$$standsFor") && twinned.get(this) === root);
  }

  /** What it has by now is as good as that of `it`. */
  $becomeTwinOf(it: $Shared<$Record<unknown>>): void {
    const isGuarded = it.$guards !== "" && it !== root;
    twinned.set(this, it);
    for (const key of isGuarded ? this.$allKeys() : []) {
      const raw = this.$rawOf(key), open = raw instanceof Unlike ? null : $openIn(raw instanceof Accessor ? raw.get : raw);
      if (open === null || key === "constructor") continue;
      open.isLent = true;
      if (!(raw instanceof Accessor)) this.$fix(key, raw, HIDDEN | FIXED);
    }
    if (it.$extra?.isOpaque === true) this.$lacksOnly(it.$extra!.lacks);
    if (isGuarded) this.$guard(it.$guards);
  }

  $withholdAny(key: string | Symbol): void {
    this.$fix(key, new Unlike((): unknown => check(false), (): unknown => check(false)), HIDDEN | RUNS);
  }

  /** Without what it is only said to have */
  $keysThere(): (string | Symbol)[] {
    const extra = this.$extra, isOpaque = extra?.isOpaque === true;
    if (extra !== null) extra.isOpaque = false;
    const all = this.$allKeys();
    if (extra !== null) extra.isOpaque = isOpaque;
    return all;
  }

  $isReallyThere(key: string | Symbol): boolean {
    return this.$flagsOf(key) >= 0 && !(this.$rawOf(key) instanceof Unlike);
  }

  /** What `util.inspect` shows beside the name of the class */
  $tagFor(self: unknown, withHidden: boolean): string {
    const flags = this.$flagsOf(symbolOf($atomOf("@@toStringTag"))), given = this.$tagGiven(self);
    if (flags >= 0 && (withHidden || (flags & HIDDEN) === 0)) return "";
    if (given !== undefined || this.$inside !== undefined) return typeof given === "string" ? given : "";
    const tag = $$tagOf(self).slice(8, -1);
    return " Object Array Date RegExp Error Arguments ".includes(" " + tag + " ") ? "" : tag;
  }

  /** By the program */
  $tagGiven(self: unknown): unknown {
    const key = symbolOf($atomOf("@@toStringTag"));
    for (let o: $Record<unknown> | null = this; o !== null; o = o.$parent) if (o.$flagsOf(key) >= 0) return o.$ownFor(key, self) ?? null;
    return undefined;
  }

  $keysShown(withHidden: boolean): (string | Symbol)[] {
    return withHidden ? this.$allKeys() : [...this.$keysGiven(), ...this.$symbols().filter(key => (this.$flagsOf(key) & HIDDEN) === 0)];
  }

  /** 1 for a getter, 2 for a setter, 4 for what is not enumerable */
  $sortOfKey(key: string | Symbol): int {
    const raw = this.$rawOf(key), hidden = (this.$flagsOf(key) & HIDDEN) === 0 ? 0 : 4;
    return raw instanceof Accessor && !(raw instanceof Late) && !(raw instanceof Live) ? hidden + (raw.get === undefined ? 0 : 1) + (raw.set === undefined ? 0 : 2) : hidden;
  }

  /** The same for the same prototype */
  $origin(): string {
    if (this.$parent === null || this.$parent === root) return this.$parent === null ? "" : "Object";
    if (!origins.has(this.$parent)) origins.set(this.$parent, originsKnown++);
    return "#" + origins.get(this.$parent)!;
  }

  get $isSpace(): boolean {
    return this.$extra?.isSpace === true;
  }

  $standAbove(get: Own<(self: unknown, a: unknown, b: unknown) => unknown>, set: Own<(self: unknown, a: unknown, b: unknown) => unknown>): void {
    this.$parent = null;
    this.$fix("__esModule", new Accessor(native(this, "__esModule", 0, get), native(this, "__esModule", 1, set)), RUNS | HIDDEN | STAYS);
  }

  $becomeSpace(names: string[], reads: unknown[], above: $Shared<$Record<unknown>>): void {
    this.$parent = above;
    for (const [i, name] of names.entries()) this.$fix(name, new Live(reads[i], undefined), RUNS | STAYS);
    this.$fix($$wellKnown("@@toStringTag"), "Module", HIDDEN | FIXED | STAYS);
    (this.$extra ??= new Extra()).isSpace = true;
    this.$seal();
  }

  /** What the console puts before it */
  $title(): string {
    if ($mentions("%files") && this.$isSpace) return "Module";
    if (this.$parent === null) return "[Object: null prototype]";
    const name = this.$calledBy("constructor");
    return name === "Object" ? this.$calledBy("") : name;
  }
}

export function $$root(): $Record<unknown> {
  return root!;
}

export function $roomFor(from: unknown, more: u32): u32 {
  return (from instanceof $Record ? from.$count : 4) + more;
}

/** `ToPrimitive` */
export function $primitiveFor(x: $Record<unknown>, hint: string): unknown {
  if (!$mentions("%sloppy")) return primitiveBy(x, hint);
  const was = $laxity(), made = primitiveBy(x, hint);
  $beLax(was);
  return made;
}

function primitiveBy(x: $Record<unknown>, hint: string): unknown {
  const own = x.$readFor($atomOf("@@toPrimitive"), x);
  if (own != null) {
    if (typeof own !== "function") throw new TypeError("Symbol.toPrimitive is not a function, undefined, or null");
    const result = $call1(own, x, hint);
    if (isObject(result)) throw new TypeError("Symbol.toPrimitive returned an object");
    return result;
  }
  for (let turn = 0; turn < 2; turn++) {
    const f = x.$readFor((hint === "string") === (turn === 0) ? $atomOf("toString") : $atomOf("valueOf"), x), result = typeof f === "function" ? $call0(f, x) : x;
    if (!isObject(result)) return result;
  }
  throw new TypeError("No default value");
}

export function $primitiveOfHeld(f: unknown, hint: string): unknown {
  const own = $givenTo(f, $$wellKnown("@@toPrimitive"));
  if (own != null) return $plainly($call1(mustBeCallable(own), f, hint));
  for (let turn = 0; turn < 2; turn++) {
    const way = $givenTo(f, (hint === "string") === (turn === 0) ? "toString" : "valueOf"), result = typeof way === "function" ? $call0(way, f) : f;
    if (!isObject(result)) return result;
  }
  throw new TypeError("No default value");
}

export function $tagOfHeld(f: unknown): string {
  const tag = $givenTo(f, $$wellKnown("@@toStringTag"));
  return "[object " + (typeof tag === "string" ? tag : "Function") + "]";
}

function $sourceOf(f: unknown): string {
  const open = $openIn(f);
  if (open === null) return $textOfHeld(f);
  if (open.isClass || open.ends > 0) return open.ends === 0 || open.text === "" ? $unknownText() : open.text.slice(open.begins, open.ends);
  return "function " + open.$called + "() { [native code] }";
}

export function $methodIn(it, name): unknown {
  if (!$hasMember(it, "$shape")) return check(typeof it.$own(name) !== "function"), undefined;
  return it.$methodAt($atomOf(name));
}

function titleOf(f: unknown): string {
  const open = $openIn(f), shown = $displayNameOf(f);
  return shown !== "" ? shown : open === null ? $writtenName(f) : open.$called;
}

function isProxy(x: unknown) {
  return $mentions("Proxy()") && $trapsOf(x) !== null;
}

/** The console puts the name of the prototype first. */
export function $shownBelow(f: unknown): string {
  const parent = ($openIn(f)?.statics ?? given.get(f))?.$parent;
  if (parent === undefined || parent === functions || parent === aboveFunction(f)) return "";
  check(parent !== null && $typeof(ownerOf(parent)) === "function");
  const name = titleOf(f), above = titleOf(ownerOf(parent)) || "Function";
  return "[" + above + (name === "" || name === above ? "]" : ": " + name + "]");
}

export function $displayNameOf(f: unknown): string {
  const all = $mentions("displayName") ? ($openIn(f)?.statics ?? given.get(f)) : undefined, name = all !== undefined && all.$flagsOf("displayName") >= 0 ? all.$rawOf("displayName") : undefined;
  return typeof name === "string" ? name : "";
}

/** What it says that it is called */
export function $nameNow(f: unknown): string {
  const name = f.name;
  return typeof name === "string" ? name : "";
}

function isObject(x: unknown): boolean {
  return x instanceof $Record || !(x == null || typeof x === "number" || typeof x === "string" || typeof x === "boolean" || typeof x === "symbol" || typeof x === "bigint");
}

// ── functions and classes ──

/** A class of the program, or what the library has for a function or a class */
export class $Open {
  readonly statics: $Record<unknown>;
  readonly prototype: $Record<unknown> | null;
  self: unknown;
  /** What it calls, on what, and with what before the rest */
  boundTo: unknown = undefined;
  boundOn: unknown = undefined;
  isLate = false;
  first: $Placed<unknown[]> | null = null;
  base: unknown = undefined;
  isDerived = false;
  /** It is written in that part of the text. */
  text = "";
  begins = 0;
  ends = 0;
  maker: unknown = undefined;
  fields: unknown = undefined;
  room: u32 = 1;
  /** Of the fields that all come at once, and the shapes before and after */
  names: i32[] = [];
  from: Shape | null = null;
  to: Shape = NOTHING;
  native: ((self: unknown, a: unknown, b: unknown) => unknown) | null = null;
  many: ((self: unknown, all: $Placed<unknown[]>) => unknown) | null = null;
  fill: unknown = undefined;
  asks = false;
  makesAlike = false;
  isLent = false;
  isRead = false;
  make: unknown = undefined;
  call: unknown = undefined;
  test: unknown = undefined;
  isKnown = false;
  /** Of a function that is interpreted */
  sort = "Function";
  makes = false;
  seemsClass = false;
  twinOf: $Open | null = null;
  /** In JavaScript it is no class. */
  isOld = false;
  makesWhenCalled = false;
  /** The class of the library whose errors stand for its instances */
  shell: $Open | null = null;

  constructor(
    public name: string,
    length: number,
    prototype: $Record<unknown> | null,
    readonly isClass: boolean,
    statics: $Record<unknown> | null = null,
  ) {
    this.prototype = prototype;
    this.self = new $Held<$Open>(this);
    this.statics = statics ?? new $Record<unknown>(isClass ? 8 : 3);
    if (statics !== null) return;
    this.statics.$parent = functions;
    this.statics.$fix("length", length, HIDDEN | FIXED);
    this.statics.$fix("name", name, HIDDEN | FIXED);
    if (prototype === null) return;
    this.statics.$fix("prototype", ownerOf(prototype), HIDDEN | FIXED | STAYS);
    prototype.$fix("constructor", this.self, HIDDEN);
  }

  $read(atom: i32): unknown {
    return this.statics.$readFor(atom, this.self);
  }

  $about(isForFace: boolean): string {
    if (this.boundTo !== undefined) return (isForFace ? $textOf(this.statics.$own("length")) : $sortOf(this.boundTo)) + " bound " + this.$called;
    return (isForFace ? $textOf(this.statics.$own("length")) : this.sort) + " " + this.name;
  }

  get $called(): string {
    return this.isLate ? $writtenName(this.boundTo) : this.name;
  }

  get $canMake(): boolean {
    return this.boundTo === undefined ? this.prototype !== null || this.makes : $canMake(this.boundTo);
  }

  private $with<A extends unknown[]>(args: A): $Placed<unknown[]> {
    const all: $Placed<unknown[]> = this.first?.slice() ?? [];
    for (const each of args) all.push(each);
    return all;
  }

  private get isShownAsClass(): boolean {
    if ($mentions("plain()") && this.isOld) return false;
    if (this.makes && this.ends === 0) return this.seemsClass || (this.twinOf !== null && this.twinOf!.isShownAsClass);
    return this.isClass || (ofLibrary.get(this.name) === this && this.name !== "Promise" && (check(SHOWN_AS_CLASSES.includes(" " + this.name + " ") || this.name.endsWith("Error") || this.name.endsWith("Array")), true));
  }

  private above(): string {
    if (!this.isClass && !this.isDerived) return parentOf(this.name);
    return this.isDerived && this.base !== null ? titleOf(this.base) : "";
  }

  $width(): int {
    return this.isShownAsClass ? this.name.length + this.above().length : 0;
  }

  $shown(): string {
    const name = titleOf(this.self), above = this.above();
    if (!this.isShownAsClass) return ($mentions("%ways") && $shownBelow(this.self)) || "[" + $sortOf(this.self) + (name === "" ? "]" : ": " + name + "]");
    return "[class " + (name || "(anonymous)") + (above === "" ? "" : " extends " + above) + "]";
  }

  $inspected(): string {
    const name = $nameNow(this.self), above = this.isDerived && this.base !== null ? $nameNow(this.base) : "";
    check(this.isClass || !$sortOf(this.self).includes("Generator"));
    if (!this.isClass || ($mentions("plain()") && this.isOld)) return "[" + $sortOf(this.self) + (name === "" ? " (anonymous)]" : ": " + name + "]");
    return "[class " + (name || "(anonymous)") + (above !== "" ? " extends " + above : this.isDerived && this.base === null ? " extends null" : "") + "]";
  }

  $run<A extends unknown[]>(self: unknown, args: A): unknown {
    if (($mentions("bind") || $mentions("Proxy()")) && this.boundTo !== undefined) return this.first === null ? $calledLoosely(this.boundTo, args, this.boundOn) : $callAll(this.boundTo, this.boundOn, this.$with(args));
    if (this.native !== null) return this.native(self, $itemOfAny(args, 0), $itemOfAny(args, 1));
    if (this.many !== null) return this.many(self, listOf(args));
    check(this.call !== undefined || this.isClass || !(this.name.endsWith("Function") || this.name.endsWith("Error") || " Array Object Date RegExp String Number Boolean Symbol BigInt Buffer ".includes(" " + this.name + " ")));
    if (this.call === undefined && !this.isClass) throw new TypeError("calling " + this.name + " constructor without new is invalid");
    if ($mentions("plain()") && this.isOld) return check(this.makesWhenCalled && !(self instanceof $Record && leadsTo(self, this.prototype))), $newOf(this.self, args);
    if (this.call === undefined && this.isClass) throw new TypeError("Cannot call a class constructor " + this.name + " without |new|");
    return $calledLoosely(this.call, args, self);
  }

  $new<A extends unknown[]>(args: A, target: $Open): unknown {
    if (!this.isClass) return this.$newOfLibrary(args, target);
    if (this.isDerived) return this.maker === undefined ? this.$super(args, target) : $calledLoosely(this.maker, args, target.self);
    const self = new $Record<unknown>(target.room);
    self.$parent = target.prototype ?? target.$asked(root);
    this.$equip(self);
    if (this.maker === undefined) return self;
    if ($mentions("%$$target") && this.asks) targetNow = target.self;
    const result = $calledLoosely(this.maker, args, self);
    return result !== undefined && isObject(result) ? result : self;
  }

  private $newOfLibrary<A extends unknown[]>(args: A, target: $Open): unknown {
    "use noinline";
    if (this.boundTo !== undefined) return $constructed(this.boundTo, this.$with(args), target === this ? this.boundTo : target.self);
    if (($mentions("%$$function") || $mentions("%$$proxyMaker")) && this.makes) {
      const self = new $Record<unknown>(target.room);
      self.$parent = target.prototype ?? target.$asked(root);
      const result = $call3(this.make, undefined, self, listOf(args), target.self);
      return isObject(result) ? result : self;
    }
    if (this.prototype === null || this.name === "Symbol" || this.name === "BigInt") $noConstructor();
    if (target === this) return $calledLoosely(this.make, args, undefined);
    if (this.prototype === functions) return check(args.length === 0 || this.make !== undefined), Object.setPrototypeOf(this.make !== undefined ? $calledLoosely(this.make, args, undefined) : (): unknown => undefined, ownerOf(target.prototype ?? target.$asked(functions)));
    if (this.prototype === root || this.name === "Iterator") {
      const self = new $Record<unknown>(target.room);
      self.$parent = target.prototype ?? target.$asked(root);
      return self;
    }
    const isFilled = this.name.endsWith("Map") || this.name.endsWith("Set"), made = isFilled ? $call0(this.make, undefined) : $calledLoosely(this.make, args, undefined);
    holderOf(made).$parent = target.prototype ?? target.$asked(this.prototype);
    if (isFilled && $itemOfAny(args, 0) != null) $call2(this.fill, undefined, made, $itemOfAny(args, 0));
    return made;
  }

  /** Of one that stands for a function or a proxy */
  private $asked(otherwise: $Record<unknown> | null): $Record<unknown> | null {
    const found = this.self.prototype;
    return isObject(found) ? asParent(found) : otherwise;
  }

  $super<A extends unknown[]>(args: A, target: $Open): unknown {
    const made = this.$above(args, target);
    this.$equip(made);
    return made;
  }

  $above<A extends unknown[]>(args: A, target: $Open): unknown {
    "use inline";
    const base = $openIn(this.base);
    return base === null ? madeBy(this.base, args, target.self, target.prototype) : base.$new(args, target);
  }

  $equip(self: unknown): void {
    "use inline";
    if (this.names.length > 0) (self instanceof $Record ? self : (check(!isProxy(self)), holderOf(self))).$extend(this);
    if (this.fields !== undefined) $call0(this.fields, self);
  }
}

function listOf<A extends unknown[]>(args: A): $Placed<unknown[]> {
  const all: $Placed<unknown[]> = [];
  for (const each of args) all.push(each);
  return all;
}

export function $openIn(x: unknown): $Open | null {
  "use inline";
  return $is<$Held<$Open>>(x) ? (x as $Held<$Open>).f : null;
}

export function $makesOpenly(x: unknown): boolean {
  "use inline";
  return $is<$Held<$Open>>(x) || $isPlainFunction(x) || isProxy(x) || !$isHeld(x);
}

function native(into: $Record<unknown>, name: string, length: number, f: Own<(self: unknown, a: unknown, b: unknown) => unknown>): unknown {
  const made = new $Open(name, length, null, false);
  made.native = f;
  if (!name.startsWith("__p") && !name.startsWith("__e")) into.$fix(name, made.self, into === root || into === functions ? HIDDEN | FIXED : HIDDEN);
  return made.self;
}

/** `run` gets `this`, the arguments and `new.target`. */
export function $$function(sort: string, name: string, length: number, makes: boolean, run: unknown, text: string, from: number, to: number): unknown {
  const made = new $Open(name, length, null, false);
  made.many = (self, all): unknown => $call3(run, undefined, self, all, undefined);
  made.make = run;
  made.makes = makes;
  made.sort = sort;
  $wrote(made.self, text, from, to);
  if (sort !== "Function") made.statics.$parent = libraryClass(sort).prototype;
  if (sort.includes("Generator")) made.statics.$withhold("prototype");
  if (!makes) return made.self;
  const prototype = new $Record<unknown>();
  prototype.$fix("constructor", made.self, HIDDEN);
  made.statics.$fix("prototype", prototype, HIDDEN | STAYS);
  return made.self;
}

export function $$withFace(c: unknown, name: string, length: number, text: string, from: number, to: number): void {
  const open = $openIn(c)!;
  open.name = name;
  open.statics.$fix("length", length, HIDDEN | FIXED);
  open.statics.$fix("name", name, HIDDEN | FIXED);
  $wrote(c, text, from, to);
}

export function $$takesTexts(sort: string, make: unknown): void {
  libraryClass(sort).make = libraryClass(sort).call = make;
}

export function $$standsFor(twin: unknown, it: unknown): void {
  holderOf(twin).$becomeTwinOf(asParent(it)!);
  if ($openIn(twin) !== null) $openIn(twin)!.twinOf = $openIn(it);
}

export function $$shownAsClass(f: unknown): unknown {
  $openIn(f)!.seemsClass = true;
  return f;
}

export function $$isOfLibrary(x: unknown): boolean {
  const it = asParent(x);
  return it === root || [...ofLibrary.values()].some(each => each.prototype === it) || [...kin.values()].includes(it!);
}

export function $$isThere(x: unknown, key: unknown): boolean {
  return holderOf(x).$isReallyThere(key as string | Symbol);
}

export function $$keysThere(x: unknown): unknown {
  const all: $Placed<unknown[]> = [];
  for (const key of holderOf(x).$keysThere()) all.push(key);
  return all;
}

export function $$withhold(x: unknown, like: unknown, key: unknown): void {
  if (holderOf(like).$hasOwn(key as string | Symbol)) holderOf(x).$withholdAny(key as string | Symbol);
}

export function $$globalAtFirst(name: string): unknown {
  check(atFirst.has(name));
  return atFirst.get(name) instanceof Accessor ? got(atFirst.get(name), undefined) : atFirst.get(name);
}

/** What traps when it is used, if the library has nothing there */
export function $$inPlaceOfGlobal(name: string): unknown {
  const isObject = name === "WebAssembly" || name === "Temporal", made: $Shared<$Record<unknown>> = new $Record<unknown>();
  if (!(atFirst.get(name) instanceof Unlike) && !isObject && name !== "ShadowRealm") return undefined;
  if (!isObject && !["Atomics", "Intl", "JSON", "Math", "Reflect"].includes(name)) return $inPlaceOf(name);
  made.$makeOpaque();
  return made;
}

/** The prototype that it has been given, if what its class has is found without a look at that */
export function $$passedOver(x: unknown): unknown {
  const side = recordOf(x) === null && !isProxy(x) && $typeof(x) === "object" ? $lookAside(x) : null;
  return side === null ? undefined : ownerOf(side.$parent);
}

export function $$madeAs(x: unknown): string {
  return makerCalled(x);
}

export function $$makes(f: unknown): boolean {
  return $isMaker(f);
}

let forbidsSurely: Accessor | null = null;

export function $$argumentsFor(all: unknown[], callee: unknown): unknown {
  const made = $$arguments(all);
  const refuse = (): unknown => {
    throw new TypeError("Unable to access callee of strict mode function");
  };
  if (callee !== undefined) (made as $Record<unknown>).$fix("callee", callee, HIDDEN);
  else (made as $Record<unknown>).$fix("callee", (forbidsSurely ??= new Accessor(refuse, refuse)), HIDDEN | STAYS | RUNS);
  return made;
}

export function $$proxyMaker(make: unknown, revocable: unknown): unknown {
  const made = new $Open("Proxy", 2, null, false);
  made.make = (self: unknown, all: unknown): unknown => $call2(make, undefined, all[0], all[1]);
  made.makes = true;
  native(made.statics, "revocable", 2, (self, a, b) => $call2(revocable, undefined, a, b));
  return made.self;
}

/** For a function that Bun has */
export function $inPlaceOf(name: string): unknown {
  const made = new $Open(name, 0, new $Record<unknown>(), false);
  made.native = made.make = (): unknown => check(false);
  made.statics.$makeOpaque();
  return made.self;
}

function ofFunctions(name: string, length: number, f: Own<(self: unknown, all: $Placed<unknown[]>) => unknown>): void {
  const made = new $Open(name, length, null, false);
  made.many = f;
  functions!.$fix(name, made.self, HIDDEN | FIXED);
}

export function $ofAllObjects(name: string): unknown {
  const flags = root!.$flagsOf(name);
  check(flags < 0 || (flags & RUNS) === 0);
  return flags < 0 ? undefined : root!.$rawOf(name);
}

export function $ofAllFunctions(name: string): unknown {
  return functions!.$get(name);
}

const members = new Map<string, unknown>();
const TAKE_NONE = " values toLocaleString pop reverse shift flat keys entries toReversed big bold blink fixed italics small strike sub sup valueOf normalize isWellFormed toWellFormed clear deref transfer transferToFixedLength toString @@iterator @@asyncIterator ";
const TAKE_TWO = " slice splice copyWithin toSpliced with replace replaceAll substr substring split subarray getOrInsert getOrInsertComputed setSeconds setUTCSeconds setMonth setUTCMonth compile then set @@replace @@split ";

function lengthOfMember(kind: string, name: string): number {
  if (name.startsWith("get ") || name === "toArray" || name === "@@dispose" || kind.startsWith("Generator-")) return 0;
  if (kind === "DataView") return name.startsWith("set") ? 2 : 1;
  if ((kind === "number" && name === "toString") || (kind === "$View" && name === "set") || name === "toJSON") return 1;
  if (TAKE_NONE.includes(" " + name + " ") || name.startsWith("trim") || name.endsWith("Case") || (kind === "Date" && !name.startsWith("set") && name !== "@@toPrimitive")) return 0;
  return TAKE_TWO.includes(" " + name + " ") ? 2 : name.endsWith("Hours") ? 4 : name.endsWith("Minutes") || name.endsWith("FullYear") ? 3 : 1;
}

export function $knownMember(kind: string, name: string): unknown {
  return members.get(kind + " " + name);
}

export function $memberBy(kind: string, name: string, run: Own<(self: unknown, all: $Placed<unknown[]>) => unknown>): unknown {
  const made = unnamed.get(kind + " " + name) ?? new $Open(name.startsWith("@@") ? "[Symbol." + name.slice(2) + "]" : name, lengthOfMember(kind, name), null, false);
  made.many = run;
  made.isLent = true;
  if (!" Array string number boolean bigint symbol $View Map Set WeakMap WeakSet WeakRef Date RegExp Promise ArrayBuffer DataView Generator AsyncGenerator Iterator ".includes(" " + kind.split("-")[0] + " ")) made.statics.$withhold("length");
  members.set(kind + " " + name, made.self);
  return made.self;
}

export function $promiseMaker(): unknown {
  return libraryClass("Promise").self;
}

export function $$promiseMaker(): unknown {
  return $promiseMaker();
}

export function $$isPromiseMaker(x: unknown): boolean {
  return x === $promiseMaker();
}

export function $$mustMakePromises(x: unknown, asksForObject: boolean): void {
  if (x === $promiseMaker()) return;
  if (asksForObject && !isObject(x)) throw new TypeError("|this| is not an object");
  check($typeof(x) !== "function");
  throw new TypeError("argument is not a constructor");
}

/** It is not followed behind its back. */
let isThenReplaced = false;

export function $isOddPromise(p: unknown): boolean {
  return isThenReplaced || ($lookAside(p) !== null && ($lookAside(p)!.$parent !== libraryClass("Promise").prototype || $isOwnAside(p, "then") || $isOwnAside(p, "constructor")));
}

function isLent(x: unknown): boolean {
  return $openIn(x instanceof Accessor ? x.get : x)?.isLent === true;
}

const REFUSALS = new Map<string, string>([
  ["Map", "Map operation called on non-Map object"],
  ["Set", "Set operation called on non-Set object"],
  ["WeakMap", "Called WeakMap function on a non-WeakMap object"],
  ["WeakSet", "Called WeakSet function on a non-WeakSet object"],
  ["$View", "Receiver should be a typed array view"],
  ["ArrayBuffer", "Receiver must be ArrayBuffer"],
  ["bigint", "'this' value must be a BigInt or BigIntObject"],
  ["string", "Type error"],
  ["boolean", "Type error"],
]);

/** What a method of the library works on */
export function $workedOn(kind: string, self: unknown, name: string = ""): unknown {
  if (kind === "Iterator") return isObject(self) ? self : mustBeCallable(undefined);
  const it = self instanceof $Record ? (self.$inside ?? self) : self, is = it == null || it instanceof $Record || $typeof(it) === "function" || isProxy(it) ? "" : standardKind(makerCalled(it));
  if (is === kind || (is === "Buffer" && kind === "$View")) return it;
  check(!(self instanceof $Record) || self.$guards !== kind);
  if (kind === "number") throw new TypeError("thisNumberValue called on incompatible " + (self === null ? "null" : $typeof(self)));
  if (kind === "$View" && !isObject(self)) throw new TypeError("Receiver should be a typed array view but was not an object");
  if (REFUSALS.has(kind)) throw new TypeError(REFUSALS.get(kind));
  const isGetter = name.startsWith("get "), own = isGetter ? name.slice(4) : name;
  if (kind === "symbol" && !own.startsWith("@@")) throw new TypeError("Symbol.prototype." + own + " requires that |this| be a symbol or a symbol object");
  if (kind === "DataView") throw new TypeError(isGetter ? "DataView.prototype." + own + " expects |this| to be a DataView object" : "Receiver of DataView method must be a DataView");
  if (kind === "WeakRef") throw new TypeError("Called WeakRef function on " + (isObject(self) ? "a non-WeakRef object" : "non-object"));
  if (kind === "RegExp" && (isGetter ? own !== "flags" : own === "exec")) throw new TypeError((isGetter ? "The RegExp.prototype." + own + " getter" : "Builtin RegExp exec") + " can only be called on a RegExp object");
  if (kind === "Date" || kind === "Generator") throw new TypeError(kind === "Date" ? "Type error" : $unknownMessage());
  if (kind === "Promise") throw new TypeError("|this| is not a Promise");
  check(is !== "" && kind !== "RegExp");
  return it;
}

declare function $lendAll(prototype, kind): void;
declare function $lendOthers(prototype, kind): void;

const ofBytes = new Map<string, unknown>();

export function $lendMember(prototype: $Record<unknown>, name: string, value: unknown): void {
  if (prototype.$guards === "$View" && $isOfBytes(name)) ofBytes.set(name, value);
  else prototype.$lend(name.startsWith("@@") ? symbolOf(specialFor(name)) : name, value);
}

export function $lendGetter(prototype: $Record<unknown>, name: string, get: unknown): void {
  prototype.$lend(name, new Accessor(get, undefined));
}

export function $isOfBytes(name: string): boolean {
  return name === "toHex" || name === "toBase64" || name === "setFromHex" || name === "setFromBase64";
}

export function $mustBeBytes(self: unknown, name: string): void {
  if (tagOfView(self) !== "Uint8Array") throw new TypeError("Uint8Array.prototype." + name + " requires that |this| be a Uint8Array");
}

/** `from` and `of` of typed arrays */
export function $$viewFor(maker: unknown, name: string, list: () => unknown, f: unknown, on: unknown): unknown {
  if ($typeof(maker) !== "function" || !$canMake(maker)) throw new TypeError("TypedArray." + name + " requires |this| to be a constructor");
  if (f !== undefined && $typeof(f) !== "function") throw new TypeError("TypedArray.from requires that the second argument, when provided, be a function");
  const all = list() as $Placed<unknown[]> | null;
  if (all === null) throw new TypeError("TypedArray.from requires an array-like object - not null or undefined");
  const made = $new(maker, all.length);
  if (tagOfView(made) === undefined) throw new TypeError("Receiver should be a typed array view");
  if (made.length < all.length) throw new TypeError("TypedArray." + name + " constructed typed array of insufficient length");
  for (let i = 0; i < all.length; i++) made[i] = f === undefined ? all[i] : $call2(f, on, all[i], i);
  return made;
}

function tagOfView(self: unknown): unknown {
  const name = makerCalled(self instanceof $Record ? (self.$inside ?? self) : self);
  return name === "Buffer" ? "Uint8Array" : standardKind(name) === "$View" ? name : undefined;
}

function lendTo(prototype: $Record<unknown>, kind: string): void {
  if ($mentions("%lends Array") && kind === "Array") $lendAll(prototype, "Array");
  if ($mentions("%lends string") && kind === "string") $lendAll(prototype, "string");
  if ($mentions("%lends number") && kind === "number") $lendAll(prototype, "number");
  if ($mentions("%lends boolean") && kind === "boolean") $lendAll(prototype, "boolean");
  if ($mentions("%lends Map") && kind === "Map") $lendAll(prototype, "Map");
  if ($mentions("%lends Set") && kind === "Set") $lendAll(prototype, "Set");
  if ($mentions("%lends Iterator") && kind === "Iterator") $lendAll(prototype, "Iterator");
  if ($mentions("%iterators") && kind === "Iterator") $lendMember(prototype, "@@iterator", $$member("@@iterator", "Iterator")), $lendMember(prototype, "@@toStringTag", kind);
  if ($mentions("%iterators") && kind === "Generator") prototype.$lend("next", $$member("next", "Generator")), prototype.$lend("return", $$member("return", "Generator")), prototype.$lend("throw", $$member("throw", "Generator"));
  if ($mentions("%iterators") && $mentions("async") && kind === "AsyncGenerator") prototype.$lend("return", $$member("return", "AsyncGenerator")), prototype.$lend("throw", $$member("throw", "AsyncGenerator")), prototype.$lend("next", $$member("next", "AsyncGenerator"));
  if ($mentions("%iterators") && kind === "AsyncIterator") $lendMember(prototype, "@@asyncIterator", $memberBy(kind, "@@asyncIterator", self => self));
  if ($mentions("%iterators") && kind.endsWith("Generator")) $lendMember(prototype, "@@toStringTag", kind);
  if ($mentions("%lends $View") && kind === "$View" && prototype.$parent === root) $lendAll(prototype, "$View"), $lendGetter(prototype, "length", $$getter("length", "$View"));
  if ($mentions("toStringTag") && kind === "$View" && prototype.$parent === root) prototype.$lend($$wellKnown("@@toStringTag"), new Accessor($memberBy(kind, "get [Symbol.toStringTag]", tagOfView), undefined));
  $lendOthers(prototype, kind);
  if ($mentions("%lends Date") && kind === "Date") $lendAll(prototype, "Date");
  if ($mentions("%lends RegExp") && kind === "RegExp") $lendAll(prototype, "RegExp");
  if ($mentions("%lends Promise") && !$mentions("%heirs") && kind === "Promise") $lendAll(prototype, "Promise");
  if ($mentions("%heirs") && kind === "Promise") for (const name of ["then", "catch", "finally"]) prototype.$lend(name, $memberBy(kind, name, (self, all) => $onHeir(name, self, all)));
  if ($mentions("iterator") && $mentions("%lends Array") && kind === "Array") $lendMember(prototype, "@@iterator", $$member("values", "Array"));
  if ($mentions("iterator") && $mentions("%lends Map") && kind === "Map") $lendMember(prototype, "@@iterator", $$member("entries", "Map"));
  if ($mentions("iterator") && $mentions("%lends Set") && kind === "Set") $lendMember(prototype, "@@iterator", $$member("values", "Set"));
  if ($mentions("iterator") && $mentions("%lends $View") && kind === "$View" && prototype.$parent === root) $lendMember(prototype, "@@iterator", $$member("values", "$View"));
  if ((($mentions("iterator") && $mentions("%lends string")) || $mentions("%wraps")) && kind === "string") prototype.$lend($$wellKnown("@@iterator"), $memberBy(kind, "@@iterator", self => $iteratorOfAny($$textToUse(self), true)));
  if ($mentions("toPrimitive") && $mentions("%lends Date") && kind === "Date") $lendMember(prototype, "@@toPrimitive", $knownMember(kind, "@@toPrimitive") ?? $memberBy(kind, "@@toPrimitive", (self, all) => primitiveAsDates(self, all)));
  if ($mentions("%protocols") && $mentions("%lends RegExp") && kind === "RegExp") for (const name of ["@@match", "@@matchAll", "@@replace", "@@search", "@@split"]) $lendMember(prototype, name, memberOfPatterns(name));
  if ($mentions("unscopables") && kind === "Array") prototype.$lend($$wellKnown("@@unscopables"), unscopables());
  if (!$mentions("%wraps") || !isOfPrimitives(kind)) return;
  prototype.$lend("valueOf", $knownMember(kind, "valueOf") ?? $memberBy(kind, "valueOf", self => $workedOn(kind, self)));
  prototype.$lend("toString", $knownMember(kind, "toString") ?? $memberBy(kind, "toString", (self, all) => (all.at(0) === undefined ? $stringOf($workedOn(kind, self)) : $workedOn(kind, self).toString(all[0]))));
  if (kind !== "symbol") return;
  $lendGetter(prototype, "description", $memberBy(kind, "get description", self => ($workedOn(kind, self, "get description") as Symbol).description));
  prototype.$lend($$wellKnown("@@toPrimitive"), $memberBy(kind, "@@toPrimitive", self => $workedOn(kind, self)));
}

function primitiveAsDates(self: unknown, all: $Placed<unknown[]>): unknown {
  const hint = all.at(0);
  if (!isObject(self)) throw new TypeError("Date.prototype[Symbol.toPrimitive] expected |this| to be an object.");
  if (hint !== "number" && hint !== "string" && hint !== "default") throw new TypeError(all.length === 0 ? "Date.prototype[Symbol.toPrimitive] expected a first argument." : typeof hint !== "string" ? "Primitive hint is not a string." : "Expected primitive hint to match one of 'default', 'number', 'string'.");
  for (const name of hint === "number" ? ["valueOf", "toString"] : ["toString", "valueOf"]) {
    const f = !(self instanceof Date) ? self[name] : name === "valueOf" ? $methodAside(self, "valueOf") : $methodAside(self, "toString");
    if (self instanceof Date && f === undefined) return !$hasMember(self, "getTime") ? check(false) : name === "valueOf" ? self.getTime() : self.toString();
    const result = typeof f === "function" ? $call0(f, self) : self;
    if (!isObject(result)) return result;
  }
  throw new TypeError("No default value");
}

function memberOfPatterns(name: string): unknown {
  return $knownMember("RegExp", name) ?? $memberBy("RegExp", name, (self, all) => byPattern(name, self, all));
}

function byPattern(name: string, self: unknown, all: $Placed<unknown[]>): unknown {
  if (!isObject(self)) throw new TypeError("RegExp.prototype." + name + " requires that |this| be an Object");
  const it = $workedOn("RegExp", self) as RegExp, text = $textOf(all.at(0));
  if (name === "@@match" || name === "@@search") return name === "@@match" ? text.match(it) : text.search(it);
  if (name === "@@replace") return text.replace(it, all.at(1));
  const own = libraryClass("RegExp").self, maker = self.constructor, kind = maker === own ? own : (maker[$$wellKnown("@@species")] ?? own), flags = it.flags + (name === "@@split" && !it.sticky ? "y" : "");
  const made = kind === own ? new RegExp(it.source, flags) : ($workedOn("RegExp", $new(kind, self, flags)) as RegExp);
  check(name === "@@split" ? made.sticky : made.global);
  if (name === "@@split") return text.split(new RegExp(made.source, made.flags.replace("y", "")), all.at(1));
  made.lastIndex = it.lastIndex;
  return text.matchAll(made);
}

let hiddenFromWith: $Record<unknown> | null = null;

function unscopables(): $Record<unknown> {
  if (hiddenFromWith !== null) return hiddenFromWith;
  const made = (hiddenFromWith = new $Record<unknown>());
  made.$makeBare();
  for (const name of "at copyWithin entries fill find findIndex findLast findLastIndex flat flatMap includes keys toReversed toSorted toSpliced values".split(" ")) made.$set(name, true);
  return made;
}

function isOfPrimitives(kind: string): boolean {
  return " string number boolean bigint symbol ".includes(" " + kind + " ");
}

let hasWrappers = false;

/** `Object(x)` */
export function $$wrapped(x: unknown): unknown {
  if (x == null || isObject(x)) return x ?? new $Record<unknown>();
  check($mentions("%wraps"));
  const made = new $Record<unknown>(2);
  hasWrappers = true;
  made.$parent = libraryClass(makerCalled(x)).prototype;
  made.$defineAt(specialFor("@@#primitive"), x);
  if (typeof x !== "string") return made;
  for (let i = 0; i < x.length; i++) made.$fix(i, x[i], FIXED | STAYS);
  made.$fix("length", x.length, HIDDEN | FIXED | STAYS);
  return made;
}

let everything: $Record<unknown> | null = null;

/** `this` in code that is not strict. Nothing can be asked of what stands for the global object. */
export function $$objectFor(x: unknown, all: unknown): unknown {
  if (x != null) return x instanceof $Record ? x : $$wrapped(x);
  if (all !== undefined) return all;
  if (everything === null) (everything = new $Record<unknown>(0)).$makeOpaque(), everything.$guard("?");
  return everything;
}

/** `x[key]`, or EMPTY if that is as the library has it */
export function $wayOf(x: unknown, key: Symbol): unknown | Empty {
  if (recordOf(x) !== null || $isAllItsOwn(x)) return x[key];
  return $isAside(x, key) && !isLent($beyond(x, key)) ? $beyond(x, key) : EMPTY;
}

/** The library has no methods for it. */
export function $isAllItsOwn(x: unknown): boolean {
  return x instanceof $Record || $isHeld(x) || isProxy(x);
}

export function $mustBeNoHeir(x: unknown, name: string): void {
  check((name !== "split" && name !== "matchAll") || $lookAside(x) === null || [$lookAside(x)!.$parent, twinned.get($lookAside(x)!.$parent!)].includes(libraryClass("RegExp").prototype));
}

function mustBeCallable(f: unknown): unknown {
  if (typeof f !== "function") throw new TypeError($unknownMessage());
  return f;
}

/** The callback of `list.map(f, on)` */
export function $boundOn(f: unknown, on: unknown): unknown {
  return typeof f !== "function" || on === undefined ? f : $bindTo(f, [on]);
}

export function $bindTo(f: unknown, all: unknown[]): unknown {
  if (typeof f !== "function") throw new TypeError("|this| is not a function inside Function.prototype.bind");
  const isPlain = $isPlainFunction(f) && !given.has(f), statics = new $Record<unknown>(2), made = new $Open(isPlain ? "" : $nameNow(f), 0, null, false, statics);
  made.isLate = isPlain;
  made.boundTo = f;
  made.boundOn = all.at(0);
  if (all.length > 1) made.first = all.slice(1);
  statics.$parent = isPlain ? aboveFunction(f) : asParent(Object.getPrototypeOf(f));
  if (isPlain) statics.$fix("length", LENGTH_OF_BOUND, HIDDEN | RUNS), statics.$fix("name", NAME_OF_BOUND, HIDDEN | RUNS);
  else statics.$fix("length", lengthOfBound(made.self), HIDDEN | FIXED), statics.$fix("name", nameOfBound(made.self), HIDDEN | FIXED);
  return made.self;
}

function lengthOfBound(f: unknown): unknown {
  const it = $openIn(f)!, length = it.boundTo.length;
  return typeof length === "number" ? Math.max(Math.trunc(length) - (it.first?.length ?? 0), 0) || 0 : 0;
}

function nameOfBound(f: unknown): unknown {
  return "bound " + $openIn(f)!.$called;
}

/** It looks like a value, which is found out if somebody asks. */
class Late extends Accessor {}

const owners = new $Ties<unknown>(), proxied = new $Ties<$Record<unknown>>(), targets = new $Ties<$Open>();

const ofLists = new Map<unknown, $Shared<$Record<unknown>>>();

function forEmptyList(x: unknown): $Record<unknown> {
  const known = ofLists.get(x), length = (): unknown => (check(x.length === 0), 0);
  if (known !== undefined) return known;
  const made: $Shared<$Record<unknown>> = new $Record<unknown>(1);
  made.$fix("length", new Live(length, undefined), HIDDEN | RUNS | STAYS);
  made.$parent = sideFor(x);
  length();
  ofLists.set(x, made);
  return made;
}

/** What holds the properties of a prototype */
function asParent(x: unknown): $Record<unknown> | null {
  if (x === null || x instanceof $Record) return x;
  let made: $Record<unknown> | undefined = isProxy(x) ? proxied.get(x) : undefined;
  if (made !== undefined) return made;
  if (isProxy(x)) {
    made = new $Record<unknown>(0);
    made.$makeBare();
    made.$standFor(x);
    proxied.set(x, made);
  } else if (recordOf(x) !== null) {
    made = allOf(x);
  } else if ($is<$Placed<unknown[]>>(x)) {
    made = forEmptyList(x);
  } else if ($typeof(x) !== "function") {
    check(HAVE_NOTHING.includes(" " + makerCalled(x) + " "));
    made = sideFor(x);
  } else {
    made = $propertiesOf(x);
    for (const key of ["length", "name"]) if (made.$flagsOf(key) >= 0 && made.$rawOf(key) instanceof Late) made.$settleLate(key, x[key]);
  }
  owners.set(made, x);
  return made;
}

function staticsOf(open: $Open): $Record<unknown> {
  owners.set(open.statics, open.self);
  return open.statics;
}

function ownerOf(holder: $Record<unknown> | null): unknown {
  return holder === null || holder === root ? holder : (owners.get(holder) ?? holder);
}

function targetFor(x: unknown): $Open {
  let made = $openIn(x) ?? targets.get(x);
  if (made !== undefined && (made.prototype !== null || made.boundTo === undefined)) return made;
  made = new $Open("", 0, null, true, root);
  made.self = x;
  targets.set(x, made);
  return made;
}

export function $isMaker(f: unknown): boolean {
  return typeof f === "function" && (!$isHeld(f) || $canMake(f));
}

/** `Reflect.construct` */
export function $constructed(f: unknown, args: $Placed<unknown[]>, asked: unknown): unknown {
  if (asked === f) return $newOf(f, args);
  if (!$isHeld(asked) || !$canMake(asked)) $noConstructor();
  return $openIn(f) === null ? madeBy(f, args, asked, null) : $openIn(f)!.$new(args, targetFor(asked));
}

function aboveFunction(f: unknown): $Record<unknown> | null {
  const sort = $mentions("async") || $mentions("function*") ? $sortOf(f) : "Function";
  return sort === "Function" ? functions : libraryClass(sort).prototype;
}

let functions: $Record<unknown> | null = null;
let isComplete = false, asksPlainly: unknown = undefined;
const ofLibrary = new Map<string, $Open>();

export function $fillFrom<T>(made: $Record<unknown>, from: T): void {
  $eachField(from, (key, value) => made.$set(key, value));
}

const SHOWN_AS_CLASSES = " Object Function Number String Boolean Symbol BigInt Date RegExp Map Set WeakMap WeakSet WeakRef ArrayBuffer DataView Buffer URL URLSearchParams ";

function libraryClass(name: string): $Open {
  const known = ofLibrary.get(name);
  if (known !== undefined) return known;
  if ($isOpened() && (name.endsWith("Error") || name === "DOMException")) return errorClass(name);
  const prototype = name === "Object" ? root! : name === "Function" ? functions! : new $Record<unknown>(1), made = new $Open(name, lengthOfClass(name), prototype, false);
  ofLibrary.set(name, made);
  if (lengthOfClass(name) < 0) made.statics.$withhold("length");
  if (name.endsWith("Function") && name !== "Function") {
    prototype.$parent = functions;
    prototype.$fix("constructor", made.self, HIDDEN | FIXED);
    if (name !== "AsyncFunction" && $mentions("%iterators")) prototype.$fix("prototype", libraryClass(name.slice(0, -8)).prototype, HIDDEN | FIXED);
    else if (name !== "AsyncFunction") prototype.$withhold("prototype");
    prototype.$fix($$wellKnown("@@toStringTag"), name, HIDDEN | FIXED);
    made.statics.$parent = staticsOf(libraryClass("Function"));
    made.shell = made;
    return made;
  }
  const up = parentOf(name) === "" ? null : libraryClass(parentOf(name));
  if (up !== null) (prototype.$parent = up.prototype), (made.statics.$parent = staticsOf(up));
  if (name === "TypedArray") made.statics.$fix("length", 0, HIDDEN | FIXED), (made.test = (x: unknown): boolean => isBelow(x, prototype));
  if (name.endsWith("Generator")) prototype.$fix("constructor", libraryClass(name + "Function").prototype, HIDDEN | FIXED);
  if (name === "AsyncIterator") prototype.$delete("constructor");
  if (" Symbol BigInt Map Set WeakMap WeakSet WeakRef Promise ArrayBuffer DataView ".includes(" " + name + " ")) prototype.$fix($$wellKnown("@@toStringTag"), name, HIDDEN | FIXED);
  if (isAskedForMaker(standardKind(name))) prototype.$fix("constructor", made.self, HIDDEN | FIXED);
  const listed = parentOf(name) !== "TypedArray" ? standardKind(name) : name === "Uint8Array" ? "$Bytes" : "$Items";
  if (parentOf(name) === "TypedArray") for (const each of [prototype, made.statics]) each.$fix("BYTES_PER_ELEMENT", name.includes("64") ? 8 : name.includes("32") ? 4 : name.includes("16") ? 2 : 1, HIDDEN | FIXED | STAYS);
  if (name !== "Object" && name !== "Function") prototype.$lacksOnly(listed), prototype.$guard(standardKind(name)), lendTo(prototype, standardKind(name));
  if (name === "Uint8Array") for (const [each, value] of ofBytes) prototype.$lend(each, value);
  if (name === "TypedArray") {
    made.make = made.call = (): unknown => {
      throw new TypeError("%TypedArray% should not be called directly");
    };
  }
  if (($mentions("species") || ($mentions("%protocols") && name === "RegExp")) && " Array Map Set Promise RegExp ArrayBuffer $View ".includes(" " + listed + " ")) made.statics.$fix($$wellKnown("@@species"), new Accessor(native(root!, "__proto__", 0, self => self), undefined), HIDDEN | RUNS);
  made.statics.$lacksOnly((standardKind(name) === "$View" ? listed : name) + ".");
  made.statics.$standAt(name + ".");
  return made;
}

function lengthOfClass(name: string): number {
  if (name === "Date") return 7;
  if (standardKind(name) === "$View" || name === "Buffer" || name === "SuppressedError") return 3;
  if (" File AggregateError RegExp ".includes(" " + name + " ")) return 2;
  if (name.endsWith("Error") || name.endsWith("Function") || " URL Event ArrayBuffer DataView Boolean Number String BigInt Object Array Promise WeakRef ".includes(" " + name + " ")) return 1;
  return " Map Set WeakMap WeakSet Symbol Iterator DOMException Blob Headers URLSearchParams TextDecoder TextEncoder AbortController AbortSignal EventTarget ".includes(" " + name + " ") ? 0 : -1;
}

function parentOf(name: string): string {
  if (standardKind(name) === "$View") return name === "TypedArray" ? "" : "TypedArray";
  if (name.endsWith("Generator")) return name.slice(0, -9) + "Iterator";
  return name === "Buffer" ? "Uint8Array" : name === "AbortSignal" ? "EventTarget" : name === "File" ? "Blob" : name !== "Event" && name.endsWith("Event") ? "Event" : "";
}

/** `$site` is above 0 for a function of the program, and 0 where it is not known. */
const KIN = "|Array Iterator|Map Iterator|Set Iterator|String Iterator|RegExp String Iterator|Iterator Helper|Iterator|URLSearchParams Iterator|Headers Iterator|FormData Iterator";
/** Loops do not ask them. */
const OF_KIN = "kin";
const kin = new Map<i32, $Record<unknown>>(), starters = new Map<i32, unknown>();

function siteOf(x: unknown): i32 {
  return $asMade(x, (it): i32 => ($hasMember(it, "$site") ? it.$site : 0));
}

export function $tagOfSite(site: i32, name: string): string {
  check(site !== 0);
  return site > 0 ? name : KIN.split("|")[-site];
}

export function $$notDirectly(): unknown {
  throw new TypeError("Iterator cannot be constructed directly");
}

export function $$isIterator(x: unknown): boolean {
  return makerCalled(x) === "Generator";
}

function ofSite(site: i32, name: string): $Record<unknown> {
  let made = kin.get(site);
  if (made !== undefined) return made;
  made = new $Record<unknown>(3);
  made.$parent = libraryClass(site > 0 ? name : "Iterator").prototype;
  made.$guard(name);
  const next = $$member("next", "Generator");
  if (site < 0) made.$lend("next", $memberBy(name + site, "next", self => (siteOf(self) === site ? $call0(next, self) : mustBeCallable(undefined))));
  if (site === -6 || site === -7) made.$lend("return", $$member("return", "Generator"));
  if (site < 0) $lendMember(made, "@@toStringTag", $tagOfSite(site, name));
  if (site < 0) made.$guard(OF_KIN);
  kin.set(site, made);
  return made;
}

/** Each kind of iterator has a `next` of its own. */
export function $nextIn(x: unknown, usual: unknown): unknown {
  return siteOf(x) < 0 ? ofSite(siteOf(x), "Generator").$rawOf("next") : usual;
}

/** All functions that are written in one place would share it. */
function startedBy(f: unknown): unknown {
  const site = $siteOfHeld(f);
  check(site > 0 && (starters.get(site) ?? f) === f);
  starters.set(site, f);
  return ofSite(site, $sortOf(f).slice(0, -8));
}

/** The prototype that an object of the library has been made with */
function madeAfter(x: unknown, name: string): $Record<unknown> | null {
  if ($mentions("%iterators") && name.endsWith("Generator")) return check(siteOf(x) !== 0), ofSite(siteOf(x), name);
  return name === "Object" ? root : libraryClass(name).prototype;
}

function errorClass(name: string): $Open {
  const prototype = new $Record<unknown>(4), made = new $Open(name, lengthOfClass(name), prototype, false);
  ofLibrary.set(name, made);
  made.shell = made;
  if ($mentions("prepareStackTrace") && name === "Error") prepares = native(made.statics, "prepareStackTrace", 2, (self, e): unknown => $textOf(e) + "\n    at <anonymous>");
  made.statics.$standAt(name + ".");
  prototype.$delete("constructor");
  if (name === "Error") {
    native(prototype, "toString", 0, self => {
      const title = $textOf(self.name ?? "Error"), message = $textOf(self.message ?? "");
      return message === "" || title === "" ? title + message : title + ": " + message;
    });
  } else {
    const base = ofLibrary.get("Error") ?? errorClass("Error");
    made.base = base.self;
    made.isDerived = true;
    prototype.$parent = base.prototype;
    made.statics.$parent = staticsOf(base);
  }
  prototype.$hide("name", name);
  prototype.$hide("message", "");
  prototype.$hide("constructor", made.self);
  return made;
}

export function $$noteStack(x: unknown): void {
  if (!isObject(x)) throw new TypeError($unknownMessage());
  if (x instanceof Error && !($mentions("prepareStackTrace") && $isOpened())) return;
  if (x instanceof Error) return x.$place(), x.$more.$hide("stack", $stackFor(x, x.$head()));
  check(!isProxy(x) && holderOf(x).$isOpen);
  for (const key of ["originalLine", "originalColumn"]) holderOf(x).$blur(key);
  holderOf(x).$hide("stack", $stackFor(x, "Error"));
}

let prepares: unknown, isPreparing = false;

function placeInStack(): unknown {
  const made = new $Record<unknown>();
  for (const name of "getThis getTypeName getFunction getFunctionName getMethodName getFileName getLineNumber getColumnNumber getEvalOrigin getScriptNameOrSourceURL getPromiseIndex".split(" ")) native(made, name, 0, (): unknown => (name === "getThis" || name === "getFunction" || name === "getEvalOrigin" || name === "getFileName" ? undefined : null));
  for (const name of "isToplevel isEval isNative isConstructor isAsync isPromiseAll".split(" ")) native(made, name, 0, (): unknown => name === "isToplevel");
  native(made, "toString", 0, (): unknown => "<anonymous>");
  return made;
}

/** The places are not known. */
export function $stackFor(x: unknown, head: string): unknown {
  const own = $mentions("prepareStackTrace") ? ofLibrary.get("Error")?.statics.$own("prepareStackTrace") : undefined;
  if (typeof own !== "function" || own === prepares || isPreparing) return head + "\n    at <anonymous>";
  const all: $Placed<unknown[]> = [];
  for (let i = 0; i < 4; i++) all.push(placeInStack());
  isPreparing = true;
  try {
    return $call2(own, ofLibrary.get("Error")!.self, x, all);
  } finally {
    isPreparing = false;
  }
}

export function $prototypeOfErrors(name: string): $Record<unknown> | null {
  return (ofLibrary.get(name) ?? errorClass(name)).prototype;
}

/** Where the properties are */
function recordOf(x: unknown): $Record<unknown> | null {
  return x instanceof $Record ? x : $isOpened() && x instanceof Error ? x.$more : null;
}

/** With what an error gets when it is first asked */
function allOf(x: unknown): $Record<unknown> {
  if ($isOpened() && x instanceof Error) x.$place();
  return recordOf(x)!;
}

function isOfErrors(it: $Record<unknown> | null): boolean {
  const errors = $isOpened() ? ofLibrary.get("Error")?.prototype : undefined;
  return errors != null && it !== null && (it === errors || leadsTo(it, errors));
}

/** It is no error, and has the prototype of one. */
export function $poses(x: $Record<unknown>): boolean {
  return isOfErrors(x);
}

function begin(): void {
  const all = (root = new $Record<unknown>(12)), calls = (functions = new $Record<unknown>(10)), face = new $Open("", 0, null, false, calls);
  face.native = () => undefined;
  owners.set(calls, face.self);
  calls.$fix("length", 0, HIDDEN | FIXED);
  calls.$fix("name", "", HIDDEN | FIXED);
  native(calls, "toString", 0, self => $sourceOf(mustBeCallable(self)));
  if ($mentions("apply") || $mentions("Proxy()")) native(calls, "apply", 2, (self, on, args) => $callAll(mustBeCallable(self), on, $argumentsIn(args)));
  else calls.$withhold("apply");
  if ($mentions("call") || $mentions("Proxy()")) ofFunctions("call", 1, (self, args) => $callWith(mustBeCallable(self), args));
  else calls.$withhold("call");
  if ($mentions("bind") || $mentions("Proxy()")) ofFunctions("bind", 1, (self, args) => $bindTo(self, args));
  else calls.$withhold("bind");
  calls.$withhold("arguments");
  calls.$withhold("caller");
  libraryClass("Function").test = (x: unknown): boolean => isBelow(x, calls);
  if ($mentions("hasInstance") || $mentions("Proxy()")) calls.$fix($$wellKnown("@@hasInstance"), (asksPlainly = native(new $Record<unknown>(), "[Symbol.hasInstance]", 1, (self, x) => isInstance(self, x))), HIDDEN | FIXED | STAYS);
  native(all, "toString", 0, self => $$tagOf(self));
  native(all, "toLocaleString", 0, self => $textOf(self));
  native(all, "valueOf", 0, self => self);
  native(all, "hasOwnProperty", 1, (self, key) => $has(self, $keyOf(key)));
  native(all, "propertyIsEnumerable", 1, (self, key) => (self instanceof $Record || $typeof(self) === "function" || $isOwnAside(self, key) ? (holderOf(self).$flagsOf($keyOf(key)) & (HIDDEN | ~FLAGS)) === 0 : typeof key !== "symbol" && Object.keys(self).includes($textOf(key))));
  native(all, "isPrototypeOf", 1, (self, other) => isBelow(other, self instanceof $Record || $typeof(self) === "function" || isProxy(self) ? asParent(self) : null));
  if ($mentions("__defineGetter__")) native(all, "__defineGetter__", 2, (self, key, f) => holderOf(self).$defineAccessor($keyOf(key), mustBeCallable(f), undefined));
  else all.$withhold("__defineGetter__");
  if ($mentions("__defineSetter__")) native(all, "__defineSetter__", 2, (self, key, f) => holderOf(self).$defineAccessor($keyOf(key), undefined, mustBeCallable(f)));
  else all.$withhold("__defineSetter__");
  if ($mentions("__lookupGetter__")) native(all, "__lookupGetter__", 1, (self, key) => accessorIn(self, $keyOf(key))?.get);
  else all.$withhold("__lookupGetter__");
  if ($mentions("__lookupSetter__")) native(all, "__lookupSetter__", 1, (self, key) => accessorIn(self, $keyOf(key))?.set);
  else all.$withhold("__lookupSetter__");
  all.$fix("__proto__", new Accessor(native(all, "__proto__", 0, self => Object.getPrototypeOf(self)), native(all, "__proto__", 1, (self, to) => void ((to === null || isObject(to)) && Object.setPrototypeOf(self, to)))), HIDDEN | RUNS);
  const made = libraryClass("Object");
  all.$fix("constructor", made.self, HIDDEN | FIXED);
  made.make = made.call = (x?: unknown): unknown => $$wrapped(x);
  made.test = (x: unknown): boolean => isBelow(x, all);
  isComplete = true;
}
begin();

function late(find: Own<(self: unknown, a: unknown, b: unknown) => unknown>): Late {
  return new Late(native(root!, "__proto__", 0, find), undefined);
}

const LENGTH_OF_BOUND = late(self => lengthOfBound(self)), NAME_OF_BOUND = late(self => nameOfBound(self));
const LENGTH_AS_WRITTEN = late(self => self.length), NAME_AS_WRITTEN = late(self => self.name);

function accessorIn(x: unknown, key: string | number | Symbol): Accessor | null {
  const found = (x as $Record<unknown>).$holderOf(key)?.$rawOf(key);
  return found instanceof Accessor ? found : null;
}

function leadsTo(from: $Record<unknown>, to: unknown): boolean {
  for (let o = from.$parent; o !== null; o = o.$parent) {
    if (o === to) return true;
    if ($mentions("Proxy()") && o.$through !== undefined) return isBelow(o.$through, to as $Record<unknown> | null);
  }
  return false;
}

/** `to` is among the prototypes of `x`. */
function isBelow(x: unknown, to: $Record<unknown> | null): boolean {
  if (to === null || !isObject(x)) return false;
  if (isProxy(x)) {
    const next = asParent($trapsOf(x)!.above());
    return next !== null && (next === to || isBelow(ownerOf(next), to));
  }
  const from = recordOf(x) ?? $openIn(x)?.statics ?? given.get(x) ?? $lookAside(x);
  if (from !== null) return leadsTo(from, to);
  return to === root || ($typeof(x) === "function" ? to === functions || to === aboveFunction(x) : to.$guards !== "" && (to === nearestFor(x) || leadsTo(nearestFor(x), to)));
}

export function $$mustBeEnough(given: number, wanted: number): void {
  check(given >= wanted);
}

export function $$library(name: string, length: number, make: unknown, call: unknown, test: unknown, statics: unknown, fill?: unknown): unknown {
  const made = libraryClass(name);
  if (made.isKnown) return made.self;
  made.isKnown = true;
  made.make ??= make;
  made.call ??= call;
  made.test ??= test;
  made.fill = fill;
  made.statics.$fix("length", length, HIDDEN | FIXED);
  if (parentOf(name) === "TypedArray") {
    const shared = new $Record<unknown>();
    for (const key of ["of", "from"]) shared.$define(key, (statics as $Record<unknown>).$get(key)), (statics as $Record<unknown>).$delete(key);
    shared.$furnishWhereLacked(libraryClass("TypedArray").statics, "TypedArray.", false);
  }
  (statics as $Record<unknown>).$furnishWhereLacked(made.statics, name + ".", false);
  return made.self;
}

function flagsInLibrary(key: string, value: unknown): i32 {
  if (key === "poolSize" || key === "stackTraceLimit") return 0;
  return typeof value === "number" || typeof value === "symbol" ? HIDDEN | FIXED | STAYS : HIDDEN;
}

function orphan(): $Record<unknown> {
  const made = new $Record<unknown>();
  made.$parent = null;
  return made;
}

export const $$heirs: unknown = orphan();

const namespaces = new Map<string, unknown>();

export function $$namespace(name: string, isWhole: boolean, make: () => unknown): unknown {
  if (namespaces.has(name)) return namespaces.get(name);
  const made = new $Record<unknown>(8);
  (make() as $Record<unknown>).$hideWhereLacked(made);
  if (isWhole) made.$fix($$wellKnown("@@toStringTag"), name, HIDDEN | FIXED);
  else made.$makeOpaque();
  namespaces.set(name, made);
  return made;
}


/** `x[Symbol.iterator]` of what the library has made */
export function $iteratorMaker(x: unknown): unknown {
  const made = standardKind(makerCalled(x)), kind = made === "Buffer" ? "$View" : made === "Generator" ? "Iterator" : made;
  const name = " Array $View Set ".includes(" " + kind + " ") ? "values" : " Map URLSearchParams Headers FormData ".includes(" " + kind + " ") ? "entries" : "@@iterator";
  return $knownMember(kind, name) ?? $memberBy(kind, name, (self, all) => (check(kind === "Iterator" || kind === standardKind(makerCalled(self)).replace("Buffer", "$View")), $iteratorOfAny(self, true)));
}

function* itemsLike(x: unknown): Generator<unknown> {
  for (let i = 0; i < $wholeFor(x.length); i++) yield x[i];
}

let goesThrough: unknown, forbids: Accessor | null = null;

export function $$thisInPattern(): void {
  $refuse("A pattern among parameters that say 'this'");
}

export function $$tied(): void {
  $refuse("These arguments go with the parameters");
}

export function $$tie(given: unknown, at: int, get: unknown, set: unknown): void {
  if (given instanceof $Record && at < given.$get("length")) given.$fix(at, new Live(get, set), RUNS);
}

export function $$arguments(all: unknown[]): unknown {
  const made = new $Record<unknown>(4);
  const refuse = (): unknown => {
    check(!$mentions("%sloppy"));
    throw new TypeError("Unable to access callee of strict mode function");
  };
  for (let i = 0; i < all.length; i++) made.$define(i, all[i]);
  made.$hide("length", all.length);
  made.$fix("callee", (forbids ??= new Accessor(refuse, refuse)), HIDDEN | STAYS | RUNS);
  made.$hide($$wellKnown("@@iterator"), (goesThrough ??= native(new $Record<unknown>(), "values", 0, self => staying(itemsLike(self)))));
  made.$defineAt(specialFor("@@#arguments"), true);
  return made;
}

function staying(made: Generator<unknown>): unknown {
  made.$staysOpen = true;
  return made;
}

export function $$assignAll(all: unknown[]): unknown {
  const first = all.at(0);
  if (first == null) throw new TypeError("Object.assign requires that input parameter not be null or undefined");
  const to = $$wrapped(first);
  for (let i = 1; i < all.length; i++) {
    const from = all[i];
    if (to instanceof $Record) to.$assign(from);
    else $eachProperty(from, (key, value) => void (to[key] = value));
    if (!(to instanceof $Record && from instanceof $Record) && isObject(from)) (recordOf(from) ?? $openIn(from)?.statics ?? given.get(from) ?? $lookAside(from))?.$eachSymbol((key, value) => void (to[key] = value));
  }
  return to;
}

export function $applyWith(f: unknown, all: unknown[]): unknown {
  return $callAll(f, all.at(0), $argumentsIn(all.at(1)));
}

export function $argumentsIn(x: unknown): $Placed<unknown[]> {
  const all = $listLike(x);
  $mayBeArguments(all.length);
  return all;
}

/** What `apply` hands on */
export function $listLike(x: unknown): $Placed<unknown[]> {
  if ($is<$Placed<unknown[]>>(x)) return x as $Placed<unknown[]>;
  if (x != null && !isObject(x)) throw new TypeError("second argument to Function.prototype.apply must be an Array-like object");
  const all: $Placed<unknown[]> = [];
  for (let i = 0, count = x == null ? 0 : $wholeFor(x.length); i < count; i++) all.push(x[i]);
  return all;
}

export function $itemsLike(x: unknown): $Placed<unknown[]> {
  const all: $Placed<unknown[]> = [];
  for (let i = 0, count = $wholeFor(x.length); i < count; i++) all.push(x[i]);
  return all;
}

export function $$listLike(x) {
  if ($kindOf(x) === $Kind.List || $kindOf(x) === $Kind.Typed) return x;
  return $listLike(x);
}

function* counted(x: unknown, count: int): Generator<unknown> {
  for (let i = 0; i < count; i++) yield x[i];
}

function toCollect(x: unknown): unknown {
  if (x == null) throw new TypeError("Array.from requires an array-like object - not null or undefined");
  if ($is<$Placed<unknown[]>>(x) || typeof x === "string") return x;
  const way = $bySymbol(x, "@@iterator");
  if (way == null) return counted(x, $wholeFor(x.length));
  return (x instanceof $Record || isProxy(x)) && typeof way === "function" ? $cursorIn($call0(way, x)) : x;
}

/** What `Array.from` goes through */
export function $$toCollect(x) {
  if ($kindOf(x) === $Kind.List || $kindOf(x) === $Kind.Typed || $kindOf(x) === $Kind.Map || $kindOf(x) === $Kind.Set || $hasMember(x, "$next") || (!$isDynamic(x) && typeof x === "string")) return x;
  return toCollect(x);
}

export function $$withThis(f: unknown, self: unknown): unknown {
  return typeof f !== "function" ? f : (a?: unknown, b?: unknown): unknown => $call2(f, self, a, b);
}

export function $$mapper(f: unknown, self: unknown): unknown {
  if ($typeof(f) !== "function") throw new TypeError("Array.from requires that the second argument, when provided, be a function");
  return $$withThis(f, self);
}

export function $$enumChanges(): void {
  $refuse("A member of an enum is changed");
}

export function $$enumGrows(): void {
  if ($mentions("%mixed")) $leaveClosed("Code with types would not see what is added to an enum");
}

export function $$enumerate(into: unknown, name: string, value: unknown): void {
  (into as $Record<unknown>).$enumerate(name, value);
  if (typeof value !== "string") into[value] = name;
}

export function $$unset(): unknown {
  return $theHole();
}

export function $$ready(x: unknown, name: string): unknown {
  "use inline";
  if (isSameWord(x, $theHole())) isNotReady(name);
  return x;
}

export function $$readyToCount(x: unknown): void {
  if (isSameWord(x, $theHole())) $notYet("");
}

function isNotReady(name: string): never {
  throw new ReferenceError("Cannot access '" + name + "' before initialization.");
}

export function $$textFor(x: unknown): string {
  return $textOf(x);
}

export function $$textToUse(x: unknown): string {
  if (x == null) throw new TypeError($unknownMessage());
  return $textOf(x);
}

export declare function $$listToUse(x, isChanged): unknown;

export function $isPlainList(x: unknown): boolean {
  "use inline";
  return $is<$Placed<unknown[]>>(x) && $lookAside(x) === null;
}

export function $$likeList(x: unknown): unknown {
  return $listLike(x);
}

class Resource {
  constructor(
    readonly value: unknown,
    readonly method: unknown,
    readonly isWaitedFor: boolean,
    readonly isPromised: boolean,
  ) {}
}

class Resources {
  readonly all: Resource[] = [];
  error: unknown = undefined;
  hasFailed = false;
  needsPause = false;
  hasWaited = false;
}

export function $$resources(): unknown {
  return new Resources();
}

export function $$use(into: unknown, x: unknown, isWaitedFor: boolean): unknown {
  if (x == null) {
    if (isWaitedFor) (into as Resources).all.push(new Resource(undefined, undefined, true, false));
    return x;
  }
  if (!isObject(x)) throw new TypeError("Disposable value must be an object, null, or undefined");
  const waits = isWaitedFor ? $bySymbol(x, "@@asyncDispose") : undefined, method = waits ?? $bySymbol(x, "@@dispose");
  if (typeof method !== "function") throw new TypeError(method == null ? (isWaitedFor ? "@@asyncDispose and " : "") + "@@dispose must not be undefined or null" : (waits == null ? "@@dispose" : "@@asyncDispose") + " must be callable");
  (into as Resources).all.push(new Resource(x, method, isWaitedFor, isWaitedFor && waits == null));
  return x;
}

export function $$failed(of: unknown, error: unknown): void {
  const it = of as Resources;
  it.error = it.hasFailed ? $$suppressed(error, it.error) : error;
  it.hasFailed = true;
}

/** It throws what there is to throw after the last one. */
export function $$nextResource(of: unknown): unknown {
  const it = of as Resources;
  while (it.all.length > 0 && it.all[it.all.length - 1].method === undefined) it.all.pop(), (it.needsPause = true);
  const next = it.all.at(-1);
  if (it.needsPause && !it.hasWaited && next?.isWaitedFor !== true) return (it.needsPause = false), new Resource(undefined, undefined, true, false);
  if (next === undefined && it.hasFailed) throw it.error;
  it.hasWaited ||= next?.isWaitedFor === true;
  return it.all.pop();
}

export function $$disposeOf(x: unknown): unknown {
  const it = x as Resource;
  if (it.method === undefined || !it.isPromised) return it.method === undefined ? undefined : $call0(it.method, it.value);
  try {
    $call0(it.method, it.value);
  } catch (e) {
    if ($mentions("async")) return Promise.reject(e);
    throw e;
  }
  return undefined;
}

export function $$isWaitedFor(x: unknown): boolean {
  return (x as Resource).isWaitedFor;
}

function nameOfMaker<T>(it: T): string {
  return typeof it === "string" ? "String" : typeof it === "number" ? "Number" : typeof it === "boolean" ? "Boolean" : typeof it === "bigint" ? "BigInt" : $classNameOf(it) === "$GlobalRegExp" ? "RegExp" : $nameOfClass(it);
}

export function $constructorOf<T>(it: T): unknown {
  if ($sideOf(it) !== null) return $beyond(it, "constructor");
  if ($mentions("%iterators") && $hasMember(it, "$site")) return madeAfter(it, $classNameOf(it))!.$get("constructor");
  check(!$hasMember(it, "$next") && $kindOf(it) !== $Kind.Error);
  return libraryClass(nameOfMaker(it)).self;
}

export function $$class(name: string, length: number, isDerived: boolean, base: unknown): unknown {
  const prototype = new $Record<unknown>(8), made = new $Open(name, length, prototype, true);
  if (!isDerived) return made.self;
  if (base !== null && ($typeof(base) !== "function" || !$canMake(base))) throw new TypeError("The superclass is not a constructor.");
  const above = base === null ? null : base.prototype;
  if (above !== null && !isObject(above)) throw new TypeError("The value of the superclass's prototype property is not an object or null.");
  made.isDerived = true;
  made.base = base;
  made.shell = $openIn(base)?.shell ?? null;
  prototype.$inherit(above);
  if (prototype.$parent !== null && prototype.$parent.$guards !== "" && !isOfPrimitives(prototype.$parent.$guards) && prototype.$parent.$guards !== "Iterator") check(isOpenable(prototype.$parent.$guards)), prototype.$guard(prototype.$parent.$guards);
  if (base !== null) made.statics.$parent = asParent(base);
  return made.self;
}

export function $$keyFor(x: unknown): unknown {
  return $keyOf(x);
}

/** A function gets its name from a key that is only known now. */
export function $$calledBy(f: unknown, key: unknown, before: string): unknown {
  const name = typeof key !== "symbol" ? $textOf(key) : key.description === undefined ? "" : "[" + key.description + "]";
  $propertiesOf(f).$fix("name", before + name, HIDDEN | FIXED);
  return f;
}

export declare function $$hasBuffers(): boolean;
export declare function $$noteSource(c, from, to): void;

export function $wrote(c: unknown, text: string, from: number, to: number): void {
  const open = $openIn(c)!;
  open.text = text;
  open.begins = from;
  open.ends = to;
}

export function $$fill(c: unknown, members: $Record<unknown>, statics: $Record<unknown>, maker: unknown, fields: unknown, keys: string): void {
  const open = $openIn(c)!;
  open.names = atomsIn(keys);
  open.room = Math.min(open.names.length + ($openIn(open.base)?.room ?? 0), MOST);
  members.$hideIn(open.prototype!);
  statics.$hideIn(open.statics);
  open.maker = maker;
  if ($mentions("%$$target")) open.asks = maker !== undefined && $asksForTarget(maker);
  open.fields = fields;
}

/** A private member, or a field */
export function $$define(x: unknown, key, value: unknown): void {
  if (!(x instanceof $Record) && isProxy(x) && !key.startsWith("@@#")) $defineThrough(x, keyAt($atomOf(key)), described(value, 0));
  else (x instanceof $Record ? x : holderOf(x)).$defineAt($atomOf(key), value);
}

/** Of what a base class has returned */
export function $$defineOnce(x: unknown, key, value: unknown): void {
  if (privatesOf(x)?.$hasOwnAt($atomOf(key)) === true) throw new TypeError($unknownMessage());
  $$define(x, key, value);
}

export function $keyForPrivate(name: string): Symbol {
  return symbolOf(specialFor(name));
}

function privatesOf(x: unknown): $Record<unknown> | null {
  return recordOf(x) ?? $openIn(x)?.statics ?? given.get(x) ?? sides.get(x) ?? null;
}

function bearing(x: unknown, atom: i32, text: string): unknown {
  "use noinline";
  if (x != null && privatesOf(x)?.$hasOwnAt(atom) !== true) $lacksPrivate(text);
  return x;
}

export function $$bearing(x: unknown, key, text): unknown {
  "use inline";
  return x instanceof $Record && x.$bears($atomOf(key)) ? x : bearing(x, $atomOf(key), text);
}

/** `#x in` it */
export function $$bearingIf(x: unknown, key, text): unknown {
  return isObject(x) && privatesOf(x)?.$hasOwnAt($atomOf(key)) !== true ? new $Record<unknown>() : x;
}

export function $$brand(x: unknown, key, maker: unknown): void {
  if (holderOf(x).$hasOwnAt($atomOf(key))) throw new TypeError($unknownMessage());
  $$define(x, key, maker);
}

export function $$branded(x: unknown, key, maker: unknown, text): unknown {
  if (x != null && privatesOf(x)?.$ownAt($atomOf(key)) !== maker) $lacksPrivate(text);
  return x;
}

export function $$brandedIf(x: unknown, key, maker: unknown, text): unknown {
  return isObject(x) && privatesOf(x)?.$ownAt($atomOf(key)) !== maker ? new $Record<unknown>() : x;
}

/** A field that `$extend` has made */
export function $$initialize(x: unknown, key, value: unknown): void {
  "use inline";
  if (x instanceof $Record && x.$isOpen) x.$write($atomOf(key), value);
  else $$define(x, key, value);
}

export function $$defineBy(x: unknown, key: unknown, value: unknown): void {
  if (isProxy(x)) $defineThrough(x, typeof key === "symbol" ? key : $textOf(key), described(value, 0));
  else {
    const to = x instanceof $Record ? x : holderOf(x), plain = $keyOf(key);
    check(plain !== "prototype" || $typeof(x) !== "function");
    to.$mustGiveWay(plain);
    to.$define(plain, value);
  }
}

export function $$defineAccessor(x: unknown, key, get: unknown, set: unknown): void {
  (x instanceof $Record ? x : holderOf(x)).$defineAccessorAt($atomOf(key), get, set);
}

export function $$super<A extends unknown[]>(c: unknown, target: unknown, ...args: A): unknown {
  "use inline";
  return $openIn(c)!.$super(args, $mentions("construct") || $mentions("Proxy()") ? targetFor(target) : $openIn(target)!);
}

export function $$construct<A extends unknown[]>(c: unknown, target: unknown, ...args: A): unknown {
  return $openIn(c)!.$above(args, $mentions("construct") || $mentions("Proxy()") ? targetFor(target) : $openIn(target)!);
}

export function $$once(made: unknown, before: unknown): unknown {
  if (!isSameWord(before, $theHole())) throw new ReferenceError("'super()' can't be called more than once in a constructor.");
  return made;
}

export function $$equip(c: unknown, self: unknown): unknown {
  $openIn(c)!.$equip(self);
  return self;
}

export function $$self(x: unknown): unknown {
  "use inline";
  if (isSameWord(x, $theHole())) isNotMade();
  return x;
}

function isNotMade(): never {
  throw new ReferenceError("'super()' must be called in derived constructor before accessing |this| or returning non-object.");
}

export function $$returned(result: unknown, self: unknown, name: string): unknown {
  if (isObject(result)) return result;
  if (result !== undefined) throw new TypeError("Cannot return a non-object type in the constructor of a derived class" + (name === "" ? "" : " " + name) + ".");
  return $$self(self);
}

let targetNow: unknown = undefined;

/** `new.target`, which is asked for at the start of a function */
export function $$target(): unknown {
  const target = targetNow;
  targetNow = undefined;
  return target;
}

export function $mustMake(f: unknown, text: string): void {
  "use inline";
  if ($openIn(f)?.isClass !== true) mustBeMaker(f, text);
}

function mustBeMaker(f: unknown, text: string): void {
  const name = $openIn(f)?.makes === true ? "" : $openIn(f)?.name;
  if (isProxy(f) || ($isHeld(f) && $canMake(f) && name !== "Symbol" && name !== "BigInt")) return;
  if (text === "") $noConstructor();
  throw new TypeError((typeof f === "function" ? "function" : typeof f === "string" ? '"' + f + '"' : isObject(f) ? $nameOfClass(f) : String(f)) + " is not a constructor (evaluating '" + text + "')");
}

export function $mustHaveKeys(x: unknown, why: string): void {
  "use inline";
  if (!isObject(x)) throw new TypeError(why === "" ? $unknownMessage() : why);
}

export function $noConstructor(): never {
  throw new TypeError($unknownMessage());
}

/** `super[key]` in a member of `home` */
export function $$above(home: unknown, isStatic: boolean, self: unknown, key: unknown): unknown {
  const from = (home instanceof $Record ? home : isStatic ? $openIn(home)!.statics : $openIn(home)!.prototype!).$parent;
  if (from === null) throw new TypeError($unknownMessage());
  return from.$guards === "" ? from.$getFor($keyOf(key), self) : inherited(from, $keyOf(key), self);
}

export function $$setAbove(home: unknown, isStatic: boolean, self: unknown, key: unknown, value: unknown): unknown {
  const from = (home instanceof $Record ? home : isStatic ? $openIn(home)!.statics : $openIn(home)!.prototype!).$parent, name = $keyOf(key);
  if (from === null) throw new TypeError($unknownMessage());
  const holder = from.$holderOf(name), flags = holder === null ? 0 : holder.$flagsOf(name);
  if ((flags & RUNS) !== 0) return run(holder!.$rawOf(name), self, value), value;
  if ((flags & FIXED) !== 0 || !isObject(self)) $isReadonly();
  const own = holderOf(self).$flagsOf(name);
  if (own >= 0 && (own & (RUNS | FIXED)) !== 0) $isReadonly();
  holderOf(self).$fix(name, value, own < 0 ? 0 : own);
  return value;
}

export function $$calledOn<A extends unknown[]>(f: unknown, self: unknown, ...args: A): unknown {
  return $calledLoosely(f, args, self);
}

export function $new<A extends unknown[]>(f: unknown, ...args: A): unknown {
  "use inline";
  return $newOf(f, args);
}

export function $newOf<A extends unknown[]>(f: unknown, args: A): unknown {
  const open = $openIn(f);
  if (open === null) return madeBy(f, args, f, null);
  const made = open.$new(args, open);
  if (made instanceof $Record && made.$count > open.room) open.room = made.$count;
  return made;
}

function madeBy<A extends unknown[]>(f: unknown, args: A, target: unknown, prototype: $Record<unknown> | null): unknown {
  if (isProxy(f)) return $canMake(f) ? $trapsOf(f)!.construct(listOf(args), target) : $noConstructor();
  if (!$isHeld(f) || !$canMake(f)) $noConstructor();
  const self = new $Record<unknown>(), above = prototype ?? (target === f ? $givenTo(f, "prototype") : target.prototype);
  if (above !== null) self.$inherit(above);
  if ($mentions("%$$target") && $asksForTarget(f)) targetNow = target;
  const result = $calledLoosely(f, args, self);
  return isObject(result) ? result : self;
}

export function $instanceOf(x: unknown, f: unknown): boolean {
  const open = $openIn(f);
  if (open !== null && open.isClass && x instanceof $Record && !$mentions("hasInstance")) return leadsTo(x, open.prototype);
  if (!isObject(f)) throw new TypeError("Right hand side of instanceof is not an object");
  const own = isProxy(f) || ($mentions("hasInstance") && (open?.isClass !== false || open.ends > 0)) ? f[$$wellKnown("@@hasInstance")] : undefined;
  if (own != null && own !== asksPlainly) return $call1(mustBeCallable(own), f, x) ? true : false;
  return isInstance(mustBeCallable(f), x);
}

function isInstance(f: unknown, x: unknown): boolean {
  const open = $openIn(f);
  if (typeof f !== "function") return false;
  if (open !== null && open.boundTo !== undefined) return $instanceOf(x, open.boundTo);
  const hasMoved = $mentions("%$$standsFor") && open?.prototype != null && (recordOf(x) ?? $lookAside(x)) !== null;
  if (open !== null && open.test !== undefined && !isProxy(x) && !(x instanceof $Record) && !hasMoved) return $call1(open.test, undefined, x) === true;
  if (!isObject(x)) return false;
  const prototype = open?.prototype ?? f.prototype;
  if (!isObject(prototype)) throw new TypeError("instanceof called on an object with an invalid prototype property.");
  return (prototype instanceof $Record || $typeof(prototype) === "function" || isProxy(prototype)) && isBelow(x, asParent(prototype));
}

const given = new $Ties<$Record<unknown>>();

export function $holderOf(x: unknown): $Record<unknown> {
  return holderOf(x);
}

export function $propertiesOf(f: unknown): $Record<unknown> {
  const known = $openIn(f)?.statics ?? given.get(f);
  if (known !== undefined) return known;
  check($isPlainFunction(f));
  const made = new $Record<unknown>();
  made.$parent = aboveFunction(f);
  made.$fix("length", LENGTH_AS_WRITTEN, HIDDEN | RUNS);
  made.$fix("name", NAME_AS_WRITTEN, HIDDEN | RUNS);
  if ($canMake(f)) {
    const prototype = new $Record<unknown>();
    prototype.$fix("constructor", f, HIDDEN);
    made.$fix("prototype", prototype, HIDDEN | STAYS);
  } else if (made.$parent !== functions && $sortOf(f) !== "AsyncFunction") {
    if ($mentions("%iterators")) made.$fix("prototype", new Unlike((): unknown => startedBy(f), (): unknown => check(false)), HIDDEN | STAYS | RUNS);
    else made.$withhold("prototype");
  }
  given.set(f, made);
  return made;
}

function above<K>(from: $Record<unknown>, key: K): $Record<unknown> | null {
  for (let o: $Record<unknown> | null = from; o !== null && o !== functions; o = o.$parent) if (o.$hasOwn(key)) return o;
  return null;
}

function hasWay(f: unknown, key: string): boolean {
  const all = $openIn(f)?.statics ?? given.get(f);
  return all !== undefined && (above(all, key) !== null || !leadsTo(all, functions));
}

/** Its `call`, `apply` or `bind` is not that of all functions. */
export function $hasWay(f: unknown, key): boolean {
  "use inline";
  return mayHaveWays && hasWay(f, key);
}

export function $isCalledPlainly(f: unknown): boolean {
  "use inline";
  return $isPlainFunction(f) && !$hasWay(f, "call");
}

export function $givenTo<K>(f: unknown, written: K): unknown {
  const key = $keyOf(written), all = $openIn(f)?.statics ?? given.get(f);
  if (all !== undefined) return all.$getFor(key, f);
  if (!$isPlainFunction(f)) return check(key !== "name" && key !== "length"), functions!.$getFor(key, f);
  return (key === "prototype" || key === "name" || key === "length" ? $propertiesOf(f) : key === "constructor" || typeof key === "symbol" ? aboveFunction(f)! : functions!).$getFor(key, f);
}

export function $mustBeShownAsMade(x: unknown): void {
  check($lookAside(x) === null || " Date RegExp Promise WeakMap WeakSet ArrayBuffer Headers URLSearchParams ".includes(" " + makerCalled(x) + " "));
}

export function $isGivenTo<K>(f: unknown, key: K): boolean {
  return $propertiesOf(f).$owns($keyOf(key));
}

export function $isFoundIn<K>(f: unknown, key: K): boolean {
  return $propertiesOf(f).$has($keyOf(key));
}

export function $isGivenAnything(f: unknown): boolean {
  return ($openIn(f)?.statics ?? given.get(f))?.$allKeys().some(key => key !== "name" && key !== "length" && key !== "prototype") === true;
}

/** What holds the properties that have been put on `x` */
export function $putOn(x: unknown, withHidden: boolean): $Record<unknown> | null {
  if (x instanceof $Record) return x;
  if ($typeof(x) !== "function") return $lookAside(x);
  return withHidden ? $propertiesOf(x) : ($openIn(x)?.statics ?? given.get(x) ?? null);
}

export function $eachGivenTo(f: unknown, visit): void {
  const all = $openIn(f)?.statics ?? given.get(f);
  if (all !== undefined) for (const key of all.$keys()) visit(key, all.$getFor(key, f));
}

export function $giveTo<K>(f: unknown, key: K, value: unknown): void {
  $propertiesOf(f).$setFor($keyOf(key), value, f);
}

export function $takeFrom<K>(f: unknown, key: K): boolean {
  return $propertiesOf(f).$delete($keyOf(key));
}

export function $givenAt(f: unknown, atom: i32): unknown {
  return names[atom].startsWith("@@#") ? given.get(f)?.$ownAt(atom) : $givenTo(f, symbolOf(atom));
}

export function $giveAt(f: unknown, atom: i32, value: unknown): void {
  $propertiesOf(f).$writeFor(atom, value, f);
}

export function $isGivenAt(f: unknown, atom: i32): boolean {
  return $propertiesOf(f).$hasAt(atom);
}

/** What has been defined in place of the name or the length */
export function $nameAnew(f: unknown, name: string, yields: boolean): void {
  const how = new $Record<unknown>();
  how.$set("value", name);
  if (yields) how.$set("configurable", true);
  define(f, "name", how);
}

export function $redefined(f: unknown, key: string): $Record<unknown> | null {
  const all = given.get(f);
  return all !== undefined && !(all.$flagsOf(key) >= 0 && all.$rawOf(key) instanceof Late) ? all : null;
}

export function $nameOfHeld(f: unknown, written: string): unknown {
  const all = $redefined(f, "name");
  return all === null ? $byKey(written) : all.$getFor("name", f);
}

export function $lengthOfHeld(f: unknown, written: number): unknown {
  const all = $redefined(f, "length");
  return all === null ? written : all.$getFor("length", f);
}

// ── what is added to the objects of the library, and to their prototypes ──

declare function $standardNames(): string;
declare function $overridden(): string;
declare function $bypassed(): string;
declare function $isOverridden(name): boolean;
export declare function $$isPatched(name): boolean;
declare function $mayBeAnything(x): boolean;
/** `x[name](...args)`, whatever the program has put in its place */
export declare function $$plainly(x, name, ...args): unknown;

const sides = new $Ties<$Record<unknown>>(), lent = new Map<string, $Open>();
let hasSides = false, standard: string[] | null = null;

/** As compiler/standard.ts calls it */
const IN_ORDER = `
Array: length toString values toLocaleString concat fill join pop push reverse shift slice sort splice unshift every forEach some indexOf lastIndexOf
  filter flat flatMap reduce reduceRight map keys entries find findLast findIndex findLastIndex includes copyWithin at toReversed toSorted toSpliced
  with constructor @@iterator @@unscopables
string: length anchor big bold blink fixed fontcolor fontsize italics link small strike sub sup toString valueOf charAt charCodeAt codePointAt concat
  indexOf lastIndexOf replace replaceAll repeat padStart padEnd slice substr at substring toLowerCase toUpperCase localeCompare toLocaleLowerCase
  toLocaleUpperCase trim startsWith endsWith includes match search matchAll split normalize trimStart trimLeft trimEnd trimRight isWellFormed
  toWellFormed constructor @@iterator
number: toLocaleString valueOf toFixed toExponential toPrecision toString constructor
boolean: toString valueOf constructor
symbol: description toString valueOf constructor @@toPrimitive @@toStringTag
bigint: toString toLocaleString valueOf constructor @@toStringTag
Map: clear delete entries forEach get has keys set getOrInsert getOrInsertComputed size values constructor @@iterator @@toStringTag
Set: add clear delete entries forEach has keys size values union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom
  constructor @@iterator @@toStringTag
WeakMap: delete get has set getOrInsert getOrInsertComputed constructor @@toStringTag
WeakSet: delete has add constructor @@toStringTag
WeakRef: deref constructor @@toStringTag
Date: toString toISOString toDateString toTimeString toLocaleString toLocaleDateString toLocaleTimeString valueOf getTime getFullYear getUTCFullYear
  getMonth getUTCMonth getDate getUTCDate getDay getUTCDay getHours getUTCHours getMinutes getUTCMinutes getSeconds getUTCSeconds getMilliseconds
  getUTCMilliseconds getTimezoneOffset getYear setTime setMilliseconds setUTCMilliseconds setSeconds setUTCSeconds setMinutes setUTCMinutes setHours
  setUTCHours setDate setUTCDate setMonth setUTCMonth setFullYear setUTCFullYear setYear toJSON toUTCString toGMTString toTemporalInstant constructor
  @@toPrimitive
RegExp: compile exec toString global dotAll hasIndices ignoreCase multiline sticky unicode unicodeSets source flags test constructor @@match @@matchAll
  @@replace @@search @@split
Promise: finally then catch constructor @@toStringTag
ArrayBuffer: slice byteLength resize transfer transferToFixedLength resizable maxByteLength detached constructor @@toStringTag
DataView: getInt8 getUint8 getInt16 getUint16 getInt32 getUint32 getFloat16 getFloat32 getFloat64 getBigInt64 getBigUint64 setInt8 setUint8 setInt16
  setUint16 setInt32 setUint32 setFloat16 setFloat32 setFloat64 setBigInt64 setBigUint64 buffer byteOffset byteLength constructor @@toStringTag
$View: toString buffer byteLength byteOffset copyWithin sort every filter entries includes fill find findLast findIndex findLastIndex forEach indexOf
  join keys lastIndexOf length map reduce reduceRight reverse set slice some subarray toLocaleString toReversed toSorted with at values constructor
  @@toStringTag @@iterator
Iterator: constructor toArray forEach some every find reduce map filter take drop flatMap chunks windows includes join @@iterator @@toStringTag
  @@dispose
Object.: getPrototypeOf setPrototypeOf getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols keys defineProperty
  defineProperties create seal freeze preventExtensions isSealed isFrozen isExtensible is assign values entries fromEntries length name prototype
  hasOwn groupBy
Function.: length name prototype
Array.: from length name prototype of isArray fromAsync @@species
String.: length name fromCharCode fromCodePoint raw prototype
Number.: length name isFinite isNaN isSafeInteger prototype EPSILON MAX_VALUE MIN_VALUE MAX_SAFE_INTEGER MIN_SAFE_INTEGER NEGATIVE_INFINITY
  POSITIVE_INFINITY NaN parseInt parseFloat isInteger
Boolean.: length name prototype
Symbol.: for keyFor length name prototype hasInstance isConcatSpreadable asyncIterator iterator match matchAll replace search species split toPrimitive
  toStringTag unscopables dispose asyncDispose
BigInt.: asUintN asIntN length name prototype
Map.: length name prototype groupBy @@species
Set.: length name prototype @@species
WeakMap.: length name prototype
WeakSet.: length name prototype
WeakRef.: length name prototype
Date.: parse UTC now length name prototype
Promise.: length name resolve reject race all allSettled any withResolvers prototype try @@species
ArrayBuffer.: length name prototype isView @@species
$View.: length name prototype of from @@species
$Items: BYTES_PER_ELEMENT constructor
$Items.: length name prototype BYTES_PER_ELEMENT
$Bytes: BYTES_PER_ELEMENT setFromBase64 setFromHex toBase64 toHex constructor
$Bytes.: length name prototype BYTES_PER_ELEMENT fromBase64 fromHex
Iterator.: length name prototype from concat zip zipKeyed
Math.: E LN2 LN10 LOG2E LOG10E PI SQRT1_2 SQRT2 abs acos asin atan acosh asinh atanh atan2 cbrt ceil clz32 cos cosh exp expm1 floor fround hypot log log10
  log1p log2 max min pow random round sign sin sinh sqrt tan tanh trunc imul f16round sumPrecise @@toStringTag
JSON.: parse stringify isRawJSON rawJSON @@toStringTag
Reflect.: apply construct defineProperty deleteProperty get getOwnPropertyDescriptor getPrototypeOf has isExtensible ownKeys preventExtensions set
  setPrototypeOf @@toStringTag
Intl.: getCanonicalLocales supportedValuesOf Collator DateTimeFormat DisplayNames DurationFormat ListFormat Locale NumberFormat PluralRules
  RelativeTimeFormat Segmenter @@toStringTag
`;

const NO_METHODS = " length size description global dotAll hasIndices ignoreCase multiline sticky unicode unicodeSets source flags lastIndex buffer byteLength byteOffset resizable maxByteLength detached BYTES_PER_ELEMENT ";

/** What a class or a prototype of the library begins with. None of it is enumerable. */
function inOrder(kind: string): string[] {
  const from = IN_ORDER.indexOf("\n" + kind + ": ");
  if (from < 0) return [];
  const all = IN_ORDER.slice(from).split("\n").flatMap(line => line.trim().split(" ")).filter(word => word !== ""), end = all.findIndex((word, i) => i > 0 && word.endsWith(":"));
  return all.slice(1, end < 0 ? all.length : end);
}

function standardKind(name: string): string {
  return " String Number Boolean BigInt Symbol ".includes(" " + name + " ") ? asciiLower(name)! : name !== "Array" && name.endsWith("Array") && name !== "RegExpMatchArray" ? "$View" : name;
}

function isStandard(kind: string, name: string): boolean {
  const all = (standard ??= $standardNames().split(" "));
  let at = all.indexOf(kind + ":");
  if (at < 0) return kind !== "Object";
  for (at++; at < all.length && !all[at].endsWith(":"); at++) if (all[at] === name) return true;
  return kind === "Buffer" && isStandard("$View", name);
}

/** It replaces what all objects have. */
function hasOwnWay(kind: string, name: string): boolean {
  const all = name === "valueOf" ? " string boolean symbol" : name === "toString" ? " Array $View Buffer string boolean symbol RegExp URL URLSearchParams" : " Array $View Buffer";
  return (name === "toString" || name === "toLocaleString" || name === "valueOf") && (all + " number bigint Date ").includes(" " + kind + " ");
}

function isOpenable(kind: string): boolean {
  return !isStandard(kind, " ") && kind !== "Buffer" && kind !== "Timeout" && kind !== "Immediate" && !(kind === "ArrayBuffer" && $mentions("slice")) && (kind !== "Promise" || $mentions("%heirs"));
}

const HEEDED = " toString valueOf toJSON toLocaleString then @@toPrimitive @@toStringTag @@@inspect @@iterator @@asyncIterator @@dispose @@asyncDispose ";
const UNHEEDED = " toISOString exec then toLocaleString @@isConcatSpreadable @@toStringTag @@asyncIterator @@dispose @@asyncDispose ";

function isAskedForMaker(kind: string): boolean {
  return " Promise Array $View RegExp ArrayBuffer ".includes(" " + kind + " ");
}

/** The compiler has to know what takes the place of a member of the library. */
function mustBeHeeded(kind: string, name: string, isOfAll: boolean): void {
  hasSides = true;
  check(!isOfAll || (name !== "@@iterator" && name !== "next") || !isStandard(kind, name));
  if (kind === OF_KIN || (kind === "Iterator" && isOfAll)) check(!" next return throw @@iterator ".includes(" " + name + " "));
  if (name === "then" && kind === "Promise" && isOfAll && $mentions("%then")) return void (isThenReplaced = true);
  if (name === "then" && kind === "Promise" && !isOfAll && $mentions("%heirs")) return;
  if (name === "constructor") return check(isOfAll ? !isAskedForMaker(kind) : kind !== "Promise" || $mentions("%heirs"));
  if (name.startsWith("@@#") || ($mentions("%protocols") && " @@match @@matchAll @@replace @@search @@split ".includes(" " + name + " "))) return;
  if ((name === "@@isConcatSpreadable" && $mentions("isConcatSpreadable")) || ((name === "@@toStringTag" || name === "@@@inspect") && kind === "EventTarget" && !isOfAll)) return;
  check(!UNHEEDED.includes(" " + name + " ") && (!(HEEDED.includes(" " + name + " ") || isStandard(kind, name)) || $overridden().includes(" " + name + " ")));
}

export { makerCalled as $kindCalled };

function makerCalled(x: unknown): string {
  return $asMade(x, (it): string => {
    if ($kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Object || it == null) return "Object";
    if ($kindOf(it) === $Kind.List) return "Array";
    if (typeof it === "symbol") return "Symbol";
    return $kindOf(it) === $Kind.Primitive ? nameOfMaker(it) : $isPromise(it) ? "Promise" : $classNameOf(it) === "$GlobalRegExp" ? "RegExp" : $classNameOf(it);
  });
}

export { makerCalled as $makerCalled };

export function $lookAside(x: unknown): $Record<unknown> | null {
  "use inline";
  return hasSides ? (sides.get(x) ?? null) : null;
}

export function $sideOf(it) {
  "use inline";
  return $mayBeAnything(it) ? $lookAside(it) : null;
}

function sideFor(x: unknown): $Record<unknown> {
  const known = sides.get(x);
  if (known !== undefined) return known;
  const made = new $Record<unknown>(4), name = makerCalled(x);
  check(isObject(x));
  made.$parent = madeAfter(x, name);
  made.$guard(standardKind(name));
  if ($hasBeenFrozen(x)) made.$freeze();
  sides.set(x, made);
  hasSides = true;
  return made;
}

/** Empty if it has the prototype that it was made with */
export function $originAside(x: unknown, side: $Record<unknown>): string {
  return side.$parent === madeAfter(x, makerCalled(x)) ? "" : side.$origin();
}

function firstFor(x: unknown): $Record<unknown> {
  return !hasSides ? root! : (sides.get(x) ?? nearestFor(x));
}

function nearestFor(x: unknown): $Record<unknown> {
  let name = makerCalled(x);
  if ($mentions("%iterators") && name.endsWith("Generator")) return siteOf(x) !== 0 ? ofSite(siteOf(x), name) : libraryClass(parentOf(name)).prototype!;
  while (name !== "" && !ofLibrary.has(name)) name = parentOf(name);
  return ofLibrary.get(name)?.prototype ?? root!;
}

function inherited(from: $Record<unknown>, key: string | number | Symbol, self: unknown): unknown {
  const holder = from.$holderOf(key), name = typeof key === "symbol" ? names[atomOfSymbol(key)] : $textOf(key);
  if (holder !== null && holder !== root) return holder.$ownFor(key, self);
  if (lent.has(name) && (holder !== null || isStandard(from.$guards, name))) return lent.get(name)!.isRead ? $call0(lent.get(name)!.self, self) : lent.get(name)!.self;
  check(from.$guards === "" || name.startsWith("@@@") || !(comesWith(self, from.$guards, name) || hasOwnWay(from.$guards, name)));
  return holder?.$ownFor(key, self);
}

/** `x[key]`, of which the library knows nothing */
export function $beyond<K>(x: unknown, key: K): unknown {
  return $isHeld(x) ? $givenTo(x, key) : inherited(firstFor(x), $keyOf(key), x);
}

export function $beyondAt(x: unknown, atom: i32): unknown {
  if ($isHeld(x)) return markOf(atom) === 0 ? $givenTo(x, names[atom]) : $givenAt(x, atom);
  if (markOf(atom) !== 0 && !"@#".includes(names[atom][2]) && !$isAsideAt(x, atom)) return wellKnownIn(x, names[atom]);
  if (!names[atom].startsWith("@@#")) return !hasSides && markOf(atom) !== 0 ? undefined : $beyond(x, markOf(atom) === 0 ? names[atom] : symbolOf(atom));
  for (let o = sides.get(x) ?? null; o !== null; o = o.$parent) if (o.$hasOwnAt(atom)) return o.$readFor(atom, x);
  return check(false);
}

declare function $isUnlisted(x): boolean;

function isUnlisted(x: unknown): boolean {
  return $asMade(x, (it): boolean => $isUnlisted(it));
}

/** The class of `x` has nothing by that name. */
export function $ofTheRest(x: unknown, name: string, atom: i32): unknown {
  if ($isOpened() && x instanceof Error) return x.$added(name);
  const found = atom === 0 ? $beyond(x, name) : $beyondAt(x, atom);
  if (found === undefined && isObject(x) && !$isHeld(x) && !name.startsWith("__") && !name.startsWith("$")) check(!isUnlisted(x));
  return found;
}

function wellKnownIn(x: unknown, name: string): unknown {
  const maker = makerCalled(x), kind = standardKind(maker);
  if (lent.has(name) || !isStandard(kind, name)) return lent.has(name) ? $beyond(x, symbolOf(specialFor(name))) : undefined;
  if ($mentions("%iterators") && name === "@@toStringTag" && kind.endsWith("Generator")) return $tagOfSite(siteOf(x), kind);
  if (name === "@@toStringTag") return check(kind !== "Generator" && !isStandard(kind, " ")), kind === "Buffer" ? "Uint8Array" : maker;
  if (name === "@@toPrimitive" && (kind === "Date" || kind === "symbol")) return $knownMember(kind, name) ?? $memberBy(kind, name, (self, all) => (kind === "symbol" ? $workedOn(kind, self) : primitiveAsDates(self, all)));
  if ($mentions("%protocols") && kind === "RegExp") return memberOfPatterns(name);
  if (name === "@@asyncIterator" && kind === "AsyncGenerator") return libraryClass("AsyncIterator").prototype!.$get($$wellKnown(name)) ?? $memberBy("AsyncIterator", name, self => self);
  if ($mentions("unscopables") && name === "@@unscopables") return unscopables();
  check(isStandard(kind, " ") || kind === "Buffer" || kind === "Timeout" || kind === "Immediate");
  return undefined;
}

/** It may be a member that the library lacks. */
export function $beyondUnknown<K>(x: unknown, key: K): unknown {
  if (typeof key === "symbol") return names[atomOfSymbol(key)] === "@@iterator" && !$isHeld(x) && !$isAside(x, key) && isStandard(standardKind(makerCalled(x)), "@@iterator") ? $iteratorMaker(x) : $beyondAt(x, atomOfSymbol(key));
  if ($isHeld(x) || $isAside(x, key)) return $beyond(x, key);
  const kind = standardKind(makerCalled(x)), name = $nameOfKey(key);
  if (comesWith(x, kind, name)) return unnamedMember(x, kind, name);
  check(!hasOwnWay(kind, name));
  return key === "constructor" ? $asMade(x, (it): unknown => (check($kindOf(it) !== $Kind.Instance), $constructorOf(it))) : $beyond(x, key);
}

const unnamed = new Map<string, $Open>();

/** A method that the program does not call by its name can be looked at. */
function unnamedMember(x: unknown, kind: string, name: string): unknown {
  const from = IN_ORDER.indexOf("\n" + kind + ": ");
  check(from >= 0 && kind !== "Iterator" && !NO_METHODS.includes(" " + name + " ") && !lent.has(name));
  let to = from;
  do to = IN_ORDER.indexOf("\n", to + 1);
  while (IN_ORDER.startsWith(" ", to + 1));
  const all = IN_ORDER.slice(from, to + 1), own = kind === "Set" && name === "keys" ? "values" : name.replace("trimLeft", "trimStart").replace("trimRight", "trimEnd").replace("toGMT", "toUTC");
  if (name.includes(" ") || !(all.includes(" " + name + " ") || all.includes(" " + name + "\n"))) return check(kind === "Date" || kind === "DataView" || name.startsWith("find") || name.startsWith("trim")), firstFor(x).$holderOf(name)?.$ownFor(name, x);
  const known = $knownMember(kind, own) ?? unnamed.get(kind + " " + own)?.self;
  if (known !== undefined) return known;
  const made = $memberBy(kind, own, () => check(false));
  members.delete(kind + " " + own);
  unnamed.set(kind + " " + own, $openIn(made)!);
  return made;
}

/** `key in x`, where nothing has been added by that name */
function comesWith(x: unknown, kind: string, name: string): boolean {
  return isStandard(kind, name) && !(kind === "$View" && $isOfBytes(name) && tagOfView(x) !== "Uint8Array");
}

export function $hasAsMade(x: unknown, key: string | number | Symbol): boolean {
  const kind = standardKind(makerCalled(x)), name = typeof key === "symbol" ? names[atomOfSymbol(key)] : $textOf(key);
  if ($mentions("%iterators") && kind === "Generator" && (name === "return" || name === "throw")) return madeAfter(x, kind)!.$has(name);
  check(!isStandard(kind, " ") && !(kind === "Generator" && (name === "return" || name === "throw")));
  return comesWith(x, kind, name) || root!.$has(key);
}

export function $isAside<K>(x: unknown, key: K): boolean {
  if (!hasSides) return false;
  const holder = firstFor(x).$holderOf($keyOf(key));
  return holder !== null && holder !== root;
}

/** What `for...in` finds further up */
export function $keysAbove(x: unknown): string[] {
  const all: string[] = [];
  for (let o = !hasSides || x == null || recordOf(x) !== null || $typeof(x) === "function" ? null : (sides.get(x)?.$parent ?? firstFor(x)); o !== null && (o !== root || isRootChanged); o = o.$parent) all.push(...o.$keysGiven());
  return all;
}

export function $isOwnAside<K>(x: unknown, key: K): boolean {
  return $lookAside(x)?.$hasOwn($keyOf(key)) === true;
}

export function $mustNotBeAside(x: unknown, key: string): void {
  "use inline";
  check(!hasSides || !$isOwnAside(x, key));
}

export function $isAsideAt(x: unknown, atom: i32): boolean {
  return hasSides && (names[atom].startsWith("@@#") ? sides.get(x)?.$hasOwnAt(atom) === true : $isAside(x, markOf(atom) === 0 ? names[atom] : symbolOf(atom)));
}

export function $isOverriddenIn(x: unknown, name): boolean {
  "use inline";
  return hasSides && !(x instanceof $Record) && isReplaced(x, $atomOf(name));
}

function isReplaced(x: unknown, atom: i32): boolean {
  if (x == null || recordOf(x) !== null || $typeof(x) === "function") return false;
  if ($mentions("%heirs") && (isThenReplaced ? makerCalled(x) : sides.get(x)?.$guards) === "Promise" && $isOddPromise(x)) return $isAsideAt(x, atom);
  return ($isAsideAt(x, atom) && !isAsLent(firstFor(x).$holderOf(keyAt(atom))!, atom)) || (lent.get(names[atom])?.makesAlike === true && isOfHeir(x));
}

function isAsLent(holder: $Record<unknown>, atom: i32): boolean {
  const it = holder.$rawOf(keyAt(atom));
  return it instanceof Accessor ? isLent(it) : it !== undefined && it === $knownMember(holder.$guards, names[atom]);
}

function isOfHeir(x: unknown): boolean {
  const side = sides.get(x);
  return side !== undefined && (side.$guards === "Array" || side.$guards === "$View") && $beyond(x, "constructor") !== libraryClass(makerCalled(x)).self;
}

declare function $isWrittenOver(name): boolean;

function methodOfError(more: $Record<unknown> | null, key: string | Symbol, e: unknown): unknown {
  const holder = more?.$holderOf(key) ?? null;
  return holder === null || holder === root ? undefined : more!.$getFor(key, e);
}

export function $methodAside(it, name) {
  "use inline";
  if ($kindOf(it) === $Kind.Function && name === "@@iterator") return $givenAt(it, $atomOf(name)) ?? undefined;
  if ($kindOf(it) === $Kind.Error && $isWrittenOver(name) && ($isOpened() ? name !== "toString" : $addsToErrors()) && $hasMember(it, "$more")) return methodOfError(it.$more, keyAt($atomOf(name)), it);
  return $isOverridden(name) && $mayBeAnything(it) && $isOverriddenIn(it, name) ? $beyondAt(it, $atomOf(name)) : undefined;
}

/** Of what has no error in it, nor properties that are kept in it */
export function $methodBeside(x: unknown, name): unknown {
  return $isOverridden(name) && $isOverriddenIn(x, name) ? $beyondAt(x, $atomOf(name)) : undefined;
}

/** Of that, if its class has nothing to say */
export function $primitiveBeside(x: unknown, hint: string): unknown {
  if ($methodBeside(x, "@@toPrimitive") !== undefined) return $plainly($call1($methodBeside(x, "@@toPrimitive"), x, hint));
  return $methodBeside(x, "valueOf") !== undefined ? $plainly($call0($methodBeside(x, "valueOf"), x)) : $textOf(x);
}

/** By a method that the program has replaced */
export function $fillBy(made: unknown, from: unknown, name): unknown {
  if (from == null) return made;
  const add = made[name];
  for (const each of from) name === "add" ? $call1(add, made, each) : ($mustBeEntry(each, "Type error"), $call2(add, made, each[0], each[1]));
  return made;
}

function isOfMatch(x: unknown, key: string | number): boolean {
  return (key === "index" || key === "input" || key === "groups" || key === "indices") && $asMade(x, (it): boolean => $hasMember(it, "$items") && $hasMember(it, "groups"));
}

function isFixedAbove(maker: string, name: string): boolean {
  return (name === "@@toStringTag" || name === "@@toPrimitive" || name === "@@unscopables") && isStandard(standardKind(maker), name);
}

export function $setBeyond<K>(x: unknown, written: K, value: unknown): void {
  const key = $keyOf(written);
  if ($isHeld(x)) return $giveTo(x, key, value);
  if ($isOpened() && x instanceof Error) return x.$add(key, value);
  check(typeof key === "symbol" ? $isAside(x, key) || !isFixedAbove(makerCalled(x), names[atomOfSymbol(key)]) : !isOfMatch(x, key));
  if (isObject(x)) return sideFor(x).$setFor(key, value, x);
  const holder = firstFor(x).$holderOf(key);
  if (holder === null || (holder.$flagsOf(key) & RUNS) === 0) $isReadonly();
  run(holder.$rawOf(key), x, value);
}

export function $setBeyondAt(x: unknown, atom: i32, value: unknown): void {
  if (!names[atom].startsWith("@@#")) return $setBeyond(x, markOf(atom) === 0 ? names[atom] : symbolOf(atom), value);
  check(sides.has(x));
  sides.get(x)!.$writeFor(atom, value, x);
}

export function $removeBeyond<K>(x: unknown, key: K): boolean {
  const isKept = typeof x === "string" ? key === "length" || (typeof key !== "symbol" && indexOf(key) < x.length) : (key === "length" && $is<$Placed<unknown[]>>(x)) || (key === "lastIndex" && makerCalled(x) === "RegExp");
  if (isKept) $isRefused("Unable to delete property.");
  if (!isObject(x)) return true;
  check(typeof key === "symbol" || !isOfMatch(x, $textOf(key)));
  check(typeof key === "symbol" || $isOwnAside(x, key) || (key !== "length" && key !== "lastIndex" && makerCalled(x) !== "Object" && indexOf(key) === NO_INDEX && !isStandard(standardKind(makerCalled(x)), $textOf(key))));
  return $lookAside(x)?.$delete($keyOf(key)) ?? true;
}

export function $removeAside<K>(x: unknown, key: K): boolean {
  return $lookAside(x)?.$delete($keyOf(key)) ?? true;
}

export function $levelAside(x: unknown): i32 {
  return $lookAside(x)?.$level ?? 0;
}

/** The flags of items and lengths of lists, where they are not the usual ones */
const rules = new $Ties<Gc<Map<string, i32>>>();

function rulesFor(list: unknown): Gc<Map<string, i32>> {
  if (!rules.has(list)) sideFor(list), rules.set(list, new Map<string, i32>()), Object.freeze(list, true);
  return rules.get(list)!;
}

export function $hasRules(list: unknown): boolean {
  return rules.has(list);
}

export function $isFixedIn(list: unknown, key: string): boolean {
  return ((rules.get(list)?.get(key) ?? 0) & FIXED) !== 0;
}

export function $staysIn(list: unknown, key: string): boolean {
  return $levelAside(list) > 1 || ((rules.get(list)?.get(key) ?? 0) & STAYS) !== 0;
}

export function $dropRule(list: unknown, key: string): void {
  rules.get(list)?.delete(key);
}

function shutList(x: unknown, seals: boolean): unknown {
  rulesFor(x);
  if (seals) sideFor(x).$seal();
  else sideFor(x).$shut();
  return x;
}

function defineInList(x: unknown, key: string, how: $Record<unknown>): void {
  const found = flagsAsMade(x, key), trial = new $Record<unknown>(1), isLength = key === "length";
  if (found < 0 && !Object.isExtensible(x)) throw new TypeError("Attempting to define property on object that is not extensible.");
  if (found < 0 && $isFixedIn(x, "length") && indexOf(key) >= x.length) throw new TypeError("Attempting to define numeric property on array with non-writable length property.");
  if (isLength && how.$has("value") && $numberFor(how.$get("value")) >>> 0 !== $numberFor(how.$get("value"))) throw new RangeError("Invalid array length");
  if (found >= 0) trial.$fix(key, x[key], found);
  define(trial, key, how);
  const flags = trial.$flagsOf(key);
  check((flags & RUNS) === 0 && (isLength || (flags & HIDDEN) === 0));
  if ($hasBeenFrozen(x)) return;
  $dropRule(x, key);
  if (how.$has("value") || found < 0) x[key] = trial.$rawOf(key);
  if ((flags & (isLength ? FIXED : FIXED | STAYS)) !== 0) rulesFor(x).set(key, flags & (FIXED | STAYS));
}

/** Though nobody has said so */
export function $isAsGoodAsFrozen(list: unknown): boolean {
  return $levelAside(list) > 0 && $isFixedIn(list, "length") && holderOf(list).$isFrozen && Object.keys(list).every(key => indexOf(key) === NO_INDEX || ($staysIn(list, key) && $isFixedIn(list, key)));
}

export function $freezeAside(x: unknown): void {
  sideFor(x).$freeze();
}

export function $$listOfStrings(cooked: unknown, raw: unknown): unknown {
  sideFor(cooked).$fix("raw", Object.freeze(raw), HIDDEN | FIXED | STAYS);
  return Object.freeze(cooked);
}

export function $tagAside(it): unknown {
  if (!$mayBeAnything(it)) return undefined;
  return $lookAside(it)?.$tagGiven(it);
}

export function $eachAside(it, areIndexes: boolean, visit): void {
  if (!$mayBeAnything(it)) return;
  const side = $lookAside(it);
  if (side !== null) for (const key of side.$keys()) if ((indexIn(key) !== NO_INDEX) === areIndexes) visit(key, side.$ownFor(key, it));
}

const MAKE_ALIKE = " map filter slice concat splice flat flatMap subarray ";

function typedAlike(self: unknown, species: unknown, name: string, make: () => unknown): unknown {
  check($asMade(self, (it): boolean => $kindOf(it) === $Kind.Typed));
  const early = name === "map" ? $new(species, self.length) : undefined, all = make();
  if (name === "subarray") return check(all.buffer !== undefined), $new(species, all.buffer, all.byteOffset, all.length);
  const made = early ?? $new(species, all.length);
  for (let i = 0; i < all.length; i++) made[i] = all[i];
  return made;
}

/** What `make` gives, as an instance of the class that `self` asks for */
export function $alike(self: unknown, name: string, make: () => unknown): unknown {
  if (!hasSides || !MAKE_ALIKE.includes(" " + name + " ") || !isOfHeir(self)) return make();
  const maker = self.constructor, species = !isObject(maker) ? maker : above(holderOf(maker), $$wellKnown("@@species")) === null ? maker : (maker[$$wellKnown("@@species")] ?? undefined);
  if (!$is<$Placed<unknown[]>>(self)) return species === undefined ? make() : typedAlike(self, species, name, make);
  if (species === undefined || species === libraryClass("Array").self) return make();
  const isEarly = name !== "slice" && name !== "splice", early = isEarly ? $new(species, name === "map" ? self.length : 0) : undefined, all = make() as $Placed<unknown[]>, made = isEarly ? early : $new(species, all.length);
  check($is<$Placed<unknown[]>>(made));
  for (let i = 0; i < all.length; i++) if (!$isHole(all, i)) made[i] = all[i];
  if (!isEarly || name === "concat") made.length = all.length;
  return made;
}

/** The method of the library, for `super` */
export function $$lend(name: string, f: unknown): void {
  if (lent.has(name)) return;
  const made = new $Open(name, 0, null, false);
  made.makesAlike = MAKE_ALIKE.includes(" " + name + " ");
  made.many = (self, all) => (made.makesAlike ? $alike(self, name, () => $call2(f, undefined, self, all)) : $call2(f, undefined, self, all));
  lent.set(name, made);
}

export declare function $$lends(name, isAlike): boolean;

export function $$lendSize(): void {
  if (!$mentions("%reified") || lent.has("size")) return;
  const made = new $Open("size", 0, null, false);
  made.isRead = true;
  made.many = (self, all) => $asMade(self, (it): unknown => ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set ? it.size : check(false)));
  lent.set("size", made);
}

export function $$isCounted(x: unknown): boolean {
  return $asMade(x, (it): boolean => !$isIterable(it));
}

/** For `from` and `of` */
export function $$listFor(maker: unknown, isCounted: boolean, all: unknown): unknown {
  if ($openIn(maker)?.isClass !== true) return check(maker === libraryClass(makerCalled(all)).self || (makerCalled(all) === "Array" && ($typeof(maker) !== "function" || !$canMake(maker)))), all;
  const made = isCounted ? $new(maker, all.length) : $new(maker);
  for (let i = 0; i < all.length; i++) made[i] = all[i];
  if ($is<$Placed<unknown[]>>(made)) made.length = all.length;
  return made;
}

// ── Object ──

function holderOf(x: unknown): $Record<unknown> {
  return recordOf(x) ?? ($typeof(x) === "function" ? $propertiesOf(x) : sideFor(x));
}

function described(value: unknown, flags: i32): $Record<unknown> {
  const made = new $Record<unknown>();
  if (value instanceof Unlike) made.$fix("value", value, RUNS), made.$define("writable", (flags & FIXED) === 0);
  else if (value instanceof Accessor) made.$define("get", value.get), made.$define("set", value.set);
  else made.$define("value", value), made.$define("writable", (flags & FIXED) === 0);
  made.$define("enumerable", (flags & HIDDEN) === 0);
  made.$define("configurable", (flags & STAYS) === 0);
  return made;
}

function define(x: unknown, key: string | number | Symbol, how: unknown): void {
  if (!(how instanceof $Record)) throw (check(!isObject(how)), new TypeError("Property description must be an object."));
  const isAsMade = recordOf(x) === null && $typeof(x) !== "function" && !$isOwnAside(x, key), maker = isAsMade ? makerCalled(x) : "";
  if (typeof key !== "symbol" && (maker === "Array" ? key === "length" || indexOf(key) !== NO_INDEX || $has(x, key) : maker === "RegExp" ? key === "lastIndex" : (standardKind(maker) === "$View" || maker === "Buffer") && indexOf(key) !== NO_INDEX)) return defineAsMade(x, key, how);
  check(typeof key === "symbol" || !(maker === "Object" && $has(x, key)));
  if (!$isOpened() && typeof key !== "symbol" && x instanceof Error) return check(x.$hasAdded(key) || !$hasKey(x, key)), define(x.$room(key), key, how);
  if ($isOpened() && x instanceof Error && x.$isPlace(key)) x.$place(), x.$more.$unveil($textOf(key));
  if (key === "prototype" && $isPlainFunction(x)) $givenTo(x, key);
  const to = holderOf(x), found = to.$isOnlyMarked(key) ? to.$flagsOf(key) & ~FIXED : to.$flagsOf(key), isNew = found < 0 || to.$rawOf(key) instanceof Late;
  if (isNew && found >= 0) return to.$settleLate($textOf(key), x[key]), define(x, key, how);
  const old = isNew ? HIDDEN | FIXED | STAYS : found, was = isNew ? undefined : to.$rawOf(key);
  if (was instanceof Live && was.set === undefined && how.$has("value") && !Object.is(how.$get("value"), x[key])) throw new TypeError("Cannot replace module namespace object's binding's value");
  check(!(was instanceof Live));
  if ($mentions("plain()")) check(!(was instanceof Pinned));
  const flag = (name: string, it: i32): i32 => (!how.$has(name) ? old & it : how.$get(name) ? 0 : it);
  const runs = how.$has("get") || how.$has("set"), get = how.$get("get"), set = how.$get("set"), holds = how.$has("value") || how.$has("writable");
  if (get !== undefined && typeof get !== "function") throw new TypeError("Getter must be a function.");
  if (set !== undefined && typeof set !== "function") throw new TypeError("Setter must be a function.");
  if (runs && holds) throw new TypeError("Invalid property.  '" + (how.$has("value") ? "value" : "writable") + "' present on property with getter or setter.");
  const flags = flag("enumerable", HIDDEN) | flag("configurable", STAYS), ran = was instanceof Accessor;
  if (found >= 0 && (old & STAYS) !== 0) {
    if ((flags & STAYS) === 0) throw new TypeError("Attempting to change configurable attribute of unconfigurable property.");
    if ((flags & HIDDEN) !== (old & HIDDEN)) throw new TypeError("Attempting to change enumerable attribute of unconfigurable property.");
    if (ran ? holds : runs) throw new TypeError("Attempting to change access mechanism for an unconfigurable property.");
    if (was instanceof Accessor && how.$has("set") && set !== was.set) throw new TypeError("Attempting to change the setter of an unconfigurable property.");
    if (was instanceof Accessor && how.$has("get") && get !== was.get) throw new TypeError("Attempting to change the getter of an unconfigurable property.");
    if ((old & FIXED) !== 0 && flag("writable", FIXED) === 0) throw new TypeError("Attempting to change writable attribute of unconfigurable property.");
    if ((old & FIXED) !== 0 && how.$has("value") && !Object.is(how.$get("value"), was)) throw new TypeError("Attempting to change value of a readonly property.");
  }
  if (was instanceof Accessor && !holds) to.$fix(key, new Accessor(how.$has("get") ? get : was.get, how.$has("set") ? set : was.set), flags | RUNS);
  else if (runs) to.$fix(key, new Accessor(get, set), flags | RUNS);
  else to.$fix(key, how.$has("value") ? how.$get("value") : ran ? undefined : was, flags | (ran && !how.$has("writable") ? FIXED : flag("writable", FIXED)));
}

const HAVE_NOTHING = " Map Set WeakMap WeakSet WeakRef Date Promise ArrayBuffer DataView Generator AsyncGenerator URL URLSearchParams AbortController EventTarget TextEncoder TextDecoder Headers Blob Number Boolean BigInt Symbol ";

/** What lists, texts and patterns have of themselves */
function flagsAsMade(x: unknown, key: string | number | Symbol): i32 {
  const maker = makerCalled(x), shut = $hasBeenFrozen(x) ? FIXED | STAYS : $levelAside(x) === 2 ? STAYS : 0;
  if (typeof key === "symbol" || HAVE_NOTHING.includes(" " + maker + " ")) return -1;
  if (maker === "Object") return Object.hasOwn(x, key) ? shut : -1;
  check(maker === "Array" || maker === "String" || maker === "RegExp" || maker === "Buffer" || standardKind(maker) === "$View");
  if (!$has(x, key)) return -1;
  if (maker === "String") return FIXED | STAYS | (key === "length" ? HIDDEN : 0);
  return (key === "length" || key === "lastIndex" ? HIDDEN | STAYS : 0) | shut | (rules.get(x)?.get($textOf(key)) ?? 0);
}

/** The library has no room for flags. */
function defineAsMade(x: unknown, key: string | number, how: $Record<unknown>): void {
  if ($is<$Placed<unknown[]>>(x)) return defineInList(x, $textOf(key), how);
  const found = flagsAsMade(x, key), old = found < 0 ? HIDDEN | FIXED | STAYS : found, flag = (name: string, it: i32): i32 => (!how.$has(name) ? old & it : how.$get(name) ? 0 : it);
  check(!how.$has("get") && !how.$has("set") && (flag("enumerable", HIDDEN) | flag("writable", FIXED) | flag("configurable", STAYS)) === Math.max(found, 0) && !$hasBeenFrozen(x));
  check(found >= 0 || makerCalled(x) === "Array");
  if (how.$has("value") || found < 0) x[key] = how.$get("value");
}

/** Whether it leads to the prototype of such objects of the library. What is on the way may replace their methods from now on. */
function watchOver(above: $Record<unknown> | null, kind: string): boolean {
  const between: $Record<unknown>[] = [];
  let o = above;
  for (; o !== null && o.$guards === ""; o = o.$parent) between.push(o);
  if (o?.$guards !== kind) return false;
  for (const each of between) {
    for (const key of each.$allKeys()) mustBeHeeded(kind, $nameOfKey(key), false);
    each.$guard(kind);
  }
  return true;
}

declare function $numberOfClass(x): int;
declare function $mustHaveNoSymbols(x): void;
const marks = new Map<string, $Record<unknown>>();

export function $$markAbove(x: unknown): unknown {
  const name = $asMade(x, (it): string => ($kindOf(it) !== $Kind.Instance && $kindOf(it) !== $Kind.Error ? "" : $numberOfClass(it) !== 0 ? $str($numberOfClass(it)) : $nameOfClass(it)));
  check(!name.startsWith("-"));
  if (name === "") return Object.getPrototypeOf(x);
  if (!marks.has(name)) marks.set(name, new $Record<unknown>(0));
  return marks.get(name);
}

export abstract class Object$open {
  static create(from: unknown, properties?: unknown): unknown {
    if (from !== null && !isObject(from)) throw new TypeError("Object prototype may only be an Object or null.");
    const made = new $Record<unknown>();
    made.$parent = asParent(from);
    return properties === undefined ? made : Object.defineProperties(made, properties);
  }

  static getPrototypeOf(x: unknown): unknown {
    if (isProxy(x)) return $trapsOf(x)!.above();
    if (recordOf(x) !== null) return check(!recordOf(x)!.$isUnheardOf), ownerOf(recordOf(x)!.$parent);
    if ($lookAside(x) !== null && $lookAside(x)!.$guards !== "Object") return ownerOf($lookAside(x)!.$parent);
    if ($typeof(x) === "function") return ownerOf($openIn(x) !== null || given.has(x) ? $propertiesOf(x).$parent : aboveFunction(x));
    if (x == null) throw new TypeError($unknownMessage());
    return $asMade(x, (it): unknown => {
      if ($mentions("%iterators") && $hasMember(it, "$site")) return madeAfter(it, $classNameOf(it));
      check(it != null && $kindOf(it) !== $Kind.Instance && $kindOf(it) !== $Kind.Error && $kindOf(it) !== $Kind.Object && !$hasMember(it, "$next"));
      return libraryClass(nameOfMaker(it)).prototype;
    });
  }

  static setPrototypeOf(x: unknown, to: unknown): unknown {
    if (isProxy(x)) return check($trapsOf(x)!.putBelow(to)), x;
    if (x == null) throw new TypeError("Cannot set prototype of undefined or null");
    if (to !== null && !isObject(to)) throw new TypeError("Prototype value can only be an object or null");
    if (!isObject(x)) return x;
    const it = holderOf(x), above = asParent(to), isCalled = $typeof(x) === "function";
    if (it.$parent === above) return x;
    if ($mentions("%$$standsFor") && above !== null && twinned.get(above) === it.$parent && it.$isOpen) return (mayHaveWays ||= isCalled), (it.$parent = above), x;
    check((it.$guards === "" || watchOver(above, it.$guards)) && it.$guards !== "Object" && it !== functions);
    check(isCalled || it.$guards !== "" || x instanceof $Record || isOfErrors(above));
    if (!it.$isOpen || it === root) throw new TypeError(it === root ? "Cannot set prototype of immutable prototype object" : "Attempted to assign to readonly property.");
    for (let o = above; o !== null; o = o.$parent) if (o === it) throw new TypeError("cyclic __proto__ value");
    if ($openIn(x)?.isDerived === true) $openIn(x)!.base = to;
    mayHaveWays ||= isCalled;
    it.$parent = above;
    return x;
  }

  static defineProperty(x: unknown, key: unknown, how: unknown): unknown {
    if (!isObject(x)) throw new TypeError("Properties can only be defined on Objects.");
    if (isProxy(x)) $defineThrough(x, typeof key === "symbol" ? key : $textOf(key), how);
    else define(x, $keyOf(key), how);
    return x;
  }

  static defineProperties(x: unknown, all: unknown): unknown {
    if (!isObject(x)) throw new TypeError("Properties can only be defined on Objects.");
    if (all == null) throw new TypeError($unknownMessage());
    if (!(all instanceof $Record)) return $eachProperty(all, (key, how) => void Object.defineProperty(x, key, how)), x;
    (all as $Record<unknown>).$each((key, how) => void Object.defineProperty(x, key, how));
    (all as $Record<unknown>).$eachSymbol((key, how) => void Object.defineProperty(x, key, how));
    return x;
  }

  static getOwnPropertyDescriptor(x: unknown, written: unknown): unknown {
    const key = $keyOf(written);
    if (isProxy(x)) return $trapsOf(x)!.describe(typeof key === "symbol" ? key : $textOf(key));
    if (x == null) throw new TypeError($unknownMessage());
    if (!$isOpened() && typeof key !== "symbol" && x instanceof Error && x.$hasAdded(key)) return Object.getOwnPropertyDescriptor(x.$room(key), key);
    if (recordOf(x) === null && $typeof(x) !== "function" && !$isOwnAside(x, key)) return flagsAsMade(x, key) < 0 ? undefined : described(x[key], flagsAsMade(x, key));
    if ($isOpened() && x instanceof Error && x.$isPlace(key)) x.$place();
    const from = holderOf(x), flags = from.$flagsOf(key);
    check(flags >= 0 || !from.$owns(key));
    if (flags >= 0 && from.$rawOf(key) instanceof Late) return described(x[key], (flags & ~RUNS) | FIXED);
    if (flags >= 0 && from.$rawOf(key) instanceof Live) return described(x[key], flags & ~RUNS);
    return flags < 0 ? undefined : described(from.$rawOf(key), from.$isOnlyMarked(key) ? flags & ~FIXED : flags);
  }

  static getOwnPropertyDescriptors(x: unknown): unknown {
    const made = new $Record<unknown>();
    const all: (string | Symbol)[] = isProxy(x) ? $trapsOf(x)!.keys().map(key => key as string | Symbol) : [...Object.getOwnPropertyNames(x), ...Object.getOwnPropertySymbols(x)];
    for (const key of all) {
      const how = Object.getOwnPropertyDescriptor(x, key);
      if (how !== undefined) made.$define(key, how);
    }
    return made;
  }

  static getOwnPropertyNames(x: unknown): string[] {
    if (x instanceof $Record) return x.$names();
    if (isProxy(x)) return $trapsOf(x)!.keys().filter(key => typeof key === "string").map(key => key as string);
    if ($typeof(x) === "function") return holderOf(x).$names();
    if (x == null) throw new TypeError($unknownMessage());
    if (recordOf(x) !== null) return check(makerCalled(x).endsWith("Error") && makerCalled(x) !== "SystemError"), allOf(x).$names();
    const maker = makerCalled(x), own = $lookAside(x)?.$names() ?? [];
    if (HAVE_NOTHING.includes(" " + maker + " ")) return own;
    if (maker === "RegExp" || maker === "Event" || maker === "CustomEvent") return [maker === "RegExp" ? "lastIndex" : "isTrusted", ...own];
    if (standardKind(maker) === "$View" || maker === "Buffer") return [...Object.keys(x).filter(key => !own.includes(key)), ...own];
    if (maker === "Array") return [...Object.keys(x).filter(key => indexOf(key) !== NO_INDEX), "length", ...Object.keys(x).filter(key => indexOf(key) === NO_INDEX && !own.includes(key)), ...own];
    if ($lookAside(x) !== null) return check(maker === "Object"), [...own.filter(key => indexOf(key) !== NO_INDEX), ...Object.keys(x).filter(key => !own.includes(key)), ...own.filter(key => indexOf(key) === NO_INDEX)];
    return $asMade(x, (it): string[] => {
      if (typeof it === "string" || ($kindOf(it) === $Kind.List && !$hasMember(it, "$items"))) return [...Object.keys(it), "length"];
      check($kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set);
      return Object.keys(it);
    });
  }

  static getOwnPropertySymbols(x: unknown): Symbol[] {
    if (isProxy(x)) return $trapsOf(x)!.keys().filter(key => typeof key === "symbol").map(key => key as Symbol);
    if (recordOf(x) !== null || $typeof(x) === "function" || ($lookAside(x) !== null && makerCalled(x) !== "Object")) return holderOf(x).$symbols();
    if (x == null) throw new TypeError($unknownMessage());
    $asMade(x, it => $mustHaveNoSymbols(it));
    return $lookAside(x)?.$symbols() ?? [];
  }

  static seal(x: unknown): unknown {
    if (isProxy(x)) return $levelThrough(x, false), x;
    if ($is<$Placed<unknown[]>>(x)) return shutList(x, true);
    check(x instanceof $Record || makerCalled(x) !== "Object" || x == null);
    if (" $View Buffer ".includes(" " + standardKind(makerCalled(x)) + " ") && x.length > 0) throw new TypeError("Attempting to store non-configurable property on a typed array at index: 0");
    if (isObject(x)) holderOf(x).$seal();
    return x;
  }

  static preventExtensions(x: unknown): unknown {
    if (isProxy(x)) return check($trapsOf(x)!.shut()), x;
    if ($is<$Placed<unknown[]>>(x)) return shutList(x, false);
    if (isObject(x)) holderOf(x).$shut();
    return x;
  }

  static isSealed(x: unknown): boolean {
    if (isProxy(x)) return $isLevelThrough(x, false);
    if ($is<$Placed<unknown[]>>(x) && $levelAside(x) > 0) return holderOf(x).$isSealed && Object.keys(x).every(key => indexOf(key) === NO_INDEX || $staysIn(x, key));
    return x instanceof $Record || $typeof(x) === "function" || ($lookAside(x) !== null && !$is<$Placed<unknown[]>>(x)) ? holderOf(x).$isSealed : Object.isFrozen(x);
  }

  static isExtensible(x: unknown): boolean {
    if (isProxy(x)) return $trapsOf(x)!.isOpen();
    return x instanceof $Record || $typeof(x) === "function" || $lookAside(x) !== null ? holderOf(x).$isOpen : !Object.isFrozen(x);
  }
}

export abstract class Symbol$open {
  static get iterator(): Symbol {
    return $$wellKnown("@@iterator");
  }

  static get asyncIterator(): Symbol {
    return $$wellKnown("@@asyncIterator");
  }

  static get dispose(): Symbol {
    return $$wellKnown("@@dispose");
  }

  static get asyncDispose(): Symbol {
    return $$wellKnown("@@asyncDispose");
  }

  static get toPrimitive(): Symbol {
    return $$wellKnown("@@toPrimitive");
  }

  static get toStringTag(): Symbol {
    return $$wellKnown("@@toStringTag");
  }

  static get hasInstance(): Symbol {
    return $$wellKnown("@@hasInstance");
  }

  static get isConcatSpreadable(): Symbol {
    return $$wellKnown("@@isConcatSpreadable");
  }

  static get match(): Symbol {
    return $$wellKnown("@@match");
  }

  static get matchAll(): Symbol {
    return $$wellKnown("@@matchAll");
  }

  static get replace(): Symbol {
    return $$wellKnown("@@replace");
  }

  static get search(): Symbol {
    return $$wellKnown("@@search");
  }

  static get split(): Symbol {
    return $$wellKnown("@@split");
  }

  static get unscopables(): Symbol {
    return $$wellKnown("@@unscopables");
  }

  static get species(): Symbol {
    return $$wellKnown("@@species");
  }
}
