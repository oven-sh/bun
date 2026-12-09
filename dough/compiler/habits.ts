"use dough";
import { Flow } from "./flow.ts";
import { B, Ins, Op, Var } from "./ir.ts";
import { Subject } from "./template.ts";
import { TK } from "./types.ts";

const enum From {
  /** An operand, and something added to it. */
  Unit,
  /** An operand times 65536. */
  High,
  /** Two operands that follow each other, the low half first. */
  Pair,
  Pc,
  Size,
  Other,
}

class Trace {
  constructor(
    readonly from: From,
    readonly unit: int,
    readonly added: int,
    /** A bit for each operand and then for each field that it depends on. */
    readonly mask: int,
  ) {}
}

const UNITS = 9;
export const LAST = -1;

/** A register or a position in terms of the instruction: `from`, `unit` and `added` in one number. */
function nameOf(from: From, unit: int, added: int): int {
  return added * 256 + unit * 8 + from;
}

function valueOf(name: int, s: Subject, pc: int): int {
  if (name === LAST) return s.registers() - 1;
  const unit = (name >> 3) & 31;
  const from = (name & 7) as From;
  const start = from === From.Unit ? s.unit(pc + unit) : from === From.Pair ? s.unit(pc + unit) + s.unit(pc + unit + 1) * 65536 : from === From.Pc ? pc : 0;
  return start + Math.floor(name / 256);
}

/** What an instruction reads and writes and where it goes, whatever the operands are that do not decide it. */
class Habit {
  readonly reads = new Set<int>();
  /** The place, and what is written on the way. */
  readonly links: Gc<int[]>[] = [];
  readonly assigned = new Set<int>();
  throws = false;
}

export class Habits {
  readonly fields: string[] = [];
  /** By the first unit: the masks of what has decided. */
  private readonly masks = new Map<int, Gc<int[]>>();
  private readonly known = new Map<string, Habit>();

  private key(mask: int, s: Subject, pc: int): string {
    let key = s.unit(pc) + ":" + mask + (s.handlerFor(pc) >= 0);
    for (let i = 1; mask >> i !== 0; i++) if (((mask >> i) & 1) !== 0) key += "," + (i < UNITS ? s.unit(pc + i) : s.field(this.fields[i - UNITS]));
    return key;
  }

  note(mask: int, s: Subject, pc: int, habit: Habit): void {
    if (!this.masks.has(s.unit(pc))) this.masks.set(s.unit(pc), []);
    const masks = this.masks.get(s.unit(pc))!;
    if (!masks.includes(mask)) masks.push(mask);
    this.known.set(this.key(mask, s, pc), habit);
  }

  /** The places that it goes to. Null if nothing like it has been seen. */
  apply(s: Subject, pc: int, flow: Flow): int[] | null {
    for (const mask of this.masks.get(s.unit(pc))?.slice() ?? []) {
      const habit = this.known.get(this.key(mask, s, pc));
      if (habit === undefined) continue;
      const places: int[] = [];
      for (const r of habit.reads) if (valueOf(r, s, pc) < s.registers()) flow.read(pc, valueOf(r, s, pc));
      for (const id of habit.assigned) flow.assigned.add(id);
      for (const link of habit.links) {
        const [to, ...written] = link.map(name => valueOf(name, s, pc));
        places.push(to);
        flow.link(pc, to, written);
      }
      if (!habit.throws) return places;
      const h = s.handlerFor(pc);
      places.push(0 + (s.element("handlers", h + 2) as int));
      flow.link(pc, places[places.length - 1], [(s.element("handlers", h + 3) as int) & 0xffff]);
      return places;
    }
    return null;
  }
}

/** Follows the operands while the interpreter is watched. */
export class Tracer {
  private readonly traces = new Map<Var, Trace>();
  private habit = new Habit();
  private deciding = 0;
  private isPeculiar = false;
  private readonly touched = new Map<int, int>();
  private readonly writers = new Map<int, int>();

  constructor(private readonly habits: Habits) {}

  start(pc: Var): void {
    this.habit = new Habit();
    this.deciding = 0;
    this.isPeculiar = false;
    this.touched.clear();
    this.writers.clear();
    this.traces.set(pc, new Trace(From.Pc, 0, 0, 0));
  }

  end(s: Subject, pc: int): void {
    if (!this.isPeculiar) this.habits.note(this.deciding, s, pc, this.habit);
  }

  giveUp(): void {
    this.isPeculiar = true;
  }

