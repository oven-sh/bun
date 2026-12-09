"use on demand";
"use among threads";
import { Ref, holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize, allFrom } from "../../../../rust/lists.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { Vec, chunkByList, filled, mappedList, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, rawEquals, subarray } from "dough";
import { ModuleObjectOwner, ModuleObjectUseKind, type ResolvedBuiltins } from "../../builtins/resolve.ts";
import { Quiet } from "../../known-helpers/quiet.ts";
import { parsedSource } from "../../load/sources.ts";
import { type CommonJsInput, findArgumentsOfAssign, findLiteralExportedUnderName, findPartsOfObject } from "../commonjs-exports.ts";
import { CallReader } from "./helper-calls.ts";
import { type InlineStar, InlineStarInput, findInlineStars } from "./inline-star.ts";
import { FileText } from "../order.ts";
import { type ModuleRef, ModuleRefKind } from "../plan.ts";
import type { InnerModule } from "../wrapped.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { boolAndU32AndReverseU32AndU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { type Interner, type SemaAtom, esModule } from "../../../sema/atom.ts";
import {
  AssignmentTargetKind,
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  type SymbolId,
  getValueOfParent,
  scopeIdIsSome,
  symbolIdCmp,
} from "../../../sema/bind/index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingTag,
  CodeUnitKind,
  CommonJsVariable,
  equalsBinding,
} from "../../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../../sema/file-analysis.ts";
import { type Constant, ConstantKind, FoldedValueKind, equalsConstant } from "../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type PropId,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  type StmtId,
  StmtKindTag,
  UnOp,
  callIdCmp,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  stmtIdSome,
} from "../../../sema/hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../../sema/hir/runtime-syntax.ts";
import { ImportSiteKindTag, importSiteKindCall } from "../../../sema/import-sites.ts";
import { redeclaresWhatWrapperHandsIn } from "../../../sema/import-sites/wrapper-variables.ts";
import { type FileInInArena, NodeDataKind } from "../../../sema/node.ts";
import type { FileId } from "../../../sema/program.ts";
import { filesAnalysis } from "../../../sema/program/code-graph.ts";
import {
  sharedSortUnstable,
  sharedSortUnstable3,
  sharedSortUnstable5,
  sharedSortUnstable6,
  sharedSortUnstableByKey,
} from "../../../sema/util.ts";

class ToMarkerOfExportsSummary extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<ExportsSummary>) {
    super();
  }

  get(): boolean | null {
    return this.it.marker;
  }

  set(x: boolean | null): void {
    this.it.marker = x;
  }
}

export const enum StoredNameKind {
  Value,
  Getter,
  AllOf,
}
export type StoredName =
  | { readonly kind: StoredNameKind.Value; readonly name: SemaAtom; readonly statement: StmtId; readonly value: ExprId }
  | {
      readonly kind: StoredNameKind.Getter;
      readonly name: SemaAtom;
      readonly statement: StmtId;
      readonly getter: ExprId;
      readonly isEnumerable: boolean;
    }
  | { readonly kind: StoredNameKind.AllOf; readonly statement: StmtId };

export function storedNameName(self: StoredName): SemaAtom | null {
  "use inline";
  if (self.kind === StoredNameKind.Value || self.kind === StoredNameKind.Getter) return self.name;
  return null;
}

export function storedNameStatement(self: StoredName): StmtId {
  return self.statement;
}

export class ExportsSummary implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<StoredName>>>,
    public marker: boolean | null,
    public objectEscapes: boolean,
    public moduleObjectEscapes: boolean,
    public replacedBy: ExprId | null,
    readonly namesReadByOwnText: Inline<Pinned<Vec<SemaAtom>>>,
    public namesExportsOfFile: boolean,
  ) {}

  moved(): ExportsSummary {
    return new ExportsSummary(
      this.names.moved(),
      this.marker,
      this.objectEscapes,
      this.moduleObjectEscapes,
      this.replacedBy,
      this.namesReadByOwnText.moved(),
      this.namesExportsOfFile,
    );
  }

  static withRoomFor(mentions: usize): Pinned<ExportsSummary> {
    "use inline";
    return new ExportsSummary(
      /* names */ roomy<StoredName>(mentions),
      /* marker */ false,
      /* objectEscapes */ false,
      /* moduleObjectEscapes */ false,
      /* replacedBy */ null,
      /* namesReadByOwnText */ new Vec<u32>(),
      /* namesExportsOfFile */ false,
    );
  }

  static ofUnknownText(): Pinned<ExportsSummary> {
    const base = ExportsSummary.withRoomFor(0);
    return new ExportsSummary(
      base.names.moved(),
      /* marker */ null,
      /* objectEscapes */ true,
      /* moduleObjectEscapes */ true,
      base.replacedBy,
      base.namesReadByOwnText.moved(),
      base.namesExportsOfFile,
    );
  }
}

const enum Mention {
  ExportsName,
  ModuleExports,
  AnotherSpelling,
}

const enum TextNodeKind {
  Expression,
  Statement,
}
type TextNode =
  { readonly kind: TextNodeKind.Expression; readonly value: ExprId } | { readonly kind: TextNodeKind.Statement; readonly value: StmtId };

const enum OwnerOfThisKind {
  Body,
  Function,
  Other,
}
type OwnerOfThis =
  | { readonly kind: OwnerOfThisKind.Body }
  | { readonly kind: OwnerOfThisKind.Function; readonly value: FnId }
  | { readonly kind: OwnerOfThisKind.Other };

const enum OriginKind {
  Store,
  Literal,
  Call,
}

class Origin implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly kind: OriginKind,
  ) {}
}

class Replacement implements Value {
  constructor(
    readonly node: ExprId,
    readonly value: ExprId,
    readonly statement: StmtId,
    readonly isWholeStatement: boolean,
  ) {}
}

class Assignment implements Value {
  constructor(
    readonly assignment: ExprId,
    readonly value: ExprId,
  ) {}
}

function isCallThatRunsNothing(given: CallId): boolean {
  return false;
}

class SummaryWalk implements Value {
  constructor(
    readonly input: Pinned<CommonJsInput>,
    readonly file: FileId,
    readonly inner: Pinned<InnerModule> | null,
    readonly summary: Inline<Pinned<ExportsSummary>>,
    readonly atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly text: Inline<Pinned<FileText>>,
    readonly isHalf: boolean,
    readonly origins: Inline<Pinned<Vec<Origin>>>,
    public replacement: Replacement | null,
    public replacementCount: u32,
    public renamesExports: boolean,
    public mentionsOriginalExports: boolean,
    readonly understoodCalls: Inline<Pinned<Vec<CallId>>>,
    readonly inlineStars: Inline<Pinned<Vec<Pinned<InlineStar>>>>,
    readonly methodsWithSuper: Inline<Pinned<Vec<FnId>>>,
    public firstReturn: u32 | null,
    public endOfHead: u32 | null,
    public firstLoadInCallback: u32,
    public endOfHeadWithDefinitions: u32,
  ) {}

  lookAtCall(this: Pinned<SummaryWalk>, statement: StmtId, call: ExprId): boolean {
    const bind = this.input.bind;
    const file = this.file;
    if (this.summary.objectEscapes) return false;
    const source = parsedSource(bind.files, file);
    if (source === null) return false;
    const count = this.summary.names.length;
    const marker = this.summary.marker;
    const reader = pinned(
      new CallReader(
        bind.files,
        file,
        bind.files.hir(file),
        bind.files.bound(file),
        filesAnalysis(bind.files, file),
        source.builtins,
        bind,
        bind.knownHelpers,
        this.input.modules.wrapped,
        this.inner,
        statement,
        this.summary.names,
        new ToMarkerOfExportsSummary(this.summary),
      ),
    );
    const isUnderstood = reader.readCall(call) !== null;
    if (!isUnderstood) {
      this.summary.names.truncate(count);
      this.summary.marker = marker;
    }
    return isUnderstood;
  }

