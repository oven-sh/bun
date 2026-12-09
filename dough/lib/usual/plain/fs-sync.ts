"use dough";
import * as raw from "node:fs/raw";
import { dirname, join, normalize, resolve } from "typed:path";

export const constants = {
  __proto__: null, UV_FS_SYMLINK_DIR: 1, UV_FS_SYMLINK_JUNCTION: 2, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, UV_DIRENT_UNKNOWN: 0, UV_DIRENT_FILE: 1, UV_DIRENT_DIR: 2, UV_DIRENT_LINK: 3, UV_DIRENT_FIFO: 4,
  UV_DIRENT_SOCKET: 5, UV_DIRENT_CHAR: 6, UV_DIRENT_BLOCK: 7, S_IFMT: 61440, S_IFREG: 32768, S_IFDIR: 16384, S_IFCHR: 8192, S_IFBLK: 24576, S_IFIFO: 4096, S_IFLNK: 40960, S_IFSOCK: 49152, O_CREAT: 64,
  O_EXCL: 128, UV_FS_O_FILEMAP: 0, O_NOCTTY: 256, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOATIME: 262144, O_NOFOLLOW: 131072, O_SYNC: 1052672, O_DSYNC: 4096, O_DIRECT: 16384,
  O_NONBLOCK: 2048, S_IRWXU: 448, S_IRUSR: 256, S_IWUSR: 128, S_IXUSR: 64, S_IRWXG: 56, S_IRGRP: 32, S_IWGRP: 16, S_IXGRP: 8, S_IRWXO: 7, S_IROTH: 4, S_IWOTH: 2, S_IXOTH: 1, F_OK: 0, R_OK: 4,
  W_OK: 2, X_OK: 1, UV_FS_COPYFILE_EXCL: 1, COPYFILE_EXCL: 1, UV_FS_COPYFILE_FICLONE: 2, COPYFILE_FICLONE: 2, UV_FS_COPYFILE_FICLONE_FORCE: 4, COPYFILE_FICLONE_FORCE: 4,
  EXTENSIONLESS_FORMAT_JAVASCRIPT: 0, EXTENSIONLESS_FORMAT_WASM: 1,
};
export const F_OK = 0, R_OK = 4, W_OK = 2, X_OK = 1;

// ── arguments ──

const ofWrongType = message => $$coded("TypeError", "ERR_INVALID_ARG_TYPE", message), ofWrongValue = message => $$coded("TypeError", "ERR_INVALID_ARG_VALUE", message);

function textOfPath(x) {
  if (x instanceof URL) {
    if (x.protocol !== "file:") throw $$coded("TypeError", "ERR_INVALID_URL_SCHEME", 'URL must be a non-empty "file:" path');
    x = decodeURIComponent(x.pathname);
  } else if (x instanceof Uint8Array) x = Buffer.from(x).toString();
  if (typeof x !== "string") return null;
  if (x.includes("\0")) throw ofWrongValue(`The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received ${JSON.stringify(x)}`);
  return x;
}

export function pathOf(x, name = "path") {
  const text = textOfPath(x);
  if (text === null) throw ofWrongType(name + " must be a string or TypedArray");
  return text;
}

function whole(name, x, least, most) {
  if (typeof x !== "number") $$mustBe(name, "of type number", x);
  if (!Number.isInteger(x)) $$isOutOfRange(name, "an integer", x);
  if (x < least || x > most) $$isOutOfRange(name, `>= ${least} && <= ${most}`, x);
  return x;
}

export function fdOf(x) {
  return whole("fd", x, 0, 2147483647);
}

export function pathOrFd(x) {
  const it = typeof x === "number" ? fdOf(x) : textOfPath(x);
  if (it === null) throw ofWrongType("path must be a string or a file descriptor");
  return it;
}

function modeOf(x, otherwise) {
  if (x == null && otherwise !== undefined) return otherwise;
  if (typeof x !== "string") return whole("mode", x, 0, 4294967295);
  if (x === "" || [...x].some(c => c < "0" || c > "7")) throw ofWrongValue(`The argument 'mode' must be a 32-bit unsigned integer or an octal string. Received ${$$inspected(x)}`);
  return parseInt(x, 8);
}

