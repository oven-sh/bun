"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isText, startsWithText } from "../../../../rust/bytes.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { modules as modulesModules } from "../../modules.ts";
import { optionsObject } from "../../options.ts";
import { commonJsRequire } from "../../oxlint/import.ts";
import { basename, dirname, isExternal, portable, relative, resolve } from "../../paths.ts";
import { resolvedFile } from "../import-resolve.ts";
import { ImportType, ImportTypes } from "../import-type.ts";
import { Systems, Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid importing modules from parent directories. */
export class NoRelativeParentImports implements Value {
  constructor(readonly visitor: Pinned<Visitor>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-relative-parent-imports", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoRelativeParentImports {
    "use inline";
    return new NoRelativeParentImports(Visitor.new(optionsObject(options, 0)));
  }

  start(file: File): true | null {
    // oxlint never touches the disk.
    if (file.language.isOxlint) return Visitor.of(OXLINT_SYSTEMS).mayVisit(file) || null;
    const isOnTheDisk = modulesModules(file) !== null && !isText(file.path, "<text>");
    return (isOnTheDisk && this.visitor.mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoRelativeParentImports>>): void {
    const file = cx.base.file;
    if (file.language.isOxlint) {
      // oxlint uses the specifier as written. It rejects a parenthesized one, and finds `require` inside
      // TypeScript wrappers.
      const visited = pinned(Visitor.of(pinned(new Systems(true, false, false))).visit(file));
      const all = visited.all();
      const exprs = mentionsBit(file, REQUIRE_BIT)
        ? mappedList<u32, Expr>(file.exprsOf(ExprTag.Call), item => groupedExpr(file, item)).all()
        : null;
      const exprs2: Lasting<Lasting<Expr[]>[]> = exprs !== null ? [exprs] : [];
      for (const item of all) {
        if (hasParentheses(item.importer)) continue;
        const path = item.specifier;
        const source = item.source;
        if (!isParentImport(path)) continue;
        cx.report(source, OXLINT).drop();
      }
      for (const part of exprs2) {
        for (const item of part) {
          const f = (it: Expr): Expr | null => {
            const call = it.asCall();
            if (call === null) return null;
            return commonJsRequire(call);
          };
          const expr = f(item);
          if (expr === null) continue;
          const f2 = (it: Expr): [Bytes, Span] | null => {
            const string2 = it.asString();
            if (string2 === null) return null;
            return [string2.bytes(), it.span()];
          };
          const f22 = f2(expr);
          if (f22 === null) continue;
          if (!isParentImport(f22[0])) continue;
          const source = f22[1];
          cx.report(source, OXLINT).drop();
        }
      }
      return;
    }
    const types = ImportTypes.of(file);
    const modules = modulesModules(file);
    if (!(types !== null && modules !== null)) return;
    const cwd = modules.cwd();
    const directory = pinned(resolve(cwd, dirname(portable(file.path, file.path).bytes())));
    for (const it of this.visitor.visit(file).all()) {
      const resolved = types.resolvers.resolve(file, it.specifier, it.isRequire);
      const absDepPath = resolvedFile(resolved);
      if (absDepPath === null) continue;
      if (types.ofResolved(it.specifier, resolved) === ImportType.External) continue;
      const relDepPath = pinned(relative(directory.bytes(), resolve(cwd, absDepPath).bytes()));
      // Only a path that starts with `..` can be in a parent, and classifying a name can require resolving it.
      if (startsWithText(relDepPath.bytes(), "..") && types.ofName(relDepPath.bytes(), it.isRequire) === ImportType.Parent) {
        const filename = basename(file.path);
        cx.report(it.source, FROM_PARENT).data("filename", filename).data<Bytes>("depPath", it.specifier).drop();
      }
    }
  }
}

const FROM_PARENT: Message = Message.new(
  "",
  "Relative imports from parent directories are not allowed. Please either pass what you're importing through at runtime (dependency injection), move `{{filename}}` to same directory as `{{depPath}}` or consider making `{{depPath}}` a package.",
);

const OXLINT: Message = Message.new("", "Relative imports from parent directories are not allowed");

/** The module systems oxlint checks, regardless of the options. */
const OXLINT_SYSTEMS: Pinned<Systems> = new Systems(true, true, false);

/** oxlint's `isParentImport` */
function isParentImport(path: Bytes): boolean {
  "use inline";
  let normalized = path;
  for (;;) {
    const rest = stripPrefix(normalized, "./");
    if (rest === null) break;
    normalized = rest;
  }
  return isExternal(normalized);
}

/** True if it's an `import()` with a parenthesized specifier. */
function hasParentheses(importer: Node): boolean {
  if (importer.kind !== NodeKind.Expr) return false;
  const importer2 = importer.value;
  const kind = importer2.kind();
  if (kind.kind === ExprKindTag.ImportCall && kind.args.first(Expr)?.isParenthesized() === true) return true;
  return false;
}
