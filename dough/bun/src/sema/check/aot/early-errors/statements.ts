"use on demand";
"use among threads";
import { subarray } from "dough";
import { atomIsNone } from "../../../atom.ts";
import { type BoundInInArena, ParentKind } from "../../../bind/index.ts";
import { isForAsyncOf } from "./error-classes.ts";
import { checkLoopTargetEarlyErrors } from "./patterns.ts";
import { earlyErrorAt, earlyGrammarErrorAt, earlyGrammarErrorOnNode } from "./sink.ts";
import { isStrictModeCode } from "./syntax-class.ts";
import { checkModuleSyntaxInNamespace, checkTypescriptStatementPosition } from "./typescript-syntax.ts";
import { startOf } from "../../errors.ts";
import { checkGrammarModifiersOfStatement } from "../../errors-grammar-modifiers.ts";
import {
  checkForAwaitInClassStaticBlock,
  checkGrammarForInOrForOfStatement,
  checkGrammarReturnStatement,
  checkGrammarVariableDeclarationList,
  checkGrammarVariableStatement,
} from "../../errors-statements.ts";
import { NO_LENGTH } from "../../explain.ts";
import type { Checker } from "../../flow.ts";
import { checkGrammarBreakOrContinueStatement, checkGrammarDuplicateLabel, checkGrammarVariableDeclaration } from "../../grammarchecks.ts";
import { checkerBound, checkerHir } from "../../index.ts";
import { ArgKind } from "../../sink.ts";
import { endOfExpr } from "../../spans.ts";
import {
  DECLARATION_AS_BODY,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_DEFAULT,
  FLAGS_GENERATOR,
  type FnId,
  type Span,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  exprIdIsSome,
  exprIdSome,
  fileInFindModifier,
  fileInIsInJsdoc,
  fileInIsInKnownEvaluation,
  fileInStatementImportAttributes,
  fileInStmtModifiers,
  propIdFrom,
  stmtIdCmp,
  stmtIdSome,
  varDeclIdFrom,
  varDeclIdSome,
} from "../../../hir.ts";
import { EXPR_FLAGS_PARENTHESIZED, EXPR_FLAGS_TEMPLATE_LITERAL, fileInExprFlags } from "../../../hir/expr-flags.ts";
import { type FileInInArena, Kind, exprIdToNode, stmtIdToNode } from "../../../node.ts";
import type { FileId } from "../../../program.ts";

const enum BodyDeclarationKind {
  Function,
  Class,
}
type BodyDeclaration = { readonly kind: BodyDeclarationKind.Function; readonly value: FnId } | { readonly kind: BodyDeclarationKind.Class };

export function checkStatementEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let withModifiers = hir.modifiersOfStmts;
  const end = hir.stmts.length;
  for (let s = 0; s < end; s++) {
    while (withModifiers.length >= 1) {
      const earlier = withModifiers[0][0];
      const rest = subarray(withModifiers, 1);
      if (!(stmtIdCmp(earlier, s) < 0)) break;
      withModifiers = rest;
    }
    if (bound.parentOfStmt(s).kind === ParentKind.None) continue;
    if (withModifiers.length >= 1) {
      const of = withModifiers[0][0];
      const modifiers = withModifiers[0][1];
      if (of === s && !modifiers.isEmpty()) checkGrammarModifiersOfStatement(self, file, s);
    }
    checkStatementSyntax(self, hir, bound, file, s);
  }
}

