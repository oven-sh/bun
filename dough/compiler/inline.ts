"use dough";
import { hasGates } from "./demand.ts";
import { Early } from "./early.ts";
import { Frames } from "./frames.ts";
import { B, Block, exposedBy, Fn, Ins, isOfCrew, MOST_STEPS, Op, Origin, PK, Place, Proj, VK, Var, successors } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { Texts } from "./texts.ts";
import { Unmade } from "./unmade.ts";
import { TK, Type } from "./types.ts";

export function isFiller(ins: Ins): boolean {
  return ins.op === Op.Nop || ins.op === Op.FactDef || ins.op === Op.FactUse || ins.op === Op.Touch || ins.op === Op.Require;
}

/** The blocks that lead to `end`, if they change nothing and lead nowhere else but to a trap. */
function wayTo(fn: Fn, end: Block): Set<Block> | null {
  const way = new Set<Block>([fn.blocks[0]]);
  for (const b of way) {
    if (b === end) continue;
    const isIdle = (op: Op): boolean => op <= Op.Load || op === Op.Borrow || (op >= Op.Len && op <= Op.Is) || op === Op.Jmp || op === Op.Br || op === Op.Trap;
    if (!b.ins.every(ins => isFiller(ins) || (isIdle(ins.op) && ins.dst?.type.has(TK.Box) !== true))) return null;
    successors(b.last(), to => void way.add(to));
  }
  let isEntered = !way.delete(end);
  for (const b of fn.blocks) if (!way.has(b)) successors(b.last(), to => void (isEntered ||= way.has(to)));
  return isEntered ? null : way;
}

/** twins.ts knows them by their names. The C compiler puts in place what is left. */
const FOR_TWINS = ["$modulo", "$min", "$max", "$truthy", "$wordOf"];

export function countDefinitions(fn: Fn): void {
  for (const v of fn.vars) {
    v.defs = v.kind === VK.Param ? 1 : 0;
    v.addressed = false;
    v.def = null;
  }
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      const dst = ins.dst;
      if (dst !== null) {
        dst.defs++;
        dst.def = ins;
      }
      const place = ins.place;
      if (place === null || place.deref || (place.base.type.kind === TK.Slice && place.projs.length > 0)) continue;
      if (ins.op === Op.Addr || ins.op === Op.Borrow) place.base.addressed = true;
      if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut || exposedBy(ins) !== null) place.base.defs += 2;
    }
  }
}

export function copyOf(ins: Ins, map: (v: Var) => Var, target: (b: Block) => Block): Ins {
  const c = ins.clone();
  c.origin = ins.origin;
  c.dst = ins.dst === null ? null : map(ins.dst);
  c.a = ins.a === null ? null : map(ins.a);
  c.b = ins.b === null ? null : map(ins.b);
  c.args = ins.args.map(map);
  const place = ins.place;
  if (place !== null) {
    const projs = place.projs.map(s => {
      if (s.index === null) return s;
      const step = new Proj(s.kind, null, map(s.index), s.from, s.type);
      step.checked = s.checked;
      return step;
    });
    c.place = new Place(map(place.base), place.deref, projs, place.type);
  }
  c.handler = !ins.throws || ins.handler === null ? null : target(ins.handler);
  c.to = ins.to === null ? null : target(ins.to);
  c.other = ins.other === null ? null : target(ins.other);
  c.targets = ins.targets.map(target);
  return c;
}

/** The name, if it is a method of `Generator` or `Promise` that the compiler calls. */
export function stepOf(ins: Ins): string {
  const fn = ins.op === Op.Call ? ins.fn! : null, at = fn?.name.lastIndexOf(".$") ?? -1;
  return at > 0 && fn!.module.isLib && fn!.module.path.endsWith("/async.ts") ? fn!.name.slice(at + 1) : "";
}

type Wants = (call: Ins, isCold: boolean, isInLoop: boolean) => boolean;

/** It takes the place of its call after all others have, when more can be said about it. */
function waits(call: Ins): boolean {
  return stepOf(call) !== "" || (call.op === Op.Call && call.fn!.module.isLib && ["$single", "$isShortText", "$isShortAtom", "$sameText", "Growing.add", "Growing.addUnit"].includes(call.fn!.name));
}

