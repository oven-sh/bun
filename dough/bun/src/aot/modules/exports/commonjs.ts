"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Vec, filled, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { type AliasTarget, AliasTargetKind, type ModuleEntries, type NameEntry, isListedForImporters } from "../commonjs-exports.ts";
import { type ExportTables, type Resolution, ResolutionKind } from "../exports.ts";
import { find2 } from "../graph.ts";
import type { ModuleSet } from "../module-set.ts";
import { type ModuleRef, ModuleRefKind } from "../plan.ts";
import { ModuleKind } from "../../../codegen/aot-schema.ts";
import { fileIdAndFnIdCmpOrd2, u32AndU32CmpOrd2 } from "../../../common/answers.ts";
import { KNOWN_default, type SemaAtom, esModule } from "../../../sema/atom.ts";
import { stronglyConnectedComponents } from "../../../sema/components.ts";
import type { FnId } from "../../../sema/hir.ts";
import type { FileId, Files, Sym } from "../../../sema/program.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../../sema/util.ts";

const enum ImporterCopy {
  None,
  OfAnswer,
  OfName,
}

class NameRow implements Value {
  constructor(
    public module: u32,
    readonly name: SemaAtom,
    readonly isAlwaysCreated: boolean,
    readonly isAlwaysListed: boolean,
    readonly isHidden: boolean,
    public copy_: ImporterCopy,
    public target: Resolution | null,
  ) {}

  static new(number: u32, module: Pinned<ModuleEntries>, entry: Pinned<NameEntry>): Pinned<NameRow> {
    const isListed = isListedForImporters(entry.isEnumerable, entry.getter !== null, module.listsOnlyEnumerableNames && module.runsInPlace);
    const isAlwaysCreated = entry.createdAt !== 0xffffffff;
    return new NameRow(
      /* module */ number,
      entry.name,
      isAlwaysCreated,
      /* isAlwaysListed */ isListed && isAlwaysCreated,
      /* isHidden */ !isListed,
      ImporterCopy.None,
      /* target */ null,
    );
  }
}

function isListed(module: Pinned<ModuleEntries>, entry: Pinned<NameEntry>): boolean {
  return isListedForImporters(entry.isEnumerable, entry.getter !== null, module.listsOnlyEnumerableNames);
}

function nameRowKey(self: Pinned<NameRow>): [u32, u32] {
  return [self.module, self.name];
}

export class CommonJsNames implements Value {
  constructor(
    readonly index: Inline<Pinned<Vec<u32>>>,
    readonly innerModules: Inline<Pinned<Vec<[[FileId, FnId], u32]>>>,
    readonly entries: Inline<Pinned<Vec<Pinned<ModuleEntries>>>>,
    readonly rows: Inline<Pinned<Vec<Pinned<NameRow>>>>,
    readonly isRefused: Inline<Pinned<Vec<boolean>>>,
  ) {}

  moved(): CommonJsNames {
    return new CommonJsNames(
      this.index.moved(),
      this.innerModules.moved(),
      this.entries.moved(),
      this.rows.moved(),
      this.isRefused.moved(),
    );
  }

  become(this: Pinned<CommonJsNames>, other: CommonJsNames): void {
    this.index.become(other.index);
    this.innerModules.become(other.innerModules);
    this.entries.become(other.entries);
    this.rows.become(other.rows);
    this.isRefused.become(other.isRefused);
  }

  static default(): Pinned<CommonJsNames> {
    "use inline";
    return new CommonJsNames(
      /* index */ new Vec<u32>(),
      /* innerModules */ new Vec<[[u32, u32], u32]>(),
      new Vec<Pinned<ModuleEntries>>(),
      /* rows */ new Vec<Pinned<NameRow>>(),
      /* isRefused */ new Vec<boolean>(),
    );
  }

