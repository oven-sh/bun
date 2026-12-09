// Gives out the registers, block by block, and adds the moves that it takes.
import { ctz64, i64, int, popcount64, u64 } from "dough";
import type { Hints } from "./colour.ts";
import type { Live } from "./live.ts";
import { Base, bit, but, Form, frequencyOf, How, M, Machine, MBlock, Mf, one, R, UPPER } from "./machine.ts";
import { Moves } from "./moves.ts";
import { isFreedAt, Residence, swapOperands } from "./spill.ts";

class Assigner {
  private readonly moves: Moves;
  // By block, beside what is in registers.
  readonly atEntry: Gc<u8[][]>;
  private readonly atExit: u8[][];
  // By value.
  private readonly reg: Int8Array;
  private readonly hint: Int8Array;
  private readonly stamp: Int32Array;
  private readonly movedAt: Int32Array;
  private readonly origin: Int8Array;
  private readonly isSaved: Uint8Array;
  private clock = 0;
  private readonly holder = new Int32Array(R.Memory);
  private readonly usable: u64;
  private occupied: u64 = 0n;
  private readonly isStoredOnTheWay = new Set<i32>();
  /** What has been written for the other way out of a block. */
  private ahead: u64 = 0n;
  private block: MBlock;
  private code: M[] = [];

  constructor(
    private readonly m: Machine,
    private readonly live: Live,
    private readonly where: Residence,
    private readonly hints: Hints,
  ) {
    this.moves = new Moves(m);
    this.usable = u64(m.usable) | (m.hasUpper ? UPPER : 0n);
    this.atEntry = m.blocks.map((): u8[] => []);
    this.atExit = m.blocks.map((): u8[] => []);
    this.reg = new Int8Array(m.kind.length);
    this.reg.fill(-1);
    this.hint = new Int8Array(m.kind.length);
    this.hint.fill(-1);
    this.stamp = new Int32Array(m.kind.length);
    this.movedAt = new Int32Array(m.kind.length);
    this.origin = new Int8Array(m.kind.length);
    this.isSaved = new Uint8Array(m.kind.length);
    this.block = m.blocks[0];
  }

  private put(v: i32, r: int): void {
    this.reg[v] = r;
    this.holder[r] = v;
    this.occupied |= one(r);
  }

  private free(v: i32): void {
    const r = this.reg[v];
    if (r < 0) return;
    this.reg[v] = -1;
    if (this.holder[r] !== v) return;
    this.holder[r] = 0;
    this.occupied = but(this.occupied, one(r));
  }

  private idle(off: u64): u64 {
    return but(this.usable, this.occupied | off);
  }

  private pick(v: i32, off: u64): int {
    const [hint, among] = [this.hint[v], this.idle(off)];
    if (hint >= 0 && (among & one(hint)) !== 0n) return hint;
    if (this.m.isVector(v) && (among & this.m.kindOf(true)) !== 0n) return ctz64(among & this.m.kindOf(true));
    if (!this.m.isVector(v)) for (const r of this.m.file.preferred) if ((among & one(r)) !== 0n) return r;
    throw new Error(`no register is left for ${v} in block ${this.block.index} after ${this.code.length} instructions`);
  }

  private placeOf(v: i32): i32 {
    return this.reg[v] >= 0 ? this.reg[v] : this.moves.placeOf(v);
  }

  /** Where it has been ahead of the moves for this instruction. */
  private sourceOf(v: i32): i32 {
    return this.movedAt[v] === this.clock ? this.origin[v] : this.placeOf(v);
  }

  private noteOrigin(v: i32): void {
    this.origin[v] = this.reg[v];
    this.movedAt[v] = this.clock;
  }

  private relocate(v: i32, to: int): void {
    if (this.movedAt[v] === this.clock) this.moves.cancel(this.reg[v]);
    else this.noteOrigin(v);
    this.moves.add(to, this.origin[v], v);
    this.free(v);
    this.put(v, to);
  }

