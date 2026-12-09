// What is made in the frame only to be copied is made where the copy goes.
import { i64, int } from "dough";
import { findEscapes, isReadOnly, rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { Block, drop, eachOperand, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty } from "./ir.ts";
import { sweep } from "./order.ts";
import type { World } from "./world.ts";

const LEAST_BYTES = 9;
const MOST_TURNS = 4;
const UNKNOWN = -1;

const LAST = 1 << 30;

const enum Way {
  None,
  Reads,
  Writes,
  /** All of it. */
  Fills,
  ReadsAndWrites,
}

const both = (x: Way, y: Way): Way => (x === Way.None || x === y ? y : y === Way.None ? x : Way.ReadsAndWrites);

function offsetOf(a: Ins): int {
  let offset: i64 = 0n;
  for (; a.op === Op.Add; a = a.a) {
    if (!a.b.isConst || a.b.imm >> 24n !== 0n) return UNKNOWN;
    offset += a.b.imm;
  }
  return int(offset);
}

class Placer {
  /** A slot, and what is to stand for it. */
  private readonly joined: Ins[] = [];
  /** By slot, and last for the result: what names it, in the order of the blocks. */
  private readonly users: Ins[][];
  private readonly isTaken: Uint8Array;
  private readonly position: Int32Array;
  private readonly seen: Int32Array;
  private readonly copies: Ins[] = [];
  private clock = 0;
  private steps: int;

  /** By slot. */
  private readonly escapesBy: Ins[][];

  constructor(
    world: World,
    private readonly fn: Fn,
  ) {
    this.escapesBy = fn.slots.map((): Ins[] => []);
    findEscapes(world, fn, this.escapesBy);
    this.users = fn.slots.map((): Ins[] => []);
    this.users.push([]);
    this.isTaken = new Uint8Array(this.users.length);
    const isLost = (k: int): boolean => this.escapesBy[k].some(it => it.op !== Op.Call && it.op !== Op.Store);
    fn.slots.forEach((it, k) => void (this.isTaken[k] = it.outgoing >= 0 || isLost(k) ? 1 : 0));
    this.position = new Int32Array(fn.values);
    this.seen = new Int32Array(fn.blocks.length);
    this.steps = fn.values * 40 + 10000;
    let at = 0;
    for (const b of fn.blocks) {
      for (let i = b.first; i !== null; i = i.next) {
        const user = i;
        this.position[i.id] = at++;
        if (i.op === Op.Add || i.op === Op.Ret) continue;
        eachOperand(i, v => {
          const k = this.numberOf(v);
          if (k >= 0 && this.users[k].at(-1) !== user) this.users[k].push(user);
          if (k >= 0 && (user.op === Op.Cmp || (user.fl & Fl.Volatile) !== 0)) this.isTaken[k] = 1;
        });
        if (i.op === Op.Copy && i.imm >= i64(LEAST_BYTES)) this.copies.push(i);
      }
    }
  }

  private numberOf(v: Ins): int {
    if (v.ty !== Ty.I64) return -1;
    const root = rootOf(v);
    if (root.op === Op.Slot) return root.x;
    return root.op === Op.Param && (~root.fl & (Fl.ForResult | Fl.Safe)) === 0 ? this.fn.slots.length : -1;
  }

  /** What it does to the bytes of number `k` from `from` up to `until`. */
  private wayOf(i: Ins, k: int, from: int, until: int): Way {
    const through = (a: Ins, more: int, size: int, writes: boolean): Way => {
      if (this.numberOf(a) !== k) return Way.None;
      const at = offsetOf(a) === UNKNOWN ? UNKNOWN : offsetOf(a) + more;
      if (at >= 0 && size > 0 && (at >= until || at + size <= from)) return Way.None;
      return !writes ? Way.Reads : at >= 0 && at <= from && at + size >= until ? Way.Fills : Way.Writes;
    };
    if (i.op === Op.Store && this.numberOf(i.b) === k) return Way.ReadsAndWrites;
    if ((i.op === Op.Load || i.op === Op.Store) && (i.fl & (Fl.Reads | Fl.Writes)) !== (Fl.Reads | Fl.Writes))
      return through(i.a, int(i.imm), sizeOf(i.x), i.op === Op.Store);
    if (i.op === Op.Fill) return through(i.a, 0, int(i.imm), true);
    if (i.op === Op.Copy) return both(through(i.a, 0, int(i.imm), true), through(i.b, 0, int(i.imm), false));
    if (i.op !== Op.Call) return Way.ReadsAndWrites;
    const places = this.fn.sites[i.y].places;
    return i.args.reduce<Way>((all, v, n) => {
      if (this.numberOf(v) !== k) return all;
      if ((places[n] & Place.Fills) === 0) return both(all, (places[n] & Place.ReadOnly) !== 0 ? Way.Reads : Way.ReadsAndWrites);
      return both(all, v.op === Op.Slot && !this.fn.slots[k].hasParts ? Way.Fills : Way.Writes);
    }, Way.None);
  }

  /** `visit` says of each block that can be reached from the end of `b` whether to go on behind it. */
  private walk(b: Block, visit: (it: Block) => boolean): void {
    const work = b.succ.slice();
    while (work.length > 0 && --this.steps > 0) {
      const it = work.pop()!;
      if (this.seen[it.order] === this.clock) continue;
      this.seen[it.order] = this.clock;
      if (visit(it)) work.push(...it.succ);
    }
  }

  /** The first on each way from `birth` on of those of `all` that `count`. */
  private firstBehind(birth: Ins, all: Ins[], counts: (i: Ins) => boolean): Ins[] {
    const events = new Map<Block, Ins[]>();
    for (const i of all) {
      if (i === birth || !counts(i)) continue;
      if (events.has(i.block)) events.get(i.block)!.push(i);
      else events.set(i.block, [i]);
    }
    const found: Ins[] = [];
    const passes = (b: Block, first: int, last: int): boolean => {
      const it = events.get(b)?.find(i => this.position[i.id] > first && this.position[i.id] < last);
      if (it !== undefined) found.push(it);
      return it === undefined;
    };
    this.clock++;
    if (events.size > 0 && passes(birth.block, this.position[birth.id], LAST))
      this.walk(birth.block, b => passes(b, -1, b === birth.block ? this.position[birth.id] : LAST) && b !== birth.block);
    return found;
  }

  /** Behind the `ends` none of its users is reached, but for the first, if that makes it anew. */
  private isOver(users: Ins[], isNew: boolean, ends: Ins[]): boolean {
    const birth = users[0];
    const isUsedIn = new Set<Block>(users.map(it => it.block));
    let isGood = true;
    this.clock++;
    for (const end of ends) {
      if (end.block === birth.block && this.position[end.id] < this.position[birth.id]) isGood &&= isNew;
      else if (users.some(it => it.block === end.block && this.position[it.id] > this.position[end.id])) return false;
      else
        this.walk(end.block, b => {
          isGood &&= b === birth.block ? isNew : !isUsedIn.has(b);
          return b !== birth.block;
        });
    }
    return isGood && this.steps > 0;
  }

  private escapes(k: int): boolean {
    return k >= 0 && k < this.escapesBy.length && this.escapesBy[k].length > 0;
  }

  /** Nobody can have been told where it is. */
  private isSecretUntil(copy: Ins, k: int): boolean {
    let is = true;
    this.clock++;
    for (const i of this.escapes(k) ? this.escapesBy[k] : []) {
      is &&= i.block !== copy.block || this.position[i.id] > this.position[copy.id];
      if (is) this.walk(i.block, b => (is &&= b !== copy.block));
    }
    return is && this.steps > 0;
  }

  private beginsWith(k: int): Ins | null {
    const birth = this.users[k][0];
    this.steps -= this.users[k].length;
    return this.users[k].every(it => birth.block.dominates(it.block)) ? birth : null;
  }

  /** All of the slot `from` is copied, and nothing looks for what has been at the goal since it has been begun. */
  private canBeMadeThere(copy: Ins, from: int, to: int, at: int): boolean {
    const [birth, size] = [this.beginsWith(from), int(copy.imm)];
    if (birth === null || birth === copy || !this.isSecretUntil(copy, to)) return false;
    const there = (i: Ins): Way => this.wayOf(i, to, at, at + size);
    const isNew = this.wayOf(birth, from, 0, size) === Way.Fills;
    const comesFromThere = birth.op === Op.Copy && isNew && this.numberOf(birth.b) === to && offsetOf(birth.b) === at;
    if (!comesFromThere && there(birth) !== Way.None) return false;
    const ends = this.firstBehind(birth, this.users[to], i => there(i) !== Way.None);
    const replaces = (i: Ins): boolean => there(i) === Way.Fills || (there(i) === Way.Writes && to === this.fn.slots.length);
    if (!ends.includes(copy) || !ends.every(i => replaces(i) && (i === copy || this.wayOf(i, from, 0, size) === Way.None))) return false;
    if (!this.isOver(this.users[from], isNew, ends)) return false;
    if (comesFromThere) drop(birth);
    return true;
  }

  /** All of the slot `to` is a copy, which is only read, and only while the original is the same. */
  private canBeReadThere(copy: Ins, from: int, to: int, at: int): boolean {
    const size = int(copy.imm);
    if (this.escapes(to)) return false;
    if (this.beginsWith(to) !== copy || !this.users[to].every(i => i === copy || this.wayOf(i, to, 0, size) === Way.Reads)) return false;
    if (from < 0) return true;
    const changes = (i: Ins): boolean => this.wayOf(i, from, at, at + size) > Way.Reads;
    const ends = this.firstBehind(copy, this.users[from], changes);
    return ends.every(i => this.wayOf(i, to, 0, size) === Way.None) && this.isOver(this.users[to], true, ends);
  }

  /** `other` is to stand for the slot. */
  private join(copy: Ins, slot: Ins, other: Ins, isSound: (at: int) => boolean): boolean {
    const [fn, root, at] = [this.fn, rootOf(other), offsetOf(other)];
    if (slot.op !== Op.Slot || copy.imm !== i64(fn.slots[slot.x].size) || fn.slots[slot.x].incoming >= 0 || at === UNKNOWN) return false;
    const align = fn.slots[slot.x].align;
    if (at % align !== 0 || (align > 8 && (root.op !== Op.Slot || fn.slots[root.x].incoming >= 0)) || !isSound(at)) return false;
    if (root.op === Op.Slot) {
      fn.slots[root.x].align = Math.max(fn.slots[root.x].align, align);
      if (at < 256) fn.slots[root.x].numbers &= ~(~fn.slots[slot.x].numbers << (at >> 3));
      fn.slots[root.x].hasParts ||= fn.slots[slot.x].hasParts || fn.slots[slot.x].size < fn.slots[root.x].size;
    }
    let start = fn.entry.first!;
    while (start.op === Op.Param) start = start.next!;
    this.joined.push(slot, at === 0 ? root : insertBefore(start, fn.make2(Op.Add, Ty.I64, root, fn.const(Ty.I64, i64(at)))));
    drop(copy);
    return true;
  }

  run(): boolean {
    for (const copy of this.copies.sort((x, y) => y.block.frequency - x.block.frequency || x.id - y.id)) {
      if (copy.op !== Op.Copy) continue;
      const [from, to] = [this.numberOf(copy.b), this.numberOf(copy.a)];
      if (to < 0 || to === from || this.isTaken[to] === 1 || (from < 0 ? !isReadOnly(rootOf(copy.b)) : this.isTaken[from] === 1)) continue;
      if (this.escapes(from)) continue;
      if (
        !this.join(copy, copy.b, copy.a, at => this.canBeMadeThere(copy, from, to, at)) &&
        !this.join(copy, copy.a, copy.b, at => this.canBeReadThere(copy, from, to, at))
      )
        continue;
      this.isTaken[to] = 1;
      if (from >= 0) this.isTaken[from] = 1;
    }
    for (let k = 0; k < this.joined.length; k += 2) this.joined[k].to = this.joined[k + 1];
    return this.joined.length > 0;
  }
}

/** Needs the order and the frequencies. */
export function makeInPlace(world: World, fn: Fn): boolean {
  let did = false;
  for (let turn = 0; turn < MOST_TURNS && fn.slots.length > 0; turn++) {
    if (!new Placer(world, fn).run()) break;
    sweep(fn);
    did = true;
  }
  return did;
}
