"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { isAsciiBlank, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import { nodeAncestors, nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject, optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { getInnerExpression, plain } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, commentsExistBetween, skipTrivia, tokenAfter } from "../../tokens/index.ts";
import { isTokenOnSameLine_SpanSpanSpanSpan } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { BinOp, ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require braces around arrow function bodies. */
export class ArrowBodyStyle implements Value {
  constructor(
    readonly mode: Mode,
    readonly requireReturnForObjectLiteral: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("arrow-body-style", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Fn]);
  }

  checkBlock(e: Expr, func: Func, statements: List<Stmt>, cx: Pinned<Cx<ArrowBodyStyle, Pinned<State>>>): void {
    const count = statements.getLen(Stmt);
    if (this.mode === Mode.Always || (count !== 1 && (this.mode as Mode) !== Mode.Never)) return;
    // The block's only statement, if that's a `return`, and its argument.
    const stmt = statements.first(Stmt);
    let stmt2: [Stmt, Expr | null] | null;
    if (stmt !== null && count === 1) {
      const f = (it: Stmt): [Stmt, Expr | null] | null => {
        const return2 = it.asReturn();
        if (return2 === undefined) return null;
        return [it, return2];
      };
      stmt2 = f(stmt);
    } else {
      stmt2 = null;
    }
    const returned = stmt2;
    if ((this.mode as Mode) === Mode.AsNeeded) {
      if (returned === null) return;
      const argument = returned[1];
      // oxlint doesn't look inside parentheses.
      if (
        this.requireReturnForObjectLiteral &&
        argument !== null &&
        argument.tag() === ExprTag.Object &&
        !(cx.base.file.language.isOxlint && argument.isParenthesized())
      )
        return;
    }
    const body = func.bodySpan();
    if (body === null) return;
    const text = cx.base.file.hir.text;
    let message: Message;
    if (returned === null && count === 0) {
      message = UNEXPECTED_EMPTY_BLOCK;
    } else if (returned === null) {
      message = UNEXPECTED_OTHER_BLOCK;
    } else {
      done3: {
        if (returned !== null && returned[1] !== null) {
          const statement = returned[0];
          const at = skipTrivia(text, (statement.span().start + RETURN_LEN) >>> 0);
          if (at < text.length && text[at] === ch("{")) {
            message = UNEXPECTED_OBJECT_BLOCK;
            break done3;
          }
        }
        message = UNEXPECTED_SINGLE_BLOCK;
      }
    }
    const gone = pinned(
      cx.report(body, message).fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
        if (returned !== null && returned[1] !== null) {
          const statement = returned[0];
          const argument = returned[1];
          if (cx.base.file.language.isOxlint) return removeBlockAsOxlint(fixer, e, body, statement, argument);
        }
        if (returned !== null && returned[1] !== null) {
          const statement = returned[0];
          const argument = returned[1];
          return removeBlock(fixer, cx.state, e, body, statement, argument);
        }
        return null;
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): ArrowBodyStyle {
    "use inline";
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new ArrowBodyStyle(
      optionsStr !== null && optionsStr === "always"
        ? Mode.Always
        : optionsStr !== null && optionsStr === "never"
          ? Mode.Never
          : Mode.AsNeeded,
      objectBoolOr(optionsObject(options, 1), "requireReturnForObjectLiteral", false),
    );
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<ArrowBodyStyle, Pinned<State>>>): void {
    const func = e.asFn();
    if (!(func !== null && func.isArrow())) return;
    const body = func.body();
    let mayBeWrong: boolean;
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        mayBeWrong = this.mode !== Mode.Always && (statements.getLen(Stmt) === 1 || (this.mode as Mode) === Mode.Never);
        break;
      }
      case FnBodyKind.Expr:
        mayBeWrong = this.mode === Mode.Always || (this.mode === Mode.AsNeeded && this.requireReturnForObjectLiteral);
        break;
      case FnBodyKind.None:
        mayBeWrong = false;
        break;
    }
    if (mayBeWrong) this.check(e, func, cx);
  }

  check(e: Expr, func: Func, cx: Pinned<Cx<ArrowBodyStyle, Pinned<State>>>): void {
    "use noinline";
    const body = func.body();
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        this.checkBlock(e, func, statements, cx);
        return;
      }
      case FnBodyKind.Expr: {
        const body2 = body.value;
        if (
          this.mode === Mode.Always ||
          ((this.mode as Mode) === Mode.AsNeeded && this.requireReturnForObjectLiteral && body2.tag() === ExprTag.Object)
        ) {
          // For oxlint the parentheses are part of the body.
          if (cx.base.file.language.isOxlint) {
            cx.report(body2.outerSpan(), EXPECTED_BLOCK)
              .fix((fixer: File): Pinned<Fix> => addBlockAsOxlint(fixer, body2))
              .drop();
          } else {
            cx.report(body2, EXPECTED_BLOCK)
              .fix(fixer => addBlock(fixer, cx.state, e, func))
              .drop();
          }
          return;
        }
        return;
      }
      case FnBodyKind.None:
        return;
    }
  }
}

