"use on demand";
"use among threads";
import { NodeKind } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow optional chaining. */
export class NoOptionalChaining implements Value {
  constructor(
    /** The `message` option, shown as the help text. */
    readonly message: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-optional-chaining", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().optionalChains();
  }

  static new(options: Lasting<Json[]>): NoOptionalChaining {
    "use inline";
    return new NoOptionalChaining(objectStr(optionsObject(options, 0), "message") ?? "");
  }

  onOptionalChain(e: Expr, cx: Pinned<Cx<NoOptionalChaining>>): void {
    // For `a?.b!` the whole chain includes the `!`.
    const parent = e.parent();
    const whole = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.NonNull && !e.isParenthesized() ? parent.value : e;
    if (whole.isChainRoot()) {
      cx.report(whole, NO_OPTIONAL_CHAINING)
        .helpWith(() => this.message)
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_OPTIONAL_CHAINING: Message = Message.new("", "Optional chaining is not allowed.");
