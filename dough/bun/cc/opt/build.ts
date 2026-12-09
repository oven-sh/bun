// From the trees of the front end to blocks.
import { bitsOf32, i64, int, rawOf, stackGuard, wrapI64, wrapU64 } from "dough";
import * as C from "../all.ts";
import { FIRST_VECTOR, numberOf } from "./arm64/words.ts";
import { BARE, Stands } from "./holes.ts";
import { PLACES_OF_TAGS } from "./tags.ts";
import { isPlait, noteWidth, PLAIT, placeInPlait } from "./plaits.ts";
import { BRAID, isStrand, LOOSE, placeInBraid } from "./spools.ts";
import { link } from "./edges.ts";
import { fits32, Block, Cases, Cc, Fl, Fn, Ins, insertBefore, narrowed, Op, Site, sizeOf, Ty, unsignedOf, valueOf } from "./ir.ts";
import { Shape, SHIFT_OF_LANE, spreading, typeOfBits } from "./lanes.ts";
import { Code } from "./machine.ts";
import { instructionOf, named } from "./arm64/names.ts";
import { Note } from "./patterns.ts";
import { Patterns } from "./texts.ts";
import { computed } from "./fold.ts";
import { compared, knownOf } from "./known.ts";
import { jumpAt, RARELY } from "./order.ts";
import { COUNTERS, countersOf } from "./profile.ts";
import { Feature, isBeside, World } from "./world.ts";
import { Refused, Variables } from "./variables.ts";

/** In a place, beside the number of a register. */
export const enum Place {
  /** It points to where the result goes, which nothing else leads to. */
  Fills = 0x40,
  /** Nothing changes what it points to. */
  ReadOnly = 0x80,
  NoEscape = 0x100,
  Told = 0x1c0,
  /** With the distance from the first, times 0x1000. */
  Stack = 0x200,
  /** The argument is a slot that lies where it is passed. */
  Copy = 0x400,
}
export const ARGUMENTS = [7, 6, 2, 1, 8, 9];

function placeOf(place: u32, isArm64: boolean): u32 {
  if (place >= C.A_STACK) return (place & C.A_OFFSET) * 0x1000 + (place >= C.A_COPY ? Place.Copy : Place.Stack);
  const number = place & 0xff;
  if (place >= C.A_FPR) return (isArm64 ? FIRST_VECTOR : 16) + number;
  let told = (place & C.A_NO_ESCAPE) !== 0 ? Place.NoEscape : 0;
  told |= ((place & C.A_READ_ONLY) !== 0 ? Place.ReadOnly : 0) | ((place & C.A_FILLS) !== 0 ? Place.Fills : 0);
  if (isArm64) return numberOf(number & (C.BY_NUMBER - 1)) | told;
  return (number >= C.BY_NUMBER ? number - C.BY_NUMBER : ARGUMENTS[number]) | told;
}

const immOf = (d: C.Node): i64 => wrapI64((i64(d.c) << 32n) | i64(d.b));

/** So many times tell how it goes. */
const ENOUGH = 32;
const ENOUGH_FOR_NEVER = 200;

class Builder extends Variables {
  private narrow(mt: u32, value: Ins, isWhole: boolean): Ins {
    if ((mt & C.ONE_BIT) !== 0 && !isWhole) return this.add(this.fn.make2(Op.And, Ty.I32, value, this.fn.int(1)));
    if ((mt & 15) >= Ty.I32) return value;
    const i = this.add(this.fn.make1(Op.Ext, Ty.I32, value));
    i.x = mt & 15;
    return i;
  }

  private param(place: u32, ty: Ty): Ins {
    const i = this.add(this.fn.make(Op.Param, ty));
    i.x = place;
    return i;
  }

