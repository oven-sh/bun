// Takes the repeated checks, loads and conversions out of the lines of a function that has fast paths.
//
// Each slow path comes back to its fast one, and there all that the checks have shown is lost. So this runs through the function twice.
// The first run leaves the cold ways out, and notes which blocks lie between a fact and its use. The second gives the cold ways their
// own copies of those. It only uses what holds on every way to a copy, so the first run cannot make it wrong.

import { blocksOf, type Block, type Cell, type Line } from "./graph";
import { backward, forward, Value, Values, type Range } from "./values";

/** Heaps of loads and stores: the tag and the shape of an object, whatever is surely neither, and what is never loaded. */
export const [LAYOUTS, CONTENTS, CARDS] = [1, 2, 3];
/** In instructions: what is copied to take one way straight to where a later test sends it. */
const MAX_THREADED = 8;
/** Each may become two, at every test of a long chain. */
const MAX_THREADED_WAYS = 12;
const MAX_COMPARED_WAYS = 6;
const MAX_SEARCH = 16;
/** With BUN_STATIC_RECHECK=1, the program still does each load, operation and test that is taken out, and ends if that gives something else. */
export const RECHECK = !!process.env.BUN_STATIC_RECHECK;
const [LOAD, REWRITE, RANGE] = ["0", "1", "2"];

