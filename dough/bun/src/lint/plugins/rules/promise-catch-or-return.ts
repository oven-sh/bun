"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import { type Call, Expr } from "../../ast/expr.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { getMemberExpr, isMethodCall, staticPropertyName } from "../../oxlint/ast-util.ts";
import { PROMISE_CALLS, isPromise } from "../oxlint/promise.ts";
import { THEN_OR_CATCH_ETC_BITS } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure that each `then()` applied to a promise also has a `catch()`. */
export class CatchOrReturn implements Value {
  constructor(
    readonly allowFinally: boolean,
    readonly allowThen: boolean,
    readonly allowThenStrict: boolean,
    readonly terminationMethod: Pinned<Vec<string>>,
    /** For the message. */
    readonly expectedMethods: string,
    readonly help: string,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "catch-or-return", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr]);
  }

  static new(options: Lasting<Json[]>): CatchOrReturn {
    const options2 = optionsObject(options, 0);
    const method = objectStr(options2, "terminationMethod");
    const has2 = objectHas(options2, "terminationMethod");
    const terminationMethod: Pinned<Vec<string>> =
      method !== null
        ? vecOf([method])
        : method === null && has2
          ? mappedList<string, string>(objectStrings(options2, "terminationMethod").all(), item => item)
          : vecOf<string>(["catch"]);
    let expectedMethods: string;
    if (terminationMethod.length === 0) {
      expectedMethods = "`return`";
    } else if (terminationMethod.length === 1) {
      const method = terminationMethod.room[0];
      expectedMethods = `\`${method}\` or \`return\``;
    } else {
      const methods = terminationMethod.all();
      expectedMethods = `\`${methods.join("`, `")}\`, or \`return\``;
    }
    let help: string;
    if (terminationMethod.length === 0) {
      help = "Return the promise.";
    } else if (terminationMethod.length === 1) {
      const method = terminationMethod.room[0];
      help = `Return the promise or chain a \`${method}()\`.`;
    } else if (terminationMethod.length === 2) {
      const first = terminationMethod.room[0];
      const second = terminationMethod.room[1];
      help = `Return the promise or chain \`${first}()\` or \`${second}()\`.`;
    } else {
      const last = terminationMethod.room[terminationMethod.length - 1];
      const methods = subarray(terminationMethod.room, 0, terminationMethod.length - 1);
      help = `Return the promise or chain \`${methods.join("()`, `")}()\`, or \`${last}()\`.`;
    }
    return new CatchOrReturn(
      /* allowFinally */ objectBoolOr(options2, "allowFinally", false),
      /* allowThen */ objectBoolOr(options2, "allowThen", false),
      /* allowThenStrict */ objectBoolOr(options2, "allowThenStrict", false),
      terminationMethod,
      expectedMethods,
      help,
    );
  }

  start(file: File): true | null {
    let some = THEN_OR_CATCH_ETC_BITS.some(x => mentionsBit(file, x));
    if (some) {
      const groups = PROMISE_CALLS.callNameGroups();
      const x = groups[3] !== 0n;
      const x2 = (PROMISE_CALLS.exprs & wrapU64(1n << u64(ExprTag.Call))) !== 0n;
      const found = x
        ? pinned(file.named(ExprTag.Call, groups, file.mayHaveNamesOf(PROMISE_CALLS)))
        : !x && x2
          ? pinned(vecCopied(file.exprsOf(ExprTag.Call)))
          : pinned(new Vec<u32>());
      some = found.all().some(x => {
        const it = groupedExpr(file, x);
        const callExpr = it.asCall();
        return callExpr !== null && isPromise(callExpr) !== null;
      });
    }
    return some ? true : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<CatchOrReturn>>): void {
    const e = statement.asExpr();
    if (e === null) return;
    // In oxlint's AST a parenthesized expression or an optional chain isn't a call.
    const callExpr = e.asCall();
    if (!(callExpr !== null && callExpr.chain() === Chain.No && !e.isParenthesized())) return;
    // A promise, or a method called at the end of one: `foo().catch().randomFunc()`
    if (
      (isPromise(callExpr) !== null || isSomeAnd(objectCall(callExpr), objectCall2 => isPromise(objectCall2) !== null)) &&
      !this.isAllowedPromiseTermination(callExpr)
    ) {
      cx.report(e, CATCH_OR_RETURN)
        .data("expected_methods", this.expectedMethods)
        .helpWith(() => this.help)
        .drop();
    }
  }

  isAllowedPromiseTermination(callExpr: Call): boolean {
    let at = callExpr;
    // `somePromise.catch().finally(fn).finally(fn) ..`: each call is allowed if the one before it is.
    for (;;) {
      const member = getMemberExpr(at.callee());
      const propName = member !== null ? staticPropertyName(member) : null;
      if (propName === null) break;
      // somePromise.then(a, b)
      const holds =
        propName.is("then") &&
        at.args().getLen(Expr) === 2 &&
        (this.allowThen ||
          (this.allowThenStrict && isSomeAnd(at.args().first(Expr), it => it.tag() === ExprTag.Null && !it.isParenthesized())));
      if (holds) return true;
      const before = this.allowFinally && propName.is("finally") ? objectCall(at) : undefined;
      if (before !== undefined && before === null) break;
      // somePromise.catch()
      if (this.terminationMethod.all().some(x => propName.is(x))) return true;
      const before2 = before !== undefined ? before : null;
      if (before2 !== null && isPromise(before2) !== null) at = before2;
      else break;
    }
    // cy.get().then(a, b). `isCypressCall` walks the whole chain, so starting at the outermost call covers the
    // inner ones.
    const member = getMemberExpr(callExpr.callee());
    const hasName = (member !== null ? staticPropertyName(member) : null) !== null;
    if (!hasName) return false;
    const call = objectCall(callExpr);
    return call !== null && isCypressCall(call);
  }
}

const CATCH_OR_RETURN: Message = Message.new("", "Expected {{expected_methods}}.");

/** Returns the `a()` in `a().b()`. */
function objectCall(callExpr: Call): Call | null {
  const memberExpr = getMemberExpr(callExpr.callee());
  if (memberExpr === null) return null;
  const memberExprObject = memberExpr.object();
  if (memberExprObject === null) return null;
  const call = memberExprObject.asCall();
  return call !== null && !memberExprObject.isParenthesized() && !memberExprObject.isChainRoot() ? call : null;
}

function isCypressCall(callExpr: Call): boolean {
  let at: Call | null = callExpr;
  for (;;) {
    if (at === null) break;
    if (isMethodCall(at, ["cy"], null, null, null)) return true;
    at = objectCall(at);
  }
  return false;
}
