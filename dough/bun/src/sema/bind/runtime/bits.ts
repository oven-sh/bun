"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";

export function hasBit(words: Lasting<u64[]>, index: usize): boolean {
  "use inline";
  const at = Math.trunc(index / 64);
  return at < words.length && ((words[at] >> u64(index % 64)) & 1n) !== 0n;
}

export function insertBit(words: Pinned<Vec<u64>>, index: usize): boolean {
  "use inline";
  const word = Math.trunc(index / 64);
  if (words.length <= word) words.resize(word + 1, 0n);
  const mask = wrapU64(1n << u64(index % 64));
  const isNew = (words.room[word] & mask) === 0n;
  words.room[word] |= mask;
  return isNew;
}
