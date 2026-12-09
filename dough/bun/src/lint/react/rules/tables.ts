"use on demand";
"use among threads";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";

export const CREATE_ELEMENT_BIT: u32 = bitOfName("#createElement");
export const DANGEROUSLY_SET_INNER_HTML_BIT: u32 = bitOfName("dangerouslySetInnerHTML");
export const SET_STATE_BIT: u32 = bitOfName("setState");
export const RENDER_BIT_2: u32 = bitOfName("render");
export const REF_BIT: u32 = bitOfName("ref");
export const LINK_BIT: u32 = bitOfName("link");
export const NEXT_SCRIPT_BIT: u32 = bitOfName("next/script");
export const SCRIPT_BIT: u32 = bitOfName("script");
export const MODULE_BIT: u32 = bitOfName("module");
export const PROP_TYPES_BIT_2: u32 = bitOfName("propTypes");
export const KEY_BIT: u32 = bitOfName("key");
export const SHAPE_OR_SHAPE_BITS: Lasting<u32[]> = bitsOfNames(["shape", "#shape"]);
export const SET_STATE_OR_SET_STATE_BITS: Lasting<u32[]> = bitsOfNames(["setState", "#setState"]);
export const STATE_OR_STATE_BITS: Lasting<u32[]> = bitsOfNames(["state", "#state"]);
export const RENDER_OR_RENDER_BITS: Lasting<u32[]> = bitsOfNames(["render", "#render"]);
