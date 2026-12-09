"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray, swap, u64, wrapU64 } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfBytes4, OfU32AndBooleanAndBytes } from "../../../common/manuals.ts";
import { ExportSpec, ModuleNameKind } from "../../ast/decl.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type ModuleId, OfModulesModuleId } from "../../modules.ts";
import { HashOrder, isFull } from "../../oxlint/hash-order.ts";
import { exportDeclarationSpan } from "../../oxlint/import.ts";
import {
  type ExportEntry,
  ExportExportNameKind,
  type Loaded,
  ModuleRecord,
  getLoadedModule,
  inHashOrder,
  isWaitingForModules,
} from "../../oxlint/module-record.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { type ExportMap, ExportMaps, PARSE_ERRORS } from "../import-export-map.ts";
import { recursivePatternCapture } from "../import-export-record.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { hashbrownTableOrder } from "../../semantic/table-of-oxc.ts";
import { Span } from "../../span.ts";
import { FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid any invalid exports, i.e. re-export of the same name. */
export class Export implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "export", Kind.Problem).getNeedsModules().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): Export {
    return new Export();
  }

  start(file: File): true | null {
    "use inline";
    // oxlint reads the other files' module records, which are complete only after every file has been read.
    return !file.language.isOxlint || !isWaitingForModules(file) || null;
  }

  finish(cx: Pinned<Cx<Export>>): void {
    const file = cx.base.file;
    const isOxlint = file.language.isOxlint;
    const maps = !isOxlint && file.hasStmts([StmtTag.ExportStar]) ? ExportMaps.of(file) : null;
    const exports = pinned(
      new Exports(
        cx,
        isOxlint,
        /* indexByKey */ HashMap.default2(OfU32AndBooleanAndBytes),
        new Records<NamedExport>(),
        maps,
        /* visited */ HashSet.default2(OfModulesModuleId),
        /* allExportNames */ new Vec<[Span, Pinned<HashSet<Bytes, typeof OfBytes4>>]>(),
        HashOrder.new(),
      ),
    );
    if (isOxlint) {
      // typescript-eslint's parser accepts these in any block.
      exports.addModuleRecord(ModuleRecord.new(file));
    } else {
      const nodes = pinned(new Vec<Stmt>());
      for (const part of [EXPORTS[0], EXPORTS[1], EXPORTS[2]] as const) {
        for (const item of file.stmtsOf(part)) nodes.push(Stmt.fromRaw(file, item));
      }
      for (const part of DECLARATIONS) {
        for (const item of file.stmtsOf(part)) {
          const fromRaw = Stmt.fromRaw(file, item);
          if (!fromRaw.isExported()) continue;
          nodes.push(fromRaw);
        }
      }
      sortSliceUnstableByKey(nodes.all(), it => it.spannedSpan().start, u32Cmp);
      for (const node of nodes.all()) exports.addExportsOf(node, getParent(node));
    }
    exports.report();
  }
}

const NO_NAMED_EXPORTS: Message = Message.new("", "No named exports found in module '{{module_name}}'.");

const OXLINT_NO_NAMED_EXPORT: Message = Message.new("", "No named exports found in module '{{module_name}}'");

const MULTIPLE_DEFAULT_EXPORTS: Message = Message.new("", "Multiple default exports.");

const MULTIPLE_EXPORTS: Message = Message.new("", "Multiple exports of name '{{name}}'.");

const DEFAULT: Bytes = bytesOf("default");

/** Upstream's `rootProgram`. A `TSModuleDeclaration` parent is identified by its start offset instead. */
const ROOT_PROGRAM: u32 = 0xffffffff;

const EXPORTS: [StmtTag, StmtTag, StmtTag] = [StmtTag.ExportDefault, StmtTag.ExportNamed, StmtTag.ExportStar];

/** Statement kinds that can follow `export`. */
const DECLARATIONS: Lasting<StmtTag[]> = [
  StmtTag.Var,
  StmtTag.Fn,
  StmtTag.Class,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.Module,
  StmtTag.ImportEquals,
];

function getParent(node: Stmt): u32 {
  const parent = node.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    if (parent2.tag() === StmtTag.Module) return parent2.span().start;
  }
  return ROOT_PROGRAM;
}

/**
 * `parent.type` of a node that exports a name, limited to the types upstream checks for. For an
 * `ExportDefaultDeclaration` upstream checks `declaration.type`, where only `TSDeclareFunction` matters.
 */
