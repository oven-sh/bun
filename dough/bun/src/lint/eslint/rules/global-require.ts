"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `require()` calls to be placed at top-level module scope. */
export class GlobalRequire implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("global-require", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["require"]);
  }

  static new(given: Lasting<Json[]>): GlobalRequire {
    return new GlobalRequire();
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    if (!mentionsBit(file, REQUIRE_BIT)) return null;
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<GlobalRequire, Pinned<AncestorMemo<true>>>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (
      call.callee().isIdent("require") &&
      cx.state.find({ kind: NodeKind.Expr, value: e }, (given: Node, it: Node): true | null => !isAcceptableParent(it) || null) !== null &&
      !isShadowed(call.callee())
    ) {
      cx.report(e, UNEXPECTED).drop();
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected require().");

/** ESLint's `ACCEPTABLE_PARENTS`. */
function isAcceptableParent(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.File:
    case NodeKind.VarDecl:
      return true;
    case NodeKind.Expr:
      switch (node.value.tag()) {
        case ExprTag.Assign:
        case ExprTag.Dot:
        case ExprTag.Index:
        case ExprTag.Call:
        case ExprTag.Cond:
          return true;
        default:
          return false;
      }
      break;
    case NodeKind.Stmt: {
      const statement = node.value;
      const tag = statement.tag();
      if (tag === StmtTag.Expr) return true;
      if (tag === StmtTag.Var) return !statement.isExported();
      return false;
    }
    default:
      return false;
  }
}

/** ESLint's `isShadowed`. */
function isShadowed(callee: Expr): boolean {
  const reference = callee.reference();
  const symbol = reference !== null ? reference.symbol() : null;
  if (symbol === null) return false;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  return found !== null;
}