/** It holds wherever its block dominates, until a later one replaces it. */
export class Known {
  value?: Value = undefined;
  min = 0;
  max = Infinity;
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
  isCold: boolean;
  isRare = false;
  isHandler = false;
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
    this.isCold = preds[0]?.isCold ?? false;
  }
}
const NONE: never[] = [];
const earlier = (a?: Version, b?: Version) => (!a || (b && b.depth < a.depth) ? b : a);
const isSet = (step: Step) => !!step.cell && !step.result;
/** The successor that a check goes on to, if the other one is cold. */
const passingSide = ({ end, succs }: Version) =>
  end?.line!.op === "Branch" && succs[0].isCold !== succs[1].isCold ? +succs[0].isCold : -1;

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
  /** Pairs of checks of which the second implies the first. */
  #implied: [Version, Version][] = [];

  constructor(
    private texts: string[],
    private keepsLayouts: Set<number>,
    private budget: number,
    /** For RECHECK, the start of a call. */
    private comparer?: string,
  ) {
    this.#blocks = blocksOf(texts, this.#values.constant);
  }
  run() {
    for (this.#isSurvey of [true, false]) {
      const root = (this.#current = new Version(undefined, []));
      [this.#versions, this.#path, this.#blocks[0].arrivals] = [[root], [root], [root]];
      for (const b of this.#blocks) this.#visit(b);
    }
    for (const [first, second] of this.#implied.reverse()) this.#hoist(first, second);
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
    const args = values.map(v => (v.kind === "i" ? v : new Value(v.kind === "w" ? "ZExt32" : "BitwiseCast", "i", v)));
    const call = { op: "Invoke", head: this.comparer } as Line;
    this.#step(call, undefined, [...args, this.#values.constant("i", what)]);
  }
  #read(cell: Cell) {
    const known = this.#find(cell);
    if (known?.value) return ((this.#since = earlier(this.#since, known.since)), known.value);
    const value = (this.#note(cell).value = new Value("Get", cell.kind));
    if (known?.min) value.min = known.min;
    if (!this.#isSurvey && cell.variable < 0) cell.variable = this.#nextVariable++;
    return this.#step(undefined, cell, NONE, value);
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
    const between = [this.#current];
    const visit = (since.visit = ++this.#clock);
    let size = 0;
    for (const { source, preds } of between) {
      size += !source || source.isSplit ? 0.1 : source.size;
      if (size > this.budget || source?.loop) return false;
      for (const from of preds) if (from.visit !== visit) ((from.visit = visit), between.push(from));
    }
    if (!onlyAsks) for (const { source } of between) if (source) source.isSplit = true;
    return true;
  }

  // Blocks

  #visit(b: Block) {
    let ways = b.arrivals;
    b.arrivals = [];
    if (b.loop) b.loop.head = undefined;
    else if (ways.length > 1 && ways.length <= MAX_THREADED_WAYS) ways = ways.filter(way => !this.#thread(way, b));
    if (!ways.length && b.loop?.hasOneEntry !== false) return;
    const cold = b.isSplit && !b.loop && ways.length > 1 ? ways.filter(way => way.isCold) : NONE;
    if (cold.length && cold.length < ways.length) {
      this.#copy(b, cold);
      ways = ways.filter(way => !way.isCold);
    }
    this.#copy(b, ways);
  }
  #copy(b: Block, ways: Version[]) {
    if (ways.length === 1 && !b.loop) this.#begin(new Version(ways[0], ways));
    else this.#merge(b, ways);
    for (const way of ways) way.succs = [this.#current];
    this.#evaluate(b);
    this.#finish(b);
  }
  #merge({ loop, order }: Block, ways: Version[]) {
    const knowsNothing = loop?.hasOneEntry === false;
    let dominator = knowsNothing ? this.#versions[0] : ways[0];
    const visit = ++this.#clock;
    const cells: Cell[] = [];
    const leave = (v: Version) => {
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
    for (const way of cells.length && ways.length <= MAX_COMPARED_WAYS ? ways : NONE) {
      this.#enter(way);
      cells.forEach((cell, n) => {
        const [known, all] = [this.#find(cell), merged[n]];
        const [value, min] = [known?.value, (known?.value ?? known)?.min ?? 0];
        all.value = way === ways[0] || all.value === value ? value : undefined;
        all.min = way === ways[0] ? min : Math.min(all.min, min);
        // The earlier Set is then dead, and the likely way need not compute the value.
        if (value?.floats && way.isRare && !way.isHandler) this.#step(undefined, cell, [value]);
      });
    }
    this.#begin(version).changed = cells;
    cells.forEach((cell, n) => (cell.known = merged[n]));
    version.isCold = !knowsNothing && ways.every(way => way.isCold);
    if (loop || ways.some(way => way.memory !== version.memory)) version.memory = ++this.#clock;
    if (loop || ways.some(way => way.layouts !== version.layouts)) version.layouts = ++this.#clock;
    if (!loop) return;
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
        if (known?.memory === memory && this.#split(known.block, true)) {
          if (this.comparer) {
            // The back end goes by the heaps too, and would take this out for the same reason.
            const again = { ...line, tail: line.tail.replace(/\d+$/, "0") } as Line;
            this.#recheck(LOAD, known.value!, this.#step(again, undefined, [base], new Value(op, line.kind)));
          }
          return ((this.#since = earlier(this.#since, known.block)), known.value);
        }
        const loaded = this.#note(place);
        [loaded.memory, this.#since] = [memory, undefined];
        return this.#step(line, undefined, [base], (loaded.value = new Value(op, line.kind)));
      }
      case "Store":
      case "Invoke":
        if (op !== "Store" || line.number !== CARDS) version.memory = ++this.#clock;
        if (op === "Store" ? line.number !== CONTENTS && line.number !== CARDS : !this.keepsLayouts.has(line.number))
          version.layouts = this.#clock;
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
    const value = this.#values.make(op, a, b);
    if (this.comparer && (value.op !== op || value.a !== a))
      this.#recheck(REWRITE, value, new Value(op, value.kind, a, b));
    if (spared !== this.#values.spared) this.#split();
    // Until it is written out, its line is the block that has last made it.
    if (value.a === a || spared !== this.#values.spared) value.line = line.block.order;
    return value.a && !value.floats ? this.#step(undefined, undefined, NONE, value) : value;
  }
  #forward(store: Line) {
    const [value, base] = store.args.map(a => this.#operand(store, a));
    const stored = this.#note(base.user("Load " + value.kind, "", undefined, store.tail.replace(/\d+$/, "0")));
    [stored.value, stored.memory] = [value, this.#current.memory];
  }
  #goTo(from: Block, to: Block) {
    const way = this.#current;
    if (to.order <= from.order) way.succs = [to.loop!.head!];
    else if (!this.#isSurvey || !way.isCold) to.arrivals.push(way);
  }
  #edge(from: Version, side: number) {
    const [b, edge] = [from.source!, this.#begin(new Version(from))];
    edge.isRare = b.rare === side;
    edge.isCold ||= edge.isRare && b.succs[side].weight <= 0;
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
    for (let v = second; v !== first; v = v.dominator!) rejoin.steps.unshift(...v.steps);
    rejoin.succs = [second.succs[1 - after]];
    Object.assign(recheck, { end: first.end, succs: first.succs.with(before, rejoin), isCold: true, isRare: true });
    recheck.weight = rejoin.succs[0].weight;
    [first.end, first.succs] = [second.end, [recheck, recheck].with(after, first.succs[before])];
    [second.end, second.succs] = [undefined, [second.succs[after]]];
    this.#versions.push(recheck, rejoin);
  }

  // Lines again

  #write() {
    const out: string[] = [];
    let [block, labels] = [this.#versions[0], 1];
    const isWritten = (step: Step) => !step.cell || step.cell.variable >= 0;
    const lineOf = (v: Value): number | string => {
      if (!v.a && v.op !== "Const") return v.op === "-" ? v.op : v.line;
      if (v.writtenIn && (v.floats ? v.writtenIn === block : this.#dominates(v.writtenIn) && (v.a || v.line > start)))
        return v.line;
      const text = !v.a ? v.text : v.b ? `${v.op} ${lineOf(v.a)} ${lineOf(v.b)}` : `${v.op} ${lineOf(v.a)}`;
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
export const optimize = (lines: string[], keepsLayouts: Set<number>, budget: number, comparer?: string) =>
  new Optimizer(lines, keepsLayouts, budget, comparer).run();
