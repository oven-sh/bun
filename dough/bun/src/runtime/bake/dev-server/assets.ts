"use on demand";
import { bytesOf64, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { bytesToHexLower } from "../../../bun-core/fmt.ts";
import { genericIndexGet, genericIndexGetUsize, genericIndexInit } from "../../../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  MapEntryKind,
  StringArrayHashMap,
  autoContextEql_U64,
  autoContextHash_U64,
} from "../../../collections/array-hash-map.ts";
import { u64Hash } from "../../../common/answers.ts";
import type { MimeType } from "../../../http-types/mime-type.ts";
import type { RefPtr } from "../../../ptr/index.ts";
import { FileKind } from "./index.ts";
import type { DevServer } from "./render.ts";
import { dropBlobAny } from "../../members.ts";
import { InitFromBytesOptions, StaticRoute } from "../../server/static-route.ts";
import type { BlobAny } from "../../webcore/blob.ts";

export class Assets implements Value {
  constructor(
    /**
     * Keys are absolute paths. `StringArrayHashMap` stores owned `Box<[u8]>`
     * keys.
     */
    readonly pathMap: Inline<Pinned<StringArrayHashMap<u32>>>,
    /**
     * Content-addressable store. Multiple paths can point to the same content
     * hash, tracked by `refs`.
     */
    readonly files: Inline<Pinned<ArrayHashMap<u64, Pinned<RefPtr<Pinned<StaticRoute>>>>>>,
    /** Parallel to `files`. Never `0`. */
    readonly refs: Inline<Pinned<Vec<u32>>>,
    /** When mutating `files`'s keys, the map must be reindexed to function. */
    public needsReindex: boolean,
  ) {}

  moved(): Assets {
    return new Assets(this.pathMap.moved(), this.files.moved(), this.refs.moved(), this.needsReindex);
  }

  become(this: Pinned<Assets>, other: Assets): void {
    this.pathMap.become(other.pathMap);
    this.files.become(other.files);
    this.refs.become(other.refs);
    this.needsReindex = other.needsReindex;
  }

  static default(): Pinned<Assets> {
    return new Assets(
      /* pathMap */ StringArrayHashMap.default2(),
      /* files */ ArrayHashMap.default2<u64, Pinned<RefPtr<Pinned<StaticRoute>>>, AutoContext, typeof AutoContext>(AutoContext),
      /* refs */ new Vec<u32>(),
      /* needsReindex */ false,
    );
  }

  getHash(this: Pinned<Assets>, path: Bytes): u64 | null {
    "use inline";
    const genericIndex = this.pathMap.get(path);
    return genericIndex !== null ? this.files.getKeys()[genericIndexGetUsize(genericIndex)] : null;
  }

  unrefByIndex(this: Pinned<Assets>, index: u32, decCount: u32): void {
    const at = genericIndexGetUsize(index);
    this.refs.room[at] = (this.refs.room[at] - decCount) >>> 0;
    if (this.refs.room[genericIndexGetUsize(index)] === 0) {
      this.files.swapRemoveAtU64(genericIndexGetUsize(index))[1].drop(StaticRoute);
      this.refs.swapRemoveNumber(genericIndexGetUsize(index));
      // `swapRemove` moved the entry that was at the old last index into
      // `index`'s slot. Any `pathMap` value that still points at the old
      // last index (now equal to `files.count()`) must be patched to point
      // at the new slot, otherwise the next lookup for that path would read
      // past the end of `files`/`refs`, or alias an unrelated asset if a
      // new entry is appended afterwards.
      const movedFrom = this.files.count();
      if (movedFrom !== genericIndexGet<u32>(index)) {
        const all = this.pathMap.inner.valuesMut();
        for (let i = 0; i < all.length; i++) if (genericIndexGet<u32>(all[i]) === movedFrom) all[i] = index;
      }
    }
  }

  unrefByPath(this: Pinned<Assets>, path: Bytes): void {
    "use inline";
    const entry = this.pathMap.fetchSwapRemove(path);
    if (entry === null) return;
    this.unrefByIndex(entry.value, 1);
  }