function checkStatementSyntax(self: Checker, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, file: FileId, s: StmtId): void {
  const kind = hir.stmts[s].kind;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const decls = kind.value;
      if (!isLoopHead(hir, bound, s)) {
        checkGrammarVariableStatement(self, file, s, decls);
        checkVariableDeclarations(self, hir, file, decls, Kind.VariableStatement);
        return;
      }
      return;
    }
    case StmtKindTag.For: {
      const init = stmtIdSome(kind.init);
      if (init !== null) {
        const kind = hir.stmts[init].kind;
        if (kind.kind === StmtKindTag.Var) {
          const decls = kind.value;
          checkGrammarVariableDeclarationList(self, file, init, decls);
          checkVariableDeclarations(self, hir, file, decls, Kind.ForStatement);
          return;
        }
      }
      return;
    }
    case StmtKindTag.ForIn: {
      const left = kind.left;
      checkGrammarForInOrForOfStatement(self, file, s, left);
      checkLoopHead(self, hir, file, s, left, true);
      return;
    }
    case StmtKindTag.ForOf: {
      const { left, isAwait } = kind;
      checkGrammarForInOrForOfStatement(self, file, s, left);
      if (isAwait) checkForAwaitInClassStaticBlock(self, file, s);
      checkLoopHead(self, hir, file, s, left, false);
      return;
    }
    case StmtKindTag.Return:
      checkGrammarReturnStatement(self, file, s);
      return;
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      checkGrammarBreakOrContinueStatement(self, file, s);
      return;
    case StmtKindTag.Labeled:
      checkGrammarDuplicateLabel(self, file, s, kind.label);
      return;
    case StmtKindTag.Throw: {
      const e = kind.value;
      if (hir.exprs[e].kind.kind === ExprKindTag.Missing) {
        earlyGrammarErrorAt(self, [file, hir.exprs[e].pos, NO_LENGTH], 1142, []);
        return;
      }
      return;
    }
    case StmtKindTag.Try: {
      const param = varDeclIdSome(kind.param);
      if (param !== null && exprIdIsSome(hir.varDecls[param].init)) {
        const start = startOf(self, file, hir.varDecls[param].init);
        earlyGrammarErrorAt(self, [file, start, 0], 1197, []);
        return;
      }
      return;
    }
    case StmtKindTag.Fn:
      checkDeclarationAsBody(self, hir, bound, file, s, { kind: BodyDeclarationKind.Function, value: kind.value });
      return;
    case StmtKindTag.Class: {
      const c = kind.value;
      checkDeclarationAsBody(self, hir, bound, file, s, { kind: BodyDeclarationKind.Class });
      const class_ = hir.classes[c];
      if (
        atomIsNone(class_.name) &&
        (class_.flags & FLAGS_DEFAULT) === 0 &&
        fileInFindModifier(hir, fileInStmtModifiers(hir, s), FLAGS_DEFAULT) === null
      ) {
        earlyGrammarErrorAt(self, [file, class_.start, 0], 1211, []);
        return;
      }
      return;
    }
    case StmtKindTag.Import: {
      if (fileInIsInJsdoc(hir, hir.stmts[s].start)) return;
      const code = hir.isJs ? 1473 : 1232;
      checkModuleSyntaxPosition(self, hir, bound, file, s, code);
      checkModuleSyntaxInNamespace(self, file, s, 1147);
      checkImportAttributeValues(self, hir, file, s);
      return;
    }
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar: {
      const code = hir.isJs ? 1474 : 1233;
      checkModuleSyntaxPosition(self, hir, bound, file, s, code);
      checkModuleSyntaxInNamespace(self, file, s, 1194);
      checkImportAttributeValues(self, hir, file, s);
      return;
    }
    case StmtKindTag.ExportDefault:
      checkModuleSyntaxPosition(self, hir, bound, file, s, 1258);
      checkModuleSyntaxInNamespace(self, file, s, 1319);
      return;
    case StmtKindTag.Module:
      if (fileInIsInJsdoc(hir, hir.stmts[s].start)) return;
      checkTypescriptStatementPosition(self, file, s);
      return;
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
      checkTypescriptStatementPosition(self, file, s);
      return;
    case StmtKindTag.Empty:
    case StmtKindTag.Expr:
    case StmtKindTag.Debugger:
    case StmtKindTag.Directive:
    case StmtKindTag.Block:
    case StmtKindTag.If:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
    case StmtKindTag.With:
    case StmtKindTag.Switch:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
      return;
  }
}

function checkVariableDeclarations(
  self: Checker,
  hir: Pinned<FileInInArena>,
  file: FileId,
  decls: Span<VarDeclId>,
  listParent: Kind,
): void {
  const from = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  for (let i = from; i < end; i++) {
    const d = varDeclIdFrom(i);
    if ((hir.varDecls[d].flags & FLAGS_AMBIENT) === 0) checkGrammarVariableDeclaration(self, file, d, listParent);
  }
}

function checkLoopHead(self: Checker, hir: Pinned<FileInInArena>, file: FileId, s: StmtId, left: StmtId, isForIn: boolean): void {
  const kind = hir.stmts[left].kind;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const decls = kind.value;
      const listParent = isForIn ? Kind.ForInStatement : Kind.ForOfStatement;
      checkVariableDeclarations(self, hir, file, decls, listParent);
      return;
    }
    case StmtKindTag.Expr: {
      const target = kind.value;
      if (isForAsyncOf(self, file, s)) earlyGrammarErrorOnNode<ExprId>(self, file, target, 1106, [], exprIdToNode);
      checkLoopTargetEarlyErrors(self, file, target, isForIn);
      return;
    }
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Fn:
    case StmtKindTag.Class:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
    case StmtKindTag.Return:
    case StmtKindTag.If:
    case StmtKindTag.For:
    case StmtKindTag.ForIn:
    case StmtKindTag.ForOf:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
    case StmtKindTag.Block:
    case StmtKindTag.Switch:
    case StmtKindTag.Try:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
    case StmtKindTag.Labeled:
    case StmtKindTag.Import:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.With:
    case StmtKindTag.Directive:
      return;
  }
}

