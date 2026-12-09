"use dough";
import { HAS_BEEN, Stage, keyOf } from "./surmise.ts";
import { Node } from "./ast.ts";
import { ASIDE, B, Binding, Block, CK, Cleanup, Clo, Diag, Fn, Ins, Module, MOST_STEPS, Op, PK, Place, Proj, Scope, Sym, Var, VK, PARSED, STAMPS, siteOf } from "./ir.ts";
import { mayLodge } from "./lodging.ts";
import { canTell } from "./forms.ts";
import { Failure, Program, Site } from "./program.ts";
import { ClassInfo, Field, Rep, TK, Type, TypeEnv, Types } from "./types.ts";

export class Restart {
  constructor(readonly fn: Fn) {}
}

export class Narrow {
  constructor(
    readonly type: Type,
    /** What stands for the proof, or -1 if nothing can undo it. */
    readonly token: i32,
  ) {}
}

export class Env {
  readonly map = new Map<string, Narrow>();
  /** What the test that leads here has found to hold no resource. */
  vacant: Place | null = null;

  clone(): Env {
    const e = new Env();
    for (const [key, n] of this.map) e.map.set(key, n);
    return e;
  }

  /** Such a finding seldom outlasts a call, and then all effects are looked at once more. */
  forgetFlags(): void {
    for (const [key, n] of this.map.size === 0 ? [] : [...this.map]) if (n.token >= 0 && (n.type.kind === TK.Bool || n.type.isNullish())) this.map.delete(key);
  }

  forget(key: string): void {
    if (this.map.size === 0) return;
    const prefix = key + ".";
    for (const k of [...this.map.keys()]) if (k === key || k.startsWith(prefix)) this.map.delete(k);
  }
}

export class Target {
  readonly froms: Block[] = [];
  readonly envs: Env[] = [];
  constructor(readonly block: Block) {}
}

export class Val {
  /** The class that the type checker takes it for */
  likely: Type | null = null;
  v: Var | null = null;
  place: Place | null = null;
  clo: Clo | null = null;
  /** The type of function that the closure is expected to be. */
  ctx: Type | null = null;
  /** Names the reference for narrowing, or is empty. */
  key = "";
  narrow: Narrow | null = null;
  /** What has to stay unwritten for the reference to keep its value. */
  deps: Place[] = [];
  binding: Binding | null = null;
  /** A `123n` that takes its type from the context. */
  bigLiteral = false;
  /** An integer that is a piece of text. */
  isSpelled = false;
  /** It only counts modulo 2^64. */
  wraps = false;
  /** Where the program evaluates the place, which is where it is read, however late that is asked for. */
  bornIn: Block | null = null;
  bornAfter: Ins | null = null;
  effects: i32 = 0;
  writes: i32 = 0;
  /** For a field that takes no room: where it would be. */
  nowhere: Place | null = null;
  /** Why it cannot be assigned, if it cannot. */
  frozen = "";
  /** The program takes it for something else, and may ask for what is not there. */
  isLoose = false;
  /** The library calls it, and shows it to nobody. */
  isOnlyCalled = false;
  /** An argument that is not held to what the parameter says */
  staysOpen = false;
  /** It has been cast to this class, which is tested when it matters. */
  told: Type | null = null;
  /** The shared collection that the cursor goes through, and what of the library does the same and can be kept */
  source: Val | null = null;
  way = "";
  /** Of which it is an element */
  tuple: Type | null = null;
  /** What has been read there. */
  pinned: Var | null = null;
  /** The place starts from a variable that a nested function assigns. */
  startsShared = false;
  /** The variable that `key` starts from. */
  root: Var | null = null;
  rootWrites: i32 = 0;
  /** The import by which it comes from a module of JavaScript. */
  via: Sym | null = null;
  /** Its methods are those of its type, whatever overrides them. */
  isExact = false;
  /** It is `undefined` if an element or an entry is not there, which the type checker does not see. */
  isMissed = false;
  /** The `undefined` or `null` that it may be and that the type checker does not see */
  unseen: Type | null = null;
  /** It is `undefined`, as the object has no such member. */
  isAbsent = false;
  /** That is too unlikely to make other numbers slower. */
  isRemote = false;
  /** What is missing is the result of arithmetic. */
  isNaN = false;
  /** It is `NaN` on a way that was not there when integers were looked for. */
  isOdd = false;
  /** It has been seen to happen. */
  isSure = false;
  /** It comes out of an `any`. */
  isClaimed = false;
  isProbed = false;
  /** JavaScript has just made it. */
  isNew = false;
  constructor(
    public type: Type,
    public pos: i32,
  ) {}
}

export const enum Want {
  Borrow,
  Own,
  Auto,
}

export const enum How {
  Implicit,
  Cast,
  Proven,
}

class Arm {
  constructor(
    readonly block: Block,
    readonly env: Env,
    readonly val: Val,
  ) {}
}

export class Join {
  readonly arms: Arm[] = [];

  firstType(): Type | null {
    return this.arms.length > 0 ? this.arms[0].val.type : null;
  }
}

export abstract class Builder {
  readonly ts: Types;
  cur: Block;
  env = new Env();
  /** What is emitted now cannot run. */
  dead = false;
  scope: Scope;
  handler: Block | null = null;
  placed: i32 = 0;
  site: Site;
  /** The class in which the code is written. */
  lexical: ClassInfo | null;
  /** The last reference in this statement whose narrowing had to be ignored. */
  stalePos: i32 = -1;
  staleNote = "";
  /** How many instructions so far may have changed memory. */
  effects: i32 = 0;

  constructor(
    readonly p: Program,
    readonly fn: Fn,
    readonly module: Module,
    types: TypeEnv,
    readonly cls: ClassInfo | null,
  ) {
    this.ts = p.types;
    this.scope = new Scope(null);
    this.site = new Site(module, types, cls);
    this.lexical = cls;
    this.cur = new Block(0);
    this.place(this.cur);
  }

  /** Of a list, for the library to use up */
  abstract byName(key: Val, names: string[], want: Want, each: (name: string) => Val, otherwise: () => Val): Val;
  abstract mustBeThawed(holder: Val, list: Type, how: string, isReady: boolean): void;
  abstract mustTakeLength(list: Val, length: Val): void;
  abstract callGeneric(name: string, targs: Type[], args: Val[], pos: i32): Val;
  abstract sliceOf(val: Val): Val;
  abstract isClassName(t: Type): boolean;
  abstract metaValue(s: Sym, pos: i32): Val;
  abstract member(obj: Val, name: string, expected: Type | null, pos: i32): Val;
  /** A new list in place of one that nobody else has seen */
  abstract respread(val: Val, type: Type): Val;
  abstract asMeant(val: Val, to?: Type): Val;
  abstract iterates(from: Type, to: Type): void;
  abstract closureValue(val: Val, to: Type | null): Var;
  /** What stands for a function or a promise, and has the type that is asked for */
  abstract standIn(v: Var, to: Type, pos: i32): Var | null;
  abstract bigOf(digits: string, pos: i32): Val;
  abstract functionIn(v: Var, to: Type, pos: i32): Var;
  abstract promiseOutOf(v: Var, to: Type, pos: i32): Var;
  abstract bigOrWord(v: Var, to: Type, pos: i32): Var | null;
  abstract reshaped(val: Val, to: Type): Val | null;
  abstract implement(c: ClassInfo, iface: ClassInfo, pos: i32): void;
  abstract instantiate(c: ClassInfo): void;

  fail(code: string, message: string, pos: i32): never {
    const excused = code === "type" || code === "nullish" || code === "member";
    if (this.stalePos < 0 || !excused || (this.module.written >= 0 && this.module.isOrdinary)) this.p.fail(code, message, this.module, pos);
    const text = "What was checked about this no longer holds. " + message;
    throw new Failure(new Diag("stale-check", text, this.module, this.stalePos, [this.staleNote]));
  }

  /** Whether the next round knows more by it */
  teaches(note: () => void): boolean {
    const g = this.ts.guesses, was = g?.hasNewBearers === true;
    if (g === null) return note(), false;
    g.hasNewBearers = false;
    try {
      note();
      return g.hasNewBearers;
    } finally {
      g.hasNewBearers ||= was;
    }
  }

  /** What is wanted has been said by the library. */
  protected isForLibrary = false;

  /** `isNew`: the place has just been noted. */
  protected isPutOff(isNew: boolean, pos: i32): boolean {
    if (isNew) this.failLater("type", "This is to take anything", pos, true);
    return isNew;
  }

  /** Beside code without types only what has been tested is taken for a type. */
  private isUnproven(from: Type, to: Type, how: How, pos: i32): boolean {
    const p = this.p, isOwn = this.module.isUsual && !this.module.isLoose, isLent = to.kind === TK.Any && [from, ...from.members].some(t => p.isParticular(t));
    if (from.kind === TK.Any && !this.module.isLib) p.crosses(to, this.module);
    for (const t of isLent ? [from, ...from.members] : [from].slice(1)) if (p.isParticular(t)) p.passing.handedOut.add(t);
    for (const t of isOwn && to.kind !== TK.Any ? [to, ...to.members] : [to].slice(1)) if (p.isParticular(t)) p.passing.particular.push([t, this.module, null]);
    const isLike = (t: Type): boolean => t !== from && t.kind === TK.Class && t.cls!.sym === from.cls!.sym && p.opensUp(t);
    if (from.kind === TK.Class && from.cls!.sym?.module.isLib === true && from.cls!.targs.some(t => t.kind === TK.Any) && [to, ...to.members].some(isLike)) return this.isPutOff(true, pos);
    if (isLent && isOwn && !this.isErased) return this.failLater(p.distrusts(from) ? "type" : "erased", "Code without types may call this with anything", pos, true), true;
    if (how === How.Proven || !p.mayBeUntrue(from, to, this.module) || (this.isErased && (this.isForLibrary || this.fn.name.startsWith("%invoke ")))) return false;
    const isNoted = this.isErased && (p.distrusts(to) || p.opensUp(to));
    return this.failLater(isNoted ? "type" : "erased", "What has no type need not be a " + to.toString(), pos, true), true;
  }

