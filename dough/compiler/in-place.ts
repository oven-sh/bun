"use dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, PK, Place, Proj, successors, Var, VK } from "./ir.ts";
import { lastLooks } from "./looks.ts";
import { dropUnusedAddresses } from "./scalars.ts";
import { TK, Types } from "./types.ts";

class Mention {
  constructor(
    readonly at: int,
    /** Of fields. What is read, written or lent there begins with it. */
    readonly way: Proj[],
  ) {}

  meets(way: Proj[]): boolean {
    return this.way.every((s, i) => i >= way.length || s.field === way[i].field);
  }
}

class Life {
  last = -1;
  /** As an operand */
  uses = 0;
  defs = 0;
  readonly mentions: Mention[] = [];
  home: Place | null = null;

  constructor(
    public made: Ins | null,
    public first: int,
    public block: int,
  ) {}
}

/** A value that is made in one variable and then moved to another, or to a field of another, is made there at once. */
export function makeInPlace(ts: Types, fn: Fn): void {
  const isFit = (v: Var | null): boolean => v !== null && v.type.kind === TK.Struct && v.kind <= VK.Local && !v.zeroed && !ts.needsDrop(v.type);
  const isInField = (place: Place): boolean => !place.deref && place.projs.length > 0 && place.projs.every(s => s.kind === PK.Field) && place.isInVariable(place.projs.length);
  const isMove = (ins: Ins): boolean => isFit(ins.a) && (ins.op === Op.Mov ? isFit(ins.dst) && ins.dst!.type === ins.a!.type : (ins.op === Op.Store || ins.op === Op.MoveIn) && isFit(ins.place!.base) && isInField(ins.place!) && ins.place!.type === ins.a!.type);
  if (fn.isTable || !fn.blocks.some(b => b.ins.some(isMove))) return;
  dropUnusedAddresses(fn);
  const lives = new Map<Var, Life>(), backFrom: int[] = [], backTo: int[] = [];
  fn.blocks.forEach((b, i) => void (b.slot = i));
  let at = 0;
  for (const b of fn.blocks) {
    const note = (v: Var | null, way: Proj[], isOperand: boolean): void => {
      if (!isFit(v)) return;
      if (!lives.has(v!)) lives.set(v!, new Life(null, at, b.slot));
      const life = lives.get(v!)!;
      life.last = at;
      life.uses += isOperand ? 1 : 0;
      life.mentions.push(new Mention(at, way.slice()));
    };
    const back = (to: int): void => {
      if (to > b.slot) return;
      backFrom.push(b.slot);
      backTo.push(to);
    };
    for (const ins of b.ins) {
      at++;
      for (const v of [ins.a, ins.b, ...ins.args]) note(v, [], true);
      const steps = ins.place?.projs.findIndex(s => s.kind !== PK.Field) ?? 0;
      if (ins.place !== null) note(ins.place.base, ins.place.projs.slice(0, steps < 0 ? ins.place.projs.length : steps), ins.place.projs.length === 0 && ins.op !== Op.Addr && ins.op !== Op.Borrow);
      if (isFit(ins.dst) && !lives.has(ins.dst!)) lives.set(ins.dst!, new Life(ins, at, b.slot));
      if (isFit(ins.dst)) lives.get(ins.dst!)!.last = at;
      if (isFit(ins.dst)) lives.get(ins.dst!)!.defs++;
      if (ins.place?.isVar() === true && ins.op !== Op.Load && ins.op !== Op.Addr && ins.op !== Op.Borrow && isFit(ins.place!.base)) lives.get(ins.place!.base)!.defs += 2;
      if (ins.handler !== null) back(ins.handler.slot);
    }
    successors(b.last(), to => back(to.slot));
  }
  // A copy leaves the views of its original alive.
  for (const [v, look] of lastLooks(ts, fn.blocks)) if (lives.has(v) && ts.isCopy(v.type)) lives.get(v)!.last = Math.max(lives.get(v)!.last, look);
  /** From the block `to` on, there is no way back to what lies between but by way of the block `from`. */
  const isStraight = (from: int, to: int): boolean => backFrom.every((source, i) => source < to || backTo[i] <= from || backTo[i] > to);
  const whole = (v: Var): Var => {
    const home = lives.get(v)?.home ?? null;
    return home !== null && home.projs.length === 0 ? whole(home.base) : v;
  };
  const isMadeOnce = (v: Var): boolean => lives.get(v)!.defs === 1 && lives.get(v)!.made !== null && lives.get(v)!.home === null;
  let isChanged = false;
  at = 0;
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      at++;
      if (!isMove(ins)) continue;
      const a = whole(ins.a!), from = lives.get(a)!, x = whole(ins.dst ?? ins.place!.base), into = lives.get(x)!, now = at;
      if (a === x || !isMadeOnce(a) || !isMadeOnce(x) || from.last !== at || !isStraight(from.block, b.slot)) continue;
      if (ins.op === Op.Mov) {
        into.home = new Place(a, false, [], a.type);
        from.last = into.last;
        from.uses += into.uses - 1;
        from.mentions.push(...into.mentions);
        from.mentions.splice(from.mentions.findIndex(m => m.at === now), 1);
      } else {
        const way = ins.place!.projs;
        if (from.uses !== 1 || from.made!.op !== Op.Zero || into.made!.op !== Op.Zero || into.mentions.some(m => m.at < now && m.meets(way))) continue;
        if (!isStraight(into.block, b.slot) || !isStraight(Math.min(from.block, into.block), Math.max(from.block, into.block))) continue;
        from.home = new Place(x, false, way.slice(), a.type);
        if (from.first < into.first) {
          into.made!.op = Op.Nop;
          into.made!.dst = null;
          into.made = from.made;
          into.made!.dst = x;
          into.first = from.first;
          into.block = from.block;
        } else {
          from.made!.op = Op.Nop;
          from.made!.dst = null;
        }
      }
      ins.op = Op.Nop;
      ins.dst = ins.a = ins.place = null;
      isChanged = true;
    }
  }
  if (!isChanged) return;
  for (const b of fn.blocks) {
    b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    for (const ins of b.ins) {
      if (ins.a !== null) ins.a = whole(ins.a);
      if (ins.b !== null) ins.b = whole(ins.b);
      for (let i = 0; i < ins.args.length; i++) ins.args[i] = whole(ins.args[i]);
      for (let home = ins.place === null ? null : (lives.get(ins.place.base)?.home ?? null); home !== null; home = lives.get(home.base)!.home) {
        ins.place = new Place(home.base, false, [...home.projs, ...ins.place!.projs], ins.place!.type);
        ins.proven <<= home.projs.length;
      }
    }
  }
  countDefinitions(fn);
}
