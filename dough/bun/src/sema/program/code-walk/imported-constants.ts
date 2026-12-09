"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../../rust/lists.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, chunkByList, filled, isSameList, mappedList, pinned, roomy, sortPart, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, bitsOf, subarray } from "dough";
import { OfBuf, OfBytes4, OfU32 as ManualsOfU32, OfU32AndAtomAtom, OfU32AndSymbolId } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { sortByU32, sortByU64 } from "../../../model/sort-by-number.ts";
import { EntryKind, HashMap, Keys } from "../../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_default, OfU32 as AtomOfU32, type SemaAtom, atomIsNone, atomIsSome } from "../../atom.ts";
import { type Decl, DeclKind, type SymbolId, symbolIdCmp } from "../../bind/index.ts";
import { BindingInitializerKind, BindingKind, BindingTag } from "../../bind/runtime.ts";
import { type Constant, ConstantKind, FoldedValueKind, equalsConstant } from "../../fold.ts";
import { type StoredByMocks, StoredByMocksKind } from "../../fold/inputs.ts";
import { type ExprId, ImportedConstant, type ImportedName, type StmtId, StmtKindTag, stmtIdFrom } from "../../hir.ts";
import { EXPR_FLAGS_RESOLVED_AT_RUNTIME, fileInExprFlags } from "../../hir/expr-flags.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag } from "../../import-sites.ts";
import { ModuleFormat } from "../../module-format.ts";
import { sliceIn } from "../../program.ts";
import { NOT_LOADED } from "../code-barrels.ts";
import { candidatesOf, fileOf, fileOfCandidate } from "../code-imports.ts";
import type { CodeLoadContext, ParsedCodeFile } from "../code-load.ts";
import { type WalkState, type WalkedFile, findFilesRequiredInPlaceOfOthers, foldParsedFileAgain } from "../code-walk.ts";
import { type CodeFile, CodeResolutionKind, type ComputedCandidate, SiteResolutionKind } from "../../resolve/code.ts";
import "../../session.ts";
import { sharedSortUnstable6 } from "../../util.ts";
import { numberOfPair } from "../../../sort-by-number/index.ts";
import { GuardedBy, GuardedBy2 } from "../../../threading/guarded.ts";

const enum ExportKind {
  Unknown,
  NotLoaded,
  Missing,
  Ambiguous,
  Variable,
  Namespace,
}
type Export =
  | { readonly kind: ExportKind.Unknown }
  | { readonly kind: ExportKind.NotLoaded }
  | { readonly kind: ExportKind.Missing }
  | { readonly kind: ExportKind.Ambiguous }
  | { readonly kind: ExportKind.Variable; readonly file: u32; readonly symbol: SymbolId; readonly value: Constant | null }
  | { readonly kind: ExportKind.Namespace; readonly value: u32 };

function exportIsSameBinding(self: Export, other: Export): boolean {
  if (self.kind === ExportKind.Variable && other.kind === ExportKind.Variable) {
    const { file, symbol } = self;
    const { file: otherFile, symbol: otherSymbol } = other;
    return file === otherFile && symbol === otherSymbol;
  }
  if (self.kind === ExportKind.Namespace && other.kind === ExportKind.Namespace) {
    const file = self.value;
    const otherFile = other.value;
    return file === otherFile;
  }
  return false;
}

export class NamesLookedUp implements Value {
  constructor(
    readonly parsedSince: Inline<Pinned<Vec<u32>>>,
    readonly mockingSince: Inline<Pinned<Vec<u32>>>,
    readonly withSharedTypesSince: Inline<Pinned<Vec<u32>>>,
    readonly readers: Inline<Pinned<Vec<[u32, u32]>>>,
    public readerCountWithoutRepeats: usize,
    /** By importing file: for each of its imported names, the file that holds the variable, or `NO_HOLDER`. */
    readonly holders: Inline<Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>>>,
    /** By file. They depend only on the statements of the files, so folding a file again does not change them. */
    readonly stars: Inline<Pinned<Vec<Pinned<Stars> | null>>>,
    readonly everParsed: Inline<Pinned<HashSet<u32, typeof ManualsOfU32>>>,
    public hasNewFiles: boolean,
    readonly replacements: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
    public fileCountOfReplacements: usize,
    readonly mocked: Inline<Pinned<HashSet<u32, typeof ManualsOfU32>>>,
    readonly mockedVariables: Inline<Pinned<HashSet<[u32, SymbolId], typeof OfU32AndSymbolId>>>,
    public mocksAnyFile: boolean,
    readonly formsOfSharedTypes: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Vec<u32>>, typeof OfBuf>>>,
    readonly formsThatShareAModule: Inline<Pinned<HashSet<u32, typeof ManualsOfU32>>>,
  ) {}

  moved(): NamesLookedUp {
    return new NamesLookedUp(
      this.parsedSince.moved(),
      this.mockingSince.moved(),
      this.withSharedTypesSince.moved(),
      this.readers.moved(),
      this.readerCountWithoutRepeats,
      this.holders.moved(),
      this.stars.moved(),
      this.everParsed.moved(),
      this.hasNewFiles,
      this.replacements.moved(),
      this.fileCountOfReplacements,
      this.mocked.moved(),
      this.mockedVariables.moved(),
      this.mocksAnyFile,
      this.formsOfSharedTypes.moved(),
      this.formsThatShareAModule.moved(),
    );
  }

  become(this: Pinned<NamesLookedUp>, other: NamesLookedUp): void {
    this.parsedSince.become(other.parsedSince);
    this.mockingSince.become(other.mockingSince);
    this.withSharedTypesSince.become(other.withSharedTypesSince);
    this.readers.become(other.readers);
    this.readerCountWithoutRepeats = other.readerCountWithoutRepeats;
    this.holders.become(other.holders);
    this.stars.become(other.stars);
    this.everParsed.become(other.everParsed);
    this.hasNewFiles = other.hasNewFiles;
    this.replacements.become(other.replacements);
    this.fileCountOfReplacements = other.fileCountOfReplacements;
    this.mocked.become(other.mocked);
    this.mockedVariables.become(other.mockedVariables);
    this.mocksAnyFile = other.mocksAnyFile;
    this.formsOfSharedTypes.become(other.formsOfSharedTypes);
    this.formsThatShareAModule.become(other.formsThatShareAModule);
  }

