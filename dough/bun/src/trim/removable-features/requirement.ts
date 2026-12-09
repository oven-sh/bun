"use on demand";
import { unreachable } from "../../../rust/core.ts";
import { u64 } from "dough";
import { FEATURE_ALL } from "../../ahead.ts";
import { isRemoved as stateIsRemoved } from "../../model/removable-features/state.ts";
import { copied8U64 } from "../members.ts";
import { FEATURE_SET_EMPTY, featureSetContains, featureSetFromFeatures } from "./feature-set.ts";
import { EnteredFrom, type Feature, TrimFeature, featureAllEnteredFrom, trimFeatureFeatures } from "./index.ts";

export function equalsRuntimeRequirement(runtimeRequirement: RuntimeRequirement, runtimeRequirement2: RuntimeRequirement): boolean {
  switch (runtimeRequirement.kind) {
    case RuntimeRequirementKind.Nothing:
      return runtimeRequirement2.kind === RuntimeRequirementKind.Nothing;
    case RuntimeRequirementKind.Feature:
      return runtimeRequirement2.kind === RuntimeRequirementKind.Feature && runtimeRequirement.value === runtimeRequirement2.value;
    case RuntimeRequirementKind.WholeRuntime:
      return runtimeRequirement2.kind === RuntimeRequirementKind.WholeRuntime;
    case RuntimeRequirementKind.RuntimeCode:
      return runtimeRequirement2.kind === RuntimeRequirementKind.RuntimeCode;
  }
}

export const enum RuntimeRequirementKind {
  Nothing,
  Feature,
  WholeRuntime,
  RuntimeCode,
}
export type RuntimeRequirement =
  | { readonly kind: RuntimeRequirementKind.Nothing }
  | { readonly kind: RuntimeRequirementKind.Feature; readonly value: Feature }
  | { readonly kind: RuntimeRequirementKind.WholeRuntime }
  | { readonly kind: RuntimeRequirementKind.RuntimeCode };

/** What runs code that no build has compiled: the interpreter, the transpiler, the loaders and the source of built-in functions. */
export function featuresRunningUncompiledCode(): Lasting<u64[]> {
  return trimFeatureFeatures(TrimFeature.Interpreter);
}

export function canRunUncompiledCode(): boolean {
  const self = featuresRunningUncompiledCode();
  let found: boolean = false;
  for (const item of FEATURE_ALL) {
    if (!featureSetContains(self, item)) continue;
    if (stateIsRemoved(item)) {
      found = true;
      break;
    }
  }
  return !found;
}

export function runtimeRequirementRequiredFeatures(self: RuntimeRequirement): Lasting<u64[]> {
  switch (self.kind) {
    case RuntimeRequirementKind.Nothing:
      return copied8U64(FEATURE_SET_EMPTY);
    case RuntimeRequirementKind.Feature: {
      const feature = self.value;
      return featureSetFromFeatures([feature]);
    }
    case RuntimeRequirementKind.WholeRuntime:
    case RuntimeRequirementKind.RuntimeCode:
      return featureAllEnteredFrom(EnteredFrom.Program);
  }
}

export function runtimeRequirementIsAvailable(self: RuntimeRequirement): boolean {
  return runtimeRequirementIsAvailableWith(self, stateIsRemoved);
}

function runtimeRequirementIsAvailableWith(runtimeRequirement: RuntimeRequirement, isRemoved: (a: Feature) => boolean): boolean {
  switch (runtimeRequirement.kind) {
    case RuntimeRequirementKind.Nothing:
      return true;
    case RuntimeRequirementKind.Feature: {
      const feature = runtimeRequirement.value;
      return !isRemoved(feature);
    }
    case RuntimeRequirementKind.WholeRuntime:
    case RuntimeRequirementKind.RuntimeCode: {
      const self = runtimeRequirementRequiredFeatures(runtimeRequirement);
      let found: boolean = false;
      for (const item of FEATURE_ALL) {
        if (!featureSetContains(self, item)) continue;
        if (isRemoved(item)) {
          found = true;
          break;
        }
      }
      return !found;
    }
  }
  unreachable();
}
