"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope, topLevelScope } from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows anonymous functions and classes as default exports. */
export class NoAnonymousDefaultExport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-anonymous-default-export", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.ExportDefault, StmtTag.Fn, StmtTag.Class]).withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): NoAnonymousDefaultExport {
    return new NoAnonymousDefaultExport();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.ExportDefault, StmtTag.Fn, StmtTag.Class]));
    if (findName(file, "exports") !== null) return on.withExprs([ExprTag.Assign]);
    return on.copy();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
    if (stmt.tag() !== StmtTag.ExportDefault && !stmt.isDefaultExport()) return;
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportDefault:
        unicornNoAnonymousDefaultExportCheck(kind.value, cx);
        return;
      case StmtKindTag.Fn: {
        const func = kind.value;
        if (stmt.isDefaultExport() && func.getName() === null) {
          report(func.estreeSpan(), "function", cx);
          return;
        }
        break;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        if (stmt.isDefaultExport() && class_.getName() === null) {
          report(class_.estreeSpan(), "class", cx);
          return;
        }
        break;
      }
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
    const assign = e.asAssign();
    if (assign !== null) {
      const [, target, value] = assign;
      const tag = getInnerExpression(value).tag();
      if ((tag === ExprTag.Fn || tag === ExprTag.Class) && isCommonJsExport(target)) {
        const iterator = nodeAncestors({ kind: NodeKind.Expr, value: e });
        const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
        let found: Node | null = null;
        for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
          if (it.kind === NodeKind.Expr) {
            switch (it.value.tag()) {
              case ExprTag.As:
              case ExprTag.AsConst:
              case ExprTag.Satisfies:
              case ExprTag.NonNull:
              case ExprTag.Instantiation:
                continue;
            }
          }
          found = it;
          break;
        }
        const x = found !== null && found.kind === NodeKind.Stmt && found.value.tag() === StmtTag.Expr;
        if (x && nodeScope({ kind: NodeKind.Expr, value: e }).id === topLevelScope(cx.base.file).id) {
          unicornNoAnonymousDefaultExportCheck(value, cx);
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ANONYMOUS_DEFAULT_EXPORT: Message = Message.new("", "This {{kind}} default export is missing a name");

function report(span: Span, kind: string, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
  cx.report(span, NO_ANONYMOUS_DEFAULT_EXPORT).data("kind", kind).drop();
}

/** `is_anonymous_class_or_function` */
function unicornNoAnonymousDefaultExportCheck(expr: Expr, cx: Pinned<Cx<NoAnonymousDefaultExport>>): void {
  const kind = getInnerExpression(expr).kind();
  if (kind.kind === ExprKindTag.Class) {
    const class_ = kind.value;
    if (class_.getName() === null) {
      report(class_.estreeSpan(), "class", cx);
      return;
    }
  }
  if (kind.kind === ExprKindTag.Fn) {
    const func = kind.value;
    if (func.getName() === null) report(func.estreeSpan(), "function", cx);
  }
}

/** `exports`, `module.exports` */
function isCommonJsExport(left: Expr): boolean {
  const kind = left.kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value.is("exports");
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    return kind.name.name.is("exports") && getInnerExpression(obj).isIdent("module");
  }
  return false;
}
