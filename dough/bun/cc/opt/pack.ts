// A function at rest takes little memory, and can be read by all who want it or a copy of it.
import { i64, int, wrapI64 } from "dough";
import { Block, Cases, eachOperand, Fl, Fn, Ins, Op, Site, Slot, Ty } from "./ir.ts";

export class Packed {
  constructor(
    readonly symbol: u32,
    readonly flags: u32,
    readonly features: u32,
    readonly entered: number,
    readonly above: i32,
    readonly words: Gc<Int32Array>,
    readonly chances: Gc<Float64Array>,
    readonly sites: Gc<Site[]>,
  ) {}
}

const enum Has {
  List = 1 << 14,
  More = 1 << 15,
}

const CERTAIN = 0x40000000;
const hasSite = (i: Ins): boolean => i.op === Op.Call || (i.op === Op.Insn && (i.fl & Fl.Direct) !== 0);

export function pack(fn: Fn): Packed {
  const out: i32[] = [fn.blocks.length, fn.slots.length, 0];
  const number = new Int32Array(fn.values);
  const sites: Gc<Site[]> = [];
  let count = 0;
  const wide = (v: i64): void => void out.push(int(v & 0xffffffffn) | 0, int(v >> 32n));
  const head = (i: Ins): void => {
    const y = hasSite(i) ? sites.push(fn.sites[i.y]) - 1 : i.y;
    const hasMore = i.x !== 0 || y !== 0 || i.imm !== 0n;
    out.push(i.op | (i.ty << 8) | (i.n << 12) | (i.list !== null ? Has.List : 0) | (hasMore ? Has.More : 0) | (i.fl << 16));
    if (!hasMore) return;
    out.push(i.x, y);
    wide(i.imm);
  };
  const float = (v: Ins): void => {
    if (!v.floats || number[v.id] !== 0) return;
    number[v.id] = ++count;
    head(v);
    if (v.op === Op.FConst && v.x !== 0) wide(fn.uppers[v.x]);
  };
  for (const s of fn.slots) out.push(s.size, s.align, s.incoming, s.outgoing, s.numbers);
  for (const b of fn.blocks) {
    for (const phi of b.phis) eachOperand(phi, float);
    for (let i = b.first; i !== null; i = i.next) eachOperand(i, float);
  }
  out[2] = count;
  const chances: Gc<Float64Array> = new Float64Array(fn.blocks.length);
  for (const b of fn.blocks) {
    chances[b.order] = b.isChanceTold ? -b.chance - 1 : b.chance;
    out.push(b.pred.length, b.succ.length, b.phis.length);
    for (const it of b.pred) out.push(it.order);
    for (const it of b.succ) out.push(it.order);
    for (const phi of b.phis) {
      number[phi.id] = ++count;
      out.push(phi.ty);
    }
    for (let i = b.first; i !== null; i = i.next) {
      number[i.id] = ++count;
      head(i);
      if (i.list !== null) out.push(i.args.length);
      eachOperand(i, v => void out.push(number[v.id]));
    }
    if (b.end.op !== Op.Switch) continue;
    const cases = fn.switches[b.end.y];
    out.push(cases.otherwise.order, cases.to.length, cases.chances.length);
    for (const it of cases.chances) out.push(Math.round(it * CERTAIN) | 0);
    cases.to.forEach((to, k) => {
      out.push(to.order);
      wide(cases.low[k]);
      wide(cases.high[k]);
    });
  }
  for (const b of fn.blocks) for (const phi of b.phis) for (const v of phi.args) out.push(number[v.id]);
  const words: Gc<Int32Array> = new Int32Array(out.length);
  for (let k = 0; k < out.length; k++) words[k] = out[k];
  return new Packed(fn.symbol, fn.flags, fn.features, fn.entered, fn.above, words, chances, sites);
}

/** Adds the blocks to `fn`, and returns them. The uses have to be counted anew. */
export function unpackInto(fn: Fn, from: Packed): Block[] {
  const words = from.words;
  const [firstSlot, firstSite] = [fn.slots.length, fn.sites.length];
  const blocks: Block[] = [];
  const values: Ins[] = [fn.undef(Ty.Void)];
  let at = 3;
  const wide = (): i64 => wrapI64(i64(words[at++] >>> 0) | (i64(words[at++]) << 32n));
  for (let k = 0; k < words[0]; k++) blocks.push(fn.newBlock());
  for (const it of from.sites) fn.sites.push(it);
  for (let k = 0; k < words[1]; k++, at += 5) {
    const slot = new Slot(words[at], words[at + 1], words[at + 4]);
    slot.incoming = words[at + 2];
    slot.outgoing = words[at + 3];
    fn.slots.push(slot);
  }
  for (let k = 0; k < words[2]; k++) {
    const head = words[at++];
    const hasMore = (head & Has.More) !== 0;
    const x = hasMore ? words[at] : 0;
    if (hasMore) at += 2;
    const imm: i64 = hasMore ? wide() : 0n;
    if ((head & 255) === Op.FConst && x !== 0) values.push(fn.vector(imm, wide(), (head >> 8) & 15));
    else values.push(fn.float(head & 255, (head >> 8) & 15, (head & 255) === Op.Slot ? x + firstSlot : x, imm));
  }
  for (let k = 0; k < blocks.length; k++) {
    const [b, chance] = [blocks[k], from.chances[k]];
    const [pred, succ, phis] = [words[at], words[at + 1], words[at + 2]];
    at += 3;
    b.isChanceTold = chance < 0;
    b.chance = chance < 0 ? -chance - 1 : chance;
    for (let n = 0; n < pred; n++) b.pred.push(blocks[words[at++]]);
    for (let n = 0; n < succ; n++) b.succ.push(blocks[words[at++]]);
    for (let n = 0; n < phis; n++) values.push(fn.phi(b, words[at++]));
    for (let op = Op.Nop; op < Op.Jump;) {
      const head = words[at++];
      const i = b.append(fn.make((op = head & 255), (head >> 8) & 15));
      i.n = (head >> 12) & 3;
      i.fl = head >>> 16;
      if ((head & Has.More) !== 0) {
        i.x = words[at++];
        i.y = words[at++];
        i.imm = wide();
      }
      if (hasSite(i)) i.y += firstSite;
      let listed = (head & Has.List) !== 0 ? words[at++] : -1;
      if (i.n > 0) i.a = values[words[at++]];
      if (i.n > 1) i.b = values[words[at++]];
      if (i.n > 2) i.c = values[words[at++]];
      if (listed >= 0) i.list = [];
      while (listed-- > 0) i.args.push(values[words[at++]]);
      values.push(i);
    }
    if (b.end.op !== Op.Switch) continue;
    const cases = new Cases(blocks[words[at++]]);
    const count = words[at++];
    for (let n = words[at++]; n > 0; n--) cases.chances.push((0 + words[at++]) / CERTAIN);
    for (let n = count; n > 0; n--) {
      cases.to.push(blocks[words[at++]]);
      cases.low.push(wide());
      cases.high.push(wide());
    }
    b.end.y = fn.switches.push(cases) - 1;
  }
  for (const b of blocks) for (const phi of b.phis) for (let n = 0; n < b.pred.length; n++) phi.args.push(values[words[at++]]);
  return blocks;
}

export function unpack(from: Packed): Fn {
  const fn = new Fn(from.symbol, from.flags, from.features);
  fn.entered = from.entered;
  fn.above = from.above;
  unpackInto(fn, from);
  return fn;
}
