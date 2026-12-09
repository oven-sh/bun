"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../../rust/records.ts";
import { Vec, filled, madeTimes, pinned, roomy, searchBy, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { DynCodeHostAsHost } from "../../../ahead.ts";
import { boolCmp, optionU8sAndHostLoaderAndU32Cmp } from "../../../common/answers.ts";
import { OfU32 } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  type BoundInInArena,
  FnOwnerKind,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  classOwnerToParent,
  getValueOfFnOwner,
  getValueOfParent,
} from "../../bind/index.ts";
import type { FileAnalysis } from "../../file-analysis.ts";
import { type ExprId, ExprKindTag, type FnId, type MemberId, OfExprId, type StmtId, exprIdIsSome, stmtIdIsSome } from "../../hir.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag, importSiteKindCall } from "../../import-sites.ts";
import { ModuleFormat } from "../../module-format.ts";
import { NOT_LOADED } from "../code-barrels.ts";
import { type HostLoader, type NamingLoad, hostLoaderCmp } from "../code-graph.ts";
import { LoaderAttributes, candidatesOf, fileOf, fileOfCandidate, mayRequireFilesNoted } from "../code-imports.ts";
import type { CodeLoadContext, LoadKey } from "../code-load.ts";
import { type WalkState, type WalkedFile, findInEveryFile, forgetParsedFile } from "../code-walk.ts";
import {
  CodeFile,
  CodeImportKind,
  type ComputedCandidate,
  ComputedResolutionKind,
  SiteResolutionKind,
  codeImportKindFromSite,
  isTypescriptFileName,
} from "../../resolve/code.ts";
import { resolverDeclaredModuleType, resolverModuleTypeWhereImported } from "../../resolve/code/search.ts";
import { sharedSortByKey3 } from "../../util.ts";

export const enum LoadedBy {
  Require,
  ImportAlone,
  RequireAfterAll,
}

export function loadedByIsImportAlone(self: LoadedBy): boolean {
  return self === LoadedBy.ImportAlone;
}

function loadingKind(site: ImportSiteKind): CodeImportKind | null {
  "use inline";
  if (
    site.kind === ImportSiteKindTag.RequireResolve ||
    site.kind === ImportSiteKindTag.ImportMetaResolve ||
    site.kind === ImportSiteKindTag.MockModule
  )
    return null;
  return codeImportKindFromSite(site);
}

function visitNamedFiles(file: Pinned<WalkedFile>, visit: (a: u32, b: ImportSiteKind | null, c: boolean) => void): void {
  const parsed = file.parsed;
  if (parsed === null) return;
  const all = parsed.code.targets.all();
  const fileAll = file.targets.all();
  const count = Math.min(fileAll.length, all.length);
  const vec = pinned(new Vec<[u32, boolean]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([fileAll[i], all[i].isNameFollowed]);
  let targets = vec.all();
  const sites = parsed.code.analyzed.analysis.importSites;
  const siteResolutions = parsed.code.resolutions.all();
  const count2 = Math.min(sites.length, siteResolutions.length);
  for (let i = 0; i < count2; i++) {
    const site = sites[i];
    const resolution = siteResolutions[i];
    let file: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
    let count = 0;
    for (const codeFile of codeFiles) count++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count++;
    }
    let count3 = 0;
    while (count3 < count) {
      const left = targets;
      if (left.length === 0) break;
      targets = subarray(left, 1);
      const i2 = left[0];
      count3++;
      const [target, isFollowed] = i2;
      if (target !== NOT_LOADED) visit(target, site.kind, isFollowed);
    }
  }
  for (const target of targets) {
    if (target[0] === NOT_LOADED) continue;
    const target2 = target[0];
    visit(target2, null, false);
  }
}

/** For each file, those that it names, as `visitNamedFiles` lists them. */
class NamedFiles implements Value {
  constructor(
    readonly starts: Pinned<Vec<u32>>,
    readonly named: Pinned<Vec<[u32, ImportSiteKind | null]>>,
    /** For each entry of `named`, `CodeTarget.isNameFollowed`. */
    readonly isFollowed: Pinned<Vec<boolean>>,
  ) {}

  static new(files: Lasting<Pinned<WalkedFile>[]>): NamedFiles {
    const starts = pinned(roomy<u32>(files.length + 1));
    let sum: usize = 0;
    for (const file of files) sum += file.targets.length;
    const named = pinned(roomy<[u32, ImportSiteKind | null]>(sum));
    const isFollowed = pinned(roomy<boolean>(named.capacity()));
    starts.push(0);
    for (const file of files) {
      visitNamedFiles(file, (target, site, followed) => {
        named.push([target, site]);
        isFollowed.push(followed);
      });
      starts.push(named.length);
    }
    return new NamedFiles(starts, named, isFollowed);
  }

  of(file: u32): Lasting<[u32, ImportSiteKind | null][]> {
    "use inline";
    return subarray(this.named.room, this.starts.room[file], this.starts.room[file + 1]);
  }

  isFollowedOf(file: u32): Lasting<boolean[]> {
    "use inline";
    return subarray(this.isFollowed.room, this.starts.room[file], this.starts.room[file + 1]);
  }
}

/** For each file, a list of files. */
class FileLists implements Value {
  constructor(
    readonly starts: Inline<Pinned<Vec<u32>>>,
    readonly files: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): FileLists {
    return new FileLists(this.starts.moved(), this.files.moved());
  }

  become(this: Pinned<FileLists>, other: FileLists): void {
    this.starts.become(other.starts);
    this.files.become(other.files);
  }

  /** `pairs`: a file, and a file of its list. The pairs of a file are in the order of its list. */
  static new(count: usize, pairs: Lasting<[u32, u32][]>): FileLists {
    const starts = pinned(vecOf<u32>(filled<u32>(count + 1, 0)));
    for (const [file] of pairs) {
      const at = file + 1;
      starts.room[at] = (starts.room[at] + 1) >>> 0;
    }
    for (let file = 0; file < count; file++) {
      const at = file + 1;
      starts.room[at] = (starts.room[at] + starts.room[file]) >>> 0;
    }
    const next = pinned(starts.clone());
    const files = pinned(vecOf<u32>(filled<u32>(pairs.length, 0)));
    for (const [file, listed] of pairs) {
      files.room[next.room[file]] = listed;
      next.room[file] = (next.room[file] + 1) >>> 0;
    }
    return new FileLists(starts.moved(), files.moved());
  }

  of(this: Pinned<FileLists>, file: u32): Lasting<u32[]> {
    "use inline";
    return subarray(this.files.room, this.starts.room[file], this.starts.room[file + 1]);
  }
}

function isModule(file: Pinned<WalkedFile>): boolean {
  "use inline";
  const parsed = file.parsed;
  return parsed !== null && parsed.code.analyzed.analysis.moduleFormat === ModuleFormat.Esm;
}

