"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { type Allow, allowForTypescriptEslint, noEmptyFunctionCheck } from "../../eslint/rules/no-empty-function.ts";
import { Kind, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty functions. */
export class NoEmptyFunction implements Value {
  constructor(readonly allow: Allow) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-empty-function", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC)
      .withExtendsBaseRule("no-empty-function");
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): NoEmptyFunction {
    return new NoEmptyFunction(allowForTypescriptEslint(options));
  }

  onFunc(func: Func, cx: Pinned<Cx<NoEmptyFunction>>): void {
    "use inline";
    noEmptyFunctionCheck(func, this.allow, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