  abstract isTentative(): boolean;

  private mustStop(pos: i32): boolean {
    const p = this.p, g = this.ts.guesses;
    return g?.stage !== Stage.Look || p.guest !== null || (p.isUntyped && !(p.isMixed && !this.isTentative() && !(this.module.isUsual && p.isErasedAt(this.module, pos)))) || p.main?.isOrdinary !== true;
  }

  /** A look goes on after what the next round mends, to find the rest in this one. `isNew`: what has been noted for it. `isBlamed`: it takes more in the heap. */
  failLater(code: string, message: string, pos: i32, isNew: boolean = false, isBlamed: boolean = !isNew): void {
    const p = this.p, g = this.ts.guesses, isNoted = isNew || p.noted.has(message);
    if (this.mustStop(pos)) this.fail(code, message, pos);
    if (isNew) p.noted.add(message);
    if (!isNoted && (!isBlamed || g!.sharesAll || p.lowering.some(f => f.isSpare) || !p.outlinesIn(p.blamed.at(-1) ?? this.ts.never).some(each => !g!.shared.has(each)))) this.fail(code, message, pos);
    this.fn.diag ??= new Diag(code, message, this.module, pos, []);
    this.fn.diag!.fn ??= this.fn;
  }

  restart(b: Binding, set: Set<Node>): never {
    if (set.has(b.decl!)) this.p.blame(b.type);
    if (set.has(b.decl!)) this.fail("move-from-view", "'" + b.name + "' cannot both own and view. Give it a value of its own", b.decl!.pos);
    set.add(b.decl!);
    throw new Restart(b.owner!);
  }

  // ── instructions ──

  variable(kind: VK, type: Type, name: string): Var {
    const v = new Var(this.fn.vars.length, kind, type);
    v.name = name;
    this.fn.vars.push(v);
    return v;
  }

  temp(type: Type): Var {
    return this.variable(VK.Temp, type, "");
  }

  protected isAside = false;

  protected here(pos: i32): i32 {
    return this.isAside ? pos | ASIDE : pos;
  }

  emit(op: Op, pos: i32): Ins {
    const ins = new Ins(op, this.here(pos));
    ins.handler = this.handler;
    if (op === Op.Store || op === Op.MoveIn || op === Op.MoveOut || op === Op.Suspend || (op >= Op.Call && op <= Op.CallValue)) this.effects++;
    if ((op === Op.Suspend || (op >= Op.Call && op <= Op.CallValue)) && this.doubtsFlags && !this.fn.optimistic) this.env.forgetFlags();
    this.cur.ins.push(ins);
    return ins;
  }

  emitTo(op: Op, type: Type, pos: i32): Ins {
    const ins = this.emit(op, pos);
    ins.dst = this.temp(type);
    return ins;
  }

  mov(dst: Var, a: Var, pos: i32): void {
    const ins = this.emit(Op.Mov, pos);
    ins.dst = dst;
    ins.a = a;
  }

  bin(sub: B, a: Var, b: Var, type: Type, pos: i32): Var {
    const ins = this.emitTo(Op.Bin, a.type.open !== null || b.type.open !== null ? this.ts.secret(type) : type, pos);
    ins.sub = sub;
    ins.a = a;
    ins.b = b;
    return ins.dst!;
  }

  un(sub: B, a: Var, type: Type, pos: i32): Var {
    const ins = this.emitTo(Op.Un, a.type.open !== null ? this.ts.secret(type) : type, pos);
    ins.sub = sub;
    ins.a = a;
    return ins.dst!;
  }

  protected isCasting = false;

  conv(a: Var, to: Type, checked: boolean, pos: i32): Var {
    const ins = this.emitTo(Op.Conv, a.type.open !== null && to.kind !== TK.Union ? this.ts.secret(to) : to, pos);
    ins.a = a;
    ins.checked = checked;
    const isBack = a.type.kind === TK.Any && checked && !this.isForNow, isForProgram = isBack && this.p.guest === null && this.fn.from?.module.isUsual === true;
    if (isBack && this.p.mixesOpen && this.module.isLib && this.fn.name !== "$waitFor" && this.p.isToldOf(this.fn, to, false)) this.p.passing.blind.push([this.fn, this.ts.owned(to), this.fn.name]);
    if (isBack && (this.module.isOrdinary || this.module.seesMore || isForProgram)) this.p.takenBack.add(to);
    if (isBack && (this.module.isUsual || (isForProgram && this.shapeOf(to) !== this.p.withAnything(this.shapeOf(to))))) this.p.passing.claimed.add(to);
    if (a.type.kind === TK.Any && checked && !this.isCasting && !this.isForNow && (this.module.isLib ? this.module.seesMore && ![to, ...to.members].some(t => this.shapeOf(t).elem?.isNumber() === true) : this.module.isOrdinary)) this.p.putBack.add(to);
    if (to.has(TK.Any) && this.p.isMixed && this.fn.name !== "$identityOf") for (const t of [a.type, ...a.type.members]) if (this.p.isFunctionLike(this.shapeOf(t).cls)) this.p.giveUpCallable(this.shapeOf(t));
    if (to.has(TK.Any) && this.fn.name !== "$identityOf" && [a.type, ...a.type.members].some(t => this.p.isFunctionLike(this.shapeOf(t).cls))) this.fail("unsupported", a.type.toString() + " cannot be unknown", pos);
    if (to.has(TK.Any)) this.p.guest?.crosses(a.type);
    if (this.p.usual !== null && to.has(TK.Any) && this.fn.name !== "$identityOf") this.p.crosses(a.type, this.module);
    return ins.dst!;
  }

  number(n: number): Var {
    return this.p.constant(this.p.numberType(n), n, "");
  }

  string(s: string): Var {
    return this.p.constant(this.ts.strLit(s), 0, s);
  }

  boolean(b: boolean): Var {
    return this.singleton(b ? this.ts.yes : this.ts.no);
  }

  singleton(t: Type): Var {
    return this.p.constant(t, t.lo, t.str);
  }

  value(v: Var, pos: i32): Val {
    const val = new Val(v.type, pos);
    val.v = v;
    return val;
  }

  /** A value that was just made. The scope drops it unless something takes it over. */
  fresh(v: Var, pos: i32): Val {
    if (!this.ts.isCopy(v.type)) this.scope.cleanups.push(new Cleanup(CK.Drop, v));
    return this.value(v, pos);
  }

  nothing(pos: i32): Val {
    return this.value(this.singleton(this.ts.undef), pos);
  }

  at(place: Place, pos: i32): Val {
    if (place.type.isSingleton()) return this.value(this.singleton(place.type), pos);
    const val = new Val(place.type, pos);
    val.place = place;
    val.bornIn = this.cur;
    val.bornAfter = this.cur.ins.at(-1) ?? null;
    val.effects = this.effects;
    val.writes = place.base.writes;
    return val;
  }

  /** A field or an element. If it stays where it is, its value is what refers to it. */
  within(place: Place, pos: i32): Val {
    const val = this.at(place, pos);
    if (!this.ts.isCopy(place.type) && place.staysPut(this.ts)) val.type = this.ts.lent(place.type);
    return val;
  }

  isPut(val: Val): boolean {
    return val.type.lasts && val.place !== null && !this.ts.isCopy(val.place.type) && val.place.type.kind !== TK.Union;
  }

  /** The variable that the place starts from has been assigned since. */
  isReassigned(val: Val): boolean {
    return val.place !== null && val.place.base.writes !== val.writes;
  }

  /** Its key means something else by now. */
  isRenamed(val: Val): boolean {
    return val.root !== null && val.root.writes !== val.rootWrites;
  }

  /** What `val` refers to may have changed since it was evaluated. */
  isLate(val: Val): boolean {
    const place = val.place;
    if (place === null || this.isReassigned(val)) return place !== null;
    if (val.effects === this.effects) return false;
    return !place.isVar() || (place.base.kind === VK.Global ? !place.base.own : val.binding?.shared === true);
  }

  /** Puts what `read` emits where `val` was evaluated. */
  private atBirth<T>(val: Val, read: () => T): T {
    const { cur, effects } = this;
    this.cur = new Block(-1);
    const result = read();
    const into = val.bornIn!;
    const rest = into.ins.splice(val.bornAfter === null ? 0 : into.ins.lastIndexOf(val.bornAfter) + 1);
    into.ins.push(...this.cur.ins, ...rest);
    val.bornAfter = this.cur.ins.at(-1) ?? val.bornAfter;
    this.cur = cur;
    this.effects = effects;
    return result;
  }

