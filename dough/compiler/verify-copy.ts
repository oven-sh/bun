"use dough";
import { lap } from "./clock.ts";
import { instruction } from "./dump.ts";
import { Facts } from "./facts.ts";
import { hasOperands, hasShape, isOwn } from "./forms.ts";
import { countDefinitions } from "./inline.ts";
import { Block, Filling, FIRST_GIVEN, Fn, Ins, Op, SLOTS, VK, Var, lineOf, successors } from "./ir.ts";
import { Owners } from "./owners.ts";
import { Program } from "./program.ts";
import { asValue, passOn } from "./tables.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";
import { Verifier } from "./verify.ts";
import { Vocabulary, canWrite, isCall } from "./vocabulary.ts";

function membersOf(t: Type): Type[] {
  return t.kind === TK.Union ? t.members.slice() : [t];
}

/** It neither owns nor borrows. */
function isSimple(t: Type): boolean {
  return membersOf(t).every(m => m.kind < TK.Struct && m.open === null);
}

/** The variable that got the value first. */
function sourceOf(v: Var): Var {
  const def = v.defs === 1 && !v.addressed ? v.def : null;
  if (def === null) return v;
  return def.op === Op.Mov || (def.op === Op.Conv && !def.wraps && def.a!.type.kind === v.type.kind) ? sourceOf(def.a!) : v;
}

/** Functions that a program has written, to be called in place of `like`. Nothing is believed of them but what they show. */
export class Copies {
  private readonly ts: Types;
  private readonly verifier: Verifier;
  private readonly owners: Owners;
  private readonly declared = new Map<Fn, Gc<Type[]>>();
  /** Of those that only copies call. */
  private readonly results = new Map<Fn, Type>();

  constructor(
    private readonly p: Program,
    private readonly facts: Facts,
    private readonly like: Fn,
    private readonly known: Vocabulary,
  ) {
    this.ts = p.types;
    this.verifier = new Verifier(p, facts.reach);
    this.owners = new Owners(p, facts, true);
  }

  describe(): string {
    return this.known.describe(this.p.keyNames);
  }

  add(name: string): Fn {
    const fn = new Fn(this.p.fns.length, name, this.like.module, this.like.pos);
    fn.ret = this.like.ret;
    fn.isLanded = this.like.params.at(0)?.type.cls?.fnType?.lands === true;
    this.p.fns.push(fn);
    this.facts.adopt(fn, this.like);
    return fn;
  }

  /** `fn` is there already, without a body. */
  take(fn: Fn, types: Type[], result: Type): void {
    if (!isSimple(result)) throw new Error(fn.name + " could return a view");
    fn.ret = result;
    this.results.set(fn, result);
    this.facts.adopt(fn, this.like);
    this.declare(fn, types);
  }

  allows(call: Fn): boolean {
    return this.known.hasFunction(call);
  }

  declare(fn: Fn, types: Type[]): void {
    if (types.some(t => this.ts.holdsView(t.elem ?? this.ts.never))) throw new Error(fn.name + " could leave a view behind");
    fn.params = types.map((type, i) => new Var(i, VK.Param, type));
    this.declared.set(fn, types.slice());
  }

  another(fn: Fn, name: string): Fn {
    const other = this.add(name);
    this.declare(other, this.declared.get(fn)!);
    return other;
  }

  slot(types: Type[]): Fn {
    if (this.p.slotted.length + 1 >= FIRST_GIVEN) throw new Error("There are too many slots");
    const fn = this.add("slot");
    this.declare(fn, types);
    fn.slot = this.p.slotted.push(fn);
    fn.isEntry = fn.isElsewhere = true;
    return fn;
  }

  slotAt(number: int, types: Type[], result: Type): Fn {
    if (number < FIRST_GIVEN || number >= SLOTS) throw new Error("There is no such slot");
    const fn = this.add("slot");
    this.take(fn, types, result);
    fn.slot = number;
    fn.isEntry = fn.isElsewhere = true;
    return fn;
  }

  anySlotLike(slot: Fn): Fn {
    if (slot.slot < FIRST_GIVEN) throw new Error(slot.name + " is no such slot");
    const fn = this.add("slots");
    this.take(fn, [...this.declared.get(slot)!, this.ts.i32], slot.ret!);
    fn.anyLike = slot;
    fn.isEntry = fn.isElsewhere = true;
    return fn;
  }

  fillingWith(slot: Fn, fn: Fn, isStandIn: boolean): Filling {
    const [wanted, given] = [this.declared.get(slot)!, this.declared.get(fn)!];
    if (slot.slot === 0 || slot.isLanded !== fn.isLanded || slot.ret !== fn.ret || wanted.length !== given.length || wanted.some((t, i) => t !== given[i])) throw new Error(fn.name + " does not fit");
    return new Filling(slot, fn, isStandIn);
  }

  /** What may go in the slot. */
  filling(slot: Fn, name: string, isStandIn: boolean): Filling {
    if (slot.slot === 0) throw new Error(slot.name + " is no slot");
    return new Filling(slot, this.another(slot, name), isStandIn);
  }

  /** Who calls a value of this type is prepared for what `like` does. */
  asValue(fn: Fn, type: Type): Var {
    if (this.facts.reach.closures.get(type)?.includes(this.like) !== true) throw new Error(this.like.name + " is no " + type.toString());
    return asValue(this.p, fn, type);
  }

  giveUp(fn: Fn): void {
    passOn(this.p, fn, this.like);
  }

  // ── instructions ──

  private isType(t: Type): boolean {
    return t.id >= 0 && this.ts.all.at(t.id) === t && t.kind < TK.Static;
  }

