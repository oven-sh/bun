import { FileHandle } from "./node-fs-promises.ts";
import { ReadStream, WriteStream } from "./node-fs-streams.ts";
import { createInterface, Interface } from "./node-readline.ts";

export abstract class FileHandle$streams {
  createReadStream(options?): ReadStream {
    return new ReadStream(undefined, options, this);
  }

  createWriteStream(options?): WriteStream {
    return new WriteStream(undefined, options, this);
  }

  readLines(options?): Interface {
    return createInterface({ input: this.createReadStream(options), crlfDelay: Infinity });
  }
}
