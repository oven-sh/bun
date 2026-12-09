"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { nodeAncestors, nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { getInnerExpression, isGlobalTurnedOff, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isAssignmentTarget } from "../../oxlint/import.ts";
import { assignsToGlobalModuleExports, isGlobalExportsAssignmentTarget } from "../oxlint/node.ts";
import { EXPORTS_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce either `module.exports` or `exports`. */
export class ExportsStyle implements Value {
  constructor(
    /** True for `"exports"`, false for `"module.exports"`. */
    readonly prefersExports: boolean,
    readonly allowBatchAssign: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "exports-style", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): ExportsStyle {
    "use inline";
    return new ExportsStyle(optionsStr(options, 0) === "exports", objectBoolOr(optionsObject(options, 1), "allowBatchAssign", false));
  }

  start(file: File): Pinned<AncestorMemo<boolean>> | null {
    return mentionsBit(file, EXPORTS_BIT) ? AncestorMemo.default<boolean>() : null;
  }

  finish(cx: Pinned<Cx<ExportsStyle, Pinned<AncestorMemo<boolean>>>>): void {
    "use inline";
    if (this.prefersExports) {
      this.checkModuleExportsReferences(cx);
      return;
    }
    this.checkExportsReferences(cx);
  }

  checkExportsReferences(cx: Pinned<Cx<ExportsStyle, Pinned<AncestorMemo<boolean>>>>): void {
    const isOn = !isGlobalTurnedOff(cx.base.file, "exports");
    let references: Lasting<Reference[]> | null;
    if (isOn) {
      const all = referenceList(cx.base.file).unresolvedNamed(cx.base.file.atoms.intern(letters("exports")));
      const list = referenceList(cx.base.file).all.all();
      references = mappedList<u32, Reference>(all, item => new Reference(cx.base.file, list[item])).all();
    } else {
      references = null;
    }
    const all: Lasting<Lasting<Reference[]>[]> = references !== null ? [references] : [];
    let previous: Expr | null = null;
    for (const part of all) {
      for (const node of part) {
        const it = node.expr();
        if (it === null) continue;
        const old = previous;
        previous = it as Expr | null;
        if (!!(old !== null && old.eq2(it))) continue;
        if (!(
          this.allowBatchAssign && isSomeAnd(topAssignment(it, cx.state), topAssignment2 => assignmentChainHasModuleExports(topAssignment2))
        )) {
          cx.report(it, UNEXPECTED_EXPORTS).drop();
        }
      }
    }
  }

  checkModuleExportsReferences(cx: Pinned<Cx<ExportsStyle, Pinned<AncestorMemo<boolean>>>>): void {
    const isOn = !isGlobalTurnedOff(cx.base.file, "module");
    let references: Lasting<Reference[]> | null;
    if (isOn) {
      const all = referenceList(cx.base.file).unresolvedNamed(cx.base.file.atoms.intern(letters("module")));
      const list = referenceList(cx.base.file).all.all();
      references = mappedList<u32, Reference>(all, item => new Reference(cx.base.file, list[item])).all();
    } else {
      references = null;
    }
    const all: Lasting<Lasting<Reference[]>[]> = references !== null ? [references] : [];
    let previous: Expr | null = null;
    for (const part of all) {
      for (const node of part) {
        const it = node.expr();
        if (it === null) continue;
        const old = previous;
        previous = it as Expr | null;
        if (!!(old !== null && old.eq2(it))) continue;
        // `(module as any).exports`
        const iterator = nodeAncestors({ kind: NodeKind.Expr, value: it });
        const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: it }));
        let found: Node | null = null;
        for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
          if (it.kind === NodeKind.Expr) {
            switch (it.value.tag()) {
              case ExprTag.As:
              case ExprTag.AsConst:
              case ExprTag.Satisfies:
              case ExprTag.NonNull:
              case ExprTag.Instantiation:
                continue;
            }
          }
          found = it;
          break;
        }
        if (!(found !== null && found.kind === NodeKind.Expr)) continue;
        const member = found.value;
        const memberObject = member.object();
        const expr = memberObject !== null ? getInnerExpression(memberObject) : null;
        const holds = expr !== null && expr.eq2(it) && staticPropertyName(member)?.is("exports") === true;
        if (
          holds &&
          !(
            this.allowBatchAssign && isSomeAnd(topAssignment(member, cx.state), topAssignment2 => assignmentChainHasExports(topAssignment2))
          )
        ) {
          cx.report(member, UNEXPECTED_MODULE_EXPORTS).drop();
        }
      }
    }
    const isOn2 = !isGlobalTurnedOff(cx.base.file, "exports");
    let references2: Lasting<Reference[]> | null;
    if (isOn2) {
      const unresolvedNamed = referenceList(cx.base.file).unresolvedNamed(cx.base.file.atoms.intern(letters("exports")));
      const list = referenceList(cx.base.file).all.all();
      references2 = mappedList<u32, Reference>(unresolvedNamed, item => new Reference(cx.base.file, list[item])).all();
    } else {
      references2 = null;
    }
    const references3: Lasting<Lasting<Reference[]>[]> = references2 !== null ? [references2] : [];
    let previous2: Expr | null = null;
    for (const part of references3) {
      for (const node of part) {
        const it = node.expr();
        if (it === null) continue;
        const old = previous2;
        previous2 = it as Expr | null;
        if (!!(old !== null && old.eq2(it))) continue;
        const assignment = assignmentTo(it, cx.state);
        if (assignment !== null && !(this.allowBatchAssign && assignmentChainHasModuleExports(outermostAssignment(assignment)))) {
          cx.report(it, UNEXPECTED_ASSIGNMENT).drop();
        }
      }
    }
  }
}

