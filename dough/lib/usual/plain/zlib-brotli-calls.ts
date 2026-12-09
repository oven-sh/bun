"use dough";
import * as zlib from "typed:zlib/brotli";

export function brotliCompressSync(data, options) {
  return zlib.brotliCompressSync(data, options);
}

export function brotliCompress(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.brotliCompress(data, options, done);
}

export function brotliDecompressSync(data, options) {
  return zlib.brotliDecompressSync(data, options);
}

export function brotliDecompress(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.brotliDecompress(data, options, done);
}
