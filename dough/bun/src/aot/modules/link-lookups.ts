"use on demand";
"use among threads";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, chunkByList, filled, isSameList, madeTimes, mappedList, pinned, reversePart, searchBy, vecOf } from "../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { type ModuleRequest, OfSyntheticExportId, type RequiredName, type SyntheticExportId } from "./bindings.ts";
import type { ModuleFailureId } from "./failures.ts";
import {
  moduleGraphFailure,
  moduleGraphFailures,
  moduleGraphHasRecord,
  moduleGraphInterop,
  moduleGraphKind,
  moduleGraphRecordFiles,
  moduleGraphRequests,
  moduleGraphRequiredNames,
} from "./graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind, OfModuleRef, equalsModuleRef } from "./plan.ts";
import { ModuleKind, ModuleRequestKind, SyntheticExportRule } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfFileIdAndFileId, OfU32AndU32s, OfU32s } from "../../common/manuals.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../model/std/collections/hash/set.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type FileId, OfFileId, fileIdCmp, fileIdHash } from "../../sema/program.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

const ANSWERS_IN_A_MASK: u32 = 64;

class Edge implements Value {
  constructor(
    readonly target: FileId,
    readonly isDropped: boolean,
  ) {}
}

class LookupsLookup implements Value {
  constructor(
    readonly importer: FileId,
    readonly answer: u32,
  ) {}
}

class ImportEdges implements Value {
  constructor(
    readonly byImporter: Pinned<Vec<Pinned<Vec<Edge>>>>,
    readonly isBehindDroppedEdge: Pinned<Vec<boolean>>,
  ) {}

  static collect(graph: ModuleGraph, keeps: (a: ModuleRef, b: Pinned<ModuleRequest>) => boolean): ImportEdges {
    const fileCount = graph.rowByFile.length;
    const each = pinned(new Vec<Edge>());
    const byImporter = pinned(vecOf(madeTimes(fileCount, (): Pinned<Vec<Edge>> => each.clone())));
    const pending = pinned(new Vec<u32>());
    for (const importer of moduleGraphRecordFiles(graph)) {
      for (const request of moduleGraphRequests(graph, importer)) {
        const requestTarget = request.target;
        if (requestTarget.kind !== ModuleRefKind.File) continue;
        const target = requestTarget.value;
        if (request.kind !== ModuleRequestKind.Import) continue;
        const isDropped = !keeps({ kind: ModuleRefKind.File, value: importer }, request);
        byImporter.room[importer].push(new Edge(target, isDropped));
        if (isDropped) pending.push(target);
      }
    }
    const isBehindDroppedEdge = pinned(vecOf(filled(fileCount, false)));
    while (pending.length > 0) {
      const file = pending.pop();
      const old = isBehindDroppedEdge.room[file];
      isBehindDroppedEdge.room[file] = true;
      if (!old) {
        for (const item of byImporter.room[file].all()) pending.push(item.target);
      }
    }
    return new ImportEdges(byImporter, isBehindDroppedEdge);
  }

  mayBecomeUnreachable(importer: FileId, answer: Lasting<FileId[]>): boolean {
    const mayLosePath = (file: FileId): boolean => this.isBehindDroppedEdge.room[file];
    if (!answer.some(x => mayLosePath(x))) return false;
    const found = this.byImporter.room[importer].all().some(item => {
      if (item.isDropped) return false;
      return answer.includes(item.target);
    });
    return !found;
  }

