// What can be told only when the registers are known.
import type { Loop } from "./ir.ts";
import { Base, bit, Form, M, Machine, MBlock, Mf, R, VECTORS } from "./machine.ts";

const isTest = (it: M): boolean => it.code === 0x85 && it.form === Form.RegRm && it.count === 1;

/** Whether the flags tell about the register already. */
function isTested(m: Machine, b: MBlock, at: int): boolean {
  const test = b.code[at];
  let reader = at + 1;
  while ((b.code[reader].fl & Mf.ReadsFlags) === 0) reader++;
  const cc = b.code[reader].x & 14;
  if (cc !== 4 && cc !== 8) return false;
  for (let k = at - 1; k >= 0 && k >= at - 8; k--) {
    const it = b.code[k];
    if ((it.fl & Mf.SetsFlags) === 0) continue;
    if ((it.fl & Mf.Tests) === 0 || m.value[it.at] !== m.value[test.at] || it.size !== test.size) return false;
    if (
      it.form >= Form.Add &&
      it.form <= Form.ShlImm &&
      m.reg[it.at] !== m.reg[it.at + 1] &&
      !(it.form === Form.Add && (m.reg[it.at] === m.reg[it.at + 2] || m.reg[it.at + 2] === R.Memory))
    )
      return false;
    for (let n = k + 1; n < at; n++) if (b.code[n].form === Form.SetUp || b.code[n].form === Form.TearDown) return false;
    return true;
  }
  return false;
}

/** The register is cleared ahead of the comparison, and not widened afterwards. */
function clearAhead(m: Machine, b: MBlock, at: int, out: M[]): void {
  const [set, test] = [b.code[at], out[out.length - 1]];
  if ((test.fl & Mf.SetsFlags) === 0 || test.defs > 0 || set.defs > 1) return;
  let used = 0;
  for (let n = test.at; n < test.at + test.count; n++) if (m.reg[n] < R.Memory) used |= bit(m.reg[n]);
  if ((used & bit(m.reg[set.at])) !== 0) return;
  if (b.code[at - 1] !== test) return;
  const clear = m.def(new M(Form.Const, 0, 4), 0);
  m.reg[clear.at] = m.reg[set.at];
  clear.fl = Mf.SetsFlags;
  out[out.length - 1] = clear;
  out.push(test);
  set.fl |= Mf.ClearsFirst;
}

/** The same comparison has been made, and nothing has changed the flags since. */
function isRepeated(m: Machine, it: M, out: M[]): boolean {
  if (it.defs > 0 || (it.fl & Mf.SetsFlags) === 0 || it.form > Form.RmImm || it.base !== Base.None || it.count === 0) return false;
  for (let k = out.length - 1; k >= 0 && k >= out.length - 12; k--) {
    const other = out[k];
    if (other.form === Form.SetUp || other.form === Form.TearDown) return false;
    if ((other.fl & Mf.SetsFlags) === 0) continue;
    if (other.defs > 0 || other.code !== it.code || other.form !== it.form || other.size !== it.size || other.base !== it.base)
      return false;
    if (other.imm !== it.imm || other.inImm !== it.inImm || other.x !== it.x || other.count !== it.count) return false;
    const swaps = ((other.fl ^ it.fl) & Mf.Swapped) !== 0;
    for (let n = 0; n < it.count; n++) if (m.value[it.at + n] !== m.value[other.at + (swaps ? 1 - n : n)]) return false;
    return true;
  }
  return false;
}

const opcodeOf = (it: M): int => (it.form === Form.Masks ? it.code & 255 : 0);
/** The mask register, or zero. */
const writtenBy = (it: M): int =>
  (it.form === Form.ToMask || it.form === Form.Masks) && it.defs === 0 && (it.fl & Mf.SetsFlags) === 0 ? it.x & 7 : 0;

/** Whether it makes what `maker` has made, which equals `copy`. */
function repeats(m: Machine, it: M, maker: M, copy: i32): boolean {
  if (it.form === Form.Masks) return opcodeOf(it) === 0x92 && m.value[it.at] === copy;
  if (maker.form !== it.form || maker.code !== it.code || maker.size !== it.size || maker.imm !== it.imm) return false;
  if ((maker.mask | it.mask | maker.base | it.base) !== 0) return false;
  for (let n = 0; n < it.count; n++) if (m.value[it.at + n] !== m.value[maker.at + n]) return false;
  return true;
}

