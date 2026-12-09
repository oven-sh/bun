"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { LIBS_WITHOUT_CONFIGURATION } from "./declarations.ts";

export const CHECK_AND_EMIT_DECLARATIONS_TABLE: Lasting<Bytes[]> = [LIBS_WITHOUT_CONFIGURATION[0], LIBS_WITHOUT_CONFIGURATION[1]];
