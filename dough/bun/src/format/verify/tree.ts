"use on demand";
"use among threads";
import { Buf, concat, oneByte, orderOfBytes, stripPrefixBytes, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, mappedList, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { bitOf, bitsOf, ch, letters, subarray } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { mergeSortSliceBy, sortSlice_U32, sortSlice_U8, sortSlice_VecU8 } from "../../collections/index-sort.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { formatTrimmedNumber } from "../js/utils/number.ts";
import type { FormatOptions } from "../options.ts";
import { Difference, ThrownVerifyDifference, isInAnotherLanguage, isTable } from "../verify.ts";
import { compare as verifyCommentsCompare } from "./comments.ts";
import { Expr as AstExprExpr } from "../../lint/ast/expr.ts";
import type { File } from "../../lint/runner.ts";
import { skipTrivia } from "../../lint/tokens/index.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { FIRST_ATOM_NOT_IN_FILE, type Intern, type SemaAtom, atomIsNone, atomIsSome, constructor } from "../../sema/atom.ts";
import {
  type Alias,
  BinOp,
  type Call,
  type CallId,
  type Case,
  type Class,
  type ClassId,
  type Comment,
  type Diagnostic,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  type Enum,
  type EnumMember,
  type Export,
  type ExportSpec,
  type Expr as SemaHirExpr,
  type ExprId,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_LITERAL_NAME,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type IdList,
  type Import,
  type ImportEquals,
  ImportEqualsTargetKind,
  type ImportSpec,
  type Interface,
  type Jsx,
  type JsxId,
  type Mapped,
  type Member,
  type MemberId,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  type Module,
  ModuleNameKind,
  type Name,
  type NameId,
  NameKind,
  type Param,
  type ParamId,
  type Pat,
  type PatElem,
  type PatElemId,
  type PatId,
  type PatKind,
  PatKindTag,
  type PatProp,
  type PatPropId,
  type Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  type SpecifierUse,
  type Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TupleElem,
  type TypeNode,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  type TypeParam,
  type TypeParamId,
  type VarDecl,
  type VarDeclId,
  branchesAtOf,
  caseIdFrom,
  enumMemberIdFrom,
  equalsModifierKind,
  exportSpecIdFrom,
  exprIdSome,
  getValueOfModifierKind,
  getValueOfModuleName,
  importSpecIdFrom,
  listAtOf,
  memberIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtModifiersIn,
  templateIn,
  tupleElemIdFrom,
  typeParamIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";

/** A program: the lists of its `FileIn`, whatever their storage, and its names. */
export class Program implements Value {
  constructor(
    public ids: Lasting<u32[]>,
    readonly numbers: Lasting<number[]>,
    readonly exprs: Lasting<SemaHirExpr[]>,
    readonly stmts: Lasting<Stmt[]>,
    readonly types: Lasting<TypeNode[]>,
    readonly pats: Lasting<Pat[]>,
    readonly patProps: Lasting<PatProp[]>,
    readonly patElems: Lasting<PatElem[]>,
    readonly fns: Lasting<Func[]>,
    readonly params: Lasting<Param[]>,
    readonly typeParams: Lasting<TypeParam[]>,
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
    readonly taggedTemplates: Lasting<[CallId, ExprId][]>,
    readonly cases: Lasting<Case[]>,
    readonly jsx: Lasting<Jsx[]>,
    readonly imports: Lasting<Import[]>,
    readonly importSpecs: Lasting<ImportSpec[]>,
    readonly importEquals: Lasting<ImportEquals[]>,
    readonly exports: Lasting<Export[]>,
    readonly exportSpecs: Lasting<ExportSpec[]>,
    readonly tupleElems: Lasting<TupleElem[]>,
    readonly mapped: Lasting<Mapped[]>,
    readonly modifiers: Lasting<Modifier[]>,
    readonly names: Lasting<Name[]>,
    readonly parens: Lasting<[ExprId, u32, u32][]>,
    readonly nonNullEnds: Lasting<[ExprId, u32][]>,
    readonly jsxExpressions: Lasting<[ExprId, u32, u32][]>,
    readonly modifiersOfParams: Lasting<Span<ModifierId>[]>,
    readonly modifiersOfStmts: Lasting<[StmtId, Span<ModifierId>][]>,
    readonly modifiersOfProps: Lasting<[PropId, Span<ModifierId>][]>,
    readonly withBodies: Lasting<[u32, u32][]>,
    readonly importAttributes: Lasting<[u32, ExprId][]>,
    readonly deferredImportCalls: Lasting<[ExprId, u32][]>,
    readonly importCallTypeArgs: Lasting<[ExprId, IdList<TypeNodeId>][]>,
    readonly comments: Lasting<Comment[]>,
    readonly diagnostics: Lasting<Diagnostic[]>,
    readonly specifierUses: Lasting<SpecifierUse[]>,
    readonly text: Bytes,
    readonly body: IdList<StmtId>,
    readonly atoms: Intern,
    readonly hasSyntaxErrors: boolean,
  ) {}

  /**
   * `text` is the source that `hir` was parsed from. `atoms` is the interner that `hir`'s atoms
   * belong to.
   */
  static new(hir: FileInGrowable, text: Bytes, atoms: Intern): Program {
    "use inline";
    return new Program(
      hir.ids.all(),
      hir.numbers.all(),
      hir.exprs.all(),
      hir.stmts.all(),
      hir.types.all(),
      hir.pats.all(),
      hir.patProps.all(),
      hir.patElems.all(),
      hir.fns.all(),
      hir.params.all(),
      hir.typeParams.all(),
      hir.classes.all(),
      hir.interfaces.all(),
      hir.aliases.all(),
      hir.enums.all(),
      hir.enumMembers.all(),
      hir.modules.all(),
      hir.members.all(),
      hir.props.all(),
      hir.varDecls.all(),
      hir.calls.all(),
      hir.taggedTemplates.all(),
      hir.cases.all(),
      hir.jsx.all(),
      hir.imports.all(),
      hir.importSpecs.all(),
      hir.importEquals.all(),
      hir.exports.all(),
      hir.exportSpecs.all(),
      hir.tupleElems.all(),
      hir.mapped.all(),
      hir.modifiers.all(),
      hir.names.all(),
      hir.parens.all(),
      hir.nonNullEnds.all(),
      hir.jsxExpressions.all(),
      hir.modifiersOfParams.all(),
      hir.modifiersOfStmts.all(),
      hir.modifiersOfProps.all(),
      hir.withBodies.all(),
      hir.importAttributes.all(),
      hir.deferredImportCalls.all(),
      hir.importCallTypeArgs.all(),
      hir.comments.all(),
      hir.diagnostics.all(),
      hir.specifierUses.all(),
      text,
      hir.body,
      atoms,
      /* hasSyntaxErrors */ hir.hasErrors || hir.hasParseDiagnostics,
    );
  }

  /**
   * `text` is the source that `hir` was parsed from. `atoms` is the interner that `hir`'s atoms
   * belong to.
   */
  static new_2(hir: Pinned<FileInInArena>, text: Bytes, atoms: Intern): Program {
    const list = hir.enums;
    const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
    const enumMembers = hir.enumMembers;
    const enumMembers2: Lasting<EnumMember[]> = enumMembers !== null ? enumMembers.all() : [];
    const modules = hir.modules;
    const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
    const taggedTemplates = hir.taggedTemplates;
    const all: Lasting<[u32, u32][]> = taggedTemplates !== null ? taggedTemplates.all() : [];
    const jsx = hir.jsx;
    const jsxs: Lasting<Jsx[]> = jsx !== null ? jsx.all() : [];
    const importEquals = hir.importEquals;
    const importEqualss: Lasting<ImportEquals[]> = importEquals !== null ? importEquals.all() : [];
    const tupleElems = hir.tupleElems;
    const tupleElems2: Lasting<TupleElem[]> = tupleElems !== null ? tupleElems.all() : [];
    const mapped = hir.mapped;
    const mappeds: Lasting<Mapped[]> = mapped !== null ? mapped.all() : [];
    const nonNullEnds = hir.nonNullEnds;
    const all2: Lasting<[u32, u32][]> = nonNullEnds !== null ? nonNullEnds.all() : [];
    const modifiersOfProps = hir.modifiersOfProps;
    const spans: Lasting<[u32, Span<ModifierId>][]> = modifiersOfProps !== null ? modifiersOfProps.all() : [];
    const withBodies = hir.withBodies;
    const all3: Lasting<[u32, u32][]> = withBodies !== null ? withBodies.all() : [];
    const importAttributes = hir.importAttributes;
    const all4: Lasting<[u32, u32][]> = importAttributes !== null ? importAttributes.all() : [];
    const deferredImportCalls = hir.deferredImportCalls;
    const all5: Lasting<[u32, u32][]> = deferredImportCalls !== null ? deferredImportCalls.all() : [];
    const importCallTypeArgs = hir.importCallTypeArgs;
    return new Program(
      hir.ids,
      hir.numbers,
      hir.exprs,
      hir.stmts,
      hir.types,
      hir.pats,
      hir.patProps,
      hir.patElems,
      hir.fns,
      hir.params,
      hir.typeParams,
      hir.classes,
      hir.interfaces,
      hir.aliases,
      enums,
      enumMembers2,
      modules2,
      hir.members,
      hir.props,
      hir.varDecls,
      hir.calls,
      /* taggedTemplates */ all,
      hir.cases,
      jsxs,
      hir.imports,
      hir.importSpecs,
      importEqualss,
      hir.exports,
      hir.exportSpecs,
      tupleElems2,
      mappeds,
      hir.modifiers,
      hir.names,
      hir.parens,
      /* nonNullEnds */ all2,
      hir.jsxExpressions,
      hir.modifiersOfParams,
      hir.modifiersOfStmts,
      /* modifiersOfProps */ spans,
      /* withBodies */ all3,
      /* importAttributes */ all4,
      all5,
      importCallTypeArgs !== null ? importCallTypeArgs.all() : [],
      hir.comments,
      cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics),
      hir.specifierUses,
      text,
      hir.body,
      atoms,
      /* hasSyntaxErrors */ hir.hasErrors || hir.hasParseDiagnostics,
    );
  }

  idsOf<T>(this: Pinned<Program>, list: IdList<T>): Lasting<u32[]> {
    "use inline";
    const [from, to]: [usize, usize] = list.range();
    return from <= to && to <= this.ids.length ? subarray(this.ids, from, to) : [];
  }

  slice(this: Pinned<Program>, start: u32, end: u32): Bytes {
    "use inline";
    const to = Math.max(end, start);
    return start <= to && to <= this.text.length ? cut(this.text, start, to) : NOTHING;
  }

  from(this: Pinned<Program>, start: u32): Bytes {
    "use inline";
    return start <= this.text.length ? cut(this.text, start) : NOTHING;
  }

  isParenthesized(this: Pinned<Program>, e: ExprId): boolean {
    "use inline";
    return !(
      searchBy(this.parens, x => {
        return orderOf(x[0], e);
      }) instanceof ThrownUsize
    );
  }

  /** True if `e` is the whole content of a JSX `{e}`. */
  isInBraces(this: Pinned<Program>, e: ExprId): boolean {
    "use inline";
    return !(
      searchBy(this.jsxExpressions, x => {
        return orderOf(x[0], e);
      }) instanceof ThrownUsize
    );
  }

  /** The end of `e`, including its surrounding parentheses. */
  outerEnd(this: Pinned<Program>, e: ExprId): u32 {
    const after = partitionPoint(this.parens, 0, this.parens.length, it => it[0] <= e);
    if (after >= 1) {
      const at = after - 1;
      const exprId = at < this.parens.length ? this.parens[at] : null;
      if (exprId !== null) {
        if (exprId[0] === e) return exprId[2];
      }
    }
    return e < this.exprs.length ? this.exprs[e].end : 0;
  }

  endOfLast(this: Pinned<Program>, types: IdList<TypeNodeId>): u32 | null {
    const all = this.idsOf(types);
    if (all.length === 0) return null;
    const at = all[all.length - 1];
    if (at >= this.types.length) return null;
    return this.types[at].end;
  }

  /** The end of `extends A<B>`. */
  endOfExtends(this: Pinned<Program>, class_: Pinned<Class>): u32 | null {
    const end = this.endOfLast(class_.extendsArgs);
    if (end !== null) return (skipTrivia(this.text, end) + 1) >>> 0;
    const exprId = exprIdSome(class_.extends_);
    return exprId !== null ? this.outerEnd(exprId) : null;
  }

  paramModifiers(this: Pinned<Program>, param: ParamId): Span<ModifierId> {
    return param < this.modifiersOfParams.length ? this.modifiersOfParams[param] : EMPTY_SPAN;
  }

  propModifiers(this: Pinned<Program>, prop: PropId): Span<ModifierId> {
    if (this.modifiersOfProps.length === 0) return EMPTY_SPAN;
    const found = searchBy(this.modifiersOfProps, x => {
      return orderOf(x[0], prop);
    });
    const result = found instanceof ThrownUsize ? null : found;
    const propId = result !== null ? (result < this.modifiersOfProps.length ? this.modifiersOfProps[result] : null) : null;
    return propId !== null ? propId[1] : EMPTY_SPAN;
  }

  isEmptyStatement(this: Pinned<Program>, id: u32): boolean {
    "use inline";
    const stmt = id < this.stmts.length ? this.stmts[id] : null;
    if (stmt !== null && stmt.kind.kind === StmtKindTag.Empty) return true;
    return false;
  }

  /** True if the statement is a string literal without parentheses. */
  isDirective(this: Pinned<Program>, id: u32): boolean {
    const stmt = id < this.stmts.length ? this.stmts[id] : null;
    if (stmt !== null && (stmt.kind.kind === StmtKindTag.Expr || stmt.kind.kind === StmtKindTag.Directive)) {
      const e =
        stmt.kind.kind === StmtKindTag.Expr ? stmt.kind.value : stmt.kind.kind === StmtKindTag.Directive ? stmt.kind.expr : unreachable();
      const expr = e < this.exprs.length ? this.exprs[e] : null;
      if (expr !== null && expr.kind.kind === ExprKindTag.String) {
        const pos = expr.pos;
        if (!(pos < this.text.length && this.text[pos] === ch("`")) && !this.isParenthesized(e)) {
          return true;
        }
      }
    }
    return false;
  }

  isImport(this: Pinned<Program>, id: u32): boolean {
    "use inline";
    const stmt = id < this.stmts.length ? this.stmts[id] : null;
    if (stmt !== null && stmt.kind.kind === StmtKindTag.Import) return true;
    return false;
  }

  /** `e`'s operator, if it's `&&`, `||` or `??`. */
  logicalOperator(this: Pinned<Program>, e: ExprId): BinOp | null {
    "use inline";
    if (e >= this.exprs.length) return null;
    const kind = this.exprs[e].kind;
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) {
      return kind.op;
    }
    return null;
  }

  /**
   * Appends the operands of `e`, a chain of `op`, to `out` in order. For `(a && b) && (c && d)` they're
   * `a`, `b`, `c` and `d`.
   */
  chainOperands(this: Pinned<Program>, e: ExprId, op: BinOp, out: Pinned<Vec<ExprId>>): void {
    const rest = pinned(vecOf<u32>([e]));
    // The expressions still to split, in reverse order.
    while (rest.length > 0) {
      const next = rest.pop();
      const exprKind = next < this.exprs.length ? this.exprs[next].kind : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === op) {
        const left = exprKind.left;
        rest.pushAll(exprKind.right, left);
      } else {
        out.push(next);
      }
    }
  }

  /** `ty`, or its only member if it's a union or intersection of one type. */
  withoutLoneOperator(this: Pinned<Program>, ty: TypeNodeId): TypeNodeId {
    for (;;) {
      const typeNode = ty < this.types.length ? this.types[ty] : null;
      if (!(typeNode !== null && (typeNode.kind.kind === TypeNodeKindTag.Union || typeNode.kind.kind === TypeNodeKindTag.Intersection)))
        break;
      const types = typeNode.kind.value;
      const idsOf = this.idsOf(types);
      if (idsOf.length !== 1) break;
      const only = idsOf[0];
      ty = only;
    }
    return ty;
  }
}

/** Allocations for comparing two programs, reused for the next pair. */
export class Scratch implements Value {
  constructor(
    /** Indexed by an atom of the program before: the atom of the program after with the same text. */
    readonly atoms: Inline<Pinned<Vec<u32>>>,
    readonly operands: [Pinned<Vec<ExprId>>, Pinned<Vec<ExprId>>],
    readonly imports: [Pinned<Vec<u32>>, Pinned<Vec<u32>>],
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(new Vec<u32>(), [new Vec<u32>(), new Vec<u32>()], [new Vec<u32>(), new Vec<u32>()]);
  }
}

/** No matching atom has been found yet. */
const UNKNOWN: u32 = 0xffffffff - 1;

class Walk implements Value {
  constructor(
    /** An expression, statement, type or pattern only counts as equal to the one with the same id. */
    public byId: boolean,
    readonly a: Pinned<Program>,
    readonly b: Pinned<Program>,
    /** The program before, used to look at a node's surroundings. */
    readonly before: File,
    readonly scratch: Pinned<Scratch>,
    readonly stack: StackCheck,
    /** The formatter sorts imports. */
    readonly importsCanMove: boolean,
    /** The formatter sorts Tailwind CSS classes. */
    readonly classesCanMove: boolean,
    public difference: [string, u32, u32] | null,
  ) {}

