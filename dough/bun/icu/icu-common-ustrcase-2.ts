// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import {
  AFTER_CASED,
  AFTER_VOWEL_WITH_COMBINING_ACCENT,
  AFTER_VOWEL_WITH_PRECOMPOSED_ACCENT,
  HAS_ACCENT,
  HAS_COMBINING_DIALYTIKA,
  HAS_DIALYTIKA,
  HAS_EITHER_DIALYTIKA,
  HAS_VOWEL,
  HAS_VOWEL_AND_ACCENT,
  HAS_VOWEL_AND_ACCENT_AND_DIALYTIKA,
  HAS_YPOGEGRAMMENI,
} from "./constants.ts";
import { UCASE_CASE_IGNORABLE, UCASE_TYPE_MASK } from "./constants-2.ts";
import { UPPER_MASK } from "./constants-3.ts";
import { CaseLocale, CheckedArraySinkU16, CodePoints } from "./records-2.ts";
import { MappedKind } from "./records-6.ts";
import type { Mapped } from "./records-6.ts";
import { UcaseKind, UcaseMapping } from "./records-10.ts";
import { UCASE_TRIE } from "./tables-3.ts";
import { codePointsNext, getSupplementary } from "./icu-common-utf16.ts";
import { addCodePoint, addUnchanged, getDiacriticData, getLetterData } from "./icu-common-ustrcase.ts";
import { checkedArraySinkAdd_U16, checkedArraySinkUnwritten_U16 } from "./icu-common-sink.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { ucaseMappingOf } from "./icu-common-ucase.ts";

