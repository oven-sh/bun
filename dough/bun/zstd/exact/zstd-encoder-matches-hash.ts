// Made by tools/from-rust/bun.sh.
import { int, u64 } from "dough";
import type { D } from "../../highway/lanes.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import { FIRST_INDEX, TAG_BITS } from "./constants.ts";
import { Hasher } from "./records.ts";
import { u32Minus } from "./zstd-decoder-bounded.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** For `min_match` bytes, but at least 4. */
export function newHasher(cpu: D, minMatch: u32, bits: u32): Hasher {
  "use inline";
  let multiplier: u64;
  matched: {
    if (minMatch < 5) {
      multiplier = 0x9e3779b100000000n;
      break matched;
    }
    switch (minMatch) {
      case 5: {
        multiplier = 0xcf1bbcdcbb000000n;
        break matched;
      }
      case 6: {
        multiplier = 0xcf1bbcdcbf9b0000n;
        break matched;
      }
      case 7: {
        multiplier = 0xcf1bbcdcbfa56300n;
        break matched;
      }
    }
    multiplier = 0xcf1bbcdcb7a56463n;
  }
  return new Hasher(multiplier, (64 - bits) >>> 0);
}

export function hasherTagged(cpu: D, hasher: Hasher, word: u64, index: u32): u32 {
  "use inline";
  const shift = u32Minus(cpu, hasher.shift, TAG_BITS);
  return ((index << TAG_BITS) | (hasherHash(cpu, new Hasher(hasher.multiplier, shift), word) & 255)) >>> 0;
}

/** With the tag replaced by how it differs from that of `hash`. */
export function taggedLookUp(cpu: D, table: Lasting<u32[]>, hash: usize): u32 | null {
  "use inline";
  const at = int(u64(hash) >> u64(TAG_BITS));
  const found: u32 | null = at < table.length ? table[at] : null;
  if (found === null) {
  }
  if (found === null) return null;
  return (found ^ (hash & 255)) >>> 0;
}

/** Of what was looked up, if the tags were the same. The first byte of a dictionary is not searched. */
export function taggedIndex(cpu: D, tagged: u32): u32 | null {
  "use inline";
  if ((tagged & 255) !== 0) return null;
  const index = tagged >>> TAG_BITS;
  return index > FIRST_INDEX ? tagged >>> TAG_BITS : null;
}

/** Puts `index` into the table of `OWNER`. */
export function hashInsert_Dictionary(cpu: D, table: Lasting<u32[]>, hasher: Hasher, word: u64, index: u32): true | null {
  "use inline";
  const at = hasherHash(cpu, hasher, word);
  const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
  if (found === null) {
  }
  if (found === null) return null;
  found[0] = hasherTagged(cpu, hasher, word, index);
  return true;
}

/** Puts `index` into the table of `OWNER`. */
export function hashInsert_Frame(cpu: D, table: Lasting<u32[]>, hasher: Hasher, word: u64, index: u32): true | null {
  "use inline";
  const at = hasherHash(cpu, hasher, word);
  const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
  if (found === null) {
  }
  if (found === null) return null;
  found[0] = index;
  return true;
}

/** [`insert`] for a dictionary, if the entry is free. That is hard to predict while the table `HAS_MANY` such. */
export function fillGap_False(cpu: D, table: Lasting<u32[]>, hasher: Hasher, word: u64, index: u32): true | null {
  "use inline";
  const at = hasherHash(cpu, hasher, word);
  const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
  if (found === null) {
  }
  if (found === null) return null;
  if (found[0] === 0) found[0] = hasherTagged(cpu, hasher, word, index);
  return true;
}

/** [`insert`] for a dictionary, if the entry is free. That is hard to predict while the table `HAS_MANY` such. */
export function fillGap_True(cpu: D, table: Lasting<u32[]>, hasher: Hasher, word: u64, index: u32): true | null {
  "use inline";
  const at = hasherHash(cpu, hasher, word);
  const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
  if (found === null) {
  }
  if (found === null) return null;
  found[0] = found[0] !== 0 ? found[0] : hasherTagged(cpu, hasher, word, index);
  return true;
}
