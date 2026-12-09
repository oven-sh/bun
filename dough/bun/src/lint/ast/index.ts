"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { Stepping } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, partitionPoint, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, u64, wrapU64 } from "dough";
import { Modifier as AstDeclModifier, ReferenceIndex, Sink, TypeParam as AstDeclTypeParam } from "../../ahead.ts";
import { contains, indexOfCharUsize, lastIndexOfAny } from "../../bun-core/string/immutable.ts";
import type { FileComments } from "../../format/js/comments.ts";
import { Ident, Name as AstNameName } from "./name.ts";
import type { Parents } from "./node.ts";
import { Stmt as StmtStmt } from "./stmt.ts";
import { TypeNode as AstTyTypeNode, angleBrackets } from "./ty.ts";
import { Store } from "../code-path/state.ts";
import type { PerFile as JestJestPerFile } from "../jest/jest.ts";
import { type LanguageOptions, SourceType } from "../language.ts";
import type { Parsed } from "../languages.ts";
import { PerFile as PerFilePerFile } from "../linter/per-file.ts";
import type { PerFile as ReactCompilerPerFile } from "../react-compiler/index.ts";
import { ByKind, File } from "../runner.ts";
import { LineBreaks, type Lines } from "../source.ts";
import { Span as LintSpanSpan } from "../span.ts";
import { type TokenStore, skipTrivia, tokenLen, tokensBefore } from "../tokens/index.ts";
import type { Checker } from "../types/index.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { DynAny_3 } from "../../model/core/any.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Intern, type SemaAtom, atomIsSome, writtenName } from "../../sema/atom.ts";
import {
  type BoundInGrowable,
  type BoundInInArena,
  type ClassOwner,
  type FnInfo,
  type MemberOwner,
  type PackedParent,
  type Parent,
  ParentKind,
  type PatParent,
  type ScopeId,
  packedParentGet,
} from "../../sema/bind/index.ts";
import type { Outline } from "../../sema/check/jsdoc.ts";
import {
  type Alias,
  type Branches,
  type BranchesAt,
  type Call,
  type CallId,
  type Case,
  type Class,
  type Comment,
  type Diagnostic,
  DiagnosticKind,
  type Enum,
  type EnumId,
  type EnumMember,
  type Export,
  type ExportSpec,
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FileKind,
  type Flags,
  type FnId,
  type Func,
  IMPORT_META,
  type IdList,
  type Import,
  type ImportEquals,
  type ImportSpec,
  type Interface,
  type Jsx,
  type Mapped,
  type Member,
  type Modifier as SemaHirModifier,
  type ModifierId,
  type Module,
  type Name as SemaHirName,
  ONLY_IN_OXC_DIALECT,
  type OfExprId,
  type Param,
  type Pat,
  type PatElem,
  type PatProp,
  type Prop,
  type PropId,
  type Span as HirSpan,
  type Stmt as SemaHirStmt,
  type StmtId,
  TOP_LEVEL_AWAIT,
  type TupleElem,
  type TypeNode as HirTypeNode,
  type TypeNodeId,
  type TypeParam as HirTypeParam,
  type VarDecl,
  branchesAtOf,
  listAtOf,
  namePosIn,
  stmtModifiersIn,
} from "../../sema/hir.ts";
import type { Json } from "../../sema/json.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";

class FileCommentsAsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<FileComments>) {
    super();
  }
}

class JestPerFileAsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<JestJestPerFile>) {
    super();
  }
}

class LintReactCompilerPerFileAsAny_3 extends DynAny_3 {
  constructor(readonly it: Gc<Ref<ReactCompilerPerFile>>) {
    super();
  }
}

class UnitAsAny_3 extends DynAny_3 {
  constructor(readonly it: true) {
    super();
  }
}

class VecU8AsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }
}

/** A node's list of children: arguments, statements, members. */
export class List<T_ extends { span(): LintSpanSpan; isSynthetic(): boolean }> implements Value {
  constructor(
    readonly file: File,
    readonly start: u32,
    readonly len: u32,
    /** True if the elements are `Hir::ids[start..]` rather than the ids `start..` themselves. */
    readonly isIndirect: boolean,
  ) {}

  static ids<T_ extends { span(): LintSpanSpan; isSynthetic(): boolean }, I>(file: File, list: IdList<I>): List<T_> {
    "use inline";
    return new List<T_>(file, list.start, list.len, /* isIndirect */ true);
  }

  static run<T_ extends { span(): LintSpanSpan; isSynthetic(): boolean }, I extends number>(file: File, span: HirSpan<I>): List<T_> {
    "use inline";
    return new List<T_>(file, span.start, span.len, /* isIndirect */ false);
  }

  static empty<T_ extends { span(): LintSpanSpan; isSynthetic(): boolean }>(file: File): List<T_> {
    return new List<T_>(file, /* start */ 0, /* len */ 0, /* isIndirect */ false);
  }

  at<TClass extends { fromRaw(file: File, id: u32): T_ }>(i: u32, classOfT: TClass): T_ {
    "use inline";
    let id: u32;
    if (this.isIndirect) {
      const at = (this.start + i) >>> 0;
      id = at < this.file.hir.ids.length ? this.file.hir.ids[at] : 0xffffffff;
    } else {
      id = (this.start + i) >>> 0;
    }
    return classOfT.fromRaw(this.file, id);
  }

  /** The elements' ids, if they're stored in `Hir.ids` and none of them is skipped. */
  listedIds(): Lasting<u32[]> | null {
    "use inline";
    if (this.isIndirect && !hasSyntheticNodes(this.file)) {
      const to = (this.start + this.len) >>> 0;
      return this.start <= to && to <= this.file.hir.ids.length ? subarray(this.file.hir.ids, this.start, to) : null;
    }
    return null;
  }

  iter(): Iter<T_> {
    "use inline";
    return new Iter<T_>(/* list */ this, /* front */ 0, /* back */ this.len, /* skipsSynthetic */ hasSyntheticNodes(this.file));
  }

  getLen<TClass extends { fromRaw(file: File, id: u32): T_ }>(classOfT: TClass): usize {
    "use inline";
    if (hasSyntheticNodes(this.file)) return this.countNonSynthetic(classOfT);
    return this.len;
  }

  countNonSynthetic<TClass extends { fromRaw(file: File, id: u32): T_ }>(classOfT: TClass): usize {
    "use noinline";
    const iterator: Pinned<Iter<T_>> = this.iter();
    let count = 0;
    while (iterator.next(classOfT) !== null) count++;
    return count;
  }

  isEmpty<TClass extends { fromRaw(file: File, id: u32): T_ }>(classOfT: TClass): boolean {
    "use inline";
    return this.getLen(classOfT) === 0;
  }

  get<TClass extends { fromRaw(file: File, id: u32): T_ }>(i: usize, classOfT: TClass): T_ | null {
    if (hasSyntheticNodes(this.file)) return this.getNonSynthetic(i, classOfT);
    return i < this.len ? this.at(i >>> 0, classOfT) : null;
  }

  getNonSynthetic<TClass extends { fromRaw(file: File, id: u32): T_ }>(i: usize, classOfT: TClass): T_ | null {
    "use noinline";
    const iterator = pinned(this.iter());
    let found: T_ | null = null;
    let count = 0;
    for (let next = iterator.next(classOfT); next !== null; next = iterator.next(classOfT)) {
      if (!(count++ >= i)) continue;
      found = next;
      break;
    }
    return found;
  }

  first<TClass extends { fromRaw(file: File, id: u32): T_ }>(classOfT: TClass): T_ | null {
    return this.get(0, classOfT);
  }

  last<TClass extends { fromRaw(file: File, id: u32): T_ }>(classOfT: TClass): T_ | null {
    "use inline";
    return this.iter().nextBack(classOfT);
  }

