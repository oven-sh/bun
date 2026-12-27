// Representations, memory, and the fast paths of the runtime in src/jsc/bindings/static_tier.
import {
  OOPS,
  VOLATILE,
  add,
  and,
  below,
  bitAnd,
  bitOr,
  bitXor,
  bits,
  choose,
  constant,
  declared,
  eq,
  ge,
  gt,
  int,
  likely,
  low,
  lt,
  mod,
  mul,
  mulHigh,
  ne,
  node,
  not,
  once,
  or,
  sar,
  seq,
  set,
  shl,
  shr,
  signed,
  slot,
  sub,
  toDouble,
  toInteger,
  tuple,
  umod,
  unlikely,
  unsigned,
  variable,
  when,
  type Code,
  type Kind,
  type Node,
  type Operand,
} from "./lir";
import type { Rep } from "./plan";
import { FUNCTIONS, RUNTIME } from "./runtime";
import { BOX, type Form } from "./words";

const MIN = -(2n ** 63n);
export const IMMORTAL = -(2 ** 31);
const EMPTY = RUNTIME.IMAGE + 256 * 20;
export const NO_INDEX = MIN;
/** As an `N`. */
export const NOT_A_NUMBER = MIN + 5n;

// Storage

/** The scalars that the `S` and `O` representations of value classes consist of. */
export const STRUCTS = new Map<Rep, { offset: number; rep: Rep }[]>();
const KINDS: Record<Rep, Kind> = { B: "w", f32: "f", f64: "d" };
export const shaped = (rep: Rep, word: (kind: Kind, n: number) => Node) =>
  STRUCTS.has(rep) ? tuple(STRUCTS.get(rep)!.map((w, n) => word(KINDS[w.rep] ?? "i", n))) : word(KINDS[rep] ?? "i", 0);
export const zero = (rep: Rep) => shaped(rep, kind => constant(kind, 0));
export const local = (name: string, rep: Rep) => shaped(rep, (kind, n) => variable(`${name}.${n}`, kind));
/** For a value of the program. Unlike the emitter's own integers, those of the program are never addresses. */
export function numberedLocal(id: number, rep: Rep) {
  const contentOf = (rep: Rep) => (/^(N|N32|B|[iu]\d+)$/.test(rep) ? "N" : "V");
  const word = ({ rep }: { rep: Rep }, n: number) =>
    declared(variable(`v${id}.${n}${contentOf(rep)}`, KINDS[rep] ?? "i"), contentOf(rep));
  if (STRUCTS.has(rep)) return tuple(STRUCTS.get(rep)!.map(word));
  const isNumber = rep === "i64" || rep === "N" || rep === "B";
  return declared(node("variable", KINDS[rep] ?? "i", undefined, 2 * id + +isNumber), isNumber ? "N" : "V");
}

