"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag, type Template } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, isGlobalReferenceName, isSpecificId, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { DIRNAME_OR_FILENAME_BITS } from "../../tables.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows string concatenation with `__dirname` and `__filename`. */
export class NoPathConcat implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-path-concat", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Add]).withExprs([ExprTag.Template]);
  }

  static new(given: Lasting<Json[]>): NoPathConcat {
    return new NoPathConcat();
  }

  start(file: File): true | null {
    if (!DIRNAME_OR_FILENAME_BITS.some(x => mentionsBit(file, x))) return null;
    return true;
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoPathConcat>>): void {
    const binary2 = e.asBinary();
    if (binary2 !== null) {
      const [, left, right] = binary2;
      if (isDirnameOrFilename(left) && startsWithPathSeparator({ kind: StartKind.Expr, value: right })) cx.report(e, NO_PATH_CONCAT).drop();
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoPathConcat>>): void {
    const template = e.asTemplate();
    if (template === null) return;
    let count = 0;
    for (const expr2 of template.getExprs().each(Expr)) {
      const i = count++;
      if (isDirnameOrFilename(expr2) && startsWithPathSeparator({ kind: StartKind.TemplateElement, first: template, second: i + 1 })) {
        cx.report(e, NO_PATH_CONCAT).drop();
      }
    }
  }
}

const NO_PATH_CONCAT: Message = Message.new("", "Use `path.join()` or `path.resolve()` instead of string concatenation");

function isDirnameOrFilename(expr: Expr): boolean {
  return isGlobalReferenceName(expr, "__dirname") || isGlobalReferenceName(expr, "__filename");
}

/** `path.sep` */
function isPathSep(expr: Expr): boolean {
  const member = getInnerExpression(expr);
  if (staticPropertyName(member)?.is("sep") !== true) return false;
  const memberObject = member.object();
  return memberObject !== null && isSpecificId(memberObject, "path");
}

/** The first piece of a concatenated string. */
const enum StartKind {
  Expr,
  /** A template, starting at the quasi with this index. */
  TemplateElement,
}
type Start =
  | { readonly kind: StartKind.Expr; readonly value: Expr }
  | { readonly kind: StartKind.TemplateElement; readonly first: Template; readonly second: usize };

/** `startsWithPathSeparator`, `template_element_starts_with_path_separator` */
function startsWithPathSeparator(start: Start): boolean {
  const pending = pinned(new Vec<Start>(320));
  pending.push(start);
  while (pending.length > 0) {
    const start = pending.pop();
    if (start.kind !== StartKind.Expr) {
      const { first: template, second: i } = start;
      if (i < template.quasiCount()) {
        const text = template.cooked(i);
        if (text !== null) {
          const all = text.bytes();
          if (all.length > 0 && (all[0] === 47 || all[0] === 92)) return true;
        }
        const exprs = template.getExprs().get(i, Expr);
        if (exprs !== null) pending.push({ kind: StartKind.Expr, value: exprs });
      }
      continue;
    }
    const expr = start.value;
    const kind = expr.kind();
    switch (kind.kind) {
      case ExprKindTag.String: {
        const all = kind.value.bytes();
        if (all.length > 0 && (all[0] === 47 || all[0] === 92)) return true;
        continue;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        pending.push({ kind: StartKind.TemplateElement, first: template, second: 0 });
        continue;
      }
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.Add: {
            const left = kind.left;
            pending.push({ kind: StartKind.Expr, value: left });
            continue;
          }
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish: {
            const { left, right } = kind;
            pending.push({ kind: StartKind.Expr, value: left });
            pending.push({ kind: StartKind.Expr, value: right });
            continue;
          }
          case BinOp.Comma: {
            const last = kind.right;
            pending.push({ kind: StartKind.Expr, value: last });
            continue;
          }
        }
        break;
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        pending.push({ kind: StartKind.Expr, value: yes });
        pending.push({ kind: StartKind.Expr, value: no });
        continue;
      }
      case ExprKindTag.Assign: {
        const last = kind.value;
        pending.push({ kind: StartKind.Expr, value: last });
        continue;
      }
    }
    if (isPathSep(expr)) return true;
  }
  return false;
}
