"use on demand";
import { zeros } from "../../rust/buf.ts";
import { caught } from "../../rust/core.ts";
import { saturatingAddU32, usizeOf } from "../../rust/integers.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../rust/vec.ts";
import { u64 } from "dough";
import { featureCmp } from "../ahead.ts";
import type { Image } from "../exe-format/builtins.ts";
import { KnownSection } from "../exe-format/image.ts";
import { ThrownSectionError, findKnownSection } from "../exe-format/section.ts";
import { CREATES_REALMS, STARTS_WORKERS, decide } from "./decide.ts";
import type { FeatureEdges } from "./edges.ts";
import {
  ThrownTrimError,
  ThrownTrimRequestError,
  TrimInternalErrorKind,
  TrimRequestErrorKind,
  trimErrorFromTrimInternalError,
  trimErrorFromTrimRequestError,
} from "./error.ts";
import { type WantedLocaleGroups, resolveWantedGroups, wantedLocaleGroupsContains } from "./locales.ts";
import { copied8U64 } from "./members.ts";
import {
  type Decision,
  type IcuPackage,
  type OptionRequirement,
  PlannedIcuPackage,
  PlannedRange,
  RefusedEntryPoint,
  type RemovableRange,
  RetainReasonKind,
  type SetIndex,
  type TrimInput,
  TrimPlan,
  type TrimTable,
  UnrequestedCutKind,
  type UsedFeatures,
  type UsedLocales,
  UsedLocalesKind,
  unseenCodeCauseAdmitsLibraryText,
  unseenCodeCauseLetsUnseenCodeRun,
} from "./model.ts";
import { FEATURE_SET_EMPTY, featureSetContains, featureSetInsert, featureSetIsSubsetOf } from "./removable-features/feature-set.ts";
import { type Feature, featureAllOutsideCompiledPrograms } from "./removable-features/index.ts";
import { FEATURE_ALL } from "./removable-features/index-tables.ts";
import { RuntimeRequirementKind, featuresRunningUncompiledCode } from "./removable-features/requirement.ts";
import { type EntryPointNeeds, type ModuleText, readTrimTable } from "./table.ts";

export function planPlan(input: TrimInput, executable: Pinned<Image>): Pinned<TrimPlan> {
  if (!input.removesAnything()) return TrimPlan.empty();
  const table = readTrimTable(executable);
  const decision = decide(input, edgesAndNeedsOfBuiltins(table));
  const isKept = (feature: Feature): boolean => !featureSetContains(decision.unused, feature);
  const self = readRemovedFeatures(executable);
  let missing: Feature | null = null;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(self, item)) continue;
    if (isKept(item)) {
      missing = item;
      break;
    }
  }
  if (missing !== null) {
    throw new ThrownTrimError(trimErrorFromTrimRequestError({ kind: TrimRequestErrorKind.MissingFromTemplate, value: missing }));
  }
  const isTemplate = input.request.isTemplate;
  const outsidePrograms = featureAllOutsideCompiledPrograms();
  const isOfPrograms = (feature: Feature): boolean => !featureSetContains(outsidePrograms, feature);
  let feature: Feature | null = null;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(decision.unused, item)) continue;
    if (isOfPrograms(item)) {
      feature = item;
      break;
    }
  }
  if (feature !== null && isTemplate) {
    throw new ThrownTrimError(trimErrorFromTrimRequestError({ kind: TrimRequestErrorKind.TemplateWithoutProgramFeature, value: feature }));
  }
  // Unseen code can ask for any locale, and `--trim-without` alone does not look at the program.
  const followsUsedLocales = input.request.removesUnused && !canRunUnseenCode(input.used, decision.requirements.all());
  const unknownLocales: UsedLocales = { kind: UsedLocalesKind.Unknown, value: null };
  const usedLocales = followsUsedLocales ? input.used.locales : unknownLocales;
  let wanted: WantedLocaleGroups;
  try {
    const locales = input.request.locales;
    wanted = resolveWantedGroups(usedLocales, locales !== null ? locales.all() : null, table.icuLanguages.all());
  } catch (e) {
    if (!(e instanceof ThrownTrimRequestError)) throw e;
    throw new ThrownTrimError(trimErrorFromTrimRequestError(e.error));
  }
  const runsLibraryText =
    isTemplate || canRunLibraryText(input.used, decision.requirements.all()) || canStartWorkerWithoutImage(input.used, decision);
  const plan = planTable(table, decision, wanted, runsLibraryText);
  plan.refusedEntryPoints.become(findRefusedEntryPoints(table, plan.decision));
  if (!isTemplate) return plan;
  // The cut that follows edits each ICU package as a whole.
  return new TrimPlan(
    plan.decision.moved(),
    plan.ranges.moved(),
    plan.refusedEntryPoints.moved(),
    /* icuPackages */ new Vec<PlannedIcuPackage>(),
    /* keepsTable */ true,
    plan.unrequested,
  );
}

