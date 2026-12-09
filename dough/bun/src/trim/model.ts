"use on demand";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, searchBy, vecOf } from "../../rust/vec.ts";
import { int, u64, wrapU64 } from "dough";
import { featureCmp } from "../ahead.ts";
import type { Uncut } from "../exe-format/cut-model.ts";
import type { AddressRange, ExecutableFormat } from "../exe-format/image.ts";
import type { TrimRequest } from "../options-types/trim.ts";
import type { FeatureEdges } from "./edges.ts";
import { copied8U64 } from "./members.ts";
import { FEATURE_SET_EMPTY, featureSetContains, featureSetIsEmpty } from "./removable-features/feature-set.ts";
import { Feature, Removal, type TrimFeature } from "./removable-features/index.ts";
import { type RuntimeRequirement, equalsRuntimeRequirement } from "./removable-features/requirement.ts";
import type { EntryPointNeeds, IcuItemRun, IcuLanguage, ModuleText } from "./table.ts";

type WitnessIndex = u32;

export class UsedFeature implements Value {
  constructor(
    readonly feature: Feature,
    /** Evaluated text and computed keys reach a feature without naming it. */
    readonly isNamed: boolean,
  ) {}
}

export const enum UnseenCodeCause {
  ProgramNotCompiled,
  ReportMissing,
  FlowResultDisabled,
  EvaluatesText,
  ImportsUncompiledCode,
  LoadsModuleByName,
  LoadsCodeByName,
  RunsUnseenCode,
  RunsMachineCode,
  OptionAdmitsCode,
}

export function unseenCodeCauseLetsUnseenCodeRun(self: UnseenCodeCause): boolean {
  return self !== UnseenCodeCause.LoadsModuleByName;
}

export function unseenCodeCauseAdmitsLibraryText(self: UnseenCodeCause): boolean {
  "use inline";
  return !(
    self === UnseenCodeCause.EvaluatesText ||
    self === UnseenCodeCause.LoadsModuleByName ||
    self === UnseenCodeCause.RunsUnseenCode ||
    self === UnseenCodeCause.RunsMachineCode
  );
}

export class UnseenCode implements Value {
  constructor(readonly cause: UnseenCodeCause) {}
}

export const enum UsedLocalesKind {
  Unknown,
  Listed,
}
export type UsedLocales =
  | { readonly kind: UsedLocalesKind.Unknown; readonly value: WitnessIndex | null }
  | { readonly kind: UsedLocalesKind.Listed; readonly value: Pinned<Vec<Bytes>> };

export class UsedFeatures implements Value {
  constructor(
    readonly features: Inline<Pinned<Vec<UsedFeature>>>,
    readonly causes: Inline<Pinned<Vec<UnseenCode>>>,
    readonly locales: UsedLocales,
    /** False: the build has compiled the code that every Worker of the program starts from, or the program starts none. */
    public startsWorkersFromUnseenCode: boolean,
    /** The program's code names `Bun.build` and may ask it for more than a bundle: by `check`, `dts`, `compile`, `plugins` or a `target` that starts with "bun-". `Bun.serve` brings the bundler too, for its `app`, and only bundles with it. */
    readonly namesBunBuild: boolean,
    public canReachTestRunner: boolean,
  ) {}

  moved(): UsedFeatures {
    return new UsedFeatures(
      this.features.moved(),
      this.causes.moved(),
      this.locales,
      this.startsWorkersFromUnseenCode,
      this.namesBunBuild,
      this.canReachTestRunner,
    );
  }

  static withCause(cause: UnseenCodeCause): Pinned<UsedFeatures> {
    "use inline";
    return new UsedFeatures(
      /* features */ new Vec<UsedFeature>(),
      vecOf([new UnseenCode(cause)]),
      { kind: UsedLocalesKind.Unknown, value: null },
      /* startsWorkersFromUnseenCode */ true,
      /* namesBunBuild */ false,
      /* canReachTestRunner */ true,
    );
  }

  hasCause(this: Pinned<UsedFeatures>, cause: UnseenCodeCause): boolean {
    "use inline";
    return this.causes.all().some(x => x.cause === cause);
  }

  uses(this: Pinned<UsedFeatures>, feature: Feature): boolean {
    "use inline";
    return this.features.all().some(x => x.feature === feature);
  }

  /** Code that the build has not compiled: text made at run time, or a file on disk. */
  canStartWorkerFromUnseenCode(this: Pinned<UsedFeatures>): boolean {
    return this.startsWorkersFromUnseenCode && this.uses(Feature.WorkerConstructor);
  }

  names(this: Pinned<UsedFeatures>, feature: Feature): boolean {
    "use inline";
    return this.features.all().some(x => x.feature === feature && x.isNamed);
  }

  static default(): Pinned<UsedFeatures> {
    return UsedFeatures.withCause(UnseenCodeCause.ReportMissing);
  }
}

