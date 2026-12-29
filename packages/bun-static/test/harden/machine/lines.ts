// Random input for the back end. It is split and linked, then run by the real loader and unwinder, and compared with meaning.ts.

import { truncateSync, writeFileSync } from "node:fs";
import { translate } from "../../../src/parts/assemble";
import { FIRST_FUNCTION } from "../../../src/parts/outline";
import { FUNCTIONS, RUNTIME } from "../../../src/runtime";
import { packSource } from "../../../src/source";
import { imageOf } from "../../../src/tools";
import { Dice, times } from "./dice";
import { linkInferred, linkParts, procedureOf } from "./layout";
import { AREA, bitsOf, Interpreter, THROWN, UNSPECIFIED, type Line, type Procedure, type Value } from "./meaning";

/** Offsets in the image. The memory has two areas for each of two heaps, then a result. */
const [PARTS, REALM, FLAG, OUTPUT, MEMORY, RESULT] = [0x1000, 0x4000, 0x5000, 0x6000, 0x7000, 4 * AREA];
const SIZE = RESULT + 16;
const list = (text: string) => text.split(" ");
/** The types "1" and "2" are pointers to an area of that heap. */
const spelled = (type: string) => (+type ? "i" : type);

class Writer implements Procedure {
  lines: Line[] = [];
  starts: number[] = [];
  text = "";
  /** For each note, whether it may throw. */
  notes = [false];
  blocks = 1;
  constructor(
    public parameters: string[],
    public result: string,
    public throws: boolean,
    private isPart: boolean,
  ) {
    this.block(0);
    this.add("Parameters", "v", [], parameters.map(spelled));
  }
  add(op: string, type: string, operands: Line[], words: unknown[] = operands, x?: unknown, to?: number[]) {
    this.text += [op, ...words.map((word: any) => word.number ?? word)].join(" ") + "\n";
    return this.lines[this.lines.push({ op, type, operands, x, to: to?.map(Math.abs), number: this.lines.length }) - 1];
  }
  op = (op: string, type: string, ...operands: Line[]) => this.add(op, type, operands);
  block = (n: number) => void (this.starts[n] = this.add("Block", "v", [], [n]).number);
  constant(type: string, x: Value) {
    if (type !== "d") x = BigInt.asIntN(type === "w" ? 32 : 64, BigInt(x));
    return this.add("Const", type, [], [spelled(type), type === "d" ? bitsOf(x as number) : x], x);
  }
  get = (type: string, variable: number) => this.add("Get", type, [], [spelled(type), variable], variable);
  set = (variable: number, value: Line) => this.add("Set", "v", [value], [value, variable], variable);
  load = (op: string, type: string, base: Line, offset: number, heap = 0) =>
    this.add(op, type, [base], [...(op === "Load" ? [type] : []), base, offset, heap], offset);
  store = (op: string, value: Line, base: Line, offset: number, heap = 0) =>
    this.add(op, "v", [value, base], [value, base, offset, heap], offset);
  jump = (to: number) => this.add("Jump", "v", [], [to], 0, [to]);
  branch = (condition: Line, ...to: number[]) => this.add("Branch", "v", [condition], [condition, ...to], 0, to);
  runtime(name: string) {
    const slot = this.constant("i", RUNTIME["&state.functions"] + 8 * FUNCTIONS.get(name)!.index);
    return Object.assign(this.load("Load", "i", slot, 0), { op: "" });
  }
  call(callee: number, { result, throws }: Pick<Writer, "result" | "throws">, args: Line[], handler = 0) {
    const [id, ...first] = callee < 0 ? [0, this.runtime("part_throw")] : [callee + (this.isPart ? FIRST_FUNCTION : 1)];
    const to = handler ? [this.blocks++, -handler] : undefined;
    const line =
      this.isPart || this.lines.length % 2
        ? this.add(
            "Invoke",
            result,
            args,
            [result, id, this.notes.push(throws || !!to) - 1, ...(to ?? [0, 0]), ...first, ...args],
            callee,
            to,
          )
        : Object.assign(this.add("Call", result, args, [result, id, ...args], callee), { op: "Invoke" });
    return (to && this.block(to[0]), line);
  }
  /** What a NaN looks like is left to the processor. */
  ordered = (x: Line) =>
    x.type === "d" ? this.op("Select", "d", this.op("Equal", "w", x, x), x, this.constant("d", 7)) : x;
}

