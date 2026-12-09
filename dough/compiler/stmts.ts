"use dough";
import { Lack, mayMiss } from "./exprs.ts";
import { Ends, leadToIndexes, lookedInto } from "./ends.ts";
import { IS_ASKED } from "./asking.ts";
import { GOES_BEYOND, IS_FIRST, IS_PARSED, IS_PROMISED, IS_WEIGHED, LOOKS_INSIDE, MAY_STRAY, isJson } from "./strays.ts";
import { hasGates } from "./demand.ts";
import { latin1 } from "dough";
import { F, K, Node, T } from "./ast.ts";
import { HAS_CALLS } from "./borders.ts";
import { destine } from "./dropped.ts";
import { Failure, IF_OPEN } from "./program.ts";
import { Stage, keyOf } from "./surmise.ts";
import { Env, How, Join, Narrow, Restart, Target, Val, Want } from "./builder.ts";
import { Asker, cutOf } from "./calls.ts";
import { B, BK, Binding, Block, CK, Cleanup, Ins, Op, PK, Place, Proj, SK, Scope, VK, Var, siteOf } from "./ir.ts";
import { FreeNames, declaredNames } from "./names.ts";
import { IS_TOLD, IS_PICKY, MAY_MISS } from "./marks.ts";
import { copyOf, countOf, named, pathOf } from "./sugar.ts";
import { TK, Type } from "./types.ts";
import { Metas } from "./metas.ts";

class Exit {
  constructor(
    readonly label: string,
    readonly out: Target,
    readonly again: Target | null,
    readonly isLabelOnly: boolean,
    /** The scopes inside these are left. */
    readonly outScope: Scope,
    readonly againScope: Scope,
  ) {}
}

class Loop {
  readonly assumed = new Map<string, Narrow>();
  constructor(
    readonly node: Node,
    readonly head: Target,
    readonly after: Target,
  ) {}
}

function isSamePath(a: Node, b: Node): boolean {
  if (a.kind !== b.kind || a.str !== b.str) return false;
  return a.kind === K.Ident || a.kind === K.This || (a.kind === K.Dot && isSamePath(a.a!, b.a!));
}

/** `const old = x.y; x.y = ...` */
function takes(first: Node, second: Node): boolean {
  if (first.kind !== K.Var || first.list.length !== 1 || second.kind !== K.Expr) return false;
  const from = first.list[0].b;
  const e = second.a!;
  return from !== null && e.kind === K.Assign && e.op === T.Assign && isSamePath(from, e.a!);
}

function mostHopedFor(loop: Node): number {
  return leadToIndexes(loop).has("*") ? 2 ** 23 : 2 ** 31;
}

export abstract class Stmts extends Metas {
  readonly exits: Exit[] = [];
  /** Of the function that is being lowered. */
  names = new FreeNames();
  returns = new Join();
  bodyScope: Scope | null = null;
  promise: Var | null = null;
  hasFinally = false;
  private label = "";

  abstract leave(val: Val | null, pos: i32): void;
  abstract declareGlobal(d: Node): boolean;
  abstract setsGlobal(name: Node, val: Val): boolean;

  // ── scopes ──

  open(): Scope {
    this.scope = new Scope(this.scope);
    return this.scope;
  }

  private runCleanup(c: Cleanup, s: Scope, pos: i32): void {
    if (c.kind === CK.Drop) {
      this.emit(Op.Drop, pos).a = c.v;
      return;
    }
    this.handler = c.handler;
    if (c.kind === CK.Finally) {
      const exits = this.exits.splice(c.exits);
      this.scope = s.parent!;
      this.statement(c.node!);
      for (const e of exits) this.exits.push(e);
      return;
    }
    this.scope = new Scope(s);
    const val = this.at(this.varPlace(c.v!), pos);
    if (c.kind === CK.Close && this.shapeOf(val.type).cls?.field("return")?.optional === true) return void this.callLib("$$left", [val], pos);
    if (c.kind === CK.Close) {
      const name = ["$leave", "return"].find(each => this.hasMember(val.type, each)) ?? "$close", result = this.callMethod(val, name, [], pos);
      if (name === "return" && this.servesUsual && result.type.kind === TK.Any) this.callLib("$mustBeResult", [result], pos);
      return;
    }
    const some = this.target();
    const none = this.target();
    val.key = "dispose";
    this.branchOnType(val, this.ts.union2(this.ts.nul, this.ts.undef), none, some);
    if (this.start(some)) {
      val.type = this.ts.nonNullish(val.type);
      this.callMethod(val, "@@dispose", [], pos);
      for (const ins of this.cur.ins) ins.init ||= ins.op === Op.MoveOut || ins.op === Op.Call;
      this.jump(none, pos);
    }
    this.start(none);
  }

  /** Runs what has to run on the way out to `to`. */
  unwind(to: Scope | null, pos: i32): void {
    const scope = this.scope;
    const handler = this.handler;
    for (let s: Scope | null = scope; s !== to && s !== null; s = s.parent) {
      for (let i = s.cleanups.length - 1; i >= 0 && !this.dead; i--) this.runCleanup(s.cleanups[i], s, pos);
    }
    this.scope = scope;
    this.handler = handler;
  }

  /** From here to the end of the scope, an exception runs `c` too. */
  private guard(c: Cleanup): void {
    c.handler = this.handler;
    c.landing = this.newBlock();
    c.exits = this.exits.length;
    this.landings.set(c, this.envAfterThrow(this.names));
    if (this.module.seesMore) this.waysBack.set(c, this.depthNow(this.fn.pos));
    this.handler = c.landing;
    this.scope.cleanups.push(c);
  }

  private readonly landings = new Map<Cleanup, Env>();
  private readonly waysBack = new Map<Cleanup, () => void>();

  envAfterThrow(assigned: FreeNames): Env {
    const env = this.env.clone();
    for (const name of assigned.anyAssigned) {
      const b = this.scope.find(name);
      if (b !== null) env.forget(b.key);
    }
    return env;
  }

  /** `isQuiet`: what is pending does not run if the end is reached. */
  close(pos: i32, isQuiet: boolean = false): void {
    const s = this.scope;
    if (!isQuiet) this.unwind(s.parent, pos);
    const guarded = s.cleanups.filter(c => c.landing !== null);
    if (guarded.length > 0) this.land(guarded, s, pos);
    this.scope = s.parent ?? s;
  }

  private land(guarded: Cleanup[], s: Scope, pos: i32): void {
    const after = this.target(), outside = guarded[0].handler;
    this.jump(after, pos);
    for (const c of guarded.reverse()) {
      this.startHandler(c.landing!, this.landings.get(c)!);
      const e = this.emitTo(Op.Catch, this.ts.any, pos).dst!;
      this.waysBack.get(c)?.();
      const outer = c.handler;
      const env = this.env.clone();
      if (c.kind !== CK.Finally) c.handler = this.newBlock();
      this.runCleanup(c, s, pos);
      const second = c.handler;
      this.handler = c.handler = outer;
      if (!this.dead) this.emit(Op.Throw, pos).a = e;
      this.dead = true;
      if (c.kind === CK.Finally) continue;
      this.startHandler(second!, env);
      const last = this.emitTo(Op.Catch, this.ts.any, pos).dst!;
      const both = c.kind === CK.Close || (this.p.usual !== null && this.p.guest === null && !this.module.isUsual && !this.module.isLib) ? e : this.rvalue(this.callLib("$suppressed", [this.value(last, pos), this.value(e, pos)], pos));
      this.emit(Op.Throw, pos).a = both;
      this.dead = true;
    }
    this.handler = outside;
    this.start(after);
    this.scope = s;
  }

  // ── declarations ──

  bind(kind: BK, name: string, type: Type, decl: Node | null, v: Var | null): Binding {
    const b = new Binding(kind, name, type);
    if (this.module.seen !== null && decl !== null && kind !== BK.Clo) this.module.saw("d", (decl.a ?? decl).pos, 0, type, this.site.env, this.site.self);
    b.decl = decl;
    b.v = v;
    b.owner = this.fn;
    b.scope = this.scope;
    b.key = decl === null ? name : "v" + this.p.idOf(decl);
    b.assigned = this.names.anyAssigned.has(name);
    b.shared = this.names.shared.has(name);
    this.env.forget(b.key);
    this.scope.names.set(name, b);
    return b;
  }

  private boxFor(name: string, type: Type, decl: Node): Binding {
    if (this.ts.holdsView(type)) this.p.blame(type);
    if (this.ts.holdsView(type)) this.failLater("view-escapes", "A function that can outlive '" + name + "' uses it, and it is only a view", decl.pos);
    const cell = this.p.cellOf(type, this.fn.name + "." + name + this.p.idOf(decl));
    return this.bind(BK.Boxed, name, type, decl, this.allocate(cell.cls!, null, decl.pos));
  }

  /** What a closure is handed says nothing of where it is from, unless its type does. */
  private isLooked(t: Type): boolean {
    return this.ts.guesses?.stage === Stage.Look && t.guess === null && (t === this.ts.f64 || (t.kind === TK.Int && t.hi - t.lo > 2 ** 48));
  }

  /** What a loop counts */
  private stepped: Node | null = null;

  private typeOfVariable(decl: Node, declared: Type | null, val: Val, isConst: boolean, isCaptured: boolean): Type {
    const ts = this.ts;
    if (decl === this.stepped && (declared ?? val.type).enm !== null && this.module.isUsual && this.p.guest === null) return this.p.loosened(ts.int, this.module, decl.pos, -3);
    if (this.isErased && !isConst && decl.kind !== K.Decl) return ts.any;
    if ((declared !== null && this.p.mayBeUntrue(val.type, declared, this.module)) || this.p.isDoubtedAt(this.module, decl, "")) return ts.any;
    if (!isConst && declared === null && val.isLoose && val.clo === null && this.isPrimitive(val.type) && this.module.isUsual && this.p.guest === null) return ts.any;
    let type = declared === null ? (isConst ? val.type : ts.widen(val.type)) : ts.upgraded(declared, val.type);
    type = ts.union2(type, this.unseenIn(decl, val) ?? ts.never);
    if (this.fn.learned.secrets.has(decl)) type = ts.secret(type);
    if (declared === null && this.fn.learned.floats.has(decl)) {
      type = ts.union2(
        ts.filter(type, m => m.kind !== TK.Int && m.kind !== TK.F32),
        ts.f64,
      );
    }
    if (declared === null && (!isConst || (isCaptured && this.isLooked(type)) || (type.kind === TK.F64 && ts.guesses?.named.has(keyOf(this.module.path, decl.pos, 0)) === true))) type = this.loosened(type, decl.pos, -3);
    if (declared === null && isConst && this.module.isOrdinary) type = this.p.placed(type);
    if (this.fn.learned.moved.has(decl) || this.fn.learned.boxed.has(decl)) return val.place !== null ? ts.owned(type) : type;
    const isView = val.type.lasts || (val.place !== null ? !ts.isCopy(val.type) : val.type.isView());
    return isView || this.fn.learned.viewed.has(decl) ? ts.borrowed(type) : type;
  }

  protected isCaptured(name: string): boolean {
    return this.names.captured.has(name);
  }

  private unseenIn(decl: Node, val: Val): Type | null {
    const later = this.fn.learned.unseen.get(decl) ?? null;
    return later === null || val.unseen === null ? (later ?? val.unseen) : this.ts.union2(later, val.unseen);
  }

  /** Each one that is found out makes the function begin again. */
  protected boxAhead(name: string, decl: Node): void {
    if (this.fn.learned.boxed.size > 8 && this.isErased && this.p.guest === null && this.names.captured.has(name) && this.names.anyAssigned.has(name)) this.fn.learned.boxed.add(decl);
  }

