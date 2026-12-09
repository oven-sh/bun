"use on demand";
"use among threads";
import { NOTHING } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { optionU32Cmp } from "../../../common/answers.ts";
import { OfU644 } from "../../../common/manuals.ts";
import { ownNext } from "../../../common/traits.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { collectSortedByKey2, collectSortedByKey3 } from "../../index.ts";
import { getInnerExpression, staticPropertyNameOrRegex } from "../../oxlint/ast-util.ts";
import { isSameMemberExpression } from "../../oxlint/same-expression.ts";
import { isJsx } from "../react.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap, Values } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow JSX prop spreading the same identifier multiple times */
export class JsxPropsNoSpreadMulti implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-props-no-spread-multi", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxPropsNoSpreadMulti {
    return new JsxPropsNoSpreadMulti();
  }

  start(file: File): true | null {
    "use inline";
    // oxlint decides by the file name.
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxPropsNoSpreadMulti>>): void {
    reactJsxPropsNoSpreadMultiCheck(this, e, cx);
  }
}

const NO_MULTI_SPREADING: Message = Message.new("noMultiSpreading", "Spreading the same expression multiple times is forbidden");

const MULTIPLE_IDENTIFIERS: Message = Message.new("", "Prop '{{prop_name}}' is spread multiple times.");

const MULTIPLE_MEMBER_EXPRESSIONS: Message = Message.new("", "'{{member_name}}' is spread multiple times.");

function reactJsxPropsNoSpreadMultiCheck(given: JsxPropsNoSpreadMulti, e: Expr, cx: Pinned<Cx<JsxPropsNoSpreadMulti>>): void {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Jsx) return;
  const jsx = kind.value;
  const spreadAttrs = pinned(new Vec<[Expr, Span]>(80));
  for (const attr of jsx.attrs().each(Prop)) {
    if (attr.kind() !== PropKind.Spread) continue;
    const f = (it: Prop): [Expr, Span] | null => {
      const expr = it.value();
      if (expr === null) return null;
      return [expr, it.span()];
    };
    const expr = f(attr);
    if (expr === null) continue;
    spreadAttrs.push(expr);
  }
  if (spreadAttrs.length < 2) return;
  const identifiers = pinned(HashMap.default2<Name, Pinned<Vec<Span>>, typeof OfNameName>(OfNameName));
  // Keyed by hash, so equal member expressions are in the same list.
  const memberExpressions = pinned(HashMap.default2<u64, Pinned<Vec<[Expr, Span]>>, typeof OfU644>(OfU644));
  const isOxlint = cx.base.file.language.isOxlint;
  const exprs = spreadAttrs.all();
  for (const [argument, span] of exprs) {
    // oxlint looks through `a!`, `a as T` and the like, and also compares member expressions.
    const seen = isOxlint ? getInnerExpression(argument) : argument;
    const name = seen.asIdent();
    if (name !== null) {
      const spans = identifiers.getOrInsertWith(name, () => new Vec<Span>());
      spans.push(span);
    } else if (isOxlint) {
      const tag = argument.tag();
      if ((tag === ExprTag.Dot || tag === ExprTag.Index) && !argument.isChainRoot()) {
        const exprs = memberExpressions.getOrInsertWith(hashOfNames(argument), () => new Vec<[Expr, Span]>());
        exprs.push([argument, span]);
      }
    }
  }
  const list = pinned(
    collectSortedByKey3<
      [Name, Pinned<Vec<Span>>],
      u32 | null,
      Pinned<HashMap<Name, Pinned<Vec<Span>>, typeof OfNameName>>,
      Name,
      Pinned<Vec<Span>>
    >(
      identifiers,
      it => {
        const all = it[1];
        return all.length > 0 ? all.room[0].start : null;
      },
      ownNext,
      optionU32Cmp,
    ),
  );
  const names = list.all();
  for (const [name, spans] of names) {
    // oxlint reports the first one, once, and removes all but the last.
    if (!isOxlint) {
      // The plugin has no fix, so only fix when there's no plugin to match.
      const fixes = cx.base.file.language.hasNoForeignConfig;
      const spans2 = spans.all();
      const spans3 = spans.all();
      const count = Math.min(spans2.length, spans3.length - 1);
      for (let i = 0; i < count; i++) {
        const previous = spans2[i];
        const span = spans3[1 + i];
        cx.report(span, NO_MULTI_SPREADING)
          .listenedOn(jsx.openingSpan())
          .fix(fixer => (fixes ? pinned(fixerRemove(fixer, previous)) : null))
          .drop();
      }
    } else if (spans.length >= 2) {
      const first = spans.room[0];
      const spans2 = spans.all();
      let sum = pinned(cx.report(first, MULTIPLE_IDENTIFIERS));
      for (let i = 1; i < spans2.length; i++) {
        const f = (report: Pinned<Report>, span: Span): Pinned<Report> => {
          return pinned(report.label(span, ""));
        };
        sum = f(sum, spans2[i]);
      }
      const gone = pinned(
        sum.data("prop_name", name).fix(fixer => {
          const spans2 = spans.all();
          const vec = pinned(new Vec<Pinned<Fix>>());
          let count = 0;
          for (let i = spans2.length - 1; i >= 0; i--) {
            if (!(count++ >= 1)) continue;
            vec.push(pinned(fixerRemove(fixer, spans2[i])));
          }
          return vec;
        }),
      );
      gone.drop();
    }
  }
  const list2 = pinned(
    collectSortedByKey2(
      pinned(
        new Values<u64, Pinned<Vec<[Expr, Span]>>, Pinned<Vec<[Expr, Span]>>>(
          memberExpressions.iter<Pinned<Vec<[Expr, Span]>>, Pinned<Vec<[Expr, Span]>>>(),
        ),
      ),
      (it: Pinned<Vec<[Expr, Span]>>): u32 | null => (it.length > 0 ? it.room[0][1].start : null),
      optionU32Cmp,
    ),
  );
  for (const sameHashGroup of list2.all()) {
    const exprs = sameHashGroup.all();
    for (let i = 0; i < exprs.length; i++) {
      const [left, leftSpan] = exprs[i];
      const sameHashGroupExprs = sameHashGroup.all();
      const from = i + 1;
      for (let i2 = from; i2 < sameHashGroupExprs.length; i2++) {
        const [right, rightSpan] = sameHashGroupExprs[i2];
        if (isSameMemberExpression(left, right)) {
          const gone = pinned(
            cx
              .report(leftSpan, MULTIPLE_MEMBER_EXPRESSIONS)
              .data("member_name", left.text())
              .label(rightSpan, "")
              .fix(fixer => pinned(fixerRemove(fixer, leftSpan))),
          );
          gone.drop();
        }
      }
    }
  }
}

