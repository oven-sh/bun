// Random functions have to do the same before and after optimize.ts: bun lines.ts <seed> <seconds>
//
// Unlike optimize.test.ts, this has all operations and a memory with aliases. A function takes its constants and inputs from around a few bounds,
// and repeats its expressions with small changes, so that one test bears on the next.

import { CARDS, CONTENTS, Hints, LAYOUTS, optimize, type Hunch } from "../../../src/parts/optimize";
import { RUNTIME } from "../../../src/runtime";
import { randomOf, type Random } from "./program";
import { backward, forward, Values, type Range, type Value } from "./values";

const view = new DataView(new ArrayBuffer(8));
const bitsOf = (x: number) => (x !== x ? 0x7ff8n << 48n : (view.setFloat64(0, x), view.getBigUint64(0)));
const doubleOf = (bits: bigint) => (view.setBigUint64(0, bits), view.getFloat64(0));
const BOUNDS = [
  0,
  0,
  2,
  4,
  16,
  2 ** 20,
  2 ** 28,
  RUNTIME.IMAGE,
  RUNTIME.HEAP,
  2 ** 31,
  2 ** 32,
  2 ** 32,
  2 ** 51,
  2 ** 52,
  2 ** 53,
  2 ** 63,
  -(2 ** 31),
];
const DOUBLES = [
  0,
  -0,
  1,
  -1,
  2,
  -3,
  0.5,
  2 ** 20 - 1,
  2 ** 22 + 1,
  2 ** 31 - 1,
  2 ** 31,
  -(2 ** 31),
  2 ** 53,
  NaN,
  Infinity,
];
const [KEEPS, CHANGES] = [1, 2];
const cut = (kind: string, n: bigint) => BigInt.asUintN(kind === "w" ? 32 : 64, n);
/** Of the operands with their signs, or as doubles, and of their bits. */
const OPERATIONS: Record<string, (x: any, y: any, a: bigint, b: bigint, width: bigint) => any> = {
  Equal: (x, y) => x === y,
  NotEqual: (x, y) => x !== y,
  Below: (_x, _y, a, b) => a < b,
  LessThan: (x, y) => x < y,
  LessEqual: (x, y) => x <= y,
  GreaterThan: (x, y) => x > y,
  GreaterEqual: (x, y) => x >= y,
  Add: (x, y) => x + y,
  Sub: (x, y) => x - y,
  Mul: (x, y) => x * y,
  Div: (x, y) => x / y,
  Mod: (x, y) => x % y,
  BitAnd: (x, y) => x & y,
  BitOr: (x, y) => x | y,
  BitXor: (x, y) => x ^ y,
  Shl: (x, _y, _a, b, width) => x << (b % width),
  SShr: (x, _y, _a, b, width) => x >> (b % width),
  ZShr: (_x, _y, a, b, width) => a >> (b % width),
  IToD: x => Number(x),
  DToI: x => (Math.abs(x) < 2 ** 63 ? BigInt(Math.trunc(x)) : 1n << 63n),
  SExt32: x => x,
  Floor: x => Math.floor(x),
};
const KINDS: Record<string, string> = { Trunc: "w", ZExt32: "i", SExt32: "i", DToI: "i", IToD: "d", Floor: "d" };
function compute(op: string, kind: string, a: bigint, b: bigint): [kind: string, bits: bigint] {
  const width = kind === "w" ? 32 : 64;
  const [x, y] = [a, b].map(n => (kind === "d" ? doubleOf(n) : BigInt.asIntN(width, n)));
  const result = OPERATIONS[op]?.(x, y, a, b, BigInt(width)) ?? a;
  const made =
    op === "BitwiseCast" ? (kind === "d" ? "i" : "d") : typeof result === "boolean" ? "w" : (KINDS[op] ?? kind);
  // A NaN keeps its bits. Not for Sub, which stands in for the test that a value is a number.
  return [made, cut(made, op === "Mul" && x !== x ? a : typeof result === "number" ? bitsOf(result) : BigInt(result))];
}

