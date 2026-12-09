"use on demand";
"use among threads";
import { orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, chunkByList, pinned, sortPart } from "../../../../rust/vec.ts";
import { bitOf, int } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { ExportSpec, type Import, ImportSpec } from "../../ast/decl.ts";
import { body } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

class ToDefault_OfImported extends Ptr<Stmt | null> {
  constructor(private readonly it: Pinned<Imported>) {
    super();
  }

  get(): Stmt | null {
    return this.it.default_;
  }

  set(x: Stmt | null): void {
    this.it.default_ = x;
  }
}

class ToNamedOfImported extends Ptr<Stmt | null> {
  constructor(private readonly it: Pinned<Imported>) {
    super();
  }

  get(): Stmt | null {
    return this.it.named;
  }

  set(x: Stmt | null): void {
    this.it.named = x;
  }
}

class ToNamespaceOfImported extends Ptr<Stmt | null> {
  constructor(private readonly it: Pinned<Imported>) {
    super();
  }

  get(): Stmt | null {
    return this.it.namespace;
  }

  set(x: Stmt | null): void {
    this.it.namespace = x;
  }
}

/** Disallow duplicate module imports. */
export class NoDuplicateImports implements Value {
  constructor(
    readonly includeExports: boolean,
    readonly allowSeparateTypeImports: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-duplicate-imports", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]).finish();
  }

  /**
   * oxlint's rule without `includeExports`. It walks the names imported by the file's top-level statements, and
   * compares each statement's first name with all the names before it. If the statement is reported, that name
   * doesn't count later. It only looks at imports without names if the file has no other imports.
   */
  checkImportsAsOxlint(cx: Pinned<Cx<NoDuplicateImports, Pinned<Vec<Entry>>>>): void {
    // A module that's imported only once can't be reported.
    const modules = pinned(new Vec<u32>(128));
    for (const stmt of body(cx.base.file).each(Stmt)) {
      const f = (it: Stmt): [Stmt, Import] | null => {
        const import2 = it.asImport();
        if (import2 === null) return null;
        return [it, import2];
      };
      const stmtF = f(stmt);
      if (stmtF === null) continue;
      modules.push(stmtF[1].spec().atom);
    }
    sortPart(modules.room, 0, modules.length, (x, y) => orderOf(x, y));
    const all = modules.all();
    const modulesAll = modules.all();
    const count = Math.min(all.length, modulesAll.length - 1);
    if (allFrom(0, count, i => all[i] !== modulesAll[1 + i])) return;
    const default2 = pinned(HashMap.default2_2<Name, Pinned<Imported>, typeof OfNameName>(OfNameName));
    for (const stmt of body(cx.base.file).each(Stmt)) {
      const f = (it: Stmt): [Stmt, Import] | null => {
        const import2 = it.asImport();
        if (import2 === null) return null;
        return [it, import2];
      };
      const stmtF = f(stmt);
      if (stmtF === null) continue;
      const [statement, import_] = stmtF;
      const default_ = import_.default() !== null;
      const namespace = import_.namespace() !== null;
      let default3 = default_;
      let namespace2 = namespace;
      let named: usize = import_.named().getLen(ImportSpec);
      let first: Type;
      if (default3) first = Type.ImportDefault;
      else if (namespace2) first = Type.Namespace;
      else if (named >= 1) first = Type.Named;
      else continue;
      const imported = default2.getOrInsertWith(import_.spec(), () => Imported.default());
      const isType = import_.isTypeOnly();
      const hasNames = imported.byImportType || imported.byOtherImports;
      if (hasNames && imported.canMerge(first, isType, this.allowSeparateTypeImports)) {
        const gone = pinned(
          cx
            .report(oxlintReportSpan(statement), IMPORT)
            .data("module", import_.spec())
            .labelsWith(labels => {
              const stmt = imported.first;
              const span = stmt !== null ? oxlintReportSpan(stmt) : null;
              labels.push(span ?? Span.default(), MERGED_WITH_IMPORT);
            }),
        );
        gone.drop();
        const type2 = first as Type;
        if (type2 === Type.ImportDefault) default3 = false;
        else if (type2 === Type.Namespace) namespace2 = false;
        else named--;
      }
      if (default3 || namespace2 || named > 0) {
        imported.byImportType ||= isType;
        imported.byOtherImports ||= !isType;
        if (imported.first === null) imported.first = statement;
      }
      const stmts: Lasting<[Aim<Stmt | null>, boolean][]> = [
        [new ToDefault_OfImported(imported), default3],
        [new ToNamespaceOfImported(imported), namespace2],
        [new ToNamedOfImported(imported), named > 0],
      ];
      for (const [slot, isImported] of stmts) if (isImported && aimed<Stmt | null>(slot) === null) aim<Stmt | null>(slot, statement);
    }
    if (default2.rows.keys.length !== 0) return;
    for (const stmt of body(cx.base.file).each(Stmt)) {
      const f = (it: Stmt): [Stmt, Import] | null => {
        const import2 = it.asImport();
        if (import2 === null) return null;
        return [it, import2];
      };
      const stmtF = f(stmt);
      if (stmtF === null) continue;
      const [statement, import_] = stmtF;
      const imported = default2.getOrInsertWith(import_.spec(), () => Imported.default());
      if (imported.first === null) imported.first = statement;
      const first = imported.first;
      if (!first.eq(statement)) {
        const gone = pinned(
          cx
            .report(oxlintReportSpan(statement), IMPORT)
            .data("module", import_.spec())
            .labelsWith(labels => {
              labels.push(oxlintReportSpan(first), MERGED_WITH_IMPORT);
            }),
        );
        gone.drop();
      }
    }
  }

