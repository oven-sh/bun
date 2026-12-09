"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROCESS_BIT } from "../../tables.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `process.env`. */
export class NoProcessEnv implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-process-env", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["env"]);
  }

  static new(given: Lasting<Json[]>): NoProcessEnv {
    return new NoProcessEnv();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROCESS_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoProcessEnv>>): void {
    const dot = e.asDot();
    if (dot === null) return;
    const [obj, name] = dot;
    // ESLint's `PrivateIdentifier` has a `name` without the `#`.
    if (name.name.isAny(["env", "#env"]) && obj.isIdent("process") && !e.isJsxTagName() && !e.isInTypeQuery()) {
      cx.report(e, UNEXPECTED_PROCESS_ENV).drop();
    }
  }
}

const UNEXPECTED_PROCESS_ENV: Message = Message.new("unexpectedProcessEnv", "Unexpected use of process.env.");