/**
 * Returns the same hash for member expressions that `isSameMemberExpression` treats as equal. It hashes
 * everything that function compares, so collisions are rare.
 */
function hashOfNames(member: Expr): u64 {
  const hasher = pinned(FxHasher.default());
  const pending = pinned(new Vec<Expr>(96));
  pending.push(member);
  for (;;) {
    const expr = pending.length > 0 ? pending.pop() : null;
    const e = expr !== null ? getInnerExpression(expr) : null;
    if (e === null) break;
    const kind = e.kind();
    matched: {
      let obj: Expr;
      let name: Name;
      arm2: {
        switch (kind.kind) {
          case ExprKindTag.Dot:
            obj = kind.obj;
            break;
          case ExprKindTag.Index:
            obj = kind.obj;
            break;
          case ExprKindTag.Ident:
            name = kind.value;
            break arm2;
          case ExprKindTag.String:
            name = kind.value;
            break arm2;
          case ExprKindTag.Template: {
            const template = kind.value;
            // `` `a` `` equals `"a"`.
            const value = template.asStatic();
            if (value !== null) {
              hasher.write(value.bytes());
            } else {
              for (const getExpr of template.getExprs().each(Expr)) pending.push(getExpr);
            }
            break matched;
          }
          case ExprKindTag.Number:
            hasher.write(e.text());
            break matched;
          case ExprKindTag.Regex: {
            const regex = kind.value;
            hasher.write(regex.pattern());
            break matched;
          }
          case ExprKindTag.Binary: {
            const { left, right } = kind;
            pending.pushAll(left, right);
            break matched;
          }
          case ExprKindTag.Unary: {
            const operand = kind.operand;
            pending.push(operand);
            break matched;
          }
          default:
            break matched;
        }
        const name2 = staticPropertyNameOrRegex(e);
        const index = e.index();
        if (name2 !== null) {
          hasher.write(name2);
        } else if (name2 === null && index !== null) {
          pending.push(index);
        } else {
          const memberName = e.memberName();
          const bytes = memberName !== null ? memberName.bytes() : null;
          hasher.write(bytes ?? NOTHING);
        }
        pending.push(obj);
        break matched;
      }
      hasher.write(name.bytes());
    }
    hasher.writeU8(0);
  }
  return hasher.finish();
}