/** Few enough that they meet each other. */
function constantsOf({ below, pick, oneIn, size }: Dice) {
  const power = () => 1n << BigInt(pick([below(64), below(32), pick([7, 8, 12, 15, 16, 24, 31, 32, 53, 63])]));
  const word = () => BigInt(below(2 ** 32));
  const makers = [
    ...[
      () => 0n,
      () => BigInt(size(70)),
      () => BigInt(size(5000)),
      power,
      power,
      () => power() - 1n,
      () => power() - power(),
    ],
    ...[word, () => (word() << 32n) + word(), () => BigInt(below(2 ** 16)) * pick([power(), 0x1000100010001n])],
  ];
  const integers = times(2 + size(20), () => pick(makers)() * (oneIn(4) ? -1n : 1n));
  return (type: string): Value => {
    if (+type) return BigInt(RUNTIME.IMAGE + MEMORY + AREA * (2 * +type - 1 - below(2)));
    const n = BigInt.asIntN(type === "w" ? 32 : 64, pick(integers) + pick([0n, 0n, 0n, 0n, 1n, -1n]));
    return type !== "d"
      ? n
      : oneIn(3)
        ? pick([0, -0, 1, -1, 2, 0.5, -0.5, 1.5, NaN, Infinity, -Infinity, 5e-324, 1e308])
        : Number(n);
  };
}

