"use dough";
// Which register has the object that woven code holds on to.
import { Op, ways, WAY, Writes, writes } from "./index.ts";

const HELD = [Op.GetOwn, Op.GetKnown, Op.GetInherited, Op.GetLabelled, Op.SetOwn, Op.SetAdding, Op.SetLabelled, Op.InitOwn];
const heldForm = new Uint16Array(512);
HELD.forEach((op, i) => void (heldForm[op] = Op.GetOwnHeld + i));

// Each plus one, or 0.
let one: u32 = 0;
let other: u32 = 0;
let isReached = true;
/** By place: what all jumps there agree on. */
const agreed = new Map<u32, u32>();

export function holdNothing(): void {
  one = other = 0;
  isReached = true;
}

export function beginHolding(): void {
  agreed.clear();
  holdNothing();
}

export const isHeldIn = (register: u16): boolean => one === register + 1 || other === register + 1;

export function holdIn(register: u16): void {
  one = (register + 1) & 0xffff;
  other = 0;
}

function common(it: u32, both: u32): u32 {
  return it === (both & 0xffff) || it === both >>> 16 ? it : 0;
}

export function arriveAt(pc: u32): void {
  const both = agreed.get(pc);
  if (both === undefined) return isReached ? undefined : holdNothing();
  [one, other] = isReached ? [common(one, both), common(other, both)] : [both & 0xffff, both >>> 16];
  isReached = true;
}

export function leaveFor(pc: u32): void {
  const both = agreed.get(pc);
  agreed.set(pc, (both === undefined ? one + other * 65536 : common(one, both) + common(other, both) * 65536) >>> 0);
}

export function stopHere(): void {
  isReached = false;
}

/** From there on the registers belong to what it calls. */
function lentFrom(ops: Fixed<u16>, pc: u32, op: u16): u32 {
  return op === Op.Call || op === Op.New ? ops[pc + 3] : op === Op.CallMethod ? ops[pc + 4] : 65536;
}

export function spoils(ops: Fixed<u16>, pc: u32, op: u16, register: u32): boolean {
  return writes[op] === Writes.Anything || (writes[op] === Writes.First && ops[pc + 1] === register) || register >= lentFrom(ops, pc, op);
}

export const passesOn = (op: u16): boolean => op === Op.Mov || op === Op.ThisOf;

export function holdPast(ops: Fixed<u16>, pc: u32, op: u16): void {
  const isCopied = passesOn(op) && isHeldIn(ops[pc + 2]);
  if (one !== 0 && spoils(ops, pc, op, one - 1)) one = 0;
  if (other !== 0 && spoils(ops, pc, op, other - 1)) other = 0;
  if (isCopied) [one, other] = [ops[pc + 2] + 1, (ops[pc + 1] + 1) & 0xffff];
}

/** For the other way, which makes the call. */
export function leavePast(ops: Fixed<u16>, pc: u32, op: u16, to: u32): void {
  const [a, b] = [one, other];
  holdPast(ops, pc, op);
  leaveFor(to);
  [one, other] = [a, b];
}

/** The register with the object whose property it is about, or -1. */
export function objectAt(ops: Fixed<u16>, pc: u32, op: u16): int {
  if (op === Op.GetProp || op === Op.GetKeyed || op === Op.GetPrivate) return ops[pc + 2];
  return op === Op.SetProp || op === Op.InitProp || op === Op.SetKeyed || op === Op.SetPrivate ? ops[pc + 1] : -1;
}

export function waysThatCanHold(from: int, to: int): int {
  let count = 0;
  for (let at = from; at < to; at += WAY) if (heldForm[ways[at]] !== 0) count++;
  return count;
}

export function goByWhatIsHeld(from: int, to: int): void {
  for (let at = from; at < to; at += WAY) ways[at] = heldForm[ways[at]] || ways[at];
}