  private expect(v: i32, stretch: i32): void {
    const m = this.m;
    if (m.kept[v] >= 0) this.hint[v] = m.kept[v];
    else if (stretch > 0) this.hint[v] = this.hints.colour[stretch];
    else if (this.hints.wish[v] >= 0 && this.hint[v] < 0) this.hint[v] = this.hints.wish[v];
  }

  /** What has the register only because its own was taken goes there now. */
  private clearFor(v: i32, off: u64): void {
    const want = this.hint[v];
    if (want < 0 || this.block.isCold || (want >= R.X16 && (off & one(want)) !== 0n)) return;
    const other = this.holder[want];
    if (other === 0 || this.stamp[other] === this.clock) return;
    const better = this.hint[other];
    if (better >= 0 && better !== want && ((this.occupied | off) & one(better)) === 0n) this.relocate(other, better);
  }

  private needsStore(v: i32, b: MBlock): boolean {
    return !this.where.isStoredBefore(v, b);
  }

  private save(v: i32): void {
    this.code.push(this.moves.store(R.Memory + this.m.home[v], this.reg[v], v));
  }

  private evict(it: M): void {
    const v = this.m.value[it.at];
    const renewed = this.hints.renewed;
    if ((it.x & 1) !== 0 && this.needsStore(v, this.block)) this.save(v);
    if ((it.x & 2) === 0) this.free(v);
    for (let k = 0; k < renewed[it.symbol]; k++) this.expect(renewed[it.symbol + 1 + k * 2], renewed[it.symbol + 2 + k * 2]);
  }

  private reload(it: M): void {
    const v = this.m.value[it.at];
    this.expect(v, this.hints.ofResult[it.at]);
    this.clock++;
    this.clearFor(v, 0n);
    this.moves.flush(0n, this.code, true);
    this.put(v, this.pick(v, 0n));
    this.code.push(this.moves.load(this.reg[v], this.moves.placeOf(v), v));
  }

  /** `v` gets its register, and it gets one that is free then. */
  private displace(other: i32, v: i32, off: u64): void {
    const r = this.reg[other];
    if (this.movedAt[other] === this.clock) this.moves.cancel(r);
    else this.noteOrigin(other);
    this.free(other);
    this.relocate(v, r);
    this.put(other, this.pick(other, off));
    this.moves.add(this.reg[other], this.origin[other], other);
  }

  /** What is in a low vector register and has nothing to do with the instruction. */
  private bystander(): i32 {
    let found = 0;
    for (let r = R.X0; r < R.X16; r++) {
      const v: i32 = this.holder[r];
      if (v !== 0 && this.stamp[v] !== this.clock && (found === 0 || this.hint[v] !== r)) found = v;
    }
    return found;
  }

  private bringDown(it: M, off: u64): void {
    const m = this.m;
    const low = (): int => popcount64(this.idle(off | UPPER) & m.kindOf(true));
    const moveUp = (): boolean => {
      if ((this.idle(off) & UPPER) === 0n || this.bystander() === 0) return false;
      this.relocate(this.bystander(), ctz64(this.idle(off) & UPPER));
      return true;
    };
    let [early, late, freed] = [0, 0, 0];
    for (let n = it.at + it.defs; n < it.at + it.count; n++) {
      const v = m.value[n];
      if (!m.isVector(v) || (m.how[n] & How.Fixed) !== 0 || this.reg[v] < 0) continue;
      if (this.reg[v] >= R.X16 && low() === 0 && !moveUp()) this.displace(this.bystander(), v, off);
      else if (this.reg[v] >= R.X16) this.relocate(v, this.pick(v, off | UPPER));
      if ((m.how[n] & How.Dies) !== 0 && (off & one(this.reg[v])) === 0n && isFreedAt(m, it, n)) freed++;
    }
    for (let n = it.at; n < it.at + it.defs; n++) {
      const [how, tied] = [m.how[n], it.at + (m.how[n] & 31)];
      if (!m.isVector(m.value[n]) || (how & How.Fixed) !== 0) continue;
      if ((how & How.Tied) !== 0 && (m.how[tied] & How.Dies) !== 0 && this.reg[m.value[tied]] >= 0 && isFreedAt(m, it, tied)) freed--;
      else (how & (How.Apart | How.Tied)) !== 0 ? early++ : late++;
    }
    while (low() < early + Math.max(late - freed, 0) && moveUp());
  }