  /**
   * Compares each expression, statement, type and pattern with the one that has the same id. Only used
   * with `by_id`.
   */
  allNodes(this: Pinned<Walk>): true | null {
    const { a, b } = this;
    const x = this.check(
      a.exprs.length === b.exprs.length &&
        a.stmts.length === b.stmts.length &&
        a.types.length === b.types.length &&
        a.pats.length === b.pats.length &&
        isSameList(a.ids, b.ids, (x, y) => x === y),
      "",
    );
    if (x === null) return null;
    const all = a.exprs;
    const exprs = b.exprs;
    const count = Math.min(all.length, exprs.length);
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const expr = exprs[i];
      if (this.exprKind([i, item], [i, expr]) === null) return null;
    }
    const stmts = a.stmts;
    const stmts2 = b.stmts;
    const count2 = Math.min(stmts.length, stmts2.length);
    for (let i = 0; i < count2; i++) {
      const stmt = stmts[i];
      const stmt2 = stmts2[i];
      if (this.modifiers(stmtModifiersIn(a.modifiersOfStmts, i), stmtModifiersIn(b.modifiersOfStmts, i)) === null) return null;
      if (this.stmtKind(stmt.kind, stmt2.kind) === null) return null;
    }
    const types = a.types;
    const types2 = b.types;
    const count3 = Math.min(types.length, types2.length);
    for (let i = 0; i < count3; i++) {
      const typesType = types[i];
      const type2 = types2[i];
      if (this.typeKind([i, typesType.kind], [i, type2.kind]) === null) return null;
    }
    const pats = a.pats;
    const pats2 = b.pats;
    const count4 = Math.min(pats.length, pats2.length);
    let found: boolean = true;
    for (let i = 0; i < count4; i++) {
      const pat = pats[i];
      const pat2 = pats2[i];
      if (this.patKind(pat.kind, pat2.kind) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  differ(this: Pinned<Walk>, what: string, before: u32, after: u32): true | null {
    "use cold";
    this.difference = [what, before, after];
    return null;
  }

  static isSameId(a: u32, b: u32): true | null {
    "use inline";
    if (a === b) return true;
    return null;
  }

  /** Checks that both lists cover the same range of `Program::ids`. */
  static isSameList<T>(a: IdList<T>, b: IdList<T>): true | null {
    "use inline";
    if (a.len === b.len && (a.start === b.start || a.len === 0)) return true;
    return null;
  }

  /** Reports a difference whose position isn't known here. A caller that knows it fills it in. */
  differSomewhere(this: Pinned<Walk>, what: string): true | null {
    "use cold";
    return this.differ(what, 0xffffffff, 0xffffffff);
  }

  /** Returns `result`. If it's a difference that has no position yet, it gets this one. */
  at(this: Pinned<Walk>, result: true | null, before: u32, after: u32): true | null {
    "use inline";
    if (result === null) this.setPosition(before, after);
    return result;
  }

  setPosition(this: Pinned<Walk>, before: u32, after: u32): void {
    "use cold";
    if (this.difference !== null) {
      if (this.difference[1] === 0xffffffff) this.difference = [this.difference[0], before, this.difference[2]];
      if (this.difference[2] === 0xffffffff) {
        this.difference = [this.difference[0], this.difference[1], after];
      }
    }
  }

  check(this: Pinned<Walk>, isSame: boolean, what: string): true | null {
    "use inline";
    if (isSame) return true;
    return this.differSomewhere(what);
  }

  /** Each interner has one atom per text, so the texts of a pair of atoms are compared only once. */
  isSameAtom(this: Pinned<Walk>, a: SemaAtom, b: SemaAtom): boolean {
    "use inline";
    if (a < this.scratch.atoms.length) {
      const known = this.scratch.atoms.room[a];
      if (known === b) return true;
    }
    return this.isSameAtomByText(a, b);
  }

  isSameAtomByText(this: Pinned<Walk>, a: SemaAtom, b: SemaAtom): boolean {
    "use cold";
    if (atomIsNone(a) || atomIsNone(b)) return a === b;
    const text = this.a.atoms.bytes(a);
    const text2 = this.b.atoms.bytes(b);
    const same = isSame(text, text2);
    // Allowed: classes are sorted, and duplicates are removed.
    if (!same && this.classesCanMove) return hasSameWords(text, text2);
    const known = this.scratch.atoms;
    // A file's own names are numbered consecutively. Any other atom has a number far from theirs, so it
    // isn't cached and its text is compared every time.
    if (same && a < FIRST_ATOM_NOT_IN_FILE) {
      if (known.length <= a) known.resize(a + 1, UNKNOWN);
      known.room[a] = b;
    }
    return same;
  }

  /** True if `b` could be `a` with its classes sorted. The two have already compared equal as atoms. */
  isSorted(this: Pinned<Walk>, a: SemaAtom, b: SemaAtom): boolean {
    "use inline";
    if (!this.classesCanMove) return false;
    const text = this.a.atoms.bytes(a);
    return text.some(x => isAsciiBlank(x)) || holdsFor(this.b.atoms.bytes(b), text => text.some(x => isAsciiBlank(x)));
  }

  atom(this: Pinned<Walk>, a: SemaAtom, b: SemaAtom, what: string): true | null {
    "use inline";
    if (this.isSameAtom(a, b)) return true;
    return this.differSomewhere(what);
  }

  entityName(this: Pinned<Walk>, a: Span<NameId>, b: Span<NameId>): true | null {
    const [from, to]: [usize, usize] = a.range();
    const [from2, to2]: [usize, usize] = b.range();
    const xs: Lasting<Name[]> = from <= to && to <= this.a.names.length ? subarray(this.a.names, from, to) : [];
    const ys: Lasting<Name[]> = from2 <= to2 && to2 <= this.b.names.length ? subarray(this.b.names, from2, to2) : [];
    if (this.check(xs.length === ys.length, "the number of names") === null) return null;
    const count = Math.min(xs.length, ys.length);
    for (let i = 0; i < count; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!this.isSameAtom(x.text, y.text)) return this.differ("a name", x.pos(), y.pos());
    }
    return true;
  }

  /**
   * Allowed: a name gains or loses its quotes, and a number is written differently. The name's text stays
   * the same.
   */
  nameKind(this: Pinned<Walk>, a: NameKind, b: NameKind): true | null {
    return this.check(
      a === b ||
        ((a === NameKind.Identifier || a === NameKind.StringLiteral || a === NameKind.NumericLiteral) &&
          (b === NameKind.Identifier || b === NameKind.StringLiteral || b === NameKind.NumericLiteral)),
      "the kind of a name",
    );
  }

  /** `at` holds the positions of the two keys. */
  key(this: Pinned<Walk>, a: PropKey, b: PropKey, at: [u32, u32]): true | null {
    if (a.kind === PropKeyKind.None && b.kind === PropKeyKind.None) {
      // The tree has no name for a `bigint`.
      const text = this.a.from(at[0]);
      const y = this.b.from(at[1]);
      return this.check(
        (!(text.length > 0 && isAsciiDigit(text[0])) && !(y.length > 0 && isAsciiDigit(y[0]))) || eqIgnoreAsciiCase(word(text), word(y)),
        "a key",
      );
    }
    if (a.kind === PropKeyKind.Name && b.kind === PropKeyKind.Name) {
      const x = a.value;
      const y = b.value;
      if (this.atom(x, y, "a key") === null) return null;
      if (this.isSorted(x, y)) return true;
      return this.nameSpelling(at);
    }
    if (a.kind === PropKeyKind.Private && b.kind === PropKeyKind.Private) {
      return this.atom(a.value, b.value, "a key");
    }
    if (a.kind === PropKeyKind.Computed && b.kind === PropKeyKind.Computed) {
      return this.expr(a.value, b.value);
    }
    return this.differSomewhere("the kind of a key");
  }

  /**
   * Checks that two names with the same text at `at`, which can be strings or numbers, are also written
   * the same way, apart from what's allowed for a string or a number. Allowed: a string without escapes
   * gains or loses its quotes.
   */
  nameSpelling(this: Pinned<Walk>, at: [u32, u32]): true | null {
    const program = this.a;
    const at2 = at[0];
    if (at2 < program.text.length) {
      const it = program.text[at2];
      if (
        (isAsciiLetter(it) || it === 95 || it === 36) &&
        at[1] < this.b.text.length &&
        holdsFor(this.b.text[at[1]], it => isAsciiLetter(it) || it === 95 || it === 36)
      )
        return true;
    }
    return this.check(isLiteralNameSame([this.a, at[0]], [this.b, at[1]]), "how a key is written");
  }

  /**
   * Allowed: adjacent keywords are reordered, except `export`, `default`, `async` and `accessor`, which
   * stay in place, like decorators.
   */
  modifiers(this: Pinned<Walk>, a: Span<ModifierId>, b: Span<ModifierId>): true | null {
    if (a.isEmpty() && b.isEmpty()) return true;
    const [from, to]: [usize, usize] = a.range();
    let xs: Lasting<Modifier[]> = from <= to && to <= this.a.modifiers.length ? subarray(this.a.modifiers, from, to) : [];
    const [from2, to2]: [usize, usize] = b.range();
    let ys: Lasting<Modifier[]> = from2 <= to2 && to2 <= this.b.modifiers.length ? subarray(this.b.modifiers, from2, to2) : [];
    if (this.check(xs.length === ys.length, "the number of modifiers") === null) return null;
    for (;;) {
      const ref = new Ref<Lasting<Modifier[]>>(xs);
      const result = takeKeywords(ref);
      xs = ref.value;
      const ref2 = new Ref<Lasting<Modifier[]>>(ys);
      const keywords = takeKeywords(ref2);
      ys = ref2.value;
      if (this.check(result === keywords, "the modifiers") === null) return null;
      if (xs.length > 0 && ys.length > 0) {
        const x = xs[0];
        const rest = subarray(xs, 1);
        const y = ys[0];
        const rest2 = subarray(ys, 1);
        const kind = x.kind;
        const y2 = y.kind;
        if (kind.kind === ModifierKindTag.Decorator && y2.kind === ModifierKindTag.Decorator) {
          if (this.expr(kind.value, y2.value) === null) {
            return null;
          }
        } else {
          if (this.check(equalsModifierKind(kind, y2), "the modifiers") === null) return null;
        }
        xs = rest;
        ys = rest2;
      } else {
        if (xs.length === 0 && ys.length === 0) return true;
        return this.differSomewhere("the modifiers");
      }
    }
  }

  program(this: Pinned<Walk>): true | null {
    const { a, b } = this;
    if (this.diagnostics() === null) return null;
    if (this.body(a.body, b.body) === null) return null;
    if (this.check(a.withBodies.length === b.withBodies.length, "the number of `with` statements") === null) return null;
    if (this.moduleSpecifiers() === null) return null;
    if (this.importsCanMove) return this.movedImports();
    if (this.check(a.importAttributes.length === b.importAttributes.length, "the number of import attributes") === null) return null;
    const all = a.importAttributes;
    const importAttributes = b.importAttributes;
    const count = Math.min(all.length, importAttributes.length);
    for (let i = 0; i < count; i++) {
      if (this.importAttributes(all[i], importAttributes[i]) === null) return null;
    }
    return true;
  }

  /**
   * Syntax that the parser accepts with a diagnostic, like the comma in `f<A,>()`, isn't in the tree.
   * Allowed: there are fewer diagnostics.
   */
  diagnostics(this: Pinned<Walk>): true | null {
    if (this.b.diagnostics.length === 0) return true;
    // Allowed: a comma after the last element of a bracketed list. Flow accepts it where TypeScript
    // doesn't.
    const before = pinned(new Vec<u32>());
    before.reserve(this.a.diagnostics.length);
    for (const diagnostic of this.a.diagnostics) {
      before.push(diagnostic.code);
    }
    for (const diagnostic of this.b.diagnostics) {
      const all = before.all();
      const at = positionFrom(0, all.length, i => all[i] === diagnostic.code);
      if (at !== null) {
        before.swapRemoveNumber(at);
      } else {
        if (at === null) {
          if (diagnostic.code === TRAILING_COMMA_NOT_ALLOWED) {
            const comma = diagnostic.start;
            const at = skipTrivia(this.b.text, (comma + 1) >>> 0);
            if (
              at < this.b.text.length &&
              (this.b.text[at] === 41 || this.b.text[at] === 93 || this.b.text[at] === 125 || this.b.text[at] === 62)
            )
              continue;
          }
        }
        return this.differ("what the parser says", 0, diagnostic.start);
      }
    }
    return true;
  }

  /** The tree has the values of module specifiers. This compares how they're written. */
  moduleSpecifiers(this: Pinned<Walk>): true | null {
    if (this.importsCanMove) return true;
    const program = this.a;
    const positions = mappedList<SpecifierUse, u32>(program.specifierUses, item => item.pos);
    sortSlice_U32(positions.all());
    positions.dedup((x, y) => x === y);
    const all = positions.all();
    const program2 = this.b;
    // A specifier that the parser reads twice is listed twice, and out of order.
    const positions2 = mappedList<SpecifierUse, u32>(program2.specifierUses, item => item.pos);
    sortSlice_U32(positions2.all());
    positions2.dedup((x, y) => x === y);
    const all2 = positions2.all();
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const item2 = all2[i];
      const p = stringAtStart(this.a.from(item));
      const q = stringAtStart(this.b.from(item2));
      if (p !== null && q !== null && !isSameString(p, q)) return this.differ("how a string is written", item, item2);
    }
    return true;
  }

  /** `with { .. }`, `assert { .. }` */
  importAttributes(this: Pinned<Walk>, a: [u32, ExprId], b: [u32, ExprId]): true | null {
    if (!isSame(keyword(this.a.from(a[0])), keyword(this.b.from(b[0])))) return this.differ("the keyword of import attributes", a[0], b[0]);
    return this.expr(a[1], b[1]);
  }

  /** Allowed, if the formatter sorts imports: the imports and the names in them are reordered. */
  movedImports(this: Pinned<Walk>): true | null {
    const program = this.a;
    const ids = this.scratch.imports[0].all();
    const all = mappedList<u32, [Pinned<Buf>, [u32, u32] | null]>(ids, item => importAsText(program, item));
    mergeSortSliceBy<[Pinned<Buf>, [u32, ExprId] | null]>(all.all(), (buf, buf2) => orderOfBytes(buf[0].bytes(), buf2[0].bytes()));
    const program2 = this.b;
    const ids2 = this.scratch.imports[1].all();
    const all2 = mappedList<u32, [Pinned<Buf>, [u32, u32] | null]>(ids2, item => importAsText(program2, item));
    mergeSortSliceBy<[Pinned<Buf>, [u32, ExprId] | null]>(all2.all(), (buf, buf2) => orderOfBytes(buf[0].bytes(), buf2[0].bytes()));
    const bufs = all.all();
    const bufs2 = all2.all();
    const count = bufs.length;
    if (!(count === bufs2.length && allFrom(0, count, i => isSame(bufs[i][0].bytes(), bufs2[i][0].bytes()))))
      return this.differ("the imports", 0, 0);
    // The attributes of exports and of import types stay in place.
    const program3 = this.a;
    const imports: Lasting<[Pinned<Buf>, [u32, ExprId] | null][]> = all.all();
    const importAttributes = program3.importAttributes;
    const more = pinned(new Vec<[u32, u32] | null>());
    for (const importAttribute of importAttributes) {
      const it: [u32, ExprId] | null = importAttribute;
      if (
        !!imports.some(([, exprId]) => {
          return exprId === null || it === null ? exprId === null && it === null : exprId[0] === it[0] && exprId[1] === it[1];
        })
      ) {
        continue;
      }
      more.push(importAttribute);
    }
    const program4 = this.b;
    const imports2: Lasting<[Pinned<Buf>, [u32, ExprId] | null][]> = all2.all();
    const importAttributes2 = program4.importAttributes;
    const more2 = pinned(new Vec<[u32, u32] | null>());
    for (const item of importAttributes2) {
      const it: [u32, ExprId] | null = item;
      if (
        !!imports2.some(([, exprId]) => {
          return exprId === null || it === null ? exprId === null && it === null : exprId[0] === it[0] && exprId[1] === it[1];
        })
      ) {
        continue;
      }
      more2.push(item);
    }
    if (this.check(more.length === more2.length, "the number of import attributes") === null) return null;
    const allBufs = all.all();
    const bufs3 = all2.all();
    const count2 = Math.min(allBufs.length, bufs3.length);
    const moreAll = more.all();
    const all3 = more2.all();
    const count3 = Math.min(moreAll.length, all3.length);
    for (let i = 0; i < count2; i++) {
      const exprId = allBufs[i][1];
      const y = bufs3[i][1];
      if (exprId !== null && y !== null) {
        if (this.importAttributes(exprId, y) === null) {
          return null;
        }
      } else if (!(exprId === null && y === null)) {
        return this.differ("the attributes of an import", 0, 0);
      }
    }
    for (let i = 0; i < count3; i++) {
      const item = moreAll[i];
      const y = all3[i];
      if (item !== null && y !== null) {
        if (this.importAttributes(item, y) === null) {
          return null;
        }
      } else if (!(item === null && y === null)) {
        return this.differ("the attributes of an import", 0, 0);
      }
    }
    return true;
  }

