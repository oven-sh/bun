// Decides what is in a register at each point, though not in which: what is needed last makes room.
import type { Block, Loop } from "./ir.ts";
import { countBits, Live, NEVER, OUTSIDE, RARE } from "./live.ts";
import { Base, bit, Form, frequencyOf, How, M, Machine, MBlock, Mf } from "./machine.ts";

const SOON = 24;
const SELDOM = 0.9;
const OFTEN_WANTED = 0.6;

export class Residence {
  // By block: what is in registers at its start and at its end, times two, plus one if it is in memory as well.
  readonly entry: i32[][];
  readonly exit: i32[][];
  /** By value. */
  readonly needsRoom: Uint8Array;
  readonly isStoredAtOnce: Uint8Array;
  /** The heads of the loops on the way to which it is stored: the first of a list, or zero. */
  private readonly storedAhead: Int32Array;
  private readonly heads: Block[];
  private readonly more: i32[] = [0];

  constructor(m: Machine) {
    this.entry = m.blocks.map((): i32[] => []);
    this.exit = m.blocks.map((): i32[] => []);
    this.needsRoom = new Uint8Array(m.kind.length);
    this.isStoredAtOnce = new Uint8Array(m.kind.length);
    this.storedAhead = new Int32Array(m.kind.length);
    this.heads = [m.blocks[0].of];
  }

  storeAhead(v: i32, head: Block): void {
    this.more.push(this.storedAhead[v]);
    this.storedAhead[v] = this.heads.push(head) - 1;
  }

  /** On every way to the block. */
  isStoredBefore(v: i32, b: MBlock): boolean {
    if (this.isStoredAtOnce[v] === 1) return true;
    for (let at = this.storedAhead[v]; at !== 0; at = this.more[at]) if (this.heads[at].dominates(b.of)) return true;
    return false;
  }
}

function timesEntered(head: MBlock): number {
  let all: number = 0.0;
  for (const from of head.pred) if (!head.of.loop!.has(from.of)) all += frequencyOf(from, head);
  return all;
}

class Spiller {
  readonly found: Residence;
  private readonly held: i32[][] = [[], []];
  private readonly room: i32[];
  private readonly classes: u32[];
  /** How many registers calls leave alone */
  private readonly safe: int;
  // By value.
  private readonly isHeld: Uint8Array;
  private readonly isSaved: Uint8Array;
  private readonly nextUse: Int32Array;
  /** The position at which it is an operand, plus one. */
  private readonly usedAt: Int32Array;
  private readonly priceOfStores: Float64Array;
  private readonly tally: Float64Array;
  /** The number, plus one, of the block where ways join and that leads here as a matter of course. By value: it is idle since that. */
  private join = 0;
  private readonly idleSince: Int32Array;
  /** By value: the parameter for which it is brought, if nothing else uses it. */
  private readonly onlyFor: Int32Array;
  /** By value: the first of the parameters that are handed on to each other, or zero. By that: how often they are used otherwise. */
  private readonly family: Int32Array;
  private readonly weightOfFamily: Float64Array;
  /** By block: of the ways through it, those that have come by a crowded place. */
  private readonly share: Float64Array;
  private keptIn: u32 = 0;
  private readonly keptBy = new Int32Array(32);
  private block: MBlock;
  private code: M[] = [];
  private position = 0;
  private clock = 0;

  constructor(
    private readonly m: Machine,
    private readonly live: Live,
  ) {
    const values = m.kind.length;
    this.found = new Residence(m);
    this.classes = [m.file.integers, m.file.vectors];
    this.safe = countBits(m.file.leftAlone);
    this.room = this.classes.map(it => countBits((it & m.usable) >>> 0));
    if (m.hasUpper) this.room[1] += 16;
    this.isHeld = new Uint8Array(values);
    this.isSaved = new Uint8Array(values);
    this.nextUse = new Int32Array(values);
    this.usedAt = new Int32Array(values);
    this.priceOfStores = new Float64Array(values);
    this.tally = new Float64Array(values);
    this.idleSince = new Int32Array(values);
    this.onlyFor = new Int32Array(values);
    this.block = m.blocks[0];
    for (const b of m.blocks) {
      for (const it of b.code) for (let n = it.at + it.defs; n < it.at + it.count; n++) this.onlyFor[m.value[n]] = -1;
      for (const all of b.brought)
        all.forEach((v, n) => void (this.onlyFor[v] = this.onlyFor[v] === 0 || this.onlyFor[v] === b.params[n] ? b.params[n] : -1));
    }
    this.share = new Float64Array(m.blocks.length);
    this.family = new Int32Array(values);
    this.weightOfFamily = new Float64Array(values);
    this.findFamilies();
    for (let v = 1; v < values && v <= 32; v++) {
      if (m.kept[v] < 0) continue;
      this.keptIn = (this.keptIn | bit(m.kept[v])) >>> 0;
      this.keptBy[m.kept[v]] = v;
    }
  }