function isOfVariable(view: Var): boolean {
  const def = view.defs === 1 ? view.def : null, place = def?.place;
  if (def?.op === Op.Mov) return isOfVariable(def!.a!);
  return def?.op === Op.Borrow && place!.projs.every(s => s.kind === PK.Field) && (place!.deref ? isOfVariable(place!.base) : place!.base.kind < VK.Param);
}

export class Inliner {
  private sites = new Map<Fn, int>();
  nextBlock: i32 = 0;
  private keepsNames = false;

  constructor(
    readonly p: Program,
    readonly reach: Reach,
  ) {}

  private tidy(fn: Fn): void {
    const kept = fn.blocks.filter(b => b.reachable);
    for (const b of kept) {
      b.ins = b.ins.filter(ins => !isFiller(ins));
      if (b.isLoop) b.after = kept.find(o => o.order >= b.loopEnd) ?? null;
    }
    fn.blocks = kept;
  }

  /** For what was not there when it ran. */
  makeReady(fn: Fn): void {
    this.tidy(fn);
    countDefinitions(fn);
  }

  /** To call what says so is rare, and to put another buffer in the place of one that is full. */
  private findRare(fn: Fn): void {
    countDefinitions(fn);
    for (const b of fn.blocks) {
      b.cold ||= b.last().op === Op.Throw || b.ins.some(ins => ins.op === Op.Call && ins.fn!.cold);
      if (b.cold) b.ins = b.ins.filter(ins => ins.op !== Op.Call || ins.fn!.name !== "$rarely");
      const test = b.last().op === Op.Br ? b.last().a!.def : null;
      const length = [test?.a?.def, test?.b?.def].find(ins => ins?.op === Op.Len), field = length?.place!.projs.at(-1)?.field ?? null;
      const replaces = (ins: Ins): boolean => (ins.op === Op.MoveIn || ins.op === Op.Store) && ins.place!.projs.at(-1)?.field === field;
      if (field === null) continue;
      for (const to of [b.last().to!, b.last().other!]) {
        to.cold ||= to.ins.length === 2 && to.ins[0].op === Op.Call && to.last().op === Op.Jmp && to.ins[0].fn!.blocks.some(each => each.ins.some(replaces));
      }
    }
  }

  private sizeOf(fn: Fn): int {
    let size = 0;
    for (const b of fn.blocks) if (!b.cold) size += b.ins.length - (fn.module.isUsual && b.ins.length >= 3 && b.ins.at(-2)!.op === Op.Bin && b.ins.at(-2)!.sub === B.Inside ? 4 : 0);
    return size;
  }

  private isLeaf(fn: Fn): boolean {
    return fn.blocks.every(b => b.cold || (!b.isLoop && b.ins.every(ins => ins.op < Op.New || ins.op > Op.CallValue)));
  }

  private putOff: Fn | null = null;

  private askEarly(groups: Fn[][]): void {
    const at = this.putOff;
    if (at === null) return;
    const early = new Early(this.p, this.reach, at);
    for (const fn of this.reach.fns) countDefinitions(fn);
    early.run(groups);
    const isDue = (call: Ins): boolean => call.op === Op.Call && (call.fn === at || early.firsts.has(call.fn!));
    for (const fn of early.firsts) this.complete(fn, isDue);
    for (const fn of this.reach.fns) if (fn.blocks.some(b => b.ins.some(isDue))) this.complete(fn, isDue);
  }

  /** Which then has to be in memory. */
  private lendsVariable(call: Ins): boolean {
    return call.args.some(a => a.type.kind === TK.Ref && isOfVariable(a));
  }

  /** What is to be inlined comes before what calls it. */
  private askedFirst(order: Fn[], isAsked: (fn: Fn) => boolean): Fn[] {
    const all: Fn[] = [];
    const left = new Set<Fn>(order);
    const visit = (fn: Fn): void => {
      if (!left.delete(fn)) return;
      for (const callee of this.reach.callees.get(fn)!) if (isAsked(callee)) visit(callee);
      all.push(fn);
    };
    for (const fn of order) visit(fn);
    return all;
  }

