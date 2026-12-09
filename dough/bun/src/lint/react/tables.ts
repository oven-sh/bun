"use on demand";
"use among threads";
import { bitOfName, bitsOfNames } from "../../model/lint/source.ts";

export const CREATE_ELEMENT_BIT_2: u32 = bitOfName("createElement");
export const PROP_TYPES_OR_PROP_TYPES_BITS: Lasting<u32[]> = bitsOfNames(["propTypes", "#propTypes"]);
export const PROPS_OR_PROPS_BITS: Lasting<u32[]> = bitsOfNames(["props", "#props"]);
