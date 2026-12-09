"use dough";
import { Inliner, copyOf, countDefinitions, stepOf } from "./inline.ts";
import { Block, Fn, Ins, Op, VK, Var, successors } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { eachOperand } from "./template.ts";

const MOST = 1200, SMALL = 150;

function jump(to: Block, pos: i32): Ins {
  const ins = new Ins(Op.Jmp, pos);
  ins.to = to;
  return ins;
}

function move(dst: Var, a: Var | null, pos: i32): Ins {
  const ins = new Ins(a === null ? Op.Zero : Op.Mov, pos);
  ins.dst = dst;
  ins.a = a;
  return ins;
}

function sizeOf(blocks: Block[]): int {
  return blocks.reduce<int>((n, b) => n + b.ins.length, 0);
}

/**
 * A generator that nothing sees but one `for...of` is no object. Its code takes the place of the loop, and the body of the loop that of each `yield`.
 * An async function that is awaited at once waits in the frame of its caller, which then waits for a turn, as it would for the promise.
 */
export class Frames {
  private readonly seen = new Set<Fn>();

  constructor(
    private readonly inliner: Inliner,
    private readonly later: Fn,
  ) {}

  private newBlock(like: Block): Block {
    const b = new Block(this.inliner.nextBlock++);
    b.cold = like.cold;
    return b;
  }

  private newVar(fn: Fn, like: Var): Var {
    const v = new Var(fn.vars.length, VK.Temp, like.type);
    v.zeroed = like.zeroed;
    fn.vars.push(v);
    return v;
  }

