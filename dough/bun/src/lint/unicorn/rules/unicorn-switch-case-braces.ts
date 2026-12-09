"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { slice } from "../../ast/index.ts";
import { type Case, Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { getPrecedingIndentStr } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent use of braces in switch case clauses. */
export class SwitchCaseBraces implements Value {
  constructor(
    /** `"avoid"`, not `"always"` */
    readonly avoids: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "switch-case-braces", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().cases();
  }

  static new(options: Lasting<Json[]>): SwitchCaseBraces {
    "use inline";
    return new SwitchCaseBraces(optionsStr(options, 0) === "avoid");
  }

  onCase(case_: Case, cx: Pinned<Cx<SwitchCaseBraces>>): void {
    const first = case_.body().first(Stmt);
    if (first === null) return;
    const body = first.asBlock();
    if (body !== null && case_.body().getLen(Stmt) === 1) {
      if (body.isEmpty(Stmt)) {
        cx.report(first, EMPTY_CLAUSE)
          .calledWithNode(case_.parent())
          .fix((fixer: File): Pinned<Fix> => pinned(fixerRemove(fixer, first)))
          .drop();
      } else if (this.avoids) {
        const found = body.some(Stmt, it => {
          const tag = it.tag();
          return tag === StmtTag.Var || tag === StmtTag.Fn;
        });
        if (!found) {
          const gone = pinned(
            cx
              .report(first, UNNECESSARY_BRACES)
              .calledWithNode(case_.parent())
              .fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, first, slice(fixer, first.span().shrink(1, 1)))),
          );
          gone.drop();
        }
      }
      return;
    }
    if (this.avoids) return;
    const caseSpan = case_.span();
    const file = cx.base.file;
    const test = case_.test();
    const testEnd = test !== null ? test.outerSpan().end : caseSpan.start;
    const colonPos = findNextTokenWithin(file, Span.new(testEnd, caseSpan.end), letters(":"));
    if (colonPos === null) return;
    const span = Span.new(caseSpan.start, (colonPos + 1) >>> 0);
    const gone = pinned(
      cx
        .report(span, MISSING_BRACES)
        .calledWithNode(case_.parent())
        .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
          // The closing brace lines up with the `case`, if that starts its line.
          const indent = getPrecedingIndentStr(file.hir.text, caseSpan.start);
          const code = indent !== null ? pinned(concat(letters("\n"), indent, letters("}"))) : pinned(Buf.ofText("}"));
          return [pinned(fixerInsertAfter(fixer, span, " {")), fixerInsertAfter<Span, Pinned<Buf>>(fixer, caseSpan, code)];
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const EMPTY_CLAUSE: Message = Message.new("", "Unexpected braces in empty case clause.");
const MISSING_BRACES: Message = Message.new("", "Missing braces in case clause.");
const UNNECESSARY_BRACES: Message = Message.new("", "Unnecessary braces in case clause.");
