"use dough";
// Makes of an interpreter and a program for it a function that does what the two do.
// Nothing here has to be right for the result to be safe: it is made of instructions of the interpreter that have all their checks, in an
// order that the interpreter has, on operands of the types that it expects. The prover sees it afterwards.
import { Bytecode, Dispatch, Gap, GiveUp, Interpreter, Known, State, Unit, Work } from "./futamura-parts.ts";
import { Steps } from "./futamura-steps.ts";
import { Part, Val } from "./futamura-values.ts";
import { Block, Fn, Ins, Op, VK, Var, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { isPure, layOut, tidy } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand, findUses } from "./template.ts";
import { TK } from "./types.ts";

const MOST_VERSIONS = 4;
/** How many there may be besides the first ones before each instruction gets fewer. */
const MORE_VERSIONS = 120;
const MOST_CHOICES = 6;
/** For one instruction of the program. */
const MOST_WRITTEN = 600;
const MOST_VISITS = 300;
const UNKNOWN = new Known(NaN, false, false, null);

class Version {
  constructor(
    readonly parts: string[],
    readonly block: Block,
  ) {}
}

export class Futamura extends Steps {
  private readonly units = new Map<string, Unit>();
  private readonly counts = new Map<number, int>();
  private readonly versions = new Map<Block, Gc<Version[]>>();
  private frameHome: Var;
  // What one attempt learns for the next.
  private isDiscovery = true;
  private hasGrown = false;
  private mostVersions = MOST_VERSIONS;
  private readonly general = new Set<number>();
  private readonly crowded = new Set<number>();
  private readonly withoutStack = new Set<number>();
  private readonly loose = new Set<string>();

  constructor(
    p: Program,
    t: Interpreter,
    code: Bytecode,
    private readonly largest: int,
  ) {
    super(p, t, code);
    this.frameHome = t.pc;
  }

  // ── where ways meet inside an instruction ──

  private describe(k: Known): string {
    return (k.isRelative ? "r" : k.isData ? "d" : "") + k.n + (k.choices?.join() ?? "");
  }

  private partFor(v: Var, x: Val): string {
    const k = this.known(x, 0);
    if (!isNaN(k.n)) return this.describe(k);
    const r = this.domain(x.table?.root ?? x.base);
    const isTold = x.table !== null || x.choices !== null || x.isFromStack;
    return v.defs > 1 && !isTold ? "" : "v" + x.v.id + (x.v.type.kind === TK.Int && r.isSmall() ? r.toString() : "");
  }

  /** False if there is nothing more to write. */
  private meet(at: Block): boolean {
    const s = this.s;
    const where = this.unit!.pc + " " + at.order + " ";
    const live = this.t.live.get(at)!;
    if (this.loose.has(where + live.length)) {
      this.flush();
      this.settleRegisters(true);
      s.frame = null;
    }
    const parts: string[] = [];
    const env = new Map<Var, Val>();
    for (const v of live) {
      const x = s.env.get(v);
      const part = x === undefined || this.loose.has(where + parts.length) ? "" : this.partFor(v, x);
      parts.push(part);
      if (x === undefined) continue;
      if (part !== "") env.set(v, x);
      else if (!s.homed.has(v)) this.mov(this.home(v), this.typed(x, v.type));
    }
    const registers = [...s.registers].map(([r, x]) => r + "=" + this.describe(this.known(x, 0)));
    parts.push([s.frame?.id ?? -1, ...registers.sort(), ...[...s.cells].map(([i, k]) => i + ":" + this.describe(k)).sort()].join());
    if (!this.versions.has(at)) this.versions.set(at, []);
    const all = this.versions.get(at)!;
    const old = all.find(o => o.parts.every((part, i) => part === parts[i]));
    const block = old?.block ?? this.block(this.cur.cold);
    block.cold &&= this.cur.cold;
    this.jump(block);
    if (old !== undefined) return false;
    all.push(new Version(parts, block));
    this.cur = block;
    s.homed.clear();
    for (const [v, r] of [...s.ranges]) if (!r.isSmall()) s.ranges.delete(v);
    for (const [v, x] of env) if (x.base === s.frame) env.set(v, this.plus(x.base, x.offset));
    for (const [r, x] of s.registers) if (!x.isConst()) s.registers.set(r, this.plus(x.base, x.offset));
    s.env = env;
    return true;
  }

