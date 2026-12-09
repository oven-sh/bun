"use dough";

/** One of `T`, or a reference: twice the heap type, plus one if it can be null. */
export type ValType = i32;

export const enum T {
  I32 = -1,
  I64 = -2,
  F32 = -3,
  F64 = -4,
  V128 = -5,
  I8 = -8,
  I16 = -9,
  /** What code that cannot be reached finds on the stack. */
  Bottom = -64,
}

/** Heap types. From `Defined` on they are indices of `defined`. */
export const enum H {
  Func,
  NoFunc,
  Extern,
  NoExtern,
  Exn,
  NoExn,
  Any,
  Eq,
  I31,
  Struct,
  Array,
  None,
  Bottom,
  Defined = 16,
}

export function ref(heap: i32, isNullable: boolean): ValType {
  return (heap << 1) | (isNullable ? 1 : 0);
}

export function isRef(t: ValType): boolean {
  return t >= 0;
}

export function heapOf(t: ValType): i32 {
  return t >> 1;
}

export function isNullable(t: ValType): boolean {
  return (t & 1) !== 0;
}

export function isDefaultable(t: ValType): boolean {
  return t < 0 || isNullable(t);
}

export function unpacked(t: ValType): ValType {
  return t === T.I8 || t === T.I16 ? T.I32 : t;
}

/** How many registers it takes. */
export function slotsOf(t: ValType): Int<1, 2> {
  return t === T.V128 ? 2 : 1;
}

export function slotsOfAll(types: ValType[]): int {
  let n = 0;
  for (const t of types) n += slotsOf(t);
  return n;
}

export function bytesOf(t: ValType): Int<1, 16> {
  return t === T.I8 ? 1 : t === T.I16 ? 2 : t === T.I32 || t === T.F32 ? 4 : t === T.V128 ? 16 : 8;
}

export const FUNCREF = ref(H.Func, true);
export const EXTERNREF = ref(H.Extern, true);
export const EXNREF = ref(H.Exn, true);
export const ANYREF = ref(H.Any, true);
export const EQREF = ref(H.Eq, true);

export class Field implements Value {
  constructor(
    readonly type: ValType,
    readonly isMutable: boolean,
  ) {}
}

/** The places of the numbers of a struct: five of 32 bits, two of 64, and then those in a list. */
export const enum Near {
  Wide = 5,
  End = 7,
}

/** How a field or an element is kept */
export const enum Kept {
  AsNumber,
  /** See `isTight` */
  Tight,
  /** As any value: the elements of an array, or one field of a struct */
  Loose,
  /** As that field of another struct */
  Boxed,
}

/** There is one for all the types, in all modules, that are the same. */
export class DefType {
  id: i32 = 0;
  params: ValType[] = [];
  results: ValType[] = [];
  /** An array has one. */
  fields: Field[] = [];
  /** For each field, its index among the references or among the words. */
  places: u32[] = [];
  kept: Kept[] = [];
  refCount: u32 = 0;
  wordCount: u32 = 0;
  /** -1 if there is none. */
  parent: i32 = -1;
  isFinal = true;
  /** From the topmost down to this one. */
  line: DefType[] = [];
  paramSlots: u32 = 0;
  resultSlots: u32 = 0;
  /** The register that says where to return to. */
  link: u16 = 0;
  hasRefs = false;
  /** JavaScript has no values of some of its types. */
  isHidden = false;
  /** Four numbers at most go in, and one comes out. */
  isBrief = false;
  /** And all are `i32`. */
  isPlain = false;

  constructor(readonly kind: H) {}

  isSubtypeOf(other: DefType): boolean {
    "use inline";
    const depth = other.line.length;
    return this === other || (depth > 0 && depth < this.line.length && this.line[depth - 1] === other);
  }