  private isKnown(v: Var): boolean {
    return v.kind === VK.Const ? this.isType(v.type) : v.kind !== VK.Global || this.p.globals.at(v.id) === v;
  }

  /** Constructors are for objects that have just been made. */
  private constructs(ins: Ins): boolean {
    const made = sourceOf(ins.args[0]);
    return made.type.kind === TK.Ref || (made.defs === 1 && !made.addressed && made.def?.op === Op.New);
  }

  private calls(ins: Ins): boolean {
    if (ins.op !== Op.Call) return this.known.hasCall(ins) && ins.args.length > 0;
    if (!this.known.hasCall(ins) && !this.facts.isAdopted(ins.fn!)) return false;
    const first = ins.fn!.params.at(0)?.type;
    if (ins.args.at(0)?.type.kind === TK.Fn && ins.args[0].type !== first && first?.cls?.isClosure !== true) return false;
    return !ins.fn!.isCtor || this.constructs(ins);
  }

  private isAllowed(ins: Ins): boolean {
    const owner = ins.op === Op.Store && ins.place!.projs.length === 1 ? ins.place!.projs[0].field?.owner : undefined;
    const isAdded = owner !== undefined && (owner.isStage || owner.isDeclared);
    if (canWrite(ins) && !isAdded && !this.known.writes(ins.place!)) return false;
    if (ins.op === Op.New && ins.dst!.type.cls!.isStage) return true;
    if (ins.op === Op.Conv) return this.known.hasChange(ins) || (isSimple(ins.a!.type) && isSimple(ins.dst!.type));
    if (ins.op === Op.Is) return this.isType(ins.ty!);
    if (ins.op === Op.Zero || ins.op === Op.New) return this.known.makes(ins.dst!.type);
    if (isCall(ins)) return this.calls(ins);
    return ins.op === Op.Prim ? this.known.hasPrimitive(ins) : ins.op !== Op.Suspend;
  }

  // ── functions ──

  private isAsDeclared(fn: Fn): boolean {
    const types = this.declared.get(fn)!;
    if (fn.ret !== (this.results.get(fn) ?? this.like.ret) || fn.params.length !== types.length || !fn.params.every((v, i) => v.type === types[i])) return false;
    if (fn.resumable || fn.isCtor || fn.isInit || fn.cpu !== 0 || fn.directives.length > 0 || fn.blocks.length === 0) return false;
    return fn.params.every(v => isOwn(fn, v)) && fn.vars.every((v, i) => v.id === i && this.isType(v.type));
  }

  /** What later passes find out for themselves starts from nothing. */
  private reset(fn: Fn): void {
    for (const v of fn.vars) {
      v.uses = 0;
      v.stretch = -1;
      v.named = false;
    }
    for (const b of fn.blocks) {
      b.refs = 0;
      b.labeled = b.continued = false;
      b.reachable = true;
      for (const ins of b.ins) {
        ins.withdrawClaims();
        ins.isStable = ins.isWithin = false;
        ins.throws = isCall(ins) ? ins.throws || ins.handler !== null : ins.op === Op.Throw;
        if (!ins.throws) ins.handler = null;
        if (ins.op !== Op.Prim && ins.op !== Op.Trap && ins.op !== Op.Is) ins.name = "";
      }
    }
    countDefinitions(fn);
  }

  private say(fn: Fn, ins: Ins, what: string): string {
    return lineOf(ins.module ?? fn.module, ins.pos) + ": " + what + ": " + instruction(ins).trim();
  }

  private malformed(fn: Fn): string[] {
    const blocks = new Set<Block>(fn.blocks);
    const seen = new Set<Ins>();
    const found: string[] = [];
    const cell = fn.params.at(0)?.type.cls?.isClosure === true ? fn.params[0] : null;
    for (let i = 0; i < fn.blocks.length; i++) {
      const b = fn.blocks[i];
      if (b.order !== i || !b.ended()) return ["B" + i + " is not a block"];
      for (const ins of b.ins) {
        let isSound = !seen.has(ins) && hasShape(ins) && (ins.op < Op.Jmp || ins === b.last());
        isSound &&= !(ins.doubted || ins.alone || ins.isRecorded || ins.halts || ins.sparesOld || ins.guarded !== 0);
        seen.add(ins);
        successors(ins, to => void (isSound &&= blocks.has(to)));
        eachOperand(ins, v => void (isSound &&= v !== cell && this.isKnown(v)));
        isSound &&= (ins.handler === null || blocks.has(ins.handler)) && hasOperands(fn, ins);
        if (!isSound) found.push(this.say(fn, ins, "malformed"));
      }
    }
    return found;
  }

  private complaints(run: () => void): string[] {
    const before = this.p.diags.length;
    run();
    return this.p.diags.splice(before).map(d => lineOf(d.module, d.pos) + ": " + d.message);
  }

  /** Why `fn` is not to be used. If there is no reason, it has the checks that it needs, and no others. */
  examine(fn: Fn, prove: () => void): string[] {
    if (!this.isAsDeclared(fn)) return ["It is not what its callers have been told"];
    const found = this.malformed(fn);
    if (found.length > 0) return found;
    this.reset(fn);
    found.push(...this.complaints(() => this.verifier.run([fn])));
    if (found.length > 0) return found;
    const all = fn.blocks.flatMap(b => b.ins.slice());
    for (const ins of all) if (!this.isAllowed(ins)) found.push(this.say(fn, ins, "not allowed"));
    if (found.length > 0) return found;
    found.push(...this.complaints(() => this.owners.run([fn])));
    lap("examine");
    found.push(...this.complaints(prove));
    lap("conclude");
    return found;
  }
}