const enum Mode {
  Always,
  AsNeeded,
  Never,
}

const UNEXPECTED_OTHER_BLOCK: Message = Message.new("unexpectedOtherBlock", "Unexpected block statement surrounding arrow body.");

const UNEXPECTED_EMPTY_BLOCK: Message = Message.new(
  "unexpectedEmptyBlock",
  "Unexpected block statement surrounding arrow body; put a value of `undefined` immediately after the `=>`.",
);

const UNEXPECTED_OBJECT_BLOCK: Message = Message.new(
  "unexpectedObjectBlock",
  "Unexpected block statement surrounding arrow body; parenthesize the returned value and move it immediately after the `=>`.",
);

const UNEXPECTED_SINGLE_BLOCK: Message = Message.new(
  "unexpectedSingleBlock",
  "Unexpected block statement surrounding arrow body; move the returned value immediately after the `=>`.",
);

const EXPECTED_BLOCK: Message = Message.new("expectedBlock", "Expected block statement surrounding arrow body.");
const RETURN_LEN: u32 = "return".length >>> 0;

/** ESLint's `hasASIProblem`: removing a `;` or a `}` before `token` changes the meaning. */
function hasAsiProblem(token: TokensToken | null): boolean {
  if (token === null) return false;
  const holds =
    token.raw.kind === TokenKind.Punctuator &&
    holdsFor(
      token.text(),
      all => all.length > 0 && (all[0] === 40 || all[0] === 91 || all[0] === 47 || all[0] === 96 || all[0] === 43 || all[0] === 45),
    );
  return holds;
}

/** Positions that only a few fixes need, computed lazily. */
export class State implements Value {
  constructor(
    /** The start of each `for` initializer, in source order, with the greatest end among it and the ones before it. */
    public forLoopInitializers: Pinned<Vec<[u32, u32]>> | null,
    /** The end of the left side of each `in` operator, in ascending order. */
    public inOperators: Pinned<Vec<u32>> | null,
    /** The object literals, in source order. */
    public objects: Pinned<Vec<Expr>> | null,
  ) {}

  moved(): State {
    return new State(this.forLoopInitializers, this.inOperators, this.objects);
  }

  static default(): State {
    return new State(null, null, null);
  }

  /** Returns the object literal that starts at `offset`. */
  objectAt(this: Pinned<State>, file: File, offset: u32): Expr | null {
    if (this.objects === null) {
      const objects = mappedList<u32, Expr>(file.exprsOf(ExprTag.Object), item => groupedExpr(file, item));
      sortSliceUnstableByKey(objects.all(), it => it.spannedSpan().start, u32Cmp);
      this.objects = objects;
    }
    const objects = this.objects;
    const result = searchBy(objects.all(), x => {
      return orderOf(x.spannedSpan().start, offset);
    });
    if (!!(result instanceof ThrownUsize)) return null;
    return result < objects.length ? objects.room[result] : null;
  }

