"use on demand";
import { hasTools } from "dough";
import { EnteredFrom, Feature, Removal, featureEnteredFrom, featureFromIndex } from "../../trim/removable-features/index.ts";

export function isRemoved(feature: Feature): boolean {
  return !hasTools() && (feature === Feature.Jit || featureEnteredFrom(feature) === EnteredFrom.CommandLine);
}

export function isRemovedIndex(index: u16): boolean {
  if (!!hasTools()) return false;
  const feature = featureFromIndex(index);
  return feature !== null && isRemoved(feature);
}

export function removalOf(feature: Feature): Removal {
  "use inline";
  if (isRemoved(feature)) return Removal.Unused;
  return Removal.Present;
}
