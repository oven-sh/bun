"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { caught, failureOf, unfailing, unreachable } from "../../../../rust/core.ts";
import { maxI64 } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, i64, int, letters, u64, wrapI64, wrapU64 } from "dough";
import { IS_MAC } from "../../../bun-core/env.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import {
  PercentEncodeError,
  ThrownPercentEncodeError,
  immutableCountChar,
  percentEncodeWrite,
} from "../../../bun-core/string/immutable.ts";
import { StringJoiner } from "../../../bun-core/string/string-joiner.ts";
import { Timespec, TimespecMockMode, genericIndexGet, vecWriteAll } from "../../../bun-core/util.ts";
import { Side } from "../../../bundler/bundle-v2.ts";
import {
  ArrayHashMap,
  AutoContext,
  autoContextEql_SourceMapStoreKey,
  autoContextHash_SourceMapStoreKey,
} from "../../../collections/array-hash-map.ts";
import { LinearFifo2, STATIC_BUFFER_POWERS_OF_TWO_WeakRef16, staticBufferAsMutSlice } from "../../../collections/index.ts";
import { idEq, u64Hash } from "../../../common/answers.ts";
import { type EventLoopTimer, OwnedTimer, State, Tag } from "../../../event-loop/event-loop-timer.ts";
import { ThrownJsPrinterErrorError } from "../../../js-printer/error.ts";
import { writePreQuotedString } from "../../../js-printer/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { flush } from "../../../model/core/output.ts";
import { node } from "../../../model/event-loop.ts";
import { virtualMachineGet, virtualMachineTimerInsert } from "../../../model/jsc/virtual-machine.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { toPortable } from "../../../paths/portable.ts";
import { ChunkKind } from "./index.ts";
import { type PackedMapShared, SharedKind, sharedGet } from "./packed-map.ts";
import { getHmrRuntime } from "../hmr-runtime.ts";
import { ErrorKind, ThrownRuntimeErrorError, errorFromSourcemapErrorError } from "../../error.ts";
import { runtimeState } from "../../jsc-hooks.ts";
import { ThrownSourcemapErrorError, errorMessage } from "../../../sourcemap/error.ts";
import { SourceMapState, ThrownParseFail, appendSourceMapChunk } from "../../../sourcemap/index.ts";
import { List, ParseOptions, parse } from "../../../sourcemap/mapping.ts";
import type { ParsedSourceMap } from "../../../sourcemap/parsed-source-map.ts";

const DID_NOT_HAVE: Bytes = letters(
  ',"// Did not have source contents for this file.\n// This is a bug in Bun\'s bundler and should be reported with a reproduction."',
);

const SOURCESCONTENT_BUN_S: Bytes = letters('],"sourcesContent":["// (Bun\'s internal HMR runtime is minified)"');

export function optionSourceMapStoreGetResultDefault(): GetResult | null {
  return null;
}

/** See `SourceId` for what the content of u64 is. */
export type Key = u64;

export function keyInit(v: u64): Key {
  return v;
}

/**
 * Route bundle keys clear the bottom 32 bits of this value, using only the
 * top 32 bits to represent the map. For JS chunks, these bottom 32 bits are
 * used as an index into `dev.routeBundles` to know what route it refers to.
 *
 * HMR patches set the bottom bit to `1`, and use the remaining 63 bits as
 * an ID. This is fine since the JS chunks are never served after the update
 * is emitted.
 */
type SourceId = u64;

export function sourceIdKind(self: SourceId): ChunkKind {
  "use inline";
  if ((self & 1n) === 0n) return ChunkKind.InitialResponse;
  return ChunkKind.HmrChunk;
}

const WEAK_REF_EXPIRY_SECONDS: i64 = 10n;
const WEAK_REF_ENTRY_MAX: usize = 16;

/**
 * IncrementalGraph stores partial source maps for each file. A
 * `SourceMapStore.Entry` is the information + refcount holder to
 * construct the actual JSON file associated with a bundle/hot update.
 */
