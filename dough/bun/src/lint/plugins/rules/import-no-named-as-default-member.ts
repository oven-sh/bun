"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Class, type Import, ImportSpec, KeyKindTag } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, type List, body } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { modules } from "../../modules.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { type Loaded, debug, getLoadedModule, isWaitingForModules } from "../../oxlint/module-record.ts";
import { type ExportMap, ExportMaps, PARSE_ERRORS } from "../import-export-map.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Reference, referenceList, topLevelScope } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid use of exported name as property of default export. */
export class NoNamedAsDefaultMember implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-named-as-default-member", Kind.Suggestion).getNeedsModules().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoNamedAsDefaultMember {
    return new NoNamedAsDefaultMember();
  }

  start(file: File): State | null {
    if (file.language.isOxlint) return !isWaitingForModules(file) && modules(file) !== null ? new State(null) : null;
    if (!file.hasStmts([StmtTag.Import])) return null;
    const maps = ExportMaps.of(file);
    if (maps === null) return null;
    return new State(maps);
  }

  finish(cx: Pinned<Cx<NoNamedAsDefaultMember, State>>): void {
    const file = cx.base.file;
    const maps = cx.state.maps;
    if (maps === null) {
      // A name that's declared several times is only checked once.
      const seen = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
      for (const stmt of body(file).each(Stmt)) {
        const kind = stmt.kind();
        const declaration = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (declaration === null) continue;
        const ident = declaration.default();
        const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
        const namespace = declaration.namespace();
        const importImportNames: Lasting<ImportImportName[]> =
          namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
        const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
        const vec = pinned(new Vec<ImportImportName>());
        vec.add(all);
        vec.add(importImportNames);
        for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
          vec.push({ kind: ImportImportNameKind.Name, value: next });
        }
        for (const entry of vec.all()) {
          const it = new ImportEntry(declaration, entry);
          if (!seen.insert(it.localName().name)) continue;
          const importName = it.importName;
          if (importName.kind !== ImportImportNameKind.Default) continue;
          const local = importName.value;
          const remote = getLoadedModule(file, it.declaration.spec().bytes());
          if (remote === null) continue;
          if (remote.record.exportedBindings.length === 0) continue;
          const symbol = topLevelScope(file).getName(local.name);
          if (symbol === null) return;
          const fileImport = pinned(FileImport.new({ kind: RemoteKind.Oxlint, value: remote }, it.declaration.spec()));
          // oxlint checks the references that resolve to the import and aren't parenthesized.
          const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
          const list = referenceList(symbol.file).all.all();
          for (const item of ofVariable) {
            const ident: Expr | null = new Reference(symbol.file, list[item]).expr();
            if (ident === null) continue;
            if (ident.isParenthesized()) continue;
            fileImport.check(ident, cx);
          }
        }
      }
      return;
    }
    const imports = pinned(fileImports(maps, cx));
    if (imports.rows.keys.length === 0) return;
    // Upstream checks every identifier with the import's name.
    for (const item of file.exprsOf(ExprTag.Ident)) {
      const ident = groupedExpr(file, item);
      const ident2 = ident.asIdent();
      if (ident2 !== null) {
        const fileImport = imports.get(ident2);
        if (fileImport !== null) fileImport.check(ident, cx);
      }
    }
    // In typescript-eslint's AST, what an interface extends or a class implements is a `MemberExpression`.
    const stmtsOf = file.stmtsOf(StmtTag.Interface);
    const end = file.hir.classes.length;
    const vec = pinned(new Vec<List<TypeNode>>());
    for (const item of stmtsOf) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      const list = kind.kind === StmtKindTag.Interface ? kind.value.extends() : null;
      if (list === null) continue;
      vec.push(list);
    }
    for (let i = 0; i < end; i++) {
      const fromRaw = Class.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      vec.push(fromRaw.implements());
    }
    for (const part of vec.all()) {
      for (const heritage of part.each(TypeNode)) {
        const kind = heritage.kind();
        if (kind.kind === TypeKindTag.Ref) {
          const name = kind.name;
          const object = name.get(0);
          const property = name.get(1);
          if (object !== null && property !== null) {
            const fileImport = imports.lookUp(object.name);
            if (fileImport !== undefined) {
              fileImport.report(object.span().to(property.span()), object.bytes(), property.bytes(), cx);
            }
          }
        }
      }
    }
  }
}

