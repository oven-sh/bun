"use dough";
// To cross the border takes longer than most of what lies on either side. So what is mostly busy with JavaScript is left to it, too: the cheapest cut through the program is made.
import { K, Node, T } from "./ast.ts";
import { isDoor, isHosted } from "./guest.ts";
import { B, Block, Diag, Fn, Ins, Module, Op, VK, successors, writtenAt } from "./ir.ts";
import { Left, inner } from "./left.ts";
import { Names, declaredNames } from "./names.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { TK, Type } from "./types.ts";

const NATIVE = 0;
const JS = 1;
const NEVER = 1e18;
const ROUNDS = 8;
const MOST = 1e9;
/** In nanoseconds, about */
const STEP = 0.7;
const LOOK = 3;
const FACE = 15;
const CALL = 25;
/** What happens once is not worth it. */
const ONCE = 2000;

function isOfData(outline: string): boolean {
  return "{([$".includes(outline[0]);
}

class Cut {
  private readonly room = new Map<int, Gc<Map<int, number>>>([[NATIVE, new Map<int, number>()]]);

  /** It has to be paid if `from` is native and `to` is not. */
  add(from: int, to: int, price: number): void {
    if (from === to) return;
    for (const [a, b] of [[from, to], [to, from]]) {
      if (!this.room.has(a)) this.room.set(a, new Map<int, number>());
      this.room.get(a)!.set(b, (this.room.get(a)!.get(b) ?? 0) + (a === from ? price : 0));
    }
  }

  /** What stays native */
  make(): Map<int, int> {
    for (;;) {
      const before = new Map<int, int>([[NATIVE, NATIVE]]);
      for (const [at] of before) for (const [next, room] of this.room.get(at)!) if (room > 1e-6 && !before.has(next) && at !== JS) before.set(next, at);
      if (!before.has(JS)) return before;
      let least: number = Infinity;
      for (let at: int = JS; at !== NATIVE; at = before.get(at)!) least = Math.min(least, this.room.get(before.get(at)!)!.get(at)!);
      for (let at: int = JS; at !== NATIVE; at = before.get(at)!) {
        const there = this.room.get(before.get(at)!)!, back = this.room.get(at)!;
        there.set(at, there.get(at)! - least);
        back.set(before.get(at)!, back.get(before.get(at)!)! + least);
      }
    }
  }
}

function roundsOf(head: Block): number {
  const bound = head.ins.findLast(ins => ins.op === Op.Bin && ins.dst === head.last().a)?.b;
  return bound?.kind === VK.Const ? Math.max(bound!.num, 2) : ROUNDS;
}

/** How often each block runs for each call. What is tested for being equal seldom is. */
function sharesIn(fn: Fn, most: number = Infinity): Map<Block, number> {
  const all = new Map<Block, number>(), blocks = fn.blocks.filter(b => b.reachable && b.ended()).sort((a, b) => a.order - b.order);
  const fails = (b: Block): boolean => b.cold || !b.ended() || b.last().op === Op.Throw || b.last().op === Op.Trap;
  for (const b of blocks.filter(it => !fails(it))) {
    const share = (b === blocks[0] ? 1 : (all.get(b) ?? 0)) * (b.isLoop ? Math.min(roundsOf(b), most) : 1), next: Block[] = [];
    successors(b.last(), to => void (fails(to) || next.push(to)));
    const loop = blocks.findLast(h => h.isLoop && h.order <= b.order && b.order < h.loopEnd), leaves = (to: Block): boolean => loop !== undefined && to.order >= loop.loopEnd;
    const test = b.ins.findLast(ins => ins.dst === b.last().a), seldom = next.find(leaves) ?? (b.last().op !== Op.Br || test?.op !== Op.Bin ? undefined : test!.sub === B.Eq ? next.at(0) : test!.sub === B.Ne ? next.at(1) : undefined);
    const little = share / (seldom !== undefined && leaves(seldom) ? Math.min(roundsOf(loop!), most) : ROUNDS);
    all.set(b, share);
    for (const to of next.filter(it => it.order > b.order)) all.set(to, (all.get(to) ?? 0) + (next.length === 1 ? share : seldom === undefined ? share / next.length : to === seldom ? little : (share - little) / (next.length - 1)));
  }
  return all;
}