  static default(): NamesLookedUp {
    "use inline";
    return new NamesLookedUp(
      /* parsedSince */ new Vec<u32>(),
      /* mockingSince */ new Vec<u32>(),
      /* withSharedTypesSince */ new Vec<u32>(),
      /* readers */ new Vec<[u32, u32]>(),
      /* readerCountWithoutRepeats */ 0,
      /* holders */ HashMap.default2(ManualsOfU32),
      new Vec<Pinned<Stars> | null>(),
      /* everParsed */ HashSet.default2(ManualsOfU32),
      /* hasNewFiles */ false,
      /* replacements */ HashMap.default2(OfBytes4),
      /* fileCountOfReplacements */ 0,
      /* mocked */ HashSet.default2(ManualsOfU32),
      /* mockedVariables */ HashSet.default2(OfU32AndSymbolId),
      /* mocksAnyFile */ false,
      /* formsOfSharedTypes */ HashMap.default2(OfBuf),
      /* formsThatShareAModule */ HashSet.default2(ManualsOfU32),
    );
  }

  noteParsedFile(this: Pinned<NamesLookedUp>, file: u32, parsed: Pinned<ParsedCodeFile>): void {
    this.parsedSince.push(file);
    const more = this.everParsed.insert(file);
    this.hasNewFiles ||= more;
    if (
      parsed.code.analyzed.analysis.importSites.some(x => {
        return x.kind.kind === ImportSiteKindTag.MockModule;
      })
    ) {
      this.mockingSince.push(file);
    }
    if (parsed.code.targets.all().some(x => x.hasTypeOfSharedKind)) this.withSharedTypesSince.push(file);
  }

  dropRepeatedReaders(this: Pinned<NamesLookedUp>): void {
    if (this.readerCountWithoutRepeats === 0) {
      this.readerCountWithoutRepeats = this.readers.length;
      return;
    }
    if (this.readers.length > 2 * this.readerCountWithoutRepeats) {
      sortByU64(this.readers.all(), pair => numberOfPair(pair[0], pair[1]));
      this.readers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
      this.readerCountWithoutRepeats = this.readers.length;
    }
  }
}

class Stars implements Value {
  constructor(
    readonly statements: Inline<Pinned<Vec<[StmtId, boolean]>>>,
    readonly firstWithName: Inline<Pinned<HashMap<SemaAtom, u32, typeof AtomOfU32>>>,
  ) {}

  static default(): Stars {
    "use inline";
    return new Stars(new Vec<[u32, boolean]>(), HashMap.default2(AtomOfU32));
  }

  seesEveryName(this: Pinned<Stars>): boolean {
    "use inline";
    return this.statements.all().every(x => !x[1]);
  }
}

class FirstTargets implements Value {
  constructor(
    readonly startOfFile: Inline<Pinned<HashMap<u32, u32, typeof ManualsOfU32>>>,
    readonly ofSites: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): FirstTargets {
    return new FirstTargets(this.startOfFile.moved(), this.ofSites.moved());
  }

  become(this: Pinned<FirstTargets>, other: FirstTargets): void {
    this.startOfFile.become(other.startOfFile);
    this.ofSites.become(other.ofSites);
  }

  static default(): FirstTargets {
    "use inline";
    return new FirstTargets(HashMap.default2(ManualsOfU32), new Vec<u32>());
  }
}

class SpareTables implements Value {
  constructor(
    readonly resolved: Inline<Pinned<HashMap<[u32, SemaAtom], Export | null, typeof OfU32AndAtomAtom>>>,
    readonly firstTargetsOfSites: Inline<Pinned<FirstTargets>>,
    readonly filesRead: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): SpareTables {
    return new SpareTables(this.resolved.moved(), this.firstTargetsOfSites.moved(), this.filesRead.moved());
  }

  become(this: Pinned<SpareTables>, other: SpareTables): void {
    this.resolved.become(other.resolved);
    this.firstTargetsOfSites.become(other.firstTargetsOfSites);
    this.filesRead.become(other.filesRead);
  }

  static default(): SpareTables {
    "use inline";
    return new SpareTables(HashMap.default2(OfU32AndAtomAtom), FirstTargets.default(), new Vec<u32>());
  }
}

