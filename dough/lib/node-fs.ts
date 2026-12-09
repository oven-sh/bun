import * as C from "./calls.ts";
import * as P from "./primitives.ts";

const HERE = -100;
const NO_FOLLOW = 0x100;
const EMPTY_PATH = 0x1000;
const NOWHERE = Path.of("")!;

/** A descriptor that is closed exactly once. */
export class File implements Resource {
  private constructor(readonly fd: i32) {}

  static open(path: string, flags: i32, mode: i32): File {
    return new File(openSync(path, flags, mode));
  }

  static make(path: string): File {
    return new File($atPath("open", path, p => C.$makeFile(HERE, p, 0x800800c1, 0o666)));
  }

  /** 0 if it has none. */
  size(): int {
    const described = new BigInt64Array(18);
    return C.$describe(this.fd, NOWHERE, described, EMPTY_PATH) < 0 ? 0 : int(described[6]);
  }

  read(into: Uint8Array): int {
    return C.$read(this.fd, into);
  }

  [Symbol.dispose](this: Own<File>): void {
    C.$close(this.fd);
  }
}

export function openSync(path: string, flags: i32, mode: i32 = 0o666): i32 {
  return $isFresh($atPath("open", path, p => C.$open(HERE, p, flags >>> 0, mode >>> 0)));
}

/** A shadow can do this too, in its own directory. */
export function writeNewFile<T extends string | Uint8Array>(path: string, data: T): void {
  using file = File.make(path);
  $succeeded(typeof data === "string" ? $withUtf8(data, bytes => $writeAll(file.fd, bytes)) : $writeAll(file.fd, data), "write", "");
}

export function closeSync(fd: i32): void {
  check(!Descriptor.isOwned(fd));
  $succeeded(C.$close(fd), "close", "");
}

export function readSync(fd: i32, into: Uint8Array, offset: int, length: int, position: int | null): int {
  check(offset >= 0 && length >= 0 && offset + length <= into.length);
  const part = into.subarray(offset, offset + length);
  return $succeeded(position === null || position < 0 ? C.$read(fd, part) : C.$readAt(fd, part, position), "read", "");
}

export function writeSync(fd: i32, from: Uint8Array, offset: int, length: int, position: int | null): int {
  check(offset >= 0 && length >= 0 && offset + length <= from.length);
  const part = from.subarray(offset, offset + length);
  return $succeeded(position === null || position < 0 ? C.$write(fd, part) : C.$writeAt(fd, part, position), "write", "");
}

export function ftruncateSync(fd: i32, length: int): void {
  $succeeded(C.$resize(fd, length), "ftruncate", "");
}

export function fsyncSync(fd: i32): void {
  $succeeded(C.$flush(fd), "fsync", "");
}

function readBytes(path: string): Uint8Array {
  using file = File.open(path, 0, 0);
  let bytes = new Uint8Array(file.size());
  const more = new Uint8Array(64);
  for (let length = 0; ; ) {
    const isFull = length === bytes.length;
    const n = $succeeded(file.read(isFull ? more : bytes.subarray(length)), "read", "");
    if (n === 0) return isFull ? bytes : bytes.slice(0, length);
    if (isFull) {
      const larger = new Uint8Array(Math.max(length * 2, 4096));
      larger.set(bytes);
      larger.set(more, length);
      bytes = larger;
    }
    length += n;
  }
}

export function readFileSync(path: string, encoding?: "utf8") {
  return encoding === undefined ? readBytes(path) : $decodeUtf8(readBytes(path));
}

export function writeFileSync<T extends string | Uint8Array>(path: string, data: T): void {
  using file = File.open(path, 0o1101, 0o666);
  $succeeded(typeof data === "string" ? $withUtf8(data, bytes => $writeToFile(file.fd, bytes)) : $writeToFile(file.fd, data), "write", "");
}

export class Stats {
  readonly dev: number;
  readonly mode: i32;
  readonly nlink: number;
  readonly uid: number;
  readonly gid: number;
  readonly rdev: number;
  readonly blksize: number;
  readonly ino: number;
  readonly size: number;
  readonly blocks: number;
  readonly atimeMs: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;

