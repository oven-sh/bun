// Where things lie in the frame, and which parts of the function have one.
import { rootOf } from "./alias.ts";
import { Refused } from "./variables.ts";
import { Block, eachOperand, Fn, Op, Ty } from "./ir.ts";
import type { Live } from "./live.ts";
import { Base, bit, Form, frequencyOf, M, Machine, MBlock, needsFrame, R, WORDS_OF_BOUND } from "./machine.ts";
import type { Residence } from "./spill.ts";

const RED_ZONE = 128;
export const PAGE = 4096;
const MOST_PAGES = 256;
const alignUp = (n: int, to: int): int => (n + to - 1) & -to;
const isInFrame = (base: Base, symbol: i32): boolean => base === Base.Slot || (base === Base.Outgoing && symbol >= 0);

class Framer {
  /** What the caller gets back and is stored, from the top of the frame on down. */
  private saved: i32[] = [];
  private readonly usesOfHome: Float64Array;
  private readonly isSlotUsed: Uint8Array;
  private readonly usesOfSlot: Float64Array;
  private readonly needs: boolean[];
  private calls = false;

  constructor(
    private readonly m: Machine,
    private readonly fn: Fn,
    private readonly live: Live,
    private readonly where: Residence,
  ) {
    this.usesOfHome = new Float64Array(m.sizeOfHome.length);
    this.isSlotUsed = new Uint8Array(fn.slots.length);
    this.usesOfSlot = new Float64Array(fn.slots.length);
    this.needs = m.blocks.map(() => false);
  }

  private address(base: Base, symbol: i32, b: MBlock): boolean {
    if (base === Base.Slot) this.isSlotUsed[symbol] = 1;
    if (base === Base.Slot) this.usesOfSlot[symbol] += b.frequency;
    return isInFrame(base, symbol);
  }

  private home(home: i32, b: MBlock): boolean {
    this.usesOfHome[home] += (b.frequency > 0 ? b.frequency : 0) + 1e-9;
    return true;
  }

  private touches(it: M, b: MBlock): boolean {
    const m = this.m;
    m.changes = (m.changes | it.clobbers) >>> 0;
    for (let n = it.at; n < it.at + it.defs; n++) m.changes = (m.changes | bit(m.reg[n])) >>> 0;
    if (it.form === Form.Swap) m.changes = (m.changes | bit(m.reg[it.at + 1])) >>> 0;
    if (it.form === Form.Spill) return this.home(it.x, b);
    if (it.form === Form.Reload || it.form === Form.Transfer) {
      const [from, recipe] = [it.form === Form.Reload ? it.x : it.symbol, m.remake[m.value[it.at]]];
      const found = from >= 0 ? this.home(from, b) : this.address(recipe!.base, recipe!.symbol, b);
      return it.form === Form.Reload ? found : this.home(it.x, b);
    }
    const calls = needsFrame(it);
    let found = (calls && m.room === 0 && !m.beginsAligned) || it.form === Form.Alloca;
    if (it.form !== Form.Insn) found = this.address(it.base, it.symbol, b) || found;
    for (let k = 0; it.form === Form.Insn && k < it.disp; k++)
      found = this.address(m.bounds[it.symbol + 2 + k * WORDS_OF_BOUND + 5], m.bounds[it.symbol + 2 + k * WORDS_OF_BOUND + 6], b) || found;
    for (let n = it.at + it.defs; n < it.at + it.count; n++)
      if (m.reg[n] === R.Memory && m.remake[m.value[n]] === null) found = this.home(m.home[m.value[n]], b);
    this.calls ||= calls;
    return found;
  }

  private survey(): void {
    const m = this.m;
    for (const b of m.blocks) for (const it of b.code) if (this.touches(it, b)) this.needs[b.index] = true;
    for (let v = 1; v < m.kind.length; v++)
      if (m.kept[v] >= 0 && m.kept[v] < m.file.firstVector && this.where.needsRoom[v] === 1 && !m.hasFramePointer) this.saved.push(v);
    this.saved.sort((x, y) => this.usesOfHome[m.home[y]] - this.usesOfHome[m.home[x]] || x - y);
  }

