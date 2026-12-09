"use dough";
import { COUNT } from "./marks.ts";
import { check } from "dough";
import { F, K, Node, T, isReserved } from "./ast.ts";
import { breathe } from "./breath.ts";
import { Env, How, Restart, Val, Want } from "./builder.ts";
import { Arg, Mode, ParamSpec, Shared, Spec } from "./calls.ts";
import { hasGates, isGate } from "./demand.ts";
import { BK, Binding, Block, CK, Cleanup, Clo, CloProto, Fn, FnState, Module, Op, Place, SK, Scope, Sym, VK, Var, isFixed } from "./ir.ts";
import { isHosted } from "./guest.ts";
import { declaredNames } from "./names.ts";
import { FROZEN, Failure, Program, Site, Wanted, isFunctionConstant, isRef, memberName, parametersOf } from "./program.ts";
import { isPure } from "./plainer.ts";
import { AS_VALUE, BLOCK, IS_PASSED_ON, partsOf } from "./sugar.ts";
import { Stmts } from "./stmts.ts";
import { GIVES_STRAY, MAY_STRAY } from "./strays.ts";
import { Stage, keyOf } from "./surmise.ts";
import { INVOKES } from "./untyped.ts";
import { ClassInfo, Field, TK, Type, TypeEnv } from "./types.ts";

function hasFinally(n: Node): boolean {
  return n.kind !== K.Func && ((n.kind === K.Try && n.d !== null) || partsOf(n).some(hasFinally));
}

function find(p: Program, wanted: Wanted): void {
  for (const f of wanted.fields) {
    const one = new Wanted(f.init!, wanted.at, "field " + f.key);
    find(p, one);
    p.giveType(f, p.tried.get(one.key)!);
    f.isUntold = false;
  }
  if (wanted.fields.length > 0) return;
  p.tried.set(wanted.key, null);
  for (;;) {
    try {
      return void p.tried.set(wanted.key, p.tries!(wanted));
    } catch (e) {
      if (!(e instanceof Wanted)) throw (p.tried.delete(wanted.key), e);
      find(p, e);
    }
  }
}

function buildOnce(p: Program, build: () => void): boolean {
  try {
    build();
    return true;
  } catch (e) {
    if (!(e instanceof Wanted)) throw e;
    find(p, e);
    return false;
  }
}

function attempt(p: Program, fn: Fn): void {
  const place = fn.module.isUsual && fn.pos > 0 ? fn.module.path + fn.pos + ":" + p.lowering.reduce((again: int, it) => again + it.attempts - 1, 0) : "", tries = (p.attempts.get(place) ?? 0) + 1;
  p.attempts.set(place, tries);
  if (place !== "" && tries > 1000) p.fail("closed", "There is no end to the instances of this function", fn.module, fn.pos);
  const queued = p.queue.length, own = fn.module.isOwn && !fn.isOneOfMany && fn.pos > 0 && p.usual !== null && p.guest === null ? fn.module.path + fn.pos : "";
  fn.optimistic ||= p.shelf.optimists.has(own);
  fn.state = FnState.Lowering;
  p.lowering.push(fn);
  for (;;) {
    fn.attempts++;
    fn.params = [];
    fn.vars = [];
    fn.blocks = [];
    fn.tokens = 0;
    p.glances.delete(fn);
    if (fn.infersRet) fn.ret = null;
    if (!p.isUntyped) fn.diag = null;
    try {
      if (buildOnce(p, fn.build!)) break;
    } catch (e) {
      if (e instanceof Restart && e.fn === fn) {
        p.restarts++;
        continue;
      }
      if (e instanceof Failure && !fn.optimistic && e.diag.module === fn.module && e.aboutNarrowing()) {
        fn.optimistic = true;
        if (own !== "") p.shelf.optimists.add(own);
        continue;
      }
      if (e instanceof Failure && fn.isSpare && fn.excuse === null) {
        fn.excuse = e.diag;
        continue;
      }
      if (e instanceof Failure && e.diag.fn === null) e.diag.fn = fn;
      for (const other of p.queue.splice(queued)) if (!other.takes.some(proto => proto.creator === fn)) p.queue.push(other);
      fn.state = e instanceof Failure ? FnState.Queued : FnState.Done;
      fn.blocks = [];
      p.lowering.pop();
      throw e;
    }
  }
  p.lowering.pop();
  fn.state = FnState.Done;
}

/** Lowers `fn` and notes what is wrong with it. */
export function lowerTop(p: Program, fn: Fn): void {
  const blamed = p.blamed.length;
  try {
    fn.diag = null;
    attempt(p, fn);
  } catch (e) {
    if (e instanceof Restart && !p.lowering.includes(e.fn)) return lowerTop(p, e.fn.anchor ?? e.fn);
    if (!(e instanceof Failure)) throw e;
    fn.diag = e.diag;
    if (p.glances.has(fn) && !p.open.has(fn)) p.open.set(fn, p.stateOfClasses());
    e.diag.mayPass = p.blamed.length > blamed;
    fn.state = FnState.Done;
  }
}

/** After it has turned out that some narrowing does not hold. */
export function lowerAgain(p: Program, fn: Fn, callers: (fn: Fn) => Fn[], done: Set<Fn>): void {
  const top = fn.anchor ?? fn;
  if (done.has(top) || top.build === null) return;
  done.add(top);
  const before = top.ret;
  lowerTop(p, top);
  if (top.ret !== before) for (const c of callers(top)) lowerAgain(p, c, callers, done);
}

/** There are more classes or functions than when it went through them, which can change what it returns. */
/** See `KIN` in lib/usual/objects.ts. */
function siteInLibrary(name: string, path: string): int {
  const own = name.slice(name.lastIndexOf(".") + 1);
  if (path.endsWith("/iterators.ts")) return ["map", "filter", "flatMap", "taken", "dropped", "concat"].includes(own) ? -6 : own === "byProtocol" ? -7 : 0;
  if (name.startsWith("Headers.") || name.startsWith("FormData.")) return name.startsWith("Headers.") ? -9 : -10;
  return own === "eachMatch" ? -5 : path.endsWith("/collections.ts") ? -3 : ["/typed.ts", "/methods.ts", "/objects.ts"].some(it => path.endsWith(it)) ? -1 : 0;
}

function catchUp(p: Program, fn: Fn): void {
  const before = fn.ret, callers = (called: Fn): Fn[] => p.fns.left.filter(f => f.build !== null && f.blocks.some(b => b.ins.some(ins => ins.fn === called)));
  lowerTop(p, fn);
  if (fn.ret === before || fn.diag !== null) return;
  const done = new Set<Fn>([fn]);
  for (const c of callers(fn)) lowerAgain(p, c, callers, done);
}

const SETTLED = "heap decimal math simd utf8 descriptor calls sum text search quoted probes weave survey".split(" ");

const MOSTLY = "string number memory primitives node-fs sort map array".split(" ");

/** No guess changes what is in it. */
function isSettled(p: Program, m: Module): boolean {
  return m.isLib ? SETTLED.some(name => m.path.startsWith(p.libDir + "/" + name + ".") || m.path.startsWith(p.libDir + "/" + name + "-")) : m.isOwn;
}

const THROUGH = ["$asMade", "$propertyOfAny", "$setPropertyOfAny"];

function placeOf(fn: Fn): string {
  return fn.module.path + ":" + (fn.pos || fn.name);
}

/** They go through the closures, and bring nothing new. */
const LATEST = new Set<string>("$sortAndName $kindAndName $lengthAndName $lengthOrGuessAndName $textBehind $mustGetAll".split(" "));

export function drain(p: Program, isCalm: boolean = false): void {
  const waiting: Fn[] = [], settled = new Map<Module, boolean>(), putsOff = p.types.guesses?.putsOff === true;
  const mostly = new Set<Module | undefined>(MOSTLY.map(name => p.modules.get(p.libDir + "/" + name + ".ts")));
  const last: Fn[] = [], early = p.shelf.early;
  while (p.queue.length > 0 || last.length > 0) {
    const isLast = p.queue.length === 0, fn = isLast ? last.pop()! : p.queue.pop()!;
    if (fn.state !== FnState.Queued) continue;
    if (!isCalm && p.guest === null && LATEST.has(fn.name)) {
      waiting.push(fn);
      continue;
    }
    if (!isLast && early.size > 0 && (fn.module.isLib ? early.has(placeOf(fn)) : fn.name.startsWith(INVOKES))) {
      last.unshift(fn);
      continue;
    }
    breathe(1 / 16);
    if (!settled.has(fn.module)) settled.set(fn.module, putsOff && isSettled(p, fn.module));
    if (settled.get(fn.module)! || (putsOff && !fn.isOneOfMany && mostly.has(fn.module))) waiting.push(fn);
    else lowerTop(p, fn);
  }
  const hasLatest = !isCalm && p.guest === null && waiting.some(fn => LATEST.has(fn.name));
  for (const fn of waiting) p.queue.push(fn);
  const now = p.open.size === 0 ? 0 : p.stateOfClasses(), missed = [...p.glances].filter(([fn, all]) => fn.build !== null && all.some(g => g.of.kind !== TK.Fn && p.hasMissed(g)));
  const behind = [...new Set<Fn>([...[...p.open].filter(([fn, then]) => then !== now && fn.build !== null).map(([fn]) => fn), ...missed.map(([fn]) => fn)])];
  for (const fn of behind) p.open.delete(fn), p.glances.delete(fn);
  if (p.usual !== null && p.guest === null) for (const fn of behind) early.add(placeOf(fn));
  for (const fn of behind) if (fn.build !== null) breathe(1 / 16), catchUp(p, fn);
  if (behind.length > 0 || hasLatest) return drain(p, behind.length === 0);
  const made = p.openToClosures.size === 0 ? 0 : p.stateOfClosures(), unseen = [...p.glances].filter(([fn, all]) => fn.build !== null && all.some(g => g.of.kind === TK.Fn && p.hasMissed(g)));
  const late = [...new Set<Fn>([...[...p.openToClosures].filter(([fn, then]) => then !== made && fn.build !== null).map(([fn]) => fn), ...unseen.map(([fn]) => fn)])];
  for (const fn of late) p.openToClosures.delete(fn), p.glances.delete(fn);
  if (p.usual !== null && p.guest === null) for (const fn of late) early.add(placeOf(fn));
  for (const fn of late) if (fn.build !== null) catchUp(p, fn);
  if (late.length > 0) drain(p);
}

const BELIEVED = "early hosted door reader offered model js values repeatable rearranging replaceable hot entry".split(" ").map(d => "use " + d);

/** Passes know functions of the library by names that begin with `$`. */
function newFn(p: Program, name: string, m: Module, pos: i32): Fn {
  const fn = new Fn(p.fns.length, m.isLib || !name.includes("$") ? name : name.replaceAll("$", "_"), m, pos);
  p.fns.push(fn);
  return fn;
}

function newPiece(p: Program, name: string, m: Module, pos: i32, build: Own<(fn: Fn) => void>): Fn {
  const fn = newFn(p, name, m, pos);
  fn.ret = p.types.undef;
  fn.isEntry = fn.noinline = fn.cold = true;
  fn.build = () => build(fn);
  return fn;
}

/** It does more than declare a name. */
function acts(top: Node): boolean {
  const s = top.kind === K.ExportDecl || top.kind === K.ExportDefault ? top.a! : top;
  if (s.kind === K.ClassDecl) return s.a!.list.some(m => m.has(F.Static) && (m.flags & (F.Method | F.Getter | F.Setter)) === 0);
  if (s.kind === K.Var) return s.list.length > 1 || s.list[0].a!.kind !== K.Ident;
  return s.kind !== K.FuncDecl && s.kind < K.Import && (s.kind !== K.Expr || s.a!.kind !== K.Str);
}

