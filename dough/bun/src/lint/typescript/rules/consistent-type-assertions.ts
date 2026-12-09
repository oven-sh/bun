"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Pat } from "../../ast/pat.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isAssignmentTarget, isExpressionStatement } from "../../utils/estree-compat.ts";
import { getTextWithParentheses } from "../../utils/ts-utils/nodes.ts";
import {
  OperatorPrecedence,
  getOperatorPrecedenceForNode,
  getOperatorPrecedenceOfTsParent,
  getWrappedCode,
} from "../../utils/ts-utils/precedence.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent usage of type assertions. */
export class ConsistentTypeAssertions implements Value {
  constructor(
    readonly assertionStyle: Style,
    readonly objectLiteralTypeAssertions: Literals,
    readonly arrayLiteralTypeAssertions: Literals,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-type-assertions", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As, ExprTag.AsConst]);
  }

  /** `ty` is `null` for `as const` and `<const>`. */
  reportIncorrectAssertionType(node: Expr, expression: Expr, ty: TypeNode | null, cx: Pinned<Cx<ConsistentTypeAssertions>>): void {
    const cast = ty !== null ? ty.text() : letters("const");
    switch (this.assertionStyle) {
      case Style.Never:
        if (ty === null) return;
        cx.report(node, NEVER).drop();
        return;
      case Style.AngleBracket:
        cx.report(node, ANGLE_BRACKET).data("cast", cast).drop();
        return;
      default: {
        const gone = pinned(
          cx
            .report(node, AS)
            .data("cast", cast)
            .fix((fixer: File): Pinned<Fix> => {
              if (fixer.language.isOxlint) return fixAsOxlint(fixer, node, expression, cast);
              const wrappedCode = getWrappedCode(
                expression.text(),
                getOperatorPrecedenceForNode(expression),
                OperatorPrecedence.Relational,
              );
              const buf: Pinned<Buf> = wrappedCode.kind === CowKind.Borrowed ? Buf.of(wrappedCode.value) : wrappedCode.value;
              buf.addShort(0x20736120n, 4);
              buf.add(cast);
              if (node.isParenthesized()) return fixerReplace<Expr, Pinned<Buf>>(fixer, node, buf);
              const parentPrecedence = getOperatorPrecedenceOfTsParent(node);
              return fixerReplace<Expr, Cow<Bytes, Pinned<Buf>>>(
                fixer,
                node,
                getWrappedCode(buf.bytes(), OperatorPrecedence.Relational, parentPrecedence),
              );
            }),
        );
        gone.drop();
        return;
      }
    }
  }

