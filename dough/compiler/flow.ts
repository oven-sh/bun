"use dough";
import { getenv } from "dough";
import { Subject } from "./template.ts";

/** What is asked of a number, as bits. */
export const enum Ask {
  /** Its low 32 bits. */
  Low = 1,
  High = 2,
  /** Of zero. */
  Sign = 4,
  /** It is added to what had better be `Narrow`. */
  Sum = 8,
  /** If it is an integer, it had better be one of 32 bits. */
  Narrow = 16,
  /** It pays to find out that a double is an integer. */
  Whole = 32,
  /** It is not just made a double. */
  Integer = 64,
  /** More is done with it than to cut it to 32 bits. */
  Itself = 128,
  All = 255,
}

/** The kinds of what is an integer of 32 bits, or undefined. */
export const WHOLE_OR_MISSING = 9;

export const enum Effect {
  None,
  Some,
  /** It takes too much code, or time. */
  Heavy,
}

/** What a function does where it returns early. */
export class Head {
  readonly steps = new Set<int>();
  /** Those after which it is sure to return early. */
  readonly last = new Set<int>();
}

const LARGEST_HEAD = 48;

class Edge {
  constructor(
    readonly to: int,
    readonly written: int[],
  ) {}
}

export class Step {
  readonly reads: int[] = [];
  readonly edges: Edge[] = [];
  readonly before: Step[] = [];
  /** By register: what is asked of it from here on. */
  readonly live: Uint8Array;
  /** By register. 1: more is done with it than to put it somewhere. */
  readonly looked: Uint8Array;
  /** By register. 0: if it is a number, any other will do. */
  readonly matters: Uint8Array;
  ofResult: int = Ask.Low;
  /** Where a function that goes on here finds what it is sent. */
  into = -2;
  order = -1;
  isHeader = false;
  isInLoop = false;
  /** The header of the loop around it, if the first round of that loop gets a copy of its own. */
  peeled: Step | null = null;
  /** Its place in `Flow.slots`, and that of its copy. */
  slot = -1;
  /** Of a header: how many places of `Flow.slots` after its own its loop takes, and a copy of it. */
  extent = 0;
  extentOfCopy = 0;
  readonly firstSlots: int[] = [];
  /** Those of the copies of the loop for other cases of what stays the same in it. From `OTHER_CASES` on, and up to `SURE`, no index can leave its array. */
  readonly otherSlots: int[] = [];
  readonly around: int[] = [];
  written: Gc<Set<int>> | null = null;
  constructor(
    readonly pc: int,
    registers: int,
  ) {
    this.live = new Uint8Array(registers);
    this.looked = new Uint8Array(registers);
    this.matters = new Uint8Array(registers);
    this.live[registers - 1] = Ask.All;
  }
}

const LEAST_SHARE = 0.002;
const TELLS = getenv("DOUGH_DUMP") === "flow";
export const ENTRY = -1;
export const OTHER_CASES = 4;
export const SURE = 2 * OTHER_CASES + 1;

/** How the instructions of a function of the program follow each other. It is found by watching the interpreter. */
export class Flow {
  private readonly steps = new Map<int, Step>();
  readonly inOrder: Step[] = [];
  readonly slots: Step[] = [];
  readonly resumes: int[] = [];
  /** The variables of the interpreter that some instruction assigns. */
  readonly assigned = new Set<int>();
  pals: Gc<Map<int, int>> | null = null;

  constructor(readonly s: Subject) {}

  step(pc: int): Step {
    let step = this.steps.get(pc);
    if (step === undefined) {
      step = new Step(pc, this.s.registers());
      this.steps.set(pc, step);
    }
    return step;
  }

  has(pc: int): boolean {
    return this.steps.has(pc);
  }

  read(pc: int, register: int): void {
    this.step(pc).reads.push(register);
  }

  /** On a hint. */
  alsoRead(register: (pc: int) => int): void {
    for (const step of this.steps.values()) if (step.pc >= 0 && register(step.pc) >= 0) step.reads.push(register(step.pc));
  }