export class Entry implements Value {
  constructor(
    /**
     * Sum of:
     * - How many active sockets have code that could reference this source map?
     * - For route bundle client scripts, +1 until invalidation.
     */
    public refCount: u32,
    /** Indexes are off by one because this excludes the HMR Runtime. */
    public paths: Lasting<Bytes[]>,
    /** Indexes are off by one because this excludes the HMR Runtime. */
    readonly files: Inline<Pinned<Vec<PackedMapShared>>>,
    /**
     * The memory cost can be shared between many entries and IncrementalGraph
     * so this is only used for eviction logic, to pretend this was the only
     * entry. To compute the memory cost of DevServer, this cannot be used.
     */
    public overlappingMemoryCost: u32,
  ) {}

  become(this: Pinned<Entry>, other: Entry): void {
    this.refCount = other.refCount;
    this.paths = other.paths;
    this.files.become(other.files);
    this.overlappingMemoryCost = other.overlappingMemoryCost;
  }

  static default(): Pinned<Entry> {
    return Entry.default2();
  }

  static default2(): Pinned<Entry> {
    return new Entry(/* refCount */ 0, /* paths */ [], /* files */ new Vec<PackedMapShared>(), /* overlappingMemoryCost */ 0);
  }

  /** `SourceMapStore.Entry.renderMappings`. */
  renderMappings(this: Pinned<Entry>, kind: ChunkKind): Buf {
    const j = StringJoiner.default();
    j.pushStatic(letters("AAAA"));
    this.joinVlq(kind, j, Side.Client);
    return Buf.of(j.done());
  }

