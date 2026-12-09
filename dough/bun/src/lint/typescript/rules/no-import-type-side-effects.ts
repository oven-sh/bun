"use on demand";
"use among threads";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { ImportSpec } from "../../../ahead.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforce the use of top-level import type qualifier when an import only has specifiers with
 * inline type qualifiers.
 */
export class NoImportTypeSideEffects implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-import-type-side-effects", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoImportTypeSideEffects {
    return new NoImportTypeSideEffects();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoImportTypeSideEffects>>): void {
    const import_ = statement.asImport();
    if (import_ === null) return;
    const named = import_.named();
    const holds =
      import_.isTypeOnly() ||
      import_.default() !== null ||
      import_.namespace() !== null ||
      (named.isEmpty(ImportSpec) && !(cx.base.file.language.isOxlint && hasBraces(statement))) ||
      !named.every(ImportSpec, specifier => !!specifier.isTypeOnly());
    if (holds) return;
    const gone = pinned(
      cx.report(statement, USE_TOP_LEVEL_QUALIFIER).fix(fixer => {
        const start = statement.span().start;
        // Both produce the same text. oxlint's fix starts at the keyword, which matters when it conflicts with
        // another rule's fix.
        const keyword = Span.new(start, (start + ("import".length >>> 0)) >>> 0);
        const fixes = pinned(
          vecOf([
            fixer.language.isOxlint
              ? pinned(fixerReplace(fixer, keyword, "import type"))
              : pinned(fixerInsertAfter(fixer, keyword, " type")),
          ]),
        );
        for (const specifier of named.each(ImportSpec)) {
          fixes.push(pinned(fixerRemove(fixer, Span.new(specifier.span().start, specifier.imported().start))));
        }
        return fixes;
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_TOP_LEVEL_QUALIFIER: Message = Message.new(
  "useTopLevelQualifier",
  "TypeScript will only remove the inline type specifiers which will leave behind a side effect import at runtime. Convert this to a top-level type qualifier to properly remove the entire import.",
);

/** `import {} from "a"`, which oxlint reports in TypeScript just like an import with only `type` specifiers. */
function hasBraces(statement: Stmt): boolean {
  const file = statement.file;
  const afterKeyword = (statement.span().start + ("import".length >>> 0)) >>> 0;
  if (file.isJs) return false;
  const at = skipTrivia(file.hir.text, afterKeyword);
  return at < file.hir.text.length && file.hir.text[at] === ch("{");
}
