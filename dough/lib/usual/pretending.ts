// What a rehearsal writes is kept in memory. See `rehearsed` in compiler/calls.ts
import * as F from "../../bun/sys/calls.ts";
import * as P from "../../bun/sys/pretence.ts";
import * as C from "../calls.ts";

export {
  access as $rehearsed_access, changeModeOf as $rehearsed_changeModeOf, changeModeOfPath as $rehearsed_changeMode, changeOwner as $rehearsed_changeOwner, changeOwnerOf as $rehearsed_changeOwnerOf,
  changeTimesOf as $rehearsed_changeTimesOf, describeMore as $rehearsed_describeMore, describeNumber as $rehearsed_describeNumber, flushData as $rehearsed_flushData, flushNumber as $rehearsed_flush,
  flushNumber as $rehearsed_flushNumber, makeDirectory as $rehearsed_makeDirectory, readLink as $rehearsed_readLink, readNumber as $rehearsed_read, readNumberAt as $rehearsed_readAt,
  rename as $rehearsed_rename, resizeAt as $rehearsed_resizeAt, resizeNumber as $rehearsed_resize, resizeNumber as $rehearsed_resizeNumber, symlink as $rehearsed_symlink,
  writeNumber as $rehearsed_write, writeNumberAt as $rehearsed_writeAt,
} from "../../bun/sys/calls.ts";

export function $beginToPretend(): void {
  P.pretence.isOn = true;
}

export function $rehearsed_open(at: -100, path: Path, flags: u32, mode: u32): i32 {
  if (!P.pretence.isOn) return C.$open(at, path, flags, mode);
  const fd = F.open(at, path, flags, mode);
  return typeof fd === "number" ? fd : fd.release();
}

export function $rehearsed_close(fd: i32): i32 {
  P.closed(fd);
  return C.$close(fd);
}

export function $rehearsed_describe(at: i32, path: Path, into: BigInt64Array, flags: u32): i32 {
  return at === -100 ? F.describePath(at, path, into, flags) : (P.pretended(at)?.entry!.describe(into) ?? C.$describe(at, path, into, flags));
}

export function $rehearsed_entries(fd: i32, into: Uint8Array): i32 {
  return P.handleOf(fd)?.list(into) ?? C.$entries(fd, into);
}

export function $rehearsed_unlink(at: -100, path: Path, flags: u32): i32 {
  return flags === 0 ? F.unlink(at, path, 0) : F.removeDirectory(at, path, 0x200);
}

export function $rehearsed_link(at: -100, from: Path, also: -100, to: Path): i32 {
  return F.link(at, from, also, to, 0);
}

export function $rehearsed_changeTimes(at: -100, path: Path, times: BigInt64Array, flags: u32 = 0): i32 {
  return F.changeTimes(at, path, times, flags);
}

export function $writeToFile(fd: i32, bytes: Uint8Array): int {
  return Math.min(P.pretended(fd)?.write(bytes, -1) ?? $writeAll(fd, bytes), 0);
}