  decides(v: Var): void {
    this.deciding |= this.traces.get(v)?.mask ?? 0;
  }

  /** `v` is what it is because of the way that was taken to the first instruction. */
  lasts(v: Var): void {
    const t = this.traces.get(v);
    this.traces.set(v, new Trace(t?.from ?? From.Other, t?.unit ?? 0, t?.added ?? 0, (t?.mask ?? 0) | this.deciding));
  }

  describe(v: Var): string {
    const t = this.traces.get(v);
    return t === undefined ? "" : `@${t.from}.${t.unit}.${t.added}.${t.mask}`;
  }

  isSize(v: Var): void {
    this.traces.set(v, new Trace(From.Size, 0, 0, 0));
  }

  isUnit(v: Var, index: Var): void {
    const at = this.traces.get(index);
    if (at?.from !== From.Pc || at.added < 0 || at.added >= UNITS) this.giveUp();
    else if (at.added > 0) this.traces.set(v, new Trace(From.Unit, at.added, 0, 1 << at.added));
  }

  isField(v: Var, name: string): void {
    if (!this.habits.fields.includes(name)) this.habits.fields.push(name);
    const bit = UNITS + this.habits.fields.indexOf(name);
    if (bit > 30) throw new Error("Too many fields");
    this.traces.set(v, new Trace(From.Other, 0, 0, 1 << bit));
  }

  /** `result` has been computed from `x` and `y`. */
  computed(ins: Ins, result: Var, x: Var, y: Var | null): void {
    const a = this.traces.get(x);
    const b = y === null ? undefined : this.traces.get(y);
    if (result === x && y !== null) this.decides(y);
    if (result === y) this.decides(x);
    if ((a === undefined && b === undefined) || result === x || result === y) return;
    const isPlain = y !== null && b === undefined && y.type.isSingleton() && result.type.isSingleton() && ins.op === Op.Bin;
    if (a !== undefined && a.from !== From.Other && isPlain && (ins.sub === B.Add || ins.sub === B.Sub)) {
      this.traces.set(result, new Trace(a.from, a.unit, a.added + ((result.num - x.num) as int), a.mask));
    } else if (a?.from === From.Unit && isPlain && ins.sub === B.And && y!.num === 65535 && result.num === x.num) {
      this.traces.set(result, a);
    } else if (a?.from === From.Unit && a.added === 0 && isPlain && ins.sub === B.Mul && y!.num === 65536) {
      this.traces.set(result, new Trace(From.High, a.unit, 0, a.mask));
    } else if (a?.from === From.Unit && a.added === 0 && b?.from === From.High && b.unit === a.unit + 1 && ins.sub === B.Add) {
      this.traces.set(result, new Trace(From.Pair, a.unit, 0, a.mask | b.mask));
    } else if (a !== undefined && y === null && ins.op === Op.Conv && result.type.kind === TK.Int && result.type.isSingleton() && result.num === x.num) {
      this.traces.set(result, a);
    } else {
      if ((a?.from === From.Pc && b?.from !== From.Size) || (b?.from === From.Pc && a?.from !== From.Size)) this.giveUp();
      this.traces.set(result, new Trace(From.Other, 0, 0, (a?.mask ?? 0) | (b?.mask ?? 0)));
    }
  }

  /** What `v`, a constant, and `added` come to. */
  name(v: Var, added: int): int {
    const t = this.traces.get(v);
    if (t !== undefined && (t.from === From.Unit || t.from === From.Pair || t.from === From.Pc)) return nameOf(t.from, t.unit, t.added + added);
    this.decides(v);
    return nameOf(From.Other, 0, (v.num as int) + added);
  }

  /** If two operands are the same register, more is known than otherwise. */
  reads(name: int, register: int, written: int[]): void {
    if ((this.touched.get(register) ?? name) !== name) this.giveUp();
    this.touched.set(register, name);
    if (!written.includes(name)) this.habit.reads.add(name);
  }

  writes(name: int, register: int): void {
    if ((this.writers.get(register) ?? name) !== name) this.giveUp();
    this.writers.set(register, name);
    this.touched.set(register, (this.touched.get(register) ?? name) === name ? name : -2);
  }

  assigns(id: int): void {
    this.habit.assigned.add(id);
  }

  throws(): void {
    this.habit.throws = true;
  }

  goes(to: Var, written: int[]): void {
    this.habit.links.push([this.name(to, 0), ...written]);
  }
}