const CAUTION: Message = Message.new(
  "",
  "Caution: `{{objectName}}` also has a named export `{{propName}}`. Check if you meant to write `import {{{propName}}} from '{{sourcePath}}'` instead.",
);

const OXLINT: Message = Message.new("", "{{module_name}} also has a named export {{export_name}}");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which uses its module records. */
    readonly maps: Pinned<ExportMaps> | null,
  ) {}
}

/** The module that a default import comes from. */
const enum RemoteKind {
  Oxlint,
  ExportMap,
}
type Remote =
  { readonly kind: RemoteKind.Oxlint; readonly value: Loaded } | { readonly kind: RemoteKind.ExportMap; readonly value: ExportMap };

/** A value of upstream's `fileImports`. */
class FileImport implements Value {
  constructor(
    public remote: Remote,
    public sourcePath: Name,
    /** `exportMap.namespace.has(undefined)` */
    public hasUndefined: boolean | null,
  ) {}

  moved(): FileImport {
    return new FileImport(this.remote, this.sourcePath, this.hasUndefined);
  }

  become(this: Pinned<FileImport>, other: FileImport): void {
    this.remote = other.remote;
    this.sourcePath = other.sourcePath;
    this.hasUndefined = other.hasUndefined;
  }

  swapWith(this: Pinned<FileImport>, other: Pinned<FileImport>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static new(remote: Remote, sourcePath: Name): FileImport {
    return new FileImport(remote, sourcePath, null);
  }

  /** `ident`: a reference to the import, possibly with a property access on it. */
  check(this: Pinned<FileImport>, ident: Expr, cx: Pinned<Cx<NoNamedAsDefaultMember, State>>): void {
    const isOxlint = this.remote.kind === RemoteKind.Oxlint;
    // oxlint quotes the name as written in the source.
    const name = ident.asIdent();
    const objectName = name !== null && !isOxlint ? name.bytes() : ident.text();
    const parent = ident.parent();
    if (parent.kind === NodeKind.Expr) {
      const member = parent.value;
      if (member.object()?.eq2(ident) === true && !member.isJsxTagName() && !member.isInTypeQuery()) {
        // oxlint treats `a["b"]` as `a.b`. Upstream reads the property's `name`: `a[b]`, `a.#b`.
        let propName: Bytes | null;
        if (isOxlint) {
          const propertyName = staticPropertyName(member);
          propName = propertyName !== null ? propertyName.bytes() : null;
        } else {
          const property = member.memberName();
          if (property !== null) {
            propName = stripPrefix(property.bytes(), "#") ?? property.bytes();
          } else {
            const index = member.index();
            const name = index !== null ? index.asIdent() : null;
            propName = name !== null ? name.bytes() : null;
          }
        }
        this.report(member.span(), objectName, propName, cx);
        return;
      }
    }
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      if (declarator.init()?.eq2(ident) === true) {
        const kind = declarator.pat().kind();
        if (kind.kind !== PatKindTag.Object) return;
        const properties = kind.value;
        for (const property of properties.each(PatProp)) {
          const key = property.key();
          if (key === null) continue;
          // oxlint reports the declarator, and treats `{ "b": c }` as `{ b: c }`. Upstream does that for `{
          // [b]: c }`.
          let at: Span;
          let propName: Name | null;
          if (isOxlint) {
            at = declarator.span();
            propName = key.getName();
          } else {
            const kind = key.kind;
            const name = kind.kind === KeyKindTag.Ident ? kind.value : kind.kind === KeyKindTag.Computed ? kind.value.asIdent() : null;
            at = key.innerSpan(cx.base.file);
            propName = name;
          }
          this.report(at, objectName, propName !== null ? propName.bytes() : null, cx);
        }
      }
    }
  }

