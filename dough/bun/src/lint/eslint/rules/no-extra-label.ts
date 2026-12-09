"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsExistBetween } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isBreakableStatement } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary labels. */
export class NoExtraLabel implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-extra-label", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Break, StmtTag.Continue]);
  }

  static new(given: Lasting<Json[]>): NoExtraLabel {
    return new NoExtraLabel();
  }

  start(given: File): Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoExtraLabel, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>>): void {
    const label = statement.label();
    if (label === null) return;
    if (!isUnnecessary(statement, label.name, cx)) return;
    const gone = pinned(
      cx
        .report(label, UNEXPECTED)
        .data("name", label)
        .fix(fixer => {
          const keywordLen = statement.tag() === StmtTag.Break ? "break".length : "continue".length;
          const afterKeyword = Span.empty((statement.span().start + (keywordLen >>> 0)) >>> 0);
          return !commentsExistBetween(fixer, afterKeyword, label) ? pinned(fixerRemove(fixer, afterKeyword.to(label.span()))) : null;
        }),
    );
    gone.drop();
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "This label '{{name}}' is unnecessary.");

/**
 * True if the innermost loop or `switch` around `statement` has the label `label`. No statement in between can have
 * it, because a label can't be declared twice.
 */
function isUnnecessary(
  statement: Stmt,
  label: Name,
  cx: Pinned<Cx<NoExtraLabel, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>>,
): boolean {
  const breakable = cx.state.find_2({ kind: NodeKind.Stmt, value: statement }, (given, ancestor) => {
    if (ancestor.kind === NodeKind.Stmt) {
      const ancestor2 = ancestor.value;
      return isBreakableStatement(ancestor2) ? ancestor2 : undefined;
    }
    if (ancestor.kind === NodeKind.Func) return null;
    return undefined;
  });
  const stmt = breakable !== undefined ? breakable : null;
  const node = stmt !== null ? stmt.parent() : null;
  if (node !== null && node.kind === NodeKind.Stmt) {
    const parent = node.value;
    const labeled = parent.asLabeled();
    if (labeled !== null && labeled[0].eq2(label)) return true;
  }
  return false;
}
