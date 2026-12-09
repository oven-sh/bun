"use on demand";
"use among threads";
import { type Bytes, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { ch } from "dough";
import { rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fileName } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const NEXT_HEAD_BIT: u32 = bitOfName("next/head");

/** Prevents the usage of `next/head` inside a Next.js document. */
export class NoHeadImportInDocument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-head-import-in-document", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoHeadImportInDocument {
    return new NoHeadImportInDocument();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, NEXT_HEAD_BIT) || !isDocument(file.path)) return null;
    return true;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoHeadImportInDocument>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Import && kind.value.spec().is("next/head")) cx.report(stmt, NO_HEAD_IMPORT_IN_DOCUMENT).drop();
  }
}

const NO_HEAD_IMPORT_IN_DOCUMENT: Message = Message.new("", "Prevent usage of `next/head` in `pages/_document.js`.");

/** `_document.*`, `_document* /index*` */
function isDocument(filePath: Bytes): boolean {
  const name = fileName(filePath);
  return (
    startsWithText(name, "_document.") ||
    (startsWithText(name, "index") &&
      isSomeAnd(rsplitOnceChar(filePath, ch("/")), rsplitOnceChar2 => startsWithText(fileName(rsplitOnceChar2[0]), "_document")))
  );
}
