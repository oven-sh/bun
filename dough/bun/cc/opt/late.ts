// What is only fetched for ways that are seldom taken is fetched there.
import { bit, Form, M, Machine, MBlock } from "./machine.ts";
import type { Residence } from "./spill.ts";

const MOST_STEPS = 60;
const DEPTH = 4;
const WORTH = 0.75;

class Fetcher {
  /** By block: the registers that are read before they are written. */
  private readonly live: Uint32Array;

  constructor(private readonly m: Machine) {
    const count = m.blocks.length;
    const [read, written] = [new Uint32Array(count), new Uint32Array(count)];
    for (const b of m.blocks) {
      for (const it of b.code) {
        read[b.index] |= this.readBy(it) & ~written[b.index];
        written[b.index] |= this.writtenBy(it);
      }
    }
    this.live = read.slice();
    for (let again = true; again;) {
      again = false;
      for (let k = count - 1; k >= 0; k--) {
        const b = m.blocks[k];
        let all = 0;
        for (const s of b.succ) all |= this.live[s.index];
        all = (read[b.index] | (all & ~written[b.index])) >>> 0;
        again ||= all !== this.live[b.index];
        this.live[b.index] = all;
      }
    }
  }

  private readBy(it: M): u32 {
    let all = 0;
    for (let n = it.at + (it.form === Form.Swap ? 0 : it.defs); n < it.at + it.count; n++) all |= bit(this.m.reg[n]);
    return all >>> 0;
  }

  private writtenBy(it: M): u32 {
    let all = it.clobbers;
    for (let n = it.at; n < it.at + (it.form === Form.Swap ? 2 : it.defs); n++) all = (all | bit(this.m.reg[n])) >>> 0;
    return all;
  }

  private canWait(it: M): boolean {
    const m = this.m;
    if ((it.form !== Form.Reload && it.form !== Form.Copy) || bit(m.reg[it.at]) === 0 || m.kept[m.value[it.at]] >= 0) return false;
    return it.form === Form.Reload || (bit(m.reg[it.at + 1]) !== 0 && m.reg[it.at] !== m.reg[it.at + 1]);
  }

  /** How often it has to be done, if it is due from there on. */
  private price(it: M, b: MBlock, at: int, depth: int): number {
    const [to, from] = [bit(this.m.reg[it.at]), this.readBy(it)];
    let isLost = false;
    if (b.code.length - at > MOST_STEPS) return b.frequency;
    for (; at < b.code.length; at++) {
      const next = b.code[at];
      if ((this.readBy(next) & to) !== 0) return b.frequency;
      const written = this.writtenBy(next);
      if ((written & to) !== 0) return 0;
      isLost ||= (written & from) !== 0 || ((next.form === Form.Spill || next.form === Form.Transfer) && next.x === it.x && from === 0);
    }
    let all = 0.0;
    for (const s of b.succ) {
      if ((this.live[s.index] & to) === 0) continue;
      if (isLost || s.pred.length > 1) return b.frequency;
      all += depth === 0 ? s.frequency : this.price(it, s, 0, depth - 1);
    }
    return Math.min(all, b.frequency);
  }

  private putAhead(it: M, b: MBlock): void {
    const m = this.m;
    const twin = m.def(new M(it.form, it.code, it.size), m.value[it.at]);
    m.reg[twin.at] = m.reg[it.at];
    if (it.form === Form.Copy) m.reg[m.use(twin, m.value[it.at + 1]).at + 1] = m.reg[it.at + 1];
    [twin.x, twin.fl] = [it.x, it.fl];
    b.code.unshift(twin);
    this.live[b.index] = ((this.live[b.index] & ~bit(m.reg[it.at])) | this.readBy(it)) >>> 0;
  }

  /** What some ways to the block load last is loaded in it. */
  gather(b: MBlock, entry: i32[], registers: u8[]): void {
    const m = this.m;
    entry.forEach((held, k) => {
      const [v, r] = [held >> 1, registers[k]];
      if (((held & 1) === 0 && m.remake[v] === null) || b.params.includes(v)) return;
      let [often, found]: [number, M | null] = [0.0, null];
      for (const from of b.pred) {
        const at = from.succ.length > 1 ? -1 : from.code.findLastIndex(it => ((this.readBy(it) | this.writtenBy(it)) & bit(r)) !== 0);
        if (at < 0 || from.code[at].form !== Form.Reload || m.value[from.code[at].at] !== v || !this.canWait(from.code[at])) continue;
        often += from.frequency;
        found = from.code[at];
      }
      if (found !== null && this.price(found, b, 0, DEPTH) < Math.min(often, b.frequency) * WORTH) this.putAhead(found, b);
    });
  }

  putOff(b: MBlock): void {
    for (let at = b.code.length - 2; at >= 0; at--) {
      const it = b.code[at];
      if (!this.canWait(it) || this.price(it, b, at + 1, DEPTH) >= b.frequency * WORTH) continue;
      const to = bit(this.m.reg[it.at]);
      b.code.splice(at, 1);
      if (b.code.slice(at).some(next => (this.writtenBy(next) & to) !== 0)) continue;
      for (const s of new Set<MBlock>(b.succ)) if ((this.live[s.index] & to) !== 0) this.putAhead(it, s);
    }
  }
}

/** `atEntry`: by block, the registers of what `where` has at its start. */
export function fetchLate(m: Machine, where: Residence, atEntry: u8[][]): void {
  if (m.isStencil || m.comesBack) return;
  const it = new Fetcher(m);
  where.entry.forEach((entry, k) => void (m.blocks[k].pred.length > 1 && !m.blocks[k].isCold && it.gather(m.blocks[k], entry, atEntry[k])));
  for (const b of m.blocks) if (!b.isCold) it.putOff(b);
}
