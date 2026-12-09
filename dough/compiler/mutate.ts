"use dough";
import { setAside } from "./body.ts";
import { instruction } from "./dump.ts";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";
import { Verifier } from "./verify.ts";

const NUMBERS = [-2147483648, -100000, -1, 0, 1, 2, 7, 100000, 2147483647, 4294967295];

/** Makes a mistake, as a pass of the compiler might. It is there to test what comes after. */
export class Mutator {
  private state: i32;
  private readonly all: Ins[];
  private readonly operands: Var[] = [];
  private moved = "";
  private last: Ins | null = null;

  constructor(
    private readonly p: Program,
    private readonly fn: Fn,
    seed: i32,
  ) {
    this.state = Math.imul(seed + 1, 0x9e3779b1 | 0) ^ Math.imul(fn.id, 0x85ebca6b | 0);
    this.all = fn.blocks.flatMap(b => b.ins.filter(ins => ins.op !== Op.Nop && ins.op !== Op.FactDef && ins.op !== Op.FactUse));
    for (const ins of this.all) eachOperand(ins, v => void (v.kind !== VK.Global && this.operands.push(v)));
  }

  private below(n: int): int {
    this.state = (Math.imul(this.state, 1103515245) + 12345) | 0;
    return 0 + ((this.state >>> 8) % n);
  }

  private pick<T>(list: T[]): T {
    return list[this.below(list.length)];
  }

  private like(v: Var): Var {
    const how = this.below(8);
    const isCaught = (o: Ins): boolean => o.throws && o.dst?.type.kind === v.type.kind && o.handler?.ins.includes(this.last!) === true;
    const failed = this.all.find(isCaught);
    if (failed !== undefined && how < 4) return failed.dst!;
    if (v.type.kind === TK.Int && how < 2) {
      const n = v.kind === VK.Const && how === 0 ? v.num + this.pick([-1, 1]) : this.pick(NUMBERS);
      return this.p.constant(this.p.types.range(n, n), n, "");
    }
    const alike = this.operands.filter(o => o !== v && (how < 4 ? o.type === v.type : how === 7 || o.type.kind === v.type.kind));
    return alike.length > 0 ? this.pick(alike) : v;
  }

  private near(t: Type): Type {
    const ts = this.p.types;
    if (t.kind === TK.Int && this.below(2) === 0)
      return this.pick([ts.range(0, 3), ts.range(1, 9), ts.u32, ts.i32, ts.int, ts.range(t.lo, t.hi - 1)]);
    if (t.kind === TK.Union && this.below(2) === 0) return this.pick(t.members);
    if (t.isView() && this.below(2) === 0) return t.kind === TK.Ref ? ts.pinned(t.elem!) : ts.lasting(t);
    if (t.cls?.isStage === true && this.below(2) === 0)
      return this.pick(
        this.all
          .filter(o => o.op === Op.Is)
          .map(o => o.ty!)
          .concat([this.pick(this.p.stages!.nodes).type!]),
      );
    const isAny = this.below(4) === 0;
    return this.pick(
      this.fn.vars
        .filter(v => isAny || v.type.kind === t.kind)
        .map(v => v.type)
        .concat([t]),
    );
  }

  private place(place: Place): Place {
    const steps = place.projs.slice();
    if (steps.length > 0 && this.below(12) === 0) return new Place(place.base, place.deref, steps.slice(0, -1), steps.at(-1)!.from);
    if (this.below(20) === 0) return new Place(place.base, !place.deref, steps, place.type);
    if (steps.length === 0 || this.below(3) === 0) return new Place(this.like(place.base), place.deref, steps, place.type);
    const i = this.below(steps.length);
    const s = steps[i];
    if (s.kind === PK.Field) {
      const f = s.field!.owner.isStage && this.below(2) === 0 ? this.pick(this.p.stages!.fields) : this.pick(s.from.cls!.fields);
      const type = this.below(2) === 0 ? s.type : this.p.types.fieldType(s.from, f);
      steps[i] = new Proj(s.kind, f, null, f.owner.isStage ? f.owner.type! : s.from, type);
      return new Place(place.base, place.deref, steps, i === steps.length - 1 ? type : place.type);
    }
    const keeps = s.index === null || this.below(2) === 0;
    steps[i] = new Proj(s.kind, null, keeps ? s.index : this.like(s.index!), s.from, s.type);
    steps[i].checked = s.checked && !keeps;
    return new Place(place.base, place.deref, steps, place.type);
  }

