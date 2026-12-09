"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, endsWithText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { letters } from "dough";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { slice } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { lastToken, tokenAfter } from "../../tokens/index.ts";
import { areBracesNecessary } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `if` statements as the only statement in `else` blocks. */
export class NoLonelyIf implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-lonely-if", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  static new(given: Lasting<Json[]>): NoLonelyIf {
    return new NoLonelyIf();
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoLonelyIf>>): void {
    const parent = node.parent();
    if (parent.kind === NodeKind.Stmt) {
      const block = parent.value;
      const body = block.asBlock();
      if (body !== null) {
        let found: Stmt | null = null;
        let count = 0;
        for (const stmt2 of body.each(Stmt)) {
          if (!(count++ >= 1)) continue;
          found = stmt2;
          break;
        }
        if (found === null) {
          const parent = block.parent();
          if (parent.kind === NodeKind.Stmt) {
            const outer = parent.value;
            const outerIf = outer.asIf();
            const holds = outerIf !== null && outerIf[2] !== null && outerIf[2].eq(block);
            if (holds && !areBracesNecessary(block) && !(cx.base.file.language.isOxlint && isElseIf(outer))) {
              // oxlint doesn't report after an `else if`.
              const whole = node.span();
              // oxlint reports at the keyword.
              const end = cx.base.file.language.isOxlint ? (whole.start + 2) >>> 0 : whole.end;
              cx.report(Span.new(whole.start, end), UNEXPECTED_LONELY_IF)
                .fix(fixer => fix(fixer, node, block))
                .drop();
            }
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_LONELY_IF: Message = Message.new("unexpectedLonelyIf", "Unexpected if as the only statement in an else block.");

/** `node` is the only statement in `block`, which follows an `else`. */
function fix(fixer: File, node: Stmt, block: Stmt): Pinned<Fix> | null {
  const kind = node.kind();
  if (kind.kind !== StmtKindTag.If) return null;
  const consequent = kind.yes;
  const outer = block.span();
  const inner = node.span();
  // Comments would be lost.
  if (
    !isAllJsWhitespace(slice(fixer, Span.before((outer.start + 1) >>> 0, inner))) ||
    !isAllJsWhitespace(slice(fixer, Span.after(inner, (outer.end - 1) >>> 0)))
  )
    return null;
  // A semicolon would no longer be inserted after the `if` statement.
  if (consequent.asBlock() === null) {
    const lastIfToken = lastToken(fixer, consequent);
    if (lastIfToken === null) return null;
    if (!lastIfToken.is(";")) {
      const after = tokenAfter(fixer, block);
      if (after !== null) {
        const holds =
          lineOf(fixer, consequent.span().end) === lineOf(fixer, after.raw.start) ||
          holdsFor(
            after.text(),
            all => all.length > 0 && (all[0] === 40 || all[0] === 91 || all[0] === 47 || all[0] === 43 || all[0] === 96 || all[0] === 45),
          );
        if (holds || lastIfToken.is("++") || lastIfToken.is("--")) return null;
      }
    }
  }
  const isNextToElse = endsWithText(slice(fixer, Span.before(0, outer)), "else");
  const separator = isNextToElse ? letters(" ") : NOTHING;
  return fixerReplace<Span, Pinned<Buf>>(fixer, outer, concat(separator, node.text()));
}

function isElseIf(statement: Stmt): boolean {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    if (parent2.tag() === StmtTag.If) return true;
  }
  return false;
}
