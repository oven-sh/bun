"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import {
  align,
  ifGroupBreaks,
  ifGroupFitsOnLine,
  inAlign,
  inDedent,
  inGroup,
  inIndent,
  inSoftBlockIndent,
  indent,
  softLineBreak,
  softLineBreakOrSpace,
  space,
  writeWith,
} from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesParent, exprAsAstNodes, exprAstParent, typeNodeAstParent } from "../ast-nodes.ts";
import { exprArgument, exprTest } from "../fields.ts";
import { exprFmt, formatNode, typeNodeFmt } from "../format.ts";
import { isAngularPipe } from "../print/binary-like-expression.ts";
import { type Operand, OperandKind, writeTernary } from "./experimental-ternary.ts";
import { isCastTargetThatHidesItsKind } from "./typecast.ts";
import { indentStyleIsSpace } from "../../options.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { TypeKindTag, type TypeNode } from "../../../lint/ast/ty.ts";
import { ExprTag } from "../../../sema/hir.ts";

export const enum ConditionalLikeKind {
  ConditionalExpression,
  TSConditionalType,
}
export type ConditionalLike =
  | { readonly kind: ConditionalLikeKind.ConditionalExpression; readonly value: Expr }
  | { readonly kind: ConditionalLikeKind.TSConditionalType; readonly value: TypeNode };

export function operandFmt(self: Operand, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (self.kind === OperandKind.Expr) {
    exprFmt(self.value, f);
    return;
  }
  typeNodeFmt(self.value, f);
}

export function operandIsConditional(self: Operand): boolean {
  if (self.kind === OperandKind.Expr) {
    if (self.value.kind().kind === ExprKindTag.Cond) return true;
    return false;
  }
  if (self.value.kind().kind === TypeKindTag.Cond) return true;
  return false;
}

function conditionalLikeParent(self: ConditionalLike): AstNodes {
  "use inline";
  if (self.kind === ConditionalLikeKind.ConditionalExpression) return exprAstParent(self.value);
  return typeNodeAstParent(self.value);
}

/** The operands after the `?` and after the `:`. */
function conditionalLikeConsequentAndAlternate(self: ConditionalLike): [Operand, Operand] | null {
  if (self.kind === ConditionalLikeKind.ConditionalExpression) {
    const kind = self.value.kind();
    if (kind.kind === ExprKindTag.Cond) {
      return [
        { isConditionalOperand: true, kind: OperandKind.Expr, value: kind.yes },
        { isConditionalOperand: true, kind: OperandKind.Expr, value: kind.no },
      ];
    }
    return null;
  }
  const kind = self.value.kind();
  if (kind.kind === TypeKindTag.Cond) {
    return [
      { isConditionalOperand: true, kind: OperandKind.Type, value: kind.yes },
      { isConditionalOperand: true, kind: OperandKind.Type, value: kind.no },
    ];
  }
  return null;
}

/**
 * Prettier's `shouldExtraIndentForConditionalExpression`: true if `conditional` is the head of a chain of member
 * accesses and calls, and that chain is the whole value that's returned, assigned, etc.:
 *
 * ```javascript
 * return (
 *   a
 *     ? b
 *     : c
 * ).member;
 * ```
 */