  /** The number of elements that start at or before `offset`, including the synthetic ones that iteration skips. */
  countUntil<TClass extends { fromRaw(file: File, id: u32): T_ }>(offset: u32, classOfT: TClass): u32 {
    let from: u32 = 0;
    let to: u32 = this.len;
    while (from < to) {
      const middle = (from + Math.trunc(((to - from) >>> 0) / 2)) >>> 0;
      if (this.at(middle, classOfT).span().start <= offset) from = (middle + 1) >>> 0;
      else to = middle;
    }
    return from;
  }

  /** The whole list, or if it's long and `offset` is given, only the last element that starts at or before `offset`. */
  near<TClass extends { fromRaw(file: File, id: u32): T_ }>(offset: u32 | null, classOfT: TClass): Iter<T_> {
    "use inline";
    if (offset !== null && this.len > 8) return this.nearInLongList(offset, classOfT);
    return this.iter();
  }

  nearInLongList<TClass extends { fromRaw(file: File, id: u32): T_ }>(offset: u32, classOfT: TClass): Iter<T_> {
    "use noinline";
    const all = pinned(this.iter());
    if (!all.skipsSynthetic) {
      all.back = this.countUntil(offset, classOfT);
      all.front = Math.max(all.back - 1, 0);
    }
    return all.copy();
  }

  /** The element that contains `offset`. */
  around<TClass extends { fromRaw(file: File, id: u32): T_ }>(offset: u32, classOfT: TClass): T_ | null {
    const countUntil = this.countUntil(offset, classOfT);
    if (countUntil < 1) return null;
    const it = this.at(countUntil - 1, classOfT);
    return offset < it.span().end && !it.isSynthetic() ? it : null;
  }

  /** `List.around`, plus the element before it, as `List.before` would return for its start. */
  aroundWithPrevious(this: List<StmtStmt>, offset: u32): [StmtStmt, StmtStmt | null] | null {
    const countUntil = this.countUntil(offset, StmtStmt);
    if (countUntil < 1) return null;
    const at = countUntil - 1;
    const it = this.at(at, StmtStmt);
    if (offset >= it.span().end || it.isSynthetic()) return null;
    const before = pinned(this.iter());
    before.back = at;
    return [it, before.nextBack(StmtStmt)];
  }

  /**
   * The index of the element that starts at `start`. In a file with nodes synthesized from JSDoc comments, it has to
   * count the preceding elements one by one.
   */
  indexOfStart<TClass extends { fromRaw(file: File, id: u32): T_ }>(start: u32, classOfT: TClass): usize | null {
    const countUntil = this.countUntil(start, classOfT);
    if (countUntil < 1) return null;
    const at = countUntil - 1;
    const it = this.at(at, classOfT);
    if (it.span().start !== start || it.isSynthetic()) return null;
    const before = pinned(this.iter());
    before.back = at;
    if (before.skipsSynthetic) {
      const iterator: Pinned<Iter<T_>> = before.copy();
      let count = 0;
      while (iterator.next(classOfT) !== null) count++;
      return count;
    }
    return at;
  }

  /** The element before the one that starts at `start`. */
  before(this: List<StmtStmt>, start: u32): StmtStmt | null {
    const rest = pinned(this.iter());
    const countUntil = this.countUntil(start, StmtStmt);
    if (countUntil < 1) return null;
    rest.back = countUntil - 1;
    return rest.nextBack(StmtStmt);
  }

  /** The element after the one that starts at `start`. */
  after<TClass extends { fromRaw(file: File, id: u32): T_ }>(start: u32, classOfT: TClass): T_ | null {
    "use inline";
    const rest = pinned(this.iter());
    rest.front = this.countUntil(start, classOfT);
    return rest.next(classOfT);
  }

  intoIter(): Iter<T_> {
    return this.iter();
  }

  /**
   * The `<..>` around type arguments, which is the range of ESLint's `TSTypeParameterInstantiation`. `null` if the
   * list is empty.
   */
  angleBracketsSpan(this: List<AstTyTypeNode>): LintSpanSpan | null {
    const first = this.first(AstTyTypeNode);
    if (first === null) return null;
    const last = this.last(AstTyTypeNode);
    if (last === null) return null;
    return angleBrackets(first.file, first.outerSpan().start, last.outerSpan().end);
  }

  /**
   * The `<..>` around type parameters, which is the range of ESLint's `TSTypeParameterDeclaration`. `null` if the
   * list is empty.
   */
  angleBracketsSpan2(this: List<AstDeclTypeParam>): LintSpanSpan | null {
    const first = this.first(AstDeclTypeParam);
    if (first === null) return null;
    const last = this.last(AstDeclTypeParam);
    if (last === null) return null;
    return angleBrackets(first.file, first.span().start, last.span().end);
  }

  each<TClass extends { fromRaw(file: File, id: u32): T_ }>(of: TClass): Stepping<T_, Pinned<Iter<T_>>, TClass> {
    "use inline";
    return new Stepping<T_, Pinned<Iter<T_>>, TClass>(pinned(this.iter()), of);
  }

  some<TClass extends { fromRaw(file: File, id: u32): T_ }>(of: TClass, test: (x: T_) => boolean): boolean {
    "use inline";
    for (const x of this.each(of)) if (test(x)) return true;
    return false;
  }

  every<TClass extends { fromRaw(file: File, id: u32): T_ }>(of: TClass, test: (x: T_) => boolean): boolean {
    "use inline";
    for (const x of this.each(of)) if (!test(x)) return false;
    return true;
  }

  find<TClass extends { fromRaw(file: File, id: u32): T_ }>(of: TClass, test: (x: T_) => boolean): T_ | null {
    "use inline";
    for (const x of this.each(of)) if (test(x)) return x;
    return null;
  }

  collect<TClass extends { fromRaw(file: File, id: u32): T_ }>(of: TClass): Pinned<Vec<T_>> {
    "use inline";
    const all = pinned(new Vec<T_>());
    for (const x of this.each(of)) all.push(x);
    return all;
  }
}

/** Same, for a `bind::Bound`'s side tables. */
export class Bound implements Value {
  constructor(
    public ids: Lasting<u32[]>,
    readonly exprParent: Lasting<PackedParent[]>,
    readonly stmtParent: Lasting<PackedParent[]>,
    readonly typeScope: Lasting<ScopeId[]>,
    readonly patParent: Lasting<PatParent[]>,
    readonly propOwner: Lasting<ExprId[]>,
    readonly memberOwner: Lasting<MemberOwner[]>,
    readonly paramFn: Lasting<FnId[]>,
    readonly typeParamScope: Lasting<ScopeId[]>,
    readonly fns: Lasting<FnInfo[]>,
    readonly classOwner: Lasting<ClassOwner[]>,
    readonly classScope: Lasting<ScopeId[]>,
    readonly enumMemberOwner: Lasting<EnumId[]>,
    readonly varStmt: Lasting<StmtId[]>,
    readonly caseStmt: Lasting<StmtId[]>,
    readonly typeQueryOperands: Lasting<ExprId[]>,
    readonly exprKinds: Bytes,
    readonly exprKindCounts: Lasting<u32[]>,
    readonly kindCounts: Lasting<u32[]>,
  ) {}

  moved(): Bound {
    return new Bound(
      this.ids,
      this.exprParent,
      this.stmtParent,
      this.typeScope,
      this.patParent,
      this.propOwner,
      this.memberOwner,
      this.paramFn,
      this.typeParamScope,
      this.fns,
      this.classOwner,
      this.classScope,
      this.enumMemberOwner,
      this.varStmt,
      this.caseStmt,
      this.typeQueryOperands,
      this.exprKinds,
      this.exprKindCounts,
      this.kindCounts,
    );
  }