  /** False if nothing has been told apart. */
  private loosen(): boolean {
    let worst: Block | null = null;
    const rank = (b: Block): number => (b.isLoop ? 1e9 - b.order : this.versions.get(b)!.length);
    for (const [b, all] of this.versions) if (all.length > 1 && (worst === null || rank(b) > rank(worst))) worst = b;
    if (worst === null) return false;
    const all = this.versions.get(worst)!;
    for (let i = 0; i < all[0].parts.length; i++)
      if (all.some(o => o.parts[i] !== all[0].parts[i])) this.loose.add(this.unit!.pc + " " + worst.order + " " + i);
    return true;
  }

  private follow(w: Work): void {
    this.s = w.s;
    this.cur = w.cur;
    for (let at: Block | null = w.at, arrives = w.arrives; at !== null; arrives = true) {
      if (arrives && at === this.t.head) return this.next();
      if (arrives && this.t.isJoin(at)) {
        if (this.s.frame !== null && this.s.cells.size === 0 && this.t.shared.has(at)) return void this.leave(this.cur, this.s, at, -1);
        if (!this.meet(at)) return;
      }
      for (let i = 0; i < at.ins.length - 1; i++) this.instruction((this.origin = at.ins[i]));
      at = this.end((this.origin = at.last()));
    }
  }

  // ── from one instruction to the next ──

  private leave(from: Block, s: State, at: Block, pc: number): Gap {
    const gap = new Gap(from, s, at, pc);
    this.unit!.gaps.push(gap);
    return gap;
  }

  private edge(pc: number): Block {
    return this.leave(this.block(false), this.s.copy(), this.t.head, pc).block;
  }

  private next(): void {
    if (this.unit!.pc === -2) {
      for (const v of this.t.live.get(this.t.head)!) {
        if (v.defs > 1 || this.isSolid(v)) continue;
        const x = this.get(v);
        if ((this.lasting.get(v)?.v ?? x.v) !== x.v) throw new GiveUp("there are several ways into the loop");
        this.lasting.set(v, x);
        this.born.set(x.base, this.domain(x.base));
      }
      this.exchange(NaN, false, true);
    }
    const pc = this.get(this.t.pc);
    if (pc.isConst()) return void this.leave(this.cur, this.s, this.t.head, pc.num());
    const table = pc.table;
    const choice = this.emit(Op.Switch, null, table?.root ?? pc.v, null);
    if (table !== null) {
      const counts = new Map<number, int>();
      this.domain(table.root).each(x => void counts.set(table.at(x), (counts.get(table.at(x)) ?? 0) + 1));
      const edges = new Map<number, Block>();
      for (const [n] of [...counts].sort((a, b) => b[1] - a[1])) edges.set(n, this.edge(n));
      choice.other = [...edges.values()][0];
      this.domain(table.root).each(x => {
        if (edges.get(table.at(x)) === choice.other) return;
        choice.addCase(x);
        choice.addTarget(edges.get(table.at(x))!);
      });
    } else if (!pc.isFromStack) {
      if (pc.choices === null && this.unit!.pc !== -2) throw new GiveUp("there is no telling what comes next");
      const all = pc.choices?.slice() ?? this.code.entries.slice();
      choice.cases = all.slice(1);
      choice.targets = choice.cases.map(n => this.edge(n));
      choice.other = this.edge(all[0]);
    } else {
      this.unit!.dispatches.push(new Dispatch(choice, this.s));
      this.cur = choice.other = this.block(true);
      this.trap("there is no instruction here");
    }
  }

  private merged(old: Known, more: Known): Known {
    const all = [...new Set<number>([...old.possible(), ...more.possible()])];
    if (old.equals(more) && (old.choices === null) === (more.choices === null) && all.length === old.possible().length) return old;
    if (old.possible().length > 0 && more.possible().length > 0 && all.length <= MOST_CHOICES)
      return all.length === old.possible().length ? old : new Known(NaN, false, false, all);
    for (const n of all) this.pushed.add(n);
    return isNaN(old.n) && old.choices === null ? old : UNKNOWN;
  }