/** Places with different heaps or representations never overlap, except within "bytes". One without a heap may overlap any. */
export interface Place {
  rep: Rep;
  base: Node;
  offset: number;
  heap?: string;
}
export const place = (rep: Rep, base: Operand, offset: number, heap?: string): Place => ({
  rep,
  base: int(base),
  offset,
  heap,
});
const heaps = new Map<Place["heap"], Map<string, number>>();
let heapCount = 0;
function accessOf({ rep, offset, heap }: Place) {
  const ofHeap = heaps.getOrInsertComputed(heap, () => new Map());
  const number = ofHeap.getOrInsertComputed(heap === "bytes" ? "" : rep, () => ++heapCount);
  return [offset, heap ? number : 0];
}
const partsOf = (p: Place) => STRUCTS.get(p.rep)?.map(w => place(w.rep, p.base, p.offset + w.offset, p.heap));
const NARROW: Record<Rep, string> = {
  B: "8Z",
  u8: "8Z",
  i8: "8S",
  u16: "16Z",
  i16: "16S",
  u32: "",
  i32: "",
  N32: "",
};
const FORMS: Record<Rep, Form> = { R: "Cell", slots: "Slots", data: "Data" };
/** Integers of every width are 64 bits once they are loaded. */
export function load(p: Place): Node {
  if (STRUCTS.has(p.rep)) return tuple(partsOf(p)!.map(load));
  if (p.rep in FORMS) return node("Load" + FORMS[p.rep], "i", [p.base], accessOf(p));
  if (!(p.rep in NARROW)) return node("Load", KINDS[p.rep] ?? "i", [p.base], accessOf(p));
  const word = node(`Load${NARROW[p.rep]}`, "w", [p.base], accessOf(p));
  return p.rep === "B" ? word : /^[iN]/.test(p.rep) ? signed(word) : unsigned(word);
}
/** An object that has just been allocated, as in open/emit.ts. */
const NEW = variable("new");
const cardAt = (address: Node) => place("u8", shr(address, Math.log2(RUNTIME.CARD)), RUNTIME.CARDS, "cards");
/** With the barrier of static_tier/tracing.h. */
export function store(p: Place, value: Operand): Node {
  if (STRUCTS.has(p.rep)) return seq(partsOf(p)!.map((part, n) => store(part, (value as Node).args[n])));
  const isFresh = p.base === NEW || p.base.op === "slot" || p.base === int(RUNTIME.STATE);
  if (isFresh || !/^([PRV]|slots|data)$/.test(p.rep) || typeof value !== "object" || value.op === "Const")
    return plainStore(p, value);
  return once(value, v =>
    once(p.base, base => [plainStore({ ...p, base }, v), plainStore(cardAt(add(base, p.offset)), 255)]),
  );
}
export function plainStore(p: Place, value: Operand): Node {
  if (STRUCTS.has(p.rep)) return seq(partsOf(p)!.map((part, n) => plainStore(part, (value as Node).args[n])));
  if (p.rep in FORMS) return node("Store" + FORMS[p.rep], "v", [int(value), p.base], accessOf(p));
  if (!(p.rep in NARROW)) return node("Store", "v", [constant(KINDS[p.rep] ?? "i", value), p.base], accessOf(p));
  const word = typeof value === "object" ? low(value) : constant("w", value);
  return node(`Store${NARROW[p.rep].slice(0, -1)}`, "v", [word, p.base], accessOf(p));
}
export const increase = (p: Place, by: number) => plainStore(p, add(p.rep in FORMS ? load(p) : low(load(p)), by));
export const state = (name: string, rep: Rep = "i64", offset = 0) =>
  place(rep, RUNTIME.STATE, RUNTIME[`&state.${name}`] - RUNTIME.STATE + offset, name);

export function native(name: string, ...operands: Operand[]): Node {
  const { index, result, params, effects } = FUNCTIONS.get(name)!;
  const args = params.map((letter, n) => {
    const a = typeof operands[n] === "object" ? operands[n] : int(operands[n]);
    return letter === "b" ? ne(a, 0) : letter === "w" ? low(a) : constant(letter as Kind, a);
  });
  const callee = load(place("i64", RUNTIME["&state.functions"], 8 * index, "functions"));
  const made = node(
    "CCall",
    result === "b" ? "w" : (result as Kind),
    [callee, ...args],
    effects === "exits" ? "writes" : effects,
  );
  return effects === "exits" ? seq(made, OOPS) : result === "b" ? bitAnd(made, 1) : made;
}

// Values

const shared = (body: (x: Node) => Code) => (x: Node) => once(x, body);
const same = (x: Node) => x;
export const isInteger = (n: Node) => ge(n, MIN + 8n);
export const isNumber = (x: Node, rep: Rep = "V") => (rep === "N" ? ge(x, MIN + 5n) : not(below(x, BOX)));
export const isReference = (x: Node, rep: Rep = "V") =>
  rep === "P" ? not(below(x, 16)) : below(sub(sar(x, 8), 1), BOX / 2 ** 8 - 1);
