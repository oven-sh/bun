"use on demand";
"use among threads";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { ArrayHashMap, AutoContext, autoContextEql_U32, autoContextHash_U32 } from "../collections/array-hash-map.ts";

export class IndexStringMap implements Value {
  constructor(readonly map: Inline<Pinned<ArrayHashMap<u32, Bytes>>>) {}

  moved(): IndexStringMap {
    return new IndexStringMap(this.map.moved());
  }

  static default(): IndexStringMap {
    "use inline";
    return new IndexStringMap(ArrayHashMap.default2<u32, Bytes, AutoContext, typeof AutoContext>(AutoContext));
  }

  get(this: Pinned<IndexStringMap>, index: u32): Bytes | null {
    return this.map.getU32(index);
  }

  put(this: Pinned<IndexStringMap>, index: u32, value: Bytes): void {
    "use inline";
    const duped = kept(value);
    // errdefer arena.free(duped) — deleted: `duped` is Drop, `?` handles cleanup.
    this.map.insertU32(index, duped, autoContextHash_U32, autoContextEql_U32);
  }
}
