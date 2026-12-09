"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { orderOfTexts } from "../../../rust/formatting.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Pulled, Vec, filled, madeTimes, mappedList, only, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { latin1, letters, subarray, swap } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { ImportTargets, ResolveInput, ResolvedKind, SourceDialect, resolveWithin } from "../builtins/resolve.ts";
import { FileFacts } from "../builtins/resolve/resolver.ts";
import { RuntimeUses } from "../builtins/runtime-uses.ts";
import { MODULE_FLAGS_IS_PUBLIC, type Platforms } from "../builtins/table/entries.ts";
import { IntrinsicKind } from "../builtins/table/syntax.ts";
import { TOP_LEVEL, findParentPastCasts, isOnlyRead } from "./program-reach.ts";
import { filterEach, forEachMut } from "../ir/parallel.ts";
import { findLibraryModulesThatUnknownNamesMayStandFor } from "../load/contents/load-names.ts";
import { findRoadsByModuleObjects, usesOfWhatStartReads } from "../load/runtime-roots.ts";
import { type ParsedSource, type SourceKind, SourceKindTag, parsedSource } from "../load/sources.ts";
import { collectLibraryFunctions } from "../lower/module/library.ts";
import { SiteAnswerKind, candidatesHoldEveryName } from "../modules/bindings.ts";
import { moduleGraphFindSiteAnswer, moduleGraphHasRecord, moduleGraphIsLeftOut, moduleGraphIsPlaceholder } from "../modules/graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "../modules/plan.ts";
import {
  BuiltinId,
  OfRuntimeFunction,
  type RuntimeFunction,
  type RuntimeModule,
  runtimeModuleFromRegistryId,
} from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, moduleBySpecifier, moduleData, ownMember } from "../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Interner, OfU32, type SemaAtom, atomIsNone, prototype } from "../../sema/atom.ts";
import { type BoundInInArena, type Decl, DeclKind, OfSymbolId, ParentKind, type SymbolId, symbolIdIsNone } from "../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingTag, FUNCTION_FLAGS_USES_ARGUMENTS, equalsBinding } from "../../sema/bind/runtime.ts";
import type { FunctionRef, OfFunctionRef } from "../../sema/check/aot/answers.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import {
  type CallId,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  type Flags,
  type FnId,
  FnKind,
  MemberKind,
  ModifierKindTag,
  OfClassId,
  OfExprId,
  OfFnId,
  type PatId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  type VarDeclId,
  exportSpecIdFrom,
  exprIdFrom,
  exprIdIsNone,
  fnIdIsNone,
  hasBody,
  importSpecIdFrom,
  memberIdFrom,
  modifierIdFrom,
  paramIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { fileInRuntimeFunctionKind } from "../../sema/hir/runtime-syntax.ts";
import { type ImportSiteKind, ImportSiteKindTag, importSiteKindCall, importSiteKindCmp } from "../../sema/import-sites.ts";
import { evaluatesOwnThis } from "../../sema/module-format/this-of-file.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

export abstract class Library {
  abstract fileCount(): usize;
  abstract codeFiles(): Lasting<u32[]>;
  abstract atoms(): Pinned<Interner>;
  abstract tree(a: u32): LibraryTree | null;
  abstract version(a: u32): u32;
  abstract kind(a: u32): SourceKind;
  abstract findSiteTarget(a: u32, b: ImportSiteKind): SiteTarget | null;
  abstract findModuleFile(a: RuntimeModule): u32 | null;
  abstract findFunctionFile(a: u32): u32 | null;
  abstract runtimeModule(a: u32): RuntimeModule | null;
  abstract runtimeFunction(a: u32, b: Bytes): u32 | null;
}

export class LibraryTree implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly source: ParsedSource | null,
  ) {}
}

export const enum SiteTargetKind {
  Module,
  OneOf,
  AnyModule,
  Nothing,
}
export type SiteTarget =
  | { readonly kind: SiteTargetKind.Module; readonly value: ModuleRef }
  | { readonly kind: SiteTargetKind.OneOf; readonly value: Pinned<Vec<ModuleRef>> }
  | { readonly kind: SiteTargetKind.AnyModule }
  | { readonly kind: SiteTargetKind.Nothing };

export const enum ApplicationKind {
  Bound,
  Asks,
}
export type Application =
  | { readonly kind: ApplicationKind.Bound; readonly files: Files; readonly graph: ModuleGraph }
  | { readonly kind: ApplicationKind.Asks; readonly value: Pinned<RuntimeUses> };

export class ReachInput implements Value {
  constructor(
    readonly application: Application,
    readonly library: Library,
    public names: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly usedAtStart: Lasting<BuiltinId[]>,
    readonly holdsWhatUnseenCodeFinds: boolean,
    readonly canLoadCodeAtRunTime: boolean,
    readonly usesOfKeptCode: Pinned<HashMap<FileId, Pinned<RuntimeUses>, typeof OfU32>> | null,
  ) {}
}

export class ReachedRuntimeCode implements Value {
  constructor(
    readonly isFileReached: Pinned<Vec<boolean>>,
    readonly leftOutFunctions: Pinned<HashSet<FunctionRef, typeof OfFunctionRef>>,
  ) {}

  withIsFileReached(file: FileId): boolean {
    return this.isFileReached.room[file];
  }
}

class Unit implements Value {
  constructor(
    readonly functions: Pinned<Vec<FnId>>,
    readonly id: RuntimeFunction | null,
  ) {}

  clone(): Unit {
    return new Unit(this.functions.clone(), this.id);
  }
}

class Piece implements Value {
  constructor(
    readonly writtenAt: [u32, u32],
    readonly unit: u32,
  ) {}
}

const enum InterestKind {
  Unit,
  Evaluation,
  Export,
  EveryExport,
}
type Interest =
  | { readonly kind: InterestKind.Unit; readonly value: u32 }
  | { readonly kind: InterestKind.Evaluation; readonly value: ModuleRef }
  | { readonly kind: InterestKind.Export; readonly first: FileId; readonly second: SemaAtom }
  | { readonly kind: InterestKind.EveryExport; readonly value: ModuleRef };

const enum SymbolClassKind {
  Unit,
  ExportObject,
  Export,
  Other,
}
type SymbolClass =
  | { readonly kind: SymbolClassKind.Unit; readonly value: u32 }
  | { readonly kind: SymbolClassKind.ExportObject; readonly value: FileId }
  | { readonly kind: SymbolClassKind.Export; readonly first: FileId; readonly second: SemaAtom }
  | { readonly kind: SymbolClassKind.Other };

const enum HolderUseKind {
  Member,
  Initializer,
  NothingRead,
  Other,
}
type HolderUse =
  | { readonly kind: HolderUseKind.Member; readonly value: SemaAtom }
  | { readonly kind: HolderUseKind.Initializer; readonly value: VarDeclId }
  | { readonly kind: HolderUseKind.NothingRead }
  | { readonly kind: HolderUseKind.Other };

class FileUnits implements Value {
  constructor(
    readonly isLibrary: boolean,
    readonly units: Inline<Pinned<Vec<Unit>>>,
    readonly pieces: Inline<Pinned<Vec<Piece>>>,
    readonly interests: Inline<Pinned<Vec<Pinned<Vec<Interest>>>>>,
    readonly sites: Inline<Pinned<Vec<Pinned<Vec<ImportSiteKind>>>>>,
    readonly namedExports: Inline<Pinned<Vec<[SemaAtom, Interest]>>>,
    readonly isRegionReached: Inline<Pinned<Vec<boolean>>>,
    public isEveryExportReached: boolean,
  ) {}

  moved(): FileUnits {
    return new FileUnits(
      this.isLibrary,
      this.units.moved(),
      this.pieces.moved(),
      this.interests.moved(),
      this.sites.moved(),
      this.namedExports.moved(),
      this.isRegionReached.moved(),
      this.isEveryExportReached,
    );
  }

  clone(this: Pinned<FileUnits>): FileUnits {
    return new FileUnits(
      this.isLibrary,
      vecOf(this.units.all().map(x => x.clone())),
      this.pieces.clone(),
      vecOf(this.interests.all().map(x => pinned(x.clone()))),
      vecOf(this.sites.all().map(x => pinned(x.clone()))),
      this.namedExports.clone(),
      this.isRegionReached.clone(),
      this.isEveryExportReached,
    );
  }

