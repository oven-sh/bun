"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { KNOWN_type, type SemaAtom, atomIsSome, bun_bundle, macro } from "../atom.ts";
import { type BoundInInArena, type Decl, DeclKind, ParentKind, symbolIdIsSome } from "../bind/index.ts";
import { Decisions, FoldError, type FoldErrorKind, FoldErrorKindTag } from "../fold.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import {
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_TYPE_ONLY,
  FnBodyKind,
  type ImportEquals,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type ImportId,
  PatKindTag,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  TypeNodeKindTag,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdIsSome,
  fileInImportAttribute,
  fileInIsTypeOnlyExport,
  fileInIsTypeOnlyImport,
  fileInStatementImportAttributes,
  importSpecIdFrom,
  paramIdFrom,
  stmtIdFrom,
  typeNodeIdFrom,
} from "../hir.ts";
import { fileInHasTypescriptSemantics } from "../hir/runtime-syntax.ts";
import { ImportSite, type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind, type ScanInputs } from "../import-sites.ts";
import { type ImportUses, computeImportUses, namesEval } from "./import-uses.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { positionSetContains } from "../util.ts";

function hasMacroType(hir: Pinned<FileInInArena>, attributes: ExprId): boolean {
  return fileInImportAttribute(hir, attributes, KNOWN_type) === macro;
}

export function isMacroImport(hir: Pinned<FileInInArena>, import_: ImportId): boolean {
  "use inline";
  return atomIsSome(hir.imports[import_].spec) && hasMacroType(hir, hir.imports[import_].attributes);
}

export function isRuntimeImport(hir: Pinned<FileInInArena>, import_: ImportId): boolean {
  const spec = hir.imports[import_].spec;
  return !fileInIsTypeOnlyImport(hir, import_) && atomIsSome(spec) && spec !== bun_bundle && !isMacroImport(hir, import_);
}

class StatementSites implements Value {
  constructor(
    readonly sites: Inline<Pinned<Vec<ImportSite>>>,
    public firstRuntimeImport: ImportId | null,
    public hasImportEqualsRequire: boolean,
    readonly errors: Inline<Pinned<Vec<FoldError>>>,
  ) {}

  moved(): StatementSites {
    return new StatementSites(this.sites.moved(), this.firstRuntimeImport, this.hasImportEqualsRequire, this.errors.moved());
  }
}

export function scanStatements(
  inputs: Pinned<ScanInputs>,
  uses: Pinned<ImportUses> | null,
  sites: Pinned<Vec<ImportSite>>,
): StatementSites {
  const { hir, bound, decisions } = inputs;
  const result = pinned(
    new StatementSites(sites.moved(), /* firstRuntimeImport */ null, /* hasImportEqualsRequire */ false, /* errors */ new Vec<FoldError>()),
  );
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const stmt = stmtIdFrom(all[i]);
    if (decisions.isDeadStmt(stmt)) continue;
    const site = statementSite(hir, bound, stmt, uses);
    if (site === null) continue;
    const [kind, spec] = site;
    if (kind.kind === ImportSiteKindTag.Import) {
      const import_ = kind.value;
      if (result.firstRuntimeImport === null && isRuntimeImport(hir, import_)) result.firstRuntimeImport = import_;
    }
    result.hasImportEqualsRequire ||= kind.kind === ImportSiteKindTag.ImportEquals;
    const attributes = fileInStatementImportAttributes(hir, stmt);
    if (hasMacroType(hir, attributes)) {
      const error = macroExportError(kind);
      if (error !== null) result.errors.push(new FoldError(error, { kind: NodeDataKind.Stmt, value: stmt }));
    }
    result.sites.push(
      new ImportSite(
        kind,
        { kind: ImportSpecifierKind.Constant, value: spec },
        /* specifierNode */ EXPR_ID_NONE,
        attributes,
        /* isHostValue */ false,
      ),
    );
  }
  const list = hir.importEquals;
  const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  for (let index = 0; index < importEqualss.length; index++) {
    const import_ = importEqualss[index];
    const parentOfStmt = bound.parentOfStmt(import_.stmt);
    if (parentOfStmt.kind === ParentKind.Module) {
      const namespace = parentOfStmt.value;
      if (bound.makesNamespaceObject(hir, namespace) && (import_.flags & FLAGS_AMBIENT) === 0 && !decisions.isDeadStmt(import_.stmt)) {
        const equalsSite = importEqualsSite(hir, index >>> 0);
        if (equalsSite !== null) {
          const [kind, spec] = equalsSite;
          result.hasImportEqualsRequire = true;
          result.sites.push(
            new ImportSite(
              kind,
              { kind: ImportSpecifierKind.Constant, value: spec },
              /* specifierNode */ EXPR_ID_NONE,
              /* attributes */ EXPR_ID_NONE,
              /* isHostValue */ false,
            ),
          );
        }
      }
    }
  }
  return result.moved();
}

