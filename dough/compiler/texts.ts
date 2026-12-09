"use dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { layOut } from "./order.ts";
import { Program } from "./program.ts";
import { Type } from "./types.ts";

const UNITS = ["String.charCodeAt", "String.$index", "String.codePointAt"], LARGEST = 200;

function first(v: Var): Var {
  return v.defs === 1 && v.def?.op === Op.Mov ? first(v.def!.a!) : v;
}

/** For loops that go through strings, which can be stored in many ways. */
export class Texts {
  constructor(
    private readonly p: Program,
    private readonly settled: Fn,
  ) {}

  /** The strings that are the same in all rounds of a loop that takes units from them. */
  private searched(fn: Fn): Var[] {
    const found = new Set<Var>(), homes = new Map<Var, Block>();
    if (fn.module.isLib || fn.directives.length > 0 || fn.resumable || fn.blocks.length === 0 || fn.blocks[0].isLoop) return [];
    countDefinitions(fn);
    const isIn = (b: Block, loop: Block): boolean => loop.isLoop && loop.order <= b.order && b.order < loop.loopEnd;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.dst !== null) homes.set(ins.dst, b);
        const v = ins.op === Op.Call && ins.fn!.module.isLib && UNITS.includes(ins.fn!.name) ? first(ins.args[0]) : null;
        if (v === null || v.kind >= VK.Global || v.defs !== 1 || v.addressed || v.type !== this.p.types.str || v.def?.throws === true || v.def?.op === Op.Conv) continue;
        if (fn.blocks.some(loop => isIn(b, loop) && (v.kind === VK.Param || !isIn(homes.get(v) ?? loop, loop)))) found.add(v);
      }
    }
    return [...found];
  }

  private add(fn: Fn, to: Ins[], op: Op, type: Type | null, a: Var | null): Ins {
    const ins = new Ins(op, fn.pos);
    if (type !== null) fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, type)));
    ins.a = a;
    to.push(ins);
    return ins;
  }

  private call(fn: Fn, to: Ins[], target: Fn, args: Var[]): Var | null {
    const ins = this.add(fn, to, Op.Call, target.ret!.isUnit() ? null : target.ret, null);
    ins.fn = target;
    ins.args = args.slice();
    ins.throws = target.throws;
    return ins.dst;
  }

  /** What has the characters takes the place of what only leads to it. */
  settle(fn: Fn): void {
    const all = this.searched(fn), names = new Map<Var, Var>();
    for (const b of all.length === 0 ? [] : fn.blocks) {
      const before = b.ins.splice(0);
      if (b === fn.blocks[0]) for (const v of all) if (v.kind === VK.Param) names.set(v, this.call(fn, b.ins, this.settled, [v])!);
      for (const ins of before) {
        b.ins.push(copyOf(ins, v => names.get(v) ?? v, t => t));
        if (ins.dst !== null && all.includes(ins.dst)) names.set(ins.dst, this.call(fn, b.ins, this.settled, [ins.dst])!);
      }
    }
  }

  /** Another form of `fn`, to which it hands over if the strings that it is given have a byte for each character. */
  forBytes(fn: Fn, copyOfIt: () => Fn): Fn | null {
    const texts = this.searched(fn).filter(v => v.kind === VK.Param).map(v => v.index), ts = this.p.types;
    if (texts.length === 0 || fn.isCtor || fn.params.some(v => !ts.isCopy(v.type)) || fn.blocks.reduce<int>((n, b) => n + b.ins.length, 0) > LARGEST) return null;
    fn.blocks = fn.blocks.filter(b => b.reachable);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.find(o => o.order >= b.loopEnd) ?? null) : null;
    const quick = new Fn(this.p.fns.length, fn.name, fn.module, fn.pos), copy = copyOfIt(), bytes = this.p.classOf(this.p.lib("Str8"), []), start: Ins[] = [];
    quick.takeOver(fn);
    quick.vars = copy.vars.slice();
    quick.blocks = copy.blocks.slice();
    quick.params = copy.params.map(v => (texts.includes(v.index) ? new Var(v.id, VK.Param, bytes) : v));
    const names = new Map<Var, Var>();
    for (const i of texts) {
      quick.vars[i] = quick.params[i];
      quick.params[i].index = i;
      quick.params[i].name = copy.params[i].name;
      names.set(copy.params[i], this.add(quick, start, Op.Conv, ts.str, quick.params[i]).dst!);
    }
    for (const b of quick.blocks) {
      const isAgain = (ins: Ins): boolean => ins.op === Op.Call && ins.fn === fn && texts.every(i => first(ins.args[i]) === copy.params[i]);
      for (const ins of b.ins.filter(isAgain)) {
        for (const i of texts) ins.args[i] = quick.params[i];
        ins.fn = quick;
      }
      b.ins = b.ins.map(ins => copyOf(ins, v => names.get(v) ?? v, t => t));
    }
    quick.blocks[0].ins = start.concat(quick.blocks[0].ins);
    const args = fn.params.slice(), way = [new Block(this.p.nextVar++)];
    for (const i of texts) {
      const at = way[way.length - 1].ins, text = this.call(fn, at, this.settled, [args[i]])!, test = this.add(fn, at, Op.Is, ts.bool, text), branch = this.add(fn, at, Op.Br, null, test.dst);
      test.ty = bytes;
      branch.other = fn.blocks[0];
      way.push((branch.to = new Block(this.p.nextVar++)));
      const narrow = this.add(fn, branch.to.ins, Op.Conv, bytes, text);
      narrow.checked = true;
      args[i] = narrow.dst!;
    }
    const last = way[way.length - 1].ins;
    this.add(fn, last, Op.Ret, null, this.call(fn, last, quick, args));
    fn.blocks = way.concat(fn.blocks);
    for (const each of [fn, quick]) layOut(each);
    this.p.fns.push(quick);
    return quick;
  }
}
