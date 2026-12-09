"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeFromDeclFunc } from "../../ast/node.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { TokenKind, type TokensToken } from "../../tokens/index.ts";
import { isFunction } from "../ast-utils.ts";
import { BinOp, FnKind } from "../../../sema/hir.ts";

/**
 * `node` as its ESTree function: a `Func`, the `Expr`, `Stmt` or `TypeNode` that owns one, or a
 * signature of an interface or a type literal.
 */
function funcOf(node: Node): Func | null {
  switch (node.kind) {
    case NodeKind.Func:
      return node.value;
    case NodeKind.Expr:
      return node.value.asFn();
    case NodeKind.Stmt:
      return node.value.asFn();
    case NodeKind.Type: {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Fn) return kind.value;
      return null;
    }
    case NodeKind.Member: {
      const member = node.value;
      if (member.parent().kind !== NodeKind.Class) return member.func();
      break;
    }
  }
  return null;
}

/** typescript-eslint's `isLogicalOrOperator`. */
export function isLogicalOrOperator(e: Expr): boolean {
  "use inline";
  const binary = e.asBinary();
  if (binary !== null && binary[0] === BinOp.Or) return true;
  return false;
}

/**
 * typescript-eslint's `isFunctionType`: a `TSCallSignatureDeclaration`, a `TSConstructorType`, a
 * `TSConstructSignatureDeclaration`, a `TSDeclareFunction`, a `TSEmptyBodyFunctionExpression`, a
 * `TSFunctionType` or a `TSMethodSignature`. Takes a `Func`, its owner, or the `Member` of an
 * interface or a type literal.
 */
function isFunctionType(node: Node): boolean {
  const func = funcOf(node);
  if (func !== null) {
    switch (func.kind()) {
      case FnKind.CallSignature:
      case FnKind.ConstructSignature:
      case FnKind.FunctionType:
      case FnKind.ConstructorType:
        return true;
      case FnKind.Decl:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        return !func.hasBody();
      default:
        return false;
    }
  } else {
    return false;
  }
}

/**
 * typescript-eslint's `isFunctionType`: a `TSCallSignatureDeclaration`, a `TSConstructorType`, a
 * `TSConstructSignatureDeclaration`, a `TSDeclareFunction`, a `TSEmptyBodyFunctionExpression`, a
 * `TSFunctionType` or a `TSMethodSignature`. Takes a `Func`, its owner, or the `Member` of an
 * interface or a type literal.
 */
export function isFunctionType_DeclFunc(node: Func): boolean {
  const func = funcOf(nodeFromDeclFunc(node));
  if (func !== null) {
    switch (func.kind()) {
      case FnKind.CallSignature:
      case FnKind.ConstructSignature:
      case FnKind.FunctionType:
      case FnKind.ConstructorType:
        return true;
      case FnKind.Decl:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        return !func.hasBody();
      default:
        return false;
    }
  } else {
    return false;
  }
}

/** typescript-eslint's `isFunctionOrFunctionType`. */
export function isFunctionOrFunctionType(node: Func): boolean {
  "use inline";
  const node2 = nodeFromDeclFunc(node);
  return isFunction(node2) || isFunctionType(node2);
}

/** typescript-eslint's `isAwaitKeyword`. */
export function isAwaitKeyword(token: TokensToken): boolean {
  return token.raw.kind === TokenKind.Identifier && token.is("await");
}