  /** `Assets.reindexIfNeeded`. */
  reindexIfNeeded(this: Pinned<Assets>): void {
    "use inline";
    if (this.needsReindex) {
      this.files.reIndex(u64Hash);
      this.needsReindex = false;
    }
  }

  /** Look up a `StaticRoute` by content hash. */
  get(this: Pinned<Assets>, contentHash: u64): Pinned<RefPtr<Pinned<StaticRoute>>> | null {
    return this.files.get_2(contentHash, autoContextHash_U64, autoContextEql_U64);
  }
}

/**
 * When an asset is overwritten, it receives a new URL to get around
 * browser caching. The old URL is immediately revoked.
 *
 * `absPath` is not allocated. Ownership of `contents` is transferred to
 * this function.
 */
export function replaceAssetPath(self: DevServer, absPath: Bytes, contents: BlobAny, mimeType: MimeType, contentHash: u64): u32 {
  let contentsLives = true;
  try {
    const graphs = self.graphs;
    const assets = graphs.assets;
    // Invariant: `files.count() == refs.len()`, re-checked before each
    // return below.
    // Hex-encodes the *native-endian bytes* of the u64.
    const hexBuf = zeros(16);
    bytesToHexLower(bytesOf64(contentHash), hexBuf);
    // `gop` holds key/value ptrs into `pathMap` and cannot stay live
    // across calls that take `&mut Assets`. Capture `index` /
    // `foundExisting` and re-derive the value slot at the end instead.
    const gop = pinned(assets.pathMap.getOrPutU32(absPath));
    const { index: pathIndex, foundExisting } = gop;
    const existingEntry = foundExisting ? aimed<u32>(gop.valuePtr) : null;
    if (!foundExisting) {
      // Locate a stable pointer for the file path.
      // `StringArrayHashMap` owns its keys as `Box<[u8]>`, and
      // `getOrPut` already boxed `absPath` on insert, so no key
      // reassignment is needed — `insertEmpty` is still called for its
      // side effect of registering the file in the client graph.
      graphs.client.insertEmpty(absPath, FileKind.Unknown);
    } else {
      const entryIndex = existingEntry!;
      // When there is one reference to the asset, the entry can be
      // replaced in-place with the new asset.
      if (assets.refs.room[genericIndexGetUsize(entryIndex)] === 1) {
        assets.files.keysMut()[genericIndexGetUsize(entryIndex)] = contentHash;
        contentsLives = false;
        const next = StaticRoute.initFromAnyBlob(contents, new InitFromBytesOptions(self.server, mimeType, 200));
        const at = genericIndexGetUsize(entryIndex);
        const valuesMut = assets.files.valuesMut();
        valuesMut[at].drop(StaticRoute);
        valuesMut[at] = next;
        // `ArrayHashMap<u64, _>` keys the entry on the hash itself.
        assets.needsReindex = true;
        return entryIndex;
      }
      const at = genericIndexGetUsize(entryIndex);
      assets.refs.room[at] = (assets.refs.room[at] - 1) >>> 0;
    }
    assets.reindexIfNeeded();
    const assetsEntry = assets.files.entry(contentHash, autoContextHash_U64, autoContextEql_U64);
    let fileIndex: usize;
    if (assetsEntry.kind === MapEntryKind.Vacant) {
      const vacant = assetsEntry.value;
      const vacantFileIndex = vacant.index();
      contentsLives = false;
      vacant.insert_2(StaticRoute.initFromAnyBlob(contents, new InitFromBytesOptions(self.server, mimeType, 200)));
      assets.refs.push(1);
      fileIndex = vacantFileIndex;
    } else {
      const occupied = assetsEntry.value;
      const occupiedFileIndex = occupied.idx;
      assets.refs.room[occupiedFileIndex] = (assets.refs.room[occupiedFileIndex] + 1) >>> 0;
      fileIndex = occupiedFileIndex;
    }
    const entry = genericIndexInit<u32>(fileIndex);
    assets.pathMap.inner.valuesMut()[pathIndex] = entry;
    return entry;
  } finally {
    if (contentsLives) dropBlobAny(contents);
  }
}