/**
 * The import sites of the statements at the top level, each with its specifier, as `collectImportSites` finds them
 * where no such statement is dead and the file has no `import x = require()`.
 */
export function findStatementSites(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
): Vec<[ImportSiteKind, SemaAtom]> {
  const dropsUnusedImports = fileInHasTypescriptSemantics(hir) && !inputs.preservesUnusedImports;
  const uses: Pinned<ImportUses> | null = dropsUnusedImports ? computeImportUses(hir, bound, Decisions.default()) : null;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<[ImportSiteKind, u32]>());
  for (let i = from; i < to; i++) {
    const site = statementSite(hir, bound, stmtIdFrom(all[i]), uses);
    if (site === null) continue;
    vec.push(site);
  }
  return vec.moved();
}

/** What the names in a file tell without binding it. */
export class SitesByName implements Value {
  constructor(
    /** As `findStatementSites` finds them. */
    readonly sites: Pinned<Vec<[ImportSiteKind, SemaAtom]>>,
    /** One of the given names is evaluated where nothing in the file declares it. */
    readonly hasFreeName: boolean,
  ) {}
}

/**
 * `null` where only binding the file tells: something else declares a name that decides, or the file has code that is not
 * evaluated and that the names alone do not tell from code that is.
 */
export function findSitesByName(hir: Pinned<FileInInArena>, inputs: Pinned<FoldInputs>, names: Lasting<SemaAtom[]>): SitesByName | null {
  // The binder may have no stack for what is nested deeper than this.
  const holds = hir.hasModuleSyntax && (hir.withBodies !== null ? hir.withBodies.all() : []).length === 0;
  const holds2 =
    holds &&
    !hir.isFlow &&
    !hir.hasErrors &&
    !hir.hasParseDiagnostics &&
    !hir.ranOutOfStack &&
    hir.exprs.length <= MOST_EXPRS &&
    (hir.decorators !== null ? hir.decorators.all() : []).length === 0;
  const holds3 = holds2 && (hir.modules !== null ? hir.modules.all() : []).length === 0;
  const holds4 =
    holds3 &&
    (hir.enums !== null ? hir.enums.all() : []).length === 0 &&
    (hir.importEquals !== null ? hir.importEquals.all() : []).length === 0;
  let holds5: boolean =
    holds4 && (hir.jsx !== null ? hir.jsx.all() : []).length === 0 && !hir.classes.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
  if (holds5) {
    holds5 = !hir.members.some(x => {
      return x.key.kind === PropKeyKind.Computed;
    });
  }
  let isSimple2 = holds5;
  if (isSimple2) {
    const all = hir.fns;
    let found: boolean = false;
    for (const item of all) {
      if (item.body.kind === FnBodyKind.None) {
        const from = item.params.start;
        const end = (item.params.start + item.params.len) >>> 0;
        let holds: boolean = false;
        for (let i = from; i < end; i++) {
          const it = paramIdFrom(i);
          if (exprIdIsSome(hir.params[it].default_) || hir.pats[hir.params[it].pat].kind.kind !== PatKindTag.Ident) {
            holds = true;
            break;
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
    }
    isSimple2 = !found;
  }
  if (!isSimple2) return null;
  const imported = pinned(new Vec<u32>());
  const importedTypes = pinned(new Vec<u32>());
  const end = hir.imports.length;
  for (let import_ = 0; import_ < end; import_++) {
    if (hir.imports[import_].typeOnly) {
      const import2 = hir.imports[import_];
      const from = import2.named.start;
      const end = (import2.named.start + import2.named.len) >>> 0;
      const all: Lasting<u32[]> = [import2.default_, import2.namespace];
      for (const item of all) {
        if (!atomIsSome(item)) continue;
        importedTypes.push(item);
      }
      for (let i = from; i < end; i++) {
        const item = importSpecIdFrom(i);
        if (!!hir.importSpecs[item].typeOnly) continue;
        const atomAtom = hir.importSpecs[item].local;
        if (!atomIsSome(atomAtom)) continue;
        importedTypes.push(atomAtom);
      }
    } else {
      const import2 = hir.imports[import_];
      const from = import2.named.start;
      const end = (import2.named.start + import2.named.len) >>> 0;
      const all: Lasting<u32[]> = [import2.default_, import2.namespace];
      for (const item of all) {
        if (!atomIsSome(item)) continue;
        imported.push(item);
      }
      for (let i = from; i < end; i++) {
        const item = importSpecIdFrom(i);
        if (!!hir.importSpecs[item].typeOnly) continue;
        const atomAtom = hir.importSpecs[item].local;
        if (!atomIsSome(atomAtom)) continue;
        imported.push(atomAtom);
      }
    }
    const self = hir.imports[import_].named;
    const from = self.start;
    const end2 = (self.start + self.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const item = importSpecIdFrom(i);
      if (!hir.importSpecs[item].typeOnly) continue;
      importedTypes.push(hir.importSpecs[item].local);
    }
  }
  const deciding = pinned(new Vec<u32>());
  deciding.add(names);
  deciding.add(imported.all());
  deciding.add(importedTypes.all());
  const pats = hir.pats;
  const fns = hir.fns;
  const interfaces = hir.interfaces;
  const aliases = hir.aliases;
  const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
  for (const pat of pats) {
    const kind = pat.kind;
    const atom = kind.kind === PatKindTag.Ident ? kind.value : null;
    if (atom === null) continue;
    vec.push(atom);
  }
  for (const fn of fns) vec.push(fn.name);
  for (const classe of hir.classes) vec.push(classe.name);
  for (const interface2 of interfaces) vec.push(interface2.name);
  for (const aliase of aliases) vec.push(aliase.name);
  let left = vec.all();
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, imported.length]);
  const from = ref.value[0];
  const refEnd = ref.value[1];
  const isImportedTwice = anyFrom(from, refEnd, i => {
    const item = imported.room[i];
    return subarray(imported.room, 0, i).includes(item);
  });
  if (isImportedTwice) return null;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const local = left2[0];
    if (!atomIsSome(local)) continue;
    if (deciding.all().includes(local)) {
      found = true;
      break;
    }
  }
  if (found) return null;
  const operandsOfTypes = pinned(new Vec<u32>());
  for (const part of hir.interfaces) {
    const range = part.extends_.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    for (let i = rangeFrom; i < to; i++) {
      const base = typeNodeIdFrom(ids[i]);
      const kind = hir.types[base].kind;
      if (kind.kind === TypeNodeKindTag.Heritage) {
        let operand: ExprId = kind.expr;
        for (;;) {
          const kind = hir.exprs[operand].kind;
          if (kind.kind !== ExprKindTag.Dot) break;
          operand = kind.obj;
        }
        operandsOfTypes.push(operand);
      }
    }
  }
  for (const node of hir.types) {
    const kind = node.kind;
    if (kind.kind === TypeNodeKindTag.Typeof) {
      let operand: ExprId = kind.expr;
      for (;;) {
        const kind = hir.exprs[operand].kind;
        if (kind.kind !== ExprKindTag.Dot) break;
        operand = kind.obj;
      }
      operandsOfTypes.push(operand);
    } else if (kind.kind === TypeNodeKindTag.Heritage) {
      let operand: ExprId = kind.expr;
      for (;;) {
        const kind = hir.exprs[operand].kind;
        if (kind.kind !== ExprKindTag.Dot) break;
        operand = kind.obj;
      }
      const kind2 = hir.exprs[operand].kind;
      if (kind2.kind === ExprKindTag.Ident && deciding.all().includes(kind2.value) && !operandsOfTypes.all().includes(operand)) return null;
    }
  }
  sortPart(operandsOfTypes.room, 0, operandsOfTypes.length, (x, y) => exprIdCmp(x, y));
  const isUsed = pinned(vecOf(filled(imported.length, false)));
  let hasFreeName: boolean = false;
  const exprs = hir.exprs;
  const count = exprs.length;
  for (let i = 0; i < count; i++) {
    const node = exprs[i];
    if (namesEval(node)) return null;
    const kind = node.kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    if (!deciding.all().includes(name) || !(searchBy(operandsOfTypes.all(), x => exprIdCmp(x, i)) instanceof ThrownUsize)) continue;
    const all = imported.all();
    const place = positionFrom(0, all.length, i2 => all[i2] === name);
    if (place !== null) {
      isUsed.room[place] = true;
    } else {
      if (place === null && importedTypes.all().includes(name)) return null;
      hasFreeName = true;
    }
  }
  for (const export_ of hir.exports) {
    if (export_.typeOnly || export_.hasModuleSpecifier) continue;
    const fromStart = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = fromStart; i < end; i++) {
      const spec = exportSpecIdFrom(i);
      if (!!hir.exportSpecs[spec].typeOnly) continue;
      const all = imported.all();
      const place = positionFrom(0, all.length, i2 => all[i2] === hir.exportSpecs[spec].local);
      if (place !== null) {
        isUsed.room[place] = true;
      } else if (place === null) {
        const local = hir.exportSpecs[spec].local;
        if (deciding.all().includes(local)) return null;
      }
    }
  }
  const dropsUnusedImports = fileInHasTypescriptSemantics(hir) && !inputs.preservesUnusedImports;
  const range = hir.body.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const sites = pinned(new Vec<[ImportSiteKind, u32]>());
  for (let i = rangeFrom; i < to; i++) {
    const stmt = stmtIdFrom(ids[i]);
    const kind = hir.stmts[stmt].kind;
    let importSiteKind: [ImportSiteKind, SemaAtom] | null;
    if (kind.kind === StmtKindTag.Import) {
      const id = kind.value;
      const import_ = hir.imports[id];
      let isSite: boolean = !fileInIsTypeOnlyImport(hir, id) && atomIsSome(import_.spec);
      if (isSite) {
        const import2 = hir.imports[id];
        const fromStart = import2.named.start;
        const end = (import2.named.start + import2.named.len) >>> 0;
        const all: Lasting<u32[]> = [import2.default_, import2.namespace];
        const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
        for (const item of all) {
          if (!atomIsSome(item)) continue;
          vec.push(item);
        }
        for (let i2 = fromStart; i2 < end; i2++) {
          const item = importSpecIdFrom(i2);
          if (!!hir.importSpecs[item].typeOnly) continue;
          const atomAtom = hir.importSpecs[item].local;
          if (!atomIsSome(atomAtom)) continue;
          vec.push(atomAtom);
        }
        let locals = vec.all();
        let holds: boolean = dropsUnusedImports && locals.length > 0;
        if (holds) {
          let found: boolean = false;
          for (;;) {
            const left = locals;
            if (left.length === 0) break;
            locals = subarray(left, 1);
            const local = left[0];
            const all = imported.all();
            const position = positionFrom(0, all.length, i2 => all[i2] === local);
            if (position !== null && isUsed.room[position]) {
              found = true;
              break;
            }
          }
          holds = !found;
        }
        isSite = !holds;
      }
      importSiteKind = isSite ? [{ kind: ImportSiteKindTag.Import, value: id }, import_.spec] : null;
    } else {
      importSiteKind = statementSiteWithoutNames(hir, stmt);
    }
    if (importSiteKind === null) continue;
    sites.push(importSiteKind);
  }
  return new SitesByName(sites, hasFreeName);
}

