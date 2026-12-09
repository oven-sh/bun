"use on demand";
"use among threads";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, madeTimes, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { type ExportBinding, ExportBindingKind, ModuleExport, RequiredName } from "./bindings.ts";
import { CommonJsImport, type CommonJsTexts } from "./commonjs-exports.ts";
import { AskedNames, Stars } from "./exports/asked.ts";
import { CommonJsNames, resolveCommonjsNames } from "./exports/commonjs.ts";
import { type CollectedEntries, type ExportEntries, type ExportEntry, ExportEntryKind, type WrittenImport } from "./exports/entries.ts";
import { type FailureOrder, type ModuleFailureKind, ModuleFailureKindTag, type PendingFailure } from "./failures.ts";
import type { MockedModules } from "./imports.ts";
import type { BindInput } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, equalsModuleRef, getValueOfModuleRef } from "./plan.ts";
import { ScannedSiteKind, type Scans } from "./requests.ts";
import type { SyntheticExports } from "./synthetic-exports.ts";
import { StepClock } from "../statistics.ts";
import { orderUtf16 } from "../../bun-core/string/immutable.ts";
import type { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { isEsModule, objectReplacingNamespace } from "../../codegen/aot-builtin-table.ts";
import { ImportPhase } from "../../codegen/aot-schema.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { fileIdAndBoolAndFailureOrderCmpOrd2, fileIdAndFailureOrderCmpOrd2, fileIdAndU32CmpOrd2 } from "../../common/answers.ts";
import { OfFileIdAndAtomAtom, OfU32 as ManualsOfU32 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, OfU32 as AtomOfU32, type SemaAtom } from "../../sema/atom.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type FileId, type Files, Sym, fileIdCmp } from "../../sema/program.ts";
import { sharedSortByKey, sharedSortUnstableBy } from "../../sema/util.ts";

export function equalsResolution(resolution: Resolution, resolution2: Resolution): boolean {
  switch (resolution.kind) {
    case ResolutionKind.Variable:
      return resolution2.kind === ResolutionKind.Variable && resolution.value.equals(resolution2.value);
    case ResolutionKind.Namespace:
      return (
        resolution2.kind === ResolutionKind.Namespace &&
        equalsModuleRef(resolution.module, resolution2.module) &&
        resolution.phase === resolution2.phase
      );
    case ResolutionKind.RuntimeMember:
      return (
        resolution2.kind === ResolutionKind.RuntimeMember &&
        resolution.module === resolution2.module &&
        resolution.name === resolution2.name
      );
    case ResolutionKind.Synthetic:
      return (
        resolution2.kind === ResolutionKind.Synthetic &&
        equalsModuleRef(resolution.module, resolution2.module) &&
        resolution.name === resolution2.name
      );
    case ResolutionKind.LiveName:
      return (
        resolution2.kind === ResolutionKind.LiveName &&
        equalsModuleRef(resolution.module, resolution2.module) &&
        resolution.name === resolution2.name
      );
    case ResolutionKind.DynamicStar:
      return (
        resolution2.kind === ResolutionKind.DynamicStar && resolution.module === resolution2.module && resolution.name === resolution2.name
      );
    case ResolutionKind.Unloadable:
      return (
        resolution2.kind === ResolutionKind.Unloadable &&
        resolution.importer === resolution2.importer &&
        resolution.site === resolution2.site
      );
    case ResolutionKind.NotFound:
      return resolution2.kind === ResolutionKind.NotFound;
    case ResolutionKind.Ambiguous:
      return resolution2.kind === ResolutionKind.Ambiguous;
  }
}

export const enum ResolutionKind {
  Variable,
  Namespace,
  RuntimeMember,
  Synthetic,
  LiveName,
  DynamicStar,
  Unloadable,
  NotFound,
  Ambiguous,
}
export type Resolution =
  | { readonly kind: ResolutionKind.Variable; readonly value: Sym }
  | { readonly kind: ResolutionKind.Namespace; readonly module: ModuleRef; readonly phase: ImportPhase }
  | { readonly kind: ResolutionKind.RuntimeMember; readonly module: RuntimeModule; readonly name: SemaAtom }
  | { readonly kind: ResolutionKind.Synthetic; readonly module: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: ResolutionKind.LiveName; readonly module: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: ResolutionKind.DynamicStar; readonly module: FileId; readonly name: SemaAtom }
  | { readonly kind: ResolutionKind.Unloadable; readonly importer: FileId; readonly site: u32 }
  | { readonly kind: ResolutionKind.NotFound }
  | { readonly kind: ResolutionKind.Ambiguous };

function resolutionIsBinding(self: Resolution): boolean {
  "use inline";
  return !(
    self.kind === ResolutionKind.DynamicStar ||
    self.kind === ResolutionKind.Unloadable ||
    self.kind === ResolutionKind.NotFound ||
    self.kind === ResolutionKind.Ambiguous
  );
}

export class ResolvedName implements Value {
  constructor(
    readonly resolution: Resolution,
    public requiredName: Pinned<RequiredName> | null,
    /** The name is required only because a mock whose names are known may bring it. */
    readonly isComparedOnlyWithMocks: boolean,
  ) {}

  static new(resolution: Resolution): Pinned<ResolvedName> {
    let requiredName: Pinned<RequiredName> | null;
    if (resolution.kind === ResolutionKind.DynamicStar) {
      requiredName = RequiredName.new({ kind: ModuleRefKind.File, value: resolution.module }, resolution.name);
    } else if (resolution.kind === ResolutionKind.LiveName) {
      requiredName = RequiredName.new(resolution.module, resolution.name);
    } else {
      requiredName = null;
    }
    return new ResolvedName(resolution, requiredName, false);
  }

  canBeAmbiguous(this: Pinned<ResolvedName>): boolean {
    "use inline";
    const existenceCheck = ResolvedName.new(this.resolution).requiredName;
    return !(this.requiredName === null || existenceCheck === null
      ? this.requiredName === null && existenceCheck === null
      : this.requiredName.equals(existenceCheck));
  }
}

export function capturedResolution(modules: Pinned<ModuleSet>, module: ModuleRef, name: SemaAtom): Resolution {
  switch (module.kind) {
    case ModuleRefKind.Runtime: {
      const runtimeModule = module.value;
      if (isEsModule(runtimeModule)) return { kind: ResolutionKind.LiveName, module, name };
      const module2 = module.value;
      return { kind: ResolutionKind.RuntimeMember, module: module2, name };
    }
    case ModuleRefKind.File:
    case ModuleRefKind.External:
      if (modules.isUncompiledCode(module)) return { kind: ResolutionKind.LiveName, module, name };
      return { kind: ResolutionKind.Synthetic, module, name };
    case ModuleRefKind.Inner:
      return { kind: ResolutionKind.Synthetic, module, name };
    case ModuleRefKind.Facade: {
      const file = module.value;
      return { kind: ResolutionKind.Synthetic, module: { kind: ModuleRefKind.File, value: file }, name };
    }
    case ModuleRefKind.Check:
      return { kind: ResolutionKind.NotFound };
  }
}

function importedNamespaceResolution(module: ModuleRef, phase: ImportPhase): Resolution {
  if (module.kind === ModuleRefKind.Runtime) {
    const module2 = module.value;
    if (objectReplacingNamespace(module2) !== null) return { kind: ResolutionKind.RuntimeMember, module: module2, name: KNOWN_default };
  }
  return { kind: ResolutionKind.Namespace, module, phase };
}

const enum Identity {
  Same,
  Different,
  Unknown,
}

function compareModuleIdentity(a: ModuleRef, b: ModuleRef): Identity {
  if (equalsModuleRef(a, b)) return Identity.Same;
  switch (a.kind) {
    case ModuleRefKind.External:
      if (b.kind === ModuleRefKind.External && a.specifier === b.specifier) return Identity.Unknown;
      return Identity.Different;
    case ModuleRefKind.File:
    case ModuleRefKind.Inner:
    case ModuleRefKind.Facade:
    case ModuleRefKind.Check:
    case ModuleRefKind.Runtime:
      return Identity.Different;
  }
}

function compareBindings(a: Resolution, b: Resolution): Identity {
  switch (a.kind) {
    case ResolutionKind.LiveName:
      if (!equalsResolution(a, b) && resolutionIsBinding(b)) return Identity.Unknown;
      break;
  }
  if (b.kind === ResolutionKind.LiveName && !equalsResolution(a, b) && resolutionIsBinding(a)) return Identity.Unknown;
  switch (a.kind) {
    case ResolutionKind.Synthetic:
      if (b.kind === ResolutionKind.Synthetic) {
        const { module: aModule, name: aName } = a;
        const { module: bModule, name: bName } = b;
        if (aName === bName) return compareModuleIdentity(aModule, bModule);
      }
      break;
    case ResolutionKind.Namespace:
      if (b.kind === ResolutionKind.Namespace) {
        const { module: aModule, phase: aPhase } = a;
        const { module: bModule, phase: bPhase } = b;
        if (aPhase === bPhase) return compareModuleIdentity(aModule, bModule);
      }
      break;
    case ResolutionKind.Variable:
    case ResolutionKind.RuntimeMember:
    case ResolutionKind.LiveName:
    case ResolutionKind.DynamicStar:
    case ResolutionKind.Unloadable:
    case ResolutionKind.NotFound:
    case ResolutionKind.Ambiguous:
      break;
  }
  if (equalsResolution(a, b)) return Identity.Same;
  return Identity.Different;
}

class Summary implements Value {
  constructor(
    public binding: Resolution,
    public provider: Resolution,
    public hasUnresolvedIdentity: boolean,
    public endsInFileThatMayBeMocked: boolean,
    public mayBeSettledByMock: boolean,
    public hasUnmockedProvider: boolean,
  ) {}

  copy(): Summary {
    return new Summary(
      this.binding,
      this.provider,
      this.hasUnresolvedIdentity,
      this.endsInFileThatMayBeMocked,
      this.mayBeSettledByMock,
      this.hasUnmockedProvider,
    );
  }

  become(this: Pinned<Summary>, other: Summary): void {
    this.binding = other.binding;
    this.provider = other.provider;
    this.hasUnresolvedIdentity = other.hasUnresolvedIdentity;
    this.endsInFileThatMayBeMocked = other.endsInFileThatMayBeMocked;
    this.mayBeSettledByMock = other.mayBeSettledByMock;
    this.hasUnmockedProvider = other.hasUnmockedProvider;
  }

  equals(this: Pinned<Summary>, summary: Pinned<Summary>): boolean {
    return (
      equalsResolution(this.binding, summary.binding) &&
      equalsResolution(this.provider, summary.provider) &&
      this.hasUnresolvedIdentity === summary.hasUnresolvedIdentity &&
      this.endsInFileThatMayBeMocked === summary.endsInFileThatMayBeMocked &&
      this.mayBeSettledByMock === summary.mayBeSettledByMock &&
      this.hasUnmockedProvider === summary.hasUnmockedProvider
    );
  }

  join(this: Pinned<Summary>, other: Pinned<Summary>, given: [FileId, SemaAtom]): Pinned<Summary> {
    const [module, name] = given;
    const notFound: Resolution = { kind: ResolutionKind.NotFound };
    const identity =
      equalsResolution(this.binding, notFound) || equalsResolution(other.binding, notFound)
        ? Identity.Same
        : compareBindings(this.binding, other.binding);
    const endsInFileThatMayBeMocked = this.endsInFileThatMayBeMocked || other.endsInFileThatMayBeMocked;
    const mayBeSettledByMock = this.mayBeSettledByMock || other.mayBeSettledByMock;
    const identity3 =
      identity === Identity.Different &&
      (endsInFileThatMayBeMocked || mayBeSettledByMock) &&
      resolutionIsBinding(this.binding) &&
      resolutionIsBinding(other.binding)
        ? Identity.Unknown
        : identity;
    let binding: Resolution;
    switch (identity3) {
      case Identity.Different:
        binding = { kind: ResolutionKind.Ambiguous };
        break;
      default:
        if (equalsResolution(this.binding, notFound)) {
          binding = other.binding;
          break;
        }
        binding = this.binding;
        break;
    }
    const dynamicStar: Resolution = { kind: ResolutionKind.DynamicStar, module, name };
    const provider =
      equalsResolution(other.provider, notFound) || equalsResolution(this.provider, other.provider)
        ? this.provider
        : equalsResolution(this.provider, notFound)
          ? other.provider
          : dynamicStar;
    const joined = pinned(
      new Summary(
        binding,
        provider,
        this.hasUnresolvedIdentity || other.hasUnresolvedIdentity || identity3 === Identity.Unknown,
        endsInFileThatMayBeMocked,
        mayBeSettledByMock,
        this.hasUnmockedProvider || other.hasUnmockedProvider,
      ),
    );
    const hasSameEnds = (part: Pinned<Summary>): boolean =>
      joined.equals(
        new Summary(
          part.binding,
          part.provider,
          part.hasUnresolvedIdentity,
          part.endsInFileThatMayBeMocked,
          mayBeSettledByMock,
          part.hasUnmockedProvider,
        ),
      );
    const addsNoEnd = identity3 !== Identity.Unknown && (hasSameEnds(this) || hasSameEnds(other));
    if (addsNoEnd || !joined.isComparedAtRunTime()) return joined.copy();
    return new Summary(
      joined.binding,
      /* provider */ dynamicStar,
      joined.hasUnresolvedIdentity,
      joined.endsInFileThatMayBeMocked,
      joined.mayBeSettledByMock,
      joined.hasUnmockedProvider,
    );
  }

  isComparedAtRunTime(this: Pinned<Summary>): boolean {
    const hasOtherProvider = this.provider.kind !== ResolutionKind.NotFound && !equalsResolution(this.provider, this.binding);
    return resolutionIsBinding(this.binding) && (hasOtherProvider || this.hasUnresolvedIdentity);
  }

  shouldFollowEveryStar(this: Pinned<Summary>): boolean {
    "use inline";
    const hidesProvider = this.binding.kind === ResolutionKind.Ambiguous && this.provider.kind !== ResolutionKind.NotFound;
    return this.hasUnresolvedIdentity || hidesProvider;
  }

  resolve(this: Pinned<Summary>): Pinned<ResolvedName> {
    if (this.binding.kind === ResolutionKind.NotFound) return ResolvedName.new(this.provider);
    const resolved = ResolvedName.new(this.binding);
    if (!resolutionIsBinding(this.binding)) return resolved;
    const comparedName = ResolvedName.new(this.provider).requiredName;
    return new ResolvedName(
      resolved.resolution,
      comparedName ?? resolved.requiredName,
      comparedName !== null && !this.hasUnmockedProvider && !this.hasUnresolvedIdentity && !this.endsInFileThatMayBeMocked,
    );
  }
}

const SUMMARY_EMPTY: Pinned<Summary> = new Summary(
  /* binding */ { kind: ResolutionKind.NotFound },
  /* provider */ { kind: ResolutionKind.NotFound },
  /* hasUnresolvedIdentity */ false,
  /* endsInFileThatMayBeMocked */ false,
  /* mayBeSettledByMock */ false,
  /* hasUnmockedProvider */ false,
);

export const enum DynamicStarTargetsKind {
  Empty,
  One,
  Many,
}
export type DynamicStarTargets =
  | { readonly kind: DynamicStarTargetsKind.Empty }
  | { readonly kind: DynamicStarTargetsKind.One; readonly value: ModuleRef }
  | { readonly kind: DynamicStarTargetsKind.Many };

function dynamicStarTargetsJoin(self: DynamicStarTargets, other: DynamicStarTargets): DynamicStarTargets {
  if (self.kind === DynamicStarTargetsKind.Empty || other.kind === DynamicStarTargetsKind.Empty) {
    const targets = self.kind === DynamicStarTargetsKind.Empty ? other : other.kind === DynamicStarTargetsKind.Empty ? self : unreachable();
    return targets;
  }
  if (self.kind === DynamicStarTargetsKind.One && other.kind === DynamicStarTargetsKind.One && equalsModuleRef(self.value, other.value))
    return self;
  return { kind: DynamicStarTargetsKind.Many };
}

function dynamicStarTargetsForName(self: DynamicStarTargets, modules: Pinned<ModuleSet>, module: FileId, name: SemaAtom): Resolution {
  switch (self.kind) {
    case DynamicStarTargetsKind.Empty:
      return { kind: ResolutionKind.NotFound };
    case DynamicStarTargetsKind.One: {
      const target = self.value;
      return capturedResolution(modules, target, name);
    }
    case DynamicStarTargetsKind.Many:
      return { kind: ResolutionKind.DynamicStar, module, name };
  }
}

function dynamicStarTargetsForNameExportedAgain(
  self: DynamicStarTargets,
  modules: Pinned<ModuleSet>,
  module: FileId,
  name: SemaAtom,
): Resolution {
  const found = dynamicStarTargetsForName(self, modules, module, name);
  if (found.kind === ResolutionKind.DynamicStar) {
    return { kind: ResolutionKind.LiveName, module: { kind: ModuleRefKind.File, value: found.module }, name: found.name };
  }
  return found;
}

export function findTable(tableFiles: Lasting<FileId[]>, module: ModuleRef): usize | null {
  if (module.kind === ModuleRefKind.File) {
    const file = module.value;
    const result = searchBy(tableFiles, x => fileIdCmp(x, file));
    return !(result instanceof ThrownUsize) ? result : null;
  }
  return null;
}

const NO_TABLE: u32 = 0xffffffff;

function numberTablesByFile(tableFiles: Lasting<FileId[]>): Vec<u32> {
  const fileCount = tableFiles.length > 0 ? tableFiles[tableFiles.length - 1] + 1 : 0;
  const tableByFile = pinned(vecOf(filled<u32>(fileCount, NO_TABLE)));
  const count = tableFiles.length;
  for (let i = 0; i < count; i++) {
    const file = tableFiles[i];
    tableByFile.room[file] = i;
  }
  return tableByFile.moved();
}

class StarExports implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
    readonly dynamicTargets: DynamicStarTargets,
    readonly hasUnmockedDynamicNames: boolean,
    readonly leadToMockedFile: boolean,
  ) {}
}

