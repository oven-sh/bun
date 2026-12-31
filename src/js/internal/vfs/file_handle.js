// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/file_handle.js
const {
  DateNow,
  MathMax,
  MathMin,
  Number,
  Symbol,
  SymbolAsyncDispose,
  SymbolDispose,
} = require("internal/node_primordials");

const { createEBADF } = require("internal/vfs/errors");
const { stringToFlags, toUnixTimestamp } = require("internal/vfs/util");
const { parseFileMode } = require("internal/fs/validators");

const kPath = Symbol("kPath");
const kFlags = Symbol("kFlags");
const kMode = Symbol("kMode");
const kPosition = Symbol("kPosition");
const kClosed = Symbol("kClosed");
const kAccess = Symbol("kAccess");

const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_TRUNC, O_WRONLY } = $processBindingConstants.fs;

/**
 * Decodes open flags into what they ask for. Both the string spellings and
 * the numeric `fs.constants` values are accepted. The bits decide, because
 * several numeric combinations (`O_WRONLY` alone, `O_RDONLY | O_CREAT`)
 * have no string spelling, and collapsing them to the nearest one changes
 * their meaning: a plain `O_WRONLY` must neither create nor truncate.
 */
function decodeOpenFlags(flags) {
  const bits = typeof flags === "number" ? flags : stringToFlags(flags);
  const access = bits & (O_RDONLY | O_WRONLY | O_RDWR);
  return {
    __proto__: null,
    readable: access !== O_WRONLY,
    writable: access !== O_RDONLY,
    create: (bits & O_CREAT) !== 0,
    exclusive: (bits & O_EXCL) !== 0,
    truncate: (bits & O_TRUNC) !== 0,
    append: (bits & O_APPEND) !== 0,
  };
}

/**
 * The string spelling closest to numeric flags, for `handle.flags`, which
 * has always been a string. Behaviour is never derived from it.
 */
function flagsToString(flags) {
  if (typeof flags !== "number") return flags;
  const { readable, writable, exclusive, truncate, append } = decodeOpenFlags(flags);
  const plus = readable && writable ? "+" : "";
  const x = exclusive ? "x" : "";
  if (append) return `a${x}${plus}`;
  if (truncate) return `w${x}${plus}`;
  return writable ? "r+" : "r";
}

function isCurrentPosition(position) {
  return position === null || position === undefined || position === -1;
}

class VirtualFileHandle {
  constructor(path, flags, mode) {
    this[kPath] = path;
    this[kAccess] = decodeOpenFlags(flags);
    this[kFlags] = flagsToString(flags);
    this[kMode] = mode ?? 0o644;
    this[kPosition] = 0;
    this[kClosed] = false;
  }

  get path() {
    return this[kPath];
  }

  get flags() {
    return this[kFlags];
  }

  get mode() {
    return this[kMode];
  }

  get position() {
    return this[kPosition];
  }

  set position(pos) {
    this[kPosition] = pos;
  }

  get closed() {
    return this[kClosed];
  }

