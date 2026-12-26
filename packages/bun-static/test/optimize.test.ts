// Random functions have to do the same before and after src/parts/optimize.ts. SEEDS=<from>-<to> runs others.

import { expect, test } from "bun:test";

// Only a Bun with the tier can load these.
const hasTier = await import("../src/runtime").then(Boolean, () => false);
const { CONTENTS, Hints, LAYOUTS, optimize, optimizeAll, requestOf }: any =
  hasTier && (await import("../src/parts/optimize"));
const { IMAGE = 0, HEAP = 0, ADDRESS_BITS = 0 }: any = hasTier && (await import("../src/runtime")).RUNTIME;
const BOX = 2 ** ADDRESS_BITS;

const view = new DataView(new ArrayBuffer(8));
const bitsOf = (x: number) => (x !== x ? 0x7ff8n << 48n : (view.setFloat64(0, x), view.getBigUint64(0)));
const doubleOf = (bits: bigint) => (view.setBigUint64(0, bits), view.getFloat64(0));
const INTEGERS = [0, 1, 2, 3, 4, 5, 16, IMAGE, HEAP, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 4, BOX, BOX + 4, 2 ** 52, -1];
const DOUBLES = [0, -0, 1, -1, 3, 0.5, 2 ** 31 - 1, 2 ** 31, -(2 ** 32), 2 ** 39 - 1, 2 ** 53 - 1, NaN];
const VALUES = [...INTEGERS.map(n => BigInt.asUintN(64, BigInt(n))), ...DOUBLES.map(x => bitsOf(x) + BigInt(BOX))];
const [KEEPS, CHANGES] = [1, 2];
/** Variables with integers that have no box. */
const [INT, COUNTER] = [6, 7];

/** Its first calls and stores, and its result. */
function run(texts: string[], seed: number) {
  const lines = texts.map(text => text.split(" "));
  const labels = new Map(lines.flatMap(([op, label], n) => (op === "Block" ? [[+label, n]] : [])));
  const any = (...key: unknown[]) => VALUES[Bun.hash.xxHash32(`${key}`, seed) % VALUES.length];
  const [values, kinds, variables, log]: [bigint[], string[], bigint[], string[]] = [[], [], [], []];
  const writes = [0, 0, 0];
  /** By place. The offset of a line tells which it has. */
  const placed = [0, 0, 0, 0];
  for (let next = 0; log.length < 40;) {
    const at = next++;
    const [op, ...words] = lines[at];
    const operand = (n: number) => values[+words[n]] ?? expect.unreachable(`line ${at} has no operand`);
    const give = (kind: string, bits: bigint | boolean) => (
      (kinds[at] = kind),
      (values[at] = BigInt.asUintN(kind === "w" ? 32 : 64, BigInt(bits)))
    );
    const go = (n: number) => (next = labels.get(Math.abs(+words[n]))!);
    const write = (keeps: boolean, place = 0) => (writes[0]++, placed[place]++, (writes[LAYOUTS] += +!keeps));
    const place = +words[2] >> 4;
    if (op === "Block" || op === "Mark") continue;
    if (op === "Return") return [...log, `${operand(0)}`];
    if (op === "Parameters") words.forEach((_, n) => (variables[n] = any(n)));
    else if (op === "Const") give(words[0], BigInt(words[1][0] === "@" ? IMAGE : words[1]));
    else if (op === "Get") give(words[0], variables[+words[1]] ?? 0n);
    else if (op === "Set") variables[+words[1]] = operand(0);
    else if (op === "Jump") go(0);
    else if (op === "Branch") go(operand(0) ? 1 : 2);
    else if (op === "Load")
      give(words[0], any(operand(1), words[2], place ? placed[0] + placed[place] : writes[+words[3]]));
    else if (op === "Select") give(kinds[+words[1]], operand(operand(0) ? 1 : 2));
    else if (op === "Store") (log.push(`${operand(0)} at ${operand(1)}`), write(+words[3] === CONTENTS, place));
    else if (op === "Invoke") {
      give("i", any(log.push(`call ${words[2]} of ${operand(5)}`), write(+words[1] === KEEPS)));
      if (+words[3]) go(values[at] < 3 ? 4 : 3);
    } else {
      const [kind, a, b] = [kinds[+words[0]], operand(0), operand(words.length - 1)];
      const [x, y]: any[] = [a, b].map(n => (kind === "d" ? doubleOf(n) : BigInt.asIntN(kind === "w" ? 32 : 64, n)));
      const tests = {
        Equal: x === y,
        NotEqual: x !== y,
        Below: a < b,
        LessThan: x < y,
        LessEqual: x <= y,
        GreaterThan: x > y,
        GreaterEqual: x >= y,
      };
      const sum = { Add: x + y, Sub: x - y, Mul: x * y }[op];
      if (op in tests) give("w", tests[op as "Equal"]);
      else if (sum !== undefined) give(kind, kind === "d" ? bitsOf(sum) : sum);
      else if (op === "Abs") give(kind, bitsOf(Math.abs(x)));
      else if (op === "FMin" || op === "FMax") give(kind, bitsOf(op === "FMin" ? Math.min(x, y) : Math.max(x, y)));
      else if (op === "IToD") give("d", bitsOf(Number(x)));
      else if (op === "DToI") give("i", Math.abs(x) < 2 ** 63 ? BigInt(Math.trunc(x)) : 1n << 63n);
      else if (op === "BitwiseCast") give(kind === "d" ? "i" : "d", a);
      else if (op === "BitAnd" || op === "ZShr") give(kind, op === "ZShr" ? a >> b : a & b);
      else if (op === "Shl" || op === "SShr") give(kind, op === "Shl" ? a << b : x >> b);
      else give(op === "Trunc" ? "w" : "i", op === "SExt32" ? x : a);
    }
  }
  return log;
}

