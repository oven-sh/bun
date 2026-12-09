// Made by tools/from-rust/bun.sh.
import { load32 } from "dough";
import { cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import {
  BIT_BASIC_EMOJI,
  BIT_EMOJI,
  BIT_EMOJI_COMPONENT,
  BIT_EMOJI_MODIFIER,
  BIT_EMOJI_MODIFIER_BASE,
  BIT_EMOJI_PRESENTATION,
  BIT_EXTENDED_PICTOGRAPHIC,
  IX_CPTRIE_OFFSET,
  MAX_UNICODE,
} from "./constants.ts";
import {
  UCHAR_BASIC_EMOJI,
  UCHAR_EMOJI,
  UCHAR_EMOJI_COMPONENT,
  UCHAR_EMOJI_MODIFIER,
  UCHAR_EMOJI_MODIFIER_BASE,
  UCHAR_EMOJI_PRESENTATION,
  UCHAR_EXTENDED_PICTOGRAPHIC,
} from "./constants-2.ts";
import { UCHAR_RGI_EMOJI, U_INVALID_FORMAT_ERROR } from "./constants-3.ts";
import { FastTrieU81 } from "./records-3.ts";
import { SuccessorsU32Fn, UCPTrie, UDataInfo, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_ICU } from "./literals.ts";
import { BYTES_UEMOJI } from "./literals-2.ts";
import { TRIE_TRIE } from "./tables-5.ts";
import { unpack4 } from "./members.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { doOpenChoice } from "./model-bun-icu-common.ts";
import { onceBoxGetOrInitCachingErr_FastTrieU81Fn } from "./icu-common-umutex.ts";
import { fastTrieGet_U81, fastTrieOpen_U81, ucpTrieOpen, ucpTrieRangeLimit } from "./icu-common-ucptrie.ts";
import { successorsNext_U32Fn } from "./model-core-iter.ts";

export function openTrie_FastTrieU81(open: (a: Bytes) => FastTrieU81 | null): FastTrieU81 {
  const isAcceptable2 = (info: UDataInfo): boolean => isText(unpack4(info.dataFormat), "Emoj") && unpack4(info.formatVersion)[0] === 1;
  const bytes = doOpenChoice(null, BYTES_ICU, BYTES_UEMOJI, isAcceptable2).memory;
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  let x: i32;
  if (IX_CPTRIE_OFFSET < count) {
    const bytes2 = cut(bytes, IX_CPTRIE_OFFSET * 4, IX_CPTRIE_OFFSET * 4 + 4);
    x = load32(bytes2, 0) | 0;
  } else {
    x = 0;
  }
  const from = usizeOfInt(x);
  const trie: FastTrieU81 | null = from <= bytes.length ? open(cut(bytes, from)) : null;
  if (trie === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return trie;
}

export function openTrie_UCPTrie(open: (a: Bytes) => Pinned<UCPTrie> | null): Pinned<UCPTrie> {
  const isAcceptable2 = (info: UDataInfo): boolean => isText(unpack4(info.dataFormat), "Emoj") && unpack4(info.formatVersion)[0] === 1;
  const bytes = doOpenChoice(null, BYTES_ICU, BYTES_UEMOJI, isAcceptable2).memory;
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  let x: i32;
  if (IX_CPTRIE_OFFSET < count) {
    const bytes2 = cut(bytes, IX_CPTRIE_OFFSET * 4, IX_CPTRIE_OFFSET * 4 + 4);
    x = load32(bytes2, 0) | 0;
  } else {
    x = 0;
  }
  const from = usizeOfInt(x);
  const trie: Pinned<UCPTrie> | null = from <= bytes.length ? open(cut(bytes, from)) : null;
  if (trie === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return trie;
}

/** Of the properties of strings, only Basic_Emoji and the union RGI_Emoji have single code points. */
export function hasBinaryProperty(c: u32, which: i32): boolean {
  let bit: u32;
  switch (which) {
    case UCHAR_EMOJI: {
      bit = BIT_EMOJI;
      break;
    }
    case UCHAR_EMOJI_PRESENTATION: {
      bit = BIT_EMOJI_PRESENTATION;
      break;
    }
    case UCHAR_EMOJI_MODIFIER: {
      bit = BIT_EMOJI_MODIFIER;
      break;
    }
    case UCHAR_EMOJI_MODIFIER_BASE: {
      bit = BIT_EMOJI_MODIFIER_BASE;
      break;
    }
    case UCHAR_EMOJI_COMPONENT: {
      bit = BIT_EMOJI_COMPONENT;
      break;
    }
    case UCHAR_EXTENDED_PICTOGRAPHIC: {
      bit = BIT_EXTENDED_PICTOGRAPHIC;
      break;
    }
    case UCHAR_BASIC_EMOJI:
    case UCHAR_RGI_EMOJI: {
      bit = BIT_BASIC_EMOJI;
      break;
    }
    default: {
      return false;
    }
  }
  let result: FastTrieU81 | ThrownUErrorCode;
  try {
    result = onceBoxGetOrInitCachingErr_FastTrieU81Fn(TRIE_TRIE, (): FastTrieU81 => openTrie_FastTrieU81(fastTrieOpen_U81));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return !(result instanceof ThrownUErrorCode) && ((fastTrieGet_U81(result, c) >> bit) & 1) !== 0;
}

export function emojipropsAddPropertyStarts(sa: Pinned<UnicodeSet>): void {
  onceBoxGetOrInitCachingErr_FastTrieU81Fn(TRIE_TRIE, (): FastTrieU81 => openTrie_FastTrieU81(fastTrieOpen_U81));
  const trie = openTrie_UCPTrie(ucpTrieOpen);
  let iterator: Pinned<SuccessorsU32Fn> = pinned(
    new SuccessorsU32Fn(0, (given: u32): u32 | null => {
      const result = ucpTrieRangeLimit(trie, given);
      const limit = Math.max(result, (given + 1) >>> 0);
      return limit <= MAX_UNICODE ? Math.max(result, (given + 1) >>> 0) : null;
    }),
  );
  for (;;) {
    const next: u32 | null = successorsNext_U32Fn(iterator);
    if (next === null) break;
    unicodeSetAddRange(sa, next, next);
  }
}