class Behind implements Value {
  constructor(
    public lowest: u32,
    readonly amidStatements: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Behind {
    return new Behind(this.lowest, this.amidStatements.moved());
  }

  become(this: Pinned<Behind>, other: Behind): void {
    this.lowest = other.lowest;
    this.amidStatements.become(other.amidStatements);
  }

  clone(this: Pinned<Behind>): Behind {
    return new Behind(this.lowest, this.amidStatements.clone());
  }
}

function BEHIND_NO_LOAD(): Pinned<Behind> {
  return new Behind(NOT_LOADED, new Vec<u32>());
}

class LoadOrder implements Value {
  constructor(
    readonly above: Inline<Pinned<Vec<u32>>>,
    readonly leftAt: Inline<Pinned<Vec<u32>>>,
    readonly importers: Inline<Pinned<FileLists>>,
    readonly importedInOrder: Inline<Pinned<FileLists>>,
    readonly loaders: Inline<Pinned<FileLists>>,
    readonly runsAmidStatements: Inline<Pinned<Vec<boolean>>>,
    readonly mayBeMocked: Inline<Pinned<Vec<boolean>>>,
  ) {}

  moved(): LoadOrder {
    return new LoadOrder(
      this.above.moved(),
      this.leftAt.moved(),
      this.importers.moved(),
      this.importedInOrder.moved(),
      this.loaders.moved(),
      this.runsAmidStatements.moved(),
      this.mayBeMocked.moved(),
    );
  }

  anyFile(this: Pinned<LoadOrder>): u32 {
    return (this.above.length - 2) >>> 0;
  }

  host(this: Pinned<LoadOrder>): u32 {
    return (this.above.length - 1) >>> 0;
  }

  static new(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>, isOfProgram: Lasting<boolean[]>, named: NamedFiles): LoadOrder {
    const files = state.files;
    const count = files.length + 2;
    const statements = followStatements(files.all(), isOfProgram, named);
    const { importers, importedInOrder, mayBeMocked, runByStatements } = statements;
    const order = pinned(
      new LoadOrder(
        /* above */ vecOf<u32>(filled<u32>(count, NOT_LOADED)),
        /* leftAt */ vecOf<u32>(filled<u32>(count, NOT_LOADED)),
        importers.moved(),
        importedInOrder.moved(),
        /* loaders */ FileLists.new(0, []),
        /* runsAmidStatements */ vecOf<boolean>(filled<boolean>(count, false)),
        mayBeMocked.moved(),
      ),
    );
    const anyFile = order.anyFile();
    const host = order.host();
    const loads = pinned(new Vec<[u32, u32]>());
    const all = files.all();
    const allCount = all.length;
    for (let i = 0; i < allCount; i++) {
      const file = all[i];
      if (!isOfProgram[i]) continue;
      for (const target of file.targets.all()) {
        if (target === NOT_LOADED) continue;
        loads.push([i, target]);
      }
      if (loadsUnderUnknownName(file)) loads.push([i, anyFile]);
    }
    for (let item = 0; item < anyFile; item++) {
      if (!isOfProgram[item]) continue;
      loads.push([anyFile, item]);
    }
    for (const entryPoint of context.entryPoints().all()) {
      const k = context.canonicalKey(entryPoint.key);
      const file = state.indexOf.rows.values.room[state.indexOf.find(k)!];
      loads.push([host, file]);
    }
    const loads2 = pinned(FileLists.new(count, loads.all()));
    const inOrderLeft = pinned(roomy<u32>(count));
    const loaders = pinned(roomy<[u32, u32]>(loads2.files.length));
    const isMet = pinned(vecOf<boolean>(filled<boolean>(count, false)));
    isMet.room[host] = true;
    const way = pinned(vecOf<[u32, usize]>([[host, 0]]));
    for (;;) {
      const last = way.length - 1;
      if (way.length === 0) break;
      const file = way.room[last][0];
      const all = loads2.of(file);
      const at = way.room[last][1];
      if (at >= all.length) {
        order.leftAt.room[file] = inOrderLeft.length;
        inOrderLeft.push(file);
        if (way.length > 0) way.pop();
        continue;
      }
      const target = all[at];
      way.room[last] = [way.room[last][0], way.room[last][1] + 1];
      loaders.push([target, file]);
      const old = isMet.room[target];
      isMet.room[target] = true;
      if (!old) way.push([target, 0]);
    }
    const loaders2 = pinned(FileLists.new(count, loaders.all()));
    order.above.room[host] = host;
    let hasChanged: boolean = true;
    while (hasChanged) {
      hasChanged = false;
      const all = inOrderLeft.all();
      let count = 0;
      for (let i = all.length - 1; i >= 0; i--) {
        if (!(count++ >= 1)) continue;
        const file = all[i];
        const all2 = loaders2.of(file);
        const vec = pinned(new Vec<u32>());
        for (const item of all2) {
          if (order.above.room[item] === NOT_LOADED) continue;
          vec.push(item);
        }
        let loaders = vec.all();
        const left = loaders;
        if (left.length > 0) loaders = subarray(left, 1);
        if (left.length === 0) unreachable();
        const first = left[0];
        let sum: u32 = first;
        for (const item of loaders) sum = order.lowestAboveBoth(sum, item);
        const old = order.above.room[file];
        order.above.room[file] = sum;
        hasChanged ||= old !== sum;
      }
    }
    order.loaders.become(loaders2);
    order.followLoadsAmidStatements(loads2, runByStatements);
    return order.moved();
  }

  followLoadsAmidStatements(this: Pinned<LoadOrder>, loads: Pinned<FileLists>, toVisit: Pinned<Vec<u32>>): void {
    const anyFile = this.anyFile();
    while (toVisit.length > 0) {
      const file = toVisit.pop();
      if (file !== anyFile) {
        const old = this.runsAmidStatements.room[file];
        this.runsAmidStatements.room[file] = true;
        if (!old) {
          for (const item of loads.of(file)) {
            if (this.standsAbove(item, file)) continue;
            toVisit.push(item);
          }
        }
      }
    }
  }

  standsAbove(this: Pinned<LoadOrder>, upper: u32, file: u32): boolean {
    "use inline";
    while (file !== this.host() && this.above.room[file] !== NOT_LOADED) {
      file = this.above.room[file];
      if (file === upper) return true;
    }
    return false;
  }

