"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import { ignoresDecimals, noLossOfPrecisionCheck } from "../../eslint/rules/no-loss-of-precision.ts";
import type { Literal } from "../../literal.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow literal numbers that lose precision. */
export class NoLossOfPrecision implements Value {
  constructor(readonly ignoreDecimals: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-loss-of-precision", Kind.Problem).deprecated().withExtendsBaseRule("no-loss-of-precision");
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(options: Lasting<Json[]>): NoLossOfPrecision {
    return new NoLossOfPrecision(ignoresDecimals(options));
  }

  onNumberLiteral(literal: Literal, cx: Pinned<Cx<NoLossOfPrecision>>): void {
    noLossOfPrecisionCheck(literal, this.ignoreDecimals, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
