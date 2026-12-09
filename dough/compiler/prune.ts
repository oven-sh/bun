"use dough";
import { collectGarbage, getenv, heapLeft } from "dough";
import { F, K, Node } from "./ast.ts";
import { Shared } from "./calls.ts";
import { Facts } from "./facts.ts";
import { Fn, Ins, Module, Op, Origin, SK, Sym, Var, VK } from "./ir.ts";
import { Layout } from "./layout.ts";
import { eachOperand } from "./template.ts";
import { Names } from "./names.ts";
import { memberName, Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { Memory } from "./reads.ts";
import { ClassInfo, Slot, TK, Type, TypeEnv } from "./types.ts";

export function tell(what: string): void {
  if (getenv("DOUGH_PRUNE") === undefined) return;
  collectGarbage();
  console.error("left after " + what + ": " + Math.round(heapLeft() / 1e6) + " MB");
}

/** What additions can get to see from the inside. */
export function openedBy(facts: Facts, roots: Fn[]): Gc<Set<Fn>> {
  const all: Gc<Set<Fn>> = new Set<Fn>(roots);
  const memory = new Memory(facts);
  for (const fn of all) {
    if (fn.rest !== null) all.add(fn.rest);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        for (const t of facts.reach.targets(ins)) if (t.inline || t.isCtor || t.directives.includes("use open")) all.add(t);
        if (ins.op === Op.Call && (ins.fn!.directives.length > 0 || ins.fn!.module.isLib) && memory.readsOf(ins.fn!) !== null) all.add(ins.fn!);
      }
    }
  }
  return all;
}

/** What additions can name. */
export class Known {
  readonly fns = new Set<Fn>();
  /** Those that can be called without an object that leads to them */
  readonly named = new Set<Fn>();
  readonly slots = new Set<Slot>();
  /** The types of functions that are called. */
  readonly called = new Set<Type>();
  readonly types = new Set<Type>();
  readonly classes = new Set<ClassInfo>();
  /** It only matters that they are there, and what they extend. */
  readonly distant = new Set<ClassInfo>();
  readonly globals = new Set<Var>();
  private readonly waiting: Type[] = [];

  constructor(
    private readonly facts: Facts,
    private readonly layout: Layout,
  ) {}

  has(c: ClassInfo): boolean {
    return this.classes.has(c) || this.distant.has(c);
  }

  private type(t: Type | null): void {
    if (t !== null && (!this.types.has(t) || (t.cls !== null && !this.classes.has(t.cls)))) this.waiting.push(t);
  }

  private variable(v: Var | null): void {
    if (v === null) return;
    this.type(v.type);
    if (v.kind === VK.Global) this.globals.add(v);
    if (v.cell !== null) this.type(v.cell!.type);
    if (v.cell?.code != null) this.direct(v.cell!.code!);
  }

  private typesOf(fn: Fn): (Type | null)[] {
    return [fn.ret, fn.cls?.type ?? null, fn.frame?.type ?? null, ...fn.params.map(v => v.type)];
  }

  private direct(fn: Fn): void {
    this.fns.add(fn);
    this.named.add(fn);
    for (const t of this.typesOf(fn)) this.type(t);
  }

  private fromAfar(c: ClassInfo | null): void {
    if (c === null || this.classes.has(c) || this.distant.has(c)) return;
    if (c.isValue || c.tail !== null || c.tailLength !== null) return this.type(c.type);
    this.distant.add(c);
    if (c.type !== null) this.types.add(c.type);
    this.type(c.fnType);
    for (const other of [c.base, ...c.subs, ...c.implementers]) this.fromAfar(other);
  }

  private indirect(fn: Fn): void {
    this.fns.add(fn);
    const self = fn.params.at(0)?.type ?? null;
    if (self?.kind === TK.Class) this.fromAfar(self!.cls);
    else this.type(self);
    for (const t of [fn.ret, ...fn.params.slice(1).map(v => v.type)]) this.type(t);
    this.fromAfar(fn.cls);
    this.fromAfar(fn.frame);
  }

  private instruction(ins: Ins): void {
    if (ins.fn !== null) this.direct(ins.fn);
    if (ins.op === Op.CallSlot) this.slots.add(ins.slot!);
    if (ins.op === Op.CallValue) this.called.add(ins.ty!);
    if (ins.op === Op.New && ins.dst!.type.cls!.code !== null) this.direct(ins.dst!.type.cls!.code!);
    for (const v of [ins.dst, ins.home, ins.held, ins.ghost]) this.variable(v);
    eachOperand(ins, v => this.variable(v));
    for (const t of [ins.ty, ...(ins.signature?.types() ?? [])]) this.type(t);
    for (const place of [ins.place, ins.vacantAtTo, ins.vacantAtOther]) {
      if (place === null) continue;
      this.variable(place.base);
      this.type(place.type);
      for (const s of place.projs) for (const t of [s.from, s.type, s.field?.owner.type ?? null]) this.type(t);
    }
  }

