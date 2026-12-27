// Takes what does not change out of innermost loops, once calls have been inlined.
//
// Almost every loop has rare paths that may change anything: a conversion, an array that grows, an element that is missing.
// So the usual paths are copied into a loop of their own, the track, and what is the same in each of its rounds is computed
// in front of it, in the ramp. That includes the tests that decide between a usual path and a rare one.
//
//     ramp -> track -> track ...       A rare path, or a test of the ramp that fails, leads to the original code.
//       ^  \    |                      That ends the round and comes back to the ramp, unless that happens too often.
//       |   v   v
//       original

import { REACH } from "./image";
import type { Instance } from "./infer";
import type { Line } from "./linearize";
import { VOLATILE } from "./lir";
import { RUNTIME } from "./runtime";
import type { Instr } from "./ssa";
import { constantOf } from "./types";
import { WORD_OPERATION } from "./words";

const MAX_LINES = 4000;
/** With more, the back end keeps them in memory. */
const MAX_PHIS = 16;
const LEAST_SAVING = 0.15;
/** The rounds on the track that make up for one that leaves it. */
const PENALTY = 4n;

interface Block {
  id: number;
  /** Without the one that starts it. */
  lines: Line[];
  preds: Block[];
  succs: Block[];
  /** The successors that are not rare. */
  usual: Block[];
}

const isLine = (word: Line[number]): word is Line => typeof word === "object";
const isLoad = (line: Line) => (line[0] as string).startsWith("Load");
const isStore = (line: Line) => (line[0] as string).startsWith("Store");
const isFree = (line: Line) => /^(Const|ZExt32|Trunc|Get|Block)$/.test(line[0] as string);
const PURE = new Set(
  `Const Slot Add Sub Mul MulHigh Div UDiv Mod UMod Neg Abs Sqrt Floor Ceil FTrunc Clz BitAnd BitOr BitXor Shl SShr ZShr
  Trunc SExt8 SExt16 SExt32 ZExt32 IToD DToI FloatToDouble DoubleToFloat BitwiseCast Select
  Equal NotEqual LessThan LessEqual GreaterThan GreaterEqual Below BelowEqual Above AboveEqual`.split(/\s+/),
);
const UNDERSTOOD = /^(Load((8|16)[SZ])?|Store(8|16)?|Get|Set|Frame|Jump|Branch|Switch)$/;
const changesAnything = ([op, , effects]: Line) =>
  op === "CCall"
    ? effects !== "reads" && effects !== "none"
    : !PURE.has(op as string) && !UNDERSTOOD.test(op as string) && !WORD_OPERATION.test(op as string);
const calleeOf = (line: Line) =>
  line[0] === "CCall" ? line[3] : line[0] === "Invoke" && !line[2] ? line[6] : undefined;
const COMPARISON = /^(Equal|NotEqual|Less|Greater|Below|Above)/;
const KINDS: Record<string, string> = {
  Slot: "i",
  Frame: "i",
  SExt32: "i",
  ZExt32: "i",
  DToI: "i",
  Trunc: "w",
  IToD: "d",
  FloatToDouble: "d",
  DoubleToFloat: "f",
};
function kindOf(line: Line): string {
  const op = line[0] as string;
  if (typeof line[1] === "string") return line[1][0];
  if (WORD_OPERATION.test(op)) return op.startsWith("Narrow") ? "w" : "i";
  if (isLoad(line) || COMPARISON.test(op)) return "w";
  if (op === "BitwiseCast") return kindOf(line[1] as Line) === "d" ? "i" : "d";
  return KINDS[op] ?? kindOf(line[op === "Select" ? 2 : 1] as Line);
}
/** The last line of a block, with other targets. A rare one is negative. */
function redirected(line: Line, to: (target: number) => number): Line {
  if (!/^(Jump|Branch|Switch)$/.test(line[0] as string)) return line;
  return line.map((word, at) =>
    typeof word === "number"
      ? to(word)
      : typeof word === "string" && at
        ? word.replace(/(\S+) (\S+)/g, (_, label, target) => label + " " + to(+target))
        : word,
  );
}

