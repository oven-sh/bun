// What plain/fs.ts stands on. It has looked at the arguments.
import { sys } from "dough";
import * as fs from "../node-fs.ts";
import { Buffer } from "./bytes.ts";
import { $bytesIn, $describedAt, $describedOpen, $deviceIn } from "./node-fs.ts";

export { accessSync, chmodSync, existsSync, linkSync, mkdirSync, openSync, readlinkSync, realpathSync, renameSync, rmdirSync, symlinkSync, unlinkSync } from "../node-fs.ts";
export { closeSync } from "../node-fs.ts";
export { mkdtempSync } from "./node-fs.ts";
export { Copying } from "./fs-copying.ts";

type List = Gc<unknown[]>;

export function read(fd: i32, into: Buffer, position: number): number {
  return fs.readSync(fd, into.$items, 0, into.length, position < 0 ? null : int(position));
}

export function write(fd: i32, from: Buffer, position: number): number {
  return fs.writeSync(fd, from.$items, 0, from.length, position < 0 ? null : int(position));
}

export function writeAll(fd: i32, from: Buffer): void {
  $succeeded($writeToFile(fd, from.$items), "write", "");
}

export function allOfFile(path: string): Buffer {
  return Buffer.$of($bytesIn(path));
}

export function allOfDescriptor(fd: i32): Buffer {
  return Buffer.$of($bytesIn(fd));
}

/** As `Stats` has them, the times as seconds and nanoseconds */
function listed(d: BigInt64Array): List {
  const all: List = [$deviceIn(d[17]), Number(d[4]), Number((d[3] >> 32n) & 0xffffn), Number(d[2] & 0xffffffffn), Number((d[2] >> 32n) & 0xffffffffn), Number(d[3] & 0xffffffffn)];
  all.push($deviceIn(d[16]), Number(d[5]), Number((d[0] >> 32n) & 0xffffffffn), Number(d[6]));
  for (const at of [8, 14, 12, 10]) all.push(Number(d[at]), Number(d[at + 1] & 0xffffffffn));
  return all;
}

export function describe(call: string, path: string, throws: boolean): List | null {
  const described = $describedAt(call, path, throws);
  return described === undefined ? null : listed(described);
}

export function describeOpen(fd: i32): List {
  return listed($describedOpen(fd));
}

export function describeSystem(path: string): List {
  const described = new BigInt64Array(15), all: List = [];
  $atPath("statfs", path, p => sys.describeSystemAt(p, described));
  for (const at of [0, 1, 9, 2, 3, 4, 5, 6]) all.push(Number(described[at]));
  return all;
}

/** Names, and after each its type */
export function entries(path: string): List {
  const all: List = [];
  for (const it of fs.readdirSync(path, { withFileTypes: true })) {
    all.push(it.name, it.isFile() ? 1 : it.isDirectory() ? 2 : it.isSymbolicLink() ? 3 : it.isFIFO() ? 4 : it.isSocket() ? 5 : it.isCharacterDevice() ? 6 : it.isBlockDevice() ? 7 : 0);
  }
  return all;
}

export class Moment {
  constructor(
    readonly seconds: number,
    readonly nanoseconds: number,
  ) {}
}

export function momentAfter(time: number, perSecond: number): Moment {
  const seconds = Math.floor(time / perSecond);
  return new Moment(seconds, ((time - seconds * perSecond) * (1e9 / perSecond)) | 0);
}

function times(read: Moment, written: Moment): BigInt64Array {
  return new BigInt64Array([i64(read.seconds), i64(read.nanoseconds), i64(written.seconds), i64(written.nanoseconds)]);
}

export function changeTimes(call: string, path: string, read: Moment, written: Moment): void {
  const both = times(read, written);
  $atPath(call, path, p => sys.changeTimes(-100, p, both, call === "lutime" ? 0x100 : 0));
}

export function changeTimesOf(fd: i32, read: Moment, written: Moment): void {
  $succeeded(sys.changeTimesOf(fd, 0, times(read, written), 0), "futime", "");
}

export function changeModeOf(fd: i32, mode: number): void {
  $succeeded(sys.changeModeOf(fd, mode >>> 0), "fchmod", "");
}

export function changeOwner(call: string, path: string, user: number, group: number): void {
  $atPath(call, path, p => sys.changeOwner(-100, p, user >>> 0, group >>> 0, call === "lchown" ? 0x100 : 0));
}

export function changeOwnerOf(fd: i32, user: number, group: number): void {
  $succeeded(sys.changeOwnerOf(fd, user | 0, group | 0), "fchown", "");
}

export function resize(path: string, length: number): void {
  $atPath("truncate", path, p => sys.resizeAt(p, int(length)));
}

export function resizeOpen(fd: i32, length: number): void {
  $succeeded(sys.resizeNumber(fd, int(length)), "ftruncate", "");
}

export function flush(fd: i32, isWhole: boolean): void {
  $succeeded(isWhole ? sys.flushNumber(fd) : sys.flushData(fd), isWhole ? "fsync" : "fdatasync", "");
}

export function failure(errno: number, call: string, path: string, dest?: string): Error {
  return $failure(errno | 0, call, path, dest);
}