function generate(seed: number) {
  let rolls = 0;
  const below = (n: number) => Bun.hash.xxHash32(`${rolls++}`, seed) % n;
  const pick = <T>(...list: T[]) => list[below(list.length)];
  const lines = ["Block 0", "Parameters i i i i i i"];
  const line = (...words: unknown[]) => lines.push(words.join(" ")) - 1;
  const [int, word] = ["i", "w"].map(kind => (n: unknown) => line("Const", kind, n));
  const [count, variables] = [2 + below(10), 1 + below(3)];
  let [nextBlock, nextVariable, earlier] = [count + 1, COUNTER + 1, [line("Get i 5")]];
  const hints = Object.assign(new Hints(), { ints: new Set([INT]), counters: new Set([COUNTER]) });
  const simple = () => (below(3) ? line("Get i", below(variables)) : pick(...earlier));
  const narrowed = (n: number) => (below(2) ? n : line(pick("BitAnd", "Shl", "SShr", "ZShr"), n, word(below(32))));
  const integer = () => line(pick("ZExt32", "SExt32"), narrowed(line("Trunc", simple())));
  const double = (): number =>
    pick(
      () => line("IToD", integer()),
      () => line("IToD", line("Get i", pick(INT, COUNTER))),
      () => line("Const d", bitsOf(pick(...DOUBLES))),
      () => line("BitwiseCast", line("Sub", simple(), int(BOX))),
      () => line(pick("Add", "Sub", "Mul"), double(), double()),
      () => (below(3) ? line(pick("FMin", "FMax"), double(), double()) : line("Abs", double())),
    )();
  /** A load or a store that may have a place. */
  function access(make: (offset: number) => number, place = below(4)) {
    const at = make(16 * place);
    return (place && hints.places.set(at, place), at);
  }
  const store = () => access(offset => line("Store", simple(), simple(), offset, CONTENTS), pick(0, 2, 3));
  /** It has a quick way and a call. */
  function read() {
    const [place, v, operand, result] = [1 + below(3), simple(), nextVariable++, nextVariable++];
    const [start, quick, slow, end] = [nextBlock++, nextBlock++, nextBlock++, nextBlock++];
    (line("Set", v, operand), line("Jump", start), line("Block", start));
    (line("Branch", line("Below", v, int(3)), -slow, quick), line("Block", quick));
    (line(
      "Set",
      access(offset => line("Load i", v, offset + 8, 0), place),
      result,
    ),
      line("Jump", end));
    (line("Block", slow), line("Mark 0"), line("Set", line("Invoke i", CHANGES, lines.length, 0, 0, v), result));
    hints.reads.push({ name: `read ${place}`, start, end, operands: [operand], result, places: [place] });
    return (line("Jump", end), line("Block", end), line("Get i", result));
  }
  const signed = () => pick("Equal", "LessThan", "LessEqual", "GreaterThan", "GreaterEqual");
  const condition = (): number =>
    pick(
      () => line(pick("Equal", "NotEqual", "Below"), simple(), int(pick<unknown>(...INTEGERS, "@1", "@2"))),
      () => line(pick("Equal", "Below"), simple(), int(below(5))),
      () => line("Equal", line("ZShr", line("Sub", simple(), int(5)), word(ADDRESS_BITS)), int(0)),
      () => line("Below", line("Sub", line("ZShr", simple(), word(28)), int(1)), int(15)),
      () => line("Below", line("Sub", line("Load w", simple(), 4, LAYOUTS), word(below(4))), word(below(6))),
      () => line(pick(signed(), "Below"), simple(), value()),
      () => line(signed(), double(), double()),
      () => line("Equal", value(), int(BigInt.asIntN(64, pick(...VALUES)))),
      () => line("BitAnd", line("Trunc", simple()), word(1)),
      () => line("Equal", condition(), word(0)),
    )();
  function call() {
    const [operand, next] = [simple(), below(4) ? 0 : nextBlock++];
    const result = line("Invoke i", pick(KEEPS, CHANGES), lines.length, next, next && -1 - below(count), operand);
    return (next && line("Block", next), result);
  }
  function either() {
    const [other, done, result, isRare] = [nextBlock++, nextBlock++, nextVariable++, below(4)];
    do (line("Branch", condition(), nextBlock, isRare ? -other : other), line("Block", nextBlock++));
    while (!below(3));
    (line("Set", value(), result), line("Jump", done), line("Block", other), line("Mark", isRare ? 0 : 9));
    (line("Set", pick(call, value)(), result), line("Jump", done), line("Block", done));
    return line("Get i", result);
  }
  /** Both sides give the same. */
  function extra() {
    const [v, test, result] = [simple(), condition(), nextVariable++];
    const [start, first, second, done] = [nextBlock++, nextBlock++, nextBlock++, nextBlock++];
    (line("Jump", start), line("Block", start), line("Branch", test, first, -second), hints.extras.push(start));
    for (const label of [first, second]) (line("Block", label), line("Set", v, result), line("Jump", done));
    return (line("Block", done), line("Get i", result));
  }
  function setIntegers() {
    line("Set", integer(), INT);
    line(
      "Set",
      line("Add", below(2) ? line("Get i", COUNTER) : int(2 ** 32 - 1), below(2) ? integer() : int(1)),
      COUNTER,
    );
  }
  const value = (): number =>
    pick(
      simple,
      () => (below(3) ? line("Get i", pick(INT, COUNTER)) : extra()),
      either,
      () => int(pick(...INTEGERS)),
      () => access(offset => line("Load i", simple(), offset + 8, 0)),
      read,
      () => line(pick("Add", "Sub", "Mul", "BitAnd"), simple(), below(2) ? simple() : int(pick(...INTEGERS))),
      () => line("ZExt32", line("Add", condition(), word(2))),
      () =>
        line(
          "Add",
          line("BitwiseCast", below(2) ? line("IToD", integer()) : line(pick("Add", "Sub", "Mul"), double(), double())),
          int(BOX),
        ),
      () => line("DToI", double()),
    )();
  (setIntegers(), line("Jump 1"));
  for (let b = 1; b <= count; b++) {
    (line("Block", b), (earlier.length = 1));
    for (let n = below(4); n--;)
      if (below(6)) line("Set", earlier[earlier.push(pick(either, value)()) - 1], below(variables));
      else if (below(2)) store();
      else line("Store", simple(), simple(), 0, pick(0, CONTENTS));
    if (!below(3)) setIntegers();
    const later = () => b + 1 + below(Math.min(count - b, 3));
    if (b === count) line("Return", simple());
    else if (!below(4)) line("Jump", later());
    else if (!below(3)) (pick(call, store, store)(), line("Branch", condition(), 1 + below(b), later()));
    else line("Branch", condition(), ...pick([later(), later()], [-later(), later()], [later(), -later()]));
  }
  // Any of these may be wrong.
  for (let b = 1; b <= count && seed % 3; b++) {
    const all = Array.from({ length: variables }, (_, variable) => [variable, pick(-1, 0, 32, 33, 40)]);
    for (const map of [hints.hunches, hints.rounds])
      if (below(2)) map.set(b, [...all.slice(below(variables)), [COUNTER, 32]]);
  }
  return { lines, hints };
}