const integerIn = (line: Line) =>
  line[0] === "Const" && line[1] !== "d" && line[1] !== "f" && typeof line[2] === "bigint" ? line[2] : undefined;
const operandOf = (op: string, line?: Line) => (line?.[0] === op ? (line[1] as Line) : undefined);
const BOX = 2n ** BigInt(RUNTIME.ADDRESS_BITS);
const isBoxed = (line: Line) => operandOf("Add", line)?.[0] === "BitwiseCast" && integerIn(line[2] as Line) === BOX;
/** What a line comes to where no rare path joins: a number is boxed, tested and unboxed, or converted and converted back. */
function simplified(line: Line): Line {
  const [op, a, b] = line as [string, Line, Line];
  switch (op) {
    case "BitwiseCast":
      return operandOf(op, a) ?? line;
    case "Trunc":
      return operandOf("SExt32", a) ?? operandOf("ZExt32", a) ?? line;
    case "Sub":
      return isBoxed(a) && integerIn(b) === BOX ? (a[1] as Line) : line;
    case "IToD":
      return a[0] === "SExt32" ? [op, a[1]] : line;
    case "DToI":
      if (operandOf("IToD", a)?.[0] === "ZExt32") return a[1] as Line;
      return a[0] === "IToD" && kindOf(a[1] as Line) === "w" ? ["SExt32", a[1]] : line;
    case "Equal":
    case "NotEqual":
    case "Below": {
      const y = integerIn(b);
      const x = isBoxed(a) && y! >= 0 && y! < BOX + BigInt(op === "Below") ? BOX : integerIn(a);
      if (x === undefined || y === undefined || x < 0 || y < 0) return line;
      return ["Const", "w", BigInt(op === "Below" ? x < y : (x === y) === (op === "Equal"))];
    }
  }
  return line;
}

/** Such a block counts as rare, but is the rule in most languages. */
const readsWideText = (b: Block) => b.lines.some(line => operandOf("Load16Z", line)?.[0] === "Add");

class Graph {
  blocks = new Map<number, Block>();
  homes = new Map<Line, Block>();
  /** The lines that other blocks use. */
  shared = new Set<Line>();
  /** Loads from the table of the runtime's functions, which the back end makes part of the call. */
  callees = new Set<unknown>();
  /** The variable for each shared line that has a copy. */
  homeless = new Map<Line, number>();
  nextBlock = 1;
  nextVariable = 0;
  /** By variable, the blocks that assign it and those that read it before they do. */
  #sets = new Map<unknown, Set<Block>>();
  #gets = new Map<unknown, Set<Block>>();

