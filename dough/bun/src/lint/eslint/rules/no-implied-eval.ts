"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { getStaticPropertyName, isGlobalReference, isSpecificMemberAccess, memberObject } from "../../utils/ast-utils.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { StaticValueKind } from "../../utils/eslint-utils/static-value.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SET_INTERVAL_OR_SET_TIMEOUT_ETC_BITS: Lasting<u32[]> = bitsOfNames(["setInterval", "setTimeout", "execScript"]);

/** Disallow the use of `eval()`-like methods. */
export class NoImpliedEval implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-implied-eval", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().callsNamed(["setInterval", "setTimeout", "execScript"]);
  }

  static new(given: Lasting<Json[]>): NoImpliedEval {
    return new NoImpliedEval();
  }

  start(file: File): [Name, Name, Name] | null {
    return SET_INTERVAL_OR_SET_TIMEOUT_ETC_BITS.some(x => mentionsBit(file, x))
      ? [fileNameOf(file, "execScript"), fileNameOf(file, "setInterval"), fileNameOf(file, "setTimeout")]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoImpliedEval, [Name, Name, Name]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const execScript = cx.state[0];
    const name = callee.asIdent();
    const calleeName = callee.memberName();
    const obj = callee.object();
    let isExecScript: boolean;
    if (name !== null) {
      if (!(name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2])) || !isGlobalReference(callee)) return;
      isExecScript = name.eq2(execScript);
    } else if (name === null && calleeName !== null && obj !== null) {
      const calleeNameName = calleeName.name;
      if (!(calleeNameName.eq2(cx.state[0]) || calleeNameName.eq2(cx.state[1]) || calleeNameName.eq2(cx.state[2])) || !isGlobalObject(obj))
        return;
      isExecScript = calleeName.name.eq2(execScript);
    } else if (name === null && calleeName === null && obj !== null) {
      const cow = getStaticPropertyName(callee);
      if (cow !== null && isEvalLike(cowDeref_U8s(cow)) && isGlobalObject(obj)) isExecScript = isText(cowDeref_U8s(cow), "execScript");
      else return;
    } else {
      return;
    }
    const first = call.args().first(Expr);
    if (first === null) return;
    const isString =
      isEvaluatedString(first) ||
      isSomeAnd(getStaticValue(first, fileScope(cx.base.file)), staticValue => staticValue.kind === StaticValueKind.String);
    if (isString) {
      cx.report(e, isExecScript ? EXEC_SCRIPT : IMPLIED_EVAL)
        .unlessClaimed(e)
        .drop();
    }
  }
}

const IMPLIED_EVAL: Message = Message.new("impliedEval", "Implied eval. Consider passing a function instead of a string.");
const EXEC_SCRIPT: Message = Message.new("execScript", "Implied eval. Do not use execScript().");
const GLOBAL_CANDIDATES: [string, string, string, string] = ["global", "window", "globalThis", "self"];

/** ESLint's `EVAL_LIKE_FUNC_PATTERN`. */
function isEvalLike(name: Bytes): boolean {
  "use inline";
  if (isText(name, "setInterval") || isText(name, "setTimeout") || isText(name, "execScript")) return true;
  return false;
}

/** ESLint's `isEvaluatedString`. */
function isEvaluatedString(e: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(e);
  while (pending.length > 0) {
    const operand = pending.pop();
    const kind = operand.kind();
    if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Template) return true;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) pending.pushAll(kind.left, kind.right);
  }
  return false;
}

/** True if `object` is a global object: `window`, `window.window`, `window["window"].window`, .. */
function isGlobalObject(object: Expr): boolean {
  let root = object;
  for (;;) {
    const inner = memberObject(root);
    if (inner === null) break;
    root = inner;
  }
  let name: string | null = null;
  for (const item of [GLOBAL_CANDIDATES[0], GLOBAL_CANDIDATES[1], GLOBAL_CANDIDATES[2], GLOBAL_CANDIDATES[3]] as const) {
    if (root.isIdent(item)) {
      name = item;
      break;
    }
  }
  if (name === null) return false;
  let at = object;
  for (;;) {
    const inner = memberObject(at);
    if (inner === null) break;
    if (!isSpecificMemberAccess(at, null, name)) return false;
    at = inner;
  }
  return isGlobalReference(root);
}