  private receive(): void {
    const f = this.f;
    const h = this.f.header;
    const isSwift = ((h.flags >>> C.SHIFT_IN_FUNCTION) & 7) === C.SWIFT;
    const given: Ins[] = [];
    const isArm64 = this.world.isArm64;
    const [firstVector, integers] = isArm64 ? [FIRST_VECTOR, 8] : [16, 6];
    let vectors = 0;
    for (let at = h.params; at < h.params + h.nparams * 4; at += 4) {
      const [v, usual, mt] = [f.extra[at], placeOf(f.extra[at + 1], isArm64) & ~Place.Told, f.extra[at + 3]];
      const standing = this.world.stands[this.fn.symbol];
      const place = isPlait(standing)
        ? placeInPlait(usual >>> 0, isArm64)
        : isStrand(standing)
          ? placeInBraid(usual >>> 0, isArm64)
          : usual;
      if ((mt & 15) === Ty.F80) throw new Refused("long double");
      if (place >= firstVector && place < 32) vectors++;
      if ((mt & 15) === Ty.Agg) this.fn.slots[this.slot(v).x].incoming = place >>> 12;
      given.push((mt & 15) === Ty.Agg ? this.nothing : this.param(place >>> 0, valueOf(mt & 15)));
      if (((mt >>> C.SHIFT_IN_CALL) & C.M_RESTRICT) !== 0) given[given.length - 1].fl = Fl.Restrict;
      if (((mt >>> C.SHIFT_IN_CALL) & C.M_READ_ONLY) !== 0) given[given.length - 1].fl |= Fl.ReadOnly;
      if ((placeOf(f.extra[at + 1], isArm64) & Place.Fills) !== 0) given[given.length - 1].fl = Fl.Restrict | Fl.ForResult;
    }
    const unnamed: Ins[] = [];
    for (let r = h.gprs; h.saveArea !== 0 && r < integers; r++) unnamed.push(this.param(isArm64 ? r : ARGUMENTS[r], Ty.I64));
    for (let r = vectors; h.saveArea !== 0 && r < 8; r++) unnamed.push(this.param(firstVector + r, Ty.V128));
    const savedAt = (r: int): int => (r >= firstVector ? integers * 8 + (r - firstVector) * 16 : (isArm64 ? r : ARGUMENTS.indexOf(r)) * 8);
    for (const it of unnamed) this.store(it.ty, this.slot(h.saveArea), i64(savedAt(it.x)), it, false, 0);
    given.forEach((value, k) => {
      const [v, offset, mt] = [f.extra[h.params + k * 4], f.extra[h.params + k * 4 + 2], f.extra[h.params + k * 4 + 3]];
      if (value === this.nothing || v === 0) return;
      if (f.vars[v].mt !== Ty.Agg) {
        this.write(v, this.narrow(f.vars[v].mt | (mt & C.ONE_BIT), value, !isSwift));
        if (this.writes[v] === 0) this.fixed[v] = this.value[v];
        this.writes[v] = 2;
      } else this.store(mt & 15, this.slot(v), i64(offset), (mt & C.ONE_BIT) !== 0 ? this.narrow(mt, value, false) : value, false, 0);
    });
  }

