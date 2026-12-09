// Rows of PostgreSQL and MySQL, many at a time and as far as they are plain. For what tools/from-rust/exact makes, which reads the others.
import { EMPTY, floatOf, floatOf32, hasRoomFor, load16, load32, load64, standstill, u64, wrapI64, wrapU64 } from "dough";
import { DateObject } from "../../engine/builtins/date.ts";
import { timeClip } from "../../engine/builtins/date-math.ts";
import { parseDecodedJSON } from "../../engine/builtins/json-quick.ts";
import { copyOf, newNodeBuffer } from "../../engine/host/net/shared.ts";
import * as E from "../../engine/index.ts";
import { realm } from "../../engine/index.ts";
import { isSame } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { bigIntOf } from "./script.ts";
import type { Any } from "./script.ts";
import { textOfUtf8 } from "./texts.ts";

const enum Cell {
  Other,
  Text,
  Bytes,
  Json,
  IsOne,
  IsT,
  /** In digits */
  Integer,
  Natural,
  ShortInteger,
  ShortNatural,
  Decimal,
  Moment,
  MomentInZone,
  /** The high byte comes first. */
  HighInt32,
  HighFloat32,
  HighFloat64,
  HighMicroseconds,
  /** The low byte comes first, and nothing says how long they are. */
  Int8,
  Uint8,
  Int16,
  Uint16,
  Int32,
  Uint32,
  Int64,
  Uint64,
  BigInt64,
  BigUint64,
  Float32,
  Float64,
  Bytes1,
  Bytes2,
  Bytes4,
  Bytes8,
  /** After a byte that says how long they are */
  Parts,
  BytesOfParts,
}

