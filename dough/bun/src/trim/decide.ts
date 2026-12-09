"use on demand";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, pinned, searchBy, sortPart } from "../../rust/vec.ts";
import { u64 } from "dough";
import { featureCmp } from "../ahead.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import type { FeatureEdges } from "./edges.ts";
import { copied8U64 } from "./members.ts";
import {
  Decision,
  type OptionRequirement,
  type RetainReason,
  RetainReasonKind,
  Retained,
  type TrimInput,
  UnseenCodeCause,
  type UsedFeatures,
} from "./model.ts";
import {
  FEATURE_SET_EMPTY,
  featureSetAll,
  featureSetContains,
  featureSetFromFeatures,
  featureSetInsert,
  featureSetSubtract,
  featureSetUnionWith,
} from "./removable-features/feature-set.ts";
import {
  EnteredFrom,
  Feature,
  TrimFeature,
  featureAllEnteredFrom,
  featureAllOutsideCompiledPrograms,
  featureIsEngine,
  trimFeatureFeatures,
} from "./removable-features/index.ts";
import { FEATURE_ALL } from "./removable-features/index-tables.ts";
import { runtimeRequirementRequiredFeatures } from "./removable-features/requirement.ts";
import { collectRequirements } from "./settings.ts";

const ENTERED_BY_EACH_WORKER: [Feature, Feature, Feature] = [Feature.PostMessage, Feature.MessageChannel, Feature.StructuredClone];
const COMPUTE_SEED_TABLE: Lasting<Feature[]> = [ENTERED_BY_EACH_WORKER[0], ENTERED_BY_EACH_WORKER[1], ENTERED_BY_EACH_WORKER[2]];
const LOADS_FILES_FROM_DISK: Feature = Feature.DataFileLoaders;

const RUNS_FILES_FROM_DISK: [Feature, Feature, Feature, Feature] = [
  LOADS_FILES_FROM_DISK,
  Feature.RuntimeTranspiler,
  Feature.Interpreter,
  Feature.BuiltinSourceText,
];

const FEATURES_REACHABLE_BY_TABLE: Lasting<Feature[]> = [
  RUNS_FILES_FROM_DISK[0],
  RUNS_FILES_FROM_DISK[1],
  RUNS_FILES_FROM_DISK[2],
  RUNS_FILES_FROM_DISK[3],
];

const ENGINE_FEATURES_OUTSIDE_LANGUAGE: [Feature, Feature, Feature] = [Feature.WebAssembly, Feature.Inspector, Feature.Profilers];

const LANGUAGE_FEATURES_TABLE: Lasting<Feature[]> = [
  ENGINE_FEATURES_OUTSIDE_LANGUAGE[0],
  ENGINE_FEATURES_OUTSIDE_LANGUAGE[1],
  ENGINE_FEATURES_OUTSIDE_LANGUAGE[2],
];

const ALWAYS_ENTERED: [Feature, Feature, Feature, Feature] = [Feature.Bunfig, Feature.CliOptions, Feature.CrashReport, Feature.Profilers];
const RETAINED_BY_NAME: [TrimFeature, TrimFeature, TrimFeature] = [TrimFeature.Intl, TrimFeature.Temporal, TrimFeature.Webassembly];
const TEST_RUNNER_RETAINED_BY_NAME: Feature = Feature.Test;
export const STARTS_WORKERS: Feature = Feature.WorkerConstructor;
export const CREATES_REALMS: Feature = Feature.ShadowRealm;
const RUNS_BUILTIN_MODULES_FROM_TEXT: Feature = Feature.RuntimeTranspiler;
const ENTERED_BY_BUNDLER: [Feature, Feature, Feature, Feature] = [Feature.Check, Feature.AotCompiler, Feature.ImageCompiler, Feature.Jit];

class RetainedFeatures implements Value {
  constructor(
    readonly set: Inline<Lasting<u64[]>, 8>,
    readonly reasons: Inline<Pinned<Vec<Retained>>>,
  ) {}

  insert(this: Pinned<RetainedFeatures>, feature: Feature, reason: RetainReason): boolean {
    if (featureSetContains(this.set, feature)) return false;
    featureSetInsert(this.set, feature);
    this.reasons.push(new Retained(feature, reason));
    return true;
  }

  insertSet(this: Pinned<RetainedFeatures>, features: Lasting<u64[]>, reason: RetainReason): void {
    "use inline";
    for (const feature of FEATURE_ALL) {
      if (!featureSetContains(features, feature)) continue;
      this.insert(feature, reason);
    }
  }
}

