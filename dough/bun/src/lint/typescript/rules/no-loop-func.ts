"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Dialect, Known, noLoopFuncCheck } from "../../eslint/rules/no-loop-func.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow function declarations that contain unsafe references inside loop statements. */
export class NoLoopFunc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-loop-func", Kind.Suggestion).deprecated().withExtendsBaseRule("no-loop-func");
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoLoopFunc {
    return new NoLoopFunc();
  }

  start(file: File): Pinned<Known> | null {
    return Known.of(file);
  }

  onFunc(func: Func, cx: Pinned<Cx<NoLoopFunc, Pinned<Known>>>): void {
    noLoopFuncCheck(func, Dialect.TypeScript, cx);
  }
}
