"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { calleeName, isGlobalReference } from "../../oxlint/ast-util.ts";
import { isListed, listOption } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { SET_TIMEOUT_BIT } from "../../tables.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const ABORT_BIT: u32 = bitOfName("abort");

/**
 * Prefer `AbortSignal.timeout()` to an `AbortController` that only a timer aborts and whose signal is its only other
 * use.
 */
export class PreferTimeoutSignal implements Value {
  constructor(readonly factories: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "prefer-timeout-signal", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  makesController(e: Expr): boolean {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.New) {
      const it = kind.value;
      return it.callee().isIdent("AbortController") && isGlobalReference(it.callee());
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const name = calleeName(call);
      return name !== null && isListed(this.factories, name.bytes());
    }
    return false;
  }

  static new(options: Lasting<Json[]>): PreferTimeoutSignal {
    return new PreferTimeoutSignal(listOption(options, "factories", []));
  }

  start(file: File): true | null {
    if (!mentionsBit(file, SET_TIMEOUT_BIT) || !mentionsBit(file, ABORT_BIT)) return null;
    return true;
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<PreferTimeoutSignal>>): void {
    const init = declaration.init();
    if (!(init !== null && this.makesController(init))) return;
    const symbol = declaration.pat().symbol();
    if (symbol === null) return;
    let signals: i32 = 0;
    let timers: i32 = 0;
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    for (const item of all) {
      const reference = new Reference(symbol.file, list[item]);
      if (reference.isInit()) continue;
      const identifier = reference.expr();
      switch (identifier !== null ? useOf(identifier) : Use.Other) {
        case Use.Signal:
          signals = (signals + 1) | 0;
          break;
        case Use.AbortedByTimer:
          timers = (timers + 1) | 0;
          break;
        default:
          return;
      }
    }
    if (signals > 0 && timers === 1) cx.report(init, ONLY_A_TIMER).drop();
  }
}

const ONLY_A_TIMER: Message = Message.new("onlyATimer", "Only a timer aborts this controller. Use `AbortSignal.timeout(ms)` instead.");

/** True if the call `e` is the whole body of the callback passed to the global `setTimeout()`. */
function isWholeTimerCallback(e: Expr): boolean {
  const parent = e.parent();
  let func: Func;
  if (parent.kind === NodeKind.Func) {
    func = parent.value;
  } else if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr) {
    const statement = parent.value;
    const statementParent = statement.parent();
    if (statementParent.kind !== NodeKind.Func) return false;
    const statementParentFunc = statementParent.value;
    const bodyStatements = statementParentFunc.bodyStatements();
    if (bodyStatements === null || bodyStatements.getLen(Stmt) !== 1) return false;
    func = statementParentFunc;
  } else {
    return false;
  }
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const callback = owner.value;
  const expr = nodeAsExpr(callback.parent());
  const timer = expr !== null ? expr.asCall() : null;
  let isEmpty = func.params().isEmpty(Param);
  if (isEmpty) {
    if (timer !== null) {
      const callee = timer.callee();
      const args = timer.args().first(Expr);
      isEmpty = args !== null && args.eq2(callback) && callee.isIdent("setTimeout") && isGlobalReference(callee);
    } else {
      isEmpty = false;
    }
  }
  return isEmpty;
}

/** How one reference to a controller uses it. */
const enum Use {
  Signal,
  AbortedByTimer,
  Other,
}

function useOf(identifier: Expr): Use {
  const parent = identifier.parent();
  if (parent.kind !== NodeKind.Expr) return Use.Other;
  const member = parent.value;
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot && kind.name.name.is("signal")) return Use.Signal;
  if (kind.kind === ExprKindTag.Dot && kind.name.name.is("abort")) {
    const call = nodeAsExpr(member.parent());
    if (call !== null) {
      const it = call.asCall();
      if (it !== null && it.callee().eq2(member) && it.args().isEmpty(Expr) && isWholeTimerCallback(call)) return Use.AbortedByTimer;
    }
    return Use.Other;
  }
  return Use.Other;
}
