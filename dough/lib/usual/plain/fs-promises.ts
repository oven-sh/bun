"use dough";
import { Copying } from "node:fs/raw";
import { EventEmitter } from "./events.ts";
import * as fs from "./fs-sync.ts";

export { constants } from "./fs-sync.ts";

const kFd = Symbol("kFd");

function mustGoOn(options) {
  if (options?.signal?.aborted) throw $$abortError(options.signal.reason);
}

async function writeParts(fd, parts, options) {
  for await (const part of parts) {
    mustGoOn(options);
    if (typeof part !== "string" && !ArrayBuffer.isView(part) && !(part instanceof ArrayBuffer)) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "write() expects a string, ArrayBufferView, or ArrayBuffer");
    await $$offThread(() => fs.writeFileSync(fd, part instanceof ArrayBuffer ? new Uint8Array(part) : part, options));
  }
}

const comesInParts = data => typeof data === "object" && data !== null && !ArrayBuffer.isView(data) && (Symbol.iterator in data || Symbol.asyncIterator in data);

export class FileHandle extends EventEmitter {
  constructor(fd) {
    super();
    this[kFd] = fd;
  }

  get fd() {
    return this[kFd];
  }

  async #using(syscall, run) {
    const fd = this[kFd];
    if (fd < 0) throw Object.assign(new Error("Bad file descriptor"), { code: "EBADF", name: "SystemError", syscall });
    return $$offThread(() => run(fd));
  }

  appendFile(data, options) {
    return this.#using("writeFile", fd => (comesInParts(data) ? writeParts(fd, data, options) : fs.appendFileSync(fd, data, options)));
  }

  writeFile(data, options) {
    return this.#using("writeFile", fd => (mustGoOn(options), comesInParts(data) ? writeParts(fd, data, options) : fs.writeFileSync(fd, data, options)));
  }

  readFile(options) {
    return this.#using("readFile", fd => (mustGoOn(options), fs.readFileSync(fd, options)));
  }

  read(into = {}, ...rest) {
    if (!ArrayBuffer.isView(into)) (rest = [into]), (into = into.buffer ?? Buffer.alloc(16384));
    return this.#using("read", fd => ({ buffer: into, bytesRead: fs.readSync(fd, into, ...rest) }));
  }

  write(data, ...rest) {
    return this.#using("write", fd => (data?.byteLength === 0 ? { __proto__: null, bytesWritten: 0, buffer: data } : { buffer: data, bytesWritten: fs.writeSync(fd, data, ...rest) }));
  }

  readv(buffers, position) {
    return this.#using("readv", fd => ({ bytesRead: fs.readvSync(fd, buffers, position), buffers }));
  }

  writev(buffers, position) {
    return this.#using("writev", fd => ({ bytesWritten: fs.writevSync(fd, buffers, position), buffers }));
  }

  chmod(mode) {
    return this.#using("fchmod", fd => fs.fchmodSync(fd, mode));
  }

  chown(user, group) {
    return this.#using("fchown", fd => fs.fchownSync(fd, user, group));
  }

  datasync() {
    return this.#using("fdatasync", fd => fs.fdatasyncSync(fd));
  }

  sync() {
    return this.#using("fsync", fd => fs.fsyncSync(fd));
  }

  stat(options) {
    return this.#using("fstat", fd => fs.fstatSync(fd, options));
  }

  truncate(length) {
    return this.#using("ftruncate", fd => fs.ftruncateSync(fd, length));
  }

  utimes(read, written) {
    return this.#using("futimes", fd => fs.futimesSync(fd, read, written));
  }

  close() {
    const fd = this[kFd];
    if (fd < 0) return Promise.resolve();
    this[kFd] = -1;
    const made = $$offThread(() => fs.closeSync(fd));
    this.emit("close");
    return made;
  }

  [Symbol.asyncDispose]() {
    return this.close();
  }
}

export function open(path, flags, mode) {
  return $$offThread(() => new FileHandle(fs.openSync(path, flags, mode)));
}