  private eachBrought(visit: (param: i32, v: i32, from: MBlock, to: MBlock) => void): void {
    for (const b of this.m.blocks) b.brought.forEach((all, k) => all.forEach((v, n) => visit(b.params[n], v, b.pred[k], b)));
  }

  private findFamilies(): void {
    const family = this.family;
    const find = (v: i32): i32 => {
      while (family[v] !== v) v = family[v] = family[family[v]];
      return v;
    };
    for (const b of this.m.blocks) for (const v of b.params) family[v] = v;
    this.eachBrought((param, v) => void (family[v] !== 0 && (family[find(v)] = find(param))));
    for (const b of this.m.blocks) for (const v of b.params) this.weightOfFamily[(family[v] = find(v))] += this.live.weight[v];
    this.eachBrought((param, v, from) => void (family[v] !== 0 && !from.isCold && (this.weightOfFamily[family[v]] -= from.frequency)));
  }

  /** If a family seldom gets something new, that is when its place in memory is written. */
  private storeFamilies(): void {
    const [m, found, gain] = [this.m, this.found, new Float64Array(this.m.kind.length)];
    for (const b of m.comesBack ? [] : m.blocks) for (const v of b.params) gain[this.family[v]] += this.priceOfStores[v];
    this.eachBrought((param, v, from, to) => {
      const comesInMemory = !found.entry[to.index].some(it => it >> 1 === param);
      if (this.family[v] === 0 && !comesInMemory && found.isStoredAtOnce[v] === 0) gain[this.family[param]] -= frequencyOf(from, to);
    });
    for (const b of m.blocks) for (const v of b.params) if (gain[this.family[v]] > 0) found.needsRoom[v] = found.isStoredAtOnce[v] = 1;
  }

  /** By block: how many of the registers that calls leave alone are to be free from its start on, as the ways below often want them. */
  private findDemand(): Uint8Array {
    const blocks = this.m.blocks;
    const across = this.live.across;
    const found = new Uint8Array(blocks.length);
    // How often it is wanted from the block on, and how seldom a place is passed that leads to most of that. A loop wants it once.
    const [wanted, narrowest] = [new Float64Array(blocks.length), new Float64Array(blocks.length)];
    for (let k = countBits(this.keptIn & this.m.file.leftAlone); k > 0 && !this.m.isStencil; k--) {
      for (const b of blocks) wanted[b.index] = !b.isCold && across[b.index] >= k ? b.frequency : 0;
      for (let n = blocks.length - 1; n >= 0; n--) {
        const b = blocks[n].of;
        const most = across[n] >= k ? undefined : b.kids.find(it => wanted[it.order] >= 0.9 * wanted[n]);
        const entered = b.headsLoop && b.loop!.outer === null && !b.loop!.isIrregular ? timesEntered(blocks[n]) : Infinity;
        narrowest[n] = Math.min(b.loop === null ? b.frequency : entered, most === undefined ? Infinity : narrowest[most.order]);
        if (n > 0) wanted[b.idom.order] += b.headsLoop ? Math.min(wanted[n], b.idom.frequency, entered) : wanted[n];
      }
      const work = [blocks[0].of];
      while (work.length > 0) {
        const b = work.pop()!;
        const all = wanted[b.order];
        if (all === 0 || across[b.order] >= k || found[b.order] > 0) continue;
        if (b.loop !== null || narrowest[b.order] < 0.9 * b.frequency || all < OFTEN_WANTED * b.frequency) work.push(...b.kids);
        else found[b.order] = k;
      }
    }
    return found;
  }

