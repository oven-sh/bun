"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Known, noInvalidThisCheck } from "../../eslint/rules/no-invalid-this.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `this` keywords outside of classes or class-like objects. */
export class NoInvalidThis implements Value {
  constructor(readonly capIsConstructor: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-invalid-this", Kind.Suggestion).withExtendsBaseRule("no-invalid-this");
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  static new(options: Lasting<Json[]>): NoInvalidThis {
    "use inline";
    return new NoInvalidThis(objectBoolOr(optionsObject(options, 0), "capIsConstructor", true));
  }

  start(given: File): Pinned<Known> | null {
    return Known.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoInvalidThis, Pinned<Known>>>): void {
    noInvalidThisCheck(e, this.capIsConstructor, true, cx);
  }
}
