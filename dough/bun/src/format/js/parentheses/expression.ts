"use on demand";
"use among threads";
import { type Bytes, NOTHING, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { isPlaceholderInJs } from "../../html/utilities.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import {
  type AstNodes,
  AstNodesKind,
  ExpressionStatementKind,
  astAncestors,
  astNodesIsCallLikeCallee,
  astNodesParent,
  equalsAstNodes,
  exprAsAstNodes,
  exprAsChainElement,
  exprAstParent,
  expressionStatementIsArrowFunctionBody,
  getValueOfAstNodes,
} from "../ast-nodes.ts";
import { exprExpression, exprTagExpression, exprTest, stmtForInit, stmtForLeft, stmtIsForAwait } from "../fields.ts";
import { isAngularPipe, shouldFlatten } from "../print/binary-like-expression.ts";
import { hasArgumentLeadingComments } from "../print/return-or-throw-statement.ts";
import {
  binOpAsStr,
  binOpIsLogical,
  binOpIsRemainder,
  binOpPrecedence,
  precedenceCmp,
  precedenceIsAdditive,
  precedenceIsBitwise,
  precedenceIsShift,
  unOpAsStr,
  unOpIsPrefix,
  unOpIsUpdate,
} from "../utils/operators.ts";
import { hasComments, hasCommentsThatCount, isCastTarget } from "../utils/typecast.ts";
import { HtmlRoot, flavorIsOxfmt, semicolonsIsAsNeeded } from "../../options.ts";
import { FnBodyKind, Modifier } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { nodeAsExpr } from "../../../lint/ast/node.ts";
import { StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import type { Span } from "../../../lint/span.ts";
import { BinOp, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";

/** True if `e`, as ESTree's `Expression`, needs parentheses. For a whole optional chain that's the `ChainExpression`. */
export function expressionNeedsParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  if (e.isChainRoot()) return chainExpressionNeedsParentheses(e, f);
  return needsParentheses(e, f);
}

/** True if the `ChainExpression` around `e`, which is a whole optional chain, needs parentheses. */
export function chainExpressionNeedsParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  if (isCastTarget(e, f)) return false;
  const parent = astNodesParent({ kind: AstNodesKind.ChainExpression, value: e });
  const answer = parentNeedsParentheses(e, parent, f);
  if (answer !== null) return answer;
  // Prettier's `shouldAddParenthesesToChainExpression`: something that isn't part of the chain continues after it.
  switch (parent.kind) {
    case AstNodesKind.TSNonNullExpression:
    case AstNodesKind.TaggedTemplateExpression:
      return true;
    case AstNodesKind.StaticMemberExpression: {
      const member = parent.value;
      return !member.isOptional();
    }
    case AstNodesKind.PrivateFieldExpression: {
      const member = parent.value;
      return !member.isOptional();
    }
    case AstNodesKind.ComputedMemberExpression: {
      const member = parent.value;
      return !member.isOptional() && member.object()?.eq2(e) === true;
    }
    case AstNodesKind.CallExpression: {
      const call = parent.value;
      return !call.isOptional() && call.callee()?.eq2(e) === true;
    }
    case AstNodesKind.NewExpression: {
      const new_ = parent.value;
      return new_.callee()?.eq2(e) === true;
    }
    default:
      return false;
  }
}

/**
 * True if the source text of `e`, which is parenthesized in the source, would mean something else without the
 * parentheses, even though `e` itself doesn't need them. Formatted code gets them further in, or is printed
 * differently: `({}.a) && b` is `({}).a && b`, `(new A).b` is `new A().b`. Prettier drops them from text it copies
 * verbatim.
 */
export function sourceTextNeedsItsParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  // Type cast parentheses are printed anyway.
  const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(e.parens());
  let found: boolean = true;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    const item = left[0];
    if (!f.comments().isCastParenthesis(item.start)) {
      found = false;
      break;
    }
  }
  if (found) return false;
  // What follows would be parsed as part of it, or `<T>` would be parsed as two comparisons.
  const kind = e.kind();
  let continuesWith: Bytes;
  if (kind.kind === ExprKindTag.Instantiation) {
    // `(a<T>) + b`, `(a<T>).b`, `(a<T>)()`, `(a<T>)<U>`, `(a<T>)!`
    continuesWith = letters("+-<>.[(`!");
  } else {
    if (kind.kind === ExprKindTag.New && kind.value.closeParen() === null) {
      // `(new A).b`, `(new A)()`, `(new A)<T>`, `(new A)!.b`
      continuesWith = letters(".[(`<!");
    } else {
      continuesWith = NOTHING;
    }
  }
  if (continuesWith.length !== 0) {
    const char = startOfTokenAfter(e, f);
    if (char !== null && containsChar(continuesWith, char)) return true;
  }
  // Check what it starts with, because `{`, `function`, `class` and `let[` start a statement.
  let first = e;
  for (;;) {
    const kind = first.kind();
    let expr: Expr | null;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Dot:
          expr = kind.obj;
          break matched;
        case ExprKindTag.Index:
          expr = kind.obj;
          break matched;
        case ExprKindTag.Call:
          expr = kind.value.callee();
          break matched;
        case ExprKindTag.TaggedTemplate:
          expr = kind.value.callee();
          break matched;
        case ExprKindTag.Cond:
          expr = kind.test;
          break matched;
        case ExprKindTag.As: {
          const expr2 = kind.expr;
          if (!first.isAngleBracketAssertion()) {
            expr = expr2;
            break matched;
          }
          break;
        }
        case ExprKindTag.AsConst: {
          const expr2 = kind.value;
          if (!first.isAngleBracketAssertion()) {
            expr = expr2;
            break matched;
          }
          break;
        }
        case ExprKindTag.Satisfies: {
          const expr2 = kind.expr;
          if (!first.isAngleBracketAssertion()) {
            expr = expr2;
            break matched;
          }
          break;
        }
        case ExprKindTag.NonNull: {
          const expr2 = kind.value;
          if (!first.isAngleBracketAssertion()) {
            expr = expr2;
            break matched;
          }
          break;
        }
        case ExprKindTag.Instantiation: {
          const expr2 = kind.expr;
          if (!first.isAngleBracketAssertion()) {
            expr = expr2;
            break matched;
          }
          break;
        }
        case ExprKindTag.Unary:
          if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
            expr = kind.operand;
            break matched;
          }
          break;
      }
      expr = first.left();
    }
    if (expr === null) break;
    if (expr.isParenthesized()) break;
    if (expr.kind().kind === ExprKindTag.Ident ? needsParentheses(expr, f) : wouldStartStatement(expr, e)) return true;
    first = expr;
  }
  // `in` ends the initializer of a `for`.
  return isInForStatementInitializer(e, f) && hasBareIn(e);
}