const MOST_EXPRS: usize = 20000;

function macroExportError(kind: ImportSiteKind): FoldErrorKind | null {
  "use inline";
  if (kind.kind === ImportSiteKindTag.ExportStar) return { kind: FoldErrorKindTag.MacroInExportStar };
  if (kind.kind === ImportSiteKindTag.ExportFrom) return { kind: FoldErrorKindTag.MacroInExportFrom };
  return null;
}

function statementSite(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  stmt: StmtId,
  uses: Pinned<ImportUses> | null,
): [ImportSiteKind, SemaAtom] | null {
  const kind = hir.stmts[stmt].kind;
  if (kind.kind === StmtKindTag.Import) {
    const id = kind.value;
    const import_ = hir.imports[id];
    const isDropped = uses !== null && isUnusedImport(hir, bound, uses, id);
    const isSite = !fileInIsTypeOnlyImport(hir, id) && atomIsSome(import_.spec) && !isDropped;
    return isSite ? [{ kind: ImportSiteKindTag.Import, value: id }, import_.spec] : null;
  }
  return statementSiteWithoutNames(hir, stmt);
}

function statementSiteWithoutNames(hir: Pinned<FileInInArena>, stmt: StmtId): [ImportSiteKind, SemaAtom] | null {
  const kind = hir.stmts[stmt].kind;
  switch (kind.kind) {
    case StmtKindTag.ExportNamed: {
      const id = kind.value;
      const export_ = hir.exports[id];
      const isSite = export_.hasModuleSpecifier && !fileInIsTypeOnlyExport(hir, id) && atomIsSome(export_.spec);
      return isSite ? [{ kind: ImportSiteKindTag.ExportFrom, value: id }, export_.spec] : null;
    }
    case StmtKindTag.ExportStar: {
      const spec = kind.spec;
      const isSite = !kind.typeOnly && atomIsSome(spec);
      return isSite ? [{ kind: ImportSiteKindTag.ExportStar, value: stmt }, spec] : null;
    }
    case StmtKindTag.ImportEquals:
      return importEqualsSite(hir, kind.value);
    default:
      return null;
  }
}