const UNEXPECTED_EXPORTS: Message = Message.new("", "Unexpected access to `exports`.");
const UNEXPECTED_MODULE_EXPORTS: Message = Message.new("", "Unexpected access to `module.exports`.");
const UNEXPECTED_ASSIGNMENT: Message = Message.new("", "Unexpected assignment to `exports`.");

/** Returns the assignment whose left side is `node`. */
function assignmentTo(node: Expr, memo: Pinned<AncestorMemo<boolean>>): Expr | null {
  const it = nodeAsExpr(node.parent());
  const expr =
    it !== null ? (it.tag() === ExprTag.Assign && it.left()?.eq2(node) === true && !isAssignmentTarget(it, memo) ? it : null) : null;
  return expr;
}

/** `a = b = c` is `a = (b = c)`. Returns the outermost `a = ..` that contains the assignment. */
function outermostAssignment(assignment: Expr): Expr {
  let at = assignment;
  while (!at.isParenthesized()) {
    const parent = nodeAsExpr(at.parent());
    if (!(parent !== null && parent.tag() === ExprTag.Assign)) break;
    at = parent;
  }
  return at;
}

/**
 * `node`: `exports` or `module.exports`. If it or one of its properties is assigned to, returns the outermost of those
 * assignments.
 */
function topAssignment(node: Expr, memo: Pinned<AncestorMemo<boolean>>): Expr | null {
  let at = node;
  while (!at.isParenthesized() && !at.isChainRoot()) {
    const expr = nodeAsExpr(at.parent());
    const member = expr !== null ? (expr.object()?.eq2(at) === true ? expr : null) : null;
    if (member === null) break;
    at = member;
  }
  const assignment = assignmentTo(at, memo);
  return assignment !== null ? outermostAssignment(assignment) : null;
}

function assignmentChainHas(topAssignment: Expr, predicate: (a: Expr) => boolean): boolean {
  let at = topAssignment;
  for (;;) {
    if (predicate(at)) return true;
    const it = at.right();
    if (it !== null && it.tag() === ExprTag.Assign && !it.isParenthesized()) at = it;
    else return false;
  }
}

function assignmentChainHasExports(topAssignment: Expr): boolean {
  return assignmentChainHas(topAssignment, it => {
    const node = it.left();
    return node !== null && isGlobalExportsAssignmentTarget(node);
  });
}

function assignmentChainHasModuleExports(topAssignment: Expr): boolean {
  "use inline";
  return assignmentChainHas(topAssignment, assignsToGlobalModuleExports);
}
