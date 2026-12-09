"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom, both } from "../../../rust/lists.ts";
import { type Aim, type One, ToItem, aimed, oneOf } from "../../../rust/pointers.ts";
import { makeOnce } from "../../../rust/threads.ts";
import {
  Vec,
  filled,
  isSameList,
  madeTimes,
  mappedList,
  partitionPoint,
  pinned,
  reversePart,
  searchBy,
  sortPart,
  vecOf,
} from "../../../rust/vec.ts";
import { Ordered, bitOf, catchUp, ch, letters, subarray, u64, wrapU64 } from "dough";
import {
  ModuleField,
  ModuleObjectOwner,
  type ModuleObjectUse,
  ModuleObjectUseKind,
  equalsModuleObjectUse,
  moduleObjectOwnerHash,
  moduleObjectUseHash,
} from "../builtins/resolve.ts";
import { type ClassChecks, Removable } from "./removable.ts";
import type { RemovableOptions } from "../options.ts";
import { dropEach, forEachMut, forEachMut2 } from "../ir/parallel.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import { Helper } from "../known-helpers/published.ts";
import { ResolveInput, resolveCallee } from "../known-helpers/resolve.ts";
import { runStepsBeside } from "../link/beside.ts";
import { POSITION } from "../load/react-compiler/module-items.ts";
import { type ParsedSource, SourceKindTag, type Sources, mayEvaluateText, parsedSource } from "../load/sources.ts";
import {
  type Declaration,
  leftOutDeclarationsFingerprint,
  leftOutDeclarationsKeepHeritageCheck,
  leftOutDeclarationsKeepKeyConversion,
  leftOutDeclarationsLeaveOutClass,
  leftOutDeclarationsLeaveOutDeclarator,
  leftOutDeclarationsLeaveOutStatement,
  leftOutDeclarationsNoteObjectNeverHandedOn,
} from "../lower/module/left-out.ts";
import {
  CandidatesKind,
  type ExportBinding,
  ExportBindingKind,
  ExportLookupKind,
  ExportUse,
  type ImportBinding,
  ImportBindingKind,
  type ModuleExport,
  type ModuleRequest,
  type RequiredName,
  SiteAnswerKind,
  type SyntheticExportId,
} from "../modules/bindings.ts";
import { type Target, TargetKind, equalsTarget } from "../modules/commonjs-exports.ts";
import {
  moduleGraphAmbiguousNames,
  moduleGraphExports,
  moduleGraphFilesNamedByStars,
  moduleGraphFindExport,
  moduleGraphFindModuleAccessed,
  moduleGraphFindSiteAnswer,
  moduleGraphFindWhatHandsOnNames,
  moduleGraphFoldersOfDatabases,
  moduleGraphFormsRequireChecksFirst,
  moduleGraphHasDynamicNames,
  moduleGraphHasNoSideEffects,
  moduleGraphHasRecord,
  moduleGraphHolders,
  moduleGraphHoldsMockInVariable,
  moduleGraphImportBinding,
  moduleGraphImportBindings,
  moduleGraphImportersOfUncompiledCode,
  moduleGraphInterop,
  moduleGraphIsBroughtByStar,
  moduleGraphIsEveryExportAskedFor,
  moduleGraphJsxBindings,
  moduleGraphKind,
  moduleGraphListsExport,
  moduleGraphLoadFailure,
  moduleGraphMemberBinding,
  moduleGraphNamesSearchedBehindStars,
  moduleGraphNamespaceValues,
  moduleGraphRequests,
  moduleGraphRequiredNames,
  moduleGraphRow,
  moduleGraphSyntheticExport,
  moduleGraphSyntheticExports,
  moduleGraphTakesExportFromStar,
  moduleGraphUnlistedStarsThatBring,
} from "../modules/graph.ts";
import { KnownMemberValues, KnownObjects, Validity, isEnum } from "../modules/known-members.ts";
import {
  type Member,
  MemberKind as ModulesPlanMemberKind,
  type ModuleGraph,
  type ModuleRef,
  ModuleRefKind,
  OfModuleRef,
  type PlanView,
  Shape,
  SiteKind,
  equalsModuleRef,
  moduleRefHash_40,
} from "../modules/plan.ts";
import { directoryOf } from "../modules/spelled-files.ts";
import type { InnerModule } from "../modules/wrapped.ts";
import { StepClock } from "../statistics.ts";
import { lastIndexOf, split } from "../../bun-core/string/immutable.ts";
import { BuiltinId, type RuntimeModule, runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, canonicalId, findName, lookupEntry, member } from "../../codegen/aot-builtin-table.ts";
import { ImportPhase, ModuleKind, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { fileIdAndExportedItemHash, partsHashOne, u32AndReverseU32CmpOrd2, u32Cmp, u32Hash } from "../../common/answers.ts";
import {
  OfBytes4,
  OfExportedItemAndU32,
  OfFileIdAndAtomAtom,
  OfFileIdAndFileId,
  OfModuleRefAndModuleRef,
  OfSymAndFileId,
  OfU32 as ManualsOfU32,
  OfU32AndExportedItem,
  OfU32AndLeftOutDeclaration,
  OfU32AndModuleRef,
  OfU32AndU323,
} from "../../common/manuals.ts";
import "../../common/traits.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { sortByU64 } from "../../model/sort-by-number.ts";
import { EntryKind, HashMap, Keys, Values, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter as SetIntoIter, Iter } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, KNOWN_then, KNOWN_type, OfU32 as AtomOfU32, type SemaAtom, esModule } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  ClassOwnerKind,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  type Parent,
  ParentKind,
  PatParentKind,
  type SymbolId,
  getValueOfDecl,
  getValueOfParent,
  scopeIdIsNone,
  symbolIdCmp,
  symbolIdIsNone,
} from "../../sema/bind/index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingTag,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  OfPrivateNameId,
  type PrivateNameId,
  bindingInitializerFunction,
} from "../../sema/bind/runtime.ts";
import { FunctionRef, OfFunctionRef } from "../../sema/check/aot/answers.ts";
import { DecisionKind } from "../../sema/fold.ts";
import {
  BinOp,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REPLACED_BODY,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportId,
  type MemberId,
  MemberKind as HirMemberKind,
  ModifierKindTag,
  OfClassId,
  OfFnId,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type PropId,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  type TextRange,
  UnOp,
  type VarDeclId,
  VarKind,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdSome,
  fileInIsImportAttributeSettled,
  fnIdIsNone,
  hasBody,
  memberIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { fileInRuntimeFunctionKind, fileInRuntimeMemberKey } from "../../sema/hir/runtime-syntax.ts";
import {
  type ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  equalsImportSiteKind,
  importSiteKindCall,
} from "../../sema/import-sites.ts";
import { JsxCalleeKind, JsxImport, jsxCallee, jsxImportSiteKind } from "../../sema/import-sites/jsx.ts";
import { ThisPositions, evaluatesOwnThis } from "../../sema/module-format/this-of-file.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId, OfSym, Sym, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled, filesDeclaredSideEffects } from "../../sema/program/code-graph.ts";
import { DeclaredSideEffectsKind } from "../../sema/resolve/code-host.ts";
import { ShardedMap, sharedSortUnstable3, sharedSortUnstableByKey } from "../../sema/util.ts";
import { numberOfPair } from "../../sort-by-number/index.ts";
import type { NameRead } from "./program-reach/loaded-objects.ts";
import { type HostLoaderKind, HostLoaderKindTag, hostLoaderKind } from "../load/loaders.ts";
import { isCode as moduleKeysIsCode } from "../module-keys.ts";
import { Holds, ReferencesOfFile, fileScanAddNamesRead, fileScanAddNamesReadOffNamespace, fileScanFindNamesReadOff } from "../../ahead.ts";
import { writesOutOptionsWithoutType } from "../../sema/program/code-imports.ts";

function equalsExportedItem(exportedItem: ExportedItem, exportedItem2: ExportedItem): boolean {
  switch (exportedItem.kind) {
    case ExportedItemKind.Variable:
      return exportedItem2.kind === ExportedItemKind.Variable && exportedItem.value.equals(exportedItem2.value);
    case ExportedItemKind.Name:
      return exportedItem2.kind === ExportedItemKind.Name && exportedItem.value === exportedItem2.value;
    case ExportedItemKind.Namespace:
      return exportedItem2.kind === ExportedItemKind.Namespace && equalsModuleRef(exportedItem.value, exportedItem2.value);
  }
}

function equalsInterest(interest: Interest, interest2: Interest): boolean {
  switch (interest.kind) {
    case InterestKind.Unit:
      return interest2.kind === InterestKind.Unit && interest.value === interest2.value;
    case InterestKind.Binding:
      return interest2.kind === InterestKind.Binding && interest.value.equals(interest2.value);
    case InterestKind.TestedBinding:
      return interest2.kind === InterestKind.TestedBinding && interest.value.equals(interest2.value);
    case InterestKind.CalledBinding:
      return (
        interest2.kind === InterestKind.CalledBinding &&
        interest.first.equals(interest2.first) &&
        equalsModuleRef(interest.second, interest2.second)
      );
    case InterestKind.Evaluation:
      return interest2.kind === InterestKind.Evaluation && equalsModuleRef(interest.value, interest2.value);
    case InterestKind.Require:
      return (
        interest2.kind === InterestKind.Require &&
        equalsModuleRef(interest.referrer, interest2.referrer) &&
        equalsModuleRef(interest.target, interest2.target)
      );
    case InterestKind.AnswerOfLoader:
      return interest2.kind === InterestKind.AnswerOfLoader && equalsModuleRef(interest.value, interest2.value);
    case InterestKind.Request:
      return interest2.kind === InterestKind.Request && equalsModuleRef(interest.value, interest2.value);
    case InterestKind.Star:
      return interest2.kind === InterestKind.Star && interest.value === interest2.value;
    case InterestKind.UsedImport:
      return interest2.kind === InterestKind.UsedImport && interest.value === interest2.value;
    case InterestKind.HandedOnNamespace:
      return interest2.kind === InterestKind.HandedOnNamespace && equalsModuleRef(interest.value, interest2.value);
    case InterestKind.RequiredName:
      return interest2.kind === InterestKind.RequiredName && interest.first === interest2.first && interest.second === interest2.second;
    case InterestKind.Export:
      return (
        interest2.kind === InterestKind.Export && equalsModuleRef(interest.first, interest2.first) && interest.second === interest2.second
      );
    case InterestKind.CalledExport:
      return (
        interest2.kind === InterestKind.CalledExport &&
        equalsModuleRef(interest.first, interest2.first) &&
        interest.second === interest2.second
      );
    case InterestKind.BoundExport:
      return (
        interest2.kind === InterestKind.BoundExport &&
        equalsModuleRef(interest.first, interest2.first) &&
        interest.second === interest2.second
      );
    case InterestKind.CalledBoundExport:
      return (
        interest2.kind === InterestKind.CalledBoundExport &&
        equalsModuleRef(interest.first, interest2.first) &&
        interest.second === interest2.second
      );
    case InterestKind.EveryExport:
      return interest2.kind === InterestKind.EveryExport && equalsModuleRef(interest.value, interest2.value);
    case InterestKind.Name:
      return (
        interest2.kind === InterestKind.Name && interest.first === interest2.first && equalsModuleRef(interest.second, interest2.second)
      );
    case InterestKind.CalledName:
      return (
        interest2.kind === InterestKind.CalledName &&
        interest.first === interest2.first &&
        equalsModuleRef(interest.second, interest2.second)
      );
    case InterestKind.LinkedName:
      return (
        interest2.kind === InterestKind.LinkedName &&
        interest.first === interest2.first &&
        equalsModuleRef(interest.second, interest2.second)
      );
    case InterestKind.ModuleObject:
      return (
        interest2.kind === InterestKind.ModuleObject &&
        interest.first === interest2.first &&
        equalsModuleObjectUse(interest.second, interest2.second)
      );
    case InterestKind.EntryOfModuleCache:
      return interest2.kind === InterestKind.EntryOfModuleCache;
    case InterestKind.DeletionFromModuleCache:
      return interest2.kind === InterestKind.DeletionFromModuleCache && interest.value === interest2.value;
    case InterestKind.StoreIntoModuleCache:
      return interest2.kind === InterestKind.StoreIntoModuleCache && interest.value === interest2.value;
    case InterestKind.ModuleCacheHandedOn:
      return interest2.kind === InterestKind.ModuleCacheHandedOn && interest.value === interest2.value;
    case InterestKind.LoadByUnknownName:
      return interest2.kind === InterestKind.LoadByUnknownName;
    case InterestKind.NameReadFromLoadByUnknownName:
      return interest2.kind === InterestKind.NameReadFromLoadByUnknownName && interest.value === interest2.value;
    case InterestKind.LoadOfIsolatedCode:
      return interest2.kind === InterestKind.LoadOfIsolatedCode;
    case InterestKind.FileSpelled:
      return interest2.kind === InterestKind.FileSpelled && interest.value === interest2.value;
    case InterestKind.FileLeftToLoader:
      return interest2.kind === InterestKind.FileLeftToLoader && interest.value === interest2.value;
    case InterestKind.FileThatComputedNameMayAskFor:
      return interest2.kind === InterestKind.FileThatComputedNameMayAskFor && interest.value === interest2.value;
    case InterestKind.KnownMember:
      return interest2.kind === InterestKind.KnownMember && interest.value.equals(interest2.value);
    case InterestKind.KnownVariable:
      return interest2.kind === InterestKind.KnownVariable && interest.value.equals(interest2.value);
    case InterestKind.Lookup:
      return interest2.kind === InterestKind.Lookup && interest.value.equals(interest2.value);
    case InterestKind.HandedOnObject:
      return interest2.kind === InterestKind.HandedOnObject && interest.value.equals(interest2.value);
    case InterestKind.Piece:
      return interest2.kind === InterestKind.Piece && interest.value === interest2.value;
    case InterestKind.StoreOfLoaderFunction:
      return (
        interest2.kind === InterestKind.StoreOfLoaderFunction &&
        (interest.value === null || interest2.value === null
          ? interest.value === null && interest2.value === null
          : interest.value[0] === interest2.value[0] && interest.value[1] === interest2.value[1])
      );
  }
}

export function exportedItemEq(self: ExportedItem, other: ExportedItem): boolean {
  return equalsExportedItem(self, other);
}

function interestEq(self: Interest, other: Interest): boolean {
  return equalsInterest(self, other);
}

export class ProgramReachInput implements Value {
  constructor(
    readonly files: Files,
    public sources: Pinned<Sources>,
    readonly graph: ModuleGraph,
    readonly knownHelpers: Pinned<KnownHelpers>,
    readonly removable: RemovableOptions,
    readonly countsExecutions: boolean,
    readonly anyFileIsNamedAtRunTime: boolean,
    readonly filesAreNamedOutOfSight: boolean,
    readonly admitsInspector: boolean,
    readonly isolatesCodeFromDisk: boolean,
    readonly mocksAnyModule: boolean,
    /** Not a test run. */
    readonly makesExecutable: boolean,
    readonly filesStartedByRunner: Lasting<FileId[]>,
    /** Sorted. What these files import runs, though its package declares no side effects. */
    readonly filesWithKeptImports: Lasting<FileId[]>,
    readonly startsOfWorkers: Lasting<[FileId, ExprId, FileId][]>,
    readonly beside: (a: () => void, b: () => void) => void,
  ) {}

  knownObjects(this: Pinned<ProgramReachInput>, known: Pinned<KnownMemberValues>): KnownObjects {
    return KnownObjects.new(this.files, this.graph, known);
  }
}

export const TOP_LEVEL: u32 = 0;

class Piece implements Value {
  constructor(
    readonly writtenAt: [u32, u32],
    public unit: u32,
    public enclosing: u32 | null,
  ) {}
}

function interestHash_91(self: Interest, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case InterestKind.Unit: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case InterestKind.Binding:
      self.value.hash2(state);
      return;
    case InterestKind.TestedBinding:
      self.value.hash2(state);
      return;
    case InterestKind.CalledBinding: {
      const { first: self0, second: self1 } = self;
      self0.hash2(state);
      moduleRefHash_40(self1, state);
      return;
    }
    case InterestKind.Evaluation: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
    case InterestKind.Require: {
      const { referrer: self0, target: self1 } = self;
      moduleRefHash_40(self0, state);
      moduleRefHash_40(self1, state);
      return;
    }
    case InterestKind.AnswerOfLoader: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
    case InterestKind.Request: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
    case InterestKind.Star: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.UsedImport: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.HandedOnNamespace: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
    case InterestKind.RequiredName: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case InterestKind.Export: {
      const { first: self0, second: self1 } = self;
      moduleRefHash_40(self0, state);
      u32Hash(self1, state);
      return;
    }
    case InterestKind.CalledExport: {
      const { first: self0, second: self1 } = self;
      moduleRefHash_40(self0, state);
      u32Hash(self1, state);
      return;
    }
    case InterestKind.BoundExport: {
      const { first: self0, second: self1 } = self;
      moduleRefHash_40(self0, state);
      u32Hash(self1, state);
      return;
    }
    case InterestKind.CalledBoundExport: {
      const { first: self0, second: self1 } = self;
      moduleRefHash_40(self0, state);
      u32Hash(self1, state);
      return;
    }
    case InterestKind.EveryExport: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
    case InterestKind.Name: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      moduleRefHash_40(self1, state);
      return;
    }
    case InterestKind.CalledName: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      moduleRefHash_40(self1, state);
      return;
    }
    case InterestKind.LinkedName: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      moduleRefHash_40(self1, state);
      return;
    }
    case InterestKind.ModuleObject: {
      const { first: self0, second: self1 } = self;
      moduleObjectOwnerHash(self0, state);
      moduleObjectUseHash(self1, state);
      return;
    }
    case InterestKind.DeletionFromModuleCache: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.StoreIntoModuleCache: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.ModuleCacheHandedOn: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.NameReadFromLoadByUnknownName: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.FileSpelled: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.FileLeftToLoader: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.FileThatComputedNameMayAskFor: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case InterestKind.KnownMember:
      self.value.hash2(state);
      return;
    case InterestKind.KnownVariable:
      self.value.hash2(state);
      return;
    case InterestKind.Lookup:
      self.value.hash2(state);
      return;
    case InterestKind.HandedOnObject:
      self.value.hash2(state);
      return;
    case InterestKind.Piece: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case InterestKind.StoreOfLoaderFunction: {
      const self0 = self.value;
      state.writeIsize(bitOf(self0 !== null));
      if (self0 !== null) {
        u32Hash(self0[0], state);
        loaderHookHash(self0[1], state);
      }
      return;
    }
    default:
      return;
  }
}

export const enum InterestKind {
  Unit,
  Binding,
  TestedBinding,
  CalledBinding,
  Evaluation,
  Require,
  AnswerOfLoader,
  Request,
  Star,
  UsedImport,
  HandedOnNamespace,
  RequiredName,
  Export,
  CalledExport,
  BoundExport,
  CalledBoundExport,
  EveryExport,
  Name,
  CalledName,
  LinkedName,
  ModuleObject,
  EntryOfModuleCache,
  DeletionFromModuleCache,
  StoreIntoModuleCache,
  ModuleCacheHandedOn,
  LoadByUnknownName,
  NameReadFromLoadByUnknownName,
  LoadOfIsolatedCode,
  FileSpelled,
  FileLeftToLoader,
  FileThatComputedNameMayAskFor,
  KnownMember,
  KnownVariable,
  Lookup,
  HandedOnObject,
  Piece,
  StoreOfLoaderFunction,
}
export type Interest =
  | { readonly kind: InterestKind.Unit; readonly value: u32 }
  | { readonly kind: InterestKind.Binding; readonly value: Sym }
  | { readonly kind: InterestKind.TestedBinding; readonly value: Sym }
  | { readonly kind: InterestKind.CalledBinding; readonly first: Sym; readonly second: ModuleRef }
  | { readonly kind: InterestKind.Evaluation; readonly value: ModuleRef }
  | { readonly kind: InterestKind.Require; readonly referrer: ModuleRef; readonly target: ModuleRef }
  | { readonly kind: InterestKind.AnswerOfLoader; readonly value: ModuleRef }
  | { readonly kind: InterestKind.Request; readonly value: ModuleRef }
  | { readonly kind: InterestKind.Star; readonly value: FileId }
  | { readonly kind: InterestKind.UsedImport; readonly value: FileId }
  | { readonly kind: InterestKind.HandedOnNamespace; readonly value: ModuleRef }
  | { readonly kind: InterestKind.RequiredName; readonly first: FileId; readonly second: SemaAtom }
  | { readonly kind: InterestKind.Export; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: InterestKind.CalledExport; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: InterestKind.BoundExport; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: InterestKind.CalledBoundExport; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: InterestKind.EveryExport; readonly value: ModuleRef }
  | { readonly kind: InterestKind.Name; readonly first: SyntheticExportId; readonly second: ModuleRef }
  | { readonly kind: InterestKind.CalledName; readonly first: SyntheticExportId; readonly second: ModuleRef }
  | { readonly kind: InterestKind.LinkedName; readonly first: SyntheticExportId; readonly second: ModuleRef }
  | { readonly kind: InterestKind.ModuleObject; readonly first: ModuleObjectOwner; readonly second: ModuleObjectUse }
  | { readonly kind: InterestKind.EntryOfModuleCache }
  | { readonly kind: InterestKind.DeletionFromModuleCache; readonly value: ExprId }
  | { readonly kind: InterestKind.StoreIntoModuleCache; readonly value: ExprId }
  | { readonly kind: InterestKind.ModuleCacheHandedOn; readonly value: ExprId }
  | { readonly kind: InterestKind.LoadByUnknownName }
  | { readonly kind: InterestKind.NameReadFromLoadByUnknownName; readonly value: SemaAtom }
  | { readonly kind: InterestKind.LoadOfIsolatedCode }
  | { readonly kind: InterestKind.FileSpelled; readonly value: FileId }
  | { readonly kind: InterestKind.FileLeftToLoader; readonly value: FileId }
  | { readonly kind: InterestKind.FileThatComputedNameMayAskFor; readonly value: FileId }
  | { readonly kind: InterestKind.KnownMember; readonly value: Sym }
  | { readonly kind: InterestKind.KnownVariable; readonly value: Sym }
  | { readonly kind: InterestKind.Lookup; readonly value: Sym }
  | { readonly kind: InterestKind.HandedOnObject; readonly value: Sym }
  | { readonly kind: InterestKind.Piece; readonly value: u32 }
  | { readonly kind: InterestKind.StoreOfLoaderFunction; readonly value: [ExprId, LoaderHook] | null };

function loaderHookHash(self: LoaderHook, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

const enum LoaderHook {
  ResolveFilename,
  Require,
}

function loaderHookFind(builtin: BuiltinId): LoaderHook | null {
  "use inline";
  const builtin2 = canonicalId(builtin);
  if (builtin2 === BuiltinId.NodeModule_resolveFilename) return LoaderHook.ResolveFilename;
  return (builtin2 as BuiltinId) === BuiltinId.NodeModulePrototypeRequire ? LoaderHook.Require : null;
}

export function loaderHookName(self: LoaderHook): Bytes {
  "use inline";
  if (self === LoaderHook.ResolveFilename) return letters("Module._resolveFilename");
  return letters("Module.prototype.require");
}

class ReplacedLoaderHook implements Value {
  constructor(
    readonly file: FileId,
    readonly assignment: ExprId,
    readonly hook: LoaderHook,
  ) {}
}

function isLoaderFunction(builtin: BuiltinId): boolean {
  const builtin2 = canonicalId(builtin);
  const id = lookupEntry(builtin2).holder;
  const holder = id !== null ? canonicalId(id) : null;
  return builtin2 === BuiltinId.NodeModulePrototypeRequire || holder === BuiltinId.NodeModule;
}

const enum PartKind {
  Bodies,
  Declarator,
  Class,
  Statement,
  InnerModule,
}
type Part =
  | { readonly kind: PartKind.Bodies }
  | { readonly kind: PartKind.Declarator; readonly value: VarDeclId }
  | { readonly kind: PartKind.Class; readonly value: ClassId }
  | { readonly kind: PartKind.Statement; readonly value: StmtId }
  | { readonly kind: PartKind.InnerModule; readonly value: u32 };

class ModuleUnits implements Value {
  readonly isEveryExportReachedAt: Inline<Lasting<boolean[]>, 1>;

  get isEveryExportReached(): boolean {
    return this.isEveryExportReachedAt[0];
  }

  set isEveryExportReached(x: boolean) {
    this.isEveryExportReachedAt[0] = x;
  }

  readonly isObjectShownAt: Inline<Lasting<boolean[]>, 1>;

  get isObjectShown(): boolean {
    return this.isObjectShownAt[0];
  }

  set isObjectShown(x: boolean) {
    this.isObjectShownAt[0] = x;
  }

  constructor(
    readonly module: ModuleRef,
    readonly body: u32,
    readonly stores: Inline<Pinned<HashMap<SemaAtom, Pinned<Vec<u32>>, typeof AtomOfU32>>>,
    readonly partsOfObject: Inline<Pinned<Vec<u32>>>,
    isEveryExportReached: boolean,
    isObjectShown: boolean,
  ) {
    this.isEveryExportReachedAt = [isEveryExportReached];
    this.isObjectShownAt = [isObjectShown];
  }

  static new(module: ModuleRef, body: u32): Pinned<ModuleUnits> {
    "use inline";
    return new ModuleUnits(
      module,
      body,
      /* stores */ HashMap.default2(AtomOfU32),
      /* partsOfObject */ new Vec<u32>(),
      /* isEveryExportReached */ false,
      /* isObjectShown */ false,
    );
  }
}

class Unit implements Value {
  constructor(
    readonly functions: Inline<Pinned<Vec<FnId>>>,
    readonly part: Part,
    public regionAround: u32,
    public classChecks: [ClassId, Pinned<ClassChecks>] | null,
    public isClass: boolean,
    public mayTestInstancesItself: boolean,
  ) {}
}

export class FileUnits implements Value {
  readonly keepsModuleObjectAt: Inline<Lasting<boolean[]>, 1>;

  get keepsModuleObject(): boolean {
    return this.keepsModuleObjectAt[0];
  }

  set keepsModuleObject(x: boolean) {
    this.keepsModuleObjectAt[0] = x;
  }

  readonly hasObjectMadeByRequireAt: Inline<Lasting<boolean[]>, 1>;

  get hasObjectMadeByRequire(): boolean {
    return this.hasObjectMadeByRequireAt[0];
  }

  set hasObjectMadeByRequire(x: boolean) {
    this.hasObjectMadeByRequireAt[0] = x;
  }

  readonly thisPositionsAt: Inline<Lasting<(ThisPositions | null)[]>, 1>;

  get thisPositions(): ThisPositions | null {
    return this.thisPositionsAt[0];
  }

  set thisPositions(x: ThisPositions | null) {
    this.thisPositionsAt[0] = x;
  }

  constructor(
    readonly units: Inline<Pinned<Vec<Pinned<Unit>>>>,
    readonly unitOfSymbol: Inline<Pinned<HashMap<SymbolId, u32, typeof OfSymbolId>>>,
    readonly unitOfFunction: Inline<Pinned<HashMap<FnId, u32, typeof OfFnId>>>,
    readonly unitOfClass: Inline<Pinned<HashMap<ClassId, u32, typeof OfClassId>>>,
    readonly unitOfInnerName: Inline<Pinned<HashMap<SymbolId, u32, typeof OfSymbolId>>>,
    readonly enumOfUnit: Inline<Pinned<HashMap<u32, SymbolId, typeof ManualsOfU32>>>,
    readonly interests: Inline<Pinned<Vec<Pinned<Vec<Interest>>>>>,
    readonly starTargets: Inline<Pinned<Vec<FileId>>>,
    readonly statementsWithElements: Inline<Pinned<Vec<[u32, ModuleRef]>>>,
    readonly classExpressionsInParts: Inline<Pinned<Vec<[u32, ClassId]>>>,
    readonly loadedByCalls: Inline<Pinned<Vec<FileId>>>,
    readonly isRegionReached: Inline<Pinned<Vec<boolean>>>,
    readonly modules: Inline<Pinned<Vec<Pinned<ModuleUnits>>>>,
    readonly innerModules: Inline<Pinned<HashMap<FnId, u32, typeof OfFnId>>>,
    keepsModuleObject: boolean,
    hasObjectMadeByRequire: boolean,
    thisPositions: ThisPositions | null,
  ) {
    this.keepsModuleObjectAt = [keepsModuleObject];
    this.hasObjectMadeByRequireAt = [hasObjectMadeByRequire];
    this.thisPositionsAt = [thisPositions];
  }

  moved(): FileUnits {
    return new FileUnits(
      this.units.moved(),
      this.unitOfSymbol.moved(),
      this.unitOfFunction.moved(),
      this.unitOfClass.moved(),
      this.unitOfInnerName.moved(),
      this.enumOfUnit.moved(),
      this.interests.moved(),
      this.starTargets.moved(),
      this.statementsWithElements.moved(),
      this.classExpressionsInParts.moved(),
      this.loadedByCalls.moved(),
      this.isRegionReached.moved(),
      this.modules.moved(),
      this.innerModules.moved(),
      this.keepsModuleObject,
      this.hasObjectMadeByRequire,
      this.thisPositions,
    );
  }

  static default(): Pinned<FileUnits> {
    return new FileUnits(
      /* units */ new Vec<Pinned<Unit>>(),
      /* unitOfSymbol */ HashMap.default2(OfSymbolId),
      /* unitOfFunction */ HashMap.default2(OfFnId),
      /* unitOfClass */ HashMap.default2(OfClassId),
      /* unitOfInnerName */ HashMap.default2(OfSymbolId),
      /* enumOfUnit */ HashMap.default2(ManualsOfU32),
      /* interests */ new Vec<Pinned<Vec<Interest>>>(),
      /* starTargets */ new Vec<u32>(),
      /* statementsWithElements */ new Vec<[u32, ModuleRef]>(),
      /* classExpressionsInParts */ new Vec<[u32, u32]>(),
      /* loadedByCalls */ new Vec<u32>(),
      /* isRegionReached */ new Vec<boolean>(),
      /* modules */ new Vec<Pinned<ModuleUnits>>(),
      /* innerModules */ HashMap.default2(OfFnId),
      /* keepsModuleObject */ false,
      /* hasObjectMadeByRequire */ false,
      /* thisPositions */ null,
    );
  }

  findUnit(this: Pinned<FileUnits>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): u32 | null {
    const finish = this.unitOfSymbol.lookUp(symbol);
    const named: u32 | null = finish !== undefined ? finish : this.unitOfInnerName.get(symbol);
    if (named !== null) return named;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    let unit: u32 | null;
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Function: {
        const function_ = bindingInitializer.value;
        unit = this.unitOfFunction.get(function_);
        break;
      }
      case BindingInitializerKind.Expression: {
        const initializer = bindingInitializer.value;
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
        if (kind.kind === ExprKindTag.Fn) {
          const function_ = kind.value;
          unit = this.unitOfFunction.get(function_);
        } else if (kind.kind === ExprKindTag.Class) {
          const class_ = kind.value;
          unit = this.unitOfClass.get(class_);
        } else {
          unit = null;
        }
        break;
      }
      case BindingInitializerKind.Class: {
        const class_ = bindingInitializer.value;
        unit = this.unitOfClass.get(class_);
        break;
      }
      default:
        unit = null;
    }
    return unit;
  }

  findModuleWithBody(this: Pinned<FileUnits>, region: u32): usize | null {
    const part = region >= 1 ? this.units.room[region - 1].part : null;
    if (part === null) return 0;
    if (part !== null && part.kind === PartKind.InnerModule) return part.value;
    return null;
  }
}

function findStableFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): FnId | null {
  if (!bound.isStableBinding(symbol)) return null;
  return bindingInitializerFunction(bound.bindingInitializer(hir, symbol), hir);
}

function findClassInVariable(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, variable: SymbolId): ClassId | null {
  const bindingInitializer = bound.bindingInitializer(hir, variable);
  if (bindingInitializer.kind === BindingInitializerKind.Class) return bindingInitializer.value;
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const initializer = bindingInitializer.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
    if (kind.kind === ExprKindTag.Class) return kind.value;
    return null;
  }
  return null;
}

function mayTestInstancesItself(hir: Pinned<FileInInArena>, class_: ClassId): boolean {
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const all: Pinned<Vec<MemberId>> = new Vec<u32>();
  all.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) all.push(memberIdFrom(i));
  let left = all.all();
  if (!exprIdIsNone(hir.classes[class_].extends_)) return true;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const member = hir.members[item];
    if ((member.flags & FLAGS_STATIC) !== 0 && member.key.kind === PropKeyKind.Computed) {
      found = true;
      break;
    }
  }
  return found;
}

function moduleOfView(view: PlanView): ModuleRef {
  return view.value;
}

export function moduleWithCode(module: ModuleRef): ModuleRef {
  "use inline";
  if (module.kind === ModuleRefKind.Facade) {
    const file = module.value;
    return { kind: ModuleRefKind.File, value: file };
  }
  return module;
}