const enum ParentType {
  FunctionDeclaration,
  TsDeclareFunction,
  ClassDeclaration,
  TsEnumDeclaration,
  TsModuleDeclaration,
  ExportSpecifier,
  Other,
}

/** This type's bit in the set that `typesOf` returns. */
function parentTypeBit(self: ParentType): u8 {
  return (1 << self) & 255;
}

/** One entry of upstream's `nodes`. */
class ExportNode implements Value {
  constructor(
    readonly at: Span,
    readonly parent: ParentType,
  ) {}

  /** The caller has already checked that `isTypescriptNamespaceMerging` is false. */
  shouldSkipTypescriptNamespace(nodes: Lasting<ExportNode[]>): boolean {
    const mergedWith =
      parentTypeBit(ParentType.TsEnumDeclaration) |
      parentTypeBit(ParentType.ClassDeclaration) |
      parentTypeBit(ParentType.FunctionDeclaration);
    return this.parent === ParentType.TsModuleDeclaration && (typesOf(nodes) & mergedWith) !== 0;
  }
}

/** An exported name and its `nodes`. */
class NamedExport implements Value {
  constructor(
    public name: Bytes,
    readonly nodes: Inline<Pinned<Vec<ExportNode>>>,
  ) {}

  moved(): NamedExport {
    return new NamedExport(this.name, this.nodes.moved());
  }

  become(this: Pinned<NamedExport>, other: NamedExport): void {
    this.name = other.name;
    this.nodes.become(other.nodes);
  }
}

/** `new Set(Array.from(nodes, (node) => node.parent.type))` */
function typesOf(nodes: Lasting<ExportNode[]>): u8 {
  "use inline";
  let sum: u8 = 0;
  for (const node of nodes) sum |= parentTypeBit(node.parent);
  return sum;
}

/** Runs after `removeTypescriptFunctionOverloads`, so `nodes` has no `TSDeclareFunction`. */
function isTypescriptNamespaceMerging(nodes: Lasting<ExportNode[]>): boolean {
  const types = typesOf(nodes);
  const namespace = parentTypeBit(ParentType.TsModuleDeclaration);
  const isWithClassOrEnum =
    types === (namespace | parentTypeBit(ParentType.ClassDeclaration)) ||
    types === (namespace | parentTypeBit(ParentType.TsEnumDeclaration));
  if (types === namespace || types === (namespace | parentTypeBit(ParentType.FunctionDeclaration))) return true;
  if (!isWithClassOrEnum) return false;
  let count = 0;
  for (const node of nodes) {
    if (node.parent === ParentType.TsModuleDeclaration) continue;
    count++;
  }
  return count === 1;
}

/** The local state of upstream's `create`. */
class Exports implements Value {
  constructor(
    readonly cx: Pinned<Cx<Export>>,
    readonly isOxlint: boolean,
    /** Upstream's `namespace`: the index in `named` for each (parent, is a type, name). */
    readonly indexByKey: Inline<Pinned<HashMap<[u32, boolean, Bytes], usize, typeof OfU32AndBooleanAndBytes>>>,
    readonly named: Inline<Pinned<Records<NamedExport>>>,
    readonly maps: Pinned<ExportMaps> | null,
    /** oxlint only: the modules already reached through an `export *`. */
    readonly visited: Inline<Pinned<HashSet<ModuleId, typeof OfModulesModuleId>>>,
    /** oxlint only: each `export *` with the names it re-exports. */
    readonly allExportNames: Inline<Pinned<Vec<[Span, Pinned<HashSet<Bytes, typeof OfBytes4>>]>>>,
    /** oxlint keeps those in a hash map keyed by span. This reproduces its iteration order. */
    readonly order: Inline<Pinned<HashOrder<usize>>>,
  ) {}

  addNamed(this: Pinned<Exports>, name: Bytes, at: Span, parentType: ParentType, parent: u32, isType: boolean): void {
    const next = this.named.length;
    const namedIndex = this.indexByKey.getOrInsert([parent, isType, name], next);
    if (namedIndex === next) this.named.push(new NamedExport(name, new Vec<ExportNode>(64)));
    // Upstream's `nodes` is a `Set`, and one `export *` can add the same name twice.
    if (namedIndex < this.named.length) {
      const nodes = this.named.room[namedIndex].nodes;
      if (nodes.length === 0 || !nodes.room[nodes.length - 1].at.equals(at)) nodes.push(new ExportNode(at, parentType));
    }
  }