  /** The head of the loop over `made`, if it has no other use. `names` gets the variables that have it. */
  private loopOver(fn: Fn, made: Ins, names: Set<Var>): Block | null {
    let head: Block | null = null, home: Block | null = null, isPlain = made.dst!.defs === 1;
    names.add(made.dst!);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins === made) home = b;
        let count = 0;
        eachOperand(ins, v => void (count += names.has(v) ? 1 : 0));
        if (count === 0) continue;
        const step = stepOf(ins);
        if (ins.op === Op.Mov && ins.dst!.defs === 1 && !ins.dst!.addressed) names.add(ins.dst!);
        else if (step === "$next" && head === null && b.ins.length === 2 && b.last().op === Op.Br && b.last().a === ins.dst) head = b;
        else if (step !== "$cur" && step !== "$close") isPlain &&= count === 1 && b === home && (step === "$start" || ins.name === "frame" || (ins.place !== null && ins.dst === null && names.has(ins.place.base)));
      }
    }
    return isPlain ? head : null;
  }

  /** What leads from `head` back to it, or to where the generator is used. Null if the loop can be entered again with the same one. */
  private bodyOf(fn: Fn, home: Block, head: Block, names: Set<Var>): Block[] | null {
    const from = (start: Block): Set<Block> => {
      const seen = new Set<Block>([start]);
      for (const b of seen) eachNext(b, to => void (to !== head && to !== home && seen.add(to)));
      return seen;
    };
    const leadsTo = (b: Block, isWanted: (to: Block) => boolean): boolean => {
      let leads = false;
      eachNext(b, to => void (leads ||= isWanted(to)));
      return leads;
    };
    const uses = (b: Block): boolean => b.ins.some(ins => ["$cur", "$close"].includes(stepOf(ins)) && names.has(ins.args[0]));
    const within = from(head.last().to!), after = from(head.last().other!), body = new Set<Block>();
    for (const b of from(home)) if (b !== home && leadsTo(b, to => to === head) && (within.has(b) || after.has(b))) return null;
    if (fn.blocks.some(b => uses(b) && !within.has(b))) return null;
    for (let size = -1; size < body.size; ) {
      size = body.size;
      for (const b of fn.blocks.toReversed()) if (within.has(b) && (uses(b) || leadsTo(b, to => to === head || body.has(to)))) body.add(b);
    }
    return fn.blocks.filter(b => body.has(b) || b === head.last().to);
  }

  private yields(b: Block): boolean {
    return b.ins.some(ins => ins.op === Op.Suspend);
  }

  private isAsWritten(code: Fn): boolean {
    return code.blocks.every(b => {
      const [give, wait, ask, end] = [b.ins.at(-4), b.ins.at(-3), b.ins.at(-2), b.last()];
      const steps = b.ins.filter(ins => ins.op === Op.Suspend || ins.args.includes(code.params[1])).length;
      if (steps === 0) return end.op !== Op.Ret;
      if (steps === 1) return end.op === Op.Ret && ["$finish", "$fail"].includes(stepOf(ask!));
      return steps === 3 && stepOf(give!) === "$yield" && wait!.op === Op.Suspend && stepOf(ask!) === "$returns" && end.a === ask!.dst;
    });
  }

  /** Copies what runs from `first` on for `site`. `yielded` ends the copy of a block that yields, and may go on with what follows. */
  private run(fn: Fn, code: Fn, vars: Var[], first: Block, site: Ins, done: Block, yielded: (b: Block, copy: Block, target: (b: Block) => Block) => void): Block {
    const copies = new Map<Block, Block>();
    const target = (b: Block): Block => {
      if (!copies.has(b)) copies.set(b, this.newBlock(b));
      return copies.get(b)!;
    };
    const isLanding = (b: Block | null): boolean => b !== null && b.ins.some(ins => stepOf(ins) === "$fail");
    target(first);
    for (const [b, copy] of copies) {
      const isLast = b.last().op === Op.Ret;
      for (const ins of b.ins.slice(0, this.yields(b) ? -4 : isLast ? -2 : b.ins.length)) {
        const c = copyOf(ins, v => (v.kind >= VK.Global ? v : vars[v.id]), t => (isLanding(t) ? t : target(t)));
        if (isLanding(c.handler)) c.handler = site.handler;
        c.module ??= code.module;
        c.site = site.site ?? site;
        copy.ins.push(c);
      }
      if (isLast) copy.ins.push(jump(done, site.pos));
      else if (this.yields(b)) yielded(b, copy, target);
      fn.blocks.push(copy);
    }
    return copies.get(first)!;
  }

  /** The variables of the frame. `home` sets them in place of making it. */
  private unpack(fn: Fn, home: Block, frame: Ins, names: Set<Var>): Var[] {
    const vars = frame.fn!.vars.map(v => this.newVar(fn, v)), before = home.ins.slice();
    home.ins = [];
    for (const ins of before) {
      if (ins !== frame && (stepOf(ins) === "$start" || !names.has(ins.dst ?? ins.place?.base ?? frame.dst!))) home.ins.push(ins);
      if (ins !== frame) continue;
      for (const v of frame.fn!.vars) if (v.kind === VK.Param ? v.index > 1 : v.zeroed) home.ins.push(move(vars[v.id], v.kind === VK.Param ? frame.args[v.index - 1] : null, frame.pos));
    }
    return vars;
  }

  private reorder(fn: Fn): void {
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }

  /** `home` makes the promise, waits for it, and is all that knows it. */
  private isAwaited(fn: Fn, home: Block, made: Ins, names: Set<Var>): boolean {
    const steps: string[] = [];
    names.add(made.dst!);
    for (const ins of home.ins.slice(home.ins.indexOf(made) + 1)) {
      const isAbout = ins.args.length > 0 && names.has(ins.args[0]), isName = ins.op === Op.Mov && names.has(ins.a!) && ins.dst!.defs === 1 && !ins.dst!.addressed;
      if (isName) names.add(ins.dst!);
      else if (isAbout && ins.name !== "frame") steps.push(stepOf(ins));
      else if (steps.length > 0 && steps.at(-1) !== "$result") steps.push(ins.op === Op.Suspend ? "wait" : "other");
    }
    let uses = 0;
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.dst === null || !names.has(ins.dst)) eachOperand(ins, v => void (uses += names.has(v) && v !== ins.place?.base ? 1 : 0));
    const all = steps.join();
    return fn.resumable && (made.op === Op.New ? all === "$start,$wake,wait,$result" && uses === 4 : all === "$wake,wait,$result" && uses === 2);
  }

  private takeIn(fn: Fn, home: Block, frame: Ins, names: Set<Var>): void {
    const got = home.ins.find(ins => stepOf(ins) === "$result" && names.has(ins.args[0]))!;
    const code = frame.fn!, vars = this.unpack(fn, home, frame, names), copies = new Map<Block, Block>(), rest = this.newBlock(home);
    const at = home.ins.findIndex(ins => stepOf(ins) === "$start" && names.has(ins.args[0]));
    const after = home.ins.splice(at);
    const aTurn = (b: Block): void => {
      const call = new Ins(Op.Call, frame.pos);
      call.fn = this.later;
      call.args = [fn.params[0]];
      b.ins.push(call, new Ins(Op.Suspend, frame.pos));
    };
    vars[code.params[0].id] = fn.params[0];
    for (const b of code.blocks) copies.set(b, this.newBlock(b));
    home.ins.push(jump(copies.get(code.blocks[0])!, frame.pos));
    aTurn(rest);
    rest.ins.push(...after.slice(after.indexOf(got) + 1));
    for (const [b, copy] of copies) {
      for (const ins of b.ins) {
        const c = copyOf(ins, v => (v.kind >= VK.Global ? v : vars[v.id]), t => copies.get(t)!), step = ins.args.at(0) === code.params[1] ? stepOf(ins) : "";
        c.module ??= code.module;
        c.site = got.site ?? got;
        if (step === "" && ins.op !== Op.Ret) copy.ins.push(c);
        if (step === "$resolve" && got.dst !== null) copy.ins.push(move(got.dst, c.args[1], ins.pos));
        if (step === "$resolve") copy.ins.push(jump(rest, ins.pos));
        if (step !== "$fail") continue;
        aTurn(copy);
        copy.ins.push(new Ins(Op.Throw, ins.pos));
        copy.last().a = c.args[1];
        copy.last().throws = true;
        copy.last().handler = got.handler;
      }
    }
    fn.blocks.push(...copies.values(), rest);
    this.reorder(fn);
  }

  private settles(code: Fn): boolean {
    return code.blocks.every(b => {
      const steps = b.ins.filter(ins => ins.args.includes(code.params[1]));
      return b.last().op !== Op.Ret ? steps.length === 0 : steps.length === 1 && steps[0] === b.ins.at(-2) && ["$resolve", "$fail"].includes(stepOf(steps[0]));
    });
  }

  private merge(fn: Fn, home: Block, frame: Ins, head: Block, body: Block[], names: Set<Var>): void {
    const code = frame.fn!, [next, test] = head.ins, vars = this.unpack(fn, home, frame, names);
    home.ins = home.ins.filter(ins => stepOf(ins) !== "$start" || !names.has(ins.args[0]));
    const outside = fn.blocks.filter(b => b !== head && !body.includes(b));
    const shared = new Set<Var>(fn.params);
    for (const b of outside) for (const ins of b.ins) eachOperand(ins, v => void shared.add(v));
    for (const b of outside) for (const ins of b.ins) if (ins.dst !== null) shared.add(ins.dst);
    fn.blocks = outside.slice();
    const start = this.run(fn, code, vars, code.blocks[0], next, test.other!, (b, copy, target) => {
      const item = b.ins.at(-4)!.args.at(1), again = target(b.last().other!);
      const copies = new Map<Block, Block>([[head, again]]), own = new Map<Var, Var>();
      for (const each of body) copies.set(each, this.newBlock(each));
      const rename = (v: Var): Var => {
        if (v.kind < VK.Global && !shared.has(v) && !own.has(v)) own.set(v, this.newVar(fn, v));
        return own.get(v) ?? v;
      };
      copy.ins.push(jump(copies.get(test.to!)!, next.pos));
      for (const each of body) {
        let cur = copies.get(each)!;
        fn.blocks.push(cur);
        for (const ins of each.ins) {
          const c = copyOf(ins, rename, t => copies.get(t) ?? t), step = ins.args.length === 1 && names.has(ins.args[0]) ? stepOf(ins) : "";
          if (step === "$cur" && c.dst !== null) cur.ins.push(move(c.dst, item!.kind >= VK.Global ? item! : vars[item!.id], ins.pos));
          if (step === "" && !names.has(ins.dst ?? frame.dst!)) cur.ins.push(c);
          if (step !== "$close") continue;
          const rest = this.newBlock(each);
          cur.ins.push(jump(this.run(fn, code, vars, b.last().to!, c, rest, (_, last) => void last.ins.push(jump(rest, ins.pos))), ins.pos));
          fn.blocks.push((cur = rest));
        }
      }
    });
    for (const b of outside) {
      if (b.last().to === head) b.last().to = start;
      if (b.last().other === head) b.last().other = start;
      for (const ins of b.ins) if (ins.op === Op.Mov && names.has(ins.dst!)) ins.op = Op.Nop;
      b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    }
    this.reorder(fn);
  }

  private fits(code: Fn, body: Block[]): boolean {
    const count = code.blocks.filter(b => this.yields(b)).length;
    let closing = 0;
    for (const b of code.blocks) {
      const way = new Set<Block>(this.yields(b) ? [b.last().to!] : []);
      for (const at of way) if (!this.yields(at)) successors(at.last(), to => void way.add(to));
      closing += sizeOf([...way]);
    }
    const closes = body.reduce<int>((n, b) => n + b.ins.filter(ins => stepOf(ins) === "$close").length, 0);
    return sizeOf(code.blocks) + (count - 1) * sizeOf(body) + closing * closes <= MOST;
  }

  private frameIn(fn: Fn): Ins | undefined {
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.name === "frame" && b.last().op === Op.Ret && b.last().a === ins.args[0]) return ins;
    return undefined;
  }

  private isWorthIt(fn: Fn, call: Ins): boolean {
    const frame = call.dst === null || call.fn === fn ? undefined : this.frameIn(call.fn!);
    if (frame === undefined) return false;
    return this.loopOver(fn, call, new Set<Var>()) !== null || (sizeOf(frame.fn!.blocks) <= SMALL && this.isAwaited(fn, fn.blocks.find(b => b.ins.includes(call))!, call, new Set<Var>()));
  }

  open(fn: Fn): void {
    if (this.seen.has(fn)) return;
    this.seen.add(fn);
    countDefinitions(fn);
    const wanted = new Set<Ins>();
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Call && this.isWorthIt(fn, ins)) wanted.add(ins);
    this.inliner.inlineInto(fn, ins => wanted.has(ins));
    const frames: Ins[] = [];
    for (const b of fn.blocks) frames.push(...b.ins.filter(ins => ins.name === "frame"));
    for (const frame of frames.toReversed()) {
      countDefinitions(fn);
      const code = frame.fn!, made = frame.args[0].def, names = new Set<Var>(), home = fn.blocks.find(b => b.ins.includes(frame));
      if (made?.op !== Op.New || home?.ins.includes(made!) !== true || code === fn || (code.cpu & ~fn.cpu) !== 0) continue;
      const head = this.loopOver(fn, made!, names), body = head === null || head === home ? null : this.bodyOf(fn, home!, head, names);
      if (body === null && !this.isAwaited(fn, home!, made!, names)) continue;
      this.open(code);
      countDefinitions(code);
      if (body !== null && this.isAsWritten(code) && this.fits(code, body)) this.merge(fn, home!, frame, head!, body, names);
      else if (body === null && this.settles(code) && sizeOf(code.blocks) <= SMALL) this.takeIn(fn, home!, frame, names);
    }
  }
}
