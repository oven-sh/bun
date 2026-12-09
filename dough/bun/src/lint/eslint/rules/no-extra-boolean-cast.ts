"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Func } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { BOOLEAN_BIT } from "./tables.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, Reference, newDeclaration, referenceList, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { commentsIn, firstToken, tokenBefore } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import {
  type TokenOrText,
  canTokensBeAdjacent3,
  getPrecedence,
  isMixedLogicalAndCoalesceExpressions,
  tokenOrTextFromString,
  tokenOrTextFromTokensToken,
} from "../../utils/ast-utils.ts";
import { estreeParent, isSequenceRoot } from "../../utils/estree-compat.ts";
import { isGlobalByName } from "../../utils/oxlint.ts";
import { isGlobal, visibleValue } from "../../utils/visible.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary boolean casts. */
export class NoExtraBooleanCast implements Value {
  constructor(
    readonly enforceForLogicalOperands: boolean,
    readonly enforceForInnerExpressions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-extra-boolean-cast", Kind.Suggestion).withFixable(Fixable.Code).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.Not]).functionCalls(["Boolean"]);
  }

  /** ESLint's `isInFlaggedContext`. */
  isInFlaggedContext(e: Expr, cx: Pinned<Cx<NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>>): boolean {
    // oxlint treats the two options as one.
    const isOxlint = cx.base.file.language.isOxlint;
    const inner = this.enforceForInnerExpressions || (this.enforceForLogicalOperands && isOxlint);
    const logical = inner || this.enforceForLogicalOperands;
    const isFlagged = cx.state.find({ kind: NodeKind.Expr, value: e }, (child: Node, parent: Node): boolean | null => {
      const expr = nodeAsExpr(child);
      if (expr === null) return null;
      const parentExpr = nodeAsExpr(parent);
      const exprKind = parentExpr !== null ? parentExpr.kind() : null;
      let isPassedOn: boolean;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Binary && (exprKind.op === BinOp.Or || exprKind.op === BinOp.And)) {
        isPassedOn = logical;
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.Nullish) {
        const right = exprKind.right;
        isPassedOn = inner && right.eq2(expr);
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.Comma) {
        const right = exprKind.right;
        // In a sequence, only the last expression counts.
        if (!(inner && right.eq2(expr))) return false;
        const parentExpr = nodeAsExpr(parent);
        if (!(parentExpr !== null && isSequenceRoot(parentExpr))) return false;
        isPassedOn = true;
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.Cond) {
        const { yes, no } = exprKind;
        isPassedOn = inner && (yes.eq2(expr) || no.eq2(expr));
      } else {
        isPassedOn = false;
      }
      return !isPassedOn ? isInBooleanContext(expr, estreeParent(child)) : null;
    });
    return isFlagged === true;
  }

  /** `e` is `!!argument`. */
  checkNegation(e: Expr, cx: Pinned<Cx<NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>>): void {
    const operand = e.unaryOp() === UnOp.Not ? e.operand() : null;
    const argument = operand !== null && operand.unaryOp() === UnOp.Not ? operand.operand() : null;
    if (argument === null) return;
    if (!this.isInFlaggedContext(e, cx)) return;
    const gone = pinned(
      cx.report(e, UNEXPECTED_NEGATION).fixWhereSafe(
        () => !isRejectedByTypescript(e, argument),
        (fixer): Pinned<Fix> | null => {
          if (hasCommentsInside(e)) return null;
          if (needsParens(e, argument))
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("("), argument.text(), letters(")")));
          const first = firstToken(fixer, argument);
          if (first === null) return null;
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(prefix(e, tokenOrTextFromTokensToken(first)), argument.text()));
        },
      ),
    );
    gone.drop();
  }

  /** `e` is `Boolean(..)`. */
  checkCall(e: Expr, cx: Pinned<Cx<NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (!call.callee().isIdent("Boolean") || !this.isInFlaggedContext(e, cx) || !callsBoolean(call)) return;
    const isSafe = (): boolean => {
      const argument = call.args().first(Expr);
      return !(argument !== null && isRejectedByTypescript(e, argument));
    };
    const gone = pinned(
      cx.report(e, UNEXPECTED_CALL).fixWhereSafe(isSafe, (fixer: File): Pinned<Fix> | null => {
        const args = pinned(call.args().iter());
        const argument = args.next(Expr);
        const expr = args.next(Expr);
        if (!(argument !== null && expr === null)) {
          if (!call.args().isEmpty(Expr)) return null;
          // `!Boolean()` is `true`. The parent of `Boolean?.()` is a `ChainExpression`.
          if (!call.isOptional()) {
            const parent = e.parent();
            if (parent.kind === NodeKind.Expr) {
              const parent2 = parent.value;
              if (parent2.unaryOp() === UnOp.Not) {
                if (hasCommentsInside(parent2)) return null;
                return fixerReplace<Expr, Pinned<Buf>>(
                  fixer,
                  parent2,
                  concat(prefix(parent2, tokenOrTextFromString("true")), letters("true")),
                );
              }
            }
          }
          if (hasCommentsInside(e)) return null;
          return pinned(fixerReplace(fixer, e, "false"));
        }
        if (argument.tag() === ExprTag.Spread || hasCommentsInside(e)) return null;
        const parens = needsParens(e, argument);
        return parens
          ? fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("("), argument.text(), letters(")")))
          : fixerReplace<Expr, Bytes>(fixer, e, argument.text());
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): NoExtraBooleanCast {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoExtraBooleanCast(
      objectBoolOr(options2, "enforceForLogicalOperands", false),
      objectBoolOr(options2, "enforceForInnerExpressions", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withUnaries([UnOp.Not]);
    if (mentionsBit(file, BOOLEAN_BIT)) on = on.functionCalls(["Boolean"]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>>): void {
    this.checkCall(e, cx);
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>>): void {
    this.checkNegation(e, cx);
  }
}

const UNEXPECTED_CALL: Message = Message.new("unexpectedCall", "Redundant Boolean call.");
const UNEXPECTED_NEGATION: Message = Message.new("unexpectedNegation", "Redundant double negation.");

/** True if the callee is the global `Boolean`. */
function callsBoolean(call: Call): boolean {
  return call.callee().isIdent("Boolean") && isGlobalByName(call.callee());
}

function isSequence(e: Expr): boolean {
  return e.binaryOp() === BinOp.Comma;
}

/** ESLint's `isInBooleanContext`. `parent` is `e`'s parent. */
function isInBooleanContext(e: Expr, parent: Node): boolean {
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    let call: Call;
    switch (kind.kind) {
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.Cond:
        return kind.test.eq2(e);
      case ExprKindTag.Unary:
        return kind.op === UnOp.Not;
      default:
        return false;
    }
    const args = call.args().first(Expr);
    return args !== null && args.eq2(e) && callsBoolean(call);
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile) return kind.test.eq2(e);
    if (kind.kind === StmtKindTag.For) {
      const test = kind.test;
      return test !== null && test.eq2(e);
    }
    return false;
  }
  return false;
}

/** ESLint's `needsParens`: true if `node` needs parentheses where it replaces `previous`. */
function needsParens(previous: Expr, node: Expr): boolean {
  if (previous.isParenthesized()) return false;
  const estreeParent2 = estreeParent({ kind: NodeKind.Expr, value: previous });
  if (estreeParent2.kind !== NodeKind.Expr) return false;
  const parent = estreeParent2.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Call:
    case ExprKindTag.New:
      return isSequence(node);
    case ExprKindTag.Cond:
      if (kind.test.eq2(previous)) return getPrecedence(node) <= getPrecedence(parent);
      // 1 is the precedence of an `AssignmentExpression`.
      return getPrecedence(node) < 1;
    case ExprKindTag.Unary:
      return getPrecedence(node) < getPrecedence(parent);
    case ExprKindTag.Binary: {
      if (kind.op === BinOp.Comma) return false;
      const left = kind.left;
      return (
        isMixedLogicalAndCoalesceExpressions(node, parent) ||
        (previous.eq2(left) ? getPrecedence(node) < getPrecedence(parent) : getPrecedence(node) <= getPrecedence(parent))
      );
    }
    default:
      return false;
  }
}

