// Takes the repeated checks, loads and conversions out of the lines of a function that has fast paths.
//
// Each slow path comes back to its fast one, and there all that the checks have shown is lost. So this runs through the function twice.
// The first run leaves the cold ways out, and notes which blocks lie between a fact and its use. The second gives the cold ways their
// own copies of those. It only uses what holds on every way to a copy, so the first run cannot make it wrong.
//
// A loop with hunches gets a second head behind their tests, where its lane begins. The ways that stay in the lane keep their numbers
// without boxes. All others finish the round in the copy for cold ways, and come back to the tests.
//
// A small loop may have a steady lane too. That is another copy, for the rounds behind one that has called nothing. It still knows what
// that round has loaded and checked, apart from what the loop stores to.

import { ANY_NUMBER, blocksOf, Cell, REFERENCE, type Block, type Hints, type Line } from "./graph";
import { isUnchanged, latest, NO_WRITES, PLACE, type Writes } from "./places";
import { backward, CHOICES, forward, isBox, Value, Values, type Range } from "./values";

/** Heaps of loads and stores: the tag and the shape of an object, whatever is surely neither, and what is never loaded. */
export const [LAYOUTS, CONTENTS, CARDS] = [1, 2, 3];
/** In instructions: what is copied to take one way straight to where a later test sends it. */
const MAX_THREADED = 8;
/** Each may become two, at every test of a long chain. */
const MAX_THREADED_WAYS = 12;
const MAX_COMPARED_WAYS = 6;
/** Where a function mostly computes, a copy spares far more than the one check. */
const DENSE_DISCOUNT = 8;
/** There, ways are compared up to this product with their cells. */
const MAX_COMPARED = 4000;
const MAX_SEARCH = 16;
/** A steady lane may have this share of the loads and tests of the first one. */
const STEADY_SHARE = 0.85;
/** In steps of a search for each line. Every way out of a lane looks at all that has changed there, so a long one does without its hints. */
const MAX_WORK = 400;
/** After so many in all, a function stays as it is. Real ones take a few million, but a switch of 10,000 cases takes billions. */
const MAX_TOTAL_WORK = 2 ** 26;
/** With BUN_STATIC_RECHECK=1, the program still does each load, operation and test that is taken out, and ends if that gives something else. */
export const RECHECK = !!process.env.BUN_STATIC_RECHECK;
const [LOAD, REWRITE, RANGE] = ["0", "1", "2"];

/** It holds wherever its block dominates, until a later one replaces it. */
export class Known {
  value?: Value = undefined;
  min = 0;
  max = Infinity;
  /** Of a cell without a value, as in one. */
  low = -Infinity;
  high = Infinity;
  /** The state of memory that a load has seen. */
  memory = 0;
  /** What a search that gets here finds. */
  original?: Known = this;
  constructor(
    public block: Version,
    public earlier: Known | undefined,
    /** Where cold ways have to stay apart from, for this to be known. */
    public since: Version | undefined,
  ) {}
}
/** Has an effect, or has to stay in its place. With a cell, it sets that to its operand or else reads it. */
interface Step {
  line: Line | undefined;
  cell: Cell | undefined;
  args: Value[];
  result: Value | undefined;
}
/** A copy of a block, or an edge. */
export class Version {
  depth: number;
  source?: Block = undefined;
  steps: Step[] = [];
  /** Without one it jumps. */
  end?: Step = undefined;
  succs: Version[] = [];
  changed: Cell[] = [];
  /** They change with each write, and with each that may be to LAYOUTS. */
  memory: number;
  layouts: number;
  writes: Writes;
  /** Of a lane, the time at which it begins, and the writes that it then takes to have happened. */
  start?: { time: number; writes: Writes } = undefined;
  isCold: boolean;
  /** The second head of a loop, if each way comes from there and has passed no other head. */
  lane?: Version;
  isRare = false;
  isHandler = false;
  /** Since a check has moved up, it no longer dominates the way on which that fails. */
  isBypassed = false;
  weight = -1;
  label = -1;
  visit = 0;
  constructor(
    public dominator: Version | undefined,
    public preds = [dominator!],
  ) {
    this.depth = dominator ? dominator.depth + 1 : 0;
    this.memory = preds[0]?.memory ?? 0;
    this.layouts = preds[0]?.layouts ?? 0;
    this.writes = preds[0]?.writes ?? NO_WRITES;
    this.isCold = preds[0]?.isCold ?? false;
    this.lane = preds[0]?.lane;
  }
}
const NONE: never[] = [];
const UNKNOWN = new Value("Get", "i");
const BRANCH = { op: "Branch" } as Line;
const LOADED: Record<string, { low: number; high: number }> = {
  Load8Z: { low: 0, high: 255 },
  Load8S: { low: -128, high: 127 },
  Load16Z: { low: 0, high: 65535 },
  Load16S: { low: -32768, high: 32767 },
};
/** What a lane keeps is less in magnitude. That leaves room for any index, and a step from there. */
const limitOf = (bits: number) => 2 ** (bits - 1) + (bits === 32 ? 2 ** 32 : 0);
/** Whether it takes a conversion to put it into its variable. */
const isConverted = (v?: Value) => !!v && (isBox(v) || v.op === "IToD" || !!v.integer);
const earlier = (a?: Version, b?: Version) => (!a || (b && b.depth < a.depth) ? b : a);
const isSet = (step: Step) => !!step.cell && !step.result;
/** The successor that a check goes on to, if the other one is cold. */
const passingSide = ({ end, succs }: Version) =>
  end?.line!.op === "Branch" && succs[0].isCold !== succs[1].isCold ? +succs[0].isCold : -1;

/** Whether a way has only written what the lane does not count on. */
const fitsLane = ({ writes }: Version, { start }: Version) =>
  writes.every((time, place) => time <= start!.time || start!.writes[place] === start!.time);
/** How many loads and tests they have, without those on rare ways. */
function costOf(versions: Version[]) {
  const rare = new Set<Version>();
  let cost = 0;
  for (const v of versions)
    if (v.isRare || v.preds.every(from => rare.has(from))) rare.add(v);
    else cost += +!!v.end + v.steps.filter(step => step.line?.op === "Load").length;
  return cost;
}

