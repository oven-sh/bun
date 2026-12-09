"use on demand";
import { Vec, only } from "../../../../rust/vec.ts";
import { isWithThreads } from "dough";
import type { SourceProvider } from "../../../aot/load/source-provider.ts";
import { askParser as loadImportMetaGlobAskParser } from "../../../aot/load/import-meta-glob.ts";
import type { ParsedSource } from "../../../aot/load/sources.ts";
import type { ExpandedImportMetaGlob } from "../../../js-parser/lower/import-meta-glob.ts";
import type { EarlyTransformRequest } from "../../../sema/resolve/code-host.ts";

/** The parser expands none among threads. */
export const IS_PUT_OFF: Lasting<boolean[]> = only<boolean>(false);

export function askParser(
  provider: SourceProvider,
  request: Pinned<EarlyTransformRequest>,
  source: ParsedSource,
): Vec<Pinned<ExpandedImportMetaGlob>> {
  "use inline";
  if (isWithThreads()) {
    IS_PUT_OFF[0] = true;
    return new Vec<Pinned<ExpandedImportMetaGlob>>();
  }
  return loadImportMetaGlobAskParser(provider, request, source);
}