  static new(fileCount: usize, entries: Pinned<Vec<Pinned<ModuleEntries>>>): Pinned<CommonJsNames> {
    const all = entries.all();
    let sum: usize = 0;
    for (const item of all) sum += item.names.length;
    const index = pinned(vecOf(filled<u32>(fileCount, 0xffffffff)));
    const rows = pinned(roomy<Pinned<NameRow>>(sum));
    const innerModules = pinned(new Vec<[[u32, u32], u32]>());
    const moduleEntriess = entries.all();
    const count = moduleEntriess.length;
    for (let i = 0; i < count; i++) {
      const module = moduleEntriess[i];
      const module2 = module.module;
      if (module2.kind === ModuleRefKind.File) {
        const file = module2.value;
        index.room[file] = i;
      } else if (module2.kind === ModuleRefKind.Inner) {
        innerModules.push([[module2.file, module2.callback], i]);
      } else {
        unreachable();
      }
      for (const name of module.names.all()) rows.push(NameRow.new(i, module, name));
    }
    sharedSortByKey(rows.all(), nameRowKey, u32AndU32CmpOrd2);
    sharedSortUnstableByKey(innerModules.all(), entry => entry[0], fileIdAndFnIdCmpOrd2);
    return new CommonJsNames(
      index.moved(),
      innerModules.moved(),
      entries.moved(),
      rows.moved(),
      /* isRefused */ vecOf<boolean>(filled<boolean>(entries.length, false)),
    );
  }

  numberOf(this: Pinned<CommonJsNames>, module: ModuleRef): usize | null {
    if (module.kind !== ModuleRefKind.File) {
      if (module.kind === ModuleRefKind.Inner) {
        const { file, callback } = module;
        return find2(this.innerModules.all(), [file, callback]);
      }
      return null;
    }
    const file = module.value;
    if (file >= this.index.length) return null;
    const number = this.index.room[file];
    return number !== 0xffffffff ? number : null;
  }

  entriesOf(this: Pinned<CommonJsNames>, module: ModuleRef): Pinned<ModuleEntries> | null {
    "use inline";
    const numberOf = this.numberOf(module);
    if (numberOf === null) return null;
    return this.entries.room[numberOf];
  }

  findRow(this: Pinned<CommonJsNames>, number: usize, name: SemaAtom): usize | null {
    const key = number >>> 0;
    const place = partitionPoint(this.rows.room, 0, this.rows.length, row => {
      const [x, x2]: [u32, u32] = nameRowKey(row);
      return (orderOf(x, key) || orderOf(x2, name)) < 0;
    });
    if (place >= this.rows.length) return null;
    const row = this.rows.room[place];
    const rowKey = nameRowKey(row);
    return rowKey[0] === key && rowKey[1] === name ? place : null;
  }

  row(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): Pinned<NameRow> | null {
    "use inline";
    const number2 = this.numberOf(module);
    if (number2 === null) return null;
    const row2 = this.findRow(number2, name);
    if (row2 === null) return null;
    return this.rows.room[row2];
  }

  find(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): Resolution | null {
    const row = this.row(module, name);
    if (row === null) return null;
    return row.target;
  }

  copyOf(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): ImporterCopy {
    const row = this.row(module, name);
    return row !== null ? row.copy_ : ImporterCopy.None;
  }

  isCopied(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    return this.copyOf(module, name) !== ImporterCopy.None;
  }

  isCopyOfName(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    return this.copyOf(module, name) === ImporterCopy.OfName;
  }

  isHidden(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    const row = this.row(module, name);
    return row !== null && row.isHidden;
  }

  mayLack(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    const entries = this.entriesOf(module);
    if (entries === null) return false;
    const row = this.row(module, name);
    return entries.isHalf || !entries.hasNames || !(row !== null && row.isAlwaysListed);
  }

  hasNameOnceRun(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    const entries = this.entriesOf(module);
    if (entries === null) return false;
    const row = this.row(module, name);
    return !entries.isHalf && !entries.isReplacedLate && entries.hasNames && row !== null && row.isAlwaysCreated;
  }

  exportsOrdinaryObject(this: Pinned<CommonJsNames>, module: ModuleRef): boolean {
    "use inline";
    const entries = this.entriesOf(module);
    return entries !== null && entries.exportsOrdinaryObject;
  }

  exportsFunction(this: Pinned<CommonJsNames>, module: ModuleRef): boolean {
    "use inline";
    const entries = this.entriesOf(module);
    return entries !== null && entries.exportsFunction;
  }

  isHalf(this: Pinned<CommonJsNames>, module: ModuleRef): boolean {
    "use inline";
    const entries = this.entriesOf(module);
    return entries !== null && entries.isHalf;
  }

  isReplacedLate(this: Pinned<CommonJsNames>, module: ModuleRef): boolean {
    "use inline";
    const entries = this.entriesOf(module);
    return entries !== null && entries.isReplacedLate;
  }

