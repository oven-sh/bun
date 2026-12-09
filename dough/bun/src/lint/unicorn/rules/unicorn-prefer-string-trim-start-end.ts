"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["trimLeft", "trimRight"];
const START_TABLE_13: Lasting<string[]> = [METHODS[0], METHODS[1]];

/** Prefer `trimStart` / `trimEnd` over `trimLeft` / `trimRight` on String. */
export class PreferStringTrimStartEnd implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-string-trim-start-end", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["trimLeft", "trimRight"]);
  }

  static new(given: Lasting<Json[]>): PreferStringTrimStartEnd {
    return new PreferStringTrimStartEnd();
  }

  start(file: File): [Name, Name] | null {
    return START_TABLE_13.some(x => findName(file, x) !== null) ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1])] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferStringTrimStartEnd, [Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr !== null) {
      const memberExpr = getMemberExpr(callExpr.callee());
      const name = memberExpr !== null ? memberExpr.memberName() : null;
      if (name !== null) {
        const name2 = name.name;
        if ((name2.eq2(cx.state[0]) || name2.eq2(cx.state[1])) && callExpr.args().isEmpty(Expr) && !callExpr.isOptional()) {
          const bytes = name.bytes();
          const goodTrim: string | null = isText(bytes, "trimLeft") ? "trimStart" : isText(bytes, "trimRight") ? "trimEnd" : null;
          if (goodTrim !== null) {
            const gone = pinned(
              cx
                .report(name, PREFER_STRING_TRIM_START_END)
                .data("good_trim", goodTrim)
                .data("bad_trim", name.bytes())
                .fix(fixer => pinned(fixerReplace2(fixer, name, goodTrim))),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

const PREFER_STRING_TRIM_START_END: Message = Message.new("", "Prefer `{{good_trim}}` over `{{bad_trim}}`");
