// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { isSameList } from "../rust/vec.ts";
import { COLON } from "./constants.ts";
import { TIMEZONE_MINUS, TIMEZONE_PLUS } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { ThrownUErrorCode, ZoneIdKind } from "./records-11.ts";
import type { ZoneId } from "./records-11.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { getCanonicalCldrId } from "./icu-i18n-zonemeta.ts";
import { customId, timezoneParseNumber } from "./icu-i18n-timezone.ts";

/** Parses "GMT[+-]H[H][[:]mm[[:]ss]]". Returns whether the sign is '-', and the offset in seconds. */
export function parseCustomId(id: Lasting<u16[]>): [boolean, i32] | null {
  if (!(id.length >= 4 && (id[3] === TIMEZONE_PLUS || id[3] === TIMEZONE_MINUS))) return null;
  const g = id[0];
  const m = id[1];
  const t = id[2];
  const sign = id[3];
  if (!((g | 32) === "gmt".charCodeAt(0) && (m | 32) === "gmt".charCodeAt(1) && (t | 32) === "gmt".charCodeAt(2))) return null;
  let pos: usize = 4;
  const lent = new Ref<usize>(pos);
  const result = timezoneParseNumber(id, lent);
  pos = lent.value;
  if (result === null) return null;
  const isAtEnd = pos === id.length;
  const length = pos - 4;
  const field = (): [i32, boolean] | null => {
    const start = pos + 1;
    const at = pos;
    if (!(at < id.length && id[at] === COLON)) return null;
    pos = start;
    const lent2 = new Ref<usize>(pos);
    const result2 = timezoneParseNumber(id, lent2);
    pos = lent2.value;
    if (result2 === null) return null;
    return pos - start === 2 ? [result2, pos === id.length] : null;
  };
  let hour: i32;
  let min: i32;
  let sec: i32;
  matched: {
    switch (length) {
      case 1:
      case 2: {
        if (isAtEnd) {
          hour = result;
          min = 0;
          sec = 0;
          break matched;
        }
        if (!isAtEnd) {
          const x: [i32, boolean] | null = field();
          if (x === null) return null;
          if (x[1]) {
            const min2 = x[0];
            hour = result;
            min = min2;
            sec = 0;
          } else {
            const min2 = x[0];
            const x2: [i32, boolean] | null = field();
            if (!(x2 !== null && x2[1])) return null;
            hour = result;
            min = min2;
            sec = x2[0];
          }
          break matched;
        }
        break;
      }
      case 3:
      case 4: {
        if (isAtEnd) {
          hour = 0 + Math.trunc(result / 100);
          min = 0 + (result % 100);
          sec = 0;
          break matched;
        }
        break;
      }
      case 5:
      case 6: {
        if (isAtEnd) {
          hour = 0 + Math.trunc(result / 10000);
          min = 0 + ((0 + Math.trunc(result / 100)) % 100);
          sec = 0 + (result % 100);
          break matched;
        }
        break;
      }
    }
    return null;
  }
  return hour <= 23 && min <= 59 && sec <= 59
    ? [sign === TIMEZONE_MINUS, ((Math.imul(((Math.imul(hour, 60) | 0) + min) | 0, 60) | 0) + sec) | 0]
    : null;
}

/** Returns the canonical system ID or the normalized custom ID. */
export function timeZoneGetCanonicalId(id: Lasting<u16[]>): ZoneId {
  if (isSameList<u16>(id, UNKNOWN_ZONE_ID, (x, y) => x === y)) {
    return { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID };
  }
  let result: Lasting<u16[]> | ThrownUErrorCode;
  try {
    result = getCanonicalCldrId(id);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const canonical: Lasting<u16[]> = result as Lasting<u16[]>;
    return { kind: ZoneIdKind.Static, value: canonical };
  }
  const x: [boolean, i32] | null = parseCustomId(id);
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const isNegative = x[0];
  const seconds = x[1];
  return customId(isNegative, seconds);
}
