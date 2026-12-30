// Checks the emitted lines of each function that makes an owned object. Every build does, and a function that fails owns nothing.
//
// It shares no analysis with the planner, and no decision with the emitter:
// - Whatever makes an owned object is part of an instruction whose site allows just that.
// - The object is the result of that instruction, and not an operand of something else that it does.
// - Neither the object nor a new one that holds it is used after its drop, or is returned or stored where its owner is not.

import { FUNCTIONS, RUNTIME } from "../runtime";
import type { RegInstr } from "../ssa";
import { BOX } from "../words";
import type { IrInstr } from "./ir";
import { FIRST_FUNCTION, FOR_CALLER } from "./outline";
import { NO_PLAN, ownedStub, type Depth, type Plan, type Site } from "./owned";

type Line = number;
/** The lines of a function, which may be inlined in another. */
export interface Copy {
  id: number;
  start: Line;
  end: Line;
  outer?: Copy;
  /** If it has a plan: where each instruction begins, and where it ends. */
  steps?: [Line, RegInstr?][];
}
/** Of the functions of the runtime, by their ids. */
const NAMES: string[] = [];
for (const [name, { index }] of FUNCTIONS) NAMES[index + 1] = name.replace(/^part_/, "");
const OWNED = /^(all_)?owned_/;
const MAKES_OWNED = NAMES.map(name => OWNED.test(name));
/** The result of these holds their operands, and the first operand of those holds the others. */
const CONSTRUCTS = /^(owned_|roomy_)?(object|array|closure|cell|make)\d*$/;
const FILLS = /^(framed_.*|push|store)$/;
/** For each line. */
const MAX_STEPS = 200;
/** The function owns nothing then, but that need not be a mistake of the compiler. */
export const UNDECIDED = "cannot be followed";

/** What the emitter notes on the side. */
export class Ledger {
  copies: Copy[] = [];
  /** A large coroutine has its registers in its first operand. */
  hasSlots = false;
  /** The id of what is called, or the maker of what is in a frame or a box. */
  made = new Map<Line, number | string>();
  /** These copy a value that a test has just found to be a number. */
  numbers = new Set<Line>();
  /** And these one that it has found to be a string. */
  strings = new Set<Line>();
  /** The lines for a callee that is only guessed. A proof is of the callees that its object does get, so it fails the test for any other. */
  guesses: [start: Line, end: Line, onlyOperand?: Line][] = [];
  /** By the line of a slot, the bounds of the notes of the calls during which it is a root. One that is not confirmed is taken out. */
  lifetimes = new Map<Line, number[]>();
  open(id: number, start: Line, plan: Plan, outer?: Copy): Copy {
    return this.copies[
      this.copies.push({ id, start, end: start, outer, steps: plan === NO_PLAN ? undefined : [] }) - 1
    ];
  }
  call(line: Line, id: number) {
    if (id < FIRST_FUNCTION ? MAKES_OWNED[id] : FOR_CALLER.includes(id % 8, 1)) this.made.set(line, id);
  }
}

