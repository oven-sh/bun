"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { getVariableFromContext } from "../util-variable.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { repeat } from "../../../model/alloc/slice.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow problematic leaked values from being rendered. */
export class JsxNoLeakedRender implements Value {
  constructor(
    readonly allowsTernary: boolean,
    readonly allowsCoerce: boolean,
    /** The first of `validStrategies`. */
    readonly fixStrategy: Strategy | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-leaked-render", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.And]).withExprs([ExprTag.Cond]);
  }

  static new(options: Lasting<Json[]>): JsxNoLeakedRender {
    const config = optionsObject(options, 0);
    const configured = pinned(objectStrings(config, "validStrategies"));
    const strategies: Lasting<string[]> = objectHas(config, "validStrategies") ? configured.all() : ["ternary", "coerce"];
    return new JsxNoLeakedRender(
      strategies.includes("ternary"),
      strategies.includes("coerce"),
      strategies.length > 0 ? (strategies[0] === "coerce" ? Strategy.Coerce : Strategy.Ternary) : null,
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().withBinaries([BinOp.And]);
    if (!this.allowsTernary) on = on.withExprs([ExprTag.Cond]);
    return on.copy();
  }

  start(file: File): true | null {
    return file.hasExprs([ExprTag.Jsx]) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoLeakedRender>>): void {
    checkConditionalExpression(this, e, cx);
  }

  onBinary(e: Expr, cx: Pinned<Cx<JsxNoLeakedRender>>): void {
    checkLogicalExpression(this, e, cx);
  }

  /** `ruleFixer`. Upstream throws if there's no strategy. */
  fix(fixer: File, reported: Expr, left: Expr, right: Expr): Pinned<Fix> | null {
    const fixStrategy = this.fixStrategy;
    if (fixStrategy === null) return null;
    let text: Pinned<Buf>;
    if (fixStrategy === Strategy.Coerce) {
      const buf = coerced(reported, left, right);
      if (buf === null) return null;
      text = buf;
    } else {
      let trimmed = left;
      for (;;) {
        const expr = unaryArgument(trimmed);
        const argument = expr !== null ? unaryArgument(expr) : null;
        if (argument === null) break;
        trimmed = argument;
      }
      let open: Bytes;
      let close: Bytes;
      if (left.isParenthesized()) {
        open = letters("(");
        close = letters(")");
      } else {
        open = NOTHING;
        close = NOTHING;
      }
      text = concat(open, trimmed.text(), close, letters(" ? "), right.text(), letters(" : null"));
    }
    return fixerReplace<Expr, Pinned<Buf>>(fixer, reported, text);
  }
}

const enum Strategy {
  Ternary,
  Coerce,
}

const NO_POTENTIAL_LEAKED_RENDER: Message = Message.new(
  "noPotentialLeakedRender",
  "Potential leaked value that might cause unintentionally rendered values or rendering crashes",
);

function checkLogicalExpression(rule: JsxNoLeakedRender, e: Expr, cx: Pinned<Cx<JsxNoLeakedRender>>): void {
  // `JSXExpressionContainer > ..`
  if (e.jsxContainerSpan() === null) return;
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Binary) return;
  const { left, right } = kind;
  let isValid2: boolean = rule.allowsCoerce && (isCoerceValidNestedLogicalExpression(left) || isDeclaredAsBoolean(left));
  if (!isValid2) {
    const leftString = left.asString();
    isValid2 = leftString !== null && leftString.bytes().length === 0;
    if (isValid2) {
      const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(cx.base.file);
      isValid2 = (orderOf(x, 18n) || orderOf(x2, 0n) || orderOf(x3, 0n)) >= 0;
    }
  }
  if (!isValid2) {
    cx.report(e, NO_POTENTIAL_LEAKED_RENDER)
      .fix(fixer => rule.fix(fixer, e, left, right))
      .drop();
  }
}

function checkConditionalExpression(rule: JsxNoLeakedRender, e: Expr, cx: Pinned<Cx<JsxNoLeakedRender>>): void {
  // `JSXExpressionContainer > ..`
  if (e.jsxContainerSpan() === null) return;
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Cond) return;
  const { test, yes, no } = kind;
  // `TERNARY_INVALID_ALTERNATE_VALUES`. `undefined` is also the `value` of anything that isn't a `Literal`.
  const noKind = no.kind();
  const isValidAlternate =
    noKind.kind === ExprKindTag.Jsx
      ? !noKind.value.isFragment()
      : isLiteral(no) && holdsFor(no.tag(), tag => !(tag === ExprTag.Null || tag === ExprTag.False));
  if (!isValidAlternate) {
    cx.report(e, NO_POTENTIAL_LEAKED_RENDER)
      .fix(fixer => rule.fix(fixer, e, test, yes))
      .drop();
  }
}

function isLogicalExpression(e: Expr): boolean {
  const binaryOp = e.binaryOp();
  if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish)) return true;
  return false;
}

