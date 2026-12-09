"use on demand";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { aim } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { OfBytes2 } from "../ahead.ts";
import { StringArrayHashMap } from "./array-hash-map.ts";

export class StringMap implements Value {
  constructor(readonly map: Inline<Pinned<StringArrayHashMap<Bytes>>>) {}

  moved(): StringMap {
    return new StringMap(this.map.moved());
  }

  static init(dupeKeys: boolean): StringMap {
    return new StringMap(StringArrayHashMap.default2());
  }

  keys(this: Pinned<StringMap>): Lasting<Bytes[]> {
    return this.map.inner.getKeys();
  }

  values(this: Pinned<StringMap>): Lasting<Bytes[]> {
    return this.map.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
  }

  count(this: Pinned<StringMap>): usize {
    return this.map.inner.count();
  }

  /**
   * Dupe `value`; `key` is duped on miss regardless (`Box<[u8]>` forces a
   * copy), so the `dupeKeys` flag is kept for API parity only.
   */
  insert(this: Pinned<StringMap>, key: Bytes, value: Bytes): void {
    "use inline";
    const entry = pinned(this.map.getOrPutVec(key, OfBytes2));
    // get_or_put already boxed `key` on miss; duping again here would be
    // the same allocation, so skip it.
    aim<Bytes>(entry.valuePtr, kept(value));
  }

  /** Alias for `insert`. */
  put(this: Pinned<StringMap>, key: Bytes, value: Bytes): void {
    "use inline";
    this.insert(key, value);
  }
}