function computeStarExports(
  scans: Pinned<Scans>,
  entries: Lasting<Pinned<ExportEntries>[]>,
  files: Lasting<FileId[]>,
  mocked: Pinned<MockedModules>,
  askers: [Pinned<BindInput>, Pinned<ModuleSet>] | null,
): [Pinned<Vec<u32>>, Pinned<Vec<Pinned<StarExports>>>, Pinned<Vec<Pinned<Vec<u32>>>>, AskedNames] {
  const targetsOfMock = (module: Pinned<ExportEntries>): DynamicStarTargets => {
    if (mocked.contains({ kind: ModuleRefKind.File, value: module.file })) return { kind: DynamicStarTargetsKind.Many };
    return { kind: DynamicStarTargetsKind.Empty };
  };
  const edgesOf2 = (module: Pinned<ExportEntries>): Pinned<Vec<u32>> => {
    const targetOf2 = (given: u32): ModuleRef | null => {
      const x = scans.of(module.file).sites.room[given];
      if (x.kind === ScannedSiteKind.Module) return x.value;
      return null;
    };
    const all = module.stars.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const module = targetOf2(item);
      if (module === null) continue;
      const table = findTable(files, module);
      if (table === null) continue;
      vec.push(table >>> 0);
    }
    return vec;
  };
  const edges = pinned(new Vec<Pinned<Vec<u32>>>());
  edges.reserve(entries.length);
  for (const entry of entries) edges.push(edgesOf2(entry));
  const isTakenByStar = pinned(vecOf(filled(entries.length, false)));
  for (const part of edges.all()) {
    for (const target of part.all()) isTakenByStar.room[target] = true;
  }
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
  const dynamicTargets = pinned(roomy<DynamicStarTargets>(components.length));
  const dynamicWithoutMocks = pinned(roomy<boolean>(components.length));
  const leadsToMockedFile = pinned(roomy<boolean>(components.length));
  const all = components.all();
  for (let component = 0; component < all.length; component++) {
    const members = all[component];
    const membersAll = members.all();
    let targets: DynamicStarTargets = { kind: DynamicStarTargetsKind.Empty };
    let isDynamicWithoutMocks: boolean = false;
    let leadsToMock: boolean = false;
    for (const item of membersAll) {
      const module = entries[item];
      targets = dynamicStarTargetsJoin(targets, targetsOfMock(module));
      const more = mocked.contains({ kind: ModuleRefKind.File, value: module.file });
      leadsToMock ||= more;
      let contains = mocked.contains({ kind: ModuleRefKind.File, value: module.file });
      if (contains) {
        contains = !mocked.names.has(module.file);
      }
      isDynamicWithoutMocks ||= contains;
    }
    for (const item of membersAll) {
      const targetOf2 = (given: u32): ModuleRef | null => {
        const x = scans.of(entries[item].file).sites.room[given];
        if (x.kind === ScannedSiteKind.Module) return x.value;
        return null;
      };
      for (const target of entries[item].stars.all()) {
        const target2 = targetOf2(target);
        if (target2 === null) continue;
        const table = findTable(files, target2);
        let targetsBehind: DynamicStarTargets;
        let isDynamicThrough: boolean;
        if (table === null) {
          targetsBehind = { kind: DynamicStarTargetsKind.One, value: target2 };
          isDynamicThrough = true;
        } else {
          if (table !== null && componentOf.room[table] === component) continue;
          if (table === null) unreachable();
          const componentOfComponent = componentOf.room[table];
          leadsToMock ||= leadsToMockedFile.room[componentOfComponent];
          targetsBehind = dynamicTargets.room[componentOfComponent];
          isDynamicThrough = dynamicWithoutMocks.room[componentOfComponent];
        }
        targets = dynamicStarTargetsJoin(targets, targetsBehind);
        isDynamicWithoutMocks ||= isDynamicThrough;
      }
    }
    dynamicTargets.push(targets);
    dynamicWithoutMocks.push(isDynamicWithoutMocks);
    leadsToMockedFile.push(leadsToMock);
  }
  let asked: AskedNames;
  if (askers === null) {
    asked = AskedNames.everything(components.length);
  } else {
    const [input, modules] = askers;
    const stars = pinned(new Stars(edges.all(), isTakenByStar.all(), componentOf.all(), components.all(), dynamicTargets.all()));
    asked = AskedNames.find(input, scans, modules, entries, files, mocked, stars);
  }
  const asked2 = asked;
  const starExports = pinned(roomy<Pinned<StarExports>>(components.length));
  const componentsAll = components.all();
  for (let component = 0; component < componentsAll.length; component++) {
    const members = componentsAll[component];
    if (members.length === 1) {
      const member = members.room[0];
      if (entries[member].stars.length === 0 && !isTakenByStar.room[member]) {
        starExports.push(
          new StarExports(
            /* names */ new Vec<u32>(),
            dynamicTargets.room[component],
            /* hasUnmockedDynamicNames */ dynamicWithoutMocks.room[component],
            /* leadToMockedFile */ leadsToMockedFile.room[component],
          ),
        );
        continue;
      }
    }
    const all = members.all();
    const names = pinned(new Vec<u32>());
    const seen = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    const isListed = (given: SemaAtom): boolean => asked2.contains(component, given) && seen.insert(given);
    for (const item of all) {
      const exportEntrys = entries[item].own.all();
      for (const [name] of exportEntrys) {
        if (!(name !== KNOWN_default && isListed(name))) continue;
        names.push(name);
      }
    }
    for (const item of all) {
      const targetOf2 = (given: u32): ModuleRef | null => {
        const x = scans.of(entries[item].file).sites.room[given];
        if (x.kind === ScannedSiteKind.Module) return x.value;
        return null;
      };
      for (const target of entries[item].stars.all()) {
        const target2 = targetOf2(target);
        if (target2 === null) continue;
        const table = findTable(files, target2);
        if (table === null) continue;
        const targetComponent = componentOf.room[table];
        if (targetComponent !== component) {
          for (const name of starExports.room[targetComponent].names.all()) {
            if (!isListed(name)) continue;
            names.push(name);
          }
        }
      }
    }
    starExports.push(
      new StarExports(
        names.moved(),
        dynamicTargets.room[component],
        /* hasUnmockedDynamicNames */ dynamicWithoutMocks.room[component],
        /* leadToMockedFile */ leadsToMockedFile.room[component],
      ),
    );
  }
  return [componentOf, starExports, edges, asked2];
}

