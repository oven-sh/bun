// Numbers that go round a loop side by side, and are computed alike, share a register.
import { i64 } from "dough";
import { FN_256 } from "../all.ts";
import { Aliases } from "./alias.ts";
import { Block, drop, eachOperand, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty } from "./ir.ts";
import { Lanes, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import { sweep } from "./order.ts";
import { Feature, World } from "./world.ts";

const enum Kind {
  // These leave their members as they are.
  Same,
  Collected,
  /** Of one word, in order. */
  Bytes,
  Joined,
  Computed,
  Converted,
  Loaded,
  Stored,
}

class Bundle {
  readonly operands: Bundle[] = [];
  vector: Ins | null = null;

  constructor(
    readonly kind: Kind,
    readonly members: Ins[],
    /** Ahead of it, the vector is made. */
    readonly at: Ins,
  ) {}
}

const P = Code.Sse | Code.X0f | Code.P66;
const P38 = Code.Sse | Code.X0f38 | Code.P66;
const P3A = Code.Sse | Code.X0f3a | Code.P66;
const MOST = 160;
const isArithmetic = (v: Ins): boolean =>
  !v.isInt && ((v.op >= Op.Add && v.op <= Op.Div) || v.op === Op.Neg || v.op === Op.FAbs || v.op === Op.Sqrt);
const lastOf = (all: Ins[]): Ins => all.reduce<Ins>((x, y) => (x.mark > y.mark ? x : y), all[0]);

/** The word of which it is that byte, or itself. */
function wordOf(v: Ins, byte: int): Ins {
  const moved = byte < 3 && v.op === Op.And && v.b.is(255n) ? v.a : v;
  if (byte === 0) return moved;
  return (moved !== v || byte === 3) && moved.op === Op.Shr && moved.b.is(i64(byte * 8)) ? moved.a : v;
}

function byteOf(v: Ins): int {
  for (let byte = 3; byte >= 0; byte--) if (wordOf(v, byte) !== v) return byte;
  return -1;
}

function likeness(x: Ins, y: Ins): int {
  if (x === y) return 4;
  if (x.op !== y.op || x.block !== y.block) return 0;
  return x.n === 2 && (x.a === y.a || x.b === y.b || x.a === y.b || x.b === y.a) ? 3 : 2;
}

class Bundler extends Lanes {
  private cursor: Ins;
  private readonly users: Ins[][] = [];
  private all: Bundle[] = [];
  private readonly of = new Map<Ins, Bundle>();
  private readonly banned = new Set<Ins>();
  /** The first member of what cannot be done. */
  private culprit: Ins;

  constructor(
    fn: Fn,
    private readonly aliases: Aliases,
  ) {
    super(fn);
    this.cursor = this.culprit = fn.entry.end;
    for (let v = 0; v < fn.values; v++) this.users.push([]);
    for (const b of fn.blocks) {
      let place = 0;
      for (const phi of b.phis) {
        phi.mark = -1;
        for (const v of phi.args) if (v.ty === Ty.F64 || v.ty === Ty.F32) this.users[v.id].push(phi);
      }
      for (let i = b.first; i !== null; i = i.next) {
        const user = i;
        i.mark = place++;
        eachOperand(i, v => void ((v.ty === Ty.F64 || v.ty === Ty.F32) && this.users[v.id].push(user)));
      }
    }
  }

  put(i: Ins): Ins {
    i.mark = this.cursor.mark;
    return insertBefore(this.cursor, i);
  }

  private canWait(all: Ins[]): boolean {
    const last = lastOf(all);
    return all.every(it => {
      for (let k = it; k !== last;) {
        k = k.next!;
        if (all.includes(k)) continue;
        if (k.writes && this.aliases.mayChange(k, it.a, it.imm, sizeOf(it.x), it.y)) return false;
        if (it.op === Op.Store && (k.fl & (Fl.Reads | Fl.Volatile)) !== 0 && this.aliases.maySee(k, it.a, it.imm, sizeOf(it.x), it.y))
          return false;
      }
      return true;
    });
  }

  private kindOf(all: Ins[]): Kind {
    const first = all[0];
    if (all.every(v => v === first)) return Kind.Same;
    if (first.isInt) {
      const byte = byteOf(first);
      const areBytes = byte >= 0 && all.every((v, k) => byteOf(v) === byte + k && wordOf(v, byte + k) === wordOf(first, byte));
      return areBytes && byte % all.length === 0 ? Kind.Bytes : Kind.Collected;
    }
    const isFree = (v: Ins, k: int): boolean => all.indexOf(v) === k && !this.of.has(v) && v.to === v && v.id < this.users.length;
    if (first.floats || this.banned.has(first) || this.all.length > MOST) return Kind.Collected;
    if (!all.every((v, k) => v.op === first.op && v.ty === first.ty && v.block === first.block && isFree(v, k))) return Kind.Collected;
    if (first.op === Op.Phi) return first.ty === Ty.F64 ? Kind.Joined : Kind.Collected;
    if (isArithmetic(first)) return first.ty === Ty.F64 ? Kind.Computed : Kind.Collected;
    if (first.op === Op.F2F || (first.op === Op.I2F && first.ty === Ty.F64 && all.every(v => v.a.ty === Ty.I32))) return Kind.Converted;
    if (first.op !== Op.Load && first.op !== Op.Store) return Kind.Collected;
    const size = sizeOf(first.x);
    const isNext = (v: Ins, k: int): boolean =>
      (v.fl & (Fl.Volatile | Fl.Once)) === 0 && v.x === first.x && v.a === first.a && v.imm === first.imm + i64(k * size);
    return !all.every(isNext) || !this.canWait(all) ? Kind.Collected : first.op === Op.Load ? Kind.Loaded : Kind.Stored;
  }

  /** `at`: where it is needed. */
  private bundle(all: Ins[], at: Ins): Bundle {
    const [first, known] = [all[0], this.of.get(all[0])];
    if (known !== undefined && all.every((v, k) => v === known.members[k])) return known;
    const kind = this.kindOf(all);
    const it = new Bundle(kind, all.slice(), kind < Kind.Joined ? at : kind === Kind.Joined ? first.block.first! : lastOf(all));
    const add = (where: Ins, operand: (v: Ins, k: int) => Ins): void => void it.operands.push(this.bundle(all.map(operand), where));
    this.all.push(it);
    if (kind < Kind.Joined) return it;
    for (const v of all) this.of.set(v, it);
    if (kind === Kind.Joined) first.block.pred.forEach((from, n) => add(from.end, v => v.args[n]));
    else if (kind === Kind.Stored) add(it.at, v => v.b);
    else if (kind !== Kind.Loaded) {
      const swaps = all.map(
        v =>
          (v.op === Op.Add || v.op === Op.Mul) &&
          likeness(first.a, v.b) + likeness(first.b, v.a) > likeness(first.a, v.a) + likeness(first.b, v.b),
      );
      add(it.at, (v, k) => (swaps[k] ? v.b : v.a));
      if (first.n > 1) add(it.at, (v, k) => (swaps[k] ? v.a : v.b));
    }
    return it;
  }

  private forgetFrom(count: int): void {
    for (const it of this.all.splice(count)) if (it.kind >= Kind.Joined) for (const v of it.members) this.of.delete(v);
  }

  /** How often the member has to be taken out. Below zero if it is needed ahead of where it can be had. */
  private wanted(it: Bundle, k: int): number {
    const v = it.members[k];
    let often: number = 0.0;
    for (const user of this.users[v.id]) {
      const other = this.of.get(user);
      if (other !== undefined || user.to !== user || user.op === Op.Nop) continue;
      if (user.op !== Op.Phi && user.block === v.block && user.mark <= it.at.mark && it.kind !== Kind.Joined) return -1;
      if (user.op !== Op.Phi) often += user.block.frequency;
      else user.args.forEach((arg, n) => void (often += arg === v ? user.block.pred[n].frequency : 0));
    }
    for (const other of this.all) {
      if (other.kind > Kind.Collected || !other.members.includes(v)) continue;
      if (other.at.block === v.block && other.at.mark <= it.at.mark && it.kind !== Kind.Joined) return -1;
      often += other.at.block.frequency;
    }
    return Math.min(often, v.block.frequency);
  }

  /** In instructions. Minus infinity if it cannot be done. */
  private gain(): number {
    let gain: number = 0.0;
    for (const it of this.all) {
      const [count, first] = [it.members.length, it.members[0]];
      let often = it.at.block.frequency;
      if (it.kind >= Kind.Joined) gain += often * (count - 1) * (it.kind === Kind.Joined ? 0.5 : first.op === Op.I2F ? 2 : 1);
      else if (it.kind === Kind.Bytes) gain += often * (count - 2);
      else {
        // It is made outside of the loops in which it stays the same.
        if (it.members.every(v => v.block.depth < it.at.block.depth)) often /= 16;
        gain -= often * (it.kind === Kind.Same ? 1 : first.isInt ? count + 1 : count - 1);
      }
      for (let k = 0; it.kind >= Kind.Joined && it.kind < Kind.Stored && k < count; k++) {
        const wanted = this.wanted(it, k);
        if (wanted < 0) return (void (this.culprit = first), -Infinity);
        if (k > 0) gain -= Math.abs(wanted);
      }
    }
    return gain;
  }

  /** What does to the other members what `user` does to the first. */
  private fellowsOf(it: Bundle, user: Ins): Ins[] {
    const all = [user];
    const other = (v: Ins, member: Ins): Ins => (v.n < 2 ? v : v.a === member ? v.b : v.a);
    for (const member of it.members.slice(1)) {
      let best = user;
      for (const v of this.users[member.id]) {
        if (v.op !== user.op || v.block !== user.block || all.includes(v) || this.of.has(v)) continue;
        if (v.op === Op.Phi && v.args.indexOf(member) !== user.args.indexOf(it.members[0])) continue;
        const model = other(user, it.members[0]);
        if (best === user || likeness(model, other(v, member)) > likeness(model, other(best, member))) best = v;
      }
      if (best === user) return [];
      all.push(best);
    }
    return all;
  }

  /** With what uses the members, and what uses that, so many steps on. */
  private spreadTo(it: Bundle, user: Ins, steps: int): void {
    const all = this.of.has(user) || user.block.isCold ? [] : this.fellowsOf(it, user);
    if (all.length === 0 || this.kindOf(all) < Kind.Joined) return;
    const next = this.bundle(all, user);
    for (const further of steps > 1 ? this.users[user.id] : []) this.spreadTo(next, further, steps - 1);
  }

  private grow(gain: number): number {
    for (let n = 0; n < this.all.length; n++) {
      const it = this.all[n];
      for (const user of it.kind < Kind.Joined ? [] : this.users[it.members[0].id]) {
        for (let steps = 3, count = this.all.length; steps > 0; steps--) {
          this.spreadTo(it, user, steps);
          const now = this.all.length > count ? this.gain() : gain;
          if (now < gain) this.forgetFrom(count);
          else {
            gain = now;
            break;
          }
        }
      }
    }
    return gain;
  }

  private typeOf(it: Bundle): Ty {
    return it.members.length === 4 && it.members[0].ty === Ty.F64 ? Ty.V256 : Ty.V128;
  }

  private collect(all: Ins[]): Ins {
    const lanes = all.map(v => this.as(Ty.V128, v.isInt ? this.as(Ty.F32, v) : v));
    const isWide = all[0].ty === Ty.F64;
    this.wide = Ty.V128;
    const low = this.two(P | (isWide ? 0x14 : 0x62), lanes[0], lanes[1]);
    if (all.length === 2) return low;
    const high = this.two(P | (isWide ? 0x14 : 0x62), lanes[2], lanes[3]);
    if (!isWide) return this.two(P | 0x6c, low, high);
    this.wide = Ty.V256;
    return this.two(P3A | 0x18, this.as(Ty.V256, low), high, Shape.Imm8, 1);
  }

  private takeOut(it: Bundle, v: Ins, k: int): Ins {
    const ty = it.members[0].ty;
    this.wide = Ty.V128;
    if (v.ty === Ty.V128) return this.lane(ty, v, k);
    const half = k < 2 ? v : this.one(P3A | Code.Wide | 0x01, v, Shape.Imm8, 0xee, Ty.V256);
    return this.lane(ty, this.as(Ty.V128, half), k & 1);
  }

  private converted(first: Ins, v: Ins): Ins {
    if (first.op === Op.I2F) return this.one(Code.Sse | Code.X0f | Code.Pf3 | 0xe6, v, Shape.InRegister, 0, this.wide);
    return this.one(first.ty === Ty.F64 ? Code.Sse | Code.X0f | 0x5a : P | 0x5a, v, Shape.InRegister, 0, this.wide);
  }

  private vectorOf(it: Bundle): Ins {
    if (it.vector !== null) return it.vector!;
    const all = it.members;
    const [first, ty] = [all[0], this.typeOf(it)];
    const isHalf = all.length * sizeOf(it.kind === Kind.Stored ? first.x : first.ty) === 8;
    const operands = it.operands.map(o => this.vectorOf(o));
    this.cursor = it.at;
    this.wide = ty;
    if (it.kind === Kind.Collected) return this.collect(all);
    if (it.kind === Kind.Same) {
      if (ty === Ty.V128 || first.floats) return this.spread(sizeOf(first.ty) * 8, first);
      return this.one(P38 | 0x19, this.as(Ty.V128, first), 0, 0, ty);
    }
    if (it.kind === Kind.Bytes) {
      const four = this.extend(false, 8, 32, this.as(Ty.V128, this.as(Ty.F32, wordOf(first, byteOf(first)))));
      return byteOf(first) === 0 ? four : this.words(four, 0xee);
    }
    if (it.kind === Kind.Stored) {
      const v = isHalf ? this.as(Ty.F64, operands[0]) : operands[0];
      return this.put(this.fn.store(v.ty, first.a, first.imm, v, 0));
    }
    if (it.kind === Kind.Loaded) return (it.vector = this.as(ty, this.put(this.fn.load(isHalf ? Ty.F64 : ty, first.a, first.imm, 0))));
    if (it.kind === Kind.Converted) return (it.vector = this.converted(first, operands[0]));
    return (it.vector = this.numbers(first.op, first.ty, operands[0], operands[operands.length - 1]));
  }

  private carryOut(): void {
    for (const it of this.all) if (it.kind === Kind.Joined) it.vector = this.fn.phi(it.at.block, this.typeOf(it));
    for (const it of this.all) {
      if (it.kind === Kind.Joined) for (const o of it.operands) it.vector!.args.push(this.vectorOf(o));
      else if (it.kind > Kind.Joined) this.vectorOf(it);
    }
    for (const it of this.all) {
      this.cursor = it.at;
      if (it.kind === Kind.Stored) for (const v of it.members) drop(v);
      else if (it.kind >= Kind.Joined) it.members.forEach((v, k) => void (v.to = this.takeOut(it, it.vector!, k)));
    }
    if (this.all[0].members.length === 4) this.fn.flags = (this.fn.flags | FN_256) >>> 0;
  }

  tryPhis(phis: Ins[]): boolean {
    this.banned.clear();
    for (let turn = 0; turn < 6; turn++) {
      this.forgetFrom(0);
      if (this.bundle(phis, phis[0].block.end).kind !== Kind.Joined) return false;
      const gain = this.gain();
      if (gain === -Infinity) {
        this.banned.add(this.culprit);
        continue;
      }
      if (this.grow(gain) < phis[0].block.frequency * 2) return false;
      this.carryOut();
      return true;
    }
    return false;
  }
}

/** What computes it, as far as those of a bundle have to agree. */
function shapeOf(v: Ins, head: Block, depth: int): string {
  if (v.floats || !head.loop!.has(v.block)) return "i";
  if (depth === 0 || !isArithmetic(v)) return "" + v.op;
  const [a, b] = [shapeOf(v.a, head, depth - 1), v.n > 1 ? shapeOf(v.b, head, depth - 1) : ""];
  return `${v.op}(${(v.op === Op.Add || v.op === Op.Mul) && a > b ? b + a : a + b})`;
}

/** Needs the shape of the loops, to know how often blocks run, and what escapes. */
export function bundleNumbers(world: World, fn: Fn): void {
  let bundler: Bundler | null = null;
  let did = false;
  for (const { head } of (fn.features & Feature.Sse4) === 0 ? [] : fn.loops) {
    const groups = new Map<string, Ins[]>();
    for (const phi of head.isCold || head.pred.length !== 2 ? [] : head.phis) {
      if (phi.ty !== Ty.F64 || phi.to !== phi || !isArithmetic(phi.args[1])) continue;
      const shape = shapeOf(phi.args[1], head, 4);
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape)!.push(phi);
    }
    for (const all of groups.values()) {
      for (let k = 0; k + 1 < all.length; k++) {
        bundler ??= new Bundler(fn, new Aliases(world, fn));
        if (k + 3 < all.length && (fn.features & Feature.Avx2) !== 0 && bundler.tryPhis(all.slice(k, k + 4))) k += 3;
        else if (bundler.tryPhis(all.slice(k, k + 2))) k++;
        else continue;
        did = true;
      }
    }
  }
  for (const b of bundler === null ? [] : fn.blocks) for (let i = b.first; i !== null; i = i.next) i.mark = 0;
  if (did) sweep(fn);
}