  isImportedInFront(this: Pinned<LoadOrder>, file: u32, loader: u32): boolean {
    let firstToRun: u32 = loader;
    while (this.runsAmidStatements.room[this.above.room[firstToRun]]) firstToRun = this.above.room[firstToRun];
    const all = this.loaders.of(firstToRun);
    let found: boolean = false;
    for (const item of all) {
      if (this.runsAmidStatements.room[item]) {
        let loader: u32 = item;
        while (loader !== firstToRun && loader !== this.host()) loader = this.above.room[loader];
        if (loader !== firstToRun) {
          found = true;
          break;
        }
      }
    }
    if (found) return false;
    let module: u32 = this.above.room[firstToRun];
    const imported = this.importedInOrder.of(module);
    const target = firstToRun;
    const file2 = positionFrom(0, imported.length, i => imported[i] === file);
    const behind = positionFrom(0, imported.length, i => imported[i] === target);
    if (file2 !== null && behind !== null && file2 < behind) return true;
    while (module !== this.host()) {
      module = this.above.room[module];
      if (this.importedInOrder.of(module).includes(file)) return true;
    }
    return false;
  }

  /** Whether an import of one of these files loads `file`. */
  isLoadedByImportOf(this: Pinned<LoadOrder>, file: u32, isImported: (a: u32) => boolean): boolean {
    const isMet = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    const toVisit = pinned(vecOf<u32>([file]));
    while (toVisit.length > 0) {
      const loaded = toVisit.pop();
      if (!this.mayBeMocked.room[loaded] && isImported(loaded)) return true;
      for (const importer of this.importers.of(loaded)) if (isMet.insert(importer)) toVisit.push(importer);
    }
    return false;
  }

  lowestAboveBoth(this: Pinned<LoadOrder>, one: u32, other: u32): u32 {
    while (one !== other) {
      while (this.leftAt.room[one] < this.leftAt.room[other]) one = this.above.room[one];
      while (this.leftAt.room[other] < this.leftAt.room[one]) other = this.above.room[other];
    }
    return one;
  }

  loadIn(this: Pinned<LoadOrder>, file: u32): Behind {
    const lowest = this.leftAt.room[file] === NOT_LOADED ? this.host() : file;
    return new Behind(lowest, this.runsAmidStatements.room[file] ? vecOf([lowest]) : new Vec<u32>());
  }

  note(this: Pinned<LoadOrder>, load: Pinned<Behind>, behind: Pinned<Behind>): boolean {
    let lowest: u32;
    if (behind.lowest === NOT_LOADED || load.lowest === NOT_LOADED) {
      lowest = behind.lowest === NOT_LOADED ? load.lowest : load.lowest === NOT_LOADED ? behind.lowest : unreachable();
    } else {
      const known = behind.lowest;
      const noted = load.lowest;
      lowest = this.lowestAboveBoth(known, noted);
    }
    const old = behind.lowest;
    behind.lowest = lowest;
    let hasChanged = old !== lowest;
    for (const loader of load.amidStatements.all()) {
      const place = searchBy(behind.amidStatements.all(), x => orderOf(x, loader));
      if (place instanceof ThrownUsize) {
        const place2 = place.error;
        behind.amidStatements.insert(place2, loader);
        hasChanged = true;
      }
    }
    return hasChanged;
  }

  listFilesAbove(this: Pinned<LoadOrder>, behind: Pinned<Behind>): HashSet<u32, typeof OfU32> {
    const above = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    let lower: u32 = behind.lowest;
    while (above.insert(lower)) lower = this.above.room[lower];
    return above.moved();
  }

  isLoadedWith(this: Pinned<LoadOrder>, file: u32, behind: Pinned<Behind>): boolean {
    const above = pinned(this.listFilesAbove(behind));
    if (above.has(file)) return true;
    return behind.amidStatements.all().every(x => this.isImportedInFront(file, x)) && this.isImportedByStatements(file, above);
  }

  isImportedByStatements(this: Pinned<LoadOrder>, file: u32, above: Pinned<HashSet<u32, typeof OfU32>>): boolean {
    const isMet = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    const toVisit = pinned(vecOf<u32>([file]));
    while (toVisit.length > 0) {
      const imported = toVisit.pop();
      for (const importer of this.importers.of(imported)) {
        if (above.has(importer)) return true;
        if (isMet.insert(importer)) toVisit.push(importer);
      }
    }
    return false;
  }
}

class StatementsFollowed implements Value {
  constructor(
    readonly importers: Pinned<FileLists>,
    readonly importedInOrder: Pinned<FileLists>,
    readonly mayBeMocked: Pinned<Vec<boolean>>,
    readonly runByStatements: Pinned<Vec<u32>>,
  ) {}
}

function followStatements(files: Lasting<Pinned<WalkedFile>[]>, isOfProgram: Lasting<boolean[]>, named: NamedFiles): StatementsFollowed {
  const count = files.length + 2;
  const mayBeMocked = pinned(vecOf(filled(files.length, false)));
  let isAnyFileMocked: boolean = false;
  const end = files.length;
  for (let index = 0; index < end; index++) {
    if (!isOfProgram[index]) continue;
    const more = namesUnknownFile(files[index], site => {
      if (site.kind === ImportSiteKindTag.MockModule) return true;
      return false;
    });
    isAnyFileMocked ||= more;
    const all = named.of(index);
    for (const [target, site] of all) mayBeMocked.room[target] ||= site !== null && site.kind === ImportSiteKindTag.MockModule;
  }
  const runByStatements = pinned(new Vec<u32>());
  const importedInOrder = pinned(new Vec<[u32, u32]>());
  const filesEnd = files.length;
  for (let index = 0; index < filesEnd; index++) {
    if (!isOfProgram[index]) continue;
    const all = named.of(index);
    for (const [target, site] of all) {
      if (!isImportStatement(site)) continue;
      if (!isAnyFileMocked && !mayBeMocked.room[target]) importedInOrder.push([index, target]);
      const imported = files[target];
      if (!isModule(imported) && imported.target.hostModule === null) runByStatements.push(target);
    }
  }
  const all = importedInOrder.all();
  const importers = pinned(new Vec<[u32, u32]>());
  importers.reserve(all.length);
  for (const item of all) importers.push([item[1], item[0]]);
  const mayBeMockedAll = mayBeMocked.all();
  const x = pinned(FileLists.new(count, importers.all()));
  const x2 = pinned(FileLists.new(count, importedInOrder.all()));
  const vec = pinned(new Vec<boolean>());
  for (const item of mayBeMockedAll) vec.push(item || isAnyFileMocked);
  for (const item of [false, false] as const) vec.push(item);
  return new StatementsFollowed(/* importers */ x, /* importedInOrder */ x2, /* mayBeMocked */ vec, runByStatements);
}

class AwaitedImport implements Value {
  constructor(
    readonly place: u32,
    readonly body: FnId | null,
  ) {}
}

function standsInBody(bound: Pinned<BoundInInArena>, expression: ExprId, body: FnId | null): boolean {
  let parent = bound.parentOfExpr(expression);
  for (;;) {
    const holds = parent.kind === ParentKind.File ? body === null : parent.kind === ParentKind.FnBody ? body === parent.value : false;
    if (holds) break;
    const function_ =
      parent.kind === ParentKind.FnBody ? parent.value : parent.kind === ParentKind.ParamDefault ? bound.paramFn[parent.value] : null;
    const fnOwner = function_ !== null ? bound.fns[function_].owner : null;
    let member: MemberId | null;
    if (parent.kind === ParentKind.MemberInit || (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member)) {
      const member2 =
        parent.kind === ParentKind.MemberInit
          ? getValueOfParent(parent)
          : fnOwner !== null && fnOwner.kind === FnOwnerKind.Member
            ? getValueOfFnOwner(fnOwner)
            : unreachable();
      member = member2;
    } else {
      member = null;
    }
    const fnOwner2 = function_ !== null ? bound.fns[function_].owner : null;
    let parent6: Parent;
    matched: {
      switch (parent.kind) {
        case ParentKind.Expr: {
          const outer = parent.value;
          if (exprIdIsSome(outer)) {
            parent6 = bound.parentOfExpr(outer);
            break matched;
          }
          break;
        }
        case ParentKind.Stmt: {
          const statement = parent.value;
          if (stmtIdIsSome(statement)) {
            parent6 = bound.parentOfStmt(statement);
            break matched;
          }
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parent.value;
          parent6 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
          break matched;
        }
        case ParentKind.Prop: {
          const property = parent.value;
          parent6 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
          break matched;
        }
        case ParentKind.Case: {
          const case_ = parent.value;
          parent6 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
          break matched;
        }
      }
      if (fnOwner2 !== null && fnOwner2.kind === FnOwnerKind.Expr) {
        const madeBy = fnOwner2.value;
        parent6 = { kind: ParentKind.Expr, value: madeBy };
        break matched;
      }
      if (fnOwner2 !== null && fnOwner2.kind === FnOwnerKind.Stmt) {
        const declaredBy = fnOwner2.value;
        const outer = bound.parentOfStmt(declaredBy);
        const holds = outer.kind === ParentKind.File ? body === null : outer.kind === ParentKind.FnBody ? body === outer.value : false;
        if (holds) return false;
        parent6 = outer;
        break matched;
      }
      const memberOwner = member !== null ? bound.memberOwner[member] : null;
      if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
        const class_ = memberOwner.value;
        parent6 = classOwnerToParent(bound.classOwner[class_]);
      } else {
        return false;
      }
    }
    parent = parent6;
  }
  return true;
}

