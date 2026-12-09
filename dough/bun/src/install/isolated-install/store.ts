"use on demand";
"use among threads";
import { utf8Of } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut } from "../../../rust/bytes.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, roomy, searchBy } from "../../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import { isOnCharBoundary, strUtf8 } from "../../bun-core/string/immutable.ts";
import { type ArrayHashMap, autoContextEql_U32, autoContextHash_U32 } from "../../collections/array-hash-map.ts";
import type { MultiArrayListNodeNode, MultiArrayListStoreEntryEntry } from "../../collections/index.ts";
import { atomEq } from "../../common/answers.ts";
import type { Dependency } from "../../install-types/resolver-hooks.ts";
import type { Lockfile } from "../lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsResolution } from "../lockfile/package.ts";
import { type ResolutionType, TAG_Folder, TAG_Root } from "../resolution.ts";
import { Write } from "../../model/core/fmt.ts";
import { basename } from "../../paths/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { type SemverStringString, stringFmtStorePath, stringIsEmpty, stringOrder } from "../../semver/index.ts";
import { Wyhash } from "../../wyhash/index.ts";

class ResolutionSinkAsWrite_2 extends Write {
  constructor(readonly it: Pinned<ResolutionSink>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

export class Ids implements Value {
  constructor(
    readonly depId: u32,
    readonly pkgId: u32,
  ) {}
}

export class Store implements Value {
  constructor(
    /** Accessed from multiple threads */
    readonly entries: Pinned<MultiArrayListStoreEntryEntry>,
    readonly nodes: Pinned<MultiArrayListNodeNode>,
    /** `node_modules/.bun/node_modules` names other than that of the entry's `nodeId`. */
    readonly hiddenHoistKeys: Pinned<Vec<DependenciesItem>>,
  ) {}

  /** The dependency that created the entry and the package it resolves to. */
  ids(id: u32): Ids {
    "use inline";
    const nodeId = newIdGet(multiArrayListItemsNodeId(this.entries)[newIdGet(id)]);
    return new Ids(multiArrayListItemsDepId(this.nodes)[nodeId], multiArrayListItemsPkgId(this.nodes)[nodeId]);
  }

  /** Called from multiple threads. `parentDedupe` should not be shared between threads. */
  isCycle(id: u32, maybeParentId: u32, parentDedupe: Pinned<ArrayHashMap<u32, true>>): boolean {
    let i: usize = 0;
    const entryParents = multiArrayListItemsParents(this.entries);
    for (const parentId of entryParents[newIdGet(id)].all()) {
      if (newIdEq(parentId, 0xffffffff)) continue;
      if (newIdEq(parentId, maybeParentId)) return true;
      // OOM-only Result
      parentDedupe.putTrue(parentId, true, autoContextHash_U32, autoContextEql_U32);
    }
    let len: usize = parentDedupe.len();
    while (i < len) {
      // Capture key before mutating `parentDedupe`.
      const key = parentDedupe.getKeys()[i];
      for (const parentId of entryParents[newIdGet(key)].all()) {
        if (newIdEq(parentId, 0xffffffff)) continue;
        if (newIdEq(parentId, maybeParentId)) return true;
        // OOM-only Result
        parentDedupe.putTrue(parentId, true, autoContextHash_U32, autoContextEql_U32);
        len = parentDedupe.len();
      }
      i++;
    }
    return false;
  }
}

export function newIdEq(self: u32, other: u32): boolean {
  return self === other;
}

export function newIdDefault(): u32 {
  return 0xffffffff;
}

export function newIdFrom(id: u32): u32 {
  return id;
}

export function newIdGet(self: u32): u32 {
  return self;
}

export function newIdTryGet(self: u32): u32 | null {
  "use inline";
  if (atomEq(self, 0xffffffff)) return null;
  return self;
}

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
class EntryColumnsMut implements Value {
  constructor(
    public nodeId: Lasting<u32[]>,
    readonly dependencies: Lasting<Pinned<OrderedArraySet<DependenciesItem>>[]>,
    readonly parents: Lasting<Pinned<Vec<u32>>[]>,
    readonly peerHash: Lasting<PeerHash[]>,
    readonly entryHash: Lasting<u64[]>,
  ) {}
}

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
class NodeColumnsMut implements Value {
  constructor(
    public depId: Lasting<u32[]>,
    readonly pkgId: Lasting<u32[]>,
    readonly parentId: Lasting<u32[]>,
    readonly dependencies: Lasting<Pinned<Vec<Ids>>[]>,
    readonly peers: Lasting<Pinned<OrderedArraySet<TransitivePeer>>[]>,
    readonly nodes: Lasting<Pinned<Vec<u32>>[]>,
  ) {}
}

export class OrderedArraySet<T> implements Value {
  constructor(readonly list: Inline<Pinned<Vec<T>>>) {}

  moved(): OrderedArraySet<T> {
    return new OrderedArraySet<T>(this.list.moved());
  }

  become(this: Pinned<OrderedArraySet<T>>, other: OrderedArraySet<T>): void {
    this.list.become(other.list);
  }

  clone(this: Pinned<OrderedArraySet<T>>): OrderedArraySet<T> {
    return new OrderedArraySet<T>(this.list.clone());
  }

  static default(): OrderedArraySet<DependenciesItem> {
    return OrderedArraySet.EMPTY<DependenciesItem>().moved();
  }

  static EMPTY<T>(): Pinned<OrderedArraySet<T>> {
    return new OrderedArraySet<T>(new Vec<T>());
  }

  static initCapacity(n: usize): OrderedArraySet<DependenciesItem> {
    "use inline";
    // allocator param dropped — global mimalloc
    return new OrderedArraySet<DependenciesItem>(roomy<DependenciesItem>(n));
  }

  slice(this: Pinned<OrderedArraySet<T>>): Lasting<T[]> {
    return this.list.all();
  }

  len(this: Pinned<OrderedArraySet<T>>): usize {
    return this.list.length;
  }

  eql(
    this: Pinned<OrderedArraySet<TransitivePeer>>,
    r: Pinned<OrderedArraySet<TransitivePeer>>,
    ctx: TransitivePeerOrderedArraySetCtx,
  ): boolean {
    if (this.list.length !== r.list.length) return false;
    const all = this.list.all();
    const transitivePeers = r.list.all();
    const count = Math.min(all.length, transitivePeers.length);
    for (let i = 0; i < count; i++) {
      const lItem = all[i];
      const rItem = transitivePeers[i];
      if (!ctx.eql(lItem, rItem)) return false;
    }
    return true;
  }

  insert<U extends { order(l: T, r: T): int }>(this: Pinned<OrderedArraySet<T>>, new_: T, ctx: U): void {
    "use inline";
    // allocator param dropped — global mimalloc
    const found = searchBy(this.list.all(), given => ctx.order(given, new_));
    if (found instanceof ThrownUsize) {
      const i = found.error;
      this.list.insert(i, new_);
    }
  }
}

export function multiArrayListEntryColumnsSplitMut(self: Pinned<MultiArrayListStoreEntryEntry>): EntryColumnsMut {
  "use inline";
  const len = self.len;
  return new EntryColumnsMut(
    subarray(self.nodeId.room, 0, len),
    subarray(self.dependencies.room, 0, len),
    subarray(self.parents.room, 0, len),
    subarray(self.peerHash.room, 0, len),
    subarray(self.entryHash.room, 0, len),
  );
}

export function multiArrayListNodeColumnsSplitMut(self: Pinned<MultiArrayListNodeNode>): NodeColumnsMut {
  "use inline";
  const len = self.len;
  return new NodeColumnsMut(
    subarray(self.depId.room, 0, len),
    subarray(self.pkgId.room, 0, len),
    subarray(self.parentId.room, 0, len),
    subarray(self.dependencies.room, 0, len),
    subarray(self.peers.room, 0, len),
    subarray(self.nodes.room, 0, len),
  );
}

export function multiArrayListItemsDepId(self: Pinned<MultiArrayListNodeNode>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.depId.all();
}

export function multiArrayListEntryColumnsItemsDependencies(
  self: Pinned<MultiArrayListStoreEntryEntry>,
): Lasting<Pinned<OrderedArraySet<DependenciesItem>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dependencies.all();
}

export function multiArrayListNodeColumnsItemsDependencies(self: Pinned<MultiArrayListNodeNode>): Lasting<Pinned<Vec<Ids>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dependencies.all();
}