/**
 * Returns the first byte of the token printed after `e`, if that token belongs to an expression that contains `e`.
 * Returns `null` for a token that ends an expression: `)`, `]`, `}`, `;`.
 *
 * `b + e + c`: `e` is the end of `b + e`, and the `+` of `(b + e) + c` is printed after it.
 */
function startOfTokenAfter(e: Expr, f: Pinned<IrFormatterFormatter>): u8 | null {
  let current = e;
  for (;;) {
    const currentParent = current.parent();
    let parent: Expr;
    if (currentParent.kind === NodeKind.Expr) {
      parent = currentParent.value;
    } else if (currentParent.kind === NodeKind.Func) {
      const func = currentParent.value;
      // The body of an arrow function.
      const expr = nodeAsExpr(func.owner());
      if (expr === null) return null;
      parent = expr;
    } else {
      return null;
    }
    const kind = parent.kind();
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.obj.eq2(current)) return ch(".");
          break;
        case ExprKindTag.Index:
          if (kind.obj.eq2(current)) return ch("[");
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          const child = call.callee();
          if (child.eq2(current)) return ch("(");
          break;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          const child = call.callee();
          if (child.eq2(current)) return ch("(");
          break;
        }
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          const child = call.callee();
          if (child.eq2(current)) return ch("`");
          break;
        }
        case ExprKindTag.NonNull:
          return ch("!");
        case ExprKindTag.Instantiation:
          return ch("<");
        case ExprKindTag.Binary: {
          const op = kind.op;
          if (kind.left.eq2(current)) {
            const all = binOpAsStr(op);
            return all.length > 0 ? all.charCodeAt(0) : null;
          }
          break matched;
        }
        case ExprKindTag.Unary: {
          const op = kind.op;
          if (!unOpIsPrefix(op)) {
            const all = unOpAsStr(op);
            return all.length > 0 ? all.charCodeAt(0) : null;
          }
          if (!f.isQuiet() && hasCommentsThatCount(current, f)) return null;
          break matched;
        }
        case ExprKindTag.Cond:
          if (kind.test.eq2(current)) return ch("?");
          if (kind.yes.eq2(current)) return ch(":");
          break matched;
        case ExprKindTag.Assign:
          if (kind.target.eq2(current)) return ch("=");
          break matched;
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
          if (!parent.isAngleBracketAssertion()) return ch("a");
          break matched;
        case ExprKindTag.Satisfies:
          if (!parent.isAngleBracketAssertion()) return ch("a");
          break;
        case ExprKindTag.Await:
        case ExprKindTag.Yield:
        case ExprKindTag.Fn:
          break matched;
      }
      // A unary expression prints parentheses around an operand with comments.
      // `current` is the end of `parent`.
      // An argument, an element, an index, ..
      return null;
    }
    if (isCastTarget(parent, f) || expressionNeedsParentheses(parent, f)) return null;
    current = parent;
  }
}

/**
 * True if `first`, which the text of `e` starts with, would be parsed as the start of a block, a function declaration
 * or a class declaration if `e` had no parentheses.
 */
function wouldStartStatement(first: Expr, e: Expr): boolean {
  const kind = first.kind();
  let isObject: boolean;
  let isDeclaration: boolean;
  switch (kind.kind) {
    case ExprKindTag.Object:
      isObject = true;
      isDeclaration = false;
      break;
    case ExprKindTag.Fn: {
      const func = kind.value;
      isObject = false;
      isDeclaration = !func.isArrow();
      break;
    }
    case ExprKindTag.Class:
      isObject = false;
      isDeclaration = true;
      break;
    default:
      isObject = false;
      isDeclaration = false;
  }
  if (!isObject && !isDeclaration) return false;
  const [outermost, container] = leftEdgeEnd(e, exprAsAstNodes(e));
  const isSequence = outermost.binaryOp() === BinOp.Comma;
  // A sequence gets parentheses there anyway.
  switch (container.kind) {
    case AstNodesKind.ExpressionStatement:
      if (container.value.kind === ExpressionStatementKind.Stmt) return !isSequence;
      if (container.value.kind === ExpressionStatementKind.ArrowBody) {
        // So do a sequence and an assignment here.
        return isObject && !isSequence && outermost.kind().kind !== ExprKindTag.Assign;
      }
      break;
    case AstNodesKind.ExportDefaultDeclaration:
      return isDeclaration;
  }
  return false;
}

/** True if `e` contains an `a in b` that isn't inside parentheses, brackets or braces within `e`. */
function hasBareIn(e: Expr): boolean {
  const pending = pinned(vecOf([e]));
  // Iterative, because verbatim text can be nested arbitrarily deep.
  while (pending.length > 0) {
    const next = pending.pop();
    if (next.binaryOp() === BinOp.In) return true;
    const kind = next.kind();
    let first: Expr | null;
    let second: Expr | null;
    switch (kind.kind) {
      case ExprKindTag.Binary: {
        const { left, right } = kind;
        first = left;
        second = right;
        break;
      }
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        first = target;
        second = value;
        break;
      }
      case ExprKindTag.Cond: {
        const { test, no } = kind;
        // Any expression can be between `?` and `:`.
        first = test;
        second = no;
        break;
      }
      case ExprKindTag.Dot:
        first = kind.obj;
        second = null;
        break;
      case ExprKindTag.Index:
        first = kind.obj;
        second = null;
        break;
      case ExprKindTag.Call:
        first = kind.value.callee();
        second = null;
        break;
      case ExprKindTag.New:
        first = kind.value.callee();
        second = null;
        break;
      case ExprKindTag.TaggedTemplate:
        first = kind.value.callee();
        second = null;
        break;
      case ExprKindTag.Unary:
        first = kind.operand;
        second = null;
        break;
      case ExprKindTag.Await:
        first = kind.value;
        second = null;
        break;
      case ExprKindTag.As:
        first = kind.expr;
        second = null;
        break;
      case ExprKindTag.Satisfies:
        first = kind.expr;
        second = null;
        break;
      case ExprKindTag.AsConst:
        first = kind.value;
        second = null;
        break;
      case ExprKindTag.NonNull:
        first = kind.value;
        second = null;
        break;
      case ExprKindTag.Instantiation:
        first = kind.expr;
        second = null;
        break;
      case ExprKindTag.Yield:
        first = kind.value;
        second = null;
        break;
      case ExprKindTag.Fn: {
        const func = kind.value;
        const body = func.body();
        if (body.kind === FnBodyKind.Expr && func.isArrow()) {
          first = body.value;
          second = null;
        } else {
          first = null;
          second = null;
        }
        break;
      }
      default:
        first = null;
        second = null;
    }
    for (const item of [first, second] as const) {
      if (item === null) continue;
      if (item.isParenthesized()) continue;
      pending.push(item);
    }
  }
  return false;
}

