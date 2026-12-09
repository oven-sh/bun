// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { checkedIlog2U16 } from "../rust/rare.ts";
import { CONDITIONAL } from "./constants.ts";
import {
  UCASE_CASE_IGNORABLE,
  UCASE_DELTA_SHIFT,
  UCASE_DOT_MASK,
  UCASE_EXCEPTION,
  UCASE_EXC_CONDITIONAL_FOLD,
  UCASE_EXC_CONDITIONAL_SPECIAL,
  UCASE_EXC_DELTA,
  UCASE_EXC_DELTA_IS_NEGATIVE,
  UCASE_EXC_DOT_SHIFT,
  UCASE_EXC_FULL_MAPPINGS,
  UCASE_EXC_NO_SIMPLE_CASE_FOLDING,
  UCASE_EXC_SENSITIVE,
  UCASE_EXC_SHIFT,
  UCASE_LOWER,
  UCASE_SENSITIVE,
  UCASE_TYPE_MASK,
  UCASE_UPPER,
} from "./constants-2.ts";
import { CaseLocale, Context } from "./records-2.ts";
import { DotType, Exception, FastMapping } from "./records-3.ts";
import { MappedKind } from "./records-6.ts";
import type { Mapped } from "./records-6.ts";
import { UcaseKind, UcaseMapping } from "./records-10.ts";
import { CONTEXT_NONE_KEPT } from "./tables.ts";
import { FLAGS_OFFSET_AT_HAND } from "./tables-2.ts";
import { EXCEPTIONS, UCASE_TRIE } from "./tables-3.ts";
import { BYTES_VIEW_EMPTY_U162, I_DOT, I_DOT_ACUTE, I_DOT_GRAVE, I_DOT_TILDE, I_OGONEK_DOT, J_DOT } from "./tables-6.ts";
import { TO_LOWER_NORMAL } from "./tables-7.ts";
import { TO_LOWER_TR_LT } from "./tables-8.ts";
import { TO_UPPER_NORMAL } from "./tables-9.ts";
import { TO_UPPER_TR } from "./tables-10.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { ucaseMappingSpecialUpperOrTitle } from "./icu-common-ucase-2.ts";

export function propsDotType(props: u16): DotType {
  const x = ((props & UCASE_EXCEPTION) !== 0 ? exceptionOf(props).word >> UCASE_EXC_DOT_SHIFT : props) & UCASE_DOT_MASK;
  switch (x) {
    case 0: {
      return DotType.NoDot;
    }
    case 32: {
      return DotType.SoftDotted;
    }
    case 64: {
      return DotType.Above;
    }
    default: {
      return DotType.OtherAccent;
    }
  }
}

export function propsIsCaseSensitive(props: u16): boolean {
  if (!((props & UCASE_EXCEPTION) !== 0)) return (props & UCASE_SENSITIVE) !== 0;
  const exception = exceptionOf(props);
  return (exception.word & UCASE_EXC_SENSITIVE) !== 0;
}

/** The flags and simple mapping slots that this kind reads. Fold falls back to the slot of lower, title to upper. */
export function ucaseKindFlags(ucaseKind: UcaseKind): u16 {
  "use inline";
  switch (ucaseKind) {
    case UcaseKind.Lower: {
      return UCASE_EXC_CONDITIONAL_SPECIAL | 1;
    }
    case UcaseKind.Fold: {
      return UCASE_EXC_CONDITIONAL_FOLD | UCASE_EXC_NO_SIMPLE_CASE_FOLDING | 2 | 1;
    }
    case UcaseKind.Upper: {
      return UCASE_EXC_CONDITIONAL_SPECIAL | 4;
    }
    default: {
      return UCASE_EXC_CONDITIONAL_SPECIAL | 8 | 4;
    }
  }
}

