"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { Formatter, numberAbs, shownFloat64 } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import type { Key } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the use of approximate constants, instead preferring the use of the constants in the `Math` object. */
export class ApproxConstant implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "approx-constant", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(given: Lasting<Json[]>): ApproxConstant {
    return new ApproxConstant();
  }

  onNumberLiteral(literal: Literal, cx: Pinned<Cx<ApproxConstant>>): void {
    const value = valueOf(literal);
    if (value === null) return;
    // Fast path: a match needs at least three decimals, so skip formatting numbers that aren't close to a constant.
    if (!KNOWN_CONSTS.some(x => numberAbs(+(x[0] - value)) < 0.002)) return;
    const numberLitStr = shownFloat64(value, null);
    let found: [number, string, usize] | null = null;
    for (const item of KNOWN_CONSTS) {
      if (isApproxConst(item[0], numberLitStr, item[2])) {
        found = item;
        break;
      }
    }
    if (found === null) return;
    const name = found[1];
    const gone = pinned(
      cx
        .report(literal, APPROX_CONSTANT)
        .data("method_name", name)
        .suggestWith(USE_MATH, [["method_name", bytesNear(name)]], (fixer): Pinned<Fix> | null => {
          if (nodeScope(literal.owner).resolve("Math") !== null) return null;
          return fixerReplace(fixer, literal, `Math.${name}`);
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const APPROX_CONSTANT: Message = Message.new("", "Approximate value of `{{method_name}}` found.");
const USE_MATH: Message = Message.new("", "Use `Math.{{method_name}}` instead.");

function valueOf(literal: Literal): number | null {
  const owner = literal.owner;
  let key: Key | null;
  switch (owner.kind) {
    case NodeKind.Expr: {
      const kind = owner.value.kind();
      if (kind.kind === ExprKindTag.Number) return kind.value;
      return null;
    }
    case NodeKind.Type: {
      // The sign isn't part of the literal.
      const kind = owner.value.kind();
      if (kind.kind === TypeKindTag.NumberLit) return numberAbs(+kind.value);
      return null;
    }
    case NodeKind.Prop:
      key = owner.value.key();
      break;
    case NodeKind.Member:
      key = owner.value.key();
      break;
    case NodeKind.EnumMember:
      key = owner.value.key();
      break;
    case NodeKind.PatProp:
      key = owner.value.key();
      break;
    default:
      key = null;
  }
  if (literal.isBigint()) return null;
  if (key === null) return null;
  const name = key.getName();
  if (name === null) return null;
  return jsStringToNumber(name.bytes());
}

const KNOWN_CONSTS: Lasting<[number, string, usize][]> = [
  [floatOf(0x4005bf0a8b145769n), "E", 4],
  [floatOf(0x40026bb1bbb55516n), "LN10", 4],
  [floatOf(0x3fe62e42fefa39efn), "LN2", 4],
  [floatOf(0x3ff71547652b82fen), "LOG2E", 4],
  [floatOf(0x3fdbcb7b1526e50en), "LOG10E", 4],
  [floatOf(0x400921fb54442d18n), "PI", 4],
  [floatOf(0x3fe6a09e667f3bcdn), "SQRT1_2", 4],
  [floatOf(0x3ff6a09e667f3bcdn), "SQRT2", 4],
];

function isApproxConst(constant: number, value: string, minDigits: usize): boolean {
  // The value is a truncated constant.
  if (value.length <= minDigits) return false;
  if (shownFloat64(constant, null).startsWith(value)) return true;
  const how = Formatter.with(1879048224, null, value.length - 2);
  return value === how.number(shownFloat64(constant, how.precision));
}