  /** ESLint's `isInsideForLoopInitializer`. */
  isInsideForLoopInitializer(this: Pinned<State>, e: Expr): boolean {
    if (this.forLoopInitializers === null) {
      const all = e.file.stmtsOf(StmtTag.For);
      const initializers = pinned(new Vec<[u32, u32]>());
      for (const item of all) {
        const statement = Stmt.fromRaw(e.file, item);
        const kind = statement.kind();
        if (!(kind.kind === StmtKindTag.For && kind.init !== null)) continue;
        const init = kind.init;
        const initKind = init.kind();
        const span = initKind.kind === StmtKindTag.Expr ? initKind.value.span() : init.span();
        if (span === null) continue;
        initializers.push([span.start, span.end]);
      }
      sortPart(initializers.room, 0, initializers.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      let greatestEnd: u32 = 0;
      const initializersAll = initializers.all();
      for (let i = 0; i < initializersAll.length; i++) {
        const item = initializersAll[i];
        greatestEnd = Math.max(greatestEnd, initializersAll[i][1]);
        initializersAll[i] = [initializersAll[i][0], greatestEnd];
      }
      this.forLoopInitializers = initializers;
    }
    const initializers = this.forLoopInitializers;
    const start = e.span().start;
    const before = partitionPoint(initializers.room, 0, initializers.length, it => it[0] <= start);
    let x: [u32, u32] | null;
    if (before >= 1) {
      const at = before - 1;
      x = at < initializers.length ? initializers.room[at] : null;
    } else {
      x = null;
    }
    return x !== null && x[1] > start;
  }

  /** True if there's an `in` operator anywhere in `e`. */
  hasInOperator(this: Pinned<State>, e: Expr): boolean {
    if (this.inOperators === null) {
      const all = e.file.exprsOf(ExprTag.Binary);
      const operators = pinned(new Vec<u32>());
      for (const item of all) {
        const it = groupedExpr(e.file, item);
        const kind = it.kind();
        const x = kind.kind === ExprKindTag.Binary && kind.op === BinOp.In ? kind.left.span().end : null;
        if (x === null) continue;
        operators.push(x);
      }
      sortPart(operators.room, 0, operators.length, (x, y) => orderOf(x, y));
      this.inOperators = operators;
    }
    const operators = this.inOperators;
    const span = e.span();
    const at = partitionPoint(operators.room, 0, operators.length, given => given < span.start);
    return at < operators.length && operators.room[at] < span.end;
  }
}

/** Turns the block body `{ return argument; }`, at `body`, into an expression body. */
function removeBlock(
  fixer: File,
  state: Pinned<State>,
  arrow: Expr,
  body: Span,
  statement: Stmt,
  argument: Expr,
): Pinned<Vec<Pinned<Fix>>> | null {
  if (hasAsiProblem(tokenAfter(fixer, body))) return null;
  const openingBrace = Span.new(body.start, (body.start + 1) >>> 0);
  const closingBrace = Span.new((body.end - 1) >>> 0, body.end);
  const whole = statement.span();
  const keyword = Span.new(whole.start, (whole.start + RETURN_LEN) >>> 0);
  const firstValue = Span.empty(skipTrivia(fixer.hir.text, keyword.end));
  const lastValue = Span.empty(whole.end);
  const commentsExist = commentsExistBetween(fixer, openingBrace, firstValue) || commentsExistBetween(fixer, lastValue, closingBrace);
  // Without comments, the whitespace around the value is removed too.
  const fixes = commentsExist
    ? pinned(
        vecOf([pinned(fixerRemove(fixer, openingBrace)), pinned(fixerRemove(fixer, closingBrace)), pinned(fixerRemove(fixer, keyword))]),
      )
    : pinned(
        vecOf([
          pinned(fixerRemove(fixer, Span.new(openingBrace.start, firstValue.start))),
          pinned(fixerRemove(fixer, Span.new(lastValue.end, closingBrace.end))),
        ]),
      );
  const at = firstValue.start;
  const startsWithBrace = at < fixer.hir.text.length && fixer.hir.text[at] === ch("{");
  const kind = argument.kind();
  const isSequence = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma;
  if (
    (startsWithBrace || isSequence || (state.isInsideForLoopInitializer(arrow) && state.hasInOperator(arrow))) &&
    !argument.isParenthesized()
  ) {
    fixes.push(pinned(fixerInsertBefore(fixer, firstValue, "(")));
    fixes.push(pinned(fixerInsertAfter(fixer, lastValue, ")")));
  }
  const semicolon = statement.semicolon();
  if (semicolon !== null) fixes.push(pinned(fixerRemove(fixer, semicolon)));
  return fixes;
}

/** Turns the expression body of `arrow`, whose function is `func`, into the block `{return body}`. */
function addBlock(fixer: File, state: Pinned<State>, arrow: Expr, func: Func): Pinned<Vec<Pinned<Fix>>> | null {
  const text = fixer.hir.text;
  const arrowSpan = func.arrowSpan();
  if (arrowSpan === null) return null;
  const first = skipTrivia(text, arrowSpan.end);
  const second = skipTrivia(text, (first + 1) >>> 0);
  const end = Span.empty(arrow.span().end);
  const isParenAndBrace = first < text.length && text[first] === ch("(") && second < text.length && text[second] === ch("{");
  const expr = isParenAndBrace ? state.objectAt(fixer, second) : undefined;
  const expr2 = expr !== undefined ? expr : null;
  const parenthesisedObjectLiteral = expr2 !== null && !isAssignmentTarget(expr2) ? expr2 : null;
  if (parenthesisedObjectLiteral === null) {
    return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, Span.empty(first), "{return ")), pinned(fixerInsertAfter(fixer, end, "}"))]);
  }
  // The syntax requires these parentheses. They don't have to end the body: `() => ({}).foo()`
  const all: Lasting<Node[]> = [{ kind: NodeKind.Expr, value: parenthesisedObjectLiteral }];
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: parenthesisedObjectLiteral }));
  let parens: Span | null = null;
  outer: {
    for (const item of all) {
      const f = (it: Node): Span | null => {
        const expr = nodeAsExpr(it);
        if (expr === null) return null;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(expr.parens());
        const left = ref.value;
        if (left.length > 0) ref.value = subarray(left, 1);
        return left.length > 0 ? left[0] : null;
      };
      const span = f(item);
      if (span !== null) {
        parens = span;
        break outer;
      }
    }
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = (it: Node): Span | null => {
        const expr = nodeAsExpr(it);
        if (expr === null) return null;
        const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(expr.parens());
        const left = ref.value;
        if (left.length > 0) ref.value = subarray(left, 1);
        return left.length > 0 ? left[0] : null;
      };
      const span = f(next);
      if (span !== null) {
        parens = span;
        break outer;
      }
    }
  }
  if (parens === null) return null;
  const openingParen = Span.new(first, (first + 1) >>> 0);
  const openingBrace = Span.new(second, (second + 1) >>> 0);
  // A line break after `return` would end the statement.
  const fixes = isTokenOnSameLine_SpanSpanSpanSpan(fixer, openingParen, openingBrace)
    ? pinned(vecOf([pinned(fixerReplace(fixer, openingParen, "{return "))]))
    : pinned(vecOf([pinned(fixerReplace(fixer, openingParen, "{")), pinned(fixerInsertBefore(fixer, openingBrace, "return "))]));
  fixes.push(pinned(fixerRemove(fixer, Span.new((parens.end - 1) >>> 0, parens.end))));
  fixes.push(pinned(fixerInsertAfter(fixer, end, "}")));
  return fixes;
}