/** What the cut that made a template took out of it. */
function readRemovedFeatures(executable: Pinned<Image>): Lasting<u64[]> {
  const location = caught(() => findKnownSection(executable, KnownSection.RemovableFeatureState), ThrownSectionError);
  if (!!(location instanceof ThrownSectionError)) return copied8U64(FEATURE_SET_EMPTY);
  const state = zeros(536);
  if (location.size < 536n || !executable.read(usizeOf(location.fileOffset), state)) {
    throw new ThrownTrimError(trimErrorFromTrimInternalError({ kind: TrimInternalErrorKind.MalformedTable }));
  }
  const removal = state.subarray(0, 536);
  const isRemoved = (feature: Feature): boolean => removal[feature] !== 0 + 0;
  const set = copied8U64(FEATURE_SET_EMPTY);
  for (const feature of FEATURE_ALL) {
    if (!isRemoved(feature)) continue;
    featureSetInsert(set, feature);
  }
  return copied8U64(set);
}

function runsUnseenCode(option: OptionRequirement): boolean {
  "use inline";
  const requirement = option.requirement;
  if (requirement.kind === RuntimeRequirementKind.WholeRuntime || requirement.kind === RuntimeRequirementKind.RuntimeCode) return true;
  return false;
}

function canRunUnseenCode(used: Pinned<UsedFeatures>, requirements: Lasting<OptionRequirement[]>): boolean {
  return (
    used.causes.all().some(x => unseenCodeCauseLetsUnseenCodeRun(x.cause)) ||
    used.canStartWorkerFromUnseenCode() ||
    requirements.some(x => runsUnseenCode(x))
  );
}

function canRunLibraryText(used: Pinned<UsedFeatures>, requirements: Lasting<OptionRequirement[]>): boolean {
  return (
    used.names(CREATES_REALMS) ||
    used.causes.all().some(x => unseenCodeCauseAdmitsLibraryText(x.cause)) ||
    requirements.some(x => runsUnseenCode(x))
  );
}

function canStartWorkerWithoutImage(used: Pinned<UsedFeatures>, decision: Pinned<Decision>): boolean {
  const hasCompiledCodeOfEach = !used.startsWorkersFromUnseenCode && used.causes.length === 0;
  const removed = copied8U64(decision.unused);
  if (!(used.uses(STARTS_WORKERS) && !hasCompiledCodeOfEach)) return false;
  const self = featuresRunningUncompiledCode();
  let found: boolean = false;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(self, item)) continue;
    if (featureSetContains(removed, item)) {
      found = true;
      break;
    }
  }
  return !found;
}

export function readFeatureEdges(executable: Pinned<Image>): FeatureEdges {
  return edgesAndNeedsOfBuiltins(readTrimTable(executable));
}

