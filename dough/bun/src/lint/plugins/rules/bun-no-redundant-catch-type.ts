"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `: unknown` on a `catch` clause's variable, which already has that type with `useUnknownInCatchVariables`. */
export class NoRedundantCatchType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-redundant-catch-type", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Try]);
  }

  static new(given: Lasting<Json[]>): NoRedundantCatchType {
    return new NoRedundantCatchType();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoRedundantCatchType>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Try && kind.param !== null) {
      const param = kind.param;
      const ty = param.ty();
      if (ty !== null) {
        const kind = ty.kind();
        if (kind.kind === TypeKindTag.Keyword && kind.value === Keyword.Unknown) {
          const annotation = Span.new(param.pat().span().end, ty.outerSpan().end);
          cx.report(ty, REDUNDANT_TYPE)
            .fix(fixer => pinned(fixerRemove(fixer, annotation)))
            .drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const REDUNDANT_TYPE: Message = Message.new(
  "redundantType",
  "With `strict` or `useUnknownInCatchVariables`, a `catch` variable is already `unknown`. Remove the annotation.",
);