  static withoutCode(): Pinned<FileUnits> {
    return new FileUnits(
      /* isLibrary */ false,
      /* units */ new Vec<Unit>(),
      /* pieces */ new Vec<Piece>(),
      /* interests */ vecOf<Pinned<Vec<Interest>>>([new Vec<Interest>()]),
      /* sites */ vecOf<Pinned<Vec<ImportSiteKind>>>([new Vec<ImportSiteKind>()]),
      /* namedExports */ new Vec<[u32, Interest]>(),
      /* isRegionReached */ vecOf<boolean>([false]),
      /* isEveryExportReached */ false,
    );
  }
}

class FileScan implements Value {
  constructor(
    readonly input: Pinned<ReachInput>,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly source: ParsedSource | null,
    readonly units: Inline<Pinned<Vec<Unit>>>,
    readonly pieces: Inline<Pinned<Vec<Piece>>>,
    readonly unitOfFunction: Inline<Pinned<HashMap<FnId, u32, typeof OfFnId>>>,
    readonly unitOfClass: Inline<Pinned<HashMap<ClassId, u32, typeof OfClassId>>>,
    readonly classes: Inline<Pinned<HashMap<SymbolId, SymbolClass, typeof OfSymbolId>>>,
    public exportObject: ExportObject | null,
    readonly exportedFunctions: Inline<Pinned<Vec<[SemaAtom, u32]>>>,
    readonly namesOfExportedBindings: Inline<Pinned<HashMap<ExprId, SemaAtom, typeof OfExprId>>>,
  ) {}

  static new(input: Pinned<ReachInput>, file: FileId, tree: LibraryTree): Pinned<FileScan> {
    return new FileScan(
      input,
      file,
      tree.hir,
      tree.bound,
      tree.analysis,
      tree.source,
      /* units */ new Vec<Unit>(),
      /* pieces */ new Vec<Piece>(),
      /* unitOfFunction */ HashMap.default2(OfFnId),
      /* unitOfClass */ HashMap.default2(OfClassId),
      /* classes */ HashMap.default2(OfSymbolId),
      /* exportObject */ null,
      /* exportedFunctions */ new Vec<[u32, u32]>(),
      /* namesOfExportedBindings */ HashMap.default2(OfExprId),
    );
  }

  addUnit(this: Pinned<FileScan>, function_: FnId, writtenAt: [u32, u32], id: RuntimeFunction | null): void {
    const unit = this.units.length;
    this.unitOfFunction.insert(function_, unit);
    this.pieces.push(new Piece(writtenAt, unit));
    const functions = pinned(new Vec<u32>(64));
    functions.push(function_);
    this.units.push(new Unit(functions, id));
  }

