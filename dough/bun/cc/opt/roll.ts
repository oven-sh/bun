// Statements that are alike are taken for the turns of a loop, which are all made at once.
import { i64, int, wrapI64 } from "dough";
import type { Aliases } from "./alias.ts";
import { Block, eachOperand, Fl, Fn, Ins, insertBefore, Loop, Op, sizeOf, Ty, unsignedOf } from "./ir.ts";
import { isPlain, lastOf } from "./joins.ts";
import { either, infer, knownOf } from "./known.ts";
import { logOf, P, P38, P3A, Shape } from "./lanes.ts";
import { lanesFor, SHUFFLE_WORDS, widthOf } from "./rows.ts";
import { Carried, Carry } from "./survey.ts";
import { Vectorizer } from "./vectorize.ts";

const MOST_STEPS = 600;
const MOST_MODELS = 80;
const MOST_PIECES = 16;
const MOST_GAP = 9;
const DEPTH = 12;
const WORTH = 0.9;

const enum Role {
  Computed,
  Loaded,
  /** It is the same in all turns. */
  Fixed,
  /** Out of what is loaded around it. */
  Picked,
  /** One by one. */
  Collected,
  /** In some turns: the opposite of the operand, the first of two. */
  Opposite,
  Either,
}

/** What an instruction of the loop stands for. */
class Turns {
  area: Area | null = null;
  some: Gc<boolean[]> = [];

  constructor(
    public role: Role,
    readonly all: Gc<Ins[]>,
  ) {}
}

/** Loads that are alike, from one address. */
class Area {
  readonly models: Ins[] = [];
  /** Where the pieces begin in which it is loaded, and their sizes. */
  readonly starts: i64[] = [];
  readonly sizes: int[] = [];
}

const isConstant = (v: Ins): boolean => v.isConst || v.op === Op.FConst;
const commutes = (i: Ins): boolean => i.op === Op.Add || i.op === Op.Mul || (i.op >= Op.And && i.op <= Op.Xor);
const isAlike = (x: Ins, y: Ins): boolean => x.op === y.op && x.x === y.x && x.n === y.n;
const hasNeutral = (op: Op): boolean => op === Op.Add || op === Op.Mul || (op >= Op.And && op <= Op.Sar);
const neutralOf = (op: Op): i64 => (op === Op.Mul ? 1n : op === Op.And ? -1n : 0n);

function likeness(x: Ins, y: Ins, depth: int = 2): int {
  if (x.op === Op.Load && y.op === Op.Load) {
    const apart = x.imm < y.imm ? y.imm - x.imm : x.imm - y.imm;
    return x.a !== y.a ? 1 : apart === i64(sizeOf(x.x)) ? 8 : x === y ? 6 : 4;
  }
  if (x === y) return 6;
  if (x.op !== y.op) return isConstant(x) && isConstant(y) ? 2 : 0;
  if (depth === 0 || !x.isPure || x.n === 0) return 2;
  return 2 + likeness(x.a, y.a, depth - 1) + (x.n > 1 && y.n > 1 ? likeness(x.b, y.b, depth - 1) : 0);
}

export class Roller extends Vectorizer {
  private readonly turnsOf = new Map<Ins, Turns>();
  private readonly byTurns = new Map<string, Ins>();
  private readonly areas = new Map<string, Area>();
  /** By what goes away: which instruction of the loop stands for it, and how often what goes away uses it. */
  private readonly modelOf = new Map<Ins, Ins>();
  private readonly taken = new Map<Ins, int>();
  private readonly wanted: Ins[] = [];
  private readonly found: Ins[] = [];
  private readonly parts = new Map<string, Ins>();
  private readonly zips = new Map<string, Ins>();
  private readonly wholes = new Map<Ins, Ins>();
  private total: Ins | null = null;

  constructor(
    fn: Fn,
    aliases: Aliases,
    private readonly block: Block,
    /** By instruction, how often it is used. */
    uses: Gc<Uint8Array>,
  ) {
    super(fn, new Loop(new Block(-1), null), [], aliases, uses);
  }

  isInside(v: Ins): boolean {
    return this.turnsOf.has(v);
  }

  changes(v: Ins): boolean {
    return this.turnsOf.has(v) && this.turnsOf.get(v)!.role !== Role.Fixed;
  }

  strideAt(access: Ins): i64 {
    const all = this.turnsOf.get(access)!.all;
    return all[1].imm - all[0].imm;
  }

