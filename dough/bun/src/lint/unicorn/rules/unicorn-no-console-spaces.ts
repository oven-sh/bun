"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { trim } from "../../../bun-alloc/index.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { callExprMethodCalleeInfo, isMethodCall } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { CONSOLE_BIT } from "../../tables.ts";
import { unicornConcat } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string, string] = ["log", "debug", "info", "warn", "error"];
const ON_TABLE_13: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3], METHODS[4]];

/** Disallows leading/trailing space inside `console.log()` and similar methods. */
export class NoConsoleSpaces implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-console-spaces", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return NO_CONSOLE_SPACES_ON;
  }

  static new(given: Lasting<Json[]>): NoConsoleSpaces {
    return new NoConsoleSpaces();
  }

  narrow(file: File): On {
    if (mentionsBit(file, CONSOLE_BIT)) return NO_CONSOLE_SPACES_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoConsoleSpaces>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    if (!isMethodCall(callExpr, ["console"], ON_TABLE_13, null, null)) return;
    const exprMethodCalleeInfo = callExprMethodCalleeInfo(callExpr);
    if (exprMethodCalleeInfo === null) return;
    const methodName = exprMethodCalleeInfo[1];
    const last = Math.max(callExpr.args().getLen(Expr) - 1, 0);
    let count = 0;
    for (const arg of callExpr.args().each(Expr)) {
      const i = count++;
      if (arg.isParenthesized()) continue;
      const kind = arg.kind();
      let literal: Bytes;
      let span: Span;
      let isTemplateLit: boolean;
      if (kind.kind === ExprKindTag.String) {
        literal = kind.value.bytes();
        span = arg.span().shrink(1, 1);
        isTemplateLit = false;
      } else if (kind.kind === ExprKindTag.Template) {
        literal = trim(arg.text(), letters("`"));
        span = arg.span();
        isTemplateLit = true;
      } else {
        continue;
      }
      const span2: Span = span;
      const isTemplateLit2: boolean = isTemplateLit;
      const directions: [[string, boolean], [string, boolean]] = [
        ["leading", i !== 0 && startsWithText(literal, " ")],
        ["trailing", i !== last && endsWithText(literal, " ")],
      ];
      const all: Lasting<[string, boolean][]> = [directions[0], directions[1]];
      for (const item of all) {
        if (!item[1]) continue;
        const leadingOrTrailing = item[0];
        const gone = pinned(
          cx
            .report(span2, NO_CONSOLE_SPACES)
            .data("leading_or_trailing", leadingOrTrailing)
            .data("method_name", methodName)
            .fix((fixer: File): Pinned<Fix> => {
              // The source text, with its escape sequences.
              const rawText: Bytes = slice(fixer, span2);
              return fixerReplace<Span, Pinned<Buf>>(
                fixer,
                span2,
                isTemplateLit2
                  ? unicornConcat([letters("`"), trimJsWhitespace(trim(rawText, letters("`"))), letters("`")])
                  : Buf.of(trimJsWhitespace(rawText)),
              );
            }),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_CONSOLE_SPACES: Message = Message.new("", "Do not use {{leading_or_trailing}} spaces with `console.{{method_name}}` parameters");
const NO_CONSOLE_SPACES_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_13);
