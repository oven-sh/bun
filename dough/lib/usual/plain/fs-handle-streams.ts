"use dough";
import { FileHandle } from "./fs-promises.ts";
import { ReadStream, WriteStream } from "./fs-streams.ts";
import { createInterface } from "./readline.ts";

Object.assign(FileHandle.prototype, {
  createReadStream(options) {
    return new ReadStream(undefined, { highWaterMark: 65536, ...options, fd: this });
  },
  createWriteStream(options) {
    return new WriteStream(undefined, { highWaterMark: 65536, ...options, fd: this });
  },
  readLines(options) {
    return createInterface({ input: this.createReadStream(options), crlfDelay: Infinity });
  },
});