/** oxlint doesn't check for comments. */
function hasCommentsInside(e: Expr): boolean {
  return !e.file.language.isOxlint && commentsIn(e.file, e).next() !== null;
}

/** Returns a space if `replacement` can't directly follow the token that `replaced` directly follows. */
function prefix(replaced: Expr, replacement: TokenOrText): Bytes {
  "use inline";
  const before = tokenBefore(replaced.file, replaced);
  if (before !== null && before.raw.end === replaced.span().start && !canTokensBeAdjacent3(before, replacement)) return letters(" ");
  return NOTHING;
}

/**
 * Returns the function that `callee` always refers to: a function declaration, or a variable that is initialized with
 * a function and never reassigned.
 */
function visibleFunction(callee: Expr): Func | null {
  const calleeSymbol = callee.symbol();
  if (calleeSymbol === null) return null;
  const file = calleeSymbol.file;
  const variable = calleeSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbol2 = callee.symbol();
  if (symbol2 === null) return null;
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(file2, decl);
    break;
  }
  if (found === null) return null;
  if (found.kind === DeclarationTag.Fn) return found.value;
  return visibleValue(callee).asFn();
}

/** True for `new Promise(..)` or a call to an `async` function. */
function isVisiblyPromise(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    return isGlobal(call.callee(), "Promise");
  }
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const it = visibleFunction(call.callee());
    return it !== null && it.isAsync() && !it.isGenerator();
  }
  return false;
}