function findModuleImportedFrom(input: Pinned<ProgramReachInput>, file: FileId, symbol: SymbolId): ModuleRef | null {
  const decls = input.files.bound(file).symbol(symbol).decls;
  let import_: ImportId;
  if (decls.length === 1 && (decls[0].kind === DeclKind.ImportDefault || decls[0].kind === DeclKind.ImportNamespace)) {
    const import2 = getValueOfDecl(decls[0]);
    import_ = import2;
  } else {
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportSpec) {
      const specifier = item.value;
      import_ = input.files.hir(file).importSpecs[specifier].import_;
    } else {
      return null;
    }
  }
  const siteAnswer = moduleGraphFindSiteAnswer(input.graph, file, { kind: ImportSiteKindTag.Import, value: import_ });
  if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module) {
    const module = siteAnswer.value;
    return module;
  }
  return null;
}

export function isOnlyRead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, member: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(member);
  if (parentOfExpr.kind !== ParentKind.Expr) return true;
  const parent = parentOfExpr.value;
  const kind = hir.exprs[parent].kind;
  if (kind.kind === ExprKindTag.Assign) return kind.target !== member;
  if (kind.kind === ExprKindTag.Unary) {
    switch (kind.op) {
      case UnOp.Delete:
      case UnOp.PreInc:
      case UnOp.PreDec:
      case UnOp.PostInc:
      case UnOp.PostDec:
        return false;
      default:
        return true;
    }
  } else {
    return true;
  }
}

export function findParentPastCasts(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, node: ExprId): [ExprId, Parent] {
  for (;;) {
    const parent = bound.parentOfExpr(node);
    if (parent.kind === ParentKind.Expr) {
      const parent2 = parent.value;
      const kind = hir.exprs[parent2].kind;
      if (
        kind.kind === ExprKindTag.As ||
        kind.kind === ExprKindTag.Satisfies ||
        kind.kind === ExprKindTag.AsConst ||
        kind.kind === ExprKindTag.NonNull
      ) {
        node = parent2;
        continue;
      }
    }
    return [node, parent];
  }
}

export class FileScan implements Value {
  constructor(
    readonly input: Pinned<ProgramReachInput>,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly units: Inline<Pinned<FileUnits>>,
    readonly pieces: Inline<Pinned<Vec<Pinned<Piece>>>>,
    readonly sites: Inline<Pinned<Vec<[ExprId, ModuleRef]>>>,
    public region: u32,
    public module: u32,
    readonly knownMembers: Inline<Pinned<KnownMemberValues>>,
    readonly unitsReachedTogether: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly unitsPlacedByText: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly unitsOfPrivateNames: Inline<Pinned<HashMap<PrivateNameId, u32, typeof OfPrivateNameId>>>,
    readonly unitsOfReferences: Inline<Pinned<Vec<u32>>>,
    readonly references: Inline<Pinned<ReferencesOfFile>>,
    readonly hasCompiledComponents: boolean,
  ) {}

  addImportsOfElements(this: Pinned<FileScan>): void {
    const graph = this.input.graph;
    const all: Lasting<ImportSiteKind[]> = [{ kind: ImportSiteKindTag.JsxRuntime }, { kind: ImportSiteKindTag.JsxPackage }];
    for (const site of all) {
      const bindings = moduleGraphJsxBindings(graph, this.file);
      const interests = pinned(new Vec<Interest>(160));
      for (const binding of bindings) {
        const import_ = binding[0];
        if (!equalsImportSiteKind(jsxImportSiteKind(import_), site)) continue;
        const interestInImport = this.interestInImport(binding[1], null, null);
        if (interestInImport === null) continue;
        interests.push(interestInImport);
      }
      const target = this.findModuleAskedForElementsAlone(site);
      let dropped: [ModuleRef, Pinned<Vec<u32>>] | null;
      if (target !== null) {
        const f = (target: ModuleRef): [ModuleRef, Pinned<Vec<u32>>] | null => {
          const statements = this.findStatementsDroppedWithElements(site);
          if (statements === null) return null;
          return [target, statements];
        };
        dropped = f(target);
      } else {
        dropped = null;
      }
      if (dropped === null) {
        this.units.interests.room[TOP_LEVEL].add(interests.all());
        continue;
      }
      const [droppedTarget, statements] = dropped;
      const request: Interest = { kind: InterestKind.Request, value: droppedTarget };
      this.units.interests.room[TOP_LEVEL].retain(given => !equalsInterest(given, request));
      for (const statement of statements.all()) {
        const ofStatement = this.units.interests.room[statement];
        ofStatement.add(interests.all());
        if (runsWhenImported(graph, droppedTarget)) ofStatement.push(request);
        this.units.statementsWithElements.push([statement, droppedTarget]);
      }
    }
  }