/** Returns what is wrong. */
export function checkDrops(
  lines: string[],
  { copies, made, hasSlots, numbers, strings, guesses, lifetimes }: Ledger,
  depth: Depth,
  planOf: (id: number, depth: Depth) => Plan,
  linkAt: (spelling: string) => string,
) {
  if (!made.size) return;
  const plans = new Map<Copy, Plan>();
  /** That of the call for which a function is inlined, if it owns some of the result. */
  function ownerOf({ id, start, outer }: Copy) {
    const site = outer && stepAt(outer, start).site;
    return site?.callee === id ? site : undefined;
  }
  function stepAt(copy: Copy, line: Line): { site?: Site; end: Line } {
    const { id, outer, steps = [] } = copy;
    let [low, high] = [0, steps.length];
    while (low < high)
      steps[(low + high) >> 1][0] <= line ? (low = ((low + high) >> 1) + 1) : (high = (low + high) >> 1);
    const i = steps[low - 1]?.[1] as IrInstr | undefined;
    const plan = i && plans.getOrInsertComputed(copy, () => planOf(id, outer ? (ownerOf(copy)?.result ?? 0) : depth));
    const site = plan?.sites.get(i!.dst);
    return { site: site?.index === i?.index ? site : undefined, end: steps[low]?.[0] };
  }

  let code: Code | undefined;
  for (const [line, what] of made) {
    let copy = copies.findLast(({ start, end }) => start <= line && line < end)!;
    const { site, end } = stepAt(copy, line);
    const owners = [site];
    for (; owners[0]?.home === "caller" && copy.outer; copy = copy.outer) owners.unshift(ownerOf(copy));
    const { home, isPruned } = owners[0] ?? {};
    const [isFramed, isVariant] = [typeof what === "string", +what >= FIRST_FUNCTION];
    const isPlanned =
      !!home &&
      (isFramed
        ? what === site!.maker &&
          !owners.some(site => site!.needsRegion) &&
          home ===
            (/^Slot/.test(lines[line]) || NAMES[+lines[line].split(" ")[2]] === "lend_frame" ? "frame" : "coroutine")
        : home !== "coroutine" &&
          (isVariant
            ? what === site!.callee! + FOR_CALLER[site!.result!]
            : NAMES[+what] === ownedStub(site!, NAMES[+what].replace(OWNED, ""))));
    const isOfOther = (n: Line) =>
      numbers.has(n) || (strings.has(n) && site!.kind !== "string" && site!.kind !== "other");
    const isBehindGuess = (n: Line, holder: Holder) =>
      guesses.some(
        ([from, to, only = holder]) => only === holder && from <= n && n < to && (line < from || line >= to),
      );
    const follow = (skips: (n: Line, holder: Holder) => boolean) => {
      code ??= new Code(lines, hasSlots, linkAt, lifetimes);
      return code.follow(line, end, isFramed, copy, home === "caller", skips);
    };
    let fault = !isPlanned ? "has no proof" : home !== "coroutine" && !isVariant && follow(isOfOther);
    if (!fault) continue;
    // The function fails either way. This only tells whether that is a mistake.
    if (isPlanned) fault = (!isPruned && follow((n, holder) => isOfOther(n) || isBehindGuess(n, holder))) || UNDECIDED;
    return fault === UNDECIDED ? fault : `the ${NAMES[+what] ?? what} of line ${line} ${fault}`;
  }
}

/** A line, or the complement of a variable. */
type Holder = number;
/** One that is SKIPPED has been no root during some call. */
const [FRESH, ALIVE, SKIPPED, DROPPED] = [0, 1, 2, 3];
/** The line of the room for the operands of one call. */
const SCRATCH = 2;
const NONE: number[] = [];
const TOP_OF_REGION = `Const i ${RUNTIME["&state.region"]}`;

class Code {
  #words: string[][];
  /** By line: what it reads, and the first line of its block. */
  #reads: Holder[][] = [];
  #blockOf: Line[] = [];
  /** By the last line of a block, and by the first. */
  #succs = new Map<Line, Line[]>();
  #preds = new Map<Line, Line[]>();
  /** A chain for each holder, from its last use. A link has a line, and the position of the one before. */
  #uses: number[] = [0];
  #lastUses: [ofLines: Int32Array, ofVariables: number[]];
  #setters: Line[][] = [];
  #live = new Map<Holder, Set<Line>>();
  /** The lines that put the top of the region back, with the variable that has it. */
  #drops = new Map<Line, Holder>();
  #tops: Set<Holder>;
  #steps: number;

