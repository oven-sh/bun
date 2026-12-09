"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBool, objectHas, objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { position } from "../../source.ts";
import { Span } from "../../span.ts";
import { tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow missing parentheses around multiline JSX. */
export class JsxWrapMultilines implements Value {
  constructor(
    readonly declaration: Wrap,
    readonly assignment: Wrap,
    readonly return_: Wrap,
    readonly arrow: Wrap,
    readonly condition: Wrap,
    readonly logical: Wrap,
    readonly prop: Wrap,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-wrap-multilines", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxWrapMultilines {
    const userOptions = optionsObject(options, 0);
    const context = "declaration";
    const userOptionsStr = objectStr(userOptions, context);
    const userOptionsBool = objectBool(userOptions, context);
    const declaration =
      (userOptionsStr !== null && userOptionsStr === "parens") || (userOptionsBool !== null && userOptionsBool)
        ? Wrap.Parens
        : userOptionsStr !== null && userOptionsStr === "parens-new-line"
          ? Wrap.ParensNewLine
          : userOptionsStr !== null && userOptionsStr === "never"
            ? Wrap.Never
            : objectHas(userOptions, context)
              ? Wrap.Ignore
              : Wrap.Parens;
    const context2 = "assignment";
    const str2 = objectStr(userOptions, context2);
    const bool2 = objectBool(userOptions, context2);
    const assignment =
      (str2 !== null && str2 === "parens") || (bool2 !== null && bool2)
        ? Wrap.Parens
        : str2 !== null && str2 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str2 !== null && str2 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context2)
              ? Wrap.Ignore
              : Wrap.Parens;
    const context3 = "return";
    const str3 = objectStr(userOptions, context3);
    const bool3 = objectBool(userOptions, context3);
    const return_ =
      (str3 !== null && str3 === "parens") || (bool3 !== null && bool3)
        ? Wrap.Parens
        : str3 !== null && str3 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str3 !== null && str3 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context3)
              ? Wrap.Ignore
              : Wrap.Parens;
    const context4 = "arrow";
    const str4 = objectStr(userOptions, context4);
    const bool4 = objectBool(userOptions, context4);
    const arrow =
      (str4 !== null && str4 === "parens") || (bool4 !== null && bool4)
        ? Wrap.Parens
        : str4 !== null && str4 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str4 !== null && str4 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context4)
              ? Wrap.Ignore
              : Wrap.Parens;
    const context5 = "condition";
    const str5 = objectStr(userOptions, context5);
    const bool5 = objectBool(userOptions, context5);
    const condition =
      (str5 !== null && str5 === "parens") || (bool5 !== null && bool5)
        ? Wrap.Parens
        : str5 !== null && str5 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str5 !== null && str5 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context5)
              ? Wrap.Ignore
              : Wrap.Ignore;
    const context6 = "logical";
    const str6 = objectStr(userOptions, context6);
    const bool6 = objectBool(userOptions, context6);
    const logical =
      (str6 !== null && str6 === "parens") || (bool6 !== null && bool6)
        ? Wrap.Parens
        : str6 !== null && str6 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str6 !== null && str6 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context6)
              ? Wrap.Ignore
              : Wrap.Ignore;
    const context7 = "prop";
    const str7 = objectStr(userOptions, context7);
    const bool7 = objectBool(userOptions, context7);
    return new JsxWrapMultilines(
      declaration,
      assignment,
      return_,
      arrow,
      condition,
      logical,
      /* prop */ (str7 !== null && str7 === "parens") || (bool7 !== null && bool7)
        ? Wrap.Parens
        : str7 !== null && str7 === "parens-new-line"
          ? Wrap.ParensNewLine
          : str7 !== null && str7 === "never"
            ? Wrap.Never
            : objectHas(userOptions, context7)
              ? Wrap.Ignore
              : Wrap.Ignore,
    );
  }

  /** upstream's `check`. In every position it checks, a `(` before the JSX is a parenthesis around it. */
  onExpr(node: Expr, cx: Pinned<Cx<JsxWrapMultilines>>): void {
    const context = this.contextOf(node);
    if (context === null) return;
    const file = cx.base.file;
    const span = node.span();
    switch (this.getOption(context)) {
      case Wrap.Ignore:
        return;
      case Wrap.Parens:
        if (!node.isParenthesized() && !isOnOneLine(file, span)) {
          const gone = pinned(
            cx
              .report(node, MISSING_PARENS)
              .listenedOn<Node>(node.parent())
              .onExit(context === Context.Arrow)
              .fix((fixer: File): Pinned<Fix> =>
                fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(letters("("), node.text(), letters(")"))),
              ),
          );
          gone.drop();
          return;
        }
        return;
      case Wrap.ParensNewLine: {
        if (isOnOneLine(file, span)) return;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(node.parens());
        const left = ref.value;
        if (left.length > 0) ref.value = subarray(left, 1);
        if (left.length === 0) {
          const gone = pinned(
            cx
              .report(node, MISSING_PARENS)
              .listenedOn<Node>(node.parent())
              .onExit(context === Context.Arrow)
              .fix((fixer: File): Pinned<Fix> | null => wrapOnNewLines(fixer, node)),
          );
          gone.drop();
          return;
        }
        const parens = left[0];
        const inside = parens.shrink(1, 1);
        const needsOpening = isOnOneLine(file, Span.before(inside.start, span));
        const needsClosing = isOnOneLine(file, Span.after(span, inside.end));
        if (needsOpening || needsClosing) {
          const gone = pinned(
            cx
              .report(node, PARENS_ON_NEW_LINES)
              .listenedOn<Node>(node.parent())
              .onExit(context === Context.Arrow)
              .fix((fixer: File): Pinned<Fix> =>
                fixerReplace<Expr, Pinned<Buf>>(
                  fixer,
                  node,
                  concat(needsOpening ? letters("\n") : NOTHING, node.text(), needsClosing ? letters("\n") : NOTHING),
                ),
              ),
          );
          gone.drop();
          return;
        }
        return;
      }
      default: {
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(node.parens());
        const left = ref.value;
        if (left.length > 0) ref.value = subarray(left, 1);
        if (left.length > 0) {
          const parens = left[0];
          const gone = pinned(
            cx
              .report(node, EXTRA_PARENS)
              .listenedOn<Node>(node.parent())
              .onExit(context === Context.Arrow)
              .fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Bytes>(fixer, parens, node.text())),
          );
          gone.drop();
          return;
        }
        return;
      }
    }
  }

  getOption(context: Context): Wrap {
    switch (context) {
      case Context.Declaration:
        return this.declaration;
      case Context.Assignment:
        return this.assignment;
      case Context.Return:
        return this.return_;
      case Context.Arrow:
        return this.arrow;
      case Context.Condition:
        return this.condition;
      case Context.Logical:
        return this.logical;
      default:
        return this.prop;
    }
  }

  /** Returns the `type` that one of upstream's listeners passes to `check` along with `node`. */
  contextOf(node: Expr): Context | null {
    const parent = node.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Jsx:
            return null;
          case ExprKindTag.Binary:
            if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
              return kind.right.eq2(node) ? Context.Logical : null;
            }
            break;
          case ExprKindTag.Cond:
            if (kind.test.eq2(node)) return null;
            if (this.condition !== Wrap.Ignore) return Context.Condition;
            // Without `condition`, the branches of a declared or assigned `?:` are checked as a declaration or
            // assignment.
            return declarationOrAssignment(parent2);
        }
        return declarationOrAssignment(node);
      }
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        return parent2.tag() === StmtTag.Return ? Context.Return : null;
      }
      case NodeKind.Func:
        // Only an arrow function has an expression as its body.
        return Context.Arrow;
      case NodeKind.Prop: {
        const parent2 = parent.value;
        const isInContainer = parent2.isJsxAttribute() && parent2.kind() !== PropKind.Spread;
        return isInContainer && node.jsxContainerSpan() !== null ? Context.Prop : null;
      }
      default:
        return declarationOrAssignment(node);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Wrap {
  Ignore,
  Parens,
  ParensNewLine,
  Never,
}

