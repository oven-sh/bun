// Where and when a value is computed: outside of loops, and not ahead of a way that does not need it.
import { i64, int } from "dough";
import { FIRST_PATH } from "../all.ts";
import { Aliases, findEscapes, rootOf } from "./alias.ts";
import { canRunAnyway, forgetPromises } from "./flow.ts";
import {
  Block,
  drop,
  eachOperand,
  Fl,
  Fn,
  Ins,
  insertBefore,
  Loop,
  mapOperands,
  Op,
  resolveOperands,
  sizeOf,
  Ty,
  unlink,
  unsignedOf,
} from "./ir.ts";
import { takesLong } from "./lanes.ts";
import { commonDominator, sweep } from "./order.ts";
import { partIn } from "./parts.ts";
import type { World } from "./world.ts";

const canMove = (i: Ins): boolean => (i.isPure && !i.mayTrap && i.ty !== Ty.Void) || (i.fl & (Fl.Fixed | Fl.Volatile)) === Fl.Fixed;
const canRise = (i: Ins): boolean => canMove(i) && canRunAnyway(i) && i.op !== Op.Cmp;
const scales = (v: Ins): boolean => v.op === Op.Shl && v.b.isConst && v.b.imm <= 3n;
const MOST_COPIES = 12;
const MOST_CASES = 48;
const MOST_ARMS = 24;
const SELDOM_NEEDED = 0.7;
const CROWD = 12;
const MOST_BETWEEN = 12;

export const isSlow = (i: Ins): boolean =>
  (i.op >= Op.Mul && i.op <= Op.UMod) ||
  i.op === Op.Sqrt ||
  i.op === Op.MulHi ||
  i.op === Op.UMulHi ||
  (i.ty >= Ty.V128 && (i.op === Op.Insn || (i.op === Op.Lanes && takesLong(i.x))));

function variablesIn(i: Ins): int {
  let count = 0;
  eachOperand(i, v => void (count += v.floats ? 0 : 1));
  return count;
}

/** Where nothing else of what has been loaded is needed. */
function loadParts(b: Block): boolean {
  let did = false;
  for (let i = b.last; i !== null; i = i.prev) {
    const { of, by, mask } = partIn(i);
    const size = mask === 0xffn ? 1 : mask === 0xffffn ? 2 : mask === 0xffffffffn ? 4 : 0;
    if (of === i || of.op !== Op.Load || of.block !== b || of.writes || (of.fl & Fl.Once) !== 0 || of.x !== unsignedOf(sizeOf(of.x)))
      continue;
    const left = sizeOf(of.x) + (by >> 3);
    if (size === 0 || by > 0 || (by & 7) !== 0 || size > left || size === sizeOf(of.x)) continue;
    let isAlone = true;
    for (let v = i.a; isAlone; v = v.a) {
      isAlone = v.uses === 1;
      if (v === of) break;
    }
    if (!isAlone) continue;
    [of.x, of.ty, of.y, of.known] = [unsignedOf(size), Ty.I32, 0, null];
    of.imm -= i64(by >> 3);
    of.fl &= ~(Fl.Aligned | Fl.Bool);
    if (i.ty === Ty.I64) i.become(Op.Zext, of, null);
    else i.to = of;
    i.fl = 0;
    did = true;
    // What lies between is no longer looked at.
    of.uses = 2;
  }
  return did;
}

class Placer {
  // By value: the first block in which its operands are there, and what dominates its uses.
  private readonly early: Block[] = [];
  private readonly late: (Block | null)[] = [];
  // Its uses: who, or the phi, and where.
  private readonly firstUse: i32[] = [];
  private readonly nextUse: i32[] = [0];
  private readonly users: Ins[];
  private readonly places: Block[];
  // How long a value is kept for what is warm and for what is cold, and, by block, where the last way to it gets cold: twice the order.
  private readonly warmUntil: i32[] = [];
  private readonly coldUntil: i32[] = [];
  private readonly entered: i32[] = [];
  /** By block: the first of what has come up to it. */
  private readonly risen: (Ins | null)[] = [];

  /** By block: whether it writes, from where the walk has got to on. */
  private readonly writes: boolean[] = [];
  /** By block: 1 or 2, once it has been asked. */
  private readonly quiet: u8[] = [];