  constructor(described: BigInt64Array) {
    this.dev = Number(wrapU64(described[0]));
    this.mode = int(described[3] & 0x7fffffffn);
    this.nlink = Number(described[2]);
    this.uid = Number((described[3] >> 32n) & 0xffffffffn);
    this.gid = Number(described[4] & 0xffffffffn);
    this.rdev = Number(wrapU64(described[5]));
    this.blksize = Number(described[7]);
    this.ino = Number(wrapU64(described[1]));
    this.size = Number(described[6]);
    this.blocks = Number(described[8]);
    this.atimeMs = Number(described[9]) * 1e3 + Number(described[10]) / 1e6;
    this.mtimeMs = Number(described[11]) * 1e3 + Number(described[12]) / 1e6;
    this.ctimeMs = Number(described[13]) * 1e3 + Number(described[14]) / 1e6;
  }

  isFile(): boolean {
    return (this.mode & 0o170000) === 0o100000;
  }

  isDirectory(): boolean {
    return (this.mode & 0o170000) === 0o40000;
  }

  isSymbolicLink(): boolean {
    return (this.mode & 0o170000) === 0o120000;
  }
}

function describe(call: string, path: string, flags: u32, throws: boolean): Stats | undefined {
  const described = new BigInt64Array(18);
  const result = $withPath(path, p => C.$describe(HERE, p, described, flags));
  if (!throws && (result === -2 || result === -20)) return undefined;
  $succeeded(result, call, path);
  return new Stats(described);
}

export function statSync(path: string, options: { readonly throwIfNoEntry: boolean }): Stats | undefined {
  return describe("stat", path, 0, options.throwIfNoEntry);
}

export function lstatSync(path: string, options: { readonly throwIfNoEntry: boolean }): Stats | undefined {
  return describe("lstat", path, NO_FOLLOW, options.throwIfNoEntry);
}

export function fstatSync(fd: i32): Stats {
  const described = new BigInt64Array(18);
  $succeeded(C.$describe(fd, NOWHERE, described, EMPTY_PATH), "fstat", "");
  return new Stats(described);
}

export function existsSync(path: string): boolean {
  return $withPath(path, p => C.$access(HERE, p, 0)) >= 0;
}

export function accessSync(path: string, mode: i32): void {
  $atPath("access", path, p => C.$access(HERE, p, mode >>> 0));
}

export class Dirent {
  constructor(
    readonly name: string,
    private readonly type: int,
  ) {}

  isFIFO(): boolean {
    return this.type === 1;
  }

  isCharacterDevice(): boolean {
    return this.type === 2;
  }

  isDirectory(): boolean {
    return this.type === 4;
  }

  isBlockDevice(): boolean {
    return this.type === 6;
  }

  isFile(): boolean {
    return this.type === 8;
  }

  isSymbolicLink(): boolean {
    return this.type === 10;
  }

  isSocket(): boolean {
    return this.type === 12;
  }
}

function openDirectory(path: string): File {
  try {
    return File.open(path, 0o200000, 0);
  } catch (e) {
    throw $failure((e as SystemError).errno, "scandir", path);
  }
}

export function readdirSync(path: string, options: { readonly withFileTypes: true }): Dirent[] {
  using directory = openDirectory(path);
  const all: Dirent[] = [];
  const bytes = new Uint8Array(32768);
  for (;;) {
    const n = $succeeded(C.$entries(directory.fd, bytes), "scandir", path);
    if (n === 0) return all;
    for (let at = 0; at < n; at += load16(bytes, at + 16)) {
      const name = $decodeUtf8(bytes.subarray(at + 19, bytes.indexOf(0, at + 19)));
      if (name === "." || name === "..") continue;
      const type = bytes[at + 18];
      all.push(new Dirent(name, type !== 0 ? type : (describe("lstat", path + "/" + name, NO_FOLLOW, false)?.mode ?? 0) >> 12));
    }
  }
}

export function mkdirSync(path: string, mode: i32): void {
  $atPath("mkdir", path, p => C.$makeDirectory(HERE, p, mode >>> 0));
}