  /** The place to assign to: in the object that `val` named when it was evaluated. */
  assigned(val: Val): Place {
    const place = val.place!;
    const base = place.base;
    if (place.isVar() || !this.isLate(val)) return place;
    const part = place.projs.findLastIndex(s => s.from.lasts);
    if (part >= 0 && (!place.isInVariable(part) || base.kind === VK.Global)) {
      return this.atBirth(val, () => {
        const ins = this.emitTo(Op.Load, place.projs[part].from, val.pos);
        ins.place = new Place(base, place.deref, place.projs.slice(0, part), place.projs[part].from);
        return new Place(ins.dst!, false, place.projs.slice(part), place.type);
      });
    }
    if (!(this.isReassigned(val) || val.startsShared)) return place;
    return this.atBirth(val, () => {
      if (place.deref || this.ts.isCopy(base.type)) return new Place(this.duplicate(base, val.pos), place.deref, place.projs.slice(), place.type);
      const ins = this.emitTo(Op.Borrow, this.ts.borrowed(base.type), val.pos);
      ins.place = this.varPlace(base);
      return new Place(ins.dst!, ins.dst!.type.kind === TK.Ref, place.projs.slice(), place.type);
    });
  }

  private duplicate(v: Var, pos: i32): Var {
    const copy = this.temp(v.type);
    this.mov(copy, v, pos);
    return copy;
  }

  varPlace(v: Var): Place {
    return new Place(v, false, [], v.type);
  }

  fieldPlace(of: Place, f: Field): Place {
    return of.extend(new Proj(PK.Field, f, null, of.type, this.ts.fieldType(of.type, f)));
  }

  // ── control flow ──

  private place(b: Block): void {
    b.order = this.placed++;
    this.fn.blocks.push(b);
    this.cur = b;
  }

  newBlock(): Block {
    return new Block(this.p.nextVar++);
  }

  target(): Target {
    return new Target(this.newBlock());
  }

  /** After an instruction that does not come back. */
  die(): void {
    this.dead = true;
    this.place(this.newBlock());
  }

  private arrive(t: Target, env: Env): void {
    t.froms.push(this.cur);
    t.envs.push(env);
  }

  jump(t: Target, pos: i32): void {
    if (this.dead) return;
    this.emit(Op.Jmp, pos).to = t.block;
    this.arrive(t, this.env);
    this.dead = true;
  }

  branch(c: Var, t: Target, envT: Env, f: Target, envF: Env, pos: i32): void {
    if (this.dead) return;
    if (c.type.lit) {
      this.env = c.type.lo === 1 ? envT : envF;
      this.jump(c.type.lo === 1 ? t : f, pos);
      return;
    }
    const ins = this.emit(Op.Br, pos);
    ins.a = c;
    ins.to = t.block;
    ins.other = f.block;
    ins.vacantAtTo = envT.vacant;
    ins.vacantAtOther = envF.vacant;
    this.arrive(t, envT);
    this.arrive(f, envF);
    this.dead = true;
  }

  /** For an edge that an instruction other than `Jmp` and `Br` makes. */
  edge(t: Target, env: Env): Block {
    this.arrive(t, env);
    return t.block;
  }

  copyToken(into: Block, token: i32, from: i32): void {
    const ins = new Ins(Op.FactDef, 0);
    ins.token = token;
    ins.source = from;
    if (into.ended()) into.ins.splice(into.ins.length - 1, 0, ins);
    else into.ins.push(ins);
  }

  private merged(t: Target): Env {
    if (t.envs.length === 1) return t.envs[0].clone();
    const env = new Env();
    for (const [key, first] of t.envs[0].map) {
      let type = first.type;
      let same = true;
      let all = true;
      for (const e of t.envs) {
        const n = e.map.get(key);
        if (n === undefined) {
          all = false;
          break;
        }
        type = this.ts.union2(type, n.type);
        same &&= n.token === first.token;
      }
      if (!all) continue;
      let token = first.token;
      if (!same) {
        token = this.fn.tokens++;
        for (let i = 0; i < t.envs.length; i++) this.copyToken(t.froms[i], token, t.envs[i].map.get(key)!.token);
      }
      env.map.set(key, new Narrow(type, token));
    }
    return env;
  }

  /** Goes on at `t`. False if nothing jumps there. */
  start(t: Target): boolean {
    this.place(t.block);
    this.dead = t.froms.length === 0;
    if (!this.dead) this.env = this.merged(t);
    return !this.dead;
  }

  /** Goes on at a block that exceptions arrive at. */
  startHandler(b: Block, env: Env): void {
    this.place(b);
    b.cold = true;
    this.dead = false;
    this.env = env;
  }

  arm(j: Join, val: Val): void {
    if (!this.dead && val.type.kind === TK.Never) (this.emit(Op.Trap, val.pos).name = "there is no such value"), this.die();
    if (this.dead) return;
    j.arms.push(new Arm(this.cur, this.env, val));
    this.dead = true;
  }

  /** `made` takes the place of `val`, which nothing may use after that. */
  private insteadOf(val: Val, made: Val): Val {
    if (this.module.isUsual && this.p.guest === null && this.isFresh(val) && val.v!.kind === VK.Temp && made.v !== null && made.v !== val.v && !this.ts.holdsView(made.type) && !this.dead) this.emit(Op.Drop, val.pos).a = val.v;
    return made;
  }

  isFresh(val: Val): boolean {
    return val.v !== null && !this.ts.isCopy(val.type);
  }

  /** As the ordinary module keeps it, if that has room for nothing */
  protected roomier(holder: Type): Type {
    const wide = this.module.isUsual && this.p.guest === null && this.ts.guesses!.roomy.size > 0 ? this.p.inside(this.p.placed(holder)) : holder;
    return this.p.isRoomy(wide) ? wide : holder;
  }

  finish(j: Join, expected: Type | null, want: Want, pos: i32): Val {
    const after = this.target();
    let own = want === Want.Own;
    if (want === Want.Auto) {
      own = j.arms.every(a => this.isFresh(a.val) || (this.ts.isCopy(a.val.type) && !this.ts.holdsView(a.val.type)));
    }
    let type = this.ts.never;
    for (const a of j.arms) {
      if (a.val.clo === null && this.isClassName(a.val.type) && j.arms.some(other => other.val.type !== a.val.type)) {
        this.cur = a.block;
        this.dead = false;
        const meta = this.metaValue(a.val.type.sym!, pos);
        a.val.v = meta.v;
        a.val.type = meta.type;
      }
      if (a.val.clo !== null || a.val.bigLiteral) {
        this.cur = a.block;
        const v = a.val.clo !== null ? this.closureValue(a.val, expected) : this.coerce(a.val, expected ?? this.ts.u64);
        a.val.clo = null;
        a.val.bigLiteral = false;
        a.val.v = v;
        a.val.type = v.type;
      }
      const kept = j.arms.length > 1 && a.val.type.kind === TK.Array && this.isFresh(a.val) ? this.roomier(a.val.type) : a.val.type;
      type = this.ts.union2(type, own ? this.ts.owned(kept) : this.ts.borrowed(kept));
    }
    if (expected !== null && ((own && this.ts.holdsView(expected)) || expected.lasts || expected.members.some(m => m.lasts))) type = expected;
    if (expected !== null && this.indirectMember(type) !== null && !(this.module.isUsual && this.ts.nonNullish(expected).isNumber())) {
      const form = own ? expected : this.ts.borrowed(expected);
      if (!this.ts.isSubtype(type, form)) type = form;
    }
    if (expected !== null && !this.ts.isSubtype(type, expected) && ((this.p.isMixed && expected.kind === TK.Any) || j.arms.every(a => this.goesInto(a.val, expected)))) type = expected;
    const result = this.temp(type);
    for (const a of j.arms) {
      this.cur = a.block;
      this.env = a.env;
      this.dead = false;
      const v = this.coerce(a.val, type);
      if (!type.isUnit()) this.mov(result, v, pos);
      this.jump(after, pos);
    }
    this.start(after);
    return type.isSingleton() ? this.value(this.singleton(type), pos) : this.fresh(result, pos);
  }

  // ── reading ──

  useFact(val: Val): void {
    const n = val.narrow;
    if (n !== null && n.token >= 0) this.emit(Op.FactUse, val.pos).token = n.token;
  }

  /** The value, or a view of it. */
  rvalue(val: Val): Var {
    if (val.clo !== null) return this.closureValue(val, null);
    if (val.bigLiteral) return this.coerce(val, this.ts.u64);
    const direct = val.v;
    if (direct !== null && this.ts.isCopy(direct.type)) return direct;
    return this.isLate(val) ? (val.pinned ??= this.atBirth<Var>(val, () => this.read(val))) : this.read(val);
  }

  private read(val: Val): Var {
    const place = val.place ?? this.varPlace(val.v!);
    this.useFact(val);
    const want = this.ts.borrowed(val.type);
    if (want.isSingleton()) return this.singleton(want);
    let v: Var;
    if (!this.ts.isCopy(place.type)) {
      if (this.ts.isShelf(place.type) && !this.isPut(val)) this.fail("move-from-view", "What is in this array may be pinned. Get at the array through a Pinned", val.pos);
      const ins = this.emitTo(Op.Borrow, this.isPut(val) ? want : this.ts.borrowed(place.type), val.pos);
      ins.place = place;
      v = ins.dst!;
    } else if (place.isVar() && place.base.kind !== VK.Global) {
      v = place.base;
      if (val.binding !== null && val.binding.assigned && want === v.type) {
        v = this.temp(want);
        this.mov(v, place.base, val.pos);
      }
    } else {
      const ins = this.emitTo(Op.Load, place.type, val.pos);
      ins.place = place;
      v = ins.dst!;
    }
    return v.type === want ? v : this.asNarrowed(v, want, place, val.pos);
  }

