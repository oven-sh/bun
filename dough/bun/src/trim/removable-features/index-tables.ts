"use on demand";
import { ALL_FEATURES, ALL_TRIM_FEATURES } from "../../codegen/removable-features.ts";
import type { Feature, TrimFeature } from "./index.ts";

export const FEATURE_ALL: Lasting<Feature[]> = ALL_FEATURES;
export const TRIM_FEATURE_ALL: Lasting<TrimFeature[]> = ALL_TRIM_FEATURES;
