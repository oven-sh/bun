"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { isText } from "../../../../rust/bytes.ts";
import { ch } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAncestors, nodeAsStmt, nodeFile, nodeFromExprExpr, nodeSpan } from "../../ast/node.ts";
import { type Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { TokenKind, type TokensToken, tokenBefore } from "../../tokens/index.ts";
import { isStartOfExpressionStatement } from "../ast-utils.ts";
import { estreeSpan, getNodeByRangeIndex } from "../estree-compat.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";

/**
 * typescript-eslint's `isStartOfExpressionStatementNeedingParentheses`: true if code that starts
 * with `firstToken` would, in the node's position, parse as a block, a class declaration or a
 * function declaration.
 */
export function isStartOfExpressionStatementNeedingParentheses(node: Expr, firstToken: TokensToken): boolean {
  const text = firstToken.text();
  return (
    ((text.length === 1 && text[0] === ch("{")) || isText(text, "class") || isText(text, "function")) && isStartOfExpressionStatement(node)
  );
}

/**
 * typescript-eslint's `isStartOfArrowFunctionBodyNeedingParentheses`: true if code that starts
 * with `firstToken` would, in the node's position, parse as an arrow function's block.
 */
export function isStartOfArrowFunctionBodyNeedingParentheses(node: Expr, firstToken: TokensToken): boolean {
  "use inline";
  return firstToken.isPunctuator("{") && isStartOfArrowFunctionBody(nodeFromExprExpr(node));
}

/** True if an arrow function's expression body starts with `node`, outside any parentheses. */
function isStartOfArrowFunctionBody(node: Node): boolean {
  let current = node;
  for (;;) {
    if (current.kind !== NodeKind.Expr) return false;
    const e = current.value;
    if (e.isParenthesized()) return false;
    const parent = e.parent();
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      const body = func.body();
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        if (body2.eq2(e)) return true;
      }
      return false;
    }
    if (nodeSpan(parent).start !== e.span().start) return false;
    current = parent as Node;
  }
}

/**
 * typescript-eslint's `needsPrecedingSemicolon`: true if a `(`, `[` or `` ` `` inserted where the
 * node starts needs a `;` before it. The node is at the start of an expression statement, a class
 * member or an arrow function's body.
 *
 * It's a copy of an earlier version of ESLint's function. `ast_utils::needsPrecedingSemicolon`
 * is the current version, which handles type syntax and class fields.
 */
export function needsPrecedingSemicolon_AstNodeNode(node: Node): boolean {
  const file = nodeFile(node);
  const previous = tokenBefore(file, estreeSpan(node));
  if (previous === null) return false;
  const isPunctuator = previous.raw.kind === TokenKind.Punctuator;
  if (isPunctuator) {
    const text = previous.text();
    if (
      isText(text, "--") ||
      (text.length === 1 && text[0] === ch(";")) ||
      (text.length === 1 && text[0] === ch(":")) ||
      (text.length === 1 && text[0] === ch("{")) ||
      isText(text, "++") ||
      isText(text, "=>")
    )
      return false;
  }
  let previousNode = getNodeByRangeIndex(file, previous.raw.start);
  // In `@d export class C {}` the `ExportNamedDeclaration` starts at the `export`, so a position
  // in the decorator doesn't find anything inside it.
  const iterator = pinned(nodeAncestors(previousNode));
  let exported: Stmt | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const statement = nodeAsStmt(next);
    if (statement === null) continue;
    const exportSpan = statement.exportSpan();
    if (exportSpan !== null && previous.raw.start < exportSpan.start) {
      exported = statement;
      break;
    }
  }
  if (exported !== null) previousNode = exported.parent();
  const stmt = nodeAsStmt(previousNode);
  const previousStatement = stmt !== null ? stmt.kind() : null;
  if (isPunctuator && previous.is(")"))
    return !(
      previousStatement !== null &&
      (previousStatement.kind === StmtKindTag.DoWhile ||
        previousStatement.kind === StmtKindTag.ForIn ||
        previousStatement.kind === StmtKindTag.ForOf ||
        previousStatement.kind === StmtKindTag.For ||
        previousStatement.kind === StmtKindTag.If ||
        previousStatement.kind === StmtKindTag.While ||
        previousStatement.kind === StmtKindTag.With)
    );
  if (isPunctuator && previous.is("}")) {
    switch (previousNode.kind) {
      case NodeKind.Func: {
        const func = previousNode.value;
        // The `BlockStatement` of a `FunctionExpression` that isn't a `MethodDefinition`'s
        // value.
        const bodySpan = func.bodySpan();
        if (!(bodySpan !== null && bodySpan.end === previous.raw.end)) return false;
        const kind = func.kind();
        if (kind === FnKind.Expr) return true;
        if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) {
          if (func.owner().kind === NodeKind.Expr) return true;
          return false;
        }
        return false;
      }
      case NodeKind.Class: {
        const class_ = previousNode.value;
        // The `ClassBody` of a `ClassExpression`.
        return class_.span().end === previous.raw.end && class_.owner().kind === NodeKind.Expr;
      }
      case NodeKind.Expr:
        if (previousNode.value.tag() === ExprTag.Object) return true;
        // The keyword, or the label.
        return false;
      default:
        return false;
    }
  }
  if (previousNode.kind === NodeKind.File) return false;
  const kind = previous.raw.kind;
  if (kind === TokenKind.Identifier || kind === TokenKind.Keyword) {
    const text = previous.text();
    const node = previousNode as Node;
    if (previousStatement !== null && (previousStatement.kind === StmtKindTag.Break || previousStatement.kind === StmtKindTag.Continue))
      return false;
    if (isText(text, "debugger")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.Debugger);
    if (isText(text, "do")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.DoWhile);
    if (isText(text, "else")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.If);
    if (isText(text, "return")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.Return);
    if (isText(text, "yield") && node.kind === NodeKind.Expr) return node.value.tag() !== ExprTag.Yield;
    return true;
  }
  // The module specifier, which isn't a node here.
  if ((previous.raw.kind as TokenKind) === TokenKind.String)
    return !(
      previousStatement !== null &&
      (previousStatement.kind === StmtKindTag.ExportStar ||
        previousStatement.kind === StmtKindTag.ExportNamed ||
        previousStatement.kind === StmtKindTag.Import)
    );
  return true;
}

