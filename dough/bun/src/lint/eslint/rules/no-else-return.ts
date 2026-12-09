"use on demand";
"use among threads";
import { Buf, trimAsciiEnd } from "../../../../rust/buf.ts";
import { NOTHING, cut, endsWithText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  Reference,
  type Scope,
  ScopeKind,
  SemanticSymbol,
  declarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import { isOnSameLine as sourceIsOnSameLine } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, firstToken, lastToken, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import { isStatementListParent } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { FixTracker } from "../../utils/fix-tracker.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `else` blocks after `return` statements in `if` statements. */
export class NoElseReturn implements Value {
  constructor(readonly allowsElseIf: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-else-return", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  static new(options: Lasting<Json[]>): NoElseReturn {
    "use inline";
    return new NoElseReturn(objectBoolOr(optionsObject(options, 0), "allowElseIf", true));
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoElseReturn>>): void {
    const statementIf = statement.asIf();
    let consequent: Stmt;
    let elseNode: Stmt;
    {
      if (statementIf === null || statementIf[2] === null) return;
      const yes = statementIf[1];
      const no = statementIf[2];
      if (!alwaysReturns(yes)) return;
      consequent = yes;
      elseNode = no;
    }
    let consequent2 = consequent;
    let elseNode2 = elseNode;
    // Skip the `if` of an `else if`, and places where removing the `else` would change what the following statement
    // belongs to.
    if (!isStatementListParent(statement.parent())) return;
    if (this.allowsElseIf) {
      for (let item = elseNode2.asIf(); item !== null; item = elseNode2.asIf()) {
        const [, yes, no] = item;
        if (!(no !== null && alwaysReturns(yes))) return;
        consequent2 = yes;
        elseNode2 = no;
      }
    }
    // oxlint reports at the statement that returns. Disable comments apply to the span between the branches.
    const returning = returningStatement(consequent2);
    let report: Pinned<Report>;
    if (returning !== null && cx.base.file.language.isOxlint) {
      const start = consequent2.span().end;
      const end = elseNode2.span().start;
      report = pinned(
        cx
          .report(returning, UNEXPECTED)
          .calledWith(statement)
          .commentsApplyAt(Span.new(start, end))
          .firstLabel_2("This consequent block always returns,")
          .label(Span.new(start, end), "Making this `else` block unnecessary."),
      );
    } else {
      report = pinned(cx.report(elseNode2, UNEXPECTED));
    }
    const gone = pinned(
      report.fix((fixer: File): Pinned<Fix> | null => {
        if (fixer.language.isOxlint) return fixAsOxlint(fixer, elseNode2, consequent2);
        return fix(fixer, elseNode2, consequent2);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unnecessary 'else' after 'return'.");

/**
 * ESLint's `isSafeToDeclare`: true if `names` can be declared in `scope` without a conflict and without capturing a
 * reference.
 */
function isSafeToDeclare(names: Lasting<Name[]>, scope: Scope): boolean {
  if (names.length === 0) return true;
  const functionScope = scope.variableScope();
  // Names that are declared here, or `arguments` if it's used.
  const file = scope.file;
  const [from, end]: [usize, usize] = semanticVariables(file).rangeOfScope(scope.id);
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const symbol = SemanticSymbol.at(file, i >>> 0);
    const name = symbol.getName();
    if (names.some(other => other.eq2(name))) {
      const file = symbol.file;
      const variable = symbol.variable();
      const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls: Lasting<Decl[]> = symbolVariable !== null ? semanticVariables(symbolFile).declarationsOf(symbolVariable) : [];
      let declaration: Declaration | null = null;
      for (const decl of decls) {
        declaration = newDeclaration(symbolFile, decl);
        break;
      }
      let holds = declaration !== null;
      if (!holds) {
        const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
        referenceList(symbol.file).all.all();
        const ofVariable2 = referenceList(symbol.file).ofVariable(symbol.index);
        referenceList(symbol.file).all.all();
        holds = 0 < ofVariable2.length;
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  if (found) return false;
  if (!scope.eq2(functionScope)) {
    const upper = scope.parent();
    if (upper !== null && upper.kind() === ScopeKind.Catch) {
      const file = upper.file;
      const [from2, end]: [usize, usize] = semanticVariables(file).rangeOfScope(upper.id);
      if (
        anyFrom(from2, end, i => {
          const name = SemanticSymbol.at(file, i >>> 0).getName();
          return names.some(other => other.eq2(name));
        })
      ) {
        return false;
      }
    }
  }
  const { file: file2, id } = scope;
  const tree = scopeTree(file2);
  const variables = semanticVariables(file2);
  const inIt = referenceList(file2).inScopesInSomeOrder(id, scope.data().last);
  const all = referenceList(file2).all.all();
  let holds: boolean = false;
  for (const item of inIt) {
    const it = new Reference(file2, all[item]);
    const at = it.raw.variable;
    if (at < variables.list.length) {
      const variable = variables.list.room[at];
      if (!!tree.contains(id, variable.scope)) continue;
    }
    const name = it.getName();
    if (names.some(other => other.eq2(name))) {
      holds = true;
      break;
    }
  }
  if (holds) return false;
  // A `var` in this block is hoisted out of it.
  if (!scope.eq2(functionScope)) {
    const block = scope.span();
    const file = functionScope.file;
    const [from2, end]: [usize, usize] = semanticVariables(file).rangeOfScope(functionScope.id);
    let holds: boolean = false;
    for (let i = from2; i < end; i++) {
      const it = SemanticSymbol.at(file, i >>> 0);
      const name = it.getName();
      if (names.some(other => other.eq2(name))) {
        const file = it.file;
        const variable = it.variable();
        const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
        let left: Lasting<Declaration[]> = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        let holds2: boolean = false;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const node2 = declarationNode(left2[0]);
          if (node2 === null) continue;
          if (block.contains(estreeSpan(node2))) {
            holds2 = true;
            break;
          }
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
    }
    if (holds) return false;
  }
  return true;
}

/** ESLint's `isSafeFromNameCollisions`: true if `elseNode`'s declarations can be moved to `scope`, which encloses it. */
function isSafeFromNameCollisions(elseNode: Stmt, scope: Scope): boolean {
  // Engines differ in how they hoist a conditionally declared function.
  const kind = elseNode.kind();
  if (kind.kind === StmtKindTag.Fn) return false;
  if (kind.kind !== StmtKindTag.Block) return true;
  const elseScope = nodeScope({ kind: NodeKind.Stmt, value: elseNode });
  if (!nodeEq(elseScope.node(), { kind: NodeKind.Stmt, value: elseNode }) || elseScope.parent()?.eq2(scope) !== true) return true;
  const file = elseScope.file;
  const [from, end]: [usize, usize] = semanticVariables(file).rangeOfScope(elseScope.id);
  const names = pinned(new Vec<Name>());
  names.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) names.push(SemanticSymbol.at(file, i >>> 0).getName());
  return isSafeToDeclare(names.all(), scope);
}

/** True if `token` could continue the previous statement, if that doesn't end with a `;`. */
function canContinueStatement(token: TokensToken): boolean {
  const all = token.text();
  if (all.length > 0 && (all[0] === 40 || all[0] === 91 || all[0] === 47 || all[0] === 43 || all[0] === 96 || all[0] === 45)) return true;
  return false;
}

/** `consequent` is the consequent of the `if` whose `else` is `elseNode`. */
function fix(fixer: File, elseNode: Stmt, consequent: Stmt): Pinned<Fix> | null {
  if (!isSafeFromNameCollisions(elseNode, nodeScope(elseNode.parent()))) return null;
  const startToken = firstToken(fixer, elseNode);
  if (startToken === null) return null;
  const elseToken = tokenBefore(fixer, startToken);
  if (elseToken === null) return null;
  const lastIfToken = tokenBefore(fixer, elseToken);
  if (lastIfToken === null) return null;
  const isBlock = startToken.isPunctuator("{");
  let firstTokenOfElseBlock: TokensToken;
  if (isBlock) {
    const after = tokenAfter(fixer, startToken);
    if (after === null) return null;
    firstTokenOfElseBlock = after;
  } else {
    firstTokenOfElseBlock = startToken;
  }
  const ifBlockMaybeUnsafe = consequent.asBlock() === null && !lastIfToken.is(";");
  if (ifBlockMaybeUnsafe && canContinueStatement(firstTokenOfElseBlock)) return null;
  const endToken = lastToken(fixer, elseNode);
  if (endToken === null) return null;
  const lastTokenOfElseBlock = tokenBefore(fixer, endToken);
  if (lastTokenOfElseBlock === null) return null;
  if (!lastTokenOfElseBlock.is(";")) {
    const nextToken = tokenAfter(fixer, endToken);
    if (nextToken !== null) {
      const isOnSameLine = sourceIsOnSameLine(fixer, nextToken.raw.start, lastTokenOfElseBlock.raw.start);
      if (canContinueStatement(nextToken) || (isOnSameLine && !nextToken.is("}"))) return null;
    }
  }
  const fixedSource = isBlock ? slice(fixer, elseNode.span().shrink(1, 1)) : elseNode.text();
  // The fix covers the whole function, so nothing else is moved into the same scope in the same pass.
  return FixTracker.new(fixer)
    .retainEnclosingFunction(elseNode)
    .replaceTextRange(Span.new(elseToken.raw.start, elseNode.span().end), fixedSource);
}

/**
 * oxlint 1.87's fix. It replaces everything after `consequent`, so whatever surrounds the `else` is removed too. It
 * only looks for the block's declared names in the scope that contains the `if`. Where ESLint has no fix because two
 * statements would merge, it adds a line break or a `;`.
 */
function fixAsOxlint(fixer: File, elseNode: Stmt, consequent: Stmt): Pinned<Fix> | null {
  const kind = elseNode.kind();
  if (kind.kind === StmtKindTag.Fn) return null;
  let movedSpan: Span;
  let last: Stmt | null;
  if (kind.kind === StmtKindTag.Block) {
    const body = kind.value;
    const scope = nodeScope(elseNode.parent());
    const elseScope = nodeScope({ kind: NodeKind.Stmt, value: elseNode });
    // For oxc nothing declares `arguments`, and a `catch` parameter is in its block's scope.
    const parent = scope.parent();
    const catchScope = parent !== null && parent.kind() === ScopeKind.Catch ? parent : null;
    let holds = nodeEq(elseScope.node(), { kind: NodeKind.Stmt, value: elseNode });
    if (holds) {
      const file = elseScope.file;
      const [from, end]: [usize, usize] = semanticVariables(file).rangeOfScope(elseScope.id);
      holds = anyFrom(from, end, i => {
        const name = SemanticSymbol.at(file, i >>> 0).getName();
        const scopeName = scope.getName(name);
        return (scopeName !== null && !scopeName.isImplicitArguments()) || (catchScope !== null && catchScope.getName(name) !== null);
      });
    }
    if (holds) return null;
    movedSpan = elseNode.span().shrink(1, 1);
    last = body.last(Stmt);
  } else {
    movedSpan = elseNode.span();
    last = elseNode;
  }
  const start = consequent.span().end;
  const end = elseNode.span().end;
  const tag = consequent.tag();
  const needsNewline = (tag === StmtTag.Expr || tag === StmtTag.Return) && !endsWithText(consequent.text(), ";");
  const isOpen =
    last !== null &&
    holdsFor(trimAsciiEnd(last.text()), all => !(all.length > 0 && (all[all.length - 1] === 59 || all[all.length - 1] === 125)));
  const after = end <= fixer.hir.text.length ? cut(fixer.hir.text, end) : NOTHING;
  let next: u8 | null = null;
  for (const item of after) {
    if (!(item === 32 || item === 9 || item === 11 || item === 12)) {
      next = item;
      break;
    }
  }
  const needsSemicolon = isOpen && next !== null && !(next === 10 || next === 13 || next === 125 || next === 59);
  const newline = needsNewline ? letters("\n") : NOTHING;
  const semicolon = needsSemicolon ? letters(";") : NOTHING;
  const text = slice(fixer, movedSpan);
  const x = Span.new(start, end);
  const all = pinned(new Buf());
  for (const item of [newline, text, semicolon] as const) all.add(item);
  return fixerReplace<Span, Pinned<Buf>>(fixer, x, all);
}

function isReturn(statement: Stmt): boolean {
  return statement.tag() === StmtTag.Return;
}

/** ESLint's `naiveHasReturn`: a `return`, or a block that ends with one. */
function naiveHasReturn(statement: Stmt): boolean {
  const body = statement.asBlock();
  if (body !== null) {
    const statement = body.last(Stmt);
    return statement !== null && isReturn(statement);
  }
  return isReturn(statement);
}

/** ESLint's `checkForReturnOrIf`: a `return`, or an `if` that returns on both branches. */
function checkForReturnOrIf(statement: Stmt): boolean {
  const statementIf = statement.asIf();
  if (statementIf !== null && statementIf[2] !== null) {
    const yes = statementIf[1];
    const no = statementIf[2];
    return naiveHasReturn(no) && naiveHasReturn(yes);
  }
  return isReturn(statement);
}

/** ESLint's `alwaysReturns`. */
function alwaysReturns(statement: Stmt): boolean {
  const body = statement.asBlock();
  if (body !== null) return body.some(Stmt, stmt => checkForReturnOrIf(stmt));
  return checkForReturnOrIf(statement);
}

/** Returns the statement that makes `alwaysReturns` true. */
function returningStatement(statement: Stmt): Stmt | null {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Block) {
    const body = kind.value;
    return body.find(Stmt, stmt => checkForReturnOrIf(stmt));
  }
  return statement;
}
