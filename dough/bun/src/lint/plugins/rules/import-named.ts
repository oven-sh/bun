"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type OfBytes4, OfNameNameAndNameName } from "../../../common/manuals.ts";
import { type ExportSpec, type ImportSpec, KeyKindTag } from "../../ast/decl.ts";
import type { Name } from "../../ast/name.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type ModuleId, OfModulesModuleId, modules } from "../../modules.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { ImportImportNameKind } from "../../oxlint/import.ts";
import {
  ExportImportNameKind,
  type Loaded,
  ModuleRecord,
  debug,
  getLoadedModule,
  isWaitingForModules,
  starExportsContains,
} from "../../oxlint/module-record.ts";
import { dirname, portable, relative, resolve, toNative } from "../../paths.ts";
import { type ExportMap, ExportMaps } from "../import-export-map.ts";
import { staticRequire } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure named imports correspond to a named export in the remote file. */
export class Named implements Value {
  constructor(readonly commonjs: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "named", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls().importSpecs().exportSpecs().finish();
  }

  static new(options: Lasting<Json[]>): Named {
    "use inline";
    return new Named(objectBoolOr(optionsObject(options, 0), "commonjs", false));
  }

  narrow(file: File): On {
    const on = pinned(On.new().importSpecs().exportSpecs());
    // oxlint has no option, and treats an `export { a }` of an imported binding as `export { a } from "m"`.
    if (file.language.isOxlint) return on.finish();
    if (!(file.language.isOxlint as boolean) && this.commonjs && mentionsBit(file, REQUIRE_BIT)) return on.varDecls();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    if (!file.language.isOxlint) {
      const maps = ExportMaps.of(file);
      if (maps === null) return null;
      return new State(maps, null, HashMap.default2(OfModulesModuleId));
    }
    // `isWaitingForModules` has to run first, because it records this file's exports for the other files.
    if (isWaitingForModules(file) || modules(file) === null || !file.isJs) return null;
    return State.default();
  }

  /** upstream's `checkRequire` */
  onVarDecl(node: VarDecl, cx: Pinned<Cx<Named, Pinned<State>>>): void {
    const kind = node.pat().kind();
    const call = node.init();
    if (!(kind.kind === PatKindTag.Object && call !== null)) return;
    const variableImports = kind.value;
    // `require?.("a")` is a `ChainExpression`.
    const call2 = call.asCall();
    const call3 = call2 !== null && !call.isChainRoot() ? call2 : null;
    const source = call3 !== null ? staticRequire(call3) : null;
    if (source === null) return;
    const source2 = source.asString();
    if (source2 === null) return;
    for (const variableImport of variableImports.each(PatProp)) {
      const key = variableImport.key();
      if (key === null) continue;
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident) {
        const name = kind.value;
        importNamedCheck(name, key.innerSpan(cx.base.file), source2, NameUse.Imported, cx);
      } else if (kind.kind === KeyKindTag.Computed) {
        const e = kind.value;
        // Upstream doesn't check whether the key is computed.
        const name = e.asIdent();
        if (name !== null) importNamedCheck(name, e.span(), source2, NameUse.Imported, cx);
      }
    }
  }

  onImportSpec(im: ImportSpec, cx: Pinned<Cx<Named, Pinned<State>>>): void {
    // oxlint only runs this rule on JavaScript files, where nothing is type-only.
    if (!im.isTypeOnly() && !im.import().isTypeOnly()) {
      importNamedCheck(im.imported().name, im.imported().span(), im.import().spec(), NameUse.Imported, cx);
    }
  }

  onExportSpec(im: ExportSpec, cx: Pinned<Cx<Named, Pinned<State>>>): void {
    const node = im.export();
    // Upstream checks an `ExportSpecifier`'s `importKind`, so `export { type a } from "m"` isn't skipped.
    const source = node.spec();
    if (source !== null && node.hasFrom() && !node.isTypeOnly()) {
      importNamedCheck(im.local().name, im.local().span(), source, NameUse.Reexported, cx);
    }
  }

  finish(cx: Pinned<Cx<Named, Pinned<State>>>): void {
    const file = cx.base.file;
    if (!file.hasStmts([StmtTag.Import]) || !file.hasStmts([StmtTag.ExportNamed])) return;
    const moduleRecord = pinned(ModuleRecord.new(file));
    const all = moduleRecord.importEntries.all();
    const set = pinned(HashSet.default2<[Name, Name], typeof OfNameNameAndNameName>(OfNameNameAndNameName));
    for (const value of all) {
      if (value.importName.kind !== ImportImportNameKind.Default) continue;
      set.insert([value.declaration.spec(), value.localName().name]);
    }
    // Entries made from an `import` plus an `export { a }`.
    for (const indirectExportEntry of moduleRecord.indirectExportEntries.all()) {
      if (indirectExportEntry.statementSpan.contains(indirectExportEntry.span)) continue;
      const { moduleRequest, importName } = indirectExportEntry;
      if (!(moduleRequest !== null && importName.kind === ExportImportNameKind.Name)) continue;
      const importName2 = importName.value;
      const value = moduleRequest.name;
      const name = importName2.name;
      let isReexportOfDefaultImport: boolean = set.has([value, name]);
      if (isReexportOfDefaultImport) {
        const remote = loadedModule(file, moduleRequest.name);
        isReexportOfDefaultImport = remote !== null && hasDefaultExport(remote);
      }
      if (!isReexportOfDefaultImport) importNamedCheck(importName2.name, importName2.span, moduleRequest.name, NameUse.Reexported, cx);
    }
  }
}