export function decide(input: TrimInput, edges: FeatureEdges): Pinned<Decision> {
  const request = input.request;
  const requirements = pinned(collectRequirements(input.settings));
  const retained = computeSeed(input, requirements.all());
  retainWhatAllowedBuiltinsNeed(retained, edges);
  if (!request.removesUnused) retainAllAProgramCanEnter(retained, input);
  close(retained, edges);
  retainWhatItsExecutablesEnter(retained);
  close(retained, edges);
  let unretained = copied8U64(FEATURE_SET_EMPTY);
  if (request.removesUnused || input.isProgramCompiled()) {
    unretained = featureSetAll();
    featureSetSubtract(unretained, retained.set);
  }
  const unused = copied8U64(unretained);
  for (const feature of request.removeInternal.all()) featureSetInsert(unused, feature);
  // What the request names goes, whoever uses it and whatever needs it.
  const requested = copied8U64(FEATURE_SET_EMPTY);
  for (const name of request.remove.all()) {
    const self = trimFeatureFeatures(name);
    for (const feature of FEATURE_ALL) {
      if (!featureSetContains(self, feature)) continue;
      featureSetInsert(requested, feature);
      featureSetInsert(unused, feature);
    }
  }
  const present = featureSetAll();
  featureSetSubtract(present, unused);
  return new Decision(
    unused.slice(),
    requested.slice(),
    unretained.slice(),
    collectRetained(present, retained.reasons),
    requirements.moved(),
  );
}

function computeSeed(input: TrimInput, requirements: Lasting<OptionRequirement[]>): Pinned<RetainedFeatures> {
  const seed = pinned(new RetainedFeatures(FEATURE_SET_EMPTY.slice(), new Vec<Retained>()));
  // The first reason a feature gets stays, so this order is the priority of reasons.
  for (const name of input.request.allow.all()) seed.insertSet(trimFeatureFeatures(name), { kind: RetainReasonKind.Allowed, value: name });
  for (const used of input.used.features.all()) seed.insert(used.feature, { kind: RetainReasonKind.Used });
  if (input.used.names(CREATES_REALMS)) {
    const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
    seed.insert(RUNS_BUILTIN_MODULES_FROM_TEXT, reason);
  }
  // Such a Worker runs its code like a file that is loaded by a computed path.
  if (input.used.canStartWorkerFromUnseenCode()) {
    const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
    const features = featuresReachableBy(UnseenCodeCause.LoadsCodeByName);
    seed.insertSet(features, reason);
    seed.insertSet(featureSetFromFeatures(COMPUTE_SEED_TABLE), reason);
  }
  for (let index = 0; index < requirements.length; index++) {
    const option = requirements[index];
    const features = runtimeRequirementRequiredFeatures(option.requirement);
    seed.insertSet(features, { kind: RetainReasonKind.RequiredByOption });
  }
  for (const feature of [ALWAYS_ENTERED[0], ALWAYS_ENTERED[1], ALWAYS_ENTERED[2], ALWAYS_ENTERED[3]] as const) {
    seed.insert(feature, { kind: RetainReasonKind.AlwaysEntered });
  }
  const unseenCodes = input.used.causes.all();
  for (let index = 0; index < unseenCodes.length; index++) {
    const unseen = unseenCodes[index];
    const features = featuresReachableBy(unseen.cause);
    seed.insertSet(features, { kind: RetainReasonKind.ReachableByUnseenCode });
  }
  return seed;
}

function retainWhatAllowedBuiltinsNeed(retained: Pinned<RetainedFeatures>, edges: FeatureEdges): void {
  const all = edges.needsOfBuiltins.all();
  for (const [feature, needed] of all) {
    if (retained.reasons.all().some(item => item.feature === feature && item.reason.kind === RetainReasonKind.Allowed)) {
      const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
      retained.insert(needed, reason);
    }
  }
}

function mayEnterAllOfBundler(input: TrimInput): boolean {
  const allowsBundler = (name: TrimFeature): boolean => featureSetContains(trimFeatureFeatures(name), Feature.Bundler);
  const holds =
    input.used.namesBunBuild ||
    input.used.hasCause(UnseenCodeCause.ReportMissing) ||
    input.used.hasCause(UnseenCodeCause.FlowResultDisabled) ||
    input.request.allow.all().some(x => allowsBundler(x));
  return holds;
}

function canEnterTestRunner(used: Pinned<UsedFeatures>): boolean {
  return used.canReachTestRunner || used.uses(CREATES_REALMS) || used.canStartWorkerFromUnseenCode();
}

function retainWhatItsExecutablesEnter(retained: Pinned<RetainedFeatures>): void {
  if (featureSetContains(retained.set, Feature.AotCompiler)) {
    const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
    retained.insertSet(featureAllEnteredFrom(EnteredFrom.CompiledCode), reason);
  }
}

