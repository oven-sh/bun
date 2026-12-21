// The lines of a function as blocks, for optimize.ts.

import { reversePostorder } from "../ssa";
import type { Known, Version } from "./optimize";
import type { Place } from "./places";
import { Value } from "./values";

/** A variable is expected to have an integer of so many bits with its sign, or one of the two below. */
export type Hunch = [variable: number, bits: number];
/** A reference is only expected of what a loop does not set. */
export const [ANY_NUMBER, REFERENCE] = [0, -1];
/**
 * Blocks that read a value in one of several ways, from the label "start" up to the label "end". Where they call nothing, they only set
 * the variable "result", and to the same for the same name, operands and contents of those places.
 */
export interface Read<Label = number, Variable = number> {
  name: string;
  start: Label;
  end: Label;
  operands: Variable[];
  result: Variable;
  places: Place[];
}
/** What the emitter says about numbers. */
export class Hints {
  // These may be wrong.

  /** By the label of a block. Each is tested there, unless that is the head of a loop. */
  hunches = new Map<number, Hunch[]>();
  /** The same for heads. The lines may have no way back to one, and then it has none. */
  rounds = new Map<number, Hunch[]>();
  /** The labels of slow paths that may well be taken in each round, and so stay in their lane. */
  detours: number[] = [];
  /** The lines that mostly compute. */
  dense: [from: number, to: number][] = [];

  // These are trusted.

  /** The variables of registers whose type is INT. */
  ints = new Set<number>();
  /** Those with a hunch that have no box, but an integer that a double holds exactly. */
  counters = new Set<number>();
  /** The labels of blocks that end with a check whose second successor is right in any case. A cold way goes there. */
  extras: number[] = [];
  /** By line. */
  places = new Map<number, Place>();
  reads: Read[] = [];
}
/** A variable, or the result of a line, which needs one too once that has been copied. */
export class Cell {
  kind = "";
  known?: Known = undefined;
  /** The last block that reads it. For a line, its own does not count. */
  lastUse = -1;
  sets = 0;
  isInt = false;
  isCounter = false;
  /** In the output, once something there reads it. */
  variable = -1;
  visit = 0;
}
export class Line extends Cell {
  args: Line[] = [];
  /** The words before and after its operands. */
  head = "";
  tail = "";
  /** A heap, a callee or a weight. */
  number = 0;
  cell?: Cell = undefined;
  place: Place = 0;
  /** In the latest copy of its block. */
  value?: Value = undefined;
  since?: Version = undefined;
  constructor(
    public op: string,
    public block: Block,
  ) {
    super();
  }
}
interface Loop {
  /** What it sets. */
  cells: Set<Cell>;
  /** A coroutine also enters loops in the middle. */
  hasOneEntry: boolean;
  /** Its other blocks in order, as long as it is worth a steady lane. */
  body?: Block[];
  head?: Version;
  lane?: Version;
  steady?: Version;
}
export class Block {
  order = -1;
  /** Without constants. */
  lines: Line[] = [];
  succs: Block[] = [];
  preds: Block[] = [];
  /** The successor that is rare, or -1. */
  rare = -1;
  weight = -1;
  /** Roughly in instructions. */
  size = 0;
  isPure = true;
  /** Of the head of one. */
  loop?: Loop = undefined;
  /** The one that starts or ends here. */
  read?: Read<Block, Cell> = undefined;
  /** The head of its innermost loop. */
  within?: Block = undefined;
  /** "bare" has the number without its box, from one round of a loop to the next. */
  hunches?: { cell: Cell; bits: number; bare?: Cell }[] = undefined;
  arrivals: Version[] = [];
  /** Whether the likely ways get a copy of it for themselves. */
  isSplit = false;
  isDetour = false;
  isExtra = false;
  isDense = false;
  visit = -1;
}

const SIZE_OF_CALL = 6;
/** The size of a loop that may get a steady lane, with its slow paths. */
const MAX_STEADY = 2500;

