import { ZstdPacking, ZstdUnpacking } from "../../bun/zstd/context.ts";
import type { Context } from "../../bun/lz/context.ts";
import { Buffer } from "./bytes.ts";
import { $codedAtOnce, $dictionaryIn, $setParameters, $tellCoded } from "./coders.ts";
import { $offThread } from "./timers.ts";

export function $zstdContext(packs: boolean, options): Context {
  const context: Context = packs ? new ZstdPacking() : new ZstdUnpacking();
  check(context.init($dictionaryIn(options)));
  $setParameters(context, options, packs ? 402 : 100, "zstd", "Setting parameter failed");
  check(context.start());
  return context;
}

export function zstdCompressSync<T>(data: T, options?): Buffer {
  return $codedAtOnce($zstdContext(true, options), data, options);
}

export function zstdCompress<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  if (typeof options === "function") return zstdCompress(data, undefined, options);
  $tellCoded($offThread(() => zstdCompressSync(data, options)), done);
}

export function zstdDecompressSync<T>(data: T, options?): Buffer {
  return $codedAtOnce($zstdContext(false, options), data, options);
}

export function zstdDecompress<T extends Copy, O extends Copy>(data: T, options: O, done?): void {
  if (typeof options === "function") return zstdDecompress(data, undefined, options);
  $tellCoded($offThread(() => zstdDecompressSync(data, options)), done);
}