  private move(ins: Ins, keeps: boolean, returns: boolean): void {
    const from = this.fn.blocks.find(b => b.ins.includes(ins))!;
    const to = this.below(2) === 0 ? from : this.pick(this.fn.blocks);
    const copy = ins.clone();
    copy.dst = ins.dst;
    copy.a = ins.a;
    copy.b = ins.b;
    copy.place = ins.place;
    copy.args = ins.args.slice();
    copy.handler = ins.handler;
    copy.module = ins.module;
    if (!keeps) from.ins.splice(from.ins.indexOf(ins), 1);
    const at = this.below(to.ins.length);
    if (returns) to.ins.splice(at, 0, copy);
    this.moved = (keeps ? "copied" : returns ? "moved" : "dropped") + " from B" + from.order + " to B" + to.order + " at " + at;
  }

  /** What `ins` takes is moved to another variable some time before. */
  private relocate(ins: Ins): void {
    const from = this.fn.blocks.find(b => b.ins.includes(ins))!;
    const to = this.below(3) > 0 ? from : this.fn.blocks[Math.max(from.order - 1 - this.below(4), 0)];
    const i = ins.args.findIndex(a => !this.p.types.isCopy(a.type));
    const move = new Ins(Op.Mov, ins.pos);
    move.a = i < 0 ? ins.a : ins.args[i];
    if (move.a === null || this.p.types.isCopy(move.a.type)) return;
    move.dst = new Var(this.fn.vars.length, VK.Temp, move.a.type);
    this.fn.vars.push(move.dst);
    if (i < 0) ins.a = move.dst;
    else ins.args[i] = move.dst;
    to.ins.splice(this.below(to === from ? from.ins.indexOf(ins) + 1 : to.ins.length), 0, move);
  }

  private redirect(ins: Ins): void {
    const how = this.below(4);
    if (ins.op === Op.Br && how === 0) [ins.to, ins.other] = [ins.other, ins.to];
    else if (ins.targets.length > 0 && how < 2) ins.setTarget(this.below(ins.targets.length), this.pick(this.fn.blocks));
    else if (ins.other !== null && how < 3) ins.other = how === 1 ? (ins.to ?? ins.other) : this.pick(this.fn.blocks);
    else if (ins.to !== null) ins.to = ins.other ?? this.pick(this.fn.blocks);
    else ins.impossible = ins.op === Op.Trap;
  }

  private change(ins: Ins): void {
    const isEnd = ins.op >= Op.Jmp;
    switch (this.below(17)) {
      case 16:
        return this.relocate(ins);
      case 0:
      case 1:
        if (ins.a !== null) ins.a = this.like(ins.a);
        return;
      case 2:
        if (ins.b !== null) ins.b = this.like(ins.b);
        return;
      case 3: {
        const i = this.below(ins.args.length + 1);
        if (i < ins.args.length) ins.args[i] = this.like(ins.args[i]);
        return;
      }
      case 4:
      case 5:
        if (ins.place !== null) ins.place = this.place(ins.place);
        return;
      case 6:
        if (ins.dst !== null) ins.dst.type = this.near(ins.dst.type);
        return;
      case 7:
        if (ins.dst !== null) ins.dst = this.pick(this.fn.vars.filter(v => v.type === ins.dst!.type));
        return;
      case 8:
        return isEnd ? this.redirect(ins) : this.move(ins, false, false);
      case 9:
        return isEnd ? this.redirect(ins) : this.move(ins, this.below(2) === 0, true);
      case 10:
        if (ins.op === Op.Bin) ins.sub = (ins.sub >= B.Lt ? B.Lt + this.below(B.Neg - B.Lt) : this.below(B.Lt)) as B;
        if (ins.op === Op.Is) ins.ty = this.near(ins.ty!);
        if (ins.stage > 0) ins.stage = this.below(this.p.stages!.nodes.length);
        if (ins.final > 0 && this.below(2) === 0) ins.final = this.pick([...this.p.stages!.finals]);
        if (ins.op === Op.Call) ins.fn = this.pick(this.all.filter(o => o.op === Op.Call)).fn;
        if (ins.op === Op.Prim) ins.name = this.pick(this.all.filter(o => o.op === Op.Prim)).name;
        return;
      case 11:
        ins.checked = false;
        return;
      case 12:
        ins.wraps ||= ins.op === Op.Conv && !ins.checked;
        ins.init = !ins.init;
        ins.clears = false;
        return;
      case 13:
        if (ins.dst !== null && ins.place !== null) ins.op = this.pick([Op.Load, Op.Borrow, Op.Addr, Op.MoveOut, Op.Len]);
        else if (ins.place !== null) ins.op = this.pick([Op.Store, Op.MoveIn]);
        else if (ins.op <= Op.Conv) ins.op = this.pick([Op.Mov, Op.Conv]);
        return;
      case 14:
        ins.handler = null;
        ins.throws &&= this.below(2) === 0;
        ins.cases = ins.cases.map(c => (ins.op === Op.Prim ? 0 : c + 1));
        return;
      default:
        if (ins.dst !== null) ins.dst.zeroed = !ins.dst.zeroed;
    }
  }

