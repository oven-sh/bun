"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { int } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { ModuleExportKind } from "../builtins/resolve.ts";
import { findModuleExport } from "../builtins/resolve/imports.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { SourceKindTag, type Sources } from "../load/sources.ts";
import { SyntheticExport, type SyntheticExportId } from "./bindings.ts";
import type { CommonJsTexts, SpreadOfRequired } from "./commonjs-exports.ts";
import { collectSeenNamespaces } from "./commonjs-exports/facades.ts";
import { type ExportTables, type Resolution, ResolutionKind } from "./exports.ts";
import { type FileImports, NamedMemberKind, type PendingBinding, PendingBindingKind } from "./imports.ts";
import { type BindInput, compareModules } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, type OfModuleRef, equalsModuleRef } from "./plan.ts";
import { orderUtf16 } from "../../bun-core/string/immutable.ts";
import { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { OfModuleRefAndU32 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type SemaAtom } from "../../sema/atom.ts";
import { sharedSortUnstableBy } from "../../sema/util.ts";

export class SyntheticExports implements Value {
  constructor(
    readonly list: Pinned<Vec<SyntheticExport>>,
    readonly ids: Pinned<HashMap<[ModuleRef, SemaAtom], SyntheticExportId, typeof OfModuleRefAndU32>>,
  ) {}

  idOf(module: ModuleRef, name: SemaAtom): SyntheticExportId {
    const id = this.ids.get([module, name]);
    return id!;
  }
}

export class ReplacedNames implements Value {
  constructor(
    readonly names: Lasting<[ModuleRef, SemaAtom][]>,
    readonly modules: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
    readonly isEveryModule: boolean,
  ) {}
}

export function numberSyntheticExports(
  input: Pinned<BindInput>,
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  imports: Lasting<Pinned<FileImports>[]>,
  commonjs: Pinned<CommonJsTexts>,
  replaced: ReplacedNames,
): SyntheticExports {
  const found = collectSyntheticExportKeys(modules, tables, imports, commonjs);
  for (const key of replaced.names) found.add(key, false);
  found.addNamesBehind(modules, tables, commonjs);
  const { keys, required } = found;
  const names = replaced.names;
  const set = pinned(HashSet.default2<[ModuleRef, SemaAtom], typeof OfModuleRefAndU32>(OfModuleRefAndU32));
  for (const value of names) set.insert(value);
  const atoms = input.files.atoms;
  sharedSortUnstableBy<[ModuleRef, SemaAtom]>(keys.all(), (a, b) => {
    const compareNames = (): int => orderUtf16(atoms.bytes(a[1]), atoms.bytes(b[1]));
    const order = compareModules(a[0], b[0], atoms);
    return order !== 0 ? order : compareNames();
  });
  const knownMembers = KnownMembers.new(input);
  const createExport = ([module, name]: [ModuleRef, SemaAtom]): SyntheticExport => {
    const canBeAbsent = !required.has([module, name]);
    canBeAbsent || knownMembers.has(modules, module, name);
    let holds: boolean =
      set.has([module, name]) ||
      (replaced.isEveryModule && !equalsModuleRef(module, { kind: ModuleRefKind.Runtime, value: RuntimeModule.BunTest }));
    if (!holds) {
      holds = replaced.modules.has(module);
    }
    return new SyntheticExport(module, name);
  };
  const moduleRefs = keys.all();
  const list = pinned(new Vec<SyntheticExport>());
  list.reserve(moduleRefs.length);
  for (const moduleRef of moduleRefs) list.push(createExport(moduleRef));
  const keysModuleRefs = keys.all();
  const count = keysModuleRefs.length;
  const map = pinned(HashMap.default2<[ModuleRef, SemaAtom], SyntheticExportId, typeof OfModuleRefAndU32>(OfModuleRefAndU32));
  for (let i = 0; i < count; i++) {
    const k = keysModuleRefs[i];
    map.insert(k, i);
  }
  return new SyntheticExports(list, map);
}

class SyntheticExportKeys implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<[ModuleRef, SemaAtom]>>>,
    readonly keySet: Inline<Pinned<HashSet<[ModuleRef, SemaAtom], typeof OfModuleRefAndU32>>>,
    readonly required: Inline<Pinned<HashSet<[ModuleRef, SemaAtom], typeof OfModuleRefAndU32>>>,
  ) {}

  static default(): Pinned<SyntheticExportKeys> {
    "use inline";
    return new SyntheticExportKeys(new Vec<[ModuleRef, u32]>(), HashSet.default2(OfModuleRefAndU32), HashSet.default2(OfModuleRefAndU32));
  }

  add(this: Pinned<SyntheticExportKeys>, key: [ModuleRef, SemaAtom], isRequired: boolean): void {
    "use inline";
    if (this.keySet.insert(key)) this.keys.push(key);
    if (isRequired) this.required.insert(key);
  }

  addResolution(this: Pinned<SyntheticExportKeys>, resolution: Resolution): void {
    if (resolution.kind === ResolutionKind.Synthetic) this.add([resolution.module, resolution.name], false);
  }

  /** The names that the names listed are copies of, and those that literals spread under them. */
  addNamesBehind(
    this: Pinned<SyntheticExportKeys>,
    modules: Pinned<ModuleSet>,
    tables: Pinned<ExportTables>,
    commonjs: Pinned<CommonJsTexts>,
  ): void {
    let position: usize = 0;
    for (;;) {
      if (position >= this.keys.length) break;
      const module = this.keys.room[position][0];
      const name = this.keys.room[position][1];
      position++;
      if (tables.commonjs.isCopied(module, name)) this.addResolution(tables.resolveRequired(modules, module, name).resolution);
      const x = commonjs.index.find(module);
      const text = x !== null ? commonjs.modules.room[x] : null;
      const spreads = text !== null && text.hasNames ? text.spreads.all() : null;
      const all: Lasting<Pinned<SpreadOfRequired>[]> = spreads !== null ? spreads : [];
      for (const source of all) {
        if (!source.names.all().includes(name)) continue;
        const source2 = source.module;
        this.addResolution(tables.resolveRequired(modules, source2, name).resolution);
      }
    }
  }
}