export async function readFile(path, options) {
  mustGoOn(options);
  return path instanceof FileHandle ? path.readFile(options) : $$offThread(() => fs.readFileSync(path, options));
}

async function put(path, data, options, flag, now) {
  mustGoOn(options);
  if (flag === "a" && comesInParts(data)) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", 'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView');
  if (path instanceof FileHandle) return path.writeFile(data, options);
  if (!comesInParts(data)) return $$offThread(() => now(path, data, options));
  const fd = fs.openSync(path, options?.flag ?? flag, options?.mode);
  try {
    await writeParts(fd, data, options);
  } finally {
    fs.closeSync(fd);
  }
}

export function writeFile(path, data, options) {
  return put(path, data, options, "w", fs.writeFileSync);
}

export function appendFile(path, data, options) {
  return put(path, data, options, "a", fs.appendFileSync);
}

export async function cp(from, to, options) {
  const work = new Copying(fs.pathNamed(from, "src"), fs.pathNamed(to, "dest"));
  for (let step = await $$offThread(() => work.next()); step !== undefined; step = work.next()) if (!options?.filter || (await options.filter(step.from, step.to))) work.copy(step, options);
}

export async function mkdtempDisposable(prefix, options) {
  const { path, remove } = await $$offThread(() => fs.mkdtempDisposableSync(prefix, options)), later = () => $$offThread(remove);
  return { __proto__: null, path, remove: later, [Symbol.asyncDispose]: later };
}

export function access(a, b) {
  return $$offThread(() => fs.accessSync(a, b) ?? null);
}

export function chmod(a, b) {
  return $$offThread(() => fs.chmodSync(a, b));
}

export function chown(a, b, c) {
  return $$offThread(() => fs.chownSync(a, b, c));
}

export function copyFile(a, b, c) {
  return $$offThread(() => fs.copyFileSync(a, b, c));
}

export function exists(a) {
  return $$offThread(() => fs.existsSync(a));
}

export function lchown(a, b, c) {
  return $$offThread(() => fs.lchownSync(a, b, c));
}

export function link(a, b) {
  return $$offThread(() => fs.linkSync(a, b));
}

export function lstat(a, b) {
  return $$offThread(() => fs.lstatSync(a, b));
}

export function lutimes(a, b, c) {
  return $$offThread(() => fs.lutimesSync(a, b, c));
}

export function mkdir(a, b) {
  return $$offThread(() => fs.mkdirSync(a, b));
}

export function mkdtemp(a, b) {
  return $$offThread(() => fs.mkdtempSync(a, b));
}

export function opendir(a, b) {
  return $$offThread(() => fs.opendirSync(a, b));
}

export function readdir(a, b) {
  return $$offThread(() => fs.readdirSync(a, b));
}

export function readlink(a, b) {
  return $$offThread(() => fs.readlinkSync(a, b));
}

export function realpath(a, b) {
  return $$offThread(() => fs.realpathSync.native(a, b));
}

export function rename(a, b) {
  return $$offThread(() => fs.renameSync(a, b));
}

export function rm(a, b) {
  return $$offThread(() => fs.rmSync(a, b));
}

export function rmdir(a, b) {
  return $$offThread(() => fs.rmdirSync(a, b));
}

export function stat(a, b) {
  return $$offThread(() => fs.statSync(a, b));
}

export function statfs(a, b) {
  return $$offThread(() => fs.statfsSync(a, b));
}

export function symlink(a, b, c) {
  return $$offThread(() => fs.symlinkSync(a, b, c));
}

export function truncate(a, b) {
  return $$offThread(() => fs.truncateSync(a, b));
}

export function unlink(a) {
  return $$offThread(() => fs.unlinkSync(a));
}

export function utimes(a, b, c) {
  return $$offThread(() => fs.utimesSync(a, b, c));
}

$$unlisted(FileHandle.prototype, "getAsyncId readLines readableWebStream createReadStream createWriteStream pull pullSync writer");
