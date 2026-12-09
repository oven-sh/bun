"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeEq } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow control flow statements in `finally` blocks. */
export class NoUnsafeFinally implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unsafe-finally", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Return, StmtTag.Throw, StmtTag.Break, StmtTag.Continue]).finish();
  }

  static new(given: Lasting<Json[]>): NoUnsafeFinally {
    return new NoUnsafeFinally();
  }

  start(file: File): Pinned<State> | null {
    return file.stmtsOf(StmtTag.Try).some(x => {
      const it = Stmt.fromRaw(file, x);
      const try2 = it.asTry();
      return try2 !== null && try2[3] !== null;
    })
      ? State.default()
      : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnsafeFinally, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const kind = statement.kind();
    let label: Name | null;
    let stopsAtLoops: boolean;
    let stopsAtSwitch: boolean;
    let exited: Pinned<AncestorMemo<Span | null, Span | null | undefined>>;
    matched: {
      let label2: Name | null;
      switch (kind.kind) {
        case StmtKindTag.Break: {
          if (kind.value === null) {
            label = null;
            stopsAtLoops = true;
            stopsAtSwitch = true;
            exited = cx.state.exitedByBreak;
            break matched;
          }
          const label3: Name | null = kind.value;
          label2 = label3;
          break;
        }
        case StmtKindTag.Continue: {
          const label3 = kind.value;
          if (isOxlint) {
            // For oxlint a `continue` stops at the nearest loop, whatever its label is.
            label = label3;
            stopsAtLoops = true;
            stopsAtSwitch = false;
            exited = cx.state.exitedByContinue;
            break matched;
          }
          if (kind.value === null) {
            label = null;
            stopsAtLoops = true;
            stopsAtSwitch = false;
            exited = cx.state.exitedByContinue;
            break matched;
          }
          const label4: Name | null = kind.value;
          label2 = label4;
          break;
        }
        default:
          label = null;
          stopsAtLoops = false;
          stopsAtSwitch = false;
          exited = cx.state.exited;
          break matched;
      }
      label = label2;
      stopsAtLoops = false;
      stopsAtSwitch = false;
      exited = cx.state.exited;
    }
    const stopsAtLoops2 = stopsAtLoops;
    const stopsAtSwitch2 = stopsAtSwitch;
    const finalizer = exited.find_2({ kind: NodeKind.Stmt, value: statement }, (at, parent) =>
      exitedFinalizer(at, parent, stopsAtLoops2, stopsAtSwitch2),
    );
    const finalizer2 = finalizer !== undefined ? finalizer : null;
    if (finalizer2 === null) return;
    if (finalizer2 !== null && label === null) {
      report(statement, cx);
      return;
    }
    if (!(finalizer2 !== null && label !== null)) unreachable();
    cx.state.toLabels.push([statement, label, finalizer2]);
  }

  finish(cx: Pinned<Cx<NoUnsafeFinally, Pinned<State>>>): void {
    const jumps = pinned(cx.state.toLabels.taken());
    if (jumps.length === 0) return;
    sortSliceUnstableByKey<[Stmt, Name, Span], u32>(jumps.all(), it => it[0].span().start, u32Cmp);
    const all = cx.base.file.stmtsOf(StmtTag.Labeled);
    const labeled = pinned(new Vec<[Span, Name]>());
    for (const item of all) {
      const f = (it: Stmt): [Span, Name] | null => {
        const span = it.span();
        const labeled = it.asLabeled();
        if (labeled === null) return null;
        return [span, labeled[0]];
      };
      const span = f(Stmt.fromRaw(cx.base.file, item));
      if (span === null) continue;
      labeled.push(span);
    }
    sortSliceUnstableByKey<[Span, Name], u32>(labeled.all(), it => it[0].start, u32Cmp);
    // One pass over the labeled statements and the jumps, in source order. `enclosing` has the labeled statements
    // enclosing the current position, outermost first. `withLabel` has their start offsets, by label.
    const enclosing = pinned(new Vec<[Span, Name]>());
    const withLabel = pinned(HashMap.default2<Name, Pinned<Vec<u32>>, typeof OfNameName>(OfNameName));
    const spans = labeled.all();
    let rest = vecOf(spans).all();
    const stmts = jumps.all();
    for (const [jump, name, finalizer] of stmts) {
      const at = jump.span().start;
      for (;;) {
        const left = rest;
        let next: [Span, Name] | null;
        if (left.length > 0 && left[0][0].start <= at) {
          rest = subarray(left, 1);
          next = left[0];
        } else {
          next = null;
        }
        const position = next !== null ? next[0].start : at;
        while (enclosing.length > 0 && enclosing.room[enclosing.length - 1][0].end <= position) {
          const ended = enclosing.room[enclosing.length - 1][1];
          if (enclosing.length > 0) enclosing.pop();
          const same = withLabel.lookUp(ended);
          if (same !== undefined) {
            if (same.length > 0) same.pop();
          }
        }
        if (next === null) break;
        const [span, label] = next;
        enclosing.push([span, label]);
        const x = withLabel.getOrInsertWith(label, () => new Vec<u32>());
        x.push(span.start);
      }
      const value = withLabel.lookUp(name);
      let target: u32 | null;
      if (value !== undefined) {
        target = value.length > 0 ? value.room[value.length - 1] : null;
      } else {
        target = null;
      }
      if (target === null || target < finalizer.start) report(jump, cx);
    }
  }
}

