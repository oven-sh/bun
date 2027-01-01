// Guesses from their uses which registers have numbers, and which of those have integers. Nothing relies on that: the optimizer tests
// each hunch, and keeps the number without its box where it holds.

import type { Reg } from "../lower";
import { exits, type RegInstr } from "../ssa";
import { BITWISE } from "../types";
import { ACCESSORS } from "./binary";
import { INT, INTEGER, NUMBER, OTHER, within, type Block, type Flow } from "./flow";
import { givesBits, isLongFormula, isLoopHead } from "./inlining";
import { blocksOf, readsCode } from "./loops";
import { formulaNamed } from "./math";
import { ANY_NUMBER, REFERENCE } from "./optimize";

/** The bits of an index, of the result of any bitwise operator, and of an integer that may have grown from there. */
export const [INDEX, SHORT, LONG] = [32, 33, 40];
/** What a register is used for, directly or through sums and copies. */
const [AS_NUMBER, AS_BITS, AS_INDEX] = [1, 2, 4];
/** What it may come from. A product is often too large, and a quotient is often no integer. */
const [FROM_PRODUCT, FROM_FRACTION, FROM_OTHER] = [8, 16, 32];
/** It has properties that are used, and it is tested. These stay with the register. */
const [AS_OBJECT, AS_FLAG] = [64, 128];
/** As a hash, it may have 32 bits and no sign. */
const FROM_UNSIGNED = 256;
/** Its elements are read. */
const AS_SOURCE = 512;
/** It has fields, and so is no array. */
const AS_RECORD = 1024;
/** It may have what no operator has made and what is no constant number. */
const FROM_ANYWHERE = 2048;
/** It is an element of something, its own elements are used, and it may be the result of an operator. */
const [FROM_ELEMENT, AS_LIST, FROM_OPERATOR] = [4096, 8192, 16384];
/** What is compared with so many integers is taken for one. */
const MIN_CASES = 4;
const [MAX_BLOCKS, MAX_HUNCHES, MAX_STEP] = [400, 24, 64];
/** Outside of a loop, fewer operators spare too little. */
const MIN_OPERATORS = 4;
const MAX_FORMULA_SOURCE = 300;

const COMPARES = new Set("lt le gt ge".split(" "));
const NEEDS = new Set([...COMPARES, ..."binary tonumber get set".split(" ")]);
const FREE = new Set(
  "mov const word jmp br not seq tonumber nonnull load lazy is param argument ret advance undisturbed listed inside".split(
    " ",
  ),
);
const copies = ({ op }: RegInstr) => op === "mov" || op === "tonumber";
/** The name of the function of Math that a call seems to be of. */
export function mathCalledBy({ op, x, node }: RegInstr): string | undefined {
  const callee = op === "call" && !x.known && node.callee;
  if (!callee || !callee.name) return callee?.object?.name === "Math" ? callee.property?.name : undefined;
  return formulaNamed(callee)?.split("Math.")[1];
}
/** Of a call that seems to read or write a number in bytes. */
function positionOf({ op, node, args }: RegInstr): Reg | undefined {
  const shortcut = op === "call" ? ACCESSORS.get(node.callee?.property?.name) : undefined;
  return shortcut ? args[shortcut.startsWith("write") ? 3 : 2] : undefined;
}
/** Its result is one of its arguments, but for the sign. */
const selects = (i: RegInstr) => i.op === "call" && /^(min|max|abs)$/.test(mathCalledBy(i) ?? "");
const flags = new WeakMap<Flow, Reg[]>();
/** Whether it only goes to its second successor once the program has changed how arrays behave. */
export function testsArrays(flow: Flow, { instrs }: Block) {
  const find = () => flow.blocks.flatMap(b => b.instrs.filter(i => i.op === "undisturbed").map(i => i.dst));
  return instrs.at(-1)!.op === "br" && flags.getOrInsertComputed(flow, find).includes(instrs.at(-1)!.args[0]);
}