  showsMember(this: Pinned<CommonJsNames>, module: ModuleRef, name: SemaAtom): boolean {
    const entries = this.entriesOf(module);
    return name !== KNOWN_default || (entries !== null && entries.marker === true);
  }

  namesOf(this: Pinned<CommonJsNames>, module: ModuleRef): Pinned<Vec<SemaAtom>> | null {
    const number2 = this.numberOf(module);
    if (number2 === null) return null;
    const entries = this.entries.room[number2];
    if (this.isRefused.room[number2] || !entries.hasNames || !entries.knowsAllNames) return null;
    const isShown = (entry: Pinned<NameEntry>): boolean => isListed(entries, entry) && entry.name !== esModule;
    const all = entries.names.all();
    const names = pinned(new Vec<u32>());
    for (const item of all) {
      if (!isShown(item)) continue;
      names.push(item.name);
    }
    if (!names.all().includes(KNOWN_default)) names.push(KNOWN_default);
    return names;
  }

  refuse(this: Pinned<CommonJsNames>, number: usize): void {
    this.isRefused.room[number] = true;
    const first = partitionPoint(this.rows.room, 0, this.rows.length, row => row.module < number);
    for (let i = first; i < this.rows.length; i++) {
      const row = this.rows.room[i];
      if (row.module !== number) break;
      row.target = null;
      row.copy_ = ImporterCopy.None;
    }
  }
}

const enum SourceKind {
  Binding,
  Name,
  Unknown,
}
type Source =
  | { readonly kind: SourceKind.Binding; readonly value: Sym }
  | {
      readonly kind: SourceKind.Name;
      readonly number: usize;
      readonly module: ModuleRef;
      readonly name: SemaAtom;
      readonly isHandedOnByEsModule: boolean;
    }
  | { readonly kind: SourceKind.Unknown };

class Resolver implements Value {
  constructor(
    readonly files: Files,
    readonly modules: Pinned<ModuleSet>,
    readonly tables: Pinned<ExportTables>,
    readonly names: Inline<Pinned<CommonJsNames>>,
  ) {}

  esModuleFile(this: Pinned<Resolver>, module: ModuleRef): FileId | null {
    "use inline";
    const file = this.modules.tableFile(module);
    if (file === null) return null;
    return this.modules.interop(module).kind === ModuleKind.SourceText ? file : null;
  }

  findSource(this: Pinned<Resolver>, written: AliasTarget): Source {
    if (written.kind === AliasTargetKind.Binding) {
      const symbol = written.value;
      return { kind: SourceKind.Binding, value: symbol };
    }
    const { module: module2, name: name2 } = written;
    const module = module2;
    const name = name2;
    const number = this.names.numberOf(module);
    if (number !== null) return { kind: SourceKind.Name, number, module, name, isHandedOnByEsModule: false };
    const file = this.esModuleFile(module);
    if (file === null) return { kind: SourceKind.Unknown };
    // The load of a module with dynamic names is left to run time, so no request leads an importer to what lies behind it.
    if (this.tables.hasDynamicNames(module)) return { kind: SourceKind.Unknown };
    const resolved = this.tables.resolve(this.modules, file, name);
    if (resolved.requiredName !== null) return { kind: SourceKind.Unknown };
    const resolution = resolved.resolution;
    switch (resolution.kind) {
      case ResolutionKind.Variable: {
        const symbol = resolution.value;
        return { kind: SourceKind.Binding, value: symbol };
      }
      case ResolutionKind.Synthetic: {
        const { module, name } = resolution;
        const number2 = this.names.numberOf(module);
        if (number2 !== null) return { kind: SourceKind.Name, number: number2, module, name, isHandedOnByEsModule: true };
        return { kind: SourceKind.Unknown };
      }
      case ResolutionKind.Namespace:
      case ResolutionKind.RuntimeMember:
      case ResolutionKind.LiveName:
      case ResolutionKind.DynamicStar:
      case ResolutionKind.Unloadable:
      case ResolutionKind.NotFound:
      case ResolutionKind.Ambiguous:
        return { kind: SourceKind.Unknown };
    }
  }

