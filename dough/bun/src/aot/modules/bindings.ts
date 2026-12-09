"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { int, u64 } from "dough";
import { equalsModuleRef } from "../../ahead.ts";
import type { ModuleFailureId } from "./failures.ts";
import type { ModuleRef, PlanView } from "./plan.ts";
import type { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { ImportPhase, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { atomEq, partsHashOne, u32Hash } from "../../common/answers.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import type { SymbolId } from "../../sema/bind/index.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import type { ExprId } from "../../sema/hir.ts";
import { type ImportSpecifier, ImportSpecifierKind } from "../../sema/import-sites.ts";
import type { Sym } from "../../sema/program.ts";

export function syntheticExportIdCmp(self: SyntheticExportId, other: SyntheticExportId): int {
  return orderOf(self, other);
}

export type SyntheticExportId = u32;

export class Holder implements Value {
  constructor(
    public symbol: SymbolId,
    readonly call: ExprId,
    readonly view: PlanView,
    public isNeededAsValue: boolean,
    public copy_: Pinned<CopiedExports> | null,
  ) {}
}

export class CopiedExports implements Value {
  constructor(
    public written: ExprId,
    readonly passesMarkedAnswerOn: boolean,
    /** `{ default: answer }` in place of an answer without the marker, which is a function where its module has ended. */
    readonly wrapsUnmarkedAnswer: boolean,
    readonly hasMarker: boolean,
  ) {}

  copy(): CopiedExports {
    return new CopiedExports(this.written, this.passesMarkedAnswerOn, this.wrapsUnmarkedAnswer, this.hasMarker);
  }
}

export class AnswerMember implements Value {
  constructor(
    readonly holder: SymbolId,
    readonly name: SemaAtom | null,
  ) {}
}

export class AccessedModule implements Value {
  constructor(
    readonly module: ModuleRef,
    readonly name: SemaAtom,
    readonly isImported: boolean,
  ) {}
}

export const enum ImportBindingKind {
  Local,
  Unused,
  Unbound,
  Variable,
  Namespace,
  Builtin,
  CapturedBuiltin,
  BuiltinMember,
  Synthetic,
  NamespaceRead,
  Exports,
}
export type ImportBinding =
  | { readonly kind: ImportBindingKind.Local }
  | { readonly kind: ImportBindingKind.Unused }
  | { readonly kind: ImportBindingKind.Unbound }
  | { readonly kind: ImportBindingKind.Variable; readonly value: Sym }
  | { readonly kind: ImportBindingKind.Namespace; readonly module: ModuleRef; readonly phase: ImportPhase }
  | { readonly kind: ImportBindingKind.Builtin; readonly value: BuiltinId }
  | { readonly kind: ImportBindingKind.CapturedBuiltin; readonly member: BuiltinId; readonly export_: SyntheticExportId }
  | { readonly kind: ImportBindingKind.BuiltinMember }
  | { readonly kind: ImportBindingKind.Synthetic; readonly value: SyntheticExportId }
  | { readonly kind: ImportBindingKind.NamespaceRead; readonly module: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: ImportBindingKind.Exports; readonly module: ModuleRef };

export const enum ExportBindingKind {
  Variable,
  Synthetic,
  Namespace,
  Indirect,
}
export type ExportBinding =
  | { readonly kind: ExportBindingKind.Variable; readonly value: Sym }
  | { readonly kind: ExportBindingKind.Synthetic; readonly value: SyntheticExportId }
  | { readonly kind: ExportBindingKind.Namespace; readonly module: ModuleRef; readonly phase: ImportPhase }
  | { readonly kind: ExportBindingKind.Indirect; readonly module: ModuleRef; readonly name: SemaAtom };

export class ModuleExport implements Value {
  constructor(
    public name: SemaAtom,
    readonly binding: ExportBinding,
    readonly isFromStarExport: boolean,
    readonly canBeAmbiguous: boolean,
  ) {}

  copy(): ModuleExport {
    return new ModuleExport(this.name, this.binding, this.isFromStarExport, this.canBeAmbiguous);
  }
}

export const enum ExportUse {
  None,
  Bound,
  ReadFromObject,
}

export const enum ExportLookupKind {
  Unknown,
  Absent,
  Found,
}
export type ExportLookup =
  | { readonly kind: ExportLookupKind.Unknown }
  | { readonly kind: ExportLookupKind.Absent }
  | { readonly kind: ExportLookupKind.Found; readonly value: ExportBinding };

export class SyntheticExport implements Value {
  constructor(
    readonly module: ModuleRef,
    readonly name: SemaAtom,
  ) {}
}

export class ExportStatement implements Value {
  constructor(
    readonly exportName: SemaAtom,
    readonly specifier: SemaAtom,
  ) {}

  equals(exportStatement: ExportStatement): boolean {
    return this.exportName === exportStatement.exportName && this.specifier === exportStatement.specifier;
  }
}

export class RequiredName implements Value {
  constructor(
    readonly module: ModuleRef,
    public name: SemaAtom,
    readonly askedBy: ExportStatement | null,
    readonly isFoundUnlessMocked: boolean,
    readonly dropsExportIfAbsent: boolean,
    readonly isRequestedByStarExport: boolean,
  ) {}

  equals(this: Pinned<RequiredName>, requiredName: Pinned<RequiredName>): boolean {
    return (
      equalsModuleRef(this.module, requiredName.module) &&
      this.name === requiredName.name &&
      (this.askedBy === null || requiredName.askedBy === null
        ? this.askedBy === null && requiredName.askedBy === null
        : this.askedBy.equals(requiredName.askedBy)) &&
      this.isFoundUnlessMocked === requiredName.isFoundUnlessMocked &&
      this.dropsExportIfAbsent === requiredName.dropsExportIfAbsent &&
      this.isRequestedByStarExport === requiredName.isRequestedByStarExport
    );
  }

  static new(module: ModuleRef, name: SemaAtom): Pinned<RequiredName> {
    return new RequiredName(
      module,
      name,
      /* askedBy */ null,
      /* isFoundUnlessMocked */ false,
      /* dropsExportIfAbsent */ false,
      /* isRequestedByStarExport */ false,
    );
  }
}

export class ModuleRequest implements Value {
  constructor(
    readonly target: ModuleRef,
    readonly phase: ImportPhase,
    public isStarExport: boolean,
    public isDynamicStarExport: boolean,
    readonly kind: ModuleRequestKind,
    public starPlace: u32,
  ) {}

  copy(): ModuleRequest {
    return new ModuleRequest(this.target, this.phase, this.isStarExport, this.isDynamicStarExport, this.kind, this.starPlace);
  }

  static import(target: ModuleRef): Pinned<ModuleRequest> {
    "use inline";
    return new ModuleRequest(
      target,
      ImportPhase.Evaluation,
      /* isStarExport */ false,
      /* isDynamicStarExport */ false,
      ModuleRequestKind.Import,
      NO_STAR_PLACE,
    );
  }

  static hoistedImport(target: ModuleRef): Pinned<ModuleRequest> {
    const base = ModuleRequest.import(target);
    return new ModuleRequest(base.target, base.phase, base.isStarExport, base.isDynamicStarExport, base.kind, base.starPlace);
  }

  static require(target: ModuleRef, completes: boolean): Pinned<ModuleRequest> {
    const base = ModuleRequest.import(target);
    return new ModuleRequest(
      base.target,
      base.phase,
      base.isStarExport,
      base.isDynamicStarExport,
      ModuleRequestKind.Require,
      base.starPlace,
    );
  }
}

export const NO_STAR_PLACE: u32 = 0xffffffff;

export class SpelledModule implements Value {
  constructor(
    public spelling: SemaAtom,
    readonly module: ModuleRef,
    public isLeftToLoader: boolean,
  ) {}

  copy(): SpelledModule {
    return new SpelledModule(this.spelling, this.module, this.isLeftToLoader);
  }
}

export const enum CandidatesKind {
  All,
  Modules,
}
export type Candidates =
  { readonly kind: CandidatesKind.All } | { readonly kind: CandidatesKind.Modules; readonly value: Lasting<Pinned<SpelledModule>[]> };

export function candidatesSpelledModules(self: Candidates): Lasting<Pinned<SpelledModule>[]> {
  "use inline";
  if (self.kind === CandidatesKind.All) return [];
  const spelledModules = self.value;
  return spelledModules;
}

export function candidatesHoldEveryName(self: Candidates, analysis: Pinned<FileAnalysis>, written: ImportSpecifier): boolean {
  const all = candidatesSpelledModules(self);
  const spellings = pinned(new Vec<u32>());
  spellings.reserve(all.length);
  for (const item of all) spellings.push(item.spelling);
  sortPart(spellings.room, 0, spellings.length, (x, y) => orderOf(x, y));
  const alternatives = analysis.alternativesOf(written);
  if (alternatives.length === 0) return false;
  const found = alternatives.every(item => {
    if (item.kind !== ImportSpecifierKind.Constant) return false;
    const text = item.value;
    return !(searchBy(spellings.all(), x => orderOf(x, text)) instanceof ThrownUsize);
  });
  return found;
}

export const enum SiteAnswerKind {
  Module,
  Computed,
  Failed,
  Erased,
}
export type SiteAnswer =
  | { readonly kind: SiteAnswerKind.Module; readonly value: ModuleRef }
  | { readonly kind: SiteAnswerKind.Computed; readonly value: Candidates }
  | { readonly kind: SiteAnswerKind.Failed; readonly value: ModuleFailureId }
  | { readonly kind: SiteAnswerKind.Erased };

export class OfSyntheticExportId {
  static hashOne(self: SyntheticExportId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
