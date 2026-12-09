"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { type Aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { OfBytes4, OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import { type Import, ImportSpec, KeyKindTag } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { type Iter, body, ident } from "../../ast/index.ts";
import { type Name as AstNameName, OfNameName } from "../../ast/name.ts";
import { nodeFromExprExpr, nodeFromTyTypeNode } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { ImportNameKind, type ModuleId, type ModulesRecord, OfModulesModuleId, modules } from "../../modules.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { type Loaded, debug, getLoadedModule, isWaitingForModules, starExportsContains } from "../../oxlint/module-record.ts";
import { type ExportMap, ExportMaps, type Got, GotKind, PARSE_ERRORS, getValueOfGot } from "../import-export-map.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  Reference,
  type Scope,
  ScopeKind,
  nodeScope,
  referenceList,
  topLevelScope as semanticTopLevelScope,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure imported namespaces contain dereferenced properties as they are dereferenced. */
export class Namespace implements Value {
  constructor(readonly allowComputed: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "namespace", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): Namespace {
    "use inline";
    return new Namespace(objectBoolOr(optionsObject(options, 0), "allowComputed", false));
  }

  start(file: File): Pinned<State> | null {
    if (!file.language.isOxlint) {
      const maps = file.hasStmts([StmtTag.Import]) ? ExportMaps.of(file) : undefined;
      if (maps === undefined) return null;
      if (maps === null) return null;
      return new State(
        maps,
        /* declared */ HashMap.default2(OfSemanticScopeAndNameName),
        /* starExports */ HashMap.default2(OfModulesModuleId),
        /* namespaces */ HashMap.default2_2(OfModulesModuleId),
      );
    }
    return !isWaitingForModules(file) && modules(file) !== null ? State.default() : null;
  }

