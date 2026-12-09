"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsGet } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { THEN_OR_CATCH_BITS } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr } from "../../../sema/json.ts";

const TIMEOUT_WHITELIST: [string, string, string, string] = ["setImmediate", "setTimeout", "requestAnimationFrame", "nextTick"];
const IS_INSIDE_TIMEOUT_TABLE: Lasting<string[]> = [TIMEOUT_WHITELIST[0], TIMEOUT_WHITELIST[1], TIMEOUT_WHITELIST[2], TIMEOUT_WHITELIST[3]];

/** Disallows calling a callback function (`cb()`) inside a `Promise.prototype.then()` or `Promise.prototype.catch()`. */
export class NoCallbackInPromise implements Value {
  constructor(
    readonly callbacks: Pinned<Vec<string>>,
    readonly timeoutsErr: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-callback-in-promise", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoCallbackInPromise {
    const json = optionsGet(options, 0);
    const x = json !== null ? config(json) : null;
    const [exceptions, timeoutsErr]: [Pinned<Vec<string>>, boolean] = x ?? [pinned(new Vec<string>()), false];
    const callbacks = pinned(new Vec<string>());
    for (const item of ["callback", "cb", "done", "next"] as const) {
      if (!!exceptions.all().includes(item)) continue;
      callbacks.push(item);
    }
    return new NoCallbackInPromise(callbacks, timeoutsErr);
  }

  start(file: File): Pinned<AncestorMemo<boolean>> | null {
    const holds = THEN_OR_CATCH_BITS.some(x => mentionsBit(file, x)) && bitsOfNames(this.callbacks.all()).some(x => mentionsBit(file, x));
    return holds ? AncestorMemo.default<boolean>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCallbackInPromise, Pinned<AncestorMemo<boolean>>>>): void {
    this.check(e, cx);
  }

  isCallback(e: Expr): boolean {
    const ident = getInnerExpression(e).asIdent();
    return ident !== null && ident.isAny(this.callbacks.all());
  }

  check(e: Expr, cx: Pinned<Cx<NoCallbackInPromise, Pinned<AncestorMemo<boolean>>>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    if (!this.isCallback(callExpr.callee())) {
      const first = callExpr.args().first(Expr);
      if (!(first !== null && this.isCallback(first))) return;
      if (hasPromiseCallback(callExpr)) {
        cx.report(getInnerExpression(first), NO_CALLBACK_IN_PROMISE).drop();
        return;
      }
      if (!this.timeoutsErr && isInsideTimeout(e)) return;
    }
    const isInPromise = cx.state.find({ kind: NodeKind.Expr, value: e }, (given: Node, ancestor: Node): boolean | null => {
      if (ancestor.kind === NodeKind.Expr) {
        const ancestor2 = ancestor.value;
        if (!this.timeoutsErr && isInsideTimeout(ancestor2)) return false;
      }
      if (ancestor.kind === NodeKind.Expr) {
        const ancestor2 = ancestor.value;
        if (isInsidePromise(ancestor2)) return true;
      }
      return null;
    });
    if (isInPromise === true) cx.report(e, NO_CALLBACK_IN_PROMISE).drop();
  }
}

const NO_CALLBACK_IN_PROMISE: Message = Message.new("", "Avoid calling back inside of a promise");

/** Parses `exceptions` and `timeoutsErr`. If anything is malformed, the whole config is ignored. */
function config(value: Json): [Pinned<Vec<string>>, boolean] | null {
  const exceptions = pinned(new Vec<string>());
  let exceptions2 = exceptions;
  let timeoutsErr: boolean = false;
  const bufs = jsonAsObject(value);
  if (bufs === null) return null;
  for (const [key, value] of bufs) {
    if (isText(key.bytes(), "exceptions")) {
      const array = jsonAsArray(value);
      if (array === null) return null;
      const all = pinned(new Vec<string>());
      let found: boolean = true;
      for (const item of array) {
        const f = (it: Json): string | null => {
          const str = jsonAsStr(it);
          if (str === null) return null;
          return isUtf8(str) ? latin1(str) : null;
        };
        const f2 = f(item);
        if (f2 !== null) all.push(f2);
        if (f2 === null) {
          found = false;
          break;
        }
      }
      if (!found) return null;
      exceptions2 = all;
    } else if (isText(key.bytes(), "timeoutsErr")) {
      const bool = jsonAsBool(value);
      if (bool === null) return null;
      timeoutsErr = bool;
    } else {
      return null;
    }
  }
  return [exceptions2, timeoutsErr];
}

/** True if it's a function passed to `then` or `catch`. */
function isInsidePromise(e: Expr): boolean {
  if (!(e.tag() === ExprTag.Fn && !e.isParenthesized())) return false;
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const callExpr = parent2.asCall();
    if (callExpr !== null && !callExpr.callee().eq2(e) && hasPromiseCallback(callExpr)) return true;
  }
  return false;
}

function hasPromiseCallback(callExpr: Call): boolean {
  const callee = callExpr.callee();
  return !callee.isParenthesized() && staticPropertyName(callee)?.isAny(["then", "catch"]) === true;
}

function isInsideTimeout(e: Expr): boolean {
  const call = e.asCall();
  const callee = call !== null ? call.callee() : null;
  if (!(callee !== null && !callee.isParenthesized())) return false;
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value.isAny(IS_INSIDE_TIMEOUT_TABLE);
  if (kind.kind === ExprKindTag.Dot) {
    const name = kind.name;
    return !callee.isPrivateMember() && name.name.isAny(IS_INSIDE_TIMEOUT_TABLE);
  }
  return false;
}
