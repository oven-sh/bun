"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";

export const EXPECTED_SEVERITY_OF: Bytes = letters('": Expected severity of "off", 0, "warn", 1, "error", or 2.');
export const IS_NOT_A: Bytes = letters("' is not a valid configuration for a global (use 'readonly', 'writable', or 'off')");
