"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf, unreachable } from "../../rust/core.ts";
import { type Aim, ToPlace } from "../../rust/pointers.ts";
import { Vec, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { letters, load32, subarray } from "dough";
import type { ModuleInfoSlotTableBuilder } from "./analyze-transpiled-module.ts";
import {
  type AutoHashContext,
  HashMap,
  MapEntryKind,
  OfAutoHashContext18,
  OfAutoHashContext20,
  OfAutoHashContext21,
  OfAutoHashContext27,
  autoHashContextCtxEql_U32,
  autoHashContextCtxEql_U32AndU32,
  autoHashContextCtxEql_U32AndU8,
  autoHashContextCtxHash_U32,
  autoHashContextCtxHash_U32AndU32,
  autoHashContextCtxHash_U32AndU8,
} from "../collections/zig-hash-map.ts";
import {
  FETCH_PARAMETERS_Javascript,
  FETCH_PARAMETERS_Json,
  FETCH_PARAMETERS_None,
  FETCH_PARAMETERS_Webassembly,
  type ModuleInfo,
  ModulePhase,
  RecordKind,
  STRING_ID_STAR_NAMESPACE,
  type StringID,
  fetchParametersToScriptFetchParametersType,
  recordKindLen,
} from "../js-printer/index.ts";
import { wtfStringHash } from "../model/bundler/bundle-v2/bv2-impl/dispatch.ts";

function equalsResolution(resolution: Resolution, resolution2: Resolution): boolean {
  switch (resolution.kind) {
    case ResolutionKind.Unresolved:
      return resolution2.kind === ResolutionKind.Unresolved;
    case ResolutionKind.Binding:
      return (
        resolution2.kind === ResolutionKind.Binding && resolution.module === resolution2.module && resolution.local === resolution2.local
      );
    case ResolutionKind.Namespace:
      return resolution2.kind === ResolutionKind.Namespace && resolution.module === resolution2.module;
    case ResolutionKind.NotFound:
      return resolution2.kind === ResolutionKind.NotFound;
    case ResolutionKind.Error:
      return resolution2.kind === ResolutionKind.Error;
  }
}

const MAGIC: u32 = 0x474d4c50;
const VERSION: u32 = 2;
const NO_MODULE: u32 = 0xffffffff;

/** Hash column value of an entry whose name is a sentinel (never looked up by name); sorts last. */
const SENTINEL_HASH: u32 = 0xffffffff;

const STAR_NAMESPACE: u32 = STRING_ID_STAR_NAMESPACE;
const HAS_IMPORT_META: u32 = 1 << 0;
const IS_TYPESCRIPT: u32 = 1 << 1;
const HAS_TLA: u32 = 1 << 2;
const HAS_STAR_EXPORTS: u32 = 1 << 3;
const ALL_REQUESTS_IN_GRAPH: u32 = 1 << 4;

/** `PrelinkedModuleGraph.Request.phaseDeferBit`. */
const PHASE_DEFER_BIT: u32 = 1 << 3;

const HEADER_WORDS: usize = 16;
const MODULE_WORDS: usize = 10;
const REQUEST_WORDS: usize = 4;
const IMPORT_WORDS: usize = 6;
const EXPORT_WORDS: usize = 6;

const enum ImportKind {
  Single,
  SingleTypeScript,
  Namespace,
  NamespaceDefer,
}

const enum ExportKind {
  Local,
  Indirect,
  Namespace,
}

/** `PrelinkedModuleGraph.ResolutionKind`. `Ambiguous` is never claimed at build time (left `Unresolved`). */
const enum ResolutionKind {
  Unresolved,
  Binding,
  Namespace,
  NotFound,
  Error,
}
type Resolution =
  | { readonly kind: ResolutionKind.Unresolved }
  | { readonly kind: ResolutionKind.Binding; readonly module: u32; readonly local: u32 }
  | { readonly kind: ResolutionKind.Namespace; readonly module: u32 }
  | { readonly kind: ResolutionKind.NotFound }
  | { readonly kind: ResolutionKind.Error };

function resolutionEncode(self: Resolution): [u32, u32, u32] {
  switch (self.kind) {
    case ResolutionKind.Unresolved:
      return [0, NO_MODULE, 0];
    case ResolutionKind.Binding:
      return [1, self.module, self.local];
    case ResolutionKind.Namespace:
      return [2, self.module, STAR_NAMESPACE];
    case ResolutionKind.NotFound:
      return [3, NO_MODULE, 0];
    case ResolutionKind.Error:
      return [5, NO_MODULE, 0];
  }
}

class Request implements Value {
  constructor(
    readonly specifier: u32,
    readonly module: u32,
    readonly attributes: u32,
    readonly hostDefined: u32,
  ) {}
}

class Import implements Value {
  constructor(
    public local: u32,
    readonly importName: u32,
    readonly request: u16,
    readonly kind: ImportKind,
    public resolution: Resolution,
  ) {}
}

class Export implements Value {
  constructor(
    public name: u32,
    readonly kind: ExportKind,
    /** Local: local name; Indirect: import name (`STAR_NAMESPACE` for `export * as ns` seen through an import). */
    readonly localOrImport: u32,
    readonly request: u16,
    public resolution: Resolution,
  ) {}
}

class Module implements Value {
  constructor(
    readonly key: u32,
    readonly flags: u32,
    readonly requests: Inline<Pinned<Vec<Request>>>,
    readonly imports: Inline<Pinned<Vec<Pinned<Import>>>>,
    readonly exports: Inline<Pinned<Vec<Pinned<Export>>>>,
    /** Request indices, source order. */
    readonly starExports: Inline<Pinned<Vec<u16>>>,
    readonly exportByName: Inline<Pinned<HashMap<u32, u32, AutoHashContext, typeof OfAutoHashContext21>>>,
  ) {}
}

/** One ES module chunk of the executable. */
export class ModuleInput implements Value {
  constructor(
    /** The specifier other chunks' `moduleInfo` requests it by (public path + final path), i.e. its module key at runtime. */
    readonly path: Bytes,
    readonly info: Pinned<ModuleInfo>,
    /** Local string id → id in the shared module-info string table (`ModuleInfoSlotTableBuilder.internAll`). */
    readonly tableIds: Lasting<u32[]>,
  ) {}
}

/** The module count in a serialized graph's header; `null` if `bytes` is not a graph of this `VERSION`. */
export function moduleCount(bytes: Bytes): u32 | null {
  const f = (i: usize): u32 | null => {
    const from = i * 4;
    const to = i * 4 + 4;
    if (!(from <= to && to <= bytes.length)) return null;
    if (to - from !== 4) return null;
    return load32(bytes, from);
  };
  const f2 = f(0);
  if (f2 === null) return null;
  let x3 = f2 === MAGIC;
  if (x3) {
    const f2 = (i: usize): u32 | null => {
      const from = i * 4;
      const to = i * 4 + 4;
      if (!(from <= to && to <= bytes.length)) return null;
      if (to - from !== 4) return null;
      return load32(bytes, from);
    };
    const f22 = f2(1);
    if (f22 === null) return null;
    x3 = f22 === VERSION;
  }
  const f22 = (i: usize): u32 | null => {
    const from = i * 4;
    const to = i * 4 + 4;
    if (!(from <= to && to <= bytes.length)) return null;
    if (to - from !== 4) return null;
    return load32(bytes, from);
  };
  const f222 = f22(3);
  if (f222 === null) return null;
  return x3 ? f222 : null;
}

/**
 * Serializes the graph for `modules` (graph module `i` is `modules[i]`). `string_table` gives a string's runtime slot
 * (`EncoderStringTable::slotFor`); name hashes are `WTF::StringImpl.hash()`. Must run before `strings` is serialized
 * (module keys are interned into it). `null` if the graph does not fit the format; the caller then keeps per-module
 * `moduleInfo` bodies.
 */
export function build(modules: Lasting<ModuleInput[]>, strings: Pinned<ModuleInfoSlotTableBuilder>): Pinned<Buf> | null {
  const slotFor = (s: Bytes): u32 => 0;
  const pathToModule = pinned(HashMap.default2<Pinned<Buf>, u32, AutoHashContext, typeof OfAutoHashContext27>(OfAutoHashContext27));
  for (let index = 0; index < modules.length; index++) {
    const module = modules[index];
    pathToModule.insertBuf(Buf.of(module.path), index >>> 0);
  }
  // hash(shared sid), computed from whichever module's local copy of the string we meet first.
  const hashes = pinned(new Vec<u32 | null>());
  // ResolveExport's export-star rule needs to recognise the name "default" by sid.
  const defaultSid = strings.intern(letters("default"), slotFor);
  noteHash(hashes, defaultSid, letters("default"));
  const graph = pinned(roomy<Pinned<Module>>(modules.length));
  for (const input of modules) {
    const key = strings.intern(input.path, slotFor);
    noteHash(hashes, key, input.path);
    const module = parseModule(input, key, pathToModule, hashes);
    if (module === null) return null;
    graph.push(module);
  }
  // Resolve every import and re-export against the other modules' export tables.
  const resolver = pinned(
    new Resolver(
      graph.all(),
      defaultSid,
      /* memo */ HashMap.default2(OfAutoHashContext18),
      /* inProgress */ HashMap.default2(OfAutoHashContext18),
    ),
  );
  const resolutions = pinned(roomy<[Pinned<Vec<Resolution>>, Pinned<Vec<Resolution>>]>(graph.length));
  const all = graph.all();
  for (let index = 0; index < all.length; index++) {
    const module = all[index];
    const imports = module.imports.all();
    const imports2 = pinned(new Vec<Resolution>());
    imports2.reserve(imports.length);
    for (const import2 of imports) {
      const target = module.requests.room[import2.request].module;
      let resolution: Resolution;
      if (target === NO_MODULE) {
        resolution = { kind: ResolutionKind.Unresolved };
      } else {
        const kind = import2.kind;
        if (kind === ImportKind.Namespace || kind === ImportKind.NamespaceDefer) {
          resolution = { kind: ResolutionKind.Namespace, module: target };
        } else {
          resolution = resolver.resolve(target, import2.importName);
        }
      }
      imports2.push(resolution);
    }
    const exports = module.exports.all();
    const exports2 = pinned(new Vec<Resolution>());
    exports2.reserve(exports.length);
    for (const export2 of exports) {
      const kind = export2.kind;
      let resolution: Resolution;
      if (kind === ExportKind.Local) {
        resolution = { kind: ResolutionKind.Binding, module: index >>> 0, local: export2.localOrImport };
      } else {
        const target = module.requests.room[export2.request].module;
        if (target === NO_MODULE) {
          resolution = { kind: ResolutionKind.Unresolved };
        } else if (export2.kind === ExportKind.Namespace || export2.localOrImport === STAR_NAMESPACE) {
          resolution = { kind: ResolutionKind.Namespace, module: target };
        } else {
          resolution = resolver.resolve(target, export2.localOrImport);
        }
      }
      exports2.push(resolution);
    }
    resolutions.push([imports2, exports2]);
  }
  const graphModules = graph.all();
  const resolutions2 = resolutions.all();
  const count = Math.min(graphModules.length, resolutions2.length);
  for (let i = 0; i < count; i++) {
    const resolution = resolutions2[i];
    const module = graphModules[i];
    const [imports, exports] = resolution;
    const moduleImports = module.imports.all();
    const resolutions = imports.all();
    const count2 = Math.min(moduleImports.length, resolutions.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const import_ = moduleImports[i2];
      const resolution = resolutions[i2];
      import_.resolution = resolution;
    }
    const moduleExports = module.exports.all();
    const exportsResolutions = exports.all();
    const count3 = Math.min(moduleExports.length, exportsResolutions.length);
    for (let i2 = 0; i2 < count3; i2++) {
      const export_ = moduleExports[i2];
      const resolution = exportsResolutions[i2];
      export_.resolution = resolution;
    }
  }
  // By-name lookups at runtime binary-search these by the name's hash (stored in the entry).
  for (const module of graph.all()) {
    sortPart(module.imports.room, 0, module.imports.length, (x, y) => {
      return orderOf(nameHash(hashes.all(), x.local), nameHash(hashes.all(), y.local)) || orderOf(x.local, y.local);
    });
    sortPart(module.exports.room, 0, module.exports.length, (x, y) => {
      return orderOf(nameHash(hashes.all(), x.name), nameHash(hashes.all(), y.name)) || orderOf(x.name, y.name);
    });
  }
  return serialize(graph.all(), strings.count(), hashes.all());
}

function nameHash(hashes: Lasting<(u32 | null)[]>, sid: u32): u32 {
  "use inline";
  if (sid >= STAR_NAMESPACE) return SENTINEL_HASH;
  return hashes[sid]!;
}

function noteHash(hashes: Pinned<Vec<u32 | null>>, sid: u32, bytes: Bytes): void {
  if (sid >= STAR_NAMESPACE) return;
  if (hashes.length <= sid) hashes.resize(sid + 1, null);
  if (hashes.room[sid] === null) hashes.room[sid] = wtfStringHash(bytes);
}

function parseModule(
  input: ModuleInput,
  key: u32,
  pathToModule: Pinned<HashMap<Pinned<Buf>, u32, AutoHashContext, typeof OfAutoHashContext27>>,
  hashes: Pinned<Vec<u32 | null>>,
): Pinned<Module> | null {
  const info = pinned(input.info.asDeserialized());
  const [stringsBuf, stringsLens] = input.info.strings();
  const stringOffsets = pinned(roomy<usize>(stringsLens.length));
  let offset: usize = 0;
  for (const len of stringsLens) {
    stringOffsets.push(offset);
    offset += len;
  }
  const shared = (id: StringID): u32 => {
    // Local string id → shared sid; the two sentinels are the same values on both sides.
    if (id >= STAR_NAMESPACE) return id;
    const sid = input.tableIds[id];
    const at = stringOffsets.room[id];
    noteHash(hashes, sid, stringsBuf.subarray(at, at + stringsLens[id]));
    return sid;
  };
  let flags: u32 = 0;
  if (info.flags.containsImportMeta) flags = (flags | HAS_IMPORT_META) >>> 0;
  if (info.flags.isTypescript) flags = (flags | IS_TYPESCRIPT) >>> 0;
  if (info.flags.hasTla) flags = (flags | HAS_TLA) >>> 0;
  // `PrelinkedModuleGraph.tryCreate` refuses a module with more than `u16::MAX` requests.
  if (info.requestedModulesKeys.length > 0xffff) return null;
  const requestCount = info.requestedModulesKeys.length;
  // Requested modules, in the record's order. An entry references its request by (specifier, type), as
  // hostResolveImportedModule would look it up.
  const requests = pinned(roomy<Request>(info.requestedModulesKeys.length));
  const requestIndex = pinned(HashMap.default2<[u32, u8], u16, AutoHashContext, typeof OfAutoHashContext20>(OfAutoHashContext20));
  let allInGraph: boolean = true;
  const all = info.requestedModulesKeys;
  const requestedModulesValues = info.requestedModulesValues;
  const count = Math.min(all.length, requestedModulesValues.length);
  const requestedModulesPhases = info.requestedModulesPhases;
  const count2 = Math.min(count, requestedModulesPhases.length);
  const count3 = Math.min(count2, requestCount);
  for (let i = 0; i < count3; i++) {
    const specifier = all[i];
    const fetchParameters = requestedModulesValues[i];
    const phase = requestedModulesPhases[i];
    const isJavascript = fetchParameters === FETCH_PARAMETERS_None || fetchParameters === FETCH_PARAMETERS_Javascript;
    // Only a plain JavaScript request loads the target chunk's ES module record; `with { type: ... }` of the same
    // path is some other (synthetic / host-defined) module the runtime resolves itself.
    let module: u32;
    if (isJavascript) {
      const at = stringOffsets.room[specifier];
      module = pathToModule.getBuf(stringsBuf.subarray(at, at + stringsLens[specifier])) ?? NO_MODULE;
    } else {
      module = NO_MODULE;
    }
    allInGraph &&= module !== NO_MODULE;
    let fetchKind: u32;
    let hostDefined: u32;
    if (fetchParameters === FETCH_PARAMETERS_None) {
      fetchKind = 0;
      hostDefined = 0;
    } else if (fetchParameters === FETCH_PARAMETERS_Javascript) {
      fetchKind = 1;
      hostDefined = 0;
    } else if (fetchParameters === FETCH_PARAMETERS_Webassembly) {
      fetchKind = 2;
      hostDefined = 0;
    } else if (fetchParameters === FETCH_PARAMETERS_Json) {
      fetchKind = 3;
      hostDefined = 0;
    } else {
      fetchKind = 4;
      hostDefined = shared(fetchParameters);
    }
    const entry = requestIndex.entry(
      [specifier, fetchParametersToScriptFetchParametersType(fetchParameters)],
      autoHashContextCtxEql_U32AndU8,
    );
    let x: Aim<u16>;
    if (entry.kind === MapEntryKind.Occupied) {
      const o = entry.value;
      const at = o.idx;
      const slot = o.map.slots.room[at];
      if (slot === null) unreachable();
      x = new ToPlace<u16>(
        () => slot[1],
        x2 => {
          o.map.slots.room[at] = [slot[0], x2];
        },
      );
    } else {
      const v = entry.value;
      const idx = v.map.getOrPutSlot(v.key)[0];
      v.map.slots.room[idx] = [v.key, i];
      const slot = v.map.slots.room[idx];
      if (slot === null) unreachable();
      x = new ToPlace<u16>(
        () => slot[1],
        x2 => {
          v.map.slots.room[idx] = [slot[0], x2];
        },
      );
    }
    requests.push(
      new Request(
        shared(specifier),
        module,
        /* attributes */ (fetchKind | (phase === ModulePhase.Defer ? PHASE_DEFER_BIT : 0)) >>> 0,
        hostDefined,
      ),
    );
  }
  if (allInGraph) flags = (flags | ALL_REQUESTS_IN_GRAPH) >>> 0;
  const imports = pinned(new Vec<Pinned<Import>>());
  const exports = pinned(new Vec<Pinned<Export>>());
  const starExports = pinned(new Vec<u16>());
  let at: usize = 0;
  for (const kind of info.recordKinds) {
    const data = subarray(info.buffer, at, at + recordKindLen(kind));
    at += recordKindLen(kind);
    switch (kind) {
      case RecordKind.ImportInfoSingle:
      case RecordKind.ImportInfoSingleTypeScript: {
        const request = requestIndex.get(
          [data[0], fetchParametersToScriptFetchParametersType(data[3])],
          autoHashContextCtxHash_U32AndU8,
          autoHashContextCtxEql_U32AndU8,
        )!;
        imports.push(
          new Import(
            /* local */ shared(data[2]),
            /* importName */ shared(data[1]),
            request,
            (kind as RecordKind) === RecordKind.ImportInfoSingle ? ImportKind.Single : ImportKind.SingleTypeScript,
            { kind: ResolutionKind.Unresolved },
          ),
        );
        break;
      }
      case RecordKind.ImportInfoNamespace:
      case RecordKind.ImportInfoNamespaceDefer: {
        const request = requestIndex.get(
          [data[0], fetchParametersToScriptFetchParametersType(data[3])],
          autoHashContextCtxHash_U32AndU8,
          autoHashContextCtxEql_U32AndU8,
        )!;
        imports.push(
          new Import(
            /* local */ shared(data[2]),
            /* importName */ STAR_NAMESPACE,
            request,
            (kind as RecordKind) === RecordKind.ImportInfoNamespace ? ImportKind.Namespace : ImportKind.NamespaceDefer,
            { kind: ResolutionKind.Unresolved },
          ),
        );
        break;
      }
      case RecordKind.ExportInfoIndirect: {
        const request = requestIndex.get(
          [data[2], fetchParametersToScriptFetchParametersType(data[3])],
          autoHashContextCtxHash_U32AndU8,
          autoHashContextCtxEql_U32AndU8,
        )!;
        exports.push(
          new Export(/* name */ shared(data[0]), ExportKind.Indirect, /* localOrImport */ shared(data[1]), request, {
            kind: ResolutionKind.Unresolved,
          }),
        );
        break;
      }
      case RecordKind.ExportInfoLocal:
        exports.push(
          new Export(/* name */ shared(data[0]), ExportKind.Local, /* localOrImport */ shared(data[1]), /* request */ 0, {
            kind: ResolutionKind.Unresolved,
          }),
        );
        break;
      case RecordKind.ExportInfoNamespace: {
        const request = requestIndex.get(
          [data[1], fetchParametersToScriptFetchParametersType(data[2])],
          autoHashContextCtxHash_U32AndU8,
          autoHashContextCtxEql_U32AndU8,
        )!;
        exports.push(
          new Export(/* name */ shared(data[0]), ExportKind.Namespace, /* localOrImport */ STAR_NAMESPACE, request, {
            kind: ResolutionKind.Unresolved,
          }),
        );
        break;
      }
      default:
        starExports.push(
          requestIndex.get(
            [data[0], fetchParametersToScriptFetchParametersType(data[1])],
            autoHashContextCtxHash_U32AndU8,
            autoHashContextCtxEql_U32AndU8,
          )!,
        );
        break;
    }
  }
  if (starExports.length !== 0) flags = (flags | HAS_STAR_EXPORTS) >>> 0;
  // First declaration wins, as in AbstractModuleRecord::addExportEntry.
  const exportByName = pinned(HashMap.default2<u32, u32, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
  const exports2 = exports.all();
  for (let index = 0; index < exports2.length; index++) {
    const export_ = exports2[index];
    const entry = exportByName.entry(export_.name, autoHashContextCtxEql_U32);
    let x: Aim<u32>;
    if (entry.kind === MapEntryKind.Occupied) {
      const o = entry.value;
      const at = o.idx;
      const slot = o.map.slots.room[at];
      if (slot === null) unreachable();
      x = new ToPlace<u32>(
        () => slot[1],
        x2 => {
          o.map.slots.room[at] = [slot[0], x2];
        },
      );
    } else {
      const v = entry.value;
      const value = index >>> 0;
      const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U32)[0];
      v.map.slots.room[idx] = [v.key, value];
      const slot = v.map.slots.room[idx];
      if (slot === null) unreachable();
      x = new ToPlace<u32>(
        () => slot[1],
        x2 => {
          v.map.slots.room[idx] = [slot[0], x2];
        },
      );
    }
  }
  return new Module(key, flags, requests.moved(), imports.moved(), exports.moved(), starExports.moved(), exportByName.moved());
}

/**
 * ResolveExport over the not-yet-resolved graph. Anything the specification would decide by looking outside the
 * graph or by comparing star-export candidates it cannot see is left `Unresolved` for the runtime; so is a query
 * that runs into itself (a re-export cycle), without poisoning the memo for queries that merely passed through it.
 */
class Resolver implements Value {
  constructor(
    readonly graph: Lasting<Pinned<Module>[]>,
    readonly defaultSid: u32,
    readonly memo: Inline<Pinned<HashMap<[u32, u32], Resolution, AutoHashContext, typeof OfAutoHashContext18>>>,
    readonly inProgress: Inline<Pinned<HashMap<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>>>,
  ) {}

  resolve(this: Pinned<Resolver>, module: u32, name: u32): Resolution {
    return this.resolveStep(module, name)[0];
  }

  resolveStep(this: Pinned<Resolver>, module: u32, name: u32): [Resolution, boolean] {
    const known = this.memo.get([module, name], autoHashContextCtxHash_U32AndU32, autoHashContextCtxEql_U32AndU32);
    if (known !== null) return [known, false];
    if (this.inProgress.containsKey([module, name], autoHashContextCtxHash_U32AndU32)) return [{ kind: ResolutionKind.Unresolved }, true];
    this.inProgress.insertTrue([module, name], true, autoHashContextCtxEql_U32AndU32);
    const [result, tainted] = this.resolveUncached(module, name);
    this.inProgress.remove_2([module, name]);
    if (!tainted) this.memo.insert([module, name], result);
    return [result, tainted];
  }

  resolveUncached(this: Pinned<Resolver>, module: u32, name: u32): [Resolution, boolean] {
    const graph = this.graph;
    const m = graph[module];
    const index = m.exportByName.get(name, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
    if (index !== null) {
      const export_ = m.exports.room[index];
      if (export_.kind === ExportKind.Local) return [{ kind: ResolutionKind.Binding, module, local: export_.localOrImport }, false];
      const target = m.requests.room[export_.request].module;
      if (target === NO_MODULE) return [{ kind: ResolutionKind.Unresolved }, false];
      if ((export_.kind as ExportKind) === ExportKind.Namespace || export_.localOrImport === STAR_NAMESPACE) {
        return [{ kind: ResolutionKind.Namespace, module: target }, false];
      }
      const other = this.resolveStep(target, export_.localOrImport);
      if (other[0].kind === ResolutionKind.NotFound) {
        const tainted = other[1];
        if (m.starExports.length !== 0) {
          // JSC (resolveExportImpl's IndirectFallback) falls back to this module's star exports here.
          return [{ kind: ResolutionKind.Unresolved }, tainted];
        }
      }
      return other;
    }
    if (name === this.defaultSid) {
      // A default export cannot be provided by `export *`.
      return [{ kind: ResolutionKind.Error }, false];
    }
    let found: Resolution | null = null;
    let tainted: boolean = false;
    for (const request of m.starExports.all()) {
      const target = m.requests.room[request].module;
      if (target === NO_MODULE) return [{ kind: ResolutionKind.Unresolved }, tainted];
      const [resolution, stepTainted] = this.resolveStep(target, name);
      tainted ||= stepTainted;
      switch (resolution.kind) {
        case ResolutionKind.NotFound:
          break;
        case ResolutionKind.Binding:
        case ResolutionKind.Namespace: {
          const existing = found;
          if (existing === null) found = resolution as Resolution | null;
          else if (!(existing !== null && equalsResolution(existing, resolution))) return [{ kind: ResolutionKind.Unresolved }, tainted];
          break;
        }
        case ResolutionKind.Unresolved:
        case ResolutionKind.Error:
          return [{ kind: ResolutionKind.Unresolved }, tainted];
      }
    }
    return [found ?? { kind: ResolutionKind.NotFound }, tainted];
  }
}

function serialize(graph: Lasting<Pinned<Module>[]>, stringCount: u32, hashes: Lasting<(u32 | null)[]>): Buf {
  let sum: usize = 0;
  for (const item of graph) sum += item.requests.length;
  let sum2: usize = 0;
  for (const item of graph) sum2 += item.imports.length;
  let sum3: usize = 0;
  for (const item of graph) sum3 += item.exports.length;
  let sum4: usize = 0;
  for (const item of graph) sum4 += item.starExports.length;
  const modulesOffset = HEADER_WORDS * 4;
  const requestsOffset = modulesOffset + graph.length * MODULE_WORDS * 4;
  const importsOffset = requestsOffset + sum * REQUEST_WORDS * 4;
  const exportsOffset = importsOffset + sum2 * IMPORT_WORDS * 4;
  const starsOffset = exportsOffset + sum3 * EXPORT_WORDS * 4;
  const total = starsOffset + sum4 * 4;
  const out = pinned(new Buf(total));
  // kind | resolution << 8 | request << 16 (`PrelinkedModuleGraph.KindBits`).
  const all: Lasting<u32[]> = [
    MAGIC,
    VERSION,
    stringCount,
    graph.length,
    sum,
    sum2,
    sum3,
    sum4,
    modulesOffset,
    requestsOffset,
    importsOffset,
    exportsOffset,
    starsOffset,
    0,
    0,
    0,
  ];
  for (const v of all) out.add32(v);
  let firstRequest: usize = 0;
  let firstImport: usize = 0;
  let firstExport: usize = 0;
  let firstStar: usize = 0;
  for (const m of graph) {
    const all: Lasting<u32[]> = [
      m.key,
      m.flags,
      firstRequest,
      m.requests.length,
      firstImport,
      m.imports.length,
      firstExport,
      m.exports.length,
      firstStar,
      m.starExports.length,
    ];
    for (const v of all) out.add32(v);
    firstRequest += m.requests.length;
    firstImport += m.imports.length;
    firstExport += m.exports.length;
    firstStar += m.starExports.length;
  }
  for (const m of graph) {
    for (const r of m.requests.all()) {
      const all: Lasting<u32[]> = [r.specifier, r.module, r.attributes, r.hostDefined];
      for (const v of all) out.add32(v);
    }
  }
  for (const m of graph) {
    for (const import2 of m.imports.all()) {
      const [resolution, module, local]: [u32, u32, u32] = resolutionEncode(import2.resolution);
      const all: Lasting<u32[]> = [
        import2.local,
        import2.importName,
        (import2.kind | (resolution << 8) | (import2.request << 16)) >>> 0,
        nameHash(hashes, import2.local),
        module,
        local,
      ];
      for (const v of all) out.add32(v);
    }
  }
  for (const m of graph) {
    for (const e of m.exports.all()) {
      const [resolution, module, local]: [u32, u32, u32] = resolutionEncode(e.resolution);
      const all: Lasting<u32[]> = [
        e.name,
        e.localOrImport,
        (e.kind | (resolution << 8) | (e.request << 16)) >>> 0,
        nameHash(hashes, e.name),
        module,
        local,
      ];
      for (const v of all) out.add32(v);
    }
  }
  for (const m of graph) {
    for (const s of m.starExports.all()) out.add32(s);
  }
  return out.moved();
}