  static new(
    input: Pinned<CommonJsInput>,
    file: FileId,
    inner: Pinned<InnerModule> | null,
    builtins: Pinned<ResolvedBuiltins>,
    mentions: usize,
  ): Pinned<SummaryWalk> {
    const files = input.bind.files;
    const bound = files.bound(file);
    const module: ModuleRef =
      inner !== null ? { kind: ModuleRefKind.Inner, file, callback: inner.callback } : { kind: ModuleRefKind.File, value: file };
    return new SummaryWalk(
      input,
      file,
      inner,
      ExportsSummary.withRoomFor(mentions).moved(),
      files.atoms,
      files.hir(file),
      bound,
      filesAnalysis(files, file),
      builtins,
      FileText.new(files, input.modules.wrapped, file).moved(),
      input.half(module),
      /* origins */ roomy<Origin>(mentions),
      /* replacement */ null,
      /* replacementCount */ 0,
      /* renamesExports */ false,
      /* mentionsOriginalExports */ false,
      /* understoodCalls */ new Vec<u32>(),
      inner !== null
        ? new Vec<Pinned<InlineStar>>()
        : findInlineStars(new InlineStarInput(file, files.atoms, files.hir(file), bound, builtins, input.bind.knownHelpers)),
      /* methodsWithSuper */ new Vec<u32>(),
      /* firstReturn */ null,
      /* endOfHead */ null,
      /* firstLoadInCallback */ 0xffffffff,
      /* endOfHeadWithDefinitions */ 0,
    );
  }

  quiet(this: Pinned<SummaryWalk>): Quiet {
    "use inline";
    return new Quiet(
      this.atoms,
      this.hir,
      this.bound,
      this.analysis.decisions,
      this.builtins,
      /* allowsReadsOfOpenGlobals */ false,
      isCallThatRunsNothing,
    );
  }

  findEndOfHead(this: Pinned<SummaryWalk>, quiet: Quiet): u32 {
    const inner = this.inner;
    if (inner === null) return quiet.findEndOfHead();
    const body = this.hir.fns[inner.callback].body;
    if (body.kind === FnBodyKind.Block) {
      const statements = body.value;
      if (!this.summary.namesExportsOfFile) return quiet.findEndOfHeadIn(statements);
    }
    return 0;
  }

  getEndOfHead(this: Pinned<SummaryWalk>): u32 {
    return (this.endOfHead ??= this.findEndOfHead(this.quiet()));
  }

  getFirstReturn(this: Pinned<SummaryWalk>): u32 {
    if (this.firstReturn === null) {
      const f = (): u32 => {
        const bound = this.bound;
        const decisions = this.analysis.decisions;
        const inner = this.inner;
        if (inner !== null) {
          const range = bound.fns[inner.callback].returns.range();
          const all = bound.ids;
          const [from, to] = range;
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (let i = from; i < to; i++) {
            const item = stmtIdFrom(all[i]);
            if (decisions.isDeadStmt(item)) continue;
            const start = this.hir.stmts[item].start;
            if (top === null || orderOf(start, top) < 0) {
              best = start;
              top = start;
            }
          }
          return best ?? 0xffffffff;
        }
        const all = this.hir.stmts;
        const count = all.length;
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (let i = 0; i < count; i++) {
          const statement = all[i];
          const scope = bound.scopeOfStmt(i);
          if (!(
            statement.kind.kind === StmtKindTag.Return &&
            !decisions.isDeadStmt(i) &&
            scopeIdIsSome(scope) &&
            bound.codeUnit(scope).kind === CodeUnitKind.File
          ))
            continue;
          const key = statement.start;
          if (top === null || orderOf(key, top) < 0) {
            best = statement.start;
            top = key;
          }
        }
        return best ?? 0xffffffff;
      };
      this.firstReturn = f();
    }
    return this.firstReturn;
  }