test.skipIf(!hasTier)("random functions", () => {
  const [from, to] = (process.env.SEEDS ?? "0-300").split("-").map(Number);
  for (let seed = from; seed < to; seed++) {
    const { lines, hints } = generate(seed);
    const optimized = optimize(lines, new Set([KEEPS]), seed % 100, undefined, hints);
    for (let n = 0; n < 12; n++) expect(run(optimized, n), `function ${seed}, input ${n}`).toEqual(run(lines, n));
  }
});

test.skipIf(!hasTier)("a function with very many cases stays as it is", () => {
  const cases = Array.from({ length: 20_000 }, (_, n) => [
    ...[`Const i ${n}`, `Equal 2 ${7 * n + 3}`, `Branch ${7 * n + 4} ${2 * n + 1} ${2 * n + 2}`],
    ...[`Block ${2 * n + 1}`, "Load i 2 0 0", `Return ${7 * n + 7}`, `Block ${2 * n + 2}`],
  ]);
  const lines = ["Block 0", "Parameters i i i i i i", "Get i 0", ...cases.flat(), "Return 2"];
  expect(optimize(lines, new Set(), 20) === lines).toBe(true);
});

test.skipIf(!hasTier).each([
  ["another place loads once", 3, { loads: 1, stores: 2 }],
  ["the same place has one lane", 2, { loads: 1, stores: 1 }],
])("a loop that stores to %s", (_, place, counts) => {
  const text = `Block 0, Parameters i i i i i i, Get i 0, Jump 1, Block 1, Load i 2 8 0, Store 5 2 0 ${CONTENTS}, Get i 1, Const i 1, Add 7 8, Set 9 1, Below 9 5, Branch 11 1 2, Block 2, Return 2`;
  const hints = new Hints();
  hints.places.set(5, 2).set(6, place);
  hints.rounds.set(1, []);
  const lines: string[] = optimize(text.split(", "), new Set(), 20, undefined, hints);
  const loads = lines.filter(line => line.startsWith("Load")).length;
  const stores = lines.filter(line => line.startsWith("Store")).length;
  expect({ loads, stores }).toEqual(counts);
});

