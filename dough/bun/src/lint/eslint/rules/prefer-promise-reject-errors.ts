"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Param } from "../../ast/decl.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, nodeDeclaredSymbols, referenceList } from "../../semantic/index.ts";
import { findName, mentionsBit } from "../../source.ts";
import { REJECT_BIT, PROMISE_BIT } from "../../tables.ts";
import { asFunction, couldBeError, isGlobalReference, isSpecificMemberAccess, memberObject } from "../../utils/ast-utils.ts";
import { isGlobalByName } from "../../utils/oxlint.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require using Error objects as Promise rejection reasons. */
export class PreferPromiseRejectErrors implements Value {
  constructor(readonly allowEmptyReject: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-promise-reject-errors", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return PREFER_PROMISE_REJECT_ERRORS_ON;
  }

  /** Reports `e`, a call to `reject` or `Promise.reject`, if its argument can't be an `Error`. */
  checkRejectCall(e: Expr, call: Call, cx: Pinned<Cx<PreferPromiseRejectErrors, Name>>): void {
    const reason = call.args().first(Expr);
    let isRejectedWithError: boolean;
    if (reason === null) {
      isRejectedWithError = this.allowEmptyReject;
    } else {
      // oxlint looks through type-only wrappers: `reject(e as Error)`.
      const reason2 = cx.base.file.language.isOxlint ? reason.skipTypeWrappers() : reason;
      isRejectedWithError = couldBeError(reason2) && !(reason2.isIdent("undefined") && isGlobalReference(reason2));
    }
    if (!isRejectedWithError) cx.report(e, REJECT_AN_ERROR).unlessClaimed(e).drop();
  }

  /** Checks `Promise.reject(..)`. */
  checkCall(e: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const calleeObject = callee.object();
    const name = calleeObject !== null ? calleeObject.asIdent() : null;
    if (name !== null && name.eq2(cx.state) && isSpecificMemberAccess(callee, "Promise", "reject")) {
      const promise = memberObject(callee);
      if (promise !== null && isPromise(promise)) this.checkRejectCall(e, call, cx);
    }
  }

  /** Checks the calls to `reject` in `new Promise((resolve, reject) => ..)`. */
  checkNew(e: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors, Name>>): void {
    const self = this;
    const construction = e.asCallLike();
    if (construction === null) return;
    const callee = construction.callee();
    if (callee.asIdent()?.eq2(cx.state) !== true) return;
    const node = construction.args().first(Expr);
    const executor = node !== null ? asFunction(node) : null;
    if (executor === null) return;
    // oxlint also recognizes the second argument as the `rest[1]` of `(...rest) => ..` and the `rest[0]` of
    // `(resolve, ...rest) => ..`.
    const params = executor.params();
    if (cx.base.file.language.isOxlint && params.getLen(Param) <= 2) {
      const rest = params.last(Param);
      if (rest !== null && rest.isRest()) {
        const position: number = 2 - params.getLen(Param);
        const restSymbol = rest.pat().symbol();
        const all: Lasting<SemanticSymbol[]> = restSymbol !== null ? [restSymbol] : [];
        for (const part of all) {
          const ofVariable = referenceList(part.file).ofVariable(part.index);
          const list = referenceList(part.file).all.all();
          for (const item of ofVariable) {
            const reference = new Reference(part.file, list[item]);
            const identifier = reference.expr();
            if (identifier !== null && !identifier.isParenthesized()) {
              const parent = identifier.parent();
              if (parent.kind === NodeKind.Expr) {
                const member = parent.value;
                const index = member.asIndex();
                if (index !== null) {
                  const [obj, index2] = index;
                  if (obj.eq2(identifier)) {
                    const number2 = index2.asNumber();
                    if (number2 !== null && number2 === position && !index2.isParenthesized()) {
                      const parent = member.parent();
                      if (parent.kind === NodeKind.Expr) {
                        const parent2 = parent.value;
                        const call = parent2.asCall();
                        if (call !== null && call.callee().eq2(member)) self.checkRejectCall(parent2, call, cx);
                      }
                    }
                  }
                }
              }
            }
          }
        }
        return;
      }
    }
    const thisParam = executor.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator = executor.params().intoIter();
    const executorThisParam = executor.thisParam();
    const params2: Lasting<Param[]> = executorThisParam !== null ? [executorThisParam] : [];
    const executorIterator: Pinned<Iter<Param>> = executor.params().intoIter();
    let reject: Param | null = null;
    let count = 0;
    outer: {
      for (const item of params2) {
        if (!(count++ >= 1)) continue;
        reject = item;
        break outer;
      }
      for (let next: Param | null = executorIterator.next(Param); next !== null; next = executorIterator.next(Param)) {
        if (!(count++ >= 1)) continue;
        reject = next;
        break outer;
      }
    }
    if (reject === null) return;
    if (reject.isRest() || reject.default() !== null) return;
    const name = reject.pat().asIdent();
    if (name === null) return;
    if (!isPromise(callee)) return;
    // Take the first variable with that name. If the function has the same name, that's the function.
    const declared = pinned(nodeDeclaredSymbols({ kind: NodeKind.Func, value: executor }));
    const variable: SemanticSymbol | null = declared.all().find(item => item.getName().eq2(name)) ?? null;
    if (variable === null) return;
    const ofVariable = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    for (const item of ofVariable) {
      const reference = new Reference(variable.file, list[item]);
      if (!reference.isRead()) continue;
      const identifier = reference.expr();
      if (identifier !== null) {
        const parent = identifier.parent();
        if (parent.kind === NodeKind.Expr) {
          const parent2 = parent.value;
          const call = parent2.asCall();
          if (call !== null && call.callee().eq2(identifier)) self.checkRejectCall(parent2, call, cx);
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): PreferPromiseRejectErrors {
    "use inline";
    return new PreferPromiseRejectErrors(objectBoolOr(optionsObject(options, 0), "allowEmptyReject", false));
  }

  narrow(file: File): On {
    const bit = mentionsBit(file, PROMISE_BIT);
    const mentionsBit2 = mentionsBit(file, REJECT_BIT);
    if (!bit) return On.new();
    if (bit && mentionsBit2) return PREFER_PROMISE_REJECT_ERRORS_ON.copy();
    return On.new().withExprs([ExprTag.New]);
  }

  start(file: File): Name | null {
    return findName(file, "Promise");
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferPromiseRejectErrors, Name>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Call) {
      this.checkCall(e, cx);
      return;
    }
    if (tag === ExprTag.New) this.checkNew(e, cx);
  }
}

const REJECT_AN_ERROR: Message = Message.new("rejectAnError", "Expected the Promise rejection reason to be an Error.");

/** True if `promise`, an identifier named `Promise`, is treated as the global. */
function isPromise(promise: Expr): boolean {
  return isGlobalByName(promise);
}

const PREFER_PROMISE_REJECT_ERRORS_ON: Pinned<On> = On.new().methodCalls(["reject"]).withExprs([ExprTag.New]);