  /** Declares `name` with the value `val`. */
  define(name: string, decl: Node, written: Type | null, given: Val, isConst: boolean): Binding {
    if (!isConst) this.boxAhead(name, decl);
    const declared = isConst && written !== null && given.told === written && this.areLiterals(written) && this.isUntrue(given.type, written) && this.p.guest === null ? null : written;
    const isPart = !this.module.isLib && given.type === this.partType(), isLeft = isPart && isConst && this.names.looked.has(name) && !this.names.captured.has(name) && !this.fn.learned.boxed.has(decl);
    let val = isPart && !isLeft ? this.callMethod(given, "text", [], decl.pos) : this.asBig(given);
    if (val.clo !== null) {
      if (isConst && !this.shared().heapClosures.has(decl)) {
        const b = this.bind(BK.Clo, name, declared ?? val.ctx ?? val.type, decl, null);
        b.clo = val.clo;
        return b;
      }
      if (this.shared().names.of(val.clo.proto.node).used.includes(name)) {
        const b = this.boxFor(name, declared ?? this.signatureOf(val), decl);
        this.store(this.placeOf(b), this.coerce(val, b.type), true, decl.pos);
        return b;
      }
      val = this.value(this.closureValue(val, declared), val.pos);
    }
    if (val.type.kind === TK.Static) return this.bind(BK.Static, name, val.type, decl, val.v);
    if (declared === null && val.type.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.isErased && !this.p.mixesOpen && !this.ts.guesses!.isTimid && !decl.has(IS_WEIGHED | IS_ASKED) && decl.b?.has(IS_ASKED) !== true && (decl.kind === K.Decl || decl.kind === K.Ident)) this.p.hints?.askIfNumber(this.module, decl.kind === K.Decl ? decl.a! : decl);
    if (val.bigLiteral) val = this.value(this.coerce(val, declared ?? this.ts.u64), val.pos);
    const type = this.typeOfVariable(decl, declared, val, isConst, this.names.captured.has(name));
    const v = this.coerce(val, type);
    let b: Binding;
    if (this.fn.learned.boxed.has(decl)) {
      b = this.boxFor(name, type, decl);
      this.store(this.placeOf(b), v, true, decl.pos);
    } else if (v.kind === VK.Temp && v.name === "" && (v === val.v || this.ts.isCopy(type))) {
      v.name = name;
      v.pos = decl.pos;
      b = this.bind(BK.Var, name, type, decl, v);
    } else if (this.ts.isCopy(type) && !this.names.anyAssigned.has(name) && (val.binding === null || !val.binding.assigned)) {
      b = this.bind(BK.Var, name, type, decl, v);
    } else {
      b = this.local(name, type, decl);
      if (!type.isUnit()) this.mov(b.v!, v, decl.pos);
    }
    b.isConst = isConst;
    if (isConst) b.assigned = b.shared = false;
    b.grows = isLeft;
    b.isLoose = given.isLoose && declared === null;
    b.told = declared === null ? given.told : null;
    b.unseen = this.unseenIn(decl, given);
    b.isNaN = given.isNaN || this.fn.learned.reckoned.has(decl);
    b.isSure = given.isSure || this.fn.learned.sure.has(decl);
    b.isRemote = !b.isSure && (given.isRemote || given.unseen === null);
    b.isClaimed = given.isClaimed;
    b.fromPlace = val.place !== null;
    b.inferredSingle = declared === null && !isConst && type.has(TK.F32) && this.module.isUsual;
    b.inferredInt = declared === null && !isConst && type.has(TK.Int) && !this.p.isSettled(this.module, decl.pos, -3);
    const now = this.afterAssigning(type, val.type);
    if (now !== type && !b.shared && !(b.kind === BK.Boxed && b.assigned)) this.env.map.set(b.key, new Narrow(now, -1));
    return b;
  }

  local(name: string, type: Type, decl: Node): Binding {
    const v = this.variable(VK.Local, type, name);
    v.pos = decl.pos;
    if (!this.ts.isCopy(type)) this.scope.cleanups.push(new Cleanup(CK.Drop, v));
    return this.bind(BK.Var, name, type, decl, v);
  }

  private evolving(d: Node): void {
    const ts = this.ts, found = this.fn.learned.evolved.get(d) ?? ts.never;
    this.fn.learned.unseen.set(d, ts.union2(this.fn.learned.unseen.get(d) ?? ts.never, ts.undef));
    const b = this.define(d.a!.str, d, this.fn.learned.floats.has(d) ? ts.union2(ts.filter(found, m => m.kind !== TK.Int), ts.f64) : found, this.nothing(d.pos), false);
    b.evolves = true;
    b.inferredInt = b.type.has(TK.Int) && !this.p.isSettled(this.module, d.pos, -3);
  }

  private withoutValue(d: Node, written: Type | null): void {
    this.boxAhead(d.a!.str, d);
    if (written === null && this.p.isMixed && this.module.isUsual && !this.isErased && this.p.hints?.canTell(this.module, d) !== true) return this.evolving(d);
    const declared = written ?? (this.module.isUsual && this.p.guest === null && this.p.hints?.canTell(this.module, d) !== true ? this.ts.any : null);
    if (declared === null) this.fail("type", "This variable needs a type", d.pos);
    const isLate = (d.has(IS_PROMISED) || this.fn.learned.boxed.has(d)) && this.module.isUsual && this.p.guest === null && !declared.has(TK.Undef);
    if (isLate) this.fn.learned.unseen.set(d, this.ts.union2(this.fn.learned.unseen.get(d) ?? this.ts.never, this.ts.undef));
    if (!isLate && declared.isNumber() && this.fn.learned.unseen.get(d) === this.ts.undef && this.staysInside(d.a!.str, declared)) {
      const b = this.local(d.a!.str, this.ts.union2(declared, this.ts.undef), d);
      b.unseen = this.ts.undef;
      b.isNaN = this.fn.learned.reckoned.has(d);
      b.isRemote = true;
    } else if (declared.has(TK.Undef) || declared.kind === TK.Any || this.fn.learned.unseen.get(d)?.has(TK.Undef) === true) {
      this.define(d.a!.str, d, declared, this.nothing(d.pos), false);
    } else if (this.fn.learned.boxed.has(d)) {
      this.fail("tdz", "A function that can outlive this variable uses it, so it needs a value here", d.pos);
    } else {
      const type = this.fn.learned.secrets.has(d) ? this.ts.secret(declared) : declared;
      this.local(d.a!.str, this.fn.learned.viewed.has(d) ? this.ts.borrowed(type) : type, d);
    }
  }

  definePattern(pattern: Node, val: Val, isConst: boolean): void {
    if (pattern.kind === K.Ident) this.define(pattern.str, pattern, null, val, isConst);
    else this.destructure(pattern, val, (target, part) => void this.define(target.str, target, null, this.module.expected.has(target) ? this.partAsTold(target, part) : part, isConst));
  }

  private ifQueried(target: Node, part: Val, told: Type): Val {
    return part.type.kind === TK.Any && [TK.F64, TK.Str, TK.Bool, TK.Class].includes(told.kind) && this.p.passing.queried.has(target.str) ? this.numberOrNothing(part, told) : part;
  }

  private numberAsTold(target: Node, part: Val, told: Type): Val {
    const queried = this.ifQueried(target, part, told);
    return queried !== part ? queried : this.asTold(part, told, Want.Borrow);
  }

  private partAsTold(target: Node, part: Val): Val {
    const told = this.p.resolve(this.module.expected.get(target)!, this.site), isPrepared = target.has(MAY_MISS) && this.p.guest === null;
    const queried = this.ifQueried(target, part, told);
    if (queried !== part) return queried;
    if (part.unseen === null && !isPrepared) return this.asTold(part, told, Want.Borrow);
    const val = this.asTold(part, this.ts.union([told, part.unseen ?? this.ts.never, isPrepared ? this.ts.undef : this.ts.never]), Want.Borrow);
    val.isRemote = part.isRemote;
    val.isSure = part.isSure;
    return this.lax(val, part.unseen);
  }

  /** `[a, b] = [x, y]` needs no array. */
  private isPairedOff(names: Node, values: Node): boolean {
    if (names.kind !== K.ArrayPat || values.kind !== K.Array || names.list.length !== values.list.length) return false;
    return names.list.every(e => e.kind === K.Ident) && values.list.every(e => e.kind !== K.Spread && e.kind !== K.Omitted);
  }

  private neededOf(d: Node, declared: Type | null): Type | null {
    if (declared === null || !d.has(IS_ASKED) || this.names.anyAssigned.has(d.a!.str) || !this.canStayOpen(declared) || this.waitsForType(d.b!) || this.typeOf(d.b!).kind !== TK.Any) return declared;
    return (this.ts.guesses!.isBold = true), null;
  }

  private declarations(n: Node): void {
    const isConst = n.op !== T.Let && n.op !== T.Var;
    for (const d of n.list) {
      if (this.declareGlobal(d)) continue;
      const declared = this.neededOf(d, this.p.declaredBy(d, this.site));
      const start = !this.needed.includes(d) ? null : d.b!.kind === K.As && d.b!.has(IS_TOLD) ? d.b!.a : d.b;
      if (start !== null && (this.mayBeNaN(start) || (start.kind === K.Index && this.ts.nonNullish(this.typeOf(start)).isNumber())) && this.mayBeLeftOut(n.list.slice(n.list.indexOf(d)))) {
        this.define(d.a!.str, d, declared, this.laxly(start, declared, Want.Auto, Lack.Number, this.skip), false);
        continue;
      }
      if (d.b === null) {
        this.withoutValue(d, declared);
        continue;
      }
      if (declared === null && this.isPairedOff(d.a!, d.b) && !(this.fn.isEntry && this.scope === this.bodyScope)) {
        const parts = d.b.list.map((e, i) => this.seize(this.laxly(e, null, Want.Own, isConst && d.a!.list[i].has(IS_WEIGHED) && !this.names.captured.has(d.a!.list[i].str) ? Lack.Look : Lack.Anything)));
        for (let i = 0; i < parts.length && !this.dead; i++) this.definePattern(d.a!.list[i], isConst ? parts[i] : this.asDeclared(d.b!.list[i], parts[i]), isConst);
        continue;
      }
      if (d === this.lacking) {
        const nothing = this.lax(this.nothing(d.pos), this.ts.undef);
        nothing.isRemote = true;
        this.define(d.a!.str, d, this.lackingType, nothing, false);
        continue;
      }
      if (d === this.split) {
        this.lackingType = this.define(d.a!.str, d, declared, this.laxly(d.b, declared, Want.Auto, Lack.Number, this.splitTo), false).type;
        continue;
      }
      if (n.op === T.Using) this.fn.learned.moved.add(d);
      if (!isConst && d.a!.kind === K.Ident) this.boxAhead(d.a!.str, d);
      const wantsOwn = this.fn.learned.moved.has(d) || this.fn.learned.boxed.has(d);
      if (declared === null && d.a!.kind === K.ArrayPat && d.a!.list.length === 1 && d.a!.list[0].kind === K.Ident && this.isSplit(d.b) && !(this.fn.isEntry && this.scope === this.bodyScope)) {
        const pieces = this.pieces(d.b), last = d.a!.list.map(e => e.kind).lastIndexOf(K.Ident);
        if (pieces.type.kind !== TK.Struct) this.definePattern(d.a!, pieces, isConst);
        for (const e of pieces.type.kind === TK.Struct ? d.a!.list.slice(0, last + 1) : []) {
          const piece = this.callMethod(pieces, "take", [], e.pos);
          if (e.kind === K.Ident) this.define(e.str, e, null, piece, isConst);
        }
        continue;
      }
      const isPart = declared === null && d.a!.kind === K.Ident && cutOf(d.b) !== "" && this.mayBePart(d.b) && !wantsOwn;
      this.lazily = declared === null && (d.a!.kind === K.Ident || (d.a!.kind === K.ObjectPat && d.a!.list.every(part => part.b?.kind === K.AssignPat || part.b?.has(IS_ASKED | MAY_MISS) === true))) ? d.b : null;
      const staysHere = (isConst || (n.op === T.Let && (!this.names.anyAssigned.has(d.a!.str) || (this.staysInside(d.a!.str, declared) && !d.b!.has(MAY_MISS | GOES_BEYOND))))) && !isPart && d.a!.kind === K.Ident && !this.names.captured.has(d.a!.str) && !wantsOwn && declared?.isNumber() !== false && this.module.isUsual && this.p.guest === null, isReckoned = staysHere && this.mayBeNaN(d.b);
      if ((d.has(MAY_STRAY) || this.isWatched()) && !isPart) this.canDoWithout(d.b!, isConst && d.has(IS_WEIGHED) && !this.names.captured.has(d.a!.str) ? Lack.Look : Lack.Anything);
      if (staysHere && (d.b!.kind === K.Index || d.b!.kind === K.Ident || d.b!.kind === K.Cond || this.givesRead(d.b!) || this.mayGetNothing(d.b!))) this.canDoWithout(d.b!, Lack.Look);
      this.onlyCounted = staysHere && (!d.has(MAY_STRAY) || d.b!.kind === K.Cond || d.b!.has(LOOKS_INSIDE)) && !this.isWatched() ? d.b : null;
      if (d.b!.kind === K.Cond) d.b!.flags |= d.flags & MAY_STRAY;
      this.forNaN = this.stored = d.b;
      if (this.takesOrNothing(d)) {
        const whole = this.settle(this.lend(this.expr(d.b!.a!, null, Want.Borrow))), none = this.ts.union2(this.ts.nul, this.ts.undef);
        for (const [i, e] of d.a!.list.entries()) {
          const part = e.kind === K.Omitted ? null : this.orNothing(miss => this.itemOr(this.unlessAstray(whole, miss, none), this.value(this.number(i), e.pos), miss, e.pos), null, e.pos);
          if (part !== null) this.destructurePart(e, e.kind === K.Ident && !e.has(MAY_MISS) ? this.lax(part, this.ts.undef) : part, (target, it) => void (this.setsGlobal(target, it) ? null : this.define(target.str, target, null, it, isConst)), false);
        }
        continue;
      }
      if (declared !== null && d.b!.kind === K.Logical && mayMiss(d.b!) && this.p.isMixed && this.module.isUsual && !declared.has(TK.Undef) && !declared.isNumber()) {
        const roomy = this.ts.union2(declared, this.ts.undef);
        this.define(d.a!.str, d, declared, this.lax(this.asTold(this.expr(d.b!, roomy, Want.Auto), roomy, Want.Auto), this.ts.undef), isConst);
        continue;
      }
      const val = isReckoned ? this.orMissing(d.b!) : isPart ? this.part(d.b!) : this.expr(d.b!, declared, wantsOwn ? Want.Own : this.fn.learned.viewed.has(d) ? Want.Borrow : Want.Auto);
      if (this.dead) return;
      if (d.a!.kind !== K.Ident) {
        this.destructure(d.a!, val, (target, part) => {
          const told = part.type.kind === TK.Any && this.p.guest === null && !target.has(IS_ASKED) ? this.module.expected.get(target) : undefined;
          if (!this.setsGlobal(target, part)) this.define(target.str, target, null, told?.str === "number" ? this.numberAsTold(target, part, this.p.resolve(told!, this.site)) : part, isConst);
        });
        continue;
      }
      if (n === this.taking && val.place !== null && !val.place.isVar() && !this.ts.isCopy(val.type)) this.fn.learned.moved.add(d);
      if (n === this.taking && val.place?.base.kind === VK.Global && !this.ts.isCopy(val.type)) this.fn.learned.moved.add(d);
      const isQueue = isConst && d.b!.kind === K.Array && this.names.shifted.has(d.a!.str) && !this.names.whole.has(d.a!.str) && val.type.kind === TK.Array;
      if (isQueue && this.ts.isCopy(val.type.elem!)) {
        this.define(d.a!.str, d, null, this.callLib("$queueOf", [val], d.pos), true);
        continue;
      }
      const { grown, odd, captured } = this.names, name = d.a!.str;
      if (grown.has(name) && !odd.has(name) && !captured.has(name) && !isConst && this.unseenIn(d, val) === null && (declared ?? this.ts.widen(val.type)) === this.ts.str) {
        this.define(name, d, null, this.callLib("$growing", [val], d.pos), true).grows = true;
        continue;
      }
      const b = this.define(name, d, declared, this.fn.learned.reckoned.has(d) && !val.isNaN ? this.seen(val) : this.orUnseen(d.b!, val, declared), isConst);
      if (n.op === T.Using) {
        if (b.kind !== BK.Var) this.fail("unsupported", "A function that can outlive this 'using' variable uses it", d.pos);
        b.v!.using = true;
        this.guard(new Cleanup(CK.Dispose, b.v));
      }
    }
  }