export class OptionRequirement implements Value {
  constructor(
    readonly requirement: RuntimeRequirement,
    readonly label: Bytes,
  ) {}

  clone(): OptionRequirement {
    return new OptionRequirement(this.requirement, kept(this.label));
  }

  equals(optionRequirement: OptionRequirement): boolean {
    return equalsRuntimeRequirement(this.requirement, optionRequirement.requirement) && isSame(this.label, optionRequirement.label);
  }
}

export class ExecutableSettings implements Value {
  constructor(
    readonly autoloadsBunfig: boolean,
    readonly autoloadsPackageJson: boolean,
    readonly autoloadsTsconfig: boolean,
    readonly embedsSourceMaps: boolean,
    readonly execArgv: Pinned<Vec<OptionRequirement>>,
  ) {}

  static default(): ExecutableSettings {
    "use inline";
    return new ExecutableSettings(
      /* autoloadsBunfig */ false,
      /* autoloadsPackageJson */ false,
      /* autoloadsTsconfig */ false,
      /* embedsSourceMaps */ false,
      /* execArgv */ new Vec<OptionRequirement>(),
    );
  }
}

export class TrimInput implements Value {
  constructor(
    readonly used: Pinned<UsedFeatures>,
    readonly settings: ExecutableSettings,
    readonly request: Pinned<TrimRequest>,
  ) {}

  isProgramCompiled(): boolean {
    return !this.used.hasCause(UnseenCodeCause.ProgramNotCompiled);
  }

  removesAnything(): boolean {
    return this.request.isEnabled() || this.isProgramCompiled();
  }
}

export const enum RetainReasonKind {
  Allowed,
  Used,
  RequiredByOption,
  AlwaysEntered,
  ReachableByUnseenCode,
  NeededBy,
  NotRequested,
}
export type RetainReason =
  | { readonly kind: RetainReasonKind.Allowed; readonly value: TrimFeature }
  | { readonly kind: RetainReasonKind.Used }
  | { readonly kind: RetainReasonKind.RequiredByOption }
  | { readonly kind: RetainReasonKind.AlwaysEntered }
  | { readonly kind: RetainReasonKind.ReachableByUnseenCode }
  | { readonly kind: RetainReasonKind.NeededBy }
  | { readonly kind: RetainReasonKind.NotRequested };

export class Retained implements Value {
  constructor(
    readonly feature: Feature,
    readonly reason: RetainReason,
  ) {}
}

export class Decision implements Value {
  constructor(
    readonly unused: Inline<Lasting<u64[]>, 8>,
    /** Those of `unused` that `compile.trim.remove` names. */
    readonly requested: Inline<Lasting<u64[]>, 8>,
    /** Those of `unused` that nothing retains. The rest goes only because the request names it. */
    readonly unretained: Inline<Lasting<u64[]>, 8>,
    readonly retained: Inline<Pinned<Vec<Retained>>>,
    readonly requirements: Inline<Pinned<Vec<OptionRequirement>>>,
  ) {}

  moved(): Decision {
    return new Decision(
      this.unused.slice(),
      this.requested.slice(),
      this.unretained.slice(),
      this.retained.moved(),
      this.requirements.moved(),
    );
  }

  static empty(): Pinned<Decision> {
    "use inline";
    return new Decision(
      /* unused */ FEATURE_SET_EMPTY.slice(),
      /* requested */ FEATURE_SET_EMPTY.slice(),
      /* unretained */ FEATURE_SET_EMPTY.slice(),
      new Vec<Retained>(),
      /* requirements */ new Vec<OptionRequirement>(),
    );
  }

  removalOf(this: Pinned<Decision>, feature: Feature): Removal {
    if (featureSetContains(this.requested, feature)) return Removal.Requested;
    if (featureSetContains(this.unused, feature)) return Removal.Unused;
    return Removal.Present;
  }

  reasonOf(this: Pinned<Decision>, feature: Feature): RetainReason | null {
    "use inline";
    const position = searchBy(this.retained.all(), x => featureCmp(x.feature, feature));
    if (!!(position instanceof ThrownUsize)) return null;
    return this.retained.room[position].reason;
  }
}

export type SetIndex = u16;

export function localeGroupCmp(self: LocaleGroup, other: LocaleGroup): int {
  return orderOf(self, other);
}

export type LocaleGroup = u16;

export class TrimTable implements Value {
  constructor(
    readonly featuresHash: u64,
    readonly baseAddress: u64,
    readonly edges: FeatureEdges,
    readonly sets: Inline<Pinned<Vec<Lasting<u64[]>>>>,
    readonly ranges: Inline<Pinned<Vec<RemovableRange>>>,
    readonly icuPackages: Inline<Pinned<Vec<IcuPackage>>>,
    readonly icuLanguages: Inline<Pinned<Vec<Pinned<IcuLanguage>>>>,
    readonly moduleTexts: Inline<Pinned<Vec<ModuleText>>>,
    readonly entryPointNeeds: Inline<Pinned<Vec<EntryPointNeeds>>>,
  ) {}
}