/** From -2^53 up to 2^53 - 1, which a double holds exactly. */
export const isSafe = (x: Node) => below(add(sar(x, 53), 1), 2);
const box = (x: Node) => add(bits(x), BOX);
/** NaN for what is not a number, but one that must not be boxed again. */
export const unbox = (x: Node) => bits(sub(x, BOX));
const codeOf = (n: Node) => bitAnd(n, 7);
const special = (p: Node) => add(p, MIN);
const numberOfCode = shared(code =>
  [
    [1, 0],
    [2, 0],
    [3, 1],
    [6, -0],
  ].reduce((rest, [n, value]) => node("Select", "d", [eq(code, n), constant("d", value), rest]), constant("d", NaN)),
);
const widen = shared(n => choose(likely(isInteger(n)), toDouble(n), numberOfCode(codeOf(n))));
const narrow = shared(x =>
  choose(likely(eq(x, x)), choose(unlikely(eq(bits(x), MIN)), int(MIN + 6n), toInteger(x)), MIN + 5n),
);
const CONVERSIONS: Record<string, (x: Node) => Node> = {
  "B P": x => unsigned(add(x, 2)),
  "P B": x => eq(x, 3),
  "P V": same,
  "V P": same,
  "P N": special,
  "N P": codeOf,
  "i64 N": same,
  "N i64": same,
  "i64 N32": same,
  "N32 i64": same,
  "i64 f64": toDouble,
  "f64 i64": toInteger,
  "i64 V": x => box(toDouble(x)),
  "V i64": x => toInteger(unbox(x)),
  "f64 V": box,
  "V f64": unbox,
  "N f64": widen,
  "f64 N": narrow,
  "N V": shared(n =>
    choose(
      isInteger(n),
      box(toDouble(n)),
      choose(unlikely(isNumber(n, "N")), box(choose(eq(codeOf(n), 5), constant("d", NaN), -0)), codeOf(n)),
    ),
  ),
  "V N": shared(v => choose(isNumber(v), narrow(unbox(v)), special(v))),
  "N32 N": shared(n => choose(likely(ge(n, IMMORTAL + 8)), n, special(codeOf(n)))),
  "N N32": shared(n => choose(likely(isInteger(n)), n, add(codeOf(n), IMMORTAL))),
  "f32 f64": x => node("FloatToDouble", "d", [x]),
  "f64 f32": x => node("DoubleToFloat", "f", [x]),
};
const unpacked = (rep: Rep) => ({ R: "P", N32: "N", f32: "f64", B: "P" })[rep] ?? (rep in NARROW ? "i64" : undefined);
/** Between representations that have no value in common, which only dead code asks for, the result is zero. */
export function convert(code: Node, from: Rep, to: Rep): Node {
  if (from === to) return code;
  const direct = CONVERSIONS[`${from} ${to}`];
  if (direct) return direct(code);
  const via = unpacked(from) ?? unpacked(to);
  if (via) return via === from || via === to ? code : convert(convert(code, from, via), via, to);
  if (STRUCTS.has(from) && from.slice(1) === to.slice(1))
    return tuple(to[0] === "O" ? [...code.args, int(8)] : code.args.slice(0, -1));
  if (from[0] === "O") return convert(code.args.at(-1)!, "P", to);
  return to[0] === "O" && from[0] !== "S" ? tuple(zero(to).args.with(-1, convert(code, from, "P"))) : zero(to);
}

export const isNonzero = (x: Node) => gt(node("Abs", "d", [x]), 0);
export const purify = shared(x => choose(likely(eq(x, x)), x, NaN));
export const toNumber = shared(v => choose(likely(isNumber(v)), unbox(v), native("other_to_number", v)));
// A conversion that overflows gives one of the two extremes, whose top two bits differ.
export const toInt32 = shared(x =>
  once(toInteger(x), n => choose(likely(ge(bitXor(n, shl(n, 1)), 0)), low(n), native("wrap_int32", x))),
);
const doubleIndex = shared(x => once(toInteger(x), n => choose(likely(eq(toDouble(n), x)), n, NO_INDEX)));
export const INDICES: Record<Rep, (x: Node) => Node> = {
  f64: doubleIndex,
  N: shared(n => choose(unlikely(eq(n, MIN + 6n)), int(0), n)),
  V: shared(v =>
    choose(likely(isNumber(v)), doubleIndex(unbox(v)), choose(below(v, 16), int(NO_INDEX), native("name_index", v))),
  ),
};
/** Of natural numbers up to 2^62. The back end divides even by a constant, which takes tens of cycles. */
export function quotient(x: Node, by: bigint) {
  const width = by.toString(2).length;
  return by & (by - 1n) ? shr(mulHigh(x, (1n << BigInt(62 + width)) / by + 1n), width - 2) : shr(x, width - 1);
}
export function remainder(a: Node, b: Node, isNatural = false) {
  if (b.op !== "Const" || b.x <= 0n)
    return once(a, x =>
      once(b, y => choose(likely(eq(shr(bitOr(x, y), 32), 0)), unsigned(umod(low(x), low(y))), mod(x, y))),
    );
  const ofNatural = (x: Node) => (b.x & (b.x - 1n) ? sub(x, mul(quotient(x, b.x), b)) : bitAnd(x, b.x - 1n));
  return once(a, x =>
    isNatural ? ofNatural(x) : choose(likely(ge(x, 0)), ofNatural(x), sub(int(0), once(sub(int(0), x), ofNatural))),
  );
}