/** The imports that the file awaits, by the file that each of them loads. */
function findAwaitedImports(
  file: Pinned<WalkedFile>,
  named: Lasting<[u32, ImportSiteKind | null][]>,
): HashMap<u32, Pinned<Vec<AwaitedImport>>, typeof OfU32> {
  const byFile = pinned(HashMap.default2<u32, Pinned<Vec<AwaitedImport>>, typeof OfU32>(OfU32));
  const parsed = file.parsed;
  if (parsed === null) return byFile.moved();
  const { hir, bound } = parsed.parse;
  const countAt = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
  for (const [imported, site] of named) {
    if (!(site !== null && site.kind === ImportSiteKindTag.ImportCall)) continue;
    const call = site.value;
    const parentOfExpr = bound.parentOfExpr(call);
    if (parentOfExpr.kind !== ParentKind.Expr) continue;
    const outer = parentOfExpr.value;
    const boundParentOfExpr = bound.parentOfExpr(outer);
    let statement: StmtId;
    if (boundParentOfExpr.kind === ParentKind.Stmt) {
      statement = boundParentOfExpr.value;
    } else if (boundParentOfExpr.kind === ParentKind.VarInit) {
      const declaration = boundParentOfExpr.value;
      statement = bound.varStmt[declaration];
    } else {
      continue;
    }
    const parentOfStmt = bound.parentOfStmt(statement);
    let body: FnId | null;
    if (parentOfStmt.kind === ParentKind.File) body = null;
    else if (parentOfStmt.kind === ParentKind.FnBody) body = parentOfStmt.value;
    else continue;
    if (hir.exprs[outer].kind.kind === ExprKindTag.Await) {
      const place = hir.exprs[call].pos;
      const x = countAt.findOrInsert(place, 0);
      countAt.rows.values.room[x] = (countAt.rows.values.room[x] + 1) >>> 0;
      const awaited = byFile.getOrInsertWith(imported, () => new Vec<AwaitedImport>());
      awaited.push(new AwaitedImport(place, body));
    }
  }
  const all = byFile.rows.values.all();
  const iterator: Pinned<ValuesMut<u32, Pinned<Vec<AwaitedImport>>, Pinned<Vec<AwaitedImport>>>> = new ValuesMut<
    u32,
    Pinned<Vec<AwaitedImport>>,
    Pinned<Vec<AwaitedImport>>
  >(all);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const awaited = left[0];
    awaited.retain(it => {
      return countAt.rows.values.room[countAt.find(it.place)!] === 1;
    });
  }
  return byFile.moved();
}

function runsBehind(file: Pinned<WalkedFile>, site: ImportSiteKind, awaited: AwaitedImport): boolean {
  const parsed = file.parsed;
  const parse = parsed !== null ? parsed.parse : null;
  const exprId = importSiteKindCall(site);
  return (
    parse !== null && exprId !== null && awaited.place < parse.hir.exprs[exprId].pos && standsInBody(parse.bound, exprId, awaited.body)
  );
}

function namesUnknownFile(file: Pinned<WalkedFile>, isAsked: (a: ImportSiteKind) => boolean): boolean {
  "use inline";
  return namesUnknownFileAt(file, site => isAsked(site.kind));
}

function namesUnknownFileAt(file: Pinned<WalkedFile>, isAsked: (a: ImportSite) => boolean): boolean {
  const parsed = file.parsed;
  if (parsed === null) return false;
  const all = parsed.code.analyzed.analysis.importSites;
  const siteResolutions = parsed.code.resolutions.all();
  const count = Math.min(all.length, siteResolutions.length);
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const resolution = siteResolutions[i];
    const isUnknown = resolution.kind === SiteResolutionKind.Computed && resolution.value.kind === ComputedResolutionKind.All;
    if (!isUnknown) continue;
    if (isAsked(site)) {
      found = true;
      break;
    }
  }
  return found;
}

class RequiresOfUnknownNames implements Value {
  constructor(
    public attributes: LoaderAttributes,
    readonly behind: Inline<Pinned<Behind>>,
    /** Of the files that hold one, the first by path: the order of the files follows the threads that find them. */
    public requirer: [Bytes, HostLoader, u32] | null,
  ) {}

  moved(): RequiresOfUnknownNames {
    return new RequiresOfUnknownNames(this.attributes, this.behind.moved(), this.requirer);
  }