const UNSAFE_USAGE: Message = Message.new("unsafeUsage", "Unsafe usage of {{nodeType}}.");

export class State implements Value {
  constructor(
    /** For a node: the first `finally` block that a `return`, a `throw` or a labeled jump at that node exits. */
    readonly exited: Inline<Pinned<AncestorMemo<Span | null, Span | null | undefined>>>,
    /** The same for a `break` without a label. */
    readonly exitedByBreak: Inline<Pinned<AncestorMemo<Span | null, Span | null | undefined>>>,
    /** The same for a `continue` without a label. */
    readonly exitedByContinue: Inline<Pinned<AncestorMemo<Span | null, Span | null | undefined>>>,
    /** The labeled jumps in a `finally` block, each with its label and the block. */
    readonly toLabels: Inline<Pinned<Vec<[Stmt, Name, Span]>>>,
  ) {}

  moved(): State {
    return new State(this.exited.moved(), this.exitedByBreak.moved(), this.exitedByContinue.moved(), this.toLabels.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* exited */ AncestorMemo.default(),
      /* exitedByBreak */ AncestorMemo.default(),
      /* exitedByContinue */ AncestorMemo.default(),
      /* toLabels */ new Vec<[Stmt, Name, Span]>(),
    );
  }
}

/**
 * One step of ESLint's `isInFinallyBlock`, from `at` up to `parent`. Returns the `finally` block being exited, or
 * `Some(None)` where the jump ends before it exits one.
 */
function exitedFinalizer(at: Node, parent: Node, stopsAtLoops: boolean, stopsAtSwitch: boolean): Span | null | undefined {
  switch (parent.kind) {
    case NodeKind.File:
    case NodeKind.Class:
      return null;
    case NodeKind.Func: {
      const func = parent.value;
      if (func.kind() !== FnKind.StaticBlock) return null;
      break;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const tag = parent2.tag();
      if (tag === StmtTag.Try) {
        const try2 = parent2.asTry();
        if (try2 !== null && try2[3] !== null) {
          const finalizer = try2[3];
          if (nodeEq({ kind: NodeKind.Stmt, value: finalizer }, at)) return finalizer.span();
        }
        return undefined;
      }
      if (tag === StmtTag.Switch && stopsAtSwitch) return null;
      if (stopsAtLoops && parent2.isLoop()) return null;
      return undefined;
    }
  }
  return undefined;
}

function report(statement: Stmt, cx: Pinned<Cx<NoUnsafeFinally, Pinned<State>>>): void {
  const tag = statement.tag();
  let nodeType: string;
  switch (tag) {
    case StmtTag.Return:
      nodeType = "ReturnStatement";
      break;
    case StmtTag.Throw:
      nodeType = "ThrowStatement";
      break;
    case StmtTag.Break:
      nodeType = "BreakStatement";
      break;
    default:
      nodeType = "ContinueStatement";
  }
  cx.report(statement, UNSAFE_USAGE).data("nodeType", nodeType).hint("Overrides what try and catch return or throw.").drop();
}
