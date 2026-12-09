"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";

export const GET_OUTPUT_EXTENSION_MTS_ETC: Lasting<Bytes[]> = [letters(".mts"), letters(".mjs")];
export const GET_OUTPUT_EXTENSION_CTS_ETC: Lasting<Bytes[]> = [letters(".cts"), letters(".cjs")];
export const PARSE_FILE_TABLE: Lasting<Bytes[]> = [letters(".cjs"), letters(".cts")];
export const PARSE_FILE_MJS_ETC: Lasting<Bytes[]> = [letters(".mjs"), letters(".mts")];
export const PROCESS_RESOLUTION_TABLE: Lasting<Bytes[]> = [letters("/node_modules/."), letters("/.git"), letters(".#")];
export const SUPPORTED_EXTENSIONS_TS_ETC_2: Lasting<Bytes[]> = [letters(".ts"), letters(".tsx"), letters(".d.ts")];
export const SUPPORTED_EXTENSIONS_CTS_ETC: Lasting<Bytes[]> = [letters(".cts"), letters(".d.cts")];
export const SUPPORTED_EXTENSIONS_MTS_ETC: Lasting<Bytes[]> = [letters(".mts"), letters(".d.mts")];