  become(this: Pinned<RequiresOfUnknownNames>, other: RequiresOfUnknownNames): void {
    this.attributes = other.attributes;
    this.behind.become(other.behind);
    this.requirer = other.requirer;
  }
}

function findRequiresOfUnknownNames(
  files: Lasting<Pinned<WalkedFile>[]>,
  isOfProgram: Lasting<boolean[]>,
  order: Pinned<LoadOrder>,
): Records<RequiresOfUnknownNames> {
  const found = pinned(new Records<RequiresOfUnknownNames>());
  const count = files.length;
  for (let i = 0; i < count; i++) {
    const file = files[i];
    const parsed = file.parsed;
    if (parsed === null) continue;
    if (!isOfProgram[i]) continue;
    const key = file.target.key;
    const { path, loader } = key;
    const all = parsed.code.analyzed.analysis.importSites;
    const siteResolutions = parsed.code.resolutions.all();
    const count2 = Math.min(all.length, siteResolutions.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const site = all[i2];
      const resolution = siteResolutions[i2];
      const isUnknown = resolution.kind === SiteResolutionKind.Computed && resolution.value.kind === ComputedResolutionKind.All;
      if (!isUnknown) continue;
      if (loadingKind(site.kind) !== CodeImportKind.Require) continue;
      const attributes = LoaderAttributes.ofSite(parsed.parse.hir, site);
      const requiresOfUnknownNamess = found.all();
      const place = positionFrom(0, requiresOfUnknownNamess.length, i3 => requiresOfUnknownNamess[i3].attributes.equals(attributes));
      let place2: usize;
      if (place !== null) {
        place2 = place;
      } else {
        found.push(new RequiresOfUnknownNames(attributes, BEHIND_NO_LOAD().moved(), null));
        place2 = found.length - 1;
      }
      const requires = found.room[place2];
      order.note(order.loadIn(i), requires.behind);
      if (mayRequireFilesNoted(site.kind)) {
        const first = requires.requirer ?? [path, loader, i];
        const x = first[2];
        requires.requirer =
          (orderOfBytes(path, first[0]) || hostLoaderCmp(loader, first[1]) || orderOf(i, x)) < 0 ? [path, loader, i] : first;
      }
    }
  }
  sharedSortByKey3(
    found.all(),
    (it: Pinned<RequiresOfUnknownNames>): [boolean, [Bytes, HostLoader, u32] | null] => [!it.attributes.isEmpty(), it.requirer],
    boolCmp,
    optionU8sAndHostLoaderAndU32Cmp,
  );
  return found.moved();
}

function loadsUnderUnknownName(file: Pinned<WalkedFile>): boolean {
  return namesUnknownFile(file, site => loadingKind(site) !== null);
}

function isImportStatement(site: ImportSiteKind | null): boolean {
  "use inline";
  if (
    site !== null &&
    (site.kind === ImportSiteKindTag.Import || site.kind === ImportSiteKindTag.ExportFrom || site.kind === ImportSiteKindTag.ExportStar)
  )
    return true;
  return false;
}

class LoadsOfFile implements Value {
  constructor(
    readonly mayBeRequired: boolean,
    readonly runsInsideRequire: boolean,
    /** An import may run it, and a `require()` may run it in front of the import. */
    readonly firstLoadDecides: boolean,
    /** The file that may require it, if none does by a name that is followed. */
    readonly requirerByUnknownName: u32 | null,
  ) {}
}