  private describe(ins: Ins): string {
    const flags = [
      ins.init,
      ins.clears,
      ins.wraps,
      ins.throws,
      ins.impossible,
      ins.dst?.zeroed === true,
      ins.place === null || ins.isProven(),
    ];
    return instruction(ins) + " " + flags.map(f => +f).join("") + ins.cases.join() + " " + ins.stage + " " + ins.final;
  }

  private shape(): string {
    return this.fn.blocks.map(b => b.ins.map(ins => this.all.indexOf(ins)).join()).join(";");
  }

  /** What safety hangs on: what leads to an index, a narrowing or a primitive, and what decides whether it is reached. */
  private isDelicate(ins: Ins): boolean {
    return ins.op === Op.Br || ins.op === Op.Conv || ins.op >= Op.Len || ins.place?.projs.some(s => s.kind !== PK.Field) === true;
  }

  private isAboutOwners(ins: Ins): boolean {
    let isSo = ins.op === Op.MoveIn || ins.op === Op.MoveOut;
    eachOperand(ins, v => void (isSo ||= !this.p.types.isCopy(v.type) || this.p.types.holdsView(v.type)));
    return isSo;
  }

  private once(among: Ins[]): string {
    for (;;) {
      const ins = (this.last = this.pick(among));
      const before = this.describe(ins);
      const shape = this.shape();
      this.change(ins);
      if (this.describe(ins) !== before) return before + "  ->  " + this.describe(ins);
      if (this.shape() !== shape) return before + "  " + this.moved;
    }
  }

  /** What it has done. */
  run(): string {
    const matters = this.below(3) > 0 ? (ins: Ins): boolean => this.isDelicate(ins) : (ins: Ins): boolean => this.isAboutOwners(ins);
    const hot = this.fn.blocks.filter(b => !b.cold).flatMap(b => b.ins.filter(ins => matters(ins) && this.all.includes(ins)));
    let done = this.once(hot.length > 0 && this.below(4) > 0 ? hot : this.all);
    while (this.below(3) === 0) {
      const at = this.all.indexOf(this.last!);
      const near = this.all.slice(Math.max(at - 6, 0), at + 7).filter(ins => this.fn.blocks.some(b => b.ins.includes(ins)));
      if (near.length > 0) done += "  AND  " + this.once(near);
    }
    return done;
  }
}

/** Each function of the program gets copies with a mistake, and calls the one that the global `MUTANT` names. Those that are found out only trap. */
export class Mistakes {
  private readonly made = new Set<Fn>();

  constructor(
    private readonly p: Program,
    private readonly seed: string | undefined,
  ) {}

  private spoil(copy: Fn, fn: Fn): void {
    const original = setAside(fn);
    copy.takeOver(fn);
    original.giveTo(fn);
    copy.cls = fn.cls;
    copy.isCtor = fn.isCtor;
    console.error("MISTAKE " + copy.name + ": " + new Mutator(this.p, copy, Number(this.seed) | 0).run());
    countDefinitions(copy);
  }

  private copy(fn: Fn): Fn {
    const copy = new Fn(this.p.fns.length, "~" + this.p.fns.length + " " + fn.name, fn.module, fn.pos);
    this.p.fns.push(copy);
    this.spoil(copy, fn);
    this.made.add(copy);
    return copy;
  }

  /** For what a program has written. One process has to write all of it. */
  accepted(fn: Fn, add: (name: string) => Fn, examine: (fn: Fn) => string[]): Fn[] {
    if (this.seed === undefined) return [];
    return fn.blocks.slice(0, fn.blocks.length > 300 ? 1 : 5).flatMap(() => {
      const copy = add("~" + this.p.fns.length + " " + fn.name);
      this.spoil(copy, fn);
      const why = examine(copy);
      console.error(why.length > 0 ? "REFUSED " + copy.name + ": " + why[0] : "ACCEPTED " + copy.id);
      return why.length > 0 ? [] : [copy];
    });
  }

