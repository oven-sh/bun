"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Style, dirname, isAbsolute, relativeAs, resolveAs } from "../../paths.ts";
import { Visitor } from "../module-visitor.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid import of modules using absolute paths. */
export class NoAbsolutePath implements Value {
  constructor(readonly visitor: Pinned<Visitor>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-absolute-path", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoAbsolutePath {
    "use inline";
    const options2 = optionsObject(options, 0);
    const visitor = pinned(Visitor.new(options2));
    visitor.systems.commonjs = objectBoolOr(options2, "commonjs", true);
    return new NoAbsolutePath(visitor);
  }

  start(file: File): true | null {
    return this.visitor.mayVisit(file) || null;
  }

  finish(cx: Pinned<Cx<NoAbsolutePath>>): void {
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    for (const visited of this.visitor.visit(file).all()) {
      if (!isAbsolute(visited.specifier) || (isOxlint && !isSeenByOxlint(visited.importer))) continue;
      const report = pinned(cx.report(visited.source, NO_ABSOLUTE_PATH));
      let reportLives = true;
      try {
        // oxlint has no fix.
        if (!isOxlint) {
          reportLives = false;
          const gone = pinned(
            report.fix((fixer): Pinned<Fix> =>
              fixerReplace<Span, Pinned<Buf>>(fixer, visited.source, relativePath(file.path, visited.specifier)),
            ),
          );
          gone.drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const NO_ABSOLUTE_PATH: Message = Message.new("", "Do not import modules using an absolute path");

/**
 * oxlint only checks `import` declarations and calls. Its AST keeps parentheses as nodes, so nothing parenthesized
 * matches.
 */
function isSeenByOxlint(importer: Node): boolean {
  if (importer.kind === NodeKind.Stmt) {
    const declaration = importer.value;
    return declaration.tag() === StmtTag.Import;
  }
  if (importer.kind === NodeKind.Expr) {
    const e = importer.value;
    const kind = e.kind();
    const parent = e.parent();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      return !call.callee().isParenthesized() && call.args().every(Expr, arg => !arg.isParenthesized());
    }
    if (kind.kind === ExprKindTag.String && parent.kind === NodeKind.Expr) {
      const modules = parent.value;
      // An element of the array in `define([..], f)`.
      const expr = nodeAsExpr(modules.parent());
      const callee = expr !== null ? expr.callee() : null;
      return !e.isParenthesized() && !modules.isParenthesized() && callee !== null && !callee.isParenthesized();
    }
    return false;
  }
  return false;
}

/** Returns the relative path from `filename`'s directory to `specifier`, in quotes. */
function relativePath(filename: Bytes, specifier: Bytes): Buf {
  "use cold";
  const resolved = pinned(resolveAs(Style.Posix, letters("/"), specifier));
  const relative = pinned(relativeAs(Style.Posix, dirname(filename), resolved.bytes()));
  const prefix = startsWithText(relative.bytes(), ".") ? NOTHING : letters("./");
  return jsonStringifyAlloc(concat(prefix, relative.bytes()).bytes());
}
