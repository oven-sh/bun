"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow equal signs explicitly at the beginning of regular expressions. */
export class NoDivRegex implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-div-regex", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex]);
  }

  static new(given: Lasting<Json[]>): NoDivRegex {
    return new NoDivRegex();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDivRegex>>): void {
    const all = e.text();
    if (!(1 < all.length && all[1] === ch("=")) || (cx.base.file.language.isOxlint && oxlintHasQuantifierAt(e.text(), 2))) return;
    const start = e.span().start;
    const gone = pinned(
      cx.report(e, UNEXPECTED).fix(fixer => pinned(fixerReplace(fixer, Span.new((start + 1) >>> 0, (start + 2) >>> 0), "[=]"))),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "A regular expression literal can be confused with '/='.");

/** oxlint doesn't report `/=+$/`, where the pattern starts with a quantified term instead of a character. */
function oxlintHasQuantifierAt(text: Bytes, at: usize): boolean {
  if (at < text.length && (text[at] === ch("*") || text[at] === ch("+") || text[at] === ch("?"))) return true;
  if (at < text.length && text[at] === ch("{")) {
    // `{1}`, `{1,}`, `{1,2}`
    const from = at + 1;
    const rest = from <= text.length ? cut(text, from) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const after = count <= rest.length ? cut(rest, count) : NOTHING;
    if (count <= 0) return false;
    const max = stripPrefix(after, ",");
    if (max !== null) {
      let count = 0;
      for (const item of max) {
        if (!isAsciiDigit(item)) break;
        count++;
      }
      return count < max.length && max[count] === ch("}");
    }
    return after.length > 0 && after[0] === ch("}");
  }
  return false;
}