  private arrive(gap: Gap): void {
    const s = (this.s = gap.s);
    this.cur = gap.block;
    const top = this.t.top;
    const now = top === null || this.withoutStack.has(gap.pc) ? null : this.get(top);
    if (now === null || (now.isConst() && now.num() === 0)) s.frame = null;
    const height = now === null ? 0 : now.isConst() && s.frame === null ? now.num() : now.base === s.frame ? now.offset : NaN;
    let shape = "";
    for (let i = 0; i < height; i++) shape += !s.cells.has(i) ? "?" : s.cells.get(i)!.possible().length > 0 ? "c" : "-";
    const keyOf = (rest: string): string => gap.at.order + " " + gap.pc + " " + rest;
    let key = keyOf((s.frame === null ? "0" : "r") + shape);
    if (height > 0 && !this.isDiscovery && !this.units.has(key) && !this.general.has(gap.pc)) {
      let grows = false;
      for (let u = this.unit; u !== null; u = u.parent) grows ||= u.pc === gap.pc && u.cells.length < height;
      if (grows) this.general.add(gap.pc);
      if ((this.counts.get(gap.pc) ?? 0) >= this.mostVersions) this.crowded.add(gap.pc);
      this.hasGrown ||= grows;
    }
    const moves =
      now !== null && (!(height >= 0) || shape.includes("?") || this.isDiscovery || this.general.has(gap.pc) || this.crowded.has(gap.pc));
    for (const i of [...s.cells.keys()]) if (i >= height) s.cells.delete(i);
    if (moves) {
      for (const k of s.cells.values()) for (const n of k.possible()) this.pushed.add(n);
      gap.top = now;
      key = keyOf("r");
    }
    const shift = moves ? height : 0;
    const vars = new Map<Var, Known>();
    for (const v of this.t.live.get(gap.at)!) {
      const x = v === top || v === this.t.pc || this.lasting.has(v) ? undefined : s.env.get(v);
      if (x !== undefined && !isNaN(this.known(x, shift).n)) vars.set(v, this.known(x, shift));
    }
    const registers = new Map<number, Known>();
    for (const [r, x] of s.registers) if (!isNaN(this.known(x, shift).n)) registers.set(r, this.known(x, shift));
    let to = this.units.get(key);
    if (to === undefined) {
      const cells: Known[] = [];
      for (let i = 0; i < height && !moves; i++) cells.push(s.cells.get(i)!);
      to = new Unit(gap.at, gap.pc, moves || s.frame !== null, cells, this.block(false), this.unit);
      to.vars = vars;
      to.registers = registers;
      this.units.set(key, to);
      this.counts.set(gap.pc, (this.counts.get(gap.pc) ?? 0) + 1);
    } else {
      const before = to.vars.size + to.registers.size;
      for (const [v, k] of [...to.vars]) if (!k.equals(vars.get(v))) to.vars.delete(v);
      for (const [r, k] of [...to.registers]) if (!k.equals(registers.get(r))) to.registers.delete(r);
      to.isDirty ||= to.vars.size + to.registers.size < before;
      for (let i = 0; i < to.cells.length; i++) {
        const both = this.merged(to.cells[i], s.cells.get(i)!);
        to.isDirty ||= both !== to.cells[i];
        to.cells[i] = both;
      }
    }
    gap.to = to;
  }

  private start(u: Unit): void {
    const s = (this.s = new State());
    this.cur = this.block(false);
    const enter = new Ins(Op.Jmp, this.origin.pos);
    enter.to = this.cur;
    u.first.ins = [enter];
    if (u.pc === -2) return this.takeParameters();
    if (u.isRelative) s.frame = this.read(this.frameHome).v;
    if (u.pc >= 0) s.env.set(this.t.pc, this.constant(u.pc, this.t.pc.type));
    const top = this.t.top;
    if (top !== null) s.env.set(top, this.valueOf(new Known(u.cells.length, u.isRelative, false, null), top.type));
    for (const [v, k] of u.vars) s.env.set(v, this.valueOf(k, v.type));
    for (const [r, k] of u.registers) s.registers.set(r, this.valueOf(k, this.ts.int));
    for (let i = 0; i < u.cells.length; i++) s.cells.set(i, u.cells[i]);
  }

