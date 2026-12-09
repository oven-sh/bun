"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { FIELDS_TABLE } from "./tables.ts";

/** Fields listed here so we can iterate them in the order we want */
export const VENDOR_PREFIX_FIELDS: Bytes = FIELDS_TABLE;