const WIDTHS = new Uint8Array([1, 1, 2, 2, 4, 4, 8, 8, 8, 8, 4, 8, 1, 2, 4, 8]);
const TENS = new Float64Array([1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15]);
const DAYS = new Uint8Array([0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
const MOST_ROWS = 1 << 26;

type Other = (column: usize, cell: Bytes) => Any;

export function cellOfPostgres(tag: u16, isBinary: boolean, isRaw: boolean, isArray: boolean, hasBigInts: boolean): u8 {
  if (isRaw) return Cell.Bytes;
  switch (tag) {
    case 16:
      return isBinary ? Cell.IsOne : Cell.IsT;
    case 17:
      return isBinary ? Cell.Bytes : Cell.Other;
    case 23:
      return isBinary ? Cell.HighInt32 : Cell.Integer;
    case 700:
      return isBinary ? Cell.HighFloat32 : Cell.Decimal;
    case 701:
      return isBinary ? Cell.HighFloat64 : Cell.Decimal;
    case 1114:
    case 1184:
      return isBinary ? Cell.HighMicroseconds : Cell.MomentInZone;
    case 18:
    case 19:
    case 25:
    case 1042:
    case 1043:
      return Cell.Text;
    case 114:
      return Cell.Json;
  }
  if (isBinary || isArray || (tag === 20 && hasBigInts)) return Cell.Other;
  if (tag === 26 || tag === 28 || tag === 29) return Cell.Natural;
  return tag === 21 ? Cell.Integer : tag === 1082 ? Cell.MomentInZone : tag === 3802 ? Cell.Json : Cell.Text;
}

function writtenByMysql(kind: u8, hasSign: boolean): Cell {
  if (kind === 4 || kind === 5) return Cell.Decimal;
  if (kind === 1 || kind === 2 || kind === 13) return hasSign ? Cell.ShortInteger : Cell.ShortNatural;
  if (kind === 3 || kind === 8 || kind === 9) return hasSign ? Cell.Integer : Cell.Natural;
  return kind === 7 || kind === 10 || kind === 12 ? Cell.Moment : kind === 11 ? Cell.Text : Cell.Other;
}

function packedByMysql(kind: u8, hasSign: boolean, isRaw: boolean, hasBigInts: boolean): Cell {
  switch (kind) {
    case 1:
      return isRaw ? Cell.Bytes1 : hasSign ? Cell.Int8 : Cell.Uint8;
    case 2:
    case 13:
      return isRaw ? Cell.Bytes2 : hasSign && kind === 2 ? Cell.Int16 : Cell.Uint16;
    case 3:
      return isRaw ? Cell.Bytes4 : hasSign ? Cell.Int32 : Cell.Uint32;
    case 4:
      return isRaw ? Cell.Bytes4 : Cell.Float32;
    case 5:
      return isRaw ? Cell.Bytes8 : Cell.Float64;
    case 8:
      if (isRaw) return Cell.Bytes8;
      return hasBigInts ? (hasSign ? Cell.BigInt64 : Cell.BigUint64) : hasSign ? Cell.Int64 : Cell.Uint64;
    case 7:
    case 10:
    case 12:
      return isRaw ? Cell.BytesOfParts : Cell.Parts;
  }
  return Cell.Other;
}

export function cellOfMysql(
  kind: u8, flags: u16, characters: u16, length: u32, isBinary: boolean, isRaw: boolean, hasBigInts: boolean,
): u8 {
  const hasSign = (flags & 32) === 0;
  if (isBinary && kind !== 15 && kind !== 16 && kind < 245) return packedByMysql(kind, hasSign, isRaw, hasBigInts);
  if (isRaw) return Cell.Bytes;
  if (kind === 16) return length === 1 ? Cell.IsOne : Cell.Bytes;
  if (kind === 245 || kind === 246) return kind === 245 ? Cell.Json : Cell.Text;
  const written = writtenByMysql(kind, hasSign);
  return written !== Cell.Other ? written : (flags & 128) !== 0 && characters === 63 ? Cell.Bytes : Cell.Text;
}

/** How long the first packet is, if it has this number and describes a column of MySQL so. Otherwise 0 */
export function sizeIfKnown(
  all: Bytes, number: u8, table: Bytes, name: Bytes, characters: u16, length: u32, kind: u8, flags: u16, decimals: u8,
): usize {
  const end = all.length < 4 ? 0 : 4 + (load32(all, 0) & 0xffffff);
  if (end === 0 || end > all.length || end > 2048 || all[3] !== number) return 0;
  let at = 4;
  for (let i = 0; i < 6; i++) {
    const from = at + 1;
    if (from > end || all[at] > 250) return 0;
    at = from + all[at];
    if (at > end || ((i === 2 || i === 4) && !isSame(all.subarray(from, at), i === 2 ? table : name))) return 0;
  }
  if (at + 13 > end || all[at] > 250 || load16(all, at + 1) !== characters || load32(all, at + 3) !== length) return 0;
  return all[at + 7] === kind && load16(all, at + 8) === flags && all[at + 10] === decimals ? end : 0;
}

/** What rows with these names look like. Empty if they are too many. */
export function rowWith(names: Lasting<string[]>): Any {
  return standstill<Any>(() => {
    const sample = new E.PlainObject(E.rootShape(realm.objectProto), names.length);
    for (const name of names) sample.append(E.keyOfString(name), undefined, E.P.All);
    return sample.shape.isDict ? EMPTY : sample;
  });
}

function high32(bytes: Uint8Array, at: int): u32 {
  const n = load32(bytes, at);
  return ((n << 24) | ((n & 0xff00) << 8) | ((n >>> 8) & 0xff00) | (n >>> 24)) >>> 0;
}

function high64(bytes: Uint8Array): u64 {
  return wrapU64(u64(high32(bytes, 0)) << 32n) | u64(high32(bytes, 4));
}

/** -1 if there is anything else, or nothing */
function digits(bytes: Uint8Array, from: int, to: int): int {
  let n: int = from < to ? 0 : -1;
  for (let i = from; i < to; i++) {
    const digit = bytes[i] - 48;
    if (digit < 0 || digit > 9) return -1;
    n = n * 10 + digit;
  }
  return n;
}

function integerIn(cell: Uint8Array, most: int, hasSign: boolean): Any {
  const from = hasSign && cell.length > 0 && cell[0] === 45 ? 1 : 0;
  const n = cell.length - from <= most ? digits(cell, from, cell.length) : -1;
  return n < 0 ? EMPTY : from === 1 ? 0 - n : n;
}

/** Both the digits and the power of ten are exact, so the quotient is the nearest. */
function decimalIn(cell: Uint8Array): Any {
  const from = cell.length > 0 && cell[0] === 45 ? 1 : 0, point = cell.indexOf(46);
  if (cell.length - from > 15) return EMPTY;
  const whole = digits(cell, from, point < 0 ? cell.length : point), part = point < 0 ? 0 : digits(cell, point + 1, cell.length);
  if (whole < 0 || part < 0) return EMPTY;
  const ten = TENS[point < 0 ? 0 : cell.length - point - 1], size: number = (whole * ten + part) / ten;
  return from === 1 ? -size : size;
}

/** NaN if there is no such moment */
function timeOf(year: int, month: int, day: int, hour: int, minute: int, second: int, ms: int): number {
  if (month < 1 || month > 12 || day < 1 || day > DAYS[month] || hour > 23 || minute > 59 || second > 59) return NaN;
  if (month === 2 && day === 29 && (year % 4 !== 0 || (year % 100 === 0 && year % 400 !== 0))) return NaN;
  const years = year + (month > 2 ? 400 : 399), sinceMarch = Math.trunc((153 * ((month + 9) % 12) + 2) / 5);
  const days = 365 * years + Math.trunc(years / 4) - Math.trunc(years / 100) + Math.trunc(years / 400) + sinceMarch + day - 865566;
  return ((days * 24 + hour) * 60 + minute) * 60000 + second * 1000 + ms;
}

/** In milliseconds, or NaN */
function zoneIn(cell: Uint8Array, at: int): number {
  const left = cell.length - at, hours = left === 3 || (left === 6 && cell[at + 3] === 58) ? digits(cell, at + 1, at + 3) : -1;
  const minutes = left === 6 ? digits(cell, at + 4, at + 6) : 0;
  if (hours < 0 || minutes < 0 || minutes > 59 || (cell[at] !== 43 && cell[at] !== 45)) return NaN;
  return (cell[at] === 43 ? 60000 : -60000) * (hours * 60 + minutes);
}

function momentIn(cell: Uint8Array, mayHaveZone: boolean): number {
  if ((cell.length !== 10 && cell.length < 19) || cell[4] !== 45 || cell[7] !== 45) return NaN;
  const year = digits(cell, 0, 4), month = digits(cell, 5, 7), day = digits(cell, 8, 10);
  if (year < 0) return NaN;
  if (cell.length === 10) return timeOf(year, month, day, 0, 0, 0, 0);
  const hour = digits(cell, 11, 13), minute = digits(cell, 14, 16), second = digits(cell, 17, 19);
  if (cell[10] !== 32 || cell[13] !== 58 || cell[16] !== 58 || hour < 0 || minute < 0 || second < 0) return NaN;
  let end: int = 19, ms: int = 0;
  if (end < cell.length && cell[end] === 46) {
    for (end++; end < cell.length && cell[end] >= 48 && cell[end] <= 57; end++) if (end < 23) ms = ms * 10 + cell[end] - 48;
    if (end === 20 || end > 26) return NaN;
    if (end < 23) ms *= end === 21 ? 100 : 10;
  }
  const time = timeOf(year, month, day, hour, minute, second, ms);
  return end === cell.length ? time : mayHaveZone ? time - zoneIn(cell, end) : NaN;
}

function momentOfParts(cell: Uint8Array): number {
  if (cell.length === 0) return NaN;
  if (cell.length === 4) return timeOf(load16(cell, 0), cell[2], cell[3], 0, 0, 0, 0);
  return timeOf(load16(cell, 0), cell[2], cell[3], cell[4], cell[5], cell[6], cell.length === 11 ? Math.trunc(load32(cell, 7) / 1000) : 0);
}

class Rows {
  private readonly ofDates: E.Shape = E.rootShape(realm.intrinsic("Date.prototype"));
  private object: E.PlainObject | null = null;
  private list: E.JSArray | null = null;
  /** How many bytes and how many rows are done with */
  used: usize = 0;
  count: usize = 0;

  constructor(
    private readonly kinds: Bytes,
    private readonly shape: E.Shape | null,
    private readonly into: E.JSArray,
    private readonly other: Other,
  ) {}

  private begin(): void {
    if (this.shape !== null) this.object = new E.PlainObject(this.shape, this.kinds.length);
    else this.list = E.holes(this.kinds.length >>> 0, realm.arrayShape);
  }

  private put(column: usize, it: E.JS): void {
    if (this.object !== null) this.object.inline[column] = it;
    else this.list!.elems[column] = it;
  }

  private end(at: usize): void {
    this.into.elems.push(this.object ?? this.list);
    this.used = at;
    this.count++;
  }

  private date(time: number): Any {
    return new DateObject(this.ofDates, timeClip(time));
  }

  private sinceMillennium(microseconds: i64): Any {
    if (microseconds > 9000000000000000000n || microseconds < -9000000000000000000n) return EMPTY;
    const up = microseconds % 1000n < 0n ? 1 : 0;
    return this.date(Number(microseconds / 1000n) - up + 946684800000);
  }

  /** Empty if it is not plain */
  private plain(kind: Cell, cell: Bytes): Any {
    switch (kind) {
      case Cell.Text:
        return textOfUtf8(cell);
      case Cell.Json:
        return cell.length === 0 ? null : parseDecodedJSON(textOfUtf8(cell));
      case Cell.IsOne:
      case Cell.IsT:
        return cell.length > 0 && cell[0] === (kind === Cell.IsOne ? 1 : 116);
      case Cell.Integer:
      case Cell.Natural:
        return integerIn(cell, 9, kind === Cell.Integer);
      case Cell.ShortInteger:
      case Cell.ShortNatural:
        return integerIn(cell, 4, kind === Cell.ShortInteger);
      case Cell.Decimal:
        return decimalIn(cell);
      case Cell.Moment:
      case Cell.MomentInZone: {
        const time = momentIn(cell, kind === Cell.MomentInZone);
        return time === time ? this.date(time) : EMPTY;
      }
      case Cell.HighInt32:
        return cell.length === 4 ? high32(cell, 0) | 0 : EMPTY;
      case Cell.HighFloat32:
        return cell.length === 4 ? +floatOf32(high32(cell, 0)) : EMPTY;
      case Cell.HighFloat64:
        return cell.length === 8 ? floatOf(high64(cell)) : EMPTY;
      case Cell.HighMicroseconds:
        return cell.length === 8 ? this.sinceMillennium(wrapI64(high64(cell))) : EMPTY;
      case Cell.Int8:
        return (cell[0] << 24) >> 24;
      case Cell.Uint8:
        return cell[0];
      case Cell.Int16:
        return (load16(cell, 0) << 16) >> 16;
      case Cell.Uint16:
        return load16(cell, 0);
      case Cell.Int32:
        return load32(cell, 0) | 0;
      case Cell.Uint32:
        return load32(cell, 0);
      case Cell.Int64:
      case Cell.BigInt64:
        if ((load32(cell, 4) | 0) === (load32(cell, 0) | 0) >> 31) return load32(cell, 0) | 0;
        return kind === Cell.Int64 ? String(wrapI64(load64(cell, 0))) : bigIntOf(load64(cell, 0), true);
      case Cell.Uint64:
      case Cell.BigUint64:
        if (load32(cell, 4) === 0) return load32(cell, 0);
        return kind === Cell.Uint64 ? String(load64(cell, 0)) : bigIntOf(load64(cell, 0), false);
      case Cell.Float32:
        return +floatOf32(load32(cell, 0));
      case Cell.Float64:
        return floatOf(load64(cell, 0));
      case Cell.Parts:
        return this.date(momentOfParts(cell));
      case Cell.Other:
        return EMPTY;
      default:
        return newNodeBuffer(copyOf(cell));
    }
  }

  /** Whether it has been possible */
  private take(column: usize, cell: Bytes): boolean {
    if (cell.length > 65536 && !hasRoomFor(3 * cell.length)) return false;
    let it = this.plain(this.kinds[column] as Cell, cell);
    if (it === EMPTY) it = this.other(column, cell);
    if (it === EMPTY) return false;
    this.put(column, E.orUndefined(it));
    return true;
  }

  private get isFull(): boolean {
    return this.into.elems.length >= MOST_ROWS;
  }

  ofPostgres(all: Bytes): void {
    const columns = this.kinds.length;
    for (let at = 0; at + 7 <= all.length && all[at] === 68 && !this.isFull; ) {
      const end = at + 1 + high32(all, at + 1);
      if (end > all.length || end < at + 7 || all[at + 5] * 256 + all[at + 6] !== columns) return;
      at += 7;
      this.begin();
      for (let i = 0; i < columns; i++) {
        if (at + 4 > end) return;
        const length = high32(all, at), from = at + 4;
        at = length === 0xffffffff ? from : from + length;
        if (length === 0xffffffff) this.put(i, null);
        else if (at > end || !this.take(i, all.subarray(from, at))) return;
      }
      if (at !== end) return;
      this.end(end);
    }
  }

  /** What comes after its length. Where it ends, or -1 */
  private takeCounted(column: usize, all: Bytes, at: int, end: int): int {
    const first = at < end ? all[at] : 255, from = at + (first < 251 ? 1 : first - 249);
    if (first === 251 || first > 253 || from > end) return -1;
    const to = from + (first < 251 ? first : all[at + 1] + all[at + 2] * 256 + (first === 253 ? all[at + 3] * 65536 : 0));
    return to <= end && this.take(column, all.subarray(from, to)) ? to : -1;
  }

  private takeBinary(column: usize, all: Bytes, at: int, end: int): int {
    const kind = this.kinds[column];
    if (kind >= Cell.Parts && at < end && all[at] !== 0 && all[at] !== 4 && all[at] !== 7 && all[at] !== 11) return -1;
    if (kind < Cell.Int8 || kind >= Cell.Parts) return this.takeCounted(column, all, at, end);
    const to = at + WIDTHS[kind - Cell.Int8];
    return to <= end && this.take(column, all.subarray(at, to)) ? to : -1;
  }

  ofMysql(all: Bytes, first: u8, isBinary: boolean): void {
    const columns = this.kinds.length, nulls = isBinary ? 1 + ((columns + 9) >> 3) : 0;
    for (let at: int = 0; at + 5 <= all.length && !this.isFull; ) {
      const length = load32(all, at) & 0xffffff, from = at + 4, end = from + length;
      if (length === 0 || length === 0xffffff || length < nulls || end > all.length || all[from] >= 254) return;
      if (all[at + 3] !== ((first + this.count) & 255)) return;
      at = from + nulls;
      this.begin();
      for (let i = 0; i < columns; i++) {
        const isNull = isBinary ? (all[from + 1 + ((i + 2) >> 3)] & (1 << ((i + 2) & 7))) !== 0 : at < end && all[at] === 251;
        if (isNull) this.put(i, null);
        if (isBinary) at = isNull ? at : this.takeBinary(i, all, at, end);
        else at = isNull ? at + 1 : this.takeCounted(i, all, at, end);
        if (at < 0) return;
      }
      at = end;
      this.end(end);
    }
  }
}

/** `like` has come from `rowWith`, or else the rows are lists. */
function rowsFor(kinds: Bytes, like: Any, into: Any, other: Other): Rows | null {
  if (!(into instanceof E.JSArray) || into.sparse || !E.haveNothingAbove()) return null;
  return new Rows(kinds, like instanceof E.PlainObject ? like.shape : null, into, other);
}

/** How many bytes have been read. What `other` makes nothing of ends it. */
export function postgresRows(all: Bytes, kinds: Bytes, like: Any, into: Any, other: Other): usize {
  return standstill<usize>(() => {
    const rows = rowsFor(kinds, like, into, other);
    E.attempt<void>(() => rows?.ofPostgres(all), () => {});
    return rows?.used ?? 0;
  });
}

/** The same, and how many rows that was. `first` is the number of the first packet. */
export function mysqlRows(all: Bytes, first: u8, isBinary: boolean, kinds: Bytes, like: Any, into: Any, other: Other): [usize, usize] {
  if (isBinary && kinds.includes(Cell.Other)) return [0, 0];
  return standstill<[usize, usize]>(() => {
    const rows = rowsFor(kinds, like, into, other);
    E.attempt<void>(() => rows?.ofMysql(all, first, isBinary), () => {});
    return [rows?.used ?? 0, rows?.count ?? 0];
  });
}