/** Of the mask registers that it reads. */
function rename(it: M, now: (k: int) => int): void {
  if ((it.mask & 7) !== 0) it.mask = (it.mask & ~7) | now(it.mask & 7);
  if (it.form !== Form.Masks || it.baseAt >= 0) return;
  const [first, second] = [it.x & 7, (it.x >> 3) & 7];
  it.x = ((it.fl & Mf.SetsFlags) !== 0 ? now(first) : first) | ((second === 0 ? 0 : now(second)) << 3) | (now(it.x >> 6) << 6);
}

/** What would be made again stays in a register that nothing else in the block names. */
function keepMasks(m: Machine, b: MBlock): void {
  const code = b.code;
  // By instruction: the first that makes the same, up to where that is read, and the value that equals it.
  const [first, until, copy] = [new Int32Array(code.length), new Int32Array(code.length), new Int32Array(code.length)];
  const [isRepeated, staysPut] = [new Uint8Array(code.length), new Uint8Array(code.length)];
  const [maker, makers]: [i32[], i32[]] = [[0, 0, 0, 0, 0, 0, 0, 0], []];
  let named = 1;
  code.forEach((it, at) => {
    rename(it, k => ((until[first[maker[k]]] = at), k));
    if (it.form === Form.Call) makers.length = 0;
    if (it.form === Form.Insn) named = Math.max(named, it.shift);
    if (it.form === Form.Insn && it.mask !== 0 && it.shift !== 0) staysPut[maker[1]] = 1;
    if (opcodeOf(it) === 0x93) copy[first[maker[1]]] = m.value[it.at];
    const k = writtenBy(it);
    if (k === 0) return;
    named = Math.max(named, k);
    maker[k] = first[at] = at;
    for (let n = makers.length - 1; n >= 0 && n >= makers.length - 16; n--)
      if (repeats(m, it, code[makers[n]], copy[makers[n]])) first[at] = makers[n];
    if (first[at] !== at) return void (isRepeated[first[at]] = 1);
    makers.push(at);
    if (opcodeOf(it) === 0x92) copy[at] = m.value[it.at];
  });
  // By register: what stands for it, and what it holds.
  const [now, holds]: [int[], i32[]] = [
    [0, 1, 2, 3, 4, 5, 6, 7],
    [-1, -1, -1, -1, -1, -1, -1, -1],
  ];
  b.code = code.filter((it, at) => {
    rename(it, k => now[k]);
    for (let k = it.form === Form.Call ? 7 : it.form === Form.Insn ? it.shift : 0; k > 0; k--) holds[k] = -1;
    const k = writtenBy(it);
    if (k === 0) return true;
    const kept = staysPut[at] === 1 ? -1 : holds.indexOf(first[at], named + 1);
    now[k] = kept > 0 ? kept : k;
    if (holds[now[k]] === first[at]) return false;
    for (let r = 7; r > named && isRepeated[at] === 1 && staysPut[at] === 0; r--) if (holds[r] < 0 || until[holds[r]] < at) now[k] = r;
    it.x += now[k] - k;
    holds[now[k]] = first[at];
    return true;
  });
}

/** What would have to clear its result first takes the rest of it from a register that nothing around writes. Plaits leave one alone. */
function findIdle(m: Machine): void {
  const written = new Map<Loop | null, u32>();
  for (const b of m.blocks) {
    let all = 0;
    for (const it of b.isCold ? [] : b.code)
      for (let n = it.at; n < it.at + (it.form === Form.Swap ? 2 : it.defs); n++) all = (all | bit(m.reg[n])) >>> 0;
    for (let loop = b.of.loop; ; loop = loop.outer) {
      written.set(loop, ((written.get(loop) ?? 0) | all) >>> 0);
      if (loop === null) break;
    }
  }
  for (const b of m.blocks) {
    const idle = ((m.beginsAligned ? bit(R.X0 + 7) : m.isStencil ? 0 : VECTORS) & ~written.get(b.of.loop)!) >>> 0;
    for (const it of idle === 0 ? [] : b.code) if (it.form === Form.RegRm && (it.fl & Mf.ClearsFirst) !== 0) it.x = 31 - Math.clz32(idle);
  }
}

function spelled(m: Machine, it: M): string {
  let all = [it.form, it.code, it.size, it.base, it.regAt, it.thirdAt, it.baseAt, it.indexAt, it.shift, it.mask, it.fl].join();
  all += ` ${[it.disp, it.symbol, it.x, it.clobbers, it.inDisp, it.inImm, it.defs].join()} ${it.imm}`;
  for (let n = it.at; n < it.at + it.count; n++) {
    const [v, recipe] = [m.value[n], m.remake[m.value[n]]];
    all += ` ${m.reg[n]} ${m.sizeOf(v)} ${recipe !== null && recipe !== it ? spelled(m, recipe) : m.reg[n] >= R.Memory ? v : ""}`;
  }
  return `(${all})`;
}

