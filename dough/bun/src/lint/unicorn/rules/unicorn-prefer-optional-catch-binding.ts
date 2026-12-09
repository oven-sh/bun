"use on demand";
"use among threads";
import { isAsciiBlank } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { referenceList } from "../../../ahead.ts";
import { slice } from "../../ast/index.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers omitting the catch binding parameter if it is unused. */
export class PreferOptionalCatchBinding implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-optional-catch-binding", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Try]);
  }

  static new(given: Lasting<Json[]>): PreferOptionalCatchBinding {
    return new PreferOptionalCatchBinding();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferOptionalCatchBinding>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.Try && kind.param !== null && kind.handler !== null)) return;
    const param = kind.param;
    const body = kind.handler;
    const pat = param.pat();
    if (isParamReferenced(pat)) return;
    const gone = pinned(
      cx.report(pat, PREFER_OPTIONAL_CATCH_BINDING).fix((fixer): Pinned<Fix> | null => {
        // From the `(`, which is the first non-whitespace character after the `catch`, to the block.
        const catchClauseSpan = stmt.catchClauseSpan();
        if (catchClauseSpan === null) return null;
        const afterCatch = (catchClauseSpan.start + 5) >>> 0;
        const beforeParam = slice(fixer, Span.before(afterCatch, pat.span()));
        const whiteSpace = positionFrom(0, beforeParam.length, i => !isAsciiBlank(beforeParam[i])) ?? 0;
        return pinned(fixerRemove(fixer, Span.before((afterCatch + (whiteSpace >>> 0)) >>> 0, body.span())));
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_OPTIONAL_CATCH_BINDING: Message = Message.new("", "Prefer omitting the catch binding parameter if it is unused");

/**
 * True if anything `pat` binds is referenced. A default value counts as a reference. Like oxlint, this ignores an
 * array's `...rest`.
 */
function isParamReferenced(pat: Pat): boolean {
  const pending = pinned(new Vec<Pat>(64));
  pending.push(pat);
  while (pending.length > 0) {
    const pat = pending.pop();
    const kind = pat.kind();
    switch (kind.kind) {
      case PatKindTag.Ident: {
        const it = pat.symbol();
        if (it !== null) {
          const all = referenceList(it.file).ofVariable(it.index);
          referenceList(it.file).all.all();
          const ofVariable = referenceList(it.file).ofVariable(it.index);
          referenceList(it.file).all.all();
          if (0 < ofVariable.length) return true;
        }
        break;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        if (properties.some(PatProp, property => property.default() !== null)) return true;
        for (const property of properties.each(PatProp)) pending.push(property.value());
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        if (elements.some(PatElem, element => element.default() !== null)) return true;
        for (const element of elements.each(PatElem)) {
          if (element.isRest()) continue;
          const pat = element.pat();
          if (pat === null) continue;
          pending.push(pat);
        }
        break;
      }
    }
  }
  return false;
}
