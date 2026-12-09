"use dough";
import * as zlib from "typed:zlib/zstd";

export function zstdCompressSync(data, options) {
  return zlib.zstdCompressSync(data, options);
}

export function zstdCompress(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.zstdCompress(data, options, done);
}

export function zstdDecompressSync(data, options) {
  return zlib.zstdDecompressSync(data, options);
}

export function zstdDecompress(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.zstdDecompress(data, options, done);
}
