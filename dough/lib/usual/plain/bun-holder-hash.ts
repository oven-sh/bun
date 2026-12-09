"use dough";
import { hash as typed } from "node:bun/hash";
import { native } from "./bun-holders.ts";

export const hash = Object.assign(native("hash", 1, (a, b) => typed(a, b)), {
  wyhash: native("wyhash", 1, (a, b) => typed.wyhash(a, b)),
  adler32: native("adler32", 1, (a, b) => typed.adler32(a, b)),
  crc32: native("crc32", 1, (a, b) => typed.crc32(a, b)),
  cityHash32: native("cityHash32", 1, (a, b) => typed.cityHash32(a, b)),
  cityHash64: native("cityHash64", 1, (a, b) => typed.cityHash64(a, b)),
  xxHash32: native("xxHash32", 1, (a, b) => typed.xxHash32(a, b)),
  xxHash64: native("xxHash64", 1, (a, b) => typed.xxHash64(a, b)),
  xxHash3: native("xxHash3", 1, (a, b) => typed.xxHash3(a, b)),
  murmur32v2: native("murmur32v2", 1, (a, b) => typed.murmur32v2(a, b)),
  murmur32v3: native("murmur32v3", 1, (a, b) => typed.murmur32v3(a, b)),
  murmur64v2: native("murmur64v2", 1, (a, b) => typed.murmur64v2(a, b)),
  rapidhash: native("rapidhash", 1, (a, b) => typed.rapidhash(a, b)),
});