  /** Generic over where the lists are stored. */
  static new(source: BoundInGrowable): Bound {
    "use inline";
    return new Bound(
      source.ids.all(),
      source.exprParent.all(),
      source.stmtParent.all(),
      source.typeScope.all(),
      source.patParent.all(),
      source.propOwner.all(),
      source.memberOwner.all(),
      source.paramFn.all(),
      source.typeParamScope.all(),
      source.fns.all(),
      source.classOwner.all(),
      source.classScope.all(),
      source.enumMemberOwner.all(),
      source.varStmt.all(),
      source.caseStmt.all(),
      source.typeQueryOperands.all(),
      source.exprKinds.bytes(),
      source.exprKindCounts.all(),
      source.kindCounts.all(),
    );
  }

  /** Generic over where the lists are stored. */
  static new_2(source: Pinned<BoundInInArena>): Bound {
    const list = source.enumMemberOwner;
    const enumMemberOwner: Lasting<u32[]> = list !== null ? list.all() : [];
    const typeQueryOperands = source.typeQueryOperands;
    return new Bound(
      source.ids,
      source.exprParent,
      source.stmtParent,
      source.typeScope,
      source.patParent,
      source.propOwner,
      source.memberOwner,
      source.paramFn,
      source.typeParamScope,
      source.fns,
      source.classOwner,
      source.classScope,
      enumMemberOwner,
      source.varStmt,
      source.caseStmt,
      typeQueryOperands !== null ? typeQueryOperands.all() : [],
      source.exprKinds,
      source.exprKindCounts,
      source.kindCounts,
    );
  }

  /** Returns `Parent.None` if `e` isn't an expression in this file. */
  parentOfExpr(this: Pinned<Bound>, e: ExprId): Parent {
    "use inline";
    const parent = e < this.exprParent.length ? this.exprParent[e] : null;
    return packedParentGet(parent ?? 0);
  }

  /** Returns `Parent.None` if `s` isn't a statement in this file. */
  parentOfStmt(this: Pinned<Bound>, s: StmtId): Parent {
    "use inline";
    const parent = s < this.stmtParent.length ? this.stmtParent[s] : null;
    return packedParentGet(parent ?? 0);
  }
}

/**
 * The vectors of a `hir::File` as slices. That type is invariant in its session's lifetime and these slices
 * aren't, which is what lets every handle have a single lifetime.
 */
export class Hir implements Value {
  constructor(
    public text: Bytes,
    readonly ids: Lasting<u32[]>,
    readonly numbers: Lasting<number[]>,
    readonly exprs: Lasting<Expr[]>,
    readonly stmts: Lasting<SemaHirStmt[]>,
    readonly types: Lasting<HirTypeNode[]>,
    readonly pats: Lasting<Pat[]>,
    readonly patProps: Lasting<PatProp[]>,
    readonly patElems: Lasting<PatElem[]>,
    readonly fns: Lasting<Func[]>,
    readonly params: Lasting<Param[]>,
    readonly typeParams: Lasting<HirTypeParam[]>,
    readonly classes: Lasting<Class[]>,
    readonly interfaces: Lasting<Interface[]>,
    readonly aliases: Lasting<Alias[]>,
    readonly enums: Lasting<Enum[]>,
    readonly enumMembers: Lasting<EnumMember[]>,
    readonly modules: Lasting<Module[]>,
    readonly members: Lasting<Member[]>,
    readonly props: Lasting<Prop[]>,
    readonly varDecls: Lasting<VarDecl[]>,
    readonly calls: Lasting<Call[]>,
    readonly cases: Lasting<Case[]>,
    readonly jsx: Lasting<Jsx[]>,
    readonly imports: Lasting<Import[]>,
    readonly importSpecs: Lasting<ImportSpec[]>,
    readonly importEquals: Lasting<ImportEquals[]>,
    readonly exports: Lasting<Export[]>,
    readonly exportSpecs: Lasting<ExportSpec[]>,
    readonly tupleElems: Lasting<TupleElem[]>,
    readonly mapped: Lasting<Mapped[]>,
    readonly modifiers: Lasting<SemaHirModifier[]>,
    readonly names: Lasting<SemaHirName[]>,
    readonly parens: Lasting<[ExprId, u32, u32][]>,
    readonly nonNullEnds: Lasting<[ExprId, u32][]>,
    readonly farNames: Lasting<[ExprId, u32][]>,
    readonly taggedTemplates: Lasting<[CallId, ExprId][]>,
    readonly jsxExpressions: Lasting<[ExprId, u32, u32][]>,
    readonly bodyStarts: Lasting<[FnId, u32][]>,
    readonly modifiersOfParams: Lasting<HirSpan<ModifierId>[]>,
    readonly modifiersOfStmts: Lasting<[StmtId, HirSpan<ModifierId>][]>,
    readonly modifiersOfProps: Lasting<[PropId, HirSpan<ModifierId>][]>,
    readonly withBodies: Lasting<[u32, u32][]>,
    readonly detachedSemicolons: Lasting<[u32, u32][]>,
    readonly importAttributes: Lasting<[u32, ExprId][]>,
    readonly deferredImportCalls: Lasting<[ExprId, u32][]>,
    readonly jsdocComments: Lasting<[u32, u32][]>,
    readonly comments: Lasting<Comment[]>,
    readonly keywordIdentifierPositions: Lasting<u32[]>,
    readonly mentioned: Lasting<u64[]>,
    readonly diagnostics: Lasting<Diagnostic[]>,
  ) {}

  moved(): Hir {
    return new Hir(
      this.text,
      this.ids,
      this.numbers,
      this.exprs,
      this.stmts,
      this.types,
      this.pats,
      this.patProps,
      this.patElems,
      this.fns,
      this.params,
      this.typeParams,
      this.classes,
      this.interfaces,
      this.aliases,
      this.enums,
      this.enumMembers,
      this.modules,
      this.members,
      this.props,
      this.varDecls,
      this.calls,
      this.cases,
      this.jsx,
      this.imports,
      this.importSpecs,
      this.importEquals,
      this.exports,
      this.exportSpecs,
      this.tupleElems,
      this.mapped,
      this.modifiers,
      this.names,
      this.parens,
      this.nonNullEnds,
      this.farNames,
      this.taggedTemplates,
      this.jsxExpressions,
      this.bodyStarts,
      this.modifiersOfParams,
      this.modifiersOfStmts,
      this.modifiersOfProps,
      this.withBodies,
      this.detachedSemicolons,
      this.importAttributes,
      this.deferredImportCalls,
      this.jsdocComments,
      this.comments,
      this.keywordIdentifierPositions,
      this.mentioned,
      this.diagnostics,
    );
  }

  /** Generic over where the lists are stored. */
  static new(source: FileInGrowable): Hir {
    "use inline";
    return new Hir(
      cowDeref_U8s(source.text),
      source.ids.all(),
      source.numbers.all(),
      source.exprs.all(),
      source.stmts.all(),
      source.types.all(),
      source.pats.all(),
      source.patProps.all(),
      source.patElems.all(),
      source.fns.all(),
      source.params.all(),
      source.typeParams.all(),
      source.classes.all(),
      source.interfaces.all(),
      source.aliases.all(),
      source.enums.all(),
      source.enumMembers.all(),
      source.modules.all(),
      source.members.all(),
      source.props.all(),
      source.varDecls.all(),
      source.calls.all(),
      source.cases.all(),
      source.jsx.all(),
      source.imports.all(),
      source.importSpecs.all(),
      source.importEquals.all(),
      source.exports.all(),
      source.exportSpecs.all(),
      source.tupleElems.all(),
      source.mapped.all(),
      source.modifiers.all(),
      source.names.all(),
      source.parens.all(),
      source.nonNullEnds.all(),
      source.farNames.all(),
      source.taggedTemplates.all(),
      source.jsxExpressions.all(),
      source.bodyStarts.all(),
      source.modifiersOfParams.all(),
      source.modifiersOfStmts.all(),
      source.modifiersOfProps.all(),
      source.withBodies.all(),
      source.detachedSemicolons.all(),
      source.importAttributes.all(),
      source.deferredImportCalls.all(),
      source.jsdocComments.all(),
      source.comments.all(),
      source.keywordIdentifierPositions.all(),
      source.mentioned.all(),
      source.diagnostics.all(),
    );
  }

