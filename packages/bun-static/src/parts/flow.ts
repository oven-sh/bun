// What one function shows by itself: the types of its registers, and which of them live in the frame of a coroutine.

import { FRAME_KEYS, VALUE, type Reg } from "../lower";
import { RUNTIME } from "../runtime";
import { exits, reversePostorder, type RegBlock, type RegInstr } from "../ssa";
import { BITWISE } from "../types";
import { delayMakers } from "./delay";
import { findIdle } from "./idle";
import type { IrFunction } from "./ir";
import { markLoop, type Scan } from "./loops";
import { CAPTURES, Link, type PartLowering } from "./lower";
import { MAX_BOXES } from "./owned";
import type { Proofs } from "./proven";

/** An INT has 32 bits, with or without a sign. A WIDE integer is the sum of two, or counts from there in small steps. */
export const [OTHER, BOOL, INT, WIDE, DOUBLE, STRING, OBJECT, BIGINT, WORD] = [1, 2, 4, 8, 16, 32, 64, 128, 256];
export const [INTEGER, NUMBER, ANY] = [INT | WIDE, INT | WIDE | DOUBLE, WORD - 1];
export const within = (type: number, bits: number) => !(type & ~bits);
export const isUnary = (i: RegInstr) => i.node.type === "UpdateExpression" || i.node.type === "UnaryExpression";
/** The longest loop, in blocks, that is taken to be hot if there is no profile. */
const SHORT_LOOP = 12;

export function typeOf(value: unknown) {
  if (typeof value === "number") return Object.is(value, value | 0) || Object.is(value, value >>> 0) ? INT : DOUBLE;
  if (value instanceof Link) return /^p-?\d/.test(value.name) ? BIGINT : OBJECT;
  return typeof value === "string" ? STRING : typeof value === "boolean" ? BOOL : OTHER;
}
const RESULTS = new Map(
  Object.entries({
    "not is seq leq lt le gt ge has instanceof test reached undisturbed listed inside": BOOL,
    "tostring concat typeof": STRING,
    "object packed construct array closure rest frame": OBJECT,
    // A function of the host may answer with a primitive. The bridge only lets a string through.
    "new": OBJECT | STRING,
    "word advance": WORD,
    "count extent add_row row rows next_row": INT,
    "has_row": BOOL | OTHER,
  }).flatMap(([ops, type]) => ops.split(" ").map(op => [op, type] as const)),
);

/** Whether the type of the result depends on those of the operands. */
const isDerived = ({ op }: RegInstr) => op === "mov" || op === "binary" || op === "tonumber";

/** Most functions are so short that making a list takes longer than using it. */
function reused() {
  let words = new Int32Array(0);
  return (length: number, value = 0) =>
    (length > words.length ? (words = new Int32Array(2 * length)) : words).fill(value, 0, length);
}
const SCRATCH = Array.from({ length: 7 }, reused);

export interface Block extends RegBlock {
  id: number;
  preds: Block[];
  succs: Block[];
  handler: Block | null;
  inShortLoop?: boolean;
  /** Its loop does so little that fast paths make that several times faster. */
  isTight?: boolean;
  /** It was made for a loop that `isCountedLoop`. */
  isCounted?: boolean;
  /** It is proven not to run, and only a trap is left of it. */
  isRemoved?: boolean;
  scan?: Scan;
}

/** Of a register that is live across a suspension. */
interface Range {
  r: Reg;
  liveAt: Block[];
  setIn: Block[];
}

