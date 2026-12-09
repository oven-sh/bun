"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import { Checker, Dialect } from "../../eslint/rules/no-shadow.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variable declarations from shadowing variables declared in the outer scope. */
export class NoShadow implements Value {
  constructor(readonly value: Checker) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-shadow", Kind.Suggestion).withExtendsBaseRule("no-shadow").reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoShadow {
    return new NoShadow(Checker.new(options, Dialect.TypeScriptEslint));
  }

  finish(cx: Pinned<Cx<NoShadow>>): void {
    this.value.check(cx);
  }

  start(given: File): true | null {
    return true;
  }
}