  collectFunctionUnits(this: Pinned<FileScan>, hasDecorators: boolean): void {
    const { hir, bound } = this;
    const placesOfSeveral = this.findPlacesOfSeveralFunctions();
    if (!hasDecorators) {
      const end = hir.classes.length;
      for (let class_ = 0; class_ < end; class_++) this.addUnitsOfClass(class_, placesOfSeveral);
    }
    const all = bound.runtime.annexBFunctions();
    const set = pinned(HashSet.default2<FnId, typeof OfFnId>(OfFnId));
    for (const item of all) set.insert(item.function_);
    const end = hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      const func = hir.fns[function_];
      if (!hasBody(func) || (func.flags & FLAGS_AMBIENT) !== 0) continue;
      if (this.units.unitOfFunction.has(function_)) continue;
      if (this.units.innerModules.has(function_)) continue;
      const placeOfFunction = this.findPlaceOfFunction(function_);
      let holds: boolean;
      if (placeOfFunction !== null) {
        holds = placesOfSeveral.has(placeOfFunction);
      } else {
        holds = false;
      }
      if (holds) continue;
      const owner = bound.fns[function_].owner;
      switch (owner.kind) {
        case FnOwnerKind.Stmt: {
          const statement = owner.value;
          if (!set.has(function_)) {
            this.addDeclaredFunction(function_, statement);
            break;
          }
          break;
        }
        case FnOwnerKind.Expr: {
          const expression = owner.value;
          this.addFunctionExpression(function_, expression);
          break;
        }
        case FnOwnerKind.None:
        case FnOwnerKind.Member:
        case FnOwnerKind.Type:
          break;
      }
    }
  }

  findModuleAskedForElementsAlone(this: Pinned<FileScan>, site: ImportSiteKind): ModuleRef | null {
    const graph = this.input.graph;
    const file = this.file;
    if (
      this.input.removable.hasNoBundle ||
      moduleGraphKind(graph, file) !== ModuleKind.SourceText ||
      moduleGraphLoadFailure(graph, file) !== null
    )
      return null;
    const answerOf2 = (site: ImportSiteKind): ModuleRef | null => {
      const siteAnswer = moduleGraphFindSiteAnswer(graph, file, site);
      if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module) {
        const module = siteAnswer.value;
        return module;
      }
      return null;
    };
    const target = answerOf2(site);
    if (target === null) return null;
    const all = filesAnalysis(this.input.files, file).importSites;
    let found: boolean = false;
    for (const item of all) {
      const kind2 = item.kind;
      let isStatement: boolean;
      switch (kind2.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
          isStatement = true;
          break;
        default:
          isStatement = false;
      }
      if (isStatement && !equalsImportSiteKind(item.kind, site)) {
        const answer = answerOf2(item.kind);
        if (answer !== null && equalsModuleRef(answer, target)) {
          found = true;
          break;
        }
      }
    }
    const names = moduleGraphRequiredNames(graph, file);
    const linkWouldMissName =
      target.kind !== ModuleRefKind.External && names.some(x => equalsModuleRef(x.module, target) && !this.hasFound(x));
    return !found && !linkWouldMissName ? target : null;
  }

  findPlaceOfFunction(this: Pinned<FileScan>, function_: FnId): [u32, u32] | null {
    const hir = this.hir;
    const owner = this.bound.fns[function_].owner;
    switch (owner.kind) {
      case FnOwnerKind.Expr: {
        const expression = owner.value;
        return [hir.exprs[expression].pos, hir.exprs[expression].end];
      }
      case FnOwnerKind.Stmt: {
        const statement = owner.value;
        return [hir.stmts[statement].loc.pos, hir.stmts[statement].loc.end];
      }
      case FnOwnerKind.Member: {
        const member = owner.value;
        return [hir.members[member].loc.pos, hir.members[member].loc.end];
      }
      case FnOwnerKind.None:
      case FnOwnerKind.Type:
        return null;
    }
  }

  findPlacesOfSeveralFunctions(this: Pinned<FileScan>): Pinned<HashSet<[u32, u32], typeof OfU32AndU323>> {
    const places = pinned(HashSet.default2<[u32, u32], typeof OfU32AndU323>(OfU32AndU323));
    const end = this.hir.fns.length;
    const set = pinned(HashSet.default2<[u32, u32], typeof OfU32AndU323>(OfU32AndU323));
    for (let value = 0; value < end; value++) {
      const place = this.findPlaceOfFunction(value);
      if (place === null) continue;
      if (places.insert(place)) continue;
      set.insert(place);
    }
    return set;
  }

  placeUnits(this: Pinned<FileScan>): void {
    const all = this.unitsPlacedByText.taken().all();
    for (const [unit, position] of all) {
      const functions = this.units.units.room[unit].functions;
      const function_ = functions.length > 0 ? functions.room[0] : null;
      const fnOwner = function_ !== null ? this.bound.fns[function_].owner : null;
      const parent: Parent =
        fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr && this.hasCompiledComponents
          ? this.bound.parentOfExpr(fnOwner.value)
          : fnOwner !== null && fnOwner.kind === FnOwnerKind.Stmt && this.hasCompiledComponents
            ? this.bound.parentOfStmt(fnOwner.value)
            : { kind: ParentKind.None };
      const around = this.regionBelow(parent, position, unit);
      this.units.units.room[unit].regionAround = around;
    }
  }

  findStatementsDroppedWithElements(this: Pinned<FileScan>, site: ImportSiteKind): Pinned<Vec<u32>> | null {
    const { hir, bound } = this;
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    const compiledModule = filesCompiled(this.input.files, this.file);
    if (compiledModule === null) return null;
    const mode = compiledModule.jsxMode;
    const statements = pinned(new Vec<u32>(64));
    const end = this.hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      if (kind.kind !== ExprKindTag.Jsx) continue;
      const element = kind.value;
      if (bound.parentOfExpr(expression).kind === ParentKind.None || decisions.isDeadExpr(expression)) continue;
      const modeJsxCallee = jsxCallee(hir, mode, element);
      const callee = modeJsxCallee.kind === JsxCalleeKind.Import ? modeJsxCallee.value : null;
      const list = hir.jsx;
      const fragment: JsxImport | null = exprIdIsNone((list !== null ? list.all() : [])[element].tag) ? JsxImport.Fragment : null;
      const all: Lasting<JsxImport[]> = callee !== null ? [callee] : [];
      const jsxImports: Lasting<JsxImport[]> = fragment !== null ? [fragment] : [];
      let found: boolean = false;
      outer2: {
        for (const item of all) {
          if (equalsImportSiteKind(jsxImportSiteKind(item), site)) {
            found = true;
            break outer2;
          }
        }
        for (const jsxImport of jsxImports) {
          if (equalsImportSiteKind(jsxImportSiteKind(jsxImport), site)) {
            found = true;
            break outer2;
          }
        }
      }
      if (!found) continue;
      const lastPosition = Math.max(hir.exprs[expression].end - 1, 0);
      const statement = this.regionBelowBody(this.regionOutside(lastPosition, null));
      if (statement === TOP_LEVEL) return null;
      if (!statements.all().includes(statement)) statements.push(statement);
    }
    const isDropped = statements.length !== 0 && !this.mayBundlerKeepAny(statements.all());
    return isDropped ? statements : null;
  }

  addFunction(this: Pinned<FileScan>, function_: FnId, writtenAt: [u32, u32], around: u32 | null): u32 {
    const part: Part = { kind: PartKind.Bodies };
    const fnIds = pinned(new Vec<u32>(64));
    fnIds.push(function_);
    const unit = this.addUnit(part, fnIds);
    this.units.unitOfFunction.insert(function_, unit);
    if (around !== null) this.units.units.room[unit].regionAround = around;
    else this.unitsPlacedByText.push([unit, writtenAt[0]]);
    this.addPiece(writtenAt, unit);
    return unit;
  }

  findUnitOfPrivateName(this: Pinned<FileScan>, name: PrivateNameId): u32 | null {
    return this.unitsOfPrivateNames.get(name);
  }

  findVariableInitializedWith(this: Pinned<FileScan>, value: ExprId): SymbolId | null {
    const parent = this.findParent(value);
    if (parent[1].kind !== ParentKind.VarInit) return null;
    const declaration = getValueOfParent(parent[1]);
    const node = this.hir.varDecls[declaration];
    const kind = node.kind;
    const isPlain2 =
      (kind === VarKind.Var || kind === VarKind.Let || kind === VarKind.Const) &&
      this.hir.pats[node.pat].kind.kind === PatKindTag.Ident &&
      (node.flags & FLAGS_AMBIENT) === 0;
    const symbol = this.bound.staticInitializedSymbol(node.pat);
    return symbol !== null && isPlain2 && this.isStable(symbol) ? symbol : null;
  }

  isInVariableAlone(this: Pinned<FileScan>, symbol: SymbolId): boolean {
    "use inline";
    return this.isStable(symbol) && this.bound.exportedValue(symbol) === symbol;
  }

  mayBundlerKeepAny(this: Pinned<FileScan>, statements: Lasting<u32[]>): boolean {
    const { hir, bound, units } = this;
    const regionCount = units.units.length + 1;
    const statementOf = pinned(new Vec<u32>());
    statementOf.reserve(regionCount);
    for (let i = 0; i < regionCount; i++) statementOf.push(this.regionBelowBody(i));
    const range = hir.body.range();
    const ids = hir.ids;
    const [from, to] = range;
    const set = pinned(HashSet.default2<FnId, typeof OfFnId>(OfFnId));
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(ids[i]);
      const kind = hir.stmts[statement].kind;
      const fnId = kind.kind === StmtKindTag.Fn ? kind.value : null;
      if (fnId === null) continue;
      set.insert(fnId);
    }
    const stays = pinned(vecOf(filled(regionCount, false)));
    stays.room[TOP_LEVEL] = true;
    const units2 = units.units.all();
    const count = units2.length;
    for (let i = 0; i < count; i++) {
      const region = 1 + i;
      const unit = units2[i];
      let goesUnlessNamed = unit.classChecks === null;
      if (goesUnlessNamed) {
        const part = unit.part;
        let holds: boolean;
        switch (part.kind) {
          case PartKind.Declarator:
          case PartKind.Class:
            holds = true;
            break;
          case PartKind.Statement: {
            const statement = part.value;
            if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) holds = true;
            else holds = false;
            break;
          }
          case PartKind.Bodies:
            done: {
              if (unit.functions.length === 1) {
                const fnId = unit.functions.room[0];
                if (set.has(fnId)) {
                  holds = true;
                  break done;
                }
              }
              holds = false;
            }
            break;
          case PartKind.InnerModule:
            holds = false;
            break;
        }
        goesUnlessNamed = holds;
      }
      if (statementOf.room[region] === region >>> 0 && (unit.regionAround !== TOP_LEVEL || !goesUnlessNamed)) stays.room[region] = true;
    }
    for (const export_ of moduleGraphExports(this.input.graph, this.file)) {
      const binding = export_.binding;
      if (binding.kind === ExportBindingKind.Variable) {
        const defined = binding.value;
        if (defined.file === this.file) {
          const unit = units.findUnit(hir, bound, defined.id);
          if (unit !== null) stays.room[statementOf.room[unit + 1]] = true;
        }
      }
    }
    const isKept = (stays: Lasting<boolean[]>): boolean => statements.some(x => stays[x]);
    if (isKept(stays.all())) return true;
    const names = pinned(new Vec<[u32, u32]>());
    const interests = units.interests.all();
    for (let region = 0; region < interests.length; region++) {
      const interests2 = interests[region];
      for (const item of interests2.all()) {
        const unitNamedBy = this.findUnitNamedBy(item);
        if (unitNamedBy === null) continue;
        names.push([statementOf.room[region], statementOf.room[unitNamedBy + 1]]);
      }
    }
    sharedSortUnstable3<u32, u32>(names.all());
    names.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    const pending = pinned(new Vec<u32>());
    for (let item = 0; item < regionCount; item++) {
      if (!stays.room[item]) continue;
      pending.push(item);
    }
    while (pending.length > 0) {
      const naming = pending.pop();
      const first = partitionPoint(names.room, 0, names.length, ([givenFrom]) => {
        return givenFrom < naming;
      });
      for (let i = first; i < names.length; i++) {
        const name = names.room[i];
        if (name[0] !== naming) break;
        const statement = name[1];
        const old = stays.room[statement];
        stays.room[statement] = true;
        if (!old) pending.push(statement);
      }
    }
    return isKept(stays.all());
  }

  findVariableOfClass(this: Pinned<FileScan>, class_: ClassId): SymbolId | null {
    const item = this.bound.classOwner[class_];
    if (item.kind === ClassOwnerKind.Stmt) {
      const symbol = this.bound.declaredSymbol({ kind: DeclKind.Class, value: class_ });
      return this.isInVariableAlone(symbol) ? symbol : null;
    }
    const expression = item.value;
    return this.findVariableInitializedWith(expression);
  }

  findPrivateNameOfFunction(this: Pinned<FileScan>, member: MemberId): PrivateNameId | null {
    const hir = this.hir;
    const node = this.hir.members[member];
    if (fnIdIsNone(node.func) || !hasBody(hir.fns[node.func])) return null;
    const kind = node.kind;
    const memberKey = fileInRuntimeMemberKey(hir, member);
    if (
      (kind === HirMemberKind.Method || kind === HirMemberKind.Getter || kind === HirMemberKind.Setter) &&
      memberKey.kind === PropKeyKind.Private
    )
      return this.bound.privateNameOfMember(member);
    return null;
  }

  addUnitsOfClass(this: Pinned<FileScan>, class_: ClassId, placesOfSeveral: Pinned<HashSet<[u32, u32], typeof OfU32AndU323>>): void {
    const { hir, bound } = this;
    if ((hir.classes[class_].flags & FLAGS_AMBIENT) !== 0 || scopeIdIsNone(bound.classScope[class_])) return;
    if (!this.units.unitOfClass.has(class_)) {
      const variable = this.findVariableOfClass(class_);
      if (variable !== null) {
        if (!this.units.unitOfSymbol.has(variable)) {
          this.addClassUnit(class_);
          const unit = this.units.unitOfClass.lookUp(class_);
          if (unit !== undefined) {
            const position = hir.classes[class_].textStart;
            this.unitsPlacedByText.push([unit, position]);
          }
        }
      }
    }
    const finish = this.units.unitOfClass.lookUp(class_);
    const around = finish !== undefined ? (finish + 1) >>> 0 : null;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const name = this.findPrivateNameOfFunction(member);
      if (name === null) continue;
      const node = hir.members[member];
      const { pos: from2, end: to } = node.loc;
      if (placesOfSeveral.has([from2, to])) {
        continue;
      }
      const unit = this.findUnitOfPrivateName(name);
      if (unit !== null) {
        this.units.units.room[unit].functions.push(node.func);
        this.units.unitOfFunction.insert(node.func, unit);
        this.addPiece([from2, to], unit);
      } else {
        const unit = this.addFunction(node.func, [from2, to], around);
        this.unitsOfPrivateNames.insert(name, unit);
      }
    }
  }

  addDeclaredFunction(this: Pinned<FileScan>, function_: FnId, statement: StmtId): void {
    const symbol = this.bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
    const kind = this.hir.stmts[statement].kind;
    const isDeclaration = kind.kind === StmtKindTag.Fn && kind.value === function_;
    if (isDeclaration && this.isInVariableAlone(symbol)) {
      if (!this.units.unitOfSymbol.has(symbol)) {
        const writtenAt = this.hir.stmts[statement].loc;
        this.addFunction(function_, [writtenAt.pos, writtenAt.end], null);
      }
    }
  }

  findUnitNamedBy(this: Pinned<FileScan>, interest: Interest): u32 | null {
    switch (interest.kind) {
      case InterestKind.Unit:
        return interest.value;
      case InterestKind.Piece:
        return interest.value;
      case InterestKind.Binding: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.TestedBinding: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.CalledBinding: {
        const defined = interest.first;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.KnownMember: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.KnownVariable: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.Lookup: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
      case InterestKind.HandedOnObject: {
        const defined = interest.value;
        if (defined.file === this.file) return this.units.findUnit(this.hir, this.bound, defined.id);
        break;
      }
    }
    return null;
  }

  addFunctionExpression(this: Pinned<FileScan>, function_: FnId, expression: ExprId): void {
    const from = this.hir.exprs[expression].pos;
    const to = this.hir.exprs[expression].end;
    const variable = this.findVariableInitializedWith(expression);
    if (variable !== null) {
      if (!this.units.unitOfSymbol.has(variable)) {
        this.addFunction(function_, [from, to], null);
      }
    }
  }

  isOnlyCompared(this: Pinned<FileScan>, reference: ExprId, mayTestInstancesItself2: () => boolean): boolean {
    const parent2 = this.findParent(reference);
    if (parent2[1].kind !== ParentKind.Expr) return false;
    const outermost = parent2[0];
    const parent = getValueOfParent(parent2[1]);
    const kind = this.hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof) return kind.right === outermost && !mayTestInstancesItself2();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) return true;
    return false;
  }

  splitInterestOfHeritage(this: Pinned<FileScan>, reference: ExprId, interest: Interest): [u32, Interest | null] | null {
    const parent = this.findParent(reference);
    if (parent[1].kind !== ParentKind.ClassExtends) return null;
    const extending = getValueOfParent(parent[1]);
    const unit = this.units.unitOfClass.lookUp(extending);
    if (unit === undefined) return null;
    switch (interest.kind) {
      case InterestKind.Unit: {
        const extended = interest.value;
        const isClass = this.units.units.room[extended].isClass;
        return isClass ? [unit, null] : null;
      }
      case InterestKind.Binding: {
        const defined = interest.value;
        return [unit, { kind: InterestKind.TestedBinding, value: defined }];
      }
      case InterestKind.TestedBinding:
      case InterestKind.CalledBinding:
      case InterestKind.Evaluation:
      case InterestKind.Require:
      case InterestKind.AnswerOfLoader:
      case InterestKind.Request:
      case InterestKind.Star:
      case InterestKind.UsedImport:
      case InterestKind.HandedOnNamespace:
      case InterestKind.RequiredName:
      case InterestKind.Export:
      case InterestKind.CalledExport:
      case InterestKind.BoundExport:
      case InterestKind.CalledBoundExport:
      case InterestKind.EveryExport:
      case InterestKind.Name:
      case InterestKind.CalledName:
      case InterestKind.LinkedName:
      case InterestKind.ModuleObject:
      case InterestKind.EntryOfModuleCache:
      case InterestKind.DeletionFromModuleCache:
      case InterestKind.StoreIntoModuleCache:
      case InterestKind.ModuleCacheHandedOn:
      case InterestKind.LoadByUnknownName:
      case InterestKind.NameReadFromLoadByUnknownName:
      case InterestKind.LoadOfIsolatedCode:
      case InterestKind.FileSpelled:
      case InterestKind.FileLeftToLoader:
      case InterestKind.FileThatComputedNameMayAskFor:
      case InterestKind.KnownMember:
      case InterestKind.KnownVariable:
      case InterestKind.Lookup:
      case InterestKind.HandedOnObject:
      case InterestKind.Piece:
      case InterestKind.StoreOfLoaderFunction:
        return null;
    }
  }

  holdsCodeOf(this: Pinned<FileScan>, module: ModuleRef): boolean {
    let file: FileId;
    switch (module.kind) {
      case ModuleRefKind.File:
        file = module.value;
        break;
      case ModuleRefKind.Facade:
        file = module.value;
        break;
      case ModuleRefKind.Inner:
        file = module.file;
        break;
      case ModuleRefKind.Check:
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return false;
    }
    return file === this.file;
  }

  keepsDeclarationOfFile(this: Pinned<FileScan>, interest: Interest): boolean {
    let unit: u32;
    let defined: Sym;
    let export_: SyntheticExportId;
    let accessed: ModuleRef;
    arm3: {
      arm2: {
        arm: {
          switch (interest.kind) {
            case InterestKind.Unit:
              unit = interest.value;
              break arm;
            case InterestKind.Piece:
              unit = interest.value;
              break arm;
            case InterestKind.Binding:
              defined = interest.value;
              break arm2;
            case InterestKind.TestedBinding:
              defined = interest.value;
              break arm2;
            case InterestKind.CalledBinding:
              defined = interest.first;
              break arm2;
            case InterestKind.KnownMember:
              defined = interest.value;
              break arm2;
            case InterestKind.KnownVariable:
              defined = interest.value;
              break arm2;
            case InterestKind.Lookup:
              defined = interest.value;
              break arm2;
            case InterestKind.HandedOnObject:
              defined = interest.value;
              break arm2;
            case InterestKind.Name: {
              const { first: export2, second: accessed2 } = interest;
              export_ = export2;
              accessed = accessed2;
              break arm3;
            }
            case InterestKind.CalledName: {
              const { first: export2, second: accessed2 } = interest;
              export_ = export2;
              accessed = accessed2;
              break arm3;
            }
            case InterestKind.LinkedName: {
              const { first: export2, second: accessed2 } = interest;
              export_ = export2;
              accessed = accessed2;
              break arm3;
            }
            case InterestKind.Export: {
              const module = interest.first;
              return this.holdsCodeOf(module);
            }
            case InterestKind.CalledExport: {
              const module = interest.first;
              return this.holdsCodeOf(module);
            }
            case InterestKind.BoundExport: {
              const module = interest.first;
              return this.holdsCodeOf(module);
            }
            case InterestKind.CalledBoundExport: {
              const module = interest.first;
              return this.holdsCodeOf(module);
            }
            case InterestKind.EveryExport: {
              const module = interest.value;
              return this.holdsCodeOf(module);
            }
            case InterestKind.Evaluation:
            case InterestKind.Require:
            case InterestKind.AnswerOfLoader:
            case InterestKind.Request:
            case InterestKind.Star:
            case InterestKind.UsedImport:
            case InterestKind.HandedOnNamespace:
            case InterestKind.RequiredName:
            case InterestKind.ModuleObject:
            case InterestKind.EntryOfModuleCache:
            case InterestKind.DeletionFromModuleCache:
            case InterestKind.StoreIntoModuleCache:
            case InterestKind.ModuleCacheHandedOn:
            case InterestKind.LoadByUnknownName:
            case InterestKind.NameReadFromLoadByUnknownName:
            case InterestKind.LoadOfIsolatedCode:
            case InterestKind.FileSpelled:
            case InterestKind.FileLeftToLoader:
            case InterestKind.FileThatComputedNameMayAskFor:
            case InterestKind.StoreOfLoaderFunction:
              return false;
          }
          unreachable();
        }
        if (this.units.units.room[unit].part.kind === PartKind.Bodies) return false;
        return true;
      }
      return defined.file === this.file;
    }
    const owner = moduleGraphSyntheticExport(this.input.graph, export_).module;
    return this.holdsCodeOf(owner) || this.holdsCodeOf(accessed);
  }

  /** Whether the variables at the top of the module are no variables of the program. */
  closuresHoldVariablesOf(this: Pinned<FileScan>, module: ModuleRef): boolean {
    const graph = this.input.graph;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      const graphKind = moduleGraphKind(graph, file);
      if (graphKind === ModuleKind.CommonJs) return !graph.runsBodyOnce(module);
      if (graphKind === ModuleKind.SourceText) return graph.mayBeReevaluated(file);
      return false;
    }
    if (module.kind === ModuleRefKind.Inner) {
      const file = module.file;
      return !graph.runsBodyOnce(module) || this.closuresHoldVariablesOf({ kind: ModuleRefKind.File, value: file });
    }
    return false;
  }

  /** Whether the body makes nothing of the unit where nothing reaches it. */
  waitsInBody(this: Pinned<FileScan>, unit: Pinned<Unit>): boolean {
    if (unit.part.kind !== PartKind.Bodies) return true;
    if (unit.functions.length === 0) return false;
    const f = (function_: FnId): boolean => {
      const owner = this.bound.fns[function_].owner;
      if (owner.kind !== FnOwnerKind.Stmt) return false;
      const statement = owner.value;
      const parentOfStmt = this.bound.parentOfStmt(statement);
      if (parentOfStmt.kind === ParentKind.File) return true;
      if (parentOfStmt.kind === ParentKind.FnBody) {
        const body = parentOfStmt.value;
        return this.units.innerModules.has(body);
      }
      return false;
    };
    return f(unit.functions.room[0]);
  }

  /** The code that makes the outermost closure which holds a variable of the body. */
  regionBelowBody(this: Pinned<FileScan>, region: u32): u32 {
    while (region !== TOP_LEVEL) {
      const unit = this.units.units.room[region - 1];
      const around = unit.regionAround;
      const index = this.units.findModuleWithBody(around);
      if (index !== null) {
        const module = this.units.modules.room[index].module;
        if (this.closuresHoldVariablesOf(module) && !this.waitsInBody(unit)) return around;
        break;
      }
      region = around;
    }
    return region;
  }

  addPrivateNameOfAccess(this: Pinned<FileScan>, access: ExprId): void {
    const key = fileInMemberKey(this.hir, access);
    if (key !== null && key[1].kind === MemberKeyKind.PrivateName) {
      const name = this.bound.privateNameOfReference(access);
      if (name !== null) {
        const unit = this.findUnitOfPrivateName(name);
        if (unit !== null) this.addInterest(access, { kind: InterestKind.Unit, value: unit });
      }
    }
  }

  static new(input: Pinned<ProgramReachInput>, file: FileId): Pinned<FileScan> {
    const units = FileUnits.default();
    units.modules.push(ModuleUnits.new({ kind: ModuleRefKind.File, value: file }, TOP_LEVEL));
    const hir = input.files.hir(file);
    const bound = input.files.bound(file);
    const source = parsedSource(input.files, file);
    return new FileScan(
      input,
      file,
      hir,
      bound,
      units.moved(),
      /* pieces */ new Vec<Pinned<Piece>>(),
      /* sites */ new Vec<[u32, ModuleRef]>(),
      /* region */ TOP_LEVEL,
      /* module */ 0,
      /* knownMembers */ KnownMemberValues.default().moved(),
      /* unitsReachedTogether */ new Vec<[u32, u32]>(),
      /* unitsPlacedByText */ new Vec<[u32, u32]>(),
      /* unitsOfPrivateNames */ HashMap.default2(OfPrivateNameId),
      /* unitsOfReferences */ new Vec<u32>(),
      ReferencesOfFile.default().moved(),
      source !== null && source.hasCompiledComponents,
    );
  }

  findUnitOfReference(this: Pinned<FileScan>, symbol: SymbolId): u32 | null {
    const found = this.unitsOfReferences;
    if (found.length <= symbol) found.resize(symbol + 1, UNIT_NOT_ASKED);
    if (found.room[symbol] === UNIT_NOT_ASKED) {
      const unit = this.units.findUnit(this.hir, this.bound, symbol);
      found.room[symbol] = unit ?? NO_UNIT;
    }
    return found.room[symbol] !== NO_UNIT ? found.room[symbol] : null;
  }

  isStable(this: Pinned<FileScan>, symbol: SymbolId): boolean {
    return !symbolIdIsNone(symbol) && this.bound.isStableBinding(symbol);
  }

  addUnit(this: Pinned<FileScan>, part: Part, functions: Pinned<Vec<FnId>>): u32 {
    "use inline";
    const unit = this.units.units.length;
    this.units.units.push(
      new Unit(functions.moved(), part, this.region, /* classChecks */ null, /* isClass */ false, /* mayTestInstancesItself */ false),
    );
    return unit;
  }

  addPiece(this: Pinned<FileScan>, writtenAt: [u32, u32], unit: u32): void {
    this.pieces.push(new Piece(writtenAt, unit, null));
  }

  addFunctionUnit(this: Pinned<FileScan>, function_: FnId, writtenAt: [u32, u32]): void {
    const part: Part = { kind: PartKind.Bodies };
    const fnIds = pinned(new Vec<u32>(64));
    fnIds.push(function_);
    const unit = this.addUnit(part, fnIds);
    this.units.unitOfFunction.insert(function_, unit);
    this.addPiece(writtenAt, unit);
  }

  isNameOfOnePart(this: Pinned<FileScan>, symbol: SymbolId): boolean {
    if (!this.isStable(symbol)) return false;
    const declared = this.bound.symbol(symbol);
    const exported = declared.exportSymbol;
    return declared.decls.length === 1 && (symbolIdIsNone(exported) || this.bound.symbol(exported).decls.length === 1);
  }

  addPart(this: Pinned<FileScan>, part: Part, writtenAt: [u32, u32], symbols: Lasting<SymbolId[]>): u32 {
    const unit = this.addUnit(part, new Vec<u32>(64));
    this.addPiece(writtenAt, unit);
    for (const symbol of symbols) this.units.unitOfSymbol.insert(symbol, unit);
    return unit;
  }

  addPartWithClassChecks(
    this: Pinned<FileScan>,
    part: Part,
    writtenAt: [u32, u32],
    symbols: Lasting<SymbolId[]>,
    class_: ClassId,
    checks: Pinned<ClassChecks>,
  ): u32 {
    const hir = this.hir;
    const heritage = checks.heritage ? hir.classes[class_].extends_ : null;
    const all = checks.keys.all();
    const unit = this.addUnit(part, new Vec<u32>(64));
    let start: u32 = writtenAt[0];
    const all2: Lasting<u32[]> = heritage !== null ? [heritage] : [];
    for (const evaluated of all2) {
      this.addPiece([start, hir.exprs[evaluated].pos], unit);
      start = hir.exprs[evaluated].end;
    }
    for (const evaluated of all) {
      const key = hir.members[evaluated].key;
      const exprId: ExprId | null = key.kind === PropKeyKind.Computed ? key.value : null;
      if (exprId === null) continue;
      this.addPiece([start, hir.exprs[exprId].pos], unit);
      start = hir.exprs[exprId].end;
    }
    this.addPiece([start, writtenAt[1]], unit);
    for (const symbol of symbols) this.units.unitOfSymbol.insert(symbol, unit);
    this.units.units.room[unit].classChecks = [class_, checks];
    return unit;
  }

  collectStableNames(this: Pinned<FileScan>, pattern: PatId, names: Pinned<Vec<SymbolId>>): boolean {
    const hir = this.hir;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return true;
      case PatKindTag.Ident: {
        const initializedBinding = this.bound.initializedBinding(pattern);
        if (initializedBinding.kind === BindingTag.Symbol) {
          const symbol = initializedBinding.value;
          if (this.isNameOfOnePart(symbol)) {
            names.push(symbol);
            return true;
          }
        }
        return false;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        const all: Pinned<Vec<PatPropId>> = new Vec<u32>();
        all.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) all.push(patPropIdFrom(i));
        let left = all.all();
        let found: boolean = true;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          if (!this.collectStableNames(hir.patProps[item].value, names)) {
            found = false;
            break;
          }
        }
        return found;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        const all: Pinned<Vec<PatElemId>> = new Vec<u32>();
        all.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) all.push(patElemIdFrom(i));
        let left = all.all();
        let found: boolean = true;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          const pattern = hir.patElems[item].pat;
          if (!this.collectStableNames(pattern, names)) {
            found = false;
            break;
          }
        }
        return found;
      }
    }
    unreachable();
  }

  addDeclaratorPart(this: Pinned<FileScan>, removable: Pinned<Removable>, declaration: VarDeclId): boolean {
    const node = this.hir.varDecls[declaration];
    if (exprIdIsNone(node.init) || (node.flags & FLAGS_AMBIENT) !== 0) return false;
    const removableDeclaration = removable.declaration(declaration);
    let classChecks: [ClassId, Pinned<ClassChecks>] | null;
    if (removableDeclaration) {
      classChecks = null;
    } else {
      const class_ = removable.findClassOfDeclaration(declaration);
      const checks = class_ !== null ? removable.findClassChecks(class_) : null;
      if (class_ !== null && checks !== null) classChecks = [class_, checks];
      else return false;
    }
    const names = pinned(new Vec<u32>(64));
    if (!this.collectStableNames(node.pat, names)) return false;
    const part: Part = { kind: PartKind.Declarator, value: declaration };
    const { pos: from, end: to } = node.loc;
    if (classChecks !== null) {
      const [class_, checks] = classChecks;
      this.addPartWithClassChecks(part, [from, to], names.all(), class_, checks);
    } else {
      this.addPart(part, [from, to], names.all());
    }
    return true;
  }

  addClassPart(this: Pinned<FileScan>, class_: ClassId, writtenAt: [u32, u32], checks: Pinned<ClassChecks>): void {
    const hir = this.hir;
    const names = this.bound.declaredSymbol({ kind: DeclKind.Class, value: class_ });
    const names2 = this.bound.innerClassSymbol(class_);
    const names3 = pinned(new Vec<u32>(64));
    for (const item of [names, names2] as const) {
      if (symbolIdIsNone(item)) continue;
      names3.push(item);
    }
    const part: Part = { kind: PartKind.Class, value: class_ };
    const unit = checks.isEmpty()
      ? this.addPart(part, writtenAt, names3.all())
      : this.addPartWithClassChecks(part, writtenAt, names3.all(), class_, checks);
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const vec = pinned(new Vec<u32>(64));
    for (let i = from; i < end; i++) {
      const function_ = hir.members[memberIdFrom(i)].func;
      if (!(!fnIdIsNone(function_) && hasBody(hir.fns[function_]))) continue;
      vec.push(function_);
    }
    this.units.units.room[unit].functions.become(vec);
  }

  addStatementPart(this: Pinned<FileScan>, statement: StmtId): void {
    const writtenAt = this.hir.stmts[statement].loc;
    const { pos: from, end: to } = writtenAt;
    const kind = this.hir.stmts[statement].kind;
    let name: SymbolId;
    done: {
      if (kind.kind === StmtKindTag.Enum) {
        const declared = kind.value;
        const list = this.hir.enums;
        if (((list !== null ? list.all() : [])[declared].flags & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT) {
          name = this.bound.declaredSymbol({ kind: DeclKind.Enum, value: declared });
          break done;
        }
      }
      if (kind.kind === StmtKindTag.ExportDefault) {
        name = this.bound.declaredSymbol({ kind: DeclKind.ExportExpr, value: statement });
      } else {
        this.addPart({ kind: PartKind.Statement, value: statement }, [from, to], []);
        return;
      }
    }
    const name2 = name;
    const isEnum = this.hir.stmts[statement].kind.kind === StmtKindTag.Enum;
    if (this.isNameOfOnePart(name2)) {
      const unit = this.addPart({ kind: PartKind.Statement, value: statement }, [from, to], [name2]);
      if (isEnum) {
        this.units.enumOfUnit.insert(unit, name2);
        return;
      }
      return;
    }
    if (this.isNameOfEnumsAlone(name2)) {
      const unit = this.addPart({ kind: PartKind.Statement, value: statement }, [from, to], []);
      this.units.enumOfUnit.insert(unit, name2);
      const first = this.units.unitOfSymbol.lookUp(name2);
      if (first !== undefined) {
        this.unitsReachedTogether.push([first, unit]);
        return;
      }
      this.units.unitOfSymbol.insert(name2, unit);
    }
  }

  isNameOfEnumsAlone(this: Pinned<FileScan>, symbol: SymbolId): boolean {
    if (!this.isStable(symbol)) return false;
    const hasEnumsAlone = (symbol2: SymbolId): boolean => {
      return this.bound.symbol(symbol2).decls.every(x => x.kind === DeclKind.Enum);
    };
    const exported = this.bound.symbol(symbol).exportSymbol;
    return hasEnumsAlone(symbol) && (symbolIdIsNone(exported) || hasEnumsAlone(exported));
  }

  addPartOfObject(this: Pinned<FileScan>, statement: StmtId): void {
    "use inline";
    const writtenAt = this.hir.stmts[statement].loc;
    const unit = this.addPart({ kind: PartKind.Statement, value: statement }, [writtenAt.pos, writtenAt.end], []);
    this.units.modules.room[this.module].partsOfObject.push(unit);
  }

  addStoredName(this: Pinned<FileScan>, node: ExprId, names: Pinned<Vec<SemaAtom>>): boolean {
    const graph = this.input.graph;
    const member = graph.member(this.file, node);
    if (member !== null && member.kind === ModulesPlanMemberKind.Variable) {
      const export_ = member.value;
      const graphExport = moduleGraphSyntheticExport(graph, export_);
      const isOwn = equalsModuleRef(graphExport.module, this.units.modules.room[this.module].module);
      if (isOwn) names.push(graphExport.name);
      return isOwn;
    }
    if (member !== null && member.kind === ModulesPlanMemberKind.Undefined) return true;
    return false;
  }

  collectStoredNames(
    this: Pinned<FileScan>,
    removable: Pinned<Removable>,
    expression: ExprId,
    names: Pinned<Vec<SemaAtom>>,
    classChecks: Ref<[ClassId, Pinned<ClassChecks>] | null>,
  ): boolean {
    const hir = this.hir;
    let expression2: ExprId = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const range = hir.calls[call].args.range();
      const all = hir.ids;
      const [from, to] = range;
      const from2 = from + 1;
      return this.addStoredName(expression2, names) && allFrom(from2, to, i => removable.storedValue(exprIdFrom(all[i])));
    }
    let hasStore: boolean = false;
    for (;;) {
      const kind = hir.exprs[expression2].kind;
      if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) break;
      const { target, value } = kind;
      if (!this.addStoredName(fileInSkipTypeAssertions(hir, target), names)) return false;
      hasStore = true;
      expression2 = fileInSkipTypeAssertions(hir, value);
    }
    if (!hasStore || removable.storedValue(expression2)) return hasStore;
    const kind2 = hir.exprs[expression2].kind;
    if (kind2.kind !== ExprKindTag.Class) return false;
    const class_ = kind2.value;
    const removableClassChecks = removable.findClassChecks(class_);
    classChecks.value = removableClassChecks !== null ? [class_, removableClassChecks] : null;
    return classChecks.value !== null;
  }

  addExportStorePart(this: Pinned<FileScan>, removable: Pinned<Removable>, statement: StmtId): void {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Expr) return;
    const expression = kind.value;
    const names = pinned(new Vec<u32>(64));
    let classChecks: [ClassId, Pinned<ClassChecks>] | null = null;
    const ref = new Ref<[u32, Pinned<ClassChecks>] | null>(classChecks);
    const result = this.collectStoredNames(removable, expression, names, ref);
    classChecks = ref.value;
    if (!result) return;
    const writtenAt = this.hir.stmts[statement].loc;
    const part: Part = { kind: PartKind.Statement, value: statement };
    const { pos: from, end: to } = writtenAt;
    const unit =
      classChecks !== null
        ? this.addPartWithClassChecks(part, [from, to], [], classChecks[0], classChecks[1])
        : this.addPart(part, [from, to], []);
    const at = this.module;
    const module = this.units.modules.room[at];
    if (names.length === 0) module.partsOfObject.push(unit);
    for (const name of names.all()) {
      const x = module.stores.getOrInsertWith(name, () => new Vec<u32>(64));
      x.push(unit);
    }
  }

  addClassUnit(this: Pinned<FileScan>, class_: ClassId): void {
    const hir = this.hir;
    const unit = this.units.units.length;
    const functions = pinned(new Vec<u32>(64));
    const pieces = pinned(new Vec<Pinned<Piece>>());
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = memberIdFrom(i);
      const member = hir.members[id];
      const kind = member.kind;
      let hasFunction: boolean;
      switch (kind) {
        case HirMemberKind.Method:
        case HirMemberKind.Getter:
        case HirMemberKind.Setter:
        case HirMemberKind.Constructor:
          hasFunction = !fnIdIsNone(member.func) && hasBody(hir.fns[member.func]);
          break;
        case HirMemberKind.StaticBlock:
          return;
        case HirMemberKind.Property:
          if ((member.flags & FLAGS_STATIC) !== 0) return;
          hasFunction = false;
          break;
        default:
          hasFunction = false;
      }
      if (hasFunction && member.key.kind !== PropKeyKind.Computed && this.findPrivateNameOfFunction(id) === null) {
        functions.push(member.func);
        pieces.push(new Piece([member.loc.pos, member.loc.end], unit, null));
      }
    }
    const innerName = this.bound.innerClassSymbol(class_);
    if (!symbolIdIsNone(innerName)) this.units.unitOfInnerName.insert(innerName, unit);
    this.units.unitOfClass.insert(class_, unit);
    this.addUnit({ kind: PartKind.Bodies }, functions);
    this.units.units.room[unit].isClass = true;
    const next = mayTestInstancesItself(hir, class_);
    this.units.units.room[unit].mayTestInstancesItself = next;
    this.pieces.add(pieces.all());
  }

  addFunctionConstant(this: Pinned<FileScan>, declaration: VarDeclId): void {
    const hir = this.hir;
    const node = hir.varDecls[declaration];
    if (exprIdIsNone(node.init) || (node.flags & FLAGS_AMBIENT) !== 0) return;
    const initializer = fileInSkipTypeAssertions(hir, node.init);
    const kind = hir.exprs[initializer].kind;
    if (kind.kind !== ExprKindTag.Fn) return;
    const function_ = kind.value;
    const isConstant = node.kind === VarKind.Const && hir.pats[node.pat].kind.kind === PatKindTag.Ident;
    const initializedBinding = this.bound.initializedBinding(node.pat);
    const isStable = initializedBinding.kind === BindingTag.Symbol && this.isStable(initializedBinding.value);
    if (isConstant && isStable) this.addFunctionUnit(function_, [hir.exprs[initializer].pos, hir.exprs[initializer].end]);
  }

  collectUnitsAmongStatements(
    this: Pinned<FileScan>,
    statements: IdList<StmtId>,
    removable: Pinned<Removable> | null,
    hasDecorators: boolean,
  ): void {
    const { hir, bound } = this;
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      if (decisions.isDeadStmt(statement)) continue;
      if (this.input.graph.erased(this.file, statement)) {
        this.addPartOfObject(statement);
        continue;
      }
      const kind = hir.stmts[statement].kind;
      switch (kind.kind) {
        case StmtKindTag.Fn: {
          const function_ = kind.value;
          const func = hir.fns[function_];
          const hasCode = hasBody(func) && (func.flags & FLAGS_AMBIENT) === 0;
          if (hasCode && this.isStable(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }))) {
            const writtenAt = hir.stmts[statement].loc;
            this.addFunctionUnit(function_, [writtenAt.pos, writtenAt.end]);
          }
          break;
        }
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const fromStart = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i2 = fromStart; i2 < end; i2++) {
            const declaration = varDeclIdFrom(i2);
            const isPart = removable !== null && this.addDeclaratorPart(removable, declaration);
            if (!isPart) this.addFunctionConstant(declaration);
          }
          break;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          const isAmbient = (hir.classes[class_].flags & FLAGS_AMBIENT) !== 0;
          if (isAmbient || !this.isStable(bound.declaredSymbol({ kind: DeclKind.Class, value: class_ }))) continue;
          const isOnePart = this.isNameOfOnePart(bound.declaredSymbol({ kind: DeclKind.Class, value: class_ }));
          const checks = removable !== null ? removable.findClassChecks(class_) : null;
          if (isOnePart && checks !== null) {
            const writtenAt = hir.stmts[statement].loc;
            this.addClassPart(class_, [writtenAt.pos, writtenAt.end], checks);
          } else if (!hasDecorators) {
            this.addClassUnit(class_);
          }
          break;
        }
        case StmtKindTag.Expr:
        case StmtKindTag.Enum:
        case StmtKindTag.ExportDefault: {
          const members = this.input.knownObjects(this.knownMembers);
          const kind = hir.stmts[statement].kind;
          let isEnumKnownWhole: boolean;
          let mayRunSetter: boolean;
          if (kind.kind === StmtKindTag.Enum) {
            const it = kind.value;
            isEnumKnownWhole = members.knowsEveryMember(this.file, it);
            mayRunSetter = members.storesUnderNameLaidOnObjectPrototype(this.file, it);
          } else {
            isEnumKnownWhole = false;
            mayRunSetter = false;
          }
          const isEnumKnownWhole2 = isEnumKnownWhole;
          const mayRunSetter2 = mayRunSetter;
          const isRemovable = (it: Pinned<Removable>): boolean => !mayRunSetter2 && (isEnumKnownWhole2 || it.statement(statement));
          if (removable !== null && isRemovable(removable)) this.addStatementPart(statement);
          else if (removable !== null) this.addExportStorePart(removable, statement);
          break;
        }
      }
    }
  }

  addInnerModule(this: Pinned<FileScan>, callback: FnId, removable: Pinned<Removable> | null, hasDecorators: boolean): void {
    const hir = this.hir;
    const body = hir.fns[callback].body;
    let writtenAt: [u32, u32] | null;
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        const range = statements.range();
        const all = hir.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<TextRange>());
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(hir.stmts[stmtIdFrom(all[i])].loc);
        let locations = vec.all();
        const left = locations;
        if (left.length > 0) locations = subarray(left, 1);
        const first = left.length > 0 ? left[0] : null;
        const left2 = locations;
        if (left2.length > 0) locations = subarray(left2, 0, left2.length - 1);
        const last = left2.length > 0 ? left2[left2.length - 1] : first;
        writtenAt = first !== null && last !== null ? [first.pos, last.end] : null;
        break;
      }
      case FnBodyKind.Expr: {
        const value = body.value;
        writtenAt = [hir.exprs[value].pos, hir.exprs[value].end];
        break;
      }
      case FnBodyKind.None:
        writtenAt = null;
        break;
    }
    const index = this.units.modules.length;
    const part: Part = { kind: PartKind.InnerModule, value: index };
    const fnIds = pinned(new Vec<u32>(64));
    fnIds.push(callback);
    const unit = this.addUnit(part, fnIds);
    if (writtenAt !== null) this.addPiece(writtenAt, unit);
    const module: ModuleRef = { kind: ModuleRefKind.Inner, file: this.file, callback };
    this.units.modules.push(ModuleUnits.new(module, (unit + 1) >>> 0));
    this.units.innerModules.insert(callback, index);
    const body2 = hir.fns[callback].body;
    if (body2.kind === FnBodyKind.Block) {
      const statements = body2.value;
      this.region = (unit + 1) >>> 0;
      this.module = index;
      this.collectUnitsAmongStatements(statements, removable, hasDecorators);
      this.region = TOP_LEVEL;
      this.module = 0;
    }
  }

  linkPieces(this: Pinned<FileScan>): void {
    const pieces = this.pieces;
    sharedSortUnstableByKey(
      pieces.all(),
      (piece: Pinned<Piece>): [u32, u32] => [piece.writtenAt[0], piece.writtenAt[1]],
      u32AndReverseU32CmpOrd2,
    );
    const open = pinned(new Vec<u32>());
    const end = pieces.length;
    for (let index = 0; index < end; index++) {
      const start = pieces.room[index].writtenAt[0];
      while (open.length > 0 && pieces.room[open.room[open.length - 1]].writtenAt[1] <= start) if (open.length > 0) open.pop();
      pieces.room[index].enclosing = open.length > 0 ? open.room[open.length - 1] : null;
      open.push(index);
    }
  }

  collectUnits(this: Pinned<FileScan>): void {
    const hir = this.hir;
    if (this.bound.runtime.evalScopes().length !== 0) return;
    const hasDecorators = hir.modifiers.some(x => {
      return x.kind.kind === ModifierKindTag.Decorator;
    });
    const isCounted = this.input.countsExecutions && this.input.sources.isInCoverageReport(this.file);
    const removable = Removable.new(this.input.files, this.file, this.input.removable);
    const removable2 = removable !== null && !isCounted ? removable : null;
    const removable3 = removable2 !== null ? removable2.withModules(this.input.graph, this.file) : null;
    this.collectUnitsAmongStatements(hir.body, removable3, hasDecorators);
    for (const callback of this.input.graph.innerModules(this.file)) this.addInnerModule(callback, removable3, hasDecorators);
    this.collectFunctionUnits(hasDecorators);
    this.linkPieces();
    this.placeUnits();
    this.listClassExpressionsInParts();
  }

  listClassExpressionsInParts(this: Pinned<FileScan>): void {
    const end = this.hir.classes.length;
    for (let class_ = 0; class_ < end; class_++) {
      const item = this.bound.classOwner[class_];
      if (item.kind !== ClassOwnerKind.Expr) continue;
      const written = item.value;
      const regionOf = this.regionOf(written);
      if (regionOf < 1) continue;
      const unit = regionOf - 1;
      const part = this.units.units.room[unit].part;
      if (part.kind === PartKind.Declarator || part.kind === PartKind.Class || part.kind === PartKind.Statement)
        this.units.classExpressionsInParts.push([unit, class_]);
    }
  }

  regionOf(this: Pinned<FileScan>, expression: ExprId): u32 {
    const position = this.hir.exprs[expression].pos;
    if (this.hasCompiledComponents) return this.regionBelow(this.bound.parentOfExpr(expression), position, null);
    return this.regionOutside(position, null);
  }

  /**
   * The region of a child of `parent` that is written at `position`. The React Compiler gives generated nodes the
   * positions of other nodes, so the position only counts outside functions.
   */
  regionBelow(this: Pinned<FileScan>, parent: Parent, position: u32, unit: u32 | null): u32 {
    const { hir, bound } = this;
    for (;;) {
      let parent3: Parent;
      matched: {
        let it: PropId;
        let it2: PatPropId;
        arm2: {
          arm: {
            switch (parent.kind) {
              case ParentKind.Expr: {
                const above = parent.value;
                position = hir.exprs[above].pos;
                parent3 = bound.parentOfExpr(above);
                break matched;
              }
              case ParentKind.Prop:
                it = parent.value;
                break arm;
              case ParentKind.PropKey:
                it = parent.value;
                break arm;
              case ParentKind.MethodKey:
                it = parent.value;
                break arm;
              case ParentKind.PatPropDefault:
                it2 = parent.value;
                break arm2;
              case ParentKind.PatKey:
                it2 = parent.value;
                break arm2;
              case ParentKind.PatElemDefault: {
                const it = parent.value;
                parent3 = this.parentOfPattern(hir.patElems[it].pat);
                break matched;
              }
              case ParentKind.Stmt: {
                const statement = parent.value;
                if (!stmtIdIsNone(statement)) {
                  parent3 = bound.parentOfStmt(statement);
                  break matched;
                }
                break;
              }
              case ParentKind.VarInit: {
                const it = parent.value;
                parent3 = { kind: ParentKind.Stmt, value: bound.varStmt[it] };
                break matched;
              }
              case ParentKind.Case: {
                const it = parent.value;
                parent3 = { kind: ParentKind.Stmt, value: bound.caseStmt[it] };
                break matched;
              }
              case ParentKind.ParamDefault: {
                const it = parent.value;
                parent3 = { kind: ParentKind.FnBody, value: bound.paramFn[it] };
                break matched;
              }
              case ParentKind.FnBody: {
                const function_ = parent.value;
                const own = this.units.unitOfFunction.get(function_);
                if (own !== null && unit !== own) return (own + 1) >>> 0;
                const owner = bound.fns[function_].owner;
                if (this.units.innerModules.has(function_)) {
                  parent3 = { kind: ParentKind.None };
                } else {
                  switch (owner.kind) {
                    case FnOwnerKind.Expr: {
                      const written = owner.value;
                      parent3 = { kind: ParentKind.Expr, value: written };
                      break;
                    }
                    case FnOwnerKind.Stmt: {
                      const declared = owner.value;
                      position = hir.stmts[declared].loc.pos;
                      parent3 = bound.parentOfStmt(declared);
                      break;
                    }
                    case FnOwnerKind.Member: {
                      const member = owner.value;
                      position = hir.members[member].loc.pos;
                      parent3 = { kind: ParentKind.None };
                      break;
                    }
                    case FnOwnerKind.Type:
                    case FnOwnerKind.None:
                      parent3 = { kind: ParentKind.None };
                      break;
                  }
                }
                break matched;
              }
            }
            return this.regionOutside(position, unit);
          }
          parent3 = { kind: ParentKind.Expr, value: bound.propOwner[it] };
          break matched;
        }
        parent3 = this.parentOfPattern(hir.patProps[it2].value);
      }
      parent = parent3;
    }
  }

  parentOfPattern(this: Pinned<FileScan>, pattern: PatId): Parent {
    for (;;) {
      const item = this.bound.patParent[pattern];
      switch (item.kind) {
        case PatParentKind.Prop:
          pattern = item.first;
          break;
        case PatParentKind.Elem:
          pattern = item.first;
          break;
        case PatParentKind.Var: {
          const declaration = item.value;
          return { kind: ParentKind.VarInit, value: declaration };
        }
        case PatParentKind.Param: {
          const parameter = item.value;
          return { kind: ParentKind.ParamDefault, value: parameter };
        }
        case PatParentKind.None:
          return { kind: ParentKind.None };
      }
    }
  }

  regionOutside(this: Pinned<FileScan>, position: u32, unit: u32 | null): u32 {
    if (position === POSITION) return TOP_LEVEL;
    const following = partitionPoint(this.pieces.room, 0, this.pieces.length, piece => piece.writtenAt[0] <= position);
    let candidate: usize | null = following >= 1 ? following - 1 : null;
    for (;;) {
      if (candidate === null) break;
      const piece = this.pieces.room[candidate];
      if (position < piece.writtenAt[1] && unit !== piece.unit) return (piece.unit + 1) >>> 0;
      candidate = piece.enclosing;
    }
    return TOP_LEVEL;
  }

  moduleAt(this: Pinned<FileScan>, region: u32): ModuleRef {
    while (region !== TOP_LEVEL) {
      const index = this.units.findModuleWithBody(region);
      if (index !== null) return this.units.modules.room[index].module;
      region = this.units.units.room[region - 1].regionAround;
    }
    return { kind: ModuleRefKind.File, value: this.file };
  }

  addInterest(this: Pinned<FileScan>, expression: ExprId, interest: Interest): void {
    "use inline";
    let region: u32 = this.regionOf(expression);
    if (this.keepsDeclarationOfFile(interest)) region = this.regionBelowBody(region);
    this.units.interests.room[region].push(interest);
  }

  findParent(this: Pinned<FileScan>, expression: ExprId): [ExprId, Parent] {
    let outermost: ExprId = expression;
    for (;;) {
      const parent = this.bound.parentOfExpr(outermost);
      if (parent.kind === ParentKind.Expr && fileInTypeAssertionOperand(this.hir, parent.value) === outermost) outermost = parent.value;
      else return [outermost, parent];
    }
  }

  isOnlyRead(this: Pinned<FileScan>, member: ExprId): boolean {
    return isOnlyRead(this.hir, this.bound, member);
  }

  isPlainStore(this: Pinned<FileScan>, member: ExprId): boolean {
    const parentOfExpr = this.bound.parentOfExpr(member);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const kind = this.hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.target === member) return true;
    return false;
  }

  isCalled(this: Pinned<FileScan>, callee: ExprId): boolean {
    const [outermost, parent] = this.findParent(callee);
    if (parent.kind !== ParentKind.Expr) return false;
    const kind = this.hir.exprs[parent.value].kind;
    return (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate) && this.hir.calls[kind.value].callee === outermost;
  }

  findMemberReadFrom(this: Pinned<FileScan>, holder: ExprId): [ExprId, SemaAtom] | null {
    const hir = this.hir;
    let node: ExprId = holder;
    for (;;) {
      const parentOfExpr = this.bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const parent = parentOfExpr.value;
      switch (hir.exprs[parent].kind.kind) {
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
          node = parent;
          break;
        case ExprKindTag.Dot:
        case ExprKindTag.Index: {
          const key = fileInMemberKey(hir, parent);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            if (object === node && this.isOnlyRead(parent)) return [parent, name];
          }
          return null;
        }
        default:
          return null;
      }
    }
  }

  interestInModuleObject(this: Pinned<FileScan>, module: ModuleRef, holder: ExprId): Interest {
    const memberReadFrom = this.findMemberReadFrom(holder);
    if (memberReadFrom !== null) {
      const member = memberReadFrom[0];
      const name = memberReadFrom[1];
      return this.interestInMemberOfModule(module, member, name);
    }
    return { kind: InterestKind.EveryExport, value: module };
  }

  isReadOffObject(this: Pinned<FileScan>, member: ExprId): boolean {
    const graph = this.input.graph;
    if (moduleGraphMemberBinding(graph, this.file, member) !== null) return false;
    const graphMember = graph.member(this.file, member);
    return graphMember === null || (graphMember !== null && graphMember.kind === ModulesPlanMemberKind.OnObject);
  }

  addModuleOfObjectRead(this: Pinned<FileScan>, reference: ExprId, interest: Interest): void {
    if (interest.kind === InterestKind.Export || interest.kind === InterestKind.CalledExport) {
      const module = interest.first;
      const memberReadFrom = this.findMemberReadFrom(reference);
      if (memberReadFrom !== null) {
        const member = memberReadFrom[0];
        if (this.isReadOffObject(member)) this.addInterest(reference, { kind: InterestKind.Evaluation, value: module });
      }
    }
  }

  interestInMemberOfModule(this: Pinned<FileScan>, module: ModuleRef, member: ExprId, name: SemaAtom): Interest {
    const binding = moduleGraphMemberBinding(this.input.graph, this.file, member);
    const isVariable = this.input.makesExecutable && binding !== null && binding.kind === ImportBindingKind.Variable;
    const isCalled = this.isCalled(member);
    if (!isCalled && !isVariable) {
      return { kind: InterestKind.Export, first: module, second: name };
    }
    if (isCalled && !isVariable) {
      return { kind: InterestKind.CalledExport, first: module, second: name };
    }
    if (!isCalled && isVariable) {
      return { kind: InterestKind.BoundExport, first: module, second: name };
    }
    return { kind: InterestKind.CalledBoundExport, first: module, second: name };
  }

  addNamesReadFromAwaitedImport(this: Pinned<FileScan>, module: ModuleRef, call: ExprId, interests: Pinned<Vec<Interest>>): boolean {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(call);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const awaited = parentOfExpr.value;
    if (hir.exprs[awaited].kind.kind !== ExprKindTag.Await) return false;
    const first = interests.length;
    const memberReadFrom = this.findMemberReadFrom(awaited);
    const parentOfExpr2 = this.bound.parentOfExpr(awaited);
    if (memberReadFrom !== null) {
      interests.push(this.interestInModuleObject(module, awaited));
    } else if (memberReadFrom === null && parentOfExpr2.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr2.value;
      const kind = hir.pats[hir.varDecls[declaration].pat].kind;
      if (kind.kind !== PatKindTag.Object) return false;
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = patPropIdFrom(i);
        const key = hir.patProps[property].key;
        if (key.kind === PropKeyKind.Name && !hir.patProps[property].isRest) {
          const name = key.value;
          interests.push({ kind: InterestKind.Export, first: module, second: name });
        } else {
          interests.truncate(first);
          return false;
        }
      }
    } else {
      return false;
    }
    interests.push({ kind: InterestKind.CalledExport, first: module, second: KNOWN_then });
    return true;
  }

  isObjectOfBoundMember(this: Pinned<FileScan>, object: ExprId): boolean {
    const parent = this.findParent(object);
    if (parent[1].kind !== ParentKind.Expr) return false;
    const parentObject = parent[0];
    const access = getValueOfParent(parent[1]);
    const key = fileInMemberKey(this.hir, access);
    const isObject = key !== null && key[0] === parentObject;
    const member = this.input.graph.member(this.file, access);
    return isObject && member !== null && member.kind !== ModulesPlanMemberKind.OnObject;
  }

  interestInImport(
    this: Pinned<FileScan>,
    binding: ImportBinding,
    reference: ExprId | null,
    importedFrom: ModuleRef | null,
  ): Interest | null {
    let export_: SyntheticExportId;
    switch (binding.kind) {
      case ImportBindingKind.Variable: {
        const defined = binding.value;
        return reference !== null &&
          this.isOnlyCompared(reference, () => {
            const files = this.input.files;
            const hir = files.hir(defined.file);
            const bound = files.bound(defined.file);
            const class_ = findClassInVariable(hir, bound, defined.id);
            return class_ !== null && mayTestInstancesItself(hir, class_);
          })
          ? { kind: InterestKind.TestedBinding, value: defined }
          : { kind: InterestKind.Binding, value: defined };
      }
      case ImportBindingKind.Namespace: {
        const module = binding.module;
        return reference !== null ? this.interestInModuleObject(module, reference) : { kind: InterestKind.EveryExport, value: module };
      }
      case ImportBindingKind.NamespaceRead:
        return { kind: InterestKind.Export, first: binding.module, second: binding.name };
      case ImportBindingKind.Synthetic:
        export_ = binding.value;
        break;
      case ImportBindingKind.CapturedBuiltin:
        export_ = binding.export_;
        break;
      case ImportBindingKind.Exports: {
        const module = binding.module;
        return reference !== null && this.isObjectOfBoundMember(reference)
          ? { kind: InterestKind.Evaluation, value: module }
          : { kind: InterestKind.EveryExport, value: module };
      }
      default:
        return null;
    }
    const owner = moduleGraphSyntheticExport(this.input.graph, export_).module;
    return { kind: InterestKind.Name, first: export_, second: importedFrom ?? owner };
  }

  findModuleImportedFrom(this: Pinned<FileScan>, symbol: SymbolId): ModuleRef | null {
    return findModuleImportedFrom(this.input, this.file, symbol);
  }

  findUseOfImport(this: Pinned<FileScan>, symbol: SymbolId): Interest | null {
    const module = this.findModuleImportedFrom(symbol);
    if (module === null) return null;
    const quietFile = findQuietFile(this.input.graph, module);
    return quietFile !== null ? { kind: InterestKind.UsedImport, value: quietFile } : null;
  }

  findFileBetween(this: Pinned<FileScan>, binding: ImportBinding, readOff: ModuleRef | null): FileId | null {
    if (!(
      binding.kind === ImportBindingKind.Namespace &&
      binding.module.kind === ModuleRefKind.File &&
      binding.phase === ImportPhase.Evaluation
    ))
      return null;
    const target = binding.module.value;
    if (readOff === null) return null;
    if (readOff.kind === ModuleRefKind.File) {
      const holder = readOff.value;
      if (holder !== target && moduleGraphHoldsMockInVariable(this.input.graph, target)) return holder;
    }
    return null;
  }

  findNameReadOffFileBetween(this: Pinned<FileScan>, symbol: SymbolId, binding: ImportBinding): [FileId, SemaAtom] | null {
    if (binding.kind !== ImportBindingKind.Namespace) return null;
    const holder = this.findFileBetween(binding, this.findModuleImportedFrom(symbol));
    if (holder === null) return null;
    const decls = this.bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    let name: SemaAtom;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportSpec) {
      const specifier = item.value;
      name = this.hir.importSpecs[specifier].imported;
    } else {
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.ImportDefault) name = KNOWN_default;
      else return null;
    }
    return [holder, name];
  }

  interestInSymbol(this: Pinned<FileScan>, symbol: SymbolId, reference: ExprId | null): Interest | null {
    "use inline";
    const binding = moduleGraphImportBinding(this.input.graph, this.file, symbol);
    return this.interestInSymbolBoundAs(symbol, binding, reference);
  }

  interestInSymbolBoundAs(this: Pinned<FileScan>, symbol: SymbolId, binding: ImportBinding, reference: ExprId | null): Interest | null {
    const view = this.input.graph.holder(this.file, symbol);
    if (view !== null) {
      if (reference !== null) return null;
      return { kind: InterestKind.EveryExport, value: moduleOfView(view) };
    }
    if (binding.kind === ImportBindingKind.Local) {
      let unit: u32;
      if (reference !== null) {
        const unitOfReference = this.findUnitOfReference(symbol);
        if (unitOfReference === null) return null;
        unit = unitOfReference;
      } else {
        const unit2 = this.units.findUnit(this.hir, this.bound, symbol);
        if (unit2 === null) return null;
        unit = unit2;
      }
      const unitNamed = this.units.units.room[unit];
      const isOnlyCompared =
        unitNamed.isClass && reference !== null && this.isOnlyCompared(reference, () => unitNamed.mayTestInstancesItself);
      return !isOnlyCompared ? { kind: InterestKind.Unit, value: unit } : null;
    }
    return this.interestInImport(binding, reference, this.findModuleImportedFrom(symbol));
  }

  findDataVariable(this: Pinned<FileScan>, symbol: SymbolId): Sym | null {
    const members = this.input.knownObjects(this.knownMembers);
    const named = new Sym(this.file, symbol);
    const dataVariable = members.findDataVariable(named);
    if (dataVariable === null) return null;
    const variable = dataVariable[0];
    return variable;
  }

  interestInKnownObject(this: Pinned<FileScan>, holder: ExprId): Interest | null | undefined {
    const hir = this.hir;
    const members = this.input.knownObjects(this.knownMembers);
    let link: ExprId = holder;
    for (;;) {
      const parent = this.findParent(link);
      if (parent[1].kind !== ParentKind.Expr) break;
      const outermost = parent[0];
      const access = getValueOfParent(parent[1]);
      const key = fileInMemberKey(hir, access);
      if (!(key !== null && key[0] === outermost)) break;
      const read = members.findDataRead(this.file, access);
      if (read !== null) return { kind: InterestKind.KnownMember, value: read.object };
      link = access;
    }
    const parent = this.findParent(holder);
    if (parent[1].kind !== ParentKind.Expr) {
      const lookup = members.findLookup(this.file, holder);
      return lookup !== null ? { kind: InterestKind.Lookup, value: lookup } : undefined;
    }
    const outermost = parent[0];
    const access = getValueOfParent(parent[1]);
    const key = fileInMemberKey(hir, access);
    const isObject = key !== null && key[0] === outermost;
    if (isObject) {
      const read = members.findRead(this.file, access);
      if (read !== null) return read.validity === Validity.Always ? null : { kind: InterestKind.KnownMember, value: read.object };
    }
    const enumeration = members.findLookup(this.file, holder);
    if (enumeration !== null) return { kind: InterestKind.Lookup, value: enumeration };
    if (isObject && members.findEnum(this.file, access) !== null) return this.interestInKnownObject(access);
    return undefined;
  }

  interestInMemberOfPlainName(this: Pinned<FileScan>, holder: ExprId): Interest | null | undefined {
    const parent = this.findParent(holder);
    if (parent[1].kind !== ParentKind.Expr) return undefined;
    const outermost = parent[0];
    const access = getValueOfParent(parent[1]);
    const key = fileInMemberKey(this.hir, access);
    if (!(key !== null && key[0] === outermost)) return undefined;
    const members = this.input.knownObjects(this.knownMembers);
    if (members.findEnum(this.file, access) !== null) return this.interestInKnownObject(access);
    return undefined;
  }

  addNameThatIsNoExpression(this: Pinned<FileScan>, symbol: SymbolId): void {
    const interests = this.units.interests.room[TOP_LEVEL];
    if (isEnum(this.bound, symbol)) interests.push({ kind: InterestKind.HandedOnObject, value: new Sym(this.file, symbol) });
    const useOfImport = this.findUseOfImport(symbol);
    const interest = this.interestInSymbol(symbol, null);
    const all: Lasting<Interest[]> = useOfImport !== null ? [useOfImport] : [];
    const interests2: Lasting<Interest[]> = interest !== null ? [interest] : [];
    const list = this.units.interests.room[TOP_LEVEL];
    list.add(all);
    list.add(interests2);
  }

  addReferences(this: Pinned<FileScan>): void {
    const { hir, bound } = this;
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    const graph = this.input.graph;
    const all = moduleGraphRequests(graph, this.file);
    let found: u32 | null = null;
    for (const item of all) {
      const quietFile = findQuietFile(graph, item.target);
      if (quietFile === null) continue;
      found = quietFile;
      break;
    }
    const importsQuietFile = found !== null;
    const imports = moduleGraphImportBindings(graph, this.file);
    const list = hir.enums;
    const hasEnums = (list !== null ? list.all() : []).length !== 0;
    const namesKnownObjects = hasEnums || moduleGraphKind(graph, this.file) === ModuleKind.Data;
    const end = this.hir.exprs.length;
    for (let reference = 0; reference < end; reference++) {
      if (hir.exprs[reference].kind.kind !== ExprKindTag.Ident || !bound.isEvaluatedIdent(reference) || decisions.isDeadExpr(reference))
        continue;
      const boundBinding = bound.binding(reference);
      if (boundBinding.kind !== BindingTag.Symbol) continue;
      const symbol = boundBinding.value;
      if (bound.isInTypeQuery(reference)) continue;
      const parentOfExpr = bound.parentOfExpr(reference);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        const read = decisions.lengthOfNamedText(hir, parent);
        if (read !== null && read.name === reference && !read.nameRunsForItsCheck && !this.isCalled(parent)) continue;
      }
      if (importsQuietFile) {
        const interest = this.findUseOfImport(symbol);
        if (interest !== null) this.addInterest(reference, interest);
      }
      let binding: ImportBinding;
      done: {
        if (imports.length > 0 && imports.length > 0) {
          const first = imports[0];
          const last = imports[imports.length - 1];
          if (symbolIdCmp(first[0], symbol) <= 0 && symbolIdCmp(symbol, last[0]) <= 0) {
            binding = moduleGraphImportBinding(graph, this.file, symbol);
            break done;
          }
        }
        binding = { kind: ImportBindingKind.Local };
      }
      const isPlainName = !namesKnownObjects && binding.kind === ImportBindingKind.Local;
      if (!isPlainName) {
        const variable = this.findDataVariable(symbol);
        if (variable !== null) {
          this.addInterest(reference, { kind: InterestKind.KnownVariable, value: variable });
          continue;
        }
      }
      const known = isPlainName ? this.interestInMemberOfPlainName(reference) : this.interestInKnownObject(reference);
      if (known !== undefined) {
        if (known !== null) this.addInterest(reference, known);
        continue;
      }
      if (hasEnums && isEnum(bound, symbol)) {
        const enumeration: Sym = new Sym(this.file, symbol);
        this.addInterest(reference, { kind: InterestKind.HandedOnObject, value: enumeration });
      }
      const interest = this.interestInSymbolBoundAs(symbol, binding, reference);
      if (interest !== null && !fileScanAddNamesReadOffNamespace(this, [symbol, reference], binding, interest)) {
        const splitInterestOfHeritage = this.splitInterestOfHeritage(reference, interest);
        if (splitInterestOfHeritage !== null) {
          const [extending, neededByDefinition] = splitInterestOfHeritage;
          this.units.interests.room[extending + 1].push(interest);
          if (neededByDefinition !== null) this.addInterest(reference, neededByDefinition);
        } else {
          this.addInterest(reference, interest);
        }
        if (
          interest.kind === InterestKind.Export ||
          interest.kind === InterestKind.CalledExport ||
          interest.kind === InterestKind.BoundExport ||
          interest.kind === InterestKind.CalledBoundExport ||
          interest.kind === InterestKind.EveryExport
        ) {
          const module =
            interest.kind === InterestKind.Export
              ? interest.first
              : interest.kind === InterestKind.CalledExport
                ? interest.first
                : interest.kind === InterestKind.BoundExport
                  ? interest.first
                  : interest.kind === InterestKind.CalledBoundExport
                    ? interest.first
                    : interest.kind === InterestKind.EveryExport
                      ? interest.value
                      : unreachable();
          const importedFrom = this.findModuleImportedFrom(symbol);
          if (importedFrom !== null && !equalsModuleRef(moduleWithCode(importedFrom), moduleWithCode(module))) {
            const interest: Interest = { kind: InterestKind.HandedOnNamespace, value: moduleWithCode(module) };
            this.addInterest(reference, interest);
          }
        }
        this.addModuleOfObjectRead(reference, interest);
      }
      const nameReadOffFileBetween = this.findNameReadOffFileBetween(symbol, binding);
      if (nameReadOffFileBetween !== null) {
        const [holder, name] = nameReadOffFileBetween;
        const read: Interest = { kind: InterestKind.Export, first: { kind: ModuleRefKind.File, value: holder }, second: name };
        this.addInterest(reference, read);
      }
    }
    const bindings = moduleGraphImportBindings(this.input.graph, this.file);
    for (const [symbol, binding] of bindings) {
      if ((binding as ImportBinding).kind === ImportBindingKind.Synthetic) {
        const moduleImportedFrom = this.findModuleImportedFrom(symbol);
        if (moduleImportedFrom !== null && moduleImportedFrom.kind === ModuleRefKind.File) {
          const exporter = moduleImportedFrom.value;
          if (moduleGraphHasRecord(this.input.graph, exporter) && !moduleGraphHasNoSideEffects(this.input.graph, exporter)) {
            const interestInSymbol = this.interestInSymbol(symbol, null);
            if (interestInSymbol !== null && interestInSymbol.kind === InterestKind.Name) {
              const export_ = interestInSymbol.first;
              const accessed = interestInSymbol.second;
              const interest: Interest = { kind: InterestKind.LinkedName, first: export_, second: accessed };
              this.units.interests.room[TOP_LEVEL].push(interest);
            }
          }
        }
      }
    }
    if (bound.runtime.evalScopes().length !== 0) {
      const bindings = moduleGraphImportBindings(this.input.graph, this.file);
      for (const [symbol] of bindings) {
        const interest = this.interestInSymbol(symbol, null);
        if (interest !== null) this.units.interests.room[TOP_LEVEL].push(interest);
      }
      const list = this.units.interests.room[TOP_LEVEL];
      for (const item of all) {
        const quietFile = findQuietFile(graph, item.target);
        if (quietFile === null) continue;
        list.push({ kind: InterestKind.UsedImport, value: quietFile });
      }
    }
    const analysis = filesAnalysis(this.input.files, this.file);
    const importEquals = hir.importEquals;
    const end2 = (importEquals !== null ? importEquals.all() : []).length;
    const implicitReferences = bound.runtime.implicitReferences();
    for (let binding = 0; binding < end2; binding++) {
      const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
      const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
      const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
      if (binding2 === null) continue;
      if (binding2.kind === BindingTag.Symbol) {
        const symbol = binding2.value;
        this.addNameThatIsNoExpression(symbol);
      }
    }
    for (const binding of implicitReferences) {
      const node = binding.node;
      if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
      const binding2 = binding.binding;
      if (binding2.kind === BindingTag.Symbol) {
        const symbol = binding2.value;
        this.addNameThatIsNoExpression(symbol);
      }
    }
  }

  findAccessedModule(this: Pinned<FileScan>, access: ExprId): ModuleRef | null {
    const graph = this.input.graph;
    const key = fileInMemberKey(this.hir, access);
    if (key === null) return null;
    const object = key[0];
    const object2 = fileInSkipTypeAssertions(this.hir, object);
    const kind = this.hir.exprs[object2].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const binding = this.bound.binding(object2);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const view = graph.holder(this.file, symbol);
        const held = view !== null ? moduleOfView(view) : null;
        return held ?? this.findModuleImportedFrom(symbol);
      }
      return null;
    }
    if (kind.kind === ExprKindTag.Call) {
      const site = graph.site(this.file, object2);
      if (site !== null && site.kind === SiteKind.Evaluate) {
        const target = site.target;
        return target;
      }
      return null;
    }
    return null;
  }

  addMembers(this: Pinned<FileScan>): void {
    const hir = this.hir;
    const graph = this.input.graph;
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    // The calls of `import()` say which names are read off what they load.
    const readOffImportCalls: Lasting<ExprId[]> = graph.membersOfImportCalls(this.file);
    const end = this.hir.exprs.length;
    for (let access = 0; access < end; access++) {
      const kind = hir.exprs[access].kind;
      if (!((kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) && !decisions.isDeadExpr(access))) continue;
      this.addPrivateNameOfAccess(access);
      if (!(searchBy(readOffImportCalls, x => exprIdCmp(x, access)) instanceof ThrownUsize)) continue;
      const member = graph.member(this.file, access);
      let interest: Interest;
      if (member !== null && (member.kind === ModulesPlanMemberKind.Variable || member.kind === ModulesPlanMemberKind.Copy)) {
        const export_ = member.value;
        if (this.isPlainStore(access)) continue;
        const owner = moduleGraphSyntheticExport(graph, export_).module;
        const accessed = this.findAccessedModule(access) ?? owner;
        if (this.isCalled(access)) interest = { kind: InterestKind.CalledName, first: export_, second: accessed };
        else interest = { kind: InterestKind.Name, first: export_, second: accessed };
      } else {
        done2: {
          if (member !== null && member.kind === ModulesPlanMemberKind.Binding) {
            const interest2 = this.interestInKnownObject(access);
            if (interest2 !== undefined) {
              if (interest2 !== null) interest = interest2;
              else continue;
              break done2;
            }
          }
          if (member !== null && member.kind === ModulesPlanMemberKind.Binding) {
            const defined = member.value;
            if (this.isCalled(access)) {
              const owner: ModuleRef = { kind: ModuleRefKind.File, value: defined.file };
              const accessed = this.findAccessedModule(access) ?? owner;
              interest = { kind: InterestKind.CalledBinding, first: defined, second: accessed };
            } else {
              interest = { kind: InterestKind.Binding, value: defined };
            }
          } else {
            if (
              member !== null &&
              (member.kind === ModulesPlanMemberKind.Undefined ||
                member.kind === ModulesPlanMemberKind.Marker ||
                member.kind === ModulesPlanMemberKind.OnObject)
            )
              continue;
            const binding = moduleGraphMemberBinding(graph, this.file, access);
            const accessed = this.findAccessedModule(access);
            done4: {
              if (
                binding !== null &&
                (binding.kind === ImportBindingKind.Synthetic || binding.kind === ImportBindingKind.CapturedBuiltin) &&
                accessed !== null
              ) {
                const export_ =
                  binding.kind === ImportBindingKind.Synthetic
                    ? binding.value
                    : binding.kind === ImportBindingKind.CapturedBuiltin
                      ? binding.export_
                      : unreachable();
                if (graph.shape(accessed) === Shape.EsModule) {
                  if (this.isCalled(access)) interest = { kind: InterestKind.CalledName, first: export_, second: accessed };
                  else interest = { kind: InterestKind.Name, first: export_, second: accessed };
                  break done4;
                }
              }
              if (
                binding !== null &&
                (binding.kind === ImportBindingKind.Namespace ||
                  binding.kind === ImportBindingKind.NamespaceRead ||
                  binding.kind === ImportBindingKind.Exports)
              ) {
                if (binding.kind === ImportBindingKind.Namespace && accessed !== null) {
                  const module = binding.module;
                  if (!equalsModuleRef(moduleWithCode(accessed), moduleWithCode(module))) {
                    const interest: Interest = { kind: InterestKind.HandedOnNamespace, value: moduleWithCode(module) };
                    this.addInterest(access, interest);
                  }
                }
                const writtenOn = moduleGraphFindModuleAccessed(graph, this.file, access);
                const holder = this.findFileBetween(binding, writtenOn);
                if (holder !== null) {
                  const key = fileInMemberKey(hir, access);
                  if (key !== null && key[1].kind === MemberKeyKind.Name) {
                    const name = getValueOfMemberKey(key[1]);
                    const read: Interest = {
                      kind: InterestKind.Export,
                      first: { kind: ModuleRefKind.File, value: holder },
                      second: name,
                    };
                    this.addInterest(access, read);
                  }
                }
                if (binding.kind === ImportBindingKind.Namespace && this.isObjectOfBoundMember(access)) {
                  interest = { kind: InterestKind.Evaluation, value: binding.module };
                } else {
                  const interest2 = this.interestInImport(binding, access, accessed);
                  if (interest2 !== null) interest = interest2;
                  else continue;
                }
              } else {
                continue;
              }
            }
          }
        }
      }
      this.addModuleOfObjectRead(access, interest);
      this.addInterest(access, interest);
    }
  }

  hasFound(this: Pinned<FileScan>, required: Pinned<RequiredName>): boolean {
    const graph = this.input.graph;
    const module = required.module;
    const hasRecord = module.kind === ModuleRefKind.File && moduleGraphHasRecord(graph, module.value);
    return (
      required.isFoundUnlessMocked || (hasRecord && moduleGraphListsExport(graph, required.module, required.name, this.input.files.atoms))
    );
  }

  addRequests(this: Pinned<FileScan>): void {
    const graph = this.input.graph;
    const withKeptImports = this.input.filesWithKeptImports;
    const keepsEveryFile =
      !(searchBy(withKeptImports, x => fileIdCmp(x, this.file)) instanceof ThrownUsize) ||
      moduleGraphLoadFailure(graph, this.file) !== null;
    for (const request of moduleGraphRequests(graph, this.file)) {
      if (request.kind === ModuleRequestKind.Require) continue;
      if (request.phase === ImportPhase.Defer) this.addFileLoadedByCall(request.target);
      const target = request.target;
      const isFile = target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade;
      let holds: boolean = (keepsEveryFile && isFile) || runsWhenImported(graph, request.target);
      if (!holds) {
        const target = request.target;
        holds = moduleGraphNamespaceValues(graph, this.file).some(other => equalsModuleRef(other, target));
      }
      if (holds) this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.Request, value: request.target });
    }
    const folders = moduleGraphFoldersOfDatabases(graph);
    const entryPoints = this.input.sources.getEntryPoints();
    if (folders.length !== 0 && entryPoints.some(x => x.file === this.file)) {
      for (const folder of folders) {
        const folder2: ModuleRef = { kind: ModuleRefKind.File, value: folder };
        this.addFileLoadedByCall(folder2);
        this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.Evaluation, value: folder2 });
      }
    }
    for (const site of filesAnalysis(this.input.files, this.file).importSites) {
      if (site.kind.kind === ImportSiteKindTag.ExportStar) {
        const siteAnswer = moduleGraphFindSiteAnswer(graph, this.file, site.kind);
        if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module && siteAnswer.value.kind === ModuleRefKind.File) {
          const target = siteAnswer.value.value;
          this.units.starTargets.push(target);
          if (moduleGraphHasRecord(graph, target) && moduleGraphHasNoSideEffects(graph, target)) {
            this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.Star, value: target });
          }
        }
      }
    }
    for (const required of moduleGraphRequiredNames(graph, this.file)) {
      const module = required.module;
      if (module.kind === ModuleRefKind.File) {
        const exporter = module.value;
        const interest: Interest = { kind: InterestKind.RequiredName, first: exporter, second: required.name };
        this.units.interests.room[TOP_LEVEL].push(interest);
      }
      if (!this.hasFound(required)) {
        const interest: Interest = { kind: InterestKind.Request, value: required.module };
        this.units.interests.room[TOP_LEVEL].push(interest);
      }
    }
    const searchedBehindStars = moduleGraphNamesSearchedBehindStars(graph, this.file);
    for (const [exporter, name] of searchedBehindStars) {
      const interest: Interest = { kind: InterestKind.RequiredName, first: exporter, second: name };
      this.units.interests.room[TOP_LEVEL].push(interest);
    }
    const compiledModule = filesCompiled(this.input.files, this.file);
    const implied: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.impliedAnswers : [];
    for (const answer of implied) {
      if (answer.kind === CodeAnswerKind.File) {
        const target = answer.value;
        const interest: Interest = { kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: target } };
        this.units.interests.room[TOP_LEVEL].push(interest);
      }
    }
  }

  addStartsOfWorkers(this: Pinned<FileScan>): void {
    const file = this.file;
    const starts = this.input.startsOfWorkers;
    const starts2 = subarray(
      starts,
      partitionPoint(starts, 0, starts.length, start => fileIdCmp(start[0], file) < 0),
    );
    const decisions = filesAnalysis(this.input.files, file).decisions;
    for (const item of starts2) {
      if (item[0] !== file) break;
      const [, at, entryPoint] = item;
      if (!decisions.isDeadExpr(at)) {
        const interest: Interest = { kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: entryPoint } };
        this.addInterest(at, interest);
      }
    }
  }

  findSites(this: Pinned<FileScan>): void {
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    const end = this.hir.exprs.length;
    for (let call = 0; call < end; call++) {
      if (this.hir.exprs[call].kind.kind !== ExprKindTag.Call || decisions.isDeadExpr(call)) continue;
      const site = this.input.graph.site(this.file, call);
      if (site !== null && site.kind === SiteKind.Evaluate) {
        const target = site.target;
        this.sites.push([call, target]);
      }
    }
    const file = this.file;
    const found = file < this.input.graph.wrapped.files.length ? this.input.graph.wrapped.files.room[file] : null;
    const requests: Lasting<[ExprId, u32][]> = found !== null ? found.requests : [];
    for (const request of requests) {
      const f = ([call, index]: [ExprId, u32]): [ExprId, Pinned<InnerModule>] | null => {
        if (found === null) return null;
        return [call, found.modules[index]];
      };
      const exprId = f(request);
      if (exprId === null) continue;
      const call = exprId[0];
      const requestedModule = this.input.graph.requestedModule(this.file, call);
      if (requestedModule !== null && requestedModule.kind === SiteKind.Evaluate) {
        const target = requestedModule.target;
        if (!decisions.isDeadExpr(call)) this.sites.push([call, target]);
      }
    }
  }

  findNamesReadByPattern(this: Pinned<FileScan>, call: ExprId): Vec<SemaAtom> {
    const hir = this.hir;
    const parent = this.findParent(call);
    if (parent[1].kind !== ParentKind.VarInit) return new Vec<u32>(64);
    const declaration = getValueOfParent(parent[1]);
    const kind = hir.pats[hir.varDecls[declaration].pat].kind;
    if (kind.kind !== PatKindTag.Object) return new Vec<u32>(64);
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const all = pinned(new Vec<u32>(64));
    for (let i = from; i < end; i++) {
      const key = hir.patProps[patPropIdFrom(i)].key;
      const atom = key.kind === PropKeyKind.Name ? key.value : null;
      if (atom === null) continue;
      all.push(atom);
    }
    return all.moved();
  }

  addFileLoadedByCall(this: Pinned<FileScan>, target: ModuleRef): void {
    "use inline";
    if (target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) {
      const target2 = target.value;
      this.units.loadedByCalls.push(target2);
    }
  }

  addSites(this: Pinned<FileScan>): void {
    const graph = this.input.graph;
    const all = this.sites.taken().all();
    for (const [call, target] of all) {
      const region = this.regionOf(call);
      const referrer = graph.findReferrer(this.file, call) ?? this.moduleAt(region);
      const givesObject = target.kind !== ModuleRefKind.Inner || graph.shape(target) !== Shape.EsModule;
      const isReadAsValue = givesObject && graph.isSiteReadAsValue(this.file, call);
      const names: Pinned<Vec<SemaAtom>> | null = isReadAsValue ? null : this.findNamesReadByPattern(call);
      this.addFileLoadedByCall(target);
      const interests = this.units.interests.room[region];
      interests.push({ kind: InterestKind.Require, referrer, target });
      if (names !== null) {
        for (const name of names.all()) interests.push({ kind: InterestKind.Export, first: target, second: name });
      } else {
        interests.push({ kind: InterestKind.EveryExport, value: target });
      }
      if (moduleGraphFormsRequireChecksFirst(graph, target).length !== 0) {
        interests.push({ kind: InterestKind.AnswerOfLoader, value: target });
      }
    }
  }

  addDestructuredHolders(this: Pinned<FileScan>): void {
    const graph = this.input.graph;
    const file = this.file;
    for (const destructuredHolder of moduleGraphRow(graph, file).destructuredHolders.all()) {
      const exprId: [ExprId, ModuleRef] | null =
        graph.holder(file, destructuredHolder[1][0]) !== null ? [destructuredHolder[0], destructuredHolder[1][1]] : null;
      if (exprId === null) continue;
      const [holder, module] = exprId;
      for (const name of this.findNamesReadByPattern(holder).all()) {
        this.addInterest(holder, { kind: InterestKind.Export, first: module, second: name });
      }
    }
  }

  addHolders(this: Pinned<FileScan>): void {
    for (const holder of moduleGraphHolders(this.input.graph, this.file)) {
      if (!holder.isNeededAsValue) continue;
      const interest: Interest = { kind: InterestKind.EveryExport, value: moduleOfView(holder.view) };
      if (exprIdIsNone(holder.call)) this.units.interests.room[TOP_LEVEL].push(interest);
      else this.addInterest(holder.call, interest);
    }
  }

  findNamesReadFromLoad(this: Pinned<FileScan>, call: ExprId): Pinned<Vec<SemaAtom>> | null {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(call);
    let holder: u32;
    let isAwaited: boolean;
    if (parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Await) {
      holder = parentOfExpr.value;
      isAwaited = true;
    } else {
      holder = call;
      isAwaited = false;
    }
    const names = pinned(new Vec<u32>(64));
    if (isAwaited) names.push(KNOWN_then);
    const memberReadFrom = this.findMemberReadFrom(holder);
    if (memberReadFrom !== null) {
      const [member, name] = memberReadFrom;
      if (this.isCalled(member)) return null;
      names.push(name);
      return names;
    }
    const parentOfExpr2 = this.bound.parentOfExpr(holder);
    if (parentOfExpr2.kind !== ParentKind.VarInit) return null;
    const declaration = parentOfExpr2.value;
    const kind = hir.pats[hir.varDecls[declaration].pat].kind;
    if (kind.kind !== PatKindTag.Object) return null;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = patPropIdFrom(i);
      const key = hir.patProps[property].key;
      if (key.kind === PropKeyKind.Name && !hir.patProps[property].isRest) {
        const name = key.value;
        names.push(name);
      } else {
        return null;
      }
    }
    return names.length !== 0 ? names : null;
  }

  findLiveSite(this: Pinned<FileScan>, index: u32): [ExprId | null, usize] | null {
    const analysis = filesAnalysis(this.input.files, this.file);
    const call = importSiteKindCall(analysis.importSites[index].kind);
    if (call !== null && analysis.decisions.isDeadExpr(call)) return null;
    const region = call !== null ? this.regionOf(call) : TOP_LEVEL;
    return [call, region];
  }

  addLoadsByUnknownNames(this: Pinned<FileScan>): void {
    const source = parsedSource(this.input.files, this.file);
    if (source === null) {
      this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.LoadByUnknownName });
      return;
    }
    const names = source.contents.names;
    for (const site of names.unknownNamesAt.all()) {
      const liveSite = this.findLiveSite(site);
      if (liveSite === null) continue;
      const [call, region] = liveSite;
      const namesRead = call !== null ? this.findNamesReadFromLoad(call) : null;
      const interests = this.units.interests.room[region];
      if (namesRead !== null) {
        for (const item of namesRead.all()) interests.push({ kind: InterestKind.NameReadFromLoadByUnknownName, value: item });
      } else {
        interests.push({ kind: InterestKind.LoadByUnknownName });
      }
    }
    const loadOfMissingFile: Interest = this.input.isolatesCodeFromDisk
      ? { kind: InterestKind.LoadOfIsolatedCode }
      : { kind: InterestKind.LoadByUnknownName };
    for (const site of names.filesMissingAtBuildAt.all()) {
      const liveSite = this.findLiveSite(site);
      if (liveSite !== null) {
        const region = liveSite[1];
        this.units.interests.room[region].push(loadOfMissingFile);
      }
    }
    const hasNoPlace = names.loadsByUnknownName && names.unknownNamesAt.length === 0;
    if (source.builtins.getLoadsUnknownModules() || hasNoPlace) {
      this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.LoadByUnknownName });
    }
  }

  addLoads(this: Pinned<FileScan>): void {
    const graph = this.input.graph;
    const analysis = filesAnalysis(this.input.files, this.file);
    for (const site of analysis.importSites) {
      const kind = site.kind;
      let call: u32 | null;
      let isObjectFollowed: boolean;
      matched: {
        let call2: ExprId;
        arm: {
          switch (kind.kind) {
            case ImportSiteKindTag.ImportEquals: {
              const declaration = kind.value;
              const site = graph.importEqualsSite(this.file, declaration);
              if (site !== null && site.kind === SiteKind.Evaluate) {
                const target = site.target;
                this.addFileLoadedByCall(target);
                const referrer: ModuleRef = { kind: ModuleRefKind.File, value: this.file } as ModuleRef;
                const name = this.bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: declaration });
                const interests = this.units.interests.room[TOP_LEVEL];
                interests.push({ kind: InterestKind.Require, referrer, target });
                if (graph.holder(this.file, name) === null) {
                  interests.push({ kind: InterestKind.EveryExport, value: target });
                }
                continue;
              }
              call = null;
              isObjectFollowed = false;
              break matched;
            }
            case ImportSiteKindTag.MockModule: {
              const call = kind.value;
              if (analysis.decisions.isDeadExpr(call)) continue;
              const interests = this.regionOf(call);
              const interests2 = this.units.interests.room[interests];
              const siteAnswer = moduleGraphFindSiteAnswer(graph, this.file, site.kind);
              if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module) {
                const target = siteAnswer.value;
                interests2.push({ kind: InterestKind.EveryExport, value: target });
              } else if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Computed) {
                for (const compiledFile of this.input.files.codeGraph.compiledFiles) {
                  interests2.push({ kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: compiledFile } });
                }
              }
              continue;
            }
            case ImportSiteKindTag.ImportCall:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.GetBuiltinModule:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.RequireResolve:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.ImportMetaResolve:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.ImportByTestRunner:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.RequireByTestRunner:
              call = kind.value;
              isObjectFollowed = false;
              break matched;
            case ImportSiteKindTag.Require:
              call2 = kind.value;
              break arm;
            case ImportSiteKindTag.ImportMetaRequire:
              call2 = kind.value;
              break arm;
            default:
              continue;
          }
          unreachable();
        }
        const graphSite = graph.site(this.file, call2);
        if (graphSite !== null && graphSite.kind === SiteKind.Evaluate) continue;
        call = call2;
        isObjectFollowed = true;
      }
      if (call !== null && analysis.decisions.isDeadExpr(call)) continue;
      const region = call !== null ? this.regionOf(call) : TOP_LEVEL;
      const siteAnswer = moduleGraphFindSiteAnswer(graph, this.file, site.kind);
      if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module) {
        const target = siteAnswer.value;
        this.addFileLoadedByCall(target);
        this.units.interests.room[region].push({ kind: InterestKind.Evaluation, value: target });
        const kind = site.kind as ImportSiteKind;
        if (kind.kind === ImportSiteKindTag.ImportCall) {
          const call = kind.value;
          this.addFormsThatOptionsMayAskFor(site, region, [target]);
          // The loader finds it by its path and type.
          if (target.kind === ModuleRefKind.File) {
            const file = target.value;
            if (!this.isWrittenOut(site.specifierNode) && isCodeForm(this.input.files, file)) {
              this.units.interests.room[region].push({ kind: InterestKind.FileLeftToLoader, value: file });
            }
          }
          const names: Pinned<Vec<NameRead>> | null = fileScanFindNamesReadOff(this, call, Holds.Promise);
          if (names !== null) {
            const resolves: Interest = { kind: InterestKind.CalledExport, first: target, second: KNOWN_then } as Interest;
            this.units.interests.room[region].push(resolves);
            fileScanAddNamesRead(this, call, target, names.all());
            continue;
          }
          if (!this.input.makesExecutable) {
            const interests = this.units.interests.room[region];
            this.units.interests.room[region] = pinned(new Vec<Interest>());
            const isReadByNames = this.addNamesReadFromAwaitedImport(target, call, interests);
            this.units.interests.room[region] = interests;
            if (isReadByNames) continue;
          }
        }
        let interest: Interest;
        if (call !== null && isObjectFollowed) {
          this.units.interests.room[region].push({ kind: InterestKind.AnswerOfLoader, value: target });
          interest = this.interestInModuleObject(target, call);
        } else {
          interest = { kind: InterestKind.EveryExport, value: target };
        }
        this.units.interests.room[region].push(interest);
      } else if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Computed && siteAnswer.value.kind === CandidatesKind.Modules) {
        const candidates = siteAnswer.value.value;
        for (const candidate of candidates) {
          this.addFileLoadedByCall(candidate.module);
        }
        if (isObjectFollowed) {
          const inner = call !== null ? graph.wrapped.enclosing(this.input.files, this.file, call) : null;
          const referrer: ModuleRef =
            inner !== null
              ? { kind: ModuleRefKind.Inner, file: this.file, callback: inner.callback }
              : { kind: ModuleRefKind.File, value: this.file };
          const list = this.units.interests.room[region];
          for (const candidate of candidates) {
            list.push({ kind: InterestKind.Require, referrer, target: candidate.module });
          }
        }
        const kind = site.kind as ImportSiteKind;
        if (kind.kind === ImportSiteKindTag.ImportCall)
          this.addFormsThatOptionsMayAskFor(
            site,
            region,
            candidates.map(it => it.module),
          );
        const names: Pinned<Vec<NameRead>> | null =
          kind.kind === ImportSiteKindTag.ImportCall ? fileScanFindNamesReadOff(this, kind.value, Holds.Promise) : null;
        for (const candidate of candidates) {
          const module = candidate.module;
          if (!(names !== null && call !== null)) {
            this.units.interests.room[region].push({ kind: InterestKind.EveryExport, value: module });
            continue;
          }
          const loaded: Interest = { kind: InterestKind.Evaluation, value: module } as Interest;
          const loaded2: Interest = { kind: InterestKind.CalledExport, first: module, second: KNOWN_then } as Interest;
          const list = this.units.interests.room[region];
          list.push(loaded);
          list.push(loaded2);
          fileScanAddNamesRead(this, call, module, names.all());
        }
        const files = this.input.files;
        const isImportCall = (site.kind as ImportSiteKind).kind === ImportSiteKindTag.ImportCall;
        // With options the name goes to the loader, which finds the file by its path.
        const hasOptions = this.isImportCallWithOptions(site);
        const list = this.units.interests.room[region];
        for (const candidate of candidates) {
          const module = candidate.module;
          const interest: Interest | null =
            module.kind === ModuleRefKind.File &&
            (candidate.isLeftToLoader || hasOptions || (isImportCall && isCodeForm(files, module.value)))
              ? { kind: InterestKind.FileLeftToLoader, value: module.value }
              : null;
          if (interest === null) continue;
          list.push(interest);
        }
        if ((site.kind as ImportSiteKind).kind !== ImportSiteKindTag.ImportCall) {
          const list = this.units.interests.room[region];
          for (const candidate of candidates) {
            const module = candidate.module as ModuleRef;
            const interest: Interest | null =
              module.kind === ModuleRefKind.File && !candidate.isLeftToLoader
                ? { kind: InterestKind.FileThatComputedNameMayAskFor, value: module.value }
                : null;
            if (interest === null) continue;
            list.push(interest);
          }
        }
      }
    }
  }

  isFoldedAway(this: Pinned<FileScan>, expression: ExprId): boolean {
    const decisions = filesAnalysis(this.input.files, this.file).decisions;
    let node: ExprId = expression;
    for (;;) {
      const decision = decisions.decision(node);
      if (decision.kind === DecisionKind.Constant || decision.kind === DecisionKind.Data) return true;
      const parentOfExpr = this.bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) return false;
      node = parentOfExpr.value;
    }
  }

  addModuleObjects(this: Pinned<FileScan>): void {
    const source = parsedSource(this.input.files, this.file);
    if (source === null) return;
    for (const mention of source.builtins.moduleObjectMentions) {
      const interest: Interest = { kind: InterestKind.ModuleObject, first: mention.owner, second: mention.objectUse };
      if (exprIdIsNone(mention.expr)) this.units.interests.room[TOP_LEVEL].push(interest);
      else if (!this.isFoldedAway(mention.expr)) this.addInterest(mention.expr, interest);
    }
    for (const entry of source.builtins.entriesDeletedFromModuleCache) {
      const interest: Interest = { kind: InterestKind.DeletionFromModuleCache, value: entry };
      this.addInterest(entry, interest);
    }
    for (const entry of source.builtins.entriesStoredInModuleCache) {
      const interest: Interest = { kind: InterestKind.StoreIntoModuleCache, value: entry };
      this.addInterest(entry, interest);
    }
    for (const place of source.builtins.placesThatHandModuleCacheOn) {
      const interest: Interest = { kind: InterestKind.ModuleCacheHandedOn, value: place };
      this.addInterest(place, interest);
    }
    const onlyReadsEntries = source.builtins.keysTakenOutOfModuleCache.length === 0 && !source.builtins.losesSightOfModuleCache;
    if (source.builtins.reachesModuleCache && (this.input.graph.plan.runsTests || !onlyReadsEntries)) {
      this.units.interests.room[TOP_LEVEL].push({ kind: InterestKind.EntryOfModuleCache });
    }
  }

  skipVariables(this: Pinned<FileScan>, expression: ExprId, seen: Pinned<Vec<SymbolId>>): ExprId {
    const { hir, bound } = this;
    let current: ExprId = fileInSkipTypeAssertions(hir, expression);
    for (;;) {
      if (
        hir.exprs[current].kind.kind !== ExprKindTag.Ident ||
        bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: current }) !== null
      )
        return current;
      const binding = bound.binding(current);
      if (binding.kind !== BindingTag.Symbol) return current;
      const symbol = binding.value;
      const bindingInitializer = bound.bindingInitializer(hir, symbol);
      if (bindingInitializer.kind !== BindingInitializerKind.Expression) return current;
      const initializer = bindingInitializer.value;
      if (seen.all().includes(symbol)) return current;
      seen.push(symbol);
      current = fileInSkipTypeAssertions(hir, initializer);
    }
  }

  findValueShownAsDefault(this: Pinned<FileScan>, object: ExprId, seen: Pinned<Vec<SymbolId>>): ExprId | null {
    const hir = this.hir;
    const id = this.skipVariables(object, seen);
    const kind = hir.exprs[id].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const helpers = this.input.knownHelpers;
    const input = new ResolveInput(this.input.files, this.input.graph, helpers);
    const callee = resolveCallee(input, this.file, hir.calls[call].callee);
    if (callee === null) return null;
    const helper = callee.helper(helpers);
    if (helper === null) return null;
    if (helper === Helper.ToEsModule || helper === Helper.ImportStar || helper === Helper.ImportDefault) {
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      return rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    }
    return null;
  }

  isImportCallWithOptions(this: Pinned<FileScan>, site: ImportSite): boolean {
    const call = importSiteKindCall(site.kind);
    if (call === null) return false;
    const kind = this.hir.exprs[call].kind;
    return kind.kind === ExprKindTag.ImportCall && kind.args.len > 1;
  }

  /**
   * A type that isn't known until the program runs gives the module that another import has made of the file with that
   * type.
   */
  addFormsThatOptionsMayAskFor(this: Pinned<FileScan>, site: ImportSite, region: usize, targets: Lasting<ModuleRef[]>): void {
    if (
      !this.isImportCallWithOptions(site) ||
      fileInIsImportAttributeSettled(this.hir, site.attributes, KNOWN_type) ||
      writesOutOptionsWithoutType(this.hir, site)
    )
      return;
    const files = this.input.files;
    const paths = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const target of targets) if (target.kind === ModuleRefKind.File) paths.insert(files.module(target.value).path.text);
    for (const form of files.codeGraph.compiledFiles) {
      if (!isCodeForm(files, form) || !paths.has(files.module(form).path.text)) continue;
      const module: ModuleRef = { kind: ModuleRefKind.File, value: form };
      this.addFileLoadedByCall(module);
      this.units.interests.room[region].push({ kind: InterestKind.FileLeftToLoader, value: form });
      this.units.interests.room[region].push({ kind: InterestKind.EveryExport, value: module });
    }
  }

  isWrittenOut(this: Pinned<FileScan>, specifier: ExprId): boolean {
    if (this.input.files.hir(this.file).exprs[specifier].kind.kind === ExprKindTag.String) return true;
    return false;
  }

  findBuiltinBehind(this: Pinned<FileScan>, source: ParsedSource, expression: ExprId, seen: Pinned<Vec<SymbolId>>): BuiltinId | null {
    const hir = this.hir;
    const written = fileInSkipTypeAssertions(hir, expression);
    const builtin = source.builtins.builtinOfExpression(written);
    if (builtin !== null) return builtin;
    const held = this.skipVariables(written, seen);
    const builtin2 = source.builtins.builtinOfExpression(held);
    if (builtin2 !== null) return builtin2;
    const key = fileInMemberKey(hir, held);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === KNOWN_default) {
      const value = this.findValueShownAsDefault(object, seen);
      if (value !== null) return this.findBuiltinBehind(source, value, seen);
    }
    const id = this.findBuiltinBehind(source, object, seen);
    if (id === null) return null;
    const holder = canonicalId(id);
    const builtinName = findName(this.input.files.atoms.bytes(name));
    if (builtinName === null) return null;
    const memberLookup = member(holder, builtinName);
    if (memberLookup.kind === MemberLookupKind.Found) return memberLookup.value;
    return null;
  }

  addStoresOfLoaderFunctions(this: Pinned<FileScan>): void {
    const files = this.input.files;
    const hir = this.hir;
    const source = parsedSource(files, this.file);
    if (source === null) return;
    const decisions = filesAnalysis(files, this.file).decisions;
    for (const table of source.builtins.tablesOfLoadersWritten) {
      if (!decisions.isDeadExpr(table) && !this.isFoldedAway(table)) {
        this.addInterest(table, { kind: InterestKind.StoreOfLoaderFunction, value: null });
      }
    }
    if (!source.builtins.mentioned.some(x => canonicalId(x) === BuiltinId.NodeModule)) return;
    const end = this.hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      if (kind.kind !== ExprKindTag.Assign) continue;
      const target = kind.target;
      if (decisions.isDeadExpr(expression)) continue;
      const stored = this.findBuiltinBehind(source, target, pinned(new Vec<u32>(64)));
      if (stored !== null && isLoaderFunction(stored) && !this.isFoldedAway(expression)) {
        const loaderHook = loaderHookFind(stored);
        const replaced: [ExprId, LoaderHook] | null = loaderHook !== null ? [expression, loaderHook] : null;
        const interest: Interest = { kind: InterestKind.StoreOfLoaderFunction, value: replaced };
        this.addInterest(expression, interest);
      }
    }
  }

  addFilesSpelled(this: Pinned<FileScan>): void {
    for (const text of this.input.graph.textsThatSpellFilesIn(this.file)) {
      this.addInterest(text.text, { kind: InterestKind.FileSpelled, value: text.spelled });
    }
  }

  scan(this: Pinned<FileScan>, asksWhatFilesSpell: boolean): Pinned<FileUnits> {
    this.findSites();
    this.collectUnits();
    const regionCount = this.units.units.length + 1;
    const each = pinned(new Vec<Interest>());
    this.units.interests.become(vecOf(madeTimes(regionCount, () => each.clone())));
    const all = pinned(new Vec<boolean>());
    all.reserve(regionCount);
    for (let i = 0; i < regionCount; i++) all.push(false);
    this.units.isRegionReached.become(all);
    const all2 = this.unitsReachedTogether.taken().all();
    for (const [first, second] of all2) this.units.interests.room[first + 1].push({ kind: InterestKind.Piece, value: second });
    this.addReferences();
    this.addMembers();
    this.addRequests();
    this.addSites();
    this.addHolders();
    this.addDestructuredHolders();
    this.addLoads();
    this.addLoadsByUnknownNames();
    if (asksWhatFilesSpell) this.addFilesSpelled();
    this.addStartsOfWorkers();
    this.addModuleObjects();
    this.addStoresOfLoaderFunctions();
    this.addImportsOfElements();
    this.dropRepeatedInterests();
    return this.units.moved();
  }

  dropRepeatedInterests(this: Pinned<FileScan>): void {
    const seen = pinned(HashSet.default2<Interest, typeof OfProgramReachInterest>(OfProgramReachInterest));
    for (const interests of this.units.interests.all()) {
      if (interests.length < 2) continue;
      if (interests.length <= MOST_COMPARED_ONE_BY_ONE) {
        let kept: usize = 0;
        const end = interests.length;
        for (let at = 0; at < end; at++) {
          const interest = interests.room[at];
          if (!subarray(interests.room, 0, kept).some(other => equalsInterest(other, interest))) {
            interests.room[kept] = interest;
            kept++;
          }
        }
        interests.truncate(kept);
        continue;
      }
      seen.places.clear();
      seen.all.length = 0;
      interests.retain(given => seen.insert(given));
    }
  }
}