class Exports implements Value {
  constructor(
    readonly files: Lasting<Pinned<WalkedFile>[]>,
    readonly replacements: Pinned<HashMap<Bytes, u32, typeof OfBytes4>>,
    readonly mocked: Pinned<HashSet<u32, typeof ManualsOfU32>>,
    readonly mockedVariables: Pinned<HashSet<[u32, SymbolId], typeof OfU32AndSymbolId>>,
    readonly mocksAnyFile: boolean,
    readonly formsThatShareAModule: Pinned<HashSet<u32, typeof ManualsOfU32>>,
    readonly resolved: Inline<Pinned<HashMap<[u32, SemaAtom], Export | null, typeof OfU32AndAtomAtom>>>,
    readonly stars: Lasting<(Pinned<Stars> | null)[]>,
    readonly filesWithStarsInProgress: Inline<Pinned<Vec<u32>>>,
    readonly firstTargetsOfSites: Inline<Pinned<FirstTargets>>,
    readonly filesRead: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Exports {
    return new Exports(
      this.files,
      this.replacements,
      this.mocked,
      this.mockedVariables,
      this.mocksAnyFile,
      this.formsThatShareAModule,
      this.resolved.moved(),
      this.stars,
      this.filesWithStarsInProgress.moved(),
      this.firstTargetsOfSites.moved(),
      this.filesRead.moved(),
    );
  }

  static new(files: Lasting<Pinned<WalkedFile>[]>, lookedUp: Pinned<NamesLookedUp>, stars: Lasting<(Pinned<Stars> | null)[]>): Exports {
    "use inline";
    return new Exports(
      files,
      lookedUp.replacements,
      lookedUp.mocked,
      lookedUp.mockedVariables,
      lookedUp.mocksAnyFile,
      lookedUp.formsThatShareAModule,
      /* resolved */ HashMap.default2(OfU32AndAtomAtom),
      stars,
      /* filesWithStarsInProgress */ new Vec<u32>(),
      FirstTargets.default(),
      /* filesRead */ new Vec<u32>(),
    );
  }

  reusing(this: Pinned<Exports>, spare: Pinned<SpareTables>): Exports {
    "use inline";
    this.resolved.become(spare.resolved.moved());
    this.firstTargetsOfSites.become(spare.firstTargetsOfSites.moved());
    this.filesRead.become(spare.filesRead.moved());
    return this.moved();
  }

  intoSpareTables(this: Pinned<Exports>): SpareTables {
    const spare = pinned(new SpareTables(this.resolved.moved(), this.firstTargetsOfSites.moved(), this.filesRead.moved()));
    spare.resolved.clear();
    spare.firstTargetsOfSites.startOfFile.clear();
    spare.firstTargetsOfSites.ofSites.length = 0;
    spare.filesRead.length = 0;
    return spare.moved();
  }

  targetOfSite(this: Pinned<Exports>, file: u32, site: ImportSiteKind): u32 | ThrownImportedConstantsExport {
    const walked = this.files[file];
    const parsed = walked.parsed;
    const code = parsed !== null ? parsed.code : null;
    if (code === null) return new ThrownImportedConstantsExport({ kind: ExportKind.Unknown });
    const codeSite = code.analyzed.analysis.importSiteIndex(site);
    if (codeSite === null) return new ThrownImportedConstantsExport({ kind: ExportKind.Unknown });
    const resolution = code.resolutions.room[codeSite];
    if (!(resolution.kind === SiteResolutionKind.Constant && resolution.value.kind === CodeResolutionKind.File)) {
      return new ThrownImportedConstantsExport({ kind: ExportKind.Unknown });
    }
    const firstTargets = this.firstTargetsOfSites;
    const { startOfFile, ofSites } = firstTargets;
    const entry = startOfFile.entry(file);
    let x: Aim<u32>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = oneOf<u32>(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const start = ofSites.length;
      const all = code.resolutions.all();
      let state: u32 = 0;
      for (const item of all) {
        let file: CodeFile | null;
        let candidates: Lasting<ComputedCandidate[]>;
        if (item.kind === SiteResolutionKind.Constant) {
          const resolution = item.value;
          file = fileOf(resolution);
          candidates = [];
        } else {
          const resolution = item.value;
          file = null;
          candidates = candidatesOf(resolution);
        }
        const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
        let count = 0;
        for (const codeFile of codeFiles) count++;
        for (const candidate of candidates) {
          if (fileOfCandidate(candidate) === null) continue;
          count++;
        }
        const count2 = count >>> 0;
        const old = state;
        state = (state + count2) >>> 0;
        ofSites.push(old);
      }
      const at = it.rows.add(it.hash, it.key, start);
      x = oneOf<u32>(it.rows.values.room, at);
    }
    const start = aimed<u32>(x);
    const place = ofSites.room[start + codeSite];
    const target = walked.targets.room[place];
    if (target === NOT_LOADED) return new ThrownImportedConstantsExport({ kind: ExportKind.NotLoaded });
    const required = code.targets.room[place].required;
    const required2: u32 | null = required !== null ? this.replacements.get(required) : null;
    return required2 ?? target;
  }

  resolveInTarget(this: Pinned<Exports>, file: u32, site: ImportSiteKind, name: SemaAtom): Export {
    const target = this.targetOfSite(file, site);
    if (!(target instanceof ThrownImportedConstantsExport)) return this.resolve(target, name);
    const unresolved = target.error;
    return unresolved;
  }

  namespaceOfTarget(this: Pinned<Exports>, file: u32, site: ImportSiteKind): Export {
    const target = this.targetOfSite(file, site);
    if (!(target instanceof ThrownImportedConstantsExport)) return { kind: ExportKind.Namespace, value: target };
    const unresolved = target.error;
    return unresolved;
  }

  resolveVariable(this: Pinned<Exports>, file: u32, symbol: SymbolId): Export {
    const files = this.files;
    const parsed = files[file].parsed;
    if (parsed === null) return { kind: ExportKind.Unknown };
    const { hir, bound } = parsed.parse;
    if (bound.bindingKind(symbol) === BindingKind.Import) {
      const result = bound.symbol(symbol).decls.find(item => !isTypeDeclaration(item)) ?? null;
      if (result !== null && result.kind === DeclKind.ImportSpec) {
        const spec = result.value;
        if (!hir.importSpecs[spec].typeOnly) {
          const site: ImportSiteKind = { kind: ImportSiteKindTag.Import, value: hir.importSpecs[spec].import_ };
          return this.resolveInTarget(file, site, hir.importSpecs[spec].imported);
        }
      }
      if (result !== null && result.kind === DeclKind.ImportDefault) {
        const import_ = result.value;
        return this.resolveInTarget(file, { kind: ImportSiteKindTag.Import, value: import_ }, KNOWN_default);
      }
      if (result !== null && result.kind === DeclKind.ImportNamespace) {
        const import_ = result.value;
        if (!hir.imports[import_].isDeferred) return this.namespaceOfTarget(file, { kind: ImportSiteKindTag.Import, value: import_ });
      }
      return { kind: ExportKind.Unknown };
    }
    const isConstant = bound.bindingKind(symbol) === BindingKind.Const && bound.isStableBinding(symbol);
    const bindingInitializer = isConstant ? bound.bindingInitializer(hir, symbol) : null;
    const value =
      bindingInitializer !== null && bindingInitializer.kind === BindingInitializerKind.Expression
        ? valueOf(parsed, bindingInitializer.value)
        : null;
    return { kind: ExportKind.Variable, file, symbol, value };
  }

  resolveOwn(this: Pinned<Exports>, file: u32, export_: SymbolId): Export {
    const files = this.files;
    const parsed = files[file].parsed;
    if (parsed === null) return { kind: ExportKind.Unknown };
    const { hir, bound } = parsed.parse;
    let left = bound.symbol(export_).decls;
    let found: Decl | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const declaration = left2[0];
      if (isTypeDeclaration(declaration)) continue;
      found = declaration;
      break;
    }
    const declaration = found;
    let decl: Decl | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const declaration = left2[0];
      if (isTypeDeclaration(declaration)) continue;
      decl = declaration;
      break;
    }
    if (!(declaration !== null && decl === null)) return { kind: ExportKind.Unknown };
    switch (declaration.kind) {
      case DeclKind.Var:
      case DeclKind.Fn:
      case DeclKind.Class:
        return this.resolveVariable(file, bound.declaredSymbol(declaration));
      case DeclKind.ExportSpec: {
        const spec = declaration.value;
        const exportSpec = hir.exportSpecs[spec];
        const statement = hir.exports[exportSpec.export_];
        if (exportSpec.typeOnly || statement.typeOnly) return { kind: ExportKind.Unknown };
        if (statement.hasModuleSpecifier) {
          const site: ImportSiteKind = { kind: ImportSiteKindTag.ExportFrom, value: exportSpec.export_ };
          return this.resolveInTarget(file, site, exportSpec.local);
        }
        const exportedBinding = bound.exportedBinding(spec);
        if (exportedBinding.kind === BindingTag.Symbol) {
          const local = exportedBinding.value;
          return this.resolveVariable(file, local);
        }
        return { kind: ExportKind.Unknown };
      }
      case DeclKind.ExportStarAs: {
        const statement = declaration.value;
        return this.namespaceOfTarget(file, { kind: ImportSiteKindTag.ExportStar, value: statement });
      }
      case DeclKind.ExportExpr: {
        const statement = declaration.value;
        const kind = hir.stmts[statement].kind;
        if (kind.kind === StmtKindTag.ExportDefault) {
          const value = kind.value;
          if (bound.exportsValue(statement)) return { kind: ExportKind.Variable, file, symbol: export_, value: valueOf(parsed, value) };
        }
        return { kind: ExportKind.Unknown };
      }
      default:
        return { kind: ExportKind.Unknown };
    }
  }

  starsOfFileWithKnownNames(this: Pinned<Exports>, file: u32): Pinned<Stars> | null {
    const parsed = this.files[file].parsed;
    if (parsed === null) return null;
    const isModule = parsed.code.analyzed.analysis.moduleFormat === ModuleFormat.Esm;
    if (!isModule || parsed.parse.hir.hasErrors) return null;
    const starsOf = this.starsOf(file);
    return starsOf !== null && starsOf.seesEveryName() ? starsOf : null;
  }

  namesFoundIn(this: Pinned<Exports>, file: u32): Pinned<Vec<SemaAtom>> | null {
    const files = this.files;
    const names = pinned(new Vec<u32>());
    for (;;) {
      const stars = this.starsOfFileWithKnownNames(file);
      if (stars === null) return null;
      const parsed = files[file].parsed;
      if (parsed === null) return null;
      const bound = parsed.parse.bound;
      const own = bound.table(bound.symbol(bound.fileSymbol).exports);
      for (const item of own) names.push(item[0]);
      if (stars.statements.length !== 1) {
        const iterator: Pinned<Keys<SemaAtom, u32, u32>> = new Keys<SemaAtom, u32, u32>(stars.firstWithName.iter<u32, u32>());
        for (let next: SemaAtom | null = iterator.next(); next !== null; next = iterator.next()) names.push(next);
        return names;
      }
      const only = stars.statements.room[0][0];
      const targetOfSite = this.targetOfSite(file, { kind: ImportSiteKindTag.ExportStar, value: only });
      const result = targetOfSite instanceof ThrownImportedConstantsExport ? null : targetOfSite;
      if (result === null) return null;
      file = result;
    }
  }

  starsOf(this: Pinned<Exports>, file: u32): Pinned<Stars> | null {
    const known = this.stars[file];
    if (known !== null) return known;
    if (this.filesWithStarsInProgress.all().includes(file)) return null;
    const files = this.files;
    const parsed = files[file].parsed;
    if (parsed === null) return Stars.default();
    this.filesWithStarsInProgress.push(file);
    const hir = parsed.parse.hir;
    const stars = pinned(Stars.default());
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    const statements = pinned(new Vec<u32>());
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (!(kind.kind === StmtKindTag.ExportStar && !kind.typeOnly && atomIsNone(kind.alias))) continue;
      statements.push(statement);
    }
    const statementsAll = statements.all();
    const count = statementsAll.length;
    for (let i = 0; i < count; i++) {
      const statement = statementsAll[i];
      const target = this.targetOfSite(file, { kind: ImportSiteKindTag.ExportStar, value: statement });
      if (statements.length === 1) {
        const result = target instanceof ThrownImportedConstantsExport ? null : target;
        const behind = result !== null ? this.starsOfFileWithKnownNames(result) : null;
        stars.statements.push([statement, behind === null]);
        break;
      }
      const result = target instanceof ThrownImportedConstantsExport ? null : target;
      const names: Pinned<Vec<SemaAtom>> | null = result !== null ? this.namesFoundIn(result) : null;
      stars.statements.push([statement, names === null]);
      for (const name of (names ?? pinned(new Vec<u32>())).all()) {
        const default_ = Math.imul(i, 2) >>> 0;
        const entry = stars.firstWithName.entry(name);
        let x: Aim<u32>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf<u32>(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, default_);
          x = oneOf<u32>(it.rows.values.room, at);
        }
        if (Math.trunc(aimed<u32>(x) / 2) !== i) aim<u32>(x, (aimed<u32>(x) | 1) >>> 0);
      }
    }
    if (this.filesWithStarsInProgress.length > 0) this.filesWithStarsInProgress.pop();
    if (this.stars[file] === null) {
      const turn = beginOnce(addressOfElement(this.stars, file));
      try {
        if (this.stars[file] === null) {
          this.stars[file] = null;
          this.stars[file] = stars;
        }
      } finally {
        endOnce(turn);
      }
    }
    const stars2 = this.stars[file]!;
    return stars2;
  }

  resolveThroughStars(this: Pinned<Exports>, file: u32, name: SemaAtom): Export {
    if (this.files[file].parsed === null) return { kind: ExportKind.Unknown };
    const stars = this.starsOf(file);
    if (stars === null) return { kind: ExportKind.Unknown };
    const firstWithName = stars.firstWithName.get(name);
    let importedConstantsExport: Export = { kind: ExportKind.Missing };
    const all = stars.statements.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const [statement, hasAnyName] = all[i];
      const hasName =
        firstWithName !== null &&
        (i === Math.trunc(firstWithName / 2) || (firstWithName % 2 === 1 && i > 0 + Math.trunc(firstWithName / 2)));
      if (!hasAnyName && !hasName && stars.statements.length !== 1) continue;
      const site: ImportSiteKind = { kind: ImportSiteKindTag.ExportStar, value: statement };
      const passedOn = this.resolveInTarget(file, site, name);
      switch (passedOn.kind) {
        case ExportKind.Missing:
          continue;
        case ExportKind.Unknown:
        case ExportKind.NotLoaded:
        case ExportKind.Ambiguous:
          return passedOn;
      }
      if (importedConstantsExport.kind === ExportKind.Missing) {
        importedConstantsExport = passedOn as Export;
        continue;
      }
      if (exportIsSameBinding(importedConstantsExport, passedOn)) continue;
      return { kind: ExportKind.Ambiguous };
    }
    return importedConstantsExport;
  }

  resolve(this: Pinned<Exports>, file: u32, name: SemaAtom): Export {
    const export_ = this.resolved.lookUp([file, name]);
    if (export_ !== undefined && export_ !== null) return export_;
    if (export_ !== undefined && export_ === null) return { kind: ExportKind.Unknown };
    this.resolved.insert_2([file, name], null);
    const export2 = this.resolveAnew(file, name);
    const x2 = this.resolved.find([file, name]);
    if (x2 !== null) this.resolved.rows.values.room[x2] = export2;
    else this.resolved.insert_2([file, name], export2);
    return export2;
  }

  resolveAnew(this: Pinned<Exports>, file: u32, name: SemaAtom): Export {
    const files = this.files;
    const parsed = files[file].parsed;
    if (parsed === null) return { kind: ExportKind.Unknown };
    const { hir, bound } = parsed.parse;
    const isModule = parsed.code.analyzed.analysis.moduleFormat === ModuleFormat.Esm;
    if (!isModule || hir.hasErrors) return { kind: ExportKind.Unknown };
    const exports = bound.symbol(bound.fileSymbol).exports;
    const export_ = bound.lookup(exports, name);
    if (export_ !== null) return this.resolveOwn(file, export_);
    if (export_ === null && name === KNOWN_default) return { kind: ExportKind.Missing };
    return this.resolveThroughStars(file, name);
  }

  isMocked(this: Pinned<Exports>, file: u32, symbol: SymbolId): boolean {
    let mocksAnyFile = this.mocksAnyFile;
    if (!mocksAnyFile) {
      mocksAnyFile = this.mocked.has(file);
    }
    let holds = mocksAnyFile;
    if (!holds) {
      holds = this.mockedVariables.has([file, symbol]);
    }
    return holds;
  }

  findVariablesExportedAgain(this: Pinned<Exports>, file: u32): Pinned<Vec<[u32, SymbolId]>> | null {
    const parsed = this.files[file].parsed;
    const format = parsed !== null ? parsed.code.analyzed.analysis.moduleFormat : null;
    if (format !== ModuleFormat.Esm) return new Vec<[u32, u32]>();
    const names = this.namesFoundIn(file);
    if (names === null) return null;
    const all = names.all();
    const vec = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      const export_ = this.resolve(file, item);
      const symbolId: [u32, SymbolId] | null =
        export_.kind === ExportKind.Variable && export_.file !== file ? [export_.file, export_.symbol] : null;
      if (symbolId === null) continue;
      vec.push(symbolId);
    }
    return vec;
  }

  findConstant(this: Pinned<Exports>, file: u32, name: ImportedName): ImportedConstant | null {
    const site: ImportSiteKind = { kind: ImportSiteKindTag.Import, value: name.import_ };
    const holder = atomIsSome(name.export_) ? this.resolveInTarget(file, site, name.export_) : this.namespaceOfTarget(file, site);
    const some = atomIsSome(name.member);
    let read: Export;
    if (holder.kind === ExportKind.Namespace && some) {
      const namespace = holder.value;
      read = this.resolve(namespace, name.member);
    } else if (holder.kind === ExportKind.NotLoaded && some) {
      read = { kind: ExportKind.NotLoaded };
    } else {
      if (some) return null;
      if (some) unreachable();
      read = holder;
    }
    const export2 = read;
    if (export2.kind === ExportKind.Variable) {
      const read = export2.file;
      this.filesRead.push(read);
    }
    let value: Constant;
    switch (read.kind) {
      case ExportKind.Variable: {
        if (this.isMocked(read.file, read.symbol)) return null;
        const file = read.file;
        if (this.formsThatShareAModule.has(file)) return null;
        if (read.value !== null) {
          value = read.value;
          break;
        }
        if (read.value === null) return null;
        unreachable();
      }
      case ExportKind.NotLoaded:
        return this.files[file].importedConstants.all().find(item => item.name.equals(name)) ?? null;
      case ExportKind.Missing:
      case ExportKind.Ambiguous:
      case ExportKind.Namespace:
      case ExportKind.Unknown:
        return null;
    }
    return new ImportedConstant(name, value);
  }
}

