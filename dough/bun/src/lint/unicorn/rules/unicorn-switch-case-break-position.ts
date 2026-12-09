"use on demand";
"use among threads";
import { type Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent `break`/`return`/`continue`/`throw` position in `case` clauses. */
export class SwitchCaseBreakPosition implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "switch-case-break-position", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().cases();
  }

  static new(given: Lasting<Json[]>): SwitchCaseBreakPosition {
    return new SwitchCaseBreakPosition();
  }

  onCase(switchCase: Case, cx: Pinned<Cx<SwitchCaseBreakPosition>>): void {
    const consequent = switchCase.body();
    if (consequent.getLen(Stmt) !== 2) return;
    const stmt = consequent.first(Stmt);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    const lastStatement = consequent.last(Stmt);
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Block && lastStatement !== null)) return;
    const body = stmtKind.value;
    const tag = lastStatement.tag();
    let keyword: string;
    switch (tag) {
      case StmtTag.Break:
        keyword = "break";
        break;
      case StmtTag.Return:
        keyword = "return";
        break;
      case StmtTag.Continue:
        keyword = "continue";
        break;
      case StmtTag.Throw:
        keyword = "throw";
        break;
      default:
        return;
    }
    if (!body.isEmpty(Stmt)) cx.report(lastStatement, SWITCH_CASE_BREAK_POSITION).data("keyword", keyword).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const SWITCH_CASE_BREAK_POSITION: Message = Message.new("", "Move `{{keyword}}` inside the block statement.");
