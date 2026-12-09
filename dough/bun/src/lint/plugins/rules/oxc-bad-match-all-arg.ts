"use on demand";
"use among threads";
import { at2 } from "../../../../rust/lists.ts";
import { bitOf } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { methodCalledWithoutGlobalFlag } from "../../oxlint/regex-flags.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

/** Warn when `matchAll`, or `replaceAll`, is called with a non-global regular expression. */
export class BadAllArg<REPLACE extends Exact<boolean>> implements Value {
  constructor(readonly replace: REPLACE) {}

  static META<REPLACE extends Exact<boolean>>(replace: REPLACE): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(Plugin.Oxc, at2(TEXTS, bitOf(replace))[0], Kind.Problem);
  }

  static ON<REPLACE extends Exact<boolean>>(replace: REPLACE): Pinned<On> {
    "use inline";
    return On.new().methodCalls([at2(TEXTS, bitOf(replace))[1]]);
  }

  static new<REPLACE extends Exact<boolean>>(given: Lasting<Json[]>, replace: REPLACE): BadAllArg<REPLACE> {
    return new BadAllArg<REPLACE>(replace);
  }

  start(file: File): true | null {
    return mentionsBit(file, bitOfName(at2(TEXTS, bitOf(this.replace))[1])) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<BadAllArg<REPLACE>>>): void {
    const [, method, calledHere] = at2(TEXTS, bitOf(this.replace));
    const calledWithoutGlobalFlag = methodCalledWithoutGlobalFlag(e, method);
    if (calledWithoutGlobalFlag !== null) {
      const [called, regex] = calledWithoutGlobalFlag;
      cx.report(called, at2(MESSAGES, bitOf(this.replace)))
        .firstLabel_2(calledHere)
        .label(regex, "RegExp supplied here")
        .drop();
    }
  }
}

/** [rule name, method, label] */
const TEXTS: [[string, string, string], [string, string, string]] = [
  ["bad-match-all-arg", "matchAll", "`matchAll` called here"],
  ["bad-replace-all-arg", "replaceAll", "`replaceAll` called here"],
];

const MESSAGES: [Message, Message] = [
  Message.new("", "Global flag (g) is missing in the regular expression supplied to the `matchAll` method."),
  Message.new("", "Global flag (g) is missing in the regular expression supplied to the `replaceAll` method."),
];