/** True if `e` itself needs parentheses, not the `ChainExpression` around it. */
export function needsParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return mayNeedParentheses(e) && needsParenthesesInPosition(e, f);
}

/**
 * A cheap necessary condition that only looks at the kind of `e`, its direct parent, and the parent's kind. It's false
 * for nearly every expression. Each `false` here matches what [`needs_parentheses_in_position`] returns for that pair.
 */
function mayNeedParentheses(e: Expr): boolean {
  const tag = e.tag();
  switch (tag) {
    case ExprTag.Missing:
    case ExprTag.PrivateIdentifier:
    case ExprTag.Super:
    case ExprTag.Spread:
      return false;
    case ExprTag.Ident: {
      const text = e.text();
      // `l\u0065t` is `let`.
      return (
        isNameThatMayNeedParentheses(text) ||
        (text.length >= 8 && containsChar(text, ch("\\"))) ||
        (text.length >= 35 && startsWithText(text, "PRETTIER_"))
      );
    }
    case ExprTag.Binary: {
      const binaryOp = e.binaryOp();
      if (binaryOp === null || (binaryOp !== null && (binaryOp === BinOp.In || binaryOp === BinOp.Comma))) return true;
      break;
    }
  }
  const parent = e.parent();
  // For anything but an assignment, the only initializer that needs parentheses is `for (var a = (e) in b);`.
  const x = (tag as ExprTag) === ExprTag.Assign;
  if (parent.kind === NodeKind.VarDecl && !x) return isForInStatementInit(e);
  switch (tag as ExprTag) {
    case ExprTag.This:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.BigInt:
    case ExprTag.Regex:
    case ExprTag.Template:
    case ExprTag.ImportMeta:
    case ExprTag.NewTarget:
    case ExprTag.Array:
      return false;
    case ExprTag.Number:
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        const tag = parent2.tag();
        if (tag === ExprTag.Dot || tag === ExprTag.Index) return true;
      }
      return false;
    case ExprTag.String:
      if (parent.kind === NodeKind.Stmt) return true;
      return false;
    case ExprTag.New:
      if (parent.kind === NodeKind.Class) return true;
      return false;
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.Call:
    case ExprTag.ImportCall:
    case ExprTag.NonNull:
    case ExprTag.TaggedTemplate:
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          return parent2.tag() === ExprTag.New;
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          return statement.tag() === StmtTag.ExportDefault;
        }
        case NodeKind.Class: {
          const exprTag = tag as ExprTag;
          if (exprTag === ExprTag.NonNull || exprTag === ExprTag.TaggedTemplate) return true;
          return false;
        }
        default:
          return false;
      }
      break;
    case ExprTag.Object:
    case ExprTag.Fn:
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          if (parent2.tag() === ExprTag.Array) return false;
          const tag = parent2.tag();
          return !((tag === ExprTag.Call || tag === ExprTag.New) && parent2.callee()?.eq2(e) !== true);
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          return statement.tag() !== StmtTag.Return;
        }
        case NodeKind.Func:
          return (tag as ExprTag) === ExprTag.Object;
        case NodeKind.Prop:
        case NodeKind.Param:
        case NodeKind.PatProp:
        case NodeKind.PatElem:
        case NodeKind.Member:
          return false;
        default:
          // `in` in the head of a `for` statement, and a sequence, depend on more than the parent.
          return true;
      }
      break;
    case ExprTag.Assign:
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Expr) {
          // The file is a single embedded expression, and the answer depends on what embeds it.
          const left = e.left();
          return left === null || left.tag() === ExprTag.Object || (statement.file.path.length > 0 && statement.file.path[0] === 0);
        }
      }
      return true;
    case ExprTag.Binary:
    case ExprTag.Unary:
    case ExprTag.Cond:
    case ExprTag.As:
    case ExprTag.AsConst:
    case ExprTag.Satisfies:
    case ExprTag.Await:
    case ExprTag.Yield:
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const tag = parent2.tag();
          return !((tag === ExprTag.Call || tag === ExprTag.New) && parent2.callee()?.eq2(e) !== true);
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          return statement.tag() === StmtTag.ExportDefault;
        }
        case NodeKind.Func:
        case NodeKind.Case:
        case NodeKind.Param:
        case NodeKind.PatProp:
        case NodeKind.PatElem:
        case NodeKind.Member:
          return false;
        default:
          return true;
      }
      break;
    default:
      return true;
  }
}