const FLAGS = { r: 0, rs: 1052672, "r+": 2, "rs+": 1052674, w: 577, wx: 705, "w+": 578, "wx+": 706, a: 1089, ax: 1217, as: 1053761, "a+": 1090, "ax+": 1218, "as+": 1053762 };

function flagsOf(x, otherwise) {
  if (typeof x === "number") return whole("flags", x, -(2 ** 31), 2 ** 31 - 1) | 0o2000000;
  const name = x ?? otherwise, flags = FLAGS["sx".includes(name[0]) ? name[1] + name[0] + name.slice(2) : name];
  if (typeof flags !== "number") throw ofWrongValue(`The argument 'flags' is invalid. Received ${$$inspected(x)}`);
  return flags | 0o2000000;
}

const areFlags = (options, ...names) => names.every(name => options?.[name] === undefined || typeof options[name] === "boolean");

function mustBeMode(mode) {
  if (mode != null && !(mode >= 0 && mode <= 7)) throw $$coded("RangeError", "ERR_OUT_OF_RANGE", "mode is out of range: >= 0 and <= 7");
}

export function optionsOf(x) {
  const options = typeof x === "string" ? { encoding: x } : typeof x === "object" && x !== null ? x : {};
  $$check(options.encoding !== "" && areFlags(options, "recursive", "withFileTypes", "flush"));
  if (options.encoding != null && options.encoding !== "buffer" && !Buffer.isEncoding(options.encoding)) throw ofWrongValue(`encoding '${options.encoding}' is an invalid encoding`);
  return options;
}

export function viewOf(x) {
  return x instanceof Buffer ? x : Buffer.from(x.buffer, x.byteOffset, x.byteLength);
}