  private wanted(call: Ins, into: Fn, alone: Set<Fn>, isInLoop: boolean): boolean {
    const callee = call.fn!;
    if (callee.module.isLib && this.p.isPlain(call.module ?? into.module) && FOR_TWINS.includes(callee.name) && call.args[0].type.kind === TK.F64) return false;
    if (!alone.has(callee) || callee.noinline || callee.cold || callee.resumable || (callee.cpu & ~into.cpu) !== 0) return false;
    if (into.isTable || callee.isTable || callee === this.putOff || (this.p.isPolicy(callee.module) && !this.p.isPolicy(into.module))) return false;
    if (isOfCrew(into) !== isOfCrew(callee) && !(callee.inline && callee.module.isLib)) return false;
    if (hasGates(into) && !callee.module.isLib) return false;
    if (callee.inline) return true;
    if (!(callee.module.isLib && callee.module.path.endsWith("/simd.ts")) && callee.blocks.some(b => b.ins.some(ins => ins.name === "v_has"))) return false;
    if (callee.size <= 16) return true;
    if (callee.isCtor && callee.cls!.isValue && callee.size <= 3 * callee.params.length + 16 && this.isLeaf(callee)) return true;
    if (into === into.module.init && callee.name === "fixed") return false;
    if (callee.anchor !== null) return callee.size <= 400 || (into.cpu !== 0 && this.sites.get(callee) === 1);
    if (isInLoop && callee.size <= 48 && into.size < 600 && (this.isLeaf(callee) || callee.ret!.has(TK.Struct) || this.lendsVariable(call))) return true;
    if (into.size <= 16 && (this.sites.get(into) ?? 0) > 1 && !into.noinline && !isInLoop && !into.blocks[0].ins.includes(call)) return false;
    return this.sites.get(callee) === 1 && !callee.indirect && callee.size <= (isInLoop ? 120 : 60) && into.size < 1500;
  }

  /**
   * A method that calls its like in other objects walks a tree. These are for the ends, which are many and have next to nothing to do.
   * A small loop that calls the same object again and again is better off with them, too.
   */
  private endsOf(call: Ins, fn: Fn, alone: Set<Fn>): Fn[] {
    if (call.op !== Op.CallSlot || call.args[0].type.kind === TK.Str) return [];
    const all = this.reach.targets(call), self = call.args[0], isAgain = self.kind === VK.Param && self.defs === 1 && fn.size <= 40 && fn.blocks.some(b => b.isLoop);
    if (!isAgain && (all.length <= 3 || !all.includes(fn))) return [];
    const isLast = (t: Type): boolean => t.cls!.subs.length === 0 && t.cls !== this.p.staged && (self.type.kind === TK.Iface || t.cls!.extendsClass(self.type.cls!));
    const ends = all.filter(t => alone.has(t) && t.size <= 8 && this.isLeaf(t) && isLast(t.params[0].type));
    return ends.length <= 4 ? ends : [];
  }

