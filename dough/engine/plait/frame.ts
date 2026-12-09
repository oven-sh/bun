"use dough";
// The registers of a function while a graph is made, and what has been seen of it.
import { Body, Cache, Code, Lessons, Op, opAt } from "../index.ts";
import type { JS } from "../index.ts";
import { noteWritten, numbering } from "./fields.ts";
import { Jottings, notesOf } from "./notes.ts";
import { Course, Leg } from "./terrain.ts";

/** One sum in so many */
const FRACTIONS = 4;

/** A function, or one that stands in the place of a call. */
export class Frame {
  /** Loops that go round */
  opened = 0;
  readonly notes: Jottings;
  /** By register, then the scope, and then how far iterators have got that are not made. */
  readonly values: Gc<Int32Array>;
  /** By leg: the ways that lead to it. */
  arriving: Gc<Int32Array>;
  returns: i32 = 0;
  /** If it only does so at its end: where, or else -1, and what */
  endsIn: i32 = -1;
  result: i32 = 0;
  /** Whose caller tests the result at once, at `test`: this one, or one that hands it on. Its `returns` are the ways on which the caller jumps. */
  tested: Frame | null = null;
  test: u32 = 0;
  /** How often the result is negated on the way there */
  nots = 0;
  /** Where the caller reads properties of the result, of which it tests one, where it puts the result, and the ways on which they are not known. */
  readonly reads: Gc<u32[]> = [];
  into: int = 0;
  /** The `Rep` in which it computes with the result, or 0 */
  wanted: int = 0;
  open: i32 = 0;
  isTrap = false;
  /** It is the `next` of an iterator: `returns` has the values, `otherwise` the ends, and `open` the results of which that is not known. */
  sorts = false;
  /** See `whoSteps`, for what it returns */
  feeds: int = 0;
  /** It goes by what this caller gives it. */
  isBold = false;
  otherwise: i32 = 0;
  /** Of the first one, if it needs its arguments: where they are, and how many. */
  from: i32 = 0;
  count: i32 = 0;
  /** Of the first one, if it can stop: what keeps its state, and what has been taken from there by register. */
  co: i32 = 0;
  /** Of a generator that `target` drives: where the caller keeps its state, the instruction that has resumed it, and the ways on which it yields. `otherwise`: what is still to be taken apart. */
  keptAt: int = 0;
  site: u32 = 0;
  yields: i32 = 0;
  /** Where it has called what is in place. */
  leg: Leg | null = null;
  /** By position: the block with which the leg has begun */
  readonly begun = new Map<int, i32>();
  /** The scope with which it has begun. */
  first: i32 = 0;
  readonly saved = new Map<int, i32>();
  /** By where a loop goes round in which it has begun: the ways that lead there. */
  readonly later = new Map<i32, i32>();
  /** One more than the number of the call that it stands for. */
  place: u32 = 0;
  /** What tells the calls that have led here from others, most of the time */
  trail: i32 = 0;
  /** Of the function into which it has been woven in place of this call. */
  private host: Lessons | null = null;
  private body: Body | null = null;
  constructor(
    readonly code: Code,
    public course: Course,
    readonly number: int,
    readonly callee: i32,
    readonly self: i32,
    readonly target: i32,
    readonly given: Gc<i32[]>,
    readonly caller: Frame | null,
    /** What the caller is in the middle of. */
    readonly around: i32,
    /** It is the same each time the graph is made. */
    public context: int,
    /** Some caller may catch what it throws. */
    readonly isCaught: boolean,
  ) {
    this.notes = notesOf(code);
    if (this.notes.edition < 0) noteWritten(code, course.terrain);
    if (this.notes.edition !== numbering.edition) this.notes.changes.clear();
    this.notes.edition = numbering.edition;
    this.values = new Int32Array(code.registers + 1 + course.terrain.iterators.length);
    this.arriving = new Int32Array(course.legs.length);
  }

  /** Where the host has the instruction, or 0. */
  private copyOf(pc: u32): u32 {
    "use inline";
    return this.body === null ? 0 : pc === this.asked ? this.copy : this.lookForCopy(this.body, pc);
  }