  /** What is in the heap is tested again, unless all that can be wrong is a small number in place of an address. */
  private asNarrowed(v: Var, to: Type, place: Place, pos: i32): Var {
    const ts = this.ts, boxed = ts.filter(v.type, m => m.kind === TK.Ref && m.elem!.kind === TK.Union && ts.isCopy(to) && ts.isSubtype(to, m.elem!));
    if (boxed.kind === TK.Ref) {
      const view = v.type === boxed ? v : this.asNarrowed(v, boxed, place, pos), whole = this.emitTo(Op.Load, boxed.elem!, pos);
      whole.place = new Place(view, true, [], boxed.elem!);
      return boxed.elem === to ? whole.dst! : this.asNarrowed(whole.dst!, to, place, pos);
    }
    const isWord = v.type.isBoxed() || (v.type.kind === TK.Union && v.type.rep === Rep.Ptr);
    const takesSmall = ts.filter(to, m => m.kind === TK.Int && (m.lo > 0 || m.hi < 10)).kind === TK.Never;
    const lacksUnits = isWord && takesSmall && ts.isSubtype(ts.filter(v.type, m => !m.isUnit()), to);
    const guards = !place.isInVariable(place.projs.length) && !lacksUnits && !ts.isSubtype(v.type, to);
    const result = this.conv(v, to, guards, pos);
    this.cur.last().guards = guards;
    return result;
  }

  /** The value itself. Where it was is empty afterwards. */
  consume(val: Val): Var {
    if (this.ts.isCopy(val.type)) return this.rvalue(val);
    const v = this.consumeAsItIs(val);
    return v.type.has(TK.Box) ? this.convert(v, val.type, How.Implicit, val.pos) : v;
  }

  /** What is in a box stays there. */
  private consumeAsItIs(val: Val): Var {
    const place = val.place;
    if (place === null) return val.v!;
    return this.isLate(val) ? this.atBirth(val, () => this.take(val, place)) : this.take(val, place);
  }

  private take(val: Val, place: Place): Var {
    this.useFact(val);
    if (place.isVar() && place.base.kind !== VK.Global && place.type === val.type) {
      return val.binding?.assigned === true ? this.duplicate(place.base, val.pos) : place.base;
    }
    if (place.mayBePut(this.ts)) this.cannotTake(val, place.type);
    const field = place.projs.at(-1)?.field ?? null;
    if (mayLodge(field) && field!.owner !== this.site.self) this.fail("class", "Only its class takes a Lodging list out of the field", val.pos);
    const ins = this.emitTo(Op.MoveOut, place.type, val.pos);
    ins.place = place;
    return place.type === val.type ? ins.dst! : this.asNarrowed(ins.dst!, this.ts.boxedLike(val.type, place.type), place, val.pos);
  }

  /** What fields and elements are found in. */
  aggregate(val: Val): Place {
    const t = val.type;
    let place = val.place;
    const isFar = place !== null && place.projs.length > MOST_STEPS - 4;
    if (this.isPut(val) && !this.isLate(val) && !isFar) return place!;
    if (t.kind === TK.Ref || t.isCell()) {
      let v: Var;
      if (place !== null && place.isVar() && place.base.kind !== VK.Global && place.type === t && !this.isLate(val)) v = place.base;
      else v = this.rvalue(val);
      place = new Place(v, true, [], t.kind === TK.Ref ? t.elem! : t);
      if (t.kind === TK.Class && t.cls!.transparent) place = this.fieldPlace(place, t.cls!.fields[0]);
    } else if (place === null) {
      place = this.varPlace(val.v!);
    } else if (place.type !== t || this.isLate(val) || isFar) {
      const v = this.rvalue(val);
      place = v.type.kind === TK.Ref ? new Place(v, true, [], v.type.elem!) : this.varPlace(v);
    }
    while (place.type.kind === TK.Box) place = place.extend(new Proj(PK.Unbox, null, null, place.type, place.type.elem!));
    return place;
  }

  /** The type in which members are looked up. */
  shapeOf(t: Type): Type {
    let s = t;
    for (;;) {
      if (s.kind === TK.Ref || s.kind === TK.Box) s = s.elem!;
      else if (s.kind === TK.Class && s.cls!.transparent) s = s.cls!.fields[0].type;
      else return s;
    }
  }

  /** For a field that takes no room. */
  touchDeclaration(decl: Node, name: string, sets: boolean, pos: i32): void {
    if (this.dead) return;
    const ins = this.emit(Op.Touch, pos);
    ins.place = this.varPlace(this.p.flagOf(decl, name));
    ins.token = ins.place.base.index;
    ins.init = sets;
  }

  passGate(pos: i32): void {
    const ins = this.emit(Op.Call, pos);
    ins.fn = this.p.allPieces;
    ins.args = [this.p.constant(this.ts.i32, this.p.gates++, "")];
  }

  touchField(of: Place, f: Field, sets: boolean, pos: i32): void {
    if (f.owner.sym === null || !of.deref || of.projs.length > 0 || this.dead) return;
    const ins = this.emit(Op.Touch, pos);
    ins.a = of.base;
    ins.token = f.key;
    ins.init = sets;
  }

  private noteMember(name: string, v: Var): void {
    const made = v.kind !== VK.Temp ? [] : this.fn.blocks.flatMap(b => b.ins.filter(ins => ins.dst === v)), ins = made.length === 1 ? made[0] : null, cell = v.cell ?? (ins?.op === Op.New ? v.type.cls : null), g = this.ts.guesses!;
    if (cell?.isClosure === true) this.p.members.get(name)!.add(cell!);
    else if (ins?.op === Op.Conv || ins?.op === Op.Mov) this.noteMember(name, ins!.a!);
    else if (!v.type.isUnit() && !(ins?.op === Op.Load && ins!.place!.projs.at(-1)?.field?.name === name) && !g.literal.has("open " + name)) g.literal.add("open " + name), (g.hasNewBearers = true);
  }

  store(place: Place, v: Var, init: boolean, pos: i32): void {
    const only = place.type.isSingleton() && place.projs.length === 1 ? place.projs[0].field : null;
    if (only !== null) this.touchField(new Place(place.base, place.deref, [], only.owner.type!), only, true, pos);
    if (place.type.isSingleton()) return;
    if (place.isVar()) place.base.writes++;
    else if (this.p.members.size > 0 && place.type.has(TK.Fn) && this.p.members.has(place.projs.at(-1)?.field?.name ?? "")) this.noteMember(place.projs.at(-1)!.field!.name, v);
    if (!this.ts.isCopy(place.type)) {
      const ins = this.emit(Op.MoveIn, pos);
      ins.place = place;
      ins.a = v;
      ins.init = init;
    } else if (place.isVar() && place.base.kind !== VK.Global) {
      this.mov(place.base, v, pos);
    } else {
      const ins = this.emit(Op.Store, pos);
      ins.place = place;
      ins.a = v;
      ins.init = init;
    }
  }

  allocate(c: ClassInfo, tail: Var | null, pos: i32): Var {
    this.instantiate(c);
    const ins = this.emitTo(Op.New, c.type!, pos);
    ins.a = tail;
    return ins.dst!;
  }

  /** Also in the parts of the library that do not know of it */
  get doubtsFlags(): boolean {
    return this.p.usual !== null && this.p.guest === null && (this.module.isLib || !this.module.isOwn);
  }

  get servesUsual(): boolean {
    return this.p.usual !== null && this.p.guest === null && (this.module.seesMore || this.module.isLib);
  }

  /** Where the statement at the top of the module is, or -1 */
  spot = -1;

  /** The types that have been written here do not count. */
  get isErased(): boolean {
    return this.isUntyped && (this.fn.name.startsWith("%invoke ") || this.p.isErasedAt(this.module, this.spot < 0 ? this.fn.pos : this.spot));
  }

  /** An object as JavaScript has it */
  isOpenRecord(t: Type): boolean {
    const c = this.shapeOf(t).cls;
    return this.p.isUntyped && this.p.isRecordClass(c) && c!.targs[0].kind === TK.Any;
  }

  get isUntyped(): boolean {
    return this.p.isUntyped && this.module.isUsual && !this.writesOptions;
  }

  /** The library goes by their types. */
  writesOptions = false;

  // ── conversion ──

  private indirectMember(to: Type): Type | null {
    if (to.kind === TK.Box || (to.kind === TK.Class && to.cls!.transparent)) return to;
    if (to.kind !== TK.Union) return null;
    for (const m of to.members) if (m.kind !== TK.Union && this.indirectMember(m) !== null) return m;
    return null;
  }

  cellFor(from: Type, to: Type): Type | null {
    return to.members.find(m => m.cls?.transparent === true && this.ts.isSubtype(this.ts.owned(from), m.cls!.fields[0].type)) ?? this.indirectMember(to);
  }

  /** What has just been made, where an ordinary module keeps it */
  putAway(val: Val, expected: Type | null): Val {
    const all = this.module.isOrdinary && val.clo === null ? this.p.placed(val.type, true) : val.type, to = all.kind === TK.Union && val.type.kind !== TK.Union ? (this.cellFor(val.type, all) ?? val.type) : all;
    if (to === val.type || this.dead || (expected !== null && this.ts.isSubtype(this.ts.owned(val.type), this.ts.owned(expected)))) return val;
    return this.value(this.coerce(val, to), val.pos);
  }

