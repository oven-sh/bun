"use on demand";
"use among threads";
import { type Bytes, bytesNear, endsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow synchronous methods. */
export class NoSync implements Value {
  constructor(
    readonly allowAtRootLevel: boolean,
    readonly ignores: Pinned<HashSet<Bytes, typeof OfBytes2>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-sync", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoSync {
    const options2 = optionsObject(options, 0);
    const allowAtRootLevel = objectBoolOr(options2, "allowAtRootLevel", false);
    const all = objectStrings(options2, "ignores").all();
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes2>(OfBytes2));
    for (const item of all) {
      const value = bytesNear(item);
      set.insert(value);
    }
    return new NoSync(allowAtRootLevel, set);
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoSync, Pinned<AncestorMemo<true>>>>): void {
    const callee = e.callee();
    const propertyName = callee !== null ? getSyncPropertyName(callee) : null;
    if (propertyName === null) return;
    const value = propertyName.bytes();
    if (
      this.ignores.has(value) ||
      (this.allowAtRootLevel &&
        cx.state.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
          return parent.kind === NodeKind.Func && parent.value.kind() !== FnKind.StaticBlock ? true : null;
        }) === null)
    ) {
      return;
    }
    cx.report(e, NO_SYNC).data("property_name", propertyName).drop();
  }
}

const NO_SYNC: Message = Message.new("", "Unexpected sync method: '{{property_name}}'.");

/** Returns the last name in `a.b.c` that ends in `Sync`. */
function getSyncPropertyName(callee: Expr): Name | null {
  let at = getInnerExpression(callee);
  for (;;) {
    const name = at.asIdent();
    if (name !== null) return endsWithText(name.bytes(), "Sync") ? name : null;
    if (at.isPrivateMember() || at.isChainRoot()) return null;
    const atName = staticPropertyName(at);
    if (atName !== null && endsWithText(atName.bytes(), "Sync")) return atName;
    const atObject = at.object();
    if (atObject === null) return null;
    at = getInnerExpression(atObject);
  }
}