class FileTable implements Value {
  constructor(
    readonly nodes: [u32, u32],
    public ownCount: u32,
    readonly dynamicTargets: DynamicStarTargets,
    readonly hasUnmockedDynamicNames: boolean,
    public followsEveryStar: boolean,
    readonly mayBeMocked: boolean,
    readonly starsLeadToMockedFile: boolean,
    readonly leavesOutNames: boolean,
  ) {}

  starNodes(this: Pinned<FileTable>): [u32, u32] {
    "use inline";
    return [(this.nodes[0] + this.ownCount) >>> 0, this.nodes[1]];
  }

  mayBeSettledByMock(this: Pinned<FileTable>, node: u32): boolean {
    if (!this.starsLeadToMockedFile) return false;
    const starNodes = this.starNodes();
    return node >= starNodes[0] && node < starNodes[1];
  }
}

class NameNodes implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<[FileId, SemaAtom]>>>,
    readonly index: Inline<Pinned<HashMap<[FileId, SemaAtom], u32, typeof OfFileIdAndAtomAtom>>>,
    readonly tables: Inline<Pinned<Vec<Pinned<FileTable>>>>,
  ) {}

  static default(): Pinned<NameNodes> {
    "use inline";
    return new NameNodes(new Vec<[u32, u32]>(), HashMap.default2(OfFileIdAndAtomAtom), new Vec<Pinned<FileTable>>());
  }

  addFile(
    this: Pinned<NameNodes>,
    module: Pinned<ExportEntries>,
    starExports: Pinned<StarExports>,
    mayBeMocked: boolean,
    leavesOutNames: boolean,
  ): void {
    const start = this.keys.length;
    const all = module.own.all();
    const starNames: Lasting<SemaAtom[]> = module.stars.length === 0 ? [] : starExports.names.all();
    for (const [name] of all) {
      const entry = this.index.entry([module.file, name]);
      if (entry.kind === EntryKind.Vacant) {
        const entry2 = entry.value;
        entry2.rows.add(entry2.hash, entry2.key, this.keys.length);
        this.keys.push([module.file, name]);
      }
    }
    for (const name of starNames) {
      const entry = this.index.entry([module.file, name]);
      if (entry.kind === EntryKind.Vacant) {
        const entry2 = entry.value;
        entry2.rows.add(entry2.hash, entry2.key, this.keys.length);
        this.keys.push([module.file, name]);
      }
    }
    this.tables.push(
      new FileTable(
        /* nodes */ [start, this.keys.length],
        module.own.length,
        starExports.dynamicTargets,
        starExports.hasUnmockedDynamicNames,
        /* followsEveryStar */ false,
        mayBeMocked,
        starExports.leadToMockedFile,
        leavesOutNames,
      ),
    );
  }

  findStarTable(this: Pinned<NameNodes>, node: u32): usize | null {
    const table = partitionPoint(this.tables.room, 0, this.tables.length, table => table.nodes[1] <= node);
    const starNodes = this.tables.room[table].starNodes();
    const isStarName = node >= starNodes[0] && node < starNodes[1];
    return isStarName ? table : null;
  }

  isInFileWithoutDynamicStars(this: Pinned<NameNodes>, node: u32): boolean {
    const table = partitionPoint(this.tables.room, 0, this.tables.length, table => table.nodes[1] <= node);
    if (this.tables.room[table].dynamicTargets.kind === DynamicStarTargetsKind.Empty) return true;
    return false;
  }
}

const enum NodeKind {
  Indirect,
  Star,
}

class ResolutionGraph implements Value {
  constructor(
    readonly scans: Pinned<Scans>,
    readonly modules: Pinned<ModuleSet>,
    readonly commonjs: Pinned<CommonJsTexts>,
    readonly files: Lasting<FileId[]>,
    readonly nodes: Pinned<NameNodes>,
    /** Names that fail in a file that may be mocked: only a mock has them. */
    readonly resolvedByMocks: Pinned<HashSet<u32, typeof ManualsOfU32>>,
    readonly mocked: Pinned<MockedModules>,
    readonly starts: Inline<Pinned<Vec<Pinned<Summary>>>>,
    readonly edges: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly statementsAheadOfStars: Inline<Pinned<Vec<[[FileId, SemaAtom], Resolution]>>>,
  ) {}