function needsParenthesesInPosition(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.Super:
    case ExprKindTag.Spread:
      return false;
    case ExprKindTag.Ident:
      return identifierNeedsParentheses(e, f);
    case ExprKindTag.This:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Template:
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return isForInStatementInit(e) && !isCastTarget(e, f) && !onlySomeForInInitializersGetParentheses(f);
    case ExprKindTag.Array:
    case ExprKindTag.Object:
      if (e.isAssignmentTarget()) return false;
      break;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (!func.isArrow() && func.kind() !== FnKind.Expr) return false;
      break;
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call:
    case ExprKindTag.NonNull:
      if (e.isChainRoot()) return false;
      break;
  }
  if (isCastTarget(e, f)) return false;
  const parent = exprAstParent(e);
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const edgeEnd = leftEdgeEnd(e, exprAsChainElement(e));
        if (edgeEnd[1].kind === AstNodesKind.ExpressionStatement && getValueOfAstNodes(edgeEnd[1]).kind === ExpressionStatementKind.Stmt) {
          return true;
        } else if (
          edgeEnd[1].kind === AstNodesKind.ExpressionStatement &&
          getValueOfAstNodes(edgeEnd[1]).kind === ExpressionStatementKind.ArrowBody
        ) {
          const body = edgeEnd[0];
          // A sequence and an assignment get parentheses there anyway.
          const kind = body.kind();
          if (!(kind.kind === ExprKindTag.Assign || (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma))) return true;
        }
        break matched;
      }
      case ExprKindTag.Fn: {
        const func = kind.value;
        if (func.isArrow()) {
          break matched;
        }
        break;
      }
      case ExprKindTag.Class:
        break;
      default:
        break matched;
    }
    const astNodes = leftEdgeEnd(e, exprAsChainElement(e))[1];
    if (astNodes.kind === AstNodesKind.ExpressionStatement && astNodes.value.kind === ExpressionStatementKind.Stmt) {
      return true;
    }
  }
  const answer = parentNeedsParentheses(e, parent, f);
  if (answer !== null) return answer;
  switch (kind.kind) {
    case ExprKindTag.Number:
      if (numberBeforeBracketsIsBare(f)) {
        if (parent.kind === AstNodesKind.StaticMemberExpression) return true;
        // A pattern isn't an expression.
        // A method's function isn't a separate expression.
        // The `ChainExpression` gets the parentheses.
        return false;
      }
      return isMemberObject(e, parent);
    case ExprKindTag.String: {
      // So it doesn't become a directive.
      if (!(parent.kind === AstNodesKind.ExpressionStatement && parent.value.kind === ExpressionStatementKind.Stmt)) return false;
      const astNodes = astNodesParent(parent);
      return (
        astNodes.kind === AstNodesKind.Program ||
        astNodes.kind === AstNodesKind.FunctionBody ||
        astNodes.kind === AstNodesKind.BlockStatement
      );
    }
    case ExprKindTag.Unary: {
      const op = kind.op;
      switch (parent.kind) {
        case AstNodesKind.UnaryExpression: {
          const parent2 = parent.value;
          const parentOperator = parent2.unaryOp();
          switch (op) {
            case UnOp.PreInc:
              return parentOperator === UnOp.Plus;
            case UnOp.PreDec:
              return parentOperator === UnOp.Minus;
            case UnOp.Plus:
            case UnOp.Minus:
              return parentOperator === op;
            default:
              return false;
          }
          break;
        }
        case AstNodesKind.TaggedTemplateExpression:
        case AstNodesKind.TSNonNullExpression:
          return true;
        case AstNodesKind.BinaryExpression: {
          const binary = parent.value;
          // `!a instanceof B` was probably meant to be `!(a instanceof B)`.
          // `(!a) instanceof B` shows what it is.
          if (binary.left()?.eq2(e) !== true) return false;
          const binaryOp = binary.binaryOp();
          return (
            (binaryOp !== null && binaryOp === BinOp.Pow) ||
            (binaryOp !== null && (binaryOp === BinOp.In || binaryOp === BinOp.Instanceof) && !unOpIsUpdate(op))
          );
        }
        default:
          return isMemberObject(e, parent) || astNodesIsCallLikeCallee(parent, e);
      }
      break;
    }
    case ExprKindTag.Binary: {
      if (kind.op === BinOp.Comma) {
        switch (parent.kind) {
          case AstNodesKind.ForStatement:
            return false;
          case AstNodesKind.ReturnStatement:
          case AstNodesKind.ThrowStatement:
            // The statement prints parentheses around a comment and what follows it.
            return !hasArgumentLeadingComments(e, f);
          case AstNodesKind.ExpressionStatement: {
            const statement = parent.value;
            // Printed by `print/arrow_function_expression.rs`.
            return !expressionStatementIsArrowFunctionBody(statement);
          }
          default:
            return true;
        }
        break;
      }
      if (isAngularPipe(kind.op, f)) return angularPipeNeedsParentheses(e, parent);
      const op = kind.op;
      return (
        parent.kind === AstNodesKind.UpdateExpression ||
        (op === BinOp.In && isInForStatementInitializer(e, f)) ||
        binaryOrCastNeedsParentheses(e, op, parent, f)
      );
    }
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.Satisfies:
      return binaryOrCastNeedsParentheses(e, null, parent, f);
    case ExprKindTag.Yield:
    case ExprKindTag.Await:
      switch (parent.kind) {
        case AstNodesKind.AwaitExpression:
        case AstNodesKind.TSTypeAssertion:
          if (kind.kind === ExprKindTag.Yield) return true;
          return false;
        case AstNodesKind.TaggedTemplateExpression:
        case AstNodesKind.UnaryExpression:
        case AstNodesKind.LogicalExpression:
        case AstNodesKind.BinaryExpression:
        case AstNodesKind.PrivateInExpression:
        case AstNodesKind.SpreadElement:
        case AstNodesKind.TSAsExpression:
        case AstNodesKind.TSSatisfiesExpression:
        case AstNodesKind.TSNonNullExpression:
          return true;
        case AstNodesKind.ConditionalExpression: {
          const conditional = parent.value;
          return exprTest(conditional)?.eq2(e) === true;
        }
        default:
          return isMemberObject(e, parent) || astNodesIsCallLikeCallee(parent, e);
      }
      break;
    case ExprKindTag.Assign:
      return assignmentNeedsParentheses(e, kind.target, parent, f);
    case ExprKindTag.Cond:
      switch (parent.kind) {
        case AstNodesKind.TaggedTemplateExpression:
        case AstNodesKind.UnaryExpression:
        case AstNodesKind.SpreadElement:
        case AstNodesKind.BinaryExpression:
        case AstNodesKind.PrivateInExpression:
        case AstNodesKind.LogicalExpression:
        case AstNodesKind.AwaitExpression:
        case AstNodesKind.JSXSpreadAttribute:
        case AstNodesKind.TSTypeAssertion:
        case AstNodesKind.TypeCastExpression:
        case AstNodesKind.TSAsExpression:
        case AstNodesKind.TSSatisfiesExpression:
        case AstNodesKind.TSNonNullExpression:
          return true;
        case AstNodesKind.ConditionalExpression: {
          const conditional = parent.value;
          return exprTest(conditional)?.eq2(e) === true && !f.options().experimentalTernaries;
        }
        default:
          return isMemberObject(e, parent) || astNodesIsCallLikeCallee(parent, e);
      }
      break;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) {
        switch (parent.kind) {
          case AstNodesKind.BinaryExpression: {
            const binary = parent.value;
            const operator = binary.binaryOp();
            if (operator !== null && isAngularPipe(operator, f)) return false;
            return true;
          }
          case AstNodesKind.PrivateInExpression:
          case AstNodesKind.TSAsExpression:
          case AstNodesKind.TSSatisfiesExpression:
          case AstNodesKind.TSNonNullExpression:
          case AstNodesKind.TaggedTemplateExpression:
          case AstNodesKind.UnaryExpression:
          case AstNodesKind.LogicalExpression:
          case AstNodesKind.AwaitExpression:
          case AstNodesKind.TSTypeAssertion:
          case AstNodesKind.TSInstantiationExpression:
            return true;
          case AstNodesKind.ConditionalExpression: {
            const conditional = parent.value;
            return exprTest(conditional)?.eq2(e) === true;
          }
          default:
            return isMemberObject(e, parent) || astNodesIsCallLikeCallee(parent, e);
        }
        break;
      }
      // An IIFE. A tagged template is much the same.
      return parent.kind === AstNodesKind.TaggedTemplateExpression || astNodesIsCallLikeCallee(parent, e);
    }
    case ExprKindTag.Class:
      return parent.kind === AstNodesKind.NewExpression && astNodesIsCallLikeCallee(parent, e);
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call:
    case ExprKindTag.NonNull:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.ImportCall:
      return parent.kind === AstNodesKind.NewExpression && astNodesIsCallLikeCallee(parent, e) && hasCallOnLeftEdge(e);
    case ExprKindTag.Instantiation:
      return isMemberObject(e, parent);
    case ExprKindTag.Jsx:
      return jsxNeedsParentheses(e, parent, f);
    default:
      return false;
  }
}

