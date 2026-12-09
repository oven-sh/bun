// The body of a function in place of a call.
import { i64, int } from "dough";
import { FN_256, FN_512, FN_INLINE, FN_VEX } from "../all.ts";
import { rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { splitBehind } from "./edges.ts";
import { Block, Fl, Fn, Ins, insertBefore, Op, Ty, unlink } from "./ir.ts";
import { jumpAt, order, sweep } from "./order.ts";
import { unpackInto } from "./pack.ts";
import type { Summary } from "./summary.ts";
import type { World } from "./world.ts";

/** The most that a function may weigh, if nothing speaks for it and if it is declared `inline`, and if nothing else calls it. */
const PLAIN = 45;
const HINTED = 65;
export const ONLY = 3000;
/** Who makes calls gains less from being spared one. */
const LESS_FOR_CALL = 8;
/** If the call has been seen to be hot. What is reached so much less often than what is hot is not worth more code. */
const HOT = 300;
const SELDOM = 100;
/** If nothing has been seen, and the call seems to be made so often each time that the function is. */
const OFTEN = 60;
const CALLED_OFTEN = 105;
const MOST_CALLS = 0.5;
export const MANY_TURNS = 8;
const placeOf = (place: u32): u32 => (place & ~Place.Told) >>> 0;

function isWorth(world: World, fn: Fn, call: Ins, it: Summary, isOnly: boolean, room: int): boolean {
  const [code, site] = [it.code, fn.sites[call.y]];
  if (!it.canBeCopied || (code.features & ~fn.features) !== 0 || (code.flags & ~fn.flags & FN_VEX) !== 0 || site.vectors >= 0) return false;
  if (it.hasToJump && (call.fl & Fl.HasToJump) === 0) return false;
  let weight = it.size + ((it.whole - it.size) >> 2) - call.args.length - 4;
  if (weight <= 0) return true;
  if (call.block.isCold) return isOnly && it.whole < 60;
  if (isOnly) return it.whole <= ONLY;
  if (fn.isSmall && call.block.depth === 0) return weight <= 4;
  for (let at = 0; at < it.savings.length; at += 3) {
    const k = site.places.findIndex(place => placeOf(place) === it.savings[at]);
    if (k >= 0 && call.args[k].floats) weight -= it.savings[at + 1];
    if (k >= 0 && rootOf(call.args[k]).op === Op.Slot) weight -= it.savings[at + 2];
  }
  let most = (code.flags & FN_INLINE) !== 0 ? HINTED : PLAIN;
  if (call.block.depth === 0) most -= it.callsMade * LESS_FOR_CALL;
  if (fn.entered < 0 && call.block.frequency >= OFTEN) most = CALLED_OFTEN;
  const count = fn.entered * call.block.frequency;
  // A copy of what is mostly called from elsewhere is not in the cache.
  const staysCached = count >= world.hottest || count >= MOST_CALLS * code.entered || call.block.frequency >= MANY_TURNS;
  if (count >= world.hot) weight -= (it.seldom * 3) >> 2;
  if (count >= world.hot && staysCached) return weight <= HOT && it.whole <= room * 2;
  if (fn.entered > 0 && count * SELDOM < world.hot) return weight <= 9;
  return weight <= (call.block.frequency < 0.02 ? 9 : most) && it.whole <= room;
}

/** A call that has been repeated passes the same slot in each place. `passed`: by slot, how often. */
function ownCopies(fn: Fn, call: Ins, passed: Map<int, int>): void {
  call.args.forEach((v, k) => {
    if ((fn.sites[call.y].places[k] & Place.Copy) === 0 || passed.get(v.x)! < 2) return;
    passed.set(v.x, passed.get(v.x)! - 1);
    const slot = fn.slots[v.x];
    call.args[k] = fn.newSlot(slot.size, slot.align, slot.numbers);
    const move = insertBefore(call, fn.make2(Op.Copy, Ty.Void, call.args[k], v));
    [move.imm, move.fl] = [i64(slot.size), Fl.Reads | Fl.Writes];
  });
}

/** False if they do not agree on what is passed. Then the copy stays where nothing leads. */
function substitute(fn: Fn, call: Ins, it: Summary, passed: Map<int, int>): boolean {
  const [site, firstSlot] = [fn.sites[call.y], fn.slots.length];
  const blocks = unpackInto(fn, it.code);
  const argument = (place: u32): Ins | undefined => call.args[site.places.findIndex(one => placeOf(one) === place)];
  const ends = blocks.filter(b => b.end.op === Op.Ret);
  let agree = ends.every(b => b.end.args.length === site.results.length && b.end.args.every((v, k) => v.ty === site.results[k]));
  for (let i = blocks[0].first; i !== null; i = i.next) if (i.op === Op.Param) agree &&= argument(i.x)?.ty === i.ty;
  for (let k = firstSlot; k < fn.slots.length; k++) {
    const slot = fn.slots[k];
    if (slot.incoming >= 0)
      agree &&=
        fn.slots[argument(slot.incoming * 0x1000 + Place.Copy)?.x ?? k].size >= slot.size &&
        argument(slot.incoming * 0x1000 + Place.Copy) !== undefined;
  }
  if (!agree) {
    for (let k = firstSlot; k < fn.slots.length; k++) fn.slots[k].incoming = fn.slots[k].outgoing = -1;
    return false;
  }
  for (let i = blocks[0].first; i !== null; i = i.next) {
    if (i.op !== Op.Param) continue;
    i.to = argument(i.x)!;
    unlink(i);
  }
  ownCopies(fn, call, passed);
  call.args.forEach((v, k) => void ((site.places[k] & Place.Copy) !== 0 && (fn.slots[v.x].outgoing = -1)));
  for (let k = firstSlot; k < fn.slots.length; k++) {
    if (fn.slots[k].incoming < 0) continue;
    const given = argument(fn.slots[k].incoming * 0x1000 + Place.Copy)!;
    fn.slots[given.x].align = Math.max(fn.slots[given.x].align, fn.slots[k].align);
    fn.float(Op.Slot, given.ty, k, 0n).to = given;
    fn.slots[k].incoming = -1;
  }
  const from = call.block;
  const rest = splitBehind(fn, call);
  const results = site.results.map(ty => fn.phi(rest, ty));
  if (results.length === 1) call.to = results[0];
  for (let i = rest.first!; i.op === Op.Result; i = rest.first!) {
    i.to = results[i.x];
    unlink(i);
  }
  unlink(call);
  jumpAt(fn, from, blocks[0]);
  for (const b of ends) {
    b.end.args.forEach((v, k) => void results[k].args.push(v));
    unlink(b.end);
    jumpAt(fn, b, rest);
  }
  fn.flags = (fn.flags | (it.code.flags & (FN_256 | FN_512))) >>> 0;
  return true;
}

/** Needs to know how often blocks run. Returns whether anything has been done. */
export function inlineCalls(world: World, fn: Fn, size: int): boolean {
  const calls: Ins[] = [];
  const passed = new Map<int, int>();
  let learns = false;
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      const places = i.op === Op.Call || i.op === Op.Tail ? fn.sites[i.y].places : null;
      if (places !== null) i.args.forEach((v, k) => void ((places[k] & Place.Copy) !== 0 && passed.set(v.x, (passed.get(v.x) ?? 0) + 1)));
      if (i.op !== Op.Call || (i.fl & (Fl.Direct | Fl.ThroughWord)) !== Fl.Direct) continue;
      const before = i.fl;
      i.fl = (i.fl & ~(Fl.Reads | Fl.Writes | Fl.Stays)) | world.effects[i.x];
      learns ||= i.fl !== before;
      if (world.finished[i.x] !== null) calls.push(i);
    }
  }
  calls.sort((x, y) => y.block.frequency - x.block.frequency || x.id - y.id);
  const blocks = fn.blocks.length;
  let [room, did] = [Math.max(size * 2, 1500), false];
  for (const call of calls) {
    const it = world.finished[call.x]!;
    if (!isWorth(world, fn, call, it, world.isCalledOnce[call.x], room) || !substitute(fn, call, it, passed)) continue;
    room -= it.whole;
    did = true;
  }
  if (learns) cutBehindEnds(fn);
  if (fn.blocks.length === blocks && !learns) return false;
  order(fn);
  sweep(fn);
  return did || learns;
}

/** Nothing follows a call that does not return. */
function cutBehindEnds(fn: Fn): void {
  for (const b of fn.blocks.slice()) {
    let i = b.first;
    while (i !== null && (i.fl & Fl.NoReturn) === 0) i = i.next;
    if (i === null || i.next === null || i.next!.op === Op.Unreachable || (i.fl & Fl.HasToJump) !== 0) continue;
    const rest: Block = splitBehind(fn, i);
    b.append(fn.make(Op.Unreachable, rest.end.ty));
  }
}