  link(from: int, to: int, written: Own<int[]>): void {
    this.step(from).edges.push(new Edge(to, written));
  }

  /** How much of what leaves one of two ways goes to `pc`, or -1. */
  share(from: Step, pc: int): number {
    const others = this.besides(from, pc), all = from.pc < 0 ? 0 : this.s.times(from.pc);
    if (others.length !== 1 || all < 16) return -1;
    const other = others[0];
    const alone = [pc, other].map(to => (this.step(to).before.every(b => b === from) ? this.s.times(to) : -1));
    const isTold = alone.some(n => n >= 0), left = isTold ? -1 : this.leftFor(from, pc);
    const [here, there] = isTold ? alone : [left, left >= 0 ? -1 : this.leftFor(from, other)];
    const share = here >= 0 ? here / Math.max(all, here + there) : there >= 0 ? 1 - there / all : NaN;
    return share === share ? Math.min(Math.max(share, LEAST_SHARE), 1 - LEAST_SHARE) : -1;
  }

  /** Where else it goes on, unless it throws. */
  private besides(from: Step, pc: int): int[] {
    const h = from.pc < 0 ? -1 : this.s.handlerFor(from.pc), caught = h < 0 ? -1 : this.s.element("handlers", h + 2);
    return [...new Set<int>(from.edges.map(e => e.to).filter(to => to !== pc && to !== caught))];
  }

  /** How often it is got to by other ways is taken off. -1 if that is not known. */
  private leftFor(from: Step, pc: int): number {
    let rest = this.s.times(pc);
    for (const b of new Set<Step>(this.step(pc).before.filter(each => each !== from))) {
      const others = this.besides(b, pc);
      if (b.pc < 0 || others.length > 1 || others.some(to => this.step(to).before.some(each => each !== b))) return -1;
      rest -= Math.max(this.s.times(b.pc) - (others.length === 0 ? 0 : this.s.times(others[0])), 0);
    }
    return Math.max(rest, 0);
  }

  private arrange(): void {
    const seen = new Set<Step>([this.step(ENTRY)]);
    const path = [this.step(ENTRY)];
    const at = [0];
    while (path.length > 0) {
      const step = path[path.length - 1];
      if (at[at.length - 1] === step.edges.length) {
        this.inOrder.push(step);
        path.pop();
        at.pop();
        continue;
      }
      const next = this.step(step.edges[at[at.length - 1]++].to);
      next.before.push(step);
      if (seen.has(next)) continue;
      seen.add(next);
      path.push(next);
      at.push(0);
    }
    this.inOrder.reverse();
    for (let i = 0; i < this.inOrder.length; i++) this.inOrder[i].order = i;
    for (const step of this.inOrder) step.isHeader = step.before.some(b => b.order >= step.order);
    for (const step of this.inOrder) for (const b of step.before) for (let i = step.order; i <= b.order; i++) this.inOrder[i].isInLoop = true;
  }

  private early: Head | null | undefined = undefined;

  /** Null if that is much, or seldom. */
  head(): Head | null {
    if (this.early === undefined) this.early = this.findHead();
    return this.early;
  }

  /** It has turned out to do what cannot be done twice. */
  dropHead(): void {
    this.early = null;
  }

  private findHead(): Head | null {
    const s = this.s;
    const head = new Head();
    const leads = new Set<int>();
    const after = (step: Step): int[] => step.edges.map(e => e.to).filter(pc => s.wasExecuted(pc));
    for (const step of this.inOrder.toReversed()) {
      const effect = step.pc < 0 || step.isInLoop || !s.wasExecuted(step.pc) ? Effect.Heavy : s.effectOf(step.pc);
      if (effect !== Effect.Heavy && after(step).every(pc => head.last.has(pc))) head.last.add(step.pc);
      if (head.last.has(step.pc) || (effect === Effect.None && after(step).some(pc => leads.has(pc)))) leads.add(step.pc);
    }
    if (!leads.has(0) || head.last.has(0)) return null;
    const left = new Map<int, number>();
    let size = 0;
    head.steps.add(0);
    for (const pc of head.steps) {
      size += s.lengthAt(pc);
      for (const to of after(this.step(pc))) {
        if (leads.has(to)) head.steps.add(to);
        else left.set(to, Math.min((left.get(to) ?? 0) + s.times(pc), s.times(to)));
      }
    }
    const late = [...left.values()].reduce<number>((sum, n) => sum + n, 0);
    return size <= LARGEST_HEAD && late * 5 <= s.times(0) * 4 ? head : null;
  }