function isTypeDeclaration(declaration: Decl): boolean {
  "use inline";
  if (declaration.kind === DeclKind.Interface || declaration.kind === DeclKind.Alias) return true;
  return false;
}

function valueOf(parsed: Pinned<ParsedCodeFile>, e: ExprId): Constant | null {
  const hir = parsed.parse.hir;
  if ((fileInExprFlags(hir, e) & EXPR_FLAGS_RESOLVED_AT_RUNTIME) === EXPR_FLAGS_RESOLVED_AT_RUNTIME) return null;
  const constant = parsed.code.analyzed.analysis.decisions.constant(hir, e);
  if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) return constant.value;
  return null;
}

function isSameValue(value: Constant, other: Constant): boolean {
  "use inline";
  if (value.kind === ConstantKind.Number && other.kind === ConstantKind.Number) {
    const number = value.value;
    const other2 = other.value;
    return bitsOf(number) === bitsOf(other2);
  }
  return equalsConstant(value, other);
}

function areSame(constants: Lasting<ImportedConstant[]>, others: Lasting<ImportedConstant[]>): boolean {
  let holds = constants.length === others.length;
  if (holds) {
    const count = Math.min(constants.length, others.length);
    holds = allFrom(0, count, i => {
      const constant = constants[i];
      const other = others[i];
      return constant.name.equals(other.name) && isSameValue(constant.value, other.value);
    });
  }
  return holds;
}