  private meetDemand(count: int, it: M): void {
    this.clock++;
    for (let left = this.keptIn & this.m.file.leftAlone; count > 0; left &= left - 1, count--) {
      const v = this.keptBy[31 - Math.clz32(left & -left)];
      if (this.isHeld[v] === 1) this.evict(v, it);
    }
  }

  private hold(v: i32, isSaved: int): void {
    this.held[this.m.kind[v] & 1].push(v);
    this.isHeld[v] = 1;
    this.isSaved[v] = isSaved;
  }

  private release(v: i32): void {
    const c = this.m.kind[v] & 1;
    this.held[c][this.held[c].indexOf(v)] = this.held[c][this.held[c].length - 1];
    this.held[c].pop();
    this.isHeld[v] = 0;
  }

  /** It has to be stored in `b`, so often. False if that is done ahead of a loop. */
  private storesHere(v: i32, b: MBlock, frequency: number): boolean {
    const home = this.m.blocks[this.live.home[v]].of;
    let outermost: Loop | null = null;
    for (let outer = b.isCold ? null : b.of.loop; outer !== null && !outer.has(home); outer = outer.outer)
      if (!outer.isIrregular) outermost = outer;
    if (outermost === null) {
      this.priceOfStores[v] += frequency;
      return true;
    }
    const head = this.m.blocks[outermost.head.order];
    const at = this.found.entry[head.index].indexOf(v * 2);
    if (at < 0) return false;
    this.found.entry[head.index][at]++;
    this.found.storeAhead(v, head.of);
    for (const from of head.pred) if (from.index < head.index) this.priceOfStores[v] += frequencyOf(from, head);
    return false;
  }

  /** What the instruction uses stays where it is until that is over. In `x`: 1 if it is to be stored, 2 if it stays. */
  private evict(v: i32, it: M): void {
    const m = this.m;
    if (this.join > 0 && this.idleSince[v] === this.join && this.usedAt[v] !== this.clock) return this.leaveOutside(v);
    const marker = m.use(new M(Form.Evict, 0, 0), v);
    if (m.remake[v] === null) {
      this.found.needsRoom[v] = 1;
      if (this.isSaved[v] === 0 && !this.found.isStoredBefore(v, this.block) && this.storesHere(v, this.block, this.block.frequency))
        marker.x = 1;
    }
    this.code.push(marker);
    if (this.usedAt[v] !== this.clock) return this.release(v);
    marker.x |= 2;
    for (let n = it.at + it.defs; n < it.at + it.count; n++) if (m.value[n] === v) m.how[n] |= How.Dies;
  }

  /** It had better not have come in a register. */
  private leaveOutside(v: i32): void {
    const [found, join] = [this.found, this.m.blocks[this.join - 1]];
    for (let k = join.index; k <= this.block.index; k++) {
      found.entry[k] = found.entry[k].filter(it => it >> 1 !== v);
      found.exit[k] = found.exit[k].filter(it => it >> 1 !== v);
    }
    for (const from of join.pred)
      for (const it of from.index < join.index ? found.exit[from.index] : []) if (it >> 1 === v) this.leave(it, from, join);
    this.found.needsRoom[v] = this.m.remake[v] === null ? 1 : 0;
    this.idleSince[v] = 0;
    this.release(v);
  }

  private distanceTo(v: i32): number {
    const distance = this.nextUse[v] - this.position - this.m.kept[v] / 32;
    return this.m.remake[v] !== null ? distance * 4 + 16 : this.isSaved[v] === 1 ? distance * 1.5 : distance;
  }

  /** Of those that the instruction does not use, or zero. */
  private farthest(c: int): i32 {
    let [best, most] = [0, -1.0];
    for (const v of this.held[c]) {
      if (this.usedAt[v] === this.clock || this.distanceTo(v) <= most) continue;
      best = v;
      most = this.distanceTo(v);
    }
    return best;
  }

