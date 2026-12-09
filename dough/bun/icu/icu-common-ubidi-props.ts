// Made by tools/from-rust/bun.sh.
import { UnicodeSet } from "./records-10.ts";
import { JG_ARRAYS, UBIDI_PROPS_TRIE } from "./tables-5.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { uTrie2EnumRanges_Fn } from "./icu-common-utrie2.ts";

export function ubidiAddPropertyStarts(sa: Pinned<UnicodeSet>): void {
  uTrie2EnumRanges_Fn(UBIDI_PROPS_TRIE, (start: u32, given: u32, given2: u32): boolean => {
    unicodeSetAddRange(sa, start, start);
    return true;
  });
  for (const item of [JG_ARRAYS[0], JG_ARRAYS[1]] as const) {
    const start = item[0];
    const jgArray = item[1];
    unicodeSetAddRange(sa, start, (start + (jgArray.length >>> 0)) >>> 0);
  }
}
