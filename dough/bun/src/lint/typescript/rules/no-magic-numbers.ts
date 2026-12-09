"use on demand";
"use among threads";
import type { EnumMember, Member, Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Pat } from "../../ast/pat.ts";
import type { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { CHECKER_ON, Checker } from "../../eslint/rules/no-magic-numbers.ts";
import { Kind, Meta, type On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow magic numbers. */
export class NoMagicNumbers implements Value {
  constructor(readonly value: Pinned<Checker>) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-magic-numbers", Kind.Suggestion).withExtendsBaseRule("no-magic-numbers");
  }

  static get ON(): Pinned<On> {
    return CHECKER_ON.copy();
  }

  static new(options: Lasting<Json[]>): NoMagicNumbers {
    return new NoMagicNumbers(Checker.new(options, true));
  }

  narrow(file: File): On {
    return this.value.narrow(file);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMagicNumbers>>): void {
    "use inline";
    this.value.exprNoMagicNumbers(e, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.tyNoMagicNumbers(ty, cx);
  }

  onPat(pattern: Pat, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.patNoMagicNumbers(pattern, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.memberNoMagicNumbers(member, cx);
  }

  onProp(property: Prop, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.propNoMagicNumbers(property, cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<NoMagicNumbers>>): void {
    this.value.enumMemberNoMagicNumbers(member, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