  static new(options: Lasting<Json[]>): ConsistentTypeAssertions {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "assertionStyle");
    return new ConsistentTypeAssertions(
      str2 !== null && str2 === "angle-bracket" ? Style.AngleBracket : str2 !== null && str2 === "never" ? Style.Never : Style.As,
      literalsParse(objectStr(options2, "objectLiteralTypeAssertions")),
      literalsParse(objectStr(options2, "arrayLiteralTypeAssertions")),
    );
  }

  onExpr(node: Expr, cx: Pinned<Cx<ConsistentTypeAssertions>>): void {
    const kind = node.kind();
    let expression: Expr;
    let ty: TypeNode | null;
    if (kind.kind === ExprKindTag.As) {
      const { expr, ty: ty2 } = kind;
      expression = expr;
      ty = ty2;
    } else if (kind.kind === ExprKindTag.AsConst) {
      expression = kind.value;
      ty = null;
    } else {
      return;
    }
    const expression2 = expression;
    const style = node.isAngleBracketAssertion() ? Style.AngleBracket : Style.As;
    if (style !== this.assertionStyle) {
      this.reportIncorrectAssertionType(node, expression2, ty, cx);
      return;
    }
    const tag = expression2.tag();
    let allowed: Literals;
    let unexpected: Message;
    let withAnnotation: Message;
    let withSatisfies: Message;
    if (tag === ExprTag.Object) {
      allowed = this.objectLiteralTypeAssertions;
      unexpected = UNEXPECTED_OBJECT_TYPE_ASSERTION;
      withAnnotation = REPLACE_OBJECT_TYPE_ASSERTION_WITH_ANNOTATION;
      withSatisfies = REPLACE_OBJECT_TYPE_ASSERTION_WITH_SATISFIES;
    } else if (tag === ExprTag.Array) {
      allowed = this.arrayLiteralTypeAssertions;
      unexpected = UNEXPECTED_ARRAY_TYPE_ASSERTION;
      withAnnotation = REPLACE_ARRAY_TYPE_ASSERTION_WITH_ANNOTATION;
      withSatisfies = REPLACE_ARRAY_TYPE_ASSERTION_WITH_SATISFIES;
    } else {
      return;
    }
    if (ty === null) return;
    let holds = allowed === Literals.Allow;
    if (!holds) {
      const kind = ty.kind();
      holds = kind.kind === TypeKindTag.Keyword && (kind.value === Keyword.Any || kind.value === Keyword.Unknown);
    }
    if (holds || (allowed === Literals.AllowAsParameter && isAsParameter(node))) return;
    const cast = ty.text();
    const data: [[string, Bytes]] = [["cast", cast]];
    let report = pinned(cx.report(node, unexpected));
    let reportLives = true;
    try {
      const parent = node.parent();
      if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        if (declarator.ty() === null) {
          reportLives = false;
          const next = pinned(
            report.suggestWith(withAnnotation, [data[0]], (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
              fixerInsertAfter<Pat, Pinned<Buf>>(fixer, declarator.pat(), concat(letters(": "), cast)),
              fixerReplace<Expr, Bytes>(fixer, node, getTextWithParentheses(expression2)),
            ]),
          );
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
      }
      reportLives = false;
      const gone = pinned(
        report.suggestWith(withSatisfies, [data[0]], (fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
          fixerReplace<Expr, Bytes>(fixer, node, getTextWithParentheses(expression2)),
          fixerInsertAfter<Expr, Pinned<Buf>>(fixer, node, concat(letters(" satisfies "), cast)),
        ]),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Style {
  As,
  AngleBracket,
  Never,
}

const enum Literals {
  Allow,
  AllowAsParameter,
  Never,
}

function literalsParse(value: string | null): Literals {
  "use inline";
  if (value !== null && value === "allow-as-parameter") return Literals.AllowAsParameter;
  if (value !== null && value === "never") return Literals.Never;
  return Literals.Allow;
}

const ANGLE_BRACKET: Message = Message.new("angle-bracket", "Use '<{{cast}}>' instead of 'as {{cast}}'.");
const AS: Message = Message.new("as", "Use 'as {{cast}}' instead of '<{{cast}}>'.");
const NEVER: Message = Message.new("never", "Do not use any type assertions.");

const REPLACE_ARRAY_TYPE_ASSERTION_WITH_ANNOTATION: Message = Message.new(
  "replaceArrayTypeAssertionWithAnnotation",
  "Use const x: {{cast}} = [ ... ] instead.",
);

const REPLACE_ARRAY_TYPE_ASSERTION_WITH_SATISFIES: Message = Message.new(
  "replaceArrayTypeAssertionWithSatisfies",
  "Use const x = [ ... ] satisfies {{cast}} instead.",
);

const REPLACE_OBJECT_TYPE_ASSERTION_WITH_ANNOTATION: Message = Message.new(
  "replaceObjectTypeAssertionWithAnnotation",
  "Use const x: {{cast}} = { ... } instead.",
);

const REPLACE_OBJECT_TYPE_ASSERTION_WITH_SATISFIES: Message = Message.new(
  "replaceObjectTypeAssertionWithSatisfies",
  "Use const x = { ... } satisfies {{cast}} instead.",
);

const UNEXPECTED_ARRAY_TYPE_ASSERTION: Message = Message.new("unexpectedArrayTypeAssertion", "Always prefer const x: T[] = [ ... ].");
const UNEXPECTED_OBJECT_TYPE_ASSERTION: Message = Message.new("unexpectedObjectTypeAssertion", "Always prefer const x: T = { ... }.");

/** Upstream's `isAsParameter` */
function isAsParameter(node: Expr): boolean {
  if (node.jsxContainerSpan() !== null) return true;
  const parent = node.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.New:
        case ExprKindTag.Call:
          return true;
        case ExprKindTag.Assign:
          if (kind.op === 255) return isAssignmentTarget(parent2);
          break;
        case ExprKindTag.Template: {
          const parent = parent2.parent();
          if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate) return true;
          return false;
        }
      }
      return false;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      return parent2.tag() === StmtTag.Throw;
    }
    case NodeKind.Param: {
      const parent2 = parent.value;
      return parent2.default()?.eq2(node) === true;
    }
    case NodeKind.PatProp: {
      const parent2 = parent.value;
      return parent2.default()?.eq2(node) === true;
    }
    case NodeKind.PatElem: {
      const parent2 = parent.value;
      return parent2.default()?.eq2(node) === true;
    }
    default:
      return false;
  }
}