  collect(statement: Stmt, cx: Pinned<Cx<NoDuplicateImports, Pinned<Vec<Entry>>>>): void {
    const kind = statement.kind();
    let module: Name | null;
    let ty: Type;
    let isTypeOnly: boolean;
    let isExport: boolean;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const ty2 =
          import_.namespace() !== null
            ? Type.Namespace
            : !import_.named().isEmpty(ImportSpec)
              ? Type.Named
              : import_.default() !== null
                ? Type.ImportDefault
                : Type.SideEffectImport;
        module = import_.spec();
        ty = ty2;
        isTypeOnly = import_.isTypeOnly();
        isExport = false;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const ty2 = export_.items().isEmpty(ExportSpec) ? Type.SideEffectImport : Type.Named;
        module = export_.spec();
        ty = ty2;
        isTypeOnly = export_.isTypeOnly();
        isExport = true;
        break;
      }
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const alias = kind.alias;
        const typeOnly = kind.typeOnly;
        const ty2 = alias !== null ? Type.Namespace : Type.ExportAll;
        module = spec;
        ty = ty2;
        isTypeOnly = typeOnly;
        isExport = true;
        break;
      }
      default:
        return;
    }
    const rawModule = module !== null ? module.bytes() : OF_TEXT_TABLE;
    const module2 = trimJsWhitespace(rawModule);
    const name = module !== null ? module.atom : null;
    if (module2.length !== 0) {
      cx.state.push(
        new Entry(statement, module2, name !== null && module2.length === rawModule.length ? name : null, ty, isTypeOnly, isExport),
      );
    }
  }

  /** ESLint's `shouldReportImportExport`, against either the exports or the imports in `previous`. */
  shouldReport(entry: Entry, previous: Lasting<Entry[]>, exports: boolean): boolean {
    "use inline";
    return previous.some(
      x => x.isExport === exports && (!this.allowSeparateTypeImports || x.isTypeOnly === entry.isTypeOnly) && canBeMerged(entry, x),
    );
  }

  static new(options: Lasting<Json[]>): NoDuplicateImports {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoDuplicateImports(
      objectBoolOr(options2, "includeExports", false),
      objectBoolOr(options2, "allowSeparateTypeImports", false),
    );
  }

  narrow(file: File): On {
    if (this.includeExports) return On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]).finish();
    if (!(this.includeExports as boolean) && file.language.isOxlint) return On.new().finish();
    return On.new().withStmts([StmtTag.Import]).finish();
  }

  start(file: File): Pinned<Vec<Entry>> | null {
    const hasAny =
      file.hasStmts([StmtTag.Import]) ||
      (this.includeExports && file.hasStmtsStmtStmtTagAndStmtStmtTag([StmtTag.ExportNamed, StmtTag.ExportStar]));
    return hasAny ? new Vec<Entry>() : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoDuplicateImports, Pinned<Vec<Entry>>>>): void {
    this.collect(statement, cx);
  }

  finish(cx: Pinned<Cx<NoDuplicateImports, Pinned<Vec<Entry>>>>): void {
    const entries = pinned(cx.state.taken());
    const isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint && !this.includeExports) {
      if (
        cx.base.file.stmtsOf(StmtTag.Import).some(x => {
          const it = Stmt.fromRaw(cx.base.file, x);
          const import2 = it.asImport();
          return import2 !== null && trimJsWhitespace(import2.spec().bytes()).length !== 0;
        })
      ) {
        this.checkImportsAsOxlint(cx);
      }
      return;
    }
    // A module that's mentioned only once can't be reported.
    const all = entries.all();
    const names = pinned(new Vec<u32>(128));
    for (const item of all) {
      const name = item.name;
      if (name === null) continue;
      names.push(name);
    }
    sortPart(names.room, 0, names.length, (x, y) => orderOf(x, y));
    if (names.length === entries.length) {
      const all = names.all();
      const namesAll = names.all();
      const count = Math.min(all.length, namesAll.length - 1);
      if (allFrom(0, count, i => all[i] !== namesAll[1 + i])) return;
    }
    // oxlint only looks at imports without names if the file has no other imports.
    if (isOxlint && entries.all().some(x => !x.isExport && x.ty !== Type.SideEffectImport))
      entries.retain(it => it.isExport || it.ty !== Type.SideEffectImport);
    // oxlint visits all of a file's imports before its exports.
    mergeSortSliceBy(entries.all(), (a, b) => {
      const order = orderOfBytes(a.module, b.module);
      let x: int;
      if (order !== 0) {
        x = order;
      } else {
        const x2 = isOxlint && a.isExport;
        const x3 = isOxlint && b.isExport;
        x = bitOf(x2) - bitOf(x3);
      }
      const x3 = x !== 0 ? x : orderOf(a.statement.span().start, b.statement.span().start);
      return x3;
    });
    for (const moduleEntries of chunkByList(entries.all(), (a, b) => isSame(a.module, b.module))) {
      // One entry of each kind among those before `entry`. There are 20 kinds.
      const previous = pinned(new Vec<Entry>(160));
      for (const entry of moduleEntries) {
        const messages: [[Message, boolean], [Message, boolean]] = entry.isExport
          ? [
              [EXPORT, true],
              [EXPORT_AS, false],
            ]
          : [
              [IMPORT, false],
              [IMPORT_AS, true],
            ];
        const messages2: Lasting<[Message, boolean][]> = [messages[0], messages[1]];
        for (const [message, exports] of messages2) {
          if (this.shouldReport(entry, previous.all(), exports)) {
            const reportSpan = isOxlint ? oxlintReportSpan(entry.statement) : entry.statement.span();
            const gone = pinned(
              cx
                .report(reportSpan, message)
                .data("module", entry.module)
                .labelsWith(labels => {
                  const span = moduleEntries.length > 0 ? oxlintReportSpan(moduleEntries[0].statement) : null;
                  const first = span ?? Span.default();
                  const isImport = message.id === IMPORT.id;
                  labels.push(first, isImport ? MERGED_WITH_IMPORT : "Can be merged with this");
                }),
            );
            gone.drop();
            // oxlint reports a statement only once.
            if (isOxlint) break;
          }
        }
        if (!previous.all().some(x => x.ty === entry.ty && x.isTypeOnly === entry.isTypeOnly && x.isExport === entry.isExport))
          previous.push(entry);
      }
    }
  }
}