const UNIT_NOT_ASKED: u32 = 0xffffffff;

const NO_UNIT: u32 = 0xffffffff - 1;

const MOST_COMPARED_ONE_BY_ONE: usize = 16;

export function exportedItemHash_2238(self: ExportedItem, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ExportedItemKind.Variable:
      self.value.hash2(state);
      return;
    case ExportedItemKind.Name: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ExportedItemKind.Namespace: {
      const self0 = self.value;
      moduleRefHash_40(self0, state);
      return;
    }
  }
}

export const enum ExportedItemKind {
  Variable,
  Name,
  Namespace,
}
export type ExportedItem =
  | { readonly kind: ExportedItemKind.Variable; readonly value: Sym }
  | { readonly kind: ExportedItemKind.Name; readonly value: SyntheticExportId }
  | { readonly kind: ExportedItemKind.Namespace; readonly value: ModuleRef };

function exportedItemOf(binding: ExportBinding): ExportedItem {
  switch (binding.kind) {
    case ExportBindingKind.Variable: {
      const defined = binding.value;
      return { kind: ExportedItemKind.Variable, value: defined };
    }
    case ExportBindingKind.Namespace:
      return { kind: ExportedItemKind.Namespace, value: moduleWithCode(binding.module) };
    case ExportBindingKind.Indirect:
      return { kind: ExportedItemKind.Namespace, value: moduleWithCode(binding.module) };
    case ExportBindingKind.Synthetic: {
      const export_ = binding.value;
      return { kind: ExportedItemKind.Name, value: export_ };
    }
  }
}

