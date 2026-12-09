"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { withoutPrefix } from "../../../bun-core/string/immutable.ts";
import { Func, type Key } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeParent } from "../../ast/node.ts";
import { PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow recursive access to `this` within getters and setters. */
export class NoAccessorRecursion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-accessor-recursion", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.This]);
  }

  static new(given: Lasting<Json[]>): NoAccessorRecursion {
    return new NoAccessorRecursion();
  }

  start(file: File): Pinned<State> | null {
    const state = pinned(State.default());
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      const kind = it.kind();
      if (!(kind === FnKind.Getter || kind === FnKind.Setter)) continue;
      const key = keyOf(it);
      if (key === null) continue;
      state.hasPrivateAccessor ||= key.isPrivate();
      state.keys.extend2(key.getName());
    }
    return state.keys.all.length !== 0 ? state : null;
  }

  onExpr(this_: Expr, cx: Pinned<Cx<NoAccessorRecursion, Pinned<State>>>): void {
    unicornNoAccessorRecursionCheck(this, this_, cx);
  }
}

const NO_ACCESSOR_RECURSION: Message = Message.new("", "Disallow recursive access to `this` within {{kind}}.");

export class State implements Value {
  constructor(
    /** Maps a node to the function that a `this` there belongs to. `Some(None)` means it belongs to a class. */
    readonly functions: Inline<Pinned<AncestorMemo<Func | null, Func | null | undefined>>>,
    /** The accessors' names. */
    readonly keys: Inline<Pinned<HashSet<Name, typeof OfNameName>>>,
    /** `get #a() {}`, which is compared without the `#`. */
    public hasPrivateAccessor: boolean,
  ) {}

  moved(): State {
    return new State(this.functions.moved(), this.keys.moved(), this.hasPrivateAccessor);
  }

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), HashSet.default2(OfNameName), false);
  }
}

function keyOf(accessor: Func): Key | null {
  const owner = accessor.owner();
  let key: Key | null;
  if (owner.kind === NodeKind.Member) {
    key = owner.value.key();
  } else if (owner.kind === NodeKind.Expr) {
    const function_ = owner.value;
    const parent = function_.parent();
    if (parent.kind === NodeKind.Prop) key = parent.value.key();
    else key = null;
  } else {
    key = null;
  }
  return key !== null && !key.isComputed() ? key : null;
}

function unicornNoAccessorRecursionCheck(
  given: NoAccessorRecursion,
  this_: Expr,
  cx: Pinned<Cx<NoAccessorRecursion, Pinned<State>>>,
): void {
  const target = this_.parent();
  if (target.kind === NodeKind.Expr && target.value.object()?.eq2(this_) === true && !target.value.isJsxTagName()) {
    const member = target.value;
    let hasPrivateAccessor = !cx.state.hasPrivateAccessor;
    if (hasPrivateAccessor) {
      const memberName = member.memberName();
      if (memberName !== null) {
        hasPrivateAccessor = !cx.state.keys.has(memberName.name);
      } else {
        hasPrivateAccessor = false;
      }
    }
    if (hasPrivateAccessor) return;
  } else if (target.kind !== NodeKind.VarDecl || target.value.pat().tag() !== PatTag.Object) return;
  const nearestFunction = cx.state.functions.find_2({ kind: NodeKind.Expr, value: this_ }, (given, parent) => {
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      if (!func.isArrow() && func.kind() !== FnKind.StaticBlock) return func;
    }
    if (parent.kind === NodeKind.Class) return null;
    return undefined;
  });
  if (!(nearestFunction !== undefined && nearestFunction !== null)) return;
  const kind = nearestFunction.kind();
  if (!(kind === FnKind.Getter || kind === FnKind.Setter)) return;
  const key = keyOf(nearestFunction);
  if (key === null) return;
  const name = key.getName();
  const keyName = name !== null ? name.bytes() : null;
  if (keyName === null) return;
  const keyName2 = key.isPrivate() ? withoutPrefix(keyName, letters("#")) : keyName;
  if (target.kind === NodeKind.VarDecl) {
    const declarator = target.value;
    const kind = declarator.pat().kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      const found = properties.some(PatProp, it => {
        const key = it.key();
        const name = key !== null ? key.getName() : null;
        return name !== null && isSame(name.bytes(), keyName2);
      });
      if (found) {
        cx.report(declarator, NO_ACCESSOR_RECURSION).data("kind", "getters").data("method_kind", "get").drop();
        return;
      }
    }
    return;
  }
  if (target.kind === NodeKind.Expr) {
    const member = target.value;
    const isPrivateMember = member.isPrivateMember();
    const isSameKey = isPrivateMember
      ? key.isPrivate() && isSomeAnd(member.memberName(), memberName => isSame(withoutPrefix(memberName.bytes(), letters("#")), keyName2))
      : isSomeAnd(staticPropertyName(member), staticPropertyName2 => isSame(staticPropertyName2.bytes(), keyName2));
    if (!isSameKey) return;
    if (nearestFunction.kind() === FnKind.Getter) {
      cx.report(member, NO_ACCESSOR_RECURSION).data("kind", "getters").data("method_kind", "get").drop();
      return;
    }
    if (isPropertyWrite(member)) cx.report(member, NO_ACCESSOR_RECURSION).data("kind", "setters").data("method_kind", "set").drop();
  }
}

/**
 * `this.bar = 1`, `++this.bar`, and anything at most three levels below a destructuring assignment: `[this.bar] = a`,
 * but also `[a = this.bar] = b`.
 */
function isPropertyWrite(member: Expr): boolean {
  const memberParent = member.parent();
  if (memberParent.kind === NodeKind.Expr) {
    const parent = memberParent.value;
    const kind = parent.kind();
    if (
      kind.kind === ExprKindTag.Unary &&
      (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
    )
      return true;
    if (kind.kind === ExprKindTag.Assign && kind.target.eq2(member)) return true;
  }
  const child: Node = { kind: NodeKind.Expr, value: member } as Node;
  let node = child;
  let levels: usize = 0;
  for (;;) {
    const parent = nodeParent(node);
    let x: usize;
    if (parent.kind === NodeKind.Func && parent.value.bodySpan() === null) {
      // A function and its expression body count as one level.
      x = 0;
    } else if (node.kind === NodeKind.Expr && node.value.isParenthesized()) {
      const rest = node.value.parens();
      x = rest.length + 1;
    } else {
      x = 1;
    }
    levels += x;
    let isPattern: boolean;
    switch (parent.kind) {
      case NodeKind.File:
        return false;
      case NodeKind.Expr: {
        const e = parent.value;
        const tag = e.tag();
        isPattern = (tag === ExprTag.Array || tag === ExprTag.Object || tag === ExprTag.Assign) && e.isAssignmentTarget();
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        const propParent = prop.parent();
        if (propParent.kind === NodeKind.Expr && propParent.value.isAssignmentTarget()) isPattern = true;
        else isPattern = false;
        break;
      }
      default:
        isPattern = false;
    }
    if (levels > 3 || isPattern) return levels <= 3;
    node = parent as Node;
  }
}
