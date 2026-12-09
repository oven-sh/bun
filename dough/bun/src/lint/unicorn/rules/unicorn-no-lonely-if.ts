"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { nodeSpan } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `if` statements as the only statement in `if` blocks without `else`. */
export class NoLonelyIf implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-lonely-if", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  static new(given: Lasting<Json[]>): NoLonelyIf {
    return new NoLonelyIf();
  }

  onStmt(ifStmt: Stmt, cx: Pinned<Cx<NoLonelyIf>>): void {
    const ifStmtIf = ifStmt.asIf();
    if (!(ifStmtIf !== null && ifStmtIf[2] === null)) return;
    const ifStmtParent = ifStmt.parent();
    if (ifStmtParent.kind !== NodeKind.Stmt) return;
    const parent = ifStmtParent.value;
    const body = parent.asBlock();
    let isLonely: boolean;
    if (body !== null) {
      let len = body.getLen(Stmt) === 1;
      if (len) {
        const parent2 = parent.parent();
        done2: {
          if (parent2.kind === NodeKind.Stmt) {
            const outer = parent2.value;
            const outerIf = outer.asIf();
            if (outerIf !== null && outerIf[2] === null) {
              len = true;
              break done2;
            }
          }
          len = false;
        }
      }
      isLonely = len;
    } else {
      const parentIf = parent.asIf();
      isLonely = parentIf !== null && parentIf[2] === null;
    }
    if (isLonely) {
      const outer = parent.asBlock() !== null ? nodeSpan(parent.parent()) : parent.span();
      const start = ifStmt.span().start;
      const x = pinned(cx.report(Span.new(start, (start + 2) >>> 0), NO_LONELY_IF));
      const outerStart = outer.start;
      x.label(Span.new(outerStart, (outerStart + 2) >>> 0), "").drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_LONELY_IF: Message = Message.new("", "Unexpected `if` as the only statement in a `if` block without `else`.");
