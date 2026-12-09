"use on demand";
"use among threads";
import { type LoadOwner, LoadOwnerKind } from "./bundle-v2.ts";
import type { LinkerContext, SourceMapData } from "./linker-context.ts";
import { dropParseTask } from "../common/members.ts";

export function dropLinkerContext(linkerContext: LinkerContext): void {
  dropSourceMapData(linkerContext.sourceMaps);
}

export function dropLoadOwner(loadOwner: LoadOwner): void {
  if (loadOwner.kind === LoadOwnerKind.Bundle) dropParseTask(loadOwner.value);
}

function dropSourceMapData(sourceMapData: SourceMapData): void {
  sourceMapData.lineOffsets.drop();
  sourceMapData.quotedContents.drop();
}
