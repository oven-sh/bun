import { expectType } from "./utilities";

declare const data: Uint8Array<ArrayBuffer>;

// Bun.inflateSync and Bun.gunzipSync run with each of these values and throw on every other integer.
// One row for each format: raw DEFLATE, a zlib stream, gzip, a zlib stream or gzip.
expectType<NonNullable<Bun.ZlibDecompressionOptions["windowBits"]>>().is<
  | (-15 | -14 | -13 | -12 | -11 | -10 | -9 | -8)
  | (0 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15)
  | (16 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31)
  | (32 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47)
>();
expectType<Parameters<typeof Bun.gunzipSync>[1]>().is<Parameters<typeof Bun.inflateSync>[1]>();

// Bun.deflateSync and Bun.gzipSync keep their own union, with none of the decompress-only values.
expectType<NonNullable<Bun.ZlibCompressionOptions["windowBits"]>>().is<
  -9 | -10 | -11 | -12 | -13 | -14 | -15 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 25 | 26 | 27 | 28 | 29 | 30 | 31
>();

expectType<Uint8Array<ArrayBuffer>>(Bun.inflateSync(data, { windowBits: -8 }));
expectType<Uint8Array<ArrayBuffer>>(Bun.inflateSync(data, { windowBits: 0 }));
expectType<Uint8Array<ArrayBuffer>>(Bun.inflateSync(data, { windowBits: 15 }));
expectType<Uint8Array<ArrayBuffer>>(Bun.gunzipSync(data, { windowBits: 16 }));
expectType<Uint8Array<ArrayBuffer>>(Bun.gunzipSync(data, { windowBits: 32 }));
expectType<Uint8Array<ArrayBuffer>>(Bun.gunzipSync(data, { windowBits: 47 }));

// @ts-expect-error - throws "Zlib error: Invalid argument"
Bun.inflateSync(data, { windowBits: 1 });
// @ts-expect-error - throws "Zlib error: Invalid argument"
Bun.inflateSync(data, { windowBits: -16 });
// @ts-expect-error - throws "Zlib error: Invalid argument"
Bun.gunzipSync(data, { windowBits: 17 });
// @ts-expect-error - throws "Zlib error: Invalid argument"
Bun.gunzipSync(data, { windowBits: 48 });

// These calls compiled when the decompress functions took `Bun.ZlibCompressionOptions`.
declare const compressionOptions: Bun.ZlibCompressionOptions;
declare const libdeflateOptions: Bun.LibdeflateCompressionOptions;
for (const decompress of [Bun.inflateSync, Bun.gunzipSync]) {
  decompress(data, compressionOptions);
  decompress(data, libdeflateOptions);
  decompress(data, { level: -1 });
  decompress(data, { level: 9, memLevel: 6, strategy: 2 });
  decompress(data, { level: 12 });
  decompress(data, { library: "libdeflate", level: 12 });
  decompress(data, { library: "zlib", windowBits: 15 });
}