  orDefault(part: Val, fallback: Node): Val {
    const missing = this.target();
    const there = this.target();
    const v = this.rvalue(part);
    const rest = this.ts.filter(v.type, m => m.kind !== TK.Undef);
    this.branchOnType(part, this.ts.undef, missing, there);
    const j = new Join();
    if (this.start(there)) this.arm(j, this.value(this.convert(v, rest, How.Proven, part.pos), part.pos));
    if (this.start(missing)) this.arm(j, this.expr(fallback, this.ts.owned(rest), Want.Borrow));
    return this.finish(j, null, Want.Borrow, part.pos);
  }

  private destructurePart(target: Node, part: Val, each: (target: Node, part: Val) => void, assigns: boolean): void {
    if (target.kind === K.AssignPat) this.destructurePart(target.a!, this.orDefault(part, target.b!), each, assigns);
    else if (target.kind === K.ArrayPat || target.kind === K.ObjectPat) this.destructure(target, part, each, assigns);
    else each(target, part);
  }

  /** `const [a, b] = found ?? []` */
  private takesOrNothing(d: Node): boolean {
    if (d.a!.kind !== K.ArrayPat || d.c !== null || d.b!.kind !== K.Logical || d.b!.op === T.AndAnd || d.b!.b!.kind !== K.Array || d.b!.b!.list.length > 0) return false;
    if (!this.module.isUsual || this.p.guest !== null || this.isErased || !d.a!.list.every(e => [K.Ident, K.Omitted, K.AssignPat].includes(e.kind))) return false;
    const given = this.typeOf(d.b!.a!), list = this.shapeOf(this.ts.nonNullish(given));
    return given.kind === TK.Union && (list.kind === TK.Array ? list.elem!.kind !== TK.Any : list.cls?.isTuple === true);
  }

  /** It leads to an index, and nothing asks whether it is there. */
  private isCountedOn(e: Node): boolean {
    const g = this.ts.guesses, site = siteOf(this.fn, this.module, e.pos);
    if (g === null || this.isAside || e.has(IS_WEIGHED) || !g.named.has(keyOf(this.module.path, e.pos, 0)) || g.doubtful.has(site)) return false;
    return g.countedOn.add(site), true;
  }

  private mayBeShort(list: Type, isDoubted: boolean, isSpared: boolean = false): boolean {
    if (!this.module.isUsual || this.p.guest !== null || list.kind === TK.Union || list.elem === null || (list.name !== "" && (list.kind !== TK.Typed || list.elem.isWord64()))) return false;
    if (list.elem.kind === TK.Bool || list.elem.isRaw) return isDoubted;
    return list.elem.isNumber() || (isSpared && isDoubted && list.kind === TK.Array && !this.ts.holdsView(list.elem)) || [list.elem, ...list.elem.members].every(m => m.kind === TK.Union || m.kind === TK.Never || m.kind === TK.Str || m.kind === TK.Class || m.kind === TK.Any || m.kind === TK.Fn || m.isNumber() || m.kind === TK.Bool || m.isNullish());
  }

  /** Nothing of the program runs while `e` takes an `item`. */
  private takesCalmly(e: Node, item: Type): boolean {
    if (e.kind === K.Rest) return e.a!.kind === K.Ident;
    if (e.kind === K.AssignPat) return this.takesCalmly(e.a!, item) && (e.b!.kind <= K.Str || (e.b!.kind >= K.Null && e.b!.kind <= K.Array && e.b!.list.length === 0));
    if (e.kind !== K.ArrayPat && e.kind !== K.ObjectPat) return e.kind === K.Ident || e.kind === K.Omitted;
    const shape = this.shapeOf(item), isPlain = shape.kind === TK.Array || (shape.kind === TK.Struct && shape.cls!.sym === null);
    return isPlain && e.list.every(part => !part.has(F.Computed) && this.takesCalmly(part.kind === K.Prop ? part.b! : part, this.ts.any));
  }

  /** Where a part goes is found out before the part is taken. */
  private foundFirst(target: Node, assigns: boolean): Node {
    const isMember = target.kind === K.Dot || target.kind === K.Index;
    if (!assigns || !this.isErased || !(isMember || target.kind === K.AssignPat) || (isMember && target.a!.kind === K.Super)) return target;
    const made = copyOf(target), kept = (e: Node): Node => {
      if (this.changesNothing(e)) return e;
      this.define("%found" + e.pos + " " + e.end, e, null, this.value(this.coerce(this.expr(e, this.ts.any, Want.Own), this.ts.any), e.pos), true);
      return named("%found" + e.pos + " " + e.end, e);
    };
    made.a = isMember ? kept(target.a!) : this.foundFirst(target.a!, true);
    if (target.kind === K.Index) made.b = kept(target.b!);
    return made;
  }

  /** Both finding the target and taking the part may show. */
  private comesLate(e: Node, from: Type): boolean {
    const part = e.kind === K.Prop ? e.b! : e.kind === K.Rest ? e.a! : e, target = part.kind === K.AssignPat ? part.a! : part;
    const isPlain = from.kind === TK.Array || (from.kind === TK.Struct && from.cls!.sym === null);
    return (target.kind === K.Dot || target.kind === K.Index) && !this.isCalm(target) && (!isPlain || (part !== target && !this.isCalm(part.b!)));
  }

  private takeInTurn(pattern: Node, whole: Val, each: (target: Node, part: Val) => void, assigns: boolean): void {
    const pos = pattern.pos, it = this.settle(this.createWith(this.p.classOf(this.p.lib("$Taker"), []).cls!, [this.value(this.coerce(whole, this.ts.any), pos), this.value(this.number(Asker.Loop), pos)], pos));
    const c = !assigns && pattern.list.every(e => this.takesCalmly(e, this.ts.any)) ? null : new Cleanup(CK.Close, this.rvalue(it));
    if (c !== null) this.guard(c);
    for (const e of pattern.list) {
      const target = this.foundFirst(e.kind === K.Rest ? e.a! : e, assigns), part = this.callMethod(it, e.kind === K.Rest ? "$rest" : "$take", [], e.pos);
      if (e.kind !== K.Omitted) this.destructurePart(target, part, each, assigns);
    }
    if (c !== null) this.scope.cleanups.splice(this.scope.cleanups.indexOf(c), 1), (this.handler = c.handler);
    if (!this.dead) this.callMethod(it, "$close", [], pos);
    if (c !== null) this.land([c], this.scope, pos);
  }

  destructure(pattern: Node, val: Val, each: (target: Node, part: Val) => void, assigns: boolean = false): void {
    if (this.module.seen !== null && val.clo === null) this.module.saw("d", pattern.pos, 0, val.type, this.site.env, this.site.self);
    const isNarrowed = val.place !== null && val.place.type !== val.type && this.ts.isLinear(val.type);
    let whole = isNarrowed ? this.fresh(this.consume(val), val.pos) : this.settle(val);
    if (assigns && this.module.isUsual && !this.isErased && pattern.list.some(e => this.comesLate(e, this.shapeOf(whole.type)))) this.fail(this.p.guest === null ? "erased" : "unsupported", "Where this goes is found out too late", pattern.pos);
    const isOfJs = whole.type.kind === TK.Any && this.p.guest !== null;
    if (pattern.kind === K.ArrayPat && isOfJs && !this.module.isUsual) whole = this.callLib("$itemsOf", [whole], pattern.pos);
    const first = pattern.kind === K.ObjectPat ? pattern.list.at(0) : undefined, isNamed = first?.kind === K.Prop && !first!.has(F.Computed);
    if (isOfJs && isNamed) this.accessed.set(first!.pos, first!);
    else if (isOfJs && this.module.isUsual && pattern.kind === K.ObjectPat) this.dynamic("present", [whole, this.quoted("g", "{}", pattern.pos)], pattern.pos);
    if (pattern.kind === K.ArrayPat) this.withItems(whole, "i", this.spoken(pattern), pattern.pos);
    if (this.isWatched()) whole = this.orThrow(whole, isNamed ? "$notToTakeApart" : "$notObject", [isNamed ? first!.a!.str : this.spoken(pattern)]);
    if (this.module.isUsual) whole = this.existing(whole, "a pattern", pattern.pos);
    else if (this.servesUsual && this.p.guest === null) whole = this.nonNull(whole, Want.Borrow);
    if (this.dead && whole.type.kind === TK.Never) {
      for (const e of pattern.list) {
        const part = e.kind === K.Prop ? e.b! : e, target = part.kind === K.Rest || part.kind === K.AssignPat ? part.a! : part;
        if (target.kind === K.ArrayPat || target.kind === K.ObjectPat) this.destructure(target, whole, each, assigns);
        else if (target.kind !== K.Omitted && !assigns) each(target, whole);
      }
      return;
    }
    if (pattern.kind === K.ArrayPat && whole.type.kind === TK.Any && this.module.isLib && this.servesUsual) whole = this.settle(this.callLib("$pairIn", [whole, this.textOf(this.fn.name.slice(0, 4), pattern.pos)], pattern.pos));
    if (this.isUntyped && pattern.kind === K.ArrayPat && pattern.list.length === 0) return void this.callLib("$lookInto", [this.value(this.coerce(whole, this.ts.any), pattern.pos)], pattern.pos);
    if ((this.isErased || (this.isUntyped && this.shapeOf(whole.type).elem === null && whole.type.kind !== TK.Union && (assigns || !pattern.list.every(e => this.takesCalmly(e, this.elementOf(this.shapeOf(whole.type)) ?? this.ts.any))))) && pattern.kind === K.ArrayPat && (this.shapeOf(whole.type).elem?.kind !== TK.Any || (this.p.isOverridden("@@iterator") && this.mayHaveSide(whole))) && this.shapeOf(whole.type).cls?.isTuple !== true) return this.takeInTurn(pattern, whole, each, assigns);
    const isSource = (t: Type): boolean => t.kind === TK.Any || (this.shapeOf(t).elem === null && ["$items", "$iter", "$next", "@@iterator"].some(name => this.hasMember(t, name)));
    const firstOf = (source: Val): Val => {
      const count = this.value(this.number(pattern.list.at(-1)?.kind === K.Rest ? Number.MAX_SAFE_INTEGER : pattern.list.length), pattern.pos);
      const item = this.elementOf(this.shapeOf(source.type)) ?? this.ts.any, isCalm = !assigns && pattern.list.length > 0 && pattern.list.every(e => this.takesCalmly(e, item));
      const asker = this.value(this.number(this.module.isLib ? Asker.Library : Asker.Loop), pattern.pos);
      return this.putAway(this.callLib("$firstOf", [source, count, asker, this.value(this.boolean(isCalm), pattern.pos)], pattern.pos), null);
    };
    const isDrawn = this.module.isUsual && pattern.kind === K.ArrayPat && isSource(whole.type);
    const isOftenShort = (isDrawn || (this.module.isUsual && pattern.has(F.Rest))) && this.p.guest === null;
    if (isDrawn) whole = this.settle(firstOf(whole));
    else if (this.module.isUsual && pattern.kind === K.ArrayPat && whole.type.members.some(isSource)) whole = this.settle(this.perMember(whole, Want.Borrow, m => (isSource(m.type) ? firstOf(m) : m)));
    if (pattern.list.every(e => e.kind === K.Omitted)) this.mustBeThere(whole);
    const shape = this.shapeOf(whole.type), taken: Val[] = [];
    const isList = (t: Type): boolean => t.elem !== null || t.cls?.isTuple === true || (t.kind === TK.Any && this.p.guest !== null);
    if (pattern.kind === K.ArrayPat && !(shape.kind === TK.Union ? shape.members.every(m => isList(this.shapeOf(m))) : isList(shape))) {
      this.fail("type", this.p.because("Cannot take " + whole.type.toString() + " apart like an array", whole.type), pattern.pos);
    }
    for (let i = 0; i < pattern.list.length; i++) {
      const e = pattern.list[i];
      if (e.kind === K.Omitted) continue;
      if (e.kind === K.Rest) {
        if (pattern.kind === K.ObjectPat && !this.module.isUsual) this.fail("unsupported", "The rest of an object is not supported", e.pos);
        const rest = pattern.kind === K.ObjectPat ? this.restOf(whole, taken, e.pos) : this.allFrom(whole, i, e.pos);
        this.destructurePart(e.a!, rest, each, assigns);
      } else if (pattern.kind === K.ObjectPat) {
        const given = e.has(F.Computed) ? this.settle(this.module.isUsual && this.p.guest === null ? this.laxly(e.a!, null, Want.Borrow, Lack.Look) : this.expr(e.a!, null, Want.Borrow)) : this.value(this.string(e.a!.str), e.pos);
        const key = pattern.list.at(-1)!.kind !== K.Rest || this.p.guest !== null || this.isPrimitive(given.type) || given.type.kind === TK.Union ? given : this.settle(this.callLib("$keyOnce", [given], e.pos));
        taken.push(key);
        this.destructurePart(this.foundFirst(e.b!, assigns), e.has(F.Computed) ? this.element(whole, key, e.pos) : this.memberOrNothing(whole, e.a!.str, e.pos), each, assigns);
      } else if (this.module.isUsual && (e.kind === K.AssignPat || e.has(MAY_MISS))) {
        const target = this.foundFirst(e, assigns), part = this.orNothing(miss => this.itemOr(whole, this.value(this.number(i), e.pos), miss, e.pos), null, e.pos);
        this.destructurePart(target, this.isTaught && e.kind === K.Ident && shape.elem?.has(TK.Undef) === false ? this.surely(this.lax(part, this.ts.undef)) : e.kind === K.Ident && shape.elem?.isNumber() === true && this.p.guest === null && !assigns ? this.lax(part, this.ts.undef) : part, each, assigns);
      } else if (e.kind === K.Ident && !this.isCountedOn(e) && ((isOftenShort && shape.kind === TK.Array) || this.mayBeShort(shape, e.has(IS_WEIGHED) || (i > 0 && pattern.has(IS_PARSED)), e.has(MAY_STRAY)))) {
        const part = this.orNothing(miss => this.itemOr(whole, this.value(this.number(i), e.pos), miss, e.pos), null, e.pos);
        part.unseen = shape.elem!.kind === TK.Any || (shape.elem!.has(TK.Undef) && !this.p.isRoomy(shape)) ? null : this.ts.undef;
        part.isRemote = isOftenShort ? false : i === 0 || !(shape.elem!.has(TK.Str) || pattern.has(IS_PARSED) || e.has(MAY_MISS)) || (shape.elem!.isNumber() && !e.has(IS_WEIGHED) && !pattern.has(IS_PARSED));
        if (this.isTaught && this.p.isRoomy(shape)) this.surely(part);
        each(e, part);
      } else if (e.kind === K.Ident && shape.kind === TK.Union && this.module.isUsual && this.p.guest === null) {
        each(e, this.lax(this.orNothing(miss => this.itemOr(whole, this.value(this.number(i), e.pos), miss, e.pos), null, e.pos), this.ts.undef));
      } else {
        this.destructurePart(e, this.element(whole, this.value(this.number(i), e.pos), e.pos), each, assigns);
      }
    }
  }

