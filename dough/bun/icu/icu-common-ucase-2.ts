// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { CONDITIONAL, EXC } from "./constants.ts";
import { UCASE_DELTA_SHIFT, UCASE_EXCEPTION, UCASE_EXC_FULL_MAPPINGS } from "./constants-2.ts";
import { CaseLocale, Context } from "./records-2.ts";
import { DotType, FastMapping } from "./records-3.ts";
import { MappedKind } from "./records-6.ts";
import type { Mapped } from "./records-6.ts";
import { UcaseKind, UcaseMapping } from "./records-10.ts";
import { UCASE_TRIE } from "./tables-3.ts";
import { BYTES_VIEW_EMPTY_U162, ECH_VEW_TITLE, ECH_YIWN_TITLE, ECH_YIWN_UPPER } from "./tables-6.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import {
  exceptionFullMapping,
  exceptionOf,
  exceptionSimpleMapping,
  propsDotType,
  ucaseMappingOf,
  ucaseMappingSpecial,
} from "./icu-common-ucase.ts";

export function ucaseMappingSpecialUpperOrTitle(ucaseMapping: UcaseMapping, c: u32, context: Pinned<Context>): Mapped | null {
  const afterSoftDotted = (): boolean => {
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
      if (item2 !== DotType.OtherAccent) {
        found = [item, item2];
        break;
      }
    }
    const result: [u32, DotType] | null = found;
    if (result !== null && result[1] === DotType.SoftDotted) return true;
    return false;
  };
  const x2 = ucaseMapping.locale;
  let x: Mapped;
  if (c === 105 && x2 === CaseLocale.Turkish) {
    x = { kind: MappedKind.CodePoint, value: 304 };
  } else if (c === 775 && x2 === CaseLocale.Lithuanian && afterSoftDotted()) {
    x = { kind: MappedKind.String, value: BYTES_VIEW_EMPTY_U162 };
  } else if (c === 1415 && ucaseMapping.kind === UcaseKind.Upper) {
    x = { kind: MappedKind.String, value: ECH_YIWN_UPPER };
  } else if (c === 1415) {
    x = { kind: MappedKind.String, value: ECH_YIWN_TITLE };
  } else {
    return null;
  }
  const x3: Mapped = x;
  return x3;
}

/** Returns `None` if the mapping may be a string or depend on the context. */
export function fastMappingSimple(fastMapping: FastMapping, c: u32, props: u16): u32 | null {
  "use inline";
  if (!((props & fastMapping.mayChange) !== 0)) return c;
  if (!((props & UCASE_EXCEPTION) !== 0)) return (c + (((props << 16) >> 16) >> UCASE_DELTA_SHIFT)) >>> 0;
  const exception = exceptionOf(props);
  return !((exception.word & (fastMapping.flags & (CONDITIONAL | (1 << UCASE_EXC_FULL_MAPPINGS)))) !== 0)
    ? exceptionSimpleMapping(exception, c, ((props ^ fastMapping.mayChange) & 2) === 0, fastMapping.flags)
    : null;
}

/** Without `always`, returns `None` if `latin` or `simple` can map `c`. Calling `of_exception` here is 5% slower. */
export function fastMappingFull(fastMapping: FastMapping, c: u32, context: Pinned<Context>, always: boolean): Mapped | null {
  "use inline";
  if (!always && c < 384 && fastMapping.latin[c] !== EXC) return null;
  const to = Math.trunc(UCASE_TRIE.index.length / 2);
  const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
  let x: u16;
  if (at < to) {
    const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  if (!((x & UCASE_EXCEPTION) !== 0)) {
    let x2: Mapped | null;
    if (always) {
      const mapped = (x & fastMapping.mayChange) !== 0 ? (c + (((x << 16) >> 16) >> UCASE_DELTA_SHIFT)) >>> 0 : c;
      x2 = mapped === c ? { kind: MappedKind.Unchanged } : { kind: MappedKind.CodePoint, value: mapped };
    } else {
      x2 = null;
    }
    return x2;
  }
  const exception = exceptionOf(x);
  if ((exception.word & (fastMapping.flags & CONDITIONAL)) !== 0) {
    const mapped: Mapped | null = ucaseMappingSpecial(fastMapping.mapping, c, context);
    if (mapped !== null) {
      return mapped;
    }
  } else {
    const string_: Bytes | null = exceptionFullMapping(exception, fastMapping.mapping.kind);
    if (string_ !== null) {
      return { kind: MappedKind.String, value: string_ };
    }
    if (!always && !((exception.word & (1 << UCASE_EXC_FULL_MAPPINGS)) !== 0)) return null;
  }
  const mapped = exceptionSimpleMapping(exception, c, ((x ^ fastMapping.mayChange) & 2) === 0, fastMapping.flags);
  return mapped === c ? { kind: MappedKind.Unchanged } : { kind: MappedKind.CodePoint, value: mapped };
}

export function toFullTitleInContext(c: u32, context: Pinned<Context>, locale: CaseLocale): Mapped {
  if (c === 1415 && locale === CaseLocale.Armenian) {
    return { kind: MappedKind.String, value: ECH_VEW_TITLE };
  }
  if (c === 775) {
    const x: Mapped | null = ucaseMappingSpecial(new UcaseMapping(UcaseKind.Title, locale), c, context);
    return x !== null ? x : { kind: MappedKind.Unchanged };
  }
  return ucaseMappingOf(new UcaseMapping(UcaseKind.Title, locale), c);
}
