"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitsOf, letters, rawEquals, u64 } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { OfBooleanAndU64 } from "../../../common/manuals.ts";
import { type Enum, EnumMember } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { numberToString } from "../../utils/text.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate enum member values. */
export class NoDuplicateEnumValues implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-duplicate-enum-values", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Enum]);
  }

  static new(given: Lasting<Json[]>): NoDuplicateEnumValues {
    return new NoDuplicateEnumValues();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDuplicateEnumValues>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Enum) return;
    const declaration = kind.value;
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(declaration, cx);
      return;
    }
    const seen = pinned(new Vec<[boolean, u64]>(96));
    for (const member of declaration.members().each(EnumMember)) {
      const initializer = member.init();
      const value = initializer !== null ? memberValue(initializer) : null;
      if (value === null) continue;
      const key2 = valueKey(value);
      if (!seen.all().some(other => other[0] === key2[0] && other[1] === key2[1])) {
        seen.push(valueKey(value));
        continue;
      }
      noDuplicateEnumValuesReport(member.span(), value, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const DUPLICATE_VALUE: Message = Message.new("duplicateValue", "Duplicate enum member value {{value}}.");

const enum ValuesValueKind {
  Number,
  String,
}
type ValuesValue =
  { readonly kind: ValuesValueKind.Number; readonly value: number } | { readonly kind: ValuesValueKind.String; readonly value: Name };

/** Two values have the same key if and only if `Object.is` says they're the same. */
function valueKey(self: ValuesValue): [boolean, u64] {
  "use inline";
  if (self.kind === ValuesValueKind.Number) return [false, bitsOf(self.value)];
  return [true, u64(self.value.atom)];
}

function memberValue(initializer: Expr): ValuesValue | null {
  let operand = initializer;
  let hasSign: boolean = false;
  let isNegated: boolean = false;
  for (;;) {
    const kind = operand.kind();
    if (!(kind.kind === ExprKindTag.Unary && (kind.op === UnOp.Minus || kind.op === UnOp.Plus))) break;
    const op = kind.op;
    operand = kind.operand;
    hasSign = true;
    isNegated = isNegated !== (op === UnOp.Minus);
  }
  const kind = operand.kind();
  let value: ValuesValue;
  switch (kind.kind) {
    case ExprKindTag.String:
      value = { kind: ValuesValueKind.String, value: kind.value };
      break;
    case ExprKindTag.Number:
      value = { kind: ValuesValueKind.Number, value: kind.value };
      break;
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      value = { kind: ValuesValueKind.String, value: templateStatic };
      break;
    }
    default:
      return null;
  }
  if (!hasSign) return value;
  const number = value.kind === ValuesValueKind.Number ? value.value : jsStringToNumber(value.value.bytes());
  return rawEquals(number, number) ? { kind: ValuesValueKind.Number, value: isNegated ? -number : number } : null;
}

function noDuplicateEnumValuesReport(reportSpan: Span, value: ValuesValue, cx: Pinned<Cx<NoDuplicateEnumValues>>): void {
  const report = pinned(cx.report(reportSpan, DUPLICATE_VALUE));
  let reportLives = true;
  try {
    if (value.kind === ValuesValueKind.Number) {
      const value2 = value.value;
      reportLives = false;
      report.data<Pinned<Buf>>("value", numberToString(value2)).drop();
    } else {
      const value2 = value.value;
      reportLives = false;
      report.data("value", value2).drop();
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * oxlint only looks at number and string literals. It points at the earlier value: for a number the first occurrence,
 * for a string the previous one.
 */
function checkAsOxlint(declaration: Enum, cx: Pinned<Cx<NoDuplicateEnumValues>>): void {
  const seen = pinned(HashMap.default2<[boolean, u64], Span, typeof OfBooleanAndU64>(OfBooleanAndU64));
  for (const member of declaration.members().each(EnumMember)) {
    const initializer = member.init();
    if (!(initializer !== null && !initializer.isParenthesized())) continue;
    const kind = initializer.kind();
    let value: ValuesValue;
    if (kind.kind === ExprKindTag.Number) value = { kind: ValuesValueKind.Number, value: kind.value };
    else if (kind.kind === ExprKindTag.String) value = { kind: ValuesValueKind.String, value: kind.value };
    else continue;
    const here = initializer.span();
    const one = seen.findOrInsert(valueKey(value), here);
    if (!seen.rows.values.room[one].equals(here)) {
      const reportSpan = seen.rows.values.room[one];
      const memberKey = member.key();
      const name = memberKey !== null ? memberKey.getName() : null;
      const secondName = name !== null ? name.bytes() : NOTHING;
      const report = pinned(cx.report(reportSpan, DUPLICATE_VALUE).data<Bytes>("second_name", secondName));
      const report2 = pinned(report.label(here, "and is re-used here"));
      let report2Lives = true;
      try {
        // A number is printed as written.
        if (value.kind === ValuesValueKind.Number) {
          report2Lives = false;
          report2.data<Bytes>("value", initializer.text()).drop();
        } else {
          const string_ = value.value;
          seen.rows.values.room[one] = here;
          report2Lives = false;
          report2.data<Pinned<Buf>>("value", concat(letters("'"), string_.bytes(), letters("'"))).drop();
        }
      } finally {
        if (report2Lives) report2.drop();
      }
    }
  }
}