  /** Generic over where the lists are stored. */
  static new_2(source: Pinned<FileInInArena>): Hir {
    const list = source.enums;
    const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
    const enumMembers = source.enumMembers;
    const enumMembers2: Lasting<EnumMember[]> = enumMembers !== null ? enumMembers.all() : [];
    const modules = source.modules;
    const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
    const jsx = source.jsx;
    const jsxs: Lasting<Jsx[]> = jsx !== null ? jsx.all() : [];
    const importEquals = source.importEquals;
    const importEqualss: Lasting<ImportEquals[]> = importEquals !== null ? importEquals.all() : [];
    const tupleElems = source.tupleElems;
    const tupleElems2: Lasting<TupleElem[]> = tupleElems !== null ? tupleElems.all() : [];
    const mapped = source.mapped;
    const mappeds: Lasting<Mapped[]> = mapped !== null ? mapped.all() : [];
    const nonNullEnds = source.nonNullEnds;
    const all: Lasting<[u32, u32][]> = nonNullEnds !== null ? nonNullEnds.all() : [];
    const farNames = source.farNames;
    const all2: Lasting<[u32, u32][]> = farNames !== null ? farNames.all() : [];
    const taggedTemplates = source.taggedTemplates;
    const all3: Lasting<[u32, u32][]> = taggedTemplates !== null ? taggedTemplates.all() : [];
    const modifiersOfProps = source.modifiersOfProps;
    const spans: Lasting<[u32, HirSpan<ModifierId>][]> = modifiersOfProps !== null ? modifiersOfProps.all() : [];
    const withBodies = source.withBodies;
    const all4: Lasting<[u32, u32][]> = withBodies !== null ? withBodies.all() : [];
    const detachedSemicolons = source.detachedSemicolons;
    const all5: Lasting<[u32, u32][]> = detachedSemicolons !== null ? detachedSemicolons.all() : [];
    const importAttributes = source.importAttributes;
    const all6: Lasting<[u32, u32][]> = importAttributes !== null ? importAttributes.all() : [];
    const deferredImportCalls = source.deferredImportCalls;
    const all7: Lasting<[u32, u32][]> = deferredImportCalls !== null ? deferredImportCalls.all() : [];
    const jsdocComments = source.jsdocComments;
    const all8: Lasting<[u32, u32][]> = jsdocComments !== null ? jsdocComments.all() : [];
    const keywordIdentifierPositions = source.keywordIdentifierPositions;
    return new Hir(
      cowDeref_U8s(source.text),
      source.ids,
      source.numbers,
      source.exprs,
      source.stmts,
      source.types,
      source.pats,
      source.patProps,
      source.patElems,
      source.fns,
      source.params,
      source.typeParams,
      source.classes,
      source.interfaces,
      source.aliases,
      enums,
      enumMembers2,
      modules2,
      source.members,
      source.props,
      source.varDecls,
      source.calls,
      source.cases,
      jsxs,
      source.imports,
      source.importSpecs,
      importEqualss,
      source.exports,
      source.exportSpecs,
      tupleElems2,
      mappeds,
      source.modifiers,
      source.names,
      source.parens,
      /* nonNullEnds */ all,
      /* farNames */ all2,
      /* taggedTemplates */ all3,
      source.jsxExpressions,
      source.bodyStarts,
      source.modifiersOfParams,
      source.modifiersOfStmts,
      /* modifiersOfProps */ spans,
      /* withBodies */ all4,
      /* detachedSemicolons */ all5,
      /* importAttributes */ all6,
      all7,
      /* jsdocComments */ all8,
      source.comments,
      keywordIdentifierPositions !== null ? keywordIdentifierPositions.all() : [],
      source.mentioned,
      cowDeref<Diagnostic, Records<Diagnostic>>(source.diagnostics),
    );
  }

  /** Returns the modifiers of statement `s`, like `node.Modifiers()`. */
  stmtModifiers(this: Pinned<Hir>, s: StmtId): HirSpan<ModifierId> {
    return stmtModifiersIn(this.modifiersOfStmts, s);
  }

  /** Returns the offset where the property name of the `Dot` expression `e` starts. */
  namePos(this: Pinned<Hir>, e: ExprId): u32 {
    "use inline";
    return namePosIn(this.exprs, this.farNames, e);
  }

  branches(this: Pinned<Hir>, at: BranchesAt): Branches {
    return branchesAtOf(at, this.ids);
  }

  listAt(this: Pinned<Hir>, list: u32): IdList<TypeNodeId> {
    return listAtOf(list, this.ids);
  }
}

/**
 * The first and last of `Lazy.unicodeEscapes`. It covers the whole text until those are computed, and it's empty
 * if there are none.
 */
type UnicodeEscapeRange = [u32, u32];

function unicodeEscapeRangeDefault(): UnicodeEscapeRange {
  return [0, 0xffffffff];
}

/** Values computed from a file lazily, once each. */
export class Lazy implements Value {
  constructor(
    public lines: Pinned<Lines> | null,
    public tokens: Pinned<TokenStore> | null,
    public parents: Pinned<Parents> | null,
    public jsdoc: Pinned<Outline> | null,
    public hasErrorTypes: boolean | null,
    /** `sourceType` */
    public oxcSourceType: SourceType | null,
    /** `File.backslashes` */
    public backslashes: Lasting<u32[]> | null,
    /** The offset of every `\u` in the text, in order. */
    public unicodeEscapes: Lasting<u32[]> | null,
    public unicodeEscapeRange: UnicodeEscapeRange,
    /** One bit per expression, set if it's in parentheses. */
    public parenthesized: Lasting<u64[]> | null,
    /** `Node.index` */
    public kindIndexOffsets: Lasting<u32[]> | null,
    /** `Stmt.directive` */
    public directives: [u32, u32] | null,
    /** The enclosing array or object from the last `Expr.isAssignmentTarget` call, and its answer. */
    public lastAssignmentTarget: [ExprId, boolean] | null,
    /** Maps each `a, b` nested deep at the start of a long `a, b, c, ..` to the whole sequence. */
    public sequenceRoots: Pinned<HashMap<ExprId, ExprId, typeof OfExprId>> | null,
    /** The start and end of the `a.b` in each `<a.b>` and `</a.b>`, in order. */
    public jsxTagsWithDots: Lasting<[u32, u32][]> | null,
    readonly references: Inline<Pinned<ReferenceIndex>>,
    readonly byKind: Inline<Pinned<ByKind>>,
    readonly codePaths: Inline<Pinned<Store>>,
    readonly linter: Inline<Pinned<PerFilePerFile>>,
    readonly extensions: Inline<Lasting<(DynAny_3 | null)[]>, 2>,
  ) {}