function collectSyntheticExportKeys(
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  imports: Lasting<Pinned<FileImports>[]>,
  commonjs: Pinned<CommonJsTexts>,
): Pinned<SyntheticExportKeys> {
  const keys = SyntheticExportKeys.default();
  for (const fileImports of imports) {
    const all = fileImports.bindings.all();
    const pendingBindings = fileImports.members.all();
    const pendingJsxImports = fileImports.jsx.all();
    const moduleRefs = fileImports.namedMembers.all();
    for (const [, binding] of all) {
      if (binding.kind === PendingBindingKind.Synthetic || binding.kind === PendingBindingKind.CapturedBuiltin) {
        keys.add([binding.module, binding.name], true);
      }
    }
    for (const [, binding] of pendingBindings) {
      if (binding.kind === PendingBindingKind.Synthetic || binding.kind === PendingBindingKind.CapturedBuiltin) {
        keys.add([binding.module, binding.name], false);
      }
    }
    for (const pendingJsxImport of pendingJsxImports) {
      const binding = pendingJsxImport.binding;
      if (binding.kind === PendingBindingKind.Synthetic || binding.kind === PendingBindingKind.CapturedBuiltin) {
        keys.add([binding.module, binding.name], true);
      }
    }
    for (const [, x] of moduleRefs) {
      const pendingBinding: [PendingBinding, boolean] | null = x.kind === NamedMemberKind.Binding ? [x.value, false] : null;
      if (pendingBinding === null) continue;
      const [binding, isRequired] = pendingBinding;
      if (binding.kind === PendingBindingKind.Synthetic || binding.kind === PendingBindingKind.CapturedBuiltin) {
        keys.add([binding.module, binding.name], isRequired);
      }
    }
  }
  for (const file of modules.recordFiles.all()) {
    for (const [, resolved] of tables.names(file)) {
      const resolution = resolved.resolution;
      switch (resolution.kind) {
        case ResolutionKind.Synthetic:
          keys.add([resolution.module, resolution.name], true);
          break;
        case ResolutionKind.RuntimeMember:
          keys.add([{ kind: ModuleRefKind.Runtime, value: resolution.module }, resolution.name], true);
          break;
        case ResolutionKind.Variable:
        case ResolutionKind.Namespace:
        case ResolutionKind.LiveName:
        case ResolutionKind.DynamicStar:
        case ResolutionKind.Unloadable:
        case ResolutionKind.NotFound:
        case ResolutionKind.Ambiguous:
          break;
      }
    }
  }
  for (const [, named] of tables.statementsAheadOfStars.all()) {
    if (named.kind === ResolutionKind.Synthetic) keys.add([named.module, named.name], true);
  }
  for (const part of commonjs.modules.all()) {
    if (!part.hasNames) continue;
    for (const item of part.namesRead.all()) {
      const module = part.module();
      keys.addResolution(tables.resolveRequired(modules, module, item).resolution);
    }
  }
  for (const file of collectSeenNamespaces(modules, tables, imports).all()) {
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    const names = tables.commonjs.namesOf(module);
    const all: Lasting<Pinned<Vec<u32>>[]> = names !== null ? [names] : [];
    for (const part of all) {
      for (const name of part.all()) keys.addResolution(tables.resolveIn(modules, module, name).resolution);
    }
  }
  return keys;
}

export class KnownMembers implements Value {
  constructor(
    readonly sources: Pinned<Sources>,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
  ) {}

  static new(input: Pinned<BindInput>): KnownMembers {
    return new KnownMembers(input.sources, input.builtinNames, input.platform);
  }

  has(modules: Pinned<ModuleSet>, module: ModuleRef, name: SemaAtom): boolean {
    let runtimeModule: RuntimeModule;
    if (module.kind === ModuleRefKind.Runtime) {
      runtimeModule = module.value;
    } else if (module.kind === ModuleRefKind.File && modules.interop(module).kind === ModuleKind.RuntimeSource) {
      const file = module.value;
      const kind = this.sources.kind(file);
      if (kind.kind === SourceKindTag.RuntimeModule) runtimeModule = kind.value;
      else return false;
    } else {
      return false;
    }
    const moduleExport = findModuleExport(this.builtinNames, runtimeModule, name, this.platform);
    return !(
      moduleExport.kind === ModuleExportKind.Absent ||
      moduleExport.kind === ModuleExportKind.Unknown ||
      moduleExport.kind === ModuleExportKind.PropertyOfNamespace
    );
  }
}
