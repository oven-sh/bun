"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { usizeOf } from "../../rust/integers.ts";
import { Vec } from "../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { StringBuilder } from "../bun-core/string/string-builder.ts";
import { StringPointer } from "../bun-core/util.ts";
import { MultiArrayListHeaderEntry } from "../collections/index.ts";
import { HeaderEntry } from "../http-types/mime-type.ts";

export class HeaderBuilder implements Value {
  constructor(
    readonly content: Inline<Pinned<StringBuilder>>,
    public headerCount: u64,
    readonly entries: Inline<Pinned<MultiArrayListHeaderEntry>>,
  ) {}

  moved(): HeaderBuilder {
    return new HeaderBuilder(this.content.moved(), this.headerCount, this.entries.moved());
  }

  static default(): Pinned<HeaderBuilder> {
    "use inline";
    return new HeaderBuilder(
      StringBuilder.default().moved(),
      0n,
      new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
    );
  }

  static fromPairs(pairs: Lasting<[Bytes, Bytes][]>): Pinned<HeaderBuilder> {
    const headers = HeaderBuilder.default();
    for (const pair of pairs) {
      const name = pair[0];
      headers.count(name, pair[1]);
    }
    headers.allocate();
    for (const pair of pairs) {
      const name = pair[0];
      headers.append(name, pair[1]);
    }
    return headers;
  }

  countString(this: Pinned<HeaderBuilder>, name: string, value: string): void {
    "use inline";
    this.headerCount = wrapU64(this.headerCount + 1n);
    this.content.count(bytesOf(name));
    this.content.count(bytesOf(value));
  }

  count_3(this: Pinned<HeaderBuilder>, name: string, value: Bytes): void {
    "use inline";
    this.headerCount = wrapU64(this.headerCount + 1n);
    this.content.count(bytesOf(name));
    this.content.count(value);
  }

  countBuf(this: Pinned<HeaderBuilder>, name: string, value: Pinned<Buf>): void {
    "use inline";
    this.headerCount = wrapU64(this.headerCount + 1n);
    this.content.count(bytesOf(name));
    this.content.count(value.bytes());
  }

  count(this: Pinned<HeaderBuilder>, name: Bytes, value: Bytes): void {
    "use inline";
    this.headerCount = wrapU64(this.headerCount + 1n);
    this.content.count(name);
    this.content.count(value);
  }

  allocate(this: Pinned<HeaderBuilder>): void {
    this.content.allocate();
    const more = Math.max(usizeOf(this.headerCount) - this.entries.len, 0);
    this.entries.name.reserve(more);
    this.entries.value.reserve(more);
  }

  appendString(this: Pinned<HeaderBuilder>, name: string, value: string): void {
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(bytesOf(name));
    const valuePtr = new StringPointer(this.content.len >>> 0, value.length >>> 0);
    this.content.append(bytesOf(value));
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  append_3(this: Pinned<HeaderBuilder>, name: string, value: Bytes): void {
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(bytesOf(name));
    const valuePtr = new StringPointer(this.content.len >>> 0, value.length >>> 0);
    this.content.append(value);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  appendBuf(this: Pinned<HeaderBuilder>, name: string, value: Pinned<Buf>): void {
    const value2 = value.bytes();
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(bytesOf(name));
    const valuePtr = new StringPointer(this.content.len >>> 0, value2.length >>> 0);
    this.content.append(value2);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  append(this: Pinned<HeaderBuilder>, name: Bytes, value: Bytes): void {
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(name);
    const valuePtr = new StringPointer(this.content.len >>> 0, value.length >>> 0);
    this.content.append(value);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  /**
   * Append a header whose value is `prefix ++ value` (raw bytes).
   *
   * This exists because formatting would route through `core::fmt`/`BStr`
   * Display, which is lossy for non-UTF-8 bytes (U+FFFD replacement) and
   * would desync the byte length pre-reserved by `count`.
   */
  appendBytesValue(this: Pinned<HeaderBuilder>, name: string, prefix: Bytes, value: Bytes): void {
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(bytesOf(name));
    const valuePtr = new StringPointer(this.content.len >>> 0, (prefix.length + value.length) >>> 0);
    this.content.append(prefix);
    this.content.append(value);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }

  /**
   * Append a header whose value is `prefix ++ value` (raw bytes).
   *
   * This exists because formatting would route through `core::fmt`/`BStr`
   * Display, which is lossy for non-UTF-8 bytes (U+FFFD replacement) and
   * would desync the byte length pre-reserved by `count`.
   */
  appendBytesValueBytes(this: Pinned<HeaderBuilder>, name: Bytes, prefix: Bytes, value: Bytes): void {
    const namePtr = new StringPointer(this.content.len >>> 0, name.length >>> 0);
    this.content.append(name);
    const valuePtr = new StringPointer(this.content.len >>> 0, (prefix.length + value.length) >>> 0);
    this.content.append(prefix);
    this.content.append(value);
    const row = new HeaderEntry(namePtr, valuePtr);
    this.entries.name.push(row.name);
    this.entries.value.push(row.value);
    this.entries.len++;
  }
}
