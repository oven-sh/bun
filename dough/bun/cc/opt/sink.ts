// What several ways to a block end with is done once, behind them.
import { Place } from "./build.ts";
import { Block, eachOperand, Fl, Fn, Ins, insertBefore, Op, replace, resolved, resolveOperands, unlink } from "./ir.ts";
import { gather } from "./loops.ts";
import { jumpAt, order, sweep } from "./order.ts";

const NEVER = 100;
const MOST_PHIS = 3;
const MOST_SKIPPED = 24;
const SELDOM = 0.25;
/** What has to hold for all, what counts if it holds for one, and what a search has left. */
const PROMISES = Fl.Fits | Fl.Safe | Fl.Aligned | Fl.Bool | Fl.Cold;
const WARNINGS = Fl.Counts;
const TRACES = Fl.Missed | Fl.GivenUp;

function operandsOf(i: Ins): Ins[] {
  const all: Ins[] = [];
  eachOperand(i, v => void all.push(resolved(v)));
  return all;
}

const column = (row: Ins[], n: int): Ins[] => row.map(it => operandsOf(it)[n]);

function lastEffectIn(b: Block): Ins | null {
  let i = b.end.prev;
  for (let left = MOST_SKIPPED; i !== null && i.isPure && !i.mayTrap && left > 0; left--) i = i.prev;
  if (i === null || (i.fl & (Fl.Volatile | Fl.NoReturn)) !== 0) return null;
  return (i.op >= Op.Load && i.op <= Op.Fill) || (i.op === Op.Call && (i.fl & Fl.HasToJump) === 0) ? i : null;
}

function canAffordAJump(some: Block[]): boolean {
  const often = some.reduce<number>((sum, b) => sum + (b.isCold ? 0 : b.frequency), 0);
  return often <= SELDOM || (some.length > 2 && some.every(b => b.depth === 0));
}

class Sinker {
  did = false;

  constructor(private readonly fn: Fn) {}

  private areAlike(x: Ins, y: Ins): boolean {
    if (x.op !== y.op || x.ty !== y.ty || x.x !== y.x || x.imm !== y.imm || x.n !== y.n) return false;
    if (x.op !== Op.Call) return ((x.fl ^ y.fl) & ~(PROMISES | WARNINGS | TRACES)) === 0 && (x.op >= Op.Load || x.y === y.y);
    const [one, other] = [this.fn.sites[x.y], this.fn.sites[y.y]];
    if (((x.fl ^ y.fl) & ~Fl.Cold) !== 0 || one.convention !== other.convention || one.vectors !== other.vectors) return false;
    if (one.results.length > 1 || one.places.length !== other.places.length || one.stack !== other.stack) return false;
    return one.places.every((it, k) => it === other.places[k] && (it & Place.Copy) === 0 && x.args[k].ty === y.args[k].ty);
  }

  /** Each is computed on its way for nothing else. */
  private canMove(row: Ins[], from: Block[]): boolean {
    const isPlain = row[0].op >= Op.Add && row[0].op <= Op.Bitcast && !row[0].mayTrap;
    return isPlain && row.every((v, k) => v.uses === 1 && v.block === from[k] && this.areAlike(v, row[0]) && v.a.ty === row[0].a.ty);
  }

  /** How many phis it takes to have one value for all. */
  private priceOf(row: Ins[], from: Block[], user: Ins, depth: int): int {
    if (row.every(v => v === row[0])) return 0;
    const isStored = (user.op === Op.Store && row[0] === resolved(user.b)) || user.op === Op.Call;
    if (row.some(v => v.op === Op.Slot || (v.floats && !isStored))) return NEVER;
    const whole = row.some(v => (v.fl & Fl.Loose) !== 0 && v.op === Op.Add) ? NEVER : 1;
    const inParts = depth > 0 && this.canMove(row, from) ? this.priceOfOperands(row, from, depth - 1) : NEVER;
    return inParts <= 1 ? inParts : whole;
  }

  private priceOfOperands(row: Ins[], from: Block[], depth: int): int {
    let price = 0;
    for (let n = operandsOf(row[0]).length - 1; n >= 0; n--) price += this.priceOf(column(row, n), from, row[0], depth);
    return price;
  }

  private unite(row: Ins[], to: Block, depth: int): Ins {
    if (row.every(v => v === row[0])) return row[0];
    if (depth > 0 && this.canMove(row, to.pred) && this.priceOfOperands(row, to.pred, depth - 1) <= 1) return this.move(row, to, depth - 1);
    const known = to.phis.find(phi => phi.args.every((v, k) => v === row[k]));
    if (known !== undefined) return known;
    const phi = this.fn.phi(to, row[0].ty);
    for (const v of row) phi.args.push(v);
    for (const v of row) v.uses++;
    return phi;
  }

  /** The first stands for all, at the start of the block. */
  private move(row: Ins[], to: Block, depth: int): Ins {
    const [it, start] = [row[0], to.first!];
    const operands = operandsOf(it).map((_, n) => this.unite(column(row, n), to, depth));
    for (const other of row) {
      if (it.op !== Op.Call) it.fl = (it.fl & (other.fl | ~PROMISES) & ~TRACES) | ((it.fl | other.fl) & (it.op === Op.Add ? WARNINGS : 0));
      else it.fl &= other.fl;
      if (it.op <= Op.Store && it.y !== other.y) it.y = 0;
      for (const v of operandsOf(other)) v.uses--;
      unlink(other);
    }
    for (const v of operands) v.uses++;
    if (it.op === Op.Call) it.list = operands.slice(it.n);
    if (it.n > 0) it.a = operands[0];
    if (it.n > 1) it.b = operands[1];
    if (it.n > 2) it.c = operands[2];
    it.known = it.facts = null;
    return insertBefore(start, it);
  }