/** With the products of `f64_pow`, in its order. */
export const power = (base: Node, n: number, sofar?: Node): Node =>
  once(base, x => {
    const product = n & 1 ? (sofar ? mul(sofar, x) : x) : sofar;
    return n > 1 ? power(mul(x, x), n >> 1, product) : product;
  });
export const powerOfTwo = shared(n =>
  choose(
    likely(below(add(n, 1022), 2046)),
    bits(shl(add(n, 1023), 52)),
    native("f64_pow", constant("d", 2), toDouble(n)),
  ),
);

/** As "hash_bits" in static_tier/text.h. */
export const hashOfBits = (x: Node, isNumber: Node) =>
  shr(mul(bitXor(x, shr(x, 32)), choose(isNumber, int(0xc375d3390972e715n), int(0x9e3779b97f4a7c15n))), 35);

export const min = (a: Node, b: Node) => node("Select", "i", [lt(a, b), a, b]);
export const max = (a: Node, b: Node) => node("Select", "i", [gt(a, b), a, b]);

// Objects

export const HEADER = (p: Node) => place("i32", p, 0, "header");
export const tagOf = (p: Node) => node("Load16Z", "w", [p], accessOf(HEADER(p)));
export const LENGTH = (p: Node) => place("u32", p, 4, "length");
export const DATA = (p: Node) => place("data", p, 8, "data");
export const EXTRA = (p: Node) => place("u32", p, 12, "extra");
/** Where those of a typed array are. It takes the place of both. */
export const bytesOf = (view: Node) => load(place("i64", view, 8, "data"));
export const lengthOf = (p: Node) => load(LENGTH(p));
/** Where the characters are, of a string that may be a rope. */
export const charactersOf = (s: Node) =>
  once(load(DATA(s)), data => choose(likely(ne(data, 0)), data, native("str_flatten", s)));
export const isWide = (s: Node) => bitAnd(low(load(EXTRA(s))), 1);
export const byteAt = (table: number, index: Node) => load(place("B", index, table, "constant"));
export const register = (n: number) => state("re_registers", "i32", 4 * n);

const registerAt = (n: Node) => ({
  ...register(0),
  base: add(shl(bitAnd(n, RUNTIME.RE_REGISTERS - 1), 2), RUNTIME.STATE),
});

export function binOf(size: number) {
  const shift = 29 - Math.clz32(size - 1);
  return (
    (size <= 64 ? Math.max(2, (size + 3) >> 2) : 17 + (shift - 4) * 4 + (((size - 1) >> shift) & 3)) + RUNTIME.BINS
  );
}

export const wordFor = (p: Node) => (p.op === "Const" ? p : unsigned(node("NarrowCell", "w", [p])));
const freeList = (bin: Operand) => place("R", shl(int(bin), 2), RUNTIME["&state.free"], "free");
/** 0 for a large allocation. */
const binAt = (p: Node) =>
  load(place("u8", mul(shr(p, RUNTIME.PAGE_BITS), RUNTIME["sizeof(Page)"]), RUNTIME["&state.pages"], "page"));

/** As GRANULE in heap.h. */
let leastCell = 16;
export const setLeastCell = (size: number) => void (leastCell = size);
/** As `new_cell`. Neighboring cells are the rule, so the run is shifted past each. */
export function newCell(o: Node, size: number): Code {
  const bin = binOf(Math.max(size, leastCell));
  const [free, first, step] = [0, 8, 16].map(offset => state("runs", "i64", 24 * bin + offset));
  return once(load(free), cells =>
    when(
      likely(ne(bitAnd(cells, 1), 0)),
      [set(o, load(first)), store(free, shr(cells, 1)), store(first, add(o, load(step)))],
      set(o, native("refill", bin)),
    ),
  );
}
/** For a class whose instances are dropped. */
export function reuseCell(o: Node, size: number): Code {
  const list = freeList(binOf(Math.max(size, leastCell)));
  return [set(o, load(list)), when(likely(ne(o, 0)), plainStore(list, load(place("R", o, 4))), newCell(o, size))];
}
/** The cell may be old, and filling it again has no barrier. */
export const recycle = (o: Node, size?: number) =>
  once(size ? int(binOf(Math.max(size, leastCell))) : binAt(o), n => [
    plainStore(place("i64", o, 0), shl(wordFor(load(freeList(n))), 32)),
    plainStore(cardAt(o), 255),
    plainStore(freeList(n), o),
  ]);