/**
 * True if TypeScript would reject `argument` in place of `cast`, which is `!!argument` or `Boolean(argument)`.
 * TypeScript reports `if (a)`, `a ? b : c` and `a && b` when `a` is always a function (TS2774), a promise (TS2801) or
 * an enum member (TS2845), and a cast is how people silence that. Deciding what `a` is needs type information, so this
 * only returns `true` when the file's syntax shows that it's one of these.
 */
function isRejectedByTypescript(cast: Expr, argument: Expr): boolean {
  const parent = estreeParent({ kind: NodeKind.Expr, value: cast });
  let isChecked: boolean;
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    isChecked = parent2.tag() === StmtTag.If;
  } else if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const tag = parent2.tag();
    if (tag === ExprTag.Cond || tag === ExprTag.Binary) isChecked = true;
    else isChecked = false;
  } else {
    isChecked = false;
  }
  if (!isChecked || cast.file.isJs) return false;
  const kind = argument.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const it = argument.symbol();
    let declaration: Declaration | null;
    if (it !== null) {
      const file = it.file;
      const variable = it.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = it.file;
      const variable2 = it.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(file2, decl);
        break;
      }
      declaration = found;
    } else {
      declaration = null;
    }
    if (declaration !== null && (declaration.kind === DeclarationTag.ImportDefault || declaration.kind === DeclarationTag.ImportSpec)) {
      const it = argument.symbol();
      if (it === null) return false;
      const all = referenceList(it.file).ofVariable(it.index);
      const list = referenceList(it.file).all.all();
      let found: boolean = false;
      for (const item of all) {
        const reference = new Reference(it.file, list[item]);
        const expr = reference.expr();
        if (expr !== null) {
          const parent = expr.parent();
          if (parent.kind === NodeKind.Expr && parent.value.asCall()?.callee().eq2(expr) === true) {
            found = true;
            break;
          }
        }
      }
      return found;
    }
    return visibleFunction(argument) !== null || isVisiblyPromise(visibleValue(argument));
  }
  if (kind.kind === ExprKindTag.Dot) {
    const it = kind.obj.symbol();
    let declaration: Declaration | null;
    if (it !== null) {
      const file = it.file;
      const variable = it.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = it.file;
      const variable2 = it.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(file2, decl);
        break;
      }
      declaration = found;
    } else {
      declaration = null;
    }
    if (declaration !== null && declaration.kind === DeclarationTag.Enum) return true;
    return false;
  }
  return isVisiblyPromise(argument);
}