  addFile(this: Pinned<ResolutionGraph>, table: Pinned<FileTable>, module: Pinned<ExportEntries>): void {
    const from = table.nodes[0];
    const all = module.own.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const node = from + i;
      const entry = all[i][1];
      this.addOwnName(node, entry, module.stars.length !== 0);
    }
    const nodes = this.nodes;
    const starNodes = table.starNodes();
    const targetOf2 = (given: u32): ModuleRef | null => {
      const x = this.scans.of(module.file).sites.room[given];
      if (x.kind === ScannedSiteKind.Module) return x.value;
      return null;
    };
    for (const target of module.stars.all()) {
      const target2 = targetOf2(target);
      if (target2 === null) continue;
      const table = findTable(this.files, target2);
      const targetTable = table !== null ? nodes.tables.room[table] : null;
      if (targetTable !== null && targetTable.dynamicTargets.kind === DynamicStarTargetsKind.Empty) {
        const targetTableFrom = targetTable.nodes[0];
        const end = targetTable.nodes[1];
        for (let targetNode = targetTableFrom; targetNode < end; targetNode++) {
          const name = nodes.keys.room[targetNode][1];
          const k = module.file;
          const node = nodes.index.get([k, name]);
          if (node !== null && node >= starNodes[0] && node < starNodes[1]) this.edges.room[node].push(targetNode);
        }
      } else {
        const [starNodesFrom, end] = starNodes;
        for (let node = starNodesFrom; node < end; node++) {
          const name = nodes.keys.room[node][1];
          this.follow(node, NodeKind.Star, target2, name);
        }
      }
    }
  }

  addOwnName(this: Pinned<ResolutionGraph>, node: u32, entry: ExportEntry, hasStars: boolean): void {
    const [importer, exportName] = this.nodes.keys.room[node];
    if (entry.kind === ExportEntryKind.Local) {
      const local = new Sym(importer, entry.value);
      this.starts.room[node].binding = { kind: ResolutionKind.Variable, value: local } as Resolution;
      return;
    }
    const site = entry.site;
    const x = this.scans.of(importer).sites.room[site];
    const exportEntry = entry as ExportEntry;
    let binding: Resolution;
    switch (x.kind) {
      case ScannedSiteKind.Module:
        if (exportEntry.kind === ExportEntryKind.Indirect && exportEntry.written !== null) {
          const target = x.value;
          const name = exportEntry.name;
          if (hasStars && exportName !== KNOWN_default && name !== KNOWN_default && this.mayEndWithout(target, name)) {
            const named = this.resolutionNamedAheadOfStars(target, name);
            this.statementsAheadOfStars.push([[importer, exportName], named]);
            binding = { kind: ResolutionKind.LiveName, module: { kind: ModuleRefKind.File, value: importer }, name: exportName };
            break;
          }
        }
        if (exportEntry.kind === ExportEntryKind.Indirect) {
          const target = x.value;
          const name = exportEntry.name;
          const written = exportEntry.written;
          const isExplicitAmongStars = hasStars && written !== null;
          if (isExplicitAmongStars && this.isResolvedByMocks(target, name)) return;
          this.follow(node, NodeKind.Indirect, target, name);
          return;
        }
        if (exportEntry.kind === ExportEntryKind.Namespace) {
          const module = x.value;
          binding = { kind: ResolutionKind.Namespace, module, phase: ImportPhase.Evaluation };
          break;
        }
        if (exportEntry.kind === ExportEntryKind.ImportedNamespace) {
          const module = x.value;
          binding = importedNamespaceResolution(module, exportEntry.phase);
          break;
        }
        if (exportEntry.kind === ExportEntryKind.Local) unreachable();
        unreachable();
      case ScannedSiteKind.Unresolved:
        binding = { kind: ResolutionKind.Unloadable, importer, site };
        break;
      case ScannedSiteKind.AllModules:
      case ScannedSiteKind.Candidates:
      case ScannedSiteKind.Erased:
        binding = { kind: ResolutionKind.NotFound };
        break;
    }
    this.starts.room[node].binding = binding;
  }

  /** The stars that `name` of `target` comes by, where only stars may bring it and no mock does. */
  dynamicTargetsBehind(this: Pinned<ResolutionGraph>, target: ModuleRef, name: SemaAtom): DynamicStarTargets | null {
    const table2 = findTable(this.files, target);
    if (table2 === null) return null;
    const table = this.nodes.tables.room[table2];
    if (target.kind !== ModuleRefKind.File) return null;
    const file = target.value;
    const hasName = this.nodes.index.has([file, name]);
    return !hasName && !table.mayBeMocked && !table.starsLeadToMockedFile ? table.dynamicTargets : null;
  }

  mayEndWithout(this: Pinned<ResolutionGraph>, target: ModuleRef, name: SemaAtom): boolean {
    if (this.commonjs.mayEndWithout(target, name)) return true;
    const dynamicTargetsBehind = this.dynamicTargetsBehind(target, name);
    const holds =
      dynamicTargetsBehind !== null && dynamicTargetsBehind.kind === DynamicStarTargetsKind.One
        ? this.commonjs.mayEndWithout(dynamicTargetsBehind.value, name)
        : dynamicTargetsBehind !== null && dynamicTargetsBehind.kind === DynamicStarTargetsKind.Many
          ? true
          : false;
    return holds;
  }

  resolutionNamedAheadOfStars(this: Pinned<ResolutionGraph>, target: ModuleRef, name: SemaAtom): Resolution {
    const targets = this.dynamicTargetsBehind(target, name);
    if (target.kind === ModuleRefKind.File && targets !== null) {
      const file = target.value;
      return dynamicStarTargetsForNameExportedAgain(targets, this.modules, file, name);
    }
    return capturedResolution(this.modules, target, name);
  }

  isResolvedByMocks(this: Pinned<ResolutionGraph>, target: ModuleRef, name: SemaAtom): boolean {
    if (target.kind !== ModuleRefKind.File) return false;
    const file = target.value;
    const node = this.nodes.index.get([file, name]);
    if (node === null) return false;
    return this.resolvedByMocks.has(node);
  }

  follow(this: Pinned<ResolutionGraph>, node: u32, kind: NodeKind, target: ModuleRef, name: SemaAtom): void {
    const { nodes, modules } = this;
    const end = pinned(SUMMARY_EMPTY.copy());
    const table = findTable(this.files, target);
    if (table === null && kind === NodeKind.Indirect) {
      end.binding = capturedResolution(modules, target, name);
      end.endsInFileThatMayBeMocked = this.mocked.contains(target);
    } else if (table === null && kind === NodeKind.Star) {
      end.provider = capturedResolution(modules, target, name);
      end.hasUnmockedProvider = true;
    } else {
      if (table === null) unreachable();
      const file = this.files[table];
      const targetNode = nodes.index.get([file, name]);
      done3: {
        if (targetNode !== null) {
          if (!this.resolvedByMocks.has(targetNode)) {
            this.edges.room[node].push(targetNode);
            end.endsInFileThatMayBeMocked = kind === NodeKind.Indirect && nodes.tables.room[table].mayBeMocked;
            end.mayBeSettledByMock = kind === NodeKind.Indirect && nodes.tables.room[table].mayBeSettledByMock(targetNode);
            break done3;
          }
        }
        if (name !== KNOWN_default) {
          const targets = nodes.tables.room[table].dynamicTargets;
          if (kind === NodeKind.Indirect) {
            end.binding = dynamicStarTargetsForNameExportedAgain(targets, modules, file, name);
          } else {
            end.provider = dynamicStarTargetsForName(targets, modules, file, name);
            end.hasUnmockedProvider = targetNode !== null || nodes.tables.room[table].hasUnmockedDynamicNames;
          }
        }
      }
    }
    const start = this.starts.room[node];
    start.become(start.copy().join(end, nodes.keys.room[node]));
  }

  solve(this: Pinned<ResolutionGraph>): [Pinned<Vec<[SemaAtom, Pinned<ResolvedName>]>>, Pinned<Vec<usize>>] {
    const leadsOn = (given: usize): boolean => this.edges.room[given].length !== 0;
    const end = this.edges.length;
    const nodesThatLeadOn = pinned(new Vec<usize>());
    for (let item = 0; item < end; item++) {
      if (!leadsOn(item)) continue;
      nodesThatLeadOn.push(item);
    }
    const placeOf2 = pinned(vecOf(filled<u32>(this.edges.length, LEADS_NOWHERE)));
    const all = nodesThatLeadOn.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const node = all[i];
      placeOf2.room[node] = i;
    }
    const edgesBetween = (given: usize): Pinned<Vec<u32>> => {
      const all = this.edges.room[given].all();
      const vec = pinned(new Vec<u32>());
      for (const item of all) {
        const item2 = placeOf2.room[item];
        if (item2 === LEADS_NOWHERE) continue;
        vec.push(item2);
      }
      return vec;
    };
    const edges = mappedList<usize, Pinned<Vec<u32>>>(nodesThatLeadOn.all(), item => edgesBetween(item));
    const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
    const endAt = (node: usize): Pinned<Summary> => this.starts.room[node].copy();
    const summaries = pinned(roomy<Pinned<Summary>>(components.length));
    const componentsAll = components.all();
    for (let component = 0; component < componentsAll.length; component++) {
      const places = componentsAll[component];
      const all = places.all();
      const isStarName = (given: usize): boolean => this.nodes.findStarTable(given >>> 0) !== null;
      const hasDynamicStars = (given: usize): boolean => isStarName(given) && !this.nodes.isInFileWithoutDynamicStars(given >>> 0);
      const first = nodesThatLeadOn.room[places.room[0]];
      let representative: usize;
      if (places.length === 1) {
        representative = first;
      } else {
        let found: usize | null = null;
        for (const item of all) {
          const nodesThatLeadOnItem = nodesThatLeadOn.room[item];
          if (hasDynamicStars(nodesThatLeadOnItem)) {
            found = nodesThatLeadOnItem;
            break;
          }
        }
        const result = found;
        let x: usize | null;
        if (result !== null) {
          x = result;
        } else {
          let found: usize | null = null;
          for (const item of all) {
            const nodesThatLeadOnItem = nodesThatLeadOn.room[item];
            if (isStarName(nodesThatLeadOnItem)) {
              found = nodesThatLeadOnItem;
              break;
            }
          }
          x = found;
        }
        representative = x ?? first;
      }
      const key = this.nodes.keys.room[representative];
      let summary: Pinned<Summary> = SUMMARY_EMPTY.copy();
      for (const item of all) {
        const member = nodesThatLeadOn.room[item];
        summary = summary.join(this.starts.room[member].copy(), key);
        for (const target of this.edges.room[member].all()) {
          const place = placeOf2.room[target];
          if (place === LEADS_NOWHERE) {
            summary = summary.join(endAt(target), key);
            continue;
          }
          const targetComponent = componentOf.room[place];
          if (targetComponent !== component) summary = summary.join(summaries.room[targetComponent].copy(), key);
        }
      }
      summaries.push(summary.copy());
    }
    const summaryOf = (node: usize): Pinned<Summary> => {
      const place = placeOf2.room[node];
      if (place === LEADS_NOWHERE) return endAt(node);
      return summaries.room[componentOf.room[place]].copy();
    };
    const all2 = this.nodes.keys.all();
    const isLostUnlessFollowed = (node: u32, summary: Pinned<Summary>): boolean => {
      const all = this.edges.room[node].all();
      const isCompared = summary.isComparedAtRunTime();
      const isLeftToRun = summary.binding.kind === ResolutionKind.NotFound && summary.provider.kind === ResolutionKind.DynamicStar;
      if (!(isLeftToRun || isCompared)) return false;
      let found: boolean = false;
      for (const item of all) {
        if (this.nodes.isInFileWithoutDynamicStars(item)) {
          let holds = !isCompared;
          if (!holds) {
            const behind = summaryOf(item);
            const mayBeFoundAtRun = behind.binding.kind === ResolutionKind.NotFound && behind.provider.kind !== ResolutionKind.NotFound;
            holds = mayBeFoundAtRun || behind.isComparedAtRunTime();
          }
          if (holds) {
            found = true;
            break;
          }
        }
      }
      return found;
    };
    const isFollowed = (given: u32): boolean => {
      const summary = summaryOf(given);
      return summary.shouldFollowEveryStar() || isLostUnlessFollowed(given, summary);
    };
    const end2 = this.edges.length;
    const results = pinned(new Vec<[u32, Pinned<ResolvedName>]>());
    results.reserve(all2.length);
    for (let i = 0; i < all2.length; i++) results.push([all2[i][1], summaryOf(i).resolve()]);
    const vec = pinned(new Vec<u32>());
    for (let item = 0; item < end2; item++) {
      if (!isFollowed(item)) continue;
      vec.push(item);
    }
    return [results, this.findStarTables(vec)];
  }

  findStarTables(this: Pinned<ResolutionGraph>, pendingNodes: Pinned<Vec<u32>>): Vec<usize> {
    const isVisited = pinned(vecOf(filled(this.edges.length, false)));
    for (const node of pendingNodes.all()) isVisited.room[node] = true;
    const tables = pinned(new Vec<usize>());
    while (pendingNodes.length > 0) {
      const node = pendingNodes.pop();
      const table = this.nodes.findStarTable(node);
      if (table === null) continue;
      tables.push(table);
      for (const target of this.edges.room[node].all()) {
        const old = isVisited.room[target];
        isVisited.room[target] = true;
        if (!old) pendingNodes.push(target);
      }
    }
    return tables.moved();
  }
}

const LEADS_NOWHERE: u32 = 0xffffffff;

function findFailingMockedNames(
  nodes: Pinned<NameNodes>,
  entries: Lasting<Pinned<ExportEntries>[]>,
  results: Lasting<[SemaAtom, Pinned<ResolvedName>][]>,
): Vec<u32> {
  const all = nodes.tables.all();
  const count = Math.min(all.length, entries.length);
  const vec = pinned(new Vec<u32>());
  for (let i = 0; i < count; i++) {
    const table = all[i];
    const module = entries[i];
    if (!table.mayBeMocked) continue;
    const from = table.nodes[0];
    const exportEntrys = module.own.all();
    const exportEntrysCount = exportEntrys.length;
    for (let i2 = 0; i2 < exportEntrysCount; i2++) {
      const node = from + i2;
      const [name, entry]: [SemaAtom, ExportEntry] = exportEntrys[i2];
      const resolution = results[node][1].resolution;
      const fails = resolution.kind === ResolutionKind.NotFound ? !module.dropsAbsentExports : resolution.kind === ResolutionKind.Ambiguous;
      if (!(fails && name !== KNOWN_default && entry.kind === ExportEntryKind.Indirect)) continue;
      vec.push(node);
    }
  }
  return vec.moved();
}

