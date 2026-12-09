"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { type Func, type Key, Modifier } from "../../ast/decl.ts";
import { endOfTokenBefore } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, firstToken_SpanSpan, isSpaceBetween, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import type { Type } from "../../types/ty.ts";
import { containsAllTypesByName, containsAllTypesByNameAsTsgolint } from "../../types/utils/index.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { getFunctionHeadLoc } from "../../utils/ts-utils/head-loc.ts";
import { TYPE_FLAGS_ANY, TYPE_FLAGS_UNKNOWN } from "../../../sema/check/services/vocabulary.ts";
import { FLAGS_ABSTRACT, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require any function or method that returns a Promise to be marked async. */
export class PromiseFunctionAsync implements Value {
  constructor(
    readonly allowAny: boolean,
    readonly allAllowedPromiseNames: Pinned<Vec<Pinned<Buf>>>,
    readonly checkArrowFunctions: boolean,
    readonly checkFunctionDeclarations: boolean,
    readonly checkFunctionExpressions: boolean,
    readonly checkMethodDeclarations: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("promise-function-async", Kind.Suggestion).withFixable(Fixable.Code).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  check(node: Func, cx: Pinned<Cx<PromiseFunctionAsync>>): void {
    if (node.isAsync() || !node.hasBody()) return;
    const kind = node.kind();
    let isChecked: boolean;
    switch (kind) {
      case FnKind.Arrow:
        isChecked = this.checkArrowFunctions;
        break;
      case FnKind.Decl:
        isChecked = this.checkFunctionDeclarations;
        break;
      case FnKind.Expr:
        isChecked = this.checkFunctionExpressions;
        break;
      case FnKind.Method:
      case FnKind.Constructor: {
        const owner = node.owner();
        if (owner.kind === NodeKind.Member) {
          const member = owner.value;
          // A constructor's type has no call signatures.
          isChecked = this.checkMethodDeclarations && !member.isConstructor() && (member.flags() & FLAGS_ABSTRACT) === 0;
        } else if (cx.base.file.language.isOxlint) {
          // In an object literal it's a `MethodDeclaration` for tsgolint.
          isChecked = this.checkMethodDeclarations;
        } else {
          // For typescript-eslint it's a `FunctionExpression` in a `Property`.
          isChecked = this.checkFunctionExpressions;
        }
        break;
      }
      default:
        isChecked = false;
    }
    if (isChecked) this.validateNode(node, cx);
  }

  validateNode(node: Func, cx: Pinned<Cx<PromiseFunctionAsync>>): void {
    const signatures = node.typeAtLocation().getCallSignatures();
    if (signatures.isEmpty()) return;
    const iterator = pinned(signatures.iter());
    const returnTypes = pinned(new Vec<Type>(64));
    for (let next = iterator.next(); next !== null; next = iterator.next()) returnTypes.push(next.getReturnType());
    if (returnTypes.all().some(x => x.isUnresolved())) return;
    if (!this.allowAny && returnTypes.all().some(x => isTypeFlagSet(x, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN))) {
      // No fix, because the returned value is unknown.
      cx.report(reportSpan(node, cx), MISSING_ASYNC).drop();
      return;
    }
    const names = this.allAllowedPromiseNames;
    const hasExplicitReturnType = node.returnType() !== null;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint passes `hasExplicitReturnType` as `matchAnyInstead`.
    // Without an explicit return type, it's enough if one part of the return type is a Promise.
    const types = returnTypes.all();
    const everySignatureReturnsPromise = types.every(x =>
      isOxlint
        ? containsAllTypesByNameAsTsgolint(x, names, hasExplicitReturnType)
        : containsAllTypesByName(x, true, names, !hasExplicitReturnType),
    );
    if (!everySignatureReturnsPromise) return;
    let isHybridReturnType: boolean;
    if (isOxlint) {
      let holds = !hasExplicitReturnType;
      if (holds) {
        const types = returnTypes.all();
        let found: boolean = false;
        for (const type2 of types) {
          if (type2.isUnion()) {
            const iterator = pinned(type2.types().iter());
            let holds: boolean = true;
            for (let next = iterator.next(); next !== null; next = iterator.next()) {
              if (!containsAllTypesByNameAsTsgolint(next, names, true)) {
                holds = false;
                break;
              }
            }
            if (!holds) {
              found = true;
              break;
            }
          }
        }
        holds = found;
      }
      isHybridReturnType = holds;
    } else {
      const types = returnTypes.all();
      let found: boolean = false;
      for (const type2 of types) {
        if (type2.isUnion()) {
          const iterator = pinned(type2.types().iter());
          let holds: boolean = true;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (!containsAllTypesByName(next, true, names, false)) {
              holds = false;
              break;
            }
          }
          if (!holds) {
            found = true;
            break;
          }
        }
      }
      isHybridReturnType = found;
    }
    const message = isHybridReturnType ? MISSING_ASYNC_HYBRID_RETURN : MISSING_ASYNC;
    const report = pinned(cx.report(reportSpan(node, cx), message));
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint && isHybridReturnType) {
        // tsgolint only suggests it.
        reportLives = false;
        report.suggest(MISSING_ASYNC_HYBRID_RETURN_SUGGESTION, (fixer: File): Pinned<Fix> => addAsyncAsTsgolint(fixer, node)).drop();
      } else if (cx.base.file.language.isOxlint && !isHybridReturnType) {
        reportLives = false;
        report.fix((fixer: File): Pinned<Fix> => addAsyncAsTsgolint(fixer, node)).drop();
      } else {
        reportLives = false;
        report.fix((fixer: File): Pinned<Fix> | null => addAsync(fixer, node)).drop();
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): PromiseFunctionAsync {
    const options2 = optionsObject(options, 0);
    const allAllowedPromiseNames = pinned(vecOf<Pinned<Buf>>([Buf.ofText("Promise")]));
    const allowedPromiseNames = pinned(objectStrings(options2, "allowedPromiseNames"));
    for (const allowedPromiseName of allowedPromiseNames.all()) allAllowedPromiseNames.push(Buf.ofText(allowedPromiseName));
    return new PromiseFunctionAsync(
      /* allowAny */ objectBoolOr(options2, "allowAny", true),
      allAllowedPromiseNames,
      /* checkArrowFunctions */ objectBoolOr(options2, "checkArrowFunctions", true),
      /* checkFunctionDeclarations */ objectBoolOr(options2, "checkFunctionDeclarations", true),
      /* checkFunctionExpressions */ objectBoolOr(options2, "checkFunctionExpressions", true),
      /* checkMethodDeclarations */ objectBoolOr(options2, "checkMethodDeclarations", true),
    );
  }

  onFunc(func: Func, cx: Pinned<Cx<PromiseFunctionAsync>>): void {
    this.check(func, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_ASYNC: Message = Message.new("missingAsync", "Functions that return promises must be async.");

/** tsgolint only. */
const MISSING_ASYNC_HYBRID_RETURN_SUGGESTION: Message = Message.new(
  "missingAsyncHybridReturnSuggestion",
  "Add `async` keyword to the function.",
);

const MISSING_ASYNC_HYBRID_RETURN: Message = Message.new(
  "missingAsyncHybridReturn",
  "Functions that return promises must be async. Consider adding an explicit return type annotation if the function is intended to return a union of promise and non-promise types.",
);

/**
 * Inserts `async` where tsgolint 7.0 does, with the same spacing: before a method's name, after `export` or `default`,
 * or else before the function.
 */
function addAsyncAsTsgolint(fixer: File, node: Func): Fix {
  const owner = node.owner();
  let key: Key | null;
  if (owner.kind === NodeKind.Member) {
    key = owner.value.key();
  } else if (owner.kind === NodeKind.Expr && node.kind() === FnKind.Method) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Prop) key = parent.value.key();
    else key = null;
  } else {
    key = null;
  }
  const function_ = node.estreeSpan();
  const nodeOwner = node.owner();
  if (key !== null) return fixerInsertBefore(fixer, key.span(fixer), " async ");
  if (key === null && nodeOwner.kind === NodeKind.Stmt) {
    const statement = nodeOwner.value;
    if (statement.isExported()) return fixerInsertAfter(fixer, Span.empty(endOfTokenBefore(fixer, function_.start)), " async");
  }
  return fixerInsertBefore(fixer, function_, " async ");
}

function addAsync(fixer: File, node: Func): Pinned<Fix> | null {
  // The `MethodDefinition`, or the `Property` with `method: true`.
  let method: Span;
  const owner = node.owner();
  let lastDecorator: Modifier | null;
  let keyStart: u32;
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    const key = member.key();
    const keyword = member.constructorKeyword();
    let keyStart2: u32;
    if (key !== null) {
      keyStart2 = key.innerSpan(fixer).start;
    } else {
      if (key !== null) unreachable();
      if (keyword === null) return null;
      keyStart2 = keyword.start;
    }
    const iterator = pinned(member.modifiers().iter());
    let lastDecorator2: Modifier | null = null;
    for (let next = iterator.nextBack(Modifier); next !== null; next = iterator.nextBack(Modifier)) {
      if (next.decorator() !== null) {
        lastDecorator2 = next;
        break;
      }
    }
    method = member.span();
    lastDecorator = lastDecorator2;
    keyStart = keyStart2;
  } else if (owner.kind === NodeKind.Expr && node.kind() === FnKind.Method) {
    const parent = owner.value.parent();
    if (parent.kind !== NodeKind.Prop) return null;
    const property = parent.value;
    const span = property.span();
    const key = property.key();
    if (key === null) return null;
    method = span;
    lastDecorator = null;
    keyStart = key.innerSpan(fixer).start;
  } else {
    return pinned(fixerInsertBefore(fixer, node.estreeSpan(), "async "));
  }
  // The token to insert `async` before.
  let token: TokensToken;
  if (lastDecorator !== null) {
    const after = tokenAfter(fixer, lastDecorator);
    if (after === null) return null;
    token = after;
  } else {
    const fixerFirstToken = firstToken_SpanSpan(fixer, method);
    if (fixerFirstToken === null) return null;
    token = fixerFirstToken;
  }
  let keyToken = token;
  while (
    (keyToken.raw.kind === TokenKind.Keyword || ((keyToken.raw.kind as TokenKind) === TokenKind.Identifier && keyToken.is("override"))) &&
    keyToken.raw.start < keyStart
  ) {
    const after = tokenAfter(fixer, keyToken);
    if (after === null) return null;
    keyToken = after;
  }
  const before = tokenBefore(fixer, keyToken);
  if (before === null) return null;
  const insertSpace = !isSpaceBetween(fixer, before, keyToken);
  return pinned(fixerInsertBefore(fixer, keyToken, insertSpace ? " async " : "async "));
}

/** oxlint reports the whole function, starting at its first decorator or modifier. */
function reportSpan(node: Func, cx: Pinned<Cx<PromiseFunctionAsync>>): Span {
  "use inline";
  if (cx.base.file.language.isOxlint) return node.span();
  return getFunctionHeadLoc(node);
}