  private call(d: C.Node): Ins {
    const fn = this.fn;
    const extra = this.f.extra;
    const standing = (n: C.Node): int => (n.op === C.CALL && (n.x & C.CALL_DIRECT) !== 0 ? this.world.stands[n.a] : 0);
    if (standing(d) >= Stands.ForAbove && standing(d) <= Stands.ForHolds) return this.special(d, standing(d));
    if (standing(d) >= Stands.ForTake && standing(d) < Stands.IsStencil && !(this.world.isArm64 && (standing(d) & 255) === 16))
      return this.atOnce(d, standing(d) < Stands.ForGive, standing(d) & 255);
    if (standing(d) >> 8 === Stands.ForLoose >> 8) {
      fn.above = Math.max(fn.above, LOOSE + (standing(d) & 1));
      return this.add(fn.make(Op.Above, Ty.I64));
    }
    if (standing(d) === Stands.ForSmall + 2) {
      const reaches = this.add(fn.compare(Cc.Ae, this.lower(extra[d.b + 4]), this.lower(extra[d.b + 6])));
      reaches.fl = Fl.Tells;
      return reaches;
    }
    if (standing(d) >> 8 === Stands.ForSmall >> 8) return noteWidth(this.lower(extra[d.b + 4]), standing(d));
    const callee = (d.x & C.CALL_DIRECT) !== 0 ? null : this.lower(d.a);
    const isBare = callee !== null && standing(this.f.nodes[d.a]) === Stands.ForBare;
    const isBraid = callee === null ? isStrand(standing(d)) : standing(this.f.nodes[d.a]) === Stands.ForBare + 1;
    const isPlaited = callee === null ? isPlait(standing(d)) : standing(this.f.nodes[d.a]) === Stands.ForBare + 2;
    const args: Gc<Ins[]> = [];
    const places: Gc<u32[]> = [];
    const results: Gc<Ty[]> = [];
    /** The types in memory and the offsets of the parts of the result. */
    const parts: u32[] = [];
    const sizes: u32[] = [];
    for (let at = d.b + 4; at < d.b + 4 + d.c * 2; at += 2) {
      if (extra[at + 1] >= C.A_RESULT) {
        parts.push(extra[at + 1] & 0xffff);
        continue;
      }
      const isCopy = extra[at + 1] >= C.A_COPY;
      args.push(this.lower(isCopy ? this.f.nodes[extra[at]].a : extra[at]));
      const isArm64 = this.world.isArm64;
      const usual = placeOf(extra[at + 1], isArm64);
      places.push(isPlaited ? placeInPlait(usual, isArm64) : isBraid ? placeInBraid(usual, isArm64) : usual);
      sizes.push(isCopy ? this.f.nodes[this.f.nodes[extra[at]].b].b : 0);
    }
    if (callee !== null && standing(this.f.nodes[d.a]) === Stands.ForBare + 4) {
      PLACES_OF_TAGS.forEach((_, k) => void args.push(this.lower(extra[this.f.nodes[d.a].b + 6 + k * 2])));
      places.push(...PLACES_OF_TAGS);
    }
    for (let k = 0; k < args.length; k++) {
      if ((places[k] & Place.Copy) === 0) continue;
      const slot = fn.newSlot(sizes[k], 8, 0);
      fn.slots[slot.x].outgoing = places[k] >>> 12;
      const copy = this.add(fn.make2(Op.Copy, Ty.Void, slot, args[k]));
      copy.imm = i64(sizes[k]);
      copy.fl = Fl.Reads | Fl.Writes;
      args[k] = slot;
    }
    const abi = extra[d.b + 3] & 255;
    if ((d.x & C.CALL_MULTI) === 0) {
      if (d.ty === Ty.F80) throw new Refused("long double");
      if (d.ty !== Ty.Void) results.push(d.ty);
    } else if (abi >= C.ABI_MEM) {
      if (abi !== C.ABI_IN_PARTS) throw new Refused("long double");
    } else for (const [offset, mt] of C.abiParts(abi)) parts.push((mt << 8) | offset);
    if (parts.some(it => ((it >>> 8) & 15) === Ty.F80)) throw new Refused("long double");
    for (const part of parts) results.push(valueOf((part >>> 8) & 15));
    const more = extra[d.b + 1] >>> C.SHIFT_IN_CALL;
    const call = this.add(fn.make(Op.Call, results.length === 1 ? results[0] : Ty.Void));
    call.y =
      fn.sites.push(
        new Site(
          isPlaited ? PLAIT : isBraid ? BRAID : isBare ? BARE : more & C.CONVENTION,
          isPlaited ? 0 : extra[d.b],
          (d.x & C.CALL_VARARG) !== 0 ? extra[d.b + 1] & 255 : -1,
          places,
          results,
        ),
      ) - 1;
    call.list = args;
    call.fl = (more & C.M_TAIL) !== 0 ? Fl.HasToJump : 0;
    if (callee === null) {
      call.x = d.a;
      call.fl |= Fl.Direct | this.world.effects[d.a] | ((d.x & C.THROUGH_WORD) !== 0 && this.world.stands[d.a] === 0 ? Fl.ThroughWord : 0);
    } else {
      call.a = callee;
      call.n = 1;
      call.fl |= Fl.Reads | Fl.Writes;
    }
    if ((d.x & C.CALL_NORETURN) !== 0 || (call.fl & (Fl.NoReturn | Fl.HasToJump)) === Fl.NoReturn) {
      call.fl |= Fl.NoReturn | Fl.Stays | Fl.Cold;
      this.stop(Op.Unreachable);
      return fn.undef(d.ty);
    }
    const values = parts.map((part, k) => (parts.length === 1 ? call : this.result(call, k, results[k])));
    parts.forEach((part, k) => {
      const value = ((part >>> 8) & C.ONE_BIT) !== 0 ? this.narrow(part >>> 8, values[k], false) : values[k];
      this.store((part >>> 8) & 15, this.slot(extra[d.b + 2]), i64(part & 255), value, false, 0);
    });
    return call;
  }

  private atOnce(d: C.Node, takes: boolean, size: int): Ins {
    const place = this.f.extra[d.b + 4];
    const address = this.base(place);
    const value = takes ? address : this.lower(this.f.extra[d.b + 6]);
    const ty = takes ? d.ty : value.ty;
    const mt = sizeOf(ty) === size ? ty : unsignedOf(size);
    if (d.c !== (takes ? 1 : 2) || sizeOf(mt) !== size || valueOf(mt) !== ty)
      throw new Error("what is taken or given at once has another size");
    const it = this.add(
      takes ? this.fn.load(mt, address, this.offset(place), 0) : this.fn.store(mt, address, this.offset(place), value, 0),
    );
    it.fl |= Fl.Reads | Fl.Once;
    return takes ? it : this.nothing;
  }

  private special(d: C.Node, what: Stands): Ins {
    const [fn, first] = [this.fn, this.lower(this.f.extra[d.b + 4])];
    if (what >> 8 === Stands.ForBare >> 8) return first;
    if (what === Stands.ForHolds) {
      this.add(fn.store(Ty.I64, first, 0n, this.lower(this.f.extra[d.b + 6]), 0)).fl |= Fl.Pretended;
      return this.nothing;
    }
    if (!first.isConst || (first.imm & 15n) !== 8n || first.imm > 4096n) throw new Error("what lies above has no size that fits");
    if (fn.above >= 0) fn.above = what === Stands.ForOpens ? -int(first.imm) : int(first.imm);
    const it = this.add(fn.make(Op.Above, Ty.I64));
    it.x = what === Stands.ForOpens || !this.lower(this.f.extra[d.b + 6]).is(0n) ? 1 : 0;
    return it;
  }

  private result(of: Ins, k: i32, ty: Ty): Ins {
    const i = this.add(this.fn.make1(Op.Result, ty, of));
    i.x = k;
    return i;
  }