  private arrange(): void {
    const m = this.m;
    const slots = this.fn.slots;
    m.placeOfHome = new Int32Array(m.sizeOfHome.length);
    m.placeOfHome.fill(-1);
    m.placeOfSlot = new Int32Array(slots.length);
    for (const v of this.saved) m.placeOfHome[m.home[v]] = 0;
    const all: i32[] = [];
    for (let k = 0; k < m.sizeOfHome.length; k++) if (m.placeOfHome[k] < 0 && this.usesOfHome[k] > 0) all.push(k);
    // What is near takes fewer bytes to address.
    const rank = (k: i32): number => (m.sizeOfHome[k] > 8 ? 0 - m.sizeOfHome[k] : this.usesOfHome[k] * (m.sizeOfHome[k] === 4 ? 2 : 1));
    all.sort((x, y) => rank(y) - rank(x) || x - y);
    const objects: i32[] = [];
    for (let k = 0; k < slots.length; k++) if (this.isSlotUsed[k] === 1) objects.push(k);
    objects.sort((x, y) => this.usesOfSlot[y] * slots[x].size - this.usesOfSlot[x] * slots[y].size || x - y);
    let [at, isAligned] = [alignUp(m.outgoing, m.movesStack ? 16 : 8), this.calls || m.hasFramePointer];
    let gap = -1;
    const take = (size: int, align: int): int => {
      const found = gap;
      if (size === 4 && align <= 4 && found >= 0) return ((gap = -1), found);
      if (alignUp(at, align) >= alignUp(at, 4) + 4) gap = alignUp(at, 4);
      isAligned ||= align >= 16;
      at = alignUp(at, align) + size;
      return at - size;
    };
    for (const k of all) m.placeOfHome[k] = take(m.sizeOfHome[k], Math.min(m.sizeOfHome[k], 16));
    for (const k of objects) m.placeOfSlot[k] = take(slots[k].size, slots[k].align);
    at = alignUp(at, 8) + this.saved.length * 8 + (m.hasFramePointer ? 8 : 0);
    // arm64 has the address to return to in the same place, once there is a frame, and nothing below the stack pointer.
    isAligned ||= m.isArm64 && at > 0;
    m.extent =
      m.alignment > 16
        ? alignUp(at - 8, m.alignment) + 8
        : !isAligned
          ? at
          : m.room !== 0 || m.beginsAligned
            ? alignUp(at, 16)
            : alignUp(at + 8, 16) - 8;
    this.saved.forEach((v, k) => void (m.placeOfHome[m.home[v]] = m.extent - 8 * (k + 1)));
    m.frame = m.extent;
    if (m.extent > MOST_PAGES * PAGE) throw new Refused("a large frame");
    if (this.calls || m.isArm64 || m.pushes || m.hasFramePointer || m.extent > RED_ZONE) return;
    m.frame = this.saved.every(v => this.where.isStoredAtOnce[v] === 1) ? this.saved.length * 8 : 0;
  }

  private holdsValues(b: MBlock): boolean {
    const isRelied = (v: i32): boolean =>
      this.where.needsRoom[v] === 1 && (this.where.isStoredBefore(v, b) || !this.where.entry[b.index].includes(v * 2));
    let found = false;
    this.live.eachAtStart(b, v => void (found ||= isRelied(v)));
    return found;
  }

  /** Between the first and the last access to an object. */
  private coverObjects(): void {
    const m = this.m;
    if (!this.isSlotUsed.includes(1)) return;
    const escapes = this.fn.slots.some((s, k) => s.escapes && this.isSlotUsed[k] === 1);
    const isFirst = (b: Block): int => {
      let found = 0;
      for (let i = b.first; i !== null; i = i.next) {
        eachOperand(i, v => void (found |= v.ty === Ty.I64 && rootOf(v).op === Op.Slot ? 3 : 0));
        if (escapes && i.touchesMemory) found |= 2;
      }
      for (const s of b.succ) for (const phi of s.phis) if (rootOf(phi.args[s.pred.indexOf(b)]).op === Op.Slot) found |= 3;
      return found;
    };
    const reached = new Uint8Array(m.blocks.length);
    for (const b of this.fn.blocks) reached[b.order] = isFirst(b);
    for (const way of [1, 2]) {
      const work = m.blocks.filter(b => (reached[b.index] & way) !== 0);
      while (work.length > 0) {
        const b = work.pop()!;
        for (const next of way === 1 ? b.succ : b.pred) {
          if ((reached[next.index] & way) !== 0) continue;
          reached[next.index] |= way;
          work.push(next);
        }
      }
    }
    for (const b of m.blocks) this.needs[b.index] ||= reached[b.index] === 3;
  }

