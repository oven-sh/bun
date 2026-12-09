// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { checkedRemI32 } from "../rust/rare.ts";
import { Grouper, Grouping } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_NUMBERELEMENTS_2F_MINIMUMGROUPING } from "./literals-2.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";

export function minGroupingForLocale(locale: LocidStorage): i16 {
  let result: Bytes | ThrownUErrorCode;
  try {
    const x2: Bytes = localeGetName(locale);
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    const x = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
    result = uResourceBundleGetStringByKeyWithFallback(x, BYTES_NUMBERELEMENTS_2F_MINIMUMGROUPING);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Bytes | ThrownUErrorCode;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    const to = Math.trunc(result.length / 2);
    let x: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = result.subarray(0, to2 * 2);
      x = units;
    } else {
      x = listed([]);
    }
    result2 = x;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (!(result2 instanceof ThrownUErrorCode)) {
    const digits: Bytes = result2 as Bytes;
    if (Math.trunc(digits.length / 2) === 1) {
      const to = Math.trunc(digits.length / 2);
      let x: u16;
      if (0 < to) {
        const bytes = cut(digits, 0, 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return ((((x << 16) >> 16) - 48) << 16) >> 16;
    }
  }
  return 1;
}

/** Takes `ParsedPatternInfo::groupings` of the pattern of `locale`. Returns `None` if no number has separators. */
export function grouperResolve(grouper: Grouper, inPattern: [i16, i16, i16], locale: LocidStorage): Grouping | null {
  let primary: i16 = grouper.grouping1;
  let secondary: i16 = grouper.grouping2;
  if (primary === -2 || secondary === -4) {
    const first = inPattern[0];
    const second = inPattern[1];
    const third = inPattern[2];
    primary = second === -1 && primary === -4 ? 3 : second === -1 ? -1 : first;
    secondary = third === -1 ? primary : second;
  }
  if (primary === -1 || primary === 0) return null;
  let minGrouping: i16;
  if ((grouper.minGrouping as i16) === -2) {
    minGrouping = minGroupingForLocale(locale);
  } else if ((grouper.minGrouping as i16) === -3) {
    minGrouping = Math.max(minGroupingForLocale(locale), 2);
  } else {
    const minGrouping2 = grouper.minGrouping as i16;
    minGrouping = minGrouping2;
  }
  return new Grouping(primary, secondary, minGrouping);
}

/** Returns whether a separator follows the digit at 10^`position` in a number with `integer_count` integer digits. */
export function groupingGroupAtPosition(grouping: Grouping, position: i32, integerCount: i32): boolean {
  "use inline";
  return (
    position >= grouping.primary &&
    checkedRemI32((position - grouping.primary) | 0, grouping.secondary) === 0 &&
    ((integerCount - grouping.primary) | 0) >= grouping.minGrouping
  );
}