  private takeParameters(): void {
    this.lasting.clear();
    for (const v of this.t.fn.params) {
      const given = this.fn.params[v.index];
      this.set(v, new Val(given));
      if (v.name !== this.t.names.code) continue;
      const sized = this.emit(Op.Prim, v.type, null, null);
      sized.name = "atLeast";
      sized.ty = v.type.elem;
      sized.args = [given, this.number(this.code.words.length).v];
      for (const none of [0, 0]) sized.addCase(none);
      sized.isStable = true;
      this.set(v, new Val(sized.dst!));
      this.get(v).part = Part.Code;
    }
  }

  private evaluate(u: Unit): void {
    this.unit = u;
    u.isDirty = false;
    for (let isDone = false; !isDone;) {
      u.gaps = [];
      u.dispatches = [];
      this.versions.clear();
      this.start(u);
      const before = this.fn.vars.length;
      this.work.push(new Work(this.s, u.at, this.cur, false));
      let visits = 0;
      for (isDone = true; this.work.length > 0 && isDone;) {
        this.follow(this.work.pop()!);
        if (this.fn.vars.length - before > MOST_WRITTEN || ++visits > MOST_VISITS) isDone = !this.loosen();
      }
      this.work.length = 0;
      u.written = this.fn.vars.length - before;
    }
    for (const gap of u.gaps.slice()) if (!gap.stores && !gap.loads) this.arrive(gap);
  }

  private fill(gap: Gap): void {
    const s = (this.s = gap.s);
    this.cur = gap.block;
    const to = gap.to;
    if (to === null) {
      const leave = this.cur.ins.pop()!;
      for (const [r, home] of this.registerHomes) {
        if (gap.loads) this.mov(home, this.element(Op.Load, Part.Registers, this.number(r).v, null).dst!);
        if (gap.loads) this.cur.ins[this.cur.ins.length - 2].isStable = true;
        else if (this.assigned.has(r) && this.code.isSeen(r, gap.seen))
          this.element(Op.Store, Part.Registers, this.number(r).v, this.typed(s.registers.get(r) ?? new Val(home), home.type));
      }
      return void this.cur.ins.push(leave);
    }
    const top = gap.top;
    if (top !== null) this.flush();
    if (top !== null) this.mov(this.frameHome, this.typed(top, this.frameHome.type));
    else if (to.isRelative) this.mov(this.frameHome, this.typed(new Val(s.frame!), this.frameHome.type));
    for (const [i, k] of s.cells)
      if (isNaN(to.cells[i as int].n) && !isNaN(k.n))
        this.mov(
          this.homeIn(this.cellHomes, i, this.samples.get(Part.Stack)!.type),
          this.typed(this.cell(i), this.samples.get(Part.Stack)!.type),
        );
    for (const [r, x] of s.registers)
      if (!to.registers.has(r)) this.mov(this.registerHomes.get(r)!, this.typed(x, this.registerHomes.get(r)!.type));
    for (const v of this.t.live.get(to.at)!) {
      const x = s.env.get(v);
      if (x !== undefined && v.defs > 1 && v !== this.t.top && v !== this.t.pc && !to.vars.has(v) && !s.homed.has(v))
        this.mov(this.home(v), this.typed(x, v.type));
    }
    this.jump(to.first);
  }

  /** The one that is first in the program. */
  private dirty(): Unit | null {
    let first: Unit | null = null;
    for (const u of this.units.values()) if (u.isDirty && (first === null || u.pc < first.pc)) first = u;
    if (first !== null) return first;
    for (const u of [...this.units.values()]) {
      this.unit = u;
      for (const d of u.dispatches) {
        for (const n of [...this.pushed]) {
          if (d.ins.cases.includes(n)) continue;
          const gap = this.leave(this.block(false), d.s.copy(), this.t.head, n);
          d.ins.addCase(n);
          d.ins.addTarget(gap.block);
          this.arrive(gap);
          first = u;
        }
      }
    }
    return first === null ? null : this.dirty();
  }

