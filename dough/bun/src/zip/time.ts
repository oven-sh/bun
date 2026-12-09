"use on demand";
import { Buf, bytesOf16, bytesOf32, bytesOf64, listed } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import {
  absDiff,
  castSignedU32,
  castSignedU64,
  checkedMulU64,
  divEuclidI64,
  maxI64,
  minI64,
  saturatingAddI64,
} from "../../rust/integers.ts";
import { flattened } from "../../rust/rare.ts";
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { EXTENDED_TIMESTAMP, INFO_ZIP_UNIX, NTFS, PKWARE_UNIX, extraFields, write } from "./extra.ts";
import { u32Take, u64Take, u8Take } from "./format.ts";

const MODIFIED_TABLE: Lasting<u16[]> = [INFO_ZIP_UNIX, PKWARE_UNIX];

/** 4.4.6: in the time zone of the writer, which nothing records, to two seconds. */
export class DosTime implements Value {
  constructor(
    readonly time: u16,
    readonly date: u16,
  ) {}

  /** From what a clock on the wall shows, in seconds since it showed 1970. Clamped to the years 1980 to 2107. */
  static fromLocalSeconds(seconds: i64): DosTime {
    const seconds2 = minI64(maxI64(seconds, FIRST_SECOND), LAST_SECOND);
    const days: i64 = seconds2 / DAY;
    const second: i64 = seconds2 % DAY;
    // https://howardhinnant.github.io/date_algorithms.html#civil_from_days
    const days2 = wrapI64(days + 0xafa6cn);
    const era: i64 = days2 / 0x23ab1n;
    const dayOfEra: i64 = days2 % 0x23ab1n;
    const yearOfEra: i64 = wrapI64(wrapI64(wrapI64(dayOfEra - dayOfEra / 1460n) + dayOfEra / 36524n) - dayOfEra / 0x23ab0n) / 365n;
    const dayOfYear = wrapI64(dayOfEra - wrapI64(wrapI64(wrapI64(365n * yearOfEra) + yearOfEra / 4n) - yearOfEra / 100n));
    const monthsSinceMarch: i64 = wrapI64(wrapI64(5n * dayOfYear) + 2n) / 153n;
    const day = wrapI64(wrapI64(dayOfYear - wrapI64(wrapI64(153n * monthsSinceMarch) + 2n) / 5n) + 1n);
    const month = wrapI64((wrapI64(monthsSinceMarch + 2n) % 12n) + 1n);
    const year = wrapI64(wrapI64(yearOfEra + wrapI64(era * 400n)) + i64(bitOf(month <= 2n)));
    return new DosTime(
      int((wrapI64((second / 3600n) << 11n) | wrapI64(((second / 60n) % 60n) << 5n) | ((second % 60n) / 2n)) & 0xffffn),
      int((wrapI64(wrapI64(year - i64(FIRST_YEAR)) << 9n) | wrapI64(month << 5n) | day) & 0xffffn),
    );
  }

  /** The other way around. What is too much for its field carries over, as with `Date`. */
  localSeconds(): i64 {
    const all = this.fields();
    const year = i64(all[0]);
    const month = i64(all[1]);
    const day = i64(all[2]);
    const hour = i64(all[3]);
    const minute = i64(all[4]);
    const second = i64(all[5]);
    // https://howardhinnant.github.io/date_algorithms.html#days_from_civil
    const months = wrapI64(wrapI64(wrapI64(year * 12n) + month) - 3n);
    const year2: i64 = months / 12n;
    const monthsSinceMarch: i64 = months % 12n;
    const leapDays = wrapI64(wrapI64(year2 / 4n - year2 / 100n) + year2 / 400n);
    const days = wrapI64(
      wrapI64(
        wrapI64(wrapI64(wrapI64(wrapI64(year2 * 365n) + leapDays) + wrapI64(wrapI64(153n * monthsSinceMarch) + 2n) / 5n) + day) - 1n,
      ) - 0xafa6cn,
    );
    return wrapI64(wrapI64(wrapI64(wrapI64(days * DAY) + wrapI64(hour * 3600n)) + wrapI64(minute * 60n)) + second);
  }

  year(): u16 {
    return FIRST_YEAR + (this.date >> 9);
  }

  /** Year, month, day, hour, minute and second. A month or day of 0 counts as 1. Nothing else is checked. */
  fields(): Lasting<u16[]> {
    return [
      this.year(),
      Math.max((this.date >> 5) & 15, 1),
      Math.max(this.date & 31, 1),
      this.time >> 11,
      (this.time >> 5) & 63,
      (this.time & 31) * 2,
    ];
  }
}

const FIRST_YEAR: u16 = 1980;

const DAY: i64 = 86400n; // 24n * 60n * 60n

/** 1980-01-01 00:00:00 and 2107-12-31 23:59:58 */
const FIRST_SECOND: i64 = 0x12cea600n; // 3652n * TIME_DAY

const LAST_SECOND: i64 = 0x10391447en; // 50403n * TIME_DAY - 2n

export const enum ModifiedKind {
  /** Milliseconds since 1970. */
  Utc,
  Local,
}
export type Modified =
  { readonly kind: ModifiedKind.Utc; readonly value: i64 } | { readonly kind: ModifiedKind.Local; readonly value: DosTime };