test.skipIf(!hasTier)("the likely way checks a value once", () => {
  const read = (n: number) =>
    `Branch 4 ${n} -${n + 1}, Block ${n}, Jump ${n + 2}, Block ${n + 1}, Invoke i 2 0 0 0 2, Jump ${n + 2}, Block ${n + 2}, Store 2 2 0 0`;
  const text = `Block 0, Parameters i i i i i i, Get i 0, Const i 9, Below 2 3, ${read(1)}, ${read(4)}, Return 2`;
  expect(optimize(text.split(", "), new Set(), 20).filter(line => line.startsWith("Branch"))).toHaveLength(1);
});

test.skipIf(!hasTier)("a function comes out of a batch as it does alone, or unchanged without a request", () => {
  const all = [1, 22, 333, 4444].map(n => [
    "Block 0",
    "Parameters i",
    "Get i 0",
    "Const i " + n,
    "Mul 2 3",
    "Mul 2 3",
    "Add 4 5",
    "Return 6",
  ]);
  const textOf = (lines: string[]) => lines.join("\n") + "\n\n";
  const functions = all.map((lines, n) => ({ text: textOf(lines), request: n === 1 ? undefined : requestOf(8) }));
  const expected = all.map((lines, n) => textOf(n === 1 ? lines : optimize(lines, new Set(), 8)));
  expect(expected.map(text => text.split("Mul").length > 2)).toEqual([false, true, false, false]);
  const { text, sizes } = optimizeAll(functions, new Set());
  expect({ text: text.toString(), sizes }).toEqual({
    text: expected.join(""),
    sizes: expected.map(text => text.length),
  });
  expect(optimizeAll([], new Set())).toEqual({ text: Buffer.alloc(0), sizes: [] });
});