export const newInArena = (o: Node, size: number): Code => [
  set(o, load(state("arena.next"))),
  when(unlikely(gt(add(o, size), load(state("arena.end")))), set(o, native("arena_refill"))),
  store(state("arena.next"), add(o, size)),
  // See references.h.
  size % 16 > 0 && when(unlikely(ne(shr(o, 32), 0)), store(state("arena.next"), add(o, (size + 15) & -16))),
];
export function tableGet(table: Node, key: number, hint: number, isExpected = false): Node {
  const n = load(state("table_hints", "u32", 4 * hint));
  return once(table, t =>
    choose(
      isExpected ? unlikely(eq(t, 0)) : eq(t, 0),
      int(4),
      once(add(t, mul(n, 12)), entry =>
        choose(
          likely(
            and(below(n, load(place("u32", t, 0, "table"))), eq(low(load(place("u32", entry, 20, "table"))), key)),
          ),
          load(place("V", entry, 24, "table")),
          native("table_get_slow", t, key, hint),
        ),
      ),
    ),
  );
}

const extreme = (name: string, wins: typeof lt) => (a: Node, b: Node) =>
  once(a, x =>
    once(b, y => choose(wins(x, y), x, choose(likely(or(wins(y, x), eq(bits(x), bits(y)))), y, native(name, x, y)))),
  );

/** From the least significant. */
const bytesAt = (address: Node, { x: size }: Node, { x: big }: Node) =>
  Array.from({ length: big ? Number(size) : 1 }, (_, n) =>
    place(big ? "u8" : `u${8n * size}`, address, big ? Number(size) - 1 - n : 0),
  );
/** Its place as a float and as an integer. One whose bytes are in reverse passes through the frame. */
function floatAt(view: Node, at: Node, { x: size }: Node, { x: big }: Node) {
  const address = big ? slot("float", 8) : add(bytesOf(view), at);
  return (size === 4n ? ["f32", "u32"] : ["f64", "i64"]).map(rep => place(rep, address, 0));
}

/** The image starts with the strings of one Latin-1 character. */
export const CHARACTER_SIZE = 20;
const narrowCharacter = (code: Node) => add(mul(code, CHARACTER_SIZE), RUNTIME.IMAGE);
/** `s[n]`, where that is within bounds. */
export const characterAt = (s: Node, n: Node) =>
  once(load(DATA(s)), data =>
    choose(
      likely(ne(data, 0)),
      choose(
        unlikely(isWide(s)),
        IN_LINE.str_unit(load(place("u16", add(data, shl(n, 1)), 0, "text"))),
        narrowCharacter(load(place("u8", add(data, n), 0, "text"))),
      ),
      IN_LINE.str_unit(native("str_rope_code", s, n)),
    ),
  );