export class Numbers {
  /** The blocks that mostly compute. */
  dense = new Set<Block>();
  /** By the head of a loop, what it starts a round with, and the bits of each as in a `Hunch`. */
  loops = new Map<Block, Map<Reg, number>>();
  /** By block, the same of its innermost loop. */
  carried = new Map<Block, Map<Reg, number> | undefined>();
  /** How many reads and stores of elements the function has, and the stores that seem to fill an array. */
  accesses = 0;
  fills = new Set<RegInstr>();
  /** The stores to a property that the function also reads, and so is likely to be there. */
  updates = new Set<RegInstr>();
  /** The reads of a length that seems to be an ordinary property. */
  plainLengths = new Set<RegInstr>();
  /** By the head of a loop and a register with a hunch, where the loop has that or a copy as an operand. */
  operands = new Map<Block, Map<Reg, (readonly [Block, RegInstr, Reg])[]>>();
  #marks: Uint16Array;
  /** The calls of formulas that count as bitwise operators. */
  #hashings = new Set<RegInstr>();
  /** Next to a long formula, those whose slow path is the usual one for some data. That has to stay in its lane. */
  detours = new Set<RegInstr>();

  /** "views" is of the source around the function. */
  constructor(
    private flow: Flow,
    public views: Views,
    otherFunction: (id: number, maxSize: number) => Flow | undefined,
  ) {
    this.#marks = new Uint16Array(flow.types.length);
    const instrs = flow.blocks.flatMap(b => b.instrs);
    let hasLongFormula = false;
    for (const i of instrs) {
      const callee = i.op === "call" && i.x.known && otherFunction(i.x.known.id, MAX_FORMULA_SOURCE);
      if (callee && givesBits(callee)) this.#hashings.add(i);
      if (callee && isLongFormula(callee)) hasLongFormula = true;
    }
    const mayBeSlow = (i: RegInstr) =>
      i.x === "%" || i.op === "next" || (i.op === "get" && !within(flow.types[i.args[1]], NUMBER));
    if (hasLongFormula) this.detours = new Set(instrs.filter(mayBeSlow));
    if (!this.#hashings.size && !instrs.some(i => i.op === "binary")) return;
    this.#findSources(instrs);
    this.#findUses(instrs.toReversed());
    for (const head of flow.blocks.filter(isLoopHead).reverse()) {
      const all = blocksOf(head, MAX_BLOCKS) ?? [];
      const own = all.filter(b => !this.carried.has(b));
      const hunches = this.#markDense(own, 1) && own[0] === head ? this.#hunchesOf(own, new Set(all)) : undefined;
      if (hunches) this.loops.set(head, hunches);
      for (const b of own) this.carried.set(b, hunches);
    }
    this.#markDense(
      flow.blocks.filter(b => !this.carried.has(b)),
      MIN_OPERATORS,
    );
  }
  isNumber(r: Reg) {
    return (this.#marks[r] & (AS_NUMBER | FROM_OTHER)) === AS_NUMBER;
  }
  isOther(r: Reg) {
    return !!(this.#marks[r] & FROM_OTHER);
  }
  isInteger(r: Reg) {
    return this.isNumber(r) && !!(this.#marks[r] & (AS_BITS | AS_INDEX)) && !(this.#marks[r] & FROM_FRACTION);
  }
  isRow(r: Reg) {
    return !!(this.#marks[r] & FROM_ELEMENT);
  }
  /** Then it comes from neither a string nor a typed array. */
  isContainer(r: Reg) {
    return !!(this.#marks[r] & (AS_LIST | AS_RECORD));
  }
  /** Whether the optimizer may well know that it is a number. */
  isComputed(r: Reg) {
    return this.isNumber(r) || (this.#marks[r] & (FROM_OPERATOR | FROM_OTHER)) === FROM_OPERATOR;
  }
  mayBeFraction(r: Reg) {
    return !!(this.#marks[r] & FROM_FRACTION);
  }
  mayBeLong(r: Reg) {
    return !!(this.#marks[r] & (FROM_PRODUCT | FROM_UNSIGNED));
  }
  bitsOf(r: Reg) {
    return this.#marks[r] & AS_INDEX ? INDEX : LONG;
  }
  /** Whether an operand should be tested for an integer, so that the result is one too. */
  wantsInteger({ op, x, dst }: RegInstr, r: Reg) {
    if (op === "tonumber") return this.isInteger(dst) || this.isInteger(r);
    if (op === "call") return this.isInteger(dst) && this.isInteger(r);
    if (op !== "binary" || !this.isInteger(dst) || !this.isInteger(r)) return false;
    const isIndex = !!(this.#marks[dst] & AS_INDEX);
    if (x === "*") return isIndex;
    return (x === "+" || x === "-") && (isIndex || !(this.#marks[r] & FROM_PRODUCT));
  }

  #mark(r: Reg, bits: number) {
    return this.#marks[r] !== (this.#marks[r] |= bits);
  }
  #isElement({ op, args }: RegInstr) {
    return (op === "get" || op === "set") && !!(this.flow.types[args[1]] & NUMBER);
  }
  #findSources(instrs: RegInstr[]) {
    const [marks, { types, constants }] = [this.#marks, this.flow];
    // Any variable may start as undefined.
    const ofConstant = (x: unknown) =>
      x === undefined ? FROM_ANYWHERE : typeof x !== "number" ? FROM_OTHER : x % 1 === 0 ? 0 : FROM_FRACTION;
    for (const i of instrs) {
      const { op, x, dst, args } = i;
      if (op === "get" || op === "set" || op === "call" || op === "new") marks[args[0]] |= FROM_OTHER;
      if (op === "binary" || mathCalledBy(i)) marks[dst] |= FROM_OPERATOR;
      else if (op === "next" || this.#isElement(i)) marks[dst] |= FROM_ELEMENT;
      if (op === "call" || (op === "binary" && x === ">>>")) marks[dst] |= FROM_UNSIGNED;
      if (op !== "const" && op !== "binary" && !copies(i) && !mathCalledBy(i) && !within(types[dst], NUMBER))
        marks[dst] |= FROM_ANYWHERE;
      if (op === "const") marks[dst] |= ofConstant(x);
      else if (op !== "mov" && types[dst] & ~OTHER && !(types[dst] & NUMBER)) marks[dst] |= FROM_OTHER;
      else if (op === "binary") marks[dst] |= x === "/" || x === "**" ? FROM_FRACTION : x === "*" ? FROM_PRODUCT : 0;
      else if (!/^(floor|ceil|round|trunc|imul|clz32|abs|min|max|)$/.test(mathCalledBy(i) ?? ""))
        marks[dst] |= FROM_FRACTION;
    }
    marks.forEach((_, r) => (r <= this.flow.lowering.sentValue || !this.flow.sets[r]) && (marks[r] |= FROM_ANYWHERE));
    constants.forEach((i, r) => i && (marks[r] = ofConstant(i.x)));
    const derived = instrs.filter(i => copies(i) || selects(i) || (i.op === "binary" && !BITWISE.has(i.x)));
    for (let changed = true; changed && !(changed = false);)
      for (const { op, x, dst, args } of derived) {
        const passed = op === "mov" ? -1 : x === "+" ? ~FROM_ANYWHERE : ~(FROM_OTHER | FROM_ANYWHERE);
        for (const r of args) changed = this.#mark(dst, marks[r] & passed) || changed;
        // What is only copied into an object is one.
        if (op === "mov" && this.flow.sets[dst] === 1 && !constants[args[0]])
          changed = this.#mark(args[0], marks[dst] & FROM_OTHER) || changed;
      }
  }
  #findUses(instrs: RegInstr[]) {
    const [marks, { types, sets, constants }] = [this.#marks, this.flow];
    const makers = new Map(instrs.filter(i => sets[i.dst] === 1).map(i => [i.dst, i]));
    const original = (r: Reg) =>
      makers.get(r)?.op === "mov" && !this.flow.crossesBlocks[r] ? makers.get(r)!.args[0] : r;
    const keyOf = (i?: RegInstr) => (i?.op === "get" ? constants[i.args[1]]?.x : undefined);
    const cases = new Uint8Array(marks.length);
    /** Whether it is an element of a variable or a property that gets a typed array somewhere. */
    const isOfView = (r: Reg) => {
      const read = makers.get(r);
      if (!read || !this.#isElement(read)) return false;
      let maker = makers.get(read.args[0]);
      for (let n = 0; n < 3 && maker?.op === "mov"; n++) maker = makers.get(maker.args[0]);
      return [nameOfArray(read.node), keyOf(maker)].some(name => name?.length > 2 && this.views.named.has(name));
    };
    for (const i of instrs) {
      const [{ op, x, dst, args }, math] = [i, mathCalledBy(i)];
      if (op === "seq" && Number.isInteger(constants[args[1]]?.x) && ++cases[args[0]] === MIN_CASES)
        marks[args[0]] |= AS_BITS;
      if (op === "get" || op === "set") marks[original(args[0])] |= AS_OBJECT;
      else if (/^(br|not|is|seq|leq|typeof)$/.test(op)) for (const r of args) marks[original(r)] |= AS_FLAG;
      if (typeof keyOf(i) === "string" && !(keyOf(i) in Uint8Array.prototype) && i.node.type !== "CallExpression")
        marks[original(args[0])] |= AS_RECORD;
      if (op === "seq" && args.some(isOfView) && args.every(r => types[r] & NUMBER && !this.isOther(r)))
        for (const r of args) marks[r] |= AS_BITS | AS_NUMBER;
      if (this.#isElement(i)) marks[args[1]] |= isOfView(dst) ? AS_INDEX | AS_NUMBER : AS_INDEX;
      else if (readsCode(i)) marks[args[2]] |= AS_INDEX | AS_NUMBER;
      else if (this.#hashings.has(i)) marks[dst] |= AS_NUMBER | FROM_OPERATOR;
      else if (positionOf(i)) marks[positionOf(i)!] |= AS_INDEX | AS_NUMBER;
      else if (math) for (const r of args.slice(2)) marks[r] |= math === "imul" ? AS_BITS | AS_NUMBER : AS_NUMBER;
      else if (op === "binary" && x !== "+") {
        // That is how the fraction of a variable is cut off.
        const cuts = x === "|" && constants[args[1]]?.x === 0 && sets[original(args[0])] > 1;
        for (const r of args) marks[r] |= BITWISE.has(x) && !cuts ? AS_BITS | AS_NUMBER : AS_NUMBER;
        marks[dst] |= AS_NUMBER;
      }
    }
    const accesses = instrs.filter(i => this.#isElement(i));
    this.accesses = accesses.length;
    for (const i of accesses) if (i.op === "get") marks[original(i.args[0])] |= AS_SOURCE;
    for (const i of accesses) if (!(marks[original(i.args[0])] & AS_SOURCE)) this.fills.add(i);
    for (const i of instrs)
      if (keyOf(i) === "length" && marks[original(i.args[0])] & AS_RECORD) this.plainLengths.add(i);
    for (const i of accesses) marks[i.args[0]] |= AS_LIST;
    for (const { op, dst, args } of instrs) if (op === "mov" && this.isContainer(dst)) marks[args[0]] |= AS_LIST;
    const keys = new Set(instrs.map(keyOf));
    for (const i of instrs) if (i.op === "set" && keys.has(constants[i.args[1]]?.x)) this.updates.add(i);
    const related = instrs.filter(
      i => copies(i) || COMPARES.has(i.op) || i.op === "seq" || i.op === "binary" || selects(i),
    );
    const isNumber = (r: Reg) => this.isNumber(r) || within(types[r], NUMBER);
    for (let changed = true; changed && !(changed = false);)
      for (const i of related) {
        const [{ op, x, dst }, args] = [i, selects(i) ? i.args.slice(2) : i.args];
        if (args.some(r => this.isOther(r)) && op !== "mov") continue;
        const isSum = copies(i) || selects(i) || x === "+" || x === "-";
        let uses = isSum ? marks[dst] & (AS_NUMBER | AS_BITS | AS_INDEX) : x === "*" ? marks[dst] & AS_INDEX : 0;
        if (marks[dst] & FROM_FRACTION) uses &= AS_NUMBER;
        // As in `Math.min(x, 255) | 0`, which cuts a fraction off.
        if (selects(i)) uses &= ~AS_BITS;
        if (args.some(isNumber) || (x === "+" && uses)) uses |= AS_NUMBER;
        for (const r of args) changed = this.#mark(r, uses) || changed;
        if (isSum) changed = this.#mark(dst, uses & AS_NUMBER) || changed;
      }
  }
  #markDense(blocks: Block[], least: number) {
    let [operators, balance] = [0, 0];
    const isUsual = (b: Block) => !b.preds.some(from => from.succs[1] === b && testsArrays(this.flow, from));
    for (const b of blocks.filter(isUsual))
      for (const i of b.succs.length || b.instrs.at(-1)!.op === "ret" ? b.instrs : []) {
        const { op, dst, args } = i;
        if (op === "binary" && this.isNumber(dst)) (operators++, balance++);
        else if (readsCode(i) || mathCalledBy(i) || positionOf(i)) balance += 2;
        else if (this.#hashings.has(i)) ((operators += MIN_OPERATORS), (balance += MIN_OPERATORS));
        else if (this.#isElement(i)) balance += +this.isNumber(args[1]);
        else if (!FREE.has(op) && !COMPARES.has(op)) {
          const isOfNumber = this.isNumber(op === "set" || op === "store" ? args.at(-1)! : dst);
          balance -= isOfNumber ? 0.25 : /^(get|set|next|element)$/.test(op) ? 1 : 3;
        }
      }
    if (operators < least || balance <= 0) return false;
    for (const b of blocks) this.dense.add(b);
    return true;
  }
  #hunchesOf(own: Block[], all: Set<Block>) {
    const { constants, types, slots } = this.flow;
    const instrs = own.flatMap(b => b.instrs);
    const sets = Map.groupBy(instrs, i => i.dst);
    /** Whether the test holds for all that the loop puts there, apart from copies. */
    function isAlways(first: Reg, test: (i: RegInstr) => boolean) {
      const regs = new Set([first]);
      for (const r of regs)
        for (const i of sets.get(r) ?? [])
          if (copies(i)) regs.add(i.args[0]);
          else if (!test(i)) return false;
      return true;
    }
    function isLive(r: Reg) {
      const reached = new Set([own[0]]);
      for (const b of reached) {
        const first = b.instrs.find(i => i.dst === r || i.args.includes(r));
        if (first?.args.includes(r)) return true;
        if (!first) for (const to of exits(b) as Block[]) if (all.has(to)) reached.add(to);
      }
    }
    const hunches = new Map<Reg, number>();
    const asksKind = ({ op, args }: RegInstr) => op === "is" || (op === "seq" && args.some(r => !(types[r] & NUMBER)));
    const doubted = instrs.filter(asksKind).flatMap(i => i.args);
    const isMixed = ({ op, x, dst }: RegInstr) =>
      op === "binary" &&
      !within(types[dst], INTEGER) &&
      x !== "%" &&
      !BITWISE.has(x) &&
      this.#marks[dst] & (AS_BITS | AS_INDEX);
    const mixed = instrs.filter(isMixed).flatMap(i => i.args);
    /** The blocks that each round comes through. */
    const [sure, operands] = [new Set<Block>(), this.operands.getOrInsert(own[0], new Map())];
    let reached = 0;
    for (const b of all) {
      if (reached <= b.id) sure.add(b);
      for (const to of b.succs) if (all.has(to)) reached = Math.max(reached, to === own[0] ? Infinity : to.id);
    }
    const everyOperand = own.flatMap(b =>
      b.instrs.flatMap(i => (i.op === "mov" ? [] : i.args.map(a => [b, i, a] as const))),
    );
    let tries = 4 * MAX_HUNCHES;
    const computing = instrs.filter(i => i.op !== "call" || readsCode(i) || this.#hashings.has(i));
    for (const r of new Set(computing.flatMap(i => (i.op === "set" ? i.args.slice(0, 2) : i.args)))) {
      if (hunches.size === MAX_HUNCHES || !tries) break;
      if (constants[r] || slots.has(r) || r <= this.flow.lowering.sentValue || !this.flow.crossesBlocks[r]) continue;
      const isObject = (this.#marks[r] & (AS_OBJECT | AS_FLAG)) === AS_OBJECT && !sets.has(r);
      if (!(isObject || this.isNumber(r)) || within(types[r], INT) || !isLive(r)) continue;
      const isSame = (a: Reg, depth = 0): boolean =>
        a === r || (depth < 3 && !!sets.get(a)?.every(i => copies(i) && isSame(i.args[0], depth + 1)));
      const isStep = ({ x, args: [a, b] }: RegInstr) =>
        (x === "+" || x === "-") && Math.abs(constants[b]?.x) <= MAX_STEP && isSame(a);
      const changes = !isAlways(r, () => false) && !(this.#marks[r] & FROM_FRACTION);
      if ((tries--, doubted.some(a => isSame(a)))) continue;
      // What is optional would keep every round out of the lane.
      const uses = operands.getOrInsert(
        r,
        everyOperand.filter(([, , a]) => isSame(a)),
      );
      const isNeeded = uses.some(([b, i]) => sure.has(b) && (NEEDS.has(i.op) || readsCode(i)));
      const isTested = uses.some(([, { op }]) => op === "br" || op === "not" || op === "leq");
      if (!isNeeded && this.#marks[r] & (FROM_ANYWHERE | FROM_OTHER) && (isTested || !sets.has(r))) continue;
      // A counter has no box, but neither has it the bounds that show a result to be exact.
      if (within(types[r], INTEGER)) mixed.some(a => isSame(a)) && hunches.set(r, INDEX);
      else if (isObject) hunches.set(r, REFERENCE);
      else if (changes && isAlways(r, i => BITWISE.has(i.x) || this.#hashings.has(i))) hunches.set(r, SHORT);
      else if (changes && isAlways(r, isStep)) hunches.set(r, INDEX);
      else hunches.set(r, this.isInteger(r) ? this.bitsOf(r) : ANY_NUMBER);
    }
    return hunches;
  }
}
const found = new WeakMap<Flow, Numbers>();
export const numbersOf = (
  flow: Flow,
  viewsNear: (position: number) => Views,
  otherFunction: (id: number, maxSize: number) => Flow | undefined,
) =>
  found.get(flow) ?? found.getOrInsert(flow, new Numbers(flow, viewsNear(flow.lowering.fn.node.start), otherFunction));

/** In the order of their tags. */
export const VIEWS = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" ");
/** The typed arrays that a text seems to make, as positions in VIEWS. */
export interface Views {
  /** The most common first. */
  kinds: number[];
  /** By the variable or the property that gets them. */
  named: Map<string, Set<number>>;
}
export function viewsMadeIn(text: string): Views {
  const [counts, named] = [VIEWS.map(() => 0), new Map<string, Set<number>>()];
  for (const { 1: type, 2: member, index } of text.matchAll(/\b((?:Int|Uint|Float)\w{1,8})Array\b(\.\w+)?/g)) {
    const [kind, before] = [VIEWS.indexOf(type), text.slice(Math.max(index - 80, 0), index)];
    if (kind < 0 || !(member ? /^\.(from|of)$/.test(member) : /(new|[^=!]=|\?)\s*$/.test(before))) continue;
    counts[kind]++;
    const name = /([\w$]+)\s*[=:]\s*(\/\*[^*]*\*\/\s*)?(new\s+)?$/.exec(before)?.[1];
    if (name) named.getOrInsert(name, new Set()).add(kind);
  }
  return { kinds: [...counts.keys()].filter(n => counts[n]).sort((a, b) => counts[b] - counts[a]), named };
}
/** The last name in what an element is taken from or stored to. */
export function nameOfArray(node: RegInstr["node"]): string | undefined {
  const { object } = node?.left ?? node?.argument ?? node ?? {};
  return object && (object.property ?? object).name;
}

/** A run of blocks that do nothing but compare one register with integers, as those of a switch do. */
export function casesFrom({ constants, uses }: Flow, first: Block, isPlain: (b: Block) => boolean) {
  const cases = new Map<number, Block>();
  let [b, subject] = [first, undefined as Reg | undefined];
  for (; b === first || (b.instrs.length === 2 && b.preds.length === 1 && isPlain(b)); b = b.succs[1]) {
    const [test, end] = [b.instrs.at(-2), b.instrs.at(-1)!];
    if (end.op !== "br" || test?.op !== "seq" || end.args[0] !== test.dst || uses[test.dst] !== 1) break;
    const [r, n] = [test.args[0], constants[test.args[1]]?.x];
    if (typeof n !== "number" || n !== (n | 0) || r !== (subject ??= r) || r === test.dst || cases.has(n)) break;
    cases.set(n, b);
  }
  return { subject: subject!, cases, otherwise: b };
}