/** Its first calls and stores, and its result. */
function run(lines: string[][], inputs: bigint[], seed: number) {
  const labels = new Map(lines.flatMap(([op, label], n) => (op === "Block" ? [[+label, n]] : [])));
  const any = (key: string) => inputs[Bun.hash.xxHash32(key, seed) % inputs.length];
  const [values, kinds, variables, log]: [bigint[], string[], bigint[], string[]] = [[], [], [], []];
  // There are two objects, with their layouts at the offset 0.
  const memory = new Map<string, bigint>();
  const fill = (...offsets: number[]) =>
    offsets.forEach(at => [0, 1].forEach(o => memory.set(`${o} ${at}`, any(`${o} ${at} ${log.length}`))));
  fill(0, 8, 16);
  for (let next = 0, steps = 0; log.length < 40; steps++) {
    if (steps > 1e6) return "hangs";
    const at = next++;
    const [op, ...words] = lines[at];
    const operand = (n: number) => values[+words[n]] + 0n;
    const give = (kind: string, bits: bigint) => (values[at] = cut((kinds[at] = kind), bits));
    const go = (n: number) => (next = labels.get(Math.abs(+words[n]))!);
    const place = (n: number) => `${operand(n) & 1n} ${words[n + 1]}`;
    if (op === "Block" || op === "Mark") continue;
    if (op === "Return") return `${log} ${operand(0)}`;
    if (op === "Parameters") words.forEach((_, n) => (variables[n] = any(`${n}`)));
    else if (op === "Const")
      give(words[0], BigInt({ "@1": RUNTIME.IMAGE, "@2": RUNTIME.HEAP - 1 }[words[1]] ?? words[1]));
    else if (op === "Get") give(words[0], variables[+words[1]] ?? 0n);
    else if (op === "Set") variables[+words[1]] = operand(0);
    else if (op === "Jump") go(0);
    else if (op === "Branch") go(operand(0) ? 1 : 2);
    else if (op === "Switch") go(words.findIndex((word, n) => n && !(n & 1) && BigInt(word) === operand(0)) + 1 || 1);
    else if (op === "Select") give(kinds[+words[1]], operand(operand(0) ? 1 : 2));
    else if (op === "Load") give(words[0], memory.get(place(1))!);
    else if (op === "Load8Z") give("w", memory.get(place(0))! & 255n);
    else if (op === "Store" || op === "Store8") {
      const mask = op === "Store8" ? 255n : cut(kinds[+words[0]], -1n);
      memory.set(place(1), ((memory.get(place(1)) ?? 0n) & ~mask) | (operand(0) & mask));
      log.push(`${operand(0)} at ${operand(1)}`);
    } else if (op === "Invoke") {
      give("i", any(`${log.push(`call ${words[2]} of ${operand(5)}`)}`));
      fill(8, 16, +words[1] === KEEPS ? 8 : 0);
      if (+words[3]) go(values[at] % 3n ? 3 : 4);
    } else {
      const [kind, a, b] = [kinds[+words[0]], operand(0), operand(words.length - 1)];
      if (kind !== kinds[+words.at(-1)!] && !op.includes("Sh")) return `line ${at} mixes kinds`;
      give(...compute(op, kind, a, b));
    }
  }
  return `${log}`;
}