  private name(s: Sym): void {
    this.variable(s.global);
    this.variable(s.constant);
    for (const t of [s.staticType, s.enm?.type ?? null, s.instances.get("") ?? null]) this.type(t);
  }

  private whole(c: ClassInfo): void {
    this.classes.add(c);
    this.distant.delete(c);
    for (const t of [c.type, c.base?.type ?? null, c.fnType, ...c.targs, ...[...c.fields, ...c.ghosts].map(f => f.type)]) this.type(t);
    for (let e: TypeEnv | null = c.env; e !== null; e = e.parent) for (const t of e.names.values()) this.type(t);
    for (const s of [...c.subs, ...c.implementers]) this.fromAfar(s);
  }

  private close(): void {
    for (let t = this.waiting.pop(); t !== undefined; t = this.waiting.pop()) {
      if (t.cls !== null && !this.classes.has(t.cls)) this.whole(t.cls);
      if (this.types.has(t) && t.cls === null) continue;
      this.types.add(t);
      for (const part of [t.elem, t.ret, t.borrowedForm, t.open, t.enm?.type ?? null, ...t.members, ...t.params]) this.type(part);
      this.variable(t.value);
      // What passes for it has to be found when a type of the same shape is made later.
      for (const same of [this.facts.representative(t), this.layout.representative(t), this.facts.p.pinnedLike(t)]) this.type(same);
    }
  }

  /** What effects call the places. */
  keys(): Set<int> {
    const all = new Set<int>([...this.globals].map(v => v.index));
    for (const c of this.classes) for (const f of [...c.fields, ...c.ghosts]) all.add(f.key).add(f.shadow);
    for (const key of this.facts.p.keysOfPins(this.types)) all.add(key);
    return all;
  }

  /** `atHand` can be lowered again. Of those that have several instances, the ones for strange types are of no use. */
  find(opened: Set<Fn>, reaches: Reach[], others: Fn[], atHand: Fn[], named: Set<Module>): void {
    const p = this.facts.p, instances = new Map<string, int>();
    for (const fn of atHand) instances.set(fn.module.path + fn.pos, (instances.get(fn.module.path + fn.pos) ?? 0) + 1);
    for (const fn of [...opened, ...others, ...atHand.filter(each => instances.get(each.module.path + each.pos) === 1)]) this.direct(fn);
    for (const fn of opened) for (const v of fn.vars) this.variable(v);
    for (const fn of opened) for (const b of fn.blocks) for (const ins of b.ins) this.instruction(ins);
    for (const slot of this.slots) for (const t of [slot.owner.type, slot.ret, ...slot.params]) this.type(t);
    for (const slot of this.slots) for (const [c, fn] of slot.impls) this.fromAfar(c), this.indirect(fn);
    for (const reach of reaches) for (const type of reach.open) this.called.add(type);
    for (const reach of reaches) for (const type of this.called) reach.closures.get(type)?.forEach(fn => this.indirect(fn));
    for (const m of named) for (const s of m.scope.values()) this.name(s);
    for (const t of [...this.called, ...p.types.basic(), p.staged?.type ?? null]) this.type(t);
    for (const v of [this.facts.zero, this.facts.one]) this.variable(v);
    this.close();
    for (const fn of atHand) if (this.typesOf(fn).every(t => t === null || (this.types.has(t) && (t.cls === null || this.classes.has(t.cls))))) this.fns.add(fn), this.named.add(fn);
  }
}

export function only<K, V>(map: Map<K, V>, stays: (key: K, value: V) => boolean): Map<K, V> {
  return new Map<K, V>([...map].filter(([key, value]) => stays(key, value)));
}

function eachNode(n: Node | null, visit: (n: Node) => void): void {
  if (n === null) return;
  eachNode(n.a, visit);
  eachNode(n.b, visit);
  eachNode(n.c, visit);
  eachNode(n.d, visit);
  for (const each of n.list) eachNode(each, visit);
  for (const each of n.list2) eachNode(each, visit);
  for (const each of n.targs) eachNode(each, visit);
  visit(n);
}