  /** The phi that gathers their results, if nothing else uses them. */
  private gathererOf(row: Ins[], from: Block[], to: Block): Ins | undefined {
    const places = from.map(b => to.pred.indexOf(b));
    return row.some(v => v.uses !== 1) ? undefined : to.phis.find(phi => row.every((v, k) => phi.args[places[k]] === v));
  }

  private isWorth(row: Ins[], from: Block[], to: Block, room: int): boolean {
    if (!row.every(it => this.areAlike(it, row[0]))) return false;
    const isUsed = row.some(it => it.uses > 0);
    if (isUsed && this.gathererOf(row, from, to) === undefined) return false;
    // What costs nothing to make behind a call would have to be kept over it.
    const differs = (phi: Ins): boolean => from.some(b => phi.args[to.pred.indexOf(b)] !== phi.args[to.pred.indexOf(from[0])]);
    const isMade = (phi: Ins): boolean => from.some(b => phi.args[to.pred.indexOf(b)].floats);
    if (row[0].op === Op.Call && to.phis.some(phi => differs(phi) && isMade(phi))) return false;
    const price = this.priceOfOperands(row, from, 3) - (isUsed ? 1 : 0);
    return price <= (row[0].op === Op.Call ? 3 : Math.min(room, row[0].op === Op.Load ? 0 : 1));
  }

  private replacePhi(phi: Ins, row: Ins[], to: Block): void {
    const uses = phi.uses;
    const it = this.move(row, to, 3);
    replace(phi, it);
    to.phis.splice(to.phis.indexOf(phi), 1);
    it.uses = uses;
  }

  /** All that leads there jumps there. */
  private fromAll(to: Block): void {
    for (const before = to.phis.length; ; this.did = true) {
      const phi = to.phis.find(it => it.args[0].n > 1 && this.canMove(it.args, to.pred) && this.priceOfOperands(it.args, to.pred, 2) <= 1);
      if (phi !== undefined) {
        this.replacePhi(phi, phi.args.slice(), to);
        continue;
      }
      const found = to.pred.map(lastEffectIn);
      if (found.includes(null)) return;
      const row = found.map(it => it!);
      if (!this.isWorth(row, to.pred, to, MOST_PHIS + before - to.phis.length)) return;
      if (row[0].uses > 0) this.replacePhi(this.gathererOf(row, to.pred, to)!, row, to);
      else this.move(row, to, 3);
    }
  }

  private groups(from: Block[]): Block[][] {
    const all = new Map<string, Block[]>();
    for (const b of from) {
      const i = lastEffectIn(b);
      if (i === null) continue;
      const key = `${i.op} ${i.x} ${i.imm} ${i.n > 0 && i.a.block !== b ? i.a.id : ""}`;
      if (all.has(key)) all.get(key)!.push(b);
      else all.set(key, [b]);
    }
    const found: Block[][] = [];
    for (const it of all.values()) if (it.length > 1) found.push(it.slice());
    return found;
  }

  into(to: Block, depth: int): void {
    const from = to.pred.filter(b => b.end.op === Op.Jump && (depth > 0 || b.order < to.order));
    if (from.length < 2) return;
    for (const phi of to.phis) resolveOperands(phi);
    if (from.length === to.pred.length) this.fromAll(to);
    for (const some of depth > 3 ? [] : this.groups(from)) {
      if (some.length === to.pred.length || !canAffordAJump(some)) continue;
      const row = some.map(b => lastEffectIn(b)!);
      if (this.isWorth(row, some, to, MOST_PHIS)) this.into(gather(this.fn, to, some), depth + 1);
    }
  }

  /** The returns that may have something in common become one. */
  joinReturns(): void {
    const fn = this.fn;
    for (const some of this.groups(fn.blocks.filter(b => b.end.op === Op.Ret))) {
      const row = some.map(b => lastEffectIn(b)!);
      if (!canAffordAJump(some) || !row.every(it => this.areAlike(it, row[0])) || this.priceOfOperands(row, some, 3) > 1) continue;
      const [to, like] = [fn.newBlock(), some[0].end];
      const values = like.args.map(v => fn.phi(to, v.ty));
      const end = to.append(fn.clone(like));
      end.list = values.slice();
      for (const phi of values) phi.uses++;
      for (const b of some) {
        b.end.args.forEach((v, k) => void values[k].args.push(resolved(v)));
        unlink(b.end);
        jumpAt(fn, b, to);
      }
      this.into(to, 1);
      this.did = true;
    }
  }
}

/** Needs the uses, the order and the frequencies. */
export function sinkCommon(fn: Fn): boolean {
  const it = new Sinker(fn);
  for (const b of fn.blocks.slice().reverse()) if (b.pred.length > 1) it.into(b, 0);
  it.joinReturns();
  if (!it.did) return false;
  order(fn);
  sweep(fn);
  return true;
}