  stepOf(_: Ins): i64 {
    return 0n;
  }

  fixed(v: Ins): Ins {
    return this.turnsOf.has(v) ? this.turnsOf.get(v)!.all[0] : v;
  }

  aheadOfLoop(make: () => Ins): Ins {
    return make();
  }

  arrives(v: Ins): int {
    const it = this.turnsOf.get(v);
    if (it?.role === Role.Picked) return sizeOf(it.all[0].x) * 8;
    return it?.role === Role.Collected && v.isInt ? 0 : super.arrives(v);
  }

  decide(i: Ins): int {
    return this.turnsOf.get(i)?.role === Role.Picked ? this.arrives(i) : super.decide(i);
  }

  private standFor(model: Ins, role: Role, all: Ins[]): Ins {
    this.turnsOf.set(model, new Turns(role, all.slice()));
    model.block = this.block;
    model.uses = 0;
    if (role !== Role.Collected) this.body.push(model);
    if (!model.isInt) return model;
    model.known = all.length === 0 ? infer(model, this.block) : knownOf(all[0], this.block);
    for (const v of all) model.known = either(model.ty, model.known!, knownOf(v, this.block));
    return model;
  }

  private goesAway(v: Ins, model: Ins): void {
    if (this.modelOf.has(v)) return;
    this.modelOf.set(v, model);
    eachOperand(v, o => void this.taken.set(o, (this.taken.get(o) ?? 0) + 1));
  }

  private isOwn(v: Ins): boolean {
    return v.block === this.block && v.to === v && v.mark > 0 && v.ty <= Ty.F64;
  }

  private model(former: Ins[], depth: int): Ins {
    const all = former.map(v => v.to);
    const first = all[0];
    const areLoaded = all.every(v => v.op === Op.Load && this.isOwn(v) && isPlain(v) && !v.writes && v.a === first.a && v.x === first.x);
    if (!areLoaded && all.every(v => v === first)) return first;
    const key = all.map(v => v.id).join();
    if (this.byTurns.has(key)) return this.byTurns.get(key)!;
    let it = areLoaded || depth === 0 || this.body.length > MOST_MODELS ? null : this.computed(all, depth - 1);
    it ??= this.standFor(this.fn.make(Op.Opaque, first.ty), areLoaded ? Role.Picked : Role.Collected, all);
    this.byTurns.set(key, it);
    if (!areLoaded) return it;
    const where = `${first.a.id} ${first.x}`;
    if (!this.areas.has(where)) this.areas.set(where, new Area());
    this.areas.get(where)!.models.push(it);
    this.turnsOf.get(it)!.area = this.areas.get(where)!;
    return it;
  }

  private oppositeIn(some: boolean[], of: Ins): Ins {
    if (!some.includes(true)) return of;
    const it = this.standFor(this.fn.make1(Op.Neg, of.ty, of), Role.Opposite, []);
    if (it.isInt) it.known = either(it.ty, it.known!, knownOf(of, this.block));
    it.op = Op.Opaque;
    this.turnsOf.get(it)!.some = some.slice();
    return it;
  }

  /** The first and the second operands, each like the one before. */
  private operands(all: Ins[], depth: int): Ins[] | null {
    const from = Math.max(
      all.findIndex(v => !commutes(v)),
      0,
    );
    const [xs, ys] = [all.map(v => v.a), all.map(v => v.b)];
    for (let n = 1; n < all.length; n++) {
      const [k, before] = [(from + n) % all.length, (from + n - 1) % all.length];
      const [x, y, v] = [xs[before], ys[before], all[k]];
      if (commutes(v) && likeness(x, v.b) + likeness(y, v.a) > likeness(x, v.a) + likeness(y, v.b)) [xs[k], ys[k]] = [v.b, v.a];
    }
    if (!xs.every(v => v.ty === xs[0].ty) || !ys.every(v => v.ty === ys[0].ty)) return null;
    return [this.model(xs, depth), this.model(ys, depth)];
  }