  /** Does what upstream's listeners do for one statement. */
  addExportsOf(this: Pinned<Exports>, node: Stmt, parent: u32): void {
    const kind = node.kind();
    let id: Ident | null;
    let parentType: ParentType;
    let isType: boolean;
    switch (kind.kind) {
      case StmtKindTag.ExportDefault:
        this.addNamed(DEFAULT, node.span(), ParentType.Other, parent, false);
        return;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const specifier of export_.items().each(ExportSpec)) {
          const exported = specifier.exported();
          this.addNamed(exported.bytes(), exported.span(), ParentType.ExportSpecifier, parent, false);
        }
        return;
      }
      case StmtKindTag.ExportStar:
        if (kind.spec !== null) {
          const source = kind.spec;
          const alias = kind.alias;
          if (alias === null || alias.isString()) {
            // The `Literal` in `export * as "a" from "m"` has no `name`, so upstream treats it as `export * from "m"`.
            const at = node.moduleSpecifierSpan();
            if (at !== null) this.exportAll(node.span(), [source.bytes(), at], parent);
            return;
          }
        }
        break;
    }
    if (node.isDefaultExport()) {
      const isOverload = kind.kind === StmtKindTag.Fn && !kind.value.hasBody();
      const parentType = isOverload ? ParentType.TsDeclareFunction : ParentType.Other;
      this.addNamed(DEFAULT, exportDeclarationSpan(node), parentType, parent, false);
      return;
    }
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        for (const declaration of declarations.each(VarDecl)) {
          const id = declaration.pat().span();
          recursivePatternCapture(declaration.pat(), v => {
            // In typescript-eslint's AST the `Identifier` includes its type annotation.
            const at = v.span().equals(id) ? declaration.bindingSpan() : v.span();
            const name = v.asIdent();
            if (name !== null) {
              this.addNamed(name.bytes(), at, ParentType.Other, parent, false);
              return;
            }
          });
        }
        return;
      }
      case StmtKindTag.Fn: {
        const it = kind.value;
        if (it.hasBody()) {
          id = it.getName();
          parentType = ParentType.FunctionDeclaration;
          isType = false;
          break;
        }
        id = kind.value.getName();
        parentType = ParentType.TsDeclareFunction;
        isType = false;
        break;
      }
      case StmtKindTag.Class:
        id = kind.value.getName();
        parentType = ParentType.ClassDeclaration;
        isType = false;
        break;
      case StmtKindTag.Enum:
        id = kind.value.getName();
        parentType = ParentType.TsEnumDeclaration;
        isType = false;
        break;
      case StmtKindTag.Module: {
        const it = kind.value;
        const name = it.getName();
        if (name.kind === ModuleNameKind.Ident && it.nested() === null) {
          id = name.value;
          parentType = ParentType.TsModuleDeclaration;
          isType = false;
        } else {
          if (name.kind === ModuleNameKind.Global) {
            this.addNamed(letters("global"), it.nameSpan(), ParentType.TsModuleDeclaration, parent, false);
            // A `TSQualifiedName` and a `Literal` have no `name`.
            return;
          }
          return;
        }
        break;
      }
      case StmtKindTag.TypeAlias:
        id = kind.value.getName();
        parentType = ParentType.Other;
        isType = true;
        break;
      case StmtKindTag.Interface:
        id = kind.value.getName();
        parentType = ParentType.Other;
        isType = true;
        break;
      case StmtKindTag.ImportEquals:
        id = kind.value.getName();
        parentType = ParentType.Other;
        isType = false;
        break;
      default:
        return;
    }
    if (id !== null) this.addNamed(id.bytes(), id.span(), parentType, parent, isType);
  }

  /** oxlint uses its module record, which only covers the top level. */
  addModuleRecord(this: Pinned<Exports>, moduleRecord: Pinned<ModuleRecord>): void {
    const file = this.cx.base.file;
    const all = moduleRecord.localExportEntries.all();
    const exportEntrys = moduleRecord.indirectExportEntries.all();
    for (const exportEntry of all) {
      const exportName = exportEntry.exportName;
      let name: Bytes;
      let at: Span;
      switch (exportName.kind) {
        case ExportExportNameKind.Name: {
          const exportNameName = exportName.value;
          name = exportNameName.name.bytes();
          at = exportNameName.span;
          break;
        }
        case ExportExportNameKind.Default: {
          const span = exportName.value;
          name = DEFAULT;
          at = span;
          break;
        }
        case ExportExportNameKind.Null:
          continue;
      }
      const isSpecifier = isNamedExportSpecifier(exportEntry, file);
      const parentType = isSpecifier ? ParentType.ExportSpecifier : ParentType.Other;
      this.addNamed(name, at, parentType, ROOT_PROGRAM, exportEntry.isType);
    }
    for (const exportEntry of exportEntrys) {
      const exportName = exportEntry.exportName;
      let name: Bytes;
      let at: Span;
      switch (exportName.kind) {
        case ExportExportNameKind.Name: {
          const exportNameName = exportName.value;
          name = exportNameName.name.bytes();
          at = exportNameName.span;
          break;
        }
        case ExportExportNameKind.Default: {
          const span = exportName.value;
          name = DEFAULT;
          at = span;
          break;
        }
        case ExportExportNameKind.Null:
          continue;
      }
      const isSpecifier = isNamedExportSpecifier(exportEntry, file);
      const parentType = isSpecifier ? ParentType.ExportSpecifier : ParentType.Other;
      this.addNamed(name, at, parentType, ROOT_PROGRAM, exportEntry.isType);
    }
    for (const starExportEntry of moduleRecord.starExportEntries.all()) {
      if (starExportEntry.isType) continue;
      const moduleRequest = starExportEntry.moduleRequest;
      if (moduleRequest !== null) {
        const source = moduleRequest.name.bytes();
        const moduleRequestSource = moduleRequest.span;
        this.exportAll(starExportEntry.span, [source, moduleRequestSource], ROOT_PROGRAM);
      }
    }
    // oxlint's parser adds them in source order.
    const iterator = pinned(moduleRecord.exportedBindings.iter<Span, Span>());
    const exportedBindings = pinned(new Vec<[Name, Span]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) exportedBindings.push([next[0], next[1]]);
    sortSliceUnstableByKey<[Name, Span], u32>(exportedBindings.all(), it => it[1].start, u32Cmp);
    let order: Pinned<Vec<u32>> = hashbrownTableOrder(this.order.hashes.all(), this.order.capacity);
    if (this.order.wasInsertAgain && isFull(this.order.items.length, this.order.capacity)) {
      const moved = mappedList<u32, u32>(order.all(), item => (item < this.order.hashes.length ? this.order.hashes.room[item] : 0));
      const grown = pinned(hashbrownTableOrder(moved.all(), this.order.items.length + 1));
      const all = grown.all();
      const vec = pinned(new Vec<u32>());
      for (const item of all) {
        if (item >= order.length) continue;
        vec.push(order.room[item]);
      }
      order = vec;
    }
    const orderAll = order.all();
    const order2 = pinned(new Vec<usize>());
    for (const item of orderAll) {
      if (item >= this.order.items.length) continue;
      order2.push(this.order.items.room[item]);
    }
    const hashOrder = inHashOrder(exportedBindings).all();
    for (const [name, span] of hashOrder) {
      const all = order2.all();
      const vec = pinned(new Vec<[Span, Pinned<HashSet<Bytes, typeof OfBytes4>>]>());
      for (const item of all) {
        if (item >= this.allExportNames.length) continue;
        vec.push(this.allExportNames.room[item]);
      }
      let left = vec.all();
      let first: Span | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const value = name.bytes();
        if (!item[1].has(value)) continue;
        first = item[0];
        break;
      }
      if (first !== null) {
        const report = pinned(this.cx.report(first, MULTIPLE_EXPORTS).data("name", name));
        let sum = report;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          const value = name.bytes();
          if (!item[1].has(value)) continue;
          const f = (report: Pinned<Report>, it: Span): Pinned<Report> => {
            return pinned(report.label(it, ""));
          };
          sum = f(sum, item[0]);
        }
        sum.label(span, "").drop();
      }
    }
  }

  /** `ExportAllDeclaration`. `node` is its span, `source` is the value and span of its `source`. */
  exportAll(this: Pinned<Exports>, node: Span, source: [Bytes, Span], parent: u32): void {
    const cx = this.cx;
    let any_: boolean = false;
    if (this.isOxlint) {
      const remote = getLoadedModule(cx.base.file, source[0]);
      if (remote === null) return;
      // oxlint compares these with the file's own exports once it has collected all of them.
      const names = pinned(walkExportedRecursive(remote, this.visited));
      any_ = names.all.length !== 0;
      if (any_) {
        const hasher = pinned(FxHasher.default());
        hasher.writeU64(wrapU64(u64(node.end) << 32n) | u64(node.start));
        this.order.insert(hasher.finish(), this.allExportNames.length);
        this.allExportNames.push([node, names]);
      }
    } else {
      const maps2 = this.maps;
      if (maps2 === null) return;
      const f = (maps: Pinned<ExportMaps>): [Pinned<ExportMaps>, ExportMap] | null => {
        const exportMap = maps.get(source[0]);
        if (exportMap === null) return null;
        return [maps, exportMap];
      };
      const exportMaps = f(maps2);
      if (exportMaps === null) return;
      const [maps, remoteExports] = exportMaps;
      if (remoteExports.hasErrors()) {
        const errors = pinned(remoteExports.errorsText());
        cx.report(source[1], PARSE_ERRORS).data("source", source[0]).data<Pinned<Buf>>("errors", errors).onExit(false).drop();
        return;
      }
      maps.forEach(remoteExports, (given, name) => {
        if (!isSame(name, DEFAULT)) {
          any_ = true;
          this.addNamed(name, node, ParentType.Other, parent, false);
          return;
        }
      });
    }
    if (!any_) {
      // oxlint's message has no trailing period.
      const message = this.isOxlint ? OXLINT_NO_NAMED_EXPORT : NO_NAMED_EXPORTS;
      cx.report(source[1], message).data("module_name", source[0]).onExit(false).drop();
    }
  }

  /** `Program:exit` */
  report(this: Pinned<Exports>): void {
    const { cx, isOxlint } = this;
    for (const item of this.named.all()) {
      const nodes = item.nodes;
      // `removeTypescriptFunctionOverloads`
      let kept = 0;
      for (let i = 0; i < nodes.length; i++) if (nodes.room[i].parent !== ParentType.TsDeclareFunction) swap(nodes.room, kept++, i);
      nodes.length = kept;
      const name = item.name;
      const nodes2 = nodes.all();
      const exportNodes: [ExportNode, Lasting<ExportNode[]>] | null =
        nodes2.length > 0 ? (1 !== nodes2.length ? [nodes2[0], subarray(nodes2, 1)] : null) : null;
      if (exportNodes === null) continue;
      const [first, rest] = exportNodes;
      if (isOxlint) {
        // oxlint reports it once, and only if one of them is in an `export { .. }` list.
        if (nodes2.some(x => x.parent === ParentType.ExportSpecifier)) {
          const gone = pinned(
            cx
              .report(first.at, MULTIPLE_EXPORTS)
              .data("name", name)
              .labelsWith(labels => {
                for (const node of rest) labels.push(node.at, "");
              }),
          );
          gone.drop();
        }
        continue;
      }
      if (isTypescriptNamespaceMerging(nodes2)) continue;
      for (const node of nodes2) {
        if (node.shouldSkipTypescriptNamespace(nodes2)) continue;
        if (isSame(name, DEFAULT)) cx.report(node.at, MULTIPLE_DEFAULT_EXPORTS).drop();
        else cx.report(node.at, MULTIPLE_EXPORTS).data("name", name).drop();
      }
    }
  }
}