  private update(step: Step): boolean {
    let changed = false;
    const raise = (r: int, to: int): void => {
      if ((to & ~step.live[r]) === 0) return;
      step.live[r] |= to;
      changed = true;
    };
    const look = (r: int): void => {
      changed ||= step.looked[r] === 0;
      step.looked[r] = 1;
    };
    const matter = (r: int): void => {
      changed ||= step.matters[r] === 0;
      step.matters[r] = 1;
    };
    let ofResult: int = Ask.Low;
    let resultMatters = false;
    let resultIsLooked = false;
    for (const e of step.edges) {
      const after = this.step(e.to);
      for (let r = 0; r < after.live.length; r++) {
        if (after.live[r] === 0) continue;
        if (!e.written.includes(r)) raise(r, step.isHeader ? (Ask.All & ~Ask.Integer) | after.live[r] : this.s.findsTrue(step.pc, e.to, r) ? after.live[r] & ~Ask.Sign : after.live[r]);
        else ofResult |= after.live[r];
        if (after.matters[r] !== 0 && !e.written.includes(r)) matter(r);
        else resultMatters ||= after.matters[r] !== 0;
        if (after.looked[r] === 0) continue;
        if (!e.written.includes(r)) look(r);
        else resultIsLooked = true;
      }
    }
    step.ofResult = ofResult;
    for (const r of step.reads) if (step.pc < 0 || (this.s.moves(step.pc) ? resultIsLooked : !this.s.putsAway(step.pc, r))) look(r);
    for (const r of step.reads) if (step.pc < 0 || resultMatters || !this.s.computes(step.pc)) matter(r);
    for (const r of step.reads) raise(r, step.pc < 0 ? Ask.All : (step.isHeader ? Ask.All & ~Ask.Integer : 0) | this.s.asks(step.pc, r, ofResult));
    return changed;
  }

  /** Another way in, with all registers in memory. */
  enterAt(pc: int): void {
    const all: int[] = [];
    for (let r = 0; r < this.s.registers(); r++) all.push(r);
    this.link(ENTRY, pc, all);
  }

