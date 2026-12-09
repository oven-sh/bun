"use dough";
import { instruction } from "./dump.ts";
import { Fn, Ins, Op, Place, Signature, VK, isForked } from "./ir.ts";
import { Reach } from "./reach.ts";
import { Slot, TK, Type } from "./types.ts";

/** Nothing can go wrong with these if the operands have their types, or the certifier has a rule for them. */
export const HARMLESS = new Set<string>(
  (
    "vecPush vecPop vecReserve vecTruncate vecSwap vecInsert vecRemove vecDrain vecInsertAll vecAppendCopies vecMove vecPut vecClaim lodge " +
    "holdsAddress typedNew typedStale typedLarger typedWider typedMoved typedNear typedOne typedOffset typedSub typedCopy typedSame fixedNew textNew longerTextNew isZero fixedCopy fixedLoad fixedSame bytesOf bytesOfUnits unitsOf tail atLeast windowAt " +
    "stackUsed stackInUse stackIsLow stackLeft load16 load32 load64 atomicLoad store16 store32 store64 sqrt trunc floor ceil round clz32 clz64 ctz64 popcount " +
    "truncated mulHigh bitOf bitsOf bitsOf32 rawOf rawOf32 floatOf floatOf32 toFloat orNaN addressHash hashOfKey originOf single sameWord mayBeNumber clock busy ticks cycles isTask isOut isMine isAimedAt stageOf finalOf fieldInOrder hasSpot numberAtSpot putAtSpot"
  ).split(" "),
);

export function isCall(ins: Ins): boolean {
  return ins.op >= Op.Call && ins.op <= Op.CallValue;
}

/** It, or a view that it makes, can change what is at its place. */
export function canWrite(ins: Ins): boolean {
  return ins.op >= Op.Store && ins.op <= Op.MoveIn;
}

/** Copies of it do nothing that only the library may do. */
export function keepsOut(fn: Fn): boolean {
  const isFine = (ins: Ins): boolean => (ins.op === Op.Prim ? HARMLESS.has(ins.name) : ins.module?.isLib !== true || !(isCall(ins) || canWrite(ins) || ins.op === Op.New));
  return fn.blocks.every(b => b.ins.every(isFine));
}

function eachKey(place: Place, visit: (key: int) => void): void {
  if (place.base.kind === VK.Global) visit(place.base.index);
  for (const s of place.projs) if (s.field !== null) visit(s.field.key);
}

function changeOf(ins: Ins): string {
  return ins.a!.type.id + ">" + ins.dst!.type.id + ins.wraps;
}

/** What the checked code does that copies are made of. */
export class Vocabulary {
  private readonly primitives = new Map<Signature | null, string>();
  private readonly functions = new Set<Fn>();
  private readonly slots = new Set<Slot>();
  private readonly types = new Set<Type>();
  private readonly keys = new Set<int>();
  private readonly changes = new Set<string>();

  constructor(reach: Reach, roots: Fn[], canOpen: (fn: Fn) => boolean) {
    const sources = new Set<Fn>(roots);
    for (const fn of sources) {
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          this.learn(ins);
          for (const t of reach.targets(ins)) this.functions.add(t);
          for (const t of reach.targets(ins)) if (canOpen(t)) sources.add(t);
        }
      }
    }
    const needsCare = (fn: Fn): boolean =>
      fn.resumable || isForked(fn);
    for (const fn of [...this.functions]) if (needsCare(fn)) this.functions.delete(fn);
  }

  forgetAllBut(fns: Set<Fn>, slots: Set<Slot>, types: Set<Type>, keys: Set<int>): void {
    for (const fn of [...this.functions]) if (!fns.has(fn)) this.functions.delete(fn);
    for (const slot of [...this.slots]) if (!slots.has(slot)) this.slots.delete(slot);
    for (const t of [...this.types]) if (!types.has(t)) this.types.delete(t);
    for (const key of [...this.keys]) if (!keys.has(key)) this.keys.delete(key);
    for (const s of [...this.primitives.keys()]) if (s?.types().some(t => t !== null && !types.has(t)) === true) this.primitives.delete(s);
  }

  private learn(ins: Ins): void {
    if (ins.op === Op.New || ins.op === Op.Zero) this.types.add(ins.dst!.type);
    if (ins.op === Op.CallValue) this.types.add(ins.ty!);
    if (ins.op === Op.CallSlot) this.slots.add(ins.slot!);
    if (ins.op === Op.Conv) this.changes.add(changeOf(ins));
    if (canWrite(ins)) eachKey(ins.place!, key => void this.keys.add(key));
    if (ins.op === Op.Prim && (HARMLESS.has(ins.name) || ins.name.startsWith("v_"))) this.primitives.set(ins.signature, instruction(ins));
  }

  hasPrimitive(ins: Ins): boolean {
    const signature = ins.signature;
    return (signature !== null && (this.primitives.has(signature) || this.hasLike(signature))) || ["tail", "atLeast", "enterStage", "readFar", "writeFar"].includes(ins.name);
  }

  private spellings: Gc<Set<string>> | null = null;

  /** What is lowered late has signatures of its own. */
  private hasLike(s: Signature): boolean {
    this.spellings ??= new Set<string>([...this.primitives.keys()].map(each => each?.spelled() ?? ""));
    return this.spellings.has(s.spelled());
  }

  hasFunction(fn: Fn): boolean {
    return this.functions.has(fn);
  }

  hasCall(ins: Ins): boolean {
    return ins.op === Op.Call ? this.functions.has(ins.fn!) : ins.op === Op.CallSlot ? this.slots.has(ins.slot!) : this.types.has(ins.ty!);
  }

  makes(t: Type): boolean {
    return this.types.has(t);
  }

  writes(place: Place): boolean {
    let all = true;
    eachKey(place, key => void (all &&= this.keys.has(key)));
    return all;
  }

  hasChange(ins: Ins): boolean {
    return this.changes.has(changeOf(ins));
  }

  /** What there is of the library, for whoever has to answer for it. */
  describe(names: string[]): string {
    const all = [...this.primitives.values()];
    for (const fn of this.functions) if (fn.module.isLib) all.push("call " + fn.name + " " + fn.module.path);
    for (const t of this.types) if (t.kind !== TK.Fn && t.cls?.module?.isLib !== false) all.push("make " + t.toString());
    for (const key of this.keys) all.push("write " + names[key]);
    return all.join("\n");
  }
}