  #checkClosed(syscall) {
    if (this[kClosed]) {
      throw createEBADF(syscall);
    }
  }

  async read(buffer, offset, length, position) {
    this.#checkClosed("read");
    throw $ERR_METHOD_NOT_IMPLEMENTED("read");
  }

  readSync(buffer, offset, length, position) {
    this.#checkClosed("read");
    throw $ERR_METHOD_NOT_IMPLEMENTED("readSync");
  }

  async write(buffer, offset, length, position) {
    this.#checkClosed("write");
    throw $ERR_METHOD_NOT_IMPLEMENTED("write");
  }

  writeSync(buffer, offset, length, position) {
    this.#checkClosed("write");
    throw $ERR_METHOD_NOT_IMPLEMENTED("writeSync");
  }

  async readFile(options) {
    this.#checkClosed("read");
    throw $ERR_METHOD_NOT_IMPLEMENTED("readFile");
  }

  readFileSync(options) {
    this.#checkClosed("read");
    throw $ERR_METHOD_NOT_IMPLEMENTED("readFileSync");
  }

  async writeFile(data, options) {
    this.#checkClosed("write");
    throw $ERR_METHOD_NOT_IMPLEMENTED("writeFile");
  }

  writeFileSync(data, options) {
    this.#checkClosed("write");
    throw $ERR_METHOD_NOT_IMPLEMENTED("writeFileSync");
  }

  async stat(options) {
    this.#checkClosed("fstat");
    throw $ERR_METHOD_NOT_IMPLEMENTED("stat");
  }

  statSync(options) {
    this.#checkClosed("fstat");
    throw $ERR_METHOD_NOT_IMPLEMENTED("statSync");
  }

  async truncate(len) {
    this.#checkClosed("ftruncate");
    throw $ERR_METHOD_NOT_IMPLEMENTED("truncate");
  }

  truncateSync(len) {
    this.#checkClosed("ftruncate");
    throw $ERR_METHOD_NOT_IMPLEMENTED("truncateSync");
  }

  chmodSync(mode) {}

  async chmod(mode) {
    this.chmodSync(mode);
  }

  /** No-op chown - VFS files don't have real ownership. */
  async chown() {}

  utimesSync(atime, mtime) {}

  async utimes(atime, mtime) {
    this.utimesSync(atime, mtime);
  }

  async datasync() {}

  async sync() {}

  async readv(buffers, position) {
    this.#checkClosed("readv");
    let totalRead = 0;
    for (let i = 0; i < buffers.length; i++) {
      const buf = buffers[i];
      const pos = position != null ? position + totalRead : null;
      const { bytesRead } = await this.read(buf, 0, buf.byteLength, pos);
      totalRead += bytesRead;
      if (bytesRead < buf.byteLength) break;
    }
    return { __proto__: null, bytesRead: totalRead, buffers };
  }

  async writev(buffers, position) {
    this.#checkClosed("writev");
    let totalWritten = 0;
    for (let i = 0; i < buffers.length; i++) {
      const buf = buffers[i];
      const pos = position != null ? position + totalWritten : null;
      const { bytesWritten } = await this.write(buf, 0, buf.byteLength, pos);
      totalWritten += bytesWritten;
      if (bytesWritten < buf.byteLength) break;
    }
    return { __proto__: null, bytesWritten: totalWritten, buffers };
  }

  async appendFile(data, options) {
    this.#checkClosed("appendFile");
    const buffer = typeof data === "string" ? Buffer.from(data, options?.encoding) : data;
    await this.write(buffer, 0, buffer.length, null);
  }

  readableWebStream() {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readableWebStream");
  }

  readLines() {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readLines");
  }

  createReadStream() {
    throw $ERR_METHOD_NOT_IMPLEMENTED("createReadStream");
  }

  createWriteStream() {
    throw $ERR_METHOD_NOT_IMPLEMENTED("createWriteStream");
  }

  async close() {
    this[kClosed] = true;
  }

  closeSync() {
    this[kClosed] = true;
  }
}

VirtualFileHandle.prototype[SymbolAsyncDispose] = VirtualFileHandle.prototype.close;
VirtualFileHandle.prototype[SymbolDispose] = VirtualFileHandle.prototype.closeSync;

class MemoryFileHandle extends VirtualFileHandle {
  #content;
  #size;
  #entry;
  #getStats;

