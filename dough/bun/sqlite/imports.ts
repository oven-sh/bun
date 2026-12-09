"use dough";
// All that SQLite can do to what is outside its memory.
import { int, numberOf, sleep, sys, u64, wrapI64, wrapU64 } from "dough";
import * as D from "dough";
import { trap } from "../../engine/wasm/trap.ts";
import { Rc } from "./codes.ts";
import { exists, File, isWritable, Level, move, positionOf, remove, resolve } from "./files.ts";
import { Call, Self } from "./library.ts";
import type { Pointer } from "./library.ts";

export { Self };

export function fileOpen(m: Self, name: Pointer, flags: i32, id: Pointer, flagsGot: Pointer): i32 {
  const file = File.open(m.path(name), flags);
  if (!(file instanceof File)) return file;
  const free = m.files.indexOf(null);
  const at = free < 0 ? m.files.push(null) - 1 : free;
  const got = file.flags;
  m.files[at] = file;
  m.set32(id, at | 0);
  m.set32(flagsGot, got);
  return Rc.Ok;
}

export function fileClose(m: Self, id: i32): i32 {
  m.file(id).close();
  m.files[id] = null;
  return Rc.Ok;
}

export function fileRead(m: Self, id: i32, to: Pointer, count: i32, at: u64): i32 {
  return m.file(id).read(m.bytes(to, count), positionOf(at));
}

export function fileWrite(m: Self, id: i32, from: Pointer, count: i32, at: u64): i32 {
  return m.file(id).write(m.bytes(from, count), positionOf(at));
}

export function fileTruncate(m: Self, id: i32, size: u64): i32 {
  return m.file(id).truncate(positionOf(size));
}

export function fileSync(m: Self, id: i32, flags: i32): i32 {
  return m.file(id).sync();
}

export function fileSize(m: Self, id: i32, result: Pointer): i32 {
  const size = m.file(id).size();
  if (size < 0n) return Rc.Stat;
  m.set64(result, wrapU64(size));
  return Rc.Ok;
}

export function fileLock(m: Self, id: i32, level: i32): i32 {
  if (level < Level.None || level > Level.Exclusive) trap("No such lock");
  return m.file(id).lock(level);
}

export function fileUnlock(m: Self, id: i32, level: i32): i32 {
  return m.file(id).unlock(level & 1);
}

export function fileIsReserved(m: Self, id: i32, result: Pointer): i32 {
  return m.file(id).isReserved(m, result);
}

export function fileControl(m: Self, id: i32, op: i32, argument: Pointer): i32 {
  return m.file(id).control(m, op, argument);
}

export function fileTraits(m: Self, id: i32): i32 {
  return m.file(id).traits();
}

export function indexMap(m: Self, id: i32, region: i32, size: i32, extend: i32, result: Pointer): i32 {
  return m.file(id).openIndex()?.map(m, region, size, extend !== 0, result) ?? Rc.CantOpen;
}

export function indexLock(m: Self, id: i32, first: i32, count: i32, flags: i32): i32 {
  const file = m.file(id);
  return file.index?.lock(m, first, count, (flags & 1) !== 0, (flags & 4) !== 0, file.isAlone) ?? Rc.IndexLock;
}

export function indexBarrier(m: Self, id: i32): i32 {
  const file = m.file(id);
  file.index?.barrier(m, file.isAlone);
  return Rc.Ok;
}

export function indexUnmap(m: Self, id: i32, deletes: i32): i32 {
  m.file(id).index?.unmap(m, deletes !== 0);
  m.file(id).index = null;
  return Rc.Ok;
}

export function fileDelete(m: Self, name: Pointer, syncs: i32): i32 {
  return remove(m.path(name), (syncs & 1) !== 0);
}

export function fileAccess(m: Self, name: Pointer, flags: i32, result: Pointer): i32 {
  m.set32(result, (flags === 0 ? exists(m.path(name)) : isWritable(m.path(name))) ? 1 : 0);
  return Rc.Ok;
}