function write(dice: Dice, all: Writer[], index: number, constantOf: (type: string) => Value, isPart: boolean) {
  const [{ below, pick, oneIn, size, favor }, f] = [dice, all[index]];
  const { op } = f;
  const numbers = favor(list("w w i i d"));
  const variables = [...f.parameters, ...times(1 + size(oneIn(8) ? 80 : 14), () => pick(oneIn(10) ? "12" : numbers))];
  const [sum, fuel] = [variables.length, variables.length + 1];
  const [reuse, deepest] = [pick([2, 4, 10]), 1 + below(4)];
  /** What has been computed on every way here. */
  let known: Line[] = [];
  /** What the back end learns on one way only matters if the same number is tested again, or the same place read. */
  const focus = pick(["", "", "number", "place"]);
  let [subject, pointer] = [] as Line[];
  const center = pick([0n, 0n, 2n, 2n ** 31n, 2n ** 32n, 2n ** 63n]);
  const nearby = () => BigInt.asIntN(subject.type === "w" ? 32 : 64, center + BigInt(below(6) - 3));

  const constant = (type: string) => f.constant(type, constantOf(type));
  function leaf(type: string) {
    const own = variables.flatMap((other, n) => (other === type ? [n] : []));
    if (own.length && !oneIn(8)) return f.get(type, own[size(own.length)]);
    return +type || oneIn(2) ? constant(type) : f.load("Load", type, ...place(0));
  }
  function value(type: string, depth = below(deepest + 1)): Line {
    const same = oneIn(reuse) ? known.filter(line => line.type === type) : [];
    if (same.length) return same[same.length - 1 - size(same.length)];
    const line = depth > 0 ? pick(makers[+type ? "p" : type])(type, depth - 1) : leaf(type);
    return (known.push(line), line);
  }
  const second = (type: string, depth: number) => (oneIn(2) ? constant(type) : value(type, depth));
  const pair = (type: string, depth: number) =>
    [value(type, depth), second(type, depth)][oneIn(6) ? "reverse" : "slice"]();
  const offsets = times(1 + size(6), () => pick([8 * below(5), 4 * below(9), below(33)]));
  function place(depth: number): [Line, number, number] {
    if (focus === "place" && !oneIn(8)) return [op("ZExt32", "i", pointer), pick([0, 0, 0, 4, 8]), +!oneIn(8)];
    const heap = pick("12");
    let [base, far] = [value(heap, depth), oneIn(8) ? pick([-1, 1]) * pick([256, 4096, 32760, size(1e9)]) : 0];
    if (depth && oneIn(3)) {
      const type = pick("wi");
      let step = op("BitAnd", type, value(type, depth - 1), f.constant(type, 3));
      if (type === "w") step = op(pick(["ZExt32", "SExt32"]), "i", step);
      base = op("Add", "i", base, oneIn(4) ? step : op("Shl", "i", step, f.constant("w", below(4))));
    }
    return [far ? op("Add", "i", base, f.constant("i", -far)) : base, far + pick(offsets), oneIn(5) ? 0 : +heap];
  }
  const ORDERS = list("Equal Equal NotEqual LessThan GreaterThan LessEqual GreaterEqual");
  const orders = favor([...ORDERS, ...list("Above Below AboveEqual BelowEqual")]);
  const compare = (_: string, depth: number, type = pick(numbers)) =>
    op(pick(type === "d" ? ORDERS : orders), "w", ...pair(type, depth));
  function condition(depth = below(deepest)): Line {
    if (focus === "number" && !oneIn(8))
      return oneIn(8) && subject.type === "w"
        ? subject
        : op(pick(orders), "w", subject, f.constant(subject.type, nearby()));
    const type = pick("wi");
    const bits = () =>
      oneIn(2)
        ? op("BitAnd", type, ...pair(type, depth))
        : op("ZShr", type, value(type, depth), f.constant("w", pick([32, below(64)])));
    if (oneIn(6)) return op(pick(orders), "w", bits(), f.constant(type, 0));
    if (oneIn(10)) return op(pick(["BitAnd", "BitOr"]), "w", condition(0), condition(0));
    if (oneIn(10)) return op(pick(["Equal", "NotEqual", "BitXor"]), "w", condition(0), f.constant("w", below(2)));
    const line = oneIn(5) ? value("w", depth) : compare("w", depth);
    return (known.push(line), line);
  }
  type Maker = (type: string, depth: number) => Line;
  const each = (names: string, operands: (type: string, depth: number) => Line[]) =>
    list(names).map(
      (name): Maker =>
        (type, depth) =>
          op(name, type, ...operands(type, depth)),
    );
  const unary = (names: string, from?: string) => each(names, (type, depth) => [value(from ?? type, depth)]);
  const select = each("Select", (type, depth) => [condition(depth), ...pair(type, depth)]);
  const loads = (names: string) =>
    list(names).map(
      (name): Maker =>
        (type, depth) =>
          f.load(name, type, ...place(depth)),
    );
  const integers = [
    ...each("Add Add Sub Mul BitAnd BitAnd BitOr BitXor", pair),
    ...each("RotR", (type, depth) => [value(type, depth), f.constant("w", below(64))]),
    ...each("Shl SShr ZShr", (type, depth) => [
      value(type, depth),
      oneIn(4) ? second("w", depth) : f.constant("w", pick([1, 2, 3, 16, 24, 31, 32, 63, below(64)])),
    ]),
    ...each(pick(list("Div Mod UDiv UMod MulHigh")), (type, depth) => [
      value(type, depth),
      oneIn(2) ? f.constant(type, constantOf(type) || 3) : op("BitOr", type, value(type, depth), f.constant(type, 2)),
    ]),
    ...[...unary(pick(list("Neg Clz"))), ...select, ...loads("Load")],
  ];
  const small = (x: Line) =>
    op("Select", "d", op("LessThan", "w", op("Abs", "d", x), f.constant("d", 2 ** 63)), x, f.constant("d", 1));
  const makers: Record<string, Maker[]> = {
    w: favor([
      ...integers,
      compare,
      ...unary("Trunc Trunc", "i"),
      ...unary("SExt8 SExt16"),
      ...loads("Load8Z Load8S Load16Z Load16S"),
    ]),
    i: favor([
      ...[...integers, ...unary("ZExt32 ZExt32 SExt32 SExt32", "w")],
      ...each("DToI", (_, depth) => [op("IToD", "d", op("SShr", "i", value("i", depth), f.constant("w", 2)))]),
      ...each("BitwiseCast DToI", (_, depth) => [
        oneIn(3) ? op("IToD", "d", value("w", depth)) : small(value("d", depth)),
      ]),
    ]),
    d: favor([
      ...[...each("Add Sub Mul Div", pair), ...unary("Neg Abs Ceil Floor FTrunc Sqrt"), ...select, ...loads("Load")],
      ...[...unary("IToD", "w"), ...unary("IToD BitwiseCast", "i")],
      ...each("FloatToDouble", (_, depth) => [
        oneIn(2) ? f.load("Load", "f", ...place(0)) : op("DoubleToFloat", "f", value("d", depth)),
      ]),
    ]),
    p: [leaf, leaf, ...select, ...each("ZExt32", (type, depth) => [op("Trunc", "w", value(type, depth))])],
  };

  function observe(x: Line) {
    const bits = x.type === "i" ? x : op(x.type === "d" ? "BitwiseCast" : "ZExt32", "i", f.ordered(x));
    f.set(sum, op("Add", "i", op("RotR", "i", f.get("i", sum), f.constant("w", 7)), bits));
  }
  function call(handler = 0) {
    const mayThrow = f.throws || !!handler;
    const callees = all.flatMap((other, n) => (n > index && (mayThrow || !other.throws) ? [n] : []));
    if (mayThrow && oneIn(callees.length ? 10 : handler ? 1 : 4))
      return f.call(-1, { result: "i", throws: true }, [value("i", 0)], handler);
    if (!callees.length) return;
    const callee = callees[callees.length - 1 - size(callees.length)];
    const args = all[callee].parameters.map(type => second(type, below(2)));
    const result = f.call(callee, all[callee], args, handler);
    if (variables.includes(result.type) && oneIn(2)) f.set(variables.lastIndexOf(result.type), result);
    else if (result.type !== "v") observe(result);
  }
  const assign = (depth?: number, n = below(variables.length)) => f.set(n, value(variables[n], depth));
  const statements = favor([
    ...[() => assign(), () => assign(), () => assign(0), () => call(), () => observe(value(pick(numbers)))],
    () => times(size(variables.length), () => assign(below(2))),
    (n = size(variables.length)) => f.set(n, constant(variables[n])),
    (type = pick(numbers)) =>
      f.store(
        type === "w" ? pick(list("Store Store Store8 Store16")) : "Store",
        f.ordered(second(type, 1)),
        ...place(below(2)),
      ),
    () => f.store("Store", op("DoubleToFloat", "f", f.ordered(value("d"))), ...place(0)),
    (type = pick("wi"), at = place(below(2)), width = type === "w" ? pick(["", "", "8", "16"]) : "") => {
      const old = f.load(width ? `Load${width}Z` : "Load", type, ...at);
      if (oneIn(4)) pick(statements.slice(0, 2))();
      f.store("Store" + width, op(pick(list("Add Sub BitOr BitAnd BitXor")), type, old, second(type, 0)), ...at);
    },
  ] as (() => unknown)[]);
  const focused = [
    () => observe(focus === "number" ? condition() : f.load("Load", "i", ...place(0))),
    () => (focus === "number" ? observe(subject) : f.store("Store", f.get("i", sum), ...place(0))),
  ];

  // The graph comes first. Each block is reached from an earlier one, so those that dominate it are earlier.
  const count = (f.blocks = 2 + size(oneIn(10) ? 120 : 16));
  const [kinds, loops] = [
    favor(list(`Jump Branch Branch Branch Switch${isPart ? " Invoke Invoke" : ""}`)),
    pick([3, 8, 1000]),
  ];
  const [ends, successors] = [
    times(count, n => (n + 1 < count ? pick(kinds) : "Return")),
    times(count, () => [] as number[]),
  ];
  const room = ends.map(end => ({ Return: 0, Jump: 1, Switch: 2 + size(20) })[end] ?? 2);
  for (let n = 1, from; n < count; successors[from].push(n++))
    if (successors[(from = n - 1 - size(n))].length === room[from]) from = n - 1;
  const popular = times(2, () => count - 1 - size(count - 1));
  successors.forEach((own, n) => {
    if (!own.length && oneIn(3)) [ends[n], room[n]] = [oneIn(10) ? "Oops" : "Return", 0];
    while (own.length < room[n])
      own.push(
        n && oneIn(loops)
          ? n - size(n)
          : oneIn(ends[n] === "Invoke" ? 1 : 4)
            ? pick(popular)
            : n + 1 + size(count - n - 1),
      );
  });
  const dominators = times(count, n => (n ? -1n : 1n));
  for (let before = ""; before !== (before = dominators.join());)
    successors.forEach((own, n) => own.forEach(to => (dominators[to] &= dominators[n] | (1n << BigInt(to)))));

  for (const slot of times(size(4), () => f.add("Slot", pick("12"), [], [AREA]))) {
    times(AREA / 8, n => f.store("Store", constant("i"), slot, 8 * n, +slot.type));
    known.push(slot, slot);
  }
  for (let n = f.parameters.length, type; (type = variables[n]); n++) {
    const slot = known.find(line => line.type === type);
    f.set(n, slot ?? (+type || oneIn(4) ? constant(type) : f.load("Load", type, constant("1"), 4 * below(15), 1)));
  }
  (f.set(sum, constant("i")), f.set(fuel, f.constant("w", 2 + size(20))));
  // Nothing is known of either, and the first differs from call to call.
  const [counter, own] = [f.constant("i", RUNTIME.IMAGE + MEMORY + RESULT + 12), pick("wi")];
  const turn = op("Add", "w", f.load("Load8Z", "w", counter, 0), f.constant("w", 1));
  f.store("Store8", op("BitAnd", "w", turn, f.constant("w", 7)), counter, 0);
  subject = f.load("Load", "w", counter, 0);
  pointer = op("Add", "w", subject, f.constant("w", constantOf("1")));
  if (oneIn(2)) observe(op("ZExt32", "i", pointer));
  subject = op("Add", own, own === "w" ? subject : op("SExt32", "i", subject), f.constant(own, center - 4n));
  const [knownAtEnd, exit, longest, marks] = [[] as Line[][], f.blocks++, pick([2, 4, 8, 20]), pick([2, 4, 1000])];
  function leave(chance: number) {
    variables.forEach((type, n) => !+type && oneIn(chance) && observe(f.get(type, n)));
    const result = f.result === "v" ? [] : [value(f.result)];
    (f.store("Store", f.get("i", sum), constant("2"), AREA - 8, 2), op("Return", "v", ...result));
  }
  successors.forEach((own, n) => {
    if (n)
      (f.block(n), (known = [...knownAtEnd[(dominators[n] ^ (1n << BigInt(n))).toString(2).length - 1]].slice(-60)));
    if (oneIn(marks)) f.add("Mark", "v", [], [pick([0, 0, 1, 24, 100, 254])]);
    times(size(longest), () => pick(focus && !oneIn(6) ? focused : statements)());
    if (oneIn(focus === "number" ? 1 : 3)) observe(f.constant("i", n));
    // The way back takes fuel.
    const ways = new Map(own.map(to => [to, to > n ? to : f.blocks++]));
    const to = (ends[n] === "Invoke" ? own : dice.shuffled(own)).map(to => ways.get(to)!);
    const signed = to.map(block => (oneIn(5) ? -block : block));
    if (ends[n] === "Return") leave(pick([1, 3]));
    else if (ends[n] === "Oops") op("Oops", "v");
    else if (ends[n] === "Branch") f.branch(condition(), ...signed);
    else if (ends[n] === "Switch") {
      const [type, isDense, cases] = [pick("wi"), oneIn(2), new Set<Value>()];
      let tested = focus === "number" && type === subject.type ? subject : value(type);
      if (tested === subject) times(to.length - 1, () => cases.add(nearby()));
      else if (oneIn(2)) tested = op(pick(["ZShr", "SShr"]), type, tested, f.constant("w", pick([32, 59, 61, 62])));
      else if (isDense) tested = op("BitAnd", type, tested, f.constant(type, pick([3, 7, 31])));
      while (cases.size < to.length - 1)
        cases.add(isDense || oneIn(4) ? BigInt(below(to.length + 3) - 2) : constantOf(type));
      f.add(
        "Switch",
        "v",
        [tested],
        [tested, signed[0], ...[...cases].flatMap((x, k) => [x, signed[k + 1]])],
        [...cases],
        to,
      );
    } else (ends[n] === "Invoke" && call(to[1]), f.jump(to[0]));
    knownAtEnd[n] = known;
    for (const [target, way] of ways) {
      if (way === target) continue;
      const left = (f.block(way), op("Sub", "w", f.get("w", fuel), f.constant("w", 1)));
      (f.set(fuel, left), f.branch(op("GreaterThan", "w", left, f.constant("w", 0)), target, exit));
    }
  });
  ((known = []), f.block(exit), leave(1));
}