function importedNames(file: Pinned<WalkedFile>): Lasting<ImportedName[]> {
  "use inline";
  const parsed = file.parsed;
  const analysis = parsed !== null ? parsed.code.analyzed.analysis : null;
  if (analysis !== null && analysis.moduleFormat === ModuleFormat.Esm) return analysis.importedNames;
  return [];
}

function mocksUnknownPath(file: Pinned<WalkedFile>): boolean {
  const parsed = file.parsed;
  if (parsed === null) return false;
  const code = parsed.code;
  const all = code.analyzed.analysis.importSites;
  const siteResolutions = code.resolutions.all();
  const count = Math.min(all.length, siteResolutions.length);
  return anyFrom(0, count, i => {
    const site = all[i];
    const resolution = siteResolutions[i];
    return site.kind.kind === ImportSiteKindTag.MockModule && resolution.kind === SiteResolutionKind.Computed;
  });
}

function findMockedFiles(exports: Pinned<Exports>, files: Lasting<u32[]>): Vec<u32> {
  const mocked = pinned(new Vec<u32>());
  for (const file of files) {
    const parsed = exports.files[file].parsed;
    const sites: Lasting<ImportSite[]> = parsed !== null ? parsed.code.analyzed.analysis.importSites : [];
    for (const site of sites) {
      if (site.kind.kind !== ImportSiteKindTag.MockModule) continue;
      const targetOfSite = exports.targetOfSite(file, site.kind);
      const result = targetOfSite instanceof ThrownImportedConstantsExport ? null : targetOfSite;
      if (result === null) continue;
      mocked.push(result);
    }
  }
  return mocked.moved();
}

