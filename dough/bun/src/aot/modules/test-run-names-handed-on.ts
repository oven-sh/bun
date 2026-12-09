"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { ExportTables, ResolvedName } from "./exports.ts";
import type { MockedModules } from "./imports.ts";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, type OfModuleRef, getValueOfModuleRef } from "./plan.ts";
import { ScannedSiteKind, type Scans } from "./requests.ts";
import { u32AndFileIdCmpOrd2, u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../../sema/atom.ts";
import { type FileId, OfFileId } from "../../sema/program.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../sema/util.ts";

export class NamesHandedOn implements Value {
  constructor(
    readonly scans: Pinned<Scans>,
    readonly tables: Pinned<ExportTables>,
    readonly leadsToMock: Pinned<HashSet<FileId, typeof OfFileId>>,
    readonly isAnyModuleMocked: boolean,
    readonly mocksAnyModule: boolean,
  ) {}

  static find(
    scans: Pinned<Scans>,
    tables: Pinned<ExportTables>,
    modules: Pinned<ModuleSet>,
    mocked: Pinned<MockedModules>,
    namedByMocks: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
    mocksAnyModule: boolean,
  ): NamesHandedOn {
    const leadsToMock = findFilesThatLeadToMocks(scans, tables, modules, namedByMocks);
    return new NamesHandedOn(
      scans,
      tables,
      leadsToMock,
      mocked.isEveryModule || mocked.iter().next() !== null || namedByMocks.all.length !== 0,
      mocksAnyModule,
    );
  }

  namesOf(file: FileId, isCompiled: boolean): Vec<[SemaAtom, [ModuleRef, SemaAtom]]> {
    if (!isCompiled || !this.isAnyModuleMocked) return new Vec<[u32, [ModuleRef, u32]]>();
    const all = this.tables.ownNames(file);
    const handedOn = pinned(new Vec<[u32, [ModuleRef, u32]]>());
    for (let item = 0; item < all.length; item++) {
      const f = (given: [usize, [SemaAtom, Pinned<ResolvedName>]]): [SemaAtom, [ModuleRef, SemaAtom]] | null => {
        const position = given[0];
        const name = given[1][0];
        const named = findWhatStatementNames(this.scans, this.tables, file, position);
        if (named === null) return null;
        return [name, named];
      };
      const atom = f([item, all[item]]);
      if (atom === null) continue;
      handedOn.push(atom);
    }
    sharedSortUnstableByKey(
      handedOn.all(),
      given => {
        const name = given[0];
        return name;
      },
      u32Cmp,
    );
    return handedOn.moved();
  }

  filesNamedByStars(file: FileId, isCompiled: boolean): Vec<FileId> {
    if (!isCompiled || !this.isAnyModuleMocked) return new Vec<u32>();
    const table = this.tables.findTable({ kind: ModuleRefKind.File, value: file });
    const targets: Lasting<u32[]> = table !== null ? this.tables.starTables.room[table].all() : [];
    const all = pinned(new Vec<u32>());
    for (const target of targets) {
      const fileId = this.tables.files.room[target];
      if (!this.mocksAnyModule) {
        if (!this.leadsToMock.has(fileId)) continue;
      }
      all.push(fileId);
    }
    return all.moved();
  }

  namesOfUnlistedStars(file: FileId, isCompiled: boolean): Vec<[SemaAtom, FileId]> {
    const leadsToMock = (file: FileId): boolean => this.leadsToMock.has(file);
    if (!isCompiled || this.mocksAnyModule || !leadsToMock(file)) return new Vec<[u32, u32]>();
    const table = this.tables.findTable({ kind: ModuleRefKind.File, value: file });
    const targets: Lasting<u32[]> = table !== null ? this.tables.starTables.room[table].all() : [];
    const unlisted = pinned(new Vec<u32>());
    for (const target of targets) {
      const file = this.tables.files.room[target];
      if (leadsToMock(file)) continue;
      unlisted.push(file);
    }
    if (unlisted.length === 0) return new Vec<[u32, u32]>();
    const ownCount = this.tables.ownNames(file).length;
    const names = this.tables.names(file);
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (let i = ownCount; i < names.length; i++) set.insert(names[i][0]);
    const scannedSites = this.scans.of(file).sites.all();
    const set2 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const part of scannedSites) {
      let fileId: FileId | null = null;
      if (part.kind === ScannedSiteKind.Module && part.value.kind === ModuleRefKind.File) {
        const target = part.value.value;
        if (leadsToMock(target)) fileId = target;
      }
      if (fileId === null) continue;
      for (const [value2] of this.tables.names(fileId)) {
        if (!set.has(value2)) continue;
        set2.insert(value2);
      }
    }
    const found = pinned(new Vec<[u32, u32]>());
    for (const star of unlisted.all()) {
      const names = this.tables.names(star);
      for (const [item] of names) {
        if (!set2.has(item)) continue;
        found.push([item, star]);
      }
    }
    sharedSortUnstableByKey(
      found.all(),
      ([name, star]: [SemaAtom, FileId]): [u32, FileId] => {
        return [name, star];
      },
      u32AndFileIdCmpOrd2,
    );
    return found.moved();
  }

  /** The files whose star exports bring names to `file`, by name and then in written order. */
  nameStars(file: FileId): Vec<[SemaAtom, FileId]> {
    const ownCount = this.tables.ownNames(file).length;
    const all = this.tables.names(file);
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (let i = ownCount; i < all.length; i++) set.insert(all[i][0]);
    if (set.all.length === 0) return new Vec<[u32, u32]>();
    const table = this.tables.findTable({ kind: ModuleRefKind.File, value: file });
    const targets: Lasting<u32[]> = table !== null ? this.tables.starTables.room[table].all() : [];
    const stars = pinned(new Vec<[u32, u32]>());
    for (const target of targets) {
      const star = this.tables.files.room[target];
      const names = this.tables.names(star);
      for (const [name] of names) {
        if (!set.has(name)) continue;
        stars.push([name, star]);
      }
    }
    sharedSortByKey(
      stars.all(),
      given => {
        const name = given[0];
        return name;
      },
      u32Cmp,
    );
    return stars.moved();
  }

  namesFromStars(file: FileId, isCompiled: boolean): Vec<SemaAtom> {
    if (pinned(this.filesNamedByStars(file, isCompiled)).length === 0) return new Vec<u32>();
    const ownCount = this.tables.ownNames(file).length;
    const all = this.tables.names(file);
    const names = pinned(new Vec<u32>());
    names.reserve(Math.max(all.length - ownCount, 0));
    for (let i = ownCount; i < all.length; i++) names.push(all[i][0]);
    sharedSortUnstableByKey(names.all(), name => name, u32Cmp);
    return names.moved();
  }
}

