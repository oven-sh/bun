"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import { Config, canRedeclareGlobals, checkGlobalsInComments, checkSymbol } from "../../eslint/rules/no-redeclare.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { SemanticSymbol } from "../../semantic/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variable redeclaration. */
export class NoRedeclare implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-redeclare", Kind.Suggestion).withExtendsBaseRule("no-redeclare").hints();
  }

  static get ON(): Pinned<On> {
    return On.new().symbols().finish();
  }

  static new(options: Lasting<Json[]>): NoRedeclare {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoRedeclare(
      new Config(objectBoolOr(options2, "builtinGlobals", true), objectBoolOr(options2, "ignoreDeclarationMerge", true)),
    );
  }

  start(file: File): boolean | null {
    return canRedeclareGlobals(this.config, file);
  }

  onSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<NoRedeclare, boolean>>): void {
    checkSymbol(this.config, symbol, cx);
  }

  finish(cx: Pinned<Cx<NoRedeclare, boolean>>): void {
    checkGlobalsInComments(this.config, cx);
  }
}