function runsWhenImported(graph: ModuleGraph, module: ModuleRef): boolean {
  let file: FileId;
  switch (module.kind) {
    case ModuleRefKind.File:
      file = module.value;
      break;
    case ModuleRefKind.Facade:
      file = module.value;
      break;
    case ModuleRefKind.Inner:
    case ModuleRefKind.Check:
      return true;
    case ModuleRefKind.Runtime:
    case ModuleRefKind.External:
      return false;
  }
  return !moduleGraphHasRecord(graph, file) || !moduleGraphHasNoSideEffects(graph, file);
}

function findQuietFile(graph: ModuleGraph, module: ModuleRef): FileId | null {
  if (module.kind === ModuleRefKind.File) {
    const file = module.value;
    if (!runsWhenImported(graph, module)) return file;
  }
  if (module.kind === ModuleRefKind.Facade) {
    const file = module.value;
    if (!runsWhenImported(graph, module)) return file;
  }
  return null;
}

class Exporter implements Value {
  constructor(
    readonly file: FileId,
    readonly isByStar: boolean,
  ) {}

  withIsByStar(value: boolean): Exporter {
    "use inline";
    return new Exporter(this.file, value);
  }
}

function findExporter(exporters: Lasting<Exporter[]>, file: FileId): Exporter | null {
  const position = searchBy(exporters, x => fileIdCmp(x.file, file));
  const result = position instanceof ThrownUsize ? null : position;
  return result !== null ? exporters[result] : null;
}

class OfFollowedImport {
  static hashOne(key: [FileId, ExportedItem]): u64 {
    return partsHashOne<[FileId, ExportedItem]>(key, fileIdAndExportedItemHash);
  }

  static eq(key: [FileId, ExportedItem], other: [FileId, ExportedItem]): boolean {
    return key[0] === other[0] && equalsExportedItem(key[1], other[1]);
  }
}

const enum StepKind {
  Enter,
  FollowLook,
}
type Step =
  | { readonly kind: StepKind.Enter; readonly first: FileId; readonly second: u32 }
  | { readonly kind: StepKind.FollowLook; readonly value: ModuleRef };

const FEWEST_STEPS_OF_A_ROUND: usize = 0x200;

const FEWEST_STEPS_OF_A_TASK: usize = 16;

const TASKS_OF_A_LARGE_ROUND: usize = 0x1000;

class Found implements Value {
  constructor(
    readonly steps: Inline<Pinned<Vec<Step>>>,
    readonly namesAwaitingExporter: Inline<Pinned<Vec<[FileId, SemaAtom]>>>,
    readonly membersRead: Inline<Pinned<Vec<[Sym, FileId]>>>,
    readonly loadsByUnknownNames: Inline<Pinned<Vec<[FileId, SemaAtom | null]>>>,
    readonly filesSpelled: Inline<Pinned<Vec<[FileId, FileId]>>>,
    readonly filesLeftToLoader: Inline<Pinned<Vec<FileId>>>,
    public loadsIsolatedCode: boolean,
    readonly filesNamingWays: Inline<Pinned<Vec<FileId>>>,
    readonly filesExposingGlobalObject: Inline<Pinned<Vec<FileId>>>,
    readonly replacedLoaderHooks: Inline<Pinned<Vec<ReplacedLoaderHook>>>,
    readonly deletionsFromModuleCache: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly storesIntoModuleCache: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly placesThatHandModuleCacheOn: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    public storesLoaderFunction: boolean,
    readonly filesThatComputedNamesMayAskFor: Inline<Pinned<Vec<FileId>>>,
    readonly readersOfBuiltInModules: Inline<Pinned<Vec<[FileId, RuntimeModule]>>>,
  ) {}

  static default(): Pinned<Found> {
    "use inline";
    return new Found(
      /* steps */ new Vec<Step>(),
      /* namesAwaitingExporter */ new Vec<[u32, u32]>(),
      /* membersRead */ new Vec<[Sym, u32]>(),
      /* loadsByUnknownNames */ new Vec<[u32, u32 | null]>(),
      /* filesSpelled */ new Vec<[u32, u32]>(),
      /* filesLeftToLoader */ new Vec<u32>(),
      /* loadsIsolatedCode */ false,
      /* filesNamingWays */ new Vec<u32>(),
      /* filesExposingGlobalObject */ new Vec<u32>(),
      new Vec<ReplacedLoaderHook>(),
      /* deletionsFromModuleCache */ new Vec<[u32, u32]>(),
      /* storesIntoModuleCache */ new Vec<[u32, u32]>(),
      /* placesThatHandModuleCacheOn */ new Vec<[u32, u32]>(),
      /* storesLoaderFunction */ false,
      /* filesThatComputedNamesMayAskFor */ new Vec<u32>(),
      /* readersOfBuiltInModules */ new Vec<[u32, RuntimeModule]>(),
    );
  }

  append(this: Pinned<Found>, other: Pinned<Found>): void {
    this.namesAwaitingExporter.add(other.namesAwaitingExporter.all());
    other.namesAwaitingExporter.length = 0;
    this.membersRead.add(other.membersRead.all());
    other.membersRead.length = 0;
    this.loadsByUnknownNames.add(other.loadsByUnknownNames.all());
    other.loadsByUnknownNames.length = 0;
    this.filesSpelled.add(other.filesSpelled.all());
    other.filesSpelled.length = 0;
    this.filesLeftToLoader.add(other.filesLeftToLoader.all());
    other.filesLeftToLoader.length = 0;
    this.loadsIsolatedCode ||= other.loadsIsolatedCode;
    this.filesNamingWays.add(other.filesNamingWays.all());
    other.filesNamingWays.length = 0;
    this.filesExposingGlobalObject.add(other.filesExposingGlobalObject.all());
    other.filesExposingGlobalObject.length = 0;
    this.replacedLoaderHooks.add(other.replacedLoaderHooks.all());
    other.replacedLoaderHooks.length = 0;
    this.deletionsFromModuleCache.add(other.deletionsFromModuleCache.all());
    other.deletionsFromModuleCache.length = 0;
    this.storesIntoModuleCache.add(other.storesIntoModuleCache.all());
    other.storesIntoModuleCache.length = 0;
    this.placesThatHandModuleCacheOn.add(other.placesThatHandModuleCacheOn.all());
    other.placesThatHandModuleCacheOn.length = 0;
    this.storesLoaderFunction ||= other.storesLoaderFunction;
    this.filesThatComputedNamesMayAskFor.add(other.filesThatComputedNamesMayAskFor.all());
    other.filesThatComputedNamesMayAskFor.length = 0;
    this.readersOfBuiltInModules.add(other.readersOfBuiltInModules.all());
    other.readersOfBuiltInModules.length = 0;
  }

  holdsWhatWaits(this: Pinned<Found>): boolean {
    "use inline";
    return (
      this.namesAwaitingExporter.length !== 0 ||
      this.membersRead.length !== 0 ||
      this.loadsByUnknownNames.length !== 0 ||
      this.filesSpelled.length !== 0 ||
      this.filesLeftToLoader.length !== 0 ||
      (this.storesLoaderFunction && this.filesThatComputedNamesMayAskFor.length !== 0)
    );
  }
}

class Walk implements Value {
  readonly keepsEveryModuleObjectAt: Inline<Lasting<boolean[]>, 1>;

  get keepsEveryModuleObject(): boolean {
    return this.keepsEveryModuleObjectAt[0];
  }

  set keepsEveryModuleObject(x: boolean) {
    this.keepsEveryModuleObjectAt[0] = x;
  }

  constructor(
    readonly input: Pinned<ProgramReachInput>,
    readonly files: Inline<Pinned<Vec<Pinned<FileUnits> | null>>>,
    readonly exporters: Inline<Pinned<HashMap<ExportedItem, Pinned<Vec<Exporter>>, typeof OfExportedItem>>>,
    readonly isBarrel: Inline<Pinned<Vec<boolean>>>,
    readonly isRunByCall: Inline<Pinned<Vec<boolean>>>,
    readonly waitsForCall: Inline<Pinned<Vec<boolean>>>,
    readonly takers: Inline<Pinned<HashMap<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>>>,
    readonly commonjsFileMayBeMain: boolean,
    readonly anyFileMayBeMain: boolean,
    readonly everyFileHasModuleObject: boolean,
    readonly runByStatements: ShardedMap<[FileId, FileId], true, typeof OfFileIdAndFileId>,
    readonly followedImports: ShardedMap<[FileId, ExportedItem], true, typeof OfFollowedImport>,
    readonly namesLookedFor: ShardedMap<[FileId, SemaAtom], true, typeof OfFileIdAndAtomAtom>,
    readonly namesReadFromObjects: ShardedMap<[FileId, SemaAtom], true, typeof OfFileIdAndAtomAtom>,
    readonly namesAskedOfStars: ShardedMap<[FileId, SemaAtom], true, typeof OfFileIdAndAtomAtom>,
    readonly boundVariables: ShardedMap<Sym, true, typeof OfSym>,
    readonly reachedBindings: ShardedMap<Sym, boolean, typeof OfSym>,
    keepsEveryModuleObject: boolean,
    readonly required: ShardedMap<[ModuleRef, ModuleRef], true, typeof OfModuleRefAndModuleRef>,
    readonly objectsHandedOn: ShardedMap<Sym, true, typeof OfSym>,
    readonly membersRead: ShardedMap<[Sym, FileId], true, typeof OfSymAndFileId>,
    readonly namesAwaitingExporter: Inline<Pinned<HashMap<FileId, Pinned<Vec<SemaAtom>>, typeof OfFileId>>>,
    readonly filesReadingMembers: Inline<Pinned<HashMap<Sym, Pinned<Vec<FileId>>, typeof OfSym>>>,
    readonly enumsRelyingOn: Inline<Pinned<HashMap<Sym, Pinned<Vec<Sym>>, typeof OfSym>>>,
  ) {
    this.keepsEveryModuleObjectAt = [keepsEveryModuleObject];
  }