function findWhatStatementNames(
  scans: Pinned<Scans>,
  tables: Pinned<ExportTables>,
  file: FileId,
  position: usize,
): [ModuleRef, SemaAtom] | null {
  const indirectName = tables.findIndirectName(file, position);
  if (indirectName === null) return null;
  const [site, asked] = indirectName;
  const x = scans.of(file).sites.room[site];
  if (x.kind === ScannedSiteKind.Module) {
    const target = x.value;
    return [target, asked];
  }
  return null;
}

function findFilesThatLeadToMocks(
  scans: Pinned<Scans>,
  tables: Pinned<ExportTables>,
  modules: Pinned<ModuleSet>,
  namedByMocks: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
): Pinned<HashSet<FileId, typeof OfFileId>> {
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(namedByMocks.all.all(), 0);
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (let module = iterator.next(); module !== null; module = iterator.next()) {
    const fileId = module.kind === ModuleRefKind.File ? module.value : null;
    if (fileId === null) continue;
    set.insert(fileId);
  }
  if (set.all.length === 0) return set;
  const namedFrom = pinned(HashMap.default2<FileId, Pinned<Vec<FileId>>, typeof OfFileId>(OfFileId));
  for (const file of modules.compiledFiles.all()) {
    const to = tables.ownNames(file).length;
    const table = tables.findTable({ kind: ModuleRefKind.File, value: file });
    const targets: Lasting<u32[]> = table !== null ? tables.starTables.room[table].all() : [];
    for (const target of targets) {
      const tablesTarget = tables.files.room[target];
      const entryFrom = namedFrom.getOrInsertWith(tablesTarget, () => new Vec<u32>());
      if (!(entryFrom.length > 0 && entryFrom.room[entryFrom.length - 1] === file)) entryFrom.push(file);
    }
    for (let target = 0; target < to; target++) {
      const f = (position: usize): FileId | null => {
        const whatStatementNames = findWhatStatementNames(scans, tables, file, position);
        if (whatStatementNames === null) return null;
        if (whatStatementNames[0].kind === ModuleRefKind.File) {
          const target = getValueOfModuleRef(whatStatementNames[0]);
          return target;
        }
        return null;
      };
      const target2 = f(target);
      if (target2 === null) continue;
      const entryFrom = namedFrom.getOrInsertWith(target2, () => new Vec<u32>());
      if (!(entryFrom.length > 0 && entryFrom.room[entryFrom.length - 1] === file)) entryFrom.push(file);
    }
  }
  const iterator2: Pinned<Iter<FileId>> = new Iter<FileId>(set.all.all(), 0);
  const pending = pinned(new Vec<u32>());
  for (let next: FileId | null = iterator2.next(); next !== null; next = iterator2.next()) pending.push(next);
  while (pending.length > 0) {
    const file = pending.pop();
    const finish = namedFrom.lookUp(file);
    const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
    for (const part of all) {
      for (const from of part.all()) if (set.insert(from)) pending.push(from);
    }
  }
  return set;
}