  private computed(all: Ins[], depth: int): Ins | null {
    const fn = this.fn;
    const can = (v: Ins): boolean => this.isOwn(v) && v.isPure && v.list === null && v.n > 0 && v.op !== Op.Lanes && v.op !== Op.Lookup;
    const some = all.filter(can);
    if (some.length * 2 < all.length) return null;
    const often = (like: Ins): int => some.filter(v => isAlike(v, like)).length;
    const like = some.reduce<Ins>((x, y) => (often(y) > often(x) ? y : x), some[0]);
    const other = all.find(v => !can(v) || !isAlike(v, like));
    const done = (it: Ins, role: Role, going: Ins[]): Ins => {
      this.standFor(it, role, all);
      for (const v of going) this.goesAway(v, it);
      return it;
    };
    const isPadded = (v: Ins): boolean => !can(v) || !isAlike(v, like);
    const scales = (v: Ins): boolean => can(v) && (v.op === Op.Mul || v.op === Op.Shl) && v.b.isConst;
    if (like.isInt && scales(like) && all.some(v => isPadded(v) || (v.op === Op.Shl && v.b !== like.b))) {
      const by = (v: Ins): i64 => (!scales(v) ? 1n : v.op === Op.Mul ? v.b.imm : wrapI64(i64(1) << (v.b.imm & i64(widthOf(v) - 1))));
      const a = this.model(
        all.map(v => (scales(v) ? v.a : v)),
        depth,
      );
      return done(
        fn.make2(
          Op.Mul,
          like.ty,
          a,
          this.model(
            all.map(v => fn.const(like.ty, by(v))),
            0,
          ),
        ),
        Role.Computed,
        all.filter(scales),
      );
    }
    if (other === undefined) {
      if (all.some(v => v.a.ty !== like.a.ty || v.a.ty > Ty.F64)) return null;
      const it = fn.cloneForWay(like);
      const both = like.n === 2 ? this.operands(all, depth) : null;
      if (like.n === 2 && both === null) return null;
      const nth = (n: int): Ins =>
        this.model(
          all.map(v => (n === 0 ? v.a : n === 1 ? v.b : v.c)),
          depth,
        );
      it.a = both?.[0] ?? nth(0);
      if (it.n > 1) it.b = both?.[1] ?? nth(1);
      if (it.n > 2) it.c = nth(2);
      eachOperand(it, v => void (this.isInside(v) && v.uses++));
      for (const v of all) it.fl &= v.fl;
      return done(it, Role.Computed, all);
    }
    if (like.isInt && hasNeutral(like.op) && all.every(v => isPadded(v) || v.b.isConst)) {
      const a = this.model(
        all.map(v => (isPadded(v) ? v : v.a)),
        depth,
      );
      const b = this.model(
        all.map(v => (isPadded(v) ? fn.const(like.b.ty, neutralOf(like.op)) : v.b)),
        depth,
      );
      return done(
        fn.make2(like.op, like.ty, a, b),
        Role.Computed,
        all.filter(v => !isPadded(v)),
      );
    }
    const negated = all.map(v => can(v) && v.op === Op.Neg);
    if (negated.includes(true)) {
      const it = this.oppositeIn(
        negated,
        this.model(
          all.map((v, k) => (negated[k] ? v.a : v)),
          depth,
        ),
      );
      for (const v of all.filter((_, k) => negated[k])) this.goesAway(v, it);
      this.turnsOf.get(it)!.all.push(...all);
      return it;
    }
    if (like.n !== 2 || !all.every(v => can(v) && !v.mayTrap && (isAlike(v, like) || isAlike(v, other)) && v.n === 2)) return null;
    if ([like, other].some(v => v.op > Op.Sar || (v.isInt && v.op >= Op.Div && v.op <= Op.UMod))) return null;
    const both = this.operands(all, depth);
    if (both === null) return null;
    if (like.op <= Op.Sub && other.op <= Op.Sub)
      return done(
        fn.make2(
          Op.Add,
          like.ty,
          both[0],
          this.oppositeIn(
            all.map(v => v.op === Op.Sub),
            both[1],
          ),
        ),
        Role.Computed,
        all,
      );
    const [yes, no] = [like, other].map(v => this.standFor(fn.make2(v.op, v.ty, both[0], both[1]), Role.Computed, []));
    const it = done(fn.make2(Op.Opaque, like.ty, yes, no), Role.Either, all);
    this.turnsOf.get(it)!.some = all.map(v => isAlike(v, like));
    return it;
  }