/** What goes through the classes need not wait until they turn up. */
function meetAgain(p: Program, l: Lowerer): void {
  for (const s of p.isUntyped && p.guest === null ? [p.prelude.get("SuppressedError"), p.modules.get(p.libDir + "/system.ts")?.scope.get("SystemError")] : []) {
    while (s !== undefined && !buildOnce(p, () => l.instantiate(p.classOf(s, []).cls!)));
  }
  for (const met of p.types.guesses?.met.slice() ?? []) {
    try {
      let c = null as ClassInfo | null;
      while (!buildOnce(p, () => void (c = p.metAgain(met))));
      if (c !== null && met.isMade && !c.instantiated) l.instantiate(c), (c.isPresumed = true);
      if (c !== null && met.hasCrossed) p.crossed.add(c);
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
    }
  }
}

export function lowerProgram(p: Program, sh: Shared): void {
  p.tries = ({ n, at }) => {
    const helper = (): Lowerer => new Lowerer(p, sh, new Fn(-1, "", at.module, 0), at.module, at.env, at.self);
    if (n.kind === K.TTypeof) return helper().typeNamed(n);
    if (n.kind === K.TRef) return helper().typeOfItems(at.env.get("%")!);
    let found: Type | null = null;
    while (found === null) found = helper().trialIn(at.self!, n);
    return p.loosened(found, at.module, n.pos, -2);
  };
  const all = (p.allPieces = newPiece(p, "all pieces", p.order[p.order.length - 1], 0, fn => new Lowerer(p, sh, fn, fn.module, p.root, null).callAll(p.order.flatMap(m => m.pieces.slice()))));
  meetAgain(p, new Lowerer(p, sh, new Fn(-1, "", all.module, 0), all.module, p.root, null));
  for (const m of p.order) {
    const fn = newFn(p, "module " + m.path.slice(m.path.lastIndexOf("/") + 1), m, 0);
    fn.ret = p.types.undef;
    fn.isEntry = true;
    fn.build = () => new Lowerer(p, sh, fn, m, p.root, null).moduleBody();
    m.init = fn;
    lowerTop(p, fn);
    for (const piece of m.pieces) lowerTop(p, piece);
  }
  lowerTop(p, all);
  drain(p);
}

/** For what the runtime calls. */
export function libraryEntry(p: Program, sh: Shared, name: string): Fn {
  return entryFor(p, sh, p.lib(name));
}

export function entryFor(p: Program, sh: Shared, s: Sym): Fn {
  const l = new Lowerer(p, sh, new Fn(-1, "", s.module, 0), s.module, p.root, null);
  const spec = new Spec(s.node, s.module, p.root, null, s.name);
  if (!s.module.isLib) spec.proto = l.functionValue(s, null, 0).clo!.proto;
  for (const param of s.node.list) {
    const type = p.paramType(param, l.site);
    spec.params.push(new ParamSpec(Mode.Value, type, isRef(param.c, "Own") && !p.types.isCopy(type)));
  }
  const fn = l.instance(spec);
  fn.isEntry = true;
  return fn;
}

/** The function that returns the door of the guest. */
export function lowerBorder(p: Program, sh: Shared): Fn {
  const g = p.guest!;
  for (let round = 0; ; round++) {
    const state = (): int => g.declared.size + p.classes.filter(c => c.isClosed).length;
    const before = state(), thunks = sh.thunks.size;
    const statics: [Sym, Type][] = [];
    for (const [s, proto] of sh.protos) for (const [key, cell] of sh.thunks) if (key.startsWith(proto.id + ":") && g.modules.includes(s.module)) statics.push([s, cell.fnType!]);
    let name = "";
    while (!buildOnce(p, () => void (name = g.border.entrance(round, statics))));
    const entrance = entryFor(p, sh, p.lib(name));
    drain(p);
    g.declareRelatives();
    if (state() !== before || (round === 0 && sh.thunks.size !== thunks)) continue;
    for (const d of g.border.directs.filter(it => p.prelude.has("$slow" + it.number))) {
      const slow = p.lib("$slow" + d.number), proto = sh.protos.get(slow.module.scope.get(d.door)!);
      const cell = proto === undefined ? undefined : [...sh.thunks].find(([key]) => key.startsWith(proto.id + ":"))?.[1];
      if (cell !== undefined && g.isInUse(slow.module, round)) g.sketch.add(d, cell, entryFor(p, sh, p.lib("$direct" + d.number)), entryFor(p, sh, slow), d.looks ? entryFor(p, sh, p.lib("$looks" + d.number)) : null, d.forFaces === null ? null : entryFor(p, sh, p.lib("$direct" + d.forFaces.number)));
    }
    for (let i = 0; i < g.border.sights.names.length; i++) {
      const name = g.border.sights.names[i], fn = entryFor(p, sh, p.lib(name));
      fn.isEntry = false;
      g.border.sights.fns.set(name, fn);
      drain(p);
    }
    drain(p);
    g.reportShut();
    return entrance;
  }
}

export function serveBorder(p: Program, sh: Shared): void {
  p.guest!.globalOf = s => new Lowerer(p, sh, new Fn(-1, "", s.module, 0), s.module, p.root, null).globalOf(s);
  p.guest!.tries = (decl, at, isMethod, params) => {
    const l = new Lowerer(p, sh, new Fn(-1, "", at.module, 0), at.module, at.env, at.self);
    const spec = new Spec(decl, at.module, at.env, at.self, decl.str);
    if (isMethod) spec.thisType = at.self!.type;
    else if (p.guest!.border.asksForThis(decl, at.module)) spec.thisType = p.types.union2(p.guest!.border.declaredThis(decl, at), p.types.undef);
    for (const t of params) spec.params.push(new ParamSpec(Mode.Value, t, !p.types.isCopy(t)));
    const known = p.fns.length, waiting = p.queue.splice(0);
    const fn = l.instance(spec);
    drain(p);
    p.queue.push(...waiting);
    const wrong = p.fns.slice(known).find(each => each.diag !== null)?.diag ?? fn.diag;
    if (wrong !== null) throw new Failure(wrong);
    if (fn.ret === null) p.hints?.askForResult(at.module, decl);
    if (fn.ret === null) p.fail("infer", "This function needs a return type", at.module, decl.pos);
    return fn.ret;
  };
}

/** It may give what it has got from elsewhere. */
function handsOn(n: Node, isResult: boolean): boolean {
  if (isResult) return n.kind === K.Cond || n.kind === K.Logical ? handsOn(n.b!, true) || (n.c !== null && handsOn(n.c, true)) : [K.Index, K.NonNull, K.Call, K.Dot, K.Ident, K.As, K.OptChain].includes(n.kind);
  return n.kind >= K.Program && n.kind !== K.FuncDecl && [n.a, n.b, n.c, n.d, ...n.list].some(part => part !== null && handsOn(part, n.kind === K.Return));
}

export class Lowerer extends Stmts {
  private readonly globalNames = new Set<string>();

  /** What an async function resolves, or what a generator yields to. */

  private frame: Var | null = null;
  private settles: Type | null = null;

  constructor(
    p: Program,
    readonly sh: Shared,
    fn: Fn,
    module: Module,
    types: TypeEnv,
    cls: ClassInfo | null,
  ) {
    super(p, fn, module, types, cls);
    if (p.mixesOpen && module.isLib) p.passing.envs.set(fn, types);
  }

  shared(): Shared {
    return this.sh;
  }

  lowerNow(fn: Fn): void {
    if (fn.state === FnState.Queued) attempt(this.p, fn);
  }

