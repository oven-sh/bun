"use on demand";
"use among threads";
import { Flavor } from "../../modules.ts";
import type { File } from "../../runner.ts";

/** True if the file is linted with an oxlint config. */
export function isFollowed(file: File): boolean {
  return file.language.isOxlint;
}

export function moduleFlavor(file: File): Flavor {
  "use inline";
  if (isFollowed(file)) return Flavor.Oxlint;
  return Flavor.EslintPluginImport;
}