  static default(): Lazy {
    "use inline";
    return new Lazy(
      /* lines */ null,
      /* tokens */ null,
      /* parents */ null,
      /* jsdoc */ null,
      /* hasErrorTypes */ null,
      /* oxcSourceType */ null,
      /* backslashes */ null,
      /* unicodeEscapes */ null,
      unicodeEscapeRangeDefault(),
      /* parenthesized */ null,
      /* kindIndexOffsets */ null,
      /* directives */ null,
      /* lastAssignmentTarget */ null,
      /* sequenceRoots */ null,
      /* jsxTagsWithDots */ null,
      /* references */ ReferenceIndex.default(),
      ByKind.default(),
      Store.default(),
      /* linter */ PerFilePerFile.default(),
      /* extensions */ [null, null],
    );
  }
}

export class Iter<T_ extends { isSynthetic(): boolean; span(): LintSpanSpan }> implements Value {
  constructor(
    public list: List<T_>,
    public front: u32,
    public back: u32,
    /** True if some elements may be synthesized from JSDoc comments. Those are skipped. */
    public skipsSynthetic: boolean,
  ) {}

  copy(): Iter<T_> {
    return new Iter<T_>(this.list, this.front, this.back, this.skipsSynthetic);
  }

  moved(): Iter<T_> {
    return new Iter<T_>(this.list, this.front, this.back, this.skipsSynthetic);
  }

  become(this: Pinned<Iter<T_>>, other: Iter<T_>): void {
    this.list = other.list;
    this.front = other.front;
    this.back = other.back;
    this.skipsSynthetic = other.skipsSynthetic;
  }

  next<TClass extends { fromRaw(file: File, id: u32): T_ }>(this: Pinned<Iter<T_>>, classOfT: TClass): T_ | null {
    if (this.skipsSynthetic) return this.nextNonSynthetic(classOfT);
    if (this.front < this.back) {
      this.front = (this.front + 1) >>> 0;
      return this.list.at((this.front - 1) >>> 0, classOfT);
    }
    return null;
  }

  nextBack<TClass extends { fromRaw(file: File, id: u32): T_ }>(this: Pinned<Iter<T_>>, classOfT: TClass): T_ | null {
    if (this.skipsSynthetic) return this.nextBackNonSynthetic(classOfT);
    if (this.front < this.back) {
      this.back = (this.back - 1) >>> 0;
      return this.list.at(this.back, classOfT);
    }
    return null;
  }

  nextNonSynthetic<TClass extends { fromRaw(file: File, id: u32): T_ }>(this: Pinned<Iter<T_>>, classOfT: TClass): T_ | null {
    "use noinline";
    while (this.front < this.back) {
      const it = this.list.at(this.front, classOfT);
      this.front = (this.front + 1) >>> 0;
      if (!it.isSynthetic()) return it;
    }
    return null;
  }

  nextBackNonSynthetic<TClass extends { fromRaw(file: File, id: u32): T_ }>(this: Pinned<Iter<T_>>, classOfT: TClass): T_ | null {
    "use noinline";
    while (this.front < this.back) {
      this.back = (this.back - 1) >>> 0;
      const it = this.list.at(this.back, classOfT);
      if (!it.isSynthetic()) return it;
    }
    return null;
  }
}

/**
 * `path` is the path to report. `types` is the type checker, if the file is part of a checked program. `language`
 * is the file's configured options. `File.language` can [differ](LanguageOptions::without_module_syntax).
 */
export function new_GrowableGrowable(
  path: Bytes,
  hir: FileInGrowable,
  bound: BoundInGrowable,
  atoms: Intern,
  language: Pinned<LanguageOptions>,
  types: Pinned<Checker> | null,
): File {
  const makesAModule = TOP_LEVEL_AWAIT | IMPORT_META;
  const commonjs = language.withoutModuleSyntax;
  const language2 = commonjs !== null && !hir.hasModuleSyntax && (hir.rareSyntax & makesAModule) === 0 ? commonjs : language;
  const hidesCasts = hir.isJs && hir.jsdocComments.length !== 0;
  // Every lookup in the list is a binary search by the keyword's position.
  // The type checker parses its files the way tsc does, so it never sets these bits. Setting them here means
  // "maybe".
  const { body, kind, isJs, isFlow } = hir;
  const plainExprs: Lasting<Expr[]> = hidesCasts ? [] : hir.exprs.all();
  const plainStmts: Lasting<SemaHirStmt[]> = hidesCasts ? [] : hir.stmts.all();
  const hasParseErrors = hir.hasErrors || hir.hasParseDiagnostics;
  const mayBindAParameterTwice = hir.mayBindAParameterTwice;
  const rareSyntax = types !== null ? (hir.rareSyntax | ONLY_IN_OXC_DIALECT) >>> 0 : hir.rareSyntax;
  const hir2 = pinned(Hir.new(hir));
  const bound2 = pinned(Bound.new(bound));
  const texts = atoms.ownTexts();
  return new File(
    hir2.moved(),
    plainExprs,
    plainStmts,
    bound2.moved(),
    atoms,
    texts,
    Lazy.default(),
    types,
    Sink.default(),
    /* modules */ null,
    /* formatter */ null,
    /* handedBack */ null,
    /* packageModule */ null,
    /* inferredFrom */ null,
    /* inferredGlobals */ undefined,
    /* isLaterScript */ false,
    /* parsed */ null,
    language2,
    language,
    body,
    path,
    kind,
    isJs,
    isFlow,
    hidesCasts,
    hasParseErrors,
    mayBindAParameterTwice,
    rareSyntax,
  );
}

/**
 * `path` is the path to report. `types` is the type checker, if the file is part of a checked program. `language`
 * is the file's configured options. `File.language` can [differ](LanguageOptions::without_module_syntax).
 */
export function newFile(
  path: Bytes,
  hir: Pinned<FileInInArena>,
  bound: BoundInGrowable,
  atoms: Intern,
  language: Pinned<LanguageOptions>,
  types: Pinned<Checker> | null,
): File {
  const makesAModule = TOP_LEVEL_AWAIT | IMPORT_META;
  const commonjs = language.withoutModuleSyntax;
  const language2 = commonjs !== null && !hir.hasModuleSyntax && (hir.rareSyntax & makesAModule) === 0 ? commonjs : language;
  const hidesCasts = hir.isJs && (hir.jsdocComments !== null ? hir.jsdocComments.all() : []).length !== 0;
  // Every lookup in the list is a binary search by the keyword's position.
  // The type checker parses its files the way tsc does, so it never sets these bits. Setting them here means
  // "maybe".
  const { body, kind, isJs, isFlow } = hir;
  const plainExprs: Lasting<Expr[]> = hidesCasts ? [] : hir.exprs;
  const plainStmts: Lasting<SemaHirStmt[]> = hidesCasts ? [] : hir.stmts;
  const hasParseErrors = hir.hasErrors || hir.hasParseDiagnostics;
  const mayBindAParameterTwice = hir.mayBindAParameterTwice;
  const rareSyntax = types !== null ? (hir.rareSyntax | ONLY_IN_OXC_DIALECT) >>> 0 : hir.rareSyntax;
  const hir2 = pinned(Hir.new_2(hir));
  const bound2 = pinned(Bound.new(bound));
  const texts = atoms.ownTexts();
  return new File(
    hir2.moved(),
    plainExprs,
    plainStmts,
    bound2.moved(),
    atoms,
    texts,
    Lazy.default(),
    types,
    Sink.default(),
    /* modules */ null,
    /* formatter */ null,
    /* handedBack */ null,
    /* packageModule */ null,
    /* inferredFrom */ null,
    /* inferredGlobals */ undefined,
    /* isLaterScript */ false,
    /* parsed */ null,
    language2,
    language,
    body,
    path,
    kind,
    isJs,
    isFlow,
    hidesCasts,
    hasParseErrors,
    mayBindAParameterTwice,
    rareSyntax,
  );
}

/**
 * `path` is the path to report. `types` is the type checker, if the file is part of a checked program. `language`
 * is the file's configured options. `File.language` can [differ](LanguageOptions::without_module_syntax).
 */