/** NTFS counts 100 nanoseconds since 1601. */
const TICKS_PER_MILLISECOND: u64 = 10000n;

const MILLISECONDS_BEFORE_1970: i64 = 0xa9730b66800n;
const NTFS_TIMES: u16 = 1;
const HAS_MODIFICATION_TIME: u8 = 1;

/** 4.5.5 */
function fromNtfs(body: Bytes): i64 | null {
  const ref = new Ref<Bytes>(body);
  const result = u32Take(ref);
  body = ref.value;
  if (result === null) return null;
  const iterator = extraFields(body);
  let bytes: [u16, Bytes] | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next[0] === NTFS_TIMES) {
      bytes = next;
      break;
    }
  }
  if (bytes === null) return null;
  let times = bytes[1];
  // Java has the highest bit for a time that it does not know.
  const ref2 = new Ref<Bytes>(times);
  const ticks = u64Take(ref2);
  times = ref2.value;
  if (!(ticks !== null && castSignedU64(ticks) > 0n)) return null;
  return wrapI64(ticks / TICKS_PER_MILLISECOND) - MILLISECONDS_BEFORE_1970;
}

function fromExtendedTimestamp(body: Bytes): u32 | null {
  const ref = new Ref<Bytes>(body);
  const flags = u8Take(ref);
  body = ref.value;
  if (flags === null) return null;
  const ref2 = new Ref<Bytes>(body);
  const result = u32Take(ref2);
  body = ref2.value;
  return result !== null && (flags & HAS_MODIFICATION_TIME) !== 0 ? result : null;
}

function fromUnix(body: Bytes): u32 | null {
  const ref = new Ref<Bytes>(body);
  const result = u32Take(ref);
  body = ref.value;
  if (result === null) return null;
  const ref2 = new Ref<Bytes>(body);
  const result2 = u32Take(ref2);
  body = ref2.value;
  return result2;
}

/** From the most precise field there is, in the first of `extras` that has it. */
export function modified(dos: DosTime, extras: [Bytes, Bytes]): Modified {
  const milliseconds = modifiedFirst(extras, [NTFS], fromNtfs);
  if (milliseconds !== null) return { kind: ModifiedKind.Utc, value: milliseconds };
  const seconds: u32 | null =
    modifiedFirst(extras, [EXTENDED_TIMESTAMP], fromExtendedTimestamp) ?? modifiedFirst(extras, MODIFIED_TABLE, fromUnix);
  const isNear = (seconds: u32): boolean => absDiff(DosTime.fromLocalSeconds(i64(seconds)).year(), dos.year()) <= 1;
  if (seconds !== null && isNear(seconds)) {
    // The highest bit is a sign unless the date says that 31 bits were too few. Go makes 2097 of 1969.
    return { kind: ModifiedKind.Utc, value: i64(seconds) * 1000n };
  }
  if (seconds !== null) return { kind: ModifiedKind.Utc, value: i64(castSignedU32(seconds)) * 1000n };
  return { kind: ModifiedKind.Local, value: dos };
}

function modifiedFirst<T>(extras: [Bytes, Bytes], ids: Lasting<u16[]>, read: (a: Bytes) => T | null): T | null {
  const all: Lasting<Bytes[]> = [extras[0], extras[1]];
  let found: T | null = null;
  outer: for (const part of all) {
    const iterator = extraFields(part);
    for (let next: [u16, Bytes] | null = iterator.next(); next !== null; next = iterator.next()) {
      const id = next[0];
      if (!ids.includes(id)) continue;
      const read2 = read(next[1]);
      if (read2 !== null) {
        found = read2;
        break outer;
      }
    }
  }
  return found;
}

/** Nothing for a time that no field can hold. */
export function writeExtra(out: Pinned<Buf>, milliseconds: i64): void {
  const divEuclidI642 = divEuclidI64(milliseconds, 1000n);
  if (divEuclidI642 >= -0x80000000n && divEuclidI642 <= 0x7fffffffn && int(divEuclidI642) >= 0) {
    const seconds = int(divEuclidI642);
    const [a, b, c, d]: Bytes = bytesOf32(seconds >>> 0);
    const body = listed([HAS_MODIFICATION_TIME, a, b, c, d]);
    write(out, EXTENDED_TIMESTAMP, body);
    return;
  }
  // Readers differ on the highest bit of an extended timestamp.
  const saturatingAddI642 = saturatingAddI64(milliseconds, MILLISECONDS_BEFORE_1970);
  const since1601 = saturatingAddI642 >= 0n ? wrapU64(saturatingAddI642) : null;
  const ticks = since1601 !== null ? checkedMulU64(since1601, TICKS_PER_MILLISECOND) : null;
  if (!(ticks !== null && ticks <= 0x7fffffffffffffffn)) return;
  const [tagLow, tagHigh]: Bytes = bytesOf16(NTFS_TIMES);
  const time = bytesOf64(ticks);
  // Reserved, then modified, accessed and created.
  const body: [Bytes, Bytes, Bytes, Bytes] = [listed([0, 0, 0, 0, tagLow, tagHigh, 24, 0]), kept(time), kept(time), kept(time)];
  write(out, NTFS, flattened([kept(body[0]), kept(body[1]), kept(body[2]), kept(body[3])]));
}