  instance(spec: Spec): Fn {
    const p = this.p;
    let key = p.idOf(spec.decl) + ":" + p.envKey(spec.env) + ":" + (spec.thisType?.id ?? "") + (spec.thisOwn ? "!" : "");
    for (const s of spec.params) key += "," + s.mode + "." + s.type.id + (s.own ? "!" : "") + (s.isClaimed ? "%" : s.isRemote ? "?" : s.isSure ? "#" : "") + (s.isNaN ? "+" : "") + "." + (s.proto?.id ?? "");
    for (const t of spec.extra) key += "+" + t.id;
    key += ":" + spec.count + ":" + (spec.adapts?.id ?? "") + ":" + (spec.proto?.id ?? "") + ":" + (spec.cell?.id ?? "") + ":" + (spec.result?.id ?? "") + (spec.cls?.isForeign === true ? ":" + spec.cls!.type!.id : "") + (spec.mayLapse ? "?" : "") + (spec.isLooked && this.givesNumber(spec) ? "?" : "") + (spec.isReckoned ? "+" : "") + (spec.isSpare ? "~" : "") + (spec.isTested ? "!" : "");
    const known = p.fnByKey.get(key);
    if (known !== undefined) return known;
    const decl = spec.decl, wrong = p.postponed.find(d => d.module === spec.module && decl.pos <= d.pos && d.pos < decl.end);
    if (wrong !== undefined) throw new Failure(wrong);
    if (spec.module.isForeign || decl.a === null) this.fail("border", "This is JavaScript's. It cannot be used like that", this.callPos);
    const said = spec.result === null && decl.b !== null ? p.resultIn(decl.b, new Site(spec.module, spec.env, spec.cls)) : spec.result;
    const declared = spec.isOpen && spec.result === null && decl.b?.kind === K.TRef && said !== null && this.isPrimitive(said) ? null : said;
    let depth = 0;
    for (let f: Fn | null = this.fn; f !== null && !f.isOnlyInstance; f = f.from) if (f.pos === decl.pos && f.module === spec.module) depth++;
    if (depth > (spec.module.seesMore && !(spec.module.isUsual && p.guest === null) ? 100 : 24) || (depth > 6 && spec.module.isUsual && spec.params.some(s => p.nestingOf(s.type) > 9))) this.sh.endless.add(decl);
    if (this.sh.endless.has(decl)) this.fail("infer", "This asks for more and more instances of this function", this.callPos);
    const fn = newFn(p, spec.name, spec.module, decl.pos);
    for (const proto of [spec.proto, ...spec.params.map(s => s.proto)]) {
      if (proto !== null) fn.takes.push(proto);
      const creator = proto?.creator;
      if (creator != null) fn.anchor = creator.anchor ?? creator;
    }
    fn.isOneOfMany = p.envKey(spec.env) !== p.envKey(p.root) || fn.takes.length > 0 || decl.list.some(it => it.c === null);
    if (p.isUntyped && p.guest === null && spec.module.isLib && this.sh.names.of(decl).used.some(name => THROUGH.includes(name))) p.shelf.early.add(placeOf(fn));
    if (spec.isOpen && !decl.has(F.Async | F.Star)) p.passing.open.add(fn);
    fn.from = this.fn;
    fn.isOnlyInstance = !this.sh.begun.has(decl) && !spec.module.isUsual && !spec.module.isLib && p.envKey(spec.env) === "" && fn.takes.length === 0 && (spec.cls?.targs.length ?? 0) === 0 && spec.params.every(s => s.mode !== Mode.Static) && !decl.list.some(each => isRef(each.c, "Each"));
    this.sh.begun.add(decl);
    fn.arm = spec.module.isLib ? this.armNow || this.fn.arm : "";
    fn.lent = spec.lent.length > 0 || spec.proto === null ? spec.lent.slice() : (spec.proto.creator?.lent.slice() ?? []);
    fn.fromPos = this.callPos;
    fn.isCtor = decl.has(F.Ctor) || (spec.cls !== null && spec.cls.members.get("constructor")?.b === decl);
    if (spec.cls?.isForeign === true && p.constructorOf(spec.cls) === decl) {
      fn.isCtor = false;
      spec.result = spec.cls.type;
    }
    fn.isDispose = spec.name.endsWith("@@dispose");
    fn.cls = spec.cls;
    if (declared !== null || spec.result !== null) fn.ret = declared ?? spec.result;
    else if (fn.isCtor || spec.name.includes(".set ")) fn.ret = p.types.undef;
    else fn.infersRet = true;
    fn.mayLapse = spec.mayLapse;
    fn.passesAs = spec.passesAs;
    fn.isSpare = spec.isSpare;
    fn.givesDouble = spec.proto?.givesDouble === true;
    fn.fillsList = spec.proto?.fillsList === true;
    const mayFindNone = spec.isSpare || (spec.isLooked && this.givesNumber(spec));
    fn.isLooked = mayFindNone || spec.isTested;
    fn.givesRead = decl.has(GIVES_STRAY);
    fn.isReckoned = spec.isReckoned && (declared === null ? fn.infersRet : declared.isNumber());
    const lapses = (fn.isReckoned && declared?.kind === TK.Int) || (spec.mayLapse && spec.result === null && declared?.isCell() === true && p.isUntyped && p.isErasedAt(spec.module, decl.pos) && handsOn(decl.a, decl.has(F.ExprBody))) || (mayFindNone && !this.isTaught && declared?.isNumber() === true) ? p.types.undef : spec.mayLapse && declared !== null && (!declared.isNumber() || fn.isLooked) && !declared.isUnit() ? p.lapsesAt(spec.module, decl.pos, 0, declared) : spec.mayLapse && declared !== null ? p.lapsesAt(spec.module, decl.pos, 6, declared) : p.types.never;
    const none = mayFindNone && declared?.kind === TK.F64 ? p.types.union2(lapses, p.lapsesAt(spec.module, decl.pos, 0, declared!)) : lapses;
    if (none.kind !== TK.Never) (fn.lapses = none), (fn.ret = p.types.union2(declared!, none));
    if (spec.isSpare && declared?.isNumber() === true) (fn.lapses = p.types.union2(lapses, p.types.undef)), (fn.ret = p.types.union2(p.types.f64, fn.lapses!));
    if (decl.b !== null && decl.b.kind === K.TThis && spec.result === null) fn.ret = spec.thisType ?? fn.ret;
    p.fnByKey.set(key, fn);
    if (!decl.has(F.ExprBody) && spec.adapts === null) {
      for (const s of decl.a!.list) {
        if (s.kind !== K.Expr || s.a!.kind !== K.Str) break;
        if (!p.isBelieved(spec.module) && BELIEVED.some(d => s.a!.str.startsWith(d))) p.fail("trusted", "This belongs to the engine", spec.module, s.pos);
        fn.directives.push(s.a!.str);
      }
    }
    fn.hides = spec.hides && !decl.has(F.Async) && !decl.has(F.Star);
    fn.inline = fn.directives.includes("use inline");
    fn.isTable = fn.directives.includes("use table");
    if (spec.proto?.creator?.directives.includes("use gates for arrows") === true) fn.directives.push("use gate");
    if ((isGate(fn) || hasGates(fn)) && fn.directives.length === 1) fn.directives.push("use among threads");
    if (isGate(fn) || hasGates(fn)) fn.directives.push("use standstill");
    if (fn.directives.includes("use standstill")) fn.directives.push("use alone");
    fn.noinline = ["use noinline", "use parallel", "use thread", "use together", "use attempt", "use beside", "use meanwhile", "use alone", "use first", "use shared", "use replaceable"].some(d => fn.directives.includes(d)) || isHosted(fn);
    fn.cold = fn.directives.includes("use cold");
    const sh = this.sh;
    fn.build = () => new Lowerer(p, sh, fn, spec.module, spec.env, spec.cls).functionBody(spec);
    p.fnByKey.set(key, fn);
    p.queue.push(fn);
    return fn;
  }

  // ── parameters ──

  private parameter(type: Type, name: string, own: boolean): Var {
    if (type.isUnit()) return this.singleton(type);
    const v = this.variable(VK.Param, type, name);
    v.own = own;
    v.index = this.fn.params.length;
    this.fn.params.push(v);
    if (own) this.scope.cleanups.push(new Cleanup(CK.Drop, v));
    return v;
  }

  private slotBinding(proto: CloProto, i: int, v: Var, isInCell: boolean = false): Binding {
    const origin = proto.origins[i];
    const kind = isInCell ? BK.Boxed : proto.slotKinds[i];
    const b = new Binding(kind, origin.name, kind === BK.Var ? v.type : origin.type);
    b.v = v;
    v.isAddress = kind === BK.Indirect;
    b.decl = origin.decl;
    b.owner = origin.owner;
    b.key = origin.key;
    b.isConst = origin.isConst;
    b.fieldAt = isInCell ? i : origin.fieldAt;
    b.shared = origin.shared;
    b.assigned = origin.assigned && kind !== BK.Var;
    b.isSnapshot = origin.isSnapshot || (origin.assigned && kind === BK.Var);
    b.inferredInt = origin.inferredInt;
    b.evolves = origin.evolves;
    b.inferredSingle = origin.inferredSingle;
    b.fromPlace = origin.fromPlace;
    b.unseen = origin.unseen;
    b.isRemote = origin.isRemote;
    b.isClaimed = origin.isClaimed;
    b.isSure = origin.isSure;
    return b;
  }

  private slotParameters(proto: CloProto): Clo {
    const clo = new Clo(proto);
    clo.bound = true;
    for (let i = 0; i < proto.origins.length; i++) {
      clo.slots.push(this.slotBinding(proto, i, this.parameter(proto.slotTypes[i], proto.origins[i].name, false)));
    }
    return clo;
  }

  private slotsFromCell(proto: CloProto, cell: ClassInfo): Clo {
    return this.closureIn(proto, this.parameter(cell.type!, "self", false));
  }

  closureIn(proto: CloProto, self: Var): Clo {
    const clo = new Clo(proto);
    clo.bound = true;
    for (let i = 0; i < proto.origins.length; i++) {
      const v = proto.inCell.includes(i) ? self : this.rvalue(this.at(this.fieldPlace(new Place(self, true, [], self.type), self.type.cls!.fields[i]), this.fn.pos));
      clo.slots.push(this.slotBinding(proto, i, v, proto.inCell.includes(i)));
    }
    return clo;
  }

  /** Makes the names of the functions around the closure mean its slots. */
  private seeOuterNames(own: Clo): void {
    const proto = own.proto;
    for (const name of this.sh.names.of(proto.node).used) {
      const b = proto.scope.find(name);
      if (b === null) continue;
      if (isFixed(b)) {
        this.scope.names.set(name, b);
      } else if (b.kind !== BK.Clo) {
        if (!proto.origins.includes(b)) this.fail("tdz", "This function runs before '" + name + "' has a value", proto.node.pos);
        const slot = own.slots[proto.origins.indexOf(b)];
        this.scope.names.set(name, slot);
        const narrow = slot.kind === BK.Indirect && !slot.assigned ? proto.narrowed.get(slot.key) : undefined;
        if (narrow !== undefined) this.assume(slot.key, narrow);
      } else {
        this.bindClosure(b.clo!);
        const inner = new Clo(b.clo!.proto);
        inner.bound = true;
        for (const s of b.clo!.slots) inner.slots.push(own.slots[proto.origins.indexOf(s)]);
        const seen = new Binding(BK.Clo, name, b.type);
        seen.clo = inner;
        seen.decl = b.decl;
        this.scope.names.set(name, seen);
      }
    }
  }

  /** That it has read from a list or the like */
  private givesNumber(spec: Spec): boolean {
    const isOut = (e: Node): boolean => (e.kind === K.As ? isOut(e.a!) : spec.module.open.get(e) === "any");
    const givesAny = (n: Node, isResult: boolean): boolean => (isResult ? isOut(n) : n.kind >= K.Program && n.kind !== K.FuncDecl && partsOf(n).some(part => givesAny(part, n.kind === K.Return)));
    const last = spec.decl.a?.kind === K.Block ? spec.decl.a!.list.at(-1) : undefined, isLeftOpen = last?.kind === K.Switch && last!.list.every(c => c.a !== null);
    const isGiven = spec.decl.b !== null && spec.decl.a !== null && spec.module.open.size > 0 && givesAny(spec.decl.a, spec.decl.has(F.ExprBody));
    return (this.isTaught || spec.decl.has(GIVES_STRAY) || isGiven || (isLeftOpen && (spec.isLiedTo || this.ts.guesses!.untrue.size > 0))) && (spec.decl.b === null || spec.decl.b.kind === K.TRef);
  }

  private declaredType(p: Node): Type | null {
    if (p.c !== null && !isRef(p.c, "Each") && !((isRef(p.c, "Iterable") || isRef(p.c, "ArrayLike")) && this.module.isUsual)) {
      const t = this.p.resolve(p.c, this.site);
      return p.has(F.Optional) ? this.ts.union2(t, this.ts.undef) : t;
    }
    return p.b === null ? null : this.p.typeOfInitializer(p.b, this.site, true);
  }

