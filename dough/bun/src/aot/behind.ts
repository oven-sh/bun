"use on demand";
"use among threads";
import type { ParsedSource } from "./load/sources.ts";
import { DynAny } from "../model/core/any.ts";

export class ParsedSourceAsAny extends DynAny {
  constructor(readonly it: ParsedSource) {
    super();
  }
}