  addClassUnit(this: Pinned<FileScan>, class_: ClassId): void {
    const hir = this.hir;
    const unit = this.units.length;
    const functions = pinned(new Vec<u32>(64));
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const member2 = hir.members[member];
      const kind = member2.kind;
      const hasFunction =
        (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) &&
        !fnIdIsNone(member2.func) &&
        hasBody(hir.fns[member2.func]);
      const hasPlainKey = member2.key.kind !== PropKeyKind.Computed;
      const fromStart = member2.modifiers.start;
      const end2 = (member2.modifiers.start + member2.modifiers.len) >>> 0;
      const isDecorated = anyFrom(fromStart, end2, i2 => {
        const it = modifierIdFrom(i2);
        return hir.modifiers[it].kind.kind === ModifierKindTag.Decorator;
      });
      if (hasFunction && hasPlainKey && !isDecorated) {
        functions.push(member2.func);
        const { pos: from2, end: to } = member2.loc;
        this.pieces.push(new Piece([from2, to], unit));
      }
    }
    if (functions.length === 0) return;
    this.unitOfClass.insert(class_, unit);
    this.units.push(new Unit(functions, null));
  }

  collectLibraryUnits(this: Pinned<FileScan>): void {
    const library = this.input.library;
    const source = this.source;
    if (source === null) return;
    const hir = this.hir;
    const atoms = library.atoms();
    const all = collectLibraryFunctions(hir, this.analysis, atoms, source.builtins).all();
    for (const [function_, writtenAt] of all) {
      const func = hir.fns[function_];
      const isNamedExport = (func.flags & FLAGS_EXPORT) !== 0 && !atomIsNone(func.name);
      const exportName = isNamedExport ? atoms.bytes(func.name) : null;
      const id = exportName !== null ? library.runtimeFunction(this.file, exportName) : null;
      this.addUnit(function_, writtenAt, id);
    }
  }

  isStable(this: Pinned<FileScan>, binding: Binding): boolean {
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      return this.bound.isStableBinding(symbol);
    }
    return false;
  }

  collectModuleUnits(this: Pinned<FileScan>): void {
    const { hir, bound } = this;
    if (bound.runtime.evalScopes().length !== 0) return;
    this.exportObject = this.findExportObject();
    this.addExportedFunctions();
    const isPlainDeclaration = (flags: Flags, declaration: Decl): boolean => {
      const symbol = bound.declaredSymbol(declaration);
      return (flags & (FLAGS_AMBIENT | FLAGS_EXPORT | FLAGS_DEFAULT)) === 0 && !symbolIdIsNone(symbol) && bound.isStableBinding(symbol);
    };
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      if (this.analysis.decisions.isDeadStmt(statement)) continue;
      const kind = hir.stmts[statement].kind;
      switch (kind.kind) {
        case StmtKindTag.Fn: {
          const function_ = kind.value;
          const func = hir.fns[function_];
          if (hasBody(func) && isPlainDeclaration(func.flags, { kind: DeclKind.Fn, value: function_ })) {
            const writtenAt = hir.stmts[statement].loc;
            this.addUnit(function_, [writtenAt.pos, writtenAt.end], null);
          }
          break;
        }
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const fromStart = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i2 = fromStart; i2 < end; i2++) {
            const declaration = varDeclIdFrom(i2);
            this.addFunctionConstant(declaration);
          }
          break;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          if (isPlainDeclaration(hir.classes[class_].flags, { kind: DeclKind.Class, value: class_ })) this.addClassUnit(class_);
          break;
        }
      }
    }
    this.addStatementsThatSetUpUnits();
  }

  findUnitBehind(this: Pinned<FileScan>, object: ExprId): u32 | null {
    const hir = this.hir;
    let object2: ExprId = fileInSkipTypeAssertions(hir, object);
    const key = fileInMemberKey(hir, object2);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const holder = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === prototype) object2 = fileInSkipTypeAssertions(hir, holder);
    }
    if (hir.exprs[object2].kind.kind !== ExprKindTag.Ident) return null;
    const binding = this.bound.binding(object2);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    const classifySymbol = this.classifySymbol(symbol);
    if (classifySymbol.kind === SymbolClassKind.Unit) return classifySymbol.value;
    return null;
  }

  isEvaluatedWithoutCalls(this: Pinned<FileScan>, expression: ExprId, functions: Pinned<Vec<FnId>>): boolean {
    const hir = this.hir;
    const isName = (it: ExprId): boolean => {
      if (hir.exprs[fileInSkipTypeAssertions(hir, it)].kind.kind === ExprKindTag.Ident) return true;
      return false;
    };
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        functions.push(function_);
        return true;
      }
      case ExprKindTag.Ident:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
        return true;
      case ExprKindTag.Dot: {
        const key = fileInMemberKey(hir, expression2);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          if (name === prototype && isName(object)) return true;
        }
        return false;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        let found: boolean = true;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const property2 = hir.props[property];
          const key = property2.key;
          let hasPlainKey: boolean;
          switch (key.kind) {
            case PropKeyKind.Name:
              hasPlainKey = true;
              break;
            case PropKeyKind.Computed: {
              const key2 = key.value;
              hasPlainKey = isName(key2);
              break;
            }
            case PropKeyKind.None:
            case PropKeyKind.Private:
              hasPlainKey = false;
              break;
          }
          if (!(hasPlainKey && property2.kind !== PropKind.Spread && this.isEvaluatedWithoutCalls(property2.value, functions))) {
            found = false;
            break;
          }
        }
        return found;
      }
      default:
        return false;
    }
  }

  findCalledBuiltin(this: Pinned<FileScan>, callee: ExprId): BuiltinId | null {
    const source = this.source;
    if (source === null) return null;
    const ofExpr = source.builtins.ofExpr(callee);
    if (ofExpr === null) return null;
    switch (ofExpr.kind) {
      case ResolvedKind.Intrinsic:
        if (ofExpr.value.kind === IntrinsicKind.PrivateGlobal) {
          const kind = this.hir.exprs[callee].kind;
          if (kind.kind !== ExprKindTag.Ident) return null;
          const spelling = kind.value;
          const name = this.input.names.getPrivate(spelling);
          if (name === null) return null;
          return ownMember(BuiltinId.PrivateGlobals, name);
        }
        if (ofExpr.value.kind === IntrinsicKind.PrivateName) {
          const key = fileInMemberKey(this.hir, callee);
          if (key === null) return null;
          if (key[1].kind !== MemberKeyKind.Name) return null;
          const holder = key[0];
          const spelling = getValueOfMemberKey(key[1]);
          const holder2 = fileInSkipTypeAssertions(this.hir, holder);
          const sourceHolder = source.builtins.builtinOfExpression(holder2);
          if (sourceHolder === null) return null;
          const name = this.input.names.getPrivate(spelling);
          if (name === null) return null;
          return ownMember(sourceHolder, name);
        }
        return source.builtins.builtinOfExpression(callee);
      case ResolvedKind.Builtin:
      case ResolvedKind.DynamicGlobal:
        return source.builtins.builtinOfExpression(callee);
    }
  }

  findUnitThatIsSetUp(this: Pinned<FileScan>, expression: ExprId, functions: Pinned<Vec<FnId>>): u32 | null {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      const exprId = fileInMemberKey(hir, target);
      if (exprId === null) return null;
      const [object, key] = exprId;
      let hasPlainKey: boolean;
      switch (key.kind) {
        case MemberKeyKind.Name:
          hasPlainKey = true;
          break;
        case MemberKeyKind.Computed: {
          const key2 = key.value;
          if (hir.exprs[fileInSkipTypeAssertions(hir, key2)].kind.kind === ExprKindTag.Ident) hasPlainKey = true;
          else hasPlainKey = false;
          break;
        }
        case MemberKeyKind.PrivateName:
          hasPlainKey = false;
          break;
      }
      const unit = this.findUnitBehind(object);
      if (unit === null) return null;
      return hasPlainKey && this.isEvaluatedWithoutCalls(value, functions) ? unit : null;
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
      const builtin = this.findCalledBuiltin(callee);
      if (builtin === null) return null;
      const builtinCanonicalId = canonicalId(builtin);
      const setsUpFirstOperand =
        builtinCanonicalId === BuiltinId.ObjectDefineProperty ||
        builtinCanonicalId === BuiltinId.ObjectDefineProperties ||
        builtinCanonicalId === BuiltinId.ObjectSetPrototypeOf ||
        builtinCanonicalId === BuiltinId.PrivateGlobalsToClass;
      const range = hir.calls[call].args.range();
      const all = hir.ids;
      const [from, to] = range;
      let operands = subarray(all, from, to);
      const left = operands;
      if (left.length > 0) operands = subarray(left, 1);
      if (left.length === 0) return null;
      const unit = this.findUnitBehind(left[0]);
      if (unit === null) return null;
      let found: boolean = true;
      for (;;) {
        const left = operands;
        if (left.length === 0) break;
        operands = subarray(left, 1);
        const it = left[0];
        if (!this.isEvaluatedWithoutCalls(it, functions)) {
          found = false;
          break;
        }
      }
      return setsUpFirstOperand && found ? unit : null;
    }
    return null;
  }

  addStatementsThatSetUpUnits(this: Pinned<FileScan>): void {
    const hir = this.hir;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.Expr) continue;
      const expression = kind.value;
      if (this.analysis.decisions.isDeadStmt(statement)) continue;
      const functions = pinned(new Vec<u32>(64));
      const unit = this.findUnitThatIsSetUp(expression, functions);
      if (unit === null) continue;
      const writtenAt = hir.stmts[statement].loc;
      this.pieces.push(new Piece([writtenAt.pos, writtenAt.end], unit));
      for (const function_ of functions.all()) {
        this.unitOfFunction.insert(function_, unit);
        this.units.room[unit].functions.push(function_);
      }
    }
  }

  addFunctionConstant(this: Pinned<FileScan>, declaration: VarDeclId): void {
    const hir = this.hir;
    const node = hir.varDecls[declaration];
    if (exprIdIsNone(node.init)) return;
    const initializer = fileInSkipTypeAssertions(hir, node.init);
    const kind = hir.exprs[initializer].kind;
    if (kind.kind !== ExprKindTag.Fn) return;
    const function_ = kind.value;
    const isPlainName = hir.pats[node.pat].kind.kind === PatKindTag.Ident && (node.flags & (FLAGS_AMBIENT | FLAGS_EXPORT)) === 0;
    if (isPlainName && this.isStable(this.bound.initializedBinding(node.pat))) {
      const from = hir.exprs[initializer].pos;
      const to = hir.exprs[initializer].end;
      this.addUnit(function_, [from, to], null);
    }
  }

  findExportObject(this: Pinned<FileScan>): ExportObject | null {
    const hir = this.hir;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    let exported: u32 | null = null;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      const exprId = kind.kind === StmtKindTag.ExportDefault ? fileInSkipTypeAssertions(hir, kind.value) : null;
      if (exprId !== null) {
        exported = exprId;
        break;
      }
    }
    if (exported === null) return null;
    if (hir.exprs[exported].kind.kind === ExprKindTag.Object) return new ExportObject(exported, null);
    const binding = this.bound.binding(exported);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (!this.bound.isStableBinding(symbol)) return null;
    const bindingInitializer = this.bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const initializer = bindingInitializer.value;
    const literal = fileInSkipTypeAssertions(hir, initializer);
    return hir.exprs[literal].kind.kind === ExprKindTag.Object ? new ExportObject(literal, [symbol, exported]) : null;
  }

  addExportedFunctions(this: Pinned<FileScan>): void {
    const hir = this.hir;
    const exportObject = this.exportObject;
    const exprKind = exportObject !== null ? hir.exprs[exportObject.literal].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
    const properties = exprKind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const property2 = hir.props[property];
      if (exprIdIsNone(property2.value)) continue;
      const value = fileInSkipTypeAssertions(hir, property2.value);
      const key = property2.key;
      const kind = hir.exprs[value].kind;
      const kind2 = property2.kind;
      if (key.kind === PropKeyKind.Name && kind.kind === ExprKindTag.Fn) {
        const name = key.value;
        const function_ = kind.value;
        this.exportedFunctions.push([name, this.units.length]);
        this.addUnit(function_, [hir.exprs[value].pos, hir.exprs[value].end], null);
      } else if (
        key.kind === PropKeyKind.Name &&
        kind.kind === ExprKindTag.Ident &&
        (kind2 === PropKind.Init || kind2 === PropKind.Shorthand)
      ) {
        const name = key.value;
        this.namesOfExportedBindings.insert(value, name);
      }
    }
  }

  regionOf(this: Pinned<FileScan>, position: u32): u32 {
    const following = partitionPoint(this.pieces.room, 0, this.pieces.length, piece => piece.writtenAt[0] <= position);
    if (following >= 1) {
      const piece = this.pieces.room[following - 1];
      if (position < piece.writtenAt[1]) return (piece.unit + 1) >>> 0;
    }
    return TOP_LEVEL;
  }

  findLoadedFile(this: Pinned<FileScan>, call: ExprId): FileId | null {
    const sites: ImportSiteKind = { kind: ImportSiteKindTag.Require, value: call };
    const sites2: ImportSiteKind = { kind: ImportSiteKindTag.ImportMetaRequire, value: call };
    const sites3: ImportSiteKind = { kind: ImportSiteKindTag.GetBuiltinModule, value: call };
    const library = this.input.library;
    const all: Lasting<ImportSiteKind[]> = [sites, sites2, sites3];
    let left = vecOf(all).all();
    let found: SiteTarget | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const siteTarget = library.findSiteTarget(this.file, item);
      if (siteTarget === null) continue;
      found = siteTarget;
      break;
    }
    if (found === null) return null;
    if (
      found.kind === SiteTargetKind.Module &&
      (found.value.kind === ModuleRefKind.File ||
        found.value.kind === ModuleRefKind.Inner ||
        found.value.kind === ModuleRefKind.Facade ||
        found.value.kind === ModuleRefKind.Check)
    ) {
      const target =
        found.value.kind === ModuleRefKind.File
          ? found.value.value
          : found.value.kind === ModuleRefKind.Inner
            ? found.value.file
            : found.value.kind === ModuleRefKind.Facade
              ? found.value.value
              : found.value.kind === ModuleRefKind.Check
                ? found.value.value
                : unreachable();
      return target;
    }
    return null;
  }

  classifySymbol(this: Pinned<FileScan>, symbol: SymbolId): SymbolClass {
    const finish = this.classes.lookUp(symbol);
    if (finish !== undefined) {
      const class_ = finish;
      return class_;
    }
    const class_ = this.computeSymbolClass(symbol);
    this.classes.insert(symbol, class_);
    return class_;
  }

  computeSymbolClass(this: Pinned<FileScan>, symbol: SymbolId): SymbolClass {
    const hir = this.hir;
    const exportObject = this.exportObject;
    const exported = exportObject !== null ? exportObject.binding : null;
    if (exported !== null && exported[0] === symbol) return { kind: SymbolClassKind.ExportObject, value: this.file };
    if (!this.bound.isStableBinding(symbol)) return { kind: SymbolClassKind.Other };
    const unitOf = (function_: FnId): SymbolClass => {
      const unit = this.unitOfFunction.lookUp(function_);
      if (unit !== undefined) {
        return { kind: SymbolClassKind.Unit, value: unit };
      }
      return { kind: SymbolClassKind.Other };
    };
    const bindingInitializer = this.bound.bindingInitializer(hir, symbol);
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Function: {
        const function_ = bindingInitializer.value;
        return unitOf(function_);
      }
      case BindingInitializerKind.Expression: {
        const initializer = bindingInitializer.value;
        const initializer2 = fileInSkipTypeAssertions(hir, initializer);
        const kind = hir.exprs[initializer2].kind;
        if (kind.kind === ExprKindTag.Fn) {
          const function_ = kind.value;
          return unitOf(function_);
        }
        const target = this.findLoadedFile(initializer2);
        if (target !== null) return { kind: SymbolClassKind.ExportObject, value: target };
        return { kind: SymbolClassKind.Other };
      }
      case BindingInitializerKind.PatternProperty: {
        const { source, path } = bindingInitializer;
        const target = this.findLoadedFile(fileInSkipTypeAssertions(hir, source));
        if (target !== null && path.length > 0) {
          const name = path.room[0];
          return { kind: SymbolClassKind.Export, first: target, second: name };
        }
        return { kind: SymbolClassKind.Other };
      }
      case BindingInitializerKind.Class: {
        const class_ = bindingInitializer.value;
        const unit = this.unitOfClass.lookUp(class_);
        if (unit !== undefined) {
          return { kind: SymbolClassKind.Unit, value: unit };
        }
        return { kind: SymbolClassKind.Other };
      }
      default:
        return { kind: SymbolClassKind.Other };
    }
  }

  classifyHolderUse(this: Pinned<FileScan>, holder: ExprId): HolderUse {
    const { hir, bound } = this;
    const [parentPastCastsHolder, parent] = findParentPastCasts(hir, bound, holder);
    let parent2: ExprId;
    matched: {
      switch (parent.kind) {
        case ParentKind.Expr:
          parent2 = parent.value;
          break matched;
        case ParentKind.VarInit: {
          const declaration = parent.value;
          return { kind: HolderUseKind.Initializer, value: declaration };
        }
        case ParentKind.Stmt: {
          const statement = parent.value;
          if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) return { kind: HolderUseKind.NothingRead };
          break;
        }
      }
      return { kind: HolderUseKind.Other };
    }
    const kind = hir.exprs[parent2].kind;
    const key = fileInMemberKey(hir, parent2);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (object === parentPastCastsHolder && isOnlyRead(hir, bound, parent2)) return { kind: HolderUseKind.Member, value: name };
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (this.isOnlyLookedAt(call, parentPastCastsHolder)) return { kind: HolderUseKind.NothingRead };
    }
    return { kind: HolderUseKind.Other };
  }

  isOnlyLookedAt(this: Pinned<FileScan>, call: CallId, operand: ExprId): boolean {
    const hir = this.hir;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const builtin = this.findCalledBuiltin(callee);
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (!(rangeFrom < to && exprIdFrom(ids[rangeFrom]) === operand)) return false;
    const builtinId = builtin !== null ? canonicalId(builtin) : null;
    return (
      builtinId !== null &&
      (builtinId === BuiltinId.ObjectDefineProperty ||
        builtinId === BuiltinId.ObjectDefineProperties ||
        builtinId === BuiltinId.ReflectDefineProperty ||
        builtinId === BuiltinId.ObjectKeys ||
        builtinId === BuiltinId.ObjectGetOwnPropertyNames ||
        builtinId === BuiltinId.ReflectOwnKeys)
    );
  }

  isFunctionOnlyLookedAt(this: Pinned<FileScan>, reference: ExprId): boolean {
    const { hir, bound } = this;
    const parentOfExpr = bound.parentOfExpr(reference);
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.If && kind.test === reference) return true;
      return false;
    }
    let call: CallId;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      if (kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee !== reference) call = kind.value;
      else return false;
    } else {
      return false;
    }
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const binding = bound.binding(callee);
    if (binding.kind !== BindingTag.Symbol) return false;
    const called = binding.value;
    const bindingInitializer = bound.bindingInitializer(hir, called);
    if (bindingInitializer.kind !== BindingInitializerKind.Function) return false;
    const function_ = bindingInitializer.value;
    const flags = bound.functionFlags(function_);
    const usesArguments = (flags & FUNCTION_FLAGS_USES_ARGUMENTS) !== 0;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const hasSpread = anyFrom(from, to, i => {
      const it = exprIdFrom(all[i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    });
    if (!bound.isStableBinding(called) || usesArguments || hasSpread) return false;
    const range2 = hir.calls[call].args.range();
    const ids = hir.ids;
    const [from2, to2] = range2;
    const index = positionFrom(from2, to2, i => exprIdFrom(ids[i]) === reference);
    if (index === null) return false;
    const self2 = hir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    const from3 = fromStart + index;
    if (from3 >= end) return false;
    const parameter = paramIdFrom(from3);
    const parameter2 = hir.params[parameter];
    const symbol = bound.declaredSymbol({ kind: DeclKind.Param, value: parameter2.pat });
    if (hir.pats[parameter2.pat].kind.kind !== PatKindTag.Ident || !bound.isStableBinding(symbol)) return false;
    const end2 = hir.exprs.length;
    const vec = pinned(new Vec<u32>());
    vec.reserve(end2);
    for (let item = 0; item < end2; item++) vec.push(item);
    const left = new Pulled<u32>(vec.all());
    let found: boolean = true;
    while (!!left.has()) {
      const it = left.take();
      if (!(hir.exprs[it].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(it), { kind: BindingTag.Symbol, value: symbol })))
        continue;
      const parentOfExpr = bound.parentOfExpr(it);
      let holds: boolean;
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        if (kind.kind === ExprKindTag.Call && this.isOnlyLookedAt(kind.value, it)) holds = true;
        else holds = false;
      } else {
        holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  isFollowedByReferences(this: Pinned<FileScan>, name: PatId): boolean {
    const initializedBinding = this.bound.initializedBinding(name);
    if (initializedBinding.kind === BindingTag.Symbol) {
      const symbol = initializedBinding.value;
      return this.classifySymbol(symbol).kind !== SymbolClassKind.Other;
    }
    return false;
  }

  addInitializedNames(this: Pinned<FileScan>, declaration: VarDeclId, target: FileId, interests: Pinned<Vec<Interest>>): void {
    const hir = this.hir;
    const pattern = hir.varDecls[declaration].pat;
    const everyExport: Interest = { kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: target } };
    const kind = hir.pats[pattern].kind;
    if (kind.kind === PatKindTag.Ident && this.isFollowedByReferences(pattern)) return;
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = patPropIdFrom(i);
        const property2 = hir.patProps[property];
        const key = property2.key;
        if (key.kind === PropKeyKind.Name && !property2.isRest) {
          const name = key.value;
          const isName = hir.pats[property2.value].kind.kind === PatKindTag.Ident;
          if (!(isName && this.isFollowedByReferences(property2.value))) {
            interests.push({ kind: InterestKind.Export, first: target, second: name });
          }
        } else {
          interests.push(everyExport);
        }
      }
      return;
    }
    interests.push(everyExport);
  }

  addSite(this: Pinned<FileScan>, site: ImportSiteKind, interests: Pinned<Vec<Interest>>): void {
    const siteTarget = this.input.library.findSiteTarget(this.file, site);
    if (!(siteTarget !== null && siteTarget.kind === SiteTargetKind.Module)) {
      if (siteTarget !== null && siteTarget.kind === SiteTargetKind.OneOf) {
        const candidates = siteTarget.value;
        for (const candidate of candidates.all()) interests.push({ kind: InterestKind.EveryExport, value: candidate });
        return;
      }
      return;
    }
    const siteTargetTarget = siteTarget.value;
    const loaded =
      site.kind === ImportSiteKindTag.Require ||
      site.kind === ImportSiteKindTag.ImportMetaRequire ||
      site.kind === ImportSiteKindTag.GetBuiltinModule
        ? site.value
        : null;
    if (!(loaded !== null && siteTargetTarget.kind === ModuleRefKind.File)) {
      interests.push({ kind: InterestKind.EveryExport, value: siteTargetTarget });
      return;
    }
    const file = siteTargetTarget.value;
    interests.push({ kind: InterestKind.Evaluation, value: siteTargetTarget });
    const classifyHolderUse = this.classifyHolderUse(loaded);
    switch (classifyHolderUse.kind) {
      case HolderUseKind.Member: {
        const name = classifyHolderUse.value;
        interests.push({ kind: InterestKind.Export, first: file, second: name });
        return;
      }
      case HolderUseKind.Initializer: {
        const declaration = classifyHolderUse.value;
        this.addInitializedNames(declaration, file, interests);
        return;
      }
      case HolderUseKind.NothingRead:
        return;
      case HolderUseKind.Other:
        interests.push({ kind: InterestKind.EveryExport, value: siteTargetTarget });
        return;
    }
  }

  addNamedExports(this: Pinned<FileScan>, namedExports: Pinned<Vec<[SemaAtom, Interest]>>): void {
    const { hir, bound } = this;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.ExportNamed) continue;
      const export_ = kind.value;
      const clause = hir.exports[export_];
      if (clause.hasModuleSpecifier || clause.typeOnly) continue;
      const fromStart = clause.items.start;
      const end = (clause.items.start + clause.items.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const item = exportSpecIdFrom(i2);
        const exportedBinding = bound.exportedBinding(item);
        if (exportedBinding.kind !== BindingTag.Symbol) continue;
        const symbol = exportedBinding.value;
        const classifySymbol = this.classifySymbol(symbol);
        let interest: Interest;
        switch (classifySymbol.kind) {
          case SymbolClassKind.Other:
            interest = { kind: InterestKind.Evaluation, value: { kind: ModuleRefKind.File, value: this.file } };
            break;
          case SymbolClassKind.Unit: {
            const unit = classifySymbol.value;
            interest = { kind: InterestKind.Unit, value: unit };
            break;
          }
          case SymbolClassKind.Export: {
            const { first: target, second: name } = classifySymbol;
            interest = { kind: InterestKind.Export, first: target, second: name };
            break;
          }
          case SymbolClassKind.ExportObject: {
            const target = classifySymbol.value;
            interest = { kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: target } };
            break;
          }
        }
        namedExports.push([hir.exportSpecs[item].exported, interest]);
      }
    }
  }

  addNamesMadeByEvaluation(this: Pinned<FileScan>, namedExports: Pinned<Vec<[SemaAtom, Interest]>>): void {
    const hir = this.hir;
    const exportObject = this.exportObject;
    const exprKind = exportObject !== null ? hir.exprs[exportObject.literal].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
    const properties = exprKind.value;
    const all = namedExports.all();
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const item of all) set.insert(item[0]);
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const key = hir.props[property].key;
      if (key.kind === PropKeyKind.Name) {
        const name = key.value;
        if (set.insert(name)) {
          namedExports.push([name, { kind: InterestKind.Evaluation, value: { kind: ModuleRefKind.File, value: this.file } }]);
        }
      }
    }
  }

  scan(this: Pinned<FileScan>): Pinned<FileUnits> {
    const kind = this.input.library.kind(this.file);
    let isLibrary: boolean;
    if (kind.kind === SourceKindTag.RuntimeFunctions) {
      this.collectLibraryUnits();
      isLibrary = true;
    } else if (kind.kind === SourceKindTag.RuntimeModule) {
      this.collectModuleUnits();
      isLibrary = false;
    } else {
      return FileUnits.withoutCode();
    }
    sharedSortUnstableByKey(this.pieces.all(), piece => piece.writtenAt[0], u32Cmp);
    const regionCount = this.units.length + 1;
    const each = pinned(new Vec<Interest>());
    const interests = pinned(vecOf(madeTimes(regionCount, (): Pinned<Vec<Interest>> => each.clone())));
    const each2 = pinned(new Vec<ImportSiteKind>());
    const sites = pinned(vecOf(madeTimes(regionCount, (): Pinned<Vec<ImportSiteKind>> => each2.clone())));
    const namedExports = pinned(new Vec<[u32, Interest]>());
    const { hir, bound } = this;
    const end = hir.exprs.length;
    for (let reference = 0; reference < end; reference++) {
      if (hir.exprs[reference].kind.kind !== ExprKindTag.Ident) continue;
      const binding = bound.binding(reference);
      if (binding.kind !== BindingTag.Symbol) continue;
      const symbol = binding.value;
      const isEvaluated =
        bound.isEvaluatedIdent(reference) && !this.analysis.decisions.isDeadExpr(reference) && !bound.isInTypeQuery(reference);
      const isExport = (it: ExportObject): boolean => {
        const binding = it.binding;
        return binding !== null && binding[1] === reference;
      };
      if (!isEvaluated || (this.exportObject !== null && isExport(this.exportObject))) continue;
      const classifySymbol = this.classifySymbol(symbol);
      let interest: Interest;
      switch (classifySymbol.kind) {
        case SymbolClassKind.Other:
          continue;
        case SymbolClassKind.Unit: {
          if (this.isFunctionOnlyLookedAt(reference)) continue;
          const unit = classifySymbol.value;
          interest = { kind: InterestKind.Unit, value: unit };
          break;
        }
        case SymbolClassKind.Export: {
          const { first: target, second: name } = classifySymbol;
          interest = { kind: InterestKind.Export, first: target, second: name };
          break;
        }
        case SymbolClassKind.ExportObject: {
          const target = classifySymbol.value;
          const classifyHolderUse = this.classifyHolderUse(reference);
          switch (classifyHolderUse.kind) {
            case HolderUseKind.Member: {
              const name = classifyHolderUse.value;
              interest = { kind: InterestKind.Export, first: target, second: name };
              break;
            }
            case HolderUseKind.NothingRead:
              continue;
            case HolderUseKind.Initializer: {
              const declaration = classifyHolderUse.value;
              const region = this.regionOf(hir.exprs[reference].pos);
              this.addInitializedNames(declaration, target, interests.room[region]);
              continue;
            }
            case HolderUseKind.Other:
              interest = { kind: InterestKind.EveryExport, value: { kind: ModuleRefKind.File, value: target } };
              break;
          }
          break;
        }
      }
      const finish = this.namesOfExportedBindings.lookUp(reference);
      if (finish !== undefined) {
        const name = finish;
        namedExports.push([name, interest]);
      } else {
        interests.room[this.regionOf(hir.exprs[reference].pos)].push(interest);
      }
    }
    if (!isLibrary) this.addNamedExports(namedExports);
    for (const exportedFunction of this.exportedFunctions.all()) {
      namedExports.push([exportedFunction[0], { kind: InterestKind.Unit, value: exportedFunction[1] }]);
    }
    this.addNamesMadeByEvaluation(namedExports);
    const analysis = this.analysis;
    for (const site of analysis.importSites) {
      const call = importSiteKindCall(site.kind);
      if (call !== null && analysis.decisions.isDeadExpr(call)) continue;
      const region = call !== null ? this.regionOf(hir.exprs[call].pos) : TOP_LEVEL;
      sites.room[region].push(site.kind);
      this.addSite(site.kind, interests.room[region]);
    }
    return new FileUnits(
      isLibrary,
      this.units.moved(),
      this.pieces.moved(),
      interests.moved(),
      sites.moved(),
      namedExports.moved(),
      /* isRegionReached */ vecOf<boolean>(filled<boolean>(regionCount, false)),
      /* isEveryExportReached */ false,
    );
  }
}

