"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BITWISE_OPERATORS: Lasting<string[]> = ["^", "|", "&", "<<", ">>", ">>>", "^=", "|=", "&=", "<<=", ">>=", ">>>=", "~"];
const BITWISE_OPERATORS_AT_HAND: Inline<Lasting<string[]>, 13> = BITWISE_OPERATORS.slice();

/** Disallow bitwise operators. */
export class NoBitwise implements Value {
  constructor(
    /** Bit `i` is set if `BITWISE_OPERATORS[i]` is allowed. */
    readonly allowed: u16,
    readonly int32Hint: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-bitwise", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Assign])
      .withBinaries([BinOp.BitXor, BinOp.BitOr, BinOp.BitAnd, BinOp.Shl, BinOp.Shr, BinOp.UShr])
      .withUnaries([UnOp.BitNot]);
  }

  /** `index` is the index of `e`'s operator in `BITWISE_OPERATORS`. */
  check(e: Expr, index: usize, cx: Pinned<Cx<NoBitwise>>): void {
    if ((this.allowed & ((1 << index) & 0xffff)) === 0) cx.report(e, UNEXPECTED).data("operator", BITWISE_OPERATORS_AT_HAND[index]).drop();
  }

  static new(options: Lasting<Json[]>): NoBitwise {
    const object = optionsObject(options, 0);
    let allowed: u16 = 0;
    for (const operator of objectStrings(object, "allow").all()) {
      const index = positionFrom(0, 13, i => BITWISE_OPERATORS_AT_HAND[i] === operator);
      if (index !== null) allowed |= (1 << index) & 0xffff;
    }
    return new NoBitwise(allowed, objectBoolOr(object, "int32Hint", false));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoBitwise>>): void {
    const op = e.assignOp();
    if (op !== undefined && op !== null) {
      const index = indexOf(op);
      if (index !== null) this.check(e, index + ASSIGNMENTS, cx);
    }
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoBitwise>>): void {
    const binary2 = e.asBinary();
    if (binary2 !== null) {
      const [op, , right] = binary2;
      const index = indexOf(op);
      if (index !== null && !(this.int32Hint && op === BinOp.BitOr && isSomeAnd(right.asNumber(), number2 => number2 === 0)))
        this.check(e, index, cx);
    }
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoBitwise>>): void {
    this.check(e, BIT_NOT, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected use of '{{operator}}'.");
const ASSIGNMENTS: usize = 6;
const BIT_NOT: usize = 12;

/** Returns the binary operator's index in `BITWISE_OPERATORS`. */
function indexOf(op: BinOp): usize | null {
  switch (op) {
    case BinOp.BitXor:
      return 0;
    case BinOp.BitOr:
      return 1;
    case BinOp.BitAnd:
      return 2;
    case BinOp.Shl:
      return 3;
    case BinOp.Shr:
      return 4;
    case BinOp.UShr:
      return 5;
    default:
      return null;
  }
}