  // ── statements ──

  /** The statements of a scope that is open. */
  statements(list: Node[]): void {
    const names = new Set<string>();
    for (const s of list) if (s.kind === K.Var) declaredNames(s, names);
    for (const name of names) this.scope.names.set(name, new Binding(BK.Pending, name, this.ts.never));
    for (const s of list) {
      if (s.kind !== K.FuncDecl) continue;
      if (!this.shared().heapClosures.has(s)) {
        this.define(s.a!.str, s, null, this.closure(s.a!, null), true);
        continue;
      }
      const b = new Binding(BK.Pending, s.a!.str, this.ts.never);
      [b.decl, b.owner] = [s, this.fn];
      this.scope.names.set(b.name, b);
    }
    const raised = list.filter(s => this.shared().raised.has(s));
    for (let i = 0; i < list.length && !this.dead; i++) {
      if (i + 1 < list.length && takes(list[i], list[i + 1])) this.taking = list[i];
      if (i + 1 < list.length && list[i + 1].kind === K.Throw) this.followed = list[i];
      for (const s of raised.length === 0 || list[i].kind === K.FuncDecl ? [] : this.ledTo(list[i], list)) if (raised.includes(s)) this.defineTogether(s, list), this.statement(s);
      if (list[i].kind === K.Var && list[i].has(IS_FIRST) && this.splits(list[i], list.slice(i))) return;
      this.tolerantly(list[i], () => (list[i].kind === K.FuncDecl && this.module.isUsual && this.p.guest === null ? this.defineTogether(list[i], list) : 0, this.statement(list[i])));
    }
  }

  /** The functions of `list` that `from` names, and those that they name */
  private ledTo(from: Node, list: Node[]): Node[] {
    const functions = list.filter(s => s.kind === K.FuncDecl), all = functions.filter(s => s !== from && countOf(s.a!.str, from) > 0);
    for (let i = 0; i < all.length; i++) {
      const { used } = this.shared().names.of(all[i].a!);
      all.push(...functions.filter(s => used.includes(s.a!.str) && !all.includes(s)));
    }
    return all;
  }

  /** Functions in the heap that have each other get their places first. */
  private defineTogether(first: Node, list: Node[]): void {
    const isDue = (s: Node): boolean => this.shared().heapClosures.has(s) && this.scope.names.get(s.a!.str)?.kind === BK.Pending;
    if (!isDue(first)) return;
    const all = this.ledTo(first, list), due = [first, ...all.filter(s => s !== first && isDue(s))];
    if (due.length === 1 && !all.includes(first)) return;
    const asked = due.filter(s => s.a!.b === null && !this.isErased && this.p.hints?.askForResult(this.module, s.a!) === true);
    if (asked.length > 0) this.fail("infer", "'" + asked[0].a!.str + "' is recursive, so it needs a return type", asked[0].pos);
    const made = due.map(s => this.closure(s.a!, null)), places = due.map((s, i) => this.boxFor(s.a!.str, s.a!.b === null && this.isErased ? this.ts.any : this.signatureOf(made[i]), s));
    for (const [i, b] of places.entries()) this.store(this.placeOf(b), this.coerce(made[i], b.type), true, due[i].pos);
  }

  private followed: Node | null = null;

  /** There is code for the case that `test` fails, which the types rule out. */
  private isReadyForMore(test: Node): void {
    if (test.kind === K.Logical) return this.isReadyForMore(test.b!);
    const b = test.kind === K.Binary && test.op === T.EqEqEq && this.module.isUsual ? this.scope.find((test.a!.kind === K.Dot ? test.a!.a! : test.a!).str) : null;
    if (b !== null) test.a!.kind === K.Dot ? this.p.openEnded.push(b.type) : this.p.distrust(b.type);
  }

  /** The variable that begins with nothing, and its type otherwise */
  private lacking: Node | null = null;
  private lackingType: Type | null = null;
  private split: Node | null = null;
  private splitTo: Target | null = null;

  /** `let most = xs[0]` and what follows are written once more for the case that there is no such number. */
  private splits(s: Node, rest: Node[]): boolean {
    const d = s.list.find(each => each.b?.kind === K.Index && each.a!.kind === K.Ident)!;
    if (d === this.split || d === this.lacking || !d.b!.has(MAY_STRAY) || this.fn.isEntry || this.p.guest !== null || this.lost.size > 0 || !s.list.every(each => each.b === null || this.isCalm(each.b)) || !this.typeOf(d.b!).isNumber()) return false;
    const miss = this.target(), after = this.target(), end = rest[rest.length - 1].end;
    const both = (): void => {
      this.open();
      this.statements(rest);
      this.close(end);
      if (!this.dead) this.jump(after, end);
    };
    [this.split, this.splitTo] = [d, miss];
    both();
    this.lacking = d;
    if (this.start(miss)) both();
    this.split = this.lacking = null;
    this.start(after);
    return true;
  }

  private failure: Failure | null = null;
  /** The variables that statements which have been left out declare or assign */
  private readonly lost = new Set<string>();

  protected giveUp(): void {
    if (this.failure !== null) throw this.failure;
  }

  /** What follows can do with the types. */
  private standsIn(s: Node): boolean {
    if (s.kind !== K.Var || (this.p.isUntyped && !this.p.isMixed) || !s.list.every(d => d.a!.kind === K.Ident && d.c !== null)) return false;
    try {
      for (const d of s.list.filter(each => this.module.scope.get(each.a!.str)?.node !== each || this.scope.names.get(each.a!.str)?.kind === BK.Pending)) {
        const t = this.p.declaredBy(d, this.site)!;
        this.define(d.a!.str, d, t, this.value(this.temp(t), d.pos), s.op === T.Const);
      }
      return true;
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      return false;
    }
  }

  private lose(s: Node): void {
    if (this.standsIn(s)) return;
    declaredNames(s, this.lost);
    for (const name of this.shared().names.of(s).assigned) this.lost.add(name);
    if (s.kind === K.Return || s.kind === K.Throw) this.dead = true;
  }

  /** A look goes on after an error, to find the others in the same round. */
  protected tolerantly(s: Node, lower: () => void): void {
    if (!this.module.isOrdinary || this.ts.guesses!.stage !== Stage.Look || this.fn.build === null || this.p.guest !== null) return lower();
    const isSimple = s.kind === K.Var || s.kind === K.Expr || s.kind === K.Return || s.kind === K.Throw;
    if (this.lost.size > 0 && this.shared().names.of(s).used.some(name => this.lost.has(name))) return isSimple ? this.lose(s) : this.giveUp();
    if (!isSimple) return this.failure === null ? lower() : this.afterFailure(lower);
    const { cur, env, effects, scope, handler } = this, blocks = this.fn.blocks.length, before = cur.ins.length, cleanups = scope.cleanups.length;
    this.env = env.clone();
    try {
      lower();
    } catch (e) {
      if (!(e instanceof Failure) || (!this.fn.optimistic && e.aboutNarrowing())) throw e;
      [this.cur, this.dead, this.env, this.effects, this.scope, this.handler] = [cur, false, env, effects, scope, handler];
      cur.ins.length = before;
      this.fn.blocks.length = blocks;
      scope.cleanups.length = cleanups;
      this.forgetExpression();
      e.diag.fn ??= this.fn;
      if (this.failure !== null) this.p.besides.push(e.diag);
      this.failure ??= e;
      this.lose(s);
    }
  }

  private afterFailure(lower: () => void): void {
    try {
      lower();
    } catch (e) {
      if (e instanceof Failure && e !== this.failure) this.p.besides.push(this.failure!.diag);
      throw e;
    }
  }

  private taking: Node | null = null;

  private nested(n: Node): void {
    this.open();
    if (n.kind === K.Block) this.statements(n.list);
    else this.statement(n);
    this.close(n.end);
  }

