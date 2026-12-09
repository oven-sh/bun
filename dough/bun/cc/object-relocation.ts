// Made by tools/from-rust/cc.sh.
import { i64, int, latin1, load32, load64, u64, wrapI64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { bytesOf32, bytesOf64 } from "../rust/buf.ts";
import { resize } from "../rust/lists.ts";
import { BYTES_OF_PROGRAM, CODE } from "./constants.ts";
import { ORIGIN, SLOTS } from "./constants-3.ts";
import { Arch } from "./records.ts";
import { Depends } from "./records-2.ts";
import { Link } from "./records-4.ts";
import { Relocation, RelocationKind } from "./records-5.ts";
import { makeDetourForOperand } from "./object-far.ts";
import { areaMeant, fail, linkName, linkWrite, note, readArray, readArray1, readArray4 } from "./link.ts";
import { aliased, bump, finalAddress, linkWriteJumpThrough } from "./link-2.ts";

export function relocationKindBytes(relocationKind: RelocationKind): u64 {
  if (
    relocationKind === RelocationKind.Address64 ||
    relocationKind === RelocationKind.Distance64 ||
    relocationKind === RelocationKind.Add64 ||
    relocationKind === RelocationKind.Subtract64
  )
    return 8n;
  return 4n;
}

/** The others do not get as far as another area, or as another page. */
export function relocationKindDepends(relocationKind: RelocationKind): Depends | null {
  let x: Depends;
  switch (relocationKind) {
    case RelocationKind.Distance32:
    case RelocationKind.Near32:
    case RelocationKind.Operand32:
    case RelocationKind.Branch32: {
      x = Depends.Distance32;
      break;
    }
    case RelocationKind.Distance64: {
      x = Depends.Distance64;
      break;
    }
    case RelocationKind.Page21: {
      x = Depends.Page21;
      break;
    }
    case RelocationKind.Offset32:
    case RelocationKind.Add32: {
      x = Depends.Add32;
      break;
    }
    case RelocationKind.Add64: {
      x = Depends.Add64;
      break;
    }
    case RelocationKind.Subtract32: {
      x = Depends.Subtract32;
      break;
    }
    case RelocationKind.Subtract64: {
      x = Depends.Subtract64;
      break;
    }
    default: {
      return null;
    }
  }
  return x;
}

export function relocationFits(value: i64, bits: u32): boolean {
  return value >> i64(bits - 1) === value >> 63n;
}

/** By which the immediate of a load, a store or an addition is scaled. */
export function shiftOfOffset(instruction: u32): u32 {
  if ((instruction & 0x3b000000) !== 0x39000000) return 0;
  if ((instruction & 0xc4800000) >>> 0 === 0x4800000) return 4;
  return instruction >>> 30;
}

export function relocateLater(link: Link, at: u32, kind: RelocationKind, symbol: u32, addend: i64): void {
  link.objects.relocations.push(new Relocation(at, kind, symbol, addend));
}

export function wordWithAddress(link: Link, g: u32, addend: i64): u32 {
  const word = bump(link, SLOTS, 8n, 8n);
  linkWrite(link, word, bytesOf64(wrapU64(addend)));
  link.pending.push([word, g]);
  return word;
}

export function wayToFunction(link: Link, g: u32): u32 {
  const known = link.objects.waysToFunctions;
  resize(known, Math.max(known.length, g + 1), 0);
  if (known[g] === 0) {
    const word = wordWithAddress(link, g, 0n);
    const next = linkWriteJumpThrough(link, CODE, word);
    link.objects.waysToFunctions[g] = next;
  }
  return link.objects.waysToFunctions[g];
}

export function changeInstruction(link: Link, at: u32, kept2: u32, bits: u32): void {
  const instruction = load32(readArray4(link, at), 0);
  linkWrite(link, at, bytesOf32(((instruction & kept2) | (bits & ~kept2)) >>> 0));
}

export function aimAdr(link: Link, at: u32, distance: i64): boolean {
  const bits = ((int(distance & 0xffffffffn) & 3) << 29) | (((int(distance & 0xffffffffn) >>> 2) & 0x7ffff) << 5);
  changeInstruction(link, at, 0x9f00001f, bits);
  return relocationFits(distance, 21);
}

/** `b` to `ldr register, page; b back` */
export function loadDistantPage(link: Link, at: u32, page: u64): boolean {
  const register = load32(readArray4(link, at), 0) & 31;
  const detour = bump(link, CODE, 16n, 8n);
  const jump = (from: u32, to: u32): u32 => 0x14000000 | (((to - from) >>> 2) & 0x3ffffff);
  linkWrite(link, detour, bytesOf32(0x58000040 | register));
  linkWrite(link, detour + 4, bytesOf32(jump(detour + 4, at + 4)));
  linkWrite(link, detour + 8, bytesOf64(page));
  linkWrite(link, at, bytesOf32(jump(at, detour)));
  return true;
}

/** False if the target is out of reach. */
export function linkApply(link: Link, it: Relocation): boolean {
  const at = it.at;
  const kind = it.kind;
  const address: u64 = finalAddress(link, it.symbol);
  if (kind === RelocationKind.Address32 && link.syms[aliased(link, it.symbol)].isNumber) {
    const number: u64 = wrapU64(address + wrapU64(it.addend));
    linkWrite(link, at, bytesOf32(int(number & 0xffffffffn)));
    return true;
  }
  const offset: u64 = wrapU64(address - link.base);
  const isNear = offset < u64(BYTES_OF_PROGRAM);
  let target: i64 = wrapI64(wrapI64(offset) + it.addend);
  let area: usize = isNear ? areaMeant(link, it.symbol, offset, it.addend) : ORIGIN;
  const namesHandler = kind === RelocationKind.Offset32 && !isNear;
  let isBranch: boolean = namesHandler || kind === RelocationKind.Branch32 || kind === RelocationKind.Branch26;
  if (kind === RelocationKind.Operand32 && !isNear) {
    const x: Bytes = readArray1(link, at - 1);
    const ahead = x[0];
    if ((ahead & 199) === 5) return makeDetourForOperand(link, it);
    isBranch = true;
  }
  const reach = link.target === Arch.X64 ? 32 : 28;
  if (isBranch && !(isNear && relocationFits(wrapI64(target - i64(at)), reach))) {
    target = wrapI64(it.addend + i64(wayToFunction(link, it.symbol)));
    area = CODE;
  } else if (!isNear) {
    const address2: u64 = wrapU64(address + wrapU64(it.addend));
    if (link.memory === null) return false;
    if (kind === RelocationKind.Page21) return loadDistantPage(link, at, address2 & 0xfffffffffffff000n);
    if (!(kind === RelocationKind.OffsetInPage)) return false;
  }
  const how: Depends | null = relocationKindDepends(kind);
  if (how !== null) note(link, at, how, area);
  const distance: i64 = wrapI64(target - i64(at));
  const old32 = (l: Link): u32 => load32(readArray4(l, at), 0);
  const old64 = (l: Link): u64 => load64(readArray(l, at), 0);
  switch (kind) {
    case RelocationKind.Address32:
    case RelocationKind.Address64: {
      return false;
    }
    case RelocationKind.Offset32: {
      linkWrite(link, at, bytesOf32(int(target & 0xffffffffn)));
      break;
    }
    case RelocationKind.Distance64: {
      linkWrite(link, at, bytesOf64(wrapU64(distance)));
      break;
    }
    case RelocationKind.Distance32:
    case RelocationKind.Near32:
    case RelocationKind.Operand32:
    case RelocationKind.Branch32: {
      linkWrite(link, at, bytesOf32((int(distance & 0xffffffffn) | 0) >>> 0));
      return relocationFits(distance, 32);
    }
    case RelocationKind.Add32:
    case RelocationKind.Subtract32: {
      const new_ =
        kind === RelocationKind.Add32 ? (old32(link) + int(target & 0xffffffffn)) >>> 0 : (old32(link) - int(target & 0xffffffffn)) >>> 0;
      linkWrite(link, at, bytesOf32(new_));
      break;
    }
    case RelocationKind.Add64:
    case RelocationKind.Subtract64: {
      const new_: u64 = kind === RelocationKind.Add64 ? wrapU64(old64(link) + wrapU64(target)) : wrapU64(old64(link) - wrapU64(target));
      linkWrite(link, at, bytesOf64(new_));
      break;
    }
    case RelocationKind.Branch26: {
      changeInstruction(link, at, 0xfc000000, int((distance >> 2n) & 0xffffffffn));
      return relocationFits(distance, 28);
    }
    case RelocationKind.Branch19: {
      changeInstruction(link, at, 0xff00001f, int(wrapI64(distance << 3n) & 0xffffffffn));
      return relocationFits(distance, 21);
    }
    case RelocationKind.Branch14: {
      changeInstruction(link, at, 0xfff8001f, int(wrapI64(distance << 3n) & 0xffffffffn));
      return relocationFits(distance, 16);
    }
    case RelocationKind.Near21: {
      return aimAdr(link, at, distance);
    }
    case RelocationKind.Page21: {
      return aimAdr(link, at, (target >> 12n) - (i64(at) >> 12n));
    }
    default: {
      const within = kind === RelocationKind.OffsetInPage ? 0xfff : 0xffffffff;
      const scaled = (int(target & 0xffffffffn) & within) >>> shiftOfOffset(old32(link));
      changeInstruction(link, at, 0xffc003ff, (scaled << 10) >>> 0);
      return scaled < 0x1000;
    }
  }
  return true;
}

export function hasToRelocate(link: Link): boolean {
  return link.objects.relocations.length !== 0 && link.error === null;
}

export function relocateObjects(link: Link): void {
  while (link.objects.relocations.length > 0) {
    const it = link.objects.relocations.pop()!;
    if (link.error !== null) break;
    if (!linkApply(link, it)) {
      const name = latin1(linkName(link, aliased(link, it.symbol)));
      const what = name === "" ? "its data" : name;
      fail(link, `an object file cannot reach ${what}. It has to be compiled with -fPIC`);
    }
  }
}