  /** Nothing is loaded twice. */
  private divide(area: Area): void {
    const rows = area.models.map(it => this.turnsOf.get(it)!);
    const size = sizeOf(rows[0].all[0].x);
    const isFixed = (it: Turns): boolean => it.all.every(v => v === it.all[0]);
    const goesBy = (it: Turns, step: int): boolean => it.all.every((v, k) => v.imm === it.all[0].imm + i64(Math.imul(k, step)));
    const loads = new Set<Ins>();
    for (const it of rows) for (const v of it.all) loads.add(v);
    const places = [...loads].map(v => v.imm).sort((x, y) => (x < y ? -1 : 1));
    const count = rows.reduce<int>((all, it) => all + (isFixed(it) ? 1 : it.all.length), 0);
    for (let k = 0, from = places[0]; k < places.length; k++) {
      const end = places[k] + i64(size);
      if (k + 1 < places.length && places[k + 1] - end < i64(MOST_GAP) && (places[k + 1] - end) % i64(size) === 0n) continue;
      for (; from < end; from += i64(area.sizes[area.sizes.length - 1])) {
        area.starts.push(from);
        area.sizes.push(end - from >= 16n ? 16 : 1 << (31 - Math.clz32(int(end - from))));
      }
      from = places[Math.min(k + 1, places.length - 1)];
    }
    let canPick = area.sizes.length <= MOST_PIECES && area.sizes.length * 2 <= places.length + 1 && !area.sizes.includes(1);
    const isRegular = count === loads.size && rows.every(it => isFixed(it) || goesBy(it, size) || goesBy(it, -size));
    if (isRegular) canPick &&= rows.length > 1 && size < 8 && rows.every(isFixed);
    rows.forEach((it, k) => {
      const [model, first] = [area.models[k], it.all[0]];
      it.role = canPick ? Role.Picked : isFixed(it) ? Role.Fixed : isRegular ? Role.Loaded : Role.Collected;
      if (it.role === Role.Picked || it.role === Role.Loaded) for (const v of it.all) this.goesAway(v, model);
      if (it.role !== Role.Loaded) return;
      [model.op, model.n, model.a, model.x, model.imm, model.fl] = [Op.Load, 1, first.a, first.x, first.imm, first.fl];
      this.accesses.push(model);
    });
  }

  private constant(bits: int, k: int, value: (turn: int) => i64): Ins {
    const [halves, lanes]: [i64[], int] = [[0n, 0n], this.bytesIn(bits) >> logOf(bits)];
    const mask: i64 = bits === 64 ? -1n : (i64(1) << i64(bits)) - 1n;
    for (let n = 0; n < lanes; n++)
      halves[(n << logOf(bits)) >> 3] |= wrapI64((value(Math.imul(k, lanes) + n) & mask) << i64(Math.imul(n, bits) & 63));
    return this.fn.vector(halves[0], halves[1]);
  }

  private collected(all: Ins[], bits: int, k: int): Ins {
    const lanes = this.bytesIn(bits) >> logOf(bits);
    const some = all.slice(Math.imul(k, lanes), Math.imul(k + 1, lanes));
    const mt = all[0].isInt ? unsignedOf(bits >> 3) : all[0].ty;
    const cut = (v: Ins): Ins => (v.ty === Ty.I64 && bits < 64 ? this.put(this.fn.make1(Op.Trunc, Ty.I32, v)) : v);
    const begins = !some.some(isConstant);
    let found = begins
      ? this.as(Ty.V128, all[0].isInt ? this.as(bits === 64 ? Ty.F64 : Ty.F32, cut(some[0])) : some[0])
      : this.constant(bits, k, turn => (isConstant(all[turn]) ? all[turn].imm : 0n));
    some.forEach((v, n) => {
      if (isConstant(v) || (begins && n === 0)) return;
      found = this.insert(found, mt, n << logOf(bits), cut(v));
      if (v.isInt) this.price++;
    });
    return found;
  }

  /** The lanes of two registers in turns, those of the lower or of the upper halves. */
  private zipped(x: Ins, y: Ins, size: int, half: int): Ins {
    const key = `${x.id} ${y.id} ${size} ${half}`;
    if (!this.zips.has(key)) this.zips.set(key, this.two(P | (size === 8 ? 0x6c + half : 0x60 + half * 8 + logOf(size * 8)), x, y));
    return this.zips.get(key)!;
  }