  private canBeRead(v: i32, it: M): boolean {
    const recipe = this.m.remake[v];
    if (this.m.isArm64) return recipe === null || (recipe.base !== Base.Slot && recipe.base !== Base.Outgoing);
    if (recipe === null) return it.size <= this.m.sizeOf(v);
    if (recipe.form === Form.Const) return (recipe.base === Base.Pool || it.base === Base.Aside) && it.form !== Form.Insn;
    return (
      it.form !== Form.Insn &&
      recipe.form === Form.RegRm &&
      (recipe.code & 0xfe) !== 0xb6 &&
      (recipe.code & 0xfe) !== 0xbe &&
      it.size <= (recipe.base === Base.Incoming || recipe.fl === Mf.Partly ? Math.min(recipe.size, 8) : recipe.size)
    );
  }

  /** Or it is a constant, which nothing waits for. And the next turn does not expect it in a register. */
  private isReadOnceATurn(v: i32): boolean {
    const loop = this.block.of.loop;
    const isConstant = this.m.remake[v] !== null && this.m.isVector(v);
    if (loop === null || (!isConstant && this.live.weight[v] >= this.block.frequency * 1.5) || this.live.home[v] >= loop.head.order)
      return false;
    return !this.found.entry[loop.head.order].some(it => it >> 1 === v);
  }

  private fetch(it: M): void {
    const m = this.m;
    const first = it.at + it.defs;
    if ((it.fl & Mf.Commutes) !== 0 && this.isHeld[m.value[first]] === 0 && this.isHeld[m.value[first + 1]] === 1)
      swapOperands(m, it, this.live.next);
    const tied = it.defs > 0 && (m.how[it.at] & How.Tied) !== 0 ? it.at + (m.how[it.at] & 31) : -1;
    for (let n = first; n < it.at + it.count; n++) {
      const v = m.value[n];
      if (v === 0 || this.isHeld[v] === 1 || (m.how[n] & How.Fixed) !== 0) continue;
      const c = m.kind[v] & 1;
      const isFull = this.held[c].length >= this.room[c];
      if ((n === tied && it.form !== Form.Insn) || ((m.how[n] & How.OrMemory) !== 0 && this.canBeRead(v, it))) {
        const again = this.live.next[n];
        let isTwice = false;
        for (let k = first; k < it.at + it.count; k++) isTwice ||= k !== n && m.value[k] === v;
        if (!isTwice && (again === NEVER || again >= RARE || (isFull && again - this.position >= this.distanceTo(this.farthest(c)))))
          continue;
        if (!isTwice && this.isReadOnceATurn(v)) continue;
        if (!isTwice && n !== tied && m.remake[v]?.form === Form.Const && again - this.position > SOON) continue;
      }
      if (isFull) this.evict(this.farthest(c), it);
      this.code.push(m.def(new M(Form.Reload, 0, 0), v));
      this.hold(v, 1);
    }
  }

  /** To free a register that calls leave alone costs a store and a load. */
  private deservesRegister(v: i32): boolean {
    if (this.block.isCold || this.nextUse[v] >= RARE) return false;
    let outside = this.block.of;
    for (let loop = outside.loop; loop !== null; loop = outside.loop) outside = loop.head.idom;
    const gain =
      this.m.remake[v] !== null
        ? this.live.weight[v] / 2
        : this.live.weight[v] + (this.isSaved[v] === 1 ? 0 : this.m.blocks[this.live.home[v]].frequency);
    return gain > 2.5 * Math.min(outside.frequency, 1);
  }

  private makeRoomForCall(it: M, c: int, places: int): void {
    const m = this.m;
    const goesOn = (v: i32): boolean => {
      for (let n = it.at + it.defs; this.usedAt[v] === this.clock && n < it.at + it.count; n++) {
        // It can stay in a register in which it is passed and which the call leaves alone.
        if (m.value[n] === v && ((m.how[n] & How.Dies) !== 0 || ((m.how[n] & How.Fixed) !== 0 && (it.clobbers & bit(m.how[n] & 31)) === 0)))
          return false;
      }
      return true;
    };
    const all = this.held[c].filter(goesOn);
    if (all.length <= places) return;
    const rank = (v: i32): number =>
      m.kept[v] >= 0 ? RARE / 2 - m.kept[v] : this.deservesRegister(v) ? this.distanceTo(v) : RARE + this.distanceTo(v);
    all.sort((a, b) => rank(a) - rank(b));
    for (let k = places; k < all.length; k++) this.evict(all[k], it);
  }