  modulesAskedBy(this: Pinned<Resolver>, number: usize): Vec<u32> {
    const entries = this.names.entries.room[number];
    if (!entries.hasNames) return new Vec<u32>();
    const all = entries.names.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const f = (entry: Pinned<NameEntry>): u32 | null => {
        const getter = entry.getter;
        if (getter === null) return null;
        const source = this.findSource(getter.target);
        if (source.kind === SourceKind.Name) return source.number >>> 0;
        return null;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      vec.push(f2);
    }
    return vec.moved();
  }

  resolve(this: Pinned<Resolver>, source: Source): Resolution {
    const names = this.names;
    switch (source.kind) {
      case SourceKind.Binding: {
        const symbol = source.value;
        return { kind: ResolutionKind.Variable, value: symbol };
      }
      case SourceKind.Unknown:
        return { kind: ResolutionKind.NotFound };
      case SourceKind.Name: {
        const number = source.number;
        if (names.isRefused.room[number] || !names.entries.room[number].hasNames) return { kind: ResolutionKind.NotFound };
        if (source.isHandedOnByEsModule) {
          const { module, name } = source;
          if (names.copyOf(module, name) === ImporterCopy.OfAnswer || !names.showsMember(module, name)) {
            return { kind: ResolutionKind.NotFound };
          }
        }
        const { module, name } = source;
        const own: Resolution = { kind: ResolutionKind.Synthetic, module, name };
        return names.find(module, name) ?? own;
      }
    }
  }

  isFoundByImport(this: Pinned<Resolver>, target: Resolution): boolean {
    "use inline";
    if (target.kind === ResolutionKind.Synthetic) {
      const { module, name } = target;
      return this.names.showsMember(module, name);
    }
    return true;
  }

  canBeToldFromCopy(this: Pinned<Resolver>, target: Resolution): boolean {
    if (target.kind === ResolutionKind.Variable) {
      const symbol = target.value;
      return !this.files.bound(symbol.file).isStableBinding(symbol.id);
    }
    if (target.kind === ResolutionKind.Synthetic) {
      const { module, name } = target;
      return this.names.mayLack(module, name);
    }
    return false;
  }

  bindGetters(this: Pinned<Resolver>, number: usize): boolean {
    const entries = this.names.entries.room[number];
    if (!entries.hasNames) return true;
    const nameCount = entries.names.length;
    const module = entries.module;
    for (let position = 0; position < nameCount; position++) {
      const entry = pinned(this.names.entries.room[number].names.room[position].copy());
      const getter = entry.getter;
      if (getter === null) continue;
      const target = this.resolve(this.findSource(getter.target));
      if (target.kind === ResolutionKind.NotFound) return false;
      const isFoundByImport = this.names.showsMember(module, entry.name) && this.isFoundByImport(target);
      if (!entry.isEnumerable && (!isFoundByImport || entry.name === KNOWN_default)) return false;
      const isToldFromCopy = !isFoundByImport || getter.isSeenUnfilled || this.canBeToldFromCopy(target);
      const isCopyOfName = !isToldFromCopy && target.kind === ResolutionKind.Synthetic;
      const row = this.names.findRow(number, entry.name);
      const at = row!;
      const row2 = this.names.rows.room[at];
      row2.target = target as Resolution | null;
      row2.copy_ = isCopyOfName ? ImporterCopy.OfName : entry.isEnumerable && isToldFromCopy ? ImporterCopy.OfAnswer : ImporterCopy.None;
    }
    return true;
  }
}

export function resolveCommonjsNames(
  files: Files,
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  entries: Pinned<Vec<Pinned<ModuleEntries>>>,
): Pinned<CommonJsNames> {
  const resolver = pinned(new Resolver(files, modules, tables, CommonJsNames.new(files.modules.length, entries).moved()));
  const to = resolver.names.entries.length;
  const asked = pinned(new Vec<Pinned<Vec<u32>>>());
  asked.reserve(to);
  for (let i = 0; i < to; i++) asked.push(resolver.modulesAskedBy(i));
  const components = stronglyConnectedComponents(asked.all())[1];
  for (const members of components.all()) {
    let isCycle: boolean;
    if (members.length === 1) {
      const member = members.room[0];
      const it = member >>> 0;
      isCycle = asked.room[member].all().includes(it);
    } else {
      isCycle = true;
    }
    for (const member of members.all()) if (isCycle || !resolver.bindGetters(member)) resolver.names.refuse(member);
  }
  return resolver.names;
}
