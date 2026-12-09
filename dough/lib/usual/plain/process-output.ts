"use dough";
import { clearLine, clearScreenDown, cursorTo, moveCursor } from "node:readline";
import { Writable } from "node:stream";
import { getColorDepth, hasColors } from "./tty-colors.ts";

const OF_TERMINALS = {
  clearLine(how, done) {
    return clearLine(this, how, done);
  },
  clearScreenDown(done) {
    return clearScreenDown(this, done);
  },
  cursorTo(x, y, done) {
    return cursorTo(this, x, y, done);
  },
  moveCursor(dx, dy, done) {
    return moveCursor(this, dx, dy, done);
  },
  getWindowSize() {
    return [this.columns, this.rows];
  },
  getColorDepth,
  hasColors,
};

class WriteStream extends Writable {
  constructor(fd, to = chunk => $$putOut(fd, chunk)) {
    super({ decodeStrings: false, autoDestroy: false });
    Object.assign(this, { fd, readable: false, bytesWritten: 0, _type: "fs", _isStdio: true });
    this._write = (chunk, encoding, done) => (to(chunk), done());
  }

  write(chunk, encoding, done) {
    if (typeof chunk !== "string" && !ArrayBuffer.isView(chunk) && !(chunk instanceof ArrayBuffer)) {
      throw $$coded("TypeError", chunk === null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE", "write() expects a string, ArrayBufferView, or ArrayBuffer");
    }
    if (typeof encoding === "function") done = encoding;
    this._write(chunk, "utf8", () => done?.(null));
    return true;
  }

  cork() {}

  uncork() {}
}

const Plain = WriteStream;
export const ofTerminals = {
  WriteStream: class WriteStream extends Plain {
    constructor(fd) {
      if (!Number.isInteger(fd)) $$isOutOfRange("fd", "an integer", fd);
      if (fd < 0 || fd > 2147483647) $$isOutOfRange("fd", ">= 0 && <= 2147483647", fd);
      super(fd);
      for (const name of $$isTerminal(fd) ? ["isTTY", "columns", "rows"] : []) Object.defineProperty(this, name, { get: () => $$ofTerminal(fd, name), enumerable: true });
    }
  },
};
Object.assign(ofTerminals.WriteStream.prototype, OF_TERMINALS);

const made = fd => new ($$isTerminal(fd) ? ofTerminals.WriteStream : WriteStream)(fd);
export const stdout = made(1), stderr = made(2);

$$old(WriteStream, true);

$$unlisted(WriteStream.prototype, "flush start pos _final _construct destroySoon _handle open close autoClose pending");