  finish(cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
    const file = cx.base.file;
    const isOxlint = cx.state.maps === null;
    const namespaces = pinned(HashMap.default2_2<AstNameName, Pinned<Lookup>, typeof OfNameName>(OfNameName));
    const seen = pinned(HashSet.default2<AstNameName, typeof OfNameName>(OfNameName));
    for (const stmt of body(file).each(Stmt)) {
      const kind = stmt.kind();
      const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (declaration === null) continue;
      const source = declaration.spec().bytes();
      const ident = declaration.default();
      const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
      const namespace = declaration.namespace();
      const importImportNames: Lasting<ImportImportName[]> =
        namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
      const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
      const vec = pinned(new Vec<ImportEntry>());
      for (const item of all) vec.push(new ImportEntry(declaration, item));
      for (const importImportName of importImportNames) vec.push(new ImportEntry(declaration, importImportName));
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        vec.push(new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next }));
      }
      const entries = vec.all();
      if (entries.length === 0) continue;
      const maps = cx.state.maps;
      let imports: Remote | null;
      if (maps === null) {
        const loadedModule = getLoadedModule(file, source);
        imports = loadedModule !== null ? { kind: RemoteKind.Oxlint, value: loadedModule } : null;
      } else {
        const exportMap = maps.get(source);
        imports = exportMap !== null ? { kind: RemoteKind.Eslint, value: exportMap } : null;
      }
      if (imports === null) continue;
      const remote = imports;
      const at = declaration.specSpan();
      if (remote.kind === RemoteKind.Eslint && at !== null) {
        const map = remote.value;
        if (map.hasErrors()) {
          cx.report(at, PARSE_ERRORS).data("source", source).data<Pinned<Buf>>("errors", map.errorsText()).drop();
          continue;
        }
      }
      for (const entry of entries) {
        const local = entry.localName().name;
        // If several imports declare the same name, oxlint uses the first and ESLint the last one that's a
        // namespace.
        if (isOxlint && !seen.insert(local)) continue;
        const importName = entry.importName;
        let namespace: Nested;
        switch (importName.kind) {
          case ImportImportNameKind.NamespaceObject: {
            const maps = cx.state.maps;
            if (remote.kind === RemoteKind.Eslint && maps !== null) {
              const map = remote.value;
              const at = declaration.namespaceSpan();
              if (at !== null && maps.size(map) === 0) cx.report(at, NO_NAMES).data("source", source).drop();
            }
            namespace = { kind: NestedKind.Namespace, first: source, second: remote };
            break;
          }
          case ImportImportNameKind.Name: {
            const specifier = importName.value;
            namespace = remoteNested(remote, specifier.imported().bytes(), cx);
            break;
          }
          case ImportImportNameKind.Default:
            if (isOxlint) {
              // oxlint doesn't look at what the default export is.
              namespace = { kind: NestedKind.No };
              break;
            }
            namespace = remoteNested(remote, letters("default"), cx);
            break;
        }
        if (namespace.kind === NestedKind.Namespace) {
          const { first: source, second: module } = namespace;
          const bytess = pinned(new Vec<Bytes>(64));
          bytess.push(local.bytes());
          namespaces.insertRecords(local, new Lookup(source, bytess.moved(), module));
        }
      }
    }
    if (namespaces.rows.keys.length === 0) return;
    const topLevelScope = semanticTopLevelScope(file);
    for (const item of referenceList(file).all.all()) {
      const reference = new Reference(file, item);
      const result = reference.getName();
      const lookup = namespaces.lookUp(result);
      if (lookup === undefined) continue;
      const ident = reference.expr();
      if (ident === null) {
        if (!isOxlint) {
          const node = reference.node();
          if (node.kind === NodeKind.Type) {
            const heritage = node.value;
            checkHeritage(heritage, lookup.clone(), cx);
          }
        }
        continue;
      }
      // oxlint follows the references to the import, except parenthesized ones, and only into a module that has
      // an `import` or an `export`.
      const module = lookup.module;
      if (module.kind === RemoteKind.Oxlint) {
        const module2 = module.value;
        if (ident.isParenthesized() || !module2.record.hasModuleSyntax) continue;
        const referenceSymbol = reference.symbol();
        if (referenceSymbol === null || !referenceSymbol.scope().eq2(topLevelScope)) continue;
      }
      this.checkReference(ident, lookup, cx);
    }
  }

  checkReference(ident: Expr, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
    const isOxlint = cx.state.maps === null;
    const name = ident.asIdent();
    if (name === null) return;
    const parent = ident.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const member = parent.value;
        if (member.isInTypeQuery()) return;
        const parentMember = parent.value;
        if (parentMember.isJsxTagName()) {
          // ESLint doesn't check where the name is declared.
          checkJsxMemberExpression(parentMember, lookup, cx);
          return;
        }
        const member2 = parent.value;
        const tag = member2.tag();
        if (tag === ExprTag.Dot || tag === ExprTag.Index) {
          // oxlint doesn't check that it's the member's object.
          if (!isOxlint && (member2.object()?.eq2(ident) !== true || !isDeclaredInModule(name, nodeFromExprExpr(member2), cx))) return;
          const parent = member2.parent();
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            if (parent2.tag() === ExprTag.Assign && parent2.left()?.eq2(member2) === true) {
              // oxlint reports the member, and treats a default value in a pattern as an assignment.
              if (isOxlint) cx.report(member2, OXLINT_ASSIGNMENT).data("namespace_name", debug(name.bytes())).drop();
              else if (!parent2.isAssignmentTarget()) cx.report(parent2, ASSIGNMENT).data("name", name).drop();
            }
          }
          // oxlint reports the member, and ignores computed accesses further along the chain.
          if (isOxlint && !this.allowComputed && member2.tag() === ExprTag.Index) {
            cx.report(member2, OXLINT_COMPUTED_REFERENCE).data("namespace_name", debug(name.bytes())).drop();
            return;
          }
          this.checkDeepNamespaceForNode(member2, lookup.clone(), cx);
          return;
        }
        break;
      }
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        if (declarator.init()?.eq2(ident) === true) {
          if (isOxlint || isDeclaredInModule(name, nodeFromExprExpr(ident), cx)) {
            checkDeepNamespaceForObjectPattern(declarator.pat(), lookup.clone(), cx);
            return;
          }
          return;
        }
        break;
      }
    }
  }

  checkDeepNamespaceForNode(node: Expr, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
    const isOxlint = cx.state.maps === null;
    let node2 = node;
    for (;;) {
      const kind = node2.kind();
      let property: [Span, Bytes] | null;
      if (isOxlint) {
        // oxlint resolves `a["b"]` to a name.
        const it = staticPropertyInfo(node2);
        property = it !== null ? [it[0], it[1].bytes()] : null;
      } else if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        property = [name.span(), stripPrefix(name.bytes(), "#") ?? name.bytes()];
      } else if (kind.kind === ExprKindTag.Index && !this.allowComputed) {
        const obj = kind.obj;
        const report = pinned(cx.report(kind.index, COMPUTED));
        const ident = obj.asIdent();
        report.data("name", ident !== null ? ident.bytes() : UNDEFINED).drop();
        property = null;
      } else {
        property = null;
      }
      if (property === null) return;
      const [span, name] = property;
      const nested2 = remoteNested(lookup.module, name, cx);
      let module: Remote;
      switch (nested2.kind) {
        case NestedKind.Namespace: {
          const module2 = nested2.second;
          module = module2;
          break;
        }
        case NestedKind.Unknown:
          return;
        case NestedKind.No:
          checkBindingExported(name, span, lookup, cx);
          return;
      }
      const parent2 = node2.parent();
      if (parent2.kind !== NodeKind.Expr) return;
      const parent = parent2.value;
      // oxlint's AST keeps parentheses as nodes, so a chain ends at a parenthesized member.
      if ((isOxlint && node2.isParenthesized()) || node2.isChainRoot()) return;
      lookup.module = module;
      lookup.namespaces.push(name);
      node2 = parent;
    }
  }
}