  /** `SourceMapStore.Entry.renderJSON`. */
  renderJson(this: Pinned<Entry>, kind: ChunkKind, side: Side): Buf {
    const mapFiles = this.files.all();
    const paths = this.paths;
    const j = StringJoiner.default();
    //Bun/Bun HMR Runtime""#);
    j.pushStatic(letters('{"version":3,"sources":["bun://Bun/Bun HMR Runtime"'));
    // This buffer is temporary, holding the quoted source paths, joined with commas.
    // `percentEncodeWrite` takes `&mut Vec<u8>`.
    const sourceMapStrings = pinned(new Buf());
    for (const nativeFilePath of paths) {
      sourceMapStrings.push(ch(","));
      const path = cowDeref_U8s(toPortable(nativeFilePath));
      if (isAbsolute(path)) {
        // On the client we prefix the sourcemap path with "file://" and
        // percent encode it
        if (side === Side.Client) sourceMapStrings.add(letters('"file://'));
        else sourceMapStrings.push(ch('"'));
        // invalid but must not crash
        // UNC namespace -> file://server/share/path.ext
        // posix paths always start with '/'
        // -> file:///path/to/file.js
        // windows drive letter paths have the extra slash added
        // -> file:///C:/path/to/file.js
        const result = failureOf(() => Entry.encodeSourceMapPath(side, path, sourceMapStrings), ThrownEncodeSourceMapPathError);
        if (!!(result instanceof ThrownEncodeSourceMapPathError)) {
          if (result instanceof ThrownEncodeSourceMapPathError && result.error === EncodeSourceMapPathError.IncompleteUTF8) unreachable();
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.Alloc });
        }
        sourceMapStrings.push(ch('"'));
      } else {
        sourceMapStrings.addShort(0x2f2f3a6e756222n, 7);
        const result = failureOf(() => percentEncodeWrite(path, sourceMapStrings), ThrownPercentEncodeError);
        if (!!(result instanceof ThrownPercentEncodeError)) {
          if (result instanceof ThrownPercentEncodeError && result.error === PercentEncodeError.IncompleteUTF8) unreachable();
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.Alloc });
        }
        sourceMapStrings.push(ch('"'));
      }
    }
    // `pushStatic` borrows the buffer for the lifetime of `j`;
    // `sourceMapStrings` outlives `j.doneWithEnd()` below so the
    // borrow is sound.
    j.pushStatic(sourceMapStrings.bytes());
    // (Bun's internal HMR runtime is minified)""#);
    j.pushStatic(SOURCESCONTENT_BUN_S);
    for (const chunk of mapFiles) {
      const sourceMap = sharedGet(chunk);
      if (sourceMap === null) {
        // For empty chunks, put a blank entry. This allows HTML files to get their stack
        // remapped, despite having no actual mappings.
        j.pushStatic(letters(',""'));
        continue;
      }
      j.pushStatic(letters(","));
      const quotedSlice = sourceMap.escapedSource;
      // vlq without source contents!
      if (quotedSlice.length === 0) {
        j.pushStatic(DID_NOT_HAVE);
        continue;
      }
      // Store the location of the source file. Since it is going
      // to be stored regardless for use by the served source map.
      // These 8 bytes per file allow remapping sources without
      // reading from disk, as well as ensuring that remaps to
      // this exact sourcemap can print the previous state of
      // the code when it was modified.
      j.pushStatic(quotedSlice);
    }
    // This first mapping makes the bytes from line 0 column 0 to the next mapping
    j.pushStatic(letters('],"names":[],"mappings":"AAAA'));
    this.joinVlq(kind, j, side);
    const jsonBytes = pinned(Buf.of(j.doneWithEnd(letters('"}'))));
    // errdefer @compileError("last try should be the final alloc") — no further fallible ops below.
    return jsonBytes.moved();
  }

  static encodeSourceMapPath(side: Side, utf8Input: Bytes, out: Pinned<Buf>): void {
    // On the client, percent encode everything so it works in the browser
    if (side === Side.Client) {
      viaPercentEncodeError(() => percentEncodeWrite(utf8Input, out));
      return;
    }
    if (writePreQuotedString(utf8Input, out, vecWriteAll) instanceof ThrownJsPrinterErrorError) {
      throw new ThrownEncodeSourceMapPathError(EncodeSourceMapPathError.OutOfMemory);
    }
  }

  joinVlq(this: Pinned<Entry>, kind: ChunkKind, j: Pinned<StringJoiner>, side: Side): void {
    const mapFiles = this.files.all();
    // Only the line count of the prefix matters here; the literal has
    // exactly one '\n'.
    const runtimeLineCount =
      kind === ChunkKind.InitialResponse ? getHmrRuntime(Side.Client).lineCount : immutableCountChar(HMR_CHUNK_PREFIX, 10) >>> 0;
    let prevEndState: Pinned<SourceMapState> = new SourceMapState(
      /* generatedLine */ 0,
      /* generatedColumn */ 0,
      /* sourceIndex */ 0,
      /* originalLine */ 0,
      /* originalColumn */ 0,
    );
    // The runtime.line_count counts newlines (e.g., 2941 for a 2942-line file).
    // The runtime ends at line 2942 with })({ so modules start after that.
    let linesBetween: u32 = runtimeLineCount;
    // Join all of the mappings together.
    for (let i = 0; i < mapFiles.length; i++) {
      const file = mapFiles[i];
      // NOTE: It is too late to compute the line count since the bundled text may
      // have been freed already. For example, a HMR chunk is never persisted.
      // We could return an error here but what would be a better behavior for renderJSON and renderMappings?
      // This is a dev server, crashing is not a good DX, we could fail the request but that's not a good DX either.
      switch (file.kind) {
        case SharedKind.Some: {
          const sourceMap = file.value;
          const sourceIndex = i + 1;
          const content = sourceMap.it.value.value;
          const startState = pinned(
            new SourceMapState(
              /* generatedLine */ linesBetween,
              /* generatedColumn */ 0,
              sourceIndex,
              /* originalLine */ 0,
              /* originalColumn */ 0,
            ),
          );
          linesBetween = 0;
          const result = appendSourceMapChunk(j, prevEndState, startState, content.vlq_);
          let e: ThrownSourcemapErrorError;
          if (result instanceof ThrownSourcemapErrorError) {
            e = result;
            throw new ThrownRuntimeErrorError(errorFromSourcemapErrorError(e.error));
          }
          prevEndState = new SourceMapState(
            /* generatedLine */ 0,
            /* generatedColumn */ 0,
            sourceIndex,
            content.endState.originalLine,
            content.endState.originalColumn,
          );
          break;
        }
        case SharedKind.LineCount: {
          const count = file.value;
          // - Empty file has no breakpoints that could remap.
          // - Codegen of HTML files cannot throw.
          linesBetween = (linesBetween + genericIndexGet<u32>(count)) >>> 0;
          break;
        }
        case SharedKind.None:
          break;
      }
    }
  }
}

const HMR_CHUNK_PREFIX: Bytes = bytesOf('self[Symbol.for("bun:hmr")]({\n');