  /** Whether it is a `to`, or new and what the `Gc` in `to` holds */
  private goesInto(val: Val, to: Type): boolean {
    const cell = this.cellFor(val.type, to);
    if (cell === null || cell.kind === TK.Box || !this.ts.isCopy(to)) return false;
    return this.ts.isSubtype(val.type, to) || (this.isFresh(val) && this.ts.isSubtype(val.type, cell.cls!.fields[0].type));
  }

  private cannotTake(val: Val, to: Type): Var {
    const b = val.binding;
    if (b !== null && b.decl !== null && !b.owner!.learned.moved.has(b.decl) && (b.fromPlace || b.owner!.learned.viewed.has(b.decl))) {
      this.restart(b, b.owner!.learned.moved);
    }
    this.p.blame(val.type);
    this.failLater("move-from-view", "This is a view of a " + this.ts.owned(val.type).toString() + " that something else owns, and " + to.toString() + " needs an owner", val.pos);
    return this.temp(to);
  }

  /** `val` as an operand of type `to`, moved if `to` owns and viewed if not. */
  coerce(val: Val, to: Type): Var {
    return this.coerceHow(val, to, How.Implicit);
  }

  /** In a guest: what a value becomes on its way to JavaScript or from there. */
  abstract crossed(val: Val, to: Type, how: How): Var | null;
  abstract classOutOf(v: Var, to: Type, pos: i32): Var;

  coerceHow(val: Val, to: Type, how: How): Var {
    const ts = this.ts;
    const crossed = this.p.guest === null ? null : this.crossed(val, to, how);
    if (crossed !== null) return crossed;
    if (val.clo !== null) return this.convert(this.closureValue(val, to), to, how, val.pos);
    if (val.told !== null && how === How.Implicit && !this.ts.isSubtype(val.type, to) && this.ts.isSubtype(val.told, to)) return this.coerceHow(this.asMeant(val, to), to, how);
    if (val.bigLiteral) {
      const word = to.member(TK.I64) ?? to.member(TK.U64);
      if (word === null) this.fail("type", "This literal needs the type i64 or u64", val.pos);
      return this.convert(this.p.word(word, val.v!.str, val.wraps, this.module, val.pos), to, how, val.pos);
    }
    const from = val.type;
    if (val.isAbsent && !ts.isSubtype(from, to)) return (this.emit(Op.Trap, val.pos).name = "there is no such member"), this.die(), this.temp(to);
    if (from === to) return this.consume(val);
    if (val.isSure && val.unseen !== null && to.kind !== TK.Any && !ts.isSubtype(val.unseen, to)) {
      this.mustBeWaived(val);
      if (how !== How.Cast) return this.coerceHow(this.seen(val, to), to, how);
    }
    if (this.isClassName(from) && !to.members.includes(from)) return this.coerceHow(this.metaValue(from.sym!, val.pos), to, how);
    if (to.has(TK.Fn) && this.shapeOf(from).cls?.field("()") != null && !ts.isSubtype(ts.owned(from), to)) {
      this.p.adapted.add(to.member(TK.Fn)!);
      return this.coerceHow(this.member(val, "()", null, val.pos), to, how);
    }
    const wanted = from.kind === TK.Static && from.sym?.module.isLib === true && this.servesUsual ? to.member(TK.Fn) : null;
    if (this.p.isMixed && from.kind === TK.Static && from.sym?.module.isLib === true && (to.kind === TK.Any || (wanted !== null && this.module.isUsual && !val.isOnlyCalled))) this.fail("erased", "'" + from.sym!.name + "' is kept as a value", this.spot > 0 ? this.spot : this.fn.pos > 0 ? this.fn.pos : val.pos);
    if (from.kind === TK.Static && to.kind === TK.Any && this.servesUsual && from.sym?.module.isLib === true && ["String", "Number", "Boolean", "BigInt"].includes(from.sym!.name)) return this.coerceHow(this.callGeneric("$as" + from.sym!.name, [to], [], val.pos), to, how);
    const mayCount = wanted?.required === 0 && wanted!.params.length > 0 && !wanted!.hasRest && this.p.guest === null && ts.guesses?.trims === false;
    if (wanted !== null && (wanted.required > 0 || wanted.params.at(0)?.kind === TK.Any || mayCount) && ["String", "Number", "Boolean", "BigInt"].includes(from.sym!.name)) {
      this.p.adapted.add(wanted);
      if (mayCount && wanted.params[0].kind !== TK.Any) this.p.counted.add(wanted);
      return this.coerceHow(this.callGeneric("$as" + from.sym!.name, [wanted.params[0]], [], val.pos), to, how);
    }
    const other = this.reshaped(val, to);
    if (other !== null) return this.coerceHow(this.insteadOf(val, other), to, how);
    const lists = (this.module.isOrdinary || this.servesUsual) && from.kind === TK.Array && val.place === null ? [ts.nonNullish(to), ...to.members].map(t => this.shapeOf(t)).filter(t => t.kind === TK.Array) : [];
    const list = lists.length === 0 || lists.some(t => t !== lists[0]) ? null : lists[0];
    if (list?.kind === TK.Array && !ts.isSubtype(from, list!) && (ts.isSubtype(from.elem!, list!.elem!) || this.hasMoreRoom(from.elem!, list!.elem!) || ts.isSubtype(this.p.asKept(from.elem!), list!.elem!)) && !ts.sameShape(from, list!)) return this.coerceHow(this.insteadOf(val, this.respread(val, list!)), to, how);
    if (to.kind === TK.Any && from.kind === TK.Array && from.elem!.kind === TK.Never && val.place === null && this.module.isUsual && this.p.guest === null) return this.coerceHow(this.insteadOf(val, this.respread(val, ts.array(to))), to, how);
    const cell = this.indirectMember(ts.boxedLike(ts.owned(from), to)) ?? this.cellFor(from, to);
    if (cell !== null && !ts.isSubtype(from, to)) {
      const inner = cell.kind === TK.Box ? cell.elem! : cell.cls!.fields[0].type;
      if (ts.isSubtype(ts.owned(from), inner)) {
        const content = this.coerce(val, inner);
        if (cell.kind === TK.Box) return this.convert(this.conv(content, cell, false, val.pos), to, how, val.pos);
        const made = this.allocate(cell.cls!, null, val.pos);
        this.store(this.fieldPlace(new Place(made, true, [], cell), cell.cls!.fields[0]), content, true, val.pos);
        return this.convert(made, to, how, val.pos);
      }
    }
    const isLeft = to.has(TK.Slice) && from.kind !== TK.Union && !ts.isSubtype(from, to);
    const part = isLeft ? (to.kind === TK.Union ? to.members.slice() : [to]).find(m => m.lasts && ts.canLeave(ts.owned(from), m)) : undefined;
    if (part !== undefined) return this.convert(this.conv(this.coerce(val, ts.owned(from)), part, false, val.pos), to, how, val.pos);
    const pin = ts.isSubtype(from, to) ? undefined : (to.kind === TK.Union ? to.members.slice() : [to]).find(m => m.isPinned() && ts.isSubtype(ts.owned(from), m.elem!));
    if (pin !== undefined) return this.convert(this.conv(this.coerce(val, ts.box(pin.elem!)), pin, false, val.pos), to, how, val.pos);
    if (from.cls?.isPlaced === true && to.kind === TK.Array && this.module.isLib) return this.coerceHow(this.sliceOf(val), to, how);
    if ((from.kind === TK.Box || (from.kind === TK.Class && from.cls!.transparent)) && !ts.isSubtype(from, to)) {
      if (from.cls?.isPlaced === true && this.module.isOrdinary && to.has(TK.Struct) && ts.isCopy(to)) return this.cannotTake(val, to);
      const twins = from.cls?.isPlaced === true && this.module.isUsual && !this.isFresh(val) && this.p.inside(from).cls?.isTuple === true ? [to, ...to.members].filter(t => this.p.inside(t).cls?.isTuple === true) : [];
      for (const t of twins.length > 0 ? [from, ...twins] : []) this.p.useAsList(this.p.inside(t));
      if (twins.length > 0) this.fail("copy", "A copy of this would be another one", val.pos);
      return this.coerceHow(this.at(this.aggregate(val), val.pos), to, how);
    }
    const homeless = from.kind === TK.Union && this.module.isOrdinary && (this.isFresh(val) || ts.isCopy(from)) && ts.isCopy(to) ? from.members.find(m => (!ts.isCopy(m) || (to.kind !== TK.Any && !ts.isSubtype(m, to) && this.p.isMisplaced(m))) && (to.kind === TK.Any ? this.p.placed(m) : this.cellFor(m, to))?.cls?.isPlaced === true) : undefined;
    if (homeless !== undefined) return this.apart(val.v ?? this.rvalue(val), homeless, part => this.coerceHow(this.fresh(part, val.pos), to, how), to, val.pos);
    if (ts.isCopy(to)) return this.convert(this.rvalue(val), to, how, val.pos);
    if (from.isView() && !ts.isSubtype(from, to)) return this.cannotTake(val, to);
    return this.convert(ts.isCopy(from) ? this.rvalue(val) : this.consumeAsItIs(val), to, how, val.pos);
  }

  private hasMoreRoom(tuple: Type, other: Type): boolean {
    const a = tuple.cls, b = this.shapeOf(other).cls;
    return a?.isTuple === true && b?.isTuple === true && tuple.kind === TK.Struct && a!.fields.length === b!.fields.length && a!.fields.every((f, i) => this.ts.isSubtype(f.type, b!.fields[i].type));
  }