  private bindParameter(p: Node, s: ParamSpec, v: Var | null, clo: Clo | null): void {
    const name = p.a!.str;
    if (s.mode === Mode.Clo) {
      this.bind(BK.Clo, name, s.type, p, null).clo = clo;
      return;
    }
    if (s.mode === Mode.Static) {
      this.bind(BK.Static, name, s.type, p, this.singleton(s.type));
      return;
    }
    let declared = this.declaredType(p);
    if (isRef(p.c, "Own") && p.has(F.Optional) && this.module.isLib && this.module.seesMore && s.mode === Mode.Value && !s.type.has(TK.Undef) && !this.names.anyAssigned.has(name)) declared = this.p.resolve(p.c!, this.site);
    const written = this.module.isUsual && s.mode === Mode.Value && declared?.kind !== TK.Any ? declared : null;
    const unseen = written === null ? (s.isLeftOut ? this.ts.undef : this.ts.never) : this.ts.filter(s.type, m => m.isNullish() && !written.has(m.kind) && (m.kind === TK.Null || (p.b === null && !p.has(F.Optional))));
    if (unseen.kind !== TK.Never && written !== null) declared = this.ts.union2(written, unseen);
    if (p.c === null && this.module.isLib && this.module.seesMore && s.mode === Mode.Value && !this.ts.isSubtype(this.ts.nonNullish(s.type), declared ?? s.type)) declared = null;
    if (declared !== null && declared.kind === TK.Iface && s.mode === Mode.Value && s.type !== declared) declared = null;
    if (declared !== null && (this.provesMore(s.type, declared) || (declared.cls?.isPlaced === true && s.type.isView()))) declared = null;
    if ((s.type.kind === TK.Fn || (s.type.kind === TK.Any && this.module.isLib)) && this.module.seesMore && !this.names.anyAssigned.has(name)) declared = null;
    if (declared !== null && this.module.isOrdinary && s.mode === Mode.Value && !this.names.anyAssigned.has(name) && (declared.kind === TK.Any || !this.ts.isSubtype(this.ts.nonNullish(s.type), this.ts.borrowed(declared)))) declared = null;
    const isBelow = (t: Type): boolean => [t, ...t.members].every(m => m.kind === TK.Union || m.kind === TK.Class || m.kind === TK.Any || m.isUnit());
    if (declared !== null && this.module.isOrdinary && s.mode === Mode.Value && isBelow(s.type) && isBelow(declared)) declared = this.ts.union([declared, p.b === null ? s.type : this.subtract(s.type, this.ts.undef)]);
    if (declared !== null) declared = this.ts.upgraded(declared, s.type);
    if (declared === null && this.module.isOrdinary && s.mode === Mode.Value && this.ts.isCopy(s.type) && !s.type.isView() && this.p.isMisplaced(s.type)) declared = this.p.placed(s.type);
    let val: Val;
    if (s.mode === Mode.Omitted) {
      val = p.b === null ? this.nothing(p.pos) : this.expr(p.b, declared, Want.Auto);
      if (p.b === null && !this.names.anyAssigned.has(name)) declared = null;
      if (declared !== null && this.module.isOrdinary && !this.names.anyAssigned.has(name) && this.shapeOf(val.type).kind === TK.Array && this.shapeOf(declared).kind === TK.Struct) declared = null;
    } else {
      val = this.value(v!, p.pos);
      if (p.b !== null && (v!.type.has(TK.Undef) || v!.type.kind === TK.Any)) val = this.orDefault(val, p.b);
    }
    if (p.a!.kind !== K.Ident) return this.definePattern(p.a!, val, false);
    if (unseen.kind !== TK.Never) (val.unseen = unseen), (val.isRemote = s.isRemote), (val.isClaimed = s.isClaimed), (val.isSure = s.isSure), (val.isNaN = s.isNaN);
    if (written !== null && declared === null && this.areLiterals(written) && this.isUntrue(val.type, written)) val.told = written;
    const isNarrow = declared === null && p.c === null && this.module.isUsual && this.p.guest === null && val.clo === null && val.type.has(TK.Int) && this.names.anyAssigned.has(name);
    if (isNarrow) return void (this.define(name, p, null, val, false).isConst = false);
    this.boxAhead(name, p);
    const direct = v !== null && val.v === v && !this.fn.learned.unseen.has(p) && !this.fn.learned.boxed.has(p) && !this.fn.learned.floats.has(p) && !this.fn.learned.secrets.has(p);
    if (direct && (declared === null || v!.type === (s.own ? declared : this.ts.borrowed(declared)))) {
      if (v!.kind === VK.Param || !this.names.anyAssigned.has(name)) {
        const b = this.bind(BK.Var, name, v!.type, p, v);
        b.unseen = val.unseen;
        b.isRemote = val.isRemote;
        b.isClaimed = val.isClaimed;
        b.isSure = val.isSure;
        b.isNaN = val.isNaN;
        b.told = val.told;
        return;
      }
    }
    this.define(name, p, declared ?? (val.clo === null ? val.type : null), val, val.clo !== null).isConst = false;
  }

  /** Where it goes on if a parameter of an async function throws */
  private refusal: Block | null = null;
  private refused: Env | null = null;
  private goBack: (() => void) | null = null;

  private parameters(spec: Spec): void {
    if (spec.thisType?.kind === TK.Static) this.bind(BK.Static, "this", spec.thisType!, null, this.singleton(spec.thisType!));
    else if (spec.thisType !== null) this.bind(BK.Var, "this", spec.thisType, null, this.parameter(spec.thisType, "this", spec.thisOwn));
    if (spec.cell !== null) this.seeOuterNames(this.slotsFromCell(spec.proto!, spec.cell));
    else if (spec.proto !== null) this.seeOuterNames(this.slotParameters(spec.proto));
    this.open();
    const params = parametersOf(spec.decl);
    const vars: (Var | null)[] = [];
    const clos: (Clo | null)[] = [];
    for (let i = 0; i < params.length; i++) {
      const s = spec.params[i];
      vars.push(s.mode === Mode.Value ? this.parameter(s.type, params[i].a!.str, s.own) : null);
      clos.push(s.mode === Mode.Clo ? this.slotParameters(s.proto!) : null);
    }
    for (const t of spec.extra) this.parameter(t, "unused", !this.ts.isCopy(t));
    if (spec.count >= 0) this.bind(BK.Static, COUNT, this.number(spec.count).type, null, this.number(spec.count));
    if (spec.thisType === null && spec.proto !== null && this.takesReceiver(spec.proto)) {
      const self = this.rvalue(this.settle(this.receiverFor(spec.proto, this.received(spec.proto, spec.decl.pos))));
      self.name ||= "this";
      this.bind(BK.Var, "this", self.type, null, self);
    }
    if (this.module.isOrdinary && spec.params.some(s => s.mode === Mode.Value && this.ts.owned(s.type).kind === TK.Never)) return void this.trapped("there is no such value", spec.decl.pos);
    const names = new Set<string>();
    for (const p of params) if (params.some(q => q.b !== null)) declaredNames(p, names);
    for (const name of names) this.scope.names.set(name, new Binding(BK.Pending, name, this.ts.never)), (this.scope.names.get(name)!.decl = this.module.isUsual ? spec.decl : null);
    this.binds = spec.decl;
    const outer = this.handler, step = this.refusal !== null && this.isUntyped ? 1 : 0;
    if (this.refusal !== null) (this.refused = this.envAfterThrow(this.names)), (this.goBack = this.depthNow(spec.decl.pos)), (this.handler = this.refusal);
    this.tried += step;
    for (let i = 0; i < params.length; i++) this.bindParameter(params[i], spec.params[i], vars[i], clos[i]);
    this.tried -= step;
    this.handler = outer;
    this.open();
  }

  // ── bodies ──

  resultType(): Type {
    return this.settles ?? this.fn.ret!;
  }

  leave(val: Val | null, pos: i32): void {
    if (this.promise !== null) this.outOfTries(() => this.callMethod(this.value(this.promise!, pos), "$resolve", [val!], pos));
    else if (this.generator !== null) this.callMethod(this.value(this.generator, pos), "$finish", [], pos);
    else if (this.fn.infersRet) return this.arm(this.returns, val!);
    const ins = this.emit(Op.Ret, pos);
    if (!this.fn.ret!.isUnit()) ins.a = val!.v;
    this.dead = true;
  }

  private outermost: Block | null = null;

  private outOfTries(call: () => Val): void {
    const handler = this.handler;
    this.handler = this.outermost;
    call();
    this.handler = handler;
  }

  /** What it returns, once that is what the calls of itself have been taken to give */
  private asAssumed(found: Type): Type {
    const fn = this.fn, leaners = fn.leaners.splice(0);
    if (leaners.length === 0 || this.ts.isSubtype(found, fn.assumed!)) return leaners.length === 0 ? found : fn.assumed!;
    if (this.ts.holdsView(found)) this.p.blame(found);
    const wider = this.ts.union2(fn.assumed!, this.loosened(this.ts.owned(found), fn.pos, -8));
    if (wider === fn.assumed || ++fn.widened > 16) this.fail("infer", "'" + fn.name + "' is recursive, so it needs a return type", fn.pos);
    fn.assumed = wider;
    for (const other of leaners) {
      if (other.state !== FnState.Done) continue;
      other.state = FnState.Queued;
      if (other.infersRet) other.ret = null;
      this.p.queue.push(other);
    }
    throw new Restart(fn);
  }

  private finishBody(pos: i32): void {
    if (!this.dead) {
      const ret = this.fn.infersRet ? this.ts.undef : this.resultType();
      if (this.promise !== null) this.learn(this.ts.undef, ret);
      const isMissing = !this.ts.isSubtype(this.ts.undef, ret);
      if (isMissing && !this.module.isUsual) this.fail("return", "Not every path returns a value", pos);
      if (isMissing && this.lapses(ret) && this.ts.guesses!.hasNewBearers && this.ts.guesses!.stage !== Stage.Look) this.failLater("type", "This may give nothing", pos, true);
      if (isMissing) this.trapped("nothing has been returned", pos);
      else this.forgetResult(pos), this.returnStatement(null, pos);
    }
    this.close(pos);
    if (!this.fn.infersRet) return;
    const found = this.finish(this.returns, null, Want.Auto, pos), kept = this.asAssumed(this.module.isOrdinary ? this.p.placed(found.type) : found.type);
    const result = kept === found.type || this.dead ? found : this.value(this.coerce(found, kept), pos);
    this.fn.ret = result.type;
    if (this.module.seen !== null && this.lowered !== null) this.module.saw(this.lowered!.has(F.Arrow) ? "r" : "R", this.lowered!.pos, this.lowered!.end, result.type, this.site.env, this.site.self);
    if (this.dead) return;
    const ins = this.emit(Op.Ret, pos);
    if (!result.type.isUnit()) ins.a = result.v;
  }

  private body(decl: Node): void {
    if (decl.a?.kind === K.Forgotten) throw new Error("The text of " + this.fn.name + " has been forgotten");
    this.lowered = decl;
    if (decl.has(F.ExprBody)) this.returnStatement(decl.a, decl.a!.pos);
    else this.statements(decl.a!.list);
    this.giveUp();
    this.finishBody(decl.end - 1);
  }

  functionBody(spec: Spec): void {
    const decl = spec.decl;
    this.names = this.sh.names.of(decl);
    this.bodyScope = this.scope;
    if (spec.adapts !== null) return this.passOn(spec, spec.adapts);
    const rejects = decl.has(F.Async) && !decl.has(F.Star) && this.module.isUsual && decl.list.some(p => (p.b !== null && p.b.kind !== K.Ident && !isPure(p.b, this.module.src, () => true)) || ((this.isUntyped || this.p.guest !== null || this.isWatched()) && (p.a!.kind === K.ArrayPat || p.a!.kind === K.ObjectPat)));
    if (rejects) this.refusal = this.newBlock();
    this.parameters(spec);
    if (this.fn.excuse !== null && !this.dead) this.trapped("index out of bounds", decl.pos);
    if (this.dead && this.refused === null) return void (this.fn.ret ??= this.ts.never);
    if (isGate(this.fn)) this.passGate(decl.pos);
    if ((isGate(this.fn) || hasGates(this.fn)) && (decl.has(F.Async) || decl.has(F.Star))) this.fail("gate", "A gate cannot stop and go on", decl.pos);
    if (decl.has(F.Async) || decl.has(F.Star)) return this.startResumable(spec);
    if (this.cls?.isForeign === true && this.p.constructorOf(this.cls) === decl) return this.foreignConstructor(decl);
    if (this.fn.isCtor && this.cls!.tail !== null && this.names.anyAssigned.has(decl.list[this.cls!.tailParam].a!.str)) {
      this.fail("class", "The length of the Tail cannot be assigned", decl.pos);
    }
    if (this.fn.isCtor && this.cls!.base === null) this.initFields(this.cls!, this.fn.params[0]);
    this.body(decl);
  }

  private passOn(spec: Spec, type: Type): void {
    const f = spec.proto === null ? this.value(this.parameter(spec.thisType!, "this", false), this.fn.pos) : new Val(this.staticFunction(), this.fn.pos);
    if (spec.proto === null) f.isExact = true;
    else f.clo = this.slotsFromCell(spec.proto, spec.cell!);
    const args = this.given(type.params.map((t, i) => this.value(this.parameter(t, "", type.own[i] && !this.ts.isCopy(t)), f.pos)));
    if (spec.isIdle) return void this.trapped("nothing calls this", f.pos);
    if (type.hasRest) args[args.length - 1].spreads = true;
    const counts = this.ts.guesses?.trims === true && !type.hasRest && parametersOf(spec.decl).slice(0, args.length).some(p => p.has(F.Rest));
    while (counts && args.length > type.required && this.mayBeNothing(type.params[args.length - 1])) {
      const there = this.target(), missing = this.target();
      this.branchOnType(args[args.length - 1].val!, this.ts.undef, missing, there);
      if (this.start(there)) this.handOn(spec, type, f, args.map(a => new Arg(null, this.value(a.val!.v!, f.pos))));
      this.start(missing);
      args.pop();
    }
    if (spec.sorts) this.sortOut(spec, type, f, args);
    else this.handOn(spec, type, f, args);
  }

