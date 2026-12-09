"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SYMBOL_OR_BIG_INT_BITS: Lasting<u32[]> = bitsOfNames(["Symbol", "BigInt"]);

/** Disallow `new` operators with global non-constructor functions. */
export class NoNewNativeNonconstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-native-nonconstructor", Kind.Problem).recommended().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewNativeNonconstructor {
    return new NoNewNativeNonconstructor();
  }

  start(file: File): true | null {
    "use inline";
    return SYMBOL_OR_BIG_INT_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewNativeNonconstructor>>): void {
    const call = e.asNew();
    if (call === null) return;
    const callee = call.callee();
    const name = callee.asIdent();
    if (name === null) return;
    // oxc doesn't treat `(Symbol)` as an identifier.
    if (!name.isAny(["Symbol", "BigInt"]) || (cx.base.file.language.isOxlint && callee.isParenthesized())) return;
    // typescript-eslint always defines these variables, from the default library.
    if (isGlobalReference(callee) || (!cx.base.file.isJs && callee.symbol() === null)) {
      // oxlint points at the `new`.
      const start = e.span().start;
      const location = cx.base.file.language.isOxlint ? Span.new(start, (start + 3) >>> 0) : callee.span();
      cx.report(location, NO_NEW_NONCONSTRUCTOR).data("name", name).drop();
    }
  }
}

const NO_NEW_NONCONSTRUCTOR: Message = Message.new("noNewNonconstructor", "`{{name}}` cannot be called as a constructor.");