function checkDeclarationAsBody(
  self: Checker,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  file: FileId,
  s: StmtId,
  declaration: BodyDeclaration,
): void {
  "use inline";
  if ((hir.rareSyntax & DECLARATION_AS_BODY) !== 0) checkDeclarationThatMayBeBody(self, hir, bound, file, s, declaration);
}

function checkDeclarationThatMayBeBody(
  self: Checker,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  file: FileId,
  s: StmtId,
  declaration: BodyDeclaration,
): void {
  let outer: StmtId = s;
  let isLabeled: boolean = false;
  for (;;) {
    const parent = statementParent(bound, outer);
    if (parent === null) break;
    if (hir.stmts[parent].kind.kind !== StmtKindTag.Labeled) break;
    outer = parent;
    isLabeled = true;
  }
  // The rest of the file is printed anew, without its directives.
  const isStrictText =
    fileInIsInKnownEvaluation(hir, hir.stmts[s].start) && isStrictModeCode(self, file, hir.node<StmtId>(s, stmtIdToNode));
  const enclosingStatement = statementParent(bound, outer);
  if (isStrictText && isLabeled && enclosingStatement === null) {
    earlyErrorAt(self, [file, hir.stmts[s].start, hir.stmts[s].loc.end], 1156, [{ kind: ArgKind.Text, value: "function" }]);
    return;
  }
  if (enclosingStatement === null) return;
  const kind = hir.stmts[enclosingStatement].kind;
  let isLoopOrWithBody: boolean;
  matched: {
    switch (kind.kind) {
      case StmtKindTag.For:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
      case StmtKindTag.ForIn:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
      case StmtKindTag.ForOf:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
      case StmtKindTag.While:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
      case StmtKindTag.DoWhile:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
      case StmtKindTag.With:
        if (kind.body === outer) {
          isLoopOrWithBody = true;
          break matched;
        }
        break;
    }
    isLoopOrWithBody = false;
  }
  const kind2 = hir.stmts[enclosingStatement].kind;
  const isIfBranch = kind2.kind === StmtKindTag.If && (kind2.yes === outer || kind2.no === outer);
  if (!isLoopOrWithBody && !isIfBranch && !(isStrictText && isLabeled)) return;
  let keyword: string;
  let isError: boolean;
  if (declaration.kind === BodyDeclarationKind.Function) {
    const f = declaration.value;
    keyword = "function";
    isError = isLoopOrWithBody || isLabeled || isStrictText || (hir.fns[f].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0;
  } else {
    keyword = "class";
    isError = true;
  }
  if (isError) earlyErrorAt(self, [file, hir.stmts[s].start, hir.stmts[s].loc.end], 1156, [{ kind: ArgKind.Text, value: keyword }]);
}

function checkModuleSyntaxPosition(
  self: Checker,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  file: FileId,
  s: StmtId,
  code: u32,
): void {
  "use inline";
  const parentOfStmt = bound.parentOfStmt(s);
  if (!(parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)) {
    earlyGrammarErrorAt(self, [file, hir.stmts[s].start, 0], code, []);
  }
}

function checkImportAttributeValues(self: Checker, hir: Pinned<FileInInArena>, file: FileId, s: StmtId): void {
  const attributes = exprIdSome(fileInStatementImportAttributes(hir, s));
  if (attributes === null) return;
  const kind = hir.exprs[attributes].kind;
  if (kind.kind !== ExprKindTag.Object) return;
  const props = kind.value;
  const notStringLiteral = EXPR_FLAGS_TEMPLATE_LITERAL | EXPR_FLAGS_PARENTHESIZED;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const value = exprIdSome(hir.props[p].value);
    if (value === null) continue;
    const isString = hir.exprs[value].kind.kind === ExprKindTag.String && (fileInExprFlags(hir, value) & notStringLiteral) === 0;
    if (!isString && hir.exprs[value].kind.kind !== ExprKindTag.Missing) {
      earlyErrorAt(self, [file, startOf(self, file, value), endOfExpr(self, file, value)], 2858, []);
    }
  }
}

function statementParent(bound: Pinned<BoundInInArena>, s: StmtId): StmtId | null {
  "use inline";
  const parentOfStmt = bound.parentOfStmt(s);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const parent = parentOfStmt.value;
    return stmtIdSome(parent);
  }
  return null;
}

function isLoopHead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, s: StmtId): boolean {
  const parent = statementParent(bound, s);
  if (parent === null) return false;
  const kind = hir.stmts[parent].kind;
  switch (kind.kind) {
    case StmtKindTag.For: {
      const head = kind.init;
      if (head === s) return true;
      break;
    }
    case StmtKindTag.ForIn: {
      const head = kind.left;
      if (head === s) return true;
      break;
    }
    case StmtKindTag.ForOf: {
      const head = kind.left;
      if (head === s) return true;
      break;
    }
  }
  return false;
}