  /** Compares the statements of a program or function, which start with its directives. */
  body(this: Pinned<Walk>, a: IdList<StmtId>, b: IdList<StmtId>): true | null {
    const program = this.a;
    const all = program.idsOf(a);
    let count = 0;
    for (const item of all) {
      if (!program.isDirective(item)) break;
      count++;
    }
    const program2 = this.b;
    const idsOf = program2.idsOf(b);
    let count2 = 0;
    for (const item of idsOf) {
      if (!program2.isDirective(item)) break;
      count2++;
    }
    if (this.check(count === count2, "the number of directives") === null) return null;
    return this.stmtList(a, b);
  }

  /** Allowed: empty statements in a list are dropped. */
  stmtList(this: Pinned<Walk>, a: IdList<StmtId>, b: IdList<StmtId>): true | null {
    "use inline";
    if (this.byId) return Walk.isSameList(a, b);
    return this.stmtListInDepth(a, b);
  }

  stmtListInDepth(this: Pinned<Walk>, a: IdList<StmtId>, b: IdList<StmtId>): true | null {
    const xs = this.a.idsOf(a);
    const ys = this.b.idsOf(b);
    let i: usize = 0;
    let j: usize = 0;
    for (;;) {
      for (;;) {
        if (i >= xs.length) break;
        const x = xs[i];
        if (!(this.a.isEmptyStatement(x) || (this.importsCanMove && this.a.isImport(x)))) break;
        if (this.a.isImport(x)) this.scratch.imports[0].push(x);
        i++;
      }
      for (;;) {
        if (j >= ys.length) break;
        const y = ys[j];
        if (!(this.b.isEmptyStatement(y) || (this.importsCanMove && this.b.isImport(y)))) break;
        if (this.b.isImport(y)) this.scratch.imports[1].push(y);
        j++;
      }
      if (i < xs.length && j < ys.length) {
        if (this.stmt(xs[i], ys[j]) === null) {
          return null;
        }
      } else {
        if (i >= xs.length && j >= ys.length) return true;
        const x = i < xs.length ? xs[i] : null;
        const y = j < ys.length ? ys[j] : null;
        const program = this.a;
        const stmt = x !== null ? (x < program.stmts.length ? program.stmts[x] : null) : null;
        const program2 = this.b;
        const stmt2 = y !== null ? (y < program2.stmts.length ? program2.stmts[y] : null) : null;
        const before = stmt !== null ? stmt.start : program.text.length >>> 0;
        const after = stmt2 !== null ? stmt2.start : program2.text.length >>> 0;
        return this.differ("the number of statements", before, after);
      }
      i++;
      j++;
    }
  }

  stmt(this: Pinned<Walk>, a: StmtId, b: StmtId): true | null {
    "use inline";
    if (this.byId) return Walk.isSameId(a, b);
    return this.stmtInDepth(a, b);
  }

  stmtInDepth(this: Pinned<Walk>, a: StmtId, b: StmtId): true | null {
    if (!(a < this.a.stmts.length && b < this.b.stmts.length)) {
      if (a >= this.a.stmts.length && b >= this.b.stmts.length) return true;
      return this.differSomewhere("a statement is missing");
    }
    const stmt = this.a.stmts[a];
    const stmt2 = this.b.stmts[b];
    if (!isSafeToRecurse(this.stack)) return this.differ("the code is nested too deeply to compare it", stmt.start, stmt2.start);
    const result =
      this.modifiers(stmtModifiersIn(this.a.modifiersOfStmts, a), stmtModifiersIn(this.b.modifiersOfStmts, b)) !== null
        ? this.stmtKind(stmt.kind, stmt2.kind)
        : null;
    return this.at(result, stmt.start, stmt2.start);
  }

  stmtKind(this: Pinned<Walk>, stmtKind2: StmtKind, stmtKind3: StmtKind): true | null {
    let test: ExprId;
    let body: StmtId;
    let test2: ExprId;
    let body2: StmtId;
    arm: {
      switch (stmtKind2.kind) {
        case StmtKindTag.Empty:
          if (stmtKind3.kind === StmtKindTag.Empty) return true;
          break;
        case StmtKindTag.Debugger:
          if (stmtKind3.kind === StmtKindTag.Debugger) return true;
          break;
        case StmtKindTag.Expr:
          if (stmtKind3.kind === StmtKindTag.Expr) {
            return this.expr(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.Directive:
          if (stmtKind3.kind === StmtKindTag.Directive) {
            return this.expr(stmtKind2.expr, stmtKind3.expr);
          }
          break;
        case StmtKindTag.Return:
          if (stmtKind3.kind === StmtKindTag.Return) {
            return this.expr(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.Throw:
          if (stmtKind3.kind === StmtKindTag.Throw) {
            return this.expr(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.ExportDefault:
          if (stmtKind3.kind === StmtKindTag.ExportDefault) {
            return this.expr(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.ExportAssign:
          if (stmtKind3.kind === StmtKindTag.ExportAssign) {
            return this.expr(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.Var:
          if (stmtKind3.kind === StmtKindTag.Var) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (this.check(x.len === y.len, "the number of declarations") === null) return null;
            // The keyword is stored on the declarators, so it can't be compared without one.
            if (this.check(!x.isEmpty(), "a declaration of nothing") === null) return null;
            const from = x.start;
            const end = (x.start + x.len) >>> 0;
            const fromStart = y.start;
            const end2 = (y.start + y.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            let found: boolean = true;
            for (let i = 0; i < count; i++) {
              const x = varDeclIdFrom(from + i);
              const y = varDeclIdFrom(fromStart + i);
              if (this.varDecl(x, y) === null) {
                found = false;
                break;
              }
            }
            if (!found) return null;
            const from2 = y.start;
            const end3 = (y.start + y.len) >>> 0;
            let last: VarDecl | null;
            if (from2 < end3) {
              const at = varDeclIdFrom(end3 - 1 - 0);
              last = at < this.b.varDecls.length ? this.b.varDecls[at] : null;
            } else {
              last = null;
            }
            return this.noCommaFollows(last !== null ? last.loc.end : null);
          }
          break;
        case StmtKindTag.Fn:
          if (stmtKind3.kind === StmtKindTag.Fn) {
            return this.func(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.Class:
          if (stmtKind3.kind === StmtKindTag.Class) {
            return this.class(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.Interface:
          if (stmtKind3.kind === StmtKindTag.Interface) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.interfaces.length && y < this.b.interfaces.length)) {
              if (x >= this.a.interfaces.length && y >= this.b.interfaces.length) return true;
              return this.differSomewhere("an interface is missing");
            }
            const i = this.a.interfaces[x];
            const j = this.b.interfaces[y];
            if (this.atom(i.name, j.name, "the name of an interface") === null) return null;
            if (this.check(i.flags === j.flags, "the modifiers of an interface") === null) return null;
            if (this.typeParams(i.typeParams, j.typeParams) === null) return null;
            if (this.typeList(i.extends_, j.extends_) === null) return null;
            if (this.typeList(i.otherHeritage, j.otherHeritage) === null) return null;
            if (this.noCommaFollows(this.b.endOfLast(j.extends_)) === null) return null;
            return this.members(i.members, j.members);
          }
          break;
        case StmtKindTag.TypeAlias:
          if (stmtKind3.kind === StmtKindTag.TypeAlias) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.aliases.length && y < this.b.aliases.length)) {
              if (x >= this.a.aliases.length && y >= this.b.aliases.length) return true;
              return this.differSomewhere("a type alias is missing");
            }
            const aliase = this.a.aliases[x];
            const j = this.b.aliases[y];
            if (this.atom(aliase.name, j.name, "the name of a type alias") === null) return null;
            if (this.check(aliase.flags === j.flags, "the modifiers of a type alias") === null) return null;
            if (this.typeParams(aliase.typeParams, j.typeParams) === null) return null;
            return this.ty(aliase.ty, j.ty);
          }
          break;
        case StmtKindTag.Enum:
          if (stmtKind3.kind === StmtKindTag.Enum) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.enums.length && y < this.b.enums.length)) {
              if (x >= this.a.enums.length && y >= this.b.enums.length) return true;
              return this.differSomewhere("an enum is missing");
            }
            const i = this.a.enums[x];
            const j = this.b.enums[y];
            if (this.atom(i.name, j.name, "the name of an enum") === null) return null;
            if (this.check(i.flags === j.flags, "the modifiers of an enum") === null) return null;
            if (this.check(i.members.len === j.members.len, "the number of members of an enum") === null) return null;
            const from = i.members.start;
            const end = (i.members.start + i.members.len) >>> 0;
            const fromStart = j.members.start;
            const end2 = (j.members.start + j.members.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            for (let i2 = 0; i2 < count; i2++) {
              const m = enumMemberIdFrom(from + i2);
              const n = enumMemberIdFrom(fromStart + i2);
              if (!(m < this.a.enumMembers.length && n < this.b.enumMembers.length)) {
                if (m >= this.a.enumMembers.length && n >= this.b.enumMembers.length) return true;
                return this.differSomewhere("a member of an enum is missing");
              }
              const enumMember = this.a.enumMembers[m];
              const enumMember2 = this.b.enumMembers[n];
              const x =
                this.atom(enumMember.name, enumMember2.name, "the name of a member of an enum") !== null
                  ? this.nameSpelling([enumMember.pos, enumMember2.pos])
                  : null;
              const x2 = x !== null ? this.nameKind(enumMember.nameKind, enumMember2.nameKind) : null;
              const x3 = x2 !== null ? this.expr(enumMember.computedName, enumMember2.computedName) : null;
              const result = x3 !== null ? this.expr(enumMember.init, enumMember2.init) : null;
              if (this.at(result, enumMember.pos, enumMember2.pos) === null) return null;
            }
            return true;
          }
          break;
        case StmtKindTag.Module:
          if (stmtKind3.kind === StmtKindTag.Module) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.modules.length && y < this.b.modules.length)) {
              if (x >= this.a.modules.length && y >= this.b.modules.length) return true;
              return this.differSomewhere("a namespace is missing");
            }
            const module = this.a.modules[x];
            const j = this.b.modules[y];
            const name = module.name;
            const name2 = j.name;
            if (
              (name.kind === ModuleNameKind.Ident && name2.kind === ModuleNameKind.Ident) ||
              (name.kind === ModuleNameKind.String && name2.kind === ModuleNameKind.String)
            ) {
              if (this.atom(getValueOfModuleName(name), getValueOfModuleName(name2), "the name of a namespace") === null) return null;
              if (this.nameSpelling([module.namePos, j.namePos]) === null) {
                return null;
              }
            } else if (!(name.kind === ModuleNameKind.Global && name2.kind === ModuleNameKind.Global)) {
              return this.differSomewhere("the kind of a namespace");
            }
            const isSame = module.flags === j.flags && module.hasBody === j.hasBody && module.specifiesModule === j.specifiesModule;
            if (this.check(isSame, "the keywords of a namespace") === null) return null;
            return this.stmtList(module.body, j.body);
          }
          break;
        case StmtKindTag.If:
          if (stmtKind3.kind === StmtKindTag.If) {
            const { test, yes, no } = stmtKind2;
            const { test: test22, yes: yes2, no: no2 } = stmtKind3;
            if (this.expr(test, test22) === null) return null;
            if (this.stmt(yes, yes2) === null) return null;
            return this.stmt(no, no2);
          }
          break;
        case StmtKindTag.For:
          if (stmtKind3.kind === StmtKindTag.For) {
            const { init, test, update, body } = stmtKind2;
            const { init: init2, test: test22, update: update2, body: body22 } = stmtKind3;
            if (this.stmt(init, init2) === null) return null;
            if (this.expr(test, test22) === null) return null;
            if (this.expr(update, update2) === null) return null;
            return this.stmt(body, body22);
          }
          break;
        case StmtKindTag.ForIn:
          if (stmtKind3.kind === StmtKindTag.ForIn) {
            const { left, expr, body } = stmtKind2;
            const { left: left2, expr: expr2, body: body22 } = stmtKind3;
            if (this.stmt(left, left2) === null) return null;
            if (this.expr(expr, expr2) === null) return null;
            return this.stmt(body, body22);
          }
          break;
        case StmtKindTag.ForOf:
          if (stmtKind3.kind === StmtKindTag.ForOf) {
            const { left, expr, body, isAwait } = stmtKind2;
            const { left: left2, expr: expr2, body: body22, isAwait: isAwait2 } = stmtKind3;
            if (this.check(isAwait === isAwait2, "`await` after `for`") === null) return null;
            const stmt = left2 < this.b.stmts.length ? this.b.stmts[left2] : null;
            let isBareAsync: boolean = false;
            if (stmt !== null && stmt.kind.kind === StmtKindTag.Expr) {
              const e = stmt.kind.value;
              let holds: boolean = false;
              if (e < this.b.exprs.length) {
                const it = this.b.exprs[e];
                if (isText(this.b.slice(it.pos, it.end), "async")) {
                  holds = true;
                }
              }
              if (holds && !this.b.isParenthesized(e)) {
                isBareAsync = true;
              }
            }
            // The parser doesn't report `for (async of a)`, which needs parentheses around the name.
            if (this.check(isAwait2 || !isBareAsync, "the parentheses around `async`") === null) return null;
            if (this.stmt(left, left2) === null) return null;
            if (this.expr(expr, expr2) === null) return null;
            return this.stmt(body, body22);
          }
          break;
        case StmtKindTag.While:
          if (stmtKind3.kind === StmtKindTag.While) {
            const { test: test3, body: body3 } = stmtKind2;
            const { test: test22, body: body22 } = stmtKind3;
            test = test3;
            body = body3;
            test2 = test22;
            body2 = body22;
            break arm;
          }
          break;
        case StmtKindTag.DoWhile:
          if (stmtKind3.kind === StmtKindTag.DoWhile) {
            const { test: test3, body: body3 } = stmtKind2;
            const { test: test22, body: body22 } = stmtKind3;
            test = test3;
            body = body3;
            test2 = test22;
            body2 = body22;
            break arm;
          }
          break;
        case StmtKindTag.Block:
          if (stmtKind3.kind === StmtKindTag.Block) {
            return this.stmtList(stmtKind2.value, stmtKind3.value);
          }
          break;
        case StmtKindTag.With:
          if (stmtKind3.kind === StmtKindTag.With) {
            const { object, body } = stmtKind2;
            const { object: object2, body: body22 } = stmtKind3;
            if (this.expr(object, object2) === null) return null;
            return this.stmt(body, body22);
          }
          break;
        case StmtKindTag.Switch:
          if (stmtKind3.kind === StmtKindTag.Switch) {
            const { expr, cases } = stmtKind2;
            const { expr: expr2, cases: cases2 } = stmtKind3;
            if (this.expr(expr, expr2) === null) return null;
            if (this.check(cases.len === cases2.len, "the number of cases") === null) return null;
            const from = cases.start;
            const end = (cases.start + cases.len) >>> 0;
            const fromStart = cases2.start;
            const end2 = (cases2.start + cases2.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            for (let i = 0; i < count; i++) {
              const c = caseIdFrom(from + i);
              const d = caseIdFrom(fromStart + i);
              if (!(c < this.a.cases.length && d < this.b.cases.length)) {
                if (c >= this.a.cases.length && d >= this.b.cases.length) return true;
                return this.differSomewhere("a case is missing");
              }
              const case2 = this.a.cases[c];
              const case3 = this.b.cases[d];
              const result = this.expr(case2.test, case3.test) !== null ? this.stmtList(case2.body, case3.body) : null;
              if (this.at(result, case2.pos, case3.pos) === null) return null;
            }
            return true;
          }
          break;
        case StmtKindTag.Try:
          if (stmtKind3.kind === StmtKindTag.Try) {
            const { block, param, handler, finalizer } = stmtKind2;
            const { block: block2, param: param2, handler: handler2, finalizer: finalizer2 } = stmtKind3;
            if (this.stmt(block, block2) === null) return null;
            if (this.varDecl(param, param2) === null) return null;
            if (this.stmt(handler, handler2) === null) return null;
            return this.stmt(finalizer, finalizer2);
          }
          break;
        case StmtKindTag.Break:
          if (stmtKind3.kind === StmtKindTag.Break) {
            return this.atom(stmtKind2.value, stmtKind3.value, "a label");
          }
          break;
        case StmtKindTag.Continue:
          if (stmtKind3.kind === StmtKindTag.Continue) {
            return this.atom(stmtKind2.value, stmtKind3.value, "a label");
          }
          break;
        case StmtKindTag.ExportAsNamespace:
          if (stmtKind3.kind === StmtKindTag.ExportAsNamespace) {
            return this.atom(stmtKind2.value, stmtKind3.value, "the name of a namespace");
          }
          break;
        case StmtKindTag.Labeled:
          if (stmtKind3.kind === StmtKindTag.Labeled) {
            const { label, body } = stmtKind2;
            const { label: label2, body: body22 } = stmtKind3;
            if (this.atom(label, label2, "a label") === null) return null;
            return this.stmt(body, body22);
          }
          break;
        case StmtKindTag.Import:
          if (stmtKind3.kind === StmtKindTag.Import) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.imports.length && y < this.b.imports.length)) {
              if (x >= this.a.imports.length && y >= this.b.imports.length) return true;
              return this.differSomewhere("an import is missing");
            }
            const i = this.a.imports[x];
            const j = this.b.imports[y];
            if (this.atom(i.spec, j.spec, "a module specifier") === null) return null;
            if (this.atom(i.default_, j.default_, "the name of a default import") === null) return null;
            if (this.atom(i.namespace, j.namespace, "the name of a namespace import") === null) return null;
            const isSame = i.typeOnly === j.typeOnly && i.isDeferred === j.isDeferred && i.mode === j.mode;
            if (this.check(isSame, "the keywords of an import") === null) return null;
            // Allowed: `import a, {} from "a"` becomes `import a from "a"`.
            const x2 = this.check(
              (i.hasNamedImports && !(i.named.isEmpty() && (atomIsSome(i.default_) || atomIsSome(i.namespace)))) ===
                (j.hasNamedImports && !(j.named.isEmpty() && (atomIsSome(j.default_) || atomIsSome(j.namespace)))),
              "the braces of an import",
            );
            if (x2 === null) return null;
            if (this.check(i.named.len === j.named.len, "the number of names of an import") === null) return null;
            const from = i.named.start;
            const end = (i.named.start + i.named.len) >>> 0;
            const fromStart = j.named.start;
            const end2 = (j.named.start + j.named.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            for (let i2 = 0; i2 < count; i2++) {
              const s = importSpecIdFrom(from + i2);
              const t = importSpecIdFrom(fromStart + i2);
              if (!(s < this.a.importSpecs.length && t < this.b.importSpecs.length)) {
                if (s >= this.a.importSpecs.length && t >= this.b.importSpecs.length) return true;
                return this.differSomewhere("a name of an import is missing");
              }
              const importSpec = this.a.importSpecs[s];
              const importSpec2 = this.b.importSpecs[t];
              const isSame =
                this.isSameAtom(importSpec.imported, importSpec2.imported) &&
                this.isSameAtom(importSpec.local, importSpec2.local) &&
                importSpec.typeOnly === importSpec2.typeOnly;
              if (!isSame) return this.differ("a name of an import", importSpec.start, importSpec2.start);
              if (this.nameSpelling([importSpec.importedPos, importSpec2.importedPos]) === null) return null;
            }
            return true;
          }
          break;
        case StmtKindTag.ImportEquals:
          if (stmtKind3.kind === StmtKindTag.ImportEquals) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.importEquals.length && y < this.b.importEquals.length)) {
              if (x >= this.a.importEquals.length && y >= this.b.importEquals.length) return true;
              return this.differSomewhere("an import is missing");
            }
            const importEqual = this.a.importEquals[x];
            const j = this.b.importEquals[y];
            if (this.atom(importEqual.name, j.name, "the name of an import") === null) return null;
            if (this.check(importEqual.flags === j.flags, "the modifiers of an import") === null) return null;
            if (this.expr(importEqual.expression, j.expression) === null) return null;
            const target = importEqual.target;
            const target2 = j.target;
            if (target.kind === ImportEqualsTargetKind.Require && target2.kind === ImportEqualsTargetKind.Require) {
              return this.atom(target.value, target2.value, "a module specifier");
            }
            if (target.kind === ImportEqualsTargetKind.Entity && target2.kind === ImportEqualsTargetKind.Entity) {
              return this.entityName(target.value, target2.value);
            }
            return this.differSomewhere("what is imported");
          }
          break;
        case StmtKindTag.ExportNamed:
          if (stmtKind3.kind === StmtKindTag.ExportNamed) {
            const x = stmtKind2.value;
            const y = stmtKind3.value;
            if (!(x < this.a.exports.length && y < this.b.exports.length)) {
              if (x >= this.a.exports.length && y >= this.b.exports.length) return true;
              return this.differSomewhere("an export is missing");
            }
            const i = this.a.exports[x];
            const j = this.b.exports[y];
            if (this.atom(i.spec, j.spec, "a module specifier") === null) return null;
            const isSame = i.hasModuleSpecifier === j.hasModuleSpecifier && i.typeOnly === j.typeOnly && i.mode === j.mode;
            if (this.check(isSame, "the keywords of an export") === null) return null;
            if (this.check(i.items.len === j.items.len, "the number of names of an export") === null) return null;
            const from = i.items.start;
            const end = (i.items.start + i.items.len) >>> 0;
            const fromStart = j.items.start;
            const end2 = (j.items.start + j.items.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            for (let i2 = 0; i2 < count; i2++) {
              const s = exportSpecIdFrom(from + i2);
              const t = exportSpecIdFrom(fromStart + i2);
              if (!(s < this.a.exportSpecs.length && t < this.b.exportSpecs.length)) {
                if (s >= this.a.exportSpecs.length && t >= this.b.exportSpecs.length) return true;
                return this.differSomewhere("a name of an export is missing");
              }
              const exportSpec = this.a.exportSpecs[s];
              const exportSpec2 = this.b.exportSpecs[t];
              const isSame =
                this.isSameAtom(exportSpec.local, exportSpec2.local) &&
                this.isSameAtom(exportSpec.exported, exportSpec2.exported) &&
                exportSpec.typeOnly === exportSpec2.typeOnly;
              if (!isSame) return this.differ("a name of an export", exportSpec.start, exportSpec2.start);
              if (this.nameSpelling([exportSpec.localPos, exportSpec2.localPos]) === null) return null;
              if (this.nameSpelling([exportSpec.pos, exportSpec2.pos]) === null) return null;
            }
            return true;
          }
          break;
        case StmtKindTag.ExportStar:
          if (stmtKind3.kind === StmtKindTag.ExportStar) {
            const { spec, alias, typeOnly, mode, aliasPos } = stmtKind2;
            const { spec: spec2, alias: alias2, typeOnly: typeOnly2, mode: mode2, aliasPos: aliasPos2 } = stmtKind3;
            if (this.atom(spec, spec2, "a module specifier") === null) return null;
            if (this.atom(alias, alias2, "the name of an export") === null) return null;
            if (atomIsSome(alias)) {
              if (this.nameSpelling([aliasPos, aliasPos2]) === null) return null;
            }
            return this.check(typeOnly === typeOnly2 && mode === mode2, "the keywords of an export");
          }
          break;
      }
      return this.differSomewhere("the kind of a statement");
    }
    if (this.expr(test, test2) === null) return null;
    return this.stmt(body, body2);
  }