export function bytesOf(data, encoding) {
  if (typeof data === "string") return Buffer.from(data, encoding ?? "utf8");
  if (ArrayBuffer.isView(data)) return viewOf(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  throw ofWrongType('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView');
}

function spelled(name, encoding) {
  return encoding === "buffer" ? Buffer.from(name) : encoding == null || encoding === "utf8" || encoding === "utf-8" ? name : Buffer.from(name).toString(encoding);
}

function momentOf(name, x) {
  if (x instanceof Date) return raw.momentAfter(x.getTime(), 1000);
  if (typeof x === "string" && Number(x) === Number(x)) return raw.momentAfter(Number(x), 1);
  if (typeof x !== "number" || !Number.isFinite(x)) throw ofWrongType(name + " must be a number or a Date");
  return raw.momentAfter(x < 0 ? Date.now() / 1000 : x, 1);
}

function placeOf(x) {
  return typeof x === "bigint" ? Number(x) : typeof x === "number" ? x : -1;
}

function about(fd, run) {
  try {
    return run(fdOf(fd));
  } catch (e) {
    if (e.code === "EBADF") e.fd = fd;
    throw e;
  }
}

function again(e, call, path, dest) {
  return typeof e.errno === "number" ? raw.failure(e.errno, call, path, dest) : e;
}

export function systemError(code, prefix, info) {
  const made = $$coded("Error", code, `${prefix}: ${info.syscall} returned ${info.code} (${info.message}) ${info.path}`);
  return Object.assign(made, { name: "SystemError", info, errno: info.errno, syscall: info.syscall, path: info.path });
}

// ── what describes files ──

function askers(kindOf) {
  return {
    isBlockDevice() {
      return kindOf(this) === 6;
    },
    isCharacterDevice() {
      return kindOf(this) === 2;
    },
    isDirectory() {
      return kindOf(this) === 4;
    },
    isFIFO() {
      return kindOf(this) === 1;
    },
    isFile() {
      return kindOf(this) === 8;
    },
    isSocket() {
      return kindOf(this) === 12;
    },
    isSymbolicLink() {
      return kindOf(this) === 10;
    },
  };
}

function describes(made, name) {
  const proto = (made.prototype = askers(it => (Number(it.mode) >> 12) & 15));
  for (const time of ["atime", "mtime", "ctime", "birthtime"]) {
    const keep = (it, value) => Object.defineProperty(it, time, { value, writable: true, enumerable: true, configurable: true })[time];
    Object.defineProperty(proto, time, {
      get() {
        return keep(this, new Date(Number(this[time + "Ms"])));
      },
      set(value) {
        keep(this, value);
      },
      enumerable: true,
      configurable: true,
    });
  }
  Object.defineProperties(proto, { constructor: { value: made, writable: true, configurable: true }, [Symbol.toStringTag]: { value: name, configurable: true } });
}

export function Stats() {}
function BigIntStats() {}
describes(Stats, "Stats");
describes(BigIntStats, "BigIntStats");
const FIELDS = ["dev", "ino", "mode", "nlink", "uid", "gid", "rdev", "size", "blksize", "blocks"], TIMES = ["atime", "mtime", "ctime", "birthtime"];

export function statsOf(all, options) {
  if (all === null) return undefined;
  const isBig = options?.bigint === true, made = isBig ? new BigIntStats() : new Stats();
  FIELDS.forEach((name, i) => (made[name] = isBig ? BigInt(all[i]) : all[i]));
  TIMES.forEach((name, i) => (made[name + "Ms"] = isBig ? BigInt(all[10 + 2 * i] * 1e3 + Math.floor(all[11 + 2 * i] / 1e6)) : all[10 + 2 * i] * 1e3 + all[11 + 2 * i] / 1e6));
  if (isBig) TIMES.forEach((name, i) => (made[name + "Ns"] = BigInt(all[10 + 2 * i]) * 1000000000n + BigInt(all[11 + 2 * i])));
  return made;
}

const kinds = new WeakMap();

export function Dirent(name, kind, path) {
  this.name = name;
  this.parentPath = this.path = path;
  kinds.set(this, kind);
}
Dirent.prototype = askers(it => [0, 8, 4, 10, 1, 12, 2, 6][kinds.get(it)]);
Object.defineProperties(Dirent.prototype, { constructor: { value: Dirent, writable: true, configurable: true }, [Symbol.toStringTag]: { value: "Dirent", configurable: true } });

export function statSync(path, options) {
  return statsOf(raw.describe("stat", pathOf(path), options?.throwIfNoEntry !== false), options);
}

export function lstatSync(path, options) {
  return statsOf(raw.describe("lstat", pathOf(path), options?.throwIfNoEntry !== false), options);
}

export function fstatSync(fd, options) {
  return statsOf(about(fd, it => raw.describeOpen(it)), options);
}

let aboveSystems;

export function statfsSync(path, options) {
  const all = raw.describeSystem(pathOf(path));
  const above = (aboveSystems ??= Object.defineProperty({}, Symbol.toStringTag, { value: "StatFs", configurable: true }));
  return Object.setPrototypeOf(Object.fromEntries(["type", "bsize", "frsize", "blocks", "bfree", "bavail", "files", "ffree"].map((name, i) => [name, options?.bigint ? BigInt(all[i]) : all[i]])), above);
}

export function existsSync(path) {
  try {
    return raw.existsSync(pathOf(path));
  } catch {
    return false;
  }
}

export function accessSync(path, mode) {
  path = pathOf(path);
  mustBeMode(mode);
  raw.accessSync(path, mode ?? 0);
  return null;
}

// ── descriptors ──

export function openSync(path, flags, mode) {
  return raw.openSync(pathOf(path), flagsOf(flags, "r"), modeOf(mode, 0o666));
}

export function closeSync(fd) {
  about(fd, it => raw.closeSync(it));
}

export function readSync(fd, into, offset, length, position) {
  if (!ArrayBuffer.isView(into)) $$mustBe("buffer", "an instance of Buffer, TypedArray, or DataView", into);
  if (typeof offset === "object" && offset !== null) ({ offset, length, position } = offset);
  offset = whole("offset", offset ?? 0, 0, Number.MAX_SAFE_INTEGER);
  length ??= into.byteLength - offset;
  if (typeof length === "number" && !Number.isInteger(length)) $$isOutOfRange("length", "an integer", length);
  if (length < 0) $$isOutOfRange("length", ">= 0", length);
  if (typeof position === "number") whole("position", position, -1, Number.MAX_SAFE_INTEGER);
  if (length === 0) return 0;
  if (into.byteLength === 0) throw ofWrongValue("The argument 'buffer' is empty and cannot be written.");
  if (offset + length > into.byteLength) $$isOutOfRange("length", "<= " + Math.max(into.byteLength - offset, 0), length);
  return about(fd, it => raw.read(it, viewOf(into).subarray(offset, offset + length), placeOf(position)));
}

export function writeSync(fd, data, offset, length, position) {
  if (typeof data === "string") $$check(length !== "hex" || data.length % 2 === 0);
  if (typeof data === "string") return about(fd, it => raw.write(it, Buffer.from(data, length ?? "utf8"), placeOf(offset)));
  if (!ArrayBuffer.isView(data)) $$mustBe("buffer", "of type string or an instance of Buffer, TypedArray, or DataView", data);
  if (typeof offset === "object" && offset !== null) ({ offset, length, position } = offset);
  offset = whole("offset", offset ?? 0, 0, Number.MAX_SAFE_INTEGER);
  if (offset > data.byteLength) $$isOutOfRange("offset", "<= " + data.byteLength, offset);
  length ??= data.byteLength - offset;
  if (length < 0 || offset + length > data.byteLength) $$isOutOfRange("length", ">= 0 and <= " + (data.byteLength - offset), length);
  return about(fd, it => raw.write(it, viewOf(data).subarray(offset, offset + length), placeOf(position)));
}

function inTurn(all, position, one) {
  let total = 0;
  if (!Array.isArray(all) || !all.every(it => ArrayBuffer.isView(it))) throw $$check(Array.isArray(all)), ofWrongType("Expected ArrayBufferView[]");
  for (const each of all) {
    const count = one(each, placeOf(position) < 0 ? null : placeOf(position) + total);
    total += count;
    if (count < each.byteLength) break;
  }
  return total;
}

export function readvSync(fd, all, position) {
  return inTurn(all, position, (into, at) => readSync(fd, into, 0, into.byteLength, at));
}

export function writevSync(fd, all, position) {
  return inTurn(all, position, (from, at) => writeSync(fd, from, 0, from.byteLength, at));
}

export function fsyncSync(fd) {
  about(fd, it => raw.flush(it, true));
}

export function fdatasyncSync(fd) {
  about(fd, it => raw.flush(it, false));
}

function lengthOf(x) {
  if (x != null && typeof x !== "number") $$mustBe("len", "of type number", x);
  return Math.max(x ?? 0, 0);
}

export function ftruncateSync(fd, length) {
  about(fd, it => raw.resizeOpen(it, lengthOf(length)));
}

export function truncateSync(path, length) {
  if (typeof path === "number") ftruncateSync(path, length);
  else raw.resize(pathOf(path), lengthOf(length));
}

export function fchmodSync(fd, mode) {
  about(fd, it => raw.changeModeOf(it, modeOf(mode)));
}

export function fchownSync(fd, user, group) {
  about(fd, it => raw.changeOwnerOf(it, whole("uid", user, -1, 4294967295), whole("gid", group, -1, 4294967295)));
}

export function futimesSync(fd, read, written) {
  about(fd, it => raw.changeTimesOf(it, momentOf("atime", read), momentOf("mtime", written)));
}

// ── whole files ──

function withOpen(path, flags, mode, use) {
  const fd = raw.openSync(path, flags, mode);
  try {
    return use(fd);
  } finally {
    raw.closeSync(fd);
  }
}

export function readFileSync(path, options) {
  const from = pathOrFd(path), { encoding, flag } = optionsOf(options);
  const bytes = typeof from === "number" ? about(from, it => raw.allOfDescriptor(it)) : flag == null ? raw.allOfFile(from) : withOpen(from, flagsOf(flag), 0o666, fd => raw.allOfDescriptor(fd));
  return encoding == null || encoding === "buffer" ? bytes : bytes.toString(encoding);
}

function put(path, data, given, flag) {
  const to = pathOrFd(path), options = optionsOf(given), bytes = bytesOf(data, options.encoding);
  if (typeof to === "number") return void about(to, it => raw.writeAll(it, bytes));
  withOpen(to, flagsOf(options.flag, flag), modeOf(options.mode, 0o666), fd => {
    raw.writeAll(fd, bytes);
    if (options.flush) raw.flush(fd, true);
  });
}

export function writeFileSync(path, data, options) {
  put(path, data, options, "w");
}

export function appendFileSync(path, data, options) {
  put(path, data, options, "a");
}

export function copyFileSync(from, to, mode) {
  from = pathOf(from, "src");
  to = pathOf(to, "dest");
  mustBeMode(mode);
  try {
    if (!statSync(from).isFile()) throw raw.failure(-95, "copyfile", from, to);
    const bytes = raw.allOfFile(from), bits = statSync(from).mode & 0o7777;
    withOpen(to, flagsOf(mode & 1 ? "wx" : "w"), bits, fd => (raw.writeAll(fd, bytes), raw.changeModeOf(fd, bits)));
  } catch (e) {
    throw again(e, "copyfile", from, to);
  }
}

// ── names ──

export function chmodSync(path, mode) {
  raw.chmodSync(pathOf(path), modeOf(mode) | 0);
}

export function chownSync(path, user, group) {
  raw.changeOwner("chown", pathOf(path), whole("uid", user, -1, 4294967295), whole("gid", group, -1, 4294967295));
}

export function lchownSync(path, user, group) {
  raw.changeOwner("lchown", pathOf(path), whole("uid", user, -1, 4294967295), whole("gid", group, -1, 4294967295));
}

export function utimesSync(path, read, written) {
  raw.changeTimes("utime", pathOf(path), momentOf("atime", read), momentOf("mtime", written));
}

export function lutimesSync(path, read, written) {
  raw.changeTimes("lutime", pathOf(path), momentOf("atime", read), momentOf("mtime", written));
}

export function pathNamed(x, name, kinds = "of type string or an instance of Buffer or URL") {
  return textOfPath(x) ?? $$mustBe(name, kinds, x);
}

export function renameSync(from, to) {
  raw.renameSync(pathNamed(from, "oldPath"), pathNamed(to, "newPath"));
}

export function linkSync(from, to) {
  raw.linkSync(pathOf(from, "oldPath"), pathOf(to, "newPath"));
}

export function symlinkSync(target, path, type) {
  $$check(target !== "" && [undefined, null, "dir", "file", "junction"].includes(type));
  raw.symlinkSync(pathOf(target, "target"), pathOf(path));
}

export function readlinkSync(path, options) {
  return spelled(raw.readlinkSync(pathOf(path)), optionsOf(options).encoding);
}

function real(call, path, options) {
  path = pathOf(path);
  try {
    return spelled(raw.realpathSync(path), optionsOf(options).encoding);
  } catch (e) {
    throw again(e, call, path);
  }
}

export function realpathSync(path, options) {
  return real("lstat", path, options);
}
realpathSync.native = (path, options) => real("realpath", path, options);

export function unlinkSync(path) {
  raw.unlinkSync(pathOf(path));
}

function makeAll(path, mode) {
  try {
    raw.mkdirSync(path, mode);
    return path;
  } catch (e) {
    if (e.code === "EEXIST" && statSync(path).isDirectory()) return undefined;
    if (e.code !== "ENOENT" || path === "") throw e;
    const first = makeAll(dirname(path), mode), last = makeAll(path, mode);
    return first ?? last;
  }
}

export function mkdirSync(path, options) {
  const isMode = typeof options === "number" || typeof options === "string", mode = modeOf(isMode ? options : options?.mode, 0o777);
  $$check(isMode || areFlags(options, "recursive"));
  if (!isMode && options?.recursive) return makeAll(pathOf(path), mode);
  raw.mkdirSync(pathOf(path), mode);
}

export function mkdtempSync(prefix, options) {
  $$check(prefix !== "");
  return spelled(raw.mkdtempSync(textOfPath(prefix) ?? $$mustBe("prefix", "of type string, Buffer, or URL", prefix)), optionsOf(options).encoding);
}

export function mkdtempDisposableSync(prefix, options) {
  const path = mkdtempSync(prefix, options), all = resolve(path), remove = () => rmSync(all, { recursive: true, force: true });
  return { __proto__: null, path, remove, [Symbol.dispose]: remove };
}

export function readdirSync(path, given) {
  const root = pathOf(path), options = optionsOf(given), all = [], waiting = [""];
  for (const below of waiting) {
    const here = !options.recursive ? root : normalize(join(root, below) + "/").slice(0, -1) || "/", found = raw.entries(here);
    for (let i = 0; i < found.length; i += 2) {
      const name = below === "" ? found[i] : below + "/" + found[i];
      all.push(options.withFileTypes ? new Dirent(spelled(found[i], options.encoding), found[i + 1], options.recursive && here === "." ? "" : here) : spelled(name, options.encoding));
      if (options.recursive && found[i + 1] === 2) waiting.push(name);
    }
  }
  return all;
}

function removeAll(path, isDirectory) {
  if (!isDirectory) return raw.unlinkSync(path);
  const found = raw.entries(path);
  for (let i = 0; i < found.length; i += 2) removeAll(path + "/" + found[i], found[i + 1] === 2);
  raw.rmdirSync(path);
}

export function rmSync(path, options) {
  path = pathOf(path);
  $$check(statSync(path.endsWith("/") ? path.slice(0, -1) || "/" : dirname(path), { throwIfNoEntry: false })?.isDirectory() !== false);
  $$check(areFlags(options, "recursive", "force") && !(options?.maxRetries < 0 || options?.retryDelay < 0));
  const found = lstatSync(path, { throwIfNoEntry: !options?.force });
  if (found === undefined) return;
  if (found.isDirectory() && !options?.recursive) throw systemError("ERR_FS_EISDIR", "Path is a directory", { code: "EISDIR", message: "is a directory", path, syscall: "rm", errno: 21 });
  removeAll(path, found.isDirectory());
}

export function rmdirSync(path, options) {
  if (options?.recursive) rmSync(path, { recursive: true });
  else raw.rmdirSync(pathOf(path));
}

// ── trees ──

export function cpSync(from, to, options) {
  const work = new raw.Copying(pathNamed(from, "src"), pathNamed(to, "dest"));
  for (let step = work.next(); step !== undefined; step = work.next()) if (!options?.filter || options.filter(step.from, step.to)) work.copy(step, options);
}

export class Dir {
  #path;
  #rest;

  constructor(path, options) {
    try {
      this.#rest = readdirSync((this.#path = path), { withFileTypes: true, encoding: options.encoding });
    } catch (e) {
      throw again(e, "opendir", path);
    }
    if (!options.recursive) return;
    for (const each of this.#rest) if (each.isDirectory()) this.#rest.push(...readdirSync(join(each.parentPath, each.name), { withFileTypes: true, encoding: options.encoding }));
  }

  get path() {
    return this.#path;
  }

  #mustBeOpen() {
    if (this.#rest === null) throw $$coded("Error", "ERR_DIR_CLOSED", "Directory handle was closed");
  }

  readSync() {
    this.#mustBeOpen();
    return this.#rest.shift() ?? null;
  }

  read(done) {
    const made = $$offThread(() => this.readSync());
    return done ? void made.then(it => done(null, it), done) : made;
  }

  closeSync() {
    this.#mustBeOpen();
    this.#rest = null;
  }

  close(done) {
    const made = $$offThread(() => this.closeSync());
    return done ? void made.then(() => done(null), done) : made;
  }

  async *#entries() {
    try {
      for (let it; (it = await this.read()) !== null; ) yield it;
    } finally {
      await this.close();
    }
  }

  [Symbol.asyncIterator]() {
    return this.#entries();
  }

  [Symbol.dispose]() {
    if (this.#rest !== null) this.closeSync();
  }

  async [Symbol.asyncDispose]() {
    if (this.#rest !== null) await this.close();
  }
}

export function opendirSync(path, options) {
  return new Dir(pathOf(path), optionsOf(options));
}

export function openAsBlob(path, options) {
  return Promise.resolve(new Blob([readFileSync(path)], { type: options?.type ?? "" }));
}

$$unordered(Dir.prototype);
