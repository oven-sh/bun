"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { DIRNAME_OR_FILENAME_BITS } from "../../tables.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow string concatenation with `__dirname` and `__filename`. */
export class NoPathConcat implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-path-concat", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Add]);
  }

  static new(given: Lasting<Json[]>): NoPathConcat {
    return new NoPathConcat();
  }

  start(file: File): true | null {
    "use inline";
    return DIRNAME_OR_FILENAME_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoPathConcat>>): void {
    const binary2 = e.asBinary();
    if (binary2 !== null) {
      const [, left, right] = binary2;
      if (isPathVariable(left) || isPathVariable(right)) cx.report(e, USE_PATH_FUNCTIONS).drop();
    }
  }
}

const USE_PATH_FUNCTIONS: Message = Message.new("usePathFunctions", "Use path.join() or path.resolve() instead of + to create paths.");

function isPathVariable(e: Expr): boolean {
  return e.asIdent()?.isAny(["__dirname", "__filename"]) === true;
}
