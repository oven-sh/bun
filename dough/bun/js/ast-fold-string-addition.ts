import { fixedOf } from "dough";
import { EString, ETemplate, TemplateContentsKind, TemplatePart, templateContentsIsUtf8, templateContentsShallowClone } from "./ast-e-2.ts";
import type { TemplateContents } from "./ast-e-2.ts";
import { Expr, ExprTag, PrimitiveType } from "./ast-expr.ts";
import { exprDataAsEString } from "./ast-expr-2.ts";
import { templateContentsCooked } from "./bun-core.ts";

/** Links both ropes into the result (see `EString::push`); sound because shared strings are never ropes. */
function joinStrings(left: EString, right: EString): EString {
  const new_ = left.copy();
  let rhs: EString = right.copy();
  new_.push(rhs);
  new_.preferTemplate = new_.preferTemplate || right.preferTemplate;
  return new_;
}

/**
 * Concat two `TemplatePart` slices into the bump arena.
 * `TemplatePart` is POD-shaped (no Drop) but not `Copy` because
 * `EString` opted out; mirror `Template::fold`'s field-wise copy via
 * `shallow_clone` instead of raw `copy_nonoverlapping`.
 */
function concatParts(a: Fixed<TemplatePart>, b: Fixed<TemplatePart>): Fixed<TemplatePart> {
  const v: TemplatePart[] = [];
  for (const p of a) {
    // Field-wise copy (all fields structurally `Copy`).
    v.push(new TemplatePart(p.value, p.tailLoc, templateContentsShallowClone(p.tail)));
  }
  for (const p of b) v.push(new TemplatePart(p.value, p.tailLoc, templateContentsShallowClone(p.tail)));
  return fixedOf(v);
}

/**
 * Transforming the left operand into a string is not safe if it comes from a
 * nested AST node.
 */
export const enum FoldStringAdditionKind {
  /**
   * "x" + "y" -> "xy"
   * 1 + "y" -> "1y"
   */
  Normal,
  /**
   * a + "x" + "y" -> a + "xy"
   * a + 1 + "y" -> a + 1 + y
   */
  NestedLeft,
}

/**
 * NOTE: unlike esbuild's js_ast_helpers.FoldStringAddition, this does mutate
 * the input AST in the case of rope strings
 */
export function foldStringAddition(l: Expr, r: Expr, kind: FoldStringAdditionKind): Expr | null {
  let lhs: Expr = l.unwrapInlined();
  let rhs: Expr = r.unwrapInlined();
  if (kind !== FoldStringAdditionKind.NestedLeft) {
    const data = rhs.data;
    if (data.kind === ExprTag.EString || data.kind === ExprTag.ETemplate) {
      const str = lhs.toStringExprWithoutSideEffects();
      if (str !== null) lhs = str;
    }
  }
  const data = lhs.data;
  if (data.kind === ExprTag.EString) {
    const left = data.value;
    const str = rhs.toStringExprWithoutSideEffects();
    if (str !== null) rhs = str;
    if (left.isUtf8()) {
      const data2 = rhs.data;
      if (data2.kind === ExprTag.EString) {
        const right = data2.value;
        if (right.isUtf8()) return new Expr(lhs.loc, { kind: ExprTag.EString, value: joinStrings(left, right) });
      } else if (data2.kind === ExprTag.ETemplate) {
        const right2 = data2.value;
        if (templateContentsIsUtf8(right2.head))
          return new Expr(l.loc, {
            kind: ExprTag.ETemplate,
            value: new ETemplate(null, right2.parts, {
              kind: TemplateContentsKind.Cooked,
              value: joinStrings(left, templateContentsCooked(right2.head)),
            }),
          });
      }
      const data3 = rhs.data;
      if (data3.kind === ExprTag.ETemplate) {
        const t = data3.value;
        if (t.tag === null) {
        }
      }
    }
    if (left.len() === 0 && rhs.knownPrimitive() === PrimitiveType.String) return rhs;
    return null;
  }
  if (data.kind === ExprTag.ETemplate) {
    let left2: ETemplate = data.value;
    const str = rhs.toStringExprWithoutSideEffects();
    if (str !== null) rhs = str;
    if (left2.tag === null) {
      const data2 = rhs.data;
      if (data2.kind === ExprTag.EString) {
        const right = data2.value;
        if (right.isUtf8()) {
          if (left2.getParts().length !== 0) {
            const i = left2.getParts().length - 1;
            const lastTail = left2.getParts()[i].tail;
            if (templateContentsIsUtf8(lastTail)) {
              const newTail: TemplateContents = {
                kind: TemplateContentsKind.Cooked,
                value: joinStrings(templateContentsCooked(lastTail), right),
              };
              left2.partsMut()[i].tail = newTail;
              return lhs;
            }
          } else if (templateContentsIsUtf8(left2.head)) {
            const newHead = joinStrings(templateContentsCooked(left2.head), right);
            left2.head = { kind: TemplateContentsKind.Cooked, value: newHead };
            return lhs;
          }
        }
      } else if (data2.kind === ExprTag.ETemplate) {
        const right2 = data2.value;
        if (right2.tag === null && templateContentsIsUtf8(right2.head)) {
          if (left2.getParts().length !== 0) {
            const i = left2.getParts().length - 1;
            const lastTail = left2.getParts()[i].tail;
            if (templateContentsIsUtf8(lastTail) && templateContentsIsUtf8(right2.head)) {
              const newTail: TemplateContents = {
                kind: TemplateContentsKind.Cooked,
                value: joinStrings(templateContentsCooked(lastTail), templateContentsCooked(right2.head)),
              };
              left2.partsMut()[i].tail = newTail;
              const newParts = right2.getParts().length === 0 ? left2.parts : concatParts(left2.getParts(), right2.getParts());
              left2.parts = newParts;
              return lhs;
            }
          } else if (templateContentsIsUtf8(left2.head) && templateContentsIsUtf8(right2.head)) {
            const newHead = joinStrings(templateContentsCooked(left2.head), templateContentsCooked(right2.head));
            left2.head = { kind: TemplateContentsKind.Cooked, value: newHead };
            left2.parts = right2.parts;
            return lhs;
          }
        }
      }
    }
  }
  const right = exprDataAsEString(rhs.data);
  if (right !== null) if (right.len() === 0 && lhs.knownPrimitive() === PrimitiveType.String) return lhs;
  return null;
}