export function check(seed: string) {
  const dice = new Dice(seed);
  const { pick, oneIn, size } = dice;
  const [isPart, hasSpans, constantOf] = [!oneIn(4), oneIn(2), constantsOf(dice)];
  const all = times(1 + size(+(process.env.MOST_FUNCTIONS ?? 60)), () => {
    const types = dice.favor(list("w w i i d d 1 2"));
    return new Writer(
      times(oneIn(6) ? dice.below(26) : size(7), () => pick(types)),
      pick("vwid"),
      isPart && oneIn(2),
      isPart,
    );
  });
  all.forEach((_, n) => write(dice, all, n, constantOf, isPart));

  const [data, memory] = [Buffer.alloc(RUNTIME.SEGMENT), Buffer.alloc(SIZE + 4 * AREA * all.length)];
  for (let at = 0; at < RESULT; at += 8)
    memory.writeBigInt64LE(oneIn(4) ? bitsOf(constantOf("d") as number) : (constantOf("i") as bigint), at);
  memory.copy(data, MEMORY, 0, SIZE);
  const [main, expected] = [new Writer([], "v", false, isPart), [] as [call: string, Buffer][]];
  let [steps, catches] = [0, 0];
  for (const callee of dice.shuffled(times(5 * all.length, n => n % all.length))) {
    const { parameters, result: type } = all[callee];
    const [args, before] = [parameters.map(constantOf), Buffer.from(memory.subarray(0, SIZE))];
    const interpreter = new Interpreter(all, new DataView(memory.buffer, memory.byteOffset), RUNTIME.IMAGE + MEMORY);
    try {
      const result = interpreter.run(callee, [...args], SIZE);
      if (result === THROWN) memory.writeInt32LE(expected.length + 1, RESULT + 8);
      else if (type === "w") memory.writeInt32LE(Number(result), RESULT);
      else if (type !== "v")
        memory.writeBigInt64LE(typeof result === "bigint" ? result : bitsOf(result === result ? result : 7), RESULT);
    } catch (error) {
      if (error !== UNSPECIFIED) throw error;
      before.copy(memory);
      continue;
    }
    ((steps += interpreter.steps), (catches += interpreter.catches));
    expected.push([`f${callee}(${args.join(", ")})`, Buffer.from(memory.subarray(0, SIZE))]);
    const [handler, next, place] = [main.blocks++, main.blocks++, main.constant("i", RUNTIME.IMAGE + MEMORY + RESULT)];
    const result = main.call(
      callee,
      all[callee],
      args.map((x, n) => main.constant(parameters[n], x)),
      isPart ? handler : 0,
    );
    (type !== "v" && main.store("Store", main.ordered(result), place, 0), main.jump(next));
    (main.block(handler),
      main.store("Store", main.constant("w", expected.length), place, 8),
      main.jump(next),
      main.block(next));
    main.add(
      "CCall",
      "v",
      [],
      ["v writes", main.runtime("sys_write_bytes"), main.constant("i", 1), main.constant("i", RUNTIME.IMAGE + OUTPUT)],
    );
  }
  (main.op("Return", "v"), all.push(main));

  const text = Buffer.from(all.map(f => f.text + "\n").join(""));
  writeFileSync("lines.txt", text);
  const [functions] = translate([
    { procedures: all.map((f, n) => procedureOf(dice, "f" + n, f.notes, hasSpans)), text },
  ]);
  const { code, notes, entries, met } = (isPart ? linkParts : linkInferred)(dice, functions);
  // Just enough of a Parts, a Realm and an array of bytes. The start of a program that was prebuilt needs no built-ins.
  const put = (at: number, ...words: number[]) => words.forEach((word, n) => data.writeUInt32LE(word, at + 4 * n));
  put(PARTS, RUNTIME.CODE, met.pieces, 0, RUNTIME.IMAGE + FLAG + 8);
  put(REALM, RUNTIME.IMAGE + FLAG);
  put(OUTPUT, 0, SIZE, RUNTIME.IMAGE + MEMORY);
  const padded = Buffer.concat([code, Buffer.alloc(-code.length & (RUNTIME.SEGMENT - 1))]);
  const image = imageOf(
    {
      run: RUNTIME.CODE + entries[all.length - 1],
      parts: RUNTIME.IMAGE + PARTS,
      realm: RUNTIME.IMAGE + REALM,
      prebuilt: 2,
      prebuilt_size: 16,
      coverage: RUNTIME.IMAGE + data.length,
    },
    {
      data: Buffer.concat([data, Buffer.from("coverage")], data.length + RUNTIME.SEGMENT),
      code: padded,
      notes,
      quotes: Buffer.alloc(0),
      source: packSource(""),
      frames: Buffer.alloc(8),
    },
  );
  (writeFileSync("coverage", ""), truncateSync("coverage", RUNTIME.COVERAGE_SIZE));
  writeFileSync("image", Buffer.concat([...image, Buffer.alloc(16)]));
  const { stdout, stderr, signalCode, success } = Bun.spawnSync([process.execPath, "--static-tier", "image"], {
    timeout: 20e3,
  });
  expected.forEach(([call, bytes], n) => {
    const actual = stdout.subarray(n * SIZE, (n + 1) * SIZE);
    if (actual.equals(bytes)) return;
    const at = bytes.findIndex((byte, at) => byte !== actual[at]) & -8;
    const what = actual.length ? "another result" : signalCode === "SIGTERM" ? "a hang" : "a crash";
    const detail = actual.length
      ? `${actual.readBigInt64LE(at)} at ${at}, not ${bytes.readBigInt64LE(at)}`
      : `${signalCode} ${stderr}`;
    throw new Error(`The machine code has ${what}\n  call ${n}, ${call}, of ${text.length} bytes\n  ${detail}`, {
      cause: true,
    });
  });
  if (!success) throw new Error(`The machine code has a crash\n  at its end, ${signalCode} ${stderr}`, { cause: true });
  return { ...met, calls: expected.length, steps, catches };
}
