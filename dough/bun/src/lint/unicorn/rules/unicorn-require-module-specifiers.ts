"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { ExportSpec, ImportSpec } from "../../ast/decl.ts";
import { isDeclarationFile, slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerKeepsComments, fixerRemove, fixerReplace } from "../../fix.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isModuleWithoutEmptyExports } from "../../utils/visible.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a non-empty specifier list in `import` and `export` statements. */
export class RequireModuleSpecifiers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "require-module-specifiers", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed]);
  }

  static new(given: Lasting<Json[]>): RequireModuleSpecifiers {
    return new RequireModuleSpecifiers();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<RequireModuleSpecifiers>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.Import) {
      this.import(stmt, cx);
      return;
    }
    if (tag === StmtTag.ExportNamed) this.exportNamed(stmt, cx);
  }

  import(stmt: Stmt, cx: Pinned<Cx<RequireModuleSpecifiers>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    if (import_.isSideEffect() || import_.namespace() !== null || !import_.named().isEmpty(ImportSpec)) return;
    const file = cx.base.file;
    const span = stmt.span();
    const braces = findEmptyBracesInSpan(file, span);
    if (braces === null) return;
    const gone = pinned(
      cx
        .report(braces, EMPTY_SPECIFIER)
        .data("statement_type", "import")
        .fix((fixer): Pinned<Fix> | null => {
          const comma = findNextTokenWithin(file, span, letters(","));
          if (comma === null) return null;
          const fromNextTokenWithin = findNextTokenWithin(file, Span.new(comma, span.end), letters("from"));
          if (fromNextTokenWithin === null) return null;
          const defaultPart = slice(file, Span.new(span.start, comma));
          const fromPart = slice(file, Span.new(fromNextTokenWithin, span.end));
          const fix = pinned(fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(defaultPart, letters(" "), fromPart)));
          return fixerKeepsComments(fixer, fix) ? fix : null;
        }),
    );
    gone.drop();
  }

  exportNamed(stmt: Stmt, cx: Pinned<Cx<RequireModuleSpecifiers>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.ExportNamed) return;
    const export_ = kind.value;
    if (!export_.items().isEmpty(ExportSpec)) return;
    const braces = findEmptyBracesInSpan(cx.base.file, stmt.span()) ?? stmt.span();
    // `export {}` makes a file a module when it has no other `import` or `export`. Without it, `declare global`
    // is an error and top-level names become global. In a declaration file it also stops everything else from
    // being exported.
    const gone = pinned(
      cx
        .report(braces, EMPTY_SPECIFIER)
        .data("statement_type", "export")
        .fixWhereSafe(
          () => isModuleWithoutEmptyExports(cx.base.file) && !isDeclarationFile(cx.base.file),
          fixer => (!export_.hasFrom() ? pinned(fixerRemove(fixer, stmt)) : null),
        ),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const EMPTY_SPECIFIER: Message = Message.new("", "Empty {{statement_type}} specifier is not allowed");

/** The first `{` and the next `}` in `span`, if there's only whitespace between them. */
function findEmptyBracesInSpan(file: File, span: Span): Span | null {
  const openBrace = findNextTokenWithin(file, span, letters("{"));
  if (openBrace === null) return null;
  const closeBrace = findNextTokenWithin(file, Span.new((openBrace + 1) >>> 0, span.end), letters("}"));
  if (closeBrace === null) return null;
  const between = slice(file, Span.new((openBrace + 1) >>> 0, closeBrace));
  return trimJsWhitespace(between).length === 0 ? Span.new(openBrace, (closeBrace + 1) >>> 0) : null;
}