  choose(fn: Fn, copies: Fn[]): void {
    if (copies.length === 0) return;
    const which = this.p.globals.find(g => g.name === "MUTANT")!;
    const temp = (t: Type): Var => fn.vars[fn.vars.push(new Var(fn.vars.length, VK.Temp, t)) - 1];
    const load = new Ins(Op.Load, fn.pos);
    load.place = new Place(which, false, [], which.type);
    load.dst = temp(which.type);
    const choice = new Ins(Op.Switch, fn.pos);
    choice.a = load.dst;
    choice.other = fn.blocks[0];
    const blocks = [new Block(-1)];
    blocks[0].ins.push(load, choice);
    for (const copy of copies) {
      const call = new Ins(Op.Call, fn.pos);
      const leave = new Ins(Op.Ret, fn.pos);
      call.fn = copy;
      call.args = fn.params.slice();
      const cell = fn.params.at(0)?.type.cls ?? null;
      if (cell?.isClosure === true && cell!.fields.length === 0) (call.args[0] = this.p.constant(cell!.type!, 0, "")).cell = cell;
      if (!fn.ret!.isUnit()) call.dst = leave.a = temp(fn.ret!);
      const b = new Block(-1 - blocks.length);
      b.ins.push(call, fn.ret!.kind === TK.Never ? new Ins(Op.Trap, fn.pos) : leave);
      choice.addCase(copy.id);
      choice.addTarget(b);
      blocks.push(b);
    }
    fn.blocks = [blocks[0], ...fn.blocks, ...blocks.slice(1)];
    for (let i = 0; i < fn.blocks.length; i++) fn.blocks[i].order = i;
    for (const b of blocks) b.reachable = true;
    for (const b of fn.blocks) b.loopEnd += b.isLoop ? 1 : 0;
    countDefinitions(fn);
  }

  make(roots: Fn[], groups: Fn[][]): void {
    if (this.seed === undefined) return;
    const reach = new Reach(this.p);
    reach.run(roots);
    const which = this.p.globals.find(g => g.name === "MUTANT")!;
    const here = which.home!.path.slice(0, which.home!.path.lastIndexOf("/"));
    for (const group of groups) {
      for (const fn of group.filter(each => each.reachable)) {
        if (
          !fn.module.path.startsWith(here) ||
          fn.module === which.home ||
          fn.resumable ||
          fn.isInit ||
          fn.directives.some(d => d !== "use total")
        )
          continue;
        fn.blocks = fn.blocks.filter(b => b.reachable);
        for (const b of fn.blocks) if (b.isLoop) b.loopEnd = fn.blocks.filter(o => o.order < b.loopEnd).length;
        for (let i = 0; i < fn.blocks.length; i++) fn.blocks[i].order = i;
        const copies = fn.blocks.slice(0, 24).map(() => this.copy(fn));
        this.choose(fn, copies);
        group.push(...copies);
      }
    }
    new Verifier(this.p, reach).run([...this.made]);
    this.dropRefused();
  }

  dropRefused(): void {
    if (this.seed === undefined) return;
    const found = this.p.diags.filter(d => d.code === "verify" && d.fn !== null && this.made.has(d.fn));
    for (const d of found) this.p.diags.splice(this.p.diags.indexOf(d), 1);
    for (const fn of new Set<Fn>(found.map(d => d.fn!))) {
      console.error("REFUSED " + fn.name + ": " + found.find(d => d.fn === fn)!.message);
      const b = new Block(0);
      b.ins.push(new Ins(Op.Trap, fn.pos));
      b.last().name = "refused";
      b.order = 0;
      b.reachable = true;
      fn.blocks = [b];
      for (const v of fn.vars) v.zeroed = false;
      this.made.delete(fn);
    }
  }

  tell(): void {
    if (this.seed !== undefined) for (const fn of this.made) console.error("ACCEPTED " + fn.id);
  }

  /** Memory does not depend on it. */
  ignoreTheRest(): void {
    if (this.seed === undefined) return;
    const kept = this.p.diags.filter(d => d.code === "verify");
    this.p.diags.length = 0;
    this.p.diags.push(...kept);
  }
}
