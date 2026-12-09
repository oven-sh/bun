// What bun_paths and bun_sys do, for paths in which each code unit is a byte.
import { Descriptor, latin1, Path } from "dough";
import * as sys from "../../sys/calls.ts";
import { joined } from "../../path/bytes.ts";
import { bytesOf } from "../../rust/bytes.ts";

export const enum E {
  PERM = 1,
  NOENT = 2,
  AGAIN = 11,
  EXIST = 17,
  XDEV = 18,
  NOTDIR = 20,
  ISDIR = 21,
  INVAL = 22,
  NOSPC = 28,
  NAMETOOLONG = 36,
  NOSYS = 38,
  LOOP = 40,
  NOTSUP = 95,
}

export const enum O {
  WRONLY = 1,
  RDWR = 2,
  CREAT = 0o100,
  TRUNC = 0o1000,
  APPEND = 0o2000,
  DIRECTORY = 0o200000,
  NOFOLLOW = 0o400000,
}

export const enum S {
  IFIFO = 0o10000,
  IFCHR = 0o20000,
  IFDIR = 0o40000,
  IFBLK = 0o60000,
  IFREG = 0o100000,
  IFLNK = 0o120000,
  IFSOCK = 0o140000,
  IFMT = 0o170000,
}

export class Failure {
  constructor(
    readonly errno: int,
    readonly path: string = "",
    readonly call: string = "open",
  ) {}
}

export function withoutTrailingSlash(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end--;
  return path.slice(0, end);
}

export function basename(path: string): string {
  const trimmed = withoutTrailingSlash(path);
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

export function dirname(path: string): string | null {
  const trimmed = withoutTrailingSlash(path);
  const at = trimmed.lastIndexOf("/");
  return at > 0 ? trimmed.slice(0, at) : at === 0 && trimmed.length > 1 ? "/" : null;
}

export const join = (a: string, b: string): string => latin1(joined(bytesOf(a), bytesOf(b)));
export const below = (path: string, name: string): string => (path.endsWith("/") || name === "" ? path : path + "/") + name;
export const resolve = (cwd: string, path: string): string => (path.startsWith("/") ? join(path, "") : join(cwd, path));

function withPath(path: string, use: (path: Path) => int): int {
  const made = Path.of(path, true);
  return made === null ? -E.INVAL : use(made);
}

const withBoth = (a: string, b: string, use: (a: Path, b: Path) => int): int => withPath(a, x => withPath(b, y => use(x, y)));

export function openAt(at: Descriptor, path: string, flags: u32, mode: u32 = 0): Descriptor | int {
  const made = Path.of(path, true);
  return made === null ? -E.INVAL : sys.openAt(at, made, flags, mode);
}

export function open(path: string, flags: u32): Descriptor | int {
  const made = Path.of(path, true);
  return made === null ? -E.INVAL : sys.open(-100, made, flags, 0);
}

export const duplicate = (fd: i32): Descriptor | int => sys.duplicate(fd, 1030, 3);
export const mkdirAt = (at: Descriptor, path: string, mode: u32): int => withPath(path, p => sys.makeDirectoryAt(at, p, mode));
export const unlinkAt = (at: Descriptor, path: string): int => withPath(path, p => sys.unlinkAt(at, p, 0));
export const rmdirAt = (at: Descriptor, path: string): int => withPath(path, p => sys.unlinkAt(at, p, 0x200));
export const symlinkAt = (to: string, at: Descriptor, path: string): int => withBoth(to, path, (a, b) => sys.symlinkAt(a, at, b));

export function changeTimesAt(at: Descriptor, path: string, times: BigInt64Array): int {
  return withPath(path, p => sys.changeTimesAt(at, p, times));
}

export function renameAt(at: Descriptor, from: string, also: Descriptor, to: string, replaces: boolean): int {
  return withBoth(from, to, (a, b) => sys.renameAt(at, a, also, b, replaces ? 0 : 1));
}

export function readLinkAt(at: Descriptor, path: string): string | int {
  const into = new Uint8Array(4096);
  const n = withPath(path, p => sys.readLinkAt(at, p, into));
  return n < 0 ? n : n >= into.length ? -E.NAMETOOLONG : latin1(into.subarray(0, n));
}

export class Stat implements Value {
  constructor(
    readonly dev: i64,
    readonly ino: i64,
    readonly links: i64,
    readonly mode: u32,
    readonly user: u32,
    readonly group: u32,
    readonly size: i64,
    readonly modified: i64,
  ) {}

  is(type: S): boolean {
    return (this.mode & S.IFMT) === type;
  }

  isSame(other: Stat): boolean {
    return this.dev === other.dev && this.ino === other.ino;
  }
}

const fields = new BigInt64Array(18);
const low = (n: i64): u32 => Number(n & 0xffffffffn) >>> 0;

function described(result: int): Stat | int {
  if (result < 0) return result;
  return new Stat(fields[0], fields[1], fields[2], low(fields[3]), low(fields[3] >> 32n), low(fields[4]), fields[6], fields[11]);
}

export const stat = (fd: Descriptor): Stat | int => described(sys.describe(fd, fields));
export const statAt = (at: Descriptor, path: string): Stat | int => described(withPath(path, p => sys.describeAt(at, p, fields, 0)));
export const lstatAt = (at: Descriptor, path: string): Stat | int => described(withPath(path, p => sys.describeAt(at, p, fields, 0x100)));

export function copyContents(from: Descriptor, to: Descriptor): int {
  const chunk = new Uint8Array(65536);
  for (;;) {
    const n = sys.read(from, chunk);
    if (n <= 0) return n;
    for (let at = 0; at < n;) {
      const written = sys.write(to, chunk.subarray(at, n));
      if (written < 0) return written;
      at += written;
    }
  }
}