function findFormsOfMockedFiles(
  files: Lasting<Pinned<WalkedFile>[]>,
  mockedBefore: Pinned<HashSet<u32, typeof ManualsOfU32>>,
  mocked: Lasting<u32[]>,
  parsed: Lasting<u32[]>,
): Vec<u32> {
  const forms = pinned(new Vec<u32>());
  if (mocked.length !== 0) {
    const end = files.length;
    for (let item = 0; item < end; item++) {
      if (!files[item].target.hasLoaderAttribute) continue;
      if (!mocked.some(x => isSame(files[x].target.key.path, files[item].target.key.path))) continue;
      forms.push(item);
    }
  }
  if (mockedBefore.all.length !== 0) {
    for (const item of parsed) {
      if (!files[item].target.hasLoaderAttribute) continue;
      const iterator = pinned(new Iter<u32>(mockedBefore.all.all(), 0));
      let found: boolean = false;
      for (let next: u32 | null = iterator.next(); next !== null; next = iterator.next()) {
        if (isSame(files[next].target.key.path, files[item].target.key.path)) {
          found = true;
          break;
        }
      }
      if (!found) continue;
      forms.push(item);
    }
  }
  return forms.moved();
}

function findFormsThatShareAModule(
  files: Lasting<Pinned<WalkedFile>[]>,
  lookedUp: Pinned<NamesLookedUp>,
  parsed: Lasting<u32[]>,
): Vec<u32> {
  const { formsOfSharedTypes, formsThatShareAModule } = lookedUp;
  const found = pinned(new Vec<u32>());
  for (const importer of parsed) {
    const filesImporter = files[importer];
    const all = filesImporter.codeTargets();
    const filesImporterAll = filesImporter.targets.all();
    const count = Math.min(all.length, filesImporterAll.length);
    for (let i = 0; i < count; i++) {
      const target = all[i];
      const form = filesImporterAll[i];
      if (!target.hasTypeOfSharedKind || form === NOT_LOADED) continue;
      const formsOfSharedTypesForms = formsOfSharedTypes.lookUpBytes(target.key.path);
      let forms: Pinned<Vec<u32>>;
      if (formsOfSharedTypesForms !== undefined) {
        forms = formsOfSharedTypesForms;
      } else {
        const x = formsOfSharedTypes.getOrInsertWith(Buf.of(target.key.path), () => new Vec<u32>());
        forms = x;
      }
      if (forms.all().includes(form)) continue;
      forms.push(form);
      if (forms.length > 1) {
        for (const form of forms.all()) {
          if (!formsThatShareAModule.insert(form)) continue;
          found.push(form);
        }
      }
    }
  }
  return found.moved();
}

function findFilesStoredByMocks(
  context: Pinned<CodeLoadContext>,
  files: Lasting<Pinned<WalkedFile>[]>,
  mocksEveryFile: boolean,
  mocked: Lasting<u32[]>,
  variables: Pinned<Vec<[u32, SymbolId]>>,
): Vec<[u32, StoredByMocks]> {
  let whole: Pinned<Vec<u32>>;
  if (mocksEveryFile) {
    const end = files.length;
    const all = pinned(new Vec<u32>());
    all.reserve(end);
    for (let item = 0; item < end; item++) all.push(item);
    whole = all;
  } else {
    whole = vecCopied(mocked);
  }
  const whole2 = whole;
  whole2.retain(file => files[file].storedByMocks.kind !== StoredByMocksKind.EveryExport);
  variables.retain(([file]) => {
    return files[file].storedByMocks.kind !== StoredByMocksKind.EveryExport && !whole2.all().includes(file);
  });
  sortPart(variables.room, 0, variables.length, (x, y) => {
    return orderOf(x[0], y[0]) || symbolIdCmp(x[1], y[1]);
  });
  const all = whole2.all();
  const found = mappedList<u32, [u32, StoredByMocks]>(all, item => [item, { kind: StoredByMocksKind.EveryExport }]);
  for (const ofFile of chunkByList(variables.all(), (variable, next) => variable[0] === next[0])) {
    const file = ofFile[0][0];
    const storedByMocks = files[file].storedByMocks;
    const known: Lasting<SymbolId[]> = storedByMocks.kind === StoredByMocksKind.Variables ? storedByMocks.value : [];
    const copied = pinned(vecCopied(known));
    for (const item of ofFile) copied.push(item[1]);
    sortPart(copied.room, 0, copied.length, (x, y) => symbolIdCmp(x, y));
    copied.dedup((x, y) => x === y);
    found.push([file, { kind: StoredByMocksKind.Variables, value: sliceIn<SymbolId>(copied.all()) }]);
  }
  return found.moved();
}