/** oxlint's `startsWithObjectLiteral` */
function startsWithObjectLiteral(e: Expr): boolean {
  let at: Expr | null = !e.isChainRoot() ? e : null;
  for (;;) {
    if (at === null) break;
    const kind = at.kind();
    let leftmost: Expr;
    switch (kind.kind) {
      case ExprKindTag.Object:
        return true;
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!startsWithText(kind.name.bytes(), "#")) {
          leftmost = obj;
          break;
        }
        return false;
      }
      case ExprKindTag.Index:
        leftmost = kind.obj;
        break;
      case ExprKindTag.Call:
        leftmost = kind.value.callee();
        break;
      case ExprKindTag.TaggedTemplate:
        leftmost = kind.value.callee();
        break;
      case ExprKindTag.Binary: {
        const { op, left } = kind;
        if (op !== BinOp.Comma) {
          leftmost = left;
          break;
        }
        return false;
      }
      case ExprKindTag.Cond:
        leftmost = kind.test;
        break;
      default:
        return false;
    }
    at = plain(leftmost);
  }
  return false;
}

/** oxlint's `containsInOperator` */
function containsInOperator(e: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(e);
  while (pending.length > 0) {
    const e = pending.pop();
    const inner = getInnerExpression(e);
    if (inner.isChainRoot()) continue;
    // `#a in b` is a different kind of node.
    const kind = inner.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary: {
        if (kind.op === BinOp.In) {
          if (kind.left.tag() === ExprTag.PrivateIdentifier) break;
        }
        if (kind.op === BinOp.In) return true;
        const { left, right } = kind;
        pending.pushAll(left, right);
        break;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        pending.pushAll(test, yes, no);
        break;
      }
      case ExprKindTag.Assign: {
        const value = kind.value;
        pending.push(value);
        break;
      }
    }
  }
  return false;
}