const IMPORT: Message = Message.new("import", "'{{module}}' import is duplicated.");

const IMPORT_AS: Message = Message.new("importAs", "'{{module}}' import is duplicated as export.");

const EXPORT: Message = Message.new("export", "'{{module}}' export is duplicated.");

const EXPORT_AS: Message = Message.new("exportAs", "'{{module}}' export is duplicated as import.");

/** ESLint's `getImportExportType`. */
const enum Type {
  /** `ImportSpecifier`, `ExportSpecifier` */
  Named,
  /** `ImportNamespaceSpecifier`, `ExportNamespaceSpecifier` */
  Namespace,
  ImportDefault,
  ExportAll,
  SideEffectImport,
}

/** An import or export from a module. */
export class Entry implements Value {
  constructor(
    readonly statement: Stmt,
    readonly module: Bytes,
    /** The atom number of the module's name, if that name equals `module`, meaning nothing was trimmed off it. */
    readonly name: u32 | null,
    readonly ty: Type,
    readonly isTypeOnly: boolean,
    readonly isExport: boolean,
  ) {}
}

/** ESLint's `isImportExportCanBeMerged`. */
function canBeMerged(a: Entry, b: Entry): boolean {
  const holds =
    (a.isTypeOnly &&
      b.isTypeOnly &&
      ((a.ty === Type.ImportDefault && b.ty === Type.Named) || (b.ty === Type.ImportDefault && a.ty === Type.Named))) ||
    holdsFor(a.ty === Type.ExportAll && holdsFor(b.ty, ty => ty !== Type.ExportAll && (ty as Type) !== Type.SideEffectImport), it => it);
  const holds2 =
    holds || holdsFor(b.ty === Type.ExportAll && holdsFor(a.ty, ty => ty !== Type.ExportAll && ty !== Type.SideEffectImport), it => it);
  return !(holds2 || (a.ty === Type.Namespace && b.ty === Type.Named) || (b.ty === Type.Namespace && a.ty === Type.Named));
}