const NOT_FOUND: Message = Message.new("", "{{name}} not found in '{{source}}'");

const NOT_FOUND_VIA: Message = Message.new("", "{{name}} not found via {{deepPath}}");

const OXLINT: Message = Message.new("", "named import {{imported_name}} not found");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which uses its module records. */
    readonly maps: Pinned<ExportMaps> | null,
    /** The last specifier looked up, with its `ExportMapBuilder.get` result, or `null` if that's ambiguous. */
    public last: [Name, ExportMap | null] | null,
    readonly starExports: Inline<Pinned<HashMap<ModuleId, Pinned<HashSet<Bytes, typeof OfBytes4>>, typeof OfModulesModuleId>>>,
  ) {}

  moved(): State {
    return new State(this.maps, this.last, this.starExports.moved());
  }

  static default(): State {
    return new State(null, null, HashMap.default2(OfModulesModuleId));
  }
}

/** How the file refers to another module's export. */
const enum NameUse {
  Imported,
  Reexported,
}

function loadedModule(file: File, specifier: Name): Loaded | null {
  const module = getLoadedModule(file, specifier.bytes());
  return module !== null && module.record.hasModuleSyntax ? module : null;
}

function hasDefaultExport(remote: Loaded): boolean {
  "use inline";
  return remote.record.hasExportDefault || remote.exports(letters("default"));
}

/** Checks that the module `source` exports `name`, which is written at `at`. */
function importNamedCheck(name: Name, at: Span, source: Name, nameUse: NameUse, cx: Pinned<Cx<Named, Pinned<State>>>): void {
  const file = cx.base.file;
  const maps = cx.state.maps;
  if (maps === null) {
    const remote = loadedModule(file, source);
    if (remote === null) return;
    const isFound =
      remote.exports(name.bytes()) ||
      (nameUse === NameUse.Imported
        ? (name.is("default") && remote.record.hasExportDefault) || starExportsContains(cx.state.starExports, remote, name.bytes())
        : name.is("default") && hasDefaultExport(remote));
    if (!isFound) cx.report(at, OXLINT).data("imported_name", debug(name.bytes())).data("module_name", debug(source.bytes())).drop();
    return;
  }
  const x = cx.state.last;
  let imports: ExportMap | null;
  done: {
    if (x !== null) {
      const [known, imports2] = x;
      if (known.eq2(source)) {
        imports = imports2;
        break done;
      }
    }
    // A map with errors counts as ambiguous, so the errors are never reported.
    const exportMap = maps.get(source.bytes());
    const imports2 = exportMap !== null && !exportMap.isAmbiguous() ? exportMap : null;
    cx.state.last = [source, imports2];
    imports = imports2;
  }
  if (imports === null) return;
  const [found, path]: [boolean, Pinned<Vec<ExportMap>>] = maps.hasDeep(imports, name.bytes());
  if (found) return;
  const fileModules = modules(file);
  if (!(fileModules !== null && path.length > 1)) {
    cx.report(at, NOT_FOUND).data("name", name).data("source", source).drop();
    return;
  }
  const directory = pinned(resolve(fileModules.cwd(), dirname(portable(file.path, file.path).bytes())));
  const deepPath = mappedList<ExportMap, Pinned<Buf>>(path.all(), item => toNative(relative(directory.bytes(), item.facts.record.path)));
  const data = pinned(cx.report(at, NOT_FOUND_VIA).data("name", name));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of deepPath.all()) {
    if (!isFirst) buf.addShort(0x203e2d20n, 4);
    isFirst = false;
    buf.add(item.bytes());
  }
  data.data("deepPath", buf).drop();
}
