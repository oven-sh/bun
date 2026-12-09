"use on demand";
"use among threads";
import type { Feature } from "./n/es-syntax.ts";
import { FEATURES } from "./n/es-syntax-data-tables.ts";
import { bitOfName } from "../../model/lint/source.ts";

export const CURRENT_BIT: u32 = bitOfName("current");
export const ES_SYNTAX_DATA_FEATURES_AT_HAND: Inline<Lasting<Feature[]>, 199> = FEATURES.slice();
