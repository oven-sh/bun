"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, endsWith } from "../../../../rust/bytes.ts";
import { defined } from "../../../../rust/pointers.ts";
import { letters } from "dough";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { modules } from "../../modules.ts";
import { debug, getLoadedModule, isWaitingForModules } from "../../oxlint/module-record.ts";
import { ExportMaps, GotKind, PARSE_ERRORS } from "../import-export-map.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

const HAS_VALID_EXTENSION_TABLE: Lasting<Bytes[]> = [
  letters(".js"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".jsx"),
  letters(".ts"),
  letters(".mts"),
  letters(".cts"),
  letters(".tsx"),
];

/** Ensure a default export is present, given a default import. */
export class Default implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "default", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): Default {
    return new Default();
  }

  start(file: File): true | null {
    // oxlint's module records are complete only after every file has been read. The plugin loads the imported file
    // on demand.
    if ((file.language.isOxlint && isWaitingForModules(file)) || modules(file) === null) return null;
    return file.hasStmts([StmtTag.Import]) || null;
  }

  finish(cx: Pinned<Cx<Default>>): void {
    const file = cx.base.file;
    let maps: Pinned<ExportMaps> | null | undefined = undefined;
    const isOxlint = file.language.isOxlint;
    for (const item of file.stmtsOf(StmtTag.Import)) {
      const stmt = Stmt.fromRaw(file, item);
      const kind = stmt.kind();
      if (kind.kind !== StmtKindTag.Import) continue;
      const import_ = kind.value;
      const local = import_.default();
      if (local === null) continue;
      const specifier = import_.spec().bytes();
      if (isOxlint) {
        // oxlint's module record only has the top-level imports.
        if (stmt.parent().kind === NodeKind.File) {
          const remote = getLoadedModule(file, specifier);
          if (
            remote !== null &&
            remote.record.hasModuleSyntax &&
            hasValidExtension(remote.path()) &&
            !remote.record.hasExportDefault &&
            !remote.exports(letters("default"))
          ) {
            cx.report(local, DEFAULT).data("imported_name", debug(specifier)).drop();
          }
        }
        continue;
      }
      if (maps === undefined) {
        maps = undefined;
        maps = ExportMaps.of(file);
      }
      const maps2 = defined(maps);
      if (maps2 === null) return;
      const imports = maps2.get(specifier);
      if (imports === null) continue;
      if (imports.hasErrors()) {
        const source = import_.specSpan() ?? stmt.span();
        cx.report(source, PARSE_ERRORS).data("source", specifier).data<Pinned<Buf>>("errors", imports.errorsText()).drop();
      } else if (maps2.getExport(imports, letters("default")).kind === GotKind.Undefined) {
        cx.report(local, NO_DEFAULT).data("source", specifier).drop();
      }
    }
  }
}

const NO_DEFAULT: Message = Message.new("", 'No default export found in imported module "{{source}}".');
const DEFAULT: Message = Message.new("", "No default export found in imported module {{imported_name}}");

/** `oxc_span`'s `VALID_EXTENSIONS` */
function hasValidExtension(path: Bytes): boolean {
  return HAS_VALID_EXTENSION_TABLE.some(x => endsWith(path, x));
}