  layOut(): void {
    this.paramSlots = slotsOfAll(this.params);
    this.resultSlots = slotsOfAll(this.results);
    this.link = Math.max(this.paramSlots, this.resultSlots);
    const all = this.params.concat(this.results);
    this.hasRefs = all.some(t => isRef(t));
    this.isHidden = all.some(t => isHidden(t));
    this.isBrief = this.link <= 4 && this.resultSlots <= 1 && !this.hasRefs && !this.isHidden;
    this.isPlain = this.isBrief && all.every(t => t === T.I32);
    let narrow = 0, wide = Near.Wide;
    const before = this.parent < 0 ? null : definitionOf(this.parent);
    for (const { type } of this.kind === H.Array ? [] : this.fields) {
      const suits = isTight(type) && (before?.kept.at(this.kept.length) ?? Kept.Tight) === Kept.Tight;
      this.kept.push(!isRef(type) ? Kept.AsNumber : suits ? Kept.Tight : this.kept.includes(Kept.Loose) ? Kept.Boxed : Kept.Loose);
      if (this.kept.at(-1) === Kept.Loose) this.places.push(0);
      else if (isRef(type)) this.places.push(this.refCount++);
      else if (type !== T.I64 && type !== T.F64 && type !== T.V128 && narrow < Near.Wide) this.places.push(narrow++);
      else if (type !== T.V128 && wide < Near.End) this.places.push(wide++);
      else this.places.push(Near.End + (this.wordCount += slotsOf(type)) - slotsOf(type));
    }
  }

  toString(): string {
    return "(" + this.params.map(kindName).join(", ") + ") -> [" + this.results.map(kindName).join(", ") + "]";
  }
}

/** All its values are structs, or arrays of what is tight. */
export function isTight(t: ValType): boolean {
  if (!isRef(t) || heapOf(t) < H.Defined) return isRef(t) && (heapOf(t) === H.Struct || heapOf(t) === H.None);
  const d = definitionOf(heapOf(t));
  return d.kind === H.Struct || (d.kind === H.Array && d.kept[0] === Kept.Tight);
}

export function isHidden(t: ValType): boolean {
  return t === T.V128 || (isRef(t) && (heapOf(t) === H.Exn || heapOf(t) === H.NoExn));
}

const defined: DefType[] = [];
const groups = new Map<string, i32>();

export function definitionOf(heap: i32): DefType {
  "use inline";
  return defined[heap - H.Defined];
}

/** While a group is being read, its members go by numbers from here. */
export function nextHeapType(): i32 {
  return H.Defined + defined.length;
}

function spell(t: ValType, first: i32): string {
  return isRef(t) && heapOf(t) >= first ? "@" + (t - first * 2) : "" + t;
}

function spelling(d: DefType, first: i32): string {
  const list = (types: ValType[]): string => types.map(t => spell(t, first)).join();
  const fields = d.fields.map(f => spell(f.type, first) + (f.isMutable ? "!" : "")).join();
  return d.kind + (d.isFinal ? "f" : "o") + spell(d.parent * 2, first) + "(" + list(d.params) + ")(" + list(d.results) + ")" + fields;
}

/** The heap type of the first of the group, and whether it is new. Then it has to be checked, or taken back. */
export function enter(group: DefType[]): i32 {
  const first = nextHeapType();
  const key = group.map(d => spelling(d, first)).join(";");
  const known = groups.get(key);
  if (known !== undefined) return known;
  for (const d of group) {
    d.id = nextHeapType();
    defined.push(d);
    d.line = d.parent < 0 ? [d] : definitionOf(d.parent).line.concat([d]);
    if (d.kind === H.Array) d.kept.push(isRef(d.fields[0].type) ? Kept.Tight : Kept.AsNumber);
  }
  const isTooTight = (d: DefType): boolean => d.kind === H.Array && d.kept[0] === Kept.Tight && !(isTight(d.fields[0].type) && d.line.every(each => each.kept.at(0) === Kept.Tight));
  for (let d = group.find(isTooTight); d !== undefined; d = group.find(isTooTight)) d.kept[0] = Kept.Loose;
  for (const d of group) d.layOut();
  groups.set(key, first);
  return first;
}

export function takeBack(group: DefType[]): void {
  const first = group[0].id;
  groups.delete(group.map(d => spelling(d, first)).join(";"));
  defined.length -= group.length;
}

