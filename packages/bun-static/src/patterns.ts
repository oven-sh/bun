// Translates the patterns that are known during the build from the instructions of regexp.js to procedures.
import {
  NO,
  OOPS,
  YES,
  add,
  and,
  below,
  bitAnd,
  bitXor,
  call,
  choose,
  eq,
  ge,
  goto,
  gt,
  int,
  label,
  likely,
  loop,
  low,
  lt,
  ne,
  not,
  once,
  or,
  parameter,
  ret,
  select,
  seq,
  set,
  shl,
  shr,
  sub,
  unlikely,
  unsigned,
  variable,
  when,
  type Code,
  type Node,
  type Operand,
  type Procedure,
} from "./lir";
import {
  byteAt,
  charactersOf,
  isWide,
  lengthOf,
  load,
  max,
  min,
  native,
  place,
  register,
  state,
  store,
} from "./primitives";
import { RUNTIME } from "./runtime";

import type { Image } from "./image";

// In the order of regexp.js and text.h.
const [
  MATCH,
  CHAR,
  RUN,
  FORK,
  FORK_LAZY,
  JUMP,
  SAVE,
  UNSET,
  PROGRESS,
  START,
  END,
  BOUNDARY,
  BACKREF,
  LOOK,
  PEEK,
  STEP,
  POINT,
  TICK,
] = Array(18).keys();
/** The other patterns are interpreted, which tests cannot get to with few of them. */
const MAX_TOTAL_INSTRUCTIONS = +(process.env.BUN_STATIC_MATCHER_BUDGET ?? 30000);
/** Those that a profile has seen at work may have so many times that. */
const PROFILED_FACTOR = 4;

/** As `re_end`. */
const endOf = (code: Int32Array) => code.length - 1 - (code.at(-3)! && (code.at(-3)! + 5) >> 1);
/** Saved profiles know a pattern by this: its instructions and a word of 0. As `record_search`. */
export const hashOfPattern = (code: Int32Array) => Bun.hash.crc32(code.slice(0, endOf(code) + 1).fill(0, -1));
const sizeAt = (code: Int32Array, pc: number) =>
  code[pc] === RUN || code[pc] === POINT ? code[pc + 1] : code[pc] === LOOK ? 3 : 2;
/** In words. */
const [BITS_ONLY, SHARED, MIN_SHARED] = [12, 13, 16];
/**
 * A class like \p{L} takes kilobytes each time. In this copy of a code, such a set has the address of its equal in place of its ranges.
 * One of Latin-1 needs none. The source that it may end in is the address of a string too, which the sign of its flags says.
 */
export function withSharedSets(code: Int32Array, addressOf: (shared: Int32Array | string) => number) {
  const storedSize = (pc: number, size = sizeAt(code, pc)) =>
    size <= BITS_ONLY ? size : code[pc + size - 1] < 256 ? BITS_ONLY : size >= MIN_SHARED ? SHARED : size;
  const [end, moved] = [endOf(code), new Map<number, number>()];
  let size = 1;
  for (let pc = 1; pc < end; pc += sizeAt(code, pc)) (moved.set(pc, size), (size += storedSize(pc)));
  const source = Buffer.from(code.buffer, code.byteOffset + 4 * end, 2 * code.at(-3)!).toString("utf16le");
  if (size === end && !source) return code;
  const rest = source ? [addressOf(source), 2, code.at(-2)! | (1 << 31), code.at(-1)!] : code.subarray(end);
  const copy = new Int32Array(size + rest.length);
  ((copy[0] = code[0]), copy.set(rest, size));
  for (const [pc, at] of moved) {
    const words = code.subarray(pc, pc + sizeAt(code, pc));
    copy.set(words.subarray(0, storedSize(pc)), at);
    if (words.length > BITS_ONLY) copy[at + 1] = storedSize(pc);
    if (storedSize(pc) === SHARED) copy[at + BITS_ONLY] = addressOf(words);
    if ([FORK, FORK_LAZY, JUMP, LOOK, PEEK].includes(code[pc])) copy[at + 1] = moved.get(pc + code[pc + 1])! - at;
  }
  return copy;
}
const overlap = (a: number[], b: number[]) =>
  a.some((lo, i) => !(i & 1) && b.some((from, j) => !(j & 1) && from <= a[i + 1] && lo <= b[j + 1]));

function without(ranges: number[], others: number[]) {
  for (let n = 0; n < others.length; n += 2) {
    const rest: number[] = [];
    for (let i = 0; i < ranges.length; i += 2) {
      if (ranges[i] < others[n]) rest.push(ranges[i], Math.min(ranges[i + 1], others[n] - 1));
      if (ranges[i + 1] > others[n + 1]) rest.push(Math.max(ranges[i], others[n + 1] + 1), ranges[i + 1]);
    }
    ranges = rest;
  }
  return ranges;
}
/** Of the UTF-16 units from `first` on. */
function bitsOf(ranges: number[], first: number, count: number) {
  const bits = new Uint8Array((count + 7) >> 3);
  for (let n = 0; n < ranges.length; n += 2)
    for (let c = ranges[n] - first, last = ranges[n + 1] - first; c <= last; c = (c | 7) + 1)
      bits[c >> 3] |= (255 << (c & 7)) & (255 >> (7 - (Math.min(last, c | 7) & 7)));
  return bits;
}
/** For each high byte the number of its 32 bytes of bits, and then those. */
function blocksOf(ranges: number[]) {
  const [bits, blocks] = [Buffer.from(bitsOf(ranges, 0, 65536).buffer), new Map<string, number>()];
  const numberOf = (n: number) => blocks.getOrInsert(bits.toString("latin1", 32 * n, 32 * n + 32), blocks.size);
  return [...Array(256).keys().map(numberOf), ...Buffer.from([...blocks.keys()].join(""), "latin1")];
}