const MERGED_WITH_IMPORT: string = "Can be merged with this import";

/** Where oxlint reports: at an import's specifier, or at an export's first name. */
function oxlintReportSpan(statement: Stmt): Span {
  const kind = statement.kind();
  let specificSpan: Span | null;
  if (kind.kind === StmtKindTag.Import) {
    specificSpan = statement.moduleSpecifierSpan();
  } else if (kind.kind === StmtKindTag.ExportNamed) {
    const export_ = kind.value;
    const items = export_.items().first(ExportSpec);
    specificSpan = items !== null ? items.span() : null;
  } else {
    specificSpan = null;
  }
  return specificSpan ?? statement.span();
}

/** oxlint's state for the names imported from a module so far. */
class Imported implements Value {
  constructor(
    public byImportType: boolean,
    public byOtherImports: boolean,
    /** The first statement that counts. */
    public first: Stmt | null,
    /** The first statements that import a namespace, names, and the default. */
    public namespace: Stmt | null,
    public named: Stmt | null,
    public default_: Stmt | null,
  ) {}

  moved(): Imported {
    return new Imported(this.byImportType, this.byOtherImports, this.first, this.namespace, this.named, this.default_);
  }

  become(this: Pinned<Imported>, other: Imported): void {
    this.byImportType = other.byImportType;
    this.byOtherImports = other.byOtherImports;
    this.first = other.first;
    this.namespace = other.namespace;
    this.named = other.named;
    this.default_ = other.default_;
  }

  static default(): Imported {
    return new Imported(
      /* byImportType */ false,
      /* byOtherImports */ false,
      null,
      /* namespace */ null,
      /* named */ null,
      /* default_ */ null,
    );
  }

  /**
   * oxlint's `can_merge_imports`. `first` is the kind of a statement's first name. `isType` means the statement is
   * an `import type`.
   */
  canMerge(this: Pinned<Imported>, first: Type, isType: boolean, allowSeparateTypeImports: boolean): boolean {
    if (
      isType &&
      !this.byOtherImports &&
      ((first === Type.ImportDefault && this.named !== null) || (first === Type.Named && this.default_ !== null))
    )
      return false;
    const isSeparate = isType ? this.byOtherImports && !this.byImportType : this.byImportType;
    if (allowSeparateTypeImports && isSeparate) return false;
    if (first === Type.Named)
      return (
        this.named !== null ||
        (this.default_ !== null &&
          !(this.default_ === null || this.namespace === null
            ? this.default_ === null && this.namespace === null
            : this.default_.eq(this.namespace)))
      );
    if (first === Type.Namespace)
      return (
        (this.namespace !== null || this.default_ !== null) &&
        !(
          this.named !== null &&
          (this.named === null || this.default_ === null ? this.named === null && this.default_ === null : this.named.eq(this.default_))
        )
      );
    return true;
  }
}
