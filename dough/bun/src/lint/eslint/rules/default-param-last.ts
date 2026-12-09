"use on demand";
"use among threads";
import { type Func, Modifier, Param } from "../../ast/decl.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce default parameters to be last. */
export class DefaultParamLast implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("default-param-last", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): DefaultParamLast {
    return new DefaultParamLast();
  }

  onFunc(func: Func, cx: Pinned<Cx<DefaultParamLast>>): void {
    defaultParamLastCheck(func, true, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const SHOULD_BE_LAST: Message = Message.new("shouldBeLast", "Default parameters should be last.");

/**
 * The range of ESLint's `params` element. A `TSParameterProperty` includes the keywords before the parameter and the
 * decorators before those.
 */
function estreeSpan(param: Param): Span {
  if (param.modifiers().some(Modifier, modifier => modifier.decorator() === null)) return param.span();
  return param.spanWithoutModifiers();
}

/**
 * With `reportsRest`, a rest parameter before a required one is reported too. That's an error that only TypeScript's
 * parser lets through.
 */
export function defaultParamLastCheck<R>(func: Func, reportsRest: boolean, cx: Pinned<Cx<R>>): void {
  if (func.params().getLen(Param) >= 2 && isFunctionWithBody(func)) checkParams(func, reportsRest, cx);
}

function checkParams<R>(func: Func, reportsRest: boolean, cx: Pinned<Cx<R>>): void {
  "use noinline";
  let hasSeenRequiredParameter: boolean = false;
  const iterator: Pinned<Iter<Param>> = func.params().iter();
  for (let param: Param | null = iterator.nextBack(Param); param !== null; param = iterator.nextBack(Param)) {
    // `...a = []` is an error, and ESLint sees a `RestElement`.
    const hasDefault = param.default() !== null && !param.isRest();
    if (!hasDefault && !param.isRest() && !param.isOptional()) {
      hasSeenRequiredParameter = true;
    } else if (hasSeenRequiredParameter && (reportsRest || hasDefault || param.isOptional())) {
      cx.report(estreeSpan(param), SHOULD_BE_LAST).drop();
    }
  }
}