  finish(): void {
    for (const step of this.steps.values()) step.edges.sort((a, b) => b.to - a.to);
    this.step(ENTRY).edges.reverse();
    this.arrange();
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = this.inOrder.length - 1; i >= 0; i--) if (this.update(this.inOrder[i])) changed = true;
    }
    for (const step of TELLS ? this.inOrder : []) console.error("flow", step.pc, "reads", [...step.reads].join(), "live", step.live.join(), "to", step.edges.map(e => e.to + "[" + e.written.join() + "]").join(" "));
    for (const step of this.inOrder) {
      const body = step.isHeader ? [...this.bodyOf(step)].sort((a, b) => a.order - b.order) : [];
      for (const b of body) b.around.push(step.pc);
      const isInnermost = body.length > 0 && body.every(b => b === step || (!b.isHeader && b.order > step.order));
      const peeled = isInnermost && this.s.peels(step.pc, body.length, this.stopsIn(step)) ? body : [];
      const rounds = peeled.length === 0 ? 0 : this.s.rounds(peeled.map(b => b.pc), step.before.filter(b => !body.includes(b)).map(b => b.pc));
      for (const b of peeled) b.peeled = step;
      for (let i = 0; i < rounds; i++) for (const b of peeled) b.firstSlots.push(this.slots.push(b) - 1);
      const copies = peeled.some(b => this.s.leastLength(b.pc) > 0) ? SURE : OTHER_CASES;
      for (let i = 0; i < copies; i++) for (const b of peeled) b.otherSlots.push(this.slots.push(b) - 1);
      step.slot = this.slots.push(step) - 1;
      step.extentOfCopy = peeled.length - 1;
    }
    for (const step of this.inOrder) for (const pc of step.around) this.step(pc).extent = Math.max(this.step(pc).extent, step.slot - this.step(pc).slot);
  }

  private bodyOf(header: Step): Set<Step> {
    const body = new Set<Step>([header]);
    const work = header.before.filter(b => b.order >= header.order);
    while (work.length > 0) {
      const b = work.pop()!;
      if (body.has(b) || b.pc === ENTRY) continue;
      body.add(b);
      for (const before of b.before) work.push(before);
    }
    return body;
  }

  /** Their headers. */
  loopsAround(pc: int): int[] {
    return this.step(pc).around.slice();
  }

  private stopsIn(header: Step): boolean {
    return this.resumes.length > 0 && [...this.bodyOf(header)].some(b => this.resumes.includes(b.pc));
  }

  /** By going on after a stop, other than by way of the first round. */
  isEnteredElsewhere(header: int): boolean {
    const step = this.step(header);
    return this.inOrder.some(h => h.isHeader && h.peeled === null && h.order <= step.order && this.bodyOf(h).has(step) && this.stopsIn(h));
  }

  /** The registers that the loop with this header writes. */
  writtenIn(header: int): Gc<Set<int>> {
    const step = this.step(header);
    const known = step.written;
    if (known !== null) return known;
    const written: Gc<Set<int>> = new Set<int>();
    for (const b of this.bodyOf(step)) for (const e of b.edges) for (const r of e.written) written.add(r);
    step.written = written;
    return written;
  }

  appendedToIn(header: int): int[] {
    return [...new Set<int>([...this.bodyOf(this.step(header))].map(b => this.s.appendsTo(b.pc)))].filter(r => r >= 0);
  }

  onlyGrowsIn(header: int, register: int): boolean {
    const body = [...this.bodyOf(this.step(header))], writers = body.filter(b => b.edges.some(e => e.written.includes(register)));
    return writers.every(b => this.s.increases(b.pc)) && (writers.length === 0 || body.some(b => this.s.limits(b.pc) === register));
  }

  private written: Set<int> | null = null;

  isEverWritten(register: int): boolean {
    return (this.written ??= new Set<int>(this.inOrder.flatMap(step => (step.pc === ENTRY ? [] : step.edges.flatMap(e => e.written.slice()))))).has(register);
  }

  /** After the instruction at `pc` has written it. */
  isLookedAt(pc: int, register: int): boolean {
    return this.step(pc).edges.some(e => this.step(e.to).looked[register] !== 0);
  }

  /** After the instruction at `pc` has written it. */
  isAsked(pc: int, register: int, what: int): boolean {
    return this.step(pc).edges.some(e => (this.step(e.to).live[register] & what) !== 0);
  }

  /** After the instruction at `pc`. */
  matters(pc: int, register: int): boolean {
    return !this.s.computes(pc) || this.step(pc).edges.some(e => this.step(e.to).matters[register] !== 0);
  }

  /** Before the instruction at `pc`. */
  endsWithin(pc: int, register: int, steps: int): boolean {
    let ahead = [this.step(pc)];
    for (let i = 0; i <= steps; i++) {
      if (ahead.some(s => s.live[register] === 0 || s.edges.length === 0 || s.edges.some(e => e.written.includes(register)))) return true;
      ahead = [...new Set<Step>(ahead.flatMap(s => s.edges.map(e => this.step(e.to))))];
    }
    return false;
  }

  mustBeNarrow(pc: int, register: int): boolean {
    const step = this.step(pc);
    if ((step.live[register] & Ask.Narrow) === 0) return false;
    return step.before.some(b => b !== step.before[0]) || (step.reads.includes(register) && (this.s.asks(pc, register, step.ofResult) & Ask.Narrow) !== 0);
  }
}
