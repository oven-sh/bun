"use on demand";
"use among threads";
import { type Iter, body } from "../../ast/index.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { exportDeclarationSpan, isExportDeclaration } from "../../oxlint/import.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure all exports appear after other statements. */
export class ExportsLast implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "exports-last", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): ExportsLast {
    return new ExportsLast();
  }

  finish(cx: Pinned<Cx<ExportsLast>>): void {
    const iterator: Pinned<Iter<Stmt>> = body(cx.base.file).iter();
    let skips = true;
    for (let stmt: Stmt | null = iterator.nextBack(Stmt); stmt !== null; stmt = iterator.nextBack(Stmt)) {
      if (skips && isExportsDeclaration(stmt)) continue;
      skips = false;
      if (!isExportsDeclaration(stmt)) continue;
      cx.report(exportDeclarationSpan(stmt), EXPORTS_LAST).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const EXPORTS_LAST: Message = Message.new("", "Export statements should appear at the end of the file");

function isExportsDeclaration(stmt: Stmt): boolean {
  const tag = stmt.tag();
  return (
    tag === StmtTag.ExportStar ||
    tag === StmtTag.ExportDefault ||
    tag === StmtTag.ExportNamed ||
    isExportDeclaration(stmt) ||
    stmt.isDefaultExport()
  );
}
