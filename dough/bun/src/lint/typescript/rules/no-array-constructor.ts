"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprExpr as Expr } from "../../../ahead.ts";
import type { Cx } from "../../context.ts";
import { asArrayCall, getArgumentsText, isReportedByOxlint, replaceAsOxlint } from "../../eslint/rules/no-array-constructor.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ARRAY_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow generic `Array` constructors. */
export class NoArrayConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-array-constructor", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .recommended()
      .withExtendsBaseRule("no-array-constructor");
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["Array"]).withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoArrayConstructor {
    return new NoArrayConstructor();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, ARRAY_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayConstructor>>): void {
    const call = asArrayCall(e);
    if (call === null) return;
    const isReported = cx.base.file.language.isOxlint ? isReportedByOxlint(call) : call.args().getLen(Expr) !== 1;
    if (!isReported) return;
    const gone = pinned(
      cx.report(e, USE_LITERAL).fix((fixer): Pinned<Fix> | null => {
        if (fixer.language.isOxlint) return replaceAsOxlint(fixer, e, call);
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("["), getArgumentsText(e, call), letters("]")));
      }),
    );
    gone.drop();
  }
}

const USE_LITERAL: Message = Message.new("useLiteral", "The array literal notation [] is preferable.");