/** Prettier's `parentNeedsParentheses`: the cases that depend more on the parent than on `e`. */
function parentNeedsParentheses(e: Expr, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean | null {
  switch (parent.kind) {
    case AstNodesKind.Class: {
      // `class A extends (e) {}`
      let superClass = e;
      for (;;) {
        const kind = superClass.kind();
        if (kind.kind !== ExprKindTag.NonNull) break;
        superClass = kind.value;
      }
      const kind = superClass.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
        case ExprKindTag.Await:
        case ExprKindTag.Binary:
        case ExprKindTag.Cond:
        case ExprKindTag.New:
        case ExprKindTag.Object:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Unary:
        case ExprKindTag.Yield:
          return true;
        case ExprKindTag.Fn: {
          const func = kind.value;
          if (func.isArrow()) return true;
          break;
        }
        case ExprKindTag.Class: {
          const class_ = kind.value;
          const iterator = class_.modifiers().iter();
          let found: Expr | null = null;
          for (const modifier of class_.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            found = decorator;
            break;
          }
          if (found !== null) return true;
          break;
        }
      }
      return null;
    }
    case AstNodesKind.ExportDefaultDeclaration:
      return shouldWrapFunctionForExportDefault(e, f) || null;
    case AstNodesKind.Decorator:
      // Printed by `print/decorators.rs`.
      return false;
    case AstNodesKind.VariableDeclarator: {
      let isFor = isForInStatementInit(e);
      if (isFor) {
        let onlySomeForInInitializersGetParentheses2 = !onlySomeForInInitializersGetParentheses(f);
        if (!onlySomeForInInitializersGetParentheses2) {
          switch (e.kind().kind) {
            case ExprKindTag.Array:
            case ExprKindTag.Object:
            case ExprKindTag.Binary:
            case ExprKindTag.Fn:
            case ExprKindTag.Class:
              onlySomeForInInitializersGetParentheses2 = true;
              break;
            default:
              onlySomeForInInitializersGetParentheses2 = false;
          }
        }
        isFor = onlySomeForInInitializersGetParentheses2;
      }
      return isFor ? true : null;
    }
    case AstNodesKind.TSInstantiationExpression: {
      const kind = e.kind();
      return kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Yield ? true : null;
    }
    default:
      return null;
  }
}

/**
 * Prettier's `shouldWrapFunctionForExportDefault`: nothing can follow `export default function`
 * and `export default class`, so `export default (function () {}).a` is
 * `export default (function () {}.a)`.
 */
function shouldWrapFunctionForExportDefault(declaration: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  let current = declaration;
  for (;;) {
    const isDeclaration = current.eq2(declaration);
    const kind = current.kind();
    const isFunctionOrClass = kind.kind === ExprKindTag.Fn ? !kind.value.isArrow() : kind.kind === ExprKindTag.Class ? true : false;
    if (isFunctionOrClass) return isDeclaration || !needsParentheses(current, f);
    if (!isDeclaration && expressionNeedsParentheses(current, f)) return false;
    const currentKind = current.kind();
    let expr: Expr;
    switch (currentKind.kind) {
      case ExprKindTag.Binary:
        if (currentKind.op === BinOp.Comma) {
          const list = pinned(current.sequence());
          if (list.length > 0) {
            const first = list.room[0];
            expr = first;
          } else {
            return false;
          }
          break;
        }
        expr = currentKind.left;
        break;
      case ExprKindTag.Assign:
        expr = currentKind.target;
        break;
      case ExprKindTag.Cond:
        expr = currentKind.test;
        break;
      case ExprKindTag.Dot:
        expr = currentKind.obj;
        break;
      case ExprKindTag.Index:
        expr = currentKind.obj;
        break;
      case ExprKindTag.Call:
        expr = currentKind.value.callee();
        break;
      case ExprKindTag.TaggedTemplate:
        expr = currentKind.value.callee();
        break;
      case ExprKindTag.Unary:
        if (currentKind.op === UnOp.PostInc || currentKind.op === UnOp.PostDec) {
          expr = currentKind.operand;
          break;
        }
        return false;
      case ExprKindTag.As:
        if (current.isAngleBracketAssertion()) return false;
        expr = currentKind.expr;
        break;
      case ExprKindTag.AsConst:
        if (current.isAngleBracketAssertion()) return false;
        expr = currentKind.value;
        break;
      case ExprKindTag.Satisfies:
        expr = currentKind.expr;
        break;
      case ExprKindTag.NonNull:
        expr = currentKind.value;
        break;
      default:
        return false;
    }
    current = expr;
  }
}

/**
 * Prettier's `startsWithNoLookaheadToken`, bottom-up. Walks up from `e`, which is `node`, for as long as each
 * expression is what its parent starts with. Returns the last expression reached and its parent.
 */
