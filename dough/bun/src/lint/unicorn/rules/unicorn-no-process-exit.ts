"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import { ImportSpec } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { body } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const WORKER_THREADS_ETC_BITS: Lasting<u32[]> = bitsOfNames(["worker_threads", "node:worker_threads"]);

/** Disallow all usage of `process.exit()`. */
export class NoProcessExit implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-process-exit", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["exit"]);
  }

  static new(given: Lasting<Json[]>): NoProcessExit {
    return new NoProcessExit();
  }

  start(file: File): Pinned<State> | null {
    // Skip files with a hashbang.
    const exit = findName(file, "exit");
    if (exit === null) return null;
    return findName(file, "process") !== null && !startsWithText(file.hir.text, "#!")
      ? new State(exit, AncestorMemo.default(), null)
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoProcessExit, Pinned<State>>>): void {
    const callee = e.callee();
    const ident = callee !== null ? callee.memberName() : null;
    if (ident !== null && !ident.name.eq2(cx.state.exit)) return;
    const call = e.asCall();
    if (!(call !== null && isMethodCall(call, ["process"], ["exit"], null, null))) return;
    const file = cx.base.file;
    if (cx.state.isWorkerThreadsImported === null) cx.state.isWorkerThreadsImported = isWorkerThreadsImported(file);
    if (
      !cx.state.isWorkerThreadsImported &&
      cx.state.processEventHandlers.find({ kind: NodeKind.Expr, value: e }, isProcessEventHandler) === null
    ) {
      cx.report(e, NO_PROCESS_EXIT).drop();
    }
  }
}

const NO_PROCESS_EXIT: Message = Message.new("", "Don't use `process.exit()`");

export class State implements Value {
  constructor(
    readonly exit: Name,
    /** Caches which nodes are in a call of `process.on()` or `process.once()`. */
    readonly processEventHandlers: Inline<Pinned<AncestorMemo<true>>>,
    public isWorkerThreadsImported: boolean | null,
  ) {}

  moved(): State {
    return new State(this.exit, this.processEventHandlers.moved(), this.isWorkerThreadsImported);
  }
}

function isProcessEventHandler(given: Node, parent: Node): true | null {
  const expr = nodeAsExpr(parent);
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  return isMethodCall(call, ["process"], ["on", "once"], 1, null) || null;
}

/** True if something is imported from it. `import "worker_threads"` doesn't count. */
function isWorkerThreadsImported(file: File): boolean {
  if (!WORKER_THREADS_ETC_BITS.some(x => mentionsBit(file, x))) return false;
  let found: boolean = false;
  for (const it of body(file).each(Stmt)) {
    const kind = it.kind();
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      if (
        import_.spec().isAny(["worker_threads", "node:worker_threads"]) &&
        (import_.default() !== null || import_.namespace() !== null || !import_.named().isEmpty(ImportSpec))
      ) {
        found = true;
        break;
      }
    }
  }
  return found;
}