/** `a && b` is lowered as a value. If that is then tested, each way makes its own test, or needs none. */
function threadTests(blocks: RegBlock[], points: Set<RegBlock>) {
  const ways = new Map<RegBlock, RegBlock | undefined>();
  for (const b of blocks) for (const to of exits(b)) ways.set(to, ways.has(to) ? undefined : b);
  // A jump past the head of a loop would give that a second entry.
  const [seen, heads] = [new Set<RegBlock>(), new Set<RegBlock>()];
  for (const b of blocks) {
    seen.add(b);
    for (const to of b.succs) if (seen.has(to)) heads.add(to);
  }
  for (const b of blocks) {
    const [from, last] = [ways.get(b), b.instrs.at(-2)];
    if (b.instrs.at(-1)!.op !== "jmp" || last?.op !== "mov" || points.has(b)) continue;
    const [source, before] = [last.args[0], from?.instrs.at(-1)];
    const made = b.instrs.findLast(i => i.dst === source);
    // Whether it is truthy, and whether it is nullish.
    let [truth, isNullish]: (boolean | undefined)[] = [];
    if (made?.op === "const" && (made.x === null || !/object|symbol/.test(typeof made.x)))
      [truth, isNullish] = [!!made.x, made.x == null];
    else if (!made && before?.op === "br" && before.args[0] === source && from!.handler !== b)
      truth = from!.succs[0] === b;
    if (truth === undefined) continue;
    const copies = new Set([last.dst]);
    for (let [to, moves, steps] = [b.succs[0], [] as RegInstr[], 0]; steps < 8 && to !== b; steps++) {
      if (points.has(to) || heads.has(to) || to.instrs.length > 3 || to.handler !== b.handler) break;
      const end = to.instrs.at(-1)!;
      const test =
        end.op === "br" && to.instrs.at(-2)?.dst === end.args[0] && to.instrs.at(-2)!.x === "%nullish"
          ? to.instrs.at(-2)
          : undefined;
      const rest = to.instrs.slice(0, test ? -2 : -1);
      if (!rest.every(i => i.op === "mov" && copies.has(i.args[0]) && copies.add(i.dst))) break;
      moves.push(...rest);
      const outcome = end.op === "br" && copies.has((test ?? end).args[0]) ? (test ? isNullish : truth) : undefined;
      if (end.op !== "jmp" && (outcome === undefined || (test && test.op !== "is"))) break;
      to = to.succs[+(outcome === false)];
      if (end.op === "jmp") continue;
      b.instrs.splice(-1, 0, ...[...moves.splice(0), ...(test ? [test] : [])].map(i => ({ ...i })));
      // What that knows from its test holds for this way too.
      b.succs = [to];
    }
  }
}

export class Flow {
  /** Once it is off the shelf. They share their blocks. The "site" of an instruction is its place then, and its "node" a `Sketch`. */
  code!: IrFunction;
  blocks!: Block[];
  types!: Uint16Array;
  uses!: Uint32Array;
  /** The `const` or `word` that a register always has. */
  constants!: (RegInstr | undefined)[];
  /** How many instructions set a register. */
  sets!: Uint32Array;
  /** Whether a register is live at the start of some block. */
  crossesBlocks!: Uint8Array;
  /** Of a coroutine: the place in its frame of each register that is live across a suspension, and those that it starts with. */
  slots = new Map<Reg, number>();
  /** Those that have an integer, with INTEGER_BIAS. That must not depend on the solver, since not all code waits for it. */
  biased: Reg[] = [];
  /** Of a generator, those that each suspension keeps. */
  kept: Reg[][] = [];
  saved: Reg[] = [];
  frameSize = 0;
  resume?: Block;
  proofs?: Proofs;

  constructor(public lowering: PartLowering) {
    const { entry, nextReg, coroutine } = lowering;
    // Otherwise shelf.ts fills it in.
    if (!entry) return;
    const points = new Set(lowering.suspensions as Block[]);
    const past = (b: RegBlock) => {
      for (let steps = 0; steps < 20 && b.instrs[0].op === "jmp" && !points.has(b as Block); steps++) b = b.succs[0];
      return b;
    };
    const reached = reversePostorder(entry);
    for (const { succs } of reached) for (let n = 0; n < succs.length; n++) succs[n] = past(succs[n]);
    if (reached.length > 3) threadTests(reached, points);
    const roots = coroutine ? [entry, coroutine.start, coroutine.finished] : [entry];
    const blocks = (this.blocks = (coroutine ? roots.flatMap(reversePostorder) : reversePostorder(entry)) as Block[]);
    blocks.forEach((b, id) => ((b.id = id), (b.preds = [])));
    const heads: Block[] = [];
    for (const b of blocks)
      for (const to of exits(b) as Block[]) {
        to.preds.push(b);
        if (to.id <= b.id && !heads.includes(to)) heads.push(to);
        if (b.id - to.id < SHORT_LOOP) for (let n = to.id; n <= b.id; n++) blocks[n].inShortLoop = true;
      }
    if (lowering.fn.parent && !lowering.part.without.includes("delays"))
      delayMakers(blocks, points, lowering.sentValue + 1, nextReg);
    this.types = new Uint16Array(nextReg);
    this.sets = new Uint32Array(nextReg);
    this.uses = new Uint32Array(nextReg);
    this.constants = new Array(nextReg).fill(undefined);
    this.crossesBlocks = new Uint8Array(nextReg);
    const waits = [...points].filter(b => b.preds);
    const idle = coroutine && findIdle(blocks, waits);
    const ranges = this.#findLiveness(points);
    this.#findConstants();
    for (const r of [lowering.frame, lowering.sentMode, lowering.sentValue]) this.types[r] = ANY;
    this.inferTypes(blocks);
    if (coroutine) this.#split(waits, ranges, idle!);
    for (const head of heads.sort((a, b) => b.id - a.id)) markLoop(this, head, points);
  }
  inferTypes(blocks: Block[]) {
    const [{ types }, derived] = [this, [] as RegInstr[]];
    for (const b of blocks)
      for (const i of b.instrs) {
        if (isDerived(i)) derived.push(i);
        types[i.dst] |= this.resultOf(i);
      }
    for (let changed = true; changed;) {
      changed = false;
      for (const i of derived) if (types[i.dst] !== (types[i.dst] |= this.resultOf(i))) changed = true;
    }
  }
  assuming(types: Uint16Array, run: () => void) {
    [types, this.types] = [this.types, types];
    run();
    this.types = types;
  }