  static new(input: Pinned<ProgramReachInput>, inParallel: (a: usize, b: (a: usize) => void) => void): Pinned<Walk> {
    const all = input.files.codeGraph.compiledFiles;
    const scans = pinned(new Vec<[u32, Pinned<FileUnits> | null]>());
    for (const item of all) {
      if (input.sources.kind(item).kind !== SourceKindTag.Program) continue;
      scans.push([item, null]);
    }
    const steps = StepClock.new(Stage.BindModules);
    const fileUnitss = scans.all();
    const largestFirst = pinned(new Vec<One<[u32, Pinned<FileUnits> | null]>>());
    largestFirst.reserve(fileUnitss.length);
    for (let i = 0; i < fileUnitss.length; i++) largestFirst.push(oneOf(fileUnitss, i));
    sortByU64(largestFirst.all(), (scan: One<[FileId, Pinned<FileUnits> | null]>): u64 => {
      const size = input.files.hir(scan[0][0]).exprs.length;
      return numberOfPair(0xffffffff - size, scan[0][0] >>> 0);
    });
    const whatFilesSpell = asksWhatFilesSpell(input);
    forEachMut2(largestFirst.all(), inParallel, (scan: One<[FileId, Pinned<FileUnits> | null]>): void => {
      const fileScan = FileScan.new(input, scan[0][0]);
      const next = fileScan.scan(whatFilesSpell);
      scan[0] = [scan[0][0], next];
    });
    steps.end("reach: scan files");
    const end = input.files.modules.length;
    const files = pinned(new Vec<Pinned<FileUnits> | null>());
    files.reserve(end);
    for (let i = 0; i < end; i++) files.push(null);
    const scansFileUnitss = scans.all();
    const scannedFiles = pinned(new Vec<u32>());
    scannedFiles.reserve(scansFileUnitss.length);
    for (const item of scansFileUnitss) scannedFiles.push(item[0]);
    const fileUnitss2 = scans.all();
    for (const [file, units] of fileUnitss2) files.room[file] = units;
    const stepsBeside: [
      [Pinned<Vec<boolean>>, Pinned<Vec<boolean>>],
      [
        Pinned<HashMap<ExportedItem, Pinned<Vec<Exporter>>, typeof OfExportedItem>>,
        Pinned<HashMap<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>>,
      ],
    ] = runStepsBeside(
      input.beside,
      steps,
      ["reach: barrels, files run by calls", "who hands on what"],
      (): [Pinned<Vec<boolean>>, Pinned<Vec<boolean>>] => [findBarrels(input, files.all()), findFilesRunByCalls(input, files.all())],
      (): [
        Pinned<HashMap<ExportedItem, Pinned<Vec<Exporter>>, typeof OfExportedItem>>,
        Pinned<HashMap<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>>,
      ] => findWhoHandsOnWhat(input, files.all(), scannedFiles.all()),
    );
    const isBarrel = stepsBeside[0][0];
    const isRunByCall = stepsBeside[0][1];
    const exporters = stepsBeside[1][0];
    const takers = stepsBeside[1][1];
    const isRunByCallAll = isRunByCall.all();
    const count = isRunByCallAll.length;
    const waitsForCall = pinned(new Vec<boolean>());
    waitsForCall.reserve(count);
    for (let i = 0; i < count; i++) {
      waitsForCall.push(isRunByCallAll[i] && findQuietFile(input.graph, { kind: ModuleRefKind.File, value: i }) !== null);
    }
    const entryPoints = input.sources.getEntryPoints();
    let left = input.files.codeGraph.compiledFiles;
    let anyFileMayBeMain: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const source = parsedSource(input.files, left2[0]);
      if (source === null) continue;
      if (source.builtins.mayStorePathOfMainModule) {
        anyFileMayBeMain = true;
        break;
      }
    }
    const commonjsFileMayBeMain = anyFileMayBeMain || entryPoints.some(x => moduleGraphKind(input.graph, x.file) === ModuleKind.CommonJs);
    const everyFileHasModuleObject = input.graph.plan.runsTests;
    return new Walk(
      input,
      files.moved(),
      exporters.moved(),
      isBarrel.moved(),
      isRunByCall.moved(),
      waitsForCall.moved(),
      takers.moved(),
      commonjsFileMayBeMain,
      anyFileMayBeMain,
      everyFileHasModuleObject,
      /* runByStatements */ ShardedMap.new(OfFileIdAndFileId),
      /* followedImports */ ShardedMap.new(OfFollowedImport),
      /* namesLookedFor */ ShardedMap.new(OfFileIdAndAtomAtom),
      /* namesReadFromObjects */ ShardedMap.new(OfFileIdAndAtomAtom),
      /* namesAskedOfStars */ ShardedMap.new(OfFileIdAndAtomAtom),
      /* boundVariables */ ShardedMap.new(OfSym),
      /* reachedBindings */ ShardedMap.new<Sym, boolean, typeof OfSym>(OfSym),
      /* keepsEveryModuleObject */ false,
      /* required */ ShardedMap.new(OfModuleRefAndModuleRef),
      /* objectsHandedOn */ ShardedMap.new(OfSym),
      /* membersRead */ ShardedMap.new(OfSymAndFileId),
      /* namesAwaitingExporter */ HashMap.default2(OfFileId),
      /* filesReadingMembers */ HashMap.default2(OfSym),
      /* enumsRelyingOn */ HashMap.default2(OfSym),
    );
  }

  findModule(this: Pinned<Walk>, module: ModuleRef): [FileId, usize] | null {
    let file: u32;
    let callback: u32 | null;
    switch (module.kind) {
      case ModuleRefKind.File:
        file = module.value;
        callback = null;
        break;
      case ModuleRefKind.Facade:
        file = module.value;
        callback = null;
        break;
      case ModuleRefKind.Inner: {
        const { file: file2, callback: callback2 } = module;
        file = file2;
        callback = callback2;
        break;
      }
      case ModuleRefKind.Check:
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return null;
    }
    const callback2 = callback;
    const units = this.files.room[file];
    if (units === null) return null;
    let index: usize;
    if (callback2 !== null) {
      const finish = units.innerModules.lookUp(callback2);
      if (finish === undefined) return null;
      index = finish;
    } else {
      index = 0;
    }
    return [file, index];
  }

  moduleUnits(this: Pinned<Walk>, given: [FileId, usize]): Pinned<ModuleUnits> {
    "use inline";
    const [file, index] = given;
    const units = this.files.room[file]!;
    return units.modules.room[index];
  }

  hasStoredNames(this: Pinned<Walk>, module: ModuleRef): boolean {
    "use inline";
    if (module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Inner) {
      const shape = this.input.graph.shape(module);
      if (shape === Shape.Names || shape === Shape.Value) return true;
      return false;
    }
    return false;
  }

  isRequestWaiting(this: Pinned<Walk>, file: FileId, target: ModuleRef): boolean {
    if (target.kind !== ModuleRefKind.File) return false;
    const target2 = target.value;
    const isStarTarget = (units: Pinned<FileUnits>): boolean => units.starTargets.all().includes(target2);
    if (!this.isBarrel.room[file]) return false;
    const file2 = this.files.room[file];
    if (file2 !== null && isStarTarget(file2)) return false;
    const comesFromTarget = (defined: Sym): boolean => {
      const exporters = this.exporters.get({ kind: ExportedItemKind.Variable, value: defined });
      return defined.file === target2 || (exporters !== null && findExporter(exporters.all(), target2) !== null);
    };
    const all = moduleGraphExports(this.input.graph, file);
    let found: boolean = false;
    for (const item of all) {
      if (item.isFromStarExport) continue;
      const binding = item.binding;
      let holds: boolean;
      switch (binding.kind) {
        case ExportBindingKind.Variable: {
          const defined = binding.value;
          holds = comesFromTarget(defined);
          break;
        }
        case ExportBindingKind.Namespace:
          holds = equalsModuleRef(binding.module, { kind: ModuleRefKind.File, value: target2 });
          break;
        case ExportBindingKind.Indirect:
          holds = equalsModuleRef(binding.module, { kind: ModuleRefKind.File, value: target2 });
          break;
        case ExportBindingKind.Synthetic: {
          const export_ = binding.value;
          holds = equalsModuleRef(moduleGraphSyntheticExport(this.input.graph, export_).module, {
            kind: ModuleRefKind.File,
            value: target2,
          });
          break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  readsThis(this: Pinned<Walk>, file: FileId, function_: FnId): boolean {
    const hir = this.input.files.hir(file);
    const bound = this.input.files.bound(file);
    if (fileInRuntimeFunctionKind(hir, function_) === FnKind.Arrow) return false;
    if (bound.fns[function_].containsThis || (bound.functionFlags(function_) & FUNCTION_FLAGS_HAS_DIRECT_EVAL) !== 0) return true;
    const units = this.files.room[file];
    if (units !== null) {
      const jsxTakesThis = (): boolean => filesAnalysis(this.input.files, file).jsxTakesThis();
      makeOnce(units.thisPositionsAt, 0, () => ThisPositions.of(hir, jsxTakesThis()));
      catchUp();
      const positions = units.thisPositionsAt[0]!;
      return positions.evaluatesOwnThis(hir, function_);
    }
    const jsxTakesThis = filesAnalysis(this.input.files, file).jsxTakesThis();
    return evaluatesOwnThis(hir, function_, jsxTakesThis);
  }

  canReadThis(this: Pinned<Walk>, defined: Sym): boolean {
    const { file, id } = defined;
    const hir = this.input.files.hir(file);
    const bound = this.input.files.bound(file);
    if (!bound.isStableBinding(id)) return true;
    const bindingInitializer = bound.bindingInitializer(hir, id);
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Function: {
        const function_ = bindingInitializer.value;
        return this.readsThis(file, function_);
      }
      case BindingInitializerKind.Expression: {
        const initializer = bindingInitializer.value;
        const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
        switch (kind.kind) {
          case ExprKindTag.Fn: {
            const function_ = kind.value;
            return this.readsThis(file, function_);
          }
          case ExprKindTag.Class:
            return false;
          case ExprKindTag.Call: {
            const call = kind.value;
            return this.canResultReadThis(file, hir.calls[call].callee);
          }
          default:
            return true;
        }
        break;
      }
      case BindingInitializerKind.Class:
      case BindingInitializerKind.Namespace:
      case BindingInitializerKind.Enum:
        return false;
      default:
        return true;
    }
  }

  /** `export const load = make_load(..)`: whether a function that `callee` returns reads its own `this`. */
  canResultReadThis(this: Pinned<Walk>, file: FileId, callee: ExprId): boolean {
    const hir = this.input.files.hir(file);
    const bound = this.input.files.bound(file);
    const callee2 = fileInSkipTypeAssertions(hir, callee);
    const binding = bound.binding(callee2);
    if (binding.kind !== BindingTag.Symbol) return true;
    const symbol = binding.value;
    if (hir.exprs[callee2].kind.kind !== ExprKindTag.Ident) return true;
    const importBinding2 = moduleGraphImportBinding(this.input.graph, file, symbol);
    let maker: Sym;
    if (importBinding2.kind === ImportBindingKind.Local) {
      maker = new Sym(file, symbol);
    } else {
      if (importBinding2.kind === ImportBindingKind.Variable && !this.input.mocksAnyModule) maker = importBinding2.value;
      else return true;
    }
    const maker2 = maker;
    const hir2 = this.input.files.hir(maker2.file);
    const bound2 = this.input.files.bound(maker2.file);
    const function_ = findStableFunction(hir2, bound2, maker2.id);
    if (function_ === null) return true;
    if ((hir2.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR | FLAGS_AMBIENT | FLAGS_REPLACED_BODY)) !== 0) return true;
    const canReadThis = (returned: ExprId): boolean => {
      const returned2 = fileInSkipTypeAssertions(hir2, returned);
      const kind = hir2.exprs[returned2].kind;
      if (kind.kind === ExprKindTag.Fn) {
        const function2 = kind.value;
        return this.readsThis(maker2.file, function2);
      }
      if (kind.kind === ExprKindTag.Ident) {
        const binding = bound2.binding(returned2);
        if (binding.kind === BindingTag.Symbol) {
          const bindingSymbol = binding.value;
          const stableFunction = findStableFunction(hir2, bound2, bindingSymbol);
          return stableFunction === null || this.readsThis(maker2.file, stableFunction);
        }
        return true;
      }
      return true;
    };
    const body = hir2.fns[function_].body;
    switch (body.kind) {
      case FnBodyKind.None:
        return true;
      case FnBodyKind.Expr: {
        const returned = body.value;
        return canReadThis(returned);
      }
      case FnBodyKind.Block: {
        const range = bound2.fns[function_].returns.range();
        const all = bound2.ids;
        const [from, to] = range;
        let found: boolean = false;
        for (let i = from; i < to; i++) {
          const statement = stmtIdFrom(all[i]);
          const kind = hir2.stmts[statement].kind;
          if (kind.kind !== StmtKindTag.Return || isSomeAnd(exprIdSome(kind.value), some2 => canReadThis(some2))) {
            found = true;
            break;
          }
        }
        return found;
      }
    }
    unreachable();
  }

  isBodyReached(this: Pinned<Walk>, found: [FileId, usize]): boolean {
    "use inline";
    const units = this.files.room[found[0]]!;
    const at = units.modules.room[found[1]].body;
    return Ordered.load(units.isRegionReached.room, at);
  }

  findCommonjsMain(this: Pinned<Walk>): FileId | null {
    const entryPoints = this.input.sources.getEntryPoints();
    return this.input.graph.findCommonjsMain(entryPoints);
  }

  mayHaveModuleObject(this: Pinned<Walk>, file: FileId, units: Pinned<FileUnits>): boolean {
    "use inline";
    return (
      this.everyFileHasModuleObject ||
      this.input.graph.shape({ kind: ModuleRefKind.File, value: file }) !== Shape.EsModule ||
      Ordered.load(units.hasObjectMadeByRequireAt, 0)
    );
  }

  loadsByUnknownNameOutsideUnits(this: Pinned<Walk>, file: FileId): boolean {
    if (this.files.room[file] !== null) return false;
    const source = parsedSource(this.input.files, file);
    const holds =
      source === null ||
      holdsFor(
        source.contents.names,
        names =>
          names.loadsByUnknownName ||
          source.builtins.getLoadsUnknownModules() ||
          names.unknownNamesAt.length !== 0 ||
          (!this.input.isolatesCodeFromDisk && names.filesMissingAtBuildAt.length !== 0),
      );
    return holds;
  }

  loadsIsolatedCodeOutsideUnits(this: Pinned<Walk>, file: FileId): boolean {
    if (!(this.input.isolatesCodeFromDisk && this.files.room[file] === null)) return false;
    const source = parsedSource(this.input.files, file);
    return source !== null && source.contents.names.filesMissingAtBuildAt.length !== 0;
  }

  noteEnumsReliedOn(this: Pinned<Walk>, found: Pinned<Found>, enumeration: Sym): void {
    if (!isEnum(this.input.files.bound(enumeration.file), enumeration.id)) return;
    const known = KnownMemberValues.default();
    const reliedOn = pinned(this.input.knownObjects(known).enumsReliedOn(enumeration));
    const isHandedOn = (other: Sym): boolean => this.objectsHandedOn.has(other);
    if (reliedOn.all().some(x => isHandedOn(x))) {
      const reacher = pinned(new Reacher(this, found));
      reacher.handOnObject(enumeration);
      return;
    }
    for (const other of reliedOn.all()) {
      const relying = this.enumsRelyingOn.getOrInsertWith(other, () => new Vec<Sym>(64));
      relying.push(enumeration);
    }
  }

  keepWhatWaits(this: Pinned<Walk>, found: Pinned<Found>, loads: Pinned<LoadsByUnknownNames>): void {
    while (found.holdsWhatWaits()) {
      const all = found.namesAwaitingExporter.taken().all();
      for (const [exporter, name] of all) {
        if (this.isBodyReached([exporter, 0])) {
          const reacher = pinned(new Reacher(this, found));
          reacher.reachExport({ kind: ModuleRefKind.File, value: exporter }, name);
        } else {
          const atoms = this.namesAwaitingExporter.getOrInsertWith(exporter, () => new Vec<u32>());
          atoms.push(name);
        }
      }
      const syms = found.membersRead.taken().all();
      for (const [enumeration, file] of syms) {
        let isMetBefore = this.objectsHandedOn.has(enumeration);
        if (!isMetBefore) {
          isMetBefore = this.filesReadingMembers.has(enumeration);
        }
        if (!isMetBefore) this.noteEnumsReliedOn(found, enumeration);
        if (this.objectsHandedOn.has(enumeration)) {
          const reacher = pinned(new Reacher(this, found));
          reacher.follow(file, { kind: InterestKind.Binding, value: enumeration });
        } else {
          const readers = this.filesReadingMembers.getOrInsertWith(enumeration, () => new Vec<u32>(64));
          readers.push(file);
        }
      }
      const foundAll = found.loadsByUnknownNames.taken().all();
      for (const [file, nameRead] of foundAll) {
        const reacher = pinned(new Reacher(this, found));
        loads.isAnyReached = true;
        loads.handOnFilesFound(reacher, file, nameRead);
      }
      const all2 = found.filesSpelled.taken().all();
      for (const [file, spelled] of all2) {
        const reacher = pinned(new Reacher(this, found));
        loads.noteFileSpelled(reacher, file, spelled);
      }
      for (const file of found.filesLeftToLoader.taken().all()) {
        const reacher = pinned(new Reacher(this, found));
        loads.takeFileFound(reacher, file);
      }
      // The name goes to the loader's functions, and the loader finds the file by its path.
      if (found.storesLoaderFunction) {
        for (const file of found.filesThatComputedNamesMayAskFor.taken().all()) {
          const reacher = pinned(new Reacher(this, found));
          loads.takeFileFound(reacher, file);
        }
      }
    }
  }

  reachWhereTheProgramStarts(
    this: Pinned<Walk>,
    found: Pinned<Found>,
    loads: Pinned<LoadsByUnknownNames>,
    seededLast: Lasting<FileId[]>,
  ): void {
    const input = this.input;
    const reacher = pinned(new Reacher(this, found));
    if (input.filesAreNamedOutOfSight) {
      for (const file of moduleGraphImportersOfUncompiledCode(input.graph).all()) loads.handOnFilesFound(reacher, file, null);
    }
    if (input.admitsInspector && input.files.codeGraph.entryPoints.length > 0) {
      const entryPoint = input.files.codeGraph.entryPoints[0];
      loads.handOnFilesFound(reacher, entryPoint, null);
    }
    for (const file of input.files.codeGraph.compiledFiles) {
      if (this.loadsByUnknownNameOutsideUnits(file)) loads.handOnFilesFound(reacher, file, null);
      const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
      if (input.mocksAnyModule || moduleGraphIsEveryExportAskedFor(input.graph, module)) reacher.reachEveryExport(module);
    }
    const isReadByEvaluatedText = mayEvaluateText(input.files);
    if (isReadByEvaluatedText || input.graph.runsCodeOutOfSight) reacher.handOnDataObjects();
    const isReadByCodeFromDisk = input.filesStartedByRunner.length !== 0;
    const waitsForStart = pinned(new Vec<u32>());
    const startsOfWorkers = input.startsOfWorkers;
    for (const [file, , entryPoint] of startsOfWorkers) {
      if (this.files.room[file] !== null) waitsForStart.push(entryPoint);
      else reacher.reachEveryExport({ kind: ModuleRefKind.File, value: entryPoint });
    }
    for (const entryPoint of input.sources.getEntryPoints()) {
      if (seededLast.includes(entryPoint.file)) continue;
      const file = entryPoint.file;
      if (!waitsForStart.all().includes(file)) reacher.reachEveryExport({ kind: ModuleRefKind.File, value: entryPoint.file });
      if (isReadByCodeFromDisk || isReadByEvaluatedText) {
        reacher.reachModuleObject(entryPoint.file, ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped });
      }
    }
  }

  runRound(
    this: Pinned<Walk>,
    lists: Lasting<Pinned<Vec<Step>>[]>,
    found: Pinned<Found>,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): Vec<Pinned<Vec<Step>>> {
    let sum: usize = 0;
    for (const list of lists) sum += list.length;
    const stepsOfATask = Math.max(FEWEST_STEPS_OF_A_TASK, Math.trunc(sum / TASKS_OF_A_LARGE_ROUND));
    const tasks = pinned(new Vec<[Lasting<Step[]>, Pinned<Found>]>());
    for (const part of lists) {
      const count = Math.trunc((part.length + stepsOfATask - 1) / stepsOfATask);
      for (let i = 0; i < count; i++) {
        const from = i * stepsOfATask;
        const to = Math.min(i * stepsOfATask + stepsOfATask, part.length);
        const steps = subarray(part.room, from, to);
        tasks.push([steps, Found.default()]);
      }
    }
    forEachMut<[Lasting<Step[]>, Pinned<Found>]>(tasks.all(), inParallel, given => {
      const reacher = pinned(new Reacher(this, given.value[1]));
      for (const step of given.value[0]) reacher.takeStep(step);
    });
    const foundLists = pinned(new Vec<Pinned<Vec<Step>>>());
    const steps = tasks.all();
    for (const [, foundByTask] of steps) {
      if (foundByTask.steps.length !== 0) foundLists.push(pinned(foundByTask.steps.taken()));
      found.append(foundByTask);
    }
    return foundLists.moved();
  }

  reachEntryPointsSeededLast(this: Pinned<Walk>, found: Pinned<Found>, seededLast: Lasting<FileId[]>): void {
    const input = this.input;
    const reacher = pinned(new Reacher(this, found));
    const handsOnModuleObjects = input.filesStartedByRunner.length !== 0 || mayEvaluateText(input.files);
    for (const file of seededLast) {
      reacher.reachEveryExport({ kind: ModuleRefKind.File, value: file });
      if (handsOnModuleObjects) reacher.reachModuleObject(file, ModuleObjectOwner.EntryPoint, { kind: ModuleObjectUseKind.Escaped });
    }
  }

  listFilesNotAlive(this: Pinned<Walk>): Vec<FileId> {
    const all = this.files.all();
    const vec = pinned(new Vec<u32>());
    for (let item = 0; item < all.length; item++) {
      const f = ([index, units]: [usize, Pinned<FileUnits> | null]): [usize, Pinned<FileUnits>] | null => {
        if (units === null) return null;
        return [index, units];
      };
      const fileUnits = f([item, all[item]]);
      if (fileUnits === null) continue;
      const units = fileUnits[1];
      if (Ordered.load(units.isRegionReached.room, TOP_LEVEL)) continue;
      vec.push(fileUnits[0] >>> 0);
    }
    return vec.moved();
  }

  /**
   * One walk. `seededLast` are seeded when everything else has run dry, and the last of the answer lists the files that
   * were not alive then. The marks only ever get set, so what is alive at the end does not hang on the order.
   */
  run(
    this: Pinned<Walk>,
    inParallel: (a: usize, b: (a: usize) => void) => void,
    seededLast: Lasting<FileId[]>,
  ): [Pinned<Found>, Pinned<LoadsByUnknownNames>, [usize, usize, usize], Pinned<Vec<FileId>>] {
    let notAliveInFront: Pinned<Vec<FileId>> = new Vec<u32>();
    let toSeed: Lasting<FileId[]> | null = seededLast.length !== 0 ? seededLast : null;
    const found = Found.default();
    const loads = LoadsByUnknownNames.default();
    let rounds: usize = 0;
    let stepsOfRounds: usize = 0;
    let otherSteps: usize = 0;
    let lists: Pinned<Vec<Pinned<Vec<Step>>>> = new Vec<Pinned<Vec<Step>>>();
    this.reachWhereTheProgramStarts(found, loads, seededLast);
    for (;;) {
      this.keepWhatWaits(found, loads);
      const x = found.steps.length;
      const all = lists.all();
      let sum: usize = 0;
      for (const item of all) sum += item.length;
      const count = x + sum;
      if (count >= FEWEST_STEPS_OF_A_ROUND) {
        rounds++;
        stepsOfRounds += count;
        lists.push(pinned(found.steps.taken()));
        lists = this.runRound(lists.all(), found, inParallel);
      } else if (lists.length !== 0) {
        for (const part of lists.drainFrom(0)) {
          for (const item of part.all()) found.steps.push(item);
        }
      } else {
        const step = found.steps.length > 0 ? found.steps.pop() : null;
        if (step !== null) {
          otherSteps++;
          const reacher = pinned(new Reacher(this, found));
          reacher.takeStep(step);
        } else {
          const last = toSeed;
          toSeed = null;
          if (last === null) return [found, loads, [rounds, stepsOfRounds, otherSteps], notAliveInFront];
          notAliveInFront = this.listFilesNotAlive();
          this.reachEntryPointsSeededLast(found, last);
        }
      }
    }
  }
}

class LoadsByUnknownNames implements Value {
  constructor(
    public isAnyReached: boolean,
    readonly packages: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    public filesNamedAtRunTime: Pinned<FilesNamedAtRunTime> | null,
    readonly filesSpelled: Inline<Pinned<Vec<[FileId, FileId]>>>,
    public looksAtEveryExport: boolean,
    readonly namesRead: Inline<Pinned<Vec<SemaAtom>>>,
    readonly filesFound: Inline<Pinned<Vec<FileId>>>,
    readonly isFound: Inline<Pinned<HashSet<FileId, typeof OfFileId>>>,
  ) {}

  static default(): Pinned<LoadsByUnknownNames> {
    "use inline";
    return new LoadsByUnknownNames(
      /* isAnyReached */ false,
      /* packages */ HashSet.default2(OfBytes4),
      /* filesNamedAtRunTime */ null,
      /* filesSpelled */ new Vec<[u32, u32]>(),
      /* looksAtEveryExport */ false,
      /* namesRead */ new Vec<u32>(),
      /* filesFound */ new Vec<u32>(),
      /* isFound */ HashSet.default2(OfFileId),
    );
  }

  handOnFilesFound(this: Pinned<LoadsByUnknownNames>, reacher: Pinned<Reacher>, loading: FileId, nameRead: SemaAtom | null): void {
    const input = reacher.walk.input;
    const package_ = packageOf(input.files.module(loading).path.pretty);
    const isFirst = this.packages.all.length === 0;
    const isNewPackage = this.packages.insert(package_);
    if (isFirst) reacher.handOnDataObjects();
    if (nameRead !== null && !input.anyFileIsNamedAtRunTime) {
      if (!this.namesRead.all().includes(nameRead)) {
        this.namesRead.push(nameRead);
        if (!this.looksAtEveryExport) {
          for (const file of this.filesFound.all()) reacher.reachNameReadFromLoad({ kind: ModuleRefKind.File, value: file }, nameRead);
        }
      }
    } else {
      const old = this.looksAtEveryExport;
      this.looksAtEveryExport = true;
      if (!old) {
        for (const file of this.filesFound.all()) reacher.reachEveryExport({ kind: ModuleRefKind.File, value: file });
      }
    }
    if (!isNewPackage || (!isFirst && input.anyFileIsNamedAtRunTime)) return;
    let found: Pinned<Vec<FileId>>;
    if (input.anyFileIsNamedAtRunTime) {
      const isCode = (given: FileId): boolean => input.sources.kind(given).kind === SourceKindTag.Program;
      const all = input.files.codeGraph.compiledFiles;
      const vec = pinned(new Vec<u32>());
      for (const item of all) {
        if (!isCode(item)) continue;
        vec.push(item);
      }
      found = vec;
    } else {
      if (!asksWhatFilesSpell(input)) unreachable();
      const spelledBefore = this.filesSpelled;
      if (this.filesNamedAtRunTime === null) {
        const named = FilesNamedAtRunTime.new(input);
        const all = spelledBefore.taken().all();
        for (const [file, spelled] of all) named.noteSpelled(input, file, spelled);
        this.filesNamedAtRunTime = named;
      }
      const named = this.filesNamedAtRunTime;
      found = named.find(package_);
    }
    for (const file of found.all()) this.takeFileFound(reacher, file);
  }

  takeFileFound(this: Pinned<LoadsByUnknownNames>, reacher: Pinned<Reacher>, file: FileId): void {
    if (!this.isFound.insert(file)) return;
    this.filesFound.push(file);
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    reacher.evaluate(module);
    reacher.reachAnswerOfLoader(module);
    if (this.looksAtEveryExport) {
      reacher.reachEveryExport(module);
      return;
    }
    for (const name of this.namesRead.all()) reacher.reachNameReadFromLoad(module, name);
  }

  noteFileSpelled(this: Pinned<LoadsByUnknownNames>, reacher: Pinned<Reacher>, file: FileId, spelled: FileId): void {
    "use inline";
    const named = this.filesNamedAtRunTime;
    if (named !== null) {
      if (named.noteSpelled(reacher.walk.input, file, spelled)) {
        this.takeFileFound(reacher, spelled);
        return;
      }
      return;
    }
    this.filesSpelled.push([file, spelled]);
  }
}

class Reacher implements Value {
  constructor(
    public walk: Pinned<Walk>,
    readonly found: Pinned<Found>,
  ) {}

  takeStep(this: Pinned<Reacher>, step: Step): void {
    "use inline";
    if (step.kind === StepKind.Enter) {
      const { first: file, second: region } = step;
      this.enterRegion(file, region);
      return;
    }
    const module = step.value;
    this.followLook(module);
  }

  enterRegion(this: Pinned<Reacher>, file: FileId, region: u32): void {
    const units = this.walk.files.room[file]!;
    for (const interest of units.interests.room[region].all()) this.follow(file, interest);
    const index = units.findModuleWithBody(region);
    if (index !== null) this.enterBody([file, index]);
  }

  reachRegion(this: Pinned<Reacher>, file: FileId, region: u32): void {
    const units = this.walk.files.room[file];
    const unit: u32 | null = region >= 1 ? region - 1 : null;
    if (units !== null && unit !== null) {
      const enumeration = units.enumOfUnit.get(unit);
      if (enumeration !== null) this.handOnObject(new Sym(file, enumeration));
    }
    this.runRegion(file, region);
  }

  runRegion(this: Pinned<Reacher>, file: FileId, region: u32): void {
    const units = this.walk.files.room[file];
    if (units === null) return;
    let region2: u32 = region;
    for (;;) {
      if (!(!Ordered.load(units.isRegionReached.room, region2) && !Ordered.exchange(units.isRegionReached.room, region2, true))) break;
      this.found.steps.push({ kind: StepKind.Enter, first: file, second: region2 });
      if (region2 === TOP_LEVEL) break;
      region2 = units.units.room[region2 - 1].regionAround;
    }
  }

  evaluate(this: Pinned<Reacher>, module: ModuleRef): void {
    const walk = this.walk;
    const found = walk.findModule(module);
    if (found !== null) {
      const body = walk.moduleUnits(found).body;
      this.reachRegion(found[0], body);
      return;
    }
    if (found === null && module.kind === ModuleRefKind.Inner) this.reachRegion(module.file, TOP_LEVEL);
  }

  noteStatementRuns(this: Pinned<Reacher>, importer: FileId, module: ModuleRef): void {
    "use inline";
    if (module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade) {
      const target = module.value;
      if (this.walk.waitsForCall.room[target]) this.walk.runByStatements.add([importer, target]);
    }
  }

  reachFilesBetween(this: Pinned<Reacher>, importer: FileId, exportedItem: ExportedItem): void {
    const walk = this.walk;
    const graph = walk.input.graph;
    let definer: ModuleRef;
    switch (exportedItem.kind) {
      case ExportedItemKind.Variable: {
        const defined = exportedItem.value;
        definer = { kind: ModuleRefKind.File, value: defined.file };
        break;
      }
      case ExportedItemKind.Name: {
        const export_ = exportedItem.value;
        definer = moduleGraphSyntheticExport(graph, export_).module;
        break;
      }
      case ExportedItemKind.Namespace:
        definer = exportedItem.value;
        break;
    }
    this.noteStatementRuns(importer, definer);
    if (exportedItem.kind === ExportedItemKind.Variable && exportedItem.value.file === importer) return;
    const exporters = walk.exporters.lookUp(exportedItem);
    if (exporters === undefined) return;
    if (!walk.followedImports.add([importer, exportedItem])) return;
    let isLedByStatement = findExporter(exporters.all(), importer) !== null;
    for (const request of moduleGraphRequests(graph, importer)) {
      const requestTarget = request.target;
      if (!(requestTarget.kind === ModuleRefKind.File || requestTarget.kind === ModuleRefKind.Facade)) continue;
      const target = requestTarget.value;
      const exporter = findExporter(exporters.all(), target);
      if (exporter !== null) {
        isLedByStatement ||= request.kind === ModuleRequestKind.Import;
        if (!exporter.isByStar || !moduleGraphHasNoSideEffects(graph, target) || walk.isRunByCall.room[target]) {
          this.noteStatementRuns(importer, request.target);
          this.evaluate(request.target);
        } else {
          this.reachImportsOfSkippedFile(target);
        }
        this.reachFilesBetween(target, exportedItem);
      }
    }
    if (definer.kind === ModuleRefKind.Runtime) {
      const module = definer.value;
      if (isLedByStatement && moduleGraphKind(graph, importer) !== ModuleKind.CommonJs) {
        this.found.readersOfBuiltInModules.push([importer, module]);
      }
    }
  }

  reachFilesBehindFileReadFrom(this: Pinned<Reacher>, accessed: ModuleRef, export_: SyntheticExportId): void {
    "use inline";
    if (accessed.kind === ModuleRefKind.File || accessed.kind === ModuleRefKind.Facade) {
      const accessed2 = accessed.value;
      this.reachFilesBetween(accessed2, { kind: ExportedItemKind.Name, value: export_ });
    }
  }

  reachImportsOfSkippedFile(this: Pinned<Reacher>, file: FileId): void {
    const graph = this.walk.input.graph;
    for (const request of moduleGraphRequests(graph, file)) {
      if (request.kind !== ModuleRequestKind.Require && runsWhenImported(graph, request.target)) this.evaluate(request.target);
    }
  }

  reachExporter(this: Pinned<Reacher>, module: ModuleRef, binding: ExportBinding): void {
    if (module.kind !== ModuleRefKind.File) return;
    const file = module.value;
    const walk = this.walk;
    const exportedItem = exportedItemOf(binding);
    const isRunByCall = walk.isRunByCall.room[file];
    const exporters = walk.exporters.get(exportedItem);
    const exporter = exporters !== null ? findExporter(exporters.all(), file) : null;
    if (exporter !== null && (!exporter.isByStar || isRunByCall)) this.evaluate(module);
    this.reachFilesBetween(file, exportedItem);
  }

  handOnObject(this: Pinned<Reacher>, enumeration: Sym): void {
    const walk = this.walk;
    const known = KnownMemberValues.default();
    const members = walk.input.knownObjects(known);
    const object = members.findDataObjectSharedBy(enumeration);
    let enumeration2: Sym;
    if (object !== null) enumeration2 = object;
    else if (object === null && isEnum(walk.input.files.bound(enumeration.file), enumeration.id)) enumeration2 = enumeration;
    else return;
    const enumeration22 = enumeration2;
    if (!walk.objectsHandedOn.add(enumeration22)) return;
    const readers = walk.filesReadingMembers.get(enumeration22);
    const all: Lasting<Pinned<Vec<u32>>[]> = readers !== null ? [readers] : [];
    for (const part of all) {
      for (const reader of part.all()) this.follow(reader, { kind: InterestKind.Binding, value: enumeration22 });
    }
    const relying = walk.enumsRelyingOn.get(enumeration22);
    const syms: Lasting<Pinned<Vec<Sym>>[]> = relying !== null ? [relying] : [];
    for (const part of syms) {
      for (const relying of part.all()) this.handOnObject(relying);
    }
  }

  handOnDataObjects(this: Pinned<Reacher>): void {
    const input = this.walk.input;
    const known = KnownMemberValues.default();
    const members = input.knownObjects(known);
    for (const file of input.files.codeGraph.compiledFiles) {
      const object = members.findDataObject(file);
      if (object !== null) this.handOnObject(object);
    }
  }

  reachNameReadFromLoad(this: Pinned<Reacher>, module: ModuleRef, name: SemaAtom): void {
    if (this.walk.hasStoredNames(moduleWithCode(module))) {
      this.reachEveryExport(module);
      return;
    }
    this.reachExport(module, name);
  }

  lookUpIn(this: Pinned<Reacher>, enumeration: Sym): void {
    const { file, id } = enumeration;
    const walk = this.walk;
    const files = walk.input.files;
    const walkFile = walk.files.room[file];
    const unit = walkFile !== null ? walkFile.findUnit(files.hir(file), files.bound(file), id) : null;
    walk.boundVariables.add(enumeration);
    this.runRegion(file, unit !== null ? (unit + 1) >>> 0 : TOP_LEVEL);
  }

  reachBinding(this: Pinned<Reacher>, defined: Sym): boolean {
    "use inline";
    const canReadThis = this.walk.reachedBindings.get(defined);
    if (canReadThis !== null) return canReadThis;
    this.handOnObject(defined);
    const canReadThis2 = this.reachNewBinding(defined);
    this.walk.reachedBindings.insert(defined, canReadThis2);
    return canReadThis2;
  }