class ExportObject implements Value {
  constructor(
    readonly literal: ExprId,
    readonly binding: [SymbolId, ExprId] | null,
  ) {}
}

class KnownFile implements Value {
  constructor(
    readonly version: u32,
    readonly units: Inline<Pinned<FileUnits>>,
    readonly uses: Inline<Pinned<Vec<Pinned<RuntimeUses> | null>>>,
    readonly facts: Lasting<(Pinned<FileFacts> | null)[]>,
  ) {}

  moved(): KnownFile {
    return new KnownFile(this.version, this.units.moved(), this.uses.moved(), this.facts);
  }
}

export class KnownRegions implements Value {
  constructor(readonly files: Inline<Pinned<HashMap<FileId, Pinned<KnownFile>, typeof OfFileId>>>) {}

  moved(): KnownRegions {
    return new KnownRegions(this.files.moved());
  }

  static default(): Pinned<KnownRegions> {
    return new KnownRegions(HashMap.default2(OfFileId));
  }

  forgetFilesLaidAgain(this: Pinned<KnownRegions>, versionOf: (a: FileId) => u32): void {
    "use inline";
    this.files.retain_2((given, known) => known.version === versionOf(given));
  }
}

export class Walk implements Value {
  constructor(
    readonly input: Pinned<ReachInput>,
    public known: Pinned<KnownRegions> | null,
    readonly files: Inline<Pinned<Vec<Pinned<FileUnits> | null>>>,
    readonly facts: Inline<Pinned<Vec<Lasting<(Pinned<FileFacts> | null)[]> | null>>>,
    readonly functionById: Inline<Pinned<HashMap<RuntimeFunction, [FileId, u32], typeof OfRuntimeFunction>>>,
    readonly isFileReached: Inline<Pinned<Vec<boolean>>>,
    public readsImportsByName: boolean,
    readonly pending: Inline<Pinned<Vec<[FileId, u32]>>>,
    public notesImports: boolean,
    public askingFile: FileId | null,
    readonly imports: Inline<Pinned<Vec<[FileId, FileId]>>>,
  ) {}

