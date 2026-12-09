"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ScopeKind, nodeScope } from "../../semantic/index.ts";
import { findName, mentionsBit } from "../../source.ts";
import { getStaticPropertyName } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const PROHIBITED: [string, string, string] = ["alert", "confirm", "prompt"];
const ON_TABLE_2: Lasting<string[]> = [PROHIBITED[0], PROHIBITED[1], PROHIBITED[2]];
const ON_TABLE_2_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_2);

/** Disallow the use of `alert`, `confirm`, and `prompt`. */
export class NoAlert implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-alert", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_ALERT_ON;
  }

  static new(given: Lasting<Json[]>): NoAlert {
    return new NoAlert();
  }

  narrow(file: File): On {
    if (ON_TABLE_2_BITS.some(x => mentionsBit(file, x))) return NO_ALERT_ON.copy();
    return On.new();
  }

  start(file: File): [Name | null, Name | null, Name | null] | null {
    const mentioned = findName(file, PROHIBITED[0]);
    const mentioned2 = findName(file, PROHIBITED[1]);
    const mentioned3 = findName(file, PROHIBITED[2]);
    const all: Lasting<(Name | null)[]> = [mentioned, mentioned2, mentioned3];
    return all.some(x => x !== null) ? [mentioned, mentioned2, mentioned3] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAlert, [Name | null, Name | null, Name | null]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const tag = callee.tag();
    let name: Name | null;
    switch (tag) {
      case ExprTag.Ident:
        name = callee.asIdent();
        break;
      case ExprTag.Dot: {
        const memberName = callee.memberName();
        name = memberName !== null ? memberName.name : null;
        break;
      }
      case ExprTag.Index:
        name = null;
        break;
      default:
        return;
    }
    if (name !== null) {
      const name2 = cx.state[0];
      const name3 = cx.state[1];
      const name4 = cx.state[2];
      if (!(
        (name === null || name2 === null ? name === null && name2 === null : name.eq2(name2)) ||
        (name === null || name3 === null ? name === null && name3 === null : name.eq2(name3)) ||
        (name === null || name4 === null ? name === null && name4 === null : name.eq2(name4))
      ))
        return;
    }
    // oxlint reports at the callee.
    const reportSpan = cx.base.file.language.isOxlint ? callee.span() : e.span();
    const kind = callee.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (!isShadowed(callee)) {
        cx.report(reportSpan, UNEXPECTED).data("name", name).drop();
        return;
      }
      return;
    }
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const obj = kind.obj;
      const name = getStaticPropertyName(callee);
      if (name !== null && isProhibitedIdentifier(cowDeref_U8s(name)) && isGlobalThisReferenceOrGlobalWindow(e, obj)) {
        cx.report(reportSpan, UNEXPECTED).data("name", name).drop();
      }
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected {{name}}.");

function isProhibitedIdentifier(name: Bytes): boolean {
  return ON_TABLE_2.some(x => isText(name, x));
}

/** True if something in the file declares what the identifier refers to. */
function isShadowed(identifier: Expr): boolean {
  "use inline";
  const reference = identifier.reference();
  return reference !== null && reference.symbol() !== null;
}

/** True if `object`, which is in `call`, is `this` in the global scope, `window` or `globalThis`. */
function isGlobalThisReferenceOrGlobalWindow(call: Expr, object: Expr): boolean {
  const kind = object.kind();
  switch (kind.kind) {
    case ExprKindTag.This:
      if (call.file.language.isOxlint) {
        // oxc has a single top-level scope per file, whether it's a script or a module.
        const kind = nodeScope({ kind: NodeKind.Expr, value: call }).kind();
        if (kind === ScopeKind.Global || kind === ScopeKind.Module) return true;
        return false;
      }
      return nodeScope({ kind: NodeKind.Expr, value: call }).kind() === ScopeKind.Global;
    case ExprKindTag.Ident: {
      const name = kind.value;
      const bytes = name.bytes();
      if (isText(bytes, "window")) return !isShadowed(object);
      if (isText(bytes, "globalThis")) return !isShadowed(object) && global(object.file, letters("globalThis")) !== null;
      return false;
    }
    default:
      return false;
  }
}

const NO_ALERT_ON: Pinned<On> = On.new().callsNamed(ON_TABLE_2);