  private findRegions(): void {
    const m = this.m;
    const needs = this.needs;
    if (m.hasFramePointer || m.comesBack || m.frame < m.extent || m.extent >= PAGE) return void needs.fill(true);
    const original = this.live.start.length - 2;
    for (const b of m.blocks) needs[b.index] ||= this.holdsValues(b.index < original ? b : b.succ[0]);
    this.coverObjects();
    const framed = new Set<Block>();
    for (const b of m.blocks)
      for (let loop = needs[b.index] && !b.isCold ? b.of.loop : null; loop !== null; loop = loop.outer) framed.add(loop.head);
    for (const b of m.blocks) needs[b.index] ||= b.of.loop !== null && framed.has(b.of.loop!.head);
    // Where it would be set up or torn down more often than if it stayed.
    for (let turn = 0; turn < 4; turn++) {
      for (let k = 0; k < m.blocks.length; k++) {
        const b = m.blocks[turn % 2 === 0 ? k : m.blocks.length - 1 - k];
        if (needs[b.index]) continue;
        let gain = b.index === 0 ? -b.frequency : 0;
        if (b.end.form === Form.Ret || b.end.form === Form.Tail) gain -= b.frequency;
        for (const from of b.pred) gain += needs[from.index] ? frequencyOf(from, b) : -frequencyOf(from, b);
        for (const to of b.succ) gain += needs[to.index] ? frequencyOf(b, to) : -frequencyOf(b, to);
        needs[b.index] = gain > b.frequency * -1e-6 && (gain > b.frequency * 1e-6 || b.pred.some(from => needs[from.index]));
      }
    }
  }

  /** What is saved in the rest of the block is pushed. */
  private setUp(b: MBlock, at: int): void {
    const [m, it] = [this.m, new M(Form.SetUp, 0, 0)];
    const stores = this.saved.map(() => -1);
    let changed = 0;
    for (let k = at; k < b.code.length && this.saved.length > 0; k++) {
      const next = b.code[k];
      const which = next.form === Form.Spill ? this.saved.indexOf(m.value[next.at]) : -1;
      if (which >= 0 && stores[which] < 0 && (changed & bit(m.reg[next.at])) === 0) stores[which] = k;
      for (let n = next.at; n < next.at + (next.form === Form.Swap ? 2 : next.defs); n++) changed |= bit(m.reg[n]);
      changed |= next.clobbers;
    }
    for (; it.x < stores.length && stores[it.x] >= 0; it.x++) m.reg[m.use(it, this.saved[it.x]).at + it.x] = m.reg[b.code[stores[it.x]].at];
    const gone = stores.slice(0, it.x);
    b.code.splice(at, 0, it);
    if (it.x > 0) b.code = b.code.filter((_, k) => k <= at || !gone.includes(k - 1));
  }

  private tearDown(b: MBlock, at: int): void {
    const [m, it] = [this.m, new M(Form.TearDown, 0, 0)];
    const loads = this.saved.map(() => -1);
    let used = 0;
    for (let k = at - 1; k >= 0 && this.saved.length > 0; k--) {
      const before = b.code[k];
      const which = before.form === Form.Reload ? this.saved.indexOf(m.value[before.at]) : -1;
      if (which >= 0 && loads[which] < 0 && (used & bit(m.reg[before.at])) === 0 && before.x === m.home[this.saved[which]])
        loads[which] = k;
      if (before.form !== Form.Copy && (before.form < Form.Reload || before.form > Form.Transfer)) break;
      for (let n = before.at; n < before.at + before.count; n++) if (m.reg[n] < R.Memory) used |= bit(m.reg[n]);
    }
    for (; it.x < loads.length && loads[it.x] >= 0; it.x++) m.reg[m.def(it, this.saved[it.x]).at + it.x] = m.reg[b.code[loads[it.x]].at];
    const gone = loads.slice(0, it.x);
    b.code.splice(at, 0, it);
    if (it.x > 0) b.code = b.code.filter((_, k) => k >= at || !gone.includes(k));
  }

  private cross(from: MBlock, n: int): void {
    const isIn = this.needs[from.index];
    let b = from;
    if (from.succ.length > 1) {
      b = this.m.split(from, n);
      b.code.push(new M(Form.Jump, 0, 0));
      b.hasFrame = isIn;
    }
    if (isIn) this.tearDown(b, b.code.length - 1);
    else this.setUp(b, b.code.length - 1);
  }

  run(): void {
    const m = this.m;
    this.survey();
    this.arrange();
    if (m.frame === 0) return;
    this.findRegions();
    const blocks = m.blocks.slice();
    const begins = blocks.map(b => this.needs[b.index] && b.pred.every(from => !this.needs[from.index]));
    for (const b of blocks) {
      b.hasFrame = this.needs[b.index] && !begins[b.index];
      if (begins[b.index]) this.setUp(b, b.index === 0 ? 1 : 0);
      if (this.needs[b.index] && (b.end.form === Form.Ret || b.end.form === Form.Tail)) this.tearDown(b, b.code.length - 1);
      for (let n = 0; n < b.succ.length; n++)
        if (this.needs[b.index] !== this.needs[b.succ[n].index] && !begins[b.succ[n].index]) this.cross(b, n);
    }
  }
}

export const buildFrame = (m: Machine, fn: Fn, live: Live, where: Residence): void => new Framer(m, fn, live, where).run();