  /** `propName`: `null` if the property has no `name`: `a["b"]`, `a[0]`, `{ "b": c }`. */
  report(
    this: Pinned<FileImport>,
    at: Span,
    objectName: Bytes,
    propName: Bytes | null,
    cx: Pinned<Cx<NoNamedAsDefaultMember, State>>,
  ): void {
    const remote = this.remote;
    const maps = cx.state.maps;
    if (remote.kind === RemoteKind.Oxlint) {
      const remote2 = remote.value;
      if (propName !== null && remote2.exports(propName)) {
        const gone = pinned(
          cx
            .report(at, OXLINT)
            .data("module_name", debug(objectName))
            .data("export_name", debug(propName))
            .data("export", propName)
            .data("suggested_module_name", debug(this.sourcePath.bytes()))
            .onExit(false),
        );
        gone.drop();
        return;
      }
      return;
    }
    if (remote.kind === RemoteKind.ExportMap && maps !== null) {
      const exportMap = remote.value;
      let isExported: boolean;
      if (propName !== null && isText(propName, "default")) {
        // "the default import can have a "default" property"
        isExported = false;
      } else if (propName !== null) {
        isExported = maps.namespaceHas(exportMap, propName);
      } else {
        this.hasUndefined ??= hasUndefinedKey(maps, exportMap);
        isExported = this.hasUndefined!;
      }
      if (isExported) {
        cx.report(at, CAUTION)
          .data("objectName", objectName)
          .data("propName", propName ?? letters("undefined"))
          .data("sourcePath", this.sourcePath)
          .drop();
      }
    }
  }
}

/**
 * Upstream's `fileImports`. If two imports declare the same name, the last one wins. Also reports modules that fail to
 * parse.
 */
function fileImports(
  maps: Pinned<ExportMaps>,
  cx: Pinned<Cx<NoNamedAsDefaultMember, State>>,
): HashMap<Name, Pinned<FileImport>, typeof OfNameName, Records<FileImport>> {
  const all = cx.base.file.stmtsOf(StmtTag.Import);
  const declarations = pinned(new Vec<[Import, Ident]>(224));
  for (const item of all) {
    const f = (it: Stmt): [Import, Ident] | null => {
      const kind = it.kind();
      if (kind.kind === StmtKindTag.Import) {
        const declaration = kind.value;
        const ident = declaration.default();
        if (ident === null) return null;
        return [declaration, ident];
      }
      return null;
    };
    const f2 = f(Stmt.fromRaw(cx.base.file, item));
    if (f2 === null) continue;
    declarations.push(f2);
  }
  sortSliceUnstableByKey<[Import, Ident], u32>(declarations.all(), it => it[1].start, u32Cmp);
  const fileImports2 = pinned(HashMap.default2_2<Name, Pinned<FileImport>, typeof OfNameName>(OfNameName));
  const imports = declarations.all();
  for (const [declaration, local] of imports) {
    const sourcePath = declaration.spec();
    const exportMap = maps.get(sourcePath.bytes());
    if (exportMap === null) continue;
    if (!exportMap.hasErrors()) {
      fileImports2.insertRecords(local.name, FileImport.new({ kind: RemoteKind.ExportMap, value: exportMap }, sourcePath));
    } else {
      const at = declaration.specSpan();
      if (at !== null) {
        cx.report(at, PARSE_ERRORS).data("source", sourcePath).data<Pinned<Buf>>("errors", exportMap.errorsText()).onExit(false).drop();
      }
    }
  }
  return fileImports2.moved();
}

/**
 * `namespace.has(undefined)`: true if upstream read the `name` of a node that has none, as in `export namespace A.B
 * {}`. Here that key is stored as the text `undefined`.
 */
function hasUndefinedKey(maps: Pinned<ExportMaps>, exportMap: ExportMap): boolean {
  const explicitCount = bitOf(maps.namespaceHas(exportMap, letters("undefined")));
  const all = maps.namespaceNames(exportMap).all();
  let count = 0;
  for (const item of all) {
    if (!isText(item, "undefined")) continue;
    count++;
  }
  return count > explicitCount;
}