export function greekUpperToUpper(src: Lasting<u16[]>, dest: Pinned<CheckedArraySinkU16>): void {
  "use noinline";
  let state: u32 = 0;
  let i: usize = 0;
  while (i < src.length) {
    let nextIndex: usize = i;
    const at = nextIndex;
    let c: u32 = at < src.length ? src[at] : 0;
    nextIndex++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = nextIndex;
      if (at6 < src.length) {
        const c2 = src[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          nextIndex++;
          c = getSupplementary(c, c2);
        }
      }
    }
    const c2 = c;
    let nextState: u32 = 0;
    const to = Math.trunc(UCASE_TRIE.index.length / 2);
    const at6 = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c2);
    let x: u16;
    if (at6 < to) {
      const bytes = cut(UCASE_TRIE.index, at6 * 2, at6 * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    if ((x & UCASE_CASE_IGNORABLE) !== 0) {
      nextState = (nextState | (state & AFTER_CASED)) >>> 0;
    } else if ((x & UCASE_TYPE_MASK) !== 0) {
      nextState = (nextState | AFTER_CASED) >>> 0;
    }
    let data: u32 = getLetterData(c2);
    if (data > 0) {
      if ((data & HAS_VOWEL) !== 0 && ((data & UPPER_MASK) === 921 || (data & UPPER_MASK) === 933)) {
        if ((state & AFTER_VOWEL_WITH_PRECOMPOSED_ACCENT) !== 0) {
          data = (data | HAS_DIALYTIKA) >>> 0;
        } else if ((state & AFTER_VOWEL_WITH_COMBINING_ACCENT) !== 0) {
          data = (data | HAS_COMBINING_DIALYTIKA) >>> 0;
        }
      }
      let numYpogegrammeni: usize = bitOf((data & HAS_YPOGEGRAMMENI) !== 0);
      const hasPrecomposedAccent = (data & HAS_ACCENT) !== 0;
      for (;;) {
        const at7 = nextIndex;
        let x2: u32 | null;
        if (at7 < src.length) {
          const result = getDiacriticData(src[at7]);
          x2 = result;
        } else {
          x2 = null;
        }
        if (!(x2 !== null && x2 >= 1)) break;
        const diacriticData = x2 as u32;
        data = (data | diacriticData) >>> 0;
        numYpogegrammeni += bitOf((diacriticData & HAS_YPOGEGRAMMENI) !== 0);
        nextIndex++;
      }
      if ((data & HAS_VOWEL_AND_ACCENT_AND_DIALYTIKA) === HAS_VOWEL_AND_ACCENT)
        nextState = (nextState | (hasPrecomposedAccent ? AFTER_VOWEL_WITH_PRECOMPOSED_ACCENT : AFTER_VOWEL_WITH_COMBINING_ACCENT)) >>> 0;
      let upper2: u16 = data & UPPER_MASK;
      let hasDialytika: boolean = (data & HAS_EITHER_DIALYTIKA) !== 0;
      let addTonos: boolean = false as boolean;
      let holds: boolean = upper2 === 919 && (data & HAS_ACCENT) !== 0 && numYpogegrammeni === 0 && (state & AFTER_CASED) === 0;
      if (holds) {
        let x2: Lasting<u16[]>;
        if (nextIndex <= src.length) {
          const value: Lasting<u16[]> = subarray(src, nextIndex);
          x2 = value;
        } else {
          x2 = [];
        }
        let text: CodePoints = new CodePoints(x2);
        let found: u16 | null = null;
        for (;;) {
          const lent = new Ref<CodePoints>(text);
          const result = codePointsNext(lent);
          text = lent.value;
          if (result === null) break;
          const to2 = Math.trunc(UCASE_TRIE.index.length / 2);
          const at7 = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, result);
          let x3: u16;
          if (at7 < to2) {
            const bytes = cut(UCASE_TRIE.index, at7 * 2, at7 * 2 + 2);
            x3 = load16(bytes, 0);
          } else {
            x3 = 0;
          }
          if (!((x3 & UCASE_CASE_IGNORABLE) !== 0)) {
            found = x3;
            break;
          }
        }
        const result: u16 | null = found;
        holds = !(result !== null && (result & UCASE_TYPE_MASK) !== 0);
      }
      if (holds) {
        if (hasPrecomposedAccent) {
          upper2 = 905;
        } else {
          addTonos = true as boolean;
        }
      } else if ((data & HAS_DIALYTIKA) !== 0 && (upper2 === 921 || upper2 === 933)) {
        upper2 = upper2 === 921 ? 938 : 939;
        hasDialytika = false as boolean;
      }
      checkedArraySinkAdd_U16(dest, upper2);
      if (hasDialytika) checkedArraySinkAdd_U16(dest, 776);
      if (addTonos) checkedArraySinkAdd_U16(dest, 769);
      const end = numYpogegrammeni;
      for (let item = 0; item < end; item++) {
        checkedArraySinkAdd_U16(dest, 921);
      }
    } else {
      const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Upper, CaseLocale.Root), c2);
      switch (x2.kind) {
        case MappedKind.Unchanged: {
          let x3: Lasting<u16[]>;
          if (i <= nextIndex && nextIndex <= src.length) {
            const value: Lasting<u16[]> = subarray(src, i, nextIndex);
            x3 = value;
          } else {
            x3 = [];
          }
          addUnchanged(x3, dest);
          break;
        }
        case MappedKind.CodePoint: {
          const c3 = x2.value;
          addCodePoint(c3, dest);
          break;
        }
        case MappedKind.String: {
          const string_: Bytes = x2.value;
          const to2 = Math.trunc(string_.length / 2);
          const all: Lasting<u16[]> = checkedArraySinkUnwritten_U16(dest);
          if (to2 <= all.length) {
            const slots: Lasting<u16[]> = subarray(all, 0, to2);
            const count = Math.min(slots.length, to2);
            for (let i2 = 0; i2 < count; i2++) {
              const unit = load16(string_, i2 * 2);
              slots[i2] = unit as u16;
            }
          }
          dest.length = saturatingAddUsize(dest.length, to2);
          break;
        }
      }
    }
    const next = nextState;
    i = nextIndex;
    state = next;
  }
}