  /** What lies at the same place in each of them. Of the register that is returned, it is one part out of several. */
  private column(rows: Ins[], size: int, at: int): Ins {
    if (rows.length === 1) return rows[0];
    const half = rows.length >> 1;
    const [x, y] = [this.column(rows.slice(0, half), size, at), this.column(rows.slice(half), size, at)];
    return this.zipped(x, y, Math.imul(size, half), (Math.imul(at, rows.length) >> 4) & 1);
  }

  private picked(it: Turns, bits: int, k: int): Ins {
    const [area, size, bytes] = [it.area!, bits >> 3, this.bytesIn(bits)];
    const like = this.turnsOf.get(area.models[0])!.all[0];
    // By lane
    const [from, places]: [Ins[], int[]] = [[], []];
    for (let n = 0; n < bytes; n += size) {
      const at = it.all[(Math.imul(k, bytes) + n) >> logOf(bits)].imm;
      const piece = area.starts.findLastIndex(start => start <= at);
      const loaded = this.loadAt(like, area.starts[piece], area.sizes[piece]);
      if (!this.wholes.has(loaded)) this.wholes.set(loaded, this.as(Ty.V128, loaded));
      from.push(this.wholes.get(loaded)!);
      places.push(int(at - area.starts[piece]));
    }
    const pieces = [...new Set<Ins>(from)];
    if (pieces.length === 1 && places.every((at, n) => at === Math.imul(n, size))) return pieces[0];
    if (pieces.length === from.length && places.every(at => at === places[0])) {
      const [found, at] = [this.column(from, size, places[0]), Math.imul(places[0], from.length) & 15];
      return at === 0 ? found : this.one(P | 0x73, found, Shape.Shift, at | (3 << 8));
    }
    const laneOf = (n: int): int => n >> logOf(bits);
    const placeOf = (n: int): int => places[laneOf(n)] + (n & (size - 1));
    const order = (of: (word: int) => int): int => [0, 1, 2, 3].reduce<int>((all, n) => all | (of(n) << (n * 2)), 0);
    const shuffled = (x: Ins, y: Ins, of: (word: int) => int): Ins => this.two(SHUFFLE_WORDS, x, y, Shape.Imm8, order(of));
    if (size >= 4 && pieces.length === 1)
      return this.words(
        pieces[0],
        order(n => (n * 4 < bytes ? placeOf(n * 4) >> 2 : 0)),
      );
    if (size >= 4 && bytes === 16 && from[0] === from[laneOf(4)] && from[laneOf(8)] === from[laneOf(12)])
      return shuffled(pieces[0], pieces[1], n => placeOf(n * 4) >> 2);
    if (size === 4 && pieces.length > 2) {
      const two = (n: int): Ins => shuffled(from[n], from[n + 1], m => places[n + (m >> 1)] >> 2);
      return shuffled(two(0), two(2), n => (n & 1) * 2);
    }
    const all = pieces.map(v => this.bytes(v, n => (n < bytes && from[laneOf(n)] === v ? placeOf(n) : 128)));
    return all.slice(1).reduce((x, y) => this.logic(Op.Or, x, y), all[0]);
  }

  /** What stands for the same is made once. */
  part(v: Ins, bits: int, k: int): Ins {
    const it = this.turnsOf.get(v);
    if (this.plans || it === undefined || it.all.length === 0 || (this.own.get(v) ?? bits) !== bits) return super.part(v, bits, k);
    const lanes = this.bytesIn(bits) >> logOf(bits);
    const some = it.all.slice(Math.imul(k, lanes), Math.imul(k + 1, lanes));
    const key = `${bits} ${v.isInt ? Math.min(this.needed.get(v) ?? bits, bits) : 0} ${some.map(one => one.id).join()}`;
    if (!this.parts.has(key)) this.parts.set(key, super.part(v, bits, k));
    return this.parts.get(key)!;
  }

  forget(): void {
    super.forget();
    for (const it of [this.parts, this.zips]) it.clear();
    this.wholes.clear();
  }

  /** In how many lanes of the register it is the one or the other, as a share. */
  private shareOf(it: Turns, bits: int, k: int): number {
    const lanes = this.bytesIn(bits) >> logOf(bits);
    return it.some.slice(Math.imul(k, lanes), Math.imul(k + 1, lanes)).filter(is => is).length / lanes;
  }

