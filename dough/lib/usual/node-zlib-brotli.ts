import { BrotliUnpacking, newBrotliPacking } from "../../bun/brotli/context.ts";
import type { Context } from "../../bun/lz/context.ts";
import { Buffer } from "./bytes.ts";
import { $codedAtOnce, $dictionaryIn, $setParameters, $tellCoded } from "./coders.ts";
import { $offThread } from "./timers.ts";

export function $brotliContext(packs: boolean, options): Context {
  const context: Context = packs ? newBrotliPacking() : new BrotliUnpacking();
  check(context.init($dictionaryIn(options)));
  $setParameters(context, options, 9, "Brotli", "Initialization failed");
  check(context.start());
  return context;
}

export function brotliCompressSync<T>(data: T, options?): Buffer {
  return $codedAtOnce($brotliContext(true, options), data, options);
}

export function brotliCompress<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  if (typeof options === "function") return brotliCompress(data, undefined, options);
  $tellCoded($offThread(() => brotliCompressSync(data, options)), done);
}

export function brotliDecompressSync<T>(data: T, options?): Buffer {
  return $codedAtOnce($brotliContext(false, options), data, options);
}

export function brotliDecompress<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  if (typeof options === "function") return brotliDecompress(data, undefined, options);
  $tellCoded($offThread(() => brotliDecompressSync(data, options)), done);
}
