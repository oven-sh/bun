"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { zBoxAsZstr } from "../../../bun-core/util.ts";
import { type Cow, CowKind, cowDeref2 } from "../../../model/alloc/borrow.ts";
import { type AotOptions, EXPLAIN_SET_RUNTIME_USE } from "../../../options-types/aot-options.ts";
import { TrimRequest } from "../../../options-types/trim.ts";
import { CompileProductKind, type CompileRequest } from "../compile-command.ts";
import { CompileFailureKind, ThrownCompileFailure } from "./failure.ts";
import { INSPECTOR_REQUIREMENT, readExecArgv } from "../startup-options.ts";
import { withExecutableImage } from "../../../standalone-graph/executable-file.ts";
import {
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  type Flags,
  ThrownCompileError,
  targetExecutable,
} from "../../../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { decide } from "../../../trim/decide.ts";
import { FeatureEdges } from "../../../trim/edges.ts";
import { ThrownTrimError, TrimErrorKind } from "../../../trim/error.ts";
import {
  ExecutableSettings,
  OptionRequirement,
  TrimInput,
  type TrimPlan,
  type UnrequestedCut,
  UnrequestedCutKind,
  type UsedFeatures,
} from "../../../trim/model.ts";
import { planPlan, readFeatureEdges } from "../../../trim/plan.ts";
import { Feature } from "../../../trim/removable-features/index.ts";
import { RuntimeRequirementKind, equalsRuntimeRequirement } from "../../../trim/removable-features/requirement.ts";

function collectExecArgvRequirements(execArgv: Bytes): Vec<OptionRequirement> {
  return readExecArgv(execArgv).requirements.moved();
}

function addBuildOptionRequirements(options: Pinned<AotOptions>, requirements: Pinned<Vec<OptionRequirement>>): void {
  const isListed = requirements.all().some(x => equalsRuntimeRequirement(x.requirement, INSPECTOR_REQUIREMENT));
  if (options.admitsInspector && !isListed) requirements.push(new OptionRequirement(INSPECTOR_REQUIREMENT, letters("--compile-inspector")));
  if (options.recordsOrder) {
    requirements.push(
      new OptionRequirement({ kind: RuntimeRequirementKind.Feature, value: Feature.OrderRecorder }, letters("--aot-record-order")),
    );
  }
}

export function trimSettingsOf(flags: Flags, execArgv: Bytes, embedsSourceMaps: boolean): ExecutableSettings {
  "use inline";
  return new ExecutableSettings(
    /* autoloadsBunfig */ (flags & FLAGS_DISABLE_AUTOLOAD_BUNFIG) === 0,
    /* autoloadsPackageJson */ (flags & FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) === 0,
    /* autoloadsTsconfig */ (flags & FLAGS_DISABLE_AUTOLOAD_TSCONFIG) === 0,
    embedsSourceMaps,
    collectExecArgvRequirements(execArgv),
  );
}

export function planTrimming(
  used: Pinned<UsedFeatures>,
  settings: ExecutableSettings,
  request: Pinned<TrimRequest>,
  template: Bytes,
): Pinned<TrimPlan> | null {
  const input = new TrimInput(used, settings, request);
  if (!input.removesAnything()) return null;
  const plan = caught(() => withExecutableImage(template, image => planPlan(input, image)), ThrownSysErrorError);
  if (plan instanceof ThrownSysErrorError) {
    // Nobody asked: a Bun that can't be cut is copied whole.
    throw new ThrownCompileFailure({ kind: CompileFailureKind.TemplateUnreadable, error: plan.error });
  }
  if (plan instanceof ThrownTrimError && plan.error.kind === TrimErrorKind.Unsupported && !request.isEnabled()) return null;
  if (plan instanceof ThrownTrimError) {
    const error = plan.error;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Trim, value: error });
  }
  if (!!(plan instanceof ThrownTrimError)) unreachable();
  return plan;
}

/** `withoutTools`: what every executable leaves out, `--trim` or not. */
export const enum TrimmingKind {
  NotAsked,
  Decided,
  Planned,
}
export type Trimming =
  | { readonly kind: TrimmingKind.NotAsked; readonly withoutTools: Pinned<TrimPlan> | null }
  | { readonly kind: TrimmingKind.Decided; readonly hasEdges: boolean; readonly withoutTools: Pinned<TrimPlan> | null }
  | { readonly kind: TrimmingKind.Planned; readonly value: Pinned<TrimPlan> };