  private makeRoom(it: M): void {
    const m = this.m;
    let taken = it.clobbers;
    let [more0, more1, freed0, freed1, plain0, plain1] = [0, 0, 0, 0, 0, 0];
    for (let n = it.at; n < it.at + it.count; n++) {
      const [v, how] = [m.value[n], m.how[n]];
      const isVector = m.isVector(v);
      if ((how & How.Fixed) !== 0) {
        taken |= bit(how & 31);
        // It is counted among the registers that are taken.
        if (n >= it.at + it.defs && (how & How.Dies) !== 0 && this.isHeld[v] === 1 && this.isOnlyFixed(it, n)) isVector ? more1-- : more0--;
      } else if (n >= it.at + it.defs) {
        if ((how & How.Dies) !== 0 && this.isHeld[v] === 1 && this.isFreedAt(it, n)) isVector ? freed1++ : freed0++;
      } else if ((how & How.Tied) !== 0) {
        const operand = it.at + (how & 31);
        if ((m.how[operand] & How.Dies) !== 0 && this.isHeld[m.value[operand]] === 1 && this.isFreedAt(it, operand))
          isVector ? freed1-- : freed0--;
        else isVector ? more1++ : more0++;
      } else if ((how & How.Apart) !== 0) isVector ? more1++ : more0++;
      else isVector ? plain1++ : plain0++;
    }
    // What the caller gets back is in its own register or in memory.
    for (let left = taken & this.keptIn; left !== 0; left &= left - 1) {
      const v = this.keptBy[31 - Math.clz32(left & -left)];
      if (this.isHeld[v] === 1 && this.usedAt[v] !== this.clock) this.evict(v, it);
    }
    for (let c = 0; c < 2; c++) {
      const places = this.room[c] - countBits((taken & this.classes[c] & m.usable) >>> 0);
      if (it.form === Form.Call && (c === 1 || it.base !== Base.Aside))
        this.makeRoomForCall(it, c, c === 1 && m.hasUpper ? places - 16 : places);
      else {
        const most = places - (c === 0 ? more0 + Math.max(plain0 - freed0, 0) : more1 + Math.max(plain1 - freed1, 0));
        while (this.held[c].length > most && this.farthest(c) !== 0) this.evict(this.farthest(c), it);
      }
    }
  }

  private isFreedAt(it: M, operand: int): boolean {
    return isFreedAt(this.m, it, operand);
  }

  /** And this is the first time. */
  private isOnlyFixed(it: M, operand: int): boolean {
    for (let n = it.at + it.defs; n < it.at + it.count; n++)
      if (n !== operand && this.m.value[n] === this.m.value[operand] && (n < operand || (this.m.how[n] & How.Fixed) === 0)) return false;
    return true;
  }

  private step(it: M): void {
    const m = this.m;
    const next = this.live.next;
    this.clock++;
    for (let n = it.at + it.defs; n < it.at + it.count; n++) this.usedAt[m.value[n]] = this.clock;
    this.fetch(it);
    for (let n = it.at + it.defs; n < it.at + it.count; n++) this.nextUse[m.value[n]] = next[n];
    this.makeRoom(it);
    this.code.push(it);
    for (let n = it.at + it.defs; n < it.at + it.count; n++) {
      const v = m.value[n];
      this.idleSince[v] = 0;
      if ((m.how[n] & How.Dies) !== 0 && this.isHeld[v] === 1) this.release(v);
      const home = m.blocks[this.live.home[v]].of;
      if (!this.block.isCold && (this.block.of.loop === null || this.block.of.loop!.has(home))) this.live.weight[v] -= this.block.frequency;
    }
    for (let n = it.at; n < it.at + it.defs; n++) {
      if (next[n] === NEVER) m.how[n] |= How.Dies;
      else {
        this.hold(m.value[n], 0);
        this.nextUse[m.value[n]] = next[n];
      }
    }
  }