export function multiArrayListItemsEntryHash(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<u64[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.entryHash.all();
}

export function multiArrayListItemsHoisted(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<boolean[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.hoisted.all();
}

export function multiArrayListItemsNestedFolder(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<boolean[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.nestedFolder.all();
}

export function multiArrayListItemsNodeId(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.nodeId.all();
}

export function multiArrayListItemsNodes(self: Pinned<MultiArrayListNodeNode>): Lasting<Pinned<Vec<u32>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.nodes.all();
}

export function multiArrayListItemsParentId(self: Pinned<MultiArrayListNodeNode>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.parentId.all();
}

export function multiArrayListItemsParents(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<Pinned<Vec<u32>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.parents.all();
}

function multiArrayListItemsPeerHash(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<PeerHash[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.peerHash.all();
}

export function multiArrayListItemsPeers(self: Pinned<MultiArrayListNodeNode>): Lasting<Pinned<OrderedArraySet<TransitivePeer>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.peers.all();
}

export function multiArrayListItemsPkgId(self: Pinned<MultiArrayListNodeNode>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.pkgId.all();
}

export function multiArrayListItemsStep(self: Pinned<MultiArrayListStoreEntryEntry>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.step.all();
}

export function multiArrayListItemsDependenciesMut(
  self: Pinned<MultiArrayListStoreEntryEntry>,
): Lasting<Pinned<OrderedArraySet<DependenciesItem>>[]> {
  return self.dependencies.all();
}

export class Entry implements Value {
  readonly stepAt: Inline<Lasting<u32[]>, 1>;

  get step(): u32 {
    return this.stepAt[0];
  }

  set step(x: u32) {
    this.stepAt[0] = x;
  }

  constructor(
    readonly nodeId: u32,
    readonly dependencies: Inline<Pinned<OrderedArraySet<DependenciesItem>>>,
    readonly parents: Inline<Pinned<Vec<u32>>>,
    step: u32,
    readonly hoisted: boolean,
    /**
     * It only exists inside the packages that declare it, so it has no store directory, task
     * or hoist slot.
     */
    readonly nestedFolder: boolean,
    /**
     * For a `file:` or URL tarball, this also covers the pinned integrity. Without peers, it's
     * the integrity's first 8 bytes.
     */
    readonly peerHash: PeerHash,
    /**
     * Content hash of (package + sorted resolved dependency global-store keys),
     * used to key the global virtual store at `<cache>/links/<storepath>-<entry_hash>/`.
     * Two projects that resolve the same package to the same dependency closure
     * share one global-store entry; if a transitive dep version differs, the
     * hash differs and a new global-store entry is created. Computed after the
     * store is built (see `computeEntryHashes`). 0 means "do not use global store"
     * (root, workspace, folder, symlink, patched).
     */
    readonly entryHash: u64,
  ) {
    this.stepAt = [step];
  }
}

export type PeerHash = u64;

export const PEER_HASH_NONE: PeerHash = 0n;

export function peerHashFrom(int_: u64): PeerHash {
  return int_;
}

/** Bounds the entry name so the lifecycle-script cwd fits Windows' MAX_PATH; 80 keeps versions and `github+owner+repo+<sha>` verbatim. */
const MAX_RESOLUTION_LEN: usize = 80;

/** Longer resolutions become `<leading bytes>+<16 hex wyhash of the whole text>`, `MAX_RESOLUTION_LEN` bytes at most. */
const CUT_RESOLUTION_LEN: usize = MAX_RESOLUTION_LEN - "+".length - 16;

/** The first `MAX_RESOLUTION_LEN` bytes written, plus the length and hash of all of them. */
class ResolutionSink implements Value {
  constructor(
    readonly buf: Inline<Bytes, 80>,
    public len: usize,
    readonly hasher: Inline<Pinned<Wyhash>>,
  ) {}

  writeStr(this: Pinned<ResolutionSink>, s: string): true | null {
    if (this.len <= 80) {
      const room = cut(this.buf, this.len, 80);
      const n = Math.min(s.length, room.length);
      room.set(bytesNear(s.slice(0, n)));
    }
    this.len += s.length;
    this.hasher.update(bytesNear(s));
    return true;
  }
}

function writeResolution(f: Formatter, resolution: string): true | null {
  const sink = pinned(new ResolutionSink(new Uint8Array(80), 0, Wyhash.init(0n).moved()));
  const writeStr: true | null = new ResolutionSinkAsWrite_2(sink).writeStr(resolution);
  if (writeStr === null) return null;
  if (sink.len <= MAX_RESOLUTION_LEN) {
    const strUtf82 = strUtf8(cut(sink.buf, 0, sink.len));
    if (strUtf82 === null) return null;
    f.add(strUtf82);
    return true;
  }
  let cut2: usize = CUT_RESOLUTION_LEN;
  while (!isOnCharBoundary(sink.buf, cut2)) cut2--;
  const strUtf82 = strUtf8(cut(sink.buf, 0, cut2));
  if (strUtf82 === null) return null;
  f.add(strUtf82);
  const how = Formatter.with(1761607712, 16, null);
  f.add(`+${how.number(sink.hasher.final().toString(16), "0x")}`);
  return true;
}

/**
 * `name@version` (or `name@file+path` / `name@root`) without the `+peerhash` suffix.
 * The resolution part is bounded by `MAX_RESOLUTION_LEN`.
 */
class StoreKeyFormatter implements Value {
  constructor(
    readonly name: SemverStringString,
    readonly resolution: Pinned<ResolutionType<u64>>,
    readonly stringBuf: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    const { stringBuf, name: pkgName, resolution: pkgRes } = this;
    if (pkgRes.tag === TAG_Root) {
      if (stringIsEmpty(pkgName)) {
        f.add(asUtf8(basename(FileSystem.get().topLevelDir())));
        return true;
      }
      f.add(`${displayed(stringFmtStorePath(pkgName, stringBuf))}@root`);
      return true;
    }
    if (pkgRes.tag === TAG_Folder) {
      const folder = pkgRes.folder();
      f.add(`${displayed(stringFmtStorePath(pkgName, stringBuf))}@`);
      return writeResolution(f, `file+${displayed(stringFmtStorePath(folder, stringBuf))}`);
    }
    f.add(`${displayed(stringFmtStorePath(pkgName, stringBuf))}@`);
    return writeResolution(f, displayed(pkgRes.fmtStorePath(stringBuf)));
  }
}

export function fmtStoreKey(name: SemverStringString, resolution: Pinned<ResolutionType<u64>>, stringBuf: Bytes): StoreKeyFormatter {
  return new StoreKeyFormatter(name, resolution, stringBuf);
}

export class StorePathFormatter implements Value {
  constructor(
    readonly pkgId: u32,
    readonly peerHash: PeerHash,
    readonly lockfile: Lockfile,
  ) {}

  fmt(f: Formatter): true | null {
    const { pkgId, peerHash } = this;
    const pkgs = this.lockfile.packages;
    f.add(
      displayed(
        fmtStoreKey(
          multiArrayListItemsName(pkgs)[pkgId],
          multiArrayListItemsResolution(pkgs)[pkgId],
          this.lockfile.buffers.stringBytes.bytes(),
        ),
      ),
    );
    if (peerHash !== PEER_HASH_NONE) {
      const how = Formatter.with(1761607712, 16, null);
      f.add(`+${how.number(peerHash.toString(16), "0x")}`);
    }
    return true;
  }
}

export function fmtStorePath(entryId: u32, store: Store, lockfile: Lockfile): StorePathFormatter {
  return new StorePathFormatter(store.ids(entryId).pkgId, multiArrayListItemsPeerHash(store.entries)[newIdGet(entryId)], lockfile);
}

class GlobalStorePathFormatter implements Value {
  constructor(
    readonly inner: StorePathFormatter,
    readonly entryHash: u64,
  ) {}

  fmt(f: Formatter): true | null {
    if (this.inner.fmt(f) === null) return null;
    const how = Formatter.with(1761607712, 16, null);
    f.add(`-${how.number(this.entryHash.toString(16), "0x")}`);
    return true;
  }
}

/**
 * Like `fmtStorePath` but suffixes the entry's content hash so the
 * resulting name is safe to use as a key in the shared global virtual
 * store (different dependency closures get different directory names).
 */
export function fmtGlobalStorePath(entryId: u32, store: Store, lockfile: Lockfile): GlobalStorePathFormatter {
  "use inline";
  return new GlobalStorePathFormatter(
    fmtStorePath(entryId, store, lockfile),
    multiArrayListItemsEntryHash(store.entries)[newIdGet(entryId)],
  );
}

export class DependenciesItem implements Value {
  constructor(
    readonly entryId: u32,
    readonly depId: u32,
  ) {}
}

export class DependenciesOrderedArraySetCtx implements Value {
  constructor(
    readonly stringBuf: Bytes,
    readonly dependencies: Lasting<Pinned<Dependency>[]>,
  ) {}

  order(l: DependenciesItem, r: DependenciesItem): int {
    const dependencies = this.dependencies;
    const lDep = dependencies[l.depId];
    const rDep = dependencies[r.depId];
    if (newIdEq(l.entryId, r.entryId) && lDep.nameHash === rDep.nameHash) return 0;
    // TODO: y r doing
    if (newIdEq(l.entryId, 0xffffffff)) {
      if (newIdEq(r.entryId, 0xffffffff)) return 0;
      return -1;
    }
    if (newIdEq(r.entryId, 0xffffffff)) {
      if (newIdEq(l.entryId, 0xffffffff)) return 0;
      return 1;
    }
    const stringBuf = this.stringBuf;
    const lDepName = lDep.name;
    const rDepName = rDep.name;
    return stringOrder(lDepName, rDepName, stringBuf, stringBuf);
  }
}

export class Node implements Value {
  constructor(
    readonly depId: u32,
    readonly pkgId: u32,
    readonly parentId: u32,
    readonly dependencies: Pinned<Vec<Ids>>,
    readonly peers: Pinned<OrderedArraySet<TransitivePeer>>,
    readonly nodes: Pinned<Vec<u32>>,
  ) {}
}

export class TransitivePeer implements Value {
  constructor(
    readonly depId: u32,
    readonly pkgId: u32,
    readonly autoInstalled: boolean,
  ) {}
}

export class TransitivePeerOrderedArraySetCtx implements Value {
  constructor(
    readonly stringBuf: Bytes,
    readonly pkgNames: Lasting<SemverStringString[]>,
  ) {}

  eql(lItem: TransitivePeer, rItem: TransitivePeer): boolean {
    return lItem.pkgId === rItem.pkgId;
  }

  order(l: TransitivePeer, r: TransitivePeer): int {
    const lPkgId = l.pkgId;
    const rPkgId = r.pkgId;
    if (lPkgId === rPkgId) return 0;
    const stringBuf = this.stringBuf;
    const pkgNames = this.pkgNames;
    const lPkgName = pkgNames[lPkgId];
    const rPkgName = pkgNames[rPkgId];
    return stringOrder(lPkgName, rPkgName, stringBuf, stringBuf);
  }
}