function generate(random: Random) {
  const bounds = [0, 1, 2].map(() => BigInt(random.pick(BOUNDS)));
  const near = () => cut("i", random.pick(bounds) + BigInt(random.pick([-2, -1, -1, 0, 0, 1, 1, 2])));
  const boxed = () => bitsOf(random.pick(DOUBLES)) + 2n ** 32n;
  const shift = random.pick([1, 2, 28, 31, 32, 33, 63, 64]);
  const inputs = Array.from({ length: 40 }, () =>
    cut(
      "i",
      random.pick([
        near,
        near,
        near,
        near,
        boxed,
        () => near() + near(),
        () => (near() << BigInt(shift)) - BigInt(random.below(2)),
      ])(),
    ),
  );
  /** An expression takes its choices from a tape, which an earlier one may have had. */
  let [tape, position, tapes] = [[] as number[], 0, [] as number[][]];
  const below = (n: number) => (tape[position++] ??= random.below(1e6)) % n;
  const pick = <T>(...list: T[]) => list[below(list.length)];
  function again<T>(make: () => T) {
    const outer = [tape, position] as const;
    [tape, position] = [tapes.length && random.chance(0.7) ? [...random.pick(tapes)] : [], 0];
    if (random.chance(0.4)) tape[random.below(tape.length)] = random.below(1e6);
    const made = make();
    return (tapes.push(tape), ([tape, position] = outer), made);
  }
  const lines = ["Block 0", "Parameters i i i i i i"];
  const line = (...words: unknown[]) => lines.push(words.join(" ")) - 1;
  const constant = (kind: string, n: bigint | number = near()) =>
    line("Const", kind, BigInt.asIntN(kind === "w" ? 32 : 64, BigInt(n)));
  const [count, variables, deepest] = [2 + below(10), 1 + below(3), below(4)];
  let [nextBlock, nextVariable, earlier] = [count + 1, 6, [line("Get i 5")]];
  const simple = () => (below(4) ? line("Get i", below(variables)) : pick(...earlier));
  const load = (head: string) =>
    line(head, simple(), pick(`0 ${LAYOUTS}`, `0 ${LAYOUTS}`, "0 0", "8 0", "8 0", "16 0"));
  const small = (depth: number) => line(pick("ZExt32", "SExt32"), integer("w", depth));
  const box = (n: number) => line("Add", line("BitwiseCast", n), constant("i", 2 ** 32));
  const double = (depth: number): number =>
    pick(
      () => line("IToD", small(depth - 1)),
      () => line("IToD", small(0)),
      () => line("Const d", bitsOf(random.pick(DOUBLES))),
      () =>
        line(
          "Sub",
          line("BitwiseCast", line("Sub", integer("i", depth - 1), constant("i", 2 ** 32))),
          line("Const d 0"),
        ),
      ...(depth > 0 ? [() => line(pick("Add", "Sub", "Mul", "Div"), double(depth - 1), double(depth - 1))] : []),
      ...(depth > 0 ? [() => line("Mul", double(depth - 1), line("Const d", bitsOf(random.pick(DOUBLES))))] : []),
    )();
  function integer(kind: string, depth: number): number {
    const [inner, other] = [
      () => integer(kind, depth - 1),
      () => (below(3) ? constant(kind, below(2) ? near() : bounds[below(3)]) : integer(kind, depth - 1)),
    ];
    if (depth <= 0 || !below(4))
      return !below(4) ? load("Load " + kind) : kind === "w" ? line("Trunc", simple()) : simple();
    const own =
      kind === "w"
        ? [
            () => line("Trunc", integer("i", depth - 1)),
            () => line("Add", condition(depth - 1), constant("w", pick(2, 2, 1, 15, -1))),
            () => load("Load8Z"),
          ]
        : [() => small(depth - 1), () => small(depth), () => box(double(depth)), () => line("DToI", double(depth))];
    return pick(
      ...own,
      () => line(pick("Add", "Sub", "Sub", "Mul", "BitAnd"), inner(), other()),
      () => line(pick("Add", "Sub", "Sub", "BitAnd", "BitOr", "BitXor"), inner(), other()),
      () => line(pick("Sub", "Add"), other(), inner()),
      () =>
        line(pick("ZShr", "ZShr", "ZShr", "SShr", "Shl"), inner(), below(6) ? constant("w", shift) : integer("w", 0)),
      () =>
        below(2)
          ? line("Select", condition(0), inner(), other())
          : line(pick("Div", "Mod"), inner(), constant(kind, 3)),
    )();
  }
  const signed = () => random.pick(["Equal", "NotEqual", "LessThan", "LessEqual", "GreaterThan", "GreaterEqual"]);
  const test = () => random.pick([signed(), "Below", "Below", "Equal"]);
  function condition(depth: number): number {
    const kind = pick("i", "i", "w");
    if (below(2))
      return line(test(), integer(kind, depth), constant(kind, random.chance(0.8) ? near() : random.below(5)));
    return pick(
      () => line(test(), integer(kind, depth), integer(kind, depth - 1)),
      () => line(test(), constant(kind), integer(kind, depth)),
      () => line(test(), integer("i", depth), line("Const i", pick("@1", "@2"))),
      () => line(signed(), double(depth), double(depth)),
      () => line(test(), below(2) ? box(double(0)) : integer("i", depth), constant("i", boxed())),
      () => line("BitAnd", integer("w", depth), constant("w", pick(1, 1, 2))),
      () => line("Equal", condition(depth - 1), constant("w", 0)),
      (n = integer("i", depth)) => line("GreaterEqual", line("BitXor", n, line("Add", n, n)), constant("i", 0)),
    )();
  }
  const check = () => again(() => condition(random.below(deepest + 1)));
  const value = () => (below(4) ? again(() => integer("i", deepest)) : below(2) ? constant("i") : either());
  function call() {
    const [operand, next] = [simple(), below(4) ? 0 : nextBlock++];
    const result = line("Invoke i", pick(KEEPS, CHANGES), lines.length, next, next && -1 - below(count), operand);
    return (next && line("Block", next), result);
  }
  /** Arithmetic behind a test for a number, whose result is compared with its operand. */
  function scaled(v = simple()) {
    const unboxed = () => line("BitwiseCast", line("Sub", v, constant("i", 2 ** 32)));
    const isNumber = () => line("NotEqual", line("ZShr", v, constant("w", 32)), constant("i", 0));
    const result = either(isNumber, () => box(line("Mul", unboxed(), line("Const d", bitsOf(random.pick(DOUBLES))))));
    return either(() => line(test(), ...pick([v, result], [result, v])));
  }
  function either(first?: () => number, quickly = value): number {
    const [other, done, result, isRare] = [nextBlock++, nextBlock++, nextVariable++, below(4)];
    if (first) (line("Branch", first(), nextBlock, -other), line("Block", nextBlock++));
    else
      do
        (line("Branch", check(), ...pick([nextBlock, isRare ? -other : other], [isRare ? -other : other, nextBlock])),
          line("Block", nextBlock++));
      while (!below(3));
    (line("Set", quickly(), result), line("Jump", done), line("Block", other), line("Mark", isRare ? 0 : 9));
    (line("Set", pick(call, value)(), result), line("Jump", done), line("Block", done));
    return line("Get i", result);
  }
  line("Jump 1");
  for (let b = 1; b <= count; b++) {
    (line("Block", b), (earlier.length = 1));
    for (let n = below(5); n--;) {
      const made = pick<() => number>(either, either, either, value, value, value, call, scaled)();
      const place = pick("0 0", `0 ${LAYOUTS}`, "8 0", `8 ${CONTENTS}`, `16 ${CONTENTS}`);
      if ((earlier.push(made), !below(3))) line("Set", made, below(variables));
      else if (below(2)) line("Store", made, simple(), 24, CARDS);
      else
        below(2)
          ? line("Store", made, simple(), place)
          : line(pick("Store", "Store8"), line("Trunc", made), simple(), place);
    }
    const later = () => b + 1 + below(Math.min(count - b, 3));
    if (b === count) line("Return", simple());
    else if (!below(5)) line("Jump", later());
    else if (!below(9)) line("Switch", integer("w", 0), later(), 0, later(), 1, later());
    else if (!below(5))
      (below(2) ? call() : line("Store", simple(), simple(), 24, CARDS),
        line("Branch", check(), 1 + below(b), later()));
    else line("Branch", check(), ...pick([later(), later()], [-later(), later()], [later(), -later()]));
  }
  // Any of them may be wrong.
  const [hints, share] = [new Hints(), random.pick([0, 0.3, 1])];
  for (let b = 1; b < nextBlock; b++) {
    const all = Array.from({ length: variables }, (_, n): Hunch => [n, random.pick([-1, 0, 0, 32, 33, 40])]);
    for (const map of [hints.hunches, hints.rounds])
      if (random.chance(b > count ? share / 8 : share)) map.set(b, all.slice(random.below(variables)));
    if (random.chance(share / 8)) hints.detours.push(b);
  }
  if (random.chance(share)) hints.dense.push([2, lines.length]);
  return { lines, hints, inputs: inputs.map(input => (random.chance(share / 2) ? cut("i", boxed()) : input)) };
}

