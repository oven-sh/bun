"use dough";
// `highwayStringsForTesting`
import * as K from "../../bun/simd/kernels.ts";
import { indexOf, lastIndexOf, sameLength } from "../../bun/simd/scan.ts";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { bytesOf } from "./system.ts";

function expect(holds: boolean, what: string): void {
  if (!holds) E.throwRange(what);
}

function search(text: Uint8Array, what: Uint8Array, unit: u8, isBackwards: boolean): int {
  const whole = (bytes: Uint8Array): int => bytes.length - (bytes.length % unit);
  const length = whole(text);
  if (whole(what) === 0) return isBackwards ? 0 + Math.trunc(length / unit) : 0;
  const [all, part] = [text.subarray(0, length), what.subarray(0, whole(what))];
  const at = isBackwards ? lastIndexOf(all, part, length, unit) : indexOf(all, part, 0, unit);
  return at < 0 ? -1 : 0 + Math.trunc(at / unit);
}

function filling(op: string, text: Uint8Array, out: Uint8Array, byte: JS): int {
  const blocks = Math.ceil(text.length / 64);
  if (op === "lineStarts") {
    expect(out.length >> 2 >= K.countOfByte(text, 10), "needs an aligned uint32 per line feed");
    return K.lineStarts(text, out);
  }
  if (op === "scannerRunStops") {
    const plane = Math.trunc(out.length / 3);
    expect(plane >= blocks * 8, "each bitmap needs 8 bytes per 64 bytes of text");
    K.runStops(text, out, plane);
  } else if (op === "oddBlocks") {
    expect(out.length >> 3 >= Math.ceil(text.length / 4096), "needs an aligned uint64 per 4096 bytes of text");
    K.oddBlocks(text, out);
  } else if (op === "byteBits") {
    expect(out.length >> 3 >= blocks && typeof byte === "number", "needs an aligned uint64 per 64 bytes of text, and a byte");
    K.byteBits(text, typeof byte === "number" ? byte & 255 : 0, out);
  } else if (!op.startsWith("zstd")) E.throwType("unknown op");
  return 0;
}

function run(op: string, text: Uint8Array, c: u8, other: Uint8Array, byte: JS): int {
  if (op === "indexOfChar") return K.indexOfByte(text, c);
  if (op === "lastIndexOfChar") return K.lastIndexOfByte(text, c);
  if (op === "indexOfNotChar") return K.indexOfOtherByte(text, c);
  if (op === "countChar") return K.countOfByte(text, c);
  if (op.endsWith("OfAny")) expect(other.length >= 2 && other.length <= 16, "char set must have 2..=16 bytes");
  if (op === "indexOfAny") return K.indexOfAny(text, other);
  if (op === "lastIndexOfAny") return K.lastIndexOfAny(text, other);
  if (op === "indexOfUntidySlash") return K.indexOfUntidySlash(text, false);
  if (op === "indexOfUntidySlashOrNonAscii") return K.indexOfUntidySlash(text, true);
  if (op === "lastIndexOfSlash") return K.lastIndexOfByte(text, 47);
  if (op === "lastIndexOfSlashOrDot") return K.lastIndexOfSlashOrDot(text);
  if (op === "commonPrefixLength") return sameLength(text, other);
  if (op === "countSlashes") return K.countOfByte(text, 47);
  if (op.startsWith("mem")) return search(text, other, op.endsWith("16") ? 2 : 1, op.startsWith("memr"));
  if (op !== "byteSetPrefixLength") return filling(op, text, other, byte);
  expect(text.length >= 16 && other.length === 32, "needs 16 bytes of text and a set of 32 bytes");
  return K.setPrefixLength(text, other);
}

export function runKernel(args: E.Args): JS {
  const op = E.toStr(args.at(0));
  const [text, other] = [args.at(1), args.at(2)];
  if (!(text instanceof E.BufferView)) E.throwType("haystack must be an attached ArrayBufferView");
  if (typeof other === "number") return run(op, bytesOf(text, ""), other & 255, new Uint8Array(0), args.at(3));
  if (!(other instanceof E.BufferView)) E.throwType("arg must be a byte (number) or an attached ArrayBufferView");
  return run(op, bytesOf(text, ""), 0, bytesOf(other, ""), args.at(3));
}