  findCutOff(lookups: Pinned<Vec<LookupsLookup>>, answers: Lasting<Lasting<FileId[]>[]>): Vec<LookupsLookup> {
    if (lookups.length === 0) return lookups.moved();
    sharedSortUnstableByKey(lookups.all(), lookup => lookup.answer, u32Cmp);
    const end = this.byImporter.length;
    const kept = pinned(new Vec<Pinned<Vec<u32>>>());
    kept.reserve(end);
    for (let i = 0; i < end; i++) {
      const edges = this.byImporter.room[i].all();
      const vec = pinned(new Vec<u32>());
      for (const edge of edges) {
        if (edge.isDropped) continue;
        vec.push(edge.target);
      }
      kept.push(vec);
    }
    const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(kept.all());
    const cutOff = pinned(new Vec<LookupsLookup>());
    const reached = pinned(vecOf(filled(components.length, 0n)));
    const maskOf = (lookup: LookupsLookup): u32 => 0 + Math.trunc(lookup.answer / ANSWERS_IN_A_MASK);
    for (const batch of chunkByList(lookups.all(), (a, b) => maskOf(a) === maskOf(b))) {
      reached.room.fill(0n, 0, reached.length);
      const first = Math.imul(maskOf(batch[0]), ANSWERS_IN_A_MASK) >>> 0;
      const count = Math.min(answers.length - first, ANSWERS_IN_A_MASK);
      for (let i = 0; i < count; i++) {
        const answer = answers[first + i];
        for (const file of answer) reached.room[componentOf.room[file]] |= wrapU64(1n << u64(i));
      }
      const all = components.all();
      for (let component = 0; component < all.length; component++) {
        const members = all[component];
        const membersAll = members.all();
        let sum: u64 = 0n;
        for (const part of membersAll) {
          for (const item of kept.room[part].all()) sum |= reached.room[componentOf.room[item]];
        }
        reached.room[component] |= sum;
      }
      const isCutOff = (lookup: LookupsLookup): boolean => {
        const mask = reached.room[componentOf.room[lookup.importer]];
        return ((mask >> u64((lookup.answer - first) >>> 0)) & 1n) === 0n;
      };
      for (const item of batch) {
        if (!isCutOff(item)) continue;
        cutOff.push(item);
      }
    }
    return cutOff.moved();
  }

  markFilesLinkedFrom(root: FileId): Vec<boolean> {
    const isLinked = pinned(vecOf(filled(this.byImporter.length, false)));
    const pending = pinned(vecOf<u32>([root]));
    while (pending.length > 0) {
      const file = pending.pop();
      const old = isLinked.room[file];
      isLinked.room[file] = true;
      if (!old) {
        for (const item of this.byImporter.room[file].all()) {
          if (item.isDropped) continue;
          pending.push(item.target);
        }
      }
    }
    return isLinked.moved();
  }

  findDroppedEdgesTo(importer: FileId, answer: Lasting<FileId[]>): Vec<[FileId, FileId]> {
    const edge = this.byImporter.room[importer].all().find(item => answer.includes(item.target)) ?? null;
    if (edge !== null) return vecOf<[u32, u32]>([[importer, edge.target]]);
    const reachedBy = pinned(HashMap.default2<FileId, [FileId, boolean], typeof OfFileId>(OfFileId));
    const pending = pinned(new VecDeque<[FileId, [FileId, boolean] | null]>(vecOf([[importer, null]]), 0));
    for (let item = pending.popFront(); item !== null; item = pending.popFront()) {
      const [file, step] = item;
      if (reachedBy.has(file) || (file === importer && step !== null)) continue;
      reachedBy.extend(step !== null ? [file, step] : null);
      if (answer.includes(file)) {
        const dropped = pinned(new Vec<[u32, u32]>());
        let target: FileId = file;
        for (;;) {
          const finish = reachedBy.find(target);
          if (finish === null) break;
          const source = reachedBy.rows.values.room[finish][0];
          const isDropped = reachedBy.rows.values.room[finish][1];
          if (isDropped) dropped.push([source, target]);
          target = source;
        }
        return dropped.moved();
      }
      for (const item of this.byImporter.room[file].all()) {
        const { target, isDropped } = item;
        if (isDropped) pending.all.push([target, [file, isDropped]]);
        else pending.all.insert(pending.head, [target, [file, isDropped]]);
      }
    }
    return new Vec<[u32, u32]>();
  }
}

