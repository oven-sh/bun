"use dough";
import * as zlib from "typed:zlib";

export function deflateSync(data, options) {
  return zlib.deflateSync(data, options);
}

export function deflate(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.deflate(data, options, done);
}

export function inflateSync(data, options) {
  return zlib.inflateSync(data, options);
}

export function inflate(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.inflate(data, options, done);
}

export function gzipSync(data, options) {
  return zlib.gzipSync(data, options);
}

export function gzip(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.gzip(data, options, done);
}

export function gunzipSync(data, options) {
  return zlib.gunzipSync(data, options);
}

export function gunzip(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.gunzip(data, options, done);
}

export function deflateRawSync(data, options) {
  return zlib.deflateRawSync(data, options);
}

export function deflateRaw(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.deflateRaw(data, options, done);
}

export function inflateRawSync(data, options) {
  return zlib.inflateRawSync(data, options);
}

export function inflateRaw(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.inflateRaw(data, options, done);
}

export function unzipSync(data, options) {
  return zlib.unzipSync(data, options);
}

export function unzip(data, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  zlib.unzip(data, options, done);
}

export function crc32(data, start = 0) {
  return zlib.crc32(data, start);
}