  /** For each value: how often it arrives in a register, and whether it is always in memory too. */
  private tallyArrivals(b: MBlock): number {
    const plain = this.live.start[b.index + 1] - b.params.length;
    this.live.eachAtStart(b, v => {
      this.tally[v] = 0;
      this.isSaved[v] = 1;
    });
    let all: number = 0.0;
    b.pred.forEach((from, k) => {
      if (from.index >= b.index) return;
      const often = frequencyOf(from, b) + 1e-12;
      all += often;
      this.clock++;
      for (const it of this.found.exit[from.index]) {
        this.usedAt[it >> 1] = this.clock;
        this.isHeld[it >> 1] = it & 1;
      }
      for (let n = this.live.start[b.index]; n < plain; n++) {
        const v = this.live.values[n];
        if (this.usedAt[v] !== this.clock) continue;
        this.tally[v] += often;
        this.isSaved[v] &= this.isHeld[v];
      }
      b.params.forEach(
        (v, n) =>
          void (this.tally[v] += this.usedAt[b.brought[k][n]] === this.clock || this.m.remake[b.brought[k][n]] !== null ? often : 0),
      );
      for (const it of this.found.exit[from.index]) this.isHeld[it >> 1] = 0;
    });
    for (const v of b.params) this.isSaved[v] = 0;
    return all;
  }

  /** What a loop uses less often than its calls would make it leave its register. */
  private leftInMemory(head: MBlock, across: int): i32[] {
    const m = this.m;
    if (across <= this.safe || head.isCold) return [];
    const loop = head.of.loop!;
    const all = this.live.atStart(head).filter(v => !m.isVector(v) && m.remake[v] === null && m.kept[v] < 0 && this.nextUse[v] < OUTSIDE);
    const idle = this.live.atStart(head).filter(v => !m.isVector(v) && m.remake[v] === null && m.kept[v] < 0).length - all.length;
    const weightOf = (v: i32): number => (this.live.home[v] === head.index ? this.weightOfFamily[this.family[v]] : this.live.weight[v]);
    all.sort((x, y) => weightOf(x) - weightOf(y) || x - y);
    let count = 0;
    for (; count < all.length; count++) {
      let tight: number = 0.0;
      for (const it of loop.blocks) if (!it.isCold && this.live.across[it.order] - idle - count > this.safe) tight += it.frequency;
      if (weightOf(all[count]) >= Math.min(tight, head.frequency)) break;
    }
    while (
      count < all.length &&
      weightOf(all[count]) < head.frequency * SELDOM &&
      weightOf(all[count]) < this.crowdedTurns(head, idle + count)
    )
      count++;
    return all.slice(0, count);
  }

  /** If there are so many registers too few, what does not change and is read once a turn does best without. */
  private readFromMemory(head: MBlock, tooFew: int): i32[] {
    if (tooFew <= 0 || head.isCold) return [];
    const m = this.m;
    const weight = (v: i32): number => this.live.weight[v];
    const isCheap = (v: i32): boolean =>
      !m.isVector(v) && m.remake[v] === null && this.nextUse[v] < OUTSIDE && !head.params.includes(v) && weight(v) < head.frequency * 1.4;
    return this.live
      .atStart(head)
      .filter(isCheap)
      .sort((x, y) => weight(x) - weight(y) || x - y)
      .slice(0, tooFew);
  }

  /** How many turns come by a place where there is not enough room, although `gone` have left. */
  private crowdedTurns(head: MBlock, gone: int): number {
    const share = this.share;
    let turns: number = 0.0;
    for (const it of head.of.loop!.blocks) {
      const b = this.m.blocks[it.order];
      let [all, crowded] = [1e-12, 0.0];
      for (const from of b === head ? [] : b.pred) {
        if (from.index >= b.index) continue;
        all += frequencyOf(from, b);
        crowded += frequencyOf(from, b) * share[from.index];
      }
      const isTight = this.live.across[b.index] - gone > this.safe - 1 || this.live.pressure[b.index * 2] - gone > this.room[0] - 2;
      share[b.index] = isTight ? 1 : crowded / all;
      if (b.succ.includes(head)) turns += frequencyOf(b, head) * share[b.index];
    }
    return turns;
  }