  firstLoad(this: Pinned<SummaryWalk>): u32 {
    if (this.inner !== null) return this.firstLoadInCallback;
    const hir = this.hir;
    const decisions = this.analysis.decisions;
    const all = this.analysis.importSites;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      const call = importSiteKindCall(item.kind);
      const kind = item.kind;
      let x: u32 | null;
      if (call !== null) {
        x = !decisions.isDeadExpr(call) ? hir.exprs[call].pos : null;
      } else if (call === null && kind.kind === ImportSiteKindTag.ImportEquals) {
        const declaration = kind.value;
        const list = hir.importEquals;
        const id = (list !== null ? list.all() : [])[declaration].stmt;
        x = hir.stmts[id].start;
      } else {
        x = 0;
      }
      if (x === null) continue;
      if (top === null || orderOf(x, top) < 0) {
        best = x;
        top = x;
      }
    }
    return best ?? 0xffffffff;
  }

  parent(this: Pinned<SummaryWalk>, expression: ExprId): [ExprId, Parent] {
    let outermost: ExprId = expression;
    for (;;) {
      const parent = this.bound.parentOfExpr(outermost);
      if (parent.kind === ParentKind.Expr && fileInTypeAssertionOperand(this.hir, parent.value) === outermost) outermost = parent.value;
      else return [outermost, parent];
    }
  }

  constant(this: Pinned<SummaryWalk>, expression: ExprId): Constant | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant2 = this.analysis.decisions.constant(this.hir, expression2);
    if (constant2.kind === FoldedValueKind.Constant) {
      const constant = constant2.value;
      return constant;
    }
    return null;
  }

  findTruthiness(this: Pinned<SummaryWalk>, expression: ExprId): boolean | null {
    if (this.analysis.decisions.isTruthyWithoutEffects(expression)) return true;
    const constant = this.constant(expression);
    if (constant === null) return null;
    switch (constant.kind) {
      case ConstantKind.Boolean:
        return constant.value;
      case ConstantKind.Number: {
        const number = constant.value;
        return number !== 0 && rawEquals(number, number);
      }
      case ConstantKind.String: {
        const text = constant.value;
        return this.atoms.bytes(text).length !== 0;
      }
      case ConstantKind.Undefined:
      case ConstantKind.Null:
        return false;
      case ConstantKind.BigInt:
        return null;
    }
  }

  isUndefined(this: Pinned<SummaryWalk>, value: ExprId): boolean {
    for (;;) {
      value = fileInSkipTypeAssertions(this.hir, value);
      const constant = this.constant(value);
      if (constant !== null && constant.kind === ConstantKind.Undefined) return true;
      const kind = this.hir.exprs[value].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) value = kind.value;
      else return false;
    }
  }

  canBeVariable(this: Pinned<SummaryWalk>, name: SemaAtom): boolean {
    "use inline";
    return this.input.bind.isPlainName(name);
  }

  nameOfKey(this: Pinned<SummaryWalk>, key: MemberKey): SemaAtom | null {
    switch (key.kind) {
      case MemberKeyKind.Name:
        return key.value;
      case MemberKeyKind.Computed: {
        const computed = key.value;
        const constant = this.constant(computed);
        if (constant === null) return null;
        if (constant.kind === ConstantKind.String) return constant.value;
        return null;
      }
      case MemberKeyKind.PrivateName:
        return null;
    }
  }

  isEvaluated(this: Pinned<SummaryWalk>, expression: ExprId): boolean {
    const isUnevaluatedName = this.hir.exprs[expression].kind.kind === ExprKindTag.Ident && !this.bound.isEvaluatedIdent(expression);
    return (
      !isUnevaluatedName &&
      !this.analysis.decisions.isDeadExpr(expression) &&
      this.bound.parentOfExpr(expression).kind !== ParentKind.None &&
      !this.bound.isInTypeQuery(expression)
    );
  }

  isExpressionStatement(this: Pinned<SummaryWalk>, expression: ExprId): boolean {
    const parent = this.parent(expression)[1];
    if (parent.kind === ParentKind.Stmt) {
      const statement = parent.value;
      if (this.hir.stmts[statement].kind.kind === StmtKindTag.Expr) return true;
    }
    return false;
  }

  alwaysEvaluates(this: Pinned<SummaryWalk>, user: ExprId, operand: ExprId): boolean {
    "use inline";
    const kind = this.hir.exprs[user].kind;
    const suspendsOrChooses = kind.kind === ExprKindTag.Yield || kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Jsx;
    return !suspendsOrChooses && this.text.alwaysEvaluates(user, operand);
  }

  isDecidedArm(this: Pinned<SummaryWalk>, conditional: StmtId, arm: StmtId): boolean {
    const kind = this.hir.stmts[conditional].kind;
    if (kind.kind !== StmtKindTag.If) return false;
    const { test, yes, no } = kind;
    const truthiness = this.findTruthiness(test);
    if (truthiness !== null && truthiness) return arm === yes;
    if (truthiness !== null && !truthiness) return arm === no;
    return false;
  }

  findStatementInEveryRun(this: Pinned<SummaryWalk>, expression: ExprId): StmtId | null {
    const { hir, bound } = this;
    let holder: StmtId = STMT_ID_NONE;
    let node: TextNode = { kind: TextNodeKind.Expression, value: expression };
    outer: for (;;) {
      let textNode2: TextNode;
      if (node.kind === TextNodeKind.Expression) {
        const operand = node.value;
        const parentOfExpr = bound.parentOfExpr(operand);
        matched: {
          let property: PropId;
          switch (parentOfExpr.kind) {
            case ParentKind.Expr: {
              const user = parentOfExpr.value;
              if (exprIdIsSome(user)) {
                if (!this.alwaysEvaluates(user, operand)) return null;
                textNode2 = { kind: TextNodeKind.Expression, value: user };
                break matched;
              }
              return null;
            }
            case ParentKind.Prop:
              property = parentOfExpr.value;
              break;
            case ParentKind.PropKey:
              property = parentOfExpr.value;
              break;
            case ParentKind.VarInit: {
              const declaration = parentOfExpr.value;
              textNode2 = { kind: TextNodeKind.Statement, value: bound.varStmt[declaration] };
              break matched;
            }
            case ParentKind.Stmt: {
              const user = parentOfExpr.value;
              if (stmtIdIsSome(user)) {
                switch (hir.stmts[user].kind.kind) {
                  case StmtKindTag.Expr:
                  case StmtKindTag.Throw:
                  case StmtKindTag.ExportAssign:
                  case StmtKindTag.If:
                  case StmtKindTag.Switch:
                    textNode2 = { kind: TextNodeKind.Statement, value: user };
                    break;
                  default:
                    return null;
                }
                break matched;
              }
              return null;
            }
            default:
              return null;
          }
          textNode2 = { kind: TextNodeKind.Expression, value: bound.propOwner[property] };
        }
      } else {
        const statement = node.value;
        if (stmtIdIsNone(holder)) holder = statement;
        const parentOfStmt = bound.parentOfStmt(statement);
        switch (parentOfStmt.kind) {
          case ParentKind.File:
            if (this.inner === null) break outer;
            return null;
          case ParentKind.FnBody: {
            const function_ = parentOfStmt.value;
            const inner = this.inner;
            if (inner !== null && inner.callback === function_) break outer;
            return null;
          }
          case ParentKind.Stmt: {
            const user = parentOfStmt.value;
            if (stmtIdIsSome(user)) {
              if (hir.stmts[user].kind.kind === StmtKindTag.Block) textNode2 = { kind: TextNodeKind.Statement, value: user };
              else if (this.isDecidedArm(user, statement)) textNode2 = { kind: TextNodeKind.Statement, value: user };
              else return null;
              break;
            }
            return null;
          }
          default:
            return null;
        }
      }
      node = textNode2;
    }
    return hir.exprs[expression].pos < this.getFirstReturn() ? holder : null;
  }

  findAssignment(this: Pinned<SummaryWalk>, target: ExprId): Assignment | null {
    const parent = this.parent(target);
    if (parent[1].kind !== ParentKind.Expr) return null;
    const parentTarget = parent[0];
    const user = getValueOfParent(parent[1]);
    const kind = this.hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target: assigned, value } = kind;
      if (assigned === parentTarget && this.bound.getAssignmentTarget(this.hir, user) === null) return new Assignment(user, value);
    }
    return null;
  }

  letEverythingEscape(this: Pinned<SummaryWalk>): void {
    "use inline";
    this.summary.objectEscapes = true;
    this.summary.moduleObjectEscapes = true;
  }

  lookAtNamesOfWrapper(this: Pinned<SummaryWalk>): void {
    const { hir, bound } = this;
    const decisions = this.analysis.decisions;
    const all = bound.runtime.evalScopes();
    const holds =
      bound.fileUsesArguments() ||
      redeclaresWhatWrapperHandsIn(hir, bound) ||
      (hir.withBodies !== null ? hir.withBodies.all() : []).length !== 0;
    let isOutOfSight: boolean = holds || all.some(x => !decisions.isDeadExpr(x[0]));
    const unboundNameStores = bound.runtime.unboundNameStores();
    for (const [target] of unboundNameStores) {
      if (decisions.isDeadExpr(target)) continue;
      const binding = bound.binding(target);
      switch (binding.kind) {
        case BindingTag.CommonJs:
          if (binding.value === CommonJsVariable.Exports && this.builtins.isStoredWithModuleExports(target)) {
            this.renamesExports = true;
            break;
          }
          isOutOfSight = true;
          break;
        case BindingTag.Symbol:
        case BindingTag.Arguments:
        case BindingTag.Free:
          break;
      }
    }
    const list = hir.importEquals;
    const end = (list !== null ? list.all() : []).length;
    const implicitReferences = bound.runtime.implicitReferences();
    for (let binding = 0; binding < end; binding++) {
      const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
      const isEvaluated = searchBy(this.analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
      const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
      if (binding2 === null) continue;
      isOutOfSight ||=
        binding2.kind === BindingTag.CommonJs &&
        (binding2.value === CommonJsVariable.Exports || binding2.value === CommonJsVariable.Module);
    }
    for (const binding of implicitReferences) {
      const node = binding.node;
      if (node.kind === NodeDataKind.Expr && this.analysis.decisions.isDeadExpr(node.value)) continue;
      const binding2 = binding.binding;
      isOutOfSight ||=
        binding2.kind === BindingTag.CommonJs &&
        (binding2.value === CommonJsVariable.Exports || binding2.value === CommonJsVariable.Module);
    }
    if (isOutOfSight) this.letEverythingEscape();
  }

  isOnlyCompared(this: Pinned<SummaryWalk>, expression: ExprId): boolean {
    const parent = this.parent(expression)[1];
    if (parent.kind === ParentKind.Expr) {
      const user = parent.value;
      if (exprIdIsSome(user)) {
        const kind = this.hir.exprs[user].kind;
        if (
          kind.kind === ExprKindTag.Binary &&
          (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq)
        )
          return true;
      }
    }
    return false;
  }

  lookAtModuleObject(this: Pinned<SummaryWalk>): void {
    const all = this.builtins.moduleObjectMentions;
    let found: boolean = false;
    for (const item of all) {
      if (item.owner === ModuleObjectOwner.OwnFile) {
        const objectUse = item.objectUse;
        let holds: boolean;
        switch (objectUse.kind) {
          case ModuleObjectUseKind.Escaped:
          case ModuleObjectUseKind.HolderEscaped:
            holds = true;
            break;
          case ModuleObjectUseKind.Object:
            holds = !this.isOnlyCompared(item.expr);
            break;
          case ModuleObjectUseKind.Field:
          case ModuleObjectUseKind.Tested:
          case ModuleObjectUseKind.ParentTested:
          case ModuleObjectUseKind.Parent:
          case ModuleObjectUseKind.Children:
            holds = false;
            break;
        }
        if (holds) {
          found = true;
          break;
        }
      }
    }
    if (found) this.letEverythingEscape();
  }

  isModuleVariable(this: Pinned<SummaryWalk>, expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const kind = this.hir.exprs[expression2].kind;
    return (
      kind.kind === ExprKindTag.Ident &&
      equalsBinding(this.bound.binding(expression2), { kind: BindingTag.CommonJs, value: CommonJsVariable.Module })
    );
  }

  findMention(this: Pinned<SummaryWalk>, expression: ExprId): Mention | null {
    const kind = this.hir.exprs[expression].kind;
    const inner = this.inner;
    if (inner !== null) {
      const names = namesExportsOfInnerModule(this.hir, this.bound, inner, expression);
      return names ? (kind.kind === ExprKindTag.Ident ? Mention.ExportsName : Mention.ModuleExports) : null;
    }
    if (
      kind.kind === ExprKindTag.Ident &&
      equalsBinding(this.bound.binding(expression), { kind: BindingTag.CommonJs, value: CommonJsVariable.Exports })
    )
      return Mention.ExportsName;
    if (this.builtins.builtinOfExpression(expression) !== BuiltinId.ModuleObjectExports) return null;
    if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No && this.isModuleVariable(kind.obj)) return Mention.ModuleExports;
    if (kind.kind === ExprKindTag.Index && kind.chain === Chain.No && this.isModuleVariable(kind.obj)) return Mention.ModuleExports;
    return Mention.AnotherSpelling;
  }

  lookAtExpressions(this: Pinned<SummaryWalk>): void {
    const hir = this.hir;
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      const kind = hir.exprs[expression].kind;
      switch (kind.kind) {
        case ExprKindTag.This:
        case ExprKindTag.Super:
          this.lookAtThis(expression);
          continue;
        case ExprKindTag.Ident:
          this.lookAtName(expression);
          continue;
        case ExprKindTag.Dot:
          this.lookAtName(expression);
          continue;
        case ExprKindTag.Index:
          this.lookAtName(expression);
          continue;
        case ExprKindTag.Call:
          this.lookAtName(expression);
          continue;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            this.lookAtName(expression);
            continue;
          }
          break;
      }
    }
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.ExportAssign) {
        const node = kind.value;
        if (!this.analysis.decisions.isDeadStmt(statement)) {
          const statement2 = this.findStatementInEveryRun(node);
          this.replacementCount = (this.replacementCount + 1) >>> 0;
          this.replacement = new Replacement(node, /* value */ node, statement2 ?? STMT_ID_NONE, /* isWholeStatement */ true);
        }
      }
    }
  }

  lookAtParameter(this: Pinned<SummaryWalk>, name: ExprId, parameter: SymbolId): void {
    if (!this.isEvaluated(name)) return;
    const inner = this.inner;
    if (inner !== null && inner.exportsParameter === parameter) {
      this.lookAtMention(name, Mention.ExportsName);
      return;
    }
    const parent = this.parent(name);
    if (parent[1].kind === ParentKind.Expr) {
      const member = getValueOfParent(parent[1]);
      if (exprIdIsSome(member)) {
        this.lookAtMention(member, Mention.ModuleExports);
        return;
      }
    }
    this.letEverythingEscape();
  }

  mayNameSuper(this: Pinned<SummaryWalk>, function_: FnId): boolean {
    if (this.inner !== null) return this.hir.fns[function_].kind === FnKind.Method && this.input.modules.wrapped.namesSuper(this.file);
    return this.methodsWithSuper.all().includes(function_);
  }

  lookAtName(this: Pinned<SummaryWalk>, expression: ExprId): void {
    const mention = this.findMention(expression);
    const isUnknownModule = mention === null && this.isModuleVariable(expression) && this.builtins.ofExpr(expression) === null;
    if ((mention === null && !isUnknownModule) || !this.isEvaluated(expression)) return;
    if (mention !== null && mention === Mention.AnotherSpelling) {
      this.summary.objectEscapes = true;
      return;
    }
    if (mention !== null) {
      this.lookAtMention(expression, mention);
      return;
    }
    this.letEverythingEscape();
  }

  findOwnerOfThis(this: Pinned<SummaryWalk>, expression: ExprId): OwnerOfThis {
    const { hir, bound } = this;
    let node: TextNode = { kind: TextNodeKind.Expression, value: expression };
    for (;;) {
      const parent = node.kind === TextNodeKind.Expression ? bound.parentOfExpr(node.value) : bound.parentOfStmt(node.value);
      let function_: FnId;
      matched: {
        let property: PropId;
        switch (parent.kind) {
          case ParentKind.Expr: {
            const user = parent.value;
            node = { kind: TextNodeKind.Expression, value: user } as TextNode;
            continue;
          }
          case ParentKind.Stmt: {
            const user = parent.value;
            node = { kind: TextNodeKind.Statement, value: user } as TextNode;
            continue;
          }
          case ParentKind.VarInit: {
            const declaration = parent.value;
            node = { kind: TextNodeKind.Statement, value: bound.varStmt[declaration] } as TextNode;
            continue;
          }
          case ParentKind.Case: {
            const case_ = parent.value;
            node = { kind: TextNodeKind.Statement, value: bound.caseStmt[case_] } as TextNode;
            continue;
          }
          case ParentKind.Prop:
            property = parent.value;
            break;
          case ParentKind.PropKey:
            property = parent.value;
            break;
          case ParentKind.MethodKey:
            property = parent.value;
            break;
          case ParentKind.FnBody:
            function_ = parent.value;
            break matched;
          case ParentKind.ParamDefault: {
            const parameter = parent.value;
            function_ = bound.paramFn[parameter];
            break matched;
          }
          case ParentKind.MemberInit:
          case ParentKind.EnumInit:
          case ParentKind.Module:
            return { kind: OwnerOfThisKind.Other };
          default:
            return { kind: OwnerOfThisKind.Body };
        }
        node = { kind: TextNodeKind.Expression, value: bound.propOwner[property] } as TextNode;
        continue;
      }
      const kind = hir.fns[function_].kind;
      const owner = bound.fns[function_].owner;
      if (kind === FnKind.Arrow && owner.kind === FnOwnerKind.Expr) {
        const written = owner.value;
        node = { kind: TextNodeKind.Expression, value: written } as TextNode;
      } else {
        if (kind === FnKind.Arrow) return { kind: OwnerOfThisKind.Body };
        return { kind: OwnerOfThisKind.Function, value: function_ };
      }
    }
  }

  readsPlainNameOfThis(this: Pinned<SummaryWalk>, member: ExprId): boolean {
    const hir = this.hir;
    const member2 = fileInSkipTypeAssertions(hir, member);
    const kind = hir.exprs[member2].kind;
    if (!((kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) || (kind.kind === ExprKindTag.Index && kind.chain === Chain.No)))
      return false;
    const key = fileInMemberKey(hir, member2);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      return hir.exprs[fileInSkipTypeAssertions(hir, object)].kind.kind === ExprKindTag.This && this.canBeVariable(name);
    }
    return false;
  }

  isInTestOfUntouchedObject(this: Pinned<SummaryWalk>, this_: ExprId): boolean {
    const hir = this.hir;
    if (!this.quiet().isThisOfFile(this_) || hir.exprs[this_].pos >= this.getEndOfHead()) return false;
    const parent2 = this.parent(this_);
    let operand: ExprId = parent2[0];
    let parent = parent2[1];
    if (parent.kind === ParentKind.Expr) {
      const member = parent.value;
      const key = fileInMemberKey(hir, member);
      if (key !== null && key[0] === operand) {
        const [lhs, lhs2] = this.parent(member);
        operand = lhs;
        parent = lhs2;
      }
    }
    if (parent.kind !== ParentKind.Expr) return false;
    const test = parent.value;
    const kind = hir.exprs[test].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) return false;
    const { left, right } = kind;
    return (
      (operand === left || operand === right) &&
      hir.exprs[fileInSkipTypeAssertions(hir, left)].kind.kind === ExprKindTag.This &&
      this.readsPlainNameOfThis(right)
    );
  }

  lookAtThis(this: Pinned<SummaryWalk>, expression: ExprId): void {
    if (!this.isEvaluated(expression)) return;
    const isSuper = this.hir.exprs[expression].kind.kind === ExprKindTag.Super;
    const ownerOfThis = this.findOwnerOfThis(expression);
    switch (ownerOfThis.kind) {
      case OwnerOfThisKind.Function: {
        const function_ = ownerOfThis.value;
        const owner = this.bound.fns[function_].owner;
        if (isSuper && owner.kind === FnOwnerKind.Expr) {
          this.methodsWithSuper.push(function_);
          return;
        }
        return;
      }
      case OwnerOfThisKind.Other:
        return;
      case OwnerOfThisKind.Body:
        if (this.analysis.hasEsmSyntax) return;
        if (!this.isInTestOfUntouchedObject(expression)) {
          this.summary.objectEscapes = true;
          return;
        }
        return;
    }
  }

  addInlineStar(this: Pinned<SummaryWalk>, star: Pinned<InlineStar>): boolean {
    const isListed = (stored: StoredName): boolean => {
      if (stored.kind === StoredNameKind.AllOf && stored.statement === star.statement) return true;
      return false;
    };
    if (this.summary.names.all().some(x => isListed(x))) return true;
    const bindingInitializer = this.bound.bindingInitializer(this.hir, star.holder);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return false;
    const loaded = bindingInitializer.value;
    const loaded2 = fileInSkipTypeAssertions(this.hir, loaded);
    const site = this.analysis.importSiteOfCall(loaded2);
    const site2 = site !== null ? (this.analysis.importSites[site].kind.kind === ImportSiteKindTag.Require ? site : null) : null;
    const inEveryRun = this.findStatementInEveryRun(star.call);
    if (!(site2 !== null && inEveryRun !== null)) return false;
    if (inEveryRun !== star.statement || !this.bound.isStableBinding(star.holder)) return false;
    this.summary.names.push({ kind: StoredNameKind.AllOf, statement: inEveryRun });
    this.noteOriginOfNewNames(star.call, OriginKind.Call);
    return true;
  }

  lookAtMention(this: Pinned<SummaryWalk>, mention: ExprId, kind: Mention): void {
    const around = this.inlineStars.all().find(item => item.holds(this.hir, mention)) ?? null;
    if (around !== null) {
      const isFollowed = kind === Mention.ExportsName && this.addInlineStar(around);
      this.mentionsOriginalExports ||= kind === Mention.ExportsName;
      this.summary.objectEscapes ||= !isFollowed;
      return;
    }
    const [outermost, parent] = this.parent(mention);
    if (this.bound.getAssignmentTarget(this.hir, outermost) !== null) {
      if (kind === Mention.ModuleExports) this.addReplacement(mention);
      return;
    }
    this.mentionsOriginalExports ||= kind === Mention.ExportsName;
    let isFollowed: boolean;
    if (parent.kind === ParentKind.Expr && exprIdIsSome(parent.value)) {
      const user = parent.value;
      isFollowed = this.lookAtUser(outermost, user);
    } else if (parent.kind === ParentKind.Stmt && stmtIdIsSome(parent.value)) {
      const user = parent.value;
      const kind = this.hir.stmts[user].kind;
      if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.Expr) isFollowed = true;
      else isFollowed = false;
    } else {
      isFollowed = false;
    }
    this.summary.objectEscapes ||= !isFollowed;
  }

  lookAtUser(this: Pinned<SummaryWalk>, mention: ExprId, user: ExprId): boolean {
    const kind = this.hir.exprs[user].kind;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        if (kind.obj === mention) return this.lookAtAccess(user);
        break;
      case ExprKindTag.Index:
        if (kind.obj === mention) return this.lookAtAccess(user);
        break;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And) return kind.left === mention;
        if (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) {
          const left = kind.left;
          const right = kind.right;
          const constant = this.constant(left === mention ? right : left);
          if (constant !== null && (constant.kind === ConstantKind.Undefined || constant.kind === ConstantKind.Null)) return true;
          return false;
        }
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) return true;
        if (kind.op === UnOp.Typeof) return this.constant(user) !== null;
        break;
      case ExprKindTag.Cond:
        return kind.test === mention;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (this.hir.calls[call].callee !== mention) return this.lookAtCallWithMention(user, call, mention);
        break;
      }
    }
    return false;
  }

  lookAtAccess(this: Pinned<SummaryWalk>, access: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[access].kind;
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
    const chain = kind.chain;
    const key = fileInMemberKey(hir, access);
    const name = key !== null ? this.nameOfKey(key[1]) : null;
    const isPlain2 = (given: SemaAtom): boolean => chain === Chain.No && this.canBeVariable(given);
    if (!(name !== null && isPlain2(name))) return false;
    const [outermost, parent] = this.parent(access);
    const assignmentTarget = this.bound.getAssignmentTarget(hir, outermost);
    if (assignmentTarget !== null && assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value === 255) {
      const assignment2 = this.findAssignment(access);
      if (assignment2 === null) return false;
      const { assignment, value } = assignment2;
      const statement = this.findStatementInEveryRun(assignment);
      this.summary.names.push({ kind: StoredNameKind.Value, name, statement: statement ?? STMT_ID_NONE, value });
      this.noteOriginOfNewNames(assignment, OriginKind.Store);
      return true;
    }
    if (
      assignmentTarget !== null &&
      ((assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value !== 255) ||
        assignmentTarget.kind === AssignmentTargetKind.Unary ||
        assignmentTarget.kind === AssignmentTargetKind.ForInOrOf)
    )
      return false;
    let isDeleted: boolean = false;
    if (parent.kind === ParentKind.Expr) {
      const user = parent.value;
      if (exprIdIsSome(user)) {
        const kind = hir.exprs[user].kind;
        if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
      }
    }
    if (!isDeleted) this.summary.namesReadByOwnText.push(name);
    return !isDeleted;
  }

  noteOriginOfNewNames(this: Pinned<SummaryWalk>, node: ExprId, kind: OriginKind): void {
    "use inline";
    const origin = new Origin(this.hir.exprs[node].pos, this.hir.exprs[node].end, kind);
    this.origins.resize(this.summary.names.length, origin);
  }

  addReplacement(this: Pinned<SummaryWalk>, target: ExprId): void {
    this.replacementCount = (this.replacementCount + 1) >>> 0;
    const assignment2 = this.findAssignment(target);
    if (assignment2 === null) {
      this.summary.objectEscapes = true;
      return;
    }
    const { assignment, value } = assignment2;
    const statement = this.findStatementInEveryRun(assignment);
    this.replacement = new Replacement(
      /* node */ assignment,
      value,
      statement ?? STMT_ID_NONE,
      /* isWholeStatement */ this.isExpressionStatement(assignment),
    );
  }

  lookAtCallWithMention(this: Pinned<SummaryWalk>, node: ExprId, call: CallId, mention: ExprId): boolean {
    const hir = this.hir;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const argument2 = exprIdFrom(all[i]);
      if (argument2 === mention) break;
      const argument = fileInSkipTypeAssertions(hir, argument2);
      const mention2 = this.findMention(argument);
      if (mention2 !== null && (mention2 === Mention.ExportsName || mention2 === Mention.ModuleExports)) {
        found = true;
        break;
      }
    }
    if (found) return true;
    const statement = this.findStatementInEveryRun(node);
    if (statement !== null && this.isExpressionStatement(node)) return this.askAboutCall(statement, node);
    return false;
  }

  askAboutCall(this: Pinned<SummaryWalk>, statement: StmtId, call: ExprId): boolean {
    const count = this.summary.names.length;
    const marker = this.summary.marker;
    if (this.addNamesOfAssignment(statement, call)) {
      this.noteOriginOfNewNames(call, OriginKind.Literal);
      return true;
    }
    this.summary.names.truncate(count);
    const isUnderstood = this.lookAtCall(statement, call);
    const markerOfCall = this.summary.marker;
    this.summary.marker = marker;
    if (!isUnderstood) {
      this.summary.names.truncate(count);
      return false;
    }
    if (markerOfCall !== marker) {
      const isTrue = markerOfCall === true;
      this.summary.names.insert(count, {
        kind: StoredNameKind.Value,
        name: esModule,
        statement: isTrue ? statement : STMT_ID_NONE,
        value: EXPR_ID_NONE,
      });
    }
    this.noteOriginOfNewNames(call, OriginKind.Call);
    const kind = this.hir.exprs[call].kind;
    if (kind.kind === ExprKindTag.Call) {
      const id = kind.value;
      this.understoodCalls.push(id);
    }
    return true;
  }

  siteOfRequire(this: Pinned<SummaryWalk>, operand: ExprId): u32 | null {
    let call: ExprId = fileInSkipTypeAssertions(this.hir, operand);
    if (this.hir.exprs[call].kind.kind === ExprKindTag.Ident) {
      const binding = this.bound.binding(call);
      if (binding.kind === BindingTag.Symbol) {
        const holder = binding.value;
        if (this.bound.isStableBinding(holder)) {
          const bindingInitializer = this.bound.bindingInitializer(this.hir, holder);
          if (bindingInitializer.kind === BindingInitializerKind.Expression) {
            const loaded = bindingInitializer.value;
            call = fileInSkipTypeAssertions(this.hir, loaded);
          }
        }
      }
    }
    const site = this.analysis.importSiteOfCall(call);
    if (site === null) return null;
    const kind = this.analysis.importSites[site].kind;
    return kind.kind === ImportSiteKindTag.Require ? site >>> 0 : null;
  }

  /** `Object.assign(exports, require("./a"), { own })` */
  addNamesOfAssignment(this: Pinned<SummaryWalk>, statement: StmtId, call: ExprId): boolean {
    const arguments_ = pinned(findArgumentsOfAssign(this.hir, this.builtins, call));
    const isExports = (given: ExprId): boolean => {
      const mention = this.findMention(given);
      if (mention !== null && (mention === Mention.ExportsName || mention === Mention.ModuleExports)) return true;
      return false;
    };
    return (
      arguments_.length > 1 &&
      !this.isHalf &&
      this.inner === null &&
      arguments_.length > 0 &&
      isExports(arguments_.room[0]) &&
      this.addNamesOfParts(statement, subarray(arguments_.room, 1, arguments_.length))
    );
  }

  addNamesOfLiteral(this: Pinned<SummaryWalk>, replacement: Replacement, literal: ExprId): boolean {
    const parts = pinned(findPartsOfObject(this.hir, this.builtins, literal));
    const isAdded = this.addNamesOfParts(replacement.statement, parts.all());
    if (isAdded) this.noteOriginOfNewNames(replacement.node, OriginKind.Literal);
    return isAdded;
  }

  addNamesOfParts(this: Pinned<SummaryWalk>, statement: StmtId, parts: Lasting<ExprId[]>): boolean {
    const hir = this.hir;
    const properties = (): Lasting<PropId[]> => {
      const all: Pinned<Vec<PropId>> = new Vec<u32>();
      for (const part of parts) {
        const kind = hir.exprs[part].kind;
        const span = kind.kind === ExprKindTag.Object ? kind.value : null;
        if (span === null) continue;
        const from = span.start;
        const end = (span.start + span.len) >>> 0;
        for (let i = from; i < end; i++) all.push(propIdFrom(i));
      }
      return all.all();
    };
    const all = pinned(new Vec<u32>());
    const found = parts.every(item => {
      if (hir.exprs[item].kind.kind === ExprKindTag.Object) return true;
      const siteOfRequire = this.siteOfRequire(item);
      if (siteOfRequire !== null) all.push(siteOfRequire);
      return siteOfRequire !== null;
    });
    const calls = found ? all : null;
    if (calls === null) return false;
    const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(properties());
    let holds: boolean = true;
    for (;;) {
      const left = ref.value;
      if (left.length === 0) break;
      ref.value = subarray(left, 1);
      const item = left[0];
      const f = (id: PropId): boolean => {
        const property = hir.props[id];
        if (property.kind === PropKind.Spread) return this.siteOfRequire(property.value) !== null;
        const kind = hir.exprs[property.value].kind;
        const needsLiteral = kind.kind === ExprKindTag.Fn && this.mayNameSuper(kind.value);
        const propertyKey = fileInRuntimePropertyKey(hir, id);
        const x = propertyKey.kind === PropKeyKind.Name && this.canBeVariable(propertyKey.value);
        return (
          x &&
          holdsFor(property.kind as PropKind, kind => kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) &&
          !needsLiteral
        );
      };
      if (!f(item)) {
        holds = false;
        break;
      }
    }
    if (!holds) return false;
    for (const call of calls.all()) this.summary.names.push({ kind: StoredNameKind.AllOf, statement });
    for (const id of properties()) {
      const propertyKey = fileInRuntimePropertyKey(hir, id);
      if (propertyKey.kind === PropKeyKind.Name) {
        const name = propertyKey.value;
        this.summary.names.push({ kind: StoredNameKind.Value, name, statement, value: hir.props[id].value });
      } else {
        const site = this.siteOfRequire(hir.props[id].value);
        if (site !== null) this.summary.names.push({ kind: StoredNameKind.AllOf, statement });
      }
    }
    return true;
  }

  finishReplacement(this: Pinned<SummaryWalk>): void {
    const replacement = this.replacement;
    if (replacement === null) return;
    if (this.replacementCount !== 1 || stmtIdIsNone(replacement.statement)) {
      this.summary.objectEscapes = true;
      return;
    }
    const end = this.hir.exprs[replacement.node].end;
    const all = this.summary.names.all();
    const origins = this.origins.all();
    const count = Math.min(all.length, origins.length);
    const usesOnlyTheNewObject =
      replacement.isWholeStatement &&
      !this.renamesExports &&
      !this.mentionsOriginalExports &&
      allFrom(0, count, i => stmtIdIsSome(storedNameStatement(all[i])) && origins[i].start >= end);
    const value = fileInSkipTypeAssertions(this.hir, replacement.value);
    const named = findLiteralExportedUnderName(this.hir, this.bound, value);
    const value2 = named !== null ? named[0] : value;
    let isSpelledOut = usesOnlyTheNewObject;
    if (isSpelledOut) {
      switch (this.hir.exprs[value2].kind.kind) {
        case ExprKindTag.Object:
          isSpelledOut = !this.isHalf && this.addNamesOfLiteral(replacement, value2);
          break;
        case ExprKindTag.Call:
          if (pinned(findPartsOfObject(this.hir, this.builtins, value2)).length !== 0) {
            isSpelledOut = !this.isHalf && this.addNamesOfLiteral(replacement, value2);
            break;
          }
          isSpelledOut = this.askAboutCall(replacement.statement, value2);
          break;
        default:
          isSpelledOut = false;
      }
    }
    if (!isSpelledOut) this.summary.replacedBy = replacement.value;
  }

  checkNamesThatCallsDefine(this: Pinned<SummaryWalk>): void {
    const origins = this.origins;
    if (!origins.all().some(x => x.kind === OriginKind.Call)) return;
    const isCall = (entry: [u32, u32]): boolean => origins.room[entry[1]].kind === OriginKind.Call;
    const names = this.summary.names;
    const storedNames = names.all();
    const count = storedNames.length;
    const byName = pinned(new Vec<[u32, u32]>());
    for (let i = 0; i < count; i++) {
      const f = ([entry, index]: [StoredName, u32]): [u32, u32] | null => {
        const atom = storedNameName(entry);
        if (atom === null) return null;
        return [atom, index];
      };
      const f2 = f([storedNames[i], i]);
      if (f2 === null) continue;
      byName.push(f2);
    }
    sharedSortUnstable3<u32, u32>(byName.all());
    const isCleared = pinned(vecOf(filled(names.length, false)));
    const namesOfGetters = pinned(new Vec<u32>());
    let isRefused: boolean = false;
    for (const entries of chunkByList(byName.all(), (a, b) => a[0] === b[0])) {
      let found: [u32, u32] | null = null;
      for (const entry of entries) {
        if (isCall(entry)) {
          found = entry;
          break;
        }
      }
      if (found === null) continue;
      const [name, definition] = found;
      const isGetter = names.room[definition].kind === StoredNameKind.Getter;
      if (isGetter) namesOfGetters.push(name);
      const start = origins.room[definition].start;
      for (const entry of entries) {
        if (entry[1] === definition) continue;
        const index = entry[1];
        const origin = origins.room[index];
        const isClearedBefore =
          isGetter &&
          origin.kind === OriginKind.Store &&
          origin.end <= start &&
          holdsFor(
            names.room[index],
            name2 => name2.kind === StoredNameKind.Value && stmtIdIsSome(name2.statement) && this.isUndefined(name2.value),
          );
        isCleared.room[index] = isClearedBefore;
        isRefused ||= !isClearedBefore;
      }
    }
    const more = this.summary.namesReadByOwnText
      .all()
      .some(x => !(searchBy(namesOfGetters.all(), x2 => orderOf(x2, x)) instanceof ThrownUsize));
    isRefused ||= more;
    if (isRefused) {
      this.summary.objectEscapes = true;
      return;
    }
    let kept = mappedList<boolean, boolean>(isCleared.all(), item => !item).all();
    this.summary.names.retain(given => {
      const left = kept;
      if (left.length > 0) kept = subarray(left, 1);
      return left.length > 0 && left[0] === true;
    });
    let kept2 = mappedList<boolean, boolean>(isCleared.all(), item => !item).all();
    this.origins.retain(given => {
      const left = kept2;
      if (left.length > 0) kept2 = subarray(left, 1);
      return left.length > 0 && left[0] === true;
    });
  }

  findCallWithLiteralAround(this: Pinned<SummaryWalk>, getter: ExprId): CallId | null {
    const parentOfExpr = this.bound.parentOfExpr(getter);
    if (parentOfExpr.kind !== ParentKind.Prop) return null;
    const property = parentOfExpr.value;
    const parent = this.parent(this.bound.propOwner[property]);
    if (parent[1].kind !== ParentKind.Expr) return null;
    const user = getValueOfParent(parent[1]);
    const exprId = exprIdSome(user);
    if (exprId === null) return null;
    const kind = this.hir.exprs[exprId].kind;
    if (kind.kind === ExprKindTag.Call) return kind.value;
    return null;
  }

  checkNamesVisibleMidEvaluation(this: Pinned<SummaryWalk>): void {
    if (!this.isHalf) return;
    const replacement = this.replacement;
    const copy_ = replacement !== null && this.summary.replacedBy === null ? replacement : null;
    const copy = copy_ !== null ? stmtIdSome(copy_.statement) : null;
    const all = this.summary.names.all();
    const callsOnCopiedObject = pinned(new Vec<u32>());
    for (const item of all) {
      const callId = item.kind === StoredNameKind.Getter && copy === item.statement ? this.findCallWithLiteralAround(item.getter) : null;
      if (callId === null) continue;
      callsOnCopiedObject.push(callId);
    }
    callsOnCopiedObject.dedup((x, y) => x === y);
    this.understoodCalls.add(callsOnCopiedObject.all());
    callsOnCopiedObject.length = 0;
    sharedSortUnstable<CallId>(this.understoodCalls.all(), u32Cmp);
    const isUnderstood = (call: CallId): boolean => !(searchBy(this.understoodCalls.all(), x => callIdCmp(x, call)) instanceof ThrownUsize);
    const base = this.quiet();
    const quiet = new Quiet(
      base.atoms,
      base.hir,
      base.bound,
      base.decisions,
      base.builtins,
      base.allowsReadsOfOpenGlobals,
      /* runsNothing */ isUnderstood,
    );
    const endOfHead = this.findEndOfHead(quiet);
    const found = this.summary.names.all().some(item => {
      return (
        (item.kind === StoredNameKind.Getter || item.kind === StoredNameKind.AllOf) &&
        (stmtIdIsNone(item.statement) || (copy !== item.statement && this.hir.stmts[item.statement].start >= endOfHead))
      );
    });
    const isCopiedTooLate = copy !== null && this.hir.stmts[copy].start > endOfHead;
    this.summary.objectEscapes ||= found || isCopiedTooLate;
    this.endOfHeadWithDefinitions = endOfHead;
  }

  sortNames(this: Pinned<SummaryWalk>): void {
    const all = this.summary.names.all();
    const origins = this.origins.all();
    const count = Math.min(all.length, origins.length);
    const placed = pinned(new Vec<[[boolean, u32, u32, u32], StoredName]>());
    placed.reserve(count);
    for (let i = 0; i < count; i++) {
      const entry = all[i];
      const origin = origins[i];
      const mayBeSkipped = stmtIdIsNone(storedNameStatement(entry));
      const { end: place, start: place2 } = origin;
      placed.push([[mayBeSkipped, place, place2, i], entry]);
    }
    if (
      allFrom(1, placed.length, i => {
        const pair = placed.room[i - 1][0];
        const placedPair = placed.room[i][0];
        const x = pair[0];
        const placedPairX = placedPair[0];
        const pairX = pair[1];
        const [, x2, x3] = placedPair;
        const [, , x4, x5] = pair;
        const x6 = placedPair[3];
        return (bitOf(x) - bitOf(placedPairX) || orderOf(pairX, x2) || orderOf(x3, x4) || orderOf(x5, x6)) <= 0;
      })
    ) {
      return;
    }
    sharedSortUnstableByKey(placed.all(), entry => entry[0], boolAndU32AndReverseU32AndU32CmpOrd2);
    const storedNames = this.summary.names.all();
    const placedStoredNames = placed.all();
    const count2 = Math.min(storedNames.length, placedStoredNames.length);
    for (let i = 0; i < count2; i++) {
      const entry = placedStoredNames[i][1];
      storedNames[i] = entry;
    }
  }

  isAheadOfEveryLoad(this: Pinned<SummaryWalk>, statement: StmtId): boolean {
    "use inline";
    const statement2 = this.hir.stmts[statement];
    return statement2.loc.end <= this.firstLoad() && (!this.isHalf || statement2.start <= this.endOfHeadWithDefinitions);
  }

  findMarker(this: Pinned<SummaryWalk>): boolean | null {
    const summary = this.summary;
    if (summary.objectEscapes || summary.moduleObjectEscapes || summary.replacedBy !== null) return null;
    let left = summary.names.all();
    let found: [u32, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const entry = left2[0];
      let stmtId: [StmtId, boolean] | null;
      switch (entry.kind) {
        case StoredNameKind.Value: {
          const name = entry.name;
          const { statement, value } = entry;
          if (name === esModule) {
            const value2 = exprIdSome(value);
            const isTrue =
              value2 !== null
                ? isSomeAnd(this.constant(value2), constant => equalsConstant(constant, { kind: ConstantKind.Boolean, value: true }))
                : stmtIdIsSome(statement);
            stmtId = [statement, isTrue];
            break;
          }
          stmtId = null;
          break;
        }
        case StoredNameKind.Getter:
          if (entry.name === esModule) {
            stmtId = [STMT_ID_NONE, false];
            break;
          }
          stmtId = null;
          break;
        case StoredNameKind.AllOf:
          stmtId = null;
          break;
      }
      if (stmtId === null) continue;
      found = stmtId;
      break;
    }
    if (found === null) {
      const takesUnknownNames = summary.names.all().some(x => x.kind === StoredNameKind.AllOf);
      return !takesUnknownNames ? false : null;
    }
    const [statement, isTrue] = found;
    let found2: [u32, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const storedName = left2[0];
      let stmtId: [StmtId, boolean] | null;
      switch (storedName.kind) {
        case StoredNameKind.Value: {
          const name = storedName.name;
          const { statement, value } = storedName;
          if (name === esModule) {
            const value2 = exprIdSome(value);
            const isTrue =
              value2 !== null
                ? isSomeAnd(this.constant(value2), constant => equalsConstant(constant, { kind: ConstantKind.Boolean, value: true }))
                : stmtIdIsSome(statement);
            stmtId = [statement, isTrue];
            break;
          }
          stmtId = null;
          break;
        }
        case StoredNameKind.Getter:
          if (storedName.name === esModule) {
            stmtId = [STMT_ID_NONE, false];
            break;
          }
          stmtId = null;
          break;
        case StoredNameKind.AllOf:
          stmtId = null;
          break;
      }
      if (stmtId === null) continue;
      found2 = stmtId;
      break;
    }
    const isKnown = found2 === null && isTrue && stmtIdIsSome(statement) && this.isAheadOfEveryLoad(statement);
    return isKnown ? true : null;
  }

  finish(this: Pinned<SummaryWalk>): Pinned<ExportsSummary> {
    "use inline";
    this.finishReplacement();
    this.checkNamesThatCallsDefine();
    this.checkNamesVisibleMidEvaluation();
    this.sortNames();
    this.summary.objectEscapes ||= this.summary.moduleObjectEscapes;
    this.summary.marker = this.findMarker();
    return this.summary.moved();
  }
}

