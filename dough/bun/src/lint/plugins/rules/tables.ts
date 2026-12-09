"use on demand";
"use among threads";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";

export const ENV_BIT: u32 = bitOfName("env");
export const EXPORTS_BIT: u32 = bitOfName("exports");
export const THEN_BIT: u32 = bitOfName("then");
export const THEN_OR_CATCH_ETC_BITS: Lasting<u32[]> = bitsOfNames(["then", "catch", "finally", "Promise"]);
export const THEN_OR_CATCH_BITS: Lasting<u32[]> = bitsOfNames(["then", "catch"]);
export const ERR_OR_ERROR_BITS: Lasting<u32[]> = bitsOfNames(["err", "error"]);