function findFilesThatRequireMayLoad(
  context: Pinned<CodeLoadContext>,
  state: Pinned<WalkState>,
  asked: Lasting<[u32, true][]>,
): Vec<LoadsOfFile> {
  const files = state.files;
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  const named = NamedFiles.new(files.all());
  const order = pinned(LoadOrder.new(context, state, isOfProgram.all(), named));
  const each = BEHIND_NO_LOAD();
  const namedBehind = pinned(recordsOver(recordsMade(files.length, (): Pinned<Behind> => each.clone())));
  const each2 = BEHIND_NO_LOAD();
  const requiredBehind = pinned(recordsOver(recordsMade(files.length, (): Pinned<Behind> => each2.clone())));
  const each3 = BEHIND_NO_LOAD();
  const importedBehind = pinned(recordsOver(recordsMade(files.length, (): Pinned<Behind> => each3.clone())));
  const toVisit = pinned(new Vec<u32>());
  let imported: Pinned<Vec<boolean>> | null = null;
  // What `require.resolve()` names and no import does is loaded by a `require()` or by its path, if at all.
  let resolved: Pinned<Vec<boolean>> | null = null;
  for (const entryPoint of context.entryPoints().all()) {
    const k = context.canonicalKey(entryPoint.key);
    const index = state.indexOf.rows.values.room[state.indexOf.find(k)!];
    const loads = context.loadsThatAloneName(entryPoint.key);
    if (loads === null) {
      namedBehind.room[index].become(order.loadIn(order.host()));
      continue;
    }
    for (const load of loads.all()) {
      if (!(load.requires && load.writtenIn < isOfProgram.length && isOfProgram.room[load.writtenIn] === true)) continue;
      const behind = pinned(order.loadIn(load.file));
      order.note(behind, requiredBehind.room[index]);
      if (load.isGuess) {
        const isImport = (site: ImportSiteKind | null): boolean => site !== null && loadingKind(site) === CodeImportKind.Import;
        if (imported === null) {
          imported = null;
          const found = pinned(vecOf(filled(files.length, false)));
          const all = isOfProgram.all();
          const count = all.length;
          for (let i = 0; i < count; i++) {
            if (!all[i]) continue;
            const importSiteKinds = named.of(i);
            for (const [target, site] of importSiteKinds) {
              const more = isImport(site);
              found.room[target] ||= more;
            }
          }
          imported = found;
        }
        if (imported!.room[index]) continue;
      }
      order.note(behind, namedBehind.room[index]);
      if (isModule(files.room[index]) && order.note(behind, importedBehind.room[index])) toVisit.push(index);
    }
  }
  const walkedFiles = files.all();
  const count = walkedFiles.length;
  for (let i = 0; i < count; i++) {
    const file = walkedFiles[i];
    if (!isOfProgram.room[i]) continue;
    const awaited = pinned(findAwaitedImports(file, named.of(i)));
    const isFollowedOf = named.isFollowedOf(i);
    const importSiteKinds = named.of(i);
    const count2 = Math.min(importSiteKinds.length, isFollowedOf.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const [target, site] = importSiteKinds[i2];
      const isFollowed = isFollowedOf[i2];
      const kind2 = site !== null ? loadingKind(site) : undefined;
      let kind: CodeImportKind | null;
      if (kind2 === undefined) {
        kind = null;
      } else {
        if (kind2 !== undefined && kind2 === null) continue;
        kind = kind2;
      }
      const isAwaitedFirst = (imported: u32): boolean => {
        const finish = awaited.lookUp(imported);
        const awaitedImports: Lasting<Pinned<Vec<AwaitedImport>>[]> = finish !== undefined ? [finish] : [];
        const vec = pinned(new Vec<AwaitedImport>());
        for (const part of awaitedImports) {
          for (const item of part.all()) vec.push(item);
        }
        let vecAwaited: Lasting<AwaitedImport[]> = vec.all();
        if (site === null) return false;
        let found: boolean = false;
        for (;;) {
          const left = vecAwaited;
          if (left.length === 0) break;
          vecAwaited = subarray(left, 1);
          if (runsBehind(file, site, left[0])) {
            found = true;
            break;
          }
        }
        return found;
      };
      if (kind === CodeImportKind.Import || (awaited.rows.keys.length !== 0 && order.isLoadedByImportOf(target, isAwaitedFirst))) continue;
      order.note(order.loadIn(i), requiredBehind.room[target]);
      if (isFollowed) {
        const isImport = (site: ImportSiteKind | null): boolean => site !== null && loadingKind(site) === CodeImportKind.Import;
        if (imported === null) {
          imported = null;
          const found = pinned(vecOf(filled(files.length, false)));
          const all = isOfProgram.all();
          const count = all.length;
          for (let i3 = 0; i3 < count; i3++) {
            if (!all[i3]) continue;
            const importSiteKinds = named.of(i3);
            for (const [target, site] of importSiteKinds) {
              const more = isImport(site);
              found.room[target] ||= more;
            }
          }
          imported = found;
        }
        if (imported!.room[target]) continue;
      }
      order.note(order.loadIn(i), namedBehind.room[target]);
      const startsSynchronousLoad = kind === CodeImportKind.Require && isModule(files.room[target]);
      if (startsSynchronousLoad && order.note(order.loadIn(i), importedBehind.room[target])) toVisit.push(target);
    }
  }
  // A `require()` of a name that is not followed may load any file that an import names.
  const requiresOfUnknownNames = pinned(findRequiresOfUnknownNames(files.all(), isOfProgram.all(), order));
  const requirersByUnknownNames = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
  for (const [file] of asked) {
    const path = files.room[file].target.key.path;
    const behind = requiredBehind.room[file];
    const isNamedByUnknownNamesAlone = behind.lowest === NOT_LOADED;
    let requirer: [Bytes, HostLoader, u32] | null = null;
    for (const requiresOfUnknownName of requiresOfUnknownNames.all()) {
      if (requiresOfUnknownName.attributes.requireCode(context, path)) {
        order.note(requiresOfUnknownName.behind, behind);
        requirer = requirer ?? requiresOfUnknownName.requirer;
      }
    }
    const bytes = requirer;
    if (bytes !== null && isNamedByUnknownNamesAlone) {
      const requirer = bytes[2];
      requirersByUnknownNames.insert(file, requirer);
    }
  }
  while (toVisit.length > 0) {
    const file = toVisit.pop();
    const behind = pinned(importedBehind.room[file].clone());
    const importSiteKinds = named.of(file);
    for (const [target, site] of importSiteKinds) {
      const kind: CodeImportKind | null | undefined = site !== null ? loadingKind(site) : undefined;
      const codeImportKind: [u32, CodeImportKind | null] | null =
        kind === undefined ? [target, null] : kind !== undefined && kind === null ? null : [target, kind];
      if (codeImportKind === null) continue;
      const [codeImportKindTarget, codeImportKindKind] = codeImportKind;
      if (codeImportKindKind !== CodeImportKind.Require && order.note(behind, importedBehind.room[codeImportKindTarget]))
        toVisit.push(codeImportKindTarget);
    }
  }
  const vec = pinned(new Vec<LoadsOfFile>());
  vec.reserve(asked.length);
  for (const [file] of asked) {
    const behind = importedBehind.room[file];
    const runsInsideRequire = behind.lowest !== NOT_LOADED && !order.isLoadedWith(file, behind);
    const namedBehindBehind = namedBehind.room[file];
    const isNamedFirst = namedBehindBehind.lowest !== NOT_LOADED && !order.isLoadedWith(file, namedBehindBehind);
    const requiredBehindBehind = requiredBehind.room[file];
    // Amid the statements that import it, require() races with them. The file runs once.
    let holds: boolean =
      !runsInsideRequire &&
      requiredBehindBehind.lowest !== NOT_LOADED &&
      !order.isLoadedWith(file, requiredBehindBehind) &&
      !order.isImportedByStatements(file, order.listFilesAbove(requiredBehindBehind));
    if (holds) {
      const isImport = (site: ImportSiteKind | null): boolean => site !== null && loadingKind(site) === CodeImportKind.Import;
      if (imported === null) {
        imported = null;
        const found = pinned(vecOf(filled(files.length, false)));
        const all = isOfProgram.all();
        const count = all.length;
        for (let i = 0; i < count; i++) {
          if (!all[i]) continue;
          const importSiteKinds = named.of(i);
          for (const [target, site] of importSiteKinds) {
            const more = isImport(site);
            found.room[target] ||= more;
          }
        }
        imported = found;
      }
      holds = imported.room[file];
    }
    const firstLoadDecides = holds && !order.mayBeMocked.room[file];
    let x2: boolean = isNamedFirst || runsInsideRequire;
    if (!x2) {
      const isResolve = (site: ImportSiteKind | null): boolean => {
        if (site !== null && site.kind === ImportSiteKindTag.RequireResolve) return true;
        return false;
      };
      if (resolved === null) {
        resolved = null;
        const found = pinned(vecOf(filled(files.length, false)));
        const all = isOfProgram.all();
        const count = all.length;
        for (let i = 0; i < count; i++) {
          if (!all[i]) continue;
          const importSiteKinds = named.of(i);
          for (const [target, site] of importSiteKinds) {
            const more = isResolve(site);
            found.room[target] ||= more;
          }
        }
        resolved = found;
      }
      let holds: boolean = resolved.room[file];
      if (holds) {
        const isImport = (site: ImportSiteKind | null): boolean => site !== null && loadingKind(site) === CodeImportKind.Import;
        if (imported === null) {
          imported = null;
          const found = pinned(vecOf(filled(files.length, false)));
          const all = isOfProgram.all();
          const count = all.length;
          for (let i = 0; i < count; i++) {
            if (!all[i]) continue;
            const importSiteKinds = named.of(i);
            for (const [target, site] of importSiteKinds) {
              const more = isImport(site);
              found.room[target] ||= more;
            }
          }
          imported = found;
        }
        holds = !imported.room[file];
      }
      x2 = holds;
    }
    const finish = requirersByUnknownNames.find(file);
    vec.push(
      new LoadsOfFile(
        /* mayBeRequired */ x2,
        runsInsideRequire,
        firstLoadDecides,
        /* requirerByUnknownName */ finish !== null ? requirersByUnknownNames.rows.values.room[finish] : null,
      ),
    );
  }
  return vec.moved();
}

