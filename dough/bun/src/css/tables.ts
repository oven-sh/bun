"use on demand";
"use among threads";
import { listed } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_MS, VENDOR_PREFIX_NONE, VENDOR_PREFIX_O, VENDOR_PREFIX_WEBKIT } from "./index.ts";

export const FIELDS_TABLE: Bytes = listed([VENDOR_PREFIX_WEBKIT, VENDOR_PREFIX_MOZ, VENDOR_PREFIX_MS, VENDOR_PREFIX_O, VENDOR_PREFIX_NONE]);
