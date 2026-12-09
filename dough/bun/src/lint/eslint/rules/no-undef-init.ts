"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { slice } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { commentsExistBetween, lastToken } from "../../tokens/index.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow initializing variables to `undefined`. */
export class NoUndefInit implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-undef-init", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(given: Lasting<Json[]>): NoUndefInit {
    return new NoUndefInit();
  }

  onVarDecl(decl: VarDecl, cx: Pinned<Cx<NoUndefInit>>): void {
    const init = decl.init();
    if (init === null) return;
    const holds =
      !init.isIdent("undefined") ||
      holdsFor(decl.varKind(), varKind => varKind === VarKind.Const || varKind === VarKind.Using || varKind === VarKind.AwaitUsing);
    if (holds || nodeScope({ kind: NodeKind.VarDecl, value: decl }).resolve("undefined") !== null) return;
    const id = decl.bindingSpan();
    const gone = pinned(
      cx
        .report(decl, UNNECESSARY_UNDEFINED_INIT)
        .data("name", slice(cx.base.file, id))
        .fix((fixer): Pinned<Fix> | null => {
          if (decl.varKind() === VarKind.Var || decl.pat().tag() !== PatTag.Ident) return null;
          const token = lastToken(fixer, decl);
          if (token === null) return null;
          if (commentsExistBetween(fixer, id, token)) return null;
          return pinned(fixerRemove(fixer, Span.new(id.end, decl.span().end)));
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_UNDEFINED_INIT: Message = Message.new(
  "unnecessaryUndefinedInit",
  "It's not necessary to initialize '{{name}}' to undefined.",
);
