"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { modules as modulesModules } from "../../modules.ts";
import { optionsObject } from "../../options.ts";
import { basename, dirname, joinNormalized, relative, toNative } from "../../paths.ts";
import { type NamedPackage, findNamedPackage, pkgUp } from "../import-package-path.ts";
import { resolvedFile } from "../import-resolve.ts";
import { ImportType, ImportTypes } from "../import-type.ts";
import { Visitor } from "../module-visitor.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid importing packages through relative paths. */
export class NoRelativePackages implements Value {
  constructor(readonly visitor: Pinned<Visitor>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-relative-packages", Kind.Suggestion).withFixable(Fixable.Code).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoRelativePackages {
    "use inline";
    return new NoRelativePackages(Visitor.new(optionsObject(options, 0)));
  }

  start(file: File): true | null {
    "use inline";
    return (modulesModules(file) !== null && this.visitor.mayVisit(file)) || null;
  }

  finish(cx: Pinned<Cx<NoRelativePackages>>): void {
    const file = cx.base.file;
    const modules = modulesModules(file);
    const types = ImportTypes.of(file);
    if (!(modules !== null && types !== null)) return;
    // The path of the `package.json` closest to the file, and `contextPkg`.
    let context: [Pinned<Buf> | null, NamedPackage | null] | null = null;
    for (const visited of this.visitor.visit(file).all()) {
      const importPath = visited.specifier;
      const importType = types.ofName(importPath, visited.isRequire);
      if (!(importType === ImportType.Parent || importType === ImportType.Index || importType === ImportType.Sibling)) continue;
      const resolved = types.resolvers.resolve(file, importPath, visited.isRequire);
      const resolvedImport = resolvedFile(resolved);
      if (resolvedImport === null) continue;
      if (context === null) {
        context = null;
        context = [pkgUp(modules, file.path), findNamedPackage(modules, file.path)];
      }
      const [closest, contextPkg] = context;
      if (contextPkg === null) return;
      // Both files are in the same package, so there's nothing to read.
      const buf = pkgUp(modules, resolvedImport);
      if (buf === null || closest === null ? buf === null && closest === null : isSame(buf.bytes(), closest.bytes())) continue;
      const importPkg = findNamedPackage(modules, resolvedImport);
      if (importPkg === null) continue;
      // `path.join` throws if the name isn't a string.
      const name = importPkg.name;
      if (!(name !== null && !(contextPkg.name !== null && isSame(contextPkg.name.bytes(), name.bytes())))) continue;
      const importBaseName = basename(importPath);
      const importRoot = dirname(importPkg.path.bytes());
      const properPath = pinned(relative(importRoot, resolvedImport));
      const inPackage = pinned(joinNormalized(name.bytes(), dirname(properPath.bytes())));
      const properImport = isSame(importBaseName, basename(importRoot))
        ? inPackage
        : pinned(joinNormalized(inPackage.bytes(), importBaseName));
      const gone = pinned(
        cx
          .report(visited.source, RELATIVE_PACKAGE)
          .data<Pinned<Buf>>("properImport", toNative(properImport.clone()))
          .data<Bytes>("importPath", importPath)
          .fix((fixer: File): Pinned<Fix> => {
            // upstream's `toPosixPath`
            const posix = pinned(replaceOwned(properImport.bytes(), letters("\\"), letters("/")));
            return fixerReplace<Span, Pinned<Buf>>(fixer, visited.source, jsonStringifyAlloc(posix.bytes()));
          }),
      );
      gone.drop();
    }
  }
}

const RELATIVE_PACKAGE: Message = Message.new(
  "",
  "Relative import from another package is not allowed. Use `{{properImport}}` instead of `{{importPath}}`",
);