  private asked: int = -1;
  private copy: u32 = 0;

  private lookForCopy(body: Body, pc: u32): u32 {
    "use noinline";
    const i = body.origins.indexOf(pc & 0xffff);
    const at = i < 0 ? 0 : body.start + i;
    this.asked = pc;
    return (this.copy = at > 0 && at < this.host!.met.length && at < this.host!.text.ops.length && this.host!.text.ops[at] === this.code.ops[pc] ? at >>> 0 : 0);
  }

  calledAt: u32 = 0;
  /** By the current instruction: the register, what it has had, what it has, and the block */
  readonly replaced: Gc<i32[]> = [];

  get asksForTruth(): boolean {
    return this.reads.length === 0 && opAt(this.caller!.code, this.test) <= Op.JFalse;
  }

  truthIf(jumps: boolean): boolean {
    return jumps === (opAt(this.caller!.code, this.test) === Op.JTrue);
  }

  isCalledAt(pc: u32): void {
    this.calledAt = pc;
    const caller = this.caller!;
    this.trail = Math.imul(caller.trail + pc * 4099 + this.notes.serial, 0x2c1b3c6d);
    const at = caller.copyOf(pc);
    for (const [host, site] of [[at === 0 ? null : caller.host, at], [caller.code.lessons, pc]] as [Lessons | null, u32][]) {
      const body = host?.text.bodyOf(site);
      if (body != null && body.fn.code === this.code && this.host === null) [this.host, this.body] = [host, body];
    }
  }

  /** What woven code has met. */
  metAt(pc: u32): u8 {
    const at = this.copyOf(pc);
    return (at === 0 ? 0 : this.host!.met[at]) || (this.code.lessons?.met[pc] ?? 0);
  }

  hasMissed(pc: u32): boolean {
    const at = this.copyOf(pc);
    return (at !== 0 && this.host!.hasMissed(at)) || this.code.lessons?.hasMissed(pc) === true;
  }

  hasBeenFirst(pc: u32): boolean {
    const at = this.copyOf(pc);
    return (at !== 0 && this.host!.hasBeenFirst(at)) || this.code.lessons?.hasBeenFirst(pc) === true;
  }

  hasGoneBeyond(pc: u32): boolean {
    const at = this.copyOf(pc);
    return (at !== 0 && this.host!.hasGoneBeyond(at)) || this.code.lessons?.hasGoneBeyond(pc) === true;
  }

  private fractions = -1;

  /** Much of what it computes with is not whole. */
  get hasFractions(): boolean {
    if (this.fractions >= 0) return this.fractions > 0;
    const sums = this.course.terrain.sums;
    this.fractions = this.notes.hasFractions || sums.filter(pc => this.metAt(pc >>> 0) === 1).length * FRACTIONS > sums.length + FRACTIONS ? 1 : 0;
    return this.fractions > 0;
  }

  get isWoven(): boolean {
    return this.code.lessons !== null || this.host !== null;
  }

  /** That of the host knows of this call only. */
  cacheAt(pc: u32, k: int): Cache {
    const at = this.notes.timesAt(pc) === 0 ? this.copyOf(pc) : 0;
    return at === 0 ? this.code.caches[this.code.ops[pc + k]] : this.host!.text.caches[this.host!.text.ops[at + k]];
  }

  /** The one object whose property woven code has taken for granted. */
  heldAt(pc: u32): JS {
    const at = this.copyOf(pc);
    const c = (at === 0 ? this.code.lessons : this.host)?.steady.get(at === 0 ? pc : at);
    return c !== undefined && c.holder === c.steady ? c.holder : undefined;
  }

  /** It has got `given`, no more and no less. */
  get isGivenAll(): boolean {
    return this.from === 0 && this.count === 0;
  }

  get scope(): i32 {
    return this.values[this.code.registers];
  }

  set scope(n: i32) {
    this.values[this.code.registers] = n;
  }
}
