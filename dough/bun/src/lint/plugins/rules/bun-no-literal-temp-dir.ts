"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, startsWithText } from "../../../../rust/bytes.ts";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { listOption, staticPrefix } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow literal paths that start with a temporary directory.
 *
 * The defaults are `/tmp`, which POSIX requires (XBD 10.1, Directory Structure and Files), and `/var/tmp` from the
 * Filesystem Hierarchy Standard (5.15).
 */
export class NoLiteralTempDir implements Value {
  constructor(readonly directories: Lasting<Bytes[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-literal-temp-dir", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.String, ExprTag.Template]);
  }

  /** The listed directory that `path` is or is inside. `isWhole` means nothing follows `path`. */
  directoryOf(path: Bytes, isWhole: boolean): Bytes | null {
    const found =
      this.directories.find(item => {
        const rest = stripPrefixBytes(path, item);
        return rest !== null && rest.length === 0 ? isWhole : rest !== null && startsWithText(rest, "/");
      }) ?? null;
    return found;
  }

  static new(options: Lasting<Json[]>): NoLiteralTempDir {
    return new NoLiteralTempDir(listOption(options, "directories", ["/tmp", "/var/tmp"]));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoLiteralTempDir>>): void {
    const kind = e.kind();
    let directory: Bytes | null;
    if (kind.kind === ExprKindTag.String && (e.isJsxText() || e.isJsxTagName())) {
      // JSX text is prose, and `a=".."` is more often a URL than a path.
      directory = null;
    } else if (kind.kind === ExprKindTag.String && e.isJsxAttributeString()) {
      directory = null;
    } else {
      const prefix = staticPrefix(e);
      directory = prefix !== null ? this.directoryOf(prefix[0], prefix[1]) : null;
    }
    if (directory !== null) cx.report(e, LITERAL_DIRECTORY).data<Pinned<Buf>>("directory", Buf.of(directory)).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const LITERAL_DIRECTORY: Message = Message.new(
  "literalDirectory",
  "`{{directory}}` is not the temporary directory on every system. Use `os.tmpdir()`.",
);