const enum EncodeSourceMapPathError {
  OutOfMemory,
  IncompleteUTF8,
}

function encodeSourceMapPathErrorFrom(e: PercentEncodeError): EncodeSourceMapPathError {
  "use inline";
  if (e === PercentEncodeError.IncompleteUTF8) return EncodeSourceMapPathError.IncompleteUTF8;
  return EncodeSourceMapPathError.OutOfMemory;
}

export class WeakRef implements Value {
  constructor(
    /**
     * This encoding only supports route bundle scripts, which do not
     * utilize the bottom 32 bits of their keys. This is because the bottom
     * 32 bits are used for the index of the route bundle. While those bits
     * are present in the JS file's key, it is not present in the source
     * map key. This allows this struct to be cleanly packed to 128 bits.
     */
    readonly keyTopBits: u32,
    /** When this ref expires, it must subtract this many from `refs` */
    readonly count: u32,
    /**
     * Seconds since epoch. Every time `weakRefs` is incremented, this is
     * updated to the current time + 1 minute. When the timer expires, all
     * references are removed.
     */
    readonly expire: i64,
  ) {}

  withCount(value: u32): WeakRef {
    "use inline";
    return new WeakRef(this.keyTopBits, value, this.expire);
  }

  key(): Key {
    "use inline";
    return keyInit(wrapU64(u64(this.keyTopBits) << 32n));
  }

  static init(k: Key, count: u32, expire: i64): WeakRef {
    return new WeakRef(int(k >> 32n), count, expire);
  }
}

/** Result of `SourceMapStore.putOrIncrementRefCount`. */
export const enum PutOrIncrementRefCountKind {
  /**
   * If an *Entry is returned, caller must initialize some
   * fields with the source map data.
   */
  Uninitialized,
  /** Already exists, ref count was incremented. */
  Shared,
}
export type PutOrIncrementRefCount =
  | { readonly kind: PutOrIncrementRefCountKind.Uninitialized; readonly value: Pinned<Entry> }
  | { readonly kind: PutOrIncrementRefCountKind.Shared; readonly value: Pinned<Entry> };

/** Action for `SourceMapStore.removeOrUpgradeWeakRef`. */
export const enum RemoveOrUpgradeMode {
  /** Remove the weak ref entirely */
  Remove,
  /** Convert the weak ref into a strong ref */
  Upgrade,
}

export class LocateWeakRefResult implements Value {
  constructor(readonly ref: WeakRef) {}
}

export class GetResult implements Value {
  constructor(
    readonly mappings: Pinned<List>,
    readonly filePaths: Lasting<Bytes[]>,
    readonly entryFiles: Lasting<PackedMapShared[]>,
  ) {}
}

export class SourceMapStore {
  constructor(
    readonly entries: Inline<Pinned<ArrayHashMap<Key, Pinned<Entry>>>>,
    /**
     * When a HTML bundle is loaded, it places a "weak reference" to the
     * script's source map. This reference is held until either:
     * - The script loads and moves the ref into "strongly held" by the HmrSocket
     * - The expiry time passes
     * - Too many different weak references exist
     */
    readonly weakRefs: Inline<Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, 16>>>,
    /** Shared */
    public weakRefSweepTimer: OwnedTimer,
  ) {}

  become(other: SourceMapStore): void {
    this.entries.become(other.entries);
    this.weakRefs.become(other.weakRefs);
    this.weakRefSweepTimer.become(other.weakRefSweepTimer);
  }

  /**
   * Recover `*mut Self` from a pointer to its intrusive
   * `weakRefSweepTimer` `EventLoopTimer` slot.
   */
  static fromTimerPtr(t: Pinned<EventLoopTimer> | null): SourceMapStore | null {
    return (t!.owner as OwnedTimer).owner as SourceMapStore;
  }

  static default(): SourceMapStore {
    return new SourceMapStore(
      ArrayHashMap.new<Key, Pinned<Entry>, AutoContext, typeof AutoContext>(AutoContext),
      LinearFifo2.initWeakRef(),
      OwnedTimer.initPaused(Tag.DevServerSweepSourceMaps),
    );
  }

  /**
   * ArrayHashMap/LinearFifo have no `const fn` ctors; callers use
   * this in lieu of a `const`.
   */
  static empty(): SourceMapStore {
    return SourceMapStore.default();
  }

