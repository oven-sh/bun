"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { isSameInAnyCase } from "../../../../rust/highway.ts";
import { divEuclidI64, i64OfFloat } from "../../../../rust/integers.ts";
import { swapped64 } from "../../../../rust/rare.ts";
import { ch, floatOf, i64, letters, load64, rawEquals, wrapI64 } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { jsGlobalObjectGregorianDateTimeToMsUtc } from "../../../jsc/jsglobal-object.ts";
import { jsValueGetUnixTimestamp } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { type DateTimeText, parsePostgresTimestamptz } from "../../shared/datetime-text.ts";
import { TAG_time, TAG_timetz, type Tag, tagIsJson } from "../../../sql/postgres/types/tag.ts";

const POSTGRES_EPOCH_DATE: i64 = 0xdc6acfac00n;
const US_PER_MS: i64 = 1000n;

export function fromBinary(bytes: Bytes): number {
  "use inline";
  const microseconds = wrapI64(swapped64(load64(bytes.subarray(0, 8), 0)));
  // Postgres src/include/datatype/timestamp.h: DT_NOEND / DT_NOBEGIN are the
  // i64 endpoints. Return ±Infinity so the JS side can surface the value as a
  // Number (see SQLClient.cpp toJS Date case); without this the arithmetic
  // below yields ~9.224e15 ms, past JS Date's ±8.64e15 range, and timeClip
  // collapses both signs to NaN.
  if (microseconds === 0x7fffffffffffffffn) return floatOf(0x7ff0000000000000n);
  if (microseconds === -0x8000000000000000n) return floatOf(0xfff0000000000000n);
  return Number(wrapI64(divEuclidI64(microseconds, US_PER_MS) + POSTGRES_EPOCH_DATE));
}

/**
 * `'infinity'` / `'-infinity'` as Postgres emits them for date / timestamp /
 * timestamptz in text format. Returns `Some(±f64::INFINITY)` for those two
 * spellings (case-insensitive), `null` otherwise.
 */
export function parseInfinity(bytes: Bytes): number | null {
  "use inline";
  if (isSameInAnyCase(bytes, letters("infinity"), true)) return floatOf(0x7ff0000000000000n);
  if (isSameInAnyCase(bytes, letters("-infinity"), true)) return floatOf(0xfff0000000000000n);
  return null;
}

/** Text without a `±HH[:MM[:SS]]` offset is UTC, as the binary format is. */
export function timestamptzTextToMsUtc(bytes: Bytes): number | null {
  const postgresTimestamptz = parsePostgresTimestamptz(bytes);
  if (postgresTimestamptz === null) return null;
  const [parsed, offsetSeconds] = postgresTimestamptz;
  const wallClockAsUtc = componentsToMsUtc(parsed);
  if (wallClockAsUtc === null) return null;
  return wallClockAsUtc - (offsetSeconds as number) * 1000;
}

function componentsToMsUtc(parsed: DateTimeText): number | null {
  const result: number | null = orNull(
    () =>
      jsGlobalObjectGregorianDateTimeToMsUtc(
        parsed.year,
        parsed.month,
        parsed.day,
        parsed.hour,
        parsed.minute,
        parsed.second,
        0 + Math.trunc(parsed.microsecond / 1000),
      ),
    ThrownJsError,
  );
  return result;
}

export function toBinary(date: JSValue): i64 | null {
  "use inline";
  const unixMs = jsValueGetUnixTimestamp(date);
  if (!rawEquals(unixMs, unixMs)) return null;
  return wrapI64(wrapI64(i64OfFloat(unixMs) - POSTGRES_EPOCH_DATE) * US_PER_MS);
}

export function writeText(out: Pinned<Buf>, date: JSValue, tag: Tag): void {
  const buf = zeros(64);
  const isoString = date.toIsoString(buf);
  if (isoString === null) {
    out.addText("Invalid Date");
    return;
  }
  const len = isoString.length;
  const iso = buf.subarray(0, len);
  if (tagIsJson(tag)) {
    out.push(ch('"'));
    out.add(iso);
    out.push(ch('"'));
    return;
  }
  // Their input functions reject the `T`.
  if (tag === TAG_time || tag === TAG_timetz) {
    const t = indexOfCharUsize(iso, ch("T"));
    if (t !== null) iso[t] = ch(" ");
  }
  out.add(iso);
}
