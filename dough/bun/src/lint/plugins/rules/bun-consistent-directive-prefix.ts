"use on demand";
"use among threads";
import { stripPrefix, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiBlank } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, comments } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Require comments that turn rules off and back on to start with the same word.
 *
 * The default is `eslint`, which ESLint, oxlint and `bun lint` all understand.
 */
export class ConsistentDirectivePrefix implements Value {
  constructor(readonly prefersOxlint: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "consistent-directive-prefix", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): ConsistentDirectivePrefix {
    "use inline";
    return new ConsistentDirectivePrefix(objectStr(optionsObject(options, 0), "prefix") === "oxlint");
  }

  finish(cx: Pinned<Cx<ConsistentDirectivePrefix>>): void {
    let expected: string;
    let found: string;
    if (this.prefersOxlint) {
      expected = "oxlint";
      found = "eslint";
    } else {
      expected = "eslint";
      found = "oxlint";
    }
    const expected2 = expected;
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind === TokenKind.Shebang) continue;
      const value = comment.commentValue();
      const text = trimAsciiStart(value);
      const rest = stripPrefix(text, found);
      if (rest !== null && isDirective(rest)) {
        const start = (comment.commentValueSpan().start + ((value.length - text.length) >>> 0)) >>> 0;
        const span = Span.new(start, (start + (found.length >>> 0)) >>> 0);
        const report = pinned(cx.report(span, OTHER_PREFIX).data("expected", expected2).data("found", found));
        report.fix(fixer => pinned(fixerReplace(fixer, span, expected2))).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const OTHER_PREFIX: Message = Message.new("otherPrefix", "Use `{{expected}}` instead of `{{found}}`.");

/** True if a comment that consists of a prefix followed by `rest` turns rules off or on. */
function isDirective(rest: Bytes): boolean {
  const after = stripPrefix(rest, "-disable") ?? stripPrefix(rest, "-enable");
  return after !== null && (after.length === 0 || isAsciiBlank(after[0]) || after[0] === ch("-"));
}