/** Of the ways out of a stencil that are alike, one is enough. */
export function joinEnds(m: Machine): void {
  const first = new Map<string, MBlock>();
  for (const b of m.blocks) {
    if (b.succ.length > 0 || !b.isCold || b.code.length < 2) continue;
    const key = b.code.map(it => spelled(m, it)).join("");
    const same = first.get(key);
    if (same === undefined) first.set(key, b);
    else for (const from of b.pred) from.succ = from.succ.map(to => (to === b ? same : to));
  }
}

export function keepsContext(m: Machine): boolean {
  const writes = (it: M): boolean => m.reg.slice(it.at, it.at + (it.form === Form.Swap ? 2 : it.defs)).includes(R.R13);
  return m.blocks.every(b => b.code.every(it => it.form === Form.Enter || ((it.clobbers & bit(R.R13)) === 0 && !writes(it))));
}

/** `it` only copies the stack pointer for the comparison that follows. */
function isOnTop(m: Machine, it: M, then: M | undefined): boolean {
  if (it.form !== Form.Lea || it.base !== Base.Incoming || it.indexAt >= 0 || it.inDisp !== 0 || m.frame !== 0 || m.pushes) return false;
  if (then?.form !== Form.RegRm || then.code !== 0x3b || m.hasFramePointer || it.disp + (m.room === 0 ? 8 : 0) !== 0) return false;
  const v = m.value[it.at];
  const mentions = m.blocks.reduce<int>((all, b) => all + b.code.filter(k => m.value.slice(k.at, k.at + k.count).includes(v)).length, 0);
  if (mentions !== 2 || m.value[then.at + then.regAt] !== v) return false;
  m.reg[then.at + then.regAt] = R.Sp;
  return true;
}

/** A vector register that has been cleared on the way, and not written since, is not cleared again. */
function clearOnce(m: Machine): void {
  const left = new Map<MBlock, u32>();
  const rank = (b: MBlock): int => b.of.order * 2 + (b.pred.length === 1 && b.pred[0].of === b.of ? 1 : 0);
  for (const b of m.blocks.slice().sort((x, y) => rank(x) - rank(y))) {
    let zeros: u32 = b.pred.length === 0 ? 0 : VECTORS;
    for (const from of b.pred) zeros = (zeros & (left.get(from) ?? 0)) >>> 0;
    b.code = b.code.filter(it => {
      const recipe = it.form === Form.Reload && it.x < 0 ? m.remake[m.value[it.at]] : null;
      const clears = recipe !== null && recipe.form === Form.Zero && recipe.size <= 16;
      if (clears && (zeros & bit(m.reg[it.at])) !== 0) return false;
      let written: u32 = it.form > Form.Div && it.form < Form.Reload ? VECTORS : it.clobbers;
      for (let n = it.at; n < it.at + (it.form === Form.Swap ? 2 : it.defs); n++) written = (written | bit(m.reg[n])) >>> 0;
      zeros = ((zeros & ~written) | (clears ? bit(m.reg[it.at]) : 0)) >>> 0;
      return true;
    });
    if (zeros !== 0) left.set(b, zeros);
  }
}

export function polish(m: Machine): void {
  if (m.isStencil) joinEnds(m);
  if (m.hasWide) for (const b of m.blocks) for (const it of b.isWide ? b.code : []) it.fl |= Mf.Vex;
  if (m.hasWide) for (const b of m.blocks) for (const it of b.isWide ? [] : b.code) it.fl &= ~Mf.Vex;
  if (m.hasVex || m.hasWide) findIdle(m);
  for (const b of m.blocks) {
    if (m.hasUpper) keepMasks(m, b);
    const out: M[] = [];
    for (let k = 0; k < b.code.length; k++) {
      const it = b.code[k];
      if ((isTest(it) && isTested(m, b, k)) || isRepeated(m, it, out)) continue;
      if (m.isStencil && isOnTop(m, it, b.code.at(k + 1))) continue;
      if (it.form === Form.SetCc && !b.isCold && out.length > 0) clearAhead(m, b, k, out);
      out.push(it);
    }
    b.code = out;
  }
  if (!m.isStencil) clearOnce(m);
}
