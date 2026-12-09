// Runs the allocated code on names of values, and finds out whether every instruction gets the values that it is meant to get.
// It takes nothing from the allocator but the code.
import type { Live } from "./live.ts";
import { Base, bit, Form, How, M, Machine, MBlock, Mf, needsFrame, R } from "./machine.ts";

const FRAME = 128;

/**
 * By place, a register or `FRAME` plus the distance in the frame: the values that are there on every way. Negative: their first eight
 * bytes. Zero, four bytes behind: not only four have been written.
 */
class State {
  constructor(
    readonly places: Map<i32, i32[]>,
    public hasFrame: boolean,
  ) {}

  copy(): State {
    const it = new State(new Map<i32, i32[]>(), this.hasFrame);
    for (const [place, values] of this.places) it.places.set(place, values.slice());
    return it;
  }

  has(place: i32, v: i32): boolean {
    return this.places.get(place)?.includes(v) === true;
  }

  move(to: i32, from: i32): void {
    this.places.set(to, this.places.get(from)?.slice() ?? []);
  }

  /** What has had the name on the last turn of a loop loses it. */
  forget(v: i32): void {
    for (const values of this.places.values()) if (values.includes(v)) values.splice(values.indexOf(v), 1);
  }

  keepOnly(test: (place: i32, v: i32) => boolean): boolean {
    let changed = false;
    for (const place of [...this.places.keys()]) {
      const left = this.places.get(place)!.filter(v => test(place, v));
      changed ||= left.length < this.places.get(place)!.length;
      if (left.length === 0) this.places.delete(place);
      else this.places.set(place, left);
    }
    return changed;
  }
}

class Checker {
  readonly faults: string[] = [];
  private complains = false;
  private block: MBlock;

  constructor(
    private readonly m: Machine,
    private readonly live: Live,
  ) {
    this.block = m.blocks[0];
  }

  private expect(holds: boolean, it: M, what: string): void {
    if (!holds && this.complains)
      this.faults.push(
        `block ${this.block.of.id}/${this.block.index}, at ${this.block.code.indexOf(it)} (form ${it.form}, code ${it.code}): ${what}`,
      );
  }

  private home(s: State, it: M, home: i32): i32 {
    this.expect(s.hasFrame || this.m.frame < this.m.extent, it, "there is no frame");
    return FRAME + this.m.placeOfHome[home];
  }

  private write(s: State, it: M, home: i32, from: i32, v: i32): void {
    const [place, size] = [this.home(s, it, home), Math.min(Math.max(this.m.sizeOf(v), 8), this.m.sizeOfHome[home])];
    for (let k = 4; k < 64; k += 4) {
      if (k < size) s.places.delete(place + k);
      if (s.places.get(place - k)?.some(other => other > 0 && this.m.sizeOf(other) > k) === true) s.places.delete(place - k);
    }
    if (size > 4) s.places.set(place + 4, [0]);
    if (from >= 0) s.move(place, from);
    else s.places.set(place, [v]);
    s.places.set(
      place,
      s.places.get(place)!.map((other): i32 => (other > 0 && this.m.sizeOf(other) > size ? -other : other)),
    );
  }

  private constraints(it: M): void {
    const m = this.m;
    const first = it.at + it.defs;
    const isFree = m.hasUpper && (it.fl & Mf.StaysLow) === 0;
    for (let n = it.at; n < it.at + it.count; n++) {
      const [how, r, v] = [m.how[n], m.reg[n], m.value[n]];
      if (v === 0) continue;
      if (r === R.Memory) this.expect((how & How.OrMemory) !== 0, it, `operand ${n - it.at} is in no register`);
      else
        this.expect(
          r >= m.file.firstVector === m.isVector(v) && (r < R.X16 ? (m.usable & bit(r)) !== 0 : isFree),
          it,
          `operand ${n - it.at} has a register of the wrong kind`,
        );
      if ((how & How.Fixed) !== 0) this.expect(r === (how & 31), it, `operand ${n - it.at} is not where it has to be`);
      if ((how & How.Tied) !== 0) this.expect(r === m.reg[it.at + (how & 31)], it, `result ${n - it.at} is not tied`);
      if (((how & How.Apart) !== 0 || it.form === Form.Insn) && r < R.Memory && (how & How.Fixed) === 0)
        this.expect((it.clobbers & bit(r)) === 0, it, `operand ${n - it.at} is overwritten`);
      for (let k = it.at; k < first; k++) {
        if (k === n || m.reg[k] !== r) continue;
        const isTied = (m.how[k] & How.Tied) !== 0 && it.at + (m.how[k] & 31) === n;
        this.expect(
          n >= first && (isTied || ((how | m.how[k]) & How.Apart) === 0),
          it,
          `operand ${n - it.at} shares its register with a result`,
        );
      }
    }
  }

