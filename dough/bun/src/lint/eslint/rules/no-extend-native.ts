"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isAsciiUpper, isSame } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ScopeKind } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { isEcmascriptGlobal, isMemberAccessOfAny, isSpecificMemberAccess, memberObject } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROTOTYPE_BIT: u32 = bitOfName("prototype");

/** Disallow extending native types. */
export class NoExtendNative implements Value {
  constructor(readonly exceptions: Pinned<Vec<Pinned<Buf>>>) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-extend-native", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).methodCalls(["defineProperty", "defineProperties"]);
  }

  /** Returns the `Builtin` if `e` is `Builtin.prototype`. */
  builtinOfPrototype(e: Expr): Name | null {
    const expr = memberObject(e);
    if (expr === null) return null;
    const name = expr.asIdent();
    if (name === null) return null;
    const bytes = name.bytes();
    const holds =
      bytes.length > 0 &&
      isAsciiUpper(bytes[0]) &&
      isSpecificMemberAccess(e, null, "prototype") &&
      isEcmascriptGlobal(bytes) &&
      !this.exceptions.all().some(x => isSame(x.bytes(), bytes));
    return holds && isVariableOfGlobalScope(expr) ? name : null;
  }

  /** `Builtin.prototype.p = 0` */
  checkAssignment(e: Expr, cx: Pinned<Cx<NoExtendNative>>): void {
    const assign = e.asAssign();
    if (assign !== null) {
      const target = assign[1];
      const prototype = memberObject(target);
      if (prototype !== null) {
        const builtin = this.builtinOfPrototype(prototype);
        if (builtin !== null && !isAssignmentTarget(e)) cx.report(e, UNEXPECTED).data("builtin", builtin).drop();
      }
    }
  }

  /** `Object.defineProperty(Builtin.prototype, ..)` */
  checkCall(e: Expr, cx: Pinned<Cx<NoExtendNative>>): void {
    const call = e.asCall();
    if (call !== null) {
      if (
        memberObject(call.callee())?.isIdent("Object") === true &&
        isMemberAccessOfAny(call.callee(), ["defineProperty", "defineProperties"])
      ) {
        const args = call.args().first(Expr);
        const builtin = args !== null ? this.builtinOfPrototype(args) : null;
        if (builtin !== null) cx.report(e, UNEXPECTED).data("builtin", builtin).drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): NoExtendNative {
    const exceptions = pinned(objectStrings(optionsObject(options, 0), "exceptions"));
    return new NoExtendNative(mappedList<string, Pinned<Buf>>(exceptions.all(), item => Buf.ofText(item)));
  }

  start(file: File): true | null {
    return mentionsBit(file, PROTOTYPE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoExtendNative>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Assign) {
      this.checkAssignment(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkCall(e, cx);
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "{{builtin}} prototype is read only, properties should not be added.");

/** True if the identifier `e` resolves to a variable in the global scope. */
function isVariableOfGlobalScope(e: Expr): boolean {
  const reference = e.reference();
  if (reference === null) return false;
  const symbol = reference.symbol();
  return symbol !== null ? symbol.scope().kind() === ScopeKind.Global : reference.global() !== null;
}