const NO_NAMES: Message = Message.new("", "No exported names found in module '{{source}}'.");

const ASSIGNMENT: Message = Message.new("", "Assignment to member of namespace '{{name}}'.");

const COMPUTED: Message = Message.new("", "Unable to validate computed reference to imported namespace '{{name}}'.");

const NOT_FOUND: Message = Message.new("", "'{{name}}' not found in {{deeply}}imported namespace '{{namepath}}'.");

const ONLY_TOP_LEVEL: Message = Message.new("", "Only destructure top-level names.");

/** `dereference.object.name` when the object isn't an identifier. */
const UNDEFINED: Bytes = bytesOf("undefined");

const OXLINT_NO_EXPORT: Message = Message.new("", "{{specifier_name}} not found in imported namespace {{namespace_name}}.");

const OXLINT_NO_EXPORT_IN_DEEPLY_IMPORTED_NAMESPACE: Message = Message.new(
  "",
  "{{specifier_name}} not found in deeply imported namespace {{namespace_name}}.",
);

const OXLINT_COMPUTED_REFERENCE: Message = Message.new(
  "",
  "Unable to validate computed reference to imported namespace {{namespace_name}}.",
);

const OXLINT_ASSIGNMENT: Message = Message.new("", "Assignment to member of namespace {{namespace_name}}.'");

export class State implements Value {
  constructor(
    /** `null` for oxlint, which uses its module records. */
    readonly maps: Pinned<ExportMaps> | null,
    /** `declaredScope(context, name, node) === 'module'`, cached by `node`'s scope. */
    readonly declared: Inline<Pinned<HashMap<[Scope, AstNameName], boolean, typeof OfSemanticScopeAndNameName>>>,
    readonly starExports: Inline<Pinned<HashMap<ModuleId, Pinned<HashSet<Bytes, typeof OfBytes4>>, typeof OfModulesModuleId>>>,
    readonly namespaces: Inline<Pinned<HashMap<ModuleId, Pinned<Namespaces>, typeof OfModulesModuleId, Records<Namespaces>>>>,
  ) {}

  moved(): State {
    return new State(this.maps, this.declared.moved(), this.starExports.moved(), this.namespaces.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* maps */ null,
      /* declared */ HashMap.default2(OfSemanticScopeAndNameName),
      /* starExports */ HashMap.default2(OfModulesModuleId),
      /* namespaces */ HashMap.default2_2(OfModulesModuleId),
    );
  }
}