  private inLanes(d: C.Node, args: Ins[]): Ins | null {
    const [fn, from] = [this.fn, args[0].ty];
    const lanes = this.world.lanesOfPattern[this.world.samePattern[d.a] + (from === Ty.V512 ? 1 : d.ty === Ty.V512 ? 2 : 0)];
    if (lanes === null || ((fn.flags & C.FN_VEX) === 0 && (lanes.shape & Note.OnlyVex) !== 0)) return null;
    if ((lanes.shape & Note.NeedsDq) !== 0 && (fn.features & Feature.Avx512dq) === 0) return null;
    const [vectors, lane] = [args.length - ((lanes.shape & Note.TakesNumber) !== 0 ? 1 : 0), (lanes.shape >> SHIFT_OF_LANE) & 3];
    const isUniform = from === Ty.V512 || (lanes.code & Code.Evex) !== 0;
    const isByCount = (lanes.shape & Shape.Shift) !== 0 && !args[1].isConst && [2, 4, 6].includes(lanes.imm >> 8);
    const suits = (v: Ins, k: int): boolean =>
      k >= vectors ? v.isConst || isByCount : isUniform ? v.ty === from : v.ty === Ty.V128 || v.ty === Ty.V256;
    if (
      !args.every(suits) ||
      from < Ty.V128 ||
      ((lanes.shape & Shape.Extracts) !== 0
        ? d.ty < Ty.V128 !== ((lanes.code & 0x3fc) === 0x314)
        : isUniform && d.ty > Ty.I64 && d.ty < from)
    )
      return null;
    if (isByCount) {
      const count = args[1].ty === Ty.I32 ? args[1] : this.add(fn.make1(Op.Trunc, Ty.I32, args[1]));
      const low = this.add(
        fn.make1(Op.Bitcast, Ty.V128, this.add(fn.make1(Op.Bitcast, Ty.F64, this.add(fn.make1(Op.Zext, Ty.I64, count))))),
      );
      const shifted = this.add(fn.make2(Op.Lanes, d.ty, args[0], low));
      shifted.x = (lanes.code & ~255) | (0xc0 + (lanes.imm >> 8) * 8 + (lanes.code & 3));
      shifted.y = Shape.InRegister;
      return shifted;
    }
    const ty = (lanes.shape & Shape.Compares) !== 0 ? typeOfBits(from, lane) : d.ty;
    const [a, b] = (lanes.shape & Note.Swaps) !== 0 ? [args[1], args[0]] : [args[0], args[Math.min(vectors - 1, 1)]];
    const it = this.add(
      vectors === 1 ? fn.make1(Op.Lanes, ty, a) : vectors === 2 ? fn.make2(Op.Lanes, ty, a, b) : fn.make3(Op.Lanes, ty, a, b, args[2]),
    );
    it.x = lanes.code;
    it.y = lanes.shape & 0xffff;
    it.imm = i64(lanes.imm);
    if (vectors < args.length)
      it.imm |= (it.y & Shape.Shift) !== 0 && (args[vectors].imm & 0xffffff00n) !== 0n ? 255n : args[vectors].imm & 255n;
    if ((lanes.shape & Shape.Overlaps) !== 0) return this.add(fn.make2(Op.Xor, Ty.I32, it, fn.int(1)));
    if ((lanes.shape & Note.Spreads) === 0) return ty === d.ty ? it : this.add(fn.make1(ty === Ty.I32 ? Op.Zext : Op.Trunc, d.ty, it));
    const spread = this.add(fn.make1(Op.Lanes, d.ty, it));
    spread.x = spreading(lane);
    spread.y = Shape.Masked | Shape.Zeroes | (lane << SHIFT_OF_LANE);
    return spread;
  }

  private patterns: Patterns | null = null;

  private instruction(d: C.Node): Ins {
    const fn = this.fn;
    const extra = this.f.extra;
    const words = this.world.link.patterns.words;
    const args: Gc<Ins[]> = [];
    for (let k = 0; k < d.c; k++) args.push(this.lower(extra[d.b + k]));
    const op = this.world.opOfPattern[d.a];
    if (op === Op.StackPointer) return this.add(fn.make(op, Ty.I64));
    if (op === Op.F2I) return this.add(fn.make1(op, d.ty, this.add(fn.make1(Op.Bitcast, this.world.firstOfPattern[d.a], args[0]))));
    if (op !== Op.Insn) return this.add(fn.make1(op, d.ty, args[0]));
    const found = args.length === 0 ? null : this.inLanes(d, args);
    if (found !== null) return found;
    const [effects, results] = [words[d.a + 2], words[d.a + 3] & 0xffff];
    const meaning = effects & C.MEANING;
    const isKnown = (effects & (C.P_READS | C.P_WRITES | C.P_STAYS)) !== 0 || (meaning !== 0 && meaning !== C.MEANS_EXTRACT);
    if (this.world.isArm64 && !isKnown && args.some(v => v.ty === Ty.V128)) {
      const it = instructionOf(this.world, (this.patterns ??= new Patterns(this.world.link)), d.a, d.ty, args);
      if (it !== null) return this.add(named(fn, it, d.ty, args[0]));
    }
    const reads = (effects & C.P_READS) !== 0 ? Fl.Reads : 0;
    const i = this.effect(op, d.ty, reads | ((effects & C.P_WRITES) !== 0 ? Fl.Writes : 0) | ((effects & C.P_STAYS) !== 0 ? Fl.Stays : 0));
    i.x = this.world.samePattern[d.a];
    i.list = args;
    if (results < 2) return i;
    const types: Gc<Ty[]> = [d.ty];
    for (let k = 1; k < results; k++) types.push(fn.variables[extra[d.b + d.c + k - 1]]);
    i.ty = Ty.Void;
    i.fl |= Fl.Direct;
    i.y = fn.sites.push(new Site(0, 0, -1, [], types)) - 1;
    const values = types.map((ty, k) => this.result(i, k, ty));
    for (let k = 1; k < results; k++) this.write(extra[d.b + d.c + k - 1], values[k]);
    return values[0];
  }

