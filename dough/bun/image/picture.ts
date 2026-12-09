"use dough";
// What all codecs share. From runtime/image/codecs.rs
import { hasRoomFor, staleBytes } from "dough";

export const enum Problem {
  UnknownFormat = 1,
  DecodeFailed,
  EncodeFailed,
  TooManyPixels,
  UnsupportedOnPlatform,
  OutOfMemory,
}

export class Failure {
  constructor(readonly problem: Problem) {}
}

export function fail(problem: Problem = Problem.DecodeFailed): never {
  throw new Failure(problem);
}

export function expectRoom(bytes: int): usize {
  if (bytes < 0 || bytes > 0xffffffff || (bytes > 65536 && !hasRoomFor(bytes))) fail(Problem.OutOfMemory);
  return bytes;
}

/** `count`, if there is room for so many of that size */
export function roomFor(count: int, size: Int<1, 128>): usize {
  return Math.trunc(expectRoom(count * size) / size);
}

export function single(x: number): number {
  "use inline";
  return Math.fround(x);
}

export function newBytes(length: int): Uint8Array {
  return new Uint8Array(expectRoom(length));
}

/** What is not written must have no part in the result. */
export function roomToFill(length: int): Uint8Array {
  return staleBytes(expectRoom(length));
}

export function copyOf(bytes: Uint8Array): Uint8Array {
  expectRoom(bytes.length);
  return bytes.slice();
}

export function guard(width: u32, height: u32, mostPixels: number): void {
  if (Number(width) * height > mostPixels) fail(Problem.TooManyPixels);
}

export function ceilDiv(a: usize, b: Int<1, 2147483647>): usize {
  "use inline";
  return Math.trunc((a + b - 1) / b);
}

/** Four bytes to a pixel, and perhaps some room behind them */
export class Picture {
  constructor(
    public rgba: Lasting<Uint8Array>,
    public width: u32,
    public height: u32,
    readonly profile: Lasting<Uint8Array> | null = null,
  ) {}
}