/** Adds the names that a file has only by stars from files whose names are left to mocks. */
function extendToStarsAbove(
  scans: Pinned<Scans>,
  nodes: Pinned<NameNodes>,
  entries: Lasting<Pinned<ExportEntries>[]>,
  resolvedByMocks: Pinned<HashSet<u32, typeof ManualsOfU32>>,
): void {
  const iterator: Pinned<Iter<u32>> = new Iter<u32>(resolvedByMocks.all.all(), 0);
  const set = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
  for (let next: u32 | null = iterator.next(); next !== null; next = iterator.next()) set.insert(nodes.keys.room[next][1]);
  const users = pinned(HashMap.default2<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>(ManualsOfU32));
  const waits = pinned(HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32));
  const all = nodes.tables.all();
  const count = Math.min(all.length, entries.length);
  for (let i = 0; i < count; i++) {
    const table = all[i];
    const module = entries[i];
    const [from, end]: [u32, u32] = table.starNodes();
    for (let node = from; node < end; node++) {
      const name = nodes.keys.room[node][1];
      if (!set.has(name)) continue;
      const targetOf2 = (given: u32): ModuleRef | null => {
        const x = scans.of(module.file).sites.room[given];
        if (x.kind === ScannedSiteKind.Module) return x.value;
        return null;
      };
      for (const target of module.stars.all()) {
        const target2 = targetOf2(target);
        if (target2 === null) continue;
        if (target2.kind === ModuleRefKind.File) {
          const file = target2.value;
          const targetNode = nodes.index.lookUp([file, name]);
          if (targetNode !== undefined) {
            const entryX = users.getOrInsertWith(targetNode, () => new Vec<u32>());
            entryX.push(node);
            const x2 = waits.findOrInsert(node, 0);
            waits.rows.values.room[x2] = waits.rows.values.room[x2] + 1;
          }
        }
      }
    }
  }
  const iterator2: Pinned<Iter<u32>> = new Iter<u32>(resolvedByMocks.all.all(), 0);
  const pending = pinned(new Vec<u32>());
  for (let next: u32 | null = iterator2.next(); next !== null; next = iterator2.next()) pending.push(next);
  while (pending.length > 0) {
    const target = pending.pop();
    const i = users.find(target);
    const x = i !== null ? pinned(users.rows.remove_2(i)) : null;
    for (const user of (x ?? pinned(new Vec<u32>())).all()) {
      const i = waits.find(user);
      if (i === null) unreachable();
      waits.rows.values.room[i]--;
      if (waits.rows.values.room[i] === 0 && resolvedByMocks.insert(user)) pending.push(user);
    }
  }
}

function findLinkFailure(
  scans: Pinned<Scans>,
  importer: FileId,
  dropsAbsentExports: boolean,
  entry: ExportEntry,
  resolution: Resolution,
): Pinned<PendingFailure> | null {
  if (!(entry.kind === ExportEntryKind.Indirect && entry.written !== null)) return null;
  const { site, name } = entry;
  const written = entry.written;
  const x = scans.of(importer).sites.room[site];
  if (x.kind !== ScannedSiteKind.Module) return null;
  const exporter = x.value;
  let kind: ModuleFailureKind;
  switch (resolution.kind) {
    case ResolutionKind.NotFound:
      if (dropsAbsentExports && name !== KNOWN_default) return null;
      kind = { kind: ModuleFailureKindTag.ExportNotFound, exporter, name };
      break;
    case ResolutionKind.Ambiguous:
      kind = { kind: ModuleFailureKindTag.ExportAmbiguous, exporter, name };
      break;
    default:
      return null;
  }
  return written.fail(importer, kind);
}

function findAbsentName(
  tables: Pinned<ExportTables>,
  modules: Pinned<ModuleSet>,
  written: Pinned<WrittenImport>,
): [Pinned<PendingFailure>, CommonJsImport] | null {
  const writtenImported = written.imported;
  const { importer, exporter, name } = writtenImported;
  const exporter2: ModuleRef = { kind: ModuleRefKind.File, value: exporter };
  let resolved = tables.resolveIn(modules, exporter2, name);
  const resolution = resolved.resolution;
  if (resolution.kind === ResolutionKind.Synthetic) {
    const { module, name } = resolution;
    if (tables.commonjs.isHidden(module, name)) resolved = tables.followGetter(resolved);
  }
  const resolvedResolution = resolved.resolution;
  if (resolvedResolution.kind !== ResolutionKind.Synthetic) return null;
  const { module: owner, name: ownedName } = resolvedResolution;
  if (ownedName === KNOWN_default || !tables.commonjs.mayLack(owner, ownedName)) return null;
  const commonjsFile = modules.findCommonjsFile(exporter2);
  let imported: CommonJsImport;
  if (commonjsFile !== null) {
    imported = written.imported;
  } else {
    const exporter = modules.findCommonjsFile(owner);
    if (exporter === null) return null;
    imported = new CommonJsImport(importer, exporter, ownedName);
  }
  const kind: ModuleFailureKind = { kind: ModuleFailureKindTag.ExportMayBeAbsent, exporter: exporter2, name };
  return [written.written.fail(importer, kind), imported];
}

export class BegunExports implements Value {
  constructor(
    readonly entries: Pinned<Vec<Pinned<ExportEntries>>>,
    readonly commonjsImports: Pinned<Vec<Pinned<WrittenImport>>>,
    readonly commonjsNamespaceLoads: Pinned<Vec<FileId>>,
    readonly tableFiles: Pinned<Vec<FileId>>,
    readonly starTables: Pinned<Vec<Pinned<Vec<u32>>>>,
    readonly namesLeftOut: Pinned<HashSet<SemaAtom, typeof AtomOfU32>>,
    readonly nodes: Pinned<NameNodes>,
  ) {}
}

export class ImportsFromCommonJs implements Value {
  constructor(
    readonly written: Pinned<Vec<Pinned<WrittenImport>>>,
    readonly namespaceLoads: Pinned<Vec<FileId>>,
  ) {}
}

export class ImportsFoundInCommonJs implements Value {
  constructor(
    readonly failures: Pinned<Vec<Pinned<PendingFailure>>>,
    readonly droppedNames: Pinned<Vec<CommonJsImport>>,
    readonly absentNames: Pinned<Vec<[CommonJsImport, FailureOrder]>>,
    readonly imports: Pinned<Vec<CommonJsImport>>,
    readonly namespaceLoads: Pinned<Vec<FileId>>,
  ) {}
}

export function beginExports(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  entries: CollectedEntries,
  mocked: Pinned<MockedModules>,
): BegunExports {
  return beginExportsFor(scans, modules, entries, mocked, [input, modules]);
}

function beginExportsFor(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  entries: CollectedEntries,
  mocked: Pinned<MockedModules>,
  askers: [Pinned<BindInput>, Pinned<ModuleSet>] | null,
): BegunExports {
  const { tables: entries2, commonjsImports, commonjsNamespaceLoads } = entries;
  const all = entries2.all();
  const tableFiles = pinned(new Vec<u32>());
  tableFiles.reserve(all.length);
  for (const item of all) tableFiles.push(item.file);
  const hasTable = (file: FileId): boolean => modules.tableFile({ kind: ModuleRefKind.File, value: file }) !== null;
  modules.recordFiles.all();
  const steps = StepClock.new(Stage.BindModules);
  const [componentOf, starExports, starTables, asked]: [
    Pinned<Vec<u32>>,
    Pinned<Vec<Pinned<StarExports>>>,
    Pinned<Vec<Pinned<Vec<u32>>>>,
    AskedNames,
  ] = computeStarExports(scans, entries2.all(), tableFiles.all(), mocked, askers);
  steps.end("exports: stars");
  const nodes = NameNodes.default();
  const exportEntriess = entries2.all();
  let sum: usize = 0;
  for (const item of exportEntriess) sum += item.own.length;
  nodes.keys.reserve(sum);
  nodes.index.reserve(sum);
  const exportEntriess2 = entries2.all();
  const componentOfAll = componentOf.all();
  const count = Math.min(exportEntriess2.length, componentOfAll.length);
  for (let i = 0; i < count; i++) {
    const module = exportEntriess2[i];
    const component = componentOfAll[i];
    const mayBeMocked = mocked.contains({ kind: ModuleRefKind.File, value: module.file });
    const leavesOutNames = module.stars.length !== 0 && !asked.withIsWhole(component);
    const starExports2 = starExports.room[component];
    nodes.addFile(module, starExports2, mayBeMocked, leavesOutNames);
  }
  steps.end("exports: a node for each name");
  return new BegunExports(entries2, commonjsImports, commonjsNamespaceLoads, tableFiles, starTables, asked.leftOut, nodes);
}