  /** Lists that have no type spread. They are only reckoned with if there are some. */
  private sortOut(spec: Spec, type: Type, f: Val, args: Arg[]): void {
    const ts = this.ts, params = parametersOf(spec.decl), pos = f.pos, key = keyOf(spec.module.path, spec.decl.pos, -13);
    const said = args.map((a, i) => (this.isToBeSorted(spec.decl, params.at(i), a.val!.type) ? ts.owned(this.p.resolve(params[i].c!, this.site)) : ts.any));
    const parts = (t: Type): Type[] => (t.kind === TK.Union ? t.members : [t]).map(m => this.p.inside(m)), canBeTold = (t: Type): boolean => t.kind < TK.Any ? !t.lit && t.enm === null : t.kind === TK.Class || t.kind === TK.Struct || t.kind === TK.Array;
    const isList = (t: Type): boolean => (t.kind === TK.Array && t.elem!.kind !== TK.Any) || t.cls?.isTuple === true, holdsLists = said.map(t => parts(t).some(isList) && parts(t).every(m => isList(m) || m.isNullish()));
    const tested = said.map((t, i) => (parts(t).every(canBeTold) ? ts.union([ts.filter(t, m => ts.fitsAny(m)), ...(parts(t).every(m => m.kind <= TK.Str) || params[i].a!.kind !== K.Ident ? [] : [ts.undef, ts.nul])]) : ts.any));
    const open = (a: Arg, i: int): Arg => ((a.val!.staysOpen = a.val!.type.kind === TK.Any && (params.at(i)?.a!.kind !== K.Ident || !this.names.anyAssigned.has(params[i].a!.str))), a);
    const ifAll = (counts: (i: int) => boolean, given: Arg[], then: (sorted: Arg[]) => void): void => {
      const no = this.target(), sorted = given.slice();
      for (const [i, a] of given.entries()) {
        if (tested[i].kind === TK.Any || !counts(i)) continue;
        const yes = this.target();
        this.plainBranch(this.test(a.val!.v!, tested[i], pos), yes, no, pos);
        if (this.start(yes)) sorted[i] = new Arg(null, this.value(this.convert(a.val!.v!, tested[i], How.Proven, pos), pos));
      }
      if (!this.dead) then(sorted);
      this.start(no);
    };
    f.ctx = type;
    const all = args.map(open), isAwake = ts.guesses!.literal.has(key) || !holdsLists.includes(true);
    if (isAwake) ifAll(() => true, all, sorted => this.handOn(spec, type, f, sorted));
    else ifAll(i => holdsLists[i], all, some => (ifAll(i => !holdsLists[i], some, sorted => this.handOn(spec, type, f, sorted)), this.dead ? undefined : this.handOn(spec, type, f, some)));
    if (this.dead) return;
    if (isAwake) return void this.inArm("+" + key, pos, () => (this.handOn(spec, type, f, all), this.nothing(pos)));
    this.p.sorted.set(key, said.filter((_, i) => holdsLists[i]));
    this.trapped("this is not what is declared", pos);
  }

  private handOn(spec: Spec, type: Type, f: Val, args: Arg[]): void {
    const call = new Node(K.Call, f.pos), proto = spec.proto;
    call.flags |= F.Returned;
    this.fn.adapts = true;
    this.passesAs = type;
    const result = this.asCall(call, () => (proto === null ? this.method(f, spec.name.slice(spec.cls!.name.length + 1), args, [], null, f.pos) : this.callValue(f, args, f.pos, this.takesReceiver(proto) ? this.received(proto, f.pos) : null)));
    if (this.dead) return;
    this.fn.drops = type.ret!.kind === TK.Undef && result.type.kind !== TK.Undef;
    const v = type.ret!.kind === TK.Undef ? null : this.coerce(result, type.ret!), kept = v === null || v.type.isUnit() ? null : this.temp(v.type);
    if (kept !== null) this.mov(kept, v!, f.pos);
    this.unwind(null, f.pos);
    this.emit(Op.Ret, f.pos).a = kept;
    this.dead = true;
  }

  /** The object is what `super` makes. */
  private foreignConstructor(decl: Node): void {
    if (!decl.a!.list.some(s => s.a?.kind === K.Call && s.a.a!.kind === K.Super)) this.fail("class", "'super' has to be called by a statement of the constructor", decl.pos);
    this.newTarget = this.fn.params[0];
    this.bodyScope!.names.set("this", new Binding(BK.Pending, "this", this.ts.never));
    this.scopeOfSuper = this.scope;
    this.statements(decl.a!.list);
    if (this.dead) return;
    const self = this.value(this.rvalue(this.self(decl.end)), decl.end);
    this.unwind(null, decl.end);
    this.leave(self, decl.end);
  }

  private scopeOfSuper: Scope | null = null;

  becomes(self: Val, pos: i32): void {
    const c = this.cls!, here = this.scope;
    if (here.parent !== this.scopeOfSuper || this.scope.find("this")!.kind !== BK.Pending) this.fail("class", "'super' has to be called once, by a statement of the constructor", pos);
    if (this.dead) return;
    this.scope = this.bodyScope!;
    this.bind(BK.Var, "this", self.type, null, self.v);
    this.scope = here;
    for (const p of this.p.constructorOf(c).list) if (p.has(F.ParamProp)) this.defineForeign(self, p.a!.str, this.reference(here.find(p.a!.str)!, pos), this.p.typeOfProperty(c, p));
    this.scope = new Scope(this.bodyScope);
    for (const m of c.decl!.list) {
      if (m.kind !== K.Member || m.has(F.Getter | F.Setter | F.Method | F.Static | F.Declare | F.Abstract)) continue;
      const type = m.b === null ? this.ts.any : this.p.typeOfProperty(c, m);
      this.defineForeign(self, memberName(m), m.b === null ? this.nothing(pos) : this.expr(m.b, type, Want.Own), type);
    }
    this.unwind(this.bodyScope, pos);
    this.scope = here;
  }

  private defineClass(s: Sym): void {
    const c = this.p.staticsOf(s), pos = s.node.pos;
    this.callLib(this.p.guest!.border.definition(s), [this.expr(s.node.a!, null, Want.Borrow)], pos);
    this.lexical = c;
    for (const m of s.node.list) {
      if (m.a?.str.startsWith(BLOCK) === true) this.direct(c, "static " + m.a!.str, this.staticVal(s, pos), [], [], null, pos);
      if (!m.has(F.Static) || m.has(F.Method | F.Getter | F.Setter | F.Declare)) continue;
      const type = m.b === null ? this.ts.any : this.p.typeOfProperty(c, m);
      this.defineForeign(this.staticVal(s, pos), memberName(m), m.b === null ? this.nothing(pos) : this.expr(m.b, type, Want.Own), type);
    }
    this.lexical = null;
  }

  initFields(c: ClassInfo, self: Var): void {
    const pos = c.decl!.pos, matters = this.hasMore(self.type) && c.fields.some(f => f.owner === c && !isReserved(f.name));
    if (matters && c.base !== null) this.callLib("$precede", [this.moreOf(this.value(self, pos)), this.value(this.number(c.fields.filter(f => f.owner !== c && !isReserved(f.name) && f.owner.module?.isLib !== true).length), pos)], pos);
    if (c.base?.field(FROZEN) != null && (c.again.size > 0 || c.fields.some(f => f.owner === c && !isReserved(f.name) && !f.name.startsWith("#")))) this.callLib("$mustTakeFields", [this.isShut(this.value(self, pos))], pos);
    const isEmpty = (m: Node): boolean => m.kind === K.Member && m.b === null && !m.has(F.Static | F.Declare | F.Abstract) && c.field(m.a!.str)?.owner.module?.isLib === true;
    const isAgain = (p: Node): boolean => p.has(F.ParamProp) && c.field(p.a!.str)!.owner !== c;
    for (const m of c.module!.isLib ? [] : [...(c.members.get("constructor")?.b!.list.filter(isAgain) ?? []), ...c.decl!.list.filter(isEmpty)]) {
      this.noteFields(c, self, m.pos, m.kind === K.Param);
      this.noteKey(this.value(self, pos), c.field(m.a!.str)!, true);
    }
    const isFirst = this.p.setsIdleFirst(c);
    if (isFirst) this.keepParameters(c, self);
    this.runInitializers(c, self);
    this.noteFields(c, self, Infinity);
    if (matters) this.callLib("$strayIfNew", [this.moreOf(this.value(self, pos))], pos);
    if (!isFirst) this.keepParameters(c, self);
  }

  private keepParameters(c: ClassInfo, self: Var): void {
    if (!this.fn.isCtor || this.fn.isInit || this.cls !== c) return;
    for (const p of c.members.get("constructor")!.b!.list) {
      if (!p.has(F.ParamProp)) continue;
      const f = c.field(p.a!.str)!;
      const place = this.fieldPlace(this.aggregate(this.value(self, p.pos)), f);
      this.store(place, this.coerce(this.reference(this.scope.find(f.name)!, p.pos), place.type), f.owner === c, p.pos);
    }
  }

  /** An error is told how many fields it has at this place in its class. */
  private noteFields(c: ClassInfo, self: Var, before: number, isParameter: boolean = false): void {
    const built = c.field("$built"), pos = c.decl!.pos, isShown = (f: Field): boolean => !isReserved(f.name) && f.owner.module?.isLib !== true;
    if (built === null || !c.fields.some(f => f.owner === c && isShown(f))) return;
    const count = c.fields.filter(f => isShown(f) && (f.owner !== c || (f.isParameter === isParameter ? f.decl!.pos < before : f.isParameter))).length;
    this.store(this.fieldPlace(this.aggregate(this.value(self, pos)), built), this.coerce(this.value(this.number(count), pos), built.type), false, pos);
  }

  private runInitializers(c: ClassInfo, self: Var): void {
    const pos = c.decl!.pos;
    if (!c.fields.some(f => f.owner === c && (f.init !== null || this.beginsUndefined(f))) && c.again.size === 0) return;
    const type = c.isValue ? self.type : c.type!;
    let fn = this.sh.inits.get(type);
    if (fn === undefined) {
      const made = newFn(this.p, c.name + ".init", c.module!, pos);
      made.ret = this.ts.undef;
      made.isCtor = true;
      made.isInit = true;
      made.inline = true;
      made.cls = c;
      const p = this.p;
      const sh = this.sh;
      made.build = () => new Lowerer(p, sh, made, c.module!, c.env, c).initializers(type);
      p.queue.push(made);
      sh.inits.set(type, made);
      fn = made;
    }
    const arg = c.isValue ? self : this.convert(self, c.type!, How.Implicit, pos);
    const ins = this.emit(Op.Call, pos);
    ins.fn = fn;
    ins.args.push(arg);
  }