/** oxlint only: the namespaces of other modules that a module imports or re-exports. */
class Namespaces implements Value {
  constructor(
    /** The specifier of the first `import * as name from "m"` for each name. */
    readonly imported: Inline<Pinned<HashMap<Bytes, Bytes, typeof OfBytes4>>>,
    /**
     * `exported`: for each name, the index and specifier of the first of the `indirectExportEntries` that's an
     * `export * as name from "m"`. `reexported`: the same for the first entry that exports what's imported as `name`.
     */
    readonly exported: Inline<Pinned<HashMap<Bytes, [usize, Bytes], typeof OfBytes4>>>,
    readonly reexported: Inline<Pinned<HashMap<Bytes, [usize, Bytes], typeof OfBytes4>>>,
  ) {}

  moved(): Namespaces {
    return new Namespaces(this.imported.moved(), this.exported.moved(), this.reexported.moved());
  }

  become(this: Pinned<Namespaces>, other: Namespaces): void {
    this.imported.become(other.imported);
    this.exported.become(other.exported);
    this.reexported.become(other.reexported);
  }

  static new(moduleRecord: Pinned<ModulesRecord>): Namespaces {
    const this_ = pinned(new Namespaces(HashMap.default2(OfBytes4), HashMap.default2(OfBytes4), HashMap.default2(OfBytes4)));
    for (const entry of moduleRecord.importEntries) {
      if (entry.importName.kind !== ImportNameKind.NamespaceObject) continue;
      this_.imported.findOrInsert(entry.localName, entry.moduleRequest);
    }
    const indirectExportEntries = moduleRecord.indirectExportEntries;
    for (let number = 0; number < indirectExportEntries.length; number++) {
      const entry = indirectExportEntries[number];
      const importName = entry.importName;
      if (importName === null) {
        this_.exported.findOrInsert(entry.exportName, [number, entry.moduleRequest]);
      } else {
        this_.reexported.findOrInsert(importName, [number, entry.moduleRequest]);
      }
    }
    return this_.moved();
  }

  /**
   * Returns the specifier of the module whose namespace this module has as `name`, through `export * as name from
   * "m"` or `import * as name from "m"`.
   */
  getModuleRequestName(this: Pinned<Namespaces>, name: Bytes): Bytes | null {
    const namespace: Bytes | null = this.imported.get(name);
    const isSame3 = this.reexported.find(name);
    const reexported = isSame3 !== null && namespace !== null ? this.reexported.rows.values.room[isSame3] : null;
    const isSame4 = this.exported.lookUp(name);
    const all: Lasting<[usize, Bytes][]> = isSame4 !== undefined ? [isSame4] : [];
    const bytess: Lasting<[usize, Bytes][]> = reexported !== null ? [reexported] : [];
    let best: [usize, Bytes] | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const key = item[0];
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    for (const item of bytess) {
      const key = item[0];
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    return best !== null ? best[1] : namespace;
  }
}

/** Another module, as oxlint or the plugin represents it. */
const enum RemoteKind {
  Oxlint,
  Eslint,
}
type Remote =
  { readonly kind: RemoteKind.Oxlint; readonly value: Loaded } | { readonly kind: RemoteKind.Eslint; readonly value: ExportMap };

/** The result of looking a name up in a module. */
const enum NestedKind {
  /** Not exported, or not a namespace. */
  No,
  /** oxlint only: the namespace of a module that isn't loaded. */
  Unknown,
  /** The specifier is only set for oxlint. */
  Namespace,
}
type Nested =
  | { readonly kind: NestedKind.No }
  | { readonly kind: NestedKind.Unknown }
  | { readonly kind: NestedKind.Namespace; readonly first: Bytes; readonly second: Remote };

function remoteNested(self: Remote, name: Bytes, cx: Pinned<Cx<Namespace, Pinned<State>>>): Nested {
  if (self.kind === RemoteKind.Oxlint) {
    const module = self.value;
    const namespaces2 = cx.state.namespaces.getOrInsertWith(module.module, () => Namespaces.new(module.record));
    const source = namespaces2.getModuleRequestName(name);
    if (source === null) return { kind: NestedKind.No };
    const loaded = module.getLoadedModule(source);
    return loaded !== null
      ? { kind: NestedKind.Namespace, first: source, second: { kind: RemoteKind.Oxlint, value: loaded } }
      : { kind: NestedKind.Unknown };
  }
  const map = self.value;
  const maps = cx.state.maps;
  const exportMaps: [Pinned<ExportMaps>, Got] | null = maps !== null ? [maps, maps.getExport(map, name)] : null;
  if (exportMaps !== null && exportMaps[1].kind === GotKind.Meta) {
    const maps = exportMaps[0];
    const exported = getValueOfGot(exportMaps[1]);
    const namespaceOf = maps.namespaceOf(exported);
    return namespaceOf !== null
      ? { kind: NestedKind.Namespace, first: NOTHING, second: { kind: RemoteKind.Eslint, value: namespaceOf } }
      : { kind: NestedKind.No };
  }
  return { kind: NestedKind.No };
}

/** The namespace that a member is looked up in. */
class Lookup implements Value {
  constructor(
    /** oxlint only: the imported module's specifier. */
    public source: Bytes,
    /** The import's local name, then the properties that lead from it to `module`. */
    readonly namespaces: Inline<Pinned<Vec<Bytes>>>,
    public module: Remote,
  ) {}

