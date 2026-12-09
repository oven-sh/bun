"use on demand";
"use among threads";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { isDocumentPage } from "../nextjs.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const NEXT_DOCUMENT_BIT: u32 = bitOfName("next/document");

/** Prevent importing `next/document` outside of `pages/_document.js`. */
export class NoDocumentImportInPage implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-document-import-in-page", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoDocumentImportInPage {
    return new NoDocumentImportInPage();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, NEXT_DOCUMENT_BIT) || isDocumentPage(file.path)) return null;
    return true;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDocumentImportInPage>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Import && kind.value.spec().is("next/document")) cx.report(stmt, NO_DOCUMENT_IMPORT_IN_PAGE).drop();
  }
}

const NO_DOCUMENT_IMPORT_IN_PAGE: Message = Message.new(
  "",
  "`<Document />` from `next/document` should not be imported outside of `pages/_document.js`. See: https://nextjs.org/docs/messages/no-document-import-in-page",
);
