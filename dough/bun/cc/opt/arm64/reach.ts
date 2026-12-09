// What it takes to get from one function to another, and to data.
import { load32, store32 } from "dough";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { A64_LOADS, ADD_IMM, ADRP, AREAS, B_IMM, BR_REG, CODE, G_DEFINED, Link, linkName, local, RelocationKind, rrr } from "../../all.ts";
import { Buf } from "../../own/buf.ts";
import { Emitted } from "../emit.ts";
import { Ty } from "../ir.ts";
import { Base } from "../machine.ts";
import { aimedAt } from "./emit.ts";
import { X } from "./words.ts";

/** The cold parts follow before a jump on a condition would not get there. */
export const NEARBY = 1000000;
/** A call gets 128 MB far. */
const FAR = 112 << 20;
const STRETCH = 96 << 20;
const WAY = bytesOf(".way");

export const isJumpAt = (bytes: Bytes, at: int): boolean => (bytes[at + 3] & 0x7c) === B_IMM >>> 24;
const isPage = (word: u32): boolean => (word & 0x9f000000) >>> 0 === ADRP;
const isInPage = (word: u32): boolean => (word & 0x7f800000) === ADD_IMM || (word & 0x3b000000) === 0x39000000;

export function made(words: u32[], fixes: Gc<i32[]>): Emitted {
  const bytes: Bytes = new Uint8Array(words.length * 4);
  words.forEach((it, k) => store32(bytes, k * 4, it));
  return new Emitted(bytes, bytes.length, bytes.length, 4, fixes, 0, new Uint8Array(0));
}

export const jumpOnArm64 = (symbol: u32): Emitted => made([B_IMM], [0, Base.Symbol, symbol, 0]);

function wayTo(base: Base, symbol: u32): Emitted {
  const second = rrr(base === Base.Word ? A64_LOADS[Ty.I64] : (0x80000000 | ADD_IMM) >>> 0, X.Address, X.Address, 0);
  return made([rrr(ADRP, X.Address, 0, 0), second, rrr(BR_REG, 0, X.Address, 0)], [0, base, symbol, 0, 4, base, symbol, 0]);
}

/** Puts what is last behind the rest. Each stretch ends with the ways to what is in libraries, or far from who calls it. */
export function addWays(link: Link, symbols: u32[], codes: Emitted[], isLast: boolean[]): void {
  const all = symbols.map((_, k): int => k).sort((x, y) => Number(isLast[x]) - Number(isLast[y]) || x - y);
  const [were, had, ended] = [symbols.splice(0), codes.splice(0), isLast.splice(0)];
  const about = new Int32Array(link.syms.length);
  let at = link.top[CODE] - AREAS[CODE] + 1;
  for (const k of all) {
    about[were[k]] = at;
    at += had[k].bytes.length + had[k].alignment;
  }
  const isLarge = at > FAR;
  const ways = new Map<int, u32>();
  const waiting: Emitted[] = [];
  let begins = 0;
  all.forEach((k, n) => {
    const { bytes, fixes, pool } = had[k];
    for (let f = 0; f < fixes.length; f += 4) {
      const [base, to] = [fixes[f + 1], fixes[f + 2]];
      if (base > Base.Word || fixes[f] >= pool || !isJumpAt(bytes, fixes[f])) continue;
      if (base === Base.Symbol && (about[to] === 0 ? !isLarge : Math.abs(about[to] - about[were[k]]) < FAR)) continue;
      const key = to * 2 + (base === Base.Word ? 1 : 0);
      if (!ways.has(key)) {
        const name = Buf.of(linkName(link, to));
        name.add(WAY);
        ways.set(key, local(link, name.bytes(), true));
        link.syms[ways.get(key)!].fl |= G_DEFINED;
        waiting.push(wayTo(base, to));
      }
      [fixes[f + 1], fixes[f + 2]] = [Base.Symbol, ways.get(key)!];
    }
    symbols.push(were[k]);
    codes.push(had[k]);
    isLast.push(ended[k]);
    if (n + 1 < all.length && ended[all[n + 1]] === ended[k] && about[were[all[n + 1]]] - begins < STRETCH) return;
    symbols.push(...ways.values());
    for (const it of waiting.splice(0)) codes.push(it);
    while (isLast.length < symbols.length) isLast.push(ended[k]);
    ways.clear();
    begins = about[were[k]];
  });
}

export function kindAt(bytes: Bytes, at: int): RelocationKind {
  const word = load32(bytes, at);
  return isPage(word) ? RelocationKind.Page21 : isInPage(word) ? RelocationKind.OffsetInPage : RelocationKind.Branch26;
}

/** The instruction, which is going to be `here`, names the target. */
export function aim(bytes: Bytes, at: int, here: int, target: int): void {
  const word = load32(bytes, at);
  const pages = (target >> 12) - (here >> 12);
  const shift = (word & 0x3b000000) !== 0x39000000 ? 0 : (word & 0xc4800000) === 0x04800000 ? 4 : word >>> 30;
  if (isPage(word)) store32(bytes, at, (word | ((pages & 3) << 29) | ((pages & 0x1ffffc) << 3)) >>> 0);
  else if (!isInPage(word)) store32(bytes, at, aimedAt(word, (target - here) >> 2));
  else if ((target & ((1 << shift) - 1)) !== 0) throw new Error("a constant is not aligned");
  else store32(bytes, at, (word | (((target & 4095) >> shift) << 10)) >>> 0);
}