  /** `to` has a member of the union `v` in a box, or without its box. */
  private reboxed(v: Var, to: Type, how: How, pos: i32): Var | null {
    const ts = this.ts, from = v.type;
    const odd = (from.kind === TK.Union ? from.members.slice() : [from]).find(m => !ts.isSubtype(m, to) && (m.kind === TK.Box ? ts.isSubtype(m.elem!, to) : ts.boxedLike(m, to) !== m));
    if (odd === undefined) return null;
    if (odd === from) return this.coerce(this.fresh(v, pos), to);
    return this.apart(v, odd, part => this.convert(part, to, how, pos), to, pos);
  }

  private apart(v: Var, odd: Type, each: (part: Var) => Var, to: Type, pos: i32): Var {
    const ts = this.ts, from = v.type, result = this.temp(to), yes = this.target(), no = this.target(), after = this.target();
    this.branch(this.test(this.rvalue(this.value(v, pos)), ts.borrowed(odd), pos), yes, this.env.clone(), no, this.env.clone(), pos);
    for (const way of [yes, no]) {
      const part = ts.filter(from, m => (m === odd) === (way === yes));
      this.start(way);
      this.mov(result, each(part.isSingleton() ? this.singleton(part) : this.conv(v, part, false, pos)), pos);
      this.jump(after, pos);
    }
    this.start(after);
    return result;
  }

  /** Whether some value of `from` is a value of `to`, and a test can tell. */
  private cannotBe(t: Type): boolean {
    const s = this.shapeOf(t);
    return s.kind === TK.Struct && s.cls!.resolved && s.cls!.fields.some(f => f.type.kind === TK.Never);
  }

  overlaps(from: Type, to: Type): boolean {
    return this.intersect(from, to).kind !== TK.Never;
  }

  private meet(a: Type, b: Type): Type {
    const ts = this.ts;
    if (ts.isSubtype(a, b) || (a.kind === TK.F64 && b === ts.whole)) return a;
    if (a.isRaw) return b.kind === TK.Int ? b : ts.never;
    if (b.lasts && !a.lasts) return ts.never;
    if (ts.isSubtype(b, a)) return a.open !== null ? ts.secret(b) : b;
    if (a.open !== null || b.open !== null) return ts.secret(this.meet(a.open ?? a, b.open ?? b));
    if (a.kind === TK.Int && b.kind === TK.Int && a.lo <= b.hi && b.lo <= a.hi) {
      return ts.range(Math.max(a.lo, b.lo), Math.min(a.hi, b.hi));
    }
    if (a.kind === TK.F64 && b.isNumber()) return b;
    if (a.kind === TK.Iface && b.kind === TK.Class) return b;
    if (a === ts.atom && b.kind === TK.Class && b.cls!.extendsClass(a.cls!)) return b;
    if (a.kind === TK.Str && b.kind === TK.Class && ts.str.cls!.extendsClass(b.cls!)) return a;
    return ts.never;
  }

  intersect(a: Type, b: Type): Type {
    if (a.kind === TK.Union) return this.ts.union(a.members.map(m => this.intersect(m, b)));
    if (b.kind === TK.Union) return this.ts.union(b.members.map(m => this.meet(a, m)));
    return this.meet(a, b);
  }

  /** What is read from begins where the read does. */
  protected ownerAt: i32 = -1;

  protected asOwner(pos: i32, make: () => Val): Val {
    const outer = this.ownerAt;
    this.ownerAt = pos;
    try {
      return make();
    } finally {
      this.ownerAt = outer;
    }
  }

  abstract seen(val: Val, place?: Type): Val;

  mustBeWaived(val: Val): void {
    const why = HAS_BEEN + val.unseen!.toString();
    if (this.ts.guesses?.isWaived(keyOf(this.module.path, val.pos, 0)) === true) return;
    if (this.isTentative()) this.fail("type", why, val.pos);
    this.failLater("type", why, val.pos, true);
  }

  subtract(a: Type, b: Type): Type {
    if (a === this.ts.bool && b.kind === TK.Bool && b.lit) return b === this.ts.yes ? this.ts.no : this.ts.yes;
    if (a.kind === TK.Union) return this.ts.union(a.members.map(m => this.subtract(m, b)));
    return this.ts.isSubtype(a, b) ? this.ts.never : a;
  }

  private fieldwise(v: Var, to: Type, pos: i32): Var | null {
    const from = v.type;
    this.p.resolveClass(to.cls!);
    const isAlike = from.cls!.sym === null && to.cls!.sym === null && from.cls!.isTuple === to.cls!.isTuple;
    if (!this.ts.isCopy(from) || !this.ts.isCopy(to) || !isAlike || from.cls!.fields.length !== to.cls!.fields.length) return null;
    if (to.cls!.fields.some(f => f.type.isSingleton() && from.cls!.field(f.name)?.type.isSingleton() === true && from.cls!.field(f.name)!.type !== f.type)) return null;
    const result = this.temp(to);
    this.emit(Op.Zero, pos).dst = result;
    for (const f of to.cls!.fields) {
      const g = from.cls!.field(f.name);
      if (g === null || (g.optional && !f.optional)) return null;
      const part = this.coerce(this.at(this.fieldPlace(this.varPlace(v), g), pos), this.ts.fieldType(to, f));
      this.store(this.fieldPlace(this.varPlace(result), f), part, true, pos);
    }
    return result;
  }

  mustHide(from: Type, to: Type, pos: i32): void {
    const leaks = this.ts.upgraded(to, from) !== to || (from.open !== null && !this.ts.holdsSecret(to));
    if (leaks) this.fail("secret", from.toString() + " is not assignable to " + to.toString() + " without declassify", pos);
  }

  /** The units of a string are the string itself here, and another object in JavaScript. */
  mustNotMix(a: Type, b: Type, pos: i32): void {
    if (this.module.isLib || !(b.kind === TK.Any || b.has(TK.Str))) return;
    if (this.isUnits(a) || a.members.some(m => this.isUnits(m))) this.fail("type", "The units of a string cannot be where strings are", pos);
  }

  isUnits(t: Type): boolean {
    return t.kind === TK.Class && t.cls!.extendsClass(this.ts.str.cls!);
  }

  /** Both are a `Cpu` of the same width. */
  provesMore(from: Type, to: Type): boolean {
    const a = from.cls;
    const b = to.cls;
    return a !== null && b !== null && a.cpu >= 0 && b.cpu >= 0 && a.targs[0] === b.targs[0] && (b.cpu & ~a.cpu) === 0;
  }

  private supposed(v: Var, to: Type, site: string, pos: i32): Var {
    const guesses = this.ts.guesses!, number = v.type.kind === TK.Any || v.type === this.ts.mostly ? this.conv(v, this.ts.f64, v.type.kind === TK.Any, pos) : v;
    let m = this.module, at = pos;
    for (let f = this.fn; !m.isUsual && f.from !== null; f = f.from) (m = f.from.module), (at = f.fromPos);
    const range = (site.startsWith(PARSED) ? !this.ts.isSubtype(to, this.ts.i32) : guesses.large.has(site)) ? this.ts.range(-STAMPS, STAMPS - 1) : this.ts.i32;
    if (this.p.lessons?.hasFailed(m, at, this.ts.f64, range) === true) {
      guesses.doubtful.add(site.startsWith(PARSED) ? PARSED : site);
      this.fail("zero", "This has not been an integer", pos);
    }
    const whole = this.conv(this.rvalue(this.callGeneric("$unlessMinusZero", [], [this.value(number, pos)], pos)), range, true, at);
    const test = this.cur.last();
    test.name = "sign";
    test.module = m;
    return this.conv(whole, to, to.kind === TK.Int, pos);
  }