function edgesAndNeedsOfBuiltins(table: Pinned<TrimTable>): FeatureEdges {
  const needs = pinned(new Vec<[Feature, Feature]>());
  for (const entry of table.entryPointNeeds.all()) {
    const always = entry.always;
    if (always === null) continue;
    for (const own of FEATURE_ALL) {
      if (!featureSetContains(table.sets.room[entry.own], own)) continue;
      for (const needed of FEATURE_ALL) {
        if (!featureSetContains(table.sets.room[always], needed)) continue;
        needs.push([own, needed]);
      }
    }
  }
  sortPart(needs.room, 0, needs.length, (x, y) => featureCmp(x[0], y[0]) || featureCmp(x[1], y[1]));
  needs.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return table.edges.clone().withNeedsOfBuiltins(needs);
}

function planTable(
  table: Pinned<TrimTable>,
  decision: Pinned<Decision>,
  wanted: WantedLocaleGroups,
  runsLibraryText: boolean,
): Pinned<TrimPlan> {
  const removed = copied8U64(decision.unused);
  const all = table.sets.all();
  const removedSets = pinned(new Vec<boolean>());
  removedSets.reserve(all.length);
  for (const item of all) removedSets.push(featureSetIsSubsetOf(item, removed));
  const moduleTexts = table.moduleTexts.all();
  const removableRanges = table.ranges.all();
  const ranges = pinned(new Vec<PlannedRange>());
  for (const removableRange of removableRanges) {
    if (!isSetRemoved(removedSets.all(), removableRange.set)) continue;
    const f = (range: RemovableRange): PlannedRange | null => {
      const { range: x, isCode: x2, canBeCut: x3, canBeFilled: x4 } = range;
      const namedFeature = findNamedFeature(table.sets.room[range.set]);
      if (namedFeature === null) return null;
      return new PlannedRange(/* range */ x, /* isCode */ x2, /* canBeCut */ x3, /* canBeFilled */ x4, namedFeature);
    };
    const plannedRange = f(removableRange);
    if (plannedRange === null) continue;
    ranges.push(plannedRange);
  }
  for (const moduleText of moduleTexts) {
    if (!isModuleTextRemoved(moduleText, removedSets.all(), runsLibraryText)) continue;
    const f = (text: ModuleText): PlannedRange | null => {
      const { range: x, canBeCut: x2, canBeFilled: x3 } = text;
      const namedFeature = findNamedFeature(table.sets.room[text.set]);
      if (namedFeature === null) return null;
      return new PlannedRange(/* range */ x, /* isCode */ false, /* canBeCut */ x2, /* canBeFilled */ x3, namedFeature);
    };
    const plannedRange = f(moduleText);
    if (plannedRange === null) continue;
    ranges.push(plannedRange);
  }
  const icuPackages = table.icuPackages.all();
  const icuPackages2 = pinned(new Vec<PlannedIcuPackage>());
  for (const icuPackage of icuPackages) {
    const plannedIcuPackage = planIcuPackage(icuPackage, removedSets.all(), wanted);
    if (plannedIcuPackage === null) continue;
    icuPackages2.push(plannedIcuPackage);
  }
  return new TrimPlan(decision.moved(), ranges.moved(), new Vec<RefusedEntryPoint>(), icuPackages2.moved(), /* keepsTable */ false, {
    kind: UnrequestedCutKind.Nothing,
  });
}

function findRefusedEntryPoints(table: Pinned<TrimTable>, decision: Pinned<Decision>): Vec<RefusedEntryPoint> {
  const removed = copied8U64(decision.unused);
  const isRemoved = (set: SetIndex): boolean => featureSetIsSubsetOf(table.sets.room[set], removed);
  const all = table.entryPointNeeds.all();
  const vec = pinned(new Vec<RefusedEntryPoint>());
  for (const item of all) {
    const first = partitionPoint(table.ranges.room, 0, table.ranges.length, range => range.range.end <= item.range.start);
    let found: boolean = false;
    for (let i = first; i < table.ranges.length; i++) {
      const range = table.ranges.room[i];
      if (!(range.range.start < item.range.end)) break;
      if (isRemoved(range.set)) {
        found = true;
        break;
      }
    }
    if (found) continue;
    const f = (entry: EntryPointNeeds): RefusedEntryPoint | null => {
      const range = entry.range;
      const namedFeature = findFeatureThatRefuses(entry, table.sets.all(), decision);
      if (namedFeature === null) return null;
      return new RefusedEntryPoint(range, namedFeature);
    };
    const refusedEntryPoint = f(item);
    if (refusedEntryPoint === null) continue;
    vec.push(refusedEntryPoint);
  }
  return vec.moved();
}