const MOST_FOLDINGS_OF_ONE_FILE: u32 = 64;

const FILES_OF_ONE_SHARE: usize = 128;

const NO_HOLDER: u32 = 0xffffffff;

export function foldFilesThatImportConstantsAgain(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  const lookedUp = pinned(state.namesLookedUp.moved());
  state.namesLookedUp.become(NamesLookedUp.default());
  lookedUp.mocksAnyFile ||= context.inputs.code.mocksAnyFile;
  const parsed = pinned(lookedUp.parsedSince.taken());
  const mocking = pinned(lookedUp.mockingSince.taken());
  const withSharedTypes = pinned(lookedUp.withSharedTypesSince.taken());
  const parsedCount = parsed.length;
  const forms = pinned(findFormsThatShareAModule(state.files.all(), lookedUp, withSharedTypes.all()));
  parsed.add(forms.all());
  let asksEveryFile: boolean = false;
  if (lookedUp.fileCountOfReplacements !== state.files.length) {
    const replacements = pinned(findFilesRequiredInPlaceOfOthers(context, state));
    asksEveryFile = !replacements.eqBytes(lookedUp.replacements);
    lookedUp.replacements.become(replacements);
    lookedUp.fileCountOfReplacements = state.files.length;
  }
  let stars: Pinned<Vec<Pinned<Stars> | null>> = pinned(lookedUp.stars.taken()) as Pinned<Vec<Pinned<Stars> | null>>;
  const hasNewFiles = lookedUp.hasNewFiles;
  lookedUp.hasNewFiles = false;
  if (hasNewFiles || asksEveryFile || stars.length !== state.files.length) {
    const all = state.files.all();
    const vec = pinned(new Vec<Pinned<Stars> | null>());
    vec.reserve(all.length);
    for (const item of all) vec.push(null);
    stars = vec;
  }
  const all = mocking.all();
  const mayMock = pinned(new Vec<u32>());
  mayMock.add(all);
  for (let i = parsedCount; i < parsed.length; i++) mayMock.push(parsed.room[i]);
  const mocked = pinned(findMockedFiles(pinned(Exports.new(state.files.all(), lookedUp, stars.all())), mayMock.all()));
  const forms2 = pinned(findFormsOfMockedFiles(state.files.all(), lookedUp.mocked, mocked.all(), parsed.all()));
  const mockedAll = mocked.all();
  const all2 = forms2.all();
  const newlyMocked = pinned(new Vec<u32>());
  for (const item of mockedAll) {
    if (!lookedUp.mocked.insert(item)) continue;
    newlyMocked.push(item);
  }
  for (const item of all2) {
    if (!lookedUp.mocked.insert(item)) continue;
    newlyMocked.push(item);
  }
  parsed.add(newlyMocked.all());
  const exports = pinned(Exports.new(state.files.all(), lookedUp, stars.all()));
  const iterator: Pinned<Iter<u32>> = new Iter<u32>(lookedUp.mocked.all.all(), 0);
  const mocked2 = pinned(new Vec<u32>());
  for (let next: u32 | null = iterator.next(); next !== null; next = iterator.next()) mocked2.push(next);
  sharedSortUnstable6<u32>(mocked2.all());
  const all3 = mocked2.all();
  const exportedAgain = mappedList<u32, Pinned<Vec<[u32, u32]>> | null>(all3, item => exports.findVariablesExportedAgain(item));
  const seesEveryName = exportedAgain.all().every(x => x !== null);
  const newlyMockedVariables = pinned(new Vec<[u32, u32]>());
  for (const part of exportedAgain.all()) {
    if (part === null) continue;
    for (const variable of part.all()) {
      if (lookedUp.mockedVariables.insert(variable)) {
        parsed.push(variable[0]);
        newlyMockedVariables.push(variable);
      }
    }
  }
  const mockingAll = mocking.all();
  const vec = pinned(new Vec<u32>());
  for (const item of mockingAll) vec.push(item);
  for (let i = parsedCount; i < parsed.length; i++) vec.push(parsed.room[i]);
  let left = vec.all();
  let mocksEveryFileFromNow: boolean = false;
  if (!lookedUp.mocksAnyFile) {
    let holds = !seesEveryName;
    if (!holds) {
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (mocksUnknownPath(state.files.room[item])) {
          found = true;
          break;
        }
      }
      holds = found;
    }
    if (holds) {
      lookedUp.mocksAnyFile = true;
      asksEveryFile = true;
      mocksEveryFileFromNow = true;
    }
  }
  const storedByMocks = pinned(
    findFilesStoredByMocks(context, state.files.all(), mocksEveryFileFromNow, newlyMocked.all(), newlyMockedVariables),
  );
  const isParsed = pinned(vecOf(filled(state.files.length, asksEveryFile)));
  for (const file of parsed.all()) isParsed.room[file] = true;
  let asked: Pinned<Vec<u32>>;
  if (asksEveryFile) {
    const end = state.files.length;
    const vec = pinned(new Vec<u32>());
    vec.reserve(end);
    for (let item = 0; item < end; item++) vec.push(item);
    asked = vec;
  } else {
    const all = lookedUp.readers.all();
    const parsedAll = parsed.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (!isParsed.room[item[0]]) continue;
      vec.push(item[1]);
    }
    vec.add(parsedAll);
    asked = vec;
  }
  sortByU32<u32>(asked.all(), given => given);
  asked.dedup((x, y) => x === y);
  const spareTables = GuardedBy.new<Pinned<Records<SpareTables>>, never>(new Records<SpareTables>());
  const count = Math.trunc((asked.length + FILES_OF_ONE_SHARE - 1) / FILES_OF_ONE_SHARE);
  const shares = pinned(new Vec<Lasting<u32[]>>());
  shares.reserve(count);
  for (let i = 0; i < count; i++) {
    shares.push(subarray(asked.room, i * FILES_OF_ONE_SHARE, Math.min(i * FILES_OF_ONE_SHARE + FILES_OF_ONE_SHARE, asked.length)));
  }
  const sharesAll = shares.all();
  const answers = pinned(
    new Vec<
      Pinned<
        GuardedBy2<
          [Pinned<Vec<[u32, Pinned<Vec<ImportedConstant>>]>>, Pinned<Vec<[u32, u32]>>, Pinned<Vec<[u32, Pinned<Vec<u32>>]>>] | null
        >
      >
    >(),
  );
  answers.reserve(sharesAll.length);
  for (const item of sharesAll) {
    answers.push(
      GuardedBy2.new<
        [Pinned<Vec<[u32, Pinned<Vec<ImportedConstant>>]>>, Pinned<Vec<[u32, u32]>>, Pinned<Vec<[u32, Pinned<Vec<u32>>]>>] | null
      >(null),
    );
  }
  context.host.parallel(shares.length, share => {
    const sharesShare = shares.room[share];
    const made = spareTables.lock();
    let spare: Pinned<SpareTables>;
    try {
      const spareTables: Pinned<SpareTables> | null = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
      spare = spareTables ?? pinned(SpareTables.default());
    } finally {
      made.drop();
    }
    const exports = pinned(Exports.new(state.files.all(), lookedUp, stars.all()).reusing(spare));
    const importers = pinned(new Vec<[u32, Pinned<Vec<ImportedConstant>>]>());
    const reads = pinned(new Vec<[u32, u32]>());
    const holders = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
    for (const index of sharesShare) {
      const file = state.files.room[index];
      const names: Lasting<ImportedName[]> = file.foldingsWithConstants < MOST_FOLDINGS_OF_ONE_FILE ? importedNames(file) : [];
      // A name whose holder was not parsed again has the constant that it had, if the importing file was not parsed again either.
      const item = isParsed.room[index];
      const known: Pinned<Vec<u32>> | null = item ? null : lookedUp.holders.get(index);
      let constantsBefore: Lasting<ImportedConstant[]> = file.importedConstants.all();
      const found = pinned(new Vec<ImportedConstant>());
      const holdersOfNames = pinned(roomy<u32>(names.length));
      for (let place = 0; place < names.length; place++) {
        const name = names[place];
        const left = constantsBefore;
        let importedConstant: ImportedConstant | null;
        if (left.length > 0 && left[0].name.equals(name)) {
          constantsBefore = subarray(left, 1);
          importedConstant = left[0];
        } else {
          importedConstant = null;
        }
        const holder: u32 | null = known !== null ? (place < known.length ? known.room[place] : null) : null;
        if (holder !== null && holder !== NO_HOLDER && !isParsed.room[holder]) {
          holdersOfNames.push(holder);
          if (importedConstant !== null) found.push(importedConstant);
          continue;
        }
        const readBefore = exports.filesRead.length;
        const constant = exports.findConstant(index, name);
        if (constant !== null) found.push(constant);
        const read: u32 | null = readBefore < exports.filesRead.length ? exports.filesRead.room[readBefore] : null;
        holdersOfNames.push(read ?? NO_HOLDER);
      }
      sortByU32(exports.filesRead.all(), given => given);
      exports.filesRead.dedup((x, y) => x === y);
      for (const item of exports.filesRead.drainFrom(0)) reads.push([item, index]);
      if (!(known !== null && isSameList(known.all(), holdersOfNames.all(), (x, y) => x === y))) holders.push([index, holdersOfNames]);
      if (!areSame(found.all(), file.importedConstants.all())) importers.push([index, found]);
    }
    {
      using made = spareTables.lock();
      made.unsynchronizedValue.push(exports.intoSpareTables());
    }
    using answersMade = answers.room[share].lock();
    answersMade.unsynchronizedValue = [importers, reads, holders];
  });
  const importers = pinned(new Vec<[u32, Pinned<Vec<ImportedConstant>>]>());
  for (const answer of answers.all()) {
    const answer2 = answer.unsynchronizedValue;
    answer.unsynchronizedValue = null;
    const [importersOfShare, readsOfShare, holdersOfShare]: [
      Pinned<Vec<[u32, Pinned<Vec<ImportedConstant>>]>>,
      Pinned<Vec<[u32, u32]>>,
      Pinned<Vec<[u32, Pinned<Vec<u32>>]>>,
    ] = answer2!;
    importers.add(importersOfShare.all());
    lookedUp.readers.add(readsOfShare.all());
    lookedUp.holders.extendU32(holdersOfShare);
  }
  lookedUp.dropRepeatedReaders();
  lookedUp.stars.become(stars);
  state.namesLookedUp.become(lookedUp);
  const foldedAgain = pinned(new Vec<u32>());
  const importedConstants = importers.all();
  for (const [index, found] of importedConstants) {
    const file = state.files.room[index];
    file.importedConstants.become(found);
    file.foldingsWithConstants = (file.foldingsWithConstants + 1) >>> 0;
    foldedAgain.push(index);
  }
  const storedByMockss = storedByMocks.all();
  for (const [index, stored] of storedByMockss) {
    const file = state.files.room[index];
    file.storedByMocks = stored;
    if (file.parsed !== null) foldedAgain.push(index);
  }
  sharedSortUnstable6<u32>(foldedAgain.all());
  foldedAgain.dedup((x, y) => x === y);
  for (const index of foldedAgain.all()) foldParsedFileAgain(state, index);
  return foldedAgain.length !== 0;
}

class ThrownImportedConstantsExport implements Value {
  constructor(readonly error: Export) {}
}