function isUnusedImport(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, uses: Pinned<ImportUses>, import_: ImportId): boolean {
  let hasBinding: boolean = false;
  const self = hir.imports[import_].named;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const default_: Decl | null = atomIsSome(hir.imports[import_].default_) ? { kind: DeclKind.ImportDefault, value: import_ } : null;
  const namespace: Decl | null = atomIsSome(hir.imports[import_].namespace) ? { kind: DeclKind.ImportNamespace, value: import_ } : null;
  const all: Lasting<Decl[]> = default_ !== null ? [default_] : [];
  const decls: Lasting<Decl[]> = namespace !== null ? [namespace] : [];
  const vec = pinned(new Vec<Decl>());
  vec.add(all);
  vec.add(decls);
  for (let i = from; i < end; i++) vec.push({ kind: DeclKind.ImportSpec, value: importSpecIdFrom(i) });
  for (const symbol of vec.all()) {
    if (symbol.kind === DeclKind.ImportSpec && hir.importSpecs[symbol.value].typeOnly) continue;
    const boundSymbol = bound.declaredSymbol(symbol);
    if (symbolIdIsSome(boundSymbol) && positionSetContains(uses.usedAnywhere, boundSymbol)) return false;
    hasBinding = true;
  }
  return hasBinding;
}

function importEqualsSite(hir: Pinned<FileInInArena>, id: ImportEqualsId): [ImportSiteKind, SemaAtom] | null {
  const list = hir.importEquals;
  const import_ = (list !== null ? list.all() : [])[id];
  const target = import_.target;
  if (target.kind === ImportEqualsTargetKind.Require) {
    const spec = target.value;
    if (atomIsSome(spec) && (import_.flags & FLAGS_TYPE_ONLY) === 0) return [{ kind: ImportSiteKindTag.ImportEquals, value: id }, spec];
  }
  return null;
}