/**
 * A program that names the built-in keeps what the built-in always needs, and what it needs with the arguments of the program.
 * So nothing names the built-in where nothing uses a feature that it always needs, or where its own features stay only for other
 * features. The error names the feature that has to be allowed next: the built-in's own, then what that needs.
 */
function findFeatureThatRefuses(entry: EntryPointNeeds, sets: Lasting<Lasting<u64[]>[]>, decision: Pinned<Decision>): Feature | null {
  // The request takes a feature whoever uses it, so that it is gone says nothing about who names what.
  const isUnused = (feature: Feature): boolean => featureSetContains(decision.unretained, feature);
  const findUnused = (set: SetIndex | null): Feature | null => {
    if (set === null) return null;
    let found: Feature | null = null;
    for (const item of FEATURE_ALL) {
      if (!featureSetContains(sets[set], item)) continue;
      if (isUnused(item)) {
        found = item;
        break;
      }
    }
    return found;
  };
  const staysForOthers = (feature: Feature): boolean => {
    const reasonOf = decision.reasonOf(feature);
    if (reasonOf === null || (reasonOf !== null && reasonOf.kind === RetainReasonKind.NeededBy)) return true;
    return false;
  };
  const own = sets[entry.own];
  let found: boolean = true;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(own, item)) continue;
    if (!staysForOthers(item)) {
      found = false;
      break;
    }
  }
  if (!found) return findUnused(entry.always);
  if ((findUnused(entry.always) ?? findUnused(entry.sometimes)) === null) return null;
  let feature: Feature | null = null;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(own, item)) continue;
    feature = item;
    break;
  }
  return feature;
}

function isSetRemoved(removedSets: Lasting<boolean[]>, set: SetIndex): boolean {
  return removedSets[set];
}

function isModuleTextRemoved(text: ModuleText, removedSets: Lasting<boolean[]>, runsLibraryText: boolean): boolean {
  const hasReader = runsLibraryText || (text.readers !== null && !isSetRemoved(removedSets, text.readers));
  return !hasReader || isSetRemoved(removedSets, text.set);
}

function findNamedFeature(set: Lasting<u64[]>): Feature | null {
  let found: Feature | null = null;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(set, item)) continue;
    found = item;
    break;
  }
  return found;
}

function planIcuPackage(package_: IcuPackage, removedSets: Lasting<boolean[]>, wanted: WantedLocaleGroups): PlannedIcuPackage | null {
  const removedItems = pinned(new Vec<[u32, u32]>());
  const tombstonedItems = pinned(new Vec<[u32, u32]>());
  for (const run of package_.runs.all()) {
    let items: Pinned<Vec<[u32, u32]>>;
    if (isSetRemoved(removedSets, run.set)) {
      items = removedItems;
    } else {
      const group = run.localeGroup;
      if (group !== null && !wantedLocaleGroupsContains(wanted, group)) items = tombstonedItems;
      else continue;
    }
    const end = saturatingAddU32(run.firstItem, run.itemCount);
    const last = items.length - 1;
    if (items.length > 0 && items.room[last][1] === run.firstItem) items.room[last] = [items.room[last][0], end];
    else items.push([run.firstItem, end]);
  }
  if (removedItems.length === 0 && tombstonedItems.length === 0) return null;
  return new PlannedIcuPackage(package_.range, removedItems, tombstonedItems);
}