  constructor(
    lines: string[],
    public hasSlots: boolean,
    public linkAt: (spelling: string) => string | undefined,
    public lifetimes: Ledger["lifetimes"],
  ) {
    this.#words = lines.map(line => line.split(" "));
    this.#steps = MAX_STEPS * lines.length;
    const starts: Line[] = [];
    for (let n = 0; n < lines.length; n++) if (this.#words[n][0] === "Block") starts[+this.#words[n][1]] = n;
    this.#lastUses = [new Int32Array(lines.length), []];
    let block = 0;
    this.#words.forEach((words, n) => {
      if (words[0] === "Block") block = n;
      this.#blockOf.push(block);
      for (const holder of (this.#reads[n] = readsOf(words))) {
        const [last, at] = [this.#lastUses[+(holder < 0)], holder < 0 ? ~holder : holder];
        last[at] = this.#uses.push(n, last[at] ?? 0) - 2;
      }
      if (words[0] === "Set") (this.#setters[+words[2]] ??= []).push(n);
      const succs = labelsOf(words)?.map(label => starts[Math.abs(+label)]);
      if (succs) this.#succs.set(n, succs);
      for (const to of succs ?? NONE) this.#preds.getOrInsert(to, []).push(block);
      const isDrop = words[0] === "Store" ? lines[+words[2]] === TOP_OF_REGION : this.#stubAt(n) === "drop_region";
      if (isDrop) this.#drops.set(n, this.#reads[this.#reads[n][0]][0]);
    });
    this.#tops = new Set(this.#drops.values());
  }
  #isPrimitive = (bits: string) => (isNaN(+bits) ? this.linkAt(bits)?.[0] === "s" : +bits < 16 || +bits >= BOX);
  #stubAt = (n: Line) => (this.#words[n][0] === "Invoke" && NAMES[+this.#words[n][2]]) || "";
  #settersOf = (holder: Holder) => (holder < 0 ? (this.#setters[~holder] ?? NONE) : [holder]);
  #usersOf(holder: Holder) {
    const users: Line[] = [];
    for (let at = this.#lastUses[+(holder < 0)][holder < 0 ? ~holder : holder]; at; at = this.#uses[at + 1])
      users.push(this.#uses[at]);
    return users.reverse();
  }
  /** The blocks at whose start it is. */
  #liveAt(holder: Holder) {
    return this.#live.getOrInsertComputed(holder, () => {
      const [live, first] = [new Set<Line>(), new Map<Line, Line>()];
      for (const n of this.#settersOf(holder)) first.getOrInsert(this.#blockOf[n], n);
      for (const n of this.#usersOf(holder)) if (!(first.get(this.#blockOf[n])! < n)) live.add(this.#blockOf[n]);
      for (const b of live) for (const p of this.#preds.get(b) ?? NONE) if (!first.has(p)) live.add(p);
      return ((this.#steps -= live.size), live);
    });
  }
  /** Whether that top was noted before this line, and is put back after it. */
  #isInScope(top: Holder, n: Line) {
    for (; ; n++, this.#steps--) {
      if (this.#reads[n].includes(top)) return true;
      if (this.#words[n][0] === "Set" && ~this.#words[n][2] === top) return false;
      if (this.#succs.has(n)) return this.#succs.get(n)!.some(b => this.#liveAt(top).has(b));
    }
  }
  /** The object that an address belongs to. */
  #rootOf(n: Line): Line {
    return /^(Add|Trunc|ZExt32|Load(Cell|Slots|Data)?)$/.test(this.#words[n][0]) ? this.#rootOf(this.#reads[n][0]) : n;
  }

  /** "end" is that of the instruction which makes it. "isOfOther" tells the lines behind a test that it fails. */
  follow(
    maker: Line,
    end: Line,
    isFramed: boolean,
    owner: Copy,
    isForCaller: boolean,
    isOfOther: (n: Line, holder: Holder) => boolean,
  ) {
    const [queue, seen] = [[] as [Holder, Line, state: number, above: number][], new Set<number>()];
    // A bit for each top that has been noted again since, and so lies above the object.
    let [above, bits] = [0, undefined as Map<Holder, number> | undefined];
    const go = (holder: Holder, n: Line, state: number) =>
      seen.size < seen.add(4 * (holder * this.#words.length + n) + state + (above && above * 2 ** 44)).size &&
      queue.push([holder, n, state, above]);
    const goBehind = (holder: Holder, n: Line, state: number) => {
      const succs = this.#succs.get(n);
      if (!succs) return go(holder, n + 1, state);
      for (const to of holder === n ? succs.slice(0, 1) : succs)
        if (this.#liveAt(holder).has(to)) go(holder, to, state);
    };
    const bounds = this.lifetimes.get(maker);
    const isSkippedAt = (note: number) => bounds!.findLastIndex(bound => bound <= note) % 2 !== 0;
    goBehind(maker, maker, FRESH);
    for (let [holder, n, state, noted] of queue)
      for (above = noted; n !== holder; n++) {
        const [[op, , variable], reads, stub] = [this.#words[n], this.#reads[n], this.#stubAt(n)];
        if (--this.#steps < 0) return UNDECIDED;
        if (state === FRESH && (n >= end || n <= maker)) state = ALIVE;
        if (!isFramed && op === "Set" && this.#tops.has(~variable) && this.#isInScope(~variable, maker))
          above |= (bits ??= new Map()).getOrInsert(~variable, bits.size < 8 ? 1 << bits.size : 0);
        const top = isFramed ? undefined : this.#drops.get(n);
        if (isFramed ? n === maker : top && !(above & bits?.get(top)!) && this.#isInScope(top, maker)) state = DROPPED;
        if (owner.outer && (n < owner.start || n >= owner.end)) state = DROPPED;
        if (bounds && op === "Invoke" && state < SKIPPED && isSkippedAt(+this.#words[n][3])) state = SKIPPED;
        if (reads.includes(holder) && stub !== "drop_framed" && !isOfOther(n, holder)) {
          // The address of a record is the low half of its value.
          const isHalf = state !== FRESH && (op === "Trunc" || op === "ZExt32");
          const isCopy = op === "Get" || op === "Set" || op === "Add" || isHalf;
          if (isCopy) go(op === "Set" ? ~variable : n, n + 1, state);
          else if (state === DROPPED) return `is used at line ${n}, after its drop`;
          else if (state === SKIPPED) this.lifetimes.delete(maker);
          if (op === "Return" && !isForCaller) return `is returned at line ${n}`;
          const isFilled = (FILLS.test(stub) || stub === "flatten") && !reads.includes(holder, 1);
          const isStored = op === "Store" ? reads[0] === holder && holder !== SCRATCH : FILLS.test(stub) && !isFilled;
          if (state === FRESH && (isStored || (op === "Invoke" && !isFilled))) return `is an operand at line ${n}`;
          if (CONSTRUCTS.test(stub)) goBehind(n, n, ALIVE);
          if (isStored) {
            const root = this.#rootOf(reads[+(op === "Store")]);
            const [kind, , number] = this.#words[root];
            // A store into a primitive is never reached.
            if (kind === "Const" ? this.#isPrimitive(number) : kind === "Get" && number === "0" && this.hasSlots)
              continue;
            if (kind === "Const" || (kind === "Get" && +number < 6 && !isForCaller)) return `is kept at line ${n}`;
            const copies = this.#usersOf(root).flatMap(use =>
              this.#words[use][0] === "Set" ? ~this.#words[use][2] : [],
            );
            for (const one of kind === "Get" ? [root, ~number] : [root, ...copies]) goBehind(one, n, ALIVE);
          }
        }
        if (op === "Set" ? ~variable === holder : op === "Invoke" && holder === SCRATCH) break;
        if (this.#succs.has(n) && (goBehind(holder, n, state), true)) break;
      }
  }
}
function readsOf(words: string[]): Holder[] {
  switch (words[0]) {
    case "Get":
      return [~words[2]];
    case "Invoke":
      return words.filter((word, n) => n > 5 && word && word !== "-").map(Number);
    case "Const":
    case "Block":
    case "Jump":
    case "Mark":
    case "Slot":
    case "Parameters":
      return NONE;
    case "Set":
    case "Branch":
    case "Switch":
      return [+words[1]];
  }
  if (words[0].startsWith("Load")) return [+words[words.length - 3]];
  return words.length > 2 ? [+words[1], +words[2]] : words.length > 1 ? [+words[1]] : NONE;
}
/** If the line ends its block. */
function labelsOf(words: string[]) {
  const op = words[0];
  if (op === "Invoke") return words[4] === "0" ? undefined : words.slice(4, 6);
  if (op === "Switch") return words.filter((_, n) => n && n % 2 === 0);
  return op === "Jump"
    ? [words[1]]
    : op === "Branch"
      ? words.slice(2)
      : op === "Return" || op === "Oops"
        ? []
        : undefined;
}
