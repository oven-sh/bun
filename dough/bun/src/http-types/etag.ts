"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { isSameInAnyCase } from "../../rust/highway.ts";
import { Vec } from "../../rust/vec.ts";
import { StringPointer } from "../bun-core/util.ts";
import { MultiArrayListHeaderEntry } from "../collections/index.ts";
import { HeaderEntry } from "./mime-type.ts";

export class Header implements Value {
  constructor(
    readonly name: Bytes,
    readonly value: Bytes,
  ) {}

  static new(name: Bytes, value: Bytes): Header {
    return new Header(name, value);
  }
}

export function multiArrayListItemsName(self: Pinned<MultiArrayListHeaderEntry>): Lasting<StringPointer[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.name.all();
}

export function multiArrayListItemsValue(self: Pinned<MultiArrayListHeaderEntry>): Lasting<StringPointer[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.value.all();
}

export class Headers implements Value {
  constructor(
    readonly entries: Inline<Pinned<MultiArrayListHeaderEntry>>,
    readonly buf: Inline<Pinned<Buf>>,
  ) {}

  moved(): Headers {
    return new Headers(this.entries.moved(), this.buf.moved());
  }

  become(this: Pinned<Headers>, other: Headers): void {
    this.entries.become(other.entries);
    this.buf.become(other.buf);
  }

  static default(): Pinned<Headers> {
    "use inline";
    return new Headers(new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0), new Buf());
  }

  clone(this: Pinned<Headers>): Pinned<Headers> {
    "use inline";
    return new Headers(
      new MultiArrayListHeaderEntry(this.entries.name.clone(), this.entries.value.clone(), this.entries.len),
      this.buf.clone(),
    );
  }

  get(this: Pinned<Headers>, name: Bytes): Bytes | null {
    const pointer = this.getPointer(name);
    return pointer !== null ? this.asStr(pointer) : null;
  }

  /** `get`, as the value's position in `buf`. */
  getPointer(this: Pinned<Headers>, name: Bytes): StringPointer | null {
    const entries = this.entries;
    const names = multiArrayListItemsName(entries);
    const values = multiArrayListItemsValue(entries);
    for (let i = 0; i < names.length; i++) {
      const namePtr = names[i];
      if (isSameInAnyCase(this.asStr(namePtr), name, true)) return values[i];
    }
    return null;
  }

  append(this: Pinned<Headers>, name: Bytes, value: Bytes): void {
    let offset: u32 = this.buf.length;
    this.buf.reserve(name.length + value.length);
    const namePtr = new StringPointer(offset, name.length);
    this.buf.add(name);
    offset = this.buf.length;
    this.buf.add(value);
    const valuePtr = new StringPointer(offset, value.length);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  asStr(this: Pinned<Headers>, ptr: StringPointer): Bytes {
    "use inline";
    const start = ptr.offset;
    const to = start + ptr.length;
    return start <= to && to <= this.buf.length ? this.buf.room.subarray(start, to) : NOTHING;
  }
}