  /** By block: what writes, from where the walk has got to on. */
  private readonly writers: Ins[][] = [];
  /** By block: the clock, if what is being placed is used in it, and if it is used in what it dominates. */
  private readonly isUsedIn: Int32Array;
  private readonly isUsedBelow: Int32Array;
  private clock = 0;
  private steps: int;

  constructor(
    private readonly fn: Fn,
    private readonly aliases: Aliases,
  ) {
    this.isUsedIn = new Int32Array(fn.blocks.length);
    this.isUsedBelow = new Int32Array(fn.blocks.length);
    this.steps = fn.values * 20 + 2000;
    this.users = [fn.entry.end];
    this.places = [fn.entry];
    for (let v = 0; v < fn.values; v++) this.makeRoom();
    for (const b of fn.blocks) {
      this.risen.push(b.end);
      let last = 1;
      for (const from of b.pred)
        last = Math.max(last, !from.isCold ? from.order * 2 + 1 : from.order < b.order ? this.entered[from.order] : 0);
      this.entered.push(last);
    }
  }

  private makeRoom(): void {
    this.early.push(this.fn.entry);
    this.late.push(null);
    this.firstUse.push(0);
    this.warmUntil.push(0);
    this.coldUntil.push(0);
  }

  private use(v: Ins, user: Ins, b: Block): void {
    if (v.floats) return;
    const known = this.late[v.id];
    this.late[v.id] = known === null ? b : commonDominator(known, b);
    this.nextUse.push(this.firstUse[v.id]);
    this.users.push(user);
    this.firstUse[v.id] = this.places.push(b) - 1;
    if (b.isCold) return void (this.coldUntil[v.id] = Math.max(this.coldUntil[v.id], this.entered[b.order]));
    let until = b.order * 2 + (user.op === Op.Phi ? 2 : 0);
    for (let loop = b.loop; loop !== null && !loop.has(v.block); loop = loop.outer)
      until = loop.blocks[loop.blocks.length - 1].order * 2 + 2;
    this.warmUntil[v.id] = Math.max(this.warmUntil[v.id], until);
  }

  private hasRisen = false;
  private readonly free = new Set<Ins>();
  private readonly crowded = new Map<Loop, boolean>();

  private putFirst(i: Ins, b: Block): void {
    insertBefore(b.first!, i);
  }

  /** Ahead of who uses it, and behind what it uses, which is there or still to come. */
  private put(i: Ins, from: Block, to: Block): void {
    if (from.dominates(to)) return this.putFirst(i, to);
    this.risen[to.order] = insertBefore(this.risen[to.order]!, i);
    this.hasRisen = true;
    forgetPromises(i);
  }

  /** It has to be kept anyway up to there, or can be computed from such. */
  private isAtHand(v: Ins, at: i32, depth: int): boolean {
    if (v.floats || this.warmUntil[v.id] > at || this.coldUntil[v.id] >= at) return true;
    let can = depth > 0 && canMove(v) && v.op !== Op.Insn;
    if (can) eachOperand(v, o => void (can &&= this.isAtHand(o, at, depth - 1)));
    return can;
  }

  /** Blocks that hardly ever run compute it themselves, if no others use it, or if it would be kept for them alone. */
  private spread(i: Ins): void {
    let [count, isAll] = [0, true];
    for (let u = this.firstUse[i.id]; u !== 0 && isAll; u = this.nextUse[u])
      isAll = this.places[u].isCold && (++count <= MOST_COPIES || this.fn.isStencil);
    const suits = (b: Block): boolean => {
      let can = b.isCold && this.warmUntil[i.id] <= this.entered[b.order];
      if (can) eachOperand(i, v => void (can &&= this.isAtHand(v, this.entered[b.order], 2)));
      return can;
    };
    let copies = 0;
    this.handOut(i, (user, b) => isAll || (copies < MOST_COPIES && suits(b) && ++copies > 0));
  }