const hasWide = (run: number[]) => run.length > 12 && run.at(-1)! > 255;

const NEWLINES = [10, 10, 13, 13, 0x2028, 0x2029];
const WORD = [48, 57, 65, 90, 95, 95, 97, 122];
/** So many characters are tested one by one before `re_skip` takes over. */
const SHORT_RUN = 6;
/** A loop of alternatives is often left after a few rounds, which take less time than a call. */
const FEW_ROUNDS = 16;
/** Before Yarr takes over, a search may go 2^8 rounds for each character, each instruction and 512 more. As `re_interpret`. */
const [BUDGET_SHIFT, BUDGET_BASE] = [8, 512];
/** Yarr is asked what a match needs much earlier in a long text: after 2^4 rounds for each character, and half of the rest. */
const EARLY_SHIFT = 4;
/** Going back into a run takes about as long as eight rounds of a group, and one round as long as 2^3 characters of a run. */
const [RETRY_COST, RUN_SHIFT] = [8, 3];
/** The same for a run that is read in chunks or has a bound, and for a reference to a group. */
const CHEAP_SHIFT = 8;
/** With more places to go back to, the ways between two rounds multiply, so each return is paid for. */
const FEW_CHOICES = 2;
/** So many runs of a pattern remember where they have failed. */
const MAX_KEPT = 3;
/** A run of up to so many characters costs nothing. */
const FREE_RUN = 32;
/** How far a search goes back from the end. See `tail`. */
const MAX_TAIL = 32;

const PARAMETERS = ["s", "first", "sticky"].map(name => parameter(name));
const [s, first, sticky] = PARAMETERS;
const [from, last, at, top, data, length, lowest, limit, entry, tried, budget, patience, tailStart] =
  "from last at top data length lowest limit entry tried budget patience tailStart"
    .split(" ")
    .map(name => variable(name));
const advance = set(at, add(at, 1));
const isEarly = variable("isEarly");
/** The end of a stretch, and in the upper half its start. */
const failedStretch = (run: number) => variable(`failed${run}`);
const findEntry = set(entry, add(load(state("re_stack")), shl(top, 2)));
const word = (n: number) => place("i32", entry, 4 * n, "backtracking");
/** As re_max_stack of text.h. */
const maxStack = (flags: number) => 2 ** ((flags >> 26) & 1 ? 27 : 21);
const pushEntry = (giveUp: Code, ...words: Operand[]): Code => [
  when(unlikely(gt(add(top, 3), load(state("re_stack.capacity")))), [
    giveUp,
    native("vector_grow", RUNTIME["&state.re_stack"]),
  ]),
  findEntry,
  words.map((value, n) => store(word(n), value)),
  set(top, add(top, 3)),
];

/** What has to come next: one of these characters, or if `ends`, the end of the text. */
interface Next {
  ranges: number[];
  ends: boolean;
}

/** Facts about the instructions of one pattern. */
class Program {
  positions: number[] = [];
  /** The instructions that not every match passes exactly once. */
  conditional = new Set<number>();
  refersBack = false;
  /** Where a round of a repetition ends. */
  #rounds?: number[];
  #next = new Map<number, Next | undefined>();

  constructor(public code: Int32Array) {
    const end = endOf(code);
    for (let pc = 1 + code[2], until = 0; pc < end; pc += sizeAt(code, pc)) {
      this.positions.push(pc);
      if (pc < until) this.conditional.add(pc);
      until = Math.max(until, ...this.successors(pc));
      this.refersBack ||= code[pc] === BACKREF;
    }
  }

  /** Past a lookaround, not into it. */
  successors(pc: number) {
    const [op, x] = [this.code[pc], this.code[pc + 1]];
    if (op === FORK || op === FORK_LAZY || op === PEEK) return [pc + 2, pc + x];
    return op === MATCH ? [] : [pc + (op === JUMP || op === LOOK ? x : sizeAt(this.code, pc))];
  }

  ranges(pc: number) {
    return this.code[pc] === CHAR
      ? [this.code[pc + 1], this.code[pc + 1]]
      : [...this.code.subarray(pc + 12, pc + this.code[pc + 1])];
  }

  /** Undefined if anything may come. `isInside` says that this is not the start of the text. */
  next(start: number, isInside = false): Next | undefined {
    return this.#next.getOrInsertComputed(isInside ? -start : start, () => this.#findNext(start, isInside));
  }

  /** The forks of `a|b|c` from this one on, and then its last alternative. */
  alternatives(pc: number) {
    const all = [pc];
    while (this.code[pc] === FORK || this.code[pc] === PEEK) all.push((pc += this.code[pc + 1]));
    return all;
  }