export function howOften(reach: Reach): Map<Ins, number> {
  const often = new Map<Fn, number>(reach.fns.map(fn => [fn, 1])), shares = new Map<Ins, number>(), all = new Map<Ins, number>();
  for (const fn of reach.fns) for (const [b, share] of sharesIn(fn, fn.resumable && fn.module.isUsual ? 1 : ROUNDS)) for (const ins of b.ins) shares.set(ins, share);
  for (let round = 0; round < 6; round++) {
    for (const fn of reach.fns) {
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          const times = Math.min(often.get(fn)! * (shares.get(ins) ?? 0), MOST), made = ins.op === Op.New ? ins.dst!.type.cls!.code : null;
          all.set(ins, times);
          for (const t of made === null ? reach.targets(ins).slice() : [made]) often.set(t, Math.max(often.get(t) ?? 1, Math.min(made !== null || t === fn ? times * ROUNDS : times, MOST)));
        }
      }
    }
  }
  return all;
}

class Piece {
  most: number = 0;
  /** What it would cost if its instances were JavaScript's */
  inward: number = 0;
  constructor(
    readonly id: int,
    readonly m: Module,
    readonly top: Node,
  ) {}
}

export class Weighing {
  private readonly cut = new Cut();
  private readonly pieces = new Map<Module, Gc<Piece[]>>();
  private readonly ids = new Map<string, int>();
  private readonly often = new Map<Fn, number>();
  private readonly shares = new Map<Fn, Gc<Map<Block, number>>>();
  private readonly uses: [int, int, number][] = [];
  private count = 2;

  constructor(
    private readonly p: Program,
    private readonly left: Left,
    private readonly reach: Reach,
  ) {}

  private id(key: string): int {
    if (!this.ids.has(key)) this.ids.set(key, this.count), this.cut.add(NATIVE, this.count++, isOfData(key) ? ONCE : 0);
    return this.ids.get(key)!;
  }

  private pieceAt(m: Module, pos: int): Piece | null {
    const at = writtenAt(m, pos);
    return this.pieces.get(m)?.find(it => it.top.pos <= at && at < it.top.end) ?? null;
  }

  private each(fn: Fn, visit: (ins: Ins, times: number) => void): void {
    if (!this.shares.has(fn)) this.shares.set(fn, sharesIn(fn));
    for (const [b, share] of this.shares.get(fn)!) for (const ins of b.ins) visit(ins, Math.min(this.often.get(fn)! * share, MOST));
  }

  /** A function that is made is called again and again by whoever gets it. */
  private guessHowOften(): void {
    const key = (fn: Fn): string => fn.module.path + ":" + fn.pos;
    for (const fn of this.reach.fns) this.often.set(fn, (fn.module.isUsual ? this.left.heat.get(key(fn)) : undefined) ?? 1);
    for (let round = 0, changed = true; changed && round < 6; round++) {
      changed = false;
      for (const fn of this.reach.fns.filter(it => !isDoor(it))) {
        this.each(fn, (ins, times) => {
          const made = ins.op === Op.New ? ins.dst!.type.cls!.code : null;
          for (const t of made === null ? this.reach.targets(ins).slice() : [made]) {
            const now = Math.min(made !== null || t === fn ? times * ROUNDS : times, MOST);
            if (this.often.get(t)! < now) this.often.set(t, now), (changed = true);
          }
        });
      }
    }
    for (const fn of this.reach.fns) if (fn.module.isUsual) this.left.heat.set(key(fn), Math.max(this.left.heat.get(key(fn)) ?? 1, this.often.get(fn)!));
  }

  private both(a: int, b: int, ifNative: number, ifNot: number): void {
    this.cut.add(a, b, ifNative);
    this.cut.add(b, a, ifNot);
    this.uses.push([a, b, ifNot]);
  }

  private touch(piece: Piece, t: Type, times: number): void {
    const c = t.kind === TK.Class ? t.cls! : null, home = c?.decl == null ? null : this.pieceAt(c!.module!, c!.decl!.pos);
    if (home === piece) piece.inward += LOOK * times;
    if (home !== null) this.both(piece.id, home.id, LOOK * times, FACE * times);
    else for (const it of this.p.outlinesIn(c?.isPlaced === true ? this.p.inside(t) : t).filter(isOfData)) this.both(piece.id, this.id(it), LOOK * times, FACE * times);
  }

  /** It gets a face, or is found by it. */
  private hand(ins: Ins, times: number): boolean {
    const cells = [...ins.args, ...(ins.dst === null ? [] : [ins.dst])].flatMap(v => [v.type, ...v.type.members]).filter(t => t.cls?.isPlaced === true);
    for (const t of cells) for (const it of this.p.outlinesIn(this.p.inside(t)).filter(isOfData)) this.cut.add(this.id(it), JS, 4 * FACE * times);
    return cells.length > 0;
  }

  private priceOf(fn: Fn): number {
    if (isHosted(fn)) return ["call", "appl", "cons", "invo"].includes(fn.name.slice(0, 4)) ? CALL : LOOK;
    return fn.module.origin !== null ? FACE : fn.module.path.endsWith("/guest/dynamic.ts") ? (fn.name.length === 3 && !fn.name.startsWith("op") ? 2 * LOOK : 1) : 0;
  }