  /** The number that is added last to an address, as far as an access can take it. */
  private offset(n: u32): i64 {
    const [nodes, d] = [this.f.nodes, this.f.nodes[n]];
    if (d.op === C.LADDR) return i64(d.b | 0);
    return d.op === C.ADD && nodes[d.b].op === C.CONST && fits32(immOf(nodes[d.b])) ? immOf(nodes[d.b]) : 0n;
  }

  private base(n: u32): Ins {
    const d = this.f.nodes[n];
    return d.op === C.LADDR ? this.slot(d.a) : this.lower(this.offset(n) === 0n ? n : d.a);
  }

  private lower(n: u32): Ins {
    stackGuard();
    const fn = this.fn;
    const d = this.f.nodes[n];
    if (d.ty === Ty.F80) throw new Refused("long double");
    switch (d.op) {
      case C.NOP:
        return this.nothing;
      case C.CONST:
        return fn.const(d.ty, immOf(d));
      case C.FCONST:
        return fn.float(Op.FConst, d.ty, 0, d.ty === Ty.F32 ? i64(bitsOf32(Math.fround(rawOf(wrapU64(immOf(d)))))) : immOf(d));
      case C.VAR:
        return this.read(d.a);
      case C.LADDR:
        return this.plus(this.slot(d.a), i64(d.b | 0));
      case C.GADDR: {
        if (this.world.stands[d.a] >> 8 === Stands.ForHole >> 8) {
          const hole = this.add(fn.make(Op.Hole, Ty.I64));
          hole.x = this.world.stands[d.a] & 255;
          return this.plus(hole, immOf(d));
        }
        if (d.x !== C.THROUGH_WORD && isBeside(d.a, immOf(d), immOf(d))) return fn.float(Op.Global, Ty.I64, d.a, immOf(d));
        if (d.x !== C.THROUGH_WORD)
          return this.add(fn.make2(Op.Add, Ty.I64, fn.float(Op.Global, Ty.I64, d.a, 0n), fn.const(Ty.I64, immOf(d))));
        const i = this.add(fn.make(Op.Imported, Ty.I64));
        i.x = d.a;
        return this.plus(i, immOf(d));
      }
      case C.LOAD:
        return this.load(d.x, this.base(d.a), this.offset(d.a), (d.fl & C.F_VOL) !== 0, d.c);
      case C.STORE: {
        const address = this.base(d.a);
        const value = this.lower(d.b);
        this.store(d.x, address, this.offset(d.a), value, (d.fl & C.F_VOL) !== 0, d.c);
        return value;
      }
      case C.SETVAR: {
        const value = this.lower(d.b);
        this.write(d.a, value);
        return value;
      }
      case C.POSTSET: {
        const old = this.read(d.a);
        this.write(d.a, this.lower(d.b));
        return old;
      }
      case C.SELECT: {
        const test = this.test(d.a);
        const yes = this.lower(d.b);
        const no = this.lower(d.c);
        return !test.isConst ? this.add(fn.make3(Op.Select, d.ty, test, yes, no)) : test.imm !== 0n ? yes : no;
      }
      case C.IR_COMMA:
        this.lower(d.a);
        return this.lower(d.b);
      case C.CALL:
        return this.call(d);
      case C.COPY:
      case C.ZERO: {
        const to = this.lower(d.a);
        const i = this.add(d.op === C.COPY ? fn.make2(Op.Copy, Ty.Void, to, this.lower(d.b)) : fn.make1(Op.Fill, Ty.Void, to));
        i.imm = i64(d.c);
        i.x = d.op === C.COPY ? 0 : d.b;
        i.fl = d.op === C.COPY ? Fl.Reads | Fl.Writes : Fl.Writes;
        return this.nothing;
      }
      case C.ALLOCA:
      case C.SPRESTORE:
      case C.PREFETCH: {
        const i = this.add(
          fn.make1(d.op === C.ALLOCA ? Op.Alloca : d.op === C.PREFETCH ? Op.Prefetch : Op.SpRestore, d.ty, this.lower(d.a)),
        );
        i.fl = d.op === C.PREFETCH ? Fl.Stays : Fl.Reads | Fl.Writes;
        i.x = d.op === C.PREFETCH ? d.x : 0;
        return i;
      }
      case C.SPSAVE:
        this.fn.flags = (this.fn.flags | C.FN_FRAME) >>> 0;
        return this.effect(Op.SpSave, Ty.I64, Fl.Reads | Fl.Writes);
      case C.FRAMEADDR:
        return this.add(fn.make(Op.FrameAddr, Ty.I64));
      case C.ATOMIC:
      case C.CMPXCHG: {
        const address = this.lower(d.a);
        const value = this.lower(d.b);
        const i = this.add(
          d.op === C.ATOMIC ? fn.make2(Op.Atomic, d.ty, address, value) : fn.make3(Op.CmpXchg, d.ty, address, value, this.lower(d.c)),
        );
        i.x = d.x;
        i.y = d.op === C.CMPXCHG || d.c === C.NOP ? Op.Nop : d.c - C.ADD + Op.Add;
        i.fl = Fl.Reads | Fl.Writes | Fl.Volatile;
        return i;
      }
      case C.FENCE:
        this.effect(Op.Fence, Ty.Void, Fl.Reads | Fl.Writes).x = d.x;
        return this.nothing;
      case C.TRAP:
        return this.stop(d.x === 0 ? Op.Trap : Op.Unreachable);
      case C.INSN:
        return this.instruction(d);
      case C.CMP:
      case C.IR_OPAQUE: {
        const a = this.lower(d.a);
        const b = this.lower(d.b);
        if (d.op === C.CMP && a.isConst && b.isConst) return fn.int(compared(d.x, knownOf(a, this.at), knownOf(b, this.at)));
        const i = this.add(fn.make2(d.op === C.CMP ? Op.Cmp : Op.Overflows, Ty.I32, a, b));
        i.x = d.op === C.CMP ? d.x : d.x - C.ADD + Op.Add;
        if (d.op === C.CMP && i.x >= Cc.B && i.x <= Cc.A && !a.isConst && !b.isConst) i.fl = Fl.OfTwo;
        return i;
      }
    }
    if (d.op < C.ADD || d.op > C.BITCAST) throw new Refused(`operation ${d.op}`);
    const op = (d.op - C.ADD + Op.Add) as Op;
    const a = this.lower(d.a);
    if (a.isConst && op >= Op.Sext && op <= Op.Trunc) return fn.const(d.ty, op === Op.Zext ? a.imm & 0xffffffffn : a.imm);
    if (op > Op.UMulHi) {
      const i = this.add(fn.make1(op, valueOf(d.ty), a));
      i.x = op === Op.Ext || op === Op.Bswap ? d.x : op === Op.F2I ? d.x & C.FOR_32_BITS : 0;
      if (op === Op.F2I) i.fl = Fl.Fits;
      return i;
    }
    const b = this.lower(d.b);
    if (a.isConst && b.isConst && (op < Op.Div || (op > Op.UMod && op < Op.MulHi))) return fn.const(d.ty, computed(op, d.ty, a.imm, b.imm));
    const i = this.add(fn.make2(op, d.ty, a, b));
    i.fl = d.x === C.EXACT ? Fl.Fits : op === Op.Add && d.x !== C.POINTS && !b.isConst ? Fl.Counts : 0;
    return i;
  }