export function shouldExtraIndent(conditional: Expr): boolean {
  let expression = conditional;
  let parent = exprAstParent(conditional);
  outer: for (;;) {
    const astNodes = parent;
    matched: {
      let e: Expr;
      arm: {
        switch (astNodes.kind) {
          case AstNodesKind.ChainExpression:
            break matched;
          case AstNodesKind.StaticMemberExpression: {
            const e = astNodes.value;
            if (e.object()?.eq2(expression) === true) {
              // The chain ends here.
              expression = e;
              break matched;
            }
            break;
          }
          case AstNodesKind.PrivateFieldExpression: {
            const e = astNodes.value;
            if (e.object()?.eq2(expression) === true) {
              expression = e;
              break matched;
            }
            break;
          }
          case AstNodesKind.ComputedMemberExpression: {
            const e = astNodes.value;
            if (e.object()?.eq2(expression) === true) {
              expression = e;
              break matched;
            }
            break;
          }
          case AstNodesKind.CallExpression: {
            const e = astNodes.value;
            if (e.callee()?.eq2(expression) === true) {
              expression = e;
              break matched;
            }
            break;
          }
          case AstNodesKind.TSNonNullExpression:
            expression = astNodes.value;
            break matched;
          case AstNodesKind.NewExpression: {
            const e = astNodes.value;
            if (e.callee()?.eq2(expression) === true) {
              expression = e;
              parent = astNodesParent(parent);
              break outer;
            }
            break;
          }
          case AstNodesKind.TSAsExpression:
            e = astNodes.value;
            break arm;
          case AstNodesKind.TSSatisfiesExpression:
            e = astNodes.value;
            break arm;
        }
        break;
      }
      expression = e;
      parent = astNodesParent(parent);
      break;
    }
    parent = astNodesParent(parent);
  }
  if (expression.eq2(conditional)) return false;
  {
    let e: Expr;
    switch (parent.kind) {
      case AstNodesKind.VariableDeclarator: {
        const declarator = parent.value;
        return declarator.init()?.eq2(expression) === true;
      }
      case AstNodesKind.ReturnStatement:
      case AstNodesKind.ThrowStatement:
        return true;
      case AstNodesKind.UnaryExpression:
        e = parent.value;
        break;
      case AstNodesKind.YieldExpression:
        e = parent.value;
        break;
      case AstNodesKind.AwaitExpression:
        e = parent.value;
        break;
      case AstNodesKind.AssignmentExpression: {
        const assignment = parent.value;
        return assignment.right()?.eq2(expression) === true;
      }
      default:
        return false;
    }
    return exprArgument(e)?.eq2(expression) === true;
  }
}

/** Where a conditional sits inside another one. */
const enum ConditionalLayoutKind {
  /** It isn't inside another conditional. */
  Root,
  /**
   * ```javascript
   * (
   *   a
   *     ? b
   *     : c
   * )
   *   ? d
   *   : e;
   * ```
   */
  NestedTest,
  /**
   * ```javascript
   * a
   *   ? b
   *     ? c
   *     : d
   *   : e;
   * ```
   */
  NestedConsequent,
  /**
   * The condition is aligned with what's after the parent's `:`.
   *
   * ```javascript
   * a
   *   ? b
   *   : c +
   *       d
   *     ? e
   *     : f;
   * ```
   */
  NestedAlternate,
}
type ConditionalLayout =
  | { readonly kind: ConditionalLayoutKind.Root; readonly jsxChain: boolean }
  | { readonly kind: ConditionalLayoutKind.NestedTest; readonly jsxChain: boolean }
  | { readonly kind: ConditionalLayoutKind.NestedConsequent }
  | { readonly kind: ConditionalLayoutKind.NestedAlternate };

function conditionalLayoutIsRoot(self: ConditionalLayout): boolean {
  "use inline";
  if (self.kind === ConditionalLayoutKind.Root) return true;
  return false;
}

function conditionalLayoutIsNestedTest(self: ConditionalLayout): boolean {
  "use inline";
  if (self.kind === ConditionalLayoutKind.NestedTest) return true;
  return false;
}

function conditionalLayoutIsNestedAlternate(self: ConditionalLayout): boolean {
  "use inline";
  if (self.kind === ConditionalLayoutKind.NestedAlternate) return true;
  return false;
}

function conditionalLayoutIsJsxChain(self: ConditionalLayout): boolean {
  "use inline";
  if ((self.kind === ConditionalLayoutKind.Root && self.jsxChain) || (self.kind === ConditionalLayoutKind.NestedTest && self.jsxChain))
    return true;
  return false;
}

export function isJsxConditionalChain(e: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(e);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Cond) continue;
    for (const operand of [kind.test, kind.yes, kind.no] as const) {
      const tag = operand.tag();
      if (tag === ExprTag.Jsx) return true;
      if (tag === ExprTag.Cond) pending.push(operand);
    }
  }
  return false;
}

export function conditionalLikeFmt(self: ConditionalLike, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (f.options().experimentalTernaries) {
    writeTernary(self, f);
    return;
  }
  new FormatConditionalLike(self, false).fmt(f);
}

class FormatConditionalLike implements Value {
  constructor(
    readonly conditional: ConditionalLike,
    /** It's inside a conditional that's a JSX chain. */
    readonly jsxChain: boolean,
  ) {}

