// Representations, memory, and the fast paths of the runtime in src/jsc/bindings/static_tier.
import {
  OOPS,
  add,
  and,
  below,
  bitAnd,
  bitXor,
  bits,
  choose,
  constant,
  eq,
  ge,
  gt,
  int,
  le,
  likely,
  low,
  lt,
  mul,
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
  sub,
  toDouble,
  toInteger,
  tuple,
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

const MIN = -(2n ** 63n);
export const IMMORTAL = -(2 ** 31);
const EMPTY = RUNTIME.IMAGE + 256 * 20;
export const NO_INDEX = MIN;

// Storage

/** The scalars that the `S` and `O` representations of value classes consist of. */
export const STRUCTS = new Map<Rep, { offset: number; rep: Rep }[]>();
const KINDS: Record<Rep, Kind> = { B: "w", f32: "f", f64: "d" };
export const shaped = (rep: Rep, word: (kind: Kind, n: number) => Node) =>
  STRUCTS.has(rep) ? tuple(STRUCTS.get(rep)!.map((w, n) => word(KINDS[w.rep] ?? "i", n))) : word(KINDS[rep] ?? "i", 0);
export const zero = (rep: Rep) => shaped(rep, kind => constant(kind, 0));
export const local = (name: string, rep: Rep) => shaped(rep, (kind, n) => variable(`${name}.${n}`, kind));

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
const heaps = new Map<string, number>();
function accessOf({ rep, offset, heap }: Place) {
  const name = heap === "bytes" ? heap : `${heap} ${rep}`;
  if (!heaps.has(name)) heaps.set(name, heaps.size + 1);
  return [offset, heap ? heaps.get(name) : 0];
}
const partsOf = (p: Place) => STRUCTS.get(p.rep)?.map(w => place(w.rep, p.base, p.offset + w.offset, p.heap));
const NARROW: Record<Rep, string> = {
  B: "8Z",
  u8: "8Z",
  i8: "8S",
  u16: "16Z",
  i16: "16S",
  u32: "",
  R: "",
  i32: "",
  N32: "",
};
/** Integers of every width are 64 bits once they are loaded. */
export function load(p: Place): Node {
  if (STRUCTS.has(p.rep)) return tuple(partsOf(p)!.map(load));
  if (!(p.rep in NARROW)) return node("Load", KINDS[p.rep] ?? "i", [p.base], accessOf(p));
  const word = node(`Load${NARROW[p.rep]}`, "w", [p.base], accessOf(p));
  return p.rep === "B" ? word : /^[iN]/.test(p.rep) ? signed(word) : unsigned(word);
}
export function store(p: Place, value: Operand): Node {
  if (STRUCTS.has(p.rep)) return seq(partsOf(p)!.map((part, n) => store(part, (value as Node).args[n])));
  if (!(p.rep in NARROW)) return node("Store", "v", [constant(KINDS[p.rep] ?? "i", value), p.base], accessOf(p));
  const word = typeof value === "object" ? low(value) : constant("w", value);
  return node(`Store${NARROW[p.rep].slice(0, -1)}`, "v", [word, p.base], accessOf(p));
}
export const increase = (p: Place, by: number) => store(p, add(low(load(p)), by));
export const state = (name: string, rep: Rep = "i64", offset = 0) =>
  place(rep, RUNTIME.STATE, RUNTIME[`&state.${name}`] - RUNTIME.STATE + offset, name);

export function native(name: string, ...operands: Operand[]): Node {
  const { index, result, params, effects } = FUNCTIONS.get(name)!;
  const args = params.map((letter, n) => {
    const a = typeof operands[n] === "object" ? operands[n] : int(operands[n]);
    return letter === "b" ? ne(a, 0) : letter === "w" ? low(a) : constant(letter as Kind, a);
  });
  const callee = load(state("functions", "i64", 8 * index));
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
export const isNumber = (x: Node, rep: Rep = "V") => (rep === "N" ? ge(x, MIN + 5n) : ne(shr(x, 32), 0));
export const isReference = (x: Node, rep: Rep = "V") =>
  rep === "P" ? not(below(low(x), 16)) : below(sub(x, 16), 2 ** 32 - 16);
/** From -2^53 up to 2^53 - 1, which a double holds exactly. */
export const isSafe = (x: Node) => below(add(sar(x, 53), 1), 2);
const box = (x: Node) => add(bits(x), 2 ** 32);
/** NaN for what is not a number, but one that must not be boxed again. */
export const unbox = (x: Node) => bits(sub(x, 2 ** 32));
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

export const isNonzero = shared(x => or(gt(x, 0), lt(x, 0)));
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
export const min = (a: Node, b: Node) => node("Select", "i", [lt(a, b), a, b]);
export const max = (a: Node, b: Node) => node("Select", "i", [gt(a, b), a, b]);

// Objects

export const HEADER = (p: Node) => place("i32", p, 0, "header");
export const LENGTH = (p: Node) => place("u32", p, 4, "length");
export const DATA = (p: Node) => place("R", p, 8, "data");
export const EXTRA = (p: Node) => place("u32", p, 12, "extra");
export const lengthOf = (p: Node) => load(LENGTH(p));
export const isWide = (s: Node) => bitAnd(low(load(EXTRA(s))), 1);
export const byteAt = (table: number, index: Node) => load(place("B", index, table, "constant"));
export const register = (n: number) => state("re_registers", "i32", 4 * n);

const registerAt = (n: Node) => ({
  ...register(0),
  base: add(shl(bitAnd(n, RUNTIME.RE_REGISTERS - 1), 2), RUNTIME.STATE),
});

/** As `new_cell`. */
export function newCell(o: Node, size: number, cyclic: boolean): Code {
  const shift = 29 - Math.clz32(size - 1);
  const bin =
    (size <= 64 ? Math.max(2, (size + 3) >> 2) : 17 + (shift - 4) * 4 + (((size - 1) >> shift) & 3)) +
    +cyclic * RUNTIME.BINS;
  const page = variable("page");
  const free = place("R", page, 0, "page");
  return [
    cyclic && when(unlikely(ge(load(state("used_pages")), load(state("next_collection")))), native("collect_cycles")),
    set(page, load(state("current", "i64", 8 * bin))),
    set(o, load(free)),
    when(unlikely(eq(o, 0)), [set(page, native("refill", bin)), set(o, load(free))]),
    store(free, load(place("R", o, 4))),
    increase(place("i32", page, 4, "page"), 1),
  ];
}
/** As `free_cell`. */
export const freeCell = (o: Node) =>
  once(add(mul(shr(o, RUNTIME.PAGE_BITS), RUNTIME["sizeof(Page)"]), RUNTIME["&state.pages"]), page => [
    store(place("R", o, 0), 0),
    store(place("R", o, 4), load(place("R", page, 0, "page"))),
    store(place("R", page, 0, "page"), o),
    once(sub(low(load(place("i32", page, 4, "page"))), 1), used => [
      store(place("i32", page, 4, "page"), used),
      when(unlikely(le(used, 0)), native("page_changed", page)),
    ]),
  ]);
export const newInArena = (o: Node, size: number): Code => [
  set(o, load(state("arena.next"))),
  when(unlikely(gt(add(o, size), load(state("arena.end")))), set(o, native("arena_refill"))),
  store(state("arena.next"), add(o, size)),
];
export function tableGet(table: Node, key: number, hint: number): Node {
  const n = load(state("table_hints", "u32", 4 * hint));
  return once(table, t =>
    choose(
      eq(t, 0),
      int(4),
      once(add(t, mul(n, 12)), entry =>
        choose(
          likely(
            and(below(n, load(place("u32", t, 0, "table"))), eq(low(load(place("u32", entry, 12, "table"))), key)),
          ),
          load(place("V", entry, 16, "table")),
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

/** The natives of natives.ts that need no call. */
export const IN_LINE: Record<string, (...args: Node[]) => Node> = {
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
        unlikely(isWide(s)),
        load(place("u16", add(data, shl(n, 1)), 0, "text")),
        load(place("u8", add(data, n), 0, "text")),
      ),
    ),
  str_unit: x =>
    once(bitAnd(x, 0xffff), code =>
      choose(likely(below(code, 256)), add(mul(code, 20), RUNTIME.IMAGE), native("str_wide_unit", code)),
    ),
  str_hash: s => once(shr(load(EXTRA(s)), 3), hash => choose(ne(hash, 0), hash, native("str_rehash", s))),
  text_add: (at, s) => choose(eq(s, EMPTY), at, native("text_copy", at, s)),
  re_capture: n => load(registerAt(n)),
  re_set: (n, value) => store(registerAt(n), value),
};
export const primitive = (name: string, ...args: Node[]) =>
  IN_LINE[name]?.(...args) ?? native(FUNCTIONS.has(name) ? name : `math_${name}`, ...args);