  /**
   * The parser doesn't report a comma after the last element of a list that must not end with one:
   * `let a,`, `class A extends B, {}`. `end` is the end of the last element in the program after.
   */
  noCommaFollows(this: Pinned<Walk>, end: u32 | null): true | null {
    const next = end !== null ? skipTrivia(this.b.text, end) : null;
    if (next !== null && next < this.b.text.length && this.b.text[next] === ch(",")) return this.differ("a comma", 0xffffffff, next);
    return true;
  }

  varDecl(this: Pinned<Walk>, a: VarDeclId, b: VarDeclId): true | null {
    if (!(a < this.a.varDecls.length && b < this.b.varDecls.length)) {
      if (a >= this.a.varDecls.length && b >= this.b.varDecls.length) return true;
      return this.differSomewhere("a declaration is missing");
    }
    const varDecl2 = this.a.varDecls[a];
    const varDecl3 = this.b.varDecls[b];
    if (this.check(varDecl2.kind === varDecl3.kind && varDecl2.flags === varDecl3.flags, "the keyword of a declaration") === null)
      return null;
    if (this.pat(varDecl2.pat, varDecl3.pat) === null) return null;
    if (this.ty(varDecl2.ty, varDecl3.ty) === null) return null;
    return this.expr(varDecl2.init, varDecl3.init);
  }

  pat(this: Pinned<Walk>, a: PatId, b: PatId): true | null {
    "use inline";
    if (this.byId) return Walk.isSameId(a, b);
    return this.patInDepth(a, b);
  }

  patInDepth(this: Pinned<Walk>, a: PatId, b: PatId): true | null {
    if (!(a < this.a.pats.length && b < this.b.pats.length)) {
      if (a >= this.a.pats.length && b >= this.b.pats.length) return true;
      return this.differSomewhere("a pattern is missing");
    }
    const pat = this.a.pats[a];
    const pat2 = this.b.pats[b];
    return this.at(this.patKind(pat.kind, pat2.kind), pat.pos, pat2.pos);
  }

  patKind(this: Pinned<Walk>, patKind2: PatKind, patKind3: PatKind): true | null {
    if (patKind2.kind === PatKindTag.Missing && patKind3.kind === PatKindTag.Missing) return true;
    if (patKind2.kind === PatKindTag.Ident && patKind3.kind === PatKindTag.Ident) {
      return this.atom(patKind2.value, patKind3.value, "a name");
    }
    if (patKind2.kind === PatKindTag.Object && patKind3.kind === PatKindTag.Object) {
      return this.patProps(patKind2.value, patKind3.value);
    }
    if (patKind2.kind === PatKindTag.Array && patKind3.kind === PatKindTag.Array) {
      return this.patElems(patKind2.value, patKind3.value);
    }
    return this.differSomewhere("the kind of a pattern");
  }

