"use dough";
// What the host uses of node:fs, so that a rehearsal can answer
import { errorOf, Path, storeLatin1 } from "dough";
import * as fs from "node:fs";
import * as sys from "./calls.ts";
import * as Disk from "./disk.ts";
import * as P from "./pretence.ts";
import { pretence } from "./pretence.ts";

const HERE = -100;
const status = new BigInt64Array(18);

function tried(result: int, call: string, path: string, other?: string): int {
  if (result < 0) throw errorOf(result, call, path, other);
  return result;
}

function at(call: string, path: string, use: (path: Path) => int): int {
  return tried(Disk.atPath(path, use), call, path);
}

function atBoth(call: string, from: string, to: string, use: (from: Path, to: Path) => int): void {
  tried(
    Disk.atPath(from, a => Disk.atPath(to, b => use(a, b))),
    call,
    from,
    to,
  );
}

export function openSync(path: string, flags: i32, mode: i32): i32 {
  const fd = Disk.open(path, flags >>> 0, mode >>> 0);
  if (typeof fd === "number") throw errorOf(fd, "open", path);
  return fd.release();
}

export function closeSync(fd: i32): void {
  P.closed(fd);
  fs.closeSync(fd);
}

export function readSync(fd: i32, into: Uint8Array, offset: int, length: int, position: int | null): int {
  const part = into.subarray(offset, offset + length);
  return tried(position === null ? sys.readNumber(fd, part) : sys.readNumberAt(fd, part, position), "read", "");
}

export function writeSync(fd: i32, from: Uint8Array, offset: int, length: int, position: int | null): int {
  const part = from.subarray(offset, offset + length);
  return tried(position === null ? sys.writeNumber(fd, part) : sys.writeNumberAt(fd, part, position), "write", "");
}

export function readBytes(path: string): Uint8Array {
  if (!pretence.isOn) return new Uint8Array(fs.readFileSync(path));
  const opened = Disk.open(path, 0, 0);
  if (typeof opened === "number") throw errorOf(opened, "open", path);
  using fd = opened;
  const all = Disk.readAll<Uint8Array>(
    fd,
    0x7fffffff,
    few => few.slice(),
    many => many,
  );
  if (typeof all === "number") throw errorOf(all, "read", "");
  return all;
}

export function readText(path: string): string {
  return pretence.isOn ? Disk.textOf(readBytes(path)) : fs.readFileSync(path, "utf8");
}

export function writeText(path: string, text: string): void {
  if (!pretence.isOn) return fs.writeFileSync(path, text);
  const opened = Disk.open(path, 0o1101, 0o666);
  if (typeof opened === "number") throw errorOf(opened, "open", path);
  using fd = opened;
  tried(Disk.writeAll(fd, new TextEncoder().encode(text)), "write", "");
}

/** In the order of Node's `Stats` */
function numbers(): number[] {
  const time = (i: Int<9, 13>): number => Number(status[i]) * 1e3 + Number(status[i + 1]) / 1e6,
    whole = (i: Int<0, 17>): number => Number(BigInt.asUintN(64, status[i]));
  const [mode, user, group] = [status[3] & 0x7fffffffn, (status[3] >> 32n) & 0xffffffffn, status[4] & 0xffffffffn];
  return [
    whole(0),
    Number(mode),
    whole(2),
    Number(user),
    Number(group),
    whole(5),
    whole(7),
    whole(1),
    whole(6),
    whole(8),
    time(9),
    time(11),
    time(13),
  ];
}

export function describe(path: string, follows: boolean, throws: boolean): number[] | null {
  const result = Disk.atPath(path, p => sys.describePath(HERE, p, status, follows ? 0 : 0x100));
  if (!throws && (result === -2 || result === -20)) return null;
  tried(result, follows ? "stat" : "lstat", path);
  return numbers();
}

/** The bits of the mode that tell it, or 0 */
export function kindOf(path: string, follows: boolean): int {
  return (describe(path, follows, false)?.[1] ?? 0) & 0o170000;
}

export function describeOpen(fd: i32): number[] {
  const entry = P.pretended(fd)?.entry;
  if (entry != null) return (entry.describe(status), numbers());
  const s = fs.fstatSync(fd);
  return [s.dev, s.mode, s.nlink, s.uid, s.gid, s.rdev, s.blksize, s.ino, s.size, s.blocks, s.atimeMs, s.mtimeMs, s.ctimeMs];
}

export function existsSync(path: string): boolean {
  return Disk.atPath(path, p => sys.access(HERE, p, 0)) >= 0;
}

export function accessSync(path: string, mode: u32): void {
  at("access", path, p => sys.access(HERE, p, mode));
}

export function list(path: string): Disk.Listing {
  const found = Disk.toList(path, [""]);
  Disk.list(found, false, 1);
  tried(found.error, "scandir", path);
  return found;
}

export function readlinkSync(path: string): string {
  const room = new Uint8Array(4096);
  return Disk.textOf(
    room.subarray(
      0,
      at("readlink", path, p => sys.readLink(HERE, p, room)),
    ),
  );
}

export function realpathSync(path: string): string {
  const isPretended = pretence.isOn && Disk.atPath(path, p => (P.entryAt(P.placeOf(HERE, p)) === undefined ? 0 : 1)) === 1;
  const found = isPretended ? Disk.realPath(path) : fs.realpathSync(pretence.isOn && !path.startsWith("/") ? cwd() + "/" + path : path);
  if (typeof found === "number") throw errorOf(found, "lstat", path);
  return found;
}

export function ftruncateSync(fd: i32, length: int): void {
  const entry = P.pretended(fd)?.entry;
  if (entry == null) fs.ftruncateSync(fd, length);
  else tried(entry.resize(length), "ftruncate", "");
}

export function fsyncSync(fd: i32): void {
  if (!pretence.isOn) fs.fsyncSync(fd);
}

export function mkdirSync(path: string, mode: u32): void {
  at("mkdir", path, p => sys.makeDirectory(HERE, p, mode));
}

export function rmdirSync(path: string): void {
  at("rmdir", path, p => sys.removeDirectory(HERE, p, 0x200));
}

export function unlinkSync(path: string): void {
  at("unlink", path, p => sys.unlink(HERE, p, 0));
}

export function renameSync(from: string, to: string): void {
  atBoth("rename", from, to, (a, b) => sys.rename(HERE, a, HERE, b));
}

export function chmodSync(path: string, mode: i32): void {
  at("chmod", path, p => sys.changeModeOfPath(HERE, p, mode >>> 0));
}

/** In seconds */
export function utimesSync(path: string, read: number, written: number): void {
  if (!pretence.isOn) return fs.utimesSync(path, read, written);
  at("utime", path, p => P.change(P.placeOf(HERE, p), entry => entry.setTimes(read * 1000, written * 1000)));
}

export function linkSync(from: string, to: string): void {
  atBoth("link", from, to, (a, b) => sys.link(HERE, a, HERE, b, 0));
}

export function symlinkSync(target: string, path: string): void {
  atBoth("symlink", target, path, (a, b) => sys.symlink(a, HERE, b));
}

export function chdir(path: string): void {
  if (pretence.isOn) at("chdir", path, p => P.goTo(P.placeOf(HERE, p)));
  else process.chdir(path);
}

export function cwd(): string {
  if (pretence.directory === "") return process.cwd();
  const bytes = new Uint8Array(pretence.directory.length);
  storeLatin1(bytes, 0, pretence.directory);
  return Disk.textOf(bytes);
}