  initializers(type: Type): void {
    const c = this.cls!;
    const self = this.parameter(type, "this", false);
    this.bind(BK.Var, "this", type, null, self);
    const initOf = (f: Field): Node | null => c.again.get(f) ?? f.init;
    const fields = c.again.size === 0 ? c.fields.slice() : c.fields.slice().sort((a, b) => (initOf(a)?.pos ?? 0) - (initOf(b)?.pos ?? 0));
    const isIdle = (f: Field): boolean => f.init === null || [K.Num, K.Str, K.True, K.False, K.Null].includes(f.init.kind) || (f.init.kind === K.Array && f.init.list.length === 0);
    if (this.p.setsIdleFirst(c)) fields.sort((a, b) => Number(isIdle(b)) - Number(isIdle(a)));
    const early = fields.filter(f => f.owner === c && f.init !== null && this.p.beginsUnset(f));
    for (const f of early) this.store(this.fieldPlace(this.aggregate(this.value(self, this.fn.pos)), f), this.coerce(this.nothing(this.fn.pos), f.type), true, this.fn.pos);
    for (const f of fields) {
      if (!c.again.has(f) && (f.owner !== c || (f.init === null && !this.beginsUndefined(f)) || f.isParameter)) continue;
      const init = initOf(f), pos = init?.pos ?? this.fn.pos;
      this.open();
      const place = this.fieldPlace(this.aggregate(this.value(self, pos)), f);
      if (f.owner !== c) this.noteFields(c, self, pos), this.noteKey(this.value(self, pos), f, true);
      const isLax = init !== null && this.module.isUsual && this.p.guest === null && this.ts.isCopy(place.type) && (this.mayComeOutOfAny(init) || (!place.type.isNumber() && this.mayLack(init)));
      const lax = isLax ? this.orUnseenPart(init!, this.laxly(init!, place.type, Want.Borrow), place.type, true) : null, isRoomy = lax?.unseen == null || this.ts.isSubtype(lax!.unseen!, place.type);
      if (!isRoomy) this.p.lapse(this.p.keyOfLapse(place), lax!.unseen!);
      this.store(place, lax !== null ? this.coerce(isRoomy ? lax : this.seen(lax, place.type), place.type) : init === null ? this.coerce(this.nothing(pos), place.type) : this.operand(init, place.type), f.owner === c && !early.includes(f), pos);
      this.close(pos);
    }
    this.emit(Op.Ret, this.fn.pos);
  }

  private beginsUndefined(f: Field): boolean {
    return f.optional || (f.owner.module!.isUsual && !f.isParameter && (f.type.has(TK.Undef) || f.type.kind === TK.Any));
  }

  // ── functions that stop and go on ──

  private startResumable(spec: Spec): void {
    const decl = spec.decl;
    const pos = decl.pos;
    const ret = this.fn.ret, kind = this.p.lib(!decl.has(F.Async) ? "Generator" : decl.has(F.Star) ? "AsyncGenerator" : "Promise");
    const isVoid = ret !== null && ret.kind === TK.Undef && decl.has(F.Async);
    this.fn.drops = isVoid;
    const declared = decl.b === null || ret === null || ret.cls?.sym === kind ? ret : this.p.resolve(decl.b, this.site);
    const named = [declared, ...(declared?.members.slice() ?? [])].find(t => t?.cls?.sym === kind) ?? null;
    if (named === null && !isVoid && !this.module.seesMore) this.fail("infer", "This function needs a return type", pos);
    const isOpen = named === null && !(isVoid && decl.b === null && !this.module.seesMore);
    const made = named ?? this.p.classOf(kind, [isOpen ? (this.fn.gives ?? this.ts.never) : this.ts.undef]);
    if (isOpen && this.fn.infersRet) this.fn.assumed = made;
    if (this.dead) return this.reject(made, isVoid, pos);
    const handle = this.createWith(made.cls!, [], pos);
    if (decl.has(F.Star) && this.p.words.has("%iterators")) this.callMethod(handle, "$comesFrom", [this.value(this.number(this.module.isUsual ? this.p.idOf(decl) + 1 : siteInLibrary(this.fn.name, this.module.path)), pos)], pos);
    if (decl.has(F.Star) && this.module.isLib && this.p.usual !== null && (this.module.path.endsWith("/typed.ts") || this.module.path.endsWith("/segments.ts") || [-5, -9, -10].includes(siteInLibrary(this.fn.name, this.module.path)))) this.callMethod(handle, "$stayOpen", [], pos);
    const inner = newFn(this.p, this.fn.name + ".resume", this.module, pos);
    inner.resumable = true;
    inner.ret = this.ts.undef;
    inner.anchor = this.fn.anchor ?? this.fn;
    inner.arm = this.fn.arm;
    const seen: Binding[] = [];
    for (let s: Scope | null = this.scope; s !== null; s = s.parent) for (const b of s.names.values()) seen.push(b);
    const passed: Var[] = [handle.v!];
    for (const b of seen) {
      if (isFixed(b)) continue;
      for (const slot of b.kind === BK.Clo ? b.clo!.slots.slice() : [b]) {
        if (this.ts.holdsView(slot.v!.type)) {
          if (slot.kind === BK.Indirect && slot.decl !== null && !this.ts.holdsView(slot.type)) this.restart(slot, slot.owner!.learned.boxed);
          if (slot.type.cls?.module?.isLib === true && slot.type.cls!.isValue) this.p.blameViewsIn(slot.type);
          else this.p.blame(slot.type);
          this.failLater("view-escapes", "This function goes on after its caller has returned, and '" + slot.name + "' is only a view", pos);
        }
        if (slot.isSnapshot) this.restart(slot, slot.owner!.learned.boxed);
        if (!passed.includes(slot.v!)) passed.push(slot.v!);
      }
    }
    const p = this.p;
    const sh = this.sh;
    const types = passed.map(v => v.type);
    const step = decl.has(F.Async) ? this.p.resolve(this.p.lib("$Step").node.a!, new Site(this.p.lib("$Step").module, this.p.root, null)) : this.ts.stepOf(made.cls!.targs[0]);
    const where = seen.map(b => (b.v === null ? -1 : passed.indexOf(b.v)));
    const slotsWhere = seen.map(b => (b.kind === BK.Clo ? b.clo!.slots.map(s => passed.indexOf(s.v!)) : []));
    const learner = isOpen ? this.fn : null;
    inner.build = () => new Lowerer(p, sh, inner, spec.module, spec.env, spec.cls).resumableBody(decl, step, seen, types, where, slotsWhere, learner);
    this.lowerNow(inner);
    const ins = this.emitTo(Op.Prim, step, pos);
    ins.name = "frame";
    ins.fn = inner;
    ins.args = passed;
    this.callMethod(handle, "$start", [this.value(ins.dst!, pos)], pos);
    if (this.module.isLib && decl.a!.list.at(0)?.a?.a?.str === "$isLeftAtOnce") this.callMethod(handle, "$begin", [], pos);
    if ((p.guest !== null || p.words.has("tells")) && this.module.isLib && this.hasMember(made, "$standIn")) this.callMethod(handle, "$standIn", [], pos);
    if (this.fn.infersRet) this.fn.ret = made;
    this.fn.leaners.length = 0;
    const result = isVoid ? null : this.coerce(handle, this.fn.ret!);
    this.emit(Op.Ret, pos).a = result;
    this.reject(made, isVoid, pos);
  }

  private reject(made: Type, isVoid: boolean, pos: i32): void {
    if (this.refusal === null) return;
    if (this.fn.infersRet) this.fn.ret = made;
    this.startHandler(this.refusal, this.refused!);
    const reason = this.emitTo(Op.Catch, this.ts.any, pos).dst!;
    this.goBack!();
    const failed = this.createWith(made.cls!, [], pos);
    this.callMethod(failed, "$fail", [this.value(reason, pos)], pos);
    const other = isVoid ? null : this.coerce(failed, this.fn.ret!);
    this.emit(Op.Ret, pos).a = other;
  }

  private copyOf(b: Binding, v: Var | null): Binding {
    const c = new Binding(b.kind, b.name, b.type);
    c.v = v;
    c.decl = b.decl;
    c.owner = b.owner;
    c.key = b.key;
    c.assigned = b.assigned;
    c.shared = b.shared;
    c.isConst = b.isConst;
    c.fieldAt = b.fieldAt;
    c.unseen = b.unseen;
    c.isRemote = b.isRemote;
    c.isClaimed = b.isClaimed;
    c.isSure = b.isSure;
    c.isNaN = b.isNaN;
    c.scope = this.scope;
    return c;
  }

  resumableBody(decl: Node, step: Type, seen: Binding[], types: Type[], where: int[], slotsWhere: int[][], learner: Fn | null): void {
    const pos = decl.pos;
    this.learner = learner;
    this.names = this.sh.names.of(decl);
    this.bodyScope = this.scope;
    this.frame = this.parameter(step, "frame", false);
    const vars = types.map(t => this.parameter(t, "", !this.ts.isCopy(t)));
    for (let i = seen.length - 1; i >= 0; i--) {
      const b = seen[i];
      const c = this.copyOf(b, where[i] < 0 ? b.v : vars[where[i]]);
      if (b.kind === BK.Clo) {
        const clo = new Clo(b.clo!.proto);
        clo.bound = true;
        for (let j = 0; j < slotsWhere[i].length; j++) clo.slots.push(this.copyOf(b.clo!.slots[j], vars[slotsWhere[i][j]]));
        c.clo = clo;
      }
      this.scope.names.set(b.name, c);
    }
    const handle = this.value(vars[0], pos);
    if (decl.has(F.Star)) this.generator = vars[0];
    else this.promise = vars[0];
    this.hasFinally = hasFinally(decl.a!);
    this.settles = decl.has(F.Star) ? this.ts.undef : vars[0].type.cls!.targs[0];
    const landing = this.newBlock(), goBack = this.depthNow(pos);
    const env = this.env.clone();
    this.handler = this.outermost = landing;
    this.fn.catches = !decl.has(F.Star) || decl.has(F.Async);
    if (this.fn.catches) this.tried++;
    if (this.p.guest !== null) this.callLib("$mayFail", [], pos);
    this.open();
    this.body(decl);
    this.handler = null;
    this.startHandler(landing, env);
    const e = this.emitTo(Op.Catch, this.ts.any, pos).dst!;
    goBack();
    this.callMethod(handle, "$fail", [this.value(e, pos)], pos);
    if (!this.dead) this.emit(Op.Ret, pos);
  }

  /** The function that has not said what it yields or resolves */
  private learner: Fn | null = null;

  /** It begins again if `t` is more than it has been taken to give. */
  private learn(t: Type, known: Type): void {
    const fn = this.learner, owned = this.ts.owned(t);
    if (fn === null || this.dead || this.ts.isSubtype(owned, known)) return;
    const all = this.ts.union2(known, this.p.loosened(owned, this.module, fn.pos, -8));
    if (all === known) return;
    fn.gives = all;
    for (const other of fn.leaners.splice(0)) {
      if (other.state !== FnState.Done) continue;
      other.state = FnState.Queued;
      if (other.infersRet) other.ret = null;
      this.p.queue.push(other);
    }
    throw new Restart(fn);
  }

  settlesWith(e: Node | null): boolean {
    if (this.promise === null || !this.module.seesMore) return false;
    if (e === null) return this.learn(this.ts.undef, this.settles!), false;
    const given = this.toKeep(e, this.promise.type, this.learner !== null || this.settles!.kind === TK.Undef ? null : this.settles, Want.Own);
    const val = given.clo !== null ? this.value(this.rvalue(given), e.pos) : given, plain = this.p.awaited(val.type);
    this.learn(plain, this.settles!);
    const kept = this.dead ? null : plain === val.type && (plain.kind !== TK.Any || this.p.guest !== null) ? this.coerce(val, this.settles!) : this.consume(val), away = kept === null || kept.type.isUnit() ? kept : this.temp(kept.type);
    if (away !== kept) this.mov(away!, kept!, e.pos);
    this.unwind(this.bodyScope!.parent, e.pos);
    this.scope = this.scope.parent!;
    if (this.dead) return true;
    this.outOfTries(() => this.callLib("$settle", [this.value(this.promise!, e.pos), this.value(away!, e.pos)], e.pos));
    this.emit(Op.Ret, e.pos);
    return (this.dead = true);
  }

