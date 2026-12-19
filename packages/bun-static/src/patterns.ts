// Translates the patterns that are known during the build from the instructions of regexp.js to procedures.
import {
  NO,
  OOPS,
  YES,
  add,
  and,
  below,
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

const hasWide = (run: number[]) => run.length > 12 && run.at(-1)! > 255;

const NEWLINES = [10, 10, 13, 13, 0x2028, 0x2029];
const WORD = [48, 57, 65, 90, 95, 95, 97, 122];
/** So many characters are tested one by one before `re_skip` takes over. */
const SHORT_RUN = 6;
/** Before Yarr takes over, a search may go 2^8 rounds for each character, each instruction and 512 more. As `re_search`. */
const [BUDGET_SHIFT, BUDGET_BASE] = [8, 512];
/** Going back into a run takes about as long as eight rounds of a group, and one round as long as 2^3 characters of a run. */
const [RETRY_COST, RUN_SHIFT] = [8, 3];
/** A run of up to so many characters costs nothing. */
const FREE_RUN = 32;

const PARAMETERS = ["s", "first", "sticky"].map(name => parameter(name));
const [s, first, sticky] = PARAMETERS;
const [from, last, at, top, data, length, lowest, limit, entry, tried, budget, patience] =
  "from last at top data length lowest limit entry tried budget patience".split(" ").map(name => variable(name));
const advance = set(at, add(at, 1));
const findEntry = set(entry, add(load(state("re_stack")), shl(top, 2)));
const word = (n: number) => place("i32", entry, 4 * n, "backtracking");
const pushEntry = (...words: Operand[]): Code => [
  when(unlikely(gt(add(top, 3), load(state("re_stack.capacity")))), native("vector_grow", RUNTIME["&state.re_stack"])),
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

  /** As in `.*?`, or in `.*` for code points. */
  repeatsSet(pc: number) {
    const [op, , inner, size, least, most] = this.code.subarray(pc);
    const isSet = (inner === RUN || inner === POINT) && least === 1 && most === 1;
    const [next, by] = this.code.subarray(pc + 2 + size);
    return (op === FORK || op === FORK_LAZY) && isSet && next === JUMP && by === -2 - size;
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
}

/** Each pattern gets a procedure for Latin-1, which hands wide strings on to a second one. */
/** What it needs of an image. Each returns an address, or what stands for one. */
export type Tables = Record<"array" | "bytes" | "dataOf", (values: any) => any> & {
  lengthOfCode?(code: Int32Array): number;
};
export class Patterns {
  names = new Map<Int32Array, string>();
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
  ) {
    let total = 0;
    for (const code of codes.toSorted((a, b) => +busy.has(b) - +busy.has(a) || a.length - b.length)) {
      if (total > MAX_TOTAL_INSTRUCTIONS) break;
      const program = new Program(code);
      if (busy.has(code) && total + program.positions.length > MAX_TOTAL_INSTRUCTIONS) continue;
      if (program.positions.length > longest || (total += program.positions.length) > MAX_TOTAL_INSTRUCTIONS) continue;
      const name = `pattern${this.names.size}`;
      this.names.set(code, name);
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
      const table = this.#tables.getOrInsertComputed(`${run.slice(4, 12)}`, () =>
        this.#table(Array.from({ length: 256 }, (_, c) => has(run, c))),
      );
      return once(unit(n), c =>
        choose(
          wide ? likely(below(c, 256)) : YES,
          byteAt(table, unsigned(c)),
          run.at(-1)! > 255 ? native("in_wide_set", this.#table(run, "array"), c) : NO,
        ),
      );
    };
    const comes = (next?: Next) => (next ? choose(lt(at, length), isIn(next.ranges), +next.ends) : YES);
    /** A run of a set with so many characters of Latin-1 is read in chunks. */
    const minChunked = wide ? 200 : 40;
    const isChunked = (run: number[]) => [...Array(256).keys()].filter(c => has(run, c)).length >= minChunked;
    /** Advances while the characters are in the set, or else while they are not. */
    const skip = (ranges: number[], inside: boolean, end: Node, mayBeLong: boolean): Code => {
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
    const looks: number[] = [];
    const dispatched = new Set<number>();
    /** The registers that a failed attempt may leave set. */
    const stale = new Set<number>();
    const push = (name: string, position = at, ...end: Node[]) =>
      pushEntry([...resumed.add(name)].indexOf(name), position, ...end);
    const expect = (condition: Node) => when(not(condition), goto("fail"));
    const moveTo = (position: Node) => [set(at, position), expect(ge(at, 0))];
    // If a pattern that starts with a repetition fails, it does from anywhere in that repetition.
    const lead = positions.find(pc => code[pc] !== SAVE && (code[pc] !== BOUNDARY || code[pc + 1] !== 2))!;
    const skipsLead =
      !program.refersBack && (code[lead] === RUN ? code[lead + 3] >= 2 ** 29 : program.repeatsSet(lead));
    const start = program.next(positions[0], true);
    const isAnchored = start && !start.ends && !start.ranges.length;
    const spend = (cost: Operand) => [set(budget, sub(budget, cost)), when(unlikely(lt(budget, 0)), goto("limit"))];
    const spendSince = (begin: Node) =>
      when(unlikely(gt(sub(at, begin), FREE_RUN)), spend(shr(sub(at, begin), RUN_SHIFT)));
    /** These are only filled in if an attempt can go back. */
    const ticks = new Map<Code[], Code>();
    const tick = (payment: Code = spend(1), place: Code[] = []) => (ticks.set(place, payment), place);

    const instruction = (pc: number): Code => {
      const [op, x, least, most] = code.subarray(pc, pc + 4);
      switch (op) {
        case MATCH: {
          const look = looks.pop();
          if (look === undefined) return [store(register(1), at), store(register(0), from), ret(from)];
          const [matched, failed] = code[look + 2] ? [`L${pc + 2}`, "fail"] : ["fail", `L${pc + 2}`];
          return [
            set(top, variable(`look${look}`)),
            findEntry,
            set(at, load(word(1))),
            goto(matched),
            label(`M${look}`),
            goto(failed),
          ];
        }
        case LOOK:
          looks.push(pc);
          return [
            when(not(comes(program.next(pc + 3))), goto(`M${pc}`)),
            set(variable(`look${pc}`), top),
            push(`M${pc}`),
          ];
        case POINT:
          if (wide) return moveTo(native("match_point", this.#table([...code.subarray(pc, pc + x)], "array"), s, at));
        case CHAR:
        case RUN: {
          const ranges = program.ranges(pc);
          if (op !== RUN || (least === 1 && most === 1)) return [expect(comes({ ranges, ends: false })), advance];
          const after = program.next(pc + x);
          const retries = least < most && (after ? overlap(after.ranges, ranges) : !program.cannotFail(pc + x));
          const mayRescan =
            most >= 2 ** 29 &&
            (isAnchored ? resumed.size > 0 : pc !== lead || !skipsLead) &&
            (looks.length > 0 || !program.cannotFail(pc + x));
          return [
            set(lowest, add(at, least)),
            most === 1
              ? when(comes({ ranges, ends: false }), advance)
              : skip(ranges, true, most >= 2 ** 29 ? length : min(length, add(at, most)), most >= 2 ** 29),
            pc === lead && set(tried, at),
            least > 0 && expect(ge(at, lowest)),
            // Chunks are too cheap to leave this code for. Such a run only pays for its retries.
            mayRescan && (isChunked(runOf(ranges)) ? retries && tick([]) : tick(spendSince(lowest))),
            retries && [
              label(`R${pc}`),
              after &&
                !wide &&
                !after.ends &&
                after.ranges.length === 2 &&
                after.ranges[0] === after.ranges[1] &&
                after.ranges[0] < 256 &&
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
                [...cases].map(([to, codes]) => [goto(to ? `L${to}` : "fail"), codes]),
              ),
            );
          }
          return [
            pc === lead && skipsLead && set(tried, at),
            when(not(comes(a)), [dispatch, goto(`L${later}`)]),
            !!rival && when(rest.length < 8 ? comes(program.next(rival)) : YES, push(`L${rival}`)),
            // That character has just been tested.
            a && !a.ends && (code[now] === CHAR || (code[now] === RUN && code[now + 2] === 1 && code[now + 3] === 1))
              ? [advance, goto(`L${now + sizeAt(code, now)}`)]
              : goto(`L${now}`),
          ];
        }
        case JUMP:
          return [x < 0 && tick(), goto(`L${pc + x}`)];
        case TICK:
          return tick();
        case SAVE:
        case UNSET: {
          // Going back to before a register is set for sure leads to its being set again.
          const undoes = program.conditional.has(pc) || program.refersBack || op === UNSET;
          if (undoes) stale.add(x);
          return [
            undoes && when(ne(top, 0), pushEntry(~x, load(register(x)))),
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
          return moveTo(native("match_again", s, at, x));
        case STEP:
          return moveTo(wide && x ? native("step_back", s, at, x) : sub(at, 1));
      }
      throw new Error(`unknown pattern instruction ${op}`);
    };

    const body = positions.map(pc => [label(`L${pc}`), instruction(pc)]);
    const hasSource = code.at(-3) !== 0;
    const isLimited = hasSource && ticks.size > 0 && (resumed.size > 0 || !isAnchored);
    if (isLimited && resumed.size > 0) for (const [place, payment] of ticks) place.push(payment);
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
      positions.find(pc => code[pc] === RUN && (code[pc + 3] >= 2 ** 29 || has([...code.subarray(pc, pc + 12)], 32))) ??
      Infinity;
    const requires =
      !isAnchored &&
      (!seek || wide) &&
      positions.some(pc => pc > repeats && code[pc] === CHAR && !program.conditional.has(pc));
    const saved = { ...register(0), base: add(shl(bitXor(load(word(0)), -1), 2), RUNTIME.STATE) };
    const backIntoRun = () => [set(lowest, load(word(2))), isLimited && spend(RETRY_COST)];
    const retry = [
      set(at, load(word(1))),
      select(
        low(load(word(0))),
        [...resumed].map((name, n) => [[name[0] === "R" && backIntoRun(), goto(name)], [n]]),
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
      isLimited && set(budget, shl(add(length, BUDGET_BASE + positions.length), BUDGET_SHIFT)),
      label("search"),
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
          positions.some(pc => code[pc] === START) ? ne(at, 0) : YES,
          skip(start.ranges, false, shortest ? add(last, 1) : min(length, add(last, 1)), true),
        ),
      when(gt(at, last), ret(int(-1))),
      // Every failure seems to lead into each lookaround.
      positions.map(pc => code[pc] === LOOK && set(variable(`look${pc}`), 0)),
      skipsLead && wide && code[positions[0]] === BOUNDARY && set(tried, at),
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
      isLimited && resumed.size === 0 && spendSince(from),
      isAnchored ? ret(int(-1)) : [set(at, skipsLead ? max(tried, add(from, 1)) : add(from, 1)), goto("search")],
      isLimited && [
        label("limit"),
        ret(
          native(
            "re_hand_over",
            this.image.dataOf(code),
            2 * (this.image.lengthOfCode?.(code) ?? code.length) + +wide,
            data,
            length,
            from,
            isAnchored ? from : last,
          ),
        ),
      ],
    );
  }
}