const random = randomOf(+process.argv[2]);
const edge = (kind: string) =>
  cut(kind, BigInt(random.pick([...BOUNDS, 32, 64, 2 ** 16, 2 ** 26, 2 ** 62])) + BigInt(random.below(5) - 2));
const isOutside = (n: bigint, range?: Range) => !!range && (n < range.min || n > range.max);
/** What follows from ranges has to hold for the numbers in them. */
function checkRanges({ pick }: Random) {
  function around(kind: string, n: bigint) {
    const ends = [n, ...pick([[], [], [edge(kind)], [cut(kind, n + pick([1n, -1n]))], [edge(kind), edge(kind)]])].map(
      Number,
    );
    return { min: Math.min(...ends, 2 ** 52), max: Math.max(...ends) < 2 ** 52 ? Math.max(...ends) : Infinity };
  }
  const op = pick(OF_INTEGERS);
  const kind = op in KINDS ? (op === "Trunc" ? "i" : "w") : pick(["i", "w"]);
  const a = edge(kind);
  const b =
    op in KINDS
      ? a
      : op.includes("Sh")
        ? pick([edge("w"), BigInt(random.below(66))])
        : pick([edge(kind), edge(kind), a]);
  const [made, bits] = compute(op, kind, a, b);
  const { create } = new Values();
  const [v, x] = [create(op, made, create("Get", kind)), around(kind, a)];
  const y = op in KINDS ? x : around(kind, b);
  const z = TESTS.includes(op) ? { min: pick([Number(bits), 0]), max: pick([Number(bits), 1]) } : around(made, bits);
  if (isOutside(bits, forward(v, x, y)) || isOutside(a, backward(v, z, x, y)))
    throw new Error(`a wrong range for ${op} ${kind} ${a} ${b}: ${Bun.inspect([x, y, z])}`);
}
const TESTS = Object.keys(OPERATIONS).slice(0, 7);
const BINARY = [...TESTS, ..."Add Sub Mul BitAnd BitOr BitXor".split(" ")];
const OF_INTEGERS = [...BINARY, ..."Shl SShr ZShr Trunc ZExt32 SExt32".split(" ")];
/** What values.h rewrites, with the operation in front. The same letter is the same value. */
const REWRITTEN =
  `DToI Mul D d-1, Mul D d, Mul Mul D d d, Add D E, Sub Mul D d Mul E d, LessThan D E, Equal D d, DToI D, BitwiseCast BitwiseCast D
  Mul D E, Add Mul D E D, Sub Mul D E Mul E E, DToI Add Mul D E d, Floor Mul D E, DToI Div D d8, Floor Div D d2, Floor Div Sub D E d1073741824, Mod I i7, Trunc Mul I J, Add N N
  Add Sub I J J, Sub Add W V V, GreaterEqual BitXor I Add I I i0, GreaterEqual BitXor W Add W W w0, Trunc ZExt32 W, Below I I, Equal D D, Equal Div D D Div D D
  Equal Add BitwiseCast D i4294967296 box, Equal ZExt32 Add C w2 i3, BitAnd Trunc ZExt32 Add C w2 w1, Below Add C w w, BitAnd ZExt32 C i1, NotEqual C w1`.split(
    /[,\n] */,
  );