  constructor(lines: Line[]) {
    let block = this.#add(0);
    for (const line of lines)
      if (line[0] === "Block") block = this.#add(line[1] as number);
      else if (line.length) block.lines.push(line);
    for (const b of this.blocks.values())
      redirected(b.lines.at(-1)!, target => {
        const next = this.blocks.get(Math.abs(target))!;
        next.preds.push(b);
        b.succs.push(next);
        if ((target > 0 || readsWideText(next)) && !b.usual.includes(next)) b.usual.push(next);
        return target;
      });
  }
  #add(id: number) {
    this.nextBlock = Math.max(this.nextBlock, id + 1);
    return this.blocks.getOrInsert(id, { id, lines: [], preds: [], succs: [], usual: [] });
  }
  findUses() {
    for (const b of this.blocks.values()) for (const line of b.lines) this.homes.set(line, b);
    for (const [line, b] of this.homes) {
      for (const word of line) if (isLine(word) && this.homes.get(word) !== b) this.shared.add(word);
      this.callees.add(calleeOf(line));
      if (line[0] !== "Get" && line[0] !== "Set") continue;
      this.nextVariable = Math.max(this.nextVariable, (line[2] as number) + 1);
      if (!this.#sets.get(line[2])?.has(b))
        (line[0] === "Set" ? this.#sets : this.#gets).getOrInsertComputed(line[2], () => new Set()).add(b);
    }
  }
  /** Of an edge. One that ends in a throw has not always been marked. */
  isRare(from: Block, target: number) {
    let last = from.usual.find(to => to.id === Math.abs(target))?.lines.at(-1);
    for (let steps = 0; steps < 8 && last?.[0] === "Jump"; steps++)
      last = this.blocks.get(last[1] as number)!.lines.at(-1);
    return !last || last[0] === "Oops";
  }
  /** The blocks at whose start a variable is live. */
  needing(variable: unknown) {
    const [live, sets] = [new Set(this.#gets.get(variable)), this.#sets.get(variable)!];
    for (const b of live) for (const from of b.preds) if (!sets.has(from)) live.add(from);
    return live;
  }

  /** For each loop that has usual rounds without a call or another loop, their blocks, each after those that lead to it. */
  rounds(): Block[][] {
    const entry = this.blocks.get(0)!;
    const [postorder, latches] = [new Map([[entry, -1]]), new Map<Block, Block[]>()];
    let finished = 0;
    for (const path = [{ block: entry, next: 0 }]; path.length;) {
      const top = path.at(-1)!;
      const to = top.block.usual[top.next++];
      if (!to) postorder.set(path.pop()!.block, finished++);
      else if (postorder.get(to) === -1) latches.getOrInsert(to, []).push(top.block);
      else if (!postorder.has(to)) (postorder.set(to, -1), path.push({ block: to, next: 0 }));
    }
    return [...latches].flatMap(([head, ends]) => {
      const leadingToEnds = (passes: (b: Block) => boolean) => {
        const found = new Set(ends.filter(passes));
        for (const b of found)
          for (const from of b === head ? [] : b.preds)
            if (postorder.has(from) && from.usual.includes(b) && passes(from)) found.add(from);
        return found;
      };
      const plain = leadingToEnds(b => (b === head || !latches.has(b)) && !b.lines.some(changesAnything));
      if (!plain.has(head)) return [];
      const whole = leadingToEnds(() => true);
      if (whole.has(entry)) return [];
      const round = new Set([head]);
      for (const b of round) for (const to of b.usual) if (plain.has(to)) round.add(to);
      this.loops.set(head, whole);
      return [[...round].sort((a, b) => postorder.get(b)! - postorder.get(a)!)];
    });
  }
  /** By the head of a loop, the blocks of all its usual rounds. */
  loops = new Map<Block, Set<Block>>();

  /** For each block that ends a round of some original code, the new targets that replace heads. */
  #backEdges = new Map<Block, Map<number, number>>();
  redirectBackEdges(head: Block, to: number) {
    const outside = new Set([this.blocks.get(0)!]);
    for (const b of outside) for (const next of b.succs) if (next !== head) outside.add(next);
    for (const from of head.preds)
      if (!outside.has(from)) this.#backEdges.getOrInsert(from, new Map()).set(head.id, to).set(-head.id, -to);
  }
  /** With the lines that have been put in front of some blocks. */
  print(inFront: Map<Block, Line[]>) {
    const out: Line[] = [];
    const add = (line: Line) => (out.push(line), line);
    const within = (b: Block | undefined, word: Line[number]): Line[number] => {
      if (!isLine(word) || !this.homeless.has(word) || this.homes.get(word) === b) return word;
      if (word[0] === "Const") return add([...word]);
      if (this.callees.has(word)) return add(word.with(2, add([...(word[2] as Line)])));
      return add(["Get", kindOf(word), this.homeless.get(word)!]);
    };
    const copy = (lines: Line[], b?: Block) => {
      for (const line of lines) {
        for (let at = 1; at < line.length; at++) line[at] = within(b, line[at]);
        add(line);
        if (this.homeless.has(line)) add(["Set", line, this.homeless.get(line)!]);
      }
    };
    for (const b of this.blocks.values()) {
      if (b.id) add(["Block", b.id]);
      copy(inFront.get(b) ?? []);
      copy(b.lines, b);
      const targets = this.#backEdges.get(b);
      if (targets) add(redirected(out.pop()!, target => targets.get(target) ?? target));
    }
    return out;
  }
}

/** What holds at a point of the track. */
interface State {
  variables: Map<unknown, Line>;
  /** The part of all rounds that gets here, as a guess. */
  share: number;
  /** Nothing has happened in this round, so the original code can start it again. That needs no values from the track. */
  canRestart: boolean;
}

class Track {
  #ramp: Line[] = [];
  /** Lines of the ramp that say nothing about its cost: they rarely run, or all its tests of addresses share them. */
  #uncounted = new Set<Line>();
  #track: Line[] = [];
  #head: Block;
  /** The new number of the original head. The ramp takes its old one. */
  #original: number;
  /** Where a round of the track ends. */
  #latch: number;
  #ids: Map<Block, number>;
  #states = new Map<Block, State>();
  #copies = new Map<Line, Line>();
  /** The lines of the track. All others are the same in each round. */
  #varying = new Set<unknown>();
  #known = new Map<string, Line>();
  #numbers = new Map<Line, number>();
  #readable = new Set<Line>();
  /** Until the first branch that is left in the track, the ramp only does what the original code would. */
  #isCertain = true;
  #lines: Line[];
  #heaps: Set<unknown>;
  #assigned: Set<unknown>;
  /** The variables that a round assigns for the next one, or for what follows the loop. */
  #carried = new Set<unknown>();
  /** Blocks that no round may get to, by a condition that does not change. What they test may well be false. */
  #optional = new Set<Block>();
  #homeless = new Map<Line, number>();
  /** Estimates for one round, in instructions. */
  #saved = 0;
  #left = 0;
  /** The part of all rounds that leaves the track by a usual path and comes back. */
  #detours = 0;
  /** The usual edges that leave the loop. */
  #ends = 0;
  /** Its limit is read from a list, as for a sparse row or the neighbors of a node. Many of those are short too. */
  #isRagged = false;

  constructor(
    private graph: Graph,
    private round: Block[],
    private imageEnd: number,
  ) {
    this.#head = round[0];
    this.#original = graph.nextBlock++;
    this.#latch = graph.nextBlock++;
    this.#ids = new Map(round.map(b => [b, graph.nextBlock++]));
    this.#lines = round.flatMap(b => b.lines);
    this.#heaps = new Set(this.#lines.filter(isStore).map(line => line.at(-1)));
    this.#assigned = new Set(this.#lines.filter(line => line[0] === "Set").map(line => line[2]));
  }

  /** The lines that go in front of those of the head, if they are worth it. */
  build(isForced: boolean): Line[] | undefined {
    if (this.#lines.length > MAX_LINES) return;
    const phis = this.round.map(() => 0);
    for (const variable of this.#assigned) {
      const live = this.graph.needing(variable);
      if (live.has(this.#head)) this.#carried.add(variable);
      if (live.size) this.round.forEach((b, n) => (phis[n] += +live.has(b)));
    }
    if (!isForced && (phis.filter(count => count > MAX_PHIS).length > 5 || !this.#counts())) return;
    this.#states.set(this.#head, { variables: new Map(), share: 1, canRestart: true });
    for (const b of this.round) if (this.#states.has(b)) this.#copyBlock(b, this.#states.get(b)!);
    const usual = this.#ramp.filter(line => !this.#uncounted.has(line));
    const saved = this.#saved - this.#detours * usual.length;
    // A loop with several ends is a search, which may be over after a round or two.
    const start = this.#ends > 1 || this.#isRagged ? usual.filter(line => !isFree(line)).length : 0;
    if (!isForced && saved < Math.max(8, 0.6 * start, LEAST_SAVING * (this.#saved + this.#left))) return;
    for (const [line, variable] of this.#homeless) this.graph.homeless.set(line, variable);
    return this.#assemble();
  }
  #assemble(): Line[] {
    const { graph } = this;
    const [choice, ramp, again] = [graph.nextBlock++, graph.nextBlock++, graph.nextBlock++];
    const [credit, first, lines] = [graph.nextVariable++, this.#ids.get(this.#head)!, [] as Line[]];
    const add = (...line: Line) => (lines.push(line), line);
    const addCredit = (n: bigint) => add("Set", add("Add", add("Get", "i", credit), add("Const", "i", n)), credit);
    graph.redirectBackEdges(this.#head, again);
    add("Set", add("Const", "i", 2n * PENALTY), credit);
    lines.push(["Jump", choice], ["Block", choice]);
    // Not a rare edge, or the back end would keep little of the original code in registers.
    add("Branch", add("LessThan", add("Get", "i", credit), add("Const", "i", 0n)), this.#original, ramp);
    lines.push(["Block", ramp], ...this.#ramp, ["Jump", first], ...this.#track, ["Block", this.#latch]);
    addCredit(1n);
    lines.push(["Jump", first], ["Block", again]);
    addCredit(-PENALTY);
    return [...lines, ["Jump", choice], ["Block", this.#original]];
  }

  /** Whether it is steered by a variable that is computed from itself. A loop that only follows links mostly ends after one or two. */
  #counts() {
    const sets = Map.groupBy(
      this.#lines.filter(line => line[0] === "Set"),
      line => line[2] as unknown,
    );
    const variablesBehind = (lines: Line[], passesLoads: boolean) => {
      const sources = new Set(lines);
      for (const line of sources)
        if (passesLoads || !(isLoad(line) || line[0] === "CCall"))
          for (const source of line[0] === "Get" ? (sets.get(line[2]) ?? []) : line.filter(isLine)) sources.add(source);
      return new Set<unknown>([...sources].filter(line => line[0] === "Get").map(line => line[2]));
    };
    const choices = this.round.filter(b => b.usual.length > 1).map(b => b.lines.at(-1)!);
    return variablesBehind(choices, true)
      .intersection(this.#carried)
      .values()
      .some(variable => variablesBehind(sets.get(variable)!, false).has(variable));
  }

  // The ramp

  #hoist(...line: Line) {
    const numberOf = (word: Line[number]) =>
      isLine(word) ? this.#numbers.getOrInsert(word, this.#numbers.size) : word;
    return this.#known.getOrInsertComputed(line.map(numberOf).join(), () => (this.#ramp.push(line), line));
  }
  #require(condition: Line, holds = true) {
    const targets = [this.graph.nextBlock++, -this.#original];
    this.#ramp.push(["Branch", condition, ...(holds ? targets : targets.toReversed())], ["Block", targets[0]]);
  }
  /**
   * The loop may never get to a load, and then its address may be anything. What is read from there does no harm,
   * since it is only used where the load was, but the read must not fault.
   */
  #canRead(base: Line, offset: number, b: Block) {
    const fixed = Number(integerIn(base)) + offset;
    if (base[0] === "Slot" || (fixed >= RUNTIME.STATE && fixed < RUNTIME["&state.pages"])) return true;
    if (fixed >= RUNTIME.IMAGE && fixed + 8 <= this.imageEnd) return true;
    const isNear = offset >= 0 && offset < REACH;
    if (isNear && this.#readable.has(base)) return true;
    if (this.#optional.has(b)) return false;
    if (isNear) this.#readable.add(base);
    if (this.#isCertain) return true;
    const whole = (isNear && operandOf("ZExt32", base)) || base;
    const kind = kindOf(whole);
    const constant = (n: number) => this.#hoist("Const", kind, BigInt.asIntN(kind === "w" ? 32 : 64, BigInt(n)));
    const start = isNear ? 0 : offset;
    const isWithin = (from: number, size: Line, add: (...line: Line) => Line) =>
      add("Below", add("Sub", whole, constant(from - start)), size);
    // It only ever rises.
    const heapEnd = this.#hoist("Load", kind, this.#hoist("Const", "i", BigInt(RUNTIME["&state.heap_end"])), 0, 0);
    const heapSize = this.#hoist("Sub", heapEnd, constant(RUNTIME.STACK_BOTTOM + REACH + 8));
    const inHeap = isWithin(RUNTIME.STACK_BOTTOM, heapSize, (...line) => this.#hoist(...line));
    const aside: Line[] = [];
    const add = (...line: Line) => (aside.push(line), line);
    let elsewhere = isWithin(RUNTIME.IMAGE, constant(this.imageEnd - RUNTIME.IMAGE - REACH - 8), add);
    const forImage = aside.length;
    const shapesEnd = add("Load", kind, add("Const", "i", RUNTIME["&state.shapes_end"]), 0, 0);
    const shapesSize = add("Sub", shapesEnd, constant(RUNTIME.SHAPES + REACH + 8));
    elsewhere = add("BitOr", elsewhere, isWithin(RUNTIME.SHAPES, shapesSize, add));
    if (kind === "i") {
      const size = add("Load", "i", add("Const", "i", RUNTIME["&state.upper_size"]), 0, 0);
      const isUpper = add("Below", add("Sub", whole, add("Const", "i", 2 ** 32 - REACH - 8 - start)), size);
      elsewhere = add("BitOr", elsewhere, isUpper);
    }
    for (const line of [heapEnd, heapSize, ...aside.slice(forImage)]) this.#uncounted.add(line);
    const [other, next] = [this.graph.nextBlock++, this.graph.nextBlock++];
    this.#ramp.push(["Branch", inHeap, next, -other], ["Block", other], ...aside);
    this.#ramp.push(["Branch", elsewhere, next, -this.#original], ["Block", next]);
    return true;
  }
  /** Whether the line can be in the ramp, which then tests what it needs. */
  #prepare(line: Line, b: Block) {
    if (line[0] === "Const") return true;
    if (line.some(word => this.#varying.has(word)) || !(isLoad(line) || PURE.has(line[0] as string))) return false;
    if (isLoad(line)) {
      // Heap 0 overlaps all others.
      const [base, offset, heap] = line.slice(-3);
      if (heap === VOLATILE || this.#heaps.has(0) || (heap ? this.#heaps.has(heap) : this.#heaps.size)) return false;
      return this.#canRead(base as Line, offset as number, b);
    }
    return !/^U?(Div|Mod)$/.test(line[0] as string) || kindOf(line) === "d" || this.#canDivide(line, b);
  }
  #canDivide(line: Line, b: Block) {
    if (this.#optional.has(b)) return false;
    this.#require(this.#hoist("GreaterThan", line[2], this.#hoist("Const", kindOf(line), 0n)));
    return true;
  }

  // The track

  #append(line: Line) {
    return (this.#track.push(line), this.#varying.add(line), line);
  }
  #withCopies(line: Line) {
    return line.map(word => (isLine(word) && this.#copies.get(word)) || word);
  }
  #copyLine(given: Line, b: Block, state: State): Line {
    const plain = this.#withCopies(given);
    if (plain[0] === "Get") {
      if (!this.#assigned.has(plain[2])) return this.#hoist(...plain);
      return state.variables.getOrInsertComputed(plain[2], () => this.#append(plain));
    }
    if (plain[0] === "Set") {
      state.variables.set(plain[2], plain[1] as Line);
      state.canRestart &&= !this.#carried.has(plain[2]);
      return this.#append(plain);
    }
    if (this.graph.callees.has(given)) return this.#append(plain);
    const { homes, shared } = this.graph;
    // Such a line has no variable, so it would be missing behind the track of its own block.
    const isLocal = (word: Line[number]) => isLine(word) && homes.has(word) && !shared.has(word);
    const simple = simplified(plain);
    const line = isLocal(simple) || simple.some(isLocal) ? plain : simple;
    const cost = isFree(plain) ? 0 : state.share;
    const exists = this.#varying.has(line) || this.#numbers.has(line) || homes.has(line);
    if (exists || this.#prepare(line, b)) {
      this.#saved += cost;
      return exists ? line : this.#hoist(...line);
    }
    this.#left += cost;
    state.canRestart &&= !isStore(line);
    return this.#append(line);
  }
  #copyBlock(b: Block, state: State) {
    this.#track.push(["Block", this.#ids.get(b)!]);
    for (const line of b.lines.slice(0, -1)) {
      const copy = this.#copyLine(line, b, state);
      this.#copies.set(line, copy);
      this.#numbers.getOrInsert(copy, this.#numbers.size);
      if (!this.graph.shared.has(line)) continue;
      this.#homeless.set(line, this.graph.nextVariable);
      this.#track.push(["Set", copy, this.graph.nextVariable++]);
    }
    const last = this.#decide(this.#withCopies(b.lines.at(-1)!), b, state);
    const next = new Map<Block, number>();
    const whole = this.graph.loops.get(this.#head)!;
    this.#track.push(
      redirected(last, target => {
        const to = this.graph.blocks.get(Math.abs(target))!;
        if (this.graph.isRare(b, target) || (target < 0 && !this.#ids.has(to)))
          return state.canRestart ? -this.#original : -to.id;
        if (whole.has(to)) next.set(to, target < 0 ? 0.01 : 1);
        else this.#ends++;
        return Math.sign(target) * (to === this.#head ? this.#latch : (this.#ids.get(to) ?? to.id));
      }),
    );
    const total = next.values().reduce((a, b) => a + b, 0);
    for (const [to, weight] of next) this.#flow(to, state, (state.share * weight) / total);
  }
  /** Turns a branch that goes the same way in each round into a jump. */
  #decide(last: Line, b: Block, state: State): Line {
    if (last[0] === "Jump") return last;
    const [op, subject, yes, no] = last as [string, Line, number, number];
    if (op === "Branch" && !this.#varying.has(subject)) {
      const known = integerIn(subject);
      if (known !== undefined) return ["Jump", known ? yes : no];
      const stays = (target: number) => b.usual.some(to => to.id === Math.abs(target) && this.#ids.has(to));
      if (
        stays(yes) !== stays(no) &&
        (stays(yes) ? yes : no) > 0 &&
        !this.#optional.has(b) &&
        !this.#isDetour(b, stays(yes) ? no : yes)
      ) {
        this.#saved += state.share;
        this.#require(subject, stays(yes));
        return ["Jump", stays(yes) ? yes : no];
      }
    }
    this.#left += state.share;
    if (this.#isCertain) this.#isRagged = this.#ramp.some(line => isLoad(line) && (line.at(-3) as Line)[0] === "Add");
    this.#isCertain = false;
    if (!this.#varying.has(subject)) {
      // Some blocks depend on a choice that is the same in each round.
      const reached = b.usual
        .filter(to => this.#ids.has(to))
        .map(first => {
          const found = new Set([first]);
          for (const from of found)
            for (const to of from !== this.#head && this.#ids.has(from) ? from.usual : []) found.add(to);
          return found;
        });
      for (const some of reached)
        for (const to of some) if (!reached.every(others => others.has(to))) this.#optional.add(to);
    }
    return last;
  }
  #isDetour(from: Block, target: number) {
    return !this.graph.isRare(from, target) && this.graph.loops.get(this.#head)!.has(this.graph.blocks.get(target)!);
  }
  #flow(to: Block, { variables, canRestart }: State, share: number) {
    if (!this.#ids.has(to)) this.#detours += share;
    if (!this.#ids.has(to) || to === this.#head) return;
    const state = this.#states.get(to);
    if (!state) return void this.#states.set(to, { variables: new Map(variables), share, canRestart });
    for (const [variable, value] of state.variables)
      if (variables.get(variable) !== value) state.variables.delete(variable);
    state.share += share;
    state.canRestart &&= canRestart;
  }
}

export function hoistable(instances: Instance[]) {
  // The loops of the prelude have been tuned by hand, but a callback may be inlined into one.
  const callsBack = (i: Instr) => i.op === "call" && i.arms.length === 1 && i.arms[0].target?.fn.prelude === false;
  // The rare paths of such an access are the rule for some objects.
  const isDynamicElement = ({ op, args }: Instr) =>
    (op === "get" || op === "set") && args[0].type.cls.some(c => c.dynamic) && !constantOf(args[1].type);
  const unsure = new Set(instances.filter(f => f.instrs().some(isDynamicElement)).map(f => f.fn));
  return instances.filter(f => !unsure.has(f.fn) && (!f.fn.prelude || f.instrs().some(callsBack)));
}

/** The image can be read up to `imageEnd`. */
export function hoist(lines: Line[], imageEnd: number): Line[] {
  const graph = new Graph(lines);
  const rounds = graph.rounds();
  if (!rounds.length) return lines;
  graph.findUses();
  const tracks = new Map<Block, Line[]>();
  for (const round of rounds) {
    const track = new Track(graph, round, imageEnd).build(!!process.env.BUN_STATIC_HOIST_ALL);
    if (track) tracks.set(round[0], track);
  }
  return tracks.size ? graph.print(tracks) : lines;
}