  moved(): Lookup {
    return new Lookup(this.source, this.namespaces.moved(), this.module);
  }

  become(this: Pinned<Lookup>, other: Lookup): void {
    this.source = other.source;
    this.namespaces.become(other.namespaces);
    this.module = other.module;
  }

  swapWith(this: Pinned<Lookup>, other: Pinned<Lookup>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<Lookup>): Lookup {
    return new Lookup(this.source, this.namespaces.clone(), this.module);
  }
}

/** `declaredScope(context, name, node) === 'module'` of eslint-module-utils */
function isDeclaredInModule(name: AstNameName, node: Node, cx: Pinned<Cx<Namespace, Pinned<State>>>): boolean {
  const scope = nodeScope(node);
  const entry = cx.state.declared.entry([scope, name]);
  let x: Aim<boolean>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    x = oneOf(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const all = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
    const list = referenceList(scope.file).all.all();
    let found: Reference | null = null;
    for (const item of all) {
      const reference = new Reference(scope.file, list[item]);
      if (reference.getName().eq2(name)) {
        found = reference;
        break;
      }
    }
    const symbol2 = found !== null ? found.symbol() : null;
    const at = it.rows.add(it.hash, it.key, symbol2 !== null && symbol2.scope().kind() === ScopeKind.Module);
    x = oneOf(it.rows.values.room, at);
  }
  return aimed<boolean>(x);
}

/** `a.b.c` after `implements`, or after an interface's `extends`, is a `MemberExpression` in ESTree. */
function checkHeritage(heritage: TypeNode, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
  const parent = heritage.parent();
  let isHeritage: boolean;
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    const around = class_.implements().around(heritage.span().start, TypeNode);
    isHeritage = around !== null && around.eq(heritage);
  } else if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      const around = interface_.extends().around(heritage.span().start, TypeNode);
      isHeritage = around !== null && around.eq(heritage);
    } else {
      isHeritage = false;
    }
  } else {
    isHeritage = false;
  }
  const kind = heritage.kind();
  if (kind.kind !== TypeKindTag.Ref) return;
  const name = kind.name;
  const nameObject = name.first();
  if (!(nameObject !== null && isHeritage)) return;
  if (!isDeclaredInModule(nameObject.name, nodeFromTyTypeNode(heritage), cx)) return;
  const file = name.file;
  const [from, to]: [usize, usize] = name.names.range();
  const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
  for (let i = 1; i < names.length; i++) {
    const name = names[i];
    const property = ident(file, name.text, name.pos());
    const nested2 = remoteNested(lookup.module, property.bytes(), cx);
    if (nested2.kind !== NestedKind.Namespace) {
      checkBindingExported(property.bytes(), property.span(), lookup, cx);
      return;
    }
    const module = nested2.second;
    lookup.module = module;
    lookup.namespaces.push(property.bytes());
  }
}

/**
 * `member`: the `a.b` at the start of a tag name. Whether the `a` of a closing tag is a reference depends on the
 * configured parser, so a closing tag is checked together with its opening tag.
 */
