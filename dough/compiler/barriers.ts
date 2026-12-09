"use dough";
import { allocates } from "./contracts.ts";
import { B, Block, Ins, Op, Place, successors, VK, Var } from "./ir.ts";
import { TK, Type, Types } from "./types.ts";

const FAR = 120, LONGEST = 4000, LINES_FOR_A_TEST = 200;
const QUICK = "lodge vecTruncate vecPut vecClaim stackInUse stackUsed stackIsLow stackLeft seen windowAt isMine isTask badgeOf pinOn".split(" ");

function count(line: string, what: string): int {
  return line.includes(what) ? 1 : 0;
}

/** With `m` after the labels from `first` to before `end`. */
function renamed(line: string, first: int, end: int): string {
  let text = "";
  let done = 0;
  for (let at = line.startsWith("L") || line.startsWith("C") ? 0 : line.indexOf("goto "); at >= 0; at = line.indexOf("goto ", done)) {
    const from = line.startsWith("goto ", at) ? at + 5 : at;
    let to = from + 1;
    while (to < line.length && line.charCodeAt(to) >= 48 && line.charCodeAt(to) <= 57) to++;
    const order = to > from + 1 && (line[to] === ";" || line[to] === ":") ? parseInt(line.slice(from + 1, to)) : -1;
    const isInside = order < end && (line[from] === "C" ? order >= first : line[from] === "L" && order > first);
    text += line.slice(done, to) + (isInside ? "m" : "");
    done = to;
  }
  return text + line.slice(done);
}

/** Where the collector need not hear of a store. A mistake here is a premature free. */
export class Barriers {
  /** The blocks that end with a jump to it. None if there is another way in. */
  private readonly ways = new Map<Block, Gc<Block[]>>();
  /** What may or may not have run. */
  private readonly aside = new Set<Ins>();
  private readonly numbers = new Set<Var>();
  /** Of the store that was looked at last. */
  storesNumber = false;
  losesNumber = false;

  constructor(
    private readonly types: Types,
    private readonly pure: Gc<Set<string>>,
  ) {}

  enter(blocks: Block[]): void {
    this.ways.clear();
    this.closings.clear();
    this.doors.clear();
    for (const b of blocks) this.ways.set(b, []);
    for (const b of blocks) successors(b.last(), to => void this.ways.get(to)?.push(b));
    for (const b of blocks) for (const ins of b.ins) if (ins.throws && ins.handler !== null) this.ways.set(ins.handler, []);
    this.ways.set(blocks[0], []);
  }

  /** The collector may run, or code that is not in sight. */
  letsIn(ins: Ins): boolean {
    if (ins.op === Op.Prim) return !this.pure.has(ins.name) && !QUICK.includes(ins.name);
    return allocates(ins) || ins.op === Op.Suspend || (ins.op >= Op.Call && ins.op <= Op.CallValue);
  }

  // ── marking begins only where the collector is let in, so a loop is there twice, and the one for when it is calm has less to test ──

  private readonly closings = new Map<Block, int>();
  /** The free lines after and before an instruction that lets it in. */
  private readonly doors = new Map<int, int>();

  closed(loop: Block, line: int): void {
    this.closings.set(loop, line);
  }

  letIn(from: int, after: int): void {
    this.doors.set(after, from);
  }