  /** Operands go to the registers in which they are wanted, and what is in the way goes elsewhere. */
  private satisfy(it: M, taken: u64, wanted: u64): void {
    const m = this.m;
    const [first, end] = [it.at + it.defs, it.at + it.count];
    const staying: i32[] = [];
    for (let n = first; n < end; n++)
      if ((m.how[n] & How.Fixed) !== 0) this.moves.add((m.reg[n] = m.how[n] & 31), this.placeOf(m.value[n]), m.value[n]);
    for (let n = first; n < end; n++) {
      const [v, how] = [m.value[n], m.how[n]];
      if ((how & How.Fixed) === 0 || this.reg[v] < 0) continue;
      let isAlsoPlain = false;
      for (let k = first; k < end; k++) isAlsoPlain ||= m.value[k] === v && (m.how[k] & How.Fixed) === 0;
      if ((how & How.Dies) !== 0 && !isAlsoPlain) this.free(v);
      else if ((how & How.Dies) !== 0 && (it.form === Form.Call || it.form === Form.Tail)) staying.push(v, how & 31);
      else if (
        (how & How.Dies) === 0 &&
        (taken & one(how & 31)) === 0n &&
        (it.form === Form.Call || this.hint[v] === (how & 31) || this.reg[v] === (how & 31))
      )
        staying.push(v, how & 31);
    }
    // Values, and whether they only have to get out of the way of operands.
    const leaving: i32[] = [];
    for (let k = 0; k < staying.length; k += 2) {
      if (this.reg[staying[k]] >= 0) this.noteOrigin(staying[k]);
      this.free(staying[k]);
    }
    for (let left = (taken | wanted) & this.occupied; left !== 0n; left &= left - 1n) {
      const r = ctz64(left);
      let [dies, isApart, isOwn] = [false, false, false];
      for (let n = first; n < end; n++) {
        if (m.value[n] !== this.holder[r]) continue;
        dies = (m.how[n] & How.Dies) !== 0;
        if ((m.how[n] & How.Fixed) !== 0) isOwn ||= (m.how[n] & 31) === r;
        else isApart ||= (m.how[n] & How.Apart) !== 0;
      }
      if (!dies || isApart || it.form === Form.Insn) leaving.push(this.holder[r], 0);
      else if ((wanted & one(r)) !== 0n && !isOwn) leaving.push(this.holder[r], 1);
    }
    for (let turn = 0; turn < 3; turn++) {
      for (let k = 0; k < leaving.length; k += 2) {
        const [v, off] = [leaving[k], leaving[k + 1] === 0 ? wanted | taken : wanted];
        if (
          this.movedAt[v] === this.clock ||
          (turn === 0 ? this.hint[v] < 0 || (this.idle(wanted | taken) & one(this.hint[v])) === 0n : leaving[k + 1] !== turn - 1)
        )
          continue;
        if ((this.idle(off) & m.kindOf(m.isVector(v))) !== 0n) this.relocate(v, this.pick(v, off));
        else {
          // What dies here does not need a register that is left alone.
          let n = first;
          while (
            (m.how[n] & (How.Fixed | How.Apart | How.Dies)) !== How.Dies ||
            this.reg[m.value[n]] < 0 ||
            ((taken | wanted) & one(this.reg[m.value[n]])) !== 0n
          )
            n++;
          this.displace(m.value[n], v, wanted);
        }
      }
    }
    for (let k = 0; k < staying.length; k += 2) if (this.reg[staying[k]] < 0) this.put(staying[k], staying[k + 1]);
  }