export function summarizeFile(input: Pinned<CommonJsInput>, file: FileId): Pinned<ExportsSummary> {
  const source = parsedSource(input.bind.files, file);
  if (source === null) return ExportsSummary.ofUnknownText();
  const bound = input.bind.files.bound(file);
  const isExportsOrModule = ([, x]: [ExprId, Binding]): boolean => {
    if (x.kind === BindingTag.CommonJs && (x.value === CommonJsVariable.Exports || x.value === CommonJsVariable.Module)) return true;
    return false;
  };
  const all = bound.identBindings();
  let count = 0;
  for (const item of all) {
    if (!isExportsOrModule(item)) continue;
    count++;
  }
  const walk = SummaryWalk.new(input, file, null, source.builtins, count);
  walk.lookAtNamesOfWrapper();
  walk.lookAtModuleObject();
  walk.lookAtExpressions();
  return walk.finish();
}

export function namesExportsOfInnerModule(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inner: Pinned<InnerModule>,
  expression: ExprId,
): boolean {
  const symbolOf2 = (name: ExprId): SymbolId | null => {
    const kind = hir.exprs[name].kind;
    const binding = bound.binding(name);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) return binding.value;
    return null;
  };
  const symbol = symbolOf2(expression);
  if (symbol !== null) return inner.exportsParameter === symbol;
  const key = fileInMemberKey(hir, expression);
  const object = key !== null ? key[0] : null;
  const object2 = object !== null ? symbolOf2(fileInSkipTypeAssertions(hir, object)) : null;
  return object2 !== null && inner.moduleParameter === object2;
}

