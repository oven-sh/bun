"use dough";
import { shown, tagged } from "./stream-web-core.ts";
import { Pair } from "./stream-web-text.ts";

function coding(format, names, failure) {
  if (!["deflate", "deflate-raw", "gzip", "brotli", "zstd"].includes(format)) {
    throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The argument 'format' must be one of: deflate, deflate-raw, gzip, brotli, zstd. Received ${$$inspected(format)}`);
  }
  $$check(format in names);
  const coder = $$zlibCoding(names[format]);
  const work = (input, flush, controller) => {
    for (let isFull = true; isFull; input = input.subarray(coder.read)) {
      const out = Buffer.alloc(16384);
      try {
        coder.work(input, out, flush);
      } catch {
        throw new TypeError(failure);
      }
      if (coder.written > 0) controller.enqueue(new Uint8Array(out.subarray(0, coder.written)));
      isFull = coder.written === out.length;
    }
  };
  return {
    transform: (chunk, controller) => work(chunk instanceof ArrayBuffer ? Buffer.from(chunk) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength), 0, controller),
    flush: controller => (work(Buffer.alloc(0), 4, controller), coder.free()),
  };
}

export class CompressionStream extends Pair {
  constructor(format) {
    super(coding(format, { deflate: "Deflate", "deflate-raw": "DeflateRaw", gzip: "Gzip" }, "deflate failed"));
  }
}

export class DecompressionStream extends Pair {
  constructor(format) {
    super(coding(format, { deflate: "Inflate", "deflate-raw": "InflateRaw", gzip: "Gunzip" }, "inflate failed"));
  }
}

tagged(CompressionStream, DecompressionStream);
for (const it of [CompressionStream, DecompressionStream]) shown(it, ({ readable, writable }) => ({ readable, writable }));
