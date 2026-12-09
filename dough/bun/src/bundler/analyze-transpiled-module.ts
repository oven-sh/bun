"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { orNull, unfailing } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { checkedAddUsize, checkedMulUsize } from "../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { load16, load32 } from "dough";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext4,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxEql_U8s_2,
  autoHashContextCtxHash_U8s_2,
} from "../collections/zig-hash-map.ts";
import { type ModuleInfo, serializeModuleInfo } from "../js-printer/index.ts";

type Flags = u8;

/**
 * A validated view over a serialized module record: the body bytes written
 * by `ModuleInfoDeserialized.serializeBody`
 * plus the string table its ids index. `to_js_module_record` walks the body
 * in place; nothing is widened or copied.
 *
 * `body` / `table` are lifetime-erased: they point either into the
 * executable's mapped section (`'static`) or into the `Owned` variant's bytes,
 * which live as long as `self`.
 */
export class ModuleInfoDeserialized implements Value {
  unused: u8 = 0;

  /**
   * The self-contained form (a module's own string table followed by its
   * body, as the runtime transpiler cache stores it). The bytes are copied
   * once; the record views the copy.
   */
  static create(source: Bytes): Pinned<ModuleInfoDeserialized> {
    "use inline";
    const owned = kept(source);
    const table = ModuleInfoStringTable.parse(owned);
    Body.parse(owned.subarray(table.byteLen));
    return new ModuleInfoDeserialized();
  }

  /**
   * Wrapper around `create` for use when loading from a cache. Returns
   * `null` on corrupt/truncated data.
   */
  static createFromCachedRecord(source: Bytes): Pinned<ModuleInfoDeserialized> | null {
    return orNull(() => ModuleInfoDeserialized.create(source), ThrownModuleInfoError);
  }
}

/**
 * The body split into its regions; every count has been bounds-checked
 * against the byte length, but ids are validated as they are read.
 */
class Body implements Value {
  static parse(body: Bytes): [Flags, Body] {
    const r = pinned(new Reader(body));
    const bytes = r.bytes(4);
    if (!(bytes.length === 4 && bytes[2] === 0 && bytes[3] === 0)) throw new ThrownModuleInfoError(true);
    const flags = bytes[0];
    const idWidth = bytes[1];
    width(idWidth);
    const requestedCount = r.u32();
    const recordCount = r.u32();
    if (saturatingAddUsize(requestedCount, recordCount) > r.rem.length) throw new ThrownModuleInfoError(true);
    r.bytes(recordCount);
    r.bytes(requestedCount);
    return [flags, new Body()];
  }
}

class Reader implements Value {
  constructor(public rem: Bytes) {}

  bytes(this: Pinned<Reader>, len: usize): Bytes {
    if (this.rem.length < len) throw new ThrownModuleInfoError(true);
    const head = this.rem.subarray(0, len);
    const rest = this.rem.subarray(len);
    this.rem = rest;
    return head;
  }

  u32(this: Pinned<Reader>): u32 {
    return load32(this.bytes(4), 0);
  }
}

function readUint(b: Bytes, width: usize): u32 {
  "use inline";
  if (width === 1) return b[0];
  if (width === 2) return load16(b, 0);
  return load32(b, 0);
}

function width(b: u8): usize {
  "use inline";
  if (b === 1 || b === 2 || b === 4) return b;
  throw new ThrownModuleInfoError(true);
}

/**
 * Borrowed view over a self-contained record's string table
 * (`serializeStringTable`).
 */
class ModuleInfoStringTable implements Value {
  constructor(
    /** Bytes the table occupies at the front of the slice it was parsed from. */
    readonly byteLen: usize,
  ) {}

  static parse(bytes: Bytes): ModuleInfoStringTable {
    if (bytes.length === 0) return new ModuleInfoStringTable(0);
    const r = pinned(new Reader(bytes));
    const bytes2 = r.bytes(4);
    if (!(bytes2.length === 4 && bytes2[1] === 0 && bytes2[2] === 0 && bytes2[3] === 0)) throw new ThrownModuleInfoError(true);
    const offsetWidth = bytes2[0];
    const offsetWidth2 = width(offsetWidth);
    const count = r.u32();
    const addUsize = checkedAddUsize(count, 1);
    const offsetsLen = addUsize !== null ? checkedMulUsize(addUsize, offsetWidth2) : null;
    if (offsetsLen === null) throw new ThrownModuleInfoError(true);
    const offsets = r.bytes(offsetsLen);
    if (!(offsetsLen % 2 === 0)) r.bytes(1);
    const total = readUint(offsets.subarray(offsetsLen - offsetWidth2), offsetWidth2);
    r.bytes(total);
    return new ModuleInfoStringTable(bytes.length - r.rem.length);
  }
}

/**
 * Interns every module's strings during a `--compile` link and serializes
 * the `ModuleInfoSlotTable` their bodies index.
 */
export class ModuleInfoSlotTableBuilder implements Value {
  constructor(
    readonly ids: Inline<Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext4>>>,
    readonly slots: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): ModuleInfoSlotTableBuilder {
    "use inline";
    return new ModuleInfoSlotTableBuilder(HashMap.default2(OfAutoHashContext4), new Vec<u32>());
  }

  /** Interns every string of `mi`; the result maps its local ids to table ids. */
  internAll(this: Pinned<ModuleInfoSlotTableBuilder>, mi: Pinned<ModuleInfo>, slotFor: (a: Bytes) => u32): Vec<u32> {
    const [stringsBuf, stringsLens] = mi.strings();
    const ids = pinned(roomy<u32>(stringsLens.length));
    let offset: usize = 0;
    for (const len of stringsLens) {
      const s = stringsBuf.subarray(offset, offset + len);
      offset += len;
      const id = this.ids.get(s, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
      if (id !== null) {
        ids.push(id);
        continue;
      }
      const id2 = this.slots.length;
      this.slots.push(slotFor(s));
      this.ids.insert_2(kept(s), id2, autoHashContextCtxEql_U8s);
      ids.push(id2);
    }
    return ids.moved();
  }

  /** Interns one string (a module key the pre-resolved graph names); returns its table id. */
  intern(this: Pinned<ModuleInfoSlotTableBuilder>, s: Bytes, slotFor: (a: Bytes) => u32): u32 {
    const id = this.ids.get(s, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    if (id !== null) return id;
    const id2 = this.slots.length;
    this.slots.push(slotFor(s));
    this.ids.insert_2(kept(s), id2, autoHashContextCtxEql_U8s);
    return id2;
  }

  count(this: Pinned<ModuleInfoSlotTableBuilder>): u32 {
    return this.slots.length;
  }

  serialize(this: Pinned<ModuleInfoSlotTableBuilder>): Buf {
    const out = pinned(new Buf(4 + this.slots.length * 4));
    out.add32(this.count());
    for (const slot of this.slots.all()) out.add32(slot);
    return out.moved();
  }
}

export function moduleInfoIntoDeserialized(self: Pinned<ModuleInfo>): Pinned<ModuleInfoDeserialized> {
  const bytes = serializeModuleInfo(self)!;
  return unfailing(() => ModuleInfoDeserialized.create(bytes), ThrownModuleInfoError);
}

class ThrownModuleInfoError {
  constructor(readonly error: true) {}
}