  private keepsLimit(n: Node, blocks: Block[]): boolean {
    const path = pathOf(n.d).split("."), b = this.scope.find(path[0]), isPlain = (t: Type): boolean => (t.kind === TK.Union ? t.members.every(isPlain) : t.isNumber() || t.isNullish() || t.kind === TK.Bool || t.kind === TK.Str);
    if (path.length === 1 && (b !== null ? !b.shared && (b.owner === this.fn || !b.assigned) : this.p.lookup(this.module, path[0])?.isConst === true)) return true;
    const isInLine = (t: Type): boolean => this.ts.needsDrop(t) || t.has(TK.Struct);
    const isQuiet = (ins: Ins): boolean => {
      if (ins.op === Op.Call && ins.fn!.module.isLib && ins.fn!.name.endsWith(">.$set")) return !isInLine(ins.args[2].type);
      if (ins.op === Op.Call || ins.op === Op.Prim) return ins.fn?.module.isLib !== false && ins.args.every(v => isPlain(v.type));
      if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) return !isInLine(ins.place!.type) && path.lastIndexOf(ins.place!.projs.at(-1)?.field?.name ?? "") < 1;
      return ins.op !== Op.Drop && ins.op !== Op.CallSlot && ins.op !== Op.CallValue;
    };
    return !this.p.isUntyped && !n.has(HAS_CALLS) && blocks.every(each => each.ins.every(isQuiet));
  }

  statement(n: Node): void {
    this.stalePos = -1;
    const label = this.label;
    this.label = "";
    switch (n.kind) {
      case K.Expr:
        this.open();
        if (n.a!.kind !== K.Str) this.effect(n.a!);
        this.close(n.end);
        return;
      case K.Var:
        return this.declarations(n);
      case K.FuncDecl:
        if (this.shared().heapClosures.has(n) && this.scope.names.get(n.a!.str)?.kind === BK.Pending) this.define(n.a!.str, n, null, this.closure(n.a!, null), true);
        return;
      case K.Block:
        return this.nested(n);
      case K.If: {
        if (n.d !== null && (this.fn.learned.unsplit.has(n) || this.scope.find("Math") !== null || this.module.scope.has("Math") || !this.isIdle(n.d!) || !this.typeOf(n.d!).isNumber())) return;
        const first = this.fn.blocks.length;
        const yes = this.target();
        const no = this.target();
        const after = this.target();
        this.open();
        this.cond(n.a!, yes, no);
        if (this.start(yes)) {
          this.nested(n.b!);
          this.jump(after, n.pos);
        }
        if (this.start(no)) {
          if (n.c !== null) this.nested(n.c);
          this.jump(after, n.pos);
        } else if (n.c !== null || n === this.followed) {
          this.isReadyForMore(n.a!);
        }
        if (n.d !== null && !this.keepsLimit(n, this.fn.blocks.slice(first))) throw (this.fn.learned.unsplit.add(n), new Restart(this.fn));
        this.start(after);
        return this.close(n.end);
      }
      case K.Return:
        if (n.a === null) this.forgetResult(n.pos);
        return this.returnStatement(n.a, n.pos);
      case K.Throw: {
        const thrown = this.expr(n.a!, this.ts.any, Want.Borrow), v = this.coerce(thrown, this.ts.any);
        if (this.module.isUsual && this.p.guest === null) this.p.noteThrown(thrown.type);
        if (!this.dead) this.emit(Op.Throw, n.pos).a = v;
        this.dead = true;
        return;
      }
      case K.While:
      case K.DoWhile:
      case K.For:
        return this.plainLoop(n, label);
      case K.ForOf:
        return this.forOf(n, label);
      case K.ForIn:
        return this.forIn(n, label);
      case K.Break:
      case K.Continue:
        return this.exit(n);
      case K.Labeled:
        return this.labeled(n);
      case K.Switch:
        return this.switchStatement(n, label);
      case K.Try:
        return this.tryStatement(n);
      case K.Empty:
      case K.Debugger:
      case K.TypeAlias:
      case K.Interface:
        return;
      default:
        this.fail("unsupported", n.kind === K.Class ? "A class cannot be declared here" : "This statement is not supported here", n.pos);
    }
  }

  /** An expression whose value is not used. */
  effect(n: Node, isReturned: boolean = false): void {
    destine(n, isReturned ? F.Returned : F.Ignored);
    const lose = (val: Val): void => void (this.fn.drops ||= isReturned && val.type.kind !== TK.Undef && val.type.kind !== TK.Never);
    if (n.kind === K.Logical && n.op !== T.Nullish) {
      this.fn.drops ||= isReturned;
      const rest = this.target();
      const after = this.target();
      if (n.op === T.AndAnd) this.cond(n.a!, rest, after);
      else this.cond(n.a!, after, rest);
      if (this.start(rest)) {
        this.effect(n.b!, isReturned);
        this.jump(after, n.pos);
      }
      this.start(after);
    } else if (n.kind === K.OptChain) {
      const outer = this.nil;
      const after = this.target();
      this.nil = after;
      lose(this.expr(n.a!, null, Want.Borrow));
      this.nil = outer;
      this.jump(after, n.pos);
      this.start(after);
    } else if (n.kind === K.Seq) {
      for (const e of n.list) this.effect(e, isReturned && e === n.list[n.list.length - 1]);
    } else {
      this.unused = n;
      const val = this.expr(n, null, Want.Borrow);
      if (n.kind === K.Dot || n.kind === K.Index) this.mustBeThere(val);
      lose(val);
    }
  }

  /** Something that no scope drops. */
  protected takeAway(val: Val): Val {
    const v = this.consume(val);
    const kept = this.temp(v.type);
    this.mov(kept, v, val.pos);
    return this.value(kept, val.pos);
  }

  /** A `finally` may have dropped a `return` */
  forgetResult(pos: i32): void {
    if (this.generator !== null && this.hasFinally && this.hasMember(this.generator.type, "$asked")) this.callMethod(this.value(this.generator!, pos), "$asked", [], pos);
  }

  /** It may be taken for a function that returns anything. */
  private asItSays(e: Node, ret: Type): Val {
    const f = this.lowered, isOpen = ret.kind === TK.Any && f?.b != null && !f!.has(F.Async | F.Star) && this.module.isUsual && this.p.guest === null && !this.isUntyped && [K.Func, K.Object, K.Array, K.Cond, K.New].includes(e.kind);
    const said = isOpen ? this.p.resultIn(f!.b!, this.site) : ret, val = this.expr(e, said, this.ts.isCopy(said) ? Want.Borrow : Want.Own);
    return said !== ret && val.clo !== null ? this.value(this.coerce(val, said), e.pos) : val;
  }

  returnStatement(e: Node | null, pos: i32): void {
    const ret = this.fn.infersRet ? null : this.resultType();
    let val = this.nothing(pos);
    if (e === null && ret === null) this.tellsOfResult(val);
    if (e?.kind === K.Cond && (this.fn.isReckoned || (this.promise !== null && this.module.isUsual && this.p.guest === null && [e!.b!, e!.c!].some(way => way.kind === K.New && way.a!.str === "Promise")))) {
      const yes = this.target(), no = this.target();
      this.cond(e!.a!, yes, no);
      if (this.start(yes)) this.returnStatement(e!.b, pos);
      if (this.start(no)) this.returnStatement(e!.c, pos);
      return;
    }
    this.forNaN = e;
    this.open();
    if (this.settlesWith(e)) return;
    if (e !== null && this.fn.isCtor) this.fail("class", "A constructor cannot return something else", pos);
    if (e !== null && this.generator !== null && this.hasMember(this.generator.type, "$give")) {
      const given = this.expr(e, this.ts.any, Want.Own);
      this.callMethod(this.value(this.generator!, pos), "$give", [this.hasMember(this.generator!.type, "$goesOn") && e.a?.str !== "%$$settled" ? this.awaitFor(given, e) : given], pos);
      this.close(pos);
      return this.dead ? undefined : this.returnStatement(null, pos);
    }
    if (e !== null && this.generator !== null) this.fail("unsupported", "A generator cannot return a value", pos);
    if (e !== null && ret !== null && ret.kind === TK.Undef && this.promise === null) {
      this.effect(e, true);
    } else if (ret !== null) {
      const v = e === null ? this.coerce(val, ret) : this.fn.hides ? this.operandLike(e, ret) : this.asResult(this.fn.mayLapse ? this.returned(e, ret) : this.promised(this.returnedAs(e, ret), ret), ret);
      if (this.fn.hides && this.ts.upgraded(ret, v.type) !== ret) {
        this.fn.ret = this.ts.upgraded(ret, v.type);
        throw new Restart(this.fn);
      }
      val = this.value(v, pos);
      if (!this.ts.isCopy(ret) || this.exitsRunCode()) val = this.takeAway(val);
    } else if (e !== null) {
      destine(e, F.Returned);
      val = this.fn.givesDouble && this.mayBeNaN(e) ? this.orNaN(e) : this.fn.isReckoned && (this.fn.givesRead || this.mayBeNaN(e)) ? this.orMissing(e, null, !this.fn.givesRead) : this.laxly(e, null, Want.Auto, this.fn.isLooked ? Lack.Look : Lack.Anything);
      if (!this.fn.mayLapse && !this.isLikely(val, this.fn.from?.name.startsWith("Array") === true)) val = this.seen(val);
      else if (!this.fn.mayLapse) this.p.missed.add(this.ts.owned(val.type)), (this.ts.guesses!.isBold = true);
      if (this.fn.isReckoned ? !val.isNaN && !this.fn.givesRead : this.ts.nonNullish(val.type).isNumber() && !this.fn.isLooked && (this.fn.mayLapse || !this.isLikely(val))) val = this.seen(val);
      this.tellsOfResult(val);
      this.noteIfJson(e, val);
      const ownsIt = val.place === null || (val.place.isVar() && val.place.base.kind !== VK.Global);
      if (val.clo !== null || val.bigLiteral || this.ts.isCopy(val.type) || !ownsIt) val = this.value(this.rvalue(val), pos);
      if (!val.type.isSingleton()) val = this.takeAway(val);
    }
    this.unwind(this.bodyScope!.parent, pos);
    this.scope = this.scope.parent!;
    if (!this.dead) this.leave(val, pos);
  }

  private asResult(val: Val, ret: Type): Var {
    const isUntrue = val.clo === null && this.p.mayBeUntrue(val.type, ret, this.module);
    return isUntrue && this.isPutOff((this.p.passing.open.has(this.fn) && this.p.doubts(this.module, this.lowered, IF_OPEN)) || this.p.doubtsResult(this.lowered, this.module, this.lexical), val.pos) ? this.temp(ret) : this.coerce(val, ret);
  }

  private promised(val: Val, ret: Type): Val {
    const g = this.ts.guesses, isPromise = (t: Type): boolean => t.cls?.sym === this.p.lib("Promise");
    if (this.module.isUsual && this.p.guest === null && val.clo === null && ret.kind !== TK.Any && [val.type, ...val.type.members].some(isPromise) && ![ret, ...ret.members].some(isPromise)) g!.hasNewBearers ||= g!.promising.size < g!.promising.add(keyOf(this.module.path, this.fn.pos, 0)).size;
    return val;
  }

  private returnedAs(e: Node, ret: Type): Val {
    const sorter = this.module.isUsual && this.p.guest === null && ret === this.ts.f64 ? this.fn.from : null;
    if (sorter?.module.isLib === true && (sorter!.module.path.endsWith("/sort.ts") || sorter!.name.includes("sort"))) {
      let said = e;
      while (said.kind === K.As && said.b !== null && !said.has(IS_TOLD)) said = said.a!;
      return this.asOrder(this.expr(said, said === e ? ret : null, Want.Borrow));
    }
    if (!this.module.isUsual || this.p.guest !== null || ret.isNumber() || ret.isUnit()) return this.asItSays(e, ret);
    if (ret.kind === TK.Any) return this.canDoWithout(e, Lack.Look), this.asItSays(e, ret);
    const val = this.orUnseen(e, this.laxly(e, ret, this.ts.isCopy(ret) ? Want.Borrow : Want.Own, ret.has(TK.Undef) ? Lack.Look : Lack.Anything), ret);
    if (val.unseen === null || this.ts.isSubtype(val.unseen, ret)) return val;
    if ((this.isLikely(val) || this.isErased) && this.fn.passesAs !== null) this.p.passing.giving.add(this.fn.passesAs);
    if (val.isSure && val.unseen.has(TK.Null) && this.fn.passesAs !== null) this.p.passing.givingNull.add(this.fn.passesAs);
    const caller = this.fn.from;
    if (this.fn.fillsList || (caller?.module.isLib === true && [".map", "$madeFrom", "$madeTimes", ".static from"].some(name => caller!.name.endsWith(name)) && !caller!.name.startsWith("Generator"))) return this.partFor(this.ts.array(ret), 0, ret, val);
    if (this.isLikely(val) && caller !== null && caller.module.isLib && caller.from !== null && caller.name.includes(".reduce")) this.p.lapse(keyOf(caller.from.module.path, caller.fromPos, 5), this.ts.undef);
    return this.seen(val, ret);
  }

  private returned(e: Node, ret: Type): Val {
    if (this.fn.isSpare && this.mayBeNaN(e)) return this.orNaN(e);
    if (this.fn.isReckoned && this.fn.givesRead) return ret.has(TK.Undef) ? this.orMissing(e, this.ts.nonNullish(ret), false) : this.numeric(e, null, B.Sub, null, true);
    if (this.fn.isReckoned) return !this.mayBeNaN(e) ? this.expr(e, this.ts.nonNullish(ret), Want.Borrow) : ret.has(TK.Undef) ? this.orMissing(e, this.ts.nonNullish(ret)) : this.orNaN(e);
    this.stored = e;
    const given = this.laxly(e, ret, this.ts.isCopy(ret) ? Want.Borrow : Want.Own, this.fn.isLooked ? Lack.Look : Lack.Anything), number = this.ts.nonNullish(ret);
    const val = this.fn.isLooked && given.type.kind === TK.Any && number.kind === TK.F64 && this.p.words.has("parse") ? this.numberOrNothing(given, number) : this.orUnseen(e, given, ret);
    this.noteIfJson(e, val);
    if (val.unseen === null || ret.kind === TK.Any || this.ts.isSubtype(val.unseen, ret)) return val;
    if (val.isClaimed && !val.isSure && ret.has(TK.Undef) && this.ts.nonNullish(ret).isNumber()) return this.checkedPart(val, this.subtract(val.type, this.ts.nul), Want.Borrow);
    if (val.isSure && ret.isNumber() && !this.isTaught) this.p.lapse(keyOf(this.module.path, this.fn.pos, 6), val.type.isNullish() ? val.type : val.unseen);
    if ((!ret.isNumber() || this.fn.isLooked || val.isSure) && !ret.isUnit()) this.p.lapse(keyOf(this.module.path, this.fn.pos, 0), val.unseen);
    return this.seen(val, ret);
  }

  /** False if it cannot end without a result */
  protected lapses(ret: Type): boolean {
    if (!this.fn.mayLapse && this.fn.fillsList && !ret.isNumber()) return this.p.makeRoom(this.ts.array(ret), 0, this.ts.undef);
    if (!this.fn.mayLapse || (ret.isNumber() && !this.fn.isLooked)) return false;
    this.p.lapse(keyOf(this.module.path, this.fn.pos, 0), this.ts.undef);
    return true;
  }

  private noteIfJson(e: Node, val: Val): void {
    if (val.unseen !== null && isJson(e.kind === K.As && e.has(IS_TOLD) ? e.a! : e)) this.p.lapse(keyOf(this.module.path, this.fn.pos, 7), this.ts.undef);
  }

  private seenInResult: Type | null = null;

  private tellsOfResult(val: Val): void {
    if (!this.fn.mayLapse || val.clo !== null) return;
    const wasReckoned = this.fn.isReckoned;
    const seen = (this.seenInResult = this.ts.union2(this.seenInResult ?? this.ts.never, this.ts.filter(val.type, m => m.isNullish() && val.unseen?.has(m.kind) !== true)));
    if (this.fn.isReckoned && !this.ts.nonNullish(val.type).isNumber() && val.type.kind !== TK.Never) this.fn.isReckoned = false;
    if (this.fn.isReckoned && seen.kind !== TK.Never) this.fn.isReckoned = false;
    if (wasReckoned && !this.fn.isReckoned) throw ((this.fn.lapses = null), (this.fn.isLooked = true), new Restart(this.fn));
    this.fn.lapses = this.subtract(this.ts.union2(this.fn.lapses ?? this.ts.never, val.unseen ?? this.ts.never), seen);
  }

  abstract resultType(): Type;
  /** In an `async` function, for what may be a promise */
  abstract awaitFor(given: Val, n: Node): Val;
  abstract settlesWith(e: Node | null): boolean;

  private exitsRunCode(): boolean {
    for (let s: Scope | null = this.scope; s !== null; s = s.parent) if (s.cleanups.some(c => c.kind !== CK.Drop)) return true;
    return false;
  }

  isInLoop(): boolean {
    return this.exits.some(e => e.again !== null);
  }

  private exit(n: Node): void {
    for (let i = this.exits.length - 1; i >= 0; i--) {
      const e = this.exits[i];
      if (n.str !== "" ? e.label !== n.str : e.isLabelOnly) continue;
      if (n.kind === K.Continue && e.again === null) continue;
      this.unwind(n.kind === K.Break ? e.outScope : e.againScope, n.pos);
      this.jump(n.kind === K.Break ? e.out : e.again!, n.pos);
      return;
    }
  }

  private labeled(n: Node): void {
    const body = n.a!;
    if (body.kind >= K.For && body.kind <= K.DoWhile) {
      this.label = n.str;
      return this.statement(body);
    }
    const after = this.target();
    this.exits.push(new Exit(n.str, after, null, true, this.scope, this.scope));
    this.statement(body);
    this.exits.pop();
    this.jump(after, n.end);
    this.start(after);
  }

  // ── loops ──

  private enterLoop(n: Node): Loop {
    const loop = new Loop(n, this.target(), this.target());
    const id = this.p.idOf(n) + ":";
    if (this.fn.optimistic) {
      for (const key of [...this.env.map.keys()]) if (this.fn.learned.loopEnv.has(id + key)) this.env.map.delete(key);
    } else {
      this.env = this.envAfterThrow(this.shared().names.of(n));
      if (this.doubtsFlags) this.env.forgetFlags();
    }
    for (const [key, narrow] of this.env.map) {
      let token = narrow.token;
      if (token >= 0) {
        token = this.fn.tokens++;
        this.copyToken(this.cur, token, narrow.token);
      }
      loop.assumed.set(key, new Narrow(narrow.type, token));
    }
    for (const [key, narrow] of loop.assumed) this.env.map.set(key, narrow);
    this.jump(loop.head, n.pos);
    this.start(loop.head);
    this.cur.isLoop = true;
    return loop;
  }

  private jumpBack(loop: Loop): void {
    if (this.dead) return;
    for (const [key, assumed] of loop.assumed) {
      const now = this.env.map.get(key);
      const holds = now !== undefined && this.ts.isSubtype(now.type, assumed.type);
      if (assumed.token >= 0) {
        if (!holds || now!.token !== assumed.token) this.copyToken(this.cur, assumed.token, holds ? now!.token : -2);
      } else if (!holds) {
        this.fn.learned.loopEnv.add(this.p.idOf(loop.node) + ":" + key);
        this.fn.optimistic = true;
        throw new Restart(this.fn);
      }
    }
    this.jump(loop.head, loop.node.pos);
  }

  private leaveLoop(loop: Loop): void {
    loop.head.block.loopEnd = this.placed;
    this.start(loop.after);
  }

  /** Each round of a loop has its own copy of a variable that a function holds on to. */
  private renewBoxes(s: Scope, pos: i32): void {
    for (const b of s.names.values()) {
      if (b.kind !== BK.Boxed) continue;
      const old = this.consume(this.at(this.placeOf(b), pos));
      this.mov(b.v!, this.allocate(b.v!.type.cls!, null, pos), pos);
      this.store(this.placeOf(b), old, true, pos);
    }
  }

  /** What only the step of the loop assigns is a constant to the functions in its body. */
  private fixForRound(n: Node, s: Scope): void {
    const body = this.shared().names.of(n.d!), test = n.b === null ? null : this.shared().names.of(n.b);
    for (const b of s.names.values()) {
      if (b.kind !== BK.Var || b.shared || !this.ts.isCopy(b.type) || !body.captured.has(b.name) || body.anyAssigned.has(b.name) || test?.anyAssigned.has(b.name) === true) continue;
      const now = this.rvalue(this.reference(b, n.pos)), fixed = this.bind(BK.Var, b.name, now.type, null, now);
      now.name = b.name;
      fixed.key = b.key + "'";
      fixed.assigned = false;
    }
  }

  /** What `name` is taken for in the first copy of the loop */
  private hopedFor(name: Node, loop: Node): Type | null {
    const b = this.scope.find(name.str), s = b === null ? this.p.lookup(this.module, name.str) : null, g = this.ts.guesses!;
    if (b !== null ? b.shared || b.clo !== null || b.isNaN || b.grows : s?.kind !== SK.Global || !s!.isConst || !s!.module.isUsual) return null;
    const t = this.typeOf(name);
    if (t.kind === TK.Any) return this.saidToBe(name, loop);
    if (!t.isNumber() || t.lit || !this.p.isUntyped || !leadToIndexes(loop).has(name.str)) return null;
    if (g.onTrial.has(keyOf(this.module.path, name.pos, 0))) return t.kind === TK.F64 || Math.max(-t.lo, t.hi) > mostHopedFor(loop) ? this.ts.i32 : null;
    if (t.kind !== TK.F64) return null;
    if (g.stage === Stage.Look) this.test(this.rvalue(this.expr(name, null, Want.Borrow)), this.ts.i32, name.pos), (this.cur.last().name = "trial");
    return null;
  }

  /** The loop may never come to read it. */
  private onlyIfSet(g: Var, otherwise: Target, pos: i32): void {
    if (g.kind !== VK.Global) return;
    const ins = this.emit(Op.Prim, pos), on = this.target();
    ins.name = "hasValue";
    ins.token = this.p.globals.indexOf(g);
    this.plainBranch((ins.dst = this.temp(this.ts.bool)), on, otherwise, pos);
    this.start(on);
  }

  private plainLoop(n: Node, label: string): void {
    const names = this.module.isUsual && this.p.guest === null && !this.isAside && !this.dead ? lookedInto(n) : [], types = names.map(name => this.hopedFor(name, n));
    if (types.every(t => t === null)) return this.loopOnce(n, label);
    const otherwise = this.target(), after = this.target();
    this.open();
    for (const [i, name] of names.entries()) {
      if (types[i] === null || this.dead) continue;
      if (this.scope.find(name.str) === null) this.onlyIfSet(this.globalOf(this.p.lookup(this.module, name.str)!), otherwise, name.pos);
      const v = this.rvalue(this.expr(name, null, Want.Borrow)), on = this.target(), isDouble = v.type.kind === TK.F64, isWhole = v.type.kind === TK.Int;
      if (isDouble) this.branchOnTruth(this.callLib("$fitsWord", [this.value(v, name.pos)], name.pos), on, otherwise);
      else if (isWhole) this.jump(Math.max(v.type.lo, -v.type.hi) > mostHopedFor(n) ? otherwise : on, name.pos);
      else this.plainBranch(this.test(v, types[i]!, name.pos), on, otherwise, name.pos);
      if (!this.start(on)) continue;
      const there = isWhole ? v : isDouble ? this.toInt32(v, name.pos) : this.convert(v, types[i]!, How.Proven, name.pos), small = there.type.kind === TK.Int ? this.keptBelow(there, mostHopedFor(n), otherwise, name.pos) : there;
      this.bind(BK.Var, name.str, small.type, null, small).isConst = true;
    }
    if (!this.dead) this.loopOnce(n, label);
    this.close(n.end);
    if (!this.dead) this.jump(after, n.end);
    this.isAside = true;
    if (this.start(otherwise)) this.loopOnce(n, label);
    this.isAside = false;
    if (!this.dead) this.jump(after, n.end);
    this.start(after);
  }

  /** The variables of the head without which there is no first round */
  private neededBy(n: Node): Node[] {
    let test = n.b;
    while (test?.kind === K.Logical && test!.op === T.AndAnd) test = test!.a;
    if (n.kind !== K.For || n.a?.kind !== K.Var || n.a!.op !== T.Let || test?.kind !== K.Binary || ![T.Lt, T.Le, T.Gt, T.Ge].includes(test!.op) || !this.module.isUsual || this.p.guest !== null) return [];
    if (!n.a!.list.every(d => d.a!.kind === K.Ident && (d.b === null || this.isCalm(d.b))) || !this.isCalm(test!)) return [];
    this.firstTest = test;
    return n.a!.list.filter(d => d.b !== null && [test!.a!, test!.b!].some(side => side.kind === K.Ident && side.str === d.a!.str));
  }

  /** What follows the first of these, up to the first test */
  private mayBeLeftOut(rest: Node[]): boolean {
    return [...rest.slice(1).map(d => d.b), this.firstTest].every(e => e === null || this.isIdle(e, rest.map(d => d.a!.str)));
  }

  private needed: Node[] = [];
  private firstTest: Node | null = null;
  private skip: Target | null = null;

  private loopOnce(n: Node, label: string): void {
    const skip = this.target(), outer = this.open();
    if (n.kind === K.For && n.a !== null) {
      const step = n.c?.kind === K.Expr ? n.c!.a : n.c, isStep = step?.kind === K.Update || (step?.kind === K.Assign && step!.op !== T.Assign);
      this.stepped = isStep && n.a.kind === K.Var ? (n.a.list.find(d => d.a!.kind === K.Ident && step!.a!.kind === K.Ident && d.a!.str === step!.a!.str) ?? null) : null;
      this.needed = this.neededBy(n);
      this.skip = skip;
      if (n.a!.kind === K.Var) this.declarations(n.a!);
      else this.effect(n.a!.kind === K.Expr ? n.a!.a! : n.a!);
      if (!this.dead) this.renewBoxes(outer, n.pos);
    }
    this.roundsTested(n, label, outer);
    this.close(n.end);
    if (skip.froms.length === 0) return;
    if (!this.dead) this.jump(skip, n.end);
    this.start(skip);
  }

  private roundsTested(n: Node, label: string, outer: Scope): void {
    const ends = this.module.isUsual && this.p.guest === null && !this.p.isLookedAt && !this.dead ? new Ends(n) : null;
    let isWorthIt = false;
    if (ends?.test != null) this.typeMadeBy(() => ((isWorthIt = this.testEnds(ends, this.target()).length > 0), this.nothing(n.pos)));
    if (isWorthIt) {
      this.foundThere.clear();
      this.rooms.length = 0;
      const otherwise = this.target(), after = this.target(), inside = this.testEnds(ends!, otherwise), hidden = [...this.foundThere.keys()].map(name => outer.names.get(name));
      const names = [...this.foundThere].map(([name, v]) => ((this.bind(BK.Var, name, v.type, null, v).isConst = true), name));
      for (const each of inside) this.tested.add(each);
      this.goRound(n, label, outer, this.rooms.splice(0));
      for (const each of inside) this.tested.delete(each);
      names.forEach((name, i) => void (hidden[i] === undefined ? outer.names.delete(name) : outer.names.set(name, hidden[i]!)));
      if (!this.dead) this.jump(after, n.end);
      if (this.start(otherwise)) (this.cur.leadsAside = true), this.goRound(n, label, outer);
      if (!this.dead) this.jump(after, n.end);
      this.start(after);
    } else this.goRound(n, label, outer);
  }

  private goRound(n: Node, label: string, outer: Scope, kept: Var[] = []): void {
    const test = n.kind === K.For ? n.b : n.a;
    const loop = this.enterLoop(n);
    const again = this.target();
    const done = this.target();
    const round = this.open();
    if (n.kind !== K.DoWhile && test !== null) {
      const body = this.target();
      this.cond(test, body, done);
      this.start(body);
    }
    if (!this.dead) {
      this.exits.push(new Exit(label, loop.after, again, false, outer, round));
      this.open();
      this.fixForRound(n, outer);
      this.nested(n.d!);
      this.close(n.end);
      this.exits.pop();
      this.jump(again, n.end);
    }
    if (this.start(again)) {
      if (n.kind === K.DoWhile) {
        const more = this.target();
        this.cond(test!, more, done);
        this.start(more);
      }
      this.unwind(outer, n.end);
      if (n.kind === K.For && !this.dead) {
        this.renewBoxes(outer, n.pos);
        this.open();
        if (n.c !== null) this.effect(n.c);
        this.close(n.pos);
      }
      for (const v of this.dead ? [] : kept) {
        const use = this.emitTo(Op.Mov, v.type, n.pos);
        use.a = v;
        use.name = "keep";
      }
      this.jumpBack(loop);
    }
    loop.head.block.loopEnd = this.placed;
    if (this.start(done)) {
      this.unwind(outer, n.end);
      this.jump(loop.after, n.end);
    }
    this.scope = outer;
    this.start(loop.after);
  }

  private bindRound(left: Node, val: Val): void {
    if (left.kind === K.Var) this.definePattern(left.list[0].a!, val, left.op !== T.Let);
    else if (left.kind === K.ArrayPat || left.kind === K.ObjectPat) this.destructure(left, val, (target, part) => this.assignTo(target, part), true);
    else (left.flags |= left.kind === K.Ident ? F.Declare : 0), this.assignTo(left, val);
  }

  /** The body once for each of `parts`. */
  private unrolled(n: Node, label: string, count: int, part: (i: int) => Val): void {
    const after = this.target();
    const outer = this.scope;
    for (let i = 0; i < count && !this.dead; i++) {
      const again = this.target();
      this.exits.push(new Exit(label, after, again, false, outer, outer));
      this.open();
      this.bindRound(n.a!, part(i));
      this.nested(n.d!);
      this.close(n.end);
      this.exits.pop();
      this.jump(again, n.end);
      this.start(again);
    }
    this.jump(after, n.end);
    this.start(after);
  }

  /** What is gone through cannot name what the loop declares. */
  private openHead(n: Node): void {
    const head = this.open(), declared = new Set<string>();
    if (n.a!.kind === K.Var && n.a!.op !== T.Var) declaredNames(n.a!, declared);
    for (const name of declared) head.names.set(name, new Binding(BK.Pending, name, this.ts.never));
  }

  private forIn(n: Node, label: string): void {
    this.openHead(n);
    const isTable = n.b!.kind !== K.Ident && this.module.isUsual && this.isRecord(this.ts.nonNullish(this.typeOf(n.b!)));
    const written = isTable ? this.laxly(n.b!, null, Want.Borrow, Lack.Look) : this.expr(n.b!, null, Want.Borrow), over = this.isErased && !this.isRecord(written.type) && written.type.kind !== TK.Static ? this.value(this.coerce(written, this.ts.any), n.pos) : written;
    if (this.module.isUsual && (this.isRecord(over.type) || this.shapeOf(over.type).kind !== TK.Struct || this.shapeOf(over.type).cls!.fields.some(f => f.optional))) {
      const held = this.value(this.rvalue(over), n.pos);
      this.overCursor(n, label, this.settle(this.callLib("$keysIn", [held], n.pos)), held);
      return this.close(n.end);
    }
    this.mustBeThere(over);
    const keys = this.module.isUsual ? this.namesIn(this.shapeOf(over.type).cls!) : this.keysOf(this.shapeOf(over.type), n.pos);
    this.unrolled(n, label, keys.length, i => this.value(this.string(keys[i]), n.pos));
    this.close(n.end);
  }

  /** `closes`: the iterator that is told if the loop is left early. */
  private rounds(n: Node, label: string, more: (body: Target, done: Target) => void, bind: () => void, step: () => void, closes: Var | null): void {
    const outer = this.scope;
    const loop = this.enterLoop(n);
    const body = this.target();
    const again = this.target();
    more(body, loop.after);
    if (this.start(body)) {
      const round = this.open();
      if (closes !== null) this.guard(new Cleanup(CK.Close, closes));
      const handler = this.handler;
      const next = this.target();
      this.exits.push(new Exit(label, loop.after, next, false, outer, round));
      this.open();
      bind();
      this.nested(n.d!);
      this.close(n.end);
      this.exits.pop();
      this.jump(next, n.end);
      this.start(next);
      this.handler = handler;
      this.close(n.end, true);
      this.jump(again, n.end);
    }
    if (this.start(again)) {
      step();
      this.jumpBack(loop);
    }
    this.leaveLoop(loop);
  }

  private overElements(n: Node, label: string, source: Val): void {
    const seq = this.rvalue(source);
    const of = this.value(seq, n.pos);
    const i = this.variable(VK.Local, this.ts.len, "i");
    this.mov(i, this.number(0), n.pos);
    const more = (body: Target, done: Target): void => {
      const c = this.bin(B.Lt, i, this.length(of, n.pos), this.ts.bool, n.pos);
      this.branch(c, body, this.env.clone(), done, this.env.clone(), n.pos);
    };
    const bind = (): void => {
      const place = this.aggregate(of);
      const step = new Proj(PK.Index, null, i, place.type, place.type.elem!);
      step.checked = n.a!.kind !== K.Var || n.a!.list[0].a!.kind !== K.Ident;
      const item = this.within(place.extend(step), n.a!.pos);
      this.bindRound(n.a!, this.mayBeHoley(this.shapeOf(place.type)) ? this.callLib("$filled", [item], n.pos) : item);
    };
    const next = (): Var => this.bin(B.Add, i, this.number(1), this.ts.range(1, this.ts.len.hi + 1), n.pos);
    this.rounds(n, label, more, bind, () => this.mov(i, this.conv(next(), this.ts.len, true, n.pos), n.pos), null);
  }

  private overCursor(n: Node, label: string, it: Val, over: Val | null = null): void {
    const pattern = n.a!.kind === K.Var ? n.a!.list[0].a! : n.a!;
    const bind = (): void => {
      if (pattern.kind !== K.ArrayPat || n.a!.kind !== K.Var || !this.hasMember(it.type, "$cur0")) {
        return this.bindRound(n.a!, this.callMethod(it, "$cur", [], n.pos));
      }
      for (let i = 0; i < pattern.list.length; i++) {
        if (pattern.list[i].kind !== K.Omitted) this.definePattern(pattern.list[i], this.callMethod(it, "$cur" + i, [], n.pos), n.a!.op !== T.Let);
      }
    };
    this.rounds(
      n,
      label,
      (body, done) => this.branchOnTruth(over !== null && this.hasMember(it.type, "$nextIn") ? this.callMethod(it, "$nextIn", [over], n.pos) : this.callMethod(it, "$next", [], n.pos), body, done),
      bind,
      () => {},
      this.hasMember(it.type, "$close") ? this.rvalue(it) : null,
    );
  }

  private overIterator(n: Node, label: string, it: Val): void {
    let step: Val | null = null;
    const next = this.servesUsual && this.shapeOf(it.type).cls?.field("next")?.readonly === false ? this.settle(this.member(it, "next", null, n.pos)) : null;
    const more = (body: Target, done: Target): void => {
      const b = this.define("$step", n, null, next === null ? this.callMethod(it, "next", [], n.pos) : this.callThrough(it, next, [], n.pos), true);
      this.finished(this.reference(b, n.pos), done, body);
      step = this.value(b.v!, n.pos);
    };
    const bind = (): void => this.bindRound(n.a!, this.member(this.reference(this.scope.find("$step")!, n.pos), "value", null, step!.pos));
    const c = this.shapeOf(it.type).cls;
    const closes = this.hasMember(it.type, "return");
    const isKnown = c !== null && (closes ? c.field("return")?.optional !== true || this.servesUsual : c.sym === null || !this.p.isRedefined(c.decl!, "return"));
    if (!isKnown) this.fail("unsupported", "The type does not tell whether the iterator has 'return'", n.pos);
    this.rounds(n, label, more, bind, () => {}, closes ? this.rvalue(it) : null);
  }

  private forConstant(e: Node): Val {
    if (this.mayBeNaN(e)) return this.orMissing(e);
    this.onlyCounted = e.kind === K.Index && this.typeOf(e).isNumber() ? e : null;
    return this.laxly(e, null, Want.Borrow, Lack.Look);
  }

  private forOf(n: Node, label: string): void {
    this.openHead(n);
    const right = n.b!.kind === K.As && n.b!.b === null ? n.b!.a! : n.b!;
    if (right.kind === K.Array && right.list.length <= 8 && right.list.every(e => e.kind !== K.Spread)) {
      const name = n.a!.kind === K.Var && n.a!.op === T.Const ? n.a!.list[0].a! : null, staysHere = name?.kind === K.Ident && this.staysInside(name!.str, null);
      const parts = right.list.map(e => this.settle(staysHere ? this.forConstant(e) : n.a!.op === T.Const ? this.expr(e, null, Want.Borrow) : this.asDeclared(e, this.expr(e, null, Want.Borrow))));
      this.unrolled(n, label, parts.length, i => parts[i]);
      return this.close(n.end);
    }
    const isOfPieces = this.isSplit(right) && n.a!.kind === K.Var && n.a!.list[0].a!.kind === K.Ident;
    const name = this.spoken(n.a!.kind === K.Var ? n.a!.list[0].a! : n.a!), all = this.spoken(right), word = n.a!.kind !== K.Var || !name.startsWith("[") ? "" : n.a!.op === T.Const ? "const " : n.a!.op === T.Let ? "let " : "var ";
    const about = name === "" || all === "" || n.has(F.Async) ? "" : word + name + " of " + all;
    const source = this.existing(isOfPieces ? this.pieces(right) : this.isWatched() ? this.orThrow(this.laxly(right, null, Want.Borrow), "$notObject", [about]) : this.withItems(this.expr(right, null, Want.Borrow), "i", about, n.pos), "for...of", n.pos);
    if (this.module.seesMore && source.type.kind === TK.Union) this.perMember(source, Want.Borrow, m => (this.over(n, label, m), this.nothing(n.pos)));
    else if (this.isUntyped && source.type.kind === TK.Any && !this.fn.resumable) this.overCursor(n, label, this.settle(this.createWith(this.p.classOf(this.p.lib("$Over"), []).cls!, [source, this.askerFor(Asker.Loop, source)], n.pos)));
    else this.over(n, label, this.module.seesMore && this.toGoThrough(source).type.kind === TK.Any && this.p.guest === null ? this.itemsIn(this.toGoThrough(source), Asker.Loop, false) : source);
    this.close(n.end);
  }

  private over(n: Node, label: string, source: Val): void {
    const shape = this.shapeOf(source.type), items = shape.kind === TK.Class ? shape.cls!.field("$items") : null;
    if (items !== null) return this.over(n, label, this.fieldOf(source, items, n.pos));
    const isOfLibrary = this.methodsOf(shape)?.module?.isLib === true;
    if (this.p.guest !== null && (shape.kind === TK.Any || this.isForeign(shape))) {
      this.overCursor(n, label, this.callLib("$iterate", [source], n.pos));
    } else if (shape.kind === TK.Struct && shape.cls!.isTuple) {
      this.unrolled(n, label, shape.cls!.fields.length, i => this.member(source, String(i), null, n.pos));
    } else if (shape.elem !== null && shape.name !== "Window") {
      this.overElements(n, label, source);
    } else if (isOfLibrary && this.hasMember(shape, "$iter")) {
      this.overCursor(n, label, this.callMethod(source, "$iter", [], n.pos));
    } else if (isOfLibrary && this.hasMember(shape, "$next")) {
      this.overCursor(n, label, this.settle(source));
    } else {
      const given = this.callMethod(source, "@@iterator", [], n.pos), it = this.servesUsual && (given.type.kind === TK.Any || this.isRecord(given.type)) ? this.callLib("$cursorIn", [given], n.pos) : given;
      const through = (one: Val): Val => {
        if (this.methodsOf(one.type)?.module?.isLib === true && this.hasMember(one.type, "$next")) this.overCursor(n, label, this.settle(one));
        else this.overIterator(n, label, one);
        return this.nothing(n.pos);
      };
      if (it.type.kind === TK.Union && this.servesUsual) this.perMember(this.settle(it), Want.Borrow, m => through(this.settle(m)));
      else through(it);
    }
  }

  // ── switch ──

  private table(n: Node, v: Var, tests: Val[], bodies: Target[], otherwise: Target): void {
    const ins = this.emit(Op.Switch, n.pos);
    ins.a = v;
    for (let i = 0; i < tests.length; i++) {
      const t = tests[i].type;
      if (n.list[i].a === null || t.lo < v.type.lo || t.lo > v.type.hi || ins.cases.includes(t.lo)) continue;
      ins.addCase(t.lo);
      ins.addTarget(this.edge(bodies[i], this.env.clone()));
    }
    const e = v.type.enm;
    const covered = e !== null && [...e.values.values()].every(x => x < v.type.lo || x > v.type.hi || ins.cases.includes(x));
    const env = this.env.clone();
    if (covered && this.module.isUsual && n.list.some(c => c.a === null)) this.p.distrust(e!.type!);
    if (covered || ins.cases.length === v.type.hi - v.type.lo + 1) {
      const never = this.target();
      ins.other = this.edge(never, env);
      this.start(never);
      this.cur.cold = true;
      this.emit(Op.Trap, n.pos).name = "not a member of the enum";
    } else {
      ins.other = this.edge(otherwise, env);
    }
    this.dead = true;
  }

  /** One test turns most away of what is none of `all`. */
  private sieve(text: Val, all: Set<string>, otherwise: Target): void {
    for (let factor: i32 = -1640531535, left = 500; left > 0; left--, factor = (Math.imul(factor, 747796405) + 2) | 1) {
      const marks = new Uint8Array(256).fill(128);
      let isApart = true;
      for (const s of all) {
        const mixed = Math.imul(s.length ^ (s.charCodeAt(0) << 8) ^ (s.charCodeAt(s.length >> 1) << 16) ^ (s.charCodeAt(s.length - 1) << 24), factor);
        isApart &&= marks[mixed >>> 24] === 128 || marks[mixed >>> 24] === ((mixed >>> 16) & 127);
        marks[mixed >>> 24] = (mixed >>> 16) & 127;
      }
      if (!isApart) continue;
      const next = this.target(), given = [this.number(factor), this.string(latin1(marks))].map(v => this.value(v, text.pos));
      this.plainBranch(this.rvalue(this.callLib("$mayBeAmong", [text, ...given], text.pos)), next, otherwise, text.pos);
      return void this.start(next);
    }
  }

  private byLength(n: Node, v: Var, texts: Val[], bodies: Target[], otherwise: Target): void {
    const text = this.value(v, n.pos), ins = new Ins(Op.Switch, n.pos), groups = new Map<int, Target>();
    if (texts.length > 8) this.sieve(text, new Set<string>(texts.filter(t => t.type.lit).map(t => t.type.str)), otherwise);
    ins.a = this.rvalue(this.member(text, "length", null, n.pos));
    this.cur.ins.push(ins);
    for (const length of new Set<int>(texts.filter(t => t.type.lit).map(t => t.type.str.length))) {
      groups.set(length, this.target());
      ins.addCase(length);
      ins.addTarget(this.edge(groups.get(length)!, this.env.clone()));
    }
    ins.other = this.edge(otherwise, this.env.clone());
    this.dead = true;
    for (const [length, group] of groups) {
      this.start(group);
      const word = this.rvalue(this.callLib("$wordOfText", [text, this.value(this.number(Math.min(length, 8)), n.pos)], n.pos));
      for (let i = 0; i < texts.length; i++) {
        if (!texts[i].type.lit || texts[i].type.str.length !== length) continue;
        const next = this.target(), begins = length > 8 ? this.target() : bodies[i];
        this.plainBranch(this.bin(B.Eq, word, this.wordOf(texts[i].type.str, n.pos), this.ts.bool, n.pos), begins, next, n.pos);
        if (length > 8 && this.start(begins)) this.branchOnEquality(text, v, texts[i], bodies[i], next);
        this.start(next);
      }
      this.jump(otherwise, n.pos);
    }
  }

  private dispatch(n: Node, bodies: Target[], otherwise: Target): void {
    const on = n.a!;
    const isFixed = !this.isUntyped || n.list.every(c => c.a === null || c.a.kind <= K.Str || (c.a.kind >= K.Null && c.a.kind <= K.False));
    const byTypeof = on.kind === K.Unary && on.op === T.Typeof && isFixed && (!this.isUntyped || n.list.every(c => c.a === null || c.a.kind === K.Str));
    const byField = on.kind === K.Dot && !on.has(F.Private) && isFixed;
    const subject = byTypeof ? this.expr(on.a!, null, Want.Borrow) : byField ? this.object(on) : null;
    if (byTypeof && this.p.guest !== null) this.mustHaveKind(subject!);
    const tells = subject !== null && (byTypeof || this.variants(subject, on.str, this.ts.never) !== null);
    const val = tells ? subject! : byField ? this.member(subject!, on.str, null, on.pos) : this.expr(on, null, Want.Borrow);
    const v = this.rvalue(val);
    if (tells && !byTypeof) this.touchTags(val, on.str);
    const isSmall = (x: f64): boolean => x === (x | 0) && this.p.numberType(x).kind === TK.Int;
    const isConstant = (c: Node): boolean => c.a === null || isSmall(this.p.evaluateIn(this.scope, this.module, c.a) ?? NaN);
    if (!tells && v.type.kind === TK.Int && !v.type.isSingleton() && n.list.every(isConstant)) {
      return this.table(
        n,
        v,
        n.list.map(c => (c.a === null ? val : this.expr(c.a, null, Want.Borrow))),
        bodies,
        otherwise,
      );
    }
    if (!tells && v.type === this.ts.str && n.list.length > 3 && n.list.every(c => c.a === null || c.a.kind === K.Str)) {
      const texts = n.list.map(c => (c.a === null ? val : this.expr(c.a, null, Want.Borrow)));
      const isCrowded = this.module.isUsual && texts.some(t => texts.filter(other => other.type.str.length === t.type.str.length).length > 8);
      if (!isCrowded && texts.every(t => t === val || this.isBytes(t.type))) return this.byLength(n, v, texts, bodies, otherwise);
    }
    const b = this.bind(BK.Var, "$switch", v.type, n, v);
    const named = val.key !== "" && val.place !== null && isFixed, cases = n.list.filter(c => c.a !== null), text = this.ts.nonNullish(v.type);
    if (!tells && this.module.isUsual && cases.length > (text === this.ts.str ? 5 : 8) && cases.every(c => c.a!.kind === K.Str) && text.kind !== TK.Never && this.ts.isSubtype(text, this.ts.str)) {
      const isText = this.target(), oneByOne = this.target(), now = (): Val => (named ? this.expr(on, null, Want.Borrow) : this.reference(b, on.pos));
      const ask = (i: int, next: Target): void => {
        const it = now();
        this.branchOnEquality(it, this.rvalue(it), this.expr(cases[i].a!, v.type, Want.Borrow), bodies[n.list.indexOf(cases[i])], next);
      };
      if (text !== v.type) this.branchOnType(now(), text, isText, oneByOne), this.start(isText);
      if (!this.dead) this.byHash(now(), cases.map(c => c.a!.str), ask, text === this.ts.str ? otherwise : oneByOne);
      if (!this.start(oneByOne)) return;
    }
    for (let i = 0; i < n.list.length && !this.dead; i++) {
      const test = n.list[i].a;
      if (test === null) continue;
      const next = this.target();
      const now = named ? this.expr(tells ? on.a! : on, null, Want.Borrow) : this.reference(b, on.pos);
      const effects = this.effects;
      const wanted = this.expr(test, v.type, Want.Borrow);
      if (named && (effects !== this.effects || this.isRenamed(now))) this.fail("order", "This can change what the switch is about. Bind that first", test.pos);
      if (tells && !wanted.type.isSingleton()) this.fail("unsupported", "This case must be a constant", test.pos);
      if (!tells) {
        this.branchOnEquality(now, this.rvalue(now), wanted, bodies[i], next);
      } else if (!byTypeof) {
        this.branchOnType(now, this.variants(now, on.str, wanted.type) ?? this.variant(now, on.str, wanted.type), bodies[i], next);
      } else {
        const part = this.typeofPart(this.ts.borrowed(now.type), wanted.type.str);
        if (part !== null) this.branchOnType(now, part, bodies[i], next);
        else this.branchOnEquality(wanted, wanted.v!, this.callLib("$typeof", [now], test.pos), bodies[i], next);
      }
      this.start(next);
    }
    if (!this.dead && (named ? this.env.map.get(val.key) : this.env.map.get(b.key))?.type.kind === TK.Never) this.dead = true;
    if (this.dead && tells && this.module.isUsual && n.list.some(c => c.a === null)) this.p.openEnded.push(v.type);
    if (this.dead && !tells && this.module.isUsual && n.list.some(c => c.a === null)) this.p.distrust(v.type);
    this.jump(otherwise, n.pos);
  }

  /** For the last member that is left of a union. */
  private variant(obj: Val, name: string, wanted: Type): Type {
    const f = this.shapeOf(obj.type).cls!.field(name)!;
    return this.overlaps(f.type, wanted) ? this.ts.borrowed(obj.type) : this.ts.never;
  }

  /** With a case for each that `among` stands for. */
  private spelledOut(n: Node): Node {
    const isAmong = (c: Node): boolean => c.a?.kind === K.Call && c.a.a!.kind === K.Ident && c.a.a!.str === "among" && this.p.lookup(this.module, "among")?.module.isLib === true;
    if (!n.list.some(isAmong)) return n;
    const all = new Node(K.Switch, n.pos);
    [all.a, all.end] = [n.a, n.end];
    for (const c of n.list) {
      if (!isAmong(c)) {
        all.list.push(c);
        continue;
      }
      const [first, count] = c.a!.list.map(it => this.p.evaluateIn(this.scope, this.module, it) ?? -1);
      if (!(first >= 256 && count > 0 && first + count <= 1024)) this.fail("weave", "These have to be constants, for cases from 256 to 1023", c.a!.pos);
      for (let k = 0; k < count; k++) {
        const one = new Node(K.Case, c.pos);
        [one.a, one.end, one.aux] = [new Node(K.Num, c.pos), c.end, k];
        one.a!.num = first + k;
        one.list.push(...c.list);
        all.list.push(one);
      }
    }
    return all;
  }

  private switchStatement(written: Node, label: string): void {
    const n = this.spelledOut(written);
    const outer = this.open();
    const after = this.target();
    const bodies = n.list.map(() => this.target());
    const fallback = n.list.findIndex(c => c.a === null);
    const declared = new Set<string>();
    for (const c of n.list) for (const s of c.list) declaredNames(s, declared);
    for (const name of declared) outer.names.set(name, new Binding(BK.Pending, name, this.ts.never));
    this.dispatch(n, bodies, fallback < 0 ? after : bodies[fallback]);
    this.exits.push(new Exit(label, after, null, false, outer, outer));
    for (let i = 0; i < n.list.length; i++) {
      this.jump(bodies[i], n.pos);
      if (!this.start(bodies[i])) continue;
      if (hasGates(this.fn) && n.list[i].list.length > 0) this.passGate(n.list[i].pos);
      this.open();
      const chosen = this.chosen;
      if (n !== written) this.chosen = n.list[i].aux;
      this.statements(n.list[i].list);
      this.chosen = chosen;
      this.close(n.list[i].end);
    }
    this.exits.pop();
    this.jump(after, n.end);
    this.start(after);
    this.close(n.end);
  }

  // ── try ──

  private tryStatement(n: Node): void {
    this.open();
    if (n.d !== null) {
      const c = new Cleanup(CK.Finally, null);
      c.node = n.d;
      this.guard(c);
    }
    const body = n.c;
    if (body === null) {
      this.nested(n.a!);
      return this.close(n.end);
    }
    const outer = this.handler;
    const landing = this.newBlock();
    const env = this.envAfterThrow(this.shared().names.of(n.a!));
    const after = this.target();
    const step = n.has(IS_PICKY) ? 0 : 1, goBack = this.depthNow(n.pos);
    this.handler = landing;
    this.fn.catches ||= step > 0;
    this.tried += step;
    this.nested(n.a!);
    this.tried -= step;
    this.handler = outer;
    this.jump(after, n.pos);
    this.startHandler(landing, env);
    this.open();
    const e = this.emitTo(Op.Catch, this.ts.any, n.pos).dst!;
    goBack();
    if (n.b !== null) this.definePattern(n.b.kind === K.Param ? n.b.a! : n.b, this.value(e, n.pos), false);
    const name = n.b?.kind === K.Param ? n.b!.a : n.b, caught = name?.kind === K.Ident ? this.scope.find(name!.str) : null;
    if (caught !== null) caught.isCaught = true;
    this.nested(body);
    this.close(n.end);
    this.jump(after, n.end);
    this.start(after);
    this.close(n.end);
  }
}