  private test(n: u32): Ins {
    const v = this.lower(n);
    return v.op === Op.Cmp || v.isConst ? v : this.add(this.fn.compare(Cc.Ne, v, this.fn.const(v.ty, 0n)));
  }

  private jump(label: u32, behind: C.Stmt): void {
    if (behind.op === C.S_LABEL && behind.a === label && this.isUnused(label)) return;
    if (this.isUnused(label)) this.forks.push(label, this.stretch, this.formerValues.length);
    jumpAt(this.fn, this.at, this.labelled(label));
    this.isDead = true;
  }

  private count(counter: i32, by: Ins): void {
    const [fn, at] = [this.fn, this.fn.const(Ty.I64, COUNTERS + i64(counter) * 8n)];
    this.add(fn.store(Ty.I64, at, 0n, this.add(fn.make2(Op.Add, Ty.I64, this.add(fn.load(Ty.I64, at, 0n, 0)), by)), 0));
  }

  /** What has happened at all is not rare, or what follows a long loop would be. */
  private share(counter: i32, all: number): number {
    // Threads lose some of what they count.
    const some = Math.min(this.world.counts![counter], all);
    if (all < ENOUGH_FOR_NEVER) return (some + 0.5) / (all + 1);
    return some === 0 ? RARELY : some >= all ? 1 - RARELY : Math.min(Math.max(some / all, 4 * RARELY), 1 - 4 * RARELY);
  }

