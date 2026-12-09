"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Config } from "../../eslint/rules/max-params.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of parameters in function definitions. */
export class MaxParams implements Value {
  constructor(readonly value: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("max-params", Kind.Suggestion).withExtendsBaseRule("max-params");
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): MaxParams {
    "use inline";
    return new MaxParams(Config.newForTypescriptEslint(options));
  }

  onFunc(func: Func, cx: Pinned<Cx<MaxParams>>): void {
    this.value.check(func, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