export function funcType(params: ValType[], results: ValType[]): DefType {
  const d = new DefType(H.Func);
  d.params = params.slice();
  d.results = results.slice();
  return definitionOf(enter([d]));
}

export function i16Array(): DefType {
  const d = new DefType(H.Array);
  d.fields.push(new Field(T.I16, true));
  return definitionOf(enter([d]));
}

export function topOf(heap: i32): H {
  if (heap >= H.Defined) return definitionOf(heap).kind === H.Func ? H.Func : H.Any;
  return heap <= H.NoExn ? ((heap & ~1) as H) : heap === H.Bottom ? H.Bottom : H.Any;
}

function isSubHeap(a: i32, b: i32): boolean {
  if (a === b || a === H.Bottom) return true;
  if (a >= H.Defined && b >= H.Defined) return definitionOf(a).isSubtypeOf(definitionOf(b));
  if (topOf(a) !== topOf(b)) return false;
  if (a === H.NoFunc || a === H.NoExtern || a === H.NoExn || a === H.None || b === topOf(b)) return true;
  if (b === H.Eq) return a !== H.Any;
  return a >= H.Defined && definitionOf(a).kind === b;
}

export function isSubtype(a: ValType, b: ValType): boolean {
  if (a === b || a === T.Bottom) return true;
  return isRef(a) && isRef(b) && (isNullable(b) || !isNullable(a)) && isSubHeap(heapOf(a), heapOf(b));
}

export function areSubtypes(a: ValType[], b: ValType[]): boolean {
  return a.length === b.length && a.every((t, i) => isSubtype(t, b[i]));
}

function fieldFits(a: Field, b: Field): boolean {
  return a.isMutable === b.isMutable && isSubtype(a.type, b.type) && (!a.isMutable || a.type === b.type);
}

/** By what they are made of. */
export function canExtend(d: DefType, parent: DefType): boolean {
  if (d.kind !== parent.kind || d.fields.length < parent.fields.length) return false;
  return areSubtypes(parent.params, d.params) && areSubtypes(d.results, parent.results) && parent.fields.every((f, i) => fieldFits(d.fields[i], f));
}

const HEAP_NAMES = ["func", "nofunc", "extern", "noextern", "exn", "noexn", "any", "eq", "i31", "struct", "array", "none", "bottom"];

export function kindName(t: ValType): string {
  if (isRef(t)) return isNullable(t) ? "RefNull" : "Ref";
  return t === T.Bottom ? "Bottom" : t === T.I8 ? "I8" : t === T.I16 ? "I16" : ["I32", "I64", "F32", "F64", "V128"][-1 - t];
}

/** `types` are those of the module that speaks of it. */
export function nameOf(t: ValType, types: DefType[]): string {
  if (!isRef(t)) return kindName(t);
  const heap = heapOf(t);
  const name = heap < H.Defined ? HEAP_NAMES[heap] : "<" + HEAP_NAMES[definitionOf(heap).kind] + ":" + types.indexOf(definitionOf(heap)) + ">";
  return "(ref " + (isNullable(t) ? "null " : "") + name + ")";
}

export const BUILTINS = "cast test fromCharCodeArray intoCharCodeArray fromCharCode fromCodePoint charCodeAt codePointAt length concat substring equals compare".split(" ");
export const enum Does {
  Cast,
  Test,
  FromArray,
  IntoArray,
  FromCharCode,
  FromCodePoint,
  CharCodeAt,
  CodePointAt,
  Length,
  Concat,
  Substring,
  Equals,
  Compare,
}
/** e: an external reference. s: one that is not null. a: an array. */
const SIGNATURES = "es ei aiis eaii is is eii eii ei ees eiis eei eei".split(" ");
export const JS_STRING = "wasm:js-string";

function typeOfLetter(letter: string): ValType {
  return letter === "e" ? EXTERNREF : letter === "s" ? ref(H.Extern, false) : letter === "i" ? T.I32 : ref(i16Array().id, true);
}

export function signatureOfBuiltin(which: int): DefType {
  const types: ValType[] = SIGNATURES[which].split("").map(typeOfLetter);
  return funcType(types.slice(0, -1), types.slice(-1));
}