  private step(s: State, it: M): void {
    const m = this.m;
    const [r, v] = [m.reg[it.at], m.value[it.at]];
    switch (it.form) {
      case Form.Copy:
        s.move(r, m.reg[it.at + 1]);
        return void s.places.set(
          r,
          s.places.get(r)!.filter(other => m.sizeOf(Math.abs(other)) <= m.sizeOf(v) || r >= m.file.firstVector),
        );
      case Form.Swap: {
        const other = s.places.get(r)?.slice() ?? [];
        s.move(r, m.reg[it.at + 1]);
        return void s.places.set(m.reg[it.at + 1], other);
      }
      case Form.Reload:
        if (it.x >= 0) {
          const from = this.home(s, it, it.x);
          const fits = (other: i32): boolean => (other > 0 ? m.sizeOf(other) <= m.sizeOf(v) : m.sizeOf(v) >= 8 && s.has(from + 4, 0));
          return void s.places.set(r, s.places.get(from)?.filter(fits) ?? []);
        }
        this.expect(m.remake[v] !== null, it, "cannot be made anew");
        return void s.places.set(r, [v]);
      case Form.Spill:
        return this.write(s, it, it.x, r, v);
      case Form.Transfer:
        if (it.clobbers !== 0) s.places.delete(31 - Math.clz32(it.clobbers));
        this.write(s, it, it.x, it.symbol >= 0 ? this.home(s, it, it.symbol) : -1, v);
        return it.size === 4 && m.sizeOfHome[it.x] > 4 ? void s.places.delete(this.home(s, it, it.x) + 4) : undefined;
      case Form.SetUp:
      case Form.TearDown:
        this.expect(s.hasFrame === (it.form === Form.TearDown), it, "the frame is not as it should be");
        for (let k = 0; k < it.count; k++) {
          const [place, reg] = [FRAME + m.extent - 8 * (k + 1), m.reg[it.at + k]];
          if (it.form === Form.SetUp) s.move(place, reg);
          else s.move(reg, place);
        }
        s.hasFrame = it.form === Form.SetUp;
        if (!s.hasFrame) s.keepOnly(place => place < R.Memory);
        return;
    }
    this.constraints(it);
    if ((needsFrame(it) && m.room === 0 && !m.beginsAligned) || it.base === Base.Slot)
      this.expect(s.hasFrame || (m.frame < m.extent && it.form !== Form.Call), it, "there is no frame");
    if (it.form === Form.Ret || it.form === Form.Tail) this.expect(!s.hasFrame, it, "the frame is still there");
    for (let n = it.at + it.defs; n < it.at + it.count; n++) {
      const [at, used] = [m.reg[n], m.value[n]];
      if (at === R.Memory && m.remake[used] !== null)
        this.expect(
          m.remake[used]!.form === Form.RegRm ||
            m.remake[used]!.base === Base.Pool ||
            ((m.isArm64 || m.remake[used]!.form === Form.Const) && it.base === Base.Aside),
          it,
          `operand ${n - it.at} does not lie in memory`,
        );
      if (used === 0 || (at === R.Memory && m.remake[used] !== null)) continue;
      this.expect(
        s.has(at < R.Memory ? at : this.home(s, it, m.home[used]), used),
        it,
        `operand ${n - it.at}, value ${used}, is not in ${at}`,
      );
    }
    for (let k = 0; it.clobbers !== 0 && k < 32; k++) if ((it.clobbers & bit(k)) !== 0) s.places.delete(k);
    for (let k = R.X16; it.form === Form.Call && k < R.Memory; k++) s.places.delete(k);
    for (let n = it.at; n < it.at + it.defs; n++) {
      s.forget(m.value[n]);
      s.places.set(m.reg[n], [m.value[n]]);
    }
  }

  /** The parameters get the values that are brought for them. */
  private arrive(s: State, to: MBlock, among: int): State {
    const it = s.copy();
    for (const v of to.params) it.forget(v);
    to.params.forEach((v, k) => {
      for (const [place, values] of s.places)
        if (values.includes(to.brought[among][k]) || (values.includes(-to.brought[among][k]) && this.m.sizeOf(v) <= 8))
          if (place < FRAME || this.m.sizeOf(v) === 4 || s.has(place + 4, 0)) it.places.get(place)!.push(v);
    });
    // What an only predecessor leaves may yet be moved.
    if (to.index >= this.live.start.length - 2) return it;
    const all = new Set(this.live.atStart(to));
    it.keepOnly((_, v) => v === 0 || all.has(v));
    return it;
  }

  run(): void {
    const blocks = this.m.blocks;
    const states: (State | null)[] = blocks.map(() => null);
    states[0] = new State(new Map<i32, i32[]>(), false);
    const work = [blocks[0]];
    const walk = (b: MBlock): State => {
      const s = states[b.index]!.copy();
      this.block = b;
      this.expect(s.hasFrame === b.hasFrame, b.code[0], "is mistaken about the frame");
      for (const it of b.code) this.step(s, it);
      return s;
    };
    const isQueued = new Uint8Array(blocks.length);
    for (let k = 0; k < work.length; k++) {
      const b = work[k];
      isQueued[b.index] = 0;
      const s = walk(b);
      b.succ.forEach((to, n) => {
        const [arrived, known] = [this.arrive(s, to, b.among[n]), states[to.index]];
        if (known === null) states[to.index] = arrived;
        else if (known.hasFrame !== arrived.hasFrame) this.faults.push(`block ${to.index} is reached with and without a frame`);
        if ((known === null || known.keepOnly((place, v) => arrived.has(place, v))) && isQueued[to.index] === 0) {
          isQueued[to.index] = 1;
          work.push(to);
        }
      });
    }
    this.complains = true;
    for (const b of blocks) walk(b);
  }
}

export function faultsOfAllocation(m: Machine, live: Live): string[] {
  const checker = new Checker(m, live);
  checker.run();
  return checker.faults.slice();
}
