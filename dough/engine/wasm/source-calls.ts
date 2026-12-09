"use dough";
import { Body, C, Control, DefType, isRef, Module, Prefix, Reader, T, Validator } from "./front.ts";

const LONGEST_CHAIN = 500000;

/** Who calls whom. */
class Survey extends Validator {
  calls: u32[] = [];
  callsIndirectly: DefType[] = [];
  callsReferences: DefType[] = [];
  grows = false;
  changesTables = false;
  hasTailCalls = false;
  /** To whatever it may be, with arguments that may not all be in registers of the processor */
  hasLongTailCalls = false;
  /** By the place of a loop: the variables for references that are set in it */
  readonly setIn = new Map<u32, Gc<Set<u32>>>();
  private readonly loops: u32[] = [];

  onBlock(c: Control): void {
    if (c.kind === C.Loop) this.loops.push(this.at);
  }

  onEnd(c: Control): void {
    if (c.kind === C.Loop) this.loops.pop();
  }

  onLocalSet(i: u32, keeps: boolean): void {
    if (!isRef(this.locals[i])) return;
    for (const loop of this.loops) {
      if (!this.setIn.has(loop)) this.setIn.set(loop, new Set<u32>());
      this.setIn.get(loop)!.add(i);
    }
  }

  onCall(i: u32, isTail: boolean): void {
    this.calls.push(i);
    this.hasTailCalls ||= isTail;
  }

  onCallIndirect(type: u32, table: u32, isTail: boolean): void {
    this.callsIndirectly.push(this.m.types[type]);
    if (isTail) this.passesTo(this.m.types[type]);
    this.hasLongTailCalls ||= isTail && (table !== 0 || this.m.tables[0].limits.is64);
  }

  onCallRef(type: u32, isTail: boolean): void {
    this.callsReferences.push(this.m.types[type]);
    this.grows = true;
    if (isTail) this.passesTo(this.m.types[type]);
  }

  private passesTo(type: DefType): void {
    const floats = type.params.filter(t => t === T.F32 || t === T.F64 || t === T.V128).length;
    this.hasTailCalls = true;
    this.hasLongTailCalls ||= floats > 8 || type.params.length - floats > 4;
  }

  onOther(op: u32, a: u32, b: u32, inputs: u32, outputs: u32): void {
    this.grows ||= op === 0x40;
    this.changesTables ||= op === 0x26 || (op >= Prefix.Misc + 12 && op <= Prefix.Misc + 17 && op !== Prefix.Misc + 16);
  }
}

function namesIn(m: Module): Map<u32, string> {
  const names = new Map<u32, string>();
  const section = m.customs.find(c => c.name === "name");
  const r = new Reader(m.bytes, section?.start ?? 0, section?.end ?? 0);
  try {
    while (r.peek() >= 0 && r.byte("") !== 1) r.skip(r.u32(""), "");
    if (r.peek() >= 0) r.u32("");
    for (let n = r.peek() >= 0 ? r.u32("") : 0; n > 0; n--) names.set(r.u32(""), r.name(""));
  } catch {}
  return names;
}