  private enterLoop(b: MBlock, all: number): void {
    const m = this.m;
    const most = [0, 0];
    let [across, peak, highest] = [0, 0, 0];
    for (const it of b.of.loop!.blocks) {
      if (it.isCold && !b.isCold) continue;
      if (it.frequency * 3 >= b.frequency) peak = Math.max(peak, this.live.peak[it.order]);
      if (it.frequency > 2) highest = Math.max(highest, this.live.peak[it.order]);
      for (let c = 0; c < 2; c++) most[c] = Math.max(most[c], this.live.pressure[it.order * 2 + c]);
      across = Math.max(across, this.live.across[it.order]);
    }
    const left = this.leftInMemory(b, across);
    const isIdle = (v: i32): boolean => this.nextUse[v] >= OUTSIDE;
    const unused = this.live.atStart(b).filter(v => !m.isVector(v) && isIdle(v) && m.remake[v] === null && m.kept[v] < 0).length;
    if (left.length === 0) left.push(...this.readFromMemory(b, peak - unused - this.room[0]));
    const byDistance = this.live
      .atStart(b)
      .filter(v => !left.includes(v))
      .sort((x, y) => this.distanceTo(x) - this.distanceTo(y));
    const idle = byDistance.filter(isIdle);
    const spare = most.map(
      (it, c) => this.room[c] - it + idle.filter(v => (m.kind[v] & 1) === c && m.remake[v] === null && m.kept[v] < 0).length,
    );
    const idleIntegers = spare[0] - this.room[0] + most[0];
    let safe = across === 0 ? m.file.firstVector : this.safe - Math.max(across - idleIntegers, 0);
    for (const v of byDistance) {
      const c = m.kind[v] & 1;
      if (isIdle(v) || this.held[c].length === this.room[c]) continue;
      if (m.remake[v] !== null && (spare[c]-- <= 0 || (across > 0 && (c === 1 || safe-- <= 0)))) continue;
      this.hold(v, this.isSaved[v]);
    }
    spare[0] -= Math.max(peak - most[0], 0);
    // It costs little to save once what the caller gets back.
    const more = Math.max(highest - Math.max(peak, most[0]), 0);
    idle.sort((x, y) =>
      across > 0 && m.kept[x] >= 0 !== m.kept[y] >= 0 ? m.kept[y] - m.kept[x] : this.distanceTo(x) - this.distanceTo(y),
    );
    for (const v of idle) {
      const c = m.kind[v] & 1;
      if (this.tally[v] < all / 2 || this.held[c].length === this.room[c] || spare[c] <= (m.remake[v] === null ? 0 : 2)) continue;
      if ((m.kept[v] >= 0 && spare[c] <= more) || (across > 0 && (c === 1 || safe-- <= 0))) continue;
      spare[c]--;
      this.hold(v, this.isSaved[v]);
    }
  }

  /** What is still live stays where it is. */
  private follow(b: MBlock): void {
    this.clock++;
    this.live.eachAtStart(b, (v, at) => {
      this.usedAt[v] = this.clock;
      this.nextUse[v] = this.live.distance[at];
    });
    for (const it of this.found.exit[b.pred[0].index]) if (this.usedAt[it >> 1] === this.clock) this.hold(it >> 1, it & 1);
    this.found.entry[b.index] = this.state();
    const from = b.pred[0];
    if (from.index + 1 !== b.index || from.succ.some(s => s !== b && !(s.isCold && s.index > b.index))) this.join = 0;
  }

  /** To a parameter that has come in memory. */
  private isHandedOnInMemory(v: i32): boolean {
    for (let to = this.onlyFor[v]; to > 0; to = this.onlyFor[to]) {
      const home = this.live.home[to];
      if (home <= this.block.index) return !this.found.entry[home].some(it => it >> 1 === to);
      if (home <= this.live.home[v]) return false;
      v = to;
    }
    return false;
  }

