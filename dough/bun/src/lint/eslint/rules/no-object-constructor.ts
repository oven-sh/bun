"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { OBJECT_BIT } from "../../tables.ts";
import { tokenBefore } from "../../tokens/index.ts";
import { isStartOfExpressionStatement, needsPrecedingSemicolon } from "../../utils/ast-utils.ts";
import { isArrowToken } from "../../utils/eslint-utils/token-predicate.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow calls to the `Object` constructor without an argument. */
export class NoObjectConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-object-constructor", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["Object"]).withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoObjectConstructor {
    return new NoObjectConstructor();
  }

  start(file: File): true | null {
    return mentionsBit(file, OBJECT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoObjectConstructor>>): void {
    const call = e.asCall() ?? e.asNew();
    if (call === null) return;
    if (!call.args().isEmpty(Expr) || !call.callee().isIdent("Object")) return;
    // oxc doesn't treat `(Object)` as an identifier.
    if (cx.base.file.language.isOxlint && call.callee().isParenthesized()) return;
    if (global(cx.base.file, letters("Object")) === null || nodeScope({ kind: NodeKind.Expr, value: e }).resolve("Object") !== null) return;
    let report = pinned(cx.report(e, PREFER_LITERAL));
    let reportLives = true;
    try {
      const all: Lasting<[Message, string, string][]> = [SUGGESTIONS[0], SUGGESTIONS[1], SUGGESTIONS[2]];
      for (const [message, replacement, text] of all) {
        reportLives = false;
        const next = pinned(
          report.suggestWith(message, [["replacement", bytesNear(replacement)]], fixer =>
            fixText(e) === text ? pinned(fixerReplace(fixer, e, text)) : null,
          ),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const PREFER_LITERAL: Message = Message.new("preferLiteral", "The object literal notation {} is preferable.");
const USE_LITERAL: Message = Message.new("useLiteral", "Replace with '{{replacement}}'.");

const USE_LITERAL_AFTER_SEMICOLON: Message = Message.new(
  "useLiteralAfterSemicolon",
  "Replace with '{{replacement}}', add preceding semicolon.",
);

/** Each suggestion's message, its `replacement` value, and the text that replaces the call. */
const SUGGESTIONS: [[Message, string, string], [Message, string, string], [Message, string, string]] = [
  [USE_LITERAL, "{}", "{}"],
  [USE_LITERAL, "({})", "({})"],
  [USE_LITERAL_AFTER_SEMICOLON, "({})", ";({})"],
];

/** ESLint's `needsParentheses`: true if an object literal in place of `e` would parse as a block. */
function needsParentheses(e: Expr): boolean {
  "use inline";
  if (isStartOfExpressionStatement(e)) return true;
  const token = tokenBefore(e.file, e);
  return token !== null && isArrowToken(token);
}

/** Returns the text that replaces `e`. */
function fixText(e: Expr): string {
  if (!needsParentheses(e)) return "{}";
  if (needsPrecedingSemicolon(e)) return ";({})";
  return "({})";
}
