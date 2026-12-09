import { Copying, verdictOn } from "./fs-copying.ts";
import * as fs from "./node-fs.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError } from "./coded.ts";
import { $offThread } from "./timers.ts";
import { ArrayBuffer } from "./typed.ts";

export { constants } from "./node-fs.ts";

export function readFile<O>(path, options?: Own<O>) {
  if ($fits<FileHandle>(path)) return path.readFile(options);
  return $offThread(() => (fs.$heed(options), fs.readFileSync(path, options)));
}

function comesInParts(data) {
  if ($isDynamic(data)) return typeof data === "object" && data !== null && !ArrayBuffer.isView(data) && ("@@asyncIterator" in data || "@@iterator" in data);
  return $kindOf(data) === $Kind.List || $kindOf(data) === $Kind.Set || $hasMember(data, "$next") || $hasMember(data, "@@asyncIterator") || (($kindOf(data) === $Kind.Instance || $kindOf(data) === $Kind.Object) && $hasMember(data, "@@iterator"));
}

async function writeParts<D, O>(fd: i32, parts: Own<D>, options: Own<O>): Promise<void> {
  const it = $$asyncIterator(parts);
  for (let step = await it.next(); !step.done; step = await it.next()) {
    const part = step.value;
    try {
      if ($isDynamic(part)) check(typeof part === "string" || ArrayBuffer.isView(part));
      await $offThread(() => (fs.$heed(options), fs.writeFileSync(fd, part, options)));
    } catch (e) {
      try {
        await $$closed(it);
      } catch {}
      throw e;
    }
  }
}

async function writeInParts<D, O>(path, parts: Own<D>, options: Own<O>): Promise<void> {
  const fd = fs.openSync(path, fs.$option(options, "flag") ?? "w", fs.$option(options, "mode"));
  try {
    await writeParts(fd, parts, options);
  } finally {
    fs.closeSync(fd);
  }
}

export function writeFile<D, O>(path, data: Own<D>, options?: Own<O>) {
  if ($fits<FileHandle>(path)) return path.writeFile(data, options);
  if (comesInParts(data)) return writeInParts(path, data, options);
  return $offThread(() => (fs.$heed(options), fs.writeFileSync(path, data, options)));
}

export function appendFile<D, O>(path, data: Own<D>, options?: Own<O>) {
  if (!$isDynamic(data) && comesInParts(data)) $leaveClosed("This is there for programs without types");
  if ($fits<FileHandle>(path)) return path.appendFile(data, options);
  return $offThread(() => (fs.$heed(options), fs.appendFileSync(path, data, options)));
}

export function utimes(path, read, written) {
  return $offThread(() => fs.utimesSync(path, read, written));
}

export function lutimes(path, read, written) {
  return $offThread(() => fs.lutimesSync(path, read, written));
}

export function opendir<O>(path, options?: Own<O>) {
  return $offThread(() => fs.opendirSync(path, options));
}

export function copyFile(from, to, mode?) {
  return $offThread(() => fs.copyFileSync(from, to, mode));
}

export async function cp<S, D, O>(src: Own<S>, dest: Own<D>, options?: Own<O>): Promise<void> {
  const work = new Copying(fs.$pathNamed(src, "src"), fs.$pathNamed(dest, "dest"));
  for (let step = await $offThread(() => work.next()); step !== undefined; step = work.next()) if (await verdictOn(step, options)) work.copy(step, options);
}

export function chown(path, user, group) {
  return $offThread(() => fs.chownSync(path, user, group));
}

export function lchown(path, user, group) {
  return $offThread(() => fs.lchownSync(path, user, group));
}

export function statfs<O>(path, options?: Own<O>) {
  return $offThread(() => fs.statfsSync(path, options));
}

export function exists(path) {
  return $offThread(() => fs.existsSync(path));
}

export function access(path, mode?) {
  return $offThread(() => fs.accessSync(path, mode));
}

export function stat<O>(path, options?: Own<O>) {
  return $offThread(() => fs.statSync(path, options));
}

export function lstat<O>(path, options?: Own<O>) {
  return $offThread(() => fs.lstatSync(path, options));
}

export function readdir<O>(path, options?: Own<O>) {
  return $offThread(() => fs.readdirSync(path, options));
}

export function mkdir<O>(path, options?: Own<O>) {
  return $offThread(() => fs.mkdirSync(path, options));
}

export function mkdtemp<O>(prefix, options?: Own<O>) {
  return $offThread(() => fs.mkdtempSync(prefix, options));
}

export function rm<O>(path, options?: Own<O>) {
  return $offThread(() => fs.rmSync(path, options));
}

export function rmdir<O>(path, options?: Own<O>) {
  return $offThread(() => fs.rmdirSync(path, options));
}

export function unlink(path) {
  return $offThread(() => fs.unlinkSync(path));
}

export function rename(from, to) {
  return $offThread(() => fs.renameSync(from, to));
}

export function realpath<O>(path, options?: Own<O>) {
  return $offThread(() => fs.$realPath(path, options, "realpath"));
}

