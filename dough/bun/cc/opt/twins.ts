// Functions that have come out the same.
import { isJumpAt } from "./arm64/reach.ts";
import type { Emitted } from "./emit.ts";
import { Base } from "./machine.ts";

const mixed = (hash: u32, more: int): u32 => Math.imul(hash ^ more, 0x01000193) >>> 0;

function hashOf(bytes: Uint8Array): u32 {
  let hash: u32 = 0;
  for (const it of bytes) hash = mixed(hash, it);
  return hash;
}

/** It is that of a call or a jump. What says that an address is relative to the instruction has other bits. */
export function goesThere(it: Emitted, fix: int, isArm64: boolean): boolean {
  const at = it.fixes[fix];
  return it.fixes[fix + 1] === Base.Symbol && at < it.pool && (isArm64 ? isJumpAt(it.bytes, at) : it.bytes[at - 1] >= 0x80);
}

/** For each symbol the first function that is like it. */
export function findTwins(count: int, symbols: u32[], codes: Emitted[], isArm64: boolean): Uint32Array {
  const first = new Uint32Array(count);
  for (let g = 0; g < count; g++) first[g] = g;
  const named = (k: int, n: int): int => {
    const symbol = codes[k].fixes[n + 2];
    return !goesThere(codes[k], n, isArm64) ? symbol : symbol === symbols[k] ? -1 : first[symbol];
  };
  const areAlike = (k: int, j: int): boolean => {
    const [a, b] = [codes[k], codes[j]];
    if (
      a.cold !== b.cold ||
      a.near !== b.near ||
      a.pool !== b.pool ||
      a.bytes.length !== b.bytes.length ||
      a.fixes.length !== b.fixes.length
    )
      return false;
    if (a.goals.length !== b.goals.length || a.goals.some((it, n) => it !== b.goals[n])) return false;
    for (let n = 0; n < a.fixes.length; n++)
      if ((n & 3) === 2 ? named(k, n - 2) !== named(j, n - 2) : a.fixes[n] !== b.fixes[n]) return false;
    return a.bytes.every((it, at) => it === b.bytes[at]);
  };
  const ofBytes = codes.map(it => hashOf(it.bytes));
  for (let did = true; did;) {
    did = false;
    const seen = new Map<u32, int[]>();
    codes.forEach((it, k) => {
      if (first[symbols[k]] !== symbols[k]) return;
      let hash = ofBytes[k];
      for (let n = 0; n < it.fixes.length; n += 4) hash = mixed(mixed(hash, named(k, n)), it.fixes[n + 3]);
      const twin = seen.get(hash)?.find(j => areAlike(k, j));
      if (twin !== undefined) first[symbols[k]] = symbols[twin];
      else if (seen.has(hash)) seen.get(hash)!.push(k);
      else seen.set(hash, [k]);
      did ||= twin !== undefined;
    });
    for (const g of symbols) first[g] = first[first[g]];
  }
  return first;
}