  static new(input: Pinned<ReachInput>, known: Pinned<KnownRegions> | null): Pinned<Walk> {
    const fileCount = input.library.fileCount();
    const all = pinned(new Vec<Pinned<FileUnits> | null>());
    all.reserve(fileCount);
    for (let i = 0; i < fileCount; i++) all.push(null);
    const walk = pinned(
      new Walk(
        input,
        known,
        /* files */ all.moved(),
        vecOf(filled(fileCount, null)),
        /* functionById */ HashMap.default2(OfRuntimeFunction),
        /* isFileReached */ vecOf<boolean>(filled<boolean>(fileCount, false)),
        /* readsImportsByName */ false,
        /* pending */ new Vec<[u32, u32]>(),
        /* notesImports */ false,
        /* askingFile */ null,
        /* imports */ new Vec<[u32, u32]>(),
      ),
    );
    for (const file of input.library.codeFiles()) {
      if (input.library.kind(file).kind !== SourceKindTag.RuntimeFunctions) continue;
      const unitsOf = walk.unitsOf(file).units.all();
      const count = unitsOf.length;
      const ids = pinned(new Vec<[u32, [u32, u32]]>());
      for (let item = 0; item < count; item++) {
        const f = ([index, unit]: [u32, Unit]): [RuntimeFunction, [FileId, u32]] | null => {
          const id = unit.id;
          if (id === null) return null;
          return [id, [file, index]];
        };
        const runtimeFunction = f([item, unitsOf[item]]);
        if (runtimeFunction === null) continue;
        ids.push(runtimeFunction);
      }
      walk.functionById.extendRuntimeFunction(ids);
    }
    return walk;
  }