  /** Removes what sets a variable that is not used before it is set again. */
  private prune(): void {
    const { blocks, vars } = this.fn, live = new Bits(vars.length);
    /** True if it has removed something. */
    const goBack = (b: Block, starts: Bits[], removes: boolean): boolean => {
      const size = b.ins.length;
      live.words.fill(0);
      successors(b.last(), to => void live.addAll(starts[to.order]));
      for (let i = size - 1; i >= 0; i--) {
        const ins = b.ins[i], dst = ins.dst;
        if (removes && dst !== null && !live.has(dst.id) && isPure(ins) && !dst.isPinned) {
          b.ins.splice(i, 1);
          continue;
        }
        if (dst !== null) live.delete(dst.id);
        eachOperand(ins, v => (v.kind < VK.Global ? live.add(v.id) : undefined));
      }
      return b.ins.length < size;
    };
    for (let round = 0, removed = true; round < 3 && removed; round++) {
      findUses(this.fn);
      const starts = blocks.map(() => new Bits(vars.length));
      for (let changed = true; changed; ) {
        changed = false;
        for (let i = blocks.length - 1; i >= 0; i--) {
          goBack(blocks[i], starts, false);
          changed = starts[i].addAll(live) || changed;
        }
      }
      removed = false;
      for (const b of blocks) removed = goBack(b, starts, true) || removed;
    }
  }

  /** What follows may have no more than one version once this has. */
  private startsCrowd(pc: number): boolean {
    for (const u of this.units.values()) if (u.pc < pc && this.crowded.has(u.pc) && u.gaps.some(gap => gap.to?.pc === pc)) return false;
    return true;
  }

  private attempt(fn: Fn): void {
    fn.blocks = [];
    fn.params = this.t.fn.params.map(v => new Var(v.index, VK.Param, v.type));
    for (const v of fn.params) v.index = v.id;
    fn.vars = fn.params.slice();
    for (const all of [this.registerHomes, this.cellHomes]) all.clear();
    for (const all of [this.assigned, this.pushed, this.crowded]) all.clear();
    this.units.clear();
    this.counts.clear();
    this.lasting.clear();
    this.homes.clear();
    this.samples.clear();
    this.born.clear();
    this.isOutdated = this.hasGrown = false;
    this.frameHome = this.temp((this.t.top ?? this.t.pc).type);
    this.units.set("", new Unit(this.t.fn.blocks[0], -2, false, [], this.block(false), null));
    let written = 0;
    for (let u = this.dirty(); u !== null && !this.isOutdated; u = this.dirty()) {
      written -= u.written;
      this.evaluate(u);
      written += u.written;
      if (written > this.largest && (this.mostVersions === 1 || this.isDiscovery)) throw new GiveUp("too large");
      if (written > this.largest) break;
    }
    if (!this.isDiscovery && this.mostVersions > 1 && (written > this.largest || this.units.size > this.counts.size + MORE_VERSIONS)) {
      this.mostVersions >>= 1;
      return void (this.isOutdated = true);
    }
    if (!this.hasGrown) for (const pc of this.crowded) if (this.startsCrowd(pc)) this.general.add(pc);
    this.isOutdated ||= this.hasGrown || this.crowded.size > 0;
    if (this.isOutdated) return;
    for (const u of this.units.values()) {
      for (const gap of u.gaps) this.fill(gap);
      for (const gap of u.gaps) written += gap.block.ins.length;
      if (written > this.largest) throw new GiveUp("too large");
    }
    layOut(fn);
    if (!this.isDiscovery) return this.prune();
    const stack = this.samples.get(Part.Stack)?.base;
    const needs = new Set<Block>(
      fn.blocks.filter(b => b.ins.some(ins => ins.op !== Op.Store && (ins.place?.base === stack || ins.args.some(a => a === stack)))),
    );
    for (let size = -1; size < needs.size;) {
      size = needs.size;
      for (const b of fn.blocks.slice().reverse()) successors(b.last(), to => void (needs.has(to) ? needs.add(b) : null));
    }
    for (const u of this.units.values()) if (u.pc >= 0 && !needs.has(u.first)) this.withoutStack.add(u.pc);
    this.isDiscovery = false;
    this.isOutdated = true;
  }

  /** Makes `fn` the copy. Says why not, if it cannot be done. */
  specialize(fn: Fn): string {
    this.fn = fn;
    fn.ret = this.t.fn.ret;
    try {
      do this.attempt(fn);
      while (this.isOutdated);
    } catch (e) {
      if (e instanceof GiveUp) return e.message;
      throw e;
    }
    tidy(fn, this.p);
    return "";
  }
}