/** oxlint's `needsParensForParent`, for a `node` that isn't parenthesized. */
function needsParensForParent(node: Expr): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
      case ExprKindTag.Cond:
      case ExprKindTag.Unary:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
      case ExprKindTag.Assign:
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
      case ExprKindTag.Satisfies:
        return true;
      case ExprKindTag.Call:
        return kind.value.callee().eq2(node);
      case ExprKindTag.New:
        return kind.value.callee().eq2(node);
      case ExprKindTag.TaggedTemplate:
        return kind.value.callee().eq2(node);
      case ExprKindTag.Dot:
        return kind.obj.eq2(node);
      case ExprKindTag.Index:
        return kind.obj.eq2(node);
      default:
        return false;
    }
  } else {
    if (parent.kind === NodeKind.Func) return parent.value.isArrow();
    return false;
  }
}

/** oxlint's fix for `<cast>expression`, which is `node`. */
function fixAsOxlint(fixer: File, node: Expr, expression: Expr, cast: Bytes): Fix {
  const needsParentheses = !node.isParenthesized() && needsParensForParent(node);
  let wrapsExpression = !expression.isParenthesized();
  if (wrapsExpression) {
    const kind = expression.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
        wrapsExpression = kind.op === BinOp.Comma;
        break;
      case ExprKindTag.Fn:
        wrapsExpression = kind.value.isArrow();
        break;
      case ExprKindTag.Object:
        wrapsExpression = !needsParentheses;
        if (wrapsExpression) {
          const parent = node.parent();
          const holds =
            parent.kind === NodeKind.Stmt
              ? isExpressionStatement(parent.value)
              : parent.kind === NodeKind.Func
                ? parent.value.isArrow()
                : false;
          wrapsExpression = holds;
        }
        break;
      case ExprKindTag.Assign:
      case ExprKindTag.Cond:
      case ExprKindTag.Yield:
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
      case ExprKindTag.Satisfies:
      case ExprKindTag.Instantiation:
        wrapsExpression = true;
        break;
      default:
        wrapsExpression = false;
    }
  }
  const text = needsParentheses ? letters("(") : NOTHING;
  const text2 = wrapsExpression ? letters("(") : NOTHING;
  const text3 = slice(fixer, expression.outerSpan());
  const text4 = wrapsExpression ? letters(")") : NOTHING;
  const text5 = needsParentheses ? letters(")") : NOTHING;
  const all = pinned(new Buf());
  for (const item of [text, text2, text3, text4, letters(" as "), cast, text5] as const) all.add(item);
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, all);
}