  run(this: Pinned<Walk>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    "use inline";
    this.reachRoots(inParallel);
    while (this.pending.length !== 0) this.visitPendingRegions(inParallel);
  }

  scan(this: Pinned<Walk>, file: FileId): Pinned<FileUnits> {
    const input = this.input;
    const tree = input.library.tree(file);
    if (tree === null) return FileUnits.withoutCode();
    const known = this.known;
    if (known === null) {
      this.facts.room[file] = only<Pinned<FileFacts> | null>(null);
      return FileScan.new(input, file, tree).scan();
    }
    const version = input.library.version(file);
    const finish = known.files.find(file);
    if (finish === null || known.files.rows.values.room[finish].version !== version) {
      const units = FileScan.new(input, file, tree).scan();
      const knownFile = pinned(
        new KnownFile(
          version,
          units.moved(),
          vecOf<Pinned<RuntimeUses> | null>(madeTimes(units.interests.length, () => null)),
          only<Pinned<FileFacts> | null>(null),
        ),
      );
      known.files.insert(file, knownFile);
    }
    const knownFile = known.files.rows.values.room[known.files.find(file)!];
    this.facts.room[file] = knownFile.facts;
    return knownFile.units.clone();
  }

  unitsOf(this: Pinned<Walk>, file: FileId): Pinned<FileUnits> {
    "use inline";
    if (this.files.room[file] === null) {
      const units = this.scan(file);
      this.files.room[file] = units;
    }
    return this.files.room[file]!;
  }

  noteImport(this: Pinned<Walk>, imported: FileId | null): void {
    "use inline";
    const importer = this.askingFile;
    if (importer !== null && imported !== null) this.imports.push([importer, imported]);
  }

  reachUses(this: Pinned<Walk>, uses: Pinned<RuntimeUses>): void {
    if (this.notesImports) {
      for (const module of uses.modules) this.noteImport(this.input.library.findModuleFile(module));
      for (const function_ of uses.functions) this.noteImport(this.input.library.findFunctionFile(function_));
    }
    for (const module of uses.modules) this.evaluate({ kind: ModuleRefKind.Runtime, value: module });
    for (const module of uses.modulesReadWhole) this.reachEveryExport({ kind: ModuleRefKind.Runtime, value: module });
    const exportsRead = uses.exportsRead;
    for (const [module, name] of exportsRead) this.reachExportsNamed({ kind: ModuleRefKind.Runtime, value: module }, [name]);
    for (const function_ of uses.functions) this.reachFunction(function_);
  }

  reachNamedImports(this: Pinned<Walk>, application: Files, graph: ModuleGraph, file: FileId): Vec<RuntimeModule> {
    const readByName = pinned(new Vec<RuntimeModule>(64));
    const readWhole = pinned(new Vec<RuntimeModule>(64));
    if (!this.readsImportsByName) return readByName.moved();
    const hir = application.hir(file);
    for (const site of filesAnalysis(application, file).importSites) {
      const siteAnswer = moduleGraphFindSiteAnswer(graph, file, site.kind);
      if (!(siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module && siteAnswer.value.kind === ModuleRefKind.Runtime)) continue;
      const module = siteAnswer.value.value;
      const kind = site.kind;
      let names: Pinned<Vec<string>> | null;
      done: {
        if (kind.kind === ImportSiteKindTag.Import) {
          const import_ = kind.value;
          if (atomIsNone(hir.imports[import_].default_) && atomIsNone(hir.imports[import_].namespace)) {
            const self = hir.imports[import_].named;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            if (anyFrom(from, end, i => !hir.importSpecs[importSpecIdFrom(i)].typeOnly)) {
              const self = hir.imports[import_].named;
              const fromStart = self.start;
              const end2 = (self.start + self.len) >>> 0;
              const vec = pinned(new Vec<string>(64));
              let found: boolean = true;
              for (let i = fromStart; i < end2; i++) {
                const item = importSpecIdFrom(i);
                if (!!hir.importSpecs[item].typeOnly) continue;
                const bytes = application.atoms.bytes(hir.importSpecs[item].imported);
                if (isUtf8(bytes)) vec.push(latin1(bytes));
                if (!isUtf8(bytes)) {
                  found = false;
                  break;
                }
              }
              names = found ? vec : null;
              break done;
            }
          }
        }
        done2: {
          if (kind.kind === ImportSiteKindTag.ExportFrom) {
            const export_ = kind.value;
            if (!hir.exports[export_].typeOnly) {
              const self = hir.exports[export_].items;
              const from = self.start;
              const end = (self.start + self.len) >>> 0;
              if (anyFrom(from, end, i => !hir.exportSpecs[exportSpecIdFrom(i)].typeOnly)) {
                const self = hir.exports[export_].items;
                const fromStart = self.start;
                const end2 = (self.start + self.len) >>> 0;
                const vec = pinned(new Vec<string>(64));
                let found: boolean = true;
                for (let i = fromStart; i < end2; i++) {
                  const item = exportSpecIdFrom(i);
                  if (!!hir.exportSpecs[item].typeOnly) continue;
                  const bytes = application.atoms.bytes(hir.exportSpecs[item].local);
                  if (isUtf8(bytes)) vec.push(latin1(bytes));
                  if (!isUtf8(bytes)) {
                    found = false;
                    break;
                  }
                }
                names = found ? vec : null;
                break done2;
              }
            }
          }
          names = null;
        }
      }
      if (names !== null) {
        sortPart(names.room, 0, names.length, (x, y) => orderOfTexts(x, y));
        names.dedup((x, y) => x === y);
        this.reachExportsNamed({ kind: ModuleRefKind.Runtime, value: module }, names.all());
        readByName.push(module);
      } else {
        readWhole.push(module);
      }
    }
    let kept = 0;
    for (let i = 0; i < readByName.length; i++) {
      const item = readByName.room[i];
      if (!readWhole.all().includes(item)) swap(readByName.room, kept++, i);
    }
    readByName.length = kept;
    return readByName.moved();
  }

