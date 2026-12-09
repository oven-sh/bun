"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ExportSpec } from "../../ast/decl.ts";
import { body } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isDefinitionFile } from "../../utils/ts-utils/misc.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty exports that don't change anything in a module file. */
export class NoUselessEmptyExport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-useless-empty-export", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.ExportNamed]);
  }

  static new(given: Lasting<Json[]>): NoUselessEmptyExport {
    return new NoUselessEmptyExport();
  }

  start(file: File): boolean | null | undefined {
    "use inline";
    // In a definition file, `export {}` keeps non-exported declarations out of the module's exports.
    if (isDefinitionFile(file.path)) return undefined;
    return null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoUselessEmptyExport, boolean | null>>): void {
    if (isEmptyExport(stmt) && stmt.parent().kind === NodeKind.File) {
      if (cx.state === null) cx.state = body(stmt.file).some(Stmt, stmt2 => isOtherExportOrImport(stmt2));
      if (cx.state) {
        cx.report(stmt, USELESS_EXPORT)
          .fix(fixer => pinned(fixerRemove(fixer, stmt)))
          .drop();
      }
    }
  }
}

const USELESS_EXPORT: Message = Message.new("uselessExport", "Empty export does nothing and can be removed.");

/** `export {}`, with or without `from`. For oxlint only without: `export {} from "a"` loads a module, like an `import`. */
function isEmptyExport(stmt: Stmt): boolean {
  const kind = stmt.kind();
  return (
    kind.kind === StmtKindTag.ExportNamed &&
    kind.value.items().isEmpty(ExportSpec) &&
    !(stmt.file.language.isOxlint && stmt.moduleSpecifierSpan() !== null)
  );
}

function isOtherExportOrImport(stmt: Stmt): boolean {
  switch (stmt.tag()) {
    case StmtTag.ExportNamed:
      return !isEmptyExport(stmt);
    case StmtTag.ExportStar:
    case StmtTag.ExportDefault:
    case StmtTag.ExportAssign:
    case StmtTag.Import:
    case StmtTag.ImportEquals:
      return true;
    default:
      return stmt.isExported();
  }
}