  private enter(b: MBlock): void {
    for (const c of [0, 1]) while (this.held[c].length > 0) this.isHeld[this.held[c].pop()!] = 0;
    this.position = 0;
    if (b.follows) return this.follow(b);
    const all = this.tallyArrivals(b);
    this.live.eachAtStart(b, (v, at) => void (this.nextUse[v] = this.live.distance[at]));
    if (b.of.headsLoop) this.enterLoop(b, all);
    else {
      const isIdle = (v: i32): boolean => this.nextUse[v] >= OUTSIDE || this.m.remake[v] !== null || this.isHandedOnInMemory(v);
      const isWorth = (v: i32): boolean => this.tally[v] > all * (isIdle(v) ? 0.9 : 0.3);
      const wanted = this.live.atStart(b).filter(isWorth);
      if (wanted.length > 14) wanted.sort((x, y) => this.distanceTo(x) / this.tally[x] - this.distanceTo(y) / this.tally[y]);
      for (const v of wanted) if (this.held[this.m.kind[v] & 1].length < this.room[this.m.kind[v] & 1]) this.hold(v, this.isSaved[v]);
    }
    this.found.entry[b.index] = this.state();
    for (const v of b.params) if (this.isHeld[v] === 0) this.found.needsRoom[v] = 1;
    for (const from of b.pred) if (from.index < b.index) this.settle(from, b);
    this.join = b.pred.length > 1 ? b.index + 1 : 0;
    for (const it of this.found.entry[b.index]) this.idleSince[it >> 1] = this.m.kept[it >> 1] < 0 ? this.join : 0;
  }

  private state(): i32[] {
    const all: i32[] = this.held[0].map(v => v * 2 + this.isSaved[v]);
    for (const v of this.held[1]) all.push(v * 2 + this.isSaved[v]);
    return all;
  }

  /** What leaves its register on the way. */
  private settle(from: MBlock, to: MBlock): void {
    this.clock++;
    this.live.eachAtStart(to, v => void (this.usedAt[v] = this.clock));
    for (const it of this.found.entry[to.index]) this.usedAt[it >> 1] = 0;
    for (const it of this.found.exit[from.index]) {
      if (this.usedAt[it >> 1] === this.clock) this.leave(it, from, to);
    }
  }

  private leave(it: i32, from: MBlock, to: MBlock): void {
    const v = it >> 1;
    if (this.m.remake[v] !== null || this.live.home[v] === to.index) return;
    this.found.needsRoom[v] = 1;
    const isWithin = from.of.loop !== null && from.of.loop!.has(to.of) && !to.isCold;
    if ((it & 1) === 1) return;
    if (isWithin) this.storesHere(v, from, frequencyOf(from, to));
    else if (!this.found.isStoredBefore(v, from)) this.priceOfStores[v] += frequencyOf(from, to);
  }

  run(): Residence {
    const demand = this.findDemand();
    for (const b of this.m.blocks) {
      this.block = b;
      this.enter(b);
      this.code = [];
      for (const it of b.code) {
        if (this.position === (b.index === 0 ? 1 : 0)) this.meetDemand(demand[b.index], it);
        this.step(it);
        this.position++;
      }
      const code = this.code;
      this.code = [];
      b.code = code;
      this.found.exit[b.index] = this.state();
      for (const to of b.succ) if (to.index <= b.index) this.settle(b, to);
    }
    for (let v = 1; v < this.m.kind.length; v++) {
      if (this.found.needsRoom[v] === 1 && this.m.blocks[this.live.home[v]].frequency <= this.priceOfStores[v] * 1.02)
        this.found.isStoredAtOnce[v] = 1;
    }
    this.storeFamilies();
    return this.found;
  }
}

/** A result can have the register of the operand, if that dies. Once for each value. */
export function isFreedAt(m: Machine, it: M, operand: int): boolean {
  for (let n = it.at + it.defs; n < it.at + it.count; n++) {
    if (m.value[n] === m.value[operand] && ((m.how[n] & How.Apart) !== 0 || (n < operand && (m.how[n] & How.Fixed) === 0))) return false;
  }
  return true;
}

export function swapOperands(m: Machine, it: M, next: Int32Array | null): void {
  const [a, b] = [it.at + it.defs, it.at + it.defs + 1];
  [m.value[a], m.value[b]] = [m.value[b], m.value[a]];
  const dies = (m.how[a] ^ m.how[b]) & How.Dies;
  m.how[a] ^= dies;
  m.how[b] ^= dies;
  if (next !== null) [next[a], next[b]] = [next[b], next[a]];
  if (it.form === Form.Cmov) it.x ^= 1;
  else if (it.defs === 0 && it.base === Base.None) it.fl ^= Mf.Swapped;
}

export const spill = (m: Machine, live: Live): Residence => new Spiller(m, live).run();