/** upstream's `type` */
const enum Context {
  Declaration,
  Assignment,
  Return,
  Arrow,
  Condition,
  Logical,
  Prop,
}

const MISSING_PARENS: Message = Message.new("missingParens", "Missing parentheses around multilines JSX");
const EXTRA_PARENS: Message = Message.new("extraParens", "Expected no parentheses around multilines JSX");
const PARENS_ON_NEW_LINES: Message = Message.new("parensOnNewLines", "Parentheses around JSX should be on separate lines");

/** Returns the `type` if `node` is a `VariableDeclarator`'s `init` or an `AssignmentExpression`'s `right`. */
function declarationOrAssignment(node: Expr): Context | null {
  const parent = node.parent();
  if (parent.kind === NodeKind.VarDecl) return Context.Declaration;
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign) return kind.value.eq2(node) && !parent2.isAssignmentTarget() ? Context.Assignment : null;
    return null;
  }
  return null;
}

/** The `parens-new-line` fix for JSX without parentheses. */
function wrapOnNewLines(fixer: File, node: Expr): Pinned<Fix> | null {
  "use cold";
  const span = node.span();
  const tokenBefore = tokensBefore(fixer, node).withComments().next();
  if (tokenBefore === null) return null;
  if (isOnOneLine(fixer, tokenBefore.span().between(span)))
    return fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(letters("(\n"), node.text(), letters("\n)")));
  const tokenAfter = tokensAfter(fixer, node).withComments().next();
  let end: u32;
  done: {
    if (tokenAfter !== null) {
      const bytes = tokenAfter.value();
      if ((bytes.length === 1 && bytes[0] === ch(";")) || (bytes.length === 1 && bytes[0] === ch("}"))) {
        end = tokenAfter.raw.start;
        break done;
      }
    }
    end = span.end;
  }
  const column = position(fixer, span.start).column;
  // In column 1 upstream throws: `" ".repeat(-1)`.
  let closingColumn: usize;
  if (column > 0) {
    if (column < 2) return null;
    closingColumn = column - 2;
  } else {
    closingColumn = 0;
  }
  // A comment's `value` is its text without the `//` or `/*`.
  const text = tokenBefore.value();
  const fixed = pinned(Buf.of(trimJsWhitespace(text)));
  if (!((text.length === 1 && text[0] === ch("{")) || (text.length === 1 && text[0] === ch("[")))) fixed.push(ch(" "));
  fixed.addShort(0xa28n, 2);
  fixed.resize(fixed.length + column, ch(" "));
  fixed.add(node.text());
  fixed.push(10);
  fixed.resize(fixed.length + closingColumn, ch(" "));
  fixed.push(ch(")"));
  return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(tokenBefore.raw.start, end), fixed);
}