  /** The blocks in which a user wants that get one of their own. */
  private handOut(i: Ins, wantsOwn: (user: Ins, b: Block) => boolean): void {
    const twins = new Map<Block, Ins>();
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      const b = this.places[u];
      if (!twins.has(b) && wantsOwn(this.users[u], b)) {
        const twin = this.fn.clone(i);
        twin.known = i.known;
        twin.mark = this.fn.epoch;
        this.makeRoom();
        this.put(twin, i.block, b);
        twins.set(b, twin);
        eachOperand(twin, v => {
          v.uses++;
          this.use(v, twin, b);
        });
      }
    }
    let [left, late]: [i32, Block | null] = [0, null];
    for (let u = this.firstUse[i.id]; u !== 0;) {
      const [user, b, next] = [this.users[u], this.places[u], this.nextUse[u]];
      const twin = twins.get(b);
      if (twin === undefined) {
        this.nextUse[u] = left;
        left = u;
        late = late === null ? b : commonDominator(late, b);
      } else if (user.op === Op.Phi) user.args[user.block.pred.indexOf(b)] = twin;
      else mapOperands(user, v => (v === i ? twin : v));
      if (twin !== undefined) {
        twin.uses++;
        i.uses--;
      }
      u = next;
    }
    this.firstUse[i.id] = left;
    this.late[i.id] = late;
  }

  /** It is only part of addresses, and what it is made of is kept throughout the loop anyway. */
  private costsNothing(i: Ins, b: Block): boolean {
    if ((i.op !== Op.Add && !scales(i)) || b.loop === null) return false;
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      const user = this.users[u];
      if (scales(i) ? !this.free.has(user) : user.a !== i || !(user.op === Op.Load || (user.op === Op.Store && user.b !== i))) return false;
    }
    const end = b.loop.blocks[b.loop.blocks.length - 1].order * 2;
    const isKept = (v: Ins): boolean => this.warmUntil[(scales(v) ? v.a : v).id] > end;
    if (!scales(i) && !(isKept(i.a) && isKept(i.b))) return false;
    if (this.early[i.id].depth < b.depth) this.free.add(i);
    return true;
  }

  /** More is kept throughout than there are registers for. */
  private isCrowded(loop: Loop): boolean {
    if (!this.crowded.has(loop)) {
      const kept = new Set<Ins>(loop.head.phis.filter(phi => phi.isInt));
      const note = (v: Ins): void => void (v.isInt && !v.floats && !loop.has(v.block) && kept.add(v));
      for (let k = 0; k < loop.blocks.length && kept.size < CROWD; k++)
        for (let i = loop.blocks[k].isCold ? null : loop.blocks[k].first; i !== null; i = i.next) eachOperand(i, note);
      this.crowded.set(loop, kept.size >= CROWD);
    }
    return this.crowded.get(loop)!;
  }

  /** To make it again in a long turn takes no more than to put it away and get it back. */
  private staysIn(i: Ins, loop: Loop | null): boolean {
    if (loop === null || loop.inner.length === 0 || !i.isInt || isSlow(i) || i.op === Op.Load || this.fn.isStencil) return false;
    const end = loop.blocks[loop.blocks.length - 1].order * 2;
    let can = true;
    eachOperand(i, v => void (can &&= this.isAtHand(v, end, 2)));
    return can && this.isCrowded(loop);
  }

  private place(i: Ins): void {
    const here = i.block;
    if (this.coldUntil[i.id] > 0 && !this.late[i.id]!.isCold && !here.isCold && i.op !== Op.Insn && canMove(i)) {
      this.spread(i);
      if (i.uses === 0) return drop(i);
    }
    if (this.coldUntil[i.id] > 0 && !here.isCold) this.leaveToCold(i);
    this.leaveToAddresses(i);
    if (i.uses === 0 && i.op === Op.Add) return drop(i);
    const late = this.late[i.id];
    if (late !== null && canMove(i)) {
      let best = late;
      const isBelow = here.dominates(late);
      const mayGo = (b: Block): boolean => b.depth >= best.depth || !this.staysIn(i, best.loop);
      for (let b = late; isBelow && b !== here;) if ((b = b.idom).frequency < best.frequency * 0.99 && mayGo(b)) best = b;
      if (isBelow && best.frequency > here.frequency * 0.9 && variablesIn(i) > 1 && mayGo(here)) best = here;
      const early = this.costsNothing(i, best) ? best : this.early[i.id];
      for (let b = isBelow && mayGo(here) ? here : best; b.depth > early.depth && b !== early;)
        if ((b = b.idom).depth < best.depth && b.frequency < best.frequency && mayGo(b)) best = b;
      if (best !== here) {
        unlink(i);
        this.put(i, here, best);
      }
    }
    if (late !== null && i.block === here && this.goIntoArms(i)) return;
    if (late !== null && late !== here && i.op === Op.Load && i.block === here) this.sink(i, late);
    if (late === i.block && this.branchOut(i)) return;
    eachOperand(i, v => this.use(v, i, i.block));
  }

  /** What is warm has it as a part of an address. */
  private leaveToCold(i: Ins): void {
    if (i.ty !== Ty.I64 || !(scales(i) || (i.op === Op.Add && variablesIn(i) === 2 && (i.fl & Fl.Loose) === 0))) return;
    let [warm, cold] = [0, 0];
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      const user = this.users[u];
      if (this.places[u].isCold) cold++;
      else if (scales(i)) warm += user.op === Op.Add && user.uses === 1 ? 1 : 3;
      else warm += user.a === i && (user.op === Op.Load || (user.op === Op.Store && user.b !== i)) ? 1 : 3;
    }
    if (warm > 0 && warm <= 2 && cold <= MOST_COPIES) this.handOut(i, (user, b) => b.isCold);
  }

  /** A sum of what is kept anyway is part of addresses. The few that want it as a number compute it themselves. */
  private leaveToAddresses(i: Ins): void {
    const loop = i.block.loop;
    if (i.op !== Op.Add || i.ty !== Ty.I64 || loop === null || variablesIn(i) !== 2 || this.fn.isStencil) return;
    const isKept = (v: Ins): boolean => this.warmUntil[(v.op === Op.Zext && v.a.ty === Ty.I32 ? v.a : v).id] > this.warmUntil[i.id];
    if (!isKept(i.a) || !isKept(i.b)) return;
    const isAddress = (user: Ins): boolean => user.a === i && (user.op === Op.Load || (user.op === Op.Store && user.b !== i));
    const blocks = new Set<Block>();
    let often: number = 0.0;
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      if (isAddress(this.users[u]) || blocks.has(this.places[u])) continue;
      blocks.add(this.places[u]);
      often += this.places[u].frequency;
    }
    if (blocks.size > 0 && !blocks.has(i.block) && often <= i.block.frequency * SELDOM_NEEDED)
      this.handOut(i, (user, b) => !isAddress(user));
  }

  /** The ways that need it get it for themselves, if most of the time none is taken. */
  private branchOut(i: Ins): boolean {
    const here = i.block;
    const isLoad = i.op === Op.Load && !canMove(i);
    if (here.succ.length < 2 || this.fn.isStencil) return false;
    let relieves = here.end.op === Op.Switch && !isLoad && i.isInt && !this.fn.isSmall;
    if (relieves) eachOperand(i, v => void (relieves &&= v.floats || this.warmUntil[v.id] > here.order * 2 + 1));
    if (
      isLoad ? i.writes || this.writes[here.order] : !canMove(i) || variablesIn(i) > (relieves ? 2 : 1) || variablesIn(i) === 0 || isSlow(i)
    )
      return false;
    const wayTo = (b: Block): Block => {
      while (b.idom !== here) b = b.idom;
      return b;
    };
    const ways = new Set<Block>();
    let often: number = 0.0;
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      if (this.places[u] === here) return false;
      const way = wayTo(this.places[u]);
      if (ways.has(way)) continue;
      // Nothing is loaded twice.
      if (isLoad && way.pred.length > 1) return false;
      ways.add(way);
      often += way.frequency;
    }
    if (ways.size < 2 || ways.size > (relieves ? MOST_CASES : MOST_COPIES) || often > here.frequency * (relieves ? 1.01 : SELDOM_NEEDED))
      return false;
    const twins = new Map<Block, Ins>();
    for (let u = this.firstUse[i.id]; u !== 0;) {
      const [user, b, next] = [this.users[u], this.places[u], this.nextUse[u]];
      const way = wayTo(b);
      if (!twins.has(way)) {
        const it = this.fn.cloneForWay(i);
        it.known = i.known;
        this.makeRoom();
        this.early[it.id] = way;
        this.putFirst(it, way);
        eachOperand(it, v => void v.uses++);
        twins.set(way, it);
      }
      const twin = twins.get(way)!;
      if (user.op === Op.Phi) user.args[user.block.pred.indexOf(b)] = twin;
      else mapOperands(user, v => (v === i ? twin : v));
      twin.uses++;
      this.nextUse[u] = this.firstUse[twin.id];
      this.firstUse[twin.id] = u;
      const late = this.late[twin.id];
      this.late[twin.id] = late === null ? b : commonDominator(late, b);
      u = next;
    }
    eachOperand(i, v => void v.uses--);
    unlink(i);
    for (const twin of twins.values()) this.place(twin);
    return true;
  }

  /** A store gives memory another type. What is reused has been given back, which takes more than a store to a field. */
  private isChangedIn(b: Block, load: Ins): boolean {
    const isInFrame = rootOf(load.a).op === Op.Slot;
    this.steps -= this.writers[b.order].length;
    return this.writers[b.order].some(
      it =>
        (it.fl & (Fl.Volatile | Fl.Once)) !== 0 ||
        this.aliases.mayChange(it, load.a, load.imm, sizeOf(load.x), isInFrame || it.y < FIRST_PATH ? 0 : load.y),
    );
  }

  /** On the ways from its dominator nothing changes `i`, and nobody else gets it. */
  private canWaitFor(b: Block, i: Ins): boolean {
    if (b.headsLoop || b.depth > b.idom.depth || (b.loop !== null && b.loop!.isIrregular)) return false;
    const between = [b];
    for (let k = 0; k < between.length; k++)
      for (const from of between[k].pred) {
        if (from === b.idom || between.includes(from)) continue;
        if (between.push(from) > MOST_BETWEEN || this.isUsedBelow[from.order] === this.clock) return false;
        if (i.op === Op.Load && this.isChangedIn(from, i)) return false;
      }
    return true;
  }

  /** Where it is made, once on each way from `b` that needs it. */
  private findArms(b: Block, i: Ins, arms: Block[]): void {
    const stays = this.isUsedIn[b.order] === this.clock || --this.steps < 0 || (i.op === Op.Load && this.isChangedIn(b, i));
    const kids = stays ? [] : b.kids.filter(it => this.isUsedBelow[it.order] === this.clock);
    if (stays || !kids.every(it => this.canWaitFor(it, i))) arms.push(b);
    else for (const it of kids) this.findArms(it, i, arms);
  }

  /** What is loaded, and the parts that are taken of it, are left to those who need them. */
  private goIntoArms(i: Ins): boolean {
    const [here, load] = [i.block, i.op === Op.Load ? i : partIn(i).of];
    if (here.succ.length === 0 || here.isCold || this.fn.isStencil || this.fn.isSmall || load.op !== Op.Load || load.block !== here)
      return false;
    if (load.writes || (load.fl & Fl.Once) !== 0 || load.ty > Ty.F64 || (i !== load && !canMove(i))) return false;
    if (load.a.uses < 2 && !this.isAtHand(load.a, here.order * 2 + 1, 2)) return false;
    this.clock++;
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      this.isUsedIn[this.places[u].order] = this.clock;
      for (let b = this.places[u]; this.isUsedBelow[b.order] !== this.clock; b = b === here ? b : b.idom)
        this.isUsedBelow[b.order] = this.clock;
    }
    const arms: Block[] = [];
    this.findArms(here, i, arms);
    if (arms.length < 2 && (arms[0] === here || i !== load)) return false;
    if (arms.length > MOST_ARMS || arms.reduce<number>((all, b) => all + b.frequency, 0.0) > here.frequency * 1.01) return false;
    const twins = new Map<Block, Ins>();
    for (const b of arms) {
      const twin = this.fn.cloneForWay(i);
      twin.known = i.known;
      twin.mark = this.fn.epoch;
      this.makeRoom();
      this.putFirst(twin, b);
      twins.set(b, twin);
      eachOperand(twin, v => {
        v.uses++;
        this.use(v, twin, b);
      });
      if (i === load) this.arms.add(b);
    }
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) {
      const [user, b] = [this.users[u], this.places[u]];
      let arm = b;
      while (!twins.has(arm)) arm = arm.idom;
      const twin = twins.get(arm)!;
      if (user.op === Op.Phi) user.args[user.block.pred.indexOf(b)] = twin;
      else mapOperands(user, v => (v === i ? twin : v));
      twin.uses++;
    }
    drop(i);
    return true;
  }

  /** Where loads have gone */
  private readonly arms = new Set<Block>();

  /** The ways that part at its dominator meet again, and nothing is written on them. */
  private isReachedQuietly(b: Block): boolean {
    if (b.pred.length === 1) return true;
    if (b.loop !== b.idom.loop || this.fn.isStencil) return false;
    if (this.quiet[b.order] === 0) {
      const between = [b];
      let is = true;
      for (let k = 0; is && k < between.length; k++)
        for (const from of between[k].pred) {
          if (from === b.idom || between.includes(from)) continue;
          is &&= between.push(from) <= MOST_BETWEEN && !this.writes[from.order];
        }
      this.quiet[b.order] = is ? 1 : 2;
    }
    return this.quiet[b.order] === 1;
  }

  /** A load goes down the way on which it is needed, as long as nothing is written. */
  private sink(i: Ins, late: Block): void {
    if (this.writes[i.block.order]) return;
    let to = late;
    for (let b = late; b !== i.block; b = b.idom)
      if (!this.isReachedQuietly(b) || (b.idom !== i.block && this.writes[b.idom.order])) to = b.idom;
    let goesOn = to === late && to.succ.length > 1 && !this.writes[to.order];
    for (let u = this.firstUse[i.id]; u !== 0; u = this.nextUse[u]) goesOn &&= this.places[u] !== to;
    goesOn ||= !this.fn.isStencil && (this.isAtHand(i.a, to.order * 2, 2) || i.a.uses > 2);
    if (to === i.block || to.frequency > i.block.frequency * (i.a.floats || goesOn ? 1.01 : 0.9)) return;
    unlink(i);
    this.putFirst(i, to);
  }

  /** From different ways the same may have come up. */
  private mergeRisen(): void {
    let did = false;
    for (const b of this.fn.blocks) {
      const seen = new Map<string, Ins>();
      for (let i = this.risen[b.order]!; i !== b.end; i = i.next!) {
        resolveOperands(i);
        if (i.list !== null) continue;
        const key = `${i.op} ${i.ty} ${i.x} ${i.imm} ${i.a.id} ${i.n > 1 ? i.b.id : 0} ${i.n > 2 ? i.c.id : 0}`;
        const first = seen.get(key);
        if (first === undefined) seen.set(key, i);
        else {
          first.fl &= i.fl | ~(Fl.Fits | Fl.Loose);
          i.to = first;
          did = true;
        }
      }
    }
    if (did) sweep(this.fn);
  }

  run(): void {
    const all = this.fn.blocks;
    for (const b of all) {
      for (const phi of b.phis) {
        this.early[phi.id] = b;
        for (let k = 0; k < phi.args.length; k++) this.use(phi.args[k], phi, b.pred[k]);
      }
      this.writes.push(false);
      this.writers.push([]);
      this.quiet.push(0);
      for (let i = b.first; i !== null; i = i.next) {
        const top = i.op === Op.Lanes || i.ty >= Ty.V128 ? b.wideFrom : null;
        let early = canRise(i) ? (top ?? this.fn.entry) : b;
        if (early !== b) eachOperand(i, v => void (early = !v.floats && this.early[v.id].level > early.level ? this.early[v.id] : early));
        this.early[i.id] = early;
      }
    }
    for (let k = all.length - 1; k >= 0; k--) {
      for (let i = all[k].last; i !== null;) {
        const prev: Ins | null = i.prev;
        this.writes[k] ||= i.changes;
        if (i.changes) this.writers[k].push(i);
        if (i.mark !== this.fn.epoch) this.place(i);
        i.mark = this.fn.epoch;
        i = prev;
      }
    }
    if (this.hasRisen) this.mergeRisen();
    if ([...this.arms].map(loadParts).includes(true)) sweep(this.fn);
  }
}

