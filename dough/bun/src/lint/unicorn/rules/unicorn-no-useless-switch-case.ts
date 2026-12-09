"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Iter } from "../../ast/index.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isEmptyStmt } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows useless `default` cases in `switch` statements. */
export class NoUselessSwitchCase implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-switch-case", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  static new(given: Lasting<Json[]>): NoUselessSwitchCase {
    return new NoUselessSwitchCase();
  }

  onStmt(switchStatement: Stmt, cx: Pinned<Cx<NoUselessSwitchCase>>): void {
    const kind = switchStatement.kind();
    if (kind.kind !== StmtKindTag.Switch) return;
    const cases = kind.cases;
    // There must be exactly one `default`, and it must be the last case.
    const casesCase = cases.last(Case);
    if (!(casesCase !== null && casesCase.test() === null)) return;
    let count = 0;
    for (const case2 of cases.each(Case)) {
      if (case2.test() !== null) continue;
      count++;
    }
    if (count !== 1) return;
    const iterator: Pinned<Iter<Case>> = cases.iter();
    let count2 = 0;
    for (;;) {
      const it: Case | null = iterator.nextBack(Case);
      if (it === null) break;
      if (!(count2++ >= 1)) continue;
      if (!it.body().every(Stmt, stmt2 => !!isEmptyStmt(stmt2))) break;
      cx.report(it, NO_USELESS_SWITCH_CASE)
        .suggest(REMOVE_THIS_CASE, fixer => pinned(fixerRemove(fixer, it)))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_USELESS_SWITCH_CASE: Message = Message.new("", "Useless case in switch statement.");
const REMOVE_THIS_CASE: Message = Message.new("", "Remove this case.");
