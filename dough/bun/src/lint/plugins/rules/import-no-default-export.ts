"use on demand";
"use among threads";
import { letters } from "dough";
import { ExportSpec } from "../../ast/decl.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { SourceType } from "../../language.ts";
import { defaultKeywordSpan, exportDefault } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

const EXPORTS: [StmtTag, StmtTag, StmtTag, StmtTag, StmtTag] = [
  StmtTag.Fn,
  StmtTag.Class,
  StmtTag.Interface,
  StmtTag.ExportNamed,
  StmtTag.ExportDefault,
];

const ON_TABLE_8: Lasting<StmtTag[]> = [EXPORTS[0], EXPORTS[1], EXPORTS[2], EXPORTS[3], EXPORTS[4]];

/** Forbid default exports. */
export class NoDefaultExport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-default-export", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts(ON_TABLE_8).finish();
  }

  static new(given: Lasting<Json[]>): NoDefaultExport {
    return new NoDefaultExport();
  }

  narrow(file: File): On {
    // oxlint uses its module record, which keeps a single default export.
    if (file.language.isOxlint) return On.new().finish();
    return On.new().withStmts(ON_TABLE_8);
  }

  start(file: File): true | null {
    "use inline";
    const language = file.language;
    // oxlint ignores the configured source type.
    const sourceType = language.parserSourceType ?? language.sourceType;
    return language.isOxlint || sourceType === SourceType.Module ? true : null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDefaultExport>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.ExportNamed) {
      if (stmt.tag() === StmtTag.ExportDefault || stmt.isDefaultExport()) cx.report(defaultKeywordSpan(stmt), PREFER_NAMED).drop();
      return;
    }
    const export_ = kind.value;
    for (const specifier of export_.items().each(ExportSpec)) {
      if (!specifier.exported().name.is("default")) continue;
      // The second token of the statement.
      const start = skipTrivia(cx.base.file.hir.text, (stmt.span().start + ("export".length >>> 0)) >>> 0);
      const len = export_.isTypeOnly() ? "type".length : "{".length;
      const local = specifier.local();
      // A quoted name has no `name`.
      const local2 = local.isString() ? letters("undefined") : local.bytes();
      cx.report(Span.new(start, (start + (len >>> 0)) >>> 0), NO_ALIAS_DEFAULT)
        .data("local", local2)
        .drop();
    }
  }

  finish(cx: Pinned<Cx<NoDefaultExport>>): void {
    const span = exportDefault(cx.base.file);
    if (span !== null) cx.report(span, OXLINT).drop();
  }
}

const PREFER_NAMED: Message = Message.new("", "Prefer named exports.");
const NO_ALIAS_DEFAULT: Message = Message.new("", "Do not alias `{{local}}` as `default`. Just export `{{local}}` itself instead.");
const OXLINT: Message = Message.new("", "Prefer named exports");