/** The natives of natives.ts that need no call. */
export const IN_LINE: Record<string, (...args: Node[]) => Node> = {
  host_may_stop() {
    const { base, offset } = state("stack_limit");
    return unlikely(lt(node("Load", "i", [base], [offset, VOLATILE]), 0));
  },
  f64_min: extreme("f64_min", lt),
  f64_max: extreme("f64_max", gt),
  sqrt: x => node("Sqrt", "d", [x]),
  floor: x => node("Floor", "d", [x]),
  ceil: x => node("Ceil", "d", [x]),
  trunc: x => node("FTrunc", "d", [x]),
  num_fround: x => convert(convert(x, "f64", "f32"), "f32", "f64"),
  num_imul: (a, b) => signed(mul(low(a), low(b))),
  num_clz: x => unsigned(node("Clz", "w", [low(x)])),
  str_code: (s, n) =>
    once(load(DATA(s)), data =>
      choose(
        likely(ne(data, 0)),
        choose(
          unlikely(isWide(s)),
          load(place("u16", add(data, shl(n, 1)), 0, "text")),
          load(place("u8", add(data, n), 0, "text")),
        ),
        native("str_rope_code", s, n),
      ),
    ),
  str_unit: x =>
    once(bitAnd(x, 0xffff), code =>
      choose(likely(below(code, 256)), narrowCharacter(code), native("str_wide_unit", code)),
    ),
  str_hash: s => once(shr(load(EXTRA(s)), 3), hash => choose(ne(hash, 0), hash, native("str_rehash", s))),
  text_add: (at, s) => choose(eq(s, EMPTY), at, native("text_copy", at, s)),
  address_of: p => p,
  str_is_wide: isWide,
  // The strings of one Latin-1 character are the first of the image, in order.
  str_compare: (a, b) => choose(and(below(a, EMPTY), below(b, EMPTY)), sub(a, b), native("str_compare", a, b)),
  f64_mod: (a, b) =>
    once(a, x =>
      once(b, y =>
        once(low(toInteger(x)), n =>
          once(low(toInteger(y)), d =>
            choose(
              likely(and(eq(bits(toDouble(n)), bits(x)), eq(toDouble(d), y), ge(n, 0), gt(d, 0))),
              toDouble(umod(n, d)),
              native("f64_mod", x, y),
            ),
          ),
        ),
      ),
    ),
  round_half_up: x =>
    once(x, n =>
      once(node("Abs", "d", [n]), size =>
        choose(
          likely(and(gt(size, 0.5), lt(size, 2 ** 51))),
          node("Floor", "d", [add(n, 0.5)]),
          choose(lt(size, 0.5), mul(n, 0), native("round_half_up", n)),
        ),
      ),
    ),
  // The sum has no bits left for a fraction, so it is rounded to even.
  clamp_byte: x => once(x, n => choose(gt(n, 0), choose(lt(n, 255), low(bits(add(n, 2 ** 52))), 255), 0)),
  bytes_get_float(view, at, size, big) {
    if (size.op !== "Const" || big.op !== "Const") return native("bytes_get_float", view, at, size, big);
    const [float, word] = floatAt(view, at, size, big);
    const value = purify(convert(load(float), float.rep, "f64"));
    return seq(!!big.x && store(word, IN_LINE.bytes_get(view, at, size, big)), value);
  },
  bytes_set_float(view, at, size, big, x) {
    if (size.op !== "Const" || big.op !== "Const") return native("bytes_set_float", view, at, size, big, x);
    const [float, word] = floatAt(view, at, size, big);
    const turn = !!big.x && once(load(word), bits => IN_LINE.bytes_set(view, at, size, big, bits));
    return seq(store(float, convert(x, "f64", float.rep)), turn);
  },
  bytes_get: (view, at, size, big) =>
    size.op !== "Const" || big.op !== "Const"
      ? native("bytes_get", view, at, size, big)
      : bytesAt(add(bytesOf(view), at), size, big)
          .map((p, n) => shl(load(p), 8 * n))
          .reduce((a, b) => add(a, b)),
  bytes_set: (view, at, size, big, value) =>
    size.op !== "Const" || big.op !== "Const"
      ? native("bytes_set", view, at, size, big, value)
      : once(add(bytesOf(view), at), to => bytesAt(to, size, big).map((p, n) => store(p, shr(value, 8 * n)))),
  re_search: (code, s, ...rest) =>
    once(load(place("u32", add(bytesOf(code), shl(lengthOf(code), 2)), -4, "constant")), entry =>
      once(unsigned(shr(mul(low(code), RUNTIME.GATE_FACTOR | 0), 32 - RUNTIME.GATE_BITS)), n => {
        const gate = place("u8", n, RUNTIME.GATES, "gates");
        const text = place("i64", RUNTIME.GATES, 1 << RUNTIME.GATE_BITS, "gates");
        return once(add(low(load(gate)), 1), count =>
          choose(
            likely(ne(count, RUNTIME.DETOUR)),
            seq(
              plainStore(gate, count),
              plainStore(text, s),
              choose(
                ne(entry, 0),
                node("CCall", "i", [entry, s, ...rest], "writes"),
                native("re_interpret", code, s, ...rest),
              ),
            ),
            native("re_search", code, s, ...rest),
          ),
        );
      }),
    ),
  re_capture: n => load(registerAt(n)),
  re_set: (n, value) => store(registerAt(n), value),
};
/** Whether a string of the same length has the characters of `text`, which is at `address`. */
export function hasText(s: Node, text: string, address: Node) {
  const slowly = native("str_matches", s, address, 0);
  if (text.length > 24 || /[^\0-\xff]/.test(text)) return slowly;
  const bytes = Buffer.from(text, "latin1");
  const size = Math.min(4, 2 ** Math.floor(Math.log2(text.length)));
  const offsets = Array.from({ length: Math.ceil(text.length / size) }, (_, n) =>
    Math.min(n * size, text.length - size),
  );
  return choose(
    unlikely(isWide(s)),
    slowly,
    once(load(DATA(s)), data =>
      and(...offsets.map(at => eq(low(load(place(`u${8 * size}`, data, at, "text"))), bytes.readUIntLE(at, size)))),
    ),
  );
}

export const primitive = (name: string, ...args: Node[]) =>
  IN_LINE[name]?.(...args) ?? native(FUNCTIONS.has(name) ? name : `math_${name}`, ...args);