export function fullPath(m: Self, name: Pointer, room: i32, result: Pointer): i32 {
  return resolve(m.path(name), m.bytes(result, room));
}

export function rename(m: Self, from: Pointer, to: Pointer): i32 {
  return move(m.path(from), m.path(to)) | 0;
}

export function randomBytes(m: Self, count: i32, result: Pointer): i32 {
  return sys.random(m.bytes(result, count), 1) | 0;
}

export function sleepFor(m: Self, microseconds: i32): i32 {
  sleep(microseconds / 1000);
  return microseconds;
}

export function now(m: Self): u64 {
  return u64(Date.now());
}

export function zoneOffset(m: Self, time: u64): i32 {
  const seconds = wrapI64(time);
  return seconds > -8000000000000n && seconds < 8000000000000n ? m.user!.zoneOffset(int(seconds)) : 0;
}

export function called(m: Self, how: i32, context: Pointer, which: i32, count: i32, values: Pointer): void {
  if (how < Call.Function || how > Call.Final) trap("No such call");
  m.user!.called(m, how, context, which, count, values);
}

export function dropped(m: Self, which: i32): void {
  m.user!.dropped(which);
}

export function updated(m: Self, operation: i32, schema: Pointer, table: Pointer, row: u64): void {
  m.user!.updated(operation, m.text(schema), m.text(table), row);
}

export function authorize(m: Self, action: i32, a: Pointer, b: Pointer, c: Pointer, d: Pointer): i32 {
  return m.user!.authorize(action, [a, b, c, d].map<string | null>(p => (p === 0 ? null : m.text(p))));
}

export function finished(m: Self, stmt: Pointer, nanoseconds: u64): void {
  m.user!.finished(stmt, Number(nanoseconds));
}

export function wantsTable(m: Self, name: Pointer): i32 {
  return m.user!.wantsTable(m.text(name)) ? 1 : 0;
}

export function resolveConflict(m: Self, conflict: i32): i32 {
  return m.user!.resolveConflict(conflict);
}

export function mulHigh(m: Self, a: u64, b: u64): u64 {
  return D.mulHigh(a, b);
}

export function pow(m: Self, x: raw64, y: raw64): raw64 {
  const [base, exponent] = [numberOf(x), numberOf(y)];
  return base === 1 || (base === -1 && Math.abs(exponent) === Infinity) ? 1 : base ** exponent;
}

export const fmod = (m: Self, x: raw64, y: raw64): raw64 => numberOf(x) % numberOf(y);
export const atan2 = (m: Self, y: raw64, x: raw64): raw64 => Math.atan2(numberOf(y), numberOf(x));
export const sin = (m: Self, x: raw64): raw64 => Math.sin(numberOf(x));
export const cos = (m: Self, x: raw64): raw64 => Math.cos(numberOf(x));
export const tan = (m: Self, x: raw64): raw64 => Math.tan(numberOf(x));
export const asin = (m: Self, x: raw64): raw64 => Math.asin(numberOf(x));
export const acos = (m: Self, x: raw64): raw64 => Math.acos(numberOf(x));
export const atan = (m: Self, x: raw64): raw64 => Math.atan(numberOf(x));
export const sinh = (m: Self, x: raw64): raw64 => Math.sinh(numberOf(x));
export const cosh = (m: Self, x: raw64): raw64 => Math.cosh(numberOf(x));
export const tanh = (m: Self, x: raw64): raw64 => Math.tanh(numberOf(x));
export const asinh = (m: Self, x: raw64): raw64 => Math.asinh(numberOf(x));
export const acosh = (m: Self, x: raw64): raw64 => Math.acosh(numberOf(x));
export const atanh = (m: Self, x: raw64): raw64 => Math.atanh(numberOf(x));
export const exp = (m: Self, x: raw64): raw64 => Math.exp(numberOf(x));
export const log = (m: Self, x: raw64): raw64 => Math.log(numberOf(x));
export const log2 = (m: Self, x: raw64): raw64 => Math.log2(numberOf(x));
export const log10 = (m: Self, x: raw64): raw64 => Math.log10(numberOf(x));