  private branch(s: C.Stmt, behind: C.Stmt): void {
    const [test, label] = [this.test(s.a), this.real(s.b)];
    if (this.isDead) return;
    const told = s.x < C.NEVER ? 2 - s.x : (s.x - C.NEVER) / C.STEPS_OF_CHANCE;
    // What goes against all that has been said of it is left to `warmWayOn`.
    const isTaken = (test.imm !== 0n) === (s.op === C.S_BRT);
    const isSurprise = s.x !== 0 && this.counter < 0 && told === (isTaken ? 0 : 1);
    if (test.isConst && !isSurprise) return isTaken ? this.jump(label, behind) : undefined;
    if (this.isUnused(label)) this.forks.push(label, this.stretch, this.formerValues.length);
    const [from, taken] = [this.at, this.labelled(label)];
    this.isDead = behind.op === C.S_JMP || (behind.op === C.S_LABEL && !this.isUnused(behind.a));
    if (behind.op === C.S_JMP && this.isUnused(this.real(behind.b)))
      this.forks.push(this.real(behind.b), this.stretch, this.formerValues.length);
    const next = !this.isDead ? this.fn.newBlock() : this.labelled(behind.op === C.S_JMP ? behind.b : behind.a);
    if (next === taken) return jumpAt(this.fn, from, next);
    if (this.counter >= 0 && this.world.counts === null) {
      this.count(this.counter, this.fn.const(Ty.I64, 1n));
      this.count(this.counter + 1, this.add(this.fn.make1(Op.Zext, Ty.I64, test)));
    }
    this.add(this.fn.make1(Op.Branch, Ty.Void, test));
    link(from, s.op === C.S_BRT ? taken : next);
    link(from, s.op === C.S_BRT ? next : taken);
    from.isChanceTold = s.x !== 0;
    if (s.x !== 0) from.chance = Math.min(Math.max(s.op === C.S_BRT ? told : 1 - told, RARELY), 1 - RARELY);
    const reached = this.fn.entered > 0 ? this.world.counts![this.counter] : 0;
    if (reached >= (s.x === 0 ? 1 : ENOUGH)) {
      from.chance = this.share(this.counter + 1, reached);
      from.isChanceTold = true;
    }
    this.at = next;
  }

  private choose(s: C.Stmt): void {
    const extra = this.f.extra;
    const subject = this.lower(s.a);
    if (this.isDead) return;
    const ranges: [i64, i64, Block, number][] = [];
    let reached: number = 0.0;
    for (let k = 0; this.fn.entered > 0 && k <= extra[s.b]; k++) reached += this.world.counts![this.counter + k];
    const from = this.at;
    const wayTo = (label: u32, k: int): Block => {
      if (this.counter < 0 || this.world.counts !== null) return this.labelled(label);
      const way = (this.at = this.fn.newBlock());
      this.count(this.counter + k, this.fn.const(Ty.I64, 1n));
      jumpAt(this.fn, way, this.labelled(label));
      this.at = from;
      return way;
    };
    const most: i64 = subject.ty === Ty.I32 ? 0x7fffffffn : 0x7fffffffffffffffn;
    for (let at = s.b + 1, k = 1; at < s.b + 1 + extra[s.b] * 5; at += 5, k++) {
      const low = narrowed(subject.ty, wrapI64((i64(extra[at + 1]) << 32n) | i64(extra[at])));
      const high = narrowed(subject.ty, wrapI64((i64(extra[at + 3]) << 32n) | i64(extra[at + 2])));
      const [to, chance] = [wayTo(extra[at + 4], k), reached < ENOUGH ? 0 : this.world.counts![this.counter + k] / reached];
      if (low > high) ranges.push([low, most, to, 0]);
      ranges.push([low > high ? -most - 1n : low, high, to, chance]);
    }
    ranges.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const cases = new Cases(wayTo(s.c, 0));
    const epoch = ++this.fn.epoch;
    for (const [low, high, to, chance] of ranges) {
      if (reached >= ENOUGH) cases.chances.push(chance);
      cases.low.push(low);
      cases.high.push(high);
      cases.to.push(to);
    }
    for (const to of [...cases.to, cases.otherwise]) {
      if (to.mark !== epoch) link(this.at, to);
      to.mark = epoch;
    }
    this.add(this.fn.make1(Op.Switch, Ty.Void, subject)).y = this.fn.switches.push(cases) - 1;
    this.isDead = true;
  }

  /** Of the label in the list of those in tables, ahead of the switch that all share. */
  private number: Ins | null = null;

  private entryOfTable(s: C.Stmt): Ins {
    const [fn, address] = [this.fn, this.f.nodes[this.f.nodes[s.a].a]];
    const table = address.op === C.ADD ? this.f.nodes[address.a] : address;
    const far = this.plus(address.op === C.ADD ? this.lower(address.b) : fn.const(Ty.I64, 0n), immOf(table));
    const isScaled = (far.op === Op.Shl && far.b.is(3n)) || (far.op === Op.Mul && far.b.is(8n));
    return this.plus(isScaled ? far.a : this.add(fn.make2(Op.Shr, Ty.I64, far, fn.int(3))), i64(s.c));
  }

