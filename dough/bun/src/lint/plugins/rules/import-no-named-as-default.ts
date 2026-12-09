"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { OfBytes4, OfBytesAndBytes } from "../../../common/manuals.ts";
import type { Import } from "../../ast/decl.ts";
import type { Ident } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { ImportNameKind, type IndirectExportEntry, type ModuleId, type ModulesRecord, OfModulesModuleId, modules } from "../../modules.ts";
import { debug, getLoadedModule, isWaitingForModules } from "../../oxlint/module-record.ts";
import { ExportMaps, PARSE_ERRORS } from "../import-export-map.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid use of exported name as identifier of default export. */
export class NoNamedAsDefault implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-named-as-default", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoNamedAsDefault {
    return new NoNamedAsDefault();
  }

  start(file: File): State | null {
    if (file.language.isOxlint) return !isWaitingForModules(file) && modules(file) !== null ? new State(null) : null;
    if (!file.hasStmts([StmtTag.Import])) return null;
    const maps = ExportMaps.of(file);
    if (maps === null) return null;
    return new State(maps);
  }

  finish(cx: Pinned<Cx<NoNamedAsDefault, State>>): void {
    const reexports = pinned(HashMap.default2_2<ModuleId, Pinned<Reexports>, typeof OfModulesModuleId>(OfModulesModuleId));
    for (const item of cx.base.file.stmtsOf(StmtTag.Import)) {
      const stmt = Stmt.fromRaw(cx.base.file, item);
      const kind = stmt.kind();
      if (kind.kind !== StmtKindTag.Import) continue;
      const declaration = kind.value;
      const local = declaration.default();
      if (local === null) continue;
      const maps = cx.state.maps;
      if (maps !== null) {
        checkDefault(declaration, local, maps, cx);
        continue;
      }
      // oxlint's module record only has the top level, and oxlint skips type imports.
      if (declaration.isTypeOnly() || stmt.parent().kind !== NodeKind.File) continue;
      const specifier = declaration.spec().bytes();
      const importName = local.bytes();
      const remote = getLoadedModule(cx.base.file, specifier);
      if (remote !== null && remote.exports(importName)) {
        const entryReexports = reexports.getOrInsertWith(remote.module, () => Reexports.new(remote.record));
        if (!entryReexports.defaultAndNamedAreSameReexport(importName)) {
          cx.report(local, OXLINT).data("export_name", debug(specifier)).data("module_name", debug(importName)).drop();
        }
      }
    }
  }
}

const USING_EXPORTED_NAME: Message = Message.new("", "Using exported name '{{name}}' as identifier for default import.");

const OXLINT: Message = Message.new("", "Module {{export_name}} has named export {{module_name}}");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which uses its module records. */
    readonly maps: Pinned<ExportMaps> | null,
  ) {}
}

/** upstream's `checkDefault` for an `ImportDefaultSpecifier`. */
function checkDefault(declaration: Import, local: Ident, maps: Pinned<ExportMaps>, cx: Pinned<Cx<NoNamedAsDefault, State>>): void {
  const source = declaration.spec().bytes();
  const analyzedName = local.bytes();
  const importedModule = maps.get(source);
  if (importedModule === null) return;
  if (importedModule.hasErrors()) {
    const at = declaration.specSpan();
    if (at !== null) cx.report(at, PARSE_ERRORS).data("source", source).data<Pinned<Buf>>("errors", importedModule.errorsText()).drop();
    return;
  }
  if (!maps.hasDefault(importedModule) || !maps.has(importedModule, analyzedName)) return;
  const reexport = maps.reexport(importedModule, analyzedName);
  if (reexport !== null) {
    const named = reexport[1];
    const mapsReexport = maps.reexport(importedModule, letters("default"));
    if (mapsReexport !== null) {
      const default_ = mapsReexport[1];
      // Upstream throws if either one is ignored.
      if (!(named !== null && default_ !== null)) return;
      // Upstream also compares the two modules' `local`, which no module has.
      if (isSame(named.facts.record.path, default_.facts.record.path)) return;
    }
  }
  cx.report(local, USING_EXPORTED_NAME).data("name", local).drop();
}

/** oxlint only: another module's re-exports. */
class Reexports implements Value {
  constructor(
    /** The first of the `indirectExportEntries` for each `exportName`. */
    readonly byExportName: Inline<Pinned<HashMap<Bytes, IndirectExportEntry, typeof OfBytes4>>>,
    /** The (specifier, name) of each `import name from "specifier"`. */
    readonly defaultImports: Inline<Pinned<HashSet<[Bytes, Bytes], typeof OfBytesAndBytes>>>,
  ) {}

  moved(): Reexports {
    return new Reexports(this.byExportName.moved(), this.defaultImports.moved());
  }

  become(this: Pinned<Reexports>, other: Reexports): void {
    this.byExportName.become(other.byExportName);
    this.defaultImports.become(other.defaultImports);
  }

  static new(remote: Pinned<ModulesRecord>): Reexports {
    const byExportName = pinned(HashMap.default2<Bytes, IndirectExportEntry, typeof OfBytes4>(OfBytes4));
    for (const entry of remote.indirectExportEntries) {
      byExportName.findOrInsert(entry.exportName, entry);
    }
    const importEntries = remote.importEntries;
    const set = pinned(HashSet.default2<[Bytes, Bytes], typeof OfBytesAndBytes>(OfBytesAndBytes));
    for (const value of importEntries) {
      if (value.importName.kind !== ImportNameKind.Default) continue;
      set.insert([value.moduleRequest, value.localName]);
    }
    return new Reexports(byExportName.moved(), set.moved());
  }

  /** `export { a as default, a } from "m"`, or the same exports of a binding imported from `m`. */
  defaultAndNamedAreSameReexport(this: Pinned<Reexports>, name: Bytes): boolean {
    const defaultEntry = this.byExportName.get(bytesNear("default"));
    const isSame2 = this.byExportName.find(name);
    if (!(defaultEntry !== null && isSame2 !== null)) return false;
    const namedEntry = this.byExportName.rows.values.room[isSame2];
    const defaultImport = defaultEntry.importName;
    const namedImport = namedEntry.importName;
    if (!(defaultImport !== null && namedImport !== null)) return false;
    if (!isSame(defaultEntry.moduleRequest, namedEntry.moduleRequest)) return false;
    // For `import a from "m"; export { a as default }` the record has the name `a`.
    const isDefaultImport = this.defaultImports.has([defaultEntry.moduleRequest, defaultImport]);
    if (isDefaultImport) return isText(namedImport, "default");
    return isSame(defaultImport, namedImport);
  }
}
