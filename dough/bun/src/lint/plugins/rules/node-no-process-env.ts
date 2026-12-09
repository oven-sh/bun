"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression, isGlobalReference, staticPropertyName } from "../../oxlint/ast-util.ts";
import { ENV_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROCESS_BIT } from "../../tables.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows use of `process.env`. */
export class NoProcessEnv implements Value {
  constructor(readonly allowedVariables: Pinned<HashSet<Bytes, typeof OfBytes2>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-process-env", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["env"]).withExprs([ExprTag.Index]);
  }

  static new(options: Lasting<Json[]>): NoProcessEnv {
    const allowed = pinned(objectStrings(optionsObject(options, 0), "allowedVariables"));
    const all = allowed.all();
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes2>(OfBytes2));
    for (const item of all) {
      const value = bytesNear(item);
      set.insert(value);
    }
    return new NoProcessEnv(set);
  }

  start(file: File): true | null {
    if (!mentionsBit(file, PROCESS_BIT) || !mentionsBit(file, ENV_BIT)) return null;
    return true;
  }

  onExpr(member: Expr, cx: Pinned<Cx<NoProcessEnv>>): void {
    let is = staticPropertyName(member)?.is("env") !== true;
    if (!is) {
      const memberObject = member.object();
      const it = memberObject !== null ? getInnerExpression(memberObject) : null;
      is = !(it !== null && it.isIdent("process") && isGlobalReference(it));
    }
    if (is || member.isJsxTagName() || member.isInTypeQuery()) return;
    // `process.env.ALLOWED`
    const parent = member.parent();
    const variable =
      parent.kind === NodeKind.Expr && parent.value.object()?.eq2(member) === true && !member.isParenthesized() && !member.isChainRoot()
        ? staticPropertyName(parent.value)
        : null;
    let holds: boolean;
    if (variable !== null) {
      const value = variable.bytes();
      holds = this.allowedVariables.has(value);
    } else {
      holds = false;
    }
    if (!holds) cx.report(member, NO_PROCESS_ENV).drop();
  }
}

const NO_PROCESS_ENV: Message = Message.new("", "Disallowed usage of `process.env`.");
