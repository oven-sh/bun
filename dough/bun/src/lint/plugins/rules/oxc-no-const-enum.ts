"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { endOfTokenBefore } from "../../../ahead.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { FLAGS_CONST } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow TypeScript `const enum` */
export class NoConstEnum implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-const-enum", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Enum]);
  }

  static new(given: Lasting<Json[]>): NoConstEnum {
    return new NoConstEnum();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoConstEnum>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Enum) return;
    const enumDecl = kind.value;
    if ((enumDecl.flags() & FLAGS_CONST) === 0) return;
    // oxlint reports five characters from here even if the statement starts with `declare`.
    const start = statement.spanWithoutExport().start;
    const gone = pinned(
      cx.report(Span.new(start, (start + 5) >>> 0), NO_CONST_ENUM).fix(fixer => {
        const keyword = Math.max(endOfTokenBefore(fixer, enumDecl.getName().span().start) - 4, 0);
        const before = Span.new(start, keyword);
        return commentsIn(fixer, before).next() === null ? pinned(fixerRemove(fixer, before)) : null;
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_CONST_ENUM: Message = Message.new("", "Unexpected const enum");