export function exceptionOf(props: u16): Exception {
  "use inline";
  const index = props >> UCASE_EXC_SHIFT;
  const to = Math.trunc(EXCEPTIONS.length / 2);
  let x: u16;
  if (index < to) {
    const bytes = cut(EXCEPTIONS, index * 2, index * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return new Exception(x, index + 1);
}

export function exceptionSlotIndex(exception: Exception, flag: u16): usize {
  "use inline";
  const x2 = exception.slots;
  const at = exception.word & ((flag - 1) & 0xffff) & 127;
  let x: u8;
  if (at < 128) {
    const value = FLAGS_OFFSET_AT_HAND[at];
    x = value;
  } else {
    x = 0;
  }
  return x2 + x;
}

export function exceptionApplyDelta(exception: Exception, c: u32): u32 | null {
  let x: u32 | null;
  if ((exception.word & ((1 << UCASE_EXC_DELTA) & 0xffff)) !== 0) {
    const to = Math.trunc(EXCEPTIONS.length / 2);
    const at = exceptionSlotIndex(exception, (1 << UCASE_EXC_DELTA) & 0xffff);
    let x2: u16;
    if (at < to) {
      const bytes = cut(EXCEPTIONS, at * 2, at * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    x = x2;
  } else {
    x = null;
  }
  if (x === null) return null;
  const delta = x;
  return (exception.word & UCASE_EXC_DELTA_IS_NEGATIVE) !== 0 ? (c - delta) >>> 0 : (c + delta) >>> 0;
}

/** `flags` is the result of `Kind::flags`. */
export function exceptionSimpleMapping(exception: Exception, c: u32, usesDelta: boolean, flags: u16): u32 {
  "use inline";
  const flags2 = exception.word & flags;
  if ((flags2 & UCASE_EXC_NO_SIMPLE_CASE_FOLDING) !== 0) return c;
  if (usesDelta) {
    const mapped: u32 | null = exceptionApplyDelta(exception, c);
    if (mapped !== null) return mapped;
  }
  const slot: u32 | null = checkedIlog2U16(flags2 & 15);
  if (slot === null) return c;
  const to = Math.trunc(EXCEPTIONS.length / 2);
  const at = exceptionSlotIndex(exception, (1 << slot) & 0xffff);
  let x: u16;
  if (at < to) {
    const bytes = cut(EXCEPTIONS, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

/** Returns `None` if the full mapping is the simple mapping. */
export function exceptionFullMapping(exception: Exception, kind: UcaseKind): Bytes | null {
  "use inline";
  let x: u32 | null;
  if ((exception.word & ((1 << UCASE_EXC_FULL_MAPPINGS) & 0xffff)) !== 0) {
    const to = Math.trunc(EXCEPTIONS.length / 2);
    const at = exceptionSlotIndex(exception, (1 << UCASE_EXC_FULL_MAPPINGS) & 0xffff);
    let x2: u16;
    if (at < to) {
      const bytes = cut(EXCEPTIONS, at * 2, at * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    x = x2;
  } else {
    x = null;
  }
  if (x === null) return null;
  const lengths = x;
  const nibble = (word: u32): usize => (word >>> (4 * kind)) & 15;
  const x2 = nibble(lengths);
  if (x2 === 0) return null;
  const start = exceptionSlotIndex(exception, 1 << UCASE_EXC_FULL_MAPPINGS) + 1 + nibble(Math.imul(lengths, 69904) >>> 0);
  return bytesViewSlice_U162RangeUsize(EXCEPTIONS, [start, start + x2]);
}

/** `locale` is the base name of a `Locale`, whose language is lowercase and has two letters where it can. */
export function caseLocaleOf(locale: Bytes): CaseLocale {
  if (!(locale.length === 2 || (locale.length >= 3 && locale[2] === ch("_")))) return CaseLocale.Root;
  const a = locale[0];
  const b = locale[1];
  if ((a === 116 && b === 114) || (a === 97 && b === 122)) return CaseLocale.Turkish;
  if (a === 108 && b === 116) return CaseLocale.Lithuanian;
  if (a === 101 && b === 108) return CaseLocale.Greek;
  if (a === 110 && b === 108) return CaseLocale.Dutch;
  if (a === 104 && b === 121) return CaseLocale.Armenian;
  return CaseLocale.Root;
}

export function CONTEXT_NONE(): Pinned<Context> {
  return pinned(new Context([], 0, 0));
}

/** Requires that the kind is lower or upper. */
export function ucaseMappingToFast(ucaseMapping: UcaseMapping): FastMapping {
  "use inline";
  const x = ucaseMapping.kind;
  const x2 = ucaseMapping.locale;
  const latin: Lasting<i8[]> =
    x === UcaseKind.Upper && x2 === CaseLocale.Turkish
      ? TO_UPPER_TR
      : x === UcaseKind.Upper
        ? TO_UPPER_NORMAL
        : x2 === CaseLocale.Turkish || x2 === CaseLocale.Lithuanian
          ? TO_LOWER_TR_LT
          : TO_LOWER_NORMAL;
  const x4 = ucaseMapping.kind as UcaseKind;
  return new FastMapping(
    ucaseMapping,
    latin,
    (x4 === UcaseKind.Lower || x4 === UcaseKind.Fold ? UCASE_UPPER : UCASE_LOWER) | UCASE_EXCEPTION,
    ucaseKindFlags(ucaseMapping.kind) | (1 << UCASE_EXC_FULL_MAPPINGS),
  );
}

/** The mapping without context. */
export function ucaseMappingOf(ucaseMapping: UcaseMapping, c: u32): Mapped {
  "use inline";
  const to = Math.trunc(UCASE_TRIE.index.length / 2);
  const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
  let x: u16;
  if (at < to) {
    const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  if ((x & UCASE_EXCEPTION) !== 0) return ucaseMappingOfException(ucaseMapping, c, x);
  const x4 = ucaseMapping.kind;
  const mapped =
    ((x ^ (x4 === UcaseKind.Lower || x4 === UcaseKind.Fold ? UCASE_UPPER : UCASE_LOWER)) & 2) === 0
      ? (c + (((x << 16) >> 16) >> UCASE_DELTA_SHIFT)) >>> 0
      : c;
  return mapped === c ? { kind: MappedKind.Unchanged } : { kind: MappedKind.CodePoint, value: mapped };
}

export function ucaseMappingOfException(ucaseMapping: UcaseMapping, c: u32, props: u16): Mapped {
  "use noinline";
  const exception = exceptionOf(props);
  const flags = ucaseKindFlags(ucaseMapping.kind);
  if ((exception.word & (flags & CONDITIONAL)) !== 0) {
    const mapped: Mapped | null = ucaseMappingSpecial(ucaseMapping, c, CONTEXT_NONE_KEPT);
    if (mapped !== null) {
      return mapped;
    }
  } else {
    const string_: Bytes | null = exceptionFullMapping(exception, ucaseMapping.kind);
    if (string_ !== null) {
      return { kind: MappedKind.String, value: string_ };
    }
  }
  const x2 = ucaseMapping.kind;
  const mapped = exceptionSimpleMapping(
    exception,
    c,
    ((props ^ (x2 === UcaseKind.Lower || x2 === UcaseKind.Fold ? UCASE_UPPER : UCASE_LOWER)) & 2) === 0,
    flags,
  );
  return mapped === c ? { kind: MappedKind.Unchanged } : { kind: MappedKind.CodePoint, value: mapped };
}

/** Returns the hardcoded mapping, or `None` if the simple mapping applies. */
export function ucaseMappingSpecial(ucaseMapping: UcaseMapping, c: u32, context: Pinned<Context>): Mapped | null {
  "use noinline";
  const x = ucaseMapping.kind;
  switch (x) {
    case UcaseKind.Lower: {
      return ucaseMappingSpecialLower(ucaseMapping, c, context);
    }
    case UcaseKind.Fold: {
      return c === 304 ? { kind: MappedKind.String, value: I_DOT } : null;
    }
    default: {
      return ucaseMappingSpecialUpperOrTitle(ucaseMapping, c, context);
    }
  }
}

export function ucaseMappingSpecialLower(ucaseMapping: UcaseMapping, c: u32, context: Pinned<Context>): Mapped | null {
  if (c === 931) {
    let i: usize = context.limit;
    const next = (): u32 | null => {
      let x: u32 | null;
      if (i < context.text.length) {
        const at = i;
        let c2: u32 = at < context.text.length ? context.text[at] : 0;
        i++;
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          const at6 = i;
          if (at6 < context.text.length) {
            const c22 = context.text[at6];
            if ((c22 & 0xfffffc00) >>> 0 === 56320) {
              i++;
              c2 = getSupplementary(c2, c22);
            }
          }
        }
        x = c2;
      } else {
        x = null;
      }
      const x2: u32 | null = x;
      return x2;
    };
    const all: Pinned<Vec<u32>> = pinned(new Vec<u32>());
    for (;;) {
      const item = next();
      if (item === null) break;
      all.push(item);
    }
    let text: Lasting<u32[]> = all.all();
    let found: u16 | null = null;
    for (;;) {
      const left: Lasting<u32[]> = text;
      if (!(left.length > 0)) break;
      text = subarray(left, 1);
      const item = left[0];
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, item);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      if (!((x2 & UCASE_CASE_IGNORABLE) !== 0)) {
        found = x2;
        break;
      }
    }
    const result: u16 | null = found;
    let holds: boolean = !(result !== null && (result & UCASE_TYPE_MASK) !== 0);
    if (holds) {
      let i2: usize = context.start;
      const next2 = (): u32 | null => {
        let x: u32 | null;
        if (i2 > 0) {
          i2 = Math.max(i2 - 1, 0);
          const at = i2;
          let c2: u32 = at < context.text.length ? context.text[at] : 0;
          if ((c2 & 0xfffffc00) >>> 0 === 56320) {
            const at6 = wrappingSub(i2, 1);
            if (at6 < context.text.length) {
              const c22 = context.text[at6];
              if ((c22 & 0xfffffc00) >>> 0 === 55296) {
                i2--;
                c2 = getSupplementary(c22, c2);
              }
            }
          }
          x = c2;
        } else {
          x = null;
        }
        const x2: u32 | null = x;
        return x2;
      };
      const all2: Pinned<Vec<u32>> = pinned(new Vec<u32>());
      for (;;) {
        const item = next2();
        if (item === null) break;
        all2.push(item);
      }
      let text2: Lasting<u32[]> = all2.all();
      let found2: u16 | null = null;
      for (;;) {
        const left: Lasting<u32[]> = text2;
        if (!(left.length > 0)) break;
        text2 = subarray(left, 1);
        const item = left[0];
        const to = Math.trunc(UCASE_TRIE.index.length / 2);
        const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, item);
        let x: u16;
        if (at < to) {
          const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
          x = load16(bytes, 0);
        } else {
          x = 0;
        }
        const x2: u16 = x;
        if (!((x2 & UCASE_CASE_IGNORABLE) !== 0)) {
          found2 = x2;
          break;
        }
      }
      const result2: u16 | null = found2;
      holds = result2 !== null && (result2 & UCASE_TYPE_MASK) !== 0;
    }
    const isFinal = holds;
    return isFinal ? { kind: MappedKind.CodePoint, value: 962 } : null;
  }
  const moreAbove = (): boolean => {
    let i: usize = context.limit;
    const next = (): u32 | null => {
      let x: u32 | null;
      if (i < context.text.length) {
        const at = i;
        let c2: u32 = at < context.text.length ? context.text[at] : 0;
        i++;
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          const at6 = i;
          if (at6 < context.text.length) {
            const c22 = context.text[at6];
            if ((c22 & 0xfffffc00) >>> 0 === 56320) {
              i++;
              c2 = getSupplementary(c2, c22);
            }
          }
        }
        x = c2;
      } else {
        x = null;
      }
      const x2: u32 | null = x;
      return x2;
    };
    let found: [u32, DotType] | null = null;
    for (;;) {
      const item = next();
      if (item === null) break;
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, item);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      const item2 = propsDotType(x2);
      if (item2 !== DotType.OtherAccent) {
        found = [item, item2];
        break;
      }
    }
    const result: [u32, DotType] | null = found;
    if (result !== null && result[1] === DotType.Above) return true;
    return false;
  };
  const afterI = (): boolean => {
    let i: usize = context.start;
    const next = (): u32 | null => {
      let x: u32 | null;
      if (i > 0) {
        i = Math.max(i - 1, 0);
        const at = i;
        let c2: u32 = at < context.text.length ? context.text[at] : 0;
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          const at6 = wrappingSub(i, 1);
          if (at6 < context.text.length) {
            const c22 = context.text[at6];
            if ((c22 & 0xfffffc00) >>> 0 === 55296) {
              i--;
              c2 = getSupplementary(c22, c2);
            }
          }
        }
        x = c2;
      } else {
        x = null;
      }
      const x2: u32 | null = x;
      return x2;
    };
    let found: [u32, DotType] | null = null;
    for (;;) {
      const item = next();
      if (item === null) break;
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, item);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      const item2 = propsDotType(x2);
      if (!((item2 as DotType) === DotType.OtherAccent)) {
        found = [item, item2];
        break;
      }
    }
    const result: [u32, DotType] | null = found;
    if (result !== null && result[0] === 73) return true;
    return false;
  };
  const beforeDot = (): boolean => {
    let i: usize = context.limit;
    const next = (): u32 | null => {
      let x: u32 | null;
      if (i < context.text.length) {
        const at = i;
        let c2: u32 = at < context.text.length ? context.text[at] : 0;
        i++;
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          const at6 = i;
          if (at6 < context.text.length) {
            const c22 = context.text[at6];
            if ((c22 & 0xfffffc00) >>> 0 === 56320) {
              i++;
              c2 = getSupplementary(c2, c22);
            }
          }
        }
        x = c2;
      } else {
        x = null;
      }
      const x2: u32 | null = x;
      return x2;
    };
    let found: [u32, DotType] | null = null;
    for (;;) {
      const item = next();
      if (item === null) break;
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, item);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      const item2 = propsDotType(x2);
      if (!((item2 as DotType) === DotType.OtherAccent)) {
        found = [item, item2];
        break;
      }
    }
    const result: [u32, DotType] | null = found;
    if (result !== null && result[0] === 775) return true;
    return false;
  };
  const x2 = ucaseMapping.locale;
  let x: Mapped;
  matched: {
    switch (c) {
      case 73: {
        if (x2 === CaseLocale.Lithuanian && moreAbove()) {
          x = { kind: MappedKind.String, value: I_DOT };
          break matched;
        }
        if (x2 === CaseLocale.Turkish && !beforeDot()) {
          x = { kind: MappedKind.CodePoint, value: 305 };
          break matched;
        }
        break;
      }
      case 74: {
        if (x2 === CaseLocale.Lithuanian && moreAbove()) {
          x = { kind: MappedKind.String, value: J_DOT };
          break matched;
        }
        break;
      }
      case 302: {
        if (x2 === CaseLocale.Lithuanian && moreAbove()) {
          x = { kind: MappedKind.String, value: I_OGONEK_DOT };
          break matched;
        }
        break;
      }
      case 204: {
        if (x2 === CaseLocale.Lithuanian) {
          x = { kind: MappedKind.String, value: I_DOT_GRAVE };
          break matched;
        }
        break;
      }
      case 205: {
        if (x2 === CaseLocale.Lithuanian) {
          x = { kind: MappedKind.String, value: I_DOT_ACUTE };
          break matched;
        }
        break;
      }
      case 296: {
        if (x2 === CaseLocale.Lithuanian) {
          x = { kind: MappedKind.String, value: I_DOT_TILDE };
          break matched;
        }
        break;
      }
      case 304: {
        if (x2 === CaseLocale.Turkish) {
          x = { kind: MappedKind.CodePoint, value: 105 };
          break matched;
        }
        x = { kind: MappedKind.String, value: I_DOT };
        break matched;
      }
      case 775: {
        if (x2 === CaseLocale.Turkish && afterI()) {
          x = { kind: MappedKind.String, value: BYTES_VIEW_EMPTY_U162 };
          break matched;
        }
        break;
      }
    }
    return null;
  }
  const x3: Mapped = x;
  return x3;
}
