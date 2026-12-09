"use on demand";
"use among threads";
import { type Bytes, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { body, span } from "../../ast/index.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fileName } from "../../paths.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, comments } from "../../tokens/index.ts";
import { isEmptyStmt } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty files. */
export class NoEmptyFile implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-empty-file", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoEmptyFile {
    return new NoEmptyFile();
  }

  start(file: File): true | null {
    if (!body(file).every(Stmt, it => it.directive() !== null || isEmptyStmt(it)) || !shouldRun(file.path)) return null;
    return true;
  }

  finish(cx: Pinned<Cx<NoEmptyFile>>): void {
    const iterator = pinned(comments(cx.base.file));
    let found: boolean = false;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.raw.kind === TokenKind.Line && startsWithText(it.text(), "///")) {
        found = true;
        break;
      }
    }
    if (!found) {
      // At most the first 100 bytes.
      cx.report(Span.new(0, Math.min(span(cx.base.file).end, 100)), NO_EMPTY_FILE).drop();
    }
  }
}

const NO_EMPTY_FILE: Message = Message.new("", "Empty files are not allowed.");

/** Skips a file without an extension and a file that's only partly JavaScript. */
function shouldRun(path: Bytes): boolean {
  const name = fileName(path);
  const at = immutableLastIndexOfChar(name, ch("."));
  if (at === null || (at !== null && at === 0)) return false;
  const from = at + 1;
  return !(
    from <= name.length &&
    (isText(cut(name, from), "vue") || isText(cut(name, from), "astro") || isText(cut(name, from), "svelte"))
  );
}