class Optimizer {
  #values = new Values();
  #blocks: Block[];
  #versions: Version[] = [];
  #current!: Version;
  /** The dominators of the current version, by depth. */
  #path: Version[] = [];
  #isSurvey = true;
  #since?: Version;
  #clock = 0;
  #nextVariable = 6;
  #work = 0;
  /** Pairs of checks of which the second implies the first. */
  #implied: [Version, Version][] = [];
  /** The ways from the current block to the head of its loop or out of that, if it has hunches. */
  #leaving: [way: Version, head: Block, to: Block][] = [];
  /** While the first lane of a loop is made that may get a steady one: the ways that go on there. */
  #toSteady?: Version[];
  /** The time of the oldest load from a typed array that has stood for another, since the latest steady lane began. */
  #oldestBytes = Infinity;

  constructor(
    private texts: string[],
    private keepsLayouts: Set<number>,
    private budget: number,
    /** For RECHECK, the start of a call. */
    private comparer?: string,
    private hints?: Hints,
  ) {
    this.#blocks = blocksOf(texts, this.#values.constant, hints);
  }
  get #isTooLong() {
    return this.#work > MAX_WORK * this.texts.length;
  }
  /** With hints, it may give up. */
  run() {
    for (this.#isSurvey of [true, false]) {
      const root = (this.#current = new Version(undefined, []));
      [this.#versions, this.#path, this.#blocks[0].arrivals] = [[root], [root], [root]];
      for (const b of this.#blocks) {
        this.#visit(b);
        this.#leaveAll();
        if (this.hints && this.#isTooLong) return;
        if (this.#work > MAX_TOTAL_WORK) return this.texts;
      }
    }
    for (const [first, second] of this.#implied.reverse()) this.#hoist(first, second);
    this.#dropDeadSets();
    return this.#write();
  }

  // What is known

  #enter(version: Version) {
    const { depth } = this.#current;
    for (let v = version; v.depth > depth || this.#path[v.depth] !== v; v = v.dominator!) this.#path[v.depth] = v;
    return (this.#current = version);
  }
  #begin(version: Version) {
    return (this.#versions.push(version), this.#enter(version));
  }
  #dominates(v: Version) {
    return v.depth <= this.#current.depth && this.#path[v.depth] === v;
  }
  #find(subject: Cell | Value) {
    let { known } = subject;
    let steps = 0;
    for (; known && !this.#dominates(known.block); steps++) known = known.earlier;
    this.#work += steps;
    if (known && known.original !== known) known = known.original;
    // The blocks below this one, which are all yet to come, need not go that far again.
    if (steps > MAX_SEARCH && this.#current === this.#versions.at(-1)) this.#note(subject).original = known;
    return known;
  }
  #note(subject: Cell | Value, since?: Version) {
    return (subject.known = new Known(this.#current, subject.known, since));
  }
  #rangeOf(v: Value, depth = 0): Range {
    const known = this.#find(v);
    const own = known ?? v;
    if (known) this.#since = earlier(this.#since, known.since);
    if (!v.a || v.a.kind === "d" || depth > 4 || own.min === own.max) return own;
    const x = this.#rangeOf(v.a, depth + 1);
    const found = forward(v, x, v.b ? this.#rangeOf(v.b, depth + 1) : x);
    return found ? { min: Math.max(own.min, found.min), max: Math.min(own.max, found.max) } : own;
  }
  #assume(condition: Value, holds: boolean, since?: Version) {
    let range: Range | undefined = holds ? { min: 1, max: Infinity } : { min: 0, max: 0 };
    for (let v = condition; range && v.op !== "Const"; v = v.a) {
      const before = this.#find(v) ?? v;
      const known = this.#note(v, since);
      known.min = Math.max(before.min, range.min);
      known.max = Math.min(before.max, range.max);
      if (!v.a || v.a.kind === "d") break;
      range = backward(v, known, this.#find(v.a) ?? v.a, v.b ?? v);
    }
  }
  /** The successor that a branch takes, or -1. */
  #sideOf(condition: Value) {
    const { min, max } = this.#rangeOf(condition);
    return min ? 0 : max ? -1 : 1;
  }
  #step(line: Line | undefined, cell: Cell | undefined, args: Value[], result?: Value) {
    return (this.#current.steps.push({ line, cell, args, result }), result!);
  }
  #recheck(what: string, ...values: Value[]) {
    const args = values
      .map(v => (v.kind === "f" ? new Value("FloatToDouble", "d", v) : v))
      .map(v => (v.kind === "i" ? v : new Value(v.kind === "w" ? "ZExt32" : "BitwiseCast", "i", v)));
    const call = { op: "Invoke", head: this.comparer } as Line;
    this.#step(call, undefined, [...args, this.#values.constant("i", what)]);
  }
  #recheckBounds(v: Value) {
    if (!this.comparer || v.kind !== "i" || !(v.high - v.low < Infinity)) return v;
    const [low, high, yes] = [v.low, v.high, 1].map(n => this.#values.constant("i", `${n}`));
    this.#recheck(RANGE, yes, new Value("GreaterEqual", "w", v, low));
    return (this.#recheck(RANGE, yes, new Value("LessEqual", "w", v, high)), v);
  }
  #recheckBare(bare: Value, cell: Cell) {
    if (this.comparer) this.#recheck(REWRITE, this.#dressed(bare, cell), this.#read(cell));
  }
  #read(cell: Cell) {
    const known = this.#find(cell);
    if (known?.value) return ((this.#since = earlier(this.#since, known.since)), known.value);
    const value = (this.#note(cell).value = new Value("Get", cell.kind));
    if (known?.min) value.min = known.min;
    if (known && known.high - known.low < Infinity) ((value.low = known.low), (value.high = known.high));
    else if (cell.isInt) ((value.low = -(2 ** 31)), (value.high = 2 ** 32 - 1));
    if (!this.#isSurvey && cell.variable < 0) cell.variable = this.#nextVariable++;
    return this.#recheckBounds(this.#step(undefined, cell, NONE, value));
  }
  #assign(cell: Cell, value: Value) {
    const isTelling = cell.sets > 1 && (value.op === "Const" || value.floats);
    this.#note(cell, this.#since ?? (isTelling ? this.#current : undefined)).value = value;
    this.#current.changed.push(cell);
    this.#step(undefined, cell, [value]);
  }
  #operand(of: Line, line: Line) {
    if (line.op !== "Const" && line.block !== of.block) return this.#read(line);
    this.#since = earlier(this.#since, line.since);
    return line.value!;
  }
  /** Keeps the cold ways out of the blocks from there to here, unless they are too long. */
  #split(since = this.#since, onlyAsks = false) {
    if (!this.#isSurvey || !since || since === this.#current) return true;
    // They are out of a lane anyway.
    if (since.lane && since.lane === this.#current.lane && since.lane.source!.loop!.steady)
      if (this.#current.source?.within === since.lane.source) return true;
    const between = [this.#current];
    const visit = (since.visit = ++this.#clock);
    let size = 0;
    for (const { source, preds } of between) {
      size += !source || source.isSplit ? 0.1 : source.isDense ? source.size / DENSE_DISCOUNT : source.size;
      if (size > this.budget || source?.loop) return false;
      for (const from of preds) if (from.visit !== visit) ((from.visit = visit), between.push(from));
    }
    if (!onlyAsks) for (const { source } of between) if (source) source.isSplit = true;
    return true;
  }

  // Numbers

  /** Goes on where the condition holds. */
  #need(condition: Value, failures: Version[]) {
    if (this.#sideOf(condition) === 0) return;
    const from = this.#current;
    const [passing, failing] = (from.succs = [new Version(from), new Version(from)]);
    from.end = { line: BRANCH, cell: undefined, args: [condition], result: undefined };
    Object.assign(failing, { isCold: true, isRare: true, weight: Math.min(this.#blocks[0].weight, 0) });
    if (!this.#isSurvey) (failures.push(failing), this.#versions.push(failing));
    this.#assume(condition, true, this.#begin(passing));
  }
  #extend(way: Version) {
    way.succs = [this.#begin(new Version(way))];
  }
  #numberIn(cell: Cell) {
    return cell.isCounter ? this.#values.make("IToD", this.#read(cell)) : this.#read(cell);
  }
  #doubleIn(v: Value) {
    return this.#simplest(v.kind === "d" ? v : this.#values.unbox(v));
  }
  #simplest(v: Value) {
    const known = v.alias && this.#find(v.alias);
    return known ? ((this.#since = earlier(this.#since, known.block)), known.value!) : v;
  }
  /** The same, but it is not computed again wherever it is used. */
  #pinned(v: Value) {
    if (!v.floats || v.kind === "d") return v;
    const bare = this.#bareCell(v.kind);
    return (this.#step(undefined, bare, [v]), this.#getBare(bare, v.low, v.high));
  }
  /** The integer or the double, as that cell has it. */
  #dressed(bare: Value, { kind, isCounter }: Cell) {
    if (isCounter) return bare;
    const double = bare.kind === "d" ? bare : this.#values.make("IToD", bare);
    return kind === "d" ? double : this.#values.box(double);
  }
  /** The integer, if the double is a product of two. They are the same where that is small enough, which the caller has to test. */
  #productIn({ op, a, b }: Value, failures: Version[]): Value | undefined {
    const values = this.#values;
    if (op !== "Mul" || !values.integerIn(a!) || !values.integerIn(b!)) return;
    const [x, y] = [a!, b!].map(factor => this.#stripped(factor, 32, failures));
    const [product, zero] = [values.make("Mul", x, y), values.constant("i", "0")];
    if (x.low > 0 || y.low > 0 || (x.low >= 0 && y.low >= 0)) return product;
    // Zero times a negative number is -0.
    const hasNoSign = values.make("ZExt32", values.make("GreaterEqual", values.make("BitOr", x, y), zero));
    return (this.#need(values.make("NotEqual", values.make("BitOr", product, hasNoSign), zero), failures), product);
  }
  /** Tests a hunch. Behind that, the result has the very bits of the value if it is dressed again. */
  #stripped(v: Value, bits: number, failures: Version[]) {
    const [values, double] = [this.#values, this.#doubleIn(v)];
    if (bits === ANY_NUMBER) {
      const high = v.kind === "i" && values.make("ZShr", v, values.constant("w", "32"));
      if (high) this.#need(values.make("NotEqual", high, values.constant("i", "0")), failures);
      return double;
    }
    const n = values.integerIn(double) ?? this.#productIn(double, failures);
    const [limit, shift] = [2 ** (bits - 1), values.constant("w", `${64 - bits}`)];
    if (n && n.low >= -limit && n.high < limit) return n;
    const long = n ?? values.make("DToI", double);
    const short = this.#pinned(
      bits === 32
        ? values.make("SExt32", values.make("Trunc", long))
        : values.make("SShr", values.make("Shl", long, shift), shift),
    );
    const [a, b] = n ? [short, n] : [values.make("IToD", short), double].map(x => values.make("BitwiseCast", x));
    this.#need(values.make("Equal", a, b), failures);
    if (double.op !== "IToD" && double.op !== "Const")
      this.#note((double.alias ??= new Value("", ""))).value = values.make("IToD", short);
    return short;
  }
  /** Returns the way on which the hunches of a block that is no head hold. */
  #tryHunches(b: Block, way: Version, failures: Version[]) {
    this.#extend(way);
    for (const { cell, bits } of b.hunches!) {
      this.#since = undefined;
      const v = this.#read(cell);
      const double = this.#doubleIn(v);
      const n = double.integer ?? this.#values.integerIn(double);
      const isKnown = n?.high! < Infinity;
      if (v.op === "Const" || (isKnown && (isConverted(v) || double.integer))) continue;
      const bare = isKnown ? n! : this.#stripped(v, bits, failures);
      this.#recheckBare(bare, cell);
      this.#since ??= this.#current;
      this.#assign(cell, this.#dressed(bare, cell));
      this.#split();
      b.isSplit = true;
    }
    return this.#current;
  }
  #bareCell(kind: string) {
    return Object.assign(new Cell(), { kind, variable: this.#isSurvey ? -1 : this.#nextVariable++ });
  }
  #getBare(bare: Cell, low: number, high: number) {
    const value = Object.assign(new Value("Get", bare.kind), { low, high });
    return this.#recheckBounds(this.#step(undefined, bare, NONE, value));
  }
  #enterLane(b: Block, ways: Version[]) {
    const [loop, hunches, failures] = [b.loop!, b.hunches!.filter(({ bits }) => bits !== REFERENCE), [] as Version[]];
    this.#join(b, ways, true).source = b;
    for (const { cell } of b.hunches!.filter(({ bits }) => bits === REFERENCE)) {
      const [first, count] = [2 ** 28, 2 ** 32 - 2 ** 28].map(n => this.#values.constant("i", `${n}`));
      this.#need(this.#values.make("Below", this.#values.make("Sub", this.#read(cell), first), count), failures);
    }
    const numbers = hunches.map(({ cell, bits }) => this.#stripped(this.#numberIn(cell), bits, failures));
    hunches.forEach((hunch, n) => {
      this.#recheckBare(numbers[n], hunch.cell);
      hunch.bare = loop.cells.has(hunch.cell) ? this.#bareCell(numbers[n].kind) : undefined;
      if (hunch.bare) return this.#step(undefined, hunch.bare, [numbers[n]]);
      this.#note(hunch.cell).value = this.#dressed(numbers[n], hunch.cell);
    });
    this.#extend(this.#current);
    const lane = (loop.lane = this.#current.lane = this.#current);
    const first = this.#versions.length - 1;
    lane.layouts = this.#change(lane);
    this.#beginRound(b);
    if (loop.body) this.#enterSteadyLane(b, first);
    if (failures.length) this.#copy(b, failures, false);
  }
  /** Makes the rest of a lane, which begins with that version. The cold ways wait, so that they need only one copy for both lanes. */
  #finishRound(body: Block[], first: number) {
    const ways: Version[] = (this.#toSteady = []);
    this.#leaveAll();
    for (const b of body) (this.#visit(b), this.#leaveAll());
    this.#toSteady = undefined;
    return { ways, cost: this.#isSurvey ? costOf(this.#versions.slice(first)) : 0 };
  }
  #enterSteadyLane(b: Block, first: number) {
    const loop = b.loop!;
    const { ways, cost } = this.#finishRound(loop.body!, first);
    if (!ways.length) return void (loop.body = undefined);
    this.#extend(this.#join(b, ways));
    const [steady, second] = [(loop.steady = this.#current), this.#versions.length - 1];
    steady.memory = ++this.#clock;
    steady.writes = steady.writes.map(time => (time > loop.lane!.start!.time ? steady.memory : time));
    this.#oldestBytes = Infinity;
    const began = steady.memory;
    this.#beginRound(b);
    if (!this.#isSurvey) return;
    const savesLittle = this.#finishRound(loop.body!, second).cost > STEADY_SHARE * cost;
    // A loop that reads the same bytes in each round may be waiting for another thread.
    if (savesLittle || this.#oldestBytes < began) loop.body = undefined;
  }
  #beginRound(b: Block) {
    const lane = this.#current;
    lane.start = { time: lane.memory, writes: lane.writes };
    for (const cell of b.loop!.cells) (this.#note(cell), lane.changed.push(cell));
    this.#since = undefined;
    for (const { cell, bits, bare } of b.hunches!) {
      const limit = bits ? limitOf(bits) : Infinity;
      if (bare) this.#assign(cell, this.#dressed(this.#getBare(bare, -limit, limit - 1), cell));
    }
    this.#evaluate(b);
    this.#finish(b);
  }
  /** For a way that has stayed in its lane. */
  #goRound(way: Version, head: Block) {
    const { lane, steady } = head.loop!;
    if (this.#toSteady && way.writes[0] === lane!.start!.time) this.#toSteady.push(way);
    else way.succs = [steady && fitsLane(way, steady) ? steady : lane!];
  }
  #leaveAll() {
    while (this.#leaving.length) this.#leave(...this.#leaving.pop()!);
  }
  #leave(way: Version, head: Block, to: Block) {
    const [loop, changing] = [head.loop!, head.hunches!.filter(({ bare }) => bare)];
    if (way.isHandler || !loop.lane) return;
    const staysInLane = to === head && way.lane === loop.lane && !way.isCold;
    if (this.#isSurvey) return void (staysInLane && this.#goRound(way, head));
    if (staysInLane) {
      const failures: Version[] = [];
      this.#extend(way);
      const numbers = changing.map(({ cell, bits }) => {
        const v = this.#numberIn(cell);
        const n = bits && this.#values.integerIn(this.#doubleIn(v));
        // An index has been compared with a length.
        if (n && (this.#rangeOf(n).max < limitOf(bits) || (n.low >= -limitOf(bits) && n.high < limitOf(bits))))
          return n;
        const bare = this.#stripped(v, bits, failures);
        return n || bare;
      });
      changing.forEach(
        ({ cell, bare }, n) => (this.#recheckBare(numbers[n], cell), this.#step(undefined, bare, [numbers[n]])),
      );
      this.#goRound(this.#current, head);
      if (!failures.length) return;
      (way = this.#join(head, failures)).succs = [loop.head!];
    }
    // The earlier Sets are then dead, and the lane need not box what they have.
    this.#enter(way);
    for (const { cell } of changing) {
      const value = this.#find(cell)?.value;
      if (isConverted(value)) this.#step(undefined, cell, [value!]);
    }
  }
  /** The numbers that a cell has on some ways, if they can meet without a conversion that one of them would need. */
  #numbersOn(ways: Version[], values: (Value | undefined)[]) {
    if (!values.some(isConverted) || !values.every((v, n) => v && !ways[n].isHandler)) return;
    const isNumber = (v: Value | undefined, n: number) => (this.#enter(ways[n]), this.#rangeOf(v!).min >= 2 ** 32);
    // Any other integer is no box, whatever its bits are.
    if (values[0]!.kind === "i" && !values.every(isNumber)) return;
    const doubles = values.map((v, n) => (this.#enter(ways[n]), this.#doubleIn(v!)));
    const integers = doubles.map(double => this.#values.integerIn(double)!);
    return integers.every(Boolean) ? integers : values[0]!.kind === "i" ? doubles : undefined;
  }

  // Blocks

  #visit(b: Block) {
    let ways = b.arrivals;
    b.arrivals = [];
    if (b.loop) b.loop.head = b.loop.lane = b.loop.steady = undefined;
    else if (ways.length > 1 && ways.length <= MAX_THREADED_WAYS) ways = ways.filter(way => !this.#thread(way, b));
    if (!ways.length && b.loop?.hasOneEntry !== false) return;
    if (b.loop) return b.hunches && ways.some(way => !way.isCold) ? this.#enterLane(b, ways) : this.#copy(b, ways);
    if (this.#toSteady) {
      b.arrivals = ways.filter(way => way.isCold);
      ways = ways.filter(way => !way.isCold).map(way => (b.hunches ? this.#tryHunches(b, way, b.arrivals) : way));
      return void (ways.length && this.#copy(b, ways));
    }
    if (!b.hunches && !(b.isSplit && ways.length > 1)) return this.#copy(b, ways);
    const lane = b.within?.loop!.lane;
    const hasLane = !!lane && ways.some(way => way.lane === lane && !way.isCold);
    const isLikely = (way: Version) => !way.isCold && (!hasLane || way.lane === lane);
    let [likely, others] = [ways.filter(isLikely), ways.filter(way => !isLikely(way))];
    if (b.hunches) likely = likely.map(way => this.#tryHunches(b, way, others));
    // Those that have just turned cold box the same numbers.
    const fresh =
      others.length > 2 ? others.filter(way => way.isRare && !way.isHandler && !way.dominator!.isCold) : NONE;
    if ((lane || b.isDense) && fresh.length > 1 && fresh.length < others.length)
      others = [...others.filter(way => !fresh.includes(way as never)), this.#join(b, fresh)];
    for (const some of b.isSplit ? [others, likely] : [others.concat(likely)]) if (some.length) this.#copy(b, some);
  }
  #join(b: Block, ways: Version[], isHead = false) {
    if (ways.length === 1 && !isHead) this.#begin(new Version(ways[0], ways));
    else this.#merge(b, ways, isHead);
    for (const way of ways) way.succs = [this.#current];
    return this.#current;
  }
  #copy(b: Block, ways: Version[], isHead = !!b.loop) {
    this.#join(b, ways, isHead);
    if (b.read && !this.#current.isCold && this.#reuseRead(b)) return this.#goTo(b, b.read.end);
    this.#evaluate(b);
    this.#finish(b);
  }
  /** At the start of a read, returns whether its result is there already. At the end, notes that for the next one. */
  #reuseRead(b: Block) {
    const [{ name, start, operands, result, places }, version] = [b.read!, this.#current];
    const values = operands.map(cell => this.#find(cell)?.value);
    if (values.includes(undefined)) return false;
    const read = values[0]!.user("Read", "", values[1], name);
    const known = this.#find(read);
    const isFresh = !!known && places.every(place => isUnchanged(version.writes, place, known.memory));
    if (isFresh && places.includes(PLACE.bytes)) this.#oldestBytes = Math.min(this.#oldestBytes, known.memory);
    [version.source, this.#since] = [b, undefined];
    if (b !== start) {
      if (isFresh && !known.value) Object.assign(this.#note(read), { memory: known.memory, value: this.#read(result) });
      else if (isFresh && this.comparer) this.#recheck(LOAD, known.value!, this.#read(result));
    } else if (!isFresh || !known.value || !this.#split(known.block)) this.#note(read).memory = version.memory;
    else if (!this.comparer) return ((this.#since = known.block), this.#assign(result, known.value), true);
    return false;
  }
  /** Notes a write, and returns its time. */
  #change(version: Version, place = 0) {
    version.writes = version.writes.with(place, ++this.#clock);
    return (version.memory = this.#clock);
  }
  #merge({ loop, order, within, isDense }: Block, ways: Version[], isHead: boolean) {
    if (!isHead) loop = undefined;
    const knowsNothing = loop?.hasOneEntry === false;
    let dominator = knowsNothing ? this.#versions[0] : ways[0];
    const visit = ++this.#clock;
    const cells: Cell[] = [];
    const leave = (v: Version) => {
      this.#work += 1 + v.changed.length;
      for (const cell of v.changed)
        if (cell.lastUse >= order && cell.visit !== visit) ((cell.visit = visit), cells.push(cell));
      return ((v.visit = visit), v.dominator!);
    };
    for (let v of knowsNothing ? NONE : ways)
      while (v !== dominator && v.visit !== visit)
        if (v.depth > dominator.depth) v = leave(v);
        else dominator = leave(dominator);

    const version = new Version(dominator, ways);
    const merged = cells.map(cell => new Known(version, cell.known, undefined));
    const compares =
      ways.length <= MAX_COMPARED_WAYS || ((within?.hunches || isDense) && ways.length * cells.length <= MAX_COMPARED);
    /** By cell, what it has on each way, if that is converted on any. */
    let converted: Map<number, (Value | undefined)[]> | undefined;
    for (const way of cells.length && compares ? ways : NONE) {
      this.#enter(way);
      cells.forEach((cell, n) => {
        const [known, all, isFirst] = [this.#find(cell), merged[n], way === ways[0]];
        const [value, { min, low, high }] = [known?.value, known?.value ?? known ?? UNKNOWN];
        all.value = isFirst || all.value === value ? value : undefined;
        all.min = isFirst ? min : Math.min(all.min, min);
        all.low = isFirst ? low : Math.min(all.low, low);
        all.high = isFirst ? high : Math.max(all.high, high);
        if (isConverted(value) && !cell.isCounter) (converted ??= new Map()).set(n, []);
        // The earlier Set is then dead, and the likely way need not compute the value.
        if (value?.floats && (way.isRare || isConverted(value)) && !way.isHandler) this.#step(undefined, cell, [value]);
      });
    }
    for (const way of converted && !loop ? ways : NONE) {
      this.#enter(way);
      converted!.forEach((values, n) => merged[n].value || values.push(this.#find(cells[n])?.value));
    }
    const meeting = Array.from(converted ?? NONE, ([n, values]) => [cells[n], this.#numbersOn(ways, values)] as const);
    for (const [cell, numbers] of this.comparer ? meeting : NONE)
      numbers?.forEach((bare, n) => (this.#enter(ways[n]), this.#recheckBare(bare, cell)));
    this.#begin(version).changed = cells;
    cells.forEach((cell, n) => ((merged[n].earlier = cell.known), (cell.known = merged[n])));
    for (const [cell, numbers] of meeting) {
      if (!numbers) continue;
      const bare = this.#bareCell(numbers[0].kind);
      ways.forEach((way, n) => way.steps.push({ line: undefined, cell: bare, args: [numbers[n]], result: undefined }));
      const [low, high] = [Math.min(...numbers.map(n => n.low)), Math.max(...numbers.map(n => n.high))];
      this.#since = version;
      this.#assign(cell, this.#dressed(this.#getBare(bare, low, high), cell));
    }
    if (loop || ways.some(way => way.lane !== version.lane)) version.lane = undefined;
    version.isCold = !knowsNothing && ways.every(way => way.isCold);
    if (loop || ways.some(way => way.memory !== version.memory)) version.memory = ++this.#clock;
    if (loop || ways.some(way => way.layouts !== version.layouts)) version.layouts = ++this.#clock;
    for (const way of ways) version.writes = latest(version.writes, way.writes);
    if (!loop) return;
    this.#change(version);
    loop.head = version;
    for (const cell of loop.cells) (this.#note(cell), cells.push(cell));
  }
  /** Takes one way through a few pure blocks, if it brings the outcome of their test along. */
  #thread(way: Version, first: Block) {
    let [last, size] = [first, 0];
    for (; ; last = last.succs[0]) {
      if (!last.isPure || last.loop || way.isHandler || (size += last.size + 0.5) > MAX_THREADED) return false;
      if (last.succs.length !== 1) break;
    }
    // A way into the middle of a loop may be ahead of its head.
    if (!last.succs.length || last.succs.some(to => first.order < to.order && to.order <= last.order)) return false;
    const count = this.#versions.length;
    this.#enter(way);
    for (let b = first; ; b = b.succs[0]) {
      const from = this.#current;
      from.succs = [this.#begin(new Version(from))];
      if ((this.#evaluate(b), b === last)) break;
    }
    const condition = this.#conditionOf(last);
    if (this.#sideOf(condition) >= 0 || this.#isBroughtAlong(condition)) return (this.#finish(last), true);
    this.#versions.length = count;
    return false;
  }
  #conditionOf({ lines }: Block) {
    this.#since = undefined;
    return this.#operand(lines.at(-1)!, lines.at(-1)!.args[0]);
  }
  /** Whether it is a comparison that an earlier block has made, and would have to keep in a register. */
  #isBroughtAlong(condition: Value) {
    while (condition.a?.max === 1 && condition.op === "Equal") condition = condition.a;
    return condition.max === 1 && !!condition.a && condition.line !== this.#current.source!.order;
  }
  #evaluate(b: Block) {
    const version = this.#current;
    version.source = b;
    for (let n = 0; n < b.lines.length - 1; n++) {
      this.#since = undefined;
      const value = this.#compute(b.lines[n]);
      if (value) this.#define(b.lines[n], value);
    }
  }
  #define(line: Line, value: Value) {
    line.value = value;
    line.kind = value.kind;
    line.since = this.#since;
    if (line.lastUse >= 0) this.#assign(line, value);
  }
  #compute(line: Line): Value | undefined {
    const [op, args, version] = [line.op, line.args, this.#current];
    switch (op) {
      case "Get":
        return this.#read(line.cell!);
      case "Set":
        return void this.#assign(line.cell!, this.#operand(line, args[0]));
      case "Load": {
        const base = this.#operand(line, args[0]);
        const place = base.user(line.head, "", undefined, line.tail);
        const [known, memory] = [this.#find(place), line.number === LAYOUTS ? version.layouts : version.memory];
        // What is known of one that is too far off could not be used, and neither could what is found out from here on.
        const isFresh =
          known &&
          (known.memory === memory ||
            (line.place && line.number !== LAYOUTS && isUnchanged(version.writes, line.place, known.memory)));
        if (isFresh && line.place === PLACE.bytes) this.#oldestBytes = Math.min(this.#oldestBytes, known.memory);
        if (isFresh && this.#split(known.block, true)) {
          if (this.comparer) {
            // The back end goes by the heaps too, and would take this out for the same reason.
            const again = { ...line, tail: line.tail.replace(/\d+$/, "0") } as Line;
            this.#recheck(LOAD, known.value!, this.#step(again, undefined, [base], new Value(op, line.kind)));
          }
          return ((this.#since = earlier(this.#since, known.block)), known.value);
        }
        const loaded = this.#note(place);
        [loaded.memory, this.#since] = [memory, undefined];
        return this.#step(
          line,
          undefined,
          [base],
          (loaded.value = Object.assign(new Value(op, line.kind), LOADED[line.head])),
        );
      }
      case "Store":
      case "Invoke":
        if (op === "Store" ? line.number !== CARDS : line.place !== PLACE.fixed) {
          const keepsLayouts = op === "Store" ? line.number === CONTENTS : this.keepsLayouts.has(line.number);
          const time = this.#change(version, keepsLayouts ? line.place : 0);
          if (!keepsLayouts) version.layouts = time;
        }
        if (op === "Store" && line.head === "Store") this.#forward(line);
      case "Slot":
      case "Frame":
      case "Select":
      case "Return":
      case "Switch":
      case "Oops": {
        const operands = args.map(a => this.#operand(line, a));
        this.#since = undefined;
        return this.#step(line, undefined, operands, new Value(op, op === "Select" ? operands[1].kind : line.kind));
      }
    }
    const { spared } = this.#values;
    const [a, b] = [this.#operand(line, args[0]), args.length > 1 ? this.#operand(line, args[1]) : undefined];
    const value =
      op === "BitwiseCast"
        ? this.#values.make(op, a)
        : this.#values.make(op, this.#simplest(a), b && this.#simplest(b));
    if (this.comparer && (value.op !== op || value.a !== a || value.b !== b))
      this.#recheck(REWRITE, value, new Value(op, value.kind, a, b));
    if (spared !== this.#values.spared) this.#split();
    // Until it is written out, its line is the block that has last made it.
    if (value.a === a || spared !== this.#values.spared) value.line = line.block.order;
    const computed = value.integer ?? (value.op === "IToD" && op !== "IToD" ? value.a! : value);
    if (computed.a && !computed.floats) this.#step(undefined, undefined, NONE, computed);
    return value;
  }
  #forward(store: Line) {
    const [value, base] = store.args.map(a => this.#operand(store, a));
    const stored = this.#note(base.user("Load " + value.kind, "", undefined, store.tail.replace(/\d+$/, "0")));
    [stored.value, stored.memory] = [value, this.#current.memory];
  }
  #goTo(from: Block, to: Block) {
    const [way, head] = [this.#current, from.within];
    if (head?.hunches && (to === head || to.within !== head)) this.#leaving.push([way, head, to]);
    if (to.order <= from.order) way.succs = [to.loop!.head!];
    else if (!this.#isSurvey || !way.isCold) to.arrivals.push(way);
  }
  #edge(from: Version, side: number) {
    const [b, edge] = [from.source!, this.#begin(new Version(from))];
    edge.isRare = b.rare === side;
    edge.isCold ||= edge.isRare && b.succs[side].weight <= 0 && !b.succs[side].isDetour;
    edge.weight = Math.min(b.succs[side].weight, edge.isCold ? 0 : Infinity);
    from.succs.push(edge);
    return (this.#goTo(b, b.succs[side]), edge);
  }
  #finish(b: Block) {
    const [line, version] = [b.lines.at(-1)!, this.#current];
    if (line.op === "Jump") return this.#goTo(b, b.succs[0]);
    if (line.op !== "Branch") {
      const result = this.#compute(line)!;
      version.end = version.steps.pop();
      for (let side = 0; side < b.succs.length; side++) {
        const edge = this.#edge(version, side);
        if (line.op === "Invoke") side ? (edge.isHandler = true) : this.#define(line, result);
      }
      return;
    }
    if (b.isExtra && version.isCold) return this.#goTo(b, b.succs[1]);
    const condition = this.#conditionOf(b);
    if (this.#isBroughtAlong(condition)) this.#split();
    const side = this.#sideOf(condition);
    if (side >= 0 && this.comparer && condition.op !== "Const") {
      const { constant } = this.#values;
      this.#recheck(RANGE, constant("w", `${side}`), new Value("Equal", "w", condition, constant(condition.kind, "0")));
    }
    if (side >= 0 && this.#split()) return this.#goTo(b, b.succs[side]);
    version.end = { line, cell: undefined, args: [condition], result: undefined };
    const other = b.rare < 0 ? undefined : b.succs[b.rare];
    const comesBack = other && other.weight <= 0 && other.succs.length;
    for (const side of [0, 1]) {
      const edge = this.#edge(version, side);
      if (!this.#isSurvey || !edge.isCold) this.#assume(condition, !side, comesBack ? edge : undefined);
    }
    if (passingSide(version) >= 0) this.#findImplied(version);
  }
  /** What passes for an object is not null, so that need only be asked of what does not. */
  #findImplied(second: Version) {
    let edge = second;
    for (; ; edge = edge.dominator!) {
      if (edge.preds.length !== 1 || edge.source?.loop || !edge.steps.every(isSet)) return;
      if (edge.dominator!.end) break;
    }
    const first = edge.dominator!;
    const rootOf = (v: Value): Value => (v.a ? rootOf(v.a) : v);
    if (passingSide(first) < 0 || rootOf(first.end!.args[0]) !== rootOf(second.end!.args[0])) return;
    // The result of arithmetic on what is no number is that value again, so its box only has its range behind the check.
    const hasBox = (v?: Value): boolean => !!v?.floats && (v.min > 0 || hasBox(v.a) || hasBox(v.b));
    if (hasBox(second.end!.args[0])) return;
    // Without what an earlier check has shown, since that may come to be asked later too.
    this.#enter(new Version(this.#versions[0]));
    this.#assume(second.end!.args[0], !passingSide(second));
    if (this.#sideOf(first.end!.args[0]) !== passingSide(first)) return;
    this.#enter(second);
    this.#isSurvey ? this.#split(edge) : this.#implied.push([first, second]);
  }
  #hoist(first: Version, second: Version) {
    const [recheck, rejoin] = [new Version(first), new Version(first)];
    const [before, after] = [passingSide(first), passingSide(second)];
    for (let v = second; v !== first; v = v.dominator!) (rejoin.steps.unshift(...v.steps), (v.isBypassed = true));
    rejoin.succs = [second.succs[1 - after]];
    Object.assign(recheck, { end: first.end, succs: first.succs.with(before, rejoin), isCold: true, isRare: true });
    recheck.weight = rejoin.succs[0].weight;
    [first.end, first.succs] = [second.end, [recheck, recheck].with(after, first.succs[before])];
    [second.end, second.succs] = [undefined, [second.succs[after]]];
    this.#versions.push(recheck, rejoin);
  }

  // Lines again

  /** The back end would compute what they set all the same, and use that on the ways that really need it. */
  #dropDeadSets() {
    const cells = new Map<Cell, { sets: Map<Version, Step>; liveAt: Set<Version> }>();
    for (const { steps } of this.#versions)
      for (const { cell, args } of steps)
        if (cell && cell.variable >= 0 && isConverted(args[0]))
          cells.getOrInsertComputed(cell, () => ({ sets: new Map(), liveAt: new Set() }));
    if (!cells.size) return;
    const [preds, needed] = [new Map<Version, Version[]>(), new Set<Step>()];
    for (const v of this.#versions) {
      for (const to of v.succs) preds.get(to)?.push(v) ?? preds.set(to, [v]);
      for (const step of v.steps) {
        const found = cells.get(step.cell!);
        if (found && isSet(step)) found.sets.set(v, step);
        else if (found) found.sets.has(v) ? needed.add(found.sets.get(v)!) : found.liveAt.add(v);
      }
    }
    this.#work = 0;
    for (const { sets, liveAt } of cells.values()) {
      for (const v of liveAt)
        for (const from of preds.get(v) ?? NONE) sets.has(from) ? needed.add(sets.get(from)!) : liveAt.add(from);
      this.#work += 8 * liveAt.size;
      if ((liveAt.clear(), this.#isTooLong)) return;
    }
    const isDead = (step: Step) => isSet(step) && cells.has(step.cell!) && !needed.has(step);
    if (this.comparer) this.#recheckSets(new Map(cells.keys().map(cell => [cell, this.#bareCell("i")])), isDead);
    for (const v of this.#versions) if (v.steps.some(isDead)) v.steps = v.steps.filter(step => !isDead(step));
  }
  /** A flag says whether the last Set of its cell was taken out. */
  #recheckSets(flags: Map<Cell, Cell>, isDead: (step: Step) => boolean) {
    const [no, yes] = ["0", "1"].map(text => this.#values.constant("i", text));
    for (const v of this.#versions)
      for (const step of this.#enter(v).steps.splice(0)) {
        const flag = (v.steps.push(step), flags.get(step.cell!));
        if (flag && isSet(step)) this.#step(undefined, flag, [isDead(step) ? yes : no]);
        else if (flag) this.#recheck(REWRITE, no, this.#getBare(flag, -Infinity, Infinity));
      }
  }
  #write() {
    const out: string[] = [];
    let [block, labels] = [this.#versions[0], 1];
    const isWritten = (step: Step) => !step.cell || step.cell.variable >= 0;
    const lineOf = (v: Value): number | string => {
      if (!v.a && v.op !== "Const") return v.op === "-" ? v.op : v.line;
      const lasts = (v.a && !v.writtenIn?.isBypassed) || v.line > start;
      if (v.writtenIn && (v.floats ? v.writtenIn === block : this.#dominates(v.writtenIn) && lasts)) return v.line;
      const operands = v.a && (v.b ? `${lineOf(v.a)} ${lineOf(v.b)}` : lineOf(v.a));
      const head = CHOICES[v.op] ? `Select ${out.push(`${CHOICES[v.op]} ${operands}`) - 1}` : v.op;
      const text = v.a ? `${head} ${operands}` : v.text;
      v.writtenIn = v.floats ? block : this.#current;
      return (v.line = out.push(text) - 1);
    };
    /** Past the blocks that only jump. */
    const labelOf = (v: Version, skips = true) => {
      const sign = v.isRare ? "-" : "";
      for (; skips && v.label < 0 && !v.end && !v.source?.loop && !v.steps.some(isWritten); v = v.succs[0]) {
        if (v.weight < 0) continue;
        if (v.weight || !v.succs[0].isCold || v.succs[0].visit === visit) break;
        v.succs[0].weight = 0;
      }
      if (v.label < 0) ((v.label = labels++), v.visit === passed && this.#versions.push(v));
      return sign + v.label;
    };
    const write = ({ line, cell, args, result }: Step, succs: Version[]) => {
      if (!line && !cell) return lineOf(result!);
      let operands = "";
      for (const a of args) operands += " " + lineOf(a);
      let text: string;
      if (cell) text = result ? `Get ${cell.kind} ${cell.variable}` : `Set${operands} ${cell.variable}`;
      else if (line!.op === "Invoke")
        text = `${line!.head} ${succs.length ? `${labelOf(succs[0], false)} ${labelOf(succs[1])}` : "0 0"}${operands}`;
      else if (line!.op === "Branch") text = `Branch${operands} ${labelOf(succs[0])} ${labelOf(succs[1])}`;
      else if (line!.op === "Switch")
        text = `Switch${operands}${line!.tail
          .split(" ")
          .map((value, n) => `${value} ${labelOf(succs[n])}`)
          .join(" ")}`;
      else if (line!.op === "Load" && line!.number > CARDS)
        // Each copy of a load with a heap of its own needs another, or the back end would reuse the first.
        text = line!.head + operands + line!.tail.replace(/\d+$/, `${CARDS + out.length}`);
      else text = (line!.head || line!.op) + operands + line!.tail;
      if (result) result.line = out.length;
      out.push(text);
    };
    const [visit, passed] = [++this.#clock, ++this.#clock];
    let start = 0;
    [block.label, block.weight] = [0, this.#blocks[0].weight];
    for (block of this.#versions) {
      if (block.visit === visit) continue;
      if (((block.visit = passed), block.label < 0)) continue;
      start = out.push(`Block ${block.label}`) - 1;
      if (!block.label) out.push(this.texts[1]);
      if (block.weight >= 0) out.push(`Mark ${block.weight}`);
      for (let v = block; ; v = v.succs[0]) {
        this.#enter(v).visit = visit;
        for (const step of v.steps) if (isWritten(step)) write(step, NONE);
        if (v.end) write(v.end, v.succs);
        else if (v.succs[0].preds.length === 1 && v.succs[0].label < 0 && !v.succs[0].source?.loop) continue;
        else out.push(`Jump ${labelOf(v.succs[0])}`);
        break;
      }
    }
    return out;
  }
}

/** "keepsLayouts" has the callees that change the tag or the shape of no object. "budget" is how many instructions may be copied to spare one check. */
export const optimize = (
  lines: string[],
  keepsLayouts: Set<number>,
  budget: number,
  comparer?: string,
  hints?: Hints,
): string[] =>
  new Optimizer(lines, keepsLayouts, budget, comparer, hints).run() ?? optimize(lines, keepsLayouts, budget, comparer);