function identifier(name: string): string {
  let text = "";
  for (const c of name.slice(0, 40)) text += (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") ? c : "_";
  return text;
}

/** What the code of some functions has to know of each other. */
export class Calls {
  private names: Gc<Map<u32, string>> | null = null;
  /** After the functions come the types, which stand for all that can be called as one. */
  private readonly callees: u32[][] = [];
  private readonly steady = new Set<u32>();
  private readonly guarded = new Set<u32>();
  private readonly numbers = new Map<DefType, int>();
  private readonly places: u32[] = [];
  private readonly withTailCalls = new Set<u32>();
  readonly withLongTailCalls = new Set<u32>();
  readonly slight = new Set<u32>();
  readonly setIn = new Map<u32, Gc<Set<u32>>>();
  /** The types as which something is called */
  readonly fromTables = new Set<DefType>();
  readonly byReference = new Set<DefType>();
  changesTables = false;

  /** The others may do anything. `byTables`: all that can be in a table is among them. */
  constructor(
    readonly m: Module,
    bodies: Body[],
    byTables: boolean,
    /** What they call and has no more bytes than that is looked at as well. */
    private readonly small: int = 0,
  ) {
    m.types.forEach((t, i) => void (this.numbers.has(t) || this.numbers.set(t, this.places.push(i) - 1)));
    this.survey(bodies.slice(), byTables);
  }

  numberOf(type: DefType): int {
    return this.numbers.get(type)!;
  }

  /** The first */
  placeOf(type: DefType): u32 {
    return this.places[this.numberOf(type)];
  }

  /** What `from` call by number, apart from each other. What is slight is put in place, so many times in a row. */
  calledBy(from: Set<u32>, deepest: int): Set<u32> {
    const found = new Set<u32>();
    let inPlace = [...from];
    for (let depth = 0; depth <= deepest; depth++) {
      const next = new Set<u32>();
      for (const f of inPlace) {
        for (const g of this.callees[f]) {
          if (this.slight.has(g) && depth < deepest) next.add(g);
          else if (!from.has(g)) found.add(g);
        }
      }
      inPlace = [...next];
    }
    return found;
  }

  nameOf(func: u32): string {
    const name = (this.names ??= namesIn(this.m)).get(func);
    return "f" + func + (name === undefined ? "" : "_" + identifier(name));
  }

  mayGrow(func: u32): boolean {
    return !this.steady.has(func);
  }

  needsGuard(func: u32): boolean {
    return this.guarded.has(func);
  }

  /** Not all tail calls are jumps. */
  mayPassOnForEver(func: u32): boolean {
    return this.withTailCalls.has(func) && this.guarded.has(func);
  }

  /** By function: a number that those share which can call each other in turns. */
  private circles(): Int32Array {
    const count = this.callees.length, order = new Int32Array(count), least = new Int32Array(count), circle = new Int32Array(count), next = new Int32Array(count);
    const open: u32[] = [];
    let seen = 0;
    for (let root = 0; root < count; root++) {
      const path: u32[] = order[root] === 0 ? [root] : [];
      for (let f = path.at(-1); f !== undefined; f = path.at(-1)) {
        if (order[f] === 0) open.push(f), (order[f] = least[f] = ++seen);
        const g = this.callees[f].at(next[f]++);
        if (g !== undefined && order[g] === 0) path.push(g);
        else if (g !== undefined && circle[g] === 0) least[f] = Math.min(least[f], order[g]);
        if (g !== undefined) continue;
        path.pop();
        if (path.length > 0) least[path[path.length - 1]] = Math.min(least[path[path.length - 1]], least[f]);
        while (least[f] === order[f] && circle[f] === 0) circle[open.pop()!] = f + 1;
      }
    }
    return circle;
  }

  /** One of each cycle of calls, and rather a large one. `stays`: it can be in a cycle that does not show. */
  private guardCycles(bodies: Body[], stays: (func: u32) => boolean): void {
    const circle = this.circles(), seenBy = new Int32Array(this.callees.length);
    const leadsBackTo = (start: u32): boolean => {
      const work = [start];
      for (let f = work.pop(); f !== undefined; f = work.pop()) {
        for (const g of this.callees[f]) {
          if (g === start) return true;
          if (circle[g] === circle[start] && seenBy[g] !== start + 1 && !this.guarded.has(g)) work.push(g);
          seenBy[g] = start + 1;
        }
      }
      return false;
    };
    for (const body of bodies) this.guarded.add(body.index);
    for (const body of bodies.slice().sort((a, b) => a.end - a.start - (b.end - b.start))) if (!stays(body.index) && !leadsBackTo(body.index)) this.guarded.delete(body.index);
  }

  /** One at least after so many bytes of code, of which any can have become a variable on the stack. */
  private guardChains(bodies: Body[]): void {
    const depths = new Float64Array(this.callees.length).fill(-1);
    const sizes = new Float64Array(this.callees.length);
    for (const body of bodies) sizes[body.index] = body.end - body.start + 16;
    for (const body of bodies) {
      const work = [body.index];
      for (let f = work.at(-1); f !== undefined; f = work.at(-1)) {
        const next = depths[f] >= 0 ? undefined : this.callees[f].find(g => depths[g] < 0 && !this.guarded.has(g));
        if (next !== undefined) {
          work.push(next);
          continue;
        }
        work.pop();
        depths[f] = this.callees[f].reduce<number>((most, g) => (this.guarded.has(g) ? most : Math.max(most, depths[g])), 0) + sizes[f];
        if (depths[f] > LONGEST_CHAIN && sizes[f] > 0) this.guarded.add(f);
      }
    }
  }

  private survey(bodies: Body[], byTables: boolean): void {
    const ofType = (t: DefType): u32 => this.m.funcs.length + this.numberOf(t);
    for (let f = 0; f < this.m.funcs.length + this.m.types.length; f++) this.callees.push([]);
    const seen = new Set<u32>(bodies.map(body => body.index)), given = new Set<u32>(seen), most = 8 * bodies.length + 100, imported = this.m.funcs.length - this.m.bodies.length;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i], s = new Survey(this.m, 0, 0);
      s.isLive = true;
      s.validate(body);
      this.changesTables ||= s.changesTables;
      for (const [loop, set] of s.setIn) this.setIn.set(loop, set);
      for (const t of s.callsIndirectly) this.fromTables.add(t);
      for (const t of s.callsReferences) this.byReference.add(t);
      if (s.hasTailCalls) this.withTailCalls.add(body.index);
      if (s.hasLongTailCalls) this.withLongTailCalls.add(body.index);
      if (!s.hasTailCalls && !s.grows && s.callsIndirectly.length === 0) this.steady.add(body.index);
      this.callees[body.index] = [...new Set<u32>(byTables ? s.calls.concat(s.callsIndirectly.map(ofType)) : s.calls.slice())];
      for (const g of bodies.length < most ? this.callees[body.index] : []) {
        const other = g < imported ? undefined : this.m.bodies.at(g - imported);
        if (other !== undefined && other.end - other.start <= this.small && !seen.has(g)) seen.add(g), bodies.push(other);
      }
      if (body.end - body.start <= this.small && !s.hasTailCalls) this.slight.add(body.index);
    }
    if (byTables) for (const f of this.m.declared) for (const t of this.m.funcs[f].line) this.callees[ofType(t)].push(f);
    for (let before = -1; before !== this.steady.size; ) {
      before = this.steady.size;
      for (const f of [...this.steady]) if (!this.callees[f].every(g => this.steady.has(g))) this.steady.delete(f);
    }
    const isElsewhere = (g: u32): boolean => g >= imported && !given.has(g) && !(this.steady.has(g) && this.callees[g].length === 0);
    this.guardCycles(bodies, f => !byTables && ((this.m.declared.has(f) && !this.steady.has(f)) || this.callees[f].some(isElsewhere)));
    this.guardChains(bodies);
  }
}