  /** Drops the moves that nothing sees, and returns what needs a place in the frame. */
  #findLiveness(points: Set<Block>, dropsMoves = true): Range[] {
    const { blocks, lowering, uses, sets } = this;
    // The instructions are numbered from 1. Those that set a register are chained from the last to the first.
    let count = 1;
    for (const b of blocks) count += b.instrs.length;
    const [lastSet, earlier, blockOf, seen] = [
      SCRATCH[0](lowering.nextReg),
      SCRATCH[1](count),
      SCRATCH[2](count),
      SCRATCH[3](count),
    ];
    const exposed = new Map<Reg, Block[]>();
    count = 0;
    for (const block of blocks) {
      const before = count;
      for (const { op, args, dst } of block.instrs) {
        count++;
        if (op === "callable") continue;
        for (const r of args) {
          uses[r]++;
          if (lastSet[r] > before) seen[lastSet[r]] = 1;
          else exposed.get(r)?.push(block) ?? exposed.set(r, [block]);
        }
        if (op !== "mov" || !dropsMoves) seen[count] = 1;
        earlier[count] = lastSet[dst];
        blockOf[(lastSet[dst] = count)] = block.id;
      }
    }
    const ranges: Range[] = [];
    const [liveIn, defines, liveOut] = [
      SCRATCH[4](blocks.length, -1),
      SCRATCH[5](blocks.length, -1),
      SCRATCH[6](blocks.length, -1),
    ];
    exposed.forEach((pending, r) => {
      this.crossesBlocks[r] = 1;
      if (r <= lowering.sentValue || !lastSet[r] || (!earlier[lastSet[r]] && !points.size)) {
        for (let n = lastSet[r]; n; n = earlier[n]) seen[n] = 1;
        return;
      }
      const [liveAt, setIn]: Block[][] = [[], []];
      for (let n = lastSet[r]; n; n = earlier[n]) defines[blockOf[n]] = r;
      while (pending.length) {
        const b = pending.pop()!;
        if (liveIn[b.id] === r) continue;
        liveIn[b.id] = r;
        if (points.size) liveAt.push(b);
        for (const p of b.preds) {
          liveOut[p.id] = r;
          if (defines[p.id] !== r || p.handler === b) pending.push(p);
        }
      }
      for (let n = lastSet[r], later = -1; n; later = blockOf[n], n = earlier[n]) {
        if (liveOut[blockOf[n]] === r && (later !== blockOf[n] || blocks[later].handler)) seen[n] = 1;
        if (points.size) setIn.push(blocks[blockOf[n]]);
      }
      if (liveAt.some(b => points.has(b))) ranges.push({ r, liveAt, setIn });
    });
    count = 0;
    const sources = ranges.length ? new Set<Reg>() : undefined;
    for (const { instrs } of blocks) {
      let kept = 0;
      for (const i of instrs)
        if (seen[++count]) sets[(instrs[kept++] = i).dst]++;
        else if (i.op === "mov") sources?.add(i.args[0]);
      while (instrs.length > kept) instrs.pop();
    }
    if (!ranges.some(({ r }) => sources!.has(r))) return ranges;
    // The frame must not keep what only those moves have read, since its owner may drop that.
    for (const counts of [uses, sets, this.crossesBlocks]) counts.fill(0);
    return this.#findLiveness(points, false);
  }
  #findConstants() {
    const { sets, constants, types } = this;
    for (const { instrs } of this.blocks) {
      let kept = 0;
      for (const i of instrs) {
        const constant = i.op === "const" || i.op === "word" ? i : i.op === "mov" && constants[i.args[0]];
        if (!constant || sets[i.dst] > 1) instrs[kept++] = i;
        else types[i.dst] = this.resultOf((constants[i.dst] = constant));
      }
      while (instrs.length > kept) instrs.pop();
    }
  }
  #users?: RegInstr[][];
  usersOf(r: Reg) {
    if (!this.#users) {
      this.#users = [];
      for (const b of this.blocks) for (const i of b.instrs) for (const r of i.args) (this.#users[r] ??= []).push(i);
    }
    return this.#users[r] ?? [];
  }
  resultOf(i: RegInstr): number {
    if (i.op === "const") return typeOf(i.x);
    if (!isDerived(i)) return i.type || (RESULTS.get(i.op) ?? ANY);
    const [a, b] = [this.types[i.args[0]], this.types[i.args.at(-1)!]];
    if (i.op === "mov" || !a || !b) return b && a;
    const mayBeBig = a & (OBJECT | BIGINT) && (isUnary(i) || b & (OBJECT | BIGINT));
    const big = mayBeBig && i.x !== ">>>" && (i.op === "binary" || i.node.type === "UpdateExpression") ? BIGINT : 0;
    if (i.op === "tonumber") return within(a, NUMBER) ? a : NUMBER | big;
    if (BITWISE.has(i.x)) return INT | big;
    if (i.x === "+" && (a === STRING || b === STRING)) return STRING;
    const isStep = b === INT && (a === INT || (within(a, INTEGER) && Math.abs(this.constants[i.args[1]]?.x) <= 64));
    if ((i.x === "+" || i.x === "-") && isStep) return WIDE;
    return NUMBER | big | (i.x === "+" && (a | b) & (STRING | OBJECT) ? STRING : 0);
  }

  #split(points: Block[], ranges: Range[], idle: Set<Reg>) {
    const { lowering, blocks } = this;
    const { start, finished } = lowering.coroutine as Record<"start" | "finished", Block>;
    // A bit for each slot: those that a block needs, and those that may have a reference at its end.
    const [busy, filled] = [0, 1].map(() => blocks.map(() => 0n));
    // The runtime fills as many.
    this.frameSize = FRAME_KEYS.length + 3;
    // steps.h expects the promise first, and only the first slots can be idle.
    const rank = ({ r }: Range) => (r === lowering.promise ? 2 : +idle.has(r));
    ranges.sort((a, b) => rank(b) - rank(a));
    for (const { r, liveAt, setIn } of ranges) {
      if (this.constants[r]) continue;
      // The collector may overwrite an idle slot until the function ends.
      const needs = idle.has(r) ? blocks : [...liveAt, ...setIn];
      const taken = needs.reduce((bits, b) => bits | busy[b.id], (1n << BigInt(FRAME_KEYS.length)) - 1n);
      const bit = ~taken & (taken + 1n);
      const slot = bit.toString(2).length - 1;
      for (const b of needs) busy[b.id] |= bit;
      if (this.types[r] & (STRING | OBJECT | BIGINT)) for (const b of setIn) filled[b.id] |= bit;
      this.slots.set(r, CAPTURES + 8 * slot);
      if (this.types[r] && within(this.types[r], INTEGER)) this.biased.push(r);
      if (liveAt.includes(points[0])) this.saved[slot] = r;
      this.frameSize = Math.max(this.frameSize, slot + 1);
    }
    if (!lowering.fn.node.async) {
      const kept = new Map(points.map(b => [b, [] as Reg[]]));
      for (const { r, liveAt } of ranges) if (this.slots.has(r)) for (const b of liveAt) kept.get(b)?.push(r);
      this.kept = [...kept.values()];
    }
    const suspends = new Set(points);
    const left = (b: Block) => (suspends.has(b) ? filled[b.id] & busy[b.id] : filled[b.id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const b of blocks) for (const p of b.preds) if (filled[b.id] !== (filled[b.id] |= left(p))) changed = true;
    }
    if (CAPTURES + 8 * (this.frameSize + MAX_BOXES) > RUNTIME.MAX_SMALL)
      throw new Error(`unsupported: this many live variables in ${lowering.fn.name}`);
    const only = (op: string, x?: unknown) => [{ op, x, args: [], dst: -1, site: 0, node: lowering.fn.node }];
    // The frame of a generator outlives its end.
    for (const b of lowering.fn.node.async ? [] : blocks)
      if (b !== start && b.instrs.at(-1)!.op === "ret")
        b.instrs.splice(-1, 0, ...only("forget", filled[b.id] | (1n << BigInt(FRAME_KEYS.indexOf(VALUE)))));
    const succs = [finished, ...points.map(b => b.succs[0])];
    this.resume = { id: this.blocks.length, instrs: only("resume"), succs, preds: [], handler: null, guarded: false };
    this.blocks.push(this.resume);
    points.forEach((b, n) =>
      Object.assign(
        b,
        { handler: null },
        n
          ? { instrs: [...only("forget", filled[b.id] & ~busy[b.id]), ...only("suspend", n)], succs: [] }
          : { succs: [start] },
      ),
    );
  }
}
