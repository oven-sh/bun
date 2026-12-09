"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule enforces a non-empty attribute list in `import`/`export` statements and `import()` expressions. */
export class RequireModuleAttributes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "require-module-attributes", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.ImportCall]).withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]);
  }

  static new(given: Lasting<Json[]>): RequireModuleAttributes {
    return new RequireModuleAttributes();
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequireModuleAttributes>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.ImportCall) return;
    const args = kind.args;
    const source = args.first(Expr);
    const options = args.get(1, Expr);
    if (!(source !== null && options !== null)) return;
    const objExpr = getInnerExpression(options);
    const objExprKind = objExpr.kind();
    if (objExprKind.kind !== ExprKindTag.Object) return;
    const properties = objExprKind.value;
    const wholeArgument = source.outerSpan().between(Span.empty(options.outerSpan().end));
    if (properties.isEmpty(Prop)) {
      report(objExpr.span(), "import expression", wholeArgument, cx);
      return;
    }
    // `with: {}`
    let found: [usize, Prop] | null = null;
    let count = 0;
    for (const property of properties.each(Prop)) {
      const i = count++;
      if (property.kind() === PropKind.Init) {
        const key = property.key();
        if (key !== null && !key.isComputed() && key.is("with")) {
          const propertyExpr = property.value();
          if (propertyExpr !== null && isEmptyObjectExpression(getInnerExpression(propertyExpr))) {
            found = [i, property];
            break;
          }
        }
      }
    }
    if (found === null) return;
    const [index, emptyWithProp] = found;
    const value = emptyWithProp.value();
    if (value === null) return;
    const prevProp = index >= 1 ? properties.get(index - 1, Prop) : null;
    const nextProp = properties.get(1, Prop);
    const removed =
      prevProp !== null
        ? Span.new(prevProp.span().end, emptyWithProp.span().end)
        : prevProp === null && nextProp !== null
          ? Span.new(emptyWithProp.span().start, nextProp.span().start)
          : wholeArgument;
    report(value.outerSpan(), "import expression", removed, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<RequireModuleAttributes>>): void {
    const withClause = statement.importAttributes();
    if (withClause !== null && withClause.entries().isEmpty(Prop)) {
      const source = statement.moduleSpecifierSpan();
      if (source !== null) {
        const importType = statement.tag() === StmtTag.Import ? "import statement" : "export statement";
        const braces = withClause.bracesSpan();
        report(braces, importType, Span.new(source.end, braces.end), cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const REQUIRE_MODULE_ATTRIBUTES: Message = Message.new("", "{{import_type}} with empty attribute list is not allowed.");
const REMOVE: Message = Message.new("", "Remove the unused import attribute.");

function report(span: Span, importType: string, removed: Span, cx: Pinned<Cx<RequireModuleAttributes>>): void {
  const gone = pinned(
    cx
      .report(span, REQUIRE_MODULE_ATTRIBUTES)
      .data("import_type", importType)
      .suggest(REMOVE, fixer => pinned(fixerRemove(fixer, removed))),
  );
  gone.drop();
}

function isEmptyObjectExpression(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    if (properties.isEmpty(Prop)) return true;
  }
  return false;
}