  private tie(it: M, n: int, off: u64): void {
    const m = this.m;
    const [result, at] = [m.value[n], it.at + (m.how[n] & 31)];
    if ((it.fl & Mf.Commutes) !== 0 && (m.how[at + 1] & How.Dies) !== 0 && this.reg[m.value[at + 1]] >= 0 && this.reg[m.value[at]] >= 0) {
      if ((m.how[at] & How.Dies) === 0 || this.reg[m.value[at + 1]] === this.hint[result]) swapOperands(m, it, null);
    }
    const [v, hint] = [m.value[at], this.hint[result]];
    if ((m.how[at] & How.Dies) !== 0 && this.reg[v] >= 0 && isFreedAt(m, it, at)) {
      if (hint >= 0 && !this.block.isCold && ((this.occupied | off) & one(hint)) === 0n) this.relocate(v, hint);
      m.reg[n] = this.reg[v];
    } else {
      m.reg[n] = this.pick(result, off);
      this.moves.add(m.reg[n], this.sourceOf(v), v);
    }
    m.reg[at] = m.reg[n];
  }

  private noteWhatIsSaved(it: M): void {
    let inUse = int(this.occupied & 0xffffn);
    for (let n = it.at; n < it.at + it.defs; n++) inUse &= ~bit(this.m.reg[n]);
    it.clobbers = (it.clobbers | (int(it.imm) & ~inUse)) >>> 0;
    it.imm &= i64(inUse);
  }

  private step(it: M): void {
    const m = this.m;
    const [first, end] = [it.at + it.defs, it.at + it.count];
    let [taken, wanted] = [it.form === Form.Call ? u64(it.clobbers) | UPPER : u64(it.clobbers), 0n as u64];
    this.clock++;
    for (let n = it.at; n < first; n++) {
      this.expect(m.value[n], this.hints.ofResult[n]);
      if ((m.how[n] & How.Fixed) !== 0) taken |= one((m.reg[n] = m.how[n] & 31));
    }
    for (let n = first; n < end; n++) {
      if ((m.how[n] & How.Fixed) !== 0) wanted |= one(m.how[n] & 31);
      this.stamp[m.value[n]] = this.clock;
    }
    let off = taken | wanted;
    if (off !== 0n) this.satisfy(it, taken, wanted);
    if ((it.fl & Mf.StaysLow) !== 0) {
      this.bringDown(it, off);
      off |= UPPER;
      taken |= UPPER;
    }
    let tied = 0;
    for (let n = it.at; n < first; n++) {
      if ((m.how[n] & How.Fixed) !== 0) continue;
      this.clearFor(m.value[n], off);
      if ((m.how[n] & How.Tied) !== 0) {
        this.tie(it, n, off);
        tied |= 1 << (m.how[n] & 31);
      } else if ((m.how[n] & How.Apart) !== 0) m.reg[n] = this.pick(m.value[n], off);
      else continue;
      off |= one(m.reg[n]);
    }
    if (!this.moves.isEmpty) this.moves.flush(this.idle(off), this.code, this.block.isCold);
    let apart = taken;
    for (let n = first; n < end; n++) {
      const v = m.value[n];
      if (v === 0) continue;
      if ((m.how[n] & How.Fixed) === 0 && (n - it.at >= 32 || (tied & (1 << (n - it.at))) === 0))
        m.reg[n] = this.reg[v] >= 0 ? this.reg[v] : R.Memory;
      if ((m.how[n] & How.Apart) !== 0 && m.reg[n] < R.Memory) apart |= one(m.reg[n]);
    }
    for (let n = first; n < end; n++) if ((m.how[n] & How.Dies) !== 0) this.free(m.value[n]);
    for (let n = it.at; n < first; n++) if ((m.how[n] & (How.Fixed | How.Tied | How.Apart)) !== 0) this.put(m.value[n], m.reg[n]);
    for (let n = it.at; n < first; n++) {
      if ((m.how[n] & (How.Fixed | How.Tied | How.Apart)) === 0) this.put(m.value[n], (m.reg[n] = this.pick(m.value[n], apart)));
    }
    this.code.push(it);
    if (it.form === Form.Call && it.base === Base.Aside) this.noteWhatIsSaved(it);
    for (let n = it.at; n < first; n++) {
      if ((m.how[n] & How.Dies) !== 0) this.free(m.value[n]);
      else if (this.where.isStoredAtOnce[m.value[n]] === 1) this.save(m.value[n]);
    }
  }