/** Needs the loops, the uses, and how often blocks run. */
export function place(world: World, fn: Fn): void {
  findEscapes(world, fn);
  fn.epoch++;
  new Placer(fn, new Aliases(world, fn)).run();
}

/** What has been loaded for a sum need not be kept for where it is seldom wanted: the sum has it, though not for a collector. */
export function takeBack(fn: Fn): void {
  for (const b of fn.blocks) for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call) return;
  for (const b of fn.blocks) {
    for (let sum = b.isCold ? null : b.first; sum !== null; sum = sum.next) {
      const [v, it, users]: [Ins, Ins, Ins[]] = [sum.a, sum, []];
      if (sum.op !== Op.Add || sum.ty !== Ty.I64 || !sum.b.isConst || v.op !== Op.Load || v.block !== b) continue;
      for (const to of fn.blocks)
        for (let i = to.isCold ? to.first : null; i !== null; i = i.next) {
          const user = i;
          if (i.op !== Op.Phi) eachOperand(i, o => void (o === v && users.push(user)));
        }
      for (const i of users.length + 1 === v.uses ? users : []) {
        const back = insertBefore(i, fn.make2(Op.Sub, Ty.I64, it, it.b));
        mapOperands(i, o => (o !== v ? o : (v.uses--, back.uses++, back)));
      }
    }
  }
}