  private weigh(fn: Fn, isEntered: boolean): void {
    const whole = this.pieceAt(fn.module, fn.pos);
    if (isEntered && whole !== null) this.cut.add(whole.id, JS, CALL * this.often.get(fn)!);
    this.each(fn, (ins, times) => {
      const piece = fn === fn.module.init ? this.pieceAt(fn.module, ins.pos) : whole;
      if (piece === null) return;
      piece.most = Math.max(piece.most, times);
      if (ins.op === Op.Bin || ins.op === Op.Load || ins.op === Op.Store || ins.op === Op.Br) this.cut.add(NATIVE, piece.id, STEP * times);
      if (ins.place?.deref === true) this.touch(piece, ins.place!.base.type, times);
      if (ins.op === Op.New) this.touch(piece, ins.dst!.type, times);
      const targets = this.reach.targets(ins);
      for (const t of targets) {
        const there = this.pieceAt(t.module, t.pos);
        if (!t.module.isLib && !t.module.isUsual) this.cut.add(NATIVE, piece.id, NEVER);
        if (there === piece) piece.inward += CALL * times;
        if (there !== null) this.both(piece.id, there.id, (CALL * times) / targets.length, (CALL * times) / targets.length);
        else if (t.module.origin !== null && this.hand(ins, times)) continue;
        else if (this.priceOf(t) > 0) this.cut.add(piece.id, JS, this.priceOf(t) * times);
        else for (const a of ins.args) this.touch(piece, a.type, times);
      }
    });
  }

  private bind(piece: Piece, names: Names): void {
    const s = inner(piece.top), m = piece.m, above = s.kind !== K.ClassDecl || s.a!.a === null ? null : this.p.superclass(s.a!.a!, m), base = above === null ? null : this.pieceAt(above.module, above.node.pos);
    this.cut.add(NATIVE, piece.id, this.left.canGo(s) ? ONCE : NEVER);
    if (base !== null) this.both(piece.id, base.id, piece.inward, NEVER);
    const declared = new Set<string>();
    if (s.kind >= K.Var) declaredNames(s, declared);
    for (const name of s.kind !== K.Var || s.list[0].b?.kind === K.Func ? [...declared] : []) if (this.p.guest!.isNamedByLeft(m.scope.get(name) ?? null)) this.cut.add(piece.id, JS, CALL * ROUNDS * ROUNDS);
    if (s.kind !== K.Var || s.op === T.Const) return;
    for (const name of [...declared].filter(it => names.of(m.ast).anyAssigned.has(it))) {
      const variable = this.id(m.path + ":" + name);
      if (piece.top !== s) this.cut.add(NATIVE, variable, NEVER);
      for (const other of this.pieces.get(m)!) if (other !== piece && names.of(other.top).used.includes(name)) this.both(other.id, variable, CALL * other.most, NEVER);
    }
  }

  /** Whether there is less to compile from now on */
  run(): boolean {
    const usual = this.p.guest!.modules.filter(m => m.isUsual), names = new Names();
    for (const m of usual) this.pieces.set(m, this.left.standingIn(m).map(top => new Piece(this.id(m.path + ":" + top.pos), m, top)));
    this.guessHowOften();
    const entered = new Set<Fn>(this.reach.fns.filter(fn => fn.module.origin !== null).flatMap(fn => fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.CallValue).flatMap(ins => this.reach.targets(ins).slice()))));
    for (const fn of this.reach.fns) if (this.pieces.has(fn.module)) this.weigh(fn, entered.has(fn));
    const all = [...this.pieces.values()].flatMap(each => each.slice());
    for (const piece of all) this.bind(piece, names);
    for (const [key, id] of this.ids) this.cut.add(id, JS, this.left.owed.get(key) ?? 0);
    const stays = this.cut.make(), going = all.filter(it => !stays.has(it.id)), keys = [...this.ids.keys()];
    for (const [user, used, price] of this.uses) if (stays.has(used) && !stays.has(user)) this.left.owed.set(keys[used - 2], (this.left.owed.get(keys[used - 2]) ?? 0) + price);
    const isNew = this.left.blurAll([...this.ids].filter(([key, id]) => !stays.has(id) && isOfData(key) && key !== "[k" + TK.Any).map(([key]) => key));
    return this.left.take(this.p, going.map(it => new Diag("closed", "It is mostly busy with JavaScript", it.m, inner(it.top).pos, [])), d => d.module.path + ":" + d.module.src.slice(0, d.pos).split("\n").length + ": " + d.message) || isNew;
  }
}