  convert(v: Var, to: Type, how: How, pos: i32): Var {
    const ts = this.ts;
    const from = v.type;
    if (from === to) return v;
    if (this.p.differInHoles(from, to)) (ts.guesses!.hasNewBearers ||= this.p.spreadHoles()), this.fail("unsupported", "This may have holes", pos);
    if (this.provesMore(from, to)) return this.emitTo(Op.Zero, to, pos).dst!;
    if (this.p.mixesOpen && this.isUnproven(from, to, how, pos)) return this.temp(to);
    if (ts.guesses?.stage === Stage.Use && ts.guesses!.supposed.size > 0 && (from.kind === TK.Any || from.kind === TK.F64) && to.isNumber()) {
      const site = siteOf(this.fn, this.module, this.here(pos));
      if (site.startsWith(PARSED) ? to.kind === TK.Int : ts.guesses!.supposed.has(site)) return this.supposed(v, to, site, pos);
    }
    if (from.kind === TK.Never && !this.dead) (this.emit(Op.Trap, pos).name = "there is no such value"), this.die();
    if (from.kind === TK.Never) return this.temp(to);
    if (this.p.isMixed && (from.kind === TK.Any || (to.kind === TK.Any && !(this.module.isLib && from.cls?.sym?.name === "Generator" && !this.fn.name.startsWith("$Held")))) && this.p.opensUp(to.kind === TK.Any ? from : to)) return this.failLater("type", from.toString() + " meets " + to.toString(), pos, true), this.temp(to);
    this.mustNotMix(from, to, pos);
    this.mustNotMix(to, from, pos);
    if (to.kind === TK.Any && this.servesUsual && this.fn.name !== "$identityOf" && [from, ...from.members].some(t => t.cls?.isMeta === true)) return this.convert(this.standIn(v, to, pos)!, to, how, pos);
    if (from.kind === TK.Any && how === How.Cast && this.module.isUsual && this.p.guest === null && ts.nonNullish(to).cls?.isMeta === true) return this.classOutOf(v, to, pos);
    if (to.kind === TK.Any && this.servesUsual && !this.p.isUntyped && this.fn.name !== "$identityOf" && !this.fn.name.endsWith("$face") && [from, ...from.members].some(t => t.cls?.sym === this.p.lib("Promise") && this.p.declarer(t.cls!, "$face") !== null)) return this.standIn(v, to, pos)!;
    const turned = this.p.big !== null && this.servesUsual ? this.bigOrWord(v, to, pos) : null;
    if (turned !== null) return this.convert(turned, to, how, pos);
    if (ts.isSubtype(from, to)) {
      if (v.kind === VK.Const && from.kind === TK.Int && to.isNumber()) return this.p.constant(to, v.num, "");
      if (to.isSingleton()) return this.singleton(to);
      return this.conv(v, to, false, pos);
    }
    const boxed = ts.boxedLike(to, from);
    if (how !== How.Implicit && boxed !== to) return this.convert(this.convert(v, boxed, how, pos), to, How.Implicit, pos);
    if (how === How.Proven) return to.isSingleton() ? this.singleton(to) : this.conv(v, to, false, pos);
    const moved = from.has(TK.Box) || to.has(TK.Box) ? this.reboxed(v, to, how, pos) : null;
    if (moved !== null) return moved;
    this.mustHide(from, to, pos);
    if (to.member(TK.Int)?.enm != null && this.module.isUsual && ts.guesses?.stage !== Stage.Look && [from, ...from.members].some(m => m.isNumber() && m.enm === null) && this.p.opensEnum(to.member(TK.Int)!)) this.fail("type", from.toString() + " may be no " + to.toString(), pos);
    if (from.kind === TK.Int || from === ts.whole) {
      if (to.kind === TK.F32) return this.conv(this.convert(v, ts.range(-16777216, 16777216), how, pos), to, false, pos);
      const int = to.member(TK.Int);
      if (int !== null) {
        if (from.kind === TK.Int && (from.lo > int.hi || from.hi < int.lo)) {
          this.fail("range", from.toString() + " never fits " + int.toString(), pos);
        }
        return this.convert(this.conv(v, int, true, pos), to, how, pos);
      }
    }
    if (this.module.isOrdinary && from.kind === TK.Union && from.members.some(m => this.cannotBe(m))) return this.convert(this.conv(v, ts.filter(from, m => !this.cannotBe(m)), true, pos), to, how, pos);
    const iface = to.member(TK.Iface);
    if (iface !== null) {
      const parts = from.kind === TK.Union ? from.members.slice() : [from];
      if (parts.every(m => m.kind === TK.Class || ts.isSubtype(m, to))) {
        for (const m of parts) if (m.kind === TK.Class && !ts.isSubtype(m, to)) this.implement(m.cls!, iface.cls!, pos);
        const widened = ts.union(parts.map(m => (ts.isSubtype(m, to) ? m : iface)));
        return this.convert(this.conv(v, widened, false, pos), to, how, pos);
      }
    }
    if (from.kind === TK.Struct) {
      for (const m of to.kind === TK.Union ? to.members.slice() : [to]) {
        const made = m.kind === TK.Struct ? this.fieldwise(v, m, pos) : null;
        if (made !== null) return this.convert(made, to, how, pos);
      }
    }
    if (from.kind === TK.Union && from.has(TK.Int) && to.has(TK.Int)) {
      if (ts.isSubtype(ts.filter(from, m => m.kind !== TK.Int), to)) return this.conv(v, to, true, pos);
    }
    if (this.p.lessons?.hasFailed(this.module, pos, from, from.kind === TK.Any || from.kind === TK.F64 || !this.overlaps(from, to) ? to : this.intersect(from, to), pos === this.ownerAt) === true) this.misfits(from, to, pos);
    if (to.kind === TK.F32 && !(from.kind === TK.Union && from.members.includes(to))) this.fail("type", "Use Math.fround to make a f32", pos);
    if (from.kind === TK.Any && to.has(TK.Fn) && this.servesUsual) return this.functionIn(v, to, pos);
    if (how === How.Cast && from.isWord64() && to.isWord64()) return this.conv(v, to, true, pos);
    if (how === How.Cast && from.kind === TK.Str && to.kind === TK.Class && from.cls!.extendsClass(to.cls!)) return this.conv(v, to, false, pos);
    if (this.module.isOrdinary && this.p.takeForMatch(from, to)) this.fail("type", from.toString() + " is taken for " + to.toString(), pos);
    const isPromise = (t: Type): boolean => t.kind === TK.Class && t.cls!.sym === this.p.lib("Promise"), isAwaited = how === How.Cast && this.module.isUsual && this.p.guest === null && [to, ...to.members].some(isPromise);
    if (isAwaited && from.members.some(m => isPromise(m) && !ts.isSubtype(m, to)) && from.members.every(m => isPromise(m) || ts.isSubtype(m, to))) return this.convert(this.standIn(v, to, pos)!, to, how, pos);
    if (from.kind === TK.Any && how === How.Cast && this.servesUsual && this.p.guest === null && !this.p.isUntyped && [to, ...to.members].some(m => isPromise(m) || (this.module.isUsual && m.cls?.sym === this.p.lib("Generator")))) return this.promiseOutOf(v, to, pos);
    const other = how === How.Cast && this.servesUsual && to.has(TK.Fn) && from.members.some(m => m.kind === TK.Fn && !ts.isSubtype(m, to)) ? this.standIn(v, to, pos) : null;
    if (other !== null) return this.convert(other, to, how, pos);
    if (how === How.Cast && from.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.p.isUntyped && this.teaches(() => this.iterates(from, to))) this.failLater("type", "unknown may be another iterable than " + to.toString(), pos, true);
    if (how === How.Cast && this.overlaps(from, to) && !(to.kind === TK.Any && this.module.isUsual && this.p.guest === null)) {
      const common = from.kind === TK.Any || from.kind === TK.F64 ? to : this.intersect(from, to);
      if (common.has(TK.Iface) && !canTell(ts, from, common)) this.fail("type", this.p.because("Nothing tells a " + common.toString() + ". Rule out what else it can be", common), pos);
      return this.convert(this.conv(v, common, true, pos), to, how, pos);
    }
    if (from.has(TK.F64) && to.has(TK.Int) && this.mayBeTaken(from, to, pos)) {
      const taken = this.conv(v, from.kind === TK.F64 ? to.member(TK.Int)! : to, true, pos);
      if (ts.guesses!.stage === Stage.Look) this.cur.last().name = this.isTrying ? "tried" : this.isHoping ? "hoped" : this.countsAs;
      return this.convert(taken, to, how, pos);
    }
    if (from.kind === TK.F64 && to.has(TK.Int) && (this.module.isUsual || (this.module.isLib && this.p.usual !== null))) return this.convert(this.conv(v, to.member(TK.Int)!, true, pos), to, how, pos);
    if (from.kind === TK.F64 && to.has(TK.Int)) {
      this.fail("fraction", "This number may have a fraction. Use Math.trunc, | 0 or a cast to make it " + to.toString(), pos);
    }
    if (from.kind === TK.Any && to.kind === TK.Never && this.module.isUsual && !this.p.isMixed) return (this.emit(Op.Trap, pos).name = "there is no such value"), this.die(), this.temp(to);
    const isNoted = this.teaches(() => {
      if (this.module.isOrdinary && (to.kind === TK.Union ? to.members : [to]).some(m => this.shapeOf(m).kind === TK.Array)) this.p.useAsList(this.shapeOf(from));
      if (this.module.isUsual && this.p.guest === null && this.shapeOf(from).kind === TK.Array) for (const m of to.kind === TK.Union ? to.members : [to]) this.p.useAsList(this.shapeOf(m));
      if (this.module.isUsual && this.p.guest === null) this.iterates(from, to);
      if (this.servesUsual && this.p.guest === null) this.p.fillWith(from, to, this.module, pos);
      if ((this.module.isUsual || this.fn.name.endsWith("$passingOn")) && this.p.guest === null) this.p.makeRoomAmong(from, to);
      if (this.module.isOrdinary) this.p.widenFor(from, to);
      this.p.bear(from, to);
    });
    const instead = this.module.seesMore || ((to.kind === TK.Any || (to.has(TK.Fn) && this.p.guest === null)) && this.servesUsual) ? this.standIn(v, to, pos) : null;
    if (instead !== null) return this.convert(instead, to, how, pos);
    const isTested = how === How.Implicit && this.mayBeTested(from, to, isNoted);
    if (isTested && ts.guesses?.hasNewBearers === true && from.kind === TK.Any && !this.mustStop(pos)) this.p.hints?.askForOpen(this.module, pos);
    if (isTested) return ts.guesses?.hasNewBearers === true ? this.forNow(v, to, pos) : this.convert(v, to, How.Cast, pos);
    const why = this.p.because(from.toString() + " is not assignable to " + to.toString(), from, to), code = to.kind === TK.Any && this.module.seesMore ? "copy" : "type";
    const viewed = this.p.guest === null && this.p.main?.isOrdinary === true ? (this.shapeOf(from).elem?.isView() === true ? this.shapeOf(from).elem : null) : null;
    if (viewed !== null) this.p.blame(viewed);
    const isAsked = !isNoted && from.kind === TK.Any && !this.mustStop(pos) && this.p.hints?.askForOpen(this.module, pos) === true;
    const isFirst = this.fn.diag === null;
    this.failLater(code, why, pos, isNoted || isAsked, this.p.blamed.at(-1) === (viewed ?? (code === "copy" ? from : from.kind === TK.Any && this.fn.optimistic ? to : null)));
    if (isFirst) this.fn.diag!.isAsked = isAsked;
    return this.temp(to);
  }