export class PlannedRange implements Value {
  constructor(
    readonly range: AddressRange,
    readonly isCode: boolean,
    readonly canBeCut: boolean,
    readonly canBeFilled: boolean,
    readonly namedFeature: Feature,
  ) {}
}

/** Its bytes stay. Who holds a pointer to it refuses the pointer like one into a removed range. */
export class RefusedEntryPoint implements Value {
  constructor(
    readonly range: AddressRange,
    readonly namedFeature: Feature,
  ) {}
}

export class PlannedIcuPackage implements Value {
  constructor(
    readonly range: AddressRange,
    readonly removedItems: Pinned<Vec<[u32, u32]>>,
    readonly tombstonedItems: Pinned<Vec<[u32, u32]>>,
  ) {}
}

export class TrimPlan implements Value {
  constructor(
    readonly decision: Inline<Pinned<Decision>>,
    readonly ranges: Inline<Pinned<Vec<PlannedRange>>>,
    /** Outside `ranges`. */
    readonly refusedEntryPoints: Inline<Pinned<Vec<RefusedEntryPoint>>>,
    readonly icuPackages: Inline<Pinned<Vec<PlannedIcuPackage>>>,
    readonly keepsTable: boolean,
    public unrequested: UnrequestedCut,
  ) {}

  static empty(): Pinned<TrimPlan> {
    return new TrimPlan(
      Decision.empty().moved(),
      /* ranges */ new Vec<PlannedRange>(),
      new Vec<RefusedEntryPoint>(),
      /* icuPackages */ new Vec<PlannedIcuPackage>(),
      /* keepsTable */ false,
      { kind: UnrequestedCutKind.Nothing },
    );
  }

  setUnrequestedCut(this: Pinned<TrimPlan>, unrequested: UnrequestedCut): void {
    this.unrequested = unrequested;
  }

  removalOf(this: Pinned<TrimPlan>, feature: Feature): Removal {
    return this.decision.removalOf(feature);
  }

  removed(this: Pinned<TrimPlan>): Lasting<u64[]> {
    return copied8U64(this.decision.unused);
  }

  isEmpty(this: Pinned<TrimPlan>): boolean {
    "use inline";
    return featureSetIsEmpty(this.decision.unused) && this.icuPackages.length === 0;
  }
}

/** What the same executable loses if nobody asks to trim it. `apply` only counts its bytes. */
export const enum UnrequestedCutKind {
  Nothing,
  Planned,
  /** Without the request this executable can't be built, so there is nothing to compare with. */
  Unknown,
}
export type UnrequestedCut =
  | { readonly kind: UnrequestedCutKind.Nothing }
  | { readonly kind: UnrequestedCutKind.Planned; readonly value: Pinned<TrimPlan> }
  | { readonly kind: UnrequestedCutKind.Unknown };

export class TrimSummary implements Value {
  constructor(
    readonly removed: Inline<Lasting<u64[]>, 8>,
    readonly cutBytes: u64,
    readonly filledBytes: u64,
    readonly fileBytesSaved: u64,
    /** How much smaller the request to trim made the file. `null` if its size without the request is unknown. */
    readonly requestedCutBytes: u64 | null,
    readonly uncut: Uncut | null,
    readonly format: ExecutableFormat | null,
  ) {}

  removedBytes(this: Pinned<TrimSummary>): u64 {
    return wrapU64(this.cutBytes + this.filledBytes);
  }
}

export function edgeStrengthCmp(self: EdgeStrength, other: EdgeStrength): int {
  return orderOf(self, other);
}

export function edgeStrengthFmt(self: EdgeStrength, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case EdgeStrength.Reference:
      x = "Reference";
      break;
    case EdgeStrength.AbortingGuard:
      x = "AbortingGuard";
      break;
    default:
      x = "RecoverableGuard";
      break;
  }
  f.add(x);
  return true;
}

export const enum EdgeStrength {
  Reference,
  AbortingGuard,
  RecoverableGuard,
}

export function edgeStrengthFromByte(byte: u8): EdgeStrength | null {
  "use inline";
  switch (byte) {
    case 0:
      return EdgeStrength.Reference;
    case 1:
      return EdgeStrength.AbortingGuard;
    case 2:
      return EdgeStrength.RecoverableGuard;
    default:
      return null;
  }
}

export class RemovableRange implements Value {
  constructor(
    readonly range: AddressRange,
    readonly set: SetIndex,
    readonly isCode: boolean,
    readonly canBeCut: boolean,
    readonly canBeFilled: boolean,
  ) {}
}

export class IcuPackage implements Value {
  constructor(
    readonly range: AddressRange,
    readonly runs: Pinned<Vec<IcuItemRun>>,
  ) {}
}