  layout(f: Pinned<IrFormatterFormatter>): ConditionalLayout {
    const conditional = this.conditional;
    const astNodes = conditionalLikeParent(this.conditional);
    if (conditional.kind === ConditionalLikeKind.ConditionalExpression && astNodes.kind === AstNodesKind.ConditionalExpression) {
      const e = conditional.value;
      const parent = astNodes.value;
      if (!isCastTargetThatHidesItsKind(e, f)) {
        // In Prettier a type cast's parentheses are a node, and that node is then the parent.
        const kind = parent.kind();
        if (kind.kind === ExprKindTag.Cond) {
          if (kind.test.eq2(e)) return { kind: ConditionalLayoutKind.NestedTest, jsxChain: isJsxConditionalChain(e) };
        }
        if (kind.kind === ExprKindTag.Cond) {
          if (kind.yes.eq2(e)) return { kind: ConditionalLayoutKind.NestedConsequent };
        }
        return { kind: ConditionalLayoutKind.NestedAlternate };
      }
    }
    if (conditional.kind === ConditionalLikeKind.TSConditionalType && astNodes.kind === AstNodesKind.TSConditionalType) {
      const ty = conditional.value;
      const parent = astNodes.value;
      const kind = parent.kind();
      if (kind.kind === TypeKindTag.Cond) {
        const { check_, extends_ } = kind;
        if (check_.eq(ty) || extends_.eq(ty)) return { kind: ConditionalLayoutKind.NestedTest, jsxChain: false };
      }
      if (kind.kind === TypeKindTag.Cond) {
        if (kind.yes.eq(ty)) return { kind: ConditionalLayoutKind.NestedConsequent };
      }
      return { kind: ConditionalLayoutKind.NestedAlternate };
    }
    if (conditional.kind === ConditionalLikeKind.ConditionalExpression) {
      return { kind: ConditionalLayoutKind.Root, jsxChain: isJsxConditionalChain(conditional.value) };
    }
    return { kind: ConditionalLayoutKind.Root, jsxChain: false };
  }

  isParentStaticMemberExpression(layout: ConditionalLayout, f: Pinned<IrFormatterFormatter>): boolean {
    if (!(conditionalLayoutIsRoot(layout) && this.conditional.kind === ConditionalLikeKind.ConditionalExpression)) return false;
    const astNodes = conditionalLikeParent(this.conditional);
    if (astNodes.kind === AstNodesKind.StaticMemberExpression || astNodes.kind === AstNodesKind.PrivateFieldExpression) return true;
    if (astNodes.kind === AstNodesKind.BinaryExpression) {
      const binary = astNodes.value;
      // It's the left side.
      const operator = binary.binaryOp();
      return operator !== null && isAngularPipe(operator, f);
    }
    return false;
  }