  reachNewBinding(this: Pinned<Reacher>, defined: Sym): boolean {
    const { file, id } = defined;
    const walk = this.walk;
    if (walk.files.room[file] !== null) {
      const module = findModuleImportedFrom(walk.input, file, id);
      if (module !== null) this.noteStatementRuns(file, module);
    }
    const binding = moduleGraphImportBinding(walk.input.graph, file, id);
    switch (binding.kind) {
      case ImportBindingKind.Local:
      case ImportBindingKind.Builtin:
      case ImportBindingKind.BuiltinMember:
        break;
      case ImportBindingKind.Variable: {
        const elsewhere = binding.value;
        if (!elsewhere.equals(defined)) {
          this.evaluate({ kind: ModuleRefKind.File, value: file });
          this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: elsewhere });
          return this.reachBinding(elsewhere);
        }
        return true;
      }
      case ImportBindingKind.Namespace: {
        const module = binding.module;
        this.reachEveryExport(module);
        return false;
      }
      case ImportBindingKind.NamespaceRead: {
        const module = binding.module;
        return this.reachExport(module, binding.name);
      }
      case ImportBindingKind.Synthetic: {
        const export_ = binding.value;
        this.evaluate({ kind: ModuleRefKind.File, value: file });
        const module = findModuleImportedFrom(walk.input, file, id);
        if (module !== null) this.evaluate(module);
        this.reachFilesBetween(file, { kind: ExportedItemKind.Name, value: export_ });
        return this.reachName(export_);
      }
      case ImportBindingKind.Exports: {
        const module = binding.module;
        this.reachEveryExport(module);
        return true;
      }
      default:
        return true;
    }
    const files = walk.input.files;
    const walkFile = walk.files.room[file];
    const unit = walkFile !== null ? walkFile.findUnit(files.hir(file), files.bound(file), id) : null;
    walk.boundVariables.add(defined);
    this.reachRegion(file, unit !== null ? (unit + 1) >>> 0 : TOP_LEVEL);
    return walk.canReadThis(defined);
  }

  reachTestedBinding(this: Pinned<Reacher>, defined: Sym): void {
    const { file, id } = defined;
    const walk = this.walk;
    const files = walk.input.files;
    const binding = moduleGraphImportBinding(walk.input.graph, file, id);
    let definingRegion: u32 | null;
    if (binding.kind === ImportBindingKind.Local) {
      const walkFile = walk.files.room[file];
      if (walkFile !== null) {
        const f = (units: Pinned<FileUnits>): u32 | null => {
          const unitsUnit = units.findUnit(files.hir(file), files.bound(file), id);
          if (unitsUnit === null) return null;
          const unit = units.units.room[unitsUnit];
          return unit.isClass ? unit.regionAround : null;
        };
        definingRegion = f(walkFile);
      } else {
        definingRegion = null;
      }
    } else {
      definingRegion = null;
    }
    if (definingRegion !== null) {
      walk.boundVariables.add(defined);
      this.reachRegion(file, definingRegion);
      return;
    }
    this.reachBinding(defined);
  }

  reachExportBinding(this: Pinned<Reacher>, binding: ExportBinding): boolean {
    switch (binding.kind) {
      case ExportBindingKind.Variable: {
        const defined = binding.value;
        return this.reachBinding(defined);
      }
      case ExportBindingKind.Indirect:
        return this.reachExport(binding.module, binding.name);
      case ExportBindingKind.Namespace:
        this.reachEveryExport(binding.module);
        return false;
      case ExportBindingKind.Synthetic: {
        const export_ = binding.value;
        return this.reachName(export_);
      }
    }
  }

  reachStoredName(this: Pinned<Reacher>, module: ModuleRef, name: SemaAtom): boolean {
    const walk = this.walk;
    this.evaluate(module);
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      walk.namesReadFromObjects.add([file, name]);
    }
    const found = walk.findModule(module);
    if (found !== null) {
      const self = walk.moduleUnits(found).stores;
      const units = self.get(name);
      const all: Lasting<Pinned<Vec<u32>>[]> = units !== null ? [units] : [];
      for (const part of all) {
        for (const unit of part.all()) this.reachRegion(found[0], (unit + 1) >>> 0);
      }
    }
    for (const source of walk.input.graph.commonjsExports.sourcesOfSpreadName(module, name).all()) this.reachNamedMember(source, name);
    return !walk.input.graph.ignoresThis(module, name);
  }

  reachFilesBehind(this: Pinned<Reacher>, module: ModuleRef, member: Member): void {
    if (!(module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade || module.kind === ModuleRefKind.Inner)) return;
    const file =
      module.kind === ModuleRefKind.File
        ? module.value
        : module.kind === ModuleRefKind.Facade
          ? module.value
          : module.kind === ModuleRefKind.Inner
            ? module.file
            : unreachable();
    let export_: SyntheticExportId;
    switch (member.kind) {
      case ModulesPlanMemberKind.Variable:
        export_ = member.value;
        break;
      case ModulesPlanMemberKind.Copy:
        export_ = member.value;
        break;
      case ModulesPlanMemberKind.Binding: {
        const defined = member.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: defined });
        return;
      }
      case ModulesPlanMemberKind.Undefined:
      case ModulesPlanMemberKind.Marker:
      case ModulesPlanMemberKind.OnObject:
        return;
    }
    this.reachFilesBetween(file, { kind: ExportedItemKind.Name, value: export_ });
  }

  reachName(this: Pinned<Reacher>, export_: SyntheticExportId): boolean {
    const graph = this.walk.input.graph;
    const graphExport = moduleGraphSyntheticExport(graph, export_);
    if (!this.walk.hasStoredNames(graphExport.module)) {
      this.evaluate(graphExport.module);
      return true;
    }
    const canReadThis = this.reachStoredName(graphExport.module, graphExport.name);
    const commonjs = graph.commonjsExports;
    const returned = commonjs.memberBehindGetter(graphExport.module, graphExport.name);
    if (returned !== null) this.reachFilesBehind(graphExport.module, returned);
    if (returned !== null && returned.kind === ModulesPlanMemberKind.Variable) {
      const returned2 = returned.value;
      return this.reachName(returned2);
    }
    if (returned !== null && returned.kind === ModulesPlanMemberKind.Binding) {
      const returned2 = returned.value;
      return this.reachBinding(returned2);
    }
    return canReadThis;
  }

  reachNamedMember(this: Pinned<Reacher>, module: ModuleRef, name: SemaAtom): boolean {
    this.evaluate(module);
    const graph = this.walk.input.graph;
    const member = graph.memberNamed(module, name) ?? graph.commonjsExports.memberNamed(module, name);
    if (member !== null) this.reachFilesBehind(module, member);
    if (member !== null && (member.kind === ModulesPlanMemberKind.Variable || member.kind === ModulesPlanMemberKind.Copy)) {
      const export_ = member.value;
      return this.reachName(export_);
    }
    if (member !== null && member.kind === ModulesPlanMemberKind.Binding) {
      const defined = member.value;
      return this.reachBinding(defined);
    }
    if (member !== null && member.kind === ModulesPlanMemberKind.OnObject) {
      this.lookAt(module);
      return false;
    }
    return false;
  }

  readNameFromObject(this: Pinned<Reacher>, file: FileId, name: SemaAtom): void {
    "use inline";
    if (this.walk.namesReadFromObjects.add([file, name])) this.readNameFromFilesThatHandItOn(file, name);
  }

  readNameFromFilesThatHandItOn(this: Pinned<Reacher>, file: FileId, name: SemaAtom): void {
    const walk = this.walk;
    const graph = walk.input.graph;
    const atoms = walk.input.files.atoms;
    const fileIds = pinned(new Vec<[u32, u32]>(64));
    fileIds.push([file, name]);
    const pending = fileIds;
    while (pending.length > 0) {
      const [file, name] = pending.pop();
      const read = (source: FileId, name: SemaAtom): void => {
        if (walk.namesReadFromObjects.add([source, name])) {
          pending.push([source, name]);
          return;
        }
      };
      const whatHandsOnNames = moduleGraphFindWhatHandsOnNames(graph, file, name);
      if (whatHandsOnNames !== null) {
        const [source, listed] = whatHandsOnNames;
        if (source.kind === ModuleRefKind.File) {
          const source2 = source.value;
          read(source2, listed);
        }
        continue;
      }
      const all = moduleGraphUnlistedStarsThatBring(graph, file, name);
      for (const [, star] of all) read(star, name);
      if (moduleGraphIsBroughtByStar(graph, file, name)) {
        for (const source of moduleGraphFilesNamedByStars(graph, file)) {
          if (moduleGraphListsExport(graph, { kind: ModuleRefKind.File, value: source }, name, atoms)) read(source, name);
        }
      }
      if (!moduleGraphHasDynamicNames(graph, file) || !moduleGraphTakesExportFromStar(graph, file, name, atoms)) continue;
      // The run searches these stars too, and the name of a file hides the same name behind its own stars.
      for (const request of moduleGraphRequests(graph, file)) {
        const target = request.target;
        if (target.kind === ModuleRefKind.File) {
          const star = target.value;
          if (
            request.isDynamicStarExport &&
            moduleGraphHasDynamicNames(graph, star) &&
            moduleGraphListsExport(graph, request.target, name, atoms)
          )
            read(star, name);
        }
      }
    }
  }

  reachExport(this: Pinned<Reacher>, module: ModuleRef, name: SemaAtom): boolean {
    const moduleRef = moduleWithCode(module);
    if (moduleRef.kind === ModuleRefKind.File) {
      const file = moduleRef.value;
      this.readNameFromObject(file, name);
    }
    return this.reachBoundExport(module, name);
  }

  reachBoundExport(this: Pinned<Reacher>, module: ModuleRef, name: SemaAtom): boolean {
    const walk = this.walk;
    const module2 = moduleWithCode(module);
    if (walk.hasStoredNames(module2)) return this.reachNamedMember(module2, name);
    const exportLookup = moduleGraphFindExport(walk.input.graph, module2, name, walk.input.files.atoms);
    switch (exportLookup.kind) {
      case ExportLookupKind.Found: {
        const binding = exportLookup.value;
        if (binding.kind === ExportBindingKind.Synthetic && module2.kind === ModuleRefKind.File) {
          const copy_ = binding.value;
          const file = module2.value;
          if (walk.input.graph.commonjsExports.mayStayEmpty(copy_)) {
            const units = walk.files.room[file];
            if (units !== null && units.starTargets.length !== 0 && walk.namesAskedOfStars.add([file, name])) {
              this.evaluate(module2);
              for (const target of units.starTargets.all()) {
                this.evaluate({ kind: ModuleRefKind.File, value: target });
                this.reachExport({ kind: ModuleRefKind.File, value: target }, name);
              }
            }
          }
        }
        this.reachExporter(module2, binding);
        return this.reachExportBinding(binding);
      }
      case ExportLookupKind.Unknown:
        this.reachEveryExport(module2);
        return false;
      case ExportLookupKind.Absent: {
        this.evaluate(module2);
        const graph = walk.input.graph;
        if (module2.kind === ModuleRefKind.File) {
          const file = module2.value;
          if (moduleGraphAmbiguousNames(graph, file).includes(name) && walk.namesAskedOfStars.add([file, name])) {
            for (const star of moduleGraphRequests(graph, file)) {
              if (!star.isDynamicStarExport) continue;
              this.reachExport(star.target, name);
            }
          }
        }
        return false;
      }
    }
  }

  lookAt(this: Pinned<Reacher>, module: ModuleRef): void {
    const walk = this.walk;
    const module2 = moduleWithCode(module);
    const found = walk.findModule(module2);
    if (found === null) return;
    const moduleunits = walk.moduleUnits(found);
    if (!Ordered.load(moduleunits.isEveryExportReachedAt, 0) && !Ordered.exchange(moduleunits.isEveryExportReachedAt, 0, true)) {
      this.found.steps.push({ kind: StepKind.FollowLook, value: module2 });
    }
  }

  reachEveryExport(this: Pinned<Reacher>, module: ModuleRef): void {
    "use inline";
    this.evaluate(module);
    this.lookAtAllOf(module);
  }

  lookAtAllOf(this: Pinned<Reacher>, module: ModuleRef): void {
    this.lookAt(module);
    const walk = this.walk;
    const moduleRef = moduleWithCode(module);
    if (moduleRef.kind === ModuleRefKind.File) {
      const file = moduleRef.value;
      if (walk.files.room[file] === null && moduleGraphHasRecord(walk.input.graph, file)) {
        for (const export_ of moduleGraphExports(walk.input.graph, file)) {
          const binding = export_.binding;
          if (binding.kind === ExportBindingKind.Variable) {
            const variable = binding.value;
            this.handOnObject(variable);
          }
        }
      }
    }
  }

  reachWhatObjectShows(this: Pinned<Reacher>, given: [FileId, usize]): void {
    const [file, index] = given;
    const walk = this.walk;
    const graph = walk.input.graph;
    const shown = walk.moduleUnits([file, index]);
    if (!(!Ordered.load(shown.isObjectShownAt, 0) && !Ordered.exchange(shown.isObjectShownAt, 0, true))) return;
    const module = shown.module;
    const iterator: Pinned<Values<SemaAtom, Pinned<Vec<u32>>, Pinned<Vec<u32>>>> = new Values<SemaAtom, Pinned<Vec<u32>>, Pinned<Vec<u32>>>(
      shown.stores.iter<Pinned<Vec<u32>>, Pinned<Vec<u32>>>(),
    );
    const all = shown.partsOfObject.all();
    for (;;) {
      const next = iterator.next<Pinned<Vec<u32>>, Pinned<Vec<u32>>>();
      if (next === null) break;
      for (const unit of next.all()) this.reachRegion(file, (unit + 1) >>> 0);
    }
    for (const unit of all) this.reachRegion(file, (unit + 1) >>> 0);
    for (const source of graph.objectSources(module)) this.reachEveryExport(source);
    if (index !== 0) return;
    for (const export_ of moduleGraphExports(graph, file)) {
      this.readNameFromFilesThatHandItOn(file, export_.name);
      this.reachFilesBetween(file, exportedItemOf(export_.binding));
      this.reachExportBinding(export_.binding);
    }
    for (const request of moduleGraphRequests(graph, file)) if (request.isDynamicStarExport) this.reachEveryExport(request.target);
  }

  followLook(this: Pinned<Reacher>, module: ModuleRef): void {
    const walk = this.walk;
    if (walk.hasStoredNames(module)) {
      const walkEqualsModuleRef = walk.takers.lookUp(module);
      const all: Lasting<Pinned<Vec<ModuleRef>>[]> = walkEqualsModuleRef !== undefined ? [walkEqualsModuleRef] : [];
      for (const part of all) {
        for (const taker of part.all()) this.lookAt(taker);
      }
    }
    const found = walk.findModule(module);
    if (found !== null && walk.isBodyReached(found)) {
      this.reachWhatObjectShows(found);
      return;
    }
    for (const source of walk.input.graph.objectSources(module)) this.lookAt(source);
  }

  enterBody(this: Pinned<Reacher>, found: [FileId, usize]): void {
    const walk = this.walk;
    if (found[1] === 0) {
      const awaited = walk.namesAwaitingExporter.get(found[0]);
      const all: Lasting<Pinned<Vec<u32>>[]> = awaited !== null ? [awaited] : [];
      for (const part of all) {
        for (const name of part.all()) this.reachExport({ kind: ModuleRefKind.File, value: found[0] }, name);
      }
    }
    const entered = walk.moduleUnits(found);
    const module = entered.module;
    if (Ordered.load(entered.isEveryExportReachedAt, 0)) {
      this.reachWhatObjectShows(found);
      return;
    }
    if (walk.hasStoredNames(module) && walk.input.graph.shape(module) === Shape.Value) this.lookAt(module);
  }

  keepModuleObject(this: Pinned<Reacher>, file: FileId): void {
    const units = this.walk.files.room[file]!;
    if (!Ordered.load(units.keepsModuleObjectAt, 0) && !Ordered.exchange(units.keepsModuleObjectAt, 0, true)) {
      this.lookAt({ kind: ModuleRefKind.File, value: file });
    }
  }

  keepEveryModuleObject(this: Pinned<Reacher>, file: FileId): void {
    "use inline";
    this.found.filesNamingWays.push(file);
    this.visitModuleObjects();
  }

  visitModuleObjects(this: Pinned<Reacher>): void {
    const walk = this.walk;
    if (!(!Ordered.load(walk.keepsEveryModuleObjectAt, 0) && !Ordered.exchange(walk.keepsEveryModuleObjectAt, 0, true))) return;
    const all = walk.files.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const units = all[i];
      if (units !== null && walk.mayHaveModuleObject(i, units)) this.lookAt({ kind: ModuleRefKind.File, value: i });
    }
    this.handOnDataObjects();
  }

  noteAnswerOfRequire(this: Pinned<Reacher>, referrer: ModuleRef, target: ModuleRef): void {
    "use inline";
    const walk = this.walk;
    if (walk.anyFileMayBeMain || walk.input.graph.shape(referrer) !== Shape.EsModule) this.giveModuleObject(target);
  }

  giveModuleObject(this: Pinned<Reacher>, module: ModuleRef): void {
    const walk = this.walk;
    if (module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade) {
      const file = module.value;
      const units = walk.files.room[file];
      if (
        units !== null &&
        !Ordered.load(units.hasObjectMadeByRequireAt, 0) &&
        !Ordered.exchange(units.hasObjectMadeByRequireAt, 0, true) &&
        Ordered.load(walk.keepsEveryModuleObjectAt, 0)
      )
        this.lookAt({ kind: ModuleRefKind.File, value: file });
    }
  }

  reachAnswerOfLoader(this: Pinned<Reacher>, module: ModuleRef): void {
    this.reachNamesLoaderLooksFor(module);
    const graph = this.walk.input.graph;
    const all = moduleGraphFormsRequireChecksFirst(graph, module);
    for (const [, form] of all) {
      const form2: ModuleRef = { kind: ModuleRefKind.File, value: form };
      // Code at the path answers with all of its exports if something else has loaded it.
      if (moduleGraphInterop(graph, form2).kind !== ModuleKind.Data) {
        this.reachNamesLoaderLooksFor(form2);
        this.lookAt(form2);
      }
    }
  }

  reachNamesLoaderLooksFor(this: Pinned<Reacher>, module: ModuleRef): void {
    this.giveModuleObject(module);
    const input = this.walk.input;
    const atoms = input.files.atoms;
    const names = esModule;
    const atomsNames = atoms.lookup(letters("module.exports"));
    for (const name of [names, atomsNames] as const) {
      if (name === null) continue;
      if (moduleGraphFindExport(input.graph, module, name, atoms).kind === ExportLookupKind.Found) this.reachExport(module, name);
    }
  }

  reachModuleObject(this: Pinned<Reacher>, file: FileId, owner: ModuleObjectOwner, objectUse: ModuleObjectUse): void {
    if (owner === ModuleObjectOwner.EntryPoint && !this.walk.commonjsFileMayBeMain) return;
    switch (objectUse.kind) {
      case ModuleObjectUseKind.Tested:
        this.found.filesNamingWays.push(file);
        return;
      case ModuleObjectUseKind.HolderEscaped:
        this.found.filesExposingGlobalObject.push(file);
        this.visitModuleObjects();
        return;
    }
    if (owner === ModuleObjectOwner.EntryPoint) {
      this.keepEveryModuleObject(file);
      return;
    }
    switch (objectUse.kind) {
      case ModuleObjectUseKind.ParentTested:
      case ModuleObjectUseKind.Parent:
      case ModuleObjectUseKind.Children:
      case ModuleObjectUseKind.Escaped:
        this.keepEveryModuleObject(file);
        return;
      case ModuleObjectUseKind.Field:
        if (objectUse.value === ModuleField.Id && this.walk.findCommonjsMain() === null) {
          this.found.filesNamingWays.push(file);
          return;
        }
        return;
      case ModuleObjectUseKind.Object:
        if (owner === ModuleObjectOwner.OwnFile) {
          this.keepModuleObject(file);
          return;
        }
        if (owner === ModuleObjectOwner.Related) return;
        unreachable();
    }
  }

  follow(this: Pinned<Reacher>, file: FileId, interest: Interest): void {
    const walk = this.walk;
    switch (interest.kind) {
      case InterestKind.Unit: {
        const unit = interest.value;
        this.reachRegion(file, (unit + 1) >>> 0);
        return;
      }
      case InterestKind.Piece: {
        const unit = interest.value;
        this.runRegion(file, (unit + 1) >>> 0);
        return;
      }
      case InterestKind.LoadByUnknownName:
        this.found.loadsByUnknownNames.push([file, null]);
        return;
      case InterestKind.NameReadFromLoadByUnknownName: {
        const name = interest.value;
        this.found.loadsByUnknownNames.push([file, name]);
        return;
      }
      case InterestKind.LoadOfIsolatedCode:
        this.found.loadsIsolatedCode = true;
        return;
      case InterestKind.FileSpelled: {
        const spelled = interest.value;
        this.found.filesSpelled.push([file, spelled]);
        return;
      }
      case InterestKind.FileLeftToLoader: {
        const found = interest.value;
        this.found.filesLeftToLoader.push(found);
        return;
      }
      case InterestKind.FileThatComputedNameMayAskFor: {
        const found = interest.value;
        this.found.filesThatComputedNamesMayAskFor.push(found);
        return;
      }
      case InterestKind.TestedBinding: {
        const defined = interest.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: defined });
        this.reachTestedBinding(defined);
        return;
      }
      case InterestKind.KnownVariable: {
        const variable = interest.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: variable });
        return;
      }
      case InterestKind.KnownMember: {
        const enumeration = interest.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: enumeration });
        if (moduleGraphKind(walk.input.graph, enumeration.file) !== ModuleKind.Data) {
          this.evaluate({ kind: ModuleRefKind.File, value: enumeration.file });
        }
        if (walk.objectsHandedOn.has(enumeration)) {
          this.follow(file, { kind: InterestKind.Binding, value: enumeration });
          return;
        }
        if (walk.membersRead.add([enumeration, file])) {
          this.found.membersRead.push([enumeration, file]);
          return;
        }
        return;
      }
      case InterestKind.Lookup: {
        const enumeration = interest.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: enumeration });
        this.lookUpIn(enumeration);
        return;
      }
      case InterestKind.HandedOnObject: {
        const enumeration = interest.value;
        this.handOnObject(enumeration);
        return;
      }
      case InterestKind.Binding: {
        const defined = interest.value;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: defined });
        this.reachBinding(defined);
        return;
      }
      case InterestKind.CalledBinding: {
        const { first: defined, second: accessed } = interest;
        this.reachFilesBetween(file, { kind: ExportedItemKind.Variable, value: defined });
        if (this.reachBinding(defined)) {
          this.reachEveryExport(accessed);
          return;
        }
        return;
      }
      case InterestKind.Evaluation: {
        const module = interest.value;
        this.evaluate(module);
        return;
      }
      case InterestKind.Require: {
        const { referrer, target } = interest;
        walk.required.add([referrer, target]);
        this.evaluate(target);
        this.noteAnswerOfRequire(referrer, target);
        return;
      }
      case InterestKind.AnswerOfLoader: {
        const target = interest.value;
        this.reachAnswerOfLoader(target);
        return;
      }
      case InterestKind.Request: {
        const module = interest.value;
        if (!walk.isRequestWaiting(file, module)) {
          this.noteStatementRuns(file, module);
          this.evaluate(module);
          return;
        }
        return;
      }
      case InterestKind.Star: {
        const target = interest.value;
        if (walk.isRunByCall.room[target]) {
          this.noteStatementRuns(file, { kind: ModuleRefKind.File, value: target });
          this.evaluate({ kind: ModuleRefKind.File, value: target });
          return;
        }
        return;
      }
      case InterestKind.UsedImport: {
        const target = interest.value;
        this.noteStatementRuns(file, { kind: ModuleRefKind.File, value: target });
        return;
      }
      case InterestKind.HandedOnNamespace: {
        const module = interest.value;
        if (moduleGraphNamespaceValues(walk.input.graph, file).some(other => equalsModuleRef(other, module))) this.evaluate(module);
        this.reachFilesBetween(file, { kind: ExportedItemKind.Namespace, value: module });
        return;
      }
      case InterestKind.RequiredName: {
        const { first: exporter, second: name } = interest;
        const module: ModuleRef = { kind: ModuleRefKind.File, value: exporter };
        const found = walk.findModule(module);
        if (found !== null && walk.namesLookedFor.add([exporter, name])) {
          if (walk.isBodyReached(found)) {
            this.reachExport(module, name);
            return;
          }
          this.found.namesAwaitingExporter.push([exporter, name]);
          return;
        }
        return;
      }
      case InterestKind.Export: {
        const { first: module, second: name } = interest;
        this.reachExport(module, name);
        return;
      }
      case InterestKind.CalledExport: {
        const { first: module, second: name } = interest;
        if (this.reachExport(module, name)) {
          this.reachEveryExport(module);
          return;
        }
        return;
      }
      case InterestKind.BoundExport: {
        const { first: module, second: name } = interest;
        this.reachBoundExport(module, name);
        return;
      }
      case InterestKind.CalledBoundExport: {
        const { first: module, second: name } = interest;
        if (this.reachBoundExport(module, name)) {
          this.reachEveryExport(module);
          return;
        }
        return;
      }
      case InterestKind.EveryExport: {
        const module = interest.value;
        this.reachEveryExport(module);
        return;
      }
      case InterestKind.Name: {
        const { first: export_, second: accessed } = interest;
        this.evaluate(accessed);
        this.reachFilesBehindFileReadFrom(accessed, export_);
        this.reachFilesBetween(file, { kind: ExportedItemKind.Name, value: export_ });
        this.reachName(export_);
        return;
      }
      case InterestKind.LinkedName: {
        const { first: export_, second: accessed } = interest;
        this.evaluate(accessed);
        this.reachName(export_);
        return;
      }
      case InterestKind.CalledName: {
        const { first: export_, second: accessed } = interest;
        this.evaluate(accessed);
        this.reachFilesBehindFileReadFrom(accessed, export_);
        this.reachFilesBetween(file, { kind: ExportedItemKind.Name, value: export_ });
        const isStored = walk.hasStoredNames(moduleGraphSyntheticExport(walk.input.graph, export_).module);
        if (this.reachName(export_) && isStored) {
          this.reachEveryExport(accessed);
          return;
        }
        return;
      }
      case InterestKind.ModuleObject: {
        const { first: owner, second: objectUse } = interest;
        this.reachModuleObject(file, owner, objectUse);
        return;
      }
      case InterestKind.EntryOfModuleCache:
        this.keepEveryModuleObject(file);
        return;
      case InterestKind.DeletionFromModuleCache: {
        const entry = interest.value;
        this.found.deletionsFromModuleCache.push([file, entry]);
        return;
      }
      case InterestKind.StoreIntoModuleCache: {
        const entry = interest.value;
        this.found.storesIntoModuleCache.push([file, entry]);
        return;
      }
      case InterestKind.ModuleCacheHandedOn: {
        const place = interest.value;
        this.found.placesThatHandModuleCacheOn.push([file, place]);
        return;
      }
      case InterestKind.StoreOfLoaderFunction: {
        const replaced = interest.value;
        this.keepEveryModuleObject(file);
        this.found.storesLoaderFunction = true;
        if (replaced !== null) {
          const [assignment, hook] = replaced;
          const replaced2 = new ReplacedLoaderHook(file, assignment, hook);
          this.found.replacedLoaderHooks.push(replaced2);
          return;
        }
        return;
      }
    }
  }
}

function packageOf(path: Bytes): Bytes {
  const at = lastIndexOf(path, FOLDER);
  if (at === null) return NOTHING;
  const name = at + FOLDER.length;
  const parts = name < path.length && path[name] === ch("@") ? 2 : 1;
  const end = path.length;
  const all = pinned(new Vec<usize>());
  let count = 0;
  for (let item = name; item < end; item++) {
    if (count >= parts) break;
    if (path[item] !== ch("/")) continue;
    count++;
    all.push(item);
  }
  const all2 = all.all();
  return path.subarray(0, 0 < all2.length ? all2[all2.length - 1 - 0] : path.length);
}

const FOLDER: Bytes = bytesOf("/node_modules/");

export function findRootFoldersSpelled(
  files: Files,
  sources: Pinned<Sources>,
  rootDirectory: Bytes,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): Buf {
  const rootDirectory2 = stripSuffix(rootDirectory, "/") ?? rootDirectory;
  const iterator = split(rootDirectory2, letters("/"));
  const foldersOfRoot = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) foldersOfRoot.push(next);
  const compiledFiles = files.codeGraph.compiledFiles;
  const counts = mappedList<u32, [u32, usize]>(compiledFiles, item => [item, 0]);
  forEachMut<[FileId, usize]>(counts.all(), inParallel, given => {
    if (sources.kind(given.value[0]).kind === SourceKindTag.Program) {
      const next = countRootFoldersSpelled(files, given.value[0], foldersOfRoot.all());
      given.value = [given.value[0], next];
      return;
    }
  });
  const all = counts.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const [, item] of all) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  const from = foldersOfRoot.length - (best ?? 0);
  for (let i = from; i < foldersOfRoot.length; i++) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(foldersOfRoot.room[i]);
  }
  return buf.moved();
}

/** The file may lie below, beside or above the root directory. `path.join(__dirname, "..", "app")` spells a path too: the reads of `node:fs` hold it joined. */
function countRootFoldersSpelled(files: Files, file: FileId, foldersOfRoot: Lasting<Bytes[]>): usize {
  const directory = directoryOf(files.module(file).path.pretty);
  const iterator = split(directory, letters("/"));
  const foldersOfFile = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) foldersOfFile.push(next);
  const exprs = files.hir(file).exprs;
  const moduleRelativeReads = filesAnalysis(files, file).moduleRelativeReads;
  const readsRuledOut = filesAnalysis(files, file).readsRuledOut;
  let most: usize = 0;
  const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
  for (const expr of exprs) {
    const kind = expr.kind;
    const atom = kind.kind === ExprKindTag.String ? kind.value : null;
    if (atom === null) continue;
    vec.push(atom);
  }
  for (const moduleRelativeRead of moduleRelativeReads) vec.push(moduleRelativeRead[1]);
  for (const item of readsRuledOut) vec.push(item[1]);
  for (const text of vec.all()) {
    const filesText = files.atoms.bytes(text);
    const text2 = stripPrefix(filesText, "./") ?? filesText;
    if (!startsWithText(text2, "../")) continue;
    const iterator = split(text2, letters("/"));
    const parts = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
    const bytess = parts.all();
    let count = 0;
    for (const item of bytess) {
      if (!isText(item, "..")) break;
      count++;
    }
    // The climb ends in a folder that holds the root directory.
    if (foldersOfFile.length < count) continue;
    const top = foldersOfFile.length - count;
    if (
      top >= foldersOfRoot.length ||
      !isSameList(subarray(foldersOfFile.room, 0, top), subarray(foldersOfRoot, 0, top), (x, y) => isSame(x, y))
    )
      continue;
    const above = foldersOfRoot.length - top;
    if (above > most) {
      const to = count + above;
      if (
        count <= to &&
        to <= parts.length &&
        isSameList(subarray(parts.room, count, to), subarray(foldersOfRoot, top), (x, y) => isSame(x, y))
      )
        most = above;
    }
  }
  return most;
}

class FilesNamedAtRunTime implements Value {
  constructor(
    readonly numbersOfPackages: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
    readonly filesSpelled: Inline<Pinned<Vec<Pinned<Vec<FileId>>>>>,
    readonly filesBeside: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly packagesBeside: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly isAsked: Inline<Pinned<Vec<boolean>>>,
  ) {}

  static new(input: Pinned<ProgramReachInput>): Pinned<FilesNamedAtRunTime> {
    const files = input.files;
    const isCode = (given: FileId): boolean => input.sources.kind(given).kind === SourceKindTag.Program;
    const codeFiles = (): Lasting<FileId[]> => {
      const all = files.codeGraph.compiledFiles;
      const vec: Pinned<Vec<FileId>> = new Vec<u32>();
      for (const item of all) {
        if (!isCode(item)) continue;
        vec.push(item);
      }
      return vec.all();
    };
    const numbersOfPackages = pinned(HashMap.default2<Bytes, u32, typeof OfBytes4>(OfBytes4));
    const packageByFile = pinned(vecOf(filled<u32>(files.modules.length, 0xffffffff)));
    const numberOf2 = (file: FileId): u32 => {
      if (packageByFile.room[file] === 0xffffffff) {
        const next = numbersOfPackages.rows.keys.length >>> 0;
        const package_ = packageOf(files.module(file).path.pretty);
        const entry = numbersOfPackages.entry(package_);
        let x: Aim<u32>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = new ToItem<u32>(it.rows.values, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, next);
          x = new ToItem<u32>(it.rows.values, at);
        }
        const x2: Aim<u32> = x;
        packageByFile.room[file] = aimed<u32>(x2);
      }
      return packageByFile.room[file];
    };
    const filesBeside = pinned(new Vec<Pinned<Vec<u32>>>());
    const packagesBeside = pinned(new Vec<Pinned<Vec<u32>>>());
    for (const file of codeFiles()) {
      const touched = pinned(new Vec<u32>(64));
      touched.push(numberOf2(file));
      for (const request of moduleGraphRequests(input.graph, file)) {
        const target = request.target;
        if (target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) {
          const target2 = target.value;
          touched.push(numberOf2(target2));
        }
      }
      sortPart(touched.room, 0, touched.length, (x, y) => orderOf(x, y));
      touched.dedup((x, y) => x === y);
      if (touched.length === 0) unreachable();
      const count = touched.room[touched.length - 1] + 1;
      if (filesBeside.length < count) {
        const x = (): Pinned<Vec<u32>> => {
          return new Vec<u32>();
        };
        filesBeside.resizeWith(count, x);
      }
      for (const package_ of touched.all()) filesBeside.room[package_].push(packagesBeside.length);
      packagesBeside.push(touched);
    }
    const each = pinned(new Vec<u32>());
    return new FilesNamedAtRunTime(
      numbersOfPackages.moved(),
      /* filesSpelled */ vecOf<Pinned<Vec<u32>>>(madeTimes(filesBeside.length, (): Pinned<Vec<u32>> => each.clone())),
      filesBeside.moved(),
      packagesBeside.moved(),
      /* isAsked */ vecOf<boolean>(filled<boolean>(filesBeside.length, false)),
    );
  }

  noteSpelled(this: Pinned<FilesNamedAtRunTime>, input: Pinned<ProgramReachInput>, file: FileId, spelled: FileId): boolean {
    const package_ = packageOf(input.files.module(file).path.pretty);
    const number = this.numbersOfPackages.rows.values.room[this.numbersOfPackages.find(package_)!];
    if (!this.isAsked.room[number]) this.filesSpelled.room[number].push(spelled);
    return this.isAsked.room[number];
  }

  find(this: Pinned<FilesNamedAtRunTime>, package_: Bytes): Vec<FileId> {
    const number = this.numbersOfPackages.get(package_);
    const beside = number !== null ? (number < this.filesBeside.length ? this.filesBeside.room[number] : null) : null;
    if (beside === null) return new Vec<u32>();
    const found = pinned(new Vec<u32>());
    for (const beside2 of beside.taken().all()) {
      const old = pinned(this.packagesBeside.room[beside2].moved());
      this.packagesBeside.room[beside2].become(new Vec<u32>(64));
      for (const neighbor of old.all()) {
        const old2 = this.isAsked.room[neighbor];
        this.isAsked.room[neighbor] = true;
        if (old2) continue;
        found.add(this.filesSpelled.room[neighbor].all());
        this.filesSpelled.room[neighbor].length = 0;
      }
    }
    sortPart(found.room, 0, found.length, (x, y) => fileIdCmp(x, y));
    found.dedup((x, y) => x === y);
    return found.moved();
  }
}

function asksWhatFilesSpell(input: Pinned<ProgramReachInput>): boolean {
  return !input.anyFileIsNamedAtRunTime && input.graph.knowsTextsThatSpellFiles();
}

