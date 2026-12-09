"use on demand";
import { ConvertedTable } from "../../ahead.ts";
import type { ParamHelp } from "../../clap/index.ts";

export function forParams(params: Lasting<Pinned<ParamHelp>[]>): Pinned<ConvertedTable> {
  return ConvertedTable.build(params);
}