/** True if the export is a specifier in an `export { .. }` list. */
function isNamedExportSpecifier(exportEntry: Pinned<ExportEntry>, file: File): boolean {
  "use inline";
  // An entry made from an `import` plus an `export { a }` has the import's span, which can be before the export
  // statement.
  return (
    exportEntry.statementSpan.start > exportEntry.span.start ||
    findNextTokenWithin(file, Span.before(exportEntry.statementSpan.start, exportEntry.span), letters("{")) !== null
  );
}

/**
 * Returns the names that `module` exports, including through `export *`. Skips modules already in `visited` and
 * anything in a `node_modules`.
 */
function walkExportedRecursive(
  module: Loaded,
  visited: Pinned<HashSet<ModuleId, typeof OfModulesModuleId>>,
): HashSet<Bytes, typeof OfBytes4> {
  const result = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const pending = pinned(vecOf([module]));
  while (pending.length > 0) {
    const at = pending.pop();
    const iterator = split(at.path(), letters("/"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isText(next, "node_modules")) {
        found = true;
        break;
      }
    }
    if (found || !visited.insert(at.module)) continue;
    for (const exportedBinding of at.record.exportedBindings) result.insert(exportedBinding);
    for (const starExportEntry of at.record.starExportEntries) {
      const loadedModule = at.getLoadedModule(starExportEntry);
      if (loadedModule === null) continue;
      pending.push(loadedModule);
    }
  }
  return result.moved();
}