function findWhoHandsOnWhat(
  input: Pinned<ProgramReachInput>,
  files: Lasting<(Pinned<FileUnits> | null)[]>,
  scannedFiles: Lasting<FileId[]>,
): [
  Pinned<HashMap<ExportedItem, Pinned<Vec<Exporter>>, typeof OfExportedItem>>,
  Pinned<HashMap<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>>,
] {
  const exporters = pinned(HashMap.default2<ExportedItem, Pinned<Vec<Exporter>>, typeof OfExportedItem>(OfExportedItem));
  const takers = pinned(HashMap.default2<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>(OfModuleRef));
  for (const file of scannedFiles) {
    const filesFile = files[file];
    const all: Lasting<Pinned<FileUnits>[]> = filesFile !== null ? [filesFile] : [];
    for (const part of all) {
      for (const taker of part.modules.all()) {
        for (const source of input.graph.nameSources(taker.module)) {
          const moduleRefs = takers.getOrInsertWith(moduleWithCode(source), () => new Vec<ModuleRef>(64));
          moduleRefs.push(taker.module);
        }
      }
    }
    for (const export_ of moduleGraphExports(input.graph, file)) {
      const exportedItem = exportedItemOf(export_.binding);
      if (exportedItem.kind === ExportedItemKind.Variable && exportedItem.value.file === file) continue;
      const { isFromStarExport: isByStar, binding: x } = export_;
      let behind: SyntheticExportId | null;
      if (x.kind === ExportBindingKind.Synthetic) {
        const shown = x.value;
        const shown2 = moduleGraphSyntheticExport(input.graph, shown);
        const commonjs = input.graph.commonjsExports;
        behind = commonjs.variableBehindGetter(shown2.module, shown2.name);
      } else {
        behind = null;
      }
      const behind2: ExportedItem | null = behind !== null ? { kind: ExportedItemKind.Name, value: behind } : null;
      const exportedItems: Lasting<(ExportedItem | null)[]> = [exportedItem, behind2];
      for (const exportedItem of exportedItems) {
        if (exportedItem === null) continue;
        const entryExporters = exporters.getOrInsertWith(exportedItem, () => new Vec<Exporter>(64));
        const last = entryExporters.length - 1;
        if (entryExporters.length > 0 && entryExporters.room[last].file === file) {
          entryExporters.room[last] = entryExporters.room[last].withIsByStar(both(entryExporters.room[last].isByStar, isByStar));
        } else {
          entryExporters.push(new Exporter(file, isByStar));
        }
      }
    }
  }
  const sortByFile = (exporters: Pinned<Vec<Exporter>>): void => {
    sharedSortUnstableByKey(exporters.all(), exporter => exporter.file, u32Cmp);
  };
  const all = exporters.rows.values.all();
  const iterator: Pinned<ValuesMut<ExportedItem, Pinned<Vec<Exporter>>, Pinned<Vec<Exporter>>>> = new ValuesMut<
    ExportedItem,
    Pinned<Vec<Exporter>>,
    Pinned<Vec<Exporter>>
  >(all);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    sortByFile(left[0]);
  }
  const added = pinned(HashMap.default2<[ExportedItem, FileId], boolean, typeof OfExportedItemAndU32>(OfExportedItemAndU32));
  const addExporter = (exportedItem: ExportedItem, exporter: Exporter): boolean => {
    const listed = exporters.get(exportedItem);
    const isListed = listed !== null && findExporter(listed.all(), exporter.file) !== null;
    let isNew = !isListed;
    if (isNew) {
      const k = exporter.file;
      isNew = !added.has([exportedItem, k]);
    }
    if (isNew) added.insertVec([exportedItem, exporter.file], exporter.isByStar);
    return isNew;
  };
  const commonjsItems = pinned(new Vec<[u32, ExportedItem]>());
  for (const part of input.graph.commonjsExports.modules.all()) {
    for (const aliase of part.aliases.all()) {
      const module = part.module();
      const name = aliase.name;
      const x = input.graph.commonjsExports.copiedNames.find([module, name]);
      let imported: Target;
      if (x !== null && input.graph.commonjsExports.copiedNames.rows.values.room[x]) {
        imported = input.graph.commonjsExports.targets.rows.values.room[input.graph.commonjsExports.targets.find([module, name])!];
      } else {
        imported = input.graph.commonjsExports.importedTarget(module, name);
      }
      const readOffObject = input.graph.commonjsExports.targets.get([module, name]);
      const readOffObject2 = readOffObject !== null && !equalsTarget(readOffObject, imported) ? readOffObject : null;
      const targets: Lasting<(Target | null)[]> = [imported, readOffObject2];
      for (const target of targets) {
        if (target === null) continue;
        const f = (target: Target): [ModuleRef, Member] | null => {
          let member: Member;
          switch (target.kind) {
            case TargetKind.Name: {
              const owner = target.first;
              if (equalsModuleRef(owner, module)) return null;
              const { first: owner2, second: ownerName } = target;
              const x = input.graph.commonjsExports.ids.find([owner2, ownerName]);
              if (x === null) return null;
              member = { kind: ModulesPlanMemberKind.Variable, value: input.graph.commonjsExports.ids.rows.values.room[x] };
              break;
            }
            case TargetKind.Binding: {
              const symbol = target.value;
              member = { kind: ModulesPlanMemberKind.Binding, value: symbol };
              break;
            }
            case TargetKind.Nothing:
              return null;
          }
          const member2: Member = member;
          return [module, member2];
        };
        const moduleRef = f(target);
        if (moduleRef === null) continue;
        const [moduleRefModule, member] = moduleRef;
        let item: ExportedItem;
        switch (member.kind) {
          case ModulesPlanMemberKind.Variable: {
            const export_ = member.value;
            item = { kind: ExportedItemKind.Name, value: export_ };
            break;
          }
          case ModulesPlanMemberKind.Binding: {
            const defined = member.value;
            item = { kind: ExportedItemKind.Variable, value: defined };
            break;
          }
          case ModulesPlanMemberKind.Copy:
          case ModulesPlanMemberKind.Undefined:
          case ModulesPlanMemberKind.Marker:
          case ModulesPlanMemberKind.OnObject:
            continue;
        }
        if (moduleRefModule.kind === ModuleRefKind.File) {
          const file = moduleRefModule.value;
          const exportedItem = item as ExportedItem;
          if (
            (exportedItem.kind === ExportedItemKind.Variable && exportedItem.value.file === file) ||
            addExporter(item, new Exporter(file, false))
          )
            commonjsItems.push([file, item]);
        }
      }
    }
  }
  const syntheticExports2 = moduleGraphSyntheticExports(input.graph);
  const count = syntheticExports2.length;
  for (let item = 0; item < count; item++) {
    const export_ = syntheticExports2[item];
    const module = export_.module;
    const fileId: [FileId, ExportedItem] | null =
      module.kind === ModuleRefKind.File && export_.name !== KNOWN_default
        ? [module.value, { kind: ExportedItemKind.Name, value: item }]
        : null;
    if (fileId === null) continue;
    commonjsItems.push(fileId);
  }
  if (commonjsItems.length !== 0) {
    const takersByStar = pinned(HashMap.default2<FileId, Pinned<Vec<FileId>>, typeof OfFileId>(OfFileId));
    const count = files.length;
    for (let i = 0; i < count; i++) {
      const units = files[i];
      if (units === null) continue;
      for (const request of moduleGraphRequests(input.graph, i)) {
        const target = request.target;
        if (target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) {
          const target2 = target.value;
          if (request.isDynamicStarExport) {
            const fileIds = takersByStar.getOrInsertWith(target2, () => new Vec<u32>(64));
            fileIds.push(i);
          }
        }
      }
    }
    // A taker that hands the name on by itself too is an exporter already, and is taken from all the same.
    const followed = pinned(HashSet.default2<[FileId, ExportedItem], typeof OfU32AndExportedItem>(OfU32AndExportedItem));
    while (commonjsItems.length > 0) {
      const [file, exportedItem] = commonjsItems.pop();
      const finish = takersByStar.lookUp(file);
      const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
      for (const part of all) {
        for (const file of part.all()) {
          addExporter(exportedItem, new Exporter(file, true));
          if (followed.insert([file, exportedItem])) commonjsItems.push([file, exportedItem]);
        }
      }
    }
  }
  const grown = pinned(HashSet.default2<ExportedItem, typeof OfExportedItem>(OfExportedItem));
  const addedIterator = pinned(added.intoIter());
  for (let next = addedIterator.next(); next !== null; next = addedIterator.next()) {
    const exportedItem = next[0][0];
    const file = next[0][1];
    const isByStar = next[1];
    const entryExporters = exporters.getOrInsertWith(exportedItem, () => new Vec<Exporter>(64));
    entryExporters.push(new Exporter(file, isByStar));
    grown.insert(exportedItem);
  }
  reversePart(grown.all.room, 0, grown.all.length);
  const intoIter: Pinned<SetIntoIter<ExportedItem>> = new SetIntoIter<ExportedItem>(grown.all.moved());
  while (intoIter.reversed.length > 0) {
    const item = intoIter.reversed.pop();
    const i = exporters.lookUp(item);
    let x: true | null;
    if (i !== undefined) {
      sortByFile(i);
      x = true;
    } else {
      x = null;
    }
  }
  return [exporters, takers];
}

function isCodeForm(files: Files, file: FileId): boolean {
  const compiled = filesCompiled(files, file);
  const kind: HostLoaderKind | null = compiled !== null ? hostLoaderKind(compiled.loader) : null;
  if (kind !== null && kind.kind === HostLoaderKindTag.Loader) {
    const loader = kind.value;
    if (moduleKeysIsCode(loader)) return true;
  }
  return false;
}

function findBarrels(input: Pinned<ProgramReachInput>, files: Lasting<(Pinned<FileUnits> | null)[]>): Vec<boolean> {
  const graph = input.graph;
  const handsOnAllItExports = (file: FileId): boolean => {
    let left = moduleGraphExports(graph, file);
    if (!(moduleGraphRequests(graph, file).length !== 0 && moduleGraphExports(graph, file).length !== 0)) return false;
    let found: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const export_ = left2[0];
      if (export_.isFromStarExport) continue;
      const binding = export_.binding;
      if (!(binding.kind !== ExportBindingKind.Variable || binding.value.file !== file)) {
        found = false;
        break;
      }
    }
    return found;
  };
  const count = files.length;
  const isBarrel = pinned(new Vec<boolean>());
  isBarrel.reserve(count);
  for (let i = 0; i < count; i++) {
    const units = files[i];
    const holds =
      units !== null &&
      moduleGraphHasRecord(graph, i) &&
      moduleGraphHasNoSideEffects(graph, i) &&
      filesDeclaredSideEffects(input.files, i).kind === DeclaredSideEffectsKind.None;
    isBarrel.push(holds && handsOnAllItExports(i));
  }
  for (const entryPoint of input.sources.getEntryPoints()) isBarrel.room[entryPoint.file] = false;
  for (const units of files) {
    if (units === null) continue;
    for (const target of units.starTargets.all()) isBarrel.room[target] = false;
  }
  return isBarrel.moved();
}

function findFilesRunByCalls(input: Pinned<ProgramReachInput>, files: Lasting<(Pinned<FileUnits> | null)[]>): Vec<boolean> {
  const isRunByCall = pinned(vecOf(filled(files.length, false)));
  const pending = pinned(new Vec<u32>());
  for (const part of files) {
    if (part === null) continue;
    for (const loadedByCall of part.loadedByCalls.all()) pending.push(loadedByCall);
  }
  while (pending.length > 0) {
    const file = pending.pop();
    if (files[file] === null) continue;
    const old = isRunByCall.room[file];
    isRunByCall.room[file] = true;
    if (old) continue;
    for (const request of moduleGraphRequests(input.graph, file)) {
      const target = request.target;
      if (target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) {
        const target2 = target.value;
        pending.push(target2);
      }
    }
  }
  return isRunByCall.moved();
}

export class LeftOutCode implements Value {
  constructor(
    readonly functions: Inline<Pinned<HashSet<FunctionRef, typeof OfFunctionRef>>>,
    readonly declarations: Inline<Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>>,
    readonly files: Inline<Pinned<Vec<FileId>>>,
    readonly filesReadByName: Inline<Pinned<Vec<FileId>>>,
    public namesReadFromObjects: ShardedMap<[FileId, SemaAtom], true, typeof OfFileIdAndAtomAtom>,
    public boundVariables: ShardedMap<Sym, true, typeof OfSym>,
    public holdsEveryLoadByUnknownName: boolean,
    /** Sorted. In the program, and not yet when the entry points that are seeded last were still to come. */
    readonly filesAliveThroughLastSeedsAlone: Inline<Pinned<Vec<FileId>>>,
  ) {}

  static default(): Pinned<LeftOutCode> {
    "use inline";
    return new LeftOutCode(
      /* functions */ HashSet.default2(OfFunctionRef),
      /* declarations */ HashSet.default2(OfU32AndLeftOutDeclaration),
      /* files */ new Vec<u32>(),
      /* filesReadByName */ new Vec<u32>(),
      /* namesReadFromObjects */ ShardedMap.new(OfFileIdAndAtomAtom),
      /* boundVariables */ ShardedMap.new(OfSym),
      /* holdsEveryLoadByUnknownName */ false,
      /* filesAliveThroughLastSeedsAlone */ new Vec<u32>(),
    );
  }

  findExportUse(this: Pinned<LeftOutCode>, file: FileId, export_: Pinned<ModuleExport>): ExportUse {
    if (
      searchBy(this.filesReadByName.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize ||
      this.namesReadFromObjects.has([file, export_.name])
    )
      return ExportUse.ReadFromObject;
    const binding = export_.binding;
    if (binding.kind === ExportBindingKind.Variable) {
      const defined = binding.value;
      if (defined.file === file && this.boundVariables.has(defined)) return ExportUse.Bound;
    }
    return ExportUse.None;
  }
}

export class ReachedModules implements Value {
  constructor(
    readonly lookedAt: Inline<Pinned<Vec<ModuleRef>>>,
    readonly withModuleObjects: Inline<Pinned<Vec<ModuleRef>>>,
    readonly namingWays: Inline<Pinned<Vec<ModuleRef>>>,
    readonly exposingGlobalObject: Inline<Pinned<Vec<ModuleRef>>>,
    readonly foundByName: Inline<Pinned<Vec<ModuleRef>>>,
    readonly dataFoundByName: Inline<Pinned<Vec<ModuleRef>>>,
    readonly leftOutInnerModules: Inline<Pinned<Vec<ModuleRef>>>,
    readonly readersOfBuiltInModules: Inline<Pinned<Vec<[FileId, ModuleRef]>>>,
    readonly replacedLoaderHooks: Inline<Pinned<Vec<ReplacedLoaderHook>>>,
    readonly deletionsFromModuleCache: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly storesIntoModuleCache: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly placesThatHandModuleCacheOn: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    public storesLoaderFunction: boolean,
    public required: ShardedMap<[ModuleRef, ModuleRef], true, typeof OfModuleRefAndModuleRef>,
    readonly leftToCalls: Inline<Pinned<HashSet<[FileId, FileId], typeof OfFileIdAndFileId>>>,
    readonly leftWithElements: Inline<Pinned<HashSet<[FileId, ModuleRef], typeof OfU32AndModuleRef>>>,
  ) {}

  static default(): Pinned<ReachedModules> {
    return new ReachedModules(
      /* lookedAt */ new Vec<ModuleRef>(),
      /* withModuleObjects */ new Vec<ModuleRef>(),
      /* namingWays */ new Vec<ModuleRef>(),
      /* exposingGlobalObject */ new Vec<ModuleRef>(),
      /* foundByName */ new Vec<ModuleRef>(),
      /* dataFoundByName */ new Vec<ModuleRef>(),
      /* leftOutInnerModules */ new Vec<ModuleRef>(),
      /* readersOfBuiltInModules */ new Vec<[u32, ModuleRef]>(),
      new Vec<ReplacedLoaderHook>(),
      /* deletionsFromModuleCache */ new Vec<[u32, u32]>(),
      /* storesIntoModuleCache */ new Vec<[u32, u32]>(),
      /* placesThatHandModuleCacheOn */ new Vec<[u32, u32]>(),
      /* storesLoaderFunction */ false,
      /* required */ ShardedMap.new(OfModuleRefAndModuleRef),
      /* leftToCalls */ HashSet.default2(OfFileIdAndFileId),
      /* leftWithElements */ HashSet.default2(OfU32AndModuleRef),
    );
  }

  dropsImports(this: Pinned<ReachedModules>): boolean {
    "use inline";
    return this.leftToCalls.all.length !== 0 || this.leftWithElements.all.length !== 0;
  }

  keepsRequest(this: Pinned<ReachedModules>, referrer: ModuleRef, request: Pinned<ModuleRequest>): boolean {
    if (request.kind === ModuleRequestKind.Require) return this.required.has([referrer, request.target]);
    if (referrer.kind === ModuleRefKind.File) {
      const importer = referrer.value;
      const moduleRef = request.target;
      if (this.leftWithElements.has([importer, moduleRef])) {
        return false;
      }
    }
    const requestTarget = request.target;
    if (!(
      referrer.kind === ModuleRefKind.File &&
      (requestTarget.kind === ModuleRefKind.File || requestTarget.kind === ModuleRefKind.Facade)
    ))
      return true;
    const importer = referrer.value;
    const target = requestTarget.value;
    let holds: boolean = request.isDynamicStarExport || request.phase === ImportPhase.Defer;
    if (!holds) {
      holds = !this.leftToCalls.has([importer, target]);
    }
    return holds;
  }
}

function fingerprint(
  input: Pinned<ProgramReachInput>,
  leftOut: Pinned<LeftOutCode>,
  reached: Pinned<ReachedModules>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): u64 {
  const files = input.files;
  const paths = pinned(vecOf(filled(files.modules.length, 0n)));
  const count = Math.trunc((paths.length + FILES_OF_A_TASK - 1) / FILES_OF_A_TASK);
  const tasks = pinned(new Vec<[usize, Lasting<u64[]>]>());
  tasks.reserve(count);
  for (let item = 0; item < count; item++) {
    tasks.push([item, subarray(paths.room, item * FILES_OF_A_TASK, Math.min(item * FILES_OF_A_TASK + FILES_OF_A_TASK, paths.length))]);
  }
  forEachMut<[usize, Lasting<u64[]>]>(tasks.all(), inParallel, given => {
    const first = given.value[0] * FILES_OF_A_TASK;
    const all = given.value[1];
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const file = first + i;
      const state = fxBuildHasherBuildHasher();
      const pretty = files.module(file >>> 0).path.pretty;
      state.writeUsize(pretty.length);
      state.write(pretty);
      all[i] = state.finish();
    }
  });
  const pathOf2 = (file: FileId): u64 => paths.room[file];
  const hashOf2 = (kind: u8, file: FileId, rest: u64): u64 => {
    const state = fxBuildHasherBuildHasher();
    state.writeU8(kind);
    state.writeU64(pathOf2(file));
    state.writeU64(rest);
    return state.finish();
  };
  let sum: u64 = 0n;
  const add = (kind: u8, file: FileId, rest: u64): void => {
    sum = wrapU64(sum + hashOf2(kind, file, rest));
  };
  const iterator: Pinned<Iter<FunctionRef>> = new Iter<FunctionRef>(leftOut.functions.all.all(), 0);
  for (let function_ = iterator.next(); function_ !== null; function_ = iterator.next()) add(0, function_.file, u64(function_.function_));
  for (const file of leftOut.files.all()) add(1, file, 0n);
  for (const file of leftOut.filesReadByName.all()) add(2, file, 0n);
  for (const module of reached.exposingGlobalObject.all()) {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      add(20, file, 0n);
    }
  }
  const moduleRefs: Lasting<Pinned<Vec<ModuleRef>>[]> = [
    reached.lookedAt,
    reached.withModuleObjects,
    reached.namingWays,
    reached.foundByName,
    reached.dataFoundByName,
    reached.leftOutInnerModules,
  ];
  for (let i = 0; i < 6; i++) {
    const kind = 3 + i;
    for (const module of moduleRefs[i].all()) {
      if (module.kind === ModuleRefKind.File) {
        const file = module.value;
        add(kind, file, 0n);
      } else if (module.kind === ModuleRefKind.Inner) {
        add(kind, module.file, 1n + u64(module.callback));
      } else {
        unreachable();
      }
    }
  }
  for (const replaced of reached.replacedLoaderHooks.all()) add(9, replaced.file, u64(replaced.assignment));
  const all = reached.deletionsFromModuleCache.all();
  for (const [file, entry] of all) add(10, file, u64(entry));
  const reachedAll = reached.storesIntoModuleCache.all();
  for (const [file, entry] of reachedAll) add(11, file, u64(entry));
  const all2 = reached.placesThatHandModuleCacheOn.all();
  for (const [file, place] of all2) add(16, file, u64(place));
  const reachedModuleRefs = reached.readersOfBuiltInModules.all();
  for (const [file, module] of reachedModuleRefs) {
    const state = fxBuildHasherBuildHasher();
    moduleRefHash_40(module, state);
    add(15, file, state.finish());
  }
  const count2 = Math.trunc((files.codeGraph.compiledFiles.length + FILES_OF_A_TASK - 1) / FILES_OF_A_TASK);
  const sums = pinned(new Vec<[Lasting<u32[]>, u64]>());
  sums.reserve(count2);
  for (let i = 0; i < count2; i++) {
    const from = i * FILES_OF_A_TASK;
    const to = Math.min(i * FILES_OF_A_TASK + FILES_OF_A_TASK, files.codeGraph.compiledFiles.length);
    const files2 = subarray(files.codeGraph.compiledFiles, from, to);
    sums.push([files2, 0n]);
  }
  forEachMut<[Lasting<FileId[]>, u64]>(sums.all(), inParallel, given => {
    for (const file of given.value[0]) {
      if (input.sources.kind(file).kind !== SourceKindTag.Program) continue;
      for (const export_ of moduleGraphExports(input.graph, file)) {
        const state = fxBuildHasherBuildHasher();
        const bytes = files.atoms.bytes(export_.name);
        state.writeUsize(bytes.length);
        state.write(bytes);
        const name = state.finish();
        const kind = (10 + leftOut.findExportUse(file, export_)) & 255;
        const next = wrapU64(given.value[1] + hashOf2(kind, file, name));
        given.value = [given.value[0], next];
      }
      const moduleRequests = moduleGraphRequests(input.graph, file);
      for (let index = 0; index < moduleRequests.length; index++) {
        const request = moduleRequests[index];
        const isKept = reached.keepsRequest({ kind: ModuleRefKind.File, value: file }, request);
        const next = wrapU64(given.value[1] + hashOf2(13 + bitOf(isKept), file, u64(index)));
        given.value = [given.value[0], next];
      }
    }
  });
  const sumsAll = sums.all();
  let sum2 = sum;
  for (const item of sumsAll) sum2 = wrapU64(sum2 + item[1]);
  return wrapU64(
    wrapU64(sum2 + leftOutDeclarationsFingerprint(leftOut.declarations, pathOf2)) + u64(bitOf(leftOut.holdsEveryLoadByUnknownName)),
  );
}

const FILES_OF_A_TASK: usize = 0x100;

export function findLeftOutCodeSeedingLast(
  input: Pinned<ProgramReachInput>,
  seededLast: Lasting<FileId[]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): [Pinned<LeftOutCode>, Pinned<ReachedModules>] {
  const walk = Walk.new(input, inParallel);
  const steps = StepClock.new(Stage.BindModules);
  const run = walk.run(inParallel, seededLast);
  const [found, loads] = run;
  const rounds = run[2][0];
  const stepsOfRounds = run[2][1];
  const otherSteps = run[2][2];
  const notAliveInFront = run[3];
  const loadsIsolatedCode = found.loadsIsolatedCode;
  steps.end("reach: walk");
  steps.endWith(() => `reach: the walk took ${stepsOfRounds} steps in ${rounds} rounds, ${otherSteps} between them`);
  const leftOut = LeftOutCode.default();
  const reachedModules = ReachedModules.default();
  const all = walk.files.all();
  for (let index = 0; index < all.length; index++) {
    const units = all[index];
    if (units === null) continue;
    const file = index >>> 0;
    for (const request of moduleGraphRequests(input.graph, file)) {
      const target = request.target;
      if (target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) {
        const target2 = target.value;
        if (walk.waitsForCall.room[target2] && !walk.runByStatements.has([file, target2]))
          reachedModules.leftToCalls.insert([file, target2]);
      }
    }
    if (!Ordered.load(units.isRegionReached.room, TOP_LEVEL)) {
      leftOut.files.push(file);
      for (let i = 1; i < units.modules.length; i++) reachedModules.leftOutInnerModules.push(units.modules.room[i].module);
      continue;
    }
    const moduleRefs = units.statementsWithElements.all();
    for (const [, target] of moduleRefs) {
      const isReached = (region: u32): boolean => {
        return Ordered.load(units.isRegionReached.room, region);
      };
      let left = units.statementsWithElements.all();
      const runsAtFirstImportThatStays =
        !(target.kind === ModuleRefKind.File || target.kind === ModuleRefKind.Facade) ||
        moduleGraphKind(input.graph, target.value) === ModuleKind.CommonJs ||
        walk.isRunByCall.room[target.value];
      if (runsAtFirstImportThatStays) {
        let holds: boolean = false;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          if (!equalsModuleRef(item[1], target)) continue;
          if (isReached(item[0])) {
            holds = true;
            break;
          }
        }
        if (!holds) reachedModules.leftWithElements.insert([file, target]);
      }
    }
    if (!Ordered.load(units.modules.room[0].isEveryExportReachedAt, 0)) leftOut.filesReadByName.push(file);
    for (const module of units.modules.all()) {
      const at = module.body;
      if (!Ordered.load(units.isRegionReached.room, at)) {
        reachedModules.leftOutInnerModules.push(module.module);
      } else if (Ordered.load(module.isEveryExportReachedAt, 0)) reachedModules.lookedAt.push(module.module);
    }
    if (
      (Ordered.load(walk.keepsEveryModuleObjectAt, 0) && walk.mayHaveModuleObject(file, units)) ||
      Ordered.load(units.keepsModuleObjectAt, 0)
    ) {
      reachedModules.withModuleObjects.push({ kind: ModuleRefKind.File, value: file });
    }
    const units2 = units.units.all();
    const count = Math.min(units2.length, units.isRegionReached.length - 1);
    for (let i = 0; i < count; i++) {
      const unit = units2[i];
      if (Ordered.load(units.isRegionReached.room, 1 + i)) continue;
      for (const function2 of unit.functions.all()) {
        const value = new FunctionRef(file, function2);
        leftOut.functions.insert(value);
      }
      const declarations = leftOut.declarations;
      const classChecks = unit.classChecks;
      if (classChecks !== null) {
        const [class_, checks] = classChecks;
        leftOutDeclarationsLeaveOutClass(declarations, file, class_);
        if (checks.heritage) leftOutDeclarationsKeepHeritageCheck(declarations, file, class_);
        for (const member of checks.keys.all()) leftOutDeclarationsKeepKeyConversion(declarations, file, member);
      }
      const part = unit.part;
      switch (part.kind) {
        case PartKind.Bodies:
        case PartKind.InnerModule:
          break;
        case PartKind.Declarator: {
          const declarator = part.value;
          leftOutDeclarationsLeaveOutDeclarator(declarations, file, declarator);
          break;
        }
        case PartKind.Class: {
          const class_ = part.value;
          leftOutDeclarationsLeaveOutClass(declarations, file, class_);
          break;
        }
        case PartKind.Statement: {
          const statement = part.value;
          leftOutDeclarationsLeaveOutStatement(declarations, file, input.files.hir(file), statement);
          break;
        }
      }
    }
    const unitsAll = units.classExpressionsInParts.all();
    for (const [unit, class_] of unitsAll) {
      const at = unit + 1;
      if (!Ordered.load(units.isRegionReached.room, at)) leftOutDeclarationsLeaveOutClass(leftOut.declarations, file, class_);
    }
  }
  const inOrder = (files: Pinned<Vec<FileId>>): Pinned<Vec<ModuleRef>> => {
    sortPart(files.room, 0, files.length, (x, y) => fileIdCmp(x, y));
    files.dedup((x, y) => x === y);
    return mappedList<u32, ModuleRef>(files.all(), item => ({ kind: ModuleRefKind.File, value: item }));
  };
  reachedModules.namingWays.become(inOrder(found.filesNamingWays));
  reachedModules.exposingGlobalObject.become(inOrder(found.filesExposingGlobalObject));
  reachedModules.foundByName.become(inOrder(loads.filesFound));
  reachedModules.replacedLoaderHooks.become(found.replacedLoaderHooks);
  reachedModules.storesLoaderFunction = found.storesLoaderFunction;
  const readers = found.readersOfBuiltInModules;
  sortPart(readers.room, 0, readers.length, (x, y) => {
    const registryId2 = runtimeModuleRegistryId(x[1]);
    const registryId3 = runtimeModuleRegistryId(y[1]);
    return fileIdCmp(x[0], y[0]) || orderOf(registryId2, registryId3);
  });
  readers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const runtimeModules = readers.all();
  const vec = pinned(new Vec<[u32, ModuleRef]>());
  vec.reserve(runtimeModules.length);
  for (const runtimeModule of runtimeModules) vec.push([runtimeModule[0], { kind: ModuleRefKind.Runtime, value: runtimeModule[1] }]);
  reachedModules.readersOfBuiltInModules.become(vec);
  reachedModules.deletionsFromModuleCache.become(found.deletionsFromModuleCache);
  sortPart(reachedModules.deletionsFromModuleCache.room, 0, reachedModules.deletionsFromModuleCache.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  reachedModules.deletionsFromModuleCache.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  reachedModules.storesIntoModuleCache.become(found.storesIntoModuleCache);
  sortPart(reachedModules.storesIntoModuleCache.room, 0, reachedModules.storesIntoModuleCache.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  reachedModules.storesIntoModuleCache.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  reachedModules.placesThatHandModuleCacheOn.become(found.placesThatHandModuleCacheOn);
  sortPart(reachedModules.placesThatHandModuleCacheOn.room, 0, reachedModules.placesThatHandModuleCacheOn.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  reachedModules.placesThatHandModuleCacheOn.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  sortPart(
    reachedModules.replacedLoaderHooks.room,
    0,
    reachedModules.replacedLoaderHooks.length,
    (x, y) => fileIdCmp(x.file, y.file) || orderOf(x.assignment, y.assignment),
  );
  if (loads.packages.all.length !== 0) {
    const isData = (given: FileId): boolean => input.sources.kind(given).kind === SourceKindTag.Data;
    const compiledFiles = input.files.codeGraph.compiledFiles;
    const vec = pinned(new Vec<ModuleRef>());
    for (const compiledFile of compiledFiles) {
      if (!isData(compiledFile)) continue;
      vec.push({ kind: ModuleRefKind.File, value: compiledFile });
    }
    reachedModules.dataFoundByName.become(vec);
  }
  const iterator: Pinned<Keys<Sym, Pinned<Vec<FileId>>, Pinned<Vec<FileId>>>> = new Keys<Sym, Pinned<Vec<FileId>>, Pinned<Vec<FileId>>>(
    walk.filesReadingMembers.iter<Pinned<Vec<FileId>>, Pinned<Vec<FileId>>>(),
  );
  for (let enumeration = iterator.next(); enumeration !== null; enumeration = iterator.next()) {
    if (!walk.objectsHandedOn.has(enumeration)) {
      leftOutDeclarationsNoteObjectNeverHandedOn(leftOut.declarations, enumeration.file, enumeration.id);
    }
  }
  const known = KnownMemberValues.default();
  const members = input.knownObjects(known);
  for (const file of input.files.codeGraph.compiledFiles) {
    const object = members.findDataObject(file);
    if (object !== null && !walk.objectsHandedOn.has(object)) {
      const declarations = leftOut.declarations;
      leftOutDeclarationsNoteObjectNeverHandedOn(declarations, file, object.id);
      const hir = members.files.hir(file);
      const bound = members.files.bound(file);
      const end = hir.varDecls.length;
      for (let i = 0; i < end; i++) {
        const id = bound.declaredSymbol({ kind: DeclKind.Var, value: hir.varDecls[i].pat });
        const variable = new Sym(file, id);
        if (walk.reachedBindings.get(variable) === null) leftOutDeclarationsLeaveOutDeclarator(declarations, file, i);
      }
    }
  }
  const loadsOutsideUnits = (given: FileId): boolean =>
    walk.loadsByUnknownNameOutsideUnits(given) || walk.loadsIsolatedCodeOutsideUnits(given);
  const evaluatesText = (file: FileId): boolean => {
    return (
      searchBy(leftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize &&
      parsedSource(input.files, file)?.builtins.mentionsEvaluator() === true
    );
  };
  const holds = !loads.isAnyReached && !loadsIsolatedCode && !input.files.codeGraph.compiledFiles.some(x => loadsOutsideUnits(x));
  leftOut.holdsEveryLoadByUnknownName = holds && !input.files.codeGraph.compiledFiles.some(x => evaluatesText(x));
  const notAliveInFrontAll = notAliveInFront.all();
  const vec2 = pinned(new Vec<u32>());
  for (const item of notAliveInFrontAll) {
    if (!(searchBy(leftOut.files.all(), x => fileIdCmp(x, item)) instanceof ThrownUsize)) continue;
    vec2.push(item);
  }
  leftOut.filesAliveThroughLastSeedsAlone.become(vec2);
  steps.end("reach: list what is left out");
  steps.endWith(() => {
    const fileUnitss = walk.files.all();
    let sum: usize = 0;
    for (const item of fileUnitss) {
      if (item === null) continue;
      sum += item.units.length;
    }
    return `reach: ${sum} units`;
  });
  dropEach(pinned(walk.files.taken()), inParallel);
  steps.end("reach: drop the scans");
  leftOut.namesReadFromObjects = walk.namesReadFromObjects;
  leftOut.boundVariables = walk.boundVariables;
  reachedModules.required = walk.required;
  steps.endWith(() => {
    const how = Formatter.with(1761607712, 16, null);
    return `reach: ${leftOut.files.length} files and ${leftOut.functions.all.length} functions are left out; the same number where the same is left out: ${how.number(fingerprint(input, leftOut, reachedModules, inParallel).toString(16), "0x")}`;
  });
  return [leftOut, reachedModules];
}

class OfExportedItem {
  static hashOne(self: ExportedItem): u64 {
    "use inline";
    return partsHashOne<ExportedItem>(self, exportedItemHash_2238);
  }

  static eq(self: ExportedItem, other: ExportedItem): boolean {
    "use inline";
    return exportedItemEq(self, other);
  }
}

class OfProgramReachInterest {
  static hashOne(self: Interest): u64 {
    "use inline";
    return partsHashOne<Interest>(self, interestHash_91);
  }

  static eq(self: Interest, other: Interest): boolean {
    "use inline";
    return interestEq(self, other);
  }
}