  suspend(n: Node, expected: Type | null): Val {
    if (this.frame === null && this.module.isUsual && this.p.guest === null && this.p.mayWaitAtTop(this.module)) return this.callLib("$waitFor", [this.expr(n.a!, null, Want.Own)], n.pos);
    if (this.frame === null) this.fail("unsupported", "'await' at the top level is not supported", n.pos);
    if (n.kind === K.Yield) {
      const g = this.value(this.generator!, n.pos);
      if (n.has(F.Star) && n.b !== null) return this.delegated(n, expected);
      if (n.has(F.Star)) this.fail("unsupported", "Write a loop in place of yield*", n.pos);
      const given = n.a === null ? this.nothing(n.pos) : this.toKeep(n.a, g.type, this.learner === null ? g.type.cls!.targs[0] : null, Want.Own);
      const isAsync = this.hasMember(g.type, "$goesOn"), item = isAsync && !n.has(IS_PASSED_ON) ? this.awaitFor(given, n) : given, rests = this.target(), goes = this.target();
      this.learn(item.type, g.type.cls!.targs[0]);
      this.callMethod(g, "$yield", [item], n.pos);
      if (isAsync) this.branchOnTruth(this.callMethod(g, "$goesOn", [], n.pos), goes, rests);
      if (isAsync) this.start(rests);
      this.emit(Op.Suspend, n.pos);
      if (isAsync) this.jump(goes, n.pos);
      if (isAsync) this.start(goes);
      const closed = this.target();
      const wanted = this.target();
      this.branchOnTruth(this.callMethod(g, "$returns", [], n.pos), closed, wanted);
      this.start(closed);
      this.returnStatement(null, n.pos);
      this.start(wanted);
      return this.hasMember(g.type, "$sent") ? this.callMethod(g, "$sent", [], n.pos) : this.nothing(n.pos);
    }
    const hint = expected === null ? null : this.p.classOf(this.p.lib("Promise"), [this.ts.owned(expected)]);
    return this.awaitFor(this.expr(n.a!, hint, Want.Borrow), n);
  }

  private delegated(n: Node, expected: Type | null): Val {
    this.open();
    this.statements(n.b!.list);
    const result = this.dead ? this.value(this.singleton(this.ts.never), n.pos) : this.takeAway(this.value(this.rvalue(this.expr(n.c!, expected, Want.Own)), n.pos));
    this.close(n.pos);
    return result;
  }

  awaitFor(given: Val, n: Node): Val {
    const frame = this.frame!;
    let awaited = this.settle((this.isUntyped || this.p.asksJs(this.module)) && (given.clo !== null || given.type.kind === TK.Fn || (this.isUntyped && this.p.words.has("%heirs"))) ? this.value(this.coerce(given, this.ts.any), n.pos) : given);
    if (this.module.seesMore && ((awaited.type.kind === TK.Any && this.p.guest === null) || this.isRecord(awaited.type) || (awaited.type.cls?.sym !== this.p.lib("Promise") && this.p.awaited(awaited.type) !== awaited.type))) awaited = this.callLib("$asPromise", [awaited], n.pos);
    if (awaited.type.cls?.base?.sym === this.p.lib("Promise")) awaited = this.value(this.coerce(awaited, awaited.type.cls!.base!.type!), n.pos);
    const isPromise = awaited.type.kind === TK.Class && awaited.type.cls!.sym === this.p.lib("Promise");
    if (isPromise && this.module.isOrdinary && !this.ts.isCopy(awaited.type.cls!.targs[0])) {
      this.p.blameForCopy(awaited.type.cls!.targs[0]);
      this.failLater("copy", "What a promise holds can be asked for again", n.pos);
    }
    if (this.p.guest !== null && !isPromise && this.mayHave(awaited.type, "then")) {
      const waiting = this.createWith(this.p.classOf(this.p.lib("$Awaited"), []).cls!, [awaited], n.pos);
      this.callMethod(waiting, "$wait", [this.value(frame, n.pos)], n.pos);
      this.emit(Op.Suspend, n.pos);
      return this.callMethod(waiting, "$got", [], n.pos);
    }
    if (!isPromise && awaited.clo === null && this.ts.isCopy(awaited.type) && !this.ts.holdsView(awaited.type) && !this.mayHave(awaited.type, "then")) {
      const now = this.rvalue(awaited);
      this.callLib("$later", [this.value(frame, n.pos)], n.pos);
      this.emit(Op.Suspend, n.pos);
      return this.value(now, n.pos);
    }
    if (!isPromise) awaited = this.callLib("$resolved", [awaited], n.pos);
    else if (this.module.seesMore && this.p.words.has("node:bun/shell")) awaited = this.settle(this.callMethod(awaited, "$toAwait", [], n.pos));
    this.callMethod(awaited, "$wake", [this.value(frame, n.pos)], n.pos);
    this.emit(Op.Suspend, n.pos);
    return this.callMethod(awaited, "$result", [], n.pos);
  }

  // ── modules ──

  private typeByTrial(s: Sym, init: Node): Type {
    if (s.resolving || s.needsItself) this.p.fail("infer", "'" + s.name + "' needs a type", s.module, s.node.pos);
    s.resolving = true;
    let val: Type | null = null;
    try {
      while (val === null) val = new Lowerer(this.p, this.sh, new Fn(-1, s.name, s.module, this.p.isUntyped ? s.node.pos : 0), s.module, this.p.root, null).trial(init, s);
    } catch (e) {
      s.needsItself = e instanceof Failure && e.diag.code === "infer" && e.diag.module === s.module && e.diag.pos === s.node.pos;
      if (s.needsItself && this.p.isErasedAt(s.module, s.node.pos) && s.module.isUsual) return this.ts.any;
      throw e;
    } finally {
      s.resolving = false;
    }
    return s.isConst && !val.isNumber() ? (s.module.isOrdinary ? this.p.placed(val) : val) : s.isConst && val.kind !== TK.Int && !this.p.isGuessedIn(s.module) ? val : this.p.loosened(val, s.module, s.node.pos, -5);
  }

  typeOfItems(t: Type): Type {
    return t.kind === TK.Any ? t : t.kind === TK.Str ? this.ts.str : this.ts.owned(this.elementOf(this.shapeOf(t)) ?? this.ts.never);
  }

  /** Null: once more. */
  trial(init: Node, s: Sym | null): Type | null {
    try {
      const pattern = s?.pattern ?? null;
      let val = this.expr(init, pattern?.c == null ? null : this.p.resolve(pattern!.c!, this.site), Want.Own);
      if (pattern !== null) this.destructure(pattern.a!, val, (target, part) => void (val = target === s!.node ? part : val));
      if (pattern !== null && val.unseen !== null) s!.meant = this.ts.widen(this.ts.owned(this.subtract(val.type, val.unseen)));
      return val.clo !== null ? this.signatureOf(val) : this.ts.owned(val.type);
    } catch (e) {
      if (e instanceof Restart && e.fn === this.fn) return null;
      throw e;
    }
  }

  /** Of the initializer of a field */
  trialIn(c: ClassInfo, init: Node): Type | null {
    this.bind(BK.Var, "this", c.type!, null, this.parameter(c.type!, "this", false));
    return this.trial(init, null);
  }

  /** `typeof a.b` */
  typeNamed(n: Node): Type {
    const names = n.str.split("."), s = this.p.lookup(this.module, names[0]);
    if (s === null && (this.p.guest !== null || this.module.written >= 0) && this.module.isUsual) return this.ts.any;
    if (s === null) this.fail("type", "'typeof' needs a name of the module", n.pos);
    let val = this.symbolValue(s, null, n.pos);
    for (const name of names.slice(1)) val = this.member(val, name, null, n.pos);
    return val.clo !== null ? this.signatureOf(val) : this.ts.owned(val.type);
  }

  setsGlobal(name: Node, val: Val): boolean {
    if (this.scope !== this.bodyScope || !this.fn.isEntry || !this.globalNames.has(name.str)) return false;
    const s = this.module.scope.get(name.str)!, g = this.globalOf(s);
    this.store(this.varPlace(g), this.coerce(val, g.type), true, name.pos);
    if (g.type.isSingleton()) this.touchDeclaration(s.node, "constant", true, name.pos);
    return true;
  }

  private constantOf(m: Module, init: Node | null, declared: Type | null): Var | null {
    if (init === null) return null;
    if (init.kind === K.Str) return this.string(init.str);
    if (init.kind === K.True || init.kind === K.False) return this.boolean(init.kind === K.True);
    if (init.kind === K.BigInt && (declared === null ? !m.isUsual : declared.isWord64())) return this.p.word(declared ?? this.ts.u64, init.str, false, m, init.pos);
    const n = this.p.evaluate(m, init, null);
    if (n === null) return null;
    return declared !== null && declared.kind === TK.F64 ? this.p.constant(declared, n, "") : this.number(n);
  }

  private isSetBefore(name: string, at: Node): boolean {
    const s = this.module.scope.get(name);
    return s !== undefined && (s.kind === SK.Import || s.kind === SK.Module || s.node.end <= at.pos || (s.kind === SK.Func && s.node.str === name));
  }

  private constants(s: Node): void {
    const key = keyOf(this.module.path, s.list[0].pos, 0);
    const why = this.ts.guesses?.dropped.get(key);
    if (why !== undefined) this.p.leftOut.set(s.list[0].a!.str, why);
    if (s.has(F.Declare) || why !== undefined) return;
    try {
      this.statement(s);
    } catch (e) {
      if (e instanceof Failure && this.ts.guesses?.needed.has(key) !== true && !(this.p.left !== null && this.module.isUsual) && !(this.p.isMixed && this.module.isUsual && !this.p.isErasedAt(this.module, s.pos)) && s.list.length === 1 && s.list[0].a!.kind === K.Ident && isPure(s.list[0].b!, this.module.src, name => this.isSetBefore(name, s))) this.p.droppable.set(key, e.diag.message);
      throw e;
    }
  }