/** Whether the file is an ES module to imports, and a CommonJS file to `require()`. */
function mayHaveBothForms(context: Pinned<CodeLoadContext>, file: Pinned<WalkedFile>): boolean {
  const key = file.target.key;
  const isStartedByHost = context.isEntryPoint(key) && context.loadsThatAloneName(key) === null;
  const parsed = file.parsed;
  if (parsed === null) return false;
  const formats = parsed.code.analyzed.analysis.moduleFormats;
  const whereImported = resolverModuleTypeWhereImported(context.resolver, key.path);
  return (
    !isStartedByHost &&
    key.loader === 0 &&
    formats.get(whereImported) === ModuleFormat.Esm &&
    context.host.loaderOfModuleForm(key.path) !== null
  );
}

function isAnotherFormatWhereImported(context: Pinned<CodeLoadContext>, file: Pinned<WalkedFile>): boolean {
  const parsed = file.parsed;
  if (parsed === null) return false;
  const analysis = parsed.code.analyzed.analysis;
  const path = file.target.key.path;
  return (
    !analysis.moduleFormats.isDecidedByText() &&
    file.target.hostModule === null &&
    !context.host.isPluginSource(path) &&
    analysis.moduleFormats.get(resolverModuleTypeWhereImported(context.resolver, path)) !== analysis.moduleFormat
  );
}

function isOfKindThatLoaderDecides(context: Pinned<CodeLoadContext>, file: Pinned<WalkedFile>): boolean {
  const parsed = file.parsed;
  if (parsed === null) return false;
  const formats = parsed.code.analyzed.analysis.moduleFormats;
  const path = file.target.key.path;
  return (
    !formats.isDecidedByText() &&
    file.target.hostModule === null &&
    !context.host.isPluginSource(path) &&
    formats.get(resolverModuleTypeWhereImported(context.resolver, path)) !== formats.get(resolverDeclaredModuleType(context.resolver, path))
  );
}

class NamedEntryPoints implements Value {
  constructor(
    readonly written: Pinned<Vec<u32>>,
    readonly named: Pinned<Vec<[LoadKey, u32, Pinned<Vec<NamingLoad>>]>>,
  ) {}

  static new(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): NamedEntryPoints {
    const entryPoints = new NamedEntryPoints(new Vec<u32>(), new Vec<[LoadKey, u32, Pinned<Vec<NamingLoad>>]>());
    for (const entryPoint of context.entryPoints().all()) {
      const k = context.canonicalKey(entryPoint.key);
      const index = state.indexOf.rows.values.room[state.indexOf.find(k)!];
      const loads = context.loadsThatAloneName(entryPoint.key);
      if (loads !== null) entryPoints.named.push([entryPoint.key, index, loads]);
      else entryPoints.written.push(index);
    }
    return entryPoints;
  }

  listWhatEachFileNames(fileCount: usize, counts: (a: NamingLoad) => boolean): Vec<Pinned<Vec<u32>>> {
    const each = pinned(new Vec<u32>());
    const namedFrom = pinned(vecOf(madeTimes(fileCount, (): Pinned<Vec<u32>> => each.clone())));
    const all = this.named.all();
    for (const [, index, loads] of all) {
      for (const load of loads.all()) {
        if (!counts(load)) continue;
        const at = load.writtenIn;
        if (at < namedFrom.length) {
          const named = namedFrom.room[at];
          named.push(index);
        }
      }
    }
    return namedFrom.moved();
  }
}

export function findFilesOfProgram(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): Vec<boolean> {
  "use inline";
  return findFilesReached(context, state, (given): boolean => true);
}

function findFilesReached(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>, counts: (a: NamingLoad) => boolean): Vec<boolean> {
  const entryPoints = NamedEntryPoints.new(context, state);
  const namedFrom = pinned(entryPoints.listWhatEachFileNames(state.files.length, counts));
  const isReached = pinned(vecOf(filled(state.files.length, false)));
  reach(state.files.all(), namedFrom.all(), entryPoints.written, isReached.all());
  return isReached.moved();
}

export function programRulesOutGuesses(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  const isSure = pinned(findFilesReached(context, state, load => !load.mayBeLeftOut));
  const all = state.files.all();
  const isOfProgramAll = isOfProgram.all();
  const count = Math.min(all.length, isOfProgramAll.length);
  const isSureAll = isSure.all();
  const count2 = Math.min(count, isSureAll.length);
  const vec = pinned(new Vec<[[Pinned<WalkedFile>, boolean], boolean]>());
  vec.reserve(count2);
  for (let i = 0; i < count2; i++) vec.push([[all[i], isOfProgramAll[i]], isSureAll[i]]);
  let left = vec.all();
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (!it[0][1]) continue;
    const file = it[0][0];
    const isSure = it[1];
    if (
      isSure
        ? namesUnknownFileWhereNothingIsWritten(file)
        : namesUnknownFile(file, (given: ImportSiteKind): boolean => true) || isTypescriptFileName(file.target.key.path)
    ) {
      found = true;
      break;
    }
  }
  return found;
}

function namesUnknownFileWhereNothingIsWritten(file: Pinned<WalkedFile>): boolean {
  const parsed = file.parsed;
  const analysis = parsed !== null ? parsed.code.analyzed.analysis : null;
  const all: Lasting<Pinned<FileAnalysis>[]> = analysis !== null ? [analysis] : [];
  const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  for (const part of all) {
    for (const value of part.namesFromDataFiles) {
      if (!value[2]) continue;
      set.insert(value[1]);
    }
  }
  return namesUnknownFileAt(file, site => !set.has(site.specifierNode));
}

function reach(
  files: Lasting<Pinned<WalkedFile>[]>,
  namedFrom: Lasting<Pinned<Vec<u32>>[]>,
  toVisit: Pinned<Vec<u32>>,
  isReached: Lasting<boolean[]>,
): void {
  while (toVisit.length > 0) {
    const file = toVisit.pop();
    const old = isReached[file];
    isReached[file] = true;
    if (!old) {
      for (const target of files[file].targets.all()) {
        if (target === NOT_LOADED) continue;
        toVisit.push(target);
      }
      toVisit.add(namedFrom[file].all());
    }
  }
}