  reachRoots(this: Pinned<Walk>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    const application = this.input.application;
    this.readsImportsByName =
      application.kind === ApplicationKind.Bound && !loadsModulesByComputedNames(application.files, application.graph);
    if (this.input.holdsWhatUnseenCodeFinds || this.input.canLoadCodeAtRunTime)
      this.reachUses(RuntimeUses.ofUnseenCode(this.input.platform));
    const application2 = this.input.application;
    if (application2.kind === ApplicationKind.Bound) {
      this.reachWhatApplicationAsks(application2.files, application2.graph, inParallel);
    } else {
      const uses = application2.value;
      this.reachUses(uses);
    }
    if (this.input.canLoadCodeAtRunTime) {
      const threads = moduleBySpecifier(letters("node:worker_threads"));
      if (threads !== null) this.evaluate({ kind: ModuleRefKind.Runtime, value: threads });
    }
    for (const file of this.input.library.codeFiles()) {
      if (this.input.library.kind(file).kind !== SourceKindTag.RuntimeFunctions) continue;
      if (
        !this.unitsOf(file)
          .units.all()
          .some(x => x.id !== null)
      )
        this.reachUnits(file, given => true);
    }
  }

  reachWhatApplicationAsks(
    this: Pinned<Walk>,
    application: Files,
    graph: ModuleGraph,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): void {
    const input = this.input;
    const usedAtStart = usesOfWhatStartReads(input.usedAtStart, input.platform);
    this.reachUses(usedAtStart);
    const asks = usedAtStart.asks;
    const boundByNoSite = pinned(new Vec<RuntimeModule>());
    const asksLibrary = (file: FileId): boolean => !asksNothingOfLibrary(application, graph, file);
    for (const file of filterEach(application.codeGraph.compiledFiles, inParallel, asksLibrary).all()) {
      const readByName = pinned(this.reachNamedImports(application, graph, file));
      const compiled = filesCompiled(application, file);
      const answers: Lasting<CodeAnswer[]> = compiled !== null ? compiled.codeAnswers : [];
      for (const answer of answers) {
        if (answer.kind === CodeAnswerKind.HostModule) {
          const module = runtimeModuleFromRegistryId(answer.value);
          if (module !== null && !readByName.all().includes(module)) this.reachEveryExport({ kind: ModuleRefKind.Runtime, value: module });
        }
      }
      const source = parsedSource(application, file);
      if (source !== null) {
        const usesOfKeptCode = input.usesOfKeptCode;
        const ofKeptCode: Pinned<RuntimeUses> | null = usesOfKeptCode !== null ? usesOfKeptCode.get(file) : null;
        const uses = ofKeptCode ?? source.builtins.getUses();
        this.reachUses(uses);
        asks.add(uses.asks);
        for (const named of source.namedModules()) {
          this.reachEveryExport({ kind: ModuleRefKind.Runtime, value: named.module });
          boundByNoSite.push(named.module);
        }
      }
    }
    if (!(this.input.holdsWhatUnseenCodeFinds || this.input.canLoadCodeAtRunTime)) {
      const other = findRoadsByModuleObjects(application);
      asks.roadsToNamespaces |= other;
      this.reachUses(RuntimeUses.ofAsks(asks, this.input.platform));
    }
    const modules = pinned(findLibraryModulesThatUnknownNamesMayStandFor(application, inParallel));
    for (const module of modules.all()) {
      this.reachEveryExport({ kind: ModuleRefKind.Runtime, value: module });
      boundByNoSite.push(module);
    }
    const platform = this.input.platform;
    this.reachUses(RuntimeUses.ofNativeModulesHandedOut(boundByNoSite.all(), platform));
  }

  findFile(this: Pinned<Walk>, module: ModuleRef): FileId | null {
    switch (module.kind) {
      case ModuleRefKind.File:
        return module.value;
      case ModuleRefKind.Inner:
        return module.file;
      case ModuleRefKind.Facade:
        return module.value;
      case ModuleRefKind.Check:
        return module.value;
      case ModuleRefKind.Runtime: {
        const module2 = module.value;
        return this.input.library.findModuleFile(module2);
      }
      case ModuleRefKind.External:
        return null;
    }
  }

  isPublicModule(this: Pinned<Walk>, file: FileId): boolean {
    "use inline";
    const module = this.input.library.runtimeModule(file);
    return module !== null && (moduleData(module).flags & MODULE_FLAGS_IS_PUBLIC) !== 0;
  }

  reachRegion(this: Pinned<Walk>, file: FileId, region: u32): boolean {
    const units = this.unitsOf(file);
    const old = units.isRegionReached.room[region];
    units.isRegionReached.room[region] = true;
    if (old) return false;
    this.pending.push([file, region]);
    const old2 = this.isFileReached.room[file];
    this.isFileReached.room[file] = true;
    const isFirstOfFile = !old2;
    if (region === TOP_LEVEL && !this.readsImportsByName && this.isPublicModule(file)) {
      this.reachEveryExport({ kind: ModuleRefKind.File, value: file });
    }
    if (isFirstOfFile && this.input.canLoadCodeAtRunTime) this.reachUnits(file, given => true);
    return isFirstOfFile;
  }

  reachUnits(this: Pinned<Walk>, file: FileId, isWanted: (a: Unit) => boolean): void {
    const end = this.unitsOf(file).units.length;
    for (let unit = 0; unit < end; unit++) if (isWanted(this.unitsOf(file).units.room[unit])) this.reachUnit(file, unit);
  }

  reachUnit(this: Pinned<Walk>, file: FileId, unit: u32): void {
    const isFirstOfFile = this.reachRegion(file, (unit + 1) >>> 0);
    if (!this.unitsOf(file).isLibrary) {
      this.reachRegion(file, TOP_LEVEL);
      return;
    }
    if (isFirstOfFile) this.reachUnits(file, unit => unit.id === null);
  }

  reachFunction(this: Pinned<Walk>, function_: RuntimeFunction): void {
    const i = this.functionById.find(function_);
    const fileId = i !== null ? this.functionById.rows.remove(i) : null;
    if (fileId !== null) {
      const [file, unit] = fileId;
      this.reachUnit(file, unit);
    }
  }

  evaluate(this: Pinned<Walk>, module: ModuleRef): void {
    const file = this.findFile(module);
    if (file === null) return;
    if (this.unitsOf(file).isLibrary) {
      this.reachUnits(file, given => true);
      return;
    }
    this.reachRegion(file, TOP_LEVEL);
  }

  readsThis(this: Pinned<Walk>, file: FileId, function_: FnId): boolean {
    const tree = this.input.library.tree(file);
    if (tree === null) return false;
    const hir = tree.hir;
    return (
      fileInRuntimeFunctionKind(hir, function_) !== FnKind.Arrow &&
      (tree.bound.fns[function_].containsThis || evaluatesOwnThis(hir, function_, false))
    );
  }

  reachExport(this: Pinned<Walk>, file: FileId, name: SemaAtom): void {
    this.evaluate({ kind: ModuleRefKind.File, value: file });
    const units = this.unitsOf(file);
    const all = units.namedExports.all();
    const interests = pinned(new Vec<Interest>(64));
    for (const item of all) {
      if (item[0] !== name) continue;
      interests.push(item[1]);
    }
    for (const interest of interests.all()) {
      if (interest.kind === InterestKind.Unit) {
        const unit = interest.value;
        const functions = this.unitsOf(file).units.room[unit].functions;
        if (functions.length === 1) {
          const function_ = functions.room[0];
          if (this.readsThis(file, function_)) this.reachEveryExport({ kind: ModuleRefKind.File, value: file });
        }
      }
      this.follow(file, interest);
    }
  }

  reachExportsNamed(this: Pinned<Walk>, module: ModuleRef, names: Lasting<string[]>): void {
    const file = this.findFile(module);
    if (file === null) return;
    const atoms = this.input.library.atoms();
    const isRead = (name: SemaAtom): boolean =>
      names.some(x => {
        return isText(atoms.bytes(name), x);
      });
    const readExports = pinned(new Vec<u32>(64));
    const all = this.unitsOf(file).namedExports.all();
    for (const [name] of all) if (isRead(name) && !readExports.all().includes(name)) readExports.push(name);
    if (readExports.length !== names.length) {
      this.reachEveryExport(module);
      return;
    }
    for (const name of readExports.all()) this.reachExport(file, name);
  }