export function forgetBodies(p: Program, isRead: (m: Module) => boolean): void {
  for (const m of p.modules.values()) {
    if (!(m.hasBodies = isRead(m))) eachNode(m.ast, n => void (n.kind === K.Func && n.a?.forget()));
  }
}

/** Of what is only ever called */
export function forgetLongBodies(m: Module): void {
  const visit = (n: Node | null): void => {
    if (n === null || n.targs.length > 0) return;
    if (n.kind !== K.Func) for (const each of [n.a, n.b, n.c, n.d, ...n.list]) visit(each);
    else if (n.end - n.pos > 300 && n.a?.list.at(0)?.a?.str !== "use inline") n.a?.forget();
  };
  visit(m.ast);
}

function membersOf(n: Node): Node[] {
  return n.kind === K.Class || n.kind === K.Interface ? n.list.slice() : n.kind === K.TypeAlias && n.a!.kind === K.TObject ? n.a!.list.slice() : [];
}

/** What is read, and of the other modules what that may mean by one of its words */
function spelledIn(isRead: Set<Module>, others: Module[]): Set<Node> {
  const nodes = new Set<Node>(), words = new Set<string>(), behind = new Map<string, Gc<Node[]>>();
  const note = (n: Node): void => eachNode(n, it => void (nodes.add(it), it.str.length < 100 && it.str.split(".").forEach(word => void words.add(word))));
  const put = (word: string, n: Node | null): void => void (n !== null && (behind.get(word) ?? behind.set(word, []).get(word)!).push(n));
  for (const m of others) {
    for (const [name, s] of [...m.scope, ...m.exports]) {
      if (name.startsWith("$") || m.path.endsWith("/engine/dynamic.ts")) words.add(name);
      const c = s.node, isWhole = s.kind !== SK.Class || c.targs.length > 0;
      for (const n of isWhole ? [c, s.pattern, s.typeTwin?.node ?? null] : [c.a, c.b, ...c.list2, s.typeTwin?.node ?? null]) put(name, n);
      for (const member of membersOf(c)) {
        put(memberName(member), member);
        if (member.has(F.Ctor) || member.b?.kind !== K.Func) put(name, member);
        if (member.has(F.Computed) || memberName(member).startsWith("$")) words.add(memberName(member));
      }
    }
  }
  for (const m of isRead) note(m.ast);
  for (const word of words) for (const n of behind.get(word)?.slice() ?? []) if (!nodes.has(n)) note(n);
  for (const m of others) for (const [name, s] of [...m.scope, ...m.exports]) if (words.has(name)) nodes.add(s.node);
  return nodes;
}

function forgetUnspelled(m: Module, nodes: Set<Node>, isQuoted: boolean): void {
  for (const s of [...m.scope.values(), ...m.exports.values()]) {
    for (const n of [...membersOf(s.node), s.node, s.pattern, s.typeTwin?.node ?? null]) if (n !== null && !nodes.has(n)) n.forget();
    s.node.list.push(...s.node.list.splice(0).filter(n => nodes.has(n)));
  }
  m.scope = only(m.scope, (_, s) => nodes.has(s.node));
  m.exports = only(m.exports, (_, s) => nodes.has(s.node));
  m.forgetText(isQuoted);
}

/** Of a call that has been replaced, where it was is all that is asked. */
function forgetCalls(fns: Set<Fn>): void {
  const known = new Map<string, Origin>(), numbers = new Map<Module | null, int>();
  const number = (m: Module | null): int => numbers.get(m) ?? numbers.set(m, numbers.size).size - 1;
  for (const fn of fns) for (const b of fn.blocks) for (const ins of b.ins) {
    const site = ins.site;
    if (site === null) continue;
    const key = [number(ins.module), number(site.module), site.pos, number(ins.askedIn), ins.askedAt].join();
    if (!known.has(key)) {
      const place = new Ins(site.op, site.pos);
      place.module = site.module;
      known.set(key, new Origin(ins.module, place, ins.askedIn, ins.askedAt));
    }
    ins.origin = known.get(key)!;
  }
}