export function resolveBegunExports(
  files: Files,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  begun: BegunExports,
  commonjs: Pinned<CommonJsTexts>,
  mocked: Pinned<MockedModules>,
): [Pinned<ExportTables>, ImportsFromCommonJs] {
  const { entries, commonjsImports, commonjsNamespaceLoads, tableFiles, starTables, namesLeftOut, nodes } = begun;
  const steps = StepClock.new(Stage.BindModules);
  const solve = (
    resolvedByMocks: Pinned<HashSet<u32, typeof ManualsOfU32>>,
  ): [Pinned<Vec<[SemaAtom, Pinned<ResolvedName>]>>, Pinned<Vec<usize>>, Pinned<Vec<[[FileId, SemaAtom], Resolution]>>] => {
    const each = pinned(SUMMARY_EMPTY.copy());
    const each2 = pinned(new Vec<u32>());
    const graph = pinned(
      new ResolutionGraph(
        scans,
        modules,
        commonjs,
        tableFiles.all(),
        nodes,
        resolvedByMocks,
        mocked,
        /* starts */ vecOf<Pinned<Summary>>(madeTimes(nodes.keys.length, (): Pinned<Summary> => each.copy())),
        /* edges */ vecOf<Pinned<Vec<u32>>>(madeTimes(nodes.keys.length, (): Pinned<Vec<u32>> => each2.clone())),
        /* statementsAheadOfStars */ new Vec<[[u32, u32], Resolution]>(),
      ),
    );
    const all = nodes.tables.all();
    const exportEntriess = entries.all();
    const count = Math.min(all.length, exportEntriess.length);
    for (let i = 0; i < count; i++) {
      const table = all[i];
      const module = exportEntriess[i];
      graph.addFile(table, module);
    }
    steps.end("exports: what each name leads to");
    const statementsAheadOfStars = pinned(graph.statementsAheadOfStars.taken());
    const [results, followedTables]: [Pinned<Vec<[SemaAtom, Pinned<ResolvedName>]>>, Pinned<Vec<usize>>] = graph.solve();
    steps.end("exports: solve");
    return [results, followedTables, statementsAheadOfStars];
  };
  let solved = solve(pinned(HashSet.default2<u32, typeof ManualsOfU32>(ManualsOfU32)));
  const failing = pinned(findFailingMockedNames(nodes, entries.all(), solved[0].all()));
  if (failing.length !== 0) {
    const all = failing.all();
    const set = pinned(HashSet.default2<u32, typeof ManualsOfU32>(ManualsOfU32));
    for (const value of all) set.insert(value);
    extendToStarsAbove(scans, nodes, entries.all(), set);
    const next = solve(set);
    const old = solved;
    solved = next;
    const failed = old[0];
    for (const node of failing.all()) solved[0].room[node] = failed.room[node];
  }
  const [results, followedTables, statementsAheadOfStars]: [
    Pinned<Vec<[u32, Pinned<ResolvedName>]>>,
    Pinned<Vec<usize>>,
    Pinned<Vec<[[u32, u32], Resolution]>>,
  ] = solved;
  sharedSortByKey<[[FileId, SemaAtom], Resolution], [FileId, u32]>(
    statementsAheadOfStars.all(),
    given => {
      const file = given[0][0];
      const name = given[0][1];
      return [file, name];
    },
    fileIdAndU32CmpOrd2,
  );
  const all = statementsAheadOfStars.all();
  const followedTablesAll = followedTables.all();
  for (const table of followedTablesAll) nodes.tables.room[table].followsEveryStar = true;
  for (const table of all) {
    const table2 = findTable(tableFiles.all(), { kind: ModuleRefKind.File, value: table[0][0] });
    if (table2 === null) continue;
    nodes.tables.room[table2].followsEveryStar = true;
  }
  const failures = pinned(new Vec<Pinned<PendingFailure>>());
  const indirectSites = pinned(new Vec<[u32, u32, u32]>());
  const fileTables = nodes.tables.all();
  const exportEntriess = entries.all();
  const count = Math.min(fileTables.length, exportEntriess.length);
  for (let i = 0; i < count; i++) {
    const table = fileTables[i];
    const module = exportEntriess[i];
    const ownResults = subarray(results.room, table.nodes[0], results.length);
    const from = table.nodes[0];
    const exportEntrys = module.own.all();
    const count2 = Math.min(exportEntrys.length, ownResults.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const exportEntry = exportEntrys[i2];
      const ownResult = ownResults[i2];
      const node = from + i2;
      const entry = exportEntry[1];
      const resolved = ownResult[1];
      const linkFailure = findLinkFailure(scans, module.file, module.dropsAbsentExports, entry, resolved.resolution);
      if (linkFailure !== null) failures.push(linkFailure);
      if (entry.kind === ExportEntryKind.Indirect) indirectSites.push([node, entry.site, entry.name]);
    }
  }
  steps.end("exports: failures, indirect sites");
  const numberTables = pinned(numberTablesByFile(tableFiles.all()));
  const nodesFileTables = nodes.tables.all();
  const tables = pinned(
    new ExportTables(
      tableFiles.moved(),
      /* tableByFile */ numberTables.moved(),
      nodes.tables.moved(),
      starTables.moved(),
      results.moved(),
      indirectSites.moved(),
      nodes.index.moved(),
      namesLeftOut.moved(),
      statementsAheadOfStars.moved(),
      /* namesThatMocksMaySettle */ new Vec<[[u32, u32], [ModuleRef, u32]]>(),
      nodesFileTables.some(x => x.mayBeMocked),
      failures.moved(),
      CommonJsNames.default().moved(),
      new Vec<CommonJsImport>(),
      /* absentCommonjsNames */ new Vec<[CommonJsImport, FailureOrder]>(),
      /* droppedCommonjsNames */ new Vec<CommonJsImport>(),
      /* commonjsNamespaceLoads */ new Vec<u32>(),
    ),
  );
  tables.commonjs.become(resolveCommonjsNames(files, modules, tables, commonjs.entries()));
  steps.end("exports: names of CommonJS modules");
  const end = tables.statementsAheadOfStars.length;
  for (let position = 0; position < end; position++) {
    const named = ResolvedName.new(tables.statementsAheadOfStars.room[position][1]);
    const next = tables.follow(named).resolution;
    tables.statementsAheadOfStars.room[position] = [tables.statementsAheadOfStars.room[position][0], next];
  }
  const tablesEnd = tables.results.length;
  for (let position = 0; position < tablesEnd; position++) {
    const resolved = tables.follow(tables.results.room[position][1]);
    tables.results.room[position] = [tables.results.room[position][0], resolved];
    const resolution = resolved.resolution;
    if (resolution.kind === ResolutionKind.Namespace) {
      const commonjsFile = modules.findCommonjsFile(resolution.module);
      if (commonjsFile !== null) commonjsNamespaceLoads.push(commonjsFile);
    }
  }
  steps.end("exports: follow the results");
  tables.keepNamesThatMocksMaySettle(scans);
  const imports = new ImportsFromCommonJs(commonjsImports, commonjsNamespaceLoads);
  return [tables, imports];
}

