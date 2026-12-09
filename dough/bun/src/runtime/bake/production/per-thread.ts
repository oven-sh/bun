"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { CoreString } from "../../../bun-core/string/index.ts";
import { genericIndexGet } from "../../../bun-core/util.ts";
import { EntryPointMap, type InputFile } from "../../../bundler/bundle-v2.ts";
import { type OutputFile, type OutputFileValue, ValueKind } from "../../../bundler/output-file.ts";
import { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet, copyAutoBitSet } from "../../../collections/bit-set.ts";
import { stringToJs } from "../../../jsc/bun-string-jsc.ts";
import { jsValueCreateEmptyArray, jsValuePutIndex } from "../../../jsc/jsvalue.ts";
import { Strong } from "../../../jsc/strong.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { createExternalGloballyAllocatedLatin1 } from "../../../model/core/string.ts";
import { JSValue } from "../../../model/jsc/js-value.ts";
import { BakeGlobalObject__attachPerThreadData } from "../../../model/runtime/bake/production/per-thread.ts";
import { loadModule } from "./ffi.ts";
import { viaJsError } from "./index.ts";

/**
 * Data used on each rendering thread. Contains all information in the bundle needed to render.
 * This is referred to as `pt` in variable/field naming, and Bake::ProductionPerThread in C++
 *
 * Owns the backing storage so the value can outlive `buildWithVm` in the
 * caller's frame without dangling references.
 */
export class PerThreadPerThread implements Value {
  constructor(
    /** Owns `inputFiles` (keys) and `outputIndexes` (values). */
    readonly entryPoints: Inline<Pinned<EntryPointMap>>,
    readonly bundledOutputs: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    /** Indexed by entry point index (OpaqueFileId) */
    readonly moduleKeys: Inline<Pinned<Vec<CoreString>>>,
    /**
     * Unordered
     * Each source owns its chunk's bytes, moved out of `bundledOutputs`: JavaScriptCore keeps it longer than `PerThread` lives.
     */
    readonly moduleMap: Inline<Pinned<StringArrayHashMap<CoreString>>>,
    public vm: VirtualMachine,
    /** Indexed by entry point index (OpaqueFileId) */
    public loadedFiles: AutoBitSet,
    /** JSArray of JSString, indexed by entry point index (OpaqueFileId) */
    public allServerFiles: Pinned<Strong> | null,
  ) {}

  become(this: Pinned<PerThreadPerThread>, other: PerThreadPerThread): void {
    this.entryPoints.become(other.entryPoints);
    this.bundledOutputs.become(other.bundledOutputs);
    this.moduleKeys.become(other.moduleKeys);
    this.moduleMap.become(other.moduleMap);
    this.vm = other.vm;
    this.loadedFiles = copyAutoBitSet(other.loadedFiles);
    this.allServerFiles = other.allServerFiles;
  }

  /** Empty placeholder used in `buildCommand` before `buildWithVm` fills it. */
  static placeholder(vm: VirtualMachine): Pinned<PerThreadPerThread> {
    return new PerThreadPerThread(
      /* entryPoints */ EntryPointMap.default(),
      /* bundledOutputs */ new Vec<Pinned<OutputFile>>(),
      /* moduleKeys */ new Vec<CoreString>(),
      /* moduleMap */ StringArrayHashMap.default2(),
      vm,
      /* loadedFiles */ autoBitSetInitEmpty(0),
      /* allServerFiles */ null,
    );
  }

  /** After initializing, call `attach` */
  static init(
    vm: VirtualMachine,
    entryPoints: Pinned<EntryPointMap>,
    bundledOutputs: Pinned<Vec<Pinned<OutputFile>>>,
    moduleKeys: Pinned<Vec<CoreString>>,
    moduleIndexes: Pinned<StringArrayHashMap<u32>>,
    sourceMaps: Pinned<StringArrayHashMap<u32>>,
  ): Pinned<PerThreadPerThread> {
    const n = entryPoints.files.count();
    const loadedFiles = autoBitSetInitEmpty(n);
    // errdefer loaded_files.deinit() — handled by Drop on error path
    const allServerFiles: Pinned<Strong> | null = Strong.create(viaJsError(() => jsValueCreateEmptyArray(n)));
    const moduleMap = pinned(StringArrayHashMap.withCapacity<CoreString>(moduleIndexes.inner.count()));
    const all = moduleIndexes.inner.getKeys();
    const values = moduleIndexes.inner.getValues<u32, Vec<u32>, u32>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const index = values[i];
      const at = genericIndexGet<u32>(index);
      const old = bundledOutputs.room[at].value;
      bundledOutputs.room[at].value = { kind: ValueKind.Noop } as OutputFileValue;
      const source: CoreString =
        old.kind === ValueKind.Buffer ? createExternalGloballyAllocatedLatin1(Buf.of(old.bytes)) : CoreString.EMPTY();
      moduleMap.putAssumeCapacityString(key, source);
    }
    return new PerThreadPerThread(
      entryPoints.moved(),
      bundledOutputs.moved(),
      moduleKeys.moved(),
      moduleMap.moved(),
      vm,
      copyAutoBitSet(loadedFiles),
      allServerFiles,
    );
  }

  attach(this: Pinned<PerThreadPerThread>): void {
    "use inline";
    // `this.global()` derefs the JSC_BORROW `vm` back-pointer (live for the
    // VM lifetime); C++ stores `pt` opaquely and hands it back via
    // `BakeProdResolve`, so passing `from_mut(self)` is just identity —
    // detached in Drop.
    BakeGlobalObject__attachPerThreadData(this);
  }

  outputIndex(this: Pinned<PerThreadPerThread>, id: u32): u32 {
    "use inline";
    return this.entryPoints.files.getValues<u32, Vec<u32>, u32>()[genericIndexGet<u32>(id)];
  }

  inputFile(this: Pinned<PerThreadPerThread>, id: u32): InputFile {
    return this.entryPoints.files.getKeys()[genericIndexGet<u32>(id)];
  }

  outputFile(this: Pinned<PerThreadPerThread>, id: u32): Pinned<OutputFile> {
    return this.bundledOutputs.room[genericIndexGet<u32>(this.outputIndex(id))];
  }

  loadBundledModule(this: Pinned<PerThreadPerThread>, id: u32): JSValue {
    const key = viaJsError(() => stringToJs(this.moduleKeys.room[genericIndexGet<u32>(id)]));
    return loadModule(this.vm, key);
  }

  /**
   * The JSString entries in `allServerFiles` is generated lazily. When
   * multiple rendering threads are used, unreferenced files will contain
   * holes in the array used. Returns a JSValue of the "FileIndex" type
   */
  preloadBundledModule(this: Pinned<PerThreadPerThread>, id: u32): JSValue {
    if (!autoBitSetIsSet(this.loadedFiles, genericIndexGet<u32>(id))) {
      this.loadedFiles = autoBitSetSet(this.loadedFiles, genericIndexGet<u32>(id));
      jsValuePutIndex(this.allServerFiles!.get(), genericIndexGet<u32>(id), stringToJs(this.moduleKeys.room[genericIndexGet<u32>(id)]));
    }
    return JSValue.jsNumberFromInt32(genericIndexGet<u32>(id));
  }
}

/** Packed: type (u8) | no_client (bool, 1 bit) | unused (u23) */
type TypeAndFlags = i32;

export function newTypeAndFlags(ty: u8, noClient: boolean): TypeAndFlags {
  "use inline";
  // type: bits 0..8, no_client: bit 8, unused: bits 9..32
  return ty | (bitOf(noClient) << 8);
}