export function leftEdgeEnd(e: Expr, node: AstNodes): [Expr, AstNodes] {
  let current = e;
  let node2 = node;
  for (;;) {
    const parent = astNodesParent(node2);
    const kind = current.kind();
    const isFunction = kind.kind === ExprKindTag.Fn && !kind.value.isArrow();
    // An IIFE already has parentheses.
    let expr: Expr;
    matched: {
      switch (parent.kind) {
        case AstNodesKind.BinaryExpression: {
          const it = parent.value;
          if (it.left()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.LogicalExpression: {
          const it = parent.value;
          if (it.left()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.AssignmentExpression: {
          const it = parent.value;
          if (it.left()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.StaticMemberExpression: {
          const it = parent.value;
          if (it.object()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.PrivateFieldExpression: {
          const it = parent.value;
          if (it.object()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.ComputedMemberExpression: {
          const it = parent.value;
          if (it.object()?.eq2(current) === true) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.TaggedTemplateExpression: {
          const exprExpr = parent.value;
          if (exprTagExpression(exprExpr)?.eq2(current) === true && !isFunction) {
            expr = exprExpr;
            break matched;
          }
          break;
        }
        case AstNodesKind.CallExpression: {
          const it = parent.value;
          if (it.callee()?.eq2(current) === true && !isFunction) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.ConditionalExpression: {
          const exprExpr = parent.value;
          if (exprTest(exprExpr)?.eq2(current) === true) {
            expr = exprExpr;
            break matched;
          }
          break;
        }
        case AstNodesKind.UpdateExpression: {
          const it = parent.value;
          const unaryOp = it.unaryOp();
          if (unaryOp !== null && (unaryOp === UnOp.PostInc || unaryOp === UnOp.PostDec)) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.SequenceExpression: {
          const it = parent.value;
          const list = pinned(it.sequence());
          const child = list.length > 0 ? list.room[0] : null;
          if (child !== null && child.eq2(current)) {
            expr = it;
            break matched;
          }
          break;
        }
        case AstNodesKind.ChainExpression:
          expr = parent.value;
          break matched;
        case AstNodesKind.TSNonNullExpression:
          expr = parent.value;
          break matched;
        case AstNodesKind.TSAsExpression:
          expr = parent.value;
          break matched;
        case AstNodesKind.TSSatisfiesExpression:
          expr = parent.value;
          break matched;
      }
      return [current, parent];
    }
    current = expr;
    node2 = parent as AstNodes;
  }
}

function isNameThatMayNeedParentheses(name: Bytes): boolean {
  "use inline";
  if (
    isText(name, "async") ||
    isText(name, "let") ||
    isText(name, "await") ||
    isText(name, "interface") ||
    isText(name, "module") ||
    isText(name, "using") ||
    isText(name, "yield") ||
    isText(name, "component") ||
    isText(name, "hook") ||
    isText(name, "type")
  )
    return true;
  return false;
}

/** Prettier's `shouldAddParenthesesToIdentifier`. */
function identifierNeedsParentheses(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  // The name without escapes, which is how it's printed: `(l\u0065t)[0]` is `(let)[0]`.
  const ident = e.asIdent();
  const name = ident !== null ? ident.bytes() : NOTHING;
  // It's a placeholder for an expression in the template literal that contains this code.
  if (e.isParenthesized() && isPlaceholderInJs(name)) return true;
  if (!isNameThatMayNeedParentheses(name) || isCastTarget(e, f)) return false;
  const parent = exprAstParent(e);
  if (isText(name, "async")) {
    // `for ((async) of []);`
    if (parent.kind === AstNodesKind.ForOfStatement) {
      const statement = parent.value;
      let isForAwait2 = !stmtIsForAwait(statement);
      if (isForAwait2) {
        const it = stmtForLeft(statement);
        if (it !== null) {
          const kind = it.kind();
          isForAwait2 = kind.kind === StmtKindTag.Expr && kind.value.eq2(e);
        } else {
          isForAwait2 = false;
        }
      }
      if (isForAwait2) return true;
    }
    return false;
  }
  if (isText(name, "let")) {
    const [top, end] = leftEdgeEnd(e, { kind: AstNodesKind.IdentifierReference, value: e });
    // `for ((let) of []);`, `for ((let).a of []);`, `for ((let).a in []);`
    matched: {
      switch (end.kind) {
        case AstNodesKind.ForOfStatement: {
          const statement = end.value;
          const it = stmtForLeft(statement);
          if (it !== null) {
            const kind = it.kind();
            if (kind.kind === StmtKindTag.Expr && kind.value.eq2(top)) return true;
          }
          break matched;
        }
        case AstNodesKind.ForInStatement: {
          const statement = end.value;
          const it = stmtForLeft(statement);
          if (it !== null) {
            const kind = it.kind();
            if (kind.kind === StmtKindTag.Expr && kind.value.eq2(top)) return true;
          }
          break matched;
        }
        case AstNodesKind.ExpressionStatement:
          if (end.value.kind === ExpressionStatementKind.Stmt) break;
          break matched;
        case AstNodesKind.ForStatement:
          break;
        default:
          break matched;
      }
      // `(let)[a] = 1`
      let isStart: boolean;
      if (end.kind === AstNodesKind.ForStatement) {
        const statement = end.value;
        const it = stmtForInit(statement);
        if (it !== null) {
          const kind = it.kind();
          isStart = kind.kind === StmtKindTag.Expr && kind.value.eq2(top);
        } else {
          isStart = false;
        }
      } else {
        isStart = true;
      }
      let holds = isStart;
      if (holds) {
        // Without a `;`, the next line would be parsed as its declaration. Prettier prints it bare.
        holds =
          parent.kind === AstNodesKind.ComputedMemberExpression && parent.value.object()?.eq2(e) === true && !parent.value.isOptional();
      }
      if (holds) return true;
      if (parent.kind === AstNodesKind.ExpressionStatement && semicolonsIsAsNeeded(f.options().semicolons)) return true;
    }
  }
  // `(type) satisfies never;`
  let ancestor = parent;
  while (ancestor.kind === AstNodesKind.TSSatisfiesExpression || ancestor.kind === AstNodesKind.TSAsExpression) {
    ancestor = astNodesParent(ancestor);
  }
  if (!!equalsAstNodes(ancestor, parent)) return false;
  const astNodes = ancestor as AstNodes;
  return astNodes.kind === AstNodesKind.ExpressionStatement && astNodes.value.kind === ExpressionStatementKind.Stmt;
}

function assignmentNeedsParentheses(e: Expr, left: Expr, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  // `[a = 1] = b`
  if (exprAsChainElement(e).kind === AstNodesKind.AssignmentTargetWithDefault) return false;
  switch (parent.kind) {
    case AstNodesKind.ForStatement: {
      const statement = parent.value;
      const kind = statement.kind();
      let holds: boolean;
      if (kind.kind === StmtKindTag.For) {
        const init = kind.init;
        const update = kind.update;
        holds = update !== null && update.eq2(e);
        if (!holds) {
          if (init !== null) {
            const kind = init.kind();
            holds = kind.kind === StmtKindTag.Expr && kind.value.eq2(e);
          } else {
            holds = false;
          }
        }
      } else {
        holds = false;
      }
      return !holds;
    }
    case AstNodesKind.ExpressionStatement: {
      const statement = parent.value;
      // `({ a } = b);` would be a block otherwise. `() => (a = b)`
      return expressionStatementIsArrowFunctionBody(statement) || (left.kind().kind === ExprKindTag.Object && left.isAssignmentTarget());
    }
    case AstNodesKind.TSPropertySignature:
    case AstNodesKind.AssignmentExpression:
      // `interface A { [a = 1]; }`, `a = b = c`, Prettier's `JsExpressionRoot`
      return false;
    case AstNodesKind.Program:
      // Not the `File` that `prettier-plugin-svelte` has there.
      return f.options().inHtml.root === HtmlRoot.SvelteExpression;
    case AstNodesKind.AssignmentTargetPropertyProperty: {
      const property = parent.value;
      // `({ a: (b = 1) } = c)`, which is an error. Not `({ [(a = 1)]: b } = c)`.
      return property.value()?.eq2(e) !== true;
    }
    case AstNodesKind.SequenceExpression: {
      const sequence = parent.value;
      // `for (a = 1, b = 2; ; a++, b++)`
      const astNodes = astNodesParent(parent);
      let holds: boolean = false;
      if (astNodes.kind === AstNodesKind.ForStatement) {
        const statement = astNodes.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.For) {
          const init = kind.init;
          const update = kind.update;
          let holds2: boolean = update !== null && update.eq2(sequence);
          if (!holds2) {
            if (init !== null) {
              const kind = init.kind();
              holds2 = kind.kind === StmtKindTag.Expr && kind.value.eq2(sequence);
            } else {
              holds2 = false;
            }
          }
          if (holds2) {
            holds = true;
          }
        }
      }
      return !holds;
    }
    case AstNodesKind.ReturnStatement:
    case AstNodesKind.ThrowStatement:
      // The statement prints parentheses around a comment and what follows it.
      return !hasArgumentLeadingComments(e, f);
    default:
      return true;
  }
}

/**
 * `<T>a | 0`: Prettier puts `<T>a` in parentheses next to `|`, `&`, `^` and the shifts. oxfmt only does so where it
 * has to: before and after `<<`, and before `**`.
 */
function typeAssertionIsLikeUnaryExpression(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * For a `BinaryExpression`, a `LogicalExpression`, `a as T`, `a satisfies T` and `<T>a`. `operator` is set for the
 * first two.
 */
function binaryOrCastNeedsParentheses(e: Expr, operator: BinOp | null, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  const isTypeAssertion = operator === null && e.isAngleBracketAssertion();
  const isBinaryCast = operator === null && !isTypeAssertion;
  // Flow's `(e: T)` has its own.
  if (isTypeAssertion && f.file().isFlow) return false;
  let parentBinary: Expr;
  matched: {
    let assignment: Expr;
    switch (parent.kind) {
      case AstNodesKind.TSAsExpression:
      case AstNodesKind.TSSatisfiesExpression:
        // `a as unknown as T`
        return !isBinaryCast;
      case AstNodesKind.ConditionalExpression:
        return isBinaryCast || operator === BinOp.Nullish;
      case AstNodesKind.Class:
      case AstNodesKind.TSTypeAssertion:
      case AstNodesKind.TaggedTemplateExpression:
      case AstNodesKind.JSXSpreadAttribute:
      case AstNodesKind.SpreadElement:
      case AstNodesKind.AwaitExpression:
      case AstNodesKind.TSNonNullExpression:
      case AstNodesKind.UpdateExpression:
        return true;
      case AstNodesKind.UnaryExpression:
        // A unary expression prints parentheses around an argument with comments. For oxfmt `a as T` gets its own
        // inside them.
        return (isBinaryCast && flavorIsOxfmt(f.options().flavor)) || !hasComments(e, f);
      case AstNodesKind.AssignmentExpression:
        assignment = parent.value;
        break;
      case AstNodesKind.AssignmentTargetWithDefault:
        assignment = parent.value;
        break;
      case AstNodesKind.LogicalExpression: {
        const logical = parent.value;
        if (operator !== null && binOpIsLogical(operator)) return logical.binaryOp() !== operator;
        parentBinary = parent.value;
        break matched;
      }
      case AstNodesKind.BinaryExpression:
        parentBinary = parent.value;
        break matched;
      case AstNodesKind.PrivateInExpression:
        parentBinary = parent.value;
        break matched;
      default:
        return isMemberObject(e, parent) || astNodesIsCallLikeCallee(parent, e);
    }
    return operator === null && assignment.left()?.eq2(e) === true;
  }
  const kind = parentBinary.kind();
  if (kind.kind !== ExprKindTag.Binary) return false;
  const { op: parentOperator, right } = kind;
  if (isAngularPipe(parentOperator, f)) return false;
  const parentPrecedence = binOpPrecedence(parentOperator);
  const isParentBitwise = precedenceIsBitwise(parentPrecedence) || precedenceIsShift(parentPrecedence);
  if (operator === null) {
    if (isTypeAssertion && typeAssertionIsLikeUnaryExpression(f))
      return parentOperator === BinOp.Shl || ((parentOperator as BinOp) === BinOp.Pow && !right.eq2(e));
    return isBinaryCast || isParentBitwise;
  }
  const precedence = binOpPrecedence(operator);
  // `a ** (b ** c)`
  // `(a % 4) + 4`
  // `(a * 3) >> 5`
  return (
    precedenceCmp(parentPrecedence, precedence) > 0 ||
    (parentPrecedence === precedence && (right.eq2(e) || !shouldFlatten(parentOperator, operator))) ||
    (precedenceCmp(parentPrecedence, precedence) < 0 && binOpIsRemainder(operator) && precedenceIsAdditive(parentPrecedence)) ||
    isParentBitwise
  );
}

/** For Prettier's `NGPipeExpression`. A pipe that's an argument of another pipe gets its parentheses from that pipe. */
function angularPipeNeedsParentheses(e: Expr, parent: AstNodes): boolean {
  switch (parent.kind) {
    case AstNodesKind.Program:
    case AstNodesKind.ArrayExpression:
    case AstNodesKind.AssignmentExpression:
      return false;
    case AstNodesKind.ObjectProperty:
      // AngularJS needs the ones in the source.
      return e.isParenthesized();
    case AstNodesKind.CallExpression: {
      const call = parent.value;
      return call.callee()?.eq2(e) === true;
    }
    case AstNodesKind.ComputedMemberExpression: {
      const member = parent.value;
      // Babel's `MemberExpression`, not its `OptionalMemberExpression`.
      return member.object()?.eq2(e) === true || isBabelOptionalMemberExpression(member);
    }
    default:
      return true;
  }
}

/**
 * True if `angular-estree-parser` turns `e` into an `OptionalMemberExpression` or an `OptionalCallExpression`. A
 * tagged template ends an optional chain there.
 */
function isBabelOptionalMemberExpression(e: Expr): boolean {
  for (;;) {
    const tag = e.tag();
    let head: Expr | null;
    switch (tag) {
      case ExprTag.Dot:
      case ExprTag.Index:
        if (e.isOptional()) return true;
        head = e.object();
        break;
      case ExprTag.Call:
        if (e.isOptional()) return true;
        head = e.callee();
        break;
      case ExprTag.NonNull:
        head = exprExpression(e);
        break;
      default:
        head = null;
    }
    if (head !== null) {
      if (!head.isParenthesized()) {
        e = head;
        continue;
      }
    }
    return false;
  }
}

/**
 * Prettier's `isPathInForStatementInitializer`: `in` would end the initializer of a `for`
 * statement, `for (var a = (b in c); ; )`.
 */
function isInForStatementInitializer(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const endsEarly = searchForInitializerEndsAtStatements(f);
  const iterator = pinned(astAncestors(e));
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    let isEnd: boolean;
    switch (ancestor.kind) {
      case AstNodesKind.ForStatement: {
        const statement = ancestor.value;
        if (stmtForInit(statement)?.span().contains(e.span()) === true) return true;
        isEnd = true;
        break;
      }
      case AstNodesKind.ExpressionStatement:
        isEnd = astNodesParent(ancestor).kind !== AstNodesKind.FunctionBody;
        break;
      case AstNodesKind.ForInStatement:
        isEnd = true;
        break;
      default:
        isEnd = false;
    }
    if (isEnd && endsEarly) return false;
  }
  return false;
}

/**
 * oxc's `is_in_for_initializer` stops at the first `for` statement of any kind, or the first expression statement that
 * isn't directly in a function body. Prettier checks every ancestor of the expression.
 *
 * ```js
 * for (!(function () { if (a) b in c; })(); ; );      for (!(function () { if (a) (b in c); })(); ; );
 * ```
 */
function searchForInitializerEndsAtStatements(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * `for (var a = 1 in b);`: oxfmt prints the parentheses around an array, an object, a function, a class, and anything
 * with an operator. Prettier prints them around everything.
 */
function onlySomeForInInitializersGetParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `4["a"]` for oxfmt, `(4)["a"]` for Prettier. */
function numberBeforeBracketsIsBare(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `for (var a = (e) in b);`, which is only allowed in sloppy mode. */
function isForInStatementInit(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind !== NodeKind.VarDecl) return false;
  const declarator = parent.value;
  const declaratorParent = declarator.parent();
  if (declaratorParent.kind !== NodeKind.Stmt) return false;
  const declaration = declaratorParent.value;
  if (declarator.init()?.eq2(e) !== true) return false;
  const declarationParent = declaration.parent();
  if (declarationParent.kind === NodeKind.Stmt) {
    const statement = declarationParent.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.ForIn && kind.left.eq(declaration)) {
      return true;
    }
  }
  return false;
}

/** `e.a`, `e[a]` */
function isMemberObject(e: Expr, parent: AstNodes): boolean {
  if (parent.kind === AstNodesKind.StaticMemberExpression || parent.kind === AstNodesKind.PrivateFieldExpression) return true;
  if (parent.kind === AstNodesKind.ComputedMemberExpression) {
    const member = parent.value;
    return member.object()?.eq2(e) === true;
  }
  return false;
}

/** True if there's a call down the left edge of `e`: `new (a().b)()`. */
function hasCallOnLeftEdge(e: Expr): boolean {
  let current = e;
  for (;;) {
    // The content of a `ChainExpression` is parenthesized.
    if (!current.eq2(e) && current.isChainRoot()) return false;
    const kind = current.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
      case ExprKindTag.ImportCall:
        return true;
      case ExprKindTag.Index:
        current = kind.obj;
        break;
      case ExprKindTag.Dot:
        current = kind.obj;
        break;
      case ExprKindTag.TaggedTemplate:
        current = kind.value.callee();
        break;
      case ExprKindTag.NonNull:
        current = kind.value;
        break;
      default:
        return false;
    }
  }
}

/**
 * Prettier lists the parents where JSX needs no parentheses, and oxfmt lists the parents where it needs them. These
 * are on neither list: `class A { b = (<c />); }`, `` `${(<a />)}` ``, `if ((<a />)) {}`.
 */
function listsParentsWhereJsxNeedsParentheses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

function jsxNeedsParentheses(e: Expr, parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  switch (parent.kind) {
    case AstNodesKind.BinaryExpression: {
      const binary = parent.value;
      return binary.binaryOp() === BinOp.Lt && binary.left()?.eq2(e) === true;
    }
    case AstNodesKind.CallExpression:
    case AstNodesKind.NewExpression:
      return astNodesIsCallLikeCallee(parent, e);
  }
  if (listsParentsWhereJsxNeedsParentheses(f)) {
    switch (parent.kind) {
      case AstNodesKind.Class:
      case AstNodesKind.TSAsExpression:
      case AstNodesKind.TSSatisfiesExpression:
      case AstNodesKind.AwaitExpression:
      case AstNodesKind.StaticMemberExpression:
      case AstNodesKind.ComputedMemberExpression:
      case AstNodesKind.SequenceExpression:
      case AstNodesKind.UnaryExpression:
      case AstNodesKind.TSNonNullExpression:
      case AstNodesKind.SpreadElement:
      case AstNodesKind.TaggedTemplateExpression:
      case AstNodesKind.JSXSpreadAttribute:
      case AstNodesKind.JSXSpreadChild:
        return true;
      default:
        return false;
    }
  } else {
    switch (parent.kind) {
      case AstNodesKind.ArrayExpression:
      case AstNodesKind.PrivateInExpression:
      case AstNodesKind.AssignmentExpression:
      case AstNodesKind.AssignmentPattern:
      case AstNodesKind.AssignmentTargetWithDefault:
      case AstNodesKind.FormalParameter:
      case AstNodesKind.ConditionalExpression:
      case AstNodesKind.ExpressionStatement:
      case AstNodesKind.Program:
      case AstNodesKind.JSXAttribute:
      case AstNodesKind.JSXElement:
      case AstNodesKind.JSXFragment:
      case AstNodesKind.JSXExpressionContainer:
      case AstNodesKind.LogicalExpression:
      case AstNodesKind.ObjectProperty:
      case AstNodesKind.AssignmentTargetPropertyProperty:
      case AstNodesKind.ReturnStatement:
      case AstNodesKind.ThrowStatement:
      case AstNodesKind.VariableDeclarator:
      case AstNodesKind.YieldExpression:
      case AstNodesKind.TypeCastExpression:
      case AstNodesKind.ExportDefaultDeclaration:
        return false;
    }
    return true;
  }
}