  #findNext(start: number, isInside: boolean): Next | undefined {
    const { code } = this;
    const next: Next = { ranges: [], ends: false };
    const seen = new Set([start]);
    for (const pc of seen) {
      const op = code[pc];
      if (op === MATCH || op === BACKREF || op === STEP) return;
      if (op === CHAR || op === RUN || op === POINT) next.ranges.push(...this.ranges(pc));
      if (op === POINT) next.ranges.push(0xd800, 0xdbff);
      if (op === END) ((next.ends = true), next.ranges.push(...(code[pc + 1] ? NEWLINES : [])));
      else if (
        op !== CHAR &&
        op !== POINT &&
        !(op === RUN && code[pc + 2]) &&
        !(op === START && isInside && !code[pc + 1])
      )
        for (const to of this.successors(pc)) seen.add(to);
    }
    return next;
  }

  /** The characters of the matches that start inside of the text, if each of those goes on to its end, as in `^ +| +$`. */
  tail() {
    const { code } = this;
    const ranges: number[] = [];
    const seen = new Set([this.positions[0]]);
    for (const pc of seen) {
      const op = code[pc];
      if (op === MATCH || op === BACKREF || op === STEP || ranges.length > 256) return;
      if (op === CHAR || op === RUN || op === POINT) ranges.push(...this.ranges(pc));
      if (op === POINT) ranges.push(0xd800, 0xdfff);
      if ((op !== START && op !== END) || code[pc + 1]) for (const to of this.successors(pc)) seen.add(to);
    }
    return ranges;
  }

  /** Sets that include the first characters of each match, of which there are that many. */
  prefix(count: number, wide: boolean) {
    const { code } = this;
    const sets: number[][] = Array.from({ length: count }, () => []);
    const seen = new Set([this.positions[0] * count]);
    for (const state of seen) {
      const [pc, at] = [Math.floor(state / count), state % count];
      if ([MATCH, BACKREF, STEP].includes(code[pc]) || (wide && code[pc] === POINT)) return;
      const width = +(code[pc] === CHAR || code[pc] === POINT);
      const [least, most] = code[pc] === RUN ? code.subarray(pc + 2) : [width, width];
      for (let n = 0; n <= most && at + n < count; n++) {
        if (n < most) sets[at + n].push(...this.ranges(pc));
        if (n >= least) for (const to of this.successors(pc)) seen.add(to * count + at + n);
      }
    }
    return sets;
  }

  /** The first instruction that may take more or fewer units, and how many come before it. As `re_first_choice`. */
  firstChoice() {
    const { code } = this;
    for (let pc = this.positions[0], offset = 0; ; pc = this.successors(pc)[0])
      if (code[pc] === CHAR) offset++;
      else if (code[pc] === RUN && code[pc + 2] === code[pc + 3] && offset + code[pc + 2] < 2 ** 29)
        offset += code[pc + 2];
      else if (![SAVE, START, END, BOUNDARY, LOOK, TICK].includes(code[pc])) return [pc, offset];
  }

  /** As in `.*?`, or in `.*` for code points. */
  repeatsSet(pc: number) {
    const [op, , inner, size, least, most] = this.code.subarray(pc);
    const isSet = (inner === RUN || inner === POINT) && least === 1 && most === 1;
    const [next, by] = this.code.subarray(pc + 2 + size);
    return (op === FORK || op === FORK_LAZY) && isSet && next === JUMP && by === -2 - size;
  }

  /** Whether each end of this run has failed for good by the time that it is entered again. */
  failsForGood(pc: number) {
    const { code } = this;
    this.#rounds ??= this.positions.filter(at => code[at] === PROGRESS || (code[at] === JUMP && code[at + 1] < 0));
    const isAround = (at: number) => at > pc && (code[at] === PROGRESS || at + code[at + 1] <= pc);
    return !this.refersBack && !this.#rounds.some(isAround);
  }

  /** Whether it takes exactly one UTF-16 unit. */
  isSingle(pc: number) {
    return this.code[pc] === CHAR || (this.code[pc] === RUN && this.code[pc + 2] === 1 && this.code[pc + 3] === 1);
  }

  /** The units that only lead from behind this set around its loop and through it again, as most do in `(?:[^"]|"")*`. */
  idle(set: number) {
    const { code } = this;
    const others = code[set] === POINT ? [0xd800, 0xdfff] : [];
    let [pc, steps] = [set + sizeAt(code, set), 0];
    for (; pc !== set && steps < 32; steps++) {
      const [op, far] = [code[pc], pc + code[pc + 1]];
      if (op === JUMP && (pc = far)) continue;
      if (pc > set || (op === LOOK ? code[pc + 2] : op !== FORK && op !== FORK_LAZY && op !== PEEK)) return [];
      const [taken, other] = op === LOOK ? [far, pc + 3] : set < far ? [pc + 2, far] : [far, pc + 2];
      // If the rest cannot fail, nothing goes back to before the last round.
      const endsSurely = op === FORK && other === far && code[far - 1] === pc - far + 2 && this.cannotFail(far);
      const next = endsSurely ? { ranges: [] } : this.next(other, true);
      if (!next || others.length + next.ranges.length > 256) return [];
      (others.push(...next.ranges), (pc = taken));
    }
    return pc === set ? without(this.ranges(set), others) : [];
  }

  cannotFail(pc: number): boolean {
    for (const { code } = this; code[pc] !== MATCH; pc = this.successors(pc).at(-1)!)
      if (![SAVE, UNSET, TICK, JUMP, FORK, PEEK, FORK_LAZY].includes(code[pc]) && (code[pc] !== RUN || code[pc + 2]))
        return false;
    return true;
  }

  /** The fewest characters of a match, and the most that can lie between its start and the end of the text. */
  lengths() {
    const { code } = this;
    const known = new Map<number, number[]>();
    for (const pc of this.positions.toReversed()) {
      const op = code[pc];
      const own =
        op === CHAR
          ? [1, 1]
          : op === RUN
            ? [code[pc + 2], code[pc + 3]]
            : op === POINT
              ? [1, 2]
              : [0, op === BACKREF ? Infinity : 0];
      const rest =
        op === MATCH ? [[0, Infinity]] : this.successors(pc).map(to => known.get(to) ?? [Infinity, Infinity]);
      known.set(pc, [
        own[0] + Math.min(...rest.map(r => r[0])),
        op === END && !code[pc + 1] ? 0 : own[1] + Math.max(...rest.map(r => r[1])),
      ]);
    }
    return known.get(this.positions[0])!;
  }

  /** Whether it has few choices, and either little to do at each start or few starts. */
  isSimple() {
    const { code, positions } = this;
    let choices = 0;
    for (const pc of positions) {
      const [now, later] = this.successors(pc);
      const isRun = code[pc] === RUN && code[pc + 2] < code[pc + 3];
      if (!isRun && !later) continue;
      const [a, b] = [isRun ? this.ranges(pc) : this.next(now)?.ranges, this.next(later ?? now)?.ranges];
      const isAmbiguous = a && b ? overlap(a, b) : !this.cannotFail(later ?? now);
      if (isAmbiguous && (choices += isRun ? 3 : 1) > 4) return false;
    }
    if (choices && positions.some(pc => this.successors(pc).some(to => to <= pc))) return false;
    if (positions.length <= (choices ? 4 : 8)) return true;
    const start = this.next(positions[0], true);
    return positions.length <= 80 && (start?.ranges.length === 0 || this.lengths()[1] <= 32);
  }
}

