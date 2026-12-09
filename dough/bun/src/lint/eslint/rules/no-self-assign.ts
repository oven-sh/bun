"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { withoutJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getStaticPropertyName, isSameReference } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assignments where both sides are exactly the same. */
export class NoSelfAssign implements Value {
  constructor(readonly props: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-self-assign", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(options: Lasting<Json[]>): NoSelfAssign {
    "use inline";
    return new NoSelfAssign(objectBoolOr(optionsObject(options, 0), "props", true));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSelfAssign>>): void {
    const op = e.assignOp();
    const target = e.left();
    const value: Expr | null = e.right();
    if (!(op !== undefined && target !== null && value !== null)) return;
    if (!(op === null || (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)))) return;
    eachSelfAssignment(target, value, this.props, found => {
      // A default value in a destructuring assignment isn't an assignment.
      if (!isAssignmentTarget(e)) {
        cx.report(found, SELF_ASSIGNMENT).data("name", withoutJsWhitespace(found.text())).drop();
        return;
      }
    });
  }

  start(given: File): true | null {
    return true;
  }
}

const SELF_ASSIGNMENT: Message = Message.new("selfAssignment", "'{{name}}' is assigned to itself.");

/** ESLint's `eachSelfAssignment`: walks the target `left` and the value `right` in parallel. */
function eachSelfAssignment(left: Expr, right: Expr, props: boolean, report: (a: Expr) => void): void {
  // Fast path: nearly every pair has two different kinds, or is two identifiers.
  if (left.tag() !== right.tag()) {
    const tag = left.tag();
    const exprTag = tag;
    if (!(
      (exprTag === ExprTag.Dot || exprTag === ExprTag.Index) &&
      holdsFor(right.tag(), tag => holdsFor(tag, exprTag => exprTag === ExprTag.Dot || exprTag === ExprTag.Index))
    ))
      return;
  }
  if (!isSafeToRecurse(init())) return;
  const l = left.asIdent();
  const r = right.asIdent();
  if (l !== null && r !== null) {
    if (l.eq2(r)) report(right);
    return;
  }
  const kind = left.kind();
  const rightKind = right.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      if (rightKind.kind === ExprKindTag.Array) {
        const targets = kind.value;
        const values = rightKind.value;
        const count = values.getLen(Expr);
        const iterator: Pinned<Iter<Expr>> = targets.iter();
        const collect = values.collect(Expr).all();
        let count2 = 0;
        let count3 = 0;
        for (let target: Expr | null = iterator.next(Expr); target !== null; target = iterator.next(Expr)) {
          if (count3 >= collect.length) break;
          const i = count3++;
          const i2 = count2++;
          const right = collect[i];
          // `[...a] = [...a, 1]`
          if (target.tag() === ExprTag.Spread && i2 + 1 < count) break;
          eachSelfAssignment(target, right, props, report);
          // Elements after a spread are at an unknown index.
          if (right.tag() === ExprTag.Spread) break;
        }
        return;
      }
      break;
    case ExprKindTag.Spread:
      if (rightKind.kind === ExprKindTag.Spread) {
        const l = kind.value;
        const r = rightKind.value;
        if (!left.file.language.isOxlint) {
          // oxlint doesn't check the operand of `...`.
          eachSelfAssignment(l, r, props, report);
          return;
        }
      }
      break;
    case ExprKindTag.Object:
      if (rightKind.kind === ExprKindTag.Object) {
        const targets = kind.value;
        const values = rightKind.value;
        // A spread can overwrite the properties before it.
        let start: usize = 0;
        let count = 0;
        for (const value of values.each(Prop)) {
          const i = count++;
          if (value.kind() === PropKind.Spread) start = i + 1;
        }
        for (const target of targets.each(Prop)) {
          let count = 0;
          for (const value of values.each(Prop)) {
            if (!(count++ >= start)) continue;
            eachSelfAssignedProperty(target, value, props, report);
          }
        }
        return;
      }
      break;
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      if (rightKind.kind === ExprKindTag.Dot || rightKind.kind === ExprKindTag.Index) {
        if (props && isSameReference(left, right, false)) {
          report(right);
          return;
        }
        return;
      }
      break;
  }
}

function eachSelfAssignedProperty(left: Prop, right: Prop, props: boolean, report: (a: Expr) => void): void {
  if (left.kind() === PropKind.Spread) return;
  const kind = right.kind();
  if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) return;
  const name = getStaticPropertyName(left);
  if (name !== null) {
    const cow = getStaticPropertyName(right);
    if (cow !== null && isSame(cowDeref_U8s(cow), cowDeref_U8s(name))) {
      const target = left.value();
      const value = right.value();
      if (target !== null && value !== null) eachSelfAssignment(target, value, props, report);
    }
  }
}