  putOrIncrementRefCount(scriptId: Key, refCount: u32): PutOrIncrementRefCount {
    const gop = pinned(this.entries.getOrPut(scriptId, u64Hash, idEq, Entry.default2));
    // invalid state
    if (!gop.foundExisting) {
      // Caller fills these.
      gop.valuePtr.become(new Entry(refCount, /* paths */ [], /* files */ new Vec<PackedMapShared>(), /* overlappingMemoryCost */ 0));
      return { kind: PutOrIncrementRefCountKind.Uninitialized, value: gop.valuePtr };
    }
    gop.valuePtr.refCount = (gop.valuePtr.refCount + refCount) >>> 0;
    return { kind: PutOrIncrementRefCountKind.Shared, value: gop.valuePtr };
  }

  unref(key: Key): void {
    this.unrefCount(key, 1);
  }

  unrefCount(key: Key, count: u32): void {
    const index = this.entries.getIndex_2(key, autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey);
    if (index === null) return;
    this.unrefAtIndex(index, count);
  }

  unrefAtIndex(index: usize, count: u32): void {
    const e = this.entries.valuesMut()[index];
    e.refCount = (e.refCount - count) >>> 0;
    if (this.entries.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>()[index].refCount === 0) {
      // `swapRemoveAt` drops the Entry, freeing `files`/`paths`;
      // the `ref_count == 0` invariant is the branch condition itself.
      this.entries.swapRemoveAt(index);
    }
  }

  /** `SourceMapStore.addWeakRef`. */
  addWeakRef(key: Key): void {
    // This function expects that `weak_ref_entry_max` is low.
    const entry = this.entries.getMutKey(key);
    if (entry === null) return;
    entry.refCount = (entry.refCount + 1) >>> 0;
    let newWeakRefCount: u32 = 1;
    let found: boolean = false;
    const end = this.weakRefs.count;
    for (let i = 0; i < end; i++) {
      const r = this.weakRefs.peekItemWeakRef(i);
      if (r.key() === key) {
        newWeakRefCount = (newWeakRefCount + r.count) >>> 0;
        this.weakRefs.orderedRemoveItemWeakRef(i);
        found = true;
        break;
      }
    }
    if (!found) {
      // If full, one must be expired to make room.
      if (this.weakRefs.count >= WEAK_REF_ENTRY_MAX) {
        const first = this.weakRefs.readItemWeakRef()!;
        this.unrefCount(first.key(), first.count);
        this.weakRefSweepTimer.owner = this;
        this.weakRefSweepTimer.value.owner = this.weakRefSweepTimer;
        if (this.weakRefSweepTimer.value.next.sec === first.expire) {
          this.weakRefSweepTimer.owner = this;
          this.weakRefSweepTimer.value.owner = this.weakRefSweepTimer;
          this.weakRefSweepTimer.value.disarm();
        }
      }
    }
    const expire = Timespec.msFromNow(TimespecMockMode.ForceRealTime, WEAK_REF_EXPIRY_SECONDS * 1000n);
    // space has been cleared above
    this.weakRefs.writeItem(WeakRef.init(key, newWeakRefCount, expire.sec));
    this.weakRefSweepTimer.owner = this;
    this.weakRefSweepTimer.value.owner = this.weakRefSweepTimer;
    if (this.weakRefSweepTimer.value.state !== State.ACTIVE) {
      runtimeState();
      this.weakRefSweepTimer.owner = this;
      const timer = node(this.weakRefSweepTimer);
      timer!.next = expire;
      virtualMachineTimerInsert(virtualMachineGet(), timer);
    }
  }