/** Each pattern gets a procedure for Latin-1, which hands wide strings on to a second one. */
/** What it needs of an image. Each returns an address, or what stands for one. */
export type Tables = Record<"array" | "bytes" | "dataOf", (values: any) => any> & {
  lengthOfCode?(code: Int32Array): number;
};

/** In parts, this is in front of the flags of a literal whose matches do not show in `RegExp.$1`. See static_tier/builtins.h. */
export const QUIET = "q";

export class Patterns {
  names = new Map<Int32Array, string>();
  /** Those that no automaton would beat, and so need not pass a gate of static_tier/races.h. */
  simple = new Map<Int32Array, string>();
  procedures: Procedure[] = [];
  #tables = new Map<string, number>();

  static of(image: Image) {
    const { objects, snapshot } = image.plan.inference;
    const Pattern = snapshot.prelude("Pattern");
    const codes = [...objects.keys()].flatMap((o: any) => (o instanceof Pattern && !o.error ? [o.code] : []));
    return new Patterns(image, image.plan.options.without.includes("patterns") ? [] : codes, snapshot.prelude("runOf"));
  }
  constructor(
    private image: Tables,
    codes: Int32Array[],
    private runOf: (ranges: number[]) => number[],
    longest = Infinity,
    /** These come first. */
    busy = new Set<Int32Array>(),
    isProfiled = false,
  ) {
    let total = 0;
    const chosen = new Map<Int32Array, Program>();
    for (const code of codes.toSorted((a, b) => +busy.has(b) - +busy.has(a) || a.length - b.length)) {
      const most = MAX_TOTAL_INSTRUCTIONS * (isProfiled && busy.has(code) ? PROFILED_FACTOR : 1);
      if (total > most) break;
      const program = new Program(code);
      if (busy.has(code) && total + program.positions.length > most) continue;
      if (program.positions.length > longest || (total += program.positions.length) > most) continue;
      chosen.set(code, program);
    }
    // In the order of the source, since those of one module tend to run together.
    for (const code of new Set(codes)) {
      const program = chosen.get(code);
      if (!program) continue;
      const name = `pattern${this.names.size}`;
      this.names.set(code, name);
      if (program.isSimple()) this.simple.set(code, name);
      const ifWide = when(unlikely(isWide(s)), [call(`wide_${name}`, PARAMETERS, at), ret(at)]);
      this.procedures.push(
        {
          name,
          params: PARAMETERS,
          body: seq(ifWide, this.#matcher(program, false)),
          inline: program.positions.length <= 5 ? undefined : false,
        },
        { name: `wide_${name}`, params: PARAMETERS, body: this.#matcher(program, true), inline: false },
      );
    }
  }

  /** For `re_adopt`. */
  list() {
    const entries = this.names.keys().flatMap(code => [endOf(code), this.image.dataOf(code), code.length - 1]);
    return this.#table([...entries, 0], "array");
  }

  #table(values: number[], how: "bytes" | "array" = "bytes") {
    return this.#tables.getOrInsertComputed(how + values, () => this.image[how](values));
  }

  /** Whether a unit is among sorted ranges, none of which has any of Latin-1. */
  #isInWide(ranges: number[], c: Node): Node {
    const within = (lo: number, hi: number) => (lo === hi ? eq(c, lo) : below(sub(c, lo), hi - lo + 1));
    if (ranges.length <= 4) return or(NO, ...ranges.flatMap((lo, n) => (n & 1 ? [] : within(lo, ranges[n + 1]))));
    const [lo, hi] = [ranges[0], ranges.at(-1)!];
    const table = this.#tables.getOrInsertComputed(`wide${ranges}`, () =>
      this.image.bytes(hi - lo < 2048 ? [...bitsOf(ranges, lo, hi - lo + 1)] : blocksOf(ranges)),
    );
    const byte = (n: Node) => low(load(place("u8", unsigned(n), table, "constant")));
    const hasBit = (index: Node, n: Node) => ne(bitAnd(shr(byte(index), bitAnd(n, 7)), 1), 0);
    return hi - lo < 2048
      ? and(within(lo, hi), hasBit(shr(sub(c, lo), 3), sub(c, lo)))
      : hasBit(add(shl(add(byte(shr(c, 8)), 8), 5), bitAnd(shr(c, 3), 31)), c);
  }

  #matcher(program: Program, wide: boolean): Node {
    const { code, positions } = program;
    const runOf = (ranges: number[]): number[] =>
      this.runOf(wide ? ranges : ranges.filter((_, n) => ranges[n & ~1] < 256).map(c => Math.min(c, 255)));
    const has = (run: number[], c: number) => (run[4 + (c >> 5)] >> c) & 1;
    const unit = (n: Node) => low(load(place(wide ? "u16" : "u8", add(data, shl(n, +wide)), 0, "text")));
    const isIn = (ranges: number[], n = at): Node => {
      const run = runOf(ranges);
      const [lo, hi, more] = run.slice(12);
      if (more === undefined)
        return lo === undefined ? NO : lo === hi ? eq(unit(n), lo) : below(sub(unit(n), lo), hi - lo + 1);
      const isInWide = (c: Node) => this.#isInWide(without(run.slice(12), [0, 255, 0x10000, Infinity]), c);
      if (lo > 255) return once(unit(n), isInWide);
      const table = this.#tables.getOrInsertComputed(`${run.slice(4, 12)}`, () =>
        this.#table(Array.from({ length: 256 }, (_, c) => has(run, c))),
      );
      return once(unit(n), c =>
        wide ? choose(likely(below(c, 256)), byteAt(table, unsigned(c)), isInWide(c)) : byteAt(table, unsigned(c)),
      );
    };
    const comes = (next?: Next) => (next ? choose(lt(at, length), isIn(next.ranges), +next.ends) : YES);
    /** A run of a set with so many characters of Latin-1 is read in chunks. */
    const minChunked = wide ? 200 : 40;
    const isChunked = (run: number[]) => [...Array(256).keys()].filter(c => has(run, c)).length >= minChunked;
    /** Advances while the characters are in the set, or else while they are not. */
    const skip = (ranges: number[], inside: boolean, end: Node, mayBeLong: boolean, mayStopEarly = false): Code => {
      const holds = inside ? isIn(ranges) : not(isIn(ranges));
      const run = runOf(ranges);
      const rows = Array.from({ length: 48 }, (_, n) => (n < 32 ? 0 : 1 << (n & 7)));
      let count = 0;
      // In a wide text, 255 stands for all that are above it too.
      const passesRest = !wide || (inside ? run.at(-2)! <= 255 && run.at(-1)! >= 0xffff : !hasWide(run));
      for (let c = 0; c < 256; c++)
        if (has(run, c) === +inside && (c < 255 || passesRest))
          ((rows[(c & 15) + 16 * (c >> 7)] |= 1 << ((c >> 4) & 7)), count++);
      if (!mayBeLong || count < minChunked) return [set(limit, end), loop(and(lt(at, limit), holds), advance)];
      if (mayStopEarly)
        return [
          set(limit, min(end, add(at, FEW_ROUNDS))),
          loop(and(lt(at, limit), holds), advance),
          when(
            unlikely(and(eq(at, limit), lt(add(at, 16), end))),
            set(at, native(wide ? "re_skip_wide" : "re_skip", this.#table(rows), data, at, end)),
          ),
        ];
      if (wide) {
        const isWorthIt = and(lt(add(at, 16), limit), passesRest ? YES : below(unit(at), 255));
        const leap = set(at, native("re_skip_wide", this.#table(rows), data, at, limit));
        return [set(limit, end), loop(and(lt(at, limit), holds), advance, when(isWorthIt, leap))];
      }
      const rest = set(at, native("re_skip", this.#table(rows), data, at, end));
      if (count > 200) return when(and(lt(at, end), holds), [advance, when(lt(at, end), rest)]);
      return [
        set(limit, min(end, add(at, SHORT_RUN))),
        loop(and(lt(at, limit), holds), advance),
        when(unlikely(and(eq(at, limit), lt(at, end))), rest),
      ];
    };

    const resumed = new Set<string>();
    /** Those that are open. `start` gets its code once it is known whether the body pushes anything. */
    const looks: { pc: number; start: Code[]; pushes: number }[] = [];
    const stacked: number[] = [];
    let pushes = 0;
    let hasLooked = false;
    /** In the instructions so far. A lookaround does, even without an entry on the stack. */
    const goesBack = () => resumed.size > 0 || hasLooked;
    const fail = () => goto(looks.length ? `F${looks.at(-1)!.pc}` : "fail");
    /** Where anything but the instruction in front leads. */
    const targets = new Set(
      positions.flatMap(pc =>
        [FORK, FORK_LAZY, PEEK, JUMP, LOOK].includes(code[pc])
          ? program.successors(pc).flatMap(to => [to, to + sizeAt(code, to)])
          : [],
      ),
    );
    const merged = new Set<number>();
    /** The runs whose last long stretch is kept, each with its lookaround. */
    const kept = new Map<number, number | undefined>();
    const dispatched = new Set<number>();
    /** The registers that a failed attempt may leave set. */
    const stale = new Set<number>();
    const hasLoop = code.at(-3) !== 0 && positions.some(pc => code[pc] === JUMP && code[pc + 1] < 0);
    const giveUp = () => hasLoop && when(gt(top, maxStack(code.at(-2)!)), [set(isEarly, 0), goto("limit")]);
    const push = (name: string, position = at, ...end: Node[]) => (
      pushes++,
      pushEntry(giveUp(), [...resumed.add(name)].indexOf(name), position, ...end)
    );
    const expect = (condition: Node) => when(not(condition), fail());
    const moveTo = (position: Node) => [set(at, position), expect(ge(at, 0))];
    // If a pattern fails whose first choice is a repetition, it does from wherever it gets into that repetition again.
    const [lead, leadOffset] = program.firstChoice();
    const skipsLead =
      !program.refersBack && (code[lead] === RUN ? code[lead + 3] === 2 ** 29 : program.repeatsSet(lead));
    const start = program.next(positions[0], true);
    const isAnchored = start && !start.ends && !start.ranges.length;
    const spend = (cost: Operand) => [set(budget, sub(budget, cost)), when(unlikely(lt(budget, 0)), goto("limit"))];
    const spendSince = (begin: Node) =>
      when(unlikely(gt(sub(at, begin), FREE_RUN)), spend(shr(sub(at, begin), RUN_SHIFT)));
    /** These are only filled in if an attempt can go back. */
    const ticks = new Map<Code[], Code>();
    const tick = (payment: Code = spend(1), place: Code[] = []) => (ticks.set(place, payment), place);
    /** Yarr would be slower at this, unless it can skip it. So it costs less once Yarr has been asked. */
    const spendCheaply = (begin: Node) =>
      when(
        unlikely(gt(sub(at, begin), 1 << CHEAP_SHIFT)),
        when(ne(isEarly, 0), spend(shr(sub(at, begin), RUN_SHIFT)), spend(shr(sub(at, begin), CHEAP_SHIFT))),
      );
    const cheapTicks = new Set<Code[]>();
    const tickCheaply = (payment: Code, place = tick(payment)) => (cheapTicks.add(place), place);

    /** The rounds that are skipped cost as much as others. The jump back that follows tests the budget. */
    const goAround = (pc: number): Code => {
      const idle = code[pc] === CHAR ? [] : program.idle(pc);
      if (!idle.length) return false;
      const rounds = skip(idle, true, length, true, true);
      return [tick(set(budget, add(budget, at))), rounds, tick(set(budget, sub(budget, at)))];
    };
    /** Single units in a row share a test of the length, and characters a comparison. */
    const row = (start: number): Code => {
      const all = [start];
      for (let pc = start; all.length < 64 && program.isSingle((pc += sizeAt(code, pc))) && !targets.has(pc);)
        (all.push(pc), merged.add(pc));
      const tests = [expect(lt(add(at, all.length - 1), length))];
      for (let n = 0, count; n < all.length; n += count) {
        const fits = (pc?: number) => !!pc && code[pc] === CHAR && code[pc + 1] < (wide ? 65536 : 256);
        count = !fits(all[n]) || !fits(all[n + 1]) ? 1 : !wide && fits(all[n + 2]) && fits(all[n + 3]) ? 4 : 2;
        const value = all.slice(n, n + count).reduceRight((rest, pc) => (rest << (8 << +wide)) | code[pc + 1], 0);
        const units = place(count << +wide === 4 ? "i32" : "u16", add(data, shl(at, +wide)), n << +wide, "text");
        tests.push(expect(count > 1 ? eq(low(load(units)), value) : isIn(program.ranges(all[n]), add(at, n))));
      }
      return [tests, set(at, add(at, all.length))];
    };

    const instruction = (pc: number): Code => {
      const [op, x, least] = code.subarray(pc, pc + 3);
      // Nothing depends on where a lookaround ends.
      const most = op === RUN && looks.length && code[pc + x] === MATCH ? least : code[pc + 3];
      switch (op) {
        case MATCH: {
          const look = looks.pop();
          if (look === undefined) return [store(register(1), at), store(register(0), from), ret(from)];
          const [saved, isStacked] = [variable(`look${look.pc}`), pushes > look.pushes];
          const [matched, failed] = code[look.pc + 2] ? [goto(`L${pc + 2}`), fail()] : [fail(), goto(`L${pc + 2}`)];
          if (isStacked) stacked.push(look.pc);
          look.start.push(
            isStacked
              ? [when(not(comes(program.next(look.pc + 3))), goto(`M${look.pc}`)), set(saved, top), push(`M${look.pc}`)]
              : set(saved, at),
          );
          return [
            isStacked ? [set(top, saved), findEntry, set(at, load(word(1)))] : set(at, saved),
            [...kept].map(([run, around]) => around === look.pc && set(failedStretch(run), 0)),
            matched,
            label(`F${look.pc}`),
            isStacked ? goto("fail") : set(at, saved),
            label(`M${look.pc}`),
            failed,
          ];
        }
        case LOOK:
          hasLooked = true;
          return (looks.push({ pc, start: [], pushes }), looks.at(-1)!.start);
        case POINT:
          return [
            expect(lt(at, length)),
            when(
              wide ? unlikely(eq(shr(unit(at), 10), 0x36)) : NO,
              wide && moveTo(native("match_point", this.#table([...code.subarray(pc, pc + x)], "array"), s, at)),
              [expect(isIn(program.ranges(pc))), advance],
            ),
            goAround(pc),
          ];
        case CHAR:
        case RUN: {
          if (program.isSingle(pc)) return !merged.has(pc) && [row(pc), label(`A${pc}`), goAround(pc)];
          const ranges = program.ranges(pc);
          const after = program.next(pc + x);
          const retries = least < most && (after ? overlap(after.ranges, ranges) : !program.cannotFail(pc + x));
          const leapsBack =
            after &&
            !wide &&
            !after.ends &&
            after.ranges.length === 2 &&
            after.ranges[0] === after.ranges[1] &&
            after.ranges[0] < 256;
          const mayRescan =
            most > FEW_ROUNDS &&
            (isAnchored ? goesBack() : pc !== lead || !skipsLead) &&
            (looks.length > 0 || !program.cannotFail(pc + x));
          const isCheap = most !== 2 ** 29 || (isChunked(runOf(ranges)) && (!retries || leapsBack));
          const isKept = mayRescan && most === 2 ** 29 && kept.size < MAX_KEPT && program.failsForGood(pc);
          if (isKept) kept.set(pc, looks.at(-1)?.pc);
          return [
            isKept &&
              tickCheaply(
                when(unlikely(lt(low(at), low(failedStretch(pc)))), [
                  set(limit, shr(failedStretch(pc), 32)),
                  when(ge(at, limit), [spend(RETRY_COST), fail()]),
                  // If it leads into the stretch, that grows, and only the ends in front of it are left.
                  set(lowest, at),
                  loop(and(lt(lowest, limit), isIn(ranges, lowest)), set(lowest, add(lowest, 1))),
                  when(eq(lowest, limit), [
                    set(failedStretch(pc), sub(failedStretch(pc), shl(sub(limit, at), 32))),
                    spend(add(shr(sub(limit, at), RUN_SHIFT), 1)),
                    retries ? [set(lowest, add(at, least)), set(at, add(limit, least - 1)), goto(`R${pc}`)] : fail(),
                  ]),
                ]),
              ),
            set(lowest, add(at, least)),
            most === 1
              ? when(comes({ ranges, ends: false }), advance)
              : skip(ranges, true, most === 2 ** 29 ? length : min(length, add(at, most)), most === 2 ** 29),
            pc === lead && set(tried, at),
            least > 0 && expect(ge(at, lowest)),
            mayRescan &&
              (isCheap ? tickCheaply : tick)(
                when(unlikely(gt(sub(at, lowest), FREE_RUN)), [
                  isKept && set(failedStretch(pc), add(shl(sub(lowest, least), 32), at)),
                  // This pays for the way back too.
                  isCheap ? spendCheaply(lowest) : spend(shr(sub(at, lowest), RUN_SHIFT)),
                ]),
              ),
            retries && [
              label(`R${pc}`),
              leapsBack &&
                when(unlikely(gt(sub(at, lowest), 32)), set(at, native("re_back", data, lowest, at, after.ranges[0]))),
              after && loop(not(comes(after)), expect(gt(at, lowest)), set(at, sub(at, 1))),
              when(gt(at, lowest), push(`R${pc}`, sub(at, 1), lowest)),
            ],
          ];
        }
        case FORK:
        case PEEK:
        case FORK_LAZY: {
          const [now, later] = op === FORK_LAZY ? [pc + x, pc + 2] : [pc + 2, pc + x];
          const a = program.next(now);
          const rest = op === FORK_LAZY ? [later] : program.alternatives(later);
          const nextOf = (to: number) => program.next(to === rest.at(-1) ? to : to + 2);
          const firstFor = (c?: Next) =>
            rest.find((to, _, __, b = nextOf(to)) => !c || !b || (c.ends && b.ends) || overlap(c.ranges, b.ranges));
          const rival = firstFor(a);
          let dispatch: Code;
          if (rest.length >= 8 && !dispatched.has(pc)) {
            for (const to of rest) dispatched.add(to);
            const cases = Map.groupBy(Array(256).keys(), c => firstFor({ ranges: [c, c], ends: false }));
            dispatch = when(
              lt(at, length),
              select(
                unit(at),
                [...cases].map(([to, codes]) => [to ? goto(`L${to}`) : fail(), codes]),
              ),
            );
          }
          return [
            pc === lead && skipsLead && set(tried, at),
            when(not(comes(a)), [dispatch, goto(`L${later}`)]),
            !!rival && when(rest.length < 8 ? comes(program.next(rival)) : YES, push(`L${rival}`)),
            // That character has just been tested.
            a && !a.ends && program.isSingle(now) ? [advance, goto(`A${now}`)] : goto(`L${now}`),
          ];
        }
        case JUMP:
          return [x < 0 && tick(), goto(`L${pc + x}`)];
        case TICK:
          return x ? tickCheaply(spend(choose(ne(isEarly, 0), int(x), int(1)))) : tick();
        case SAVE:
        case UNSET: {
          // Going back to before a register is set for sure leads to its being set again.
          const undoes = program.conditional.has(pc) || program.refersBack || op === UNSET;
          if (undoes) (stale.add(x), pushes++);
          return [
            undoes && when(ne(top, 0), pushEntry(giveUp(), ~x, load(register(x)))),
            store(register(x), op === SAVE ? at : -1),
          ];
        }
        case PROGRESS:
          return expect(ne(load(register(x)), at));
        case START:
          return expect(or(eq(at, 0), x ? isIn(NEWLINES, sub(at, 1)) : NO));
        case END:
          return expect(or(eq(at, length), x ? isIn(NEWLINES) : NO));
        case BOUNDARY:
          if (x === 2 || (wide && x & 4)) return wide && expect(native("at_boundary", s, at, x));
          return expect((x & 1 ? ne : eq)(and(ne(at, 0), isIn(WORD, sub(at, 1))), and(lt(at, length), isIn(WORD))));
        case BACKREF:
          return [set(lowest, at), moveTo(native("match_again", s, at, x)), tickCheaply(spendCheaply(lowest))];
        case STEP:
          return moveTo(wide && x ? native("step_back", s, at, x) : sub(at, 1));
      }
      throw new Error(`unknown pattern instruction ${op}`);
    };

    const body = positions.map(pc => [label(`L${pc}`), instruction(pc)]);
    const hasSource = code.at(-3) !== 0;
    const hasManyChoices = resumed.size > FEW_CHOICES;
    const isLimited = hasSource && (ticks.size > 0 || hasManyChoices) && (goesBack() || !isAnchored);
    if (isLimited && goesBack()) for (const [place, payment] of ticks) place.push(payment);
    // As in `(a){0}`.
    for (let n = 2; n < 2 * code[0]; n++)
      if (!positions.some(pc => code[pc] === SAVE && code[pc + 1] === n)) stale.add(n);
    const [shortest, farthest] = program.lengths();
    const prefix = !isAnchored && shortest >= 3 && program.prefix(3, wide)?.map(runOf);
    const nibbles = (run: number[]) => {
      const rows = Array.from({ length: 32 }, (_, n) => (n < 16 ? 0 : 1 << (n & 7)));
      for (let c = 0; c < 256; c++) rows[c & 15] |= has(run, c) << ((c >> 4) & 7);
      if (hasWide(run)) rows[15] |= 128;
      return rows;
    };
    const isRare = (run: number[]) => [...Array(128).keys()].filter(c => has(run, c)).length < 26;
    const seek =
      prefix &&
      prefix.slice(1).some(isRare) &&
      !prefix.every(hasWide) &&
      set(at, native(wide ? "re_seek_wide" : "re_seek", this.#table(prefix.flatMap(nibbles)), data, at, add(last, 1)));
    // A repetition or a space, and then a text, as in `.*word`.
    const repeats =
      positions.find(pc => code[pc] === RUN && (code[pc + 3] > FREE_RUN || has([...code.subarray(pc, pc + 12)], 32))) ??
      Infinity;
    const requires =
      !isAnchored &&
      (!seek || wide) &&
      positions.some(pc => pc > repeats && code[pc] === CHAR && !program.conditional.has(pc));
    // Going back from the end is quicker, unless it has to go through words.
    const tail = !isAnchored && farthest >= 2 ** 29 && program.tail();
    const hasStart = positions.some(pc => code[pc] === START);
    const isNearEnd = gt(add(tailStart, MAX_TAIL), length);
    const skipToTail =
      tail &&
      !tail.some((c, n) => n % 2 === 0 && [65, 97].some(a => c < a + 26 && tail[n + 1] >= a)) &&
      when(and(lt(tailStart, 0), lt(at, last), hasStart ? ne(at, 0) : YES), [
        set(tailStart, length),
        loop(and(gt(tailStart, at), isNearEnd, isIn(tail, sub(tailStart, 1))), set(tailStart, sub(tailStart, 1))),
        when(isNearEnd, set(at, tailStart)),
        when(gt(at, last), ret(int(-1))),
      ]);
    const saved = { ...register(0), base: add(shl(bitXor(load(word(0)), -1), 2), RUNTIME.STATE) };
    const backIntoRun = () => [set(lowest, load(word(2))), isLimited && spend(RETRY_COST)];
    const backToChoice = () => isLimited && hasManyChoices && spend(2);
    const grant = (early: boolean) => [
      set(isEarly, +early),
      [...kept.keys()].map(pc => set(failedStretch(pc), 0)),
      set(
        budget,
        add(shl(length, early ? EARLY_SHIFT : BUDGET_SHIFT), (BUDGET_BASE + positions.length) << (BUDGET_SHIFT - 1)),
      ),
    ];
    const retry = [
      set(at, load(word(1))),
      select(
        low(load(word(0))),
        [...resumed].map((name, n) => [[name[0] === "R" ? backIntoRun() : backToChoice(), goto(name)], [n]]),
        OOPS,
      ),
    ];
    return seq(
      [
        set(data, charactersOf(s)),
        set(length, lengthOf(s)),
        set(at, max(first, int(0))),
        set(last, sub(length, shortest)),
      ],
      isAnchored ? set(last, min(last, int(0))) : when(ne(sticky, 0), set(last, min(last, at))),
      farthest < 2 ** 29 && !isAnchored && set(at, max(at, sub(length, farthest))),
      requires && set(patience, add(at, 128)),
      skipToTail && set(tailStart, -1),
      isLimited && grant(true),
      label("search"),
      skipToTail,
      requires &&
        when(unlikely(and(gt(at, patience), lt(add(at, 128), last))), [
          set(patience, native("re_require", this.image.dataOf(code), s, at)),
          set(at, unsigned(low(patience))),
          set(patience, shr(patience, 32)),
        ]),
      seek && when(lt(at, last), seek),
      start &&
        !isAnchored &&
        when(
          hasStart ? ne(at, 0) : YES,
          skip(start.ranges, false, shortest ? add(last, 1) : min(length, add(last, 1)), true),
        ),
      when(gt(at, last), ret(int(-1))),
      // Every failure seems to lead into each lookaround.
      stacked.map(pc => set(variable(`look${pc}`), 0)),
      skipsLead && positions.some(pc => pc < lead && code[pc] !== SAVE) && set(tried, at),
      [set(from, at), set(top, 0), [...stale].map(n => store(register(n), -1))],
      body,
      label("fail"),
      resumed.size > 0 &&
        loop(
          ne(top, 0),
          set(top, sub(top, 3)),
          findEntry,
          when(stale.size ? lt(load(word(0)), 0) : NO, store(saved, load(word(1))), retry),
        ),
      // An attempt that never goes back only pays once it has failed.
      isLimited && !goesBack() && (ticks.size > cheapTicks.size ? spendSince : spendCheaply)(from),
      isAnchored
        ? ret(int(-1))
        : [set(at, skipsLead ? max(sub(tried, leadOffset), add(from, 1)) : add(from, 1)), goto("search")],
      (isLimited || (hasLoop && pushes > 0)) && [
        label("limit"),
        set(
          at,
          native(
            "re_hand_over",
            this.image.dataOf(code),
            add(isEarly, 4 * (this.image.lengthOfCode?.(code) ?? code.length) + 2 * +wide),
            data,
            isAnchored ? length : add(shl(max(first, int(0)), 32), length),
            from,
            isAnchored ? from : last,
          ),
        ),
        when(ge(at, -1), ret(at)),
        // See RE_GO_ON of text.h.
        [grant(false), set(at, isAnchored ? from : sub(from, add(at, 2))), goto("search")],
      ],
    );
  }
}