  #checkClosed(syscall) {
    if (this.closed) {
      throw createEBADF(syscall);
    }
  }

  constructor(path, flags, mode, content, entry, getStats) {
    super(path, flags, mode);
    this.#content = content;
    this.#size = content.length;
    this.#entry = entry;
    this.#getStats = getStats;

    // O_TRUNC empties the file at open time. O_APPEND does not move the
    // read offset: it only forces writes to the end, so the position stays
    // at 0 and reads start from the beginning as they do on a real file.
    if (this[kAccess].truncate) {
      this.#content = Buffer.alloc(0);
      this.#size = 0;
      if (entry) {
        entry.content = this.#content;
      }
    }
  }

  #checkWritable() {
    if (!this[kAccess].writable) {
      throw createEBADF("write");
    }
  }

  #checkReadable() {
    if (!this[kAccess].readable) {
      throw createEBADF("read");
    }
  }

  #isAppend() {
    return this[kAccess].append;
  }

  get content() {
    return this.#content.subarray(0, this.#size);
  }

  readSync(buffer, offset, length, position) {
    this.#checkClosed("read");
    this.#checkReadable();

    const content = this.content;
    const useCurrentPosition = isCurrentPosition(position);
    const readPos = useCurrentPosition ? this.position : Number(position);
    const available = content.length - readPos;

    if (available <= 0) {
      return 0;
    }

    const bytesToRead = MathMin(length, available);
    content.copy(buffer, offset, readPos, readPos + bytesToRead);

    if (useCurrentPosition) {
      this.position = readPos + bytesToRead;
    }

    return bytesToRead;
  }

  async read(buffer, offset, length, position) {
    const bytesRead = this.readSync(buffer, offset, length, position);
    return { __proto__: null, bytesRead, buffer };
  }

  writeSync(buffer, offset, length, position) {
    this.#checkClosed("write");
    this.#checkWritable();

    const useCurrentPosition = isCurrentPosition(position);
    const writePos = this.#isAppend() ? this.#size : useCurrentPosition ? this.position : Number(position);
    const data = buffer.subarray(offset, offset + length);

    // Expand buffer if needed (geometric doubling for amortized O(1) appends)
    const neededSize = writePos + length;
    if (neededSize > this.#content.length) {
      const newCapacity = MathMax(neededSize, this.#content.length * 2);
      const newContent = Buffer.alloc(newCapacity);
      this.#content.copy(newContent, 0, 0, this.#size);
      this.#content = newContent;
    }

    data.copy(this.#content, writePos);

    if (neededSize > this.#size) {
      this.#size = neededSize;
    }

    if (this.#entry) {
      const now = DateNow();
      this.#entry.content = this.#content.subarray(0, this.#size);
      this.#entry.mtime = now;
      this.#entry.ctime = now;
    }

    if (useCurrentPosition) {
      this.position = writePos + length;
    }

    return length;
  }

  async write(buffer, offset, length, position) {
    const bytesWritten = this.writeSync(buffer, offset, length, position);
    return { __proto__: null, bytesWritten, buffer };
  }

  readFileSync(options) {
    this.#checkClosed("read");
    this.#checkReadable();

    const content = this.content;
    const encoding = typeof options === "string" ? options : options?.encoding;
    if (encoding) {
      return content.toString(encoding);
    }
    return Buffer.from(content);
  }

  async readFile(options) {
    this.#checkClosed("read");
    this.#checkReadable();

    const content = this.#entry?.content ?? this.#content;
    const encoding = typeof options === "string" ? options : options?.encoding;
    if (encoding) {
      return content.toString(encoding);
    }
    return Buffer.from(content);
  }

  /**
   * Writes data to the file synchronously, from the current position (the
   * end, in append mode), the way `filehandle.writeFile()` does. Whether
   * earlier content is discarded was decided by the open flags: "w" has
   * already truncated, "r+" overwrites in place and keeps any tail.
   */
  writeFileSync(data, options) {
    const buffer = typeof data === "string" ? Buffer.from(data, options?.encoding) : data;
    this.writeSync(buffer, 0, buffer.length, null);
  }

  async writeFile(data, options) {
    this.writeFileSync(data, options);
  }

  statSync(options) {
    this.#checkClosed("fstat");
    if (this.#getStats) {
      return this.#getStats(this.#size);
    }
    throw $ERR_INVALID_STATE("stats not available");
  }

  chmodSync(mode) {
    this.#checkClosed("fchmod");
    mode = parseFileMode(mode, "mode");
    if (this.#entry) {
      this.#entry.mode = (this.#entry.mode & ~0o7777) | (mode & 0o7777);
      this.#entry.ctime = DateNow();
    }
  }

  utimesSync(atime, mtime) {
    this.#checkClosed("futimes");
    const atimeMs = toUnixTimestamp(atime, "atime") * 1000;
    const mtimeMs = toUnixTimestamp(mtime, "mtime") * 1000;
    if (this.#entry) {
      this.#entry.atime = atimeMs;
      this.#entry.mtime = mtimeMs;
      this.#entry.ctime = DateNow();
    }
  }

  async stat(options) {
    return this.statSync(options);
  }

  truncateSync(len = 0) {
    this.#checkClosed("ftruncate");
    this.#checkWritable();

    if (len < this.#size) {
      // Zero out truncated region to avoid stale data
      this.#content.fill(0, len, this.#size);
      this.#size = len;
    } else if (len > this.#size) {
      if (len > this.#content.length) {
        const newContent = Buffer.alloc(len);
        this.#content.copy(newContent, 0, 0, this.#size);
        this.#content = newContent;
      } else {
        this.#content.fill(0, this.#size, len);
      }
      this.#size = len;
    }

    if (this.#entry) {
      const now = DateNow();
      this.#entry.content = this.#content.subarray(0, this.#size);
      this.#entry.mtime = now;
      this.#entry.ctime = now;
    }
  }

  async truncate(len) {
    this.truncateSync(len);
  }
}

export default {
  VirtualFileHandle,
  MemoryFileHandle,
  decodeOpenFlags,
  isCurrentPosition,
  kAccess,
};
