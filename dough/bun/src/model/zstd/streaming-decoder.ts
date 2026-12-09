"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Expanding, expandInto, newExpanding, readByExpanding } from "../../../rust/zlib.ts";
import { ThrownZstdError, ZstdError } from "../../zstd/index.ts";

export class StreamingDecoder implements Value {
  constructor(
    readonly it: Expanding,
    public isInFrame: boolean,
    public hasFailed: boolean,
  ) {}

  static new(): StreamingDecoder {
    return new StreamingDecoder(newExpanding(false), false, false);
  }

  isInflating(this: Pinned<StreamingDecoder>): boolean {
    return this.isInFrame && !this.hasFailed;
  }

  decompress(this: Pinned<StreamingDecoder>, input: Bytes, out: Pinned<Buf>, most: usize, isDone: boolean): usize {
    let read: usize = 0;
    while (!this.hasFailed && (read < input.length || this.isInFrame)) {
      if (out.length >= most) return read;
      const status = expandInto(this.it, input.subarray(read), out, most - out.length);
      const more = readByExpanding(this.it);
      read += more;
      this.isInFrame = status < 2;
      this.hasFailed = status === 3 || (status === 0 && isDone);
      if (this.hasFailed || status === 0)
        throw new ThrownZstdError(this.hasFailed ? ZstdError.ZstdDecompressionError : ZstdError.ShortRead);
    }
    return input.length;
  }
}
