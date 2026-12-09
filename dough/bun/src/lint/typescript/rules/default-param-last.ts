"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { defaultParamLastCheck } from "../../eslint/rules/default-param-last.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce default parameters to be last. */
export class DefaultParamLast implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("default-param-last", Kind.Suggestion).withExtendsBaseRule("default-param-last");
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): DefaultParamLast {
    return new DefaultParamLast();
  }

  onFunc(func: Func, cx: Pinned<Cx<DefaultParamLast>>): void {
    defaultParamLastCheck(func, false, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