function checkJsxMemberExpression(member: Expr, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
  let tag = member;
  let jsx: Jsx;
  for (;;) {
    const tagParent = tag.parent();
    if (tagParent.kind !== NodeKind.Expr) return;
    const parent = tagParent.value;
    const kind = parent.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      jsx = kind.value;
      break;
    }
    tag = parent;
  }
  if (jsx.tag()?.eq2(tag) !== true) return;
  let closing = jsx.closeTag();
  for (;;) {
    const object2 = closing !== null ? closing.object() : null;
    if (!(object2 !== null && object2.tag() === ExprTag.Dot)) break;
    closing = object2;
  }
  const all: Lasting<(Expr | null)[]> = [member, closing];
  for (const property of all) {
    if (property === null) continue;
    const property2 = property.memberName();
    if (property2 === null) continue;
    checkBindingExported(property2.bytes(), property2.span(), lookup, cx);
  }
}

function checkDeepNamespaceForObjectPattern(pattern: Pat, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
  const isOxlint = cx.state.maps === null;
  const pending = pinned(new Vec<[Pat, Pinned<Lookup>]>(64));
  pending.push([pattern, lookup]);
  while (pending.length > 0) {
    const [pattern, lookup] = pending.pop();
    const kind = pattern.kind();
    if (kind.kind !== PatKindTag.Object) continue;
    const properties = kind.value;
    for (const property of properties.each(PatProp)) {
      const key = property.key();
      if (key === null) continue;
      const kind = key.kind;
      let name: AstNameName | null;
      if (isOxlint) {
        // oxlint accepts any key with a static name.
        name = key.getName();
      } else if (kind.kind === KeyKindTag.Ident) {
        name = kind.value;
      } else if (kind.kind === KeyKindTag.Computed) {
        // Upstream doesn't check whether the key is computed.
        name = kind.value.asIdent();
      } else {
        name = null;
      }
      const name2 = name !== null ? name.bytes() : null;
      if (name2 === null) {
        if (!isOxlint) cx.report(property, ONLY_TOP_LEVEL).drop();
        continue;
      }
      const hasPattern = property.value().tag() === PatTag.Object && property.default() === null;
      const found: Nested = hasPattern ? remoteNested(lookup.module, name2, cx) : { kind: NestedKind.No };
      switch (found.kind) {
        case NestedKind.Namespace: {
          const module = found.second;
          const base = pinned(lookup.clone());
          const next = pinned(new Lookup(base.source, base.namespaces.moved(), module));
          next.namespaces.push(name2);
          pending.push([property.value(), next]);
          break;
        }
        case NestedKind.Unknown:
          break;
        case NestedKind.No:
          if (isOxlint) {
            // oxlint reports the key.
            checkBindingExported(name2, key.innerSpan(cx.base.file), lookup, cx);
            break;
          }
          checkBindingExported(name2, property.span(), lookup, cx);
          break;
      }
    }
  }
}

function checkBindingExported(name: Bytes, span: Span, lookup: Pinned<Lookup>, cx: Pinned<Cx<Namespace, Pinned<State>>>): void {
  const module = lookup.module;
  if (module.kind === RemoteKind.Oxlint) {
    const module2 = module.value;
    if (
      module2.exports(name) ||
      (isText(name, "default") && module2.record.hasExportDefault) ||
      starExportsContains(cx.state.starExports, module2, name)
    )
      return;
  } else {
    const map = module.value;
    const maps = cx.state.maps;
    if (maps !== null && maps.has(map, name)) return;
  }
  const isDeep = lookup.namespaces.length > 1;
  const namepath = pinned(new Buf());
  let isFirst = true;
  for (const namespace of lookup.namespaces.all()) {
    if (!isFirst) namepath.push(ch("."));
    isFirst = false;
    namepath.add(namespace);
  }
  if (cx.state.maps !== null) {
    const deeply = isDeep ? "deeply " : "";
    cx.report(span, NOT_FOUND).data("name", name).data("deeply", deeply).data<Pinned<Buf>>("namepath", namepath).drop();
    return;
  }
  let message: Message;
  let namespaceName: string;
  if (isDeep) {
    message = OXLINT_NO_EXPORT_IN_DEEPLY_IMPORTED_NAMESPACE;
    namespaceName = debug(namepath.bytes());
  } else {
    message = OXLINT_NO_EXPORT;
    namespaceName = debug(lookup.source);
  }
  cx.report(span, message).data("specifier_name", debug(name)).data("namespace_name", namespaceName).drop();
}