export class ExportTables implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<FileId>>>,
    readonly tableByFile: Inline<Pinned<Vec<u32>>>,
    readonly tables: Inline<Pinned<Vec<Pinned<FileTable>>>>,
    readonly starTables: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly results: Inline<Pinned<Vec<[SemaAtom, Pinned<ResolvedName>]>>>,
    readonly indirectSites: Inline<Pinned<Vec<[u32, u32, SemaAtom]>>>,
    readonly index: Inline<Pinned<HashMap<[FileId, SemaAtom], u32, typeof OfFileIdAndAtomAtom>>>,
    readonly namesLeftOut: Inline<Pinned<HashSet<SemaAtom, typeof AtomOfU32>>>,
    readonly statementsAheadOfStars: Inline<Pinned<Vec<[[FileId, SemaAtom], Resolution]>>>,
    readonly namesThatMocksMaySettle: Inline<Pinned<Vec<[[FileId, SemaAtom], [ModuleRef, SemaAtom]]>>>,
    readonly someFileMayBeMocked: boolean,
    readonly failures: Inline<Pinned<Vec<Pinned<PendingFailure>>>>,
    readonly commonjs: Inline<Pinned<CommonJsNames>>,
    readonly commonjsImports: Inline<Pinned<Vec<CommonJsImport>>>,
    readonly absentCommonjsNames: Inline<Pinned<Vec<[CommonJsImport, FailureOrder]>>>,
    readonly droppedCommonjsNames: Inline<Pinned<Vec<CommonJsImport>>>,
    readonly commonjsNamespaceLoads: Inline<Pinned<Vec<FileId>>>,
  ) {}

  findImportsFromCommonjsModules(
    this: Pinned<ExportTables>,
    modules: Pinned<ModuleSet>,
    asked: ImportsFromCommonJs,
  ): ImportsFoundInCommonJs {
    const steps = StepClock.new(Stage.BindModules);
    const failures = pinned(new Vec<Pinned<PendingFailure>>());
    const droppedNames = pinned(new Vec<CommonJsImport>());
    const absentNames = pinned(new Vec<[CommonJsImport, [boolean, FailureOrder]]>());
    for (const written of asked.written.all()) {
      const absentName = findAbsentName(this, modules, written);
      if (absentName !== null) {
        const pending = pinned(absentName[0].copy());
        const imported = absentName[1];
        if (written.isDroppedIfAbsent) {
          droppedNames.push(imported);
          continue;
        }
        failures.push(pending.copy());
        const order = written.askedBy === null;
        absentNames.push([imported, [order, written.written.order]]);
      }
    }
    sharedSortByKey(
      absentNames.all(),
      ([imported, order]: [CommonJsImport, [boolean, FailureOrder]]): [FileId, [boolean, FailureOrder]] => {
        return [imported.importer, order];
      },
      fileIdAndBoolAndFailureOrderCmpOrd2,
    );
    const commonJsImports = absentNames.all();
    const writtenImports = asked.written.all();
    const imports = pinned(new Vec<CommonJsImport>());
    for (const writtenImport of writtenImports) {
      const f = (imported: CommonJsImport): CommonJsImport | null => {
        const named: ModuleRef = { kind: ModuleRefKind.File, value: imported.exporter };
        const exporter = this.findCommonjsExporter(modules, named, imported.name);
        if (exporter === null) return null;
        return new CommonJsImport(imported.importer, exporter, imported.name);
      };
      const commonJsImport = f(writtenImport.imported);
      if (commonJsImport === null) continue;
      imports.push(commonJsImport);
    }
    const namespaceLoads = asked.namespaceLoads;
    sortPart(namespaceLoads.room, 0, namespaceLoads.length, (x, y) => fileIdCmp(x, y));
    namespaceLoads.dedup((x, y) => x === y);
    steps.end("exports: imports from CommonJS modules");
    const vec = pinned(new Vec<[CommonJsImport, FailureOrder]>());
    vec.reserve(commonJsImports.length);
    for (const commonJsImport of commonJsImports) vec.push([commonJsImport[0], commonJsImport[1][1]]);
    return new ImportsFoundInCommonJs(failures, droppedNames, /* absentNames */ vec, imports, namespaceLoads);
  }

  keepImportsFromCommonjsModules(this: Pinned<ExportTables>, found: ImportsFoundInCommonJs): void {
    for (const failure of found.failures.all()) this.failures.push(failure.copy());
    const failures = this.failures;
    sharedSortByKey(
      failures.all(),
      (pending: Pinned<PendingFailure>): [FileId, FailureOrder] => [pending.failure.importer, pending.order],
      fileIdAndFailureOrderCmpOrd2,
    );
    this.droppedCommonjsNames.become(found.droppedNames);
    this.absentCommonjsNames.become(found.absentNames);
    this.commonjsImports.become(found.imports);
    this.commonjsNamespaceLoads.become(found.namespaceLoads);
  }

  findTable(this: Pinned<ExportTables>, module: ModuleRef): usize | null {
    "use inline";
    if (module.kind !== ModuleRefKind.File) return null;
    const file = module.value;
    if (file >= this.tableByFile.length) return null;
    const table = this.tableByFile.room[file];
    return table !== NO_TABLE ? table : null;
  }

  followGetter(this: Pinned<ExportTables>, resolved: Pinned<ResolvedName>): Pinned<ResolvedName> {
    const resolvedResolution = resolved.resolution;
    if (resolvedResolution.kind !== ResolutionKind.Synthetic) return resolved;
    const { module, name } = resolvedResolution;
    const resolution = this.commonjs.find(module, name);
    if (resolution !== null) return new ResolvedName(resolution, resolved.requiredName, resolved.isComparedOnlyWithMocks);
    return resolved;
  }

  follow(this: Pinned<ExportTables>, resolved: Pinned<ResolvedName>): Pinned<ResolvedName> {
    const resolution = resolved.resolution;
    if (resolution.kind === ResolutionKind.Synthetic) {
      const { module, name } = resolution;
      if (this.commonjs.isCopied(module, name)) return resolved;
    }
    return this.followGetter(resolved);
  }

  resolve(this: Pinned<ExportTables>, modules: Pinned<ModuleSet>, module: FileId, name: SemaAtom): Pinned<ResolvedName> {
    const node = this.index.lookUp([module, name]);
    if (node !== undefined) {
      return this.results.room[node][1];
    }
    this.assertHasPlaceFor(module, name);
    const table = this.tableOf(module);
    let resolution: Resolution;
    if (table === null) {
      resolution = capturedResolution(modules, { kind: ModuleRefKind.File, value: module }, name);
    } else if (table !== null && name === KNOWN_default && !table.mayBeMocked) {
      resolution = { kind: ResolutionKind.NotFound };
    } else {
      if (table === null) unreachable();
      resolution = dynamicStarTargetsForName(table.dynamicTargets, modules, module, name);
    }
    const resolved = ResolvedName.new(resolution);
    return this.follow(resolved);
  }

  resolveIn(this: Pinned<ExportTables>, modules: Pinned<ModuleSet>, target: ModuleRef, name: SemaAtom): Pinned<ResolvedName> {
    "use inline";
    const file = modules.tableFile(target);
    if (file !== null) return this.resolve(modules, file, name);
    return this.follow(ResolvedName.new(capturedResolution(modules, target, name)));
  }

  resolveRequired(this: Pinned<ExportTables>, modules: Pinned<ModuleSet>, target: ModuleRef, name: SemaAtom): Pinned<ResolvedName> {
    const resolved = this.resolveIn(modules, target, name);
    if (modules.tableFile(target) !== null) return resolved;
    return this.followGetter(resolved);
  }

  findCommonjsExporter(this: Pinned<ExportTables>, modules: Pinned<ModuleSet>, named: ModuleRef, name: SemaAtom): FileId | null {
    const file = modules.tableFile(named);
    if (file === null) return modules.findCommonjsFile(named);
    if (name === KNOWN_default) return null;
    const table = this.tableOf(file);
    if (table === null) return null;
    const dynamicTargets = table.dynamicTargets;
    if (dynamicTargets.kind !== DynamicStarTargetsKind.One) return null;
    const target = dynamicTargets.value;
    const x = this.index.find([file, name]);
    if (x === null) {
      this.assertHasPlaceFor(file, name);
    } else {
      const node = this.index.rows.values.room[x];
      const starNodes = table.starNodes();
      const isLeftToTarget =
        node >= starNodes[0] &&
        node < starNodes[1] &&
        holdsFor(
          this.resolve(modules, file, name).resolution,
          resolution => resolution.kind === ResolutionKind.Synthetic && equalsModuleRef(resolution.module, target),
        );
      if (!isLeftToTarget) return null;
    }
    return modules.findCommonjsFile(target);
  }

  isHiddenFromNamespace(this: Pinned<ExportTables>, modules: Pinned<ModuleSet>, named: ModuleRef, name: SemaAtom): boolean {
    "use inline";
    const exporter = this.findCommonjsExporter(modules, named, name);
    return exporter !== null && this.commonjs.isHidden({ kind: ModuleRefKind.File, value: exporter }, name);
  }

  assertHasPlaceFor(this: Pinned<ExportTables>, file: FileId, name: SemaAtom): void {
    if (!(!this.namesLeftOut.has(name) || !this.leavesOutNames(file))) unreachable();
  }

  leavesOutNames(this: Pinned<ExportTables>, file: FileId): boolean {
    "use inline";
    const tableOf = this.tableOf(file);
    return tableOf !== null && tableOf.leavesOutNames;
  }

  names(this: Pinned<ExportTables>, module: FileId): Lasting<[SemaAtom, Pinned<ResolvedName>][]> {
    "use inline";
    const table = this.tableOf(module);
    const nodes = table !== null ? table.nodes : [0, 0];
    return subarray(this.results.room, nodes[0], nodes[1]);
  }

  ownNames(this: Pinned<ExportTables>, module: FileId): Lasting<[SemaAtom, Pinned<ResolvedName>][]> {
    const table = this.tableOf(module);
    if (table === null) return [];
    const names = subarray(this.results.room, table.nodes[0], table.nodes[1]);
    return subarray(names, 0, table.ownCount);
  }

  findIndirectSite(this: Pinned<ExportTables>, module: FileId, position: usize): u32 | null {
    "use inline";
    const indirectName = this.findIndirectName(module, position);
    if (indirectName === null) return null;
    return indirectName[0];
  }

  findIndirectName(this: Pinned<ExportTables>, module: FileId, position: usize): [u32, SemaAtom] | null {
    const tableOf = this.tableOf(module);
    if (tableOf === null) return null;
    const node = (tableOf.nodes[0] + (position >>> 0)) >>> 0;
    const found = searchBy(this.indirectSites.all(), x => {
      return orderOf(x[0], node);
    });
    const result = found instanceof ThrownUsize ? null : found;
    if (result !== null) {
      const [, site, name] = this.indirectSites.room[result];
      return [site, name];
    }
    return null;
  }

  exportsImportedName(this: Pinned<ExportTables>, module: FileId, site: u32, name: SemaAtom): boolean {
    "use inline";
    const to = this.ownNames(module).length;
    return anyFrom(0, to, i => {
      const indirectName = this.findIndirectName(module, i);
      return indirectName !== null && indirectName[0] === site && indirectName[1] === name;
    });
  }

  filesSearchedFor(this: Pinned<ExportTables>, module: FileId, name: SemaAtom): Vec<FileId> {
    const start = this.findTable({ kind: ModuleRefKind.File, value: module });
    const all: Lasting<u32[]> = start !== null ? [start >>> 0] : [];
    const searched = pinned(vecOf(all));
    let next: usize = 0;
    for (;;) {
      if (next >= searched.length) break;
      const table = searched.room[next];
      next++;
      const file = this.files.room[table];
      const node = this.index.get([file, name]);
      let holds: boolean;
      if (node !== null) {
        const starNodes = this.tables.room[table].starNodes();
        holds = node >= starNodes[0] && node < starNodes[1];
      } else {
        holds = false;
      }
      if (!holds && this.findStatementAheadOfStars(file, name) === null) continue;
      for (const target of this.starTables.room[table].all()) {
        const k = this.files.room[target];
        const hasName = this.index.has([k, name]);
        if (hasName && !searched.all().includes(target)) searched.push(target);
      }
    }
    return mappedList<u32, u32>(searched.all(), item => this.files.room[item]).moved();
  }

  /** The names that stars and statements lead to, up to the declarations. */
  namesBehind(this: Pinned<ExportTables>, scans: Pinned<Scans>, file: FileId, name: SemaAtom): Vec<[FileId, SemaAtom]> {
    const found = pinned(vecOf<[u32, u32]>([[file, name]]));
    const all = found.all();
    const set = pinned(HashSet.default2<[FileId, SemaAtom], typeof OfFileIdAndAtomAtom>(OfFileIdAndAtomAtom));
    for (const value of all) set.insert(value);
    let next: usize = 0;
    for (;;) {
      if (next >= found.length) break;
      const file = found.room[next][0];
      const name = found.room[next][1];
      next++;
      const table = this.findTable({ kind: ModuleRefKind.File, value: file });
      if (table === null) continue;
      const x = this.index.find([file, name]);
      if (x === null) continue;
      const node = this.index.rows.values.room[x];
      const starNodes = this.tables.room[table].starNodes();
      const ownPosition: usize | null = !(node >= starNodes[0] && node < starNodes[1])
        ? (node - this.tables.room[table].nodes[0]) >>> 0
        : null;
      const named: [u32, SemaAtom] | null = ownPosition !== null ? this.findIndirectName(file, ownPosition) : null;
      if (named !== null) {
        const [site, listed] = named;
        const x = scans.of(file).sites.room[site];
        if (x.kind === ScannedSiteKind.Module && x.value.kind === ModuleRefKind.File) {
          const target = x.value.value;
          if (set.insert([target, listed])) found.push([target, listed]);
        }
      }
      if (ownPosition !== null && this.findStatementAheadOfStars(file, name) === null) continue;
      for (const target of this.starTables.room[table].all()) {
        const key = this.files.room[target];
        if (this.index.has([key, name]) && set.insert([key, name])) {
          found.push([key, name]);
        }
      }
    }
    return found.moved();
  }

  hasDynamicNames(this: Pinned<ExportTables>, module: ModuleRef): boolean {
    const table = this.findTable(module);
    if (table === null) return true;
    if (this.tables.room[table].dynamicTargets.kind === DynamicStarTargetsKind.Empty) return false;
    return true;
  }

  findStatementAheadOfStars(this: Pinned<ExportTables>, module: FileId, name: SemaAtom): Resolution | null {
    const statements = this.statementsAheadOfStars;
    const keyOf2 = (given: [[FileId, SemaAtom], Resolution]): [FileId, u32] => {
      const file = given[0][0];
      const name = given[0][1];
      return [file, name];
    };
    const at = searchBy(statements.all(), x => {
      const key = keyOf2(x);
      const keyX = key[1];
      return fileIdCmp(key[0], module) || orderOf(keyX, name);
    });
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    return statements.room[result][1];
  }

  findStatementOrResult(this: Pinned<ExportTables>, module: FileId, name: SemaAtom): Resolution | null {
    const statement = this.findStatementAheadOfStars(module, name);
    if (statement !== null) return statement;
    const f = (): Resolution | null => {
      const node = this.index.lookUp([module, name]);
      if (node === undefined) return null;
      return this.results.room[node][1].resolution;
    };
    return f();
  }

  keepNamesThatMocksMaySettle(this: Pinned<ExportTables>, scans: Pinned<Scans>): void {
    if (!this.tables.all().some(x => x.mayBeMocked)) return;
    const statements = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
    const waiting = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
    let waiting2 = waiting;
    for (const file of this.files.all()) {
      const ownCount = this.ownNames(file).length;
      const names = this.names(file);
      for (let position = 0; position < names.length; position++) {
        const [name, resolved] = names[position];
        if (resolved.resolution.kind !== ResolutionKind.Ambiguous) continue;
        if (position >= ownCount) {
          const table = this.findTable({ kind: ModuleRefKind.File, value: file });
          const targets: Lasting<u32[]> = table !== null ? this.starTables.room[table].all() : [];
          const vec: Pinned<Vec<FileId>> = new Vec<u32>();
          for (const target of targets) {
            const fileId = this.files.room[target];
            if (!this.index.has([fileId, name])) {
              continue;
            }
            vec.push(fileId);
          }
          let sources = vec.all();
          const left = sources;
          if (left.length > 0) sources = subarray(left, 1);
          const source = left.length > 0 ? left[0] : null;
          const left2 = sources;
          if (left2.length > 0) sources = subarray(left2, 1);
          if (source !== null && left2.length === 0) {
            waiting2.push([
              [file, name],
              [{ kind: ModuleRefKind.File, value: source }, name],
            ]);
          }
          continue;
        }
        const indirectName = this.findIndirectName(file, position);
        if (indirectName === null) continue;
        const [site, listed] = indirectName;
        const x = scans.of(file).sites.room[site];
        if (x.kind === ScannedSiteKind.Module) {
          const exporter = x.value;
          statements.push([
            [file, name],
            [exporter, listed],
          ]);
        }
      }
    }
    const mayBeMocked = (file: FileId): boolean => {
      const tableOf = this.tableOf(file);
      return tableOf !== null && tableOf.mayBeMocked;
    };
    const isSearchedForInMock = ([, x]: [[FileId, SemaAtom], [ModuleRef, SemaAtom]]): boolean => {
      if (x[0].kind === ModuleRefKind.File) {
        const file = getValueOfModuleRef(x[0]);
        const name = x[1];
        return this.filesSearchedFor(file, name)
          .all()
          .some(x => mayBeMocked(x));
      }
      return false;
    };
    const moduleRefs = statements.all();
    const yes = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
    const no = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
    for (const moduleRef of moduleRefs) {
      if (isSearchedForInMock(moduleRef)) yes.push(moduleRef);
      else no.push(moduleRef);
    }
    let found = yes;
    waiting2.add(no.all());
    while (found.length !== 0) {
      this.namesThatMocksMaySettle.add(found.all());
      found.length = 0;
      sharedSortByKey(
        this.namesThatMocksMaySettle.all(),
        (given: [[FileId, SemaAtom], [ModuleRef, SemaAtom]]): [FileId, u32] => {
          const file = given[0][0];
          const name = given[0][1];
          return [file, name];
        },
        fileIdAndU32CmpOrd2,
      );
      const comesFromNameKept = ([, x]: [[FileId, SemaAtom], [ModuleRef, SemaAtom]]): boolean => {
        if (x[0].kind === ModuleRefKind.File) {
          const file = getValueOfModuleRef(x[0]);
          const name = x[1];
          return this.findNameThatMockMaySettle(file, name) !== null;
        }
        return false;
      };
      const moduleRefs = waiting2.all();
      const yes = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
      const no = pinned(new Vec<[[u32, u32], [ModuleRef, u32]]>());
      for (const moduleRef of moduleRefs) {
        if (comesFromNameKept(moduleRef)) yes.push(moduleRef);
        else no.push(moduleRef);
      }
      found = yes;
      waiting2 = no;
    }
    const kept = this.namesThatMocksMaySettle;
    this.failures.retain(pending => {
      const kind = pending.failure.kind;
      if (kind.kind !== ModuleFailureKindTag.ExportAmbiguous) return true;
      const { exporter, name } = kind;
      const importer = pending.failure.importer;
      return !kept.all().some(item => item[0][0] === importer && equalsModuleRef(item[1][0], exporter) && item[1][1] === name);
    });
  }

  findNameThatMockMaySettle(this: Pinned<ExportTables>, file: FileId, name: SemaAtom): [ModuleRef, SemaAtom] | null {
    const statements = this.namesThatMocksMaySettle;
    const keyOf2 = (given: [[FileId, SemaAtom], [ModuleRef, SemaAtom]]): [FileId, u32] => {
      const file = given[0][0];
      const name = given[0][1];
      return [file, name];
    };
    const at = searchBy(statements.all(), x => {
      const key = keyOf2(x);
      const keyX = key[1];
      return fileIdCmp(key[0], file) || orderOf(keyX, name);
    });
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    return statements.room[result][1];
  }

  findWhereNamesLead(this: Pinned<ExportTables>, module: ModuleRef, name: SemaAtom): [ModuleRef, SemaAtom] {
    const end = this.namesThatMocksMaySettle.length + 1;
    for (let i = 0; i < end; i++) {
      if (module.kind !== ModuleRefKind.File) break;
      const file = module.value;
      const next = this.findNameThatMockMaySettle(file, name);
      if (next === null) break;
      const [lhs, nextLhs] = next;
      module = lhs;
      name = nextLhs;
    }
    return [module, name];
  }

  isBarrelWhereNothingIsMocked(this: Pinned<ExportTables>, exporter: ModuleRef): boolean {
    return !this.someFileMayBeMocked && this.hasDynamicNames(exporter);
  }

  isBarrelWhereAFileMayBeMocked(this: Pinned<ExportTables>, exporter: ModuleRef): boolean {
    const table2 = this.findTable(exporter);
    const table = table2 !== null ? this.tables.room[table2] : null;
    return this.someFileMayBeMocked && table !== null && !table.mayBeMocked && table.dynamicTargets.kind !== DynamicStarTargetsKind.Empty;
  }

  followsEveryStar(this: Pinned<ExportTables>, module: FileId): boolean {
    "use inline";
    const table = this.tableOf(module);
    return table !== null && table.followsEveryStar;
  }

  failuresOf(this: Pinned<ExportTables>, file: FileId): Lasting<Pinned<PendingFailure>[]> {
    const failures = this.failures.all();
    const start = partitionPoint(failures, 0, failures.length, pending => fileIdCmp(pending.failure.importer, file) < 0);
    const end = partitionPoint(failures, 0, failures.length, pending => fileIdCmp(pending.failure.importer, file) <= 0);
    return subarray(failures, start, end);
  }

  tableOf(this: Pinned<ExportTables>, file: FileId): Pinned<FileTable> | null {
    const table = this.findTable({ kind: ModuleRefKind.File, value: file });
    if (table === null) return null;
    return this.tables.room[table];
  }
}