  /** `reg` has where the values are at the end of the block, where `stamp` says so. */
  private recall(from: MBlock): void {
    this.clock++;
    this.where.exit[from.index].forEach((it, k) => {
      this.stamp[it >> 1] = this.clock;
      this.isSaved[it >> 1] = it & 1;
      this.reg[it >> 1] = this.atExit[from.index][k];
    });
  }

  private forget(from: MBlock): void {
    for (const it of this.where.exit[from.index]) this.reg[it >> 1] = -1;
  }

  /** What is at the start of the block is some of what is at the end of the one ahead, in the same order. */
  private follow(b: MBlock): void {
    const from = b.pred[0].index;
    let at = 0;
    this.atEntry[b.index] = this.where.entry[b.index].map((it, k): u8 => {
      while (this.where.exit[from][at] !== it) at++;
      this.expect(it >> 1, b.isCold ? 0 : this.hints.atEntry[b.index][k]);
      this.put(it >> 1, this.atExit[from][at]);
      return this.atExit[from][at];
    });
  }

  private enter(b: MBlock): void {
    if (b.follows) return this.follow(b);
    const entry = this.where.entry[b.index];
    let among = -1;
    for (let k = 0; k < b.pred.length; k++)
      if (b.pred[k].index < b.index && (among < 0 || frequencyOf(b.pred[k], b) > frequencyOf(b.pred[among], b))) among = k;
    if (among < 0) return;
    this.recall(b.pred[among]);
    const firstParam = b.params.length === 0 ? -1 : b.params[0];
    const isParam = (v: i32): boolean => firstParam >= 0 && v >= firstParam && v < firstParam + b.params.length;
    const arrives = entry.map((it): int => this.reg[isParam(it >> 1) ? b.brought[among][(it >> 1) - firstParam] : it >> 1]);
    this.forget(b.pred[among]);
    entry.forEach((it, k) => this.expect(it >> 1, b.isCold ? 0 : this.hints.atEntry[b.index][k]));
    const tryAll = (choose: (v: i32, k: int) => int): void => {
      entry.forEach((it, k) => {
        const r = this.reg[it >> 1] < 0 ? choose(it >> 1, k) : -1;
        if (r >= 0 && this.holder[r] === 0) this.put(it >> 1, r);
      });
    };
    if (!b.of.headsLoop || b.isCold) tryAll((v, k) => (isParam(v) && !b.isCold ? -1 : arrives[k]));
    tryAll(v => this.hint[v]);
    tryAll((_, k) => arrives[k]);
    tryAll(v => this.pick(v, 0n));
    this.atEntry[b.index] = entry.map((it): u8 => this.reg[it >> 1]);
    for (const v of b.params) if (this.reg[v] >= 0 && this.where.isStoredAtOnce[v] === 1 && !this.storesOnTheWay(b, v)) this.save(v);
  }

  /** Into registers that the other way has no use for, they can be made before the test. */
  private goAhead(from: MBlock, to: MBlock, moves: M[]): boolean {
    const m = this.m;
    if (from.succ.length > 2 || from.isCold || frequencyOf(from, to) * (moves.length + 2) < from.frequency * moves.length) return false;
    let [at, taken, written] = [from.code.length, this.ahead, 0n as u64];
    for (const r of this.atExit[from.index]) taken |= one(r);
    do {
      if (--at < 0 || at < from.code.length - 4 || from.code[at].clobbers !== 0 || from.code[at].form === Form.Swap) return false;
      const it = from.code[at];
      for (let n = it.at; n < it.at + it.count; n++) if (m.reg[n] < R.Memory) taken |= one(m.reg[n]);
      for (let n = it.at; n < it.at + it.defs; n++) written |= one(m.reg[n]);
    } while ((from.code[at].fl & Mf.SetsFlags) === 0);
    for (const it of moves) {
      const isCopy = it.form === Form.Copy && (written & one(m.reg[it.at + 1])) === 0n;
      if (!(isCopy || (it.form === Form.Reload && m.isCheap(m.value[it.at]))) || (taken & one(m.reg[it.at])) !== 0n) return false;
    }
    for (const it of moves) this.ahead |= one(m.reg[it.at]);
    from.code = [...from.code.slice(0, at), ...moves, ...from.code.slice(at)];
    return true;
  }