  /**
   * Returns true if the ref count was incremented (meaning there was a
   * source map to transfer).
   */
  removeOrUpgradeWeakRef(key: Key, mode: RemoveOrUpgradeMode): boolean {
    if (this.entries.get_2(key, autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey) === null) return false;
    let found: boolean = false;
    const end = this.weakRefs.count;
    for (let i = 0; i < end; i++) {
      let index: usize = this.weakRefs.head + i;
      if (STATIC_BUFFER_POWERS_OF_TWO_WeakRef16) index = int(u64(index) & u64(this.weakRefs.bufLen() - 1) & 0x7fffffffffffn);
      else index %= this.weakRefs.bufLen();
      const result = staticBufferAsMutSlice(this.weakRefs.buf);
      if (result[index]!.key() === key) {
        result[index] = result[index]!.withCount(Math.max(result[index]!.count - 1, 0));
        const rCount = result[index]!.count;
        if (mode === RemoveOrUpgradeMode.Remove) this.unref(key);
        if (rCount === 0) this.weakRefs.orderedRemoveItemWeakRef(i);
        found = true;
        break;
      }
    }
    if (!found) {
      const entry = this.entries.getMutKey(key)!;
      entry.refCount = (entry.refCount + mode) >>> 0;
    }
    this.entries.get_2(key, autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey);
    return true;
  }

  locateWeakRef(key: Key): LocateWeakRefResult | null {
    const end = this.weakRefs.count;
    for (let i = 0; i < end; i++) {
      const r = this.weakRefs.peekItemWeakRef(i);
      if (r.key() === key) return new LocateWeakRefResult(r);
    }
    return null;
  }

  /**
   * `SourceMapStore.sweepWeakRefs` — pop expired weak-refs, decrement,
   * reschedule. Called from the high-tier `EventLoopTimer` dispatch with
   * the raw `*EventLoopTimer`.
   */
  static sweepWeakRefs(timer: Pinned<EventLoopTimer> | null, nowTs: Timespec): void {
    const store = SourceMapStore.fromTimerPtr(timer)!;
    // Mixed-sign comparison: a negative `expire` must count as expired.
    // Keep `now` as i64 (already clamped ≥0) so the comparison stays
    // sign-correct without u64 wrap.
    const now = maxI64(nowTs.sec, 0n);
    for (let item = store.weakRefs.readItemWeakRef(); item !== null; item = store.weakRefs.readItemWeakRef()) {
      if (item.expire <= now) {
        store.unrefCount(item.key(), item.count);
      } else {
        // space exists since the last item was just removed.
        store.weakRefs.unget([item]);
        runtimeState();
        store.weakRefSweepTimer.owner = store;
        const timer = node(store.weakRefSweepTimer);
        timer!.next = new Timespec(wrapI64(item.expire + 1n), 0n);
        virtualMachineTimerInsert(virtualMachineGet(), timer);
        return;
      }
    }
    store.weakRefSweepTimer.owner = store;
    store.weakRefSweepTimer.value.owner = store.weakRefSweepTimer;
    store.weakRefSweepTimer.value.state = State.CANCELLED;
  }

  /**
   * This is used in exactly one place: remapping errors.
   * In that function, an arena allows reusing memory between different source maps.
   */
  getParsedSourceMap(scriptId: Key): GetResult | null {
    // source map was collected.
    const index = this.entries.getIndex_2(scriptId, autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey);
    if (index === null) return null;
    const entry = this.entries.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>()[index];
    // bun.handleOom(expr) — Rust aborts on OOM by default; just unwrap the inner Result.
    const vlqBytes: Pinned<Buf> = unfailing(() => entry.renderMappings(sourceIdKind(scriptId)), ThrownRuntimeErrorError);
    // PERF: `renderMappings` returns `Vec<u8>` (global alloc); could
    // use an arena.
    const psm = caught(
      (): Pinned<ParsedSourceMap> => parse(vlqBytes.bytes(), null, entry.paths.length, ParseOptions.default()),
      ThrownParseFail,
    );
    if (psm instanceof ThrownParseFail) {
      const fail = psm.error;
      if (IS_MAC) {
        const p = errorMessage(fail.err);
        printTintedTo(Destination.Stderr, c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} Failed to re-parse source map: ${p}\n`);
        flush();
      }
      return null;
    }
    const old = pinned(psm.mappings.moved());
    psm.mappings.become(List.default());
    return new GetResult(old, entry.paths, entry.files.all());
  }
}

class ThrownEncodeSourceMapPathError {
  constructor(readonly error: EncodeSourceMapPathError) {}
}

function viaPercentEncodeError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownPercentEncodeError)) throw e;
    throw new ThrownEncodeSourceMapPathError(encodeSourceMapPathErrorFrom(e.error));
  }
}