  globalOf(s: Sym): Var {
    const known = s.global;
    if (known !== null) return known;
    const d = s.node, why = this.ts.guesses?.dropped.get(keyOf(s.module.path, d.pos, 0));
    if (why !== undefined) this.p.fail("unsupported", why, s.module, d.pos);
    if (s.pattern !== null) {
      s.global = this.p.newGlobal(s.name, this.p.isErasedAt(s.module, s.node.pos) && s.module.isUsual && !s.isConst ? this.ts.any : this.typeByTrial(s, s.pattern.b!));
      if (s.meant !== null) s.meant = this.ts.filter(s.global.type, m => m.kind !== TK.Undef);
      s.global.own = s.isConst;
      s.global.home = s.module;
      return s.global;
    }
    const at = new Site(s.module, this.p.root, null);
    const declared = this.p.declaredBy(d, at);
    let g = s.isConst ? this.constantOf(s.module, d.b, declared) : null;
    if (g === null) {
      const meant = declared ?? this.p.typeOfInitializer(d.b!, at, true) ?? this.typeByTrial(s, d.b!);
      if (d.b === null && s.module.isUsual && this.p.guest === null && !meant.has(TK.Undef) && meant.kind !== TK.Any) this.ts.guesses!.lapses.set(keyOf(s.module.path, d.pos, 1), (this.ts.guesses!.lapses.get(keyOf(s.module.path, d.pos, 1)) ?? 0) | 1);
      const lapses = this.p.lapsesAt(s.module, d.pos, 1, meant), type = this.ts.union2(meant, lapses);
      if (lapses.kind !== TK.Never) s.meant = meant;
      if (this.ts.holdsView(type)) this.p.blame(type), this.p.blameViewsIn(type);
      if (this.ts.holdsView(type)) this.p.fail("view-in-heap", "A global cannot hold a view", s.module, d.pos);
      g = this.p.newGlobal(s.name, type);
      g.own = s.isConst;
      g.home = s.module;
      g.isScratch = isRef(d.c, "PerThread") && s.isConst && type.kind === TK.Typed && type.room === 0;
      g.isCache = (isRef(d.c, "PerThread") && !g.isScratch) || (s.module.isLib && isRef(d.c, "Cache"));
      g.isRaced = isRef(d.c, "ForAll");
      g.isPerThread = isRef(d.c, "PerThread") && !g.isScratch && (this.p.guest === null || !s.module.isLib);
      const isLiteral = d.b !== null && [K.Null, K.Num, K.BigInt, K.True, K.False].includes(d.b.kind);
      const isEmpty = d.b !== null && (d.b.kind === K.Array ? d.b.list.length === 0 : d.b.kind === K.New && d.b.list.at(0)?.kind === K.Num && d.b.list[0].num === 0);
      const isOfLength = g.isPerThread && d.b?.kind === K.New && d.b.list.length === 1 && this.constantOf(s.module, d.b.list[0], null)?.type.isNumber() === true;
      const isOfNumbers = (t: Type): boolean => t.kind === TK.Typed || t.isNumber() || (t.kind === TK.Array && isOfNumbers(t.elem!));
      const fits = type.room > 0 ? type.kind === TK.Typed && isOfLength : isLiteral ? !s.isConst && this.ts.isCopy(type) : !this.ts.holdsAddress(type) || (isEmpty && isOfNumbers(type));
      if (g.isPerThread && (!fits || this.p.guest !== null)) this.p.fail("task", "This has to begin as null or empty, or to be made of numbers", s.module, d.pos);
    }
    s.global = g;
    return g;
  }

  staticField(c: ClassInfo, name: string, member: Node): Var {
    const known = this.sh.statics.get(member);
    if (known !== undefined) return known;
    const at = new Site(c.module!, c.env, c);
    const written = member.c === null ? null : this.p.resolve(member.c, at), declared = written !== null && member.b === null && c.module!.isUsual ? this.ts.union2(written, this.ts.undef) : written;
    let g = member.has(F.Readonly) ? this.constantOf(c.module!, member.b, declared) : null;
    if (g === null) {
      const type = declared ?? this.p.typeOfInitializer(member.b!, at, true) ?? (c.module!.isUsual ? this.p.typeByTrial(member.b!, at) : null);
      if (type === null) this.p.fail("type", "This field needs a type", c.module!, member.pos);
      g = this.p.newGlobal(c.name + "." + name, type);
    }
    this.sh.statics.set(member, g);
    return g;
  }

  private runBlock(s: Sym, m: Node): void {
    const call = new Node(K.Call, m.pos);
    this.open();
    this.staticCall(s, m.a!.str, call, null);
    this.close(m.end);
  }

  private setGlobal(g: Var, decl: Node): void {
    const init = decl.b;
    const pos = decl.pos;
    if (g.kind === VK.Const) {
      if (init!.kind !== K.BigInt) this.effect(init!);
      return this.touchDeclaration(decl, "constant", true, pos);
    }
    this.open();
    this.stored = init;
    const lax = init !== null && decl.has(MAY_STRAY) && this.ts.isCopy(g.type) ? this.orUnseen(init, this.laxly(init, g.type, Want.Borrow), g.type) : null, isRoomy = lax?.unseen == null || this.ts.isSubtype(lax!.unseen!, g.type);
    if (!isRoomy) this.p.lapse(keyOf(this.module.path, pos, 1), lax!.unseen!);
    const v = lax !== null ? this.coerce(isRoomy ? lax : this.seen(lax, g.type), g.type) : init === null ? this.coerce(this.nothing(pos), g.type) : this.operand(init, g.type);
    this.store(this.varPlace(g), v, true, pos);
    if (g.type.isSingleton()) this.touchDeclaration(decl, "constant", true, pos);
    this.close(pos);
  }

  declareGlobal(d: Node): boolean {
    if (this.scope !== this.bodyScope || !this.fn.isEntry || !this.globalNames.has(d.a!.str)) return false;
    const s = this.module.scope.get(d.a!.str)!, isLetters = this.p.lettersOf(s) !== null;
    if (isLetters) this.effect(d.b!);
    if (isLetters) this.touchDeclaration(d, "constant", true, d.pos);
    else this.setGlobal(this.globalOf(s), d);
    return true;
  }

  private isOnDemand(): boolean {
    return this.p.guest === null && this.module.ast.list.slice(0, 2).some(s => s.kind === K.Expr && s.a!.kind === K.Str && s.a!.str === "use on demand");
  }

  /** Whether another function sees to it. */
  private putsOff(s: Node): boolean {
    const { p, sh, module } = this, name = s.list[0].a!.str;
    if (p.lettersOf(module.scope.get(name)!) !== null || this.globalOf(module.scope.get(name)!).kind === VK.Const || this.globalOf(module.scope.get(name)!).type.isSingleton()) return false;
    if (!module.pieces.some(fn => fn.pos === s.pos)) module.pieces.push(newPiece(p, "make " + name, module, s.pos, fn => new Lowerer(p, sh, fn, module, p.root, null).pieceBody(s)));
    return true;
  }

  pieceBody(s: Node): void {
    this.names = this.sh.names.of(this.module.ast);
    this.bodyScope = this.scope;
    this.globalNames.add(s.list[0].a!.str);
    this.statement(s);
    this.callAll([]);
  }

  callAll(fns: Fn[]): void {
    this.bodyScope = this.scope;
    if (this.fn === this.p.allPieces) this.fn.params.push(new Var(this.fn.vars.length, VK.Param, this.ts.i32));
    if (this.fn === this.p.allPieces) this.fn.vars.push(this.fn.params[0]);
    for (const fn of fns) this.emit(Op.Call, fn.pos).fn = fn;
    if (!this.dead) this.returnStatement(null, this.fn.pos);
    this.close(this.fn.pos);
  }

  private findGlobals(): void {
    if (this.isOnDemand() && !this.module.ast.list.some(acts)) for (const s of this.module.scope.values()) this.globalNames.add(s.name);
    for (const name of this.module.asked) this.globalNames.add(name);
    for (const name of this.module.scope.keys()) if (name.endsWith(AS_VALUE)) this.globalNames.add(name);
    for (const e of this.module.exports.values()) this.globalNames.add(e.kind === SK.Import ? e.imported : e.name);
    if (this.module.isOrdinary) {
      const early = new Set<string>();
      for (const top of this.module.ast.list) {
        for (const name of this.sh.names.of(top).captured) early.add(name);
        const names = new Set<string>();
        if (top.kind === K.Var) for (const d of top.list) declaredNames(d, names);
        for (const name of names) if (early.has(name)) this.globalNames.add(name);
      }
    }
    for (const s of this.module.scope.values()) if (["PerThread", "ForAll"].some(kind => isRef(s.node.c, kind))) this.globalNames.add(s.name);
    for (const s of this.module.scope.values()) {
      if (s.kind === SK.Func || s.kind === SK.Class) for (const name of this.sh.names.of(s.node).used) this.globalNames.add(name);
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (const s of this.module.scope.values()) {
        const init = (s.pattern ?? s.node).b;
        if (s.kind !== SK.Global || !this.globalNames.has(s.name) || init === null) continue;
        for (const name of this.sh.names.of(init).used) {
          changed ||= !this.globalNames.has(name);
          this.globalNames.add(name);
        }
      }
    }
  }

  private touchNames(n: Node, inEnum: Node): void {
    if (n.kind === K.Ident && !inEnum.list.some(m => m.str === n.str)) this.effect(n);
    for (const part of [n.a, n.b]) if (part !== null && part.kind < K.TRef) this.touchNames(part, inEnum);
  }

  moduleBody(): void {
    this.names = this.sh.names.of(this.module.ast);
    this.bodyScope = this.scope;
    this.findGlobals();
    const { p, sh, module } = this, isWhole = this.isOnDemand() && module.ast.list.some(acts), isOnDemand = this.isOnDemand() && !isWhole;
    if (isWhole && this.fn === module.init) {
      if (module.pieces.length === 0) module.pieces.push(newPiece(p, "make " + this.fn.name, module, 0, fn => new Lowerer(p, sh, fn, module, p.root, null).moduleBody()));
      return this.callAll([]);
    }
    for (const top of this.module.ast.list) {
      const s = top.kind === K.ExportDecl || top.kind === K.ExportDefault ? top.a! : top;
      if (s.kind !== K.Var) continue;
      const names = new Set<string>();
      for (const d of s.list) if (!isFunctionConstant(s, d)) declaredNames(d, names);
      for (const name of names) if (!this.globalNames.has(name)) this.scope.names.set(name, new Binding(BK.Pending, name, this.ts.never));
    }
    for (const top of this.module.ast.list) {
      const s = top.kind === K.ExportDecl || top.kind === K.ExportDefault ? top.a! : top;
      if (this.dead) break;
      this.spot = top.pos;
      if (s.kind === K.ClassDecl && this.p.isForeignClass(this.module.scope.get(s.a!.str)!)) {
        if (s.has(F.Declare)) continue;
        this.open();
        this.defineClass(this.module.scope.get(s.a!.str)!);
        this.close(s.end);
        this.touchDeclaration(s.a!, s.a!.str, true, s.pos);
      } else if (s.kind === K.ClassDecl) {
        if (s.a!.a !== null) this.effect(s.a!.a);
        this.makeMeta(this.module.scope.get(s.a!.str)!, s.pos);
        for (const m of s.a!.list) {
          const isBlock = m.a?.str.startsWith(BLOCK) === true;
          if (!isBlock && (!m.has(F.Static) || (m.flags & (F.Method | F.Getter | F.Setter)) !== 0)) continue;
          const sym = this.module.scope.get(s.a!.str)!;
          const c = this.p.classOf(
            sym,
            sym.node.targs.map(() => this.ts.never),
          ).cls!;
          this.lexical = c;
          if (isBlock) this.runBlock(sym, m);
          else this.setGlobal(this.staticField(c, memberName(m), m), m);
          this.lexical = null;
        }
        this.touchDeclaration(s.a!, s.a!.str, true, s.pos);
      } else if (s.kind === K.Enum) {
        for (const m of s.list) if (m.a !== null) this.touchNames(m.a, s);
        if (s.list.some(m => m.a !== null && m.a.kind > K.Str)) this.p.enumOf(this.module.scope.get(s.str)!);
        this.touchDeclaration(s, s.str, true, s.pos);
      } else if (s.kind === K.Var) {
        if (isFunctionConstant(s, s.list[0])) this.touchDeclaration(s.list[0].b!, "function", true, s.pos);
        else if (this.module.isOrdinary && s.op === T.Const && !isOnDemand) this.tolerantly(s, () => this.constants(s));
        else if (!s.has(F.Declare) && !(isOnDemand && this.putsOff(s))) this.tolerantly(s, () => this.statement(s));
      } else if (s.kind !== K.FuncDecl && s.kind !== K.Ident && s.kind < K.Import) {
        this.tolerantly(s, () => this.statement(s));
      }
    }
    this.giveUp();
    if (!this.dead) this.returnStatement(null, this.module.ast.end);
    this.close(this.module.ast.end);
  }
}