  /** The place of the parameter has what it is given. */
  private hasIt(v: i32, source: i32, from: MBlock): boolean {
    const m = this.m;
    return m.remake[source] === null && m.home[source] === m.home[v] && (this.isSaved[source] === 1 || !this.needsStore(source, from));
  }

  /** Some of the ways to the block need not. */
  private storesOnTheWay(b: MBlock, v: i32): boolean {
    const [m, k] = [this.m, v - b.params[0]];
    const isThere = (it: i32): boolean => this.where.isStoredAtOnce[it] === 1 && m.remake[it] === null && m.home[it] === m.home[v];
    if (b.brought.some(all => isThere(all[k]))) this.isStoredOnTheWay.add(v);
    return this.isStoredOnTheWay.has(v);
  }

  private bridge(from: MBlock, n: int): void {
    const [m, to, among] = [this.m, from.succ[n], from.among[n]];
    this.recall(from);
    const arrived = ++this.clock;
    let idle = this.usable;
    this.where.entry[to.index].forEach((it, k) => {
      const [v, r] = [it >> 1, this.atEntry[to.index][k]];
      const param = to.params.length === 0 ? -1 : v - to.params[0];
      const source = param >= 0 && param < to.params.length ? to.brought[among][param] : v;
      this.stamp[v] = arrived;
      idle = but(idle, one(r));
      this.moves.add(r, this.placeOf(source), source);
      if (this.isStoredOnTheWay.has(v) && this.live.home[v] === to.index && !this.hasIt(v, source, from))
        this.moves.add(R.Memory + m.home[v], this.placeOf(source), source, v);
      if ((it & 1) === 1 && !to.of.dominates(from.of) && this.reg[v] >= 0 && this.isSaved[v] === 0 && this.needsStore(v, from))
        this.moves.add(R.Memory + m.home[v], this.reg[v], v);
    });
    const end = this.live.start[to.index + 1];
    const plain = end - to.params.length;
    for (let k = this.live.start[to.index]; k < end; k++) {
      const v = this.live.values[k];
      if (this.stamp[v] === arrived || m.remake[v] !== null) continue;
      if (k < plain) {
        if (this.reg[v] >= 0 && this.isSaved[v] === 0 && this.needsStore(v, from)) this.moves.add(R.Memory + m.home[v], this.reg[v], v);
        continue;
      }
      const source = to.brought[among][k - plain];
      if (!this.hasIt(v, source, from) || this.reg[source] < 0) this.moves.add(R.Memory + m.home[v], this.placeOf(source), source, v);
    }
    this.forget(from);
    if (this.moves.isEmpty) return;
    const code: M[] = [];
    this.moves.flush(idle, code, from.isCold || to.isCold);
    if (from.succ.length === 1) {
      code.push(from.code.pop()!);
      from.code.push(...code);
    } else if (to.pred.length === 1) to.code = [...code, ...to.code];
    else if (!this.goAhead(from, to, code)) {
      code.push(new M(Form.Jump, 0, 0));
      m.split(from, n).code = code;
    }
  }

  run(): void {
    const blocks = this.m.blocks.slice();
    for (const b of blocks) {
      this.block = b;
      this.code = [];
      this.enter(b);
      for (const it of b.code) {
        if (it.form === Form.Evict) this.evict(it);
        else if (it.form === Form.Reload) this.reload(it);
        else this.step(it);
      }
      const code = this.code;
      this.code = [];
      b.code = code;
      this.atExit[b.index] = this.where.exit[b.index].map((it): u8 => this.reg[it >> 1]);
      for (const it of this.where.exit[b.index]) this.free(it >> 1);
    }
    for (const b of blocks) {
      this.ahead = 0n;
      for (let n = 0; n < b.succ.length; n++) if (!b.succ[n].follows) this.bridge(b, n);
    }
  }
}

/** Returns, by block, the registers of what `where` has at its start. */
export function assign(m: Machine, live: Live, where: Residence, hints: Hints): Gc<u8[][]> {
  const it = new Assigner(m, live, where, hints);
  it.run();
  return it.atEntry;
}