export function new_InArenaInArena(
  path: Bytes,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Intern,
  language: Pinned<LanguageOptions>,
  types: Pinned<Checker> | null,
): File {
  const makesAModule = TOP_LEVEL_AWAIT | IMPORT_META;
  const commonjs = language.withoutModuleSyntax;
  const language2 = commonjs !== null && !hir.hasModuleSyntax && (hir.rareSyntax & makesAModule) === 0 ? commonjs : language;
  const hidesCasts = hir.isJs && (hir.jsdocComments !== null ? hir.jsdocComments.all() : []).length !== 0;
  // Every lookup in the list is a binary search by the keyword's position.
  // The type checker parses its files the way tsc does, so it never sets these bits. Setting them here means
  // "maybe".
  const { body, kind, isJs, isFlow } = hir;
  const plainExprs: Lasting<Expr[]> = hidesCasts ? [] : hir.exprs;
  const plainStmts: Lasting<SemaHirStmt[]> = hidesCasts ? [] : hir.stmts;
  const hasParseErrors = hir.hasErrors || hir.hasParseDiagnostics;
  const mayBindAParameterTwice = hir.mayBindAParameterTwice;
  const rareSyntax = types !== null ? (hir.rareSyntax | ONLY_IN_OXC_DIALECT) >>> 0 : hir.rareSyntax;
  const hir2 = pinned(Hir.new_2(hir));
  const bound2 = pinned(Bound.new_2(bound));
  const texts = atoms.ownTexts();
  return new File(
    hir2.moved(),
    plainExprs,
    plainStmts,
    bound2.moved(),
    atoms,
    texts,
    Lazy.default(),
    types,
    Sink.default(),
    /* modules */ null,
    /* formatter */ null,
    /* handedBack */ null,
    /* packageModule */ null,
    /* inferredFrom */ null,
    /* inferredGlobals */ undefined,
    /* isLaterScript */ false,
    /* parsed */ null,
    language2,
    language,
    body,
    path,
    kind,
    isJs,
    isFlow,
    hidesCasts,
    hasParseErrors,
    mayBindAParameterTwice,
    rareSyntax,
  );
}

/**
 * Turns a `File` that was built from an empty `hir` into a file in another [language](crate::languages). `text` is
 * the file's text, which isn't JavaScript, and `parsed` is what the language parsed it into.
 */
export function inLanguage(self: File, text: Bytes, parsed: Parsed, lineBreaks: LineBreaks): File {
  "use inline";
  self.parsed = [parsed, lineBreaks];
  return withText(self, text);
}

export function parsed(self: File): Parsed | null {
  "use inline";
  const parsed2 = self.parsed;
  if (parsed2 === null) return null;
  return parsed2[0];
}

export function lineBreaks(self: File): LineBreaks {
  "use inline";
  const parsed = self.parsed;
  return parsed !== null ? parsed[1] : LineBreaks.EcmaScript;
}

/**
 * True for a script in a `.vue`, `.svelte` or `.astro` file that has another script before it. oxlint lints each
 * script as a separate program.
 */
export function isLaterScript(self: File): boolean {
  return self.isLaterScript;
}

export function setLaterScript(self: File, isLater: boolean): void {
  self.isLaterScript = isLater;
}

/** For a `hir` that doesn't store its text. */
export function withText(self: File, text: Bytes): File {
  "use inline";
  self.hir.text = text;
  return self;
}

/** The text of `span`. */
export function slice(self: File, span: LintSpanSpan): Bytes {
  "use inline";
  const [from, to]: [usize, usize] = span.range();
  return from <= to && to <= self.hir.text.length ? cut(self.hir.text, from, to) : NOTHING;
}

/** True if `hir::File.rareSyntax` has `bit`, a `hir::rare` flag. With several flags, true if any is set. */
export function hasRareSyntax(self: File, bit: u32): boolean {
  return (self.rareSyntax & bit) !== 0;
}

/** `.d.ts`, `.d.mts`, `.d.cts` */
export function isDeclarationFile(self: File): boolean {
  return self.kind === FileKind.Declaration;
}

/** ESLint's `context.settings`. */
export function settings(self: File): Json {
  return self.language.settings;
}

/** True if `languageOptions.sourceType` is `"module"`. */
export function isModule(self: File): boolean {
  return self.language.sourceType === SourceType.Module;
}

/**
 * True if ESLint's `Program.sourceType` is `"module"`. Both parsers just copy the configured value, regardless of
 * whether the file has an `import` or `export`.
 */
export function isModuleProgram(self: File): boolean {
  return self.language.scopeSourceType() === SourceType.Module;
}

/**
 * The offset of the first TypeScript-only syntax in a JavaScript file, which still parses: `a: T`, `a as T`,
 * `class A<T> {}`, `enum A {}`.
 */
export function firstTypescriptSyntaxInJavascript(self: File): u32 | null {
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const diagnostic of self.hir.diagnostics) {
    if (diagnostic.kind !== DiagnosticKind.Js) continue;
    const key = diagnostic.start;
    if (top === null || orderOf(key, top) < 0) {
      best = diagnostic.start;
      top = key;
    }
  }
  return best;
}

/** The top-level statements. */
export function body(self: File): List<StmtStmt> {
  return List.ids<StmtStmt, StmtId>(self, self.body);
}

export function span(self: File): LintSpanSpan {
  return LintSpanSpan.new(0, self.hir.text.length >>> 0);
}

/**
 * A per-file cache for other crates: one value per type, computed by `init` on first use and kept as long as the
 * file. `null` if both slots already have values of other types. jest and the React Compiler use the two slots, so
 * a third type needs a third slot.
 */
export function extension(self: File, init: () => Pinned<FileComments>): Pinned<FileComments> | null {
  let init2: (() => Pinned<FileComments>) | null = init;
  const all = self.lazy.extensions;
  let found: Pinned<FileComments> | null = null;
  for (let i = 0; i < 2; i++) {
    if (all[i] === null) {
      all[i] = null;
      const init = init2;
      init2 = null as (() => Pinned<FileComments>) | null;
      all[i] = init !== null ? new FileCommentsAsAny_3(init()) : new UnitAsAny_3(true);
    }
    const any_ = all[i]!;
    if (any_ instanceof FileCommentsAsAny_3) {
      found = any_.it;
      break;
    }
  }
  return found;
}

/**
 * A per-file cache for other crates: one value per type, computed by `init` on first use and kept as long as the
 * file. `null` if both slots already have values of other types. jest and the React Compiler use the two slots, so
 * a third type needs a third slot.
 */
export function extension_JestPerFileFn(self: File, init: () => Pinned<JestJestPerFile>): Pinned<JestJestPerFile> | null {
  let init2: (() => Pinned<JestJestPerFile>) | null = init;
  const all = self.lazy.extensions;
  let found: Pinned<JestJestPerFile> | null = null;
  for (let i = 0; i < 2; i++) {
    if (all[i] === null) {
      all[i] = null;
      const init = init2;
      init2 = null as (() => Pinned<JestJestPerFile>) | null;
      all[i] = init !== null ? new JestPerFileAsAny_3(init()) : new UnitAsAny_3(true);
    }
    const any_ = all[i]!;
    if (any_ instanceof JestPerFileAsAny_3) {
      found = any_.it;
      break;
    }
  }
  return found;
}

/**
 * A per-file cache for other crates: one value per type, computed by `init` on first use and kept as long as the
 * file. `null` if both slots already have values of other types. jest and the React Compiler use the two slots, so
 * a third type needs a third slot.
 */