/** One of those with a word or two changed has to keep its value. */
function checkRewrite({ pick, below }: Random) {
  const words = pick(REWRITTEN).split(" ");
  for (let left = below(3); left--;) {
    const at = below(words.length);
    const family = [BINARY, ["ZExt32", "SExt32"], ["I", "J", "i"], ["W", "V", "C", "w"], ["D", "E", "d"]].find(all =>
      all.includes(words[at]),
    );
    words[at] = family ? pick(family) : words[at].replace(/^([iwd])-?\d+/, "$1");
  }
  const [values, given, letters, text] = [
    new Values(),
    new Map<Value, bigint>(),
    new Map<string, Value>(),
    [] as string[],
  ];
  const bitsIn = (v: Value): bigint =>
    given.get(v) ?? (v.a ? compute(v.op, v.a.kind, bitsIn(v.a), bitsIn(v.b ?? v.a))[1] : cut(v.kind, v.bits));
  const meanings: Record<string, string[]> = {
    C: ["Below ?w ?w"],
    W: ["?w"],
    N: [
      "BitAnd ?w w",
      "SShr ?w w",
      "ZShr ?w w",
      "Shl ZShr ?w w w",
      "BitXor ZShr ?w w BitAnd ?w w",
      "SShr SShr ?w w ?w",
    ],
    I: ["?i", "ZExt32 ?w", "SExt32 ?w", "Mul SExt32 ?w i", "Add ZExt32 ?w ?i", "Mul ZExt32 ?w ZExt32 ?w"],
    D: [
      "IToD ZExt32 ?w",
      "IToD SExt32 ?w",
      "IToD ?w",
      "IToD ?exact",
      "Mul IToD SExt32 ?w d",
      "IToD SExt32 N",
      "IToD ZExt32 N",
    ],
  };
  function next(from: string[]): Value {
    const word = from.shift()!;
    const meaning = meanings[{ V: "W", J: "I", E: "D" }[word] ?? word];
    if (meaning) return letters.getOrInsertComputed(word, () => next(pick(meaning).split(" ")));
    text.push(word);
    if (word[0] === "?") {
      const v = values.create("Get", word === "?w" ? "w" : "i");
      given.set(v, word === "?exact" ? cut("i", BigInt.asIntN(54, edge("i"))) : edge(v.kind));
      return (text.push(`${given.get(v)}`), v);
    }
    if (/^[a-z]/.test(word)) {
      const [kind, spelled] = word === "box" ? ["i"] : [word[0], word.slice(1)];
      const double = bitsOf(spelled ? +spelled : pick(DOUBLES));
      const bits = word === "box" ? double + 2n ** 32n : kind === "d" ? double : spelled ? BigInt(spelled) : edge(kind);
      return (text.push(`${bits}`), values.constant(kind, `${BigInt.asIntN(kind === "w" ? 32 : 64, bits)}`));
    }
    const a = next(from);
    const b = word in KINDS || word === "BitwiseCast" ? undefined : next(from);
    const takes = {
      Trunc: "i",
      ZExt32: "w",
      SExt32: "w",
      DToI: "d",
      Floor: "d",
      IToD: "iw",
      BitwiseCast: "id",
      Div: "d",
    }[word];
    if ((b && a.kind !== b.kind) || !(takes ?? (/^B/.test(word) ? "iw" : "iwd")).includes(a.kind)) return a;
    if (word === "Mod" && !bitsIn(b!)) return a;
    const [[kind, bits], made] = [compute(word, a.kind, bitsIn(a), bitsIn(b ?? a)), values.make(word, a, b)];
    if (made.kind !== kind || bitsIn(made) !== bits || (kind !== "d" && isOutside(bits, made)))
      throw new Error(`a wrong rewrite of ${word} in ${words.join(" ")}: ${text.join(" ")}`);
    const signed = BigInt.asIntN(kind === "w" ? 32 : 64, made.integer ? bitsIn(made.integer) : bits);
    if (made.integer ? signed !== BigInt(doubleOf(bits)) : signed < made.low || signed > made.high)
      throw new Error(`wrong bounds of ${word} in ${words.join(" ")}: ${text.join(" ")}`);
    return made;
  }
  next([...words]);
}
const started = performance.now();
while (performance.now() - started < 300 * +process.argv[3])
  (checkRanges(random), checkRanges(random), checkRewrite(random));

let count = 0;
for (; performance.now() - started < 1000 * +process.argv[3]; count++) {
  const { lines, hints, inputs } = generate(random);
  let optimized: string[] = [];
  try {
    optimized = optimize(lines, new Set([KEEPS]), random.pick([12, 60, 200]), undefined, hints);
    const both = [lines, optimized].map(all => all.map(text => text.split(" ")));
    for (let n = 0; n < 16; n++) {
      const [expected, actual] = both.map(all => run(all, inputs, n));
      if (expected !== actual)
        throw new Error(`function ${count}, input ${n}\nexpected ${expected}\n     got ${actual}`);
    }
  } catch (error) {
    if (lines.length > +process.env.SHORTER!) continue;
    console.log([lines, optimized].map(all => all.map((text, n) => `${n} ${text}`).join("\n")).join("\n\n"));
    (console.error(`${error}`), process.exit(1));
  }
}
console.log(`${count}`);