  private gainIn(head: Block, blocks: Block[], starts: int[], ends: int[], out: string[]): int {
    const isInside = (b: Block): boolean => b.order >= head.order && b.order < head.loopEnd;
    let gain = 0;
    for (const [b, ways] of this.ways) if (isInside(b) && b !== head && (ways.length === 0 || !ways.every(isInside))) return 0;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      for (let at = starts[i]; at < ends[i] && isInside(b) && !b.cold; at++) {
        gain += 2 * (count(out[at], "PUT_OVER") + count(out[at], "WEAK(") - (this.doors.has(at) ? 1 : 0)) + count(out[at], "PUT(") + count(out[at], "PUT_IN(");
      }
    }
    return gain;
  }

  /** The loops without doors that are in no other loop. */
  seal(blocks: Block[], starts: int[], out: string[]): void {
    for (let i = 0, done = 0; i < blocks.length; i++) {
      const last = this.closings.get(blocks[i]) ?? -1;
      if (starts[i] < done || last < 0) continue;
      done = last;
      let isOpen = false;
      for (let at = starts[i]; at < last; at++) isOpen ||= this.doors.has(at);
      if (isOpen) continue;
      out[starts[i]] += "{enum{sealed=1};";
      out[last] += "}";
    }
  }

  calm(blocks: Block[], starts: int[], ends: int[], out: string[], races: boolean): void {
    for (let i = 0, done = 0; i < blocks.length; i++) {
      const head = blocks[i];
      const first = starts[i] + 1;
      const last = this.closings.get(head) ?? -1;
      if (first < done || last < 0 || last - first > LONGEST || this.gainIn(head, blocks, starts, ends, out) * LINES_FOR_A_TEST < last - first) continue;
      let other = "";
      for (let at = first + 1; at <= last; at++) other += (this.doors.has(at) ? "M" + at + ":;" : renamed(out[at], head.order, head.loopEnd)) + "\n";
      let back = "";
      for (const [after, from] of this.doors) {
        if (after < first || after > last) continue;
        back = "if(IS_CALM)goto E" + first + ";";
        out[from] = "{enum{calm=0};";
        out[after] = (races ? "if(!IS_CALM)goto M" : "if(IS_MARKING)goto M") + after + ";}";
      }
      out[first] = "E" + first + ":if(IS_CALM){enum{calm=1};for(;;){";
      out[last] += "}else for(;;){" + back + "\n" + other;
      done = last;
    }
  }

  /** The collector has not been let in on any way from `made` to that instruction. */
  isJustAfter(made: Ins, from: Block, at: int): boolean {
    return this.isReachedFrom(ins => ins === made, from, at, ins => this.letsIn(ins) && ins.name !== "fixedCopy");
  }

  /** On all ways, and with nothing in between that `stops` it. */
  isReachedFrom(starts: (ins: Ins) => boolean, from: Block, at: int, stops: (ins: Ins) => boolean): boolean {
    const open = [from];
    const seen = new Set<Block>();
    for (let end = at; open.length > 0 && seen.size < 32; end = -1) {
      const b = open.pop()!;
      let i = (end < 0 ? b.ins.length : end) - 1;
      for (; i >= 0 && !starts(b.ins[i]); i--) if (stops(b.ins[i])) return false;
      if (i >= 0) continue;
      const ways = this.ways.get(b)!;
      if (ways.length === 0) return false;
      for (const w of ways) if (!seen.has(w)) seen.add(w), open.push(w);
    }
    return open.length === 0;
  }

  // ── what is known of a value, and of the one that it replaces ──

  /** What `load` has taken from a weak table, or what that leads to, is not kept. Such tables are read when marking ends. */
  isLetGo(load: Ins, v: Var = load.dst!): boolean {
    if (v.defs !== 1 || v.addressed) return false;
    for (const b of this.ways.keys()) {
      for (let at = 0; at < b.ins.length; at++) {
        const ins = b.ins[at];
        if (ins.op === Op.Nop || !(ins.a === v || ins.b === v || ins.place?.base === v || ins.args.includes(v))) continue;
        if (!(this.isCopy(ins) ? this.isLetGo(load, ins.dst!) : this.letsGo(load, ins, v) && this.isJustAfter(load, b, at))) return false;
      }
    }
    return true;
  }

  private letsGo(load: Ins, ins: Ins, v: Var): boolean {
    if (this.letsIn(ins)) return false;
    if (ins.op === Op.Store) return ins.a === v ? ins.place!.isWeak() : !this.types.holdsAddress(ins.a!.type);
    if (ins.op === Op.Load) return !this.types.holdsAddress(ins.dst!.type) || this.isLetGo(load, ins.dst!);
    if (ins.op === Op.Bin) return ins.sub === B.Eq || ins.sub === B.Ne;
    return ins.op === Op.Len || ins.op === Op.Is || ins.name === "sameWord" || ins.name === "addressHash" || ins.name === "hashOfKey";
  }

  private isPlain(v: Var): boolean {
    if (v.kind === VK.Const || !this.types.holdsAddress(v.type) || this.numbers.has(v)) return true;
    return v.defs === 1 && !v.addressed && v.def !== null && (v.def.op === Op.Zero || (this.isCopy(v.def) && this.isPlain(v.def.a!)));
  }

  private isCopy(ins: Ins): boolean {
    if (ins.op === Op.Bin) return ins.sub === B.UShr && ins.b!.kind === VK.Const && ins.b!.num === 0;
    return (ins.op === Op.Mov || ins.op === Op.Conv) && !ins.wraps && !allocates(ins);
  }

  /** What equals a literal can be a string in the heap. */
  private isOfNumbers(t: Type): boolean {
    return !this.types.holdsAddress(t) && !t.has(TK.Str);
  }

  private learn(v: Var): void {
    for (let at = v; at.defs === 1 && !at.addressed; at = at.def!.a!) {
      this.numbers.add(at);
      if (at.def === null || !this.isCopy(at.def)) return;
    }
  }

  private namesIn(place: Place): Own<Var[]> {
    const names = [place.base];
    for (const s of place.projs) if (s.index !== null) names.push(s.index);
    return names;
  }

  private isLike(a: Place, b: Place): boolean {
    return a.deref === b.deref && a.projs.length === b.projs.length && a.projs.every((s, i) => s.kind === b.projs[i].kind && s.field === b.projs[i].field && s.from === b.projs[i].from);
  }

  private isSame(a: Var[], b: Var[]): boolean {
    return a.every((v, i) => v === b[i] || (v.kind === VK.Const && b[i].kind === VK.Const && v.num === b[i].num));
  }

  /** The names as they were before `ins`. False if one had another value. */
  private goBack(names: Var[], ins: Ins): boolean {
    for (let i = 0; i < names.length; i++) {
      if (names[i] !== ins.dst) continue;
      if (!this.isCopy(ins) || ins.a!.addressed || this.aside.has(ins)) return false;
      names[i] = ins.a!;
    }
    return true;
  }

  private mayStoreAddress(ins: Ins): boolean {
    if (ins.op === Op.Store) return !this.isPlain(ins.a!);
    if (ins.op === Op.Prim) return !this.pure.has(ins.name) || ins.cases.some(c => c !== 0);
    return ins.op === Op.MoveIn || ins.op === Op.MoveOut || ins.op === Op.Drop || ins.op === Op.Catch || this.letsIn(ins);
  }

  /** The block through which all ways to `b` go. What lies between is added to `way`. */
  private source(b: Block, way: Ins[]): Block | null {
    const open = [b];
    for (let left = 16; left > 0; left--) {
      const last = open.sort((x, y) => x.order - y.order).pop()!;
      if (last !== b && open.length === 0) return last;
      for (const ins of last.ins) if (last !== b) this.aside.add(ins), way.push(ins);
      const ways = this.ways.get(last)!;
      if (ways.length === 0 || ways.some(w => w.order >= last.order)) return null;
      for (const w of ways) if (!open.includes(w)) open.push(w);
    }
    return null;
  }

  /** The instructions before, the last one first, and what tests and conversions say of the variables that are set once. */
  private wayTo(from: Block, at: int): Own<Ins[]> {
    const way: Ins[] = [];
    this.numbers.clear();
    this.aside.clear();
    for (let b: Block | null = from, end = at; b !== null && way.length < FAR; ) {
      for (let i = end - 1; i >= 0; i--) way.push(b.ins[i]);
      const before = this.source(b, way);
      const isYes = before !== null && this.ways.get(b)!.length === 1 && before.last().op === Op.Br && before.last().to === b && before.last().a!.defs === 1;
      const test = isYes ? before!.last().a!.def : null;
      if (test?.op === Op.Is && this.isOfNumbers(test!.ty!)) this.learn(test!.a!);
      b = before;
      end = b === null ? 0 : b.ins.length - 1;
    }
    for (const ins of way) if (ins.op === Op.Conv && !this.aside.has(ins) && ins.a!.type.isBoxed() && this.isOfNumbers(ins.dst!.type)) this.learn(ins.a!);
    return way;
  }

  look(b: Block, at: int): void {
    const store = b.ins[at];
    const way = this.wayTo(b, at);
    this.storesNumber = this.isPlain(store.a!);
    this.losesNumber = this.storesNumber && store.op === Op.Store && this.heldNumber(store.place!, way);
  }

  private heldNumber(place: Place, way: Ins[]): boolean {
    const names = this.namesIn(place);
    if (names.some(v => v.addressed)) return false;
    const others: Var[][] = [];
    let isUntouched = true;
    for (const ins of way) {
      const seen = this.aside.has(ins) ? null : ins.op === Op.Load ? ins.dst : ins.op === Op.Store ? ins.a : null;
      if (!this.goBack(names, ins)) return false;
      for (let i = others.length - 1; i >= 0; i--) if (!this.goBack(others[i], ins)) others.splice(i, 1);
      if (isUntouched && seen !== null && this.isPlain(seen) && this.isLike(ins.place!, place) && !this.namesIn(ins.place!).some(v => v.addressed)) others.push(this.namesIn(ins.place!));
      isUntouched &&= !this.mayStoreAddress(ins);
      if (others.some(o => this.isSame(o, names))) return true;
      if (!isUntouched && others.length === 0) return false;
    }
    return false;
  }
}