export function moduleGraphFindImportsOfLookups(
  self: ModuleGraph,
  leftOutFiles: Lasting<FileId[]>,
  keeps: (a: ModuleRef, b: Pinned<ModuleRequest>) => boolean,
): Pinned<HashSet<[FileId, FileId], typeof OfFileIdAndFileId>> {
  const isAlive = (file: FileId): boolean => searchBy(leftOutFiles, x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const edges = ImportEdges.collect(self, keeps);
  const needed = pinned(HashSet.default2<[FileId, FileId], typeof OfFileIdAndFileId>(OfFileIdAndFileId));
  moduleGraphAddImportsOfRequiredNames(self, edges, isAlive, needed);
  moduleGraphAddImportsOfCheckedNames(self, edges, isAlive, needed);
  return needed;
}

export function moduleGraphFindUnreachableBuiltins(
  self: ModuleGraph,
  leftOutFiles: Lasting<FileId[]>,
  keeps: (a: ModuleRef, b: Pinned<ModuleRequest>) => boolean,
): Vec<[FileId, ModuleRef]> {
  const isAlive = (file: FileId): boolean => searchBy(leftOutFiles, x => fileIdCmp(x, file)) instanceof ThrownUsize;
  const isRequested = (importer: FileId, module: ModuleRef): boolean => {
    return moduleGraphRequests(self, importer).some(
      x =>
        x.kind === ModuleRequestKind.Import && equalsModuleRef(x.target, module) && keeps({ kind: ModuleRefKind.File, value: importer }, x),
    );
  };
  const indexByModule = pinned(HashMap.default2<ModuleRef, u32, typeof OfModuleRef>(OfModuleRef));
  const modules = pinned(new Vec<ModuleRef>());
  const lookups = pinned(new Vec<LookupsLookup>());
  for (const importer of moduleGraphRecordFiles(self)) {
    if (!isAlive(importer)) continue;
    for (const required of moduleGraphRequiredNames(self, importer)) {
      const module = required.module;
      if (module.kind !== ModuleRefKind.Runtime || isRequested(importer, module)) continue;
      const answer = indexByModule.getOrInsertWith(module, () => {
        modules.push(module);

        return (modules.length - 1) >>> 0;
      });
      lookups.push(new LookupsLookup(importer, answer));
    }
  }
  if (lookups.length === 0) return new Vec<[u32, ModuleRef]>();
  const each = pinned(new Vec<u32>());
  const requesters = pinned(vecOf(madeTimes(modules.length, (): Pinned<Vec<u32>> => each.clone())));
  for (const importer of moduleGraphRecordFiles(self)) {
    for (const request of moduleGraphRequests(self, importer)) {
      const index = indexByModule.lookUp(request.target);
      if (index !== undefined) {
        if (request.kind === ModuleRequestKind.Import && keeps({ kind: ModuleRefKind.File, value: importer }, request))
          requesters.room[index].push(importer);
      }
    }
  }
  const all = requesters.all();
  const answers = pinned(new Vec<Lasting<u32[]>>());
  answers.reserve(all.length);
  for (const item of all) answers.push(item.all());
  const edges = ImportEdges.collect(self, keeps);
  const cutOff = edges.findCutOff(lookups, answers.all()).all();
  return mappedList<LookupsLookup, [u32, ModuleRef]>(cutOff, item => [item.importer, modules.room[item.answer]]).moved();
}

function moduleGraphAddImportsOfRequiredNames(
  self: ModuleGraph,
  edges: ImportEdges,
  isAlive: (a: FileId) => boolean,
  needed: Pinned<HashSet<[FileId, FileId], typeof OfFileIdAndFileId>>,
): void {
  const isAlwaysLookedUp = (required: Pinned<RequiredName>): boolean => {
    const rule = moduleGraphInterop(self, required.module).exportRule;
    return !required.isFoundUnlessMocked || rule === SyntheticExportRule.RuntimeModule;
  };
  const indexByExporter = pinned(HashMap.default2<FileId, u32, typeof OfFileId>(OfFileId));
  const exporters = pinned(new Vec<[u32]>());
  const lookups = pinned(new Vec<LookupsLookup>());
  for (const importer of moduleGraphRecordFiles(self)) {
    if (!isAlive(importer)) continue;
    for (const required of moduleGraphRequiredNames(self, importer)) {
      const module = required.module;
      if (module.kind === ModuleRefKind.File) {
        const exporter = module.value;
        if (
          exporter !== importer &&
          moduleGraphHasRecord(self, exporter) &&
          isAlive(exporter) &&
          isAlwaysLookedUp(required) &&
          edges.mayBecomeUnreachable(importer, [exporter])
        ) {
          const answer = indexByExporter.getOrInsertWith(exporter, () => {
            exporters.push([exporter]);

            return (exporters.length - 1) >>> 0;
          });
          lookups.push(new LookupsLookup(importer, answer));
        }
      }
    }
  }
  const all = exporters.all();
  const answers = pinned(new Vec<Lasting<u32[]>>());
  answers.reserve(all.length);
  for (const item of all) answers.push([item[0]]);
  for (const item of edges.findCutOff(lookups, answers.all()).all()) {
    const { importer, answer } = item;
    needed.extend2Vec<Pinned<Vec<[FileId, FileId]>>>(edges.findDroppedEdgesTo(importer, answers.room[answer]));
  }
}

function moduleGraphAddImportsOfCheckedNames(
  self: ModuleGraph,
  edges: ImportEdges,
  isAlive: (a: FileId) => boolean,
  needed: Pinned<HashSet<[FileId, FileId], typeof OfFileIdAndFileId>>,
): void {
  const all = self.plan.order.prefixRoots.all();
  const roots = pinned(new Vec<u32>());
  for (const item of all) {
    if (!self.isLoadedByLoader({ kind: ModuleRefKind.File, value: item })) continue;
    if (!(isAlive(item) && self.commonjsExports.checkedCopies(item).length !== 0)) continue;
    roots.push(item);
  }
  if (roots.length === 0) return;
  const facades = pinned(HashMap.default2<SyntheticExportId, Pinned<Vec<FileId>>, typeof OfSyntheticExportId>(OfSyntheticExportId));
  for (const file of moduleGraphRecordFiles(self)) {
    if (isAlive(file) && moduleGraphKind(self, file) === ModuleKind.CommonJs) {
      for (const copy_ of self.commonjsExports.copies(file)) {
        const fileIds = facades.getOrInsertWith(copy_, () => new Vec<u32>());
        fileIds.push(file);
      }
    }
  }
  const indexByFacades = pinned(HashMap.default2<Lasting<FileId[]>, u32, typeof OfU32s>(OfU32s));
  const answers = pinned(new Vec<Lasting<u32[]>>());
  const lookups = pinned(new Vec<LookupsLookup>());
  const isListed = pinned(vecOf(filled(moduleGraphFailures(self).length, false)));
  for (const root of roots.all()) {
    const checkedCopies = self.commonjsExports.checkedCopies(root);
    for (const [copy_, failure] of checkedCopies) {
      const old = isListed.room[failure];
      isListed.room[failure] = true;
      if (old) continue;
      const importer = moduleGraphFailure(self, failure).importer;
      const facades2 = facades.lookUp(copy_);
      if (facades2 !== undefined) {
        if (isAlive(importer) && edges.mayBecomeUnreachable(importer, facades2.all())) {
          const answer = indexByFacades.getOrInsertWith(facades2.all(), () => {
            answers.push(facades2.all());

            return (answers.length - 1) >>> 0;
          });
          lookups.push(new LookupsLookup(importer, answer));
        }
      }
    }
  }
  const cutOff = edges.findCutOff(lookups, answers.all()).all();
  const set = pinned(HashSet.default2<[FileId, Lasting<FileId[]>], typeof OfU32AndU32s>(OfU32AndU32s));
  for (const item of cutOff) set.insert([item.importer, answers.room[item.answer]]);
  if (set.all.length === 0) return;
  for (const root of roots.all()) {
    const checkedCopies = self.commonjsExports.checkedCopies(root);
    const set2 = pinned(HashSet.default2<[FileId, Lasting<FileId[]>], typeof OfU32AndU32s>(OfU32AndU32s));
    for (const value of checkedCopies) {
      const f = ([copy_, failure]: [SyntheticExportId, ModuleFailureId]): [FileId, Lasting<FileId[]>] | null => {
        const fileId = moduleGraphFailure(self, failure).importer;
        const value = facades.lookUp(copy_);
        if (value === undefined) return null;
        const state2 = fxBuildHasherBuildHasher();
        fileIdHash(fileId, state2);
        state2.writeUsize(value.length);
        for (const item of value.all()) fileIdHash(item, state2);
        return set.places.find(state2.finish(), i => {
          const item = set.all.room[i];
          return item[0] === fileId && isSameList(item[1], value.all(), (x, y) => x === y);
        }) !== null
          ? [fileId, value.all()]
          : null;
      };
      const value2 = f(value);
      if (value2 === null) continue;
      set2.insert(value2);
    }
    if (set2.all.length === 0) continue;
    const isLinked = pinned(edges.markFilesLinkedFrom(root));
    reversePart(set2.all.room, 0, set2.all.length);
    const iterator: Pinned<IntoIter<[FileId, Lasting<FileId[]>]>> = new IntoIter<[FileId, Lasting<FileId[]>]>(set2.all.moved());
    while (iterator.reversed.length > 0) {
      const [importer, facades] = iterator.reversed.pop();
      if (isLinked.room[importer] && !facades.some(x => isLinked.room[x]))
        needed.extend2Vec<Pinned<Vec<[FileId, FileId]>>>(edges.findDroppedEdgesTo(importer, facades));
    }
  }
}
