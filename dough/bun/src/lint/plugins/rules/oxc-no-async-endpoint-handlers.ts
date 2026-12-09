"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { Func, Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, OfExprExpr } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the use of `async` functions as Express endpoint handlers. */
export class NoAsyncEndpointHandlers implements Value {
  constructor(readonly allowedNames: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-async-endpoint-handlers", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(ROUTER_HANDLER_METHOD_NAMES);
  }

  static new(options: Lasting<Json[]>): NoAsyncEndpointHandlers {
    const allowedNames = mappedList<string, string>(objectStrings(optionsObject(options, 0), "allowedNames").all(), item => item);
    return new NoAsyncEndpointHandlers(allowedNames);
  }

  start(file: File): true | null {
    const end = file.hir.fns.length;
    let found: boolean = false;
    for (let i = 0; i < end; i++) {
      const fromRaw = Func.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      if (fromRaw.isAsync()) {
        found = true;
        break;
      }
    }
    return found ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAsyncEndpointHandlers>>): void {
    const call = e.asCall();
    const name = call !== null ? asEndpointRegistration(call) : null;
    if (name === null) return;
    const endpoint = name[0];
    const args = pinned(name[1].copy());
    const iterator: Pinned<Iter<Expr>> = args.copy();
    for (let arg: Expr | null = iterator.next(Expr); arg !== null; arg = iterator.next(Expr)) {
      if (arg.tag() === ExprTag.Spread) continue;
      this.checkEndpointArg(endpoint, arg, cx);
    }
  }

  checkEndpointArg(endpoint: Name | null, arg: Expr, cx: Pinned<Cx<NoAsyncEndpointHandlers>>): void {
    let at = getInnerExpression(arg);
    let registeredAt: Span | null = null as Span | null;
    // `const a = b, b = a` is a cycle.
    const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
    let handler: Func;
    for (;;) {
      const kind = at.kind();
      if (kind.kind === ExprKindTag.Ident) {
        if (registeredAt === null) registeredAt = at.span();
        const it = at.symbol();
        if (it === null) return;
        const file = it.file;
        const variable = it.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let declaration2: Declaration | null = null;
        for (const decl of decls) {
          declaration2 = newDeclaration(file2, decl);
          break;
        }
        if (declaration2 === null) return;
        const declaration = declaration2;
        const declarationNode = lintSemanticDeclarationNode(declaration);
        if (declaration.kind === DeclarationTag.Fn) {
          handler = declaration.value;
          break;
        }
        if (!(declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) return;
        const declarator = declarationNode.value;
        // In oxlint's AST a parenthesized expression is neither an identifier nor a function.
        const init = declarator.init();
        if (!(init !== null && !init.isParenthesized())) return;
        const ident = init.asIdent();
        const isItself = ident !== null && isSomeAnd(declarator.pat().asIdent(), ident2 => ident2.eq2(ident));
        if (isItself || !seen.insert(init)) return;
        at = init;
      } else {
        if (kind.kind === ExprKindTag.Fn) {
          const func = kind.value;
          if (isEndpointHandler(func)) {
            handler = func;
            break;
          }
        }
        return;
      }
    }
    const handler2 = handler;
    if (!handler2.isAsync()) return;
    const name = handler2.getName();
    if (name !== null && this.allowedNames.all().some(x => name.name.is(x))) return;
    const start = handler2.estreeSpan().start;
    const report =
      endpoint !== null
        ? pinned(cx.report(Span.new(start, (start + 5) >>> 0), NO_ASYNC_HANDLERS_FOR).data("endpoint", endpoint))
        : pinned(cx.report(Span.new(start, (start + 5) >>> 0), NO_ASYNC_HANDLERS));
    const report2 = pinned(
      report.labelsWith(labels => {
        const name2 = handler2.getName();
        const name = name2 !== null ? ` '${asUtf8(name2.name.bytes())}'` : null;
        const name3 = name ?? "";
        const registeredAt2 = registeredAt;
        if (registeredAt2 === null) {
          labels.first_2(`Async handler${name3} is used here`);
          return;
        }
        const x = endpoint !== null ? ` for route \`${asUtf8(endpoint.bytes())}\`` : null;
        const route = x ?? "";
        labels.first_2(`Async handler${name3} is declared here`);
        labels.push_2(registeredAt2, `and is registered here${route}`);
      }),
    );
    let report2Lives = true;
    try {
      const registeredAt2 = registeredAt;
      if (registeredAt2 !== null) {
        report2Lives = false;
        report2.commentsApplyAt(registeredAt2).drop();
        return;
      }
      return;
    } finally {
      if (report2Lives) report2.drop();
    }
  }
}

const NO_ASYNC_HANDLERS: Message = Message.new("", "Express endpoint handler should not be `async`.");
const NO_ASYNC_HANDLERS_FOR: Message = Message.new("", "Express endpoint handler for `{{endpoint}}` should not be `async`.");
const ROUTER_HANDLER_METHOD_NAMES: Lasting<string[]> = ["all", "delete", "get", "head", "options", "patch", "post", "put", "use"];

/**
 * If the call registers an endpoint handler or middleware on a route or an Express application object, returns the
 * path, if it's a literal, and the arguments after it.
 */
function asEndpointRegistration(call: Call): [Name | null, Pinned<Iter<Expr>>] | null {
  const first = call.args().first(Expr);
  if (!(first !== null && first.tag() !== ExprTag.Spread)) return null;
  const callee = call.callee();
  const methodName = staticPropertyName(callee);
  if (methodName === null) return null;
  if (!methodName.isAny(ROUTER_HANDLER_METHOD_NAMES) || callee.isParenthesized()) return null;
  const args = pinned(call.args().iter());
  const kind = first.kind();
  let path: Name | null;
  if (first.isParenthesized()) {
    path = null;
  } else if (kind.kind === ExprKindTag.String) {
    path = kind.value;
  } else if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    const templateStatic = template.asStatic();
    if (templateStatic === null) return null;
    path = templateStatic;
  } else {
    path = null;
  }
  if (path !== null) args.next(Expr);
  return [path, args.copy()];
}

