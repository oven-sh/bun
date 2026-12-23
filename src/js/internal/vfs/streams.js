// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/streams.js
const { MathMin } = require("internal/node_primordials");

const { Readable, Writable } = require("node:stream");
const { createEBADF } = require("internal/vfs/errors");
const { getVirtualFd } = require("internal/vfs/fd");
const { kEmptyObject } = require("internal/shared");
const { validateInteger } = require("internal/validators");

class VirtualReadStream extends Readable {
  #vfs;
  #path;
  #fd = null;
  #end;
  #pos;
  #content = null;
  #autoClose;

  bytesRead = 0;

  pending = true;

  constructor(vfs, filePath, options = kEmptyObject) {
    const { start, end, highWaterMark = 64 * 1024, encoding, fd, ...streamOptions } = options;

    if (start !== undefined) {
      validateInteger(start, "start", 0);
    }
    if (end !== undefined && end !== Infinity) {
      validateInteger(end, "end", 0);
    }
    if (start !== undefined && end !== undefined && end !== Infinity && start > end) {
      throw $ERR_OUT_OF_RANGE("start", `<= "end" (here: ${end})`, start);
    }

    super({ ...streamOptions, highWaterMark, encoding });

    this.#vfs = vfs;
    this.#path = filePath;
    this.#end = end === undefined ? Infinity : end;
    this.#pos = start === undefined ? 0 : start;
    this.#autoClose = options.autoClose !== false;

    if (fd !== null && fd !== undefined) {
      this.#fd = fd;
    }
  }

  get path() {
    return this.#path;
  }

  _construct(callback) {
    try {
      if (this.#fd === null) {
        this.#fd = this.#vfs.openSync(this.#path);
      }
      callback();
      this.emit("open", this.#fd);
      this.emit("ready");
    } catch (err) {
      callback(err);
    }
  }

  _read(size) {
    if (this.destroyed || this.#fd === null) {
      this.destroy(createEBADF("read"));
      return;
    }

    if (this.#content === null) {
      try {
        const vfd = getVirtualFd(this.#fd);
        if (!vfd) {
          this.destroy(createEBADF("read"));
          return;
        }
        this.#content = vfd.entry.readFileSync();
        this.pending = false;
      } catch (err) {
        this.destroy(err);
        return;
      }
    }

    // `end` is inclusive.
    const endPos = this.#end === Infinity ? this.#content.length : this.#end + 1;
    const remaining = MathMin(endPos, this.#content.length) - this.#pos;
    if (remaining <= 0) {
      this.push(null);
      return;
    }

    const bytesToRead = MathMin(size, remaining);
    const chunk = this.#content.subarray(this.#pos, this.#pos + bytesToRead);
    this.#pos += bytesToRead;
    this.bytesRead += bytesToRead;

    this.push(chunk);

    if (this.#pos >= endPos || this.#pos >= this.#content.length) {
      this.push(null);
    }
  }

  #close() {
    if (this.#fd !== null) {
      try {
        this.#vfs.closeSync(this.#fd);
      } catch {}
      this.#fd = null;
    }
  }

  _destroy(err, callback) {
    if (this.#autoClose) {
      this.#close();
    }
    callback(err);
  }
}

class VirtualWriteStream extends Writable {
  #vfs;
  #path;
  #fd = null;
  #autoClose;
  #start;

  bytesWritten = 0;

  pending = true;

  constructor(vfs, filePath, options = kEmptyObject) {
    const { highWaterMark = 64 * 1024, ...streamOptions } = options;

    if (options.start !== undefined) {
      validateInteger(options.start, "start", 0);
    }

    super({ ...streamOptions, highWaterMark });

    this.#vfs = vfs;
    this.#path = filePath;
    this.#autoClose = options.autoClose !== false;
    this.#start = options.start;

    const fd = options.fd;
    if (fd !== null && fd !== undefined) {
      this.#fd = fd;
      if (this.#start !== undefined) {
        this.#setPosition(this.#start);
      }
      process.nextTick(() => {
        this.emit("open", this.#fd);
        this.emit("ready");
      });
    } else {
      // Open file synchronously (VFS is in-memory) so writes can proceed
      // immediately. Emit events on next tick for listener attachment.
      const flags = options.flags || "w";
      try {
        this.#fd = this.#vfs.openSync(this.#path, flags);
        if (this.#start !== undefined) {
          this.#setPosition(this.#start);
        }
      } catch (err) {
        process.nextTick(() => this.destroy(err));
        return;
      }
      process.nextTick(() => {
        this.emit("open", this.#fd);
        this.emit("ready");
      });
    }
  }

  #setPosition(pos) {
    const vfd = getVirtualFd(this.#fd);
    if (vfd) {
      vfd.entry.position = pos;
    }
  }

  get path() {
    return this.#path;
  }

  _write(chunk, encoding, callback) {
    if (this.destroyed || this.#fd === null) {
      callback(createEBADF("write"));
      return;
    }

    try {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
      this.#vfs.writeSync(this.#fd, buffer, 0, buffer.length, null);
      this.bytesWritten += buffer.length;
      this.pending = false;
      callback();
    } catch (err) {
      callback(err);
    }
  }

  _final(callback) {
    callback();
  }

  #close() {
    if (this.#fd !== null) {
      try {
        this.#vfs.closeSync(this.#fd);
      } catch {}
      this.#fd = null;
    }
  }

  _destroy(err, callback) {
    if (this.#autoClose) {
      this.#close();
    }
    callback(err);
  }
}

export default {
  VirtualReadStream,
  VirtualWriteStream,
};
