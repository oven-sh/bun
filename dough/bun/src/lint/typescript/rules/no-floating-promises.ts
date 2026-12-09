"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectArray, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import type { Signature } from "../../types/signature.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isBuiltinSymbolLike } from "../../types/utils/builtin-symbol-likes.ts";
import { strIncludes } from "../../types/utils/index.ts";
import { parseCatchCall, parseFinallyCall, parseThenCall } from "../../types/utils/promise-utils.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
  valueMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import { isParenthesized } from "../../utils/eslint-utils/is-parenthesized.ts";
import { OperatorPrecedence, getOperatorPrecedenceForNode, operatorPrecedenceCmp } from "../../utils/ts-utils/precedence.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require Promise-like statements to be handled appropriately. */
export class NoFloatingPromises implements Value {
  constructor(
    readonly allowForKnownSafeCalls: Pinned<Vec<TypeOrValueSpecifier>>,
    readonly allowForKnownSafePromises: Pinned<Vec<TypeOrValueSpecifier>>,
    readonly checkThenables: boolean,
    readonly ignoreIife: boolean,
    readonly ignoreVoid: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-floating-promises", Kind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr]).withExprs([ExprTag.Unary]);
  }

  /** `node` is the range of the statement, or of the expression if it's an arrow function's body. */
  checkNode(node: Span, expression: Expr, cx: Pinned<Cx<NoFloatingPromises, Pinned<State>>>): void {
    const expression2 = expression.withJsdocCast();
    if (this.isKnownSafePromiseCall(expression2)) return;
    const isUnhandledPromise = this.isUnhandledPromise(expression2, true, cx.state);
    if (isUnhandledPromise === null) return;
    const [unhandled, promise] = isUnhandledPromise;
    const message =
      unhandled === Unhandled.PromiseArray && this.ignoreVoid
        ? FLOATING_PROMISE_ARRAY_VOID
        : unhandled === Unhandled.PromiseArray && !this.ignoreVoid
          ? FLOATING_PROMISE_ARRAY
          : unhandled === Unhandled.NonFunctionHandler && this.ignoreVoid
            ? FLOATING_USELESS_REJECTION_HANDLER_VOID
            : unhandled === Unhandled.NonFunctionHandler && !this.ignoreVoid
              ? FLOATING_USELESS_REJECTION_HANDLER
              : unhandled === Unhandled.Promise && this.ignoreVoid
                ? FLOATING_VOID
                : FLOATING;
    // oxlint points at the promise, including its parentheses unless they belong to the statement's expression.
    const at =
      cx.base.file.language.isOxlint && promise.eq2(expression2)
        ? promise.span()
        : cx.base.file.language.isOxlint
          ? promise.outerSpan()
          : node;
    let report = pinned(cx.report(at, message));
    let reportLives = true;
    try {
      reportLives = false;
      const next = pinned(
        report.labelsWith((labels: Pinned<Details>): void => {
          const what = unhandled === Unhandled.PromiseArray ? "This array contains Promises and" : "This unhandled promise-like value";
          labels.first_2(`${what} has type \`${asUtf8(promise.ty().toText().bytes())}\`.`);
          if (unhandled === Unhandled.NonFunctionHandler) {
            const handler = rejectionHandlerOf(promise);
            if (handler !== null) {
              const at = handler.outerSpan();
              const ty = pinned(handler.ty().toText());
              const ty2 = ty.bytes();
              labels.push_2(at, `This rejection handler has type \`${asUtf8(ty2)}\`, which is not callable.`);
            }
          }
          labels.push(at, "");
        }),
      );
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
      if (unhandled === Unhandled.PromiseArray) return;
      if (this.ignoreVoid) {
        reportLives = false;
        const next = pinned(
          report.suggestBehaviorChange(FLOATING_FIX_VOID, [], (fixer: File): Pinned<Vec<Pinned<Fix>>> =>
            addOperator(fixer, "void", node, expression2),
          ),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report
        .suggestBehaviorChange(FLOATING_FIX_AWAIT, [], (fixer: File): Pinned<Vec<Pinned<Fix>>> => addAwait(fixer, node, expression2))
        .drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  isKnownSafePromiseCall(node: Expr): boolean {
    const specifiers = this.allowForKnownSafeCalls;
    if (specifiers.length === 0) return false;
    const call = node.asCall();
    if (call === null) return false;
    const callee = call.callee();
    const ty = callee.ty();
    // tsgolint has no name for a parenthesized callee.
    const isParenthesizedExpression = callee.isParenthesized() && callee.file.language.isOxlint;
    return (
      (!isParenthesizedExpression && valueMatchesSomeSpecifier(callee, specifiers.all(), ty)) ||
      typeMatchesSomeSpecifier(ty, specifiers.all())
    );
  }

  /**
   * `isStatementExpression` means `node` is the statement's expression or the arrow function's body, not a part of
   * it. Where ESLint has a `ChainExpression` with the call inside, `node` is the call.
   */
  isUnhandledPromise(node: Expr, isStatementExpression: boolean, known: Pinned<State>): [Unhandled, Expr] | null {
    const node2 = node.withJsdocCast();
    const isOxlint = node.file.language.isOxlint;
    // tsgolint only skips the parentheses of the statement's expression. Any other `ParenthesizedExpression` isn't
    // one of the kinds it looks into.
    const isParenthesizedExpression = isOxlint && !isStatementExpression && node2.isParenthesized();
    const kind = node2.kind();
    if (!isParenthesizedExpression) {
      switch (kind.kind) {
        case ExprKindTag.Assign:
          return null;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            // Any operand of a comma expression can be an unhandled promise, whatever the last one's type is.
            const all = node2.sequence().all();
            let found: [Unhandled, Expr] | null = null;
            for (const item of all) {
              const isUnhandledPromise2 = this.isUnhandledPromise(item, false, known);
              if (isUnhandledPromise2 !== null) {
                found = isUnhandledPromise2;
                break;
              }
            }
            return found;
          }
          break;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Void) {
            const operand = kind.operand;
            if (!this.ignoreVoid) return this.isUnhandledPromise(operand, false, known);
          }
          // Every other unary operator produces a primitive.
          return null;
      }
    }
    const ty = node2.ty();
    if (this.isPromiseArray(node2, ty, known)) return [Unhandled.PromiseArray, node2];
    // `await` handles a promise, but not an array of promises. The type can't tell us:
    // `await (promise as Promise<number> & number)` has the type `Promise<number> & number`.
    if (!isParenthesizedExpression) {
      if (node2.kind().kind === ExprKindTag.Await) return null;
    }
    if (!this.isPromiseLike(node2, ty, known)) return null;
    if (isParenthesizedExpression) return [Unhandled.Promise, node2];
    const kind2 = node2.kind();
    switch (kind2.kind) {
      case ExprKindTag.Call: {
        const call = kind2.value;
        if (isOxlint) {
          // tsgolint has no `ChainExpression`, and identifies the method by the checker's name for it.
          const callee = call.callee();
          // A parenthesized callee isn't an access expression.
          const methodName = callee.isParenthesized() ? null : typesGetAccessedPropertyName(callee.file, callee);
          const arguments_ = call.args();
          const all = pinned(new Vec<Expr>());
          for (const argument of arguments_.each(Expr)) {
            if (argument.kind().kind === ExprKindTag.Spread) break;
            all.push(argument);
          }
          let knownArguments = all.all();
          let onRejected: Expr | null;
          if (methodName !== null && isText(methodName, "catch") && !arguments_.isEmpty(Expr)) {
            const left = knownArguments;
            if (left.length > 0) knownArguments = subarray(left, 1);
            onRejected = left.length > 0 ? left[0] : null;
          } else if (methodName !== null && isText(methodName, "then") && arguments_.getLen(Expr) >= 2) {
            knownArguments = subarray(knownArguments, Math.min(1, knownArguments.length));
            const left2 = knownArguments;
            if (left2.length > 0) knownArguments = subarray(left2, 1);
            onRejected = left2.length > 0 ? left2[0] : null;
          } else {
            if (methodName !== null && isText(methodName, "finally")) {
              const calleeObject = callee.object();
              if (calleeObject === null) return null;
              const isUnhandledPromise2 = this.isUnhandledPromise(calleeObject, false, known);
              return isUnhandledPromise2 !== null ? [isUnhandledPromise2[0], node2] : null;
            }
            onRejected = null;
          }
          if (onRejected !== null) {
            if (isValidRejectionHandler(onRejected)) return null;
          }
          if (onRejected !== null) return [Unhandled.NonFunctionHandler, node2];
          return [Unhandled.Promise, node2];
        }
        if (isStatementExpression || !node2.isChainRoot()) {
          const call = parseCatchCall(node2);
          let promiseHandlingMethodCall: Expr | null | undefined;
          if (call !== null) {
            promiseHandlingMethodCall = call.onRejected;
          } else {
            const thenCall = parseThenCall(node2);
            promiseHandlingMethodCall = thenCall !== null ? thenCall.onRejected : undefined;
          }
          if (promiseHandlingMethodCall !== undefined) {
            const onRejected = promiseHandlingMethodCall;
            if (onRejected !== null && isValidRejectionHandler(onRejected)) return null;
            if (onRejected !== null) return [Unhandled.NonFunctionHandler, node2];
            return [Unhandled.Promise, node2];
          }
          const finallyCall = parseFinallyCall(node2);
          if (finallyCall !== null) {
            const isUnhandledPromise2 = this.isUnhandledPromise(finallyCall.object, false, known);
            return isUnhandledPromise2 !== null ? [isUnhandledPromise2[0], node2] : null;
          }
          return [Unhandled.Promise, node2];
        }
        break;
      }
      case ExprKindTag.Cond: {
        const yes = kind2.yes;
        // The promise is the value of one of the branches.
        return this.isUnhandledPromise(kind2.no, false, known) ?? this.isUnhandledPromise(yes, false, known);
      }
      case ExprKindTag.Binary:
        if (kind2.op === BinOp.And || kind2.op === BinOp.Or || kind2.op === BinOp.Nullish) {
          const { left, right } = kind2;
          return this.isUnhandledPromise(left, false, known) ?? this.isUnhandledPromise(right, false, known);
        }
        break;
    }
    return [Unhandled.Promise, node2];
  }

  isPromiseArray(node: Expr, ty: Type, known: Pinned<State>): boolean {
    const isPromiseArray = known.promiseArrays.getBoolean(ty);
    if (isPromiseArray !== null) return isPromiseArray;
    const iterator = pinned(unionConstituents(ty).iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const ty = next.getApparentType();
      let holds: boolean;
      if (ty.isArrayType()) {
        const arrayType = ty.getTypeArguments().first();
        holds = arrayType !== null && this.isPromiseLike(node, arrayType, known);
      } else {
        let isTupleType = ty.isTupleType();
        if (isTupleType) {
          const iterator = pinned(ty.getTypeArguments().iter());
          let holds: boolean = false;
          for (let it = iterator.next(); it !== null; it = iterator.next()) {
            if (this.isPromiseLike(node, it, known)) {
              holds = true;
              break;
            }
          }
          isTupleType = holds;
        }
        holds = isTupleType;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    if (!this.checkThenables) known.promiseArrays.insert(ty, found);
    return found;
  }

  isPromiseLike(node: Expr, ty: Type, known: Pinned<State>): boolean {
    "use inline";
    if (this.checkThenables) return this.isPromiseLikeAt(node, ty);
    const to = known.promiseLikes.ids.getOrInsertWithVec(ty.id, () => this.isPromiseLikeAt(node, ty));
    return aimed<boolean>(to);
  }

  isPromiseLikeAt(node: Expr, ty: Type): boolean {
    if (typeMatchesSomeSpecifier(ty, this.allowForKnownSafePromises.all())) return false;
    const typeParts = unionConstituents(ty.getApparentType());
    const iterator = pinned(typeParts.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isBuiltinSymbolLike(next, "Promise", strIncludes)) {
        found = true;
        break;
      }
    }
    if (found) return true;
    if (!this.checkThenables) return false;
    // Only thenables that can be rejected or caught by a second parameter.
    const typePartsIterator = pinned(typeParts.iter());
    let holds: boolean = false;
    for (let ty = typePartsIterator.next(); ty !== null; ty = typePartsIterator.next()) {
      const then = ty.getProperty(letters("then"));
      let holds2: boolean;
      if (then === null) {
        holds2 = false;
      } else {
        holds2 = hasMatchingSignature(then.getTypeAtLocation(node), signature => {
          const parameters = signature.parameters();
          const onFulfilled = parameters.get(0);
          const onRejected = parameters.get(1);
          if (onFulfilled !== null && onRejected !== null) return isFunctionParam(onFulfilled, node) && isFunctionParam(onRejected, node);
          return false;
        });
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
    return holds;
  }

  static new(options: Lasting<Json[]>): NoFloatingPromises {
    const options2 = optionsObject(options, 0);
    return new NoFloatingPromises(
      /* allowForKnownSafeCalls */ parseTypeOrValueSpecifiers(objectArray(options2, "allowForKnownSafeCalls")),
      /* allowForKnownSafePromises */ parseTypeOrValueSpecifiers(objectArray(options2, "allowForKnownSafePromises")),
      /* checkThenables */ objectBoolOr(options2, "checkThenables", false),
      /* ignoreIife */ objectBoolOr(options2, "ignoreIIFE", false),
      /* ignoreVoid */ objectBoolOr(options2, "ignoreVoid", true),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Expr]);
    // An arrow function body that's a unary expression. Only the operand of `void` can be a promise, and only if
    // `void` isn't accepted as a way to ignore one. tsgolint only looks at statements.
    if (!this.ignoreVoid && !file.language.isOxlint) on = on.withExprs([ExprTag.Unary]);
    return on.copy();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoFloatingPromises, Pinned<State>>>): void {
    "use inline";
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Expr) return;
    const expression = kind.value;
    if (this.ignoreIife && isAsyncIife(expression)) return;
    this.checkNode(stmt.span(), expression, cx);
  }

  onExpr(body: Expr, cx: Pinned<Cx<NoFloatingPromises, Pinned<State>>>): void {
    const kind = body.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) {
      const parent = body.parent();
      if (parent.kind === NodeKind.Func) {
        const func = parent.value;
        const funcBody = func.body();
        if (funcBody.kind === FnBodyKind.Expr && funcBody.value.eq2(body)) this.checkNode(body.span(), body, cx);
      }
    }
  }
}

const FLOATING: Message = Message.new(
  "floating",
  "Promises must be awaited, end with a call to .catch, or end with a call to .then with a rejection handler.",
);

const FLOATING_FIX_AWAIT: Message = Message.new("floatingFixAwait", "Add await operator.");

const FLOATING_FIX_VOID: Message = Message.new("floatingFixVoid", "Add void operator to ignore.");

const FLOATING_PROMISE_ARRAY: Message = Message.new(
  "floatingPromiseArray",
  "An array of Promises may be unintentional. Consider handling the promises' fulfillment or rejection with Promise.all or similar.",
);

const FLOATING_PROMISE_ARRAY_VOID: Message = Message.new(
  "floatingPromiseArrayVoid",
  "An array of Promises may be unintentional. Consider handling the promises' fulfillment or rejection with Promise.all or similar, or explicitly marking the expression as ignored with the `void` operator.",
);

const FLOATING_USELESS_REJECTION_HANDLER: Message = Message.new(
  "floatingUselessRejectionHandler",
  "Promises must be awaited, end with a call to .catch, or end with a call to .then with a rejection handler. A rejection handler that is not a function will be ignored.",
);

const FLOATING_USELESS_REJECTION_HANDLER_VOID: Message = Message.new(
  "floatingUselessRejectionHandlerVoid",
  "Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator. A rejection handler that is not a function will be ignored.",
);

const FLOATING_VOID: Message = Message.new(
  "floatingVoid",
  "Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator.",
);

/**
 * Per-type results. They aren't cached with `checkThenables`, where the result also depends on the location. Each
 * constituent of a union is examined, and many statements have the same type.
 */
export class State implements Value {
  constructor(
    readonly promiseArrays: Inline<Pinned<IdMap<Type, boolean>>>,
    readonly promiseLikes: Inline<Pinned<IdMap<Type, boolean>>>,
  ) {}

  moved(): State {
    return new State(this.promiseArrays.moved(), this.promiseLikes.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

/** How a promise is left unhandled. */
const enum Unhandled {
  Promise,
  NonFunctionHandler,
  PromiseArray,
}

function isAsyncIife(expression: Expr): boolean {
  // ESLint has a `ChainExpression` around `(() => {})?.()`, tsgolint a `ParenthesizedExpression`
  // around `(function () {}())`.
  const isCallExpression = expression.file.language.isOxlint ? !expression.isParenthesized() : !expression.isChainRoot();
  if (!isCallExpression) return false;
  const call = expression.asCall();
  return call !== null && call.callee().asFn() !== null;
}

function isValidRejectionHandler(rejectionHandler: Expr): boolean {
  return !rejectionHandler.ty().getCallSignatures().isEmpty();
}

function hasMatchingSignature(ty: Type, matcher: (a: Signature) => boolean): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let t = iterator.next(); t !== null; t = iterator.next()) {
    const callSignatures = pinned(t.getCallSignatures().iter());
    let holds: boolean = false;
    for (let next = callSignatures.next(); next !== null; next = callSignatures.next()) {
      if (matcher(next)) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function isFunctionParam(param: TsSymbol, node: Expr): boolean {
  const ty = param.getTypeAtLocation(node).getApparentType();
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.getCallSignatures().isEmpty()) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Produces `keyword expression`, with parentheses around the expression if it needs them. The keyword is inserted
 * before `node`.
 */
function addOperator(fixer: File, keyword: string, node: Span, expression: Expr): Vec<Pinned<Fix>> {
  if (isParenthesized(expression) || operatorPrecedenceCmp(getOperatorPrecedenceForNode(expression), OperatorPrecedence.Unary) > 0) {
    return vecOf<Pinned<Fix>>([fixerInsertBefore(fixer, node, `${keyword} `)]);
  }
  return vecOf<Pinned<Fix>>([fixerInsertBefore(fixer, node, `${keyword} (`), pinned(fixerInsertAfter(fixer, expression, ")"))]).moved();
}

function addAwait(fixer: File, node: Span, expression: Expr): Vec<Pinned<Fix>> {
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) {
    const start = expression.span().start;
    return vecOf<Pinned<Fix>>([pinned(fixerReplace(fixer, Span.new(start, (start + 4) >>> 0), "await"))]);
  }
  return addOperator(fixer, "await", node, expression);
}

/** Returns the rejection handler of `promise`, or of the promise its `.finally()` is called on. */
function rejectionHandlerOf(promise: Expr): Expr | null {
  for (;;) {
    const call = parseCatchCall(promise);
    if (call !== null) return call.onRejected;
    const thenCall = parseThenCall(promise);
    if (thenCall !== null) return thenCall.onRejected;
    const finallyCall = parseFinallyCall(promise);
    if (finallyCall === null) return null;
    promise = finallyCall.object;
  }
}