  private isForNow = false;

  /** The types are about to change, so that nothing is to be learnt from it. */
  private forNow(v: Var, to: Type, pos: i32): Var {
    this.isForNow = true;
    try {
      return this.convert(v, to, How.Cast, pos);
    } finally {
      this.isForNow = false;
    }
  }

  private misfits(from: Type, to: Type, pos: i32): never {
    this.p.widenFor(from, to);
    this.p.bear(from, to);
    this.fail("type", this.p.because(from.toString() + " has not been a " + to.toString(), from, to), pos);
  }

  /** TypeScript has taken it for a `to`. */
  private mayBeTested(from: Type, to: Type, isNoted: boolean): boolean {
    const isObject = (t: Type): boolean => t.kind > TK.Any && t.kind !== TK.Fn && !this.overlaps(t, this.ts.str), all = (t: Type): Type[] => (t.kind === TK.Union ? t.members.slice() : [t]);
    if (!this.module.isLib && all(to).some(isObject) && all(from).some(m => isObject(m) && !this.ts.isSubtype(m, to) && !all(to).every(t => !isObject(t) || this.p.cannotPassFor(m, t)))) return false;
    if (this.p.guest === null && from.members.some(m => m.cls?.sym === this.p.lib("Promise")) && !all(to).some(isObject)) return false;
    const isWider = from.kind === TK.Union || from.kind === TK.Any || from === this.ts.str || from === this.ts.bool || from.kind === TK.Class;
    const isMissed = this.p.missed.has(from) && this.ts.isSubtype(this.ts.filter(from, m => m.kind !== TK.Undef), to);
    const isLoose = from.kind === TK.Any && this.servesUsual;
    return (this.module.seesMore || isMissed || isLoose) && isWider && (this.ts.guesses?.hasNewBearers !== true || (!isNoted && this.p.guest === null && !(all(from).includes(this.ts.str) && all(to).some(t => t.kind === TK.Str && t.lit)))) && this.overlaps(from, to);
  }

  /** What a type parameter stands for differs from one instance to the next. */
  loosened(t: Type, pos: i32, what: int): Type {
    const number = this.ts.guesses === null ? null : (t.member(TK.F64) ?? t.member(TK.Int));
    for (let env: TypeEnv | null = this.site.env; env !== null && number !== null; env = env.parent) for (const bound of env.names.values()) if (bound === number) return this.ts.widen(t);
    return this.p.loosened(t, this.module, this.here(pos), what);
  }

  /** Of a part of what says `as const`: a number that has been computed is no constant. */
  asConstant(t: Type, pos: i32, what: int): Type {
    const g = this.ts.guesses, own = this.ts.owned(t);
    if (g === null || !this.module.isUsual || this.p.guest !== null || !own.isNumber()) return own;
    const isComputed = g.stage === Stage.Use ? g.places.has(keyOf(this.module.path, this.here(pos), what)) : own.guess === null && own.enm === null && !own.isSingleton();
    return isComputed ? this.loosened(own, pos, what) : own;
  }

  /** The last round goes on without the element if the index or the element is a double. */
  isTrying = false;
  /** It may go on in any case. */
  isHoping = false;
  /** `cut`: a fraction is dropped if there may be one. `counted`: and what is out of range is an error that may be caught. */
  countsAs = "taken";

  /** A `number` for an integer. */
  private mayBeTaken(from: Type, to: Type, pos: i32): boolean {
    const guesses = this.ts.guesses, int = to.member(TK.Int)!;
    if (guesses === null || from.hasRaw() || int.enm !== null || !this.ts.isSubtype(this.ts.filter(from, m => m.kind !== TK.F64), to)) return false;
    if (guesses.stage !== Stage.Look) return guesses.taken.has(keyOf(this.module.path, this.here(pos), 0));
    const inferred = int.guess?.root() ?? null;
    if (inferred !== null && !inferred.isWritten) inferred.isNumber = guesses.isBehind = true;
    return inferred?.isWritten === false || this.p.isPlain(this.module) || from.member(TK.F64)!.guess !== null;
  }

  /** What is written as an operation on `number`s, and may leave the integers. */
  isOnDoubles(op: B, pos: i32): boolean {
    const guesses = this.ts.guesses;
    if (guesses === null) return false;
    return guesses.stage === Stage.Look || (guesses.stage === Stage.Plain && this.module.isUsual && this.p.guest === null) ? this.module.hasOnlyNumbers && (op < B.Lt || (op === B.Neg && this.module.isUsual)) : guesses.onDoubles.has(keyOf(this.module.path, this.here(pos), op));
  }

  /** Whether `v` is a value of `t`. */
  test(v: Var, t: Type, pos: i32): Var {
    if (this.ts.isSubtype(v.type, t)) return this.boolean(true);
    if (!this.overlaps(v.type, t)) return this.boolean(false);
    const ins = this.emitTo(Op.Is, this.ts.bool, pos);
    ins.a = v;
    ins.ty = t;
    return ins.dst!;
  }

  // ── narrowing ──

  /** The environment in which the reference `val` is known to be a `t`. */
  narrowed(val: Val, t: Type, token: i32): Env {
    const env = this.env.clone();
    if (val.key !== "" && val.place !== null && !this.isRenamed(val)) {
      const form = this.ts.isCopy(val.place.type) ? t : this.ts.owned(t);
      if (form !== val.place.type && !this.isPut(val)) env.map.set(val.key, new Narrow(form, token));
    }
    const place = val.place ?? (val.v === null ? null : this.varPlace(val.v));
    if (place !== null && this.ts.isLinear(place.type) && !this.ts.isLinear(this.ts.owned(t))) env.vacant = place;
    return env;
  }

  assume(key: string, t: Type): void {
    this.env.map.set(key, new Narrow(t, -1));
  }

  /** Notes that what `val` refers to has been looked at. */
  witness(val: Val): i32 {
    if (val.key === "" || val.deps.length === 0) return -1;
    return this.isLate(val) ? this.atBirth(val, () => this.watch(val.deps, -1, val.pos)) : this.watch(val.deps, -1, val.pos);
  }

  /** After an assignment to `val`. The way to it has to be what it was when it was evaluated. */
  witnessAssigned(val: Val, wasLate: boolean): i32 {
    if (val.deps.length === 0) return -1;
    const way = val.deps.filter(d => d !== val.place);
    if (!wasLate || way.length === 0) return this.watch(val.deps, -1, val.pos);
    const before = this.atBirth(val, () => this.watch(way, -1, val.pos));
    return this.watch([val.place!], before, val.pos);
  }

  /** A token that ends when one of `places` is written, or when the token `source` ends. */
  private watch(places: Place[], source: i32, pos: i32): i32 {
    const token = this.fn.tokens++;
    if (source >= 0) this.copyToken(this.cur, token, source);
    let first = source < 0;
    for (const d of places) {
      const ins = this.emit(Op.FactDef, pos);
      ins.token = token;
      ins.place = d;
      ins.init = first;
      first = false;
    }
    return token;
  }

  /** Branches on whether `val` is a `t`. */
  branchOnType(val: Val, t: Type, yes: Target, no: Target): void {
    const whole = this.asItIs(val, t), v = whole ?? this.rvalue(val), seen = whole === null ? v.type : this.ts.borrowed(val.type);
    const c = this.test(v, whole === null ? t : this.intersect(seen, t), val.pos);
    const token = this.witness(val);
    const envYes = this.narrowed(val, this.intersect(seen, t), token);
    this.branch(c, yes, envYes, no, this.narrowed(val, this.subtract(seen, t), token), val.pos);
  }

  /** A tag is looked at where it is, whatever else is known not to be there: the tests of a `switch` are all about one value. */
  private asItIs(val: Val, t: Type): Var | null {
    const place = val.place, ts = this.ts, seen = ts.borrowed(val.type);
    if (place === null || val.v !== null || val.clo !== null || this.isLate(val) || seen === place.type) return null;
    if (place.type.kind !== TK.Union || place.type.rep !== Rep.Tagged || !ts.isCopy(place.type) || seen.kind !== TK.Union) return null;
    const part = this.intersect(seen, t);
    if (part.kind === TK.Union || !place.type.members.includes(part)) return null;
    this.useFact(val);
    if (place.isVar() && place.base.kind !== VK.Global) return place.base;
    const ins = this.emitTo(Op.Load, place.type, val.pos);
    ins.place = place;
    return ins.dst!;
  }

  /** Runs `each` on `val` as each member of its union type. */
  perMember(val: Val, want: Want, each: (member: Val) => Val): Val {
    const v = this.rvalue(val);
    const j = new Join();
    let rest = v.type;
    for (const m of v.type.kind === TK.Ref ? [v.type] : v.type.members.slice()) {
      const yes = this.target();
      const no = this.target();
      rest = this.subtract(rest, m);
      const c = rest.kind === TK.Never ? this.boolean(true) : this.test(v, m, val.pos);
      this.branch(c, yes, this.env.clone(), no, this.env.clone(), val.pos);
      this.start(yes);
      this.arm(j, each(this.value(this.convert(v, m, How.Proven, val.pos), val.pos)));
      if (!this.start(no)) break;
    }
    return this.finish(j, null, want, val.pos);
  }
}
