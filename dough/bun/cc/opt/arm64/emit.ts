// The code of a function, with jumps that get to where they go.
import { store32 } from "dough";
import type { Bytes } from "../../../rust/bytes.ts";
import { B_COND, B_IMM, IF_NOT_ZERO, NO_OPERATION } from "../../all.ts";
import { Emitted, endWithUsualWay, IN_PART, Part } from "../emit.ts";
import { Mend, SHIFT_OF_MEND } from "../holes.ts";
import { Base, Form, M, Machine, MBlock, needsFrame } from "../machine.ts";
import { copyTails, copyWaysOut, shareTails } from "../tails.ts";
import type { Patterns } from "../texts.ts";
import { Encoder, LITERAL } from "./encode.ts";
import { unlessFar, withSpools } from "./spools.ts";
import { realOf, Test } from "./words.ts";

/** In words: a function that is no longer gets its two parts within reach of a jump on a condition. */
export const SHORT = 1 << 16;
const WORDS_IN_LINE = 4;

const enum Way {
  Straight,
  /** To a jump behind the part */
  Behind,
  /** The opposite skips a jump. */
  Around,
}

function testOf(m: Machine, it: M, isOpposite: boolean): u32 {
  if (it.code === Test.Flags) return (B_COND | (isOpposite ? it.x ^ 1 : it.x)) >>> 0;
  return ((isOpposite ? it.x ^ IF_NOT_ZERO : it.x) | realOf(m.reg[it.at])) >>> 0;
}

const oppositeOf = (test: u32): u32 => (test ^ (test >>> 24 === B_COND >>> 24 ? 1 : IF_NOT_ZERO)) >>> 0;
/** How many bits it has for the distance. */
const bitsIn = (jump: u32): int => ((jump & 0x7c000000) === B_IMM ? 26 : (jump & 0x7e000000) === 0x36000000 ? 14 : 19);

export function aimedAt(jump: u32, words: int): u32 {
  const bits = bitsIn(jump);
  if (words >> (bits - 1) !== words >> 31) throw new Error("a jump does not get that far");
  return (jump | ((words & ((1 << bits) - 1)) << (bits === 26 ? 0 : 5))) >>> 0;
}

/** Who would jump there jumps to where it leads. */
const isBare = (b: MBlock): boolean => b.code.length === 1 && b.end.form === Form.Tail && b.end.base === Base.Hole;

export function emit(m: Machine, patterns: Patterns, renames: boolean): Emitted {
  copyWaysOut(m);
  for (let turn = 0; turn < 3 && !m.isStencil && shareTails(m); turn++);
  copyTails(m);
  const last = m.isStencil ? endWithUsualWay(m) : undefined;
  m.blocks = m.blocks.filter((b, k) => k === 0 || !isBare(b) || b === last);
  const it = renames ? withSpools(m, () => write(m, patterns)) : write(m, patterns);
  return m.isStencil && !m.mayFault ? unlessFar(it) : it;
}