export function extension_LintReactCompilerPerFileFn(self: File, init: () => ReactCompilerPerFile): ReactCompilerPerFile | null {
  let init2: (() => ReactCompilerPerFile) | null = init;
  const all = self.lazy.extensions;
  let found: ReactCompilerPerFile | null = null;
  for (let i = 0; i < 2; i++) {
    if (all[i] === null) {
      all[i] = null;
      const init = init2;
      init2 = null as (() => ReactCompilerPerFile) | null;
      all[i] = init !== null ? new LintReactCompilerPerFileAsAny_3(boxed(init())) : new UnitAsAny_3(true);
    }
    const any_ = all[i]!;
    if (any_ instanceof LintReactCompilerPerFileAsAny_3) {
      found = any_.it.value;
      break;
    }
  }
  return found;
}

/**
 * A per-file cache for other crates: one value per type, computed by `init` on first use and kept as long as the
 * file. `null` if both slots already have values of other types. jest and the React Compiler use the two slots, so
 * a third type needs a third slot.
 */
export function extension_VecU8Fn(self: File, init: () => Pinned<Buf>): Pinned<Buf> | null {
  let init2: (() => Pinned<Buf>) | null = init;
  const all = self.lazy.extensions;
  let found: Pinned<Buf> | null = null;
  for (let i = 0; i < 2; i++) {
    if (all[i] === null) {
      all[i] = null;
      const init = init2;
      init2 = null as (() => Pinned<Buf>) | null;
      all[i] = init !== null ? new VecU8AsAny_3(init()) : new UnitAsAny_3(true);
    }
    const any_ = all[i]!;
    if (any_ instanceof VecU8AsAny_3) {
      found = any_.it;
      break;
    }
  }
  return found;
}

/**
 * ESLint's `sourceCode.hasBOM`: the text starts with a byte order mark. It's part of `File.text`, where it's
 * three bytes long, but ESLint strips it from its text.
 */
export function hasBom(self: File): boolean {
  return startsWithText(self.hir.text, "\xef\xbb\xbf");
}

/**
 * The offset of every `\` in the text, in order, whether in a string, template, regular expression, name or
 * comment. The text is scanned once and the result is cached.
 */
export function backslashes(self: File): Lasting<u32[]> {
  if (self.lazy.backslashes === null) {
    const all = pinned(new Vec<u32>());
    let from: usize = 0;
    while (from <= self.hir.text.length) {
      const rest = cut(self.hir.text, from);
      const index = indexOfCharUsize(rest, ch("\\"));
      if (index === null) break;
      all.push((from + index) >>> 0);
      from += index + 1;
    }
    self.lazy.backslashes = all.all();
  }
  return self.lazy.backslashes;
}

/**
 * True if the text is known to have no `\u` from `pos` to `end`, so an identifier there ends where the HIR says.
 * Most files have none at all, and most of the rest have a few in strings.
 */
export function hasNoUnicodeEscapeIn(self: File, pos: u32, end: u32): boolean {
  "use inline";
  const [first, last]: [u32, u32] = self.lazy.unicodeEscapeRange;
  return end <= first || last < pos;
}

/**
 * The end of the identifier at `pos`. The HIR says `end`, but for some identifiers written with an escape that's
 * `pos` plus the name's length. That's always past the first escape, so checking `pos..end` for a `\u` is enough.
 */
export function endOfIdentifier(self: File, pos: u32, end: u32): u32 {
  "use inline";
  if (hasNoUnicodeEscapeIn(self, pos, end)) return end;
  return endOfIdentifierSlow(self, pos, end);
}

function endOfIdentifierSlow(self: File, pos: u32, end: u32): u32 {
  "use noinline";
  const text = self.hir.text;
  if (self.lazy.unicodeEscapes === null) {
    const all = backslashes(self);
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const at = item + 1;
      if (!(at < text.length && text[at] === ch("u"))) continue;
      vec.push(item);
    }
    let unicodeEscapeRange: [u32, u32];
    if (vec.length > 0 && vec.length > 0) {
      const first = vec.room[0];
      const last = vec.room[vec.length - 1];
      unicodeEscapeRange = [first, last];
    } else {
      unicodeEscapeRange = [0xffffffff, 0];
    }
    self.lazy.unicodeEscapeRange = unicodeEscapeRange;
    self.lazy.unicodeEscapes = vec.all();
  }
  const escapes = self.lazy.unicodeEscapes;
  const at = partitionPoint(escapes, 0, escapes.length, given => given < pos);
  if (at < escapes.length) {
    if (escapes[at] < end) return Math.max(end, (pos + (tokenLen(pos <= text.length ? cut(text, pos) : NOTHING) >>> 0)) >>> 0);
  }
  return end;
}

/**
 * The end of the token before the one that starts at `at`, skipping whitespace and comments. 0 if there is none.
 *
 * Unlike `skipTriviaBack`, it's never fooled by the contents of a comment or
 * string. If only whitespace is in between, it scans just that. If there's a comment, the comment has the answer
 * recorded. Otherwise it falls back to the file's token list.
 */
export function endOfTokenBefore(self: File, at: u32): u32 {
  const text = self.hir.text;
  let end: usize = Math.min(at, text.length);
  for (;;) {
    const to = end;
    if (to <= 0) return 0;
    if (to > 0 && (text[to - 1] === ch(" ") || text[to - 1] === 9 || text[to - 1] === 11 || text[to - 1] === 12)) {
      end--;
    } else if (to > 0 && (text[to - 1] === 10 || text[to - 1] === 13)) {
      end--;
      // The previous line can only end in a comment if it contains `//`.
      const lastIndex = lastIndexOfAny(cut(text, 0, end), letters("\n\r"));
      const line = lastIndex !== null ? lastIndex + 1 : 0;
      if (contains(cut(text, line, end), letters("//"))) {
        // Non-ASCII whitespace, or part of a name.
        break;
      }
    } else {
      if (to > 0 && text[to - 1] === ch("/") && endsWithText(cut(text, 0, end), "*/")) break;
      if (to > 0 && text[to - 1] >= 128) break;
      return end >>> 0;
    }
  }
  const comments = self.hir.comments;
  const countBefore = partitionPoint(comments, 0, comments.length, comment => comment.pos < at);
  if (countBefore >= 1) {
    const at2 = countBefore - 1;
    const comment = at2 < comments.length ? comments[at2] : null;
    if (comment !== null) {
      if (comment.nextTokenStart === at) return comment.prevTokenEnd;
    }
  }
  const before = tokensBefore(self, LintSpanSpan.empty(at)).next();
  return before !== null ? before.raw.end : 0;
}

/** True if the expression `id` is in parentheses, either its own or those after a JSDoc cast. */
export function isParenthesized(self: File, id: ExprId): boolean {
  if (self.hir.parens.length === 0) return false;
  if (self.lazy.parenthesized === null) {
    const bits = vecOf(filled(Math.trunc(self.hir.exprs.length / 64) + 1, 0n)).all();
    const all = self.hir.parens;
    for (const [id] of all) {
      const all2: Lasting<u32[]> = [id, unwrapJsdocCasts(self, id)];
      for (const id of all2) {
        const at = Math.trunc(id / 64);
        if (at < bits.length) bits[at] |= wrapU64(1n << u64(id % 64));
      }
    }
    self.lazy.parenthesized = bits;
  }
  const bits = self.lazy.parenthesized;
  const at = Math.trunc(id / 64);
  return at < bits.length && (bits[at] & wrapU64(1n << u64(id % 64))) !== 0n;
}

/**
 * The range of ESLint's `Program`: from the first token, after a `#!` line and comments, to
 * the end of the text.
 */
export function programSpan(self: File): LintSpanSpan {
  "use inline";
  return LintSpanSpan.new(skipTrivia(self.hir.text, 0), self.hir.text.length >>> 0);
}

/** The name for `atom`. */
export function name(self: File, atom: SemaAtom): AstNameName {
  return AstNameName.new(self, atom);
}