export function findFileOfKindThatLoaderDecides(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): Pinned<Buf> | null {
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  const entryPoints = pinned(context.entryPoints());
  const all = entryPoints.all();
  const isReachedByGuess = pinned(vecOf(filled(state.files.length, false)));
  const each = pinned(new Vec<u32>());
  const namedByNobody = pinned(vecOf(madeTimes(state.files.length, (): Pinned<Vec<u32>> => each.clone())));
  const toVisit = pinned(new Vec<u32>());
  for (const item of all) {
    if (!context.isMereGuess(item.key)) continue;
    const k = context.canonicalKey(item.key);
    toVisit.push(state.indexOf.rows.values.room[state.indexOf.find(k)!]);
  }
  reach(state.files.all(), namedByNobody.all(), toVisit, isReachedByGuess.all());
  const walkedFiles = state.files.all();
  const isOfProgramAll = isOfProgram.all();
  const count = Math.min(walkedFiles.length, isOfProgramAll.length);
  const isReachedByGuessAll = isReachedByGuess.all();
  const count2 = Math.min(count, isReachedByGuessAll.length);
  let best: Bytes | null = null;
  let top: Bytes | null = null;
  for (let i = 0; i < count2; i++) {
    const file = walkedFiles[i];
    const item = isOfProgramAll[i];
    const isReachedByGuessAllItem = isReachedByGuessAll[i];
    if (!(item && isReachedByGuessAllItem && isOfKindThatLoaderDecides(context, file))) continue;
    const key = file.target.key.path;
    if (top === null || orderOfBytes(key, top) < 0) {
      best = file.target.key.path;
      top = key;
    }
  }
  return best !== null ? Buf.of(best) : null;
}

export function leaveOutGuessesThatDecideFormats(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  const entryPoints = NamedEntryPoints.new(context, state);
  const all = entryPoints.named.all();
  let found: boolean = false;
  outer: for (const part of all) {
    for (const item of part[2].all()) {
      if (item.mayBeLeftOut) {
        found = true;
        break outer;
      }
    }
  }
  if (!found) return false;
  const file = findFileOfKindThatLoaderDecides(context, state);
  return file !== null && letAllGuessesGo(context, state, file !== null ? file.bytes() : null);
}

export function letAllGuessesGo(
  context: Pinned<CodeLoadContext>,
  state: Pinned<WalkState>,
  fileWhoseLoaderDecidesItsKind: Bytes | null,
): boolean {
  const entryPoints = NamedEntryPoints.new(context, state);
  context.letNoGuessIn(fileWhoseLoaderDecidesItsKind);
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  const all = entryPoints.named.all();
  const dead = pinned(new Vec<LoadKey>());
  for (const item of all) {
    if (!!isOfProgram.room[item[1]]) continue;
    dead.push(item[0]);
  }
  context.leaveOutFoundEntryPoints(dead.all());
  return true;
}

function listFilesDecidedByLoader(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): Vec<[u32, true]> {
  "use inline";
  return findInEveryFile<true>(new DynCodeHostAsHost(context.host), state.files.all(), file => {
    const loadedBy = file.loadedBy;
    return (
      (loadedBy === LoadedBy.Require || loadedBy === LoadedBy.RequireAfterAll ? isAnotherFormatWhereImported(context, file) : true) || null
    );
  });
}

export function forgetFilesThatAnotherLoaderReads(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  const candidates = pinned(listFilesDecidedByLoader(context, state));
  if (candidates.length === 0) return false;
  const answers = pinned(findFilesThatRequireMayLoad(context, state, candidates.all()));
  let hasChanged: boolean = false;
  const all = candidates.all();
  const loadsOfFiles = answers.all();
  const count = Math.min(all.length, loadsOfFiles.length);
  for (let i = 0; i < count; i++) {
    const index = all[i][0];
    const loads = loadsOfFiles[i];
    const file = state.files.room[index];
    const parsed = file.parsed;
    if (parsed !== null) parsed.code.analyzed.runsInsideRequire = loads.runsInsideRequire;
    const loadedBy = file.loadedBy;
    let loadedBy2: LoadedBy;
    if (loadedBy === LoadedBy.Require && !loads.mayBeRequired) loadedBy2 = LoadedBy.ImportAlone;
    else if (loadedBy === LoadedBy.ImportAlone && loads.mayBeRequired) loadedBy2 = LoadedBy.RequireAfterAll;
    else continue;
    file.loadedBy = loadedBy2 as LoadedBy;
    forgetParsedFile(state, index);
    hasChanged = true;
  }
  return hasChanged;
}

/** Compiles the files that an import may run as ES modules, and a `require()` as CommonJS files, as both. */
export function addBothModuleForms(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  if (context.host.mayLoadFilesAgain()) return false;
  const candidates = pinned(listFilesDecidedByLoader(context, state));
  candidates.retain((it: [u32, true]): boolean => mayHaveBothForms(context, state.files.room[it[0]]));
  if (candidates.length === 0) return false;
  const answers = pinned(findFilesThatRequireMayLoad(context, state, candidates.all()));
  const given = pinned(new Vec<u32>());
  const askedAgain = pinned(new Vec<u32>());
  const all = candidates.all();
  const loadsOfFiles = answers.all();
  const count = Math.min(all.length, loadsOfFiles.length);
  for (let i = 0; i < count; i++) {
    const index = all[i][0];
    const loads = loadsOfFiles[i];
    const path = state.files.room[index].target.key.path;
    if (loads.firstLoadDecides && context.addModuleForm(path)) {
      given.push(index);
      const requirer = loads.requirerByUnknownName;
      if (requirer !== null) {
        const file: CodeFile = new CodeFile(path, null, null);
        const requirerPath = state.files.room[requirer].target.key.path;
        context.noteFileRequiredByUnknownName(requirerPath, file);
        askedAgain.push(requirer);
      }
    }
  }
  for (const index of given.all()) {
    const file = state.files.room[index];
    if (file.loadedBy === LoadedBy.ImportAlone) {
      file.loadedBy = LoadedBy.RequireAfterAll;
      forgetParsedFile(state, index);
    }
  }
  const hasForgotten = forgetImporters(state, given.all());
  for (const requirer of askedAgain.all()) if (state.files.room[requirer].parsed !== null) forgetParsedFile(state, requirer);
  return hasForgotten || given.length !== 0;
}

function forgetImporters(state: Pinned<WalkState>, imported: Lasting<u32[]>): boolean {
  if (imported.length === 0) return false;
  const isImported = pinned(vecOf(filled(state.files.length, false)));
  for (const file of imported) isImported.room[file] = true;
  const named = NamedFiles.new(state.files.all());
  const end = state.files.length;
  const importers = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    if (
      !named.of(item).some(x => {
        const site = x[1];
        return site !== null && loadingKind(site) === CodeImportKind.Import && isImported.room[x[0]];
      })
    ) {
      continue;
    }
    importers.push(item);
  }
  for (const importer of importers.all()) forgetParsedFile(state, importer);
  return importers.length !== 0;
}