function write(m: Machine, patterns: Patterns): Emitted {
  const blocks = m.blocks;
  const savesLink = m.hasFramePointer || blocks.some(b => b.code.some(needsFrame));
  const [out, count] = [new Encoder(m, patterns, savesLink), blocks.length];
  let firstCold = count;
  while (firstCold > 1 && blocks[firstCold - 1].isCold) firstCold--;
  // By block: where its words, its fixes and its jumps begin.
  const [start, firstFix, firstJump] = [new Int32Array(count + 1), new Int32Array(count + 1), new Int32Array(count + 1)];
  const [jumps, targets, ways, places]: [u32[], MBlock[], Way[], i32[]] = [[], [], [], []];
  blocks.forEach((b, k) => void (b.index = k));
  const [waysIn, from, left] = [new Int32Array(count), new Int32Array(count), blocks.map((): int[] | null => null)];
  for (const b of blocks)
    for (const to of b.succ) if (!isBare(to)) [waysIn[to.index], from[to.index]] = [waysIn[to.index] + 1, b.index];
  for (const b of blocks) {
    const jump = (code: u32, to: MBlock): void => {
      jumps.push(code);
      targets.push(to);
      ways.push(Way.Straight);
      places.push(0);
    };
    const [end, next] = [b.end, b.index + 1 === count || b.index + 1 === firstCold ? null : blocks[b.index + 1]];
    out.enter(b.hasFrame, waysIn[b.index] === 1 ? left[from[b.index]] : null);
    for (const it of b.code) out.encode(it);
    left[b.index] = out.leave();
    if (end.form === Form.Branch && b.succ[0] !== b.succ[1]) {
      const flips = b.succ[0] === next || (b.succ[1] !== next && b.chance < 0.5);
      jump(testOf(m, end, flips), b.succ[flips ? 1 : 0]);
      if (b.succ[flips ? 0 : 1] !== next) jump(B_IMM, b.succ[flips ? 0 : 1]);
    } else if ((end.form === Form.Jump || end.form === Form.Branch) && b.succ[0] !== next) jump(B_IMM, b.succ[0]);
    start[b.index + 1] = out.at;
    firstFix[b.index + 1] = out.fixes.length;
    firstJump[b.index + 1] = jumps.length;
    if (b.isCold || m.isSmall || m.isStencil) b.endOfLoop = null;
  }
  const partOf = (b: MBlock): Part => (b.index < firstCold ? Part.Hot : Part.Cold);
  const partAt = (k: int): Part => (k < firstJump[firstCold] ? Part.Hot : Part.Cold);
  const isShort = out.at + jumps.length * 2 < SHORT;
  const isApart = (k: int): boolean => isBare(targets[k]) || partAt(k) !== partOf(targets[k]);
  jumps.forEach((it, k) => {
    if (isApart(k) && bitsIn(it) < (isShort ? 19 : 26)) ways[k] = Way.Behind;
  });
  // By part: to where the jumps behind it go, and where they begin.
  const [behind, ends]: [MBlock[][], i32[]] = [[[], []], [0, 0]];
  /** By block: which of those behind the other part goes there, plus one. */
  const among = new Int32Array(count);
  const goalOf = (k: int): int => (ways[k] === Way.Behind ? ends[partAt(k)] + among[targets[k].index] - 1 : targets[k].offset);
  let [cold, pool] = [0, 0];
  for (let grows = true; grows;) {
    let at = 0;
    among.fill(0);
    for (const part of [Part.Hot, Part.Cold]) {
      const [first, until] = part === Part.Hot ? [0, firstCold] : [firstCold, count];
      behind[part].length = 0;
      if (part === Part.Cold) at += out.literals.length;
      for (const b of blocks.slice(first, until)) {
        if (b.endOfLoop !== null && (at & (WORDS_IN_LINE - 1)) !== 1) at = (at + WORDS_IN_LINE - 1) & -WORDS_IN_LINE;
        b.offset = at;
        at += start[b.index + 1] - start[b.index];
        for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; k++) {
          places[k] = at;
          at += ways[k] === Way.Around ? 2 : 1;
          if (ways[k] === Way.Behind) among[targets[k].index] ||= behind[part].push(targets[k]);
        }
      }
      ends[part] = at;
      at += behind[part].length;
      if (part === Part.Hot) cold = at;
    }
    pool = at;
    grows = false;
    jumps.forEach((it, k) => {
      const distance = goalOf(k) - places[k];
      if (ways[k] === Way.Around || (ways[k] === Way.Straight && isApart(k))) return;
      if (distance >> (bitsIn(it) - 1) === distance >> 31) return;
      ways[k] = Way.Around;
      grows = true;
    });
  }
  const tableAt: i32[] = [];
  let size = (m.pool.length + 7) & -8;
  for (const b of m.tables) {
    tableAt.push(size);
    size += b.cases.length * 4;
  }
  const bytes: Bytes = new Uint8Array(pool * 4 + size);
  const fixes: Gc<i32[]> = [];
  const aim = (at: int, to: MBlock, addend: int): void =>
    void fixes.push(at, IN_PART + partOf(to), (partOf(to) === Part.Hot ? to.offset : to.offset - cold) * 4, addend);
  const goTo = (code: u32, at: int, from: Part, to: MBlock): void => {
    const isOpen = isBare(to) || from !== partOf(to);
    if (isBare(to)) fixes.push(at * 4, Base.Hole, to.end.symbol, 0);
    else if (isOpen) aim(at * 4, to, 0);
    else if (m.isStencil && from === Part.Hot) fixes.push(at * 4, Base.Hole, Mend.Near << SHIFT_OF_MEND, to.offset * 4);
    store32(bytes, at * 4, isOpen ? code : aimedAt(code, to.offset - at));
  };
  for (let at = 0; at < pool; at++) store32(bytes, at * 4, NO_OPERATION);
  for (const b of blocks) {
    const by = b.offset - start[b.index];
    for (let at = start[b.index]; at < start[b.index + 1]; at++) store32(bytes, (at + by) * 4, out.words[at]);
    for (let n = firstFix[b.index]; n < firstFix[b.index + 1]; n += 4) {
      const [base, symbol] = [out.fixes[n + 1], out.fixes[n + 2]];
      const part = base === LITERAL ? Part.Cold : Part.Pool;
      fixes.push((out.fixes[n] + by) * 4, base >= Base.Pool ? IN_PART + part : base, base === Base.Table ? tableAt[symbol] : symbol, out.fixes[n + 3]);
    }
    for (let k = firstJump[b.index]; k < firstJump[b.index + 1]; k++) {
      if (ways[k] === Way.Straight) goTo(jumps[k], places[k], partOf(b), targets[k]);
      else if (ways[k] === Way.Behind) store32(bytes, places[k] * 4, aimedAt(jumps[k], goalOf(k) - places[k]));
      else {
        store32(bytes, places[k] * 4, aimedAt(oppositeOf(jumps[k]), 2));
        goTo(B_IMM, places[k] + 1, partOf(b), targets[k]);
      }
    }
  }
  for (let k = 0; k < out.literals.length; k += 2) fixes.push((cold + k) * 4, Base.Hole, out.literals[k], out.literals[k + 1]);
  for (const part of [Part.Hot, Part.Cold]) behind[part].forEach((to, k) => goTo(B_IMM, ends[part] + k, part, to));
  for (let k = 0; k < m.pool.length; k++) bytes[pool * 4 + k] = m.pool[k];
  for (let k = 0; k < m.distances.length; k += 3) fixes.push(pool * 4 + m.distances[k], Base.Symbol, m.distances[k + 1], m.distances[k + 2]);
  m.tables.forEach((b, k) => b.cases.forEach((which, n) => aim(pool * 4 + tableAt[k] + n * 4, b.succ[which], n * 4)));
  const alignment = m.isSmall || (firstCold === 1 && blocks[0].isCold) ? 4 : 16;
  return new Emitted(bytes, cold * 4, pool * 4, alignment, fixes, m.changes, new Uint8Array(m.pieces), new Uint16Array(0), [], m.numbers.slice());
}