/** In reverse postorder. */
export function blocksOf(texts: string[], constant: (kind: string, text: string) => Value, hints?: Hints) {
  const [lines, labels, cells]: [Line[], Block[], Cell[]] = [[], [], []];
  let [block, text, at] = [undefined as never as Block, "", 0];
  function word() {
    const from = at;
    at = text.indexOf(" ", at) + 1 || text.length + 1;
    return text.slice(from, at - 1);
  }
  /** A dash alone is -0. */
  function number() {
    let n = 0;
    const isNegative = text.charCodeAt(at) === 45 && ++at;
    for (let code; at++ < text.length && (code = text.charCodeAt(at - 1)) !== 32;) n = 10 * n + code - 48;
    return isNegative ? -n : n;
  }
  function successor() {
    const label = number();
    if (label < 0) block.rare = block.succs.length;
    if (label) block.succs.push((labels[Math.abs(label)] ??= new Block()));
  }
  // Line 0 has no value, and stands for an operand that is left out.
  function operands(line: Line, count = Infinity) {
    while (count-- && at < text.length) line.args.push(lines[number()]);
  }
  for (text of texts) {
    at = 0;
    const line = new Line(word(), block);
    lines.push(line);
    switch (line.op) {
      case "Block":
        block = labels[number()] ??= new Block();
        continue;
      case "Parameters":
        for (let n = 0; word(); n++) (cells[n] = new Cell()).variable = n;
        Object.assign(lines[0], { op: "Const", value: new Value("-", "") });
        continue;
      case "Const":
        line.value = constant(word(), word());
        continue;
      case "Mark":
        block.weight = number();
        continue;
      case "Get":
        line.kind = word();
        (line.cell = cells[number()] ??= new Cell()).kind = line.kind;
        break;
      case "Set":
        operands(line, 1);
        (line.cell = cells[number()] ??= new Cell()).sets++;
        break;
      case "Slot":
      case "Frame":
        [line.kind, line.head, block.isPure] = ["i", text, false];
        break;
      case "Invoke":
        [line.kind, line.number, block.isPure] = [word(), number(), false];
        line.head = (number(), text.slice(0, at - 1));
        (successor(), successor(), operands(line));
        block.size += SIZE_OF_CALL;
        break;
      case "Jump":
        successor();
        break;
      case "Branch":
        (operands(line, 1), successor(), successor(), block.size++);
        break;
      case "Switch":
        for (operands(line, 1), successor(); at < text.length; successor()) line.tail += " " + word();
        block.isPure = false;
        break;
      default: {
        const stores = line.op.startsWith("Store");
        block.size++;
        if (!stores && !line.op.startsWith("Load")) operands(line);
        else {
          line.kind = line.op === "Load" ? word() : "w";
          [line.op, line.head, block.isPure] = [stores ? "Store" : "Load", text.slice(0, at - 1), false];
          operands(line, stores ? 2 : 1);
          line.tail = text.slice(at - 1);
          line.number = (number(), number());
        }
      }
    }
    block.lines.push(line);
  }

  for (const variable of hints?.ints ?? []) if (cells[variable]) cells[variable].isInt = true;
  for (const variable of hints?.counters ?? []) if (cells[variable]) cells[variable].isCounter = true;
  for (const label of hints?.detours ?? []) labels[label].isDetour = true;
  for (const label of hints?.extras ?? []) labels[label].isExtra = true;
  for (const [line, place] of hints?.places ?? []) lines[line].place = place;
  for (const [from, to] of hints?.dense ?? [])
    for (let n = from; n < to; n++) if (lines[n]) lines[n].block.isDense = true;

  const blocks = reversePostorder(labels[0] as never) as never as Block[];
  blocks.forEach((b, order) => {
    b.order = order;
    for (const to of b.succs) to.preds.push(b);
    for (const { op, cell, args } of b.lines) {
      if (op === "Get") cell!.lastUse = order;
      for (const operand of args) if (operand.block !== b) operand.lastUse = order;
    }
  });
  for (const { name, start, end, operands, result, places } of hints?.reads ?? []) {
    const [first, last] = [labels[start], labels[end]];
    const read = {
      // Another read of the same operands may have ways to other places, and so go stale at other times.
      name: `${name} ${places.toSorted()}`,
      start: first,
      end: last,
      operands: operands.map(n => cells[n]),
      result: cells[result],
      places,
    };
    for (const b of [first, last]) [b.read, b.isPure] = [read, false];
    for (const cell of read.operands) cell.lastUse = Math.max(cell.lastUse, last.order);
  }
  for (const isHead of hints ? [false, true] : [])
    for (const [label, all] of isHead ? hints!.rounds : hints!.hunches) {
      const b = labels[label];
      if (isHead !== b.preds.some(from => from.order >= b.order)) continue;
      const fits = ([n, bits]: Hunch) => (cells[n].isCounter ? isHead && bits > 0 : isHead || bits !== REFERENCE);
      b.hunches = all
        .filter(hunch => cells[hunch[0]]?.kind && fits(hunch))
        .map(([n, bits]) => ({ cell: cells[n], bits }));
      b.isPure = false;
      for (const { cell } of b.hunches) cell.lastUse = Math.max(cell.lastUse, b.order);
    }
  for (const head of blocks) if (head.preds.some(b => b.order >= head.order)) findLoop(head);
  for (const b of blocks) b.isSplit = !!b.within?.hunches;
  return blocks;
}

function findLoop(head: Block) {
  const loop: Loop = (head.loop = { cells: new Set<Cell>(), hasOneEntry: true });
  if (head.within) head.within.loop!.body = undefined;
  const body: Block[] = [];
  const pending = head.preds.filter(b => b.order >= head.order);
  for (let b; (b = pending.pop());) {
    if (b.order < head.order) return void ((loop.hasOneEntry = false), (head.hunches = undefined));
    if (b.visit === head.order) continue;
    b.visit = head.order;
    b.within = head;
    // The ways back read them.
    if (head.hunches) for (const { cell } of head.hunches) cell.lastUse = Math.max(cell.lastUse, b.order);
    for (const { op, cell } of b.lines) if (op === "Set") loop.cells.add(cell!);
    if (b === head) continue;
    body.push(b);
    for (const from of b.preds) pending.push(from);
  }
  if (head.hunches && body.reduce((sum, b) => sum + b.size, 0) <= MAX_STEADY)
    loop.body = body.sort((a, b) => a.order - b.order);
}