export function trimmingPlan(self: Trimming): Pinned<TrimPlan> | null {
  "use inline";
  if (self.kind === TrimmingKind.Planned) return self.value;
  return self.withoutTools;
}

export function trimmingHasEdges(self: Trimming): boolean {
  "use inline";
  if (self.kind === TrimmingKind.Decided) return self.hasEdges;
  return true;
}

function findSettingsAndTemplate(request: Pinned<CompileRequest>): [ExecutableSettings, Bytes] {
  const executable = request.executable;
  const settings = trimSettingsOf(executable.flags, executable.execArgv, executable.embedsSourceMaps);
  addBuildOptionRequirements(request.options, settings.execArgv);
  const env = executable.env!;
  let template: Bytes;
  try {
    template = targetExecutable(executable.target, env, executable.executablePath);
  } catch (e) {
    if (!(e instanceof ThrownCompileError)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Executable, value: e.error });
  }
  return [settings, template];
}

/** What the same command line leaves out of the executable without `--trim`. */
export function planWithoutTrimFlag(request: Pinned<CompileRequest>, used: Pinned<UsedFeatures>): Pinned<TrimPlan> | null {
  const base = pinned(request.options.trim.clone());
  const trim = pinned(
    new TrimRequest(
      /* removesUnused */ false,
      base.allow.moved(),
      base.remove.moved(),
      base.removeInternal.moved(),
      base.locales,
      base.logs,
      base.isTemplate,
    ),
  );
  const [settings, template] = findSettingsAndTemplate(request);
  return planTrimming(used, settings, trim, zBoxAsZstr(template));
}

export function decideTrimming(request: Pinned<CompileRequest>, used: Pinned<UsedFeatures>): Trimming {
  const options = request.options;
  const trim = options.trim;
  const [settings, template] = findSettingsAndTemplate(request);
  const plan = request.product.kind === CompileProductKind.Executable ? planTrimming(used, settings, trim, zBoxAsZstr(template)) : null;
  if (plan !== null && trim.isEnabled()) {
    const unrequested = TrimRequest.default();
    const unrequested2 = caught(() => planTrimming(used, settings, unrequested, zBoxAsZstr(template)), ThrownCompileFailure);
    let unrequestedCut: UnrequestedCut;
    if (!(unrequested2 instanceof ThrownCompileFailure) && unrequested2 === null) {
      unrequestedCut = { kind: UnrequestedCutKind.Nothing };
    } else if (!(unrequested2 instanceof ThrownCompileFailure) && unrequested2 !== null) {
      unrequestedCut = { kind: UnrequestedCutKind.Planned, value: unrequested2 };
    } else {
      unrequestedCut = { kind: UnrequestedCutKind.Unknown };
    }
    plan.setUnrequestedCut(unrequestedCut);
    return { kind: TrimmingKind.Planned, value: plan };
  }
  if (trim.isEnabled() || (options.explain & EXPLAIN_SET_RUNTIME_USE) !== 0)
    return decideWithoutPlan(used, settings, trim, zBoxAsZstr(template), plan);
  return { kind: TrimmingKind.NotAsked, withoutTools: plan };
}

function decideWithoutPlan(
  used: Pinned<UsedFeatures>,
  settings: ExecutableSettings,
  trim: Pinned<TrimRequest>,
  template: Bytes,
  withoutTools: Pinned<TrimPlan> | null,
): Trimming {
  const edges2 = caught(() => withExecutableImage(template, readFeatureEdges), ThrownSysErrorError);
  let edges: FeatureEdges;
  let hasEdges: boolean;
  if (!(edges2 instanceof ThrownSysErrorError) && !(edges2 instanceof ThrownTrimError)) {
    edges = edges2;
    hasEdges = true;
  } else {
    edges = FeatureEdges.default();
    hasEdges = false;
  }
  // A report without `--trim` shows what `--trim` would do.
  let request: Cow<Pinned<TrimRequest>, Pinned<TrimRequest>>;
  if (trim.isEnabled()) {
    request = { kind: CowKind.Borrowed, value: trim };
  } else {
    const base = pinned(trim.clone());
    request = {
      kind: CowKind.Owned,
      value: new TrimRequest(
        /* removesUnused */ true,
        base.allow.moved(),
        base.remove.moved(),
        base.removeInternal.moved(),
        base.locales,
        base.logs,
        base.isTemplate,
      ),
    };
  }
  const input = new TrimInput(used, settings, cowDeref2(request));
  decide(input, edges);
  return { kind: TrimmingKind.Decided, hasEdges, withoutTools };
}
