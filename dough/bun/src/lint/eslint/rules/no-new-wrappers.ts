"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const STRING_OR_NUMBER_ETC_BITS: Lasting<u32[]> = bitsOfNames(["String", "Number", "Boolean", "Symbol"]);

/** Disallow `new` operators with the `String`, `Number`, and `Boolean` objects. */
export class NoNewWrappers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-wrappers", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewWrappers {
    return new NoNewWrappers();
  }

  start(file: File): true | null {
    "use inline";
    return STRING_OR_NUMBER_ETC_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewWrappers>>): void {
    const call = e.asNew();
    if (call === null) return;
    const name = call.callee().asIdent();
    if (name === null) return;
    // oxc doesn't treat `(String)` as an identifier.
    if (cx.base.file.language.isOxlint && call.callee().isParenthesized()) return;
    const isSymbol = name.is("Symbol") && cx.base.file.language.isOxlint;
    if (!name.isAny(["String", "Number", "Boolean"]) && !isSymbol) return;
    if (global(cx.base.file, name.bytes()) !== null && nodeScope({ kind: NodeKind.Expr, value: e }).resolveName(name) === null) {
      // For a long expression, oxlint points only at `new String`.
      const location = cx.base.file.language.isOxlint && e.span().len() > 24 ? e.span().to(call.callee().span()) : e.span();
      const message = isSymbol ? NOT_A_CONSTRUCTOR : NO_CONSTRUCTOR;
      const report = pinned(cx.report(location, message).data("fn", name));
      let reportLives = true;
      try {
        // oxlint's fix removes the `new`, or keeps only the argument if it's already a literal of that type.
        if (cx.base.file.language.isOxlint) {
          reportLives = false;
          const gone = pinned(
            report.fix((fixer: File): Pinned<Fix> => {
              const args = call.args().first(Expr);
              const it = args !== null ? getInnerExpression(args) : null;
              let literal: Expr | null;
              if (it !== null) {
                const tag = it.tag();
                let holds: boolean;
                switch (tag) {
                  case ExprTag.True:
                  case ExprTag.False:
                    holds = name.is("Boolean");
                    break;
                  case ExprTag.String:
                    holds = name.is("String");
                    break;
                  case ExprTag.Number:
                    holds = name.is("Number");
                    break;
                  default:
                    holds = false;
                }
                literal = holds ? it : null;
              } else {
                literal = null;
              }
              if (literal !== null) return fixerReplace<Expr, Bytes>(fixer, e, literal.text());
              return pinned(fixerRemove(fixer, Span.new(e.span().start, call.callee().span().start)));
            }),
          );
          gone.drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const NO_CONSTRUCTOR: Message = Message.new("noConstructor", "Do not use {{fn}} as a constructor.");

/** oxlint's message for `new Symbol()`. */
const NOT_A_CONSTRUCTOR: Message = Message.new("notAConstructor", "`{{fn}}` is not a constructor");