  private askForEnds(fn: Fn, alone: Set<Fn>): void {
    const made = (into: Block, op: Op, type: Type | null, a: Var | null, like: Ins): Ins => {
      const ins = new Ins(op, like.pos);
      if (type !== null) fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, type)));
      ins.a = a;
      into.ins.push(ins);
      return ins;
    };
    for (let i = 0; i < fn.blocks.length; i++) {
      const b = fn.blocks[i], call = b.ins.find(ins => this.endsOf(ins, fn, alone).length > 0);
      if (call === undefined) continue;
      const after = (): Block => {
        const next = new Block(this.nextBlock++);
        next.order = b.order;
        next.cold = b.cold;
        fn.blocks.splice(++i, 0, next);
        return next;
      };
      const rest = b.ins.splice(b.ins.indexOf(call)).slice(1), leaving: Ins[] = [];
      let cur = b;
      for (const end of this.endsOf(call, fn, alone)) {
        const test = made(cur, Op.Is, this.p.types.bool, call.args[0], call), branch = made(cur, Op.Br, null, test.dst, call), yes = after();
        const self = made(yes, Op.Conv, end.params[0].type, call.args[0], call), direct = made(yes, Op.Call, null, null, call);
        test.ty = end.params[0].type;
        self.checked = true;
        direct.fn = end;
        direct.dst = call.dst;
        direct.args = [self.dst!, ...call.args.slice(1)];
        leaving.push(made(yes, Op.Jmp, null, null, call));
        branch.to = yes;
        branch.other = cur = after();
      }
      cur.ins.push(call);
      leaving.push(made(cur, Op.Jmp, null, null, call));
      const join = after();
      join.ins = rest.slice();
      for (const ins of leaving) ins.to = join;
      i--;
    }
  }

  private expand(into: Fn, call: Ins, next: Block, out: Block[]): Block {
    const callee = call.fn!;
    const vars: Var[] = [];
    const start = new Block(this.nextBlock++);
    for (const v of callee.vars) {
      const arg = v.kind === VK.Param ? call.args[v.index] : null;
      const constant = v.defs === 1 && !v.addressed && this.p.types.isCopy(v.type);
      if (arg !== null && constant && !arg.addressed && (arg.kind === VK.Const || (arg !== call.dst && arg.type === v.type))) {
        vars.push(arg);
        continue;
      }
      const copy = new Var(into.vars.length, VK.Temp, v.type);
      if (this.keepsNames) copy.name = v.name;
      copy.zeroed = v.zeroed;
      copy.defs = v.defs;
      copy.addressed = v.addressed;
      into.vars.push(copy);
      vars.push(copy);
      if (arg === null && !v.zeroed) continue;
      const ins = new Ins(arg === null ? Op.Zero : Op.Mov, call.pos);
      ins.dst = copy;
      ins.a = arg;
      start.ins.push(ins);
    }
    const blocks = new Map<Block, Block>();
    for (const b of callee.blocks) blocks.set(b, b === callee.blocks[0] && !b.isLoop ? start : new Block(this.nextBlock++));
    if (callee.blocks[0].isLoop) {
      const enter = new Ins(Op.Jmp, call.pos);
      enter.to = blocks.get(callee.blocks[0])!;
      start.ins.push(enter);
      out.push(start);
    }
    const isOfLibrary = callee.module.isLib && callee.module.origin === null;
    const map = (v: Var): Var => (v.kind === VK.Const || v.kind === VK.Global ? v : vars[v.id]);
    const target = (b: Block | null): Block | null => (b === null ? null : blocks.get(b)!);
    const origins = new Map<Origin, Origin>();
    for (const b of callee.blocks) {
      const copy = blocks.get(b)!;
      copy.isLoop = b.isLoop;
      copy.leadsAside = b.leadsAside;
      copy.cold = b.cold;
      if (b.isLoop) copy.after = target(b.after) ?? next;
      for (const ins of b.ins) {
        if (ins.op === Op.Ret) {
          if (call.dst !== null && ins.a !== null) {
            const result = new Ins(Op.Mov, ins.pos);
            result.dst = call.dst;
            result.a = map(ins.a!);
            copy.ins.push(result);
          }
          const leave = new Ins(Op.Jmp, ins.pos);
          leave.to = next;
          copy.ins.push(leave);
          continue;
        }
        const c = copyOf(ins, map, t => blocks.get(t)!);
        if (!origins.has(ins.origin)) origins.set(ins.origin, new Origin(ins.module ?? callee.module, call.site ?? call, isOfLibrary ? (call.module ?? into.module) : ins.askedIn, isOfLibrary ? call.pos : ins.askedAt));
        c.origin = origins.get(ins.origin)!;
        c.isInHole ||= call.isInHole;
        c.opensHole ||= call.opensHole;
        c.isSolo ||= call.isSolo;
        if (ins.throws) c.handler ??= call.handler;
        copy.ins.push(c);
      }
      out.push(copy);
    }
    into.size += callee.size;
    return start;
  }

  /** False if there is no such call. */
  inlineInto(fn: Fn, wants: Wants): boolean {
    const out: Block[] = [];
    let changed = false, loopEnd = -1;
    for (const b of fn.blocks) {
      if (b.isLoop) loopEnd = Math.max(loopEnd, b.loopEnd);
      let cur = b;
      out.push(b);
      const isWanted = (ins: Ins): boolean => ins.op === Op.Call && wants(ins, b.cold, b.order < loopEnd);
      if (!b.ins.some(isWanted)) continue;
      changed = true;
      const all = b.ins.slice();
      b.ins = [];
      for (const ins of all) {
        if (!isWanted(ins)) {
          cur.ins.push(ins);
          continue;
        }
        const next = new Block(this.nextBlock++);
        const enter = new Ins(Op.Jmp, ins.pos);
        enter.to = this.expand(fn, ins, next, out);
        cur.ins.push(enter);
        out.push(next);
        cur = next;
      }
    }
    fn.blocks = out;
    if (changed) this.joinBlocks(fn);
    for (let i = 0; i < fn.blocks.length; i++) {
      fn.blocks[i].order = i;
      fn.blocks[i].reachable = true;
    }
    for (const b of fn.blocks) if (b.isLoop) b.loopEnd = b.after?.order ?? fn.blocks.length;
    return changed;
  }

  /** A copy of `fn` that is no part of the program, and has what `opens` says in the place of the calls. */
  opened(fn: Fn, opens: (call: Ins) => boolean, deepest: int = 8): Fn {
    const copy = new Fn(-1, fn.name, fn.module, fn.pos);
    const call = new Ins(Op.Call, fn.pos);
    const leave = new Ins(Op.Ret, fn.pos);
    for (const v of fn.params) {
      const param = new Var(v.index, VK.Param, v.type);
      param.index = v.index;
      param.name = v.name;
      copy.params.push(param);
      copy.vars.push(param);
    }
    copy.ret = fn.ret;
    call.fn = fn;
    call.args = copy.params.slice();
    if (!fn.ret!.isUnit()) copy.vars.push((call.dst = leave.a = new Var(copy.vars.length, VK.Temp, fn.ret!)));
    copy.blocks.push(new Block(this.nextBlock++));
    copy.blocks[0].ins.push(call, leave);
    this.keepsNames = true;
    for (let depth = 0; depth < deepest; depth++) {
      countDefinitions(copy);
      if (!this.inlineInto(copy, ins => ins === call || (!ins.fn!.resumable && (ins.fn!.cpu & ~fn.cpu) === 0 && opens(ins)))) break;
    }
    this.keepsNames = false;
    countDefinitions(copy);
    this.throughViews(copy);
    return copy;
  }

  /** A block that only the one before it jumps to becomes part of that one. */
  private joinBlocks(fn: Fn): void {
    for (const b of fn.blocks) b.refs = 0;
    for (const b of fn.blocks) {
      if (b.isLoop && b.after !== null) b.after.refs += 2;
      for (const ins of b.ins) {
        if (ins.throws && ins.handler !== null) ins.handler.refs += 2;
        if (ins.to !== null) ins.to.refs++;
        if (ins.other !== null) ins.other.refs++;
        for (const t of ins.targets) t.refs++;
      }
    }
    const kept: Block[] = [];
    for (const b of fn.blocks) {
      const before = kept.length > 0 ? kept[kept.length - 1] : null;
      if (before === null || b.refs !== 1 || b.isLoop || before.last().op !== Op.Jmp || before.last().to !== b) {
        kept.push(b);
        continue;
      }
      before.ins.pop();
      for (const ins of b.ins) before.ins.push(ins);
    }
    for (const b of kept) b.refs = 0;
    fn.blocks = kept;
  }

  /** JavaScript can change what a name stands for in an original. See `Seeing`. */
  keepsViews = false;

  forget(): void {
    this.sites = new Map<Fn, int>();
  }


  /** What a view points to is named directly, if the name cannot change. */
  throughViews(fn: Fn): void {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        for (;;) {
          const place = ins.place;
          if (place === null || !place.deref || place.base.defs !== 1 || place.base.type.kind !== TK.Ref) break;
          const def = place.base.def;
          if (def === null) break;
          if ((def.op === Op.Mov || (def.op === Op.Conv && def.a!.type.isPinned() && def.a!.type.elem === place.base.type.elem)) && def.a!.defs === 1) {
            ins.place = new Place(def.a!, true, place.projs.slice(), place.type);
            continue;
          }
          if (def.op !== Op.Addr && def.op !== Op.Borrow) break;
          const inner = def.place!;
          if (inner.type !== place.base.type.elem || (inner.deref && inner.base.defs !== 1) || inner.projs.some(s => s.kind !== PK.Field)) break;
          if (inner.projs.length + place.projs.length > MOST_STEPS) break;
          if (inner.deref && inner.projs.length > 0 && this.keepsViews && inner.base.type.kind === TK.Ref) break;
          ins.place = new Place(inner.base, inner.deref, inner.projs.concat(place.projs), place.type);
        }
      }
    }
  }

  /** `fn` becomes the test of what it requires, to be inlined, and a call of the result, where it does not count as a check. */
  private split(fn: Fn): Fn | null {
    const marks = (of: Fn): Block[] => of.blocks.filter(b => b.ins.find(ins => ins.op === Op.Require || !isFiller(ins))!.op === Op.Require);
    if (fn.inline || fn.isCtor || fn.resumable || fn.params.some(v => !this.p.types.isCopy(v.type))) return null;
    fn.blocks = fn.blocks.filter(b => b.reachable);
    const end = marks(fn).findLast(b => wayTo(fn, b) !== null);
    if (end === undefined) return null;
    for (const b of fn.blocks) if (b.isLoop) b.after = fn.blocks.find(o => o.order >= b.loopEnd) ?? null;
    countDefinitions(fn);
    const test = this.opened(fn, () => false);
    const mark = end.ins.find(ins => ins.op === Op.Require)!;
    const last = marks(test).find(b => b.ins.some(ins => ins.op === Op.Require && ins.pos === mark.pos))!;
    const rest = new Fn(this.p.fns.length, fn.name, fn.module, fn.pos);
    for (const b of wayTo(fn, end)!) {
      for (const ins of b.ins) {
        ins.guards ||= ins.op === Op.Trap;
        ins.checked = false;
      }
    }
    const call = new Ins(Op.Call, fn.pos);
    const leave = new Ins(Op.Ret, fn.pos);
    call.fn = rest;
    call.throws = fn.throws;
    call.args = test.params.slice();
    if (!fn.ret!.isUnit()) test.vars.push((call.dst = leave.a = new Var(test.vars.length, VK.Temp, fn.ret!)));
    const way = wayTo(test, last)!;
    last.ins = [call, leave];
    rest.takeOver(fn);
    fn.params = test.params.slice();
    fn.vars = test.vars.slice();
    fn.blocks = test.blocks.filter(b => b === last || way.has(b));
    for (const b of fn.blocks) for (const ins of b.ins) ins.site = null;
    fn.inline = true;
    this.p.fns.push(rest);
    this.reach.fns.push(rest);
    this.reach.callees.set(rest, this.reach.callees.get(fn)!.slice());
    return rest;
  }

  /** `groups` has the functions that are called before those that call them. */
  run(groups: Fn[][], later: Fn, settled: Fn): void {
    this.nextBlock = this.p.nextVar;
    this.putOff = this.reach.fns.find(fn => fn.directives.includes("use early")) ?? null;
    const alone = new Set<Fn>([settled]);
    const tests = new Map<Fn, Fn>();
    const texts = new Texts(this.p, settled), unmade = new Unmade(this.p);
    for (let i = 0; i < groups.length; i++) {
      for (const fn of groups[i].slice()) {
        const quick = texts.forBytes(fn, () => this.opened(fn, () => false));
        if (quick !== null) groups[i].push(quick);
        if (quick !== null) this.reach.fns.push(quick);
        if (quick !== null) this.reach.callees.set(quick, this.reach.callees.get(fn)!.slice());
        const rest = this.split(fn);
        if (rest === null) continue;
        tests.set(fn, rest);
        groups[i].push(rest);
      }
    }
    for (const fn of this.reach.fns) {
      this.tidy(fn);
      this.findRare(fn);
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Call) this.sites.set(ins.fn!, (this.sites.get(ins.fn!) ?? 0) + 1);
    }
    for (const [test, rest] of tests) this.sites.set(rest, test.indirect ? 2 : (this.sites.get(test) ?? 0));
    for (const group of groups) {
      const order = group.slice();
      const isFirst = (fn: Fn): boolean => tests.has(fn) && (group.length > 2 || this.reach.callees.get(fn)!.includes(fn));
      const isAsked = (fn: Fn): boolean => (fn.inline || fn.anchor !== null) && !tests.has(fn);
      for (const fn of order) fn.size = this.sizeOf(fn);
      order.sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)) || (b.anchor?.id ?? -1) + b.id - (a.anchor?.id ?? -1) - a.id);
      for (const fn of this.askedFirst(order, isAsked)) {
        texts.settle(fn);
        this.askForEnds(fn, alone);
        this.complete(fn, (call, isCold, isInLoop) => (!isCold || call.fn!.inline) && !waits(call) && this.wanted(call, fn, alone, isInLoop));
        unmade.run(fn);
        this.complete(fn, (call, isCold, isInLoop) => !isCold && isInLoop && !waits(call) && call.fn!.size <= 48 && this.isLeaf(call.fn!) && this.wanted(call, fn, alone, true));
        alone.add(fn);
      }
    }
    this.askEarly(groups);
    const users = this.reach.fns.filter(fn => fn.blocks.some(b => b.ins.some(waits)));
    const frames = new Frames(this, later);
    for (const fn of users) frames.open(fn);
    for (const fn of users) this.useUnits(fn);
    for (const fn of users) this.complete(fn, (call, isCold) => (!isCold || call.fn!.inline) && (waits(call) || call.fn === later) && this.wanted(call, fn, alone, false));
  }

  /** To compare `s[i]` with a literal, or to append it, takes no string. */
  private useUnits(fn: Fn): void {
    countDefinitions(fn);
    const unitOf = (v: Var): Var | null => (v.defs !== 1 || v.def === null ? null : v.def.op === Op.Mov ? unitOf(v.def.a!) : v.def.fn?.name === "$single" && v.def.args[0].defs <= 1 ? v.def.args[0] : null);
    const used = new Set<Var>();
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const name = waits(ins) ? ins.fn!.name : "", unit = name === "Growing.add" ? unitOf(ins.args[1]) : name === "$sameText" || (name.startsWith("$isShort") && ins.args[1].num === 1) ? unitOf(ins.args[0]) : null;
        const other = name === "$sameText" ? unitOf(ins.args[1]) : null;
        if (unit === null || (name === "$sameText" && other === null)) continue;
        if (name === "Growing.add") {
          for (const inner of ins.fn!.blocks) ins.fn = inner.ins.find(call => call.fn?.name === "Growing.addUnit")?.fn ?? ins.fn;
          ins.args[1] = unit;
          continue;
        }
        const wanted = other === null ? parseInt(ins.args[2].str, 16) : 0;
        ins.op = Op.Bin;
        ins.sub = B.Eq;
        ins.a = unit;
        ins.b = other ?? this.p.constant(this.p.types.range(wanted, wanted), wanted, "");
        ins.fn = null;
        ins.args = [];
        ins.throws = false;
      }
    }
    for (const b of fn.blocks.toReversed()) {
      for (const ins of b.ins.toReversed()) {
        if (ins.dst !== null && !used.has(ins.dst) && unitOf(ins.dst) !== null) ins.op = Op.Nop;
        else eachOperand(ins, v => void used.add(v));
      }
      b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    }
  }

  private complete(fn: Fn, wants: Wants): void {
    countDefinitions(fn);
    this.inlineInto(fn, wants);
    countDefinitions(fn);
    this.throughViews(fn);
    countDefinitions(fn);
    fn.size = this.sizeOf(fn);
  }
}
