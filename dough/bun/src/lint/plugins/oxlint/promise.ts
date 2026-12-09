"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Call, type Expr, ExprKindTag, OfExprExpr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Node, NodeKind, getValueOfNode } from "../../ast/walk.ts";
import { getInnerExpression, getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { On } from "../../rule.ts";
import {
  type Declaration,
  DeclarationTag,
  declarationIsCatchParameter,
  declarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";

export const PROMISE_STATIC_METHODS: Lasting<string[]> = ["all", "allSettled", "any", "race", "reject", "resolve", "try", "withResolvers"];

/** The calls for which `isPromise` can return `Some`. */
export const PROMISE_CALLS: Pinned<On> = On.new().methodCalls(["then", "catch", "finally"]).methodCalls(PROMISE_STATIC_METHODS);

/** The method's name, if the call is `hello.then()`, `hello.catch()`, `hello.finally()` or a static `Promise` method. */
export function isPromise(callExpr: Call): Name | null {
  const memberExpr = getMemberExpr(callExpr.callee());
  if (memberExpr === null) return null;
  const propName = staticPropertyName(memberExpr);
  if (propName === null) return null;
  const name = propName.bytes();
  let isPromise2: boolean = isText(name, "then") || isText(name, "catch") || isText(name, "finally");
  if (!isPromise2) {
    let some = PROMISE_STATIC_METHODS.some(x => isText(name, x));
    if (some) {
      const memberExprObject = memberExpr.object();
      if (memberExprObject === null) return null;
      some = getInnerExpression(memberExprObject).isIdent("Promise");
    }
    isPromise2 = some;
  }
  return isPromise2 ? propName : null;
}

/** Like `isPromise`, but returns `null` if the receiver is known not to be a promise. */
export function isPromiseWithContext(callExpr: Call): Name | null {
  const propName = isPromise(callExpr);
  if (propName === null) return null;
  if (!propName.isAny(["then", "catch", "finally"])) return propName;
  const memberExpr = getMemberExpr(callExpr.callee());
  if (memberExpr === null) return null;
  const receiver = memberExpr.object();
  if (receiver === null) return null;
  return !isNotPromise(receiver) ? propName : null;
}

/** `classify_receiver(..) == ReceiverKind::NotPromise` */
function isNotPromise(receiver: Expr): boolean {
  let at = receiver;
  // `const a = b, b = a` is a cycle.
  const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
  while (seen.insert(at)) {
    at = getInnerExpression(at);
    const kind = at.kind();
    switch (kind.kind) {
      case ExprKindTag.New: {
        const newExpr = kind.value;
        return !isPromiseConstructor(newExpr);
      }
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
        return true;
      case ExprKindTag.Ident: {
        const it = at.symbol();
        let semanticDeclaration: Declaration | null;
        if (it !== null) {
          const file = it.file;
          const variable = it.variable();
          const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          const file2 = it.file;
          const variable2 = it.variable();
          const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
          let found: Declaration | null = null;
          for (const decl of decls) {
            found = newDeclaration(file2, decl);
            break;
          }
          semanticDeclaration = found;
        } else {
          semanticDeclaration = null;
        }
        const declaration = semanticDeclaration !== null && !declarationIsCatchParameter(semanticDeclaration) ? semanticDeclaration : null;
        const declaration2: [Declaration, Node | null] | null = declaration !== null ? [declaration, declarationNode(declaration)] : null;
        if (!(
          declaration2 !== null &&
          declaration2[0].kind === DeclarationTag.Var &&
          declaration2[1] !== null &&
          declaration2[1].kind === NodeKind.VarDecl
        ))
          return false;
        const declarator = getValueOfNode(declaration2[1]);
        const init = declarator.init();
        if (init !== null) at = init;
        else return false;
        break;
      }
      default:
        return false;
    }
  }
  return false;
}

export function isPromiseConstructor(newExpr: Call): boolean {
  return getInnerExpression(newExpr.callee()).isIdent("Promise");
}
