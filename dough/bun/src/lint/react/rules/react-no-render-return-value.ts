"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { u64 } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asObjectProperty, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { isJsx } from "../react.ts";
import { RENDER_BIT_2 } from "./tables.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { ULTIMATE_LATEST_SEMVER, getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const RENDER_BIT: u32 = bitOfName("#render");
const REACT_DOM_OR_REACT_BITS: Lasting<u32[]> = bitsOfNames(["ReactDOM", "React"]);

/** Disallow usage of the return value of ReactDOM.render */
export class NoRenderReturnValue implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-render-return-value", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoRenderReturnValue {
    return new NoRenderReturnValue();
  }

  start(file: File): State | null {
    const isOxlint = file.language.isOxlint;
    // oxlint skips files that can't contain JSX. upstream treats a private name like the plain name.
    const isCandidate = !isOxlint || isJsx(file);
    const isMentioned = mentionsBit(file, RENDER_BIT_2) || (!isOxlint && mentionsBit(file, RENDER_BIT));
    if (!isCandidate || !isMentioned || !REACT_DOM_OR_REACT_BITS.some(x => mentionsBit(file, x))) return null;
    // oxlint doesn't check the React version.
    const version = isOxlint ? ULTIMATE_LATEST_SEMVER : getReactVersionFromContext(file);
    const objectNames = calleeObjectNames(version);
    return bitsOfNames(objectNames).some(x => mentionsBit(file, x)) ? new State(objectNames, AncestorMemo.default()) : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRenderReturnValue, State>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST has a node for parentheses.
    const it = e.callee();
    if (!(it !== null && !(it.isChainRoot() || (isOxlint && it.isParenthesized())))) return;
    const it2 = it.object();
    if (!(it2 !== null && !(it2.isChainRoot() || (isOxlint && it2.isParenthesized())))) return;
    const name = it2.asIdent();
    if (!(name !== null && name.isAny(cx.state.calleeObjectNames))) return;
    // oxlint accepts `["render"]` and its span ends at the name. upstream accepts `[render]` and `.#render`.
    let calleeSpan: Span | null;
    if (isOxlint) {
      const propertyInfo = staticPropertyInfo(it);
      const span = propertyInfo !== null && propertyInfo[1].is("render") ? propertyInfo : null;
      calleeSpan = span !== null ? it2.span().to(span[0]) : null;
    } else {
      calleeSpan = isMemberCalled(it, "render") ? it.span() : null;
    }
    if (calleeSpan === null) return;
    const parent = e.parent();
    const isChildOfParent = !(e.isChainRoot() || (isOxlint && e.isParenthesized()));
    let isUsed: boolean;
    switch (parent.kind) {
      case NodeKind.VarDecl:
        isUsed = true;
        break;
      case NodeKind.Prop:
        isUsed = asObjectProperty(parent) !== null;
        break;
      case NodeKind.PatProp: {
        const property = parent.value;
        // The key of a `Property` in a pattern, which is a different node type for oxlint.
        isUsed = !isOxlint && property.default()?.eq2(e) !== true;
        break;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        isUsed = statement.tag() === StmtTag.Return;
        break;
      }
      case NodeKind.Expr: {
        const assignment = parent.value;
        isUsed = assignment.tag() === ExprTag.Assign && !assignment.isAssignmentTarget();
        break;
      }
      case NodeKind.Func:
        isUsed = parent.value.isArrow();
        break;
      default:
        isUsed = false;
    }
    if (isChildOfParent && isUsed) {
      cx.report(calleeSpan, isOxlint ? OXLINT : NO_RETURN_VALUE)
        .listenedOn(e)
        .data("node", name)
        .drop();
    }
    if (!isOxlint) return;
    // oxlint reports it a second time if the parent's scope belongs to an arrow function with an expression body. A
    // function or class isn't in its own scope.
    const from: Node =
      (parent.kind === NodeKind.Func || parent.kind === NodeKind.Class) && isChildOfParent ? parent : { kind: NodeKind.Expr, value: e };
    if (
      cx.state.isInExpressionArrow.find(from, (given, parent) => {
        const x =
          parent.kind === NodeKind.Func
            ? parent.value.isArrow() && parent.value.body().kind === FnBodyKind.Expr
            : parent.kind === NodeKind.Class
              ? false
              : null;
        return x;
      }) === true
    ) {
      cx.report(calleeSpan, OXLINT).drop();
    }
  }
}

const NO_RETURN_VALUE: Message = Message.new("noReturnValue", "Do not depend on the return value from {{node}}.render");
const OXLINT: Message = Message.new("", "Do not depend on the return value from `ReactDOM.render`.");

export class State implements Value {
  constructor(
    readonly calleeObjectNames: Lasting<string[]>,
    /** Caches whether the innermost enclosing function or class is an arrow function with an expression body. */
    readonly isInExpressionArrow: Pinned<AncestorMemo<boolean>>,
  ) {}
}

/** upstream's `calleeObjectName` */
function calleeObjectNames(version: [u64, u64, u64]): Lasting<string[]> {
  const bound: [u64, u64, u64] = [0n, 14n, 0n];
  const x = version[0];
  const boundX = bound[0];
  const versionX = version[1];
  const x2 = bound[1];
  const x3 = version[2];
  const x4 = bound[2];
  const bound2: [u64, u64, u64] = [0n, 15n, 0n];
  const x5 = version[0];
  const x6 = bound2[0];
  const x7 = version[1];
  const x8 = bound2[1];
  const x9 = version[2];
  const x10 = bound2[2];
  if ((orderOf(x, boundX) || orderOf(versionX, x2) || orderOf(x3, x4)) >= 0 && (orderOf(x5, x6) || orderOf(x7, x8) || orderOf(x9, x10)) < 0)
    return ["React", "ReactDOM"];
  const bound3: [u64, u64, u64] = [0n, 13n, 0n];
  const x11 = version[0];
  const x12 = bound3[0];
  const x13 = version[1];
  const x14 = bound3[1];
  const x15 = version[2];
  const x16 = bound3[2];
  const bound4: [u64, u64, u64] = [0n, 14n, 0n];
  const x17 = version[0];
  const x18 = bound4[0];
  const x19 = version[1];
  const x20 = bound4[1];
  const x21 = version[2];
  const x22 = bound4[2];
  if (
    (orderOf(x11, x12) || orderOf(x13, x14) || orderOf(x15, x16)) >= 0 &&
    (orderOf(x17, x18) || orderOf(x19, x20) || orderOf(x21, x22)) < 0
  )
    return ["React"];
  return ["ReactDOM"];
}