export function findAmbiguousNames(files: Files, tables: Pinned<ExportTables>, file: FileId): Vec<SemaAtom> {
  const all = tables.names(file);
  const ambiguous = pinned(new Vec<u32>());
  for (const item of all) {
    if (!(item[1].resolution.kind === ResolutionKind.Ambiguous && tables.findNameThatMockMaySettle(file, item[0]) === null)) continue;
    ambiguous.push(item[0]);
  }
  const atoms = files.atoms;
  sharedSortUnstableBy<SemaAtom>(ambiguous.all(), (given, given2) => orderUtf16(atoms.bytes(given), atoms.bytes(given2)));
  return ambiguous.moved();
}

export function finishExports(
  files: Files,
  tables: Pinned<ExportTables>,
  scans: Pinned<Scans>,
  synthetic: SyntheticExports,
  file: FileId,
): Vec<Pinned<ModuleExport>> {
  const ownCount = tables.ownNames(file).length;
  const writtenBarrel = (position: usize): [ModuleRef, SemaAtom] | null => {
    const indirectName = tables.findIndirectName(file, position);
    if (indirectName === null) return null;
    const [site, name] = indirectName;
    const x = scans.of(file).sites.room[site];
    if (x.kind === ScannedSiteKind.Module) {
      const exporter = x.value;
      if (tables.isBarrelWhereNothingIsMocked(exporter)) return [exporter, name];
    }
    return null;
  };
  const barrelUnderMocks = (position: usize): [ModuleRef, SemaAtom] | null => {
    if (position >= ownCount) return null;
    const indirectName = tables.findIndirectName(file, position);
    if (indirectName === null) return null;
    const [site, name] = indirectName;
    const x = scans.of(file).sites.room[site];
    if (x.kind === ScannedSiteKind.Module) {
      const exporter = x.value;
      if (tables.isBarrelWhereAFileMayBeMocked(exporter)) return [exporter, name];
    }
    return null;
  };
  const barrelComparedAtRunTime = (position: usize): [ModuleRef, SemaAtom] | null => {
    const indirectName = tables.findIndirectName(file, position);
    if (indirectName === null) return null;
    const [site, name] = indirectName;
    const x = scans.of(file).sites.room[site];
    if (x.kind === ScannedSiteKind.Module && x.value.kind === ModuleRefKind.File) {
      const barrel = x.value.value;
      const exporter = x.value;
      if (tables.followsEveryStar(barrel)) return [exporter, name];
    }
    return null;
  };
  const barrelThatIsSearchedHere = (position: usize): [ModuleRef, SemaAtom] | null => {
    const underMocks = barrelUnderMocks(position);
    if (underMocks === null) return null;
    if (underMocks[0].kind === ModuleRefKind.File) {
      const barrel = getValueOfModuleRef(underMocks[0]);
      const name = underMocks[1];
      if (tables.filesSearchedFor(barrel, name).all().includes(file)) return [{ kind: ModuleRefKind.File, value: barrel }, name];
    }
    return null;
  };
  const finish = (given: [usize, [SemaAtom, Pinned<ResolvedName>]]): Pinned<ModuleExport> | null => {
    const position = given[0];
    const exportedName = given[1][0];
    const resolved = given[1][1];
    const ownStatement = position < ownCount ? tables.findStatementAheadOfStars(file, exportedName) : null;
    const resolution = ownStatement ?? resolved.resolution;
    let binding: ExportBinding;
    switch (resolution.kind) {
      case ResolutionKind.Variable: {
        const symbol = resolution.value;
        const thatIsSearchedHere = barrelThatIsSearchedHere(position);
        if (thatIsSearchedHere !== null) {
          const [module, name] = thatIsSearchedHere;
          binding = { kind: ExportBindingKind.Indirect, module, name };
        } else {
          binding = { kind: ExportBindingKind.Variable, value: symbol };
        }
        break;
      }
      case ResolutionKind.Namespace: {
        const module = resolution.module;
        binding = { kind: ExportBindingKind.Namespace, module, phase: resolution.phase };
        break;
      }
      case ResolutionKind.Synthetic: {
        const module = resolution.module;
        binding = { kind: ExportBindingKind.Synthetic, value: synthetic.idOf(module, resolution.name) };
        break;
      }
      case ResolutionKind.RuntimeMember:
        binding = {
          kind: ExportBindingKind.Synthetic,
          value: synthetic.idOf({ kind: ModuleRefKind.Runtime, value: resolution.module }, resolution.name),
        };
        break;
      case ResolutionKind.LiveName: {
        const module = resolution.module;
        const name = resolution.name;
        const compared = position < ownCount && resolved.canBeAmbiguous() ? barrelComparedAtRunTime(position) : null;
        const [moduleRefModule, moduleRefName] = compared ?? [module, name];
        binding = { kind: ExportBindingKind.Indirect, module: moduleRefModule, name: moduleRefName };
        break;
      }
      case ResolutionKind.DynamicStar: {
        const { module, name } = resolution;
        if (position < ownCount) {
          const representative: ModuleRef = { kind: ModuleRefKind.File, value: module };
          const [module2, name2] = writtenBarrel(position) ?? barrelUnderMocks(position) ?? [representative, name];
          binding = { kind: ExportBindingKind.Indirect, module: module2, name: name2 };
          break;
        }
        return null;
      }
      case ResolutionKind.Ambiguous: {
        const nameThatMockMaySettle = tables.findNameThatMockMaySettle(file, exportedName);
        if (nameThatMockMaySettle === null) return null;
        const [module, name] = nameThatMockMaySettle;
        binding = { kind: ExportBindingKind.Indirect, module, name };
        break;
      }
      default:
        return null;
    }
    const isFromStarExport = position >= ownCount;
    return new ModuleExport(exportedName, binding, isFromStarExport, isFromStarExport && resolved.canBeAmbiguous());
  };
  const all = tables.names(file);
  const exports = pinned(new Vec<Pinned<ModuleExport>>());
  for (let item = 0; item < all.length; item++) {
    const moduleExport = finish([item, all[item]]);
    if (moduleExport === null) continue;
    exports.push(moduleExport);
  }
  const atoms = files.atoms;
  sharedSortUnstableBy(exports.all(), (a, b) => orderUtf16(atoms.bytes(a.name), atoms.bytes(b.name)));
  return exports.moved();
}
