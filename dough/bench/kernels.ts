"use dough";
// usage: kernels [name]   nanoseconds for 16 KB, for each loop that is written with vectors
import { latin1 } from "dough";
import { chacha20, ChaChaPoly } from "../bun/crypto/chacha.ts";
import { Gcm } from "../bun/crypto/gcm.ts";
import { Digest, digestOf } from "../bun/crypto/hash.ts";
import { adler32, crc32 } from "../bun/hash/checksums.ts";
import { wyhash } from "../bun/hash/wyhash.ts";
import { xxHash3 } from "../bun/hash/xxhash3.ts";
import * as B from "../bun/simd/base64.ts";
import * as H from "../bun/simd/hex.ts";
import * as S from "../bun/simd/scan.ts";
import * as U from "../bun/simd/utf8.ts";
import { applyMask } from "../bun/websocket/frames.ts";

const N = 16384;
const only = process.argv.at(2);
const encoder = new TextEncoder();
const ascii = encoder.encode("The quick brown fox jumps over. ".repeat(512));
const same = ascii.slice();
const accents = encoder.encode("Der Bär läuft über die Straße. é".repeat(512)).slice(0, N - 1);
const mixed = encoder.encode("天地 玄黄 abc яю 😀 ".repeat(1024)).slice(0, 28 * 585);
const noise = new Uint8Array(N);
for (let i = 0; i < N; i++) noise[i] = Math.imul(i, 0x9e3779b1 | 0) >>> 24;
const out = new Uint8Array(N * 4);
const units = new Uint8Array(N * 2);
const wide = units.subarray(0, U.decodeWide(mixed, units).written * 2).slice();
const narrowUnits = new Uint8Array(N * 2);
U.widen(noise, narrowUnits);
const digits = new Uint8Array(B.encodedLength(N, true));
B.encode(noise, digits, B.Digits.Standard);
const lines = encoder.encode(latin1(digits.subarray(0, 76)).concat("\n").repeat(212));
const hex = new Uint8Array(N * 2);
H.encodeHex(noise, hex);
const key = noise.slice(0, 32), nonce = noise.slice(0, 12), extra = noise.slice(0, 13);
const gcm = new Gcm(key.subarray(0, 16)), poly = new ChaChaPoly(key);
const needle = encoder.encode("jumps under");
let sink: number = 0;

function time(name: string, run: () => number): void {
  if (only !== undefined && only !== name) return;
  let best: number = Infinity;
  const until = performance.now() + (only === undefined ? 60 : 500);
  while (performance.now() < until) {
    const start = performance.now();
    for (let i = 0; i < 50; i++) sink += run();
    best = Math.min(best, performance.now() - start);
  }
  console.log(name + " " + Math.round(best * 20000));
}

time("asciiLength", () => U.asciiLength(ascii));
time("unitsUpTo", () => U.unitsUpTo(255, narrowUnits));
time("highBytes", () => U.highBytes(noise));
time("copyAscii", () => U.copyAscii(ascii, out));
time("extraBytes", () => U.extraBytes(wide));
time("pairsAreWhole", () => Number(U.pairsAreWhole(wide)));
time("widen", () => (U.widen(noise, out), 1));
time("narrow", () => (U.narrow(narrowUnits, out.subarray(0, N)), 1));
time("isUtf8", () => Number(U.isUtf8(mixed)));
time("decodeNarrow", () => U.decodeNarrow(accents, out).written);
time("decodeWide", () => U.decodeWide(mixed, out).written);
time("encodeNarrow", () => U.encodeNarrow(noise, out).written);
time("encodeWide", () => U.encodeWide(wide, out).written);
time("base64Encode", () => B.encodeGroups(noise, out, B.Digits.Standard));
time("base64Decode", () => B.decodeGroups(digits, out, B.Digits.Standard));
time("base64Loosely", () => B.decodeLoosely(lines, out));
time("hexEncode", () => (H.encodeHex(noise, out), 1));
time("hexDecode", () => H.decodeHex(hex, out));
time("stopIn", () => S.stopIn(ascii, 1, 0, N, 34, 92, 32));
time("copyPlain", () => S.copyPlain(ascii, 0, N, out, 0));
time("sameLength", () => S.sameLength(ascii, same));
time("indexOf", () => S.indexOf(ascii, needle, 0));
time("lastIndexOf", () => S.lastIndexOf(ascii, needle, N - 20));
time("applyMask", () => (applyMask(noise, out, 0x12345678), 1));
time("crc32", () => crc32(noise, 0));
time("adler32", () => adler32(noise, 1));
time("wyhash", () => Number(wyhash(0n, noise) & 255n));
time("xxHash3", () => Number(xxHash3(0n, noise) & 255n));
time("gcmSeal", () => (gcm.seal(nonce, extra, noise, out.subarray(0, N + 16)), 1));
time("chacha20", () => (chacha20(key, 1, nonce, noise, out), 1));
time("chachaPolySeal", () => (poly.seal(nonce, extra, noise, out.subarray(0, N + 16)), 1));
time("sha1", () => digestOf(Digest.Sha1, noise)[0]);
time("sha256", () => digestOf(Digest.Sha256, noise)[0]);
time("sha512", () => digestOf(Digest.Sha512, noise)[0]);
time("md5", () => digestOf(Digest.Md5, noise)[0]);
if (sink === 0.5) console.log(sink);