export function readlink<O>(path, options?: Own<O>) {
  return $offThread(() => fs.readlinkSync(path, options));
}

export function chmod(path, mode) {
  return $offThread(() => fs.chmodSync(path, mode));
}

export function symlink(target, path, type?) {
  return $offThread(() => fs.symlinkSync(target, path, type));
}

export function link(from, to) {
  return $offThread(() => fs.linkSync(from, to));
}

export function truncate(path, length?) {
  return $offThread(() => fs.truncateSync(path, length));
}

class Closed extends $CodedError {
  constructor(public syscall: string) {
    super("EBADF", "Bad file descriptor");
  }

  $kind(): string {
    return "SystemError";
  }
}

export class FileHandle {
  constructor(private number: i32) {}

  get fd(): i32 {
    return this.number;
  }

  private using(what: string, run) {
    const fd = this.number;
    return $offThread(() => {
      if (fd < 0) throw new Closed(what);
      return run(fd);
    });
  }

  read<I, O>(into?: Own<I>, offset?: Own<O>, length?, position?) {
    if (into === undefined) return this.read(Buffer.alloc(16384));
    if ($kindOf(into) === $Kind.Object || $kindOf(into) === $Kind.Record) return "buffer" in into ? this.read(into.buffer, into) : this.read(Buffer.alloc(16384), into);
    return this.using("read", fd => wasRead(fs.readSync(fd, into, offset, length, position), into));
  }

  write(data, offset?, length?, position?) {
    return this.using("write", fd => wasWritten(fs.writeSync(fd, data, offset, length, position), data));
  }

  readv<L>(buffers: Own<L>, position?) {
    return this.using("readv", fd => wereRead(fs.readvSync(fd, buffers, position), buffers));
  }

  writev<L>(buffers: Own<L>, position?) {
    return this.using("writev", fd => wereWritten(fs.writevSync(fd, buffers, position), buffers));
  }

  readFile<O>(options?: Own<O>) {
    return this.using("readFile", fd => (fs.$heed(options), fs.readFileSync(fd, options)));
  }

  writeFile<D, O>(data: Own<D>, options?: Own<O>) {
    if (comesInParts(data) && this.number >= 0) return writeParts(this.number, data, options);
    return this.using("writeFile", fd => (fs.$heed(options), comesInParts(data) ? undefined : fs.writeFileSync(fd, data, options)));
  }

  appendFile<D, O>(data: Own<D>, options?: Own<O>) {
    if (comesInParts(data) && this.number >= 0) return writeParts(this.number, data, options);
    return this.using("appendFile", fd => (fs.$heed(options), comesInParts(data) ? undefined : fs.appendFileSync(fd, data, options)));
  }

  stat<O>(options?: Own<O>) {
    return this.using("fstat", fd => fs.fstatSync(fd, options));
  }

  truncate(length?) {
    return this.using("ftruncate", fd => fs.ftruncateSync(fd, length));
  }

  sync() {
    return this.using("fsync", fd => fs.fsyncSync(fd));
  }

  datasync() {
    return this.using("fdatasync", fd => fs.fdatasyncSync(fd));
  }

  chmod(mode) {
    return this.using("fchmod", fd => fs.fchmodSync(fd, mode));
  }

  chown(user: number, group: number) {
    return this.using("fchown", fd => fs.fchownSync(fd, user, group));
  }

  utimes(read, written) {
    return this.using("futimes", fd => fs.futimesSync(fd, read, written));
  }

  close(): Promise<void> {
    const fd = this.number;
    this.number = -1;
    return fd < 0 ? Promise.resolve() : $offThread(() => fs.closeSync(fd));
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

function wasRead<B extends Copy>(bytesRead: number, buffer: B): $Placed<{ buffer: B; bytesRead: number }> {
  return { buffer, bytesRead };
}

function wasWritten<B extends Copy>(bytesWritten: number, buffer: B): $Placed<{ buffer: B; bytesWritten: number }> {
  check(typeof buffer === "string" || buffer.length > 0);
  return { buffer, bytesWritten };
}

function wereRead(bytesRead: number, buffers: unknown): $Placed<{ bytesRead: number; buffers: unknown }> {
  return { bytesRead, buffers };
}

function wereWritten(bytesWritten: number, buffers: unknown): $Placed<{ bytesWritten: number; buffers: unknown }> {
  return { bytesWritten, buffers };
}

export function open(path, flags?, mode?): Promise<FileHandle> {
  return $offThread(() => new FileHandle(fs.openSync(path, flags, mode)));
}

class Passing {
  readonly remove: () => Promise<void>;

  constructor(
    readonly path: string,
    remove: Own<() => void>,
  ) {
    this.remove = () => $offThread(remove);
  }

  private $hasMore(): void {}

  [Symbol.asyncDispose](): Promise<void> {
    return this.remove();
  }
}

export function mkdtempDisposable<O>(prefix, options?: Own<O>): Promise<Passing> {
  return $offThread(() => fs.mkdtempDisposableSync(prefix, options)).then(made => new Passing(made.path, made.remove));
}