  formatTest(f: Pinned<IrFormatterFormatter>, layout: ConditionalLayout): void {
    const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
      const conditional2 = this.conditional;
      if (conditional2.kind === ConditionalLikeKind.ConditionalExpression) {
        const conditional = conditional2.value;
        write(f2, exprTest(conditional));
        return;
      }
      const conditional = conditional2.value;
      const kind = conditional.kind();
      if (kind.kind === TypeKindTag.Cond) {
        const { check_, extends_ } = kind;
        write(f2, check_, space(), "extends", space(), extends_);
        return;
      }
    };
    if (conditionalLayoutIsNestedAlternate(layout)) {
      inAlign(f, formatInner, 2);
      return;
    }
    formatInner(f);
  }

  formatConsequentAndAlternate(f: Pinned<IrFormatterFormatter>): void {
    const andAlternate = conditionalLikeConsequentAndAlternate(this.conditional);
    if (andAlternate === null) return;
    const [consequent, alternate] = andAlternate;
    const isSpace2 = indentStyleIsSpace(f.options().indentStyle);
    // `a ? (b ? c : d) : e`
    const isNestedConsequent = operandIsConditional(consequent);
    write(f, softLineBreakOrSpace(), "?", space(), isNestedConsequent ? ifGroupFitsOnLine("(") : null);
    writeWith(f, f2 => {
      if (isSpace2) {
        align(2, consequent).fmt(f2);
        return;
      }
      indent<Operand>(consequent).fmt(f2);
    });
    write(f, isNestedConsequent ? ifGroupFitsOnLine(")") : null, softLineBreakOrSpace(), ":", space());
    writeWith(f, f2 => {
      if (isSpace2) {
        align(2, alternate).fmt(f2);
        return;
      }
      indent<Operand>(alternate).fmt(f2);
    });
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const layout = this.layout(f);
    const shouldExtraIndent2 =
      conditionalLayoutIsRoot(layout) &&
      this.conditional.kind === ConditionalLikeKind.ConditionalExpression &&
      shouldExtraIndent(this.conditional.value);
    const isJsxChain = this.jsxChain || conditionalLayoutIsJsxChain(layout);
    const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
      this.formatTest(f2, layout);
      const tail = (f3: Pinned<IrFormatterFormatter>): void => {
        this.formatConsequentAndAlternate(f3);
      };
      done: {
        if (isJsxChain) {
          const conditional = this.conditional;
          if (conditional.kind === ConditionalLikeKind.ConditionalExpression) {
            const conditional2 = conditional.value;
            const kind = conditional2.kind();
            if (kind.kind === ExprKindTag.Cond) {
              const { yes, no } = kind;
              write(
                f2,
                space(),
                "?",
                space(),
                new FormatJsxChainExpression(yes, false),
                space(),
                ":",
                space(),
                new FormatJsxChainExpression(no, true),
              );
              break done;
            }
          }
        }
        // The `dedent` undoes the parent's `align`, which with tabs would become an extra indentation
        // level.
        switch (layout.kind) {
          case ConditionalLayoutKind.Root:
          case ConditionalLayoutKind.NestedTest:
            {
              inIndent(f2, tail);
            }
            break;
          case ConditionalLayoutKind.NestedConsequent:
            {
              inDedent(f2, () => {
                inIndent(f2, tail);
              });
            }
            break;
          case ConditionalLayoutKind.NestedAlternate:
            tail(f2);
            break;
        }
      }
      // ```text
      // (a
      //   ? b
      //   : c
      // ).d
      // ```
      if (!shouldExtraIndent2 && !isJsxChain && this.isParentStaticMemberExpression(layout, f2)) {
        softLineBreak().fmt(f2);
        return;
      }
    };
    const grouped = (f2: Pinned<IrFormatterFormatter>): void => {
      if (conditionalLayoutIsRoot(layout) || conditionalLayoutIsNestedTest(layout)) {
        inGroup(f2, formatInner);
        return;
      }
      formatInner(f2);
    };
    if (conditionalLayoutIsNestedTest(layout) || shouldExtraIndent2) {
      inGroup(f, () => {
        inSoftBlockIndent(f, grouped);
      });
      return;
    }
    grouped(f);
  }
}

/**
 * An operand of a conditional that has a JSX element in it. If the conditional breaks, the operand is wrapped in
 * parentheses, unless it's `null`, `undefined` or a conditional after the `:`.
 *
 * ```javascript
 * a ? (
 *   <b>
 *     <c />
 *   </b>
 * ) : (
 *   <d>
 *     <e />
 *   </d>
 * );
 * ```
 */
export class FormatJsxChainExpression implements Value {
  constructor(
    readonly expression: Expr,
    /** It's the operand after the `:`. */
    readonly isAlternate: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    // A conditional expression in here isn't printed through `Expr`, so the stack check has to happen here.
    if (!f.context.hasStackLeft()) return;
    const expression = this.expression;
    const isConditional = expression.kind().kind === ExprKindTag.Cond && !isCastTargetThatHidesItsKind(expression, f);
    const kind = expression.kind();
    const noWrap =
      kind.kind === ExprKindTag.Ident
        ? isText(kind.value.bytes(), "undefined")
        : kind.kind === ExprKindTag.Null
          ? true
          : isConditional && this.isAlternate;
    const formatExpression = (f2: Pinned<IrFormatterFormatter>): void => {
      if (isConditional) {
        formatNode(exprAsAstNodes(expression), f2, f3 => {
          new FormatConditionalLike({ kind: ConditionalLikeKind.ConditionalExpression, value: expression }, true).fmt(f3);
        });
        return;
      }
      exprFmt(expression, f2);
    };
    if (noWrap) {
      formatExpression(f);
      return;
    }
    write(f, ifGroupBreaks("("));
    inSoftBlockIndent(f, formatExpression);
    write(f, ifGroupBreaks(")"));
  }
}
