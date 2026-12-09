"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { ModuleRef } from "../../aot/modules/plan.ts";
import type { LinkedProject } from "../../aot/modules/referents.ts";
import type { UnlinkedFiles } from "../../aot/modules/unlinked-files.ts";
import type { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import type { SemaAtom } from "../atom.ts";
import type { SymbolId } from "./index.ts";
import { ReferentWalk, indexMemberStores as walkIndexMemberStores } from "./static-referent/walk.ts";
import type { ClassRef, FunctionRef } from "../check/aot/answers.ts";
import type { CallId, ExprId, FnId } from "../hir.ts";
import type { FileId, Sym } from "../program.ts";

export function referentContextMemberStores<T extends ReferentContextMemberStores>(self: T, file: FileId): Pinned<MemberStores> | null {
  "use inline";
  if ("memberStores" in self) return self.memberStores(file);
  return memberStores(self, file);
}

export type ReferentContextMemberStores = LinkedProject | UnlinkedFiles;

export function referentContextInnerExport<T extends ReferentContextInnerExport>(
  self: T,
  file: FileId,
  body: FnId,
  name: SemaAtom | null,
): ExprId | null {
  "use inline";
  if ("innerExport" in self) return self.innerExport(file, body, name);
  return innerExport(self, file, body, name);
}

export type ReferentContextInnerExport = LinkedProject | UnlinkedFiles;

export function referentCertaintyHash(self: ReferentCertainty, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum ReferentCertainty {
  Expected,
  Proven,
}

export const enum NamespaceReferentKind {
  Module,
  Declared,
}
export type NamespaceReferent<M> =
  | { readonly kind: NamespaceReferentKind.Module; readonly value: M }
  | { readonly kind: NamespaceReferentKind.Declared; readonly value: Sym };

export const enum UnknownReferentKind {
  NotAReference,
  FreeName,
  DynamicScope,
  NotCompiled,
  UnstableBinding,
  OpaqueInitializer,
  DecoratedClass,
  UnlinkedImport,
  MemberOfValue,
  MissingMember,
  Cycle,
}
export type UnknownReferent =
  | { readonly kind: UnknownReferentKind.NotAReference }
  | { readonly kind: UnknownReferentKind.FreeName }
  | { readonly kind: UnknownReferentKind.DynamicScope }
  | { readonly kind: UnknownReferentKind.NotCompiled }
  | { readonly kind: UnknownReferentKind.UnstableBinding }
  | { readonly kind: UnknownReferentKind.OpaqueInitializer }
  | { readonly kind: UnknownReferentKind.DecoratedClass }
  | { readonly kind: UnknownReferentKind.UnlinkedImport }
  | { readonly kind: UnknownReferentKind.MemberOfValue }
  | { readonly kind: UnknownReferentKind.MissingMember }
  | { readonly kind: UnknownReferentKind.Cycle };

export const enum StaticReferentKind {
  Class,
  Function,
  Builtin,
  Namespace,
  Unknown,
}
export type StaticReferent<M> =
  | { readonly kind: StaticReferentKind.Class; readonly value: ClassRef }
  | { readonly kind: StaticReferentKind.Function; readonly value: FunctionRef }
  | { readonly kind: StaticReferentKind.Builtin; readonly value: BuiltinId }
  | { readonly kind: StaticReferentKind.Namespace; readonly value: NamespaceReferent<M> }
  | { readonly kind: StaticReferentKind.Unknown; readonly value: UnknownReferent };

export class ResolvedReferent<M> implements Value {
  constructor(
    readonly referent: StaticReferent<M>,
    readonly certainty: ReferentCertainty,
  ) {}
}

export const enum LinkedBindingKind {
  ExportOfCommonJs,
  Binding,
  Namespace,
  Builtin,
  Unknown,
}
export type LinkedBinding<M> =
  | { readonly kind: LinkedBindingKind.ExportOfCommonJs; readonly file: FileId; readonly name: SemaAtom | null }
  | { readonly kind: LinkedBindingKind.Binding; readonly value: Sym }
  | { readonly kind: LinkedBindingKind.Namespace; readonly value: M }
  | { readonly kind: LinkedBindingKind.Builtin; readonly value: BuiltinId }
  | { readonly kind: LinkedBindingKind.Unknown };

export const enum LoadedValueKind {
  Namespace,
  DefaultExport,
  ModuleExports,
  /** The exports of a module whose body is a function of the file. */
  InnerExports,
}
export type LoadedValue<M> =
  | { readonly kind: LoadedValueKind.Namespace; readonly value: M }
  | { readonly kind: LoadedValueKind.DefaultExport; readonly value: FileId }
  | { readonly kind: LoadedValueKind.ModuleExports; readonly value: FileId }
  | { readonly kind: LoadedValueKind.InnerExports; readonly file: FileId; readonly body: FnId };

export class MemberAssignment implements Value {
  constructor(
    readonly holder: SymbolId,
    readonly name: SemaAtom,
    readonly target: ExprId,
    readonly value: ExprId,
  ) {}
}

export class MemberStores implements Value {
  constructor(
    readonly assignments: Inline<Pinned<Vec<MemberAssignment>>>,
    readonly copies: Inline<Pinned<Vec<[SymbolId, CallId]>>>,
    public holdsLongLiterals: boolean,
    readonly valuesInLongLiterals: Inline<Pinned<Vec<[u64, ExprId | null]>>>,
  ) {}

  moved(): MemberStores {
    return new MemberStores(this.assignments.moved(), this.copies.moved(), this.holdsLongLiterals, this.valuesInLongLiterals.moved());
  }

  static default(): MemberStores {
    "use inline";
    return new MemberStores(
      /* assignments */ new Vec<MemberAssignment>(),
      /* copies */ new Vec<[u32, u32]>(),
      /* holdsLongLiterals */ false,
      /* valuesInLongLiterals */ new Vec<[u64, u32 | null]>(),
    );
  }
}

export function mayReplaceEvaluators(self: UnlinkedFiles): boolean {
  return false;
}

/** What the body stores as its exports, or under `name` of them. */
function innerExport(self: UnlinkedFiles, file: FileId, body: FnId, name: SemaAtom | null): ExprId | null {
  return null;
}

/** What a helper of module interop takes: `interopRequireDefault(require("./x"))`. */
export function interopArgument(self: UnlinkedFiles, file: FileId, call: ExprId): ExprId | null {
  return null;
}

/** The binding of a name that the CommonJS file defines by a getter, or takes over from another file. */
export function forwardedExport(self: UnlinkedFiles, file: FileId, name: SemaAtom): LinkedBinding<true> | null {
  return null;
}

/** The files whose names the CommonJS file takes over: `__exportStar(require("./x"), exports)`. */
export function starSources(self: UnlinkedFiles, file: FileId): Vec<FileId> {
  return new Vec<u32>(64);
}

function memberStores(self: UnlinkedFiles, given: FileId): Pinned<MemberStores> | null {
  return null;
}

export function indexMemberStores(context: Pinned<LinkedProject>, file: FileId): MemberStores {
  return walkIndexMemberStores(context, file);
}

export function staticReferent(context: Pinned<LinkedProject>, file: FileId, expr: ExprId): ResolvedReferent<ModuleRef> {
  return ReferentWalk.new<Pinned<LinkedProject>, ModuleRef>(context).resolveExpression(file, expr);
}

export function staticReferent_UnlinkedFiles(context: UnlinkedFiles, file: FileId, expr: ExprId): ResolvedReferent<true> {
  return ReferentWalk.new<UnlinkedFiles, true>(context).resolveExpressionUnlinkedFiles(file, expr);
}

export class ThrownUnknownReferent implements Value {
  constructor(readonly error: UnknownReferent) {}
}