  private goByTable(s: C.Stmt): void {
    const number = s.c === 0xffffffff ? this.lower(s.a) : this.entryOfTable(s);
    if (this.isDead) return;
    const phi = (this.number ??= this.switchOver(s.b));
    phi.args.push(number);
    jumpAt(this.fn, this.at, phi.block);
    this.isDead = true;
  }

  private switchOver(list: u32): Ins {
    const [fn, extra] = [this.fn, this.f.extra];
    const [b, cases] = [fn.newBlock(), new Cases(fn.newBlock())];
    const phi = fn.phi(b, Ty.I64);
    cases.otherwise.append(fn.make(Op.Unreachable, Ty.Void));
    for (let k = 0; k < extra[list]; k++) if (extra[list + 1 + k] !== 0) cases.add(i64(k), i64(k), this.labelled(extra[list + 1 + k]));
    for (const to of new Set([...cases.to, cases.otherwise])) link(b, to);
    b.append(fn.make1(Op.Switch, Ty.Void, phi)).y = fn.switches.push(cases) - 1;
    return phi;
  }

  private leave(s: C.Stmt): void {
    const values: Gc<Ins[]> = [];
    for (const n of s.op === C.S_RET2 ? [s.a, s.b] : [s.a]) {
      const isPair = s.op === C.S_RET2 && this.f.nodes[n].op === C.IR_OPAQUE && this.f.nodes[n].x === 0;
      for (const part of isPair ? [this.f.nodes[n].a, this.f.nodes[n].b] : [n]) {
        const value = this.lower(part);
        if (value.ty !== Ty.Void) values.push(value);
      }
    }
    this.effect(Op.Ret, Ty.Void, Fl.Reads).list = values;
    this.isDead = true;
  }

  run(): void {
    this.receive();
    const start = this.fn.newBlock();
    jumpAt(this.fn, this.at, start);
    this.at = start;
    const [all, count] = [this.f.stmts, this.f.header.stmt1];
    const first = this.world.firstCounter[this.fn.symbol];
    if (first >= 0 && this.world.counts === null) this.count(first, this.fn.const(Ty.I64, 1n));
    else if (first >= 0) this.fn.entered = this.world.counts![first];
    if (this.world.isAllShort) this.fn.entered = 0;
    let counter = first + 1;
    for (let k = 0; k < count; k++) this.noteTargets(all[k]);
    for (const label of this.f.labels) this.state[this.real(label)] = 2;
    for (let k = 0; k < count; k++) {
      const s = all[k];
      const behind = all[Math.min(k + 1, count - 1)];
      if (first >= 0) this.counter = (counter += countersOf(this.f, s)) - countersOf(this.f, s);
      if (s.op === C.S_LABEL && !this.isUnused(s.a)) {
        const b = this.labelled(s.a);
        if (!this.isDead) jumpAt(this.fn, this.at, b);
        this.at = b;
        this.goOnFrom(s.a);
        this.isDead = false;
      } else if (this.isDead) continue;
      else if (s.op === C.S_IJMP) this.goByTable(s);
      else if (s.op === C.S_EVAL) this.lower(s.a);
      else if (s.op === C.S_JMP) this.jump(this.real(s.b), behind);
      else if (s.op === C.S_BRT || s.op === C.S_BRF) this.branch(s, behind);
      else if (s.op === C.S_SWITCH) this.choose(s);
      else if (s.op === C.S_RET || s.op === C.S_RET2) this.leave(s);
    }
    if (!this.isDead) this.add(this.fn.make(Op.Unreachable, Ty.Void));
    for (let k = 1; k < this.set.length; k++)
      if (this.isRead[this.set[k]] === 1 && this.setIn[k].id >= 0)
        insertBefore(this.setIn[k].end, this.fn.make1(Op.Set, Ty.Void, this.setTo[k])).x = this.set[k];
  }

  private noteTargets(s: C.Stmt): void {
    const note = (label: u32): void => void (this.state[this.real(label)] !== 0 && (this.state[this.real(label)] = 2));
    if (s.op === C.S_LABEL) this.state[s.a] = 1;
    if (s.op === C.S_JMP || s.op === C.S_BRT || s.op === C.S_BRF) note(s.b);
    if (s.op !== C.S_SWITCH) return;
    note(s.c);
    for (let at = s.b + 1; at < s.b + 1 + this.f.extra[s.b] * 5; at += 5) note(this.f.extra[at + 4]);
  }
}

export function build(world: World, f: C.TierFunction): Fn {
  const fn = new Fn(f.header.func, f.header.flags, world.featuresIn(f.features));
  new Builder(world, f, fn).run();
  return fn;
}
