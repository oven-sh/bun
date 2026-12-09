"use on demand";
"use among threads";
import { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isInRootScope } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEFINE_OR_REQUIRE_BITS: Lasting<u32[]> = bitsOfNames(["define", "require"]);

/** Forbid AMD `require` and `define` calls. */
export class NoAmd implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-amd", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoAmd {
    return new NoAmd();
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    if (!DEFINE_OR_REQUIRE_BITS.some(x => mentionsBit(file, x))) return null;
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAmd, Pinned<AncestorMemo<true>>>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const modules = call.args().first(Expr);
    if (!(modules !== null && call.args().getLen(Expr) === 2 && modules.tag() === ExprTag.Array)) return;
    if (callee.asIdent()?.isAny(["define", "require"]) !== true) return;
    if (!cx.base.file.language.isOxlint) {
      if (nodeScope({ kind: NodeKind.Expr, value: e }).isTopLevelOfModule()) {
        cx.report(e, EXPECTED_IMPORTS).data("name", callee.text()).drop();
      }
      return;
    }
    // oxlint's AST keeps parentheses as nodes, every file has a single root scope, and it reports the callee.
    if (!callee.isParenthesized() && !modules.isParenthesized() && isInRootScope({ kind: NodeKind.Expr, value: e }, cx.state)) {
      cx.report(callee, OXLINT).data("name", callee.text()).drop();
    }
  }
}

const EXPECTED_IMPORTS: Message = Message.new("", "Expected imports instead of AMD {{name}}().");
const OXLINT: Message = Message.new("", "Do not use AMD `require` and `define` calls.");
