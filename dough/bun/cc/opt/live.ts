// Which values are live where, and how far it is to their next use.
import { bit, Form, frequencyOf, How, M, Machine, MBlock } from "./machine.ts";

/** What it adds to a distance to leave a loop, and to go where the program hardly ever gets. */
export const OUTSIDE = 1 << 16;
export const RARE = 1 << 26;
const FAR = 1 << 30;
export const NEVER = -1;

export function countBits(x: u32): int {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function detour(from: MBlock, to: MBlock): int {
  if (to.isCold && !from.isCold) return RARE;
  const [loop, part] = [from.of.loop, frequencyOf(from, to) / from.frequency];
  if (loop !== null && !loop.has(to.of)) return OUTSIDE;
  return part > 0.9 ? 0 : part > 0.4 ? 8 : part > 0.1 ? 32 : 256;
}

export class Live {
  /** What is live at the start of a block, its parameters last, and the distances. By block: from where on. */
  values: Int32Array = new Int32Array(0);
  distance: Int32Array = new Int32Array(0);
  readonly start: Int32Array;
  /** By value: the block that defines it. */
  readonly home: Int32Array;
  /** By value: how often it is used. */
  readonly weight: Float64Array;
  /** By operand: where the value is used next, counted from the start of the block. */
  readonly next: Int32Array;
  // By block: the most integers and vectors that are live at once, and integers across a call.
  readonly pressure: Int32Array;
  /** With the registers for integers that are taken for a moment. */
  readonly peak: Int32Array;
  readonly across: Int32Array;
  // Of the block that `leave` has been asked about.
  readonly at: Int32Array;
  private readonly stamp: Int32Array;
  private clock: i32 = 0;
  readonly out: i32[] = [];

  constructor(readonly m: Machine) {
    const values = m.kind.length;
    this.start = new Int32Array(m.blocks.length + 2);
    this.home = new Int32Array(values);
    this.weight = new Float64Array(values);
    this.next = new Int32Array(m.value.length);
    this.pressure = new Int32Array(m.blocks.length * 2);
    this.peak = new Int32Array(m.blocks.length);
    this.across = new Int32Array(m.blocks.length);
    this.at = new Int32Array(values);
    this.stamp = new Int32Array(values);
    this.findSets();
    this.findDistances();
  }

  private findSets(): void {
    const m = this.m;
    const first = new Int32Array(m.kind.length);
    const next: i32[] = [0];
    const where: i32[] = [0];
    const use = (v: i32, b: MBlock): void => {
      this.weight[v] += b.isCold ? 0 : b.frequency;
      if (first[v] !== 0 && where[first[v]] === b.index) return;
      next.push(first[v]);
      first[v] = where.push(b.index) - 1;
    };
    for (const b of m.blocks) b.among = b.succ.map(() => 0);
    for (const b of m.blocks) {
      b.pred.forEach((from, k) => void (from.among[from.succ.length < 3 ? from.succ.indexOf(b) : 0] = k));
      for (const v of b.params) this.home[v] = b.index;
      for (let k = 0; k < b.pred.length; k++) for (const v of b.brought[k]) if (!m.isCheap(v)) use(v, b.pred[k]);
      for (const it of b.code) {
        for (let n = it.at; n < it.at + it.defs; n++) this.home[m.value[n]] = b.index;
        for (let n = it.at + it.defs; n < it.at + it.count; n++) use(m.value[n], b);
      }
    }
    const seen = new Int32Array(m.blocks.length);
    const [work, found]: [i32[], i32[]] = [[], []];
    const note = (b: i32, v: i32): void => {
      found.push(b, v);
      this.start[b + 2]++;
    };
    for (let v = 1; v < m.kind.length; v++) {
      let above = m.above[v];
      if (above !== null) {
        const top = m.sizeOf(v) > 16 ? above.wideFrom : null;
        for (let loop = above.isCold || m.local.has(v) ? null : above.loop; loop !== null; loop = above.loop) {
          if (top !== null && loop.head.idom.wideFrom !== top) break;
          above = loop.head.idom;
        }
        this.home[v] = above.order;
      }
      for (let at = first[v]; at !== 0; at = next[at]) work.push(where[at]);
      while (work.length > 0) {
        const b = work.pop()!;
        if (b === this.home[v] || seen[b] === v) continue;
        seen[b] = v;
        note(b, v);
        for (const p of m.blocks[b].pred) work.push(p.index);
      }
    }
    for (const b of m.blocks) for (const v of b.params) note(b.index, v);
    for (let k = 2; k < this.start.length; k++) this.start[k] += this.start[k - 1];
    this.values = new Int32Array(found.length >> 1);
    this.distance = new Int32Array(found.length >> 1);
    for (let k = 0; k < found.length; k += 2) this.values[this.start[found[k] + 1]++] = found[k + 1];
  }

  eachAtStart(b: MBlock, visit: (v: i32, at: int) => void): void {
    "use inline";
    for (let at = this.start[b.index], end = this.start[b.index + 1]; at < end; at++) visit(this.values[at], at);
  }

  atStart(b: MBlock): i32[] {
    const all: i32[] = [];
    this.eachAtStart(b, v => void all.push(v));
    return all;
  }

  private reach(v: i32, distance: int): void {
    if (this.stamp[v] !== this.clock) {
      this.stamp[v] = this.clock;
      this.out.push(v);
    } else if (this.at[v] <= distance) return;
    this.at[v] = Math.min(distance, FAR);
  }

  /** What is live at the end of the block is in `out`, and where it is used next in `at`. */
  leave(b: MBlock): void {
    this.clock++;
    this.out.length = 0;
    for (let n = 0; n < b.succ.length; n++) {
      const s = b.succ[n];
      const more = b.code.length + detour(b, s);
      const params = this.start[s.index + 1] - s.params.length;
      for (let at = this.start[s.index]; at < params; at++) this.reach(this.values[at], more + this.distance[at]);
      const brought = s.brought[b.among[n]];
      for (let k = 0; k < s.params.length; k++) if (!this.m.isCheap(brought[k])) this.reach(brought[k], more + this.distance[params + k]);
    }
  }

  /** Some of them more than once. */
  eachAtEnd(b: MBlock, visit: (v: i32) => void): void {
    "use inline";
    for (let n = 0; n < b.succ.length; n++) {
      const s = b.succ[n];
      for (let at = this.start[s.index + 1] - s.params.length - 1; at >= this.start[s.index]; at--) visit(this.values[at]);
      for (let k = 0; k < s.params.length; k++) if (!this.m.isCheap(s.brought[b.among[n]][k])) visit(s.brought[b.among[n]][k]);
    }
  }

  isLive(v: i32): boolean {
    return this.stamp[v] === this.clock;
  }

  /** What comes round in a loop takes as many turns as loops are deep. */
  private findDistances(): void {
    const m = this.m;
    let deepest = 0;
    for (const b of m.blocks) deepest = Math.max(deepest, b.of.depth);
    this.distance.fill(FAR);
    for (let turns = Math.min(deepest, 3), isFirst = true; turns >= 0; turns--, isFirst = false) {
      for (let k = m.blocks.length - 1; k >= 0; k--) {
        const b = m.blocks[k];
        if (turns > 0 && !isFirst && b.of.depth === 0) continue;
        this.leave(b);
        if (turns === 0) this.walk(b);
        else this.skim(b);
        this.eachAtStart(b, (v, at) => void (this.isLive(v) && (this.distance[at] = this.at[v])));
      }
    }
  }

  private skim(b: MBlock): void {
    for (let k = b.code.length - 1; k >= 0; k--) {
      const it = b.code[k];
      for (let n = it.at + it.defs; n < it.at + it.count; n++) {
        this.stamp[this.m.value[n]] = this.clock;
        this.at[this.m.value[n]] = k;
      }
    }
  }

  /** How many registers for integers it takes beside those of what is live ahead of it. */
  private wantedBeside(it: M): int {
    const m = this.m;
    let [taken, more, freed, plain] = [it.clobbers, 0, 0, 0];
    for (let n = it.at; n < it.at + it.count; n++) {
      const [v, how, isResult] = [m.value[n], m.how[n], n < it.at + it.defs];
      if (v === 0 || m.isVector(v)) continue;
      const isMade = m.remake[v] !== null;
      if ((how & How.Fixed) !== 0) {
        taken |= bit(how & 31);
        if (!isResult && (how & How.Dies) !== 0 && !isMade) more--;
      } else if (!isResult) {
        if (isMade && (how & How.OrMemory) === 0) more++;
        if ((how & How.Dies) !== 0) freed++;
      } else if ((how & How.Tied) !== 0 && (m.how[it.at + (how & 31)] & How.Dies) !== 0) freed--;
      else if ((how & (How.Tied | How.Apart)) !== 0) more++;
      else plain++;
    }
    return countBits((taken & m.file.integers & m.usable) >>> 0) + more + Math.max(plain - freed, 0);
  }

  private walk(b: MBlock): void {
    const m = this.m;
    let [live0, live1] = [0, 0];
    const count = (v: i32, by: int): void => {
      if (m.remake[v] !== null || m.kept[v] >= 0) return;
      if (m.isVector(v)) live1 += by;
      else live0 += by;
    };
    for (const v of this.out) count(v, 1);
    let [most0, most1, across, peak] = [live0, live1, 0, 0];
    for (let k = b.code.length - 1; k >= 0; k--) {
      const it = b.code[k];
      for (let n = it.at; n < it.at + it.defs; n++) {
        const v = m.value[n];
        this.next[n] = this.isLive(v) ? this.at[v] : NEVER;
        if (this.isLive(v)) count(v, -1);
        this.stamp[v] = 0;
      }
      if (it.form === Form.Call && (it.clobbers & m.file.integers & ~bit(11) & ~bit(0)) !== 0) across = Math.max(across, live0);
      for (let n = it.at + it.defs; n < it.at + it.count; n++) {
        const v = m.value[n];
        this.next[n] = this.isLive(v) ? this.at[v] : NEVER;
        if (!this.isLive(v)) m.how[n] |= How.Dies;
      }
      for (let n = it.at + it.defs; n < it.at + it.count; n++) {
        const v = m.value[n];
        if (v !== 0 && !this.isLive(v)) count(v, 1);
        this.stamp[v] = this.clock;
        this.at[v] = k;
      }
      most0 = Math.max(most0, live0);
      if (it.form !== Form.Call && b.of.depth > 0) peak = Math.max(peak, live0 + this.wantedBeside(it));
      most1 = Math.max(most1, live1);
    }
    this.pressure[b.index * 2] = most0;
    this.pressure[b.index * 2 + 1] = most1;
    this.across[b.index] = across;
    this.peak[b.index] = peak;
  }
}