/**
 * The name `#x` for `atom`. In a checked program, the HIR mangles it so that one class's `#x` differs from
 * another's, and this undoes that.
 */
export function privateName(self: File, atom: SemaAtom): AstNameName {
  "use inline";
  if (manglesPrivateNames(self) && atomIsSome(atom)) return unmangledPrivateName(self, atom);
  return name(self, atom);
}

/** See `File.privateName`. */
export function manglesPrivateNames(self: File): boolean {
  return self.types !== null;
}

function unmangledPrivateName(self: File, atom: SemaAtom): AstNameName {
  "use noinline";
  const spelled = self.atoms.bytes(atom);
  const unmangled = writtenName(spelled);
  if (unmangled.length === spelled.length) return name(self, atom);
  return intern(self, unmangled);
}

/** Interns `text` as a name. */
export function intern(self: File, text: Bytes): AstNameName {
  return AstNameName.new(self, self.atoms.intern(text));
}

export function nameIfSome(self: File, atom: SemaAtom): AstNameName | null {
  "use inline";
  return atomIsSome(atom) ? AstNameName.new(self, atom) : null;
}

/** The identifier `atom` at offset `start`. */
export function ident(self: File, atom: SemaAtom, start: u32): Ident {
  return Ident.new(self, atom, start);
}

export function identIfSome(self: File, atom: SemaAtom, start: u32): Ident | null {
  "use inline";
  return atomIsSome(atom) ? Ident.new(self, atom, start) : null;
}

/**
 * True if `pos` is inside a JSDoc comment in a JavaScript file. A node there was synthesized from a tag for the
 * type checker and isn't real syntax.
 */
export function isInJsdoc(self: File, pos: u32): boolean {
  "use inline";
  const comments = self.hir.jsdocComments;
  if (comments.length === 0) return false;
  const after = partitionPoint(comments, 0, comments.length, c => c[0] <= pos);
  return after > 0 && pos < comments[after - 1][1];
}

/**
 * For `/** @type {T} * / (e)` or `/** @satisfies {T} * / (e)`: returns the `e` if `id` is the `e as T` that the HIR
 * puts inside these parentheses. The source has no such node, and only `Expr.withJsdocCast` returns a handle
 * for it. The cast's span is exactly that of `e`, including `e`'s own parentheses.
 */
export function jsdocCastOperand(self: File, id: ExprId): ExprId | null {
  "use inline";
  if (self.hidesCasts) return operandIfJsdocCast(self, id);
  return null;
}

function operandIfJsdocCast(self: File, id: ExprId): ExprId | null {
  if (id >= self.hir.exprs.length) return null;
  const cast = self.hir.exprs[id];
  const kind = cast.kind;
  if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies || kind.kind === ExprKindTag.AsConst)) return null;
  const expr =
    kind.kind === ExprKindTag.As
      ? kind.expr
      : kind.kind === ExprKindTag.Satisfies
        ? kind.expr
        : kind.kind === ExprKindTag.AsConst
          ? kind.value
          : unreachable();
  const parens = self.hir.parens;
  const after = partitionPoint(parens, 0, parens.length, p => p[0] <= expr);
  let operandRange: [u32, u32];
  done: {
    if (after >= 1) {
      const of = parens[after - 1][0];
      const start = parens[after - 1][1];
      const end = parens[after - 1][2];
      if (of === expr) {
        operandRange = [start, end];
        break done;
      }
    }
    if (expr >= self.hir.exprs.length) return null;
    const it = self.hir.exprs[expr];
    const x: [u32, u32] | null = [it.pos, it.end];
    if (x === null) return null;
    operandRange = x;
  }
  return operandRange[0] === cast.pos && operandRange[1] === cast.end ? expr : null;
}

/** The cast synthesized from a JSDoc comment around the expression `id`, if any. */
export function enclosingJsdocCast(self: File, id: ExprId): ExprId | null {
  "use inline";
  if (!self.hidesCasts) return null;
  const parentOfExpr = self.bound.parentOfExpr(id);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    if (jsdocCastOperand(self, parent) === id) return parent;
  }
  return null;
}

/** `id`, or the outermost JSDoc-synthesized cast around it. */
export function withJsdocCasts(self: File, id: ExprId): ExprId {
  for (;;) {
    const cast = enclosingJsdocCast(self, id);
    if (cast === null) break;
    id = cast;
  }
  return id;
}

/**
 * True if `/** @type {T} * / (e)` has the type `T`, as it does for tsgolint. typescript-eslint gets the type of `e`
 * instead, because its tree has no parentheses and TypeScript 6 attaches the cast to the parentheses.
 */
export function typesFollowJsdocCasts(self: File): boolean {
  return self.hidesCasts && (self.language.isOxlint || self.language.hasNoForeignConfig);
}

/** `id`, or its operand if it's a cast synthesized from a JSDoc comment. */
export function unwrapJsdocCasts(self: File, id: ExprId): ExprId {
  "use inline";
  if (self.hidesCasts) return withoutJsdocCasts(self, id);
  return id;
}

function withoutJsdocCasts(self: File, id: ExprId): ExprId {
  "use noinline";
  for (;;) {
    const operand = operandIfJsdocCast(self, id);
    if (operand === null) break;
    id = operand;
  }
  return id;
}

/**
 * `flags` without the modifiers that come from JSDoc tags such as `@private`. Of those flags, it keeps only the
 * ones in `sourceModifiers`, the modifiers in the source.
 */
export function sourceFlags(self: File, flags: Flags, sourceModifiers: List<AstDeclModifier>): Flags {
  if (!hasSyntheticNodes(self)) return flags;
  const fromTags = FLAGS_PUBLIC | FLAGS_PROTECTED | FLAGS_PRIVATE | FLAGS_READONLY | FLAGS_OVERRIDE;
  let sum: u32 = 0;
  for (const sourceModifier of sourceModifiers.each(AstDeclModifier)) sum = (sum | sourceModifier.flag()) >>> 0;
  return ((flags & ~fromTags) | (sum & fromTags)) >>> 0;
}

/** True if `pos` is in a dotted JSX tag name like `<a.b.c>`. */
export function isInJsxTagWithDots(self: File, pos: u32): boolean {
  if (self.lazy.jsxTagsWithDots === null) {
    const all = self.hir.jsx;
    const tags = pinned(new Vec<[u32, u32]>());
    for (const part of all) {
      const all2: Lasting<u32[]> = [part.tag, part.closeTag];
      for (const item of all2) {
        const parentOfExpr = self.bound.parentOfExpr(item);
        if (parentOfExpr.kind !== ParentKind.Expr) continue;
        const parent = parentOfExpr.value;
        const expr = parent < self.hir.exprs.length ? self.hir.exprs[parent] : null;
        if (expr === null || expr.kind.kind !== ExprKindTag.Jsx) continue;
        if (item >= self.hir.exprs.length) continue;
        const it = self.hir.exprs[item];
        if (it.kind.kind !== ExprKindTag.Dot) continue;
        tags.push([it.pos, it.end]);
      }
    }
    sortPart(tags.room, 0, tags.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    self.lazy.jsxTagsWithDots = tags.all();
  }
  const tags = self.lazy.jsxTagsWithDots;
  const after = partitionPoint(tags, 0, tags.length, it => it[0] <= pos);
  let x: [u32, u32] | null;
  if (after >= 1) {
    const at = after - 1;
    x = at < tags.length ? tags[at] : null;
  } else {
    x = null;
  }
  return x !== null && pos < x[1];
}

/** True if the file has nodes synthesized from JSDoc comments. */
export function hasSyntheticNodes(self: File): boolean {
  return self.hir.jsdocComments.length !== 0;
}