/** Returns a `UnaryExpression`'s `argument`. */
function unaryArgument(e: Expr): Expr | null {
  const kind = e.kind();
  if (
    kind.kind === ExprKindTag.Unary &&
    (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
  )
    return null;
  if (kind.kind === ExprKindTag.Unary) return kind.operand;
  return null;
}

/** `getIsCoerceValidNestedLogicalExpression` */
function isCoerceValidNestedLogicalExpression(e: Expr): boolean {
  for (;;) {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    const left = kind.left;
    if (!isCoerceValidNestedLogicalExpression(kind.right)) return false;
    e = left;
  }
  // `COERCE_VALID_LEFT_SIDE_EXPRESSIONS`: a `UnaryExpression`, a `BinaryExpression` or a `CallExpression`.
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary) return kind.op !== BinOp.Comma;
  if (kind.kind === ExprKindTag.Call) return !e.isChainRoot();
  return unaryArgument(e) !== null;
}

function extractExpressionBetweenLogicalAnds(e: Expr, all: Pinned<Vec<Expr>>): void {
  const operands = pinned(new Vec<Expr>());
  for (;;) {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) break;
    const left = kind.left;
    operands.push(kind.right);
    e = left;
  }
  all.push(e);
  const exprs = operands.all();
  for (let i = exprs.length - 1; i >= 0; i--) {
    const operand = exprs[i];
    extractExpressionBetweenLogicalAnds(operand, all);
  }
}

/** True if it's a variable whose first declaration has `true` or `false` as its `init`. */
function isDeclaredAsBoolean(e: Expr): boolean {
  const f = (): Expr | null => {
    const name = e.asIdent();
    if (name === null) return null;
    const variableFromContext = getVariableFromContext({ kind: NodeKind.Expr, value: e }, name);
    if (variableFromContext === null) return null;
    const file = variableFromContext.file;
    const variable = variableFromContext.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const ident = e.asIdent();
    if (ident === null) return null;
    const variableFromContext2 = getVariableFromContext({ kind: NodeKind.Expr, value: e }, ident);
    if (variableFromContext2 === null) return null;
    const file2 = variableFromContext2.file;
    const variable2 = variableFromContext2.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let semanticDeclaration: Declaration | null = null;
    for (const decl of decls) {
      semanticDeclaration = newDeclaration(file2, decl);
      break;
    }
    if (semanticDeclaration === null) return null;
    const node2 = declarationNode(semanticDeclaration);
    if (node2 === null) return null;
    if (node2.kind === NodeKind.VarDecl) return node2.value.init();
    return null;
  };
  const expr = f();
  const exprTag = expr !== null ? expr.tag() : null;
  if (exprTag !== null && (exprTag === ExprTag.True || exprTag === ExprTag.False)) return true;
  return false;
}

/** Returns the text that the `coerce` strategy replaces `reported` with. */
function coerced(reported: Expr, left: Expr, right: Expr): Pinned<Buf> | null {
  // The `no` in `left ? false : no`.
  const kind = reported.kind();
  const alternateOfFalse = kind.kind === ExprKindTag.Cond && kind.yes.tag() === ExprTag.False ? kind.no : null;
  const expressions = pinned(new Vec<Expr>());
  extractExpressionBetweenLogicalAnds(left, expressions);
  const out = pinned(new Buf());
  const all = expressions.all();
  for (let index = 0; index < all.length; index++) {
    const it = all[index];
    const separator = index > 0 ? letters(" && ") : NOTHING;
    const isCoerceValidNestedLogicalExpression2 = isCoerceValidNestedLogicalExpression(it);
    const coercion = isCoerceValidNestedLogicalExpression2
      ? NOTHING
      : !isCoerceValidNestedLogicalExpression2 && alternateOfFalse !== null && it.eq2(left)
        ? letters("!")
        : letters("!!");
    let open: Bytes;
    let close: Bytes;
    if (it.isParenthesized()) {
      open = letters("(");
      close = letters(")");
    } else {
      open = NOTHING;
      close = NOTHING;
    }
    out.add(concat(separator, coercion, open, it.text(), close).bytes());
  }
  if (alternateOfFalse !== null) {
    const name = alternateOfFalse.asIdent();
    const value =
      name !== null ? name.bytes() : name === null && isLiteral(alternateOfFalse) ? alternateOfFalse.text() : letters("undefined");
    const operator = isLogicalExpression(left) ? letters(" ? false : ") : letters(" && ");
    return concat(out.bytes(), operator, value);
  }
  const rightText = right.text();
  if (isLiteral(right)) return null;
  if (right.tag() === ExprTag.Cond || isLogicalExpression(right)) return concat(out.bytes(), letters(" && ("), rightText, letters(")"));
  const rightKind = right.kind();
  if (rightKind.kind === ExprKindTag.Jsx && !rightKind.value.isFragment()) {
    const lineBreak = immutableLastIndexOfChar(rightText, 10);
    if (lineBreak !== null) {
      const from = lineBreak + 1;
      if (from > rightText.length) return null;
      let lastLine = cut(rightText, from);
      let indent: usize = 0;
      for (;;) {
        const len = jsWhitespaceLen(lastLine);
        if (len < 1) break;
        if (len > lastLine.length) return null;
        lastLine = cut(lastLine, len);
        indent++;
      }
      // Upstream throws if there are fewer than two.
      if (indent < 2) return null;
      const start = pinned(repeat(letters(" "), indent));
      const close = pinned(repeat(letters(" "), indent - 2));
      return concat(out.bytes(), letters(" && (\n"), start.bytes(), rightText, letters("\n"), close.bytes(), letters(")"));
    }
  }
  return concat(out.bytes(), letters(" && "), rightText);
}