  patProps(this: Pinned<Walk>, a: Span<PatPropId>, b: Span<PatPropId>): true | null {
    if (this.check(a.len === b.len, "the number of properties of a pattern") === null) return null;
    const from = a.start;
    const end = (a.start + a.len) >>> 0;
    const fromStart = b.start;
    const end2 = (b.start + b.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    for (let i = 0; i < count; i++) {
      const p = patPropIdFrom(from + i);
      const q = patPropIdFrom(fromStart + i);
      if (!(p < this.a.patProps.length && q < this.b.patProps.length)) {
        if (p >= this.a.patProps.length && q >= this.b.patProps.length) return true;
        return this.differSomewhere("a property of a pattern is missing");
      }
      const patProp = this.a.patProps[p];
      const patProp2 = this.b.patProps[q];
      // `{ a }` and `{ a: a }` are the same tree.
      const isSame =
        patProp.isRest === patProp2.isRest &&
        (patProp.value < this.a.pats.length && this.a.pats[patProp.value].pos === patProp.keyPos) ===
          (patProp2.value < this.b.pats.length && this.b.pats[patProp2.value].pos === patProp2.keyPos);
      const x =
        this.check(isSame, "the form of a property of a pattern") !== null ? this.nameKind(patProp.nameKind, patProp2.nameKind) : null;
      const x2 = x !== null ? this.key(patProp.key, patProp2.key, [patProp.keyPos, patProp2.keyPos]) : null;
      const x3 = x2 !== null ? this.pat(patProp.value, patProp2.value) : null;
      const result = x3 !== null ? this.expr(patProp.default_, patProp2.default_) : null;
      if (this.at(result, patProp.pos, patProp2.pos) === null) return null;
    }
    return true;
  }

  patElems(this: Pinned<Walk>, a: Span<PatElemId>, b: Span<PatElemId>): true | null {
    if (this.check(a.len === b.len, "the number of elements of a pattern") === null) return null;
    const from = a.start;
    const end = (a.start + a.len) >>> 0;
    const fromStart = b.start;
    const end2 = (b.start + b.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    for (let i = 0; i < count; i++) {
      const p = patElemIdFrom(from + i);
      const q = patElemIdFrom(fromStart + i);
      if (!(p < this.a.patElems.length && q < this.b.patElems.length)) {
        if (p >= this.a.patElems.length && q >= this.b.patElems.length) return true;
        return this.differSomewhere("an element of a pattern is missing");
      }
      const patElem = this.a.patElems[p];
      const patElem2 = this.b.patElems[q];
      if (this.check(patElem.isRest === patElem2.isRest, "the `...` of an element of a pattern") === null) return null;
      if (this.pat(patElem.pat, patElem2.pat) === null) return null;
      if (this.expr(patElem.default_, patElem2.default_) === null) return null;
    }
    return true;
  }

  typeParams(this: Pinned<Walk>, a: Span<TypeParamId>, b: Span<TypeParamId>): true | null {
    if (this.check(a.len === b.len, "the number of type parameters") === null) return null;
    const from = a.start;
    const end = (a.start + a.len) >>> 0;
    const fromStart = b.start;
    const end2 = (b.start + b.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      const x = typeParamIdFrom(from + i);
      const y = typeParamIdFrom(fromStart + i);
      if (this.typeParam(x, y) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  typeParam(this: Pinned<Walk>, a: TypeParamId, b: TypeParamId): true | null {
    if (!(a < this.a.typeParams.length && b < this.b.typeParams.length)) {
      if (a >= this.a.typeParams.length && b >= this.b.typeParams.length) return true;
      return this.differSomewhere("a type parameter is missing");
    }
    const typeParam2 = this.a.typeParams[a];
    const typeParam3 = this.b.typeParams[b];
    const x =
      this.atom(typeParam2.name, typeParam3.name, "the name of a type parameter") !== null
        ? this.check(typeParam2.flags === typeParam3.flags, "the modifiers of a type parameter")
        : null;
    const x2 = x !== null ? this.modifiers(typeParam2.modifiers, typeParam3.modifiers) : null;
    const x3 = x2 !== null ? this.ty(typeParam2.constraint, typeParam3.constraint) : null;
    const result = x3 !== null ? this.ty(typeParam2.default_, typeParam3.default_) : null;
    return this.at(result, typeParam2.start, typeParam3.start);
  }

  param(this: Pinned<Walk>, a: ParamId, b: ParamId): true | null {
    if (!(a < this.a.params.length && b < this.b.params.length)) {
      if (a >= this.a.params.length && b >= this.b.params.length) return true;
      return this.differSomewhere("a parameter is missing");
    }
    const param2 = this.a.params[a];
    const param3 = this.b.params[b];
    const x =
      this.check(param2.flags === param3.flags, "the modifiers of a parameter") !== null
        ? this.modifiers(this.a.paramModifiers(a), this.b.paramModifiers(b))
        : null;
    const x2 = x !== null ? this.pat(param2.pat, param3.pat) : null;
    const x3 = x2 !== null ? this.ty(param2.ty, param3.ty) : null;
    const result = x3 !== null ? this.expr(param2.default_, param3.default_) : null;
    return this.at(result, param2.pos, param3.pos);
  }

  func(this: Pinned<Walk>, a: FnId, b: FnId): true | null {
    if (!(a < this.a.fns.length && b < this.b.fns.length)) {
      if (a >= this.a.fns.length && b >= this.b.fns.length) return true;
      return this.differSomewhere("a function is missing");
    }
    const fn = this.a.fns[a];
    const fn2 = this.b.fns[b];
    return this.at(this.funcParts(fn, fn2), fn.start, fn2.start);
  }

  funcParts(this: Pinned<Walk>, func: Func, func2: Func): true | null {
    if (
      this.check(
        functionKind(func) === functionKind(func2) && withoutNameKind(func.flags) === withoutNameKind(func2.flags),
        "the kind of a function",
      ) === null
    )
      return null;
    if (this.atom(func.name, func2.name, "the name of a function") === null) return null;
    if (this.typeParams(func.typeParams, func2.typeParams) === null) return null;
    if (this.param(func.thisParam, func2.thisParam) === null) return null;
    if (this.check(func.params.len === func2.params.len, "the number of parameters") === null) return null;
    const from = func.params.start;
    const end = (func.params.start + func.params.len) >>> 0;
    const fromStart = func2.params.start;
    const end2 = (func2.params.start + func2.params.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      const x = paramIdFrom(from + i);
      const y = paramIdFrom(fromStart + i);
      if (this.param(x, y) === null) {
        found = false;
        break;
      }
    }
    if (!found) return null;
    if (this.ty(func.ret, func2.ret) === null) return null;
    const body = func.body;
    const body2 = func2.body;
    if (body.kind === FnBodyKind.None && body2.kind === FnBodyKind.None) return true;
    if (body.kind === FnBodyKind.Block && body2.kind === FnBodyKind.Block) {
      return this.body(body.value, body2.value);
    }
    if (body.kind === FnBodyKind.Expr && body2.kind === FnBodyKind.Expr) {
      return this.expr(body.value, body2.value);
    }
    return this.differSomewhere("the kind of the body of a function");
  }

  members(this: Pinned<Walk>, a: Span<MemberId>, b: Span<MemberId>): true | null {
    if (this.check(a.len === b.len, "the number of members") === null) return null;
    const from = a.start;
    const end = (a.start + a.len) >>> 0;
    const fromStart = b.start;
    const end2 = (b.start + b.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      const x = memberIdFrom(from + i);
      const y = memberIdFrom(fromStart + i);
      if (this.member(x, y) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  member(this: Pinned<Walk>, a: MemberId, b: MemberId): true | null {
    if (!(a < this.a.members.length && b < this.b.members.length)) {
      if (a >= this.a.members.length && b >= this.b.members.length) return true;
      return this.differSomewhere("a member is missing");
    }
    const member2 = this.a.members[a];
    const member3 = this.b.members[b];
    // An index signature's type is its function's return type, which `func` has compared.
    const program = this.a;
    const isConstructor2 =
      member2.kind === MemberKind.Constructor ||
      ((member2.kind as MemberKind) === MemberKind.Method &&
        holdsFor(member2.func, at => at < program.fns.length && functionKind(program.fns[at]) === FnKind.Constructor));
    const x = isConstructor2 ? MemberKind.Constructor : member2.kind;
    const rest = withoutNameKind(member2.flags);
    const program2 = this.b;
    const isConstructor3 =
      member3.kind === MemberKind.Constructor ||
      ((member3.kind as MemberKind) === MemberKind.Method &&
        holdsFor(member3.func, at => at < program2.fns.length && functionKind(program2.fns[at]) === FnKind.Constructor));
    const x2 = this.check(
      x === (isConstructor3 ? MemberKind.Constructor : member3.kind) && rest === withoutNameKind(member3.flags),
      "the kind of a member",
    );
    const x3 = x2 !== null ? this.key(member2.key, member3.key, [member2.namePos, member3.namePos]) : null;
    const x4 = x3 !== null ? this.modifiers(member2.modifiers, member3.modifiers) : null;
    const x5 = x4 !== null ? this.func(member2.func, member3.func) : null;
    const x6 = x5 !== null ? member2.kind === MemberKind.IndexSignature || this.ty(member2.ty, member3.ty) : null;
    const result = x6 !== null ? this.expr(member2.init, member3.init) : null;
    return this.at(result, member2.start, member3.start);
  }

  class(this: Pinned<Walk>, a: ClassId, b: ClassId): true | null {
    if (!(a < this.a.classes.length && b < this.b.classes.length)) {
      if (a >= this.a.classes.length && b >= this.b.classes.length) return true;
      return this.differSomewhere("a class is missing");
    }
    const classe = this.a.classes[a];
    const classe2 = this.b.classes[b];
    const classeClass: Pinned<Class> = classe.copy();
    const class2: Pinned<Class> = classe2.copy();
    const x: true | null =
      this.atom(classeClass.name, class2.name, "the name of a class") !== null
        ? this.check(classeClass.flags === class2.flags, "the modifiers of a class")
        : null;
    const x2: true | null = x !== null ? this.modifiers(classeClass.modifiers, class2.modifiers) : null;
    const x3: true | null = x2 !== null ? this.typeParams(classeClass.typeParams, class2.typeParams) : null;
    const x4: true | null = x3 !== null ? this.expr(classeClass.extends_, class2.extends_) : null;
    const x5: true | null = x4 !== null ? this.typeList(classeClass.extendsArgs, class2.extendsArgs) : null;
    const x6: true | null = x5 !== null ? this.exprList(classeClass.otherExtends, class2.otherExtends) : null;
    const x7: true | null = x6 !== null ? this.typeList(classeClass.implements_, class2.implements_) : null;
    const x8: true | null = x7 !== null ? this.typeList(classeClass.otherImplements, class2.otherImplements) : null;
    const x9: true | null = x8 !== null ? this.noCommaFollows(this.b.endOfLast(class2.implements_)) : null;
    const x10: true | null = x9 !== null ? this.noCommaFollows(this.b.endOfExtends(class2)) : null;
    const x11: true | null = x10 !== null ? this.members(classeClass.members, class2.members) : null;
    const result: true | null = x11 !== null ? this.noMemberEndsWithAComma(class2.members) : null;
    return this.at(result, classeClass.start, class2.start);
  }

  /**
   * The parser doesn't report `[a: string]: B,` in a class either. `members` are those of a class in the
   * program after.
   */
  noMemberEndsWithAComma(this: Pinned<Walk>, members: Span<MemberId>): true | null {
    const [from, to]: [usize, usize] = members.range();
    const all: Lasting<Member[]> = from <= to && to <= this.b.members.length ? subarray(this.b.members, from, to) : [];
    let member: Member | null = null;
    for (const item of all) {
      if (item.kind === MemberKind.IndexSignature) {
        let x: u8 | null;
        if (item.loc.end >= 1) {
          const at = item.loc.end - 1;
          x = at < this.b.text.length ? this.b.text[at] : null;
        } else {
          x = null;
        }
        if (x === ch(",")) {
          member = item;
          break;
        }
      }
    }
    if (member !== null) return this.differ("a comma", 0xffffffff, (member.loc.end - 1) >>> 0);
    return true;
  }

  exprList(this: Pinned<Walk>, a: IdList<ExprId>, b: IdList<ExprId>): true | null {
    "use inline";
    if (this.byId) return Walk.isSameList(a, b);
    return this.exprListInDepth(a, b);
  }

  exprListInDepth(this: Pinned<Walk>, a: IdList<ExprId>, b: IdList<ExprId>): true | null {
    const xs = this.a.idsOf(a);
    const ys = this.b.idsOf(b);
    if (this.check(xs.length === ys.length, "the number of expressions in a list") === null) return null;
    const count = Math.min(xs.length, ys.length);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      if (this.expr(xs[i], ys[i]) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  props(this: Pinned<Walk>, a: Span<PropId>, b: Span<PropId>): true | null {
    if (this.check(a.len === b.len, "the number of properties") === null) return null;
    const from = a.start;
    const end = (a.start + a.len) >>> 0;
    const fromStart = b.start;
    const end2 = (b.start + b.len) >>> 0;
    const count = Math.min(end - from, end2 - fromStart);
    for (let i = 0; i < count; i++) {
      const p = propIdFrom(from + i);
      const q = propIdFrom(fromStart + i);
      if (!(p < this.a.props.length && q < this.b.props.length)) {
        if (p >= this.a.props.length && q >= this.b.props.length) return true;
        return this.differSomewhere("a property is missing");
      }
      const prop = this.a.props[p];
      const prop2 = this.b.props[q];
      const isSame = prop.kind === prop2.kind && (prop.postfixToken === 0) === (prop2.postfixToken === 0);
      const x = this.check(isSame, "the kind of a property") !== null ? this.nameKind(prop.nameKind, prop2.nameKind) : null;
      const x2 = x !== null ? prop.kind === PropKind.Spread || this.key(prop.key, prop2.key, [prop.pos, prop2.pos]) : null;
      const x3 = x2 !== null ? this.modifiers(this.a.propModifiers(p), this.b.propModifiers(q)) : null;
      const result =
        x3 !== null
          ? prop.nameKind === NameKind.Jsx
            ? this.jsxAttributeValue(prop.value, prop2.value)
            : this.expr(prop.value, prop2.value)
          : null;
      if (this.at(result, prop.start, prop2.start) === null) return null;
    }
    return true;
  }

  withCall(this: Pinned<Walk>, a: CallId, b: CallId): true | null {
    if (!(a < this.a.calls.length && b < this.b.calls.length)) {
      if (a >= this.a.calls.length && b >= this.b.calls.length) return true;
      return this.differSomewhere("a call is missing");
    }
    const call2 = this.a.calls[a];
    const call3 = this.b.calls[b];
    if (this.check(call2.chain === call3.chain, "the `?.` of a call") === null) return null;
    if (this.expr(call2.callee, call3.callee) === null) return null;
    if (this.typeList(listAtOf(call2.typeArgs, this.a.ids), listAtOf(call3.typeArgs, this.b.ids)) === null) return null;
    // Allowed: `new A` becomes `new A()`.
    return this.exprList(call2.args, call3.args);
  }

  expr(this: Pinned<Walk>, a: ExprId, b: ExprId): true | null {
    "use inline";
    if (this.byId) return Walk.isSameId(a, b);
    return this.exprInDepth(a, b);
  }

  exprInDepth(this: Pinned<Walk>, a: ExprId, b: ExprId): true | null {
    if (!(a < this.a.exprs.length && b < this.b.exprs.length)) {
      if (a >= this.a.exprs.length && b >= this.b.exprs.length) return true;
      return this.differSomewhere("an expression is missing");
    }
    const expr = this.a.exprs[a];
    const expr2 = this.b.exprs[b];
    return this.at(this.exprKind([a, expr], [b, expr2]), expr.pos, expr2.pos);
  }

  exprKind(this: Pinned<Walk>, given: [ExprId, SemaHirExpr], given2: [ExprId, SemaHirExpr]): true | null {
    const [a, x] = given;
    const [b, y] = given2;
    const kind = x.kind;
    const kind2 = y.kind;
    {
      let callId: CallId;
      let callId2: CallId;
      let p: SemaAtom;
      let q: SemaAtom;
      let expr: ExprId;
      let ty: TypeNodeId;
      let expr2: ExprId;
      let ty2: TypeNodeId;
      arm3: {
        arm2: {
          arm: {
            switch (kind.kind) {
              case ExprKindTag.Ident:
                if (kind2.kind === ExprKindTag.Ident) {
                  return this.atom(kind.value, kind2.value, "a name");
                }
                break;
              case ExprKindTag.PrivateIdentifier:
                if (kind2.kind === ExprKindTag.PrivateIdentifier) {
                  return this.atom(kind.value, kind2.value, "a name");
                }
                break;
              case ExprKindTag.NewTarget:
                if (kind2.kind === ExprKindTag.NewTarget) {
                  return this.atom(kind.value, kind2.value, "a name");
                }
                break;
              case ExprKindTag.Dot:
                if (kind2.kind === ExprKindTag.Dot) {
                  const { obj, name, chain } = kind;
                  const { obj: obj2, name: name2 } = kind2;
                  if (this.check(chain === kind2.chain, "the `?.` of a member access") === null) return null;
                  if (this.atom(name, name2, "the name of a member") === null) return null;
                  return this.nested(obj, obj2);
                }
                break;
              case ExprKindTag.Call:
                if (kind2.kind === ExprKindTag.Call) {
                  const x = kind.value;
                  const y = kind2.value;
                  callId = x;
                  callId2 = y;
                  break arm;
                }
                break;
              case ExprKindTag.New:
                if (kind2.kind === ExprKindTag.New) {
                  const x = kind.value;
                  const y = kind2.value;
                  callId = x;
                  callId2 = y;
                  break arm;
                }
                break;
              case ExprKindTag.Missing:
                if (kind2.kind === ExprKindTag.Missing) return true;
                break;
              case ExprKindTag.This:
                if (kind2.kind === ExprKindTag.This) return true;
                break;
              case ExprKindTag.Super:
                if (kind2.kind === ExprKindTag.Super) return true;
                break;
              case ExprKindTag.Null:
                if (kind2.kind === ExprKindTag.Null) return true;
                break;
              case ExprKindTag.True:
                if (kind2.kind === ExprKindTag.True) return true;
                break;
              case ExprKindTag.False:
                if (kind2.kind === ExprKindTag.False) return true;
                break;
              case ExprKindTag.ImportMeta:
                if (kind2.kind === ExprKindTag.ImportMeta) return true;
                break;
              case ExprKindTag.String:
                if (kind2.kind === ExprKindTag.String) {
                  const p2 = kind.value;
                  const q2 = kind2.value;
                  p = p2;
                  q = q2;
                  break arm2;
                }
                break;
              case ExprKindTag.JsxText:
                if (kind2.kind === ExprKindTag.JsxText) {
                  const p2 = kind.value;
                  const q2 = kind2.value;
                  p = p2;
                  q = q2;
                  break arm2;
                }
                break;
              case ExprKindTag.Number:
                if (kind2.kind === ExprKindTag.Number) {
                  // Allowed: see `is_same_number`.
                  if (this.number(kind.value, kind2.value) === null) return null;
                  return this.check(isSameNumber(this.a.slice(x.pos, x.end), this.b.slice(y.pos, y.end)), "how a number is written");
                }
                break;
              case ExprKindTag.BigInt:
                if (kind2.kind === ExprKindTag.BigInt) {
                  // Allowed: it's lowercased.
                  return this.bigint(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.Regex:
                if (kind2.kind === ExprKindTag.Regex) return this.regex(this.a.slice(x.pos, x.end), this.b.slice(y.pos, y.end));
                break;
              case ExprKindTag.Template:
                if (kind2.kind === ExprKindTag.Template) {
                  const p = kind.exprs;
                  const q = kind2.exprs;
                  return this.template([a, x, p], [y, q]);
                }
                break;
              case ExprKindTag.TaggedTemplate:
                if (kind2.kind === ExprKindTag.TaggedTemplate) {
                  const a = kind.value;
                  const b = kind2.value;
                  if (!(a < this.a.calls.length && b < this.b.calls.length)) {
                    if (a >= this.a.calls.length && b >= this.b.calls.length) return true;
                    return this.differSomewhere("a call is missing");
                  }
                  const call = this.a.calls[a];
                  const call2 = this.b.calls[b];
                  if (this.expr(call.callee, call2.callee) === null) return null;
                  if (this.typeList(listAtOf(call.typeArgs, this.a.ids), listAtOf(call2.typeArgs, this.b.ids)) === null) return null;
                  // Its substitutions are the arguments.
                  const a2 = templateIn(this.a.taggedTemplates, a);
                  return this.expr(a2, templateIn(this.b.taggedTemplates, b));
                }
                break;
              case ExprKindTag.Array:
                if (kind2.kind === ExprKindTag.Array) {
                  const x = kind.value;
                  const y = kind2.value;
                  if (this.hasStackLeft() === null) return null;
                  return this.exprList(x, y);
                }
                break;
              case ExprKindTag.Object:
                if (kind2.kind === ExprKindTag.Object) {
                  const x = kind.value;
                  const y = kind2.value;
                  if (this.hasStackLeft() === null) return null;
                  return this.props(x, y);
                }
                break;
              case ExprKindTag.Fn:
                if (kind2.kind === ExprKindTag.Fn) {
                  return this.func(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.Class:
                if (kind2.kind === ExprKindTag.Class) {
                  return this.class(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.Index:
                if (kind2.kind === ExprKindTag.Index) {
                  const { obj, index, chain } = kind;
                  const { obj: obj2, index: index2 } = kind2;
                  if (this.check(chain === kind2.chain, "the `?.` of a member access") === null) return null;
                  if (this.nested(obj, obj2) === null) return null;
                  return this.expr(index, index2);
                }
                break;
              case ExprKindTag.Unary:
                if (kind2.kind === ExprKindTag.Unary) {
                  const op = kind.op;
                  const operand = kind.operand;
                  const op2 = kind2.op;
                  const operand2 = kind2.operand;
                  if (this.check(op === op2, "an operator") === null) return null;
                  return this.nested(operand, operand2);
                }
                break;
              case ExprKindTag.Binary:
                if (kind2.kind === ExprKindTag.Binary) {
                  const op = kind.op;
                  const { left, right } = kind;
                  const op2 = kind2.op;
                  const { left: left2, right: right2 } = kind2;
                  if (this.check(op === op2, "an operator") === null) return null;
                  if (!this.byId && (this.a.logicalOperator(right) === op || this.b.logicalOperator(right2) === op))
                    return this.logicalChain(a, b, op);
                  if (this.nested(left, left2) === null) return null;
                  return this.expr(right, right2);
                }
                break;
              case ExprKindTag.Assign:
                if (kind2.kind === ExprKindTag.Assign) {
                  const op = kind.op !== 255 ? (kind.op as BinOp) : null;
                  const { target, value } = kind;
                  const op2 = kind2.op !== 255 ? (kind2.op as BinOp) : null;
                  const { target: target2, value: value22 } = kind2;
                  if (this.check(op === op2, "an operator") === null) return null;
                  if (this.expr(target, target2) === null) return null;
                  return this.nested(value, value22);
                }
                break;
              case ExprKindTag.Cond:
                if (kind2.kind === ExprKindTag.Cond) {
                  const { test, branches } = kind;
                  const { test: test2, branches: branches2 } = kind2;
                  const x = branchesAtOf(branches, this.a.ids);
                  const y = branchesAtOf(branches2, this.b.ids);
                  if (this.expr(test, test2) === null) return null;
                  if (this.expr(x.yes, y.yes) === null) return null;
                  return this.nested(x.no, y.no);
                }
                break;
              case ExprKindTag.Spread:
                if (kind2.kind === ExprKindTag.Spread) {
                  return this.nested(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.Await:
                if (kind2.kind === ExprKindTag.Await) {
                  return this.nested(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.AsConst:
                if (kind2.kind === ExprKindTag.AsConst) {
                  return this.nested(kind.value, kind2.value);
                }
                break;
              case ExprKindTag.NonNull:
                if (kind2.kind === ExprKindTag.NonNull) {
                  const x = kind.value;
                  const y = kind2.value;
                  if (this.a.nonNullEnds.length !== 0 || this.b.nonNullEnds.length !== 0) {
                    const list = this.a.nonNullEnds;
                    let count = 0;
                    for (const item of list) {
                      if (item[0] !== a) continue;
                      count++;
                    }
                    const nonNullEnds = this.b.nonNullEnds;
                    let count2 = 0;
                    for (const nonNullEnd of nonNullEnds) {
                      if (nonNullEnd[0] !== b) continue;
                      count2++;
                    }
                    if (this.check(count === count2, "the number of `!`") === null) return null;
                  }
                  return this.nested(x, y);
                }
                break;
              case ExprKindTag.Yield:
                if (kind2.kind === ExprKindTag.Yield) {
                  const { value, star } = kind;
                  const value22 = kind2.value;
                  if (this.check(star === kind2.star, "the `*` of `yield`") === null) return null;
                  return this.nested(value, value22);
                }
                break;
              case ExprKindTag.As:
                if (kind2.kind === ExprKindTag.As) {
                  const { expr: expr3, ty: ty3 } = kind;
                  const { expr: expr22, ty: ty22 } = kind2;
                  expr = expr3;
                  ty = ty3;
                  expr2 = expr22;
                  ty2 = ty22;
                  break arm3;
                }
                break;
              case ExprKindTag.Satisfies:
                if (kind2.kind === ExprKindTag.Satisfies) {
                  const { expr: expr3, ty: ty3 } = kind;
                  const { expr: expr22, ty: ty22 } = kind2;
                  expr = expr3;
                  ty = ty3;
                  expr2 = expr22;
                  ty2 = ty22;
                  break arm3;
                }
                break;
              case ExprKindTag.Instantiation:
                if (kind2.kind === ExprKindTag.Instantiation) {
                  const { expr, typeArgs } = kind;
                  const { expr: expr22, typeArgs: typeArgs2 } = kind2;
                  if (this.nested(expr, expr22) === null) return null;
                  return this.typeList(listAtOf(typeArgs, this.a.ids), listAtOf(typeArgs2, this.b.ids));
                }
                break;
              case ExprKindTag.Jsx:
                if (kind2.kind === ExprKindTag.Jsx) {
                  const x = kind.value;
                  const y = kind2.value;
                  if (this.hasStackLeft() === null) return null;
                  return this.jsx(x, y);
                }
                break;
              case ExprKindTag.ImportCall:
                if (kind2.kind === ExprKindTag.ImportCall) {
                  const p = kind.args;
                  const q = kind2.args;
                  const program = this.a;
                  const all = program.idsOf(p);
                  const program2 = this.b;
                  const idsOf = program2.idsOf(q);
                  const specifier = all.length > 0 ? all[0] : null;
                  const idsOfSpecifier = idsOf.length > 0 ? idsOf[0] : null;
                  const program3 = this.a;
                  const deferredImportCalls = program3.deferredImportCalls;
                  const program4 = this.b;
                  const deferredImportCalls2 = program4.deferredImportCalls;
                  if (
                    this.check(
                      deferredImportCalls.some(x => specifier === x[0]) === deferredImportCalls2.some(x => idsOfSpecifier === x[0]),
                      "the phase of an import",
                    ) === null
                  )
                    return null;
                  const program5 = this.a;
                  const result = program5.importCallTypeArgs.find(item => specifier === item[0]) ?? null;
                  const x = result !== null ? result[1] : EMPTY_ID_LIST;
                  const program6 = this.b;
                  const idList = program6.importCallTypeArgs.find(item => idsOfSpecifier === item[0]) ?? null;
                  if (this.typeList(x, idList !== null ? idList[1] : EMPTY_ID_LIST) === null) return null;
                  return this.exprList(p, q);
                }
                break;
            }
            return this.differSomewhere("the kind of an expression");
          }
          if (this.hasStackLeft() === null) return null;
          return this.withCall(callId, callId2);
        }
        // Allowed: see `is_same_string`.
        const at = x.pos;
        const isATemplate = at < this.a.text.length && this.a.text[at] === ch("`");
        const at2 = y.pos;
        if (this.check(isATemplate === (at2 < this.b.text.length && this.b.text[at2] === ch("`")), "the quotes of a template") === null)
          return null;
        if (isATemplate && this.byId) {
          // It can also be JSX text that starts with a `` ` ``.
          return this.atom(p, q, "a string") !== null ? this.template([a, x, EMPTY_ID_LIST], [y, EMPTY_ID_LIST]) : null;
        }
        if (isATemplate) return this.template([a, x, EMPTY_ID_LIST], [y, EMPTY_ID_LIST]);
        if (this.atom(p, q, "a string") === null) return null;
        return this.check(
          isSameString(this.a.slice(x.pos, x.end), this.b.slice(y.pos, y.end)) || this.isSorted(p, q),
          "how a string is written",
        );
      }
      if (this.nested(expr, expr2) === null) return null;
      return this.ty(ty, ty2);
    }
  }

  hasStackLeft(this: Pinned<Walk>): true | null {
    "use inline";
    if (this.byId || isSafeToRecurse(this.stack)) return true;
    return this.differSomewhere("the code is nested too deeply to compare it");
  }

  /** [`Walk::expr`] with a stack check, for places where code can nest arbitrarily deep. */
  nested(this: Pinned<Walk>, a: ExprId, b: ExprId): true | null {
    "use inline";
    if (this.hasStackLeft() === null) return null;
    return this.expr(a, b);
  }

  /** Allowed: `a && (b && c)` becomes `a && b && c`, and the same for `||` and `??`. */
  logicalChain(this: Pinned<Walk>, a: ExprId, b: ExprId, op: BinOp): true | null {
    "use cold";
    if (this.hasStackLeft() === null) return null;
    const first = this.scratch.operands[0].length;
    const first22 = this.scratch.operands[1].length;
    this.a.chainOperands(a, op, this.scratch.operands[0]);
    this.b.chainOperands(b, op, this.scratch.operands[1]);
    const count = this.scratch.operands[0].length - first;
    let result: true | null = this.check(count === this.scratch.operands[1].length - first22, "the number of operands");
    for (let i = 0; i < count; i++) {
      const all = this.scratch.operands[0];
      const at = first + i;
      const all2 = this.scratch.operands[1];
      const at2 = first22 + i;
      if (!(at < all.length && at2 < all2.length)) break;
      const item = all.room[at];
      const item2 = all2.room[at2];
      result = result !== null ? this.expr(item, item2) : null;
    }
    this.scratch.operands[0].truncate(first);
    this.scratch.operands[1].truncate(first22);
    return result;
  }

  number(this: Pinned<Walk>, a: u32, b: u32): true | null {
    const { a: program, b: program2 } = this;
    return this.check(
      (a < program.numbers.length ? bitsOf(program.numbers[a]) : null) ===
        (b < program2.numbers.length ? bitsOf(program2.numbers[b]) : null),
      "a number",
    );
  }

  bigint(this: Pinned<Walk>, a: SemaAtom, b: SemaAtom): true | null {
    const isSame =
      this.isSameAtom(a, b) || (atomIsSome(a) && atomIsSome(b) && eqIgnoreAsciiCase(this.a.atoms.bytes(a), this.b.atoms.bytes(b)));
    return this.check(isSame, "a bigint");
  }

  /** Allowed: the flags are sorted. */
  regex(this: Pinned<Walk>, a: Bytes, b: Bytes): true | null {
    if (isSame(a, b)) return true;
    const lastIndex = immutableLastIndexOfChar(a, ch("/"));
    const at = lastIndex !== null ? lastIndex + 1 : a.length;
    const pattern = cut(a, 0, at);
    const flags = cut(a, at);
    const flags2 = pinned(Buf.of(flags));
    sortSlice_U8(flags2.bytes());
    const x = pinned(Buf.of(pattern));
    const indexOfChar = immutableLastIndexOfChar(b, ch("/"));
    const at2 = indexOfChar !== null ? indexOfChar + 1 : b.length;
    const pattern2 = cut(b, 0, at2);
    const flags3 = cut(b, at2);
    const flags4 = pinned(Buf.of(flags3));
    sortSlice_U8(flags4.bytes());
    const buffer = pinned(Buf.of(pattern2));
    return this.check(isSame(x.bytes(), buffer.bytes()) && isSame(flags2.bytes(), flags4.bytes()), "a regular expression");
  }

  template(this: Pinned<Walk>, given: [ExprId, SemaHirExpr, IdList<ExprId>], given2: [SemaHirExpr, IdList<ExprId>]): true | null {
    const [a, x, p] = given;
    const [y, q] = given2;
    if (this.hasStackLeft() === null) return null;
    if (this.exprList(p, q) === null) return null;
    const { a: program, b: program2 } = this;
    // Allowed: different line breaks. In a template, they all evaluate to `\n`.
    const all = program.idsOf(p);
    let at: u32 = (x.pos + 1) >>> 0;
    const end = all.length + 1;
    const idsOf = program2.idsOf(q);
    let at2: u32 = (y.pos + 1) >>> 0;
    const idsOfEnd = idsOf.length + 1;
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(end);
    for (let i = 0; i < end; i++) {
      const rest = program.from(at);
      let len: usize = 0;
      outer2: for (;;) {
        const at = len;
        if (at >= rest.length) break;
        const byte = rest[at];
        matched: {
          switch (byte) {
            case ch("`"):
              break outer2;
            case ch("$"): {
              const at = len + 1;
              if (at < rest.length && rest[at] === ch("{")) break outer2;
              break;
            }
            case ch("\\"):
              len += 2;
              break matched;
          }
          len++;
        }
      }
      if (i < all.length) {
        const next = all[i];
        at = (skipTrivia(program.text, program.outerEnd(next)) + 1) >>> 0;
      }
      vec.push(len <= rest.length ? cut(rest, 0, len) : rest);
    }
    const vec2 = pinned(new Vec<Bytes>());
    vec2.reserve(idsOfEnd);
    for (let i = 0; i < idsOfEnd; i++) {
      const rest: Bytes = program2.from(at2);
      let len: usize = 0;
      outer2: for (;;) {
        const at = len;
        if (!(at < rest.length)) break;
        const byte = rest[at];
        matched: {
          switch (byte) {
            case ch("`"):
              break outer2;
            case ch("$"): {
              const at = len + 1;
              if (at < rest.length && rest[at] === ch("{")) break outer2;
              break;
            }
            case ch("\\"):
              len += 2;
              break matched;
          }
          len++;
        }
      }
      if (i < idsOf.length) {
        const next = idsOf[i];
        at2 = (skipTrivia(program2.text, program2.outerEnd(next)) + 1) >>> 0;
      }
      vec2.push(len <= rest.length ? cut(rest, 0, len) : rest);
    }
    if (isSameList(vec.all(), vec2.all(), (x, y) => isSame(x, y))) return true;
    const programIdsOf = program.idsOf(p);
    let at3: u32 = (x.pos + 1) >>> 0;
    const programIdsOfEnd = programIdsOf.length + 1;
    const idsOf2 = program2.idsOf(q);
    let at4: u32 = (y.pos + 1) >>> 0;
    const end2 = idsOf2.length + 1;
    const count = Math.min(programIdsOfEnd, end2);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      const rest = program.from(at3);
      let len: usize = 0;
      outer2: for (;;) {
        if (len >= rest.length) break;
        const byte = rest[len];
        matched: {
          switch (byte) {
            case ch("`"):
              break outer2;
            case ch("$"): {
              const at10 = len + 1;
              if (at10 < rest.length && rest[at10] === ch("{")) break outer2;
              break;
            }
            case ch("\\"):
              len += 2;
              break matched;
          }
          len++;
        }
      }
      if (i < programIdsOf.length) {
        const next = programIdsOf[i];
        at3 = (skipTrivia(program.text, program.outerEnd(next)) + 1) >>> 0;
      }
      const rest2: Bytes = program2.from(at4);
      let len2: usize = 0;
      outer2: for (;;) {
        if (!(len2 < rest2.length)) break;
        const byte = rest2[len2];
        matched: {
          switch (byte) {
            case ch("`"):
              break outer2;
            case ch("$"): {
              const at10 = len2 + 1;
              if (at10 < rest2.length && rest2[at10] === ch("{")) break outer2;
              break;
            }
            case ch("\\"):
              len2 += 2;
              break matched;
          }
          len2++;
        }
      }
      if (i < idsOf2.length) {
        const next = idsOf2[i];
        at4 = (skipTrivia(program2.text, program2.outerEnd(next)) + 1) >>> 0;
      }
      const bytes = len <= rest.length ? cut(rest, 0, len) : rest;
      const bytes2 = len2 <= rest2.length ? cut(rest2, 0, len2) : rest2;
      const all: Lasting<(u8 | null)[]> = [null];
      const bytesCount = bytes.length - 1;
      const count2 = bytesCount + 1;
      const count3 = Math.min(bytes.length, count2);
      const all2: Lasting<(u8 | null)[]> = [null];
      const count4 = bytes2.length - 1;
      const count5 = count4 + 1;
      const count6 = Math.min(bytes2.length, count5);
      const vec = pinned(new Vec<u8>());
      for (let i2 = 0; i2 < count3; i2++) {
        const next = i2 < bytesCount ? bytes[1 + i2] : all[i2 - bytesCount];
        const byte = bytes[i2];
        const item = byte === 13 && next !== null && next === 10 ? null : byte === 13 ? 10 : byte;
        if (item === null) continue;
        vec.push(item);
      }
      const vec2 = pinned(new Vec<u8>());
      for (let i2 = 0; i2 < count6; i2++) {
        const next = i2 < count4 ? bytes2[1 + i2] : all2[i2 - count4];
        const byte = bytes2[i2];
        const item = byte === 13 && next !== null && next === 10 ? null : byte === 13 ? 10 : byte;
        if (item === null) continue;
        vec2.push(item);
      }
      if (!isSameList(vec.all(), vec2.all(), (x, y) => x === y)) {
        found = false;
        break;
      }
    }
    if (found) return true;
    // Allowed: classes are sorted.
    if (this.classesCanMove) {
      const idsOf = program.idsOf(p);
      let at: u32 = (x.pos + 1) >>> 0;
      const end = idsOf.length + 1;
      const idsOf2 = program2.idsOf(q);
      let at10: u32 = (y.pos + 1) >>> 0;
      const end2 = idsOf2.length + 1;
      const count = Math.min(end, end2);
      let holds: boolean = true;
      for (let i = 0; i < count; i++) {
        const rest = program.from(at);
        let len: usize = 0;
        outer2: for (;;) {
          if (len >= rest.length) break;
          const byte = rest[len];
          matched: {
            switch (byte) {
              case ch("`"):
                break outer2;
              case ch("$"): {
                const at12 = len + 1;
                if (at12 < rest.length && rest[at12] === ch("{")) break outer2;
                break;
              }
              case ch("\\"):
                len += 2;
                break matched;
            }
            len++;
          }
        }
        if (i < idsOf.length) {
          const next = idsOf[i];
          at = (skipTrivia(program.text, program.outerEnd(next)) + 1) >>> 0;
        }
        const rest2: Bytes = program2.from(at10);
        let len2: usize = 0;
        outer2: for (;;) {
          if (!(len2 < rest2.length)) break;
          const byte = rest2[len2];
          matched: {
            switch (byte) {
              case ch("`"):
                break outer2;
              case ch("$"): {
                const at12 = len2 + 1;
                if (at12 < rest2.length && rest2[at12] === ch("{")) break outer2;
                break;
              }
              case ch("\\"):
                len2 += 2;
                break matched;
            }
            len2++;
          }
        }
        if (i < idsOf2.length) {
          const next = idsOf2[i];
          at10 = (skipTrivia(program2.text, program2.outerEnd(next)) + 1) >>> 0;
        }
        const bytes = len <= rest.length ? cut(rest, 0, len) : rest;
        const bytes2 = len2 <= rest2.length ? cut(rest2, 0, len2) : rest2;
        if (!hasSameWords(bytes, bytes2)) {
          holds = false;
          break;
        }
      }
      if (holds) return true;
    }
    let byId = !this.byId;
    if (byId) {
      const idsOf = program.idsOf(p);
      let at: u32 = (x.pos + 1) >>> 0;
      const end = idsOf.length + 1;
      const idsOf2 = program2.idsOf(q);
      let at10: u32 = (y.pos + 1) >>> 0;
      const end2 = idsOf2.length + 1;
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(end);
      for (let i = 0; i < end; i++) {
        const rest = program.from(at);
        let len: usize = 0;
        outer2: for (;;) {
          if (len >= rest.length) break;
          const byte = rest[len];
          matched: {
            switch (byte) {
              case ch("`"):
                break outer2;
              case ch("$"): {
                const at12 = len + 1;
                if (at12 < rest.length && rest[at12] === ch("{")) break outer2;
                break;
              }
              case ch("\\"):
                len += 2;
                break matched;
            }
            len++;
          }
        }
        if (i < idsOf.length) {
          const next = idsOf[i];
          at = (skipTrivia(program.text, program.outerEnd(next)) + 1) >>> 0;
        }
        vec.push(len <= rest.length ? cut(rest, 0, len) : rest);
      }
      const vec2 = pinned(new Vec<Bytes>());
      vec2.reserve(end2);
      for (let i = 0; i < end2; i++) {
        const rest: Bytes = program2.from(at10);
        let len: usize = 0;
        outer2: for (;;) {
          if (!(len < rest.length)) break;
          const byte = rest[len];
          matched: {
            switch (byte) {
              case ch("`"):
                break outer2;
              case ch("$"): {
                const at12 = len + 1;
                if (at12 < rest.length && rest[at12] === ch("{")) break outer2;
                break;
              }
              case ch("\\"):
                len += 2;
                break matched;
            }
            len++;
          }
        }
        if (i < idsOf2.length) {
          const next = idsOf2[i];
          at10 = (skipTrivia(program2.text, program2.outerEnd(next)) + 1) >>> 0;
        }
        vec2.push(len <= rest.length ? cut(rest, 0, len) : rest);
      }
      byId = this.canTemplateChange(a, vec.all(), vec2.all());
    }
    return this.check(byId, "the text of a template");
  }

  /** True if the formatter may turn `before`, the texts of template `e`, into `after`. */
  canTemplateChange(this: Pinned<Walk>, e: ExprId, before: Lasting<Bytes[]>, after: Lasting<Bytes[]>): boolean {
    "use cold";
    const template = AstExprExpr.fromRaw(this.before, e);
    // Allowed: the text is in another language, which is formatted too.
    if (isInAnotherLanguage(template)) return true;
    // Allowed: the table columns of a `` describe.each`..` `` are aligned.
    if (!isTable(template)) return false;
    const all = pinned(new Vec<u8>());
    for (const part of before) {
      for (const item of part) {
        if (isAsciiBlank(item)) continue;
        all.push(item);
      }
    }
    const vec = pinned(new Vec<u8>());
    for (const part of after) {
      for (const item of part) {
        if (isAsciiBlank(item)) continue;
        vec.push(item);
      }
    }
    return isSameList<u8>(all.all(), vec.all(), (x, y) => x === y);
  }

  jsx(this: Pinned<Walk>, a: JsxId, b: JsxId): true | null {
    if (!(a < this.a.jsx.length && b < this.b.jsx.length)) {
      if (a >= this.a.jsx.length && b >= this.b.jsx.length) return true;
      return this.differSomewhere("an element is missing");
    }
    const item = this.a.jsx[a];
    const item2 = this.b.jsx[b];
    if (this.check((item.closePos === 0xffffffff) === (item2.closePos === 0xffffffff), "the closing tag of an element") === null)
      return null;
    if (this.expr(item.tag, item2.tag) === null) return null;
    if (this.expr(item.closeTag, item2.closeTag) === null) return null;
    if (this.typeList(item.typeArgs, item2.typeArgs) === null) return null;
    if (this.props(item.attrs, item2.attrs) === null) return null;
    return this.jsxChildren(item, item2);
  }

  jsxAttributeValue(this: Pinned<Walk>, a: ExprId, b: ExprId): true | null {
    const text = jsxString(this.a, a);
    const y = jsxString(this.b, b);
    if (!(text !== null && y !== null)) {
      if (this.check(this.a.isInBraces(a) === this.b.isInBraces(b), "the braces of the value of an attribute") === null) return null;
      return this.expr(a, b);
    }
    if (isSame(text, y)) return true;
    const to = Math.max(text.length - 1, 0);
    const content: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
    const content2 = pinned(replaceOwned(content, letters("&apos;"), letters("'")));
    const content3 = pinned(replaceOwned(content2.bytes(), letters("\r\n"), letters("\n")));
    const content4 = pinned(replaceOwned(content3.bytes(), letters("\r"), letters("\n")));
    const owned = pinned(replaceOwned(content4.bytes(), letters("&quot;"), letters('"')));
    // Allowed: different quotes, the escapes that they require, and different line breaks.
    const to2 = Math.max(y.length - 1, 0);
    const content5: Bytes = 1 <= to2 && to2 <= y.length ? cut(y, 1, to2) : NOTHING;
    const content6 = pinned(replaceOwned(content5, letters("&apos;"), letters("'")));
    const content7 = pinned(replaceOwned(content6.bytes(), letters("\r\n"), letters("\n")));
    const content8 = pinned(replaceOwned(content7.bytes(), letters("\r"), letters("\n")));
    const y2 = pinned(replaceOwned(content8.bytes(), letters("&quot;"), letters('"')));
    // Allowed: classes are sorted.
    return this.check(
      isSame(owned.bytes(), y2.bytes()) || (this.classesCanMove && hasSameWords(owned.bytes(), y2.bytes())),
      "the value of an attribute",
    );
  }

  /** Allowed: whitespace in JSX text and `{" "}` change. The words stay the same. */
  jsxChildren(this: Pinned<Walk>, a: Jsx, b: Jsx): true | null {
    const xs = pinned(JsxChildren.new(this.a, a));
    const ys = pinned(JsxChildren.new(this.b, b));
    for (;;) {
      const jsxChild = xs.iteratorNext();
      const ysJsxChild = ys.iteratorNext();
      if (jsxChild !== null && jsxChild.kind === JsxChildKind.Word && ysJsxChild !== null && ysJsxChild.kind === JsxChildKind.Word) {
        if (this.check(isSame(jsxChild.value, ysJsxChild.value), "a word of the text of an element") === null) {
          return null;
        }
      } else if (jsxChild !== null && jsxChild.kind === JsxChildKind.Node && ysJsxChild !== null && ysJsxChild.kind === JsxChildKind.Node) {
        const x = jsxChild.value;
        const y = ysJsxChild.value;
        if (this.check(this.a.isInBraces(x) === this.b.isInBraces(y), "the braces of a child of an element") === null) return null;
        if (this.expr(x, y) === null) {
          return null;
        }
      } else {
        if (jsxChild === null && ysJsxChild === null) return true;
        return this.differSomewhere("the children of an element");
      }
    }
  }

  typeList(this: Pinned<Walk>, a: IdList<TypeNodeId>, b: IdList<TypeNodeId>): true | null {
    "use inline";
    if (this.byId) return Walk.isSameList(a, b);
    return this.typeListInDepth(a, b);
  }

  typeListInDepth(this: Pinned<Walk>, a: IdList<TypeNodeId>, b: IdList<TypeNodeId>): true | null {
    const xs = this.a.idsOf(a);
    const ys = this.b.idsOf(b);
    if (this.check(xs.length === ys.length, "the number of types in a list") === null) return null;
    const count = Math.min(xs.length, ys.length);
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      if (this.ty(xs[i], ys[i]) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  ty(this: Pinned<Walk>, a: TypeNodeId, b: TypeNodeId): true | null {
    "use inline";
    if (this.byId) return Walk.isSameId(a, b);
    return this.tyInDepth(a, b);
  }

  tyInDepth(this: Pinned<Walk>, a: TypeNodeId, b: TypeNodeId): true | null {
    if (!(a < this.a.types.length && b < this.b.types.length)) {
      if (a >= this.a.types.length && b >= this.b.types.length) return true;
      return this.differSomewhere("a type is missing");
    }
    const type2 = this.a.types[a];
    const type3 = this.b.types[b];
    return this.at(this.typeKind([a, type2.kind], [b, type3.kind]), type2.pos, type3.pos);
  }

  typeKind(this: Pinned<Walk>, given: [TypeNodeId, TypeNodeKind], given2: [TypeNodeId, TypeNodeKind]): true | null {
    const [a, x] = given;
    const [b, y] = given2;
    let typeNodeId: TypeNodeId;
    let typeNodeId2: TypeNodeId;
    arm: {
      switch (x.kind) {
        case TypeNodeKindTag.Keyword:
          if (y.kind === TypeNodeKindTag.Keyword) {
            return this.check(x.value === y.value, "a type");
          }
          break;
        case TypeNodeKindTag.Ref:
          if (y.kind === TypeNodeKindTag.Ref) {
            const { name, args } = x;
            const { name: name2, args: args2 } = y;
            if (this.entityName(name, name2) === null) return null;
            return this.typeList(args, args2);
          }
          break;
        case TypeNodeKindTag.Error:
          if (y.kind === TypeNodeKindTag.Error) return true;
          break;
        case TypeNodeKindTag.UniqueSymbol:
          if (y.kind === TypeNodeKindTag.UniqueSymbol) return true;
          break;
        case TypeNodeKindTag.StringLit:
          if (y.kind === TypeNodeKindTag.StringLit) {
            if (this.atom(x.value, y.value, "a string") === null) return null;
            if (!(a < this.a.types.length && b < this.b.types.length)) {
              if (a >= this.a.types.length && b >= this.b.types.length) return true;
              return this.differSomewhere("a type is missing");
            }
            const type2 = this.a.types[a];
            const type3 = this.b.types[b];
            return this.check(
              isSameString(this.a.slice(type2.pos, type2.end), this.b.slice(type3.pos, type3.end)),
              "how a string is written",
            );
          }
          break;
        case TypeNodeKindTag.BoolLit:
          if (y.kind === TypeNodeKindTag.BoolLit) {
            return this.check(x.value === y.value, "a type");
          }
          break;
        case TypeNodeKindTag.NumberLit:
          if (y.kind === TypeNodeKindTag.NumberLit) {
            if (this.number(x.value, y.value) === null) return null;
            if (!(a < this.a.types.length && b < this.b.types.length)) {
              if (a >= this.a.types.length && b >= this.b.types.length) return true;
              return this.differSomewhere("a type is missing");
            }
            const type2 = this.a.types[a];
            const type3 = this.b.types[b];
            const text = this.a.slice(type2.pos, type2.end);
            const y2 = this.b.slice(type3.pos, type3.end);
            let same = isSame(text, y2);
            if (!same) {
              const all = pinned(new Buf());
              for (const item of text) {
                if (!(item !== ch("-") && !isAsciiBlank(item))) continue;
                all.push(item);
              }
              const buf = pinned(new Buf());
              for (const item of y2) {
                if (!(item !== ch("-") && !isAsciiBlank(item))) continue;
                buf.push(item);
              }
              same = isSameNumber(all.bytes(), buf.bytes());
            }
            return this.check(same, "how a number is written");
          }
          break;
        case TypeNodeKindTag.BigIntLit:
          if (y.kind === TypeNodeKindTag.BigIntLit) {
            const { text, negative } = x;
            const text2 = y.text;
            if (this.check(negative === y.negative, "the sign of a bigint") === null) return null;
            return this.bigint(text, text2);
          }
          break;
        case TypeNodeKindTag.Heritage:
          if (y.kind === TypeNodeKindTag.Heritage) {
            const { expr, args } = x;
            const { expr: expr2, args: args2 } = y;
            if (this.expr(expr, expr2) === null) return null;
            return this.typeList(args, args2);
          }
          break;
        case TypeNodeKindTag.Template:
          if (y.kind === TypeNodeKindTag.Template) {
            const { types, texts } = x;
            const { types: types2, texts: texts2 } = y;
            if (this.typeList(types, types2) === null) return null;
            const xs = this.a.idsOf(texts);
            const ys = this.b.idsOf(texts2);
            if (this.check(xs.length === ys.length, "the text of a template") === null) return null;
            const count = Math.min(xs.length, ys.length);
            let found: boolean = true;
            for (let i = 0; i < count; i++) {
              if (this.atom(xs[i], ys[i], "the text of a template") === null) {
                found = false;
                break;
              }
            }
            return found ? true : null;
          }
          break;
        case TypeNodeKindTag.Array:
          if (y.kind === TypeNodeKindTag.Array) {
            const x2 = x.value;
            const y2 = y.value;
            typeNodeId = x2;
            typeNodeId2 = y2;
            break arm;
          }
          break;
        case TypeNodeKindTag.Keyof:
          if (y.kind === TypeNodeKindTag.Keyof) {
            const x2 = x.value;
            const y2 = y.value;
            typeNodeId = x2;
            typeNodeId2 = y2;
            break arm;
          }
          break;
        case TypeNodeKindTag.Readonly:
          if (y.kind === TypeNodeKindTag.Readonly) {
            const x2 = x.value;
            const y2 = y.value;
            typeNodeId = x2;
            typeNodeId2 = y2;
            break arm;
          }
          break;
        case TypeNodeKindTag.Unique:
          if (y.kind === TypeNodeKindTag.Unique) {
            const x2 = x.value;
            const y2 = y.value;
            typeNodeId = x2;
            typeNodeId2 = y2;
            break arm;
          }
          break;
        case TypeNodeKindTag.Tuple:
          if (y.kind === TypeNodeKindTag.Tuple) {
            const x2 = x.value;
            const y2 = y.value;
            if (this.hasStackLeft() === null) return null;
            if (this.check(x2.len === y2.len, "the number of elements of a tuple") === null) return null;
            const from = x2.start;
            const end = (x2.start + x2.len) >>> 0;
            const fromStart = y2.start;
            const end2 = (y2.start + y2.len) >>> 0;
            const count = Math.min(end - from, end2 - fromStart);
            for (let i = 0; i < count; i++) {
              const e = tupleElemIdFrom(from + i);
              const g = tupleElemIdFrom(fromStart + i);
              if (!(e < this.a.tupleElems.length && g < this.b.tupleElems.length)) {
                if (e >= this.a.tupleElems.length && g >= this.b.tupleElems.length) return true;
                return this.differSomewhere("an element of a tuple is missing");
              }
              const tupleElem = this.a.tupleElems[e];
              const tupleElem2 = this.b.tupleElems[g];
              const x = this.check(
                tupleElem.memberType === tupleElem2.memberType &&
                  tupleElem.optional === tupleElem2.optional &&
                  tupleElem.rest === tupleElem2.rest &&
                  tupleElem.hasDots === tupleElem2.hasDots &&
                  (tupleElem.written === tupleElem.ty) === (tupleElem2.written === tupleElem2.ty),
                "the form of an element of a tuple",
              );
              if (x === null) return null;
              if (this.atom(tupleElem.name, tupleElem2.name, "the name of an element of a tuple") === null) return null;
              if (this.ty(tupleElem.written, tupleElem2.written) === null) return null;
            }
            return true;
          }
          break;
        case TypeNodeKindTag.Union:
          if (y.kind === TypeNodeKindTag.Union) {
            const p = x.value;
            const q = y.value;
            if (p.len === q.len) {
              if (this.hasStackLeft() === null) return null;
              return this.typeList(p, q);
            }
          }
          break;
        case TypeNodeKindTag.Intersection:
          if (y.kind === TypeNodeKindTag.Intersection) {
            const p = x.value;
            const q = y.value;
            if ((p.len as usize) === q.len) {
              if (this.hasStackLeft() === null) return null;
              return this.typeList(p, q);
            }
          }
          break;
        case TypeNodeKindTag.Fn:
          if (y.kind === TypeNodeKindTag.Fn) {
            const x2 = x.value;
            const y2 = y.value;
            if (this.hasStackLeft() === null) return null;
            return this.func(x2, y2);
          }
          break;
        case TypeNodeKindTag.Object:
          if (y.kind === TypeNodeKindTag.Object) {
            const x2 = x.value;
            const y2 = y.value;
            if (this.hasStackLeft() === null) return null;
            return this.members(x2, y2);
          }
          break;
        case TypeNodeKindTag.Cond:
          if (y.kind === TypeNodeKindTag.Cond) {
            const { check_, extends_, yes, no } = x;
            const { check_: check, extends_: extends2, yes: yes2, no: no2 } = y;
            if (this.hasStackLeft() === null) return null;
            if (this.ty(check_, check) === null) return null;
            if (this.ty(extends_, extends2) === null) return null;
            if (this.ty(yes, yes2) === null) return null;
            return this.ty(no, no2);
          }
          break;
        case TypeNodeKindTag.Infer:
          if (y.kind === TypeNodeKindTag.Infer) {
            return this.typeParam(x.value, y.value);
          }
          break;
        case TypeNodeKindTag.Mapped:
          if (y.kind === TypeNodeKindTag.Mapped) {
            const x2 = x.value;
            const y2 = y.value;
            if (!(x2 < this.a.mapped.length && y2 < this.b.mapped.length)) {
              if (x2 >= this.a.mapped.length && y2 >= this.b.mapped.length) return true;
              return this.differSomewhere("a mapped type is missing");
            }
            const i = this.a.mapped[x2];
            const j = this.b.mapped[y2];
            const x3 = this.check(
              i.readonly === j.readonly &&
                i.optional === j.optional &&
                i.isReadonlyWithPlus === j.isReadonlyWithPlus &&
                i.isOptionalWithPlus === j.isOptionalWithPlus,
              "the modifiers of a mapped type",
            );
            if (x3 === null) return null;
            if (this.typeParam(i.param, j.param) === null) return null;
            if (this.ty(i.nameTy, j.nameTy) === null) return null;
            if (this.ty(i.ty, j.ty) === null) return null;
            return this.members(i.members, j.members);
          }
          break;
        case TypeNodeKindTag.IndexedAccess:
          if (y.kind === TypeNodeKindTag.IndexedAccess) {
            const { obj, index } = x;
            const { obj: obj2, index: index2 } = y;
            if (this.hasStackLeft() === null) return null;
            if (this.ty(obj, obj2) === null) return null;
            return this.ty(index, index2);
          }
          break;
        case TypeNodeKindTag.JSDoc:
          if (y.kind === TypeNodeKindTag.JSDoc) {
            const { ty, what: kind, isPostfix } = x;
            const { ty: ty2, what: kind2, isPostfix: isPostfix2 } = y;
            if (this.check(kind === kind2 && isPostfix === isPostfix2, "the kind of a type") === null) return null;
            if (this.hasStackLeft() === null) return null;
            return this.ty(ty, ty2);
          }
          break;
        case TypeNodeKindTag.Typeof:
          if (y.kind === TypeNodeKindTag.Typeof) {
            const { args, hasTypeArguments, expr } = x;
            const { args: args2, hasTypeArguments: hasTypeArguments22, expr: expr2 } = y;
            if (this.check(hasTypeArguments === hasTypeArguments22, "the type arguments of `typeof`") === null) return null;
            if (this.typeList(args, args2) === null) return null;
            return this.expr(expr, expr2);
          }
          break;
        case TypeNodeKindTag.Import:
          if (y.kind === TypeNodeKindTag.Import) {
            const { spec, name, args, isTypeof: isTypeof2, mode, attributes } = x;
            const { spec: spec2, name: name2, args: args2, isTypeof: isTypeof22, mode: mode2, attributes: attributes2 } = y;
            if (this.check(isTypeof2 === isTypeof22 && mode === mode2 && attributes === attributes2, "the form of an import type") === null)
              return null;
            if (this.atom(spec, spec2, "a module specifier") === null) return null;
            if (this.entityName(name, name2) === null) return null;
            return this.typeList(args, args2);
          }
          break;
        case TypeNodeKindTag.Predicate:
          if (y.kind === TypeNodeKindTag.Predicate) {
            const { param, ty, asserts } = x;
            const { param: param2, ty: ty2 } = y;
            if (this.check(asserts === y.asserts, "`asserts`") === null) return null;
            if (this.atom(param, param2, "the name in a type predicate") === null) return null;
            return this.ty(ty, ty2);
          }
          break;
      }
      // Allowed: the `|` or `&` before a single type is dropped.
      const inner = this.a.withoutLoneOperator(a);
      const inner2 = this.b.withoutLoneOperator(b);
      if (this.byId || (inner === a && inner2 === b)) return this.differSomewhere("the kind of a type");
      return this.ty(inner, inner2);
    }
    if (this.hasStackLeft() === null) return null;
    return this.ty(typeNodeId, typeNodeId2);
  }
}

/** True if `a` and `b` contain the same set of words, regardless of order and repetition. */
function hasSameWords(a: Bytes, b: Bytes): boolean {
  "use cold";
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(
    a,
    a2 => {
      return isAsciiBlank(a2);
    },
    false,
  );
  const words = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    if (next.length === 0) continue;
    words.push(Buf.of(next));
  }
  sortSlice_VecU8(words.all());
  words.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const iterator2: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(
    b,
    a => {
      return isAsciiBlank(a);
    },
    false,
  );
  const words2 = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator2.next_2(); next !== null; next = iterator2.next_2()) {
    if (next.length === 0) continue;
    words2.push(Buf.of(next));
  }
  sortSlice_VecU8(words2.all());
  words2.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return isSameList<Pinned<Buf>>(words.all(), words2.all(), (x, y) => isSame(x.bytes(), y.bytes()));
}

/**
 * Checks that `after`, the result of formatting `before` with `options`, is the same program. `file` is
 * `before`.
 */
export function compare(
  file: File,
  before: Pinned<Program>,
  after: Pinned<Program>,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
): void {
  if (after.hasSyntaxErrors) {
    const at = after.diagnostics.length > 0 ? after.diagnostics[0].start : 0;
    throw new ThrownVerifyDifference(Difference.new("a syntax error", [before.text, 0], [after.text, at]));
  }
  const sortImports = options.sortImports;
  const importsCanMove = sortImports !== null && sortImports.isAppliedByFormat();
  const classesCanMove = options.tailwind !== null;
  scratch.atoms.length = 0;
  scratch.operands[0].length = 0;
  scratch.operands[1].length = 0;
  scratch.imports[0].length = 0;
  scratch.imports[1].length = 0;
  const stack = init();
  const byId = pinned(
    new Walk(
      /* byId */ true,
      /* a */ before,
      /* b */ after,
      /* before */ file,
      scratch,
      stack,
      importsCanMove,
      classesCanMove,
      /* difference */ null,
    ),
  );
  const isSameById = !importsCanMove && (byId.program() !== null ? byId.allNodes() : null) !== null;
  const walk = pinned(
    new Walk(
      /* byId */ false,
      /* a */ before,
      /* b */ after,
      /* before */ file,
      scratch,
      stack,
      importsCanMove,
      classesCanMove,
      /* difference */ null,
    ),
  );
  if ((isSameById || walk.program()) !== null) {
    verifyCommentsCompare(file, [before.text, before.comments], [after.text, after.comments], options.jsdoc !== null);
    return;
  }
  const [what, atBefore, atAfter]: [string, u32, u32] = walk.difference ?? ["the programs differ", 0, 0];
  throw new ThrownVerifyDifference(Difference.new(what, [before.text, atBefore], [after.text, atAfter]));
}

function word(text: Bytes): Bytes {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!(isAsciiAlphanumeric(item) || item === ch("_"))) break;
    count++;
  }
  return count <= text.length ? cut(text, 0, count) : NOTHING;
}

const FIXED_KEYWORDS: Flags = FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC | FLAGS_ACCESSOR;

/** Takes the reorderable keywords at the start of `list`. */
function takeKeywords(list: Ref<Lasting<Modifier[]>>): Flags {
  let all: Flags = 0;
  while (list.value.length >= 1 && list.value[0].kind.kind === ModifierKindTag.Keyword) {
    const keyword = getValueOfModifierKind(list.value[0].kind);
    const rest = subarray(list.value, 1);
    if ((keyword & FIXED_KEYWORDS) !== 0) break;
    all = (all | keyword) >>> 0;
    list.value = rest;
  }
  return all;
}

const TRAILING_COMMA_NOT_ALLOWED: u32 = 1009;

function keyword(text: Bytes): Bytes {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!isAsciiLetter(item)) break;
    count++;
  }
  return count <= text.length ? cut(text, 0, count) : NOTHING;
}

/**
 * True if two keys that aren't plain identifiers are written the same way. Each is given as a program and a
 * position.
 */
function isLiteralNameSame(a: [Pinned<Program>, u32], b: [Pinned<Program>, u32]): boolean {
  // `["a"]`
  const [program, at] = a;
  const other = a[0].from(at < program.text.length && program.text[at] === ch("[") ? skipTrivia(program.text, (at + 1) >>> 0) : at);
  const [program2, at2] = b;
  const y = b[0].from(at2 < program2.text.length && program2.text[at2] === ch("[") ? skipTrivia(program2.text, (at2 + 1) >>> 0) : at2);
  const string_ = stringAtStart(other);
  const y2 = stringAtStart(y);
  if (string_ !== null && y2 !== null) return isSameString(string_, y2);
  if (string_ !== null && y2 === null) {
    const to = string_.length - 1;
    const content: Bytes = 1 <= to && to <= string_.length ? cut(string_, 1, to) : NOTHING;
    const number = numberAtStart(y);
    if (number !== null) {
      return isSame(content, cowDeref_U8s(formatTrimmedNumber(number)));
    }
    const rest = stripPrefixBytes(y, content);
    return (
      rest !== null &&
      !(rest.length > 0 && holdsFor(rest[0], it => isAsciiAlphanumeric(it) || it === 95 || it === 36 || it === 46 || !isAsciiCode(it)))
    );
  }
  if (string_ === null && y2 !== null) {
    // True if `string`'s content equals the unquoted `other`. Allowed: `.5` becomes `"0.5"`.
    const to = y2.length - 1;
    const content: Bytes = 1 <= to && to <= y2.length ? cut(y2, 1, to) : NOTHING;
    const number = numberAtStart(other);
    if (number !== null) {
      return isSame(content, cowDeref_U8s(formatTrimmedNumber(number)));
    }
    const rest = stripPrefixBytes(other, content);
    return (
      rest !== null &&
      !(rest.length > 0 && holdsFor(rest[0], it => isAsciiAlphanumeric(it) || it === 95 || it === 36 || it === 46 || !isAsciiCode(it)))
    );
  }
  const otherNumberAtStart = numberAtStart(other);
  const y3 = numberAtStart(y);
  if (otherNumberAtStart !== null && y3 !== null) return isSameNumber(otherNumberAtStart, y3);
  return true;
}

/**
 * Everything that's compared about the import `id`, serialized so that the order of its names doesn't
 * matter. Its attributes aren't serialized and are returned alongside.
 */
function importAsText(program: Pinned<Program>, id: u32): [Pinned<Buf>, [u32, ExprId] | null] {
  const out = pinned(new Buf());
  const stmt = id < program.stmts.length ? program.stmts[id] : null;
  if (!(stmt !== null && stmt.kind.kind === StmtKindTag.Import)) return [out, null];
  const import_ = stmt.kind.value;
  const { start, loc } = stmt;
  if (import_ >= program.imports.length) return [out, null];
  const programImport = program.imports[import_];
  const { spec: atom, default_: atom2, namespace: atom3 } = programImport;
  const all: Lasting<Bytes[]> = [
    atomIsNone(atom) ? letters("\u0001") : program.atoms.bytes(atom),
    atomIsNone(atom2) ? letters("\u0001") : program.atoms.bytes(atom2),
    atomIsNone(atom3) ? letters("\u0001") : program.atoms.bytes(atom3),
  ];
  for (const part of all) {
    out.add(part);
    out.push(0);
  }
  out.pushAll(bitOf(programImport.typeOnly), bitOf(programImport.isDeferred), programImport.mode);
  const [from, to]: [usize, usize] = programImport.named.range();
  const importSpecs: Lasting<ImportSpec[]> = from <= to && to <= program.importSpecs.length ? subarray(program.importSpecs, from, to) : [];
  const names = pinned(new Vec<Pinned<Buf>>());
  names.reserve(importSpecs.length);
  for (const importSpec of importSpecs) {
    const { imported: atom, local: atom2 } = importSpec;
    names.push(
      concat(
        atomIsNone(atom) ? letters("\u0001") : program.atoms.bytes(atom),
        letters("\u0000"),
        atomIsNone(atom2) ? letters("\u0001") : program.atoms.bytes(atom2),
        letters("\u0000"),
        oneByte(bitOf(importSpec.typeOnly)),
      ),
    );
  }
  sortSlice_VecU8(names.all());
  const buf = pinned(new Buf());
  for (const name of names.all()) {
    buf.add(name.bytes());
  }
  out.add(buf.bytes());
  const found =
    program.importAttributes.find(([x]) => {
      return x >= start && x < loc.end;
    }) ?? null;
  return [out, found ?? null];
}

/** The source of string `e`, if it isn't in braces: JSX text, or an attribute value with its quotes. */
function jsxString(program: Pinned<Program>, e: ExprId): Bytes | null {
  const expr = e < program.exprs.length ? program.exprs[e] : null;
  if (expr !== null && expr.kind.kind === ExprKindTag.String) {
    const { pos, end } = expr;
    if (!program.isInBraces(e)) return program.slice(pos, end);
  }
  return null;
}

/** The string literal at the start of `text`, with its quotes. */
function stringAtStart(text: Bytes): Bytes | null {
  if (text.length === 0) return null;
  const it = text[0];
  const quote = it === 34 || it === 39 ? text[0] : null;
  if (quote === null) return null;
  let len: usize = 1;
  for (;;) {
    if (len >= text.length) break;
    const byte = text[len];
    len += byte === ch("\\") ? 2 : 1;
    if (byte === quote) return len <= text.length ? cut(text, 0, len) : null;
  }
  return null;
}

/** The number at the start of `text`. */
function numberAtStart(text: Bytes): Bytes | null {
  if (text.length === 0) return null;
  const it = text[0];
  const x = isAsciiDigit(it) || it === ch(".") ? text[0] : null;
  if (x === null) return null;
  const isHexadecimal = text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X"));
  let count = 0;
  for (let item = 0; item < text.length; item++) {
    const byte = text[item];
    const holds =
      isAsciiAlphanumeric(byte) ||
      byte === 46 ||
      byte === 95 ||
      ((byte === 43 || byte === 45) &&
        !isHexadecimal &&
        holdsFor(wrappingSub(item, 1), at => at < text.length && (text[at] === 101 || text[at] === 69)));
    if (!holds) break;
    count++;
  }
  return count <= text.length ? cut(text, 0, count) : null;
}

/**
 * True if two strings, given with their quotes, are written the same way. Allowed: different quotes, a `\`
 * before a quote, and a different line break after a `\`.
 */
function isSameString(a: Bytes, b: Bytes): boolean {
  "use inline";
  return isSame(a, b) || isSameStringIgnoringQuotes(a, b);
}

function isSameStringIgnoringQuotes(a: Bytes, b: Bytes): boolean {
  const content2 = isSameStringIgnoringQuotesContent(a);
  const y = isSameStringIgnoringQuotesContent(b);
  if (content2 !== null && y !== null) {
    if (isSame(content2, y)) return true;
    const buffer = pinned(withoutQuoteEscapes(content2));
    const buffer2 = pinned(withoutQuoteEscapes(y));
    return isSame(buffer.bytes(), buffer2.bytes());
  }
  if (content2 === null && y === null) {
    // A name in JSX. Allowed: `a : b` becomes `a:b`.
    const all = pinned(new Buf());
    for (const item of a) {
      if (isAsciiBlank(item)) continue;
      all.push(item);
    }
    const buf = pinned(new Buf());
    for (const item of b) {
      if (isAsciiBlank(item)) continue;
      buf.push(item);
    }
    return isSame(all.bytes(), buf.bytes());
  }
  return false;
}

function isSameStringIgnoringQuotesContent(text: Bytes): Bytes | null {
  if (
    text.length >= 2 &&
    (text[0] === ch('"') || text[0] === ch("'")) &&
    (text[text.length - 1] === ch('"') || text[text.length - 1] === ch("'"))
  ) {
    const content = cut(text, 1, text.length - 1);
    return content;
  }
  return null;
}

function withoutQuoteEscapes(content: Bytes): Buf {
  const out = pinned(new Buf(content.length));
  let bytes = content;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    if (!(
      (byte === ch("\\") && bytes.length > 0 && (bytes[0] === ch('"') || bytes[0] === ch("'"))) ||
      (byte === 13 && bytes.length > 0 && bytes[0] === 10)
    )) {
      if (byte === ch("\\") && bytes.length > 0) {
        const next = bytes[0];
        if (next !== 13) {
          out.pushAll(byte, next);
          if (bytes.length > 0) bytes = cut(bytes, 1);
          continue;
        }
      }
      if (byte === 13) {
        out.push(10);
      } else {
        out.push(byte);
      }
    }
  }
  return out.moved();
}

/**
 * True if two numbers are written the same way. Allowed: the formatter's number normalization: `0XAB`,
 * `1.0`, `.5`, `1E5`.
 */
function isSameNumber(a: Bytes, b: Bytes): boolean {
  "use inline";
  if (isSame(a, b)) return true;
  const self = formatTrimmedNumber(a);
  const other = formatTrimmedNumber(b);
  return isSame(cowDeref_U8s(self), cowDeref_U8s(other));
}

/** Allowed: see `Walk::name_kind`. */
function withoutNameKind(flags: Flags): Flags {
  "use inline";
  return (flags & ~(FLAGS_LITERAL_NAME | FLAGS_STRING_NAME)) >>> 0;
}

/** Allowed: `"constructor"() {}` in a class becomes `constructor() {}`, which means the same. */
function functionKind(function_: Func): FnKind {
  "use inline";
  const kind = function_.kind;
  if (kind === FnKind.Method && function_.name === constructor && (function_.flags & NON_CONSTRUCTOR_FLAGS) === 0)
    return FnKind.Constructor;
  return kind;
}

const NON_CONSTRUCTOR_FLAGS: Flags = FLAGS_STATIC | FLAGS_COMPUTED_NAME | FLAGS_ASYNC | FLAGS_GENERATOR;

const enum JsxChildKind {
  /** A run of non-whitespace in JSX text. */
  Word,
  /** An element or a `{..}` expression. */
  Node,
}
type JsxChild = { readonly kind: JsxChildKind.Word; readonly value: Bytes } | { readonly kind: JsxChildKind.Node; readonly value: ExprId };

/** An element's children, without the whitespace between them. */
class JsxChildren implements Value {
  constructor(
    public program: Pinned<Program>,
    public children: Lasting<u32[]>,
    /** The rest of the text that's being split into words. */
    public text: Bytes,
    /** The child after that text. */
    public next: ExprId | null,
    /** The end of the last child, and the start of the closing tag. */
    public rest: [u32, u32],
  ) {}

  static new(program: Pinned<Program>, element: Jsx): JsxChildren {
    return new JsxChildren(
      program,
      program.idsOf(element.children),
      OF_TEXT_TABLE,
      /* next */ null,
      /* rest */ [element.openingEnd, element.closePos === 0xffffffff ? element.openingEnd : element.closePos],
    );
  }

  iteratorNext(this: Pinned<JsxChildren>): JsxChild | null {
    for (;;) {
      this.text = trimAsciiStart(this.text);
      if (this.text.length !== 0) {
        const all = this.text;
        let count = 0;
        for (const item of all) {
          if (isAsciiBlank(item)) break;
          count++;
        }
        const word = cut(this.text, 0, count);
        const rest = cut(this.text, count);
        this.text = rest;
        return { kind: JsxChildKind.Word, value: word };
      }
      const child = this.next;
      this.next = null as u32 | null;
      if (child === null) {
        // The parser drops text from the children if it's all whitespace and contains a line break.
        // It counts a no-break space as whitespace.
        const left = this.children;
        if (left.length > 0) this.children = subarray(left, 1);
        const next = left.length > 0 ? left[0] : null;
        let span: [u32, u32];
        if (next !== null) {
          const at = searchBy(this.program.jsxExpressions, x => {
            return orderOf(x[0], next);
          });
          if (!(at instanceof ThrownUsize)) {
            if (at < this.program.jsxExpressions.length) {
              const it = this.program.jsxExpressions[at];
              span = [it[1], it[2]];
            } else {
              span = [0, 0];
            }
          } else {
            if (next < this.program.exprs.length) {
              const it = this.program.exprs[next];
              span = [it.pos, it.end];
            } else {
              span = [0, 0];
            }
          }
        } else if (next === null && this.rest[0] < this.rest[1]) {
          span = [this.rest[1], this.rest[1]];
        } else {
          return null;
        }
        this.text = this.program.slice(this.rest[0], span[0]);
        this.next = next;
        this.rest = [span[1], this.rest[1]];
        continue;
      }
      const expr = child < this.program.exprs.length ? this.program.exprs[child] : null;
      if (expr !== null && expr.kind.kind === ExprKindTag.JsxText) {
        const { pos, end } = expr;
        this.text = this.program.slice(pos, end);
      } else if (expr !== null && expr.kind.kind === ExprKindTag.String) {
        const value = expr.kind.value;
        const { pos, end } = expr;
        const isInBraces = this.program.isInBraces(child);
        if (!isInBraces) {
          this.text = this.program.slice(pos, end);
        } else if (!(isInBraces && end === (pos + 3) >>> 0 && isText(this.program.atoms.bytes(value), " "))) {
          return { kind: JsxChildKind.Node, value: child };
        }
      } else {
        return { kind: JsxChildKind.Node, value: child };
      }
    }
  }
}