/** oxlint's `isInsideForLoopInit`. It doesn't count an `arrow` that is itself the whole initializer. */
function isInsideForLoopInit(arrow: Expr): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: arrow }));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Stmt) {
      const statement = ancestor.value;
      const statementFor = statement.asFor();
      if (statementFor !== null) {
        const init = statementFor[0];
        if (init === null) return false;
        if (!init.span().contains(arrow.span())) return false;
        const kind = init.kind();
        return !(kind.kind === StmtKindTag.Expr && kind.value.eq2(arrow) && !arrow.isParenthesized());
      }
    } else if (ancestor.kind === NodeKind.Func) {
      const func = ancestor.value;
      if (func.kind() !== FnKind.StaticBlock) return false;
    }
  }
  return false;
}

/**
 * oxlint's `fix_block_to_concise`: removes the braces, `return` with one space after it, and the `;`. Everything else
 * stays.
 */
function removeBlockAsOxlint(fixer: File, arrow: Expr, body: Span, statement: Stmt, argument: Expr): Vec<Pinned<Fix>> {
  const inner = getInnerExpression(argument);
  const needsParens =
    !argument.isParenthesized() &&
    (startsWithObjectLiteral(inner) || inner.binaryOp() === BinOp.Comma || (containsInOperator(argument) && isInsideForLoopInit(arrow)));
  const start = statement.span().start;
  const at = (start + RETURN_LEN) >>> 0;
  const afterKeyword = at < fixer.hir.text.length ? fixer.hir.text[at] : null;
  const hasBlank = afterKeyword !== null && isAsciiBlank(afterKeyword);
  const fixes = pinned(
    vecOf([
      pinned(fixerReplace(fixer, Span.new(body.start, (body.start + 1) >>> 0), needsParens ? "(" : "")),
      pinned(fixerRemove(fixer, Span.new(start, (((start + RETURN_LEN) >>> 0) + bitOf(hasBlank)) >>> 0))),
    ]),
  );
  const semicolon = statement.semicolon();
  if (semicolon !== null) fixes.push(pinned(fixerRemove(fixer, semicolon)));
  fixes.push(pinned(fixerReplace(fixer, Span.new((body.end - 1) >>> 0, body.end), needsParens ? ")" : "")));
  return fixes.moved();
}

/** oxlint's `fix_concise_to_block`. For an object literal, it drops whatever wraps it. */
function addBlockAsOxlint(fixer: File, body: Expr): Fix {
  const inner = getInnerExpression(body);
  const returned = inner.tag() === ExprTag.Object ? inner.span() : body.outerSpan();
  return fixerReplace<Span, Pinned<Buf>>(fixer, body.outerSpan(), concat(letters("{return "), slice(fixer, returned), letters("}")));
}