function retainAllAProgramCanEnter(retained: Pinned<RetainedFeatures>, input: TrimInput): void {
  const buildsExecutables = featureSetContains(retained.set, Feature.Bundler) && mayEnterAllOfBundler(input);
  if (buildsExecutables) {
    const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
    for (const feature of [ENTERED_BY_BUNDLER[0], ENTERED_BY_BUNDLER[1], ENTERED_BY_BUNDLER[2], ENTERED_BY_BUNDLER[3]] as const) {
      retained.insert(feature, reason);
    }
  }
  const features = featureSetAll();
  featureSetSubtract(features, featureAllOutsideCompiledPrograms());
  // The image lists all of it that the program can enter, and those uses are kept already. A template gets its program later.
  if (!input.request.isTemplate) {
    featureSetSubtract(features, featureAllEnteredFrom(EnteredFrom.CompiledCode));
    if (!buildsExecutables && !canEnterTestRunner(input.used)) featureSetSubtract(features, featureSetFromFeatures([Feature.Test]));
  }
  retained.insertSet(features, { kind: RetainReasonKind.NotRequested });
}

function featuresRetainedByName(): Lasting<u64[]> {
  const features = copied8U64(FEATURE_SET_EMPTY);
  for (const name of [RETAINED_BY_NAME[0], RETAINED_BY_NAME[1], RETAINED_BY_NAME[2]] as const) {
    featureSetUnionWith(features, trimFeatureFeatures(name));
  }
  featureSetInsert(features, TEST_RUNNER_RETAINED_BY_NAME);
  return copied8U64(features);
}

function featuresReachableBy(cause: UnseenCodeCause): Lasting<u64[]> {
  const programFeatures = featureAllEnteredFrom(EnteredFrom.Program);
  switch (cause) {
    case UnseenCodeCause.ProgramNotCompiled: {
      const features = copied8U64(programFeatures);
      featureSetInsert(features, Feature.Jit);
      return copied8U64(features);
    }
    case UnseenCodeCause.ReportMissing: {
      // Nothing says what the image lists either.
      const features = copied8U64(programFeatures);
      featureSetUnionWith(features, featureAllEnteredFrom(EnteredFrom.CompiledCode));
      return copied8U64(features);
    }
    case UnseenCodeCause.FlowResultDisabled:
      return copied8U64(programFeatures);
    case UnseenCodeCause.EvaluatesText:
      return featuresReachableByText();
    case UnseenCodeCause.ImportsUncompiledCode:
      return copied8U64(programFeatures);
    case UnseenCodeCause.LoadsModuleByName:
      return featureSetFromFeatures([LOADS_FILES_FROM_DISK]);
    case UnseenCodeCause.LoadsCodeByName: {
      const features = featuresReachableByText();
      featureSetUnionWith(features, featureSetFromFeatures(FEATURES_REACHABLE_BY_TABLE));
      return copied8U64(features);
    }
    case UnseenCodeCause.RunsUnseenCode:
    case UnseenCodeCause.RunsMachineCode: {
      const features = featuresReachableByText();
      featureSetInsert(features, Feature.NativeAddons);
      return copied8U64(features);
    }
    default:
      return copied8U64(programFeatures);
  }
}

function featuresReachableByText(): Lasting<u64[]> {
  const features = languageFeatures();
  featureSetSubtract(features, featuresRetainedByName());
  return copied8U64(features);
}

function languageFeatures(): Lasting<u64[]> {
  const self = featureAllEnteredFrom(EnteredFrom.Program);
  const set = copied8U64(FEATURE_SET_EMPTY);
  for (const feature of FEATURE_ALL) {
    if (!featureSetContains(self, feature)) continue;
    if (!featureIsEngine(feature)) continue;
    featureSetInsert(set, feature);
  }
  const features = copied8U64(set);
  featureSetSubtract(features, featureSetFromFeatures(LANGUAGE_FEATURES_TABLE));
  return copied8U64(features);
}

function close(retained: Pinned<RetainedFeatures>, edges: FeatureEdges): void {
  const all = pinned(new Vec<Feature>());
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(retained.set, item)) continue;
    all.push(item);
  }
  const worklist = pinned(new VecDeque<Feature>(all.moved(), 0));
  for (let feature = worklist.popFront(); feature !== null; feature = worklist.popFront()) {
    for (const edge of edges.leaving(feature)) {
      if (!edge.isFollowed) continue;
      const reason: RetainReason = { kind: RetainReasonKind.NeededBy };
      if (retained.insert(edge.to, reason)) worklist.all.push(edge.to);
    }
  }
}

function collectRetained(present: Lasting<u64[]>, reasons: Pinned<Vec<Retained>>): Vec<Retained> {
  sortPart(reasons.room, 0, reasons.length, (x, y) => featureCmp(x.feature, y.feature));
  const reasonOf = (feature: Feature): RetainReason => {
    const position = searchBy(reasons.all(), x => featureCmp(x.feature, feature));
    if (!(position instanceof ThrownUsize)) return reasons.room[position].reason;
    return { kind: RetainReasonKind.NotRequested };
  };
  const all = pinned(new Vec<Retained>());
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(present, item)) continue;
    all.push(new Retained(item, reasonOf(item)));
  }
  return all.moved();
}