/**
 * typescript-eslint's `needsPrecedingSemicolon`: true if a `(`, `[` or `` ` `` inserted where the
 * node starts needs a `;` before it. The node is at the start of an expression statement, a class
 * member or an arrow function's body.
 *
 * It's a copy of an earlier version of ESLint's function. `ast_utils::needsPrecedingSemicolon`
 * is the current version, which handles type syntax and class fields.
 */
export function needsPrecedingSemicolon(node: Expr): boolean {
  const node2 = nodeFromExprExpr(node);
  const file = nodeFile(node2);
  const previous = tokenBefore(file, estreeSpan(node2));
  if (previous === null) return false;
  const isPunctuator = previous.raw.kind === TokenKind.Punctuator;
  if (isPunctuator) {
    const text = previous.text();
    if (
      isText(text, "--") ||
      (text.length === 1 && text[0] === ch(";")) ||
      (text.length === 1 && text[0] === ch(":")) ||
      (text.length === 1 && text[0] === ch("{")) ||
      isText(text, "++") ||
      isText(text, "=>")
    )
      return false;
  }
  let previousNode = getNodeByRangeIndex(file, previous.raw.start);
  // In `@d export class C {}` the `ExportNamedDeclaration` starts at the `export`, so a position
  // in the decorator doesn't find anything inside it.
  const iterator = pinned(nodeAncestors(previousNode));
  let exported: Stmt | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const statement = nodeAsStmt(next);
    if (statement === null) continue;
    const exportSpan = statement.exportSpan();
    if (exportSpan !== null && previous.raw.start < exportSpan.start) {
      exported = statement;
      break;
    }
  }
  if (exported !== null) previousNode = exported.parent();
  const stmt = nodeAsStmt(previousNode);
  const previousStatement = stmt !== null ? stmt.kind() : null;
  if (isPunctuator && previous.is(")"))
    return !(
      previousStatement !== null &&
      (previousStatement.kind === StmtKindTag.DoWhile ||
        previousStatement.kind === StmtKindTag.ForIn ||
        previousStatement.kind === StmtKindTag.ForOf ||
        previousStatement.kind === StmtKindTag.For ||
        previousStatement.kind === StmtKindTag.If ||
        previousStatement.kind === StmtKindTag.While ||
        previousStatement.kind === StmtKindTag.With)
    );
  if (isPunctuator && previous.is("}")) {
    switch (previousNode.kind) {
      case NodeKind.Func: {
        const func = previousNode.value;
        // The `BlockStatement` of a `FunctionExpression` that isn't a `MethodDefinition`'s
        // value.
        const bodySpan = func.bodySpan();
        if (!(bodySpan !== null && bodySpan.end === previous.raw.end)) return false;
        const kind = func.kind();
        if (kind === FnKind.Expr) return true;
        if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) {
          if (func.owner().kind === NodeKind.Expr) return true;
          return false;
        }
        return false;
      }
      case NodeKind.Class: {
        const class_ = previousNode.value;
        // The `ClassBody` of a `ClassExpression`.
        return class_.span().end === previous.raw.end && class_.owner().kind === NodeKind.Expr;
      }
      case NodeKind.Expr:
        if (previousNode.value.tag() === ExprTag.Object) return true;
        // The keyword, or the label.
        return false;
      default:
        return false;
    }
  }
  if (previousNode.kind === NodeKind.File) return false;
  const kind = previous.raw.kind;
  if (kind === TokenKind.Identifier || kind === TokenKind.Keyword) {
    const text = previous.text();
    const node = previousNode as Node;
    if (previousStatement !== null && (previousStatement.kind === StmtKindTag.Break || previousStatement.kind === StmtKindTag.Continue))
      return false;
    if (isText(text, "debugger")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.Debugger);
    if (isText(text, "do")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.DoWhile);
    if (isText(text, "else")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.If);
    if (isText(text, "return")) return !(previousStatement !== null && previousStatement.kind === StmtKindTag.Return);
    if (isText(text, "yield") && node.kind === NodeKind.Expr) return node.value.tag() !== ExprTag.Yield;
    return true;
  }
  // The module specifier, which isn't a node here.
  if ((previous.raw.kind as TokenKind) === TokenKind.String)
    return !(
      previousStatement !== null &&
      (previousStatement.kind === StmtKindTag.ExportStar ||
        previousStatement.kind === StmtKindTag.ExportNamed ||
        previousStatement.kind === StmtKindTag.Import)
    );
  return true;
}
