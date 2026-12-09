"use on demand";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { indexOf, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import type { Cow } from "../alloc/borrow.ts";
import { fromUtf8Lossy } from "../alloc/string.ts";
import { decode, decodeLast } from "./utf8.ts";

export class Lines implements Value {
  constructor(public value: Bytes) {}

  next(this: Pinned<Lines>): Bytes | null {
    const rest = this.value;
    if (rest.length === 0) return null;
    const end = indexOfCharUsize(rest, 10);
    if (end === null) {
      this.value = NOTHING;
      return rest;
    }
    this.value = rest.subarray(end + 1);
    return stripSuffix(rest.subarray(0, end), "\r") ?? rest.subarray(0, end);
  }
}

export function toStrLossy(it: Bytes): Cow<string, string> {
  return fromUtf8Lossy(it);
}

export function lines(it: Bytes): Lines {
  return new Lines(it);
}

export function trimStartWith(it: Bytes, bytes: (a: u32) => boolean): Bytes {
  let rest = it;
  while (rest.length !== 0) {
    const [c, count] = decode(rest);
    if (!bytes(c ?? 65533)) break;
    rest = rest.subarray(count);
  }
  return rest;
}

export function trimEndWith(it: Bytes, bytes: (a: u32) => boolean): Bytes {
  let rest = it;
  while (rest.length !== 0) {
    const [c, count] = decodeLast(rest);
    if (!bytes(c ?? 65533)) break;
    rest = rest.subarray(0, rest.length - count);
  }
  return rest;
}

export function trimWith(it: Bytes, bytes: (a: u32) => boolean): Bytes {
  "use inline";
  const rest = trimStartWith(it, c => bytes(c));
  return trimEndWith(rest, bytes);
}

export function replacen_U8sStrStr(it: Bytes, what: string, by: string, most: usize): Buf {
  const out = pinned(new Buf(it.length));
  let done: usize = 0;
  let from: usize = 0;
  for (let i = 0; i < most; i++) {
    if (from > it.length) break;
    const rest = it.subarray(from);
    const x = what.length === 0 ? 0 : indexOf(rest, bytesOf(what));
    if (x === null) break;
    out.add(it.subarray(done, from + x));
    out.addText(by);
    done = from + x + what.length;
    from += x + Math.max(what.length, 1);
  }
  out.add(it.subarray(done));
  return out.moved();
}

export function replacen(it: Bytes, what: Bytes, by: Bytes, most: usize): Buf {
  const out = pinned(new Buf(it.length));
  let done: usize = 0;
  let from: usize = 0;
  for (let i = 0; i < most; i++) {
    if (from > it.length) break;
    const rest = it.subarray(from);
    const x = what.length === 0 ? 0 : indexOf(rest, what);
    if (x === null) break;
    out.add(it.subarray(done, from + x));
    out.add(by);
    done = from + x + what.length;
    from += x + Math.max(what.length, 1);
  }
  out.add(it.subarray(done));
  return out.moved();
}
