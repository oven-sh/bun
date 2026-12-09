"use dough";
import { BrotliUnpacking, newBrotliPacking } from "../brotli/context.ts";
import { Context, Mode } from "../lz/context.ts";
import { ZlibContext } from "../zlib/context.ts";
import { ZstdPacking, ZstdUnpacking } from "../zstd/context.ts";

const NOTHING = new Uint8Array(0);

export function newContext(mode: Mode): Context {
  if (mode === Mode.ZstdCompress) return new ZstdPacking();
  if (mode === Mode.ZstdDecompress) return new ZstdUnpacking();
  if (mode === Mode.BrotliEncode) return newBrotliPacking();
  return mode === Mode.BrotliDecode ? new BrotliUnpacking() : new ZlibContext(mode);
}

/** `settings` are keys and values in turn. Null if they are wrong. */
export function contextWith(mode: Mode, settings: BigInt64Array, dictionary: Uint8Array = NOTHING, pledged: int = -1): Context | null {
  const context = newContext(mode);
  if (!context.init(dictionary)) return null;
  if (pledged >= 0) context.pledge(pledged);
  for (let i = 0; i + 1 < settings.length; i += 2) if (!context.set(Number(settings[i]) >>> 0, Number(settings[i + 1]) | 0)) return null;
  return context.start() ? context : null;
}