  widen(i: Ins, bits: int, k: int): Ins {
    const it = this.turnsOf.get(i)!;
    const opposite = i.op === Op.Add ? this.turnsOf.get(i.b) : undefined;
    if (opposite?.role === Role.Opposite && !this.plans && this.own.get(i.b) === bits && this.shareOf(opposite, bits, k) === 1) {
      const [x, y] = [this.part(i.a, bits, k), this.part(i.b.a, bits, k)];
      return i.isInt ? this.integers(Op.Sub, bits, x, y) : this.numbers(Op.Sub, i.ty, x, y);
    }
    if (it.role <= Role.Loaded) return super.widen(i, bits, k);
    if (it.role === Role.Collected) return this.collected(it.all, bits, k);
    if (it.role === Role.Picked) return this.plans ? this.fn.undef(Ty.V128) : this.picked(it, bits, k);
    const share = this.plans ? 0.5 : this.shareOf(it, bits, k);
    if (share === (it.role === Role.Either ? 1 : 0)) return this.part(i.a, bits, k);
    if (share === 0) return this.part(i.b, bits, k);
    const a = this.part(i.a, bits, k);
    const where = (yes: i64, no: i64): Ins => this.constant(bits, k, turn => (it.some[turn] ? yes : no));
    if (it.role === Role.Either) {
      let words = 0;
      for (let n = 0; n < this.bytesIn(bits); n += 2)
        if (it.some[(Math.imul(k, this.bytesIn(bits)) + n) >> logOf(bits)]) words |= 1 << (n >> 1);
      const b = this.part(i.b, bits, k);
      return bits === 8 ? this.choose(where(-1n, 0n), a, b, true) : this.two(P3A | 0x0e, b, a, Shape.Imm8, words);
    }
    if (!i.isInt) return this.logic(Op.Xor, a, where(wrapI64(i64(1) << i64(bits - 1)), 0n));
    if (bits < 64) return this.two(P38 | (8 + logOf(bits)), a, where(-1n, 1n));
    return this.integers(Op.Sub, bits, this.logic(Op.Xor, a, where(-1n, 0n)), where(-1n, 0n));
  }

  private wholeOf(model: Ins): int {
    return model.isInt ? Math.min(lanesFor(model, this.block, true), lanesFor(model, this.block, false)) : widthOf(model);
  }

  askForMore(): void {
    for (const v of this.wanted) this.part(this.modelOf.get(v)!, this.wholeOf(this.modelOf.get(v)!), 0);
  }

  /** All is loaded ahead of the first store. */
  begin(): void {
    this.found.length = 0;
    for (const i of this.accesses)
      for (let k = 0; i.op === Op.Store && k < this.count(sizeOf(i.x) * 8); k++) this.part(i.b, sizeOf(i.x) * 8, k);
    for (const v of this.wanted) {
      const model = this.modelOf.get(v)!;
      const bits = this.own.get(model)!;
      const at = this.turnsOf.get(model)!.all.indexOf(v) << logOf(bits);
      const lane = this.extract(this.part(model, bits, at >> 4), v.isInt ? unsignedOf(bits >> 3) : v.ty, at & 15);
      const cut = lane.ty === Ty.I64 && v.ty === Ty.I32 ? this.put(this.fn.make1(Op.Trunc, Ty.I32, lane)) : lane;
      this.found.push(this.numberIn(v.ty, cut, Math.min(bits, widthOf(v)), this.hasSign(model, bits)));
    }
  }

  goOn(phi: Ins, it: Carry): void {
    this.next.set(phi, this.contributions(it, phi.args[1]));
    this.total = this.totalOf(phi, it, phi.args[0], this.fn.const(Ty.I64, i64(this.turns)));
  }

  /** Whether all that goes away can be done where the last of it is. */
  private canWait(last: Ins): boolean {
    const [loads, stores]: [Ins[], Ins[]] = [[], []];
    const meets = (k: Ins, all: Ins[]): boolean => all.some(it => this.aliases.mayChange(k, it.a, it.imm, sizeOf(it.x), it.y));
    const turnOf = (store: Ins): int => this.accesses.indexOf(this.modelOf.get(store)!);
    const isPassed = (store: Ins, by: Ins): boolean => turnOf(store) > turnOf(by);
    let [first, steps, isUsed] = [last, 0, false];
    for (const v of this.modelOf.keys()) if (v.mark < first.mark) first = v;
    for (let k = first; k !== last; k = k.next!) {
      if (++steps > MOST_STEPS) return false;
      if (this.modelOf.has(k)) {
        if (!k.isPure && stores.some(it => (k.op === Op.Load || isPassed(it, k)) && meets(it, [k]))) return false;
        if (!k.isPure) (k.op === Op.Load ? loads : stores).push(k);
        continue;
      }
      eachOperand(k, v => void (isUsed ||= this.modelOf.has(v)));
      if (isUsed || (k.writes && (meets(k, loads) || meets(k, stores)))) return false;
      if (!k.isPure && stores.some(it => this.aliases.maySee(k, it.a, it.imm, sizeOf(it.x), it.y))) return false;
    }
    return last.op !== Op.Store || !stores.some(it => isPassed(it, last) && meets(it, [last]));
  }

