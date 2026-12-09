"use on demand";
"use among threads";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { SYMBOL_BIT } from "./tables.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isConfiguredGlobal } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Require symbol descriptions. */
export class SymbolDescription implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("symbol-description", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return SYMBOL_DESCRIPTION_ON;
  }

  static new(given: Lasting<Json[]>): SymbolDescription {
    return new SymbolDescription();
  }

  narrow(file: File): On {
    if (mentionsBit(file, SYMBOL_BIT)) return SYMBOL_DESCRIPTION_ON.copy();
    return On.new();
  }

  start(file: File): true | null {
    "use inline";
    return isConfiguredGlobal(file, letters("Symbol")) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<SymbolDescription>>): void {
    const call = e.asCall();
    if (call !== null && call.args().isEmpty(Expr) && call.callee().isIdent("Symbol")) {
      const reference = call.callee().reference();
      if (reference !== null && reference.symbol() === null && fileScope(cx.base.file).get("Symbol") === null) {
        // A script can add declarations to the global variable, such as `interface Symbol {}`.
        cx.report(e, EXPECTED).drop();
      }
    }
  }
}

const EXPECTED: Message = Message.new("expected", "Expected Symbol to have a description.");
const SYMBOL_DESCRIPTION_ON: Pinned<On> = On.new().functionCalls(["Symbol"]);