function findRangeOfCallback(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callback: FnId): [u32, u32] {
  "use inline";
  const owner = bound.fns[callback].owner;
  if (owner.kind === FnOwnerKind.Expr) {
    const written = owner.value;
    return [hir.exprs[written].pos, hir.exprs[written].end];
  }
  return [0, 0xffffffff];
}

export function summarizeInnerModules(
  input: Pinned<CommonJsInput>,
  file: FileId,
  innerModules: Lasting<Pinned<InnerModule>[]>,
): Vec<Pinned<ExportsSummary>> {
  const files = input.bind.files;
  const source = parsedSource(files, file);
  if (source === null) {
    const all = pinned(new Vec<Pinned<ExportsSummary>>());
    all.reserve(innerModules.length);
    for (const innerModule of innerModules) all.push(ExportsSummary.ofUnknownText());
    return all.moved();
  }
  const hir = files.hir(file);
  const bound = files.bound(file);
  const analysis = filesAnalysis(files, file);
  const decisions = analysis.decisions;
  const all = analysis.importSites;
  const found = file < input.modules.wrapped.files.length ? input.modules.wrapped.files.room[file] : null;
  const calls: Lasting<[ExprId, u32][]> = found !== null ? found.calls : [];
  const loads = pinned(new Vec<u32>());
  for (const item of all) {
    const exprId = importSiteKindCall(item.kind);
    if (exprId === null) continue;
    if (decisions.isDeadExpr(exprId)) continue;
    loads.push(hir.exprs[exprId].pos);
  }
  for (const call2 of calls) {
    const f = ([call, index]: [ExprId, u32]): [ExprId, Pinned<InnerModule>] | null => {
      if (found === null) return null;
      return [call, found.modules[index]];
    };
    const exprId = f(call2);
    if (exprId === null) continue;
    const item = exprId[0];
    if (decisions.isDeadExpr(item)) continue;
    loads.push(hir.exprs[item].pos);
  }
  sharedSortUnstable6<u32>(loads.all());
  const ranges = pinned(roomy<[u32, u32]>(innerModules.length));
  const parameters = pinned(roomy<[u32, u32]>(2 * innerModules.length));
  const walks = pinned(roomy<Pinned<SummaryWalk>>(innerModules.length));
  const count = innerModules.length;
  for (let i = 0; i < count; i++) {
    const inner = innerModules[i];
    const [start, end]: [u32, u32] = findRangeOfCallback(hir, bound, inner.callback);
    ranges.push([start, end]);
    const named = inner.exportsParameter;
    const innerNamed = inner.moduleParameter;
    for (const item of [named, innerNamed] as const) {
      if (item === null) continue;
      parameters.push([item, i]);
    }
    const walk = SummaryWalk.new(input, file, inner, source.builtins, 0);
    const at = partitionPoint(loads.room, 0, loads.length, given => given < start);
    const firstLoad = at < loads.length ? loads.room[at] : null;
    const firstLoad2 = firstLoad !== null && firstLoad < end ? firstLoad : null;
    walk.firstLoadInCallback = firstLoad2 ?? 0xffffffff;
    const list = hir.withBodies;
    if ((list !== null ? list.all() : []).length !== 0) walk.letEverythingEscape();
    walk.summary.objectEscapes ||= inner.exposesFirstExports();
    walk.summary.moduleObjectEscapes ||= inner.moduleVariable !== null;
    walks.push(walk);
  }
  sharedSortUnstable5<u32>(parameters.all(), u32Cmp);
  const end = hir.exprs.length;
  for (let name = 0; name < end; name++) {
    if (!bound.isEvaluatedIdent(name)) continue;
    const binding = bound.binding(name);
    switch (binding.kind) {
      case BindingTag.Symbol: {
        const symbol = binding.value;
        const at = searchBy(parameters.all(), x => symbolIdCmp(x[0], symbol));
        if (!(at instanceof ThrownUsize)) walks.room[parameters.room[at][1]].lookAtParameter(name, symbol);
        break;
      }
      case BindingTag.CommonJs:
        if (binding.value === CommonJsVariable.Exports) {
          const position = hir.exprs[name].pos;
          const behind = partitionPoint(ranges.room, 0, ranges.length, range => range[0] <= position);
          if (behind > 0 && position < ranges.room[behind - 1][1]) walks.room[behind - 1].summary.namesExportsOfFile = true;
          break;
        }
        break;
      case BindingTag.Arguments:
      case BindingTag.Free:
        break;
    }
  }
  const summaryWalks = walks.all();
  const vec = pinned(new Vec<Pinned<ExportsSummary>>());
  vec.reserve(summaryWalks.length);
  for (const summaryWalk of summaryWalks) vec.push(summaryWalk.finish());
  return vec.moved();
}
