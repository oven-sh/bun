"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { untilNul } from "../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { subarray } from "dough";

/** Panics unless the last byte is a NUL. */
export function cStrRefFromSliceWithNul(bytes: Bytes): Bytes {
  "use inline";
  if (!(bytes.length > 0 && bytes[bytes.length - 1] === 0)) unreachable();
  return bytes;
}

function cStrRefAsPtr(self: Bytes): Bytes | null {
  return self;
}

/** Calls `strlen`. */
export function cStrRefToCstr(self: Bytes): Bytes {
  return untilNul(cStrRefAsPtr(self)!);
}

export function cStrRefFrom_41(string_: Bytes): Bytes {
  return string_;
}

/** Panics unless `items` ends with `null`. */
export function newCStrList(items: Lasting<(Bytes | null)[]>): Lasting<(Bytes | null)[]> {
  "use inline";
  const bytes = items.length > 0 ? items[items.length - 1] : undefined;
  if (!(bytes !== undefined && bytes === null)) unreachable();
  return items;
}

/** Pushes the terminating `null` onto `items`. */
export function cStrListFromUnterminated(items: Pinned<Vec<Bytes | null>>): Lasting<(Bytes | null)[]> {
  "use inline";
  items.push(null);
  return items.all();
}

export function cStrListFirst(self: Lasting<(Bytes | null)[]>): Bytes | null {
  return self[0];
}

/** A `CStrList` that owns its strings. */
export class CStringList implements Value {
  constructor(
    /** Point into `_bytes`, so they are handed out for a borrow of `self` only. */
    readonly items: Pinned<Vec<Bytes | null>>,
  ) {}

  /** Each string is the concatenation of its parts. */
  static fromParts(strings: Lasting<[Bytes][]>): CStringList {
    const lenWithNul = (parts: [Bytes]): usize => {
      let sum: usize = 0;
      for (const item of [parts[0]] as const) sum += item.length;
      return sum + 1;
    };
    let sum: usize = 0;
    for (const string2 of strings) sum += lenWithNul(string2);
    const bytes = pinned(new Buf(sum));
    const items = pinned(roomy<Bytes | null>(strings.length + 1));
    let spare = bytes.room.subarray(bytes.length);
    for (const parts of strings) {
      const at = lenWithNul(parts);
      const lhs = spare.subarray(0, at);
      const spareLhs = spare.subarray(at);
      const string_ = lhs;
      spare = spareLhs;
      let rest = string_;
      for (const part of [parts[0]] as const) {
        const at = part.length;
        const lhs = rest.subarray(0, at);
        const restLhs = rest.subarray(at);
        rest = restLhs;
        lhs.set(part);
      }
      rest[0] = 0;
      items.push(string_);
    }
    items.push(null);
    return new CStringList(items);
  }

  /** Each string is the concatenation of its parts. */
  static fromParts3(strings: Lasting<[Bytes, Bytes, Bytes][]>): CStringList {
    const lenWithNul = (parts: [Bytes, Bytes, Bytes]): usize => {
      let sum: usize = 0;
      for (const item of [parts[0], parts[1], parts[2]] as const) sum += item.length;
      return sum + 1;
    };
    let sum: usize = 0;
    for (const string2 of strings) sum += lenWithNul(string2);
    const bytes = pinned(new Buf(sum));
    const items = pinned(roomy<Bytes | null>(strings.length + 1));
    let spare = bytes.room.subarray(bytes.length);
    for (const parts of strings) {
      const at = lenWithNul(parts);
      const lhs = spare.subarray(0, at);
      const spareLhs = spare.subarray(at);
      const string_ = lhs;
      spare = spareLhs;
      let rest = string_;
      for (const part of [parts[0], parts[1], parts[2]] as const) {
        const at = part.length;
        const lhs = rest.subarray(0, at);
        const restLhs = rest.subarray(at);
        rest = restLhs;
        lhs.set(part);
      }
      rest[0] = 0;
      items.push(string_);
    }
    items.push(null);
    return new CStringList(items);
  }

  /** Without the `null`. */
  unterminated(): Lasting<(Bytes | null)[]> {
    "use inline";
    return subarray(this.items.room, 0, this.items.length - 1);
  }

  asList(): Lasting<(Bytes | null)[]> {
    return this.items.all();
  }
}