export function rmdirSync(path: string): void {
  $atPath("rmdir", path, p => C.$unlink(HERE, p, 0x200));
}

export function unlinkSync(path: string): void {
  $atPath("unlink", path, p => C.$unlink(HERE, p, 0));
}

export function chmodSync(path: string, mode: i32): void {
  $atPath("chmod", path, p => C.$changeMode(HERE, p, mode >>> 0));
}

/** In seconds. */
export function utimesSync(path: string, read: number, written: number): void {
  const a = Math.floor(read);
  const m = Math.floor(written);
  const times = new BigInt64Array([i64(a), i64(((read - a) * 1e9) | 0), i64(m), i64(((written - m) * 1e9) | 0)]);
  $atPath("utime", path, p => C.$changeTimes(HERE, p, times));
}

function atPaths(call: string, from: string, to: string, use: (from: Path, to: Path) => int): void {
  const result = $withPath(from, a => $withPath(to, b => use(a, b)));
  if (result < 0) throw $failure(result, call, from, to);
}

export function renameSync(from: string, to: string): void {
  atPaths("rename", from, to, (a, b) => C.$rename(HERE, a, HERE, b));
}

export function linkSync(from: string, to: string): void {
  atPaths("link", from, to, (a, b) => C.$link(HERE, a, HERE, b));
}

export function symlinkSync(target: string, path: string): void {
  atPaths("symlink", target, path, (a, b) => C.$symlink(a, HERE, b));
}

export function readlinkSync(path: string): string {
  const out = new Uint8Array(4096);
  return $decodeUtf8(
    out.subarray(
      0,
      $atPath("readlink", path, p => C.$readLink(HERE, p, out)),
    ),
  );
}

/** As it has been called, where the system does not tell. Not for who outlives the process: it may have the number in it */
export function pathOfProgram(): string {
  const out = new Uint8Array(4096), length = $withPath("/proc/self/exe", p => C.$readLink(HERE, p, out));
  const path = $decodeUtf8(out.subarray(0, Math.max(length < 0 ? P.$argument(0, out) : length, 0)));
  return path.startsWith("/memfd:") ? "/proc/" + C.processNumber() + "/exe" : path;
}

export function realpathSync(path: string): string {
  const todo = (path.startsWith("/") ? path : process.cwd() + "/" + path).split("/").reverse();
  let done = "";
  let links = 0;
  while (todo.length > 0) {
    const part = todo.pop()!;
    if (part === "" || part === ".") continue;
    if (part === "..") {
      done = done.slice(0, Math.max(done.lastIndexOf("/"), 0));
      continue;
    }
    const next = done + "/" + part;
    if (!describe("lstat", next, NO_FOLLOW, true)!.isSymbolicLink()) {
      done = next;
      continue;
    }
    if (++links > 40) throw $failure(-40, "realpath", path);
    const target = readlinkSync(next);
    if (target.startsWith("/")) done = "";
    for (const p of target.split("/").reverse()) todo.push(p);
  }
  return done === "" ? "/" : done;
}

/** In place of the standard error */
export function complainTo(fd: i32): void {
  C.$duplicateTo(fd, 2);
}

/** A copy of the process goes on by itself, with nothing in place of all that is open, except for `kept`. */
export function afterwards(seconds: u8, body: () => void, ...kept: i32[]): void {
  apart(seconds, () => byItself(body, kept));
}

function byItself(body: () => void, kept: i32[]): void {
  C.$newSession();
  const nothing = openSync("/dev/null", 2);
  for (const open of readdirSync("/proc/self/fd", { withFileTypes: true })) if (!kept.includes(Number(open.name) | 0)) C.$duplicateTo(nothing, Number(open.name) | 0);
  body();
}

/** The same for a process that is about to end with `code`. If it can, it does so at once and leaves its memory, which then need not be copied. */
export function afterTheEnd(code: u8, seconds: u8, body: () => void, ...kept: i32[]): void {
  if ($fork(false, code) !== 0) return afterwards(seconds, body, ...kept);
  C.$alarm(seconds);
  byItself(body, kept);
  C.$exit(0);
}
