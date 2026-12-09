import { Mode } from "../../bun/lz/context.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $zlibContext } from "./coders.ts";
import { $inspected } from "./inspecting.ts";
import { $Uint8Array } from "./typed.ts";
import { bytesIn } from "./web-reading.ts";
import { Pair, TransformStreamDefaultController } from "./web-transforming.ts";

function coding(format: string, modes: Mode[], failure: string) {
  const at = ["deflate", "deflate-raw", "gzip", "brotli", "zstd"].indexOf(format);
  if (at < 0) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'format' must be one of: deflate, deflate-raw, gzip, brotli, zstd. Received " + $inspected(format));
  const context = $zlibContext(modes[at], undefined);
  const work = (all: Buffer, flush: i32, controller: TransformStreamDefaultController): void => {
    for (let input = all, isFull = true; isFull; input = input.subarray(context.read)) {
      const out = Buffer.alloc(16384);
      if (!context.work(input.$items, out.$items, flush)) throw new TypeError(failure);
      if (context.written > 0) controller.enqueue($Uint8Array.$of(out.$items.slice(0, context.written)));
      isFull = context.written === out.length;
    }
  };
  return {
    transform: (chunk: unknown, controller: TransformStreamDefaultController) => work(bytesIn(chunk), 0, controller),
    flush: (controller: TransformStreamDefaultController) => (work(Buffer.alloc(0), 4, controller), context.free()),
  };
}

export class CompressionStream extends Pair {
  constructor(format: string) {
    super(coding(format, [Mode.Deflate, Mode.DeflateRaw, Mode.Gzip], "deflate failed"));
  }

  get [Symbol.toStringTag](): string {
    return "CompressionStream";
  }
}

export class DecompressionStream extends Pair {
  constructor(format: string) {
    super(coding(format, [Mode.Inflate, Mode.InflateRaw, Mode.Gunzip], "inflate failed"));
  }

  get [Symbol.toStringTag](): string {
    return "DecompressionStream";
  }
}