  reachEveryExport(this: Pinned<Walk>, module: ModuleRef): void {
    this.evaluate(module);
    const file = this.findFile(module);
    if (file === null) return;
    const units = this.unitsOf(file);
    const old = units.isEveryExportReached;
    units.isEveryExportReached = true;
    if (old) return;
    const all = units.namedExports.taken().all();
    for (const [, interest] of all) this.follow(file, interest);
  }

  follow(this: Pinned<Walk>, file: FileId, interest: Interest): void {
    switch (interest.kind) {
      case InterestKind.Unit: {
        const unit = interest.value;
        this.reachUnit(file, unit);
        return;
      }
      case InterestKind.Evaluation: {
        const module = interest.value;
        this.evaluate(module);
        return;
      }
      case InterestKind.Export: {
        const { first: target, second: name } = interest;
        this.reachExport(target, name);
        return;
      }
      case InterestKind.EveryExport: {
        const module = interest.value;
        this.reachEveryExport(module);
        return;
      }
    }
  }

  findTargetModule(this: Pinned<Walk>, file: FileId, site: ImportSiteKind): RuntimeModule | null {
    const siteTarget = this.input.library.findSiteTarget(file, site);
    if (siteTarget === null) return null;
    if (
      siteTarget.kind === SiteTargetKind.Module &&
      (siteTarget.value.kind === ModuleRefKind.File ||
        siteTarget.value.kind === ModuleRefKind.Facade ||
        siteTarget.value.kind === ModuleRefKind.Check)
    ) {
      const target = siteTarget.value.value;
      return this.input.library.runtimeModule(target);
    }
    if (siteTarget.kind === SiteTargetKind.Module && siteTarget.value.kind === ModuleRefKind.Runtime) return siteTarget.value.value;
    return null;
  }

  visitPendingRegions(this: Pinned<Walk>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    const all = this.pending.taken().all();
    const vec = pinned(new Vec<RegionText>());
    for (const [file, region] of all) {
      const enterRegion = this.enterRegion(file, region);
      if (enterRegion === null) continue;
      vec.push(enterRegion);
    }
    const regionTexts = vec.all();
    const regions = pinned(new Vec<[RegionText, Pinned<RuntimeUses> | null]>());
    regions.reserve(regionTexts.length);
    for (const regionText of regionTexts) {
      const known = this.known;
      const known2: Pinned<KnownFile> | null = known !== null ? known.files.get(regionText.file) : null;
      let uses: Pinned<RuntimeUses> | null;
      if (known2 !== null) {
        const use = known2.uses.room[regionText.region];
        uses = use !== null ? use.clone() : null;
      } else {
        uses = null;
      }
      regions.push([regionText, uses]);
    }
    const input = this.input;
    const { library, names, platform } = input;
    const holdsLanguage = input.holdsWhatUnseenCodeFinds || input.canLoadCodeAtRunTime;
    const facts = this.facts;
    forEachMut<[RegionText, Pinned<RuntimeUses> | null]>(regions.all(), inParallel, given => {
      const tree = library.tree(given.value[0].file);
      if (!(tree !== null && given.value[1] === null)) return;
      const { hir, bound, analysis } = tree;
      const input = pinned(
        new ResolveInput(
          hir,
          bound,
          analysis.decisions,
          library.atoms(),
          analysis.moduleFormat,
          ImportTargets.new(given.value[0].targets.all()),
          names,
          platform,
          SourceDialect.Runtime,
          /* replaced */ [],
          /* runsTests */ false,
          holdsLanguage,
          /* isTextAsked */ !holdsLanguage,
        ),
      );
      const facts2 = facts.room[given.value[0].file]!;
      makeOnce(facts2, 0, () => FileFacts.new(input));
      const facts3 = facts2[0]!;
      const next = resolveWithin(input, given.value[0].ranges.all(), facts3).uses;
      given.value = [given.value[0], next];
    });
    const regionsRegionTexts = regions.all();
    for (const [text, uses] of regionsRegionTexts) {
      const uses2 = uses ?? RuntimeUses.default();
      this.askingFile = text.file;
      this.reachUses(uses2);
      this.askingFile = null;
      const known = this.known;
      if (known !== null) {
        const known2 = known.files.get(text.file);
        if (known2 !== null) known2.uses.room[text.region] = uses2;
      }
    }
  }

  noteImportsOfSite(this: Pinned<Walk>, file: FileId, site: ImportSiteKind): void {
    if (!this.notesImports) return;
    const siteTarget = this.input.library.findSiteTarget(file, site);
    const targets: Pinned<Vec<ModuleRef>> =
      siteTarget !== null && siteTarget.kind === SiteTargetKind.Module
        ? vecOf([siteTarget.value])
        : siteTarget !== null && siteTarget.kind === SiteTargetKind.OneOf
          ? siteTarget.value
          : new Vec<ModuleRef>();
    for (const target of targets.all()) {
      const target2 = this.findFile(target);
      if (target2 !== null) this.imports.push([file, target2]);
    }
  }

  enterRegion(this: Pinned<Walk>, file: FileId, region: u32): RegionText | null {
    const units = this.unitsOf(file);
    const interests = units.interests.room[region];
    units.interests.room[region] = new Vec<Interest>();
    const sites = units.sites.room[region];
    units.sites.room[region] = new Vec<ImportSiteKind>();
    let ranges: Pinned<Vec<[u32, u32]>>;
    if (region >= 1) {
      const unit = region - 1;
      const all = units.pieces.all();
      const vec = pinned(new Vec<[u32, u32]>());
      for (const item of all) {
        if (item.unit !== unit) continue;
        vec.push(item.writtenAt);
      }
      ranges = vec;
    } else {
      const ranges2 = pinned(roomy<[u32, u32]>(units.pieces.length + 1));
      let start: u32 = 0;
      for (const piece of units.pieces.all()) {
        ranges2.push([start, piece.writtenAt[0]]);
        start = piece.writtenAt[1];
      }
      ranges2.push([start, 0xffffffff]);
      ranges = ranges2;
    }
    for (const interest of interests.all()) this.follow(file, interest);
    for (const site of sites.all()) this.noteImportsOfSite(file, site);
    const tree = this.input.library.tree(file);
    if (tree === null) return null;
    if (tree.source === null) return null;
    const importSiteKinds = sites.all();
    const targets = mappedList<ImportSiteKind, [ImportSiteKind, RuntimeModule | null]>(importSiteKinds, item => [
      item,
      this.findTargetModule(file, item),
    ]);
    sharedSortUnstableByKey(targets.all(), target => target[0], importSiteKindCmp);
    return new RegionText(file, region, ranges, targets);
  }
}

class RegionText implements Value {
  constructor(
    readonly file: FileId,
    readonly region: u32,
    readonly ranges: Pinned<Vec<[u32, u32]>>,
    readonly targets: Pinned<Vec<[ImportSiteKind, RuntimeModule | null]>>,
  ) {}
}

function neverRuns(graph: ModuleGraph, file: FileId): boolean {
  return moduleGraphIsLeftOut(graph, { kind: ModuleRefKind.File, value: file }) && !moduleGraphIsPlaceholder(graph, file);
}

function asksNothingOfLibrary(application: Files, graph: ModuleGraph, file: FileId): boolean {
  if (!neverRuns(graph, file)) return false;
  const compiledModule = filesCompiled(application, file);
  let holds: boolean;
  if (compiledModule !== null) {
    holds = compiledModule.codeAnswers.every(x => {
      return x.kind === CodeAnswerKind.File || x.kind === CodeAnswerKind.Erased;
    });
  } else {
    holds = false;
  }
  return holds;
}

function loadsModulesByComputedNames(application: Files, graph: ModuleGraph): boolean {
  let left = application.codeGraph.compiledFiles;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const file = left2[0];
    if (neverRuns(graph, file)) continue;
    const analysis = filesAnalysis(application, file);
    let hasRecord2 = !moduleGraphHasRecord(graph, file);
    if (!hasRecord2) {
      const source = parsedSource(application, file);
      hasRecord2 = source === null || source.builtins.getLoadsUnknownModules();
    }
    let holds = hasRecord2;
    if (!holds) {
      const found = analysis.importSites.some(item => {
        const siteAnswer = moduleGraphFindSiteAnswer(graph, file, item.kind);
        const x =
          siteAnswer !== null &&
          siteAnswer.kind === SiteAnswerKind.Computed &&
          !candidatesHoldEveryName(siteAnswer.value, analysis, item.specifier) &&
          graph.findWhyNameIsPathAlone(application, file, item.specifierNode) === null;
        return x;
      });
      holds = found;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}