/** What is not going to be lowered again. */
export function forgetText(p: Program, sh: Shared, isRead: Set<Module>, named: Set<Module>, opened: Set<Fn>): void {
  p.wasRead.clear();
  const quoted = new Set<Module | null>();
  for (const fn of opened) for (const b of fn.blocks) for (const ins of b.ins) for (const m of [fn.module, ins.module, ins.askedIn, ins.site?.module ?? null]) quoted.add(m);
  forgetCalls(opened);
  for (const fn of opened) for (const b of fn.blocks) b.ins = b.ins.slice();
  for (const m of p.modules.values()) if (!named.has(m)) m.forget(quoted.has(m));
  const others = [...named].filter(m => !isRead.has(m)), nodes = spelledIn(isRead, others);
  for (const m of others) forgetUnspelled(m, nodes, quoted.has(m));
  p.forgetAllBut(nodes);
  sh.names = new Names();
  sh.comparators = null;
  sh.protos = only(sh.protos, s => nodes.has(s.node));
  sh.heapClosures = new Set<Node>([...sh.heapClosures].filter(n => nodes.has(n)));
  sh.raised = new Set<Node>([...sh.raised].filter(n => nodes.has(n)));
  sh.endless = new Set<Node>([...sh.endless].filter(n => nodes.has(n)));
  sh.begun = new Set<Node>([...sh.begun].filter(n => nodes.has(n)));
  sh.statics = only(sh.statics, n => nodes.has(n));
  for (const c of p.classes) if (c.module !== null && !named.has(c.module)) c.forgetText();
  for (const c of p.classes) if (c.module?.hasBodies === false) c.members = only(c.members, (_, n) => n.kind !== K.Forgotten);
  for (const fn of p.fns.left) {
    fn.from = null;
    fn.build = null;
    fn.forgetNothing();
    if (isRead.has(fn.module) && isRead.has((fn.anchor ?? fn).module)) continue;
    fn.anchor &&= fn;
    fn.forgetText();
  }
}

/** Of a module that the compiler has written, and that nothing imports */
export function forgetWritten(p: Program, sh: Shared, m: Module, lowered: Fn[]): void {
  eachNode(m.ast, n => void (p.forgetNode(n), sh.begun.delete(n)));
  for (const s of m.scope.values()) if (s.module === m) sh.protos.delete(s);
  for (const fn of lowered) if (fn.module === m) fn.forgetText();
  m.forget(true);
}

export function forgetFunctions(p: Program, known: Known): void {
  const nothing = new Fn(-1, "", p.fns.left[0].module, 0);
  p.fns.forgetAllBut(known.fns);
  p.fnByKey = only(p.fnByKey, (_, fn) => known.fns.has(fn));
  for (const slot of p.slots) if (!known.slots.has(slot)) slot.impls = new Map<ClassInfo, Fn>();
  for (const c of p.classes) if (c.code !== null && !known.fns.has(c.code)) c.code = nothing;
  for (const m of p.modules.values()) (m.init = null), (m.pieces = []);
  p.allPieces = null;
}

/** A new class must not turn out to owe it a method. */
function standInFor(slot: Slot, known: Known): Slot {
  const owner = new ClassInfo(slot.owner.id, ""), made = new Slot(slot.id, owner, "", "", [], [], slot.ret);
  owner.isIface = true;
  owner.implementers.push(...slot.owner.implementers.filter(c => known.has(c)));
  made.isForgotten = true;
  made.isGivenUp = slot.isGivenUp;
  return made;
}

export function forgetTypes(p: Program, sh: Shared, known: Known, named: Set<Module>): void {
  const types = known.types, nothing = new Var(-1, VK.Global, p.types.never);
  for (let i = 0; i < p.globals.length; i++) if (!known.globals.has(p.globals[i])) p.globals[i] = nothing;
  for (const slot of p.slots) if (!known.slots.has(slot)) slot.forget(p.types.never);
  for (let i = 0; i < p.slots.length; i++) if (!known.has(p.slots[i].owner)) p.slots[i] = standInFor(p.slots[i], known);
  for (const c of p.classes) if (c.sym?.staticType != null && !types.has(c.sym!.staticType!)) c.sym!.staticType = null;
  for (const c of known.distant) c.forgetMembers();
  for (const c of p.classes) c.sym?.forgetInstancesBut(types), c.forgetNothing();
  for (const m of named) for (const s of [...m.scope.values(), ...m.exports.values()]) s.forgetInstancesBut(types);
  for (const t of types) if (t.clo !== null && !named.has(t.clo.proto.module)) t.clo = null;
  sh.thunks = only(sh.thunks, (_, c) => known.classes.has(c));
  sh.inits = only(sh.inits, (t, fn) => types.has(t) && known.fns.has(fn));
  p.forgetTypesBut(types, known.classes, known.distant, known.slots);
  p.types.forgetAllBut(types);
  const nowhere = new Module("", "", new Node(K.Forgotten, 0));
  for (const [path, m] of p.modules) if (!named.has(m)) p.modules.set(path, nowhere);
  for (let i = 0; i < p.order.length; i++) if (!named.has(p.order[i])) p.order[i] = nowhere;
}
