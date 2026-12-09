"use on demand";
import { stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit } from "../../../rust/bytes.ts";
import { checkedAddU32, checkedMulU32 } from "../../../rust/integers.ts";
import { ch } from "dough";

/** Components of a parsed wall-clock timestamp. */
export class DateTimeText implements Value {
  constructor(
    /** Astronomical: 1 BC is 0. */
    readonly year: i32,
    readonly month: u8,
    readonly day: u8,
    readonly hour: u8,
    readonly minute: u8,
    readonly second: u8,
    /** Fractional seconds right-padded to microseconds (`.5` → 500_000). */
    readonly microsecond: u32,
  ) {}

  withHour(value: u8): DateTimeText {
    "use inline";
    return new DateTimeText(this.year, this.month, this.day, /* hour */ value, this.minute, this.second, this.microsecond);
  }

  withMinute(value: u8): DateTimeText {
    "use inline";
    return new DateTimeText(this.year, this.month, this.day, this.hour, /* minute */ value, this.second, this.microsecond);
  }

  withSecond(value: u8): DateTimeText {
    "use inline";
    return new DateTimeText(this.year, this.month, this.day, this.hour, this.minute, value, this.microsecond);
  }

  withMicrosecond(value: u32): DateTimeText {
    "use inline";
    return new DateTimeText(this.year, this.month, this.day, this.hour, this.minute, this.second, /* microsecond */ value);
  }

  withYear(value: i32): DateTimeText {
    "use inline";
    return new DateTimeText(/* year */ value, this.month, this.day, this.hour, this.minute, this.second, this.microsecond);
  }
}

/** Which bytes may separate the date from the time. */
const enum Separator {
  Space,
  SpaceOrT,
}

export function parseMysql(text: Bytes): DateTimeText | null {
  "use inline";
  const dateTimeText = parse(text, Separator.SpaceOrT);
  if (dateTimeText === null) return null;
  const [dt, consumed] = dateTimeText;
  return consumed === text.length ? dt : null;
}

/** `DateStyle = ISO` text. The `±HH[:MM[:SS]]` offset comes back in seconds east of UTC, 0 if absent. */
export function parsePostgresTimestamptz(text: Bytes): [DateTimeText, i32] | null {
  const postgres = parsePostgres(text);
  if (postgres === null) return null;
  const [dt, rest] = postgres;
  if (rest.length === 0) return [dt, 0];
  const sign = rest[0];
  const offset = rest.subarray(1);
  let sign2: i32;
  if (sign === ch("+")) sign2 = 1;
  else if (sign === ch("-")) sign2 = -1;
  else return null;
  if (!(0 <= 2 && 2 <= offset.length)) return null;
  const hours = parseU(offset.subarray(0, 2));
  if (hours === null) return null;
  const x = offset.length;
  let minutes: u32;
  let seconds: u32;
  switch (x) {
    case 2:
      minutes = 0;
      seconds = 0;
      break;
    case 5:
      if (offset[2] === ch(":")) {
        const u = parseU(offset.subarray(3, 5));
        if (u === null) return null;
        minutes = u;
        seconds = 0;
        break;
      }
      return null;
    case 8:
      if (offset[2] === ch(":") && offset[5] === ch(":")) {
        const u = parseU(offset.subarray(3, 5));
        if (u === null) return null;
        const u2 = parseU(offset.subarray(6, 8));
        if (u2 === null) return null;
        minutes = u;
        seconds = u2;
        break;
      }
      return null;
    default:
      return null;
  }
  if (minutes > 59 || seconds > 59) return null;
  const offsetSeconds = ((((Math.imul(hours, 3600) >>> 0) + (Math.imul(minutes, 60) >>> 0)) >>> 0) + seconds) >>> 0;
  if (offsetSeconds > 0x7fffffff) return null;
  return [dt, Math.imul(sign2, offsetSeconds) | 0];
}

/** Postgres prints a year before 1 AD as a positive number and ends the whole value with ` BC`. */
function parsePostgres(text: Bytes): [DateTimeText, Bytes] | null {
  const text2 = stripSuffix(text, " BC");
  let text3: Bytes;
  let bc: boolean;
  if (text2 !== null) {
    text3 = text2;
    bc = true;
  } else {
    text3 = text;
    bc = false;
  }
  const dateTimeText = parse(text3, Separator.Space);
  if (dateTimeText === null) return null;
  let dt = dateTimeText[0];
  const consumed = dateTimeText[1];
  if (bc) dt = dt.withYear((1 - dt.year) | 0);
  return [dt, text3.subarray(consumed)];
}

function parseU(bytes: Bytes): u32 | null {
  if (bytes.length === 0) return null;
  let n: u32 = 0;
  for (const c of bytes) {
    if (!isAsciiDigit(c)) return null;
    const checkedMulU322 = checkedMulU32(n, 10);
    if (checkedMulU322 === null) return null;
    const x = checkedAddU32(checkedMulU322, (c - ch("0")) & 255);
    if (x === null) return null;
    n = x;
  }
  return n;
}

/** Returns the components and how many bytes of `text` they took. */
function parse(text: Bytes, separator: Separator): [DateTimeText, usize] | null {
  // Postgres pads the year to four digits and prints a longer one in full, up to 5874897.
  let count = 0;
  for (const item of text) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  if (!(count >= 4 && count <= 7)) return null;
  const year = text.subarray(0, count);
  const text2 = text.subarray(count);
  if (text2.length < 6 || text2[0] !== ch("-") || text2[3] !== ch("-")) return null;
  const u = parseU(year);
  if (u === null) return null;
  if (u > 0x7fffffff) return null;
  const month = parseU(text2.subarray(1, 3));
  if (month === null) return null;
  if (month > 255) return null;
  const day = parseU(text2.subarray(4, 6));
  if (day === null) return null;
  if (day > 255) return null;
  let result: DateTimeText = new DateTimeText(/* year */ u, month, day, /* hour */ 0, /* minute */ 0, 0, /* microsecond */ 0);
  if (text2.length === 6) return [result, count + 6];
  const separatorOk = separator === Separator.Space ? text2[6] === ch(" ") : text2[6] === ch(" ") || text2[6] === ch("T");
  if (text2.length < 15 || !separatorOk || text2[9] !== ch(":") || text2[12] !== ch(":")) return null;
  const u2 = parseU(text2.subarray(7, 9));
  if (u2 === null) return null;
  if (u2 > 255) return null;
  result = result.withHour(u2);
  const u3 = parseU(text2.subarray(10, 12));
  if (u3 === null) return null;
  if (u3 > 255) return null;
  result = result.withMinute(u3);
  const u4 = parseU(text2.subarray(13, 15));
  if (u4 === null) return null;
  if (u4 > 255) return null;
  result = result.withSecond(u4);
  if (text2.length === 15 || text2[15] !== ch(".")) return [result, count + 15];
  // Fractional seconds: up to 6 digits, right-padded to microseconds.
  let count2 = 0;
  for (let i = 16; i < text2.length; i++) {
    if (!isAsciiDigit(text2[i])) break;
    count2++;
  }
  if (count2 === 0 || count2 > 6) return null;
  const x = parseU(text2.subarray(16, 16 + count2));
  if (x === null) return null;
  let micro: u32 = x;
  const end = 6 - count2;
  for (let i = 0; i < end; i++) micro = Math.imul(micro, 10) >>> 0;
  result = result.withMicrosecond(micro);
  return [result, count + 16 + count2];
}
