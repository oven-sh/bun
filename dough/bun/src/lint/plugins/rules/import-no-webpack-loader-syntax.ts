"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isInRootScope } from "../../oxlint/import.ts";
import { Systems, Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid webpack loader syntax in imports. */
export class NoWebpackLoaderSyntax implements Value {
  constructor(readonly value: Pinned<Visitor>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-webpack-loader-syntax", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoWebpackLoaderSyntax {
    "use inline";
    return new NoWebpackLoaderSyntax(Visitor.of(pinned(new Systems(true, true, false))));
  }

  start(file: File): true | null {
    return this.value.mayVisit(file) || null;
  }

  finish(cx: Pinned<Cx<NoWebpackLoaderSyntax>>): void {
    const file = cx.base.file;
    const isOxlint = file.language.isOxlint;
    const memo = pinned(AncestorMemo.default<true>());
    for (const visited of this.value.visit(file).all()) {
      if (!containsChar(visited.specifier, ch("!"))) continue;
      if (!isOxlint) {
        cx.report(visited.importer, UNEXPECTED).data("name", visited.specifier).drop();
        continue;
      }
      // oxlint reports the specifier.
      if (isSeenByOxlint(visited.importer, memo)) cx.report(visited.source, OXLINT).data("name", visited.specifier).drop();
    }
  }
}

const UNEXPECTED: Message = Message.new("", "Unexpected '!' in '{{name}}'. Do not use import syntax to configure webpack loaders.");
const OXLINT: Message = Message.new("", "Unexpected `!` in `{{name}}`.");

/** True for what oxlint checks: a top-level `import`, and a `require(..)` without parentheses that's in the root scope. */
function isSeenByOxlint(importer: Node, memo: Pinned<AncestorMemo<true>>): boolean {
  if (importer.kind === NodeKind.Stmt) {
    const stmt = importer.value;
    return stmt.tag() === StmtTag.Import && stmt.parent().kind === NodeKind.File;
  }
  if (importer.kind === NodeKind.Expr) {
    const call = importer.value.asCall();
    return (
      call !== null &&
      !call.callee().isParenthesized() &&
      !call.args().some(Expr, arg => arg.isParenthesized()) &&
      isInRootScope(importer, memo)
    );
  }
  return false;
}