/** True if a function expression or arrow function has an endpoint handler's parameters. */
function isEndpointHandler(func: Func): boolean {
  const params = func.params();
  if (params.getLen(Param) > 4 || params.last(Param)?.isRest() === true) return false;
  switch (params.getLen(Param)) {
    case 1: {
      const index = 0 as usize;
      const all: Lasting<string[]> = ["r", "req", "request"];
      const param = params.get(index, Param);
      const name = param !== null ? param.pat().asIdent() : null;
      return name !== null && name.isAny(all);
    }
    case 2: {
      const index = 0 as usize;
      const all: Lasting<string[]> = ["r", "req", "request"];
      const param = params.get(index, Param);
      const name = param !== null ? param.pat().asIdent() : null;
      if (!(name !== null && name.isAny(all))) return false;
      const index2 = 1 as usize;
      const all2: Lasting<string[]> = ["s", "res", "response"];
      const paramsParam = params.get(index2, Param);
      const name2 = paramsParam !== null ? paramsParam.pat().asIdent() : null;
      return name2 !== null && name2.isAny(all2);
    }
    case 3: {
      const index = 0 as usize;
      const all: Lasting<string[]> = ["r", "req", "request"];
      const names = all;
      const param = params.get(index, Param);
      const name = param !== null ? param.pat().asIdent() : null;
      if (name !== null && name.isAny(names)) {
        const index = 1 as usize;
        const all: Lasting<string[]> = ["s", "res", "response"];
        const names2 = all;
        const param = params.get(index, Param);
        const name2 = param !== null ? param.pat().asIdent() : null;
        if (name2 !== null && name2.isAny(names2)) {
          const index = 2 as usize;
          const all: Lasting<string[]> = ["n", "next"];
          const param = params.get(index, Param);
          const name = param !== null ? param.pat().asIdent() : null;
          if (name !== null && name.isAny(all)) return true;
        }
      }
      const index2 = 0 as usize;
      const all2: Lasting<string[]> = ["e", "err", "error", "exception"];
      const paramsParam = params.get(index2, Param);
      const name2 = paramsParam !== null ? paramsParam.pat().asIdent() : null;
      if (!(name2 !== null && name2.isAny(all2))) return false;
      const index3 = 1 as usize;
      const all3: Lasting<string[]> = ["r", "req", "request"];
      const param2 = params.get(index3, Param);
      const name3 = param2 !== null ? param2.pat().asIdent() : null;
      if (!(name3 !== null && name3.isAny(all3))) return false;
      const index4 = 2 as usize;
      const all4: Lasting<string[]> = ["s", "res", "response"];
      const param3 = params.get(index4, Param);
      const name4 = param3 !== null ? param3.pat().asIdent() : null;
      return name4 !== null && name4.isAny(all4);
    }
    case 4: {
      const index = 0 as usize;
      const all: Lasting<string[]> = ["e", "err", "error", "exception"];
      const param = params.get(index, Param);
      const name = param !== null ? param.pat().asIdent() : null;
      if (!(name !== null && name.isAny(all))) return false;
      const index2 = 1 as usize;
      const all2: Lasting<string[]> = ["r", "req", "request"];
      const paramsParam = params.get(index2, Param);
      const name2 = paramsParam !== null ? paramsParam.pat().asIdent() : null;
      if (!(name2 !== null && name2.isAny(all2))) return false;
      const index3 = 2 as usize;
      const all3: Lasting<string[]> = ["s", "res", "response"];
      const param2 = params.get(index3, Param);
      const name3 = param2 !== null ? param2.pat().asIdent() : null;
      if (!(name3 !== null && name3.isAny(all3))) return false;
      const index4 = 3 as usize;
      const all4: Lasting<string[]> = ["n", "next"];
      const param3 = params.get(index4, Param);
      const name4 = param3 !== null ? param3.pat().asIdent() : null;
      return name4 !== null && name4.isAny(all4);
    }
    default:
      return false;
  }
}