  private priceOfAll(): int {
    let price = 0;
    for (const i of this.modelOf.keys()) {
      const isSlow = (i.op >= Op.Div && i.op <= Op.UMod) || i.op === Op.Sqrt;
      if (isSlow) price += i.b.isConst ? 5 : 12;
      else if (i.op !== Op.Trunc && i.op !== Op.Zext) price += i.op === Op.Select || (i.op >= Op.I2F && i.op <= Op.F2F) ? 2 : 1;
    }
    return price;
  }

  private commit(turns: int, last: Ins, others: Ins[]): boolean {
    for (const area of this.areas.values()) this.divide(area);
    if (others.some(v => this.modelOf.has(v))) return false;
    let isLoaded = false;
    for (const [model, it] of this.turnsOf) {
      const stays = it.role === Role.Collected || it.role === Role.Fixed;
      let isGone = stays ? it.all.some(v => this.modelOf.has(v)) : it.area !== null && this.modelOf.has(it.all[0].a);
      eachOperand(model, v => void (isGone ||= this.modelOf.has(v)));
      if (isGone) return false;
      isLoaded ||= it.area !== null && !stays;
    }
    if (!isLoaded || !this.canWait(last)) return false;
    for (const v of this.modelOf.keys()) if (v !== last && this.used[v.id] > (this.taken.get(v) ?? 0)) this.wanted.push(v);
    if (this.wanted.some(v => !this.isInside(this.modelOf.get(v)!) || v.op === Op.Cmp)) return false;
    if (this.priceOf(turns, 16) === Infinity) return false;
    if (this.price + this.moves / 2 + this.lackIn(this.at) * 2 >= this.priceOfAll() * WORTH) return false;
    for (let i = this.at.first; i !== null;) {
      const next: Ins | null = i.next;
      insertBefore(last, i).mark = 0;
      i = next;
    }
    for (let i = last.next; i !== null; i = i.next) if (i.op === Op.Load) i.fl &= ~(Fl.Missed | Fl.GivenUp);
    this.wanted.forEach((v, k) => void (v.to = this.found[k]));
    for (const v of this.modelOf.keys()) v.mark = 0;
    return true;
  }

  /** In each of the rows they are alike, and lie one behind the other. */
  storeAtOnce(rows: Gc<Ins[]>[]): boolean {
    for (const stores of rows.slice().sort((x, y) => lastOf(x).mark - lastOf(y).mark)) {
      const it = this.fn.cloneForWay(stores[0]);
      it.b = this.model(
        stores.map(s => s.b),
        DEPTH,
      );
      if (!this.isInside(it.b)) return false;
      this.turnsOf.set(it, new Turns(Role.Loaded, stores.slice()));
      it.block = this.block;
      for (const s of stores) this.goesAway(s, it);
      this.accesses.push(it);
    }
    return this.commit(rows[0].length, lastOf(rows.map(lastOf)), []);
  }

  /** The first of `chain` joins the terms and the others by way of the rest of it. Returns what the terms come to. */
  joinAtOnce(chain: Ins[], op: Op, terms: Ins[], subtracted: boolean[], others: Ins[]): Ins | null {
    const [root, term] = [chain[0], this.oppositeIn(subtracted, this.model(terms, DEPTH))];
    if (!this.isInside(term)) return null;
    const phi = this.fn.phi(this.loop.head, root.ty);
    const next = this.fn.make2(op, root.ty, phi, term);
    next.block = this.block;
    phi.args.push(this.fn.const(root.ty, neutralOf(op)), next);
    this.carried.set(phi, new Carry(Carried.Total, op, term, widthOf(root)));
    for (const v of chain) this.goesAway(v, root);
    return this.commit(terms.length, root, others) ? this.total : null;
  }
}
